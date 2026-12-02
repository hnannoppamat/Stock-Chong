import { memo, useMemo, useState } from "react";
import { Order, RoleMode } from "../types";

interface DailySalesRevenueChartProps {
  orders: Order[];
  role: RoleMode;
  onQuickCreateOrder: () => void;
}

interface DailyRevenuePoint {
  dateKey: string;
  dayLabel: string;
  fullDateLabel: string;
  revenue: number;
  orderCount: number;
  isToday: boolean;
}

const THAI_WEEKDAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

function toLocalDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatCompactBaht(value: number): string {
  if (value <= 0) return "฿0";
  if (value >= 1_000_000) return `฿${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return `฿${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  return `฿${Math.round(value).toLocaleString()}`;
}

export const DailySalesRevenueChart = memo(function DailySalesRevenueChart({
  orders,
  onQuickCreateOrder,
}: DailySalesRevenueChartProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const { dailyData, total7d, dailyAverage, todayRevenue, totalOrders7d, peakDay, maxRevenue } =
    useMemo(() => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const points: DailyRevenuePoint[] = [];
      const pointByKey = new Map<string, DailyRevenuePoint>();

      for (let offset = 6; offset >= 0; offset -= 1) {
        const d = new Date(today);
        d.setDate(today.getDate() - offset);
        const key = toLocalDateKey(d);
        const weekday = THAI_WEEKDAYS[d.getDay()];
        const dayNum = d.getDate();
        const monthShort = d.toLocaleDateString("th-TH", { month: "short" });
        const isToday = offset === 0;

        const point: DailyRevenuePoint = {
          dateKey: key,
          dayLabel: isToday ? "วันนี้" : `${weekday} ${dayNum}`,
          fullDateLabel: isToday
            ? `วันนี้ (${weekday} ${dayNum} ${monthShort})`
            : `${weekday} ${dayNum} ${monthShort}`,
          revenue: 0,
          orderCount: 0,
          isToday,
        };

        points.push(point);
        pointByKey.set(key, point);
      }

      const todayKey = toLocalDateKey(today);

      orders.forEach((order) => {
        const orderDate = order.createdAtMillis
          ? new Date(order.createdAtMillis)
          : today;
        const key = toLocalDateKey(orderDate);
        const bucket =
          pointByKey.get(key) ??
          (order.createdAtMillis ? undefined : pointByKey.get(todayKey));
        if (!bucket) return;

        const amount = Number(order.totalThb);
        bucket.revenue += Number.isFinite(amount) && amount > 0 ? amount : 0;
        bucket.orderCount += 1;
      });

      const sumRevenue = points.reduce((acc, p) => acc + p.revenue, 0);
      const sumOrders = points.reduce((acc, p) => acc + p.orderCount, 0);
      const avg = Math.round(sumRevenue / 7);
      const todayPoint = points[points.length - 1];
      const top = points.reduce<DailyRevenuePoint | null>(
        (best, cur) => (!best || cur.revenue > best.revenue ? cur : best),
        null
      );

      return {
        dailyData: points,
        total7d: sumRevenue,
        dailyAverage: avg,
        todayRevenue: todayPoint?.revenue ?? 0,
        totalOrders7d: sumOrders,
        peakDay: top && top.revenue > 0 ? top : null,
        maxRevenue: top && top.revenue > 0 ? top.revenue : 1,
      };
    }, [orders]);

  const activePoint = useMemo(() => {
    if (selectedKey) {
      const found = dailyData.find((p) => p.dateKey === selectedKey);
      if (found) return found;
    }
    return dailyData[dailyData.length - 1] ?? null;
  }, [dailyData, selectedKey]);

  return (
    <section
      aria-label="กราฟยอดขายรายวันย้อนหลัง 7 วัน"
      className="bg-surface-container-lowest border border-outline-variant/45 rounded-xl p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-primary shrink-0">
              bar_chart
            </span>
            <h2 className="text-[16px] font-bold text-on-surface tracking-tight">
              ยอดขายรายวันย้อนหลัง 7 วัน
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[12px] text-on-surface-variant tabular-nums">
            <span>
              รวม 7 วัน{" "}
              <strong className="font-bold text-primary">
                ฿{total7d.toLocaleString()}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>เฉลี่ยวันละ ฿{dailyAverage.toLocaleString()}</span>
            <span aria-hidden="true">·</span>
            <span>{totalOrders7d.toLocaleString()} ออเดอร์</span>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-left sm:text-right tabular-nums">
            <p className="text-[11px] text-on-surface-variant">ยอดขายวันนี้</p>
            <p className="text-[18px] font-bold text-primary leading-tight">
              ฿{todayRevenue.toLocaleString()}
            </p>
          </div>
        </div>
      </div>

      {/* Lightweight HTML/CSS Bar Chart Body (Zero Recharts / Fast on iPad Safari) */}
      {totalOrders7d === 0 ? (
        <div className="rounded-xl bg-surface-container-low/75 px-4 py-9 text-center flex flex-col items-center gap-2.5">
          <div className="w-11 h-11 rounded-2xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center">
            <span className="material-symbols-outlined text-[24px]">
              bar_chart
            </span>
          </div>
          <div>
            <p className="text-[14px] font-semibold text-on-surface">
              ยังไม่มียอดขายในช่วง 7 วันที่ผ่านมา
            </p>
            <p className="text-[12px] text-on-surface-variant mt-0.5">
              เมื่อสร้างออเดอร์ใหม่ กราฟยอดขายรายวันจะอัปเดตทันทีอัตโนมัติ
            </p>
          </div>
          <button
            type="button"
            onClick={onQuickCreateOrder}
            className="mt-1 h-9 px-4 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[12.5px] font-semibold transition-colors cursor-pointer"
          >
            + สร้างออเดอร์แรก
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {/* Interactive Selected Day Summary Strip (Touch-friendly on iPad) */}
          {activePoint && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-container-low border border-outline-variant/35 px-3 py-2 text-[12px] tabular-nums">
              <span className="font-semibold text-on-surface">
                {activePoint.fullDateLabel}
              </span>
              <span className="text-on-surface-variant">
                ยอดขาย{" "}
                <strong className="text-primary font-bold">
                  ฿{activePoint.revenue.toLocaleString()}
                </strong>{" "}
                ({activePoint.orderCount} ออเดอร์)
              </span>
            </div>
          )}

          {/* Chart Plot Area */}
          <div className="relative pt-4 pb-1">
            {/* Subtle horizontal reference lines */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-4 bottom-8 flex flex-col justify-between"
            >
              <div className="border-t border-dashed border-outline-variant/45 w-full" />
              <div className="border-t border-dashed border-outline-variant/35 w-full" />
              <div className="border-t border-outline-variant/55 w-full" />
            </div>

            <div className="relative grid grid-cols-7 gap-1.5 sm:gap-3 items-end h-[185px] sm:h-[210px]">
              {dailyData.map((entry) => {
                const heightPct =
                  entry.revenue > 0
                    ? Math.max(8, Math.round((entry.revenue / maxRevenue) * 100))
                    : 0;
                const isPeak = Boolean(peakDay && entry.dateKey === peakDay.dateKey);
                const isSelected = activePoint?.dateKey === entry.dateKey;
                const barColorClass = entry.isToday
                  ? "bg-[#ffa06b]"
                  : isPeak
                    ? "bg-[#63d49b]"
                    : "bg-[#87ccff]";

                return (
                  <button
                    key={entry.dateKey}
                    type="button"
                    onClick={() => setSelectedKey(entry.dateKey)}
                    aria-label={`${entry.fullDateLabel}: ฿${entry.revenue.toLocaleString()} (${entry.orderCount} ออเดอร์)`}
                    className={`group flex flex-col items-center justify-end h-full rounded-lg px-0.5 pt-1 pb-0.5 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-primary-fixed/30"
                        : "hover:bg-surface-container-low/70"
                    }`}
                  >
                    <span className="text-[10px] sm:text-[11px] font-semibold text-on-surface-variant tabular-nums mb-1 truncate max-w-full">
                      {entry.revenue > 0 ? formatCompactBaht(entry.revenue) : "–"}
                    </span>
                    <div className="w-full flex-1 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[38px] rounded-t-lg transition-opacity ${barColorClass} ${
                          isSelected
                            ? "ring-2 ring-primary/50"
                            : "opacity-90 group-hover:opacity-100"
                        }`}
                        style={{
                          height: heightPct > 0 ? `${heightPct}%` : "4px",
                          opacity: entry.revenue > 0 ? undefined : 0.25,
                        }}
                      />
                    </div>
                    <span
                      className={`mt-1.5 text-[10.5px] sm:text-[11.5px] truncate max-w-full ${
                        entry.isToday || isSelected
                          ? "font-bold text-on-surface"
                          : "font-medium text-on-surface-variant"
                      }`}
                    >
                      {entry.dayLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Quiet Legend & Peak Footnote */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-surface-container text-[11.5px] text-on-surface-variant">
        <div className="flex items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#87ccff] inline-block" />
            <span>วันก่อนหน้า</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#ffa06b] inline-block" />
            <span>วันนี้</span>
          </span>
          {peakDay && !peakDay.isToday && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#63d49b] inline-block" />
              <span>ยอดสูงสุด</span>
            </span>
          )}
        </div>
        {peakDay && (
          <span className="tabular-nums">
            สูงสุด: {peakDay.fullDateLabel} (฿{peakDay.revenue.toLocaleString()})
          </span>
        )}
      </div>
    </section>
  );
});
