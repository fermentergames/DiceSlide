export type SfxName =
  | 'place'
  | 'merge'
  | 'move'
  | 'hit'
  | 'hurt'
  | 'shoot'
  | 'launch'
  | 'flame'
  | 'explode'
  | 'block'
  | 'hazard'
  | 'wave'
  | 'expand'
  | 'spawn'
  | 'enemyHurt'
  | 'enemyDeath'
  | 'win'
  | 'lose'
  | 'trigger'
  | 'ui';

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      return this.ctx;
    }
    const legacyWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
    const Ctor = window.AudioContext ?? legacyWindow.webkitAudioContext;
    if (!Ctor) {
      return null;
    }
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      return ctx;
    } catch {
      return null;
    }
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) {
      this.master.gain.value = muted ? 0 : 0.42;
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  play(name: SfxName): void {
    if (this.muted) {
      return;
    }
    try {
      const ctx = this.ensureContext();
      if (!ctx) {
        return;
      }
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      switch (name) {
        case 'place':
          this.tone(250, 0, 0.1, 'sine', 0.1, 150);
          break;
        case 'merge':
          this.tone(420, 0, 0.16, 'sine', 0.105, 830);
          this.tone(620, 0.05, 0.14, 'triangle', 0.05, 1080);
          break;
        case 'move':
          this.tone(330, 0, 0.06, 'triangle', 0.065, 400);
          break;
        case 'hit':
          this.tone(190, 0, 0.12, 'square', 0.055, 85);
          this.tone(360, 0, 0.07, 'triangle', 0.05, 170);
          break;
        case 'hurt':
          this.tone(220, 0, 0.26, 'sawtooth', 0.045, 95);
          this.tone(140, 0.04, 0.24, 'sine', 0.085, 70);
          break;
        case 'shoot':
          this.tone(760, 0, 0.09, 'square', 0.04, 280);
          break;
        case 'launch':
          this.tone(240, 0, 0.2, 'triangle', 0.07, 460);
          break;
        case 'flame':
          this.tone(180, 0, 0.28, 'sawtooth', 0.045, 420);
          this.tone(520, 0.02, 0.18, 'triangle', 0.035, 220);
          break;
        case 'explode':
          this.tone(120, 0, 0.32, 'square', 0.06, 45);
          this.tone(260, 0, 0.18, 'sawtooth', 0.045, 70);
          break;
        case 'block':
          this.tone(170, 0, 0.14, 'square', 0.055, 85);
          this.tone(320, 0, 0.07, 'triangle', 0.04, 140);
          break;
        case 'hazard':
          this.tone(150, 0, 0.22, 'sawtooth', 0.032, 70);
          break;
        case 'wave':
          this.tone(523.25, 0, 0.12, 'triangle', 0.07);
          this.tone(659.25, 0.11, 0.17, 'triangle', 0.07);
          break;
        case 'expand':
          this.tone(300, 0, 0.42, 'triangle', 0.055, 900);
          this.tone(450, 0.18, 0.36, 'sine', 0.05, 1180);
          break;
        case 'spawn':
          this.tone(150, 0, 0.09, 'sine', 0.055, 90);
          this.tone(360, 0.01, 0.12, 'triangle', 0.055, 720);
          this.tone(720, 0.05, 0.1, 'sine', 0.035, 980);
          break;
        case 'enemyHurt':
          this.tone(250, 0, 0.08, 'square', 0.042, 120);
          this.tone(430, 0, 0.06, 'triangle', 0.035, 180);
          break;
        case 'enemyDeath':
          this.tone(540, 0, 0.09, 'triangle', 0.045, 900);
          this.tone(150, 0.01, 0.27, 'square', 0.07, 45);
          this.tone(320, 0.02, 0.17, 'sawtooth', 0.048, 70);
          break;
        case 'win':
          this.tone(523.25, 0, 0.18, 'triangle', 0.075);
          this.tone(659.25, 0.12, 0.18, 'triangle', 0.075);
          this.tone(783.99, 0.24, 0.2, 'triangle', 0.075);
          this.tone(1046.5, 0.38, 0.34, 'triangle', 0.08);
          break;
        case 'lose':
          this.tone(392, 0, 0.24, 'triangle', 0.07, 330);
          this.tone(261.63, 0.2, 0.42, 'triangle', 0.075, 190);
          break;
        case 'trigger':
          this.tone(620, 0, 0.11, 'triangle', 0.045, 880);
          this.tone(930, 0.05, 0.12, 'sine', 0.03, 1180);
          break;
        case 'ui':
          this.tone(560, 0, 0.045, 'triangle', 0.04);
          break;
      }
    } catch {
      // Audio is optional polish; never let it interrupt play.
    }
  }

  private tone(
    frequency: number,
    offset: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    endFrequency?: number,
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) {
      return;
    }
    const start = ctx.currentTime + offset;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency !== undefined) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), start + duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + Math.min(0.015, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  }
}
