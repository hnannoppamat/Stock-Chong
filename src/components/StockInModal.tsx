import { FormEvent, useMemo, useRef, useState } from "react";
import { AccountingPaymentMethod, ProductItem, RoleMode } from "../types";
import { parseSupplierBillImage } from "../utils/billImageParser";
import { uploadPhoto } from "../utils/image";
import { DuplicateSkuPickerModal } from "./modals/DuplicateSkuPickerModal";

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
  /** Explicit existing product ID chosen from Duplicate SKU picker */
  targetProductId?: string;
  /** True if user explicitly chose to create a separate new product despite matching SKU */
  forceCreateNew?: boolean;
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
  initialMode?: "single" | "quick_paste" | "ai_bill";
  products: ProductItem[];
  categories: string[];
  staffNames?: string[];
  onGetAuthToken?: () => Promise<string | null>;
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

const QUICK_PASTE_SAMPLE_STAFF = `เป้สีหวาน / 3085 / 10 / 200
กระเป๋าแฟชั่น / 3086 / 15 / 250`;

const QUICK_PASTE_SAMPLE_OWNER = `เป้สีหวาน / 3085 / 10 / 200 / 85
กระเป๋าแฟชั่น / 3086 / 15 / 250`;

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

const INITIAL_BULK_ROWS = 5;
const MAX_BULK_ROWS = 50;

interface BulkTableRow {
  id: string;
  category: string;
  sku: string;
  name: string;
  colorName: string;
  colorHex: string;
  quantity: string;
  sellPrice: string;
  unitCost: string;
  targetProductId?: string;
  forceCreateNew?: boolean;
  fromAiBill?: boolean;
}

