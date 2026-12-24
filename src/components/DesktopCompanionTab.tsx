import { useEffect, useState } from 'react';
import {
  Sparkles,
  Mic,
  Eye,
  Volume2,
  Power,
  RotateCcw,
  Monitor,
  ShieldAlert,
  Gamepad2,
  Lock,
  CheckCircle2,
  Camera,
  Loader2,
} from 'lucide-react';
import type {
  CompanionPillState,
  DesktopCompanionSettings,
  TropaPersistentSettings,
} from '../types';
import { DEFAULT_COMPANION_SETTINGS } from '../lib/settings';
import { companionSounds } from '../lib/companionSounds';

interface DesktopCompanionTabProps {
  settings: TropaPersistentSettings;
  onChangeSettings: (next: TropaPersistentSettings) => void;
  onAuditLog?: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

const SOUND_STATE_LABELS: Array<{ key: Exclude<CompanionPillState, 'idle'>; label: string }> = [
  { key: 'activating', label: 'Ativando' },
  { key: 'listening', label: 'Escutando' },
  { key: 'thinking', label: 'Pensando' },
  { key: 'executing', label: 'Executando (toques discretos)' },
  { key: 'awaiting_auth', label: 'Aguardando autorização' },
  { key: 'done', label: 'Concluído' },
  { key: 'error', label: 'Erro' },
];

export function DesktopCompanionTab({
  settings,
  onChangeSettings,
  onAuditLog,
}: DesktopCompanionTabProps) {
  const companion: DesktopCompanionSettings = {
    ...DEFAULT_COMPANION_SETTINGS,
    ...(settings.companion || {}),
    sounds: {
      ...DEFAULT_COMPANION_SETTINGS.sounds,
      ...(settings.companion?.sounds || {}),
      events: {
        ...DEFAULT_COMPANION_SETTINGS.sounds.events,
        ...(settings.companion?.sounds?.events || {}),
      },
    },
    powerPrefs: {
      ...DEFAULT_COMPANION_SETTINGS.powerPrefs,
      ...(settings.companion?.powerPrefs || {}),
    },
  };

  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [autoStart, setAutoStart] = useState(false);
  const [visionTesting, setVisionTesting] = useState(false);
  const [visionFeedback, setVisionFeedback] = useState<string | null>(null);
  const [shotPreview, setShotPreview] = useState<string | null>(null);

  useEffect(() => {
    companionSounds.configure(companion.sounds);
  }, [companion.sounds]);

  useEffect(() => {
    if (window.tropaDesktop?.getPrefs) {
      void window.tropaDesktop
        .getPrefs()
        .then((p) => setAutoStart(Boolean(p?.autoStartWindows)))
        .catch(() => {});
    }
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          setMics(list.filter((d) => d.kind === 'audioinput'));
          setSpeakers(list.filter((d) => d.kind === 'audiooutput'));
        })
        .catch(() => {});
    }
  }, []);

  const updateCompanion = (patch: Partial<DesktopCompanionSettings>) => {
    onChangeSettings({
      ...settings,
      companion: { ...companion, ...patch },
    });
  };

  const updateSounds = (patch: Partial<DesktopCompanionSettings['sounds']>) => {
    updateCompanion({ sounds: { ...companion.sounds, ...patch } });
  };

  const updateSoundEvent = (key: Exclude<CompanionPillState, 'idle'>, val: boolean) => {
    updateSounds({
      events: {
        ...companion.sounds.events,
        [key]: val,
      },
    });
  };

  const updatePower = (patch: Partial<DesktopCompanionSettings['powerPrefs']>) => {
    updateCompanion({ powerPrefs: { ...companion.powerPrefs, ...patch } });
    onAuditLog?.('Preferência de energia', 'Configuração de confirmação atualizada pelo usuário.', 'security');
  };

  const handleToggleAutoStart = async (next: boolean) => {
    setAutoStart(next);
    if (window.tropaDesktop?.setPrefs) {
      await window.tropaDesktop.setPrefs({ autoStartWindows: next });
    }
  };

  const handleTestVision = async () => {
    setVisionTesting(true);
    setVisionFeedback(null);
    try {
      if (!window.tropaDesktop?.captureScreenshot) {
        setVisionFeedback(
          'A captura direta do desktop requer o aplicativo TROPA AI 5.0 instalado no Windows 11. No navegador, use o compartilhamento de tela em Visão.'
        );
        return;
      }
      const shot = await window.tropaDesktop.captureScreenshot({ target: 'screen', label: 'teste-visao' });
      if (!shot.ok || !shot.dataUrl) {
        setVisionFeedback(shot.error || 'Não foi possível capturar a tela.');
        return;
      }
      setShotPreview(shot.dataUrl);
      const res = await fetch('/api/agent/analyze-screen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl: shot.dataUrl,
          question: 'Liste rapidamente as janelas abertas e qualquer erro visível nesta captura.',
        }),
      });
      const data = await res.json().catch(() => ({}));
      setVisionFeedback(res.ok ? data.analysis || 'Captura analisada.' : data.error || 'Erro ao analisar captura.');
    } finally {
      setVisionTesting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. TROPA PILL */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-red-500" />
              <span>TROPA PILL — Barra Flutuante</span>
            </h3>
            <p className="text-xs text-zinc-400">
              Barra minimalista centralizada no topo que acompanha você mesmo com a janela principal minimizada.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !companion.enabled;
              updateCompanion({ enabled: next });
              void window.tropaDesktop?.setPillVisible?.(next);
            }}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
              companion.enabled
                ? 'bg-red-600 text-white hover:bg-red-500'
                : 'bg-zinc-900 border border-zinc-700 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            {companion.enabled ? 'Ativada' : 'Desativada'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
          <label className="text-xs space-y-1.5">
            <span className="flex justify-between text-zinc-400">
              <span>Tamanho da barra</span>
              <span className="text-zinc-200 font-medium">{Math.round(companion.scale * 100)}%</span>
            </span>
            <input
              type="range"
              min={0.8}
              max={1.3}
              step={0.05}
              value={companion.scale}
              onChange={(e) => updateCompanion({ scale: Number(e.target.value) })}
              className="w-full accent-red-600"
            />
          </label>

          <label className="text-xs space-y-1.5">
            <span className="flex justify-between text-zinc-400">
              <span>Transparência</span>
              <span className="text-zinc-200 font-medium">{Math.round(companion.opacity * 100)}%</span>
            </span>
            <input
              type="range"
              min={0.45}
              max={1}
              step={0.05}
              value={companion.opacity}
              onChange={(e) => updateCompanion({ opacity: Number(e.target.value) })}
              className="w-full accent-red-600"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-zinc-300">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer">
            <span>Recolher automaticamente quando ociosa</span>
            <input
              type="checkbox"
              checked={companion.autoCollapseIdle}
              onChange={(e) => updateCompanion({ autoCollapseIdle: e.target.checked })}
              className="accent-red-600"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer">
            <span>Manter sempre visível sobre outras janelas</span>
            <input
              type="checkbox"
              checked={companion.alwaysOnTop}
              onChange={(e) => updateCompanion({ alwaysOnTop: e.target.checked })}
              className="accent-red-600"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-xs space-y-1">
            <span className="text-zinc-400 inline-flex items-center gap-1.5">
              <Gamepad2 className="w-3.5 h-3.5 text-red-400" />
              Comportamento em jogos
            </span>
            <select
              value={companion.gameOverlayMode}
              onChange={(e) =>
                updateCompanion({ gameOverlayMode: e.target.value as 'borderless_top' | 'hide_fullscreen' })
              }
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="borderless_top">Sobrepor janelas sem borda (quando o Windows permitir)</option>
              <option value="hide_fullscreen">Ocultar automaticamente em jogos tela cheia</option>
            </select>
          </label>

          <label className="text-xs space-y-1">
            <span className="text-zinc-400 inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-red-400" />
              Quando a tela estiver bloqueada
            </span>
            <select
              value={companion.lockedScreenBehavior}
              onChange={(e) =>
                updateCompanion({ lockedScreenBehavior: e.target.value as 'pause' | 'limited' })
              }
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="pause">Pausar escuta e visão (recomendado)</option>
              <option value="limited">Somente tarefas já iniciadas em segundo plano</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-zinc-500">
            Nota: jogos em tela cheia exclusiva podem bloquear barras flutuantes dependendo do Windows.
          </p>
          <button
            type="button"
            onClick={() => updateCompanion({ positionX: null, positionY: null })}
            className="px-3 py-1.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Centralizar no topo</span>
          </button>
        </div>
      </section>

      {/* 2. VOZ, MICROFONE & PALAVRA DE ATIVAÇÃO */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
          <Mic className="w-4 h-4 text-red-500" />
          <span>Voz, Dispositivos e Palavra de Ativação</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="text-xs space-y-1.5">
            <span className="text-zinc-400">Palavra de ativação</span>
            <input
              type="text"
              value={settings.wakeWord.phrase}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  wakeWord: { ...settings.wakeWord, phrase: e.target.value.slice(0, 20) || 'tropa' },
                })
              }
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-600"
            />
          </label>

          <label className="text-xs space-y-1.5">
            <span className="text-zinc-400">Atalho Push-to-Talk</span>
            <input
              type="text"
              value={companion.pushToTalkHotkey}
              onChange={(e) => updateCompanion({ pushToTalkHotkey: e.target.value.slice(0, 24) })}
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-red-600"
            />
          </label>

          <label className="text-xs space-y-1.5">
            <span className="text-zinc-400">Microfone</span>
            <select
              value={settings.selectedMicDeviceId}
              onChange={(e) => onChangeSettings({ ...settings, selectedMicDeviceId: e.target.value })}
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="">Padrão do sistema</option>
              {mics.map((m) => (
                <option key={m.deviceId} value={m.deviceId}>
                  {m.label || 'Microfone'}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs space-y-1.5">
            <span className="text-zinc-400">Dispositivo de saída de áudio</span>
            <select
              value={companion.selectedOutputDeviceId}
              onChange={(e) => updateCompanion({ selectedOutputDeviceId: e.target.value })}
              className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="">Padrão do sistema</option>
              {speakers.map((s) => (
                <option key={s.deviceId} value={s.deviceId}>
                  {s.label || 'Saída de áudio'}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-zinc-300">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer">
            <span>Ativar escuta por palavra “{settings.wakeWord.phrase}”</span>
            <input
              type="checkbox"
              checked={settings.wakeWord.enabled}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  wakeWord: { ...settings.wakeWord, enabled: e.target.checked },
                })
              }
              className="accent-red-600"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer">
            <span>Usar modo Push-to-Talk</span>
            <input
              type="checkbox"
              checked={companion.pushToTalkMode}
              onChange={(e) => updateCompanion({ pushToTalkMode: e.target.checked })}
              className="accent-red-600"
            />
          </label>
        </div>

        <p className="text-[11px] text-zinc-500 leading-relaxed">
          Com o computador desligado, o reconhecimento não funciona. Em suspensão ou bloqueio, o comportamento depende da energia e das permissões do Windows. Um ponto vermelho visível aparece sempre que o microfone estiver ativo.
        </p>
      </section>

      {/* 3. VISÃO (OLHOS) */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Eye className="w-4 h-4 text-red-500" />
              <span>Olhos — Visão da Tela e Capturas</span>
            </h3>
            <p className="text-xs text-zinc-400">
              Captura sob demanda com indicador verde visível na barra. Sem gravação contínua silenciosa.
            </p>
          </div>
          <button
            type="button"
            disabled={visionTesting}
            onClick={() => void handleTestVision()}
            className="px-3.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-700 hover:bg-zinc-800 text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {visionTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
            <span>Testar captura e análise</span>
          </button>
        </div>

        {shotPreview && (
          <img
            src={shotPreview}
            alt="Prévia de captura"
            className="w-full max-w-md rounded-xl border border-zinc-800 object-cover"
          />
        )}
        {visionFeedback && (
          <p className="text-xs text-zinc-200 bg-[#050505] border border-zinc-800 rounded-xl p-3 leading-relaxed">
            {visionFeedback}
          </p>
        )}
      </section>

      {/* 4. SONS E ESTADOS */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-red-500" />
              <span>Sons e Estados da TROPA</span>
            </h3>
            <p className="text-xs text-zinc-400">
              Efeitos sonoros discretos sintetizados localmente, com toques leves durante tarefas que param ao concluir.
            </p>
          </div>
          <button
            type="button"
            onClick={() => updateSounds({ enabled: !companion.sounds.enabled })}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
              companion.sounds.enabled
                ? 'bg-red-600 text-white'
                : 'bg-zinc-900 border border-zinc-700 text-zinc-300'
            }`}
          >
            {companion.sounds.enabled ? 'Sons: ON' : 'Sons: OFF'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
          <label className="text-xs space-y-1.5">
            <span className="flex justify-between text-zinc-400">
              <span>Volume</span>
              <span className="text-zinc-200 font-medium">{Math.round(companion.sounds.volume * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              disabled={!companion.sounds.enabled}
              value={companion.sounds.volume}
              onChange={(e) => updateSounds({ volume: Number(e.target.value) })}
              className="w-full accent-red-600 disabled:opacity-40"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 text-xs text-zinc-200 cursor-pointer">
            <span>Toques discretos durante tarefas longas</span>
            <input
              type="checkbox"
              disabled={!companion.sounds.enabled}
              checked={companion.sounds.activityTicks}
              onChange={(e) => updateSounds({ activityTicks: e.target.checked })}
              className="accent-red-600"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {SOUND_STATE_LABELS.map((item) => (
            <div
              key={item.key}
              className="rounded-xl border border-zinc-800 bg-[#050505] px-3 py-2 flex items-center justify-between gap-2 text-xs"
            >
              <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!companion.sounds.enabled}
                  checked={companion.sounds.events[item.key]}
                  onChange={(e) => updateSoundEvent(item.key, e.target.checked)}
                  className="accent-red-600"
                />
                <span>{item.label}</span>
              </label>
              <button
                type="button"
                onClick={() => companionSounds.playState(item.key, true)}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-red-600 text-[11px] text-zinc-200"
              >
                Ouvir
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* 5. ENERGIA E INICIALIZAÇÃO */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
          <Power className="w-4 h-4 text-red-500" />
          <span>Energia e Inicialização com o Windows</span>
        </h3>

        <div className="rounded-xl border border-amber-800/60 bg-amber-950/20 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-200">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Mesmo quando você dispensa a confirmação extra, a TROPA sempre exibe uma contagem regressiva visível com botão de cancelar antes de desligar ou reiniciar o Windows.
          </span>
        </div>

        <div className="space-y-2.5 text-xs text-zinc-200">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer">
            <span>Iniciar TROPA AI automaticamente com o Windows</span>
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => void handleToggleAutoStart(e.target.checked)}
              className="accent-red-600"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer">
            <span>Dispensar confirmação ao reiniciar (mantém contagem + cancelar)</span>
            <input
              type="checkbox"
              checked={companion.powerPrefs.skipRestartConfirmation}
              onChange={(e) => updatePower({ skipRestartConfirmation: e.target.checked })}
              className="accent-red-600"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer">
            <span>Dispensar confirmação ao desligar (mantém contagem + cancelar)</span>
            <input
              type="checkbox"
              checked={companion.powerPrefs.skipShutdownConfirmation}
              onChange={(e) => updatePower({ skipShutdownConfirmation: e.target.checked })}
              className="accent-red-600"
            />
          </label>
        </div>

        <label className="block max-w-xs text-xs space-y-1.5">
          <span className="flex justify-between text-zinc-400">
            <span>Tempo de contagem regressiva</span>
            <span className="text-zinc-200 font-medium">{companion.powerPrefs.countdownSeconds}s</span>
          </span>
          <input
            type="range"
            min={5}
            max={60}
            step={5}
            value={companion.powerPrefs.countdownSeconds}
            onChange={(e) => updatePower({ countdownSeconds: Number(e.target.value) })}
            className="w-full accent-red-600"
          />
        </label>

        <div className="flex items-center gap-2 text-[11px] text-zinc-500 pt-1">
          <Monitor className="w-3.5 h-3.5" />
          <span>As ações de energia e inicialização atuam apenas no aplicativo desktop para Windows 11.</span>
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 ml-auto shrink-0" />
        </div>
      </section>
    </div>
  );
}
