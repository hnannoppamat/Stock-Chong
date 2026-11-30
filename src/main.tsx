import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./index.css";

if (typeof window !== "undefined") {
  registerSW({
    immediate: true,
    onRegisterError() {
      // Ignore SW registration errors on restricted iOS WebViews or Private Browsing
    },
  });

  // Recover cleanly if a suspended iOS PWA/Safari tab requests an outdated JS chunk after deploy
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    try {
      const key = "denewstock_preload_reloaded";
      if (!window.sessionStorage.getItem(key)) {
        window.sessionStorage.setItem(key, "1");
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });
}

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
