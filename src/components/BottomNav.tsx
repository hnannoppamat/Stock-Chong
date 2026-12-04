import { memo } from "react";
import { RoleMode, TabId } from "../types";

interface BottomNavProps {
  role: RoleMode;
  ownerName: string;
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  lowStockCount: number;
  pendingOrdersCount: number;
  pendingApprovalsCount: number;
}

export const BottomNav = memo(function BottomNav({
  activeTab,
  onTabChange,
  lowStockCount,
  pendingOrdersCount,
  pendingApprovalsCount,
}: BottomNavProps) {
  const safePendingCount = Math.max(0, Math.floor(pendingOrdersCount));

  const tabs: {
    id: TabId;
    label: string;
    icon: string;
    badge?: number;
    badgeTitle?: string;
    highlightPulse?: boolean;
  }[] = [
    {
      id: "dashboard",
      label: "หน้าหลัก",
      icon: "dashboard",
    },
    {
      id: "inventory",
      label: "คลังสินค้า",
      icon: "inventory_2",
      badge: lowStockCount > 0 ? lowStockCount : undefined,
      badgeTitle:
        lowStockCount > 0
          ? `สินค้าใกล้หมด ${lowStockCount} รายการ`
          : undefined,
    },
    {
      id: "orders",
      label: "ออเดอร์",
      icon: "receipt_long",
      badge: safePendingCount > 0 ? safePendingCount : undefined,
      badgeTitle:
        safePendingCount > 0
          ? `ออเดอร์รอดำเนินการ ${safePendingCount} รายการ`
          : undefined,
      highlightPulse: safePendingCount > 0,
    },
    {
      id: "customers",
      label: "ลูกค้า",
      icon: "group",
    },
    {
      id: "attendance",
      label: "เช็คอิน",
      icon: "how_to_reg",
    },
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

  return (
    <nav
      aria-label="แถบนำทางล่าง"
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 pb-safe bg-white border-t border-outline-variant select-none"
    >
      <div className="grid grid-cols-6 items-center h-[64px] px-0.5">
        {tabs.map((tab) => {
          const isActive =
            activeTab === tab.id ||
            (tab.id === "inventory" && activeTab === "stock-history");
          const activeAccent =
            tab.id === "inventory"
              ? { text: "text-[#1a5fb4]", pill: "bg-[#dff0ff]" }
              : tab.id === "orders"
                ? { text: "text-[#a34400]", pill: "bg-[#ffe6cc]" }
                : tab.id === "customers"
                  ? { text: "text-[#855500]", pill: "bg-[#fff3b8]" }
                  : tab.id === "attendance"
                    ? { text: "text-[#0f766e]", pill: "bg-[#d5f5ef]" }
                    : { text: "text-primary", pill: "bg-primary-fixed" };
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              aria-current={isActive ? "page" : undefined}
              aria-label={
                tab.badgeTitle ? `${tab.label} (${tab.badgeTitle})` : tab.label
              }
              title={tab.badgeTitle}
              className={`relative flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[52px] px-0.5 transition-colors active:scale-95 cursor-pointer ${
                isActive
                  ? `${activeAccent.text} font-semibold`
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span
                className={`relative flex items-center justify-center w-10 h-7 rounded-full transition-colors ${
                  isActive ? activeAccent.pill : "bg-transparent"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[20px] ${
                    isActive ? "material-symbols-filled" : ""
                  }`}
                >
                  {tab.icon}
                </span>
                {tab.badge !== undefined && (
                  <span
                    aria-live={tab.id === "orders" ? "polite" : undefined}
                    className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-error text-on-error ring-2 ring-surface text-[9.5px] font-bold flex items-center justify-center tabular-nums"
                  >
                    <span className="relative z-10">
                      {tab.badge > 99 ? "99+" : tab.badge}
                    </span>
                  </span>
                )}
              </span>
              <span className="text-[10px] leading-[13px] tracking-[0.01em] whitespace-nowrap truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
