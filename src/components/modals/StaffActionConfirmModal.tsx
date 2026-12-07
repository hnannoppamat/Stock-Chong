import { useEffect, useRef, useState } from "react";

interface StaffActionConfirmModalProps {
  title: string;
  subtitle?: string;
  stepHint?: string;
  confirmLabel: string;
  confirmIcon?: string;
  confirmTone?: "primary" | "secondary";
  staffNames?: string[];
  onClose: () => void;
  onConfirm: (staffName: string) => void;
}

export function StaffActionConfirmModal({
  title,
  subtitle,
  stepHint,
  confirmLabel,
  confirmIcon = "check_circle",
  confirmTone = "primary",
  staffNames = [],
  onClose,
  onConfirm,
}: StaffActionConfirmModalProps) {
  const [staffName, setStaffName] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, []);

  const uniqueStaffNames = Array.from(
    new Set(
      staffNames
        .map((n) => n.trim())
        .filter((n) => n.length > 0)
    )
  ).slice(0, 16);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = staffName.trim().slice(0, 80);
    if (!clean) {
      setError("กรุณากรอกชื่อพนักงานผู้ทำรายการก่อนยืนยัน");
      inputRef.current?.focus();
      return;
    }
    onConfirm(clean);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-inverse-surface/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-lg border border-outline-variant/45 overflow-hidden pb-safe"
      >
        <div className="px-5 pt-4 pb-3 border-b border-surface-container flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                confirmTone === "secondary"
                  ? "bg-secondary-container text-on-secondary-container"
                  : "bg-primary-fixed text-on-primary-fixed"
              }`}
            >
              <span className="material-symbols-outlined text-[21px]">
                badge
              </span>
            </div>
            <div className="min-w-0">
              <h3 className="text-[15.5px] font-bold text-on-surface leading-snug">
                {title}
              </h3>
              {subtitle && (
                <p className="text-[12px] text-on-surface-variant truncate mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
            <span>ปิด</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 flex flex-col gap-3.5">
          {stepHint && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[12px] text-amber-900 flex items-start gap-2">
              <span className="material-symbols-outlined text-[17px] text-amber-700 shrink-0 mt-0.5">
                info
              </span>
              <span className="leading-snug">{stepHint}</span>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <label
              htmlFor="staff-action-name-input"
              className="text-[12.5px] font-bold text-on-surface flex items-center gap-1"
            >
              <span>ชื่อพนักงานผู้ทำรายการ</span>
              <span className="text-error">*</span>
            </label>

            {uniqueStaffNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {uniqueStaffNames.map((name) => {
                  const selected = staffName.trim() === name;
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setStaffName(name);
                        if (error) setError("");
                      }}
                      className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold border transition-colors cursor-pointer ${
                        selected
                          ? "bg-primary text-on-primary border-primary shadow-2xs"
                          : "bg-surface-container-low text-on-surface border-outline-variant/50 hover:border-primary/50"
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            )}

            <input
              id="staff-action-name-input"
              ref={inputRef}
              type="text"
              maxLength={80}
              value={staffName}
              onChange={(e) => {
                setStaffName(e.target.value);
                if (error) setError("");
              }}
              placeholder="พิมพ์ชื่อพนักงาน เช่น น้องแพร, น้องมายด์, พี่แอน"
              className={`w-full h-11 px-3.5 rounded-xl bg-surface-container-low border text-[14px] text-on-surface placeholder:text-on-surface-variant/65 focus:outline-none ${
                error
                  ? "border-error focus:border-error"
                  : "border-outline-variant/60 focus:border-primary"
              }`}
            />

            {error && (
              <p className="text-[12px] font-semibold text-error flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px]">
                  error
                </span>
                <span>{error}</span>
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-xl bg-surface-container text-on-surface-variant hover:text-on-surface text-[13px] font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className={`flex-1 h-11 px-4 rounded-xl text-[13.5px] font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer active:scale-[0.98] transition-all ${
                confirmTone === "secondary"
                  ? "bg-secondary hover:bg-secondary-dim text-on-secondary"
                  : "bg-primary hover:bg-primary-dim text-on-primary"
              }`}
            >
              <span className="material-symbols-outlined text-[19px]">
                {confirmIcon}
              </span>
              <span className="truncate">{confirmLabel}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
