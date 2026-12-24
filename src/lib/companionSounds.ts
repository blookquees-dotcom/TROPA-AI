import type { CompanionPillState, CompanionSoundSettings } from '../types';

/**
 * Zero-dependency Web Audio synthesizer for TROPA AI 5.0 Desktop Companion.
 * Generates clean, futuristic, non-intrusive feedback tones for all 7 states
 * plus soft repeating activity ticks during background task execution.
 */
class CompanionSoundEngine {
  private ctx: AudioContext | null = null;
  private tickTimer: number | null = null;
  private settings: CompanionSoundSettings = {
    enabled: true,
    volume: 0.45,
    activityTicks: true,
    events: {
      activating: true,
      listening: true,
      thinking: true,
      executing: true,
      awaiting_auth: true,
      done: true,
      error: true,
    },
  };

  public configure(next?: CompanionSoundSettings) {
    if (!next) return;
    this.settings = {
      ...next,
      volume: Math.min(1, Math.max(0, Number(next.volume) || 0)),
    };
    if (!this.settings.enabled || !this.settings.activityTicks) {
      this.stopActivityTicks();
    }
  }

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType = 'sine',
    gainFactor = 1,
    delaySec = 0
  ) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const vol = Math.max(0.001, Math.min(0.28, this.settings.volume * 0.22 * gainFactor));
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public playState(state: Exclude<CompanionPillState, 'idle'>, force = false) {
    if (!force && (!this.settings.enabled || !this.settings.events?.[state])) {
      return;
    }
    switch (state) {
      case 'activating':
        this.playTone(420, 680, 0.12, 'sine', 0.9, 0);
        this.playTone(680, 920, 0.14, 'triangle', 0.7, 0.09);
        break;
      case 'listening':
        this.playTone(540, 740, 0.11, 'sine', 0.75, 0);
        break;
      case 'thinking':
        this.playTone(360, 440, 0.13, 'sine', 0.45, 0);
        this.playTone(480, 390, 0.12, 'sine', 0.35, 0.14);
        break;
      case 'executing':
        this.playTone(620, 620, 0.055, 'triangle', 0.35, 0);
        break;
      case 'awaiting_auth':
        this.playTone(520, 520, 0.12, 'triangle', 0.7, 0);
        this.playTone(660, 660, 0.16, 'triangle', 0.7, 0.15);
        break;
      case 'done':
        this.stopActivityTicks();
        this.playTone(523.25, 523.25, 0.11, 'sine', 0.75, 0);
        this.playTone(659.25, 659.25, 0.12, 'sine', 0.75, 0.09);
        this.playTone(783.99, 783.99, 0.22, 'sine', 0.85, 0.18);
        break;
      case 'error':
        this.stopActivityTicks();
        this.playTone(280, 210, 0.15, 'sawtooth', 0.45, 0);
        this.playTone(210, 150, 0.2, 'sawtooth', 0.4, 0.14);
        break;
    }
  }

  public startActivityTicks() {
    if (!this.settings.enabled || !this.settings.activityTicks || !this.settings.events?.executing) {
      return;
    }
    this.stopActivityTicks();
    if (typeof window === 'undefined') return;
    this.playTone(640, 640, 0.04, 'triangle', 0.22, 0);
    this.tickTimer = window.setInterval(() => {
      if (!this.settings.enabled || !this.settings.activityTicks) {
        this.stopActivityTicks();
        return;
      }
      this.playTone(640, 590, 0.038, 'triangle', 0.18, 0);
    }, 950);
  }

  public stopActivityTicks() {
    if (this.tickTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  public playAlarmChime(repeats = 3) {
    if (typeof window === 'undefined') return;
    const total = Math.min(5, Math.max(1, Math.round(repeats)));
    for (let r = 0; r < total; r++) {
      const offset = r * 1.15;
      this.playTone(659.25, 659.25, 0.16, 'triangle', 1.25, offset);
      this.playTone(880, 880, 0.18, 'triangle', 1.25, offset + 0.18);
      this.playTone(1046.5, 1046.5, 0.34, 'sine', 1.35, offset + 0.36);
    }
  }
}

export const companionSounds = new CompanionSoundEngine();
