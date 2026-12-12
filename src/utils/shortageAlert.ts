import {
  Customer,
  Order,
  OrderItem,
  PublicOrderShareItem,
  ShopChatThread,
} from "../types";
import { buildOrderShareUrl, isValidShareToken } from "./orderShare";

export interface ShortageItemSummary {
  sku: string;
  name: string;
  colorName?: string;
  orderedQty: number;
  pickedQty: number;
  missingQty: number;
  unitPriceThb: number;
  isOutOfStock: boolean;
}

export interface OrderShortageReport {
  hasShortage: boolean;
  outOfStockCount: number;
  partialCount: number;
  shortageItems: ShortageItemSummary[];
  originalTotalThb: number;
  adjustedTotalThb: number;
  deductedThb: number;
}

type PickableItem = Pick<
  OrderItem | PublicOrderShareItem,
  "sku" | "name" | "colorName" | "quantity" | "unitPriceThb" | "picked" | "pickedQuantity" | "outOfStock"
>;

export function analyzeOrderShortage(
  items: PickableItem[],
  fallbackOriginalTotal?: number
): OrderShortageReport {
  const shortageItems: ShortageItemSummary[] = [];
  let computedOriginal = 0;
  let computedAdjusted = 0;
  let outOfStockCount = 0;
  let partialCount = 0;

  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.unitPriceThb) || 0);
    computedOriginal += qty * unitPrice;

    if (item.outOfStock) {
      outOfStockCount += 1;
      shortageItems.push({
        sku: item.sku,
        name: item.name,
        colorName: item.colorName,
        orderedQty: qty,
        pickedQty: 0,
        missingQty: qty,
        unitPriceThb: unitPrice,
        isOutOfStock: true,
      });
      continue;
    }

    if (
      typeof item.pickedQuantity === "number" &&
      item.pickedQuantity > 0 &&
      item.pickedQuantity < qty
    ) {
      const picked = Math.max(0, Math.min(qty, Math.round(item.pickedQuantity)));
      partialCount += 1;
      computedAdjusted += picked * unitPrice;
      shortageItems.push({
        sku: item.sku,
        name: item.name,
        colorName: item.colorName,
        orderedQty: qty,
        pickedQty: picked,
        missingQty: Math.max(0, qty - picked),
        unitPriceThb: unitPrice,
        isOutOfStock: false,
      });
      continue;
    }

    computedAdjusted += qty * unitPrice;
  }

  const originalTotalThb =
    typeof fallbackOriginalTotal === "number" && fallbackOriginalTotal > 0
      ? fallbackOriginalTotal
      : Number(computedOriginal.toFixed(2));
  const deductedThb = Number(
    Math.max(0, computedOriginal - computedAdjusted).toFixed(2)
  );
  const adjustedTotalThb = Number(
    Math.max(0, originalTotalThb - deductedThb).toFixed(2)
  );

  return {
    hasShortage: shortageItems.length > 0,
    outOfStockCount,
    partialCount,
    shortageItems,
    originalTotalThb,
    adjustedTotalThb,
    deductedThb,
  };
}

export function buildCustomerShortageMessage(params: {
  storeName: string;
  orderId: string;
  customerName: string;
  report: OrderShortageReport;
  shareToken?: string;
  includeTrackLink?: boolean;
}): string {
  const {
    storeName,
    orderId,
    customerName,
    report,
    shareToken,
    includeTrackLink = true,
  } = params;

  const lines: string[] = [
    `แจ้งเตือนจากร้าน ${storeName}`,
    `สวัสดีค่ะคุณ ${customerName} ทางร้านกำลังจัดเตรียมออเดอร์ #${orderId} พบรายการที่สินค้าหมด/ไม่ครบดังนี้ค่ะ:`,
    "",
  ];

  for (const item of report.shortageItems) {
    const colorSuffix = item.colorName ? ` (สี${item.colorName})` : "";
    if (item.isOutOfStock) {
      lines.push(
        `• ${item.name}${colorSuffix} [${item.sku}] — สินค้าหมด (สั่ง ${item.orderedQty} ได้ 0 ชิ้น)`
      );
    } else {
      lines.push(
        `• ${item.name}${colorSuffix} [${item.sku}] — หยิบได้ ${item.pickedQty}/${item.orderedQty} ชิ้น (ขาด ${item.missingQty} ชิ้น)`
      );
    }
  }

  if (report.deductedThb > 0) {
    lines.push("");
    lines.push(
      `ยอดสั่งเดิม: ฿${report.originalTotalThb.toLocaleString()} → ยอดตามสินค้าที่มี: ฿${report.adjustedTotalThb.toLocaleString()} (ลดไป ฿${report.deductedThb.toLocaleString()})`
    );
  }

  lines.push("");
  lines.push(
    "รบกวนแจ้งกลับทางร้านได้เลยนะคะว่าต้องการเปลี่ยนเป็นสี/รุ่นอื่น หรือให้จัดส่งเท่าที่มีค่ะ"
  );

  if (includeTrackLink && isValidShareToken(shareToken)) {
    lines.push("");
    lines.push(`เช็กสถานะออเดอร์: ${buildOrderShareUrl(shareToken)}`);
  }

  return lines.join("\n");
}

function normalizeMatchText(raw?: string | null): string {
  return (raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function normalizePhoneDigits(raw?: string | null): string {
  return (raw || "").replace(/\D+/g, "");
}

/**
 * Finds the best matching live storefront chat thread for an order by customer
 * phone number or customer name so staff can send shortage alerts directly to
 * the customer's chat inbox in 1 tap.
 */
export function findMatchingChatThreadForOrder(
  order: Order,
  customers: Customer[],
  threads: ShopChatThread[]
): ShopChatThread | null {
  if (!threads.length) return null;

  const customerRecord = order.customerId
    ? customers.find((c) => c.id === order.customerId)
    : customers.find(
        (c) => normalizeMatchText(c.name) === normalizeMatchText(order.customerName)
      );

  const phoneDigits = normalizePhoneDigits(customerRecord?.phone);
  if (phoneDigits.length >= 8) {
    const byPhone = threads.find(
      (th) => normalizePhoneDigits(th.customerPhone) === phoneDigits
    );
    if (byPhone) return byPhone;
  }

  const targetName = normalizeMatchText(order.customerName);
  if (targetName) {
    const exactName = threads.find(
      (th) => normalizeMatchText(th.customerName) === targetName
    );
    if (exactName) return exactName;
  }

  return null;
}
