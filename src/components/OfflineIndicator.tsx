import { useOnlineStatus } from "../hooks/useOnlineStatus";

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      title="โหมดออฟไลน์ — ข้อมูลบันทึกในเครื่องและจะซิงค์อัตโนมัติเมื่อต่อเน็ต"
      aria-label="โหมดออฟไลน์"
      className="fixed bottom-above-nav right-3 z-40 pointer-events-auto w-9 h-9 rounded-full bg-inverse-surface/90 text-inverse-on-surface shadow-sm border border-outline-variant/30 flex items-center justify-center"
    >
      <span className="material-symbols-outlined text-[18px] text-amber-300">
        wifi_off
      </span>
    </div>
  );
}
