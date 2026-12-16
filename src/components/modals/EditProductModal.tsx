import { useEffect, useRef, useState } from "react";
import {
  ProductColorVariant,
  ProductItem,
  RoleMode,
  StockApprovalColorChange,
  StockApprovalRequest,
} from "../../types";
import { uploadPhoto, type PhotoUploadStage } from "../../utils/image";
import { generateProductSearchTagsFromPhoto } from "../../utils/productAutoTags";
import {
  MAX_EXTRA_CATEGORIES,
  sanitizeExtraCategories,
} from "../../utils/productCategories";
import { ImageLightboxModal } from "../ImageLightboxModal";
import { ResilientImage } from "../ResilientImage";
import {
  PRESET_COLORS,
  PRODUCT_GENDER_PRESETS,
  PRODUCT_MATERIAL_PRESETS,
  PRODUCT_SIZE_PRESETS,
  PRODUCT_USAGE_PRESETS,
} from "./modalConstants";

interface EditProductModalProps {
  product: ProductItem;
  role: RoleMode;
  categories: string[];
  staffNames?: string[];
  pendingRequest: StockApprovalRequest | null;
  onClose: () => void;
  onUpdateOwner: (updated: ProductItem, staffName?: string) => void;
  onDeleteProduct: (productId: string) => void;
  onUpdateProductDetails: (
    updated: Pick<
      ProductItem,
      | "id"
      | "name"
      | "sku"
      | "category"
      | "extraCategories"
      | "sellPriceThb"
      | "lowThreshold"
      | "imageUrl"
      | "colors"
      | "searchTags"
      | "size"
      | "material"
      | "usageStyle"
      | "targetGender"
    >,
    staffName?: string
  ) => void;
  onRequestStockChange: (
    product: ProductItem,
    requestedStock: number,
    reason: string,
    requestedColors?: StockApprovalColorChange[],
    requestedBy?: string
  ) => StockApprovalRequest;
  onSwitchToOwnerAuth: () => void;
  onMoveProductCategory?: (productId: string, targetCategory: string) => void;
  onQuickSavePhoto?: (
    productId: string,
    payload: { imageUrl?: string; colors?: ProductColorVariant[] }
  ) => Promise<boolean>;
}

interface EditableColorRow extends ProductColorVariant {
  stock: number;
  requestedStock: number;
}

