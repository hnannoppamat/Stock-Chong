import { useMemo, useState } from "react";
import {
  Order,
  OrderChangeRequestItem,
  OrderChangeRequestType,
  ProductItem,
} from "../../types";
import { getThumbnailImageUrl } from "../../utils/image";
import { useIosScrollLock } from "../../utils/iosScrollLock";
import { resolveOrderItemImage } from "../../utils/orderItemImage";

export interface OrderChangeRequestSubmission {
  orderId: string;
  customerName: string;
  type: OrderChangeRequestType;
  reason: string;
  requestedBy: string;
  items: OrderChangeRequestItem[];
  replacementProductId?: string;
  replacementProductName?: string;
  replacementSku?: string;
  replacementColorName?: string;
  replacementColorHex?: string;
  replacementUnitPriceThb?: number;
  replacementImageUrl?: string;
}

interface OrderChangeRequestModalProps {
  order: Order;
  mode: "exchange" | "return";
  products: ProductItem[];
  staffNames: string[];
  onClose: () => void;
  onSubmit: (payload: OrderChangeRequestSubmission) => void;
}

interface ReplacementChoice {
  productId: string;
  colorName: string;
}

const EXCHANGE_REASONS = [
  "สินค้ามีตำหนิ / ชำรุด",
  "ส่งผิดสี / ผิดรุ่น",
  "ลูกค้าขอเปลี่ยนรุ่น / รหัสสินค้า",
  "อุปกรณ์ / อะไหล่ไม่ครบ",
];

const RETURN_REASONS = [
  "ลูกค้าต้องการคืนบางรายการ",
  "สินค้ามีตำหนิ (ลูกค้าขอคืน)",
  "ลูกค้าสั่งเกิน / ไม่ตรงความต้องการ",
  "ส่งสินค้าไม่ตรงตามออเดอร์",
];

const LAST_STAFF_STORAGE_KEY = "denew_last_staff_name";

