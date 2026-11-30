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

export function BottomNav({
  role,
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
      label: "แดชบอร์ด",
      icon: "dashboard",
    },
    {
      id: "inventory",
      label: "คลังสินค้า",
      icon: "inventory_2",
      badge: lowStockCount > 0 ? lowStockCount : undefined,
      badgeTitle:
        lowStockCount > 0 ? `สินค้าใกล้หมด ${lowStockCount} รายการ` : undefined,
    },
    ...(role === "owner"
      ? [{ id: "accounting" as const, label: "บัญชี", icon: "account_balance_wallet" }]
      : []),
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
      id: "owner-auth",
      label: role === "staff" ? "พนักงาน" : "เจ้าของ",
      icon: role === "staff" ? "badge" : "admin_panel_settings",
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
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 pb-safe bg-white/96 backdrop-blur-xl shadow-[0_-2px_14px_rgba(15,23,42,0.06)] border-t border-outline-variant/80 select-none"
    >
      <div
        className={`grid items-center h-[64px] px-1 ${
          role === "owner" ? "grid-cols-6" : "grid-cols-5"
        }`}
      >
        {tabs.map((tab) => {
          const isActive =
            activeTab === tab.id ||
            (tab.id === "inventory" && activeTab === "stock-history");
          const activeAccent =
            tab.id === "inventory"
              ? { text: "text-[#1a5fb4]", pill: "bg-[#dff0ff]" }
              : tab.id === "orders"
                ? { text: "text-[#a34400]", pill: "bg-[#ffe6cc]" }
                : tab.id === "accounting"
                  ? { text: "text-[#146e48]", pill: "bg-[#d8f7e6]" }
                  : tab.id === "customers"
                    ? { text: "text-[#855500]", pill: "bg-[#fff3b8]" }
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
              className={`relative flex flex-col items-center justify-center gap-0.5 min-w-[44px] min-h-[52px] px-0.5 transition-all active:scale-95 cursor-pointer ${
                isActive
                  ? `${activeAccent.text} font-semibold`
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span
                className={`relative flex items-center justify-center w-11 h-7 rounded-full transition-colors ${
                  isActive ? activeAccent.pill : "bg-transparent"
                }`}
              >
                <span
                  className={`material-symbols-outlined text-[21px] ${
                    isActive ? "material-symbols-filled" : ""
                  }`}
                >
                  {tab.icon}
                </span>
                {tab.badge !== undefined && (
                  <span
                    aria-live={tab.id === "orders" ? "polite" : undefined}
                    className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-error text-on-error ring-2 ring-surface text-[10px] font-bold flex items-center justify-center tabular-nums shadow-sm transition-transform"
                  >
                    {tab.highlightPulse && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 rounded-full bg-error/55 animate-ping"
                      />
                    )}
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
}
