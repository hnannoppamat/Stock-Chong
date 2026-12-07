import { useMemo, useState } from "react";
import { Order, OrderStatus, ProductItem } from "../types";
import { resolveOrderItemImage } from "../utils/orderItemImage";
import { formatOrderOwnerLabel, getPublicShippingLabel } from "../utils/orderShare";
import { ResilientImage } from "./ResilientImage";

interface OverdueOrdersWidgetProps {
  orders: Order[];
  products?: ProductItem[];
  nowMs: number;
  onNavigateOrdersWithTab: (tab: OrderStatus) => void;
  onConfirmPack: (orderId: string) => void;
  onMarkReadyToShip: (orderId: string) => void;
  onOpenPaymentQr: (order: Order) => void;
  onOpenShareOrder: (order: Order) => void;
}

type OverdueStatusFilter =
  | "all"
  | "pending"
  | "packing"
  | "ready_to_ship"
  | "shipping";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const THAI_MONTH_MAP: Record<string, number> = {
  "ม.ค.": 0,
  "มกราคม": 0,
  "ก.พ.": 1,
  "กุมภาพันธ์": 1,
  "มี.ค.": 2,
  "มีนาคม": 2,
  "เม.ย.": 3,
  "เมษายน": 3,
  "พ.ค.": 4,
  "พฤษภาคม": 4,
  "มิ.ย.": 5,
  "มิถุนายน": 5,
  "ก.ค.": 6,
  "กรกฎาคม": 6,
  "ส.ค.": 7,
  "สิงหาคม": 7,
  "ก.ย.": 8,
  "กันยายน": 8,
  "ต.ค.": 9,
  "ตุลาคม": 9,
  "พ.ย.": 10,
  "พฤศจิกายน": 10,
  "ธ.ค.": 11,
  "ธันวาคม": 11,
};

const STATUS_META: Record<
  Exclude<OrderStatus, "shipped">,
  {
    label: string;
    badgeClass: string;
    icon: string;
  }
> = {
  pending: {
    label: "รอยืนยันออเดอร์",
    badgeClass: "bg-[#ffe0c2] text-[#9e4200] border border-[#f5b37a]/70",
    icon: "fiber_new",
  },
  packing: {
    label: "กำลังแพ็ค",
    badgeClass: "bg-[#fff0ad] text-[#855500] border border-[#e6c453]/70",
    icon: "package_2",
  },
  ready_to_ship: {
    label: "รอจัดส่ง",
    badgeClass: "bg-[#d6ecff] text-[#1755a3] border border-[#8cc5fc]/70",
    icon: "outbox",
  },
  shipping: {
    label: "กำลังจัดส่ง",
    badgeClass: "bg-[#e0f2fe] text-[#0369a1] border border-[#7dd3fc]/70",
    icon: "local_shipping",
  },
};

