import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { auth } from "../firebase";
import { AccountingPaymentMethod, ProductItem, RoleMode } from "../types";
import { readImageAsDataUrl, uploadPhoto } from "../utils/image";
import { BillCameraScannerModal } from "./BillCameraScannerModal";

export interface StockInItemInput {
  sku: string;
  name: string;
  category: string;
  colorName: string;
  colorHex: string;
  quantity: number;
  /** Undefined when hidden in staff mode or left blank so existing product cost is preserved */
  unitCostThb?: number;
  sellPriceThb: number;
}

export interface StockInBatchPayload {
  date: string;
  billNumber: string;
  recordedBy: string;
  paymentMethod: AccountingPaymentMethod;
  receiptImageUrl?: string;
  items: StockInItemInput[];
}

interface StockInModalProps {
  role: RoleMode;
  initialMode?: "single" | "quick_paste";
  autoOpenCameraScanner?: boolean;
  products: ProductItem[];
  categories: string[];
  onSubmitBatch: (payload: StockInBatchPayload) => void;
  onNotify?: (msg: string, icon?: string) => void;
  onClose: () => void;
}

const PRESET_STOCK_CATEGORIES: string[] = [
  "กระเป๋าแฟชั่น",
  "เป้สะพายหลัง",
  "กระเป๋านักเรียน",
  "กระเป๋าสตางค์",
  "หมวก/เข็มขัด",
];

const PRESET_COLORS: { name: string; hex: string }[] = [
  { name: "ดำ", hex: "#232326" },
  { name: "ครีม", hex: "#EFE4D2" },
  { name: "น้ำตาล", hex: "#8B5E3C" },
  { name: "ชมพู", hex: "#F2A7C6" },
  { name: "ขาว", hex: "#F8FAFC" },
  { name: "เทา", hex: "#94A3B8" },
  { name: "แดง", hex: "#DC2626" },
  { name: "ฟ้า", hex: "#7DD3FC" },
  { name: "เขียว", hex: "#86EFAC" },
  { name: "คละสี", hex: "#C084FC" },
];

const PAYMENT_METHODS: AccountingPaymentMethod[] = [
  "โอนธนาคาร",
  "เงินสด",
  "พร้อมเพย์",
  "บัตรเครดิต",
];

const QUICK_PASTE_SAMPLE_STAFF = `เป้สีหวาน, 3085, 10, 200
กระเป๋าแฟชั่น, 3086, 15, 250`;

const QUICK_PASTE_SAMPLE_OWNER = `เป้สีหวาน, 3085, 10, 200, 85
กระเป๋าแฟชั่น, 3086, 15, 250`;

function getTodayIso(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function makeDefaultBillNumber(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const seq =
    String(now.getHours()).padStart(2, "0") +
    String(now.getMinutes()).padStart(2, "0");
  return `IN-${yyyy}${mm}${dd}-${seq}`;
}

function resolveColorHex(colorName: string): string {
  const clean = colorName.trim().toLowerCase();
  if (!clean) return "#94A3B8";
  const exact = PRESET_COLORS.find((c) => c.name.toLowerCase() === clean);
  if (exact) return exact.hex;
  if (clean.includes("ดำ") || clean.includes("black")) return "#232326";
  if (
    clean.includes("ครีม") ||
    clean.includes("เบจ") ||
    clean.includes("cream") ||
    clean.includes("beige")
  )
    return "#EFE4D2";
  if (
    clean.includes("น้ำตาล") ||
    clean.includes("กากี") ||
    clean.includes("brown")
  )
    return "#8B5E3C";
  if (clean.includes("ชมพู") || clean.includes("pink")) return "#F2A7C6";
  if (clean.includes("ขาว") || clean.includes("white")) return "#F8FAFC";
  if (clean.includes("เทา") || clean.includes("gray") || clean.includes("grey"))
    return "#94A3B8";
  if (clean.includes("แดง") || clean.includes("ไวน์") || clean.includes("red"))
    return "#DC2626";
  if (
    clean.includes("ฟ้า") ||
    clean.includes("น้ำเงิน") ||
    clean.includes("กรม") ||
    clean.includes("blue")
  )
    return "#60A5FA";
  if (clean.includes("เขียว") || clean.includes("green")) return "#86EFAC";
  if (clean.includes("ม่วง") || clean.includes("purple")) return "#C084FC";
  if (
    clean.includes("เหลือง") ||
    clean.includes("ทอง") ||
    clean.includes("yellow")
  )
    return "#FCD34D";
  return "#C084FC";
}

function cleanSkuToken(raw: string): string {
  return raw
    .replace(/^รหัส(?:สินค้า)?\s*[:：-]?\s*/i, "")
    .trim();
}

function normalizeSku(raw: string): string {
  return cleanSkuToken(raw).replace(/#/g, "").trim().toLowerCase();
}

function parseNumericPrice(raw: string): number {
  const cleaned = raw.replace(/[฿,\sบาท]+/gi, "").trim();
  if (!cleaned) return NaN;
  return Number(cleaned);
}

function parsePurePriceCol(raw: string): number {
  const stripped = raw
    .replace(/^(?:ราคาขาย|ราคาทุน|ต้นทุน|ราคา|ขาย|ทุน)\s*[:：=]?\s*/i, "")
    .replace(/[฿,\sบาท]+/gi, "")
    .trim();
  if (!stripped || !/^\d+(?:\.\d+)?$/.test(stripped)) return NaN;
  return Number(stripped);
}

function parseQuantityCount(raw: string): number {
  const cleaned = raw.replace(/[,\s]+|(?:ใบ|ชิ้น|อัน|ตัว|คู่)/gi, "").trim();
  if (!cleaned) return NaN;
  return Math.floor(Number(cleaned));
}

function cleanColorLabel(raw: string): string {
  const trimmed = raw.trim().replace(/^[,;\/|+\s]+|[,;\/|+\s]+$/g, "");
  if (trimmed.startsWith("สี") && trimmed.length > 2) {
    return trimmed.slice(2).trim();
  }
  return trimmed;
}

function parseColorQtyField(
  raw: string
): Array<{ colorName: string; quantity: number }> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const parseSegment = (
    seg: string
  ): Array<{ colorName: string; quantity: number }> | null => {
    const cleanSeg = seg.trim();
    if (!cleanSeg) return [];

    // First try single multi-word color + quantity (e.g. "ชมพู อ่อน 10 ใบ", "น้ำตาล เข้ม+5")
    const singleMatch = cleanSeg.match(
      /^([^\d:=x×]+?)\s*(?:\+|[:=x×])?\s*(\d+)\s*(?:ใบ|ชิ้น)?$/i
    );
    if (singleMatch && !/[;\/|+]/.test(singleMatch[1])) {
      const colorName = cleanColorLabel(singleMatch[1]);
      const quantity = Math.floor(Number(singleMatch[2]));
      if (colorName && Number.isFinite(quantity) && quantity > 0) {
        return [{ colorName, quantity }];
      }
    }

    // Otherwise extract multiple pairs inside the segment (e.g. "ดำ10ใบ ฟ้า5ใบ ชมพู10ใบ" or "ดำ10/ฟ้า5")
    const pairs: Array<{ colorName: string; quantity: number }> = [];
    const regex =
      /(?:^|[\s;\/|+])(สี?[^\s;\/|+\d:=x×]+)\s*(?:\+|[:=x×])?\s*(\d+)\s*(?:ใบ|ชิ้น)?(?=$|[\s;\/|+])/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(cleanSeg)) !== null) {
      const colorName = cleanColorLabel(m[1]);
      const quantity = Math.floor(Number(m[2]));
      if (colorName && Number.isFinite(quantity) && quantity > 0) {
        pairs.push({ colorName, quantity });
      }
    }
    if (pairs.length === 0) return null;

    const residual = cleanSeg.replace(regex, "").replace(/[\s;\/|+]+/g, "");
    if (residual.length > 0) return null;
    return pairs;
  };

  const segments = trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return null;

  const allPairs: Array<{ colorName: string; quantity: number }> = [];
  for (const seg of segments) {
    const segPairs = parseSegment(seg);
    if (!segPairs || segPairs.length === 0) return null;
    allPairs.push(...segPairs);
  }
  return allPairs.length > 0 ? allPairs : null;
}

function extractNaturalColorCounts(text: string): {
  pairs: Array<{ colorName: string; quantity: number }>;
  prefixName: string;
} {
  const pairs: Array<{ colorName: string; quantity: number }> = [];
  let firstMatchIndex = -1;

  // Match patterns like "สีดำ10ใบ", "ฟ้า5ใบ", "ชมพู 10 ใบ", "คละสี 8 ชิ้น"
  const unitRegex =
    /(?:^|[\s,;\/|+])(สี?[^\s,;\/|+\d:=x×]+)\s*[:=x×]?\s*(\d+)\s*(?:ใบ|ชิ้น)/gi;
  let m: RegExpExecArray | null;
  while ((m = unitRegex.exec(text)) !== null) {
    if (firstMatchIndex === -1) {
      firstMatchIndex = m.index;
    }
    const colorName = cleanColorLabel(m[1]);
    const quantity = Math.floor(Number(m[2]));
    if (colorName && Number.isFinite(quantity) && quantity > 0) {
      pairs.push({ colorName, quantity });
    }
  }

  if (pairs.length > 0) {
    const prefixName =
      firstMatchIndex > 0
        ? text
            .slice(0, firstMatchIndex)
            .replace(/^[,;\/|+\s-]+|[,;\/|+\s-]+$/g, "")
            .trim()
        : "";
    return { pairs, prefixName };
  }

  // Fallback when user omits "ใบ/ชิ้น", e.g. "สีดำ10, ฟ้า5, ชมพู10" or "ดำ 10 ฟ้า 10 ชมพู10"
  const fieldPairs = parseColorQtyField(text);
  if (fieldPairs && fieldPairs.length > 0) {
    return { pairs: fieldPairs, prefixName: "" };
  }

  const segments = text
    .split(/[,;\/|+]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const seg of segments) {
    const fallbackMatch = seg.match(
      /^(สี?[^\s,;\/|+\d:=x×]+)\s*[:=x×]?\s*(\d+)\s*(?:ใบ|ชิ้น)?$/i
    );
    if (fallbackMatch) {
      const colorName = cleanColorLabel(fallbackMatch[1]);
      const quantity = Math.floor(Number(fallbackMatch[2]));
      if (colorName && Number.isFinite(quantity) && quantity > 0) {
        pairs.push({ colorName, quantity });
      }
    }
  }

  return { pairs, prefixName: "" };
}

interface ParsedPasteRow {
  rowKey: string;
  lineNumber: number;
  rawLine: string;
  category: string;
  sku: string;
  name: string;
  colorName: string;
  quantity: number;
  sellPriceThb: number;
  parsedCostThb?: number;
  matchedProduct?: ProductItem;
  error?: string;
}

