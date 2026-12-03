import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { NetPacket, PlayerRole } from './types';

const PEER_PREFIX = 'armada-mb-2026-';
const PING_INTERVAL_MS = 4_000;
const HEARTBEAT_TIMEOUT_MS = 12_000;
const RECONNECT_INTERVAL_MS = 3_500;

export type NetworkStatus =
  | 'idle'
  | 'initializing'
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export type MicStatus = 'idle' | 'ready' | 'denied' | 'unsupported';

export interface NetworkCallbacks {
  onStatusChange: (status: NetworkStatus, message?: string) => void;
  onPacket: (packet: NetPacket) => void;
  onMicStatusChange: (status: MicStatus, reason?: string) => void;
  onRemoteVoiceActive?: (connected: boolean) => void;
}

export class NetworkManager {
  private peer: Peer | null = null;
  private dataConn: DataConnection | null = null;
  private mediaConn: MediaConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteAudioEl: HTMLAudioElement | null = null;

  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private remoteAnalyser: AnalyserNode | null = null;
  private analyserBuf = new Uint8Array(32);

  private callbacks: NetworkCallbacks | null = null;
  private roomCode = '';
  private remotePeerId = '';
  private currentRole: PlayerRole | null = null;
  private intentionalDisconnect = false;
  private hasEverConnected = false;

  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private lastActivityTs = 0;
  private isAttemptingReconnect = false;
  private micStatus: MicStatus = 'idle';

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleNetworkBack);
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  public setCallbacks(cb: NetworkCallbacks): void {
    this.callbacks = cb;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getMicStatus(): MicStatus {
    return this.micStatus;
  }

  public isConnected(): boolean {
    return Boolean(this.dataConn && this.dataConn.open);
  }

  private createPeerInstance(peerId?: string): Peer {
    const options = {
      debug: 0,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
          { urls: 'stun:stun2.l.google.com:19302' },
        ],
      },
    };
    return peerId ? new Peer(peerId, options) : new Peer(options);
  }

  /** Host creates a 4-digit room code and waits for opponent */
  public async createRoom(customCode?: string, isResume = false): Promise<string> {
    this.disconnect();
    this.intentionalDisconnect = false;
    this.currentRole = 'host';
    this.hasEverConnected = isResume;
    this.callbacks?.onStatusChange(
      isResume ? 'reconnecting' : 'initializing',
      isResume ? `Восстанавливаем комнату ${customCode}...` : 'Создаём канал связи...'
    );

    const code = customCode || this.generateRoomCode();
    this.roomCode = code;
    const peerId = `${PEER_PREFIX}${code}`;

    return new Promise((resolve, reject) => {
      const peer = this.createPeerInstance(peerId);
      this.peer = peer;

      const timeout = window.setTimeout(() => {
        if (!this.peer || this.peer.disconnected) {
          if (this.hasEverConnected) {
            this.scheduleReconnect('Нет интернета — ждём восстановления сети...');
            resolve(code);
          } else {
            this.callbacks?.onStatusChange('error', 'Сервер сигнализации не отвечает');
            reject(new Error('Таймаут подключения к серверу'));
          }
        }
      }, 12_000);

      peer.on('open', () => {
        window.clearTimeout(timeout);
        if (this.hasEverConnected) {
          this.callbacks?.onStatusChange(
            'reconnecting',
            `Комната ${code} восстановлена. Ждём возвращения соперника...`
          );
        } else {
          this.callbacks?.onStatusChange('waiting', `Комната ${code} открыта`);
        }
        resolve(code);
      });

      peer.on('connection', (conn) => {
        if (this.dataConn && this.dataConn.open) {
          // Close stale connection if same peer is reconnecting
          try {
            this.dataConn.close();
          } catch {
            // ignore
          }
        }
        this.remotePeerId = conn.peer;
        this.attachDataConnection(conn);
      });

      peer.on('call', (call) => {
        this.handleIncomingCall(call);
      });

      peer.on('disconnected', () => {
        if (!this.intentionalDisconnect && this.hasEverConnected && !this.isConnected()) {
          this.scheduleReconnect('Связь с сервером потеряна — переподключаемся...');
        }
      });

      peer.on('error', (err: Error & { type?: string }) => {
        window.clearTimeout(timeout);
        if (err.type === 'unavailable-id' && !customCode) {
          peer.destroy();
          this.peer = null;
          void this.createRoom().then(resolve).catch(reject);
          return;
        }
        if (this.hasEverConnected && !this.intentionalDisconnect) {
          this.scheduleReconnect('Переподключаем комнату...');
          resolve(code);
          return;
        }
        const msg =
          err.type === 'unavailable-id'
            ? 'Этот код комнаты уже занят'
            : 'Ошибка сетевого соединения';
        this.callbacks?.onStatusChange('error', msg);
        reject(new Error(msg));
      });
    });
  }

  /** Guest joins an existing 4-digit room code */
  public async joinRoom(code: string, isResume = false): Promise<void> {
    const clean = code.replace(/\D/g, '').slice(0, 4);
    if (clean.length !== 4) {
      throw new Error('Введите 4 цифры кода комнаты');
    }

    this.disconnect();
    this.intentionalDisconnect = false;
    this.currentRole = 'guest';
    this.hasEverConnected = isResume;
    this.roomCode = clean;
    this.remotePeerId = `${PEER_PREFIX}${clean}`;
    this.callbacks?.onStatusChange(
      isResume ? 'reconnecting' : 'connecting',
      isResume ? `Возвращаемся в комнату ${clean}...` : `Подключаемся к комнате ${clean}...`
    );

    return new Promise((resolve, reject) => {
      const peer = this.createPeerInstance();
      this.peer = peer;

      let settled = false;
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          if (this.hasEverConnected) {
            this.scheduleReconnect(`Ждём хоста в комнате ${clean}...`);
            resolve();
          } else {
            this.callbacks?.onStatusChange('error', 'Комната не найдена или хост не отвечает');
            reject(new Error('Комната не найдена'));
          }
        }
      }, 12_000);

      peer.on('open', () => {
        const conn = peer.connect(this.remotePeerId, { reliable: true });
        this.attachDataConnection(conn, () => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timeout);
            resolve();
          }
        });
      });

      peer.on('call', (call) => {
        this.handleIncomingCall(call);
      });

      peer.on('error', (err: Error & { type?: string }) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          if (this.hasEverConnected && !this.intentionalDisconnect) {
            this.scheduleReconnect(`Ищем хоста в комнате ${clean}...`);
            resolve();
            return;
          }
          const msg =
            err.type === 'peer-unavailable'
              ? `Комната ${clean} не найдена`
              : 'Не удалось подключиться к комнате';
          this.callbacks?.onStatusChange('error', msg);
          reject(new Error(msg));
        }
      });
    });
  }

  private attachDataConnection(conn: DataConnection, onOpened?: () => void): void {
    this.dataConn = conn;
    this.remotePeerId = conn.peer;

    conn.on('open', () => {
      this.hasEverConnected = true;
      this.lastActivityTs = Date.now();
      this.stopReconnectLoop();
      this.callbacks?.onStatusChange('connected', 'Соперник подключён');
      this.startPingLoop();
      if (this.localStream && !this.mediaConn) {
        this.establishVoiceCall();
      }
      onOpened?.();
    });

    conn.on('data', (raw) => {
      this.lastActivityTs = Date.now();
      if (!raw || typeof raw !== 'object') return;
      const pkt = raw as NetPacket;
      if (pkt.type === 'PING') {
        this.send({ type: 'PONG', t: pkt.t });
        return;
      }
      if (pkt.type === 'PONG') return;
      this.callbacks?.onPacket(pkt);
    });

    conn.on('close', () => {
      if (this.dataConn !== conn) return;
      this.handleConnectionDrop('Связь прервана — переподключаемся...');
    });

    conn.on('error', () => {
      if (this.dataConn !== conn) return;
      this.handleConnectionDrop('Потеряна связь с соперником — восстанавливаем...');
    });
  }

  private handleConnectionDrop(reason: string): void {
    this.stopPingLoop();
    if (this.intentionalDisconnect) return;

    if (this.hasEverConnected && this.roomCode && this.currentRole) {
      this.scheduleReconnect(reason);
    } else {
      this.callbacks?.onStatusChange('disconnected', reason);
    }
  }

  private scheduleReconnect(message: string): void {
    if (this.intentionalDisconnect || !this.roomCode || !this.currentRole) return;
    this.callbacks?.onStatusChange('reconnecting', message);

    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setInterval(() => {
      void this.attemptReconnect();
    }, RECONNECT_INTERVAL_MS);

    // Try immediately as well
    void this.attemptReconnect();
  }

  private stopReconnectLoop(): void {
    if (this.reconnectTimer !== null) {
      window.clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.isAttemptingReconnect = false;
  }

  public forceReconnect(): void {
    if (this.intentionalDisconnect || !this.roomCode || !this.currentRole) return;
    this.isAttemptingReconnect = false;
    this.callbacks?.onStatusChange('reconnecting', 'Принудительное переподключение...');
    void this.attemptReconnect();
  }

  private async attemptReconnect(): Promise<void> {
    if (
      this.intentionalDisconnect ||
      this.isConnected() ||
      this.isAttemptingReconnect ||
      !this.roomCode ||
      !this.currentRole
    ) {
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.callbacks?.onStatusChange('reconnecting', 'Нет интернета — ждём появления сети...');
      return;
    }

    this.isAttemptingReconnect = true;

    try {
      // Clean old broken connections
      try {
        this.dataConn?.close();
      } catch {
        // ignore
      }
      this.dataConn = null;

      try {
        this.mediaConn?.close();
      } catch {
        // ignore
      }
      this.mediaConn = null;

      if (this.currentRole === 'host') {
        if (this.peer && !this.peer.destroyed) {
          if (this.peer.disconnected) {
            this.peer.reconnect();
          }
          // Host peer is open and waiting for guest to reconnect
          this.isAttemptingReconnect = false;
          return;
        }

        // Recreate host peer with the exact same room code
        const peer = this.createPeerInstance(`${PEER_PREFIX}${this.roomCode}`);
        this.peer = peer;
        peer.on('open', () => {
          this.callbacks?.onStatusChange(
            'reconnecting',
            `Комната ${this.roomCode} открыта — ждём соперника...`
          );
          this.isAttemptingReconnect = false;
        });
        peer.on('connection', (conn) => {
          this.remotePeerId = conn.peer;
          this.attachDataConnection(conn);
        });
        peer.on('call', (call) => this.handleIncomingCall(call));
        peer.on('error', () => {
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          if (this.peer === peer) this.peer = null;
          this.isAttemptingReconnect = false;
        });
      } else {
        // Guest: recreate clean peer if needed and connect to host
        if (this.peer && !this.peer.destroyed && !this.peer.disconnected && this.peer.open) {
          const conn = this.peer.connect(this.remotePeerId, { reliable: true });
          this.attachDataConnection(conn);
          this.isAttemptingReconnect = false;
          return;
        }

        try {
          this.peer?.destroy();
        } catch {
          // ignore
        }
        const peer = this.createPeerInstance();
        this.peer = peer;
        peer.on('open', () => {
          const conn = peer.connect(this.remotePeerId, { reliable: true });
          this.attachDataConnection(conn);
          this.isAttemptingReconnect = false;
        });
        peer.on('call', (call) => this.handleIncomingCall(call));
        peer.on('error', () => {
          this.isAttemptingReconnect = false;
        });
      }
    } catch {
      this.isAttemptingReconnect = false;
    }
  }

  private handleNetworkBack = (): void => {
    if (!this.intentionalDisconnect && this.hasEverConnected && !this.isConnected()) {
      this.forceReconnect();
    }
  };

  private handleVisibilityChange = (): void => {
    if (
      document.visibilityState === 'visible' &&
      !this.intentionalDisconnect &&
      this.hasEverConnected
    ) {
      if (!this.isConnected() || Date.now() - this.lastActivityTs > HEARTBEAT_TIMEOUT_MS) {
        this.forceReconnect();
      } else {
        this.send({ type: 'PING', t: Date.now() });
      }
    }
  };

  public send(packet: NetPacket): boolean {
    if (!this.dataConn || !this.dataConn.open) return false;
    try {
      this.dataConn.send(packet);
      return true;
    } catch {
      return false;
    }
  }

  public async initMicrophone(): Promise<boolean> {
    if (this.localStream) {
      this.micStatus = 'ready';
      this.callbacks?.onMicStatusChange('ready');
      if (this.isConnected() && !this.mediaConn) {
        this.establishVoiceCall();
      }
      return true;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.micStatus = 'unsupported';
      this.callbacks?.onMicStatusChange(
        'unsupported',
        'Микрофон не поддерживается в этом браузере или окне'
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      stream.getAudioTracks().forEach((track) => {
        track.enabled = false;
      });

      this.localStream = stream;
      this.micStatus = 'ready';
      this.setupLocalAnalyser(stream);
      this.callbacks?.onMicStatusChange('ready');

      if (this.isConnected() && !this.mediaConn) {
        this.establishVoiceCall();
      }
      return true;
    } catch {
      this.micStatus = 'denied';
      this.callbacks?.onMicStatusChange(
        'denied',
        'Доступ к микрофону запрещён браузером или iframe'
      );
      return false;
    }
  }

  public setPushToTalkActive(active: boolean): boolean {
    if (!this.localStream) return false;

    this.localStream.getAudioTracks().forEach((track) => {
      track.enabled = active;
    });

    if (active && this.isConnected() && !this.mediaConn) {
      this.establishVoiceCall();
    }

    this.send({ type: 'PTT_STATE', active });
    return true;
  }

  private establishVoiceCall(): void {
    if (!this.peer || !this.remotePeerId || !this.localStream) return;
    try {
      const call = this.peer.call(this.remotePeerId, this.localStream);
      this.attachMediaConnection(call);
    } catch {
      // Non-fatal
    }
  }

  private handleIncomingCall(call: MediaConnection): void {
    try {
      if (this.localStream) {
        call.answer(this.localStream);
      } else {
        const silentStream = this.createSilentMediaStream();
        call.answer(silentStream ?? undefined);
      }
      this.attachMediaConnection(call);
    } catch {
      // Non-fatal
    }
  }

  private attachMediaConnection(call: MediaConnection): void {
    if (this.mediaConn && this.mediaConn !== call) {
      try {
        this.mediaConn.close();
      } catch {
        // ignore
      }
    }
    this.mediaConn = call;

    call.on('stream', (remoteStream) => {
      this.attachRemoteAudio(remoteStream);
      this.callbacks?.onRemoteVoiceActive?.(true);
    });

    call.on('close', () => {
      this.callbacks?.onRemoteVoiceActive?.(false);
      if (this.mediaConn === call) {
        this.mediaConn = null;
      }
    });
  }

  private attachRemoteAudio(stream: MediaStream): void {
    if (!this.remoteAudioEl) {
      const audio = document.createElement('audio');
      audio.autoplay = true;
      audio.setAttribute('playsinline', 'true');
      audio.style.display = 'none';
      document.body.appendChild(audio);
      this.remoteAudioEl = audio;
    }
    this.remoteAudioEl.srcObject = stream;
    void this.remoteAudioEl.play().catch(() => {});
    this.setupRemoteAnalyser(stream);
  }

  private ensureAnalyserAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  private setupLocalAnalyser(stream: MediaStream): void {
    try {
      const ctx = this.ensureAnalyserAudioContext();
      if (!ctx) return;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      this.localAnalyser = analyser;
    } catch {
      // Non-fatal
    }
  }

  private setupRemoteAnalyser(stream: MediaStream): void {
    try {
      const ctx = this.ensureAnalyserAudioContext();
      if (!ctx) return;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      this.remoteAnalyser = analyser;
    } catch {
      // Non-fatal
    }
  }

  public sampleVoiceLevels(source: 'local' | 'remote', barCount = 7): number[] {
    const analyser = source === 'local' ? this.localAnalyser : this.remoteAnalyser;
    if (!analyser) {
      return Array.from({ length: barCount }, () => 0.15);
    }
    if (this.analyserBuf.length !== analyser.frequencyBinCount) {
      this.analyserBuf = new Uint8Array(analyser.frequencyBinCount);
    }
    analyser.getByteFrequencyData(this.analyserBuf);
    const step = Math.max(1, Math.floor(this.analyserBuf.length / barCount));
    const levels: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const raw = this.analyserBuf[Math.min(this.analyserBuf.length - 1, i * step)] ?? 0;
      levels.push(Math.max(0.14, Math.min(1, raw / 190)));
    }
    return levels;
  }

  private createSilentMediaStream(): MediaStream | null {
    try {
      const ctx = this.ensureAnalyserAudioContext();
      if (!ctx) return null;
      const dst = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(dst);
      osc.start();
      return dst.stream;
    } catch {
      return null;
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.lastActivityTs = Date.now();
    this.pingTimer = window.setInterval(() => {
      if (Date.now() - this.lastActivityTs > HEARTBEAT_TIMEOUT_MS) {
        this.handleConnectionDrop('Связь пропала (таймаут сети) — переподключаемся...');
        return;
      }
      this.send({ type: 'PING', t: Date.now() });
    }, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private generateRoomCode(): string {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  public disconnect(): void {
    this.intentionalDisconnect = true;
    this.hasEverConnected = false;
    this.currentRole = null;
    this.stopPingLoop();
    this.stopReconnectLoop();

    try {
      this.mediaConn?.close();
    } catch {
      // ignore
    }
    this.mediaConn = null;

    try {
      this.dataConn?.close();
    } catch {
      // ignore
    }
    this.dataConn = null;

    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.peer = null;
    this.remotePeerId = '';
  }

  public disposeAll(): void {
    this.disconnect();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleNetworkBack);
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (this.remoteAudioEl) {
      this.remoteAudioEl.srcObject = null;
      this.remoteAudioEl.remove();
      this.remoteAudioEl = null;
    }
    this.localAnalyser = null;
    this.remoteAnalyser = null;
    this.micStatus = 'idle';
  }
}

export const networkManager = new NetworkManager();