import { memo, useMemo, useState } from "react";
import {
  AttendanceConfig,
  AttendanceRecord,
  Order,
  OrderStatus,
  ProductItem,
  RoleMode,
} from "../types";
import { DailySalesRevenueChart } from "./DailySalesRevenueChart";
import { DashboardCheckInBanner } from "./DashboardCheckInBanner";
import { DashboardOverviewWidgets } from "./DashboardOverviewWidgets";
import { OverdueOrdersWidget } from "./OverdueOrdersWidget";
import { ResilientImage } from "./ResilientImage";
import { StaffWorkloadChart } from "./StaffWorkloadChart";
import { resolveProductDisplayImage } from "../utils/orderItemImage";

interface DashboardViewProps {
  role: RoleMode;
  products: ProductItem[];
  orders: Order[];
  categories: string[];
  lastSyncedLabel: string;
  cloudStatus: "connected" | "connecting" | "local";
  onSyncNow: () => void;
  onQuickCreateOrder: () => void;
  onQuickCreateOrderForProduct: (product: ProductItem) => void;
  onNavigateInventory: (filter?: "all" | "low") => void;
  onNavigateOrdersWithTab: (tab: OrderStatus) => void;
  onOpenStockIn?: (mode?: "single" | "quick_paste") => void;
  onSelectProductForEdit: (product: ProductItem) => void;
  onConfirmPack: (orderId: string) => void;
  onMarkReadyToShip: (orderId: string) => void;
  onOpenPaymentQr: (order: Order) => void;
  onOpenShareOrder: (order: Order) => void;
  onOpenAttendance?: () => void;
  attendanceRecords?: AttendanceRecord[];
  attendanceConfig?: AttendanceConfig;
  onAttendanceCheckIn?: (payload: {
    staffName: string;
    photoUrl: string;
    note?: string;
  }) => Promise<void>;
  onAttendanceCheckOut?: (recordId: string) => Promise<void>;
  onNotify?: (msg: string, icon?: string) => void;
  onDeleteOrder: (orderId: string) => void;
  onDeleteProduct: (productId: string) => void;
  onMarkProductWaitingRestock?: (productId: string) => void;
  onMarkProductNoRestock?: (productId: string) => void;
}

