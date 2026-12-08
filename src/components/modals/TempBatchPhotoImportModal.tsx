import { useEffect, useMemo, useRef, useState } from "react";
import { ProductColorVariant, ProductItem, RoleMode } from "../../types";
import { analyzeAndUploadProductPhoto } from "../../utils/tempBatchPhotoAnalyzer";
import { PRESET_COLORS } from "./modalConstants";

interface TempBatchPhotoImportModalProps {
  role: RoleMode;
  products: ProductItem[];
  categories: string[];
  staffNames?: string[];
  onAddCategory: (categoryName: string) => void;
  onGetAuthToken: () => Promise<string | null>;
  onSaveBatch: (items: Omit<ProductItem, "id" | "updatedAt">[]) => void;
  onClose: () => void;
}

interface AiDetectedFlags {
  sku: boolean;
  name: boolean;
  sellPrice: boolean;
  colors: boolean;
  size: boolean;
}

interface DraftPhotoItem {
  id: string;
  file: File;
  previewUrl: string;
  uploadedImageUrl: string;
  status: "queued" | "analyzing" | "ready" | "error";
  errorMessage?: string;
  selected: boolean;
  expanded: boolean;
  /** True when photo had no printed product name, so name auto-tracks "<category> <sku>" */
  nameAutoFromCategorySku: boolean;
  aiDetected: AiDetectedFlags;
  sku: string;
  name: string;
  category: string;
  stock: string;
  sellPrice: string;
  cost: string;
  colorsText: string;
  size: string;
  material: string;
  usageStyle: string;
  targetGender: string;
  searchTags: string;
}

function buildFallbackName(category: string, sku: string): string {
  const cleanCat = category.trim();
  const cleanSku = sku.trim();
  if (cleanCat && cleanSku) return `${cleanCat} ${cleanSku}`;
  return cleanCat || cleanSku;
}

const MAX_BATCH_PHOTOS = 30;
const ANALYZE_CONCURRENCY = 3;

