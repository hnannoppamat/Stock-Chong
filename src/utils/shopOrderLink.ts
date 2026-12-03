import {
  IncomingShopOrder,
  LineOaStatusInfo,
  Order,
  ProductItem,
  PublicShopCatalog,
  PublicShopColorOption,
  PublicShopProduct,
  ShippingOption,
} from "../types";
import { isSafePublicImageUrl, isValidShareToken } from "./orderShare";

export function generateShopToken(): string {
  const bytes = new Uint8Array(24);
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.getRandomValues === "function"
  ) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let token = "shop_";
  for (let i = 0; i < bytes.length; i++) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}

export function buildShopOrderUrl(shopToken: string): string {
  if (typeof window === "undefined") {
    return `/?shop=${encodeURIComponent(shopToken)}`;
  }
  const origin = window.location.origin.replace(/\/$/, "");
  return `${origin}/?shop=${encodeURIComponent(shopToken)}`;
}

export function getShopTokenFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    let raw = params.get("shop")?.trim() || "";
    if (!raw && window.location.hash) {
      const hashStr = window.location.hash.replace(/^#/, "");
      const hashParams = new URLSearchParams(
        hashStr.startsWith("?") ? hashStr.slice(1) : hashStr
      );
      raw = hashParams.get("shop")?.trim() || "";
    }
    raw = raw.replace(/[^a-zA-Z0-9_-]+$/g, "");
    return isValidShareToken(raw) ? raw : null;
  } catch {
    return null;
  }
}

export const SHOP_SHARE_TITLE = "สั่งซื้อสินค้าร้านจง";

export function buildShopShareMessage(
  _storeName: string,
  shopUrl: string
): string {
  return [
    SHOP_SHARE_TITLE,
    `กดลิงก์ด้านล่างเพื่อเลือกสินค้า เช็กสีพร้อมส่ง และกดสั่งออเดอร์ได้ทันทีครับ/ค่ะ`,
    shopUrl,
  ].join("\n");
}

