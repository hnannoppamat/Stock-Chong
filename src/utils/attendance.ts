import {
  AttendanceConfig,
  AttendanceRecord,
  AttendanceStaffProfile,
} from "../types";

export const DEFAULT_ATTENDANCE_CONFIG: AttendanceConfig = {
  workStartTime: "08:15",
  graceMinutes: 0,
  baseLateRateThb: 1,
  escalationMode: "double",
  staffProfiles: [],
};

export function getTodayIsoDate(now = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function getMonthKey(dateIso: string): string {
  if (/^\d{4}-\d{2}/.test(dateIso)) {
    return dateIso.slice(0, 7);
  }
  return getTodayIsoDate().slice(0, 7);
}

export function normalizeWorkStartTime(raw?: string): string {
  if (typeof raw === "string" && /^([01]\d|2[0-3]):([0-5]\d)$/.test(raw.trim())) {
    return raw.trim();
  }
  return "08:15";
}

export function formatThaiTimeLabel(millis: number): string {
  try {
    return new Date(millis).toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "--:--";
  }
}

export function formatThaiDateLabel(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  try {
    return d.toLocaleDateString("th-TH", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "2-digit",
    });
  } catch {
    return dateIso;
  }
}

export function formatThaiMonthLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  try {
    return d.toLocaleDateString("th-TH", {
      month: "long",
      year: "numeric",
    });
  } catch {
    return monthKey;
  }
}

export function normalizeStaffKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function findStaffProfile(
  staffName: string,
  profiles: AttendanceStaffProfile[]
): AttendanceStaffProfile | undefined {
  const key = normalizeStaffKey(staffName);
  if (!key) return undefined;
  return profiles.find((p) => normalizeStaffKey(p.name) === key);
}

/**
 * Determine a staff member's first work month (YYYY-MM).
 * Priority:
 * 1) Explicit staff profile firstWorkMonth (editable by owner)
 * 2) Earliest check-in month recorded for that staff member
 * 3) The current check-in month (treated as Month 1)
 */
export function getStaffFirstWorkMonth(
  staffName: string,
  config: AttendanceConfig,
  records: AttendanceRecord[],
  fallbackMonth: string
): string {
  const profile = findStaffProfile(staffName, config.staffProfiles);
  if (profile && /^\d{4}-\d{2}$/.test(profile.firstWorkMonth)) {
    return profile.firstWorkMonth;
  }
  const key = normalizeStaffKey(staffName);
  if (key) {
    let earliest = "";
    for (const rec of records) {
      if (normalizeStaffKey(rec.staffName) !== key) continue;
      const m = getMonthKey(rec.date || rec.monthKey);
      if (/^\d{4}-\d{2}$/.test(m) && (!earliest || m < earliest)) {
        earliest = m;
      }
    }
    if (earliest) return earliest;
  }
  return fallbackMonth;
}

/**
 * 1-indexed work month number relative to firstWorkMonth.
 * Example: firstWorkMonth = 2026-12, targetMonth = 2026-12 => 1 (เดือนแรก)
 *          firstWorkMonth = 2026-12, targetMonth = 2027-01 => 2 (เดือนถัดไป)
 */
export function getWorkMonthNumber(
  firstWorkMonth: string,
  targetMonth: string
): number {
  const startMatch = /^(\d{4})-(\d{2})$/.exec(firstWorkMonth);
  const targetMatch = /^(\d{4})-(\d{2})$/.exec(targetMonth);
  if (!startMatch || !targetMatch) return 1;
  const startTotal = Number(startMatch[1]) * 12 + (Number(startMatch[2]) - 1);
  const targetTotal = Number(targetMatch[1]) * 12 + (Number(targetMatch[2]) - 1);
  const diff = Math.max(0, targetTotal - startTotal);
  return diff + 1;
}

export const LATE_ESCALATION_STEP_DAYS = 3;

/**
 * Counts how many times a staff member has already checked in late
 * in the given month (YYYY-MM), optionally excluding a specific dateIso.
 */
