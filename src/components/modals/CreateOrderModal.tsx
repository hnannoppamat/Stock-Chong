import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Customer,
  OrderFulfillmentType,
  OrderItem,
  ProductColorVariant,
  ProductItem,
} from "../../types";
import {
  analyzeChatOrderImage,
  ChatImageAnalysisResult,
  ChatImageProductMatch,
  uploadOrderReferencePhoto,
} from "../../utils/chatImageOrderAnalyzer";
import {
  resolveOrderItemImage,
  resolveProductDisplayImage,
  resolveProductHighResImage,
} from "../../utils/orderItemImage";
import { ImageLightboxModal } from "../ImageLightboxModal";
import { PaginationBar } from "../PaginationBar";
import { ResilientImage } from "../ResilientImage";
import { CREATE_ORDER_PRODUCTS_PER_PAGE, PRESET_COLORS } from "./modalConstants";

interface AutoAddedEntryItem {
  productId: string;
  sku: string;
  name: string;
  colorName: string;
  quantity: number;
}

interface ChatUploadedImageEntry {
  id: string;
  file: File;
  previewUrl: string;
  status: "analyzing" | "done" | "error";
  progressText: string;
  analysis?: ChatImageAnalysisResult;
  uploadedUrl?: string;
  uploadingRef: boolean;
  errorText?: string;
  autoAddedItems?: AutoAddedEntryItem[];
}

interface TempPhotoProductEntry {
  id: string;
  file: File;
  previewUrl: string;
  uploadedUrl?: string;
  uploading: boolean;
  uploadFailed?: boolean;
  name: string;
  sku: string;
  colorName: string;
  colorHex: string;
  unitPriceThb: number;
  quantity: number;
}

interface CreateOrderModalProps {
  products: ProductItem[];
  customers: Customer[];
  staffNames?: string[];
  initialCustomer?: Customer | null;
  initialProduct?: ProductItem | null;
  initialChatFiles?: File[] | null;
  getAuthToken?: () => Promise<string | null>;
  onClose: () => void;
  onCreateOrder: (
    customerName: string,
    items: OrderItem[],
    orderType: OrderFulfillmentType,
    customerId?: string,
    createdBy?: string,
    referencePhotos?: string[]
  ) => void;
}

