import { memo, useMemo, useState } from "react";
import type { AttendanceRecord, Order } from "../types";
import { formatDailyReportItems } from "../utils/dailyWorkReportUtils";

type WorkloadRange = "today" | "7d" | "month" | "all";

interface StaffWorkloadChartProps {
  orders: Order[];
  attendanceRecords?: AttendanceRecord[];
}

interface StaffOrderActivity {
  orderId: string;
  customerName: string;
  createdAt: string;
  createdAtMillis: number;
  roles: string[];
}

interface StaffWorkloadRow {
  key: string;
  name: string;
  createdCount: number;
  packedCount: number;
  shippedCount: number;
  totalActions: number;
  recentOrders: StaffOrderActivity[];
  dailyReports: AttendanceRecord[];
}

const RANGE_OPTIONS: ReadonlyArray<{ id: WorkloadRange; label: string }> = [
  { id: "today", label: "วันนี้" },
  { id: "7d", label: "7 วัน" },
  { id: "month", label: "เดือนนี้" },
  { id: "all", label: "ทั้งหมด" },
];

function toLocalDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeStaffKey(name?: string | null): string {
  return (name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function cleanStaffDisplayName(name?: string | null): string {
  return (name || "").trim().replace(/\s+/g, " ");
}

function isInRangeMillis(
  millis: number,
  range: WorkloadRange,
  now: Date
): boolean {
  if (range === "all") return true;
  const target = new Date(millis);
  if (range === "today") {
    return toLocalDateKey(target) === toLocalDateKey(now);
  }
  if (range === "7d") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
    return target.getTime() >= start.getTime();
  }
  // month
  return (
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth()
  );
}

function isInRangeIsoDate(
  isoDate: string,
  range: WorkloadRange,
  now: Date
): boolean {
  if (range === "all") return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const todayKey = toLocalDateKey(now);
  if (range === "today") return isoDate === todayKey;
  if (range === "month") return isoDate.slice(0, 7) === todayKey.slice(0, 7);
  // 7d
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 6);
  const startKey = toLocalDateKey(start);
  return isoDate >= startKey && isoDate <= todayKey;
}

function formatThaiShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("th-TH", { day: "numeric", month: "short" });
}

