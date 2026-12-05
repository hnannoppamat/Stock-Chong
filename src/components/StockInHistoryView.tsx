import {
  memo,
  ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  AccountingEntry,
  AccountingPaymentMethod,
  RoleMode,
  StockInRecord,
  StockInRecordItem,
} from "../types";
import { useIosScrollLock } from "../utils/iosScrollLock";
import { PaginationBar } from "./PaginationBar";
import { ResilientImage } from "./ResilientImage";

const HISTORY_PER_PAGE = 20;

const PAYMENT_METHODS: AccountingPaymentMethod[] = [
  "เงินสด",
  "โอนธนาคาร",
  "พร้อมเพย์",
  "บัตรเครดิต",
  "แพลตฟอร์ม (Shopee/TikTok)",
];

interface StockInHistoryViewProps {
  role: RoleMode;
  records: StockInRecord[];
  accountingEntries: AccountingEntry[];
  onBackToInventory: () => void;
  onOpenStockIn: (mode?: "single" | "quick_paste") => void;
  onUpdateRecord?: (
    recordId: string,
    patch: {
      date: string;
      billNumber: string;
      paymentMethod: AccountingPaymentMethod;
      recordedBy: string;
      totalCostThb?: number;
      receiptImageUrl?: string;
    }
  ) => void;
  onDeleteRecord: (recordId: string) => void;
  onNotify?: (msg: string, icon?: string) => void;
}

type DateRangePreset = "all" | "today" | "7d" | "30d" | "custom";
type HistoryViewMode = "by_bill" | "by_item";

interface DisplayStockInRecord extends StockInRecord {
  isLegacyAccounting?: boolean;
}

