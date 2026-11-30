import React from 'react';
import { RotateCcw, Trophy, ShieldAlert, Home } from 'lucide-react';
import {
  BOARD_SIZE,
  BattleStats,
  COL_LABELS,
  CellShotState,
  Ship,
  cellKey,
  getRowLabel,
} from '../game/types';

interface GameOverModalProps {
  victory: boolean;
  playerName: string;
  opponentName: string;
  myShips: Ship[];
  enemyShips: Ship[];
  myShotsOnEnemy: Map<string, CellShotState>;
  enemyShotsOnMe: Map<string, CellShotState>;
  stats: BattleStats;
  rematchState: 'idle' | 'requested' | 'opponent_requested';
  onRematch: () => void;
  onExitToLobby: () => void;
}

interface MiniBoardProps {
  title: string;
  ships: Ship[];
  shots: Map<string, CellShotState>;
  accent: 'sky' | 'emerald';
}

const MiniRevealBoard: React.FC<MiniBoardProps> = ({ title, ships, shots, accent }) => {
  const shipCells = new Set<string>();
  const sunkCells = new Set<string>();

  for (const ship of ships) {
    const isSunk = ship.cells.every((c) => {
      const st = shots.get(cellKey(c.x, c.y));
      return st === 'hit' || st === 'sunk';
    });
    for (const c of ship.cells) {
      const k = cellKey(c.x, c.y);
      shipCells.add(k);
      if (isSunk) sunkCells.add(k);
    }
  }

  return (
    <div className="flex flex-col items-center">
      <div className="mb-1.5 flex w-full items-center justify-between text-xs font-semibold text-slate-300">
        <span className="truncate">{title}</span>
        <span className={accent === 'emerald' ? 'text-emerald-400' : 'text-sky-400'}>
          {ships.length > 0 ? `${ships.length} кор.` : 'Скрыто'}
        </span>
      </div>

      <div className="rounded-lg border border-slate-700/80 bg-[#061322] p-1.5">
        {/* Column headers Р Е С П У Б Л И К А */}
        <div className="mb-0.5 grid grid-cols-[14px_repeat(10,minmax(0,1fr))] gap-[1px]">
          <div />
          {COL_LABELS.map((col) => (
            <div
              key={col}
              className="text-center font-mono-num text-[8px] font-bold text-slate-400"
            >
              {col}
            </div>
          ))}
        </div>

        {/* 10x10 grid rows (10 down to 1) */}
        <div className="flex flex-col gap-[1px]">
          {Array.from({ length: BOARD_SIZE }).map((_, y) => (
            <div key={y} className="grid grid-cols-[14px_repeat(10,minmax(0,1fr))] gap-[1px]">
              <div className="flex items-center justify-end pr-0.5 font-mono-num text-[8px] font-bold text-slate-500">
                {getRowLabel(y)}
              </div>
              {Array.from({ length: BOARD_SIZE }).map((__, x) => {
                const k = cellKey(x, y);
                const shot = shots.get(k);
                const hasShip = shipCells.has(k);
                const isSunk = sunkCells.has(k);

                let bg = 'bg-[#0a2238]';
                if (isSunk) bg = 'bg-rose-900/90 border border-rose-500/60';
                else if (shot === 'hit') bg = 'bg-amber-600/90';
                else if (hasShip) bg = accent === 'emerald' ? 'bg-emerald-500/80' : 'bg-sky-400/80';

                return (
                  <div
                    key={x}
                    className={`relative flex h-3.5 w-3.5 sm:h-4 sm:w-4 items-center justify-center rounded-[2px] ${bg}`}
                  >
                    {(shot === 'miss' || shot === 'halo') && !hasShip && (
                      <span
                        className={`h-1 w-1 rounded-full ${
                          shot === 'miss' ? 'bg-sky-300/85' : 'bg-slate-500/50'
                        }`}
                      />
                    )}
                    {(shot === 'hit' || shot === 'sunk') && (
                      <span className="text-[8px] font-bold leading-none text-white">×</span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const GameOverModal: React.FC<GameOverModalProps> = ({
  victory,
  playerName,
  opponentName,
  myShips,
  enemyShips,
  myShotsOnEnemy,
  enemyShotsOnMe,
  stats,
  rematchState,
  onRematch,
  onExitToLobby,
}) => {
  const myAccuracy = stats.myShots > 0 ? Math.round((stats.myHits / stats.myShots) * 100) : 0;
  const enemyAccuracy =
    stats.enemyShots > 0 ? Math.round((stats.enemyHits / stats.enemyShots) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/82 p-3 backdrop-blur-md">
      <div className="flex max-h-[96dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#081524] shadow-2xl">
        {/* Header Banner */}
        <div
          className={`flex items-center justify-between border-b px-5 py-3.5 ${
            victory
              ? 'border-emerald-500/30 bg-emerald-950/35'
              : 'border-rose-500/30 bg-rose-950/35'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                victory ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
              }`}
            >
              {victory ? <Trophy className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
            </div>
            <div>
              <h2 className="font-display text-2xl font-bold tracking-wide text-white leading-none">
                {victory ? 'ПОБЕДА АРМАДЫ' : 'ФЛОТ РАЗГРОМЛЕН'}
              </h2>
              <p className="mt-1 text-xs text-slate-300">
                {victory
                  ? `Все корабли соперника (${opponentName}) потоплены`
                  : `Соперник (${opponentName}) уничтожил ваш флот`}
              </p>
            </div>
          </div>
        </div>

        {/* Scrollable inner body if very short landscape phone */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 sm:px-5">
          {/* Accuracy & Combat Stats */}
          <div className="mb-4 grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-[#06101c] p-3">
            <div>
              <div className="text-[11px] font-medium text-slate-400">{playerName} (Вы)</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono-num text-xl font-bold text-emerald-400">
                  {myAccuracy}%
                </span>
                <span className="text-xs text-slate-400">точность</span>
              </div>
              <div className="mt-0.5 font-mono-num text-xs text-slate-400">
                Попаданий: {stats.myHits} / {stats.myShots} · Потоплено: {stats.mySunkShips}
              </div>
            </div>

            <div className="border-l border-slate-800 pl-3">
              <div className="text-[11px] font-medium text-slate-400">{opponentName}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono-num text-xl font-bold text-sky-400">
                  {enemyAccuracy}%
                </span>
                <span className="text-xs text-slate-400">точность</span>
              </div>
              <div className="mt-0.5 font-mono-num text-xs text-slate-400">
                Попаданий: {stats.enemyHits} / {stats.enemyShots} · Потоплено: {stats.enemySunkShips}
              </div>
            </div>
          </div>

          {/* Revealed Both Maps */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MiniRevealBoard
              title={`Флот соперника (${opponentName})`}
              ships={enemyShips}
              shots={myShotsOnEnemy}
              accent="emerald"
            />
            <MiniRevealBoard
              title={`Ваш флот (${playerName})`}
              ships={myShips}
              shots={enemyShotsOnMe}
              accent="sky"
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-emerald-500/80" />
              Уцелевший корабль
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-rose-900 border border-rose-500/70" />
              Потоплен
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full bg-sky-300" />
              Промах
            </span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-[#06111e] px-5 py-3">
          <button
            type="button"
            onClick={onExitToLobby}
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 text-sm font-semibold text-slate-200 transition hover:bg-slate-700 whitespace-nowrap"
          >
            <Home className="h-4 w-4" />
            В меню
          </button>

          <button
            type="button"
            onClick={onRematch}
            disabled={rematchState === 'requested'}
            className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold transition whitespace-nowrap ${
              rematchState === 'requested'
                ? 'cursor-wait bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400 active:scale-[0.98]'
            }`}
          >
            <RotateCcw className="h-4 w-4" />
            {rematchState === 'requested'
              ? 'Ждём ответа соперника...'
              : rematchState === 'opponent_requested'
                ? 'Принять реванш!'
                : 'Реванш'}
          </button>
        </div>
      </div>
    </div>
  );
};
