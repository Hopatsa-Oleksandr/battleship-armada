import { BOARD_SIZE, Coord, FleetRuleMode, Ship, ShotResult, cellKey } from './types';
import { getShipHaloCells, inBounds } from './rules';

/**
 * Smart Tactical AI opponent.
 * Supports both Classic straight ships and Bendable polyomino ships:
 * - Tracks active damaged (unsunk) ship clusters.
 * - In classic mode, prioritizes collinear extensions once 2+ hits line up.
 * - In bendable mode, checks all orthogonal neighbors around EVERY damaged cell
 *   and scores candidates by adjacency + open space.
 * - Automatically excludes 1-cell halo buffer around every sunk ship.
 * - Uses parity checkerboard search + density scoring while hunting.
 */
export class TacticalAI {
  private tried = new Set<string>();
  private blocked = new Set<string>();
  private activeHits: Coord[] = [];
  private remainingSizes: number[] = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
  private mode: FleetRuleMode;

  constructor(mode: FleetRuleMode) {
    this.mode = mode;
  }

  public reset(mode: FleetRuleMode): void {
    this.mode = mode;
    this.tried.clear();
    this.blocked.clear();
    this.activeHits = [];
    this.remainingSizes = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
  }

  public chooseShot(): Coord {
    // 1. Target mode: finish off any wounded ship(s)
    if (this.activeHits.length > 0) {
      const targetShot = this.chooseTargetShot();
      if (targetShot) return targetShot;
    }

    // 2. Hunt mode: probability / open-space + parity search
    return this.chooseHuntShot();
  }

  public recordResult(x: number, y: number, result: ShotResult, sunkShip?: Ship): void {
    const k = cellKey(x, y);
    this.tried.add(k);
    this.blocked.add(k);

    if (result === 'HIT') {
      this.activeHits.push({ x, y });
    } else if (result === 'SUNK' && sunkShip) {
      // Remove sunk ship's cells from activeHits
      const sunkSet = new Set(sunkShip.cells.map((c) => cellKey(c.x, c.y)));
      this.activeHits = this.activeHits.filter((h) => !sunkSet.has(cellKey(h.x, h.y)));

      // Remove size from remainingSizes
      const idx = this.remainingSizes.indexOf(sunkShip.size);
      if (idx !== -1) this.remainingSizes.splice(idx, 1);

      // Mark 1-cell buffer halo as impossible for other ships
      for (const c of sunkShip.cells) {
        this.blocked.add(cellKey(c.x, c.y));
      }
      for (const h of getShipHaloCells(sunkShip)) {
        this.blocked.add(cellKey(h.x, h.y));
      }
    }
  }

  private isAvailable(x: number, y: number): boolean {
    if (!inBounds(x, y)) return false;
    const k = cellKey(x, y);
    return !this.tried.has(k) && !this.blocked.has(k);
  }