function getTodayIso(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getOffsetIso(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatThaiDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const dateObj = new Date(y, m - 1, d);
  return dateObj.toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlighted(text: string, query: string): ReactNode {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return text;
  const regex = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(regex);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="bg-primary-fixed/90 text-on-primary-fixed rounded-xs px-0.5 font-semibold"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function parseLegacyAccountingItems(
  entry: AccountingEntry
): { items: StockInRecordItem[]; totalUnits: number; skuCount: number } {
  const note = (entry.note || "").replace(/^รายการรับเข้า:\s*/i, "").trim();
  const items: StockInRecordItem[] = [];
  if (note) {
    const segments = note
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const seg of segments) {
      // Matches patterns like: 3085(สีดำ) x10  or  3085 x10
      const m = seg.match(/^([^\s(]+)(?:\(([^)]+)\))?\s*x\s*(\d+)$/i);
      if (m) {
        const sku = m[1].trim();
        const colorName = m[2]?.trim() || undefined;
        const quantity = Math.max(0, Number(m[3]) || 0);
        items.push({
          sku,
          name: `สินค้า ${sku}`,
          category: "รับเข้าสต็อก",
          colorName,
          quantity,
          sellPriceThb: 0,
        });
      }
    }
  }

  if (items.length === 0) {
    const qtyMatch = entry.title.match(/(\d[\d,]*)\s*ชิ้น/);
    const parsedUnits = qtyMatch ? Number(qtyMatch[1].replace(/,/g, "")) : 0;
    items.push({
      sku: entry.referenceCode || "-",
      name: entry.title,
      category: "ค่าสินค้าเข้าสต็อก",
      quantity: parsedUnits,
      sellPriceThb: 0,
    });
  }

  const totalUnits = items.reduce((sum, it) => sum + it.quantity, 0);
  const skuCount = Math.max(
    1,
    new Set(items.map((it) => it.sku.toLowerCase())).size
  );
  return { items, totalUnits, skuCount };
}

function csvCell(val: string | number | undefined): string {
  const s = val === undefined || val === null ? "" : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const StockInHistoryView = memo(function StockInHistoryView({
  role,
  records,
  accountingEntries,
  onBackToInventory,
  onOpenStockIn,
  onUpdateRecord,
  onDeleteRecord,
  onNotify,
}: StockInHistoryViewProps) {
  const isOwner = role === "owner";
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [billPage, setBillPage] = useState(1);
  const [rowPage, setRowPage] = useState(1);
  const [datePreset, setDatePreset] = useState<DateRangePreset>("all");
  const [customStartDate, setCustomStartDate] = useState<string>(() =>
    getOffsetIso(30)
  );
  const [customEndDate, setCustomEndDate] = useState<string>(() =>
    getTodayIso()
  );
  const [viewMode, setViewMode] = useState<HistoryViewMode>("by_bill");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [collapsedBillIds, setCollapsedBillIds] = useState<Set<string>>(
    () => new Set()
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<StockInRecord | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editBillNumber, setEditBillNumber] = useState("");
  const [editPaymentMethod, setEditPaymentMethod] =
    useState<AccountingPaymentMethod>("โอนธนาคาร");
  const [editRecordedBy, setEditRecordedBy] = useState("");
  const [editTotalCost, setEditTotalCost] = useState("");
  const [editReceiptImageUrl, setEditReceiptImageUrl] = useState("");
  const [previewReceipt, setPreviewReceipt] = useState<{
    url: string;
    billNumber: string;
    date: string;
  } | null>(null);

  useIosScrollLock(Boolean(previewReceipt) || Boolean(editingRecord));

  const openEditRecord = (rec: StockInRecord) => {
    setEditingRecord(rec);
    setEditDate(rec.date);
    setEditBillNumber(rec.billNumber);
    setEditPaymentMethod(rec.paymentMethod);
    setEditRecordedBy(rec.recordedBy);
    setEditTotalCost(
      typeof rec.totalCostThb === "number" ? String(rec.totalCostThb) : ""
    );
    setEditReceiptImageUrl(rec.receiptImageUrl || "");
  };

  const handleSaveEditRecord = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord || !onUpdateRecord) return;
    const parsedCost =
      editTotalCost.trim() === ""
        ? undefined
        : Math.max(0, parseFloat(editTotalCost) || 0);
    onUpdateRecord(editingRecord.id, {
      date: editDate || editingRecord.date,
      billNumber: editBillNumber.trim() || editingRecord.billNumber,
      paymentMethod: editPaymentMethod,
      recordedBy: editRecordedBy.trim() || editingRecord.recordedBy,
      totalCostThb: parsedCost,
      receiptImageUrl: editReceiptImageUrl,
    });
    setEditingRecord(null);
  };

  // Merge primary stockInRecords with any historical "ค่าสินค้าเข้าสต็อก" accounting entries (Owner-only)
  const combinedRecords = useMemo<DisplayStockInRecord[]>(() => {
    const primary: DisplayStockInRecord[] = records.map((r) => ({ ...r }));
    if (!isOwner) return primary;

    const existingBillDateKeys = new Set(
      primary.map(
        (r) => `${r.date}|${r.billNumber.trim().toLowerCase()}`
      )
    );
    const legacyList: DisplayStockInRecord[] = [];
    for (const acc of accountingEntries) {
      if (acc.type !== "expense" || acc.category !== "ค่าสินค้าเข้าสต็อก") {
        continue;
      }
      const ref = (acc.referenceCode || "").trim();
      const key = `${acc.date}|${(ref || "-").toLowerCase()}`;
      if (ref && existingBillDateKeys.has(key)) continue;
      // Also avoid duplicates when billNumber appears inside title
      const dupByTitle = primary.some(
        (r) =>
          r.date === acc.date &&
          r.billNumber !== "-" &&
          acc.title.includes(r.billNumber)
      );
      if (dupByTitle) continue;

      const parsed = parseLegacyAccountingItems(acc);
      legacyList.push({
        id: `legacy-${acc.id}`,
        date: acc.date,
        receivedAtLabel: "บันทึกเดิมในบัญชี",
        billNumber: ref || "ไม่ระบุเลขที่บิล",
        paymentMethod: acc.paymentMethod,
        totalUnits: parsed.totalUnits,
        skuCount: parsed.skuCount,
        totalCostThb: acc.amountThb,
        recordedBy: "ระบบบัญชีเดิม",
        receiptImageUrl: acc.receiptImageUrl,
        items: parsed.items,
        isLegacyAccounting: true,
      });
    }

    return [...primary, ...legacyList];
  }, [records, accountingEntries, isOwner]);

  const filteredRecords = useMemo(() => {
    const today = getTodayIso();
    const sevenDaysAgo = getOffsetIso(6);
    const thirtyDaysAgo = getOffsetIso(29);
    const tokens = deferredSearchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const list = combinedRecords.filter((rec) => {
      if (datePreset === "today" && rec.date !== today) return false;
      if (datePreset === "7d" && rec.date < sevenDaysAgo) return false;
      if (datePreset === "30d" && rec.date < thirtyDaysAgo) return false;
      if (datePreset === "custom") {
        if (customStartDate && rec.date < customStartDate) return false;
        if (customEndDate && rec.date > customEndDate) return false;
      }

      if (tokens.length === 0) return true;
      const searchableBlob = [
        rec.billNumber,
        rec.date,
        formatThaiDate(rec.date),
        rec.receivedAtLabel,
        rec.recordedBy,
        ...(isOwner ? [rec.paymentMethod] : []),
        ...rec.items.flatMap((it) => [
          it.sku,
          it.name,
          it.category,
          it.colorName || "",
        ]),
      ]
        .join(" ")
        .toLowerCase();

      return tokens.every((tok) => searchableBlob.includes(tok));
    });

    return [...list].sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) {
        return sortOrder === "newest" ? -dateCmp : dateCmp;
      }
      const timeA = a.createdAtMillis ?? 0;
      const timeB = b.createdAtMillis ?? 0;
      if (timeA !== timeB) {
        return sortOrder === "newest" ? timeB - timeA : timeA - timeB;
      }
      return sortOrder === "newest"
        ? b.id.localeCompare(a.id)
        : a.id.localeCompare(b.id);
    });
  }, [
    combinedRecords,
    datePreset,
    customStartDate,
    customEndDate,
    deferredSearchQuery,
    sortOrder,
    isOwner,
  ]);

  // Flat rows for "ตามรายการสินค้า" lookup view
  const flatItemRows = useMemo(() => {
    const tokens = deferredSearchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const rows: Array<{
      rowKey: string;
      record: DisplayStockInRecord;
      item: StockInRecordItem;
    }> = [];

    for (const rec of filteredRecords) {
      const billMatches =
        tokens.length > 0 &&
        tokens.every((tok) =>
          `${rec.billNumber} ${rec.date} ${formatThaiDate(rec.date)} ${rec.recordedBy}`
            .toLowerCase()
            .includes(tok)
        );

      rec.items.forEach((item, idx) => {
        if (tokens.length === 0 || billMatches) {
          rows.push({ rowKey: `${rec.id}-${idx}`, record: rec, item });
          return;
        }
        const itemBlob = `${rec.billNumber} ${rec.date} ${item.sku} ${item.name} ${item.category} ${item.colorName || ""}`.toLowerCase();
        if (tokens.every((tok) => itemBlob.includes(tok))) {
          rows.push({ rowKey: `${rec.id}-${idx}`, record: rec, item });
        }
      });
    }

    return rows;
  }, [filteredRecords, deferredSearchQuery]);

  useEffect(() => {
    setBillPage(1);
    setRowPage(1);
  }, [deferredSearchQuery, datePreset, customStartDate, customEndDate, sortOrder, viewMode]);

  const safeBillPage = Math.min(
    billPage,
    Math.max(1, Math.ceil(filteredRecords.length / HISTORY_PER_PAGE))
  );
  const pagedRecords = useMemo(() => {
    const start = (safeBillPage - 1) * HISTORY_PER_PAGE;
    return filteredRecords.slice(start, start + HISTORY_PER_PAGE);
  }, [filteredRecords, safeBillPage]);

  const safeRowPage = Math.min(
    rowPage,
    Math.max(1, Math.ceil(flatItemRows.length / HISTORY_PER_PAGE))
  );
  const pagedFlatItemRows = useMemo(() => {
    const start = (safeRowPage - 1) * HISTORY_PER_PAGE;
    return flatItemRows.slice(start, start + HISTORY_PER_PAGE);
  }, [flatItemRows, safeRowPage]);

  const totalFilteredUnits = useMemo(
    () => filteredRecords.reduce((sum, r) => sum + r.totalUnits, 0),
    [filteredRecords]
  );

  const totalFilteredLineItems = useMemo(
    () => filteredRecords.reduce((sum, r) => sum + r.items.length, 0),
    [filteredRecords]
  );

  const totalFilteredCostThb = useMemo(
    () =>
      filteredRecords.reduce((sum, r) => sum + (r.totalCostThb ?? 0), 0),
    [filteredRecords]
  );

  const latestRecord = combinedRecords[0] ?? null;

  const toggleBillCollapse = (billId: string) => {
    setCollapsedBillIds((prev) => {
      const next = new Set(prev);
      if (next.has(billId)) {
        next.delete(billId);
      } else {
        next.add(billId);
      }
      return next;
    });
  };

  const handleExportCsv = () => {
    const headers = isOwner
      ? [
          "วันที่รับเข้า",
          "เวลาที่บันทึก",
          "เลขที่บิล",
          "รหัสสินค้า (SKU)",
          "ชื่อสินค้า",
          "หมวดหมู่",
          "สี",
          "จำนวนที่รับเข้า",
          "ราคาขาย (บาท)",
          "ราคาทุนต่อหน่วย (บาท)",
          "รวมต้นทุน (บาท)",
          "วิธีชำระเงิน",
          "ผู้บันทึก",
        ]
      : [
          "วันที่รับเข้า",
          "เวลาที่บันทึก",
          "เลขที่บิล",
          "รหัสสินค้า (SKU)",
          "ชื่อสินค้า",
          "หมวดหมู่",
          "สี",
          "จำนวนที่รับเข้า",
          "ราคาขาย (บาท)",
          "ผู้บันทึก",
        ];

    const lines = [headers.map(csvCell).join(",")];
    for (const rec of filteredRecords) {
      for (const item of rec.items) {
        const lineCost =
          item.unitCostThb !== undefined
            ? Number((item.unitCostThb * item.quantity).toFixed(2))
            : "";
        const row = isOwner
          ? [
              rec.date,
              rec.receivedAtLabel,
              rec.billNumber,
              item.sku,
              item.name,
              item.category,
              item.colorName || "-",
              item.quantity,
              item.sellPriceThb || "",
              item.unitCostThb ?? "",
              lineCost,
              rec.paymentMethod,
              rec.recordedBy,
            ]
          : [
              rec.date,
              rec.receivedAtLabel,
              rec.billNumber,
              item.sku,
              item.name,
              item.category,
              item.colorName || "-",
              item.quantity,
              item.sellPriceThb || "",
              rec.recordedBy,
            ];
        lines.push(row.map(csvCell).join(","));
      }
    }

    const csvContent = "\uFEFF" + lines.join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `denewstock-stock-in-history-${getTodayIso()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify?.(
      `ดาวน์โหลดประวัติการรับเข้าสต็อก ${filteredRecords.length} บิลแล้ว`,
      "download"
    );
  };

  return (
    <div className="flex flex-col w-full gap-4 pb-24">
      {/* Inventory / Stock-In History Sub-Navigation Switcher */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center bg-surface-container/85 p-1 rounded-xl border border-outline-variant/40">
          <button
            type="button"
            onClick={onBackToInventory}
            className="h-9 px-3.5 rounded-lg text-[13px] font-medium text-on-surface-variant hover:text-on-surface flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[17px]">
              inventory_2
            </span>
            <span>คลังสินค้าปัจจุบัน</span>
          </button>
          <button
            type="button"
            aria-current="page"
            className="h-9 px-3.5 rounded-lg bg-surface-container-lowest text-primary shadow-xs text-[13px] font-bold flex items-center gap-1.5 cursor-default"
          >
            <span className="material-symbols-outlined text-[17px] material-symbols-filled">
              history
            </span>
            <span>ประวัติการรับเข้าสต็อก</span>
            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-primary-fixed text-on-primary-fixed text-[11px] font-bold flex items-center justify-center tabular-nums">
              {combinedRecords.length}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={onBackToInventory}
          className="h-9 px-3 rounded-xl bg-surface-container-lowest border border-outline-variant/50 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low text-[12.5px] font-semibold flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
        >
          <span className="material-symbols-outlined text-[16px]">
            arrow_back
          </span>
          <span>กลับหน้าคลัง</span>
        </button>
      </div>

      {/* Page Header & Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-bold text-on-surface tracking-tight flex items-center gap-2">
            <span className="material-symbols-outlined text-[24px] text-primary">
              receipt_long
            </span>
            <span>ประวัติการรับเข้าสต็อก</span>
          </h1>
          <p className="text-[12.5px] text-on-surface-variant mt-0.5">
            {isOwner
              ? "ตรวจสอบย้อนหลังได้ว่าสินค้าแต่ละรุ่นและสีรับเข้าเมื่อไหร่ เลขที่บิลใด พร้อมยอดต้นทุนและรูปบิลแนบ"
              : "ตรวจสอบย้อนหลังได้ว่าสินค้าแต่ละรุ่นและสีรับเข้าเมื่อไหร่ และมีบิลเลขที่เท่าไหร่"}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onOpenStockIn("single")}
            className="h-10 px-4 rounded-xl bg-primary text-on-primary hover:bg-primary-dim text-[13px] font-semibold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[18px]">
              move_to_inbox
            </span>
            <span>รับของเข้าคลัง</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenStockIn("quick_paste")}
            className="h-10 px-3.5 rounded-xl bg-tertiary text-on-tertiary hover:opacity-90 text-[13px] font-semibold flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[18px]">
              content_paste_go
            </span>
            <span>วางรายการสินค้าด่วน</span>
          </button>

          {filteredRecords.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="h-10 px-3.5 rounded-xl bg-surface-container-lowest border border-outline-variant/50 text-on-surface hover:bg-surface-container-low text-[13px] font-semibold flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px] text-secondary">
                download
              </span>
              <span>ส่งออก CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Strip (3 cards in Staff mode, 4 cards in Owner mode) */}
      <div
        className={`grid gap-3 ${
          isOwner ? "grid-cols-2 lg:grid-cols-4" : "grid-cols-1 sm:grid-cols-3"
        }`}
      >
        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-on-surface-variant">
            จำนวนบิลรับเข้า
          </p>
          <p className="text-[20px] font-bold text-on-surface tabular-nums mt-1">
            {filteredRecords.length.toLocaleString()}{" "}
            <span className="text-[12px] font-normal text-on-surface-variant">
              บิล
            </span>
          </p>
          <p className="text-[11px] text-on-surface-variant tabular-nums mt-0.5">
            จากทั้งหมด {combinedRecords.length.toLocaleString()} บิลในระบบ
          </p>
        </div>

        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-on-surface-variant">
            จำนวนรับเข้ารวม (ตามตัวกรอง)
          </p>
          <p className="text-[20px] font-bold text-primary tabular-nums mt-1">
            +{totalFilteredUnits.toLocaleString()}{" "}
            <span className="text-[12px] font-normal text-on-surface-variant">
              ชิ้น
            </span>
          </p>
          <p className="text-[11px] text-on-surface-variant tabular-nums mt-0.5">
            ทั้งหมด {totalFilteredLineItems.toLocaleString()} รายการสี/รุ่น
          </p>
        </div>

        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-on-surface-variant">
            รับเข้าคลังล่าสุด
          </p>
          {latestRecord ? (
            <>
              <p className="text-[15px] font-bold text-on-surface truncate mt-1.5">
                {latestRecord.billNumber}
              </p>
              <p className="text-[11px] text-on-surface-variant tabular-nums mt-0.5 truncate">
                {formatThaiDate(latestRecord.date)}
                {latestRecord.receivedAtLabel
                  ? ` · ${latestRecord.receivedAtLabel}`
                  : ""}
              </p>
            </>
          ) : (
            <p className="text-[13px] text-on-surface-variant mt-2">
              ยังไม่มีประวัติการรับเข้า
            </p>
          )}
        </div>

        {isOwner && (
          <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-xl p-3.5">
            <p className="text-[11px] font-medium text-on-surface-variant">
              ยอดรวมต้นทุนรับเข้า (เจ้าของร้าน)
            </p>
            <p className="text-[20px] font-bold text-secondary tabular-nums mt-1">
              ฿{totalFilteredCostThb.toLocaleString()}
            </p>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              เฉพาะบิลที่ระบุราคาทุน
            </p>
          </div>
        )}
      </div>

      {/* Search, Date Filter & View Mode Bar */}
      <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-3.5 flex flex-col gap-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          {/* Search Input */}
          <div className="relative flex-1 min-w-0">
            <span className="material-symbols-outlined text-[20px] text-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาเลขที่บิล, รหัสสินค้า (SKU), ชื่อสินค้า, สี, หรือหมวดหมู่..."
              className="w-full h-11 pl-10 pr-9 rounded-xl bg-white border-2 border-primary/55 hover:border-primary/80 text-[14px] font-medium text-on-surface placeholder:text-on-surface-variant/85 shadow-[0_2px_10px_rgba(201,77,127,0.12)] focus:outline-none focus:border-primary focus:ring-4 focus:ring-primary/15 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="ล้างคำค้นหา"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full hover:bg-surface-container text-on-surface-variant flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  close
                </span>
              </button>
            )}
          </div>

          {/* View Mode Switcher & Sort */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <div className="inline-flex items-center bg-surface-container-low p-1 rounded-xl border border-outline-variant/35">
              <button
                type="button"
                onClick={() => setViewMode("by_bill")}
                className={`h-8 px-3 rounded-lg text-[12px] font-semibold flex items-center gap-1 transition-all cursor-pointer ${
                  viewMode === "by_bill"
                    ? "bg-surface-container-lowest text-primary shadow-xs"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">
                  receipt_long
                </span>
                <span>ตามเลขที่บิล</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("by_item")}
                className={`h-8 px-3 rounded-lg text-[12px] font-semibold flex items-center gap-1 transition-all cursor-pointer ${
                  viewMode === "by_item"
                    ? "bg-surface-container-lowest text-primary shadow-xs"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">
                  table_rows
                </span>
                <span>ตามรายการสินค้า</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                setSortOrder((prev) => (prev === "newest" ? "oldest" : "newest"))
              }
              className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/40 text-on-surface text-[12px] font-semibold flex items-center gap-1 hover:bg-surface-container cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[17px] text-primary">
                {sortOrder === "newest" ? "arrow_downward" : "arrow_upward"}
              </span>
              <span>{sortOrder === "newest" ? "ล่าสุดก่อน" : "เก่าสุดก่อน"}</span>
            </button>
          </div>
        </div>

        {/* Date Filter Row */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11.5px] font-semibold text-on-surface-variant mr-1 flex items-center gap-1">
            <span className="material-symbols-outlined text-[15px]">
              calendar_today
            </span>
            <span>ช่วงวันที่รับเข้า:</span>
          </span>
          {(
            [
              { id: "all", label: "ทั้งหมด" },
              { id: "today", label: "วันนี้" },
              { id: "7d", label: "7 วันล่าสุด" },
              { id: "30d", label: "30 วันล่าสุด" },
              { id: "custom", label: "เลือกช่วงวัน" },
            ] as const
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setDatePreset(preset.id)}
              className={`h-8 px-3 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer ${
                datePreset === preset.id
                  ? "bg-primary text-on-primary shadow-xs"
                  : "bg-surface-container-low text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
              }`}
            >
              {preset.label}
            </button>
          ))}

          {datePreset === "custom" && (
            <div className="flex items-center gap-1.5 flex-wrap ml-1">
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
              />
              <span className="text-[12px] text-on-surface-variant">ถึง</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
              />
            </div>
          )}

          {(searchQuery || datePreset !== "all") && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setDatePreset("all");
              }}
              className="h-8 px-2.5 rounded-lg text-[11.5px] font-semibold text-primary hover:bg-primary-fixed/40 flex items-center gap-1 ml-auto cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">
                filter_alt_off
              </span>
              <span>ล้างตัวกรอง</span>
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {filteredRecords.length === 0 ? (
        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-8 text-center flex flex-col items-center justify-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-primary-fixed/60 text-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-[30px]">
              history
            </span>
          </div>
          <div>
            <h2 className="text-[16px] font-bold text-on-surface">
              {combinedRecords.length === 0
                ? "ยังไม่มีประวัติการรับเข้าสต็อก"
                : "ไม่พบรายการรับเข้าตามเงื่อนไขที่ค้นหา"}
            </h2>
            <p className="text-[12.5px] text-on-surface-variant mt-1 max-w-md mx-auto">
              {combinedRecords.length === 0
                ? "ทุกครั้งที่กด 'รับของเข้าคลัง' หรือ 'วางรายการสินค้าด่วน' ระบบจะบันทึกเลขที่บิล วันที่-เวลา และรายการสินค้าพร้อมสีไว้ที่นี่โดยอัตโนมัติ"
                : "ลองเปลี่ยนคำค้นหา (เช่น เลขที่บิล รหัส SKU หรือชื่อสี) หรือขยายช่วงวันที่รับเข้า"}
            </p>
          </div>
          {combinedRecords.length === 0 ? (
            <div className="flex items-center gap-2 mt-1 flex-wrap justify-center">
              <button
                type="button"
                onClick={() => onOpenStockIn("single")}
                className="h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer active:scale-95"
              >
                <span className="material-symbols-outlined text-[18px]">
                  move_to_inbox
                </span>
                <span>รับของเข้าคลังครั้งแรก</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenStockIn("quick_paste")}
                className="h-10 px-4 rounded-xl bg-tertiary text-on-tertiary text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer active:scale-95"
              >
                <span className="material-symbols-outlined text-[18px]">
                  content_paste_go
                </span>
                <span>วางรายการสินค้าด่วน</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setDatePreset("all");
              }}
              className="h-9 px-4 rounded-xl bg-primary-fixed text-on-primary-fixed text-[12.5px] font-semibold cursor-pointer"
            >
              แสดงประวัติทั้งหมด
            </button>
          )}
        </div>
      ) : viewMode === "by_bill" ? (
        /* Bill-by-Bill Cards View (Paginated 20/page) */
        <div className="flex flex-col gap-3">
          <PaginationBar
            currentPage={safeBillPage}
            totalItems={filteredRecords.length}
            pageSize={HISTORY_PER_PAGE}
            itemLabel="บิล"
            onPageChange={setBillPage}
          />
          {pagedRecords.map((rec) => {
            const isCollapsed = collapsedBillIds.has(rec.id);
            return (
              <article
                key={rec.id}
                className="bg-surface-container-lowest border border-outline-variant/45 rounded-2xl overflow-hidden shadow-xs transition-all"
              >
                {/* Bill Header */}
                <div className="p-3.5 sm:p-4 bg-surface-container-low/55 border-b border-outline-variant/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    {rec.receiptImageUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewReceipt({
                            url: rec.receiptImageUrl!,
                            billNumber: rec.billNumber,
                            date: rec.date,
                          })
                        }
                        title="คลิกดูรูปบิลรับเข้า"
                        className="w-12 h-12 rounded-xl overflow-hidden border border-outline-variant/50 shrink-0 bg-surface-container relative group cursor-pointer"
                      >
                        <ResilientImage
                          src={rec.receiptImageUrl}
                          alt={`รูปบิล ${rec.billNumber}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                          <span className="material-symbols-outlined text-[18px]">
                            zoom_in
                          </span>
                        </span>
                      </button>
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-primary-fixed/70 text-primary flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-[22px]">
                          receipt_long
                        </span>
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-primary-fixed text-on-primary-fixed text-[13px] font-bold tracking-tight tabular-nums">
                          <span className="material-symbols-outlined text-[15px]">
                            tag
                          </span>
                          <span>
                            เลขที่บิล:{" "}
                            {renderHighlighted(rec.billNumber, searchQuery)}
                          </span>
                        </span>

                        {rec.isLegacyAccounting && (
                          <span className="px-2 py-0.5 rounded-md bg-secondary-container text-on-secondary-container text-[10.5px] font-semibold">
                            ย้อนหลังจากระบบบัญชี
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[12px] text-on-surface-variant mt-1.5">
                        <span className="inline-flex items-center gap-1 font-medium text-on-surface">
                          <span className="material-symbols-outlined text-[15px] text-primary">
                            event
                          </span>
                          <span className="tabular-nums">
                            {renderHighlighted(
                              formatThaiDate(rec.date),
                              searchQuery
                            )}
                          </span>
                          {rec.receivedAtLabel && (
                            <span className="text-on-surface-variant tabular-nums">
                              · {rec.receivedAtLabel}
                            </span>
                          )}
                        </span>

                        <span className="inline-flex items-center gap-1">
                          <span className="material-symbols-outlined text-[15px]">
                            devices
                          </span>
                          <span>
                            บันทึกโดย:{" "}
                            {renderHighlighted(rec.recordedBy, searchQuery)}
                          </span>
                        </span>

                        {isOwner && (
                          <span className="inline-flex items-center gap-1">
                            <span className="material-symbols-outlined text-[15px]">
                              payments
                            </span>
                            <span>{rec.paymentMethod}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right Summary Badges & Actions */}
                  <div className="flex items-center gap-2 flex-wrap sm:justify-end shrink-0">
                    <div className="flex items-center gap-2 bg-surface-container-lowest border border-outline-variant/40 rounded-xl px-3 py-1.5">
                      <div className="text-right">
                        <p className="text-[10px] text-on-surface-variant leading-tight">
                          รับเข้าทั้งหมด
                        </p>
                        <p className="text-[14px] font-bold text-primary tabular-nums">
                          +{rec.totalUnits.toLocaleString()} ชิ้น
                        </p>
                      </div>
                      <span className="w-px h-6 bg-outline-variant/40" />
                      <div className="text-right">
                        <p className="text-[10px] text-on-surface-variant leading-tight">
                          จำนวนรุ่น
                        </p>
                        <p className="text-[14px] font-bold text-on-surface tabular-nums">
                          {rec.skuCount} รุ่น
                        </p>
                      </div>
                      {isOwner &&
                        typeof rec.totalCostThb === "number" &&
                        rec.totalCostThb > 0 && (
                          <>
                            <span className="w-px h-6 bg-outline-variant/40" />
                            <div className="text-right">
                              <p className="text-[10px] text-on-surface-variant leading-tight">
                                ยอดทุนบิลนี้
                              </p>
                              <p className="text-[14px] font-bold text-secondary tabular-nums">
                                ฿{rec.totalCostThb.toLocaleString()}
                              </p>
                            </div>
                          </>
                        )}
                    </div>

                    {rec.receiptImageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewReceipt({
                            url: rec.receiptImageUrl!,
                            billNumber: rec.billNumber,
                            date: rec.date,
                          })
                        }
                        className="h-9 px-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/45 text-primary hover:bg-primary-fixed/40 text-[12px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          image
                        </span>
                        <span className="hidden sm:inline">ดูรูปบิล</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleBillCollapse(rec.id)}
                      aria-expanded={!isCollapsed}
                      className="h-9 px-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/45 text-on-surface-variant hover:text-on-surface text-[12px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[17px]">
                        {isCollapsed ? "expand_more" : "expand_less"}
                      </span>
                      <span>{isCollapsed ? "ดูรายการ" : "ซ่อน"}</span>
                    </button>

                    {isOwner && !rec.isLegacyAccounting && (
                      confirmDeleteId === rec.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteRecord(rec.id);
                              setConfirmDeleteId(null);
                            }}
                            className="h-9 px-2.5 rounded-xl bg-error text-on-error text-[12px] font-bold cursor-pointer active:scale-95"
                          >
                            ยืนยันลบ
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-9 px-2 rounded-xl bg-surface-container text-on-surface-variant text-[12px] font-semibold cursor-pointer"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          {onUpdateRecord && (
                            <button
                              type="button"
                              aria-label="แก้ไขประวัติบิลนี้"
                              title="แก้ไขข้อมูลบิลรับเข้านี้"
                              onClick={() => openEditRecord(rec)}
                              className="h-9 w-9 rounded-xl bg-primary-fixed/60 border border-primary/25 text-primary hover:bg-primary hover:text-on-primary flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <span className="material-symbols-outlined text-[17px]">
                                edit
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="ลบประวัติบิลนี้"
                            title="ลบประวัติบิลนี้ (ไม่กระทบสต็อกปัจจุบัน)"
                            onClick={() => setConfirmDeleteId(rec.id)}
                            className="h-9 w-9 rounded-xl bg-surface-container-lowest border border-outline-variant/45 text-on-surface-variant hover:text-error hover:border-error/40 hover:bg-error-container/35 flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <span className="material-symbols-outlined text-[17px]">
                              delete
                            </span>
                          </button>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Itemized Product List */}
                {!isCollapsed && (
                  <>
                  <div className="md:hidden divide-y divide-outline-variant/25">
                    {rec.items.map((item, idx) => {
                      const lineCost =
                        item.unitCostThb !== undefined
                          ? item.unitCostThb * item.quantity
                          : undefined;
                      return (
                        <div
                          key={`${rec.id}-m-item-${idx}`}
                          className="p-3 flex flex-col gap-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-[13px] font-semibold text-on-surface leading-snug break-words">
                                {renderHighlighted(item.name, searchQuery)}
                              </p>
                              <p className="text-[11px] font-mono text-primary font-semibold mt-0.5">
                                {renderHighlighted(item.sku, searchQuery)} ·{" "}
                                <span className="font-sans font-normal text-on-surface-variant">
                                  {renderHighlighted(item.category, searchQuery)}
                                </span>
                              </p>
                            </div>
                            <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-md bg-primary-fixed/60 text-on-primary-fixed text-[12px] font-bold tabular-nums">
                              +{item.quantity.toLocaleString()} ชิ้น
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] pt-0.5">
                            {item.colorName ? (
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/35 font-medium text-on-surface">
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                                  style={{
                                    backgroundColor: item.colorHex || "#94A3B8",
                                  }}
                                />
                                <span>{renderHighlighted(item.colorName, searchQuery)}</span>
                              </span>
                            ) : (
                              <span className="text-on-surface-variant">ไม่ระบุสี</span>
                            )}
                            <div className="flex items-center gap-2.5 tabular-nums">
                              {item.sellPriceThb > 0 && (
                                <span className="font-semibold text-on-surface">
                                  ขาย ฿{item.sellPriceThb.toLocaleString()}
                                </span>
                              )}
                              {isOwner && lineCost !== undefined && (
                                <span className="font-semibold text-secondary">
                                  ทุนรวม ฿{lineCost.toLocaleString()}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-surface-container-low/35 border-b border-outline-variant/25 text-[11px] font-semibold text-on-surface-variant">
                          <th className="py-2.5 px-3.5 whitespace-nowrap">
                            รหัสสินค้า (SKU)
                          </th>
                          <th className="py-2.5 px-3">ชื่อสินค้า / หมวดหมู่</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">สี</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">
                            จำนวนรับเข้า
                          </th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">
                            ราคาขาย
                          </th>
                          {isOwner && (
                            <>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">
                                ทุน/หน่วย
                              </th>
                              <th className="py-2.5 px-3.5 text-right whitespace-nowrap">
                                รวมทุน
                              </th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant/20 text-[12.5px]">
                        {rec.items.map((item, idx) => {
                          const lineCost =
                            item.unitCostThb !== undefined
                              ? item.unitCostThb * item.quantity
                              : undefined;
                          return (
                            <tr
                              key={`${rec.id}-item-${idx}`}
                              className="hover:bg-surface-container-low/40 transition-colors"
                            >
                              <td className="py-2.5 px-3.5 font-mono font-bold text-primary whitespace-nowrap">
                                {renderHighlighted(item.sku, searchQuery)}
                              </td>
                              <td className="py-2.5 px-3 min-w-[160px]">
                                <p className="font-semibold text-on-surface leading-snug">
                                  {renderHighlighted(item.name, searchQuery)}
                                </p>
                                <p className="text-[11px] text-on-surface-variant">
                                  {renderHighlighted(item.category, searchQuery)}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {item.colorName ? (
                                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/35 text-[12px] font-medium text-on-surface">
                                    <span
                                      className="w-3 h-3 rounded-full border border-black/15 shrink-0"
                                      style={{
                                        backgroundColor:
                                          item.colorHex || "#94A3B8",
                                      }}
                                    />
                                    <span>
                                      {renderHighlighted(
                                        item.colorName,
                                        searchQuery
                                      )}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-on-surface-variant text-[12px]">
                                    -
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-primary-fixed/55 text-on-primary-fixed font-bold tabular-nums">
                                  +{item.quantity.toLocaleString()} ชิ้น
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-semibold text-on-surface tabular-nums whitespace-nowrap">
                                {item.sellPriceThb > 0
                                  ? `฿${item.sellPriceThb.toLocaleString()}`
                                  : "-"}
                              </td>
                              {isOwner && (
                                <>
                                  <td className="py-2.5 px-3 text-right text-on-surface-variant tabular-nums whitespace-nowrap">
                                    {item.unitCostThb !== undefined
                                      ? `฿${item.unitCostThb.toLocaleString()}`
                                      : "-"}
                                  </td>
                                  <td className="py-2.5 px-3.5 text-right font-semibold text-secondary tabular-nums whitespace-nowrap">
                                    {lineCost !== undefined
                                      ? `฿${lineCost.toLocaleString()}`
                                      : "-"}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </article>
            );
          })}
          <PaginationBar
            currentPage={safeBillPage}
            totalItems={filteredRecords.length}
            pageSize={HISTORY_PER_PAGE}
            itemLabel="บิล"
            onPageChange={setBillPage}
          />
        </div>
      ) : (
        /* Flat Item Lookup Table View ("ตามรายการสินค้า", Paginated 20/page) */
        <div className="flex flex-col gap-3">
        <PaginationBar
          currentPage={safeRowPage}
          totalItems={flatItemRows.length}
          pageSize={HISTORY_PER_PAGE}
          itemLabel="รายการ"
          onPageChange={setRowPage}
        />
        <div className="bg-surface-container-lowest border border-outline-variant/45 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 bg-surface-container-low/50 border-b border-outline-variant/30 flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[13px] font-bold text-on-surface flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[18px] text-primary">
                table_rows
              </span>
              <span>
                ตารางค้นหารายการสินค้ารับเข้าย้อนหลัง ({flatItemRows.length.toLocaleString()} แถว)
              </span>
            </span>
            <span className="text-[11.5px] text-on-surface-variant">
              แสดงวันที่รับเข้า เลขที่บิล รหัส SKU และจำนวนรับเข้าแต่ละสี
            </span>
          </div>

          <div className="md:hidden divide-y divide-outline-variant/25">
            {pagedFlatItemRows.map(({ rowKey, record, item }) => {
              const lineCost =
                item.unitCostThb !== undefined
                  ? item.unitCostThb * item.quantity
                  : undefined;
              return (
                <div key={`m-${rowKey}`} className="p-3.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-primary-fixed/65 text-on-primary-fixed font-bold text-[11.5px] tabular-nums">
                        {renderHighlighted(record.billNumber, searchQuery)}
                      </span>
                      <span className="text-[11.5px] text-on-surface-variant tabular-nums">
                        {renderHighlighted(formatThaiDate(record.date), searchQuery)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {record.receiptImageUrl && (
                        <button
                          type="button"
                          title="ดูรูปบิลรับเข้า"
                          onClick={() =>
                            setPreviewReceipt({
                              url: record.receiptImageUrl!,
                              billNumber: record.billNumber,
                              date: record.date,
                            })
                          }
                          className="w-8 h-8 rounded-lg bg-surface-container text-primary flex items-center justify-center cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            image
                          </span>
                        </button>
                      )}
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-primary-fixed/55 text-on-primary-fixed text-[12px] font-bold tabular-nums">
                        +{item.quantity.toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-on-surface leading-snug break-words">
                      {renderHighlighted(item.name, searchQuery)}
                    </p>
                    <p className="text-[11px] font-mono text-primary font-semibold mt-0.5">
                      {renderHighlighted(item.sku, searchQuery)} ·{" "}
                      <span className="font-sans font-normal text-on-surface-variant">
                        {renderHighlighted(item.category, searchQuery)}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                    {item.colorName ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/35 font-medium text-on-surface">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                          style={{ backgroundColor: item.colorHex || "#94A3B8" }}
                        />
                        <span>{renderHighlighted(item.colorName, searchQuery)}</span>
                      </span>
                    ) : (
                      <span className="text-on-surface-variant">-</span>
                    )}
                    <div className="flex items-center gap-2.5 tabular-nums">
                      {item.sellPriceThb > 0 && (
                        <span className="font-semibold text-on-surface">
                          ขาย ฿{item.sellPriceThb.toLocaleString()}
                        </span>
                      )}
                      {isOwner && lineCost !== undefined && (
                        <span className="font-semibold text-secondary">
                          ทุน ฿{lineCost.toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-surface-container-low/40 border-b border-outline-variant/30 text-[11px] font-semibold text-on-surface-variant">
                  <th className="py-2.5 px-3.5 whitespace-nowrap">
                    วันที่ / เวลารับเข้า
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">เลขที่บิล</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">รหัส (SKU)</th>
                  <th className="py-2.5 px-3">สินค้า / หมวดหมู่</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">สี</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">
                    รับเข้า
                  </th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">
                    ราคาขาย
                  </th>
                  {isOwner && (
                    <>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">
                        ทุน/หน่วย
                      </th>
                      <th className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        รวมทุน
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20 text-[12.5px]">
                {pagedFlatItemRows.map(({ rowKey, record, item }) => {
                  const lineCost =
                    item.unitCostThb !== undefined
                      ? item.unitCostThb * item.quantity
                      : undefined;
                  return (
                    <tr
                      key={rowKey}
                      className="hover:bg-surface-container-low/45 transition-colors"
                    >
                      <td className="py-2.5 px-3.5 whitespace-nowrap tabular-nums">
                        <p className="font-semibold text-on-surface">
                          {renderHighlighted(
                            formatThaiDate(record.date),
                            searchQuery
                          )}
                        </p>
                        {record.receivedAtLabel && (
                          <p className="text-[11px] text-on-surface-variant">
                            {record.receivedAtLabel}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-primary-fixed/65 text-on-primary-fixed font-bold text-[12px] tabular-nums">
                            {renderHighlighted(record.billNumber, searchQuery)}
                          </span>
                          {record.receiptImageUrl && (
                            <button
                              type="button"
                              title="ดูรูปบิลรับเข้า"
                              onClick={() =>
                                setPreviewReceipt({
                                  url: record.receiptImageUrl!,
                                  billNumber: record.billNumber,
                                  date: record.date,
                                })
                              }
                              className="w-6 h-6 rounded-md bg-surface-container hover:bg-primary-fixed text-primary flex items-center justify-center cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                image
                              </span>
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-primary whitespace-nowrap">
                        {renderHighlighted(item.sku, searchQuery)}
                      </td>
                      <td className="py-2.5 px-3 min-w-[150px]">
                        <p className="font-semibold text-on-surface leading-snug">
                          {renderHighlighted(item.name, searchQuery)}
                        </p>
                        <p className="text-[11px] text-on-surface-variant">
                          {renderHighlighted(item.category, searchQuery)}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {item.colorName ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/35 text-[12px] font-medium text-on-surface">
                            <span
                              className="w-3 h-3 rounded-full border border-black/15 shrink-0"
                              style={{
                                backgroundColor: item.colorHex || "#94A3B8",
                              }}
                            />
                            <span>
                              {renderHighlighted(item.colorName, searchQuery)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-on-surface-variant">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-primary-fixed/55 text-on-primary-fixed font-bold tabular-nums">
                          +{item.quantity.toLocaleString()}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-on-surface tabular-nums whitespace-nowrap">
                        {item.sellPriceThb > 0
                          ? `฿${item.sellPriceThb.toLocaleString()}`
                          : "-"}
                      </td>
                      {isOwner && (
                        <>
                          <td className="py-2.5 px-3 text-right text-on-surface-variant tabular-nums whitespace-nowrap">
                            {item.unitCostThb !== undefined
                              ? `฿${item.unitCostThb.toLocaleString()}`
                              : "-"}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-semibold text-secondary tabular-nums whitespace-nowrap">
                            {lineCost !== undefined
                              ? `฿${lineCost.toLocaleString()}`
                              : "-"}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <PaginationBar
          currentPage={safeRowPage}
          totalItems={flatItemRows.length}
          pageSize={HISTORY_PER_PAGE}
          itemLabel="รายการ"
          onPageChange={setRowPage}
        />
        </div>
      )}

      {/* Receipt Image Lightbox Modal */}
      {previewReceipt && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setPreviewReceipt(null)}
        >
          <div
            className="bg-surface-container-lowest rounded-2xl max-w-2xl w-full overflow-hidden shadow-md border border-outline-variant/50"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-outline-variant/35 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[14px] font-bold text-on-surface truncate">
                  รูปบิลรับเข้า: {previewReceipt.billNumber}
                </p>
                <p className="text-[11.5px] text-on-surface-variant">
                  วันที่รับเข้า {formatThaiDate(previewReceipt.date)}
                </p>
              </div>
              <button
                type="button"
                aria-label="ปิดหน้าต่างรูปบิล"
                title="ปิดหน้าต่าง"
                onClick={() => setPreviewReceipt(null)}
                className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center justify-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0 transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">
                  close
                </span>
                <span>ปิด</span>
              </button>
            </div>
            <div className="p-4 bg-black/5 flex items-center justify-center max-h-[75vh] overflow-auto">
              <ResilientImage
                src={previewReceipt.url}
                alt={`รูปบิล ${previewReceipt.billNumber}`}
                className="max-h-[68vh] w-auto rounded-xl object-contain shadow-sm"
              />
            </div>
          </div>
        </div>
      )}
      {/* Owner Edit Stock-In Record Modal */}
      {editingRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditingRecord(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md overflow-hidden border border-outline-variant/50"
          >
            <div className="px-5 pt-4 pb-3 border-b border-outline-variant/35 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[15px] font-bold text-on-surface truncate">
                  แก้ไขบิลรับเข้า: {editingRecord.billNumber}
                </h3>
                <p className="text-[11.5px] text-on-surface-variant">
                  โหมดเจ้าของร้าน · แก้ไขข้อมูลเอกสารรับเข้า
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
              onSubmit={handleSaveEditRecord}
              className="p-5 pb-safe-4 flex flex-col gap-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    เลขที่บิล / เอกสาร *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={64}
                    value={editBillNumber}
                    onChange={(e) => setEditBillNumber(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    วันที่รับเข้า *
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ช่องทางชำระเงิน
                  </label>
                  <select
                    value={editPaymentMethod}
                    onChange={(e) =>
                      setEditPaymentMethod(
                        e.target.value as AccountingPaymentMethod
                      )
                    }
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ผู้บันทึก
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={editRecordedBy}
                    onChange={(e) => setEditRecordedBy(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                  ยอดต้นทุนรวมทั้งบิล (฿)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editTotalCost}
                  onChange={(e) => setEditTotalCost(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>

              {editReceiptImageUrl && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/40">
                  <span className="text-[12px] text-on-surface-variant">
                    มีรูปบิลแนบอยู่
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditReceiptImageUrl("")}
                    className="h-8 px-2.5 rounded-lg bg-error-container/60 text-error text-[11.5px] font-semibold cursor-pointer"
                  >
                    ลบรูปบิลนี้
                  </button>
                </div>
              )}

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
                  className="h-10 px-5 rounded-xl bg-primary text-on-primary text-[13px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  <span>บันทึกการแก้ไข</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
