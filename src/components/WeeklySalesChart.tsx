import { memo, useMemo, useState } from "react";
import { Order } from "../types";

interface WeeklySalesChartProps {
  orders: Order[];
  onOpenCreateOrder: () => void;
}

type ChartMode = "revenue" | "trend";

interface DailyBucket {
  dateKey: string;
  dayLabel: string;
  fullDateLabel: string;
  walkInSales: number;
  deliverySales: number;
  totalSales: number;
  orderCount: number;
  walkInCount: number;
  deliveryCount: number;
}

const THAI_WEEKDAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatCompactBaht(value: number): string {
  if (value <= 0) return "฿0";
  if (value >= 1_000_000) return `฿${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return `฿${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  return `฿${Math.round(value).toLocaleString()}`;
}

function isWalkInOrder(order: Order): boolean {
  if (order.orderType === "walk_in") return true;
  if (order.orderType === "delivery") return false;
  if (order.shippingOption === "store_pickup") return true;
  if (order.channel && order.channel.includes("หน้าร้าน")) return true;
  return false;
}

export const WeeklySalesChart = memo(function WeeklySalesChart({
  orders,
  onOpenCreateOrder,
}: WeeklySalesChartProps) {
  const [chartMode, setChartMode] = useState<ChartMode>("revenue");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const { dailyData, summary, maxTotalSales, maxOrderCount } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const buckets: DailyBucket[] = [];
    const bucketByKey = new Map<string, DailyBucket>();

    for (let offset = 6; offset >= 0; offset -= 1) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const key = toDateKey(d);
      const weekday = THAI_WEEKDAYS[d.getDay()];
      const dayNum = d.getDate();
      const monthShort = d.toLocaleDateString("th-TH", { month: "short" });
      const bucket: DailyBucket = {
        dateKey: key,
        dayLabel: offset === 0 ? `วันนี้ (${weekday})` : `${weekday} ${dayNum}`,
        fullDateLabel:
          offset === 0
            ? `วันนี้ · ${dayNum} ${monthShort}`
            : `${weekday} ${dayNum} ${monthShort}`,
        walkInSales: 0,
        deliverySales: 0,
        totalSales: 0,
        orderCount: 0,
        walkInCount: 0,
        deliveryCount: 0,
      };
      buckets.push(bucket);
      bucketByKey.set(key, bucket);
    }

    const todayKey = toDateKey(today);
    let totalRevenue7d = 0;
    let totalOrders7d = 0;
    let totalWalkInSales = 0;
    let totalDeliverySales = 0;
    let totalWalkInCount = 0;
    let totalDeliveryCount = 0;

    orders.forEach((order) => {
      const orderDate = order.createdAtMillis
        ? new Date(order.createdAtMillis)
        : today;
      const key = toDateKey(orderDate);
      const target =
        bucketByKey.get(key) ??
        (order.createdAtMillis ? undefined : bucketByKey.get(todayKey));
      if (!target) return;

      const amount = Number(order.totalThb || 0);
      const walkIn = isWalkInOrder(order);

      target.totalSales += amount;
      target.orderCount += 1;
      if (walkIn) {
        target.walkInSales += amount;
        target.walkInCount += 1;
        totalWalkInSales += amount;
        totalWalkInCount += 1;
      } else {
        target.deliverySales += amount;
        target.deliveryCount += 1;
        totalDeliverySales += amount;
        totalDeliveryCount += 1;
      }

      totalRevenue7d += amount;
      totalOrders7d += 1;
    });

    const peakDay = buckets.reduce<DailyBucket | null>(
      (best, cur) => (!best || cur.totalSales > best.totalSales ? cur : best),
      null
    );

    const highestOrders = buckets.reduce(
      (max, cur) => (cur.orderCount > max ? cur.orderCount : max),
      0
    );

    const avgOrderValue =
      totalOrders7d > 0 ? Math.round(totalRevenue7d / totalOrders7d) : 0;

    return {
      dailyData: buckets,
      maxTotalSales: peakDay && peakDay.totalSales > 0 ? peakDay.totalSales : 1,
      maxOrderCount: highestOrders > 0 ? highestOrders : 1,
      summary: {
        totalRevenue7d,
        totalOrders7d,
        avgOrderValue,
        totalWalkInSales,
        totalDeliverySales,
        totalWalkInCount,
        totalDeliveryCount,
        peakDay,
      },
    };
  }, [orders]);

  const activeBucket = useMemo(() => {
    if (selectedKey) {
      const found = dailyData.find((d) => d.dateKey === selectedKey);
      if (found) return found;
    }
    return dailyData[dailyData.length - 1] ?? null;
  }, [dailyData, selectedKey]);

  return (
    <div className="flex flex-col gap-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/40 flex flex-col gap-1">
          <span className="text-[12px] text-on-surface-variant font-medium">
            ยอดขายรวม 7 วันล่าสุด
          </span>
          <span className="text-[22px] sm:text-[24px] font-bold text-primary tabular-nums">
            ฿{summary.totalRevenue7d.toLocaleString()}
          </span>
          <span className="text-[11px] text-on-surface-variant tabular-nums">
            {summary.totalOrders7d} ออเดอร์ในสัปดาห์นี้
          </span>
        </div>

        <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/40 flex flex-col gap-1">
          <span className="text-[12px] text-on-surface-variant font-medium">
            ค่าเฉลี่ยต่อออเดอร์
          </span>
          <span className="text-[22px] sm:text-[24px] font-bold text-on-surface tabular-nums">
            ฿{summary.avgOrderValue.toLocaleString()}
          </span>
          <span className="text-[11px] text-on-surface-variant">
            คำนวณจากออเดอร์จริงทั้งหมด
          </span>
        </div>

        <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/40 flex flex-col gap-1">
          <span className="text-[12px] text-on-surface-variant font-medium">
            ยอดขาย Walk-in (หน้าร้าน)
          </span>
          <span className="text-[22px] sm:text-[24px] font-bold text-secondary tabular-nums">
            ฿{summary.totalWalkInSales.toLocaleString()}
          </span>
          <span className="text-[11px] text-on-surface-variant tabular-nums">
            {summary.totalWalkInCount} ออเดอร์
          </span>
        </div>

        <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/40 flex flex-col gap-1">
          <span className="text-[12px] text-on-surface-variant font-medium">
            ยอดขายส่งของ (จัดส่ง)
          </span>
          <span className="text-[22px] sm:text-[24px] font-bold text-tertiary tabular-nums">
            ฿{summary.totalDeliverySales.toLocaleString()}
          </span>
          <span className="text-[11px] text-on-surface-variant tabular-nums">
            {summary.totalDeliveryCount} ออเดอร์
          </span>
        </div>
      </div>

      {/* Main Lightweight HTML/CSS Chart Card */}
      <div className="bg-surface-container-lowest rounded-2xl p-4 sm:p-5 border border-outline-variant/40 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-bold text-on-surface flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-primary">
                bar_chart
              </span>
              <span>กราฟสรุปยอดขายรายสัปดาห์ (7 วันล่าสุด)</span>
            </h3>
            <p className="text-[12px] text-on-surface-variant mt-0.5">
              ภาพรวมรายได้และจำนวนออเดอร์แยกตามประเภท Walk-in และส่งของ สำหรับเจ้าของร้าน
            </p>
          </div>

          <div
            className="flex items-center gap-1 p-1 rounded-xl bg-surface-container self-start sm:self-auto"
            role="tablist"
            aria-label="มุมมองกราฟยอดขาย"
          >
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "revenue"}
              onClick={() => setChartMode("revenue")}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                chartMode === "revenue"
                  ? "bg-surface-container-lowest text-primary shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              แยก Walk-in / ส่งของ
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "trend"}
              onClick={() => setChartMode("trend")}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                chartMode === "trend"
                  ? "bg-surface-container-lowest text-primary shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              แนวโน้ม &amp; จำนวนออเดอร์
            </button>
          </div>
        </div>

        {summary.totalOrders7d === 0 ? (
          <div className="py-12 px-4 rounded-xl bg-surface-container-low/70 text-center flex flex-col items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center">
              <span className="material-symbols-outlined text-[26px]">
                analytics
              </span>
            </div>
            <div>
              <p className="text-[15px] font-semibold text-on-surface">
                ยังไม่มียอดขายในรอบ 7 วันที่ผ่านมา
              </p>
              <p className="text-[12px] text-on-surface-variant mt-0.5">
                เมื่อสร้างออเดอร์ใหม่ ยอดขายจะอัปเดตบนกราฟรายสัปดาห์ทันทีแบบเรียลไทม์
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCreateOrder}
              className="h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-semibold cursor-pointer hover:bg-primary-dim transition-colors"
            >
              + สร้างออเดอร์แรก
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {/* Selected Day Inspector */}
            {activeBucket && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-container-low border border-outline-variant/35 px-3 py-2 text-[12px] tabular-nums">
                <span className="font-bold text-on-surface">
                  {activeBucket.fullDateLabel}
                </span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-on-surface-variant">
                  <span>
                    รวม{" "}
                    <strong className="text-on-surface font-bold">
                      ฿{activeBucket.totalSales.toLocaleString()}
                    </strong>
                  </span>
                  <span>
                    Walk-in{" "}
                    <strong className="text-secondary font-bold">
                      ฿{activeBucket.walkInSales.toLocaleString()}
                    </strong>
                  </span>
                  <span>
                    ส่งของ{" "}
                    <strong className="text-primary font-bold">
                      ฿{activeBucket.deliverySales.toLocaleString()}
                    </strong>
                  </span>
                  <span>
                    <strong className="text-[#0c8276] font-bold">
                      {activeBucket.orderCount}
                    </strong>{" "}
                    ออเดอร์
                  </span>
                </div>
              </div>
            )}

            {/* Bar Chart Area */}
            <div className="relative pt-4 pb-1">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-4 bottom-8 flex flex-col justify-between"
              >
                <div className="border-t border-dashed border-outline-variant/45 w-full" />
                <div className="border-t border-dashed border-outline-variant/35 w-full" />
                <div className="border-t border-outline-variant/55 w-full" />
              </div>

              {chartMode === "revenue" ? (
                <div className="relative grid grid-cols-7 gap-1.5 sm:gap-3 items-end h-[220px] sm:h-[250px]">
                  {dailyData.map((row) => {
                    const totalPct =
                      row.totalSales > 0
                        ? Math.max(8, Math.round((row.totalSales / maxTotalSales) * 100))
                        : 0;
                    const walkInSharePct =
                      row.totalSales > 0
                        ? Math.round((row.walkInSales / row.totalSales) * 100)
                        : 0;
                    const deliverySharePct = Math.max(0, 100 - walkInSharePct);
                    const isSelected = activeBucket?.dateKey === row.dateKey;

                    return (
                      <button
                        key={row.dateKey}
                        type="button"
                        onClick={() => setSelectedKey(row.dateKey)}
                        className={`group flex flex-col items-center justify-end h-full rounded-lg px-0.5 pt-1 pb-0.5 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-primary-fixed/30"
                            : "hover:bg-surface-container-low/70"
                        }`}
                      >
                        <span className="text-[10px] sm:text-[11px] font-semibold text-on-surface-variant tabular-nums mb-1 truncate max-w-full">
                          {row.totalSales > 0 ? formatCompactBaht(row.totalSales) : "–"}
                        </span>
                        <div className="w-full flex-1 flex items-end justify-center">
                          {row.totalSales > 0 ? (
                            <div
                              className={`w-full max-w-[40px] rounded-t-md overflow-hidden flex flex-col justify-end ${
                                isSelected ? "ring-2 ring-primary/50" : ""
                              }`}
                              style={{ height: `${totalPct}%` }}
                            >
                              {row.walkInSales > 0 && (
                                <div
                                  className="w-full bg-[#82caff] border-b border-[#286fd1]/30"
                                  style={{ height: `${walkInSharePct}%` }}
                                />
                              )}
                              {row.deliverySales > 0 && (
                                <div
                                  className="w-full bg-[#ffa06b]"
                                  style={{ height: `${deliverySharePct}%` }}
                                />
                              )}
                            </div>
                          ) : (
                            <div className="w-full max-w-[40px] h-1 rounded-t bg-outline-variant/35" />
                          )}
                        </div>
                        <span
                          className={`mt-1.5 text-[10px] sm:text-[11.5px] truncate max-w-full ${
                            isSelected
                              ? "font-bold text-on-surface"
                              : "font-medium text-on-surface-variant"
                          }`}
                        >
                          {row.dayLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="relative grid grid-cols-7 gap-1.5 sm:gap-3 items-end h-[220px] sm:h-[250px]">
                  {dailyData.map((row) => {
                    const salesPct =
                      row.totalSales > 0
                        ? Math.max(8, Math.round((row.totalSales / maxTotalSales) * 100))
                        : 0;
                    const ordersPct =
                      row.orderCount > 0
                        ? Math.max(10, Math.round((row.orderCount / maxOrderCount) * 100))
                        : 0;
                    const isSelected = activeBucket?.dateKey === row.dateKey;

                    return (
                      <button
                        key={row.dateKey}
                        type="button"
                        onClick={() => setSelectedKey(row.dateKey)}
                        className={`group flex flex-col items-center justify-end h-full rounded-lg px-0.5 pt-1 pb-0.5 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-primary-fixed/30"
                            : "hover:bg-surface-container-low/70"
                        }`}
                      >
                        <span className="text-[10px] font-semibold text-[#0c8276] tabular-nums mb-1 truncate max-w-full">
                          {row.orderCount > 0 ? `${row.orderCount} บิล` : "–"}
                        </span>
                        <div className="w-full flex-1 flex items-end justify-center gap-1 px-0.5">
                          <div
                            className="w-1/2 max-w-[18px] rounded-t-md bg-[#f472b6]"
                            style={{
                              height: salesPct > 0 ? `${salesPct}%` : "4px",
                              opacity: salesPct > 0 ? 1 : 0.25,
                            }}
                          />
                          <div
                            className="w-1/2 max-w-[18px] rounded-t-md bg-[#0c8276]"
                            style={{
                              height: ordersPct > 0 ? `${ordersPct}%` : "4px",
                              opacity: ordersPct > 0 ? 1 : 0.25,
                            }}
                          />
                        </div>
                        <span
                          className={`mt-1.5 text-[10px] sm:text-[11.5px] truncate max-w-full ${
                            isSelected
                              ? "font-bold text-on-surface"
                              : "font-medium text-on-surface-variant"
                          }`}
                        >
                          {row.dayLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Chart Legend */}
            <div className="flex flex-wrap items-center justify-center gap-4 pt-1 text-[11.5px] text-on-surface-variant">
              {chartMode === "revenue" ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#82caff] border border-[#286fd1]/40 inline-block" />
                    <span>Walk-in (หน้าร้าน)</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#ffa06b] inline-block" />
                    <span>ส่งของ (จัดส่ง)</span>
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#f472b6] inline-block" />
                    <span>ยอดขายรวม (บาท)</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#0c8276] inline-block" />
                    <span>จำนวนออเดอร์</span>
                  </span>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Daily Breakdown Table */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/40 overflow-hidden">
        <div className="px-4 py-3 border-b border-surface-container flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-on-surface">
            ตารางสรุปยอดรายวัน (7 วันล่าสุด)
          </span>
          {summary.peakDay && summary.peakDay.totalSales > 0 && (
            <span className="text-[11px] text-on-surface-variant tabular-nums">
              วันที่ยอดสูงสุด: {summary.peakDay.fullDateLabel} (฿
              {summary.peakDay.totalSales.toLocaleString()})
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-container-low/80 text-[11px] font-semibold text-on-surface-variant">
                <th className="py-2.5 px-4">วัน</th>
                <th className="py-2.5 px-3 text-right">จำนวนออเดอร์</th>
                <th className="py-2.5 px-3 text-right">Walk-in</th>
                <th className="py-2.5 px-3 text-right">ส่งของ</th>
                <th className="py-2.5 px-4 text-right">ยอดขายรวม</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container text-[13px]">
              {dailyData.map((row) => (
                <tr
                  key={row.dateKey}
                  onClick={() => setSelectedKey(row.dateKey)}
                  className={`cursor-pointer transition-colors ${
                    activeBucket?.dateKey === row.dateKey
                      ? "bg-primary-fixed/25"
                      : "hover:bg-surface-container-low/50"
                  }`}
                >
                  <td className="py-2.5 px-4 font-medium text-on-surface whitespace-nowrap">
                    {row.fullDateLabel}
                  </td>
                  <td className="py-2.5 px-3 text-right text-on-surface-variant tabular-nums">
                    {row.orderCount}
                  </td>
                  <td className="py-2.5 px-3 text-right text-secondary font-medium tabular-nums">
                    ฿{row.walkInSales.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right text-primary font-medium tabular-nums">
                    ฿{row.deliverySales.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-bold text-on-surface tabular-nums">
                    ฿{row.totalSales.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
});
