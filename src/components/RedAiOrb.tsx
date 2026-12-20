import { useEffect, useRef, type MutableRefObject } from 'react';
import type { AudioFrame, OrbState } from '../types';

interface RedAiOrbProps {
  state: OrbState;
  audioFrameRef: MutableRefObject<AudioFrame>;
  size?: 'stage' | 'floating' | 'compact';
  lowRamMode?: boolean;
  colorHex?: string;
  glowIntensity?: number;
  animationSpeed?: number;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

function parseHexToRgb(hex?: string): RGB {
  const clean = String(hex || '#ef4444').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return { r: 239, g: 68, b: 68 };
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}

function rgba(c: RGB, alpha: number): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${Math.max(0, Math.min(1, alpha))})`;
}

interface Particle {
  angle: number;
  phi: number;
  radiusOffset: number;
  speed: number;
  size: number;
  heat: number;
  phase: number;
  layer: number;
}

const SIZE_MAP = {
  stage: 360,
  floating: 210,
  compact: 120,
};

export function RedAiOrb({
  state,
  audioFrameRef,
  size = 'stage',
  lowRamMode = false,
  colorHex = '#ef4444',
  glowIntensity = 1,
  animationSpeed = 1,
}: RedAiOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbState>(state);
  const visualRef = useRef({ colorHex, glowIntensity, animationSpeed });
  stateRef.current = state;
  visualRef.current = { colorHex, glowIntensity, animationSpeed };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const cssSize = SIZE_MAP[size];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = cssSize / 2;
    const cy = cssSize / 2;
    const baseRadius = cssSize * 0.255;

    // Seed glowing plasma particles
    const particleCount =
      size === 'compact' ? 90 : size === 'floating' ? 170 : lowRamMode ? 190 : 320;
    const particles: Particle[] = [];
    for (let i = 0; i < particleCount; i++) {
      const seed = (i * 1.6180339) % 1;
      particles.push({
        angle: (i / particleCount) * Math.PI * 2 + seed * 1.4,
        phi: Math.acos(2 * ((i * 0.7548776) % 1) - 1),
        radiusOffset: 0.72 + ((i * 0.381966) % 1) * 0.56,
        speed: (0.28 + ((i * 0.521) % 1) * 0.72) * (i % 2 === 0 ? 1 : -1),
        size: 0.9 + ((i * 0.913) % 1) * 2.5,
        heat: (i * 0.618) % 1,
        phase: (i * 2.39996) % (Math.PI * 2),
        layer: i % 3,
      });
    }

    // Smoothly interpolated real audio energy values (no random jitter)
    let smoothLevel = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothTreble = 0;
    let smoothBrightness = 0.7;
    let time = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const WHITE: RGB = { r: 255, g: 252, b: 240 };
    const BLACK: RGB = { r: 10, g: 8, b: 12 };

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const orbState = stateRef.current;
      const raw = audioFrameRef.current;
      const vis = visualRef.current;

      const baseColor = parseHexToRgb(vis.colorHex);
      const deepColor = mixRgb(baseColor, BLACK, 0.55);
      const midColor = mixRgb(baseColor, BLACK, 0.25);
      const brightColor = mixRgb(baseColor, WHITE, 0.42);
      const hotColor = mixRgb(baseColor, WHITE, 0.78);
      const mutedColor = mixRgb(baseColor, BLACK, 0.52);

      const glowMul = Math.max(0.4, Math.min(1.8, Number(vis.glowIntensity) || 1));
      const speedMul = Math.max(0.4, Math.min(2.0, Number(vis.animationSpeed) || 1));

      // Faster attack, smooth organic decay
      const attack = raw.level > smoothLevel ? 0.38 : 0.14;
      smoothLevel += (raw.level - smoothLevel) * attack;
      smoothBass += (raw.bass - smoothBass) * (raw.bass > smoothBass ? 0.36 : 0.14);
      smoothMid += (raw.mid - smoothMid) * (raw.mid > smoothMid ? 0.34 : 0.15);
      smoothTreble += (raw.treble - smoothTreble) * (raw.treble > smoothTreble ? 0.38 : 0.18);

      const targetSpeed =
        (orbState === 'speaking'
          ? 2.1 + smoothLevel * 2.6
          : orbState === 'listening'
            ? 1.25 + smoothLevel * 2.1
            : orbState === 'thinking'
              ? 2.6
              : orbState === 'muted'
                ? 0.25
                : 0.65) * speedMul;
      time += dt * targetSpeed;

      const targetBrightness =
        (orbState === 'muted'
          ? 0.28
          : orbState === 'speaking'
            ? 0.92 + smoothLevel * 0.48
            : orbState === 'listening'
              ? 0.76 + smoothLevel * 0.52
              : orbState === 'thinking'
                ? 0.85
                : 0.62) * glowMul;
      smoothBrightness += (targetBrightness - smoothBrightness) * 0.14;

      // Clear frame to transparent (sits on pure black background)
      ctx.clearRect(0, 0, cssSize, cssSize);

      // Subtle breathing + real bass expansion
      const breath =
        orbState === 'muted'
          ? Math.sin(time * 0.8) * 1.5
          : Math.sin(time * 1.35) * (orbState === 'idle' ? 4 : 3);
      const audioExpand =
        (orbState === 'listening' || orbState === 'speaking')
          ? smoothBass * baseRadius * 0.32 + smoothLevel * baseRadius * 0.18
          : 0;
      const coreRadius = baseRadius + breath + audioExpand;

      // 1. Deep void atmospheric glow (background aura)
      const auraRadius = coreRadius * (1.92 + smoothLevel * 0.35);
      const aura = ctx.createRadialGradient(cx, cy, coreRadius * 0.2, cx, cy, auraRadius);
      if (orbState === 'muted') {
        aura.addColorStop(0, rgba(mutedColor, 0.28 * smoothBrightness));
        aura.addColorStop(0.5, rgba(deepColor, 0.12));
        aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      } else {
        aura.addColorStop(0, rgba(brightColor, 0.42 * smoothBrightness));
        aura.addColorStop(0.32, rgba(baseColor, 0.32 * smoothBrightness));
        aura.addColorStop(0.65, rgba(deepColor, 0.16 * smoothBrightness));
        aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      }
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, auraRadius, 0, Math.PI * 2);
      ctx.fill();

      // 2. Concentric futuristic energy wave rings reacting to real audio
      const ringCount = orbState === 'muted' ? 1 : 3;
      ctx.save();
      for (let r = 0; r < ringCount; r++) {
        const wavePhase = (time * 0.45 + r * 0.34) % 1;
        const ringScale = 1.05 + wavePhase * (0.42 + smoothLevel * 0.42);
        const alpha =
          (1 - wavePhase) *
          (orbState === 'speaking'
            ? 0.28 + smoothLevel * 0.36
            : orbState === 'listening'
              ? 0.2 + smoothLevel * 0.35
              : orbState === 'thinking'
                ? 0.24
                : 0.1) *
          Math.min(1.4, glowMul);
        ctx.strokeStyle =
          orbState === 'muted'
            ? rgba(mutedColor, 0.18)
            : rgba(baseColor, Math.min(0.68, alpha));
        ctx.lineWidth = 1.1 + smoothTreble * 1.4;
        ctx.beginPath();
        const segs = 72;
        for (let s = 0; s <= segs; s++) {
          const theta = (s / segs) * Math.PI * 2;
          let binAmp = 0;
          if (raw.bins && raw.bins.length > 0 && orbState !== 'muted') {
            const binIdx = Math.floor(((s % segs) / segs) * Math.min(48, raw.bins.length));
            binAmp = (raw.bins[binIdx] / 255) * (orbState === 'speaking' ? 18 : 14);
          }
          const wobble =
            Math.sin(theta * (3 + r) + time * (1.8 + r * 0.5)) *
            (2.5 + smoothMid * 8);
          const rr = coreRadius * ringScale + binAmp + wobble;
          const x = cx + Math.cos(theta) * rr;
          const y = cy + Math.sin(theta) * rr;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();

      // 3. Organic molten plasma energy shell (additive blend)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const drawPlasmaLobe = (
        lobeIndex: number,
        offsetDist: number,
        lobeScale: number,
        freqMod: number,
        colorInner: string,
        colorMid: string
      ) => {
        const angle = time * (0.55 + lobeIndex * 0.22) + lobeIndex * 2.09;
        const ox = cx + Math.cos(angle) * offsetDist;
        const oy = cy + Math.sin(angle * 0.85) * offsetDist;
        const lr = coreRadius * lobeScale;

        ctx.beginPath();
        const steps = 84;
        for (let i = 0; i <= steps; i++) {
          const theta = (i / steps) * Math.PI * 2;
          let fftDisp = 0;
          if (raw.bins && raw.bins.length > 0 && orbState !== 'muted') {
            const binPos = Math.abs(Math.sin(theta * 2 + lobeIndex)) * Math.min(42, raw.bins.length - 1);
            fftDisp = (raw.bins[Math.floor(binPos)] / 255) * coreRadius * (0.14 + smoothMid * 0.14);
          }
          const harmonic =
            Math.sin(theta * 3 + time * freqMod + lobeIndex) * (coreRadius * (0.045 + smoothMid * 0.08)) +
            Math.cos(theta * 5 - time * (freqMod * 1.18)) * (coreRadius * (0.028 + smoothTreble * 0.065));
          const rad = lr + harmonic + fftDisp;
          const x = ox + Math.cos(theta) * rad;
          const y = oy + Math.sin(theta) * rad;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();

        const grad = ctx.createRadialGradient(ox, oy, lr * 0.08, ox, oy, lr * 1.25);
        grad.addColorStop(0, colorInner);
        grad.addColorStop(0.55, colorMid);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fill();
      };

      const energyAlpha =
        (orbState === 'muted' ? 0.35 : Math.min(1, 0.72 + smoothLevel * 0.45)) *
        Math.min(1.25, glowMul);
      // Outer plasma lobes
      drawPlasmaLobe(
        0,
        coreRadius * (0.12 + smoothMid * 0.12),
        0.96,
        1.7,
        rgba(baseColor, 0.62 * energyAlpha),
        rgba(midColor, 0.38 * energyAlpha)
      );
      drawPlasmaLobe(
        1,
        coreRadius * (0.14 + smoothBass * 0.14),
        0.88,
        2.1,
        rgba(mixRgb(baseColor, brightColor, 0.45), 0.55 * energyAlpha),
        rgba(midColor, 0.34 * energyAlpha)
      );
      drawPlasmaLobe(
        2,
        coreRadius * (0.11 + smoothTreble * 0.12),
        0.84,
        2.6,
        rgba(brightColor, 0.42 * energyAlpha),
        rgba(baseColor, 0.26 * energyAlpha)
      );

      // 4. Sweeping internal energy filaments / ribbons
      const filamentCount = orbState === 'thinking' ? 7 : 5;
      for (let f = 0; f < filamentCount; f++) {
        ctx.beginPath();
        const fOffset = (f / filamentCount) * Math.PI * 2;
        const points = 42;
        for (let p = 0; p <= points; p++) {
          const u = p / points;
          const a = fOffset + u * Math.PI * 1.45 + time * (f % 2 === 0 ? 1.15 : -0.95);
          const radialWave =
            coreRadius *
            (0.28 +
              0.52 * Math.sin(u * Math.PI) +
              Math.sin(u * 8 + time * 2.4 + f) * (0.08 + smoothMid * 0.14));
          const x = cx + Math.cos(a) * radialWave;
          const y = cy + Math.sin(a * 1.08 + f * 0.5) * radialWave * 0.88;
          if (p === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle =
          orbState === 'muted'
            ? rgba(mutedColor, 0.18)
            : f % 2 === 0
              ? rgba(brightColor, (0.26 + smoothLevel * 0.44) * Math.min(1.25, glowMul))
              : rgba(baseColor, (0.32 + smoothLevel * 0.4) * Math.min(1.25, glowMul));
        ctx.lineWidth = 1.2 + smoothMid * 2.4;
        ctx.stroke();
      }

      // 5. Incandescent core hotspots
      if (orbState !== 'muted') {
        const hotCount = 2;
        for (let h = 0; h < hotCount; h++) {
          const ha = time * (0.8 + h * 0.55) + h * Math.PI;
          const hx = cx + Math.cos(ha) * coreRadius * (0.24 + smoothMid * 0.14);
          const hy = cy + Math.sin(ha * 1.2) * coreRadius * (0.22 + smoothBass * 0.12);
          const hr = coreRadius * (0.32 + smoothLevel * 0.24);
          const hotGrad = ctx.createRadialGradient(hx, hy, 1, hx, hy, hr);
          hotGrad.addColorStop(0, rgba(hotColor, Math.min(0.95, (0.42 + smoothLevel * 0.58) * glowMul)));
          hotGrad.addColorStop(0.32, rgba(brightColor, Math.min(0.85, (0.36 + smoothLevel * 0.45) * glowMul)));
          hotGrad.addColorStop(0.7, rgba(baseColor, (0.2 + smoothLevel * 0.24) * Math.min(1.2, glowMul)));
          hotGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = hotGrad;
          ctx.beginPath();
          ctx.arc(hx, hy, hr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 6. Luminous particle plasma corona
      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        const rotAngle = pt.angle + time * pt.speed * 0.55;
        const binKick =
          raw.bins && raw.bins.length > 0 && orbState !== 'muted'
            ? (raw.bins[i % Math.min(48, raw.bins.length)] / 255) * coreRadius * 0.26
            : 0;
        const layerSpread = pt.layer === 0 ? 0.65 : pt.layer === 1 ? 0.96 : 1.18;
        const rDist =
          coreRadius *
            (pt.radiusOffset * 0.55 + layerSpread * 0.48 + Math.sin(time * 1.4 + pt.phase) * 0.08) +
          binKick +
          smoothBass * (pt.layer === 2 ? 18 : 8);

        const sinPhi = Math.sin(pt.phi);
        const px = cx + Math.cos(rotAngle) * sinPhi * rDist;
        const py = cy + Math.sin(rotAngle) * rDist * (0.86 + 0.14 * Math.cos(pt.phi + time * 0.3));

        const pAlpha =
          orbState === 'muted'
            ? 0.12
            : Math.min(
                0.95,
                (0.24 + pt.heat * 0.42 + smoothTreble * 0.42 + smoothLevel * 0.28) *
                  (pt.layer === 2 ? 0.68 : 1) *
                  Math.min(1.25, glowMul)
              );

        const pSize = pt.size * (0.85 + smoothLevel * 0.65) * (size === 'compact' ? 0.72 : 1);

        if (orbState === 'muted') {
          ctx.fillStyle = rgba(mutedColor, pAlpha);
        } else if (pt.heat > 0.84) {
          ctx.fillStyle = rgba(hotColor, pAlpha);
        } else if (pt.heat > 0.55) {
          ctx.fillStyle = rgba(brightColor, pAlpha);
        } else {
          ctx.fillStyle = rgba(baseColor, pAlpha);
        }

        ctx.beginPath();
        ctx.arc(px, py, pSize, 0, Math.PI * 2);
        ctx.fill();
      }

      // 7. Crisp fiery outer sphere rim highlight
      const rimGrad = ctx.createRadialGradient(
        cx,
        cy,
        coreRadius * 0.72,
        cx,
        cy,
        coreRadius * 1.12
      );
      rimGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      rimGrad.addColorStop(
        0.72,
        orbState === 'muted'
          ? rgba(mutedColor, 0.25)
          : rgba(baseColor, Math.min(0.85, (0.32 + smoothLevel * 0.38) * glowMul))
      );
      rimGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rimGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 1.14, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [audioFrameRef, lowRamMode, size]);

  const cssSize = SIZE_MAP[size];

  return (
    <div
      className="relative flex items-center justify-center select-none pointer-events-none"
      style={{ width: cssSize, height: cssSize }}
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block"
        style={{ width: cssSize, height: cssSize }}
      />
    </div>
  );
}