  private chooseTargetShot(): Coord | null {
    const dirs = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: -1 },
    ];

    // In classic mode, if we have >=2 aligned hits, prioritize ends of that line
    if (this.mode === 'classic' && this.activeHits.length >= 2) {
      const sameY = this.activeHits.every((h) => h.y === this.activeHits[0].y);
      const sameX = this.activeHits.every((h) => h.x === this.activeHits[0].x);
      const lineCandidates: Coord[] = [];

      if (sameY) {
        const y = this.activeHits[0].y;
        const xs = this.activeHits.map((h) => h.x);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        if (this.isAvailable(minX - 1, y)) lineCandidates.push({ x: minX - 1, y });
        if (this.isAvailable(maxX + 1, y)) lineCandidates.push({ x: maxX + 1, y });
      } else if (sameX) {
        const x = this.activeHits[0].x;
        const ys = this.activeHits.map((h) => h.y);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        if (this.isAvailable(x, minY - 1)) lineCandidates.push({ x, y: minY - 1 });
        if (this.isAvailable(x, maxY + 1)) lineCandidates.push({ x, y: maxY + 1 });
      }

      if (lineCandidates.length > 0) {
        return lineCandidates[Math.floor(Math.random() * lineCandidates.length)];
      }
    }

    // General orthogonal neighbor scoring (works seamlessly for bendable L/Z/U/T ships!)
    const candidateMap = new Map<string, { coord: Coord; score: number }>();

    for (const hit of this.activeHits) {
      for (const d of dirs) {
        const nx = hit.x + d.x;
        const ny = hit.y + d.y;
        if (!this.isAvailable(nx, ny)) continue;
        const nk = cellKey(nx, ny);

        let bonus = 10;
        // Slight preference for continuing a straight axis even in bendable mode, while still exploring turns
        if (
          this.activeHits.some(
            (other) => other.x === hit.x - d.x && other.y === hit.y - d.y
          )
        ) {
          bonus += this.mode === 'classic' ? 12 : 3;
        }

        // Open neighbors around candidate indicate more room for remaining decks
        let openNeighbors = 0;
        for (const d2 of dirs) {
          if (this.isAvailable(nx + d2.x, ny + d2.y)) openNeighbors++;
        }
        bonus += openNeighbors * 1.5;

        const existing = candidateMap.get(nk);
        if (existing) {
          existing.score += bonus + 4;
        } else {
          candidateMap.set(nk, { coord: { x: nx, y: ny }, score: bonus });
        }
      }
    }

    const candidates = Array.from(candidateMap.values());
    if (candidates.length === 0) return null;

    candidates.sort((a, b) => b.score - a.score);
    const topScore = candidates[0].score;
    const best = candidates.filter((c) => c.score >= topScore - 1.5);
    return best[Math.floor(Math.random() * best.length)].coord;
  }

  private chooseHuntShot(): Coord {
    const largestRemaining = this.remainingSizes.length > 0 ? Math.max(...this.remainingSizes) : 1;
    const useParity = largestRemaining >= 2;

    const scored: { coord: Coord; score: number }[] = [];

    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        if (!this.isAvailable(x, y)) continue;

        let score = 1;

        // Measure contiguous open span horizontally and vertically
        let spanH = 1;
        for (let dx = 1; dx < largestRemaining && this.isAvailable(x + dx, y); dx++) spanH++;
        for (let dx = 1; dx < largestRemaining && this.isAvailable(x - dx, y); dx++) spanH++;

        let spanV = 1;
        for (let dy = 1; dy < largestRemaining && this.isAvailable(x, y + dy); dy++) spanV++;
        for (let dy = 1; dy < largestRemaining && this.isAvailable(x, y - dy); dy++) spanV++;

        score += Math.min(spanH, largestRemaining) * 2.2 + Math.min(spanV, largestRemaining) * 2.2;

        // Checkerboard parity boost when hunting multi-cell ships
        if (useParity && (x + y) % 2 === 0) {
          score += 5;
        }

        // Mild center preference (ships statistically overlap middle bands more)
        const distCenter = Math.abs(x - 4.5) + Math.abs(y - 4.5);
        score += Math.max(0, 4 - distCenter * 0.45);

        // Small jitter for tactical unpredictability
        score += Math.random() * 1.8;

        scored.push({ coord: { x, y }, score });
      }
    }

    if (scored.length === 0) {
      // Fallback: any untried cell
      for (let y = 0; y < BOARD_SIZE; y++) {
        for (let x = 0; x < BOARD_SIZE; x++) {
          if (!this.tried.has(cellKey(x, y))) {
            return { x, y };
          }
        }
      }
      return { x: 0, y: 0 };
    }

    scored.sort((a, b) => b.score - a.score);
    const pickPool = scored.slice(0, Math.min(4, scored.length));
    return pickPool[Math.floor(Math.random() * pickPool.length)].coord;
  }
}
