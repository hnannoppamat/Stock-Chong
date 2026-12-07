import {
  CourierName,
  Order,
  OrderStatus,
  PublicOrderShare,
  PublicOrderShareItem,
  ShippingOption,
} from "../types";

export const SHARE_TOKEN_REGEX = /^[a-zA-Z0-9_-]{24,64}$/;

export function isValidShareToken(token: string | null | undefined): token is string {
  return typeof token === "string" && SHARE_TOKEN_REGEX.test(token);
}

export function generateOrderShareToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let token = "ord_";
  for (let i = 0; i < bytes.length; i++) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}

export function buildOrderShareUrl(shareToken: string): string {
  if (typeof window === "undefined") {
    return `/?track=${encodeURIComponent(shareToken)}`;
  }
  const origin = window.location.origin.replace(/\/$/, "");
  return `${origin}/?track=${encodeURIComponent(shareToken)}`;
}

export function getTrackTokenFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("track")?.trim() || "";
    return isValidShareToken(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function isSafePublicImageUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 4000 || trimmed.startsWith("data:")) return false;
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("/api/photos/")
  );
}

export const PUBLIC_STATUS_META: Record<
  OrderStatus,
  {
    stepIndex: number;
    label: string;
    shortLabel: string;
    description: string;
    icon: string;
  }
> = {
  pending: {
    stepIndex: 0,
    label: "รอยืนยันออเดอร์",
    shortLabel: "รอยืนยัน",
    description: "ทางร้านได้รับรายการสั่งซื้อแล้ว กำลังรอพนักงานยืนยันออเดอร์",
    icon: "receipt_long",
  },
  packing: {
    stepIndex: 1,
    label: "กำลังจัดเตรียมและแพ็คสินค้า",
    shortLabel: "กำลังแพ็ค",
    description: "พนักงานกำลังหยิบสินค้า ตรวจเช็กสี และแพ็คตามรายการสั่งซื้อ",
    icon: "inventory_2",
  },
  ready_to_ship: {
    stepIndex: 2,
    label: "แพ็คเสร็จแล้ว (รอจัดส่ง)",
    shortLabel: "รอจัดส่ง",
    description: "แพ็คสินค้าเรียบร้อยแล้ว รอเริ่มนำส่งสินค้า",
    icon: "outbox",
  },
  shipping: {
    stepIndex: 3,
    label: "กำลังจัดส่งสินค้า",
    shortLabel: "กำลังจัดส่ง",
    description: "พนักงานอยู่ระหว่างดำเนินการจัดส่งสินค้าให้ลูกค้า",
    icon: "local_shipping",
  },
  shipped: {
    stepIndex: 4,
    label: "จัดส่งสินค้าเรียบร้อยแล้ว",
    shortLabel: "จัดส่งแล้ว",
    description: "ทางร้านดำเนินการจัดส่งและถ่ายรูปยืนยันเรียบร้อยแล้ว",
    icon: "task_alt",
  },
};

