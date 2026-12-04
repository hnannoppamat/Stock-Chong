import { memo } from "react";

interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize?: number;
  itemLabel?: string;
  onPageChange: (page: number) => void;
  compact?: boolean;
}

export const PaginationBar = memo(function PaginationBar({
  currentPage,
  totalItems,
  pageSize = 20,
  itemLabel = "รายการ",
  onPageChange,
  compact = false,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems === 0 || totalPages <= 1) return null;

  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(totalItems, safePage * pageSize);

  const pageNumbers: Array<number | "ellipsis"> = [];
  if (totalPages <= 5) {
    for (let i = 1; i <= totalPages; i++) pageNumbers.push(i);
  } else {
    pageNumbers.push(1);
    if (safePage > 3) pageNumbers.push("ellipsis");
    const minP = Math.max(2, safePage - 1);
    const maxP = Math.min(totalPages - 1, safePage + 1);
    for (let i = minP; i <= maxP; i++) pageNumbers.push(i);
    if (safePage < totalPages - 2) pageNumbers.push("ellipsis");
    pageNumbers.push(totalPages);
  }

  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-surface-container-lowest border border-outline-variant/60 rounded-xl ${
        compact ? "px-3 py-2" : "px-3.5 py-2.5"
      }`}
    >
      <p className="text-[12px] sm:text-[11.5px] text-on-surface-variant tabular-nums font-medium text-center sm:text-left">
        แสดง <span className="font-bold text-on-surface">{startIndex}–{endIndex}</span>{" "}
        จากทั้งหมด <span className="font-bold text-on-surface">{totalItems}</span>{" "}
        {itemLabel} (หน้า {safePage}/{totalPages})
      </p>

      <div className="flex items-center justify-center sm:justify-end gap-1.5 sm:gap-1">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          className="h-10 sm:h-8 min-w-[40px] sm:min-w-0 px-3 sm:px-2.5 rounded-lg border border-outline-variant/60 bg-surface text-[12px] font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-0.5 cursor-pointer transition-colors"
          aria-label="หน้าก่อนหน้า"
        >
          <span className="material-symbols-outlined text-[18px] sm:text-[16px]">
            chevron_left
          </span>
          <span className="hidden sm:inline">ก่อนหน้า</span>
        </button>

        {!compact && (
          <div className="flex items-center gap-1">
            {pageNumbers.map((entry, idx) =>
              entry === "ellipsis" ? (
                <span
                  key={`ellipsis-${idx}`}
                  className="px-1 text-[12px] text-on-surface-variant select-none"
                >
                  …
                </span>
              ) : (
                <button
                  key={entry}
                  type="button"
                  onClick={() => onPageChange(entry)}
                  className={`min-w-[38px] sm:min-w-[32px] h-10 sm:h-8 px-2 rounded-lg text-[13px] sm:text-[12px] font-bold tabular-nums cursor-pointer transition-colors ${
                    entry === safePage
                      ? "bg-primary text-on-primary shadow-xs"
                      : "bg-surface border border-outline-variant/50 text-on-surface-variant hover:bg-surface-container-low"
                  }`}
                >
                  {entry}
                </button>
              )
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          className="h-10 sm:h-8 min-w-[40px] sm:min-w-0 px-3 sm:px-2.5 rounded-lg border border-outline-variant/60 bg-surface text-[12px] font-semibold text-on-surface hover:bg-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-0.5 cursor-pointer transition-colors"
          aria-label="หน้าถัดไป"
        >
          <span className="hidden sm:inline">ถัดไป</span>
          <span className="material-symbols-outlined text-[18px] sm:text-[16px]">
            chevron_right
          </span>
        </button>
      </div>
    </div>
  );
});
