import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CornerDownRight,
  Home,
  MousePointerClick,
  Pencil,
  RotateCw,
  Shuffle,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  Coord,
  FLEET_TEMPLATES,
  FleetRuleMode,
  GameMode,
  Ship,
  cellKey,
} from '../game/types';
import {
  autoPlaceFleet,
  clampCellsToBoard,
  getPresetShapes,
  placeOffsetsAt,
  rotateOffsets,
  rotateShipCells,
  validateFullFleet,
  validateShipPlacement,
} from '../game/rules';
import { NavalCanvasRenderer } from '../game/renderer';
import { soundEngine } from '../game/sound';

interface ShipPlacementProps {
  gameMode: GameMode;
  ruleMode: FleetRuleMode;
  opponentName: string;
  myReady: boolean;
  opponentReady: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onConfirmFleet: (ships: Ship[]) => void;
  onCancelReady: () => void;
  onExitToLobby: () => void;
}

type EditorTool = 'place' | 'draw';

export const ShipPlacement: React.FC<ShipPlacementProps> = ({
  gameMode,
  ruleMode,
  opponentName,
  myReady,
  opponentReady,
  muted,
  onToggleMute,
  onConfirmFleet,
  onCancelReady,
  onExitToLobby,
}) => {
  const [ships, setShips] = useState<Ship[]>(() => autoPlaceFleet(ruleMode));
  const [selectedId, setSelectedId] = useState<string | null>(FLEET_TEMPLATES[0].id);
  const [tool, setTool] = useState<EditorTool>('place');
  const [shapeIdx, setShapeIdx] = useState<number>(0);
  const [rotation, setRotation] = useState<number>(0);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Interactive ghost / drag / draw refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<NavalCanvasRenderer | null>(null);
  const ghostCellsRef = useRef<Coord[] | null>(null);
  const ghostValidRef = useRef<boolean>(true);
  const hoverCellRef = useRef<Coord | null>(null);

  const draggingShipRef = useRef<{
    ship: Ship;
    grabOffset: Coord;
    moved: boolean;
  } | null>(null);

  const drawingPathRef = useRef<{
    active: boolean;
    shipId: string;
    size: number;
    name: string;
    cells: Coord[];
  } | null>(null);

  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setStatusNotice(null), 2200);
  }, []);

  const placedMap = useMemo(() => {
    const map = new Map<string, Ship>();
    for (const s of ships) map.set(s.id, s);
    return map;
  }, [ships]);

  const activeTemplate = useMemo(() => {
    if (selectedId) {
      const found = FLEET_TEMPLATES.find((t) => t.id === selectedId);
      if (found) return found;
    }
    const firstUnplaced = FLEET_TEMPLATES.find((t) => !placedMap.has(t.id));
    return firstUnplaced ?? FLEET_TEMPLATES[0];
  }, [selectedId, placedMap]);

  const fleetComplete = useMemo(() => validateFullFleet(ships, ruleMode), [ships, ruleMode]);

  const activePresets = useMemo(
    () => getPresetShapes(activeTemplate.size, ruleMode),
    [activeTemplate.size, ruleMode]
  );

  const safeShapeIdx = shapeIdx % activePresets.length;
  const activePreset = activePresets[safeShapeIdx];

  const pickNextUnplacedId = useCallback((nextShips: Ship[], currentId?: string | null) => {
    const ids = new Set(nextShips.map((s) => s.id));
    const nextUnplaced = FLEET_TEMPLATES.find((t) => !ids.has(t.id));
    if (nextUnplaced) return nextUnplaced.id;
    return currentId ?? FLEET_TEMPLATES[0].id;
  }, []);

  const syncRendererState = useCallback(() => {
    rendererRef.current?.updateState({
      mode: 'placement',
      ships,
      shots: new Map(),
      sunkShipIds: new Set(),
      hoverCell: hoverCellRef.current,
      selectedShipId: selectedId,
      ghostCells: ghostCellsRef.current,
      ghostValid: ghostValidRef.current,
      showPlacementBuffer: true,
    });
  }, [ships, selectedId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new NavalCanvasRenderer(canvas, {
      mode: 'placement',
      ships,
      shots: new Map(),
      sunkShipIds: new Set(),
      selectedShipId: selectedId,
      showPlacementBuffer: true,
    });
    rendererRef.current = renderer;
    renderer.start();

    const ro = new ResizeObserver(() => renderer.resize());
    ro.observe(canvas);

    return () => {
      ro.disconnect();
      renderer.stop();
      rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    syncRendererState();
  }, [syncRendererState]);

  // Helper: compute candidate cells for tapping a cell with current preset + rotation
  const computeBrushCells = useCallback(
    (anchor: Coord, templateSize: number, sIdx: number, rot: number): Coord[] => {
      const presets = getPresetShapes(templateSize, ruleMode);
      const preset = presets[sIdx % presets.length];
      const rotated = rotateOffsets(preset.offsets, rot);
      return placeOffsetsAt(rotated, anchor.x, anchor.y);
    },
    [ruleMode]
  );

  const handleCycleShape = () => {
    if (myReady) return;
    soundEngine.unlock();
    soundEngine.playUiTick();
    if (ruleMode === 'classic') {
      showNotice('В классическом режиме корабли только прямые');
      return;
    }
    const presets = getPresetShapes(activeTemplate.size, ruleMode);
    if (presets.length <= 1) {
      showNotice('Для этого корабля доступна только одна форма');
      return;
    }

    const nextIdx = (safeShapeIdx + 1) % presets.length;
    setShapeIdx(nextIdx);

    // If this ship is already placed, attempt to morph it in-place around its anchor cell
    const placed = placedMap.get(activeTemplate.id);
    if (placed) {
      const anchor = placed.cells[0];
      const others = ships.filter((s) => s.id !== placed.id);
      const candidate = computeBrushCells(anchor, placed.size, nextIdx, rotation);
      const check = validateShipPlacement(candidate, placed.size, others, ruleMode);
      if (check.valid) {
        setShips([...others, { ...placed, cells: candidate }]);
        soundEngine.playPlaceShip();
      } else {
        // Try all 4 rotations to fit nicely
        let fitted = false;
        for (let r = 0; r < 4; r++) {
          const alt = computeBrushCells(anchor, placed.size, nextIdx, (rotation + r) % 4);
          if (validateShipPlacement(alt, placed.size, others, ruleMode).valid) {
            setRotation((rotation + r) % 4);
            setShips([...others, { ...placed, cells: alt }]);
            soundEngine.playPlaceShip();
            fitted = true;
            break;
          }
        }
        if (!fitted) {
          showNotice('Нет места для новой формы — перетащите корабль в свободный сектор');
        }
      }
    }
  };

  const handleRotate90 = () => {
    if (myReady) return;
    soundEngine.unlock();
    soundEngine.playUiTick();
    const nextRot = (rotation + 1) % 4;
    setRotation(nextRot);

    const placed = placedMap.get(activeTemplate.id);
    if (placed && placed.size > 1) {
      const others = ships.filter((s) => s.id !== placed.id);
      const rotated = rotateShipCells(placed.cells);
      const check = validateShipPlacement(rotated, placed.size, others, ruleMode);
      if (check.valid) {
        setShips([...others, { ...placed, cells: rotated }]);
        soundEngine.playPlaceShip();
      } else {
        // Try slight 1-cell nudges if near a wall or ship
        const nudges = [
          { x: 1, y: 0 },
          { x: -1, y: 0 },
          { x: 0, y: 1 },
          { x: 0, y: -1 },
        ];
        let fitted = false;
        for (const n of nudges) {
          const shifted = clampCellsToBoard(rotated.map((c) => ({ x: c.x + n.x, y: c.y + n.y })));
          if (validateShipPlacement(shifted, placed.size, others, ruleMode).valid) {
            setShips([...others, { ...placed, cells: shifted }]);
            soundEngine.playPlaceShip();
            fitted = true;
            break;
          }
        }
        if (!fitted) {
          showNotice('Поворот заблокирован соседним кораблём');
        }
      }
    }
  };

  const handleAutoPlace = () => {
    if (myReady) return;
    soundEngine.unlock();
    soundEngine.playPlaceShip();
    const fresh = autoPlaceFleet(ruleMode);
    setShips(fresh);
    ghostCellsRef.current = null;
    setSelectedId(fresh[0]?.id ?? null);
  };

  const handleClearAll = () => {
    if (myReady) return;
    soundEngine.unlock();
    soundEngine.playUiTick();
    setShips([]);
    ghostCellsRef.current = null;
    setSelectedId(FLEET_TEMPLATES[0].id);
  };

  // Pointer Handlers on Canvas
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (myReady) return;
    soundEngine.unlock();
    const renderer = rendererRef.current;
    if (!renderer) return;
    const cell = renderer.clientToCell(e.clientX, e.clientY);
    if (!cell) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (tool === 'draw') {
      // Determine which ship we're drawing: prefer selected if unplaced, otherwise first unplaced, else redraw selected
      let targetTpl = activeTemplate;
      if (placedMap.has(targetTpl.id)) {
        const unplaced = FLEET_TEMPLATES.find((t) => !placedMap.has(t.id));
        if (unplaced) {
          targetTpl = unplaced;
          setSelectedId(unplaced.id);
        }
      }

      const others = ships.filter((s) => s.id !== targetTpl.id);
      const initialCells = [cell];
      const partialCheck = validateShipPlacement(
        initialCells,
        initialCells.length,
        others,
        ruleMode
      );

      drawingPathRef.current = {
        active: true,
        shipId: targetTpl.id,
        size: targetTpl.size,
        name: targetTpl.name,
        cells: initialCells,
      };
      ghostCellsRef.current = initialCells;
      ghostValidRef.current = partialCheck.valid;
      syncRendererState();
      return;
    }

    // Mode 'place': check if user tapped an existing ship to select & drag it
    const tappedShip = ships.find((s) =>
      s.cells.some((c) => c.x === cell.x && c.y === cell.y)
    );
    if (tappedShip) {
      setSelectedId(tappedShip.id);
      draggingShipRef.current = {
        ship: tappedShip,
        grabOffset: { x: cell.x, y: cell.y },
        moved: false,
      };
      soundEngine.playUiTick();
      return;
    }

    // Otherwise, tap-to-place activeTemplate at clicked cell
    const others = ships.filter((s) => s.id !== activeTemplate.id);
    const candidate = computeBrushCells(cell, activeTemplate.size, safeShapeIdx, rotation);
    const check = validateShipPlacement(candidate, activeTemplate.size, others, ruleMode);

    if (check.valid) {
      const nextShips: Ship[] = [
        ...others,
        {
          id: activeTemplate.id,
          size: activeTemplate.size,
          name: activeTemplate.name,
          cells: candidate,
        },
      ];
      setShips(nextShips);
      ghostCellsRef.current = null;
      soundEngine.playPlaceShip();
      setSelectedId(pickNextUnplacedId(nextShips, activeTemplate.id));
    } else {
      ghostCellsRef.current = candidate;
      ghostValidRef.current = false;
      syncRendererState();
      showNotice(check.reason ?? 'Сюда нельзя поставить корабль');
      window.setTimeout(() => {
        ghostCellsRef.current = null;
        syncRendererState();
      }, 450);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (myReady) return;
    const renderer = rendererRef.current;
    if (!renderer) return;
    const cell = renderer.clientToCell(e.clientX, e.clientY);
    hoverCellRef.current = cell;

    // 1. Finger-drawing mode active
    if (drawingPathRef.current?.active && cell) {
      const draw = drawingPathRef.current;
      const path = draw.cells;
      const last = path[path.length - 1];
      if (last.x === cell.x && last.y === cell.y) return;

      // Natural step-back undo if moving onto previous cell
      if (path.length >= 2) {
        const prev = path[path.length - 2];
        if (prev.x === cell.x && prev.y === cell.y) {
          draw.cells = path.slice(0, -1);
          const others = ships.filter((s) => s.id !== draw.shipId);
          const check = validateShipPlacement(draw.cells, draw.cells.length, others, ruleMode);
          ghostCellsRef.current = [...draw.cells];
          ghostValidRef.current = check.valid;
          syncRendererState();
          return;
        }
      }

      // Add orthogonally adjacent new cell if under target size
      const manhattan = Math.abs(cell.x - last.x) + Math.abs(cell.y - last.y);
      const alreadyInPath = path.some((c) => c.x === cell.x && c.y === cell.y);
      if (manhattan === 1 && !alreadyInPath && path.length < draw.size) {
        const nextPath = [...path, cell];
        draw.cells = nextPath;
        const others = ships.filter((s) => s.id !== draw.shipId);
        const check = validateShipPlacement(nextPath, nextPath.length, others, ruleMode);
        ghostCellsRef.current = nextPath;
        ghostValidRef.current = check.valid;
        syncRendererState();
      }
      return;
    }

    // 2. Dragging an existing placed ship
    if (draggingShipRef.current && cell) {
      const drag = draggingShipRef.current;
      const dx = cell.x - drag.grabOffset.x;
      const dy = cell.y - drag.grabOffset.y;
      if (dx !== 0 || dy !== 0) drag.moved = true;

      const movedCells = clampCellsToBoard(
        drag.ship.cells.map((c) => ({ x: c.x + dx, y: c.y + dy }))
      );
      const others = ships.filter((s) => s.id !== drag.ship.id);
      const check = validateShipPlacement(movedCells, drag.ship.size, others, ruleMode);
      ghostCellsRef.current = movedCells;
      ghostValidRef.current = check.valid;
      syncRendererState();
      return;
    }

    // 3. Desktop hover preview for unplaced ship in 'place' mode
    if (tool === 'place' && cell && !placedMap.has(activeTemplate.id)) {
      const others = ships.filter((s) => s.id !== activeTemplate.id);
      const preview = computeBrushCells(cell, activeTemplate.size, safeShapeIdx, rotation);
      const check = validateShipPlacement(preview, activeTemplate.size, others, ruleMode);
      ghostCellsRef.current = preview;
      ghostValidRef.current = check.valid;
      syncRendererState();
    } else if (!draggingShipRef.current && !drawingPathRef.current) {
      ghostCellsRef.current = null;
      syncRendererState();
    }
  };

  const handlePointerUp = () => {
    if (myReady) return;

    // Commit finger-drawn ship
    if (drawingPathRef.current?.active) {
      const draw = drawingPathRef.current;
      drawingPathRef.current = null;
      const others = ships.filter((s) => s.id !== draw.shipId);
      const check = validateShipPlacement(draw.cells, draw.size, others, ruleMode);

      if (check.valid) {
        const nextShips: Ship[] = [
          ...others,
          {
            id: draw.shipId,
            size: draw.size,
            name: draw.name,
            cells: draw.cells,
          },
        ];
        setShips(nextShips);
        soundEngine.playPlaceShip();
        setSelectedId(pickNextUnplacedId(nextShips, draw.shipId));
      } else {
        showNotice(
          draw.cells.length < draw.size
            ? `Проведите ровно ${draw.size} соседние клетки (${draw.name})`
            : check.reason ?? 'Нарушены правила расстановки'
        );
      }

      ghostCellsRef.current = null;
      syncRendererState();
      return;
    }

    // Commit dragged ship
    if (draggingShipRef.current) {
      const drag = draggingShipRef.current;
      draggingShipRef.current = null;

      if (drag.moved && ghostCellsRef.current) {
        const others = ships.filter((s) => s.id !== drag.ship.id);
        const check = validateShipPlacement(
          ghostCellsRef.current,
          drag.ship.size,
          others,
          ruleMode
        );
        if (check.valid) {
          setShips([...others, { ...drag.ship, cells: ghostCellsRef.current }]);
          soundEngine.playPlaceShip();
        } else {
          showNotice(check.reason ?? 'Корабль не может касаться других');
        }
      }
      ghostCellsRef.current = null;
      syncRendererState();
    }
  };

  const handlePointerLeave = () => {
    hoverCellRef.current = null;
    if (!draggingShipRef.current && !drawingPathRef.current) {
      ghostCellsRef.current = null;
    }
    syncRendererState();
  };

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#050d17] text-slate-100">
      {/* Compact Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-[#06111e] px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onExitToLobby}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 hover:text-white"
            aria-label="Выйти в меню"
          >
            <Home className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold tracking-wide text-white truncate">
              РАССТАНОВКА ФЛОТА
            </h1>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
              <span>{ruleMode === 'bendable' ? 'Гнутые корабли' : 'Классика'}</span>
              <span>·</span>
              <span className="font-mono-num">
                {ships.length}/{FLEET_TEMPLATES.length}
              </span>
              {gameMode === 'online' && (
                <>
                  <span>·</span>
                  <span className={opponentReady ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                    {opponentName}: {opponentReady ? 'Готов' : 'Расставляет'}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            soundEngine.unlock();
            onToggleMute();
          }}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 hover:text-white"
          aria-label={muted ? 'Включить звук' : 'Выключить звук'}
        >
          {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
        </button>
      </header>

      {/* Main Responsive Stage: Portrait (vertical) / Landscape (horizontal) */}
      <div className="armada-layout flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Canvas Stage */}
        <div className="armada-board-stage relative flex min-h-0 flex-1 items-center justify-center p-1.5 sm:p-3">
          <div className="relative flex h-full w-full items-center justify-center">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerLeave}
              style={{ touchAction: 'none' }}
              className={`h-full w-full max-h-[min(100%,640px)] max-w-[min(100%,640px)] aspect-square rounded-xl ${
                myReady ? 'opacity-80 cursor-default' : tool === 'draw' ? 'cursor-crosshair' : 'cursor-pointer'
              }`}
            />

            {statusNotice && (
              <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-lg border border-amber-500/50 bg-[#081524]/95 px-3 py-1.5 text-center text-xs font-semibold text-amber-200 shadow-lg backdrop-blur-md">
                {statusNotice}
              </div>
            )}
          </div>
        </div>

        {/* Dock & Editor Controls Panel */}
        <aside className="armada-side-panel flex shrink-0 flex-col justify-between gap-2 border-t border-slate-800/80 bg-[#071322] p-2.5 sm:p-3.5 overflow-y-auto">
          <div className="space-y-2">
            {/* Mode Toggle: Place vs Finger Draw + Shape & Rotate */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="grid grid-cols-2 rounded-lg bg-[#050d17] p-0.5 border border-slate-800">
                <button
                  type="button"
                  disabled={myReady}
                  onClick={() => {
                    soundEngine.unlock();
                    soundEngine.playUiTick();
                    setTool('place');
                  }}
                  className={`flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-bold transition whitespace-nowrap ${
                    tool === 'place'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <MousePointerClick className="h-3.5 w-3.5" />
                  Ставить
                </button>
                <button
                  type="button"
                  disabled={myReady}
                  onClick={() => {
                    soundEngine.unlock();
                    soundEngine.playUiTick();
                    setTool('draw');
                    showNotice(
                      `Проведите пальцем ${activeTemplate.size} соседние клетки (${activeTemplate.name})`
                    );
                  }}
                  className={`flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-bold transition whitespace-nowrap ${
                    tool === 'draw'
                      ? 'bg-emerald-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Нарисовать
                </button>
              </div>

              {tool === 'place' && (
                <>
                  {ruleMode === 'bendable' && (
                    <button
                      type="button"
                      disabled={myReady || activePresets.length <= 1}
                      onClick={handleCycleShape}
                      className="flex h-9 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 text-xs font-semibold text-slate-100 transition hover:border-sky-400/60 disabled:opacity-40 whitespace-nowrap"
                    >
                      <CornerDownRight className="h-3.5 w-3.5 text-emerald-400" />
                      Форма: {activePreset.label}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={myReady || activeTemplate.size <= 1}
                    onClick={handleRotate90}
                    className="flex h-9 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 text-xs font-semibold text-slate-100 transition hover:border-sky-400/60 disabled:opacity-40 whitespace-nowrap"
                  >
                    <RotateCw className="h-3.5 w-3.5 text-sky-400" />
                    Поворот 90°
                  </button>
                </>
              )}
            </div>

            {/* Ship Dock */}
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:grid sm:grid-cols-2">
              {FLEET_TEMPLATES.map((tpl) => {
                const isPlaced = placedMap.has(tpl.id);
                const isSelected = activeTemplate.id === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={myReady}
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playUiTick();
                      setSelectedId(tpl.id);
                      setShapeIdx(0);
                    }}
                    className={`flex shrink-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition ${
                      isSelected
                        ? 'border-sky-400 bg-sky-500/18 text-white'
                        : isPlaced
                          ? 'border-slate-800 bg-[#0b1b2e] text-slate-300 hover:border-slate-700'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:border-amber-400'
                    }`}
                  >
                    <div className="flex flex-col">
                      <span className="text-[11px] font-bold leading-tight whitespace-nowrap">
                        {tpl.name}
                      </span>
                      <div className="mt-1 flex gap-0.5">
                        {Array.from({ length: tpl.size }).map((_, i) => (
                          <span
                            key={i}
                            className={`h-2 w-2.5 rounded-[2px] ${
                              isSelected
                                ? 'bg-sky-400'
                                : isPlaced
                                  ? 'bg-emerald-400/80'
                                  : 'bg-amber-400/80'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                    <span className="font-mono-num text-[10px] font-bold text-slate-400">
                      {isPlaced ? '✓' : `${tpl.size}п`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom Required Action Buttons */}
          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={myReady}
                onClick={handleAutoPlace}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3 text-xs font-bold text-slate-100 transition hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
              >
                <Shuffle className="h-3.5 w-3.5 text-sky-400" />
                Авторасстановка
              </button>

              <button
                type="button"
                disabled={myReady}
                onClick={handleClearAll}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3 text-xs font-bold text-slate-200 transition hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                Сбросить всё
              </button>
            </div>

            {myReady ? (
              <button
                type="button"
                onClick={onCancelReady}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-amber-400/60 bg-amber-500/20 px-4 text-sm font-bold text-amber-200 transition hover:bg-amber-500/30"
              >
                Ждём соперника... (Отменить)
              </button>
            ) : (
              <button
                type="button"
                disabled={!fleetComplete}
                onClick={() => {
                  soundEngine.unlock();
                  soundEngine.playPlaceShip();
                  onConfirmFleet(ships);
                }}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                <CheckCircle2 className="h-4 w-4" />
                Готов к бою!
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
