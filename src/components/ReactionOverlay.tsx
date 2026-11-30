import React, { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';
import { ActiveReaction, REACTIONS } from '../game/types';
import { networkManager } from '../game/network';

interface ReactionOverlayProps {
  activeReaction: ActiveReaction | null;
  localPttActive: boolean;
  remotePttActive: boolean;
  opponentName: string;
}

export const ReactionOverlay: React.FC<ReactionOverlayProps> = ({
  activeReaction,
  localPttActive,
  remotePttActive,
  opponentName,
}) => {
  const [bars, setBars] = useState<number[]>([0.2, 0.35, 0.5, 0.3, 0.45, 0.25, 0.2]);
  const radioLive = localPttActive || remotePttActive;

  useEffect(() => {
    if (!radioLive) return;
    let raf = 0;
    const tick = () => {
      const source = localPttActive ? 'local' : 'remote';
      const sampled = networkManager.sampleVoiceLevels(source, 7);
      // Add tiny organic floor motion if analyser reports flat silence
      const animated = sampled.map((v, idx) =>
        v <= 0.16 ? 0.18 + Math.abs(Math.sin(performance.now() * 0.012 + idx)) * 0.28 : v
      );
      setBars(animated);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [radioLive, localPttActive]);

  const def = activeReaction
    ? REACTIONS.find((r) => r.id === activeReaction.reactionId)
    : null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-12 sm:top-14 z-40 flex flex-col items-center gap-2 px-3"
      aria-live="polite"
    >
      {/* Live Push-to-Talk Radio Transmission Indicator */}
      {radioLive && (
        <div className="animate-reaction-pop flex items-center gap-3 rounded-xl border border-amber-400/50 bg-[#081524]/92 px-4 py-2 shadow-[0_8px_32px_rgba(245,158,11,0.28)] backdrop-blur-md">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400">
            <Radio className="h-4 w-4 animate-pulse" />
          </div>
          <div className="flex flex-col">
            <span className="text-[11px] font-semibold tracking-wide text-amber-300">
              {localPttActive ? 'ВЫ В ЭФИРЕ' : `${opponentName} В ЭФИРЕ`}
            </span>
            <div className="mt-1 flex h-4 items-end gap-1">
              {bars.map((val, i) => (
                <span
                  key={i}
                  className="w-1 rounded-full bg-amber-400 transition-transform duration-75"
                  style={{
                    height: '14px',
                    transform: `scaleY(${Math.max(0.18, val).toFixed(2)})`,
                    transformOrigin: 'bottom',
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Quick Emotion Overlay */}
      {activeReaction && def && (
        <div
          key={activeReaction.uid}
          className="animate-reaction-pop relative flex items-center gap-3.5 overflow-hidden rounded-2xl border px-5 py-2.5 backdrop-blur-md"
          style={{
            backgroundColor: 'rgba(7, 19, 34, 0.92)',
            borderColor: def.accent,
            boxShadow: `0 12px 36px ${def.glow}, inset 0 1px 0 rgba(255,255,255,0.12)`,
          }}
        >
          {/* Ambient radial accent glow */}
          <div
            className="pointer-events-none absolute -left-6 -top-6 h-20 w-20 rounded-full blur-xl opacity-45"
            style={{ backgroundColor: def.accent }}
          />
          <div
            className="pointer-events-none absolute -right-6 -bottom-6 h-20 w-20 rounded-full blur-xl opacity-35"
            style={{ backgroundColor: def.accent }}
          />

          <span className="animate-reaction-icon relative text-3xl sm:text-4xl leading-none select-none">
            {def.emoji}
          </span>

          <div className="relative flex flex-col">
            <span className="text-[11px] font-medium text-slate-400 leading-tight">
              {activeReaction.isMe ? 'Вы' : activeReaction.senderName}
            </span>
            <span
              className="font-display text-lg sm:text-xl font-bold tracking-wide leading-tight"
              style={{ color: '#f8fafc' }}
            >
              {def.label}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