export function getPriorLateCountInMonth(
  staffName: string,
  targetMonth: string,
  records: AttendanceRecord[],
  excludeDateIso?: string
): number {
  const key = normalizeStaffKey(staffName);
  if (!key) return 0;
  let count = 0;
  for (const rec of records) {
    if (normalizeStaffKey(rec.staffName) !== key) continue;
    if (getMonthKey(rec.date || rec.monthKey) !== targetMonth) continue;
    if (excludeDateIso && rec.date === excludeDateIso) continue;
    if (rec.lateMinutes > 0) {
      count += 1;
    }
  }
  return count;
}

/**
 * Calculate late fine rate (THB per minute) by 1-indexed tier number:
 * - Tier 1 (สายครั้งที่ 1–3): baseLateRateThb (default 1 บาท/นาที)
 * - Tier 2 (สายครั้งที่ 4–6): 2× รอบก่อนหน้า = 2 บาท/นาที
 * - Tier 3 (สายครั้งที่ 7–9): 2× รอบก่อนหน้า = 4 บาท/นาที
 * - Tier 4 (สายครั้งที่ 10–12): 2× รอบก่อนหน้า = 8 บาท/นาที
 * - "linear" mode increases by +base per 3-day tier (1 -> 2 -> 3 -> 4 บาท/นาที)
 */
export function calculateLateRatePerMinute(
  tierNumber: number,
  config: AttendanceConfig
): number {
  const safeBase = Math.max(
    0,
    Math.min(1000, Number(config.baseLateRateThb) || 1)
  );
  const safeTier = Math.max(1, Math.floor(tierNumber));
  if (safeTier === 1) {
    return safeBase;
  }
  if (config.escalationMode === "linear") {
    return Math.min(10000, safeBase * safeTier);
  }
  // Default: "double" — สายครั้งที่ 1-3 คิด 1฿/นาที, ครั้งที่ 4-6 คิด 2฿/นาที, ครั้งที่ 7-9 คิด 4฿/นาที (ทบ ×2 ทุกๆ 3 วัน)
  const exponent = Math.min(13, safeTier - 1);
  return Math.min(10000, safeBase * Math.pow(2, exponent));
}

/**
 * Calculate late fine rate (THB per minute) for a 1-indexed late occurrence number in the month.
 * Occurrence 1-3 -> Tier 1 (1฿), 4-6 -> Tier 2 (2฿), 7-9 -> Tier 3 (4฿), 10-12 -> Tier 4 (8฿)...
 */
export function calculateLateRateForLateCount(
  lateOccurrenceNumber: number,
  config: AttendanceConfig
): number {
  const safeCount = Math.max(1, Math.floor(lateOccurrenceNumber));
  const tierNumber = Math.floor((safeCount - 1) / LATE_ESCALATION_STEP_DAYS) + 1;
  return calculateLateRatePerMinute(tierNumber, config);
}

export interface LateCalculationResult {
  workStartTime: string;
  firstWorkMonth: string;
  monthNumber: number;
  priorLateCount: number;
  lateOccurrenceNumber: number;
  lateTierNumber: number;
  lateMinutes: number;
  ratePerMinuteThb: number;
  deductionThb: number;
  isLate: boolean;
}

export function calculateCheckInLateInfo(params: {
  staffName: string;
  checkInMillis: number;
  dateIso: string;
  config: AttendanceConfig;
  records: AttendanceRecord[];
}): LateCalculationResult {
  const { staffName, checkInMillis, dateIso, config, records } = params;
  const workStartTime = normalizeWorkStartTime(config.workStartTime);
  const [startHour, startMinute] = workStartTime.split(":").map(Number);

  const checkInDate = new Date(checkInMillis);
  const shiftStartDate = new Date(
    checkInDate.getFullYear(),
    checkInDate.getMonth(),
    checkInDate.getDate(),
    startHour,
    startMinute,
    0,
    0
  );

  const rawDiffMinutes = Math.floor(
    (checkInMillis - shiftStartDate.getTime()) / 60000
  );
  const grace = Math.max(0, Math.min(120, Math.floor(config.graceMinutes || 0)));
  const lateMinutes = Math.max(0, rawDiffMinutes - grace);

  const targetMonth = getMonthKey(dateIso);
  const firstWorkMonth = getStaffFirstWorkMonth(
    staffName,
    config,
    records,
    targetMonth
  );
  const monthNumber = getWorkMonthNumber(firstWorkMonth, targetMonth);
  const priorLateCount = getPriorLateCountInMonth(
    staffName,
    targetMonth,
    records,
    dateIso
  );
  const lateOccurrenceNumber = priorLateCount + 1;
  const lateTierNumber =
    Math.floor((lateOccurrenceNumber - 1) / LATE_ESCALATION_STEP_DAYS) + 1;
  const ratePerMinuteThb = calculateLateRateForLateCount(
    lateOccurrenceNumber,
    config
  );
  const deductionThb = lateMinutes * ratePerMinuteThb;

  return {
    workStartTime,
    firstWorkMonth,
    monthNumber,
    priorLateCount,
    lateOccurrenceNumber,
    lateTierNumber,
    lateMinutes,
    ratePerMinuteThb,
    deductionThb,
    isLate: lateMinutes > 0,
  };
}

