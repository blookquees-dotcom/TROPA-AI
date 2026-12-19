import type { VoiceProviderId } from '../types';

export interface SpeakCallbacks {
  onStart?: () => void;
  onAmplitude?: (level: number) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

class UniversalVoiceEngine {
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private rafId: number | null = null;
  private abortController: AbortController | null = null;
  private currentObjectUrl: string | null = null;
  private synthFallbackTimer: number | null = null;

  stop(): void {
    this.abortController?.abort();
    this.abortController = null;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.synthFallbackTimer !== null) {
      window.clearInterval(this.synthFallbackTimer);
      this.synthFallbackTimer = null;
    }

    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
    }

    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private ensureAudioPipeline(): HTMLAudioElement {
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.crossOrigin = 'anonymous';
    }
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx && !this.audioCtx) {
      this.audioCtx = new AudioCtx();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 128;
      this.sourceNode = this.audioCtx.createMediaElementSource(this.audioEl);
      this.sourceNode.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
    }
    return this.audioEl;
  }

  private startAmplitudeLoop(onAmplitude?: (level: number) => void): void {
    if (!this.analyser || !onAmplitude) return;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    const tick = () => {
      if (!this.analyser) return;
      this.analyser.getByteFrequencyData(data);
      let sum = 0;
      const limit = Math.min(20, data.length);
      for (let i = 1; i < limit; i++) sum += data[i];
      const avg = sum / Math.max(1, limit - 1);
      const normalized = Math.min(1, avg / 115);
      onAmplitude(normalized);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  async speakWithProvider(
    params: {
      provider: VoiceProviderId;
      voiceId: string;
      text: string;
      language?: string;
    },
    callbacks?: SpeakCallbacks
  ): Promise<void> {
    this.stop();
    const cleanText = params.text.replace(/[`*_#]/g, '').trim().slice(0, 900);
    if (!cleanText) return;

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const res = await fetch('/api/voice/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: params.provider,
          voiceId: params.voiceId,
          text: cleanText,
          language: params.language || 'pt-BR',
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let message = `Falha na síntese (${res.status}).`;
        try {
          const data = await res.json();
          if (data?.error) message = data.error;
        } catch {
          // Non-JSON error body
        }
        throw new Error(message);
      }

      const blob = await res.blob();
      if (controller.signal.aborted) return;

      const objectUrl = URL.createObjectURL(blob);
      this.currentObjectUrl = objectUrl;
      const audio = this.ensureAudioPipeline();
      if (this.audioCtx?.state === 'suspended') {
        await this.audioCtx.resume().catch(() => {});
      }

      audio.src = objectUrl;
      await new Promise<void>((resolve, reject) => {
        audio.onplay = () => {
          callbacks?.onStart?.();
          this.startAmplitudeLoop(callbacks?.onAmplitude);
        };
        audio.onended = () => {
          if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
          }
          callbacks?.onAmplitude?.(0);
          callbacks?.onEnd?.();
          resolve();
        };
        audio.onerror = () => {
          reject(new Error('Não foi possível reproduzir o áudio retornado.'));
        };
        audio.play().catch(reject);
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      callbacks?.onAmplitude?.(0);
      callbacks?.onError?.(err?.message || 'Erro ao gerar voz.');
      callbacks?.onEnd?.();
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  speakBrowserFallback(text: string, lang: string, callbacks?: SpeakCallbacks): void {
    this.stop();
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      callbacks?.onEnd?.();
      return;
    }
    const clean = text.replace(/[`*_#]/g, '').trim().slice(0, 480);
    if (!clean) return;
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = lang || 'pt-BR';
    utterance.rate = 1.02;
    utterance.onstart = () => {
      callbacks?.onStart?.();
      this.synthFallbackTimer = window.setInterval(() => {
        const level = 0.25 + Math.random() * 0.55;
        callbacks?.onAmplitude?.(level);
      }, 95);
    };
    utterance.onend = () => {
      if (this.synthFallbackTimer !== null) {
        window.clearInterval(this.synthFallbackTimer);
        this.synthFallbackTimer = null;
      }
      callbacks?.onAmplitude?.(0);
      callbacks?.onEnd?.();
    };
    utterance.onerror = () => {
      if (this.synthFallbackTimer !== null) {
        window.clearInterval(this.synthFallbackTimer);
        this.synthFallbackTimer = null;
      }
      callbacks?.onAmplitude?.(0);
      callbacks?.onEnd?.();
    };
    window.speechSynthesis.speak(utterance);
  }
}

export const universalVoice = new UniversalVoiceEngine();
