import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActiveReaction,
  AppScreen,
  BattleStats,
  CellShotState,
  FLEET_TEMPLATES,
  FleetRuleMode,
  GameMode,
  NetPacket,
  PlayerRole,
  ReactionId,
  Ship,
  ShotRecord,
  ShotResult,
  cellKey,
} from './game/types';
import {
  autoPlaceFleet,
  countRemainingShips,
  evaluateShot,
  getShipHaloCells,
} from './game/rules';
import { TacticalAI } from './game/ai';
import { soundEngine } from './game/sound';
import { MicStatus, NetworkStatus, networkManager } from './game/network';
import { keepAliveManager } from './game/keepAlive';
import { Lobby, SavedBattleSummary } from './components/Lobby';
import { ShipPlacement } from './components/ShipPlacement';
import { BattleBoardBridge, BattleScreen } from './components/BattleScreen';
import { GameOverModal } from './components/GameOverModal';

const MISS_PAUSE_MS = 1100;
const FLIP_HALF_MS = 240;
const SESSION_STORAGE_KEY = 'armada_online_session_v1';
const SESSION_TTL_MS = 45 * 60 * 1000; // 45 минут

const INITIAL_STATS: BattleStats = {
  myShots: 0,
  myHits: 0,
  mySunkShips: 0,
  enemyShots: 0,
  enemyHits: 0,
  enemySunkShips: 0,
};

interface PersistedSession {
  roomCode: string;
  role: PlayerRole;
  ruleMode: FleetRuleMode;
  playerName: string;
  opponentName: string;
  myShips: Ship[];
  enemySunkShips: Ship[];
  myShotsOnEnemy: [string, CellShotState][];
  enemyShotsOnMe: [string, CellShotState][];
  isMyTurn: boolean;
  stats: BattleStats;
  savedAt: number;
}

