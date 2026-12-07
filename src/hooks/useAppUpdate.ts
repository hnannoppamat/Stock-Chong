import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyAppUpdate,
  checkForAppUpdate,
  getAppUpdateSnapshot,
  subscribeAppUpdate,
} from "../utils/appUpdate";

const AUTO_CHECK_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes between foreground checks

export interface AppUpdateState {
  updateAvailable: boolean;
  bannerDismissed: boolean;
  isChecking: boolean;
  isUpdating: boolean;
  lastCheckedLabel: string | null;
  checkNow: () => Promise<"update_available" | "up_to_date" | "error">;
  applyUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

function formatTimeLabel(ts: number | null): string | null {
  if (!ts) return null;
  try {
    return new Date(ts).toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return null;
  }
}

export function useAppUpdate(): AppUpdateState {
  const [snapshot, setSnapshot] = useState(() => getAppUpdateSnapshot());
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const lastAutoCheckRef = useRef<number>(Date.now());

  useEffect(() => {
    return subscribeAppUpdate(() => {
      const next = getAppUpdateSnapshot();
      setSnapshot(next);
      if (next.updateAvailable) {
        setBannerDismissed(false);
      }
    });
  }, []);

  // Quietly re-check when returning to the app from background (max once every 5 mins)
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const handleVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastAutoCheckRef.current < AUTO_CHECK_COOLDOWN_MS) return;
      lastAutoCheckRef.current = now;
      void checkForAppUpdate();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const checkNow = useCallback(async () => {
    setIsChecking(true);
    try {
      const result = await checkForAppUpdate();
      lastAutoCheckRef.current = Date.now();
      return result;
    } finally {
      setIsChecking(false);
    }
  }, []);

  const applyUpdate = useCallback(async () => {
    setIsUpdating(true);
    try {
      await applyAppUpdate();
    } catch {
      setIsUpdating(false);
    }
  }, []);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
  }, []);

  return {
    updateAvailable: snapshot.updateAvailable,
    bannerDismissed,
    isChecking,
    isUpdating,
    lastCheckedLabel: formatTimeLabel(snapshot.lastCheckedAt),
    checkNow,
    applyUpdate,
    dismissBanner,
  };
}
