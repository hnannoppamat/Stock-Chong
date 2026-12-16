import {
  IncomingShopOrder,
  ProductItem,
  PublicShopCatalog,
  PublicShopColorOption,
  PublicShopProduct,
  ShippingOption,
} from "../types";
import { isSafePublicImageUrl, isValidShareToken } from "./orderShare";
import {
  getProductCategories,
  sanitizeExtraCategories,
} from "./productCategories";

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

export function buildShopOrderUrl(
  shopToken: string,
  selectedCategories?: string[]
): string {
  const cleanCats = Array.isArray(selectedCategories)
    ? Array.from(
        new Set(
          selectedCategories
            .map((c) => (typeof c === "string" ? c.trim().slice(0, 80) : ""))
            .filter((c) => c.length > 0)
        )
      ).slice(0, 20)
    : [];

  const params = new URLSearchParams();
  params.set("shop", shopToken);
  if (cleanCats.length > 0) {
    params.set("cats", cleanCats.join(","));
  }

  if (typeof window === "undefined") {
    return `/?${params.toString()}`;
  }
  const origin = window.location.origin.replace(/\/$/, "");
  return `${origin}/?${params.toString()}`;
}

export function getShopCategoriesFromLocation(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const params = new URLSearchParams(window.location.search);
    let raw = params.get("cats")?.trim() || "";
    if (!raw && window.location.hash) {
      const hashStr = window.location.hash.replace(/^#/, "");
      const hashParams = new URLSearchParams(
        hashStr.startsWith("?") ? hashStr.slice(1) : hashStr
      );
      raw = hashParams.get("cats")?.trim() || "";
    }
    if (!raw) return [];
    return Array.from(
      new Set(
        raw
          .split(",")
          .map((c) => c.trim().slice(0, 80))
          .filter((c) => c.length > 0)
      )
    ).slice(0, 20);
  } catch {
    return [];
  }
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

export const SHOP_SHARE_TITLE = "สั่งซื้อสินค้า ร้านจง หาดใหญ่ Dénewbagstore";
export const SHOP_SHARE_COVER_URL = "/og-shop-cover.jpg?v=3";

export function buildShopShareMessage(
  _storeName: string,
  shopUrl: string,
  selectedCategories?: string[]
): string {
  const cleanCats = Array.isArray(selectedCategories)
    ? selectedCategories.map((c) => c.trim()).filter(Boolean)
    : [];
  const headerLine =
    cleanCats.length > 0
      ? `${SHOP_SHARE_TITLE} (${cleanCats.join(" · ")})`
      : SHOP_SHARE_TITLE;
  return [
    headerLine,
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
  if (trimmed.startsWith("https://") || trimmed.startsWith("/api/photos/")) {
    return trimmed.slice(0, 2000);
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
    new Set([
      ...params.categories
        .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        .map((c) => c.trim().slice(0, 80)),
      ...params.products
        .flatMap((p) => getProductCategories(p))
        .map((c) => c.trim().slice(0, 80))
        .filter((c) => c.length > 0),
    ])
  ).slice(0, 100);

  const safeProducts: PublicShopProduct[] = params.products
    .slice(0, 2000)
    .map((p) => {
      const rawImg = p.thumbUrl || p.mediumUrl || p.imageUrl || p.image;
      const imageUrl = keepCompactPublicImage(rawImg);

      const safeColors: PublicShopColorOption[] | undefined = Array.isArray(
        p.colors
      )
        ? p.colors
            .slice(0, 20)
            .filter((c) => c && typeof c.name === "string" && c.name.trim())
            .map((c) => {
              const colorImg = keepCompactPublicImage(c.imageUrl);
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
      const cleanExtras = sanitizeExtraCategories(
        cleanProduct.category,
        p.extraCategories
      );
      if (cleanExtras.length > 0) {
        cleanProduct.extraCategories = cleanExtras;
      }
      if (imageUrl) cleanProduct.imageUrl = imageUrl;
      if (safeColors && safeColors.length > 0) cleanProduct.colors = safeColors;
      if (typeof p.size === "string" && p.size.trim()) {
        cleanProduct.size = p.size.trim().slice(0, 100);
      }
      if (typeof p.material === "string" && p.material.trim()) {
        cleanProduct.material = p.material.trim().slice(0, 100);
      }
      if (typeof p.usageStyle === "string" && p.usageStyle.trim()) {
        cleanProduct.usageStyle = p.usageStyle.trim().slice(0, 100);
      }
      if (typeof p.targetGender === "string" && p.targetGender.trim()) {
        cleanProduct.targetGender = p.targetGender.trim().slice(0, 60);
      }
      if (typeof p.searchTags === "string" && p.searchTags.trim()) {
        cleanProduct.searchTags = p.searchTags.trim().slice(0, 300);
      }
      return cleanProduct;
    })
    .filter((p) => p.id.length > 0);

  const payload: PublicShopCatalog = {
    shopToken: params.shopToken,
    ownerUid: params.ownerUid,
    storeName:
      (params.storeName || "ร้านจง Dénew Bag Store").trim().slice(0, 80) ||
      "ร้านจง Dénew Bag Store",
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
        body: JSON.stringify(payload),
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