export const StaffWorkloadChart = memo(function StaffWorkloadChart({
  orders,
  attendanceRecords = [],
}: StaffWorkloadChartProps) {
  const [range, setRange] = useState<WorkloadRange>("month");
  const [expandedStaffKey, setExpandedStaffKey] = useState<string | null>(null);

  const {
    rows,
    totalCreated,
    totalPacked,
    totalShipped,
    totalDailyReports,
    maxMetricValue,
  } = useMemo(() => {
    const now = new Date();
    const fallbackNowMs = now.getTime();
    const map = new Map<string, StaffWorkloadRow>();

    const getOrCreate = (rawName: string): StaffWorkloadRow | null => {
      const display = cleanStaffDisplayName(rawName);
      const key = normalizeStaffKey(display);
      if (!key) return null;
      const existing = map.get(key);
      if (existing) return existing;
      const created: StaffWorkloadRow = {
        key,
        name: display,
        createdCount: 0,
        packedCount: 0,
        shippedCount: 0,
        totalActions: 0,
        recentOrders: [],
        dailyReports: [],
      };
      map.set(key, created);
      return created;
    };

    const addRoleOnOrder = (
      row: StaffWorkloadRow,
      order: Order,
      roleLabel: string,
      orderMillis: number
    ) => {
      const existing = row.recentOrders.find((o) => o.orderId === order.id);
      if (existing) {
        if (!existing.roles.includes(roleLabel)) {
          existing.roles.push(roleLabel);
        }
      } else {
        row.recentOrders.push({
          orderId: order.id,
          customerName: order.customerName || "ลูกค้าทั่วไป",
          createdAt: order.createdAt || "",
          createdAtMillis: orderMillis,
          roles: [roleLabel],
        });
      }
    };

    let sumCreated = 0;
    let sumPacked = 0;
    let sumShipped = 0;

    orders.forEach((order) => {
      const orderMillis =
        typeof order.createdAtMillis === "number" &&
        Number.isFinite(order.createdAtMillis)
          ? order.createdAtMillis
          : fallbackNowMs;
      if (!isInRangeMillis(orderMillis, range, now)) return;

      // 1. สร้างออเดอร์
      const creatorName = cleanStaffDisplayName(order.createdBy);
      if (creatorName) {
        const row = getOrCreate(creatorName);
        if (row) {
          row.createdCount += 1;
          sumCreated += 1;
          addRoleOnOrder(row, order, "สร้างออเดอร์", orderMillis);
        }
      }

      // 2. แพ็คสินค้า (deduplicate packedBy & readyBy if same person on the same order)
      const packerSet = new Set<string>();
      const packedNames = [order.packedBy, order.readyBy];
      packedNames.forEach((raw) => {
        const clean = cleanStaffDisplayName(raw);
        const key = normalizeStaffKey(clean);
        if (!key || packerSet.has(key)) return;
        packerSet.add(key);
        const row = getOrCreate(clean);
        if (row) {
          row.packedCount += 1;
          sumPacked += 1;
          addRoleOnOrder(row, order, "แพ็คสินค้า", orderMillis);
        }
      });

      // 3. จัดส่งสินค้า (deduplicate deliveryConfirmedBy & shippedBy if same person on the same order)
      const shipperSet = new Set<string>();
      const shippedNames = [order.deliveryConfirmedBy, order.shippedBy];
      shippedNames.forEach((raw) => {
        const clean = cleanStaffDisplayName(raw);
        const key = normalizeStaffKey(clean);
        if (!key || shipperSet.has(key)) return;
        shipperSet.add(key);
        const row = getOrCreate(clean);
        if (row) {
          row.shippedCount += 1;
          sumShipped += 1;
          addRoleOnOrder(row, order, "จัดส่งสินค้า", orderMillis);
        }
      });
    });

    // Attach daily work reports submitted before check-out
    let sumReports = 0;
    attendanceRecords.forEach((rec) => {
      if (!rec.dailyReport) return;
      const reportItems = formatDailyReportItems(rec.dailyReport);
      if (reportItems.length === 0) return;
      if (!isInRangeIsoDate(rec.date, range, now)) return;
      const row = getOrCreate(rec.staffName);
      if (row) {
        row.dailyReports.push(rec);
        sumReports += 1;
      }
    });

    const list = Array.from(map.values()).map((row) => {
      row.totalActions = row.createdCount + row.packedCount + row.shippedCount;
      row.recentOrders.sort((a, b) => b.createdAtMillis - a.createdAtMillis);
      row.dailyReports.sort((a, b) => b.checkInMillis - a.checkInMillis);
      return row;
    });

    list.sort((a, b) => {
      if (b.totalActions !== a.totalActions) {
        return b.totalActions - a.totalActions;
      }
      if (b.dailyReports.length !== a.dailyReports.length) {
        return b.dailyReports.length - a.dailyReports.length;
      }
      return a.name.localeCompare(b.name, "th");
    });

    const maxMetric = list.reduce(
      (max, r) =>
        Math.max(max, r.createdCount, r.packedCount, r.shippedCount),
      1
    );

    return {
      rows: list,
      totalCreated: sumCreated,
      totalPacked: sumPacked,
      totalShipped: sumShipped,
      totalDailyReports: sumReports,
      maxMetricValue: maxMetric,
    };
  }, [orders, attendanceRecords, range]);

  return (
    <section
      aria-label="สรุปการทำงานของพนักงาน"
      className="bg-surface-container-lowest rounded-xl border border-outline-variant/20 overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-outline-variant/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-primary">
              bar_chart
            </span>
            <h2 className="text-base font-extrabold text-on-surface tracking-tight">
              สรุปการทำงานของพนักงาน
            </h2>
          </div>
          <p className="text-xs text-on-surface-variant mt-0.5">
            กราฟบันทึกจำนวนการสร้างออเดอร์ แพ็คสินค้า จัดส่งสินค้า และรายงานประจำวันรายบุคคล
          </p>
        </div>

        {/* Segmented Range Filter */}
        <div
          className="inline-flex items-center p-1 rounded-lg bg-surface-container-low border border-outline-variant/20 self-start sm:self-auto"
          role="tablist"
          aria-label="เลือกช่วงเวลาสรุปการทำงานพนักงาน"
        >
          {RANGE_OPTIONS.map((opt) => {
            const active = range === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                  active
                    ? "bg-surface-container-lowest text-on-surface border border-outline-variant/20"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4-Column Hairline KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-outline-variant/15 border-b border-outline-variant/15">
        <div className="px-4 py-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-on-surface-variant">
            <span className="w-2 h-2 rounded-sm bg-[#4f46e5] shrink-0" />
            <span>สร้างออเดอร์รวม</span>
          </div>
          <p className="text-xl font-extrabold text-on-surface tabular-nums mt-1">
            {totalCreated.toLocaleString("th-TH")}
            <span className="text-xs font-semibold text-on-surface-variant ml-1">
              ออเดอร์
            </span>
          </p>
        </div>

        <div className="px-4 py-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-on-surface-variant">
            <span className="w-2 h-2 rounded-sm bg-[#d97706] shrink-0" />
            <span>แพ็คสินค้ารวม</span>
          </div>
          <p className="text-xl font-extrabold text-on-surface tabular-nums mt-1">
            {totalPacked.toLocaleString("th-TH")}
            <span className="text-xs font-semibold text-on-surface-variant ml-1">
              ออเดอร์
            </span>
          </p>
        </div>

        <div className="px-4 py-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-on-surface-variant">
            <span className="w-2 h-2 rounded-sm bg-[#16a34a] shrink-0" />
            <span>จัดส่งสินค้ารวม</span>
          </div>
          <p className="text-xl font-extrabold text-on-surface tabular-nums mt-1">
            {totalShipped.toLocaleString("th-TH")}
            <span className="text-xs font-semibold text-on-surface-variant ml-1">
              ออเดอร์
            </span>
          </p>
        </div>

        <div className="px-4 py-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-on-surface-variant">
            <span className="material-symbols-outlined text-[14px] text-primary">
              checklist
            </span>
            <span>รายงานก่อนออกงาน</span>
          </div>
          <p className="text-xl font-extrabold text-on-surface tabular-nums mt-1">
            {totalDailyReports.toLocaleString("th-TH")}
            <span className="text-xs font-semibold text-on-surface-variant ml-1">
              ฉบับ · {rows.length} คน
            </span>
          </p>
        </div>
      </div>

      {/* Legend Bar */}
      <div className="px-4 sm:px-5 py-2.5 bg-surface-container-low/40 border-b border-outline-variant/15 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-on-surface-variant">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#4f46e5]" />
            สร้างออเดอร์
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#d97706]" />
            แพ็คสินค้า
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#16a34a]" />
            จัดส่งสินค้า
          </span>
        </div>
        <span>แตะชื่อพนักงานเพื่อดูรายการและรายงานประจำวัน</span>
      </div>

      {/* Staff Bar Chart Rows */}
      {rows.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <span className="material-symbols-outlined text-[32px] text-outline-variant">
            bar_chart
          </span>
          <p className="text-sm font-bold text-on-surface mt-2">
            ยังไม่มีบันทึกการทำงานในช่วงเวลานี้
          </p>
          <p className="text-xs text-on-surface-variant mt-1">
            เมื่อพนักงานสร้างออเดอร์ แพ็คสินค้า จัดส่งสินค้า หรือส่งรายงานก่อนออกงาน ข้อมูลกราฟจะปรากฏที่นี่อัตโนมัติ
          </p>
        </div>
      ) : (
        <div className="divide-y divide-outline-variant/15">
          {rows.map((staff, idx) => {
            const isExpanded = expandedStaffKey === staff.key;
            const createdPct =
              staff.createdCount > 0
                ? Math.max(4, Math.round((staff.createdCount / maxMetricValue) * 100))
                : 0;
            const packedPct =
              staff.packedCount > 0
                ? Math.max(4, Math.round((staff.packedCount / maxMetricValue) * 100))
                : 0;
            const shippedPct =
              staff.shippedCount > 0
                ? Math.max(4, Math.round((staff.shippedCount / maxMetricValue) * 100))
                : 0;

            return (
              <div key={staff.key}>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedStaffKey((prev) =>
                      prev === staff.key ? null : staff.key
                    )
                  }
                  className="w-full px-4 sm:px-5 py-3.5 text-left hover:bg-surface-container-low/50 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3 mb-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-md bg-surface-container-high text-on-surface-variant text-xs font-extrabold tabular-nums flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-on-surface truncate">
                          {staff.name}
                        </p>
                        <p className="text-[11px] text-on-surface-variant tabular-nums">
                          ทำรายการรวม {staff.totalActions.toLocaleString("th-TH")} ครั้ง
                          {staff.dailyReports.length > 0 && (
                            <>
                              {" "}
                              · ส่งรายงาน {staff.dailyReports.length} วัน
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-bold text-on-surface-variant tabular-nums hidden sm:inline">
                        สร้าง {staff.createdCount} · แพ็ค {staff.packedCount} · ส่ง{" "}
                        {staff.shippedCount}
                      </span>
                      <span className="material-symbols-outlined text-[18px] text-on-surface-variant">
                        {isExpanded ? "expand_less" : "expand_more"}
                      </span>
                    </div>
                  </div>

                  {/* 3-Lane Proportional Horizontal Bars */}
                  <div className="space-y-1.5 pl-8">
                    {/* Created */}
                    <div className="flex items-center gap-2.5">
                      <span className="w-16 text-[11px] font-semibold text-on-surface-variant shrink-0">
                        สร้างออเดอร์
                      </span>
                      <div className="flex-1 h-2.5 rounded-sm bg-surface-container-high/70 overflow-hidden">
                        {createdPct > 0 && (
                          <div
                            className="h-full rounded-sm bg-[#4f46e5] transition-all duration-300"
                            style={{ width: `${createdPct}%` }}
                          />
                        )}
                      </div>
                      <span className="w-8 text-right text-xs font-bold tabular-nums text-on-surface shrink-0">
                        {staff.createdCount}
                      </span>
                    </div>

                    {/* Packed */}
                    <div className="flex items-center gap-2.5">
                      <span className="w-16 text-[11px] font-semibold text-on-surface-variant shrink-0">
                        แพ็คสินค้า
                      </span>
                      <div className="flex-1 h-2.5 rounded-sm bg-surface-container-high/70 overflow-hidden">
                        {packedPct > 0 && (
                          <div
                            className="h-full rounded-sm bg-[#d97706] transition-all duration-300"
                            style={{ width: `${packedPct}%` }}
                          />
                        )}
                      </div>
                      <span className="w-8 text-right text-xs font-bold tabular-nums text-on-surface shrink-0">
                        {staff.packedCount}
                      </span>
                    </div>

                    {/* Shipped */}
                    <div className="flex items-center gap-2.5">
                      <span className="w-16 text-[11px] font-semibold text-on-surface-variant shrink-0">
                        จัดส่งสินค้า
                      </span>
                      <div className="flex-1 h-2.5 rounded-sm bg-surface-container-high/70 overflow-hidden">
                        {shippedPct > 0 && (
                          <div
                            className="h-full rounded-sm bg-[#16a34a] transition-all duration-300"
                            style={{ width: `${shippedPct}%` }}
                          />
                        )}
                      </div>
                      <span className="w-8 text-right text-xs font-bold tabular-nums text-on-surface shrink-0">
                        {staff.shippedCount}
                      </span>
                    </div>
                  </div>
                </button>

                {/* Expanded Inline Detail Panel */}
                {isExpanded && (
                  <div className="px-4 sm:px-5 pb-4 pt-2 bg-surface-container-low/35 border-t border-outline-variant/15 grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Recent Order Actions */}
                    <div>
                      <p className="text-xs font-extrabold text-on-surface mb-2">
                        รายการออเดอร์ล่าสุด ({staff.recentOrders.length})
                      </p>
                      {staff.recentOrders.length === 0 ? (
                        <p className="text-xs text-on-surface-variant">
                          ไม่มีรายการออเดอร์ในช่วงเวลานี้
                        </p>
                      ) : (
                        <div className="divide-y divide-outline-variant/15 border border-outline-variant/15 rounded-lg bg-surface-container-lowest">
                          {staff.recentOrders.slice(0, 8).map((act) => (
                            <div
                              key={act.orderId}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-bold text-on-surface tabular-nums">
                                  #{act.orderId}
                                </span>
                                <span className="text-on-surface-variant">
                                  {" "}
                                  · {act.customerName}
                                </span>
                              </div>
                              <span className="text-[11px] font-semibold text-primary shrink-0">
                                {act.roles.join(" · ")}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Recent Pre-Checkout Daily Work Reports */}
                    <div>
                      <p className="text-xs font-extrabold text-on-surface mb-2">
                        รายงานประจำวันก่อนออกงาน ({staff.dailyReports.length})
                      </p>
                      {staff.dailyReports.length === 0 ? (
                        <p className="text-xs text-on-surface-variant">
                          ยังไม่มีรายงานประจำวันในช่วงเวลานี้
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {staff.dailyReports.slice(0, 5).map((rec) => {
                            const items = formatDailyReportItems(rec.dailyReport);
                            return (
                              <div
                                key={rec.id}
                                className="px-3 py-2.5 border border-outline-variant/15 rounded-lg bg-surface-container-lowest"
                              >
                                <div className="flex items-center justify-between text-[11px] text-on-surface-variant mb-1.5 tabular-nums">
                                  <span className="font-bold text-on-surface">
                                    {formatThaiShortDate(rec.date)}
                                  </span>
                                  <span>
                                    เข้า {rec.checkInAtLabel} น.
                                    {rec.checkOutAtLabel
                                      ? ` · ออก ${rec.checkOutAtLabel} น.`
                                      : ""}
                                  </span>
                                </div>
                                <ul className="space-y-1">
                                  {items.map((item) => (
                                    <li
                                      key={item.key}
                                      className="text-xs text-on-surface flex items-start gap-1.5"
                                    >
                                      <span className="material-symbols-outlined text-[14px] text-[#16a34a] shrink-0 mt-0.5">
                                        check_circle
                                      </span>
                                      <span>
                                        <span className="font-bold">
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
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
});
