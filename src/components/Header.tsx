import { memo, useState, useRef, useEffect } from "react";
import {
  AppNotification,
  ProductItem,
  RoleMode,
  TabId,
} from "../types";
import { STORE_BRAND_NAME } from "../utils/i18n";
import { getProxiedImageUrl, getThumbnailImageUrl } from "../utils/image";

interface HeaderProps {
  role: RoleMode;
  ownerName?: string;
  storeLogoUrl?: string;
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  onEnterStaffMode: () => void;
  onOpenOwnerLogin: () => void;
  lowStockProducts: ProductItem[];
  onSelectLowStockProduct: (product: ProductItem) => void;
  onMarkProductWaitingRestock?: (productId: string) => void;
  onMarkProductNoRestock?: (productId: string) => void;
  onDeleteLowStockProduct?: (productId: string) => void;
  notifications: AppNotification[];
  onMarkAllRead: () => void;
  onDeleteNotification: (notiId: string) => void;
  onClearAllNotifications: () => void;
  onSelectNotification: (noti: AppNotification) => void;
  cloudStatus: "connected" | "connecting" | "local";
  cloudUserEmail?: string | null;
  cloudUserName?: string | null;
  onCloudSyncClick: () => void;
  onDisconnectCloud?: () => void;
  onSyncAllToCloud?: () => void;
  onExportStoreBackupJson?: () => void;
  isSyncingCloudAll?: boolean;
  isStandalone?: boolean;
  onInstallApp?: () => void;
  pendingOrdersCount: number;
  readyToShipOrdersCount: number;
  pendingApprovalsCount: number;
  onJumpToOrdersTab: (tab: "pending" | "ready_to_ship") => void;
  soundEnabled: boolean;
  remindReadyToShip: boolean;
  onToggleSound: () => void;
  onToggleRemindReadyToShip: () => void;
  onTestSound: () => void;
  onOpenShareShopLink?: () => void;
  shopEnabled?: boolean;
}