function parseOrderCreatedAtMs(order: Order): number | null {
  if (
    typeof order.createdAtMillis === "number" &&
    Number.isFinite(order.createdAtMillis) &&
    order.createdAtMillis > 0
  ) {
    return order.createdAtMillis;
  }

  const raw = (order.createdAt || "").trim();
  if (!raw) return null;

  // Time-only strings (e.g. "14:28") mean today, so never > 1 day overdue
  if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(raw)) {
    return null;
  }

  // Match Thai date formats such as "15 พ.ย. 69" or "15 พ.ย. 2569 14:20"
  const thaiDateMatch = raw.match(
    /(\d{1,2})\s+([ก-๙]+\.?)\s+(\d{2,4})(?:[^\d]+(\d{1,2}):(\d{2}))?/
  );
  if (thaiDateMatch) {
    const day = parseInt(thaiDateMatch[1], 10);
    const monthIdx = THAI_MONTH_MAP[thaiDateMatch[2]];
    let year = parseInt(thaiDateMatch[3], 10);
    const hour = thaiDateMatch[4] ? parseInt(thaiDateMatch[4], 10) : 12;
    const minute = thaiDateMatch[5] ? parseInt(thaiDateMatch[5], 10) : 0;
    if (monthIdx !== undefined && day >= 1 && day <= 31) {
      if (year < 100) {
        year = 2500 + year - 543;
      } else if (year >= 2400) {
        year = year - 543;
      }
      const parsed = new Date(year, monthIdx, day, hour, minute).getTime();
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  // Match DD/MM/YYYY or YYYY-MM-DD
  const slashMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (slashMatch) {
    const day = parseInt(slashMatch[1], 10);
    const monthIdx = parseInt(slashMatch[2], 10) - 1;
    let year = parseInt(slashMatch[3], 10);
    if (year < 100) {
      year = 2500 + year - 543;
    } else if (year >= 2400) {
      year = year - 543;
    }
    const parsed = new Date(year, monthIdx, day, 12, 0).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }

  const isoParsed = Date.parse(raw);
  return Number.isFinite(isoParsed) ? isoParsed : null;
}

function formatOverdueDurationTh(elapsedMs: number): {
  label: string;
  days: number;
  isCritical: boolean;
} {
  const totalHours = Math.max(24, Math.floor(elapsedMs / (60 * 60 * 1000)));
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  const label =
    days >= 3 || remHours === 0
      ? `ค้าง ${days} วัน`
      : `ค้าง ${days} วัน ${remHours} ชม.`;
  return {
    label,
    days,
    isCritical: days >= 3,
  };
}

interface OverdueEntry {
  order: Order;
  elapsedMs: number;
  duration: {
    label: string;
    days: number;
    isCritical: boolean;
  };
  totalPieces: number;
}

export function OverdueOrdersWidget({
  orders,
  products,
  nowMs,
  onNavigateOrdersWithTab,
  onConfirmPack,
  onMarkReadyToShip,
  onOpenPaymentQr,
  onOpenShareOrder,
}: OverdueOrdersWidgetProps) {
  const [statusFilter, setStatusFilter] = useState<OverdueStatusFilter>("all");
  const [expanded, setExpanded] = useState(false);

  const overdueEntries = useMemo<OverdueEntry[]>(() => {
    const result: OverdueEntry[] = [];
    for (const order of orders) {
      if (order.status === "shipped") continue;
      const createdMs = parseOrderCreatedAtMs(order);
      if (createdMs === null) continue;
      const elapsedMs = nowMs - createdMs;
      if (elapsedMs < ONE_DAY_MS) continue;
      const totalPieces = order.items.reduce(
        (sum, item) => sum + Math.max(0, Number(item.quantity) || 0),
        0
      );
      result.push({
        order,
        elapsedMs,
        duration: formatOverdueDurationTh(elapsedMs),
        totalPieces,
      });
    }
    // Sort oldest / most urgent first
    result.sort((a, b) => b.elapsedMs - a.elapsedMs);
    return result;
  }, [orders, nowMs]);

  const counts = useMemo(() => {
    let pending = 0;
    let packing = 0;
    let readyToShip = 0;
    let shipping = 0;
    let totalThb = 0;
    for (const entry of overdueEntries) {
      totalThb += Number(entry.order.totalThb) || 0;
      if (entry.order.status === "pending") pending += 1;
      else if (entry.order.status === "packing") packing += 1;
      else if (entry.order.status === "ready_to_ship") readyToShip += 1;
      else if (entry.order.status === "shipping") shipping += 1;
    }
    return { pending, packing, readyToShip, shipping, totalThb };
  }, [overdueEntries]);

  const filteredEntries = useMemo(() => {
    if (statusFilter === "all") return overdueEntries;
    return overdueEntries.filter((e) => e.order.status === statusFilter);
  }, [overdueEntries, statusFilter]);

  // Keep active tab valid if staff finishes the last overdue order in a status
  const activeEntries =
    filteredEntries.length > 0 || statusFilter === "all"
      ? filteredEntries
      : overdueEntries;

  const visibleEntries = expanded ? activeEntries : activeEntries.slice(0, 5);

  const primaryOrdersTab: OrderStatus =
    counts.pending > 0
      ? "pending"
      : counts.packing > 0
        ? "packing"
        : counts.readyToShip > 0
          ? "ready_to_ship"
          : "shipping";

  if (overdueEntries.length === 0) {
    return (
      <section
        aria-label="สรุปออเดอร์ค้างเกิน 1 วัน"
        className="rounded-xl bg-surface-container-lowest border border-outline-variant/45 px-4 py-3 flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#e8fbf0] border border-[#95e3bb]/80 text-[#126642] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[20px]">
              task_alt
            </span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[13.5px] font-bold text-on-surface">
                ออเดอร์ค้างเกิน 1 วัน
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-[#e8fbf0] text-[#126642] text-[11px] font-bold tabular-nums">
                0 รายการ
              </span>
            </div>
            <p className="text-[11.5px] text-on-surface-variant truncate">
              จัดการออเดอร์ได้ทันเวลาทั้งหมด ไม่มีรายการค้างจัดส่งเกิน 24 ชั่วโมง
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigateOrdersWithTab("pending")}
          className="h-8 px-3 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/45 text-on-surface text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
        >
          <span>หน้าออเดอร์</span>
          <span className="material-symbols-outlined text-[15px]">
            arrow_forward
          </span>
        </button>
      </section>
    );
  }

  return (
    <section
      aria-label="สรุปออเดอร์ค้างนานเกิน 1 วัน"
      className="rounded-2xl bg-gradient-to-br from-[#fff7ed] via-[#fffbf5] to-white border-2 border-[#f59e0b]/60 shadow-sm p-4 sm:p-5 flex flex-col gap-3.5"
    >
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#fef3c7] border border-[#f59e0b]/50 text-[#b45309] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[24px] material-symbols-filled">
              schedule
            </span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-md bg-[#d97706] text-white text-[11px] font-extrabold tracking-wide">
                ต้องรีบจัดการ
              </span>
              <span className="text-[11.5px] font-bold text-[#9a3412] tabular-nums">
                มูลค่ารวม ฿{counts.totalThb.toLocaleString()}
              </span>
            </div>
            <h2 className="text-[16px] sm:text-[17px] font-extrabold text-[#1e293b] tracking-tight mt-1 leading-snug">
              ออเดอร์ค้างนานเกิน 1 วัน ({overdueEntries.length} รายการ)
            </h2>
            <p className="text-[12px] text-[#7c2d12]/85 mt-0.5">
              เรียงจากรายการที่ค้างนานที่สุดเพื่อให้พนักงานแพ็คและจัดส่งได้ทันท่วงที
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigateOrdersWithTab(primaryOrdersTab)}
          className="h-9 px-3.5 rounded-xl bg-[#d97706] hover:bg-[#b45309] text-white text-[12px] font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all whitespace-nowrap shrink-0 self-start md:self-center"
        >
          <span>จัดการในหน้าออเดอร์</span>
          <span className="material-symbols-outlined text-[16px]">
            arrow_forward
          </span>
        </button>
      </div>

      {/* Status Filter Strip */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => setStatusFilter("all")}
          className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold tabular-nums cursor-pointer transition-colors ${
            statusFilter === "all"
              ? "bg-[#9a3412] text-white shadow-2xs"
              : "bg-white border border-[#fed7aa] text-[#9a3412] hover:bg-[#ffedd5]"
          }`}
        >
          ทั้งหมด ({overdueEntries.length})
        </button>
        {counts.pending > 0 && (
          <button
            type="button"
            onClick={() => setStatusFilter("pending")}
            className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold tabular-nums cursor-pointer transition-colors ${
              statusFilter === "pending"
                ? "bg-[#9e4200] text-white shadow-2xs"
                : "bg-[#fff2e5] border border-[#ffc394] text-[#9e4200] hover:bg-[#ffe0c2]"
            }`}
          >
            รอยืนยัน ({counts.pending})
          </button>
        )}
        {counts.packing > 0 && (
          <button
            type="button"
            onClick={() => setStatusFilter("packing")}
            className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold tabular-nums cursor-pointer transition-colors ${
              statusFilter === "packing"
                ? "bg-[#855500] text-white shadow-2xs"
                : "bg-[#fffce3] border border-[#f2d36b] text-[#855500] hover:bg-[#fff0ad]"
            }`}
          >
            กำลังแพ็ค ({counts.packing})
          </button>
        )}
        {counts.readyToShip > 0 && (
          <button
            type="button"
            onClick={() => setStatusFilter("ready_to_ship")}
            className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold tabular-nums cursor-pointer transition-colors ${
              statusFilter === "ready_to_ship"
                ? "bg-[#1755a3] text-white shadow-2xs"
                : "bg-[#ebf6ff] border border-[#9fd0ff] text-[#1755a3] hover:bg-[#d6ecff]"
            }`}
          >
            รอจัดส่ง ({counts.readyToShip})
          </button>
        )}
        {counts.shipping > 0 && (
          <button
            type="button"
            onClick={() => setStatusFilter("shipping")}
            className={`h-8 px-2.5 rounded-lg text-[11.5px] font-bold tabular-nums cursor-pointer transition-colors ${
              statusFilter === "shipping"
                ? "bg-[#0369a1] text-white shadow-2xs"
                : "bg-[#f0f9ff] border border-[#7dd3fc] text-[#0369a1] hover:bg-[#e0f2fe]"
            }`}
          >
            กำลังจัดส่ง ({counts.shipping})
          </button>
        )}
      </div>

      {/* Overdue Orders List */}
      <div className="flex flex-col gap-2">
        {visibleEntries.map(({ order, duration, totalPieces }) => {
          const statusKey = order.status as Exclude<OrderStatus, "shipped">;
          const meta = STATUS_META[statusKey];
          const shippingLabel = getPublicShippingLabel(
            order.shippingOption,
            order.carrierName,
            order.courier
          );
          const visibleItems = order.items.slice(0, 3);
          const extraItemsCount = Math.max(0, order.items.length - 3);

          return (
            <div
              key={order.id}
              className="rounded-xl bg-white border border-[#fed7aa]/90 hover:border-[#f59e0b] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs transition-colors"
            >
              {/* Left: Order info */}
              <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-extrabold tabular-nums inline-flex items-center gap-1 ${
                      duration.isCritical
                        ? "bg-[#dc2626] text-white"
                        : "bg-[#fef3c7] text-[#b45309] border border-[#f59e0b]/50"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[13px]">
                      {duration.isCritical ? "warning" : "schedule"}
                    </span>
                    <span>{duration.label}</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1 ${meta.badgeClass}`}
                  >
                    <span className="material-symbols-outlined text-[13px]">
                      {meta.icon}
                    </span>
                    <span>{meta.label}</span>
                  </span>
                  <span className="text-[11px] font-mono text-on-surface-variant">
                    #{order.id}
                  </span>
                </div>

                <div className="flex items-baseline justify-between sm:justify-start gap-2 flex-wrap">
                  <p className="text-[13.5px] font-bold text-on-surface truncate">
                    {formatOrderOwnerLabel(order.customerName)}
                  </p>
                  <span className="text-[13px] font-extrabold text-primary tabular-nums">
                    ฿{order.totalThb.toLocaleString()}
                  </span>
                  <span className="text-[11px] text-on-surface-variant tabular-nums">
                    ({totalPieces} ใบ{order.createdAt ? ` · สั่งเมื่อ ${order.createdAt}` : ""})
                    {shippingLabel ? ` · ${shippingLabel}` : ""}
                  </span>
                </div>

                {/* Product Thumbnails & Names Strip */}
                <div className="flex items-center gap-2 flex-wrap pt-0.5">
                  {visibleItems.map((item, itemIdx) => {
                    const resolvedImg = resolveOrderItemImage(item, products);
                    return (
                      <div
                        key={`${order.id}-${item.sku}-${item.colorName || itemIdx}`}
                        className="flex items-center gap-1.5 bg-[#fffbf5] border border-[#fed7aa]/70 rounded-lg pr-2 pl-1 py-1 max-w-full"
                      >
                        <ResilientImage
                          src={resolvedImg.src}
                          fallbackSrc={resolvedImg.fallbackSrc}
                          fallbackUrls={resolvedImg.fallbackUrls}
                          alt={item.name}
                          emptyLabel="ไม่มีรูป"
                          className="w-12 h-12 rounded-lg object-cover shrink-0 bg-surface-container border border-outline-variant/30"
                        />
                        <div className="min-w-0">
                          <p className="text-[11.5px] font-semibold text-on-surface truncate max-w-[160px]">
                            {item.name}
                          </p>
                          <p className="text-[10px] text-on-surface-variant tabular-nums truncate">
                            {item.colorName ? `สี${item.colorName} · ` : ""}×{item.quantity}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                  {extraItemsCount > 0 && (
                    <span className="px-2 py-1 rounded-lg bg-[#ffedd5] text-[#9a3412] text-[10.5px] font-bold tabular-nums">
                      +อีก {extraItemsCount} รายการ
                    </span>
                  )}
                </div>
              </div>

              {/* Right: Immediate Staff Action Controls */}
              <div className="flex items-center gap-1.5 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-surface-container">
                {order.status === "pending" && (
                  <button
                    type="button"
                    onClick={() => onConfirmPack(order.id)}
                    className="h-9 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all whitespace-nowrap flex-1 sm:flex-none justify-center"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      check_circle
                    </span>
                    <span>คอนเฟิร์มออเดอร์</span>
                  </button>
                )}

                {order.status === "packing" && (
                  <button
                    type="button"
                    onClick={() => onMarkReadyToShip(order.id)}
                    className="h-9 px-3 rounded-lg bg-[#286fd1] hover:bg-[#1d5ab0] text-white text-[12px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all whitespace-nowrap flex-1 sm:flex-none justify-center"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      outbox
                    </span>
                    <span>แพ็คเสร็จ · รอจัดส่ง</span>
                  </button>
                )}

                {order.status === "ready_to_ship" && (
                  <button
                    type="button"
                    onClick={() => onNavigateOrdersWithTab("ready_to_ship")}
                    className="h-9 px-3 rounded-lg bg-secondary hover:bg-secondary-dim text-on-secondary text-[12px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all whitespace-nowrap flex-1 sm:flex-none justify-center"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      local_shipping
                    </span>
                    <span>ไปหน้าจัดส่ง</span>
                  </button>
                )}

                {order.status === "shipping" && (
                  <button
                    type="button"
                    onClick={() => onNavigateOrdersWithTab("shipping")}
                    className="h-9 px-3 rounded-lg bg-[#0369a1] hover:bg-[#075985] text-white text-[12px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all whitespace-nowrap flex-1 sm:flex-none justify-center"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      photo_camera
                    </span>
                    <span>ถ่ายรูปยืนยันส่ง</span>
                  </button>
                )}

                <button
                  type="button"
                  title="สร้าง QR พร้อมเพย์"
                  aria-label={`สร้าง QR ชำระเงินสำหรับออเดอร์ ${order.id}`}
                  onClick={() => onOpenPaymentQr(order)}
                  className="w-9 h-9 rounded-lg bg-surface-container-low hover:bg-primary-fixed/60 border border-outline-variant/45 text-on-surface-variant hover:text-primary flex items-center justify-center cursor-pointer transition-colors shrink-0"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    qr_code_2
                  </span>
                </button>

                <button
                  type="button"
                  title="แชร์สถานะออเดอร์ให้ลูกค้า"
                  aria-label={`แชร์สถานะออเดอร์ ${order.id}`}
                  onClick={() => onOpenShareOrder(order)}
                  className="w-9 h-9 rounded-lg bg-surface-container-low hover:bg-tertiary-fixed border border-outline-variant/45 text-on-surface-variant hover:text-tertiary flex items-center justify-center cursor-pointer transition-colors shrink-0"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    share
                  </span>
                </button>

                <button
                  type="button"
                  title="เปิดดูในหน้าออเดอร์"
                  aria-label={`เปิดดูออเดอร์ ${order.id}`}
                  onClick={() => onNavigateOrdersWithTab(order.status)}
                  className="w-9 h-9 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/45 text-on-surface-variant hover:text-on-surface flex items-center justify-center cursor-pointer transition-colors shrink-0"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    open_in_new
                  </span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Expand/Collapse Toggle */}
      {activeEntries.length > 5 && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="h-8 px-3.5 rounded-lg bg-[#ffedd5] hover:bg-[#fed7aa] text-[#9a3412] text-[12px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">
              {expanded ? "expand_less" : "expand_more"}
            </span>
            <span>
              {expanded
                ? "ย่อรายการออเดอร์ค้าง"
                : `แสดงเพิ่มอีก ${activeEntries.length - 5} รายการ`}
            </span>
          </button>
        </div>
      )}
    </section>
  );
}
