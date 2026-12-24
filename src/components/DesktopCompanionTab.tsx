import { useEffect, useState } from 'react';
import { Mic, Palette, PanelTop, Sparkles } from 'lucide-react';
import type { DesktopCompanionSettings, TropaPersistentSettings } from '../types';
import { DEFAULT_COMPANION_SETTINGS } from '../lib/settings';
import { broadcastPillSettings } from '../lib/alarmEngine';
import { TropaFaceOrb } from './TropaPill';

interface DesktopCompanionTabProps {
  settings: TropaPersistentSettings;
  onChangeSettings: (next: TropaPersistentSettings) => void;
  onAuditLog?: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

const COLOR_PRESETS = [
  { label: 'Vermelho', hex: '#ef4444' },
  { label: 'Ciano', hex: '#06b6d4' },
  { label: 'Roxo', hex: '#8b5cf6' },
  { label: 'Verde', hex: '#10b981' },
  { label: 'Azul', hex: '#3b82f6' },
  { label: 'Rosa', hex: '#ec4899' },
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

  const accentColor = companion.accentColor || '#ef4444';
  const rgbMode = companion.rgbMode !== 'solid' ? 'rgb_cycle' : 'solid';
  const micEnabled = companion.micEnabled !== false;

  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [toggling, setToggling] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string>('');
  const [liveError, setLiveError] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    const syncStatus = async () => {
      if (!window.tropaDesktop?.getPillStatus) return;
      try {
        const st = await window.tropaDesktop.getPillStatus();
        if (!cancelled && st) {
          setLiveStatus(
            st.visible
              ? st.loaded
                ? 'Visível na tela'
                : 'Carregando painel...'
              : 'Ocultado'
          );
          setLiveError('');
        }
      } catch {
        // Ignore
      }
    };
    void syncStatus();
    const offVis = window.tropaDesktop?.onPillVisibilityChanged?.((vis) => {
      if (!cancelled) {
        setLiveStatus(vis ? 'Visível na tela' : 'Ocultado');
      }
    });
    return () => {
      cancelled = true;
      offVis?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadMics = async () => {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) {
          setMics(list.filter((d) => d.kind === 'audioinput'));
        }
      } catch {
        // Ignore permission errors until user grants mic access
      }
    };
    void loadMics();
    navigator.mediaDevices?.addEventListener?.('devicechange', loadMics);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', loadMics);
    };
  }, [micEnabled]);

  const updateCompanion = (patch: Partial<DesktopCompanionSettings>) => {
    const nextCompanion = { ...companion, ...patch };
    onChangeSettings({
      ...settings,
      companion: nextCompanion,
    });
    broadcastPillSettings(patch as Record<string, unknown>);
  };

  const handleTogglePanel = async (enabled: boolean, center = false) => {
    if (toggling) return;
    setToggling(true);
    setLiveError('');
    setLiveStatus(enabled ? 'Abrindo painel...' : 'Ocultando painel...');
    updateCompanion({ enabled });
    try {
      if (window.tropaDesktop?.setPillVisible) {
        const res = await window.tropaDesktop.setPillVisible(enabled, { persist: true, center });
        if (!res?.ok) {
          setLiveError(res?.error || 'Não foi possível exibir o painel flutuante agora.');
          setLiveStatus(res?.visible ? 'Visível na tela' : 'Ocultado');
        } else {
          setLiveStatus(res.visible ? 'Visível na tela' : 'Ocultado');
        }
      } else {
        setLiveStatus(enabled ? 'Ativo no navegador' : 'Ocultado');
      }
    } catch (err: any) {
      setLiveError(err?.message || 'Erro ao comunicar com o aplicativo Windows.');
    } finally {
      setToggling(false);
    }
    onAuditLog?.(
      enabled ? 'Painel flutuante ativado' : 'Painel flutuante ocultado',
      enabled
        ? 'O painel flutuante está visível sobre outros aplicativos.'
        : 'O painel foi ocultado; a IA continua funcionando em segundo plano.',
      'info'
    );
  };

  const handleToggleMic = async (allow: boolean) => {
    updateCompanion({ micEnabled: allow });
    if (allow && navigator.mediaDevices?.getUserMedia) {
      try {
        // Non-exclusive request released immediately so games/calls keep full access
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: settings.selectedMicDeviceId ? { ideal: settings.selectedMicDeviceId } : undefined,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
        stream.getTracks().forEach((t) => t.stop());
        const list = await navigator.mediaDevices.enumerateDevices();
        setMics(list.filter((d) => d.kind === 'audioinput'));
      } catch {
        // Permission denied or unavailable; toggle still saved
      }
    }
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="space-y-1">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-red-400" />
          Painel Flutuante
        </h2>
        <p className="text-xs text-zinc-400">
          Ajustes rápidos do painel compacto que fica sobre outros aplicativos sem atrapalhar jogos ou chamadas.
        </p>
      </div>

      {/* Live Preview */}
      <div className="rounded-2xl border border-zinc-800 bg-[#070709] p-5 flex items-center justify-center">
        <div
          className="rounded-3xl p-[2px]"
          style={{
            background:
              rgbMode === 'rgb_cycle'
                ? `conic-gradient(from 45deg, ${accentColor}, #8b5cf6, #06b6d4, ${accentColor})`
                : accentColor,
            boxShadow: `0 0 20px ${accentColor}55`,
          }}
        >
          <div className="rounded-[22px] bg-[#0B0B0D] px-4 py-2.5 flex items-center gap-3 min-w-[240px]">
            <TropaFaceOrb state="idle" accentColor={accentColor} size={40} />
            <div>
              <p className="text-xs font-bold text-white">TROPA</p>
              <p className="text-[11px] text-zinc-400">
                {companion.enabled ? 'Ativo em segundo plano' : 'Ocultado'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* EXACTLY 4 Main Controls */}
      <div className="rounded-2xl border border-zinc-800 bg-[#0E0E10] divide-y divide-zinc-800/80">
        {/* 1. Ativar / desativar painel flutuante */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <PanelTop className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-white">Ativar painel flutuante</p>
              <p className="text-xs text-zinc-400">
                Exibe o painel compacto por cima dos apps e permite mover livremente pela tela.
              </p>
              {(liveStatus || liveError) && (
                <p className={`text-[11px] mt-1 font-medium ${liveError ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {liveError || liveStatus}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={toggling}
              onClick={() => void handleTogglePanel(true, true)}
              className="px-2.5 py-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[11px] font-medium text-zinc-200 transition-colors disabled:opacity-50"
              title="Exibir e centralizar painel flutuante na tela"
            >
              Mostrar na tela
            </button>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={companion.enabled}
                disabled={toggling}
                onChange={(e) => void handleTogglePanel(e.target.checked, e.target.checked)}
                className="sr-only peer"
              />
              <div className={`w-11 h-6 bg-zinc-700 rounded-full peer peer-checked:bg-red-600 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:after:translate-x-5 ${toggling ? 'opacity-60' : ''}`} />
            </label>
          </div>
        </div>

        {/* 2. Permitir microfone */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Mic className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-white">Permitir microfone</p>
              <p className="text-xs text-zinc-400">
                Usa o microfone em modo compartilhado, sem bloquear jogos ou chamadas.
              </p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={micEnabled}
              onChange={(e) => void handleToggleMic(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-zinc-700 rounded-full peer peer-checked:bg-red-600 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:after:translate-x-5" />
          </label>
        </div>

        {/* 3. Escolher dispositivo de microfone */}
        <div className="p-4 space-y-2.5">
          <label className="text-sm font-semibold text-white block">
            Dispositivo de microfone
          </label>
          <select
            value={settings.selectedMicDeviceId || ''}
            disabled={!micEnabled}
            onChange={(e) =>
              onChangeSettings({ ...settings, selectedMicDeviceId: e.target.value })
            }
            className="w-full rounded-xl bg-[#060607] border border-zinc-800 px-3 py-2.5 text-xs text-white focus:outline-none focus:border-red-600 disabled:opacity-50"
          >
            <option value="">Padrão do sistema</option>
            {mics.map((m, idx) => (
              <option key={m.deviceId || idx} value={m.deviceId}>
                {m.label || `Microfone ${idx + 1}`}
              </option>
            ))}
          </select>
        </div>

        {/* 4. Escolher cor do painel e da iluminação RGB */}
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-red-400" />
              <span className="text-sm font-semibold text-white">Cor e iluminação RGB</span>
            </div>
            <div className="inline-flex rounded-xl border border-zinc-800 bg-[#060607] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => updateCompanion({ rgbMode: 'rgb_cycle' })}
                className={`px-2.5 py-1 rounded-lg transition-colors ${
                  rgbMode === 'rgb_cycle' ? 'bg-zinc-800 text-white font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                RGB dinâmico
              </button>
              <button
                type="button"
                onClick={() => updateCompanion({ rgbMode: 'solid' })}
                className={`px-2.5 py-1 rounded-lg transition-colors ${
                  rgbMode === 'solid' ? 'bg-zinc-800 text-white font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Cor fixa
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {COLOR_PRESETS.map((preset) => {
              const selected = accentColor.toLowerCase() === preset.hex.toLowerCase();
              return (
                <button
                  key={preset.hex}
                  type="button"
                  onClick={() => updateCompanion({ accentColor: preset.hex })}
                  className={`px-3 py-1.5 rounded-xl border text-xs inline-flex items-center gap-2 transition-all ${
                    selected
                      ? 'border-white/70 bg-zinc-800 text-white font-semibold'
                      : 'border-zinc-800 bg-[#060607] text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}
            <label className="px-2.5 py-1.5 rounded-xl border border-zinc-800 bg-[#060607] text-xs text-zinc-300 inline-flex items-center gap-2 cursor-pointer hover:border-zinc-700">
              <input
                type="color"
                value={accentColor}
                onChange={(e) => updateCompanion({ accentColor: e.target.value })}
                className="w-4 h-4 rounded bg-transparent border-0 cursor-pointer"
              />
              <span>Personalizada</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
