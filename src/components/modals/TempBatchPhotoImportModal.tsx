import { useEffect, useMemo, useRef, useState } from "react";
import { ProductColorVariant, ProductItem, RoleMode } from "../../types";
import {
  analyzeBatchProductPhoto,
  BatchPhotoAiResult,
} from "../../utils/batchPhotoAiAnalyzer";
import { uploadPhoto } from "../../utils/image";
import { sanitizeExtraCategories } from "../../utils/productCategories";
import { PRESET_COLORS } from "./modalConstants";

export interface BatchProductSaveResult {
  ok: boolean;
  savedCount: number;
  savedIndices: number[];
  failedIndices: number[];
  errorMessage?: string;
}

interface TempBatchPhotoImportModalProps {
  role: RoleMode;
  products: ProductItem[];
  categories: string[];
  staffNames?: string[];
  onAddCategory: (categoryName: string) => void;
  onSaveBatch: (
    items: Omit<ProductItem, "id" | "updatedAt">[]
  ) => void | BatchProductSaveResult | Promise<void | BatchProductSaveResult>;
  onClose: () => void;
}

interface DraftPhotoItem {
  id: string;
  file: File;
  previewUrl: string;
  uploadedImageUrl: string;
  uploadStatus: "queued" | "uploading" | "done" | "error";
  uploadError?: string;
  aiStatus: "idle" | "queued" | "analyzing" | "done" | "error";
  aiError?: string;
  selected: boolean;
  showExtra: boolean;
  /** Automatically tracks "<category> <sku>" until user edits product name manually */
  nameAutoFromCategorySku: boolean;
  sku: string;
  name: string;
  category: string;
  secondaryCategory: string;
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

const MAX_BATCH_PHOTOS = 30;
const UPLOAD_CONCURRENCY = 4;
const AI_CONCURRENCY = 2;

function normalizeSku(raw: string): string {
  return raw.trim().replace(/#/g, "").toLowerCase();
}

function buildFallbackName(category: string, sku: string): string {
  const cleanCat = category.trim();
  const cleanSku = sku.trim();
  if (cleanCat && cleanSku) return `${cleanCat} ${cleanSku}`;
  return cleanCat || cleanSku;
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
    .slice(0, 12);
}

export function TempBatchPhotoImportModal({
  role,
  products,
  categories,
  staffNames = [],
  onAddCategory,
  onSaveBatch,
  onClose,
}: TempBatchPhotoImportModalProps) {
  const isOwner = role === "owner";
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addedByInputRef = useRef<HTMLInputElement>(null);
  const newCatInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  const [addedBy, setAddedBy] = useState(() => {
    try {
      return (
        window.localStorage.getItem("denewstock_last_staff_name_v1") || ""
      );
    } catch {
      return "";
    }
  });
  const [addedByError, setAddedByError] = useState("");
  const [isSavingBatch, setIsSavingBatch] = useState(false);
  const [saveBatchError, setSaveBatchError] = useState<string | null>(null);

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
  const [limitNotice, setLimitNotice] = useState<string | null>(null);
  const [isUploadingBatch, setIsUploadingBatch] = useState(false);
  const [autoAnalyzeOnUpload, setAutoAnalyzeOnUpload] = useState(false);
  const [aiGlobalNotice, setAiGlobalNotice] = useState<string | null>(null);
  const [zoomedPreviewUrl, setZoomedPreviewUrl] = useState<string | null>(null);
  const aiCancelRef = useRef(false);
  const autoAnalyzeRef = useRef(autoAnalyzeOnUpload);
  autoAnalyzeRef.current = autoAnalyzeOnUpload;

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
        secondaryCategory:
          d.secondaryCategory.trim().toLowerCase() ===
          nextCat.trim().toLowerCase()
            ? ""
            : d.secondaryCategory,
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

  const uploadSingleDraft = async (draftId: string, file: File) => {
    if (!mountedRef.current) return;
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === draftId
          ? { ...d, uploadStatus: "uploading", uploadError: undefined }
          : d
      )
    );
    try {
      const res = await uploadPhoto(file, {
        folder: "products",
        maxDimension: 800,
        quality: 0.72,
      });
      if (!mountedRef.current) return;
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === draftId
            ? {
                ...d,
                uploadStatus: "done",
                uploadedImageUrl: res.url,
                uploadError: undefined,
              }
            : d
        )
      );
    } catch (err) {
      if (!mountedRef.current) return;
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === draftId
            ? {
                ...d,
                uploadStatus: "error",
                uploadError:
                  err instanceof Error && err.message
                    ? err.message
                    : "อัปโหลดรูปไม่สำเร็จ กรุณากดลองใหม่",
              }
            : d
        )
      );
    }
  };

  const runQueueUpload = async (itemsToUpload: { id: string; file: File }[]) => {
    if (itemsToUpload.length === 0) return;
    setIsUploadingBatch(true);
    try {
      let cursor = 0;
      const worker = async () => {
        while (cursor < itemsToUpload.length && mountedRef.current) {
          const idx = cursor;
          cursor += 1;
          const target = itemsToUpload[idx];
          await uploadSingleDraft(target.id, target.file);
        }
      };
      const workerCount = Math.min(UPLOAD_CONCURRENCY, itemsToUpload.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    } finally {
      if (mountedRef.current) {
        setIsUploadingBatch(false);
      }
    }
  };

  const applyAiResultToDraft = (
    draft: DraftPhotoItem,
    data: BatchPhotoAiResult
  ): DraftPhotoItem => {
    const nextSku = draft.sku.trim() ? draft.sku : data.sku;
    let nextName = draft.name;
    let nextNameAuto = draft.nameAutoFromCategorySku;

    if (draft.nameAutoFromCategorySku) {
      if (data.name) {
        nextName =
          nextSku && !data.name.toLowerCase().includes(nextSku.toLowerCase())
            ? `${data.name} ${nextSku}`.slice(0, 140)
            : data.name.slice(0, 140);
        nextNameAuto = false;
      } else if (nextSku) {
        nextName = buildFallbackName(draft.category, nextSku);
      }
    }

    return {
      ...draft,
      aiStatus: "done",
      aiError: undefined,
      sku: nextSku,
      name: nextName,
      nameAutoFromCategorySku: nextNameAuto,
      sellPrice:
        !draft.sellPrice.trim() && data.sellPriceThb !== null
          ? String(data.sellPriceThb)
          : draft.sellPrice,
      cost:
        isOwner && !draft.cost.trim() && data.landedCostThb !== null
          ? String(data.landedCostThb)
          : draft.cost,
      colorsText:
        !draft.colorsText.trim() && data.colors.length > 0
          ? data.colors.join(", ")
          : draft.colorsText,
      size: !draft.size.trim() && data.size ? data.size : draft.size,
      material:
        !draft.material.trim() && data.material ? data.material : draft.material,
      usageStyle:
        !draft.usageStyle.trim() && data.usageStyle
          ? data.usageStyle
          : draft.usageStyle,
      targetGender:
        !draft.targetGender.trim() && data.targetGender
          ? data.targetGender
          : draft.targetGender,
      searchTags:
        !draft.searchTags.trim() && data.searchTags
          ? data.searchTags
          : draft.searchTags,
    };
  };

  const analyzeSingleDraft = async (
    draftId: string,
    file: File,
    categoryHint: string
  ): Promise<{ fatalError?: string }> => {
    if (!mountedRef.current || aiCancelRef.current) return {};
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === draftId
          ? { ...d, aiStatus: "analyzing", aiError: undefined }
          : d
      )
    );

    const res = await analyzeBatchProductPhoto(file, {
      categoryHint,
      categories,
      role,
    });

    if (!mountedRef.current) return {};
    if (res.ok) {
      setDrafts((prev) =>
        prev.map((d) => (d.id === draftId ? applyAiResultToDraft(d, res.data) : d))
      );
      return {};
    }

    setDrafts((prev) =>
      prev.map((d) =>
        d.id === draftId
          ? { ...d, aiStatus: "error", aiError: res.error }
          : d
      )
    );

    if (
      res.errorCode === "MISSING_API_KEY" ||
      res.errorCode === "INVALID_API_KEY" ||
      res.errorCode === "UNAUTHORIZED" ||
      res.errorCode === "SERVER_UNAVAILABLE"
    ) {
      return { fatalError: res.error };
    }
    return {};
  };

  const runQueueAiAnalyze = async (
    itemsToAnalyze: { id: string; file: File; category: string }[]
  ) => {
    if (itemsToAnalyze.length === 0) return;
    aiCancelRef.current = false;
    setAiGlobalNotice(null);

    const targetIdSet = new Set(itemsToAnalyze.map((item) => item.id));
    setDrafts((prev) =>
      prev.map((d) =>
        targetIdSet.has(d.id)
          ? { ...d, aiStatus: "queued", aiError: undefined }
          : d
      )
    );

    let cursor = 0;
    let fatalMessage: string | null = null;

    const worker = async () => {
      while (
        cursor < itemsToAnalyze.length &&
        mountedRef.current &&
        !aiCancelRef.current &&
        !fatalMessage
      ) {
        const idx = cursor;
        cursor += 1;
        const target = itemsToAnalyze[idx];
        const outcome = await analyzeSingleDraft(
          target.id,
          target.file,
          target.category
        );
        if (outcome.fatalError) {
          fatalMessage = outcome.fatalError;
          aiCancelRef.current = true;
        }
      }
    };

    const workerCount = Math.min(AI_CONCURRENCY, itemsToAnalyze.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    if (mountedRef.current) {
      if (fatalMessage) {
        setAiGlobalNotice(fatalMessage);
      }
      // Reset any unstarted queued items from this batch back to idle if cancelled or halted
      setDrafts((prev) =>
        prev.map((d) =>
          targetIdSet.has(d.id) && d.aiStatus === "queued"
            ? { ...d, aiStatus: "idle" }
            : d
        )
      );
    }
  };

  const handleAnalyzeAllWithAi = () => {
    const pendingItems = drafts.filter(
      (d) => d.aiStatus !== "done" && d.aiStatus !== "analyzing"
    );
    const targets =
      pendingItems.length > 0
        ? pendingItems
        : drafts.filter((d) => d.aiStatus !== "analyzing");
    if (targets.length === 0) return;
    void runQueueAiAnalyze(
      targets.map((d) => ({
        id: d.id,
        file: d.file,
        category: d.category || batchCategoryRef.current,
      }))
    );
  };

  const handleStopAiBatch = () => {
    aiCancelRef.current = true;
    setDrafts((prev) =>
      prev.map((d) =>
        d.aiStatus === "queued" ? { ...d, aiStatus: "idle" } : d
      )
    );
  };

  const handleSelectFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setLimitNotice(null);
    const remainingSlots = Math.max(0, MAX_BATCH_PHOTOS - drafts.length);
    if (remainingSlots <= 0) {
      setLimitNotice(`อัปโหลดได้สูงสุด ${MAX_BATCH_PHOTOS} รูปต่อครั้ง`);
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
        uploadStatus: "queued",
        aiStatus: "idle",
        selected: true,
        showExtra: false,
        nameAutoFromCategorySku: true,
        sku: "",
        name: activeCat,
        category: activeCat,
        secondaryCategory: "",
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
    void runQueueUpload(newDrafts.map((d) => ({ id: d.id, file: d.file })));
    if (autoAnalyzeRef.current) {
      void runQueueAiAnalyze(
        newDrafts.map((d) => ({
          id: d.id,
          file: d.file,
          category: d.category,
        }))
      );
    }
  };

  const handleUpdateDraft = (id: string, patch: Partial<DraftPhotoItem>) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.id !== id) return d;
        const next: DraftPhotoItem = { ...d, ...patch };
        if (
          patch.category !== undefined &&
          next.secondaryCategory.trim().toLowerCase() ===
            next.category.trim().toLowerCase()
        ) {
          next.secondaryCategory = "";
        }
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

  const handleTogglePresetColor = (draft: DraftPhotoItem, colorName: string) => {
    const existing = parseColorList(draft.colorsText);
    const hasIt = existing.some(
      (c) => c.toLowerCase() === colorName.toLowerCase()
    );
    const nextList = hasIt
      ? existing.filter((c) => c.toLowerCase() !== colorName.toLowerCase())
      : [...existing, colorName];
    handleUpdateDraft(draft.id, { colorsText: nextList.join(", ") });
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

  const stats = useMemo(() => {
    let uploading = 0;
    let uploaded = 0;
    let selectedReady = 0;
    let aiDone = 0;
    let aiWorking = 0;
    let aiPending = 0;
    drafts.forEach((d) => {
      if (d.uploadStatus === "queued" || d.uploadStatus === "uploading") {
        uploading += 1;
      } else if (d.uploadStatus === "done") {
        uploaded += 1;
        if (d.selected) selectedReady += 1;
      } else if (d.selected && (d.sku.trim() || d.name.trim())) {
        selectedReady += 1;
      }
      if (d.aiStatus === "done") {
        aiDone += 1;
      } else if (d.aiStatus === "queued" || d.aiStatus === "analyzing") {
        aiWorking += 1;
      } else {
        aiPending += 1;
      }
    });
    return { uploading, uploaded, selectedReady, aiDone, aiWorking, aiPending };
  }, [drafts]);

  const isAnalyzingBatch = stats.aiWorking > 0;

  const handleSaveSelected = async () => {
    if (isSavingBatch) return;
    setSaveBatchError(null);
    const cleanAddedBy = addedBy.trim().slice(0, 80);
    if (!cleanAddedBy) {
      setAddedByError("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนบันทึก");
      addedByInputRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      addedByInputRef.current?.focus();
      return;
    }
    try {
      window.localStorage.setItem("denewstock_last_staff_name_v1", cleanAddedBy);
    } catch {
      // ignore storage errors
    }

    const toSave = drafts.filter(
      (d) =>
        d.selected &&
        d.uploadStatus !== "uploading" &&
        d.uploadStatus !== "queued" &&
        (d.uploadedImageUrl || d.sku.trim() || d.name.trim())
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

        const cleanExtras = sanitizeExtraCategories(
          cleanCategory,
          d.secondaryCategory ? [d.secondaryCategory] : []
        );

        return {
          name: cleanName.slice(0, 140),
          sku: cleanSku.slice(0, 64),
          origin: "cn",
          category: cleanCategory.slice(0, 80),
          extraCategories: cleanExtras.length > 0 ? cleanExtras : undefined,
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
          searchTags: d.searchTags.trim().slice(0, 240) || undefined,
          addedBy: cleanAddedBy,
        };
      }
    );

    setIsSavingBatch(true);
    try {
      const result = await onSaveBatch(payloads);
      if (!mountedRef.current) return;
      if (result && result.ok === false) {
        if (result.savedIndices.length > 0) {
          const savedDraftIds = new Set(
            result.savedIndices
              .map((idx) => toSave[idx]?.id)
              .filter((id): id is string => Boolean(id))
          );
          setDrafts((prev) => {
            prev.forEach((d) => {
              if (savedDraftIds.has(d.id)) {
                URL.revokeObjectURL(d.previewUrl);
                previewUrlsRef.current.delete(d.previewUrl);
              }
            });
            return prev.filter((d) => !savedDraftIds.has(d.id));
          });
        }
        setSaveBatchError(
          result.errorMessage ||
            "บันทึกสินค้าลงคลาวด์ไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง"
        );
        return;
      }
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      setSaveBatchError(
        err instanceof Error && err.message
          ? err.message
          : "บันทึกสินค้าลงคลาวด์ไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง"
      );
    } finally {
      if (mountedRef.current) {
        setIsSavingBatch(false);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-on-surface/55 flex items-end md:items-center justify-center p-0 md:p-4"
      onClick={() => {
        if (drafts.length === 0 && !isSavingBatch) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="อัปโหลดหลายรูปเพื่อเพิ่มสินค้า"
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
                  อัปโหลดหลายรูปเพื่อเพิ่มสินค้า
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-100 border border-violet-300 text-violet-900 text-[10.5px] font-bold">
                  <span className="material-symbols-outlined text-[13px]">
                    auto_awesome
                  </span>
                  <span>รองรับ AI อ่านรูป</span>
                </span>
              </div>
              <p className="text-[12px] text-on-surface-variant truncate">
                เลือกหมวดหมู่แล้วอัปโหลดหลายรูปพร้อมกัน คีย์เองหรือให้ AI อ่านรหัส ราคา สี ขนาด และวัสดุจากรูปอัตโนมัติ
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSavingBatch}
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0 disabled:opacity-50"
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
          {/* Top Setup Row: Added By + Batch Category */}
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
                ทุกรูปในชุดนี้จะจัดอยู่ในหมวด{" "}
                <span className="font-bold text-on-surface">{batchCategory}</span>{" "}
                และตั้งชื่อเป็นหมวดหมู่ตามด้วยรหัสสินค้าอัตโนมัติ
              </p>
            </div>
          </div>

          {/* Multi-Photo Upload Zone */}
          <div className="rounded-xl border-2 border-dashed border-primary/45 bg-primary-fixed/15 p-4 flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[24px]">
                    photo_library
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-on-surface">
                    เลือกรูปสินค้าหมวด &ldquo;{batchCategory}&rdquo; (สูงสุด{" "}
                    {MAX_BATCH_PHOTOS} รูปต่อครั้ง)
                  </p>
                  <p className="text-[11.5px] text-on-surface-variant">
                    เลือกแล้ว {drafts.length}/{MAX_BATCH_PHOTOS} รูป ·{" "}
                    {stats.uploading > 0
                      ? `กำลังอัปโหลดรูปอีก ${stats.uploading} รูป...`
                      : stats.uploaded > 0
                        ? `อัปโหลดรูปพร้อมแล้ว ${stats.uploaded} รูป (แตะที่รูปเพื่อซูมดูรายละเอียดได้)`
                        : "อัปโหลดรูปขึ้นคลังภาพอัตโนมัติ แล้วคีย์เองหรือกดให้ AI อ่านรูปได้เลย"}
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

            {/* AI Photo Reading Option Bar */}
            <div className="pt-2.5 border-t border-primary/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
              <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-on-surface cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoAnalyzeOnUpload}
                  onChange={(e) => setAutoAnalyzeOnUpload(e.target.checked)}
                  className="accent-violet-600 w-4 h-4 cursor-pointer rounded"
                />
                <span className="inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[16px] text-violet-700">
                    auto_awesome
                  </span>
                  <span>ให้ AI อ่านรูปอัตโนมัติทันทีหลังเลือกไฟล์</span>
                </span>
              </label>

              {drafts.length > 0 && (
                <div className="flex items-center gap-2 w-full sm:w-auto justify-end flex-wrap">
                  {stats.aiDone > 0 && (
                    <span className="text-[11.5px] font-semibold text-violet-800 tabular-nums">
                      AI อ่านแล้ว {stats.aiDone}/{drafts.length} รูป
                    </span>
                  )}
                  {isAnalyzingBatch ? (
                    <button
                      type="button"
                      onClick={handleStopAiBatch}
                      className="h-9 px-3.5 rounded-xl bg-error-container hover:bg-error-container/80 text-error text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        stop_circle
                      </span>
                      <span>
                        หยุดอ่านชั่วคราว (กำลังอ่าน {stats.aiWorking} รูป)
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleAnalyzeAllWithAi}
                      className="h-9 px-3.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-[12px] font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer w-full sm:w-auto justify-center"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        auto_awesome
                      </span>
                      <span>
                        {stats.aiPending > 0
                          ? `ให้ AI อ่านรูปทั้งหมด (${stats.aiPending} รูป)`
                          : `ให้ AI อ่านใหม่อีกครั้ง (${drafts.length} รูป)`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {aiGlobalNotice && (
            <div
              role="alert"
              className="rounded-xl bg-error-container/35 border border-error/50 px-3.5 py-2.5 text-[12px] font-medium text-error flex items-start justify-between gap-2"
            >
              <div className="flex items-start gap-2">
                <span className="material-symbols-outlined text-[17px] shrink-0 mt-0.5">
                  warning
                </span>
                <span>{aiGlobalNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setAiGlobalNotice(null)}
                aria-label="ปิดข้อความแจ้งเตือน"
                className="text-error/80 hover:text-error cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          )}

          {limitNotice && (
            <div
              role="alert"
              className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2 text-[12px] font-medium text-amber-900"
            >
              {limitNotice}
            </div>
          )}

          {/* Product Entry Cards */}
          {drafts.length > 0 && (
            <div className="flex flex-col gap-3">
              {drafts.map((draft, idx) => {
                const isUploading =
                  draft.uploadStatus === "queued" ||
                  draft.uploadStatus === "uploading";
                const isDupSku =
                  Boolean(draft.sku.trim()) &&
                  existingSkuSet.has(normalizeSku(draft.sku));
                const activeColors = parseColorList(draft.colorsText);

                return (
                  <div
                    key={draft.id}
                    className={`rounded-xl border p-3 transition-colors flex flex-col gap-2.5 ${
                      draft.uploadStatus === "error"
                        ? "bg-error-container/15 border-error/45"
                        : !draft.selected
                          ? "bg-surface-container-low/50 border-outline-variant/40 opacity-65"
                          : "bg-surface-container-lowest border-outline-variant/55"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {/* Click-to-Zoom Photo Preview + Select Checkbox */}
                      <div className="flex flex-col items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setZoomedPreviewUrl(draft.previewUrl)}
                          title="แตะเพื่อขยายดูรูปใหญ่"
                          className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden bg-surface-container border border-outline-variant/50 cursor-pointer group"
                        >
                          <img
                            src={draft.previewUrl}
                            alt={draft.name || `รูปที่ ${idx + 1}`}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                          {isUploading && (
                            <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center text-white gap-1">
                              <span className="material-symbols-outlined text-[20px] animate-spin">
                                progress_activity
                              </span>
                              <span className="text-[10px] font-bold">
                                กำลังอัปโหลด...
                              </span>
                            </div>
                          )}
                          {!isUploading && draft.aiStatus === "analyzing" && (
                            <div className="absolute inset-0 bg-violet-950/60 flex flex-col items-center justify-center text-white gap-1">
                              <span className="material-symbols-outlined text-[20px] animate-spin">
                                auto_awesome
                              </span>
                              <span className="text-[10px] font-bold">
                                AI กำลังอ่าน...
                              </span>
                            </div>
                          )}
                          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono font-bold">
                            #{idx + 1}
                          </span>
                          <span className="absolute bottom-1 right-1 w-6 h-6 rounded-md bg-black/60 text-white flex items-center justify-center">
                            <span className="material-symbols-outlined text-[15px]">
                              zoom_in
                            </span>
                          </span>
                        </button>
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

                      {/* Fast Manual Key-In + AI Reading Form */}
                      <div className="flex-1 min-w-0 flex flex-col gap-2">
                        {/* Card Top Status & Auto Name Preview */}
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <span className="text-[13px] font-bold text-on-surface truncate">
                              {draft.name || batchCategory}
                            </span>
                            {draft.uploadStatus === "done" && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-800 text-[10px] font-bold">
                                <span className="material-symbols-outlined text-[12px]">
                                  check_circle
                                </span>
                                <span>อัปโหลดรูปแล้ว</span>
                              </span>
                            )}
                            {draft.uploadStatus === "error" && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-error-container text-error text-[10px] font-bold">
                                <span className="material-symbols-outlined text-[12px]">
                                  error
                                </span>
                                <span>{draft.uploadError || "อัปโหลดไม่สำเร็จ"}</span>
                              </span>
                            )}
                            {draft.aiStatus === "queued" && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-violet-700 text-[10px] font-bold">
                                <span className="material-symbols-outlined text-[12px]">
                                  schedule
                                </span>
                                <span>รอคิว AI...</span>
                              </span>
                            )}
                            {draft.aiStatus === "analyzing" && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-100 border border-violet-300 text-violet-900 text-[10px] font-bold">
                                <span className="material-symbols-outlined text-[12px] animate-spin">
                                  progress_activity
                                </span>
                                <span>AI กำลังอ่านรูป...</span>
                              </span>
                            )}
                            {draft.aiStatus === "done" && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-50 border border-violet-300 text-violet-800 text-[10px] font-bold">
                                <span className="material-symbols-outlined text-[12px]">
                                  auto_awesome
                                </span>
                                <span>AI อ่านแล้ว</span>
                              </span>
                            )}
                            {draft.aiStatus === "error" && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-error-container/70 text-error text-[10px] font-bold">
                                <span className="material-symbols-outlined text-[12px]">
                                  warning
                                </span>
                                <span>{draft.aiError || "AI อ่านรูปไม่สำเร็จ"}</span>
                              </span>
                            )}
                            {isDupSku && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                                รหัสซ้ำในคลัง
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={
                                draft.aiStatus === "analyzing" ||
                                draft.aiStatus === "queued"
                              }
                              onClick={() =>
                                void runQueueAiAnalyze([
                                  {
                                    id: draft.id,
                                    file: draft.file,
                                    category: draft.category || batchCategory,
                                  },
                                ])
                              }
                              className="h-7 px-2 rounded-lg bg-violet-50 hover:bg-violet-100 border border-violet-300 text-violet-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                auto_awesome
                              </span>
                              <span>
                                {draft.aiStatus === "error"
                                  ? "AI ลองใหม่"
                                  : draft.aiStatus === "done"
                                    ? "อ่านใหม่"
                                    : "AI อ่านรูป"}
                              </span>
                            </button>
                            {draft.uploadStatus === "error" && (
                              <button
                                type="button"
                                onClick={() =>
                                  void runQueueUpload([
                                    { id: draft.id, file: draft.file },
                                  ])
                                }
                                className="h-7 px-2 rounded-lg bg-surface-container hover:bg-primary-fixed text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  refresh
                                </span>
                                <span>ลองใหม่</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateDraft(draft.id, {
                                  showExtra: !draft.showExtra,
                                })
                              }
                              className="h-7 px-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-[11px] font-semibold inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              <span>เพิ่มเติม</span>
                              <span className="material-symbols-outlined text-[15px]">
                                {draft.showExtra ? "expand_less" : "expand_more"}
                              </span>
                            </button>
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

                        {/* Essential Row 1: SKU, Sell Price, Stock, Cost (Owner) */}
                        <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                          <div className={isOwner ? "sm:col-span-3" : "sm:col-span-4"}>
                            <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                              รหัสสินค้า (SKU)
                            </label>
                            <input
                              type="text"
                              value={draft.sku}
                              maxLength={64}
                              placeholder="เช่น 3085"
                              onChange={(e) =>
                                handleUpdateDraft(draft.id, {
                                  sku: e.target.value,
                                })
                              }
                              className={`w-full h-9 px-2.5 rounded-lg border text-[12.5px] font-mono text-on-surface focus:outline-none focus:border-primary ${
                                isDupSku
                                  ? "bg-amber-50 border-amber-400"
                                  : "bg-surface-container-low border-outline-variant/55"
                              }`}
                            />
                          </div>
                          <div className={isOwner ? "sm:col-span-3" : "sm:col-span-4"}>
                            <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                              ราคาขาย (฿)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={draft.sellPrice}
                              placeholder="เช่น 290"
                              onChange={(e) =>
                                handleUpdateDraft(draft.id, {
                                  sellPrice: e.target.value,
                                })
                              }
                              className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/55 text-[12.5px] font-bold text-primary tabular-nums focus:outline-none focus:border-primary"
                            />
                          </div>
                          <div className={isOwner ? "sm:col-span-3" : "sm:col-span-4"}>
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
                              className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/55 text-[12.5px] font-bold text-secondary tabular-nums focus:outline-none focus:border-primary"
                            />
                          </div>
                          {isOwner && (
                            <div className="sm:col-span-3">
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
                                className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/55 text-[12.5px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                              />
                            </div>
                          )}
                        </div>

                        {/* Essential Row 2: Size + Colors */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <div className="sm:col-span-4">
                            <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                              ขนาด / ไซส์
                            </label>
                            <input
                              type="text"
                              value={draft.size}
                              maxLength={100}
                              placeholder="เช่น 25×18 ซม. / 8 นิ้ว"
                              onChange={(e) =>
                                handleUpdateDraft(draft.id, {
                                  size: e.target.value,
                                })
                              }
                              className="w-full h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/55 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                            />
                          </div>
                          <div className="sm:col-span-8">
                            <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                              สีสินค้า (พิมพ์คั่นด้วย , หรือแตะเลือกด้านล่าง)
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
                              className="w-full h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/55 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                            />
                          </div>
                        </div>

                        {/* Quick Color Chips */}
                        <div className="flex items-center gap-1 flex-wrap">
                          {PRESET_COLORS.slice(0, 10).map((preset) => {
                            const selected = activeColors.some(
                              (c) =>
                                c.toLowerCase() === preset.name.toLowerCase()
                            );
                            return (
                              <button
                                key={preset.name}
                                type="button"
                                onClick={() =>
                                  handleTogglePresetColor(draft, preset.name)
                                }
                                className={`h-6 px-2 rounded-full text-[10.5px] font-medium border inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                  selected
                                    ? "bg-primary text-on-primary border-primary"
                                    : "bg-surface-container-low text-on-surface-variant border-outline-variant/45 hover:border-primary/50"
                                }`}
                              >
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                                  style={{ backgroundColor: preset.hex }}
                                />
                                <span>{preset.name}</span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Compact AI-extracted summary strip when collapsed */}
                        {!draft.showExtra &&
                          (draft.secondaryCategory ||
                            draft.material ||
                            draft.usageStyle ||
                            draft.targetGender ||
                            draft.searchTags) && (
                            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-on-surface-variant pt-0.5">
                              {draft.secondaryCategory && (
                                <span className="px-2 py-0.5 rounded-md bg-secondary-container/70 text-on-secondary-container font-semibold">
                                  + หมวดรอง: {draft.secondaryCategory}
                                </span>
                              )}
                              {draft.material && (
                                <span className="px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/40">
                                  วัสดุ: {draft.material}
                                </span>
                              )}
                              {draft.usageStyle && (
                                <span className="px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/40">
                                  {draft.usageStyle}
                                </span>
                              )}
                              {draft.targetGender && (
                                <span className="px-2 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/40">
                                  {draft.targetGender}
                                </span>
                              )}
                              {draft.searchTags && (
                                <span className="text-[10.5px] text-on-surface-variant/85 truncate max-w-full">
                                  แท็ก: {draft.searchTags}
                                </span>
                              )}
                            </div>
                          )}

                        {/* Optional Extra Details */}
                        {draft.showExtra && (
                          <div className="pt-2 border-t border-outline-variant/30 flex flex-col gap-2">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <div>
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  ชื่อสินค้า (แก้เองได้ · ปกติใช้ หมวดหมู่ + รหัส)
                                </label>
                                <input
                                  type="text"
                                  value={draft.name}
                                  maxLength={140}
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      name: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                />
                              </div>
                              <div>
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  หมวดหมู่หลักรายการนี้
                                </label>
                                <select
                                  value={draft.category}
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      category: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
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
                              <div>
                                <label className="block text-[10.5px] font-semibold text-on-surface-variant mb-0.5">
                                  หมวดหมู่รอง (ไม่บังคับ)
                                </label>
                                <select
                                  value={draft.secondaryCategory}
                                  onChange={(e) =>
                                    handleUpdateDraft(draft.id, {
                                      secondaryCategory: e.target.value,
                                    })
                                  }
                                  className="w-full h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                                >
                                  <option value="">— ไม่มีหมวดหมู่รอง —</option>
                                  {categories
                                    .filter(
                                      (cat) =>
                                        cat.trim().toLowerCase() !==
                                        draft.category.trim().toLowerCase()
                                    )
                                    .map((cat) => (
                                      <option key={cat} value={cat}>
                                        {cat}
                                      </option>
                                    ))}
                                </select>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                type="text"
                                value={draft.material}
                                placeholder="วัสดุ/ผ้า เช่น หนัง PU"
                                onChange={(e) =>
                                  handleUpdateDraft(draft.id, {
                                    material: e.target.value,
                                  })
                                }
                                className="h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[11.5px] text-on-surface focus:outline-none focus:border-primary"
                              />
                              <input
                                type="text"
                                value={draft.usageStyle}
                                placeholder="รูปแบบใช้งาน เช่น สะพายข้าง"
                                onChange={(e) =>
                                  handleUpdateDraft(draft.id, {
                                    usageStyle: e.target.value,
                                  })
                                }
                                className="h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[11.5px] text-on-surface focus:outline-none focus:border-primary"
                              />
                              <input
                                type="text"
                                value={draft.targetGender}
                                placeholder="กลุ่มผู้ใช้ เช่น ผู้หญิง"
                                onChange={(e) =>
                                  handleUpdateDraft(draft.id, {
                                    targetGender: e.target.value,
                                  })
                                }
                                className="h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[11.5px] text-on-surface focus:outline-none focus:border-primary"
                              />
                            </div>
                            <input
                              type="text"
                              value={draft.searchTags}
                              maxLength={240}
                              placeholder="คีย์เวิร์ดช่วยค้นหา เช่น ทรงกล่อง, สายโซ่, มินิมอล"
                              onChange={(e) =>
                                handleUpdateDraft(draft.id, {
                                  searchTags: e.target.value,
                                })
                              }
                              className="w-full h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[11.5px] text-on-surface focus:outline-none focus:border-primary"
                            />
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
        <div className="px-5 py-3.5 border-t border-outline-variant/30 bg-surface-container-low/60 flex flex-col gap-2 shrink-0">
          {(addedByError || saveBatchError) && (
            <div
              role="alert"
              className="rounded-xl bg-error-container/45 border border-error/50 px-3 py-2 text-[12px] font-semibold text-error flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px] shrink-0">
                error
              </span>
              <span className="flex-1">{saveBatchError || addedByError}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[12px] text-on-surface-variant tabular-nums">
              {isSavingBatch
                ? `กำลังบันทึกและซิงค์ขึ้นคลาวด์ ${stats.selectedReady} รายการ... กรุณาอย่าเพิ่งรีเฟรชหน้า`
                : drafts.length === 0
                  ? `พร้อมเพิ่มสินค้าในหมวด "${batchCategory}"`
                  : isAnalyzingBatch
                    ? `AI กำลังอ่านรูป... (อ่านแล้ว ${stats.aiDone}/${drafts.length} รูป)`
                    : `เลือกนำเข้า ${stats.selectedReady} / ${drafts.length} รายการ (หมวด ${batchCategory})`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isSavingBatch}
                onClick={onClose}
                className="h-10 px-4 rounded-xl bg-surface-container text-on-surface-variant hover:text-on-surface text-[13px] font-semibold cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={
                  isSavingBatch ||
                  isUploadingBatch ||
                  isAnalyzingBatch ||
                  stats.selectedReady === 0
                }
                onClick={() => void handleSaveSelected()}
                className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13px] font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    isSavingBatch ? "animate-spin" : ""
                  }`}
                >
                  {isSavingBatch ? "progress_activity" : "done_all"}
                </span>
                <span>
                  {isSavingBatch
                    ? "กำลังบันทึกลงคลาวด์..."
                    : `บันทึกเข้าคลังทั้งหมด (${stats.selectedReady} รายการ)`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Tap-to-Zoom Photo Lightbox so user can read No.xxx, price, size & colors easily */}
      {zoomedPreviewUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            setZoomedPreviewUrl(null);
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setZoomedPreviewUrl(null);
            }}
            aria-label="ปิดภาพขยาย"
            className="absolute top-4 right-4 h-10 px-3 rounded-xl bg-white/95 text-on-surface text-[13px] font-bold inline-flex items-center gap-1 shadow-md cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
            <span>ปิด</span>
          </button>
          <img
            src={zoomedPreviewUrl}
            alt="ภาพขยายสินค้า"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] object-contain rounded-xl shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