function getInitialStaffName(): string {
  try {
    return window.sessionStorage.getItem(LAST_STAFF_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function OrderChangeRequestModal({
  order,
  mode,
  products,
  staffNames,
  onClose,
  onSubmit,
}: OrderChangeRequestModalProps) {
  useIosScrollLock(true);

  const itemAvailability = useMemo(
    () =>
      order.items.map((item, idx) => {
        const returned = Math.max(0, Math.round(item.returnedQuantity ?? 0));
        const available = Math.max(0, item.quantity - returned);
        return { item, idx, returned, available };
      }),
    [order.items]
  );

  const availableEntries = useMemo(
    () => itemAvailability.filter((e) => e.available > 0),
    [itemAvailability]
  );

  // Exchange mode subtype
  const [exchangeType, setExchangeType] = useState<
    "exchange_same" | "exchange_different"
  >("exchange_same");

  // Unified multi-item selection map (itemIndex -> quantity) for BOTH exchange & return
  const [selectedQtyByIndex, setSelectedQtyByIndex] = useState<
    Record<number, number>
  >(() => {
    const init: Record<number, number> = {};
    const first = itemAvailability.find((e) => e.available > 0);
    if (first) {
      init[first.idx] = 1;
    }
    return init;
  });

  // Per-item replacement product picker (for exchange_different)
  const [productSearch, setProductSearch] = useState("");
  const [replacementByIndex, setReplacementByIndex] = useState<
    Record<number, ReplacementChoice>
  >({});
  const [activeReplacementIdx, setActiveReplacementIdx] = useState<
    number | null
  >(() => {
    const first = itemAvailability.find((e) => e.available > 0);
    return first ? first.idx : null;
  });

  // Shared mandatory fields
  const [reason, setReason] = useState("");
  const [staffName, setStaffName] = useState<string>(() =>
    getInitialStaffName()
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const productById = useMemo(() => {
    const map = new Map<string, ProductItem>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const selectedEntries = useMemo(() => {
    const list: Array<{
      entry: (typeof itemAvailability)[number];
      qty: number;
    }> = [];
    for (const entry of itemAvailability) {
      const qty = Math.min(
        entry.available,
        Math.max(0, Math.round(selectedQtyByIndex[entry.idx] || 0))
      );
      if (qty > 0) {
        list.push({ entry, qty });
      }
    }
    return list;
  }, [itemAvailability, selectedQtyByIndex]);

  const effectiveActiveReplacementIdx = useMemo(() => {
    if (
      activeReplacementIdx !== null &&
      selectedEntries.some((s) => s.entry.idx === activeReplacementIdx)
    ) {
      return activeReplacementIdx;
    }
    return selectedEntries[0]?.entry.idx ?? null;
  }, [activeReplacementIdx, selectedEntries]);

  const activeReplacementChoice =
    effectiveActiveReplacementIdx !== null
      ? replacementByIndex[effectiveActiveReplacementIdx]
      : undefined;

  const activeReplacementProduct = activeReplacementChoice
    ? productById.get(activeReplacementChoice.productId) || null
    : null;

  const activeReplacementColor = useMemo(() => {
    if (!activeReplacementProduct?.colors?.length) return null;
    return (
      activeReplacementProduct.colors.find(
        (c) => c.name === activeReplacementChoice?.colorName
      ) || activeReplacementProduct.colors[0]
    );
  }, [activeReplacementProduct, activeReplacementChoice?.colorName]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.extraCategories ?? []).some((c) => c.toLowerCase().includes(q))
      );
    });
    return list.slice(0, 30);
  }, [products, productSearch]);

  const selectionSummary = useMemo(() => {
    let totalUnits = 0;
    let totalValueThb = 0;
    let assignedReplacementsCount = 0;
    let totalPriceDiffThb = 0;

    for (const { entry, qty } of selectedEntries) {
      totalUnits += qty;
      totalValueThb += qty * entry.item.unitPriceThb;
      const choice = replacementByIndex[entry.idx];
      const repProduct = choice ? productById.get(choice.productId) : undefined;
      if (repProduct) {
        assignedReplacementsCount += 1;
        totalPriceDiffThb +=
          (repProduct.sellPriceThb - entry.item.unitPriceThb) * qty;
      }
    }

    return {
      itemCount: selectedEntries.length,
      totalUnits,
      totalValueThb,
      assignedReplacementsCount,
      totalPriceDiffThb,
    };
  }, [selectedEntries, replacementByIndex, productById]);

  const allAvailableSelected =
    availableEntries.length > 0 &&
    availableEntries.every((e) => (selectedQtyByIndex[e.idx] || 0) > 0);

  const handleToggleItem = (idx: number, available: number) => {
    if (available <= 0) return;
    setSelectedQtyByIndex((prev) => {
      const next = { ...prev };
      if ((next[idx] || 0) > 0) {
        delete next[idx];
      } else {
        next[idx] = 1;
        setActiveReplacementIdx(idx);
      }
      return next;
    });
    setErrorMsg(null);
  };

  const handleSetItemQty = (idx: number, available: number, qty: number) => {
    const clamped = Math.max(0, Math.min(available, Math.round(qty)));
    setSelectedQtyByIndex((prev) => {
      const next = { ...prev };
      if (clamped <= 0) {
        delete next[idx];
      } else {
        next[idx] = clamped;
      }
      return next;
    });
    setErrorMsg(null);
  };

  const handleToggleSelectAll = () => {
    setErrorMsg(null);
    if (allAvailableSelected) {
      setSelectedQtyByIndex({});
      return;
    }
    const next: Record<number, number> = {};
    for (const entry of availableEntries) {
      next[entry.idx] = selectedQtyByIndex[entry.idx] || 1;
    }
    setSelectedQtyByIndex(next);
    if (availableEntries[0]) {
      setActiveReplacementIdx(availableEntries[0].idx);
    }
  };

  const handleAssignReplacementProduct = (product: ProductItem) => {
    if (effectiveActiveReplacementIdx === null) return;
    setReplacementByIndex((prev) => ({
      ...prev,
      [effectiveActiveReplacementIdx]: {
        productId: product.id,
        colorName: product.colors?.[0]?.name || "",
      },
    }));
    setErrorMsg(null);
  };

  const handleAssignReplacementColor = (colorName: string) => {
    if (effectiveActiveReplacementIdx === null || !activeReplacementChoice) {
      return;
    }
    setReplacementByIndex((prev) => ({
      ...prev,
      [effectiveActiveReplacementIdx]: {
        ...activeReplacementChoice,
        colorName,
      },
    }));
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanReason = reason.trim();
    const cleanStaff = staffName.trim();

    if (selectedEntries.length === 0) {
      setErrorMsg(
        mode === "exchange"
          ? "กรุณาเลือกสินค้าที่ต้องการเปลี่ยนอย่างน้อย 1 รายการ"
          : "กรุณาเลือกสินค้าที่ต้องการคืนอย่างน้อย 1 รายการ"
      );
      return;
    }

    if (!cleanReason) {
      setErrorMsg("กรุณากรอกเหตุผลการเปลี่ยน/คืนสินค้า");
      return;
    }
    if (!cleanStaff) {
      setErrorMsg("กรุณาระบุชื่อพนักงานผู้ยื่นคำขอ");
      return;
    }

    try {
      window.sessionStorage.setItem(LAST_STAFF_STORAGE_KEY, cleanStaff);
    } catch {
      // ignore
    }

    if (mode === "return") {
      const returnItems: OrderChangeRequestItem[] = selectedEntries.map(
        ({ entry, qty }) => ({
          itemIndex: entry.idx,
          productId: entry.item.productId,
          name: entry.item.name,
          sku: entry.item.sku,
          quantity: qty,
          unitPriceThb: entry.item.unitPriceThb,
          colorName: entry.item.colorName,
          colorHex: entry.item.colorHex,
          imageUrl:
            resolveOrderItemImage(entry.item, products).src || undefined,
        })
      );
      onSubmit({
        orderId: order.id,
        customerName: order.customerName,
        type: "return",
        reason: cleanReason,
        requestedBy: cleanStaff,
        items: returnItems,
      });
      return;
    }

    // Exchange mode: exchange_different (per-item replacement)
    if (exchangeType === "exchange_different") {
      const missingEntry = selectedEntries.find(({ entry }) => {
        const choice = replacementByIndex[entry.idx];
        return !choice || !productById.get(choice.productId);
      });
      if (missingEntry) {
        setActiveReplacementIdx(missingEntry.entry.idx);
        setErrorMsg(
          `กรุณาเลือกสินค้าตัวใหม่สำหรับรายการ "${missingEntry.entry.item.name}"`
        );
        return;
      }

      const exchangeItems: OrderChangeRequestItem[] = selectedEntries.map(
        ({ entry, qty }) => {
          const choice = replacementByIndex[entry.idx];
          const repProduct = productById.get(choice.productId)!;
          const repColor = repProduct.colors?.length
            ? repProduct.colors.find((c) => c.name === choice.colorName) ||
              repProduct.colors[0]
            : null;
          const repImg =
            repColor?.imageUrl ||
            repProduct.thumbUrl ||
            repProduct.imageUrl ||
            repProduct.image;

          return {
            itemIndex: entry.idx,
            productId: entry.item.productId,
            name: entry.item.name,
            sku: entry.item.sku,
            quantity: qty,
            unitPriceThb: entry.item.unitPriceThb,
            colorName: entry.item.colorName,
            colorHex: entry.item.colorHex,
            imageUrl:
              resolveOrderItemImage(entry.item, products).src || undefined,
            replacementProductId: repProduct.id,
            replacementProductName: repProduct.name,
            replacementSku: repProduct.sku,
            replacementColorName: repColor?.name,
            replacementColorHex: repColor?.hex,
            replacementUnitPriceThb: repProduct.sellPriceThb,
            replacementImageUrl: repImg,
          };
        }
      );

      // Keep top-level replacement fields populated when 1 item is exchanged for full backward compatibility
      const single = exchangeItems.length === 1 ? exchangeItems[0] : undefined;

      onSubmit({
        orderId: order.id,
        customerName: order.customerName,
        type: "exchange_different",
        reason: cleanReason,
        requestedBy: cleanStaff,
        items: exchangeItems,
        ...(single
          ? {
              replacementProductId: single.replacementProductId,
              replacementProductName: single.replacementProductName,
              replacementSku: single.replacementSku,
              replacementColorName: single.replacementColorName,
              replacementColorHex: single.replacementColorHex,
              replacementUnitPriceThb: single.replacementUnitPriceThb,
              replacementImageUrl: single.replacementImageUrl,
            }
          : {}),
      });
      return;
    }

    // Exchange mode: exchange_same (multi-item)
    const sameExchangeItems: OrderChangeRequestItem[] = selectedEntries.map(
      ({ entry, qty }) => ({
        itemIndex: entry.idx,
        productId: entry.item.productId,
        name: entry.item.name,
        sku: entry.item.sku,
        quantity: qty,
        unitPriceThb: entry.item.unitPriceThb,
        colorName: entry.item.colorName,
        colorHex: entry.item.colorHex,
        imageUrl: resolveOrderItemImage(entry.item, products).src || undefined,
      })
    );

    onSubmit({
      orderId: order.id,
      customerName: order.customerName,
      type: "exchange_same",
      reason: cleanReason,
      requestedBy: cleanStaff,
      items: sameExchangeItems,
    });
  };

  const hasAnyAvailableItem = availableEntries.length > 0;
  const reasonPresets = mode === "exchange" ? EXCHANGE_REASONS : RETURN_REASONS;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92dvh] bg-surface-container-lowest rounded-t-2xl sm:rounded-2xl shadow-xl border border-outline-variant/40 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-outline-variant/40 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                mode === "exchange"
                  ? "bg-amber-100 text-amber-800"
                  : "bg-error-container text-error"
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">
                {mode === "exchange" ? "autorenew" : "restore"}
              </span>
            </span>
            <div className="min-w-0">
              <h2 className="text-[15.5px] font-bold text-on-surface truncate">
                {mode === "exchange"
                  ? "ยื่นคำขอเปลี่ยนสินค้า"
                  : "ยื่นคำขอคืนสินค้า"}
              </h2>
              <p className="text-[11.5px] text-on-surface-variant truncate">
                #{order.id} · {order.customerName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="w-9 h-9 rounded-lg bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={handleSubmitForm}
          className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4"
        >
          {/* Mandatory Owner Approval Notice */}
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-[12px] text-amber-950">
            <span className="material-symbols-outlined text-[18px] text-amber-700 shrink-0 mt-0.5">
              approval
            </span>
            <p className="leading-snug">
              <strong>ต้องรอเจ้าของร้านอนุมัติทุกกรณี:</strong>{" "}
              กรุณาระบุเหตุผลและชื่อพนักงานให้ครบถ้วน
              {mode === "return"
                ? " เมื่อเจ้าของร้านอนุมัติแล้ว ระบบจะเพิ่มสินค้ากลับเข้าคลังอัตโนมัติ"
                : " เมื่ออนุมัติและส่งสินค้าเปลี่ยนให้ลูกค้าแล้ว ต้องกรอกชื่อพนักงานผู้ส่งเปลี่ยนอีกครั้ง"}
            </p>
          </div>

          {!hasAnyAvailableItem ? (
            <div className="p-4 rounded-xl bg-surface-container-low text-center text-[13px] text-on-surface-variant">
              สินค้าในออเดอร์นี้ถูกคืนครบทุกรายการแล้ว
            </div>
          ) : (
            <>
              {/* Exchange Mode Toggle: Same SKU vs Different SKU */}
              {mode === "exchange" && (
                <div className="space-y-2">
                  <label className="text-[12.5px] font-bold text-on-surface block">
                    รูปแบบการเปลี่ยนสินค้า
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setExchangeType("exchange_same");
                        setErrorMsg(null);
                      }}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        exchangeType === "exchange_same"
                          ? "bg-amber-50 border-amber-500 ring-1 ring-amber-400"
                          : "bg-surface-container-low border-outline-variant/50 hover:bg-surface-container"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold text-[12.5px] text-on-surface">
                        <span className="material-symbols-outlined text-[16px] text-amber-700">
                          autorenew
                        </span>
                        <span>เปลี่ยนรหัสเดิม / ใบเดิม</span>
                      </div>
                      <p className="text-[11px] text-on-surface-variant mt-1 leading-snug">
                        คงรหัสเดิมในบิล แสดงสถานะเปลี่ยนสินค้า และบันทึกชื่อพนักงานผู้ส่งเปลี่ยน
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setExchangeType("exchange_different");
                        setErrorMsg(null);
                      }}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        exchangeType === "exchange_different"
                          ? "bg-primary-fixed/60 border-primary ring-1 ring-primary"
                          : "bg-surface-container-low border-outline-variant/50 hover:bg-surface-container"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold text-[12.5px] text-on-surface">
                        <span className="material-symbols-outlined text-[16px] text-primary">
                          receipt_long
                        </span>
                        <span>เปลี่ยนเป็นรหัสสินค้าใหม่</span>
                      </div>
                      <p className="text-[11px] text-on-surface-variant mt-1 leading-snug">
                        ขออนุมัติเปลี่ยนรหัสสินค้าในบิลและปรับสต็อกอัตโนมัติ (เลือกได้หลายรายการ)
                      </p>
                    </button>
                  </div>
                </div>
              )}

              {/* Multi-Item Order Selection */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12.5px] font-bold text-on-surface">
                    {mode === "exchange"
                      ? "เลือกสินค้าที่ต้องการเปลี่ยน (เลือกได้หลายรายการ) *"
                      : "เลือกสินค้าและจำนวนที่ต้องการคืน (เลือกได้หลายรายการ) *"}
                  </label>
                  {availableEntries.length > 1 && (
                    <button
                      type="button"
                      onClick={handleToggleSelectAll}
                      className="text-[11.5px] font-bold text-primary hover:underline shrink-0 cursor-pointer"
                    >
                      {allAvailableSelected ? "ล้างการเลือก" : "เลือกทั้งหมด"}
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {itemAvailability.map(({ item, idx, returned, available }) => {
                    const img = resolveOrderItemImage(item, products).src;
                    const currentQty = selectedQtyByIndex[idx] || 0;
                    const isSelected = currentQty > 0;

                    return (
                      <div
                        key={`${item.productId}-${idx}`}
                        onClick={() => handleToggleItem(idx, available)}
                        className={`p-2.5 rounded-xl border transition-all flex items-center gap-2.5 ${
                          available <= 0
                            ? "opacity-55 bg-surface-container-low border-outline-variant/30 cursor-not-allowed"
                            : isSelected
                              ? mode === "exchange"
                                ? "bg-amber-50/70 border-amber-500 cursor-pointer"
                                : "bg-error-container/35 border-error/60 cursor-pointer"
                              : "bg-surface-container-low border-outline-variant/40 hover:bg-surface-container cursor-pointer"
                        }`}
                      >
                        {/* Multi-select Checkbox */}
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            available <= 0
                              ? "border-outline-variant/40 bg-surface-container"
                              : isSelected
                                ? mode === "exchange"
                                  ? "bg-amber-600 border-amber-600 text-white"
                                  : "bg-error border-error text-white"
                                : "border-outline-variant bg-surface-container-lowest"
                          }`}
                        >
                          {isSelected && (
                            <span className="material-symbols-outlined text-[15px]">
                              check
                            </span>
                          )}
                        </span>

                        <div className="w-11 h-11 rounded-lg bg-surface-container overflow-hidden shrink-0 border border-outline-variant/30 flex items-center justify-center">
                          {img ? (
                            <img
                              src={getThumbnailImageUrl(img) || img}
                              alt={item.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="material-symbols-outlined text-[18px] text-on-surface-variant">
                              inventory_2
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="text-[12.5px] font-bold text-on-surface truncate">
                            {item.name}
                          </p>
                          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-on-surface-variant">
                            <span className="font-mono text-primary font-semibold">
                              {item.sku}
                            </span>
                            {item.colorName && (
                              <span className="inline-flex items-center gap-1">
                                {item.colorHex && (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-black/15"
                                    style={{ backgroundColor: item.colorHex }}
                                  />
                                )}
                                {item.colorName}
                              </span>
                            )}
                            <span className="tabular-nums">
                              · ฿{item.unitPriceThb.toLocaleString()}
                            </span>
                            <span className="tabular-nums">
                              · สั่ง {item.quantity}
                            </span>
                            {returned > 0 && (
                              <span className="text-error font-semibold tabular-nums">
                                (คืนแล้ว {returned})
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Quantity control */}
                        {available > 0 && isSelected && (
                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                handleSetItemQty(idx, available, currentQty - 1)
                              }
                              className="w-7 h-7 rounded-lg bg-surface-container-lowest border border-outline-variant/60 flex items-center justify-center text-on-surface cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                remove
                              </span>
                            </button>
                            <span className="w-7 text-center text-[12.5px] font-bold tabular-nums text-on-surface">
                              {currentQty}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleSetItemQty(idx, available, currentQty + 1)
                              }
                              className="w-7 h-7 rounded-lg bg-surface-container-lowest border border-outline-variant/60 flex items-center justify-center text-on-surface cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                add
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Selected Items Summary Strip */}
                {selectionSummary.totalUnits > 0 && (
                  <div
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-[12px] ${
                      mode === "exchange"
                        ? "bg-amber-50/70 border-amber-300/80"
                        : "bg-error-container/35 border-error/30"
                    }`}
                  >
                    <span className="font-semibold text-on-surface tabular-nums">
                      {mode === "exchange" ? "เลือกเปลี่ยน" : "เลือกคืน"}{" "}
                      {selectionSummary.itemCount} รายการ ·{" "}
                      {selectionSummary.totalUnits} ชิ้น
                    </span>
                    {mode === "return" ? (
                      <span className="font-bold text-error tabular-nums">
                        -฿{selectionSummary.totalValueThb.toLocaleString()}
                      </span>
                    ) : (
                      <span className="font-bold text-amber-900 tabular-nums">
                        มูลค่าเดิม ฿
                        {selectionSummary.totalValueThb.toLocaleString()}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Per-Item Replacement Product Selector for exchange_different */}
              {mode === "exchange" &&
                exchangeType === "exchange_different" &&
                selectedEntries.length > 0 && (
                  <div className="space-y-2.5 p-3 rounded-xl bg-primary-fixed/25 border border-primary/25">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[12.5px] font-bold text-on-surface">
                        เลือกสินค้าตัวใหม่ที่ต้องการเปลี่ยนในบิล *
                      </label>
                      <span className="text-[11px] font-bold text-primary tabular-nums shrink-0">
                        เลือกแล้ว {selectionSummary.assignedReplacementsCount}/
                        {selectedEntries.length} รายการ
                      </span>
                    </div>

                    {/* Per-item target tabs when exchanging 1 or more items */}
                    {selectedEntries.length > 1 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-on-surface-variant">
                          แตะแต่ละรายการเพื่อเลือกสินค้าตัวใหม่แยกตามรายการ:
                        </p>
                        <div className="space-y-1.5">
                          {selectedEntries.map(({ entry, qty }, orderPos) => {
                            const isTarget =
                              effectiveActiveReplacementIdx === entry.idx;
                            const choice = replacementByIndex[entry.idx];
                            const repProd = choice
                              ? productById.get(choice.productId)
                              : undefined;
                            const repColor = repProd?.colors?.length
                              ? repProd.colors.find(
                                  (c) => c.name === choice?.colorName
                                ) || repProd.colors[0]
                              : null;

                            return (
                              <button
                                key={entry.idx}
                                type="button"
                                onClick={() =>
                                  setActiveReplacementIdx(entry.idx)
                                }
                                className={`w-full p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                                  isTarget
                                    ? "bg-surface-container-lowest border-primary ring-1 ring-primary"
                                    : "bg-surface-container-lowest/75 border-outline-variant/40 hover:bg-surface-container-lowest"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11.5px] font-bold text-on-surface truncate">
                                    {orderPos + 1}. {entry.item.name} (
                                    {entry.item.sku}) ×{qty}
                                  </span>
                                  <span
                                    className={`text-[10.5px] font-bold shrink-0 ${
                                      repProd
                                        ? "text-[#16a34a]"
                                        : "text-amber-700"
                                    }`}
                                  >
                                    {repProd ? "เลือกแล้ว" : "รอเลือก"}
                                  </span>
                                </div>
                                <p className="text-[11px] text-on-surface-variant truncate mt-0.5">
                                  {repProd ? (
                                    <>
                                      →{" "}
                                      <span className="font-semibold text-primary">
                                        {repProd.name} ({repProd.sku}
                                        {repColor ? ` · ${repColor.name}` : ""})
                                      </span>
                                    </>
                                  ) : (
                                    "ยังไม่ได้เลือกสินค้าตัวใหม่"
                                  )}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Active target indicator when multiple items selected */}
                    {selectedEntries.length > 1 &&
                      effectiveActiveReplacementIdx !== null && (
                        <p className="text-[11.5px] font-bold text-primary">
                          กำลังเลือกสินค้าตัวใหม่ให้:{" "}
                          {
                            selectedEntries.find(
                              (s) => s.entry.idx === effectiveActiveReplacementIdx
                            )?.entry.item.name
                          }
                        </p>
                      )}

                    <div className="relative">
                      <span className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
                        search
                      </span>
                      <input
                        type="text"
                        value={productSearch}
                        onChange={(e) => setProductSearch(e.target.value)}
                        placeholder="ค้นหาชื่อสินค้า หรือรหัส SKU..."
                        className="w-full h-10 pl-9 pr-3 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                      />
                    </div>

                    <div className="max-h-44 overflow-y-auto space-y-1.5 pr-0.5">
                      {filteredProducts.map((p) => {
                        const isPicked =
                          activeReplacementChoice?.productId === p.id;
                        const thumb = getThumbnailImageUrl(
                          p.thumbUrl || p.imageUrl || p.image
                        );
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleAssignReplacementProduct(p)}
                            className={`w-full p-2 rounded-lg border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                              isPicked
                                ? "bg-primary-fixed/70 border-primary"
                                : "bg-surface-container-lowest border-outline-variant/40 hover:bg-surface-container-low"
                            }`}
                          >
                            <div className="w-9 h-9 rounded-md bg-surface-container overflow-hidden shrink-0 flex items-center justify-center">
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={p.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span className="material-symbols-outlined text-[16px] text-on-surface-variant">
                                  inventory_2
                                </span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-[12px] font-bold text-on-surface truncate">
                                {p.name}
                              </p>
                              <p className="text-[11px] text-on-surface-variant truncate tabular-nums">
                                <span className="font-mono text-primary font-semibold">
                                  {p.sku}
                                </span>
                                {" · "}฿{p.sellPriceThb.toLocaleString()}
                                {" · "}คงเหลือ {p.stock}
                              </p>
                            </div>
                            {isPicked && (
                              <span className="material-symbols-outlined text-[18px] text-primary shrink-0">
                                check
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {filteredProducts.length === 0 && (
                        <p className="text-[12px] text-on-surface-variant text-center py-3">
                          ไม่พบสินค้าที่ค้นหา
                        </p>
                      )}
                    </div>

                    {/* Color variant picker if active replacement product has colors */}
                    {activeReplacementProduct?.colors &&
                      activeReplacementProduct.colors.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          <p className="text-[11.5px] font-semibold text-on-surface-variant">
                            เลือกสีสินค้าตัวใหม่ ({activeReplacementProduct.name}
                            ):
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {activeReplacementProduct.colors.map((c) => {
                              const active =
                                (activeReplacementColor?.name || "") === c.name;
                              return (
                                <button
                                  key={c.name}
                                  type="button"
                                  onClick={() =>
                                    handleAssignReplacementColor(c.name)
                                  }
                                  className={`px-2.5 py-1 rounded-lg border text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                                    active
                                      ? "bg-primary text-on-primary border-primary"
                                      : "bg-surface-container-lowest text-on-surface border-outline-variant/60"
                                  }`}
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-black/20"
                                    style={{ backgroundColor: c.hex }}
                                  />
                                  <span>{c.name}</span>
                                  <span className="opacity-80 tabular-nums">
                                    ({c.stock ?? 0})
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {/* Total Price difference preview across assigned items */}
                    {selectionSummary.assignedReplacementsCount > 0 && (
                      <div className="p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[11.5px] flex items-center justify-between gap-2">
                        <span className="text-on-surface-variant tabular-nums">
                          ส่วนต่างยอดบิลรวม (
                          {selectionSummary.assignedReplacementsCount}/
                          {selectedEntries.length} รายการ):
                        </span>
                        <span
                          className={`font-bold tabular-nums ${
                            selectionSummary.totalPriceDiffThb > 0
                              ? "text-primary"
                              : selectionSummary.totalPriceDiffThb < 0
                                ? "text-error"
                                : "text-secondary"
                          }`}
                        >
                          {selectionSummary.totalPriceDiffThb > 0
                            ? `+฿${selectionSummary.totalPriceDiffThb.toLocaleString()}`
                            : selectionSummary.totalPriceDiffThb < 0
                              ? `-฿${Math.abs(selectionSummary.totalPriceDiffThb).toLocaleString()}`
                              : "ราคาเท่าเดิม (฿0)"}
                        </span>
                      </div>
                    )}
                  </div>
                )}

              {/* Mandatory Reason */}
              <div className="space-y-1.5">
                <label className="text-[12.5px] font-bold text-on-surface block">
                  เหตุผลการ{mode === "exchange" ? "เปลี่ยนสินค้า" : "คืนสินค้า"}{" "}
                  *
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {reasonPresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setReason(preset);
                        setErrorMsg(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium border cursor-pointer transition-colors ${
                        reason === preset
                          ? "bg-primary-fixed text-on-primary-fixed border-primary/40 font-semibold"
                          : "bg-surface-container-low text-on-surface-variant border-outline-variant/40 hover:bg-surface-container"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setErrorMsg(null);
                  }}
                  maxLength={500}
                  placeholder="ระบุรายละเอียดเหตุผลที่ขอเปลี่ยน/คืนสินค้า..."
                  className="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13px] text-on-surface focus:outline-none focus:border-primary resize-none"
                />
              </div>

              {/* Mandatory Staff Name */}
              <div className="space-y-1.5">
                <label className="text-[12.5px] font-bold text-on-surface block">
                  ชื่อพนักงานผู้ยื่นคำขอ *
                </label>
                {staffNames.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {staffNames.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => {
                          setStaffName(name);
                          setErrorMsg(null);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold border inline-flex items-center gap-1 cursor-pointer ${
                          staffName.trim() === name
                            ? "bg-primary text-on-primary border-primary"
                            : "bg-surface-container-low text-on-surface border-outline-variant/50 hover:bg-surface-container"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[13px]">
                          badge
                        </span>
                        <span>{name}</span>
                      </button>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  value={staffName}
                  onChange={(e) => {
                    setStaffName(e.target.value);
                    setErrorMsg(null);
                  }}
                  maxLength={80}
                  placeholder="พิมพ์ชื่อพนักงาน..."
                  className="w-full h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13.5px] text-on-surface focus:outline-none focus:border-primary"
                />
              </div>

              {errorMsg && (
                <div className="p-2.5 rounded-xl bg-error-container text-error text-[12px] font-semibold flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px]">
                    error
                  </span>
                  <span>{errorMsg}</span>
                </div>
              )}
            </>
          )}

          {/* Footer Buttons */}
          <div className="pt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl bg-surface-container text-on-surface font-semibold text-[13px] cursor-pointer hover:bg-surface-container-high"
            >
              ยกเลิก
            </button>
            {hasAnyAvailableItem && (
              <button
                type="submit"
                className={`flex-[1.5] h-11 rounded-xl font-bold text-[13px] flex items-center justify-center gap-1.5 shadow-sm cursor-pointer ${
                  mode === "exchange"
                    ? "bg-amber-600 hover:bg-amber-700 text-white"
                    : "bg-error hover:bg-error/90 text-on-error"
                }`}
              >
                <span className="material-symbols-outlined text-[18px]">
                  send
                </span>
                <span>ส่งคำขอให้เจ้าของร้านอนุมัติ</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
