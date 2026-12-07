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
import { StaffWorkloadChart } from "./StaffWorkloadChart";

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
  onMarkProductWaitingRestock,
  onMarkProductNoRestock,
}: DashboardViewProps) {
  const [syncing, setSyncing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showLowDecisionList, setShowLowDecisionList] = useState(false);
  const [confirmDeleteLowId, setConfirmDeleteLowId] = useState<string | null>(
    null
  );

  const {
    totalUnits,
    lowStockCount,
    outOfStockCount,
    undecidedLowItems,
    noRestockItems,
    actionableLowItems,
    waitingRestockCount,
  } = useMemo(() => {
    let units = 0;
    let out = 0;
    const lowList: ProductItem[] = [];
    for (const p of products) {
      units += p.stock;
      if (p.stock < p.lowThreshold) {
        lowList.push(p);
        if (p.stock <= 0) out += 1;
      }
    }
    lowList.sort((a, b) => a.stock - b.stock);
    const noRestock = lowList.filter((p) => p.restockStatus === "no_restock");
    const undecided = lowList.filter(
      (p) =>
        p.restockStatus !== "waiting_restock" &&
        p.restockStatus !== "no_restock"
    );
    const waitingCount = lowList.filter(
      (p) => p.restockStatus === "waiting_restock"
    ).length;
    return {
      totalUnits: units,
      lowStockCount: lowList.length,
      outOfStockCount: out,
      undecidedLowItems: undecided,
      noRestockItems: noRestock,
      actionableLowItems: [...noRestock, ...undecided],
      waitingRestockCount: waitingCount,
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

      {/* Low-Stock Alert Strip with Owner Decision ("รอเติม" vs "ไม่เติม") & Delete Reminder */}
      {lowStockCount > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-[#fef2f2] border border-red-200 overflow-hidden"
        >
          <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() =>
                role === "owner" && actionableLowItems.length > 0
                  ? setShowLowDecisionList((prev) => !prev)
                  : onNavigateInventory("low")
              }
              className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer group"
            >
              <span className="w-8 h-8 rounded-lg bg-[#dc2626] text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[18px]">
                  notification_important
                </span>
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-bold text-[#991b1b] group-hover:underline tabular-nums">
                  สินค้าใกล้หมด {lowStockCount.toLocaleString()} รายการ
                  {outOfStockCount > 0
                    ? ` (หมด ${outOfStockCount.toLocaleString()})`
                    : ""}
                  {noRestockItems.length > 0
                    ? ` · ไม่เติม/แนะนำลบ ${noRestockItems.length}`
                    : ""}
                  {waitingRestockCount > 0
                    ? ` · รอเติมแล้ว ${waitingRestockCount}`
                    : ""}
                </p>
                <p className="text-[11px] text-[#b91c1c]/85">
                  {role === "owner" && noRestockItems.length > 0
                    ? `มี ${noRestockItems.length} รายการตั้งไว้ว่า "ไม่เติม" — แนะนำลบออกจากคลังเพื่อไม่กินพื้นที่ข้อมูล${
                        undecidedLowItems.length > 0
                          ? ` และอีก ${undecidedLowItems.length} รายการรอเลือกรอเติม/ไม่เติม`
                          : ""
                      }`
                    : role === "owner" && undecidedLowItems.length > 0
                      ? `มี ${undecidedLowItems.length} รายการรอเจ้าของเลือกว่า "รอเติม" หรือ "ไม่เติม" (สินค้ามาแค่รอบเดียว)`
                      : "แตะเพื่อเปิดดูเฉพาะสินค้าสต็อกต่ำในหน้าคลังสินค้า"}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0 flex-wrap">
              {role === "owner" && actionableLowItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowLowDecisionList((prev) => !prev)}
                  className="flex-1 sm:flex-initial h-9 sm:h-8 px-3 rounded-lg bg-white hover:bg-red-50 border border-red-300 text-[#991b1b] text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>
                    {showLowDecisionList
                      ? "ซ่อนรายการ"
                      : noRestockItems.length > 0
                        ? `จัดการรอเติม / ลบออก (${actionableLowItems.length})`
                        : `เลือกรอเติม / ไม่เติม (${undecidedLowItems.length})`}
                  </span>
                  <span className="material-symbols-outlined text-[16px]">
                    {showLowDecisionList ? "expand_less" : "expand_more"}
                  </span>
                </button>
              )}
              {onOpenStockIn && (
                <button
                  type="button"
                  onClick={() => onOpenStockIn("single")}
                  className="h-9 sm:h-8 px-3 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-[#b91c1c] text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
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
                className="h-9 sm:h-8 px-3 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] text-white text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>ไปคลังสินค้า</span>
                <span className="material-symbols-outlined text-[15px]">
                  arrow_forward
                </span>
              </button>
            </div>
          </div>

          {/* Expandable Owner Decision & Storage Cleanup List */}
          {role === "owner" &&
            showLowDecisionList &&
            actionableLowItems.length > 0 && (
              <div className="px-3.5 pb-3 pt-2 border-t border-red-200/80 bg-white/80 flex flex-col gap-2">
                <div className="flex flex-col gap-1.5 max-h-72 overflow-y-auto">
                  {actionableLowItems.slice(0, 12).map((item) => {
                    const isNoRestock = item.restockStatus === "no_restock";
                    const isConfirming = confirmDeleteLowId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-lg px-3 py-2 flex flex-col gap-1.5 border ${
                          isNoRestock
                            ? "bg-[#fef2f2]/85 border-error/35"
                            : "bg-white border-red-200/70"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onSelectProductForEdit(item)}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <p className="text-[12.5px] font-bold text-on-surface truncate">
                              {item.name}
                            </p>
                            <p className="text-[11px] text-on-surface-variant tabular-nums">
                              {item.sku} ·{" "}
                              {item.stock <= 0 ? (
                                <span className="font-bold text-error">
                                  หมดสต็อก
                                </span>
                              ) : (
                                <>
                                  เหลือ{" "}
                                  <span className="font-bold text-error">
                                    {item.stock}
                                  </span>{" "}
                                  / ขั้นต่ำ {item.lowThreshold} ชิ้น
                                </>
                              )}
                              {isNoRestock ? " · ไม่เติม (มาแค่รอบเดียว)" : ""}
                            </p>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {isNoRestock ? (
                              isConfirming ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmDeleteLowId(null);
                                      onDeleteProduct(item.id);
                                    }}
                                    className="h-8 px-2.5 rounded-lg bg-error text-on-error text-[11.5px] font-bold cursor-pointer"
                                  >
                                    ยืนยันลบออก
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteLowId(null)}
                                    className="h-8 px-2 rounded-lg bg-surface-container text-on-surface-variant text-[11.5px] font-semibold cursor-pointer"
                                  >
                                    ยกเลิก
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteLowId(item.id)}
                                    className="h-8 px-2.5 rounded-lg bg-error hover:bg-error/90 text-on-error text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">
                                      delete_outline
                                    </span>
                                    <span>ลบออกจากคลัง</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onMarkProductWaitingRestock?.(item.id)
                                    }
                                    className="h-8 px-2 rounded-lg bg-white hover:bg-[#ebf6ff] border border-outline-variant/60 text-on-surface-variant text-[11px] font-semibold cursor-pointer"
                                  >
                                    รอเติม
                                  </button>
                                </>
                              )
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onMarkProductWaitingRestock?.(item.id)
                                  }
                                  className="h-8 px-2.5 rounded-lg bg-[#ebf6ff] hover:bg-[#d8edff] border border-[#8ac5ff] text-[#144a8c] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    schedule
                                  </span>
                                  <span>รอเติม</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onMarkProductNoRestock?.(item.id)
                                  }
                                  className="h-8 px-2.5 rounded-lg bg-white hover:bg-error-container/50 border border-error/45 text-error text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    block
                                  </span>
                                  <span>ไม่เติม</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        {isNoRestock && (
                          <p className="text-[11px] font-semibold text-error bg-white/80 rounded-md px-2.5 py-1 border border-error/20">
                            แจ้งเตือนเจ้าของร้าน: สินค้านี้ไม่เติมสต็อก แนะนำลบออกจากคลังสินค้าเพื่อไม่กินพื้นที่ข้อมูลเยอะไป
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {actionableLowItems.length > 12 && (
                  <button
                    type="button"
                    onClick={() => onNavigateInventory("low")}
                    className="self-end text-[11.5px] font-bold text-[#991b1b] hover:underline cursor-pointer"
                  >
                    ดูอีก {actionableLowItems.length - 12} รายการในหน้าคลังสินค้า →
                  </button>
                )}
              </div>
            )}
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
