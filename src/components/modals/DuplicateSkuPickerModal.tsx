import { ProductItem, RoleMode } from "../../types";
import { resolveProductDisplayImage } from "../../utils/orderItemImage";
import { ResilientImage } from "../ResilientImage";

interface DuplicateSkuPickerModalProps {
  sku: string;
  role: RoleMode;
  candidates: ProductItem[];
  rowLabel?: string;
  allowCreateNew?: boolean;
  onSelectProduct: (product: ProductItem) => void;
  onCreateNew?: () => void;
  onClose: () => void;
}

export function DuplicateSkuPickerModal({
  sku,
  role,
  candidates,
  rowLabel,
  allowCreateNew = true,
  onSelectProduct,
  onCreateNew,
  onClose,
}: DuplicateSkuPickerModalProps) {
  return (
    <div
      className="fixed inset-0 z-[70] bg-on-surface/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`เลือกสินค้ารหัสซ้ำ ${sku}`}
        className="w-full sm:max-w-lg bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-xl border border-amber-300/80 max-h-[86vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-amber-200/80 bg-amber-50/75 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[22px]">
                warning
              </span>
            </div>
            <div className="min-w-0">
              <h3 className="text-[15.5px] font-bold text-amber-950 leading-snug">
                พบรหัสสินค้า{" "}
                <span className="font-mono px-1.5 py-0.5 rounded bg-white border border-amber-300 text-amber-900">
                  {sku}
                </span>{" "}
                มีอยู่แล้วในคลัง ({candidates.length} รายการ)
              </h3>
              <p className="text-[12px] text-amber-900/85 mt-0.5">
                {rowLabel ? `${rowLabel} · ` : ""}
                กรุณาเลือกว่าเป็นสินค้าตัวไหนที่ต้องการเพิ่มสต็อก
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="w-8 h-8 rounded-lg bg-white/85 hover:bg-white border border-amber-200 text-amber-900 flex items-center justify-center cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Matching Existing Products List */}
        <div className="p-4 overflow-y-auto flex flex-col gap-2.5">
          {candidates.map((product) => {
            const img = resolveProductDisplayImage(product);
            const isOut = product.stock <= 0;
            const isLow = !isOut && product.stock < 5;

            return (
              <button
                key={product.id}
                type="button"
                onClick={() => onSelectProduct(product)}
                className="w-full text-left rounded-xl p-2.5 bg-surface-container-lowest hover:bg-primary-fixed/25 border border-outline-variant/55 hover:border-primary transition-all flex items-center gap-3 cursor-pointer group"
              >
                <div
                  className={`relative w-16 h-16 rounded-xl overflow-hidden bg-surface-container shrink-0 ${
                    isOut
                      ? "border-2 border-red-500 ring-2 ring-red-500/25"
                      : isLow
                        ? "border-2 border-amber-400 ring-2 ring-amber-400/25"
                        : "border border-outline-variant/40"
                  }`}
                >
                  <ResilientImage
                    src={img.src}
                    fallbackSrc={img.fallbackSrc}
                    fallbackUrls={img.fallbackUrls}
                    alt={product.name}
                    className="w-full h-full object-cover"
                  />
                  {isOut && (
                    <span className="absolute inset-x-0 bottom-0 bg-red-600/90 text-white text-[9.5px] font-extrabold text-center py-0.5">
                      หมด
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-surface-container text-on-surface">
                      {product.sku}
                    </span>
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-surface-container-low border border-outline-variant/40 text-on-surface-variant truncate max-w-[140px]">
                      {product.category}
                    </span>
                  </div>
                  <p className="text-[13px] font-bold text-on-surface truncate mt-1">
                    {product.name}
                  </p>
                  <div className="flex items-center gap-2 text-[11.5px] tabular-nums text-on-surface-variant mt-0.5 flex-wrap">
                    <span
                      className={`font-bold ${
                        isOut
                          ? "text-red-600"
                          : isLow
                            ? "text-amber-700"
                            : "text-secondary"
                      }`}
                    >
                      {isOut ? "หมด (0 ใบ)" : `คงเหลือ ${product.stock} ใบ`}
                    </span>
                    <span>·</span>
                    <span className="font-semibold text-primary">
                      ขาย ฿{product.sellPriceThb.toLocaleString()}
                    </span>
                    {role === "owner" && product.landedCostThb > 0 && (
                      <>
                        <span>·</span>
                        <span>ทุน ฿{product.landedCostThb.toFixed(0)}</span>
                      </>
                    )}
                    {product.colors && product.colors.length > 0 && (
                      <>
                        <span>·</span>
                        <span>{product.colors.length} สี</span>
                      </>
                    )}
                  </div>
                </div>

                <span className="h-9 px-3 rounded-lg bg-primary text-on-primary group-hover:bg-primary-dim text-[12px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors">
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                  <span>เลือกตัวนี้</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-surface-container bg-surface-container-low/50 flex items-center justify-between gap-2 flex-wrap shrink-0">
          {allowCreateNew && onCreateNew ? (
            <button
              type="button"
              onClick={onCreateNew}
              className="h-9 px-3 rounded-xl bg-surface-container-lowest hover:bg-surface-container border border-outline-variant/60 text-on-surface text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[16px] text-primary">
                add
              </span>
              <span>ไม่ใช่ตัวเดิม · สร้างเป็นสินค้าใหม่แยกต่างหาก</span>
            </button>
          ) : (
            <span className="text-[11.5px] text-on-surface-variant">
              เลือกสินค้า 1 รายการเพื่อเพิ่มจำนวนสต็อก
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3.5 rounded-xl bg-surface-container text-on-surface-variant hover:text-on-surface text-[12px] font-semibold cursor-pointer"
          >
            ยกเลิก
          </button>
        </div>
      </div>
    </div>
  );
}
