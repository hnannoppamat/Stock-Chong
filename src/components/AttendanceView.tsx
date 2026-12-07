import { FormEvent, memo, useEffect, useMemo, useState } from "react";
import {
  AttendanceConfig,
  AttendanceEscalationMode,
  AttendanceRecord,
  AttendanceStaffProfile,
  RoleMode,
} from "../types";
import {
  calculateCheckInLateInfo,
  calculateLateRatePerMinute,
  formatThaiDateLabel,
  formatThaiMonthLabel,
  formatThaiTimeLabel,
  getMonthKey,
  getTodayIsoDate,
  normalizeStaffKey,
  summarizeMonthlyAttendance,
} from "../utils/attendance";
import { uploadPhoto } from "../utils/image";
import { formatDailyReportItems } from "../utils/dailyWorkReportUtils";
import { useIosScrollLock } from "../utils/iosScrollLock";
import { ImageLightboxModal } from "./ImageLightboxModal";
import { LiveCameraModal } from "./LiveCameraModal";
import { ResilientImage } from "./ResilientImage";

interface AttendanceViewProps {
  role: RoleMode;
  records: AttendanceRecord[];
  config: AttendanceConfig;
  isLoading?: boolean;
  onCheckIn: (payload: {
    staffName: string;
    photoUrl: string;
    note?: string;
  }) => Promise<void>;
  onCheckOut: (recordId: string) => Promise<void>;
  onUpdateRecord?: (
    recordId: string,
    patch: {
      staffName: string;
      date: string;
      checkInAtLabel: string;
      checkOutAtLabel?: string;
      lateMinutes: number;
      deductionThb: number;
      note?: string;
    }
  ) => Promise<void>;
  onDeleteRecord: (recordId: string) => Promise<void>;
  onUpdateConfig: (nextConfig: AttendanceConfig) => Promise<void>;
  onNotify: (msg: string, icon?: string) => void;
}

const LAST_STAFF_STORAGE_KEY = "denewstock_last_checkin_staff_v1";

