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

/**
 * Calculate late fine rate (THB per minute) based on the store policy:
 * - Month 1 (เดือนแรกที่มางาน): baseLateRateThb (default 1 บาท/นาที)
 * - Month 2+ (เดือนถัดไป):
 *   - "double" (เพิ่มอีกเท่าตัว): 1 -> 2 -> 4 -> 8 บาท/นาที
 *   - "linear" (เพิ่มเดือนละ +base): 1 -> 2 -> 3 -> 4 บาท/นาที
 */
export function calculateLateRatePerMinute(
  monthNumber: number,
  config: AttendanceConfig
): number {
  const safeBase = Math.max(
    0,
    Math.min(1000, Number(config.baseLateRateThb) || 1)
  );
  const safeMonth = Math.max(1, Math.floor(monthNumber));
  if (safeMonth === 1) {
    return safeBase;
  }
  if (config.escalationMode === "linear") {
    return Math.min(10000, safeBase * safeMonth);
  }
  // Default: "double" — เดือนแรก 1฿/นาที, เดือนถัดไปเพิ่มอีกสองเท่าของเดือนก่อนหน้า (1 -> 2 -> 4 -> 8 -> 16 ...)
  const exponent = Math.min(13, safeMonth - 1);
  return Math.min(10000, safeBase * Math.pow(2, exponent));
}

export interface LateCalculationResult {
  workStartTime: string;
  firstWorkMonth: string;
  monthNumber: number;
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
  const ratePerMinuteThb = calculateLateRatePerMinute(monthNumber, config);
  const deductionThb = lateMinutes * ratePerMinuteThb;

  return {
    workStartTime,
    firstWorkMonth,
    monthNumber,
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
        currentRateThb: calculateLateRatePerMinute(monthNum, config),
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
