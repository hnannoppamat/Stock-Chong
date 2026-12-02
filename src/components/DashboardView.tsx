import { useEffect, useState } from "react";
import {
  Order,
  OrderStatus,
  ProductItem,
  RoleMode,
} from "../types";
import { LiveConnectionStatus } from "../utils/liveSync";
import { PushPermissionState } from "../utils/pushNotifications";
import { DailySalesRevenueChart } from "./DailySalesRevenueChart";
import { DashboardOverviewWidgets } from "./DashboardOverviewWidgets";
import { OverdueOrdersWidget } from "./OverdueOrdersWidget";
import { ResilientImage } from "./ResilientImage";

interface DashboardViewProps {
  role: RoleMode;
  products: ProductItem[];
  orders: Order[];
  categories: string[];
  lastSyncedLabel: string;
  liveStatus: LiveConnectionStatus;
  cloudStatus: "connected" | "connecting" | "local";
  onlineDevicesCount: number;
  liveLatencyMs: number | null;
  onOpenMultiDevice: () => void;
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
  onOpenShareShopLink?: () => void;
  onDeleteOrder: (orderId: string) => void;
  onDeleteProduct: (productId: string) => void;
  pushPermission: PushPermissionState;
  pushEnabled: boolean;
  onEnableOrTogglePush: () => void;
  onSendLowStockPushNow: () => void;
}

