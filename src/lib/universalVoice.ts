import type { AudioFrame, VoiceProviderId } from '../types';
import { extractAudioFrame } from './micAnalyser';

export interface SpeakCallbacks {
  onStart?: () => void;
  onAmplitude?: (level: number) => void;
  onAudioFrame?: (frame: AudioFrame) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export interface StreamingSpeechSession {
  enqueue: (sentence: string) => void;
  finish: () => Promise<void>;
  cancel: () => void;
}

const ZERO_FRAME: AudioFrame = { level: 0, bass: 0, mid: 0, treble: 0, bins: null };

async function pickSystemVoice(lang: string): Promise<SpeechSynthesisVoice | null> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  let voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) {
    await new Promise<void>((resolve) => {
      const done = () => {
        window.speechSynthesis.removeEventListener('voiceschanged', done);
        resolve();
      };
      window.speechSynthesis.addEventListener('voiceschanged', done);
      window.setTimeout(done, 200);
    });
    voices = window.speechSynthesis.getVoices();
  }
  if (voices.length === 0) return null;
  const target = (lang || 'pt-BR').toLowerCase();
  const base = target.split('-')[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === target) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(base)) ||
    voices[0] ||
    null
  );
}

class UniversalVoiceEngine {
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private freqBuffer: Uint8Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;
  private abortController: AbortController | null = null;
  private currentObjectUrl: string | null = null;
  private decayTimer: number | null = null;
  private activeSessionCancel: (() => void) | null = null;
  private playing = false;
  private playbackRate = 1;

  setPlaybackRate(rate: number): void {
    const safe = Number.isFinite(rate) ? Math.max(0.7, Math.min(1.5, rate)) : 1;
    this.playbackRate = safe;
    if (this.audioEl) {
      this.audioEl.playbackRate = safe;
    }
  }

  isSpeaking(): boolean {
    return this.playing;
  }

  stop(): void {
    if (this.activeSessionCancel) {
      const cancelFn = this.activeSessionCancel;
      this.activeSessionCancel = null;
      cancelFn();
    }

    this.playing = false;
    this.abortController?.abort();
    this.abortController = null;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.decayTimer !== null) {
      window.clearTimeout(this.decayTimer);
      this.decayTimer = null;
    }

