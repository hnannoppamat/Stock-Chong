import { FormEvent, useMemo, useRef, useState } from "react";
import { AccountingPaymentMethod, ProductItem } from "../types";
import { uploadPhoto } from "../utils/image";

export interface StockInItemInput {
  sku: string;
  name: string;
  category: string;
  colorName: string;
  colorHex: string;
  quantity: number;
  unitCostThb: number;
  sellPriceThb: number;
}

export interface StockInBatchPayload {
  date: string;
  billNumber: string;
  paymentMethod: AccountingPaymentMethod;
  receiptImageUrl?: string;
  items: StockInItemInput[];
}

interface StockInModalProps {
  initialMode?: "single" | "quick_paste";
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

const QUICK_PASTE_SAMPLE = `70959-EC, กระเป๋าแฟชั่น, ดำ, 55, 30
70959-EC, กระเป๋าแฟชั่น, ครีม, 30, 30
BP-204, เป้สะพายหลัง, น้ำตาล, 20, 120
WL-88, กระเป๋าสตางค์, ชมพู, 40, 45`;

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
  const seq = String(now.getHours()).padStart(2, "0") + String(now.getMinutes()).padStart(2, "0");
  return `IN-${yyyy}${mm}${dd}-${seq}`;
}

function resolveColorHex(colorName: string): string {
  const clean = colorName.trim().toLowerCase();
  if (!clean) return "#94A3B8";
  const exact = PRESET_COLORS.find((c) => c.name.toLowerCase() === clean);
  if (exact) return exact.hex;
  if (clean.includes("ดำ") || clean.includes("black")) return "#232326";
  if (clean.includes("ครีม") || clean.includes("เบจ") || clean.includes("cream") || clean.includes("beige")) return "#EFE4D2";
  if (clean.includes("น้ำตาล") || clean.includes("กากี") || clean.includes("brown")) return "#8B5E3C";
  if (clean.includes("ชมพู") || clean.includes("pink")) return "#F2A7C6";
  if (clean.includes("ขาว") || clean.includes("white")) return "#F8FAFC";
  if (clean.includes("เทา") || clean.includes("gray") || clean.includes("grey")) return "#94A3B8";
  if (clean.includes("แดง") || clean.includes("ไวน์") || clean.includes("red")) return "#DC2626";
  if (clean.includes("ฟ้า") || clean.includes("น้ำเงิน") || clean.includes("กรม") || clean.includes("blue")) return "#60A5FA";
  if (clean.includes("เขียว") || clean.includes("green")) return "#86EFAC";
  if (clean.includes("ม่วง") || clean.includes("purple")) return "#C084FC";
  if (clean.includes("เหลือง") || clean.includes("ทอง") || clean.includes("yellow")) return "#FCD34D";
  return "#C084FC";
}

function normalizeSku(raw: string): string {
  return raw.trim().toLowerCase();
}

interface ParsedPasteRow {
  lineNumber: number;
  rawLine: string;
  sku: string;
  category: string;
  colorName: string;
  quantity: number;
  unitCostThb: number;
  defaultName: string;
  defaultSellPrice: number;
  matchedProduct?: ProductItem;
  error?: string;
}

