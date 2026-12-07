import type { DailyWorkReport, ReceiveCountLevel } from "../types";

export const RECEIVE_COUNT_LEVEL_OPTIONS: ReadonlyArray<{
  value: ReceiveCountLevel;
  label: string;
  shortLabel: string;
}> = [
  { value: "all_day", label: "ทั้งวัน", shortLabel: "ทั้งวัน" },
  {
    value: "many_over_5_sacks",
    label: "เยอะ (มากกว่า 5 กระสอบ)",
    shortLabel: "เยอะ (>5 กระสอบ)",
  },
  { value: "few", label: "น้อย", shortLabel: "น้อย" },
];

export const RECEIVE_COUNT_LEVEL_LABEL_MAP: Record<ReceiveCountLevel, string> = {
  all_day: "ทั้งวัน",
  many_over_5_sacks: "เยอะ (มากกว่า 5 กระสอบ)",
  few: "น้อย",
};

export interface FormattedDailyReportItem {
  key: string;
  label: string;
  detail?: string;
}

export function formatDailyReportItems(
  report?: DailyWorkReport | null
): FormattedDailyReportItem[] {
  if (!report) return [];
  const items: FormattedDailyReportItem[] = [];

  if (report.receiveAndCount?.done) {
    items.push({
      key: "receiveAndCount",
      label: "รับและนับสินค้า",
      detail:
        RECEIVE_COUNT_LEVEL_LABEL_MAP[report.receiveAndCount.level] ||
        report.receiveAndCount.level,
    });
  }

  if (report.arrangeProducts?.done) {
    items.push({
      key: "arrangeProducts",
      label: "จัดสินค้า",
      detail: report.arrangeProducts.detail?.trim() || undefined,
    });
  }

  if (report.checkStock?.done) {
    items.push({
      key: "checkStock",
      label: "เช็คสต็อก",
      detail: report.checkStock.detail?.trim() || undefined,
    });
  }

  if (report.repairBags?.done) {
    const qty = Math.max(1, Math.round(Number(report.repairBags.quantity) || 1));
    items.push({
      key: "repairBags",
      label: "ซ่อมกระเป๋า",
      detail: `${qty.toLocaleString("th-TH")} ใบ`,
    });
  }

  if (report.photoOrVideo) {
    items.push({
      key: "photoOrVideo",
      label: "ถ่ายรูปหรือวีดีโอ",
    });
  }

  if (report.attachBarcode) {
    items.push({
      key: "attachBarcode",
      label: "ติดบาร์โค้ด",
    });
  }

  if (report.specialTasks?.done) {
    items.push({
      key: "specialTasks",
      label: "งานพิเศษอื่นๆ ที่ได้รับมอบหมาย",
      detail: report.specialTasks.detail?.trim() || undefined,
    });
  }

  return items;
}
