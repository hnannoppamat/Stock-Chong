import { useMemo, useRef, useState } from "react";
import { ProductColorVariant, ProductItem, RoleMode } from "../../types";
import { uploadPhoto, type PhotoUploadStage } from "../../utils/image";
import { generateProductSearchTagsFromPhoto } from "../../utils/productAutoTags";
import { parseQuickProductTextLocal } from "../../utils/quickProductParser";
import {
  MAX_EXTRA_CATEGORIES,
  sanitizeExtraCategories,
} from "../../utils/productCategories";
import { ResilientImage } from "../ResilientImage";
import { DuplicateSkuPickerModal } from "./DuplicateSkuPickerModal";
import {
  PRESET_COLORS,
  PRODUCT_GENDER_PRESETS,
  PRODUCT_MATERIAL_PRESETS,
  PRODUCT_SIZE_PRESETS,
  PRODUCT_USAGE_PRESETS,
} from "./modalConstants";

interface AddProductModalProps {
  role: RoleMode;
  products?: ProductItem[];
  categories: string[];
  staffNames?: string[];
  onAddCategory: (categoryName: string) => void;
  onSwitchToBulkPaste?: () => void;
  onSwitchToAiBill?: () => void;
  /** [TEMPORARY] Remove once batch-photo product import is no longer needed */
  onSwitchToTempBatchPhoto?: () => void;
  onRestockExistingProduct?: (
    productId: string,
    payload: {
      addStock: number;
      addedBy: string;
      unitCostThb?: number;
      sellPriceThb?: number;
      colors?: ProductColorVariant[];
    }
  ) => void;
  onClose: () => void;
  onSave: (
    product: Omit<ProductItem, "id" | "updatedAt">
  ) => void | boolean | Promise<void | boolean>;
}