function createEmptyBulkRow(seq: number): BulkTableRow {
  return {
    id: `bulk-row-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 6)}`,
    category: "",
    sku: "",
    name: "",
    colorName: "",
    colorHex: "",
    quantity: "",
    sellPrice: "",
    unitCost: "",
  };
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
  products,
  categories,
  staffNames = [],
  onGetAuthToken,
  onSubmitBatch,
  onNotify,
  onClose,
}: StockInModalProps) {
  const isOwner = role === "owner";
  const [mode, setMode] = useState<"single" | "quick_paste">(
    initialMode === "single" ? "single" : "quick_paste"
  );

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

  // Owner-only AI Bill Scanner state
  const [showAiBillPanel, setShowAiBillPanel] = useState<boolean>(
    isOwner && initialMode === "ai_bill"
  );
  const [isScanningAiBill, setIsScanningAiBill] = useState(false);
  const [aiBillError, setAiBillError] = useState<string | null>(null);
  const [aiBillResultMeta, setAiBillResultMeta] = useState<{
    itemCount: number;
    supplierName?: string;
    missingOnBill: string[];
  } | null>(null);

  // Duplicate SKU Picker modal state
  const [duplicatePickerTarget, setDuplicatePickerTarget] = useState<
    | {
        kind: "single";
        sku: string;
        candidates: ProductItem[];
      }
    | {
        kind: "bulk";
        rowId: string;
        rowNumber: number;
        sku: string;
        candidates: ProductItem[];
      }
    | null
  >(null);

  const addedByInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const aiBillFileInputRef = useRef<HTMLInputElement | null>(null);
  const aiBillCameraInputRef = useRef<HTMLInputElement | null>(null);

  // Combined category options (existing + suggested presets)
  const categoryOptions = useMemo(() => {
    const set = new Set<string>([...PRESET_STOCK_CATEGORIES, ...categories]);
    return Array.from(set);
  }, [categories]);

  // Existing product SKU maps (both all-matches list & quick lookup by ID)
  const { productBySku, productsBySku, productById } = useMemo(() => {
    const firstMap = new Map<string, ProductItem>();
    const listMap = new Map<string, ProductItem[]>();
    const idMap = new Map<string, ProductItem>();
    products.forEach((p) => {
      idMap.set(p.id, p);
      const key = normalizeSku(p.sku);
      if (key) {
        if (!firstMap.has(key)) {
          firstMap.set(key, p);
        }
        const existingList = listMap.get(key) ?? [];
        existingList.push(p);
        listMap.set(key, existingList);
      }
    });
    return {
      productBySku: firstMap,
      productsBySku: listMap,
      productById: idMap,
    };
  }, [products]);

  // --- Tab 1: Single Stock-In Form state ---
  const [skuInput, setSkuInput] = useState("");
  const [selectedSingleProductId, setSelectedSingleProductId] = useState<
    string | undefined
  >(undefined);
  const [forceSingleCreateNew, setForceSingleCreateNew] = useState(false);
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

  const singleSkuCandidates = useMemo(() => {
    const key = normalizeSku(skuInput);
    if (!key) return [];
    return productsBySku.get(key) ?? [];
  }, [skuInput, productsBySku]);

  const matchedSingleProduct = useMemo(() => {
    if (forceSingleCreateNew) return undefined;
    if (selectedSingleProductId) {
      const explicit = productById.get(selectedSingleProductId);
      if (explicit) return explicit;
    }
    if (singleSkuCandidates.length === 1) return singleSkuCandidates[0];
    return undefined;
  }, [
    forceSingleCreateNew,
    selectedSingleProductId,
    productById,
    singleSkuCandidates,
  ]);

  const applySingleProductSelection = (matched: ProductItem) => {
    setSelectedSingleProductId(matched.id);
    setForceSingleCreateNew(false);
    setNameInput(matched.name);
    setCategoryInput(matched.category);
    setCustomCategoryInput("");
    if (isOwner && !unitCostInput && matched.landedCostThb > 0) {
      setUnitCostInput(String(matched.landedCostThb));
    }
    if (matched.sellPriceThb > 0) {
      setSellPriceInput(String(matched.sellPriceThb));
    }
  };

  const handleSkuChange = (nextSku: string) => {
    setSkuInput(nextSku);
    setSingleError(null);
    setSelectedSingleProductId(undefined);
    setForceSingleCreateNew(false);
    const candidates = productsBySku.get(normalizeSku(nextSku)) ?? [];
    if (candidates.length === 1) {
      applySingleProductSelection(candidates[0]);
    } else if (candidates.length >= 2) {
      setDuplicatePickerTarget({
        kind: "single",
        sku: nextSku.trim(),
        candidates,
      });
    }
  };

  const singleQty = Math.max(0, Math.floor(Number(quantityInput) || 0));
  const singleUnitCost = isOwner ? Math.max(0, Number(unitCostInput) || 0) : 0;
  const singleTotalCost = singleQty * singleUnitCost;

  // --- Tab 2: Numbered Bulk Table (5 initial rows, expandable up to 50 max) + Smart Multi-Line Paste ---
  const bulkRowSeqRef = useRef(INITIAL_BULK_ROWS);
  const [bulkRows, setBulkRows] = useState<BulkTableRow[]>(() =>
    Array.from({ length: INITIAL_BULK_ROWS }, (_, i) =>
      createEmptyBulkRow(i + 1)
    )
  );
  const [pasteText, setPasteText] = useState("");
  const [showBulkPasteDrawer, setShowBulkPasteDrawer] = useState(false);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [showPasteColorColumn, setShowPasteColorColumn] = useState(false);

  const parseBulkText = (rawText: string): ParsedPasteRow[] => {
    if (!rawText.trim()) return [];
    const lines = rawText.split(/\r?\n/);
    const rows: ParsedPasteRow[] = [];
    let currentCategory = categoryOptions[0] || "กระเป๋าแฟชั่น";

    lines.forEach((raw, idx) => {
      const trimmed = raw.trim();
      if (!trimmed) return;

      // Skip obvious CSV / slash header row if pasted from spreadsheet or chat
      const lower = trimmed.toLowerCase();
      if (
        idx === 0 &&
        ((lower.includes("ประเภท") &&
          lower.includes("รหัส") &&
          (trimmed.includes(",") ||
            trimmed.includes("\t") ||
            trimmed.includes("/"))) ||
          (lower.includes("category") && lower.includes("sku")))
      ) {
        return;
      }

      let workingLine = trimmed;

      // 1. Primary format: Slash (/), Comma (,), or Tab-delimited
      // Supports:
      //   "เป้สีหวาน / 3085 / 10 / 200 [/ 85]"
      //   "เป้สีหวาน/3085/10/200/85"
      //   "เป้สีหวาน/เป้ตุ๊กตา, 3085#, ดำ 10, ฟ้า 10, ชมพู10 [, 200] [, 85]"
      //   "3085 / เป้สีหวาน / ดำ10 / ฟ้า10 [/ 200] [/ 85]"
      const hasTab = workingLine.includes("\t");
      const hasComma = workingLine.includes(",");
      const hasSlash = workingLine.includes("/");
      const slashParts = hasSlash
        ? workingLine
            .split("/")
            .map((c) => c.trim())
            .filter((c) => c.length > 0)
        : [];
      const isCategoryOnlyHeadingWithSlash =
        !hasTab &&
        !hasComma &&
        hasSlash &&
        /^(?:ประเภท|หมวดหมู่|หมวด)/i.test(workingLine) &&
        !/รหัส/i.test(workingLine) &&
        slashParts.length <= 2 &&
        !/\d/.test(workingLine);
      const isNaturalCodeLine =
        /^รหัส/i.test(workingLine) &&
        (!hasSlash ||
          hasComma ||
          /\d+\s*(?:ใบ|ชิ้น)/.test(slashParts[0] || ""));

      const hasDelim =
        hasTab ||
        hasComma ||
        (hasSlash && slashParts.length >= 2 && !isCategoryOnlyHeadingWithSlash);
      const usedSlashDelim = !hasTab && !hasComma && hasSlash;

      if (hasDelim && !isNaturalCodeLine) {
        const cols = (
          hasTab
            ? workingLine.split("\t")
            : hasComma
              ? workingLine.split(",")
              : workingLine.split("/")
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

          if (
            usedSlashDelim &&
            cols.length >= 4 &&
            !col0IsSku &&
            !col1IsSku &&
            !col1IsColorQty &&
            !col1IsPlainQty &&
            isSkuLike(cols[2])
          ) {
            // Preserve category names that contain "/" (e.g. "หมวก/เข็มขัด / 3085 / 10 / 200")
            rawCategory = `${cols[0]}/${cols[1]}`;
            rawSku = cols[2];
            restCols = cols.slice(3);
          } else if (cols.length >= 3 && !col0IsSku && col1IsSku && !col1HasQtyUnit) {
            // Primary format: ประเภท / รหัสสินค้า / จำนวน [/ ราคาขาย [/ ทุน]]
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
                  "ไม่พบจำนวน ลองพิมพ์ เช่น เป้สีหวาน / 3085 / 10 / 200 หรือ เป้สีหวาน / 3085 / 10 / 200 / 85",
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
            "ข้อมูลไม่ครบ ลองพิมพ์: ประเภท / รหัสสินค้า / จำนวน / ราคาขาย (เช่น เป้สีหวาน / 3085 / 10 / 200)",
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
  };

  const isBulkRowBlank = (row: BulkTableRow): boolean =>
    !row.category.trim() &&
    !row.sku.trim() &&
    !row.quantity.trim() &&
    !row.sellPrice.trim() &&
    !row.unitCost.trim() &&
    !row.colorName.trim();

  const evaluatedBulkRows = useMemo(() => {
    return bulkRows.map((row, idx) => {
      const blank = isBulkRowBlank(row);
      const cleanSku = cleanSkuToken(row.sku);
      const skuCandidates = cleanSku
        ? productsBySku.get(normalizeSku(cleanSku)) ?? []
        : [];
      const matchedProduct = row.forceCreateNew
        ? undefined
        : row.targetProductId
          ? productById.get(row.targetProductId)
          : skuCandidates.length === 1
            ? skuCandidates[0]
            : undefined;
      const needsDuplicateChoice =
        !blank &&
        !row.forceCreateNew &&
        !row.targetProductId &&
        skuCandidates.length >= 2;
      const resolvedCategory =
        row.category.trim() ||
        matchedProduct?.category ||
        "";
      const parsedQty = parseQuantityCount(row.quantity);
      const parsedSell =
        row.sellPrice.trim() !== ""
          ? parseNumericPrice(row.sellPrice)
          : matchedProduct?.sellPriceThb ?? 0;
      const parsedCost =
        isOwner && row.unitCost.trim() !== ""
          ? parseNumericPrice(row.unitCost)
          : undefined;

      let error: string | undefined;
      if (!blank) {
        if (!cleanSku) {
          error = "กรุณาระบุรหัสสินค้า";
        } else if (!resolvedCategory) {
          error = "กรุณาระบุประเภท";
        } else if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
          error = "กรุณาระบุจำนวน (>= 1)";
        } else if (!Number.isFinite(parsedSell) || parsedSell < 0) {
          error = "ราคาขายไม่ถูกต้อง";
        } else if (
          parsedCost !== undefined &&
          (!Number.isFinite(parsedCost) || parsedCost < 0)
        ) {
          error = "ราคาทุนไม่ถูกต้อง";
        }
      }

      const resolvedName =
        row.name.trim() ||
        matchedProduct?.name ||
        (cleanSku ? `${resolvedCategory || "สินค้า"} ${cleanSku}` : "");

      return {
        row,
        rowNumber: idx + 1,
        blank,
        cleanSku,
        skuCandidates,
        needsDuplicateChoice,
        matchedProduct,
        resolvedCategory,
        resolvedName,
        qty: Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 0,
        sellPrice: Number.isFinite(parsedSell) && parsedSell >= 0 ? parsedSell : 0,
        unitCost:
          parsedCost !== undefined && Number.isFinite(parsedCost) && parsedCost >= 0
            ? parsedCost
            : undefined,
        error,
        isValid: !blank && !error,
      };
    });
  }, [bulkRows, productsBySku, productById, isOwner]);

  // Compute live checklist of fields missing after AI bill reading so Owner knows exactly what to fill in
  const aiBillMissingChecklist = useMemo(() => {
    if (!aiBillResultMeta) return [];
    const missing: string[] = [];
    if (!addedByInput.trim()) {
      missing.push("ชื่อผู้เพิ่มสินค้า / ผู้รับของเข้า");
    }
    const missingSkuRows: number[] = [];
    const missingCatRows: number[] = [];
    const missingQtyRows: number[] = [];
    const missingSellRows: number[] = [];
    const missingCostRows: number[] = [];
    const dupSkuRows: number[] = [];

    evaluatedBulkRows.forEach((entry) => {
      if (entry.blank) return;
      if (!entry.cleanSku) missingSkuRows.push(entry.rowNumber);
      if (!entry.resolvedCategory) missingCatRows.push(entry.rowNumber);
      if (entry.qty <= 0) missingQtyRows.push(entry.rowNumber);
      if (!entry.row.sellPrice.trim() && entry.sellPrice <= 0) {
        missingSellRows.push(entry.rowNumber);
      }
      if (isOwner && !entry.row.unitCost.trim()) {
        missingCostRows.push(entry.rowNumber);
      }
      if (entry.needsDuplicateChoice) {
        dupSkuRows.push(entry.rowNumber);
      }
    });

    const fmtRows = (nums: number[]) =>
      nums.length <= 4
        ? `แถว #${nums.join(", #")}`
        : `แถว #${nums.slice(0, 3).join(", #")} และอีก ${nums.length - 3} แถว`;

    if (missingCatRows.length > 0) {
      missing.push(`ประเภท/หมวดหมู่ (${fmtRows(missingCatRows)})`);
    }
    if (missingSkuRows.length > 0) {
      missing.push(`รหัสสินค้า SKU (${fmtRows(missingSkuRows)})`);
    }
    if (missingQtyRows.length > 0) {
      missing.push(`จำนวนใบ (${fmtRows(missingQtyRows)})`);
    }
    if (missingSellRows.length > 0) {
      missing.push(`ราคาขาย (${fmtRows(missingSellRows)})`);
    }
    if (missingCostRows.length > 0) {
      missing.push(`ราคาทุน (${fmtRows(missingCostRows)})`);
    }
    if (dupSkuRows.length > 0) {
      missing.push(`เลือกรหัสสินค้าซ้ำ (${fmtRows(dupSkuRows)})`);
    }
    return missing;
  }, [aiBillResultMeta, addedByInput, evaluatedBulkRows, isOwner]);

  const filledBulkRows = useMemo(
    () => evaluatedBulkRows.filter((e) => !e.blank),
    [evaluatedBulkRows]
  );

  const validBulkRows = useMemo(
    () => evaluatedBulkRows.filter((e) => e.isValid),
    [evaluatedBulkRows]
  );

  const invalidBulkRows = useMemo(
    () => evaluatedBulkRows.filter((e) => !e.blank && Boolean(e.error)),
    [evaluatedBulkRows]
  );

  const bulkTotals = useMemo(() => {
    let totalUnits = 0;
    let totalCost = 0;
    const skuSet = new Set<string>();
    const existingSkuSet = new Set<string>();

    validBulkRows.forEach((entry) => {
      totalUnits += entry.qty;
      const key = normalizeSku(entry.cleanSku);
      if (key) {
        skuSet.add(key);
        if (entry.matchedProduct) existingSkuSet.add(key);
      }
      if (isOwner && entry.unitCost !== undefined && entry.unitCost > 0) {
        totalCost += entry.qty * entry.unitCost;
      }
    });

    return {
      totalUnits,
      totalCost,
      skuCount: skuSet.size,
      existingCount: existingSkuSet.size,
      newCount: skuSet.size - existingSkuSet.size,
    };
  }, [validBulkRows, isOwner]);

  const handleAddBulkRows = (count: number) => {
    setBulkRows((prev) => {
      const remaining = Math.max(0, MAX_BULK_ROWS - prev.length);
      const toAdd = Math.min(count, remaining);
      if (toAdd <= 0) return prev;
      const next = [...prev];
      for (let i = 0; i < toAdd; i++) {
        bulkRowSeqRef.current += 1;
        next.push(createEmptyBulkRow(bulkRowSeqRef.current));
      }
      return next;
    });
    setPasteError(null);
  };

  const handleUpdateBulkRow = (
    rowId: string,
    patch: Partial<BulkTableRow>,
    autoMatchSku = false
  ) => {
    setPasteError(null);
    let duplicateTrigger: {
      rowId: string;
      rowNumber: number;
      sku: string;
      candidates: ProductItem[];
    } | null = null;

    setBulkRows((prev) =>
      prev.map((row, idx) => {
        if (row.id !== rowId) return row;
        const nextRow: BulkTableRow = { ...row, ...patch };
        if (autoMatchSku && patch.sku !== undefined) {
          nextRow.targetProductId = undefined;
          nextRow.forceCreateNew = false;
          const candidates = productsBySku.get(normalizeSku(patch.sku)) ?? [];
          if (candidates.length === 1) {
            const matched = candidates[0];
            nextRow.targetProductId = matched.id;
            if (!nextRow.category.trim()) nextRow.category = matched.category;
            if (!nextRow.name.trim()) nextRow.name = matched.name;
            if (!nextRow.sellPrice.trim() && matched.sellPriceThb > 0) {
              nextRow.sellPrice = String(matched.sellPriceThb);
            }
            if (isOwner && !nextRow.unitCost.trim() && matched.landedCostThb > 0) {
              nextRow.unitCost = String(matched.landedCostThb);
            }
          } else if (candidates.length >= 2) {
            duplicateTrigger = {
              rowId: row.id,
              rowNumber: idx + 1,
              sku: patch.sku.trim(),
              candidates,
            };
          }
        }
        return nextRow;
      })
    );

    if (duplicateTrigger) {
      setDuplicatePickerTarget({
        kind: "bulk",
        ...(duplicateTrigger as {
          rowId: string;
          rowNumber: number;
          sku: string;
          candidates: ProductItem[];
        }),
      });
    }
  };

  const handleSelectBulkDuplicateProduct = (
    rowId: string,
    product: ProductItem
  ) => {
    setBulkRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        return {
          ...row,
          sku: product.sku,
          targetProductId: product.id,
          forceCreateNew: false,
          category: row.category.trim() || product.category,
          name: product.name,
          sellPrice:
            row.sellPrice.trim() ||
            (product.sellPriceThb > 0 ? String(product.sellPriceThb) : ""),
          unitCost:
            isOwner && !row.unitCost.trim() && product.landedCostThb > 0
              ? String(product.landedCostThb)
              : row.unitCost,
        };
      })
    );
    setDuplicatePickerTarget(null);
  };

  const handleAiBillFile = async (file: File | null | undefined) => {
    if (!file || !isOwner) return;
    setAiBillError(null);
    setIsScanningAiBill(true);
    setPasteError(null);
    setPasteNotice(null);

    try {
      const idToken = (await onGetAuthToken?.()) || "";
      const [parsedResult, uploadedReceipt] = await Promise.all([
        parseSupplierBillImage(file, products, categories, idToken),
        uploadPhoto(file, {
          folder: "receipts",
          maxDimension: 1000,
          quality: 0.75,
        }).catch(() => null),
      ]);

      if (uploadedReceipt?.url) {
        setReceiptImageUrl(uploadedReceipt.url);
      }

      if (!parsedResult.ok) {
        setAiBillError(parsedResult.error);
        return;
      }

      if (parsedResult.billNumber) {
        setBillNumber(parsedResult.billNumber);
      }
      if (parsedResult.billDate) {
        setReceiptDate(parsedResult.billDate);
      }

      const extracted = parsedResult.items.slice(0, MAX_BULK_ROWS);
      if (extracted.length === 0) {
        setAiBillError(
          "AI ไม่พบรายการสินค้าในรูปบิลนี้ กรุณาถ่ายรูปบิลให้ชัดขึ้นหรือกรอกลงตารางด้านล่าง"
        );
        return;
      }

      const anyColor = extracted.some((it) => Boolean(it.colorName.trim()));
      if (anyColor) setShowPasteColorColumn(true);

      const newRows: BulkTableRow[] = [];
      let firstDupTrigger: {
        rowId: string;
        rowNumber: number;
        sku: string;
        candidates: ProductItem[];
      } | null = null;

      extracted.forEach((item, idx) => {
        bulkRowSeqRef.current += 1;
        const rowId = `bulk-ai-${Date.now()}-${bulkRowSeqRef.current}`;
        const candidates = item.sku
          ? productsBySku.get(normalizeSku(item.sku)) ?? []
          : [];
        const singleMatched = candidates.length === 1 ? candidates[0] : undefined;
        if (!firstDupTrigger && candidates.length >= 2) {
          firstDupTrigger = {
            rowId,
            rowNumber: idx + 1,
            sku: item.sku,
            candidates,
          };
        }

        newRows.push({
          id: rowId,
          category: item.category || singleMatched?.category || "",
          sku: singleMatched?.sku || item.sku,
          name: item.name || singleMatched?.name || "",
          colorName: item.colorName,
          colorHex: item.colorName ? resolveColorHex(item.colorName) : "",
          quantity: item.quantity > 0 ? String(item.quantity) : "",
          sellPrice:
            item.sellPriceThb > 0
              ? String(item.sellPriceThb)
              : singleMatched && singleMatched.sellPriceThb > 0
                ? String(singleMatched.sellPriceThb)
                : "",
          unitCost:
            item.unitCostThb > 0
              ? String(item.unitCostThb)
              : singleMatched && singleMatched.landedCostThb > 0
                ? String(singleMatched.landedCostThb)
                : "",
          targetProductId: singleMatched?.id,
          fromAiBill: true,
        });
      });

      while (newRows.length < INITIAL_BULK_ROWS) {
        bulkRowSeqRef.current += 1;
        newRows.push(createEmptyBulkRow(bulkRowSeqRef.current));
      }

      setBulkRows(newRows);
      setAiBillResultMeta({
        itemCount: extracted.length,
        supplierName: parsedResult.supplierName || undefined,
        missingOnBill: parsedResult.missingOnBill || [],
      });
      setPasteNotice(
        `AI อ่านบิลและกรอกข้อมูลให้อัตโนมัติแล้ว ${extracted.length} รายการ · กรุณาตรวจสอบและกรอกช่องที่เน้นสีเหลืองเพิ่ม`
      );
      if (firstDupTrigger) {
        setDuplicatePickerTarget({
          kind: "bulk",
          ...(firstDupTrigger as {
            rowId: string;
            rowNumber: number;
            sku: string;
            candidates: ProductItem[];
          }),
        });
      }
    } finally {
      setIsScanningAiBill(false);
    }
  };

  const handleClearOrRemoveBulkRow = (rowId: string) => {
    setBulkRows((prev) => {
      if (prev.length <= INITIAL_BULK_ROWS) {
        return prev.map((r) =>
          r.id === rowId
            ? {
                ...r,
                category: "",
                sku: "",
                name: "",
                colorName: "",
                colorHex: "",
                quantity: "",
                sellPrice: "",
                unitCost: "",
              }
            : r
        );
      }
      return prev.filter((r) => r.id !== rowId);
    });
    setPasteError(null);
  };

  const handleResetBulkTable = () => {
    setBulkRows(
      Array.from({ length: INITIAL_BULK_ROWS }, (_, i) => {
        bulkRowSeqRef.current += 1;
        return createEmptyBulkRow(bulkRowSeqRef.current + i);
      })
    );
    setPasteText("");
    setPasteError(null);
    setPasteNotice(null);
  };

  const applyParsedRowsIntoTable = (
    rawText: string,
    startIndex: number
  ): boolean => {
    const parsed = parseBulkText(rawText).filter((r) => !r.error);
    if (parsed.length === 0) return false;

    const maxAllowedFromStart = Math.max(0, MAX_BULK_ROWS - startIndex);
    const usable = parsed.slice(0, maxAllowedFromStart);
    if (usable.length === 0) {
      setPasteNotice(`ตารางครบสูงสุด ${MAX_BULK_ROWS} รายการแล้ว`);
      return true;
    }

    const anyHasColor = usable.some((r) => Boolean(r.colorName.trim()));
    if (anyHasColor) setShowPasteColorColumn(true);

    setBulkRows((prev) => {
      const targetLen = Math.min(
        MAX_BULK_ROWS,
        Math.max(prev.length, startIndex + usable.length)
      );
      const next = [...prev];
      while (next.length < targetLen) {
        bulkRowSeqRef.current += 1;
        next.push(createEmptyBulkRow(bulkRowSeqRef.current));
      }
      usable.forEach((pRow, offset) => {
        const idx = startIndex + offset;
        if (idx >= MAX_BULK_ROWS) return;
        const existingId = next[idx]?.id || createEmptyBulkRow(idx + 1).id;
        next[idx] = {
          id: existingId,
          category: pRow.category,
          sku: pRow.sku,
          name: pRow.name,
          colorName: pRow.colorName,
          colorHex: pRow.colorName ? resolveColorHex(pRow.colorName) : "",
          quantity: String(pRow.quantity),
          sellPrice: pRow.sellPriceThb > 0 ? String(pRow.sellPriceThb) : "",
          unitCost:
            isOwner && pRow.parsedCostThb !== undefined
              ? String(pRow.parsedCostThb)
              : "",
        };
      });
      return next;
    });

    setPasteError(null);
    if (parsed.length > usable.length) {
      setPasteNotice(
        `วางข้อมูล ${usable.length} รายการ (แถว #${startIndex + 1}–#${startIndex + usable.length}) · จำกัดสูงสุด ${MAX_BULK_ROWS} รายการต่อครั้ง`
      );
    } else {
      setPasteNotice(
        `วางข้อมูล ${usable.length} รายการลงตารางแล้ว (ถึงแถว #${startIndex + usable.length})`
      );
    }
    return true;
  };

  const handleSmartCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    rowIdx: number
  ) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) return;
    const isMultiLineOrDelimited =
      /[\r\n]/.test(pasted) ||
      pasted.includes("\t") ||
      pasted.includes("/") ||
      (pasted.includes(",") && pasted.split(",").length >= 3);
    if (!isMultiLineOrDelimited) return;

    const handled = applyParsedRowsIntoTable(pasted, rowIdx);
    if (handled) {
      e.preventDefault();
    }
  };

  const handleImageFile = async (file: File | null | undefined) => {
    if (!file) return;
    const lowerName = (file.name || "").toLowerCase();
    const looksLikeImage =
      file.type.startsWith("image/") ||
      lowerName.endsWith(".heic") ||
      lowerName.endsWith(".heif") ||
      lowerName.endsWith(".jpg") ||
      lowerName.endsWith(".jpeg") ||
      lowerName.endsWith(".png") ||
      lowerName.endsWith(".webp");
    if (!looksLikeImage) {
      onNotify?.("รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, HEIC หรือ WebP)", "error");
      return;
    }
    setIsUploadingImage(true);
    try {
      const uploaded = await uploadPhoto(file, {
        folder: "receipts",
        maxDimension: 800,
        quality: 0.7,
      });
      setReceiptImageUrl(uploaded.url);
      onNotify?.("แนบรูปภาพหลักฐานเรียบร้อยแล้ว", "photo_camera");
    } catch (err) {
      onNotify?.(
        err instanceof Error && err.message
          ? err.message
          : "อัปโหลดรูปภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
        "error"
      );
    } finally {
      setIsUploadingImage(false);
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

    if (
      singleSkuCandidates.length >= 2 &&
      !selectedSingleProductId &&
      !forceSingleCreateNew
    ) {
      setDuplicatePickerTarget({
        kind: "single",
        sku: cleanSku,
        candidates: singleSkuCandidates,
      });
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
      receiptImageUrl: isOwner ? receiptImageUrl || undefined : undefined,
      items: [
        {
          sku: matchedSingleProduct?.sku || cleanSku,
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
          targetProductId: matchedSingleProduct?.id,
          forceCreateNew: forceSingleCreateNew || undefined,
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

    if (invalidBulkRows.length > 0) {
      const firstBad = invalidBulkRows[0];
      setPasteError(
        `แถวที่ ${firstBad.rowNumber}: ${firstBad.error} (กรุณาแก้ไขหรือล้างแถวที่ไม่ครบก่อนบันทึก)`
      );
      return;
    }

    if (validBulkRows.length === 0) {
      setPasteError(
        "ยังไม่มีรายการในตาราง กรุณากรอกข้อมูลในแถวหรือก๊อปปี้ข้อความมาวางในช่องได้เลย"
      );
      return;
    }

    // Enforce Duplicate SKU selection popup before saving when any row matches >= 2 existing products
    const unresolvedDup = validBulkRows.find((e) => e.needsDuplicateChoice);
    if (unresolvedDup) {
      setDuplicatePickerTarget({
        kind: "bulk",
        rowId: unresolvedDup.row.id,
        rowNumber: unresolvedDup.rowNumber,
        sku: unresolvedDup.cleanSku,
        candidates: unresolvedDup.skuCandidates,
      });
      return;
    }

    const items: StockInItemInput[] = validBulkRows.map((entry) => {
      const colorName = entry.row.colorName.trim();
      const colorHex = colorName
        ? entry.row.colorHex || resolveColorHex(colorName)
        : "";
      return {
        sku: entry.matchedProduct?.sku || entry.cleanSku,
        name: entry.resolvedName,
        category: entry.resolvedCategory,
        colorName,
        colorHex,
        quantity: entry.qty,
        unitCostThb:
          isOwner && entry.unitCost !== undefined
            ? Number(entry.unitCost.toFixed(2))
            : undefined,
        sellPriceThb: Number(entry.sellPrice.toFixed(2)),
        targetProductId: entry.matchedProduct?.id,
        forceCreateNew: entry.row.forceCreateNew || undefined,
      };
    });

    onSubmitBatch({
      date: receiptDate || getTodayIso(),
      billNumber: isOwner
        ? billNumber.trim() || makeDefaultBillNumber()
        : makeDefaultBillNumber(),
      recordedBy: cleanAddedBy,
      paymentMethod,
      receiptImageUrl: isOwner ? receiptImageUrl || undefined : undefined,
      items,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-on-surface/50 flex items-end md:items-center justify-center p-0 md:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-surface-container-lowest rounded-t-3xl md:rounded-2xl shadow-md border border-outline-variant/40 max-h-[92vh] flex flex-col overflow-hidden"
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
                {showAiBillPanel && isOwner
                  ? "AI อ่านบิลรับสินค้าเข้าคลัง"
                  : mode === "quick_paste"
                    ? "วางหลายรายการ"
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
            title="ปิดหน้าต่าง"
            className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high flex items-center justify-center gap-1 text-[12px] font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer shrink-0 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
            <span>ปิด</span>
          </button>
        </div>

        {/* Hidden Image Upload Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.heic,.heif"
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
          accept="image/*,.heic,.heif"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            void handleImageFile(f);
          }}
        />
        {isOwner && (
          <>
            <input
              ref={aiBillFileInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.currentTarget.value = "";
                void handleAiBillFile(f);
              }}
            />
            <input
              ref={aiBillCameraInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.currentTarget.value = "";
                void handleAiBillFile(f);
              }}
            />
          </>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          {/* Mode Switcher Tabs (only shown when opened in single stock-in mode; hidden for วางหลายรายการ / AI อ่านบิล) */}
          {initialMode === "single" && (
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
                <span>วางหลายรายการ</span>
              </button>
            </div>
          )}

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
            {staffNames.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {staffNames.map((sName) => {
                  const active =
                    addedByInput.trim().toLowerCase() === sName.toLowerCase();
                  return (
                    <button
                      key={sName}
                      type="button"
                      onClick={() => {
                        setAddedByInput(sName);
                        if (addedByError) setAddedByError(null);
                        if (singleError) setSingleError(null);
                        if (pasteError) setPasteError(null);
                      }}
                      className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold border transition-colors cursor-pointer ${
                        active
                          ? "bg-primary text-on-primary border-primary"
                          : "bg-surface-container-lowest text-on-surface border-outline-variant/50 hover:border-primary/50"
                      }`}
                    >
                      {sName}
                    </button>
                  );
                })}
              </div>
            )}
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
                        loading="lazy"
                        decoding="async"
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
                        เก็บไว้เป็นหลักฐานประกอบบิลรับสินค้า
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
                        {isUploadingImage ? "กำลังย่อและอัปโหลดรูป..." : "เลือกรูปบิล"}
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
                      singleSkuCandidates.length >= 2 &&
                      !selectedSingleProductId &&
                      !forceSingleCreateNew ? (
                        <button
                          type="button"
                          onClick={() =>
                            setDuplicatePickerTarget({
                              kind: "single",
                              sku: skuInput.trim(),
                              candidates: singleSkuCandidates,
                            })
                          }
                          className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 border border-amber-400 text-amber-900 cursor-pointer"
                        >
                          ซ้ำในคลัง {singleSkuCandidates.length} ตัว · เลือก
                        </button>
                      ) : (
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
                      )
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
            /* --- TAB 2: NUMBERED TABLE (5 INITIAL ROWS, EXPANDABLE UP TO 50) + SMART PASTE --- */
            <div className="flex flex-col gap-3">
              {/* Top Progress & Quick Action Bar */}
              <div className="rounded-xl bg-surface-container-low/80 border border-outline-variant/45 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap text-[12.5px]">
                    <span className="font-bold text-on-surface flex items-center gap-1">
                      <span className="material-symbols-outlined text-[17px] text-primary">
                        table_rows
                      </span>
                      <span>ตารางเพิ่มหลายรายการ</span>
                    </span>
                    <span className="text-on-surface-variant" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-bold text-primary tabular-nums">
                      กรอกแล้ว {filledBulkRows.length} รายการ
                    </span>
                    <span className="text-on-surface-variant" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[12px] text-on-surface-variant tabular-nums">
                      แสดง {bulkRows.length} / {MAX_BULK_ROWS} ช่อง
                    </span>
                  </div>
                  <p className="text-[11px] text-on-surface-variant mt-0.5">
                    พิมพ์ทีละแถว หรือก๊อปปี้ข้อความ (เช่น เป้สีหวาน / 3085 / 10 / 200) มาวางในช่องใดก็ได้ ระบบจะแยกใส่แถวถัดไปให้อัตโนมัติ
                  </p>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAiBillPanel((prev) => !prev);
                        setAiBillError(null);
                      }}
                      className={`h-8 px-2.5 rounded-lg border text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        showAiBillPanel
                          ? "bg-primary text-on-primary border-primary shadow-2xs"
                          : "bg-primary-fixed/75 border-primary/40 text-on-primary-fixed hover:bg-primary-fixed"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[15px]">
                        auto_awesome
                      </span>
                      <span>AI อ่านบิล</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowBulkPasteDrawer((prev) => !prev)}
                    className={`h-8 px-2.5 rounded-lg border text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      showBulkPasteDrawer
                        ? "bg-primary text-on-primary border-primary"
                        : "bg-surface-container-lowest border-outline-variant/55 text-on-surface hover:border-primary/50"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      content_paste_go
                    </span>
                    <span>วางหลายบรรทัดทีเดียว</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setShowPasteColorColumn((prev) => !prev)
                    }
                    className="h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/55 text-on-surface-variant hover:text-primary hover:border-primary/45 text-[11.5px] font-semibold cursor-pointer"
                  >
                    {showPasteColorColumn ? "ซ่อนช่องสี" : "+ ระบุสี"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const sample = isOwner
                        ? QUICK_PASTE_SAMPLE_OWNER
                        : QUICK_PASTE_SAMPLE_STAFF;
                      applyParsedRowsIntoTable(sample, 0);
                    }}
                    className="h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/55 text-primary hover:bg-primary-fixed/35 text-[11.5px] font-semibold cursor-pointer"
                  >
                    วางตัวอย่าง
                  </button>
                  {filledBulkRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        handleResetBulkTable();
                        setAiBillResultMeta(null);
                      }}
                      className="h-8 px-2 rounded-lg text-[11.5px] font-semibold text-error hover:bg-error-container/30 cursor-pointer"
                    >
                      ล้างตาราง
                    </button>
                  )}
                </div>
              </div>

              {/* Owner-Only AI Bill Scanner Panel */}
              {isOwner && showAiBillPanel && (
                <div className="rounded-xl bg-primary-fixed/35 border border-primary/40 p-3.5 flex flex-col gap-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[13px] font-bold text-on-primary-fixed flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[18px] text-primary">
                          auto_awesome
                        </span>
                        <span>AI อ่านบิลและกรอกตารางให้อัตโนมัติ (เฉพาะเจ้าของร้าน)</span>
                      </p>
                      <p className="text-[11.5px] text-on-surface-variant mt-0.5">
                        ถ่ายรูปหรืออัปโหลดรูปบิลรับของ ระบบจะแยก SKU จำนวน ราคาทุน และแจ้งเตือนส่วนที่ไม่มีในบิลให้เจ้าของร้านกรอกเพิ่ม
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <button
                        type="button"
                        disabled={isScanningAiBill}
                        onClick={() => aiBillCameraInputRef.current?.click()}
                        className="h-9 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[12px] font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-60"
                      >
                        <span
                          className={`material-symbols-outlined text-[16px] ${
                            isScanningAiBill ? "animate-spin" : ""
                          }`}
                        >
                          {isScanningAiBill ? "progress_activity" : "photo_camera"}
                        </span>
                        <span>
                          {isScanningAiBill ? "AI กำลังอ่านบิล..." : "ถ่ายรูปบิล"}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isScanningAiBill}
                        onClick={() => aiBillFileInputRef.current?.click()}
                        className="h-9 px-3 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-primary/40 text-primary text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          upload_file
                        </span>
                        <span>อัปโหลดรูปบิล</span>
                      </button>
                    </div>
                  </div>

                  {aiBillError && (
                    <div
                      role="alert"
                      className="rounded-lg bg-error-container/70 border border-error/40 px-3 py-2 text-[12px] font-medium text-on-error-container flex items-start gap-2"
                    >
                      <span className="material-symbols-outlined text-[16px] text-error shrink-0 mt-0.5">
                        error
                      </span>
                      <span>{aiBillError}</span>
                    </div>
                  )}

                  {aiBillResultMeta && (
                    <div className="rounded-lg bg-amber-50 border border-amber-300 px-3 py-2.5 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <p className="text-[12px] font-bold text-amber-950 flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[16px] text-amber-700">
                            warning
                          </span>
                          <span>
                            {aiBillMissingChecklist.length > 0
                              ? "ข้อมูลที่ไม่มีในบิล — เจ้าของร้านต้องกรอกเพิ่ม:"
                              : "กรอกข้อมูลครบทุกรายการจากบิลแล้ว!"}
                          </span>
                        </p>
                        {aiBillResultMeta.supplierName && (
                          <span className="text-[11px] font-semibold text-amber-900 bg-white/80 px-2 py-0.5 rounded border border-amber-200">
                            ร้าน/บิล: {aiBillResultMeta.supplierName}
                          </span>
                        )}
                      </div>
                      {aiBillMissingChecklist.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {aiBillMissingChecklist.map((itemLabel) => (
                            <span
                              key={itemLabel}
                              className="px-2 py-0.5 rounded-md bg-white border border-amber-400 text-[11px] font-bold text-amber-900"
                            >
                              • {itemLabel}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11.5px] text-emerald-800 font-semibold">
                          พร้อมกดปุ่ม “ยืนยันนำเข้าทั้งหมด” ด้านล่างได้เลย
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Optional Collapsible Multi-Line Paste Box (parses directly into the numbered table) */}
              {showBulkPasteDrawer && (
                <div className="rounded-xl bg-secondary-container/35 border border-secondary/35 p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label
                      htmlFor="stockin-quick-paste"
                      className="text-[12px] font-bold text-on-secondary-container"
                    >
                      {isOwner
                        ? "วางข้อความหลายบรรทัดทีเดียว (ประเภท / รหัสสินค้า / จำนวน / ราคาขาย / ทุน)"
                        : "วางข้อความหลายบรรทัดทีเดียว (ประเภท / รหัสสินค้า / จำนวน / ราคาขาย)"}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowBulkPasteDrawer(false)}
                      className="text-[11px] font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
                    >
                      ปิดช่องวางข้อความ
                    </button>
                  </div>
                  <textarea
                    id="stockin-quick-paste"
                    rows={4}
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
                    className="w-full p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-[12.5px] font-mono text-on-surface placeholder:text-on-surface-variant/55 focus:outline-none focus:border-primary resize-y"
                  />
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] text-on-surface-variant">
                      วางได้สูงสุด {MAX_BULK_ROWS} รายการต่อครั้ง · คั่นด้วย / หรือ , หรือก๊อปจาก Excel/LINE
                    </span>
                    <button
                      type="button"
                      disabled={!pasteText.trim()}
                      onClick={() => {
                        const firstEmptyIdx = bulkRows.findIndex((r) =>
                          isBulkRowBlank(r)
                        );
                        const startIdx =
                          firstEmptyIdx >= 0 ? firstEmptyIdx : bulkRows.length;
                        const ok = applyParsedRowsIntoTable(pasteText, startIdx);
                        if (ok) {
                          setPasteText("");
                          setShowBulkPasteDrawer(false);
                        } else {
                          setPasteError(
                            "ไม่สามารถแยกข้อความได้ กรุณาวางในรูปแบบ: ประเภท / รหัสสินค้า / จำนวน / ราคาขาย"
                          );
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                    >
                      <span className="material-symbols-outlined text-[15px]">
                        content_paste_go
                      </span>
                      <span>นำเข้าลงตาราง</span>
                    </button>
                  </div>
                </div>
              )}

              {pasteNotice && (
                <div className="rounded-lg bg-secondary-container/45 border border-secondary/35 px-3 py-1.5 text-[11.5px] font-semibold text-on-secondary-container flex items-center justify-between gap-2">
                  <span>{pasteNotice}</span>
                  <button
                    type="button"
                    onClick={() => setPasteNotice(null)}
                    aria-label="ปิดข้อความแจ้งเตือน"
                    className="text-on-secondary-container/70 hover:text-on-secondary-container cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      close
                    </span>
                  </button>
                </div>
              )}

              {/* Shared datalists for fast category & color entry */}
              <datalist id="bulk-table-categories">
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
              {showPasteColorColumn && (
                <datalist id="quick-paste-color-presets">
                  {PRESET_COLORS.map((c) => (
                    <option key={c.name} value={c.name} />
                  ))}
                </datalist>
              )}

              {/* Numbered Editable Table (Starts at 5 rows, expandable up to 50) */}
              <div className="border border-outline-variant/50 rounded-xl overflow-hidden bg-surface-container-lowest">
                <div className="overflow-x-auto max-h-[380px]">
                  <table
                    className={`w-full text-left border-collapse text-[12px] ${
                      showPasteColorColumn ? "min-w-[700px]" : "min-w-[560px]"
                    }`}
                  >
                    <thead className="sticky top-0 z-10 bg-surface-container-low border-b border-outline-variant/45 text-[11px] font-semibold text-on-surface-variant">
                      <tr>
                        <th className="py-2 px-2.5 w-16 text-center">ลำดับ</th>
                        <th className="py-2 px-2">ประเภท / หมวดหมู่</th>
                        <th className="py-2 px-2">รหัสสินค้า (SKU)</th>
                        {showPasteColorColumn && (
                          <th className="py-2 px-2">สี (ไม่บังคับ)</th>
                        )}
                        <th className="py-2 px-2 text-right w-24">จำนวน (ใบ)</th>
                        <th className="py-2 px-2 text-right w-28">ราคาขาย (฿)</th>
                        {isOwner && (
                          <th className="py-2 px-2 text-right w-28">
                            ทุน (฿ · ไม่บังคับ)
                          </th>
                        )}
                        <th className="py-2 px-2 w-9" aria-label="ลบแถว" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-container">
                      {evaluatedBulkRows.map((entry, idx) => {
                        const {
                          row,
                          rowNumber,
                          blank,
                          matchedProduct,
                          skuCandidates,
                          needsDuplicateChoice,
                          error,
                          isValid,
                        } = entry;
                        const colorHexVal =
                          row.colorHex || resolveColorHex(row.colorName);
                        const highlightMissingCat =
                          Boolean(row.fromAiBill) &&
                          !blank &&
                          !entry.resolvedCategory;
                        const highlightMissingSku =
                          Boolean(row.fromAiBill) && !blank && !entry.cleanSku;
                        const highlightMissingQty =
                          Boolean(row.fromAiBill) && !blank && entry.qty <= 0;
                        const highlightMissingSell =
                          Boolean(row.fromAiBill) &&
                          !blank &&
                          !row.sellPrice.trim() &&
                          entry.sellPrice <= 0;
                        const highlightMissingCost =
                          isOwner &&
                          Boolean(row.fromAiBill) &&
                          !blank &&
                          !row.unitCost.trim();

                        return (
                          <tr
                            key={row.id}
                            className={`transition-colors ${
                              needsDuplicateChoice
                                ? "bg-amber-50/80"
                                : error
                                  ? "bg-error-container/20"
                                  : isValid
                                    ? "bg-secondary-container/12"
                                    : "hover:bg-surface-container-low/45"
                            }`}
                          >
                            {/* Row Number + Quiet Status */}
                            <td className="py-1.5 px-2 text-center align-middle whitespace-nowrap">
                              <div className="flex flex-col items-center leading-tight">
                                <span
                                  className={`font-mono text-[12px] font-bold tabular-nums ${
                                    needsDuplicateChoice
                                      ? "text-amber-800"
                                      : error
                                        ? "text-error"
                                        : isValid
                                          ? "text-primary"
                                          : "text-on-surface-variant"
                                  }`}
                                >
                                  #{rowNumber}
                                </span>
                                {!blank && (
                                  <span
                                    className={`text-[9.5px] font-semibold ${
                                      needsDuplicateChoice
                                        ? "text-amber-800"
                                        : error
                                          ? "text-error"
                                          : matchedProduct
                                            ? "text-secondary"
                                            : "text-primary"
                                    }`}
                                  >
                                    {needsDuplicateChoice
                                      ? "รหัสซ้ำ"
                                      : error
                                        ? "ไม่ครบ"
                                        : matchedProduct
                                          ? "มีเดิม"
                                          : "ใหม่"}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Category */}
                            <td className="py-1.5 px-1.5">
                              <input
                                type="text"
                                list="bulk-table-categories"
                                value={row.category}
                                maxLength={80}
                                placeholder={
                                  highlightMissingCat
                                    ? "ต้องกรอกประเภท"
                                    : idx === 0
                                      ? "เช่น เป้สีหวาน"
                                      : "ประเภทสินค้า"
                                }
                                aria-label={`ประเภทสินค้า แถวที่ ${rowNumber}`}
                                onPaste={(e) => handleSmartCellPaste(e, idx)}
                                onChange={(e) =>
                                  handleUpdateBulkRow(row.id, {
                                    category: e.target.value,
                                  })
                                }
                                className={`w-full min-w-[115px] h-8 px-2 rounded-lg border text-[12.5px] text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest ${
                                  highlightMissingCat
                                    ? "bg-amber-50 border-amber-400 placeholder:text-amber-800/80"
                                    : "bg-surface-container-low/70 border-outline-variant/45 placeholder:text-on-surface-variant/50"
                                }`}
                              />
                            </td>

                            {/* SKU + Duplicate SKU Selector Chip */}
                            <td className="py-1.5 px-1.5">
                              <div className="flex flex-col gap-1">
                                <input
                                  type="text"
                                  value={row.sku}
                                  maxLength={64}
                                  placeholder={
                                    highlightMissingSku
                                      ? "ต้องกรอก SKU"
                                      : idx === 0
                                        ? "เช่น 3085"
                                        : "รหัสสินค้า"
                                  }
                                  aria-label={`รหัสสินค้า แถวที่ ${rowNumber}`}
                                  onPaste={(e) => handleSmartCellPaste(e, idx)}
                                  onChange={(e) =>
                                    handleUpdateBulkRow(
                                      row.id,
                                      { sku: e.target.value },
                                      true
                                    )
                                  }
                                  className={`w-full min-w-[100px] h-8 px-2 rounded-lg border text-[12.5px] font-mono font-semibold text-on-surface placeholder:font-sans placeholder:font-normal focus:outline-none focus:border-primary focus:bg-surface-container-lowest ${
                                    needsDuplicateChoice || highlightMissingSku
                                      ? "bg-amber-50 border-amber-400 placeholder:text-amber-800/80"
                                      : "bg-surface-container-low/70 border-outline-variant/45 placeholder:text-on-surface-variant/50"
                                  }`}
                                />
                                {skuCandidates.length >= 2 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDuplicatePickerTarget({
                                        kind: "bulk",
                                        rowId: row.id,
                                        rowNumber,
                                        sku: entry.cleanSku,
                                        candidates: skuCandidates,
                                      })
                                    }
                                    className={`text-left text-[10px] font-bold px-1.5 py-0.5 rounded border cursor-pointer truncate max-w-[155px] ${
                                      needsDuplicateChoice
                                        ? "bg-amber-100 hover:bg-amber-200 border-amber-400 text-amber-900"
                                        : "bg-secondary-container/60 border-secondary/40 text-on-secondary-container"
                                    }`}
                                  >
                                    {needsDuplicateChoice
                                      ? `ซ้ำ ${skuCandidates.length} ตัว · กดเลือกตัวไหน`
                                      : matchedProduct
                                        ? `เลือก: ${matchedProduct.name}`
                                        : "สร้างเป็นตัวใหม่ (เปลี่ยน)"}
                                  </button>
                                )}
                              </div>
                            </td>

                            {/* Optional Color */}
                            {showPasteColorColumn && (
                              <td className="py-1.5 px-1.5 whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {row.colorName.trim() ? (
                                    <label
                                      title="เปลี่ยนเฉดสี"
                                      className="relative w-5 h-5 rounded-full border border-black/20 shrink-0 cursor-pointer overflow-hidden"
                                      style={{ backgroundColor: colorHexVal }}
                                    >
                                      <input
                                        type="color"
                                        aria-label={`เฉดสี แถวที่ ${rowNumber}`}
                                        value={colorHexVal}
                                        onChange={(e) =>
                                          handleUpdateBulkRow(row.id, {
                                            colorHex: e.target.value,
                                          })
                                        }
                                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                      />
                                    </label>
                                  ) : (
                                    <span className="w-5 h-5 rounded-full border border-dashed border-outline-variant bg-surface-container-low shrink-0" />
                                  )}
                                  <input
                                    type="text"
                                    list="quick-paste-color-presets"
                                    value={row.colorName}
                                    maxLength={40}
                                    placeholder="ไม่ระบุ"
                                    aria-label={`ชื่อสี แถวที่ ${rowNumber}`}
                                    onPaste={(e) => handleSmartCellPaste(e, idx)}
                                    onChange={(e) =>
                                      handleUpdateBulkRow(row.id, {
                                        colorName: e.target.value,
                                      })
                                    }
                                    className="w-24 h-8 px-2 rounded-lg bg-surface-container-low/70 border border-outline-variant/45 text-[12px] text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                                  />
                                </div>
                              </td>
                            )}

                            {/* Quantity */}
                            <td className="py-1.5 px-1.5 text-right">
                              <input
                                type="number"
                                min="1"
                                step="1"
                                value={row.quantity}
                                placeholder={
                                  highlightMissingQty
                                    ? "ระบุจำนวน"
                                    : idx === 0
                                      ? "10"
                                      : "0"
                                }
                                aria-label={`จำนวนใบ แถวที่ ${rowNumber}`}
                                onPaste={(e) => handleSmartCellPaste(e, idx)}
                                onChange={(e) =>
                                  handleUpdateBulkRow(row.id, {
                                    quantity: e.target.value,
                                  })
                                }
                                className={`w-20 h-8 px-2 text-right rounded-lg border text-[12.5px] font-bold text-secondary tabular-nums placeholder:font-normal focus:outline-none focus:border-primary focus:bg-surface-container-lowest ${
                                  highlightMissingQty
                                    ? "bg-amber-50 border-amber-400 placeholder:text-amber-800/80"
                                    : "bg-surface-container-low/70 border-outline-variant/45 placeholder:text-on-surface-variant/50"
                                }`}
                              />
                            </td>

                            {/* Sell Price */}
                            <td className="py-1.5 px-1.5 text-right">
                              <input
                                type="number"
                                min="0"
                                step="1"
                                value={row.sellPrice}
                                placeholder={
                                  highlightMissingSell
                                    ? "กรอกราคาขาย"
                                    : idx === 0
                                      ? "200"
                                      : "0"
                                }
                                aria-label={`ราคาขาย แถวที่ ${rowNumber}`}
                                onPaste={(e) => handleSmartCellPaste(e, idx)}
                                onChange={(e) =>
                                  handleUpdateBulkRow(row.id, {
                                    sellPrice: e.target.value,
                                  })
                                }
                                className={`w-24 h-8 px-2 text-right rounded-lg border text-[12.5px] font-bold text-primary tabular-nums placeholder:font-normal focus:outline-none focus:border-primary focus:bg-surface-container-lowest ${
                                  highlightMissingSell
                                    ? "bg-amber-50 border-amber-400 placeholder:text-amber-800/80"
                                    : "bg-surface-container-low/70 border-outline-variant/45 placeholder:text-on-surface-variant/50"
                                }`}
                              />
                            </td>

                            {/* Owner-Only Unit Cost */}
                            {isOwner && (
                              <td className="py-1.5 px-1.5 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={row.unitCost}
                                  placeholder={
                                    highlightMissingCost ? "กรอกทุน" : "ไม่ระบุ"
                                  }
                                  aria-label={`ราคาทุน แถวที่ ${rowNumber}`}
                                  onPaste={(e) => handleSmartCellPaste(e, idx)}
                                  onChange={(e) =>
                                    handleUpdateBulkRow(row.id, {
                                      unitCost: e.target.value,
                                    })
                                  }
                                  className={`w-24 h-8 px-2 text-right rounded-lg border text-[12px] font-semibold text-on-surface tabular-nums placeholder:font-normal focus:outline-none focus:border-primary focus:bg-surface-container-lowest ${
                                    highlightMissingCost
                                      ? "bg-amber-50 border-amber-400 placeholder:text-amber-800/80"
                                      : "bg-surface-container-low/70 border-outline-variant/45 placeholder:text-on-surface-variant/50"
                                  }`}
                                />
                              </td>
                            )}

                            {/* Clear / Remove Row */}
                            <td className="py-1.5 px-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleClearOrRemoveBulkRow(row.id)}
                                disabled={
                                  blank && bulkRows.length <= INITIAL_BULK_ROWS
                                }
                                aria-label={
                                  bulkRows.length > INITIAL_BULK_ROWS
                                    ? `ลบแถวที่ ${rowNumber}`
                                    : `ล้างแถวที่ ${rowNumber}`
                                }
                                title={
                                  bulkRows.length > INITIAL_BULK_ROWS
                                    ? "ลบแถวนี้"
                                    : "ล้างข้อมูลแถวนี้"
                                }
                                className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-surface-container disabled:opacity-25 cursor-pointer disabled:cursor-not-allowed"
                              >
                                <span className="material-symbols-outlined text-[15px]">
                                  close
                                </span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Add Row Footer Bar (+1 / +5 up to 50 max) */}
                <div className="px-3 py-2.5 bg-surface-container-low/65 border-t border-outline-variant/40 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      disabled={bulkRows.length >= MAX_BULK_ROWS}
                      onClick={() => handleAddBulkRows(1)}
                      className="h-8 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        add
                      </span>
                      <span>เพิ่ม 1 แถว</span>
                    </button>
                    <button
                      type="button"
                      disabled={bulkRows.length >= MAX_BULK_ROWS}
                      onClick={() => handleAddBulkRows(5)}
                      className="h-8 px-3 rounded-lg bg-surface-container-lowest hover:bg-primary-fixed/35 border border-outline-variant/55 text-primary text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        add
                      </span>
                      <span>
                        เพิ่ม{" "}
                        {Math.min(5, Math.max(0, MAX_BULK_ROWS - bulkRows.length)) ||
                          5}{" "}
                        แถว
                      </span>
                    </button>
                  </div>

                  <div className="text-[11.5px] text-on-surface-variant tabular-nums flex items-center gap-2 flex-wrap">
                    <span>
                      พร้อมนำเข้า{" "}
                      <strong className="text-on-surface">
                        {validBulkRows.length}
                      </strong>{" "}
                      รายการ
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {bulkRows.length >= MAX_BULK_ROWS
                        ? `ครบสูงสุด ${MAX_BULK_ROWS} ช่องแล้ว`
                        : `เพิ่มได้อีก ${MAX_BULK_ROWS - bulkRows.length} ช่อง (สูงสุด ${MAX_BULK_ROWS})`}
                    </span>
                  </div>
                </div>
              </div>

              {invalidBulkRows.length > 0 && (
                <div className="rounded-lg bg-error-container/35 border border-error/30 px-3 py-2 text-[11.5px] text-error font-semibold">
                  กรุณาตรวจสอบแถวที่ยังไม่ครบ:{" "}
                  {invalidBulkRows
                    .slice(0, 4)
                    .map((r) => `แถว #${r.rowNumber} (${r.error})`)
                    .join(" · ")}
                  {invalidBulkRows.length > 4
                    ? ` และอีก ${invalidBulkRows.length - 4} แถว`
                    : ""}
                </div>
              )}

              {/* Optional Collapsible Bill Info & Photo Attachment (Owner Mode Only — Hidden in Staff Mode) */}
              {isOwner && (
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
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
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
                              ? "กำลังย่อและอัปโหลดรูป..."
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
              )}

              {/* Batch Summary Bar */}
              {validBulkRows.length > 0 && (
                <div className="rounded-xl bg-primary-fixed/40 border border-primary/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-[12.5px] font-bold text-on-primary-fixed">
                      พร้อมนำเข้า {bulkTotals.skuCount} รุ่น ({validBulkRows.length} รายการ · รวม +
                      {bulkTotals.totalUnits.toLocaleString()} ใบ)
                      {bulkTotals.existingCount > 0 &&
                        ` · เพิ่มสต็อกเดิม ${bulkTotals.existingCount}`}
                      {bulkTotals.newCount > 0 &&
                        ` · สร้างใหม่ ${bulkTotals.newCount}`}
                    </p>
                    <p className="text-[11px] text-on-surface-variant mt-0.5">
                      {isOwner
                        ? bulkTotals.totalCost > 0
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
                        {bulkTotals.totalCost.toLocaleString("th-TH", {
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
                  disabled={validBulkRows.length === 0}
                  onClick={handleSubmitQuickPaste}
                  className="h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[19px]">
                    done_all
                  </span>
                  <span>
                    ยืนยันนำเข้าทั้งหมด ({validBulkRows.length} รายการ)
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Duplicate SKU Picker Popup */}
      {duplicatePickerTarget && (
        <DuplicateSkuPickerModal
          sku={duplicatePickerTarget.sku}
          role={role}
          candidates={duplicatePickerTarget.candidates}
          rowLabel={
            duplicatePickerTarget.kind === "bulk"
              ? `แถวที่ #${duplicatePickerTarget.rowNumber}`
              : undefined
          }
          allowCreateNew
          onSelectProduct={(picked) => {
            if (duplicatePickerTarget.kind === "single") {
              applySingleProductSelection(picked);
              setDuplicatePickerTarget(null);
            } else {
              handleSelectBulkDuplicateProduct(
                duplicatePickerTarget.rowId,
                picked
              );
            }
          }}
          onCreateNew={() => {
            if (duplicatePickerTarget.kind === "single") {
              setSelectedSingleProductId(undefined);
              setForceSingleCreateNew(true);
            } else {
              handleUpdateBulkRow(duplicatePickerTarget.rowId, {
                targetProductId: undefined,
                forceCreateNew: true,
              });
            }
            setDuplicatePickerTarget(null);
          }}
          onClose={() => setDuplicatePickerTarget(null)}
        />
      )}
    </div>
  );
}
