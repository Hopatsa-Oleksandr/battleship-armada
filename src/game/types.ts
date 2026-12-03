export const BOARD_SIZE = 10;

// Exact horizontal axis letters (x = 0..9, left to right)
export const COL_LABELS = ['Р', 'Е', 'С', 'П', 'У', 'Б', 'Л', 'И', 'К', 'А'] as const;

// Vertical axis: bottom row (y = 9) is 1, top row (y = 0) is 10
export function getRowLabel(y: number): number {
  return BOARD_SIZE - y;
}

export function formatCoord(x: number, y: number): string {
  const col = COL_LABELS[x] ?? '?';
  const row = getRowLabel(y);
  return `${col}-${row}`;
}

export function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

export interface Coord {
  x: number;
  y: number;
}

export type FleetRuleMode = 'bendable' | 'classic';
export type GameMode = 'ai' | 'online';
export type PlayerRole = 'host' | 'guest';

export type AppScreen = 'lobby' | 'placement' | 'battle';

export interface ShipTemplate {
  id: string;
  size: number;
  name: string;
}

export const FLEET_TEMPLATES: ShipTemplate[] = [
  { id: 'bb-1', size: 4, name: 'Линкор' },
  { id: 'ca-1', size: 3, name: 'Крейсер' },
  { id: 'ca-2', size: 3, name: 'Крейсер' },
  { id: 'dd-1', size: 2, name: 'Эсминец' },
  { id: 'dd-2', size: 2, name: 'Эсминец' },
  { id: 'dd-3', size: 2, name: 'Эсминец' },
  { id: 'pt-1', size: 1, name: 'Катер' },
  { id: 'pt-2', size: 1, name: 'Катер' },
  { id: 'pt-3', size: 1, name: 'Катер' },
  { id: 'pt-4', size: 1, name: 'Катер' },
];

export interface Ship {
  id: string;
  size: number;
  name: string;
  cells: Coord[];
}

export type CellShotState = 'unknown' | 'miss' | 'hit' | 'sunk' | 'halo';

export type ShotResult = 'MISS' | 'HIT' | 'SUNK';

export interface ShotRecord {
  x: number;
  y: number;
  result: ShotResult;
  by: 'me' | 'opponent';
  timestamp: number;
  sunkShipName?: string;
}

export type ReactionId =
  | 'oops'
  | 'like'
  | 'mindblown'
  | 'shock'
  | 'unfair'
  | 'lucky'
  | 'bullseye'
  | 'congrats'
  | 'laugh';

export interface ReactionDefinition {
  id: ReactionId;
  emoji: string;
  label: string;
  accent: string;
  glow: string;
  soundType: 'comic' | 'positive' | 'wow' | 'drama' | 'grumble' | 'sparkle' | 'hit' | 'fanfare' | 'laugh';
}

export const REACTIONS: ReactionDefinition[] = [
  {
    id: 'oops',
    emoji: '🤦‍♂️',
    label: 'Ой, блин',
    accent: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.35)',
    soundType: 'comic',
  },
  {
    id: 'like',
    emoji: '👍',
    label: 'Лайк',
    accent: '#10b981',
    glow: 'rgba(16, 185, 129, 0.35)',
    soundType: 'positive',
  },
  {
    id: 'mindblown',
    emoji: '🤯',
    label: 'Ну даёшь',
    accent: '#f97316',
    glow: 'rgba(249, 115, 22, 0.35)',
    soundType: 'wow',
  },
  {
    id: 'shock',
    emoji: '😱',
    label: 'Неожиданно',
    accent: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.35)',
    soundType: 'drama',
  },
  {
    id: 'unfair',
    emoji: '😤',
    label: 'Нечестно',
    accent: '#ef4444',
    glow: 'rgba(239, 68, 68, 0.35)',
    soundType: 'grumble',
  },
  {
    id: 'lucky',
    emoji: '🍀',
    label: 'Повезло',
    accent: '#22c55e',
    glow: 'rgba(34, 197, 94, 0.35)',
    soundType: 'sparkle',
  },
  {
    id: 'bullseye',
    emoji: '🎯',
    label: 'Попал',
    accent: '#f43f5e',
    glow: 'rgba(244, 63, 94, 0.35)',
    soundType: 'hit',
  },
  {
    id: 'congrats',
    emoji: '🎉',
    label: 'Поздравляю',
    accent: '#eab308',
    glow: 'rgba(234, 179, 8, 0.35)',
    soundType: 'fanfare',
  },
  {
    id: 'laugh',
    emoji: '😂',
    label: 'Смеюсь',
    accent: '#34d399',
    glow: 'rgba(52, 211, 153, 0.35)',
    soundType: 'laugh',
  },
];

export interface ActiveReaction {
  uid: string;
  reactionId: ReactionId;
  senderName: string;
  isMe: boolean;
  timestamp: number;
}

export interface BattleStats {
  myShots: number;
  myHits: number;
  mySunkShips: number;
  enemyShots: number;
  enemyHits: number;
  enemySunkShips: number;
}

// Network protocol packets (Strict Fog-of-War: fleets are NEVER sent until gameOver)
export type NetPacket =
  | {
      type: 'HELLO';
      playerName: string;
      ruleMode?: FleetRuleMode;
    }
  | {
      type: 'READY';
      ready: boolean;
    }
  | {
      type: 'FIRE';
      x: number;
      y: number;
      shotId: string;
    }
  | {
      type: 'FIRE_RESULT';
      x: number;
      y: number;
      shotId: string;
      result: ShotResult;
      sunkShip?: Ship;
      gameOver?: boolean;
      allShips?: Ship[];
    }
  | {
      type: 'REVEAL_FLEET';
      allShips: Ship[];
    }
  | {
      type: 'REACTION';
      reactionId: ReactionId;
      senderName: string;
      timestamp: number;
    }
  | {
      type: 'PTT_STATE';
      active: boolean;
    }
  | {
      type: 'REMATCH_REQUEST';
    }
  | {
      type: 'REMATCH_ACCEPT';
      ruleMode: FleetRuleMode;
    }
  | {
      type: 'PING';
      t: number;
    }
  | {
      type: 'PONG';
      t: number;
    }
    | {
      type: 'SYNC_STATE';
      screen: AppScreen;
      ruleMode: FleetRuleMode;
      ready: boolean;
      enemyShotsOnMe: [string, CellShotState][];
      mySunkShips: Ship[];
      isHostTurn?: boolean;
    };
