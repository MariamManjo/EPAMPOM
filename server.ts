import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import {
  QUESTION_BANK,
  type AssetStatusResponse,
  type PlayerState,
  type RoomState,
} from './src/shared/gameData.ts';

const PORT = 3000;
const ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets');

const TEAM_COLORS = ['#00b4d8', '#f59e0b', '#10b981'];

interface ClientMeta {
  ws: WebSocket;
  roomId: string;
  playerId: string;
}

interface ServerRoom extends RoomState {
  narrationTimer: ReturnType<typeof setTimeout> | null;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  outcomeSeq: number;
}

const rooms = new Map<string, ServerRoom>();
const roomSockets = new Map<string, Map<string, ClientMeta>>();

function sanitizeRoomId(raw: unknown): string {
  if (typeof raw !== 'string') return 'TBILISI-1';
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  return cleaned.length >= 3 ? cleaned.toUpperCase() : 'TBILISI-1';
}

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/[<>]/g, '').slice(0, 20);
  return cleaned || fallback;
}

function findAssetFile(candidates: string[]): string | null {
  if (!fs.existsSync(ASSETS_DIR)) return null;
  for (const name of candidates) {
    const resolved = path.resolve(ASSETS_DIR, name);
    if (!resolved.startsWith(ASSETS_DIR + path.sep)) continue;
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return `/assets/${name}`;
    }
  }
  return null;
}

function getAssetStatus(): AssetStatusResponse {
  const glb = findAssetFile(['epam-entrance.glb']);
  const exterior = findAssetFile(['exterior.jpg', 'exterior.jpeg', 'exterior.png', 'exterior.webp']);
  const openDoor = findAssetFile(['open-door.jpg', 'open-door.jpeg', 'open-door.png', 'open-door.webp']);
  const lobby = findAssetFile(['lobby.jpg', 'lobby.jpeg', 'lobby.png', 'lobby.webp']);
  const signage = findAssetFile(['signage.jpg', 'signage.jpeg', 'signage.png', 'signage.webp']);

  let mode: AssetStatusResponse['mode'] = 'dev';
  if (glb) mode = 'glb';
  else if (exterior || openDoor || lobby) mode = 'photos';

  return {
    mode,
    files: { glb, exterior, openDoor, lobby, signage },
  };
}

function computeActiveAnswerer(room: ServerRoom): string | null {
  const activeTeam = room.players.slice(0, 3);
  if (activeTeam.length === 0) return null;
  const idx = (room.checkpoint - 1) % activeTeam.length;
  return activeTeam[idx].id;
}

function serializeRoom(room: ServerRoom): RoomState {
  return {
    roomId: room.roomId,
    phase: room.phase,
    checkpoint: room.checkpoint,
    score: room.score,
    attempt: room.attempt,
    phaseSeq: room.phaseSeq,
    unlockedDoors: room.unlockedDoors,
    players: room.players,
    activeAnswererId: room.activeAnswererId,
    pendingSelection: room.pendingSelection,
    lastOutcome: room.lastOutcome,
    withSound: room.withSound,
  };
}

function getOrCreateRoom(roomId: string): ServerRoom {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      roomId,
      phase: 'outside',
      checkpoint: 1,
      score: 0,
      attempt: 1,
      phaseSeq: 1,
      unlockedDoors: [],
      players: [],
      activeAnswererId: null,
      pendingSelection: null,
      lastOutcome: null,
      withSound: true,
      narrationTimer: null,
      cleanupTimer: null,
      outcomeSeq: 0,
    };
    rooms.set(roomId, room);
  }
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  return room;
}

function broadcastRoom(roomId: string, extra?: Record<string, unknown>) {
  const room = rooms.get(roomId);
  const clients = roomSockets.get(roomId);
  if (!room || !clients) return;
  const statePayload = JSON.stringify({
    type: 'room:state',
    state: serializeRoom(room),
  });
  const extraPayload = extra ? JSON.stringify(extra) : null;
  for (const client of clients.values()) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(statePayload);
      if (extraPayload) client.ws.send(extraPayload);
    }
  }
}

