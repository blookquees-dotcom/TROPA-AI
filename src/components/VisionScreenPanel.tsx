import { useRef, useState, type ChangeEvent } from 'react';
import { Monitor, Upload, Eye, ArrowRight, StopCircle } from 'lucide-react';
import type { ThinkingDepth } from '../types';

interface VisionScreenPanelProps {
  thinkingLevel: ThinkingDepth;
  onSendImageToConsole: (imageDataUrl: string, suggestionText: string) => void;
  onAuditLog: (title: string, detail: string, severity: 'info' | 'success' | 'warning' | 'error' | 'security') => void;
}

export function VisionScreenPanel({
  thinkingLevel,
  onSendImageToConsole,
  onAuditLog,
}: VisionScreenPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [sharing, setSharing] = useState(false);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [question, setQuestion] = useState(
    'Identifique janelas abertas, erros visíveis e sugira a próxima ação recomendada no Windows 11.'
  );
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [reasoning, setReasoning] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setSharing(false);
  };

  const handleStartScreenShare = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      stream.getVideoTracks()[0].addEventListener('ended', stopStream);
      setSharing(true);
      onAuditLog('Compartilhamento de tela iniciado', 'Captura ao vivo pronta para leitura visual.', 'info');
    } catch {
      setError('Compartilhamento cancelado ou bloqueado pelo navegador. Você também pode enviar uma captura de tela (PNG/JPG).');
    }
  };

  const handleCaptureFrame = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    const maxW = 1280;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    setSnapshotUrl(dataUrl);
    setAnalysis(null);
    onAuditLog('Frame capturado', `${canvas.width}x${canvas.height} pronto para análise.`, 'info');
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Selecione um arquivo de imagem válido (PNG, JPEG ou WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSnapshotUrl(reader.result);
        setAnalysis(null);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyze = async () => {
    if (!snapshotUrl) return;
    setAnalyzing(true);
    setError(null);
    try {
      const res = await fetch('/api/agent/analyze-screen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl: snapshotUrl,
          question,
          thinkingLevel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Falha ao analisar captura de tela.');
      }
      setAnalysis(data.analysis);
      setReasoning(data.reasoningSummary || null);
      onAuditLog('Visão de tela analisada', `Modelo: ${data.modelUsed}`, 'success');
    } catch (err: any) {
      setError(err?.message || 'Erro ao analisar tela.');
      onAuditLog('Falha na leitura de tela', err?.message || 'Erro desconhecido', 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="flex flex-col h-full max-w-[1040px] mx-auto px-5 sm:px-8 py-6 gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">Visão de tela</h1>
          <p className="text-xs text-slate-400">
            Compartilhe uma janela ou envie uma captura para o agente compreender o contexto visual e diagnosticar erros.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {sharing ? (
            <button
              type="button"
              onClick={stopStream}
              className="px-3.5 py-2 rounded-lg border border-rose-800 bg-rose-950/50 text-rose-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <StopCircle className="w-3.5 h-3.5" />
              <span>Encerrar tela</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartScreenShare}
              className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Compartilhar tela</span>
            </button>
          )}

          <label className="px-3.5 py-2 rounded-lg border border-slate-700 bg-[#0D131C] hover:bg-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            <span>Enviar imagem</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileUpload} className="sr-only" />
          </label>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg bg-amber-950/40 border border-amber-900/60 text-xs text-amber-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border border-slate-800 bg-[#0A1017] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Transmissão / prévia</span>
            {sharing && (
              <button
                type="button"
                onClick={handleCaptureFrame}
                className="text-sky-400 hover:text-sky-300 font-medium"
              >
                Capturar quadro
              </button>
            )}
          </div>

          <div className="aspect-video rounded-lg overflow-hidden bg-[#070B10] border border-slate-800/80 flex items-center justify-center">
            {sharing ? (
              <video ref={videoRef} muted playsInline className="w-full h-full object-contain" />
            ) : snapshotUrl ? (
              <img
                src={snapshotUrl}
                alt="Captura de tela selecionada"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="text-center p-6 space-y-1">
                <p className="text-sm text-slate-300">Nenhuma tela ativa</p>
                <p className="text-xs text-slate-500">
                  Use Compartilhar tela ou envie uma captura PNG/JPG.
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0D131C] p-4 flex flex-col gap-3">
          <label className="text-xs font-medium text-slate-400" htmlFor="vision-question">
            O que você quer que o agente verifique?
          </label>
          <textarea
            id="vision-question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={3}
            className="w-full bg-[#070B10] border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-500 resize-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAnalyze}
              disabled={!snapshotUrl || analyzing}
              className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{analyzing ? 'Analisando...' : 'Analisar captura'}</span>
            </button>

            {snapshotUrl && (
              <button
                type="button"
                onClick={() => onSendImageToConsole(snapshotUrl, question)}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <span>Criar plano com esta tela</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {analysis && (
            <div className="mt-2 pt-3 border-t border-slate-800 space-y-2">
              <p className="text-xs font-medium text-sky-400">Análise visual</p>
              <p className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                {analysis}
              </p>
              {reasoning && (
                <details className="pt-2">
                  <summary className="text-xs text-slate-400 cursor-pointer hover:text-slate-200">
                    Ver raciocínio interno
                  </summary>
                  <pre className="mt-2 text-xs font-mono text-slate-400 bg-[#070B10] p-3 rounded-lg border border-slate-800 whitespace-pre-wrap">
                    {reasoning}
                  </pre>
                </details>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
