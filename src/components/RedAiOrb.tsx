import { useEffect, useRef, type MutableRefObject } from 'react';
import type { AudioFrame, OrbState } from '../types';

interface RedAiOrbProps {
  state: OrbState;
  audioFrameRef: MutableRefObject<AudioFrame>;
  size?: 'stage' | 'floating' | 'compact';
  lowRamMode?: boolean;
}

interface Particle {
  angle: number;
  phi: number;
  radiusOffset: number;
  speed: number;
  size: number;
  heat: number; // 0 = crimson, 0.5 = bright red/orange, 1 = incandescent gold-white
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
}: RedAiOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbState>(state);
  stateRef.current = state;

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

    // Seed glowing plasma particles inspired by the molten crimson energy core reference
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

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const orbState = stateRef.current;
      const raw = audioFrameRef.current;

      // Faster attack, smooth organic decay
      const attack = raw.level > smoothLevel ? 0.38 : 0.14;
      smoothLevel += (raw.level - smoothLevel) * attack;
      smoothBass += (raw.bass - smoothBass) * (raw.bass > smoothBass ? 0.36 : 0.14);
      smoothMid += (raw.mid - smoothMid) * (raw.mid > smoothMid ? 0.34 : 0.15);
      smoothTreble += (raw.treble - smoothTreble) * (raw.treble > smoothTreble ? 0.38 : 0.18);

      const targetSpeed =
        orbState === 'speaking'
          ? 2.1 + smoothLevel * 2.6
          : orbState === 'listening'
            ? 1.25 + smoothLevel * 2.1
            : orbState === 'thinking'
              ? 2.6
              : orbState === 'muted'
                ? 0.25
                : 0.65;
      time += dt * targetSpeed;

      const targetBrightness =
        orbState === 'muted'
          ? 0.28
          : orbState === 'speaking'
            ? 0.92 + smoothLevel * 0.48
            : orbState === 'listening'
              ? 0.76 + smoothLevel * 0.52
              : orbState === 'thinking'
                ? 0.85
                : 0.62;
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

      // 1. Deep void atmospheric crimson glow (background aura)
      const auraRadius = coreRadius * (1.92 + smoothLevel * 0.35);
      const aura = ctx.createRadialGradient(cx, cy, coreRadius * 0.2, cx, cy, auraRadius);
      if (orbState === 'muted') {
        aura.addColorStop(0, `rgba(120, 18, 22, ${0.28 * smoothBrightness})`);
        aura.addColorStop(0.5, `rgba(65, 8, 12, 0.12)`);
        aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      } else {
        aura.addColorStop(0, `rgba(255, 58, 28, ${0.42 * smoothBrightness})`);
        aura.addColorStop(0.32, `rgba(220, 22, 22, ${0.32 * smoothBrightness})`);
        aura.addColorStop(0.65, `rgba(110, 8, 14, ${0.14 * smoothBrightness})`);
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
                : 0.1);
        ctx.strokeStyle =
          orbState === 'muted'
            ? `rgba(127, 29, 29, 0.15)`
            : `rgba(239, 68, 68, ${Math.min(0.65, alpha)})`;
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

      // 3. Organic molten plasma energy shell (additive blend matching reference image)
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

      const energyAlpha = orbState === 'muted' ? 0.35 : Math.min(1, 0.72 + smoothLevel * 0.45);
      // Outer crimson plasma lobes
      drawPlasmaLobe(
        0,
        coreRadius * (0.12 + smoothMid * 0.12),
        0.96,
        1.7,
        `rgba(255, 38, 22, ${0.62 * energyAlpha})`,
        `rgba(185, 16, 28, ${0.38 * energyAlpha})`
      );
      drawPlasmaLobe(
        1,
        coreRadius * (0.14 + smoothBass * 0.14),
        0.88,
        2.1,
        `rgba(255, 82, 20, ${0.55 * energyAlpha})`,
        `rgba(195, 22, 18, ${0.34 * energyAlpha})`
      );
      drawPlasmaLobe(
        2,
        coreRadius * (0.11 + smoothTreble * 0.12),
        0.84,
        2.6,
        `rgba(255, 128, 30, ${0.42 * energyAlpha})`,
        `rgba(210, 26, 26, ${0.26 * energyAlpha})`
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
            ? `rgba(127, 29, 29, 0.18)`
            : f % 2 === 0
              ? `rgba(255, 150, 48, ${0.26 + smoothLevel * 0.44})`
              : `rgba(255, 52, 42, ${0.32 + smoothLevel * 0.4})`;
        ctx.lineWidth = 1.2 + smoothMid * 2.4;
        ctx.stroke();
      }

      // 5. Incandescent molten hotspots (gold-white core flares like the reference)
      if (orbState !== 'muted') {
        const hotCount = 2;
        for (let h = 0; h < hotCount; h++) {
          const ha = time * (0.8 + h * 0.55) + h * Math.PI;
          const hx = cx + Math.cos(ha) * coreRadius * (0.24 + smoothMid * 0.14);
          const hy = cy + Math.sin(ha * 1.2) * coreRadius * (0.22 + smoothBass * 0.12);
          const hr = coreRadius * (0.32 + smoothLevel * 0.24);
          const hotGrad = ctx.createRadialGradient(hx, hy, 1, hx, hy, hr);
          hotGrad.addColorStop(0, `rgba(255, 250, 210, ${Math.min(0.95, 0.42 + smoothLevel * 0.58)})`);
          hotGrad.addColorStop(0.32, `rgba(255, 172, 46, ${Math.min(0.85, 0.36 + smoothLevel * 0.45)})`);
          hotGrad.addColorStop(0.7, `rgba(239, 44, 24, ${0.2 + smoothLevel * 0.24})`);
          hotGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = hotGrad;
          ctx.beginPath();
          ctx.arc(hx, hy, hr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 6. Luminous particle plasma corona (gives the incandescent ember texture from the reference)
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
                  (pt.layer === 2 ? 0.68 : 1)
              );

        const pSize = pt.size * (0.85 + smoothLevel * 0.65) * (size === 'compact' ? 0.72 : 1);

        if (orbState === 'muted') {
          ctx.fillStyle = `rgba(153, 27, 27, ${pAlpha})`;
        } else if (pt.heat > 0.84) {
          ctx.fillStyle = `rgba(255, 244, 184, ${pAlpha})`;
        } else if (pt.heat > 0.55) {
          ctx.fillStyle = `rgba(255, 132, 34, ${pAlpha})`;
        } else {
          ctx.fillStyle = `rgba(244, 34, 34, ${pAlpha})`;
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
          ? 'rgba(127, 29, 29, 0.25)'
          : `rgba(239, 68, 68, ${0.32 + smoothLevel * 0.38})`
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
