import { memo, useMemo, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { FloatingReactionBurst } from '../adapters/types';
import type { ReactionEffectStyle } from '../audio/memeSoundboard';
import type { PublicPlayerView } from '../server/types';

type ParticleStyle = CSSProperties & Record<`--rx-${string}`, string | number>;

interface ParticleSpec {
  key: string;
  isMain: boolean;
  effect: ReactionEffectStyle;
  style: ParticleStyle;
}

interface ReactionFloatingOverlayProps {
  bursts: readonly FloatingReactionBurst[];
  players: readonly PublicPlayerView[];
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function range(rand: () => number, min: number, max: number): number {
  return min + (max - min) * rand();
}

function px(value: number): string {
  return `${Math.round(value)}px`;
}

function pct(value: number): string {
  return `${value.toFixed(1)}%`;
}

function deg(value: number): string {
  return `${Math.round(value)}deg`;
}

function ms(value: number): string {
  return `${Math.round(value)}ms`;
}

function buildParticlesForBurst(burst: FloatingReactionBurst): ParticleSpec[] {
  const rand = mulberry32(burst.seed || 1);
  const { effect, id } = burst;
  const particles: ParticleSpec[] = [];

  switch (effect) {
    case 'float-sway': {
      const baseX = range(rand, 16, 84);
      const count = 3;
      for (let i = 0; i < count; i += 1) {
        const isMain = i === 0;
        const x = isMain ? baseX : Math.min(90, Math.max(10, baseX + range(rand, -10, 10)));
        const sway = (rand() > 0.5 ? 1 : -1) * range(rand, 16, 34);
        const size = isMain ? range(rand, 33, 38) : range(rand, 20, 26);
        particles.push({
          key: `${id}-p${i}`,
          isMain,
          effect,
          style: {
            '--rx-x': pct(x),
            '--rx-y': pct(isMain ? range(rand, 86, 92) : range(rand, 88, 95)),
            '--rx-dx': px(sway),
            '--rx-dy': `${Math.round(range(rand, -82, -68))}vh`,
            '--rx-sway': px(-sway * 0.7),
            '--rx-rot': deg(range(rand, -18, 18)),
            '--rx-scale': isMain ? 1 : Number(range(rand, 0.85, 1.05).toFixed(2)),
            '--rx-size': px(size),
            '--rx-dur': ms(isMain ? range(rand, 2900, 3300) : range(rand, 2500, 3100)),
            '--rx-delay': ms(isMain ? 0 : range(rand, 90, 240)),
          },
        });
      }
      break;
    }

    case 'fountain-burst': {
      const originX = range(rand, 28, 72);
      const originY = range(rand, 84, 90);
      const spreadAngles = [0, -1, 1, rand() > 0.5 ? -0.45 : 0.45];
      for (let i = 0; i < 4; i += 1) {
        const isMain = i === 0;
        const dir = spreadAngles[i];
        const dx = isMain ? range(rand, -18, 18) : dir * range(rand, 72, 138);
        const peakY = isMain ? range(rand, -64, -52) : range(rand, -56, -38);
        const size = isMain ? range(rand, 34, 38) : range(rand, 20, 25);
        particles.push({
          key: `${id}-p${i}`,
          isMain,
          effect,
          style: {
            '--rx-x': pct(originX),
            '--rx-y': pct(originY),
            '--rx-dx': px(dx),
            '--rx-dy': `${Math.round(peakY)}vh`,
            '--rx-rot': deg(dir * range(rand, 16, 42)),
            '--rx-scale': isMain ? 1.04 : Number(range(rand, 0.82, 1).toFixed(2)),
            '--rx-size': px(size),
            '--rx-dur': ms(isMain ? range(rand, 2700, 3100) : range(rand, 2200, 2700)),
            '--rx-delay': ms(isMain ? 0 : range(rand, 70, 210)),
          },
        });
      }
      break;
    }

    case 'rain-drop': {
      const anchorX = range(rand, 18, 82);
      for (let i = 0; i < 4; i += 1) {
        const isMain = i === 0;
        const x = isMain
          ? anchorX
          : Math.min(92, Math.max(8, range(rand, 10, 90)));
        const driftX = range(rand, -28, 28);
        const size = isMain ? range(rand, 33, 37) : range(rand, 20, 26);
        particles.push({
          key: `${id}-p${i}`,
          isMain,
          effect,
          style: {
            '--rx-x': pct(x),
            '--rx-y': pct(range(rand, -10, -4)),
            '--rx-dx': px(driftX),
            '--rx-dy': `${Math.round(range(rand, 106, 118))}vh`,
            '--rx-rot': deg(range(rand, -40, 40)),
            '--rx-scale': isMain ? 1 : Number(range(rand, 0.85, 1.05).toFixed(2)),
            '--rx-size': px(size),
            '--rx-dur': ms(isMain ? range(rand, 2900, 3350) : range(rand, 2400, 3100)),
            '--rx-delay': ms(isMain ? 0 : range(rand, 80, 260)),
          },
        });
      }
      break;
    }

    case 'diagonal-zip': {
      const fromLeft = rand() > 0.5;
      const startX = fromLeft ? range(rand, 6, 18) : range(rand, 82, 94);
      const startY = range(rand, 76, 88);
      const dxVw = fromLeft ? range(rand, 70, 86) : -range(rand, 70, 86);
      const dyVh = -range(rand, 64, 78);
      const tilt = fromLeft ? range(rand, -22, -8) : range(rand, 8, 22);
      for (let i = 0; i < 2; i += 1) {
        const isMain = i === 0;
        const size = isMain ? range(rand, 34, 38) : range(rand, 22, 26);
        particles.push({
          key: `${id}-p${i}`,
          isMain,
          effect,
          style: {
            '--rx-x': pct(startX),
            '--rx-y': pct(startY),
            '--rx-dx': `${Math.round(dxVw)}vw`,
            '--rx-dy': `${Math.round(dyVh)}vh`,
            '--rx-rot': deg(tilt),
            '--rx-scale': isMain ? 1.06 : 0.9,
            '--rx-size': px(size),
            '--rx-dur': ms(isMain ? range(rand, 2200, 2650) : range(rand, 2100, 2500)),
            '--rx-delay': ms(isMain ? 0 : range(rand, 120, 210)),
          },
        });
      }
      break;
    }

    case 'pop-bounce': {
      const centerX = range(rand, 18, 82);
      const centerY = range(rand, 22, 62);
      const subAngles = [
        range(rand, 0.2, 1.1),
        range(rand, 2.0, 3.0),
        range(rand, 4.0, 5.4),
      ];
      for (let i = 0; i < 4; i += 1) {
        const isMain = i === 0;
        if (isMain) {
          particles.push({
            key: `${id}-p0`,
            isMain: true,
            effect,
            style: {
              '--rx-x': pct(centerX),
              '--rx-y': pct(centerY),
              '--rx-dx': px(range(rand, -6, 6)),
              '--rx-dy': px(range(rand, -38, -22)),
              '--rx-rot': deg(range(rand, -10, 10)),
              '--rx-scale': 1.05,
              '--rx-size': px(range(rand, 34, 38)),
              '--rx-dur': ms(range(rand, 2600, 3000)),
              '--rx-delay': '0ms',
            },
          });
        } else {
          const angle = subAngles[i - 1];
          const dist = range(rand, 48, 84);
          particles.push({
            key: `${id}-p${i}`,
            isMain: false,
            effect,
            style: {
              '--rx-x': pct(centerX),
              '--rx-y': pct(centerY),
              '--rx-dx': px(Math.cos(angle) * dist),
              '--rx-dy': px(Math.sin(angle) * dist - 18),
              '--rx-rot': deg(range(rand, -60, 60)),
              '--rx-scale': Number(range(rand, 0.85, 1.05).toFixed(2)),
              '--rx-size': px(range(rand, 20, 24)),
              '--rx-dur': ms(range(rand, 1800, 2300)),
              '--rx-delay': ms(range(rand, 80, 160)),
            },
          });
        }
      }
      break;
    }

    case 'orbit-spin': {
      const baseX = range(rand, 20, 80);
      const baseY = range(rand, 72, 84);
      const spinDir = rand() > 0.5 ? 1 : -1;
      for (let i = 0; i < 2; i += 1) {
        const isMain = i === 0;
        const radius = isMain ? range(rand, 26, 40) : range(rand, 36, 54);
        const size = isMain ? range(rand, 33, 38) : range(rand, 21, 26);
        particles.push({
          key: `${id}-p${i}`,
          isMain,
          effect,
          style: {
            '--rx-x': pct(isMain ? baseX : Math.min(88, Math.max(12, baseX + spinDir * 8))),
            '--rx-y': pct(isMain ? baseY : baseY + 6),
            '--rx-dx': px(spinDir * radius),
            '--rx-dy': `${Math.round(range(rand, -64, -50))}vh`,
            '--rx-rot': deg(spinDir * 360),
            '--rx-scale': isMain ? 1 : 0.9,
            '--rx-size': px(size),
            '--rx-dur': ms(isMain ? range(rand, 2800, 3200) : range(rand, 2600, 3000)),
            '--rx-delay': ms(isMain ? 0 : range(rand, 120, 220)),
          },
        });
      }
      break;
    }
  }

  return particles;
}

const BurstItem = memo(function BurstItem({
  burst,
}: {
  burst: FloatingReactionBurst;
}) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const particles = useMemo(() => buildParticlesForBurst(burst), [burst]);
  const customImageUrl =
    burst.event.kind === 'CUSTOM_EMOJI' && burst.event.imageUrl
      ? burst.event.imageUrl
      : null;
  const glyph = burst.event.emoji ?? (burst.event.kind === 'MEME' ? '♪' : '•');

  if (customImageUrl && brokenUrl === customImageUrl) {
    return null;
  }

  return (
    <>
      {particles.map((particle) => (
        <div
          key={particle.key}
          className={`rx-particle rx-effect-${particle.effect} ${
            particle.isMain ? 'is-main' : 'is-sub'
          }`}
          style={particle.style}
        >
          {customImageUrl ? (
            <img
              className="rx-particle-img"
              src={customImageUrl}
              alt=""
              draggable={false}
              decoding="async"
              onError={() => setBrokenUrl(customImageUrl)}
            />
          ) : (
            <span className="rx-particle-glyph">{glyph}</span>
          )}
        </div>
      ))}
    </>
  );
});

export default function ReactionFloatingOverlay({
  bursts,
}: ReactionFloatingOverlayProps) {
  if (bursts.length === 0 || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div className="reaction-floating-overlay" aria-hidden="true">
      {bursts.map((burst) => (
        <BurstItem key={burst.id} burst={burst} />
      ))}
    </div>,
    document.body,
  );
}