    if (this.audioEl) {
      this.audioEl.onplay = null;
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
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
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.7;
      this.freqBuffer = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
      this.sourceNode = this.audioCtx.createMediaElementSource(this.audioEl);
      this.sourceNode.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
    }
    return this.audioEl;
  }

  private startFrameLoop(callbacks?: SpeakCallbacks): void {
    if (!this.analyser || !this.freqBuffer) return;
    if (!callbacks?.onAmplitude && !callbacks?.onAudioFrame) return;

    const tick = () => {
      if (!this.analyser || !this.freqBuffer || !this.playing) return;
      const frame = extractAudioFrame(this.analyser, this.freqBuffer);
      callbacks?.onAmplitude?.(frame.level);
      callbacks?.onAudioFrame?.(frame);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private async fetchAudioBlob(
    params: { provider: VoiceProviderId; voiceId: string; text: string; language?: string },
    signal: AbortSignal
  ): Promise<Blob> {
    const res = await fetch('/api/voice/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: params.provider,
        voiceId: params.voiceId,
        text: params.text,
        language: params.language || 'pt-BR',
      }),
      signal,
    });
    if (!res.ok) {
      let message = `Falha na síntese de voz (HTTP ${res.status}).`;
      try {
        const data = await res.json();
        if (data?.error) message = data.error;
      } catch {
        // Non-JSON error body
      }
      throw new Error(message);
    }
    const blob = await res.blob();
    if (blob.size === 0) {
      throw new Error('O provedor de voz retornou áudio vazio.');
    }
    return blob;
  }

  private async playBlob(
    blob: Blob,
    signal: AbortSignal,
    callbacks?: SpeakCallbacks
  ): Promise<void> {
    if (signal.aborted) return;
    const objectUrl = URL.createObjectURL(blob);
    this.currentObjectUrl = objectUrl;
    const audio = this.ensureAudioPipeline();
    if (this.audioCtx?.state === 'suspended') {
      await this.audioCtx.resume().catch(() => {});
    }

    audio.src = objectUrl;
    audio.playbackRate = this.playbackRate;
    try {
      await new Promise<void>((resolve, reject) => {
        audio.onplay = () => {
          if (signal.aborted) {
            audio.pause();
            resolve();
            return;
          }
          this.playing = true;
          callbacks?.onStart?.();
          this.startFrameLoop(callbacks);
        };
        audio.onended = () => {
          this.playing = false;
          if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
          }
          callbacks?.onAmplitude?.(0);
          callbacks?.onAudioFrame?.(ZERO_FRAME);
          resolve();
        };
        audio.onerror = () => {
          this.playing = false;
          reject(new Error('Não foi possível decodificar ou reproduzir o áudio retornado.'));
        };
        audio.play().catch((err) => {
          this.playing = false;
          const msg =
            err?.name === 'NotAllowedError'
              ? 'Reprodução automática de áudio bloqueada pelo sistema. Clique em Iniciar chamada.'
              : err?.message || 'Não foi possível iniciar a reprodução de áudio.';
          reject(new Error(msg));
        });
      });
    } finally {
      if (this.currentObjectUrl === objectUrl) {
        URL.revokeObjectURL(objectUrl);
        this.currentObjectUrl = null;
      }
    }
  }

  createStreamingSession(
    params: { provider: VoiceProviderId; voiceId: string; language?: string },
    callbacks?: SpeakCallbacks
  ): StreamingSpeechSession {
    this.stop();

    const controller = new AbortController();
    let cancelled = false;
    let closed = false;
    let startedEmitted = false;
    let anyProviderError = false;
    const queue: Array<{ text: string; blobPromise: Promise<Blob> | null }> = [];
    let notifyNewItem: (() => void) | null = null;

    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      controller.abort();
      queue.length = 0;
      notifyNewItem?.();
      callbacks?.onAmplitude?.(0);
      callbacks?.onAudioFrame?.(ZERO_FRAME);
    };

    this.activeSessionCancel = cancel;

    const wake = () => {
      const fn = notifyNewItem;
      notifyNewItem = null;
      fn?.();
    };

    const waitForItem = () =>
      new Promise<void>((resolve) => {
        if (queue.length > 0 || closed || cancelled) {
          resolve();
          return;
        }
        notifyNewItem = resolve;
      });

    const runner = (async () => {
      try {
        while (!cancelled) {
          if (queue.length === 0) {
            if (closed) break;
            await waitForItem();
            continue;
          }

          const item = queue.shift()!;
          if (cancelled) break;

          if (queue[0] && !queue[0].blobPromise && !anyProviderError) {
            queue[0].blobPromise = this.fetchAudioBlob(
              { ...params, text: queue[0].text },
              controller.signal
            );
          }

          let playedWithProvider = false;
          if (!anyProviderError && item.blobPromise) {
            try {
              const blob = await item.blobPromise;
              if (cancelled) break;
              await this.playBlob(blob, controller.signal, {
                ...callbacks,
                onStart: () => {
                  if (!startedEmitted) {
                    startedEmitted = true;
                    callbacks?.onStart?.();
                  }
                },
              });
              playedWithProvider = true;
            } catch (err: any) {
              if (err?.name === 'AbortError' || cancelled) break;
              anyProviderError = true;
              callbacks?.onError?.(err?.message || 'Erro no provedor de voz.');
            }
          }

          if (!playedWithProvider && !cancelled) {
            const okLocal = await this.speakBrowserFallbackInternal(
              item.text,
              params.language || 'pt-BR',
              {
                ...callbacks,
                onStart: () => {
                  if (!startedEmitted) {
                    startedEmitted = true;
                    callbacks?.onStart?.();
                  }
                },
              },
              () => cancelled
            );
            if (!okLocal && !cancelled) {
              callbacks?.onError?.(
                'Não foi possível reproduzir áudio pelo provedor de voz nem pela voz local do Windows.'
              );
            }
          }
        }
      } finally {
        if (this.activeSessionCancel === cancel) {
          this.activeSessionCancel = null;
        }
        this.playing = false;
        callbacks?.onAmplitude?.(0);
        callbacks?.onAudioFrame?.(ZERO_FRAME);
        if (!cancelled) callbacks?.onEnd?.();
      }
    })();

    return {
      enqueue: (sentence: string) => {
        if (cancelled || closed) return;
        const clean = sentence.replace(/[`*_#]/g, '').trim().slice(0, 600);
        if (!clean) return;
        const shouldPrefetch = queue.length < 3 && !anyProviderError;
        queue.push({
          text: clean,
          blobPromise: shouldPrefetch
            ? this.fetchAudioBlob({ ...params, text: clean }, controller.signal)
            : null,
        });
        wake();
      },
      finish: async () => {
        closed = true;
        wake();
        await runner;
      },
      cancel,
    };
  }

  async speakWithProvider(
    params: {
      provider: VoiceProviderId;
      voiceId: string;
      text: string;
      language?: string;
    },
    callbacks?: SpeakCallbacks
  ): Promise<boolean> {
    this.stop();
    const cleanText = params.text.replace(/[`*_#]/g, '').trim().slice(0, 1200);
    if (!cleanText) {
      callbacks?.onAudioFrame?.(ZERO_FRAME);
      callbacks?.onEnd?.();
      return false;
    }

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const blob = await this.fetchAudioBlob({ ...params, text: cleanText }, controller.signal);
      if (controller.signal.aborted) return false;
      await this.playBlob(blob, controller.signal, callbacks);
      callbacks?.onEnd?.();
      return true;
    } catch (err: any) {
      this.playing = false;
      if (err?.name === 'AbortError') {
        callbacks?.onAmplitude?.(0);
        callbacks?.onAudioFrame?.(ZERO_FRAME);
        return false;
      }
      callbacks?.onAmplitude?.(0);
      callbacks?.onAudioFrame?.(ZERO_FRAME);
      callbacks?.onError?.(err?.message || 'Erro ao gerar voz.');
      return false;
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  private async speakBrowserFallbackInternal(
    text: string,
    lang: string,
    callbacks: SpeakCallbacks | undefined,
    isCancelled: () => boolean
  ): Promise<boolean> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || isCancelled()) {
      callbacks?.onAudioFrame?.(ZERO_FRAME);
      return false;
    }
    const clean = text.replace(/[`*_#]/g, '').trim().slice(0, 600);
    if (!clean) {
      callbacks?.onAudioFrame?.(ZERO_FRAME);
      return false;
    }

    const selectedVoice = await pickSystemVoice(lang || 'pt-BR');
    if (isCancelled()) return false;

    return new Promise<boolean>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = selectedVoice?.lang || lang || 'pt-BR';
      if (selectedVoice) utterance.voice = selectedVoice;
      utterance.rate = Math.max(0.7, Math.min(1.6, this.playbackRate * 1.02));

      const emitDecay = (energy: number) => {
        if (!this.playing || isCancelled()) return;
        callbacks?.onAmplitude?.(energy);
        callbacks?.onAudioFrame?.({
          level: energy,
          bass: energy * 0.85,
          mid: energy,
          treble: energy * 0.55,
          bins: null,
        });
      };

      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        this.playing = false;
        if (this.decayTimer !== null) {
          window.clearTimeout(this.decayTimer);
          this.decayTimer = null;
        }
        callbacks?.onAmplitude?.(0);
        callbacks?.onAudioFrame?.(ZERO_FRAME);
        resolve(ok);
      };

      utterance.onstart = () => {
        this.playing = true;
        callbacks?.onStart?.();
        emitDecay(0.42);
      };

      utterance.onboundary = (event) => {
        if (!this.playing || isCancelled()) return;
        const wordLen = Math.max(1, event.charLength || 4);
        const energy = Math.min(0.88, 0.38 + (wordLen / 12) * 0.5);
        emitDecay(energy);
        if (this.decayTimer !== null) window.clearTimeout(this.decayTimer);
        this.decayTimer = window.setTimeout(() => {
          emitDecay(0.18);
        }, 120);
      };

      utterance.onend = () => done(true);
      utterance.onerror = () => done(false);

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        done(false);
      }
    });
  }

  async speakBrowserFallback(
    text: string,
    lang: string,
    callbacks?: SpeakCallbacks
  ): Promise<boolean> {
    this.stop();
    const ok = await this.speakBrowserFallbackInternal(text, lang, callbacks, () => false);
    callbacks?.onEnd?.();
    return ok;
  }
}

export const universalVoice = new UniversalVoiceEngine();
