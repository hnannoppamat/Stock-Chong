import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { LanguageProvider, STORE_BRAND_NAME } from "./utils/i18n.tsx";
import { getTrackTokenFromLocation } from "./utils/orderShare";
import { getShopTokenFromLocation } from "./utils/shopOrderLink";
import "./index.css";

const LazyApp = lazy(() => import("./App.tsx"));
const LazyPublicShopOrderView = lazy(() =>
  import("./components/PublicShopOrderView.tsx").then((m) => ({
    default: m.PublicShopOrderView,
  }))
);
const LazyPublicOrderStatusView = lazy(() =>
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
    <div className="min-h-[100dvh] bg-surface text-on-surface flex flex-col items-center justify-center gap-3 px-4 pt-safe pb-safe">
      <img
        src="/icon.svg"
        alt={STORE_BRAND_NAME}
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
  const PRELOAD_RELOAD_KEY = "denewstock_preload_reloaded";

  // Only register the Service Worker in production builds so dev/preview iOS sessions
  // never get stuck behind a stale dev SW cache or broken WebSocket interception.
  if (import.meta.env.PROD) {
    try {
      registerSW({
        immediate: true,
        onRegisterError() {
          // Ignore SW registration errors on restricted iOS WebViews or Private Browsing
        },
      });
    } catch {
      // ignore restricted WebKit environments
    }
  } else if ("serviceWorker" in navigator) {
    // Clean up any stale dev SW previously registered on iOS Safari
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
      name === "AbortError" ||
      msg.includes("Load failed") ||
      msg.includes("Failed to fetch") ||
      msg.includes("The operation was aborted") ||
      msg.includes("ResizeObserver loop")
    ) {
      event.preventDefault();
    }
  });

  // Guard against benign iOS Safari ResizeObserver loop errors and stale dynamic-import crashes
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
      try {
        if (!window.sessionStorage.getItem(PRELOAD_RELOAD_KEY)) {
          window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, "1");
          window.location.reload();
        }
      } catch {
        // ignore
      }
    }
  });

  // Recover cleanly if a suspended iOS PWA/Safari tab requests an outdated JS chunk after deploy
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    const reloadOnce = () => {
      try {
        if (!window.sessionStorage.getItem(PRELOAD_RELOAD_KEY)) {
          window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, "1");
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
    };
    if ("caches" in window) {
      void window.caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
        .catch(() => {})
        .finally(reloadOnce);
    } else {
      reloadOnce();
    }
  });
}

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <LanguageProvider>
      <RootRouter />
    </LanguageProvider>
  </ErrorBoundary>
);
