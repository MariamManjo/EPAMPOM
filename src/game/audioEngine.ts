import { formatForSpeech, type QuizQuestion } from '../shared/gameData';

export interface VoiceHostAdapter {
  speak(text: string, opts?: { rate?: number; pitch?: number }): Promise<void>;
  speakSequence(chunks: Array<{ text: string; pauseMs?: number }>): Promise<void>;
  stop(): void;
  isSpeaking(): boolean;
}

export class GameAudioEngine implements VoiceHostAdapter {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicStarted = false;
  private musicNodes: AudioNode[] = [];
  private speaking = false;
  private speechGeneration = 0;
  private muted = false;
  private hostAudioEnabled = true;
  private preferredVoice: SpeechSynthesisVoice | null = null;
  private currentMusicLevel = 0.12;

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const pickVoice = () => {
        const voices = window.speechSynthesis.getVoices();
        if (!voices.length) return;
        this.preferredVoice =
          voices.find((v) => /en[-_](US|GB)/i.test(v.lang) && /natural|google|samantha|daniel|alex|aria/i.test(v.name)) ||
          voices.find((v) => /^en/i.test(v.lang)) ||
          voices[0];
      };
      pickVoice();
      window.speechSynthesis.onvoiceschanged = pickVoice;
    }
  }

  public async unlockAudio(): Promise<void> {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.ctx && AudioCtx) {
      this.ctx = new AudioCtx();
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.muted ? 0 : 0.12;
      this.musicGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.muted ? 0 : 0.45;
      this.sfxGain.connect(this.ctx.destination);
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (this.ctx && !this.musicStarted) {
      this.startAmbientPad();
    }

    // Prime Web Speech synthesis cleanly on user gesture
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const primer = new SpeechSynthesisUtterance(' ');
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      } catch {
        // Ignore if browser blocks empty utterance
      }
    }
  }

  private startAmbientPad() {
    if (!this.ctx || !this.musicGain || this.musicStarted) return;
    this.musicStarted = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.7;
    filter.connect(this.musicGain);

    // Warm architectural chord pad: C3, G3, D4, E4
    const freqs = [130.81, 196.0, 293.66, 329.63];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = freqs[i];
      osc.detune.value = (i - 1.5) * 4;
      oscGain.gain.value = 0.18 / freqs.length;
      osc.connect(oscGain);
      oscGain.connect(filter);
      osc.start();
      this.musicNodes.push(osc, oscGain);
    }

    // Gentle LFO breathing on the lowpass filter
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.11;
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();
    this.musicNodes.push(lfo, lfoGain, filter);
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.muted) {
      this.stop();
    }
    this.updateMusicGain(this.currentMusicLevel);
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : 0.45, this.ctx.currentTime, 0.05);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setHostAudioEnabled(enabled: boolean) {
    this.hostAudioEnabled = enabled;
    if (!enabled) {
      this.stop();
    }
  }

  public isHostAudioEnabled(): boolean {
    return this.hostAudioEnabled;
  }

  public setMusicLevel(level: 'ducked' | 'normal' | 'victory') {
    const map = { ducked: 0.032, normal: 0.13, victory: 0.28 };
    this.currentMusicLevel = map[level];
    this.updateMusicGain(this.currentMusicLevel);
  }

  private updateMusicGain(target: number) {
    if (!this.ctx || !this.musicGain) return;
    const finalTarget = this.muted ? 0 : target;
    this.musicGain.gain.setTargetAtTime(finalTarget, this.ctx.currentTime, 0.25);
  }

  public playLatchSound() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    // Crisp mechanical latch click
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.065);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.08);

    // Soft secondary bolt settle
    const osc2 = this.ctx.createOscillator();
    const g2 = this.ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(340, now + 0.09);
    osc2.frequency.exponentialRampToValueAtTime(190, now + 0.16);
    g2.gain.setValueAtTime(0.14, now + 0.09);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc2.connect(g2);
    g2.connect(this.sfxGain);
    osc2.start(now + 0.09);
    osc2.stop(now + 0.18);
  }

  public playArrivalChime() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.sfxGain) return;
      const t = now + i * 0.12;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  public playDoorUnlockSound() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.playLatchSound();
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, i) => {
      if (!this.ctx || !this.sfxGain) return;
      const t = now + 0.08 + i * 0.065;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  public playWrongSound() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const notes = [246.94, 196.0];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.sfxGain) return;
      const t = now + i * 0.16;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.34);
    });
  }

  public playVictoryFanfare() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.sfxGain) return;
      const t = now + i * 0.09;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 1.15);
    });
  }

  public isSpeaking(): boolean {
    return this.speaking;
  }

  public stop(): void {
    this.speechGeneration += 1;
    this.speaking = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  public async speak(text: string, opts?: { rate?: number; pitch?: number }): Promise<void> {
    return this.speakSequence([{ text }], opts);
  }

  public async speakSequence(
    chunks: Array<{ text: string; pauseMs?: number }>,
    opts?: { rate?: number; pitch?: number },
  ): Promise<void> {
    this.stop();
    if (this.muted || !this.hostAudioEnabled) {
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    const gen = this.speechGeneration;
    this.speaking = true;

    try {
      for (const chunk of chunks) {
        if (gen !== this.speechGeneration || this.muted || !this.hostAudioEnabled) break;
        const cleanText = formatForSpeech(chunk.text);
        await this.speakSingleUtterance(cleanText, gen, opts);
        if (gen !== this.speechGeneration) break;
        if (chunk.pauseMs && chunk.pauseMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, chunk.pauseMs));
        }
      }
    } finally {
      if (gen === this.speechGeneration) {
        this.speaking = false;
      }
    }
  }

  private speakSingleUtterance(
    text: string,
    gen: number,
    opts?: { rate?: number; pitch?: number },
  ): Promise<void> {
    return new Promise((resolve) => {
      if (gen !== this.speechGeneration) {
        resolve();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      if (this.preferredVoice) utterance.voice = this.preferredVoice;
      utterance.lang = 'en-US';
      utterance.rate = opts?.rate ?? 0.98;
      utterance.pitch = opts?.pitch ?? 1.0;

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        resolve();
      };

      // Watchdog prevents browser speechSynthesis bugs from locking the quiz
      const estimatedMs = Math.max(4000, text.length * 110 + 2500);
      const watchdog = setTimeout(done, estimatedMs);

      utterance.onend = done;
      utterance.onerror = done;

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        done();
      }
    });
  }
}

