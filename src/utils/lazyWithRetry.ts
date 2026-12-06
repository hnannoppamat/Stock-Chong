import { ComponentType, lazy } from "react";

const PRELOAD_RELOAD_KEY = "denewstock_preload_reloaded";

export function isChunkLoadError(err: unknown): boolean {
  const msg = String(
    (err as { message?: string } | null)?.message || err || ""
  ).toLowerCase();
  return (
    msg.includes("importing a module script failed") ||
    msg.includes("failed to fetch dynamically imported module") ||
    msg.includes("error loading dynamically imported module") ||
    msg.includes("unable to preload css") ||
    msg.includes("chunkloaderror")
  );
}

export function clearCachesAndReloadOnce(): boolean {
  if (typeof window === "undefined") return false;
  let alreadyReloaded = false;
  try {
    alreadyReloaded =
      window.sessionStorage.getItem(PRELOAD_RELOAD_KEY) === "1" ||
      window.location.search.includes("_cb=");
    if (!alreadyReloaded) {
      window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, "1");
    }
  } catch {
    alreadyReloaded = window.location.search.includes("_cb=");
  }
  if (alreadyReloaded) return false;

  if (typeof window.__DENEW_RESET_CACHES__ === "function") {
    window.__DENEW_RESET_CACHES__();
    return true;
  }

  const tasks: Promise<unknown>[] = [];
  if ("serviceWorker" in navigator && navigator.serviceWorker.getRegistrations) {
    tasks.push(
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) =>
          Promise.all(regs.map((r) => r.unregister().catch(() => {})))
        )
        .catch(() => {})
    );
  }
  if ("caches" in window && window.caches.keys) {
    tasks.push(
      window.caches
        .keys()
        .then((keys) =>
          Promise.all(keys.map((k) => window.caches.delete(k).catch(() => {})))
        )
        .catch(() => {})
    );
  }
  void Promise.all(tasks).finally(() => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("_cb", String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  });
  return true;
}

export function clearChunkReloadGuard(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PRELOAD_RELOAD_KEY);
    window.sessionStorage.removeItem("denew_boot_recovered");
  } catch {
    // ignore
  }
}

/**
 * Wraps React.lazy dynamic imports with:
 * 1) One quick automatic retry after 350ms for transient network/dev-server hiccups
 * 2) Clean cache-clearing reload if Safari/PWA references an outdated chunk hash
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (firstErr) {
      if (!isChunkLoadError(firstErr)) {
        throw firstErr;
      }
      // Retry once after a short delay in case of a brief network drop or dev server restart
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 350);
      });
      try {
        return await factory();
      } catch (secondErr) {
        if (isChunkLoadError(secondErr)) {
          const reloading = clearCachesAndReloadOnce();
          if (reloading) {
            return new Promise<{ default: T }>(() => {});
          }
        }
        throw secondErr;
      }
    }
  });
}
