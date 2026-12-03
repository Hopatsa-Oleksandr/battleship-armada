import React, { useState } from 'react';
import {
  Anchor,
  Bot,
  Check,
  Copy,
  Link2,
  Mic,
  MicOff,
  Radio,
  RotateCcw,
  Send,
  Swords,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { FleetRuleMode } from '../game/types';
import { MicStatus, NetworkStatus } from '../game/network';
import { soundEngine } from '../game/sound';

export interface SavedBattleSummary {
  roomCode: string;
  opponentName: string;
}

interface LobbyProps {
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  ruleMode: FleetRuleMode;
  onRuleModeChange: (mode: FleetRuleMode) => void;
  networkStatus: NetworkStatus;
  networkMessage: string;
  roomCode: string;
  micStatus: MicStatus;
  muted: boolean;
  savedSession: SavedBattleSummary | null;
  onResumeSession: () => void;
  onDiscardSession: () => void;
  onToggleMute: () => void;
  onRequestMic: () => Promise<boolean>;
  onStartAiGame: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onCancelRoom: () => void;
}

const copyTextWithFallback = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below (needed in strict iframes)
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
};

export const Lobby: React.FC<LobbyProps> = ({
  playerName,
  onPlayerNameChange,
  ruleMode,
  onRuleModeChange,
  networkStatus,
  networkMessage,
  roomCode,
  micStatus,
  muted,
  savedSession,
  onResumeSession,
  onDiscardSession,
  onToggleMute,
  onRequestMic,
  onStartAiGame,
  onCreateRoom,
  onJoinRoom,
  onCancelRoom,
}) => {
  const [joinCode, setJoinCode] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [activeTab, setActiveTab] = useState<'online' | 'ai'>('online');

  const isWaiting = networkStatus === 'waiting' || networkStatus === 'initializing';
  const isConnecting = networkStatus === 'connecting';

  const inviteUrl = roomCode
    ? `${window.location.origin}${window.location.pathname}?room=${roomCode}`
    : '';

  const handleCopyCode = async () => {
    soundEngine.unlock();
    soundEngine.playUiTick();
    if (await copyTextWithFallback(roomCode)) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!inviteUrl) return;
    soundEngine.unlock();
    soundEngine.playUiTick();
    if (await copyTextWithFallback(inviteUrl)) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleShareTelegram = () => {
    if (!inviteUrl) return;
    soundEngine.unlock();
    soundEngine.playUiTick();
    const text = `⚓ Заходи в Морской Бой: Армада! Комната ${roomCode} — нажми на ссылку, войдёшь автоматически:`;
    const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(inviteUrl)}&text=${encodeURIComponent(text)}`;
    window.open(tgUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#050d17] text-slate-100">
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          background:
            'radial-gradient(circle at 50% 15%, rgba(14, 116, 144, 0.28), transparent 55%), radial-gradient(circle at 80% 85%, rgba(16, 185, 129, 0.14), transparent 50%)',
        }}
      />

      <header className="relative z-10 flex shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#06111e]/85 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <Anchor className="h-4 w-4" />
          </div>
          <span className="font-display text-lg font-bold tracking-wider text-white whitespace-nowrap">
            МОРСКОЙ БОЙ: АРМАДА
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              soundEngine.unlock();
              void onRequestMic();
            }}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition whitespace-nowrap ${
              micStatus === 'ready'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-900/80 text-slate-300 hover:border-slate-600'
            }`}
            title="Подключить микрофон для голосовой рации"
          >
            {micStatus === 'ready' ? (
              <Mic className="h-3.5 w-3.5" />
            ) : micStatus === 'denied' || micStatus === 'unsupported' ? (
              <MicOff className="h-3.5 w-3.5 text-rose-400" />
            ) : (
              <Radio className="h-3.5 w-3.5 text-amber-400" />
            )}
            <span className="hidden sm:inline">
              {micStatus === 'ready' ? 'Рация готова' : 'Подключить рацию'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              soundEngine.unlock();
              onToggleMute();
            }}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900/80 text-slate-300 transition hover:border-slate-600 hover:text-white"
            aria-label={muted ? 'Включить звук' : 'Выключить звук'}
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center overflow-y-auto px-4 py-3">
        <div className="grid w-full max-w-4xl grid-cols-1 gap-4 md:grid-cols-12 md:items-stretch">
          {/* Left Hero / Callsign & Rules Panel */}
          <section className="flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-[#081626]/90 p-4 sm:p-5 md:col-span-5">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-wide text-white leading-tight [text-wrap:balance]">
                Тактический флот 10×10
              </h1>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-400 leading-relaxed">
                Оси <span className="font-mono-num font-bold text-sky-300">Р-Е-С-П-У-Б-Л-И-К-А</span> и{' '}
                <span className="font-mono-num font-bold text-sky-300">1–10</span> снизу вверх.
                Гнутые корабли, рация Push-to-Talk и сражения в реальном времени.
              </p>

              <div className="mt-4">
                <label
                  htmlFor="armada-callsign"
                  className="block text-xs font-semibold text-slate-300 mb-1.5"
                >
                  Ваш позывной
                </label>
                <input
                  id="armada-callsign"
                  type="text"
                  maxLength={18}
                  value={playerName}
                  onChange={(e) => onPlayerNameChange(e.target.value)}
                  placeholder="Капитан"
                  className="h-10 w-full rounded-xl border border-slate-700 bg-[#050e1a] px-3.5 text-sm font-semibold text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="mt-4">
                <span className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Правила расстановки флота
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isWaiting || isConnecting}
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playUiTick();
                      onRuleModeChange('bendable');
                    }}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                      ruleMode === 'bendable'
                        ? 'border-emerald-400/70 bg-emerald-500/12 text-white'
                        : 'border-slate-800 bg-[#06111e] text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <span className="text-xs font-bold leading-tight">Гнутые корабли</span>
                    <span className="mt-0.5 text-[11px] text-slate-400 leading-tight">
                      Свободный изгиб Г/Z/П
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isWaiting || isConnecting}
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playUiTick();
                      onRuleModeChange('classic');
                    }}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                      ruleMode === 'classic'
                        ? 'border-sky-400/70 bg-sky-500/12 text-white'
                        : 'border-slate-800 bg-[#06111e] text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <span className="text-xs font-bold leading-tight">Классика</span>
                    <span className="mt-0.5 text-[11px] text-slate-400 leading-tight">
                      Только прямые корабли
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
              <div className="text-xs text-slate-400">
                Голосовая рация:{' '}
                <span
                  className={
                    micStatus === 'ready'
                      ? 'font-semibold text-emerald-400'
                      : micStatus === 'denied' || micStatus === 'unsupported'
                        ? 'font-semibold text-rose-400'
                        : 'font-semibold text-amber-300'
                  }
                >
                  {micStatus === 'ready'
                    ? 'Подключена'
                    : micStatus === 'denied'
                      ? 'Запрещена'
                      : micStatus === 'unsupported'
                        ? 'Недоступна'
                        : 'По запросу'}
                </span>
              </div>
              {micStatus !== 'ready' && (
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.unlock();
                    void onRequestMic();
                  }}
                  className="text-xs font-semibold text-amber-400 hover:text-amber-300 underline underline-offset-2 whitespace-nowrap"
                >
                  Подключить
                </button>
              )}
            </div>
          </section>

          {/* Right Mode & Room Connection Panel */}
          <section className="flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-[#081626]/90 p-4 sm:p-5 md:col-span-7">
            <div>
              {/* Resume interrupted battle banner */}
              {savedSession && !isWaiting && !isConnecting && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-amber-300">
                      Незавершённый бой · Комната {savedSession.roomCode}
                    </p>
                    <p className="text-[11px] text-slate-300 truncate">
                      Соперник: {savedSession.opponentName}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.unlock();
                        onResumeSession();
                      }}
                      className="flex h-9 items-center gap-1.5 rounded-lg bg-amber-400 px-3 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Вернуться в бой
                    </button>
                    <button
                      type="button"
                      onClick={onDiscardSession}
                      className="h-9 rounded-lg border border-slate-700 px-2.5 text-xs text-slate-400 hover:text-white"
                    >
                      Сбросить
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#050e1a] p-1">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.unlock();
                    soundEngine.playUiTick();
                    setActiveTab('online');
                  }}
                  className={`flex h-10 items-center justify-center gap-2 rounded-lg text-xs sm:text-sm font-bold transition whitespace-nowrap ${
                    activeTab === 'online'
                      ? 'bg-sky-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Users className="h-4 w-4" />
                  Онлайн 1 на 1
                </button>

                <button
                  type="button"
                  onClick={() => {
                    soundEngine.unlock();
                    soundEngine.playUiTick();
                    if (isWaiting) onCancelRoom();
                    setActiveTab('ai');
                  }}
                  className={`flex h-10 items-center justify-center gap-2 rounded-lg text-xs sm:text-sm font-bold transition whitespace-nowrap ${
                    activeTab === 'ai'
                      ? 'bg-emerald-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Bot className="h-4 w-4" />
                  Против умного ИИ
                </button>
              </div>

              {activeTab === 'online' ? (
                <div className="mt-4 space-y-4">
                  {isWaiting ? (
                    <div className="rounded-xl border border-sky-500/40 bg-sky-950/25 p-4 text-center">
                      <p className="text-xs font-medium text-sky-300">
                        Передайте код или отправьте ссылку-приглашение сопернику
                      </p>
                      <div className="mt-2 flex items-center justify-center gap-3">
                        <span className="font-mono-num text-4xl font-bold tracking-[0.25em] text-white">
                          {roomCode || '....'}
                        </span>
                        {roomCode && (
                          <button
                            type="button"
                            onClick={handleCopyCode}
                            className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/40 bg-sky-500/15 text-sky-300 transition hover:bg-sky-500/25"
                            aria-label="Скопировать код комнаты"
                            title="Скопировать код"
                          >
                            {copiedCode ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                          </button>
                        )}
                      </div>

                      {roomCode && (
                        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={handleCopyInviteLink}
                            className="flex h-10 items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 whitespace-nowrap"
                          >
                            {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                            {copiedLink ? 'Ссылка скопирована!' : 'Скопировать ссылку'}
                          </button>

                          <button
                            type="button"
                            onClick={handleShareTelegram}
                            className="flex h-10 items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 text-xs font-bold text-slate-950 transition hover:bg-sky-400 whitespace-nowrap"
                          >
                            <Send className="h-3.5 w-3.5" />
                            Пригласить в Telegram
                          </button>
                        </div>
                      )}

                      <p className="mt-2.5 text-xs text-slate-300">
                        {networkMessage || 'Ожидаем подключения соперника...'}
                      </p>
                      <button
                        type="button"
                        onClick={onCancelRoom}
                        className="mt-3 h-9 rounded-lg border border-slate-700 bg-slate-900/80 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                      >
                        Отменить комнату
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="rounded-xl border border-slate-800 bg-[#06111e] p-3.5">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <h2 className="text-sm font-bold text-white">Создать комнату</h2>
                            <p className="mt-0.5 text-xs text-slate-400">
                              Вы — Хост. Режим: {ruleMode === 'bendable' ? 'Гнутые корабли' : 'Классика'}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={isConnecting}
                            onClick={() => {
                              soundEngine.unlock();
                              soundEngine.playUiTick();
                              onCreateRoom();
                            }}
                            className="flex h-11 shrink-0 items-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-bold text-slate-950 transition hover:bg-sky-400 active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
                          >
                            <Swords className="h-4 w-4" />
                            Создать
                          </button>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-800 bg-[#06111e] p-3.5">
                        <h2 className="text-sm font-bold text-white">Войти по коду комнаты</h2>
                        <p className="mt-0.5 text-xs text-slate-400">
                          Введите 4 цифры от создателя комнаты
                        </p>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            soundEngine.unlock();
                            if (joinCode.length === 4) {
                              onJoinRoom(joinCode);
                            }
                          }}
                          className="mt-2.5 flex items-center gap-2.5"
                        >
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={4}
                            value={joinCode}
                            onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                            placeholder="0000"
                            className="h-11 w-32 rounded-xl border border-slate-700 bg-[#050e1a] text-center font-mono-num text-lg font-bold tracking-[0.25em] text-white placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={joinCode.length !== 4 || isConnecting}
                            className="flex h-11 flex-1 items-center justify-center rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                          >
                            {isConnecting ? 'Подключение...' : 'Войти в бой'}
                          </button>
                        </form>
                      </div>
                    </>
                  )}

                  {networkStatus === 'error' && networkMessage && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs font-medium text-rose-200">
                      {networkMessage}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-4 flex flex-col justify-between rounded-xl border border-slate-800 bg-[#06111e] p-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-white">
                      Тренировка против тактического ИИ
                    </h2>
                    <p className="mt-1.5 text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Умный соперник использует шахматный поиск, отслеживает ореол вокруг потопленных
                      кораблей и умеет добивать даже сложные гнутые корабли формы Г, Z и П.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playUiTick();
                      onStartAiGame();
                    }}
                    className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 active:scale-[0.98]"
                  >
                    <Swords className="h-4 w-4" />
                    Начать бой против ИИ
                  </button>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-3 text-[11px] text-slate-500">
              <span>Флот: 1×4 · 2×3 · 3×2 · 4×1</span>
              <span>Без касания углами · P2P WebRTC</span>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};