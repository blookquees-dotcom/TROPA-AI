export interface SpeechHandle {
  stop: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export function startVoiceRecognition(callbacks: {
  onTranscript: (text: string, isFinal: boolean) => void;
  onEnd: () => void;
  onError: (message: string) => void;
}): SpeechHandle | null {
  if (!isSpeechRecognitionSupported()) {
    callbacks.onError('Seu navegador não suporta reconhecimento de voz integrado.');
    return null;
  }

  const RecognitionCtor =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const recognition = new RecognitionCtor();
  recognition.lang = 'pt-BR';
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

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
    const code = event?.error;
    if (code === 'not-allowed') {
      callbacks.onError('Permissão de microfone negada no navegador.');
    } else if (code !== 'aborted' && code !== 'no-speech') {
      callbacks.onError('Não foi possível capturar áudio. Tente novamente.');
    }
  };

  recognition.onend = () => {
    callbacks.onEnd();
  };

  recognition.start();
  return {
    stop: () => {
      try {
        recognition.abort();
      } catch {
        // Ignore if already stopped
      }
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
