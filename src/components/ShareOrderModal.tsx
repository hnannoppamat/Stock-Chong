import { useEffect, useState } from "react";
import { Order, PublicOrderShare } from "../types";
import {
  buildOrderShareUrl,
  buildOrderSummaryText,
  PUBLIC_STATUS_META,
} from "../utils/orderShare";
import { PublicOrderStatusView } from "./PublicOrderStatusView";

interface ShareOrderModalProps {
  order: Order;
  storeName: string;
  shareToken: string;
  publicShare: PublicOrderShare;
  isSyncing: boolean;
  onNotify?: (msg: string, icon?: string) => void;
  onClose: () => void;
}

export function ShareOrderModal({
  order,
  storeName,
  shareToken,
  publicShare,
  isSyncing,
  onNotify,
  onClose,
}: ShareOrderModalProps) {
  const shareUrl = buildOrderShareUrl(shareToken);
  const [summaryText, setSummaryText] = useState<string>(() =>
    buildOrderSummaryText(order, storeName, shareUrl)
  );
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [showCustomerPreview, setShowCustomerPreview] = useState(false);

  useEffect(() => {
    setSummaryText(buildOrderSummaryText(order, storeName, shareUrl));
  }, [order, storeName, shareUrl]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showCustomerPreview) {
          setShowCustomerPreview(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [showCustomerPreview, onClose]);

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        return ok;
      } catch {
        return false;
      }
    }
  };

  const handleCopyLink = async () => {
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedLink(true);
      onNotify?.("คัดลอกลิงก์ตรวจสอบสถานะออเดอร์แล้ว", "link");
      setTimeout(() => setCopiedLink(false), 2000);
    } else {
      onNotify?.("ไม่สามารถคัดลอกลิงก์อัตโนมัติได้ กรุณาคัดลอกจากช่องลิงก์", "error");
    }
  };

  const handleCopySummary = async () => {
    const ok = await copyTextToClipboard(summaryText);
    if (ok) {
      setCopiedSummary(true);
      onNotify?.("คัดลอกข้อความสรุปออเดอร์พร้อมลิงก์แล้ว", "content_copy");
      setTimeout(() => setCopiedSummary(false), 2000);
    } else {
      onNotify?.("ไม่สามารถคัดลอกข้อความได้ กรุณาเลือกคัดลอกด้วยตนเอง", "error");
    }
  };

  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: `สรุปออเดอร์ #${order.id} - ${storeName}`,
        text: summaryText,
        url: shareUrl,
      });
    } catch {
      // User dismissed native share sheet
    }
  };

  if (showCustomerPreview) {
    return (
      <div className="fixed inset-0 z-50 bg-surface overflow-y-auto">
        <PublicOrderStatusView
          shareToken={shareToken}
          initialShare={publicShare}
          isPreview
          onClosePreview={() => setShowCustomerPreview(false)}
        />
      </div>
    );
  }

  const statusMeta = PUBLIC_STATUS_META[order.status];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-surface-container-lowest border border-outline-variant/50 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Modal Header */}
        <div className="px-4 py-3.5 border-b border-surface-container flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-fixed text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">
                share
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-on-surface truncate">
                แชร์สรุปออเดอร์ #{order.id}
              </h2>
              <p className="text-[11.5px] text-on-surface-variant truncate">
                คุณ {order.customerName} · {statusMeta.shortLabel} · ฿
                {order.totalThb.toLocaleString()}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="ปิดหน้าต่างแชร์สรุปออเดอร์"
            onClick={onClose}
            className="w-8 h-8 rounded-lg text-on-surface-variant hover:bg-surface-container flex items-center justify-center cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[19px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex flex-col gap-4">
          {/* Tracking Link Section */}
          <div className="rounded-xl bg-primary-fixed/25 border border-primary/30 p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[12px] font-bold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-primary">
                  link
                </span>
                <span>ลิงก์ให้ลูกค้าเช็กสถานะผ่านเบราว์เซอร์</span>
              </span>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-secondary">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isSyncing ? "bg-primary animate-pulse" : "bg-secondary"
                  }`}
                />
                <span>
                  {isSyncing ? "กำลังอัปเดตลิงก์..." : "อัปเดตสถานะอัตโนมัติ"}
                </span>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="ลิงก์ตรวจสอบสถานะออเดอร์"
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[12px] font-mono text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="h-9 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">
                  {copiedLink ? "check" : "content_copy"}
                </span>
                <span>{copiedLink ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
              <p className="text-[11px] text-on-surface-variant">
                ลูกค้าเปิดดูสถานะแพ็คของและเลขพัสดุได้ทันทีโดยไม่ต้องล็อกอิน
              </p>
              <button
                type="button"
                onClick={() => setShowCustomerPreview(true)}
                className="text-[11.5px] font-semibold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[15px]">
                  visibility
                </span>
                <span>ดูตัวอย่างหน้าลูกค้า</span>
              </button>
            </div>
          </div>

          {/* Copy-Ready Message Summary */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="share-order-summary-textarea"
                className="text-[12px] font-bold text-on-surface flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px] text-secondary">
                  chat
                </span>
                <span>ข้อความสรุปออเดอร์ (ส่งทาง LINE / แชทได้ทันที)</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setSummaryText(buildOrderSummaryText(order, storeName, shareUrl))
                }
                className="text-[11px] font-semibold text-on-surface-variant hover:text-primary cursor-pointer"
              >
                รีเซ็ตข้อความ
              </button>
            </div>

            <textarea
              id="share-order-summary-textarea"
              rows={9}
              value={summaryText}
              onChange={(e) => setSummaryText(e.target.value)}
              className="w-full p-3 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[12.5px] leading-relaxed text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest resize-y"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-surface-container bg-surface-container-low/50 flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void handleCopySummary()}
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13px] font-semibold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">
              {copiedSummary ? "check_circle" : "content_copy"}
            </span>
            <span>
              {copiedSummary ? "คัดลอกเรียบร้อยแล้ว" : "คัดลอกข้อความ + ลิงก์"}
            </span>
          </button>

          {canNativeShare && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="min-h-[42px] px-3.5 rounded-xl bg-secondary text-on-secondary hover:opacity-90 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]">
                ios_share
              </span>
              <span>แชร์</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
