import { useEffect, useState } from "react";
import { PublicShopCatalog, RoleMode } from "../types";
import {
  buildShopOrderUrl,
  buildShopShareMessage,
  SHOP_SHARE_COVER_URL,
  SHOP_SHARE_TITLE,
} from "../utils/shopOrderLink";
import {
  getProductCategories,
  productHasCategory,
  productMatchesAnyCategory,
} from "../utils/productCategories";
import { PublicShopOrderView } from "./PublicShopOrderView";

interface ShareShopLinkModalProps {
  role: RoleMode;
  storeName: string;
  shopToken: string;
  shopEnabled: boolean;
  catalogPreview: PublicShopCatalog;
  isSyncing: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onRegenerateToken: () => void;
  onForceSyncNow?: () => void;
  onNotify?: (msg: string, icon?: string) => void;
  onClose: () => void;
}

export function ShareShopLinkModal({
  role,
  storeName,
  shopToken,
  shopEnabled,
  catalogPreview,
  isSyncing,
  onToggleEnabled,
  onRegenerateToken,
  onForceSyncNow,
  onNotify,
  onClose,
}: ShareShopLinkModalProps) {
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);

  const shopUrl = buildShopOrderUrl(shopToken, selectedCategories);
  const shareMessage = buildShopShareMessage(
    storeName,
    shopUrl,
    selectedCategories
  );

  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);

  const availableCategories = Array.from(
    new Set([
      ...(catalogPreview.categories || []),
      ...catalogPreview.products.flatMap((p) => getProductCategories(p)),
    ])
  ).filter((c) => c && c.trim().length > 0);

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const filteredPreviewProducts =
    selectedCategories.length > 0
      ? catalogPreview.products.filter((p) =>
          productMatchesAnyCategory(p, selectedCategories)
        )
      : catalogPreview.products;

  const inStockCount = filteredPreviewProducts.filter((p) => p.stock > 0).length;

  useEffect(() => {
    let active = true;
    void import("qrcode")
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(shopUrl, {
          width: 280,
          margin: 2,
          color: { dark: "#1e293b", light: "#ffffff" },
        })
      )
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [shopUrl]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showPreview) setShowPreview(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [showPreview, onClose]);

  const copyText = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    }
  };

  const handleCopyLink = async () => {
    const ok = await copyText(shopUrl);
    if (ok) {
      setCopiedLink(true);
      onNotify?.("คัดลอกลิงก์สั่งซื้อสำหรับลูกค้าแล้ว", "link");
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleCopyMessage = async () => {
    const ok = await copyText(shareMessage);
    if (ok) {
      setCopiedMsg(true);
      onNotify?.("คัดลอกข้อความพร้อมลิงก์สั่งซื้อแล้ว", "content_copy");
      setTimeout(() => setCopiedMsg(false), 2000);
    }
  };

  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: SHOP_SHARE_TITLE,
        text: shareMessage,
        url: shopUrl,
      });
    } catch {
      // dismissed
    }
  };

  if (showPreview) {
    return (
      <div className="fixed inset-0 z-50 bg-white overflow-y-auto">
        <PublicShopOrderView
          shopToken={shopToken}
          initialCatalog={catalogPreview}
          initialCategories={selectedCategories}
          isPreview
          onClosePreview={() => setShowPreview(false)}
        />
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white border border-outline-variant/50 rounded-t-2xl sm:rounded-2xl shadow-md overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-surface-container flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#d6ecff] text-[#1755a3] flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[21px]">
                storefront
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-on-surface truncate">
                ลิงก์สั่งซื้อสำหรับลูกค้า (เห็นเฉพาะคลังสินค้า)
              </h2>
              <p className="text-[11.5px] text-on-surface-variant truncate tabular-nums">
                พร้อมส่ง {inStockCount} รุ่น · ออเดอร์ใหม่จะเด้งเข้าหน้าร้านอัตโนมัติ
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="ปิดหน้าต่างลิงก์สั่งซื้อลูกค้า"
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
          {/* Privacy Isolation Notice */}
          <div className="rounded-xl bg-[#e8fbf0] border border-[#95e3bb] p-3 flex items-start gap-2.5">
            <span className="material-symbols-outlined text-[19px] text-[#146e48] shrink-0 mt-0.5">
              verified_user
            </span>
            <p className="text-[12px] text-[#125537] leading-relaxed">
              <strong>แยกข้อมูลปลอดภัย 100%:</strong> ลูกค้าที่เปิดลิงก์นี้จะเห็น
              <strong>เฉพาะสินค้าและสต็อกพร้อมขายในคลังเท่านั้น</strong>{" "}
              ไม่เห็นต้นทุน บัญชีรายรับ-รายจ่าย รายชื่อลูกค้า หรือออเดอร์ของคนอื่น
            </p>
          </div>

          {/* Open / Pause Toggle */}
          <div className="rounded-xl bg-surface-container-low/75 border border-outline-variant/45 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-on-surface">
                {shopEnabled ? "เปิดรับออเดอร์จากลิงก์อยู่" : "ปิดรับออเดอร์ชั่วคราว"}
              </p>
              <p className="text-[11px] text-on-surface-variant">
                {isSyncing
                  ? "กำลังซิงก์รายการสินค้าในคลังล่าสุด..."
                  : shopEnabled
                    ? "ลูกค้าสามารถกดเลือกสินค้าและส่งออเดอร์เข้ามาได้ทันที"
                    : "ลูกค้าจะเห็นข้อความว่าร้านปิดรับออเดอร์ชั่วคราว"}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={shopEnabled}
              onClick={() => onToggleEnabled(!shopEnabled)}
              className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 ${
                shopEnabled ? "bg-[#22c55e]" : "bg-outline-variant/70"
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  shopEnabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {/* Multi-Category Share Filter (Curate links like เป้สีหวาน + เป้ผ้าเกาหลี + เป้นักเรียน) */}
          {availableCategories.length > 0 && (
            <div className="rounded-xl bg-surface-container-low/75 border border-outline-variant/45 p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-bold text-on-surface flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[17px] text-primary">
                    category
                  </span>
                  <span>เลือกหมวดหมู่ที่จะส่งให้ลูกค้า (เลือกได้หลายหมวด)</span>
                </span>
                {selectedCategories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategories([])}
                    className="text-[11px] font-semibold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    แสดงทุกหมวด
                  </button>
                )}
              </div>
              <p className="text-[11px] text-on-surface-variant leading-snug">
                {selectedCategories.length === 0
                  ? "ตอนนี้ลิงก์จะแสดงสินค้าทุกหมวดในร้าน — แตะเลือกหลายหมวดด้านล่างหากต้องการส่งเฉพาะกลุ่มสินค้าให้ลูกค้าดู"
                  : `ลิงก์นี้จะเปิดแสดงเฉพาะ ${selectedCategories.length} หมวดที่เลือก (${filteredPreviewProducts.length} รุ่น · พร้อมส่ง ${inStockCount} รุ่น)`}
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pt-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className={`h-8 px-2.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer flex items-center gap-1 ${
                    selectedCategories.length === 0
                      ? "bg-primary text-on-primary shadow-2xs"
                      : "bg-white border border-outline-variant/55 text-on-surface-variant hover:border-primary/50"
                  }`}
                >
                  <span>ทั้งหมด ({catalogPreview.products.length})</span>
                </button>
                {availableCategories.map((cat) => {
                  const isSelected = selectedCategories.includes(cat);
                  const countInCat = catalogPreview.products.filter((p) =>
                    productHasCategory(p, cat)
                  ).length;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`h-8 px-2.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer flex items-center gap-1 ${
                        isSelected
                          ? "bg-primary text-on-primary shadow-2xs"
                          : "bg-white border border-outline-variant/55 text-on-surface hover:border-primary/50"
                      }`}
                    >
                      {isSelected && (
                        <span className="material-symbols-outlined text-[14px]">
                          check
                        </span>
                      )}
                      <span>{cat}</span>
                      <span
                        className={`text-[10.5px] tabular-nums ${
                          isSelected ? "opacity-90" : "text-on-surface-variant"
                        }`}
                      >
                        ({countInCat})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Link Copy Box + Social Share Cover Preview */}
          <div className="rounded-xl bg-[#ebf6ff]/70 border border-[#9fd0ff] p-3 flex flex-col gap-2.5">
            <div className="rounded-xl overflow-hidden border border-outline-variant/45 bg-white shadow-2xs">
              <div className="aspect-[16/9] w-full bg-[#fff5fa] overflow-hidden">
                <img
                  src={SHOP_SHARE_COVER_URL}
                  alt={SHOP_SHARE_TITLE}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2 bg-white border-t border-surface-container">
                <div className="min-w-0">
                  <p className="text-[12px] font-bold text-on-surface truncate">
                    {SHOP_SHARE_TITLE}
                  </p>
                  <p className="text-[10.5px] text-on-surface-variant truncate">
                    หน้าปกที่ลูกค้าจะเห็นตอนแชร์ลิงก์ผ่าน LINE / แชท
                  </p>
                </div>
                <img
                  src="/icon.svg"
                  alt="โลโก้ร้าน"
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-lg shrink-0 shadow-2xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[12px] font-bold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-[#1755a3]">
                  link
                </span>
                <span>ชื่อตอนแชร์ลิงก์: {SHOP_SHARE_TITLE}</span>
              </span>
              <div className="flex items-center gap-3">
                {onForceSyncNow && (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={onForceSyncNow}
                    className="text-[11.5px] font-semibold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <span
                      className={`material-symbols-outlined text-[15px] ${
                        isSyncing ? "animate-spin" : ""
                      }`}
                    >
                      sync
                    </span>
                    <span>{isSyncing ? "กำลังอัปเดต..." : "อัปเดตลิงก์ตอนนี้"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPreview(true)}
                  className="text-[11.5px] font-semibold text-[#1755a3] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">
                    visibility
                  </span>
                  <span>ดูตัวอย่างหน้าลูกค้า</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                value={shopUrl}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="ลิงก์สั่งซื้อสินค้าสำหรับลูกค้า"
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-white border border-outline-variant/55 text-[12px] font-mono text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="h-9 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[12px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">
                  {copiedLink ? "check" : "content_copy"}
                </span>
                <span>{copiedLink ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}</span>
              </button>
            </div>
          </div>

          {/* QR Code for Customer Ordering */}
          {qrDataUrl && (
            <div className="rounded-xl border border-outline-variant/45 bg-surface-container-low/40 p-3 flex items-center gap-3.5">
              <img
                src={qrDataUrl}
                alt="QR Code สั่งซื้อสินค้า"
                loading="lazy"
                decoding="async"
                className="w-24 h-24 rounded-xl border border-outline-variant/40 bg-white p-1 shrink-0"
              />
              <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                <p className="text-[13px] font-bold text-on-surface">
                  QR Code สแกนสั่งซื้อสินค้า
                </p>
                <p className="text-[11.5px] text-on-surface-variant leading-snug">
                  ตั้งไว้หน้าร้านหรือส่งรูปให้ลูกค้าสแกนเปิดแค็ตตาล็อกคลังสินค้าได้ทันที
                </p>
                <a
                  href={qrDataUrl}
                  download={`Shop-QR-${storeName || "DenewStock"}.png`}
                  className="h-8 px-3 rounded-lg bg-white border border-outline-variant/55 hover:border-primary text-on-surface text-[11.5px] font-semibold inline-flex items-center gap-1 w-fit"
                >
                  <span className="material-symbols-outlined text-[15px]">
                    download
                  </span>
                  <span>บันทึกรูป QR</span>
                </a>
              </div>
            </div>
          )}

          {/* Owner-only Regenerate Link */}
          {role === "owner" && (
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-surface-container">
              <span className="text-[11.5px] text-on-surface-variant">
                ต้องการเปลี่ยนลิงก์สั่งซื้อใหม่?
              </span>
              {confirmRegenerate ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onRegenerateToken();
                      setConfirmRegenerate(false);
                    }}
                    className="h-8 px-2.5 rounded-lg bg-error text-on-error text-[11px] font-semibold cursor-pointer"
                  >
                    ยืนยันสร้างลิงก์ใหม่
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRegenerate(false)}
                    className="h-8 px-2 rounded-lg bg-surface-container text-on-surface-variant text-[11px] cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRegenerate(true)}
                  className="text-[11.5px] font-semibold text-on-surface-variant hover:text-error inline-flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">
                    autorenew
                  </span>
                  <span>รีเซ็ตสร้างลิงก์ใหม่</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-surface-container bg-surface-container-low/50 flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void handleCopyMessage()}
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13px] font-semibold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">
              {copiedMsg ? "check_circle" : "content_copy"}
            </span>
            <span>
              {copiedMsg ? "คัดลอกข้อความแล้ว" : "คัดลอกข้อความ + ลิงก์ส่งลูกค้า"}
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
