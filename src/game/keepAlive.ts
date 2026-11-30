/**
 * KeepAliveManager handles Screen Wake Lock and iframe parent activity heartbeats
 * to prevent mobile screen sleep or iframe idle suspension during online matches.
 */

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

class KeepAliveManager {
  private wakeLock: WakeLockSentinelLike | null = null;
  private heartbeatInterval: number | null = null;
  private lastPingAt = 0;
  private active = false;
  private listenersAttached = false;

  public start(): void {
    if (this.active) return;
    this.active = true;

    void this.requestWakeLock();
    this.sendActivityPing(true);

    if (this.heartbeatInterval === null) {
      this.heartbeatInterval = window.setInterval(() => {
        this.sendActivityPing(true);
      }, 25_000);
    }

    if (!this.listenersAttached) {
      this.listenersAttached = true;
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      window.addEventListener('pointerdown', this.handleUserActivity, { passive: true });
      window.addEventListener('keydown', this.handleUserActivity, { passive: true });
    }
  }

  public stop(): void {
    this.active = false;

    if (this.heartbeatInterval !== null) {
      window.clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    if (this.listenersAttached) {
      this.listenersAttached = false;
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      window.removeEventListener('pointerdown', this.handleUserActivity);
      window.removeEventListener('keydown', this.handleUserActivity);
    }

    void this.releaseWakeLock();
  }

  public notifyInteraction(): void {
    this.sendActivityPing(false);
  }

  private handleVisibilityChange = (): void => {
    if (this.active && document.visibilityState === 'visible') {
      void this.requestWakeLock();
      this.sendActivityPing(true);
    }
  };

  private handleUserActivity = (): void => {
    this.sendActivityPing(false);
  };

  private async requestWakeLock(): Promise<void> {
    try {
      const wakeLockApi = navigator.wakeLock;
      if (!wakeLockApi || typeof wakeLockApi.request !== 'function') return;
      if (this.wakeLock && !this.wakeLock.released) return;
      this.wakeLock = await wakeLockApi.request('screen');
      this.wakeLock.addEventListener?.('release', () => {
        this.wakeLock = null;
      });
    } catch {
      // Wake Lock may be unavailable or restricted in certain iframes/browsers
    }
  }

  private async releaseWakeLock(): Promise<void> {
    try {
      if (this.wakeLock && !this.wakeLock.released) {
        await this.wakeLock.release();
      }
    } catch {
      // Ignore release errors
    } finally {
      this.wakeLock = null;
    }
  }

  private sendActivityPing(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastPingAt < 5_000) {
      return;
    }
    this.lastPingAt = now;

    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(
          {
            type: 'GAME_ACTIVITY_PING',
            source: 'battleship-armada',
            timestamp: now,
          },
          '*'
        );
      }
    } catch {
      // Ignore cross-origin postMessage restrictions
    }
  }
}

export const keepAliveManager = new KeepAliveManager();
