export type AlertSoundType =
  | "new_order"
  | "customer_chat"
  | "ready_to_ship"
  | "important_change"
  | "urgent_alert";

export interface SoundAlertPreferences {
  enabled: boolean;
  remindReadyToShip: boolean;
}

const STORAGE_KEY = "denewstock_sound_alerts_v1";

const DEFAULT_PREFS: SoundAlertPreferences = {
  enabled: true,
  remindReadyToShip: true,
};

let sharedAudioCtx: AudioContext | null = null;
const lastPlayedAt: Partial<Record<AlertSoundType, number>> = {};

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function loadSoundPreferences(): SoundAlertPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<SoundAlertPreferences>;
    return {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_PREFS.enabled,
      remindReadyToShip:
        typeof parsed.remindReadyToShip === "boolean"
          ? parsed.remindReadyToShip
          : DEFAULT_PREFS.remindReadyToShip,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveSoundPreferences(prefs: SoundAlertPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

let audioSuspendListenerAttached = false;

function ensureBackgroundAudioSuspend(): void {
  if (audioSuspendListenerAttached || typeof window === "undefined") return;
  audioSuspendListenerAttached = true;
  window.addEventListener("pagehide", () => {
    if (sharedAudioCtx && sharedAudioCtx.state === "running") {
      void sharedAudioCtx.suspend().catch(() => {});
    }
  });
}

/**
 * Unlocks the Web Audio context on the user's first pointer/key gesture
 * so real-time incoming alerts from other devices can play immediately.
 * Returns true if the context is running (callers can stop re-invoking on every tap).
 */
export function unlockAudioContext(): boolean {
  const ctx = getAudioContext();
  if (!ctx) return false;
  ensureBackgroundAudioSuspend();
  if (ctx.state === "running") return true;
  // On iOS Safari, AudioContext state can be "suspended" or iOS-specific "interrupted"
  void ctx.resume().catch(() => {});
  return false;
}

interface ToneStep {
  freq: number;
  startOffset: number;
  duration: number;
  gain: number;
  type: OscillatorType;
}

function scheduleTones(ctx: AudioContext, steps: ToneStep[]): void {
  const now = ctx.currentTime + 0.015;
  steps.forEach((step) => {
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = step.type;
    osc.frequency.setValueAtTime(step.freq, now + step.startOffset);

    const startTime = now + step.startOffset;
    const endTime = startTime + step.duration;

    gainNode.gain.setValueAtTime(0.0001, startTime);
    gainNode.gain.exponentialRampToValueAtTime(
      Math.max(0.001, step.gain),
      startTime + 0.018
    );
    gainNode.gain.exponentialRampToValueAtTime(0.0001, endTime);

    osc.connect(gainNode);
    gainNode.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(endTime + 0.02);
  });
}

const SOUND_PATTERNS: Record<AlertSoundType, ToneStep[]> = {
  // Bright 4-note shop bell chime for New Orders
  new_order: [
    { freq: 523.25, startOffset: 0.0, duration: 0.16, gain: 0.2, type: "triangle" },
    { freq: 659.25, startOffset: 0.11, duration: 0.16, gain: 0.22, type: "triangle" },
    { freq: 783.99, startOffset: 0.22, duration: 0.18, gain: 0.22, type: "triangle" },
    { freq: 1046.5, startOffset: 0.34, duration: 0.36, gain: 0.24, type: "sine" },
  ],
  // Crisp bright 3-note message ping for incoming customer live chat
  customer_chat: [
    { freq: 880.0, startOffset: 0.0, duration: 0.11, gain: 0.2, type: "sine" },
    { freq: 1174.66, startOffset: 0.1, duration: 0.14, gain: 0.22, type: "sine" },
    { freq: 1318.51, startOffset: 0.22, duration: 0.22, gain: 0.2, type: "triangle" },
  ],
  // Distinct double-pulse dispatch chime for Orders Ready to Ship
  ready_to_ship: [
    { freq: 783.99, startOffset: 0.0, duration: 0.14, gain: 0.2, type: "sine" },
    { freq: 987.77, startOffset: 0.12, duration: 0.2, gain: 0.22, type: "sine" },
    { freq: 783.99, startOffset: 0.34, duration: 0.14, gain: 0.2, type: "sine" },
    { freq: 1174.66, startOffset: 0.46, duration: 0.28, gain: 0.22, type: "triangle" },
  ],
  // Clean 2-tone chime for important stock/order updates
  important_change: [
    { freq: 659.25, startOffset: 0.0, duration: 0.14, gain: 0.16, type: "sine" },
    { freq: 880.0, startOffset: 0.12, duration: 0.24, gain: 0.18, type: "sine" },
  ],
  // Urgent 3-pulse alert for critical approvals & low-stock alerts
  urgent_alert: [
    { freq: 698.46, startOffset: 0.0, duration: 0.15, gain: 0.22, type: "triangle" },
    { freq: 880.0, startOffset: 0.16, duration: 0.15, gain: 0.24, type: "triangle" },
    { freq: 698.46, startOffset: 0.34, duration: 0.15, gain: 0.22, type: "triangle" },
    { freq: 987.77, startOffset: 0.5, duration: 0.28, gain: 0.24, type: "triangle" },
  ],
};

/**
 * Plays a synthesized notification chime using the Web Audio API.
 * Deduplicates rapid duplicate triggers (e.g. WebSocket + Firestore firing together).
 */
export function playAlertSound(
  type: AlertSoundType,
  options?: { force?: boolean; enabled?: boolean }
): boolean {
  const isEnabled = options?.enabled ?? loadSoundPreferences().enabled;
  if (!isEnabled && !options?.force) return false;

  const nowMs = Date.now();
  const prevMs = lastPlayedAt[type] ?? 0;
  if (!options?.force && nowMs - prevMs < 450) {
    return false;
  }
  lastPlayedAt[type] = nowMs;

  const ctx = getAudioContext();
  if (!ctx) return false;

  const playNow = () => {
    try {
      scheduleTones(ctx, SOUND_PATTERNS[type]);
    } catch {
      // ignore audio scheduling errors on restricted devices
    }
  };

  if (ctx.state !== "running") {
    void ctx
      .resume()
      .then(playNow)
      .catch(() => {});
  } else {
    playNow();
  }

  return true;
}
