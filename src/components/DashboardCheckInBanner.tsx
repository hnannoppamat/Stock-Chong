import { FormEvent, memo, useEffect, useMemo, useState } from "react";
import { AttendanceConfig, AttendanceRecord } from "../types";
import {
  calculateCheckInLateInfo,
  calculateLateRatePerMinute,
  formatThaiDateLabel,
  formatThaiTimeLabel,
  getTodayIsoDate,
  normalizeStaffKey,
} from "../utils/attendance";
import { uploadPhoto } from "../utils/image";
import { LiveCameraModal } from "./LiveCameraModal";
import { ResilientImage } from "./ResilientImage";

interface DashboardCheckInBannerProps {
  records: AttendanceRecord[];
  config: AttendanceConfig;
  onCheckIn: (payload: {
    staffName: string;
    photoUrl: string;
    note?: string;
  }) => Promise<void>;
  onCheckOut: (recordId: string) => Promise<void>;
  onOpenFullAttendance: () => void;
  onNotify: (msg: string, icon?: string) => void;
}

const LAST_STAFF_STORAGE_KEY = "denewstock_last_checkin_staff_v1";

export const DashboardCheckInBanner = memo(function DashboardCheckInBanner({
  records,
  config,
  onCheckIn,
  onCheckOut,
  onOpenFullAttendance,
  onNotify,
}: DashboardCheckInBannerProps) {
  const [expandedForm, setExpandedForm] = useState(false);
  const [nowMillis, setNowMillis] = useState(() => Date.now());
  useEffect(() => {
    const intervalMs = expandedForm ? 1000 : 15_000;
    setNowMillis(Date.now());
    const timer = window.setInterval(() => setNowMillis(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [expandedForm]);

  const todayIso = getTodayIsoDate(new Date(nowMillis));

  const [staffNameInput, setStaffNameInput] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(LAST_STAFF_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {
      // ignore
    }
    return config.staffProfiles[0]?.name || "";
  });
  const [photoUrl, setPhotoUrl] = useState<string>("");
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  const knownStaffNames = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of config.staffProfiles) {
      if (p.active === false) continue;
      const key = normalizeStaffKey(p.name);
      if (key && !seen.has(key)) seen.set(key, p.name.trim());
    }
    for (const r of records) {
      const key = normalizeStaffKey(r.staffName);
      if (key && !seen.has(key)) seen.set(key, r.staffName.trim());
    }
    return Array.from(seen.values());
  }, [config.staffProfiles, records]);

  const todayRecords = useMemo(
    () =>
      records
        .filter((r) => r.date === todayIso)
        .sort((a, b) => b.checkInMillis - a.checkInMillis),
    [records, todayIso]
  );

  const liveLatePreview = useMemo(
    () =>
      calculateCheckInLateInfo({
        staffName: staffNameInput.trim() || "พนักงาน",
        checkInMillis: nowMillis,
        dateIso: todayIso,
        config,
        records,
      }),
    [staffNameInput, nowMillis, todayIso, config, records]
  );

  const liveClockStr = useMemo(() => {
    try {
      return new Date(nowMillis).toLocaleTimeString(
        "th-TH",
        expandedForm
          ? { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }
          : { hour: "2-digit", minute: "2-digit", hour12: false }
      );
    } catch {
      return formatThaiTimeLabel(nowMillis);
    }
  }, [nowMillis, expandedForm]);

  const rateM1 = calculateLateRatePerMinute(1, config);
  const rateM2 = calculateLateRatePerMinute(2, config);
  const rateM3 = calculateLateRatePerMinute(3, config);

  const handleCapturedPhoto = async (file: File) => {
    setIsCameraOpen(false);
    setExpandedForm(true);
    setIsUploadingPhoto(true);
    try {
      const result = await uploadPhoto(file, {
        folder: "general",
        maxDimension: 900,
      });
      if (!result.url) {
        onNotify("อัปโหลดรูปหน้าร้านไม่สำเร็จ กรุณาลองใหม่อีกครั้ง", "error");
        return;
      }
      setPhotoUrl(result.url);
      onNotify("ถ่ายรูปหน้าร้านเรียบร้อยแล้ว", "photo_camera");
    } catch (err) {
      onNotify(
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถประมวลผลรูปถ่ายได้ กรุณาลองใหม่",
        "error"
      );
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = staffNameInput.trim().slice(0, 80);
    if (!cleanName) {
      setExpandedForm(true);
      onNotify("กรุณากรอกชื่อพนักงานก่อนเช็คอิน", "error");
      return;
    }
    if (!photoUrl) {
      setExpandedForm(true);
      onNotify("กรุณาถ่ายรูปเมื่อถึงหน้าร้านก่อนกดเช็คอิน", "photo_camera");
      return;
    }
    setIsSubmitting(true);
    try {
      try {
        window.localStorage.setItem(LAST_STAFF_STORAGE_KEY, cleanName);
      } catch {
        // ignore
      }
      await onCheckIn({ staffName: cleanName, photoUrl });
      setPhotoUrl("");
      setExpandedForm(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckOut = async (recordId: string) => {
    setCheckingOutId(recordId);
    try {
      await onCheckOut(recordId);
    } finally {
      setCheckingOutId(null);
    }
  };

  return (
    <section className="rounded-2xl bg-gradient-to-br from-[#e7fbf7] via-white to-[#eef7ff] border border-[#7ad5c5]/70 shadow-xs p-3.5 sm:p-4 flex flex-col gap-3">

      {/* Top Row: Live Clock + Status + Primary Check-In CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-[#0f766e] text-white flex items-center justify-center shrink-0 shadow-xs">
            <span className="material-symbols-outlined text-[24px]">
              how_to_reg
            </span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15px] sm:text-[16px] font-extrabold text-on-surface leading-tight">
                เช็คอินเวลามาทำงาน
              </h2>
              <span
                className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold tabular-nums ${
                  liveLatePreview.isLate
                    ? "bg-error-container text-error"
                    : "bg-[#d5f5ef] text-[#0f5f58]"
                }`}
              >
                {liveLatePreview.isLate
                  ? `สาย ${liveLatePreview.lateMinutes} นาที · หัก ฿${liveLatePreview.deductionThb.toLocaleString()}`
                  : "ตรงเวลา · ไม่ถูกหักเงิน"}
              </span>
            </div>
            <p className="text-[11.5px] text-on-surface-variant mt-0.5 tabular-nums flex items-center gap-1.5 flex-wrap">
              <span className="font-bold text-[#0f766e] text-[13px]">
                {liveClockStr} น.
              </span>
              <span>·</span>
              <span>{formatThaiDateLabel(todayIso)}</span>
              <span>·</span>
              <span>เข้างาน {config.workStartTime} น.</span>
              <span className="hidden md:inline">
                · หักสาย ครั้งที่ 1-3: {rateM1}฿ → ครั้งที่ 4-6: {rateM2}฿ → ครั้งที่ 7-9: {rateM3}฿/นาที (ทบ ×2 ทุก 3 วัน)
              </span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            disabled={isUploadingPhoto}
            onClick={() => {
              setExpandedForm(true);
              setIsCameraOpen(true);
            }}
            className="col-span-2 sm:col-span-1 h-11 sm:h-10 px-3.5 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-[13px] sm:text-[12.5px] font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-[18px]">
              {isUploadingPhoto ? "progress_activity" : "photo_camera"}
            </span>
            <span>
              {isUploadingPhoto
                ? "กำลังอัปโหลดรูป..."
                : photoUrl
                  ? "ถ่ายรูปหน้าร้านใหม่"
                  : "ถ่ายรูปหน้าร้านเช็คอิน"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setExpandedForm((prev) => !prev)}
            className="h-10 px-3 rounded-xl bg-white hover:bg-surface-container-low border border-outline-variant/60 text-on-surface text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[17px]">
              {expandedForm ? "expand_less" : "edit_note"}
            </span>
            <span>{expandedForm ? "ย่อ" : "เช็คอิน"}</span>
          </button>

          <button
            type="button"
            onClick={onOpenFullAttendance}
            className="h-10 px-3 rounded-xl bg-white hover:bg-surface-container-low border border-outline-variant/60 text-[#0f766e] text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <span>ประวัติ / ตั้งค่า</span>
            <span className="material-symbols-outlined text-[16px]">
              arrow_forward
            </span>
          </button>
        </div>
      </div>

      {/* Expandable Inline Check-In Form (auto-opens when taking photo or tapping Check-In) */}
      {(expandedForm || Boolean(photoUrl)) && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="pt-3 border-t border-[#7ad5c5]/40 flex flex-col gap-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
            <div className="md:col-span-7 flex flex-col gap-2">
              <label
                htmlFor="dash-attendance-staff"
                className="text-[12px] font-bold text-on-surface"
              >
                ชื่อพนักงานที่เช็คอิน *
              </label>
              {knownStaffNames.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {knownStaffNames.map((name) => {
                    const active =
                      normalizeStaffKey(staffNameInput) === normalizeStaffKey(name);
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setStaffNameInput(name)}
                        className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold cursor-pointer transition-colors ${
                          active
                            ? "bg-[#0f766e] text-white"
                            : "bg-white border border-outline-variant/50 text-on-surface-variant hover:text-on-surface"
                        }`}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                id="dash-attendance-staff"
                type="text"
                maxLength={80}
                value={staffNameInput}
                onChange={(e) => setStaffNameInput(e.target.value)}
                placeholder="พิมพ์ชื่อพนักงาน เช่น น้องมายด์"
                className="h-10 px-3 rounded-xl bg-white border border-outline-variant/60 text-[13.5px] text-on-surface focus:outline-none focus:border-[#0f766e]"
              />
              <p className="text-[11px] text-on-surface-variant tabular-nums">
                สายไปแล้ว {liveLatePreview.priorLateCount} ครั้งในเดือนนี้ · หากสายวันนี้ (ครั้งที่{" "}
                {liveLatePreview.lateOccurrenceNumber}) คิด{" "}
                <strong className="text-on-surface">
                  {liveLatePreview.ratePerMinuteThb} บาท/นาที
                </strong>{" "}
                (ทบ ×2 ทุกๆ 3 วันที่สาย)
              </p>
            </div>

            <div className="md:col-span-5 flex flex-col gap-2">
              <span className="text-[12px] font-bold text-on-surface">
                รูปถ่ายเมื่อถึงหน้าร้าน *
              </span>
              {photoUrl ? (
                <div className="relative rounded-xl overflow-hidden border border-[#0f766e]/40 bg-white h-28 flex items-center justify-center">
                  <ResilientImage
                    src={photoUrl}
                    alt="รูปถ่ายหน้าร้าน"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setPhotoUrl("")}
                    aria-label="ลบรูปถ่าย"
                    className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      close
                    </span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isUploadingPhoto}
                  onClick={() => setIsCameraOpen(true)}
                  className="h-24 rounded-xl border-2 border-dashed border-[#0f766e]/40 bg-white/80 hover:bg-white text-[#0f766e] flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors px-2 text-center"
                >
                  <span className="material-symbols-outlined text-[26px]">
                    photo_camera
                  </span>
                  <span className="text-[12px] font-bold">
                    {isUploadingPhoto
                      ? "กำลังบีบอัดและอัปโหลดรูป..."
                      : "แตะเปิดกล้องถ่ายรูปหน้าร้าน"}
                  </span>
                  <span className="text-[10px] text-on-surface-variant">
                    ถ่ายสดด้วยกล้องเท่านั้น
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setExpandedForm(false)}
              className="h-10 px-3.5 rounded-xl bg-white border border-outline-variant/60 text-on-surface-variant text-[12.5px] font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isUploadingPhoto || !photoUrl || !staffNameInput.trim()}
              className="h-10 px-5 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] disabled:bg-surface-container disabled:text-on-surface-variant text-white text-[13px] font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[18px]">
                check_circle
              </span>
              <span>{isSubmitting ? "กำลังบันทึกเช็คอิน..." : "ยืนยันเช็คอินเข้างาน"}</span>
            </button>
          </div>
        </form>
      )}

      {/* Today's Checked-In Staff Compact Strip */}
      {todayRecords.length > 0 && (
        <div className="pt-2 border-t border-[#7ad5c5]/35 flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-bold text-[#0f5f58]">
            เช็คอินวันนี้ ({todayRecords.length}):
          </span>
          {todayRecords.slice(0, 5).map((rec) => (
            <div
              key={rec.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-outline-variant/45 text-[11.5px]"
            >
              <span className="font-bold text-on-surface">{rec.staffName}</span>
              <span className="text-on-surface-variant tabular-nums">
                {rec.checkInAtLabel}
              </span>
              {rec.lateMinutes > 0 ? (
                <span className="text-error font-bold tabular-nums">
                  สาย {rec.lateMinutes}น. (-฿{rec.deductionThb})
                </span>
              ) : (
                <span className="text-[#146e48] font-semibold">ตรงเวลา</span>
              )}
              {!rec.checkOutMillis ? (
                <button
                  type="button"
                  disabled={checkingOutId === rec.id}
                  onClick={() => void handleCheckOut(rec.id)}
                  className="ml-0.5 px-2 py-0.5 rounded-full bg-primary-fixed text-on-primary-fixed hover:bg-primary hover:text-on-primary text-[10.5px] font-bold cursor-pointer transition-colors"
                >
                  {checkingOutId === rec.id ? "..." : "ออกงาน"}
                </button>
              ) : (
                <span className="text-[10.5px] text-on-surface-variant tabular-nums">
                  · ออก {rec.checkOutAtLabel}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <LiveCameraModal
        open={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={(file) => void handleCapturedPhoto(file)}
      />
    </section>
  );
});
