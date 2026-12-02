import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./index.css";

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
    <App />
  </ErrorBoundary>
);
