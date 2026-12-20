import { useEffect, useMemo, useRef, useState } from 'react';
import type { CursorSettings } from '../types';
import {
  CURSOR_ANIMATION_KEYFRAMES,
  CURSOR_PRESETS,
  buildEmojiSvg,
  buildNativeCssCursor,
  ensureSvgDimensions,
  getCursorPreset,
  svgToDataUrl,
} from '../lib/cursors';

interface CustomCursorOverlayProps {
  settings: CursorSettings;
}

// Persisted across preset switches so the cursor never disappears at (0,0) when the user selects a new style
const lastPointerPos = { x: -1, y: -1, known: false };

const TEXT_INPUT_SELECTOR =
  'input[type="text"], input[type="email"], input[type="password"], input[type="url"], input[type="search"], input[type="number"], textarea, [contenteditable="true"]';

export function CustomCursorOverlay({ settings }: CustomCursorOverlayProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(lastPointerPos.known);
  const [overTextInput, setOverTextInput] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const active =
    settings.enabled &&
    settings.scope === 'app_only' &&
    settings.presetId !== 'system' &&
    (settings.presetId !== 'custom' || Boolean(settings.importedCursor?.dataUrl));

  useEffect(() => {
    setImgFailed(false);
  }, [settings.presetId, settings.importedCursor?.dataUrl, settings.emojiChar]);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const preset = useMemo(() => getCursorPreset(settings.presetId), [settings.presetId]);
  const fallbackPreset = CURSOR_PRESETS[1]; // neon_red

  const isAniCustom =
    settings.presetId === 'custom' && settings.importedCursor?.format === 'ani';

  const rawSrc = useMemo(() => {
    if (settings.presetId === 'custom') {
      return settings.importedCursor?.dataUrl || '';
    }
    if (settings.presetId === 'custom_emoji') {
      return svgToDataUrl(ensureSvgDimensions(buildEmojiSvg(settings.emojiChar || '🔥'), 32));
    }
    if (preset) {
      return svgToDataUrl(ensureSvgDimensions(preset.svg, 32));
    }
    return '';
  }, [preset, settings.emojiChar, settings.importedCursor?.dataUrl, settings.presetId]);

  // If Chromium cannot decode a Windows-only .ani or corrupted file, fall back cleanly so clicks remain visible
  const useFallbackVisual = imgFailed || (isAniCustom && !rawSrc) || !rawSrc;
  const effectiveSrc = useFallbackVisual
    ? svgToDataUrl(ensureSvgDimensions(fallbackPreset.svg, 32))
    : rawSrc;
  const effectiveHotspotX = useFallbackVisual ? fallbackPreset.hotspotX : settings.hotspotX;
  const effectiveHotspotY = useFallbackVisual ? fallbackPreset.hotspotY : settings.hotspotY;

  const nativeCssCursor = useMemo(
    () =>
      buildNativeCssCursor({
        presetId: useFallbackVisual ? fallbackPreset.id : settings.presetId,
        emojiChar: settings.emojiChar,
        importedDataUrl: settings.importedCursor?.dataUrl || null,
        importedFormat: settings.importedCursor?.format,
        size: settings.size,
        hotspotX: effectiveHotspotX,
        hotspotY: effectiveHotspotY,
      }),
    [
      effectiveHotspotX,
      effectiveHotspotY,
      fallbackPreset.id,
      settings.emojiChar,
      settings.importedCursor?.dataUrl,
      settings.importedCursor?.format,
      settings.presetId,
      settings.size,
      useFallbackVisual,
    ]
  );

  // Sync native CSS fallback cursor so tabs/buttons/scrollbars ALWAYS have a clickable custom pointer
  useEffect(() => {
    const root = document.documentElement;
    if (!active) {
      root.classList.remove('tropa-custom-cursor-active');
      root.classList.remove('tropa-custom-cursor-ready');
      root.style.removeProperty('--tropa-native-cursor');
      return;
    }
    root.style.setProperty('--tropa-native-cursor', nativeCssCursor);
    root.classList.add('tropa-custom-cursor-active');
    return () => {
      root.classList.remove('tropa-custom-cursor-active');
      root.classList.remove('tropa-custom-cursor-ready');
      root.style.removeProperty('--tropa-native-cursor');
    };
  }, [active, nativeCssCursor]);

  // Only hide the native cursor once the GPU overlay is actually positioned & visible
  const overlayVisible = active && visible && !overTextInput && !isAniCustom;
  useEffect(() => {
    const root = document.documentElement;
    if (overlayVisible) {
      root.classList.add('tropa-custom-cursor-ready');
    } else {
      root.classList.remove('tropa-custom-cursor-ready');
    }
    return () => {
      root.classList.remove('tropa-custom-cursor-ready');
    };
  }, [overlayVisible]);

  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }

    const syncNodePos = (x: number, y: number) => {
      lastPointerPos.x = x;
      lastPointerPos.y = y;
      lastPointerPos.known = true;
      const node = elRef.current;
      if (node) {
        node.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
    };

    // Restore immediate position when switching presets so cursor never jumps to (0,0)
    if (lastPointerPos.known) {
      syncNodePos(lastPointerPos.x, lastPointerPos.y);
      setVisible(true);
    }

    const updateFromEvent = (e: PointerEvent | MouseEvent) => {
      if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        syncNodePos(e.clientX, e.clientY);
      }
      const target = e.target as HTMLElement | null;
      const isText = Boolean(target?.closest?.(TEXT_INPUT_SELECTOR));
      setOverTextInput(isText);
      setVisible(true);
    };

    const onDown = (e: PointerEvent | MouseEvent) => {
      updateFromEvent(e);
      setIsPressed(true);
    };

    const onUp = () => setIsPressed(false);

    const hideCursor = () => {
      setIsPressed(false);
      setVisible(false);
    };

    const onVisibility = () => {
      if (document.hidden) hideCursor();
    };

    // Passive listeners — NEVER block, capture, or preventDefault any clicks/tabs/links
    window.addEventListener('pointermove', updateFromEvent, { passive: true });
    window.addEventListener('mousemove', updateFromEvent, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('mousedown', onDown, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('mouseup', onUp, { passive: true });
    window.addEventListener('pointerenter', updateFromEvent, { passive: true });
    window.addEventListener('dragover', updateFromEvent, { passive: true });
    document.documentElement.addEventListener('pointerleave', hideCursor, { passive: true });
    document.documentElement.addEventListener('mouseleave', hideCursor, { passive: true });
    window.addEventListener('blur', hideCursor, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    // Electron main-window minimize / blur / hide / close emitter
    const unsubIpc = window.tropaDesktop?.onCursorVisibility?.((isWinVisible) => {
      if (!isWinVisible) hideCursor();
    });

    return () => {
      window.removeEventListener('pointermove', updateFromEvent);
      window.removeEventListener('mousemove', updateFromEvent);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('pointerenter', updateFromEvent);
      window.removeEventListener('dragover', updateFromEvent);
      document.documentElement.removeEventListener('pointerleave', hideCursor);
      document.documentElement.removeEventListener('mouseleave', hideCursor);
      window.removeEventListener('blur', hideCursor);
      document.removeEventListener('visibilitychange', onVisibility);
      if (typeof unsubIpc === 'function') unsubIpc();
    };
  }, [active]);

  if (!active || isAniCustom) return null;

  const size = Math.min(64, Math.max(20, settings.size || 32));
  const offsetX = -Math.round((effectiveHotspotX / 100) * size);
  const offsetY = -Math.round((effectiveHotspotY / 100) * size);
  const animKind = useFallbackVisual ? fallbackPreset.animation : preset?.animation || 'none';
  const durationSec = (1.6 / Math.max(0.4, Math.min(2, settings.animationSpeed || 1))).toFixed(2);

  let animationCss = 'none';
  if (settings.animated && !reducedMotion) {
    if (animKind === 'pulse') animationCss = `tropaCursorPulse ${durationSec}s ease-in-out infinite`;
    else if (animKind === 'glow') animationCss = `tropaCursorGlow ${durationSec}s ease-in-out infinite`;
    else if (animKind === 'flicker') animationCss = `tropaCursorFlicker ${durationSec}s ease-in-out infinite`;
    else if (animKind === 'spin') animationCss = `tropaCursorSpin ${(Number(durationSec) * 2.2).toFixed(2)}s linear infinite`;
    else if (animKind === 'spark') animationCss = `tropaCursorSpark ${durationSec}s ease-in-out infinite`;
    else if (animKind === 'float') animationCss = `tropaCursorFloat ${durationSec}s ease-in-out infinite`;
    else if (settings.presetId === 'custom') animationCss = `tropaCursorGlow ${durationSec}s ease-in-out infinite`;
  }

  return (
    <>
      <style>{CURSOR_ANIMATION_KEYFRAMES}</style>
      <div
        ref={elRef}
        aria-hidden="true"
        className="fixed top-0 left-0 z-[9999] pointer-events-none select-none will-change-transform"
        style={{
          opacity: overlayVisible ? 1 : 0,
          transform: lastPointerPos.known
            ? `translate3d(${lastPointerPos.x}px, ${lastPointerPos.y}px, 0)`
            : 'translate3d(-999px, -999px, 0)',
          pointerEvents: 'none',
        }}
      >
        <div
          className="pointer-events-none"
          style={{
            marginLeft: `${offsetX}px`,
            marginTop: `${offsetY}px`,
            transformOrigin: `${effectiveHotspotX}% ${effectiveHotspotY}%`,
            transform: isPressed ? 'scale(0.88)' : 'scale(1)',
            transition: 'transform 70ms ease-out',
            pointerEvents: 'none',
          }}
        >
          <img
            src={effectiveSrc}
            alt=""
            draggable={false}
            onError={() => {
              if (!imgFailed) setImgFailed(true);
            }}
            className="pointer-events-none select-none block"
            style={{
              width: `${size}px`,
              height: `${size}px`,
              objectFit: 'contain',
              transformOrigin: `${effectiveHotspotX}% ${effectiveHotspotY}%`,
              animation: animationCss,
              pointerEvents: 'none',
            }}
          />
        </div>
      </div>
    </>
  );
}
