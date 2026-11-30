import {
  BOARD_SIZE,
  Coord,
  FLEET_TEMPLATES,
  FleetRuleMode,
  Ship,
  ShotResult,
  cellKey,
} from './types';

export interface ShipPresetShape {
  id: string;
  label: string;
  offsets: Coord[];
}

export const SHIP_SHAPES: Record<number, ShipPresetShape[]> = {
  1: [{ id: 'dot', label: 'Катер', offsets: [{ x: 0, y: 0 }] }],
  2: [
    {
      id: 'straight',
      label: 'Прямая',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
    },
  ],
  3: [
    {
      id: 'straight',
      label: 'Прямая',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
      ],
    },
    {
      id: 'angle-l',
      label: 'Угол Г',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
      ],
    },
  ],
  4: [
    {
      id: 'straight',
      label: 'Прямая',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
        { x: 3, y: 0 },
      ],
    },
    {
      id: 'angle-l',
      label: 'Угол Г',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
        { x: 2, y: 1 },
      ],
    },
    {
      id: 'zigzag-z',
      label: 'Зигзаг Z',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 1 },
      ],
    },
    {
      id: 'u-bend',
      label: 'Скоба П',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    },
    {
      id: 't-shape',
      label: 'Т-форма',
      offsets: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
        { x: 1, y: 1 },
      ],
    },
  ],
};

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && x < BOARD_SIZE && y >= 0 && y < BOARD_SIZE;
}

export function getPresetShapes(size: number, mode: FleetRuleMode): ShipPresetShape[] {
  const all = SHIP_SHAPES[size] ?? SHIP_SHAPES[1];
  if (mode === 'classic') {
    return [all[0]];
  }
  return all;
}

/**
 * Rotate a list of relative offsets 90 degrees clockwise `quarterTurns` times,
 * normalized so minimum x and y are 0.
 */
export function rotateOffsets(offsets: Coord[], quarterTurns: number): Coord[] {
  let pts = offsets.map((p) => ({ ...p }));
  const turns = ((quarterTurns % 4) + 4) % 4;
  for (let t = 0; t < turns; t++) {
    pts = pts.map((p) => ({ x: -p.y, y: p.x }));
  }
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  return pts.map((p) => ({ x: p.x - minX, y: p.y - minY }));
}

/**
 * Rotate an existing placed ship 90 degrees clockwise around its center of mass,
 * clamping back inside the 10x10 board.
 */
export function rotateShipCells(cells: Coord[]): Coord[] {
  if (cells.length <= 1) return cells.map((c) => ({ ...c }));
  const cx = Math.round(cells.reduce((s, c) => s + c.x, 0) / cells.length);
  const cy = Math.round(cells.reduce((s, c) => s + c.y, 0) / cells.length);
  const rotated = cells.map((c) => ({
    x: cx - (c.y - cy),
    y: cy + (c.x - cx),
  }));
  return clampCellsToBoard(rotated);
}

/**
 * Translate a shape so that its first cell (or center) lands near (anchorX, anchorY)
 * while remaining completely within 0..9 bounds.
 */
export function placeOffsetsAt(offsets: Coord[], anchorX: number, anchorY: number): Coord[] {
  const placed = offsets.map((o) => ({
    x: anchorX + o.x,
    y: anchorY + o.y,
  }));
  return clampCellsToBoard(placed);
}

export function clampCellsToBoard(cells: Coord[]): Coord[] {
  if (cells.length === 0) return [];
  let dx = 0;
  let dy = 0;
  const minX = Math.min(...cells.map((c) => c.x));
  const maxX = Math.max(...cells.map((c) => c.x));
  const minY = Math.min(...cells.map((c) => c.y));
  const maxY = Math.max(...cells.map((c) => c.y));

  if (minX < 0) dx = -minX;
  else if (maxX >= BOARD_SIZE) dx = BOARD_SIZE - 1 - maxX;

  if (minY < 0) dy = -minY;
  else if (maxY >= BOARD_SIZE) dy = BOARD_SIZE - 1 - maxY;

  return cells.map((c) => ({ x: c.x + dx, y: c.y + dy }));
}

/**
 * Check if cells form a single 4-connected orthogonal component with no duplicates.
 */