function normalizeSkuKey(raw: string): string {
  return raw.trim().replace(/#/g, "").toLowerCase();
}

export function AddProductModal({
  role,
  products = [],
  categories,
  staffNames = [],
  onAddCategory,
  onSwitchToBulkPaste,
  onSwitchToAiBill,
  onSwitchToTempBatchPhoto,
  onRestockExistingProduct,
  onClose,
  onSave,
}: AddProductModalProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const colorCameraInputRef = useRef<HTMLInputElement>(null);
  const colorGalleryInputRef = useRef<HTMLInputElement>(null);
  const activeColorIndexRef = useRef<number | null>(null);

  const addedByInputRef = useRef<HTMLInputElement>(null);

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
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [category, setCategory] = useState(categories[0] || "กระเป๋าสะพายข้าง");
  const [extraCategories, setExtraCategories] = useState<string[]>([]);
  const [showExtraCategoryPicker, setShowExtraCategoryPicker] = useState(false);
  const [showInlineAddCat, setShowInlineAddCat] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryError, setNewCategoryError] = useState("");
  const [stock, setStock] = useState("20");
  const [cost, setCost] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const [lowThreshold, setLowThreshold] = useState("15");
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined);
  const [isUploadingMainPhoto, setIsUploadingMainPhoto] = useState(false);
  const [uploadingColorIdx, setUploadingColorIdx] = useState<number | null>(null);
  const [uploadStage, setUploadStage] = useState<PhotoUploadStage | null>(null);
  const [photoAlert, setPhotoAlert] = useState<{
    type: "warning" | "error";
    message: string;
  } | null>(null);
  const [selectedColors, setSelectedColors] = useState<ProductColorVariant[]>(
    []
  );
  const [editingAddColorIdx, setEditingAddColorIdx] = useState<number | null>(
    null
  );
  const [editingAddColorDraft, setEditingAddColorDraft] = useState("");
  const [customColorName, setCustomColorName] = useState("");
  const [customColorHex, setCustomColorHex] = useState("#d884af");
  const [size, setSize] = useState("");
  const [material, setMaterial] = useState("");
  const [usageStyle, setUsageStyle] = useState("");
  const [targetGender, setTargetGender] = useState("");
  const [showOptionalSpecs, setShowOptionalSpecs] = useState(false);
  const [searchTags, setSearchTags] = useState("");
  const [generatingTags, setGeneratingTags] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [showQuickPaste, setShowQuickPaste] = useState(false);
  const [quickPasteText, setQuickPasteText] = useState("");
  const [isParsingQuickPaste, setIsParsingQuickPaste] = useState(false);
  const [quickPasteError, setQuickPasteError] = useState<string | null>(null);
  const [quickPasteSummary, setQuickPasteSummary] = useState<string | null>(null);
  const [showDuplicateSkuModal, setShowDuplicateSkuModal] = useState(false);

  const matchingExistingProducts = useMemo(() => {
    const key = normalizeSkuKey(sku);
    if (!key) return [];
    return products.filter((p) => normalizeSkuKey(p.sku) === key);
  }, [sku, products]);

  const hasColors = selectedColors.length > 0;
  const totalColorStock = selectedColors.reduce(
    (sum, c) => sum + Math.max(0, c.stock ?? 0),
    0
  );

  const uploadStageLabel =
    uploadStage === "compressing"
      ? "กำลังย่อขนาดรูปภาพ (≤800px)..."
      : uploadStage === "uploading"
        ? "กำลังอัปโหลดขึ้น Cloudinary..."
        : "กำลังย่อและอัปโหลดรูป...";

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingMainPhoto(true);
    setUploadStage("compressing");
    setPhotoAlert(null);
    try {
      const result = await uploadPhoto(file, {
        folder: "products",
        maxDimension: 800,
        quality: 0.7,
        onStageChange: setUploadStage,
      });
      setImageUrl(result.url);
      if (result.warningMessage) {
        setPhotoAlert({ type: "warning", message: result.warningMessage });
      }
    } catch (err) {
      setPhotoAlert({
        type: "error",
        message:
          err instanceof Error && err.message
            ? err.message
            : "อัปโหลดรูปขึ้น Cloudinary ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
      });
    } finally {
      setIsUploadingMainPhoto(false);
      setUploadStage(null);
      if (cameraInputRef.current) cameraInputRef.current.value = "";
      if (galleryInputRef.current) galleryInputRef.current.value = "";
    }
  };

  const handlePrimaryCategoryChange = (nextCategory: string) => {
    setCategory(nextCategory);
    setExtraCategories((prev) => sanitizeExtraCategories(nextCategory, prev));
  };

  const handleToggleExtraCategory = (targetCategory: string) => {
    setExtraCategories((prev) => {
      const exists = prev.some(
        (c) => c.toLowerCase() === targetCategory.toLowerCase()
      );
      if (exists) {
        return prev.filter(
          (c) => c.toLowerCase() !== targetCategory.toLowerCase()
        );
      }
      if (prev.length >= MAX_EXTRA_CATEGORIES) return prev;
      return sanitizeExtraCategories(category, [...prev, targetCategory]);
    });
  };

  const handleAddInlineCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setNewCategoryError("กรุณาระบุชื่อหมวดหมู่");
      return;
    }
    if (categories.includes(trimmed)) {
      handlePrimaryCategoryChange(trimmed);
      setNewCategoryName("");
      setNewCategoryError("");
      setShowInlineAddCat(false);
      return;
    }
    onAddCategory(trimmed);
    handlePrimaryCategoryChange(trimmed);
    setNewCategoryName("");
    setNewCategoryError("");
    setShowInlineAddCat(false);
  };

  const handleTogglePresetColor = (preset: { name: string; hex: string }) => {
    setSelectedColors((prev) => {
      const exists = prev.some((c) => c.name === preset.name);
      if (exists) {
        return prev.filter((c) => c.name !== preset.name);
      }
      if (prev.length >= 20) return prev;
      return [...prev, { name: preset.name, hex: preset.hex, stock: 10 }];
    });
  };

  const handleAddCustomColor = () => {
    const trimmed = customColorName.trim();
    if (!trimmed || selectedColors.length >= 20) return;
    if (selectedColors.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
      setCustomColorName("");
      return;
    }
    setSelectedColors((prev) => [
      ...prev,
      { name: trimmed.slice(0, 40), hex: customColorHex, stock: 10 },
    ]);
    setCustomColorName("");
  };

  const handleUpdateColorStock = (targetIdx: number, nextVal: number) => {
    const clamped = Math.max(0, Math.min(1000000, Math.round(nextVal) || 0));
    setSelectedColors((prev) =>
      prev.map((c, idx) => (idx === targetIdx ? { ...c, stock: clamped } : c))
    );
  };

  const handleColorImageChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    const targetIdx = activeColorIndexRef.current;
    if (!file || targetIdx === null) return;
    setUploadingColorIdx(targetIdx);
    setUploadStage("compressing");
    setPhotoAlert(null);
    try {
      const result = await uploadPhoto(file, {
        folder: "colors",
        maxDimension: 800,
        quality: 0.7,
        onStageChange: setUploadStage,
      });
      setSelectedColors((prev) =>
        prev.map((c, idx) =>
          idx === targetIdx ? { ...c, imageUrl: result.url } : c
        )
      );
      if (result.warningMessage) {
        setPhotoAlert({ type: "warning", message: result.warningMessage });
      }
    } catch (err) {
      setPhotoAlert({
        type: "error",
        message:
          err instanceof Error && err.message
            ? err.message
            : "อัปโหลดรูปสีขึ้น Cloudinary ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
      });
    } finally {
      setUploadingColorIdx(null);
      setUploadStage(null);
      activeColorIndexRef.current = null;
      if (colorCameraInputRef.current) colorCameraInputRef.current.value = "";
      if (colorGalleryInputRef.current) colorGalleryInputRef.current.value = "";
    }
  };

  const handlePasteFromClipboard = async () => {
    setQuickPasteError(null);
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      setQuickPasteError(
        "เบราว์เซอร์นี้ไม่รองรับการวางอัตโนมัติ กรุณากดค้างในช่องแล้วเลือก 'วาง' (Paste)"
      );
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText || !clipText.trim()) {
        setQuickPasteError("ไม่พบข้อความในคลิปบอร์ด กรุณาคัดลอกข้อความสินค้าก่อน");
        return;
      }
      setQuickPasteText(clipText.trim());
    } catch {
      setQuickPasteError(
        "ไม่สามารถอ่านคลิปบอร์ดได้ กรุณากดค้างในช่องข้อความแล้วเลือก 'วาง' (Paste)"
      );
    }
  };

  const handleParseQuickPaste = () => {
    const trimmed = quickPasteText.trim();
    if (!trimmed || isParsingQuickPaste) return;
    setIsParsingQuickPaste(true);
    setQuickPasteError(null);
    setQuickPasteSummary(null);

    const p = parseQuickProductTextLocal({
      text: trimmed,
      categories,
      role,
    });
    setIsParsingQuickPaste(false);
    const filledFields: string[] = [];

    if (p.addedBy && !addedBy.trim()) {
      setAddedBy(p.addedBy);
      if (addedByError) setAddedByError("");
      filledFields.push("ชื่อผู้เพิ่ม");
    }
    if (p.sku) {
      setSku(p.sku);
      filledFields.push("รหัสสินค้า");
    }
    if (p.name) {
      setName(p.name);
      filledFields.push("ชื่อสินค้า");
    }
    if (p.category) {
      const matchedExisting = categories.find(
        (cat) => cat.trim().toLowerCase() === p.category.trim().toLowerCase()
      );
      if (matchedExisting) {
        handlePrimaryCategoryChange(matchedExisting);
      } else {
        onAddCategory(p.category.trim());
        handlePrimaryCategoryChange(p.category.trim());
      }
      filledFields.push("หมวดหมู่");
    }
    if (p.colors && p.colors.length > 0) {
      const mappedColors: ProductColorVariant[] = p.colors.map((c) => {
        const presetMatch = PRESET_COLORS.find(
          (pr) =>
            pr.name.toLowerCase() === c.name.toLowerCase() ||
            pr.name.toLowerCase().includes(c.name.toLowerCase())
        );
        return {
          name: c.name,
          hex: presetMatch?.hex || c.hex || "#94a3b8",
          stock: Math.max(0, Math.round(c.stock || 0)),
        };
      });
      setSelectedColors(mappedColors);
      filledFields.push(`สี ${mappedColors.length} สี`);
    } else if (p.stock !== null && p.stock >= 0) {
      setStock(String(p.stock));
      filledFields.push("จำนวนคงเหลือ");
    }
    if (p.lowThreshold !== null && p.lowThreshold >= 1) {
      setLowThreshold(String(p.lowThreshold));
      filledFields.push("แจ้งเตือนใกล้หมด");
    }
    if (role === "owner" && p.landedCostThb !== null && p.landedCostThb >= 0) {
      setCost(String(p.landedCostThb));
      filledFields.push("ต้นทุน");
    }
    if (p.sellPriceThb !== null && p.sellPriceThb >= 0) {
      setSellPrice(String(p.sellPriceThb));
      filledFields.push("ราคาขาย");
    }

    let filledAnySpec = false;
    if (p.size) {
      setSize(p.size);
      filledAnySpec = true;
      filledFields.push("ขนาด");
    }
    if (p.material) {
      setMaterial(p.material);
      filledAnySpec = true;
      filledFields.push("ผ้า/วัสดุ");
    }
    if (p.usageStyle) {
      setUsageStyle(p.usageStyle);
      filledAnySpec = true;
      filledFields.push("รูปแบบใช้งาน");
    }
    if (p.targetGender) {
      setTargetGender(p.targetGender);
      filledAnySpec = true;
      filledFields.push("สำหรับเพศ");
    }
    if (filledAnySpec) {
      setShowOptionalSpecs(true);
    }

    if (p.extraDetails) {
      setSearchTags(p.extraDetails.slice(0, 300));
      filledFields.push("รายละเอียดเพิ่มเติม");
    }

    if (filledFields.length === 0) {
      setQuickPasteError(
        "ไม่พบข้อมูลสินค้าที่ชัดเจนในข้อความนี้ กรุณาตรวจสอบข้อความแล้วลองใหม่"
      );
      return;
    }

    setQuickPasteSummary(
      `วิเคราะห์และกรอกข้อมูลให้อัตโนมัติแล้ว ${filledFields.length} ช่อง (${filledFields.join(", ")})`
    );
  };

  const buildProductPayload = () => {
    const cleanAddedBy = addedBy.trim().slice(0, 80);
    const cleanSku = sku.trim();
    const cleanName = name.trim();
    const resolvedSku =
      cleanSku ||
      `SKU-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const resolvedName = cleanName || `${category} ${resolvedSku}`;
    const resolvedSelectedColors = selectedColors.map((c, idx) =>
      idx === editingAddColorIdx && editingAddColorDraft.trim()
        ? { ...c, name: editingAddColorDraft.trim().slice(0, 40) }
        : c
    );
    const fallbackColorImg = resolvedSelectedColors.find((c) => c.imageUrl)?.imageUrl;
    const finalStock = hasColors
      ? totalColorStock
      : Math.max(0, parseInt(stock, 10) || 0);
    const cleanTags = searchTags.trim().slice(0, 300);
    const cleanSize = size.trim().slice(0, 100);
    const cleanMaterial = material.trim().slice(0, 100);
    const cleanUsageStyle = usageStyle.trim().slice(0, 100);
    const cleanTargetGender = targetGender.trim().slice(0, 60);
    const cleanExtraCategories = sanitizeExtraCategories(
      category,
      extraCategories
    );
    return {
      name: resolvedName,
      sku: resolvedSku,
      origin: "cn" as const,
      category,
      extraCategories:
        cleanExtraCategories.length > 0 ? cleanExtraCategories : undefined,
      stock: finalStock,
      lowThreshold: Math.max(1, parseInt(lowThreshold, 10) || 10),
      landedCostThb:
        role === "owner" ? Math.max(0, parseFloat(cost) || 0) : 0,
      sellPriceThb: Math.max(0, parseFloat(sellPrice) || 0),
      imageUrl: imageUrl || fallbackColorImg,
      colors: hasColors ? resolvedSelectedColors : undefined,
      searchTags: cleanTags || undefined,
      size: cleanSize || undefined,
      material: cleanMaterial || undefined,
      usageStyle: cleanUsageStyle || undefined,
      targetGender: cleanTargetGender || undefined,
      addedBy: cleanAddedBy,
    };
  };

  const finalizeCreateNewProduct = async () => {
    if (isSaving) return;
    setSaveError(null);
    const payload = buildProductPayload();
    try {
      window.localStorage.setItem(
        "denewstock_last_staff_name_v1",
        payload.addedBy || ""
      );
    } catch {
      // ignore storage errors
    }
    setIsSaving(true);
    try {
      const result = await onSave(payload);
      if (result === false) {
        setShowDuplicateSkuModal(false);
        setSaveError("บันทึกสินค้าลงคลาวด์ไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง");
        return;
      }
      setShowDuplicateSkuModal(false);
      onClose();
    } catch (err) {
      setShowDuplicateSkuModal(false);
      setSaveError(
        err instanceof Error && err.message
          ? err.message
          : "บันทึกสินค้าลงคลาวด์ไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง"
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelectExistingDuplicate = (existing: ProductItem) => {
    const cleanAddedBy = addedBy.trim().slice(0, 80);
    if (!cleanAddedBy) {
      setShowDuplicateSkuModal(false);
      setAddedByError("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนเลือกเพิ่มสต็อก");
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
      // ignore
    }
    const payload = buildProductPayload();
    if (onRestockExistingProduct) {
      onRestockExistingProduct(existing.id, {
        addStock: payload.stock,
        addedBy: cleanAddedBy,
        unitCostThb:
          role === "owner" && cost.trim() !== ""
            ? Math.max(0, parseFloat(cost) || 0)
            : undefined,
        sellPriceThb:
          sellPrice.trim() !== ""
            ? Math.max(0, parseFloat(sellPrice) || 0)
            : undefined,
        colors: payload.colors,
      });
      setShowDuplicateSkuModal(false);
      onClose();
      return;
    }
    setShowDuplicateSkuModal(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isUploadingMainPhoto || uploadingColorIdx !== null) return;
    setSaveError(null);
    const cleanAddedBy = addedBy.trim().slice(0, 80);
    if (!cleanAddedBy) {
      setAddedByError("กรุณาระบุชื่อผู้เพิ่มสินค้า");
      addedByInputRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      addedByInputRef.current?.focus();
      return;
    }
    const cleanSku = sku.trim();
    const cleanName = name.trim();
    if (!cleanSku && !cleanName) return;

    if (matchingExistingProducts.length > 0) {
      setShowDuplicateSkuModal(true);
      return;
    }

    void finalizeCreateNewProduct();
  };

  const hasUnsavedDraft = Boolean(
    imageUrl ||
      sku.trim() ||
      name.trim() ||
      sellPrice.trim() ||
      cost.trim() ||
      selectedColors.length > 0 ||
      isUploadingMainPhoto ||
      uploadingColorIdx !== null ||
      isSaving
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-inverse-surface/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!hasUnsavedDraft) {
          onClose();
        }
      }}
    >
      <div
        className="w-full sm:max-w-md bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-4 pb-3 border-b border-surface-container shrink-0">
          <div className="w-10 h-1.5 bg-outline-variant/50 rounded-full mx-auto mb-3 sm:hidden" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">add_box</span>
              </div>
              <div className="min-w-0">
                <h3 className="text-[16px] font-semibold text-on-surface truncate">
                  เพิ่มสินค้าใหม่เข้าคลัง
                </h3>
                <p className="text-[11px] text-on-surface-variant truncate">
                  บันทึกข้อมูลสินค้าอัตโนมัติทันที
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่าง"
              title="ปิดหน้าต่าง"
              className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center justify-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0 transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
              <span>ปิด</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3">
          {/* Mode Shortcuts inside เพิ่มสินค้าใหม่: วางหลายรายการ (All) + AI อ่านบิล (Owner Only) */}
          {(onSwitchToBulkPaste || (role === "owner" && onSwitchToAiBill)) && (
            <div
              className={`grid gap-2 ${
                role === "owner" && onSwitchToBulkPaste && onSwitchToAiBill
                  ? "grid-cols-2"
                  : "grid-cols-1"
              }`}
            >
              {onSwitchToBulkPaste && (
                <button
                  type="button"
                  onClick={onSwitchToBulkPaste}
                  className="h-10 px-3 rounded-xl bg-[#ffe4cc] hover:bg-[#ffd5b0] border border-[#f5aa6e] text-[#8a3900] text-[12.5px] font-bold flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    table_rows
                  </span>
                  <span>วางหลายรายการ</span>
                </button>
              )}
              {role === "owner" && onSwitchToAiBill && (
                <button
                  type="button"
                  onClick={onSwitchToAiBill}
                  className="h-10 px-3 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[12.5px] font-bold flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98] transition-all cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    auto_awesome
                  </span>
                  <span>AI อ่านบิล</span>
                </button>
              )}
            </div>
          )}

          {/* [TEMPORARY] Multi-photo product importer — easy to remove later */}
          {onSwitchToTempBatchPhoto && (
            <button
              type="button"
              onClick={onSwitchToTempBatchPhoto}
              className="w-full px-3 py-2.5 rounded-xl border border-dashed border-primary/60 bg-primary/5 hover:bg-primary/10 text-left flex items-center justify-between gap-2.5 transition-colors active:scale-[0.99] cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-primary/15 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[20px]">
                    add_photo_alternate
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[12.5px] font-bold text-primary">
                      อัปโหลดหลายรูปเพื่อเพิ่มสินค้า
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300/80">
                      ชั่วคราว
                    </span>
                  </div>
                  <p className="text-[11px] text-on-surface-variant truncate">
                    เลือกรูปสินค้าหลายรูปพร้อมกันตามหมวดหมู่ แล้วคีย์ข้อมูลบันทึกเข้าคลังทีเดียว
                  </p>
                </div>
              </div>
              <span className="material-symbols-outlined text-[18px] text-primary shrink-0">
                arrow_forward
              </span>
            </button>
          )}

          {/* Product Image Upload */}
          <div className="flex items-center gap-3 p-3 rounded-xl bg-surface-container-low border border-outline-variant/40">
            <div className="relative w-16 h-16 rounded-lg bg-surface-container flex items-center justify-center overflow-hidden shrink-0 border border-outline-variant/30">
              {imageUrl ? (
                <ResilientImage
                  src={imageUrl}
                  alt="ตัวอย่างรูปสินค้า"
                  fallbackIcon="image"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="material-symbols-outlined text-[28px] text-on-surface-variant">
                  image
                </span>
              )}
              {isUploadingMainPhoto && (
                <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[22px] text-white animate-spin">
                    progress_activity
                  </span>
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0 flex flex-col gap-1.5">
              <span className="text-[12px] font-semibold text-on-surface flex items-center gap-1.5">
                {isUploadingMainPhoto && (
                  <span className="material-symbols-outlined text-[15px] text-primary animate-spin shrink-0">
                    progress_activity
                  </span>
                )}
                <span className="truncate">
                  {isUploadingMainPhoto
                    ? uploadStageLabel
                    : "รูปภาพสินค้าเข้าใหม่"}
                </span>
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  disabled={isUploadingMainPhoto}
                  onClick={() => cameraInputRef.current?.click()}
                  className="h-9 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    photo_camera
                  </span>
                  <span>ถ่ายรูป</span>
                </button>
                <button
                  type="button"
                  disabled={isUploadingMainPhoto}
                  onClick={() => galleryInputRef.current?.click()}
                  className="h-9 px-3 rounded-lg bg-primary-fixed text-on-primary-fixed hover:bg-primary-fixed-dim text-[12px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    photo_library
                  </span>
                  <span>คลังรูปภาพ</span>
                </button>
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => setImageUrl(undefined)}
                    className="h-9 px-2.5 rounded-lg bg-surface-container text-on-surface-variant hover:text-error text-[12px] font-medium cursor-pointer"
                  >
                    ลบรูป
                  </button>
                )}
              </div>
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*,.heic,.heif"
                capture="environment"
                className="hidden"
                onChange={handleImageChange}
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*,.heic,.heif"
                className="hidden"
                onChange={handleImageChange}
              />
            </div>
          </div>

          {photoAlert && (
            <div
              role="alert"
              className={`rounded-xl px-3 py-2 text-[11.5px] leading-snug flex items-start gap-2 border ${
                photoAlert.type === "error"
                  ? "bg-error-container/50 border-error/40 text-error"
                  : "bg-amber-50 border-amber-300/80 text-amber-900"
              }`}
            >
              <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">
                {photoAlert.type === "error" ? "error" : "warning"}
              </span>
              <span className="flex-1">{photoAlert.message}</span>
            </div>
          )}

          {/* Mandatory Added By Name */}
          <div
            className={`rounded-xl border p-3 flex flex-col gap-1.5 transition-colors ${
              addedByError
                ? "bg-error-container/30 border-error/60"
                : "bg-primary-fixed/25 border-primary/30"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="add-product-added-by"
                className="text-[12px] font-bold text-on-surface flex items-center gap-1"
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
              id="add-product-added-by"
              type="text"
              required
              maxLength={80}
              value={addedBy}
              onChange={(e) => {
                setAddedBy(e.target.value);
                if (addedByError) setAddedByError("");
              }}
              placeholder="กรอกชื่อผู้เพิ่มสินค้า เช่น น้องแพร, พี่แอน, คุณธนวัฒน์"
              className={`w-full h-10 px-3 rounded-lg bg-surface-container-lowest border text-[13.5px] text-on-surface focus:outline-none ${
                addedByError
                  ? "border-error focus:border-error"
                  : "border-outline-variant/60 focus:border-primary"
              }`}
            />
            {addedByError && (
              <p className="text-[11px] font-semibold text-error flex items-center gap-1">
                <span className="material-symbols-outlined text-[14px]">
                  error
                </span>
                <span>{addedByError}</span>
              </p>
            )}
          </div>

          {/* Quick Paste Single-Product Smart Recognition Bar */}
          <div className="rounded-xl border border-[#f5aa6e]/80 bg-[#fff5eb] p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="material-symbols-outlined text-[18px] text-[#b45309] shrink-0">
                  content_paste_go
                </span>
                <div className="min-w-0">
                  <p className="text-[12.5px] font-bold text-[#7c2d12] truncate">
                    วางรายการด่วน (ช่วยแยกและกรอกทุกช่องอัตโนมัติ)
                  </p>
                  <p className="text-[10.5px] text-[#9a3412]/85 truncate">
                    วางข้อมูลรายละเอียดสินค้าเพิ่มเติม ระบบช่วยกรอกแต่ละช่องให้ทันที
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowQuickPaste((prev) => !prev);
                  setQuickPasteError(null);
                }}
                className={`h-8 px-3 rounded-lg text-[12px] font-semibold flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                  showQuickPaste
                    ? "bg-white border border-[#f5aa6e] text-[#8a3900] hover:bg-[#ffe4cc]"
                    : "bg-[#f97316] text-white hover:bg-[#ea580c] shadow-xs"
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">
                  {showQuickPaste ? "expand_less" : "content_paste_go"}
                </span>
                <span>{showQuickPaste ? "ซ่อน" : "วางรายการด่วน"}</span>
              </button>
            </div>

            {showQuickPaste && (
              <div className="flex flex-col gap-2 pt-2 border-t border-[#f5aa6e]/40">
                <textarea
                  rows={4}
                  maxLength={3000}
                  value={quickPasteText}
                  onChange={(e) => {
                    setQuickPasteText(e.target.value);
                    if (quickPasteError) setQuickPasteError(null);
                  }}
                  placeholder={
                    role === "owner"
                      ? "วางหรือพิมพ์ข้อมูลสินค้าทั้งหมด (ไทย/จีน/อังกฤษ) เช่น:\nรุ่น 3085 กระเป๋าสะพายข้างแฟชั่น หนัง PU กันน้ำ ขนาด 8 นิ้ว สะพายได้ถือได้ ผู้หญิง ราคาขาย 290 ทุน 145 สีดำ 10 ใบ สีครีม 5 ใบ ซิปทอง มีสายยาวปรับได้ ช่องใส่ของ 3 ช่อง"
                      : "วางหรือพิมพ์ข้อมูลสินค้าทั้งหมด (ไทย/จีน/อังกฤษ) เช่น:\nรุ่น 3085 กระเป๋าสะพายข้างแฟชั่น หนัง PU กันน้ำ ขนาด 8 นิ้ว สะพายได้ถือได้ ผู้หญิง ราคาขาย 290 สีดำ 10 ใบ สีครีม 5 ใบ ซิปทอง มีสายยาวปรับได้ ช่องใส่ของ 3 ช่อง"
                  }
                  className="w-full p-2.5 rounded-lg bg-white border border-[#f5aa6e]/70 text-[12.5px] text-on-surface placeholder:text-on-surface-variant/70 leading-relaxed focus:outline-none focus:border-[#ea580c] resize-y"
                />
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={isParsingQuickPaste}
                    onClick={handlePasteFromClipboard}
                    className="h-9 px-3 rounded-lg bg-white border border-[#f5aa6e] text-[#8a3900] hover:bg-[#ffe4cc] text-[12px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      content_paste_go
                    </span>
                    <span>วางจากคลิปบอร์ด</span>
                  </button>
                  <button
                    type="button"
                    disabled={!quickPasteText.trim() || isParsingQuickPaste}
                    onClick={handleParseQuickPaste}
                    className="flex-1 min-w-[170px] h-9 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-semibold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                  >
                    <span
                      className={`material-symbols-outlined text-[16px] ${
                        isParsingQuickPaste ? "animate-spin" : ""
                      }`}
                    >
                      {isParsingQuickPaste ? "progress_activity" : "auto_awesome"}
                    </span>
                    <span>
                      {isParsingQuickPaste
                        ? "กำลังวิเคราะห์และกรอกข้อมูล..."
                        : "วิเคราะห์และกรอกข้อมูลอัตโนมัติ"}
                    </span>
                  </button>
                  {quickPasteText && !isParsingQuickPaste && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickPasteText("");
                        setQuickPasteError(null);
                        setQuickPasteSummary(null);
                      }}
                      className="h-9 px-2.5 rounded-lg bg-white/80 text-on-surface-variant hover:text-error text-[12px] font-medium cursor-pointer"
                    >
                      ล้าง
                    </button>
                  )}
                </div>
                {quickPasteError && (
                  <div
                    role="alert"
                    className="rounded-lg px-2.5 py-2 bg-error-container/50 border border-error/40 text-error text-[11.5px] flex items-start gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[15px] shrink-0 mt-0.5">
                      error
                    </span>
                    <span>{quickPasteError}</span>
                  </div>
                )}
                {quickPasteSummary && (
                  <div className="rounded-lg px-2.5 py-2 bg-emerald-50 border border-emerald-300 text-emerald-900 text-[11.5px] font-medium flex items-start gap-1.5">
                    <span className="material-symbols-outlined text-[15px] text-emerald-700 shrink-0 mt-0.5">
                      check_circle
                    </span>
                    <span>{quickPasteSummary}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-[12px] font-medium text-on-surface-variant">
                  รหัสสินค้า (SKU) *
                </label>
                {matchingExistingProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowDuplicateSkuModal(true)}
                    className="text-[10.5px] font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 px-1.5 py-0.5 rounded-md cursor-pointer transition-colors"
                  >
                    ซ้ำในคลัง {matchingExistingProducts.length} ตัว · เลือก
                  </button>
                )}
              </div>
              <input
                type="text"
                required={!name.trim()}
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="เช่น 3085 หรือ SKU-BAG-01"
                className={`w-full h-11 px-3 rounded-lg border text-[14px] font-mono text-on-surface focus:outline-none ${
                  matchingExistingProducts.length > 0
                    ? "bg-amber-50/70 border-amber-400 focus:border-amber-500"
                    : "bg-surface-container-low border-outline-variant/40 focus:border-primary"
                }`}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                ชื่อสินค้า (ไม่บังคับ · เว้นว่างได้)
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="ตั้งชื่อจากประเภท + รหัสอัตโนมัติ"
                className="w-full h-11 px-3 rounded-lg bg-surface-container-low border border-outline-variant/40 text-[14px] text-on-surface focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          <div>
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="text-[12px] font-medium text-on-surface-variant">
                  ประเภท / หมวดหมู่สินค้า *
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setShowInlineAddCat((prev) => !prev);
                    setNewCategoryError("");
                  }}
                  className="text-[11px] font-semibold text-primary hover:underline flex items-center gap-0.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">
                    {showInlineAddCat ? "close" : "add"}
                  </span>
                  <span>
                    {showInlineAddCat ? "ปิด" : "เพิ่มหมวดหมู่สินค้า"}
                  </span>
                </button>
              </div>
              <select
                value={category}
                onChange={(e) => handlePrimaryCategoryChange(e.target.value)}
                className="w-full h-11 px-3 rounded-lg bg-surface-container-low border border-outline-variant/40 text-[14px] text-on-surface focus:outline-none focus:border-primary"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              {/* Optional Secondary Categories (only when a product belongs to >1 category) */}
              {categories.length > 1 && (
                <div className="mt-2 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {extraCategories.map((extraCat) => (
                        <span
                          key={extraCat}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary-container/75 text-on-secondary-container text-[11px] font-semibold"
                        >
                          <span>+ {extraCat}</span>
                          <button
                            type="button"
                            onClick={() => handleToggleExtraCategory(extraCat)}
                            aria-label={`ลบหมวดหมู่รอง ${extraCat}`}
                            className="w-4 h-4 rounded-full hover:bg-black/10 flex items-center justify-center cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[12px]">
                              close
                            </span>
                          </button>
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setShowExtraCategoryPicker((prev) => !prev)
                      }
                      className="text-[11px] font-semibold text-on-surface-variant hover:text-primary inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">
                        {showExtraCategoryPicker ? "expand_less" : "library_add"}
                      </span>
                      <span>
                        {showExtraCategoryPicker
                          ? "ซ่อนตัวเลือกหมวดรอง"
                          : extraCategories.length > 0
                            ? "ปรับหมวดหมู่รอง"
                            : "+ เพิ่มหมวดหมู่รอง (ไม่บังคับ)"}
                      </span>
                    </button>
                  </div>

                  {showExtraCategoryPicker && (
                    <div className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/45 flex flex-col gap-1.5">
                      <span className="text-[11px] text-on-surface-variant">
                        เลือกหมวดหมู่เพิ่มเติม (สูงสุด {MAX_EXTRA_CATEGORIES}{" "}
                        หมวด · ไม่บังคับ) เพื่อให้สินค้าแสดงในหมวดอื่นด้วย
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {categories
                          .filter(
                            (cat) =>
                              cat.trim().toLowerCase() !==
                              category.trim().toLowerCase()
                          )
                          .map((cat) => {
                            const selected = extraCategories.some(
                              (c) => c.toLowerCase() === cat.toLowerCase()
                            );
                            const atLimit =
                              !selected &&
                              extraCategories.length >= MAX_EXTRA_CATEGORIES;
                            return (
                              <button
                                key={cat}
                                type="button"
                                disabled={atLimit}
                                onClick={() => handleToggleExtraCategory(cat)}
                                className={`px-2.5 py-1 rounded-lg border text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                  selected
                                    ? "bg-secondary text-on-secondary border-secondary font-semibold"
                                    : "bg-surface-container-lowest border-outline-variant/45 text-on-surface hover:border-secondary/60"
                                }`}
                              >
                                {selected ? `✓ ${cat}` : `+ ${cat}`}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {showInlineAddCat && (
            <div className="p-2.5 rounded-xl bg-primary-fixed/25 border border-primary/25 flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-primary flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px]">
                  category
                </span>
                <span>เพิ่มหมวดหมู่สินค้าใหม่</span>
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => {
                    setNewCategoryName(e.target.value);
                    setNewCategoryError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddInlineCategory();
                    }
                  }}
                  placeholder="เช่น กระเป๋าคลัทช์, กระเป๋าคาดอก, กระเป๋าเครื่องสำอาง"
                  className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={handleAddInlineCategory}
                  className="h-9 px-3 rounded-lg bg-primary text-on-primary text-[12px] font-semibold shrink-0 cursor-pointer"
                >
                  เพิ่ม
                </button>
              </div>
              {newCategoryError && (
                <p className="text-[11px] text-error">{newCategoryError}</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                {hasColors
                  ? "จำนวนรวมจากทุกสี (ใบ/ชิ้น)"
                  : "จำนวนคงเหลือ (ใบ/ชิ้น)"}
              </label>
              <input
                type="number"
                min="0"
                readOnly={hasColors}
                value={hasColors ? String(totalColorStock) : stock}
                onChange={(e) => setStock(e.target.value)}
                className={`w-full h-11 px-3 rounded-lg border border-outline-variant/40 text-[14px] tabular-nums focus:outline-none focus:border-primary ${
                  hasColors
                    ? "bg-surface-container text-primary font-semibold"
                    : "bg-surface-container-low text-on-surface"
                }`}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                แจ้งเตือนใกล้หมด (ใบ/ชิ้น)
              </label>
              <input
                type="number"
                min="1"
                value={lowThreshold}
                onChange={(e) => setLowThreshold(e.target.value)}
                className="w-full h-11 px-3 rounded-lg bg-surface-container-low border border-outline-variant/40 text-[14px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className={`grid gap-3 ${role === "owner" ? "grid-cols-2" : "grid-cols-1"}`}>
            {role === "owner" && (
              <div>
                <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                  ต้นทุนต่อชิ้น (฿/ชิ้น)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg bg-surface-container-low border border-outline-variant/40 text-[14px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
            )}
            <div>
              <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                ราคาขาย (฿/ชิ้น)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={sellPrice}
                onChange={(e) => setSellPrice(e.target.value)}
                className="w-full h-11 px-3 rounded-lg bg-surface-container-low border border-outline-variant/40 text-[14px] text-primary font-semibold tabular-nums focus:outline-none focus:border-primary"
              />
            </div>
          </div>

          {/* Optional Structured Product Details (can also be filled in later) */}
          <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/40 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => setShowOptionalSpecs((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="text-[12px] font-semibold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[15px] text-primary">
                  tune
                </span>
                <span>รายละเอียดสินค้า (ขนาด · ผ้า · รูปแบบ · เพศ)</span>
              </span>
              <span className="text-[11px] font-medium text-primary flex items-center gap-0.5 shrink-0">
                <span>{showOptionalSpecs ? "ซ่อน" : "ระบุเลย / ใส่ทีหลังได้"}</span>
                <span className="material-symbols-outlined text-[16px]">
                  {showOptionalSpecs ? "expand_less" : "expand_more"}
                </span>
              </span>
            </button>

            {showOptionalSpecs && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-outline-variant/30">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.5px] font-medium text-on-surface-variant">
                    ขนาดกระเป๋า
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={size}
                    onChange={(e) => setSize(e.target.value)}
                    placeholder="เช่น 8 นิ้ว, 22×15 ซม., กลาง"
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                  />
                  <div className="flex flex-wrap gap-1">
                    {PRODUCT_SIZE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setSize(preset)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] border transition-colors cursor-pointer ${
                          size.trim() === preset
                            ? "bg-primary text-on-primary border-primary font-semibold"
                            : "bg-surface-container-lowest text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.5px] font-medium text-on-surface-variant">
                    ผ้า / วัสดุ
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    placeholder="เช่น ผ้าไนลอนกันน้ำ, หนัง PU"
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                  />
                  <div className="flex flex-wrap gap-1">
                    {PRODUCT_MATERIAL_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setMaterial(preset)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] border transition-colors cursor-pointer ${
                          material.trim() === preset
                            ? "bg-primary text-on-primary border-primary font-semibold"
                            : "bg-surface-container-lowest text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.5px] font-medium text-on-surface-variant">
                    รูปแบบใช้งาน
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={usageStyle}
                    onChange={(e) => setUsageStyle(e.target.value)}
                    placeholder="เช่น ถือได้/สะพายข้าง, ไปทำงาน"
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                  />
                  <div className="flex flex-wrap gap-1">
                    {PRODUCT_USAGE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setUsageStyle(preset)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] border transition-colors cursor-pointer ${
                          usageStyle.trim() === preset
                            ? "bg-primary text-on-primary border-primary font-semibold"
                            : "bg-surface-container-lowest text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.5px] font-medium text-on-surface-variant">
                    สำหรับเพศ
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={targetGender}
                    onChange={(e) => setTargetGender(e.target.value)}
                    placeholder="เช่น ผู้หญิง, ผู้ชาย, ใช้ได้ทั้งชาย-หญิง"
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                  />
                  <div className="flex flex-wrap gap-1">
                    {PRODUCT_GENDER_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTargetGender(preset)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] border transition-colors cursor-pointer ${
                          targetGender.trim() === preset
                            ? "bg-primary text-on-primary border-primary font-semibold"
                            : "bg-surface-container-lowest text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Optional Extra Details (Searchable) + 1-click Auto-Fill from Product Photo */}
          <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/40 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-[12px] font-semibold text-on-surface flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px] text-primary">
                  sticky_note_2
                </span>
                <span>รายละเอียดเพิ่มเติม (ไม่บังคับ · ค้นหาได้ทั้งหมด)</span>
              </label>
              {(imageUrl || selectedColors.some((c) => Boolean(c.imageUrl))) && (
                <button
                  type="button"
                  disabled={generatingTags}
                  onClick={async () => {
                    const targetImg =
                      imageUrl ||
                      selectedColors.find((c) => c.imageUrl)?.imageUrl ||
                      "";
                    if (!targetImg) return;
                    setGeneratingTags(true);
                    setTagError(null);
                    const result = await generateProductSearchTagsFromPhoto({
                      imageUrl: targetImg.startsWith("data:") ? undefined : targetImg,
                      imageDataUrl: targetImg.startsWith("data:") ? targetImg : undefined,
                      name: name.trim(),
                      category,
                    });
                    setGeneratingTags(false);
                    if (!result.ok || !result.tags) {
                      setTagError(result.error || "สร้างรายละเอียดเพิ่มเติมไม่สำเร็จ");
                      return;
                    }
                    setSearchTags((prev) =>
                      prev.trim()
                        ? `${prev.trim()}, ${result.tags}`.slice(0, 300)
                        : result.tags!.slice(0, 300)
                    );
                  }}
                  className="h-7 px-2.5 rounded-lg bg-primary-fixed hover:bg-primary/20 text-on-primary-fixed text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <span
                    className={`material-symbols-outlined text-[14px] ${
                      generatingTags ? "animate-spin" : ""
                    }`}
                  >
                    {generatingTags ? "progress_activity" : "auto_awesome"}
                  </span>
                  <span>
                    {generatingTags ? "กำลังอ่านรูป..." : "สร้างรายละเอียดจากรูป"}
                  </span>
                </button>
              )}
            </div>
            <textarea
              rows={2}
              maxLength={300}
              value={searchTags}
              onChange={(e) => setSearchTags(e.target.value)}
              placeholder="เช่น หนังลิ้นจี่, เป้ได้สะพายได้, ซิปทอง, มีสายยาวปรับได้, ลาคอส, กันน้ำ (ข้อมูลนอกเหนือจากช่องด้านบนจะถูกเก็บไว้ที่นี่และค้นหาได้)"
              className="w-full p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary resize-y"
            />
            {tagError && (
              <p className="text-[11px] font-semibold text-error">{tagError}</p>
            )}
          </div>

          {/* Color Variants & Per-Color Photos */}
          <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/40 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-primary">
                  palette
                </span>
                <span>สีสินค้า &amp; รูปภาพแยกตามสี</span>
              </span>
              <span className="text-[11px] text-on-surface-variant tabular-nums">
                เลือกแล้ว {selectedColors.length} สี
              </span>
            </div>

            {/* Preset Color Swatch Buttons */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {PRESET_COLORS.map((preset) => {
                const isSelected = selectedColors.some(
                  (c) => c.name === preset.name
                );
                return (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => handleTogglePresetColor(preset)}
                    className={`h-8 px-2.5 rounded-full text-[11px] font-medium flex items-center gap-1.5 border transition-all cursor-pointer ${
                      isSelected
                        ? "bg-primary-fixed text-on-primary-fixed border-primary font-semibold shadow-xs"
                        : "bg-surface-container-lowest text-on-surface border-outline-variant/50 hover:bg-surface-container"
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                      style={{ backgroundColor: preset.hex }}
                    />
                    <span>{preset.name}</span>
                    {isSelected && (
                      <span className="material-symbols-outlined text-[14px]">
                        check
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Custom Color Adder */}
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label="เลือกโค้ดสีเพิ่มเติม"
                value={customColorHex}
                onChange={(e) => setCustomColorHex(e.target.value)}
                className="w-9 h-9 rounded-lg border border-outline-variant/50 bg-surface-container-lowest p-0.5 cursor-pointer shrink-0"
              />
              <input
                type="text"
                value={customColorName}
                onChange={(e) => setCustomColorName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomColor();
                  }
                }}
                placeholder="เพิ่มสีอื่น เช่น ชมพูพาสเทล, ทองแดง..."
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[12px] text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={handleAddCustomColor}
                disabled={!customColorName.trim()}
                className="h-9 px-3 rounded-lg bg-surface-container text-primary font-semibold text-[12px] hover:bg-primary-fixed disabled:opacity-40 cursor-pointer shrink-0"
              >
                + เพิ่มสี
              </button>
            </div>

            {/* Selected Colors with Per-Color Stock Quantity & Image Upload */}
            {selectedColors.length > 0 && (
              <div className="flex flex-col gap-2 pt-1 border-t border-outline-variant/30">
                {selectedColors.map((color, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col gap-2 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/30"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <div className="relative w-10 h-10 rounded-lg bg-surface-container border border-outline-variant/30 overflow-hidden flex items-center justify-center shrink-0">
                          {color.imageUrl ? (
                            <ResilientImage
                              src={color.imageUrl}
                              alt={`สี${color.name}`}
                              fallbackIcon="palette"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span
                              className="w-5 h-5 rounded-full border border-black/15"
                              style={{ backgroundColor: color.hex }}
                            />
                          )}
                          {uploadingColorIdx === idx && (
                            <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                              <span className="material-symbols-outlined text-[16px] text-white animate-spin">
                                progress_activity
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <label
                              title="เปลี่ยนเฉดสี"
                              className="relative w-4 h-4 rounded-full border border-black/15 shrink-0 cursor-pointer overflow-hidden"
                              style={{ backgroundColor: color.hex }}
                            >
                              <input
                                type="color"
                                aria-label={`เฉดสี ${color.name}`}
                                value={color.hex}
                                onChange={(e) =>
                                  setSelectedColors((prev) =>
                                    prev.map((c, i) =>
                                      i === idx
                                        ? { ...c, hex: e.target.value }
                                        : c
                                    )
                                  )
                                }
                                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                              />
                            </label>
                            {editingAddColorIdx === idx ? (
                              <div className="flex items-center gap-1 flex-1 min-w-[140px]">
                                <input
                                  type="text"
                                  maxLength={40}
                                  value={editingAddColorDraft}
                                  aria-label={`แก้ไขชื่อสี ${idx + 1}`}
                                  placeholder="พิมพ์ชื่อสีใหม่"
                                  onChange={(e) =>
                                    setEditingAddColorDraft(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      const next = editingAddColorDraft
                                        .trim()
                                        .slice(0, 40);
                                      if (next) {
                                        setSelectedColors((prev) =>
                                          prev.map((c, i) =>
                                            i === idx ? { ...c, name: next } : c
                                          )
                                        );
                                      }
                                      setEditingAddColorIdx(null);
                                      setEditingAddColorDraft("");
                                    } else if (e.key === "Escape") {
                                      setEditingAddColorIdx(null);
                                      setEditingAddColorDraft("");
                                    }
                                  }}
                                  className="h-7 px-2 rounded-md bg-surface-container-low border border-primary text-[12px] font-semibold text-on-surface flex-1 min-w-0 focus:outline-none focus:bg-surface-container-lowest"
                                />
                                <button
                                  type="button"
                                  aria-label="บันทึกชื่อสี"
                                  onClick={() => {
                                    const next = editingAddColorDraft
                                      .trim()
                                      .slice(0, 40);
                                    if (next) {
                                      setSelectedColors((prev) =>
                                        prev.map((c, i) =>
                                          i === idx ? { ...c, name: next } : c
                                        )
                                      );
                                    }
                                    setEditingAddColorIdx(null);
                                    setEditingAddColorDraft("");
                                  }}
                                  className="w-7 h-7 rounded-md bg-primary text-on-primary flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    check
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  aria-label="ยกเลิกการแก้ชื่อสี"
                                  onClick={() => {
                                    setEditingAddColorIdx(null);
                                    setEditingAddColorDraft("");
                                  }}
                                  className="w-7 h-7 rounded-md bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[15px]">
                                    close
                                  </span>
                                </button>
                              </div>
                            ) : (
                              <>
                                <span className="text-[12.5px] font-semibold text-on-surface truncate">
                                  {color.name}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAddColorIdx(idx);
                                    setEditingAddColorDraft(color.name);
                                  }}
                                  className="h-6 px-1.5 rounded-md bg-surface-container hover:bg-primary-fixed/70 text-on-surface-variant hover:text-primary text-[10.5px] font-semibold inline-flex items-center gap-0.5 cursor-pointer shrink-0 transition-colors"
                                >
                                  <span className="material-symbols-outlined text-[13px]">
                                    edit
                                  </span>
                                  <span>แก้ชื่อสี</span>
                                </button>
                              </>
                            )}
                          </div>
                          <p className="text-[10px] text-on-surface-variant mt-0.5 flex items-center gap-1">
                            {uploadingColorIdx === idx ? (
                              <>
                                <span className="material-symbols-outlined text-[12px] text-primary animate-spin shrink-0">
                                  progress_activity
                                </span>
                                <span className="text-primary font-medium truncate">
                                  {uploadStageLabel}
                                </span>
                              </>
                            ) : color.imageUrl ? (
                              "แนบรูปสีแล้ว"
                            ) : (
                              "ยังไม่มีรูปสี"
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={uploadingColorIdx !== null || isUploadingMainPhoto}
                          title="ถ่ายรูปสีด้วยกล้อง"
                          onClick={() => {
                            activeColorIndexRef.current = idx;
                            colorCameraInputRef.current?.click();
                          }}
                          className="h-8 px-2 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            photo_camera
                          </span>
                          <span className="hidden sm:inline">ถ่ายรูป</span>
                        </button>
                        <button
                          type="button"
                          disabled={uploadingColorIdx !== null || isUploadingMainPhoto}
                          title="เพิ่มรูปสีจากคลังรูปภาพ"
                          onClick={() => {
                            activeColorIndexRef.current = idx;
                            colorGalleryInputRef.current?.click();
                          }}
                          className="h-8 px-2 rounded-lg bg-primary-fixed text-on-primary-fixed hover:bg-primary-fixed-dim text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <span className="material-symbols-outlined text-[15px]">
                            add_photo_alternate
                          </span>
                          <span>{color.imageUrl ? "เปลี่ยนรูป" : "เพิ่มรูปสี"}</span>
                        </button>
                        {color.imageUrl && (
                          <button
                            type="button"
                            aria-label={`ลบรูปสี${color.name}`}
                            onClick={() =>
                              setSelectedColors((prev) =>
                                prev.map((c, i) =>
                                  i === idx ? { ...c, imageUrl: undefined } : c
                                )
                              )
                            }
                            className="w-8 h-8 rounded-lg bg-surface-container text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[16px]">
                              hide_image
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`ลบสี${color.name}`}
                          onClick={() =>
                            setSelectedColors((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="w-8 h-8 rounded-lg bg-surface-container text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            close
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Per-color stock quantity row */}
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-outline-variant/20">
                      <span className="text-[11px] font-medium text-on-surface-variant">
                        จำนวนสี{color.name}ในคลัง
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateColorStock(idx, (color.stock ?? 0) - 1)
                          }
                          className="w-7 h-7 rounded-md bg-surface-container text-on-surface font-bold text-[14px] flex items-center justify-center cursor-pointer hover:bg-surface-container-high"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min="0"
                          aria-label={`จำนวนสี${color.name}`}
                          value={color.stock ?? 0}
                          onChange={(e) =>
                            handleUpdateColorStock(
                              idx,
                              parseInt(e.target.value, 10) || 0
                            )
                          }
                          className="w-16 h-7 px-1.5 text-center rounded-md bg-surface-container-low border border-outline-variant/40 text-[13px] font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateColorStock(idx, (color.stock ?? 0) + 1)
                          }
                          className="w-7 h-7 rounded-md bg-surface-container text-on-surface font-bold text-[14px] flex items-center justify-center cursor-pointer hover:bg-surface-container-high"
                        >
                          +
                        </button>
                        <span className="text-[11px] text-on-surface-variant">
                          ใบ/ชิ้น
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
                <div className="flex items-center justify-between px-1 pt-0.5 text-[11px]">
                  <span className="text-on-surface-variant">
                    รวมสต็อกทุกสีอัตโนมัติ
                  </span>
                  <span className="font-bold text-primary tabular-nums">
                    {totalColorStock.toLocaleString()} ใบ/ชิ้น
                  </span>
                </div>
              </div>
            )}

            <input
              ref={colorCameraInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              capture="environment"
              className="hidden"
              onChange={handleColorImageChange}
            />
            <input
              ref={colorGalleryInputRef}
              type="file"
              accept="image/*,.heic,.heif"
              className="hidden"
              onChange={handleColorImageChange}
            />
          </div>

          {(saveError || addedByError) && (
            <div
              role="alert"
              className="rounded-xl bg-error-container/45 border border-error/50 px-3 py-2 text-[12px] font-semibold text-error flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[16px] shrink-0">
                error
              </span>
              <span className="flex-1">{saveError || addedByError}</span>
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="flex-1 h-11 rounded-xl bg-surface-container text-on-surface font-semibold text-[14px] cursor-pointer disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={
                isSaving || isUploadingMainPhoto || uploadingColorIdx !== null
              }
              className="flex-[1.5] h-11 rounded-xl bg-primary text-on-primary font-semibold text-[14px] shadow-md active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
            >
              {(isSaving ||
                isUploadingMainPhoto ||
                uploadingColorIdx !== null) && (
                <span className="material-symbols-outlined text-[18px] animate-spin">
                  progress_activity
                </span>
              )}
              <span>
                {isSaving
                  ? "กำลังบันทึกลงคลาวด์..."
                  : isUploadingMainPhoto || uploadingColorIdx !== null
                    ? uploadStageLabel
                    : "บันทึกสินค้าใหม่"}
              </span>
            </button>
          </div>
        </form>
      </div>

      {showDuplicateSkuModal && matchingExistingProducts.length > 0 && (
        <DuplicateSkuPickerModal
          sku={sku.trim()}
          role={role}
          candidates={matchingExistingProducts}
          allowCreateNew
          onSelectProduct={handleSelectExistingDuplicate}
          onCreateNew={() => void finalizeCreateNewProduct()}
          onClose={() => setShowDuplicateSkuModal(false)}
        />
      )}
    </div>
  );
}

