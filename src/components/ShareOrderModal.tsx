import { useEffect, useState } from "react";
import { Order, ProductItem, PublicOrderShare } from "../types";
import { resolveOrderItemImage } from "../utils/orderItemImage";
import {
  buildOrderShareTitle,
  buildOrderShareUrl,
  buildOrderSummaryText,
  buildQuickShareText,
  formatOrderOwnerLabel,
  PUBLIC_STATUS_META,
} from "../utils/orderShare";
import { PublicOrderStatusView } from "./PublicOrderStatusView";
import { ResilientImage } from "./ResilientImage";

interface ShareOrderModalProps {
  order: Order;
  products?: ProductItem[];
  storeName: string;
  shareToken: string;
  publicShare: PublicOrderShare;
  isSyncing: boolean;
  onUpdateShareCustomerName?: (displayName: string) => void;
  onNotify?: (msg: string, icon?: string) => void;
  onClose: () => void;
}

export function ShareOrderModal({
  order,
  products,
  storeName,
  shareToken,
  publicShare,
  isSyncing,
  onUpdateShareCustomerName,
  onNotify,
  onClose,
}: ShareOrderModalProps) {
  const shareUrl = buildOrderShareUrl(shareToken);
  const [shareRecipientName, setShareRecipientName] = useState<string>(
    () => (publicShare.customerName || order.customerName || "").trim()
  );
  const [appliedRecipientName, setAppliedRecipientName] = useState<string>(
    () => (publicShare.customerName || order.customerName || "").trim()
  );
  const [summaryText, setSummaryText] = useState<string>(() =>
    buildOrderSummaryText(
      order,
      storeName,
      shareUrl,
      publicShare.customerName || order.customerName
    )
  );
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedQuick, setCopiedQuick] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [showCustomerPreview, setShowCustomerPreview] = useState(false);

  const effectiveName = appliedRecipientName || order.customerName || "ลูกค้า";
  const ownerLabel = formatOrderOwnerLabel(effectiveName);
  const shareTitle = buildOrderShareTitle(effectiveName, order.id);
  const totalQty = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const isNameDirty =
    shareRecipientName.trim().length > 0 &&
    shareRecipientName.trim() !== appliedRecipientName;

  useEffect(() => {
    setSummaryText(
      buildOrderSummaryText(order, storeName, shareUrl, effectiveName)
    );
  }, [order, storeName, shareUrl, effectiveName]);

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

  const handleApplyRecipientName = () => {
    const clean = shareRecipientName.trim().slice(0, 120);
    if (!clean) return;
    setAppliedRecipientName(clean);
    onUpdateShareCustomerName?.(clean);
    onNotify?.(
      `อัปเดตชื่อบนลิงก์แชร์เป็น "${formatOrderOwnerLabel(clean)}" แล้ว`,
      "person"
    );
  };

  const handleCopyLink = async () => {
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedLink(true);
      onNotify?.(`คัดลอกลิงก์ออเดอร์ของ${ownerLabel}แล้ว`, "link");
      setTimeout(() => setCopiedLink(false), 2000);
    } else {
      onNotify?.("ไม่สามารถคัดลอกลิงก์อัตโนมัติได้ กรุณาคัดลอกจากช่องลิงก์", "error");
    }
  };

  const handleCopyQuickLine = async () => {
    const quickText = buildQuickShareText(order, shareUrl, effectiveName);
    const ok = await copyTextToClipboard(quickText);
    if (ok) {
      setCopiedQuick(true);
      onNotify?.(`คัดลอกชื่อ (${ownerLabel}) พร้อมลิงก์แล้ว`, "content_copy");
      setTimeout(() => setCopiedQuick(false), 2000);
    } else {
      onNotify?.("ไม่สามารถคัดลอกข้อความได้ กรุณาเลือกคัดลอกด้วยตนเอง", "error");
    }
  };

  const handleCopySummary = async () => {
    const ok = await copyTextToClipboard(summaryText);
    if (ok) {
      setCopiedSummary(true);
      onNotify?.(`คัดลอกสรุปออเดอร์ของ${ownerLabel}พร้อมลิงก์แล้ว`, "content_copy");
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
        title: `${shareTitle} · DénewStock`,
        text: summaryText,
        url: shareUrl,
      });
    } catch {
      // User dismissed native share sheet
    }
  };

  const previewSharePayload: PublicOrderShare = {
    ...publicShare,
    customerName: effectiveName,
  };

  if (showCustomerPreview) {
    return (
      <div className="fixed inset-0 z-50 bg-surface overflow-y-auto">
        <PublicOrderStatusView
          shareToken={shareToken}
          initialShare={previewSharePayload}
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
            <div className="w-9 h-9 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">
                share
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-on-surface truncate">
                แชร์ออเดอร์ของ{ownerLabel}
              </h2>
              <p className="text-[11.5px] text-on-surface-variant truncate tabular-nums">
                #{order.id} · {statusMeta.shortLabel} · ฿
                {order.totalThb.toLocaleString()}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="ปิดหน้าต่างแชร์ออเดอร์"
            title="ปิดหน้าต่าง"
            onClick={onClose}
            className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center justify-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
            <span>ปิด</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex flex-col gap-4">
          {/* Live Social / LINE Link Preview Card */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-bold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-primary">
                  preview
                </span>
                <span>ตัวอย่างชื่อที่จะขึ้นตอนส่งลิงก์ในแชท</span>
              </span>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-secondary">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isSyncing ? "bg-primary animate-pulse" : "bg-secondary"
                  }`}
                />
                <span>{isSyncing ? "กำลังอัปเดต..." : "พร้อมแชร์"}</span>
              </span>
            </div>

            {(() => {
              const firstResolved = order.items
                .map((item) => resolveOrderItemImage(item, products))
                .find((r) => Boolean(r.src));
              return (
                <div className="rounded-xl border border-outline-variant/50 bg-surface-container-low/65 overflow-hidden flex items-stretch">
                  <ResilientImage
                    src={firstResolved?.src || "/og-preview.jpg?v=2"}
                    fallbackSrc={firstResolved?.fallbackSrc || "/og-preview.jpg?v=2"}
                    alt={`สินค้าในออเดอร์ #${order.id}`}
                    className="w-24 sm:w-28 h-24 object-cover shrink-0 bg-surface-container"
                  />
                  <div className="p-2.5 min-w-0 flex-1 flex flex-col justify-center gap-0.5">
                    <p className="text-[12.5px] font-bold text-on-surface line-clamp-2 leading-snug">
                      {shareTitle} · DénewStock
                    </p>
                    <p className="text-[11px] text-on-surface-variant line-clamp-2 leading-snug tabular-nums">
                      สรุปออเดอร์ของ{ownerLabel} · {totalQty} ชิ้น · ยอดรวม ฿
                      {order.totalThb.toLocaleString()} · สถานะ: {statusMeta.shortLabel}
                    </p>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Ordered Items Product Images Strip */}
          {order.items.length > 0 && (
            <div className="rounded-xl bg-surface-container-low/75 border border-outline-variant/45 p-3 flex flex-col gap-2">
              <span className="text-[11.5px] font-semibold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[15px] text-primary">
                  shopping_bag
                </span>
                <span>สินค้าในออเดอร์นี้ ({order.items.length} รายการ · {totalQty} ชิ้น)</span>
              </span>
              <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
                {order.items.map((item, idx) => {
                  const resolvedImg = resolveOrderItemImage(item, products);
                  return (
                    <div
                      key={`${order.id}-share-${item.sku}-${item.colorName || idx}`}
                      className="flex items-center justify-between gap-2 bg-surface-container-lowest p-1.5 rounded-lg border border-outline-variant/30"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ResilientImage
                          src={resolvedImg.src}
                          fallbackSrc={resolvedImg.fallbackSrc}
                          fallbackUrls={resolvedImg.fallbackUrls}
                          alt={item.name}
                          eager
                          className="w-12 h-12 rounded-lg object-cover shrink-0 bg-surface-container border border-outline-variant/30"
                        />
                        <div className="min-w-0">
                          <p className="text-[12px] font-semibold text-on-surface truncate">
                            {item.name}
                          </p>
                          <p className="text-[10.5px] text-on-surface-variant truncate">
                            {item.sku}
                            {item.colorName ? ` · สี${item.colorName}` : ""}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11.5px] font-semibold text-on-surface tabular-nums shrink-0">
                        x{item.quantity} · ฿{(item.quantity * item.unitPriceThb).toLocaleString()}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Editable Display Name for Share */}
          <div className="rounded-xl bg-surface-container-low/75 border border-outline-variant/45 p-3 flex flex-col gap-1.5">
            <label
              htmlFor="share-recipient-name-input"
              className="text-[11.5px] font-semibold text-on-surface flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[15px] text-primary">
                person
              </span>
              <span>ชื่อเจ้าของออเดอร์ที่จะแสดงตอนแชร์</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="share-recipient-name-input"
                type="text"
                maxLength={120}
                value={shareRecipientName}
                onChange={(e) => setShareRecipientName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && isNameDirty) {
                    e.preventDefault();
                    handleApplyRecipientName();
                  }
                }}
                placeholder="ระบุชื่อลูกค้าที่จะแสดงตอนแชร์"
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/55 text-[12.5px] font-medium text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="button"
                disabled={!isNameDirty}
                onClick={handleApplyRecipientName}
                className="h-9 px-3 rounded-lg bg-secondary text-on-secondary hover:opacity-90 disabled:opacity-45 text-[12px] font-semibold shrink-0 cursor-pointer disabled:cursor-not-allowed transition-opacity"
              >
                อัปเดตชื่อ
              </button>
            </div>
          </div>

          {/* Tracking Link Section */}
          <div className="rounded-xl bg-primary-fixed/25 border border-primary/30 p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[12px] font-bold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-primary">
                  link
                </span>
                <span>ลิงก์ออเดอร์ของ{ownerLabel}</span>
              </span>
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

            <button
              type="button"
              onClick={() => void handleCopyQuickLine()}
              className="h-9 px-3 rounded-lg bg-surface-container-lowest border border-primary/30 text-on-surface hover:bg-primary-fixed/40 text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[16px] text-primary">
                {copiedQuick ? "check_circle" : "quickreply"}
              </span>
              <span className="truncate">
                {copiedQuick
                  ? `คัดลอกชื่อ (${ownerLabel}) + ลิงก์แล้ว`
                  : `คัดลอกแบบสั้น: ออเดอร์ของ${ownerLabel} + ลิงก์`}
              </span>
            </button>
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
                <span>ข้อความสรุปออเดอร์ (ขึ้นชื่อลูกค้าบรรทัดแรก)</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setSummaryText(
                    buildOrderSummaryText(order, storeName, shareUrl, effectiveName)
                  )
                }
                className="text-[11px] font-semibold text-on-surface-variant hover:text-primary cursor-pointer"
              >
                รีเซ็ตข้อความ
              </button>
            </div>

            <textarea
              id="share-order-summary-textarea"
              rows={8}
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
            <span className="truncate">
              {copiedSummary
                ? "คัดลอกเรียบร้อยแล้ว"
                : `คัดลอกสรุป (${ownerLabel}) + ลิงก์`}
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