export function isOrthogonallyConnected(cells: Coord[]): boolean {
  if (cells.length === 0) return false;
  const set = new Set<string>();
  for (const c of cells) {
    if (!inBounds(c.x, c.y)) return false;
    const k = cellKey(c.x, c.y);
    if (set.has(k)) return false;
    set.add(k);
  }
  if (cells.length === 1) return true;

  const visited = new Set<string>();
  const queue: Coord[] = [cells[0]];
  visited.add(cellKey(cells[0].x, cells[0].y));

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const nk = cellKey(nx, ny);
      if (set.has(nk) && !visited.has(nk)) {
        visited.add(nk);
        queue.push({ x: nx, y: ny });
      }
    }
  }

  return visited.size === cells.length;
}

/**
 * Check if cells form a straight horizontal or vertical contiguous line.
 */
export function isStraightLine(cells: Coord[]): boolean {
  if (!isOrthogonallyConnected(cells)) return false;
  if (cells.length <= 1) return true;
  const allSameX = cells.every((c) => c.x === cells[0].x);
  const allSameY = cells.every((c) => c.y === cells[0].y);
  return allSameX || allSameY;
}

/**
 * Validate whether a candidate ship shape is valid under the room's rule mode
 * and does not touch (orthogonally or diagonally) any other placed ship.
 */
export function validateShipPlacement(
  cells: Coord[],
  expectedSize: number,
  otherShips: Ship[],
  mode: FleetRuleMode,
  ignoreShipId?: string
): { valid: boolean; reason?: string } {
  if (cells.length !== expectedSize) {
    return { valid: false, reason: `Нужно клеток: ${expectedSize}` };
  }

  for (const c of cells) {
    if (!inBounds(c.x, c.y)) {
      return { valid: false, reason: 'Корабль выходит за пределы поля' };
    }
  }

  if (!isOrthogonallyConnected(cells)) {
    return { valid: false, reason: 'Палубы должны соединяться по сторонам' };
  }

  if (mode === 'classic' && !isStraightLine(cells)) {
    return { valid: false, reason: 'В классическом режиме корабли только прямые' };
  }

  const forbidden = new Set<string>();
  for (const ship of otherShips) {
    if (ignoreShipId && ship.id === ignoreShipId) continue;
    for (const sc of ship.cells) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const nx = sc.x + dx;
          const ny = sc.y + dy;
          if (inBounds(nx, ny)) {
            forbidden.add(cellKey(nx, ny));
          }
        }
      }
    }
  }

  for (const c of cells) {
    if (forbidden.has(cellKey(c.x, c.y))) {
      return { valid: false, reason: 'Корабли не могут соприкасаться даже углами' };
    }
  }

  return { valid: true };
}

/**
 * Validate an entire fleet of 10 ships.
 */
export function validateFullFleet(ships: Ship[], mode: FleetRuleMode): boolean {
  if (ships.length !== FLEET_TEMPLATES.length) return false;
  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    const others = ships.filter((_, idx) => idx !== i);
    const check = validateShipPlacement(ship.cells, ship.size, others, mode);
    if (!check.valid) return false;
  }
  return true;
}

/**
 * Returns all valid 8-neighbor buffer cells around a ship (excluding the ship's own cells).
 */
export function getShipHaloCells(ship: Ship): Coord[] {
  const shipSet = new Set(ship.cells.map((c) => cellKey(c.x, c.y)));
  const haloMap = new Map<string, Coord>();

  for (const c of ship.cells) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const nx = c.x + dx;
        const ny = c.y + dy;
        if (!inBounds(nx, ny)) continue;
        const k = cellKey(nx, ny);
        if (!shipSet.has(k) && !haloMap.has(k)) {
          haloMap.set(k, { x: nx, y: ny });
        }
      }
    }
  }

  return Array.from(haloMap.values());
}

/**
 * Generates a complete valid fleet automatically.
 * In bendable mode, generates an exciting tactical mix of bent (L, Z, U, custom snake) and straight ships.
 */