const loadPersistedSession = (): PersistedSession | null => {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (!parsed?.roomCode || !parsed?.myShips?.length) return null;
    if (Date.now() - (parsed.savedAt || 0) > SESSION_TTL_MS) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const clearPersistedSession = (): void => {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
};

export default function App() {
  const [screen, setScreen] = useState<AppScreen>('lobby');
  const [playerName, setPlayerName] = useState<string>('Капитан');
  const [opponentName, setOpponentName] = useState<string>('Адмирал ИИ');
  const [gameMode, setGameMode] = useState<GameMode>('ai');
  const [ruleMode, setRuleMode] = useState<FleetRuleMode>('bendable');
  const [role, setRole] = useState<PlayerRole>('host');

  // Network & Audio states
  const [networkStatus, setNetworkStatus] = useState<NetworkStatus>('idle');
  const [networkMessage, setNetworkMessage] = useState<string>('');
  const [roomCode, setRoomCode] = useState<string>('');
  const [micStatus, setMicStatus] = useState<MicStatus>('idle');
  const [localPttActive, setLocalPttActive] = useState<boolean>(false);
  const [remotePttActive, setRemotePttActive] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [oceanEnabled, setOceanEnabled] = useState<boolean>(true);
  const [disconnectBanner, setDisconnectBanner] = useState<string | null>(null);
  const [savedSession, setSavedSession] = useState<SavedBattleSummary | null>(null);

  // Placement readiness
  const [myReady, setMyReady] = useState<boolean>(false);
  const [opponentReady, setOpponentReady] = useState<boolean>(false);

  // Battle state
  const [myShips, setMyShips] = useState<Ship[]>([]);
  const [enemyShipsRevealed, setEnemyShipsRevealed] = useState<Ship[]>([]);
  const [enemySunkShips, setEnemySunkShips] = useState<Ship[]>([]);
  const [myShotsOnEnemy, setMyShotsOnEnemy] = useState(() => new Map<string, CellShotState>());
const [enemyShotsOnMe, setEnemyShotsOnMe] = useState(() => new Map<string, CellShotState>());
  const [isMyTurn, setIsMyTurn] = useState<boolean>(true);
  const [displayedBoard, setDisplayedBoard] = useState<'attack' | 'defense'>('attack');
  const [isFlipping, setIsFlipping] = useState<boolean>(false);
  const [inputLocked, setInputLocked] = useState<boolean>(false);
  const [lastShot, setLastShot] = useState<ShotRecord | null>(null);
  const [stats, setStats] = useState<BattleStats>(INITIAL_STATS);
  const [gameOver, setGameOver] = useState<{ victory: boolean } | null>(null);
  const [rematchState, setRematchState] = useState<'idle' | 'requested' | 'opponent_requested'>(
    'idle'
  );

  // Quick Reactions
  const [activeReaction, setActiveReaction] = useState<ActiveReaction | null>(null);
  const [reactionCooldownEnd, setReactionCooldownEnd] = useState<number>(0);

  // Mutable refs for real-time callbacks without stale closures
  const bridgeRef = useRef<BattleBoardBridge | null>(null);
  const aiRef = useRef<TacticalAI>(new TacticalAI('bendable'));
  const aiShipsRef = useRef<Ship[]>([]);
  const myShipsRef = useRef<Ship[]>([]);
  const myShotsMapRef = useRef(new Map<string, CellShotState>());
const enemyShotsMapRef = useRef(new Map<string, CellShotState>());
  const myHitsOnEnemySetRef = useRef<Set<string>>(new Set());
  const enemyHitsOnMeSetRef = useRef<Set<string>>(new Set());
  const pendingTimersRef = useRef<number[]>([]);
  const reactionTimerRef = useRef<number | null>(null);

  const gameModeRef = useRef<GameMode>(gameMode);
  const ruleModeRef = useRef<FleetRuleMode>(ruleMode);
  const roleRef = useRef<PlayerRole>(role);
  const playerNameRef = useRef<string>(playerName);
  const opponentNameRef = useRef<string>(opponentName);
  const myReadyRef = useRef<boolean>(myReady);
  const opponentReadyRef = useRef<boolean>(opponentReady);
  const rematchStateRef = useRef(rematchState);
  const screenRef = useRef<AppScreen>(screen);
  const gameOverRef = useRef(gameOver);
  const isMyTurnRef = useRef<boolean>(isMyTurn);

  const pendingOnlineShotRef = useRef<{
    shotId: string;
    x: number;
    y: number;
    shellLanded: boolean;
    packet?: Extract<NetPacket, { type: 'FIRE_RESULT' }>;
  } | null>(null);

  useEffect(() => {
    gameModeRef.current = gameMode;
  }, [gameMode]);
  useEffect(() => {
    ruleModeRef.current = ruleMode;
  }, [ruleMode]);
  useEffect(() => {
    roleRef.current = role;
  }, [role]);
  useEffect(() => {
    playerNameRef.current = playerName.trim() || 'Капитан';
  }, [playerName]);
  useEffect(() => {
    opponentNameRef.current = opponentName;
  }, [opponentName]);
  useEffect(() => {
    myReadyRef.current = myReady;
  }, [myReady]);
  useEffect(() => {
    opponentReadyRef.current = opponentReady;
  }, [opponentReady]);
  useEffect(() => {
    rematchStateRef.current = rematchState;
  }, [rematchState]);
  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);
  useEffect(() => {
    gameOverRef.current = gameOver;
  }, [gameOver]);
  useEffect(() => {
    isMyTurnRef.current = isMyTurn;
  }, [isMyTurn]);

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      pendingTimersRef.current = pendingTimersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    pendingTimersRef.current.push(id);
    return id;
  }, []);

  const clearAllTimers = useCallback(() => {
    for (const id of pendingTimersRef.current) {
      window.clearTimeout(id);
    }
    pendingTimersRef.current = [];
  }, []);

  // Persist active online battle to localStorage after every state change
  useEffect(() => {
    if (gameMode === 'online' && screen === 'battle' && !gameOver && roomCode && myShips.length > 0) {
      const payload: PersistedSession = {
        roomCode,
        role,
        ruleMode,
        playerName: playerName.trim() || 'Капитан',
        opponentName,
        myShips,
        enemySunkShips,
        myShotsOnEnemy: Array.from(myShotsOnEnemy.entries()),
        enemyShotsOnMe: Array.from(enemyShotsOnMe.entries()),
        isMyTurn,
        stats,
        savedAt: Date.now(),
      };
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    } else if (gameOver) {
      clearPersistedSession();
      setSavedSession(null);
    }
  }, [
    gameMode,
    screen,
    gameOver,
    roomCode,
    role,
    ruleMode,
    playerName,
    opponentName,
    myShips,
    enemySunkShips,
    myShotsOnEnemy,
    enemyShotsOnMe,
    isMyTurn,
    stats,
  ]);

  // Manage Wake Lock & iframe KeepAlive during active gameplay/lobby wait
  useEffect(() => {
    if (
      screen !== 'lobby' ||
      networkStatus === 'waiting' ||
      networkStatus === 'connected' ||
      networkStatus === 'reconnecting'
    ) {
      keepAliveManager.start();
    } else {
      keepAliveManager.stop();
    }
  }, [screen, networkStatus]);

  useEffect(() => {
    return () => {
      clearAllTimers();
      if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
      keepAliveManager.stop();
      networkManager.disposeAll();
    };
  }, [clearAllTimers]);

  // Send authoritative local battle/placement state after reconnect (strict fog of war)
  const sendSyncPacket = useCallback(() => {
    const sunkMine = myShipsRef.current.filter((ship) =>
      ship.cells.every((c) => enemyHitsOnMeSetRef.current.has(cellKey(c.x, c.y)))
    );

    networkManager.send({
      type: 'SYNC_STATE',
      screen: screenRef.current,
      ruleMode: ruleModeRef.current,
      ready: myReadyRef.current,
      enemyShotsOnMe: Array.from(enemyShotsMapRef.current.entries()),
      mySunkShips: sunkMine,
      isHostTurn:
        roleRef.current === 'host' ? isMyTurnRef.current : undefined,
    });
  }, []);

  const displayReaction = useCallback(
    (reactionId: ReactionId, senderName: string, isMe: boolean) => {
      soundEngine.playReaction(reactionId);
      setActiveReaction({
        uid: `${Date.now()}-${Math.random()}`,
        reactionId,
        senderName,
        isMe,
        timestamp: Date.now(),
      });
      if (reactionTimerRef.current !== null) {
        window.clearTimeout(reactionTimerRef.current);
      }
      reactionTimerRef.current = window.setTimeout(() => {
        setActiveReaction(null);
      }, 2800);
    },
    []
  );

  const flipBoardTo = useCallback(
    (target: 'attack' | 'defense', afterFlip?: () => void) => {
      setIsFlipping(true);
      scheduleTimeout(() => {
        bridgeRef.current?.clearTransientVfx();
        setDisplayedBoard(target);
        setIsMyTurn(target === 'attack');
        isMyTurnRef.current = target === 'attack';
        scheduleTimeout(() => {
          setIsFlipping(false);
          setInputLocked(target !== 'attack');
          afterFlip?.();
        }, FLIP_HALF_MS);
      }, FLIP_HALF_MS);
    },
    [scheduleTimeout]
  );

  const resetBattleBuffers = useCallback(() => {
    clearAllTimers();
    pendingOnlineShotRef.current = null;
    myShotsMapRef.current = new Map();
    enemyShotsMapRef.current = new Map();
    myHitsOnEnemySetRef.current = new Set();
    enemyHitsOnMeSetRef.current = new Set();
    setMyShotsOnEnemy(new Map());
    setEnemyShotsOnMe(new Map());
    setEnemySunkShips([]);
    setEnemyShipsRevealed([]);
    setLastShot(null);
    setStats(INITIAL_STATS);
    setGameOver(null);
    setRematchState('idle');
    setIsFlipping(false);
    setDisconnectBanner(null);
  }, [clearAllTimers]);

  const enterBattlePhase = useCallback(
    (startingAsAttacker: boolean) => {
      resetBattleBuffers();
      setIsMyTurn(startingAsAttacker);
      isMyTurnRef.current = startingAsAttacker;
      setDisplayedBoard(startingAsAttacker ? 'attack' : 'defense');
      setInputLocked(!startingAsAttacker);
      setScreen('battle');
    },
    [resetBattleBuffers]
  );

  const enterRematchPlacement = useCallback(() => {
    clearPersistedSession();
    resetBattleBuffers();
    setMyReady(false);
    setOpponentReady(false);
    myReadyRef.current = false;
    opponentReadyRef.current = false;
    if (gameModeRef.current === 'ai') {
      aiRef.current.reset(ruleModeRef.current);
      aiShipsRef.current = autoPlaceFleet(ruleModeRef.current);
    }
    setScreen('placement');
  }, [resetBattleBuffers]);

  const applyMyShotResult = useCallback(
    (
      x: number,
      y: number,
      result: ShotResult,
      sunkShip?: Ship,
      isGameOver?: boolean,
      revealedAllShips?: Ship[]
    ) => {
      const k = cellKey(x, y);
      const nextMap = new Map(myShotsMapRef.current);

      if (result === 'MISS') {
        nextMap.set(k, 'miss');
        soundEngine.playSplash();
        bridgeRef.current?.spawnSplash(x, y);
      } else if (result === 'HIT') {
        nextMap.set(k, 'hit');
        myHitsOnEnemySetRef.current.add(k);
        soundEngine.playHitExplosion();
        bridgeRef.current?.spawnHitExplosion(x, y, false);
      } else if (result === 'SUNK' && sunkShip) {
        for (const c of sunkShip.cells) {
          const ck = cellKey(c.x, c.y);
          nextMap.set(ck, 'sunk');
          myHitsOnEnemySetRef.current.add(ck);
        }
        const halo = getShipHaloCells(sunkShip);
        for (const h of halo) {
          const hk = cellKey(h.x, h.y);
          if (!nextMap.has(hk)) {
            nextMap.set(hk, 'halo');
          }
        }
        soundEngine.playSunkExplosion();
        bridgeRef.current?.spawnSunkChain(sunkShip, halo);
        setEnemySunkShips((prev) =>
          prev.some((s) => s.id === sunkShip.id) ? prev : [...prev, sunkShip]
        );
      }

      myShotsMapRef.current = nextMap;
      setMyShotsOnEnemy(nextMap);

      setLastShot({
        x,
        y,
        result,
        by: 'me',
        timestamp: Date.now(),
        sunkShipName: sunkShip?.name,
      });

      setStats((prev) => ({
        ...prev,
        myShots: prev.myShots + 1,
        myHits: prev.myHits + (result === 'MISS' ? 0 : 1),
        mySunkShips: prev.mySunkShips + (result === 'SUNK' ? 1 : 0),
      }));

      if (gameModeRef.current === 'ai' && !isGameOver) {
        if (result === 'SUNK' && sunkShip && sunkShip.size >= 3 && Math.random() < 0.75) {
          scheduleTimeout(() => {
            const pick: ReactionId = Math.random() < 0.5 ? 'shock' : 'unfair';
            displayReaction(pick, opponentNameRef.current, false);
          }, 550);
        } else if (result === 'HIT' && Math.random() < 0.18) {
          scheduleTimeout(() => {
            displayReaction('oops', opponentNameRef.current, false);
          }, 500);
        }
      }

      if (isGameOver) {
        setInputLocked(true);
        if (revealedAllShips) {
          setEnemyShipsRevealed(revealedAllShips);
        }
        if (gameModeRef.current === 'online') {
          networkManager.send({ type: 'REVEAL_FLEET', allShips: myShipsRef.current });
        }
        scheduleTimeout(() => {
          soundEngine.playMatchEnd(true);
          setGameOver({ victory: true });
        }, 900);
        return;
      }

      if (result === 'HIT' || result === 'SUNK') {
        setInputLocked(false);
        return;
      }

      setInputLocked(true);
      scheduleTimeout(() => {
        flipBoardTo('defense', () => {
          if (gameModeRef.current === 'ai' && !gameOverRef.current) {
            scheduleAiShotRef.current?.();
          }
        });
      }, MISS_PAUSE_MS);
    },
    [displayReaction, flipBoardTo, scheduleTimeout]
  );

  const handleIncomingShot = useCallback(
    (x: number, y: number, shotId?: string) => {
      if (gameOverRef.current) return;
      const evalRes = evaluateShot(myShipsRef.current, enemyHitsOnMeSetRef.current, x, y);

      if (gameModeRef.current === 'online' && shotId) {
        networkManager.send({
          type: 'FIRE_RESULT',
          x,
          y,
          shotId,
          result: evalRes.result,
          sunkShip: evalRes.result === 'SUNK' ? evalRes.sunkShip : undefined,
          gameOver: evalRes.allSunk,
          allShips: evalRes.allSunk ? myShipsRef.current : undefined,
        });
      }

      soundEngine.playCannonFire();

      const onShellImpact = () => {
        const k = cellKey(x, y);
        const nextMap = new Map(enemyShotsMapRef.current);

        if (evalRes.result === 'MISS') {
          nextMap.set(k, 'miss');
          soundEngine.playSplash();
          bridgeRef.current?.spawnSplash(x, y);
        } else if (evalRes.result === 'HIT') {
          nextMap.set(k, 'hit');
          enemyHitsOnMeSetRef.current.add(k);
          soundEngine.playHitExplosion();
          bridgeRef.current?.spawnHitExplosion(x, y, false);
        } else if (evalRes.result === 'SUNK' && evalRes.sunkShip) {
          for (const c of evalRes.sunkShip.cells) {
            const ck = cellKey(c.x, c.y);
            nextMap.set(ck, 'sunk');
            enemyHitsOnMeSetRef.current.add(ck);
          }
          const halo = getShipHaloCells(evalRes.sunkShip);
          for (const h of halo) {
            const hk = cellKey(h.x, h.y);
            if (!nextMap.has(hk)) nextMap.set(hk, 'halo');
          }
          soundEngine.playSunkExplosion();
          bridgeRef.current?.spawnSunkChain(evalRes.sunkShip, halo);
        }

        enemyShotsMapRef.current = nextMap;
        setEnemyShotsOnMe(nextMap);

        setLastShot({
          x,
          y,
          result: evalRes.result,
          by: 'opponent',
          timestamp: Date.now(),
          sunkShipName: evalRes.sunkShip?.name,
        });

        setStats((prev) => ({
          ...prev,
          enemyShots: prev.enemyShots + 1,
          enemyHits: prev.enemyHits + (evalRes.result === 'MISS' ? 0 : 1),
          enemySunkShips: prev.enemySunkShips + (evalRes.result === 'SUNK' ? 1 : 0),
        }));

        if (gameModeRef.current === 'ai') {
          aiRef.current.recordResult(x, y, evalRes.result, evalRes.sunkShip);
          if (evalRes.result === 'SUNK' && !evalRes.allSunk && Math.random() < 0.6) {
            scheduleTimeout(() => {
              const pick: ReactionId = Math.random() < 0.5 ? 'bullseye' : 'lucky';
              displayReaction(pick, opponentNameRef.current, false);
            }, 450);
          }
        }

        if (evalRes.allSunk) {
          if (gameModeRef.current === 'ai') {
            setEnemyShipsRevealed(aiShipsRef.current);
          }
          scheduleTimeout(() => {
            soundEngine.playMatchEnd(false);
            setGameOver({ victory: false });
          }, 950);
          return;
        }

        if (evalRes.result === 'MISS') {
          scheduleTimeout(() => {
            flipBoardTo('attack');
          }, MISS_PAUSE_MS);
        } else if (gameModeRef.current === 'ai') {
          scheduleTimeout(() => {
            scheduleAiShotRef.current?.();
          }, 760);
        }
      };

      if (bridgeRef.current) {
        bridgeRef.current.launchShell(x, y, true, onShellImpact);
      } else {
        onShellImpact();
      }
    },
    [displayReaction, flipBoardTo, scheduleTimeout]
  );

  const scheduleAiShotRef = useRef<(() => void) | null>(null);
  scheduleAiShotRef.current = () => {
    if (gameOverRef.current || screenRef.current !== 'battle') return;
    scheduleTimeout(() => {
      if (gameOverRef.current || screenRef.current !== 'battle') return;
      const shot = aiRef.current.chooseShot();
      handleIncomingShot(shot.x, shot.y);
    }, 520);
  };

  const handleFireCell = useCallback(
    (x: number, y: number) => {
      if (inputLocked || !isMyTurn || gameOverRef.current) return;
      const k = cellKey(x, y);
      if (myShotsMapRef.current.has(k)) return;

      keepAliveManager.notifyInteraction();

      if (gameModeRef.current === 'online' && !networkManager.isConnected()) {
        setDisconnectBanner('Нет связи с соперником — ждём восстановления сети...');
        networkManager.forceReconnect();
        return;
      }

      setInputLocked(true);
      soundEngine.playCannonFire();

      if (gameModeRef.current === 'ai') {
        const evalRes = evaluateShot(aiShipsRef.current, myHitsOnEnemySetRef.current, x, y);
        const onImpact = () => {
          applyMyShotResult(
            x,
            y,
            evalRes.result,
            evalRes.sunkShip,
            evalRes.allSunk,
            evalRes.allSunk ? aiShipsRef.current : undefined
          );
        };
        if (bridgeRef.current) {
          bridgeRef.current.launchShell(x, y, false, onImpact);
        } else {
          onImpact();
        }
        return;
      }

      const shotId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      pendingOnlineShotRef.current = {
        shotId,
        x,
        y,
        shellLanded: false,
      };

      const sent = networkManager.send({ type: 'FIRE', x, y, shotId });
      if (!sent) {
        pendingOnlineShotRef.current = null;
        setInputLocked(false);
        networkManager.forceReconnect();
        return;
      }

      const onShellLanded = () => {
        const pending = pendingOnlineShotRef.current;
        if (!pending || pending.shotId !== shotId) return;
        pending.shellLanded = true;
        if (pending.packet) {
          const pkt = pending.packet;
          pendingOnlineShotRef.current = null;
          applyMyShotResult(
            pkt.x,
            pkt.y,
            pkt.result,
            pkt.sunkShip,
            pkt.gameOver,
            pkt.allShips
          );
        }
      };

      if (bridgeRef.current) {
        bridgeRef.current.launchShell(x, y, false, onShellLanded);
      } else {
        onShellLanded();
      }
    },
    [applyMyShotResult, inputLocked, isMyTurn]
  );

  // Wire PeerJS network callbacks
  useEffect(() => {
    networkManager.setCallbacks({
      onStatusChange: (status, message) => {
        setNetworkStatus(status);
        setNetworkMessage(message ?? '');

        if (status === 'connected') {
          setDisconnectBanner(null);
          networkManager.send({
            type: 'HELLO',
            playerName: playerNameRef.current,
            ruleMode: roleRef.current === 'host' ? ruleModeRef.current : undefined,
          });

          if (screenRef.current === 'lobby') {
            setMyReady(false);
            setOpponentReady(false);
            myReadyRef.current = false;
            opponentReadyRef.current = false;
            setScreen('placement');
          } else {
            // Reconnected mid-game or mid-placement: sync state instead of resetting!
            pendingOnlineShotRef.current = null;
            sendSyncPacket();
          }
        } else if (
          (status === 'reconnecting' || status === 'disconnected') &&
          screenRef.current !== 'lobby'
        ) {
          setRemotePttActive(false);
          setDisconnectBanner(message || 'Связь прервана — восстанавливаем соединение...');
        }
      },
      onMicStatusChange: (status) => {
        setMicStatus(status);
      },
      onPacket: (packet) => {
        switch (packet.type) {
          case 'HELLO':
            setOpponentName(packet.playerName || 'Соперник');
            if (packet.ruleMode && roleRef.current === 'guest') {
              setRuleMode(packet.ruleMode);
            }
            break;

          case 'SYNC_STATE': {
            if (screenRef.current === 'placement') {
              setOpponentReady(packet.ready);
              opponentReadyRef.current = packet.ready;
              if (packet.ready && myReadyRef.current) {
                enterBattlePhase(roleRef.current === 'host');
              }
            } else if (screenRef.current === 'battle') {
              // Restore authoritative view of our shots on opponent's board
              const syncedMyShots = new Map<string, CellShotState>(packet.enemyShotsOnMe);
              myShotsMapRef.current = syncedMyShots;
              setMyShotsOnEnemy(syncedMyShots);

              const hitsSet = new Set<string>();
              syncedMyShots.forEach((val, key) => {
                if (val === 'hit' || val === 'sunk') hitsSet.add(key);
              });
              myHitsOnEnemySetRef.current = hitsSet;

              if (packet.mySunkShips) {
                setEnemySunkShips(packet.mySunkShips);
              }

              pendingOnlineShotRef.current = null;

              if (roleRef.current === 'guest' && typeof packet.isHostTurn === 'boolean') {
                const myTurnNow = !packet.isHostTurn;
                setIsMyTurn(myTurnNow);
                isMyTurnRef.current = myTurnNow;
                setDisplayedBoard(myTurnNow ? 'attack' : 'defense');
                setInputLocked(!myTurnNow);
              } else if (roleRef.current === 'host') {
                setInputLocked(!isMyTurnRef.current);
              }
            }
            break;
          }

          case 'READY':
            setOpponentReady(packet.ready);
            opponentReadyRef.current = packet.ready;
            if (packet.ready && myReadyRef.current && screenRef.current === 'placement') {
              enterBattlePhase(roleRef.current === 'host');
            }
            break;

          case 'FIRE':
            handleIncomingShot(packet.x, packet.y, packet.shotId);
            break;

          case 'FIRE_RESULT': {
            const pending = pendingOnlineShotRef.current;
            if (pending && pending.shotId === packet.shotId) {
              if (pending.shellLanded) {
                pendingOnlineShotRef.current = null;
                applyMyShotResult(
                  packet.x,
                  packet.y,
                  packet.result,
                  packet.sunkShip,
                  packet.gameOver,
                  packet.allShips
                );
              } else {
                pending.packet = packet;
              }
            } else {
              applyMyShotResult(
                packet.x,
                packet.y,
                packet.result,
                packet.sunkShip,
                packet.gameOver,
                packet.allShips
              );
            }
            break;
          }

          case 'REVEAL_FLEET':
            setEnemyShipsRevealed(packet.allShips);
            break;

          case 'REACTION':
            displayReaction(packet.reactionId, packet.senderName || opponentNameRef.current, false);
            break;

          case 'PTT_STATE':
            setRemotePttActive(packet.active);
            if (packet.active) {
              soundEngine.playPttOpen();
            } else {
              soundEngine.playPttClose();
            }
            break;

          case 'REMATCH_REQUEST':
            if (rematchStateRef.current === 'requested') {
              networkManager.send({ type: 'REMATCH_ACCEPT', ruleMode: ruleModeRef.current });
              enterRematchPlacement();
            } else {
              setRematchState('opponent_requested');
              soundEngine.playUiTick();
            }
            break;

          case 'REMATCH_ACCEPT':
            setRuleMode(packet.ruleMode);
            enterRematchPlacement();
            break;
        }
      },
    });
  }, [
    applyMyShotResult,
    displayReaction,
    enterBattlePhase,
    enterRematchPlacement,
    handleIncomingShot,
    sendSyncPacket,
  ]);

  const handleJoinRoom = useCallback(async (code: string) => {
    setGameMode('online');
    setRole('guest');
    roleRef.current = 'guest';
    setOpponentName('Хост');
    try {
      await networkManager.joinRoom(code);
      setRoomCode(code);
    } catch {
      // Handled by networkStatus/networkMessage callback
    }
  }, []);

  // On mount: check ?room=XXXX invite link OR saved interrupted session
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('room')?.replace(/\D/g, '').slice(0, 4);

    if (inviteCode && inviteCode.length === 4) {
      // Clean URL so reload doesn't re-trigger old invite
      window.history.replaceState({}, '', window.location.pathname);
      void handleJoinRoom(inviteCode);
      return;
    }

    const stored = loadPersistedSession();
    if (stored) {
      setSavedSession({
        roomCode: stored.roomCode,
        opponentName: stored.opponentName,
      });
    }
  }, [handleJoinRoom]);

  const handleResumeSession = async () => {
    const stored = loadPersistedSession();
    if (!stored) {
      setSavedSession(null);
      return;
    }

    setGameMode('online');
    setRole(stored.role);
    roleRef.current = stored.role;
    setRuleMode(stored.ruleMode);
    ruleModeRef.current = stored.ruleMode;
    setPlayerName(stored.playerName);
    playerNameRef.current = stored.playerName;
    setOpponentName(stored.opponentName);
    opponentNameRef.current = stored.opponentName;
    setRoomCode(stored.roomCode);

    myShipsRef.current = stored.myShips;
    setMyShips(stored.myShips);
    setEnemySunkShips(stored.enemySunkShips);

    const myShotsMap = new Map<string, CellShotState>(stored.myShotsOnEnemy);
    myShotsMapRef.current = myShotsMap;
    setMyShotsOnEnemy(myShotsMap);
    const myHits = new Set<string>();
    myShotsMap.forEach((v, k) => {
      if (v === 'hit' || v === 'sunk') myHits.add(k);
    });
    myHitsOnEnemySetRef.current = myHits;

    const enemyShotsMap = new Map<string, CellShotState>(stored.enemyShotsOnMe);
    enemyShotsMapRef.current = enemyShotsMap;
    setEnemyShotsOnMe(enemyShotsMap);
    const enemyHits = new Set<string>();
    enemyShotsMap.forEach((v, k) => {
      if (v === 'hit' || v === 'sunk') enemyHits.add(k);
    });
    enemyHitsOnMeSetRef.current = enemyHits;

    setIsMyTurn(stored.isMyTurn);
    isMyTurnRef.current = stored.isMyTurn;
    setDisplayedBoard(stored.isMyTurn ? 'attack' : 'defense');
    setInputLocked(!stored.isMyTurn);
    setStats(stored.stats);
    setGameOver(null);
    setSavedSession(null);
    setScreen('battle');
    screenRef.current = 'battle';
    setDisconnectBanner(`Восстанавливаем связь с комнатой ${stored.roomCode}...`);

    try {
      if (stored.role === 'host') {
        await networkManager.createRoom(stored.roomCode, true);
      } else {
        await networkManager.joinRoom(stored.roomCode, true);
      }
    } catch {
      // Handled by reconnect loop
    }
  };

  const handleDiscardSession = () => {
    clearPersistedSession();
    setSavedSession(null);
  };

  // Lobby handlers
  const handleStartAiGame = () => {
    networkManager.disconnect();
    setGameMode('ai');
    setRole('host');
    setOpponentName('Адмирал ИИ');
    aiRef.current.reset(ruleMode);
    aiShipsRef.current = autoPlaceFleet(ruleMode);
    resetBattleBuffers();
    setMyReady(false);
    setOpponentReady(true);
    setScreen('placement');
  };

  const handleCreateRoom = async () => {
    setGameMode('online');
    setRole('host');
    roleRef.current = 'host';
    setOpponentName('Соперник');
    try {
      const code = await networkManager.createRoom();
      setRoomCode(code);
    } catch {
      // Handled by networkStatus/networkMessage callback
    }
  };

  const handleCancelRoom = () => {
    networkManager.disconnect();
    setRoomCode('');
    setNetworkStatus('idle');
    setNetworkMessage('');
  };

  const handleExitToLobby = () => {
    clearAllTimers();
    clearPersistedSession();
    setSavedSession(null);
    networkManager.setPushToTalkActive(false);
    setLocalPttActive(false);
    setRemotePttActive(false);
    networkManager.disconnect();
    setRoomCode('');
    setNetworkStatus('idle');
    setNetworkMessage('');
    setDisconnectBanner(null);
    resetBattleBuffers();
    setMyReady(false);
    setOpponentReady(false);
    setScreen('lobby');
  };

  const handleConfirmFleet = (placedShips: Ship[]) => {
    myShipsRef.current = placedShips;
    setMyShips(placedShips);
    setMyReady(true);
    myReadyRef.current = true;

    if (gameMode === 'ai') {
      enterBattlePhase(true);
      return;
    }

    networkManager.send({ type: 'READY', ready: true });
    if (opponentReadyRef.current) {
      enterBattlePhase(roleRef.current === 'host');
    }
  };

  const handleCancelReady = () => {
    setMyReady(false);
    myReadyRef.current = false;
    if (gameMode === 'online') {
      networkManager.send({ type: 'READY', ready: false });
    }
  };

  const handleSendReaction = (reactionId: ReactionId) => {
    const now = Date.now();
    if (now < reactionCooldownEnd) return;
    setReactionCooldownEnd(now + 1500);
    keepAliveManager.notifyInteraction();

    displayReaction(reactionId, playerNameRef.current, true);

    if (gameMode === 'online') {
      networkManager.send({
        type: 'REACTION',
        reactionId,
        senderName: playerNameRef.current,
        timestamp: now,
      });
    }
  };

  const handleRematch = () => {
    soundEngine.unlock();
    soundEngine.playUiTick();

    if (gameMode === 'ai') {
      enterRematchPlacement();
      return;
    }

    if (rematchState === 'opponent_requested') {
      networkManager.send({ type: 'REMATCH_ACCEPT', ruleMode: ruleModeRef.current });
      enterRematchPlacement();
    } else {
      setRematchState('requested');
      networkManager.send({ type: 'REMATCH_REQUEST' });
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    soundEngine.setMuted(next);
  };

  const handleToggleOcean = () => {
    const next = !oceanEnabled;
    setOceanEnabled(next);
    soundEngine.setOceanEnabled(next);
  };

  const handleRequestMic = () => networkManager.initMicrophone();

  const myRemainingShips = countRemainingShips(myShips, enemyHitsOnMeSetRef.current);
  const enemyRemainingShips = Math.max(0, FLEET_TEMPLATES.length - enemySunkShips.length);

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#050d17]">
      {screen === 'lobby' && (
        <Lobby
          playerName={playerName}
          onPlayerNameChange={setPlayerName}
          ruleMode={ruleMode}
          onRuleModeChange={setRuleMode}
          networkStatus={networkStatus}
          networkMessage={networkMessage}
          roomCode={roomCode}
          micStatus={micStatus}
          muted={muted}
          savedSession={savedSession}
          onResumeSession={() => void handleResumeSession()}
          onDiscardSession={handleDiscardSession}
          onToggleMute={handleToggleMute}
          onRequestMic={handleRequestMic}
          onStartAiGame={handleStartAiGame}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={(code) => void handleJoinRoom(code)}
          onCancelRoom={handleCancelRoom}
        />
      )}

      {screen === 'placement' && (
        <ShipPlacement
          gameMode={gameMode}
          ruleMode={ruleMode}
          opponentName={opponentName}
          myReady={myReady}
          opponentReady={opponentReady}
          muted={muted}
          onToggleMute={handleToggleMute}
          onConfirmFleet={handleConfirmFleet}
          onCancelReady={handleCancelReady}
          onExitToLobby={handleExitToLobby}
        />
      )}

      {screen === 'battle' && (
        <BattleScreen
          gameMode={gameMode}
          opponentName={opponentName}
          isMyTurn={isMyTurn}
          displayedBoard={displayedBoard}
          isFlipping={isFlipping}
          inputLocked={inputLocked}
          myShips={myShips}
          enemySunkShips={enemySunkShips}
          myShotsOnEnemy={myShotsOnEnemy}
          enemyShotsOnMe={enemyShotsOnMe}
          myRemainingShips={myRemainingShips}
          enemyRemainingShips={enemyRemainingShips}
          lastShot={lastShot}
          activeReaction={activeReaction}
          reactionCooldownEnd={reactionCooldownEnd}
          micStatus={micStatus}
          localPttActive={localPttActive}
          remotePttActive={remotePttActive}
          muted={muted}
          oceanEnabled={oceanEnabled}
          onToggleMute={handleToggleMute}
          onToggleOcean={handleToggleOcean}
          onFireCell={handleFireCell}
          onSendReaction={handleSendReaction}
          onLocalPttChange={setLocalPttActive}
          onRequestMic={handleRequestMic}
          onExitToLobby={handleExitToLobby}
          bridgeRef={bridgeRef}
        />
      )}

      {gameOver && screen === 'battle' && (
        <GameOverModal
          victory={gameOver.victory}
          playerName={playerName.trim() || 'Капитан'}
          opponentName={opponentName}
          myShips={myShips}
          enemyShips={enemyShipsRevealed.length > 0 ? enemyShipsRevealed : enemySunkShips}
          myShotsOnEnemy={myShotsOnEnemy}
          enemyShotsOnMe={enemyShotsOnMe}
          stats={stats}
          rematchState={rematchState}
          onRematch={handleRematch}
          onExitToLobby={handleExitToLobby}
        />
      )}

      {/* Reconnecting / Disconnect overlay */}
      {disconnectBanner && screen !== 'lobby' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-amber-500/40 bg-[#081626] p-5 text-center shadow-2xl">
            <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
            <h3 className="font-display text-xl font-bold text-white">Восстановление связи</h3>
            <p className="mt-1.5 text-xs sm:text-sm text-slate-300">{disconnectBanner}</p>
            <p className="mt-1 text-[11px] text-slate-400">
              Партия сохранена. Как только сеть появится у обоих — бой продолжится автоматически.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => networkManager.forceReconnect()}
                className="h-11 w-full rounded-xl bg-sky-500 px-4 text-sm font-bold text-slate-950 hover:bg-sky-400"
              >
                Переподключиться сейчас
              </button>
              <button
                type="button"
                onClick={handleExitToLobby}
                className="h-10 w-full rounded-xl border border-slate-700 bg-slate-900/80 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              >
                Выйти в меню (сбросить бой)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}