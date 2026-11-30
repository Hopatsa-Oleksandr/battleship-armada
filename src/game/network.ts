import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { NetPacket } from './types';

const PEER_PREFIX = 'armada-mb-2026-';

export type NetworkStatus =
  | 'idle'
  | 'initializing'
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export type MicStatus = 'idle' | 'ready' | 'denied' | 'unsupported';

export interface NetworkCallbacks {
  onStatusChange: (status: NetworkStatus, message?: string) => void;
  onPacket: (packet: NetPacket) => void;
  onMicStatusChange: (status: MicStatus, reason?: string) => void;
  onRemoteVoiceActive?: (connected: boolean) => void;
}

/**
 * PeerJS WebRTC manager providing:
 * 1. Reliable DataConnection for strict fog-of-war game state & quick reactions
 * 2. Persistent zero-latency Push-to-Talk MediaStream (audioTrack.enabled = false by default)
 * 3. Live AnalyserNode audio level metering for both local and remote streams
 */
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
  private pingTimer: number | null = null;
  private micStatus: MicStatus = 'idle';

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

  /** Host creates a 4-digit room code and waits for opponent */
  public async createRoom(customCode?: string): Promise<string> {
    this.disconnect();
    this.callbacks?.onStatusChange('initializing', 'Создаём канал связи...');

    const code = customCode || this.generateRoomCode();
    this.roomCode = code;
    const peerId = `${PEER_PREFIX}${code}`;

    return new Promise((resolve, reject) => {
      const peer = new Peer(peerId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
      this.peer = peer;

      const timeout = window.setTimeout(() => {
        if (!this.peer || this.peer.disconnected) {
          this.callbacks?.onStatusChange('error', 'Сервер сигнализации не отвечает');
          reject(new Error('Таймаут подключения к серверу'));
        }
      }, 12_000);

      peer.on('open', () => {
        window.clearTimeout(timeout);
        this.callbacks?.onStatusChange('waiting', `Комната ${code} открыта`);
        resolve(code);
      });

      peer.on('connection', (conn) => {
        // Accept first guest connection
        if (this.dataConn && this.dataConn.open) {
          conn.close();
          return;
        }
        this.remotePeerId = conn.peer;
        this.attachDataConnection(conn);
      });

      peer.on('call', (call) => {
        this.handleIncomingCall(call);
      });

      peer.on('error', (err: Error & { type?: string }) => {
        window.clearTimeout(timeout);
        if (err.type === 'unavailable-id' && !customCode) {
          // Retry with another random 4-digit code
          peer.destroy();
          this.peer = null;
          void this.createRoom().then(resolve).catch(reject);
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
  public async joinRoom(code: string): Promise<void> {
    const clean = code.replace(/\D/g, '').slice(0, 4);
    if (clean.length !== 4) {
      throw new Error('Введите 4 цифры кода комнаты');
    }

    this.disconnect();
    this.roomCode = clean;
    this.remotePeerId = `${PEER_PREFIX}${clean}`;
    this.callbacks?.onStatusChange('connecting', `Подключаемся к комнате ${clean}...`);

    return new Promise((resolve, reject) => {
      const peer = new Peer({
        debug: 0,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        },
      });
      this.peer = peer;

      let settled = false;
      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.callbacks?.onStatusChange('error', 'Комната не найдена или хост не отвечает');
          reject(new Error('Комната не найдена'));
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
      this.callbacks?.onStatusChange('connected', 'Соперник подключён');
      this.startPingLoop();
      // If microphone is already granted, establish persistent muted voice call immediately
      if (this.localStream && !this.mediaConn) {
        this.establishVoiceCall();
      }
      onOpened?.();
    });

    conn.on('data', (raw) => {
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
      this.stopPingLoop();
      this.callbacks?.onStatusChange('disconnected', 'Соперник отключился');
    });

    conn.on('error', () => {
      this.stopPingLoop();
      this.callbacks?.onStatusChange('disconnected', 'Потеряна связь с соперником');
    });
  }

  public send(packet: NetPacket): boolean {
    if (!this.dataConn || !this.dataConn.open) return false;
    try {
      this.dataConn.send(packet);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Soft microphone initialization for Push-to-Talk.
   * Keeps audioTrack.enabled = false until the user holds the PTT button.
   */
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

      // Muted by default for instant zero-latency PTT toggling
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

  /** Toggle Push-to-Talk transmission (zero latency) */
  public setPushToTalkActive(active: boolean): boolean {
    if (!this.localStream) return false;

    this.localStream.getAudioTracks().forEach((track) => {
      track.enabled = active;
    });

    // Ensure voice call is established if connected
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
      // Non-fatal if call fails; game continues normally
    }
  }

  private handleIncomingCall(call: MediaConnection): void {
    try {
      if (this.localStream) {
        call.answer(this.localStream);
      } else {
        // Answer with silent track so we can still receive opponent's voice!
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
    void this.remoteAudioEl.play().catch(() => {
      // Playback will unlock on next user gesture
    });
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

  /** Returns normalized 0..1 frequency bar heights for live PTT waveform visualization */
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
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'PING', t: Date.now() });
    }, 10_000);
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
    this.stopPingLoop();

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
