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
  onOpenStockIn,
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
}: DashboardViewProps) {
  const [syncing, setSyncing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const { totalUnits, lowStockCount, outOfStockCount } = useMemo(() => {
    let units = 0;
    let low = 0;
    let out = 0;
    for (const p of products) {
      units += p.stock;
      if (p.stock < p.lowThreshold) {
        low += 1;
        if (p.stock <= 0) out += 1;
      }
    }
    return { totalUnits: units, lowStockCount: low, outOfStockCount: out };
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

      {/* Compact 1-Line Low-Stock Summary Strip — tap to jump straight to Inventory ("low" filter) */}
      {lowStockCount > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-[#fef2f2] border border-red-200 px-3.5 py-2.5 flex items-center justify-between gap-2.5 flex-wrap"
        >
          <button
            type="button"
            onClick={() => onNavigateInventory("low")}
            className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer group"
          >
            <span className="w-8 h-8 rounded-lg bg-[#dc2626] text-white flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[18px]">
                notification_important
              </span>
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-[#991b1b] group-hover:underline tabular-nums">
                สต็อกต่ำกว่าเกณฑ์ {lowStockCount.toLocaleString()} รายการ
                {outOfStockCount > 0
                  ? ` (หมดสต็อก ${outOfStockCount.toLocaleString()} รายการ)`
                  : ""}
              </p>
              <p className="text-[11px] text-[#b91c1c]/80">
                แตะเพื่อเปิดดูเฉพาะสินค้าสต็อกต่ำในหน้าคลังสินค้า
              </p>
            </div>
          </button>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto shrink-0">
            {onOpenStockIn && (
              <button
                type="button"
                onClick={() => onOpenStockIn("single")}
                className="h-10 sm:h-8 px-3 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-[#b91c1c] text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[16px]">
                  move_to_inbox
                </span>
                <span>รับของเข้า</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateInventory("low")}
              className={`${
                onOpenStockIn ? "" : "col-span-2"
              } h-10 sm:h-8 px-3 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] text-white text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap`}
            >
              <span>ไปคลังสินค้า</span>
              <span className="material-symbols-outlined text-[15px]">
                arrow_forward
              </span>
            </button>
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
          <div className="flex items-center gap-4 min-w-0 flex-1">
            <div className="min-w-0">
              <p className="text-[11px] text-on-surface-variant">
                สต็อกรวมทั้งร้าน
              </p>
              <p className="text-[13.5px] sm:text-[15px] font-bold text-on-surface tabular-nums truncate">
                {totalUnits.toLocaleString()} ชิ้น · {products.length} รายการ ·{" "}
                {categories.length} หมวด
              </p>
              <p className="sm:hidden text-[10.5px] text-on-surface-variant inline-flex items-center gap-1 mt-0.5 tabular-nums">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isRealtimeActive ? "bg-[#16a34a]" : "bg-outline-variant"
                  }`}
                />
                <span className="truncate">อัปเดต {lastSyncedLabel}</span>
              </p>
            </div>
            <div className="h-7 w-px bg-surface-container hidden sm:block" />
            <button
              type="button"
              onClick={handleSyncClick}
              className="min-w-0 hidden sm:flex flex-col text-left cursor-pointer group"
            >
              <span className="text-[11px] text-on-surface-variant inline-flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isRealtimeActive ? "bg-[#16a34a]" : "bg-outline-variant"
                  }`}
                />
                <span>
                  {cloudStatus === "connected"
                    ? "เชื่อมต่อคลาวด์ Firebase แล้ว"
                    : cloudStatus === "connecting"
                      ? "กำลังเชื่อมต่อคลาวด์..."
                      : "โหมดออฟไลน์ในเครื่อง"}
                </span>
              </span>
              <span className="text-[12px] font-semibold text-primary group-hover:underline tabular-nums truncate">
                อัปเดต {lastSyncedLabel}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleSyncClick}
            className="shrink-0 h-10 sm:h-9 px-3 rounded-lg bg-secondary-container hover:bg-secondary-fixed-dim/75 border border-secondary/30 text-on-secondary-container text-[12px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
          >
            <span
              className={`material-symbols-outlined text-[15px] ${
                syncing ? "animate-spin" : ""
              }`}
            >
              sync
            </span>
            <span className="sm:hidden">ซิงก์</span>
            <span className="hidden sm:inline">ซิงก์สดทันที</span>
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

      {/* 7-Day Daily Sales Revenue Bar Chart */}
      <DailySalesRevenueChart
        orders={orders}
        role={role}
        onQuickCreateOrder={onQuickCreateOrder}
      />
    </div>
  );
});
