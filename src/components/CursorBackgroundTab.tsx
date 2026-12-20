import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  MousePointer2,
  Sparkles,
  Upload,
  RotateCcw,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Monitor,
  AppWindow,
  Play,
  Image as ImageIcon,
  Trash2,
  Loader2,
  Check,
  Crosshair,
  ExternalLink,
  Download,
} from 'lucide-react';
import type {
  BackgroundEffectId,
  BackgroundSettings,
  CursorPresetId,
  CursorSettings,
  MouseEffectSettings,
  TropaPersistentSettings,
} from '../types';
import {
  BACKGROUND_EFFECT_PRESETS,
  CURSOR_ANIMATION_KEYFRAMES,
  CURSOR_DOWNLOAD_SITES,
  CURSOR_PRESETS,
  buildEmojiSvg,
  getCursorPreset,
  renderCursorToPngDataUrl,
  svgToDataUrl,
} from '../lib/cursors';
import {
  DEFAULT_BACKGROUND_SETTINGS,
  DEFAULT_CURSOR_SETTINGS,
} from '../lib/settings';

interface CursorBackgroundTabProps {
  settings: TropaPersistentSettings;
  onChangeSettings: (next: TropaPersistentSettings) => void;
  onAuditLog: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

interface WindowsCursorStatus {
  supported: boolean;
  platform: string;
  hasBackup: boolean;
  appliedPreset: string | null;
  appliedAt: string | null;
  backupSavedAt: string | null;
}

const ANIMATION_LABELS: Record<string, string> = {
  none: 'Estático',
  pulse: 'Pulso',
  glow: 'Brilho',
  flicker: 'Chama',
  spin: 'Giro',
  spark: 'Faísca',
  float: 'Flutua',
};

const QUICK_EMOJIS = ['🔥', '⚡', '🎯', '💀', '🤖', '⭐', '💎', '🚀', '🗡️', '👑'];

const MOUSE_FX_ITEMS: Array<{
  key: Exclude<keyof MouseEffectSettings, 'enabled' | 'intensity' | 'speed'>;
  label: string;
  desc: string;
}> = [
  {
    key: 'followParticles',
    label: 'Partículas que seguem o cursor',
    desc: 'Pequenos pontos emitidos somente quando o mouse se move.',
  },
  {
    key: 'glowTrail',
    label: 'Rastro luminoso',
    desc: 'Trilha vermelha contínua que acompanha o movimento real.',
  },
  {
    key: 'clickRipples',
    label: 'Ondas ao clicar',
    desc: 'Anel expansivo sutil no ponto exato de cada clique.',
  },
  {
    key: 'fadingSparks',
    label: 'Partículas que desaparecem suavemente',
    desc: 'Faíscas discretas que perdem opacidade ao longo do trajeto.',
  },
  {
    key: 'energyField',
    label: 'Efeito de energia',
    desc: 'Aura radial suave centrada no ponteiro.',
  },
  {
    key: 'particleAttraction',
    label: 'Atração de partículas',
    desc: 'Partículas do fundo desviam levemente em direção ao cursor.',
  },
  {
    key: 'hoverGlow',
    label: 'Brilho ao passar sobre elementos',
    desc: 'Realce extra quando o mouse paira sobre botões e cartões.',
  },
];

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

function getAnimationCss(animation: string, enabled: boolean, speed: number): string {
  if (!enabled || animation === 'none') return 'none';
  const safeSpeed = Math.min(2, Math.max(0.4, speed || 1));
  const map: Record<string, string> = {
    pulse: `tropaCursorPulse ${(1.6 / safeSpeed).toFixed(2)}s ease-in-out infinite`,
    glow: `tropaCursorGlow ${(2.0 / safeSpeed).toFixed(2)}s ease-in-out infinite`,
    flicker: `tropaCursorFlicker ${(0.85 / safeSpeed).toFixed(2)}s ease-in-out infinite`,
    spin: `tropaCursorSpin ${(4.5 / safeSpeed).toFixed(2)}s linear infinite`,
    spark: `tropaCursorSpark ${(1.15 / safeSpeed).toFixed(2)}s ease-in-out infinite`,
    float: `tropaCursorFloat ${(2.2 / safeSpeed).toFixed(2)}s ease-in-out infinite`,
  };
  return map[animation] || 'none';
}

function getCursorImageSrc(
  presetId: CursorPresetId,
  emojiChar: string,
  importedDataUrl?: string | null
): string | null {
  if (presetId === 'system') return null;
  if (presetId === 'custom') return importedDataUrl || null;
  if (presetId === 'custom_emoji') return svgToDataUrl(buildEmojiSvg(emojiChar || '🔥'));
  const preset = getCursorPreset(presetId);
  return preset ? svgToDataUrl(preset.svg) : null;
}

export function CursorBackgroundTab({
  settings,
  onChangeSettings,
  onAuditLog,
}: CursorBackgroundTabProps) {
  const cursor: CursorSettings = settings.cursor || DEFAULT_CURSOR_SETTINGS;
  const background: BackgroundSettings = settings.background || DEFAULT_BACKGROUND_SETTINGS;
  const mouseEffects: MouseEffectSettings = {
    ...DEFAULT_BACKGROUND_SETTINGS.mouseEffects,
    ...(background.mouseEffects || {}),
  };

  const [testingPresetId, setTestingPresetId] = useState<CursorPresetId | null>(null);
  const [testPadPos, setTestPadPos] = useState<{ x: number; y: number; inside: boolean }>({
    x: 120,
    y: 70,
    inside: false,
  });
  const [testPadClicks, setTestPadClicks] = useState(0);

  const [winStatus, setWinStatus] = useState<WindowsCursorStatus | null>(null);
  const [showWinConfirm, setShowWinConfirm] = useState(false);
  const [applyAllRoles, setApplyAllRoles] = useState(false);
  const [applyingWin, setApplyingWin] = useState(false);
  const [restoringWin, setRestoringWin] = useState(false);
  const [winFeedback, setWinFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [bgFeedback, setBgFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isDraggingCursor, setIsDraggingCursor] = useState(false);
  const [previewImgError, setPreviewImgError] = useState(false);

  const cursorFileInputRef = useRef<HTMLInputElement | null>(null);
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setPreviewImgError(false);
  }, [cursor.presetId, cursor.importedCursor?.dataUrl]);