export type ParsedSpeechCommand =
  | { kind: 'option'; optionIndex: 1 | 2 | 3 | 4 }
  | { kind: 'confirm' }
  | { kind: 'change' }
  | { kind: 'repeat' }
  | { kind: 'repeat_options' }
  | { kind: 'restart' }
  | { kind: 'unknown' };

const OPTION_SYNONYMS: Array<[RegExp, string]> = [
  [/\b(?:c\s*sharp|see\s*sharp|c#|c-sharp|csharp)\b/i, 'C#'],
  [/\b(?:c\s*plus\s*plus|see\s*plus\s*plus|c\+\+)\b/i, 'C++'],
  [/\b(?:java\s*script|javascript|js)\b/i, 'JavaScript'],
  [/\b(?:java)\b/i, 'Java'],
  [/\b(?:a\s*b\s*a\s*p|abap|uh\s*bap|a\.b\.a\.p)\b/i, 'ABAP'],
  [/\b(?:s\s*q\s*l|sql|sequel|es\s*queue\s*el)\b/i, 'SQL'],
  [/\b(?:power\s*b\s*i|powerbi)\b/i, 'Power BI'],
  [/\b(?:h\s*t\s*m\s*l|html)\b/i, 'HTML'],
  [/\b(?:c\s*s\s*s|css)\b/i, 'CSS'],
  [/\b(?:p\s*h\s*p|php)\b/i, 'PHP'],
  [/\b(?:python)\b/i, 'Python'],
  [/\b(?:ruby)\b/i, 'Ruby'],
  [/\b(?:swift)\b/i, 'Swift'],
  [/\b(?:kotlin)\b/i, 'Kotlin'],
  [/\b(?:golang|go\s*lang)\b/i, 'Go'],
  [/\b(?:docker)\b/i, 'Docker'],
  [/\b(?:git)\b/i, 'Git'],
  [/\b(?:excel)\b/i, 'Excel'],
  [/\b(?:photoshop|photo\s*shop)\b/i, 'Photoshop'],
  [/\b(?:stripe)\b/i, 'Stripe'],
  [/\b(?:speed)\b/i, 'Speed'],
  [/\b(?:quality)\b/i, 'Quality'],
  [/\b(?:colou?r)\b/i, 'Color'],
  [/\b(?:storage)\b/i, 'Storage'],
  [/\b(?:deletion|delete)\b/i, 'Deletion'],
  [/\b(?:encryption|encrypt)\b/i, 'Encryption'],
  [/\b(?:migration|migrate)\b/i, 'Migration'],
  [/\b(?:visuali[sz]ation|visual)\b/i, 'Visualization'],
];

export function parseSpokenInput(
  rawTranscript: string,
  question: QuizQuestion | null,
  phase: 'listening' | 'confirming' | 'failed' | 'victory',
): ParsedSpeechCommand {
  const t = rawTranscript.trim().toLowerCase();
  if (!t) return { kind: 'unknown' };

  if (phase === 'failed' || phase === 'victory') {
    if (/\b(?:restart|try again|play again|start over|enter)\b/.test(t)) {
      return { kind: 'restart' };
    }
    return { kind: 'unknown' };
  }

  if (/\b(?:repeat options|say the options|options again)\b/.test(t)) {
    return { kind: 'repeat_options' };
  }
  if (/\b(?:repeat|again|say that again|pardon)\b/.test(t)) {
    return { kind: 'repeat' };
  }
  if (/\b(?:change|cancel|wait|back|different|switch)\b/.test(t)) {
    return { kind: 'change' };
  }

  if (phase === 'confirming') {
    if (/\b(?:confirm|yes|correct|lock it in|submit|yeah|yep|okay|ok|sure|right)\b/.test(t)) {
      return { kind: 'confirm' };
    }
    if (/\b(?:no|nope|wrong)\b/.test(t)) {
      return { kind: 'change' };
    }
  }

  // Check spoken option names first (especially multi-word / specific tech terms)
  if (question) {
    for (const [regex, canonical] of OPTION_SYNONYMS) {
      if (regex.test(t)) {
        const idx = question.options.findIndex(
          (opt) => opt.toLowerCase() === canonical.toLowerCase(),
        );
        if (idx >= 0) {
          return { kind: 'option', optionIndex: (idx + 1) as 1 | 2 | 3 | 4 };
        }
      }
    }
    // Check "go" specifically only when "Go" is one of the 4 options
    if (/\bgo\b/.test(t)) {
      const idx = question.options.findIndex((opt) => opt.toLowerCase() === 'go');
      if (idx >= 0) {
        return { kind: 'option', optionIndex: (idx + 1) as 1 | 2 | 3 | 4 };
      }
    }
  }

  // Check numbers and ordinals
  if (/\b(?:option\s*)?(?:1|one|first|won)\b/.test(t)) {
    return { kind: 'option', optionIndex: 1 };
  }
  if (/\b(?:option\s*)?(?:2|two|second|too|to)\b/.test(t)) {
    return { kind: 'option', optionIndex: 2 };
  }
  if (/\b(?:option\s*)?(?:3|three|third|tree)\b/.test(t)) {
    return { kind: 'option', optionIndex: 3 };
  }
  if (/\b(?:option\s*)?(?:4|four|fourth|fore|for)\b/.test(t)) {
    return { kind: 'option', optionIndex: 4 };
  }

  return { kind: 'unknown' };
}
