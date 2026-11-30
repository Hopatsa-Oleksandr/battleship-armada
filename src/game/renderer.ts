import {
  BOARD_SIZE,
  COL_LABELS,
  CellShotState,
  Coord,
  Ship,
  cellKey,
  getRowLabel,
} from './types';

export interface RenderBoardState {
  mode: 'placement' | 'attack' | 'defense' | 'peek-own' | 'peek-enemy';
  ships: Ship[]; // Ships visible on this board (own ships in placement/defense/peek-own; sunk ships in attack/peek-enemy)
  shots: Map<string, CellShotState>; // cellKey -> 'miss' | 'hit' | 'sunk' | 'halo'
  sunkShipIds: Set<string>;
  // Interactive overlays
  hoverCell?: Coord | null;
  selectedShipId?: string | null;
  ghostCells?: Coord[] | null;
  ghostValid?: boolean;
  showPlacementBuffer?: boolean;
  lastShotCell?: Coord | null;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  maxSize: number;
  life: number;
  maxLife: number;
  kind: 'splash' | 'spark' | 'smoke' | 'fire' | 'bubble' | 'trail';
  color: string;
}

interface ShockRing {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
  lineWidth: number;
}

interface ShellProjectile {
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  gridX: number;
  gridY: number;
  progress: number;
  duration: number;
  arcHeight: number;
  fromTop: boolean;
  onImpact?: () => void;
}

interface HaloPop {
  key: string;
  bornAt: number;
}

interface BoardMetrics {
  width: number;
  height: number;
  marginLeft: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  gridSize: number;
  cellSize: number;
}

const MAX_PARTICLES = 340;
const MAX_RINGS = 36;