  const updateCursor = useCallback(
    (patch: Partial<CursorSettings>) => {
      onChangeSettings({
        ...settings,
        cursor: { ...cursor, ...patch },
      });
    },
    [cursor, onChangeSettings, settings]
  );

  const updateBackground = useCallback(
    (patch: Partial<BackgroundSettings>) => {
      onChangeSettings({
        ...settings,
        background: { ...background, ...patch },
      });
    },
    [background, onChangeSettings, settings]
  );

  const updateMouseEffects = useCallback(
    (patch: Partial<MouseEffectSettings>) => {
      onChangeSettings({
        ...settings,
        background: {
          ...background,
          mouseEffects: { ...mouseEffects, ...patch },
        },
      });
    },
    [background, mouseEffects, onChangeSettings, settings]
  );

  const refreshWindowsCursorStatus = useCallback(async () => {
    if (!window.tropaDesktop?.getWindowsCursorStatus) {
      setWinStatus({
        supported: false,
        platform: 'web',
        hasBackup: false,
        appliedPreset: null,
        appliedAt: null,
        backupSavedAt: null,
      });
      return;
    }
    try {
      const status = await window.tropaDesktop.getWindowsCursorStatus();
      setWinStatus(status);
    } catch {
      setWinStatus(null);
    }
  }, []);

  useEffect(() => {
    void refreshWindowsCursorStatus();
  }, [refreshWindowsCursorStatus]);

  const activePreviewSrc = useMemo(
    () => getCursorImageSrc(cursor.presetId, cursor.emojiChar, cursor.importedCursor?.dataUrl),
    [cursor.emojiChar, cursor.importedCursor?.dataUrl, cursor.presetId]
  );

  const activePresetDef = useMemo(() => getCursorPreset(cursor.presetId), [cursor.presetId]);

  const effectiveTestId: CursorPresetId = testingPresetId || cursor.presetId;
  const effectiveTestPresetDef = useMemo(
    () => getCursorPreset(effectiveTestId),
    [effectiveTestId]
  );
  const effectiveTestSrc = useMemo(
    () => getCursorImageSrc(effectiveTestId, cursor.emojiChar, cursor.importedCursor?.dataUrl),
    [cursor.emojiChar, cursor.importedCursor?.dataUrl, effectiveTestId]
  );
  const effectiveTestHotspotX =
    effectiveTestId === 'custom'
      ? cursor.hotspotX
      : effectiveTestPresetDef?.hotspotX ?? cursor.hotspotX;
  const effectiveTestHotspotY =
    effectiveTestId === 'custom'
      ? cursor.hotspotY
      : effectiveTestPresetDef?.hotspotY ?? cursor.hotspotY;

  const handleSelectPreset = (id: CursorPresetId) => {
    if (id === 'system') {
      updateCursor({ presetId: 'system', enabled: false, scope: 'app_only' });
      setTestingPresetId(null);
      return;
    }
    const def = getCursorPreset(id);
    updateCursor({
      presetId: id,
      enabled: true,
      hotspotX: def ? def.hotspotX : cursor.hotspotX,
      hotspotY: def ? def.hotspotY : cursor.hotspotY,
    });
    setTestingPresetId(id);
    setWinFeedback(null);
  };

  const handleUseOnlyInsideApp = () => {
    const nextPreset = cursor.presetId === 'system' ? 'neon_red' : cursor.presetId;
    const def = getCursorPreset(nextPreset);
    updateCursor({
      scope: 'app_only',
      enabled: true,
      presetId: nextPreset,
      hotspotX: def ? def.hotspotX : cursor.hotspotX,
      hotspotY: def ? def.hotspotY : cursor.hotspotY,
    });
    setShowWinConfirm(false);
    setWinFeedback({
      ok: true,
      text: 'Modo "Somente dentro da TROPA AI" ativo. O cursor normal do Windows permanece intacto.',
    });
    onAuditLog(
      'Cursor interno ativo',
      'Cursor personalizado limitado à janela do TROPA AI.',
      'info'
    );
  };

