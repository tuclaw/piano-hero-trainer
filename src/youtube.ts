/**
 * Official audio of What Once Was, uploaded by the label Heist or Hit.
 * Chart time 0 is the downbeat of that recording: the chorus
 * ("Baby, I've been there before") is at 78.9s, which is 1:19 in the video.
 * The sync slider nudges this if a browser's player clock sits early or late.
 */
export const VIDEO_ID = "5mKX21of0sM";
export const VIDEO_ORIGIN = 0;

interface YTPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  mute: () => void;
  unMute: () => void;
  setVolume: (volume: number) => void;
}

interface YTNamespace {
  Player: new (
    element: string | HTMLElement,
    options: {
      videoId: string;
      width: number;
      height: number;
      playerVars: Record<string, string | number>;
      events: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayer;
  PlayerState: { PLAYING: number; ENDED: number; BUFFERING: number; PAUSED: number };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

/**
 * Visible YouTube player. The chart clock follows getCurrentTime(),
 * smoothed between polls so a seek or a buffer stall snaps the notes back.
 */
export class Recording {
  private player: YTPlayer | null = null;
  private ready = false;
  private gestured = false;
  private media = 0;
  private stamp = 0;
  private frozen = true;
  private rate = 1;
  private failed = false;
  private acceptPlay = false;
  errorCode = 0;
  everPlayed = false;
  onBlocked: (() => void) | null = null;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly elementId: string) {}

  load() {
    const boot = () => this.create();
    if (window.YT?.Player) {
      boot();
      return;
    }
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      boot();
    };
    if (!document.querySelector("script[data-youtube-iframe]")) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.dataset.youtubeIframe = "1";
      document.head.append(script);
    }
  }

  get ok() {
    return this.ready && !this.failed;
  }

  whenReady(fn: () => void) {
    if (this.ready) fn();
    else this.waiters.push(fn);
  }

  /**
   * Call from the press-to-start click. Starting and pausing in that gesture
   * lets a later playVideo() run when the lead-in ends.
   */
  nudge() {
    if (!this.player || !this.ready) return false;
    this.player.mute();
    this.player.playVideo();
    this.player.pauseVideo();
    this.player.unMute();
    this.player.setVolume(100);
    this.gestured = true;
    return true;
  }

  get hasGesture() {
    return this.gestured;
  }

  /** Forget the muted gesture-play so only a real start counts as playback. */
  arm() {
    this.acceptPlay = false;
    this.everPlayed = false;
  }

  play() {
    this.acceptPlay = true;
    this.player?.playVideo();
  }

  pause() {
    this.player?.pauseVideo();
    this.frozen = true;
  }

  seek(videoTime: number) {
    const t = Math.max(0, videoTime);
    this.player?.seekTo(t, true);
    this.media = t;
    this.stamp = performance.now();
  }

  setRate(rate: number) {
    this.rate = rate;
    const allowed = rate <= 0.8 ? 0.75 : 1;
    this.rate = allowed;
    this.player?.setPlaybackRate(allowed);
  }

  get ended() {
    return this.player?.getPlayerState() === window.YT?.PlayerState.ENDED;
  }

  /** Chart seconds. `sync` delays the notes when they were landing early. */
  songTime(sync: number) {
    const extra = this.frozen ? 0 : ((performance.now() - this.stamp) / 1000) * this.rate;
    return this.media + extra - VIDEO_ORIGIN - sync;
  }

  poll() {
    const player = this.player;
    if (!player || !this.ready) return;
    let t = 0;
    let state = -1;
    try {
      t = player.getCurrentTime() || 0;
      state = player.getPlayerState();
    } catch {
      return;
    }
    const playing = state === window.YT?.PlayerState.PLAYING;
    if (playing && this.acceptPlay) this.everPlayed = true;
    const now = performance.now();
    if (!playing) {
      this.media = t;
      this.stamp = now;
      this.frozen = true;
      return;
    }
    const predicted = this.media + ((now - this.stamp) / 1000) * this.rate;
    if (this.frozen || Math.abs(predicted - t) > 0.12) {
      this.media = t;
      this.stamp = now;
    }
    this.frozen = false;
  }

  private create() {
    if (!window.YT?.Player || this.player) return;
    this.player = new window.YT.Player(this.elementId, {
      videoId: VIDEO_ID,
      width: 256,
      height: 144,
      playerVars: {
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        controls: 1,
        origin: location.origin,
      },
      events: {
        onReady: () => {
          this.ready = true;
          for (const fn of this.waiters) fn();
          this.waiters.length = 0;
        },
        onStateChange: () => this.poll(),
        onError: (event) => {
          this.failed = true;
          this.errorCode = event.data;
          const host = document.getElementById(this.elementId);
          if (host) host.dataset.ytError = String(event.data);
          this.onBlocked?.();
        },
      },
    });
  }
}