export function getPublicShippingLabel(
  option?: ShippingOption,
  carrierName?: string,
  courier?: CourierName
): string {
  if (option === "store_delivery") return "ส่งถึงหน้าร้านลูกค้า";
  if (option === "store_pickup") return "ลูกค้ามารับสินค้าที่หน้าร้าน";
  if (option === "carrier") {
    const name = carrierName || courier;
    return name ? `จัดส่งผ่าน ${name}` : "จัดส่งผ่านบริษัทขนส่ง";
  }
  if (carrierName) return `จัดส่งผ่าน ${carrierName}`;
  if (courier) return `จัดส่งผ่าน ${courier}`;
  return "";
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

export function buildPublicOrderSharePayload(
  order: Order,
  storeName: string,
  shareToken: string,
  ownerUid: string
): PublicOrderShare {
  const safeItems: PublicOrderShareItem[] = order.items
    .slice(0, 50)
    .map((item) => {
      const cleanItem: PublicOrderShareItem = {
        name: String(item.name || "สินค้า").trim().slice(0, 160),
        sku: String(item.sku || "SKU").trim().slice(0, 64),
        quantity: Math.max(1, Math.min(100_000, Math.round(Number(item.quantity) || 1))),
        unitPriceThb: Math.max(0, Math.min(10_000_000, Number(item.unitPriceThb) || 0)),
        picked: Boolean(item.picked),
      };
      if (typeof item.pickedQuantity === "number" && Number.isFinite(item.pickedQuantity)) {
        cleanItem.pickedQuantity = Math.max(
          0,
          Math.min(cleanItem.quantity, Math.round(item.pickedQuantity))
        );
      }
      if (item.outOfStock === true) {
        cleanItem.outOfStock = true;
        cleanItem.picked = false;
        cleanItem.pickedQuantity = 0;
      }
      if (isSafePublicImageUrl(item.imageUrl)) {
        cleanItem.imageUrl = item.imageUrl;
      }
      if (item.colorName && item.colorName.trim()) {
        cleanItem.colorName = item.colorName.trim().slice(0, 40);
      }
      if (item.colorHex && item.colorHex.trim()) {
        cleanItem.colorHex = item.colorHex.trim().slice(0, 16);
      }
      return cleanItem;
    });

  const payload: PublicOrderShare = {
    shareToken,
    ownerUid,
    orderId: order.id.trim().slice(0, 128),
    storeName:
      (storeName || "ร้านจง Dénew Bag Store").trim().slice(0, 80) ||
      "ร้านจง Dénew Bag Store",
    customerName: (order.customerName || "ลูกค้า").trim().slice(0, 120) || "ลูกค้า",
    status: order.status,
    totalThb: Math.max(0, Math.min(10_000_000, Number(order.totalThb) || 0)),
    createdAtLabel: (order.createdAt || "วันนี้").trim().slice(0, 60) || "วันนี้",
    updatedAtLabel: formatNowLabel().slice(0, 60),
    items: safeItems,
  };

  if (order.orderType === "walk_in" || order.orderType === "delivery") {
    payload.orderType = order.orderType;
  }
  if (
    order.shippingOption === "store_delivery" ||
    order.shippingOption === "carrier" ||
    order.shippingOption === "store_pickup"
  ) {
    payload.shippingOption = order.shippingOption;
  }
  if (order.carrierName && order.carrierName.trim()) {
    payload.carrierName = order.carrierName.trim().slice(0, 80);
  }
  if (order.courier) {
    payload.courier = order.courier;
  }
  if (order.trackingCode && order.trackingCode.trim()) {
    payload.trackingCode = order.trackingCode.trim().slice(0, 64);
  }
  if (order.deliveryMethod === "photo_proof" || order.deliveryMethod === "cash") {
    payload.deliveryMethod = order.deliveryMethod;
  }
  if (order.deliveryConfirmedAt && order.deliveryConfirmedAt.trim()) {
    payload.deliveryConfirmedAt = order.deliveryConfirmedAt.trim().slice(0, 60);
  }

  return payload;
}

export function formatOrderOwnerLabel(customerName?: string | null): string {
  const clean = (customerName || "").trim();
  if (!clean) return "ลูกค้า";
  if (/^(คุณ|พี่|น้อง|ร้าน|บจก\.|หจก\.|บริษัท)/u.test(clean)) {
    return clean;
  }
  return `คุณ${clean}`;
}

export function buildOrderShareTitle(
  customerName: string,
  orderId: string
): string {
  return `ออเดอร์ของ${formatOrderOwnerLabel(customerName)} (#${orderId})`;
}

export function buildQuickShareText(
  order: Order,
  shareUrl: string,
  customerNameOverride?: string
): string {
  const ownerLabel = formatOrderOwnerLabel(
    customerNameOverride ?? order.customerName
  );
  const statusInfo = PUBLIC_STATUS_META[order.status];
  const stepNum = statusInfo.stepIndex + 1;
  return [
    `ออเดอร์ของ${ownerLabel} (#${order.id}) · ขั้นตอน ${stepNum}/5 ${statusInfo.shortLabel} · ฿${order.totalThb.toLocaleString()}`,
    shareUrl,
  ].join("\n");
}

export function buildOrderSummaryText(
  order: Order,
  storeName: string,
  shareUrl: string,
  customerNameOverride?: string
): string {
  const cleanStore =
    (storeName || "ร้านจง Dénew Bag Store").trim() || "ร้านจง Dénew Bag Store";
  const effectiveCustomerName =
    (customerNameOverride ?? order.customerName).trim() || "ลูกค้า";
  const ownerLabel = formatOrderOwnerLabel(effectiveCustomerName);
  const statusInfo = PUBLIC_STATUS_META[order.status];
  const stepNum = statusInfo.stepIndex + 1;
  const shippingLine = getPublicShippingLabel(
    order.shippingOption,
    order.carrierName,
    order.courier
  );

  const getItemPickedQty = (item: Order["items"][number]) => {
    if (item.outOfStock) return 0;
    if (typeof item.pickedQuantity === "number") {
      return Math.max(0, Math.min(item.quantity, item.pickedQuantity));
    }
    return item.picked ? item.quantity : 0;
  };

  const pickedItemsCount = order.items.filter(
    (i) => !i.outOfStock && getItemPickedQty(i) >= i.quantity
  ).length;
  const unpickedItemsCount = order.items.length - pickedItemsCount;

  const itemLines = order.items.map((item, idx) => {
    const colorPart = item.colorName ? ` (สี${item.colorName})` : "";
    const lineTotal = item.quantity * item.unitPriceThb;
    let pickTag = "";
    if (order.status === "packing") {
      const pickedQty = getItemPickedQty(item);
      if (item.outOfStock) {
        pickTag = " [สินค้าหมด]";
      } else if (pickedQty >= item.quantity) {
        pickTag = " [หยิบแล้ว]";
      } else if (pickedQty > 0) {
        pickTag = ` [หยิบแล้ว ${pickedQty}/${item.quantity}]`;
      } else {
        pickTag = " [รอหยิบ]";
      }
    }
    return `${idx + 1}. ${item.name}${colorPart} x${item.quantity} = ฿${lineTotal.toLocaleString()}${pickTag}`;
  });

  const lines: string[] = [
    `ออเดอร์ของ${ownerLabel} (#${order.id})`,
    `ร้าน: ${cleanStore}`,
    `ขั้นตอนปัจจุบัน (${stepNum}/5): ${statusInfo.label}`,
  ];

  if (order.status === "packing") {
    lines.push(
      `ความคืบหน้าการจัดของ: หยิบแล้ว ${pickedItemsCount}/${order.items.length} รายการ${
        unpickedItemsCount > 0 ? ` (รอหยิบ ${unpickedItemsCount} รายการ)` : " (ครบแล้ว)"
      }`
    );
  }

  lines.push(`--------------------`, ...itemLines, `--------------------`, `ยอดรวมทั้งหมด: ฿${order.totalThb.toLocaleString()}`);

  if (shippingLine) {
    lines.push(`การจัดส่ง: ${shippingLine}`);
  }
  if (order.trackingCode) {
    lines.push(`เลขพัสดุ: ${order.trackingCode}`);
  }
  if (order.deliveryConfirmedAt) {
    lines.push(`ยืนยันส่งมอบ: ${order.deliveryConfirmedAt}`);
  }

  lines.push("");
  lines.push(`ดูสถานะแบบเรียลไทม์และรายละเอียดออเดอร์ของ${ownerLabel}:`);
  lines.push(shareUrl);

  return lines.join("\n");
}

export async function publishPublicOrderShareToServer(
  share: PublicOrderShare,
  idToken?: string | null
): Promise<boolean> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Requested-With": "DenewStock",
    };
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
    const res = await fetch("/api/public-orders", {
      method: "POST",
      headers,
      body: JSON.stringify(share),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchPublicOrderShareFromServer(
  shareToken: string
): Promise<PublicOrderShare | null> {
  if (!isValidShareToken(shareToken)) return null;
  try {
    const res = await fetch(
      `/api/public-orders/${encodeURIComponent(shareToken)}`,
      {
        method: "GET",
        cache: "no-store",
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { ok?: boolean; share?: PublicOrderShare };
    if (json?.ok && json.share && isValidShareToken(json.share.shareToken)) {
      return json.share;
    }
    return null;
  } catch {
    return null;
  }
}

export async function deletePublicOrderShareFromServer(
  shareToken: string,
  idToken?: string | null
): Promise<void> {
  if (!isValidShareToken(shareToken)) return;
  try {
    const headers: Record<string, string> = {
      "X-Requested-With": "DenewStock",
    };
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
    await fetch(`/api/public-orders/${encodeURIComponent(shareToken)}`, {
      method: "DELETE",
      headers,
    });
  } catch {
    // Non-fatal cleanup
  }
}
