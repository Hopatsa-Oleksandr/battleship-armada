import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Home,
  Shield,
  Volume2,
  VolumeX,
  Waves,
} from 'lucide-react';
import {
  ActiveReaction,
  CellShotState,
  Coord,
  GameMode,
  REACTIONS,
  ReactionId,
  Ship,
  ShotRecord,
  cellKey,
  formatCoord,
} from '../game/types';
import { NavalCanvasRenderer } from '../game/renderer';
import { MicStatus } from '../game/network';
import { soundEngine } from '../game/sound';
import { ReactionOverlay } from './ReactionOverlay';
import { WalkieTalkieButton } from './WalkieTalkieButton';

export interface BattleBoardBridge {
  launchShell: (x: number, y: number, fromTop: boolean, onImpact?: () => void) => void;
  spawnSplash: (x: number, y: number) => void;
  spawnHitExplosion: (x: number, y: number, strong?: boolean) => void;
  spawnSunkChain: (ship: Ship, haloCells: Coord[]) => void;
  clearTransientVfx: () => void;
}

interface BattleScreenProps {
  gameMode: GameMode;
  opponentName: string;
  isMyTurn: boolean;
  displayedBoard: 'attack' | 'defense';
  isFlipping: boolean;
  inputLocked: boolean;
  myShips: Ship[];
  enemySunkShips: Ship[];
  myShotsOnEnemy: Map<string, CellShotState>;
  enemyShotsOnMe: Map<string, CellShotState>;
  myRemainingShips: number;
  enemyRemainingShips: number;
  lastShot: ShotRecord | null;
  activeReaction: ActiveReaction | null;
  reactionCooldownEnd: number;
  micStatus: MicStatus;
  localPttActive: boolean;
  remotePttActive: boolean;
  muted: boolean;
  oceanEnabled: boolean;
  onToggleMute: () => void;
  onToggleOcean: () => void;
  onFireCell: (x: number, y: number) => void;
  onSendReaction: (reactionId: ReactionId) => void;
  onLocalPttChange: (active: boolean) => void;
  onRequestMic: () => Promise<boolean>;
  onExitToLobby: () => void;
  bridgeRef: React.MutableRefObject<BattleBoardBridge | null>;
}

