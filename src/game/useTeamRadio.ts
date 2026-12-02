import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerState } from '../shared/gameData';

interface UseTeamRadioOptions {
  localPlayerId: string;
  players: PlayerState[];
  sendSignal: (type: 'rtc:offer' | 'rtc:answer' | 'rtc:ice', targetId: string, payload: unknown) => void;
  onRadioActiveChange: (active: boolean) => void;
}

export function useTeamRadio({
  localPlayerId,
  players,
  sendSignal,
  onRadioActiveChange,
}: UseTeamRadioOptions) {
  const [micOpen, setMicOpen] = useState(false);
  const [radioMuted, setRadioMuted] = useState(false);
  const [radioVolume, setRadioVolume] = useState(0.85);
  const [radioError, setRadioError] = useState<string | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  const applyVolumeToAll = useCallback((muted: boolean, vol: number) => {
    for (const audioEl of audioElementsRef.current.values()) {
      audioEl.muted = muted;
      audioEl.volume = vol;
    }
  }, []);

  useEffect(() => {
    applyVolumeToAll(radioMuted, radioVolume);
  }, [radioMuted, radioVolume, applyVolumeToAll]);

  const cleanupPeer = useCallback((peerId: string) => {
    const pc = peersRef.current.get(peerId);
    if (pc) {
      pc.close();
      peersRef.current.delete(peerId);
    }
    const audioEl = audioElementsRef.current.get(peerId);
    if (audioEl) {
      audioEl.srcObject = null;
      audioEl.remove();
      audioElementsRef.current.delete(peerId);
    }
  }, []);

  const ensurePeerConnection = useCallback(
    (peerId: string) => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendSignal('rtc:ice', peerId, e.candidate);
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (!stream) return;
        let audioEl = audioElementsRef.current.get(peerId);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.autoplay = true;
          audioEl.setAttribute('playsinline', 'true');
          audioEl.style.display = 'none';
          document.body.appendChild(audioEl);
          audioElementsRef.current.set(peerId, audioEl);
        }
        audioEl.srcObject = stream;
        audioEl.muted = radioMuted;
        audioEl.volume = radioVolume;
        audioEl.play().catch(() => {
          // Autoplay may wait for next user click
        });
      };

      peersRef.current.set(peerId, pc);
      return pc;
    },
    [radioMuted, radioVolume, sendSignal],
  );

  // Sync peer list and initiate offers deterministically (lexicographically smaller ID initiates)
  useEffect(() => {
    const otherIds = new Set(
      players.filter((p) => p.id !== localPlayerId).map((p) => p.id),
    );
    for (const existingId of peersRef.current.keys()) {
      if (!otherIds.has(existingId)) {
        cleanupPeer(existingId);
      }
    }

    if (micOpen && localStreamRef.current) {
      for (const peerId of otherIds) {
        if (!peersRef.current.has(peerId) && localPlayerId < peerId) {
          const pc = ensurePeerConnection(peerId);
          pc.createOffer()
            .then((offer) => pc.setLocalDescription(offer).then(() => offer))
            .then((offer) => sendSignal('rtc:offer', peerId, offer))
            .catch(() => {});
        }
      }
    }
  }, [players, localPlayerId, micOpen, cleanupPeer, ensurePeerConnection, sendSignal]);

  const handleIncomingSignal = useCallback(
    async (type: 'rtc:offer' | 'rtc:answer' | 'rtc:ice', fromId: string, payload: unknown) => {
      try {
        const pc = ensurePeerConnection(fromId);
        if (type === 'rtc:offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendSignal('rtc:answer', fromId, answer);
        } else if (type === 'rtc:answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
        } else if (type === 'rtc:ice') {
          await pc.addIceCandidate(new RTCIceCandidate(payload as RTCIceCandidateInit));
        }
      } catch {
        // Ignore transient ICE/SDP negotiation race
      }
    },
    [ensurePeerConnection, sendSignal],
  );

  const toggleRadioMic = useCallback(async () => {
    if (micOpen) {
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          track.stop();
        }
        localStreamRef.current = null;
      }
      for (const peerId of Array.from(peersRef.current.keys())) {
        cleanupPeer(peerId);
      }
      setMicOpen(false);
      onRadioActiveChange(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setRadioError('Microphone access unavailable in this browser');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localStreamRef.current = stream;
      setRadioError(null);
      setMicOpen(true);
      onRadioActiveChange(true);

      for (const peer of players) {
        if (peer.id === localPlayerId) continue;
        const pc = ensurePeerConnection(peer.id);
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal('rtc:offer', peer.id, offer);
      }
    } catch {
      setRadioError('Microphone permission denied');
      setMicOpen(false);
      onRadioActiveChange(false);
    }
  }, [micOpen, players, localPlayerId, cleanupPeer, ensurePeerConnection, sendSignal, onRadioActiveChange]);

  useEffect(() => {
    return () => {
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) track.stop();
      }
      for (const peerId of Array.from(peersRef.current.keys())) {
        cleanupPeer(peerId);
      }
    };
  }, [cleanupPeer]);

  return {
    micOpen,
    radioMuted,
    setRadioMuted,
    radioVolume,
    setRadioVolume,
    radioError,
    toggleRadioMic,
    handleIncomingSignal,
  };
}