function clearNarrationTimer(room: ServerRoom) {
  if (room.narrationTimer) {
    clearTimeout(room.narrationTimer);
    room.narrationTimer = null;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/assets-status', (_req, res) => {
    res.json(getAssetStatus());
  });

  app.post('/api/tts', (_req, res) => {
    // Cloud TTS hook: credentials stay strictly on the server if configured in process.env.
    res.status(501).json({
      error: 'Cloud TTS provider is not configured; using browser speech synthesis adapter.',
    });
  });

  if (fs.existsSync(ASSETS_DIR)) {
    app.use('/assets', express.static(ASSETS_DIR));
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let clientMeta: ClientMeta | null = null;

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawData));
      } catch {
        return;
      }

      const type = msg.type;
      if (typeof type !== 'string') return;

      if (type === 'room:join') {
        const roomId = sanitizeRoomId(msg.roomId);
        const rawPlayerId = typeof msg.playerId === 'string' ? msg.playerId.trim().slice(0, 48) : '';
        const playerId = rawPlayerId || `p-${Math.random().toString(36).slice(2, 10)}`;
        const room = getOrCreateRoom(roomId);

        let clients = roomSockets.get(roomId);
        if (!clients) {
          clients = new Map();
          roomSockets.set(roomId, clients);
        }

        // Replace stale socket if reconnecting with same playerId
        const existingIdx = room.players.findIndex((p) => p.id === playerId);
        const defaultName = `Speaker ${room.players.length + 1}`;
        const name = sanitizeName(msg.name, existingIdx >= 0 ? room.players[existingIdx].name : defaultName);
        const hasHostAudio = typeof msg.hasHostAudio === 'boolean' ? msg.hasHostAudio : true;

        if (existingIdx >= 0) {
          room.players[existingIdx].name = name;
          room.players[existingIdx].hasHostAudio = hasHostAudio;
        } else {
          const color = TEAM_COLORS[room.players.length % TEAM_COLORS.length];
          const newPlayer: PlayerState = {
            id: playerId,
            name,
            color,
            x: (room.players.length - 1) * 0.9,
            y: 1.65,
            z: 8.5,
            yaw: 0,
            radioActive: false,
            hasHostAudio,
            joinedAt: Date.now(),
          };
          room.players.push(newPlayer);
        }

        room.activeAnswererId = computeActiveAnswerer(room);
        clientMeta = { ws, roomId, playerId };
        clients.set(playerId, clientMeta);

        ws.send(
          JSON.stringify({
            type: 'room:joined',
            playerId,
            state: serializeRoom(room),
          }),
        );
        broadcastRoom(roomId);
        return;
      }

      if (!clientMeta) return;
      const room = rooms.get(clientMeta.roomId);
      const clients = roomSockets.get(clientMeta.roomId);
      if (!room || !clients) return;

      if (type === 'player:update') {
        const player = room.players.find((p) => p.id === clientMeta!.playerId);
        if (!player) return;
        if (typeof msg.x === 'number' && Number.isFinite(msg.x)) player.x = msg.x;
        if (typeof msg.y === 'number' && Number.isFinite(msg.y)) player.y = msg.y;
        if (typeof msg.z === 'number' && Number.isFinite(msg.z)) player.z = msg.z;
        if (typeof msg.yaw === 'number' && Number.isFinite(msg.yaw)) player.yaw = msg.yaw;
        if (typeof msg.radioActive === 'boolean') player.radioActive = msg.radioActive;
        if (typeof msg.hasHostAudio === 'boolean') player.hasHostAudio = msg.hasHostAudio;
        if (typeof msg.name === 'string') player.name = sanitizeName(msg.name, player.name);

        const payload = JSON.stringify({
          type: 'player:moved',
          player,
        });
        for (const [id, peer] of clients.entries()) {
          if (id !== clientMeta.playerId && peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(payload);
          }
        }
        return;
      }

      if (type === 'game:enter') {
        if (room.phase !== 'outside') return;
        room.withSound = typeof msg.withSound === 'boolean' ? msg.withSound : true;
        room.phase = 'entering';
        room.phaseSeq += 1;
        room.activeAnswererId = computeActiveAnswerer(room);
        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'game:lobbyComplete') {
        if (room.phase !== 'entering') return;
        room.phase = 'exploring';
        room.phaseSeq += 1;
        room.activeAnswererId = computeActiveAnswerer(room);
        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'checkpoint:arrive') {
        const cp = typeof msg.checkpoint === 'number' ? msg.checkpoint : -1;
        if (room.phase !== 'exploring' || cp !== room.checkpoint) return;

        room.phase = 'narrating';
        room.phaseSeq += 1;
        room.pendingSelection = null;
        room.activeAnswererId = computeActiveAnswerer(room);

        clearNarrationTimer(room);
        const expectedSeq = room.phaseSeq;
        room.narrationTimer = setTimeout(() => {
          if (room.phase === 'narrating' && room.phaseSeq === expectedSeq) {
            room.phase = 'listening';
            room.phaseSeq += 1;
            broadcastRoom(room.roomId);
          }
        }, 28000);

        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'host:narrationDone') {
        const cp = typeof msg.checkpoint === 'number' ? msg.checkpoint : -1;
        const seq = typeof msg.phaseSeq === 'number' ? msg.phaseSeq : -1;
        if (room.phase !== 'narrating' || cp !== room.checkpoint || seq !== room.phaseSeq) return;

        clearNarrationTimer(room);
        room.phase = 'listening';
        room.phaseSeq += 1;
        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'answer:select') {
        if (clientMeta.playerId !== room.activeAnswererId) return;
        if (room.phase !== 'listening' && room.phase !== 'confirming') return;
        const cp = typeof msg.checkpoint === 'number' ? msg.checkpoint : -1;
        const seq = typeof msg.phaseSeq === 'number' ? msg.phaseSeq : -1;
        const optionIndex = msg.optionIndex;
        if (cp !== room.checkpoint || seq !== room.phaseSeq) return;
        if (optionIndex !== 1 && optionIndex !== 2 && optionIndex !== 3 && optionIndex !== 4) return;

        room.phase = 'confirming';
        room.phaseSeq += 1;
        room.pendingSelection = {
          optionIndex,
          playerId: clientMeta.playerId,
          checkpoint: cp,
          phaseSeq: room.phaseSeq,
        };
        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'answer:change') {
        if (clientMeta.playerId !== room.activeAnswererId) return;
        if (room.phase !== 'confirming') return;
        const cp = typeof msg.checkpoint === 'number' ? msg.checkpoint : -1;
        const seq = typeof msg.phaseSeq === 'number' ? msg.phaseSeq : -1;
        if (cp !== room.checkpoint || seq !== room.phaseSeq) return;

        room.phase = 'listening';
        room.phaseSeq += 1;
        room.pendingSelection = null;
        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'answer:confirm') {
        if (clientMeta.playerId !== room.activeAnswererId) return;
        if (room.phase !== 'confirming' || !room.pendingSelection) return;
        const cp = typeof msg.checkpoint === 'number' ? msg.checkpoint : -1;
        const seq = typeof msg.phaseSeq === 'number' ? msg.phaseSeq : -1;
        if (cp !== room.checkpoint || seq !== room.phaseSeq) return;
        if (room.pendingSelection.checkpoint !== cp || room.pendingSelection.phaseSeq !== seq) return;

        const q = QUESTION_BANK[cp - 1];
        if (!q) return;

        const selectedOption = room.pendingSelection.optionIndex;
        const answerer = room.players.find((p) => p.id === clientMeta!.playerId);
        const correct = selectedOption === q.correctOption;

        room.phaseSeq += 1;
        room.pendingSelection = null;
        room.outcomeSeq += 1;
        room.lastOutcome = {
          correct,
          selectedOption,
          correctOption: q.correctOption,
          explanation: q.explanation,
          checkpoint: cp,
          answererName: answerer?.name ?? 'Team',
          seq: room.outcomeSeq,
        };

        if (correct) {
          if (!room.unlockedDoors.includes(cp)) {
            room.unlockedDoors.push(cp);
          }
          room.score = room.unlockedDoors.length;
          if (cp >= 10) {
            room.phase = 'victory';
          } else {
            room.checkpoint = cp + 1;
            room.phase = 'exploring';
            room.activeAnswererId = computeActiveAnswerer(room);
          }
        } else {
          room.phase = 'failed';
        }

        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'game:restart') {
        const immediateEnter = Boolean(msg.immediateEnter);
        const withSound = typeof msg.withSound === 'boolean' ? msg.withSound : room.withSound;
        clearNarrationTimer(room);
        room.checkpoint = 1;
        room.score = 0;
        room.attempt += 1;
        room.unlockedDoors = [];
        room.pendingSelection = null;
        room.lastOutcome = null;
        room.withSound = withSound;
        room.phase = immediateEnter ? 'entering' : 'outside';
        room.phaseSeq += 1;
        room.activeAnswererId = computeActiveAnswerer(room);
        for (let i = 0; i < room.players.length; i++) {
          room.players[i].x = (i - 1) * 0.9;
          room.players[i].y = 1.65;
          room.players[i].z = 8.5;
          room.players[i].yaw = 0;
        }
        broadcastRoom(room.roomId);
        return;
      }

      if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        const peer = clients.get(targetId);
        if (peer && peer.ws.readyState === WebSocket.OPEN) {
          peer.ws.send(
            JSON.stringify({
              type,
              fromId: clientMeta.playerId,
              payload: msg.payload,
            }),
          );
        }
      }
    });

    ws.on('close', () => {
      if (!clientMeta) return;
      const { roomId, playerId } = clientMeta;
      const room = rooms.get(roomId);
      const clients = roomSockets.get(roomId);
      if (clients) {
        clients.delete(playerId);
      }
      if (room) {
        room.players = room.players.filter((p) => p.id !== playerId);
        room.activeAnswererId = computeActiveAnswerer(room);
        if (room.players.length === 0) {
          clearNarrationTimer(room);
          room.cleanupTimer = setTimeout(() => {
            rooms.delete(roomId);
            roomSockets.delete(roomId);
          }, 15 * 60 * 1000);
        } else {
          broadcastRoom(roomId);
        }
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`EPAM Inside server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EPAM Inside server:', err);
  process.exit(1);
});
