import { useEffect } from "react";

let lockCount = 0;
let savedScrollY = 0;
let prevBodyStyles: {
  position: string;
  top: string;
  left: string;
  right: string;
  width: string;
  overflow: string;
} | null = null;

/**
 * Reference-counted iOS Safari / iPadOS safe body scroll lock.
 * Unlike `overflow: hidden` alone (which iOS Safari ignores on touch drags),
 * fixing the body at `-scrollY` stops background momentum scrolling completely
 * while restoring the exact scroll position when the last modal closes.
 */
export function lockIosBodyScroll(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  lockCount += 1;
  if (lockCount > 1) return;

  const body = document.body;
  const html = document.documentElement;
  savedScrollY =
    window.scrollY ||
    window.pageYOffset ||
    html.scrollTop ||
    body.scrollTop ||
    0;

  prevBodyStyles = {
    position: body.style.position,
    top: body.style.top,
    left: body.style.left,
    right: body.style.right,
    width: body.style.width,
    overflow: body.style.overflow,
  };

  html.classList.add("modal-scroll-locked");
  body.classList.add("modal-scroll-locked");
  body.style.position = "fixed";
  body.style.top = `-${savedScrollY}px`;
  body.style.left = "0";
  body.style.right = "0";
  body.style.width = "100%";
  body.style.overflow = "hidden";
}

export function unlockIosBodyScroll(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (lockCount <= 0) return;
  lockCount -= 1;
  if (lockCount > 0) return;

  const body = document.body;
  const html = document.documentElement;
  html.classList.remove("modal-scroll-locked");
  body.classList.remove("modal-scroll-locked");

  if (prevBodyStyles) {
    body.style.position = prevBodyStyles.position;
    body.style.top = prevBodyStyles.top;
    body.style.left = prevBodyStyles.left;
    body.style.right = prevBodyStyles.right;
    body.style.width = prevBodyStyles.width;
    body.style.overflow = prevBodyStyles.overflow;
    prevBodyStyles = null;
  } else {
    body.style.position = "";
    body.style.top = "";
    body.style.left = "";
    body.style.right = "";
    body.style.width = "";
    body.style.overflow = "";
  }

  const restoreY = savedScrollY;
  savedScrollY = 0;
  try {
    window.scrollTo({ top: restoreY, left: 0, behavior: "instant" as ScrollBehavior });
  } catch {
    window.scrollTo(0, restoreY);
  }
}

export function useIosScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    lockIosBodyScroll();
    return () => {
      unlockIosBodyScroll();
    };
  }, [active]);
}

let keyboardHelperInstalled = false;

/**
 * Keeps focused inputs visible above the iOS Safari / iPadOS virtual keyboard
 * and exposes `--ios-keyboard-offset` via `window.visualViewport`.
 */
export function installIosKeyboardViewportHelper(): void {
  if (
    keyboardHelperInstalled ||
    typeof window === "undefined" ||
    typeof document === "undefined"
  ) {
    return;
  }
  keyboardHelperInstalled = true;

  const updateViewportMetrics = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    const keyboardHeight = Math.max(
      0,
      Math.round(window.innerHeight - vv.height - vv.offsetTop)
    );
    document.documentElement.style.setProperty(
      "--ios-keyboard-offset",
      `${keyboardHeight > 80 ? keyboardHeight : 0}px`
    );
  };

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", updateViewportMetrics, {
      passive: true,
    });
    window.visualViewport.addEventListener("scroll", updateViewportMetrics, {
      passive: true,
    });
  }

  let focusScrollTimer: number | null = null;
  document.addEventListener(
    "focusin",
    (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") return;
      if (tag === "INPUT") {
        const inputType = ((target as HTMLInputElement).type || "").toLowerCase();
        if (
          inputType === "checkbox" ||
          inputType === "radio" ||
          inputType === "file" ||
          inputType === "range"
        ) {
          return;
        }
      }

      if (focusScrollTimer !== null) {
        window.clearTimeout(focusScrollTimer);
      }
      focusScrollTimer = window.setTimeout(() => {
        focusScrollTimer = null;
        const vv = window.visualViewport;
        const rect = target.getBoundingClientRect();
        const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
        // Only scroll if the keyboard covers or crowds the focused field
        if (rect.bottom > visibleBottom - 24 || rect.top < 12) {
          try {
            target.scrollIntoView({ block: "center", behavior: "smooth" });
          } catch {
            target.scrollIntoView(true);
          }
        }
      }, 280);
    },
    { passive: true }
  );

  document.addEventListener(
    "focusout",
    () => {
      window.setTimeout(updateViewportMetrics, 120);
    },
    { passive: true }
  );
}
