import { useState, useRef, useEffect } from "react";
import {
  AppNotification,
  ProductItem,
  RoleMode,
  TabId,
} from "../types";
import { PushPermissionState } from "../utils/pushNotifications";

interface HeaderProps {
  role: RoleMode;
  ownerName: string;
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  onEnterStaffMode: () => void;
  onOpenOwnerLogin: () => void;
  onOpenAiChat: () => void;
  isAiChatOpen: boolean;
  onOpenHelpGuide: () => void;
  isHelpGuideOpen?: boolean;
  lowStockProducts: ProductItem[];
  onSelectLowStockProduct: (product: ProductItem) => void;
  notifications: AppNotification[];
  onMarkAllRead: () => void;
  onDeleteNotification: (notiId: string) => void;
  onClearAllNotifications: () => void;
  onSelectNotification: (noti: AppNotification) => void;
  cloudStatus: "connected" | "connecting" | "local";
  cloudUserEmail?: string | null;
  cloudUserName?: string | null;
  liveStatus: "connected" | "connecting" | "reconnecting" | "offline";
  onlineDevicesCount: number;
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
  pushPermission: PushPermissionState;
  pushEnabled: boolean;
  onEnableOrTogglePush: () => void;
  onSendLowStockPushNow: () => void;
}

export function Header({
  role,
  ownerName,
  activeTab,
  onTabChange,
  onEnterStaffMode,
  onOpenOwnerLogin,
  onOpenAiChat,
  isAiChatOpen,
  onOpenHelpGuide,
  isHelpGuideOpen = false,
  lowStockProducts,
  onSelectLowStockProduct,
  notifications,
  onMarkAllRead,
  onDeleteNotification,
  onClearAllNotifications,
  onSelectNotification,
  cloudStatus,
  cloudUserEmail,
  cloudUserName,
  liveStatus,
  onlineDevicesCount,
  onCloudSyncClick,
  onDisconnectCloud,
  onSyncAllToCloud,
  onExportStoreBackupJson,
  isSyncingCloudAll = false,
  isStandalone = false,
  onInstallApp,
  pendingOrdersCount,
  readyToShipOrdersCount,
  pendingApprovalsCount,
  onJumpToOrdersTab,
  soundEnabled,
  remindReadyToShip,
  onToggleSound,
  onToggleRemindReadyToShip,
  onTestSound,
  pushPermission,
  pushEnabled,
  onEnableOrTogglePush,
  onSendLowStockPushNow,
}: HeaderProps) {
  const [openNoti, setOpenNoti] = useState(false);
  const [openAccount, setOpenAccount] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const urgentOrdersCount = pendingOrdersCount + readyToShipOrdersCount;
  const totalAlertCount = unreadCount + lowStockProducts.length;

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

  const roleTabLabel = role === "staff" ? "พนักงาน" : ownerName;
  const roleTabIcon = role === "staff" ? "badge" : "admin_panel_settings";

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
    ...(role === "owner"
      ? [{ id: "accounting" as const, label: "บัญชี", icon: "account_balance_wallet" }]
      : []),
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
    { id: "owner-auth", label: roleTabLabel, icon: roleTabIcon },
  ];

  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-xl shadow-[0_1px_10px_rgba(15,23,42,0.06)] border-b border-outline-variant/80 pt-safe select-none">
      <div className="h-[3px] w-full bg-[linear-gradient(90deg,#ff8fb8_0%,#ffb07c_25%,#ffe37a_50%,#85ccff_75%,#7ce0b5_100%)]" aria-hidden="true" />
      <div className="h-14 md:h-16 max-w-6xl mx-auto px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 md:gap-4">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink">
          <button
            type="button"
            onClick={() => onTabChange("dashboard")}
            className="text-[16px] leading-6 font-bold text-primary tracking-tight whitespace-nowrap cursor-pointer active:opacity-80"
          >
            DénewStock
          </button>
          <button
            type="button"
            onClick={() => onTabChange("owner-auth")}
            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap truncate max-w-[84px] sm:max-w-[120px] transition-colors cursor-pointer active:scale-95 border ${
              role === "owner"
                ? "bg-[#fff0b3] text-[#7a4b00] border-[#f0c74d]/70"
                : "bg-secondary-container text-on-secondary-container border-secondary/30"
            }`}
          >
            {roleTabLabel}
          </button>
        </div>

        {/* Desktop navigation links */}
        <nav
          aria-label="เมนูหลัก"
          className="hidden md:flex items-center gap-1 bg-tertiary-fixed/85 border border-tertiary/20 p-1 rounded-xl"
        >
          {navItems.map((item) => {
            const isActive =
              activeTab === item.id ||
              (item.id === "inventory" && activeTab === "stock-history");
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`px-2.5 lg:px-3 py-1.5 rounded-lg text-[13px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  isActive
                    ? "bg-surface-container-lowest text-primary shadow-sm font-semibold"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    isActive ? "material-symbols-filled" : ""
                  }`}
                >
                  {item.icon}
                </span>
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    title={item.badgeTitle}
                    className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums ${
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
          })}
        </nav>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 relative" ref={popoverRef}>
          <button
            type="button"
            onClick={onCloudSyncClick}
            aria-label={
              liveStatus === "connected"
                ? `ออนไลน์พร้อมกัน ${onlineDevicesCount} เครื่อง`
                : "จัดการการใช้งานหลายเครื่อง"
            }
            title={
              liveStatus === "connected"
                ? `ออนไลน์พร้อมกัน ${onlineDevicesCount} เครื่อง${
                    cloudStatus === "connected"
                      ? ` · สำรองคลาวด์แล้ว (${cloudUserEmail || "บัญชีร้าน"})`
                      : ""
                  }`
                : "จัดการการใช้งานพร้อมกันหลายเครื่อง & ซิงก์คลาวด์"
            }
            className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer active:scale-95 border ${
              liveStatus === "connected" || cloudStatus === "connected"
                ? "bg-secondary-container/75 text-on-secondary-container border-secondary/35 hover:bg-secondary-container"
                : liveStatus === "connecting" || liveStatus === "reconnecting"
                  ? "bg-surface-container text-on-surface-variant border-outline-variant/40"
                  : "bg-surface-container-lowest text-primary border-primary/35 hover:bg-primary-fixed/40"
            }`}
          >
            <span className="material-symbols-outlined text-[19px]">
              {cloudStatus === "connected" ? "cloud_done" : "devices"}
            </span>
            {liveStatus === "connected" ? (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-secondary text-on-secondary text-[9.5px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                {onlineDevicesCount}
              </span>
            ) : (
              <span
                className={`absolute top-1 right-1 h-2 w-2 rounded-full ${
                  liveStatus === "connecting" || liveStatus === "reconnecting"
                    ? "bg-amber-500"
                    : "bg-outline"
                }`}
              />
            )}
          </button>

          {role === "owner" ? (
            <button
              type="button"
              onClick={onEnterStaffMode}
              aria-label="พนักงานเข้าใช้งาน"
              title="สลับเป็นโหมดพนักงาน"
              className="w-9 h-9 rounded-full bg-secondary-container text-on-secondary-container hover:bg-secondary hover:text-on-secondary flex items-center justify-center transition-colors shrink-0 cursor-pointer active:scale-95"
            >
              <span className="material-symbols-outlined text-[19px]">badge</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenOwnerLogin}
              aria-label="เข้าเจ้าของร้าน"
              title="เข้าโหมดเจ้าของร้าน"
              className="w-9 h-9 rounded-full bg-primary-fixed text-on-primary-fixed hover:bg-primary hover:text-on-primary flex items-center justify-center transition-colors shrink-0 cursor-pointer active:scale-95"
            >
              <span className="material-symbols-outlined text-[19px]">lock_open</span>
            </button>
          )}

          <button
            type="button"
            aria-label="คู่มือและสอบถามวิธีใช้งาน"
            title="คู่มือเริ่มต้น & ถามวิธีใช้งานแอพ"
            onClick={onOpenHelpGuide}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer active:scale-95 border shrink-0 ${
              isHelpGuideOpen
                ? "bg-primary text-on-primary border-primary shadow-sm"
                : "bg-surface-container-lowest text-on-surface-variant border-outline-variant/60 hover:bg-primary-fixed/40 hover:text-primary hover:border-primary/40"
            }`}
          >
            <span className="material-symbols-outlined text-[20px]">
              help
            </span>
          </button>

          <button
            type="button"
            aria-label="เปิดผู้ช่วย AI"
            title="ผู้ช่วย AI"
            onClick={onOpenAiChat}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer active:scale-95 border shrink-0 ${
              isAiChatOpen
                ? "bg-primary text-on-primary border-primary shadow-sm"
                : "bg-secondary-container/80 text-on-secondary-container border-secondary/40 hover:bg-secondary-container"
            }`}
          >
            <span className="material-symbols-outlined text-[19px] material-symbols-filled">
              auto_awesome
            </span>
          </button>

          <button
            type="button"
            aria-label={soundEnabled ? "ปิดเสียงแจ้งเตือน" : "เปิดเสียงแจ้งเตือน"}
            title={
              soundEnabled
                ? "เสียงแจ้งเตือน: เปิดอยู่ (คลิกเพื่อปิด)"
                : "เสียงแจ้งเตือน: ปิดอยู่ (คลิกเพื่อเปิด)"
            }
            onClick={onToggleSound}
            className={`w-9 h-9 flex items-center justify-center rounded-full transition-colors cursor-pointer active:scale-95 shrink-0 ${
              soundEnabled
                ? "bg-primary-fixed/55 text-primary hover:bg-primary-fixed"
                : "text-on-surface-variant/65 hover:text-on-surface hover:bg-surface-container"
            }`}
          >
            <span className="material-symbols-outlined text-[20px]">
              {soundEnabled ? "volume_up" : "volume_off"}
            </span>
          </button>

          <button
            type="button"
            aria-label="การแจ้งเตือน"
            onClick={() => {
              setOpenAccount(false);
              setOpenNoti((prev) => !prev);
            }}
            className="relative w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-full transition-colors cursor-pointer active:scale-95"
          >
            <span className="material-symbols-outlined text-[22px]">notifications</span>
            {totalAlertCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-error text-on-error text-[10px] font-bold flex items-center justify-center tabular-nums">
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
              className="w-9 h-9 rounded-full overflow-hidden border-2 border-primary/40 hover:border-primary flex items-center justify-center bg-primary-fixed text-on-primary-fixed font-bold text-[13px] shrink-0 transition-all active:scale-95 cursor-pointer"
            >
              <span>
                {(cloudUserName || cloudUserEmail).charAt(0).toUpperCase()}
              </span>
            </button>
          )}

          {openAccount && cloudUserEmail && (
            <div className="fixed sm:absolute right-3 sm:right-0 top-[calc(3.75rem+env(safe-area-inset-top))] sm:top-13 w-[calc(100vw-1.5rem)] sm:w-76 max-w-sm bg-surface-container-lowest rounded-2xl sm:rounded-xl shadow-xl border border-outline-variant/60 p-3.5 z-50 space-y-3">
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
            <div className="fixed sm:absolute right-3 sm:right-0 top-[calc(3.75rem+env(safe-area-inset-top))] sm:top-13 w-[calc(100vw-1.5rem)] sm:w-88 max-w-md bg-surface-container-lowest rounded-2xl sm:rounded-xl shadow-xl border border-outline-variant/60 p-3 z-50">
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

                {/* Browser/PWA Push Notification Control for Low Stock */}
                {pushPermission !== "unsupported" && (
                  <div className="flex items-center justify-between gap-2 bg-error-container/35 border border-error/20 rounded-lg px-2.5 py-2 mt-0.5">
                    <button
                      type="button"
                      onClick={onEnableOrTogglePush}
                      className="flex items-center gap-1.5 text-[12px] font-semibold text-on-surface cursor-pointer min-w-0 text-left"
                    >
                      <span
                        className={`material-symbols-outlined text-[18px] ${
                          pushPermission === "granted" && pushEnabled
                            ? "text-error"
                            : "text-on-surface-variant"
                        }`}
                      >
                        {pushPermission === "granted" && pushEnabled
                          ? "add_alert"
                          : "notifications_paused"}
                      </span>
                      <span className="truncate">
                        Push สต็อกต่ำ:{" "}
                        {pushPermission === "granted" && pushEnabled
                          ? "เปิดอยู่"
                          : pushPermission === "denied"
                            ? "ถูกบล็อก"
                            : "ปิดอยู่"}
                      </span>
                    </button>
                    {pushPermission === "granted" && pushEnabled ? (
                      <button
                        type="button"
                        onClick={onSendLowStockPushNow}
                        className="h-7 px-2.5 rounded-md bg-error text-on-error text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer active:scale-95"
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          send
                        </span>
                        <span>ทดสอบ Push</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onEnableOrTogglePush}
                        className="h-7 px-2.5 rounded-md bg-primary text-on-primary text-[11px] font-semibold shrink-0 cursor-pointer active:scale-95"
                      >
                        {pushPermission === "denied" ? "วิธีเปิด" : "เปิดรับ Push"}
                      </button>
                    )}
                  </div>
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
                        onTabChange("owner-auth");
                        setOpenNoti(false);
                      }}
                      className="text-left px-2.5 py-2 rounded-lg bg-error-container/55 hover:bg-error-container/80 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-[12px] font-semibold text-on-error-container flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px]">
                          approval
                        </span>
                        <span>
                          คำขออนุมัติปรับสต็อก ({pendingApprovalsCount} รายการ)
                        </span>
                      </span>
                      <span className="text-[11px] font-bold text-error shrink-0">
                        อนุมัติ →
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Low-Stock Reorder Alert Section inside Notification Bell */}
              {lowStockProducts.length > 0 && (
                <div className="mt-2 pb-2 border-b border-surface-container flex flex-col gap-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold text-on-secondary-container flex items-center gap-1">
                      <span className="material-symbols-outlined text-[15px] text-secondary">
                        warning
                      </span>
                      <span>
                        สินค้าต่ำกว่าเกณฑ์ต้องสั่งเติม ({lowStockProducts.length} รายการ)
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
                  <div className="flex flex-col gap-1 max-h-40 overflow-y-auto">
                    {lowStockProducts.map((prod) => (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => {
                          onSelectLowStockProduct(prod);
                          setOpenNoti(false);
                        }}
                        className="text-left p-2 rounded-lg bg-tertiary-fixed/65 hover:bg-tertiary-fixed transition-colors flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-semibold text-on-tertiary-fixed truncate">
                            {prod.name}
                          </p>
                          <p className="text-[10px] text-on-tertiary-fixed-variant tabular-nums">
                            {prod.sku} · คงเหลือ {prod.stock} / ขั้นต่ำ {prod.lowThreshold} ชิ้น
                          </p>
                        </div>
                        <span className="text-[11px] font-bold text-primary shrink-0">
                          เติมสต็อก →
                        </span>
                      </button>
                    ))}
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
    </header>
  );
}