function formatNowLabel(): string {
  try {
    return new Date().toLocaleString("th-TH", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "อัปเดตล่าสุด";
  }
}

function keepCompactPublicImage(url: unknown): string | undefined {
  if (!isSafePublicImageUrl(url)) return undefined;
  const trimmed = url.trim();
  // Keep hosted URLs and compact inline thumbnails only so Firestore doc stays well under 1MB
  if (trimmed.startsWith("https://") || trimmed.startsWith("/api/photos/")) {
    return trimmed.slice(0, 2000);
  }
  if (trimmed.startsWith("data:image/") && trimmed.length <= 14_000) {
    return trimmed;
  }
  return undefined;
}

export function buildPublicShopPayload(params: {
  shopToken: string;
  ownerUid: string;
  storeName: string;
  enabled: boolean;
  promptPayId?: string;
  promptPayName?: string;
  shopWelcomeNote?: string;
  categories: string[];
  products: ProductItem[];
}): PublicShopCatalog {
  const safeCategories = Array.from(
    new Set(
      params.categories
        .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        .map((c) => c.trim().slice(0, 80))
    )
  ).slice(0, 40);

  let inlineImageBudget = 320_000;
  const safeProducts: PublicShopProduct[] = params.products
    .slice(0, 120)
    .map((p) => {
      let imageUrl = keepCompactPublicImage(p.imageUrl);
      if (imageUrl && imageUrl.startsWith("data:image/")) {
        if (inlineImageBudget - imageUrl.length >= 0) {
          inlineImageBudget -= imageUrl.length;
        } else {
          imageUrl = undefined;
        }
      }

      const safeColors: PublicShopColorOption[] | undefined = Array.isArray(
        p.colors
      )
        ? p.colors
            .slice(0, 20)
            .filter((c) => c && typeof c.name === "string" && c.name.trim())
            .map((c) => {
              let colorImg = keepCompactPublicImage(c.imageUrl);
              if (colorImg && colorImg.startsWith("data:image/")) {
                if (inlineImageBudget - colorImg.length >= 0) {
                  inlineImageBudget -= colorImg.length;
                } else {
                  colorImg = undefined;
                }
              }
              const clean: PublicShopColorOption = {
                name: c.name.trim().slice(0, 40),
                hex:
                  typeof c.hex === "string" && c.hex.trim()
                    ? c.hex.trim().slice(0, 16)
                    : "#94a3b8",
              };
              if (typeof c.stock === "number" && Number.isFinite(c.stock)) {
                clean.stock = Math.max(0, Math.min(1_000_000, Math.round(c.stock)));
              }
              if (colorImg) clean.imageUrl = colorImg;
              return clean;
            })
        : undefined;

      const cleanProduct: PublicShopProduct = {
        id: String(p.id || "").trim().slice(0, 128),
        name: (p.name || "สินค้า").trim().slice(0, 160) || "สินค้า",
        sku: (p.sku || "SKU").trim().slice(0, 64) || "SKU",
        category: (p.category || "ทั่วไป").trim().slice(0, 80) || "ทั่วไป",
        stock: Math.max(0, Math.min(1_000_000, Math.round(Number(p.stock) || 0))),
        sellPriceThb: Math.max(
          0,
          Math.min(10_000_000, Number((Number(p.sellPriceThb) || 0).toFixed(2)))
        ),
      };
      if (imageUrl) cleanProduct.imageUrl = imageUrl;
      if (safeColors && safeColors.length > 0) cleanProduct.colors = safeColors;
      return cleanProduct;
    })
    .filter((p) => p.id.length > 0);

  const payload: PublicShopCatalog = {
    shopToken: params.shopToken,
    ownerUid: params.ownerUid,
    storeName:
      (params.storeName || "DénewStock").trim().slice(0, 80) || "DénewStock",
    enabled: Boolean(params.enabled),
    categories: safeCategories,
    products: safeProducts,
    updatedAtLabel: formatNowLabel().slice(0, 60),
  };

  if (params.promptPayId && params.promptPayId.trim()) {
    payload.promptPayId = params.promptPayId.trim().slice(0, 20);
  }
  if (params.promptPayName && params.promptPayName.trim()) {
    payload.promptPayName = params.promptPayName.trim().slice(0, 80);
  }
  if (params.shopWelcomeNote && params.shopWelcomeNote.trim()) {
    payload.shopWelcomeNote = params.shopWelcomeNote.trim().slice(0, 240);
  }
  return payload;
}

export async function syncPublicShopToServer(
  payload: PublicShopCatalog,
  lineOaConfig: {
    targetId?: string;
    notifyEnabled: boolean;
  },
  idToken?: string | null
): Promise<boolean> {
  if (!isValidShareToken(payload.shopToken)) return false;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Requested-With": "DenewStock",
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  try {
    const res = await fetch(
      `/api/public-shop/${encodeURIComponent(payload.shopToken)}`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({
          ...payload,
          lineOaTargetId: lineOaConfig.targetId?.trim() || "",
          lineOaNotifyEnabled: Boolean(lineOaConfig.notifyEnabled),
        }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchPublicShopFromServer(
  shopToken: string
): Promise<PublicShopCatalog | null> {
  if (!isValidShareToken(shopToken)) return null;
  try {
    const res = await fetch(
      `/api/public-shop/${encodeURIComponent(shopToken)}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      shop?: PublicShopCatalog;
    };
    if (!data.ok || !data.shop) return null;
    return data.shop;
  } catch {
    return null;
  }
}

export interface SubmitCustomerOrderInput {
  customerName: string;
  customerPhone: string;
  customerLineId?: string;
  shippingOption: ShippingOption;
  shippingAddress?: string;
  note?: string;
  items: {
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    unitPriceThb: number;
    imageUrl?: string;
    colorName?: string;
    colorHex?: string;
  }[];
}

export interface SubmitCustomerOrderResult {
  ok: boolean;
  error?: string;
  order?: IncomingShopOrder;
  lineNotified?: boolean;
  promptPayId?: string;
  promptPayName?: string;
  storeName?: string;
}

export async function submitCustomerOrderToServer(
  shopToken: string,
  input: SubmitCustomerOrderInput
): Promise<SubmitCustomerOrderResult> {
  if (!isValidShareToken(shopToken)) {
    return { ok: false, error: "ลิงก์ร้านค้าไม่ถูกต้อง" };
  }
  try {
    const res = await fetch(
      `/api/public-shop/${encodeURIComponent(shopToken)}/orders`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "DenewStock",
        },
        body: JSON.stringify(input),
      }
    );
    const data = (await res.json()) as SubmitCustomerOrderResult;
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.error || "ไม่สามารถส่งออเดอร์ได้ กรุณาลองใหม่อีกครั้ง",
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ร้านค้าได้ชั่วคราว",
    };
  }
}

export async function fetchPendingShopOrdersFromServer(
  shopToken: string,
  idToken?: string | null
): Promise<IncomingShopOrder[]> {
  if (!isValidShareToken(shopToken) || !idToken) return [];
  try {
    const res = await fetch(
      `/api/public-shop/${encodeURIComponent(shopToken)}/orders`,
      {
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      ok?: boolean;
      orders?: IncomingShopOrder[];
    };
    return data.ok && Array.isArray(data.orders) ? data.orders : [];
  } catch {
    return [];
  }
}

export async function markServerShopOrderImported(
  shopToken: string,
  orderId: string,
  idToken?: string | null
): Promise<void> {
  if (!isValidShareToken(shopToken) || !idToken) return;
  try {
    await fetch(
      `/api/public-shop/${encodeURIComponent(shopToken)}/orders/${encodeURIComponent(orderId)}/imported`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
          "X-Requested-With": "DenewStock",
        },
      }
    );
  } catch {
    // non-fatal
  }
}

export async function fetchLineOaStatus(
  idToken?: string | null
): Promise<LineOaStatusInfo | null> {
  if (!idToken) return null;
  try {
    const res = await fetch("/api/line-oa/status", {
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean } & LineOaStatusInfo;
    if (!data.ok) return null;
    return {
      tokenConfigured: Boolean(data.tokenConfigured),
      secretConfigured: Boolean(data.secretConfigured),
      envTargetId: typeof data.envTargetId === "string" ? data.envTargetId : "",
      webhookUrl: typeof data.webhookUrl === "string" ? data.webhookUrl : "",
      recentDestinations: Array.isArray(data.recentDestinations)
        ? data.recentDestinations
        : [],
    };
  } catch {
    return null;
  }
}

export async function sendLineOaTestMessage(
  targetId: string,
  storeName: string,
  idToken?: string | null
): Promise<{ ok: boolean; message: string }> {
  if (!idToken) {
    return { ok: false, message: "กรุณาเข้าสู่ระบบร้านค้าก่อนทดสอบส่งแจ้งเตือน" };
  }
  try {
    const res = await fetch("/api/line-oa/test", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
        "X-Requested-With": "DenewStock",
      },
      body: JSON.stringify({
        targetId: targetId.trim(),
        storeName: storeName.trim() || "DénewStock",
      }),
    });
    const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
    return {
      ok: Boolean(res.ok && data.ok),
      message:
        data.message ||
        data.error ||
        (res.ok ? "ส่งข้อความทดสอบไปยัง LINE OA แล้ว" : "ส่งข้อความทดสอบไม่สำเร็จ"),
    };
  } catch {
    return { ok: false, message: "เชื่อมต่อเซิร์ฟเวอร์แจ้งเตือน LINE OA ไม่สำเร็จ" };
  }
}

export async function notifyLineOaNewOrder(params: {
  order: Order;
  storeName: string;
  targetId?: string;
  sourceLabel?: string;
  customerPhone?: string;
  shippingAddress?: string;
  note?: string;
  idToken?: string | null;
}): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  if (!params.idToken) return { ok: false, skipped: true };
  try {
    const res = await fetch("/api/line-oa/notify-order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.idToken}`,
        "X-Requested-With": "DenewStock",
      },
      body: JSON.stringify({
        targetId: params.targetId?.trim() || "",
        storeName: params.storeName.trim() || "DénewStock",
        sourceLabel: params.sourceLabel || "สร้างออเดอร์ในร้าน",
        orderId: params.order.id,
        shareToken: params.order.shareToken || "",
        customerName: params.order.customerName,
        customerPhone: params.customerPhone || "",
        shippingOption: params.order.shippingOption || (params.order.orderType === "walk_in" ? "store_pickup" : "carrier"),
        shippingAddress: params.shippingAddress || "",
        note: params.note || params.order.deliveryNote || "",
        totalThb: params.order.totalThb,
        items: params.order.items.map((item) => ({
          name: item.name,
          sku: item.sku,
          colorName: item.colorName,
          quantity: item.quantity,
          unitPriceThb: item.unitPriceThb,
        })),
      }),
    });
    const data = (await res.json()) as { ok?: boolean; skipped?: boolean; error?: string };
    return {
      ok: Boolean(res.ok && data.ok),
      skipped: data.skipped,
      error: data.error,
    };
  } catch {
    return { ok: false };
  }
}
