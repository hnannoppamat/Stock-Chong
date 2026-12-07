import firebaseConfig from "../../firebase-applet-config.json";
import {
  CourierName,
  DeliveryConfirmationMethod,
  IncomingShopOrder,
  IncomingShopOrderItem,
  OrderFulfillmentType,
  OrderStatus,
  PublicOrderShare,
  PublicOrderShareItem,
  PublicShopCatalog,
  PublicShopColorOption,
  PublicShopProduct,
  ShippingOption,
} from "../types";
import { isSafePublicImageUrl, isValidShareToken } from "./orderShare";

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || "(default)";
const API_KEY = firebaseConfig.apiKey;
const DOCS_BASE = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
  PROJECT_ID
)}/databases/${encodeURIComponent(DATABASE_ID)}/documents`;

const VALID_ORDER_STATUSES: OrderStatus[] = [
  "pending",
  "packing",
  "ready_to_ship",
  "shipping",
  "shipped",
];

type FsValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

function decodeFsValue(val: FsValue | undefined): unknown {
  if (!val || typeof val !== "object") return undefined;
  if ("stringValue" in val) return val.stringValue;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("timestampValue" in val) return val.timestampValue;
  if ("nullValue" in val) return null;
  if ("arrayValue" in val) {
    const arr = val.arrayValue?.values;
    return Array.isArray(arr) ? arr.map((v) => decodeFsValue(v)) : [];
  }
  if ("mapValue" in val) {
    return decodeFsFields(val.mapValue?.fields);
  }
  return undefined;
}

function decodeFsFields(
  fields: Record<string, FsValue> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields || typeof fields !== "object") return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

function encodeFsValue(value: unknown): FsValue | undefined {
  if (value === undefined) return undefined;
  if (value === null) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { integerValue: "0" };
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (Array.isArray(value)) {
    const values: FsValue[] = [];
    for (const item of value) {
      const encoded = encodeFsValue(item);
      if (encoded !== undefined) values.push(encoded);
    }
    return { arrayValue: { values } };
  }
  if (typeof value === "object") {
    const fields = encodeFsFields(value as Record<string, unknown>);
    return { mapValue: { fields } };
  }
  return undefined;
}

function encodeFsFields(
  obj: Record<string, unknown>
): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    const encoded = encodeFsValue(v);
    if (encoded !== undefined) {
      fields[k] = encoded;
    }
  }
  return fields;
}

function sanitizeDocId(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);
}

function clampString(val: unknown, maxLen: number, fallback = ""): string {
  const s = typeof val === "string" ? val.trim() : "";
  if (!s) return fallback;
  return s.slice(0, maxLen);
}

function clampNumber(val: unknown, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 8000
): Promise<Response> {
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer =
    controller && typeof window !== "undefined"
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;
  try {
    return await fetch(url, {
      ...init,
      signal: controller?.signal,
    });
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

export async function fetchPublicShopViaRest(
  shopToken: string
): Promise<PublicShopCatalog | null> {
  if (!isValidShareToken(shopToken) || !PROJECT_ID || !API_KEY) return null;
  try {
    const url = `${DOCS_BASE}/publicShops/${encodeURIComponent(
      shopToken
    )}?key=${encodeURIComponent(API_KEY)}`;
    const res = await fetchWithTimeout(url, { method: "GET", cache: "no-store" }, 8000);
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json || !json.fields) return null;

    const data = decodeFsFields(json.fields);
    const rawProducts = Array.isArray(data.products) ? data.products : [];
    const mappedProducts: PublicShopProduct[] = rawProducts
      .slice(0, 2000)
      .map((raw) => {
        const p = (raw && typeof raw === "object" ? raw : {}) as Record<
          string,
          unknown
        >;
        return {
          id: String(p.id || ""),
          name: String(p.name || "สินค้า"),
          sku: String(p.sku || "SKU"),
          category: String(p.category || "ทั่วไป"),
          stock: Math.max(0, Number(p.stock || 0)),
          sellPriceThb: Math.max(0, Number(p.sellPriceThb || 0)),
          imageUrl: isSafePublicImageUrl(p.imageUrl)
            ? String(p.imageUrl)
            : undefined,
          colors: Array.isArray(p.colors)
            ? (p.colors as PublicShopColorOption[])
            : undefined,
          size:
            typeof p.size === "string" && p.size.trim()
              ? p.size.trim().slice(0, 100)
              : undefined,
          material:
            typeof p.material === "string" && p.material.trim()
              ? p.material.trim().slice(0, 100)
              : undefined,
          usageStyle:
            typeof p.usageStyle === "string" && p.usageStyle.trim()
              ? p.usageStyle.trim().slice(0, 100)
              : undefined,
          targetGender:
            typeof p.targetGender === "string" && p.targetGender.trim()
              ? p.targetGender.trim().slice(0, 60)
              : undefined,
          searchTags:
            typeof p.searchTags === "string" && p.searchTags.trim()
              ? p.searchTags.trim().slice(0, 300)
              : undefined,
        };
      })
      .filter((p) => p.id.length > 0);

    return {
      shopToken,
      ownerUid: String(data.ownerUid || ""),
      storeName: String(data.storeName || "ร้านจง Dénew Bag Store"),
      enabled: data.enabled !== false,
      promptPayId:
        typeof data.promptPayId === "string" && data.promptPayId.trim()
          ? data.promptPayId
          : undefined,
      promptPayName:
        typeof data.promptPayName === "string" && data.promptPayName.trim()
          ? data.promptPayName
          : undefined,
      shopWelcomeNote:
        typeof data.shopWelcomeNote === "string" && data.shopWelcomeNote.trim()
          ? data.shopWelcomeNote
          : undefined,
      categories: Array.isArray(data.categories)
        ? data.categories
            .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
            .slice(0, 100)
        : [],
      products: mappedProducts,
      updatedAtLabel: String(data.updatedAtLabel || "อัปเดตล่าสุด"),
    };
  } catch {
    return null;
  }
}

export async function createIncomingShopOrderViaRest(
  shopToken: string,
  order: IncomingShopOrder
): Promise<boolean> {
  if (
    !PROJECT_ID ||
    !API_KEY ||
    !isValidShareToken(shopToken) ||
    !isValidShareToken(order.shareToken) ||
    !order.ownerUid
  ) {
    return false;
  }

  const cleanOrderId = sanitizeDocId(order.orderId);
  if (!cleanOrderId) return false;

  const safeItems: IncomingShopOrderItem[] = (order.items || [])
    .slice(0, 50)
    .map((item) => {
      const clean: IncomingShopOrderItem = {
        productId: sanitizeDocId(item.productId),
        name: clampString(item.name, 160, "สินค้า"),
        sku: clampString(item.sku, 64, "SKU"),
        quantity: Math.max(1, Math.round(clampNumber(item.quantity, 1, 100000))),
        unitPriceThb: Number(
          clampNumber(item.unitPriceThb, 0, 10000000).toFixed(2)
        ),
      };
      if (isSafePublicImageUrl(item.imageUrl)) {
        clean.imageUrl = item.imageUrl.trim();
      }
      if (typeof item.colorName === "string" && item.colorName.trim()) {
        clean.colorName = item.colorName.trim().slice(0, 40);
      }
      if (typeof item.colorHex === "string" && item.colorHex.trim()) {
        clean.colorHex = item.colorHex.trim().slice(0, 16);
      }
      return clean;
    });
  if (safeItems.length === 0) return false;

  const shippingOption: ShippingOption =
    order.shippingOption === "store_delivery" ||
    order.shippingOption === "store_pickup"
      ? order.shippingOption
      : "carrier";

  const docFieldsObj: Record<string, unknown> = {
    orderId: cleanOrderId,
    shopToken,
    ownerUid: sanitizeDocId(order.ownerUid),
    shareToken: order.shareToken,
    customerName: clampString(order.customerName, 120),
    customerPhone: clampString(order.customerPhone, 40),
    shippingOption,
    totalThb: Number(clampNumber(order.totalThb, 0, 10000000).toFixed(2)),
    status: "new",
    createdAtLabel: clampString(order.createdAtLabel || "วันนี้", 60),
    items: safeItems,
  };

  if (typeof order.customerLineId === "string" && order.customerLineId.trim()) {
    docFieldsObj.customerLineId = order.customerLineId.trim().slice(0, 80);
  }
  if (typeof order.shippingAddress === "string" && order.shippingAddress.trim()) {
    docFieldsObj.shippingAddress = order.shippingAddress.trim().slice(0, 400);
  }
  if (typeof order.note === "string" && order.note.trim()) {
    docFieldsObj.note = order.note.trim().slice(0, 500);
  }

  const docName = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/publicShops/${shopToken}/incomingOrders/${cleanOrderId}`;
  const commitUrl = `${DOCS_BASE}:commit?key=${encodeURIComponent(API_KEY)}`;

  try {
    const res = await fetchWithTimeout(
      commitUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docName,
                fields: encodeFsFields(docFieldsObj),
              },
              currentDocument: { exists: false },
              updateTransforms: [
                { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
                { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" },
              ],
            },
          ],
        }),
      },
      10000
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchPublicOrderShareViaRest(
  shareToken: string
): Promise<PublicOrderShare | null> {
  if (!isValidShareToken(shareToken) || !PROJECT_ID || !API_KEY) return null;
  try {
    const url = `${DOCS_BASE}/publicOrderShares/${encodeURIComponent(
      shareToken
    )}?key=${encodeURIComponent(API_KEY)}`;
    const res = await fetchWithTimeout(url, { method: "GET", cache: "no-store" }, 8000);
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FsValue> };
    if (!json || !json.fields) return null;

    const data = decodeFsFields(json.fields);
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const mappedItems: PublicOrderShareItem[] = rawItems
      .slice(0, 50)
      .map((raw) => {
        const item = (raw && typeof raw === "object" ? raw : {}) as Record<
          string,
          unknown
        >;
        return {
          name: String(item.name || "สินค้า"),
          sku: String(item.sku || "SKU"),
          quantity: Math.max(1, Number(item.quantity || 1)),
          unitPriceThb: Math.max(0, Number(item.unitPriceThb || 0)),
          imageUrl: isSafePublicImageUrl(item.imageUrl)
            ? String(item.imageUrl)
            : undefined,
          picked: Boolean(item.picked),
          pickedQuantity:
            typeof item.pickedQuantity === "number" &&
            Number.isFinite(item.pickedQuantity)
              ? Math.max(0, Math.round(item.pickedQuantity))
              : undefined,
          outOfStock: item.outOfStock === true ? true : undefined,
          colorName:
            typeof item.colorName === "string" && item.colorName.trim()
              ? item.colorName
              : undefined,
          colorHex:
            typeof item.colorHex === "string" && item.colorHex.trim()
              ? item.colorHex
              : undefined,
        };
      });

    const rawStatus = String(data.status || "pending") as OrderStatus;
    const safeStatus: OrderStatus = VALID_ORDER_STATUSES.includes(rawStatus)
      ? rawStatus
      : "pending";

    return {
      shareToken,
      ownerUid: String(data.ownerUid || ""),
      orderId: String(data.orderId || ""),
      storeName: String(data.storeName || "ร้านจง Dénew Bag Store"),
      customerName: String(data.customerName || "ลูกค้า"),
      orderType:
        data.orderType === "walk_in" || data.orderType === "delivery"
          ? (data.orderType as OrderFulfillmentType)
          : undefined,
      status: safeStatus,
      totalThb: Math.max(0, Number(data.totalThb || 0)),
      createdAtLabel: String(data.createdAtLabel || ""),
      updatedAtLabel: String(data.updatedAtLabel || "อัปเดตล่าสุด"),
      shippingOption:
        data.shippingOption === "store_delivery" ||
        data.shippingOption === "carrier" ||
        data.shippingOption === "store_pickup"
          ? (data.shippingOption as ShippingOption)
          : undefined,
      carrierName:
        typeof data.carrierName === "string" ? data.carrierName : undefined,
      courier: data.courier as CourierName | undefined,
      trackingCode:
        typeof data.trackingCode === "string" ? data.trackingCode : undefined,
      deliveryMethod: data.deliveryMethod as
        | DeliveryConfirmationMethod
        | undefined,
      deliveryConfirmedAt:
        typeof data.deliveryConfirmedAt === "string"
          ? data.deliveryConfirmedAt
          : undefined,
      items: mappedItems,
    };
  } catch {
    return null;
  }
}
