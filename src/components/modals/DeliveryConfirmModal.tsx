import { useRef, useState } from "react";
import {
  DeliveryConfirmationMethod,
  Order,
  ProductItem,
} from "../../types";
import { uploadPhoto } from "../../utils/image";
import { resolveOrderItemImage } from "../../utils/orderItemImage";
import { LiveCameraModal } from "../LiveCameraModal";
import { ResilientImage } from "../ResilientImage";

interface DeliveryConfirmModalProps {
  order: Order;
  products?: ProductItem[];
  staffNames?: string[];
  canEdit?: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    orderId: string;
    method: DeliveryConfirmationMethod;
    proofImage?: string;
    cashReceivedThb?: number;
    note?: string;
    deliveryConfirmedBy: string;
  }) => void;
}

const DELIVERY_NOTE_PRESETS = [
  "ฝากไว้ที่นิติบุคคล / Left at reception",
  "รหัสประตู / Gate code: ",
  "วางพัสดุหน้าบ้านพร้อมถ่ายรูป",
  "ลูกค้ารับสินค้าเองแล้ว",
];

export function DeliveryConfirmModal({
  order,
  products,
  staffNames = [],
  canEdit = true,
  onClose,
  onConfirm,
}: DeliveryConfirmModalProps) {
  const staffInputRef = useRef<HTMLInputElement>(null);
  const isCompletingShipping = order.status === "shipping";
  const isLocked = Boolean(order.deliveryConfirmedAt) && !canEdit;
  const [method, setMethod] = useState<DeliveryConfirmationMethod>(
    order.deliveryMethod || "photo_proof"
  );
  const [proofImage, setProofImage] = useState<string | undefined>(
    order.deliveryProofImage
  );
  const [cashReceived, setCashReceived] = useState<string>(
    String(order.cashReceivedThb ?? order.totalThb)
  );
  const [note, setNote] = useState<string>(order.deliveryNote || "");
  const [staffName, setStaffName] = useState<string>("");
  const [showLiveCamera, setShowLiveCamera] = useState(false);
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const [error, setError] = useState<string>("");

  const parsedCash = parseFloat(cashReceived) || 0;
  const changeAmount = parsedCash - order.totalThb;

  const handleLiveCameraCapture = async (file: File) => {
    setShowLiveCamera(false);
    if (isLocked) return;
    setIsUploadingProof(true);
    setError("");
    try {
      const result = await uploadPhoto(file, {
        folder: "delivery",
        maxDimension: 900,
      });
      setProofImage(result.url);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถอัปโหลดรูปถ่ายยืนยันได้ กรุณาถ่ายใหม่อีกครั้ง"
      );
    } finally {
      setIsUploadingProof(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) {
      onClose();
      return;
    }
    const cleanStaff = staffName.trim().slice(0, 80);
    if (!cleanStaff) {
      setError("กรุณากรอกชื่อพนักงานผู้จัดส่งสินค้าก่อนยืนยัน");
      staffInputRef.current?.focus();
      return;
    }
    if (!proofImage) {
      setError("กรุณาถ่ายรูปยืนยันการจัดส่งด้วยกล้องสดก่อนบันทึก (ห้ามเลือกจากคลังรูปภาพ)");
      return;
    }
    if (method === "cash" && parsedCash < order.totalThb) {
      setError("จำนวนเงินสดที่รับน้อยกว่ายอดรวมออเดอร์");
      return;
    }
    onConfirm({
      orderId: order.id,
      method,
      proofImage,
      cashReceivedThb: method === "cash" ? parsedCash : undefined,
      note: note.trim().slice(0, 500) || undefined,
      deliveryConfirmedBy: cleanStaff,
    });
    onClose();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-inverse-surface/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        onClick={onClose}
      >
        <div
          className="w-full sm:max-w-md bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md max-h-[92vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 pt-4 pb-3 border-b border-surface-container shrink-0">
            <div className="w-10 h-1.5 bg-outline-variant/50 rounded-full mx-auto mb-3 sm:hidden" />

            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[22px]">
                    verified
                  </span>
                </div>
                <div className="min-w-0">
                  <h3 className="text-[16px] font-semibold text-on-surface truncate">
                    {isCompletingShipping
                      ? "ยืนยันจัดส่งสินค้าเสร็จแล้ว"
                      : "หลักฐานการจัดส่ง / ชำระเงินสด"}
                  </h3>
                  <p className="text-[12px] text-on-surface-variant truncate">
                    #{order.id} · {order.customerName} · ฿
                    {order.totalThb.toLocaleString()}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="ปิดหน้าต่าง"
                title="ปิดหน้าต่าง"
                className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center justify-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0 transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
                <span>ปิด</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 pb-5">
            {/* Order Items with Product Images */}
            {order.items.length > 0 && (
              <div className="mt-4 rounded-xl bg-surface-container-low border border-outline-variant/40 p-2.5 flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold text-on-surface-variant flex items-center gap-1">
                  <span className="material-symbols-outlined text-[15px] text-primary">
                    shopping_bag
                  </span>
                  <span>รายการสินค้าในออเดอร์ ({order.items.length} รายการ)</span>
                </span>
                <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto">
                  {order.items.map((item, idx) => {
                    const resolvedImg = resolveOrderItemImage(item, products);
                    return (
                      <div
                        key={`${order.id}-deliv-${item.sku}-${item.colorName || idx}`}
                        className="flex items-center justify-between gap-2 bg-surface-container-lowest p-1.5 rounded-lg border border-outline-variant/30"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ResilientImage
                            src={resolvedImg.src}
                            fallbackSrc={resolvedImg.fallbackSrc}
                            fallbackUrls={resolvedImg.fallbackUrls}
                            alt={item.name}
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
                          x{item.quantity}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-1.5 bg-surface-container p-1 rounded-xl mt-3.5">
              <button
                type="button"
                disabled={isLocked}
                onClick={() => {
                  setMethod("photo_proof");
                  setError("");
                }}
                className={`py-2.5 px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:cursor-default ${
                  method === "photo_proof"
                    ? "bg-surface-container-lowest text-primary shadow-sm"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span className="material-symbols-outlined text-[18px]">
                  photo_camera
                </span>
                <span>ส่งมอบพร้อมรูปถ่าย</span>
              </button>
              <button
                type="button"
                disabled={isLocked}
                onClick={() => {
                  setMethod("cash");
                  setError("");
                }}
                className={`py-2.5 px-2 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:cursor-default ${
                  method === "cash"
                    ? "bg-surface-container-lowest text-secondary shadow-sm"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span className="material-symbols-outlined text-[18px]">
                  payments
                </span>
                <span>รับชำระเงินสด</span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 mt-4">
              {method === "cash" && (
                <div className="bg-secondary-container/25 border border-secondary/20 rounded-xl p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-on-surface-variant">
                      ยอดที่ต้องชำระ
                    </span>
                    <span className="text-[18px] font-bold text-primary tabular-nums">
                      ฿{order.totalThb.toLocaleString()}
                    </span>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                      จำนวนเงินสดที่รับมา (฿)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      disabled={isLocked}
                      value={cashReceived}
                      onChange={(e) => {
                        setCashReceived(e.target.value);
                        setError("");
                      }}
                      className="w-full h-11 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[16px] font-bold text-on-surface tabular-nums focus:outline-none focus:border-secondary disabled:opacity-75"
                    />
                    {!isLocked && (
                      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                        {[
                          { label: "พอดีเป๊ะ", val: order.totalThb },
                          { label: "฿500", val: 500 },
                          { label: "฿1,000", val: 1000 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              setCashReceived(String(preset.val));
                              setError("");
                            }}
                            className="px-2.5 py-1 rounded-full bg-surface-container-lowest border border-outline-variant/40 text-[11px] font-medium text-on-surface hover:bg-secondary-container/50 cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-secondary/20">
                    <span className="text-[12px] font-semibold text-on-surface">
                      เงินทอน
                    </span>
                    <span
                      className={`text-[16px] font-bold tabular-nums ${
                        changeAmount < 0 ? "text-error" : "text-secondary"
                      }`}
                    >
                      {changeAmount < 0
                        ? `ขาดอีก ฿${Math.abs(changeAmount).toLocaleString()}`
                        : `฿${changeAmount.toLocaleString()}`}
                    </span>
                  </div>
                </div>
              )}

              {/* Live Camera Proof Photo Box (Strictly NO gallery picker) */}
              <div className="flex flex-col gap-2">
                <label className="text-[12px] font-semibold text-on-surface flex items-center justify-between gap-2">
                  <span>
                    {isUploadingProof
                      ? "กำลังย่อและบันทึกรูปถ่าย..."
                      : "ถ่ายรูปยืนยันการจัดส่งด้วยกล้องสด *"}
                  </span>
                  <span className="text-[10.5px] font-medium text-error">
                    ห้ามเลือกจากคลังรูปภาพ
                  </span>
                </label>

                {proofImage ? (
                  <div className="relative rounded-xl overflow-hidden border border-outline-variant/40 bg-surface-container">
                    <img
                      src={proofImage}
                      alt="หลักฐานการจัดส่งสินค้า"
                      loading="lazy"
                      decoding="async"
                      className="w-full h-48 object-cover"
                    />
                    {!isLocked && (
                      <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isUploadingProof}
                          onClick={() => setShowLiveCamera(true)}
                          className="h-9 px-3 rounded-lg bg-surface-container-lowest/95 text-primary text-[12px] font-semibold shadow-md flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            photo_camera
                          </span>
                          <span>ถ่ายใหม่</span>
                        </button>
                        <button
                          type="button"
                          disabled={isUploadingProof}
                          onClick={() => setProofImage(undefined)}
                          className="h-9 w-9 rounded-lg bg-surface-container-lowest/95 text-error shadow-md flex items-center justify-center cursor-pointer disabled:opacity-60"
                          aria-label="ลบรูป"
                        >
                          <span className="material-symbols-outlined text-[18px]">
                            delete
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : !isLocked ? (
                  <div className="w-full p-4 rounded-xl border-2 border-dashed border-primary/40 bg-primary-fixed/20 flex flex-col items-center justify-center gap-2.5">
                    <button
                      type="button"
                      disabled={isUploadingProof}
                      onClick={() => setShowLiveCamera(true)}
                      className="w-full py-3.5 px-4 rounded-xl bg-primary text-on-primary hover:bg-primary-dim shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98] disabled:opacity-60"
                    >
                      <span className="material-symbols-outlined text-[22px]">
                        photo_camera
                      </span>
                      <span className="text-[13px] font-semibold">
                        {isUploadingProof
                          ? "กำลังบันทึกรูป..."
                          : "เปิดกล้องถ่ายรูปยืนยัน (ถ่ายสดเท่านั้น)"}
                      </span>
                    </button>
                    <span className="text-[11px] text-on-surface-variant text-center">
                      ระบบจะประทับวันและเวลาบนรูปถ่ายอัตโนมัติ · ไม่อนุญาตให้เลือกรูปจากคลังภาพ
                    </span>
                  </div>
                ) : (
                  <div className="py-4 px-3 rounded-xl bg-surface-container-low text-center text-[12px] text-on-surface-variant">
                    ไม่มีรูปภาพยืนยันแนบไว้
                  </div>
                )}
              </div>

              {/* Dedicated Note Text Field */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="delivery-confirm-note"
                    className="text-[12px] font-semibold text-on-surface flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[16px] text-primary">
                      sticky_note_2
                    </span>
                    <span>Note / หมายเหตุการจัดส่ง</span>
                  </label>
                  <span className="text-[11px] text-on-surface-variant tabular-nums">
                    {note.length}/500
                  </span>
                </div>
                <textarea
                  id="delivery-confirm-note"
                  rows={2}
                  maxLength={500}
                  disabled={isLocked}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="บันทึกรายละเอียดเพิ่มเติม เช่น ฝากไว้ที่นิติบุคคล, ลูกค้ารับเอง..."
                  className="w-full p-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface placeholder:text-on-surface-variant/70 focus:outline-none focus:border-primary resize-none disabled:opacity-80"
                />
                {!isLocked && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    {DELIVERY_NOTE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          setNote((prev) => {
                            const base = prev.trim();
                            const next = base ? `${base} · ${preset}` : preset;
                            return next.slice(0, 500);
                          })
                        }
                        className="px-2.5 py-1 rounded-full bg-surface-container hover:bg-primary-fixed/40 text-on-surface-variant hover:text-primary text-[11px] font-medium transition-colors cursor-pointer"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Required Staff Name (Single entry for shipping -> shipped) */}
              {!isLocked ? (
                <div className="rounded-xl p-3 border border-primary/30 bg-primary-fixed/20 flex flex-col gap-2">
                  <label
                    htmlFor="delivery-confirm-staff"
                    className="text-[12px] font-semibold text-on-surface flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[16px] text-primary">
                      badge
                    </span>
                    <span>
                      ชื่อพนักงานผู้จัดส่งสินค้า{" "}
                      <span className="text-error">*</span>
                    </span>
                  </label>
                  {staffNames.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {staffNames.map((sName) => {
                        const active =
                          staffName.trim().toLowerCase() === sName.toLowerCase();
                        return (
                          <button
                            key={sName}
                            type="button"
                            onClick={() => {
                              setStaffName(sName);
                              if (error) setError("");
                            }}
                            className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold border transition-colors cursor-pointer ${
                              active
                                ? "bg-primary text-on-primary border-primary"
                                : "bg-surface-container-lowest text-on-surface border-outline-variant/50 hover:border-primary/50"
                            }`}
                          >
                            {sName}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input
                    id="delivery-confirm-staff"
                    ref={staffInputRef}
                    type="text"
                    maxLength={80}
                    value={staffName}
                    onChange={(e) => {
                      setStaffName(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder="กรอกชื่อพนักงานผู้จัดส่ง เช่น น้องแพร, พี่แอน"
                    className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[13.5px] text-on-surface placeholder:text-on-surface-variant/65 focus:outline-none focus:border-primary"
                  />
                </div>
              ) : order.deliveryConfirmedBy || order.shippedBy ? (
                <div className="rounded-xl px-3 py-2 bg-surface-container-low border border-outline-variant/40 text-[12px] text-on-surface flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-primary">
                    badge
                  </span>
                  <span className="text-on-surface-variant">ผู้จัดส่งสินค้า:</span>
                  <span className="font-semibold">
                    {order.deliveryConfirmedBy || order.shippedBy}
                  </span>
                </div>
              ) : null}

              {error && (
                <p className="text-[12px] text-error font-medium flex items-center gap-1">
                  <span className="material-symbols-outlined text-[16px]">
                    error
                  </span>
                  <span>{error}</span>
                </p>
              )}

              {!isLocked && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 h-11 rounded-xl bg-surface-container text-on-surface font-semibold text-[13px] cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={isUploadingProof}
                    className={`flex-[1.6] h-11 rounded-xl font-semibold text-[14px] flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-60 ${
                      method === "cash"
                        ? "bg-secondary text-on-secondary"
                        : "bg-primary text-on-primary"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[19px]">
                      check_circle
                    </span>
                    <span>
                      {method === "cash"
                        ? "ยืนยันจัดส่ง & รับเงินสดแล้ว"
                        : "ยืนยันจัดส่งเสร็จแล้ว"}
                    </span>
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      </div>

      <LiveCameraModal
        open={showLiveCamera}
        title="ถ่ายรูปยืนยันการจัดส่งสินค้า"
        subtitle={`ออเดอร์ #${order.id} · ${order.customerName} (ถ่ายสดเท่านั้น)`}
        onClose={() => setShowLiveCamera(false)}
        onCapture={(file) => void handleLiveCameraCapture(file)}
      />
    </>
  );
}