export const DashboardView = memo(function DashboardView({
  role,
  products,
  orders,
  categories,
  lastSyncedLabel,
  cloudStatus,
  onSyncNow,
  onQuickCreateOrder,
  onQuickCreateOrderForProduct,
  onNavigateInventory,
  onNavigateOrdersWithTab,
  onSelectProductForEdit,
  onConfirmPack,
  onMarkReadyToShip,
  onOpenPaymentQr,
  onOpenShareOrder,
  onOpenAttendance,
  attendanceRecords,
  attendanceConfig,
  onAttendanceCheckIn,
  onAttendanceCheckOut,
  onNotify,
  onDeleteOrder,
  onDeleteProduct,
  onMarkProductWaitingRestock,
  onMarkProductNoRestock,
}: DashboardViewProps) {
  const [syncing, setSyncing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAllLowItems, setShowAllLowItems] = useState(false);

  const {
    totalUnits,
    lowStockCount,
    outOfStockCount,
    undecidedLowItems,
    activeLowItems,
    waitingRestockCount,
  } = useMemo(() => {
    let units = 0;
    let out = 0;
    const lowList: ProductItem[] = [];
    for (const p of products) {
      units += p.stock;
      const isBelowThreshold = p.stock < 5 || p.stock < p.lowThreshold;
      if (isBelowThreshold && p.restockStatus !== "no_restock") {
        lowList.push(p);
        if (p.stock <= 0) out += 1;
      }
    }
    lowList.sort((a, b) => a.stock - b.stock);
    const undecided = lowList.filter(
      (p) => p.restockStatus !== "waiting_restock"
    );
    const waiting = lowList.filter(
      (p) => p.restockStatus === "waiting_restock"
    );
    return {
      totalUnits: units,
      lowStockCount: lowList.length,
      outOfStockCount: out,
      undecidedLowItems: undecided,
      activeLowItems: [...undecided, ...waiting],
      waitingRestockCount: waiting.length,
    };
  }, [products]);

  const handleSyncClick = () => {
    setSyncing(true);
    setNowMs(Date.now());
    onSyncNow();
    setTimeout(() => setSyncing(false), 600);
  };

  const isRealtimeActive = cloudStatus === "connected";

  return (
    <div className="flex flex-col w-full gap-4 pb-4">
      {/* Work Check-In Banner — single placement pinned at the very top of Dashboard Home */}
      {attendanceConfig &&
        attendanceRecords &&
        onAttendanceCheckIn &&
        onAttendanceCheckOut &&
        onOpenAttendance && (
          <DashboardCheckInBanner
            records={attendanceRecords}
            config={attendanceConfig}
            onCheckIn={onAttendanceCheckIn}
            onCheckOut={onAttendanceCheckOut}
            onOpenFullAttendance={onOpenAttendance}
            onNotify={onNotify || (() => {})}
          />
        )}

      {/* Low-Stock Alert Strip — Shown in BOTH Owner & Staff modes with product photo + SKU (no 'ไปคลังสินค้า' button); Owner sees 'รับเพิ่ม / ไม่รับเพิ่ม' */}
      {lowStockCount > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-[#fef2f2] border border-red-200 overflow-hidden"
        >
          <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 flex-wrap border-b border-red-200/70">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className="w-8 h-8 rounded-lg bg-[#dc2626] text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[18px]">
                  notification_important
                </span>
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-bold text-[#991b1b] tabular-nums">
                  สินค้าใกล้หมด {lowStockCount.toLocaleString()} รายการ
                  {outOfStockCount > 0
                    ? ` (หมด ${outOfStockCount.toLocaleString()})`
                    : ""}
                  {waitingRestockCount > 0
                    ? ` · รับเพิ่ม/แจ้งเตือนต่อ ${waitingRestockCount}`
                    : ""}
                </p>
                <p className="text-[11px] text-[#b91c1c]/85">
                  {role === "owner"
                    ? undecidedLowItems.length > 0
                      ? "เลือกว่าจะรับสินค้ารุ่นนี้เข้าคลังเพิ่มหรือไม่ (ถ้ารับเพิ่มจะแจ้งเตือนต่อ · ถ้าไม่รับจะหยุดแจ้ง)"
                      : "รายการที่เลือกรับเพิ่มจะขึ้นแจ้งเตือนต่อไปจนกว่าจะเติมสต็อกครบเกณฑ์"
                    : "รายการสินค้าที่ใกล้หมดหรือหมดสต็อกในคลังตอนนี้"}
                </p>
              </div>
            </div>

            {activeLowItems.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllLowItems((prev) => !prev)}
                className="h-8 px-2.5 rounded-lg bg-white hover:bg-red-50 border border-red-300 text-[#991b1b] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>
                  {showAllLowItems
                    ? "ย่อรายการ"
                    : `ดูทั้งหมด (${activeLowItems.length})`}
                </span>
                <span className="material-symbols-outlined text-[16px]">
                  {showAllLowItems ? "expand_less" : "expand_more"}
                </span>
              </button>
            )}
          </div>

          <div className="p-3 bg-white/90">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-80 overflow-y-auto">
              {(showAllLowItems ? activeLowItems : activeLowItems.slice(0, 6)).map(
                (item) => {
                  const isWaiting = item.restockStatus === "waiting_restock";
                  const isOut = item.stock <= 0;
                  const img = resolveProductDisplayImage(item);

                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl p-2 flex items-center justify-between gap-2.5 border ${
                        isOut
                          ? "bg-red-50/50 border-red-300"
                          : isWaiting
                            ? "bg-[#f0f7ff]/80 border-[#93c5fd]"
                            : "bg-amber-50/35 border-amber-300/80"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectProductForEdit(item)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div
                          className={`relative w-12 h-12 rounded-lg overflow-hidden bg-surface-container shrink-0 ${
                            isOut
                              ? "border-2 border-red-500 ring-2 ring-red-500/30"
                              : "border-2 border-amber-400 ring-2 ring-amber-400/30"
                          }`}
                        >
                          <ResilientImage
                            src={img.src}
                            fallbackSrc={img.fallbackSrc}
                            fallbackUrls={img.fallbackUrls}
                            alt={item.name}
                            className={`w-full h-full object-cover ${
                              isOut ? "opacity-65" : ""
                            }`}
                          />
                          {isOut && (
                            <span className="pointer-events-none absolute inset-0 bg-black/35 flex items-center justify-center">
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9.5px] font-extrabold leading-none">
                                หมด
                              </span>
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11.5px] font-mono font-bold text-on-surface bg-surface-container px-1.5 py-0.5 rounded">
                              {item.sku}
                            </span>
                            {isOut ? (
                              <span className="text-[10.5px] font-extrabold text-white bg-red-600 px-1.5 py-0.5 rounded">
                                หมด
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-amber-800 tabular-nums">
                                เหลือ {item.stock} ใบ
                              </span>
                            )}
                          </div>
                          <p className="text-[11.5px] font-semibold text-on-surface truncate mt-0.5">
                            {item.name}
                          </p>
                        </div>
                      </button>

                      {role === "owner" && (
                        <div className="flex items-center gap-1 shrink-0">
                          {isWaiting ? (
                            <span className="h-8 px-2 rounded-lg bg-[#144a8c] text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap">
                              <span className="material-symbols-outlined text-[14px]">
                                notifications_active
                              </span>
                              <span>รับเพิ่ม</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                onMarkProductWaitingRestock?.(item.id)
                              }
                              className="h-8 px-2 rounded-lg bg-[#ebf6ff] hover:bg-[#d8edff] border border-[#8ac5ff] text-[#144a8c] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                notifications_active
                              </span>
                              <span>รับเพิ่ม</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onMarkProductNoRestock?.(item.id)}
                            className="h-8 px-2 rounded-lg bg-white hover:bg-surface-container border border-outline-variant/65 text-on-surface-variant hover:text-on-surface text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                          >
                            <span className="material-symbols-outlined text-[14px]">
                              notifications_off
                            </span>
                            <span>ไม่รับเพิ่ม</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                }
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top Dashboard Quick Actions & Real-Time Store Snapshot Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        <div className="lg:col-span-5 grid grid-cols-2 sm:flex items-stretch gap-2">
          <button
            type="button"
            onClick={onQuickCreateOrder}
            className="sm:flex-1 h-11 px-3 rounded-xl bg-primary text-on-primary shadow-sm flex items-center justify-center gap-1.5 font-semibold text-[13px] sm:text-[13.5px] transition-transform active:scale-95 hover:bg-primary-dim cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[19px] sm:text-[20px]">
              add_shopping_cart
            </span>
            <span>+ สร้างออเดอร์</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateInventory("all")}
            className="h-11 px-3 sm:px-3.5 rounded-xl bg-tertiary-container border border-tertiary/35 text-on-tertiary-container hover:bg-tertiary-fixed-dim/65 shadow-xs flex items-center justify-center gap-1.5 font-semibold text-[13px] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="material-symbols-outlined text-[19px]">
              inventory_2
            </span>
            <span>คลังสินค้า</span>
          </button>
        </div>

        <div className="lg:col-span-7 bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-on-surface-variant">
              สต็อกรวมทั้งร้าน
            </p>
            <p className="text-[13.5px] sm:text-[15px] font-bold text-on-surface tabular-nums truncate">
              {totalUnits.toLocaleString()} ชิ้น · {products.length} รายการ ·{" "}
              {categories.length} หมวด
            </p>
          </div>

          <button
            type="button"
            onClick={handleSyncClick}
            aria-label="ซิงค์ข้อมูลล่าสุด"
            title={
              syncing || cloudStatus === "connecting"
                ? "กำลังซิงค์ข้อมูล..."
                : cloudStatus === "connected"
                  ? `ซิงค์ข้อมูลแล้ว · อัปเดต ${lastSyncedLabel}`
                  : `โหมดในเครื่อง · อัปเดต ${lastSyncedLabel}`
            }
            className="relative shrink-0 w-9 h-9 rounded-full hover:bg-surface-container/70 text-on-surface-variant hover:text-on-surface flex items-center justify-center cursor-pointer transition-colors active:scale-95"
          >
            <span
              className={`material-symbols-outlined text-[20px] ${
                syncing || cloudStatus === "connecting"
                  ? "animate-spin text-primary"
                  : isRealtimeActive
                    ? "text-[#16a34a]"
                    : "text-on-surface-variant"
              }`}
            >
              {syncing || cloudStatus === "connecting"
                ? "sync"
                : isRealtimeActive
                  ? "cloud_done"
                  : "sync"}
            </span>
            <span
              className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                syncing || cloudStatus === "connecting"
                  ? "bg-amber-500"
                  : isRealtimeActive
                    ? "bg-[#16a34a]"
                    : "bg-outline-variant"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Overdue Orders (> 1 Day) Summary & Quick Action Section */}
      <OverdueOrdersWidget
        orders={orders}
        products={products}
        nowMs={nowMs}
        onNavigateOrdersWithTab={onNavigateOrdersWithTab}
        onConfirmPack={onConfirmPack}
        onMarkReadyToShip={onMarkReadyToShip}
        onOpenPaymentQr={onOpenPaymentQr}
        onOpenShareOrder={onOpenShareOrder}
      />

      {/* Interactive Order Status Summary */}
      <DashboardOverviewWidgets
        role={role}
        orders={orders}
        products={products}
        onNavigateOrdersWithTab={onNavigateOrdersWithTab}
        onSelectProductForEdit={onSelectProductForEdit}
        onQuickCreateOrderForProduct={onQuickCreateOrderForProduct}
        onConfirmPack={onConfirmPack}
        onMarkReadyToShip={onMarkReadyToShip}
        onOpenPaymentQr={onOpenPaymentQr}
        onOpenShareOrder={onOpenShareOrder}
        onQuickCreateOrder={onQuickCreateOrder}
        onFilterLowStockInInventory={() => onNavigateInventory("low")}
        onDeleteOrder={onDeleteOrder}
        onDeleteProduct={onDeleteProduct}
      />

      {/* Owner-Only Staff Workload Summary & Daily Report Chart */}
      {role === "owner" && (
        <StaffWorkloadChart
          orders={orders}
          attendanceRecords={attendanceRecords}
        />
      )}

      {/* 7-Day Daily Sales Revenue Bar Chart */}
      <DailySalesRevenueChart
        orders={orders}
        role={role}
        onQuickCreateOrder={onQuickCreateOrder}
      />
    </div>
  );
});
