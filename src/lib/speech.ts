export interface SpeechHandle {
  stop: () => void;
  cancel?: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export function isElectronRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).tropaDesktop);
}

export function shouldUseRecorderFallback(errorCode?: string): boolean {
  if (!errorCode) return false;
  return (
    errorCode === 'network' ||
    errorCode === 'service-not-allowed' ||
    errorCode === 'audio-capture' ||
    errorCode === 'language-not-supported'
  );
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao processar o áudio gravado.'));
    reader.readAsDataURL(blob);
  });
}

export function startVoiceRecognition(callbacks: {
  language?: 'pt-BR' | 'en-US';
  onTranscript: (text: string, isFinal: boolean) => void;
  onEnd: () => void;
  onError: (message: string, code?: string) => void;
}): SpeechHandle | null {
  if (!isSpeechRecognitionSupported()) {
    callbacks.onError('Seu navegador não suporta reconhecimento de voz integrado.', 'unsupported');
    return null;
  }

  const RecognitionCtor =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const recognition = new RecognitionCtor();
  recognition.lang = callbacks.language || 'pt-BR';
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finishedWithError = false;

  recognition.onresult = (event: any) => {
    let transcript = '';
    let isFinal = false;
    for (let i = event.resultIndex; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript;
      if (event.results[i].isFinal) isFinal = true;
    }
    callbacks.onTranscript(transcript.trim(), isFinal);
  };

  recognition.onerror = (event: any) => {
    const code = String(event?.error || '');
    if (code === 'aborted' || code === 'no-speech') return;
    finishedWithError = true;
    if (code === 'not-allowed') {
      callbacks.onError('Permissão de microfone negada no navegador.', code);
    } else if (code === 'audio-capture') {
      callbacks.onError('Nenhum microfone disponível para captura.', code);
    } else if (code === 'network' || code === 'service-not-allowed') {
      callbacks.onError('Reconhecimento integrado indisponível; usando transcrição alternativa.', code);
    } else {
      callbacks.onError('Não foi possível capturar áudio. Tente novamente.', code);
    }
  };

  recognition.onend = () => {
    if (!finishedWithError) {
      callbacks.onEnd();
    }
  };

  try {
    recognition.start();
  } catch {
    callbacks.onError('Não foi possível iniciar o reconhecimento de voz.', 'start-failed');
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // Ignore if already stopped
      }
    },
    cancel: () => {
      finishedWithError = true;
      try {
        recognition.abort();
      } catch {
        // Ignore if already stopped
      }
    },
  };
}

export async function startRecorderDictation(callbacks: {
  deviceId?: string;
  language?: 'pt-BR' | 'en-US';
  onStart?: () => void;
  onTranscribing?: () => void;
  onTranscript: (text: string) => void;
  onEnd: () => void;
  onError: (message: string, opts?: { needsSettings?: boolean }) => void;
}): Promise<SpeechHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    callbacks.onError('Seu ambiente não permite acesso ao microfone.');
    return null;
  }
  if (typeof MediaRecorder === 'undefined') {
    callbacks.onError('Gravação de áudio não suportada neste ambiente.');
    return null;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: callbacks.deviceId ? { ideal: callbacks.deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err: any) {
    const name = String(err?.name || '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      callbacks.onError('Permissão de microfone negada. Libere o acesso nas configurações do Windows ou do navegador.');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      callbacks.onError('Nenhum microfone foi encontrado neste aparelho.');
    } else {
      callbacks.onError('Não foi possível abrir o microfone. Verifique se ele não está ocupado por outro app.');
    }
    return null;
  }

  const mimeType = pickSupportedAudioMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    callbacks.onError('Não foi possível iniciar a gravação de áudio neste formato.');
    return null;
  }

  const chunks: Blob[] = [];
  let cancelled = false;
  let stopped = false;
  let maxTimer: number | null = null;
  const abortController = new AbortController();

  const stopTracks = () => {
    if (maxTimer !== null) {
      window.clearTimeout(maxTimer);
      maxTimer = null;
    }
    stream.getTracks().forEach((t) => t.stop());
  };

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.onerror = () => {
    stopTracks();
    if (cancelled) return;
    callbacks.onError('Erro ao gravar áudio do microfone. Tente novamente.');
    callbacks.onEnd();
  };

  recorder.onstop = async () => {
    const finalMime = recorder.mimeType || mimeType || 'audio/webm';
    stopTracks();
    if (cancelled) return;

    const blob = new Blob(chunks, { type: finalMime });
    if (blob.size < 600) {
      callbacks.onError('Áudio muito curto. Fale um pouco mais antes de parar.');
      callbacks.onEnd();
      return;
    }

    callbacks.onTranscribing?.();
    try {
      const audioDataUrl = await blobToDataUrl(blob);
      const res = await fetch('/api/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioDataUrl,
          language: callbacks.language || 'pt-BR',
        }),
        signal: abortController.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const needsSettings = data?.code === 'STT_KEY_MISSING' || res.status === 401;
        callbacks.onError(
          String(
            data?.error ||
              'Não foi possível transcrever o áudio. Configure uma chave Google AI ou OpenAI em Configurações.'
          ),
          { needsSettings }
        );
        return;
      }
      const text = String(data?.text || '').trim();
      if (!text) {
        callbacks.onError('Não entendi nenhuma fala no áudio gravado. Tente novamente.');
        return;
      }
      callbacks.onTranscript(text);
    } catch (err: any) {
      if (err?.name === 'AbortError' || cancelled) return;
      callbacks.onError('Falha ao enviar o áudio para transcrição.');
    } finally {
      if (!cancelled) callbacks.onEnd();
    }
  };

  try {
    recorder.start(250);
    callbacks.onStart?.();
    maxTimer = window.setTimeout(() => {
      if (!stopped && recorder.state !== 'inactive') {
        stopped = true;
        recorder.stop();
      }
    }, 60_000);
  } catch {
    stopTracks();
    callbacks.onError('Não foi possível iniciar a gravação do microfone.');
    return null;
  }

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        stopTracks();
        callbacks.onEnd();
      }
    },
    cancel: () => {
      cancelled = true;
      stopped = true;
      abortController.abort();
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // Ignore
      }
      stopTracks();
    },
  };
}

export function speakPtBr(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const clean = text.replace(/[`*_#]/g, '').slice(0, 420);
  if (!clean) return;
  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.lang = 'pt-BR';
  utterance.rate = 1.03;
  utterance.pitch = 0.96;
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
}
