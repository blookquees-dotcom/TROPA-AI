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
      let message = `Falha na síntese (${res.status}).`;
      try {
        const data = await res.json();
        if (data?.error) message = data.error;
      } catch {
        // Non-JSON error body
      }
      throw new Error(message);
    }
    return await res.blob();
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
          reject(new Error('Não foi possível reproduzir o áudio retornado.'));
        };
        audio.play().catch(reject);
      });
    } finally {
      if (this.currentObjectUrl === objectUrl) {
        URL.revokeObjectURL(objectUrl);
        this.currentObjectUrl = null;
      }
    }
  }

  /**
   * Low-latency pipelined TTS queue: starts fetching & playing the first sentence
   * while simultaneously prefetching subsequent sentences from the LLM stream.
   */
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

          // Prefetch next queued sentence immediately while this one plays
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
            await this.speakBrowserFallbackInternal(item.text, params.language || 'pt-BR', {
              ...callbacks,
              onStart: () => {
                if (!startedEmitted) {
                  startedEmitted = true;
                  callbacks?.onStart?.();
                }
              },
            }, () => cancelled);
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
        // Start prefetch immediately for the first segment (or when queue is short)
        const shouldPrefetch = queue.length < 2 && !anyProviderError;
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

  private speakBrowserFallbackInternal(
    text: string,
    lang: string,
    callbacks: SpeakCallbacks | undefined,
    isCancelled: () => boolean
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || isCancelled()) {
        callbacks?.onAudioFrame?.(ZERO_FRAME);
        resolve();
        return;
      }
      const clean = text.replace(/[`*_#]/g, '').trim().slice(0, 600);
      if (!clean) {
        callbacks?.onAudioFrame?.(ZERO_FRAME);
        resolve();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = lang || 'pt-BR';
      utterance.rate = 1.03;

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

      const finish = () => {
        this.playing = false;
        if (this.decayTimer !== null) {
          window.clearTimeout(this.decayTimer);
          this.decayTimer = null;
        }
        callbacks?.onAmplitude?.(0);
        callbacks?.onAudioFrame?.(ZERO_FRAME);
        resolve();
      };

      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    });
  }

  async speakBrowserFallback(text: string, lang: string, callbacks?: SpeakCallbacks): Promise<void> {
    this.stop();
    await this.speakBrowserFallbackInternal(text, lang, callbacks, () => false);
    callbacks?.onEnd?.();
  }
}

export const universalVoice = new UniversalVoiceEngine();
