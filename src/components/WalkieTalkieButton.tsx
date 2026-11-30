import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Radio } from 'lucide-react';
import { GameMode } from '../game/types';
import { MicStatus, networkManager } from '../game/network';
import { soundEngine } from '../game/sound';

interface WalkieTalkieButtonProps {
  gameMode: GameMode;
  micStatus: MicStatus;
  localPttActive: boolean;
  remotePttActive: boolean;
  onLocalPttChange: (active: boolean) => void;
  onRequestMic: () => Promise<boolean>;
  compact?: boolean;
}

export const WalkieTalkieButton: React.FC<WalkieTalkieButtonProps> = ({
  gameMode,
  micStatus,
  localPttActive,
  remotePttActive,
  onLocalPttChange,
  onRequestMic,
  compact = false,
}) => {
  const [hint, setHint] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>([0.2, 0.35, 0.5, 0.35, 0.2]);
  const hintTimerRef = useRef<number | null>(null);
  const holdingRef = useRef(false);

  const showHint = (msg: string) => {
    setHint(msg);
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
    }
    hintTimerRef.current = window.setTimeout(() => {
      setHint(null);
    }, 3200);
  };

  useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
      }
      if (holdingRef.current) {
        holdingRef.current = false;
        networkManager.setPushToTalkActive(false);
        onLocalPttChange(false);
      }
    };
  }, [onLocalPttChange]);

  // Mini equalizer animation while transmitting or receiving
  useEffect(() => {
    if (!localPttActive && !remotePttActive) return;
    let raf = 0;
    const tick = () => {
      const src = localPttActive ? 'local' : 'remote';
      const data = networkManager.sampleVoiceLevels(src, 5);
      setLevels(
        data.map((v, i) =>
          v <= 0.16 ? 0.2 + Math.abs(Math.sin(performance.now() * 0.015 + i)) * 0.45 : v
        )
      );
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [localPttActive, remotePttActive]);

  const stopTalking = () => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    networkManager.setPushToTalkActive(false);
    onLocalPttChange(false);
    soundEngine.playPttClose();
  };

  const handlePointerDown = async (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    soundEngine.unlock();

    if (gameMode === 'ai') {
      soundEngine.playPttOpen();
      showHint('Рация работает в онлайн-матче 1 на 1');
      return;
    }

    if (micStatus === 'unsupported') {
      showHint('Микрофон не поддерживается в этом браузере или окне');
      return;
    }

    if (micStatus === 'denied') {
      showHint('Разрешите микрофон в настройках браузера для рации');
      return;
    }

    if (micStatus === 'idle') {
      const ok = await onRequestMic();
      if (!ok) {
        showHint('Доступ к микрофону не получен — рация отключена');
      } else {
        showHint('Рация подключена! Удерживайте кнопку, чтобы говорить');
      }
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }

    holdingRef.current = true;
    soundEngine.playPttOpen();
    networkManager.setPushToTalkActive(true);
    onLocalPttChange(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    stopTalking();
  };

  const isDisabledState = micStatus === 'denied' || micStatus === 'unsupported';

  return (
    <div className="relative flex flex-col items-stretch">
      {hint && (
        <div className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-56 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900/95 px-3 py-2 text-center text-xs font-medium text-slate-200 shadow-xl">
          {hint}
        </div>
      )}

      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onContextMenu={(e) => e.preventDefault()}
        style={{ touchAction: 'none' }}
        className={`group relative flex select-none items-center justify-center gap-2 rounded-xl border font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
          compact ? 'h-12 px-3.5 text-xs' : 'h-13 w-full px-4 text-sm'
        } ${
          localPttActive
            ? 'scale-[0.98] border-amber-400 bg-amber-500 text-slate-950 shadow-[0_0_24px_rgba(245,158,11,0.55)]'
            : remotePttActive
              ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200 shadow-[0_0_18px_rgba(16,185,129,0.28)]'
              : isDisabledState
                ? 'border-slate-700/80 bg-slate-900/80 text-slate-400 hover:border-slate-600'
                : 'border-amber-500/45 bg-gradient-to-b from-slate-800 to-slate-900 text-amber-300 hover:border-amber-400/80 hover:bg-slate-800 active:scale-[0.98]'
        }`}
        aria-label="Рация — удерживайте, чтобы говорить"
      >
        {isDisabledState ? (
          <MicOff className="h-4 w-4 shrink-0" />
        ) : localPttActive || remotePttActive ? (
          <Radio className="h-4 w-4 shrink-0 animate-pulse" />
        ) : (
          <Mic className="h-4 w-4 shrink-0" />
        )}

        <span className="font-display tracking-wider whitespace-nowrap">
          {localPttActive
            ? 'ГОВОРИТЕ...'
            : remotePttActive
              ? 'ПРИЁМ'
              : micStatus === 'idle' && gameMode === 'online'
                ? 'ВКЛ. РАЦИЮ'
                : 'РАЦИЯ'}
        </span>

        {(localPttActive || remotePttActive) && (
          <span className="flex h-4 items-end gap-0.5 ml-1">
            {levels.map((lvl, idx) => (
              <span
                key={idx}
                className={`w-0.5 rounded-full ${
                  localPttActive ? 'bg-slate-950' : 'bg-emerald-300'
                }`}
                style={{
                  height: '13px',
                  transform: `scaleY(${Math.max(0.2, lvl).toFixed(2)})`,
                  transformOrigin: 'bottom',
                }}
              />
            ))}
          </span>
        )}
      </button>
    </div>
  );
};