export interface StaffMonthlySummary {
  staffName: string;
  firstWorkMonth: string;
  monthNumber: number;
  currentRateThb: number;
  nextLateRateThb: number;
  daysWorked: number;
  onTimeDays: number;
  lateDays: number;
  totalLateMinutes: number;
  totalDeductionThb: number;
}

export interface MonthlyAttendanceSummary {
  monthKey: string;
  totalCheckIns: number;
  onTimeCount: number;
  lateCount: number;
  totalLateMinutes: number;
  totalDeductionThb: number;
  staffBreakdown: StaffMonthlySummary[];
}

export function summarizeMonthlyAttendance(
  records: AttendanceRecord[],
  monthKey: string,
  config: AttendanceConfig
): MonthlyAttendanceSummary {
  const monthRecords = records.filter(
    (r) => getMonthKey(r.date || r.monthKey) === monthKey
  );

  const byStaff = new Map<string, StaffMonthlySummary>();
  let onTimeCount = 0;
  let lateCount = 0;
  let totalLateMinutes = 0;
  let totalDeductionThb = 0;

  for (const rec of monthRecords) {
    const isLate = rec.lateMinutes > 0;
    if (isLate) {
      lateCount += 1;
      totalLateMinutes += rec.lateMinutes;
      totalDeductionThb += rec.deductionThb;
    } else {
      onTimeCount += 1;
    }

    const key = normalizeStaffKey(rec.staffName) || rec.staffId;
    const existing = byStaff.get(key);
    if (!existing) {
      const firstMonth = getStaffFirstWorkMonth(
        rec.staffName,
        config,
        records,
        monthKey
      );
      const monthNum = getWorkMonthNumber(firstMonth, monthKey);
      byStaff.set(key, {
        staffName: rec.staffName,
        firstWorkMonth: firstMonth,
        monthNumber: monthNum,
        currentRateThb: calculateLateRateForLateCount(1, config),
        nextLateRateThb: calculateLateRateForLateCount(isLate ? 2 : 1, config),
        daysWorked: 1,
        onTimeDays: isLate ? 0 : 1,
        lateDays: isLate ? 1 : 0,
        totalLateMinutes: rec.lateMinutes,
        totalDeductionThb: rec.deductionThb,
      });
    } else {
      existing.daysWorked += 1;
      if (isLate) {
        existing.lateDays += 1;
        existing.totalLateMinutes += rec.lateMinutes;
        existing.totalDeductionThb += rec.deductionThb;
      } else {
        existing.onTimeDays += 1;
      }
    }
  }

  for (const staff of byStaff.values()) {
    staff.currentRateThb = calculateLateRateForLateCount(
      Math.max(1, staff.lateDays),
      config
    );
    staff.nextLateRateThb = calculateLateRateForLateCount(
      staff.lateDays + 1,
      config
    );
  }

  const staffBreakdown = Array.from(byStaff.values()).sort(
    (a, b) =>
      b.totalDeductionThb - a.totalDeductionThb ||
      b.totalLateMinutes - a.totalLateMinutes ||
      a.staffName.localeCompare(b.staffName, "th")
  );

  return {
    monthKey,
    totalCheckIns: monthRecords.length,
    onTimeCount,
    lateCount,
    totalLateMinutes,
    totalDeductionThb,
    staffBreakdown,
  };
}
