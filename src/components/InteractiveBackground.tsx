import { useEffect, useRef, useState } from 'react';
import type { BackgroundSettings } from '../types';

interface InteractiveBackgroundProps {
  settings: BackgroundSettings;
}

interface BgParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  phase: number;
  hue: 'red' | 'white' | 'rose';
}

interface MouseSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  r: number;
  color: string;
}

interface Ripple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
}

interface TrailPoint {
  x: number;
  y: number;
  life: number;
}

export function InteractiveBackground({ settings }: InteractiveBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const settingsRef = useRef<BackgroundSettings>(settings);
  settingsRef.current = settings;

  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const needsCanvasLoop =
    !reducedMotion &&
    (settings.effectId !== 'minimal_black' && settings.effectId !== 'custom_image'
      ? true
      : settings.mouseEffects.enabled);

  useEffect(() => {
    if (!needsCanvasLoop) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let docHidden = document.hidden;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    // Real pointer state (no random/fake movement)
    const pointer = {
      x: width / 2,
      y: height / 2,
      prevX: width / 2,
      prevY: height / 2,
      inside: false,
      lastMoveAt: 0,
      hoverRect: null as DOMRect | null,
    };

    const bgParticles: BgParticle[] = Array.from({ length: 56 }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.45,
      vy: (Math.random() - 0.5) * 0.45,
      r: 1 + Math.random() * 2.2,
      alpha: 0.25 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
      hue: i % 5 === 0 ? 'white' : i % 3 === 0 ? 'rose' : 'red',
    }));

    const smokeBlobs = Array.from({ length: 6 }, (_, i) => ({
      x: (i / 6) * width + Math.random() * 140,
      y: Math.random() * height,
      r: 160 + Math.random() * 180,
      vx: (Math.random() - 0.5) * 0.18,
      vy: -0.08 - Math.random() * 0.14,
      crimson: i % 2 === 0,
    }));

    const sparks: MouseSpark[] = [];
    const ripples: Ripple[] = [];
    const trail: TrailPoint[] = [];

    const onPointerMove = (e: PointerEvent) => {
      const cfg = settingsRef.current;
      const fx = cfg.mouseEffects;
      pointer.prevX = pointer.x;
      pointer.prevY = pointer.y;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.inside = true;
      pointer.lastMoveAt = performance.now();

      const dx = pointer.x - pointer.prevX;
      const dy = pointer.y - pointer.prevY;
      const dist = Math.hypot(dx, dy);

      if (fx.enabled) {
        if (fx.glowTrail) {
          trail.push({ x: pointer.x, y: pointer.y, life: 1 });
          if (trail.length > 26) trail.shift();
        }
        if (fx.followParticles && dist > 1.5 && sparks.length < 70) {
          const count = Math.min(3, Math.ceil(fx.intensity));
          for (let i = 0; i < count; i++) {
            sparks.push({
              x: pointer.x + (Math.random() - 0.5) * 6,
              y: pointer.y + (Math.random() - 0.5) * 6,
              vx: -dx * 0.08 + (Math.random() - 0.5) * 0.9,
              vy: -dy * 0.08 + (Math.random() - 0.5) * 0.9,
              life: 1,
              maxLife: 0.7 + Math.random() * 0.5,
              r: 1.4 + Math.random() * 2.2 * Math.min(1.5, fx.intensity),
              color: i % 2 === 0 ? '239,68,68' : '254,202,202',
            });
          }
        }
        if (fx.fadingSparks && dist > 6 && sparks.length < 70) {
          sparks.push({
            x: pointer.x,
            y: pointer.y,
            vx: (Math.random() - 0.5) * 1.4,
            vy: -0.6 - Math.random() * 1.2,
            life: 1,
            maxLife: 0.65,
            r: 1.1 + Math.random() * 1.2,
            color: '255,255,255',
          });
        }
        if (fx.hoverGlow) {
          const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
          const interactive = target?.closest?.('button, a, [role="button"], input, select');
          pointer.hoverRect = interactive ? interactive.getBoundingClientRect() : null;
        } else {
          pointer.hoverRect = null;
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const fx = settingsRef.current.mouseEffects;
      if (!fx.enabled || !fx.clickRipples) return;
      ripples.push({
        x: e.clientX,
        y: e.clientY,
        r: 4,
        maxR: 64 * Math.max(0.7, fx.intensity),
        alpha: 0.75,
      });
      if (ripples.length > 8) ripples.shift();
    };

    const onLeave = () => {
      pointer.inside = false;
      pointer.hoverRect = null;
    };

    const onVisChange = () => {
      docHidden = document.hidden;
    };

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave, { passive: true });
    window.addEventListener('blur', onLeave, { passive: true });
    document.addEventListener('visibilitychange', onVisChange);

    let tick = 0;
    const draw = () => {
      rafId = requestAnimationFrame(draw);
      if (docHidden) return;

      const cfg = settingsRef.current;
      const fx = cfg.mouseEffects;
      const speed = Math.max(0.2, Math.min(2.2, fx.speed || 1));
      const intensity = Math.max(0.2, Math.min(2.2, fx.intensity || 1));
      tick += 0.016 * speed;

      ctx.clearRect(0, 0, width, height);

      const effect = cfg.effectId;
      const attractActive = fx.enabled && fx.particleAttraction && pointer.inside;

      // ---- 1. BACKGROUND EFFECTS ----
      if (effect === 'red_particles' || effect === 'luminous_particles') {
        const isLum = effect === 'luminous_particles';
        for (const p of bgParticles) {
          if (attractActive) {
            const dx = pointer.x - p.x;
            const dy = pointer.y - p.y;
            const d = Math.hypot(dx, dy);
            if (d > 24 && d < 240) {
              const force = ((240 - d) / 240) * 0.03 * intensity;
              p.vx += (dx / d) * force;
              p.vy += (dy / d) * force;
            }
          }
          p.vx *= 0.985;
          p.vy *= 0.985;
          p.x += p.vx * speed + Math.sin(tick + p.phase) * 0.14;
          p.y += p.vy * speed - (isLum ? 0.1 : 0.22 * speed);
          if (p.y < -12) p.y = height + 12;
          if (p.y > height + 12) p.y = -12;
          if (p.x < -12) p.x = width + 12;
          if (p.x > width + 12) p.x = -12;

          const rgb = isLum
            ? p.hue === 'white'
              ? '255,245,245'
              : '251,113,133'
            : p.hue === 'white'
              ? '244,244,245'
              : '239,68,68';

          ctx.beginPath();
          if (isLum) {
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 5);
            g.addColorStop(0, `rgba(${rgb},${Math.min(0.65, p.alpha * 0.85)})`);
            g.addColorStop(1, `rgba(${rgb},0)`);
            ctx.fillStyle = g;
            ctx.arc(p.x, p.y, p.r * 5, 0, Math.PI * 2);
          } else {
            ctx.fillStyle = `rgba(${rgb},${Math.min(0.75, p.alpha)})`;
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      } else if (effect === 'space' || effect === 'stars') {
        const parX = pointer.inside ? ((pointer.x / width) - 0.5) * 18 : 0;
        const parY = pointer.inside ? ((pointer.y / height) - 0.5) * 14 : 0;
        if (effect === 'space') {
          const neb = ctx.createRadialGradient(
            width * 0.72 - parX * 0.4,
            height * 0.25 - parY * 0.4,
            20,
            width * 0.72,
            height * 0.25,
            Math.max(width, height) * 0.55
          );
          neb.addColorStop(0, 'rgba(153,27,27,0.18)');
          neb.addColorStop(0.55, 'rgba(30,10,20,0.08)');
          neb.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = neb;
          ctx.fillRect(0, 0, width, height);
        }
        for (const p of bgParticles) {
          const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(tick * 1.4 + p.phase));
          const sx = (p.x - parX * (p.r / 2.2) + width) % width;
          const sy = (p.y - parY * (p.r / 2.2) + height) % height;
          ctx.beginPath();
          ctx.fillStyle =
            effect === 'space' && p.hue === 'red'
              ? `rgba(252,165,165,${twinkle * 0.6})`
              : `rgba(255,255,255,${twinkle * 0.65})`;
          ctx.arc(sx, sy, Math.max(0.7, p.r * 0.75), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effect === 'energy_waves') {
        const centerY = pointer.inside ? pointer.y * 0.35 + height * 0.32 : height * 0.5;
        for (let w = 0; w < 4; w++) {
          ctx.beginPath();
          ctx.strokeStyle = `rgba(239,68,68,${0.12 + w * 0.045})`;
          ctx.lineWidth = 1.4;
          for (let x = 0; x <= width; x += 28) {
            const amp = (28 + w * 14) * intensity * 0.75;
            const y =
              centerY +
              Math.sin(x * 0.006 + tick * (1.2 + w * 0.22) + w) * amp +
              Math.cos(x * 0.0025 - tick * 0.6) * 16;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      } else if (effect === 'futuristic_lines') {
        const step = 64;
        ctx.strokeStyle = 'rgba(239,68,68,0.11)';
        ctx.lineWidth = 1;
        for (let x = 0; x < width; x += step) {
          ctx.beginPath();
          for (let y = 0; y <= height; y += 36) {
            let ox = 0;
            if (pointer.inside) {
              const d = Math.hypot(x - pointer.x, y - pointer.y);
              if (d < 190) {
                ox = ((x - pointer.x) / (d || 1)) * ((190 - d) * 0.14 * intensity);
              }
            }
            if (y === 0) ctx.moveTo(x + ox, y);
            else ctx.lineTo(x + ox, y);
          }
          ctx.stroke();
        }
        for (let y = 0; y < height; y += step) {
          ctx.beginPath();
          for (let x = 0; x <= width; x += 36) {
            let oy = 0;
            if (pointer.inside) {
              const d = Math.hypot(x - pointer.x, y - pointer.y);
              if (d < 190) {
                oy = ((y - pointer.y) / (d || 1)) * ((190 - d) * 0.14 * intensity);
              }
            }
            if (x === 0) ctx.moveTo(x, y + oy);
            else ctx.lineTo(x, y + oy);
          }
          ctx.stroke();
        }
      } else if (effect === 'smoke') {
        for (const b of smokeBlobs) {
          b.x += b.vx * speed;
          b.y += b.vy * speed;
          if (b.y + b.r < 0) b.y = height + b.r;
          if (b.x - b.r > width) b.x = -b.r;
          if (b.x + b.r < 0) b.x = width + b.r;
          const g = ctx.createRadialGradient(b.x, b.y, 10, b.x, b.y, b.r);
          g.addColorStop(0, b.crimson ? 'rgba(153,27,27,0.16)' : 'rgba(63,63,70,0.14)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ---- 2. MOUSE-FOLLOWING EFFECTS (strictly real cursor coordinates) ----
      if (fx.enabled) {
        if (fx.energyField && pointer.inside) {
          const g = ctx.createRadialGradient(pointer.x, pointer.y, 4, pointer.x, pointer.y, 120 * intensity);
          g.addColorStop(0, 'rgba(239,68,68,0.20)');
          g.addColorStop(0.45, 'rgba(220,38,38,0.08)');
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(pointer.x, pointer.y, 120 * intensity, 0, Math.PI * 2);
          ctx.fill();
        }

        if (fx.hoverGlow && pointer.hoverRect) {
          const rect = pointer.hoverRect;
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const r = Math.max(rect.width, rect.height) * 0.72;
          const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
          g.addColorStop(0, `rgba(239,68,68,${0.12 * Math.min(1.5, intensity)})`);
          g.addColorStop(1, 'rgba(239,68,68,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
        }

        if (fx.glowTrail && trail.length > 1) {
          for (let i = trail.length - 1; i >= 0; i--) {
            trail[i].life -= 0.045 * speed;
            if (trail[i].life <= 0) trail.splice(i, 1);
          }
          for (let i = 1; i < trail.length; i++) {
            const p0 = trail[i - 1];
            const p1 = trail[i];
            ctx.beginPath();
            ctx.strokeStyle = `rgba(239,68,68,${Math.max(0, p1.life * 0.48 * Math.min(1.4, intensity))})`;
            ctx.lineWidth = Math.max(0.8, p1.life * 3.4 * Math.min(1.4, intensity));
            ctx.lineCap = 'round';
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();
          }
        }

        for (let i = sparks.length - 1; i >= 0; i--) {
          const s = sparks[i];
          s.x += s.vx * speed;
          s.y += s.vy * speed;
          s.life -= 0.025 * speed;
          if (s.life <= 0) {
            sparks.splice(i, 1);
            continue;
          }
          ctx.beginPath();
          ctx.fillStyle = `rgba(${s.color},${Math.max(0, s.life * 0.85)})`;
          ctx.arc(s.x, s.y, s.r * s.life, 0, Math.PI * 2);
          ctx.fill();
        }

        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          rp.r += 2.6 * speed;
          rp.alpha -= 0.028 * speed;
          if (rp.alpha <= 0 || rp.r >= rp.maxR) {
            ripples.splice(i, 1);
            continue;
          }
          ctx.beginPath();
          ctx.strokeStyle = `rgba(239,68,68,${Math.max(0, rp.alpha)})`;
          ctx.lineWidth = 1.6;
          ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [needsCanvasLoop]);

  return (
    <div
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden bg-[#000000]"
      aria-hidden="true"
    >
      {/* Custom uploaded background image */}
      {settings.effectId === 'custom_image' && settings.customImageDataUrl && (
        <img
          src={settings.customImageDataUrl}
          alt=""
          className="absolute inset-0 w-full h-full object-cover"
          style={{ opacity: Math.min(0.85, Math.max(0.1, settings.customImageOpacity)) }}
        />
      )}

      {/* Subtle ambient crimson vignette */}
      <div
        className="absolute inset-0"
        style={{
          background:
            settings.effectId === 'minimal_black'
              ? 'radial-gradient(circle at 50% 0%, rgba(127,29,29,0.10), transparent 55%)'
              : 'radial-gradient(circle at 50% 50%, transparent 20%, rgba(0,0,0,0.68) 100%)',
        }}
      />

      {/* Interactive HTML5 Canvas */}
      {needsCanvasLoop && (
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />
      )}
    </div>
  );
}
