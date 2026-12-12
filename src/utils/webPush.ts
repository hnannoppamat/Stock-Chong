export interface WebPushCapabilities {
  supported: boolean;
  isIOS: boolean;
  isStandalone: boolean;
  requiresIOSHomeScreen: boolean;
  permission: NotificationPermission | "unsupported";
}

export function getWebPushCapabilities(): WebPushCapabilities {
  if (typeof window === "undefined") {
    return {
      supported: false,
      isIOS: false,
      isStandalone: false,
      requiresIOSHomeScreen: false,
      permission: "unsupported",
    };
  }

  const ua = (window.navigator.userAgent || "").toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (window.navigator.platform === "MacIntel" &&
      (window.navigator.maxTouchPoints || 0) > 1);
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone ===
      true;

  const hasNotification = "Notification" in window;
  const hasSW = "serviceWorker" in navigator;
  const hasPush = "PushManager" in window;

  const requiresIOSHomeScreen = isIOS && !isStandalone;
  const supported = hasNotification && hasSW && hasPush;

  return {
    supported,
    isIOS,
    isStandalone,
    requiresIOSHomeScreen,
    permission: hasNotification ? Notification.permission : "unsupported",
  };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function detectDeviceLabel(): string {
  if (typeof navigator === "undefined") return "อุปกรณ์ร้านค้า";
  const ua = navigator.userAgent || "";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  return "อุปกรณ์ร้านค้า";
}

async function getOrRegisterPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) {
      await navigator.serviceWorker.ready;
      return existing;
    }
    // Register lightweight push-only SW if production PWA SW is not registered (e.g. dev preview)
    const reg = await navigator.serviceWorker.register("/sw-push.js", {
      scope: "/",
    });
    await navigator.serviceWorker.ready;
    return reg;
  } catch {
    return null;
  }
}

export async function getCurrentDevicePushEndpoint(): Promise<string | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.pushManager) return null;
    const sub = await reg.pushManager.getSubscription();
    return sub?.endpoint || null;
  } catch {
    return null;
  }
}

export async function fetchPushStatus(
  idToken: string,
  shopToken: string
): Promise<{ deviceCount: number; currentDeviceSubscribed: boolean }> {
  const currentEndpoint = await getCurrentDevicePushEndpoint();
  try {
    const res = await fetch(
      `/api/push/status?shopToken=${encodeURIComponent(shopToken)}`,
      {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        cache: "no-store",
      }
    );
    if (!res.ok) {
      return {
        deviceCount: 0,
        currentDeviceSubscribed: Boolean(currentEndpoint),
      };
    }
    const json = (await res.json()) as { ok?: boolean; deviceCount?: number };
    return {
      deviceCount: Math.max(0, Number(json.deviceCount) || 0),
      currentDeviceSubscribed: Boolean(currentEndpoint) && (Number(json.deviceCount) || 0) > 0,
    };
  } catch {
    return {
      deviceCount: 0,
      currentDeviceSubscribed: Boolean(currentEndpoint),
    };
  }
}

export async function subscribeCurrentDeviceToWebPush(params: {
  idToken: string;
  shopToken: string;
  deviceLabel?: string;
}): Promise<{ ok: boolean; deviceCount?: number; error?: string }> {
  const caps = getWebPushCapabilities();
  if (caps.requiresIOSHomeScreen) {
    return {
      ok: false,
      error:
        "บน iPhone/iPad กรุณากดแชร์ > เพิ่มไปยังหน้าจอโฮม แล้วเปิดแอพจากไอคอนหน้าจอโฮมก่อนจึงจะเปิดแจ้งเตือนเด้งหน้าจอได้ค่ะ",
    };
  }
  if (!caps.supported) {
    return {
      ok: false,
      error: "เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือนแบบ Push Notification",
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      return { ok: false, error: "ไม่สามารถขอสิทธิ์แจ้งเตือนจากเบราว์เซอร์ได้" };
    }
  }
  if (permission !== "granted") {
    return {
      ok: false,
      error:
        "ยังไม่ได้รับอนุญาตแจ้งเตือน กรุณาเปิดสิทธิ์การแจ้งเตือนของเว็บนี้ในตั้งค่าเบราว์เซอร์",
    };
  }

  try {
    const keyRes = await fetch("/api/push/vapid-public-key", {
      cache: "no-store",
    });
    const keyJson = (await keyRes.json()) as {
      ok?: boolean;
      publicKey?: string;
    };
    if (!keyRes.ok || !keyJson.publicKey) {
      return { ok: false, error: "ไม่สามารถดึงกุญแจแจ้งเตือนจากเซิร์ฟเวอร์ได้" };
    }

    const reg = await getOrRegisterPushServiceWorker();
    if (!reg || !reg.pushManager) {
      return { ok: false, error: "ไม่สามารถเปิดใช้งาน Service Worker บนเครื่องนี้ได้" };
    }

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
      });
    }

    const subJson = sub.toJSON();
    const saveRes = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        shopToken: params.shopToken,
        deviceLabel: params.deviceLabel || detectDeviceLabel(),
        enabledForOrders: true,
        enabledForChat: true,
        subscription: subJson,
      }),
    });

    const saveJson = (await saveRes.json()) as {
      ok?: boolean;
      deviceCount?: number;
      error?: string;
    };
    if (!saveRes.ok || !saveJson.ok) {
      return {
        ok: false,
        error: saveJson.error || "บันทึกการรับแจ้งเตือนไม่สำเร็จ",
      };
    }

    return { ok: true, deviceCount: saveJson.deviceCount ?? 1 };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "ไม่สามารถเชื่อมต่อระบบแจ้งเตือนได้ กรุณาลองใหม่",
    };
  }
}

export async function unsubscribeCurrentDeviceFromWebPush(
  idToken: string
): Promise<{ ok: boolean }> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    const endpoint = sub?.endpoint || "";
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    if (endpoint && idToken) {
      await fetch("/api/push/unsubscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function sendTestWebPush(
  idToken: string,
  shopToken: string
): Promise<{ ok: boolean; sent?: number; error?: string }> {
  try {
    const res = await fetch("/api/push/test", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ shopToken }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      sent?: number;
      error?: string;
    };
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        error: json.error || "ส่งข้อความทดสอบไม่สำเร็จ",
      };
    }
    return { ok: true, sent: json.sent ?? 1 };
  } catch {
    return { ok: false, error: "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์แจ้งเตือนได้" };
  }
}

/**
 * Fire-and-forget trigger called from the customer storefront when a customer
 * places a new order or sends a new live chat message, waking up staff/owner
 * devices via Web Push even when the store app is closed.
 */
export function triggerShopPushEvent(payload: {
  shopToken: string;
  type: "new_order" | "customer_chat";
  customerName: string;
  preview?: string;
  orderId?: string;
  totalThb?: number;
  itemCount?: number;
}): void {
  try {
    void fetch("/api/push/notify-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // non-fatal
  }
}
