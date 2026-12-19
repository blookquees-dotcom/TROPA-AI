import { useEffect, useState } from 'react';
import type { AvatarSettings, AvatarState } from '../types';
import { getAvatarImageUrl } from '../lib/settings';

interface HumanAvatarViewProps {
  settings: AvatarSettings;
  state: AvatarState;
  lipSyncLevel: number;
  size?: 'compact' | 'stage' | 'floating';
}

const STATE_LABEL: Record<AvatarState, string> = {
  idle: 'Pronto',
  listening: 'Ouvindo',
  thinking: 'Pensando',
  speaking: 'Falando',
};

const FACE_ANCHORS: Record<
  AvatarSettings['presetId'],
  { leftEye: [number, number]; rightEye: [number, number]; mouth: [number, number]; mouthW: number }
> = {
  exec_male: { leftEye: [41.5, 42.5], rightEye: [58.5, 42.5], mouth: [50, 58.2], mouthW: 11.5 },
  exec_female: { leftEye: [41.5, 39.5], rightEye: [58.5, 39.5], mouth: [50, 56.2], mouthW: 11.5 },
  futuristic: { leftEye: [41.8, 41.2], rightEye: [58.2, 41.2], mouth: [50, 57.5], mouthW: 11.0 },
};

export function HumanAvatarView({
  settings,
  state,
  lipSyncLevel,
  size = 'stage',
}: HumanAvatarViewProps) {
  const [blinking, setBlinking] = useState(false);
  const [gazeX, setGazeX] = useState(0);
  const [gazeY, setGazeY] = useState(0);

  useEffect(() => {
    if (!settings.enableBlinking) {
      setBlinking(false);
      return;
    }
    let timeoutId: number;
    const scheduleBlink = () => {
      timeoutId = window.setTimeout(() => {
        setBlinking(true);
        window.setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 135);
      }, 2400 + Math.random() * 3200);
    };
    scheduleBlink();
    return () => window.clearTimeout(timeoutId);
  }, [settings.enableBlinking]);

  useEffect(() => {
    if (state === 'thinking') {
      let step = 0;
      const id = window.setInterval(() => {
        step = (step + 1) % 3;
        setGazeX(step === 0 ? 1.4 : step === 1 ? -1.4 : 0);
        setGazeY(step === 2 ? -0.8 : 0);
      }, 850);
      return () => window.clearInterval(id);
    }
    if (state === 'idle') {
      const id = window.setInterval(() => {
        setGazeX((Math.random() - 0.5) * 0.9);
        setGazeY((Math.random() - 0.5) * 0.5);
      }, 3200);
      return () => window.clearInterval(id);
    }
    setGazeX(0);
    setGazeY(0);
  }, [state]);

  const imageUrl = getAvatarImageUrl(settings.presetId);
  const anchor = FACE_ANCHORS[settings.presetId];
  const mouthOpen =
    settings.enableLipSync && state === 'speaking'
      ? Math.max(1.4, Math.min(8.8, 1.5 + lipSyncLevel * 9.5))
      : 0;

  const sizeClass =
    size === 'compact'
      ? 'w-32 h-32'
      : size === 'floating'
        ? 'w-44 h-44'
        : 'w-64 h-64 sm:w-72 sm:h-72';

  const ringClass =
    state === 'speaking'
      ? 'border-red-500 shadow-[0_0_48px_rgba(220,38,38,0.38)]'
      : state === 'listening'
        ? 'border-red-400/90 shadow-[0_0_36px_rgba(239,68,68,0.28)]'
        : state === 'thinking'
          ? 'border-red-800 shadow-[0_0_32px_rgba(127,29,29,0.42)]'
          : 'border-zinc-800 shadow-[0_0_24px_rgba(0,0,0,0.6)]';

  const bars = [0.35, 0.72, 1, 0.62, 0.9, 0.55, 0.85, 0.45, 0.68];

  return (
    <div className="flex flex-col items-center gap-4 select-none">
      <div
        className={`relative rounded-full overflow-hidden border-2 bg-black transition-all duration-200 ${sizeClass} ${ringClass}`}
      >
        <img
          src={imageUrl}
          alt={settings.displayName || 'TROPA'}
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover transition-transform duration-300"
          style={{
            transform: `translate(${gazeX}px, ${gazeY}px) scale(${state === 'speaking' ? 1.02 + lipSyncLevel * 0.025 : 1.01})`,
          }}
        />

        <svg
          viewBox="0 0 100 100"
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
        >
          {blinking && (
            <>
              <ellipse cx={anchor.leftEye[0]} cy={anchor.leftEye[1]} rx={4.8} ry={2.2} fill="#181312" opacity={0.78} />
              <ellipse cx={anchor.rightEye[0]} cy={anchor.rightEye[1]} rx={4.8} ry={2.2} fill="#181312" opacity={0.78} />
            </>
          )}

          {mouthOpen > 0.5 && (
            <g>
              <ellipse
                cx={anchor.mouth[0]}
                cy={anchor.mouth[1]}
                rx={anchor.mouthW * 0.48}
                ry={mouthOpen * 0.42}
                fill="#140909"
                opacity={0.78}
              />
              <ellipse
                cx={anchor.mouth[0]}
                cy={anchor.mouth[1] - mouthOpen * 0.14}
                rx={anchor.mouthW * 0.34}
                ry={Math.max(0.5, mouthOpen * 0.12)}
                fill="#e4d9d5"
                opacity={0.48}
              />
            </g>
          )}
        </svg>

        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/85 to-transparent flex items-end justify-center pb-3">
          <span
            className={`text-xs font-medium tracking-wide ${
              state === 'speaking' || state === 'listening'
                ? 'text-red-300'
                : state === 'thinking'
                  ? 'text-zinc-200'
                  : 'text-zinc-400'
            }`}
          >
            {STATE_LABEL[state]}
          </span>
        </div>
      </div>

      {/* Smooth crimson voice bars */}
      <div className="h-6 flex items-end justify-center gap-1.5" aria-hidden="true">
        {bars.map((w, i) => {
          const h =
            state === 'speaking'
              ? 4 + Math.round(w * lipSyncLevel * 20)
              : state === 'listening'
                ? 7 + ((i % 3) * 4)
                : state === 'thinking'
                  ? 5 + ((i % 2) * 3)
                  : 3;
          return (
            <span
              key={i}
              className={`w-1 rounded-full transition-all duration-100 ${
                state === 'speaking'
                  ? 'bg-red-500'
                  : state === 'listening'
                    ? 'bg-red-400'
                    : state === 'thinking'
                      ? 'bg-red-900'
                      : 'bg-zinc-800'
              }`}
              style={{ height: `${h}px` }}
            />
          );
        })}
      </div>
    </div>
  );
}