export function StockInModal({
  initialMode = "single",
  products,
  categories,
  onSubmitBatch,
  onNotify,
  onClose,
}: StockInModalProps) {
  const [mode, setMode] = useState<"single" | "quick_paste">(initialMode);

  // Shared bill header fields
  const [receiptDate, setReceiptDate] = useState<string>(getTodayIso());
  const [billNumber, setBillNumber] = useState<string>(makeDefaultBillNumber());
  const [paymentMethod, setPaymentMethod] =
    useState<AccountingPaymentMethod>("โอนธนาคาร");
  const [receiptImageUrl, setReceiptImageUrl] = useState<string>("");
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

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
  const [colorInput, setColorInput] = useState("ดำ");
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
      if (!unitCostInput && matched.landedCostThb > 0) {
        setUnitCostInput(String(matched.landedCostThb));
      }
      if (matched.sellPriceThb > 0) {
        setSellPriceInput(String(matched.sellPriceThb));
      }
      if (matched.colors && matched.colors.length > 0) {
        setColorInput(matched.colors[0].name);
      }
    }
  };

  const singleQty = Math.max(0, Math.floor(Number(quantityInput) || 0));
  const singleUnitCost = Math.max(0, Number(unitCostInput) || 0);
  const singleTotalCost = singleQty * singleUnitCost;

  // --- Tab 2: Quick Paste state ---
  const [pasteText, setPasteText] = useState("");
  const [pasteNameOverrides, setPasteNameOverrides] = useState<
    Record<number, string>
  >({});
  const [pasteSellOverrides, setPasteSellOverrides] = useState<
    Record<number, string>
  >({});
  const [pasteError, setPasteError] = useState<string | null>(null);

  const parsedPasteRows = useMemo<ParsedPasteRow[]>(() => {
    if (!pasteText.trim()) return [];
    const lines = pasteText.split(/\r?\n/);
    const rows: ParsedPasteRow[] = [];

    lines.forEach((raw, idx) => {
      const trimmed = raw.trim();
      if (!trimmed) return;

      // Skip obvious header row if pasted from spreadsheet
      const lower = trimmed.toLowerCase();
      if (
        idx === 0 &&
        (lower.includes("รหัสสินค้า") ||
          (lower.includes("sku") && lower.includes("จำนวน")))
      ) {
        return;
      }

      // Support comma or tab delimiter
      const cols = (trimmed.includes("\t") ? trimmed.split("\t") : trimmed.split(",")).map(
        (c) => c.trim()
      );

      if (cols.length < 5) {
        rows.push({
          lineNumber: idx + 1,
          rawLine: trimmed,
          sku: cols[0] || "",
          category: cols[1] || "",
          colorName: cols[2] || "",
          quantity: 0,
          unitCostThb: 0,
          defaultName: "",
          defaultSellPrice: 0,
          error: "ข้อมูลไม่ครบ 5 คอลัมน์ (รหัสสินค้า, ประเภท, สี, จำนวน, ราคาทุน)",
        });
        return;
      }

      const [sku, rawCategory, rawColor, rawQty, rawCost, optName, optSell] = cols;
      const qty = Math.floor(Number(rawQty.replace(/[, ]+/g, "")));
      const cost = Number(rawCost.replace(/[฿, ]+/g, ""));
      const matchedProduct = productBySku.get(normalizeSku(sku));

      const errors: string[] = [];
      if (!sku) errors.push("ไม่มีรหัสสินค้า");
      if (!Number.isFinite(qty) || qty <= 0) errors.push("จำนวนต้องมากกว่า 0");
      if (!Number.isFinite(cost) || cost < 0) errors.push("ราคาทุนไม่ถูกต้อง");

      const category =
        rawCategory || matchedProduct?.category || "กระเป๋าแฟชั่น";
      const colorName = rawColor || "คละสี";
      const defaultName =
        matchedProduct?.name ||
        optName ||
        `${category} รุ่น ${sku}`;
      const parsedOptSell = optSell
        ? Number(optSell.replace(/[฿, ]+/g, ""))
        : NaN;
      const defaultSellPrice =
        Number.isFinite(parsedOptSell) && parsedOptSell > 0
          ? parsedOptSell
          : matchedProduct?.sellPriceThb && matchedProduct.sellPriceThb > 0
            ? matchedProduct.sellPriceThb
            : cost > 0
              ? Math.ceil(cost * 2)
              : 0;

      rows.push({
        lineNumber: idx + 1,
        rawLine: trimmed,
        sku,
        category,
        colorName,
        quantity: Number.isFinite(qty) ? qty : 0,
        unitCostThb: Number.isFinite(cost) ? cost : 0,
        defaultName,
        defaultSellPrice,
        matchedProduct,
        error: errors.length > 0 ? errors.join(" · ") : undefined,
      });
    });

    return rows;
  }, [pasteText, productBySku]);

  const validPasteRows = useMemo(
    () => parsedPasteRows.filter((r) => !r.error),
    [parsedPasteRows]
  );

  const pasteTotals = useMemo(() => {
    const totalUnits = validPasteRows.reduce((sum, r) => sum + r.quantity, 0);
    const totalCost = validPasteRows.reduce(
      (sum, r) => sum + r.quantity * r.unitCostThb,
      0
    );
    const existingCount = validPasteRows.filter((r) => Boolean(r.matchedProduct)).length;
    const newCount = validPasteRows.length - existingCount;
    return { totalUnits, totalCost, existingCount, newCount };
  }, [validPasteRows]);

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

  const handleSubmitSingle = (e: FormEvent) => {
    e.preventDefault();
    setSingleError(null);

    const cleanSku = skuInput.trim();
    const resolvedCategory =
      categoryInput === "__custom__"
        ? customCategoryInput.trim()
        : categoryInput.trim();
    const cleanName =
      nameInput.trim() ||
      matchedSingleProduct?.name ||
      (cleanSku ? `${resolvedCategory || "สินค้า"} รุ่น ${cleanSku}` : "");
    const cleanColor = colorInput.trim() || "คละสี";
    const sellPrice =
      Number(sellPriceInput) || matchedSingleProduct?.sellPriceThb || 0;

    if (!cleanSku) {
      setSingleError("กรุณากรอกรหัสสินค้า (SKU)");
      return;
    }
    if (!cleanName) {
      setSingleError("กรุณากรอกชื่อสินค้า");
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
    if (!Number.isFinite(singleUnitCost) || singleUnitCost < 0) {
      setSingleError("กรุณาระบุราคาต้นทุนต่อหน่วยที่ถูกต้อง");
      return;
    }
    if (!matchedSingleProduct && (!Number.isFinite(sellPrice) || sellPrice <= 0)) {
      setSingleError("สำหรับสินค้าใหม่ กรุณาระบุราคาขายส่ง / ราคาขายหน้าร้าน");
      return;
    }

    onSubmitBatch({
      date: receiptDate || getTodayIso(),
      billNumber: billNumber.trim() || makeDefaultBillNumber(),
      paymentMethod,
      receiptImageUrl: receiptImageUrl || undefined,
      items: [
        {
          sku: cleanSku,
          name: cleanName,
          category: resolvedCategory,
          colorName: cleanColor,
          colorHex: resolveColorHex(cleanColor),
          quantity: singleQty,
          unitCostThb: Number(singleUnitCost.toFixed(2)),
          sellPriceThb:
            sellPrice > 0
              ? Number(sellPrice.toFixed(2))
              : matchedSingleProduct?.sellPriceThb || Math.ceil(singleUnitCost * 2),
        },
      ],
    });
    onClose();
  };

  const handleSubmitQuickPaste = () => {
    setPasteError(null);
    if (validPasteRows.length === 0) {
      setPasteError(
        "ยังไม่มีรายการที่ถูกต้อง กรุณาวางข้อมูลในรูปแบบ: รหัสสินค้า, ประเภท, สี, จำนวน, ราคาทุนต่อหน่วย"
      );
      return;
    }

    const items: StockInItemInput[] = validPasteRows.map((row) => {
      const overrideName = pasteNameOverrides[row.lineNumber]?.trim();
      const overrideSellRaw = pasteSellOverrides[row.lineNumber];
      const parsedOverrideSell =
        overrideSellRaw !== undefined && overrideSellRaw.trim() !== ""
          ? Number(overrideSellRaw)
          : NaN;

      const finalSellPrice =
        Number.isFinite(parsedOverrideSell) && parsedOverrideSell >= 0
          ? parsedOverrideSell
          : row.defaultSellPrice;

      return {
        sku: row.sku,
        name: overrideName || row.defaultName,
        category: row.category,
        colorName: row.colorName,
        colorHex: resolveColorHex(row.colorName),
        quantity: row.quantity,
        unitCostThb: Number(row.unitCostThb.toFixed(2)),
        sellPriceThb: Number(finalSellPrice.toFixed(2)),
      };
    });

    onSubmitBatch({
      date: receiptDate || getTodayIso(),
      billNumber: billNumber.trim() || makeDefaultBillNumber(),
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
                รับสินค้าเข้าสต็อก (รับของเข้าคลัง)
              </h2>
              <p className="text-[12px] text-on-surface-variant truncate">
                เพิ่มสต็อกเข้าคลังและบันทึกรายจ่ายค่าสินค้าลงหน้าบัญชีให้อัตโนมัติ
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

        {/* Body */}
        <div className="p-5 overflow-y-auto flex flex-col gap-4">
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
              <span>วางรายการสินค้าด่วน (หลายรายการ)</span>
            </button>
          </div>

          {/* Shared Bill Information Strip */}
          <div className="rounded-xl bg-surface-container-low/75 border border-outline-variant/40 p-3.5 flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                    setPaymentMethod(e.target.value as AccountingPaymentMethod)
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
                    เก็บไว้เป็นหลักฐานประกอบบิลในหน้าบัญชี (บันทึกตรง ไม่มีการอ่านด้วย AI)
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
                  <span>{isUploadingImage ? "กำลังอัปโหลด..." : "เลือกรูปบิล"}</span>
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

          {mode === "single" ? (
            /* --- TAB 1: SINGLE MANUAL STOCK-IN FORM --- */
            <form onSubmit={handleSubmitSingle} className="flex flex-col gap-3.5">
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
                    ชื่อสินค้า <span className="text-error">*</span>
                  </label>
                  <input
                    id="stockin-name"
                    type="text"
                    required
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="เช่น กระเป๋าแฟชั่นสะพายไหล่ รุ่น 70959"
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[13.5px] text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                </div>
              </div>

              {/* Category + Color */}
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
                  <label
                    htmlFor="stockin-color"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    สีสินค้า
                  </label>
                  <input
                    id="stockin-color"
                    type="text"
                    value={colorInput}
                    onChange={(e) => setColorInput(e.target.value)}
                    placeholder="เช่น ดำ, ครีม, น้ำตาล, ชมพู, คละสี"
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[13.5px] text-on-surface focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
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
                          onClick={() => setColorInput(c.name)}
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

              {/* Quantity + Unit Cost + Auto Total Cost + Sell Price */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="stockin-qty"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    จำนวนที่รับเข้า (ชิ้น/ใบ) <span className="text-error">*</span>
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

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="stockin-cost"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    ราคาต้นทุนต่อหน่วย (บาท) <span className="text-error">*</span>
                  </label>
                  <input
                    id="stockin-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={unitCostInput}
                    onChange={(e) => setUnitCostInput(e.target.value)}
                    placeholder="เช่น 30"
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[14px] font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="stockin-sell"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    ราคาขายส่ง / หน้าร้าน (บาท)
                    {!matchedSingleProduct && (
                      <span className="text-error"> *</span>
                    )}
                  </label>
                  <input
                    id="stockin-sell"
                    type="number"
                    min="0"
                    step="1"
                    required={!matchedSingleProduct}
                    value={sellPriceInput}
                    onChange={(e) => setSellPriceInput(e.target.value)}
                    placeholder={
                      singleUnitCost > 0
                        ? `แนะนำ ${Math.ceil(singleUnitCost * 2)}`
                        : "เช่น 99"
                    }
                    className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant/60 text-[14px] font-bold text-primary tabular-nums focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                  />
                </div>
              </div>

              {/* Auto-Calculated Total Cost Summary Box */}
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
                  <span>บันทึกรับเข้าสต็อก &amp; ลงบัญชี</span>
                </button>
              </div>
            </form>
          ) : (
            /* --- TAB 2: QUICK PASTE BATCH IMPORT --- */
            <div className="flex flex-col gap-3.5">
              <div className="rounded-xl bg-secondary-container/45 border border-secondary/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-bold text-on-secondary-container">
                    รูปแบบการวางข้อมูล (1 บรรทัด = 1 รายการ คั่นด้วยลูกน้ำ , หรือ Tab จาก Excel)
                  </p>
                  <p className="text-[11.5px] text-on-surface-variant font-mono mt-0.5">
                    รหัสสินค้า, ประเภท, สี, จำนวน, ราคาทุนต่อหน่วย
                  </p>
                  <p className="text-[11px] text-on-surface-variant mt-0.5">
                    ตัวอย่าง: <span className="font-mono font-semibold text-on-surface">70959-EC, กระเป๋าแฟชั่น, ดำ, 55, 30</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPasteText(QUICK_PASTE_SAMPLE);
                    setPasteError(null);
                  }}
                  className="h-8 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-primary hover:bg-primary-fixed/40 text-[11.5px] font-semibold shrink-0 cursor-pointer whitespace-nowrap"
                >
                  วางตัวอย่างทดสอบ
                </button>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="stockin-quick-paste"
                    className="text-[12px] font-semibold text-on-surface"
                  >
                    วางรายการสินค้าหลายบรรทัดที่นี่
                  </label>
                  {pasteText && (
                    <button
                      type="button"
                      onClick={() => {
                        setPasteText("");
                        setPasteNameOverrides({});
                        setPasteSellOverrides({});
                      }}
                      className="text-[11.5px] font-semibold text-error hover:underline cursor-pointer"
                    >
                      ล้างข้อความ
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
                  placeholder={`70959-EC, กระเป๋าแฟชั่น, ดำ, 55, 30\n70959-EC, กระเป๋าแฟชั่น, ครีม, 30, 30\nBP-204, เป้สะพายหลัง, น้ำตาล, 20, 120`}
                  className="w-full p-3 rounded-xl bg-surface-container-low border border-outline-variant/60 text-[13px] font-mono text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary focus:bg-surface-container-lowest resize-y"
                />
              </div>

              {/* Parsed Preview Table */}
              {parsedPasteRows.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <p className="text-[12.5px] font-bold text-on-surface">
                      ตารางตรวจสอบรายการก่อนนำเข้า ({validPasteRows.length}/{parsedPasteRows.length} บรรทัดพร้อมนำเข้า)
                    </p>
                    <div className="flex items-center gap-2 text-[11.5px] tabular-nums">
                      <span className="px-2 py-0.5 rounded-md bg-secondary-container text-on-secondary-container font-semibold">
                        อัปเดตเดิม {pasteTotals.existingCount}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-primary-fixed text-on-primary-fixed font-semibold">
                        สร้างใหม่ {pasteTotals.newCount}
                      </span>
                    </div>
                  </div>

                  <div className="border border-outline-variant/45 rounded-xl overflow-hidden bg-surface-container-lowest">
                    <div className="overflow-x-auto max-h-64">
                      <table className="w-full text-left border-collapse min-w-[720px] text-[12px]">
                        <thead className="sticky top-0 bg-surface-container-low border-b border-outline-variant/40 text-[11px] font-semibold text-on-surface-variant">
                          <tr>
                            <th className="py-2 px-3">สถานะ</th>
                            <th className="py-2 px-2.5">รหัสสินค้า</th>
                            <th className="py-2 px-2.5">ชื่อสินค้า (แก้ไขได้)</th>
                            <th className="py-2 px-2.5">ประเภท</th>
                            <th className="py-2 px-2.5">สี</th>
                            <th className="py-2 px-2.5 text-right">จำนวน</th>
                            <th className="py-2 px-2.5 text-right">ทุน/ชิ้น</th>
                            <th className="py-2 px-2.5 text-right">รวมทุน</th>
                            <th className="py-2 px-3 text-right">ราคาขาย</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container">
                          {parsedPasteRows.map((row) => {
                            const rowTotal = row.quantity * row.unitCostThb;
                            const nameVal =
                              pasteNameOverrides[row.lineNumber] ??
                              row.defaultName;
                            const sellVal =
                              pasteSellOverrides[row.lineNumber] ??
                              String(row.defaultSellPrice);

                            if (row.error) {
                              return (
                                <tr
                                  key={row.lineNumber}
                                  className="bg-error-container/35 text-error"
                                >
                                  <td className="py-2 px-3 font-bold whitespace-nowrap">
                                    บรรทัด {row.lineNumber}
                                  </td>
                                  <td colSpan={8} className="py-2 px-2.5">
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

                            return (
                              <tr
                                key={row.lineNumber}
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
                                    {row.matchedProduct ? "เพิ่มสต็อกเดิม" : "สินค้าใหม่"}
                                  </span>
                                </td>
                                <td className="py-2 px-2.5 font-mono font-semibold text-on-surface whitespace-nowrap">
                                  {row.sku}
                                </td>
                                <td className="py-2 px-2.5 min-w-[150px]">
                                  <input
                                    type="text"
                                    value={nameVal}
                                    onChange={(e) =>
                                      setPasteNameOverrides((prev) => ({
                                        ...prev,
                                        [row.lineNumber]: e.target.value,
                                      }))
                                    }
                                    className="w-full h-7 px-2 rounded-md bg-surface-container-low border border-outline-variant/45 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                  />
                                </td>
                                <td className="py-2 px-2.5 text-on-surface-variant whitespace-nowrap">
                                  {row.category}
                                </td>
                                <td className="py-2 px-2.5 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1 text-on-surface">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                                      style={{
                                        backgroundColor: resolveColorHex(
                                          row.colorName
                                        ),
                                      }}
                                    />
                                    <span>{row.colorName}</span>
                                  </span>
                                </td>
                                <td className="py-2 px-2.5 text-right font-bold text-secondary tabular-nums whitespace-nowrap">
                                  +{row.quantity.toLocaleString()}
                                </td>
                                <td className="py-2 px-2.5 text-right tabular-nums text-on-surface-variant whitespace-nowrap">
                                  ฿{row.unitCostThb.toLocaleString()}
                                </td>
                                <td className="py-2 px-2.5 text-right font-bold text-on-surface tabular-nums whitespace-nowrap">
                                  ฿{rowTotal.toLocaleString()}
                                </td>
                                <td className="py-2 px-3 text-right whitespace-nowrap">
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={sellVal}
                                    onChange={(e) =>
                                      setPasteSellOverrides((prev) => ({
                                        ...prev,
                                        [row.lineNumber]: e.target.value,
                                      }))
                                    }
                                    className="w-20 h-7 px-2 text-right rounded-md bg-surface-container-low border border-outline-variant/45 text-[12px] font-semibold text-primary tabular-nums focus:outline-none focus:border-primary"
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* Batch Total Summary */}
              <div className="rounded-xl bg-primary-fixed/40 border border-primary/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-[12.5px] font-bold text-on-primary-fixed">
                    สรุปยอดนำเข้าทั้งหมด ({validPasteRows.length} รายการ · +
                    {pasteTotals.totalUnits.toLocaleString()} ชิ้น)
                  </p>
                  <p className="text-[11px] text-on-surface-variant mt-0.5">
                    กดยืนยันครั้งเดียวเพื่อเพิ่มสต็อกทุกรายการและบันทึกรายจ่ายค่าสินค้าลงหน้าบัญชีอัตโนมัติ
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <p className="text-[11px] text-on-surface-variant">
                    ยอดรวมต้นทุนลงบัญชี
                  </p>
                  <p className="text-[22px] font-bold text-primary tabular-nums leading-tight">
                    ฿
                    {pasteTotals.totalCost.toLocaleString("th-TH", {
                      minimumFractionDigits: 0,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>
              </div>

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
                    ยืนยันนำเข้าสต็อกทั้งหมด ({validPasteRows.length} รายการ)
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
