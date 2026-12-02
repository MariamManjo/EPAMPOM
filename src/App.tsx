import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Copy,
  Mic,
  MicOff,
  Radio,
  RotateCcw,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { TouchControls } from './components/TouchControls';
import { GameAudioEngine, type ParsedSpeechCommand } from './game/audioEngine';
import { EpamMazeScene } from './game/EpamMazeScene';
import { useTeamRadio } from './game/useTeamRadio';
import { useVoiceListener } from './game/useVoiceListener';
import {
  type AssetStatusResponse,
  QUESTION_BANK,
  type RoomState,
} from './shared/gameData';

const NUMBER_WORDS: Record<number, string> = {
  1: 'one',
  2: 'two',
  3: 'three',
  4: 'four',
};

function getInitialRoomId(): string {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('room');
  if (fromUrl && /^[A-Za-z0-9_-]{3,24}$/.test(fromUrl)) {
    return fromUrl.toUpperCase();
  }
  const generated = `TBILISI-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const url = new URL(window.location.href);
  url.searchParams.set('room', generated);
  window.history.replaceState({}, '', url.toString());
  return generated;
}

function getOrCreatePlayerId(): string {
  const key = 'epam_inside_player_id';
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `p-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<EpamMazeScene | null>(null);
  const audioRef = useRef<GameAudioEngine | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [roomId] = useState<string>(() => getInitialRoomId());
  const [playerId] = useState<string>(() => getOrCreatePlayerId());
  const [playerName, setPlayerName] = useState<string>(() => {
    return sessionStorage.getItem('epam_inside_name') || '';
  });

  const [roomState, setRoomState] = useState<RoomState>({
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
  });

  const [assetStatus, setAssetStatus] = useState<AssetStatusResponse | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Audio & UI preference toggles
  const [muted, setMuted] = useState(false);
  const [hostAudioOnDevice, setHostAudioOnDevice] = useState(true);
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [isHostSpeaking, setIsHostSpeaking] = useState(false);
  const [hostCaption, setHostCaption] = useState('');
  const [guideActive, setGuideActive] = useState(false);
  const [isTouchDevice, setIsTouchDevice] = useState(false);

  // Edge popovers
  const [openDrawer, setOpenDrawer] = useState<'none' | 'sound' | 'radio'>('none');
  const [copiedLink, setCopiedLink] = useState(false);

  const roomStateRef = useRef(roomState);
  roomStateRef.current = roomState;
  const hostAudioRef = useRef(hostAudioOnDevice);
  hostAudioRef.current = hostAudioOnDevice;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const playerNameRef = useRef(playerName);
  playerNameRef.current = playerName;
  const pendingWsQueueRef = useRef<string[]>([]);

  const lastHandledNarrationSeqRef = useRef<number>(0);
  const lastHandledConfirmSeqRef = useRef<number>(0);
  const lastHandledOutcomeSeqRef = useRef<number>(0);

  // Initialize audio engine once
  if (!audioRef.current) {
    audioRef.current = new GameAudioEngine();
  }

  useEffect(() => {
    const checkTouch = () => {
      setIsTouchDevice(
        window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768,
      );
    };
    checkTouch();
    window.addEventListener('resize', checkTouch);
    return () => window.removeEventListener('resize', checkTouch);
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const serialized = JSON.stringify(payload);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(serialized);
    } else {
      pendingWsQueueRef.current.push(serialized);
    }
  }, []);

  const sendSignal = useCallback(
    (type: 'rtc:offer' | 'rtc:answer' | 'rtc:ice', targetId: string, payload: unknown) => {
      sendWs({ type, targetId, payload });
    },
    [sendWs],
  );

  const teamRadio = useTeamRadio({
    localPlayerId: playerId,
    players: roomState.players,
    sendSignal,
    onRadioActiveChange: (active) => {
      sendWs({ type: 'player:update', radioActive: active });
    },
  });

  const handleIncomingSignalRef = useRef(teamRadio.handleIncomingSignal);
  handleIncomingSignalRef.current = teamRadio.handleIncomingSignal;

  // Fetch venue asset slot status (GLB -> Photos -> Labeled Dev Scene)
  useEffect(() => {
    let cancelled = false;
    fetch('/api/assets-status')
      .then((r) => r.json())
      .then((data: AssetStatusResponse) => {
        if (!cancelled) setAssetStatus(data);
      })
      .catch(() => {
        if (!cancelled) {
          setAssetStatus({
            mode: 'dev',
            files: { glb: null, exterior: null, openDoor: null, lobby: null, signage: null },
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Connect WebSocket room
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomId,
            playerId,
            name: playerNameRef.current || undefined,
            hasHostAudio: hostAudioRef.current,
          }),
        );
        while (pendingWsQueueRef.current.length > 0) {
          const queued = pendingWsQueueRef.current.shift();
          if (queued) ws.send(queued);
        }
      };

      ws.onmessage = (ev) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.type === 'room:joined' || msg.type === 'room:state') {
          const nextState = msg.state as RoomState;
          setRoomState(nextState);
          const me = nextState.players.find((p) => p.id === playerId);
          if (me && !playerNameRef.current) {
            setPlayerName(me.name);
            sessionStorage.setItem('epam_inside_name', me.name);
          }
        } else if (msg.type === 'player:moved') {
          sceneRef.current?.updateRemotePlayer(msg.player as RoomState['players'][number]);
        } else if (
          msg.type === 'rtc:offer' ||
          msg.type === 'rtc:answer' ||
          msg.type === 'rtc:ice'
        ) {
          handleIncomingSignalRef.current(
            msg.type,
            String(msg.fromId),
            msg.payload,
          );
        }
      };

      ws.onclose = () => {
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 1500);
        }
      };
    };

    connect();
    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [roomId, playerId]);

  // Mount Three.js 3D scene once assetStatus resolves
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount || !assetStatus) return;

    const scene = new EpamMazeScene(mount, assetStatus, {
      onLobbyEntered: () => {
        sendWs({ type: 'game:lobbyComplete' });
      },
      onCheckpointApproach: (cp) => {
        sendWs({
          type: 'checkpoint:arrive',
          checkpoint: cp,
          phaseSeq: roomStateRef.current.phaseSeq,
        });
      },
      onPlayerMove: (x, y, z, yaw) => {
        sendWs({ type: 'player:update', x, y, z, yaw });
      },
      onGuideStateChange: (active) => {
        setGuideActive(active);
      },
      onLatchTriggered: () => {
        audioRef.current?.playLatchSound();
      },
      onContextLost: (lost) => {
        setContextLost(lost);
      },
    });

    sceneRef.current = scene;
    scene.syncRoomState(
      roomStateRef.current.phase,
      roomStateRef.current.checkpoint,
      roomStateRef.current.unlockedDoors,
      roomStateRef.current.players,
      playerId,
    );

    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
  }, [assetStatus, playerId, sendWs]);

  // Sync roomState into Three.js scene
  useEffect(() => {
    sceneRef.current?.syncRoomState(
      roomState.phase,
      roomState.checkpoint,
      roomState.unlockedDoors,
      roomState.players,
      playerId,
    );
  }, [roomState, playerId]);

  const activeQuestion = useMemo(() => {
    return QUESTION_BANK[roomState.checkpoint - 1] ?? null;
  }, [roomState.checkpoint]);

  const activeAnswerer = useMemo(() => {
    return (
      roomState.players.find((p) => p.id === roomState.activeAnswererId) ??
      roomState.players[0] ??
      null
    );
  }, [roomState.players, roomState.activeAnswererId]);

  const isLocalActiveAnswerer =
    roomState.activeAnswererId === null || roomState.activeAnswererId === playerId;

  const isNarratorCoordinator = useMemo(() => {
    if (hostAudioOnDevice) return true;
    const anyOtherHasHostAudio = roomState.players.some(
      (p) => p.id !== playerId && p.hasHostAudio,
    );
    return !anyOtherHasHostAudio && isLocalActiveAnswerer;
  }, [hostAudioOnDevice, roomState.players, playerId, isLocalActiveAnswerer]);

  const runHostSpeech = useCallback(
    async (
      chunks: Array<{ text: string; pauseMs?: number }>,
      captionText: string,
      musicAfter: 'normal' | 'ducked' | 'victory' = 'ducked',
    ) => {
      const audio = audioRef.current;
      if (!audio) return;
      setHostCaption(captionText);
      setIsHostSpeaking(true);
      audio.setMusicLevel('ducked');
      try {
        await audio.speakSequence(chunks);
      } finally {
        setIsHostSpeaking(false);
        audio.setMusicLevel(musicAfter);
      }
    },
    [],
  );

  // Automatic Voice Host triggers driven by authoritative roomState transitions
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    // 1. Narrating a checkpoint automatically
    if (
      roomState.phase === 'narrating' &&
      lastHandledNarrationSeqRef.current !== roomState.phaseSeq &&
      activeQuestion
    ) {
      lastHandledNarrationSeqRef.current = roomState.phaseSeq;
      const cp = roomState.checkpoint;
      const seq = roomState.phaseSeq;
      const answererLabel =
        roomState.players.length > 1 && activeAnswerer
          ? `This question is for ${activeAnswerer.name}. `
          : '';

      if (!roomState.withSound || mutedRef.current) {
        setHostCaption(activeQuestion.question);
        if (isNarratorCoordinator) {
          sendWs({ type: 'host:narrationDone', checkpoint: cp, phaseSeq: seq });
        }
        return;
      }

      audio.playArrivalChime();
      const chunks: Array<{ text: string; pauseMs?: number }> = [
        {
          text: `Door ${cp}. ${answererLabel}${activeQuestion.question}`,
          pauseMs: 360,
        },
        { text: `Option one: ${activeQuestion.options[0]}.`, pauseMs: 360 },
        { text: `Option two: ${activeQuestion.options[1]}.`, pauseMs: 360 },
        { text: `Option three: ${activeQuestion.options[2]}.`, pauseMs: 360 },
        { text: `Option four: ${activeQuestion.options[3]}.`, pauseMs: 360 },
        { text: 'Tell me one, two, three, or four. You can also say the answer.' },
      ];

      runHostSpeech(chunks, activeQuestion.question, 'ducked').then(() => {
        if (isNarratorCoordinator) {
          sendWs({ type: 'host:narrationDone', checkpoint: cp, phaseSeq: seq });
        }
      });
      return;
    }

    // 2. Confirming selected option
    if (
      roomState.phase === 'confirming' &&
      roomState.pendingSelection &&
      lastHandledConfirmSeqRef.current !== roomState.phaseSeq &&
      activeQuestion
    ) {
      lastHandledConfirmSeqRef.current = roomState.phaseSeq;
      const num = roomState.pendingSelection.optionIndex;
      const text = activeQuestion.options[num - 1];
      const msg = `I heard option ${NUMBER_WORDS[num]}, ${text}. Say confirm or change.`;
      if (roomState.withSound && !mutedRef.current) {
        runHostSpeech([{ text: msg }], msg, 'ducked');
      } else {
        setHostCaption(msg);
      }
      return;
    }

    // 3. Outcome (unlocked door / wrong confirmed / victory)
    if (
      roomState.lastOutcome &&
      lastHandledOutcomeSeqRef.current !== roomState.lastOutcome.seq
    ) {
      lastHandledOutcomeSeqRef.current = roomState.lastOutcome.seq;
      const outcome = roomState.lastOutcome;

      if (outcome.correct) {
        audio.playDoorUnlockSound();
        if (roomState.phase === 'victory') {
          const line = 'Welcome to the EPAM team!';
          if (roomState.withSound && !mutedRef.current) {
            runHostSpeech(
              [
                { text: `Correct! ${outcome.explanation}`, pauseMs: 420 },
                { text: line },
              ],
              line,
              'victory',
            ).then(() => {
              audio.playVictoryFanfare();
              audio.setMusicLevel('victory');
            });
          } else {
            setHostCaption(line);
          }
        } else {
          const msg = `Correct! ${outcome.explanation}`;
          if (roomState.withSound && !mutedRef.current) {
            runHostSpeech([{ text: msg }], msg, 'normal');
          } else {
            setHostCaption(msg);
          }
        }
      } else {
        audio.playWrongSound();
        const q = QUESTION_BANK[outcome.checkpoint - 1];
        const correctText = q ? q.options[outcome.correctOption - 1] : '';
        const msg = `Not quite. The correct answer is option ${NUMBER_WORDS[outcome.correctOption]}, ${correctText}. ${outcome.explanation} We are back outside the entrance. Say restart or tap restart to try again.`;
        if (roomState.withSound && !mutedRef.current) {
          runHostSpeech([{ text: msg }], msg, 'normal');
        } else {
          setHostCaption(msg);
        }
      }
    }
  }, [
    roomState,
    activeQuestion,
    activeAnswerer,
    isNarratorCoordinator,
    runHostSpeech,
    sendWs,
  ]);

  const handleEnter = useCallback(
    async (withSound: boolean) => {
      const audio = audioRef.current;
      if (audio) {
        await audio.unlockAudio();
        audio.setMuted(!withSound);
        audio.setHostAudioEnabled(hostAudioOnDevice);
        audio.setMusicLevel('normal');
      }
      setMuted(!withSound);
      sendWs({ type: 'game:enter', withSound });

      if (withSound && audio) {
        const greeting =
          "Welcome to EPAM. Let's see if your team can make it through ten doors.";
        runHostSpeech([{ text: greeting }], greeting, 'normal');
      }
    },
    [hostAudioOnDevice, runHostSpeech, sendWs],
  );

  const handleRestart = useCallback(
    async (withSoundOverride?: boolean) => {
      const withSound = withSoundOverride ?? !muted;
      const audio = audioRef.current;
      if (audio) {
        await audio.unlockAudio();
        audio.setMuted(!withSound);
        audio.setMusicLevel('normal');
      }
      setMuted(!withSound);
      sendWs({ type: 'game:restart', immediateEnter: true, withSound });
      if (withSound && audio) {
        const greeting =
          "Welcome back to EPAM. Let's see if your team can make it through ten doors.";
        runHostSpeech([{ text: greeting }], greeting, 'normal');
      }
    },
    [muted, runHostSpeech, sendWs],
  );

  const selectOption = useCallback(
    (optionIndex: 1 | 2 | 3 | 4) => {
      if (!isLocalActiveAnswerer) return;
      if (roomState.phase !== 'listening' && roomState.phase !== 'confirming') return;
      sendWs({
        type: 'answer:select',
        checkpoint: roomState.checkpoint,
        phaseSeq: roomState.phaseSeq,
        optionIndex,
      });
    },
    [isLocalActiveAnswerer, roomState.phase, roomState.checkpoint, roomState.phaseSeq, sendWs],
  );

  const confirmOption = useCallback(() => {
    if (!isLocalActiveAnswerer || roomState.phase !== 'confirming') return;
    sendWs({
      type: 'answer:confirm',
      checkpoint: roomState.checkpoint,
      phaseSeq: roomState.phaseSeq,
    });
  }, [isLocalActiveAnswerer, roomState.phase, roomState.checkpoint, roomState.phaseSeq, sendWs]);

  const changeOption = useCallback(() => {
    if (!isLocalActiveAnswerer || roomState.phase !== 'confirming') return;
    sendWs({
      type: 'answer:change',
      checkpoint: roomState.checkpoint,
      phaseSeq: roomState.phaseSeq,
    });
    if (roomState.withSound && !mutedRef.current) {
      runHostSpeech(
        [{ text: 'Okay. Tell me one, two, three, or four.' }],
        'Okay. Tell me one, two, three, or four.',
        'ducked',
      );
    }
  }, [isLocalActiveAnswerer, roomState.phase, roomState.checkpoint, roomState.phaseSeq, roomState.withSound, runHostSpeech, sendWs]);

  const repeatQuestion = useCallback(
    (optionsOnly: boolean) => {
      if (!activeQuestion) return;
      if (!roomState.withSound || mutedRef.current) return;
      const chunks: Array<{ text: string; pauseMs?: number }> = optionsOnly
        ? [
            { text: `Option one: ${activeQuestion.options[0]}.`, pauseMs: 360 },
            { text: `Option two: ${activeQuestion.options[1]}.`, pauseMs: 360 },
            { text: `Option three: ${activeQuestion.options[2]}.`, pauseMs: 360 },
            { text: `Option four: ${activeQuestion.options[3]}.`, pauseMs: 360 },
            { text: 'Tell me one, two, three, or four.' },
          ]
        : [
            { text: `Door ${roomState.checkpoint}. ${activeQuestion.question}`, pauseMs: 360 },
            { text: `Option one: ${activeQuestion.options[0]}.`, pauseMs: 360 },
            { text: `Option two: ${activeQuestion.options[1]}.`, pauseMs: 360 },
            { text: `Option three: ${activeQuestion.options[2]}.`, pauseMs: 360 },
            { text: `Option four: ${activeQuestion.options[3]}.`, pauseMs: 360 },
            { text: 'Tell me one, two, three, or four. You can also say the answer.' },
          ];
      runHostSpeech(chunks, activeQuestion.question, 'ducked');
    },
    [activeQuestion, roomState.checkpoint, roomState.withSound, runHostSpeech],
  );

  const handleVoiceCommand = useCallback(
    (cmd: ParsedSpeechCommand) => {
      if (cmd.kind === 'option') {
        selectOption(cmd.optionIndex);
      } else if (cmd.kind === 'confirm') {
        confirmOption();
      } else if (cmd.kind === 'change') {
        changeOption();
      } else if (cmd.kind === 'repeat') {
        repeatQuestion(false);
      } else if (cmd.kind === 'repeat_options') {
        repeatQuestion(true);
      } else if (cmd.kind === 'restart') {
        handleRestart();
      }
    },
    [selectOption, confirmOption, changeOption, repeatQuestion, handleRestart],
  );

  const handleSilenceTimeout = useCallback(() => {
    if (!isLocalActiveAnswerer) return;
    if (roomState.phase !== 'listening' && roomState.phase !== 'confirming') return;
    const prompt =
      roomState.phase === 'confirming'
        ? 'Say confirm to lock in your answer, or say change.'
        : "I didn't hear an answer. Say repeat to hear the question again, or tap one, two, three, or four.";
    if (roomState.withSound && !mutedRef.current) {
      runHostSpeech([{ text: prompt }], prompt, 'ducked');
    } else {
      setHostCaption(prompt);
    }
  }, [isLocalActiveAnswerer, roomState.phase, roomState.withSound, runHostSpeech]);

  const { micStatus } = useVoiceListener({
    enabled:
      isLocalActiveAnswerer &&
      (roomState.phase === 'listening' ||
        roomState.phase === 'confirming' ||
        roomState.phase === 'failed' ||
        roomState.phase === 'victory'),
    isHostSpeaking,
    phase: roomState.phase,
    question: activeQuestion,
    onCommand: handleVoiceCommand,
    onSilenceTimeout: handleSilenceTimeout,
  });

  // Keyboard shortcuts 1–4, Enter, Escape, R during answer phase
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (roomState.phase === 'listening' || roomState.phase === 'confirming') {
        if (e.key === '1') selectOption(1);
        else if (e.key === '2') selectOption(2);
        else if (e.key === '3') selectOption(3);
        else if (e.key === '4') selectOption(4);
        else if (e.key === 'Enter' && roomState.phase === 'confirming') confirmOption();
        else if ((e.key === 'Escape' || e.key === 'Backspace') && roomState.phase === 'confirming')
          changeOption();
        else if (e.key.toLowerCase() === 'r') repeatQuestion(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [roomState.phase, selectOption, confirmOption, changeOption, repeatQuestion]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    audioRef.current?.setMuted(next);
  };

  const toggleHostAudio = () => {
    const next = !hostAudioOnDevice;
    setHostAudioOnDevice(next);
    audioRef.current?.setHostAudioEnabled(next);
    sendWs({ type: 'player:update', hasHostAudio: next });
  };

  const copyInviteLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    navigator.clipboard?.writeText(url.toString()).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const updatePlayerName = (val: string) => {
    setPlayerName(val);
    sessionStorage.setItem('epam_inside_name', val);
    sendWs({ type: 'player:update', name: val });
  };

  const inAnswerPhase =
    roomState.phase === 'narrating' ||
    roomState.phase === 'listening' ||
    roomState.phase === 'confirming';

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0b0f14] text-slate-100 select-none">
      {/* Dedicated Three.js WebGL Mount */}
      <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

      {contextLost && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/95 p-6 text-center">
          <p className="text-base font-medium text-slate-200">
            Graphics context interrupted. Restoring viewport…
          </p>
        </div>
      )}

      {/* OPENING SCREEN (First 20 Seconds): Minimal, building fills screen */}
      {roomState.phase === 'outside' && (
        <div className="absolute inset-0 z-20 flex flex-col justify-end items-center pb-12 px-6 bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent pointer-events-none">
          <div className="flex flex-col items-center gap-3 w-full max-w-sm pointer-events-auto">
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white text-center">
              EPAM Inside
            </h1>
            {assetStatus?.mode === 'dev' && (
              <p className="text-xs font-mono-tabular text-slate-300 text-center">
                Development Scene · {roomState.players.length}/3 Connected
              </p>
            )}

            <button
              type="button"
              onClick={() => handleEnter(true)}
              className="mt-2 w-full py-4 px-8 rounded-xl bg-sky-500 hover:bg-sky-400 active:scale-[0.99] text-slate-950 font-semibold text-lg transition-all shadow-xl cursor-pointer whitespace-nowrap"
            >
              Enter with sound
            </button>

            <button
              type="button"
              onClick={() => handleEnter(false)}
              className="py-2.5 px-5 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              Play quietly
            </button>
          </div>
        </div>
      )}

      {/* EDGE HUD (Active after pressing Enter) */}
      {roomState.phase !== 'outside' && (
        <>
          {/* Top-Left: Small Checkpoint Counter */}
          <div className="absolute top-4 left-4 z-20 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-slate-950/85 border border-white/15 shadow-lg">
            <span className="font-display text-sm sm:text-base font-semibold text-white whitespace-nowrap">
              {roomState.phase === 'victory'
                ? '10 / 10 Complete'
                : `Door ${roomState.checkpoint} / 10`}
            </span>
            <span className="text-slate-500" aria-hidden="true">
              ·
            </span>
            <span className="font-mono-tabular text-xs sm:text-sm text-sky-300 whitespace-nowrap">
              Score {roomState.score}
            </span>
            {roomState.players.length > 1 && activeAnswerer && (
              <>
                <span className="hidden sm:inline text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="hidden sm:inline text-xs text-slate-300 whitespace-nowrap">
                  Turn: {activeAnswerer.name}
                </span>
              </>
            )}
          </div>

          {/* Top-Right: Sound Control + Team Radio Control */}
          <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOpenDrawer((d) => (d === 'sound' ? 'none' : 'sound'))}
              className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-950/85 hover:bg-slate-900 border border-white/15 text-sm font-medium text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              aria-label="Sound control"
            >
              {muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4 text-sky-400" />}
              <span className="hidden sm:inline">{muted ? 'Muted' : 'Sound'}</span>
            </button>

            <button
              type="button"
              onClick={() => setOpenDrawer((d) => (d === 'radio' ? 'none' : 'radio'))}
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl border text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                teamRadio.micOpen
                  ? 'bg-emerald-950/90 border-emerald-400/50 text-emerald-200'
                  : 'bg-slate-950/85 hover:bg-slate-900 border-white/15 text-slate-100'
              }`}
              aria-label="Team radio"
            >
              <Radio className="w-4 h-4" />
              <span className="hidden sm:inline">Team radio</span>
              <span className="font-mono-tabular text-xs text-slate-300">
                {roomState.players.length}/3
              </span>
            </button>
          </div>

          {/* Sound Control Drawer */}
          {openDrawer === 'sound' && (
            <div className="absolute top-16 right-4 z-30 w-72 p-4 rounded-xl bg-slate-950/95 border border-white/15 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white">Audio Settings</span>
                <button
                  type="button"
                  onClick={() => setOpenDrawer('none')}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Close audio settings"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-1">
                <span className="text-sm text-slate-200">Game audio</span>
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    muted ? 'bg-slate-800 text-slate-300' : 'bg-sky-500 text-slate-950'
                  }`}
                >
                  {muted ? 'Off' : 'On'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-1">
                <span className="text-sm text-slate-200">Host audio on this device</span>
                <button
                  type="button"
                  onClick={toggleHostAudio}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    hostAudioOnDevice
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {hostAudioOnDevice ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-1">
                <span className="text-sm text-slate-200">Captions</span>
                <button
                  type="button"
                  onClick={() => setCaptionsEnabled((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    captionsEnabled
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {captionsEnabled ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          )}

          {/* Team Radio & Invite Drawer */}
          {openDrawer === 'radio' && (
            <div className="absolute top-16 right-4 z-30 w-80 p-4 rounded-xl bg-slate-950/95 border border-white/15 shadow-2xl space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-sky-400" />
                  Team Radio · {roomId}
                </span>
                <button
                  type="button"
                  onClick={() => setOpenDrawer('none')}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Close team radio"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-400" htmlFor="presenter-name">
                  Your name
                </label>
                <input
                  id="presenter-name"
                  type="text"
                  maxLength={20}
                  value={playerName}
                  onChange={(e) => updatePlayerName(e.target.value)}
                  placeholder="Speaker name"
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-white/15 text-sm text-white focus:outline-none focus:border-sky-400"
                />
              </div>

              <button
                type="button"
                onClick={copyInviteLink}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                {copiedLink ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                {copiedLink ? 'Invite link copied' : 'Copy 3-person invite link'}
              </button>

              <div className="pt-1 border-t border-white/10 space-y-2">
                <button
                  type="button"
                  onClick={teamRadio.toggleRadioMic}
                  className={`w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                    teamRadio.micOpen
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-sky-500/20 border border-sky-400/40 text-sky-200 hover:bg-sky-500/30'
                  }`}
                >
                  {teamRadio.micOpen ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  {teamRadio.micOpen ? 'Team mic live (click to mute)' : 'Open team radio mic'}
                </button>

                {teamRadio.radioError && (
                  <p className="text-xs text-amber-300">{teamRadio.radioError}</p>
                )}

                <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                  <span>Teammate volume</span>
                  <button
                    type="button"
                    onClick={() => teamRadio.setRadioMuted((m) => !m)}
                    className="text-sky-300 hover:text-white cursor-pointer"
                  >
                    {teamRadio.radioMuted ? 'Unmute team' : 'Mute team'}
                  </button>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={teamRadio.radioMuted ? 0 : teamRadio.radioVolume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    teamRadio.setRadioMuted(v === 0);
                    teamRadio.setRadioVolume(v);
                  }}
                  aria-label="Teammate radio volume"
                  className="w-full accent-sky-400"
                />
              </div>

              <div className="pt-1 border-t border-white/10 space-y-1">
                {roomState.players.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between text-xs py-1 text-slate-200"
                  >
                    <span className="truncate">
                      {p.name}
                      {p.id === playerId ? ' (You)' : ''}
                    </span>
                    <span className="text-slate-400 whitespace-nowrap">
                      {p.id === roomState.activeAnswererId ? 'Answerer' : 'Teammate'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Optional single-line host captions when enabled */}
          {captionsEnabled && hostCaption && !inAnswerPhase && roomState.phase !== 'failed' && roomState.phase !== 'victory' && (
            <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-20 max-w-xl w-[92vw] px-4 py-2 rounded-lg bg-slate-950/85 border border-white/10 text-center text-sm text-slate-200 pointer-events-none">
              {hostCaption}
            </div>
          )}

          {/* EXPLORING CONTROLS: Guide me + Mobile Thumbstick */}
          {roomState.phase === 'exploring' && (
            <>
              {isTouchDevice && (
                <div className="absolute bottom-6 left-5 z-20">
                  <TouchControls
                    onMove={(x, y) => {
                      sceneRef.current?.setTouchMove(x, y);
                    }}
                  />
                </div>
              )}

              <div className="absolute bottom-6 right-5 left-auto sm:left-1/2 sm:-translate-x-1/2 sm:right-auto z-20 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    guideActive ? sceneRef.current?.stopGuide() : sceneRef.current?.startGuide()
                  }
                  className={`flex items-center gap-2 px-5 py-3.5 rounded-xl font-semibold text-sm sm:text-base transition-all shadow-xl cursor-pointer whitespace-nowrap ${
                    guideActive
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-slate-950/90 hover:bg-slate-900 border border-white/20 text-white'
                  }`}
                >
                  <Compass className="w-4 h-4" />
                  {guideActive ? 'Guiding to Door ' + roomState.checkpoint + '…' : 'Guide me'}
                </button>
                {!isTouchDevice && (
                  <span className="text-xs text-slate-300 bg-slate-950/75 px-3 py-1 rounded-md">
                    WASD or Arrows to walk · Drag to look
                  </span>
                )}
              </div>
            </>
          )}

          {/* ANSWER CONTROLS: Revealed ONLY at the active checkpoint */}
          {inAnswerPhase && activeQuestion && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[94vw] max-w-2xl p-4 sm:p-5 rounded-2xl bg-slate-950/92 border border-white/15 shadow-2xl space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs sm:text-sm font-medium text-sky-300">
                  Door {roomState.checkpoint} of 10
                  {activeAnswerer ? ` · Answerer: ${activeAnswerer.name}` : ''}
                </div>
                <div className="text-xs text-slate-300 whitespace-nowrap">
                  {roomState.phase === 'narrating'
                    ? 'Host speaking…'
                    : roomState.phase === 'confirming'
                      ? 'Confirm or change'
                      : micStatus === 'listening'
                        ? 'Listening (voice or tap 1–4)'
                        : 'Tap 1–4 or press keys 1–4'}
                </div>
              </div>

              {captionsEnabled && (
                <p className="font-display text-base sm:text-xl font-semibold text-white leading-snug">
                  {activeQuestion.question}
                </p>
              )}

              {/* 4 Large Numbered Answer Buttons (1–4) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {activeQuestion.options.map((opt, i) => {
                  const num = (i + 1) as 1 | 2 | 3 | 4;
                  const isSelected = roomState.pendingSelection?.optionIndex === num;
                  const disabled = !isLocalActiveAnswerer || roomState.phase === 'narrating';
                  return (
                    <button
                      key={num}
                      type="button"
                      disabled={disabled}
                      onClick={() => selectOption(num)}
                      className={`flex items-center gap-3.5 px-4 py-3.5 min-h-[52px] rounded-xl text-left transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        isSelected
                          ? 'bg-sky-500 text-slate-950 font-bold ring-2 ring-white'
                          : 'bg-slate-900 hover:bg-slate-800 border border-white/15 text-slate-100 font-medium'
                      }`}
                    >
                      <span
                        className={`font-mono-tabular w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 ${
                          isSelected
                            ? 'bg-slate-950 text-sky-400'
                            : 'bg-slate-800 text-sky-300'
                        }`}
                      >
                        {num}
                      </span>
                      <span className="text-sm sm:text-base leading-tight">{opt}</span>
                    </button>
                  );
                })}
              </div>

              {/* Confirm / Change Bar + Repeat Shortcuts */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {roomState.phase === 'confirming' && isLocalActiveAnswerer ? (
                  <div className="flex items-center gap-2.5 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={confirmOption}
                      className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm sm:text-base cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={changeOption}
                      className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm sm:text-base cursor-pointer"
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">
                    {!isLocalActiveAnswerer && activeAnswerer
                      ? `Waiting for ${activeAnswerer.name} to answer`
                      : micStatus === 'denied' || micStatus === 'unavailable'
                        ? 'Microphone off · Tap 1–4 or use keys 1–4'
                        : 'Say 1–4, the answer, or "repeat"'}
                  </div>
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => repeatQuestion(false)}
                    className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/10 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    Repeat
                  </button>
                  <button
                    type="button"
                    onClick={() => repeatQuestion(true)}
                    className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/10 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    Repeat options
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* WRONG CONFIRMED ANSWER: Returned Outside + Spoken/Tapped Restart */}
          {roomState.phase === 'failed' && roomState.lastOutcome && (
            <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-30 w-[92vw] max-w-lg p-6 rounded-2xl bg-slate-950/95 border border-amber-400/30 shadow-2xl space-y-4 text-center">
              <p className="text-xs font-mono-tabular text-amber-300">
                Returned Outside · Door {roomState.lastOutcome.checkpoint}
              </p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                Correct answer: Option {roomState.lastOutcome.correctOption} (
                {
                  QUESTION_BANK[roomState.lastOutcome.checkpoint - 1]?.options[
                    roomState.lastOutcome.correctOption - 1
                  ]
                }
                )
              </h2>
              <p className="text-sm text-slate-300">{roomState.lastOutcome.explanation}</p>
              <button
                type="button"
                onClick={() => handleRestart()}
                className="w-full flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-base cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Restart from entrance
              </button>
            </div>
          )}

          {/* TEN CORRECT FINISH: Final EPAM Team Atrium */}
          {roomState.phase === 'victory' && (
            <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-30 w-[92vw] max-w-lg p-6 rounded-2xl bg-slate-950/92 border border-emerald-400/40 shadow-2xl space-y-4 text-center">
              <p className="text-xs font-mono-tabular text-emerald-300">
                10 / 10 Doors Unlocked · Attempt {roomState.attempt}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                Welcome to the EPAM team!
              </h2>
              <p className="text-sm text-slate-300">
                Look around the final atrium or restart for another team run.
              </p>
              <button
                type="button"
                onClick={() => handleRestart()}
                className="w-full flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-base cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Play again
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