export function StockInModal({
  role,
  initialMode = "single",
  autoOpenCameraScanner = false,
  products,
  categories,
  onSubmitBatch,
  onNotify,
  onClose,
}: StockInModalProps) {
  const isOwner = role === "owner";
  const [mode, setMode] = useState<"single" | "quick_paste">(initialMode);

  // Shared bill header fields
  const [addedByInput, setAddedByInput] = useState<string>("");
  const [addedByError, setAddedByError] = useState<string | null>(null);
  const [receiptDate, setReceiptDate] = useState<string>(getTodayIso());
  const [billNumber, setBillNumber] = useState<string>(makeDefaultBillNumber());
  const [paymentMethod, setPaymentMethod] =
    useState<AccountingPaymentMethod>("โอนธนาคาร");
  const [receiptImageUrl, setReceiptImageUrl] = useState<string>("");
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [showPasteBillOptions, setShowPasteBillOptions] = useState(false);

  // AI Bill Scanner state
  const [showCameraScanner, setShowCameraScanner] = useState<boolean>(
    autoOpenCameraScanner
  );
  const [isScanningBill, setIsScanningBill] = useState(false);
  const [billScanError, setBillScanError] = useState<string | null>(null);
  const [billScanSummary, setBillScanSummary] = useState<{
    itemCount: number;
    totalUnits: number;
    totalCost: number;
    currencyNote?: string;
  } | null>(null);

  const addedByInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const aiScanFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoOpenCameraScanner) {
      setShowCameraScanner(true);
    }
  }, [autoOpenCameraScanner]);

  // Combined category options (existing + suggested presets)
  const categoryOptions = useMemo(() => {
    const set = new Set<string>([...PRESET_STOCK_CATEGORIES, ...categories]);
    return Array.from(set);
  }, [categories]);

  // Existing product SKU map
  const productBySku = useMemo(() => {
    const map = new Map<string, ProductItem>();
    products.forEach((p) => {
      const key = normalizeSku(p.sku);
      if (key && !map.has(key)) {
        map.set(key, p);
      }
    });
    return map;
  }, [products]);

  // --- Tab 1: Single Stock-In Form state ---
  const [skuInput, setSkuInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [categoryInput, setCategoryInput] = useState(
    categoryOptions[0] || "กระเป๋าแฟชั่น"
  );
  const [customCategoryInput, setCustomCategoryInput] = useState("");
  const [colorInput, setColorInput] = useState("");
  const [quantityInput, setQuantityInput] = useState("10");
  const [unitCostInput, setUnitCostInput] = useState("");
  const [sellPriceInput, setSellPriceInput] = useState("");
  const [singleError, setSingleError] = useState<string | null>(null);

  const matchedSingleProduct = useMemo(() => {
    const key = normalizeSku(skuInput);
    if (!key) return undefined;
    return productBySku.get(key);
  }, [skuInput, productBySku]);

  const handleSkuChange = (nextSku: string) => {
    setSkuInput(nextSku);
    setSingleError(null);
    const matched = productBySku.get(normalizeSku(nextSku));
    if (matched) {
      setNameInput(matched.name);
      setCategoryInput(matched.category);
      setCustomCategoryInput("");
      if (isOwner && !unitCostInput && matched.landedCostThb > 0) {
        setUnitCostInput(String(matched.landedCostThb));
      }
      if (matched.sellPriceThb > 0) {
        setSellPriceInput(String(matched.sellPriceThb));
      }
    }
  };

  const singleQty = Math.max(0, Math.floor(Number(quantityInput) || 0));
  const singleUnitCost = isOwner ? Math.max(0, Number(unitCostInput) || 0) : 0;
  const singleTotalCost = singleQty * singleUnitCost;

  // --- Tab 2: Quick Paste state (ประเภท, รหัส, ชื่อสินค้า+รหัส, สี, จำนวน(ใบ), ราคาขาย [+ optional ราคาทุน for owner]) ---
  const [pasteText, setPasteText] = useState("");
  const [pasteColorOverrides, setPasteColorOverrides] = useState<
    Record<string, string>
  >({});
  const [pasteColorHexOverrides, setPasteColorHexOverrides] = useState<
    Record<string, string>
  >({});
  const [pasteQtyOverrides, setPasteQtyOverrides] = useState<
    Record<string, string>
  >({});
  const [pasteCostOverrides, setPasteCostOverrides] = useState<
    Record<string, string>
  >({});
  const [pasteSellOverrides, setPasteSellOverrides] = useState<
    Record<string, string>
  >({});
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [showPasteColorColumn, setShowPasteColorColumn] = useState(false);

  const parsedPasteRows = useMemo<ParsedPasteRow[]>(() => {
    if (!pasteText.trim()) return [];
    const lines = pasteText.split(/\r?\n/);
    const rows: ParsedPasteRow[] = [];
    let currentCategory = categoryOptions[0] || "กระเป๋าแฟชั่น";

    lines.forEach((raw, idx) => {
      const trimmed = raw.trim();
      if (!trimmed) return;

      // Skip obvious CSV header row if pasted from spreadsheet
      const lower = trimmed.toLowerCase();
      if (
        idx === 0 &&
        ((lower.includes("ประเภท") &&
          lower.includes("รหัส") &&
          (trimmed.includes(",") || trimmed.includes("\t"))) ||
          (lower.includes("category") && lower.includes("sku")))
      ) {
        return;
      }

      let workingLine = trimmed;

      // 1. Primary format: Comma/Tab-delimited
      // Supports:
      //   "เป้สีหวาน/เป้ตุ๊กตา, 3085#, ดำ 10, ฟ้า 10, ชมพู10 [, 200] [, 85]"
      //   "3085, เป้สีหวาน, ดำ10, ฟ้า10 [, 200] [, 85]"
      //   "เป้สีหวาน, 3085, ดำ10ใบ ฟ้า5ใบ, 200 [, 85]"
      const hasDelim = workingLine.includes("\t") || workingLine.includes(",");
      if (hasDelim && !/^รหัส/i.test(workingLine)) {
        const cols = (
          workingLine.includes("\t")
            ? workingLine.split("\t")
            : workingLine.split(",")
        )
          .map((c) => c.trim())
          .filter((c) => c.length > 0);

        const isSkuLike = (rawCol: string): boolean => {
          const trimmedCol = rawCol.trim();
          if (!trimmedCol) return false;
          if (/^(?:ประเภท|หมวดหมู่|หมวด)/i.test(trimmedCol)) return false;
          if (/^รหัส/i.test(trimmedCol)) return true;
          const cleaned = cleanSkuToken(trimmedCol);
          const stripped = cleaned.replace(/#/g, "").trim();
          if (!stripped) return false;
          if (productBySku.has(normalizeSku(cleaned))) return true;
          // Code-like: no Thai letters, and contains digit(s) or '#' (e.g. "3085", "3085#", "#3085", "70959-EC", "A-12")
          return !/[ก-๙]/.test(stripped) && (/\d/.test(stripped) || /#/.test(cleaned));
        };

        // Legacy 6-7 col format: ประเภท, รหัส, ชื่อสินค้า, สี(ไม่มีตัวเลข), จำนวน, ราคาขาย [, ทุน]
        const looksLikeLegacy6Col =
          cols.length >= 6 &&
          !/\d/.test(cols[3]) &&
          Number.isFinite(parseQuantityCount(cols[4])) &&
          parseQuantityCount(cols[4]) > 0 &&
          Number.isFinite(parsePurePriceCol(cols[5]));

        if (looksLikeLegacy6Col) {
          const [
            rawCategory,
            rawSku,
            rawName,
            rawColor,
            rawQty,
            rawSell,
            rawOptCost,
          ] = cols;
          const sku = cleanSkuToken(rawSku);
          const matchedProduct = productBySku.get(normalizeSku(sku));
          const category =
            rawCategory
              .replace(/^(?:ประเภท|หมวดหมู่|หมวด)\s*[:：-]?\s*/i, "")
              .trim() ||
            matchedProduct?.category ||
            currentCategory;
          currentCategory = category;
          const name =
            rawName.trim() || matchedProduct?.name || `${category} ${sku}`;
          const colorName =
            /^[-–—]+$|^ไม่มี$/i.test(rawColor.trim())
              ? ""
              : cleanColorLabel(rawColor);
          const quantity = parseQuantityCount(rawQty);
          const sellPrice = parsePurePriceCol(rawSell);
          const parsedOptCost =
            isOwner && rawOptCost !== undefined && rawOptCost.trim() !== ""
              ? parsePurePriceCol(rawOptCost)
              : undefined;

          rows.push({
            rowKey: `${idx + 1}-0`,
            lineNumber: idx + 1,
            rawLine: trimmed,
            category,
            sku,
            name,
            colorName,
            quantity: Number.isFinite(quantity) ? quantity : 0,
            sellPriceThb: Number.isFinite(sellPrice) ? sellPrice : 0,
            parsedCostThb:
              isOwner &&
              parsedOptCost !== undefined &&
              Number.isFinite(parsedOptCost)
                ? parsedOptCost
                : isOwner &&
                    matchedProduct &&
                    matchedProduct.landedCostThb > 0
                  ? matchedProduct.landedCostThb
                  : undefined,
            matchedProduct,
            error: !sku ? "ไม่มีรหัสสินค้า" : undefined,
          });
          return;
        }

        const parsePlainQtyCol = (rawCol: string): number | null => {
          const cleaned = rawCol
            .trim()
            .replace(/^(?:จำนวน|ยอด)\s*[:：=]?\s*/i, "");
          if (!cleaned) return null;
          if (/^[+-]?\d+(?:,\d{3})*\s*(?:ใบ|ชิ้น|อัน|ตัว|คู่)?$/i.test(cleaned)) {
            const count = parseQuantityCount(cleaned);
            return Number.isFinite(count) && count > 0 ? count : null;
          }
          return null;
        };

        if (cols.length >= 2) {
          let rawCategory = "";
          let rawSku = "";
          let restCols: string[] = [];

          // Detect order of first 2 columns:
          // Primary format: (C) "ประเภท, รหัสสินค้า, จำนวน, ราคาขาย [, ทุน]" (e.g. "เป้สีหวาน, 3085, 10, 200, 85" or "เป้ 3D, 3085, 10, 200")
          // Also supports:
          //   (A0) "3085, 10 [, 200 [, 85]]" (SKU + plain quantity without color — uses currentCategory)
          //   (A)  "3085#, ดำ 10, ฟ้า 10" (SKU first, then colors directly — uses currentCategory)
          //   (A2) "3085# ดำ 10, ฟ้า 10" (SKU + first color before first comma)
          //   (A3) "เป้สีหวาน 3085#, ดำ 10, ฟ้า 10" or "เป้สีหวาน 3085, 10" (Category + SKU before first comma)
          //   (B)  "3085, เป้สีหวาน, 10 [, 200 [, 85]]" (SKU first, Category second)
          const col0IsSku = isSkuLike(cols[0]);
          const col1IsSku = isSkuLike(cols[1]);
          const col1IsColorQty = parseColorQtyField(cols[1]) !== null;
          const col1IsPlainQty = parsePlainQtyCol(cols[1]) !== null;
          const col1HasQtyUnit =
            /(?:ใบ|ชิ้น|อัน|ตัว|คู่)$|^(?:จำนวน|ยอด)/i.test(cols[1].trim());

          if (cols.length >= 3 && !col0IsSku && col1IsSku && !col1HasQtyUnit) {
            // Primary format: ประเภท, รหัสสินค้า, จำนวน [, ราคาขาย [, ทุน]]
            rawCategory = cols[0];
            rawSku = cols[1];
            restCols = cols.slice(2);
          } else if (col0IsSku && col1IsColorQty) {
            rawSku = cols[0];
            rawCategory = "";
            restCols = cols.slice(1);
          } else if (col0IsSku && col1IsPlainQty) {
            rawSku = cols[0];
            rawCategory = "";
            restCols = cols.slice(1);
          } else if (!col0IsSku && (col1IsColorQty || col1IsPlainQty)) {
            // Check "3085# ดำ 10, ฟ้า 10" or "3085 ดำ 10, ฟ้า 10"
            const skuThenColor = cols[0].match(
              /^(#?[A-Za-z0-9][A-Za-z0-9._\/-]*#?)\s+(.+)$/
            );
            // Check "เป้สีหวาน 3085#, ดำ 10, ฟ้า 10" or "เป้สีหวาน 3085, 10"
            const catThenSku = cols[0].match(
              /^(.+?)\s+(#?(?=[A-Za-z0-9._\/-]*\d)[A-Za-z0-9][A-Za-z0-9._\/-]*#?)$/
            );
            if (
              skuThenColor &&
              isSkuLike(skuThenColor[1]) &&
              parseColorQtyField(skuThenColor[2]) !== null
            ) {
              rawSku = skuThenColor[1];
              rawCategory = "";
              restCols = [skuThenColor[2], ...cols.slice(1)];
            } else if (catThenSku && isSkuLike(catThenSku[2])) {
              rawCategory = catThenSku[1];
              rawSku = catThenSku[2];
              restCols = cols.slice(1);
            } else if (cols.length >= 3) {
              rawCategory = cols[0];
              rawSku = cols[1];
              restCols = cols.slice(2);
            }
          } else if (cols.length >= 3 && col0IsSku && !col1IsSku) {
            rawSku = cols[0];
            rawCategory = cols[1];
            restCols = cols.slice(2);
          } else if (cols.length >= 3) {
            rawCategory = cols[0];
            rawSku = cols[1];
            restCols = cols.slice(2);
          }

          // Ignore optional placeholder cost column like "-" or "ไม่มี"
          while (
            restCols.length >= 2 &&
            /^[-–—]+$|^ไม่มี$/i.test(restCols[restCols.length - 1].trim())
          ) {
            restCols = restCols.slice(0, -1);
          }

          if (restCols.length > 0) {
            const cleanSku = cleanSkuToken(rawSku);
            const matchedProduct = cleanSku
              ? productBySku.get(normalizeSku(cleanSku))
              : undefined;
            const cleanedCategory = rawCategory
              .replace(/^(?:ประเภท|หมวดหมู่|หมวด)\s*[:：-]?\s*/i, "")
              .trim();
            const resolvedCategory =
              cleanedCategory ||
              matchedProduct?.category ||
              currentCategory ||
              "กระเป๋าแฟชั่น";
            if (cleanedCategory) {
              currentCategory = cleanedCategory;
            }
            const resolvedName =
              matchedProduct?.name || `${resolvedCategory} ${cleanSku}`;

            const prefixHasQtyOrColors = (sliceCols: string[]): boolean => {
              if (sliceCols.length === 0) return false;
              if (parseColorQtyField(sliceCols.join(", ")) !== null) return true;
              return sliceCols.length === 1 && parsePlainQtyCol(sliceCols[0]) !== null;
            };

            // Peel off optional trailing sell price & optional owner cost from restCols
            let end = restCols.length;
            let explicitCost: number | undefined;
            let sellPrice = NaN;

            if (end >= 2) {
              const lastCol = restCols[end - 1];
              const lastHasCostLabel =
                /^(?:ราคาทุน|ต้นทุน|ทุน)\s*[:：=]?\s*/i.test(lastCol);
              const inlineCostMatch = lastCol.match(
                /(?:ราคาทุน|ต้นทุน|ทุน)\s*[:：=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:฿|บาท)?/i
              );

              if (inlineCostMatch && !lastHasCostLabel) {
                // e.g. last col is "200฿ ทุน85"
                const parsedCost = parseNumericPrice(inlineCostMatch[1]);
                const sellPart = (
                  lastCol.slice(0, inlineCostMatch.index) +
                  " " +
                  lastCol.slice(
                    (inlineCostMatch.index ?? 0) + inlineCostMatch[0].length
                  )
                ).trim();
                const parsedSell = parsePurePriceCol(sellPart);
                if (Number.isFinite(parsedSell) && parsedSell >= 0) {
                  sellPrice = parsedSell;
                  if (isOwner && Number.isFinite(parsedCost) && parsedCost >= 0) {
                    explicitCost = parsedCost;
                  }
                  end -= 1;
                }
              } else if (lastHasCostLabel) {
                // e.g. last col is "ทุน85"
                const parsedCost = parsePurePriceCol(lastCol);
                if (Number.isFinite(parsedCost) && parsedCost >= 0) {
                  if (isOwner) explicitCost = parsedCost;
                  end -= 1;
                  if (end >= 2) {
                    const prevPrice = parsePurePriceCol(restCols[end - 1]);
                    if (
                      Number.isFinite(prevPrice) &&
                      prevPrice >= 0 &&
                      prefixHasQtyOrColors(restCols.slice(0, end - 1))
                    ) {
                      sellPrice = prevPrice;
                      end -= 1;
                    }
                  }
                }
              } else {
                const lastPrice = parsePurePriceCol(lastCol);
                if (Number.isFinite(lastPrice) && lastPrice >= 0) {
                  const prevPrice =
                    end >= 3 ? parsePurePriceCol(restCols[end - 2]) : NaN;
                  if (
                    end >= 3 &&
                    Number.isFinite(prevPrice) &&
                    prevPrice >= 0 &&
                    prefixHasQtyOrColors(restCols.slice(0, end - 2))
                  ) {
                    // Two trailing price columns: sellPrice, ownerCost
                    sellPrice = prevPrice;
                    if (isOwner) explicitCost = lastPrice;
                    end -= 2;
                  } else if (prefixHasQtyOrColors(restCols.slice(0, end - 1))) {
                    // One trailing price column: sellPrice
                    sellPrice = lastPrice;
                    end -= 1;
                  }
                }
              }
            }

            const colorQtyText = restCols.slice(0, end).join(", ");
            let colorPairs = parseColorQtyField(colorQtyText);

            if ((!colorPairs || colorPairs.length === 0) && end === 1) {
              const plainQty = parsePlainQtyCol(restCols[0]);
              if (plainQty !== null) {
                colorPairs = [{ colorName: "", quantity: plainQty }];
              }
            }

            if (!cleanSku) {
              rows.push({
                rowKey: `${idx + 1}-err`,
                lineNumber: idx + 1,
                rawLine: trimmed,
                category: resolvedCategory,
                sku: "",
                name: "",
                colorName: "",
                quantity: 0,
                sellPriceThb: 0,
                error: "ไม่พบรหัสสินค้า กรุณาระบุรหัส เช่น 3085 หรือ 3085#",
              });
              return;
            }

            if (!colorPairs || colorPairs.length === 0) {
              rows.push({
                rowKey: `${idx + 1}-err`,
                lineNumber: idx + 1,
                rawLine: trimmed,
                category: resolvedCategory,
                sku: cleanSku,
                name: resolvedName,
                colorName: colorQtyText,
                quantity: 0,
                sellPriceThb: Number.isFinite(sellPrice) ? sellPrice : 0,
                error:
                  "ไม่พบจำนวน ลองพิมพ์ เช่น เป้สีหวาน, 3085, 10, 200 หรือ เป้สีหวาน, 3085, 10, 200, 85",
              });
              return;
            }

            const finalSellPrice = Number.isFinite(sellPrice)
              ? sellPrice
              : matchedProduct?.sellPriceThb ?? 0;

            colorPairs.forEach((pair, pIdx) => {
              rows.push({
                rowKey: `${idx + 1}-${pIdx}`,
                lineNumber: idx + 1,
                rawLine: trimmed,
                category: resolvedCategory,
                sku: cleanSku,
                name: resolvedName,
                colorName: pair.colorName,
                quantity: pair.quantity,
                sellPriceThb: finalSellPrice,
                parsedCostThb:
                  isOwner && explicitCost !== undefined
                    ? explicitCost
                    : isOwner &&
                        matchedProduct &&
                        matchedProduct.landedCostThb > 0
                      ? matchedProduct.landedCostThb
                      : undefined,
                matchedProduct,
              });
            });
            return;
          }
        }

        // Fewer than 3 columns and not SKU + color
        rows.push({
          rowKey: `${idx + 1}-err`,
          lineNumber: idx + 1,
          rawLine: trimmed,
          category: cols[0] || currentCategory,
          sku: cols[1] || "",
          name: "",
          colorName: "",
          quantity: 0,
          sellPriceThb: 0,
          error:
            "ข้อมูลไม่ครบ ลองพิมพ์: ประเภท, รหัสสินค้า, จำนวน, ราคาขาย (เช่น เป้สีหวาน, 3085, 10, 200)",
        });
        return;
      }

      // 2. Also support natural 2-line style: "ประเภทกระเป๋าเป้สีหวาน" + "รหัส 3085 สีดำ10ใบ, ฟ้า5ใบ 200฿"
      const combinedCatMatch = workingLine.match(
        /^(?:ประเภท|หมวดหมู่|หมวด)\s*[:：-]?\s*(.+?)\s+(?=รหัส(?:สินค้า)?\s*[:：#-]?\s*\S)/i
      );
      if (combinedCatMatch) {
        const extractedCat = combinedCatMatch[1].trim();
        if (extractedCat) currentCategory = extractedCat;
        workingLine = workingLine.slice(combinedCatMatch[0].length).trim();
      }

      if (
        /^(?:ประเภท|หมวดหมู่|หมวด)/i.test(workingLine) &&
        !/รหัส/i.test(workingLine)
      ) {
        const extractedCat = workingLine
          .replace(/^(?:ประเภท|หมวดหมู่|หมวด)\s*[:：-]?\s*/i, "")
          .trim();
        if (extractedCat) {
          currentCategory = extractedCat;
        }
        return;
      }

      const looksLikeNaturalProduct =
        /^รหัส/i.test(workingLine) ||
        /[ก-๙a-zA-Z]\s*\d+\s*(?:ใบ|ชิ้น)/.test(workingLine) ||
        /^(?:#?[A-Za-z0-9][A-Za-z0-9._\/-]*#?)\s+\S/.test(workingLine) ||
        /^([ก-๙][ก-๙\s\/-]*?)\s+(#?(?=[A-Za-z0-9._\/-]*\d)[A-Za-z0-9][A-Za-z0-9._\/-]*#?)\s+\S/.test(
          workingLine
        );

      if (looksLikeNaturalProduct) {
        let rest = workingLine;
        let lineCategoryOverride = "";

        let explicitCost: number | undefined;
        const costMatch = rest.match(
          /(?:ราคาทุน|ต้นทุน|ทุน)\s*[:：=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:฿|บาท)?/i
        );
        if (costMatch) {
          const parsedCost = parseNumericPrice(costMatch[1]);
          if (isOwner && Number.isFinite(parsedCost) && parsedCost >= 0) {
            explicitCost = parsedCost;
          }
          rest = (
            rest.slice(0, costMatch.index) +
            " " +
            rest.slice((costMatch.index ?? 0) + costMatch[0].length)
          ).trim();
        }

        let sellPrice = NaN;
        const currencyPriceMatch = rest.match(
          /(?:ราคาขาย|ราคา)?\s*[:：=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:฿|บาท)/i
        );
        if (currencyPriceMatch) {
          sellPrice = parseNumericPrice(currencyPriceMatch[1]);
          rest = (
            rest.slice(0, currencyPriceMatch.index) +
            " " +
            rest.slice(
              (currencyPriceMatch.index ?? 0) + currencyPriceMatch[0].length
            )
          ).trim();
        } else {
          const labelledPriceMatch = rest.match(
            /(?:ราคาขาย|ราคา)\s*[:：=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/i
          );
          if (labelledPriceMatch) {
            sellPrice = parseNumericPrice(labelledPriceMatch[1]);
            rest = (
              rest.slice(0, labelledPriceMatch.index) +
              " " +
              rest.slice(
                (labelledPriceMatch.index ?? 0) + labelledPriceMatch[0].length
              )
            ).trim();
          } else if (/(?:ใบ|ชิ้น)/.test(rest)) {
            const trailingPriceMatch = rest.match(
              /(?:^|[\s,])(\d+(?:,\d{3})*(?:\.\d+)?)\s*$/
            );
            if (trailingPriceMatch) {
              sellPrice = parseNumericPrice(trailingPriceMatch[1]);
              rest = rest.slice(0, trailingPriceMatch.index).trim();
            }
          }
        }

        let sku = "";
        const skuAsciiMatch = rest.match(
          /^รหัส(?:สินค้า)?\s*[:：-]?\s*(#?[A-Za-z0-9][A-Za-z0-9._\/-]*#?)\s*(.*)$/i
        );
        if (skuAsciiMatch) {
          sku = cleanSkuToken(skuAsciiMatch[1]);
          rest = skuAsciiMatch[2].trim();
        } else {
          const skuAnyMatch = rest.match(
            /^รหัส(?:สินค้า)?\s*[:：-]?\s*(\S+)\s*(.*)$/i
          );
          if (skuAnyMatch) {
            sku = cleanSkuToken(skuAnyMatch[1]);
            rest = skuAnyMatch[2].trim();
          } else {
            const bareSkuMatch = rest.match(
              /^(#?[A-Za-z0-9][A-Za-z0-9._\/-]*#?)\s+(.+)$/
            );
            if (
              bareSkuMatch &&
              (/\d/.test(bareSkuMatch[1]) || /#/.test(bareSkuMatch[1]))
            ) {
              sku = cleanSkuToken(bareSkuMatch[1]);
              rest = bareSkuMatch[2].trim();
            } else {
              // Support "เป้สีหวาน 3085# ดำ 10 ฟ้า 10" or "เป้สีหวาน 3085 ดำ 10 ฟ้า 10" (without comma)
              const catThenSkuMatch = rest.match(
                /^([ก-๙][ก-๙\s\/-]*?)\s+(#?(?=[A-Za-z0-9._\/-]*\d)[A-Za-z0-9][A-Za-z0-9._\/-]*#?)\s+(.+)$/
              );
              if (catThenSkuMatch) {
                const candidateCat = catThenSkuMatch[1].trim();
                const candidateSku = cleanSkuToken(catThenSkuMatch[2]);
                const candidateRest = catThenSkuMatch[3].trim();
                const isKnownColor =
                  candidateCat.startsWith("สี") ||
                  PRESET_COLORS.some((c) => c.name === candidateCat);
                const skuLooksDistinct =
                  /#/.test(candidateSku) ||
                  /[A-Za-z._\/-]/.test(candidateSku) ||
                  candidateSku.length >= 3 ||
                  productBySku.has(normalizeSku(candidateSku));
                if (!isKnownColor && skuLooksDistinct) {
                  lineCategoryOverride = candidateCat;
                  currentCategory = candidateCat;
                  sku = candidateSku;
                  rest = candidateRest;
                }
              }
            }
          }
        }

        rest = rest.replace(/^[,;:]+\s*/, "").trim();

        // Peel optional trailing sell price (and optional owner cost)
        // Supports both color+qty prefixes AND plain qty prefixes (e.g. "เป้สีหวาน 3085 10 200" or "เป้สีหวาน 3085 10 200 85")
        const isPlainQtyText = (text: string): boolean => {
          const cleaned = text
            .trim()
            .replace(/^(?:จำนวน|ยอด)\s*[:：=]?\s*/i, "");
          if (!cleaned) return false;
          if (!/^\d+(?:,\d{3})*\s*(?:ใบ|ชิ้น|อัน|ตัว|คู่)?$/i.test(cleaned)) {
            return false;
          }
          const n = parseQuantityCount(cleaned);
          return Number.isFinite(n) && n > 0;
        };

        if (sku && !Number.isFinite(sellPrice)) {
          const twoTrailing = rest.match(
            /^(.+?)[,\s]+(\d+(?:\.\d+)?)\s*(?:฿|บาท)?[,\s]+(\d+(?:\.\d+)?)\s*(?:฿|บาท)?\s*$/i
          );
          if (
            twoTrailing &&
            (parseColorQtyField(twoTrailing[1]) !== null ||
              isPlainQtyText(twoTrailing[1]))
          ) {
            sellPrice = parseNumericPrice(twoTrailing[2]);
            if (isOwner && explicitCost === undefined) {
              explicitCost = parseNumericPrice(twoTrailing[3]);
            }
            rest = twoTrailing[1].trim();
          } else {
            const oneTrailing = rest.match(
              /^(.+?)[,\s]+(\d+(?:\.\d+)?)\s*(?:฿|บาท)?\s*$/i
            );
            if (
              oneTrailing &&
              (parseColorQtyField(oneTrailing[1]) !== null ||
                isPlainQtyText(oneTrailing[1]))
            ) {
              sellPrice = parseNumericPrice(oneTrailing[2]);
              rest = oneTrailing[1].trim();
            }
          }
        }

        const matchedProduct = sku
          ? productBySku.get(normalizeSku(sku))
          : undefined;
        const category =
          lineCategoryOverride ||
          currentCategory ||
          matchedProduct?.category ||
          "กระเป๋าแฟชั่น";
        const { pairs: extractedPairs, prefixName } =
          extractNaturalColorCounts(rest);
        let pairs = extractedPairs;

        // Also support color-less natural lines: e.g. "เป้สีหวาน 3085 10 200", "3085 10ใบ", "รหัส 3085 15"
        if (pairs.length === 0 && rest) {
          const cleanedQtyRest = rest
            .trim()
            .replace(/^(?:จำนวน|ยอด)\s*[:：=]?\s*/i, "");
          if (
            /^[+-]?\d+(?:,\d{3})*\s*(?:ใบ|ชิ้น|อัน|ตัว|คู่)?$/i.test(
              cleanedQtyRest
            )
          ) {
            const plainQty = parseQuantityCount(cleanedQtyRest);
            if (Number.isFinite(plainQty) && plainQty > 0) {
              pairs = [{ colorName: "", quantity: plainQty }];
            }
          }
        }

        if (!sku) {
          rows.push({
            rowKey: `${idx + 1}-err`,
            lineNumber: idx + 1,
            rawLine: trimmed,
            category,
            sku: "",
            name: "",
            colorName: "",
            quantity: 0,
            sellPriceThb: 0,
            error:
              "รูปแบบไม่ถูกต้อง ลองพิมพ์: ประเภท, รหัสสินค้า, จำนวน, ราคาขาย (เช่น เป้สีหวาน, 3085, 10, 200)",
          });
          return;
        }

        if (pairs.length === 0) {
          rows.push({
            rowKey: `${idx + 1}-err`,
            lineNumber: idx + 1,
            rawLine: trimmed,
            category,
            sku,
            name: matchedProduct?.name || `${category} ${sku}`,
            colorName: "",
            quantity: 0,
            sellPriceThb: Number.isFinite(sellPrice) ? sellPrice : 0,
            error:
              "ไม่พบจำนวน ลองพิมพ์ เช่น เป้สีหวาน, 3085, 10, 200 หรือ เป้สีหวาน 3085 10 200",
          });
          return;
        }

        const finalSellPrice = Number.isFinite(sellPrice)
          ? sellPrice
          : matchedProduct?.sellPriceThb ?? 0;
        const resolvedName =
          matchedProduct?.name ||
          (prefixName ? `${prefixName} ${sku}` : `${category} ${sku}`);

        pairs.forEach((pair, pIdx) => {
          rows.push({
            rowKey: `${idx + 1}-${pIdx}`,
            lineNumber: idx + 1,
            rawLine: trimmed,
            category,
            sku,
            name: resolvedName,
            colorName: pair.colorName,
            quantity: pair.quantity,
            sellPriceThb: finalSellPrice,
            parsedCostThb:
              isOwner && explicitCost !== undefined
                ? explicitCost
                : isOwner &&
                    matchedProduct &&
                    matchedProduct.landedCostThb > 0
                  ? matchedProduct.landedCostThb
                  : undefined,
            matchedProduct,
          });
        });
        return;
      }

      // 3. Plain category heading line without commas/numbers (e.g. "กระเป๋าเป้สีหวาน")
      if (!/\d/.test(workingLine)) {
        currentCategory = workingLine;
        return;
      }

      rows.push({
        rowKey: `${idx + 1}-err`,
        lineNumber: idx + 1,
        rawLine: trimmed,
        category: currentCategory,
        sku: "",
        name: "",
        colorName: "",
        quantity: 0,
        sellPriceThb: 0,
        error:
          "รูปแบบไม่ถูกต้อง กรุณาพิมพ์: ประเภท, รหัสสินค้า, จำนวน, ราคาขาย (เช่น เป้สีหวาน, 3085, 10, 200)",
      });
    });

    return rows;
  }, [pasteText, productBySku, isOwner, categoryOptions]);

  const validPasteRows = useMemo(
    () => parsedPasteRows.filter((r) => !r.error),
    [parsedPasteRows]
  );

  const getRowColor = (row: ParsedPasteRow): string => {
    const raw = pasteColorOverrides[row.rowKey];
    if (raw !== undefined) return raw.trim();
    return row.colorName;
  };

  const getRowColorHex = (row: ParsedPasteRow): string => {
    const colorName = getRowColor(row);
    if (!colorName) return "";
    const customHex = pasteColorHexOverrides[row.rowKey];
    if (customHex) return customHex;
    return resolveColorHex(colorName);
  };

  const getRowQty = (row: ParsedPasteRow): number => {
    const raw = pasteQtyOverrides[row.rowKey];
    if (raw !== undefined && raw.trim() !== "") {
      const n = Math.floor(Number(raw));
      return Number.isFinite(n) && n >= 0 ? n : row.quantity;
    }
    return row.quantity;
  };

  const getRowCost = (row: ParsedPasteRow): number | undefined => {
    if (!isOwner) return undefined;
    const raw = pasteCostOverrides[row.rowKey];
    if (raw !== undefined) {
      if (raw.trim() === "") return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    }
    return row.parsedCostThb;
  };

  const getRowSell = (row: ParsedPasteRow): number => {
    const raw = pasteSellOverrides[row.rowKey];
    if (raw !== undefined && raw.trim() !== "") {
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : row.sellPriceThb;
    }
    return row.sellPriceThb;
  };

  const pasteTotals = useMemo(() => {
    let totalUnits = 0;
    let totalCost = 0;
    const skuSet = new Set<string>();
    const existingSkuSet = new Set<string>();

    validPasteRows.forEach((row) => {
      const qty = getRowQty(row);
      totalUnits += qty;
      const key = normalizeSku(row.sku);
      if (key) {
        skuSet.add(key);
        if (row.matchedProduct) existingSkuSet.add(key);
      }
      if (isOwner) {
        const cost = getRowCost(row);
        if (cost !== undefined && cost > 0) {
          totalCost += qty * cost;
        }
      }
    });

    return {
      totalUnits,
      totalCost,
      skuCount: skuSet.size,
      existingCount: existingSkuSet.size,
      newCount: skuSet.size - existingSkuSet.size,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    validPasteRows,
    pasteQtyOverrides,
    pasteCostOverrides,
    isOwner,
  ]);

  const handleImageFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onNotify?.("รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG หรือ WebP)", "error");
      return;
    }
    setIsUploadingImage(true);
    try {
      const uploaded = await uploadPhoto(file, {
        folder: "receipts",
        maxDimension: 1200,
        maxFallbackChars: 135000,
      });
      setReceiptImageUrl(uploaded.url);
      onNotify?.("แนบรูปภาพหลักฐานเรียบร้อยแล้ว", "photo_camera");
    } catch {
      onNotify?.("อัปโหลดรูปภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง", "error");
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleScanBillFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setBillScanError("รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG หรือ WebP)");
      onNotify?.("รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG หรือ WebP)", "error");
      return;
    }

    setShowCameraScanner(false);
    setBillScanError(null);
    setIsScanningBill(true);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error("กรุณาเข้าสู่ระบบร้านค้าก่อนใช้งานสแกนบิลด้วย AI");
      }

      const [ocrDataUrl, uploadedPhoto] = await Promise.all([
        readImageAsDataUrl(file, 1600, 1_500_000),
        uploadPhoto(file, {
          folder: "receipts",
          maxDimension: 1200,
          maxFallbackChars: 135000,
        }).catch(() => null),
      ]);

      if (uploadedPhoto?.url) {
        setReceiptImageUrl(uploadedPhoto.url);
      }

      const response = await fetch("/api/scan-stock-bill", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          dataUrl: ocrDataUrl,
          roleMode: role,
          categories: categoryOptions.slice(0, 30),
          existingSkus: products.slice(0, 80).map((p) => ({
            sku: p.sku,
            name: p.name,
            category: p.category,
          })),
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        billNumber?: string;
        date?: string;
        paymentMethod?: string;
        currencyNote?: string;
        items?: Array<{
          sku: string;
          name: string;
          category: string;
          colorName: string;
          quantity: number;
          unitCostThb?: number;
          sellPriceThb: number;
        }>;
      };

      if (!response.ok || !data.ok || !Array.isArray(data.items) || data.items.length === 0) {
        throw new Error(
          data.error || "ไม่สามารถอ่านรายการสินค้าจากรูปบิลนี้ได้ กรุณาลองถ่ายให้ชัดขึ้น"
        );
      }

      if (data.date && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
        setReceiptDate(data.date);
      }
      if (data.billNumber && data.billNumber.trim()) {
        setBillNumber(data.billNumber.trim().slice(0, 64));
      }
      if (
        isOwner &&
        data.paymentMethod &&
        PAYMENT_METHODS.includes(data.paymentMethod as AccountingPaymentMethod)
      ) {
        setPaymentMethod(data.paymentMethod as AccountingPaymentMethod);
      }

      const scannedItems = data.items;
      let totalUnits = 0;
      let totalCost = 0;

      scannedItems.forEach((it) => {
        const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
        totalUnits += qty;
        if (isOwner && typeof it.unitCostThb === "number" && it.unitCostThb > 0) {
          totalCost += qty * it.unitCostThb;
        }
      });

      if (scannedItems.length === 1) {
        const item = scannedItems[0];
        const matched = productBySku.get(normalizeSku(item.sku));
        const resolvedCat =
          matched?.category || item.category || categoryOptions[0] || "กระเป๋าแฟชั่น";

        setSkuInput(matched?.sku || item.sku);
        setNameInput(matched?.name || item.name);
        if (categoryOptions.includes(resolvedCat)) {
          setCategoryInput(resolvedCat);
          setCustomCategoryInput("");
        } else {
          setCategoryInput("__custom__");
          setCustomCategoryInput(resolvedCat);
        }
        setColorInput(item.colorName || matched?.colors?.[0]?.name || "คละสี");
        setQuantityInput(String(Math.max(1, Math.round(Number(item.quantity) || 1))));

        if (isOwner) {
          if (typeof item.unitCostThb === "number" && item.unitCostThb > 0) {
            setUnitCostInput(String(item.unitCostThb));
          } else if (matched && matched.landedCostThb > 0) {
            setUnitCostInput(String(matched.landedCostThb));
          } else {
            setUnitCostInput("");
          }
        }

        const resolvedSell =
          item.sellPriceThb > 0
            ? item.sellPriceThb
            : matched?.sellPriceThb || 0;
        setSellPriceInput(resolvedSell > 0 ? String(resolvedSell) : "");
        setSingleError(null);
        setMode("single");
      } else {
        // Multi-item bill -> populate deterministic 6-7 col format into Quick Paste
        const sanitizeField = (val: string, fallback: string): string => {
          const clean = val.replace(/[,\t\r\n]+/g, " ").trim();
          return clean || fallback;
        };

        const formattedLines = scannedItems.map((item) => {
          const matched = productBySku.get(normalizeSku(item.sku));
          const cat = sanitizeField(
            matched?.category || item.category,
            categoryOptions[0] || "กระเป๋าแฟชั่น"
          );
          const sku = sanitizeField(matched?.sku || item.sku, "ITEM");
          const name = sanitizeField(matched?.name || item.name, `${cat} ${sku}`);
          const color =
            sanitizeField(item.colorName, "คละสี").replace(/\d+/g, "").trim() ||
            "คละสี";
          const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
          const sell =
            item.sellPriceThb > 0
              ? item.sellPriceThb
              : matched?.sellPriceThb || 0;
          const cost =
            isOwner && typeof item.unitCostThb === "number" && item.unitCostThb > 0
              ? item.unitCostThb
              : isOwner && matched && matched.landedCostThb > 0
                ? matched.landedCostThb
                : 0;

          if (isOwner && cost > 0) {
            return `${cat}, ${sku}, ${name}, ${color}, ${qty}, ${sell}, ${cost}`;
          }
          return `${cat}, ${sku}, ${name}, ${color}, ${qty}, ${sell}`;
        });

        setPasteText(formattedLines.join("\n"));
        setPasteColorOverrides({});
        setPasteColorHexOverrides({});
        setPasteQtyOverrides({});
        setPasteCostOverrides({});
        setPasteSellOverrides({});
        setPasteError(null);
        if (data.billNumber || data.date || uploadedPhoto?.url) {
          setShowPasteBillOptions(true);
        }
        setMode("quick_paste");
      }

      setBillScanSummary({
        itemCount: scannedItems.length,
        totalUnits,
        totalCost,
        currencyNote: data.currencyNote || undefined,
      });

      onNotify?.(
        `AI อ่านบิลสำเร็จ พบ ${scannedItems.length} รายการ (${totalUnits} ชิ้น) กรอกข้อมูลให้แล้ว`,
        "document_scanner"
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "เกิดข้อผิดพลาดในการสแกนบิลด้วย AI กรุณาลองใหม่อีกครั้ง";
      setBillScanError(msg);
      onNotify?.(msg, "error");
    } finally {
      setIsScanningBill(false);
    }
  };

  const handleSubmitSingle = (e: FormEvent) => {
    e.preventDefault();
    setSingleError(null);
    setAddedByError(null);

    const cleanAddedBy = addedByInput.trim().slice(0, 80);
    if (!cleanAddedBy) {
      setAddedByError("กรุณาระบุชื่อผู้เพิ่มสินค้า");
      setSingleError("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนบันทึก");
      addedByInputRef.current?.focus();
      return;
    }

    const cleanSku = skuInput.trim();
    const resolvedCategory =
      categoryInput === "__custom__"
        ? customCategoryInput.trim()
        : categoryInput.trim();
    const cleanName =
      nameInput.trim() ||
      matchedSingleProduct?.name ||
      (cleanSku ? `${resolvedCategory || "สินค้า"} ${cleanSku}` : "");
    const cleanColor = colorInput.trim();
    const sellPrice =
      Number(sellPriceInput) || matchedSingleProduct?.sellPriceThb || 0;

    if (!cleanSku) {
      setSingleError("กรุณากรอกรหัสสินค้า (SKU)");
      return;
    }
    if (!resolvedCategory) {
      setSingleError("กรุณาเลือกหรือระบุประเภท/หมวดหมู่สินค้า");
      return;
    }
    if (!Number.isFinite(singleQty) || singleQty <= 0) {
      setSingleError("กรุณาระบุจำนวนที่รับเข้าอย่างน้อย 1 ชิ้น");
      return;
    }
    if (isOwner && (!Number.isFinite(singleUnitCost) || singleUnitCost < 0)) {
      setSingleError("กรุณาระบุราคาต้นทุนต่อหน่วยที่ถูกต้อง");
      return;
    }

    const parsedCostForSubmit =
      isOwner && unitCostInput.trim() !== ""
        ? Number(singleUnitCost.toFixed(2))
        : undefined;

    onSubmitBatch({
      date: receiptDate || getTodayIso(),
      billNumber: billNumber.trim() || makeDefaultBillNumber(),
      recordedBy: cleanAddedBy,
      paymentMethod,
      receiptImageUrl: receiptImageUrl || undefined,
      items: [
        {
          sku: cleanSku,
          name: cleanName,
          category: resolvedCategory,
          colorName: cleanColor,
          colorHex: cleanColor ? resolveColorHex(cleanColor) : "",
          quantity: singleQty,
          unitCostThb: parsedCostForSubmit,
          sellPriceThb:
            sellPrice > 0
              ? Number(sellPrice.toFixed(2))
              : matchedSingleProduct?.sellPriceThb || 0,
        },
      ],
    });
    onClose();
  };

  const handleSubmitQuickPaste = () => {
    setPasteError(null);
    setAddedByError(null);

    const cleanAddedBy = addedByInput.trim().slice(0, 80);
    if (!cleanAddedBy) {
      setAddedByError("กรุณาระบุชื่อผู้เพิ่มสินค้า");
      setPasteError("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนนำเข้ารายการ");
      addedByInputRef.current?.focus();
      return;
    }

    if (validPasteRows.length === 0) {
      setPasteError(
        "ยังไม่มีรายการที่ถูกต้อง กรุณาวางในรูปแบบ: ประเภท, รหัสสินค้า, จำนวน, ราคาขาย (เช่น เป้สีหวาน, 3085, 10, 200)"
      );
      return;
    }

    const items: StockInItemInput[] = validPasteRows.map((row) => {
      const colorName = getRowColor(row);
      const qty = getRowQty(row);
      const sellPrice = getRowSell(row);
      const costPrice = getRowCost(row);

      return {
        sku: row.matchedProduct?.sku || row.sku,
        name: row.name,
        category: row.category,
        colorName,
        colorHex: getRowColorHex(row),
        quantity: qty,
        unitCostThb:
          isOwner && costPrice !== undefined
            ? Number(costPrice.toFixed(2))
            : undefined,
        sellPriceThb: Number(sellPrice.toFixed(2)),
      };
    });

    onSubmitBatch({
      date: receiptDate || getTodayIso(),
      billNumber: billNumber.trim() || makeDefaultBillNumber(),
      recordedBy: cleanAddedBy,
      paymentMethod,
      receiptImageUrl: receiptImageUrl || undefined,
      items,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-on-surface/50 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-surface-container-lowest rounded-t-3xl md:rounded-2xl shadow-2xl border border-outline-variant/40 max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-outline-variant/30 flex items-center justify-between gap-3 bg-surface-container-low/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[22px]">
                move_to_inbox
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="text-[16.5px] font-bold text-on-surface truncate">
                {mode === "quick_paste"
                  ? "วางรายการสินค้าด่วน"
                  : "รับสินค้าเข้าสต็อก (รับของเข้าคลัง)"}
              </h2>
              <p className="text-[12px] text-on-surface-variant truncate">
                {isOwner
                  ? "เพิ่มสต็อกเข้าคลังและบันทึกรายจ่ายค่าสินค้าลงหน้าบัญชีให้อัตโนมัติ"
                  : "เพิ่มสินค้าและจำนวนสต็อกเข้าคลังอย่างรวดเร็ว ซิงก์ทันทีทุกเครื่อง"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างรับสินค้าเข้าสต็อก"
            className="w-9 h-9 rounded-xl bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Hidden Image Upload Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            void handleImageFile(f);
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            void handleImageFile(f);
          }}
        />
        <input
          ref={aiScanFileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            void handleScanBillFile(f);
          }}
        />

        {/* Body */}
        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          {/* AI Camera Bill Scanner Card */}
          <div className="rounded-2xl bg-gradient-to-r from-primary-fixed/45 via-secondary-container/45 to-surface-container-low border border-primary/30 p-3.5 flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-primary text-on-primary flex items-center justify-center shrink-0 shadow-xs">
                  <span
                    className={`material-symbols-outlined text-[21px] ${
                      isScanningBill ? "animate-spin" : ""
                    }`}
                  >
                    {isScanningBill ? "progress_activity" : "document_scanner"}
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="text-[13.5px] font-bold text-on-surface">
                      สแกนบิลรับสินค้าด้วยกล้อง AI
                    </h3>
                    <span className="px-1.5 py-0.5 rounded-md bg-primary text-on-primary text-[10px] font-bold">
                      Gemini AI
                    </span>
                  </div>
                  <p className="text-[11.5px] text-on-surface-variant mt-0.5 leading-snug">
                    {isScanningBill
                      ? "กำลังให้ AI อ่านรายการสินค้า จำนวน และราคาจากรูปบิล กรุณารอสักครู่..."
                      : isOwner
                        ? "ถ่ายรูปหรือเลือกรูปบิล เพื่อให้ AI อ่านสินค้า จำนวน และต้นทุนลงฟอร์มให้อัตโนมัติ"
                        : "ถ่ายรูปหรือเลือกรูปบิล เพื่อให้ AI อ่านสินค้า สี และจำนวนลงฟอร์มให้อัตโนมัติ"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  disabled={isScanningBill}
                  onClick={() => setShowCameraScanner(true)}
                  className="h-9 px-3.5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[12.5px] font-semibold flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]">
                    photo_camera
                  </span>
                  <span>เปิดกล้องสแกนบิล</span>
                </button>
                <button
                  type="button"
                  disabled={isScanningBill}
                  onClick={() => aiScanFileInputRef.current?.click()}
                  className="h-9 px-3 rounded-xl bg-surface-container-lowest border border-outline-variant/60 hover:bg-surface-container text-on-surface text-[12.5px] font-semibold flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px] text-primary">
                    image_search
                  </span>
                  <span>เลือกรูปบิลให้ AI อ่าน</span>
                </button>
              </div>
            </div>

            {billScanError && (
              <div
                role="alert"
                className="rounded-xl bg-error-container text-on-error-container px-3 py-2 text-[12px] font-medium flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="material-symbols-outlined text-[17px] shrink-0">
                    error
                  </span>
                  <span>{billScanError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBillScanError(null)}
                  className="text-[11px] font-bold underline shrink-0 cursor-pointer"
                >
                  ปิด
                </button>
              </div>
            )}

            {billScanSummary && !isScanningBill && (
              <div className="rounded-xl bg-surface-container-lowest/90 border border-secondary/35 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {receiptImageUrl && (
                    <img
                      src={receiptImageUrl}
                      alt="บิลที่สแกน"
                      className="w-10 h-10 rounded-lg object-cover border border-outline-variant/45 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-[12px] font-bold text-on-surface flex items-center gap-1">
                      <span className="material-symbols-outlined text-[15px] text-secondary">
                        check_circle
                      </span>
                      <span>
                        AI กรอกข้อมูลจากบิลแล้ว: {billScanSummary.itemCount} รายการ (รวม{" "}
                        {billScanSummary.totalUnits.toLocaleString()} ชิ้น
                        {isOwner && billScanSummary.totalCost > 0
                          ? ` · ต้นทุนรวม ฿${billScanSummary.totalCost.toLocaleString("th-TH", { maximumFractionDigits: 2 })}`
                          : ""}
                        )
                      </span>
                    </p>
                    <p className="text-[11px] text-on-surface-variant truncate">
                      {billScanSummary.currencyNote
                        ? billScanSummary.currencyNote
                        : "กรุณาตรวจสอบความถูกต้องและระบุชื่อผู้รับของเข้าก่อนกดบันทึก"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowCameraScanner(true)}
                    className="h-8 px-2.5 rounded-lg bg-primary-fixed/65 text-on-primary-fixed hover:bg-primary-fixed text-[11.5px] font-semibold cursor-pointer"
                  >
                    สแกนใหม่
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillScanSummary(null)}
                    aria-label="ซ่อนแถบสรุปผลสแกน"
                    className="h-8 w-8 rounded-lg hover:bg-surface-container text-on-surface-variant flex items-center justify-center cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      close
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Mode Switcher Tabs */}
          <div
            role="tablist"
            className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-surface-container"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "single"}
              onClick={() => setMode("single")}
              className={`min-h-[42px] px-3 rounded-lg text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                mode === "single"
                  ? "bg-surface-container-lowest text-primary shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                add_box
              </span>
              <span>กรอกรับเข้าทีละรายการ</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "quick_paste"}
              onClick={() => setMode("quick_paste")}
              className={`min-h-[42px] px-3 rounded-lg text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                mode === "quick_paste"
                  ? "bg-surface-container-lowest text-primary shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                content_paste_go
              </span>
              <span>วางรายการสินค้าด่วน</span>
            </button>
          </div>

          {/* Mandatory Adder Name Field (Applies to both Single & Quick Paste) */}
          <div
            className={`rounded-xl border p-3 flex flex-col gap-1.5 transition-colors ${
              addedByError
                ? "bg-error-container/30 border-error/60"
                : "bg-primary-fixed/25 border-primary/30"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="stockin-added-by"
                className="text-[12.5px] font-bold text-on-surface flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[17px] text-primary">
                  person
                </span>
                <span>
                  ชื่อผู้เพิ่มสินค้า / ผู้รับของเข้า{" "}
                  <span className="text-error">*</span>
                </span>
              </label>
              <span className="text-[10.5px] font-semibold text-error">
                บังคับระบุ
              </span>
            </div>
            <input
              ref={addedByInputRef}
              id="stockin-added-by"
              type="text"
              required
              maxLength={80}
              value={addedByInput}
              onChange={(e) => {
                setAddedByInput(e.target.value);
                if (addedByError) setAddedByError(null);
                if (singleError) setSingleError(null);
                if (pasteError) setPasteError(null);
              }}
              placeholder="กรอกชื่อผู้เพิ่มสินค้า เช่น น้องแพร, พี่แอน, คุณธนวัฒน์"
              className={`h-10 px-3 rounded-lg bg-surface-container-lowest border text-[13.5px] text-on-surface focus:outline-none ${
                addedByError
                  ? "border-error focus:border-error"
                  : "border-outline-variant/60 focus:border-primary"
              }`}
            />
            {addedByError && (
              <p className="text-[11.5px] font-semibold text-error flex items-center gap-1">
                <span className="material-symbols-outlined text-[14px]">
                  error
                </span>
                <span>{addedByError}</span>
              </p>
            )}
          </div>

          {mode === "single" ? (
            /* --- TAB 1: SINGLE MANUAL STOCK-IN FORM --- */
            <form onSubmit={handleSubmitSingle} className="flex flex-col gap-3.5">
              {/* Bill Information Strip */}
              <div className="rounded-xl bg-surface-container-low/75 border border-outline-variant/40 p-3.5 flex flex-col gap-3">
                <div
                  className={`grid grid-cols-1 gap-3 ${
                    isOwner ? "sm:grid-cols-3" : "sm:grid-cols-2"
                  }`}
                >
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="stockin-date"
                      className="text-[11.5px] font-semibold text-on-surface-variant"
                    >
                      วันที่รับเข้า
                    </label>
                    <input
                      id="stockin-date"
                      type="date"
                      value={receiptDate}
                      onChange={(e) => setReceiptDate(e.target.value)}
                      className="h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="stockin-bill-no"
                      className="text-[11.5px] font-semibold text-on-surface-variant"
                    >
                      เลขที่บิล / เลขอ้างอิง
                    </label>
                    <input
                      id="stockin-bill-no"
                      type="text"
                      maxLength={64}
                      value={billNumber}
                      onChange={(e) => setBillNumber(e.target.value)}
                      placeholder="เช่น IN-20261128-01"
                      className="h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/55 text-[13px] font-mono text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>

                  {isOwner && (
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="stockin-payment"
                        className="text-[11.5px] font-semibold text-on-surface-variant"
                      >
                        ช่องทางชำระเงิน (สำหรับลงบัญชี)
                      </label>
                      <select
                        id="stockin-payment"
                        value={paymentMethod}
                        onChange={(e) =>
                          setPaymentMethod(
                            e.target.value as AccountingPaymentMethod
                          )
                        }
                        className="h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                      >
                        {PAYMENT_METHODS.map((pm) => (
                          <option key={pm} value={pm}>
                            {pm}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Manual Bill / Product Evidence Photo Attachment (NO AI) */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2.5 border-t border-outline-variant/30">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {receiptImageUrl ? (
                      <img
                        src={receiptImageUrl}
                        alt="รูปบิลหลักฐาน"
                        className="w-11 h-11 rounded-lg object-cover border border-outline-variant/50 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-surface-container flex items-center justify-center text-on-surface-variant shrink-0">
                        <span className="material-symbols-outlined text-[20px]">
                          receipt_long
                        </span>
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-semibold text-on-surface truncate">
                        {receiptImageUrl
                          ? "แนบรูปภาพบิล/สินค้าเรียบร้อยแล้ว"
                          : "แนบรูปภาพบิลหรือรูปสินค้า (ไม่บังคับ)"}
                      </p>
                      <p className="text-[11px] text-on-surface-variant truncate">
                        เก็บไว้เป็นหลักฐานประกอบบิล (หากต้องการให้ AI อ่านรายการ กดปุ่มสแกนบิลด้านบน)
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    <button
                      type="button"
                      disabled={isUploadingImage}
                      onClick={() => cameraInputRef.current?.click()}
                      className="h-9 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/55 hover:bg-surface-container text-on-surface text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <span className="material-symbols-outlined text-[16px] text-primary">
                        photo_camera
                      </span>
                      <span>ถ่ายรูป</span>
                    </button>
                    <button
                      type="button"
                      disabled={isUploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/55 hover:bg-surface-container text-on-surface text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <span className="material-symbols-outlined text-[16px] text-secondary">
                        upload_file
                      </span>
                      <span>
                        {isUploadingImage ? "กำลังอัปโหลด..." : "เลือกรูปบิล"}
                      </span>
                    </button>
                    {receiptImageUrl && (
                      <button
                        type="button"
                        onClick={() => setReceiptImageUrl("")}
                        className="h-9 px-2.5 rounded-lg bg-error-container/50 text-error hover:bg-error hover:text-on-error text-[12px] font-semibold cursor-pointer"
                      >
                        ลบรูป
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* SKU Input with Auto-lookup */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="stockin-sku"
                      className="text-[12px] font-semibold text-on-surface"
                    >
                      รหัสสินค้า (SKU) <span className="text-error">*</span>
                    </label>
                    {skuInput.trim() && (
                      <span
                        className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md ${
                          matchedSingleProduct
                            ? "bg-secondary-container text-on-secondary-container"
                            : "bg-primary-fixed text-on-primary-fixed"
                        }`}
                      >
                        {matchedSingleProduct
                          ? `พบในคลังแล้ว · เดิม ${matchedSingleProduct.stock} ชิ้น`
                          : "รหัสใหม่ · สร้างสินค้าใหม่"}
                      </span>
                    )}
                  </div>
                  <input
                    id="stockin-sku"
                    type="text"
                    list="existing-sku-list"
                    required
                    value={skuInput}
                    onChange={(e) => handleSkuChange(e.target.value)}
                    placeholder="พิมพ์รหัสสินค้า เช่น 70959-EC"
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[13.5px] font-mono text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                  <datalist id="existing-sku-list">
                    {products.map((p) => (
                      <option key={p.id} value={p.sku}>
                        {p.name} ({p.category})
                      </option>
                    ))}
                  </datalist>
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="stockin-name"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    ชื่อสินค้า{" "}
                    <span className="text-[11px] font-normal text-on-surface-variant">
                      (ไม่บังคับ · เว้นว่างได้)
                    </span>
                  </label>
                  <input
                    id="stockin-name"
                    type="text"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="เว้นว่างได้ ระบบตั้งชื่อจากประเภท + รหัสให้อัตโนมัติ"
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[13.5px] text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                </div>
              </div>

              {/* Category + Color (Optional) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="stockin-category"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    ประเภท / หมวดหมู่ <span className="text-error">*</span>
                  </label>
                  <select
                    id="stockin-category"
                    value={categoryInput}
                    onChange={(e) => setCategoryInput(e.target.value)}
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  >
                    {categoryOptions.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                    <option value="__custom__">+ ระบุหมวดหมู่ใหม่เอง...</option>
                  </select>
                  {categoryInput === "__custom__" && (
                    <input
                      type="text"
                      value={customCategoryInput}
                      onChange={(e) => setCustomCategoryInput(e.target.value)}
                      placeholder="พิมพ์ชื่อหมวดหมู่ใหม่"
                      className="mt-1 h-9 px-3 rounded-lg bg-surface-container-lowest border border-primary/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                    />
                  )}
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="stockin-color"
                      className="text-[12px] font-semibold text-on-surface"
                    >
                      สีสินค้า{" "}
                      <span className="text-[11px] font-normal text-on-surface-variant">
                        (ไม่บังคับ · ใส่ทีหลังได้)
                      </span>
                    </label>
                    {colorInput.trim() && (
                      <button
                        type="button"
                        onClick={() => setColorInput("")}
                        className="text-[11px] font-semibold text-on-surface-variant hover:text-error cursor-pointer"
                      >
                        ไม่ระบุสี
                      </button>
                    )}
                  </div>
                  <input
                    id="stockin-color"
                    type="text"
                    value={colorInput}
                    onChange={(e) => setColorInput(e.target.value)}
                    placeholder="เว้นว่างได้ (เพิ่มสีทีหลังในคลังสินค้า)"
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[13.5px] text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    <button
                      type="button"
                      onClick={() => setColorInput("")}
                      className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                        colorInput.trim() === ""
                          ? "bg-primary text-on-primary border-primary"
                          : "bg-surface-container-low text-on-surface-variant border-outline-variant/45 hover:bg-surface-container"
                      }`}
                    >
                      <span>ไม่ระบุสี</span>
                    </button>
                    {(matchedSingleProduct?.colors &&
                    matchedSingleProduct.colors.length > 0
                      ? [
                          ...matchedSingleProduct.colors.map((c) => ({
                            name: c.name,
                            hex: c.hex,
                            stock: c.stock,
                          })),
                          ...PRESET_COLORS.filter(
                            (pc) =>
                              !matchedSingleProduct.colors?.some(
                                (mc) => mc.name === pc.name
                              )
                          ).slice(0, 4),
                        ]
                      : PRESET_COLORS.slice(0, 6)
                    ).map((c) => {
                      const active = colorInput.trim() === c.name;
                      return (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() =>
                            setColorInput(active ? "" : c.name)
                          }
                          className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                            active
                              ? "bg-primary text-on-primary border-primary"
                              : "bg-surface-container-low text-on-surface-variant border-outline-variant/45 hover:bg-surface-container"
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0"
                            style={{ backgroundColor: c.hex }}
                          />
                          <span>
                            {c.name}
                            {"stock" in c && typeof c.stock === "number"
                              ? ` (${c.stock})`
                              : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Quantity + (Owner-only Unit Cost) + Sell Price (Optional) */}
              <div
                className={`grid grid-cols-1 gap-3 ${
                  isOwner ? "sm:grid-cols-3" : "sm:grid-cols-2"
                }`}
              >
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="stockin-qty"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    จำนวนที่รับเข้า (ชิ้น/ใบ){" "}
                    <span className="text-error">*</span>
                  </label>
                  <input
                    id="stockin-qty"
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={quantityInput}
                    onChange={(e) => setQuantityInput(e.target.value)}
                    placeholder="เช่น 55"
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[14px] font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                </div>

                {isOwner && (
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="stockin-cost"
                      className="text-[12px] font-semibold text-on-surface"
                    >
                      ราคาต้นทุนต่อหน่วย{" "}
                      <span className="text-[11px] font-normal text-on-surface-variant">
                        (ไม่บังคับ)
                      </span>
                    </label>
                    <input
                      id="stockin-cost"
                      type="number"
                      min="0"
                      step="0.01"
                      value={unitCostInput}
                      onChange={(e) => setUnitCostInput(e.target.value)}
                      placeholder="เช่น 65"
                      className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[14px] font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                    />
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="stockin-sell"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    ราคาขายส่ง / หน้าร้าน{" "}
                    <span className="text-[11px] font-normal text-on-surface-variant">
                      (ไม่บังคับ)
                    </span>
                  </label>
                  <input
                    id="stockin-sell"
                    type="number"
                    min="0"
                    step="1"
                    value={sellPriceInput}
                    onChange={(e) => setSellPriceInput(e.target.value)}
                    placeholder={
                      isOwner && singleUnitCost > 0
                        ? `แนะนำ ${Math.ceil(singleUnitCost * 2)}`
                        : "เว้นว่างได้ ใส่ทีหลังได้"
                    }
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[14px] font-bold text-primary tabular-nums focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                </div>
              </div>

              {/* Owner-only Auto-Calculated Total Cost Summary Box */}
              {isOwner && (
                <div className="rounded-xl bg-primary-fixed/40 border border-primary/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-[12.5px] font-bold text-on-primary-fixed flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[18px]">
                        calculate
                      </span>
                      <span>ยอดรวมต้นทุนรับเข้า (คำนวณอัตโนมัติ)</span>
                    </p>
                    <p className="text-[11px] text-on-surface-variant mt-0.5">
                      ระบบจะเพิ่มสต็อก +{singleQty.toLocaleString()} ชิ้น และส่งยอดนี้เป็นรายจ่ายหมวด &quot;ค่าสินค้าเข้าสต็อก&quot; ในหน้าบัญชีทันที
                    </p>
                  </div>
                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-[22px] font-bold text-primary tabular-nums leading-tight">
                      ฿
                      {singleTotalCost.toLocaleString("th-TH", {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 2,
                      })}
                    </p>
                    <p className="text-[11px] text-on-surface-variant tabular-nums">
                      {singleQty.toLocaleString()} ชิ้น × ฿
                      {singleUnitCost.toLocaleString("th-TH", {
                        maximumFractionDigits: 2,
                      })}
                    </p>
                  </div>
                </div>
              )}

              {singleError && (
                <div
                  role="alert"
                  className="rounded-xl bg-error-container text-on-error-container px-3.5 py-2.5 text-[12.5px] font-medium flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    error
                  </span>
                  <span>{singleError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-surface-container">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 px-4 rounded-xl bg-surface-container text-on-surface-variant hover:text-on-surface text-[13px] font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[19px]">
                    check_circle
                  </span>
                  <span>
                    {isOwner
                      ? "บันทึกรับเข้าสต็อก & ลงบัญชี"
                      : "บันทึกรับเข้าสต็อก"}
                  </span>
                </button>
              </div>
            </form>
          ) : (
            /* --- TAB 2: ULTRA-SIMPLE QUICK PASTE --- */
            <div className="flex flex-col gap-3.5">
              {/* Simple Format Hint */}
              <div className="rounded-xl bg-secondary-container/45 border border-secondary/30 p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-bold text-on-secondary-container">
                    {isOwner
                      ? "กรอกแค่ ประเภท, รหัสสินค้า, จำนวน, ราคาขาย, ทุน (ทุนมีหรือไม่มีก็ได้ · ไม่จำเป็นกรอกสี)"
                      : "กรอกแค่ ประเภท, รหัสสินค้า, จำนวน, ราคาขาย (ไม่จำเป็นกรอกสี)"}
                  </p>
                  <div className="mt-1.5 rounded-lg bg-surface-container-lowest/80 border border-outline-variant/35 px-2.5 py-2 text-[12px] font-mono text-on-surface leading-relaxed">
                    <div>
                      เป้สีหวาน, 3085, 10, 200{isOwner ? ", 85" : ""}
                    </div>
                    <div>กระเป๋าแฟชั่น, 3086, 15, 250</div>
                  </div>
                  <p className="text-[11px] text-on-surface-variant mt-1">
                    คั่นด้วย{" "}
                    <span className="font-mono font-semibold text-on-surface">
                      ,
                    </span>{" "}
                    หรือเว้นวรรค หรือก๊อปวางจาก Excel/Google Sheets ได้เลย ·
                    ไม่ต้องใส่สี (ค่อยเพิ่มสีทีหลังในหน้าคลังสินค้าได้)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPasteText(
                      isOwner
                        ? QUICK_PASTE_SAMPLE_OWNER
                        : QUICK_PASTE_SAMPLE_STAFF
                    );
                    setPasteColorOverrides({});
                    setPasteColorHexOverrides({});
                    setPasteQtyOverrides({});
                    setPasteCostOverrides({});
                    setPasteSellOverrides({});
                    setPasteError(null);
                  }}
                  className="h-8 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-primary hover:bg-primary-fixed/40 text-[11.5px] font-semibold shrink-0 cursor-pointer whitespace-nowrap"
                >
                  วางตัวอย่าง
                </button>
              </div>

              {/* Textarea */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label
                    htmlFor="stockin-quick-paste"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    {isOwner
                      ? "กรอกหรือวางรายการสินค้า (ประเภท, รหัสสินค้า, จำนวน, ราคาขาย, ทุน)"
                      : "กรอกหรือวางรายการสินค้า (ประเภท, รหัสสินค้า, จำนวน, ราคาขาย)"}
                  </label>
                  {pasteText && (
                    <button
                      type="button"
                      onClick={() => {
                        setPasteText("");
                        setPasteColorOverrides({});
                        setPasteColorHexOverrides({});
                        setPasteQtyOverrides({});
                        setPasteCostOverrides({});
                        setPasteSellOverrides({});
                        setPasteError(null);
                      }}
                      className="text-[11.5px] font-semibold text-error hover:underline cursor-pointer"
                    >
                      ล้าง
                    </button>
                  )}
                </div>
                <textarea
                  id="stockin-quick-paste"
                  rows={5}
                  value={pasteText}
                  onChange={(e) => {
                    setPasteText(e.target.value);
                    setPasteError(null);
                  }}
                  placeholder={
                    isOwner
                      ? QUICK_PASTE_SAMPLE_OWNER
                      : QUICK_PASTE_SAMPLE_STAFF
                  }
                  className="w-full p-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13px] font-mono text-on-surface placeholder:text-on-surface-variant/55 focus:outline-none focus:border-primary focus:bg-surface-container-lowest resize-y"
                />
              </div>

              {/* Parsed Preview Table */}
              {parsedPasteRows.length > 0 && (() => {
                const anyRowHasColor = validPasteRows.some((r) =>
                  Boolean(getRowColor(r))
                );
                const shouldShowPasteColorColumn =
                  showPasteColorColumn || anyRowHasColor;
                const pasteErrorColSpan =
                  (isOwner ? 5 : 4) + (shouldShowPasteColorColumn ? 1 : 0);

                return (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div>
                        <p className="text-[12.5px] font-bold text-on-surface">
                          ตรวจสอบรายการ ({validPasteRows.length}/
                          {parsedPasteRows.length} รายการพร้อมนำเข้า)
                        </p>
                        <p className="text-[11px] text-on-surface-variant">
                          {shouldShowPasteColorColumn
                            ? "คลิกแก้ไขชื่อสี จุดสี จำนวน หรือราคาในตารางก่อนนำเข้าได้ทันที"
                            : "คลิกแก้ไขจำนวนหรือราคาในตารางก่อนนำเข้าได้ทันที (ไม่จำเป็นต้องกรอกสี)"}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 text-[11.5px] tabular-nums flex-wrap">
                        {!anyRowHasColor && (
                          <button
                            type="button"
                            onClick={() =>
                              setShowPasteColorColumn((prev) => !prev)
                            }
                            className="h-7 px-2.5 rounded-lg border border-outline-variant/55 bg-surface-container-lowest text-on-surface-variant hover:text-primary hover:border-primary/40 text-[11px] font-semibold cursor-pointer"
                          >
                            {showPasteColorColumn
                              ? "ซ่อนช่องสี"
                              : "+ ระบุสี (ไม่บังคับ)"}
                          </button>
                        )}
                        {pasteTotals.existingCount > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-secondary-container text-on-secondary-container font-semibold">
                            เพิ่มสต็อกเดิม {pasteTotals.existingCount}
                          </span>
                        )}
                        {pasteTotals.newCount > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-primary-fixed text-on-primary-fixed font-semibold">
                            สร้างใหม่ {pasteTotals.newCount}
                          </span>
                        )}
                      </div>
                    </div>

                    {shouldShowPasteColorColumn && (
                      <datalist id="quick-paste-color-presets">
                        {PRESET_COLORS.map((c) => (
                          <option key={c.name} value={c.name} />
                        ))}
                      </datalist>
                    )}

                    <div className="border border-outline-variant/45 rounded-xl overflow-hidden bg-surface-container-lowest">
                      <div className="overflow-x-auto max-h-64">
                        <table
                          className={`w-full text-left border-collapse text-[12px] ${
                            shouldShowPasteColorColumn
                              ? "min-w-[620px]"
                              : "min-w-[480px]"
                          }`}
                        >
                          <thead className="sticky top-0 bg-surface-container-low border-b border-outline-variant/40 text-[11px] font-semibold text-on-surface-variant">
                            <tr>
                              <th className="py-2 px-3">สถานะ</th>
                              <th className="py-2 px-2.5">ประเภท</th>
                              <th className="py-2 px-2.5">รหัสสินค้า</th>
                              {shouldShowPasteColorColumn && (
                                <th className="py-2 px-2.5">
                                  สี (ไม่บังคับ)
                                </th>
                              )}
                              <th className="py-2 px-2.5 text-right">
                                จำนวน (ใบ)
                              </th>
                              <th className="py-2 px-2.5 text-right">
                                ราคาขาย (฿)
                              </th>
                              {isOwner && (
                                <th className="py-2 px-3 text-right">
                                  ทุน (฿ · ไม่บังคับ)
                                </th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-surface-container">
                            {parsedPasteRows.map((row) => {
                              if (row.error) {
                                return (
                                  <tr
                                    key={row.rowKey}
                                    className="bg-error-container/35 text-error"
                                  >
                                    <td className="py-2 px-3 font-bold whitespace-nowrap">
                                      บรรทัด {row.lineNumber}
                                    </td>
                                    <td
                                      colSpan={pasteErrorColSpan}
                                      className="py-2 px-2.5"
                                    >
                                      <span className="font-semibold">
                                        {row.error}
                                      </span>{" "}
                                      <span className="font-mono text-[11px] opacity-80">
                                        ({row.rawLine})
                                      </span>
                                    </td>
                                  </tr>
                                );
                              }

                              const colorVal =
                                pasteColorOverrides[row.rowKey] ??
                                row.colorName;
                              const colorHexVal =
                                pasteColorHexOverrides[row.rowKey] ??
                                resolveColorHex(colorVal);
                              const qtyVal =
                                pasteQtyOverrides[row.rowKey] ??
                                String(row.quantity);
                              const costVal =
                                pasteCostOverrides[row.rowKey] ??
                                (row.parsedCostThb !== undefined
                                  ? String(row.parsedCostThb)
                                  : "");
                              const sellVal =
                                pasteSellOverrides[row.rowKey] ??
                                String(row.sellPriceThb);

                              return (
                                <tr
                                  key={row.rowKey}
                                  className="hover:bg-surface-container-low/50"
                                >
                                  <td className="py-2 px-3 whitespace-nowrap">
                                    <span
                                      className={`px-1.5 py-0.5 rounded-md text-[10.5px] font-bold ${
                                        row.matchedProduct
                                          ? "bg-secondary-container text-on-secondary-container"
                                          : "bg-primary-fixed text-on-primary-fixed"
                                      }`}
                                    >
                                      {row.matchedProduct ? "มีเดิม" : "ใหม่"}
                                    </span>
                                  </td>
                                  <td className="py-2 px-2.5 text-on-surface-variant whitespace-nowrap">
                                    {row.category}
                                  </td>
                                  <td className="py-2 px-2.5 font-mono font-semibold text-on-surface whitespace-nowrap">
                                    {row.sku}
                                  </td>
                                  {shouldShowPasteColorColumn && (
                                    <td className="py-2 px-2.5 whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1.5">
                                        {colorVal.trim() ? (
                                          <label
                                            title="เปลี่ยนเฉดสี"
                                            className="relative w-5 h-5 rounded-full border border-black/20 shrink-0 cursor-pointer overflow-hidden shadow-xs"
                                            style={{
                                              backgroundColor: colorHexVal,
                                            }}
                                          >
                                            <input
                                              type="color"
                                              aria-label={`เฉดสี ${row.sku}`}
                                              value={colorHexVal}
                                              onChange={(e) =>
                                                setPasteColorHexOverrides(
                                                  (prev) => ({
                                                    ...prev,
                                                    [row.rowKey]:
                                                      e.target.value,
                                                  })
                                                )
                                              }
                                              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                            />
                                          </label>
                                        ) : (
                                          <span
                                            title="ยังไม่ระบุสี"
                                            className="w-5 h-5 rounded-full border border-dashed border-outline-variant bg-surface-container-low shrink-0"
                                          />
                                        )}
                                        <input
                                          type="text"
                                          list="quick-paste-color-presets"
                                          placeholder="ไม่ระบุสี (ใส่ทีหลัง)"
                                          aria-label={`ชื่อสี ${row.sku}`}
                                          value={colorVal}
                                          onChange={(e) => {
                                            const nextName = e.target.value;
                                            setPasteColorOverrides((prev) => ({
                                              ...prev,
                                              [row.rowKey]: nextName,
                                            }));
                                          }}
                                          className="w-28 sm:w-36 h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/65 text-[12px] font-semibold text-on-surface placeholder:font-normal placeholder:text-on-surface-variant/70 focus:outline-none focus:border-primary"
                                        />
                                      </div>
                                    </td>
                                  )}
                                  <td className="py-2 px-2.5 text-right whitespace-nowrap">
                                    <input
                                      type="number"
                                      min="1"
                                      step="1"
                                      aria-label={`จำนวนใบ ${row.sku}`}
                                      value={qtyVal}
                                      onChange={(e) =>
                                        setPasteQtyOverrides((prev) => ({
                                          ...prev,
                                          [row.rowKey]: e.target.value,
                                        }))
                                      }
                                      className="w-16 h-7 px-2 text-right rounded-md bg-surface-container-low border border-outline-variant/45 text-[12px] font-bold text-secondary tabular-nums focus:outline-none focus:border-primary"
                                    />
                                  </td>
                                  <td className="py-2 px-2.5 text-right whitespace-nowrap">
                                    <input
                                      type="number"
                                      min="0"
                                      step="1"
                                      aria-label={`ราคาขาย ${row.sku}`}
                                      value={sellVal}
                                      onChange={(e) =>
                                        setPasteSellOverrides((prev) => ({
                                          ...prev,
                                          [row.rowKey]: e.target.value,
                                        }))
                                      }
                                      className="w-20 h-7 px-2 text-right rounded-md bg-surface-container-low border border-outline-variant/45 text-[12px] font-bold text-primary tabular-nums focus:outline-none focus:border-primary"
                                    />
                                  </td>
                                  {isOwner && (
                                    <td className="py-2 px-3 text-right whitespace-nowrap">
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        placeholder="ไม่ระบุ"
                                        aria-label={`ราคาทุนต่อหน่วย ${row.sku}`}
                                        value={costVal}
                                        onChange={(e) =>
                                          setPasteCostOverrides((prev) => ({
                                            ...prev,
                                            [row.rowKey]: e.target.value,
                                          }))
                                        }
                                        className="w-20 h-7 px-2 text-right rounded-md bg-surface-container-low border border-outline-variant/45 text-[12px] font-semibold text-on-surface placeholder:font-normal placeholder:text-on-surface-variant/60 tabular-nums focus:outline-none focus:border-primary"
                                      />
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Optional Collapsible Bill Info & Photo Attachment */}
              <div className="rounded-xl border border-outline-variant/35 bg-surface-container-low/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowPasteBillOptions((prev) => !prev)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-[12px] font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[16px]">
                      receipt_long
                    </span>
                    <span>
                      ข้อมูลบิล / แนบรูปหลักฐาน (ไม่บังคับ · {billNumber})
                    </span>
                  </span>
                  <span className="material-symbols-outlined text-[18px]">
                    {showPasteBillOptions ? "expand_less" : "expand_more"}
                  </span>
                </button>
                {showPasteBillOptions && (
                  <div className="px-3.5 pb-3.5 pt-1 border-t border-outline-variant/25 flex flex-col gap-2.5">
                    <div
                      className={`grid grid-cols-1 gap-2.5 ${
                        isOwner ? "sm:grid-cols-3" : "sm:grid-cols-2"
                      }`}
                    >
                      <input
                        type="date"
                        value={receiptDate}
                        onChange={(e) => setReceiptDate(e.target.value)}
                        className="h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[12.5px] text-on-surface"
                      />
                      <input
                        type="text"
                        maxLength={64}
                        value={billNumber}
                        onChange={(e) => setBillNumber(e.target.value)}
                        placeholder="เลขที่บิล"
                        className="h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[12.5px] font-mono text-on-surface"
                      />
                      {isOwner && (
                        <select
                          value={paymentMethod}
                          onChange={(e) =>
                            setPaymentMethod(
                              e.target.value as AccountingPaymentMethod
                            )
                          }
                          className="h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[12.5px] text-on-surface"
                        >
                          {PAYMENT_METHODS.map((pm) => (
                            <option key={pm} value={pm}>
                              {pm}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={isUploadingImage}
                        onClick={() => cameraInputRef.current?.click()}
                        className="h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[11.5px] font-semibold text-on-surface flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px] text-primary">
                          photo_camera
                        </span>
                        <span>ถ่ายรูปบิล</span>
                      </button>
                      <button
                        type="button"
                        disabled={isUploadingImage}
                        onClick={() => fileInputRef.current?.click()}
                        className="h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[11.5px] font-semibold text-on-surface flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px] text-secondary">
                          upload_file
                        </span>
                        <span>
                          {isUploadingImage
                            ? "กำลังอัปโหลด..."
                            : receiptImageUrl
                              ? "เปลี่ยนรูปบิล"
                              : "แนบรูปบิล"}
                        </span>
                      </button>
                      {receiptImageUrl && (
                        <button
                          type="button"
                          onClick={() => setReceiptImageUrl("")}
                          className="h-8 px-2 rounded-lg text-[11.5px] font-semibold text-error cursor-pointer"
                        >
                          ลบรูป
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Batch Summary Bar */}
              {validPasteRows.length > 0 && (
                <div className="rounded-xl bg-primary-fixed/40 border border-primary/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-[12.5px] font-bold text-on-primary-fixed">
                      พร้อมนำเข้า {pasteTotals.skuCount} รุ่น ({validPasteRows.length} รายการ · รวม +
                      {pasteTotals.totalUnits.toLocaleString()} ใบ)
                    </p>
                    <p className="text-[11px] text-on-surface-variant mt-0.5">
                      {isOwner
                        ? pasteTotals.totalCost > 0
                          ? "ระบบจะเพิ่มสต็อกเข้าคลัง (และแยกตามสีหากระบุ) พร้อมบันทึกรายจ่ายลงบัญชีอัตโนมัติ"
                          : "ระบบจะเพิ่มสต็อกเข้าคลังทันที (สามารถกดเพิ่มสีและรูปสินค้าทีหลังได้ทุกเมื่อ)"
                        : "กดยืนยันเพื่อเพิ่มสต็อกเข้าคลังทันที (สามารถกดเพิ่มสีและรูปสินค้าทีหลังได้ทุกเมื่อ)"}
                    </p>
                  </div>
                  {isOwner && (
                    <div className="text-left sm:text-right shrink-0">
                      <p className="text-[11px] text-on-surface-variant">
                        ยอดรวมต้นทุนลงบัญชี
                      </p>
                      <p className="text-[20px] font-bold text-primary tabular-nums leading-tight">
                        ฿
                        {pasteTotals.totalCost.toLocaleString("th-TH", {
                          minimumFractionDigits: 0,
                          maximumFractionDigits: 2,
                        })}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {pasteError && (
                <div
                  role="alert"
                  className="rounded-xl bg-error-container text-on-error-container px-3.5 py-2.5 text-[12.5px] font-medium flex items-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    error
                  </span>
                  <span>{pasteError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-surface-container">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 px-4 rounded-xl bg-surface-container text-on-surface-variant hover:text-on-surface text-[13px] font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={validPasteRows.length === 0}
                  onClick={handleSubmitQuickPaste}
                  className="h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[19px]">
                    done_all
                  </span>
                  <span>
                    ยืนยันนำเข้าทั้งหมด ({validPasteRows.length} รายการ)
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {showCameraScanner && (
        <BillCameraScannerModal
          onCapture={(file) => void handleScanBillFile(file)}
          onClose={() => setShowCameraScanner(false)}
        />
      )}
    </div>
  );
}