export class NavalCanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private metrics: BoardMetrics = {
    width: 320,
    height: 320,
    marginLeft: 26,
    marginTop: 26,
    marginRight: 8,
    marginBottom: 8,
    gridSize: 280,
    cellSize: 28,
  };

  private particles: Particle[] = [];
  private rings: ShockRing[] = [];
  private shells: ShellProjectile[] = [];
  private haloPops = new Map<string, HaloPop>();
  private shakeTime = 0;
  private shakeIntensity = 0;
  private flashAlpha = 0;
  private time = 0;
  private lastFrameMs = 0;
  private rafId: number | null = null;
  private state: RenderBoardState;

  constructor(canvas: HTMLCanvasElement, initialState: RenderBoardState) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas 2D context unavailable');
    }
    this.ctx = context;
    this.state = initialState;

    // Pre-allocate VFX object pools
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        gravity: 0,
        size: 2,
        maxSize: 4,
        life: 0,
        maxLife: 1,
        kind: 'splash',
        color: '#ffffff',
      });
    }

    for (let i = 0; i < MAX_RINGS; i++) {
      this.rings.push({
        active: false,
        x: 0,
        y: 0,
        radius: 0,
        maxRadius: 40,
        life: 0,
        maxLife: 1,
        color: '#38bdf8',
        lineWidth: 2,
      });
    }

    this.resize();
  }

  public updateState(next: RenderBoardState): void {
    this.state = next;
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);

    if (this.canvas.width !== Math.floor(w * this.dpr) || this.canvas.height !== Math.floor(h * this.dpr)) {
      this.canvas.width = Math.floor(w * this.dpr);
      this.canvas.height = Math.floor(h * this.dpr);
    }

    const side = Math.min(w, h);
    const marginLeft = Math.max(24, Math.round(side * 0.068));
    const marginTop = Math.max(24, Math.round(side * 0.068));
    const marginRight = Math.max(6, Math.round(side * 0.02));
    const marginBottom = Math.max(6, Math.round(side * 0.02));
    const available = Math.min(w - marginLeft - marginRight, h - marginTop - marginBottom);
    const gridSize = Math.max(100, Math.floor(available / BOARD_SIZE) * BOARD_SIZE);
    const cellSize = gridSize / BOARD_SIZE;

    // Center the grid nicely within the canvas
    const extraX = Math.max(0, Math.floor((w - (marginLeft + gridSize + marginRight)) / 2));
    const extraY = Math.max(0, Math.floor((h - (marginTop + gridSize + marginBottom)) / 2));

    this.metrics = {
      width: w,
      height: h,
      marginLeft: marginLeft + extraX,
      marginTop: marginTop + extraY,
      marginRight,
      marginBottom,
      gridSize,
      cellSize,
    };
  }

  public clientToCell(clientX: number, clientY: number): Coord | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const gx = Math.floor((px - this.metrics.marginLeft) / this.metrics.cellSize);
    const gy = Math.floor((py - this.metrics.marginTop) / this.metrics.cellSize);
    if (gx < 0 || gx >= BOARD_SIZE || gy < 0 || gy >= BOARD_SIZE) return null;
    return { x: gx, y: gy };
  }

  public cellCenter(x: number, y: number): { px: number; py: number } {
    return {
      px: this.metrics.marginLeft + (x + 0.5) * this.metrics.cellSize,
      py: this.metrics.marginTop + (y + 0.5) * this.metrics.cellSize,
    };
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastFrameMs = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.update(dt);
      this.render();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public clearTransientVfx(): void {
    this.shells = [];
    this.shakeTime = 0;
    this.flashAlpha = 0;
    for (const p of this.particles) p.active = false;
    for (const r of this.rings) r.active = false;
  }

  /** Launch an artillery shell arcing toward (gridX, gridY) */
  public launchShell(
    gridX: number,
    gridY: number,
    fromTop: boolean,
    onImpact?: () => void
  ): void {
    const { px: targetX, py: targetY } = this.cellCenter(gridX, gridY);
    const startX = this.metrics.marginLeft + this.metrics.gridSize * (fromTop ? 0.52 : 0.48);
    const startY = fromTop ? -18 : this.metrics.height + 18;

    this.shells.push({
      startX,
      startY,
      targetX,
      targetY,
      gridX,
      gridY,
      progress: 0,
      duration: 0.34,
      arcHeight: Math.max(55, this.metrics.gridSize * 0.24),
      fromTop,
      onImpact,
    });
  }

  /** Water splash plume + concentric ripple rings */
  public spawnSplash(gridX: number, gridY: number): void {
    const { px, py } = this.cellCenter(gridX, gridY);
    const cs = this.metrics.cellSize;

    // Expanding rings
    this.spawnRing(px, py, cs * 0.95, 0.72, 'rgba(186, 230, 253, 0.85)', 2.2);
    this.spawnRing(px, py, cs * 1.45, 1.05, 'rgba(56, 189, 248, 0.5)', 1.5);

    // Tall rising white water droplets
    for (let i = 0; i < 24; i++) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.3;
      const speed = cs * (1.8 + Math.random() * 3.4);
      this.spawnParticle({
        x: px + (Math.random() - 0.5) * cs * 0.22,
        y: py + (Math.random() - 0.5) * cs * 0.15,
        vx: Math.cos(angle) * speed * 0.55,
        vy: Math.sin(angle) * speed,
        gravity: cs * 9.2,
        size: 1.8 + Math.random() * 2.8,
        maxSize: 4,
        maxLife: 0.42 + Math.random() * 0.32,
        kind: 'splash',
        color: i % 3 === 0 ? '#bae6fd' : '#f0f9ff',
      });
    }
  }

  /** Fiery metallic impact + screen shake */
  public spawnHitExplosion(gridX: number, gridY: number, strong = false): void {
    const { px, py } = this.cellCenter(gridX, gridY);
    const cs = this.metrics.cellSize;

    this.shakeTime = strong ? 0.38 : 0.22;
    this.shakeIntensity = strong ? 7.5 : 4.2;
    this.flashAlpha = strong ? 0.28 : 0.14;

    this.spawnRing(px, py, cs * (strong ? 1.8 : 1.1), 0.52, 'rgba(251, 146, 60, 0.92)', strong ? 3.2 : 2.2);
    if (strong) {
      this.spawnRing(px, py, cs * 2.5, 0.88, 'rgba(148, 163, 184, 0.45)', 2);
    }

    // Sparks
    const sparkCount = strong ? 32 : 20;
    for (let i = 0; i < sparkCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = cs * (1.8 + Math.random() * (strong ? 4.8 : 3.2));
      this.spawnParticle({
        x: px,
        y: py,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - cs * 0.5,
        gravity: cs * 4.5,
        size: 1.8 + Math.random() * 2.2,
        maxSize: 3,
        maxLife: 0.32 + Math.random() * 0.38,
        kind: 'spark',
        color: i % 2 === 0 ? '#fef08a' : '#fb923c',
      });
    }

    // Fire core puffs
    for (let i = 0; i < (strong ? 16 : 10); i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = cs * (0.3 + Math.random() * 1.1);
      this.spawnParticle({
        x: px + (Math.random() - 0.5) * cs * 0.25,
        y: py + (Math.random() - 0.5) * cs * 0.25,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - cs * 0.6,
        gravity: -cs * 0.8,
        size: cs * 0.18,
        maxSize: cs * 0.45,
        maxLife: 0.35 + Math.random() * 0.28,
        kind: 'fire',
        color: i % 2 === 0 ? '#f97316' : '#ef4444',
      });
    }

    // Dark smoke plume
    for (let i = 0; i < (strong ? 12 : 7); i++) {
      this.spawnParticle({
        x: px + (Math.random() - 0.5) * cs * 0.3,
        y: py + (Math.random() - 0.5) * cs * 0.3,
        vx: (Math.random() - 0.5) * cs * 0.5,
        vy: -cs * (0.6 + Math.random() * 0.7),
        gravity: -cs * 0.15,
        size: cs * 0.16,
        maxSize: cs * 0.5,
        maxLife: 0.75 + Math.random() * 0.45,
        kind: 'smoke',
        color: '#1e293b',
      });
    }
  }

  /** Chain explosions across all cells of a destroyed ship + staggered halo buffer pop */
  public spawnSunkChain(ship: Ship, haloCells: Coord[]): void {
    ship.cells.forEach((cell, idx) => {
      window.setTimeout(() => {
        this.spawnHitExplosion(cell.x, cell.y, true);
      }, idx * 95);
    });

    const now = this.time;
    haloCells.forEach((c, idx) => {
      this.haloPops.set(cellKey(c.x, c.y), {
        key: cellKey(c.x, c.y),
        bornAt: now + 0.16 + idx * 0.035,
      });
    });
  }

  private spawnParticle(opts: Omit<Particle, 'active' | 'life'>): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.life = 0;
        p.x = opts.x;
        p.y = opts.y;
        p.vx = opts.vx;
        p.vy = opts.vy;
        p.gravity = opts.gravity;
        p.size = opts.size;
        p.maxSize = opts.maxSize;
        p.maxLife = opts.maxLife;
        p.kind = opts.kind;
        p.color = opts.color;
        return;
      }
    }
  }

  private spawnRing(
    x: number,
    y: number,
    maxRadius: number,
    maxLife: number,
    color: string,
    lineWidth: number
  ): void {
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = this.rings[i];
      if (!r.active) {
        r.active = true;
        r.x = x;
        r.y = y;
        r.radius = 2;
        r.maxRadius = maxRadius;
        r.life = 0;
        r.maxLife = maxLife;
        r.color = color;
        r.lineWidth = lineWidth;
        return;
      }
    }
  }

  private update(dt: number): void {
    this.time += dt;

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }
    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.4);
    }

    // Update flying artillery shells
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.progress += dt / s.duration;

      const t = Math.min(1, s.progress);
      const curX = s.startX + (s.targetX - s.startX) * t;
      const curY = s.startY + (s.targetY - s.startY) * t - Math.sin(t * Math.PI) * s.arcHeight;

      // Smoke & ember trail
      this.spawnParticle({
        x: curX + (Math.random() - 0.5) * 3,
        y: curY + (Math.random() - 0.5) * 3,
        vx: (Math.random() - 0.5) * 14,
        vy: (Math.random() - 0.5) * 14,
        gravity: 0,
        size: 3.2,
        maxSize: 6.5,
        maxLife: 0.24,
        kind: 'trail',
        color: t > 0.65 ? '#fb923c' : '#cbd5e1',
      });

      if (s.progress >= 1) {
        const cb = s.onImpact;
        this.shells.splice(i, 1);
        cb?.();
      }
    }

    // Continuous ambient fire/smoke on hit cells and bubbles on sunk cells
    if (this.state.mode !== 'placement') {
      const cs = this.metrics.cellSize;
      this.state.shots.forEach((shotState, key) => {
        if (shotState === 'hit' && Math.random() < dt * 8.5) {
          const [gx, gy] = key.split(',').map(Number);
          const { px, py } = this.cellCenter(gx, gy);
          const isFire = Math.random() < 0.45;
          this.spawnParticle({
            x: px + (Math.random() - 0.5) * cs * 0.26,
            y: py + (Math.random() - 0.5) * cs * 0.16,
            vx: (Math.random() - 0.35) * cs * 0.28,
            vy: -cs * (0.45 + Math.random() * 0.45),
            gravity: -cs * 0.1,
            size: isFire ? cs * 0.11 : cs * 0.13,
            maxSize: isFire ? cs * 0.18 : cs * 0.38,
            maxLife: isFire ? 0.34 : 0.9,
            kind: isFire ? 'fire' : 'smoke',
            color: isFire ? (Math.random() < 0.5 ? '#f97316' : '#facc15') : '#1e293b',
          });
        } else if (shotState === 'sunk' && Math.random() < dt * 2.6) {
          const [gx, gy] = key.split(',').map(Number);
          const { px, py } = this.cellCenter(gx, gy);
          const isBubble = Math.random() < 0.55;
          this.spawnParticle({
            x: px + (Math.random() - 0.5) * cs * 0.42,
            y: py + (Math.random() - 0.5) * cs * 0.42,
            vx: (Math.random() - 0.5) * cs * 0.12,
            vy: -cs * (0.18 + Math.random() * 0.25),
            gravity: 0,
            size: isBubble ? 1.5 + Math.random() * 1.6 : cs * 0.12,
            maxSize: isBubble ? 3.2 : cs * 0.32,
            maxLife: isBubble ? 0.85 : 1.05,
            kind: isBubble ? 'bubble' : 'smoke',
            color: isBubble ? '#7dd3fc' : '#0f172a',
          });
        }
      });
    }

    // Update particles
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    // Update rings
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.life += dt;
      if (r.life >= r.maxLife) {
        r.active = false;
        continue;
      }
      const ease = 1 - Math.pow(1 - r.life / r.maxLife, 2.4);
      r.radius = r.maxRadius * ease;
    }
  }

  private render(): void {
    const ctx = this.ctx;
    const { width, height, marginLeft, marginTop, gridSize, cellSize } = this.metrics;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Subtle screen shake offset
    if (this.shakeTime > 0) {
      const mag = this.shakeIntensity * (this.shakeTime / 0.35);
      const sx = (Math.random() - 0.5) * 2 * mag;
      const sy = (Math.random() - 0.5) * 2 * mag;
      ctx.translate(sx, sy);
    }

    // 1. Background frame + deep ocean surface
    this.drawOceanBackground(ctx, width, height, marginLeft, marginTop, gridSize, cellSize);

    // 2. Coordinate axes: Р Е С П У Б Л И К А (top) and 10..1 (left, bottom=1)
    this.drawCoordinateAxes(ctx, marginLeft, marginTop, cellSize);

    // 3. Clip inside the 10x10 tactical ocean basin
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(marginLeft, marginTop, gridSize, gridSize, 6);
    ctx.clip();

    // Animated caustic waves + specular glints
    this.drawAnimatedWaterWaves(ctx, marginLeft, marginTop, gridSize);

    // Tactical radar grid lines & gentle scanline wave
    this.drawTacticalGrid(ctx, marginLeft, marginTop, gridSize, cellSize);

    // Placement buffer zone overlay (shows 1-cell non-touching aura around placed ships)
    if (this.state.mode === 'placement' && this.state.showPlacementBuffer) {
      this.drawPlacementBuffers(ctx, marginLeft, marginTop, cellSize);
    }

    // 4. Ships (living or sunken wrecks)
    for (const ship of this.state.ships) {
      const isSunk = this.state.sunkShipIds.has(ship.id);
      const isSelected = this.state.selectedShipId === ship.id;
      this.drawModularShip(ctx, ship, marginLeft, marginTop, cellSize, isSunk, isSelected);
    }

    // 5. Placement ghost preview (green valid / red invalid)
    if (this.state.ghostCells && this.state.ghostCells.length > 0) {
      this.drawGhostPreview(
        ctx,
        this.state.ghostCells,
        Boolean(this.state.ghostValid),
        marginLeft,
        marginTop,
        cellSize
      );
    }

    // 6. Shot markers (miss buoys, halo dots, hit craters, last-shot reticle)
    this.drawShotMarkers(ctx, marginLeft, marginTop, cellSize);

    // 7. Hover targeting reticle (Attack mode)
    if (this.state.hoverCell && this.state.mode === 'attack') {
      this.drawTargetReticle(ctx, this.state.hoverCell, marginLeft, marginTop, cellSize);
    }

    // 8. Shockwave rings
    this.drawShockRings(ctx);

    // 9. Particles (splashes, sparks, smoke, fire, bubbles)
    this.drawParticles(ctx);

    ctx.restore(); // End ocean basin clip

    // 10. Crisp metallic border around the 10x10 ocean frame
    const isAttackView = this.state.mode === 'attack' || this.state.mode === 'peek-enemy';
    ctx.strokeStyle = isAttackView ? 'rgba(16, 185, 129, 0.45)' : 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(marginLeft, marginTop, gridSize, gridSize, 6);
    ctx.stroke();

    // 11. Flying projectiles (drawn above border so shells enter from off-board)
    this.drawShells(ctx);

    // 12. Subtle explosion flash
    if (this.flashAlpha > 0.005) {
      ctx.fillStyle = `rgba(255, 185, 95, ${this.flashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }

    ctx.restore();
  }

  private drawOceanBackground(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    mx: number,
    my: number,
    gridSize: number,
    _cellSize: number
  ): void {
    // Outer bezel surface
    ctx.fillStyle = '#07111e';
    ctx.fillRect(0, 0, w, h);

    const isAttack = this.state.mode === 'attack' || this.state.mode === 'peek-enemy';
    const grad = ctx.createRadialGradient(
      mx + gridSize * 0.5,
      my + gridSize * 0.45,
      gridSize * 0.08,
      mx + gridSize * 0.5,
      my + gridSize * 0.5,
      gridSize * 0.78
    );

    if (isAttack) {
      // Deep tactical sonar abyssal teal-navy
      grad.addColorStop(0, '#0a2736');
      grad.addColorStop(0.55, '#071b29');
      grad.addColorStop(1, '#04101a');
    } else {
      // Deep oceanic steel-blue
      grad.addColorStop(0, '#0d2b45');
      grad.addColorStop(0.55, '#081d31');
      grad.addColorStop(1, '#05111e');
    }

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(mx, my, gridSize, gridSize, 6);
    ctx.fill();
  }

  private drawCoordinateAxes(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    cs: number
  ): void {
    const hover = this.state.hoverCell;
    const isAttack = this.state.mode === 'attack' || this.state.mode === 'peek-enemy';
    const activeColor = isAttack ? '#34d399' : '#38bdf8';

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Horizontal axis: Р Е С П У Б Л И К А
    const colFontSize = Math.max(10, Math.min(14, Math.round(cs * 0.36)));
    ctx.font = `700 ${colFontSize}px "Oswald", "JetBrains Mono", sans-serif`;
    for (let x = 0; x < BOARD_SIZE; x++) {
      const cx = mx + (x + 0.5) * cs;
      const cy = my - Math.max(11, cs * 0.34);
      const active = hover && hover.x === x;
      ctx.fillStyle = active ? activeColor : '#8ca3ba';
      ctx.fillText(COL_LABELS[x], cx, cy);
    }

    // Vertical axis: bottom y=9 -> 1, top y=0 -> 10
    const rowFontSize = Math.max(10, Math.min(13, Math.round(cs * 0.34)));
    ctx.font = `700 ${rowFontSize}px "JetBrains Mono", monospace`;
    for (let y = 0; y < BOARD_SIZE; y++) {
      const cx = mx - Math.max(12, cs * 0.36);
      const cy = my + (y + 0.5) * cs;
      const active = hover && hover.y === y;
      ctx.fillStyle = active ? activeColor : '#8ca3ba';
      ctx.fillText(String(getRowLabel(y)), cx, cy);
    }
  }

  private drawAnimatedWaterWaves(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    gridSize: number
  ): void {
    const t = this.time;
    const isAttack = this.state.mode === 'attack' || this.state.mode === 'peek-enemy';

    // Layer 1: Gentle diagonal ocean swell bands
    ctx.save();
    ctx.lineWidth = 1.6;
    const waveRows = 14;
    for (let i = 0; i < waveRows; i++) {
      const baseY = my + ((i + 0.5) / waveRows) * gridSize;
      ctx.beginPath();
      for (let x = 0; x <= gridSize; x += 18) {
        const phase = x * 0.022 + i * 0.9 + t * 1.15;
        const dy = Math.sin(phase) * 3.8 + Math.cos(phase * 0.6 - t * 0.7) * 2.2;
        if (x === 0) ctx.moveTo(mx + x, baseY + dy);
        else ctx.lineTo(mx + x, baseY + dy);
      }
      const alpha = 0.045 + 0.02 * Math.sin(t * 0.8 + i);
      ctx.strokeStyle = isAttack
        ? `rgba(45, 212, 191, ${alpha.toFixed(3)})`
        : `rgba(125, 211, 252, ${alpha.toFixed(3)})`;
      ctx.stroke();
    }

    // Layer 2: Soft specular sunlight/moonlight glints drifting across water
    for (let i = 0; i < 18; i++) {
      const seed = i * 73.13;
      const driftX = ((seed * 17 + t * (10 + (i % 4) * 3)) % (gridSize + 40)) - 20;
      const driftY = ((seed * 31 + Math.sin(t * 0.6 + i) * 14) % gridSize + gridSize) % gridSize;
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.9 + seed);
      const w = 10 + (i % 3) * 8;
      ctx.fillStyle = isAttack
        ? `rgba(94, 234, 212, ${(0.03 + pulse * 0.055).toFixed(3)})`
        : `rgba(186, 230, 253, ${(0.035 + pulse * 0.065).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(mx + driftX, my + driftY, w, 1.5, -0.15, 0, Math.PI * 2);
      ctx.fill();
    }

    // Layer 3: Soft sweeping radar pulse wave (periodic scanline)
    const sweepPeriod = 5.2;
    const sweepPhase = (t % sweepPeriod) / sweepPeriod;
    if (sweepPhase < 0.75) {
      const p = sweepPhase / 0.75;
      const sweepY = my + p * gridSize;
      const grad = ctx.createLinearGradient(0, sweepY - 38, 0, sweepY + 4);
      grad.addColorStop(0, 'rgba(16, 185, 129, 0)');
      grad.addColorStop(
        0.85,
        isAttack ? 'rgba(16, 185, 129, 0.075)' : 'rgba(56, 189, 248, 0.055)'
      );
      grad.addColorStop(1, isAttack ? 'rgba(52, 211, 153, 0.16)' : 'rgba(125, 211, 252, 0.12)');
      ctx.fillStyle = grad;
      ctx.fillRect(mx, sweepY - 38, gridSize, 42);
    }

    ctx.restore();
  }

  private drawTacticalGrid(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    gridSize: number,
    cs: number
  ): void {
    const isAttack = this.state.mode === 'attack' || this.state.mode === 'peek-enemy';
    ctx.strokeStyle = isAttack ? 'rgba(52, 211, 153, 0.13)' : 'rgba(125, 211, 252, 0.13)';
    ctx.lineWidth = 1;

    ctx.beginPath();
    for (let i = 1; i < BOARD_SIZE; i++) {
      const x = Math.round(mx + i * cs) + 0.5;
      const y = Math.round(my + i * cs) + 0.5;
      ctx.moveTo(x, my);
      ctx.lineTo(x, my + gridSize);
      ctx.moveTo(mx, y);
      ctx.lineTo(mx + gridSize, y);
    }
    ctx.stroke();

    // Subtle crosshair ticks at grid intersections
    ctx.fillStyle = isAttack ? 'rgba(52, 211, 153, 0.22)' : 'rgba(125, 211, 252, 0.2)';
    for (let gx = 1; gx < BOARD_SIZE; gx++) {
      for (let gy = 1; gy < BOARD_SIZE; gy++) {
        ctx.fillRect(mx + gx * cs - 1, my + gy * cs - 1, 2, 2);
      }
    }
  }

  private drawPlacementBuffers(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    cs: number
  ): void {
    const occupied = new Set<string>();
    const buffer = new Set<string>();

    for (const ship of this.state.ships) {
      if (ship.id === this.state.selectedShipId) continue;
      for (const c of ship.cells) {
        occupied.add(cellKey(c.x, c.y));
      }
      for (const c of ship.cells) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const nx = c.x + dx;
            const ny = c.y + dy;
            if (nx >= 0 && nx < BOARD_SIZE && ny >= 0 && ny < BOARD_SIZE) {
              const k = cellKey(nx, ny);
              if (!occupied.has(k)) buffer.add(k);
            }
          }
        }
      }
    }

    ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
    buffer.forEach((k) => {
      const [x, y] = k.split(',').map(Number);
      ctx.fillRect(mx + x * cs + 2, my + y * cs + 2, cs - 4, cs - 4);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.beginPath();
      ctx.arc(mx + (x + 0.5) * cs, my + (y + 0.5) * cs, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
    });
  }

  /**
   * Seamless modular naval warship renderer.
   * Analyzes 4-way connectivity (N/E/S/W) for every deck cell so straight, L-shaped,
   * Z-shaped, U-shaped, T-shaped, and custom-drawn ships merge into a unified armored warship!
   */
  private drawModularShip(
    ctx: CanvasRenderingContext2D,
    ship: Ship,
    mx: number,
    my: number,
    cs: number,
    isSunk: boolean,
    isSelected: boolean
  ): void {
    const cellSet = new Set(ship.cells.map((c) => cellKey(c.x, c.y)));
    const pad = cs * 0.14;
    const hullW = cs - pad * 2;
    const t = this.time;

    const getNeighbors = (c: Coord) => ({
      n: cellSet.has(cellKey(c.x, c.y - 1)),
      s: cellSet.has(cellKey(c.x, c.y + 1)),
      w: cellSet.has(cellKey(c.x - 1, c.y)),
      e: cellSet.has(cellKey(c.x + 1, c.y)),
    });

    ctx.save();

    // Sunk ship oil slick beneath hull
    if (isSunk) {
      for (const c of ship.cells) {
        const cx = mx + (c.x + 0.5) * cs;
        const cy = my + (c.y + 0.5) * cs;
        const oilGrad = ctx.createRadialGradient(cx, cy, cs * 0.1, cx, cy, cs * 0.78);
        oilGrad.addColorStop(0, 'rgba(15, 23, 42, 0.72)');
        oilGrad.addColorStop(0.55, 'rgba(30, 41, 59, 0.35)');
        oilGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
        ctx.fillStyle = oilGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.78, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Layer 1: Animated white water wake foam & drop shadow around hull
    const wakePulse = 0.85 + 0.15 * Math.sin(t * 2.4 + ship.cells[0].x);
    for (const c of ship.cells) {
      const cx = mx + (c.x + 0.5) * cs;
      const cy = my + (c.y + 0.5) * cs;
      const nb = getNeighbors(c);

      // Gentle frothy wake halo
      if (!isSunk) {
        ctx.fillStyle = `rgba(186, 230, 253, ${(0.14 * wakePulse).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * (0.48 + 0.04 * wakePulse), 0, Math.PI * 2);
        ctx.fill();
      }

      // Drop shadow on water
      ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.beginPath();
      ctx.roundRect(mx + c.x * cs + pad + 2, my + c.y * cs + pad + 3, hullW, hullW, cs * 0.18);
      ctx.fill();

      // Bridge shadow connections
      if (nb.e) {
        ctx.fillRect(mx + (c.x + 0.5) * cs + 2, my + c.y * cs + pad + 3, cs, hullW);
      }
      if (nb.s) {
        ctx.fillRect(mx + c.x * cs + pad + 2, my + (c.y + 0.5) * cs + 3, hullW, cs);
      }
    }

    // Selected ship outer tactical glow in placement mode
    if (isSelected) {
      ctx.save();
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
      ctx.lineWidth = 2;
      for (const c of ship.cells) {
        ctx.beginPath();
        ctx.roundRect(mx + c.x * cs + pad - 2, my + c.y * cs + pad - 2, hullW + 4, hullW + 4, cs * 0.22);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Layer 2: Continuous beveled armor hull
    const hullBase = isSunk ? '#1c2430' : '#475e75';
    const hullLight = isSunk ? '#293342' : '#7089a3';
    const hullEdge = isSunk ? '#0f172a' : '#253547';
    const deckColor = isSunk ? '#161c26' : '#334659';

    // First draw connecting corridors so bent/straight segments fuse seamlessly
    ctx.fillStyle = hullBase;
    for (const c of ship.cells) {
      const nb = getNeighbors(c);
      const x0 = mx + c.x * cs;
      const y0 = my + c.y * cs;
      if (nb.e) {
        ctx.fillRect(x0 + cs * 0.48, y0 + pad, cs * 0.56, hullW);
      }
      if (nb.s) {
        ctx.fillRect(x0 + pad, y0 + cs * 0.48, hullW, cs * 0.56);
      }
    }

    // Draw each cell hull cap (pointed bow/stern for ends, sleek hull for patrol boat, armored pivot for corners)
    for (const c of ship.cells) {
      const nb = getNeighbors(c);
      const count = (nb.n ? 1 : 0) + (nb.s ? 1 : 0) + (nb.e ? 1 : 0) + (nb.w ? 1 : 0);
      const x0 = mx + c.x * cs;
      const y0 = my + c.y * cs;
      const cx = x0 + cs * 0.5;
      const cy = y0 + cs * 0.5;

      const grad = ctx.createLinearGradient(x0, y0, x0 + cs, y0 + cs);
      grad.addColorStop(0, hullLight);
      grad.addColorStop(0.55, hullBase);
      grad.addColorStop(1, hullEdge);
      ctx.fillStyle = grad;

      if (count === 0) {
        // 1-cell Patrol Boat (sleek diamond-pointed cutter)
        ctx.beginPath();
        ctx.moveTo(x0 + cs * 0.88, cy);
        ctx.quadraticCurveTo(x0 + cs * 0.65, y0 + pad, x0 + cs * 0.24, y0 + pad + 1);
        ctx.lineTo(x0 + cs * 0.14, y0 + cs * 0.28);
        ctx.lineTo(x0 + cs * 0.14, y0 + cs * 0.72);
        ctx.lineTo(x0 + cs * 0.24, y0 + cs - pad - 1);
        ctx.quadraticCurveTo(x0 + cs * 0.65, y0 + cs - pad, x0 + cs * 0.88, cy);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = isSunk ? '#0b1018' : '#94b0cc';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      } else if (count === 1) {
        // End-cap (bow or stern pointing away from single neighbor)
        ctx.save();
        ctx.translate(cx, cy);
        let angle = 0;
        if (nb.w) angle = 0; // points East
        else if (nb.e) angle = Math.PI; // points West
        else if (nb.n) angle = Math.PI / 2; // points South
        else if (nb.s) angle = -Math.PI / 2; // points North
        ctx.rotate(angle);

        const half = hullW / 2;
        ctx.beginPath();
        ctx.moveTo(-cs * 0.5, -half);
        ctx.lineTo(cs * 0.08, -half);
        ctx.quadraticCurveTo(cs * 0.36, -half * 0.75, cs * 0.42, 0);
        ctx.quadraticCurveTo(cs * 0.36, half * 0.75, cs * 0.08, half);
        ctx.lineTo(-cs * 0.5, half);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = isSunk ? '#0f172a' : 'rgba(186, 214, 240, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      } else {
        // Middle straight or articulated bend/junction
        const isBend = (nb.n || nb.s) && (nb.e || nb.w);
        ctx.beginPath();
        ctx.roundRect(x0 + pad, y0 + pad, hullW, hullW, isBend ? cs * 0.24 : cs * 0.06);
        ctx.fill();
      }
    }

    // Layer 3: Inner armored deck plates, armored pivot joints, turrets, radar masts
    const innerPad = cs * 0.24;
    const innerW = cs - innerPad * 2;

    // Inner deck connectors
    ctx.fillStyle = deckColor;
    for (const c of ship.cells) {
      const nb = getNeighbors(c);
      const x0 = mx + c.x * cs;
      const y0 = my + c.y * cs;
      if (nb.e) {
        ctx.fillRect(x0 + cs * 0.45, y0 + innerPad, cs * 0.6, innerW);
      }
      if (nb.s) {
        ctx.fillRect(x0 + innerPad, y0 + cs * 0.45, innerW, cs * 0.6);
      }
    }

    // Per-cell deck superstructure & weaponry
    ship.cells.forEach((c, idx) => {
      const nb = getNeighbors(c);
      const count = (nb.n ? 1 : 0) + (nb.s ? 1 : 0) + (nb.e ? 1 : 0) + (nb.w ? 1 : 0);
      const isBend = (nb.n || nb.s) && (nb.e || nb.w);
      const x0 = mx + c.x * cs;
      const y0 = my + c.y * cs;
      const cx = x0 + cs * 0.5;
      const cy = y0 + cs * 0.5;

      // Inner deck recess
      if (count >= 1) {
        ctx.fillStyle = deckColor;
        ctx.beginPath();
        ctx.roundRect(x0 + innerPad, y0 + innerPad, innerW, innerW, cs * 0.12);
        ctx.fill();
      }

      if (isBend) {
        // Articulated armored bend-joint turret ring (makes bent ships look intentionally engineered!)
        ctx.fillStyle = isSunk ? '#1e293b' : '#526b84';
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.28, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isSunk ? '#0f172a' : '#94b8d8';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Central armored command dome
        ctx.fillStyle = isSunk ? '#0f172a' : '#2c3f52';
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.14, 0, Math.PI * 2);
        ctx.fill();
      } else if (idx === Math.floor(ship.cells.length / 2)) {
        // Command bridge + rotating radar mast
        ctx.fillStyle = isSunk ? '#1e293b' : '#647d96';
        ctx.beginPath();
        ctx.roundRect(cx - cs * 0.18, cy - cs * 0.16, cs * 0.36, cs * 0.32, 3);
        ctx.fill();
        ctx.strokeStyle = isSunk ? '#0f172a' : '#cbd5e1';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        // Slowly spinning radar bar (only if alive)
        if (!isSunk) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(t * 2.1 + ship.size);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(-cs * 0.13, 0);
          ctx.lineTo(cs * 0.13, 0);
          ctx.stroke();
          ctx.restore();
        }
      } else if (count === 1) {
        // Gun turret with twin barrels pointing outward
        let barrelAngle = 0;
        if (nb.w) barrelAngle = 0;
        else if (nb.e) barrelAngle = Math.PI;
        else if (nb.n) barrelAngle = Math.PI / 2;
        else if (nb.s) barrelAngle = -Math.PI / 2;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(barrelAngle);

        // Twin gun barrels
        ctx.strokeStyle = isSunk ? '#334155' : '#cbd5e1';
        ctx.lineWidth = Math.max(1.2, cs * 0.055);
        ctx.beginPath();
        ctx.moveTo(0, -cs * 0.045);
        ctx.lineTo(cs * 0.27, -cs * 0.045);
        ctx.moveTo(0, cs * 0.045);
        ctx.lineTo(cs * 0.27, cs * 0.045);
        ctx.stroke();

        // Turret housing
        ctx.fillStyle = isSunk ? '#1e293b' : '#7e97b0';
        ctx.beginPath();
        ctx.arc(0, 0, cs * 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isSunk ? '#0f172a' : '#1e293b';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      } else if (ship.size === 4 && idx === ship.cells.length - 1) {
        // Helipad circle on battleship
        ctx.strokeStyle = isSunk ? 'rgba(100,116,139,0.35)' : 'rgba(250, 204, 21, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.17, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // Deck hatch / reinforcement plate
        ctx.fillStyle = isSunk ? '#0f172a' : '#4a627a';
        ctx.fillRect(cx - cs * 0.1, cy - cs * 0.1, cs * 0.2, cs * 0.2);
      }

      // Navigation bow light on alive ships
      if (!isSunk && idx === 0) {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1.3, cs * 0.045), 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Subtle submerged water wash over sunk ships
    if (isSunk) {
      ctx.fillStyle = 'rgba(14, 42, 66, 0.36)';
      for (const c of ship.cells) {
        ctx.fillRect(mx + c.x * cs + pad * 0.7, my + c.y * cs + pad * 0.7, hullW + pad * 0.6, hullW + pad * 0.6);
      }
    }

    ctx.restore();
  }

  private drawGhostPreview(
    ctx: CanvasRenderingContext2D,
    cells: Coord[],
    valid: boolean,
    mx: number,
    my: number,
    cs: number
  ): void {
    const fill = valid ? 'rgba(16, 185, 129, 0.32)' : 'rgba(239, 68, 68, 0.36)';
    const stroke = valid ? '#34d399' : '#f87171';

    ctx.save();
    for (const c of cells) {
      if (c.x < 0 || c.x >= BOARD_SIZE || c.y < 0 || c.y >= BOARD_SIZE) continue;
      const x = mx + c.x * cs + 2;
      const y = my + c.y * cs + 2;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.roundRect(x, y, cs - 4, cs - 4, 5);
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawShotMarkers(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    cs: number
  ): void {
    const t = this.time;

    this.state.shots.forEach((shotState, key) => {
      const [gx, gy] = key.split(',').map(Number);
      const cx = mx + (gx + 0.5) * cs;
      const cy = my + (gy + 0.5) * cs;

      if (shotState === 'miss') {
        // Floating tactical sonar miss buoy + gentle ripple
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 197, 235, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * (0.24 + 0.03 * Math.sin(t * 2 + gx + gy)), 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#bae6fd';
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(2.6, cs * 0.095), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (shotState === 'halo') {
        // Animated auto-marked buffer dot around sunk ship
        const pop = this.haloPops.get(key);
        let scale = 1;
        if (pop) {
          const age = t - pop.bornAt;
          if (age < 0) return;
          scale = age < 0.25 ? Math.min(1.25, (age / 0.25) * 1.25) : Math.max(1, 1.25 - (age - 0.25) * 1.2);
        }

        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(scale, scale);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.52)';
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2, cs * 0.075), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, cs * 0.17, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (shotState === 'hit') {
        // Burning hull breach crater + pulsing crimson target cross
        ctx.save();
        const glow = 0.65 + 0.35 * Math.sin(t * 7 + gx * 2 + gy);
        const rad = ctx.createRadialGradient(cx, cy, 1, cx, cy, cs * 0.42);
        rad.addColorStop(0, `rgba(254, 240, 138, ${(0.85 * glow).toFixed(2)})`);
        rad.addColorStop(0.4, `rgba(249, 115, 22, ${(0.75 * glow).toFixed(2)})`);
        rad.addColorStop(0.75, 'rgba(220, 38, 38, 0.32)');
        rad.addColorStop(1, 'rgba(220, 38, 38, 0)');
        ctx.fillStyle = rad;
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.42, 0, Math.PI * 2);
        ctx.fill();

        // Charred breach ring
        ctx.fillStyle = '#18181b';
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.16, 0, Math.PI * 2);
        ctx.fill();

        // Inner glowing ember core
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc(cx, cy, cs * (0.08 + 0.025 * glow), 0, Math.PI * 2);
        ctx.fill();

        // Crisp tactical X marker
        const arm = cs * 0.26;
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - arm, cy - arm);
        ctx.lineTo(cx + arm, cy + arm);
        ctx.moveTo(cx + arm, cy - arm);
        ctx.lineTo(cx - arm, cy + arm);
        ctx.stroke();
        ctx.restore();
      } else if (shotState === 'sunk') {
        // Smoldering dark X crater over sunken ship hull
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
        ctx.beginPath();
        ctx.arc(cx, cy, cs * 0.16, 0, Math.PI * 2);
        ctx.fill();

        const arm = cs * 0.21;
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.72)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(cx - arm, cy - arm);
        ctx.lineTo(cx + arm, cy + arm);
        ctx.moveTo(cx + arm, cy - arm);
        ctx.lineTo(cx - arm, cy + arm);
        ctx.stroke();
        ctx.restore();
      }
    });

    // Highlight latest shot with crisp corner brackets
    if (this.state.lastShotCell) {
      const { x, y } = this.state.lastShotCell;
      const x0 = mx + x * cs + 2;
      const y0 = my + y * cs + 2;
      const s = cs - 4;
      const b = Math.max(5, cs * 0.22);

      ctx.save();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(x0, y0 + b);
      ctx.lineTo(x0, y0);
      ctx.lineTo(x0 + b, y0);
      // Top-right
      ctx.moveTo(x0 + s - b, y0);
      ctx.lineTo(x0 + s, y0);
      ctx.lineTo(x0 + s, y0 + b);
      // Bottom-right
      ctx.moveTo(x0 + s, y0 + s - b);
      ctx.lineTo(x0 + s, y0 + s);
      ctx.lineTo(x0 + s - b, y0 + s);
      // Bottom-left
      ctx.moveTo(x0 + b, y0 + s);
      ctx.lineTo(x0, y0 + s);
      ctx.lineTo(x0, y0 + s - b);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawTargetReticle(
    ctx: CanvasRenderingContext2D,
    cell: Coord,
    mx: number,
    my: number,
    cs: number
  ): void {
    const key = cellKey(cell.x, cell.y);
    const alreadyShot = this.state.shots.has(key);
    const cx = mx + (cell.x + 0.5) * cs;
    const cy = my + (cell.y + 0.5) * cs;

    ctx.save();
    // Subtle row/column guide highlight
    ctx.fillStyle = alreadyShot ? 'rgba(239, 68, 68, 0.06)' : 'rgba(52, 211, 153, 0.065)';
    ctx.fillRect(mx + cell.x * cs, my, cs, cs * BOARD_SIZE);
    ctx.fillRect(mx, my + cell.y * cs, cs * BOARD_SIZE, cs);

    // Cell target lock
    ctx.fillStyle = alreadyShot ? 'rgba(239, 68, 68, 0.16)' : 'rgba(16, 185, 129, 0.2)';
    ctx.fillRect(mx + cell.x * cs + 1, my + cell.y * cs + 1, cs - 2, cs - 2);

    ctx.strokeStyle = alreadyShot ? '#f87171' : '#34d399';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(cx, cy, cs * 0.32, 0, Math.PI * 2);
    ctx.stroke();

    // Crosshair lines
    ctx.beginPath();
    ctx.moveTo(cx - cs * 0.42, cy);
    ctx.lineTo(cx - cs * 0.18, cy);
    ctx.moveTo(cx + cs * 0.18, cy);
    ctx.lineTo(cx + cs * 0.42, cy);
    ctx.moveTo(cx, cy - cs * 0.42);
    ctx.lineTo(cx, cy - cs * 0.18);
    ctx.moveTo(cx, cy + cs * 0.18);
    ctx.lineTo(cx, cy + cs * 0.42);
    ctx.stroke();
    ctx.restore();
  }

  private drawShockRings(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      const alpha = Math.max(0, 1 - r.life / r.maxLife);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.lineWidth * (0.5 + 0.5 * alpha);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      const progress = p.life / p.maxLife;
      const alpha = 1 - progress;

      if (p.kind === 'smoke' || p.kind === 'trail') {
        const radius = p.size + (p.maxSize - p.size) * progress;
        ctx.globalAlpha = alpha * (p.kind === 'smoke' ? 0.55 : 0.42);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'fire') {
        const radius = p.size + (p.maxSize - p.size) * progress * 0.6;
        ctx.globalAlpha = alpha * 0.85;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'bubble') {
        ctx.globalAlpha = alpha * 0.65;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawShells(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const s of this.shells) {
      const t = Math.min(1, s.progress);
      const x = s.startX + (s.targetX - s.startX) * t;
      const y = s.startY + (s.targetY - s.startY) * t - Math.sin(t * Math.PI) * s.arcHeight;

      // Glowing incandescent shell head
      const glow = ctx.createRadialGradient(x, y, 1, x, y, 14);
      glow.addColorStop(0, '#ffffff');
      glow.addColorStop(0.35, '#fde047');
      glow.addColorStop(0.7, 'rgba(249, 115, 22, 0.6)');
      glow.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
