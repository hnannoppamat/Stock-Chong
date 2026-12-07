import React, { useMemo, useState } from "react";
import type {
  AttendanceRecord,
  DailyWorkReport,
  ReceiveCountLevel,
} from "../../types";
import { RECEIVE_COUNT_LEVEL_OPTIONS } from "../../utils/dailyWorkReportUtils";

interface DailyWorkReportModalProps {
  record: AttendanceRecord;
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirm: (report: DailyWorkReport) => Promise<void> | void;
}

export const DailyWorkReportModal: React.FC<DailyWorkReportModalProps> = ({
  record,
  isSubmitting = false,
  onClose,
  onConfirm,
}) => {
  const [receiveDone, setReceiveDone] = useState(false);
  const [receiveLevel, setReceiveLevel] = useState<ReceiveCountLevel | "">("");

  const [arrangeDone, setArrangeDone] = useState(false);
  const [arrangeDetail, setArrangeDetail] = useState("");

  const [checkStockDone, setCheckStockDone] = useState(false);
  const [checkStockDetail, setCheckStockDetail] = useState("");

  const [repairDone, setRepairDone] = useState(false);
  const [repairQuantity, setRepairQuantity] = useState<string>("1");

  const [photoOrVideo, setPhotoOrVideo] = useState(false);
  const [attachBarcode, setAttachBarcode] = useState(false);

  const [specialDone, setSpecialDone] = useState(false);
  const [specialDetail, setSpecialDetail] = useState("");

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const checkedCount = useMemo(() => {
    let count = 0;
    if (receiveDone) count += 1;
    if (arrangeDone) count += 1;
    if (checkStockDone) count += 1;
    if (repairDone) count += 1;
    if (photoOrVideo) count += 1;
    if (attachBarcode) count += 1;
    if (specialDone) count += 1;
    return count;
  }, [
    receiveDone,
    arrangeDone,
    checkStockDone,
    repairDone,
    photoOrVideo,
    attachBarcode,
    specialDone,
  ]);

  const handleToggleReceive = () => {
    setErrorMessage(null);
    setReceiveDone((prev) => {
      const next = !prev;
      if (!next) setReceiveLevel("");
      return next;
    });
  };

  const handleSelectReceiveLevel = (level: ReceiveCountLevel) => {
    setErrorMessage(null);
    setReceiveDone(true);
    setReceiveLevel(level);
  };

  const handleStepRepairQty = (delta: number) => {
    setErrorMessage(null);
    const parsed = parseInt(repairQuantity, 10);
    const current = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    const next = Math.min(10000, Math.max(1, current + delta));
    setRepairQuantity(String(next));
    setRepairDone(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (checkedCount === 0) {
      setErrorMessage("กรุณาเลือกงานที่ทำอย่างน้อย 1 รายการก่อนบันทึกออกงาน");
      return;
    }

    if (receiveDone && !receiveLevel) {
      setErrorMessage(
        "กรุณาเลือกปริมาณงานในหัวข้อ รับและนับสินค้า (ทั้งวัน / เยอะ / น้อย)"
      );
      return;
    }

    if (arrangeDone && !arrangeDetail.trim()) {
      setErrorMessage(
        "กรุณากรอกบริเวณที่จัด ยี่ห้อ หรือประเภทกระเป๋า ในหัวข้อ จัดสินค้า"
      );
      return;
    }

    if (checkStockDone && !checkStockDetail.trim()) {
      setErrorMessage(
        "กรุณากรอกบริเวณ หรือรหัสสินค้า ในหัวข้อ เช็คสต็อก"
      );
      return;
    }

    const parsedRepairQty = parseInt(repairQuantity, 10);
    if (
      repairDone &&
      (!Number.isFinite(parsedRepairQty) ||
        parsedRepairQty < 1 ||
        parsedRepairQty > 10000)
    ) {
      setErrorMessage("กรุณากรอกจำนวนใบที่ซ่อมให้ถูกต้อง (อย่างน้อย 1 ใบ)");
      return;
    }

    if (specialDone && !specialDetail.trim()) {
      setErrorMessage(
        "กรุณาระบุรายละเอียดในหัวข้อ งานพิเศษอื่นๆ ที่ได้รับมอบหมาย"
      );
      return;
    }

    setErrorMessage(null);

    const now = new Date();
    const submittedAtLabel = `${String(now.getHours()).padStart(2, "0")}:${String(
      now.getMinutes()
    ).padStart(2, "0")}`;

    const report: DailyWorkReport = {
      submittedAtLabel,
    };

    if (receiveDone && receiveLevel) {
      report.receiveAndCount = {
        done: true,
        level: receiveLevel,
      };
    }

    if (arrangeDone) {
      report.arrangeProducts = {
        done: true,
        detail: arrangeDetail.trim().slice(0, 300),
      };
    }

    if (checkStockDone) {
      report.checkStock = {
        done: true,
        detail: checkStockDetail.trim().slice(0, 300),
      };
    }

    if (repairDone) {
      report.repairBags = {
        done: true,
        quantity: parsedRepairQty,
      };
    }

    if (photoOrVideo) {
      report.photoOrVideo = true;
    }

    if (attachBarcode) {
      report.attachBarcode = true;
    }

    if (specialDone) {
      report.specialTasks = {
        done: true,
        detail: specialDetail.trim().slice(0, 500),
      };
    }

    await onConfirm(report);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-work-report-title"
    >
      <div className="bg-surface-container-lowest w-full sm:max-w-xl max-h-[92vh] sm:max-h-[88vh] rounded-t-2xl sm:rounded-2xl border border-outline-variant/25 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-outline-variant/15 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-primary">
                checklist
              </span>
              <h2
                id="daily-work-report-title"
                className="text-base sm:text-lg font-extrabold text-on-surface tracking-tight"
              >
                รายงานการทำงานประจำวันก่อนออกงาน
              </h2>
            </div>
            <p className="text-xs text-on-surface-variant mt-1 flex flex-wrap items-center gap-x-1.5">
              <span className="font-bold text-on-surface">{record.staffName}</span>
              <span>·</span>
              <span className="tabular-nums">เข้างาน {record.checkInAtLabel} น.</span>
              <span>·</span>
              <span className="tabular-nums">เลือกแล้ว {checkedCount}/7 หัวข้อ</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container-high transition-colors shrink-0 disabled:opacity-40"
            aria-label="ปิดหน้าต่าง"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Scrollable Checklist Form */}
        <form
          id="daily-work-report-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-5 py-4 space-y-3"
        >
          <p className="text-xs text-on-surface-variant leading-relaxed">
            กรุณาติ๊กเลือกงานที่ทำในวันนี้และกรอกรายละเอียดให้ครบถ้วนก่อนบันทึกเวลาออกงาน
          </p>

          {/* 1. รับและนับสินค้า */}
          <div
            className={`rounded-xl border transition-colors ${
              receiveDone
                ? "border-primary/45 bg-primary/[0.03]"
                : "border-outline-variant/25 bg-surface-container-lowest"
            }`}
          >
            <button
              type="button"
              onClick={handleToggleReceive}
              className="w-full min-h-[48px] px-3.5 py-3 flex items-center gap-3 text-left"
            >
              <span
                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  receiveDone
                    ? "bg-primary border-primary text-white"
                    : "border-outline-variant bg-white"
                }`}
              >
                {receiveDone && (
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-on-surface block">
                  1. รับและนับสินค้า
                </span>
                <span className="text-[11px] text-on-surface-variant">
                  เลือกปริมาณงานที่รับและนับในวันนี้
                </span>
              </div>
            </button>
            <div className="px-3.5 pb-3.5 pt-0.5 pl-11">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {RECEIVE_COUNT_LEVEL_OPTIONS.map((opt) => {
                  const selected = receiveDone && receiveLevel === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelectReceiveLevel(opt.value)}
                      className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-bold border text-center transition-colors ${
                        selected
                          ? "bg-primary text-white border-primary"
                          : "bg-surface-container-low/60 text-on-surface border-outline-variant/25 hover:border-primary/40"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. จัดสินค้า */}
          <div
            className={`rounded-xl border transition-colors ${
              arrangeDone
                ? "border-primary/45 bg-primary/[0.03]"
                : "border-outline-variant/25 bg-surface-container-lowest"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setArrangeDone((prev) => !prev);
              }}
              className="w-full min-h-[48px] px-3.5 py-3 flex items-center gap-3 text-left"
            >
              <span
                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  arrangeDone
                    ? "bg-primary border-primary text-white"
                    : "border-outline-variant bg-white"
                }`}
              >
                {arrangeDone && (
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-on-surface block">
                  2. จัดสินค้า
                </span>
                <span className="text-[11px] text-on-surface-variant">
                  ระบุบริเวณที่จัด ยี่ห้อ หรือประเภทกระเป๋า
                </span>
              </div>
            </button>
            {arrangeDone && (
              <div className="px-3.5 pb-3.5 pl-11">
                <input
                  type="text"
                  value={arrangeDetail}
                  onChange={(e) => {
                    setErrorMessage(null);
                    setArrangeDetail(e.target.value);
                  }}
                  maxLength={300}
                  placeholder="เช่น โซน A, กระเป๋าสะพายข้าง, ยี่ห้อ ..."
                  className="w-full h-11 px-3 rounded-lg bg-white border border-outline-variant/35 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary"
                />
              </div>
            )}
          </div>

          {/* 3. เช็คสต็อก */}
          <div
            className={`rounded-xl border transition-colors ${
              checkStockDone
                ? "border-primary/45 bg-primary/[0.03]"
                : "border-outline-variant/25 bg-surface-container-lowest"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setCheckStockDone((prev) => !prev);
              }}
              className="w-full min-h-[48px] px-3.5 py-3 flex items-center gap-3 text-left"
            >
              <span
                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  checkStockDone
                    ? "bg-primary border-primary text-white"
                    : "border-outline-variant bg-white"
                }`}
              >
                {checkStockDone && (
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-on-surface block">
                  3. เช็คสต็อก
                </span>
                <span className="text-[11px] text-on-surface-variant">
                  ระบุบริเวณ หรือรหัสสินค้าที่ตรวจเช็ค
                </span>
              </div>
            </button>
            {checkStockDone && (
              <div className="px-3.5 pb-3.5 pl-11">
                <input
                  type="text"
                  value={checkStockDetail}
                  onChange={(e) => {
                    setErrorMessage(null);
                    setCheckStockDetail(e.target.value);
                  }}
                  maxLength={300}
                  placeholder="เช่น ชั้นวาง 2, รหัสสินค้า BG-102, BG-105"
                  className="w-full h-11 px-3 rounded-lg bg-white border border-outline-variant/35 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary"
                />
              </div>
            )}
          </div>

          {/* 4. ซ่อมกระเป๋า */}
          <div
            className={`rounded-xl border transition-colors ${
              repairDone
                ? "border-primary/45 bg-primary/[0.03]"
                : "border-outline-variant/25 bg-surface-container-lowest"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setRepairDone((prev) => !prev);
              }}
              className="w-full min-h-[48px] px-3.5 py-3 flex items-center gap-3 text-left"
            >
              <span
                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  repairDone
                    ? "bg-primary border-primary text-white"
                    : "border-outline-variant bg-white"
                }`}
              >
                {repairDone && (
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-on-surface block">
                  4. ซ่อมกระเป๋า
                </span>
                <span className="text-[11px] text-on-surface-variant">
                  ระบุจำนวนใบที่ซ่อมในวันนี้
                </span>
              </div>
            </button>
            {repairDone && (
              <div className="px-3.5 pb-3.5 pl-11 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleStepRepairQty(-1)}
                  className="w-10 h-10 rounded-lg border border-outline-variant/35 bg-white flex items-center justify-center text-on-surface hover:bg-surface-container-high"
                  aria-label="ลดจำนวน"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    remove
                  </span>
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10000}
                  value={repairQuantity}
                  onChange={(e) => {
                    setErrorMessage(null);
                    setRepairQuantity(e.target.value);
                  }}
                  className="w-24 h-10 px-3 rounded-lg bg-white border border-outline-variant/35 text-center text-sm font-bold tabular-nums text-on-surface focus:outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => handleStepRepairQty(1)}
                  className="w-10 h-10 rounded-lg border border-outline-variant/35 bg-white flex items-center justify-center text-on-surface hover:bg-surface-container-high"
                  aria-label="เพิ่มจำนวน"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    add
                  </span>
                </button>
                <span className="text-sm font-semibold text-on-surface-variant">
                  ใบ
                </span>
              </div>
            )}
          </div>

          {/* 5 & 6. ถ่ายรูปหรือวีดีโอ + ติดบาร์โค้ด */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setPhotoOrVideo((prev) => !prev);
              }}
              className={`min-h-[52px] px-3.5 py-3 rounded-xl border flex items-center gap-3 text-left transition-colors ${
                photoOrVideo
                  ? "border-primary/45 bg-primary/[0.03]"
                  : "border-outline-variant/25 bg-surface-container-lowest"
              }`}
            >
              <span
                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  photoOrVideo
                    ? "bg-primary border-primary text-white"
                    : "border-outline-variant bg-white"
                }`}
              >
                {photoOrVideo && (
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                )}
              </span>
              <span className="text-sm font-bold text-on-surface">
                5. ถ่ายรูปหรือวีดีโอ
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setAttachBarcode((prev) => !prev);
              }}
              className={`min-h-[52px] px-3.5 py-3 rounded-xl border flex items-center gap-3 text-left transition-colors ${
                attachBarcode
                  ? "border-primary/45 bg-primary/[0.03]"
                  : "border-outline-variant/25 bg-surface-container-lowest"
              }`}
            >
              <span
                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  attachBarcode
                    ? "bg-primary border-primary text-white"
                    : "border-outline-variant bg-white"
                }`}
              >
                {attachBarcode && (
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                )}
              </span>
              <span className="text-sm font-bold text-on-surface">
                6. ติดบาร์โค้ด
              </span>
            </button>
          </div>

          {/* 7. งานพิเศษอื่นๆ ที่ได้รับมอบหมาย */}
          <div
            className={`rounded-xl border transition-colors ${
              specialDone
                ? "border-primary/45 bg-primary/[0.03]"
                : "border-outline-variant/25 bg-surface-container-lowest"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setSpecialDone((prev) => !prev);
              }}
              className="w-full min-h-[48px] px-3.5 py-3 flex items-center gap-3 text-left"
            >
              <span
                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  specialDone
                    ? "bg-primary border-primary text-white"
                    : "border-outline-variant bg-white"
                }`}
              >
                {specialDone && (
                  <span className="material-symbols-outlined text-[15px]">
                    check
                  </span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-on-surface block">
                  7. งานพิเศษอื่นๆ ที่ได้รับมอบหมาย
                </span>
                <span className="text-[11px] text-on-surface-variant">
                  จำเป็นต้องระบุรายละเอียดงานที่ได้รับมอบหมายเมื่อเลือกข้อนี้
                </span>
              </div>
            </button>
            {specialDone && (
              <div className="px-3.5 pb-3.5 pl-11">
                <textarea
                  value={specialDetail}
                  onChange={(e) => {
                    setErrorMessage(null);
                    setSpecialDetail(e.target.value);
                  }}
                  rows={3}
                  maxLength={500}
                  placeholder="ระบุรายละเอียดงานพิเศษที่ได้รับมอบหมาย..."
                  className="w-full p-3 rounded-lg bg-white border border-outline-variant/35 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary resize-none"
                />
              </div>
            )}
          </div>

          {errorMessage && (
            <div className="rounded-lg border border-error/30 bg-error/5 px-3.5 py-2.5 flex items-start gap-2 text-xs font-semibold text-error">
              <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">
                error
              </span>
              <span>{errorMessage}</span>
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-outline-variant/15 bg-surface-container-low/40 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="h-11 px-4 rounded-xl text-sm font-bold text-on-surface-variant hover:bg-surface-container-high transition-colors disabled:opacity-40"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            form="daily-work-report-form"
            disabled={isSubmitting}
            className="h-11 px-5 rounded-xl bg-primary text-white text-sm font-bold flex items-center gap-2 hover:bg-primary/90 active:scale-[0.98] transition-all disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[18px]">logout</span>
            <span>
              {isSubmitting
                ? "กำลังบันทึก..."
                : "ส่งรายงานและบันทึกออกงาน"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
