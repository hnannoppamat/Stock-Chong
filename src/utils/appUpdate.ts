type UpdateListener = () => void;

type UpdateSWFn = (reloadPage?: boolean) => Promise<void>;

const listeners = new Set<UpdateListener>();

let swRegistration: ServiceWorkerRegistration | null = null;
let updateSWHandler: UpdateSWFn | null = null;
let updateAvailable = false;
let lastCheckedAt: number | null = null;
let initialEntryScriptSrc: string | null = null;

function emit() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

function captureCurrentEntryScript(): string | null {
  if (typeof document === "undefined") return null;
  if (initialEntryScriptSrc !== null) return initialEntryScriptSrc;
  const scripts = Array.from(
    document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')
  );
  const appScript = scripts.find((s) => {
    const src = s.getAttribute("src") || "";
    return src.includes("/assets/") || src.includes("index-");
  });
  initialEntryScriptSrc = appScript?.getAttribute("src") || "";
  return initialEntryScriptSrc;
}

function extractEntryScriptFromHtml(html: string): string | null {
  const match = html.match(
    /<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/i
  );
  return match?.[1] || null;
}

export function subscribeAppUpdate(listener: UpdateListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAppUpdateSnapshot() {
  return {
    updateAvailable,
    lastCheckedAt,
  };
}

export function registerAppUpdater(
  registration: ServiceWorkerRegistration | undefined,
  updateSW: UpdateSWFn
) {
  captureCurrentEntryScript();
  if (registration) {
    swRegistration = registration;
    if (registration.waiting) {
      updateAvailable = true;
      emit();
    }
    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (
          installing.state === "installed" &&
          navigator.serviceWorker.controller
        ) {
          updateAvailable = true;
          emit();
        }
      });
    });
  }
  updateSWHandler = updateSW;
}

export function notifyAppUpdateAvailable() {
  if (!updateAvailable) {
    updateAvailable = true;
    emit();
  }
}

export function cleanUpdateQueryParam() {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has("_v")) {
      url.searchParams.delete("_v");
      window.history.replaceState({}, "", url.toString());
    }
  } catch {
    // ignore restricted history environments
  }
}

export async function checkForAppUpdate(): Promise<
  "update_available" | "up_to_date" | "error"
> {
  if (typeof window === "undefined") return "up_to_date";
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "error";
  }

  captureCurrentEntryScript();
  let foundUpdate = updateAvailable;

  // 1) Ask active Service Worker registration to check for a newer SW script
  try {
    if (!swRegistration && "serviceWorker" in navigator) {
      swRegistration =
        (await navigator.serviceWorker.getRegistration()) || null;
    }
    if (swRegistration) {
      await swRegistration.update();
      if (swRegistration.waiting || swRegistration.installing) {
        foundUpdate = true;
      }
    }
  } catch {
    // Ignore SW update check failure (e.g. Safari Private Browsing or dev mode)
  }

  // 2) Compare live index.html entry bundle hash against currently loaded bundle
  //    (works reliably on iOS/iPadOS Home Screen PWA even when SW check is deferred)
  try {
    const currentSrc = captureCurrentEntryScript();
    if (currentSrc) {
      const res = await fetch(`/index.html?_check=${Date.now()}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      if (res.ok) {
        const html = await res.text();
        const remoteSrc = extractEntryScriptFromHtml(html);
        if (remoteSrc && remoteSrc !== currentSrc) {
          foundUpdate = true;
        }
      }
    }
  } catch {
    if (!foundUpdate) {
      return "error";
    }
  }

  lastCheckedAt = Date.now();
  if (foundUpdate && !updateAvailable) {
    updateAvailable = true;
  }
  emit();

  return foundUpdate ? "update_available" : "up_to_date";
}

export async function applyAppUpdate(): Promise<void> {
  if (typeof window === "undefined") return;

  // Clear non-image app caches so the browser loads the freshest HTML/JS/CSS
  // without touching localStorage, IndexedDB, or Firebase Auth session!
  try {
    if ("caches" in window && typeof window.caches.keys === "function") {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter(
            (k) =>
              !k.includes("product-cdn-images") &&
              !k.includes("store-proxy-images") &&
              !k.includes("google-fonts")
          )
          .map((k) => window.caches.delete(k).catch(() => {}))
      );
    }
  } catch {
    // ignore cache errors
  }

  // Activate waiting service worker if present
  try {
    if (updateSWHandler && swRegistration?.waiting) {
      await updateSWHandler(true);
      return;
    }
    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: "SKIP_WAITING" });
    }
  } catch {
    // fallback to clean cache-busted reload below
  }

  try {
    const url = new URL(window.location.href);
    url.searchParams.set("_v", String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}
