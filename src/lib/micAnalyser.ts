import type { AudioFrame } from '../types';

export interface MicAnalyserHandle {
  stop: () => void;
  setPaused: (paused: boolean) => void;
  isPaused: () => boolean;
}

export interface VadCallbacks {
  onSpeechStart?: () => void;
  onSpeechEnd?: (durationMs: number) => void;
  /** Minimum silence duration (ms) after voice before firing onSpeechEnd. */
  endpointSilenceMs?: number;
}

function extractAudioFrame(analyser: AnalyserNode, data: Uint8Array<ArrayBuffer>): AudioFrame {
  analyser.getByteFrequencyData(data);
  const len = data.length;
  const bassEnd = Math.max(2, Math.floor(len * 0.12));
  const midEnd = Math.max(bassEnd + 2, Math.floor(len * 0.48));

  let bassSum = 0;
  let midSum = 0;
  let trebleSum = 0;
  let totalSum = 0;

  for (let i = 0; i < len; i++) {
    const v = data[i];
    totalSum += v;
    if (i < bassEnd) bassSum += v;
    else if (i < midEnd) midSum += v;
    else trebleSum += v;
  }

  const bass = Math.min(1, (bassSum / Math.max(1, bassEnd)) / 170);
  const mid = Math.min(1, (midSum / Math.max(1, midEnd - bassEnd)) / 135);
  const treble = Math.min(1, (trebleSum / Math.max(1, len - midEnd)) / 100);
  const level = Math.min(1, (totalSum / Math.max(1, len)) / 110);

  return { level, bass, mid, treble, bins: data };
}

export async function startMicAnalyser(options: {
  deviceId?: string;
  onFrame: (frame: AudioFrame) => void;
  onError?: (message: string) => void;
  vad?: VadCallbacks;
}): Promise<MicAnalyserHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    options.onError?.('Captura de microfone não suportada neste ambiente.');
    return null;
  }

  try {
    const constraints: MediaStreamConstraints = {
      audio: {
        deviceId: options.deviceId ? { ideal: options.deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.68;
    source.connect(analyser);

    const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    let paused = false;
    let stopped = false;
    let rafId: number | null = null;

    // Adaptive Voice Activity Detection (VAD) + endpoint state
    let noiseFloor = 0.04;
    let speaking = false;
    let speechStartedAt = 0;
    let lastVoiceAt = 0;
    let voiceFrames = 0;
    const endpointMs = options.vad?.endpointSilenceMs ?? 1050;

    const resetVad = () => {
      speaking = false;
      speechStartedAt = 0;
      lastVoiceAt = 0;
      voiceFrames = 0;
    };

    const tick = () => {
      if (stopped) return;
      if (!paused) {
        const frame = extractAudioFrame(analyser, data);
        options.onFrame(frame);

        if (options.vad) {
          const now = performance.now();
          // Vocal energy weighs mid frequencies higher than fan/rumble bass
          const vocalEnergy = frame.mid * 0.62 + frame.level * 0.38;
          const threshold = Math.max(0.11, noiseFloor * 2.25);

          if (!speaking) {
            if (vocalEnergy > threshold) {
              voiceFrames++;
              if (voiceFrames >= 3) {
                speaking = true;
                speechStartedAt = now;
                lastVoiceAt = now;
                options.vad.onSpeechStart?.();
              }
            } else {
              voiceFrames = 0;
              // Gently adapt noise floor only during silence
              noiseFloor = noiseFloor * 0.96 + Math.min(0.18, vocalEnergy) * 0.04;
            }
          } else {
            if (vocalEnergy > threshold * 0.78) {
              lastVoiceAt = now;
            } else if (now - lastVoiceAt >= endpointMs) {
              const duration = Math.max(0, lastVoiceAt - speechStartedAt);
              resetVad();
              if (duration >= 180) {
                options.vad.onSpeechEnd?.(duration);
              }
            }
          }
        }
      } else {
        resetVad();
        options.onFrame({ level: 0, bass: 0, mid: 0, treble: 0, bins: null });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return {
      stop: () => {
        if (stopped) return;
        stopped = true;
        resetVad();
        if (rafId !== null) cancelAnimationFrame(rafId);
        stream.getTracks().forEach((t) => t.stop());
        source.disconnect();
        void ctx.close().catch(() => {});
        options.onFrame({ level: 0, bass: 0, mid: 0, treble: 0, bins: null });
      },
      setPaused: (nextPaused: boolean) => {
        paused = nextPaused;
        if (nextPaused) resetVad();
        stream.getAudioTracks().forEach((track) => {
          track.enabled = !nextPaused;
        });
        if (nextPaused) {
          options.onFrame({ level: 0, bass: 0, mid: 0, treble: 0, bins: null });
        }
      },
      isPaused: () => paused,
    };
  } catch (err: any) {
    const name = err?.name;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      options.onError?.('Permissão de microfone negada pelo sistema.');
    } else if (name === 'NotFoundError') {
      options.onError?.('Nenhum microfone encontrado neste dispositivo.');
    } else {
      options.onError?.('Não foi possível iniciar a captura do microfone.');
    }
    return null;
  }
}

export { extractAudioFrame };
