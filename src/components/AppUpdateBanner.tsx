interface AppUpdateBannerProps {
  visible: boolean;
  isUpdating: boolean;
  onUpdateNow: () => void;
  onDismiss: () => void;
}

export function AppUpdateBanner({
  visible,
  isUpdating,
  onUpdateNow,
  onDismiss,
}: AppUpdateBannerProps) {
  if (!visible) return null;

  return (
    <div role="status" aria-live="polite" className="mb-3">
      <div className="bg-surface-container-lowest border border-primary/35 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px]">
              refresh
            </span>
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-on-surface truncate">
              มีแอพเวอร์ชันใหม่พร้อมใช้งาน
            </p>
            <p className="text-[11.5px] text-on-surface-variant truncate">
              อัปเดตเพื่อใช้งานฟีเจอร์ล่าสุดได้ทันที ข้อมูลและบัญชีไม่หาย
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={isUpdating}
            onClick={onUpdateNow}
            className="h-9 px-3.5 rounded-lg bg-primary text-on-primary text-[12px] font-bold flex items-center gap-1.5 hover:bg-primary/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <span
              className={`material-symbols-outlined text-[16px] ${
                isUpdating ? "animate-spin" : ""
              }`}
            >
              {isUpdating ? "progress_activity" : "refresh"}
            </span>
            <span>{isUpdating ? "กำลังอัปเดต..." : "อัปเดตทันที"}</span>
          </button>
          <button
            type="button"
            disabled={isUpdating}
            onClick={onDismiss}
            aria-label="ไว้ทีหลัง"
            className="w-9 h-9 rounded-lg text-on-surface-variant hover:bg-surface-container-high flex items-center justify-center shrink-0 cursor-pointer transition-colors disabled:opacity-40"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      </div>
    </div>
  );
}
