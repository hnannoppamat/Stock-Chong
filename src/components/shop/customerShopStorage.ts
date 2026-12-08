import { IncomingShopOrder, IncomingShopOrderItem, ShippingOption } from "../../types";
import { generateOrderShareToken, isValidShareToken } from "../../utils/orderShare";

export interface SavedCustomerOrder {
  orderId: string;
  shareToken: string;
  storeName: string;
  customerName: string;
  customerPhone?: string;
  shippingOption: ShippingOption;
  totalThb: number;
  createdAtLabel: string;
  createdAtMillis: number;
  promptPayId?: string;
  promptPayName?: string;
  items: IncomingShopOrderItem[];
}

export interface SavedCustomerProfile {
  name: string;
  phone: string;
}

const favKey = (shopToken: string) => `denew_shop_favorites_v1_${shopToken}`;
const freqKey = (shopToken: string) => `denew_shop_order_freq_v1_${shopToken}`;
const ordersKey = (shopToken: string) => `denew_shop_my_orders_v1_${shopToken}`;
const chatTokenKey = (shopToken: string) => `denew_shop_chat_token_v1_${shopToken}`;
const profileKey = (shopToken: string) => `denew_shop_customer_profile_v1_${shopToken}`;

export function loadFavoriteProductIds(shopToken: string): string[] {
  try {
    const raw = window.localStorage.getItem(favKey(shopToken));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      .slice(0, 200);
  } catch {
    return [];
  }
}

export function saveFavoriteProductIds(shopToken: string, ids: string[]): void {
  try {
    window.localStorage.setItem(favKey(shopToken), JSON.stringify(ids.slice(0, 200)));
  } catch {
    // ignore storage quota errors
  }
}

export function loadProductOrderCounts(shopToken: string): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(freqKey(shopToken));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        out[k] = Math.round(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function recordOrderedProducts(
  shopToken: string,
  items: IncomingShopOrderItem[]
): Record<string, number> {
  const current = loadProductOrderCounts(shopToken);
  for (const item of items) {
    if (!item.productId) continue;
    current[item.productId] = (current[item.productId] || 0) + Math.max(1, item.quantity || 1);
  }
  try {
    window.localStorage.setItem(freqKey(shopToken), JSON.stringify(current));
  } catch {
    // ignore
  }
  return current;
}

export function loadSavedCustomerOrders(shopToken: string): SavedCustomerOrder[] {
  try {
    const raw = window.localStorage.getItem(ordersKey(shopToken));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (o): o is SavedCustomerOrder =>
          Boolean(o) &&
          typeof o === "object" &&
          typeof (o as SavedCustomerOrder).orderId === "string" &&
          typeof (o as SavedCustomerOrder).shareToken === "string"
      )
      .sort((a, b) => (b.createdAtMillis || 0) - (a.createdAtMillis || 0))
      .slice(0, 50);
  } catch {
    return [];
  }
}

export function saveCustomerPlacedOrder(
  shopToken: string,
  order: IncomingShopOrder,
  meta: { storeName: string; promptPayId?: string; promptPayName?: string }
): SavedCustomerOrder[] {
  const existing = loadSavedCustomerOrders(shopToken);
  const entry: SavedCustomerOrder = {
    orderId: order.orderId,
    shareToken: order.shareToken,
    storeName: meta.storeName,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    shippingOption: order.shippingOption,
    totalThb: order.totalThb,
    createdAtLabel: order.createdAtLabel,
    createdAtMillis: Date.now(),
    promptPayId: meta.promptPayId,
    promptPayName: meta.promptPayName,
    items: order.items,
  };
  const next = [entry, ...existing.filter((o) => o.orderId !== entry.orderId)].slice(
    0,
    50
  );
  try {
    window.localStorage.setItem(ordersKey(shopToken), JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function getOrCreateCustomerChatToken(shopToken: string): string {
  try {
    const existing = window.localStorage.getItem(chatTokenKey(shopToken));
    if (existing && isValidShareToken(existing)) {
      return existing;
    }
    const created = generateOrderShareToken();
    window.localStorage.setItem(chatTokenKey(shopToken), created);
    return created;
  } catch {
    return generateOrderShareToken();
  }
}

export function loadCustomerProfile(shopToken: string): SavedCustomerProfile {
  try {
    const raw = window.localStorage.getItem(profileKey(shopToken));
    if (!raw) return { name: "", phone: "" };
    const parsed = JSON.parse(raw) as Partial<SavedCustomerProfile>;
    return {
      name: typeof parsed.name === "string" ? parsed.name : "",
      phone: typeof parsed.phone === "string" ? parsed.phone : "",
    };
  } catch {
    return { name: "", phone: "" };
  }
}

export function saveCustomerProfile(
  shopToken: string,
  profile: SavedCustomerProfile
): void {
  try {
    window.localStorage.setItem(
      profileKey(shopToken),
      JSON.stringify({
        name: profile.name.trim().slice(0, 120),
        phone: profile.phone.trim().slice(0, 40),
      })
    );
  } catch {
    // ignore
  }
}
