import { useMemo, useState } from "react";
import { getThumbnailImageUrl } from "../../utils/image";
import { isSafePublicImageUrl } from "../../utils/orderShare";
import { ShopChatMessage } from "../../types";

import {
  getProductCategories,
  productHasCategory,
} from "../../utils/productCategories";

export interface ChatPickerProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  extraCategories?: string[];
  sellPriceThb: number;
  stock: number;
  imageUrl?: string;
  colorNames?: string[];
}

interface ChatProductPickerModalProps {
  open: boolean;
  products: ChatPickerProduct[];
  mode: "staff" | "customer";
  lang?: "th" | "zh";
  onClose: () => void;
  onSelectProduct: (product: ChatPickerProduct, sendImmediately: boolean) => void;
}

export function ChatProductPickerModal({
  open,
  products,
  mode,
  lang = "th",
  onClose,
  onSelectProduct,
}: ChatProductPickerModalProps) {
  const t = (th: string, zh: string) => (lang === "zh" ? zh : th);

  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [inStockOnly, setInStockOnly] = useState(false);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of products) {
      const cats = getProductCategories(p);
      const effectiveCats = cats.length > 0 ? cats : [t("ทั่วไป", "通用")];
      for (const cat of effectiveCats) {
        counts.set(cat, (counts.get(cat) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [products, lang]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (inStockOnly && p.stock <= 0) return false;
      if (selectedCategory !== "all") {
        const cats = getProductCategories(p);
        const matchesCat =
          cats.length > 0
            ? productHasCategory(p, selectedCategory)
            : t("ทั่วไป", "通用") === selectedCategory;
        if (!matchesCat) return false;
      }
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        getProductCategories(p).some((c) => c.toLowerCase().includes(q)) ||
        (p.colorNames || []).some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [products, query, selectedCategory, inStockOnly, lang]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={
        mode === "staff"
          ? "เลือกสินค้าในคลังเพื่อส่งให้ลูกค้า"
          : t("เลือกสินค้าในคลังเพื่อสอบถามร้าน", "选择库存商品咨询客服")
      }
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-outline-variant/45 flex flex-col max-h-[86dvh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3.5 border-b border-outline-variant/40 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">
                shopping_bag
              </span>
            </div>
            <div className="min-w-0">
              <h3 className="text-[15px] font-bold text-on-surface truncate leading-tight">
                {mode === "staff"
                  ? "เลือกสินค้าส่งให้ลูกค้า"
                  : t("เลือกสินค้าในคลังเพื่อถามร้าน", "选择商品咨询店员")}
              </h3>
              <p className="text-[11.5px] text-on-surface-variant tabular-nums">
                {t(
                  `สินค้าทั้งหมดในคลัง ${products.length.toLocaleString()} รายการ`,
                  `全部商品 ${products.length.toLocaleString()} 款`
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("ปิด", "关闭")}
            className="w-9 h-9 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="p-3.5 border-b border-outline-variant/35 flex flex-col gap-2.5 bg-surface-container-low/40">
          <div className="flex items-center gap-2">
            <div className="flex-1 flex items-center gap-2 h-10 px-3 rounded-xl bg-white border border-outline-variant/55 focus-within:border-primary">
              <span className="material-symbols-outlined text-[18px] text-on-surface-variant">
                search
              </span>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(
                  "ค้นหารหัสสินค้า (SKU), ชื่อรุ่น, สี หรือหมวดหมู่...",
                  "搜索货号、商品名、颜色或分类..."
                )}
                className="flex-1 min-w-0 bg-transparent text-[13px] text-on-surface focus:outline-none"
                autoFocus
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label={t("ล้างคำค้นหา", "清除搜索")}
                  className="text-on-surface-variant hover:text-on-surface cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    close
                  </span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setInStockOnly((v) => !v)}
              className={`h-10 px-3 rounded-xl text-[12px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                inStockOnly
                  ? "bg-primary text-on-primary border-primary"
                  : "bg-white text-on-surface border-outline-variant/55 hover:bg-surface-container-low"
              }`}
            >
              {t("เฉพาะพร้อมส่ง", "仅看现货")}
            </button>
          </div>

          {/* Category Horizontal Bar */}
          {categories.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className={`h-8 px-3 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  selectedCategory === "all"
                    ? "bg-primary text-on-primary"
                    : "bg-white border border-outline-variant/50 text-on-surface-variant hover:text-on-surface"
                }`}
              >
                {t("ทุกหมวด", "全部")} ({products.length})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedCategory(cat.name)}
                  className={`h-8 px-3 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    selectedCategory === cat.name
                      ? "bg-primary text-on-primary"
                      : "bg-white border border-outline-variant/50 text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {cat.name} ({cat.count})
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Product List */}
        <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-on-surface-variant flex flex-col items-center gap-2">
              <span className="material-symbols-outlined text-[32px] opacity-60">
                search_off
              </span>
              <p className="text-[13.5px] font-semibold text-on-surface">
                {t("ไม่พบสินค้าที่ตรงกับคำค้นหา", "未找到匹配的商品")}
              </p>
              <p className="text-[12px]">
                {t(
                  "ลองค้นหาด้วยรหัสสินค้าหรือเปลี่ยนหมวดหมู่ดูนะคะ",
                  "请尝试其他货号或切换分类"
                )}
              </p>
            </div>
          ) : (
            filtered.slice(0, 120).map((prod) => {
              const safeThumb =
                prod.imageUrl && isSafePublicImageUrl(prod.imageUrl)
                  ? getThumbnailImageUrl(prod.imageUrl)
                  : "";
              const isOut = prod.stock <= 0;
              return (
                <div
                  key={prod.id}
                  className="rounded-xl border border-outline-variant/45 bg-white hover:border-primary/45 p-2.5 flex items-center gap-3 transition-colors"
                >
                  {safeThumb ? (
                    <img
                      src={safeThumb}
                      alt={prod.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-xl object-cover border border-outline-variant/30 shrink-0 bg-surface-container-low"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-surface-container-low border border-outline-variant/30 flex items-center justify-center shrink-0 text-on-surface-variant">
                      <span className="material-symbols-outlined text-[22px]">
                        shopping_bag
                      </span>
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-on-surface-variant">
                      <span className="font-mono font-bold text-on-surface">
                        {prod.sku}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{prod.category}</span>
                    </div>
                    <p className="text-[13px] font-bold text-on-surface truncate leading-snug mt-0.5">
                      {prod.name}
                    </p>
                    <div className="flex items-center gap-2 mt-0.5 text-[11.5px] tabular-nums">
                      <span className="font-extrabold text-primary">
                        ฿{prod.sellPriceThb.toLocaleString()}
                      </span>
                      <span aria-hidden="true" className="text-outline-variant">
                        ·
                      </span>
                      <span
                        className={
                          isOut
                            ? "text-error font-semibold"
                            : "text-[#146e48] font-semibold"
                        }
                      >
                        {isOut
                          ? t("สินค้าหมด", "暂无库存")
                          : t(
                              `คงเหลือ ${prod.stock.toLocaleString()}`,
                              `库存 ${prod.stock.toLocaleString()}`
                            )}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectProduct(prod, false)}
                      className="h-8 px-2.5 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[11.5px] font-semibold text-on-surface whitespace-nowrap cursor-pointer"
                    >
                      {t("แนบพิมพ์ถาม", "附带提问")}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectProduct(prod, true)}
                      className="h-8 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[11.5px] font-bold whitespace-nowrap cursor-pointer"
                    >
                      {mode === "staff" ? "ส่งทันที" : t("ส่งเลย", "立即发送")}
                    </button>
                  </div>
                </div>
              );
            })
          )}
          {filtered.length > 120 && (
            <p className="text-center text-[11.5px] text-on-surface-variant py-2">
              {t(
                `แสดง 120 รายการแรกจาก ${filtered.length.toLocaleString()} รายการ — พิมพ์ค้นหาเพื่อกรองเพิ่มเติม`,
                `已显示前 120 项（共 ${filtered.length.toLocaleString()} 项），请输入关键词筛选`
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

interface ChatMessageAttachmentsProps {
  msg: ShopChatMessage;
  isOwnBubble: boolean;
  lang?: "th" | "zh";
  onZoomImage: (url: string) => void;
  onOpenProduct?: (msg: ShopChatMessage) => void;
}

export function ChatMessageAttachments({
  msg,
  isOwnBubble,
  lang = "th",
  onZoomImage,
  onOpenProduct,
}: ChatMessageAttachmentsProps) {
  const t = (th: string, zh: string) => (lang === "zh" ? zh : th);
  const safeProdImg =
    msg.productImageUrl && isSafePublicImageUrl(msg.productImageUrl)
      ? getThumbnailImageUrl(msg.productImageUrl)
      : "";
  const safePhoto =
    msg.imageUrl && isSafePublicImageUrl(msg.imageUrl) ? msg.imageUrl : "";

  return (
    <>
      {/* Rich Product Card Attachment */}
      {msg.productName && (
        <div
          className={`mb-2 rounded-xl overflow-hidden border ${
            isOwnBubble
              ? "bg-white/15 border-white/25 text-on-primary"
              : "bg-surface-container-low/75 border-outline-variant/45 text-on-surface"
          }`}
        >
          <div className="p-2 flex items-center gap-2.5">
            {safeProdImg ? (
              <button
                type="button"
                onClick={() => onZoomImage(msg.productImageUrl || safeProdImg)}
                className="w-12 h-12 rounded-lg overflow-hidden shrink-0 border border-black/10 cursor-pointer bg-white"
              >
                <img
                  src={safeProdImg}
                  alt={msg.productName}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </button>
            ) : (
              <div
                className={`w-11 h-11 rounded-lg flex items-center justify-center shrink-0 ${
                  isOwnBubble
                    ? "bg-white/20 text-on-primary"
                    : "bg-primary-fixed/70 text-on-primary-fixed"
                }`}
              >
                <span className="material-symbols-outlined text-[20px]">
                  shopping_bag
                </span>
              </div>
            )}

            <div className="flex-1 min-w-0">
              {msg.productSku && (
                <p
                  className={`text-[10.5px] font-mono font-bold truncate ${
                    isOwnBubble ? "text-on-primary/85" : "text-on-surface-variant"
                  }`}
                >
                  {msg.productSku}
                </p>
              )}
              <p className="text-[12.5px] font-bold leading-snug line-clamp-2">
                {msg.productName}
              </p>
              <div className="flex items-center gap-2 mt-0.5 text-[11.5px] tabular-nums">
                {typeof msg.productPriceThb === "number" && (
                  <span
                    className={`font-extrabold ${
                      isOwnBubble ? "text-on-primary" : "text-primary"
                    }`}
                  >
                    ฿{msg.productPriceThb.toLocaleString()}
                  </span>
                )}
                {typeof msg.productStock === "number" && (
                  <span
                    className={
                      isOwnBubble
                        ? "text-on-primary/85 text-[10.5px]"
                        : msg.productStock > 0
                          ? "text-[#146e48] font-semibold text-[10.5px]"
                          : "text-error font-semibold text-[10.5px]"
                    }
                  >
                    {msg.productStock > 0
                      ? t(
                          `พร้อมส่ง (${msg.productStock})`,
                          `现货 (${msg.productStock})`
                        )
                      : t("สินค้าหมด", "售罄")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {onOpenProduct && (
            <button
              type="button"
              onClick={() => onOpenProduct(msg)}
              className={`w-full py-1.5 px-2.5 text-[11.5px] font-bold border-t flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                isOwnBubble
                  ? "border-white/20 hover:bg-white/15 text-on-primary"
                  : "border-outline-variant/35 bg-white hover:bg-primary-fixed/40 text-primary"
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">
                open_in_new
              </span>
              <span>{t("ดูสินค้า / กดสั่งซื้อ", "查看商品 / 立即下单")}</span>
            </button>
          )}
        </div>
      )}

      {/* Attached Photo Thumbnail */}
      {safePhoto && (
        <button
          type="button"
          onClick={() => onZoomImage(safePhoto)}
          className="mb-2 block rounded-xl overflow-hidden border border-black/10 max-w-[230px] cursor-pointer group relative bg-black/5"
        >
          <img
            src={getThumbnailImageUrl(safePhoto)}
            alt={t("รูปภาพในแชท", "聊天图片")}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full max-h-56 object-cover block"
          />
          <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/55 text-white flex items-center justify-center opacity-90 group-hover:opacity-100">
            <span className="material-symbols-outlined text-[16px]">
              zoom_in
            </span>
          </span>
        </button>
      )}
    </>
  );
}

export function ChatImageLightbox({
  imageUrl,
  onClose,
}: {
  imageUrl: string | null;
  onClose: () => void;
}) {
  if (!imageUrl || !isSafePublicImageUrl(imageUrl)) return null;
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="ปิดรูปภาพ"
        className="fixed top-4 right-4 w-10 h-10 rounded-full bg-white/90 text-on-surface flex items-center justify-center shadow-md cursor-pointer"
      >
        <span className="material-symbols-outlined text-[22px]">close</span>
      </button>
      <img
        src={imageUrl}
        alt="ขยายรูปภาพในแชท"
        referrerPolicy="no-referrer"
        onClick={(e) => e.stopPropagation()}
        className="max-w-full max-h-[86dvh] rounded-2xl object-contain shadow-2xl"
      />
    </div>
  );
}