export function CreateOrderModal({
  products,
  customers,
  staffNames = [],
  initialCustomer,
  initialProduct,
  initialChatFiles,
  getAuthToken,
  onClose,
  onCreateOrder,
}: CreateOrderModalProps) {
  const createdByInputRef = useRef<HTMLInputElement>(null);
  const chatFileInputRef = useRef<HTMLInputElement>(null);
  const tempPhotoInputRef = useRef<HTMLInputElement>(null);
  const tempPhotoSectionRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const initialFilesConsumedRef = useRef(false);
  const [createdBy, setCreatedBy] = useState("");
  const [createdByError, setCreatedByError] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    initialCustomer?.id || null
  );
  const [customerName, setCustomerName] = useState(initialCustomer?.name || "");
  const [customerSearchOpen, setCustomerSearchOpen] = useState(false);
  const [orderType, setOrderType] = useState<OrderFulfillmentType>("walk_in");
  const [searchQuery, setSearchQuery] = useState(initialProduct?.sku || "");
  const [previewColorByProduct, setPreviewColorByProduct] = useState<
    Record<string, ProductColorVariant>
  >({});
  const [chatPanelOpen, setChatPanelOpen] = useState(true);
  const [chatImages, setChatImages] = useState<ChatUploadedImageEntry[]>([]);
  const [tempPhotoItems, setTempPhotoItems] = useState<TempPhotoProductEntry[]>(
    []
  );
  const [attachReferencePhotos, setAttachReferencePhotos] = useState(true);
  const [isDragOverChat, setIsDragOverChat] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const chatImagesRef = useRef<ChatUploadedImageEntry[]>([]);
  chatImagesRef.current = chatImages;
  const tempPhotoItemsRef = useRef<TempPhotoProductEntry[]>([]);
  tempPhotoItemsRef.current = tempPhotoItems;
  const tempItemCounterRef = useRef(0);
  const [draftItems, setDraftItems] = useState<OrderItem[]>(() => {
    if (!initialProduct || initialProduct.stock <= 0) return [];
    const colorOptions: ProductColorVariant[] =
      initialProduct.colors && initialProduct.colors.length > 0
        ? initialProduct.colors
        : PRESET_COLORS.slice(0, 5);
    const availableColor = colorOptions.find(
      (c) => typeof c.stock !== "number" || c.stock > 0
    );
    if (!availableColor) return [];
    return [
      {
        productId: initialProduct.id,
        name: initialProduct.name,
        sku: initialProduct.sku,
        quantity: 1,
        unitPriceThb: initialProduct.sellPriceThb,
        picked: false,
        imageUrl: availableColor.imageUrl || initialProduct.imageUrl,
        colorName: availableColor.name,
        colorHex: availableColor.hex,
      },
    ];
  });

  const deferredCustomerName = useDeferredValue(customerName);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [productPage, setProductPage] = useState(1);

  const selectedCustomer = useMemo(
    () =>
      selectedCustomerId
        ? customers.find((c) => c.id === selectedCustomerId) || null
        : null,
    [selectedCustomerId, customers]
  );

  const matchingCustomers = useMemo(() => {
    const customerQuery = deferredCustomerName.trim().toLowerCase();
    return customers.filter((c) => {
      if (!customerQuery || selectedCustomer?.id === c.id) return true;
      return (
        c.name.toLowerCase().includes(customerQuery) ||
        (c.phone && c.phone.toLowerCase().includes(customerQuery)) ||
        (c.lineId && c.lineId.toLowerCase().includes(customerQuery))
      );
    });
  }, [customers, deferredCustomerName, selectedCustomer]);

  const handleSelectCustomer = (cust: Customer) => {
    setSelectedCustomerId(cust.id);
    setCustomerName(cust.name);
    setCustomerSearchOpen(false);
  };

  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    title: string;
    subtitle?: string;
  } | null>(null);

  const filteredProducts = useMemo(() => {
    const tokens = deferredSearchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return products;
    return products.filter((p) => {
      const searchableText = [
        p.name,
        p.sku,
        p.category,
        ...(p.extraCategories ?? []),
        p.size,
        p.material,
        p.usageStyle,
        p.targetGender,
        p.searchTags,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return tokens.every(
        (token) =>
          searchableText.includes(token) ||
          Boolean(p.colors?.some((c) => c.name.toLowerCase().includes(token)))
      );
    });
  }, [products, deferredSearchQuery]);

  useEffect(() => {
    setProductPage(1);
  }, [deferredSearchQuery]);

  const totalProductPages = Math.max(
    1,
    Math.ceil(filteredProducts.length / CREATE_ORDER_PRODUCTS_PER_PAGE)
  );
  const safeProductPage = Math.min(productPage, totalProductPages);
  const pagedProducts = useMemo(() => {
    const start = (safeProductPage - 1) * CREATE_ORDER_PRODUCTS_PER_PAGE;
    return filteredProducts.slice(
      start,
      start + CREATE_ORDER_PRODUCTS_PER_PAGE
    );
  }, [filteredProducts, safeProductPage]);

  const getProductColorOptions = (prod: ProductItem): ProductColorVariant[] => {
    if (prod.colors && prod.colors.length > 0) return prod.colors;
    return PRESET_COLORS.slice(0, 5);
  };

  const getCartQtyForProduct = (productId: string) =>
    draftItems
      .filter((i) => i.productId === productId)
      .reduce((sum, i) => sum + i.quantity, 0);

  const getCartQtyForColor = (productId: string, colorName: string) =>
    draftItems.find(
      (i) => i.productId === productId && (i.colorName || "") === colorName
    )?.quantity ?? 0;

  const setColorQuantity = (
    prod: ProductItem,
    color: ProductColorVariant,
    rawNextQty: number
  ) => {
    const colorStockLimit =
      typeof color.stock === "number"
        ? Math.max(0, color.stock)
        : Math.max(0, prod.stock);
    if (prod.stock <= 0 || colorStockLimit <= 0) return;

    setPreviewColorByProduct((prev) => ({ ...prev, [prod.id]: color }));
    const desired = Math.max(0, Math.round(rawNextQty) || 0);

    setDraftItems((prev) => {
      const otherColorsQty = prev
        .filter(
          (i) =>
            i.productId === prod.id && (i.colorName || "") !== color.name
        )
        .reduce((sum, i) => sum + i.quantity, 0);

      const maxByProductStock = Math.max(0, prod.stock - otherColorsQty);
      const maxByColorStock =
        typeof color.stock === "number"
          ? Math.max(0, color.stock)
          : maxByProductStock;
      const clampedQty = Math.min(desired, maxByProductStock, maxByColorStock);

      const existingIdx = prev.findIndex(
        (i) => i.productId === prod.id && (i.colorName || "") === color.name
      );

      if (clampedQty <= 0) {
        return existingIdx >= 0
          ? prev.filter((_, idx) => idx !== existingIdx)
          : prev;
      }

      if (existingIdx >= 0) {
        return prev.map((item, idx) =>
          idx === existingIdx ? { ...item, quantity: clampedQty } : item
        );
      }

      return [
        ...prev,
        {
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          quantity: clampedQty,
          unitPriceThb: prod.sellPriceThb,
          picked: false,
          imageUrl:
            color.imageUrl ||
            resolveProductHighResImage(prod) ||
            resolveProductDisplayImage(prod).src,
          colorName: color.name,
          colorHex: color.hex,
        },
      ];
    });
  };

  const adjustCartColorByDelta = (
    prod: ProductItem,
    color: ProductColorVariant,
    deltaQty: number
  ) => {
    const colorStockLimit =
      typeof color.stock === "number"
        ? Math.max(0, color.stock)
        : Math.max(0, prod.stock);
    if (deltaQty > 0 && (prod.stock <= 0 || colorStockLimit <= 0)) return;

    setPreviewColorByProduct((prev) => ({ ...prev, [prod.id]: color }));
    setDraftItems((prev) => {
      const existingIdx = prev.findIndex(
        (i) => i.productId === prod.id && (i.colorName || "") === color.name
      );
      const currentQty = existingIdx >= 0 ? prev[existingIdx].quantity : 0;
      const desired = Math.max(0, currentQty + deltaQty);

      const otherColorsQty = prev
        .filter(
          (i) =>
            i.productId === prod.id && (i.colorName || "") !== color.name
        )
        .reduce((sum, i) => sum + i.quantity, 0);

      const maxByProductStock = Math.max(0, prod.stock - otherColorsQty);
      const maxByColorStock =
        typeof color.stock === "number"
          ? Math.max(0, color.stock)
          : maxByProductStock;
      const clampedQty = Math.min(desired, maxByProductStock, maxByColorStock);

      if (clampedQty <= 0) {
        return existingIdx >= 0
          ? prev.filter((_, idx) => idx !== existingIdx)
          : prev;
      }

      if (existingIdx >= 0) {
        return prev.map((item, idx) =>
          idx === existingIdx ? { ...item, quantity: clampedQty } : item
        );
      }

      return [
        ...prev,
        {
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          quantity: clampedQty,
          unitPriceThb: prod.sellPriceThb,
          picked: false,
          imageUrl:
            color.imageUrl ||
            resolveProductHighResImage(prod) ||
            resolveProductDisplayImage(prod).src,
          colorName: color.name,
          colorHex: color.hex,
        },
      ];
    });
  };

  // Revoke local object URLs cleanly on modal unmount
  useEffect(() => {
    return () => {
      chatImagesRef.current.forEach((entry) => {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // ignore
        }
      });
      tempPhotoItemsRef.current.forEach((entry) => {
        try {
          URL.revokeObjectURL(entry.previewUrl);
        } catch {
          // ignore
        }
      });
    };
  }, []);

  const syncTempEntryToDraft = (entry: TempPhotoProductEntry) => {
    setDraftItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.productId === entry.id);
      if (entry.quantity <= 0) {
        return existingIdx >= 0
          ? prev.filter((_, idx) => idx !== existingIdx)
          : prev;
      }
      const nextItem: OrderItem = {
        productId: entry.id,
        name: entry.name.trim() || `สินค้าชั่วคราว ${entry.sku}`,
        sku: entry.sku.trim() || "TEMP",
        quantity: Math.max(1, Math.min(999, Math.round(entry.quantity))),
        unitPriceThb: Math.max(0, Number(entry.unitPriceThb) || 0),
        picked: false,
        imageUrl: entry.uploadedUrl || entry.previewUrl,
        ...(entry.colorName.trim()
          ? {
              colorName: entry.colorName.trim().slice(0, 40),
              colorHex: entry.colorHex || "#94a3b8",
            }
          : {}),
      };
      if (existingIdx >= 0) {
        return prev.map((it, idx) => (idx === existingIdx ? nextItem : it));
      }
      return [...prev, nextItem];
    });
  };

  const handleAddTempPhotoFiles = async (
    rawFiles: FileList | File[],
    prefill?: {
      name?: string;
      sku?: string;
      colorName?: string;
      colorHex?: string;
      quantity?: number;
      uploadedUrl?: string;
    }
  ) => {
    const fileArr = Array.from(rawFiles).filter(
      (f) =>
        f &&
        (f.type.startsWith("image/") ||
          /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name))
    );
    if (fileArr.length === 0) return;

    const remainingSlots = Math.max(0, 20 - tempPhotoItemsRef.current.length);
    if (remainingSlots <= 0) return;
    const accepted = fileArr.slice(0, remainingSlots);

    const newEntries: TempPhotoProductEntry[] = accepted.map((file, idx) => {
      tempItemCounterRef.current += 1;
      const num = tempItemCounterRef.current;
      const skuCode =
        (idx === 0 && prefill?.sku?.trim()) ||
        `TEMP-${String(num).padStart(2, "0")}`;
      const baseName =
        (idx === 0 && prefill?.name?.trim()) || `สินค้าชั่วคราว #${num}`;
      const colorName = (idx === 0 && prefill?.colorName?.trim()) || "";
      const matchedPreset = PRESET_COLORS.find((c) => c.name === colorName);
      const colorHex =
        (idx === 0 && prefill?.colorHex) || matchedPreset?.hex || "#94a3b8";
      const quantity =
        idx === 0 && prefill?.quantity && prefill.quantity > 0
          ? Math.round(prefill.quantity)
          : 1;
      const alreadyUploaded =
        idx === 0 && prefill?.uploadedUrl ? prefill.uploadedUrl : undefined;

      return {
        id: `temp_${Date.now()}_${num}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        uploadedUrl: alreadyUploaded,
        uploading: !alreadyUploaded,
        name: baseName,
        sku: skuCode,
        colorName,
        colorHex,
        unitPriceThb: 0,
        quantity,
      };
    });

    setTempPhotoItems((prev) => [...prev, ...newEntries]);
    newEntries.forEach((entry) => syncTempEntryToDraft(entry));

    await Promise.all(
      newEntries.map(async (entry) => {
        if (entry.uploadedUrl) return;
        try {
          const url = await uploadOrderReferencePhoto(entry.file);
          setTempPhotoItems((prev) =>
            prev.map((item) => {
              if (item.id !== entry.id) return item;
              const updated = {
                ...item,
                uploadedUrl: url,
                uploading: false,
                uploadFailed: false,
              };
              syncTempEntryToDraft(updated);
              return updated;
            })
          );
        } catch {
          setTempPhotoItems((prev) =>
            prev.map((item) =>
              item.id === entry.id
                ? { ...item, uploading: false, uploadFailed: true }
                : item
            )
          );
        }
      })
    );
  };

  const handleUpdateTempPhotoItem = (
    id: string,
    patch: Partial<
      Pick<
        TempPhotoProductEntry,
        "name" | "sku" | "colorName" | "colorHex" | "unitPriceThb" | "quantity"
      >
    >
  ) => {
    setTempPhotoItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const updated: TempPhotoProductEntry = {
          ...item,
          ...patch,
          quantity:
            patch.quantity !== undefined
              ? Math.max(0, Math.min(999, Math.round(patch.quantity) || 0))
              : item.quantity,
          unitPriceThb:
            patch.unitPriceThb !== undefined
              ? Math.max(0, Number(patch.unitPriceThb) || 0)
              : item.unitPriceThb,
        };
        syncTempEntryToDraft(updated);
        return updated;
      })
    );
  };

  const handleRemoveTempPhotoItem = (id: string) => {
    setTempPhotoItems((prev) => {
      const target = prev.find((e) => e.id === id);
      if (target) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // ignore
        }
      }
      return prev.filter((e) => e.id !== id);
    });
    setDraftItems((prev) => prev.filter((i) => i.productId !== id));
  };

  const handlePromoteChatImageToTempItem = (
    chatEntry: ChatUploadedImageEntry
  ) => {
    const skuHint = chatEntry.analysis?.detectedSkus?.[0] || "";
    const colorHint = chatEntry.analysis?.detectedColors?.[0] || "";
    const qtyHint = chatEntry.analysis?.detectedQty || 1;
    void handleAddTempPhotoFiles([chatEntry.file], {
      sku: skuHint || undefined,
      name: skuHint ? `สินค้าชั่วคราว ${skuHint}` : undefined,
      colorName: colorHint || undefined,
      quantity: qtyHint,
      uploadedUrl: chatEntry.uploadedUrl,
    });
    window.setTimeout(() => {
      tempPhotoSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 80);
  };

  const runChatImageAnalysisForEntry = async (
    entryId: string,
    file: File,
    idToken: string | null,
    preferLocalOnly = false
  ) => {
    try {
      const analysis = await analyzeChatOrderImage(file, products, customers, {
        idToken,
        preferLocalOnly,
        onProgress: (label) => {
          setChatImages((prev) =>
            prev.map((item) =>
              item.id === entryId ? { ...item, progressText: label } : item
            )
          );
        },
      });

      if (analysis.engine === "error") {
        setChatImages((prev) =>
          prev.map((item) =>
            item.id === entryId
              ? {
                  ...item,
                  status: "error",
                  analysis,
                  progressText: "",
                  errorText:
                    analysis.engineNotice ||
                    "ไม่สามารถอ่านข้อความจากรูปนี้ได้ กรุณาเลือกสินค้าหรือกรอกข้อมูลเพิ่มเติมเองค่ะ",
                }
              : item
          )
        );
        return;
      }

      // Auto-add ALL AI-recognized in-stock items & colors directly into the order cart!
      const autoAddedList: AutoAddedEntryItem[] = [];
      const matchesToAutoAdd =
        analysis.engine === "ai"
          ? analysis.matches.filter(
              (m) => m.matchType === "ai" && m.product.stock > 0
            )
          : [];
      const fallbackBest =
        matchesToAutoAdd.length === 0
          ? analysis.matches.find(
              (m) =>
                m.product.stock > 0 &&
                (m.matchType === "sku" ||
                  m.matchType === "ai" ||
                  m.score >= 55)
            )
          : undefined;

      const finalAutoTargets =
        matchesToAutoAdd.length > 0
          ? matchesToAutoAdd
          : fallbackBest
            ? [fallbackBest]
            : [];

      for (const targetMatch of finalAutoTargets) {
        const prod = targetMatch.product;
        const colorOpts = getProductColorOptions(prod);
        const chosenColor =
          (targetMatch.suggestedColor &&
          (typeof targetMatch.suggestedColor.stock !== "number" ||
            targetMatch.suggestedColor.stock > 0)
            ? targetMatch.suggestedColor
            : null) ||
          colorOpts.find((c) => typeof c.stock !== "number" || c.stock > 0) ||
          colorOpts[0];
        if (chosenColor) {
          const qty = Math.max(1, targetMatch.suggestedQty || 1);
          adjustCartColorByDelta(prod, chosenColor, qty);
          autoAddedList.push({
            productId: prod.id,
            sku: prod.sku,
            name: prod.name,
            colorName: chosenColor.name,
            quantity: qty,
          });
        }
      }

      setChatImages((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                status: "done",
                analysis,
                progressText: "",
                errorText: undefined,
                autoAddedItems:
                  autoAddedList.length > 0 ? autoAddedList : undefined,
              }
            : item
        )
      );

      // Auto-fill order type (delivery vs walk_in) when detected from chat screenshot
      if (analysis.detectedOrderType) {
        setOrderType(analysis.detectedOrderType);
      }

      // Auto-fill customer name from LINE header / chat if field is still blank
      if (
        analysis.detectedCustomerName ||
        analysis.matchedCustomers.length > 0
      ) {
        setCustomerName((curr) => {
          if (curr.trim().length > 0) return curr;
          if (analysis.matchedCustomers.length > 0) {
            setSelectedCustomerId(analysis.matchedCustomers[0].id);
            return analysis.matchedCustomers[0].name;
          }
          return analysis.detectedCustomerName || curr;
        });
      }
    } catch (err) {
      setChatImages((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? {
                ...item,
                status: "error",
                progressText: "",
                errorText:
                  err instanceof Error
                    ? err.message
                    : "ไม่สามารถอ่านรูปภาพนี้ได้",
              }
            : item
        )
      );
    }
  };

  const handleRetryChatImage = async (
    entryId: string,
    preferLocalOnly = false
  ) => {
    const target = chatImagesRef.current.find((e) => e.id === entryId);
    if (!target) return;
    setChatImages((prev) =>
      prev.map((item) =>
        item.id === entryId
          ? {
              ...item,
              status: "analyzing",
              errorText: undefined,
              progressText: preferLocalOnly
                ? "กำลังอ่านข้อความและเทียบภาพในเครื่อง..."
                : "กำลังให้ AI อ่านรูปใหม่อีกครั้ง...",
            }
          : item
      )
    );
    const idToken =
      !preferLocalOnly && getAuthToken
        ? await getAuthToken().catch(() => null)
        : null;
    await runChatImageAnalysisForEntry(
      entryId,
      target.file,
      idToken,
      preferLocalOnly
    );
  };

  const handleAddChatImageFiles = async (rawFiles: FileList | File[]) => {
    const fileArr = Array.from(rawFiles).filter(
      (f) => f && (f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name))
    );
    if (fileArr.length === 0) return;

    const remainingSlots = Math.max(0, 10 - chatImagesRef.current.length);
    if (remainingSlots <= 0) return;
    const accepted = fileArr.slice(0, remainingSlots);

    setChatPanelOpen(true);

    const newEntries: ChatUploadedImageEntry[] = accepted.map((file, idx) => ({
      id: `chat-img-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      status: "analyzing",
      progressText: "กำลังสแกนชื่อลูกค้าและรุ่นสินค้าอัตโนมัติ...",
      uploadingRef: true,
    }));

    setChatImages((prev) => [...prev, ...newEntries]);

    const idToken = getAuthToken ? await getAuthToken().catch(() => null) : null;

    // Process each image concurrently (analysis + background Cloudinary upload for packing reference)
    await Promise.all(
      newEntries.map(async (entry) => {
        // Background Cloudinary upload (only needed for up to 6 reference photos)
        const uploadPromise = uploadOrderReferencePhoto(entry.file)
          .then((url) => {
            setChatImages((prev) =>
              prev.map((item) =>
                item.id === entry.id
                  ? { ...item, uploadedUrl: url, uploadingRef: false }
                  : item
              )
            );
          })
          .catch(() => {
            setChatImages((prev) =>
              prev.map((item) =>
                item.id === entry.id ? { ...item, uploadingRef: false } : item
              )
            );
          });

        const analyzePromise = runChatImageAnalysisForEntry(
          entry.id,
          entry.file,
          idToken,
          false
        );

        await Promise.all([uploadPromise, analyzePromise]);
      })
    );
  };

  // Auto-process files passed directly from 1-tap "อัปรูปแชทสแกนอัตโนมัติ" buttons
  useEffect(() => {
    if (
      !initialFilesConsumedRef.current &&
      initialChatFiles &&
      initialChatFiles.length > 0
    ) {
      initialFilesConsumedRef.current = true;
      void handleAddChatImageFiles(initialChatFiles);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialChatFiles]);

  // Global clipboard paste listener inside CreateOrderModal (Ctrl+V / Cmd+V from LINE desktop/iPad!)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;
      const pastedImages: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === "file" && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) pastedImages.push(f);
        }
      }
      if (pastedImages.length > 0) {
        e.preventDefault();
        void handleAddChatImageFiles(pastedImages);
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, customers]);

  const handleRemoveChatImage = (entryId: string) => {
    setChatImages((prev) => {
      const target = prev.find((e) => e.id === entryId);
      if (target) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // ignore
        }
      }
      return prev.filter((e) => e.id !== entryId);
    });
  };

  const handleQuickAddMatchedProduct = (
    match: ChatImageProductMatch,
    overrideColor?: ProductColorVariant
  ) => {
    const prod = match.product;
    if (prod.stock <= 0) return;
    const colorOpts = getProductColorOptions(prod);
    const chosenColor =
      overrideColor ||
      match.suggestedColor ||
      colorOpts.find((c) => typeof c.stock !== "number" || c.stock > 0) ||
      colorOpts[0];
    if (!chosenColor) return;
    adjustCartColorByDelta(prod, chosenColor, Math.max(1, match.suggestedQty || 1));
  };

  const handleSwapAutoMatchedProduct = (
    entryId: string,
    prevAutoAdded: AutoAddedEntryItem,
    newMatch: ChatImageProductMatch
  ) => {
    const nextProd = newMatch.product;
    if (nextProd.stock <= 0) return;
    const prevProd = products.find((p) => p.id === prevAutoAdded.productId);
    if (prevProd) {
      const prevColorOpts = getProductColorOptions(prevProd);
      const prevColor =
        prevColorOpts.find((c) => c.name === prevAutoAdded.colorName) ||
        prevColorOpts[0];
      if (prevColor) {
        adjustCartColorByDelta(prevProd, prevColor, -prevAutoAdded.quantity);
      }
    }
    const nextColorOpts = getProductColorOptions(nextProd);
    const nextColor =
      newMatch.suggestedColor ||
      nextColorOpts.find((c) => typeof c.stock !== "number" || c.stock > 0) ||
      nextColorOpts[0];
    if (!nextColor) return;
    const qty = Math.max(1, newMatch.suggestedQty || 1);
    adjustCartColorByDelta(nextProd, nextColor, qty);
    setChatImages((prev) =>
      prev.map((item) =>
        item.id === entryId
          ? {
              ...item,
              autoAddedItems: [
                {
                  productId: nextProd.id,
                  sku: nextProd.sku,
                  name: nextProd.name,
                  colorName: nextColor.name,
                  quantity: qty,
                },
              ],
            }
          : item
      )
    );
  };

  // Aggregated customer name & matches detected across uploaded LINE screenshots
  const detectedLineCustomerSummary = useMemo(() => {
    let rawName = "";
    let phone = "";
    const matchedMap = new Map<string, Customer>();
    for (const entry of chatImages) {
      if (!entry.analysis) continue;
      if (!rawName && entry.analysis.detectedCustomerName) {
        rawName = entry.analysis.detectedCustomerName;
      }
      if (!phone && entry.analysis.detectedPhone) {
        phone = entry.analysis.detectedPhone;
      }
      for (const c of entry.analysis.matchedCustomers) {
        if (!matchedMap.has(c.id)) matchedMap.set(c.id, c);
      }
    }
    return {
      rawName,
      phone,
      matchedCustomers: Array.from(matchedMap.values()),
    };
  }, [chatImages]);

  const draftTotal = draftItems.reduce(
    (sum, item) => sum + item.quantity * item.unitPriceThb,
    0
  );
  const draftTotalPieces = draftItems.reduce(
    (sum, item) => sum + item.quantity,
    0
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (draftItems.length === 0 || submittingOrder) return;
    const cleanCreatedBy = createdBy.trim().slice(0, 80);
    if (!cleanCreatedBy) {
      setCreatedByError("กรุณากรอกชื่อพนักงานผู้สร้างออเดอร์ทุกครั้ง");
      createdByInputRef.current?.focus();
      createdByInputRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      return;
    }
    const cleanName =
      customerName.trim() ||
      (orderType === "walk_in" ? "ลูกค้า Walk-in" : "ลูกค้าจัดส่ง");
    const verifiedCustomerId =
      selectedCustomer &&
      selectedCustomer.name.trim().toLowerCase() === cleanName.toLowerCase()
        ? selectedCustomer.id
        : undefined;

    let finalDraftItems = draftItems;
    let finalReferencePhotos: string[] | undefined;

    const needsTempPhotoUpload = draftItems.some(
      (item) =>
        item.productId.startsWith("temp_") &&
        (!item.imageUrl || !item.imageUrl.startsWith("https://"))
    );
    const needsRefPhotoUpload = attachReferencePhotos && chatImages.length > 0;

    if (needsTempPhotoUpload || needsRefPhotoUpload) {
      setSubmittingOrder(true);
      try {
        if (needsTempPhotoUpload) {
          finalDraftItems = await Promise.all(
            draftItems.map(async (item) => {
              if (!item.productId.startsWith("temp_")) return item;
              if (item.imageUrl && item.imageUrl.startsWith("https://")) {
                return item;
              }
              const tempEntry = tempPhotoItemsRef.current.find(
                (t) => t.id === item.productId
              );
              if (tempEntry?.uploadedUrl) {
                return { ...item, imageUrl: tempEntry.uploadedUrl };
              }
              if (tempEntry?.file) {
                try {
                  const uploadedUrl = await uploadOrderReferencePhoto(
                    tempEntry.file
                  );
                  if (uploadedUrl) {
                    return { ...item, imageUrl: uploadedUrl };
                  }
                } catch {
                  // Fall back without blob URL if upload fails
                }
              }
              const { imageUrl: _discardBlob, ...rest } = item;
              return rest;
            })
          );
        }

        if (needsRefPhotoUpload) {
          const urls: string[] = [];
          for (const entry of chatImages.slice(0, 6)) {
            if (entry.uploadedUrl) {
              urls.push(entry.uploadedUrl);
            } else {
              try {
                const uploaded = await uploadOrderReferencePhoto(entry.file);
                if (uploaded) urls.push(uploaded);
              } catch {
                // Skip failed upload so order creation is never blocked
              }
            }
          }
          if (urls.length > 0) finalReferencePhotos = urls.slice(0, 6);
        }
      } finally {
        setSubmittingOrder(false);
      }
    }

    onCreateOrder(
      cleanName,
      finalDraftItems,
      orderType,
      verifiedCustomerId,
      cleanCreatedBy,
      finalReferencePhotos
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-inverse-surface/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-surface-container shrink-0">
          <div className="w-10 h-1.5 bg-outline-variant/50 rounded-full mx-auto mb-3 sm:hidden" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">
                  add_shopping_cart
                </span>
              </div>
              <div>
                <h3 className="text-[16px] font-semibold text-on-surface">
                  สร้างออเดอร์ใหม่
                </h3>
                <p className="text-[11px] text-on-surface-variant">
                  ค้นหาสินค้าและระบุจำนวนแต่ละสี (กี่ใบ)
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => chatFileInputRef.current?.click()}
                disabled={chatImages.length >= 10}
                className="h-9 px-3 rounded-xl bg-[#144a8c] hover:bg-[#0f3a70] text-white flex items-center justify-center gap-1 text-[12px] font-bold cursor-pointer shrink-0 transition-colors disabled:opacity-45 shadow-xs"
              >
                <span className="material-symbols-outlined text-[17px]">
                  add_photo_alternate
                </span>
                <span>อัปรูปให้ AI อ่าน</span>
              </button>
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
        </div>

        {/* Scrollable Body */}
        <form
          id="create-order-modal-form"
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4"
        >
          {/* TOP PRIORITY: Upload / Paste LINE Chat Screenshot -> Auto-Recognize Customer & Products */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOverChat(true);
            }}
            onDragLeave={() => setIsDragOverChat(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOverChat(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                void handleAddChatImageFiles(e.dataTransfer.files);
              }
            }}
            className={`shrink-0 rounded-xl border-2 transition-colors ${
              isDragOverChat
                ? "bg-[#dbeafe] border-[#0284c7] ring-2 ring-[#0284c7]/25"
                : "bg-[#f0f7ff] border-[#60a5fa]"
            }`}
          >
            <input
              ref={chatFileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleAddChatImageFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />

            {chatImages.length === 0 ? (
              <button
                type="button"
                onClick={() => chatFileInputRef.current?.click()}
                className="w-full px-4 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-2.5 text-left hover:bg-[#e0f2fe]/70 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-xl bg-[#144a8c] text-white flex items-center justify-center shrink-0 shadow-xs">
                    <span className="material-symbols-outlined text-[22px]">
                      auto_awesome
                    </span>
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-bold text-[#0f3460]">
                      อัปรูปแชทให้ AI อ่านและกรอกออเดอร์อัตโนมัติ
                    </p>
                    <p className="text-[11px] text-[#1e40af]/85 leading-snug">
                      อัปรูปแคปแชท LINE หรือรูปลูกค้า (1–10 รูป) AI จะอ่านชื่อลูกค้า รุ่น สี จำนวน และกรอกให้ทันทีโดยไม่ต้องพิมพ์เอง
                    </p>
                  </div>
                </div>
                <span className="h-9 px-3.5 rounded-lg bg-[#144a8c] text-white text-[12px] font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap shadow-xs">
                  <span className="material-symbols-outlined text-[17px]">
                    add_photo_alternate
                  </span>
                  <span>อัปรูปให้ AI อ่าน</span>
                </span>
              </button>
            ) : (
              <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-8 h-8 rounded-lg bg-[#144a8c] text-white flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[18px]">
                      auto_awesome
                    </span>
                  </span>
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-bold text-[#0f3460]">
                      {chatImages.some((e) => e.status === "analyzing")
                        ? `กำลังอ่านข้อมูลจากรูปแชท (${chatImages.length} รูป)...`
                        : chatImages.every((e) => e.status === "error")
                          ? "ยังไม่สามารถใช้งาน AI อ่านรูปได้"
                          : `อ่านข้อมูลจากรูปแชทแล้ว (${chatImages.length} รูป)`}
                    </p>
                    <p className="text-[10.5px] text-[#1e40af]/80">
                      {chatImages.every((e) => e.status === "error")
                        ? "ไม่สามารถอ่านข้อมูลจากรูปนี้ได้ กรุณาเลือกรูปที่ชัดขึ้นหรือเลือกสินค้าเองได้เลย"
                        : "อ่านข้อมูลในเครื่อง (ฟรี) และช่วยจับคู่สินค้าในคลังให้อัตโนมัติแล้ว"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => chatFileInputRef.current?.click()}
                    disabled={chatImages.length >= 10}
                    className="h-8 px-3 rounded-lg bg-[#144a8c] hover:bg-[#0f3a70] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      add_photo_alternate
                    </span>
                    <span>อัปรูปเพิ่ม</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatPanelOpen((prev) => !prev)}
                    className="h-8 px-2 rounded-lg bg-white border border-[#93c5fd] text-[#144a8c] text-[11px] font-semibold cursor-pointer"
                  >
                    {chatPanelOpen ? "ย่อ" : "ขยาย"}
                  </button>
                </div>
              </div>
            )}

            {chatPanelOpen && chatImages.length > 0 && (
              <div className="px-3.5 pb-3 pt-2 border-t border-[#93c5fd]/60 bg-white/95 flex flex-col gap-2.5">
                {/* Detected LINE Customer Name & Existing Customer Matches */}
                {(detectedLineCustomerSummary.rawName ||
                  detectedLineCustomerSummary.matchedCustomers.length > 0 ||
                  detectedLineCustomerSummary.phone) && (
                  <div className="rounded-lg bg-[#ecfdf5] border border-[#6ee7b7] px-3 py-2 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11.5px] font-bold text-[#065f46] flex items-center gap-1">
                        <span className="material-symbols-outlined text-[16px]">
                          person
                        </span>
                        <span>
                          {detectedLineCustomerSummary.rawName
                            ? `อ่านชื่อจากแชท LINE: "${detectedLineCustomerSummary.rawName}"`
                            : "พบข้อมูลลูกค้าจากรูปแชท"}
                          {detectedLineCustomerSummary.phone
                            ? ` · โทร ${detectedLineCustomerSummary.phone}`
                            : ""}
                        </span>
                      </span>
                      {detectedLineCustomerSummary.rawName &&
                        customerName.trim() !==
                          detectedLineCustomerSummary.rawName && (
                          <button
                            type="button"
                            onClick={() => {
                              setCustomerName(
                                detectedLineCustomerSummary.rawName
                              );
                              setSelectedCustomerId(null);
                            }}
                            className="h-7 px-2.5 rounded-md bg-[#059669] hover:bg-[#047857] text-white text-[11px] font-bold cursor-pointer shrink-0"
                          >
                            ใช้ชื่อนี้
                          </button>
                        )}
                    </div>
                    {detectedLineCustomerSummary.matchedCustomers.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10.5px] font-semibold text-[#047857]">
                          ลูกค้าเดิมที่ตรงกัน:
                        </span>
                        {detectedLineCustomerSummary.matchedCustomers.map(
                          (cust) => {
                            const isPicked = selectedCustomerId === cust.id;
                            return (
                              <button
                                key={cust.id}
                                type="button"
                                onClick={() => handleSelectCustomer(cust)}
                                className={`h-7 px-2.5 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                                  isPicked
                                    ? "bg-[#059669] text-white border-[#059669]"
                                    : "bg-white text-[#065f46] border-[#6ee7b7] hover:bg-[#d1fae5]"
                                }`}
                              >
                                {isPicked ? "✓ " : ""}
                                {cust.name}
                                {cust.phone ? ` (${cust.phone})` : ""}
                              </button>
                            );
                          }
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Per-Image Side-by-Side Comparison & Auto-Added Status */}
                <div className="flex flex-col gap-2 max-h-80 overflow-y-auto pr-0.5">
                  {chatImages.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-outline-variant/45 bg-surface-container-lowest p-2.5 flex flex-col sm:flex-row gap-2.5"
                    >
                      {/* Customer Image Thumbnail */}
                      <div className="flex sm:flex-col items-center sm:items-start gap-2 shrink-0">
                        <div className="relative w-20 h-24 rounded-lg overflow-hidden border border-outline-variant/50 bg-surface-container shrink-0">
                          <img
                            src={entry.previewUrl}
                            alt={`รูปแชท ${idx + 1}`}
                            onClick={() =>
                              setLightboxImage({
                                src: entry.previewUrl,
                                title: `รูปแชทลูกค้า #${idx + 1}`,
                                subtitle:
                                  entry.analysis?.detectedCustomerName
                                    ? `แชท: ${entry.analysis.detectedCustomerName}`
                                    : undefined,
                              })
                            }
                            className="w-full h-full object-cover cursor-zoom-in"
                          />
                          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[9.5px] font-bold tabular-nums">
                            #{idx + 1}
                          </span>
                          <button
                            type="button"
                            aria-label="ลบรูปนี้"
                            onClick={() => handleRemoveChatImage(entry.id)}
                            className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 hover:bg-error text-white flex items-center justify-center cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[13px]">
                              close
                            </span>
                          </button>
                        </div>

                        <div className="flex flex-col gap-1 min-w-0">
                          {entry.status === "done" && entry.analysis && (
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold w-fit ${
                                entry.analysis.engine === "ai"
                                  ? "bg-[#ede9fe] text-[#5b21b6]"
                                  : "bg-[#e0f2fe] text-[#0369a1]"
                              }`}
                            >
                              {entry.analysis.engine === "ai"
                                ? "AI สแกนอัตโนมัติ"
                                : "สแกนในแอพ"}
                            </span>
                          )}
                          {entry.analysis &&
                            entry.analysis.detectedColors.length > 0 && (
                              <span className="text-[10px] text-on-surface-variant">
                                สีที่พบ:{" "}
                                <strong className="text-on-surface">
                                  {entry.analysis.detectedColors.join(", ")}
                                </strong>
                              </span>
                            )}
                          {entry.analysis && entry.analysis.detectedQty > 1 && (
                            <span className="text-[10px] text-primary font-bold">
                              จำนวนที่พบ: {entry.analysis.detectedQty} ใบ
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Matched Inventory Products List */}
                      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                        {entry.status === "analyzing" ? (
                          <div className="flex items-center gap-2 py-4 px-2 text-[12px] text-[#144a8c] font-semibold">
                            <span className="material-symbols-outlined text-[18px] animate-spin">
                              progress_activity
                            </span>
                            <span>{entry.progressText}</span>
                          </div>
                        ) : entry.status === "error" ? (
                          <div className="rounded-lg bg-[#fef2f2] border border-[#fca5a5] p-2.5 flex flex-col gap-2">
                            <div className="flex items-start gap-1.5 text-[11.5px] text-[#991b1b] font-semibold leading-snug">
                              <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5 text-[#dc2626]">
                                warning
                              </span>
                              <span>
                                {entry.errorText || "วิเคราะห์รูปนี้ไม่สำเร็จ"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleRetryChatImage(entry.id, false)
                                }
                                className="h-7 px-2.5 rounded-md bg-[#144a8c] hover:bg-[#0f3a70] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  refresh
                                </span>
                                <span>ลองให้ AI อ่านใหม่</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleRetryChatImage(entry.id, true)
                                }
                                className="h-7 px-2.5 rounded-md bg-white hover:bg-[#fff7ed] border border-[#fdba74] text-[#9a3412] text-[11px] font-semibold cursor-pointer"
                              >
                                ลองอ่านเบื้องต้นในเครื่อง (ไม่ใช้ AI)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handlePromoteChatImageToTempItem(entry)
                                }
                                className="h-7 px-2.5 rounded-md bg-primary hover:bg-primary-dim text-on-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  add_shopping_cart
                                </span>
                                <span>เพิ่มเป็นสินค้าชั่วคราว (ยังไม่ลงคลัง)</span>
                              </button>
                            </div>
                          </div>
                        ) : entry.analysis && entry.analysis.matches.length > 0 ? (
                          <>
                            {entry.autoAddedItems && entry.autoAddedItems.length > 0 && (
                              <div className="rounded-lg bg-[#ecfdf5] border border-[#6ee7b7] px-2.5 py-1.5 text-[11px] font-bold text-[#065f46] flex items-start gap-1.5">
                                <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">
                                  check_circle
                                </span>
                                <span className="min-w-0 leading-snug">
                                  กรอกลงออเดอร์ให้อัตโนมัติแล้ว:{" "}
                                  {entry.autoAddedItems
                                    .map(
                                      (aiItem) =>
                                        `${aiItem.sku} (สี${aiItem.colorName} × ${aiItem.quantity})`
                                    )
                                    .join(" · ")}
                                </span>
                              </div>
                            )}
                            <p className="text-[10.5px] font-semibold text-on-surface-variant">
                              {entry.autoAddedItems && entry.autoAddedItems.length > 0
                                ? "รายการที่ AI อ่านได้จากรูป (สลับรุ่นหรือเพิ่มสีอื่นได้ทันที):"
                                : "รุ่นที่ใกล้เคียงในคลัง (กดเพิ่มลงออเดอร์ได้เลย):"}
                            </p>
                            <div className="flex flex-col gap-1.5">
                              {entry.analysis.matches.map((match, matchIdx) => {
                                const prod = match.product;
                                const pImg = resolveProductDisplayImage(prod);
                                const isOut = prod.stock <= 0;
                                const colorOpts = getProductColorOptions(prod);
                                const selectedQty = getCartQtyForProduct(prod.id);
                                const matchedAutoItem = entry.autoAddedItems?.find(
                                  (a) =>
                                    a.productId === prod.id &&
                                    (!match.suggestedColorName ||
                                      a.colorName === match.suggestedColorName)
                                );
                                const isAutoPicked = Boolean(matchedAutoItem);
                                const canSingleSwap =
                                  entry.autoAddedItems?.length === 1 &&
                                  !isAutoPicked &&
                                  !isOut;
                                return (
                                  <div
                                    key={`${entry.id}-${prod.id}-${match.suggestedColorName || matchIdx}`}
                                    className={`rounded-lg border p-1.5 flex items-center gap-2 ${
                                      isAutoPicked
                                        ? "bg-[#ecfdf5]/70 border-[#34d399]"
                                        : selectedQty > 0
                                          ? "bg-primary-fixed/30 border-primary/50"
                                          : "bg-surface-container-low/50 border-outline-variant/40"
                                    }`}
                                  >
                                    <ResilientImage
                                      src={pImg.src}
                                      fallbackSrc={pImg.fallbackSrc}
                                      fallbackUrls={pImg.fallbackUrls}
                                      alt={prod.name}
                                      className="w-11 h-12 rounded-md object-cover bg-white shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1 flex-wrap">
                                        <span className="text-[10px] font-mono font-bold text-primary">
                                          {prod.sku}
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                                            match.matchType === "sku" ||
                                            match.matchType === "ai"
                                              ? "bg-[#dcfce7] text-[#166534]"
                                              : "bg-[#fef3c7] text-[#92400e]"
                                          }`}
                                        >
                                          {match.reason}
                                        </span>
                                      </div>
                                      <p className="text-[11.5px] font-semibold text-on-surface truncate">
                                        {prod.name}
                                      </p>
                                      <p className="text-[10.5px] text-on-surface-variant tabular-nums">
                                        ฿{prod.sellPriceThb.toLocaleString()} ·{" "}
                                        {isOut ? (
                                          <span className="text-error font-bold">
                                            สินค้าหมด
                                          </span>
                                        ) : (
                                          <span>เหลือ {prod.stock}</span>
                                        )}
                                        {match.suggestedColorName
                                          ? ` · สี ${match.suggestedColorName}`
                                          : ""}
                                        {match.suggestedQty > 1
                                          ? ` · ${match.suggestedQty} ใบ`
                                          : ""}
                                      </p>
                                    </div>
                                    <div className="flex flex-col items-end gap-1 shrink-0">
                                      {canSingleSwap && entry.autoAddedItems?.[0] ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleSwapAutoMatchedProduct(
                                              entry.id,
                                              entry.autoAddedItems![0],
                                              match
                                            )
                                          }
                                          className="h-7 px-2.5 rounded-lg bg-[#144a8c] hover:bg-[#0f3a70] text-white text-[11px] font-bold inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
                                        >
                                          <span className="material-symbols-outlined text-[14px]">
                                            autorenew
                                          </span>
                                          <span>สลับเป็นรุ่นนี้</span>
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={isOut}
                                          onClick={() =>
                                            handleQuickAddMatchedProduct(match)
                                          }
                                          className={`h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                                            isAutoPicked
                                              ? "bg-[#059669] hover:bg-[#047857] text-white"
                                              : "bg-primary hover:bg-primary-dim text-on-primary"
                                          }`}
                                        >
                                          <span className="material-symbols-outlined text-[14px]">
                                            add
                                          </span>
                                          <span>
                                            {isAutoPicked
                                              ? `เพิ่มอีก (${selectedQty})`
                                              : `เพิ่ม${match.suggestedQty > 1 ? ` ${match.suggestedQty} ใบ` : ""}`}
                                          </span>
                                        </button>
                                      )}
                                      {colorOpts.length > 1 && !isOut && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setSearchQuery(prod.sku);
                                            searchInputRef.current?.scrollIntoView({
                                              behavior: "smooth",
                                              block: "center",
                                            });
                                          }}
                                          className="text-[10px] font-semibold text-[#144a8c] hover:underline cursor-pointer"
                                        >
                                          เลือกหลายสี
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                handlePromoteChatImageToTempItem(entry)
                              }
                              className="self-start text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer mt-0.5"
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                add_box
                              </span>
                              <span>
                                สินค้านี้ยังไม่ได้ลงคลัง? เพิ่มรูปนี้เป็นสินค้าชั่วคราวลงออเดอร์
                              </span>
                            </button>
                          </>
                        ) : (
                          <div className="flex flex-col gap-1.5 py-1.5">
                            <p className="text-[11.5px] text-on-surface-variant">
                              ยังไม่เจอรุ่นในคลังสินค้า — เพิ่มรูปนี้เป็นสินค้าชั่วคราวได้เลย หรือค้นหาด้านล่าง
                            </p>
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() =>
                                  handlePromoteChatImageToTempItem(entry)
                                }
                                className="h-7 px-2.5 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  add_shopping_cart
                                </span>
                                <span>เพิ่มเป็นสินค้าชั่วคราวลงออเดอร์</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  searchInputRef.current?.focus();
                                  searchInputRef.current?.scrollIntoView({
                                    behavior: "smooth",
                                    block: "center",
                                  });
                                }}
                                className="h-7 px-2.5 rounded-lg bg-surface-container text-on-surface text-[11px] font-semibold cursor-pointer"
                              >
                                ค้นหาในคลัง
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Attach Customer Photos to Order Toggle */}
                <label className="flex items-center justify-between gap-2 rounded-lg bg-surface-container-low/80 border border-outline-variant/40 px-2.5 py-2 cursor-pointer">
                  <span className="flex items-center gap-2 text-[11.5px] font-semibold text-on-surface">
                    <input
                      type="checkbox"
                      checked={attachReferencePhotos}
                      onChange={(e) => setAttachReferencePhotos(e.target.checked)}
                      className="w-4 h-4 accent-primary rounded cursor-pointer"
                    />
                    <span>
                      แนบรูปแชทลูกค้าติดไว้กับออเดอร์ (ไว้เทียบสี/รุ่นตอนแพ็ค · สูงสุด 6 รูป)
                    </span>
                  </span>
                  <span className="text-[10.5px] text-on-surface-variant tabular-nums shrink-0">
                    {chatImages.some((c) => c.uploadingRef)
                      ? "กำลังอัปโหลดรูป..."
                      : `${Math.min(6, chatImages.length)} รูป`}
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* Required Staff Name (must be entered on every order creation) */}
          <div
            className={`rounded-xl p-3 border flex flex-col gap-2 ${
              createdByError
                ? "bg-error-container/25 border-error/60"
                : "bg-primary-fixed/25 border-primary/30"
            }`}
          >
            <label
              htmlFor="create-order-staff-name"
              className="text-[12px] font-semibold text-on-surface flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[16px] text-primary">
                badge
              </span>
              <span>
                ชื่อพนักงานผู้สร้างออเดอร์ <span className="text-error">*</span>
              </span>
            </label>
            {staffNames.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {staffNames.map((sName) => {
                  const active =
                    createdBy.trim().toLowerCase() === sName.toLowerCase();
                  return (
                    <button
                      key={sName}
                      type="button"
                      onClick={() => {
                        setCreatedBy(sName);
                        if (createdByError) setCreatedByError("");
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
              id="create-order-staff-name"
              ref={createdByInputRef}
              type="text"
              maxLength={80}
              value={createdBy}
              onChange={(e) => {
                setCreatedBy(e.target.value);
                if (createdByError) setCreatedByError("");
              }}
              placeholder="กรอกชื่อพนักงานทุกครั้ง เช่น น้องแพร, พี่แอน"
              className={`w-full h-10 px-3 rounded-lg bg-surface-container-lowest border text-[13.5px] text-on-surface placeholder:text-on-surface-variant/65 focus:outline-none ${
                createdByError
                  ? "border-error focus:border-error"
                  : "border-outline-variant/50 focus:border-primary"
              }`}
            />
            {createdByError && (
              <p className="text-[11.5px] font-medium text-error flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px]">
                  error
                </span>
                <span>{createdByError}</span>
              </p>
            )}
          </div>

          {/* Order Type Selector: Walk-in vs ส่งของ */}
          <div>
            <span className="block text-[12px] font-semibold text-on-surface mb-1.5">
              ประเภทออเดอร์
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setOrderType("walk_in")}
                className={`h-11 px-3 rounded-xl border text-[13px] font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  orderType === "walk_in"
                    ? "bg-secondary text-on-secondary border-secondary shadow-sm"
                    : "bg-surface-container-low text-on-surface border-outline-variant/50 hover:bg-surface-container"
                }`}
              >
                <span className="material-symbols-outlined text-[19px]">
                  storefront
                </span>
                <span>Walk-in</span>
              </button>
              <button
                type="button"
                onClick={() => setOrderType("delivery")}
                className={`h-11 px-3 rounded-xl border text-[13px] font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  orderType === "delivery"
                    ? "bg-primary text-on-primary border-primary shadow-sm"
                    : "bg-surface-container-low text-on-surface border-outline-variant/50 hover:bg-surface-container"
                }`}
              >
                <span className="material-symbols-outlined text-[19px]">
                  local_shipping
                </span>
                <span>ส่งของ</span>
              </button>
            </div>
          </div>

          {/* Customer Name & Quick Existing Customer Picker */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="modal-customer-name"
                className="text-[12px] font-semibold text-on-surface flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[16px] text-primary">
                  person
                </span>
                <span>ลูกค้า</span>
              </label>
              {customers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCustomerSearchOpen((prev) => !prev)}
                  className="text-[11px] font-semibold text-primary hover:underline flex items-center gap-0.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">
                    {customerSearchOpen ? "expand_less" : "group"}
                  </span>
                  <span>
                    {customerSearchOpen
                      ? "ซ่อนรายชื่อลูกค้า"
                      : `เลือกลูกค้าเดิม (${customers.length})`}
                  </span>
                </button>
              )}
            </div>

            <div className="relative flex items-center">
              <input
                id="modal-customer-name"
                type="text"
                value={customerName}
                onFocus={() => {
                  if (customers.length > 0 && !selectedCustomer) {
                    setCustomerSearchOpen(true);
                  }
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomerName(val);
                  if (
                    selectedCustomer &&
                    selectedCustomer.name.trim().toLowerCase() !==
                      val.trim().toLowerCase()
                  ) {
                    setSelectedCustomerId(null);
                  }
                  if (customers.length > 0 && val.trim()) {
                    setCustomerSearchOpen(true);
                  }
                }}
                placeholder={
                  orderType === "walk_in"
                    ? "พิมพ์ชื่อ หรือเลือกลูกค้าเดิมด้านล่าง (ว่างไว้ใช้ ลูกค้า Walk-in)"
                    : "พิมพ์ชื่อ/เบอร์โทร หรือเลือกลูกค้าเดิมด้านล่าง..."
                }
                className="w-full h-11 pl-3 pr-9 rounded-xl bg-surface-container-low border border-outline-variant/40 text-[14px] text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary"
              />
              {customerName && (
                <button
                  type="button"
                  aria-label="ล้างชื่อลูกค้า"
                  onClick={() => {
                    setCustomerName("");
                    setSelectedCustomerId(null);
                  }}
                  className="absolute right-2 w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    close
                  </span>
                </button>
              )}
            </div>

            {/* Selected Existing Customer Contact Preview */}
            {selectedCustomer && (
              <div className="p-2.5 rounded-xl bg-secondary-container/55 border border-secondary/40 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[15px] text-primary">
                      verified
                    </span>
                    <span className="text-[12px] font-bold text-on-surface truncate">
                      {selectedCustomer.name}
                    </span>
                    {selectedCustomer.phone && (
                      <span className="text-[11px] text-on-surface-variant tabular-nums shrink-0">
                        · {selectedCustomer.phone}
                      </span>
                    )}
                  </div>
                  {(selectedCustomer.address || selectedCustomer.lineId) && (
                    <p className="text-[10.5px] text-on-surface-variant truncate mt-0.5 pl-5">
                      {selectedCustomer.address ||
                        `LINE: ${selectedCustomer.lineId}`}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomerId(null);
                    setCustomerSearchOpen(true);
                  }}
                  className="px-2 py-1 rounded-lg bg-surface-container-lowest text-primary text-[11px] font-semibold border border-outline-variant/40 cursor-pointer shrink-0"
                >
                  เปลี่ยน
                </button>
              </div>
            )}

            {/* Quick-Select Chips for Existing Customers */}
            {customers.length > 0 && !selectedCustomer && !customerSearchOpen && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {customers.slice(0, 6).map((cust) => (
                  <button
                    key={cust.id}
                    type="button"
                    onClick={() => handleSelectCustomer(cust)}
                    className="h-8 px-2.5 rounded-full bg-surface-container-low hover:bg-primary-fixed hover:text-on-primary-fixed border border-outline-variant/50 text-[11.5px] font-medium text-on-surface flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer shrink-0"
                  >
                    <span className="material-symbols-outlined text-[14px] text-primary">
                      person
                    </span>
                    <span>{cust.name}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Expandable Searchable Customer Dropdown */}
            {customers.length > 0 && customerSearchOpen && (
              <div className="p-2 rounded-xl bg-surface-container-low border border-primary/35 flex flex-col gap-1 max-h-40 overflow-y-auto shadow-sm">
                {matchingCustomers.length === 0 ? (
                  <p className="text-[11.5px] text-on-surface-variant text-center py-2">
                    ไม่พบลูกค้าที่ตรงกัน — ระบบจะใช้ชื่อ "{customerName.trim()}" สร้างออเดอร์ให้ทันที
                  </p>
                ) : (
                  matchingCustomers.map((cust) => {
                    const isPicked = selectedCustomerId === cust.id;
                    return (
                      <button
                        key={cust.id}
                        type="button"
                        onClick={() => handleSelectCustomer(cust)}
                        className={`text-left px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isPicked
                            ? "bg-primary-fixed text-on-primary-fixed"
                            : "bg-surface-container-lowest hover:bg-primary-fixed/40 text-on-surface"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[12.5px] font-semibold truncate">
                            {cust.name}
                          </p>
                          <p className="text-[10.5px] text-on-surface-variant truncate">
                            {[
                              cust.phone,
                              cust.lineId ? `LINE: ${cust.lineId}` : undefined,
                              cust.address,
                            ]
                              .filter(Boolean)
                              .join(" · ") || "ลูกค้าในระบบ"}
                          </p>
                        </div>
                        <span className="text-[11px] font-semibold text-primary shrink-0">
                          {isPicked ? "เลือกแล้ว" : "เลือก"}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Temporary Unlisted Product Photo Section (for stock not yet uploaded to inventory) */}
          <div
            ref={tempPhotoSectionRef}
            className="rounded-xl border border-outline-variant/55 bg-surface-container-low/65 p-3 flex flex-col gap-2.5"
          >
            <input
              ref={tempPhotoInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleAddTempPhotoFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <p className="text-[12.5px] font-bold text-on-surface flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[17px] text-primary">
                    add_a_photo
                  </span>
                  <span>สินค้าชั่วคราวจากรูปภาพ (ยังไม่ได้ลงคลัง)</span>
                </p>
                <p className="text-[11px] text-on-surface-variant">
                  อัปรูปสินค้าที่มีอยู่แล้วเพื่อสั่งลงออเดอร์เหมือนสินค้าในสต็อก (ไม่ตัดยอดคลังจนกว่าจะลงสินค้า)
                </p>
              </div>
              <button
                type="button"
                onClick={() => tempPhotoInputRef.current?.click()}
                disabled={tempPhotoItems.length >= 20}
                className="h-9 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[16px]">
                  add_photo_alternate
                </span>
                <span>+ อัปรูปสินค้าชั่วคราว</span>
              </button>
            </div>

            {tempPhotoItems.length > 0 && (
              <div className="flex flex-col gap-2">
                {tempPhotoItems.map((tItem) => (
                  <div
                    key={tItem.id}
                    className={`rounded-xl border p-2.5 flex flex-col gap-2 bg-surface-container-lowest ${
                      tItem.quantity > 0
                        ? "border-primary/45"
                        : "border-outline-variant/40 opacity-75"
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxImage({
                            src: tItem.uploadedUrl || tItem.previewUrl,
                            title: tItem.name || tItem.sku,
                            subtitle: `สินค้าชั่วคราว (ยังไม่ลงคลัง) · ฿${tItem.unitPriceThb.toLocaleString()}`,
                          })
                        }
                        className="relative w-14 h-14 rounded-lg overflow-hidden shrink-0 border border-outline-variant/40 bg-surface-container cursor-zoom-in"
                        title="แตะเพื่อดูรูปขนาดใหญ่"
                      >
                        <img
                          src={tItem.previewUrl}
                          alt={tItem.name}
                          className="w-full h-full object-cover"
                        />
                      </button>

                      <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                        <input
                          type="text"
                          value={tItem.name}
                          maxLength={120}
                          onChange={(e) =>
                            handleUpdateTempPhotoItem(tItem.id, {
                              name: e.target.value,
                            })
                          }
                          placeholder="ชื่อสินค้า / รุ่น"
                          aria-label="ชื่อสินค้าชั่วคราว"
                          className="sm:col-span-5 h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12.5px] font-semibold text-on-surface focus:outline-none focus:border-primary"
                        />
                        <input
                          type="text"
                          value={tItem.sku}
                          maxLength={40}
                          onChange={(e) =>
                            handleUpdateTempPhotoItem(tItem.id, {
                              sku: e.target.value,
                            })
                          }
                          placeholder="รหัส (ไม่บังคับ)"
                          aria-label="รหัสสินค้าชั่วคราว"
                          className="sm:col-span-4 h-8 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12px] font-mono text-on-surface focus:outline-none focus:border-primary"
                        />
                        <div className="sm:col-span-3 relative flex items-center">
                          <span className="absolute left-2 text-[11px] font-bold text-primary">
                            ฿
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={tItem.unitPriceThb || ""}
                            onChange={(e) =>
                              handleUpdateTempPhotoItem(tItem.id, {
                                unitPriceThb: Math.max(
                                  0,
                                  Number(e.target.value) || 0
                                ),
                              })
                            }
                            placeholder="ราคา/ใบ"
                            aria-label="ราคาขายต่อใบ"
                            className="w-full h-8 pl-5 pr-2 rounded-lg bg-surface-container-low border border-outline-variant/50 text-[12.5px] font-bold text-primary tabular-nums text-right focus:outline-none focus:border-primary"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        aria-label="ลบสินค้าชั่วคราวนี้"
                        onClick={() => handleRemoveTempPhotoItem(tItem.id)}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-surface-container cursor-pointer shrink-0"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          close
                        </span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-outline-variant/25">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <input
                          type="text"
                          value={tItem.colorName}
                          maxLength={32}
                          onChange={(e) => {
                            const val = e.target.value;
                            const preset = PRESET_COLORS.find(
                              (c) => c.name === val.trim()
                            );
                            handleUpdateTempPhotoItem(tItem.id, {
                              colorName: val,
                              colorHex: preset?.hex || tItem.colorHex,
                            });
                          }}
                          placeholder="สี (ไม่บังคับ)"
                          aria-label="สีสินค้าชั่วคราว"
                          className="w-24 h-7 px-2 rounded-md bg-surface-container-low border border-outline-variant/45 text-[11.5px] text-on-surface focus:outline-none focus:border-primary"
                        />
                        {PRESET_COLORS.slice(0, 5).map((c) => {
                          const active = tItem.colorName.trim() === c.name;
                          return (
                            <button
                              key={c.name}
                              type="button"
                              onClick={() =>
                                handleUpdateTempPhotoItem(tItem.id, {
                                  colorName: active ? "" : c.name,
                                  colorHex: c.hex,
                                })
                              }
                              className={`h-7 px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer ${
                                active
                                  ? "bg-primary text-on-primary border-primary"
                                  : "bg-surface-container-low text-on-surface-variant border-outline-variant/40 hover:bg-surface-container"
                              }`}
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0"
                                style={{ backgroundColor: c.hex }}
                              />
                              <span>{c.name}</span>
                            </button>
                          );
                        })}
                        <span className="text-[10.5px] text-on-surface-variant ml-1">
                          {tItem.uploading
                            ? "กำลังอัปโหลดรูป..."
                            : tItem.uploadFailed
                              ? "อัปโหลดรูปล้มเหลว (ลองบันทึกใหม่ได้)"
                              : "พร้อมลงออเดอร์"}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={tItem.quantity <= 0}
                          onClick={() =>
                            handleUpdateTempPhotoItem(tItem.id, {
                              quantity: tItem.quantity - 1,
                            })
                          }
                          className="w-7 h-7 rounded-md bg-surface-container text-on-surface font-bold text-[14px] flex items-center justify-center disabled:opacity-35 cursor-pointer hover:bg-surface-container-high"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min="0"
                          max="999"
                          aria-label={`จำนวน ${tItem.name}`}
                          value={tItem.quantity}
                          onChange={(e) =>
                            handleUpdateTempPhotoItem(tItem.id, {
                              quantity: parseInt(e.target.value, 10) || 0,
                            })
                          }
                          className="w-12 h-7 px-1 text-center rounded-md border bg-primary-fixed/40 border-primary/50 text-primary text-[12px] font-semibold tabular-nums focus:outline-none focus:border-primary"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateTempPhotoItem(tItem.id, {
                              quantity: tItem.quantity + 1,
                            })
                          }
                          className="w-7 h-7 rounded-md bg-primary text-on-primary font-bold text-[14px] flex items-center justify-center cursor-pointer"
                        >
                          +
                        </button>
                        <span className="text-[11px] text-on-surface-variant ml-0.5">
                          ใบ
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Product Search */}
          <div className="flex flex-col gap-2">
            <label className="text-[12px] font-semibold text-on-surface flex items-center justify-between">
              <span>ค้นหาสินค้าและระบุจำนวนแต่ละสี</span>
              <span className="text-[11px] font-normal text-on-surface-variant tabular-nums">
                พบ {filteredProducts.length} รายการ
              </span>
            </label>
            <div className="relative flex items-center bg-white rounded-xl border-2 border-primary/55 hover:border-primary/80 px-3.5 h-11 shadow-[0_2px_10px_rgba(201,77,127,0.12)] focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15 transition-all">
              <span className="material-symbols-outlined text-[20px] text-primary mr-2 shrink-0">
                search
              </span>
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อ, SKU, หมวดหมู่, สี หรือรายละเอียดเพิ่มเติม..."
                className="w-full min-w-0 bg-transparent text-[14px] font-medium text-on-surface placeholder:text-on-surface-variant/85 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="ล้างคำค้นหา"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    close
                  </span>
                </button>
              )}
            </div>

            {/* Product List with Per-Color Quantity Inputs */}
            <div className="flex flex-col gap-2.5 max-h-72 overflow-y-auto pr-0.5">
              {filteredProducts.length === 0 ? (
                <div className="py-6 text-center rounded-xl bg-surface-container-low text-[12px] text-on-surface-variant">
                  ไม่พบสินค้าที่ตรงกับคำค้นหา
                </div>
              ) : (
                pagedProducts.map((prod) => {
                  const colorOptions = getProductColorOptions(prod);
                  const usedQty = getCartQtyForProduct(prod.id);
                  const remainingStock = Math.max(0, prod.stock - usedQty);
                  const previewColor = previewColorByProduct[prod.id];
                  const productDisplayImg = resolveProductDisplayImage(prod);
                  const productHighResImg = resolveProductHighResImage(prod);
                  const previewImg = previewColor?.imageUrl || productDisplayImg.src;
                  const zoomSrc =
                    previewColor?.imageUrl || productHighResImg || previewImg;
                  const isProductOutOfStock = prod.stock <= 0;

                  return (
                    <div
                      key={prod.id}
                      className={`p-3 rounded-xl border flex flex-col gap-2 transition-colors ${
                        isProductOutOfStock
                          ? "bg-surface-container/60 border-outline-variant/30 opacity-75"
                          : usedQty > 0
                            ? "bg-primary-fixed/15 border-primary/40"
                            : "bg-surface-container-low border-outline-variant/30"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (zoomSrc) {
                              setLightboxImage({
                                src: zoomSrc,
                                title: prod.name,
                                subtitle: `${prod.sku} · ฿${prod.sellPriceThb.toLocaleString()}`,
                              });
                            }
                          }}
                          disabled={!zoomSrc}
                          aria-label={`ดูรูปขนาดใหญ่ ${prod.name}`}
                          className={`relative w-14 h-14 rounded-lg overflow-hidden shrink-0 border border-outline-variant/30 bg-surface-container ${
                            zoomSrc ? "cursor-zoom-in active:scale-95 transition-transform" : "cursor-default"
                          }`}
                        >
                          <ResilientImage
                            src={previewImg}
                            fallbackUrls={productDisplayImg.fallbackUrls}
                            alt={prod.name}
                            className={`w-full h-full object-cover ${
                              isProductOutOfStock ? "grayscale opacity-70" : ""
                            }`}
                          />
                        </button>
                        <div className="flex-1 min-w-0">
                          <p className="text-[13px] font-semibold text-on-surface truncate">
                            {prod.name}
                          </p>
                          <p className="text-[11px] text-on-surface-variant truncate">
                            {prod.sku} ·{" "}
                            {isProductOutOfStock ? (
                              <span className="text-error font-semibold">
                                หมดสต็อก
                              </span>
                            ) : (
                              <span>คงเหลือ {remainingStock} ใบ</span>
                            )}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-[13px] font-bold text-primary tabular-nums block">
                            ฿{prod.sellPriceThb.toLocaleString()}
                          </span>
                          {usedQty > 0 && (
                            <span className="text-[10px] font-semibold text-secondary tabular-nums">
                              เลือกแล้ว {usedQty} ใบ
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Per-Color Quantity Controls */}
                      <div className="flex flex-col gap-1.5 pt-1.5 border-t border-outline-variant/25">
                        <span className="text-[10px] font-semibold text-on-surface-variant">
                          ระบุจำนวนแต่ละสี (ใบ):
                        </span>
                        {colorOptions.map((c) => {
                          const qty = getCartQtyForColor(prod.id, c.name);
                          const colorStockLimit =
                            typeof c.stock === "number"
                              ? Math.max(0, c.stock)
                              : Math.max(0, prod.stock);
                          const isColorOutOfStock =
                            isProductOutOfStock || colorStockLimit <= 0;
                          const isQuotaFull =
                            !isColorOutOfStock &&
                            remainingStock <= 0 &&
                            qty === 0;
                          const isInputDisabled =
                            isColorOutOfStock || isQuotaFull;
                          const canIncrement =
                            !isInputDisabled &&
                            remainingStock > 0 &&
                            qty < colorStockLimit;

                          return (
                            <div
                              key={c.name}
                              aria-disabled={isColorOutOfStock}
                              className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border transition-colors ${
                                isColorOutOfStock
                                  ? "bg-surface-container/60 border-outline-variant/25 opacity-60 cursor-not-allowed select-none"
                                  : qty > 0
                                    ? "bg-surface-container-lowest border-primary/45 shadow-xs"
                                    : "bg-surface-container-lowest/70 border-outline-variant/30"
                              }`}
                            >
                              <button
                                type="button"
                                disabled={isColorOutOfStock}
                                onClick={() => {
                                  if (isColorOutOfStock) return;
                                  setPreviewColorByProduct((prev) => ({
                                    ...prev,
                                    [prod.id]: c,
                                  }));
                                }}
                                className={`flex items-center gap-2 min-w-0 text-left ${
                                  isColorOutOfStock
                                    ? "cursor-not-allowed"
                                    : "cursor-pointer"
                                }`}
                              >
                                {c.imageUrl ? (
                                  <ResilientImage
                                    src={c.imageUrl}
                                    fallbackSrc={productDisplayImg.src}
                                    alt={c.name}
                                    className={`w-10 h-10 rounded-lg object-cover border border-black/10 shrink-0 ${
                                      isColorOutOfStock
                                        ? "grayscale opacity-60"
                                        : ""
                                    }`}
                                  />
                                ) : (
                                  <span
                                    className={`w-5 h-5 rounded-full border border-black/15 shrink-0 ${
                                      isColorOutOfStock ? "opacity-50" : ""
                                    }`}
                                    style={{ backgroundColor: c.hex }}
                                  />
                                )}
                                <div className="min-w-0">
                                  <span
                                    className={`text-[12px] font-medium block truncate ${
                                      isColorOutOfStock
                                        ? "text-on-surface-variant line-through"
                                        : "text-on-surface"
                                    }`}
                                  >
                                    สี{c.name}
                                  </span>
                                  {isColorOutOfStock ? (
                                    <span className="text-[10px] font-semibold text-error tabular-nums">
                                      หมดสต็อก (0 ใบ)
                                    </span>
                                  ) : (
                                    typeof c.stock === "number" && (
                                      <span className="text-[10px] text-on-surface-variant tabular-nums">
                                        คลัง {Math.max(0, c.stock - qty)} ใบ
                                      </span>
                                    )
                                  )}
                                </div>
                              </button>

                              {isColorOutOfStock ? (
                                <span className="h-7 px-2.5 rounded-md bg-error-container/85 text-on-error-container border border-error/25 text-[11px] font-semibold flex items-center gap-1 shrink-0">
                                  <span className="material-symbols-outlined text-[14px]">
                                    block
                                  </span>
                                  <span>สีนี้หมด</span>
                                </span>
                              ) : (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={qty <= 0}
                                    onClick={() =>
                                      setColorQuantity(prod, c, qty - 1)
                                    }
                                    className="w-7 h-7 rounded-md bg-surface-container text-on-surface font-bold text-[14px] flex items-center justify-center disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed hover:bg-surface-container-high"
                                  >
                                    -
                                  </button>
                                  <input
                                    type="number"
                                    min="0"
                                    max={colorStockLimit}
                                    disabled={isInputDisabled}
                                    aria-label={`จำนวน ${prod.name} สี${c.name}`}
                                    value={qty}
                                    onChange={(e) =>
                                      setColorQuantity(
                                        prod,
                                        c,
                                        parseInt(e.target.value, 10) || 0
                                      )
                                    }
                                    className={`w-12 h-7 px-1 text-center rounded-md border text-[12px] font-semibold tabular-nums focus:outline-none focus:border-primary disabled:opacity-40 disabled:cursor-not-allowed ${
                                      qty > 0
                                        ? "bg-primary-fixed/40 border-primary/50 text-primary"
                                        : "bg-surface-container-low border-outline-variant/40 text-on-surface"
                                    }`}
                                  />
                                  <button
                                    type="button"
                                    disabled={!canIncrement}
                                    onClick={() =>
                                      setColorQuantity(prod, c, qty + 1)
                                    }
                                    className="w-7 h-7 rounded-md bg-primary text-on-primary font-bold text-[14px] flex items-center justify-center disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                                  >
                                    +
                                  </button>
                                  <span className="text-[11px] text-on-surface-variant ml-0.5">
                                    ใบ
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <PaginationBar
              currentPage={safeProductPage}
              totalItems={filteredProducts.length}
              pageSize={CREATE_ORDER_PRODUCTS_PER_PAGE}
              itemLabel="สินค้า"
              onPageChange={setProductPage}
              compact
            />
          </div>

          {/* Selected Cart Summary */}
          {draftItems.length > 0 && (
            <div className="bg-surface-container-low rounded-xl p-3 border border-primary/25 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-on-surface flex items-center gap-1">
                  <span className="material-symbols-outlined text-[16px] text-primary">
                    shopping_basket
                  </span>
                  <span>
                    สรุปรายการ ({draftItems.length} สี · {draftTotalPieces} ใบ)
                  </span>
                </span>
                <span className="text-[13px] font-bold text-primary tabular-nums">
                  รวม ฿{draftTotal.toLocaleString()}
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                {draftItems.map((item, idx) => {
                  const resolvedImg = resolveOrderItemImage(item, products);
                  return (
                  <div
                    key={`${item.productId}-${item.colorName || idx}`}
                    className="flex items-center justify-between gap-2 bg-surface-container-lowest p-2 rounded-lg border border-outline-variant/30"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ResilientImage
                        src={resolvedImg.src}
                        fallbackSrc={resolvedImg.fallbackSrc}
                        fallbackUrls={resolvedImg.fallbackUrls}
                        alt={item.name}
                        className="w-12 h-12 rounded-lg object-cover bg-surface-container shrink-0 border border-outline-variant/30"
                      />
                      <div className="min-w-0">
                        <p className="text-[12px] font-semibold text-on-surface truncate">
                          {item.name}
                        </p>
                        <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-on-surface-variant">
                          {item.productId.startsWith("temp_") && (
                            <span className="font-semibold text-primary">
                              ชั่วคราว (ยังไม่ลงคลัง)
                            </span>
                          )}
                          {item.colorName && (
                            <span className="inline-flex items-center gap-1">
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-black/15"
                                style={{
                                  backgroundColor: item.colorHex || "#94a3b8",
                                }}
                              />
                              <span>สี{item.colorName}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-2 py-0.5 rounded-md bg-primary-fixed text-on-primary-fixed text-[11px] font-semibold tabular-nums">
                        {item.quantity} ใบ
                      </span>
                      <span className="tabular-nums font-semibold text-[12px] text-primary w-14 text-right">
                        ฿{(item.unitPriceThb * item.quantity).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        aria-label={`ลบ ${item.name} สี${item.colorName || ""}`}
                        onClick={() =>
                          setDraftItems((prev) =>
                            prev.filter((_, i) => i !== idx)
                          )
                        }
                        className="w-6 h-6 rounded-full flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-surface-container cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          close
                        </span>
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-surface-container bg-surface-container-lowest flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 h-11 rounded-xl bg-surface-container text-on-surface font-semibold text-[14px] cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            form="create-order-modal-form"
            disabled={draftItems.length === 0 || submittingOrder}
            className="flex-[1.6] h-11 rounded-xl bg-primary text-on-primary font-semibold text-[14px] flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98] transition-transform disabled:opacity-45 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              {submittingOrder ? "progress_activity" : "check"}
            </span>
            <span>
              {submittingOrder
                ? "กำลังบันทึกและแนบรูป..."
                : draftItems.length > 0
                  ? `สร้างออเดอร์ (${draftTotalPieces} ใบ · ฿${draftTotal.toLocaleString()})`
                  : "ระบุจำนวนสีที่ต้องการสั่ง"}
            </span>
          </button>
        </div>
      </div>
      {lightboxImage && (
        <ImageLightboxModal
          images={[
            {
              url: lightboxImage.src,
              label: lightboxImage.title,
              subtitle: lightboxImage.subtitle,
            },
          ]}
          initialIndex={0}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </div>
  );
}

