import { ProductItem } from "../types";

export type PushPermissionState =
  | "granted"
  | "denied"
  | "default"
  | "unsupported";

const PUSH_PREF_KEY = "denewstock_push_low_stock_v1";
const SESSION_INITIAL_PUSH_KEY = "denewstock_push_low_stock_sent_session_v1";

export function isPushNotificationSupported(): boolean {
  try {
    return typeof window !== "undefined" && "Notification" in window;
  } catch {
    return false;
  }
}

export function getPushPermissionState(): PushPermissionState {
  if (!isPushNotificationSupported()) return "unsupported";
  try {
    return Notification.permission as PushPermissionState;
  } catch {
    return "unsupported";
  }
}

export function loadPushEnabledPreference(): boolean {
  try {
    const raw = window.localStorage.getItem(PUSH_PREF_KEY);
    if (raw === null) return true;
    return raw === "true";
  } catch {
    return true;
  }
}

export function savePushEnabledPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(PUSH_PREF_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage quota errors
  }
}

export function hasSentSessionInitialLowStockPush(uid: string): boolean {
  try {
    return (
      window.sessionStorage.getItem(`${SESSION_INITIAL_PUSH_KEY}_${uid}`) === "1"
    );
  } catch {
    return false;
  }
}

export function markSessionInitialLowStockPushSent(uid: string): void {
  try {
    window.sessionStorage.setItem(`${SESSION_INITIAL_PUSH_KEY}_${uid}`, "1");
  } catch {
    // ignore
  }
}

export async function requestBrowserPushPermission(): Promise<PushPermissionState> {
  if (!isPushNotificationSupported()) return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  try {
    const result = await Notification.requestPermission();
    return result as PushPermissionState;
  } catch {
    return getPushPermissionState();
  }
}

async function dispatchBrowserNotification(
  title: string,
  body: string,
  options?: {
    tag?: string;
    onClick?: () => void;
  }
): Promise<boolean> {
  if (!isPushNotificationSupported()) return false;
  if (Notification.permission !== "granted") return false;

  const icon = "/pwa-192x192.png";
  const badge = "/pwa-192x192.png";
  const tag = options?.tag || "denewstock-low-stock-alert";

  // Prefer active PWA Service Worker notification when available (works smoothly on mobile PWA & desktop)
  try {
    if (
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      navigator.serviceWorker.controller
    ) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, {
          body,
          icon,
          badge,
          tag,
          requireInteraction: false,
          data: { url: "/?view=low-stock" },
        });
        return true;
      }
    }
  } catch {
    // Fall through to standard Web Notification constructor
  }

  try {
    const noti = new Notification(title, {
      body,
      icon,
      badge,
      tag,
    });
    if (options?.onClick) {
      noti.onclick = () => {
        try {
          window.focus();
        } catch {
          // ignore
        }
        options.onClick?.();
        noti.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a Browser/PWA Push Notification alerting that products are below their Low Threshold.
 * Strictly omits purchase/unit cost figures so notifications are safe for both Staff and Owner devices.
 */
export async function sendLowStockPushNotification(
  lowStockProducts: ProductItem[],
  options?: {
    newlyTriggered?: ProductItem[];
    onClick?: () => void;
  }
): Promise<boolean> {
  if (lowStockProducts.length === 0) return false;

  const outOfStockCount = lowStockProducts.filter((p) => p.stock <= 0).length;
  const highlighted =
    options?.newlyTriggered && options.newlyTriggered.length > 0
      ? options.newlyTriggered
      : lowStockProducts;

  const title =
    outOfStockCount > 0
      ? `🚨 สินค้าหมด/ใกล้หมด ${lowStockProducts.length} รายการ (หมดแล้ว ${outOfStockCount})`
      : `⚠️ สต็อกต่ำกว่าเกณฑ์ ${lowStockProducts.length} รายการ ต้องสั่งซื้อเพิ่ม`;

  const topLines = highlighted.slice(0, 3).map((p) => {
    const statusText = p.stock <= 0 ? "หมดสต็อก (0)" : `เหลือ ${p.stock}`;
    return `• ${p.sku} ${p.name}: ${statusText} / ขั้นต่ำ ${p.lowThreshold} ชิ้น`;
  });

  if (lowStockProducts.length > topLines.length) {
    topLines.push(
      `และอีก ${lowStockProducts.length - topLines.length} รายการ — แตะเพื่อเปิดดูรายการสั่งซื้อเพิ่ม`
    );
  }

  return dispatchBrowserNotification(title, topLines.join("\n"), {
    tag: "denewstock-low-stock-alert",
    onClick: options?.onClick,
  });
}

export async function sendPushEnabledConfirmation(
  lowStockProducts: ProductItem[],
  onClick?: () => void
): Promise<boolean> {
  if (lowStockProducts.length > 0) {
    return sendLowStockPushNotification(lowStockProducts, { onClick });
  }
  return dispatchBrowserNotification(
    "เปิดการแจ้งเตือนสต็อกต่ำ (DénewStock) แล้ว",
    "ระบบจะส่ง Push Notification ทันทีเมื่อมีสินค้าลดต่ำกว่าเกณฑ์ต่ำสุด เพื่อเตือนให้สั่งซื้อเพิ่ม",
    {
      tag: "denewstock-push-ready",
      onClick,
    }
  );
}