  const handleConfirmApplyWindows = async () => {
    setShowWinConfirm(false);
    if (cursor.presetId === 'system') {
      setWinFeedback({ ok: false, text: 'Selecione um cursor personalizado antes de aplicar ao Windows.' });
      return;
    }
    if (!window.tropaDesktop?.applyWindowsCursor) {
      setWinFeedback({
        ok: false,
        text: 'Aplicar o cursor globalmente requer o aplicativo desktop TROPA AI instalado no Windows 11.',
      });
      return;
    }
    setApplyingWin(true);
    setWinFeedback(null);
    try {
      const isRawNative =
        cursor.presetId === 'custom' &&
        (cursor.importedCursor?.format === 'cur' || cursor.importedCursor?.format === 'ani') &&
        Boolean(cursor.importedCursor?.rawBase64);

      const payload: {
        confirmedByUser: boolean;
        cursorName: string;
        format: string;
        size: number;
        hotspotX: number;
        hotspotY: number;
        rawBase64?: string;
        pngDataUrl?: string;
        applyAllRoles?: boolean;
      } = {
        confirmedByUser: true,
        cursorName: cursor.presetId === 'custom' ? cursor.importedCursor?.name || 'tropa-custom' : cursor.presetId,
        format: isRawNative ? cursor.importedCursor!.format : 'png',
        size: cursor.size,
        hotspotX: cursor.hotspotX,
        hotspotY: cursor.hotspotY,
        applyAllRoles,
      };

      if (isRawNative) {
        payload.rawBase64 = cursor.importedCursor!.rawBase64;
      } else {
        payload.pngDataUrl = await renderCursorToPngDataUrl({
          presetId: cursor.presetId,
          emojiChar: cursor.emojiChar,
          importedDataUrl: cursor.importedCursor?.dataUrl || null,
          size: cursor.size,
        });
      }

      const res = await window.tropaDesktop.applyWindowsCursor(payload);
      if (res.ok) {
        updateCursor({ scope: 'windows_global', enabled: true });
        setWinFeedback({ ok: true, text: res.message || 'Cursor aplicado ao Windows.' });
        onAuditLog('Cursor aplicado no Windows', `Preset ${payload.cursorName} salvo com backup.`, 'security');
      } else {
        setWinFeedback({ ok: false, text: res.error || 'Não foi possível aplicar o cursor no Windows.' });
      }
      await refreshWindowsCursorStatus();
    } catch (err) {
      setWinFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao converter ou aplicar cursor.',
      });
    } finally {
      setApplyingWin(false);
    }
  };

  const handleRestoreWindowsCursor = async () => {
    setRestoringWin(true);
    setWinFeedback(null);
    try {
      if (window.tropaDesktop?.restoreWindowsCursor) {
        const res = await window.tropaDesktop.restoreWindowsCursor();
        if (res.ok) {
          updateCursor({ scope: 'app_only' });
          setWinFeedback({ ok: true, text: res.message || 'Cursor padrão do Windows restaurado.' });
          onAuditLog('Cursor do Windows restaurado', 'Configuração original recuperada do backup.', 'success');
        } else {
          setWinFeedback({ ok: false, text: res.error || 'Não foi possível restaurar o cursor do Windows.' });
        }
        await refreshWindowsCursorStatus();
      } else {
        updateCursor({ presetId: 'system', enabled: false, scope: 'app_only' });
        setWinFeedback({
          ok: false,
          text: 'Restaurar o registro do Windows exige o aplicativo desktop no Windows 11. O cursor interno voltou ao padrão.',
        });
      }
    } finally {
      setRestoringWin(false);
    }
  };

  const handleImportCursorClick = async () => {
    setImportFeedback(null);
    if (window.tropaDesktop?.importCursorFile) {
      try {
        const res = await window.tropaDesktop.importCursorFile();
        if (res.canceled) return;
        if (!res.ok || !res.dataUrl || !res.format || !res.name) {
          setImportFeedback({ ok: false, text: res.error || 'Formato de cursor inválido.' });
          return;
        }
        updateCursor({
          presetId: 'custom',
          enabled: true,
          importedCursor: {
            id: `imp-${Date.now()}`,
            name: res.name,
            dataUrl: res.dataUrl,
            rawBase64: res.rawBase64,
            format: res.format as 'png' | 'cur' | 'ani' | 'ico' | 'webp',
          },
        });
        setTestingPresetId('custom');
        setImportFeedback({ ok: true, text: `Cursor importado: ${res.name} (${res.format.toUpperCase()}).` });
        onAuditLog('Cursor importado', `${res.name} (${res.format.toUpperCase()})`, 'info');
      } catch {
        setImportFeedback({ ok: false, text: 'Erro ao importar arquivo de cursor.' });
      }
      return;
    }
    cursorFileInputRef.current?.click();
  };

  const processImportedCursorFile = (file: File) => {
    setImportFeedback(null);
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['png', 'cur', 'ani', 'ico', 'webp'].includes(ext)) {
      setImportFeedback({ ok: false, text: 'Use apenas PNG, CUR, ANI, ICO ou WEBP.' });
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setImportFeedback({ ok: false, text: 'O arquivo excede o limite de 4 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const rawBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : undefined;
      updateCursor({
        presetId: 'custom',
        enabled: true,
        importedCursor: {
          id: `imp-${Date.now()}`,
          name: file.name,
          dataUrl,
          rawBase64,
          format: ext as 'png' | 'cur' | 'ani' | 'ico' | 'webp',
        },
      });
      setTestingPresetId('custom');
      setPreviewImgError(false);
      setImportFeedback({
        ok: true,
        text:
          ext === 'ani'
            ? `Cursor animado .ANI importado: ${file.name}. Arquivos .ANI são renderizados nativamente pelo Windows 11 via "Apply to Windows"; dentro do app mantemos um ponteiro visível de segurança.`
            : `Cursor importado: ${file.name} (${ext.toUpperCase()}).`,
      });
      onAuditLog('Cursor importado', file.name, 'info');
    };
    reader.onerror = () => {
      setImportFeedback({ ok: false, text: 'Não foi possível ler o arquivo selecionado.' });
    };
    reader.readAsDataURL(file);
  };

  const handleBrowserCursorFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processImportedCursorFile(file);
    e.target.value = '';
  };

  const handleBackgroundImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBgFeedback(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setBgFeedback({ ok: false, text: 'Envie uma imagem PNG, JPG ou WEBP.' });
      e.target.value = '';
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setBgFeedback({ ok: false, text: 'A imagem excede o limite máximo de 4 MB.' });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      updateBackground({
        effectId: 'custom_image',
        customImageDataUrl: String(reader.result || ''),
      });
      setBgFeedback({ ok: true, text: `Fundo personalizado aplicado: ${file.name}` });
      onAuditLog('Fundo personalizado', file.name, 'info');
    };
    reader.onerror = () => setBgFeedback({ ok: false, text: 'Falha ao carregar a imagem.' });
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRestoreOriginalVisualTheme = () => {
    onChangeSettings({
      ...settings,
      cursor: { ...DEFAULT_CURSOR_SETTINGS },
      background: {
        ...DEFAULT_BACKGROUND_SETTINGS,
        mouseEffects: { ...DEFAULT_BACKGROUND_SETTINGS.mouseEffects },
      },
    });
    setTestingPresetId(null);
    setShowWinConfirm(false);
    setWinFeedback({ ok: true, text: 'Tema visual original (cursor do sistema e fundo preto minimalista) restaurado.' });
    setBgFeedback(null);
    setImportFeedback(null);
    onAuditLog('Tema visual restaurado', 'Cursor e fundo voltaram ao padrão TROPA AI.', 'info');
  };

  return (
    <div className="space-y-6">
      <style>{CURSOR_ANIMATION_KEYFRAMES}</style>

      {/* SECTION 1: CURSOR GALLERY (15 STYLES) */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <MousePointer2 className="w-4 h-4 text-red-500" />
              <span>Galeria de Cursores Personalizados ({CURSOR_PRESETS.length} estilos)</span>
            </h3>
            <p className="text-xs text-zinc-400">
              Escolha um estilo abaixo, teste antes de aplicar ou volte ao cursor padrão do sistema a qualquer momento.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleSelectPreset('system')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors ${
              cursor.presetId === 'system' || !cursor.enabled
                ? 'border-red-600 bg-red-600/20 text-red-200'
                : 'border-zinc-800 bg-[#050505] text-zinc-300 hover:border-zinc-600'
            }`}
          >
            Padrão do Sistema
          </button>
        </div>

        {/* 15 Cursor Presets Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {CURSOR_PRESETS.map((preset) => {
            const isSelected = cursor.enabled && cursor.presetId === preset.id;
            const isTesting = testingPresetId === preset.id;
            const src =
              preset.id === 'custom_emoji'
                ? svgToDataUrl(buildEmojiSvg(cursor.emojiChar || '🔥'))
                : svgToDataUrl(preset.svg);

            return (
              <div
                key={preset.id}
                className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                  isSelected
                    ? 'border-red-600 bg-red-950/20'
                    : isTesting
                      ? 'border-red-800/70 bg-[#141418]'
                      : 'border-zinc-800/90 bg-[#050505] hover:border-zinc-700'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-12 h-12 rounded-xl bg-[#0D0D10] border border-zinc-800/80 flex items-center justify-center shrink-0">
                    <img
                      src={src}
                      alt={preset.name}
                      draggable={false}
                      className="w-8 h-8 object-contain select-none"
                      style={{
                        animation: getAnimationCss(
                          preset.animation,
                          cursor.animated,
                          cursor.animationSpeed
                        ),
                      }}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-xs font-semibold text-white leading-tight">{preset.name}</p>
                      {preset.animation !== 'none' && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-red-950/60 border border-red-900/60 text-red-300">
                          {ANIMATION_LABELS[preset.animation] || 'Animado'}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1 leading-snug">{preset.shortDesc}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`flex-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                      isSelected
                        ? 'bg-red-600 text-white'
                        : 'bg-zinc-900 border border-zinc-800 text-zinc-200 hover:bg-zinc-800'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                    <span>{isSelected ? 'Selecionado' : 'Selecionar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTestingPresetId(preset.id)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                      isTesting
                        ? 'border-red-600/80 text-red-300 bg-red-950/30'
                        : 'border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-600'
                    }`}
                  >
                    <Play className="w-3 h-3" />
                    <span>Testar</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Custom Emoji Input */}
        {cursor.presetId === 'custom_emoji' && (
          <div className="rounded-xl border border-zinc-800 bg-[#050505] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs text-zinc-300 flex items-center gap-2">
                <span className="text-zinc-400">Emoji do cursor:</span>
                <input
                  type="text"
                  value={cursor.emojiChar}
                  onChange={(e) => updateCursor({ emojiChar: e.target.value.slice(0, 4) || '🔥' })}
                  className="w-16 text-center bg-[#0E0E10] border border-zinc-700 rounded-lg px-2 py-1.5 text-base text-white focus:outline-none focus:border-red-600"
                />
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => updateCursor({ emojiChar: em })}
                    className={`w-8 h-8 rounded-lg border text-sm transition-colors ${
                      cursor.emojiChar === em
                        ? 'border-red-600 bg-red-950/40'
                        : 'border-zinc-800 bg-[#0E0E10] hover:border-zinc-600'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Interactive Test Sandbox Pad */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300 font-medium">
              Área de Teste ao Vivo —{' '}
              <span className="text-red-400">
                {effectiveTestId === 'system'
                  ? 'Padrão do Sistema'
                  : effectiveTestId === 'custom'
                    ? cursor.importedCursor?.name || 'Cursor Importado'
                    : effectiveTestPresetDef?.name || effectiveTestId}
              </span>
            </span>
            <span className="text-[11px] text-zinc-500">
              {testPadClicks > 0 ? `${testPadClicks} clique(s) testado(s)` : 'Passe o mouse e clique abaixo'}
            </span>
          </div>
          <div
            role="application"
            aria-label="Área de teste de cursor"
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setTestPadPos({
                x: e.clientX - rect.left,
                y: e.clientY - rect.top,
                inside: true,
              });
            }}
            onPointerLeave={() => setTestPadPos((prev) => ({ ...prev, inside: false }))}
            onPointerDown={() => setTestPadClicks((c) => c + 1)}
            className="relative h-28 rounded-xl border border-dashed border-zinc-700 bg-[radial-gradient(circle_at_50%_50%,rgba(220,38,38,0.08),#050505_70%)] overflow-hidden select-none flex items-center justify-center"
            style={{
              cursor:
                effectiveTestId !== 'system' &&
                effectiveTestSrc &&
                !previewImgError &&
                !(effectiveTestId === 'custom' && cursor.importedCursor?.format === 'ani')
                  ? 'none'
                  : 'default',
            }}
          >
            <div className="text-center pointer-events-none">
              <p className="text-xs text-zinc-400">
                Mova o mouse aqui dentro para pré-visualizar tamanho, brilho e ponto de clique.
              </p>
              <p className="text-[11px] text-zinc-600 mt-0.5">
                Hotspot: X {Math.round(effectiveTestHotspotX)}% · Y {Math.round(effectiveTestHotspotY)}%
              </p>
            </div>
            {testPadPos.inside &&
              effectiveTestId !== 'system' &&
              effectiveTestSrc &&
              !previewImgError &&
              !(effectiveTestId === 'custom' && cursor.importedCursor?.format === 'ani') && (
                <div
                  className="pointer-events-none absolute top-0 left-0"
                  style={{
                    transform: `translate3d(${testPadPos.x - (effectiveTestHotspotX / 100) * cursor.size}px, ${
                      testPadPos.y - (effectiveTestHotspotY / 100) * cursor.size
                    }px, 0)`,
                  }}
                >
                  <img
                    src={effectiveTestSrc}
                    alt=""
                    draggable={false}
                    onError={() => setPreviewImgError(true)}
                    className="pointer-events-none block object-contain"
                    style={{
                      width: `${cursor.size}px`,
                      height: `${cursor.size}px`,
                      transformOrigin: `${effectiveTestHotspotX}% ${effectiveTestHotspotY}%`,
                      animation: getAnimationCss(
                        effectiveTestPresetDef?.animation || 'none',
                        cursor.animated,
                        cursor.animationSpeed
                      ),
                    }}
                  />
                </div>
              )}
          </div>
        </div>
      </section>

      {/* SECTION 2: CURSOR BEHAVIOR, WINDOWS & IMPORT */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-white">Comportamento do Cursor e Windows</h3>
          <p className="text-xs text-zinc-400">
            Mantenha o cursor personalizado apenas dentro da TROPA AI ou aplique ao Windows 11 com backup automático.
          </p>
        </div>

        {/* Two Required Primary Mode Buttons */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={handleUseOnlyInsideApp}
            className={`p-4 rounded-xl border text-left transition-colors space-y-1.5 ${
              cursor.enabled && cursor.scope === 'app_only'
                ? 'border-red-600 bg-red-950/25'
                : 'border-zinc-800 bg-[#050505] hover:border-zinc-600'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white inline-flex items-center gap-2">
                <AppWindow className="w-4 h-4 text-red-500" />
                Use only inside TROPA AI
              </span>
              {cursor.enabled && cursor.scope === 'app_only' && (
                <CheckCircle2 className="w-4 h-4 text-red-400 shrink-0" />
              )}
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Exibe o cursor somente dentro desta janela. Fora dela, ao minimizar ou fechar o app, o cursor normal do Windows aparece imediatamente.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setWinFeedback(null);
              setShowWinConfirm(true);
            }}
            disabled={applyingWin}
            className={`p-4 rounded-xl border text-left transition-colors space-y-1.5 disabled:opacity-60 ${
              cursor.enabled && cursor.scope === 'windows_global'
                ? 'border-red-600 bg-red-950/25'
                : 'border-zinc-800 bg-[#050505] hover:border-zinc-600'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white inline-flex items-center gap-2">
                <Monitor className="w-4 h-4 text-red-500" />
                Apply to Windows
              </span>
              {applyingWin ? (
                <Loader2 className="w-4 h-4 text-red-400 animate-spin shrink-0" />
              ) : cursor.enabled && cursor.scope === 'windows_global' ? (
                <CheckCircle2 className="w-4 h-4 text-red-400 shrink-0" />
              ) : null}
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Aplica o cursor selecionado ao Windows 11 usando o registro oficial do usuário (`HKCU`). Pede confirmação e salva backup antes de alterar.
            </p>
          </button>
        </div>

        {/* Inline Confirmation Card for Apply to Windows (no window.confirm) */}
        {showWinConfirm && (
          <div className="rounded-xl border border-amber-700/70 bg-amber-950/20 p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-amber-200">
                  Confirmar alteração global do cursor no Windows 11
                </p>
                <p className="text-amber-100/80 leading-relaxed">
                  A TROPA AI salvará um backup único dos valores atuais de{' '}
                  <code className="px-1 py-0.5 rounded bg-black/40 text-amber-200">
                    HKCU\Control Panel\Cursors
                  </code>{' '}
                  e aplicará o arquivo{' '}
                  <span className="font-semibold">
                    {cursor.presetId === 'custom'
                      ? cursor.importedCursor?.name || 'personalizado'
                      : activePresetDef?.name || cursor.presetId}
                  </span>
                  . O cursor de texto (IBeam) é preservado.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-amber-100/90 cursor-pointer pl-6">
              <input
                type="checkbox"
                checked={applyAllRoles}
                onChange={(e) => setApplyAllRoles(e.target.checked)}
                className="accent-red-600"
              />
              <span>Aplicar também aos ponteiros secundários (exceto cursor de texto IBeam)</span>
            </label>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <button
                type="button"
                onClick={() => void handleConfirmApplyWindows()}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
              >
                Confirmar e aplicar no Windows
              </button>
              <button
                type="button"
                onClick={() => setShowWinConfirm(false)}
                className="px-3.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-xs"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* Restore + Backup Status Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-[#050505] px-4 py-3">
          <div className="text-[11px] text-zinc-400 space-y-0.5">
            {winStatus?.supported ? (
              <>
                <p className="text-zinc-200 font-medium">
                  Windows 11 detectado ·{' '}
                  {winStatus.hasBackup ? 'Backup original salvo' : 'Backup será criado ao aplicar'}
                </p>
                {winStatus.appliedPreset && (
                  <p>Último preset global aplicado: {winStatus.appliedPreset}</p>
                )}
              </>
            ) : (
              <p>
                Ambiente atual: <span className="text-zinc-200 font-medium">navegador / {winStatus?.platform || 'não-Windows'}</span>. A aplicação global no Windows funciona somente no instalador TROPA AI para Windows 11.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleRestoreWindowsCursor()}
            disabled={restoringWin}
            className="px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
          >
            {restoringWin ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            <span>Restore Windows Default Cursor</span>
          </button>
        </div>

        {winFeedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
              winFeedback.ok
                ? 'border-emerald-800/70 bg-emerald-950/25 text-emerald-200'
                : 'border-amber-800/70 bg-amber-950/25 text-amber-200'
            }`}
          >
            {winFeedback.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{winFeedback.text}</span>
          </div>
        )}

        {/* Import Cursor & Size / Hotspot / Animation Controls */}
        <div className="pt-3 border-t border-zinc-800/70 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-white">Importar Cursor Próprio</p>
                <p className="text-[11px] text-zinc-400">
                  Aceita PNG, CUR, ANI, ICO ou WEBP (máx. 4 MB), mantendo a proporção original.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={cursorFileInputRef}
                  type="file"
                  accept=".png,.cur,.ani,.ico,.webp"
                  onChange={handleBrowserCursorFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => void handleImportCursorClick()}
                  className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 hover:bg-zinc-800 text-xs font-medium text-white inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import Cursor</span>
                </button>
                {cursor.importedCursor && (
                  <button
                    type="button"
                    onClick={() => {
                      updateCursor({
                        importedCursor: null,
                        presetId: cursor.presetId === 'custom' ? 'neon_red' : cursor.presetId,
                      });
                    }}
                    className="p-2 rounded-xl border border-zinc-800 hover:bg-zinc-900 text-zinc-400 hover:text-red-400"
                    title="Remover cursor importado"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {importFeedback && (
              <p className={`text-xs ${importFeedback.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                {importFeedback.text}
              </p>
            )}

            {/* Drag & Drop Upload Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingCursor(true);
              }}
              onDragLeave={() => setIsDraggingCursor(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingCursor(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) processImportedCursorFile(dropped);
              }}
              onClick={() => void handleImportCursorClick()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void handleImportCursorClick();
                }
              }}
              className={`rounded-xl border border-dashed px-4 py-3.5 text-center transition-colors cursor-pointer ${
                isDraggingCursor
                  ? 'border-red-500 bg-red-950/25 text-red-100'
                  : 'border-zinc-700 bg-[#050505] hover:border-zinc-500 text-zinc-300'
              }`}
            >
              <p className="text-xs font-medium inline-flex items-center gap-1.5 justify-center">
                <Upload className="w-3.5 h-3.5 text-red-400" />
                <span>Arraste um cursor aqui ou clique para subir (.PNG, .CUR, .ANI, .ICO, .WEBP)</span>
              </p>
            </div>

            {/* Verified External Sites to Download Cursors */}
            <div className="rounded-xl border border-zinc-800 bg-[#050505] p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Download className="w-3.5 h-3.5 text-red-500" />
                <span>Sites para baixar cursores grátis</span>
              </div>
              <p className="text-[11px] text-zinc-400">
                Baixe um arquivo <span className="text-zinc-200">.CUR</span>,{' '}
                <span className="text-zinc-200">.ANI</span> ou{' '}
                <span className="text-zinc-200">.PNG</span> em um dos sites abaixo e depois suba aqui em cima.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {CURSOR_DOWNLOAD_SITES.map((site) => (
                  <a
                    key={site.id}
                    href={site.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (window.tropaDesktop?.openExternalUrl) {
                        e.preventDefault();
                        void window.tropaDesktop.openExternalUrl(site.url, { external: true });
                      }
                    }}
                    className="rounded-lg border border-zinc-800 bg-[#0E0E10] hover:border-red-600/70 hover:bg-red-950/15 p-2.5 text-left transition-colors flex flex-col justify-between gap-1.5"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-white leading-tight">
                        {site.name}
                      </span>
                      <ExternalLink className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />
                    </div>
                    <span className="text-[10px] font-medium text-red-300">{site.formats}</span>
                    <span className="text-[10px] text-zinc-400 leading-snug line-clamp-2">
                      {site.description}
                    </span>
                  </a>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="text-xs space-y-1.5">
                <span className="flex justify-between text-zinc-400">
                  <span>Tamanho</span>
                  <span className="text-zinc-200 font-medium">{cursor.size}px</span>
                </span>
                <input
                  type="range"
                  min={20}
                  max={64}
                  step={2}
                  value={cursor.size}
                  onChange={(e) => updateCursor({ size: Number(e.target.value) })}
                  className="w-full accent-red-600"
                />
              </label>

              <label className="text-xs space-y-1.5">
                <span className="flex justify-between text-zinc-400">
                  <span>Hotspot X</span>
                  <span className="text-zinc-200 font-medium">{Math.round(cursor.hotspotX)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={cursor.hotspotX}
                  onChange={(e) => updateCursor({ hotspotX: Number(e.target.value) })}
                  className="w-full accent-red-600"
                />
              </label>

              <label className="text-xs space-y-1.5">
                <span className="flex justify-between text-zinc-400">
                  <span>Hotspot Y</span>
                  <span className="text-zinc-200 font-medium">{Math.round(cursor.hotspotY)}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={cursor.hotspotY}
                  onChange={(e) => updateCursor({ hotspotY: Number(e.target.value) })}
                  className="w-full accent-red-600"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 text-xs text-zinc-200 cursor-pointer">
                <span>Ativar animação do cursor</span>
                <input
                  type="checkbox"
                  checked={cursor.animated}
                  onChange={(e) => updateCursor({ animated: e.target.checked })}
                  className="accent-red-600"
                />
              </label>

              <label className="text-xs space-y-1.5">
                <span className="flex justify-between text-zinc-400">
                  <span>Velocidade da animação</span>
                  <span className="text-zinc-200 font-medium">{cursor.animationSpeed.toFixed(1)}x</span>
                </span>
                <input
                  type="range"
                  min={0.4}
                  max={2}
                  step={0.1}
                  disabled={!cursor.animated}
                  value={cursor.animationSpeed}
                  onChange={(e) => updateCursor({ animationSpeed: Number(e.target.value) })}
                  className="w-full accent-red-600 disabled:opacity-40"
                />
              </label>
            </div>
          </div>

          {/* Hotspot Preview Box */}
          <div className="lg:col-span-4 rounded-xl border border-zinc-800 bg-[#050505] p-4 flex flex-col items-center justify-center gap-2">
            <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1">
              <Crosshair className="w-3 h-3 text-red-500" />
              Ponto exato do clique (hotspot)
            </span>
            <div className="relative w-20 h-20 rounded-xl border border-zinc-800 bg-[#0D0D10] flex items-center justify-center overflow-hidden">
              {activePreviewSrc && !previewImgError && !(cursor.presetId === 'custom' && cursor.importedCursor?.format === 'ani') ? (
                <img
                  src={activePreviewSrc}
                  alt="Preview"
                  draggable={false}
                  onError={() => setPreviewImgError(true)}
                  className="w-16 h-16 object-contain"
                />
              ) : (
                <MousePointer2 className="w-7 h-7 text-zinc-500" />
              )}
              <span
                className="pointer-events-none absolute w-2.5 h-2.5 rounded-full border border-white bg-red-500 -translate-x-1/2 -translate-y-1/2 shadow-[0_0_8px_rgba(239,68,68,0.9)]"
                style={{
                  left: `${8 + (cursor.hotspotX / 100) * 64}px`,
                  top: `${8 + (cursor.hotspotY / 100) * 64}px`,
                }}
              />
            </div>
            <button
              type="button"
              onClick={handleRestoreOriginalVisualTheme}
              className="mt-1 text-[11px] text-zinc-400 hover:text-red-300 underline underline-offset-4"
            >
              Restaurar tema visual original
            </button>
          </div>
        </div>
      </section>

      {/* SECTION 3: INTERACTIVE BACKGROUNDS & MOUSE EFFECTS */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#0E0E10] p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-red-500" />
            <span>Fundos Interativos ({BACKGROUND_EFFECT_PRESETS.length} estilos)</span>
          </h3>
          <p className="text-xs text-zinc-400">
            Fundos leves em canvas HTML5 que pausam automaticamente quando a janela está oculta e respeitam a preferência de movimento reduzido do sistema.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {BACKGROUND_EFFECT_PRESETS.map((bg) => {
            const selected = background.effectId === bg.id;
            return (
              <button
                key={bg.id}
                type="button"
                onClick={() => updateBackground({ effectId: bg.id as BackgroundEffectId })}
                className={`rounded-xl border p-3 text-left transition-colors space-y-2.5 ${
                  selected
                    ? 'border-red-600 bg-red-950/20'
                    : 'border-zinc-800/90 bg-[#050505] hover:border-zinc-700'
                }`}
              >
                <div
                  className={`h-14 w-full rounded-lg border border-zinc-800/80 overflow-hidden relative ${bg.previewClass}`}
                >
                  {bg.id === 'custom_image' && background.customImageDataUrl ? (
                    <img
                      src={background.customImageDataUrl}
                      alt="Fundo"
                      className="w-full h-full object-cover"
                      style={{ opacity: background.customImageOpacity }}
                    />
                  ) : null}
                  {selected && (
                    <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-red-600 flex items-center justify-center">
                      <Check className="w-3 h-3 text-white" />
                    </span>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-white">{bg.name}</p>
                  <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">{bg.description}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Custom Background Uploader */}
        <div className="rounded-xl border border-zinc-800 bg-[#050505] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-white inline-flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-red-500" />
                Imagem de Fundo Personalizada
              </p>
              <p className="text-[11px] text-zinc-400">PNG, JPG ou WEBP (máximo 4 MB).</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={bgFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleBackgroundImageUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => bgFileInputRef.current?.click()}
                className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 hover:bg-zinc-800 text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Enviar imagem</span>
              </button>
              {background.customImageDataUrl && (
                <button
                  type="button"
                  onClick={() =>
                    updateBackground({
                      customImageDataUrl: null,
                      effectId: background.effectId === 'custom_image' ? 'minimal_black' : background.effectId,
                    })
                  }
                  className="px-3 py-2 rounded-xl border border-zinc-800 hover:bg-zinc-900 text-xs text-zinc-300 hover:text-red-300 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover</span>
                </button>
              )}
            </div>
          </div>

          {background.customImageDataUrl && (
            <label className="block text-xs space-y-1.5 max-w-xs">
              <span className="flex justify-between text-zinc-400">
                <span>Opacidade da imagem</span>
                <span className="text-zinc-200 font-medium">
                  {Math.round(background.customImageOpacity * 100)}%
                </span>
              </span>
              <input
                type="range"
                min={0.1}
                max={0.85}
                step={0.05}
                value={background.customImageOpacity}
                onChange={(e) => updateBackground({ customImageOpacity: Number(e.target.value) })}
                className="w-full accent-red-600"
              />
            </label>
          )}

          {bgFeedback && (
            <p className={`text-xs ${bgFeedback.ok ? 'text-emerald-300' : 'text-red-300'}`}>
              {bgFeedback.text}
            </p>
          )}
        </div>

        {/* 7 Real Pointer-Following Effects */}
        <div className="pt-3 border-t border-zinc-800/70 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Efeitos que Seguem o Mouse</p>
              <p className="text-[11px] text-zinc-400">
                Todos os efeitos respondem exclusivamente ao movimento real do seu mouse e nunca bloqueiam cliques ou seleção de texto.
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateMouseEffects({ enabled: !mouseEffects.enabled })}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                mouseEffects.enabled
                  ? 'bg-red-600 text-white hover:bg-red-500'
                  : 'bg-zinc-900 border border-zinc-700 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              {mouseEffects.enabled ? 'Efeitos: ON' : 'Efeitos: OFF'}
            </button>
          </div>

          <div
            className={`grid grid-cols-1 md:grid-cols-2 gap-2.5 transition-opacity ${
              mouseEffects.enabled ? 'opacity-100' : 'opacity-50'
            }`}
          >
            {MOUSE_FX_ITEMS.map((item) => (
              <label
                key={item.key}
                className="flex items-start justify-between gap-3 rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 cursor-pointer"
              >
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-zinc-100">{item.label}</p>
                  <p className="text-[11px] text-zinc-500">{item.desc}</p>
                </div>
                <input
                  type="checkbox"
                  checked={mouseEffects[item.key]}
                  disabled={!mouseEffects.enabled}
                  onChange={(e) => updateMouseEffects({ [item.key]: e.target.checked })}
                  className="accent-red-600 mt-0.5 shrink-0"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="text-xs space-y-1.5">
              <span className="flex justify-between text-zinc-400">
                <span>Intensidade dos efeitos</span>
                <span className="text-zinc-200 font-medium">{mouseEffects.intensity.toFixed(1)}x</span>
              </span>
              <input
                type="range"
                min={0.2}
                max={2}
                step={0.1}
                disabled={!mouseEffects.enabled}
                value={mouseEffects.intensity}
                onChange={(e) => updateMouseEffects({ intensity: Number(e.target.value) })}
                className="w-full accent-red-600 disabled:opacity-40"
              />
            </label>

            <label className="text-xs space-y-1.5">
              <span className="flex justify-between text-zinc-400">
                <span>Velocidade dos efeitos</span>
                <span className="text-zinc-200 font-medium">{mouseEffects.speed.toFixed(1)}x</span>
              </span>
              <input
                type="range"
                min={0.2}
                max={2}
                step={0.1}
                disabled={!mouseEffects.enabled}
                value={mouseEffects.speed}
                onChange={(e) => updateMouseEffects({ speed: Number(e.target.value) })}
                className="w-full accent-red-600 disabled:opacity-40"
              />
            </label>
          </div>
        </div>
      </section>
    </div>
  );
}