export const BattleScreen: React.FC<BattleScreenProps> = ({
  gameMode,
  opponentName,
  isMyTurn,
  displayedBoard,
  isFlipping,
  inputLocked,
  myShips,
  enemySunkShips,
  myShotsOnEnemy,
  enemyShotsOnMe,
  myRemainingShips,
  enemyRemainingShips,
  lastShot,
  activeReaction,
  reactionCooldownEnd,
  micStatus,
  localPttActive,
  remotePttActive,
  muted,
  oceanEnabled,
  onToggleMute,
  onToggleOcean,
  onFireCell,
  onSendReaction,
  onLocalPttChange,
  onRequestMic,
  onExitToLobby,
  bridgeRef,
}) => {
  const [peeking, setPeeking] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmExit, setConfirmExit] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [volume, setVolume] = useState(() => Math.round(soundEngine.getVolume() * 100));

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<NavalCanvasRenderer | null>(null);
  const hoverCellRef = useRef<Coord | null>(null);

  // Reset peek automatically whenever turn/board flips
  useEffect(() => {
    setPeeking(false);
  }, [displayedBoard]);

  // Cooldown ticker for reaction anti-spam bar
  useEffect(() => {
    if (reactionCooldownEnd <= Date.now()) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= reactionCooldownEnd) {
        window.clearInterval(id);
      }
    }, 80);
    return () => window.clearInterval(id);
  }, [reactionCooldownEnd]);

  const cooldownActive = nowMs < reactionCooldownEnd;

  const effectiveView: 'attack' | 'defense' | 'peek-own' | 'peek-enemy' = useMemo(() => {
    if (!peeking) return displayedBoard;
    return displayedBoard === 'attack' ? 'peek-own' : 'peek-enemy';
  }, [displayedBoard, peeking]);

  const mySunkIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of myShips) {
      if (
        s.cells.every((c) => {
          const st = enemyShotsOnMe.get(cellKey(c.x, c.y));
          return st === 'hit' || st === 'sunk';
        })
      ) {
        ids.add(s.id);
      }
    }
    return ids;
  }, [myShips, enemyShotsOnMe]);

  const enemySunkIds = useMemo(() => new Set(enemySunkShips.map((s) => s.id)), [enemySunkShips]);

  const syncRenderer = useCallback(() => {
    const showingEnemy = effectiveView === 'attack' || effectiveView === 'peek-enemy';
    const lastCell =
      lastShot &&
      ((showingEnemy && lastShot.by === 'me') || (!showingEnemy && lastShot.by === 'opponent'))
        ? { x: lastShot.x, y: lastShot.y }
        : null;

    rendererRef.current?.updateState({
      mode: effectiveView,
      ships: showingEnemy ? enemySunkShips : myShips,
      shots: showingEnemy ? myShotsOnEnemy : enemyShotsOnMe,
      sunkShipIds: showingEnemy ? enemySunkIds : mySunkIds,
      hoverCell: effectiveView === 'attack' && isMyTurn && !inputLocked ? hoverCellRef.current : null,
      lastShotCell: lastCell,
    });
  }, [
    effectiveView,
    enemySunkShips,
    myShips,
    myShotsOnEnemy,
    enemyShotsOnMe,
    enemySunkIds,
    mySunkIds,
    isMyTurn,
    inputLocked,
    lastShot,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new NavalCanvasRenderer(canvas, {
      mode: effectiveView,
      ships: effectiveView === 'attack' ? enemySunkShips : myShips,
      shots: effectiveView === 'attack' ? myShotsOnEnemy : enemyShotsOnMe,
      sunkShipIds: effectiveView === 'attack' ? enemySunkIds : mySunkIds,
    });
    rendererRef.current = renderer;
    renderer.start();

    bridgeRef.current = {
      launchShell: (x, y, fromTop, onImpact) => renderer.launchShell(x, y, fromTop, onImpact),
      spawnSplash: (x, y) => renderer.spawnSplash(x, y),
      spawnHitExplosion: (x, y, strong) => renderer.spawnHitExplosion(x, y, strong),
      spawnSunkChain: (ship, halo) => renderer.spawnSunkChain(ship, halo),
      clearTransientVfx: () => renderer.clearTransientVfx(),
    };

    const ro = new ResizeObserver(() => renderer.resize());
    ro.observe(canvas);

    return () => {
      ro.disconnect();
      renderer.stop();
      rendererRef.current = null;
      bridgeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    syncRenderer();
  }, [syncRenderer]);

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (effectiveView !== 'attack' || !isMyTurn || inputLocked) {
      hoverCellRef.current = null;
      return;
    }
    hoverCellRef.current = rendererRef.current?.clientToCell(e.clientX, e.clientY) ?? null;
    syncRenderer();
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    soundEngine.unlock();
    if (peeking) {
      setPeeking(false);
      soundEngine.playUiTick();
      return;
    }
    if (effectiveView !== 'attack' || !isMyTurn || inputLocked) return;
    const cell = rendererRef.current?.clientToCell(e.clientX, e.clientY);
    if (!cell) return;
    const k = cellKey(cell.x, cell.y);
    if (myShotsOnEnemy.has(k)) return;
    hoverCellRef.current = null;
    onFireCell(cell.x, cell.y);
  };

  const lastShotBanner = useMemo(() => {
    if (!lastShot) {
      return isMyTurn ? 'Выберите цель на радаре' : `Ожидаем залп (${opponentName})`;
    }
    const coord = formatCoord(lastShot.x, lastShot.y);
    const resultLabel =
      lastShot.result === 'SUNK'
        ? `ПОТОПЛЕН${lastShot.sunkShipName ? ` (${lastShot.sunkShipName})` : ''}!`
        : lastShot.result === 'HIT'
          ? 'ПОПАДАНИЕ!'
          : 'МИМО';
    return `${coord} — ${resultLabel}`;
  }, [lastShot, isMyTurn, opponentName]);

  const lastShotColor = !lastShot
    ? 'text-slate-300'
    : lastShot.result === 'SUNK'
      ? 'text-rose-400'
      : lastShot.result === 'HIT'
        ? 'text-amber-300'
        : 'text-sky-300';

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#050d17] text-slate-100">
      {/* Non-blocking top Reaction & PTT Radio Overlay */}
      <ReactionOverlay
        activeReaction={activeReaction}
        localPttActive={localPttActive}
        remotePttActive={remotePttActive}
        opponentName={opponentName}
      />

      {/* Compact Top HUD */}
      <header className="z-20 flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-[#06111e]/95 px-2.5 py-1.5 sm:px-4">
        {/* Turn Status */}
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              peeking
                ? 'bg-amber-500/20 text-amber-300'
                : isMyTurn
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-sky-500/20 text-sky-400'
            }`}
          >
            {peeking ? (
              <Eye className="h-4 w-4" />
            ) : isMyTurn ? (
              <Crosshair className="h-4 w-4" />
            ) : (
              <Shield className="h-4 w-4" />
            )}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`font-display text-sm sm:text-base font-bold tracking-wide leading-none whitespace-nowrap ${
                  peeking
                    ? 'text-amber-300'
                    : isMyTurn
                      ? 'text-emerald-400'
                      : 'text-sky-300'
                }`}
              >
                {peeking
                  ? displayedBoard === 'attack'
                    ? 'ОБЗОР: ВАШ ФЛОТ'
                    : 'ОБЗОР: РАДАР ВРАГА'
                  : isMyTurn
                    ? 'ВАШ ХОД — АТАКА'
                    : `ХОД ВРАГА — ЗАЩИТА`}
              </span>
            </div>
            <div className={`mt-0.5 font-mono-num text-[11px] font-semibold truncate ${lastShotColor}`}>
              {lastShotBanner}
            </div>
          </div>
        </div>

        {/* Fleet Counters + Quick Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Compact ship counters (no pill clutter) */}
          <div className="hidden xs:flex sm:flex items-center gap-2 px-2 text-xs font-mono-num text-slate-300">
            <span title="Ваши уцелевшие корабли">
              Вы: <strong className="text-sky-400">{myRemainingShips}</strong>
            </span>
            <span className="text-slate-600">/</span>
            <span title="Уцелевшие корабли соперника">
              Враг: <strong className="text-emerald-400">{enemyRemainingShips}</strong>
            </span>
          </div>

          {/* Peek Toggle Button («Глаз / Переключить обзор») */}
          <button
            type="button"
            onClick={() => {
              soundEngine.unlock();
              soundEngine.playUiTick();
              setPeeking((p) => !p);
            }}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold transition whitespace-nowrap ${
              peeking
                ? 'border-amber-400 bg-amber-500 text-slate-950'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-400/60'
            }`}
            title="Переключить обзор поля без потери хода"
          >
            {peeking ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{peeking ? 'Вернуться' : 'Обзор'}</span>
          </button>

          {/* Sound, Volume & Ocean Surf Control */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                soundEngine.unlock();
                setAudioMenuOpen((o) => !o);
              }}
              className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                audioMenuOpen
                  ? 'border-sky-400 bg-sky-500/20 text-sky-300'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-600'
              }`}
              aria-label="Настройки звука и громкости"
              title="Звук и громкость"
            >
              {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
            </button>

            {audioMenuOpen && (
              <div className="absolute right-0 top-11 z-50 w-52 rounded-xl border border-slate-700 bg-[#081626]/95 p-3 shadow-2xl backdrop-blur-md">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-200">Громкость</span>
                  <span className="font-mono-num text-xs font-bold text-sky-300">
                    {muted ? '0%' : `${volume}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setVolume(next);
                    soundEngine.setVolume(next / 100);
                    if (next > 0 && muted) onToggleMute();
                    if (next === 0 && !muted) onToggleMute();
                  }}
                  className="mt-2 w-full accent-sky-400 cursor-pointer"
                  aria-label="Громкость звука"
                />
                <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-slate-800 pt-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.unlock();
                      onToggleMute();
                    }}
                    className={`flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border text-[11px] font-bold transition ${
                      muted
                        ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                        : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    {muted ? 'Выкл' : 'Вкл'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.unlock();
                      onToggleOcean();
                    }}
                    className={`flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border text-[11px] font-bold transition ${
                      oceanEnabled
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                        : 'border-slate-700 bg-slate-900 text-slate-400'
                    }`}
                  >
                    <Waves className="h-3.5 w-3.5" />
                    Море
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Exit / Menu */}
          <button
            type="button"
            onClick={() => setConfirmExit(true)}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:border-rose-500/50 hover:text-rose-300"
            aria-label="Выйти в меню"
          >
            <Home className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Responsive Arena: Portrait (Board center, Dock bottom) / Landscape (Board left, Tactical Side Panel right) */}
      <div className="armada-layout flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Giant Primary Canvas Board */}
        <div className="armada-board-stage board-perspective relative flex min-h-0 flex-1 items-center justify-center p-1.5 sm:p-3">
          <div
            className={`board-card relative flex h-full w-full items-center justify-center ${
              isFlipping ? 'board-flip-out' : 'board-flip-in'
            }`}
          >
            <canvas
              ref={canvasRef}
              onPointerMove={handleCanvasPointerMove}
              onPointerLeave={() => {
                hoverCellRef.current = null;
                syncRenderer();
              }}
              onPointerDown={handleCanvasPointerDown}
              style={{ touchAction: 'none' }}
              className={`h-full w-full max-h-[min(100%,680px)] max-w-[min(100%,680px)] aspect-square rounded-xl ${
                peeking
                  ? 'cursor-pointer ring-2 ring-amber-400/70'
                  : effectiveView === 'attack' && isMyTurn && !inputLocked
                    ? 'cursor-crosshair'
                    : 'cursor-default'
              }`}
            />

            {/* Peek indicator banner at bottom of canvas */}
            {peeking && (
              <button
                type="button"
                onClick={() => setPeeking(false)}
                className="absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-lg border border-amber-400/70 bg-[#081524]/92 px-3.5 py-1.5 text-xs font-bold text-amber-300 shadow-lg backdrop-blur-md"
              >
                Нажмите, чтобы вернуться к {displayedBoard === 'attack' ? 'атаке' : 'защите'}
              </button>
            )}
          </div>
        </div>

        {/* Bottom Dock (Portrait) / Right Tactical Panel (Landscape) */}
        <aside className="armada-side-panel flex shrink-0 flex-col justify-between gap-2 border-t border-slate-800/80 bg-[#071322] px-2.5 py-2 sm:p-3.5">
          {/* Fleet Status Summary (visible clearly in landscape side panel & narrow phones) */}
          <div className="flex items-center justify-between text-xs text-slate-400 px-0.5">
            <span className="font-semibold text-slate-300">
              Ваш флот: <strong className="font-mono-num text-sky-400">{myRemainingShips}/10</strong>
            </span>
            <span className="font-semibold text-slate-300">
              {opponentName}:{' '}
              <strong className="font-mono-num text-emerald-400">{enemyRemainingShips}/10</strong>
            </span>
          </div>

          {/* Walkie-Talkie + 9 Quick Emotions */}
          <div className="flex items-center gap-2 landscape:flex-col landscape:items-stretch lg:flex-col lg:items-stretch">
            {/* Walkie-Talkie Push-to-Talk Button */}
            <div className="shrink-0 landscape:w-full lg:w-full">
              <WalkieTalkieButton
                gameMode={gameMode}
                micStatus={micStatus}
                localPttActive={localPttActive}
                remotePttActive={remotePttActive}
                onLocalPttChange={onLocalPttChange}
                onRequestMic={onRequestMic}
                compact
              />
            </div>

            {/* 9 Quick Emotions: Horizontal swipe strip in Portrait, crisp 3x3 grid in Landscape / Desktop */}
            <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto no-scrollbar py-0.5 landscape:grid landscape:grid-cols-3 landscape:overflow-visible lg:grid lg:grid-cols-3 lg:overflow-visible">
              {REACTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={cooldownActive}
                  onClick={() => {
                    soundEngine.unlock();
                    onSendReaction(item.id);
                  }}
                  className={`flex shrink-0 flex-col items-center justify-center rounded-xl border border-slate-800 bg-[#0b1b2e] px-2.5 py-1.5 transition hover:border-slate-600 hover:bg-[#102640] active:scale-95 disabled:opacity-50 min-w-[68px] landscape:min-w-0 lg:min-w-0`}
                >
                  <span className="text-lg leading-none select-none">{item.emoji}</span>
                  <span className="mt-1 text-[10px] font-semibold text-slate-200 leading-tight whitespace-nowrap truncate max-w-full">
                    {item.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {/* Confirm Exit Modal (no window.confirm in iframe) */}
      {confirmExit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xs rounded-2xl border border-slate-700 bg-[#081626] p-5 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-white">Завершить бой?</h3>
            <p className="mt-1.5 text-xs text-slate-400">
              Текущий матч будет прерван, и вы вернётесь в главное меню.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmExit(false)}
                className="h-10 flex-1 rounded-xl border border-slate-700 bg-slate-800 text-xs font-bold text-slate-200 hover:bg-slate-700"
              >
                Остаться
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExit(false);
                  onExitToLobby();
                }}
                className="h-10 flex-1 rounded-xl bg-rose-500 text-xs font-bold text-white hover:bg-rose-400"
              >
                Выйти
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