export function EditProductModal({
  product,
  role,
  categories,
  staffNames = [],
  pendingRequest,
  onClose,
  onUpdateOwner,
  onDeleteProduct,
  onUpdateProductDetails,
  onRequestStockChange,
  onSwitchToOwnerAuth,
  onMoveProductCategory,
  onQuickSavePhoto,
}: EditProductModalProps) {
  const staffNameInputRef = useRef<HTMLInputElement>(null);
  const [staffName, setStaffName] = useState(() => {
    try {
      return (
        window.localStorage.getItem("denewstock_last_staff_name_v1") || ""
      );
    } catch {
      return "";
    }
  });
  const [staffNameError, setStaffNameError] = useState("");
  const [photoSavedNotice, setPhotoSavedNotice] = useState<string | null>(null);
  const editCameraInputRef = useRef<HTMLInputElement>(null);
  const editGalleryInputRef = useRef<HTMLInputElement>(null);
  const editColorCameraInputRef = useRef<HTMLInputElement>(null);
  const editColorGalleryInputRef = useRef<HTMLInputElement>(null);
  const activeEditColorIdxRef = useRef<number | null>(null);
  const [name, setName] = useState(product.name);
  const [sku, setSku] = useState(product.sku);
  const [category, setCategory] = useState(
    product.category || categories[0] || ""
  );
  const [extraCategories, setExtraCategories] = useState<string[]>(() =>
    sanitizeExtraCategories(
      product.category || categories[0] || "",
      product.extraCategories
    )
  );
  const [showExtraCategoryPicker, setShowExtraCategoryPicker] = useState(false);
  const [showMoveCategoryBox, setShowMoveCategoryBox] = useState(false);
  const [newMoveCategoryName, setNewMoveCategoryName] = useState("");
  const [sellPrice, setSellPrice] = useState(String(product.sellPriceThb));
  const [lowThreshold, setLowThreshold] = useState(
    String(product.lowThreshold)
  );
  const [landedCost, setLandedCost] = useState(String(product.landedCostThb));
  const [stock, setStock] = useState(String(product.stock));
  const [imageUrl, setImageUrl] = useState<string | undefined>(product.imageUrl);
  const [size, setSize] = useState<string>(product.size || "");
  const [material, setMaterial] = useState<string>(product.material || "");
  const [usageStyle, setUsageStyle] = useState<string>(product.usageStyle || "");
  const [targetGender, setTargetGender] = useState<string>(
    product.targetGender || ""
  );
  const [searchTags, setSearchTags] = useState<string>(product.searchTags || "");
  const [generatingTags, setGeneratingTags] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [editableColors, setEditableColors] = useState<EditableColorRow[]>(() => {
    const raw = product.colors ?? [];
    const allUndefined =
      raw.length > 0 && raw.every((c) => typeof c.stock !== "number");
    return raw.map((c, idx) => {
      const initialColorStock =
        typeof c.stock === "number"
          ? Math.max(0, Math.round(c.stock))
          : allUndefined && idx === 0
            ? Math.max(0, Math.round(product.stock))
            : 0;
      return {
        ...c,
        stock: initialColorStock,
        requestedStock: initialColorStock,
      };
    });
  });
  const [newEditColorName, setNewEditColorName] = useState("");
  const [newEditColorHex, setNewEditColorHex] = useState("#d884af");
  const [editingColorIdx, setEditingColorIdx] = useState<number | null>(null);
  const [editingColorNameDraft, setEditingColorNameDraft] = useState("");
  const [uploadingColorIdx, setUploadingColorIdx] = useState<number | null>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [uploadStage, setUploadStage] = useState<PhotoUploadStage | null>(null);
  const [photoAlert, setPhotoAlert] = useState<{
    type: "warning" | "error";
    message: string;
  } | null>(null);
  const [reason, setReason] = useState("ตรวจนับสต็อกจริงหน้าร้าน");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [submittedRequest, setSubmittedRequest] =
    useState<StockApprovalRequest | null>(null);
  const [fullscreenImageIndex, setFullscreenImageIndex] = useState<
    number | null
  >(null);

  const lightboxImages = (() => {
    const items: Array<{ url: string; label: string }> = [];
    const seen = new Set<string>();
    const baseName = name.trim() || product.name;
    if (imageUrl) {
      seen.add(imageUrl);
      items.push({ url: imageUrl, label: `${baseName} (${sku.trim() || product.sku})` });
    }
    editableColors.forEach((col) => {
      if (col.imageUrl && !seen.has(col.imageUrl)) {
        seen.add(col.imageUrl);
        items.push({
          url: col.imageUrl,
          label: `${baseName} · สี${col.name}`,
        });
      }
    });
    return items;
  })();

  const openFullscreenImage = (targetUrl: string) => {
    const idx = lightboxImages.findIndex((item) => item.url === targetUrl);
    setFullscreenImageIndex(idx >= 0 ? idx : 0);
  };

  useEffect(() => {
    if (fullscreenImageIndex === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setFullscreenImageIndex(null);
      } else if (e.key === "ArrowRight" && lightboxImages.length > 1) {
        setFullscreenImageIndex((prev) =>
          prev === null ? null : (prev + 1) % lightboxImages.length
        );
      } else if (e.key === "ArrowLeft" && lightboxImages.length > 1) {
        setFullscreenImageIndex((prev) =>
          prev === null
            ? null
            : (prev - 1 + lightboxImages.length) % lightboxImages.length
        );
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [fullscreenImageIndex, lightboxImages.length]);

  const hasColors = editableColors.length > 0;
  const ownerTotalColorStock = editableColors.reduce(
    (sum, c) => sum + Math.max(0, Math.round(c.stock)),
    0
  );
  const staffRequestedColorTotal = editableColors.reduce(
    (sum, c) => sum + Math.max(0, Math.round(c.requestedStock)),
    0
  );
  const parsedManualStock = Math.max(0, parseInt(stock, 10) || 0);
  const effectiveStock = hasColors
    ? role === "owner"
      ? ownerTotalColorStock
      : staffRequestedColorTotal
    : parsedManualStock;
  const stockDelta = effectiveStock - product.stock;
  const hasColorStockChange =
    hasColors && editableColors.some((c) => c.requestedStock !== c.stock);
  const hasStockChange = hasColors
    ? role === "owner"
      ? ownerTotalColorStock !== product.stock ||
        editableColors.some(
          (c, idx) => c.stock !== (product.colors?.[idx]?.stock ?? 0)
        )
      : hasColorStockChange || staffRequestedColorTotal !== product.stock
    : parsedManualStock !== product.stock;

  const categoryOptions = Array.from(
    new Set([category, ...categories, ...extraCategories].filter(Boolean))
  );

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

  const uploadStageLabel =
    uploadStage === "compressing"
      ? "กำลังย่อขนาดรูปภาพ (≤800px)..."
      : uploadStage === "uploading"
        ? "กำลังอัปโหลดขึ้น Cloudinary..."
        : "กำลังย่อและอัปโหลดรูป...";

  const handleEditPhotoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingPhoto(true);
    setUploadStage("compressing");
    setPhotoAlert(null);
    setPhotoSavedNotice(null);
    try {
      const result = await uploadPhoto(file, {
        folder: "products",
        maxDimension: 800,
        quality: 0.7,
        onStageChange: setUploadStage,
      });
      setImageUrl(result.url);
      if (onQuickSavePhoto) {
        const savedOk = await onQuickSavePhoto(product.id, {
          imageUrl: result.url,
        });
        if (savedOk) {
          setPhotoSavedNotice("บันทึกรูปสินค้าลงคลังแล้ว ✓");
        } else {
          setPhotoAlert({
            type: "error",
            message:
              "อัปโหลดรูปแล้ว แต่บันทึกลงคลาวด์ไม่สำเร็จ กรุณากดบันทึกอีกครั้ง",
          });
        }
      }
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
      setIsUploadingPhoto(false);
      setUploadStage(null);
      if (editCameraInputRef.current) editCameraInputRef.current.value = "";
      if (editGalleryInputRef.current) editGalleryInputRef.current.value = "";
    }
  };

  const handleEditColorPhotoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    const targetIdx = activeEditColorIdxRef.current;
    if (!file || targetIdx === null) return;
    setUploadingColorIdx(targetIdx);
    setUploadStage("compressing");
    setPhotoAlert(null);
    setPhotoSavedNotice(null);
    try {
      const result = await uploadPhoto(file, {
        folder: "colors",
        maxDimension: 800,
        quality: 0.7,
        onStageChange: setUploadStage,
      });
      const nextEditableColors = editableColors.map((c, idx) =>
        idx === targetIdx ? { ...c, imageUrl: result.url } : c
      );
      setEditableColors(nextEditableColors);
      const shouldSetMainImage = !imageUrl;
      if (shouldSetMainImage) {
        setImageUrl(result.url);
      }
      if (onQuickSavePhoto) {
        const sanitizedNextColors: ProductColorVariant[] = nextEditableColors
          .map((c, i) => {
            const baseVariant: ProductColorVariant = {
              name:
                c.name.trim() || product.colors?.[i]?.name || `สี ${i + 1}`,
              hex: c.hex || "#94A3B8",
              stock: Math.max(0, Math.round(c.stock)),
            };
            if (c.imageUrl) {
              baseVariant.imageUrl = c.imageUrl;
            }
            return baseVariant;
          })
          .filter((c) => c.name.length > 0);
        const savedOk = await onQuickSavePhoto(product.id, {
          colors: sanitizedNextColors,
          ...(shouldSetMainImage ? { imageUrl: result.url } : {}),
        });
        if (savedOk) {
          setPhotoSavedNotice("บันทึกรูปสีสินค้าลงคลังแล้ว ✓");
        } else {
          setPhotoAlert({
            type: "error",
            message:
              "อัปโหลดรูปสีแล้ว แต่บันทึกลงคลาวด์ไม่สำเร็จ กรุณากดบันทึกอีกครั้ง",
          });
        }
      }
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
      activeEditColorIdxRef.current = null;
      if (editColorCameraInputRef.current) editColorCameraInputRef.current.value = "";
      if (editColorGalleryInputRef.current) editColorGalleryInputRef.current.value = "";
    }
  };

  const handleCommitEditColorName = (idx: number) => {
    const nextName = editingColorNameDraft.trim().slice(0, 40);
    if (nextName) {
      setEditableColors((prev) =>
        prev.map((c, i) => (i === idx ? { ...c, name: nextName } : c))
      );
    }
    setEditingColorIdx(null);
    setEditingColorNameDraft("");
  };

  const handleToggleEditPresetColor = (preset: { name: string; hex: string }) => {
    setEditableColors((prev) => {
      const existing = prev.find(
        (c) => c.name.toLowerCase() === preset.name.toLowerCase()
      );
      if (existing) {
        if (role !== "owner" && existing.stock > 0) {
          return prev;
        }
        return prev.filter(
          (c) => c.name.toLowerCase() !== preset.name.toLowerCase()
        );
      }
      if (prev.length >= 20) return prev;
      return [
        ...prev,
        { name: preset.name, hex: preset.hex, stock: 0, requestedStock: 0 },
      ];
    });
  };

  const handleAddCustomEditColor = () => {
    const trimmed = newEditColorName.trim().slice(0, 40);
    if (!trimmed || editableColors.length >= 20) return;
    if (
      editableColors.some(
        (c) => c.name.toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setNewEditColorName("");
      return;
    }
    setEditableColors((prev) => [
      ...prev,
      { name: trimmed, hex: newEditColorHex, stock: 0, requestedStock: 0 },
    ]);
    setNewEditColorName("");
  };

  const handleUpdateColorStockRow = (idx: number, nextQty: number) => {
    const clamped = Math.max(0, Math.min(1000000, Math.round(nextQty) || 0));
    setEditableColors((prev) =>
      prev.map((c, i) =>
        i === idx
          ? role === "owner"
            ? { ...c, stock: clamped, requestedStock: clamped }
            : { ...c, requestedStock: clamped }
          : c
      )
    );
    if (submittedRequest) setSubmittedRequest(null);
  };

  const ensureStaffName = (): string | null => {
    const clean = staffName.trim().slice(0, 80);
    if (!clean) {
      setStaffNameError("กรุณากรอกชื่อพนักงานผู้ทำรายการทุกครั้ง");
      staffNameInputRef.current?.focus();
      staffNameInputRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      return null;
    }
    try {
      window.localStorage.setItem("denewstock_last_staff_name_v1", clean);
    } catch {
      // ignore storage errors
    }
    return clean;
  };

  const handleSaveDetailsOrOwner = (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploadingPhoto || uploadingColorIdx !== null) return;
    const cleanStaffName = ensureStaffName();
    if (!cleanStaffName) return;
    const cleanedName = name.trim() || product.name;
    const cleanedSku = sku.trim() || product.sku;
    const parsedPrice = Math.max(0, parseFloat(sellPrice) || 0);
    const parsedThreshold = Math.max(0, parseInt(lowThreshold, 10) || 0);
    const cleanedColors: ProductColorVariant[] =
      editableColors.length > 0
        ? editableColors
            .map((c, i) => {
              const effectiveName =
                i === editingColorIdx && editingColorNameDraft.trim()
                  ? editingColorNameDraft.trim().slice(0, 40)
                  : c.name.trim();
              const baseVariant: ProductColorVariant = {
                name: effectiveName || product.colors?.[i]?.name || `สี ${i + 1}`,
                hex: c.hex || "#94A3B8",
                stock: Math.max(0, Math.round(c.stock)),
              };
              if (c.imageUrl) {
                baseVariant.imageUrl = c.imageUrl;
              }
              return baseVariant;
            })
            .filter((c) => c.name.length > 0)
        : [];

    const cleanTags = searchTags.trim().slice(0, 300);
    const cleanSize = size.trim().slice(0, 100);
    const cleanMaterial = material.trim().slice(0, 100);
    const cleanUsageStyle = usageStyle.trim().slice(0, 100);
    const cleanTargetGender = targetGender.trim().slice(0, 60);
    const resolvedCategory = category || product.category;
    const cleanExtraCategories = sanitizeExtraCategories(
      resolvedCategory,
      extraCategories
    );

    if (role === "owner") {
      const finalOwnerStock =
        cleanedColors.length > 0
          ? cleanedColors.reduce((sum, c) => sum + Math.max(0, c.stock ?? 0), 0)
          : parsedManualStock;
      onUpdateOwner(
        {
          ...product,
          name: cleanedName,
          sku: cleanedSku,
          category: resolvedCategory,
          extraCategories:
            cleanExtraCategories.length > 0 ? cleanExtraCategories : undefined,
          sellPriceThb: parsedPrice,
          lowThreshold: parsedThreshold,
          landedCostThb: Math.max(0, parseFloat(landedCost) || 0),
          stock: finalOwnerStock,
          imageUrl,
          colors: cleanedColors,
          searchTags: cleanTags || undefined,
          size: cleanSize || undefined,
          material: cleanMaterial || undefined,
          usageStyle: cleanUsageStyle || undefined,
          targetGender: cleanTargetGender || undefined,
          updatedAt: "เมื่อสักครู่",
        },
        cleanStaffName
      );
      onClose();
    } else {
      onUpdateProductDetails(
        {
          id: product.id,
          name: cleanedName,
          sku: cleanedSku,
          category: resolvedCategory,
          extraCategories:
            cleanExtraCategories.length > 0 ? cleanExtraCategories : undefined,
          sellPriceThb: parsedPrice,
          lowThreshold: parsedThreshold,
          imageUrl,
          colors: cleanedColors,
          searchTags: cleanTags || undefined,
          size: cleanSize || undefined,
          material: cleanMaterial || undefined,
          usageStyle: cleanUsageStyle || undefined,
          targetGender: cleanTargetGender || undefined,
        },
        cleanStaffName
      );
    }
  };

  const handleSendStockPermissionRequest = () => {
    if (!hasStockChange) return;
    const cleanStaffName = ensureStaffName();
    if (!cleanStaffName) return;
    const requestedColorChanges: StockApprovalColorChange[] | undefined =
      hasColors
        ? editableColors.map((c, i) => {
            const effectiveName =
              i === editingColorIdx && editingColorNameDraft.trim()
                ? editingColorNameDraft.trim().slice(0, 40)
                : c.name.trim();
            return {
              name: effectiveName || product.colors?.[i]?.name || `สี ${i + 1}`,
              hex: c.hex || "#94A3B8",
              currentStock: Math.max(0, Math.round(c.stock)),
              requestedStock: Math.max(0, Math.round(c.requestedStock)),
            };
          })
        : undefined;
    const computedRequestedTotal = requestedColorChanges
      ? requestedColorChanges.reduce((sum, c) => sum + c.requestedStock, 0)
      : parsedManualStock;

    const created = onRequestStockChange(
      {
        ...product,
        name: name.trim() || product.name,
        sku: sku.trim() || product.sku,
      },
      computedRequestedTotal,
      reason.trim() || "ขออนุญาตปรับยอดสต็อก",
      requestedColorChanges,
      cleanStaffName
    );
    setSubmittedRequest(created);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-inverse-surface/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        className="w-full sm:max-w-lg bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-4 pb-3 border-b border-surface-container shrink-0">
          <div className="w-10 h-1.5 bg-outline-variant/50 rounded-full mx-auto mb-3 sm:hidden" />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-[16px] font-semibold text-on-surface truncate">
                แก้ไขสินค้า: {product.name}
              </h3>
              <p className="text-[12px] text-on-surface-variant">
                {product.sku} · สต็อกปัจจุบัน{" "}
                <span className="font-semibold text-on-surface tabular-nums">
                  {product.stock} ชิ้น
                </span>
                {product.addedBy ? ` · เพิ่มโดย ${product.addedBy}` : ""}
              </p>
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

        {/* Section 1: Editable Product Details (Available for BOTH Staff and Owner) */}
        <form onSubmit={handleSaveDetailsOrOwner} className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3">
          {/* Required Staff Name */}
          <div
            className={`rounded-xl p-3 border flex flex-col gap-2 ${
              staffNameError
                ? "bg-error-container/25 border-error/60"
                : "bg-primary-fixed/25 border-primary/30"
            }`}
          >
            <label
              htmlFor="edit-product-staff-name"
              className="text-[12px] font-semibold text-on-surface flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[16px] text-primary">
                badge
              </span>
              <span>
                ชื่อพนักงานผู้ทำรายการ <span className="text-error">*</span>
              </span>
            </label>
            {staffNames.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {staffNames.map((sName) => {
                  const active =
                    staffName.trim().toLowerCase() === sName.toLowerCase();
                  return (
                    <button
                      key={sName}
                      type="button"
                      onClick={() => {
                        setStaffName(sName);
                        if (staffNameError) setStaffNameError("");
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
              id="edit-product-staff-name"
              ref={staffNameInputRef}
              type="text"
              maxLength={80}
              value={staffName}
              onChange={(e) => {
                setStaffName(e.target.value);
                if (staffNameError) setStaffNameError("");
              }}
              placeholder="กรอกชื่อพนักงานทุกครั้ง เช่น น้องแพร, พี่แอน"
              className={`w-full h-10 px-3 rounded-lg bg-surface-container-lowest border text-[13.5px] text-on-surface placeholder:text-on-surface-variant/65 focus:outline-none ${
                staffNameError
                  ? "border-error focus:border-error"
                  : "border-outline-variant/50 focus:border-primary"
              }`}
            />
            {staffNameError && (
              <p className="text-[11.5px] font-medium text-error flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px]">
                  error
                </span>
                <span>{staffNameError}</span>
              </p>
            )}
          </div>

          <div className="bg-surface-container-low/70 border border-outline-variant/30 rounded-xl p-3.5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[17px] text-primary">
                  edit_note
                </span>
                <span>รายละเอียดสินค้า</span>
              </span>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container">
                {role === "owner" ? "แก้ไขได้ทั้งหมด" : "พนักงานแก้ไขข้อมูลได้"}
              </span>
            </div>

            {/* Product Photo Upload Row */}
            <div className="flex items-center gap-3 p-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/35">
              {imageUrl ? (
                <button
                  type="button"
                  onClick={() => openFullscreenImage(imageUrl)}
                  aria-label="ดูรูปสินค้าเต็มหน้าจอ"
                  title="แตะเพื่อดูรูปเต็มหน้าจอ"
                  className="group relative w-16 h-16 rounded-lg bg-surface-container overflow-hidden flex items-center justify-center shrink-0 border border-outline-variant/35 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <ResilientImage
                    src={imageUrl}
                    alt={name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                  {isUploadingPhoto ? (
                    <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                      <span className="material-symbols-outlined text-[22px] text-white animate-spin">
                        progress_activity
                      </span>
                    </div>
                  ) : (
                    <span className="absolute bottom-1 right-1 w-5 h-5 rounded-md bg-black/60 text-white flex items-center justify-center pointer-events-none">
                      <span className="material-symbols-outlined text-[13px]">
                        open_in_full
                      </span>
                    </span>
                  )}
                </button>
              ) : (
                <div className="relative w-16 h-16 rounded-lg bg-surface-container overflow-hidden flex items-center justify-center shrink-0 border border-outline-variant/30">
                  <span className="material-symbols-outlined text-[24px] text-on-surface-variant">
                    image
                  </span>
                  {isUploadingPhoto && (
                    <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                      <span className="material-symbols-outlined text-[22px] text-white animate-spin">
                        progress_activity
                      </span>
                    </div>
                  )}
                </div>
              )}
              <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                <span className="text-[11.5px] font-semibold text-on-surface flex items-center gap-1.5">
                  {isUploadingPhoto && (
                    <span className="material-symbols-outlined text-[14px] text-primary animate-spin shrink-0">
                      progress_activity
                    </span>
                  )}
                  <span className="truncate">
                    {isUploadingPhoto
                      ? uploadStageLabel
                      : imageUrl
                        ? "รูปภาพสินค้า (แตะที่รูปเพื่อขยายเต็มจอ)"
                        : "รูปภาพสินค้า"}
                  </span>
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={isUploadingPhoto}
                    onClick={() => editCameraInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      photo_camera
                    </span>
                    <span>ถ่ายรูป</span>
                  </button>
                  <button
                    type="button"
                    disabled={isUploadingPhoto}
                    onClick={() => editGalleryInputRef.current?.click()}
                    className="h-8 px-2.5 rounded-lg bg-primary-fixed text-on-primary-fixed hover:bg-primary-fixed-dim text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      photo_library
                    </span>
                    <span>เปลี่ยนรูป</span>
                  </button>
                </div>
                <input
                  ref={editCameraInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  capture="environment"
                  className="hidden"
                  onChange={handleEditPhotoUpload}
                />
                <input
                  ref={editGalleryInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  className="hidden"
                  onChange={handleEditPhotoUpload}
                />
              </div>
            </div>

            {photoSavedNotice && (
              <div className="rounded-xl px-3 py-2 text-[11.5px] font-semibold leading-snug flex items-center gap-2 border bg-emerald-50 border-emerald-300 text-emerald-900">
                <span className="material-symbols-outlined text-[16px] text-emerald-700 shrink-0">
                  cloud_done
                </span>
                <span className="flex-1">{photoSavedNotice}</span>
              </div>
            )}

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

            <div>
              <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                ชื่อสินค้า
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[13px] font-medium text-on-surface focus:outline-none focus:border-primary"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                  รหัสสินค้า (SKU)
                </label>
                <input
                  type="text"
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[12px] font-medium text-on-surface-variant">
                    หมวดหมู่กระเป๋า
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowMoveCategoryBox((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary-fixed/65 hover:bg-primary-fixed text-primary text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[13px]">
                      drive_file_move
                    </span>
                    <span>{showMoveCategoryBox ? "ปิดย้ายหมวด" : "ย้ายหมวด"}</span>
                  </button>
                </div>
                <select
                  value={category}
                  onChange={(e) => handlePrimaryCategoryChange(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                >
                  {categoryOptions.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Optional Secondary Categories (for products belonging to >1 category) */}
            {categoryOptions.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {extraCategories.length > 0 && (
                      <span className="text-[11px] font-medium text-on-surface-variant">
                        หมวดหมู่รอง:
                      </span>
                    )}
                    {extraCategories.map((extraCat) => (
                      <span
                        key={extraCat}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary-container/80 text-on-secondary-container text-[11px] font-semibold"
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
                    onClick={() => setShowExtraCategoryPicker((prev) => !prev)}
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
                  <div className="rounded-xl bg-surface-container-lowest border border-outline-variant/45 p-2.5 flex flex-col gap-1.5">
                    <span className="text-[11px] text-on-surface-variant">
                      เลือกหมวดหมู่เพิ่มเติม (สูงสุด {MAX_EXTRA_CATEGORIES} หมวด · ไม่บังคับ) เพื่อแสดงสินค้านี้ในหมวดอื่นด้วย
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {categoryOptions
                        .filter(
                          (cat) =>
                            cat.trim().toLowerCase() !==
                            (category || product.category).trim().toLowerCase()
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
                                  : "bg-surface-container-low border-outline-variant/45 text-on-surface hover:border-secondary/60"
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

            {showMoveCategoryBox && (
              <div className="rounded-xl bg-surface-container-lowest border border-primary/35 p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-on-surface flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[15px] text-primary">
                      drive_file_move
                    </span>
                    <span>ย้ายหมวดหมู่สินค้านี้</span>
                  </span>
                  <span className="text-[11px] text-on-surface-variant truncate max-w-[160px]">
                    ปัจจุบัน: {category || product.category}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {categoryOptions.map((cat) => {
                    const isCurrent = (category || product.category).trim() === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          handlePrimaryCategoryChange(cat);
                          if (onMoveProductCategory && cat !== product.category) {
                            onMoveProductCategory(product.id, cat);
                          }
                          setShowMoveCategoryBox(false);
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-[11.5px] font-medium transition-colors cursor-pointer ${
                          isCurrent
                            ? "bg-primary text-on-primary border-primary font-semibold"
                            : "bg-surface-container-low border-outline-variant/45 text-on-surface hover:bg-primary-fixed/40 hover:border-primary/40"
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1 border-t border-surface-container">
                  <input
                    type="text"
                    maxLength={80}
                    value={newMoveCategoryName}
                    onChange={(e) => setNewMoveCategoryName(e.target.value)}
                    placeholder="หรือพิมพ์ชื่อหมวดหมู่ใหม่..."
                    className="flex-1 h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    disabled={!newMoveCategoryName.trim()}
                    onClick={() => {
                      const clean = newMoveCategoryName.trim().slice(0, 80);
                      if (!clean) return;
                      handlePrimaryCategoryChange(clean);
                      onMoveProductCategory?.(product.id, clean);
                      setNewMoveCategoryName("");
                      setShowMoveCategoryBox(false);
                    }}
                    className="h-9 px-3 rounded-lg bg-primary text-on-primary text-[12px] font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
                  >
                    สร้างและย้าย
                  </button>
                </div>
              </div>
            )}

            <div
              className={`grid gap-2.5 ${
                role === "owner" ? "grid-cols-3" : "grid-cols-2"
              }`}
            >
              <div>
                <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                  ราคาขาย (฿)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={sellPrice}
                  onChange={(e) => setSellPrice(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[14px] font-semibold text-primary tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                  เกณฑ์เตือนต่ำ
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={lowThreshold}
                  onChange={(e) => setLowThreshold(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[14px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
              </div>
              {role === "owner" && (
                <div>
                  <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                    ต้นทุน (฿)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={landedCost}
                    onChange={(e) => setLandedCost(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[14px] text-on-surface tabular-nums focus:outline-none focus:border-primary"
                  />
                </div>
              )}
            </div>

            {/* Structured Product Details (Editable Anytime Later) */}
            <div className="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/40 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-on-surface flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[15px] text-primary">
                    tune
                  </span>
                  <span>รายละเอียดสินค้าเพิ่มเติม (เพิ่ม/แก้ไขทีหลังได้)</span>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Size */}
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
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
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
                            : "bg-surface-container-low text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Material */}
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
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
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
                            : "bg-surface-container-low text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Usage Style */}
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
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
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
                            : "bg-surface-container-low text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Target Gender */}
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
                    className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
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
                            : "bg-surface-container-low text-on-surface-variant border-outline-variant/40 hover:border-primary/50"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Optional Extra Details (Searchable) + 1-click Auto-Fill from Product Photo */}
            <div className="p-2.5 rounded-xl bg-surface-container-lowest border border-outline-variant/40 flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-[12px] font-semibold text-on-surface flex items-center gap-1">
                  <span className="material-symbols-outlined text-[15px] text-primary">
                    sticky_note_2
                  </span>
                  <span>รายละเอียดเพิ่มเติม (ไม่บังคับ · ค้นหาได้ทั้งหมด)</span>
                </label>
                {(imageUrl || editableColors.some((c) => Boolean(c.imageUrl))) && (
                  <button
                    type="button"
                    disabled={generatingTags}
                    onClick={async () => {
                      const targetImg =
                        imageUrl ||
                        editableColors.find((c) => c.imageUrl)?.imageUrl ||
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
                placeholder="เช่น หนังลิ้นจี่, เป้ได้สะพายได้, ซิปทอง, มีสายยาวปรับได้, ลาคอส, กันน้ำ"
                className="w-full p-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[12.5px] text-on-surface focus:outline-none focus:border-primary resize-y"
              />
              {tagError && (
                <p className="text-[11px] font-semibold text-error">{tagError}</p>
              )}
            </div>

            {/* Always-available Color Variants Section (can add colors later anytime) */}
            <div className="flex flex-col gap-2.5 pt-2.5 border-t border-outline-variant/30">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-on-surface flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-primary">
                    palette
                  </span>
                  <span>
                    สีสินค้า & รูปภาพแยกตามสี{" "}
                    {editableColors.length > 0
                      ? `(${editableColors.length} สี)`
                      : "(เพิ่มทีหลังได้)"}
                  </span>
                </span>
              </div>

              {editableColors.length === 0 && (
                <p className="text-[11.5px] text-on-surface-variant">
                  ยังไม่ได้ระบุสี — กดเลือกสีด่วนด้านล่างหรือพิมพ์ชื่อสีใหม่เพื่อเพิ่มได้เลย
                </p>
              )}

              {/* Quick Preset Color Chips */}
              <div className="flex flex-wrap gap-1.5">
                {PRESET_COLORS.map((preset) => {
                  const active = editableColors.some(
                    (c) => c.name.toLowerCase() === preset.name.toLowerCase()
                  );
                  return (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => handleToggleEditPresetColor(preset)}
                      className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                        active
                          ? "bg-primary text-on-primary border-primary"
                          : "bg-surface-container-lowest text-on-surface border-outline-variant/45 hover:bg-surface-container"
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                        style={{ backgroundColor: preset.hex }}
                      />
                      <span>{preset.name}</span>
                    </button>
                  );
                })}
              </div>

              {/* Add Custom Color Row */}
              <div className="flex items-center gap-1.5">
                <label
                  title="เลือกเฉดสี"
                  className="relative w-9 h-9 rounded-lg border border-outline-variant/50 shrink-0 cursor-pointer overflow-hidden"
                  style={{ backgroundColor: newEditColorHex }}
                >
                  <input
                    type="color"
                    aria-label="เลือกเฉดสีใหม่"
                    value={newEditColorHex}
                    onChange={(e) => setNewEditColorHex(e.target.value)}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={newEditColorName}
                  onChange={(e) => setNewEditColorName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCustomEditColor();
                    }
                  }}
                  placeholder="พิมพ์ชื่อสีใหม่ เช่น ครีม, น้ำตาล, ฟ้าพาสเทล"
                  className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/50 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={handleAddCustomEditColor}
                  className="h-9 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-semibold shrink-0 cursor-pointer whitespace-nowrap"
                >
                  + เพิ่มสี
                </button>
              </div>

              {editableColors.length > 0 && (
                <div className="flex flex-col gap-2">
                  {editableColors.map((col, idx) => {
                    const isEditingThisColor = editingColorIdx === idx;
                    const isUploadingThisColor = uploadingColorIdx === idx;
                    return (
                      <div
                        key={`${col.name}-${idx}`}
                        className="flex flex-col gap-2 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/35"
                      >
                        <div className="flex items-center justify-between gap-2">
                          {/* Color Thumbnail or Swatch */}
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            {col.imageUrl ? (
                              <button
                                type="button"
                                onClick={() => openFullscreenImage(col.imageUrl!)}
                                aria-label={`ดูรูปสี${col.name}เต็มหน้าจอ`}
                                title="แตะเพื่อดูรูปเต็มหน้าจอ"
                                className="group relative w-11 h-11 rounded-lg bg-surface-container border border-outline-variant/35 overflow-hidden flex items-center justify-center shrink-0 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              >
                                <ResilientImage
                                  src={col.imageUrl}
                                  alt={`สี${col.name}`}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                />
                                {isUploadingThisColor ? (
                                  <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                                    <span className="material-symbols-outlined text-[16px] text-white animate-spin">
                                      progress_activity
                                    </span>
                                  </div>
                                ) : (
                                  <span className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded bg-black/60 text-white flex items-center justify-center pointer-events-none">
                                    <span className="material-symbols-outlined text-[11px]">
                                      open_in_full
                                    </span>
                                  </span>
                                )}
                              </button>
                            ) : (
                              <div className="relative w-11 h-11 rounded-lg bg-surface-container border border-outline-variant/30 overflow-hidden flex items-center justify-center shrink-0">
                                <span
                                  className="w-5 h-5 rounded-full border border-black/15"
                                  style={{ backgroundColor: col.hex || "#94A3B8" }}
                                />
                                {isUploadingThisColor && (
                                  <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                                    <span className="material-symbols-outlined text-[16px] text-white animate-spin">
                                      progress_activity
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="min-w-0 flex-1">
                              {isEditingThisColor ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    maxLength={40}
                                    value={editingColorNameDraft}
                                    placeholder="พิมพ์ชื่อสีใหม่"
                                    aria-label={`แก้ไขชื่อสี ${idx + 1}`}
                                    onChange={(e) =>
                                      setEditingColorNameDraft(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        handleCommitEditColorName(idx);
                                      } else if (e.key === "Escape") {
                                        setEditingColorIdx(null);
                                        setEditingColorNameDraft("");
                                      }
                                    }}
                                    className="flex-1 min-w-0 h-8 px-2 rounded-md bg-surface-container-low border border-primary text-[12.5px] font-semibold text-on-surface focus:outline-none focus:bg-surface-container-lowest"
                                  />
                                  <button
                                    type="button"
                                    aria-label="ตกลงเปลี่ยนชื่อสี"
                                    onClick={() => handleCommitEditColorName(idx)}
                                    className="w-8 h-8 rounded-md bg-primary text-on-primary flex items-center justify-center shrink-0 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[16px]">
                                      check
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="ยกเลิกการแก้ชื่อสี"
                                    onClick={() => {
                                      setEditingColorIdx(null);
                                      setEditingColorNameDraft("");
                                    }}
                                    className="w-8 h-8 rounded-md bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[16px]">
                                      close
                                    </span>
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <label
                                    title="เปลี่ยนเฉดสี"
                                    className="relative w-4 h-4 rounded-full border border-black/20 shrink-0 cursor-pointer overflow-hidden"
                                    style={{ backgroundColor: col.hex || "#94A3B8" }}
                                  >
                                    <input
                                      type="color"
                                      aria-label={`เฉดสี ${idx + 1}`}
                                      value={col.hex || "#94A3B8"}
                                      onChange={(e) =>
                                        setEditableColors((prev) =>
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
                                  <span className="text-[13px] font-semibold text-on-surface truncate">
                                    {col.name}
                                  </span>
                                  {role === "owner" ? (
                                    <div className="flex items-center gap-1 ml-auto shrink-0">
                                      <input
                                        type="number"
                                        min="0"
                                        aria-label={`จำนวนสี${col.name}`}
                                        placeholder="จำนวน"
                                        value={col.stock}
                                        onChange={(e) => {
                                          const val = e.target.value.trim();
                                          handleUpdateColorStockRow(
                                            idx,
                                            val === ""
                                              ? 0
                                              : Math.max(
                                                  0,
                                                  parseInt(val, 10) || 0
                                                )
                                          );
                                        }}
                                        className="w-16 h-7 px-1.5 text-right rounded-md bg-surface-container-low border border-outline-variant/45 text-[12px] font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                                      />
                                      <span className="text-[10.5px] text-on-surface-variant">
                                        ใบ
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-[11px] font-semibold text-on-surface-variant tabular-nums shrink-0 px-1.5 py-0.5 rounded-md bg-surface-container-low ml-auto">
                                      {col.stock} ใบ
                                    </span>
                                  )}
                                </div>
                              )}
                              <p className="text-[10px] text-on-surface-variant mt-0.5 flex items-center gap-1">
                                {isUploadingThisColor ? (
                                  <>
                                    <span className="material-symbols-outlined text-[12px] text-primary animate-spin shrink-0">
                                      progress_activity
                                    </span>
                                    <span className="text-primary font-medium truncate">
                                      {uploadStageLabel}
                                    </span>
                                  </>
                                ) : col.imageUrl ? (
                                  "แนบรูปสีแล้ว"
                                ) : (
                                  "ยังไม่มีรูปสี"
                                )}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Action Buttons Row: แก้ชื่อสี + ถ่ายรูปสี + เพิ่มรูปสี + ลบสี */}
                        <div className="flex items-center gap-1.5 flex-wrap pt-1.5 border-t border-outline-variant/20">
                          {!isEditingThisColor && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingColorIdx(idx);
                                setEditingColorNameDraft(col.name);
                              }}
                              className="h-7 px-2.5 rounded-md bg-surface-container hover:bg-primary-fixed/70 text-on-surface hover:text-primary text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                edit
                              </span>
                              <span>แก้ชื่อสี</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isUploadingThisColor}
                            onClick={() => {
                              activeEditColorIdxRef.current = idx;
                              editColorGalleryInputRef.current?.click();
                            }}
                            className="h-7 px-2.5 rounded-md bg-primary-fixed text-on-primary-fixed hover:bg-primary-fixed-dim text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <span className="material-symbols-outlined text-[14px]">
                              add_photo_alternate
                            </span>
                            <span>{col.imageUrl ? "เปลี่ยนรูปสี" : "เพิ่มรูปสี"}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isUploadingThisColor}
                            onClick={() => {
                              activeEditColorIdxRef.current = idx;
                              editColorCameraInputRef.current?.click();
                            }}
                            className="h-7 px-2 rounded-md bg-surface-container-low border border-outline-variant/45 hover:bg-surface-container text-on-surface text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <span className="material-symbols-outlined text-[14px] text-primary">
                              photo_camera
                            </span>
                            <span>ถ่ายรูป</span>
                          </button>
                          {col.imageUrl && (
                            <button
                              type="button"
                              aria-label={`ลบรูปสี${col.name}`}
                              onClick={() =>
                                setEditableColors((prev) =>
                                  prev.map((c, i) =>
                                    i === idx ? { ...c, imageUrl: undefined } : c
                                  )
                                )
                              }
                              className="h-7 px-2 rounded-md bg-surface-container-low hover:bg-error-container text-on-surface-variant hover:text-error text-[11px] font-semibold inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                hide_image
                              </span>
                              <span>ลบรูป</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={role !== "owner" && col.stock > 0}
                            title={
                              role !== "owner" && col.stock > 0
                                ? "สีนี้ยังมีสต็อก ต้องส่งคำขอปรับเป็น 0 ให้เจ้าของร้านอนุมัติก่อนลบ"
                                : `ลบสี${col.name}`
                            }
                            aria-label={`ลบสี${col.name}`}
                            onClick={() => {
                              if (role !== "owner" && col.stock > 0) return;
                              setEditableColors((prev) =>
                                prev.filter((_, i) => i !== idx)
                              );
                            }}
                            className="h-7 px-2 rounded-md bg-surface-container-low hover:bg-error-container text-on-surface-variant hover:text-error text-[11px] font-semibold inline-flex items-center gap-0.5 ml-auto transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-surface-container-low disabled:hover:text-on-surface-variant"
                          >
                            <span className="material-symbols-outlined text-[14px]">
                              delete
                            </span>
                            <span>ลบสี</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <input
                ref={editColorCameraInputRef}
                type="file"
                accept="image/*,.heic,.heif"
                capture="environment"
                className="hidden"
                onChange={handleEditColorPhotoUpload}
              />
              <input
                ref={editColorGalleryInputRef}
                type="file"
                accept="image/*,.heic,.heif"
                className="hidden"
                onChange={handleEditColorPhotoUpload}
              />
            </div>

            {role === "staff" && (
              <button
                type="submit"
                disabled={isUploadingPhoto || uploadingColorIdx !== null}
                className="w-full h-10 rounded-xl bg-primary text-on-primary font-semibold text-[13px] flex items-center justify-center gap-1.5 shadow-sm hover:bg-primary-dim active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    isUploadingPhoto || uploadingColorIdx !== null
                      ? "animate-spin"
                      : ""
                  }`}
                >
                  {isUploadingPhoto || uploadingColorIdx !== null
                    ? "progress_activity"
                    : "save"}
                </span>
                <span>
                  {isUploadingPhoto || uploadingColorIdx !== null
                    ? uploadStageLabel
                    : "บันทึกข้อมูลสินค้า (ไม่เปลี่ยนสต็อก)"}
                </span>
              </button>
            )}
          </div>

          {/* Section 2: Stock Quantity Management (Direct for Owner, Approval Request for Staff) */}
          <div
            className={`rounded-xl p-3.5 border flex flex-col gap-3 ${
              role === "owner"
                ? "bg-surface-container-low/70 border-outline-variant/30"
                : "bg-tertiary-fixed/30 border-primary/30"
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[13px] font-semibold text-on-surface flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[17px] text-primary">
                  {role === "owner" ? "inventory_2" : "lock"}
                </span>
                <span>
                  {role === "owner"
                    ? "จำนวนสต็อกสินค้า (ชิ้น)"
                    : "ขออนุญาตแก้ไขจำนวนสต็อก"}
                </span>
              </span>
            </div>

            {role === "staff" && (
              <p className="text-[12px] text-on-surface-variant leading-relaxed">
                พนักงานไม่สามารถเปลี่ยนยอดสต็อกได้โดยตรง{" "}
                {hasColors
                  ? "ให้ปรับจำนวนของแต่ละสีด้านล่าง ระบบจะรวมเป็นยอดสต็อกทั้งหมดอัตโนมัติ แล้วกดส่งคำขอให้เจ้าของร้านอนุมัติ"
                  : "ต้องกดส่งคำขออนุญาตในระบบเพื่อให้เจ้าของร้านอนุมัติก่อน สต็อกจึงจะอัปเดต"}
              </p>
            )}

            {role === "staff" && pendingRequest && !submittedRequest && (
              <div className="rounded-lg bg-primary-fixed/50 border border-primary/25 px-3 py-2 text-[12px] text-on-primary-fixed flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    มีคำขอรออนุมัติ: {pendingRequest.currentStock} →{" "}
                    {pendingRequest.requestedStock} ใบ
                  </span>
                  <span className="text-[11px] opacity-80">
                    #{pendingRequest.id}
                  </span>
                </div>
                {pendingRequest.requestedColors &&
                  pendingRequest.requestedColors.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {pendingRequest.requestedColors
                        .filter((c) => c.requestedStock !== c.currentStock)
                        .map((c) => (
                          <span
                            key={c.name}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 text-[10.5px] font-semibold tabular-nums"
                          >
                            <span
                              className="w-2 h-2 rounded-full border border-black/20"
                              style={{ backgroundColor: c.hex }}
                            />
                            <span>
                              {c.name}: {c.currentStock}→{c.requestedStock}
                            </span>
                          </span>
                        ))}
                    </div>
                  )}
              </div>
            )}

            {hasColors ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-on-surface-variant">
                    {role === "owner"
                      ? "แก้ไขจำนวนแยกตามสี (ยอดสต็อกรวมคำนวณอัตโนมัติ)"
                      : "ระบุจำนวนสต็อกแต่ละสีที่ขอปรับ"}
                  </span>
                  <span className="text-[11px] font-semibold text-primary tabular-nums">
                    {editableColors.length} สี
                  </span>
                </div>

                {/* Per-Color Stock Editor Rows */}
                <div className="flex flex-col gap-1.5">
                  {editableColors.map((col, idx) => {
                    const activeVal =
                      role === "owner" ? col.stock : col.requestedStock;
                    const baseVal =
                      role === "owner"
                        ? (product.colors?.[idx]?.stock ?? col.stock)
                        : col.stock;
                    const colorDelta = activeVal - baseVal;

                    return (
                      <div
                        key={`stock-${col.name}-${idx}`}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span
                            className="w-4 h-4 rounded-full border border-black/20 shrink-0"
                            style={{ backgroundColor: col.hex || "#94A3B8" }}
                          />
                          <div className="min-w-0">
                            <p className="text-[12.5px] font-semibold text-on-surface truncate">
                              {col.name}
                            </p>
                            <div className="flex items-center gap-1.5 text-[10.5px] text-on-surface-variant tabular-nums">
                              <span>เดิม {baseVal} ใบ</span>
                              {colorDelta !== 0 && (
                                <span
                                  className={`font-bold ${
                                    colorDelta > 0
                                      ? "text-secondary"
                                      : "text-error"
                                  }`}
                                >
                                  ({colorDelta > 0 ? `+${colorDelta}` : colorDelta})
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            aria-label={`ลดจำนวนสี${col.name}`}
                            onClick={() =>
                              handleUpdateColorStockRow(idx, activeVal - 1)
                            }
                            className="w-8 h-8 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface font-bold text-[15px] flex items-center justify-center cursor-pointer active:scale-95"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min="0"
                            aria-label={`จำนวนที่ขอปรับสำหรับสี${col.name}`}
                            value={activeVal}
                            onChange={(e) => {
                              const rawVal = e.target.value.trim();
                              handleUpdateColorStockRow(
                                idx,
                                rawVal === ""
                                  ? 0
                                  : Math.max(0, parseInt(rawVal, 10) || 0)
                              );
                            }}
                            className="w-16 h-8 px-2 text-center rounded-lg bg-surface-container-low border border-outline-variant/45 text-[13.5px] font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary focus:bg-surface-container-lowest"
                          />
                          <button
                            type="button"
                            aria-label={`เพิ่มจำนวนสี${col.name}`}
                            onClick={() =>
                              handleUpdateColorStockRow(idx, activeVal + 1)
                            }
                            className="w-8 h-8 rounded-lg bg-primary text-on-primary hover:bg-primary-dim font-bold text-[15px] flex items-center justify-center cursor-pointer active:scale-95"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Auto-Calculated Total Stock Bar (strictly equals sum of bag colors) */}
                <div className="rounded-lg bg-surface-container-lowest border border-primary/35 px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11.5px] font-semibold text-on-surface">
                      {role === "owner"
                        ? "จำนวนสต็อกรวมทุกสี (คำนวณอัตโนมัติ)"
                        : "จำนวนสต็อกรวมที่ขอเปลี่ยน (รวมจากทุกสี)"}
                    </p>
                    <p className="text-[10.5px] text-on-surface-variant">
                      ยอดรวมคำนวณจากจำนวนของสีกระเป๋าทุกสีรวมกัน
                    </p>
                  </div>
                  <div className="flex flex-col items-end shrink-0">
                    <span className="text-[17px] font-extrabold text-primary tabular-nums leading-tight">
                      {effectiveStock.toLocaleString()} ใบ
                    </span>
                    {hasStockChange && (
                      <span
                        className={`text-[10.5px] font-bold tabular-nums px-1.5 py-0.5 rounded-md mt-0.5 ${
                          stockDelta > 0
                            ? "bg-secondary-container text-on-secondary-container"
                            : stockDelta < 0
                              ? "bg-error-container text-on-error-container"
                              : "bg-primary-fixed text-on-primary-fixed"
                        }`}
                      >
                        {stockDelta === 0
                          ? "ปรับยอดแยกสี"
                          : `${product.stock} → ${effectiveStock} (${
                              stockDelta > 0 ? `+${stockDelta}` : stockDelta
                            })`}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[12px] font-medium text-on-surface-variant">
                    {role === "owner"
                      ? "จำนวนสต็อกใหม่ (ใบ)"
                      : "จำนวนสต็อกที่ขอเปลี่ยนเป็น (ใบ)"}
                  </label>
                  {hasStockChange && (
                    <span
                      className={`text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-full ${
                        stockDelta > 0
                          ? "bg-secondary-container text-on-secondary-container"
                          : "bg-error-container text-on-error-container"
                      }`}
                    >
                      {product.stock} → {effectiveStock} (
                      {stockDelta > 0 ? `+${stockDelta}` : stockDelta})
                    </span>
                  )}
                </div>
                <input
                  type="number"
                  min="0"
                  value={stock}
                  onChange={(e) => {
                    setStock(e.target.value);
                    if (submittedRequest) setSubmittedRequest(null);
                  }}
                  className="w-full h-11 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[16px] font-semibold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                />
                <div className="flex items-center flex-wrap gap-1.5 mt-2">
                  {[-5, -1, 1, 5, 10].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => {
                        const current = Math.max(0, parseInt(stock, 10) || 0);
                        setStock(String(Math.max(0, current + delta)));
                        if (submittedRequest) setSubmittedRequest(null);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-surface-container-lowest hover:bg-surface-container border border-outline-variant/40 text-[12px] font-semibold text-on-surface tabular-nums cursor-pointer active:scale-95 transition-transform"
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </button>
                  ))}
                  {product.stock < product.lowThreshold && (
                    <button
                      type="button"
                      onClick={() => {
                        setStock(String(product.lowThreshold));
                        if (submittedRequest) setSubmittedRequest(null);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-secondary-container text-on-secondary-container hover:bg-secondary hover:text-on-secondary text-[11px] font-semibold tabular-nums cursor-pointer active:scale-95 transition-colors ml-auto"
                    >
                      เติมครบเกณฑ์ ({product.lowThreshold})
                    </button>
                  )}
                </div>
              </div>
            )}

            {role === "staff" && (
              <>
                <div>
                  <label className="block text-[12px] font-medium text-on-surface-variant mb-1">
                    เหตุผลในการขอปรับยอดสต็อก
                  </label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="เช่น ตรวจนับสต็อกจริงหน้าร้าน / รับของเพิ่ม / สินค้าชำรุด"
                    className="w-full h-10 px-3 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>

                {!submittedRequest ? (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      disabled={!hasStockChange}
                      onClick={handleSendStockPermissionRequest}
                      className={`w-full h-11 rounded-xl font-semibold text-[13px] flex items-center justify-center gap-1.5 shadow-sm transition-all ${
                        hasStockChange
                          ? "bg-primary hover:bg-primary-dim text-on-primary cursor-pointer active:scale-[0.99]"
                          : "bg-surface-container text-on-surface-variant/60 cursor-not-allowed"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[19px]">
                        send
                      </span>
                      <span>ส่งคำขออนุญาตเจ้าของร้าน</span>
                    </button>
                    {!hasStockChange && (
                      <p className="text-[11px] text-on-surface-variant text-center">
                        {hasColors
                          ? "ปรับตัวเลขจำนวนของสีด้านบนเพื่อให้ต่างจากยอดเดิม แล้วกดส่งคำขออนุญาต"
                          : `ปรับตัวเลขสต็อกด้านบนให้ต่างจากยอดปัจจุบัน (${product.stock} ใบ) เพื่อกดส่งคำขออนุญาต`}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl bg-surface-container-lowest border border-secondary/45 p-3 flex flex-col gap-2.5 shadow-sm">
                    <div className="flex items-center gap-2 text-secondary">
                      <span className="material-symbols-outlined material-symbols-filled text-[20px]">
                        check_circle
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold">
                          ส่งคำขออนุญาต #{submittedRequest.id} เข้าสู่ระบบแล้ว
                        </p>
                        <p className="text-[11px] text-on-surface-variant">
                          รอเจ้าของร้านตรวจสอบและกดอนุมัติในหน้าสิทธิ์เจ้าของร้าน
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onSwitchToOwnerAuth();
                        }}
                        className="text-[11.5px] font-semibold text-primary hover:underline cursor-pointer"
                      >
                        เข้าหน้าเจ้าของร้านเพื่ออนุมัติ →
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {role === "owner" ? (
            <div className="flex flex-col gap-2 pt-1">
              {staffNameError && (
                <div
                  role="alert"
                  className="rounded-xl bg-error-container/45 border border-error/50 px-3 py-2 text-[12px] font-semibold text-error flex items-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px] shrink-0">
                    error
                  </span>
                  <span className="flex-1">{staffNameError}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 h-11 rounded-xl bg-surface-container text-on-surface font-semibold text-[14px] cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isUploadingPhoto || uploadingColorIdx !== null}
                  className="flex-[1.5] h-11 rounded-xl bg-primary text-on-primary font-semibold text-[14px] shadow-md cursor-pointer hover:bg-primary-dim disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                >
                  {(isUploadingPhoto || uploadingColorIdx !== null) && (
                    <span className="material-symbols-outlined text-[18px] animate-spin">
                      progress_activity
                    </span>
                  )}
                  <span>
                    {isUploadingPhoto || uploadingColorIdx !== null
                      ? uploadStageLabel
                      : "บันทึกการแก้ไขทั้งหมด"}
                  </span>
                </button>
              </div>
              {confirmDelete ? (
                <div className="rounded-xl bg-error-container/50 border border-error/30 px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-error">
                    ยืนยันลบสินค้า "{product.name}"?
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteProduct(product.id);
                        onClose();
                      }}
                      className="h-8 px-3 rounded-lg bg-error text-on-error text-[12px] font-semibold cursor-pointer"
                    >
                      ยืนยันลบ
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="h-8 px-2.5 rounded-lg bg-surface-container-lowest text-on-surface-variant text-[12px] font-medium cursor-pointer"
                    >
                      ยกเลิก
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="w-full h-10 rounded-xl bg-error-container/55 hover:bg-error text-error hover:text-on-error font-semibold text-[13px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    delete
                  </span>
                  <span>ลบสินค้านี้ออกจากคลัง</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-start gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchToOwnerAuth();
                }}
                className="text-[12px] font-semibold text-primary hover:underline cursor-pointer"
              >
                ปลดล็อกโหมดเจ้าของร้าน
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Fullscreen 1600px Pinch-to-Zoom Product Image Lightbox */}
      {fullscreenImageIndex !== null && lightboxImages[fullscreenImageIndex] && (
        <ImageLightboxModal
          images={lightboxImages}
          initialIndex={fullscreenImageIndex}
          onClose={() => setFullscreenImageIndex(null)}
        />
      )}
    </div>
  );
}