export const Header = memo(function Header({
  role,
  storeLogoUrl,
  activeTab,
  onTabChange,
  onEnterStaffMode,
  onOpenOwnerLogin,
  lowStockProducts,
  onSelectLowStockProduct,
  onMarkProductWaitingRestock,
  onMarkProductNoRestock,
  onDeleteLowStockProduct,
  notifications,
  onMarkAllRead,
  onDeleteNotification,
  onClearAllNotifications,
  onSelectNotification,
  cloudStatus,
  cloudUserEmail,
  cloudUserName,
  onCloudSyncClick,
  onDisconnectCloud,
  onSyncAllToCloud,
  onExportStoreBackupJson,
  isSyncingCloudAll = false,
  pendingOrdersCount,
  readyToShipOrdersCount,
  pendingApprovalsCount,
  onJumpToOrdersTab,
  soundEnabled,
  remindReadyToShip,
  onToggleSound,
  onToggleRemindReadyToShip,
  onTestSound,
  onOpenShareShopLink,
  shopEnabled = true,
}: HeaderProps) {
  const [openNoti, setOpenNoti] = useState(false);
  const [openAccount, setOpenAccount] = useState(false);
  const [confirmDeleteLowId, setConfirmDeleteLowId] = useState<string | null>(
    null
  );
  const popoverRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const noRestockLowProducts = lowStockProducts.filter(
    (p) => p.restockStatus === "no_restock"
  );
  const undecidedLowStockProducts = lowStockProducts.filter(
    (p) =>
      p.restockStatus !== "waiting_restock" && p.restockStatus !== "no_restock"
  );
  const sortedLowStockProducts = [
    ...noRestockLowProducts,
    ...undecidedLowStockProducts,
    ...lowStockProducts.filter((p) => p.restockStatus === "waiting_restock"),
  ];
  const totalAlertCount =
    unreadCount +
    undecidedLowStockProducts.length +
    noRestockLowProducts.length;

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpenNoti(false);
        setOpenAccount(false);
      }
    }
    if (openNoti || openAccount) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [openNoti, openAccount]);

  const navItems: {
    id: TabId;
    label: string;
    icon: string;
    badge?: number;
    badgeTitle?: string;
    isAlertBadge?: boolean;
  }[] = [
    {
      id: "dashboard",
      label: "แดชบอร์ด",
      icon: "dashboard",
    },
    {
      id: "inventory",
      label: "คลังสินค้า",
      icon: "inventory_2",
      badge: lowStockProducts.length > 0 ? lowStockProducts.length : undefined,
      badgeTitle:
        lowStockProducts.length > 0
          ? `สินค้าใกล้หมด ${lowStockProducts.length} รายการ`
          : undefined,
    },
    {
      id: "orders",
      label: "ออเดอร์",
      icon: "receipt_long",
      badge: pendingOrdersCount > 0 ? pendingOrdersCount : undefined,
      badgeTitle:
        pendingOrdersCount > 0
          ? `ออเดอร์รอดำเนินการ ${pendingOrdersCount} รายการ`
          : undefined,
      isAlertBadge: pendingOrdersCount > 0,
    },
    { id: "customers", label: "ลูกค้า", icon: "group" },
    { id: "attendance", label: "เช็คอิน", icon: "how_to_reg" },
    {
      id: "settings",
      label: "ตั้งค่า",
      icon: "settings",
      badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
      badgeTitle:
        pendingApprovalsCount > 0
          ? `คำขออนุมัติ ${pendingApprovalsCount} รายการ`
          : undefined,
    },
  ];

  const renderNavButton = (item: (typeof navItems)[number], fullWidth = false) => {
    const isActive =
      activeTab === item.id ||
      (item.id === "inventory" && activeTab === "stock-history");
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onTabChange(item.id)}
        className={`${
          fullWidth ? "justify-center px-2" : "px-2.5"
        } py-1.5 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
          isActive
            ? "bg-surface-container-lowest text-primary shadow-sm font-semibold"
            : "text-on-surface-variant hover:text-on-surface"
        }`}
      >
        <span
          className={`material-symbols-outlined text-[17px] shrink-0 ${
            isActive ? "material-symbols-filled" : ""
          }`}
        >
          {item.icon}
        </span>
        <span className="truncate">{item.label}</span>
        {item.badge !== undefined && (
          <span
            title={item.badgeTitle}
            className={`min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums shrink-0 ${
              item.isAlertBadge
                ? "bg-error text-on-error"
                : "bg-secondary-container text-on-secondary-container border border-secondary/30"
            }`}
          >
            {item.badge > 99 ? "99+" : item.badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <header className="sticky top-0 z-50 bg-white border-b border-outline-variant pt-safe select-none">
      <div
        className="h-[3px] w-full bg-[linear-gradient(90deg,#ff8fb8_0%,#ffb07c_25%,#ffe37a_50%,#85ccff_75%,#7ce0b5_100%)]"
        aria-hidden="true"
      />
      <div className="h-14 xl:h-16 max-w-7xl mx-auto px-2.5 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-2">
        {/* Store Logo + Brand Name — single line, clean and never overlapping right actions */}
        <div className="flex items-center min-w-0 flex-1 xl:flex-initial">
          <button
            type="button"
            onClick={() => onTabChange("dashboard")}
            className="flex items-center gap-1.5 sm:gap-2 text-left leading-none cursor-pointer active:opacity-80 min-w-0 max-w-full"
            aria-label={STORE_BRAND_NAME}
          >
            <img
              src={getThumbnailImageUrl(storeLogoUrl) || "/icon.svg"}
              alt={STORE_BRAND_NAME}
              width={32}
              height={32}
              decoding="async"
              onError={(e) => {
                const target = e.currentTarget;
                const proxied = getProxiedImageUrl(getThumbnailImageUrl(storeLogoUrl));
                if (proxied && !target.dataset.proxyTried) {
                  target.dataset.proxyTried = "1";
                  target.src = proxied;
                  return;
                }
                if (!target.src.endsWith("/icon.svg")) {
                  target.src = "/icon.svg";
                }
              }}
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-cover border border-outline-variant/45 bg-white shadow-2xs shrink-0"
            />
            <span className="flex items-baseline gap-1 min-w-0 truncate">
              <span className="text-[12.5px] sm:text-[15px] font-extrabold text-primary tracking-tight whitespace-nowrap shrink-0">
                ร้านจง
              </span>
              <span className="text-[11px] sm:text-[13.5px] font-bold text-on-surface-variant tracking-tight whitespace-nowrap truncate">
                Dénew Bag Store
              </span>
            </span>
          </button>
        </div>

        {/* Wide Desktop (xl+) inline navigation — single spacious row with zero overlap */}
        <nav
          aria-label="เมนูหลัก"
          className="hidden xl:flex items-center gap-1 bg-tertiary-fixed/85 border border-tertiary/20 p-1 rounded-xl shrink-0"
        >
          {navItems.map((item) => renderNavButton(item, false))}
        </nav>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 relative" ref={popoverRef}>
          {/* Single Customer Shop Link Button in Top Bar */}
          {onOpenShareShopLink && (
            <button
              type="button"
              onClick={onOpenShareShopLink}
              aria-label="ลิงก์สั่งซื้อลูกค้า"
              title="แชร์ลิงก์ให้ลูกค้าสั่งซื้อสินค้า"
              className="relative h-8 w-8 sm:w-auto sm:h-9 sm:px-2.5 rounded-full bg-[#e3f2ff] hover:bg-[#d1eaff] text-[#1755a3] border border-[#9fd0ff] flex items-center justify-center gap-1 transition-colors shrink-0 cursor-pointer active:scale-95 text-[11px] font-bold"
            >
              <span className="material-symbols-outlined text-[16px]">
                storefront
              </span>
              <span className="hidden sm:inline whitespace-nowrap">ลิงก์ลูกค้า</span>
              <span
                className={`absolute -top-0.5 -right-0.5 sm:static w-2 h-2 sm:w-1.5 sm:h-1.5 rounded-full shrink-0 ring-2 ring-white sm:ring-0 ${
                  shopEnabled ? "bg-[#16a34a]" : "bg-outline-variant"
                }`}
              />
            </button>
          )}

          {/* Subtle Cloud Sync Icon Symbol */}
          <button
            type="button"
            onClick={onCloudSyncClick}
            aria-label={
              isSyncingCloudAll || cloudStatus === "connecting"
                ? "กำลังซิงค์ข้อมูล"
                : cloudStatus === "connected"
                  ? "ซิงค์ข้อมูลคลาวด์แล้ว — แตะเพื่อรีเฟรช"
                  : "รีเฟรชการซิงค์ข้อมูล"
            }
            title={
              isSyncingCloudAll || cloudStatus === "connecting"
                ? "กำลังซิงค์ข้อมูล..."
                : cloudStatus === "connected"
                  ? `ซิงค์ข้อมูลแล้ว (${cloudUserEmail || STORE_BRAND_NAME})`
                  : "แตะเพื่อซิงค์ข้อมูล"
            }
            className="flex relative w-8 h-8 sm:w-9 sm:h-9 rounded-full items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container/70 transition-colors shrink-0 cursor-pointer active:scale-95"
          >
            <span
              className={`material-symbols-outlined text-[19px] ${
                isSyncingCloudAll || cloudStatus === "connecting"
                  ? "animate-spin text-primary"
                  : cloudStatus === "connected"
                    ? "text-[#16a34a]"
                    : "text-on-surface-variant"
              }`}
            >
              {isSyncingCloudAll || cloudStatus === "connecting"
                ? "sync"
                : cloudStatus === "connected"
                  ? "cloud_done"
                  : "cloud_sync"}
            </span>
            <span
              className={`absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${
                isSyncingCloudAll || cloudStatus === "connecting"
                  ? "bg-amber-500"
                  : cloudStatus === "connected"
                    ? "bg-[#16a34a]"
                    : "bg-outline-variant"
              }`}
            />
          </button>

          {/* Staff / Owner Mode Button */}
          {role === "owner" ? (
            <button
              type="button"
              onClick={onEnterStaffMode}
              aria-label="โหมดเจ้าของร้าน — แตะเพื่อสลับเป็นพนักงาน"
              title="โหมดเจ้าของร้าน (แตะเพื่อสลับเป็นโหมดพนักงาน)"
              className="h-8 sm:h-9 px-2 sm:px-2.5 rounded-full bg-primary-fixed text-on-primary-fixed hover:bg-primary hover:text-on-primary flex items-center justify-center gap-1 transition-colors shrink-0 cursor-pointer active:scale-95 text-[10.5px] sm:text-[11px] font-bold whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[15px] sm:text-[16px]">
                admin_panel_settings
              </span>
              <span className="sm:hidden">เจ้าของ</span>
              <span className="hidden sm:inline">เจ้าของร้าน</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenOwnerLogin}
              aria-label="โหมดพนักงาน — แตะเพื่อเข้าเจ้าของร้าน"
              title="โหมดพนักงาน (แตะเพื่อเข้าโหมดเจ้าของร้าน)"
              className="h-8 sm:h-9 px-2 sm:px-2.5 rounded-full bg-secondary-container text-on-secondary-container hover:bg-secondary hover:text-on-secondary flex items-center justify-center gap-1 transition-colors shrink-0 cursor-pointer active:scale-95 text-[10.5px] sm:text-[11px] font-bold whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[15px] sm:text-[16px]">badge</span>
              <span>พนักงาน</span>
            </button>
          )}

          {/* Sound toggle (visible xl+, also inside Notification dropdown on mobile) */}
          <button
            type="button"
            aria-label={soundEnabled ? "ปิดเสียงแจ้งเตือน" : "เปิดเสียงแจ้งเตือน"}
            title={soundEnabled ? "เสียงแจ้งเตือน: เปิดอยู่" : "เสียงแจ้งเตือน: ปิดอยู่"}
            onClick={onToggleSound}
            className={`hidden xl:flex w-9 h-9 items-center justify-center rounded-full transition-colors cursor-pointer active:scale-95 shrink-0 ${
              soundEnabled
                ? "bg-primary-fixed/55 text-primary hover:bg-primary-fixed"
                : "text-on-surface-variant/65 hover:text-on-surface hover:bg-surface-container"
            }`}
          >
            <span className="material-symbols-outlined text-[19px]">
              {soundEnabled ? "volume_up" : "volume_off"}
            </span>
          </button>

          {/* Notification Bell */}
          <button
            type="button"
            aria-label="การแจ้งเตือน"
            onClick={() => {
              setOpenAccount(false);
              setOpenNoti((prev) => !prev);
            }}
            className="relative w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-full transition-colors cursor-pointer active:scale-95 shrink-0"
          >
            <span className="material-symbols-outlined text-[21px]">notifications</span>
            {totalAlertCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[15px] h-4 px-1 rounded-full bg-error text-on-error text-[9.5px] font-bold flex items-center justify-center tabular-nums">
                {totalAlertCount}
              </span>
            )}
          </button>

          {cloudUserEmail && (
            <button
              type="button"
              aria-label="บัญชีที่เข้าสู่ระบบ"
              title={`บัญชีร้าน: ${cloudUserEmail}`}
              onClick={() => {
                setOpenNoti(false);
                setOpenAccount((prev) => !prev);
              }}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full overflow-hidden border-2 border-primary/40 hover:border-primary flex items-center justify-center bg-primary-fixed text-on-primary-fixed font-bold text-[12px] sm:text-[13px] shrink-0 transition-all active:scale-95 cursor-pointer"
            >
              <span>
                {(cloudUserName || cloudUserEmail).charAt(0).toUpperCase()}
              </span>
            </button>
          )}

          {openAccount && cloudUserEmail && (
            <div className="fixed sm:absolute right-3 sm:right-0 top-[calc(3.75rem+env(safe-area-inset-top))] sm:top-full sm:mt-2 w-[calc(100vw-1.5rem)] sm:w-76 max-w-sm max-h-[75dvh] overflow-y-auto bg-surface-container-lowest rounded-2xl sm:rounded-xl shadow-md border border-outline-variant p-3.5 z-50 space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-full overflow-hidden border border-outline-variant/60 bg-primary-fixed text-on-primary-fixed font-bold flex items-center justify-center shrink-0">
                  <span>
                    {(cloudUserName || cloudUserEmail).charAt(0).toUpperCase()}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-bold text-on-surface truncate">
                    {cloudUserName || "บัญชีร้านค้า"}
                  </p>
                  <p className="text-[11.5px] text-on-surface-variant truncate">
                    {cloudUserEmail}
                  </p>
                  <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container text-[10px] font-semibold">
                    <span className="material-symbols-outlined text-[12px]">
                      cloud_done
                    </span>
                    <span>บันทึกบน Firebase อัตโนมัติ</span>
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 pt-2 border-t border-surface-container">
                <button
                  type="button"
                  onClick={() => {
                    setOpenAccount(false);
                    onTabChange("settings");
                  }}
                  className="w-full h-9 px-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-on-surface text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px] text-primary">
                    settings
                  </span>
                  <span>เปิดหน้าตั้งค่าร้านค้า</span>
                </button>
                {onSyncAllToCloud && (
                  <button
                    type="button"
                    disabled={isSyncingCloudAll}
                    onClick={() => {
                      setOpenAccount(false);
                      onSyncAllToCloud();
                    }}
                    className="w-full h-9 px-3 rounded-xl bg-primary-fixed/60 hover:bg-primary-fixed text-on-primary-fixed text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <span
                      className={`material-symbols-outlined text-[16px] ${
                        isSyncingCloudAll ? "animate-spin" : ""
                      }`}
                    >
                      {isSyncingCloudAll ? "progress_activity" : "cloud_sync"}
                    </span>
                    <span>ซิงก์ข้อมูลทั้งหมดขึ้น Firebase</span>
                  </button>
                )}
                {role === "owner" && onExportStoreBackupJson && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenAccount(false);
                      onExportStoreBackupJson();
                    }}
                    className="w-full h-9 px-3 rounded-xl bg-secondary-container/75 hover:bg-secondary-container text-on-secondary-container text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      download
                    </span>
                    <span>สำรองข้อมูลร้านค้าทั้งหมด (JSON)</span>
                  </button>
                )}
                {onDisconnectCloud && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenAccount(false);
                      onDisconnectCloud();
                    }}
                    className="w-full h-9 px-3 rounded-xl bg-surface-container-low hover:bg-error-container hover:text-error text-on-surface text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      logout
                    </span>
                    <span>ออกจากระบบ</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {openNoti && (
            <div className="fixed sm:absolute right-3 sm:right-0 top-[calc(3.75rem+env(safe-area-inset-top))] sm:top-full sm:mt-2 w-[calc(100vw-1.5rem)] sm:w-88 max-w-md bg-surface-container-lowest rounded-2xl sm:rounded-xl shadow-md border border-outline-variant p-3 z-50">
              <div className="flex items-center justify-between pb-2 border-b border-surface-container gap-2">
                <span className="text-[14px] font-semibold text-on-surface">
                  การแจ้งเตือน ({totalAlertCount})
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
                    >
                      อ่านทั้งหมด
                    </button>
                  )}
                  {role === "owner" && notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearAllNotifications}
                      className="text-[11px] font-semibold text-error hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[13px]">
                        delete_sweep
                      </span>
                      <span>ลบทั้งหมด</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Sound Alert Control Strip for Internal Store Operations */}
              <div className="mt-2 pb-2 border-b border-surface-container flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 bg-surface-container-low/80 rounded-lg px-2.5 py-2">
                  <button
                    type="button"
                    onClick={onToggleSound}
                    className="flex items-center gap-1.5 text-[12px] font-semibold text-on-surface cursor-pointer min-w-0"
                  >
                    <span
                      className={`material-symbols-outlined text-[18px] ${
                        soundEnabled ? "text-primary" : "text-on-surface-variant"
                      }`}
                    >
                      {soundEnabled ? "notifications_active" : "notifications_off"}
                    </span>
                    <span className="truncate">
                      เสียงแจ้งเตือน: {soundEnabled ? "เปิดอยู่" : "ปิดเสียง"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={onTestSound}
                    className="h-7 px-2.5 rounded-md bg-primary-fixed/70 hover:bg-primary-fixed text-on-primary-fixed text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer active:scale-95"
                  >
                    <span className="material-symbols-outlined text-[14px]">
                      play_arrow
                    </span>
                    <span>ทดสอบเสียง</span>
                  </button>
                </div>
                {soundEnabled && (
                  <label className="flex items-center gap-2 px-1 text-[11px] text-on-surface-variant cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={remindReadyToShip}
                      onChange={onToggleRemindReadyToShip}
                      className="rounded border-outline-variant accent-primary cursor-pointer"
                    />
                    <span>เตือนซ้ำทุก 5 นาทีเมื่อมีออเดอร์ใหม่หรือรอจัดส่ง</span>
                  </label>
                )}
              </div>

              {/* Critical Store Queue Shortcuts (New Orders / Ready to Ship / Approvals) */}
              {(pendingOrdersCount > 0 ||
                readyToShipOrdersCount > 0 ||
                (role === "owner" && pendingApprovalsCount > 0)) && (
                <div className="mt-2 pb-2 border-b border-surface-container flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-primary px-1 flex items-center gap-1">
                    <span className="material-symbols-outlined text-[15px]">
                      priority_high
                    </span>
                    <span>รายการสำคัญที่รอจัดการ</span>
                  </span>
                  {pendingOrdersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToOrdersTab("pending");
                        setOpenNoti(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg bg-primary-fixed/45 hover:bg-primary-fixed/70 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-[12px] font-semibold text-on-primary-fixed flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px]">
                          add_shopping_cart
                        </span>
                        <span>ออเดอร์ใหม่รอแพ็ค ({pendingOrdersCount} รายการ)</span>
                      </span>
                      <span className="text-[11px] font-bold text-primary shrink-0">
                        เปิดดู →
                      </span>
                    </button>
                  )}
                  {readyToShipOrdersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToOrdersTab("ready_to_ship");
                        setOpenNoti(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg bg-secondary-container/70 hover:bg-secondary-container transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-[12px] font-semibold text-on-secondary-container flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px]">
                          local_shipping
                        </span>
                        <span>
                          ออเดอร์รอการจัดส่ง ({readyToShipOrdersCount} รายการ)
                        </span>
                      </span>
                      <span className="text-[11px] font-bold text-secondary shrink-0">
                        จัดส่ง →
                      </span>
                    </button>
                  )}
                  {role === "owner" && pendingApprovalsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onTabChange("settings");
                        setOpenNoti(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg bg-error-container/55 hover:bg-error-container/80 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-[12px] font-semibold text-on-error-container flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px]">
                          approval
                        </span>
                        <span>
                          คำขออนุมัติรอดำเนินการ ({pendingApprovalsCount} รายการ)
                        </span>
                      </span>
                      <span className="text-[11px] font-bold text-error shrink-0">
                        อนุมัติ →
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Low-Stock Owner Decision & Storage-Cleanup Reminder Section inside Notification Bell */}
              {sortedLowStockProducts.length > 0 && (
                <div className="mt-2 pb-2 border-b border-surface-container flex flex-col gap-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold text-on-secondary-container flex items-center gap-1">
                      <span className="material-symbols-outlined text-[15px] text-secondary">
                        warning
                      </span>
                      <span>
                        {role === "owner"
                          ? `สินค้าใกล้หมด (${undecidedLowStockProducts.length} รอเลือก${
                              noRestockLowProducts.length > 0
                                ? ` · ${noRestockLowProducts.length} แนะนำลบ`
                                : ""
                            })`
                          : `สินค้าต่ำกว่าเกณฑ์ (${sortedLowStockProducts.length} รายการ)`}
                      </span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onTabChange("inventory");
                          setOpenNoti(false);
                        }}
                        className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                      >
                        ดูทั้งหมด
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-64 overflow-y-auto">
                    {sortedLowStockProducts.map((prod) => {
                      const isWaiting = prod.restockStatus === "waiting_restock";
                      const isNoRestock = prod.restockStatus === "no_restock";
                      const isConfirmDel = confirmDeleteLowId === prod.id;
                      return (
                        <div
                          key={prod.id}
                          className={`p-2 rounded-lg border flex flex-col gap-1.5 ${
                            isNoRestock
                              ? "bg-[#fef2f2] border-error/35"
                              : isWaiting
                                ? "bg-surface-container-low/80 border-outline-variant/40"
                                : "bg-tertiary-fixed/65 border-secondary/25"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectLowStockProduct(prod);
                              setOpenNoti(false);
                            }}
                            className="text-left flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-[12px] font-semibold text-on-surface truncate">
                                {prod.name}
                              </p>
                              <p className="text-[10.5px] text-on-surface-variant tabular-nums">
                                {prod.sku} ·{" "}
                                {prod.stock <= 0 ? (
                                  <span className="font-bold text-error">
                                    หมดสต็อก
                                  </span>
                                ) : (
                                  <>
                                    เหลือ {prod.stock} / ขั้นต่ำ {prod.lowThreshold} ชิ้น
                                  </>
                                )}
                                {isWaiting ? " · รอเติมสต็อก" : ""}
                                {isNoRestock ? " · ไม่เติม (มาแค่รอบเดียว)" : ""}
                              </p>
                            </div>
                            <span className="text-[11px] font-bold text-primary shrink-0">
                              เปิดดู →
                            </span>
                          </button>

                          {isNoRestock && role === "owner" && (
                            <p className="text-[10.5px] font-semibold text-error leading-snug bg-white/80 rounded-md px-2 py-1 border border-error/20">
                              แจ้งเตือน: แนะนำลบสินค้านี้ออกจากคลังสินค้า เพื่อไม่กินพื้นที่ข้อมูลเยอะไป
                            </p>
                          )}

                          {role === "owner" && (
                            <div className="flex items-center gap-1.5 pt-1 border-t border-black/5">
                              {isNoRestock ? (
                                isConfirmDel ? (
                                  <>
                                    <span className="text-[10.5px] font-semibold text-error flex-1 truncate">
                                      ยืนยันลบออกจากคลัง?
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmDeleteLowId(null);
                                        onDeleteLowStockProduct?.(prod.id);
                                      }}
                                      className="h-7 px-2.5 rounded-md bg-error text-on-error text-[11px] font-bold cursor-pointer shrink-0"
                                    >
                                      ยืนยันลบ
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteLowId(null)}
                                      className="h-7 px-2 rounded-md bg-surface-container text-on-surface-variant text-[11px] font-semibold cursor-pointer shrink-0"
                                    >
                                      ยกเลิก
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteLowId(prod.id)}
                                      className="h-7 px-2.5 rounded-md bg-error hover:bg-error/90 text-on-error text-[11px] font-bold inline-flex items-center gap-1 flex-1 justify-center cursor-pointer transition-colors"
                                    >
                                      <span className="material-symbols-outlined text-[14px]">
                                        delete_outline
                                      </span>
                                      <span>ลบออกจากคลัง</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onMarkProductWaitingRestock?.(prod.id)
                                      }
                                      className="h-7 px-2 rounded-md bg-white hover:bg-[#ebf6ff] border border-outline-variant/60 text-on-surface-variant text-[10.5px] font-semibold cursor-pointer shrink-0"
                                    >
                                      เปลี่ยนเป็นรอเติม
                                    </button>
                                  </>
                                )
                              ) : isWaiting ? (
                                <>
                                  <span className="h-7 px-2.5 rounded-md bg-[#ebf6ff] border border-[#a8d4ff] text-[#144a8c] text-[11px] font-bold inline-flex items-center gap-1 flex-1 justify-center">
                                    <span className="material-symbols-outlined text-[14px]">
                                      schedule
                                    </span>
                                    <span>รอเติมแล้ว</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onMarkProductNoRestock?.(prod.id)
                                    }
                                    className="h-7 px-2.5 rounded-md bg-white hover:bg-error-container/50 border border-error/35 text-error text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                                  >
                                    <span>ไม่เติม</span>
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onMarkProductWaitingRestock?.(prod.id)
                                    }
                                    className="h-7 px-2.5 rounded-md bg-white hover:bg-[#ebf6ff] border border-[#7fbfff] text-[#144a8c] text-[11px] font-bold inline-flex items-center gap-1 flex-1 justify-center cursor-pointer transition-colors"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      schedule
                                    </span>
                                    <span>รอเติม</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onMarkProductNoRestock?.(prod.id)
                                    }
                                    className="h-7 px-2.5 rounded-md bg-white hover:bg-error-container/50 border border-error/40 text-error text-[11px] font-bold inline-flex items-center gap-1 flex-1 justify-center cursor-pointer transition-colors"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      block
                                    </span>
                                    <span>ไม่เติม</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1.5 mt-2 max-h-60 overflow-y-auto">
                {notifications.length === 0 ? (
                  <p className="text-[12px] text-on-surface-variant text-center py-4">
                    ไม่มีการแจ้งเตือนใหม่
                  </p>
                ) : (
                  notifications.map((noti) => (
                    <div
                      key={noti.id}
                      className={`p-2.5 rounded-lg transition-colors flex items-start gap-2 ${
                        noti.read
                          ? "bg-surface-container-low/50 hover:bg-surface-container-low"
                          : "bg-primary-fixed/20 hover:bg-primary-fixed/30"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectNotification(noti);
                          setOpenNoti(false);
                        }}
                        className="text-left flex items-start gap-2.5 flex-1 min-w-0 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[18px] text-primary shrink-0 mt-0.5">
                          {noti.type === "order"
                            ? "receipt_long"
                            : noti.type === "stock"
                              ? "warning"
                              : noti.type === "approval"
                                ? "approval"
                                : "info"}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold text-on-surface truncate">
                              {noti.title}
                            </span>
                            <span className="text-[10px] text-on-surface-variant shrink-0">
                              {noti.time}
                            </span>
                          </div>
                          <p className="text-[11px] text-on-surface-variant mt-0.5 line-clamp-2">
                            {noti.detail}
                          </p>
                        </div>
                      </button>
                      {role === "owner" && (
                        <button
                          type="button"
                          aria-label="ลบการแจ้งเตือนนี้"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteNotification(noti.id);
                          }}
                          className="w-7 h-7 rounded-md hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            delete
                          </span>
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tablet & Medium Desktop (md to <xl) dedicated full-width 6-column nav row — zero overlap */}
      <div className="hidden md:block xl:hidden border-t border-outline-variant/60 bg-white">
        <div className="max-w-7xl mx-auto px-3 py-1.5">
          <nav
            aria-label="เมนูหลัก"
            className="grid grid-cols-6 gap-1 bg-tertiary-fixed/85 border border-tertiary/20 p-1 rounded-xl"
          >
            {navItems.map((item) => renderNavButton(item, true))}
          </nav>
        </div>
      </div>
    </header>
  );
});
