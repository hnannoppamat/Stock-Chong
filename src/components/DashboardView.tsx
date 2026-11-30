import { useEffect, useState } from "react";
import {
  LiveActivityEvent,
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
  liveEvents: LiveActivityEvent[];
  onOpenMultiDevice: () => void;
  onSyncNow: () => void;
  onQuickCreateOrder: () => void;
  onQuickCreateOrderForProduct: (product: ProductItem) => void;
  onNavigateInventory: (filter?: "all" | "low") => void;
  onNavigateOrdersWithTab: (tab: OrderStatus) => void;
  onNavigateAccounting: () => void;
  onOpenStockIn?: (mode?: "single" | "quick_paste") => void;
  onOpenAddProduct: () => void;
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

function formatRelativeTimeTh(ts: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 15) return "เมื่อสักครู่";
  if (diffSec < 60) return `${diffSec} วิที่แล้ว`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ชม.ที่แล้ว`;
  return new Date(ts).toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getActivityIcon(cat: LiveActivityEvent["category"]): {
  icon: string;
  boxClass: string;
} {
  switch (cat) {
    case "order":
      return {
        icon: "shopping_bag",
        boxClass: "bg-primary-fixed text-primary",
      };
    case "stock":
      return {
        icon: "inventory_2",
        boxClass: "bg-secondary-container text-on-secondary-container",
      };
    case "accounting":
      return {
        icon: "account_balance_wallet",
        boxClass: "bg-tertiary-fixed text-on-tertiary-fixed",
      };
    case "approval":
      return {
        icon: "verified_user",
        boxClass: "bg-error-container text-error",
      };
    case "cloud":
      return {
        icon: "cloud_done",
        boxClass: "bg-primary-fixed text-primary",
      };
    case "customer":
      return {
        icon: "person",
        boxClass: "bg-surface-container text-on-surface-variant",
      };
    default:
      return {
        icon: "bolt",
        boxClass: "bg-surface-container text-on-surface-variant",
      };
  }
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
  liveEvents,
  onOpenMultiDevice,
  onSyncNow,
  onQuickCreateOrder,
  onQuickCreateOrderForProduct,
  onNavigateInventory,
  onNavigateOrdersWithTab,
  onNavigateAccounting,
  onOpenStockIn,
  onOpenAddProduct,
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

  // Update relative timestamps smoothly while viewing real-time feed
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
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

  // Show priority items (low stock first, then top inventory items) as a quick snapshot
  const previewProducts = [
    ...lowStockItems,
    ...products.filter((p) => p.stock >= p.lowThreshold),
  ].slice(0, 4);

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
        onNavigateAccounting={onNavigateAccounting}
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
        onNavigateAccounting={onNavigateAccounting}
      />

      {/* Real-Time Multi-Device Activity Feed */}
      <section
        aria-label="ความเคลื่อนไหวเรียลไทม์ทุกเครื่อง"
        className="w-full"
      >
        {/* Live Activity Feed (Real WebSocket & Google Cloud Events) */}
        <div className="bg-surface-container-lowest border border-outline-variant/45 rounded-xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isRealtimeActive
                    ? "bg-[#16a34a] animate-pulse"
                    : "bg-outline-variant"
                }`}
              />
              <div className="min-w-0">
                <h2 className="text-[15px] font-bold text-on-surface tracking-tight truncate">
                  ความเคลื่อนไหวสดทุกเครื่อง (Real-Time)
                </h2>
                <p className="text-[11px] text-on-surface-variant tabular-nums">
                  เชื่อมต่อ {onlineDevicesCount} เครื่อง
                  {cloudStatus === "connected"
                    ? " · ซิงก์คลาวด์อัตโนมัติ"
                    : " · อัปเดตทันทีผ่าน WebSocket"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenMultiDevice}
              className="h-8 px-2.5 rounded-lg bg-[#ffe6cc] hover:bg-[#ffd9b3] border border-[#f5b37a] text-[#8f3b00] text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <span className="material-symbols-outlined text-[15px]">
                devices
              </span>
              <span>จัดการเครื่อง</span>
            </button>
          </div>

          {liveEvents.length === 0 ? (
            <div className="rounded-lg bg-surface-container-low/65 px-4 py-5 text-center flex flex-col items-center gap-1">
              <span className="material-symbols-outlined text-[22px] text-primary">
                sensors
              </span>
              <p className="text-[13px] font-semibold text-on-surface">
                พร้อมรับข้อมูลเรียลไทม์แล้ว
              </p>
              <p className="text-[11px] text-on-surface-variant">
                เมื่อมีการสร้างออเดอร์ แพ็คของ ปรับสต็อก หรือบันทึกบัญชีจากเครื่องใดก็ตาม รายการจะเด้งขึ้นที่นี่ทันที
              </p>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-surface-container max-h-[210px] overflow-y-auto pr-1">
              {liveEvents.slice(0, 8).map((ev) => {
                const meta = getActivityIcon(ev.category);
                return (
                  <div
                    key={ev.id}
                    className="py-2 first:pt-0.5 last:pb-0.5 flex items-center gap-2.5"
                  >
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${meta.boxClass}`}
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        {meta.icon}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-medium text-on-surface truncate">
                        {ev.summary}
                      </p>
                      <p className="text-[10px] text-on-surface-variant truncate">
                        {ev.deviceName}
                        {ev.source === "cloud" ? " · Cloud" : " · Live"}
                      </p>
                    </div>
                    <span className="text-[10px] font-semibold text-on-surface-variant tabular-nums whitespace-nowrap shrink-0">
                      {formatRelativeTimeTh(ev.timestamp, nowMs)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Quick Warehouse Preview Section with Direct Link to Dedicated Inventory Page */}
      <section className="flex flex-col gap-3 pt-2 border-t border-outline-variant/35">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-[16px] font-bold text-on-surface tracking-tight">
              ภาพรวมสินค้าในคลังล่าสุด
            </h2>
            <p className="text-[12px] text-on-surface-variant tabular-nums">
              ทั้งหมด {products.length} รายการ ({totalUnits.toLocaleString()}{" "}
              ชิ้น)
              {lowStockItems.length > 0
                ? ` · ต้องสั่งเติม ${lowStockItems.length} รายการ`
                : " · สต็อกทุกรายการอยู่ในเกณฑ์ปกติ"}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenAddProduct}
              className="h-9 px-3 rounded-lg bg-secondary-container/85 border border-secondary/30 text-on-secondary-container hover:bg-secondary-container text-[12px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">
                add
              </span>
              <span>เพิ่มสินค้า</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateInventory("all")}
              className="h-9 px-3.5 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>ไปหน้าคลังสินค้าทั้งหมด</span>
              <span className="material-symbols-outlined text-[16px]">
                arrow_forward
              </span>
            </button>
          </div>
        </div>

        {previewProducts.length === 0 ? (
          <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-8 text-center flex flex-col items-center gap-2">
            <span className="material-symbols-outlined text-[32px] text-on-surface-variant">
              inventory_2
            </span>
            <p className="text-[14px] font-semibold text-on-surface">
              ยังไม่มีสินค้าในคลัง
            </p>
            <button
              type="button"
              onClick={onOpenAddProduct}
              className="mt-1 h-9 px-4 rounded-lg bg-primary text-on-primary text-[12px] font-semibold cursor-pointer"
            >
              + เพิ่มสินค้าชิ้นแรก
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {previewProducts.map((product) => {
              const isLow = product.stock < product.lowThreshold;
              const isOut = product.stock <= 0;
              return (
                <article
                  key={product.id}
                  onClick={() => onSelectProductForEdit(product)}
                  className={`bg-surface-container-lowest rounded-xl p-3.5 flex items-center gap-3 transition-all cursor-pointer ${
                    isLow
                      ? "border border-primary/60 hover:shadow-md"
                      : "border border-outline-variant/40 hover:shadow-sm"
                  }`}
                >
                  <ResilientImage
                    src={product.imageUrl}
                    alt={product.name}
                    className="w-14 h-14 rounded-lg object-cover bg-surface-container shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-[14px] font-semibold text-on-surface truncate">
                      {product.name}
                    </p>
                    <p className="text-[11px] text-on-surface-variant tabular-nums truncate mt-0.5">
                      {product.sku} · {product.category}
                    </p>
                    <div className="flex items-center gap-2 mt-1 text-[12px] tabular-nums">
                      <span
                        className={`font-bold ${
                          isOut
                            ? "text-error"
                            : isLow
                              ? "text-primary"
                              : "text-secondary"
                        }`}
                      >
                        คงเหลือ {product.stock} ชิ้น
                      </span>
                      <span className="text-on-surface-variant text-[11px]">
                        / ขั้นต่ำ {product.lowThreshold}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[14px] font-bold text-primary tabular-nums">
                      ฿{product.sellPriceThb.toLocaleString()}
                    </p>
                    <span className="text-[11px] text-on-surface-variant">
                      แตะแก้ไข
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Floating Quick Action Buttons */}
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

        {role === "owner" && (
          <button
            type="button"
            onClick={onNavigateAccounting}
            className="h-11 px-4 rounded-full bg-primary text-on-primary shadow-xl flex items-center gap-1.5 text-[12px] font-semibold transition-transform active:scale-95 hover:bg-primary-dim cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              account_balance_wallet
            </span>
            <span>ระบบบัญชี</span>
          </button>
        )}
      </div>
    </div>
  );
}