export function autoPlaceFleet(mode: FleetRuleMode): Ship[] {
  const dirs = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ];

  const attemptPlacement = (): Ship[] | null => {
    const placed: Ship[] = [];
    const forbidden = new Set<string>();

    const markForbidden = (cells: Coord[]) => {
      for (const c of cells) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const nx = c.x + dx;
            const ny = c.y + dy;
            if (inBounds(nx, ny)) {
              forbidden.add(cellKey(nx, ny));
            }
          }
        }
      }
    };

    for (const tpl of FLEET_TEMPLATES) {
      let shipCells: Coord[] | null = null;

      for (let tries = 0; tries < 220; tries++) {
        if (mode === 'classic' || tpl.size <= 2 || Math.random() < 0.22) {
          // Straight placement
          const horizontal = Math.random() < 0.5;
          const startX = Math.floor(Math.random() * (horizontal ? BOARD_SIZE - tpl.size + 1 : BOARD_SIZE));
          const startY = Math.floor(Math.random() * (horizontal ? BOARD_SIZE : BOARD_SIZE - tpl.size + 1));
          const candidate: Coord[] = [];
          let ok = true;
          for (let i = 0; i < tpl.size; i++) {
            const x = startX + (horizontal ? i : 0);
            const y = startY + (horizontal ? 0 : i);
            if (forbidden.has(cellKey(x, y))) {
              ok = false;
              break;
            }
            candidate.push({ x, y });
          }
          if (ok) {
            shipCells = candidate;
            break;
          }
        } else {
          // Bendable organic snake / polyomino growth
          const sx = Math.floor(Math.random() * BOARD_SIZE);
          const sy = Math.floor(Math.random() * BOARD_SIZE);
          if (forbidden.has(cellKey(sx, sy))) continue;

          const candidate: Coord[] = [{ x: sx, y: sy }];
          const used = new Set<string>([cellKey(sx, sy)]);

          while (candidate.length < tpl.size) {
            // Grow either from tip (80%) or any existing cell (20% allows T shapes)
            const anchor =
              Math.random() < 0.82
                ? candidate[candidate.length - 1]
                : candidate[Math.floor(Math.random() * candidate.length)];

            const shuffledDirs = [...dirs].sort(() => Math.random() - 0.5);
            let added = false;
            for (const d of shuffledDirs) {
              const nx = anchor.x + d.x;
              const ny = anchor.y + d.y;
              const nk = cellKey(nx, ny);
              if (inBounds(nx, ny) && !forbidden.has(nk) && !used.has(nk)) {
                candidate.push({ x: nx, y: ny });
                used.add(nk);
                added = true;
                break;
              }
            }
            if (!added) break;
          }

          if (candidate.length === tpl.size && isOrthogonallyConnected(candidate)) {
            shipCells = candidate;
            break;
          }
        }
      }

      if (!shipCells) return null;

      placed.push({
        id: tpl.id,
        size: tpl.size,
        name: tpl.name,
        cells: shipCells,
      });
      markForbidden(shipCells);
    }

    return placed;
  };

  for (let round = 0; round < 60; round++) {
    const fleet = attemptPlacement();
    if (fleet) return fleet;
  }

  // Deterministic guaranteed fallback layout (classic non-touching coordinates)
  const fallbackCoords: Coord[][] = [
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
    ],
    [
      { x: 5, y: 0 },
      { x: 6, y: 0 },
      { x: 7, y: 0 },
    ],
    [
      { x: 0, y: 2 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ],
    [
      { x: 4, y: 2 },
      { x: 5, y: 2 },
    ],
    [
      { x: 7, y: 2 },
      { x: 8, y: 2 },
    ],
    [
      { x: 0, y: 4 },
      { x: 1, y: 4 },
    ],
    [{ x: 3, y: 4 }],
    [{ x: 5, y: 4 }],
    [{ x: 7, y: 4 }],
    [{ x: 9, y: 4 }],
  ];

  return FLEET_TEMPLATES.map((tpl, idx) => ({
    ...tpl,
    cells: fallbackCoords[idx],
  }));
}

/**
 * Evaluate an incoming shot against a defender's fleet and existing hit set.
 */
export function evaluateShot(
  ships: Ship[],
  existingHits: Set<string>,
  x: number,
  y: number
): {
  result: ShotResult;
  sunkShip?: Ship;
  allSunk: boolean;
} {
  const targetKey = cellKey(x, y);
  const hitShip = ships.find((ship) => ship.cells.some((c) => cellKey(c.x, c.y) === targetKey));

  if (!hitShip) {
    return { result: 'MISS', allSunk: false };
  }

  const nextHits = new Set(existingHits);
  nextHits.add(targetKey);

  const shipSunk = hitShip.cells.every((c) => nextHits.has(cellKey(c.x, c.y)));
  const allSunk = ships.every((s) => s.cells.every((c) => nextHits.has(cellKey(c.x, c.y))));

  if (shipSunk) {
    return {
      result: 'SUNK',
      sunkShip: hitShip,
      allSunk,
    };
  }

  return {
    result: 'HIT',
    allSunk: false,
  };
}

/**
 * Count how many ships remain unsunk given a hit set.
 */
export function countRemainingShips(ships: Ship[], hitKeys: Set<string>): number {
  let alive = 0;
  for (const ship of ships) {
    const sunk = ship.cells.every((c) => hitKeys.has(cellKey(c.x, c.y)));
    if (!sunk) alive++;
  }
  return alive;
}