export const AttendanceView = memo(function AttendanceView({
  role,
  records,
  config,
  isLoading = false,
  onCheckIn,
  onCheckOut,
  onUpdateRecord,
  onDeleteRecord,
  onUpdateConfig,
  onNotify,
}: AttendanceViewProps) {
  const isOwner = role === "owner";

  // Live clock ticking every second
  const [nowMillis, setNowMillis] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMillis(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const todayIso = getTodayIsoDate(new Date(nowMillis));
  const currentMonthKey = getMonthKey(todayIso);

  // Check-in form state
  const [staffNameInput, setStaffNameInput] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(LAST_STAFF_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {
      // Ignore storage errors
    }
    return config.staffProfiles[0]?.name || "";
  });
  const [photoUrl, setPhotoUrl] = useState<string>("");
  const [noteInput, setNoteInput] = useState<string>("");
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSubmittingCheckIn, setIsSubmittingCheckIn] = useState(false);
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [editStaffName, setEditStaffName] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editCheckInLabel, setEditCheckInLabel] = useState("");
  const [editCheckOutLabel, setEditCheckOutLabel] = useState("");
  const [editLateMinutes, setEditLateMinutes] = useState("0");
  const [editDeductionThb, setEditDeductionThb] = useState("0");
  const [editNote, setEditNote] = useState("");
  const [isSavingEditRecord, setIsSavingEditRecord] = useState(false);
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editingStaffNameDraft, setEditingStaffNameDraft] = useState("");
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    url: string;
    label: string;
    subtitle: string;
  } | null>(null);

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  useIosScrollLock(Boolean(editingRecord));

  const openEditAttendance = (rec: AttendanceRecord) => {
    setEditingRecord(rec);
    setEditStaffName(rec.staffName);
    setEditDate(rec.date);
    setEditCheckInLabel(rec.checkInAtLabel);
    setEditCheckOutLabel(rec.checkOutAtLabel || "");
    setEditLateMinutes(String(rec.lateMinutes));
    setEditDeductionThb(String(rec.deductionThb));
    setEditNote(rec.note || "");
  };

  const handleSaveEditAttendance = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingRecord || !onUpdateRecord) return;
    const cleanStaff = editStaffName.trim();
    if (!cleanStaff) return;
    setIsSavingEditRecord(true);
    try {
      await onUpdateRecord(editingRecord.id, {
        staffName: cleanStaff.slice(0, 80),
        date: editDate || editingRecord.date,
        checkInAtLabel: editCheckInLabel.trim() || editingRecord.checkInAtLabel,
        checkOutAtLabel: editCheckOutLabel.trim() || undefined,
        lateMinutes: Math.max(0, Math.round(Number(editLateMinutes) || 0)),
        deductionThb: Math.max(0, Number(editDeductionThb) || 0),
        note: editNote.trim() || undefined,
      });
      setEditingRecord(null);
    } finally {
      setIsSavingEditRecord(false);
    }
  };

  // Monthly history filter state
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [filterStaffName, setFilterStaffName] = useState<string>("all");

  // Owner policy settings form state
  const [showPolicyPanel, setShowPolicyPanel] = useState(false);
  const [workStartDraft, setWorkStartDraft] = useState(config.workStartTime);
  const [graceDraft, setGraceDraft] = useState(String(config.graceMinutes));
  const [baseRateDraft, setBaseRateDraft] = useState(String(config.baseLateRateThb));
  const [escalationDraft, setEscalationDraft] = useState<AttendanceEscalationMode>(
    config.escalationMode
  );
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffFirstMonth, setNewStaffFirstMonth] = useState(currentMonthKey);
  const [isSavingPolicy, setIsSavingPolicy] = useState(false);

  useEffect(() => {
    setWorkStartDraft(config.workStartTime);
    setGraceDraft(String(config.graceMinutes));
    setBaseRateDraft(String(config.baseLateRateThb));
    setEscalationDraft(config.escalationMode);
  }, [config]);

  // All known staff names (profiles + historical records)
  const knownStaffNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of config.staffProfiles) {
      if (p.active !== false && p.name.trim()) {
        map.set(normalizeStaffKey(p.name), p.name.trim());
      }
    }
    for (const r of records) {
      if (r.staffName.trim()) {
        const key = normalizeStaffKey(r.staffName);
        if (!map.has(key)) map.set(key, r.staffName.trim());
      }
    }
    return Array.from(map.values());
  }, [config.staffProfiles, records]);

  // Live preview of late calculation for the currently typed/selected staff
  const liveLatePreview = useMemo(() => {
    return calculateCheckInLateInfo({
      staffName: staffNameInput.trim() || "พนักงาน",
      checkInMillis: nowMillis,
      dateIso: todayIso,
      config,
      records,
    });
  }, [staffNameInput, nowMillis, todayIso, config, records]);

  // Today's check-ins
  const todayRecords = useMemo(
    () => records.filter((r) => r.date === todayIso),
    [records, todayIso]
  );

  const selectedStaffTodayRecord = useMemo(() => {
    const key = normalizeStaffKey(staffNameInput);
    if (!key) return null;
    return todayRecords.find((r) => normalizeStaffKey(r.staffName) === key) || null;
  }, [todayRecords, staffNameInput]);

  // Monthly summary & filtered records
  const monthlySummary = useMemo(
    () => summarizeMonthlyAttendance(records, selectedMonth, config),
    [records, selectedMonth, config]
  );

  const filteredMonthRecords = useMemo(() => {
    return records.filter((r) => {
      if (getMonthKey(r.date || r.monthKey) !== selectedMonth) return false;
      if (
        filterStaffName !== "all" &&
        normalizeStaffKey(r.staffName) !== normalizeStaffKey(filterStaffName)
      ) {
        return false;
      }
      return true;
    });
  }, [records, selectedMonth, filterStaffName]);

  const handleCapturedPhoto = async (file: File) => {
    setIsCameraOpen(false);
    setIsUploadingPhoto(true);
    try {
      const result = await uploadPhoto(file, {
        folder: "general",
        maxDimension: 900,
      });
      if (!result.url) {
        onNotify(
          "อัปโหลดรูปหน้าร้านไม่สำเร็จ กรุณาลองถ่ายใหม่อีกครั้ง",
          "error"
        );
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

  const handleSubmitCheckIn = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = staffNameInput.trim().slice(0, 80);
    if (!cleanName) {
      onNotify("กรุณาระบุชื่อพนักงานก่อนเช็คอิน", "error");
      return;
    }
    if (!photoUrl) {
      onNotify("กรุณาถ่ายรูปเมื่อถึงหน้าร้านก่อนกดเช็คอิน", "photo_camera");
      return;
    }
    setIsSubmittingCheckIn(true);
    try {
      try {
        window.localStorage.setItem(LAST_STAFF_STORAGE_KEY, cleanName);
      } catch {
        // Ignore storage errors
      }
      await onCheckIn({
        staffName: cleanName,
        photoUrl,
        note: noteInput.trim() || undefined,
      });
      setPhotoUrl("");
      setNoteInput("");
    } finally {
      setIsSubmittingCheckIn(false);
    }
  };

  const handleSavePolicy = async (e: FormEvent) => {
    e.preventDefault();
    const parsedGrace = Math.max(0, Math.min(120, Math.round(Number(graceDraft) || 0)));
    const parsedBase = Math.max(0, Math.min(1000, Number(baseRateDraft) || 1));
    const safeStart = /^([01]\d|2[0-3]):([0-5]\d)$/.test(workStartDraft.trim())
      ? workStartDraft.trim()
      : "09:00";

    setIsSavingPolicy(true);
    try {
      await onUpdateConfig({
        ...config,
        workStartTime: safeStart,
        graceMinutes: parsedGrace,
        baseLateRateThb: parsedBase,
        escalationMode: escalationDraft,
      });
      setShowPolicyPanel(false);
    } finally {
      setIsSavingPolicy(false);
    }
  };

  const handleAddStaffProfile = async () => {
    const clean = newStaffName.trim().slice(0, 80);
    if (!clean) {
      onNotify("กรุณากรอกชื่อพนักงาน", "error");
      return;
    }
    const key = normalizeStaffKey(clean);
    const exists = config.staffProfiles.some((p) => normalizeStaffKey(p.name) === key);
    if (exists) {
      onNotify(`มีรายชื่อ "${clean}" อยู่ในระบบแล้ว`, "info");
      return;
    }
    const nextProfile: AttendanceStaffProfile = {
      id: `stf_${Date.now().toString(36)}`,
      name: clean,
      firstWorkMonth: /^\d{4}-\d{2}$/.test(newStaffFirstMonth)
        ? newStaffFirstMonth
        : currentMonthKey,
      active: true,
    };
    await onUpdateConfig({
      ...config,
      staffProfiles: [...config.staffProfiles, nextProfile],
    });
    setNewStaffName("");
  };

  const handleUpdateStaffFirstMonth = async (
    staffId: string,
    nextMonth: string
  ) => {
    if (!/^\d{4}-\d{2}$/.test(nextMonth)) return;
    await onUpdateConfig({
      ...config,
      staffProfiles: config.staffProfiles.map((p) =>
        p.id === staffId ? { ...p, firstWorkMonth: nextMonth } : p
      ),
    });
  };

  const handleRenameStaffProfile = async (staffId: string, nextName: string) => {
    const clean = nextName.trim().slice(0, 80);
    if (!clean) return;
    await onUpdateConfig({
      ...config,
      staffProfiles: config.staffProfiles.map((p) =>
        p.id === staffId ? { ...p, name: clean } : p
      ),
    });
    setEditingStaffId(null);
    setEditingStaffNameDraft("");
  };

  const handleRemoveStaffProfile = async (staffId: string) => {
    await onUpdateConfig({
      ...config,
      staffProfiles: config.staffProfiles.filter((p) => p.id !== staffId),
    });
  };

  const liveClockStr = useMemo(() => {
    try {
      return new Date(nowMillis).toLocaleTimeString("th-TH", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
    } catch {
      return formatThaiTimeLabel(nowMillis);
    }
  }, [nowMillis]);

  const rateMonth1 = calculateLateRatePerMinute(1, config);
  const rateMonth2 = calculateLateRatePerMinute(2, config);
  const rateMonth3 = calculateLateRatePerMinute(3, config);
  const rateMonth4 = calculateLateRatePerMinute(4, config);
  const rateMonth5 = calculateLateRatePerMinute(5, config);

  return (
    <div className="flex flex-col w-full gap-4 pb-8 max-w-4xl mx-auto">
      {/* Header Row */}
      <section className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-[20px] sm:text-[22px] font-bold text-on-surface tracking-tight flex items-center gap-2">
            <span className="material-symbols-outlined text-primary text-[24px]">
              how_to_reg
            </span>
            <span>เช็คอินเวลามาทำงาน</span>
          </h1>
          <p className="text-[12.5px] text-on-surface-variant mt-0.5">
            ถ่ายรูปเมื่อถึงหน้าร้านเพื่อลงเวลาเข้างาน และคำนวณยอดหักมาสายอัตโนมัติรายเดือน
          </p>
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={() => setShowPolicyPanel((prev) => !prev)}
            className={`w-full sm:w-auto h-10 sm:h-9 px-3.5 rounded-xl text-[12.5px] sm:text-[12px] font-semibold flex items-center justify-center gap-1.5 border cursor-pointer transition-colors shrink-0 ${
              showPolicyPanel
                ? "bg-primary text-on-primary border-primary"
                : "bg-surface-container-lowest text-on-surface border-outline-variant/60 hover:bg-surface-container-low"
            }`}
          >
            <span className="material-symbols-outlined text-[17px]">tune</span>
            <span>ตั้งค่าเวลาเข้างาน / อัตราหักสาย</span>
          </button>
        )}
      </section>

      {/* Owner Policy & Staff Start-Month Configuration Panel */}
      {isOwner && showPolicyPanel && (
        <section className="bg-surface-container-lowest border border-primary/35 rounded-2xl p-4 shadow-xs flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-bold text-on-surface flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[19px] text-primary">
                settings_applications
              </span>
              <span>ตั้งค่ากติกาเวลาเข้างานและหักเงินมาสาย</span>
            </h2>
            <button
              type="button"
              onClick={() => setShowPolicyPanel(false)}
              className="text-[12px] font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              ปิด
            </button>
          </div>

          <form onSubmit={(e) => void handleSavePolicy(e)} className="flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] font-semibold text-on-surface-variant">
                  เวลาเข้างานปกติ
                </span>
                <input
                  type="time"
                  value={workStartDraft}
                  onChange={(e) => setWorkStartDraft(e.target.value)}
                  className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13.5px] font-semibold text-on-surface focus:outline-none focus:border-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] font-semibold text-on-surface-variant">
                  เวลาผ่อนผัน (นาที)
                </span>
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={graceDraft}
                  onChange={(e) => setGraceDraft(e.target.value)}
                  className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13.5px] font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] font-semibold text-on-surface-variant">
                  หักมาสายเริ่มต้น ครั้งที่ 1–3 (บาท/นาที)
                </span>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  step="0.5"
                  value={baseRateDraft}
                  onChange={(e) => setBaseRateDraft(e.target.value)}
                  className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13.5px] font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </label>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-semibold text-on-surface-variant">
                สูตรทบอัตราหักสายเมื่อสายเกิน 3 ครั้ง (ทบทุกๆ 3 วันที่สายในเดือนนั้น)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEscalationDraft("double")}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                    escalationDraft === "double"
                      ? "bg-primary-fixed/50 border-primary text-on-surface"
                      : "bg-surface-container-low border-outline-variant/50 text-on-surface-variant"
                  }`}
                >
                  <p className="text-[12.5px] font-bold">
                    ทบเพิ่ม 2 เท่าทุกๆ 3 วันที่สาย (×2 ทุก 3 ครั้ง)
                  </p>
                  <p className="text-[11px] opacity-85 mt-0.5 tabular-nums">
                    ครั้งที่ 1–3 = {baseRateDraft || 1}฿ → ครั้งที่ 4–6 ={" "}
                    {(Number(baseRateDraft) || 1) * 2}฿ → ครั้งที่ 7–9 ={" "}
                    {(Number(baseRateDraft) || 1) * 4}฿ → ครั้งที่ 10–12 ={" "}
                    {(Number(baseRateDraft) || 1) * 8}฿/นาที
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setEscalationDraft("linear")}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                    escalationDraft === "linear"
                      ? "bg-primary-fixed/50 border-primary text-on-surface"
                      : "bg-surface-container-low border-outline-variant/50 text-on-surface-variant"
                  }`}
                >
                  <p className="text-[12.5px] font-bold">
                    เพิ่มขั้นละ +{baseRateDraft || 1} บาท ทุกๆ 3 วันที่สาย
                  </p>
                  <p className="text-[11px] opacity-85 mt-0.5 tabular-nums">
                    ครั้งที่ 1–3 = {baseRateDraft || 1}฿ → ครั้งที่ 4–6 ={" "}
                    {(Number(baseRateDraft) || 1) * 2}฿ → ครั้งที่ 7–9 ={" "}
                    {(Number(baseRateDraft) || 1) * 3}฿/นาที
                  </p>
                </button>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSavingPolicy}
                className="h-10 px-4 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[18px]">save</span>
                <span>{isSavingPolicy ? "กำลังบันทึก..." : "บันทึกกติกาเข้างาน"}</span>
              </button>
            </div>
          </form>

          {/* Staff Profile Management */}
          <div className="pt-3 border-t border-surface-container flex flex-col gap-2.5">
            <h3 className="text-[13px] font-bold text-on-surface">
              รายชื่อพนักงานประจำร้าน
            </h3>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                maxLength={80}
                value={newStaffName}
                onChange={(e) => setNewStaffName(e.target.value)}
                placeholder="ชื่อพนักงาน เช่น น้องมายด์"
                className="flex-1 h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13px] text-on-surface focus:outline-none focus:border-primary"
              />
              <input
                type="month"
                value={newStaffFirstMonth}
                onChange={(e) => setNewStaffFirstMonth(e.target.value)}
                aria-label="เดือนแรกที่เริ่มงาน"
                className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13px] text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={() => void handleAddStaffProfile()}
                className="h-10 px-3.5 rounded-xl bg-secondary text-on-secondary text-[12.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[17px]">person_add</span>
                <span>เพิ่มพนักงาน</span>
              </button>
            </div>

            {config.staffProfiles.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {config.staffProfiles.map((prof) => (
                  <div
                    key={prof.id}
                    className="flex items-center justify-between gap-2 flex-wrap bg-surface-container-low rounded-xl px-3 py-2 border border-outline-variant/40"
                  >
                    {editingStaffId === prof.id ? (
                      <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
                        <input
                          type="text"
                          maxLength={80}
                          value={editingStaffNameDraft}
                          onChange={(e) => setEditingStaffNameDraft(e.target.value)}
                          className="flex-1 h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-primary text-[12.5px] text-on-surface"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void handleRenameStaffProfile(
                              prof.id,
                              editingStaffNameDraft
                            )
                          }
                          className="h-8 px-2.5 rounded-lg bg-primary text-on-primary text-[11.5px] font-semibold cursor-pointer"
                        >
                          บันทึก
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStaffId(null);
                            setEditingStaffNameDraft("");
                          }}
                          className="h-8 px-2 rounded-lg bg-surface-container text-on-surface-variant text-[11.5px] cursor-pointer"
                        >
                          ยกเลิก
                        </button>
                      </div>
                    ) : (
                      <span className="text-[13px] font-semibold text-on-surface">
                        {prof.name}
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-on-surface-variant">
                        เริ่มงานเดือน:
                      </span>
                      <input
                        type="month"
                        value={prof.firstWorkMonth}
                        onChange={(e) =>
                          void handleUpdateStaffFirstMonth(prof.id, e.target.value)
                        }
                        className="h-8 px-2 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-[12px] text-on-surface"
                      />
                      {editingStaffId !== prof.id && (
                        <button
                          type="button"
                          aria-label={`แก้ไขชื่อ ${prof.name}`}
                          title="แก้ไขชื่อพนักงาน"
                          onClick={() => {
                            setEditingStaffId(prof.id);
                            setEditingStaffNameDraft(prof.name);
                          }}
                          className="w-8 h-8 rounded-lg hover:bg-primary-fixed/60 text-on-surface-variant hover:text-primary flex items-center justify-center cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[17px]">
                            edit
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`ลบรายชื่อ ${prof.name}`}
                        onClick={() => void handleRemoveStaffProfile(prof.id)}
                        className="w-8 h-8 rounded-lg hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[17px]">
                          delete
                        </span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Main Check-In Form Card */}
      <section className="bg-surface-container-lowest border border-outline-variant/45 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col gap-4">
        {/* Live Clock & Shift Policy Strip */}
        <div className="rounded-xl bg-primary-fixed/35 border border-primary/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-primary text-on-primary flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[26px]">
                schedule
              </span>
            </div>
            <div>
              <p className="text-[11.5px] font-semibold text-on-surface-variant">
                {formatThaiDateLabel(todayIso)} · เข้างาน {config.workStartTime} น.
                {config.graceMinutes > 0 ? ` (ผ่อนผัน ${config.graceMinutes} นาที)` : ""}
              </p>
              <p className="text-[26px] font-extrabold text-on-surface tabular-nums leading-tight tracking-tight">
                {liveClockStr} น.
              </p>
            </div>
          </div>

          <div
            className={`px-3 py-2 rounded-xl border text-left sm:text-right ${
              liveLatePreview.isLate
                ? "bg-error-container/60 border-error/30 text-error"
                : "bg-secondary-container/70 border-secondary/35 text-on-secondary-container"
            }`}
          >
            <p className="text-[12.5px] font-bold tabular-nums">
              {liveLatePreview.isLate
                ? `มาสาย ${liveLatePreview.lateMinutes} นาที · หัก ฿${liveLatePreview.deductionThb.toLocaleString()}`
                : "ตรงเวลา · ไม่ถูกหักเงิน"}
            </p>
            <p className="text-[11px] opacity-85 tabular-nums mt-0.5">
              สายครั้งที่ {liveLatePreview.lateOccurrenceNumber} ของเดือนนี้ (สายแล้ว{" "}
              {liveLatePreview.priorLateCount} ครั้ง) · อัตรา{" "}
              {liveLatePreview.ratePerMinuteThb} บาท/นาที
            </p>
          </div>
        </div>

        {/* Late Policy Ladder Summary */}
        <div className="rounded-xl bg-surface-container-low/80 border border-outline-variant/35 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="font-semibold text-on-surface flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px] text-primary">
              payments
            </span>
            <span>กติกาหักมาสาย (ทบ ×2 ทุก 3 วัน):</span>
          </span>
          <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
            <span className="px-2 py-0.5 rounded-md bg-secondary-container text-on-secondary-container font-bold">
              ครั้งที่ 1–3: {rateMonth1} บ./นาที
            </span>
            <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 font-semibold">
              ครั้งที่ 4–6: {rateMonth2} บ./นาที
            </span>
            <span className="px-2 py-0.5 rounded-md bg-orange-100 text-orange-900 font-semibold">
              ครั้งที่ 7–9: {rateMonth3} บ./นาที
            </span>
            <span className="px-2 py-0.5 rounded-md bg-error-container text-error font-semibold">
              ครั้งที่ 10–12: {rateMonth4} บ./นาที
            </span>
            <span className="px-2 py-0.5 rounded-md bg-error/15 text-error font-bold">
              ครั้งที่ 13–15: {rateMonth5} บ./นาที
            </span>
          </div>
        </div>

        {/* Check-In Form */}
        <form onSubmit={(e) => void handleSubmitCheckIn(e)} className="flex flex-col gap-3.5">
          {/* Staff Selector */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="attendance-staff-name"
              className="text-[12.5px] font-bold text-on-surface"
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
                      className={`h-8 px-3 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? "bg-primary text-on-primary"
                          : "bg-surface-container text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            )}
            <input
              id="attendance-staff-name"
              type="text"
              maxLength={80}
              value={staffNameInput}
              onChange={(e) => setStaffNameInput(e.target.value)}
              placeholder="พิมพ์ชื่อพนักงาน หรือเลือกจากปุ่มด้านบน"
              className="h-11 px-3.5 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[14px] font-medium text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
            />
          </div>

          {/* Already Checked In Today Notice */}
          {selectedStaffTodayRecord && (
            <div className="rounded-xl bg-secondary-container/45 border border-secondary/35 p-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                {selectedStaffTodayRecord.photoUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxPhoto({
                        url: selectedStaffTodayRecord.photoUrl,
                        label: `${selectedStaffTodayRecord.staffName} · เช็คอินวันนี้`,
                        subtitle: `${selectedStaffTodayRecord.checkInAtLabel} น.`,
                      })
                    }
                    className="w-11 h-11 rounded-lg overflow-hidden border border-secondary/40 shrink-0 cursor-pointer"
                  >
                    <ResilientImage
                      src={selectedStaffTodayRecord.photoUrl}
                      alt={`รูปเช็คอิน ${selectedStaffTodayRecord.staffName}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                )}
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-on-secondary-container truncate">
                    {selectedStaffTodayRecord.staffName} เช็คอินวันนี้แล้ว ({selectedStaffTodayRecord.checkInAtLabel} น.)
                  </p>
                  <p className="text-[11.5px] text-on-secondary-container/85 tabular-nums">
                    {selectedStaffTodayRecord.lateMinutes > 0
                      ? `มาสาย ${selectedStaffTodayRecord.lateMinutes} นาที · หัก ฿${selectedStaffTodayRecord.deductionThb.toLocaleString()}`
                      : "เข้างานตรงเวลา"}
                    {selectedStaffTodayRecord.checkOutAtLabel
                      ? ` · เลิกงาน ${selectedStaffTodayRecord.checkOutAtLabel} น.`
                      : ""}
                  </p>
                </div>
              </div>

              {!selectedStaffTodayRecord.checkOutAtLabel && (
                <button
                  type="button"
                  disabled={checkingOutId === selectedStaffTodayRecord.id}
                  onClick={async () => {
                    setCheckingOutId(selectedStaffTodayRecord.id);
                    try {
                      await onCheckOut(selectedStaffTodayRecord.id);
                    } finally {
                      setCheckingOutId(null);
                    }
                  }}
                  className="h-9 px-3.5 rounded-xl bg-secondary text-on-secondary text-[12px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    logout
                  </span>
                  <span>
                    {checkingOutId === selectedStaffTodayRecord.id
                      ? "กำลังบันทึก..."
                      : "เช็คเอาท์เลิกงาน"}
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Storefront Photo Capture Box */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-bold text-on-surface flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[17px] text-primary">
                storefront
              </span>
              <span>รูปถ่ายเมื่อถึงหน้าร้าน *</span>
            </span>

            {photoUrl ? (
              <div className="relative rounded-xl overflow-hidden border border-secondary/45 bg-surface-container-low">
                <button
                  type="button"
                  onClick={() =>
                    setLightboxPhoto({
                      url: photoUrl,
                      label: "รูปถ่ายหน้าร้านก่อนเช็คอิน",
                      subtitle: `${formatThaiDateLabel(todayIso)} · ${liveClockStr} น.`,
                    })
                  }
                  className="block w-full max-h-64 overflow-hidden cursor-pointer"
                >
                  <ResilientImage
                    src={photoUrl}
                    alt="รูปถ่ายหน้าร้าน"
                    className="w-full max-h-64 object-cover"
                  />
                </button>
                <div className="p-2.5 flex items-center justify-between gap-2 bg-surface-container-lowest/95 border-t border-outline-variant/30">
                  <span className="text-[12px] font-semibold text-secondary flex items-center gap-1">
                    <span className="material-symbols-outlined text-[16px]">
                      check_circle
                    </span>
                    <span>แนบรูปหน้าร้านแล้ว</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isUploadingPhoto}
                      onClick={() => setIsCameraOpen(true)}
                      className="h-8 px-2.5 rounded-lg bg-primary-fixed text-on-primary-fixed text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px]">
                        photo_camera
                      </span>
                      <span>ถ่ายใหม่</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhotoUrl("")}
                      className="h-8 px-2.5 rounded-lg bg-surface-container text-on-surface-variant hover:text-error text-[11.5px] font-semibold cursor-pointer"
                    >
                      ลบรูป
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border-2 border-dashed border-primary/40 bg-primary-fixed/15 p-4 flex flex-col items-center gap-2.5">
                <button
                  type="button"
                  disabled={isUploadingPhoto}
                  onClick={() => setIsCameraOpen(true)}
                  className="w-full min-h-[54px] px-4 rounded-xl bg-primary hover:bg-primary-dim text-on-primary font-bold text-[14px] flex items-center justify-center gap-2 shadow-xs cursor-pointer active:scale-[0.98] disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[22px]">
                    {isUploadingPhoto ? "progress_activity" : "photo_camera"}
                  </span>
                  <span>
                    {isUploadingPhoto
                      ? "กำลังย่อและอัปโหลดรูป..."
                      : "เปิดกล้องถ่ายรูปหน้าร้าน"}
                  </span>
                </button>
                <p className="text-[11.5px] text-on-surface-variant text-center">
                  ถ่ายรูปสดเมื่อถึงหน้าร้านด้วยกล้องเท่านั้น (ไม่สามารถเลือกรูปจากเครื่องได้)
                </p>
              </div>
            )}
          </div>

          {/* Optional Note */}
          <input
            type="text"
            maxLength={300}
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="หมายเหตุเพิ่มเติม (ไม่บังคับ) เช่น เปิดร้านเรียบร้อย"
            className="h-10 px-3.5 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
          />

          {/* Submit Check-In Button */}
          <button
            type="submit"
            disabled={isSubmittingCheckIn || isUploadingPhoto || !photoUrl || !staffNameInput.trim()}
            className="min-h-[48px] px-4 rounded-xl bg-primary hover:bg-primary-dim disabled:opacity-50 text-on-primary font-bold text-[14.5px] flex items-center justify-center gap-2 shadow-sm cursor-pointer active:scale-[0.99] transition-all"
          >
            <span className="material-symbols-outlined text-[21px]">
              {isSubmittingCheckIn ? "progress_activity" : "check_circle"}
            </span>
            <span>
              {isSubmittingCheckIn
                ? "กำลังบันทึกเช็คอิน..."
                : `ยืนยันเช็คอินเข้างาน (${liveClockStr.slice(0, 5)} น.)`}
            </span>
          </button>
        </form>
      </section>

      {/* Monthly Late & Deduction Summary */}
      <section className="bg-surface-container-lowest border border-outline-variant/45 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-[15.5px] font-bold text-on-surface flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[20px] text-primary">
                calendar_month
              </span>
              <span>สรุปการเข้างานและยอดหักสาย · {formatThaiMonthLabel(selectedMonth)}</span>
            </h2>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value || currentMonthKey)}
              aria-label="เลือกเดือน"
              className="h-9 px-2.5 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[12.5px] font-semibold text-on-surface"
            />
            {knownStaffNames.length > 0 && (
              <select
                value={filterStaffName}
                onChange={(e) => setFilterStaffName(e.target.value)}
                aria-label="กรองตามชื่อพนักงาน"
                className="h-9 px-2.5 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[12.5px] font-semibold text-on-surface"
              >
                <option value="all">พนักงานทุกคน</option>
                {knownStaffNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* 4 Summary KPI Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-xl bg-surface-container-low p-3 border border-outline-variant/35">
            <p className="text-[11px] text-on-surface-variant">เช็คอินเดือนนี้</p>
            <p className="text-[20px] font-extrabold text-on-surface tabular-nums mt-0.5">
              {monthlySummary.totalCheckIns} <span className="text-[12px] font-medium">ครั้ง</span>
            </p>
          </div>
          <div className="rounded-xl bg-secondary-container/45 p-3 border border-secondary/30">
            <p className="text-[11px] text-on-secondary-container/85">ตรงเวลา</p>
            <p className="text-[20px] font-extrabold text-secondary tabular-nums mt-0.5">
              {monthlySummary.onTimeCount} <span className="text-[12px] font-medium">วัน</span>
            </p>
          </div>
          <div className="rounded-xl bg-amber-50 p-3 border border-amber-300/60">
            <p className="text-[11px] text-amber-900/80">มาสายรวม</p>
            <p className="text-[20px] font-extrabold text-amber-900 tabular-nums mt-0.5">
              {monthlySummary.totalLateMinutes}{" "}
              <span className="text-[12px] font-medium">นาที</span>
            </p>
            <p className="text-[10.5px] text-amber-900/75 tabular-nums">
              ({monthlySummary.lateCount} วัน)
            </p>
          </div>
          <div className="rounded-xl bg-error-container/55 p-3 border border-error/30">
            <p className="text-[11px] text-error/90 font-semibold">ยอดหักเงินมาสาย</p>
            <p className="text-[20px] font-extrabold text-error tabular-nums mt-0.5">
              ฿{monthlySummary.totalDeductionThb.toLocaleString()}
            </p>
          </div>
        </div>

        {/* Per-Staff Monthly Breakdown */}
        {monthlySummary.staffBreakdown.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-[12.5px] font-bold text-on-surface-variant">
              สรุปรายคนประจำเดือน
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {monthlySummary.staffBreakdown.map((st) => (
                <div
                  key={st.staffName}
                  className="rounded-xl bg-surface-container-low/80 border border-outline-variant/40 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-bold text-on-surface truncate">
                      {st.staffName}
                    </p>
                    <p className="text-[11px] text-on-surface-variant tabular-nums">
                      สาย {st.lateDays} ครั้ง · อัตราครั้งถัดไป {st.nextLateRateThb} บ./นาที · ทำงาน{" "}
                      {st.daysWorked} วัน
                    </p>
                    <p className="text-[11px] text-on-surface-variant tabular-nums">
                      ตรงเวลา {st.onTimeDays} วัน · มาสายรวม {st.totalLateMinutes} นาที
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-[10.5px] text-on-surface-variant">หักสายเดือนนี้</p>
                    <p
                      className={`text-[16px] font-extrabold ${
                        st.totalDeductionThb > 0 ? "text-error" : "text-secondary"
                      }`}
                    >
                      ฿{st.totalDeductionThb.toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Daily Check-In History List */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[14.5px] font-bold text-on-surface flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[19px] text-primary">
              history
            </span>
            <span>ประวัติเช็คอินและรูปหน้าร้าน ({filteredMonthRecords.length})</span>
          </h2>
          {isLoading && (
            <span
              title="กำลังอัปเดตข้อมูล"
              aria-label="กำลังอัปเดตข้อมูล"
              className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant"
            >
              <span className="material-symbols-outlined text-[16px] animate-spin">
                sync
              </span>
            </span>
          )}
        </div>

        {filteredMonthRecords.length === 0 ? (
          <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-8 text-center flex flex-col items-center gap-2">
            <span className="material-symbols-outlined text-[36px] text-on-surface-variant/60">
              photo_camera
            </span>
            <p className="text-[14px] font-semibold text-on-surface">
              ยังไม่มีประวัติเช็คอินในเดือนนี้
            </p>
            <p className="text-[12px] text-on-surface-variant">
              ถ่ายรูปหน้าร้านและกดเช็คอินด้านบนเพื่อเริ่มบันทึกเวลาเข้างาน
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {filteredMonthRecords.map((rec) => {
              const isLate = rec.lateMinutes > 0;
              return (
                <div
                  key={rec.id}
                  className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3 shadow-2xs flex items-start gap-3"
                >
                  {/* Storefront Photo Thumbnail */}
                  <button
                    type="button"
                    disabled={!rec.photoUrl}
                    onClick={() => {
                      if (!rec.photoUrl) return;
                      setLightboxPhoto({
                        url: rec.photoUrl,
                        label: `${rec.staffName} · ${formatThaiDateLabel(rec.date)}`,
                        subtitle: `เช็คอิน ${rec.checkInAtLabel} น.${
                          isLate
                            ? ` · มาสาย ${rec.lateMinutes} นาที (หัก ฿${rec.deductionThb.toLocaleString()})`
                            : " · ตรงเวลา"
                        }`,
                      });
                    }}
                    className="relative w-20 h-20 rounded-xl overflow-hidden bg-surface-container border border-outline-variant/40 shrink-0 cursor-pointer"
                  >
                    <ResilientImage
                      src={rec.photoUrl}
                      alt={`รูปหน้าร้าน ${rec.staffName}`}
                      emptyLabel="ไม่มีรูป"
                      className="w-full h-full object-cover"
                    />
                    {rec.photoUrl && (
                      <span className="absolute bottom-1 right-1 w-5 h-5 rounded-md bg-black/60 text-white flex items-center justify-center">
                        <span className="material-symbols-outlined text-[13px]">
                          zoom_in
                        </span>
                      </span>
                    )}
                  </button>

                  {/* Details */}
                  <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[14px] font-bold text-on-surface truncate">
                          {rec.staffName}
                        </p>
                        <p className="text-[11.5px] text-on-surface-variant tabular-nums">
                          {formatThaiDateLabel(rec.date)} · เข้างาน {rec.checkInAtLabel} น.
                          {rec.checkOutAtLabel
                            ? ` — เลิกงาน ${rec.checkOutAtLabel} น.`
                            : ""}
                        </p>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold shrink-0 tabular-nums ${
                          isLate
                            ? "bg-error-container text-error"
                            : "bg-secondary-container text-on-secondary-container"
                        }`}
                      >
                        {isLate
                          ? `สาย ${rec.lateMinutes} นาที · -฿${rec.deductionThb.toLocaleString()}`
                          : "ตรงเวลา"}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap text-[11px] text-on-surface-variant tabular-nums">
                      <span>เวลาเริ่มกะ {rec.workStartTime} น.</span>
                      <span>·</span>
                      <span>
                        อัตรา {rec.ratePerMinuteThb} บ./นาที
                      </span>
                      {typeof rec.durationMinutes === "number" &&
                        rec.durationMinutes > 0 && (
                          <>
                            <span>·</span>
                            <span>
                              ทำงาน {Math.floor(rec.durationMinutes / 60)} ชม.{" "}
                              {rec.durationMinutes % 60} นาที
                            </span>
                          </>
                        )}
                    </div>

                    {rec.note && (
                      <p className="text-[11.5px] text-on-surface-variant italic">
                        “{rec.note}”
                      </p>
                    )}

                    {(() => {
                      const reportItems = formatDailyReportItems(rec.dailyReport);
                      if (reportItems.length === 0) return null;
                      return (
                        <div className="mt-1.5 pt-2 border-t border-outline-variant/20">
                          <p className="text-[11px] font-bold text-on-surface flex items-center gap-1 mb-1">
                            <span className="material-symbols-outlined text-[14px] text-primary">
                              checklist
                            </span>
                            <span>
                              รายงานประจำวันก่อนออกงาน ({reportItems.length} หัวข้อ)
                            </span>
                          </p>
                          <ul className="space-y-0.5">
                            {reportItems.map((item) => (
                              <li
                                key={item.key}
                                className="text-[11.5px] text-on-surface flex items-start gap-1.5"
                              >
                                <span className="material-symbols-outlined text-[13px] text-[#16a34a] shrink-0 mt-0.5">
                                  check_circle
                                </span>
                                <span>
                                  <span className="font-semibold">
                                    {item.label}
                                  </span>
                                  {item.detail ? (
                                    <span className="text-on-surface-variant">
                                      : {item.detail}
                                    </span>
                                  ) : null}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })()}

                    {/* Row Actions */}
                    <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                      {!rec.checkOutAtLabel && rec.date === todayIso ? (
                        <button
                          type="button"
                          disabled={checkingOutId === rec.id}
                          onClick={async () => {
                            setCheckingOutId(rec.id);
                            try {
                              await onCheckOut(rec.id);
                            } finally {
                              setCheckingOutId(null);
                            }
                          }}
                          className="h-7 px-2.5 rounded-lg bg-secondary-container text-on-secondary-container text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[14px]">
                            logout
                          </span>
                          <span>เช็คเอาท์เลิกงาน</span>
                        </button>
                      ) : (
                        <span />
                      )}

                      {isOwner &&
                        (confirmDeleteId === rec.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await onDeleteRecord(rec.id);
                                setConfirmDeleteId(null);
                              }}
                              className="h-7 px-2.5 rounded-lg bg-error text-on-error text-[11px] font-semibold cursor-pointer"
                            >
                              ยืนยันลบ
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-7 px-2 rounded-lg bg-surface-container text-on-surface-variant text-[11px] font-medium cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            {onUpdateRecord && (
                              <button
                                type="button"
                                onClick={() => openEditAttendance(rec)}
                                className="h-7 px-2 rounded-lg text-[11px] font-medium text-primary hover:bg-primary-fixed/60 flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  edit
                                </span>
                                <span>แก้ไข</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(rec.id)}
                              className="h-7 px-2 rounded-lg text-[11px] font-medium text-on-surface-variant hover:text-error hover:bg-error-container/50 flex items-center gap-1 cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                delete
                              </span>
                              <span>ลบ</span>
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {lightboxPhoto && (
        <ImageLightboxModal
          images={[
            {
              url: lightboxPhoto.url,
              label: lightboxPhoto.label,
              subtitle: lightboxPhoto.subtitle,
            },
          ]}
          initialIndex={0}
          onClose={() => setLightboxPhoto(null)}
        />
      )}

      {editingRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditingRecord(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md overflow-hidden border border-outline-variant/50"
          >
            <div className="px-5 pt-4 pb-3 border-b border-surface-container flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[15px] font-bold text-on-surface truncate">
                  แก้ไขประวัติเช็คอิน
                </h3>
                <p className="text-[11.5px] text-on-surface-variant">
                  โหมดเจ้าของร้าน · แก้ไขเวลาเข้า-ออกและยอดหักสาย
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="h-9 px-2.5 rounded-xl bg-surface-container text-on-surface-variant text-[12px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
                <span>ปิด</span>
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveEditAttendance(e)}
              className="p-5 pb-safe-4 flex flex-col gap-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ชื่อพนักงาน *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={editStaffName}
                    onChange={(e) => setEditStaffName(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    วันที่ *
                  </label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    เวลาเข้างาน
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={editCheckInLabel}
                    onChange={(e) => setEditCheckInLabel(e.target.value)}
                    placeholder="เช่น 08:15"
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    เวลาเลิกงาน
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={editCheckOutLabel}
                    onChange={(e) => setEditCheckOutLabel(e.target.value)}
                    placeholder="เว้นว่างหากยังไม่เลิก"
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    มาสาย (นาที)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    value={editLateMinutes}
                    onChange={(e) => setEditLateMinutes(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ยอดหักสาย (฿)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={editDeductionThb}
                    onChange={(e) => setEditDeductionThb(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                  หมายเหตุ
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="บันทึกเพิ่มเติม..."
                  className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-surface-container">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="h-10 px-4 rounded-xl bg-surface-container text-on-surface-variant text-[13px] font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isSavingEditRecord}
                  className="h-10 px-5 rounded-xl bg-primary text-on-primary text-[13px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  <span>บันทึกการแก้ไข</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <LiveCameraModal
        open={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={(file) => void handleCapturedPhoto(file)}
      />
    </div>
  );
});
