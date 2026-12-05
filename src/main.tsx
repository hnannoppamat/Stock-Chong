import { ComponentType, lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { LanguageProvider, STORE_BRAND_NAME } from "./utils/i18n.tsx";
import { installIosKeyboardViewportHelper } from "./utils/iosScrollLock.ts";
import { getTrackTokenFromLocation } from "./utils/orderShare";
import { getShopTokenFromLocation } from "./utils/shopOrderLink";
import "./index.css";

declare global {
  interface Window {
    __DENEW_APP_BOOTED__?: boolean;
    __DENEW_RESET_CACHES__?: () => void;
  }
}

const PRELOAD_RELOAD_KEY = "denewstock_preload_reloaded";

function isChunkLoadError(err: unknown): boolean {
  const msg = String(
    (err as { message?: string } | null)?.message || err || ""
  ).toLowerCase();
  return (
    msg.includes("importing a module script failed") ||
    msg.includes("failed to fetch dynamically imported module") ||
    msg.includes("error loading dynamically imported module") ||
    msg.includes("load failed") ||
    msg.includes("chunkloaderror")
  );
}

function clearCachesAndReloadOnce(): boolean {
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
    window.location.reload();
  });
  return true;
}

function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      if (isChunkLoadError(err)) {
        const reloading = clearCachesAndReloadOnce();
        if (reloading) {
          return new Promise<{ default: T }>(() => {});
        }
      }
      throw err;
    }
  });
}

const LazyApp = lazyWithRetry(() => import("./App.tsx"));
const LazyPublicShopOrderView = lazyWithRetry(() =>
  import("./components/PublicShopOrderView.tsx").then((m) => ({
    default: m.PublicShopOrderView,
  }))
);
const LazyPublicOrderStatusView = lazyWithRetry(() =>
  import("./components/PublicOrderStatusView.tsx").then((m) => ({
    default: m.PublicOrderStatusView,
  }))
);

function BootFallback({
  label = `กำลังโหลด ${STORE_BRAND_NAME}...`,
}: {
  label?: string;
}) {
  return (
    <div className="min-h-screen min-h-[100dvh] bg-surface text-on-surface flex flex-col items-center justify-center gap-3 px-4 pt-safe pb-safe">
      <img
        src="/icon.svg"
        alt={STORE_BRAND_NAME}
        width={56}
        height={56}
        decoding="async"
        className="w-14 h-14 rounded-2xl shadow-sm border border-outline-variant/40"
      />
      <div className="flex items-center gap-2 text-[13.5px] font-semibold text-on-surface-variant">
        <span className="w-4 h-4 rounded-full border-2 border-primary/30 border-t-primary animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}

function RootRouter() {
  const [publicTrackToken, setPublicTrackToken] = useState<string | null>(() =>
    getTrackTokenFromLocation()
  );
  const [publicShopToken, setPublicShopToken] = useState<string | null>(() =>
    getShopTokenFromLocation()
  );

  useEffect(() => {
    const syncPublicRoutes = () => {
      setPublicTrackToken(getTrackTokenFromLocation());
      setPublicShopToken(getShopTokenFromLocation());
    };
    window.addEventListener("popstate", syncPublicRoutes);
    return () => window.removeEventListener("popstate", syncPublicRoutes);
  }, []);

  if (publicShopToken) {
    return (
      <Suspense fallback={<BootFallback label="กำลังเปิดหน้าร้านค้า..." />}>
        <LazyPublicShopOrderView shopToken={publicShopToken} />
      </Suspense>
    );
  }

  if (publicTrackToken) {
    return (
      <Suspense fallback={<BootFallback label="กำลังโหลดสถานะออเดอร์..." />}>
        <LazyPublicOrderStatusView shareToken={publicTrackToken} />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<BootFallback />}>
      <LazyApp />
    </Suspense>
  );
}

if (typeof window !== "undefined") {
  window.__DENEW_APP_BOOTED__ = true;
  installIosKeyboardViewportHelper();

  // Clean up any temporary cache-bust query param (_cb) after a recovery reload
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has("_cb")) {
      url.searchParams.delete("_cb");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  } catch {
    // ignore restricted history environments
  }

  // Purge legacy opaque ImgBB SW cache that can poison failed cross-origin images on iPadOS Safari
  try {
    if ("caches" in window && typeof window.caches.delete === "function") {
      void window.caches.delete("imgbb-product-images").catch(() => {});
    }
  } catch {
    // ignore restricted cache environments
  }

  // Only register the Service Worker in production builds so dev/preview Safari sessions
  // never get stuck behind a stale dev SW cache or broken WebSocket interception.
  if (import.meta.env.PROD) {
    try {
      registerSW({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            void registration.update().catch(() => {});
          }
        },
        onRegisterError() {
          // Ignore SW registration errors on restricted Safari WebViews or Private Browsing
        },
      });
    } catch {
      // ignore restricted WebKit environments
    }
  } else if ("serviceWorker" in navigator) {
    // Clean up any stale dev SW previously registered on Safari
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((reg) => {
          void reg.unregister().catch(() => {});
        });
      })
      .catch(() => {});
  }

  // Clear the chunk-reload guard once the app boots cleanly so future deploys can recover too
  window.setTimeout(() => {
    try {
      window.sessionStorage.removeItem(PRELOAD_RELOAD_KEY);
      window.sessionStorage.removeItem("denew_boot_recovered");
    } catch {
      // ignore
    }
  }, 4000);

  // Prevent benign iOS WebKit AbortError / suspended network rejections from stalling UI
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason as { name?: string; message?: string } | undefined;
    const name = reason?.name || "";
    const msg = String(reason?.message || reason || "");
    if (
      msg.includes("Importing a module script failed") ||
      msg.includes("Failed to fetch dynamically imported module")
    ) {
      event.preventDefault();
      clearCachesAndReloadOnce();
      return;
    }
    if (
      name === "AbortError" ||
      msg.includes("Load failed") ||
      msg.includes("Failed to fetch") ||
      msg.includes("The operation was aborted") ||
      msg.includes("ResizeObserver loop")
    ) {
      event.preventDefault();
    }
  });

  // Guard against benign Safari ResizeObserver loop errors and stale dynamic-import crashes
  window.addEventListener("error", (event) => {
    const msg = String(event.message || "");
    if (msg.includes("ResizeObserver loop")) {
      event.preventDefault();
      return;
    }
    if (
      msg.includes("Importing a module script failed") ||
      msg.includes("Failed to fetch dynamically imported module")
    ) {
      clearCachesAndReloadOnce();
    }
  });

  // Recover cleanly if a suspended Safari/PWA tab requests an outdated JS chunk after deploy
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    clearCachesAndReloadOnce();
  });
}

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <LanguageProvider>
      <RootRouter />
    </LanguageProvider>
  </ErrorBoundary>
);