function normalizeSku(raw: string): string {
  return raw.trim().replace(/#/g, "").toLowerCase();
}

function resolveColorHex(colorName: string): string {
  const clean = colorName.trim().toLowerCase();
  if (!clean) return "#94A3B8";
  const preset = PRESET_COLORS.find(
    (c) =>
      c.name.toLowerCase() === clean ||
      c.name.toLowerCase().includes(clean) ||
      clean.includes(c.name.toLowerCase())
  );
  if (preset) return preset.hex;
  if (clean.includes("ดำ") || clean.includes("black")) return "#232326";
  if (clean.includes("ขาว") || clean.includes("white")) return "#F8FAFC";
  if (clean.includes("ครีม") || clean.includes("เบจ")) return "#EFE4D2";
  if (clean.includes("น้ำตาล") || clean.includes("กากี")) return "#8B5E3C";
  if (clean.includes("ชมพู") || clean.includes("pink")) return "#F2A7C6";
  if (clean.includes("แดง") || clean.includes("red")) return "#DC2626";
  if (clean.includes("ฟ้า") || clean.includes("น้ำเงิน") || clean.includes("กรม"))
    return "#60A5FA";
  if (clean.includes("เขียว") || clean.includes("green")) return "#86EFAC";
  if (clean.includes("ม่วง")) return "#C084FC";
  if (clean.includes("เหลือง") || clean.includes("ทอง")) return "#FCD34D";
  return "#94A3B8";
}

function parseColorList(colorsText: string): string[] {
  return colorsText
    .split(/[,/]+/)
    .map((c) => c.trim().replace(/^สี/, "").trim())
    .filter(Boolean)
    .slice(0, 10);
}

export function TempBatchPhotoImportModal({
  role,
  products,
  categories,
  staffNames = [],
  onAddCategory,
  onGetAuthToken,
  onSaveBatch,
  onClose,
}: TempBatchPhotoImportModalProps) {
  const isOwner = role === "owner";
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addedByInputRef = useRef<HTMLInputElement>(null);
  const newCatInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  const [addedBy, setAddedBy] = useState("");
  const [addedByError, setAddedByError] = useState("");

  // Batch-level category selector (import one category at a time)
  const [batchCategory, setBatchCategory] = useState(
    categories[0] || "กระเป๋าสะพายข้าง"
  );
  const batchCategoryRef = useRef(batchCategory);
  batchCategoryRef.current = batchCategory;

  const [showInlineAddCat, setShowInlineAddCat] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryError, setNewCategoryError] = useState("");

  const [drafts, setDrafts] = useState<DraftPhotoItem[]>([]);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [isAnalyzingBatch, setIsAnalyzingBatch] = useState(false);

  const existingSkuSet = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      const key = normalizeSku(p.sku);
      if (key) set.add(key);
    });
    return set;
  }, [products]);

  useEffect(() => {
    mountedRef.current = true;
    const urls = previewUrlsRef.current;
    return () => {
      mountedRef.current = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const handleSelectBatchCategory = (nextCat: string) => {
    setBatchCategory(nextCat);
    batchCategoryRef.current = nextCat;
    setDrafts((prev) =>
      prev.map((d) => ({
        ...d,
        category: nextCat,
        name: d.nameAutoFromCategorySku
          ? buildFallbackName(nextCat, d.sku)
          : d.name,
      }))
    );
  };

  const handleCreateCategoryInline = () => {
    const clean = newCategoryName.trim().slice(0, 60);
    if (!clean) {
      setNewCategoryError("กรุณากรอกชื่อหมวดหมู่สินค้า");
      newCatInputRef.current?.focus();
      return;
    }
    const existing = categories.find(
      (c) => c.trim().toLowerCase() === clean.toLowerCase()
    );
    if (existing) {
      handleSelectBatchCategory(existing);
      setNewCategoryName("");
      setNewCategoryError("");
      setShowInlineAddCat(false);
      return;
    }
    onAddCategory(clean);
    handleSelectBatchCategory(clean);
    setNewCategoryName("");
    setNewCategoryError("");
    setShowInlineAddCat(false);
  };

  const analyzeSingleDraft = async (
    draftId: string,
    file: File,
    idToken: string
  ) => {
    if (!mountedRef.current) return;
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === draftId
          ? { ...d, status: "analyzing", errorMessage: undefined }
          : d
      )
    );

    const activeCat = batchCategoryRef.current;
    const prioritizedCategories = [
      activeCat,
      ...categories.filter((c) => c !== activeCat),
    ];

    const outcome = await analyzeAndUploadProductPhoto(
      file,
      prioritizedCategories,
      idToken
    );

    if (!mountedRef.current) return;

    if (!outcome.ok) {
      if (
        outcome.errorCode === "API_KEY_INVALID" ||
        outcome.errorCode === "API_KEY_MISSING"
      ) {
        setGlobalError(outcome.error);
      }
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === draftId
            ? {
                ...d,
                status: "error",
                uploadedImageUrl: outcome.imageUrl || d.uploadedImageUrl,
                errorMessage: outcome.error,
              }
            : d
        )
      );
      return;
    }

    const detectedSku = Boolean(outcome.data.sku.trim());
    const detectedName = Boolean(outcome.data.name.trim());
    const detectedPrice = outcome.data.sellPriceThb > 0;
    const detectedColors = outcome.data.colors.length > 0;
    const detectedSize = Boolean(outcome.data.size.trim());

    setDrafts((prev) =>
      prev.map((d) => {
        if (d.id !== draftId) return d;
        const nextCategory = batchCategoryRef.current || d.category;
        const nextSku = outcome.data.sku.trim() || d.sku;
        const printedName = outcome.data.name.trim();
        const autoName = !printedName;
        const nextName = printedName
          ? printedName
          : buildFallbackName(nextCategory, nextSku);

        return {
          ...d,
          status: "ready",
          selected: true,
          uploadedImageUrl: outcome.imageUrl,
          errorMessage: undefined,
          nameAutoFromCategorySku: autoName,
          aiDetected: {
            sku: detectedSku,
            name: detectedName,
            sellPrice: detectedPrice,
            colors: detectedColors,
            size: detectedSize,
          },
          sku: nextSku,
          name: nextName,
          category: nextCategory,
          sellPrice:
            outcome.data.sellPriceThb > 0
              ? String(outcome.data.sellPriceThb)
              : d.sellPrice,
          colorsText:
            outcome.data.colors.length > 0
              ? outcome.data.colors.join(", ")
              : d.colorsText,
          size: outcome.data.size || d.size,
          material: outcome.data.material || d.material,
          usageStyle: outcome.data.usageStyle || d.usageStyle,
          targetGender: outcome.data.targetGender || d.targetGender,
          searchTags: outcome.data.searchTags || d.searchTags,
        };
      })
    );
  };

  const runQueueAnalysis = async (itemsToProcess: { id: string; file: File }[]) => {
    if (itemsToProcess.length === 0) return;
    setIsAnalyzingBatch(true);
    setGlobalError(null);
    try {
      const idToken = (await onGetAuthToken()) || "";
      if (!idToken) {
        setGlobalError("กรุณาเข้าสู่ระบบร้านค้าก่อนใช้งาน AI วิเคราะห์รูปสินค้า");
        setDrafts((prev) =>
          prev.map((d) =>
            itemsToProcess.some((it) => it.id === d.id)
              ? {
                  ...d,
                  status: "error",
                  errorMessage: "ยังไม่ได้เข้าสู่ระบบร้านค้า",
                }
              : d
          )
        );
        return;
      }

      let cursor = 0;
      const worker = async () => {
        while (cursor < itemsToProcess.length && mountedRef.current) {
          const idx = cursor;
          cursor += 1;
          const target = itemsToProcess[idx];
          await analyzeSingleDraft(target.id, target.file, idToken);
        }
      };

      const workerCount = Math.min(ANALYZE_CONCURRENCY, itemsToProcess.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    } finally {
      if (mountedRef.current) {
        setIsAnalyzingBatch(false);
      }
    }
  };

  const handleSelectFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remainingSlots = Math.max(0, MAX_BATCH_PHOTOS - drafts.length);
    if (remainingSlots <= 0) {
      setGlobalError(`อัปโหลดได้สูงสุด ${MAX_BATCH_PHOTOS} รูปต่อครั้ง`);
      return;
    }

    const pickedFiles = Array.from(fileList).slice(0, remainingSlots);
    const activeCat = batchCategoryRef.current;
    const newDrafts: DraftPhotoItem[] = pickedFiles.map((file, idx) => {
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      return {
        id: `temp-photo-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl,
        uploadedImageUrl: "",
        status: "queued",
        selected: true,
        expanded: false,
        nameAutoFromCategorySku: true,
        aiDetected: {
          sku: false,
          name: false,
          sellPrice: false,
          colors: false,
          size: false,
        },
        sku: "",
        name: activeCat,
        category: activeCat,
        stock: "1",
        sellPrice: "",
        cost: "",
        colorsText: "",
        size: "",
        material: "",
        usageStyle: "",
        targetGender: "",
        searchTags: "",
      };
    });

    setDrafts((prev) => [...prev, ...newDrafts]);
    void runQueueAnalysis(newDrafts.map((d) => ({ id: d.id, file: d.file })));
  };

  const handleUpdateDraft = (id: string, patch: Partial<DraftPhotoItem>) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.id !== id) return d;
        const next: DraftPhotoItem = { ...d, ...patch };
        // If user manually edits the name, stop auto-overwriting it
        if (patch.name !== undefined && patch.nameAutoFromCategorySku === undefined) {
          next.nameAutoFromCategorySku = false;
        } else if (
          next.nameAutoFromCategorySku &&
          (patch.sku !== undefined || patch.category !== undefined)
        ) {
          next.name = buildFallbackName(next.category, next.sku);
        }
        return next;
      })
    );
  };

  const handleRemoveDraft = (id: string) => {
    setDrafts((prev) => {
      const target = prev.find((d) => d.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((d) => d.id !== id);
    });
  };

  const handleRetryDraft = (draft: DraftPhotoItem) => {
    void runQueueAnalysis([{ id: draft.id, file: draft.file }]);
  };

  const stats = useMemo(() => {
    let analyzing = 0;
    let ready = 0;
    let errored = 0;
    let selectedReady = 0;
    drafts.forEach((d) => {
      if (d.status === "queued" || d.status === "analyzing") analyzing += 1;
      else if (d.status === "ready") {
        ready += 1;
        if (d.selected) selectedReady += 1;
      } else if (d.status === "error") {
        errored += 1;
        if (d.selected && (d.name.trim() || d.sku.trim())) selectedReady += 1;
      }
    });
    return { analyzing, ready, errored, selectedReady };
  }, [drafts]);

  const handleSaveSelected = () => {
    const cleanAddedBy = addedBy.trim().slice(0, 80);
    if (!cleanAddedBy) {
      setAddedByError("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนบันทึก");
      addedByInputRef.current?.focus();
      return;
    }

    const toSave = drafts.filter(
      (d) =>
        d.selected &&
        d.status !== "analyzing" &&
        d.status !== "queued" &&
        (d.name.trim() || d.sku.trim() || d.uploadedImageUrl)
    );
    if (toSave.length === 0) return;

    const payloads: Omit<ProductItem, "id" | "updatedAt">[] = toSave.map(
      (d, idx) => {
        const cleanSku =
          d.sku.trim() ||
          `IMG-${String(Date.now()).slice(-4)}${String(idx + 1).padStart(2, "0")}`;
        const cleanCategory = d.category.trim() || batchCategory;
        const cleanName = d.nameAutoFromCategorySku
          ? buildFallbackName(cleanCategory, cleanSku)
          : d.name.trim() || buildFallbackName(cleanCategory, cleanSku);
        const totalStock = Math.max(0, parseInt(d.stock, 10) || 0);
        const parsedColors: ProductColorVariant[] = parseColorList(
          d.colorsText
        ).map((cName, cIdx, arr) => ({
          name: cName.slice(0, 40),
          hex: resolveColorHex(cName),
          stock:
            cIdx === 0
              ? Math.max(
                  0,
                  totalStock - Math.floor(totalStock / arr.length) * (arr.length - 1)
                )
              : Math.floor(totalStock / arr.length),
        }));

        return {
          name: cleanName.slice(0, 140),
          sku: cleanSku.slice(0, 64),
          origin: "cn",
          category: cleanCategory.slice(0, 80),
          stock: totalStock,
          lowThreshold: 5,
          landedCostThb: isOwner ? Math.max(0, parseFloat(d.cost) || 0) : 0,
          sellPriceThb: Math.max(0, parseFloat(d.sellPrice) || 0),
          imageUrl: d.uploadedImageUrl || undefined,
          colors: parsedColors.length > 0 ? parsedColors : undefined,
          size: d.size.trim().slice(0, 100) || undefined,
          material: d.material.trim().slice(0, 100) || undefined,
          usageStyle: d.usageStyle.trim().slice(0, 100) || undefined,
          targetGender: d.targetGender.trim().slice(0, 60) || undefined,
          searchTags: d.searchTags.trim().slice(0, 300) || undefined,
          addedBy: cleanAddedBy,
        };
      }
    );

    onSaveBatch(payloads);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-on-surface/55 flex items-end md:items-center justify-center p-0 md:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="อัปโหลดหลายรูปให้ AI วิเคราะห์และเพิ่มสินค้า"
        className="w-full max-w-4xl bg-surface-container-lowest rounded-t-3xl md:rounded-2xl shadow-xl border border-outline-variant/40 max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-outline-variant/30 bg-surface-container-low/60 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[22px]">
                add_photo_alternate
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[16px] font-bold text-on-surface truncate">
                  อัปโหลดหลายรูปให้ AI วิเคราะห์ข้อมูลสินค้า
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-900 text-[10.5px] font-bold">
                  ฟีเจอร์ชั่วคราว
                </span>
              </div>
              <p className="text-[12px] text-on-surface-variant truncate">
                เลือกหมวดหมู่แล้วอัปโหลดหลายรูป AI วิเคราะห์รายละเอียดให้ทั้งหมด กรอกเพิ่มเฉพาะส่วนที่ไม่มีในรูป
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
            <span>ปิด</span>
          </button>
        </div>

        {/* Hidden Multi-File Input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          className="hidden"
          onChange={(e) => {
            handleSelectFiles(e.target.files);
            e.currentTarget.value = "";
          }}
        />

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 flex flex-col gap-3.5">
          {/* Top Setup Row: Added By + Batch Category (import one category at a time) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Mandatory Added By */}
            <div
              className={`rounded-xl border p-3 flex flex-col gap-1.5 ${
                addedByError
                  ? "bg-error-container/30 border-error/60"
                  : "bg-primary-fixed/20 border-primary/30"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="temp-batch-added-by"
                  className="text-[12px] font-bold text-on-surface flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px] text-primary">
                    person
                  </span>
                  <span>
                    ชื่อผู้เพิ่มสินค้า <span className="text-error">*</span>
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
                      addedBy.trim().toLowerCase() === sName.toLowerCase();
                    return (
                      <button
                        key={sName}
                        type="button"
                        onClick={() => {
                          setAddedBy(sName);
                          if (addedByError) setAddedByError("");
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
                id="temp-batch-added-by"
                type="text"
                maxLength={80}
                value={addedBy}
                onChange={(e) => {
                  setAddedBy(e.target.value);
                  if (addedByError) setAddedByError("");
                }}
                placeholder="กรอกชื่อผู้เพิ่มสินค้า เช่น น้องแพร, พี่แอน"
                className={`w-full h-10 px-3 rounded-lg bg-surface-container-lowest border text-[13px] text-on-surface focus:outline-none ${
                  addedByError
                    ? "border-error focus:border-error"
                    : "border-outline-variant/60 focus:border-primary"
                }`}
              />
              {addedByError && (
                <p className="text-[11px] font-semibold text-error">
                  {addedByError}
                </p>
              )}
            </div>

            {/* Batch Category Picker + Inline Add Category */}
            <div className="rounded-xl border border-secondary/35 bg-secondary-fixed/20 p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="temp-batch-category"
                  className="text-[12px] font-bold text-on-surface flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px] text-secondary">
                    category
                  </span>
                  <span>หมวดหมู่สินค้าที่กำลังเพิ่ม (ทีละหมวด)</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setShowInlineAddCat((prev) => !prev);
                    setNewCategoryError("");
                    if (!showInlineAddCat) {
                      window.setTimeout(() => newCatInputRef.current?.focus(), 40);
                    }
                  }}
                  className="text-[11.5px] font-bold text-primary hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                >
                  <span className="material-symbols-outlined text-[15px]">
                    {showInlineAddCat ? "close" : "add"}
                  </span>
                  <span>{showInlineAddCat ? "ปิด" : "เพิ่มหมวดหมู่ใหม่"}</span>
                </button>
              </div>

              <select
                id="temp-batch-category"
                value={batchCategory}
                onChange={(e) => handleSelectBatchCategory(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-[13px] font-semibold text-on-surface focus:outline-none focus:border-primary"
              >
                {!categories.includes(batchCategory) && batchCategory && (
                  <option value={batchCategory}>{batchCategory}</option>
                )}
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              {showInlineAddCat && (
                <div className="flex flex-col gap-1.5 pt-1.5 border-t border-secondary/25">
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={newCatInputRef}
                      type="text"
                      maxLength={60}
                      value={newCategoryName}
                      onChange={(e) => {
                        setNewCategoryName(e.target.value);
                        if (newCategoryError) setNewCategoryError("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleCreateCategoryInline();
                        }
                      }}
                      placeholder="พิมพ์ชื่อหมวดหมู่ใหม่ เช่น กระเป๋าเดินทาง"
                      className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-primary/50 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={handleCreateCategoryInline}
                      className="h-9 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[12px] font-bold cursor-pointer shrink-0"
                    >
                      เพิ่ม
                    </button>
                  </div>
                  {newCategoryError && (
                    <p className="text-[11px] font-semibold text-error">
                      {newCategoryError}
                    </p>
                  )}
                </div>
              )}
              <p className="text-[11px] text-on-surface-variant">
                รูปทั้งหมดที่อัปโหลดในชุดนี้จะถูกจัดอยู่ในหมวด{" "}
                <span className="font-bold text-on-surface">{batchCategory}</span>
              </p>
            </div>
          </div>

          {/* Multi-Photo Upload Zone */}
          <div className="rounded-xl border-2 border-dashed border-primary/45 bg-primary-fixed/15 p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[24px]">
                  photo_library
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-[13.5px] font-bold text-on-surface">
                  อัปโหลดรูปสินค้าหมวด &ldquo;{batchCategory}&rdquo; (สูงสุด{" "}
                  {MAX_BATCH_PHOTOS} รูปต่อครั้ง)
                </p>
                <p className="text-[11.5px] text-on-surface-variant">
                  อัปโหลดแล้ว {drafts.length}/{MAX_BATCH_PHOTOS} รูป ·{" "}
                  {stats.analyzing > 0
                    ? `AI กำลังวิเคราะห์อีก ${stats.analyzing} รูป...`
                    : stats.ready > 0
                      ? `AI วิเคราะห์ครบแล้ว ${stats.ready} รูป (กรอกเพิ่มเฉพาะช่องที่ไม่มีในรูป)`
                      : "AI จะอ่านรายละเอียด ชื่อ สี ขนาด วัสดุ ให้อัตโนมัติ"}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={drafts.length >= MAX_BATCH_PHOTOS}
              onClick={() => fileInputRef.current?.click()}
              className="h-10 px-4 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13px] font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 shrink-0 w-full sm:w-auto justify-center"
            >
              <span className="material-symbols-outlined text-[18px]">
                add_photo_alternate
              </span>
              <span>
                {drafts.length > 0 ? "+ เพิ่มรูปสินค้าอีก" : "เลือกรูปสินค้าหลายรูป"}
              </span>
            </button>
          </div>

          {/* Global AI Error Banner */}
          {globalError && (
            <div
              role="alert"
              className="rounded-xl bg-error-container/70 border border-error/45 px-3.5 py-2.5 text-[12px] font-medium text-on-error-container flex items-start gap-2"
            >
              <span className="material-symbols-outlined text-[18px] text-error shrink-0 mt-0.5">
                error
              </span>
              <span>{globalError}</span>
            </div>
          )}

          {/* Live Batch Progress Bar */}
          {drafts.length > 0 && stats.analyzing > 0 && (
            <div className="rounded-xl bg-surface-container-low border border-outline-variant/40 px-3.5 py-2.5 flex items-center gap-3">
              <span className="material-symbols-outlined text-[20px] text-primary animate-spin shrink-0">
                progress_activity
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between text-[12px] font-semibold text-on-surface mb-1 tabular-nums">
                  <span>AI กำลังวิเคราะห์รายละเอียดจากรูปภาพ...</span>
                  <span>
                    {drafts.length - stats.analyzing} / {drafts.length} รูป
                  </span>
                </div>
                <div className="h-2 rounded-full bg-surface-container overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300"
                    style={{
                      width: `${Math.max(
                        8,
                        Math.round(
                          ((drafts.length - stats.analyzing) / drafts.length) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Analyzed Product Draft Cards */}
          {drafts.length > 0 && (
            <div className="flex flex-col gap-3">
              {drafts.map((draft, idx) => {
                const isBusy =
                  draft.status === "queued" || draft.status === "analyzing";
                const isDupSku =
                  Boolean(draft.sku.trim()) &&
                  existingSkuSet.has(normalizeSku(draft.sku));
                const colorChips = parseColorList(draft.colorsText);
                const aiSpecs = [
                  draft.size && `ขนาด: ${draft.size}`,
                  draft.material && `วัสดุ: ${draft.material}`,
                  draft.usageStyle && `ใช้งาน: ${draft.usageStyle}`,
                  draft.targetGender && draft.targetGender,
                ].filter(Boolean) as string[];

                const missingSku = !draft.aiDetected.sku;
                const missingPrice = !draft.aiDetected.sellPrice;
                const missingSize = !draft.aiDetected.size;
                const missingColors = !draft.aiDetected.colors;

                return (
                  <div
                    key={draft.id}
                    className={`rounded-xl border p-3 transition-colors flex flex-col gap-2.5 ${
                      draft.status === "error"
                        ? "bg-error-container/20 border-error/45"
                        : !draft.selected
                          ? "bg-surface-container-low/50 border-outline-variant/40 opacity-65"
                          : "bg-surface-container-lowest border-outline-variant/55"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {/* Select Checkbox + Photo Preview */}
                      <div className="flex flex-col items-center gap-1.5 shrink-0">
                        <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden bg-surface-container border border-outline-variant/45">
                          <img
                            src={draft.previewUrl}
                            alt={draft.name || `รูปที่ ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                          {isBusy && (
                            <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center text-white gap-1">
                              <span className="material-symbols-outlined text-[22px] animate-spin">
                                progress_activity
                              </span>
                              <span className="text-[10px] font-bold">
                                AI อ่านรูป...
                              </span>
                            </div>
                          )}
                          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono font-bold">
                            #{idx + 1}
                          </span>
                        </div>
                        <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-on-surface cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={draft.selected}
                            onChange={(e) =>
                              handleUpdateDraft(draft.id, {
                                selected: e.target.checked,
                              })
                            }
                            className="accent-primary w-3.5 h-3.5 cursor-pointer"
                          />
                          <span>นำเข้า</span>
                        </label>
                      </div>

                      {/* Card Content */}
                      <div className="flex-1 min-w-0 flex flex-col gap-2">
                        {/* Status + Actions Header */}
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {draft.status === "ready" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-300 text-emerald-800 text-[10.5px] font-bold">
                                <span className="material-symbols-outlined text-[13px]">
                                  check_circle
                                </span>
                                <span>AI วิเคราะห์แล้ว</span>
                              </span>
                            )}
                            {draft.status === "analyzing" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary-fixed text-on-primary-fixed text-[10.5px] font-bold">
                                <span className="material-symbols-outlined text-[13px] animate-spin">
                                  progress_activity
                                </span>
                                <span>กำลังวิเคราะห์...</span>
                              </span>
                            )}
                            {draft.status === "queued" && (
                              <span className="px-2 py-0.5 rounded-md bg-surface-container text-on-surface-variant text-[10.5px] font-semibold">
                                รอคิววิเคราะห์...
                              </span>
                            )}
                            {draft.status === "error" && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-error-container text-error text-[10.5px] font-bold">
                                <span className="material-symbols-outlined text-[13px]">
                                  error
                                </span>
                                <span>
                                  {draft.errorMessage || "วิเคราะห์ไม่สำเร็จ"}
                                </span>
                              </span>
                            )}
                            {isDupSku && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-900 text-[10.5px] font-bold">
                                รหัสซ้ำในคลัง
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {draft.status === "error" && (
                              <button
                                type="button"
                                onClick={() => handleRetryDraft(draft)}
                                className="h-7 px-2 rounded-lg bg-surface-container hover:bg-primary-fixed text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  refresh
                                </span>
                                <span>ลองใหม่</span>
                              </button>
                            )}
                            {!isBusy && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateDraft(draft.id, {
                                    expanded: !draft.expanded,
                                  })
                                }
                                className="h-7 px-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  {draft.expanded ? "expand_less" : "edit"}
                                </span>
                                <span>
                                  {draft.expanded ? "ย่อ" : "แก้ไขทั้งหมด"}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveDraft(draft.id)}
                              aria-label={`ลบรูปที่ ${idx + 1}`}
                              className="w-7 h-7 rounded-lg hover:bg-error-container/50 text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[16px]">
                                delete
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* COMPACT AUTO-FILLED SUMMARY (Default Mode — user doesn't have to fill every box!) */}
                        {!draft.expanded && !isBusy && (
                          <>
                            {/* AI-extracted summary */}
                            <div className="flex flex-col gap-1.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                {draft.name && (
                                  <span className="text-[13.5px] font-bold text-on-surface">
                                    {draft.name}
                                  </span>
                                )}
                                {draft.sku && draft.aiDetected.sku && (
                                  <span className="px-1.5 py-0.5 rounded bg-surface-container text-on-surface font-mono text-[11px] font-semibold">
                                    #{draft.sku}
                                  </span>
                                )}
                                {draft.sellPrice && draft.aiDetected.sellPrice && (
                                  <span className="px-2 py-0.5 rounded bg-primary/10 text-primary text-[11.5px] font-bold tabular-nums">
                                    ฿{Number(draft.sellPrice).toLocaleString()}
                                  </span>
                                )}
                                <span className="px-1.5 py-0.5 rounded bg-secondary/10 text-secondary text-[10.5px] font-semibold">
                                  {draft.category}
                                </span>
                              </div>

                              {/* Colors + Specs detected from image */}
                              {(colorChips.length > 0 || aiSpecs.length > 0) && (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {colorChips.map((c) => (
                                    <span
                                      key={c}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/40 text-[11px] text-on-surface"
                                    >
                                      <span
                                        className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                                        style={{
                                          backgroundColor: resolveColorHex(c),
                                        }}
                                      />
                                      <span>{c}</span>
                                    </span>
                                  ))}
                                  {aiSpecs.map((spec) => (
                                    <span
                                      key={spec}
                                      className="px-2 py-0.5 rounded-md bg-surface-container-low text-on-surface-variant text-[11px]"
                                    >
                                      {spec}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Only Missing / Not-in-Photo Fields + Stock/Cost */}
                            <div
                              className={`rounded-lg border p-2 flex flex-col gap-1.5 ${
                                missingSku || missingPrice || missingSize || missingColors
                                  ? "bg-amber-50/70 border-amber-300/70"
                                  : "bg-surface-container-low/70 border-outline-variant/40"
                              }`}
                            >
                              <span
                                className={`text-[10.5px] font-bold flex items-center gap-1 ${
                                  missingSku || missingPrice || missingSize || missingColors
                                    ? "text-amber-900"
                                    : "text-on-surface-variant"
                                }`}
                              >
                                <span className="material-symbols-outlined text-[13px]">
                                  edit
                                </span>
                                <span>
                                  {missingSku || missingPrice || missingSize || missingColors
                                    ? "ส่วนที่ไม่มีในรูป (กรอกเพิ่มเติมได้ · เว้นว่างได้)"
                                    : "กำหนดจำนวนสต็อก / ต้นทุนเพิ่มเติม"}
                                </span>
                              </span>
                              <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                                {missingSku && (
                                  <div className="sm:col-span-3">
                                    <label className="block text-[10px] font-semibold text-amber-950 mb-0.5">
                                      รหัสสินค้า (SKU)
                                    </label>
                                    <input
                                      type="text"
                                      value={draft.sku}
                                      maxLength={64}
                                      placeholder="ไม่พบในรูป"
                                      onChange={(e) =>
                                        handleUpdateDraft(draft.id, {
                                          sku: e.target.value,
                                        })
                                      }
                                      className={`w-full h-8 px-2 rounded-lg bg-white border text-[12px] font-mono text-on-surface focus:outline-none focus:border-primary ${
                                        isDupSku
                                          ? "border-amber-500"
                                          : "border-amber-300"
                                      }`}
                                    />
                                  </div>
                                )}
                                {missingPrice && (
                                  <div className="sm:col-span-3">
                                    <label className="block text-[10px] font-semibold text-amber-950 mb-0.5">
                                      ราคาขาย (฿)
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="1"
                                      value={draft.sellPrice}
                                      placeholder="กรอกราคาขาย"
                                      onChange={(e) =>
                                        handleUpdateDraft(draft.id, {
                                          sellPrice: e.target.value,
                                        })
                                      }
                                      className="w-full h-8 px-2 rounded-lg bg-white border border-amber-300 text-[12px] font-bold text-primary tabular-nums focus:outline-none focus:border-primary"
                                    />
                                  </div>
                                )}
                                {missingSize && (
                                  <div className="sm:col-span-3">
                                    <label className="block text-[10px] font-semibold text-amber-950 mb-0.5">
                                      ขนาด / ไซส์
                                    </label>
                                    <input
                                      type="text"
                                      value={draft.size}
                                      maxLength={100}
                                      placeholder="เช่น 25×18 ซม. / ไซส์ M"
                                      onChange={(e) =>
                                        handleUpdateDraft(draft.id, {
                                          size: e.target.value,
                                        })
                                      }
                                      className="w-full h-8 px-2 rounded-lg bg-white border border-amber-300 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                    />
                                  </div>
                                )}
                                {missingColors && (
                                  <div className="sm:col-span-3">
                                    <label className="block text-[10px] font-semibold text-amber-950 mb-0.5">
                                      สีสินค้า
                                    </label>
                                    <input
                                      type="text"
                                      value={draft.colorsText}
                                      placeholder="เช่น ดำ, ครีม"
                                      onChange={(e) =>
                                        handleUpdateDraft(draft.id, {
                                          colorsText: e.target.value,
                                        })
                                      }
                                      className="w-full h-8 px-2 rounded-lg bg-white border border-amber-300 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                    />
                                  </div>
                                )}
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-semibold text-amber-950 mb-0.5">
                                    จำนวน (ใบ)
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    value={draft.stock}
                                    onChange={(e) =>
                                      handleUpdateDraft(draft.id, {
                                        stock: e.target.value,
                                      })
                                    }
                                    className="w-full h-8 px-2 rounded-lg bg-white border border-amber-300/80 text-[12px] font-bold text-secondary tabular-nums focus:outline-none focus:border-primary"
                                  />
                                </div>
                                {isOwner && (
                                  <div className="sm:col-span-2">
                                    <label className="block text-[10px] font-semibold text-amber-950 mb-0.5">
                                      ต้นทุน (฿)
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      value={draft.cost}
                                      placeholder="ไม่ระบุ"
                                      onChange={(e) =>
                                        handleUpdateDraft(draft.id, {
                                          cost: e.target.value,
                                        })
                                      }
                                      className="w-full h-8 px-2 rounded-lg bg-white border border-amber-300/80 text-[12px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          </>
                        )}

                        {/* FULL EDITABLE VIEW (Only when user taps "แก้ไขทั้งหมด") */}
                        {draft.expanded && !isBusy && (
                          <div className="flex flex-col gap-2 pt-1 border-t border-outline-variant/30">
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                              <div className="sm:col-span-3">
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  รหัสสินค้า (SKU)
                                </label>
                                <input
                                  type="text"
                                  value={draft.sku}
                                  maxLength={64}
                                  placeholder="สร้างอัตโนมัติถ้าว่าง"
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      sku: e.target.value,
                                    })
                                  }
                                  className={`w-full h-8 px-2 rounded-lg border text-[12px] font-mono text-on-surface focus:outline-none focus:border-primary ${
                                    isDupSku
                                      ? "bg-amber-50 border-amber-400"
                                      : "bg-surface-container-low border-outline-variant/50"
                                  }`}
                                />
                              </div>
                              <div className="sm:col-span-5">
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  ชื่อสินค้า
                                </label>
                                <input
                                  type="text"
                                  value={draft.name}
                                  maxLength={140}
                                  placeholder="ชื่อสินค้า"
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      name: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                />
                              </div>
                              <div className="sm:col-span-4">
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  หมวดหมู่
                                </label>
                                <select
                                  value={draft.category}
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      category: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                >
                                  {!categories.includes(draft.category) &&
                                    draft.category && (
                                      <option value={draft.category}>
                                        {draft.category}
                                      </option>
                                    )}
                                  {categories.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                              <div className="sm:col-span-2">
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  จำนวน (ใบ)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  value={draft.stock}
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      stock: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] font-bold text-secondary tabular-nums focus:outline-none focus:border-primary"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  ราคาขาย (฿)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={draft.sellPrice}
                                  placeholder="กรอกราคาขาย"
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      sellPrice: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] font-bold text-primary tabular-nums focus:outline-none focus:border-primary"
                                />
                              </div>
                              {isOwner && (
                                <div className="sm:col-span-2">
                                  <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                    ต้นทุน (฿)
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={draft.cost}
                                    placeholder="ไม่ระบุ"
                                    onChange={(e) =>
                                      handleUpdateDraft(draft.id, {
                                        cost: e.target.value,
                                      })
                                    }
                                    className="w-full h-8 px-2 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                                  />
                                </div>
                              )}
                              <div
                                className={
                                  isOwner
                                    ? "col-span-2 sm:col-span-5"
                                    : "col-span-2 sm:col-span-7"
                                }
                              >
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  สีที่พบ (คั่นด้วย ,)
                                </label>
                                <input
                                  type="text"
                                  value={draft.colorsText}
                                  placeholder="เช่น ดำ, ครีม, น้ำตาล"
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      colorsText: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                              <input
                                type="text"
                                value={draft.size}
                                placeholder="ขนาด"
                                aria-label="ขนาดสินค้า"
                                onChange={(e) =>
                                  handleUpdateDraft(draft.id, {
                                    size: e.target.value,
                                  })
                                }
                                className="h-7 px-2 rounded-md bg-surface-container-low/70 border border-outline-variant/40 text-[11px] text-on-surface focus:outline-none focus:border-primary"
                              />
                              <input
                                type="text"
                                value={draft.material}
                                placeholder="วัสดุ/ผ้า"
                                aria-label="วัสดุสินค้า"
                                onChange={(e) =>
                                  handleUpdateDraft(draft.id, {
                                    material: e.target.value,
                                  })
                                }
                                className="h-7 px-2 rounded-md bg-surface-container-low/70 border border-outline-variant/40 text-[11px] text-on-surface focus:outline-none focus:border-primary"
                              />
                              <input
                                type="text"
                                value={draft.usageStyle}
                                placeholder="รูปแบบใช้งาน"
                                aria-label="รูปแบบใช้งาน"
                                onChange={(e) =>
                                  handleUpdateDraft(draft.id, {
                                    usageStyle: e.target.value,
                                  })
                                }
                                className="h-7 px-2 rounded-md bg-surface-container-low/70 border border-outline-variant/40 text-[11px] text-on-surface focus:outline-none focus:border-primary"
                              />
                              <input
                                type="text"
                                value={draft.targetGender}
                                placeholder="กลุ่มผู้ใช้/เพศ"
                                aria-label="กลุ่มผู้ใช้"
                                onChange={(e) =>
                                  handleUpdateDraft(draft.id, {
                                    targetGender: e.target.value,
                                  })
                                }
                                className="h-7 px-2 rounded-md bg-surface-container-low/70 border border-outline-variant/40 text-[11px] text-on-surface focus:outline-none focus:border-primary"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-outline-variant/30 bg-surface-container-low/60 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <span className="text-[12px] text-on-surface-variant tabular-nums">
            {drafts.length === 0
              ? `พร้อมเพิ่มสินค้าในหมวด "${batchCategory}"`
              : `เลือกนำเข้า ${stats.selectedReady} / ${drafts.length} รายการ (หมวด ${batchCategory})`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl bg-surface-container text-on-surface-variant hover:text-on-surface text-[13px] font-semibold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={isAnalyzingBatch || stats.selectedReady === 0}
              onClick={handleSaveSelected}
              className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13px] font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[18px]">
                done_all
              </span>
              <span>
                บันทึกเข้าคลังทั้งหมด ({stats.selectedReady} รายการ)
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
