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
import { Lobby } from './components/Lobby';
import { ShipPlacement } from './components/ShipPlacement';
import { BattleBoardBridge, BattleScreen } from './components/BattleScreen';
import { GameOverModal } from './components/GameOverModal';

const MISS_PAUSE_MS = 1100;
const FLIP_HALF_MS = 240;

const INITIAL_STATS: BattleStats = {
  myShots: 0,
  myHits: 0,
  mySunkShips: 0,
  enemyShots: 0,
  enemyHits: 0,
  enemySunkShips: 0,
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

  // Placement readiness
  const [myReady, setMyReady] = useState<boolean>(false);
  const [opponentReady, setOpponentReady] = useState<boolean>(false);

  // Battle state
  const [myShips, setMyShips] = useState<Ship[]>([]);
  const [enemyShipsRevealed, setEnemyShipsRevealed] = useState<Ship[]>([]);
  const [enemySunkShips, setEnemySunkShips] = useState<Ship[]>([]);
  const [myShotsOnEnemy, setMyShotsOnEnemy] = useState<Map<string, CellShotState>>(
    () => new Map()
  );
  const [enemyShotsOnMe, setEnemyShotsOnMe] = useState<Map<string, CellShotState>>(
    () => new Map()
  );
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
  const myShotsMapRef = useRef<Map<string, CellShotState>>(new Map());
  const enemyShotsMapRef = useRef<Map<string, CellShotState>>(new Map());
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

  // Pending outgoing online shot sync (tracks shell arrival vs network response)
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

  // Manage Wake Lock & iframe KeepAlive during active gameplay/lobby wait
  useEffect(() => {
    if (screen !== 'lobby' || networkStatus === 'waiting' || networkStatus === 'connected') {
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

  // Trigger animated reaction overlay + synthesized audio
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

  // Smooth 3D flip transition between Attack and Defense screens
  const flipBoardTo = useCallback(
    (target: 'attack' | 'defense', afterFlip?: () => void) => {
      setIsFlipping(true);
      scheduleTimeout(() => {
        bridgeRef.current?.clearTransientVfx();
        setDisplayedBoard(target);
        setIsMyTurn(target === 'attack');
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
      setDisplayedBoard(startingAsAttacker ? 'attack' : 'defense');
      setInputLocked(!startingAsAttacker);
      setScreen('battle');
    },
    [resetBattleBuffers]
  );

  const enterRematchPlacement = useCallback(() => {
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

  // Apply result of MY shot against enemy (both AI and Online)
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

      // Optional witty AI reaction on big plays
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
        // Stay on Attack screen and shoot again!
        setInputLocked(false);
        return;
      }

      // MISS: hold 1.1s so both players clearly see splash, then smoothly flip to Defense!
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

  // Process incoming shot on MY fleet (used by both AI and Online opponent)
  const handleIncomingShot = useCallback(
    (x: number, y: number, shotId?: string) => {
      if (gameOverRef.current) return;
      const evalRes = evaluateShot(myShipsRef.current, enemyHitsOnMeSetRef.current, x, y);

      // In online mode, send authoritative result immediately (strict fog of war)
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
          // Opponent missed: 1.1s pause so player sees splash, then 3D flip back to Attack!
          scheduleTimeout(() => {
            flipBoardTo('attack');
          }, MISS_PAUSE_MS);
        } else if (gameModeRef.current === 'ai') {
          // AI hit or sunk: AI shoots again after realistic pacing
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

  // Ref wrapper for recursive AI turn scheduling
  const scheduleAiShotRef = useRef<(() => void) | null>(null);
  scheduleAiShotRef.current = () => {
    if (gameOverRef.current || screenRef.current !== 'battle') return;
    scheduleTimeout(() => {
      if (gameOverRef.current || screenRef.current !== 'battle') return;
      const shot = aiRef.current.chooseShot();
      handleIncomingShot(shot.x, shot.y);
    }, 520);
  };

  // Player taps a cell on enemy radar during Attack mode
  const handleFireCell = useCallback(
    (x: number, y: number) => {
      if (inputLocked || !isMyTurn || gameOverRef.current) return;
      const k = cellKey(x, y);
      if (myShotsMapRef.current.has(k)) return;

      keepAliveManager.notifyInteraction();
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

      // Online PeerJS shot
      const shotId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      pendingOnlineShotRef.current = {
        shotId,
        x,
        y,
        shellLanded: false,
      };

      networkManager.send({ type: 'FIRE', x, y, shotId });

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
          // Exchange greeting + room rule mode (Host is authoritative for ruleMode)
          networkManager.send({
            type: 'HELLO',
            playerName: playerNameRef.current,
            ruleMode: roleRef.current === 'host' ? ruleModeRef.current : undefined,
          });
          setMyReady(false);
          setOpponentReady(false);
          myReadyRef.current = false;
          opponentReadyRef.current = false;
          setScreen('placement');
        } else if (status === 'disconnected' && screenRef.current !== 'lobby') {
          setRemotePttActive(false);
          setDisconnectBanner('Соперник отключился от комнаты');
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
              // Fallback if packet arrived out of band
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
  }, [applyMyShotResult, displayReaction, enterBattlePhase, enterRematchPlacement, handleIncomingShot]);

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
    setOpponentName('Соперник');
    try {
      const code = await networkManager.createRoom();
      setRoomCode(code);
    } catch {
      // Handled by networkStatus/networkMessage callback
    }
  };

  const handleJoinRoom = async (code: string) => {
    setGameMode('online');
    setRole('guest');
    setOpponentName('Хост');
    try {
      await networkManager.joinRoom(code);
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

  // Placement confirm handler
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

  // Quick Emotions handler (1.5s anti-spam cooldown)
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

  // Rematch handler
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

  // Audio toggles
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
          onToggleMute={handleToggleMute}
          onRequestMic={handleRequestMic}
          onStartAiGame={handleStartAiGame}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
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

      {/* Opponent disconnect overlay */}
      {disconnectBanner && screen !== 'lobby' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/40 bg-[#081626] p-5 text-center shadow-2xl">
            <h3 className="font-display text-xl font-bold text-white">Связь прервана</h3>
            <p className="mt-1.5 text-xs sm:text-sm text-slate-300">{disconnectBanner}</p>
            <button
              type="button"
              onClick={handleExitToLobby}
              className="mt-4 h-11 w-full rounded-xl bg-sky-500 px-4 text-sm font-bold text-slate-950 hover:bg-sky-400"
            >
              Вернуться в меню
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