export function DashboardView({
  role,
  products,
  orders,
  categories,
  lastSyncedLabel,
  liveStatus,
  cloudStatus,
  onlineDevicesCount,
  liveLatencyMs,
  onOpenMultiDevice,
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
  onOpenShareShopLink,
  onDeleteOrder,
  onDeleteProduct,
  pushPermission,
  pushEnabled,
  onEnableOrTogglePush,
  onSendLowStockPushNow,
}: DashboardViewProps) {
  const [syncing, setSyncing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandLowStockBanner, setExpandLowStockBanner] = useState(false);

  // Update overdue order timers periodically while visible
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const totalUnits = products.reduce((sum, p) => sum + p.stock, 0);
  const lowStockItems = products
    .filter((p) => p.stock < p.lowThreshold)
    .sort((a, b) => {
      const ratioA = a.lowThreshold > 0 ? a.stock / a.lowThreshold : 0;
      const ratioB = b.lowThreshold > 0 ? b.stock / b.lowThreshold : 0;
      return ratioA - ratioB;
    });

  const handleSyncClick = () => {
    setSyncing(true);
    onSyncNow();
    setTimeout(() => setSyncing(false), 600);
  };

  const isRealtimeActive =
    liveStatus === "connected" || cloudStatus === "connected";

  const outOfStockCount = lowStockItems.filter((p) => p.stock <= 0).length;
  const nearLowCount = lowStockItems.length - outOfStockCount;
  const visibleBannerItems = expandLowStockBanner
    ? lowStockItems
    : lowStockItems.slice(0, 4);

  return (
    <div className="flex flex-col w-full gap-5 pb-24">
      {/* Prominent Red Low-Stock Alert Banner (First thing visible on Home when stock < Low Threshold) */}
      {lowStockItems.length > 0 && (
        <section
          role="alert"
          aria-live="polite"
          className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#dc2626] via-[#c81e1e] to-[#991b1b] text-white shadow-lg shadow-red-600/20 border border-red-400/45 p-4 sm:p-5 flex flex-col gap-3.5"
        >
          {/* Header Row */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="relative w-11 h-11 rounded-xl bg-white/18 border border-white/25 flex items-center justify-center shrink-0">
                <span className="animate-ping absolute inline-flex h-8 w-8 rounded-full bg-white/30" />
                <span className="material-symbols-outlined text-[24px] material-symbols-filled relative">
                  notification_important
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md bg-white text-[#b91c1c] text-[11px] font-extrabold tracking-wide uppercase">
                    แจ้งเตือนสต็อกต่ำ
                  </span>
                  {outOfStockCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-black/30 text-white text-[11px] font-bold tabular-nums">
                      หมดสต็อกแล้ว {outOfStockCount} รายการ
                    </span>
                  )}
                  {nearLowCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-white/15 text-white text-[11px] font-semibold tabular-nums">
                      ต่ำกว่าเกณฑ์ {nearLowCount} รายการ
                    </span>
                  )}
                </div>
                <h2 className="text-[16px] sm:text-[18px] font-extrabold tracking-tight mt-1 leading-snug">
                  มีสินค้าต่ำกว่าเกณฑ์ต่ำสุด {lowStockItems.length} รายการ — กรุณาสั่งซื้อเพิ่มด่วน!
                </h2>
                <p className="text-[12px] text-white/85 mt-0.5">
                  สินค้าด้านล่างมีจำนวนคงเหลือน้อยกว่าเกณฑ์ขั้นต่ำ (Low Threshold) แตะรายการเพื่อเติมสต็อกหรือดูทั้งหมดในหน้าคลังสินค้า
                </p>
              </div>
            </div>

            {/* Banner Action Buttons + Push Notification Control */}
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {pushPermission !== "unsupported" && (
                pushPermission === "granted" && pushEnabled ? (
                  <div className="flex items-center gap-1 bg-white/15 border border-white/25 rounded-xl p-1">
                    <button
                      type="button"
                      onClick={onSendLowStockPushNow}
                      className="h-8 px-2.5 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[12px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        notifications_active
                      </span>
                      <span>ส่ง Push เตือนทันที</span>
                    </button>
                    <button
                      type="button"
                      onClick={onEnableOrTogglePush}
                      title="ปิดการแจ้งเตือน Push ชั่วคราว"
                      aria-label="ปิดการแจ้งเตือน Push ชั่วคราว"
                      className="h-8 w-8 rounded-lg hover:bg-white/20 text-white/90 flex items-center justify-center cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        notifications_off
                      </span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onEnableOrTogglePush}
                    className="h-10 px-3 rounded-xl bg-white/18 hover:bg-white/28 border border-white/30 text-white text-[12.5px] font-bold flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {pushPermission === "denied"
                        ? "notifications_paused"
                        : "add_alert"}
                    </span>
                    <span>
                      {pushPermission === "denied"
                        ? "Push ถูกบล็อกในเบราว์เซอร์"
                        : "เปิดแจ้งเตือน Push"}
                    </span>
                  </button>
                )
              )}

              {onOpenStockIn && (
                <button
                  type="button"
                  onClick={() => onOpenStockIn("single")}
                  className="h-10 px-3.5 rounded-xl bg-white text-[#b91c1c] hover:bg-red-50 text-[12.5px] font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer active:scale-95 transition-all whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    move_to_inbox
                  </span>
                  <span>รับของเข้าคลัง</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onNavigateInventory("low")}
                className="h-10 px-3.5 rounded-xl bg-black/25 hover:bg-black/35 border border-white/20 text-white text-[12.5px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all whitespace-nowrap"
              >
                <span>ดูทั้งหมด ({lowStockItems.length})</span>
                <span className="material-symbols-outlined text-[16px]">
                  arrow_forward
                </span>
              </button>
            </div>
          </div>

          {/* Urgent Reorder Product Mini-Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {visibleBannerItems.map((item) => {
              const isOut = item.stock <= 0;
              const deficit = Math.max(1, item.lowThreshold - item.stock);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectProductForEdit(item)}
                  className="text-left rounded-xl bg-white/95 hover:bg-white text-[#1f1a1c] p-2.5 flex items-center gap-2.5 shadow-xs transition-all hover:shadow-md active:scale-[0.99] cursor-pointer"
                >
                  <div className="relative w-11 h-11 rounded-lg overflow-hidden bg-red-50 border border-red-200 shrink-0">
                    <ResilientImage
                      src={item.imageUrl}
                      alt={item.name}
                      className="w-full h-full object-cover"
                    />
                    {isOut && (
                      <span className="absolute inset-x-0 bottom-0 bg-[#dc2626] text-white text-[9px] font-extrabold text-center py-0.5 leading-none">
                        หมด!
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-mono font-bold text-[#b91c1c] truncate">
                        {item.sku}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold tabular-nums shrink-0 ${
                          isOut
                            ? "bg-[#dc2626] text-white"
                            : "bg-red-100 text-[#b91c1c]"
                        }`}
                      >
                        เหลือ {item.stock}/{item.lowThreshold}
                      </span>
                    </div>
                    <p className="text-[12.5px] font-bold text-[#1f1a1c] truncate mt-0.5">
                      {item.name}
                    </p>
                    <p className="text-[10.5px] font-semibold text-[#b91c1c] tabular-nums mt-0.5">
                      ควรสั่งเพิ่มอย่างน้อย +{deficit} ชิ้น
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {lowStockItems.length > 4 && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setExpandLowStockBanner((prev) => !prev)}
                className="h-8 px-3.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white text-[12px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">
                  {expandLowStockBanner ? "expand_less" : "expand_more"}
                </span>
                <span>
                  {expandLowStockBanner
                    ? "ย่อรายการสินค้าใกล้หมด"
                    : `แสดงเพิ่มอีก ${lowStockItems.length - 4} รายการที่ต้องสั่งซื้อ`}
                </span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Top Dashboard Quick Actions & Real-Time Store Snapshot Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        <div className="lg:col-span-4 flex items-stretch gap-2">
          <button
            type="button"
            onClick={onQuickCreateOrder}
            className="flex-1 h-12 px-4 rounded-xl bg-primary text-on-primary shadow-sm flex items-center justify-center gap-1.5 font-semibold text-[14px] transition-transform active:scale-95 hover:bg-primary-dim cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[20px]">
              add_shopping_cart
            </span>
            <span>+ สร้างออเดอร์ใหม่</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateInventory("all")}
            className="h-12 px-3.5 rounded-xl bg-tertiary-container border border-tertiary/35 text-on-tertiary-container hover:bg-tertiary-fixed-dim/65 shadow-xs flex items-center justify-center gap-1.5 font-semibold text-[13px] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span className="material-symbols-outlined text-[19px]">
              inventory_2
            </span>
            <span>คลังสินค้า</span>
          </button>
          {onOpenShareShopLink && (
            <button
              type="button"
              onClick={onOpenShareShopLink}
              title="แชร์ลิงก์ให้ลูกค้ากดสั่งซื้อเฉพาะสินค้าในคลัง"
              className="h-12 px-3 rounded-xl bg-[#e3f2ff] hover:bg-[#d1eaff] border border-[#9fd0ff] text-[#1755a3] shadow-xs flex items-center justify-center gap-1 font-semibold text-[13px] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-[19px]">
                storefront
              </span>
              <span className="hidden sm:inline">ลิงก์สั่งซื้อ</span>
            </button>
          )}
        </div>

        <div className="lg:col-span-8 bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0">
            <div className="min-w-0">
              <p className="text-[11px] text-on-surface-variant">
                สต็อกรวมทั้งร้าน
              </p>
              <p className="text-[15px] font-bold text-on-surface tabular-nums">
                {totalUnits.toLocaleString()} ชิ้น · {products.length} รายการ ·{" "}
                {categories.length} หมวด
              </p>
            </div>
            <div className="h-7 w-px bg-surface-container hidden sm:block" />
            <button
              type="button"
              onClick={onOpenMultiDevice}
              className="min-w-0 hidden sm:flex flex-col text-left cursor-pointer group"
            >
              <span className="text-[11px] text-on-surface-variant inline-flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isRealtimeActive
                      ? "bg-[#16a34a] animate-pulse"
                      : "bg-outline-variant"
                  }`}
                />
                <span>
                  {cloudStatus === "connected"
                    ? "เรียลไทม์ + ซิงก์คลาวด์"
                    : liveStatus === "connected"
                      ? `ซิงก์สดหลายเครื่อง (${onlineDevicesCount} เครื่อง)`
                      : "กำลังเชื่อมต่อเรียลไทม์..."}
                </span>
              </span>
              <span className="text-[12px] font-semibold text-primary group-hover:underline tabular-nums truncate">
                อัปเดต {lastSyncedLabel}
                {liveLatencyMs !== null && liveStatus === "connected"
                  ? ` · ${liveLatencyMs}ms`
                  : ""}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleSyncClick}
            className="shrink-0 h-9 px-3 rounded-lg bg-secondary-container hover:bg-secondary-fixed-dim/75 border border-secondary/30 text-on-secondary-container text-[12px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
          >
            <span
              className={`material-symbols-outlined text-[15px] ${
                syncing ? "animate-spin" : ""
              }`}
            >
              sync
            </span>
            <span>ซิงก์สดทันที</span>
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

      {/* Interactive Order Status Summary & Stock Alert Widgets */}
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

      {/* Floating Quick Action Button */}
      <div className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-40 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onNavigateInventory("all")}
          className="h-11 px-3.5 rounded-full bg-surface-container-lowest text-primary border border-outline-variant shadow-lg flex items-center gap-1 text-[12px] font-semibold transition-transform active:scale-95 hover:bg-surface-container-low cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">
            inventory_2
          </span>
          <span>คลังสินค้า</span>
        </button>
      </div>
    </div>
  );
}
