import {
  memo,
  ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Order, ProductItem, PublicShopProduct, RoleMode } from "../types";
import { matchesColorSearchQuery } from "../utils/colorTranslation";
import { exportStockAndSalesReportCsv } from "../utils/csvExport";
import { runLocalShopAssistant } from "../utils/localShopAssistant";
import {
  resolveProductDisplayImage,
  resolveProductHighResImage,
} from "../utils/orderItemImage";
import { exportSkuTaggedProductPhoto } from "../utils/skuWatermark";
import { ImageLightboxModal, LightboxImageItem } from "./ImageLightboxModal";
import { ResilientImage } from "./ResilientImage";

const INVENTORY_INITIAL_BATCH = 24;
const INVENTORY_SCROLL_STEP = 24;

type StockFilterMode = "all" | "low" | "normal" | "out";
type SortMode =
  | "default"
  | "stock_asc"
  | "stock_desc"
  | "name_asc"
  | "price_asc"
  | "price_desc";

const INVENTORY_QUICK_FILTER_STORAGE_KEY =
  "denewstock_inventory_quick_filter_v1";

function loadPersistedStockFilter(): StockFilterMode {
  if (typeof window === "undefined") return "all";
  try {
    const saved = window.localStorage.getItem(
      INVENTORY_QUICK_FILTER_STORAGE_KEY
    );
    if (
      saved === "all" ||
      saved === "low" ||
      saved === "out" ||
      saved === "normal"
    ) {
      return saved;
    }
  } catch {
    // Ignore storage read errors
  }
  return "all";
}

interface InventoryViewProps {
  role: RoleMode;
  products: ProductItem[];
  orders: Order[];
  categories: string[];
  initialStockFilter?: "all" | "low";
  onConsumeInitialFilter?: () => void;
  lastSyncedLabel: string;
  onSyncNow: () => void;
  onNotify?: (msg: string, icon?: string) => void;
  onQuickCreateOrderForProduct: (product: ProductItem) => void;
  onOpenStockIn?: (mode?: "single" | "quick_paste") => void;
  onOpenStockHistory?: () => void;
  stockInCount?: number;
  onOpenAddProduct: () => void;
  onAddCategory: (categoryName: string) => void;
  onRenameCategory: (oldName: string, newName: string) => void;
  onMoveProductsCategory: (productIds: string[], targetCategory: string) => void;
  onSelectProduct: (product: ProductItem) => void;
  onDeleteProduct: (productId: string) => void;
  onDeleteCategory: (categoryName: string) => void;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeSkuText(value: string): string {
  return value.toLowerCase().replace(/[\s\-_#]+/g, "");
}

function renderHighlightedText(text: string, query: string): ReactNode {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return text;

  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;

  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="bg-primary-fixed/85 text-on-primary-fixed rounded-xs px-0.5 font-semibold"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export const InventoryView = memo(function InventoryView({
  role,
  products,
  orders,
  categories,
  initialStockFilter,
  onConsumeInitialFilter,
  lastSyncedLabel,
  onSyncNow,
  onNotify,
  onQuickCreateOrderForProduct,
  onOpenStockIn,
  onOpenStockHistory,
  stockInCount = 0,
  onOpenAddProduct,
  onAddCategory,
  onRenameCategory,
  onMoveProductsCategory,
  onSelectProduct,
  onDeleteProduct,
  onDeleteCategory,
}: InventoryViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [visibleCount, setVisibleCount] = useState(INVENTORY_INITIAL_BATCH);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const [stockFilter, setStockFilter] = useState<StockFilterMode>(
    () => initialStockFilter || loadPersistedStockFilter()
  );
  const [selectedCategory, setSelectedCategory] = useState<string>("ทั้งหมด");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [sortMode, setSortMode] = useState<SortMode>("default");
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const filterPopoverRef = useRef<HTMLDivElement | null>(null);
  const [showCategoryMenu, setShowCategoryMenu] = useState(false);
  const [categorySearch, setCategorySearch] = useState("");
  const categoryPopoverRef = useRef<HTMLDivElement | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [renameCategoryDraft, setRenameCategoryDraft] = useState("");

  // Bulk category move states
  const [moveMode, setMoveMode] = useState(false);
  const [selectedMoveIds, setSelectedMoveIds] = useState<string[]>([]);
  const [bulkTargetCategory, setBulkTargetCategory] = useState<string>("");
  const [bulkNewCategoryName, setBulkNewCategoryName] = useState("");
  const [lightboxItems, setLightboxItems] = useState<LightboxImageItem[] | null>(null);
  const [lightboxProduct, setLightboxProduct] = useState<ProductItem | null>(null);
  const [savingSkuPhotoId, setSavingSkuPhotoId] = useState<string | null>(null);

  // Back-office Conversational Search Assistant ("ผู้ช่วยค้นหา")
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantLoading, setAssistantLoading] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<
    Array<{ role: "user" | "assistant"; text: string }>
  >([]);
  const [assistantMatchIds, setAssistantMatchIds] = useState<string[] | null>(null);
  const [assistantFollowUps, setAssistantFollowUps] = useState<string[]>([]);

  const clearInventoryAssistant = () => {
    setAssistantMessages([]);
    setAssistantMatchIds(null);
    setAssistantFollowUps([]);
    setAssistantInput("");
  };

  const askInventoryAssistant = useCallback(
    async (rawQuestion: string) => {
      const q = rawQuestion.trim().slice(0, 300);
      if (!q || products.length === 0 || assistantLoading) return;
      setAssistantOpen(true);
      setAssistantInput("");
      setAssistantLoading(true);
      setAssistantMessages((prev) => [...prev, { role: "user", text: q }]);

      const applyResult = (result: {
        reply: string;
        matchedProductIds: string[];
        followUpSuggestions: string[];
      }) => {
        const replyText = result.reply.trim();
        if (replyText) {
          setAssistantMessages((prev) => [
            ...prev,
            { role: "assistant", text: replyText },
          ]);
        }
        setAssistantMatchIds(result.matchedProductIds);
        setAssistantFollowUps(result.followUpSuggestions.slice(0, 3));
        setSelectedCategory("ทั้งหมด");
        setStockFilter("all");
        if (searchQuery.trim()) setSearchQuery("");
        setVisibleCount(
          Math.max(INVENTORY_INITIAL_BATCH, result.matchedProductIds.length)
        );
      };

      const mappedProducts: PublicShopProduct[] = products.map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        category: p.category,
        stock: p.stock,
        sellPriceThb: p.sellPriceThb,
        colors: p.colors?.map((c) => ({
          name: c.name,
          hex: c.hex,
          stock: c.stock,
          imageUrl: c.imageUrl,
        })),
        searchTags: p.searchTags,
        size: p.size,
        material: p.material,
        usageStyle: p.usageStyle,
        targetGender: p.targetGender,
      }));

      const runFallback = () => {
        applyResult(
          runLocalShopAssistant({
            question: q,
            lang: "th",
            products: mappedProducts,
          })
        );
      };

      try {
        const compactCatalog = products.slice(0, 2000).map((p) => ({
          id: p.id,
          sku: p.sku,
          name: p.name,
          category: p.category,
          stock: p.stock,
          sellPriceThb: p.sellPriceThb,
          colors: (p.colors || []).slice(0, 14).map((c) => ({
            name: c.name,
            stock: typeof c.stock === "number" ? c.stock : undefined,
          })),
          searchTags: p.searchTags || "",
          size: p.size || "",
          material: p.material || "",
          usageStyle: p.usageStyle || "",
          targetGender: p.targetGender || "",
        }));

        const controller =
          typeof AbortController !== "undefined" ? new AbortController() : null;
        const timeoutId = controller
          ? window.setTimeout(() => controller.abort(), 8000)
          : null;

        let res: Response;
        try {
          res = await fetch("/api/public-shop/ask-assistant", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Requested-With": "DenewStock",
            },
            signal: controller?.signal,
            body: JSON.stringify({
              question: q,
              lang: "th",
              history: assistantMessages.slice(-6),
              catalog: compactCatalog,
            }),
          });
        } finally {
          if (timeoutId !== null) window.clearTimeout(timeoutId);
        }

        if (!res.ok) {
          runFallback();
          return;
        }
        const data = (await res.json()) as {
          ok?: boolean;
          reply?: string;
          matchedProductIds?: string[];
          followUpSuggestions?: string[];
        };
        if (!data.ok) {
          runFallback();
          return;
        }
        const aiMatched = Array.isArray(data.matchedProductIds)
          ? data.matchedProductIds.filter(
              (id): id is string => typeof id === "string"
            )
          : [];
        // Merge local recall with AI results (AI ranking first) so ALL related products are always returned
        const localRecall = runLocalShopAssistant({
          question: q,
          lang: "th",
          products: mappedProducts,
        });
        const mergedIds: string[] = [];
        const seenMerged = new Set<string>();
        for (const id of [...aiMatched, ...localRecall.matchedProductIds]) {
          if (!seenMerged.has(id)) {
            seenMerged.add(id);
            mergedIds.push(id);
          }
        }
        const followUps = Array.isArray(data.followUpSuggestions)
          ? data.followUpSuggestions
              .filter(
                (s): s is string => typeof s === "string" && s.trim().length > 0
              )
              .slice(0, 3)
          : [];
        applyResult({
          reply: (data.reply || "").trim() || localRecall.reply,
          matchedProductIds: mergedIds,
          followUpSuggestions:
            followUps.length > 0 ? followUps : localRecall.followUpSuggestions,
        });
      } catch {
        runFallback();
      } finally {
        setAssistantLoading(false);
      }
    },
    [assistantLoading, assistantMessages, products, searchQuery]
  );

  const handleSaveSkuTaggedPhoto = useCallback(
    async (
      product: ProductItem,
      options?: { imageUrl?: string; colorName?: string }
    ) => {
      if (savingSkuPhotoId) return;
      setSavingSkuPhotoId(product.id);
      try {
        const result = await exportSkuTaggedProductPhoto(product, {
          imageUrl: options?.imageUrl,
          colorName: options?.colorName,
        });
        const colorSuffix = options?.colorName ? ` (สี${options.colorName})` : "";
        onNotify?.(
          result === "shared"
            ? `แชร์รูปติดรหัส ${product.sku}${colorSuffix} เรียบร้อย`
            : `บันทึกรูปติดรหัส ${product.sku}${colorSuffix} พร้อมราคาแล้ว`,
          "tag"
        );
      } catch (err) {
        console.warn("[InventoryView] SKU tagged photo export failed:", err);
        onNotify?.(
          "ไม่สามารถสร้างรูปติดรหัสสินค้านี้ได้ ลองเปิดรูปแล้วลองใหม่อีกครั้ง",
          "error"
        );
      } finally {
        setSavingSkuPhotoId(null);
      }
    },
    [onNotify, savingSkuPhotoId]
  );

  const openProductLightbox = (product: ProductItem) => {
    const items: LightboxImageItem[] = [];
    const seen = new Set<string>();
    const pushImg = (
      url: string | undefined,
      label: string,
      subtitle?: string,
      colorName?: string
    ) => {
      const cleaned = typeof url === "string" ? url.trim() : "";
      if (!cleaned || seen.has(cleaned)) return;
      seen.add(cleaned);
      items.push({ url: cleaned, label, subtitle, colorName });
    };
    const subtitle = `SKU: ${product.sku} · ฿${product.sellPriceThb.toLocaleString()} · คงเหลือ ${product.stock} ชิ้น`;
    const primaryHighRes = resolveProductHighResImage(product);
    pushImg(primaryHighRes, product.name, subtitle);
    pushImg(product.imageUrl, product.name, subtitle);
    pushImg(product.image, product.name, subtitle);
    pushImg(product.mediumUrl, product.name, subtitle);
    pushImg(product.thumbUrl, product.name, subtitle);
    if (product.colors) {
      product.colors.forEach((c) => {
        pushImg(
          c.imageUrl,
          `${product.name} — สี${c.name}`,
          `SKU: ${product.sku} · สี${c.name}${typeof c.stock === "number" ? ` (เหลือ ${c.stock})` : ""}`,
          c.name
        );
      });
    }
    if (items.length > 0) {
      setLightboxProduct(product);
      setLightboxItems(items);
    }
  };

  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<
    string | null
  >(null);
  const [confirmDeleteCategory, setConfirmDeleteCategory] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (!showFilterMenu && !showCategoryMenu) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        showFilterMenu &&
        filterPopoverRef.current &&
        !filterPopoverRef.current.contains(target)
      ) {
        setShowFilterMenu(false);
      }
      if (
        showCategoryMenu &&
        categoryPopoverRef.current &&
        !categoryPopoverRef.current.contains(target)
      ) {
        setShowCategoryMenu(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowFilterMenu(false);
        setShowCategoryMenu(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [showFilterMenu, showCategoryMenu]);

  useEffect(() => {
    if (initialStockFilter) {
      setStockFilter(initialStockFilter);
      setSelectedCategory("ทั้งหมด");
      onConsumeInitialFilter?.();
    }
  }, [initialStockFilter, onConsumeInitialFilter]);

  // Persist active stock filter across tab switches and page reloads
  useEffect(() => {
    try {
      window.localStorage.setItem(
        INVENTORY_QUICK_FILTER_STORAGE_KEY,
        stockFilter
      );
    } catch {
      // Ignore storage write errors
    }
  }, [stockFilter]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const totalUnits = useMemo(
    () => products.reduce((sum, p) => sum + p.stock, 0),
    [products]
  );

  const totalCostValueThb = useMemo(
    () => products.reduce((sum, p) => sum + p.stock * p.landedCostThb, 0),
    [products]
  );

  const totalRetailValueThb = useMemo(
    () => products.reduce((sum, p) => sum + p.stock * p.sellPriceThb, 0),
    [products]
  );

  const lowStockItems = useMemo(
    () =>
      products
        .filter(
          (p) => p.stock < p.lowThreshold && p.restockStatus !== "no_restock"
        )
        .sort((a, b) => {
          const ratioA = a.lowThreshold > 0 ? a.stock / a.lowThreshold : 0;
          const ratioB = b.lowThreshold > 0 ? b.stock / b.lowThreshold : 0;
          return ratioA - ratioB;
        }),
    [products]
  );

  const outOfStockItems = useMemo(
    () => products.filter((p) => p.stock <= 0),
    [products]
  );

  const normalStockItems = useMemo(
    () => products.filter((p) => p.stock >= p.lowThreshold),
    [products]
  );

  const allCategories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of categories) {
      const clean = raw.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    }
    for (const p of products) {
      const clean = p.category.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        list.push(clean);
      }
    }
    return list;
  }, [categories, products]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    products.forEach((p) => {
      const key = p.category.trim();
      map.set(key, (map.get(key) ?? 0) + 1);
    });
    return map;
  }, [products]);

  // Scope products strictly to the selected category first so every count & view shows ONLY that category
  const categoryScopedProducts = useMemo(() => {
    if (selectedCategory === "ทั้งหมด") return products;
    const target = selectedCategory.trim();
    return products.filter((p) => p.category.trim() === target);
  }, [products, selectedCategory]);

  const scopedLowCount = useMemo(
    () =>
      categoryScopedProducts.filter(
        (p) => p.stock < p.lowThreshold && p.restockStatus !== "no_restock"
      ).length,
    [categoryScopedProducts]
  );
  const scopedNormalCount = useMemo(
    () => categoryScopedProducts.filter((p) => p.stock >= p.lowThreshold).length,
    [categoryScopedProducts]
  );
  const scopedOutCount = useMemo(
    () => categoryScopedProducts.filter((p) => p.stock <= 0).length,
    [categoryScopedProducts]
  );

  const activeFilterCount =
    (stockFilter !== "all" ? 1 : 0) + (sortMode !== "default" ? 1 : 0);

  const filteredProducts = useMemo(() => {
    const trimmed = deferredSearchQuery.trim().toLowerCase();
    const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
    const normalizedQuery = normalizeSkuText(trimmed);

    // When Search Assistant has ranked matches, present them in relevance order across all categories
    if (assistantMatchIds !== null) {
      const byId = new Map(products.map((p) => [p.id, p]));
      const ranked: ProductItem[] = [];
      for (const id of assistantMatchIds) {
        const p = byId.get(id);
        if (!p) continue;
        if (
          selectedCategory !== "ทั้งหมด" &&
          p.category.trim() !== selectedCategory.trim()
        ) {
          continue;
        }
        const matchesStock =
          stockFilter === "all"
            ? true
            : stockFilter === "low"
              ? p.stock < p.lowThreshold && p.restockStatus !== "no_restock"
              : stockFilter === "out"
                ? p.stock <= 0
                : p.stock >= p.lowThreshold;
        if (!matchesStock) continue;
        if (tokens.length > 0) {
          const nameLower = p.name.toLowerCase();
          const skuLower = p.sku.toLowerCase();
          const normalizedSku = normalizeSkuText(p.sku);
          const categoryLower = p.category.toLowerCase();
          const tagsLower = (p.searchTags || "").toLowerCase();
          const specsLower = [p.size, p.material, p.usageStyle, p.targetGender]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          const matchesText =
            (normalizedQuery.length > 0 && normalizedSku.includes(normalizedQuery)) ||
            tokens.every(
              (token) =>
                nameLower.includes(token) ||
                skuLower.includes(token) ||
                categoryLower.includes(token) ||
                tagsLower.includes(token) ||
                specsLower.includes(token) ||
                (p.colors ?? []).some((c) => matchesColorSearchQuery(c.name, token))
            );
          if (!matchesText) continue;
        }
        ranked.push(p);
      }
      return ranked;
    }

    const list = categoryScopedProducts.filter((p) => {
      const nameLower = p.name.toLowerCase();
      const skuLower = p.sku.toLowerCase();
      const normalizedSku = normalizeSkuText(p.sku);
      const categoryLower = p.category.toLowerCase();
      const tagsLower = (p.searchTags || "").toLowerCase();
      const specsLower = [p.size, p.material, p.usageStyle, p.targetGender]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const addedByLower = (p.addedBy || "").toLowerCase();

      const matchesSearch =
        tokens.length === 0 ||
        (normalizedQuery.length > 0 && normalizedSku.includes(normalizedQuery)) ||
        tokens.every((token) => {
          const normalizedToken = normalizeSkuText(token);
          return (
            nameLower.includes(token) ||
            skuLower.includes(token) ||
            (normalizedToken.length > 0 &&
              normalizedSku.includes(normalizedToken)) ||
            categoryLower.includes(token) ||
            tagsLower.includes(token) ||
            specsLower.includes(token) ||
            addedByLower.includes(token) ||
            (p.colors ?? []).some((c) => matchesColorSearchQuery(c.name, token))
          );
        });

      const matchesStock =
        stockFilter === "all"
          ? true
          : stockFilter === "low"
            ? p.stock < p.lowThreshold && p.restockStatus !== "no_restock"
            : stockFilter === "out"
              ? p.stock <= 0
              : p.stock >= p.lowThreshold;

      return matchesSearch && matchesStock;
    });

    if (sortMode === "default") return list;

    return [...list].sort((a, b) => {
      switch (sortMode) {
        case "stock_asc":
          return a.stock - b.stock;
        case "stock_desc":
          return b.stock - a.stock;
        case "name_asc":
          return a.name.localeCompare(b.name, "th");
        case "price_asc":
          return a.sellPriceThb - b.sellPriceThb;
        case "price_desc":
          return b.sellPriceThb - a.sellPriceThb;
        default:
          return 0;
      }
    });
  }, [
    products,
    categoryScopedProducts,
    selectedCategory,
    deferredSearchQuery,
    stockFilter,
    sortMode,
    assistantMatchIds,
  ]);

  useEffect(() => {
    setVisibleCount(
      assistantMatchIds !== null
        ? Math.max(INVENTORY_INITIAL_BATCH, assistantMatchIds.length)
        : INVENTORY_INITIAL_BATCH
    );
  }, [deferredSearchQuery, selectedCategory, stockFilter, sortMode, assistantMatchIds]);

  const hasMoreProducts = visibleCount < filteredProducts.length;
  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleCount),
    [filteredProducts, visibleCount]
  );

  useEffect(() => {
    if (!hasMoreProducts) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisibleCount(filteredProducts.length);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) =>
            Math.min(prev + INVENTORY_SCROLL_STEP, filteredProducts.length)
          );
        }
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreProducts, filteredProducts.length, viewMode]);

  const selectedMoveIdSet = useMemo(
    () => new Set(selectedMoveIds),
    [selectedMoveIds]
  );

  const filteredCategoryMenuOptions = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    if (!q) return allCategories;
    return allCategories.filter((cat) => cat.toLowerCase().includes(q));
  }, [allCategories, categorySearch]);

  const quickFilterIconMeta = (() => {
    if (stockFilter === "low") {
      return {
        label: `สินค้าต่ำ (${scopedLowCount})`,
        icon: "warning",
        badgeCount: scopedLowCount,
        buttonClass:
          "bg-[#fff4cc] border-[#e6be4c] text-[#8a5300] hover:bg-[#ffebaa]",
      };
    }
    if (stockFilter === "out") {
      return {
        label: `สินค้าหมด (${scopedOutCount})`,
        icon: "error",
        badgeCount: scopedOutCount,
        buttonClass:
          "bg-error-container border-error/45 text-error hover:bg-[#ffd5df]",
      };
    }
    if (stockFilter === "normal" || sortMode !== "default") {
      return {
        label: "กำลังใช้ตัวกรอง",
        icon: "tune",
        badgeCount: activeFilterCount,
        buttonClass:
          "bg-primary-fixed/75 border-primary/50 text-primary hover:bg-primary-fixed",
      };
    }
    return {
      label: "ตัวกรองด่วน (ทั้งหมด / สินค้าต่ำ / สินค้าหมด)",
      icon: "tune",
      badgeCount: 0,
      buttonClass:
        "bg-surface-container-low border-outline-variant/55 text-on-surface-variant hover:text-primary hover:border-primary/45 hover:bg-surface-container",
    };
  })();

  const handleSyncClick = () => {
    setSyncing(true);
    onSyncNow();
    setTimeout(() => setSyncing(false), 600);
  };

  const handleExportStockReportCsv = () => {
    const result = exportStockAndSalesReportCsv(products, orders);
    onNotify?.(
      `ดาวน์โหลดรายงานสต็อกและประวัติการขายแล้ว (สินค้า ${result.productCount} รุ่น, ออเดอร์ ${result.orderCount} รายการ)`,
      "download"
    );
  };

  const handleAddCategorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCategoryName.trim();
    if (!clean) return;
    onAddCategory(clean);
    setNewCategoryName("");
    setShowAddCategory(false);
  };

  const handleRenameCategorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory) return;
    const cleanNew = renameCategoryDraft.trim();
    if (!cleanNew || cleanNew === editingCategory) {
      setEditingCategory(null);
      setRenameCategoryDraft("");
      return;
    }
    if (selectedCategory === editingCategory) {
      setSelectedCategory(cleanNew);
    }
    onRenameCategory(editingCategory, cleanNew);
    setEditingCategory(null);
    setRenameCategoryDraft("");
  };

  const toggleSelectMoveId = (productId: string) => {
    setSelectedMoveIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  const handleBulkMoveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedMoveIds.length === 0) return;
    const target =
      bulkTargetCategory === "__new__"
        ? bulkNewCategoryName.trim()
        : bulkTargetCategory.trim();
    if (!target) return;
    onMoveProductsCategory(selectedMoveIds, target);
    setSelectedMoveIds([]);
    setBulkNewCategoryName("");
    setMoveMode(false);
  };

  return (
    <div className="flex flex-col w-full gap-3.5 pb-24">

      {/* Inventory / Stock-In History Sub-Navigation Switcher */}
      {onOpenStockHistory && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="inline-flex items-center bg-surface-container/85 p-1 rounded-xl border border-outline-variant/40">
            <button
              type="button"
              aria-current="page"
              className="h-9 px-3.5 rounded-lg bg-surface-container-lowest text-primary shadow-xs text-[13px] font-bold flex items-center gap-1.5 cursor-default"
            >
              <span className="material-symbols-outlined text-[17px] material-symbols-filled">
                inventory_2
              </span>
              <span>คลังสินค้าปัจจุบัน</span>
            </button>
            <button
              type="button"
              onClick={onOpenStockHistory}
              className="h-9 px-3.5 rounded-lg text-[13px] font-semibold text-on-surface-variant hover:text-primary flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">
                history
              </span>
              <span>ประวัติการรับเข้าสต็อก</span>
              {stockInCount > 0 && (
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-primary-fixed text-on-primary-fixed text-[11px] font-bold flex items-center justify-center tabular-nums">
                  {stockInCount}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Page Header & Primary Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h1 className="text-[20px] font-bold text-on-surface tracking-tight truncate">
              คลังสินค้า (Inventory)
            </h1>
            <button
              type="button"
              onClick={handleSyncClick}
              aria-label="ซิงค์ข้อมูลล่าสุด"
              title={`ซิงค์ข้อมูลล่าสุด (${lastSyncedLabel})`}
              className="w-7 h-7 rounded-lg hover:bg-surface-container text-on-surface-variant hover:text-primary inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors active:scale-95"
            >
              <span
                className={`material-symbols-outlined text-[17px] ${
                  syncing ? "animate-spin text-primary" : ""
                }`}
              >
                sync
              </span>
            </button>
          </div>
          <p className="text-[12px] text-on-surface-variant tabular-nums mt-0.5">
            {role === "owner"
              ? `จัดการสต็อกกระเป๋า ต้นทุน และหมวดหมู่ทั้งหมด · บันทึกล่าสุด ${lastSyncedLabel}`
              : `ตรวจเช็กสต็อกสินค้า สีคงเหลือ และส่งคำขอปรับสต็อกได้ทันที · อัปเดต ${lastSyncedLabel}`}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onOpenAddProduct}
            className="flex-1 sm:flex-initial h-10 px-3.5 rounded-xl bg-[#e3f3ff] border border-[#92c9fa] text-[#1755a3] hover:bg-[#d1ebff] text-[13px] font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[18px]">
              add
            </span>
            <span>เพิ่มสินค้าใหม่</span>
          </button>

          {role === "owner" && (
            <button
              type="button"
              onClick={handleExportStockReportCsv}
              className="flex-1 sm:flex-initial h-10 px-3.5 rounded-xl bg-surface-container-lowest border border-outline-variant/50 text-on-surface hover:bg-surface-container-low text-[13px] font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px] text-secondary">
                download
              </span>
              <span>รายงานสต็อก (CSV)</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Warehouse KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        <div
          title={`รายการสินค้าทั้งหมด ${products.length.toLocaleString()} รุ่น · ${categories.length} หมวดหมู่`}
          className="bg-[#e8f5ff] border border-[#9fd0ff] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 min-w-0"
        >
          <span className="text-[11px] font-semibold text-[#1d5ba6] truncate">
            สินค้าทั้งหมด
          </span>
          <span className="text-[13.5px] font-bold text-[#134685] tabular-nums whitespace-nowrap shrink-0">
            {products.length.toLocaleString()}
            <span className="text-[10.5px] font-normal text-[#1d5ba6] ml-0.5">
              รุ่น
            </span>
          </span>
        </div>

        <div
          title={`จำนวนสต็อกรวม ${totalUnits.toLocaleString()} ชิ้น · สต็อกปกติ ${normalStockItems.length} รายการ`}
          className="bg-[#fff0e0] border border-[#f7bc86] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 min-w-0"
        >
          <span className="text-[11px] font-semibold text-[#994000] truncate">
            สต็อกรวม
          </span>
          <span className="text-[13.5px] font-bold text-[#a84600] tabular-nums whitespace-nowrap shrink-0">
            {totalUnits.toLocaleString()}
            <span className="text-[10.5px] font-normal text-[#994000] ml-0.5">
              ชิ้น
            </span>
          </span>
        </div>

        <button
          type="button"
          title={
            outOfStockItems.length > 0
              ? `สินค้าหมด ${outOfStockItems.length} รายการ · กดเพื่อกรอง`
              : lowStockItems.length > 0
                ? "ต่ำกว่าจุดแจ้งเตือน · กดเพื่อกรอง"
                : "ไม่มีรายการใกล้หมด"
          }
          onClick={() => {
            setStockFilter((prev) => (prev === "low" ? "all" : "low"));
          }}
          className={`rounded-lg px-2.5 py-1.5 border transition-colors cursor-pointer flex items-center justify-between gap-1.5 min-w-0 ${
            stockFilter === "low"
              ? "bg-[#ffef9e] border-[#d9a61e] ring-1 ring-[#d9a61e]"
              : "bg-[#fff9d4] border-[#edd066] hover:bg-[#fff2b3]"
          }`}
        >
          <span className="text-[11px] font-semibold text-[#7a4b00] truncate">
            ต้องเติม
          </span>
          <span
            className={`text-[13.5px] font-bold tabular-nums whitespace-nowrap shrink-0 ${
              lowStockItems.length > 0 ? "text-error" : "text-[#855500]"
            }`}
          >
            {lowStockItems.length.toLocaleString()}
            <span className="text-[10.5px] font-normal text-[#7a4b00] ml-0.5">
              รายการ
            </span>
          </span>
        </button>

        {role === "owner" ? (
          <div
            title={`มูลค่าสต็อกคงเหลือ (ทุน) ฿${Math.round(totalCostValueThb).toLocaleString()} · มูลค่าขายปลีก ฿${Math.round(totalRetailValueThb).toLocaleString()}`}
            className="bg-[#e5faee] border border-[#8ee0b5] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 min-w-0"
          >
            <span className="text-[11px] font-semibold text-[#156945] truncate">
              มูลค่าทุน
            </span>
            <span className="text-[13.5px] font-bold text-[#105c3b] tabular-nums whitespace-nowrap shrink-0">
              ฿{Math.round(totalCostValueThb).toLocaleString()}
            </span>
          </div>
        ) : (
          <div
            title="ส่งคำขอปรับสต็อกให้เจ้าของร้านอนุมัติในระบบ"
            className="bg-[#e5faee] border border-[#8ee0b5] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-1.5 min-w-0"
          >
            <span className="text-[11px] font-semibold text-[#156945] truncate">
              ปรับสต็อก
            </span>
            <span className="text-[12px] font-bold text-[#105c3b] whitespace-nowrap shrink-0">
              ขออนุมัติ
            </span>
          </div>
        )}
      </div>

      {/* Sticky Long Search Bar + Icon Quick Filter + Compact Category Dropdown Tab (directly above product results) */}
      <div className="sticky top-[calc(3.68rem+env(safe-area-inset-top,0px))] md:top-[6.8rem] xl:top-[4.25rem] z-30 flex flex-col gap-2 bg-white border border-outline-variant/55 rounded-xl p-2.5 shadow-xs">
        {/* Row 1: Full-Width Long Search Input + Icon-Only Quick Filter Popover */}
        <div className="flex items-center gap-2">
          <div
            role="search"
            aria-label="ค้นหาสินค้าด้วยชื่อหรือรหัส SKU"
            className="relative flex-1 min-w-0 flex items-center bg-white border-2 border-primary/55 hover:border-primary/80 rounded-xl px-3.5 h-11 shadow-[0_2px_10px_rgba(201,77,127,0.12)] transition-all focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15"
          >
            <span className="material-symbols-outlined text-[20px] mr-2 shrink-0 text-primary">
              search
            </span>
            <input
              ref={searchInputRef}
              type="text"
              role="searchbox"
              aria-label="ค้นหาสินค้าด้วยชื่อหรือรหัส SKU"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && searchQuery) {
                  e.preventDefault();
                  setSearchQuery("");
                }
              }}
              placeholder="ค้นหาชื่อ รหัส SKU หมวดหมู่ สี ขนาด วัสดุ หรือรายละเอียดเพิ่มเติม..."
              className="w-full min-w-0 bg-transparent text-on-surface placeholder:text-on-surface-variant/85 text-[14px] font-medium focus:outline-none"
            />
            {searchQuery.trim() ? (
              <div className="flex items-center gap-1.5 shrink-0 ml-2">
                <span className="text-[11px] font-semibold text-primary tabular-nums whitespace-nowrap">
                  พบ {filteredProducts.length}
                </span>
                <button
                  type="button"
                  aria-label="ล้างคำค้นหา"
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px]">
                    close
                  </span>
                </button>
              </div>
            ) : (
              <kbd
                title="กดปุ่ม / เพื่อค้นหาทันที"
                className="hidden sm:inline-flex items-center justify-center h-6 min-w-6 px-1.5 ml-2 rounded-md border border-outline-variant/50 bg-surface-container-lowest text-[11px] font-semibold text-on-surface-variant shrink-0"
              >
                /
              </kbd>
            )}
          </div>

          {/* Search Assistant Toggle Button right next to Search Bar */}
          <button
            type="button"
            onClick={() => {
              setShowFilterMenu(false);
              setShowCategoryMenu(false);
              setAssistantOpen((prev) => !prev);
            }}
            title="ผู้ช่วยค้นหาสินค้า (พิมพ์ถามจากคำที่ลูกค้าถาม เช่น เป้ได้สะพายได้, หนังลิ้นจี่, งบ 250)"
            className={`h-11 px-2.5 sm:px-3.5 rounded-xl border text-[12px] sm:text-[12.5px] font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors active:scale-95 ${
              assistantOpen || assistantMatchIds !== null
                ? "bg-primary text-on-primary border-primary shadow-xs"
                : "bg-primary-fixed/70 hover:bg-primary-fixed border-primary/45 text-on-primary-fixed"
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">
              auto_awesome
            </span>
            <span className="hidden sm:inline">ผู้ช่วยค้นหา</span>
            {assistantMatchIds !== null && (
              <span className="px-1.5 py-0.5 rounded-md bg-white/25 text-[10px] font-extrabold tabular-nums">
                {assistantMatchIds.length}
              </span>
            )}
          </button>

          {/* Icon-Only Quick Filter & Sort Button */}
          <div className="relative shrink-0" ref={filterPopoverRef}>
            <button
              type="button"
              aria-expanded={showFilterMenu}
              aria-label={quickFilterIconMeta.label}
              title={quickFilterIconMeta.label}
              onClick={() => {
                setShowCategoryMenu(false);
                setShowFilterMenu((prev) => !prev);
              }}
              className={`relative h-11 w-11 rounded-xl border flex items-center justify-center transition-colors active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${quickFilterIconMeta.buttonClass}`}
            >
              <span className="material-symbols-outlined text-[20px]">
                {quickFilterIconMeta.icon}
              </span>
              {(stockFilter !== "all" || sortMode !== "default") && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-primary text-on-primary text-[9.5px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                  {stockFilter === "low"
                    ? scopedLowCount
                    : stockFilter === "out"
                      ? scopedOutCount
                      : activeFilterCount}
                </span>
              )}
            </button>

            {showFilterMenu && (
              <div className="absolute right-0 top-11 w-68 max-w-[calc(100vw-2rem)] bg-surface-container-lowest border border-outline-variant/60 rounded-xl shadow-md p-3 z-40 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-surface-container">
                  <span className="text-[12px] font-bold text-on-surface flex items-center gap-1">
                    <span className="material-symbols-outlined text-[15px] text-primary">
                      filter_list
                    </span>
                    <span>ตัวเลือกการดู &amp; จัดเรียง</span>
                  </span>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setStockFilter("all");
                        setSortMode("default");
                        setShowFilterMenu(false);
                      }}
                      className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                    >
                      ล้างค่า
                    </button>
                  )}
                </div>

                {/* Stock Status View Options */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-semibold text-on-surface-variant">
                    ตัวเลือกการดูสต็อก
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        {
                          id: "all",
                          label: `ทั้งหมด (${categoryScopedProducts.length})`,
                          icon: "inventory_2",
                        },
                        {
                          id: "low",
                          label: `สินค้าต่ำ (${scopedLowCount})`,
                          icon: "warning",
                        },
                        {
                          id: "out",
                          label: `สินค้าหมด (${scopedOutCount})`,
                          icon: "error",
                        },
                        {
                          id: "normal",
                          label: `สต็อกปกติ (${scopedNormalCount})`,
                          icon: "check_circle",
                        },
                      ] as { id: StockFilterMode; label: string; icon: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setStockFilter(opt.id);
                          setShowFilterMenu(false);
                        }}
                        className={`h-8 px-2 rounded-lg text-[11px] font-medium text-left flex items-center gap-1.5 truncate transition-colors cursor-pointer tabular-nums ${
                          stockFilter === opt.id
                            ? "bg-primary text-on-primary font-semibold"
                            : "bg-surface-container-low text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px] shrink-0">
                          {opt.icon}
                        </span>
                        <span className="truncate">{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sort Order */}
                <div className="flex flex-col gap-1.5 pt-1 border-t border-surface-container">
                  <span className="text-[11px] font-semibold text-on-surface-variant">
                    จัดเรียงรายการ
                  </span>
                  <div className="flex flex-col gap-1">
                    {(
                      [
                        { id: "default", label: "ค่าเริ่มต้น (ไม่จัดเรียง)" },
                        { id: "stock_asc", label: "สต็อกน้อย → มาก" },
                        { id: "stock_desc", label: "สต็อกมาก → น้อย" },
                        { id: "name_asc", label: "ชื่อสินค้า ก–ฮ" },
                        { id: "price_asc", label: "ราคาขายต่ำ → สูง" },
                        { id: "price_desc", label: "ราคาขายสูง → ต่ำ" },
                      ] as { id: SortMode; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setSortMode(opt.id);
                          setShowFilterMenu(false);
                        }}
                        className={`h-8 px-2.5 rounded-lg text-[11.5px] text-left flex items-center justify-between transition-colors cursor-pointer ${
                          sortMode === opt.id
                            ? "bg-primary-fixed/75 text-on-primary-fixed font-semibold"
                            : "text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
                        }`}
                      >
                        <span>{opt.label}</span>
                        {sortMode === opt.id && (
                          <span className="material-symbols-outlined text-[15px] text-primary">
                            check
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Compact Active Assistant Banner when panel collapsed */}
        {!assistantOpen && assistantMatchIds !== null && (
          <div className="rounded-lg bg-[#fff7fb] border border-primary/35 px-2.5 py-1.5 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-[11.5px] text-on-surface font-semibold min-w-0">
              <span className="material-symbols-outlined text-[15px] text-primary shrink-0">
                auto_awesome
              </span>
              <span className="truncate">
                กำลังแสดงผลจากผู้ช่วยค้นหา ({filteredProducts.length} รุ่น)
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setAssistantOpen(true)}
                className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
              >
                ถามต่อ
              </button>
              <button
                type="button"
                onClick={clearInventoryAssistant}
                className="text-[11px] font-semibold text-on-surface-variant hover:text-error cursor-pointer"
              >
                ล้างผล
              </button>
            </div>
          </div>
        )}

        {/* Row 2: Slim Single-Line Category Tabs (All vs Pick Category Dropdown) + Compact Actions */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {/* Simple 2-Tab Bar: ทั้งหมด | หมวดหมู่ (Dropdown) */}
            <div className="inline-flex items-center rounded-lg bg-surface-container/85 p-0.5 border border-outline-variant/35 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory("ทั้งหมด");
                  setShowCategoryMenu(false);
                }}
                className={`h-7 px-2.5 rounded-md text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                  selectedCategory === "ทั้งหมด"
                    ? "bg-surface-container-lowest text-primary shadow-2xs"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                ทั้งหมด ({products.length})
              </button>

              <div className="relative" ref={categoryPopoverRef}>
                <button
                  type="button"
                  aria-expanded={showCategoryMenu}
                  aria-haspopup="listbox"
                  onClick={() => {
                    setShowFilterMenu(false);
                    setShowCategoryMenu((prev) => !prev);
                  }}
                  className={`h-7 px-2.5 rounded-md text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap tabular-nums max-w-[180px] sm:max-w-[260px] ${
                    selectedCategory !== "ทั้งหมด" || showCategoryMenu
                      ? "bg-surface-container-lowest text-primary shadow-2xs"
                      : "text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  <span className="truncate">
                    {selectedCategory === "ทั้งหมด"
                      ? `หมวดหมู่ (${allCategories.length})`
                      : `${selectedCategory} (${categoryCounts.get(selectedCategory) ?? 0})`}
                  </span>
                  <span className="material-symbols-outlined text-[15px] shrink-0">
                    {showCategoryMenu ? "expand_less" : "expand_more"}
                  </span>
                </button>

                {showCategoryMenu && (
                  <div className="absolute left-0 top-9 w-72 max-w-[calc(100vw-2rem)] bg-surface-container-lowest border border-outline-variant/60 rounded-xl shadow-md p-2 z-40 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5 pb-1 border-b border-surface-container">
                      <span className="text-[11.5px] font-bold text-on-surface">
                        เลือกหมวดสินค้า ({allCategories.length} หมวด)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowCategoryMenu(false);
                          setEditingCategory(null);
                          setShowAddCategory(true);
                        }}
                        className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          add
                        </span>
                        <span>เพิ่มหมวด</span>
                      </button>
                    </div>

                    {allCategories.length > 5 && (
                      <div className="relative">
                        <input
                          type="text"
                          value={categorySearch}
                          onChange={(e) => setCategorySearch(e.target.value)}
                          placeholder="ค้นหาชื่อหมวดหมู่..."
                          className="w-full h-8 pl-7 pr-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[12px] text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary"
                        />
                        <span className="material-symbols-outlined text-[15px] text-on-surface-variant absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none">
                          search
                        </span>
                      </div>
                    )}

                    <div className="max-h-60 overflow-y-auto flex flex-col gap-0.5 pr-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategory("ทั้งหมด");
                          setShowCategoryMenu(false);
                          setCategorySearch("");
                        }}
                        className={`w-full px-2.5 py-2 rounded-lg text-[12px] flex items-center justify-between gap-2 transition-colors cursor-pointer tabular-nums ${
                          selectedCategory === "ทั้งหมด"
                            ? "bg-primary-fixed/75 text-on-primary-fixed font-bold"
                            : "text-on-surface hover:bg-surface-container-low font-medium"
                        }`}
                      >
                        <span className="truncate">สินค้าทั้งหมด</span>
                        <span className="text-[11px] opacity-75 shrink-0">
                          {products.length}
                        </span>
                      </button>

                      {filteredCategoryMenuOptions.length === 0 ? (
                        <p className="text-[11.5px] text-on-surface-variant text-center py-4">
                          ไม่พบหมวดหมู่ที่ค้นหา
                        </p>
                      ) : (
                        filteredCategoryMenuOptions.map((cat) => {
                          const active = selectedCategory === cat;
                          const count = categoryCounts.get(cat) ?? 0;
                          const canDeleteCat =
                            role === "owner" &&
                            categories.includes(cat) &&
                            categories.length > 1;
                          return (
                            <div
                              key={cat}
                              className={`flex items-center rounded-lg transition-colors ${
                                active
                                  ? "bg-primary-fixed/75 text-on-primary-fixed"
                                  : "text-on-surface hover:bg-surface-container-low"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedCategory(cat);
                                  setShowCategoryMenu(false);
                                  setCategorySearch("");
                                }}
                                className="flex-1 min-w-0 px-2.5 py-1.5 text-[12px] text-left flex items-center justify-between gap-2 cursor-pointer tabular-nums"
                              >
                                <span
                                  className={`truncate ${
                                    active ? "font-bold" : "font-medium"
                                  }`}
                                >
                                  {cat}
                                </span>
                                <span className="text-[11px] opacity-70 shrink-0">
                                  {count}
                                </span>
                              </button>
                              <button
                                type="button"
                                aria-label={`แก้ไขชื่อหมวดหมู่ ${cat}`}
                                title={`แก้ไขชื่อหมวด "${cat}"`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowCategoryMenu(false);
                                  setShowAddCategory(false);
                                  setConfirmDeleteCategory(null);
                                  setEditingCategory(cat);
                                  setRenameCategoryDraft(cat);
                                }}
                                className="w-6 h-6 rounded-md flex items-center justify-center text-on-surface-variant hover:text-primary hover:bg-primary/10 cursor-pointer shrink-0"
                              >
                                <span className="material-symbols-outlined text-[13px]">
                                  edit
                                </span>
                              </button>
                              {canDeleteCat && (
                                <button
                                  type="button"
                                  aria-label={`ลบหมวดหมู่ ${cat}`}
                                  title={`ลบหมวด "${cat}"`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShowCategoryMenu(false);
                                    setEditingCategory(null);
                                    setConfirmDeleteCategory(cat);
                                  }}
                                  className="w-6 h-6 mr-1 rounded-md flex items-center justify-center text-on-surface-variant hover:text-error hover:bg-error-container cursor-pointer shrink-0"
                                >
                                  <span className="material-symbols-outlined text-[13px]">
                                    close
                                  </span>
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {selectedCategory !== "ทั้งหมด" && (
              <button
                type="button"
                onClick={() => setSelectedCategory("ทั้งหมด")}
                title="กลับไปแสดงสินค้าทั้งหมด"
                aria-label="ล้างตัวกรองหมวดหมู่"
                className="w-7 h-7 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface-container flex items-center justify-center cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">
                  close
                </span>
              </button>
            )}
          </div>

          {/* Right Side: Compact Move Mode Toggle + Icon Grid/Table Switcher */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMoveMode((prev) => {
                  const next = !prev;
                  if (next) {
                    const defaultCat =
                      allCategories.find((c) => c !== selectedCategory) ||
                      allCategories[0] ||
                      "";
                    setBulkTargetCategory(defaultCat);
                    setBulkNewCategoryName("");
                  } else {
                    setSelectedMoveIds([]);
                  }
                  return next;
                });
              }}
              title={moveMode ? "ปิดโหมดย้ายหมวด" : "ย้ายหมวดสินค้า"}
              className={`h-8 px-2 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
                moveMode
                  ? "bg-primary text-on-primary border-primary shadow-2xs"
                  : "bg-surface-container-low border-outline-variant/45 text-on-surface-variant hover:text-primary hover:border-primary/45"
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">
                {moveMode ? "close" : "drive_file_move"}
              </span>
              <span className="hidden sm:inline">
                {moveMode ? "ปิดย้ายหมวด" : "ย้ายหมวด"}
              </span>
            </button>

            <div className="inline-flex items-center rounded-lg bg-surface-container p-0.5 h-8">
              <button
                type="button"
                aria-label="มุมมองการ์ด"
                title="มุมมองการ์ด"
                onClick={() => setViewMode("grid")}
                className={`h-7 w-7 sm:w-auto sm:px-2 rounded-md text-[11.5px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === "grid"
                    ? "bg-surface-container-lowest text-primary shadow-2xs"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">
                  grid_view
                </span>
                <span className="hidden md:inline">การ์ด</span>
              </button>
              <button
                type="button"
                aria-label="มุมมองตารางคลัง"
                title="มุมมองตารางคลัง"
                onClick={() => setViewMode("table")}
                className={`h-7 w-7 sm:w-auto sm:px-2 rounded-md text-[11.5px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === "table"
                    ? "bg-surface-container-lowest text-primary shadow-2xs"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">
                  table_rows
                </span>
                <span className="hidden md:inline">ตาราง</span>
              </button>
            </div>
          </div>
        </div>

        {/* Inline Add Category Form (only when opened) */}
        {showAddCategory && (
          <form
            onSubmit={handleAddCategorySubmit}
            className="flex items-center gap-2 flex-wrap bg-surface-container-low rounded-lg p-2"
          >
            <input
              type="text"
              maxLength={80}
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="ชื่อหมวดหมู่กระเป๋าใหม่ เช่น กระเป๋าคาดเอว..."
              className="flex-1 min-w-[200px] h-8 px-2.5 rounded-md bg-surface-container-lowest border border-outline-variant/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={!newCategoryName.trim()}
              className="h-8 px-3 rounded-md bg-primary text-on-primary text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              บันทึกหมวดหมู่
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddCategory(false);
                setNewCategoryName("");
              }}
              className="h-8 px-2.5 rounded-md bg-surface-container text-on-surface-variant text-[11px] font-medium cursor-pointer"
            >
              ยกเลิก
            </button>
          </form>
        )}

        {/* Inline Rename Category Form (only when opened) */}
        {editingCategory && (
          <form
            onSubmit={handleRenameCategorySubmit}
            className="flex flex-col sm:flex-row sm:items-center gap-2 bg-primary-fixed/25 border border-primary/35 rounded-lg p-2.5"
          >
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-on-surface shrink-0">
              <span className="material-symbols-outlined text-[15px] text-primary">
                edit
              </span>
              <span>
                แก้ไขชื่อหมวด &quot;{editingCategory}&quot; (
                {categoryCounts.get(editingCategory) ?? 0} รายการ):
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-wrap">
              <input
                type="text"
                maxLength={80}
                value={renameCategoryDraft}
                onChange={(e) => setRenameCategoryDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setEditingCategory(null);
                    setRenameCategoryDraft("");
                  }
                }}
                placeholder="พิมพ์ชื่อหมวดหมู่ใหม่..."
                className="flex-1 min-w-[160px] h-8 px-2.5 rounded-md bg-surface-container-lowest border border-primary/50 text-[12px] text-on-surface focus:outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={
                  !renameCategoryDraft.trim() ||
                  renameCategoryDraft.trim() === editingCategory
                }
                className="h-8 px-3 rounded-md bg-primary text-on-primary text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                บันทึกชื่อใหม่
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingCategory(null);
                  setRenameCategoryDraft("");
                }}
                className="h-8 px-2.5 rounded-md bg-surface-container-lowest border border-outline-variant/40 text-on-surface-variant text-[11px] font-medium cursor-pointer whitespace-nowrap"
              >
                ยกเลิก
              </button>
            </div>
          </form>
        )}

        {/* Inline Confirm Delete Category (owner only) */}
        {role === "owner" && confirmDeleteCategory && (
          <div className="rounded-lg bg-error-container/40 border border-error/30 px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-[12px]">
            <span className="text-on-surface font-medium">
              ยืนยันลบหมวดหมู่{" "}
              <strong className="text-error">
                &quot;{confirmDeleteCategory}&quot;
              </strong>{" "}
              ใช่หรือไม่?
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const catToRemove = confirmDeleteCategory;
                  if (selectedCategory === catToRemove) {
                    setSelectedCategory("ทั้งหมด");
                  }
                  onDeleteCategory(catToRemove);
                  setConfirmDeleteCategory(null);
                }}
                className="h-7 px-2.5 rounded-md bg-error text-on-error text-[11px] font-semibold cursor-pointer"
              >
                ยืนยันลบหมวดหมู่
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteCategory(null)}
                className="h-7 px-2.5 rounded-md bg-surface-container-lowest text-on-surface-variant text-[11px] font-medium cursor-pointer"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        )}

        {/* Bulk Move Category Action Bar (only when toggled on) */}
        {moveMode && (
          <form
            onSubmit={handleBulkMoveSubmit}
            className="rounded-xl bg-primary-fixed/35 border border-primary/40 p-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[12px] font-bold text-primary">
                <span className="material-symbols-outlined text-[16px]">
                  drive_file_move
                </span>
                <span>เลือกสินค้าที่ต้องการย้ายหมวด</span>
              </span>
              <span className="px-2 py-0.5 rounded-md bg-primary text-on-primary text-[11px] font-bold tabular-nums">
                เลือกแล้ว {selectedMoveIds.length} รายการ
              </span>
              <button
                type="button"
                onClick={() => {
                  const visibleIds = filteredProducts.map((p) => p.id);
                  const allSelected =
                    visibleIds.length > 0 &&
                    visibleIds.every((id) => selectedMoveIds.includes(id));
                  if (allSelected) {
                    setSelectedMoveIds([]);
                  } else {
                    setSelectedMoveIds(visibleIds);
                  }
                }}
                className="h-7 px-2 rounded-md bg-surface-container-lowest border border-outline-variant/50 text-[11px] font-semibold text-on-surface hover:border-primary/50 cursor-pointer"
              >
                {filteredProducts.length > 0 &&
                filteredProducts.every((p) => selectedMoveIds.includes(p.id))
                  ? "ยกเลิกเลือกทั้งหมด"
                  : `เลือกทั้งหมดในหน้านี้ (${filteredProducts.length})`}
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="เลือกหมวดหมู่ปลายทาง"
                value={bulkTargetCategory}
                onChange={(e) => setBulkTargetCategory(e.target.value)}
                className="h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/55 text-[12px] text-on-surface focus:outline-none focus:border-primary"
              >
                {allCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    ย้ายไป: {cat}
                  </option>
                ))}
                <option value="__new__">+ สร้างหมวดหมู่ใหม่...</option>
              </select>

              {bulkTargetCategory === "__new__" && (
                <input
                  type="text"
                  maxLength={80}
                  value={bulkNewCategoryName}
                  onChange={(e) => setBulkNewCategoryName(e.target.value)}
                  placeholder="ชื่อหมวดใหม่..."
                  className="h-8 w-40 px-2.5 rounded-lg bg-surface-container-lowest border border-primary/55 text-[12px] text-on-surface focus:outline-none focus:border-primary"
                />
              )}

              <button
                type="submit"
                disabled={
                  selectedMoveIds.length === 0 ||
                  (bulkTargetCategory === "__new__"
                    ? !bulkNewCategoryName.trim()
                    : !bulkTargetCategory.trim())
                }
                className="h-8 px-3 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[15px]">
                  check
                </span>
                <span>ยืนยันย้าย ({selectedMoveIds.length})</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Out-of-Stock Alert Strip in Inventory (visible whenever any product hits 0, including no_restock items) */}
      {outOfStockItems.length > 0 && stockFilter !== "out" && (
        <div
          role="alert"
          className="rounded-xl bg-[#fef2f2] border border-error/35 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-error text-on-error flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[18px]">
                error
              </span>
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-[#991b1b] tabular-nums">
                สินค้าหมด {outOfStockItems.length.toLocaleString()} รายการ
              </p>
              <p className="text-[11px] text-[#b91c1c]/85">
                แสดงสถานะ "สินค้าหมด" ทั้งในหน้าคลังสินค้าและลิ้งค์สั่งซื้อสินค้าแล้ว
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory("ทั้งหมด");
              setStockFilter("out");
            }}
            className="h-8 px-3 rounded-lg bg-error hover:bg-error/90 text-on-error text-[11.5px] font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            ดูสินค้าหมด ({outOfStockItems.length})
          </button>
        </div>
      )}

      {/* Highlight Summary Banner when 'สินค้าที่ต้องสั่งเติม' Filter is Active */}
      {stockFilter === "low" && (
        <div className="rounded-xl bg-tertiary-fixed/80 border border-secondary/40 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-[20px] text-primary shrink-0">
              warning
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-on-tertiary-fixed">
                กำลังแสดงเฉพาะสินค้าใกล้หมด ({filteredProducts.length} รายการ)
              </p>
              <p className="text-[11px] text-on-tertiary-fixed-variant tabular-nums">
                สินค้าทุกชิ้นในรายการนี้มีสต็อกต่ำกว่าเกณฑ์ — ขาดจากเกณฑ์รวม +
                {filteredProducts
                  .reduce(
                    (sum, p) => sum + Math.max(0, p.lowThreshold - p.stock),
                    0
                  )
                  .toLocaleString()}{" "}
                ชิ้น
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setStockFilter("all")}
              className="h-8 px-3 rounded-lg bg-surface-container-lowest text-on-tertiary-fixed border border-secondary/35 hover:bg-surface-container-low text-[11px] font-semibold cursor-pointer whitespace-nowrap"
            >
              แสดงสินค้าทั้งหมด
            </button>
          </div>
        </div>
      )}

      {/* Highlight Summary Banner when 'สินค้าหมด' (Out of Stock) Filter is Active */}
      {stockFilter === "out" && (
        <div className="rounded-xl bg-error-container/70 border border-error/35 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-[20px] text-error shrink-0">
              error
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-on-error-container">
                กำลังแสดงเฉพาะสินค้าหมด ({filteredProducts.length} รายการ)
              </p>
              <p className="text-[11px] text-on-error-container/85 tabular-nums">
                สินค้าทุกชิ้นในมุมมองนี้มียอดคงเหลือ 0 ชิ้น — แสดงสถานะ "สินค้าหมด" ทั้งในหน้าคลังสินค้าและลิ้งค์สั่งซื้อสินค้า
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setStockFilter("all")}
              className="h-8 px-3 rounded-lg bg-surface-container-lowest text-on-error-container border border-error/30 hover:bg-surface-container-low text-[11px] font-semibold cursor-pointer whitespace-nowrap"
            >
              แสดงสินค้าทั้งหมด
            </button>
          </div>
        </div>
      )}

      {/* Results Count Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[12px] text-on-surface-variant tabular-nums">
        <div className="flex items-center gap-2 flex-wrap">
          {selectedCategory !== "ทั้งหมด" ? (
            <span className="font-semibold text-on-surface">
              หมวด {selectedCategory} ({filteredProducts.length} รายการ)
            </span>
          ) : (
            <span>
              แสดง {filteredProducts.length} จาก {products.length} รายการ
            </span>
          )}
          {searchQuery.trim() && (
            <>
              <span>· ค้นหา: "{searchQuery.trim()}"</span>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
              >
                ล้างคำค้นหา
              </button>
            </>
          )}
        </div>
        <span>
          {role === "owner"
            ? "แตะที่รายการสินค้าเพื่อแก้ไขสต็อกและราคา"
            : "แตะที่สินค้าเพื่อแก้ไขข้อมูลหรือส่งคำขอปรับสต็อก"}
        </span>
      </div>

      {/* Back-Office Conversational Search Assistant Panel */}
      {assistantOpen && (
        <section className="rounded-2xl border border-primary/40 bg-[#fff7fb] p-3.5 sm:p-4 flex flex-col gap-3 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-primary text-on-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[18px]">
                  auto_awesome
                </span>
              </div>
              <div className="min-w-0">
                <h2 className="text-[13.5px] font-bold text-on-surface leading-tight">
                  ผู้ช่วยค้นหาสินค้าหลังบ้าน
                </h2>
                <p className="text-[11.5px] text-on-surface-variant">
                  พิมพ์หรือวางคำถามจากลูกค้าได้เลย เช่น เป้ได้สะพายได้, หนังลิ้นจี่, งบไม่เกิน 250, กระเป๋าลาคอส
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {(assistantMessages.length > 0 || assistantMatchIds !== null) && (
                <button
                  type="button"
                  onClick={clearInventoryAssistant}
                  className="h-7 px-2.5 rounded-lg bg-white border border-outline-variant/55 text-[11px] font-semibold text-on-surface-variant hover:text-error cursor-pointer"
                >
                  เริ่มใหม่
                </button>
              )}
              <button
                type="button"
                onClick={() => setAssistantOpen(false)}
                aria-label="พับผู้ช่วยค้นหา"
                className="w-7 h-7 rounded-lg bg-white border border-outline-variant/55 text-on-surface-variant hover:text-on-surface flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  close
                </span>
              </button>
            </div>
          </div>

          {assistantMessages.length === 0 && (
            <div className="flex flex-wrap gap-1.5">
              {[
                "เป้ได้สะพายได้มีมั้ย",
                "กระเป๋าสะพายผู้หญิงมีแบบไหนบ้าง",
                "กระเป๋าผู้ชายมีของมั้ย",
                "งบไม่เกิน 250 มีรุ่นไหนบ้าง",
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={assistantLoading}
                  onClick={() => void askInventoryAssistant(preset)}
                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-primary-fixed/60 border border-primary/30 text-[12px] font-semibold text-on-surface flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[14px] text-primary">
                    quickreply
                  </span>
                  <span>{preset}</span>
                </button>
              ))}
            </div>
          )}

          {assistantMessages.length > 0 && (
            <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-0.5">
              {assistantMessages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`flex ${
                    msg.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-3 py-2 text-[12.5px] leading-relaxed whitespace-pre-line ${
                      msg.role === "user"
                        ? "bg-primary text-on-primary rounded-br-sm font-medium"
                        : "bg-white border border-outline-variant/50 text-on-surface rounded-bl-sm shadow-2xs"
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              ))}
              {assistantLoading && (
                <div className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-sm bg-white border border-outline-variant/50 px-3 py-2 text-[12px] text-on-surface-variant flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[16px] text-primary animate-spin">
                      progress_activity
                    </span>
                    <span>กำลังเช็กสต็อกและคัดรุ่นให้สักครู่...</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {assistantFollowUps.length > 0 && !assistantLoading && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-on-surface-variant">
                ถามต่อ:
              </span>
              {assistantFollowUps.map((sug) => (
                <button
                  key={sug}
                  type="button"
                  onClick={() => void askInventoryAssistant(sug)}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-primary-fixed/60 border border-outline-variant/55 text-[11.5px] font-semibold text-primary cursor-pointer transition-colors"
                >
                  {sug}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askInventoryAssistant(assistantInput);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              maxLength={300}
              value={assistantInput}
              onChange={(e) => setAssistantInput(e.target.value)}
              placeholder="พิมพ์ถาม เช่น เป้เด็กสีหวาน, กระเป๋าผู้ชายหนังลิ้นจี่, งบไม่เกิน 250..."
              className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-white border border-primary/40 text-[13px] text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
            <button
              type="submit"
              disabled={assistantLoading || !assistantInput.trim()}
              className="h-10 px-3.5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[12.5px] font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[17px]">
                send
              </span>
              <span>ค้นหา</span>
            </button>
          </form>

          {assistantMatchIds !== null && !assistantLoading && (
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-primary/20 text-[11.5px]">
              <span className="font-semibold text-on-surface">
                {assistantMatchIds.length > 0
                  ? `แสดงสินค้าที่ผู้ช่วยคัดให้ด้านล่าง ${filteredProducts.length} รุ่น`
                  : "ไม่พบรุ่นที่ตรงเป๊ะ กด 'เริ่มใหม่' เพื่อดูสินค้าทั้งหมดในคลัง"}
              </span>
              <button
                type="button"
                onClick={clearInventoryAssistant}
                className="font-bold text-primary hover:underline cursor-pointer shrink-0"
              >
                ดูสินค้าทั้งหมด
              </button>
            </div>
          )}
        </section>
      )}

      {/* Empty State OR Product Grid / Warehouse Table */}
      {filteredProducts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center gap-2 bg-surface-container-lowest border border-outline-variant/40 rounded-xl">
          <div className="w-14 h-14 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant">
            <span className="material-symbols-outlined text-[28px]">
              inventory
            </span>
          </div>
          <p className="text-[16px] font-semibold text-on-surface">
            ไม่พบสินค้าที่ตรงกับตัวกรอง
          </p>
          <p className="text-[13px] text-on-surface-variant">
            ลองล้างคำค้นหา เปลี่ยนหมวดหมู่ หรือให้ผู้ช่วยค้นหาช่วยหาจากลักษณะสินค้า
          </p>
          <div className="flex items-center justify-center flex-wrap gap-2 mt-2">
            {searchQuery.trim() && (
              <button
                type="button"
                disabled={assistantLoading}
                onClick={() => void askInventoryAssistant(searchQuery.trim())}
                className="h-9 px-3.5 rounded-lg bg-primary text-on-primary text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  auto_awesome
                </span>
                <span>ให้ผู้ช่วยค้นหา "{searchQuery.trim().slice(0, 24)}"</span>
              </button>
            )}
            {(searchQuery ||
              stockFilter !== "all" ||
              selectedCategory !== "ทั้งหมด" ||
              assistantMatchIds !== null) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setStockFilter("all");
                  setSelectedCategory("ทั้งหมด");
                  clearInventoryAssistant();
                }}
                className="h-9 px-3.5 rounded-lg bg-surface-container text-on-surface text-[12px] font-semibold cursor-pointer"
              >
                ล้างตัวกรองทั้งหมด
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAddProduct}
              className="h-9 px-3.5 rounded-lg bg-primary text-on-primary text-[12px] font-semibold cursor-pointer"
            >
              + เพิ่มสินค้าใหม่
            </button>
          </div>
        </div>
      ) : viewMode === "table" ? (
        /* High-Density Warehouse Table View (Continuous Infinite Scroll) */
        <div className="flex flex-col gap-3">
          {/* Mobile Product Row List (iPhone / Small Screens — crisp 56x56px thumbnail always visible next to product name) */}
          <div className="md:hidden flex flex-col gap-2">
            {visibleProducts.map((product, productIdx) => {
              const isLow = product.stock < product.lowThreshold;
              const isOut = product.stock <= 0;
              const isConfirmingDel = confirmDeleteProductId === product.id;
              const isSelectedMove = selectedMoveIdSet.has(product.id);
              const prodImg = resolveProductDisplayImage(product);

              return (
                <div
                  key={`mobile-row-${product.id}`}
                  onClick={() =>
                    moveMode
                      ? toggleSelectMoveId(product.id)
                      : onSelectProduct(product)
                  }
                  className={`rounded-xl p-3 border transition-colors cursor-pointer flex flex-col gap-2.5 ${
                    moveMode && isSelectedMove
                      ? "bg-primary-fixed/45 border-primary"
                      : isOut
                        ? "bg-surface-container-lowest border-error/55"
                        : isLow
                          ? "bg-tertiary-fixed/25 border-primary/45"
                          : "bg-surface-container-lowest border-outline-variant/40"
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {moveMode && (
                      <span
                        className={`mt-1 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isSelectedMove
                            ? "bg-primary border-primary text-on-primary"
                            : "bg-surface-container-lowest border-outline-variant text-transparent"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          check
                        </span>
                      </span>
                    )}

                    {/* Crisp 80x80px Rounded Thumbnail (Yellow frame if <5/low stock, Red frame + หมด if out of stock) */}
                    {(() => {
                      const isYellowFrame =
                        !isOut &&
                        (product.stock < 5 ||
                          (isLow && product.restockStatus !== "no_restock"));
                      return (
                        <button
                          type="button"
                          onClick={(e) => {
                            if (!moveMode && prodImg.src) {
                              e.stopPropagation();
                              openProductLightbox(product);
                            }
                          }}
                          aria-label={`ดูรูปขนาดใหญ่ ${product.name}`}
                          title={prodImg.src ? "แตะเพื่อซูมดูรูปชัด" : product.name}
                          className={`relative w-20 h-20 rounded-xl overflow-hidden bg-surface-container shrink-0 focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                            isOut
                              ? "border-2 border-red-500 ring-2 ring-red-500/35"
                              : isYellowFrame
                                ? "border-2 border-amber-400 ring-2 ring-amber-400/40"
                                : "border border-outline-variant/35"
                          } ${
                            !moveMode && prodImg.src ? "cursor-zoom-in" : "cursor-pointer"
                          }`}
                        >
                          <ResilientImage
                            src={prodImg.src}
                            fallbackSrc={prodImg.fallbackSrc}
                            fallbackUrls={prodImg.fallbackUrls}
                            alt={product.name}
                            eager={productIdx < 6}
                            className={`w-full h-full object-cover bg-surface-container ${
                              isOut ? "opacity-60 grayscale-[25%]" : ""
                            }`}
                          />
                          {isOut && (
                            <span className="pointer-events-none absolute inset-0 bg-black/30 flex items-center justify-center">
                              <span className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[11px] font-extrabold shadow-sm">
                                หมด
                              </span>
                            </span>
                          )}
                          {!moveMode && prodImg.src && !isOut && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute bottom-1 right-1 w-5 h-5 rounded-md bg-black/60 text-white flex items-center justify-center"
                            >
                              <span className="material-symbols-outlined text-[13px]">
                                zoom_in
                              </span>
                            </span>
                          )}
                        </button>
                      );
                    })()}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[12px] font-semibold text-on-surface leading-snug line-clamp-2 min-w-0">
                          {renderHighlightedText(product.name, deferredSearchQuery)}
                        </p>
                        <span className="text-[14px] font-bold text-primary tabular-nums shrink-0">
                          ฿{product.sellPriceThb.toLocaleString()}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-1 flex-wrap">
                        <p className="text-[11px] text-on-surface-variant tabular-nums truncate">
                          {renderHighlightedText(product.sku, deferredSearchQuery)}
                          {product.colors && product.colors.length > 0
                            ? ` · ${product.colors.length} สี`
                            : ""}
                        </p>
                        <span
                          className={`text-[11.5px] font-bold tabular-nums shrink-0 ${
                            isOut
                              ? "text-error"
                              : isLow && product.restockStatus !== "no_restock"
                                ? "text-primary"
                                : "text-secondary"
                          }`}
                        >
                          {isOut
                            ? "สินค้าหมด"
                            : product.restockStatus === "no_restock"
                              ? `ไม่รับเพิ่ม · เหลือ ${product.stock}`
                              : `เหลือ ${product.stock}/${product.lowThreshold}`}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-1.5 flex-wrap">
                        <span className="inline-flex items-center max-w-[160px] px-1.5 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/40 text-[10.5px] font-medium text-on-surface-variant">
                          <span className="truncate">{product.category}</span>
                        </span>
                        {role === "owner" && (
                          <span className="text-[10.5px] text-on-surface-variant tabular-nums">
                            ทุน ฿{product.landedCostThb.toFixed(0)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {!moveMode && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-1.5 pt-2 border-t border-surface-container"
                    >
                      {role === "owner" && isConfirmingDel ? (
                        <div className="flex items-center justify-between gap-2 w-full rounded-lg bg-error-container/60 border border-error/30 px-2.5 py-1 text-[11px]">
                          <span className="font-semibold text-error truncate">
                            ยืนยันลบสินค้านี้?
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteProduct(product.id);
                                setConfirmDeleteProductId(null);
                              }}
                              className="h-7 px-2.5 rounded-md bg-error text-on-error font-semibold cursor-pointer"
                            >
                              ลบ
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProductId(null)}
                              className="h-7 px-2 rounded-md bg-surface-container-lowest text-on-surface-variant font-medium cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onSelectProduct(product)}
                            className="flex-1 h-10 sm:h-9 px-2.5 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/40 text-on-surface text-[12px] font-semibold cursor-pointer"
                          >
                            {role === "owner" ? "ปรับสต็อก" : "ขอปรับ"}
                          </button>
                          <button
                            type="button"
                            onClick={() => onQuickCreateOrderForProduct(product)}
                            className="flex-1 h-10 sm:h-9 px-2.5 rounded-lg bg-secondary-container text-on-secondary-container hover:bg-secondary hover:text-on-secondary text-[12px] font-semibold cursor-pointer"
                          >
                            สั่งซื้อ
                          </button>
                          {prodImg.src && (
                            <button
                              type="button"
                              disabled={savingSkuPhotoId === product.id}
                              onClick={() => void handleSaveSkuTaggedPhoto(product)}
                              aria-label={`บันทึกรูปติดรหัส SKU ${product.sku}`}
                              title="บันทึกรูปพร้อมป้ายรหัส SKU + ราคา ไว้ส่งให้ลูกค้า"
                              className="w-10 h-10 sm:w-9 sm:h-9 rounded-lg bg-primary-container/60 hover:bg-primary text-primary hover:text-on-primary inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                            >
                              <span
                                className={`material-symbols-outlined text-[17px] ${
                                  savingSkuPhotoId === product.id ? "animate-spin" : ""
                                }`}
                              >
                                {savingSkuPhotoId === product.id
                                  ? "progress_activity"
                                  : "tag"}
                              </span>
                            </button>
                          )}
                          {role === "owner" && (
                            <button
                              type="button"
                              aria-label={`ลบสินค้า ${product.name}`}
                              onClick={() => setConfirmDeleteProductId(product.id)}
                              className="w-10 h-10 sm:w-9 sm:h-9 rounded-lg bg-error-container/55 hover:bg-error text-error hover:text-on-error inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                            >
                              <span className="material-symbols-outlined text-[17px]">
                                delete
                              </span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop / Tablet Warehouse Table */}
          <div className="hidden md:block bg-surface-container-lowest border border-outline-variant/40 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[740px]">
              <thead>
                <tr className="border-b border-outline-variant/35 bg-surface-container-low/70 text-[11px] font-semibold text-on-surface-variant">
                  <th className="py-2.5 px-4">สินค้า / รหัส SKU</th>
                  <th className="py-2.5 px-3">หมวดหมู่</th>
                  <th className="py-2.5 px-3 text-right">คงเหลือ / ขั้นต่ำ</th>
                  {role === "owner" && (
                    <th className="py-2.5 px-3 text-right">ต้นทุน/ชิ้น</th>
                  )}
                  <th className="py-2.5 px-3 text-right">ราคาขาย</th>
                  <th className="py-2.5 px-4 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container text-[13px]">
                {visibleProducts.map((product) => {
                  const isLow = product.stock < product.lowThreshold;
                  const isOut = product.stock <= 0;
                  const isConfirmingDel =
                    confirmDeleteProductId === product.id;

                  const isSelectedMove = selectedMoveIdSet.has(product.id);

                  return (
                    <tr
                      key={product.id}
                      onClick={() =>
                        moveMode
                          ? toggleSelectMoveId(product.id)
                          : onSelectProduct(product)
                      }
                      className={`transition-colors cursor-pointer ${
                        moveMode && isSelectedMove
                          ? "bg-primary-fixed/45"
                          : isLow
                            ? "bg-tertiary-fixed/25 hover:bg-tertiary-fixed/45"
                            : "hover:bg-surface-container-low/60"
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-3 min-w-0">
                          {moveMode && (
                            <span
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                isSelectedMove
                                  ? "bg-primary border-primary text-on-primary"
                                  : "bg-surface-container-lowest border-outline-variant text-transparent"
                              }`}
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                check
                              </span>
                            </span>
                          )}
                          {(() => {
                            const prodImg = resolveProductDisplayImage(product);
                            const isYellowFrame =
                              !isOut &&
                              (product.stock < 5 ||
                                (isLow && product.restockStatus !== "no_restock"));
                            return (
                              <button
                                type="button"
                                onClick={(e) => {
                                  if (!moveMode && prodImg.src) {
                                    e.stopPropagation();
                                    openProductLightbox(product);
                                  }
                                }}
                                aria-label={`ดูรูปขนาดใหญ่ ${product.name}`}
                                title="แตะเพื่อซูมดูรูปชัด"
                                className={`relative w-16 h-16 rounded-xl overflow-hidden bg-surface-container shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                                  isOut
                                    ? "border-2 border-red-500 ring-2 ring-red-500/35"
                                    : isYellowFrame
                                      ? "border-2 border-amber-400 ring-2 ring-amber-400/40"
                                      : "border border-outline-variant/30"
                                }`}
                              >
                                <ResilientImage
                                  src={prodImg.src}
                                  fallbackSrc={prodImg.fallbackSrc}
                                  fallbackUrls={prodImg.fallbackUrls}
                                  alt={product.name}
                                  className={`w-full h-full object-cover bg-surface-container ${
                                    isOut ? "opacity-60 grayscale-[25%]" : ""
                                  }`}
                                />
                                {isOut && (
                                  <span className="pointer-events-none absolute inset-0 bg-black/30 flex items-center justify-center">
                                    <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10.5px] font-extrabold shadow-sm">
                                      หมด
                                    </span>
                                  </span>
                                )}
                              </button>
                            );
                          })()}
                          <div className="min-w-0">
                            <p className="text-[12px] font-semibold text-on-surface truncate max-w-[240px]">
                              {renderHighlightedText(product.name, deferredSearchQuery)}
                            </p>
                            <p className="text-[11px] text-on-surface-variant tabular-nums">
                              {renderHighlightedText(product.sku, deferredSearchQuery)}
                              {product.colors && product.colors.length > 0
                                ? ` · ${product.colors.length} สี`
                                : ""}
                              {product.addedBy ? ` · เพิ่มโดย ${product.addedBy}` : ""}
                            </p>
                            {(product.size ||
                              product.material ||
                              product.usageStyle ||
                              product.targetGender) && (
                              <p className="text-[10.5px] text-on-surface-variant/85 truncate max-w-[260px]">
                                {[
                                  product.size,
                                  product.material,
                                  product.usageStyle,
                                  product.targetGender,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[12px] text-on-surface-variant whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-surface-container-low border border-outline-variant/40 text-on-surface-variant">
                          <span className="truncate max-w-[140px]">
                            {product.category}
                          </span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            isOut
                              ? "text-error"
                              : isLow && product.restockStatus !== "no_restock"
                                ? "text-primary"
                                : "text-secondary"
                          }`}
                        >
                          {product.stock}
                        </span>
                        <span className="text-[11px] text-on-surface-variant">
                          {" "}
                          / {product.lowThreshold} ชิ้น
                        </span>
                        {isOut ? (
                          <span className="block text-[10px] font-bold text-error">
                            สินค้าหมด
                          </span>
                        ) : isLow ? (
                          <span
                            className={`block text-[10px] font-semibold ${
                              product.restockStatus === "no_restock"
                                ? "text-on-surface-variant"
                                : product.restockStatus === "waiting_restock"
                                  ? "text-[#144a8c]"
                                  : "text-error"
                            }`}
                          >
                            {product.restockStatus === "no_restock"
                              ? "ไม่รับเพิ่ม"
                              : product.restockStatus === "waiting_restock"
                                ? "รับเพิ่ม · แจ้งเตือนต่อ"
                                : `ขาด +${product.lowThreshold - product.stock}`}
                          </span>
                        ) : null}
                      </td>
                      {role === "owner" && (
                        <td className="py-2.5 px-3 text-right tabular-nums text-[12px] text-on-surface-variant whitespace-nowrap">
                          ฿{product.landedCostThb.toFixed(2)}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-primary whitespace-nowrap">
                        ฿{product.sellPriceThb.toLocaleString()}
                      </td>
                      <td
                        className="py-2.5 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {role === "owner" && isConfirmingDel ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteProduct(product.id);
                                setConfirmDeleteProductId(null);
                              }}
                              className="h-7 px-2 rounded-md bg-error text-on-error text-[11px] font-semibold cursor-pointer"
                            >
                              ยืนยันลบ
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProductId(null)}
                              className="h-7 px-2 rounded-md bg-surface-container text-on-surface-variant text-[11px] font-medium cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectProduct(product)}
                              className="h-8 px-2.5 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/40 text-on-surface text-[11px] font-semibold cursor-pointer"
                            >
                              {role === "owner" ? "ปรับสต็อก" : "ขอปรับ"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onQuickCreateOrderForProduct(product)
                              }
                              className="h-8 px-2.5 rounded-lg bg-secondary-container text-on-secondary-container hover:bg-secondary hover:text-on-secondary text-[11px] font-semibold cursor-pointer"
                            >
                              สั่งซื้อ
                            </button>
                            {resolveProductDisplayImage(product).src && (
                              <button
                                type="button"
                                disabled={savingSkuPhotoId === product.id}
                                aria-label={`บันทึกรูปติดรหัส SKU ${product.sku}`}
                                title="บันทึกรูปพร้อมป้ายรหัส SKU + ราคา ไว้ส่งให้ลูกค้า"
                                onClick={() => void handleSaveSkuTaggedPhoto(product)}
                                className="w-8 h-8 rounded-lg bg-primary-container/60 hover:bg-primary text-primary hover:text-on-primary inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <span
                                  className={`material-symbols-outlined text-[16px] ${
                                    savingSkuPhotoId === product.id ? "animate-spin" : ""
                                  }`}
                                >
                                  {savingSkuPhotoId === product.id
                                    ? "progress_activity"
                                    : "tag"}
                                </span>
                              </button>
                            )}
                            {role === "owner" && (
                              <button
                                type="button"
                                aria-label={`ลบสินค้า ${product.name}`}
                                onClick={() =>
                                  setConfirmDeleteProductId(product.id)
                                }
                                className="w-8 h-8 rounded-lg bg-error-container/55 hover:bg-error text-error hover:text-on-error inline-flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <span className="material-symbols-outlined text-[16px]">
                                  delete
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </div>
          {hasMoreProducts ? (
            <div
              ref={loadMoreRef}
              className="flex flex-col items-center justify-center py-4 gap-2"
            >
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) =>
                    Math.min(prev + INVENTORY_SCROLL_STEP, filteredProducts.length)
                  )
                }
                className="h-9 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[12px] font-semibold text-on-surface-variant flex items-center gap-1.5 cursor-pointer tabular-nums"
              >
                <span className="material-symbols-outlined text-[16px] text-primary">
                  expand_more
                </span>
                <span>
                  โหลดสินค้าเพิ่ม ({visibleProducts.length.toLocaleString()} /{" "}
                  {filteredProducts.length.toLocaleString()} รายการ)
                </span>
              </button>
            </div>
          ) : (
            filteredProducts.length > INVENTORY_INITIAL_BATCH && (
              <p className="text-center text-[11.5px] text-on-surface-variant/80 py-2 tabular-nums">
                แสดงครบทั้งหมด {filteredProducts.length.toLocaleString()} รายการแล้ว
              </p>
            )
          )}
        </div>
      ) : (
        /* Large Product Tile Cards Grid View (Continuous Infinite Scroll) */
        <div className="flex flex-col gap-3 w-full">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-4 w-full">
          {visibleProducts.map((product, productIdx) => {
            const isLow = product.stock < product.lowThreshold;
            const isOut = product.stock <= 0;
            const isYellowLowFrame =
              !isOut &&
              (product.stock < 5 ||
                (isLow && product.restockStatus !== "no_restock"));
            const showLowStockNumber = product.stock > 0 && product.stock < 5;
            const isConfirmingDel = confirmDeleteProductId === product.id;

            const isSelectedMove = selectedMoveIdSet.has(product.id);

            return (
              <article
                key={product.id}
                onClick={() =>
                  moveMode
                    ? toggleSelectMoveId(product.id)
                    : onSelectProduct(product)
                }
                className={`bg-surface-container-lowest rounded-xl overflow-hidden flex flex-col transition-all cursor-pointer group ${
                  moveMode && isSelectedMove
                    ? "border-2 border-primary ring-2 ring-primary/25 shadow-sm"
                    : isOut
                      ? "border-2 border-red-500 shadow-sm hover:shadow-md"
                      : isYellowLowFrame
                        ? "border-2 border-amber-400 shadow-sm hover:shadow-md"
                        : "border border-outline-variant/40 hover:border-primary/40 hover:shadow-sm"
                }`}
              >
                {/* Large Portrait Image Box (Yellow frame if <5/low stock, Red frame + หมด if out of stock) */}
                <div
                  className={`relative aspect-[5/6] w-full bg-surface-container overflow-hidden ${
                    isOut
                      ? "ring-inset ring-4 ring-red-500"
                      : isYellowLowFrame
                        ? "ring-inset ring-4 ring-amber-400"
                        : ""
                  } ${!moveMode ? "cursor-zoom-in" : ""}`}
                  onClick={(e) => {
                    if (!moveMode) {
                      const prodImg = resolveProductDisplayImage(product);
                      if (prodImg.src) {
                        e.stopPropagation();
                        openProductLightbox(product);
                      }
                    }
                  }}
                >
                  {(() => {
                    const prodImg = resolveProductDisplayImage(product);
                    return (
                      <>
                        <ResilientImage
                          src={prodImg.src}
                          fallbackSrc={prodImg.fallbackSrc}
                          fallbackUrls={prodImg.fallbackUrls}
                          alt={product.name}
                          eager={productIdx < 6}
                          className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${
                            isOut ? "opacity-60 grayscale-[25%]" : ""
                          }`}
                        />
                        {isOut && (
                          <div className="pointer-events-none absolute inset-0 bg-black/30 flex items-center justify-center">
                            <span className="px-3.5 py-1 rounded-lg bg-red-600 text-white text-[13px] font-extrabold shadow-sm tracking-wide">
                              หมด
                            </span>
                          </div>
                        )}
                        {!moveMode && prodImg.src && (
                          <div className="absolute bottom-2 right-2 flex items-center gap-1.5 z-10">
                            <button
                              type="button"
                              disabled={savingSkuPhotoId === product.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleSaveSkuTaggedPhoto(product);
                              }}
                              aria-label={`บันทึกรูปติดรหัส SKU ${product.sku}`}
                              title="บันทึกรูปพร้อมป้ายรหัส SKU + ราคา ไว้ส่งให้ลูกค้า"
                              className="h-7 px-2 rounded-lg bg-black/65 hover:bg-primary text-white text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-60"
                            >
                              <span
                                className={`material-symbols-outlined text-[14px] ${
                                  savingSkuPhotoId === product.id ? "animate-spin" : ""
                                }`}
                              >
                                {savingSkuPhotoId === product.id
                                  ? "progress_activity"
                                  : "tag"}
                              </span>
                              <span>SKU</span>
                            </button>
                            <span
                              aria-hidden="true"
                              className="pointer-events-none w-7 h-7 rounded-lg bg-black/55 text-white flex items-center justify-center"
                            >
                              <span className="material-symbols-outlined text-[16px]">
                                zoom_in
                              </span>
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {/* Top-Left Stock Status Badge or Bulk Move Checkbox */}
                  {moveMode ? (
                    <span
                      className={`absolute top-2 left-2 w-6 h-6 rounded-lg border-2 flex items-center justify-center shadow-xs transition-colors ${
                        isSelectedMove
                          ? "bg-primary border-primary text-on-primary"
                          : "bg-surface-container-lowest/95 border-outline-variant text-transparent"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[15px]">
                        check
                      </span>
                    </span>
                  ) : isOut ? (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10.5px] font-extrabold shadow-xs bg-red-600 text-white">
                      หมด
                    </span>
                  ) : product.restockStatus === "no_restock" ? (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10.5px] font-semibold shadow-xs tabular-nums bg-surface-container-lowest/95 text-on-surface-variant border border-outline-variant/60">
                      ไม่รับเพิ่ม · เหลือ {product.stock}
                    </span>
                  ) : showLowStockNumber ||
                    (isLow && product.restockStatus === "waiting_restock") ||
                    isYellowLowFrame ? (
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10.5px] font-bold shadow-xs tabular-nums ${
                        product.restockStatus === "waiting_restock"
                          ? "bg-[#144a8c] text-white"
                          : "bg-amber-400 text-amber-950"
                      }`}
                    >
                      {product.restockStatus === "waiting_restock"
                        ? `รับเพิ่ม · เหลือ ${product.stock}`
                        : `ใกล้หมด · เหลือ ${product.stock} ใบ`}
                    </span>
                  ) : null}

                  {/* Top-Right Owner Delete Icon */}
                  {role === "owner" && !moveMode && (
                    <button
                      type="button"
                      aria-label={`ลบสินค้า ${product.name}`}
                      title="ลบสินค้านี้"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteProductId(
                          isConfirmingDel ? null : product.id
                        );
                      }}
                      className="absolute top-2 right-2 w-7 h-7 rounded-lg bg-surface-container-lowest/95 hover:bg-error text-on-surface-variant hover:text-on-error flex items-center justify-center shadow-xs transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px]">
                        delete
                      </span>
                    </button>
                  )}

                  {/* Bottom-Left Category Tag (only when viewing all categories) */}
                  {selectedCategory === "ทั้งหมด" && (
                    <span className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate px-2 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-medium">
                      {product.category}
                    </span>
                  )}
                </div>

                {/* Compact Info & Actions */}
                <div className="p-2.5 flex flex-col gap-1.5 flex-1">
                  <div className="min-w-0">
                    <h3 className="text-[11.5px] sm:text-[12px] font-semibold text-on-surface line-clamp-2 leading-snug">
                      {renderHighlightedText(product.name, deferredSearchQuery)}
                    </h3>
                    <p className="text-[10.5px] text-on-surface-variant tabular-nums truncate mt-0.5">
                      {renderHighlightedText(product.sku, deferredSearchQuery)} · ขั้นต่ำ{" "}
                      {product.lowThreshold}
                    </p>
                    {(product.size ||
                      product.material ||
                      product.usageStyle ||
                      product.targetGender) && (
                      <p className="text-[10px] text-on-surface-variant/90 truncate mt-0.5">
                        {[
                          product.size,
                          product.material,
                          product.usageStyle,
                          product.targetGender,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                    {product.addedBy && (
                      <p className="text-[10px] text-on-surface-variant/85 truncate mt-0.5 flex items-center gap-0.5">
                        <span className="material-symbols-outlined text-[12px] text-primary shrink-0">
                          person
                        </span>
                        <span className="truncate">
                          เพิ่มโดย: {renderHighlightedText(product.addedBy, deferredSearchQuery)}
                        </span>
                      </p>
                    )}
                  </div>

                  {/* Compact Color Swatches */}
                  {product.colors && product.colors.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-on-surface-variant">
                      {product.colors.slice(0, 4).map((color) => {
                        const colorOut =
                          typeof color.stock === "number" && color.stock <= 0;
                        return (
                          <span
                            key={color.name}
                            className={`inline-flex items-center gap-0.5 tabular-nums ${
                              colorOut ? "text-error line-through" : ""
                            }`}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                              style={{ backgroundColor: color.hex }}
                            />
                            <span className="truncate max-w-[54px]">
                              {color.name}
                              {typeof color.stock === "number" &&
                              color.stock > 0 &&
                              color.stock <= 5
                                ? `(${color.stock})`
                                : ""}
                            </span>
                          </span>
                        );
                      })}
                      {product.colors.length > 4 && (
                        <span className="text-[10px] font-semibold text-primary">
                          +{product.colors.length - 4}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Price & Owner Cost */}
                  <div className="flex items-baseline justify-between gap-1 mt-auto pt-1">
                    <span className="text-[15px] font-bold text-primary tabular-nums">
                      ฿{product.sellPriceThb.toLocaleString()}
                    </span>
                    {role === "owner" && (
                      <span className="text-[10px] text-on-surface-variant tabular-nums truncate">
                        ทุน ฿{product.landedCostThb.toFixed(0)}
                      </span>
                    )}
                  </div>

                  {/* Delete Confirmation Inline */}
                  {role === "owner" && isConfirmingDel ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="rounded-lg bg-error-container/60 border border-error/30 p-1.5 flex items-center justify-between gap-1 text-[10.5px]"
                    >
                      <span className="font-semibold text-error truncate">
                        ลบสินค้านี้?
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProduct(product.id);
                            setConfirmDeleteProductId(null);
                          }}
                          className="h-6 px-2 rounded bg-error text-on-error font-semibold cursor-pointer"
                        >
                          ลบ
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteProductId(null)}
                          className="h-6 px-1.5 rounded bg-surface-container-lowest text-on-surface-variant font-medium cursor-pointer"
                        >
                          ไม่
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Compact Quick Actions */
                    <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-surface-container">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectProduct(product);
                        }}
                        className={`h-8 px-1.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer whitespace-nowrap ${
                          isLow
                            ? "bg-primary text-on-primary hover:bg-primary-dim"
                            : "bg-surface-container-low text-on-surface hover:bg-surface-container border border-outline-variant/40"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          {role === "owner" ? "tune" : "send"}
                        </span>
                        <span className="truncate">
                          {role === "owner" ? "ปรับสต็อก" : "ขอปรับ"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickCreateOrderForProduct(product);
                        }}
                        className="h-8 px-1.5 rounded-lg bg-secondary-container text-on-secondary-container border border-secondary/35 hover:bg-secondary hover:text-on-secondary text-[11px] font-semibold flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          add_shopping_cart
                        </span>
                        <span className="truncate">สั่งซื้อ</span>
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
          </div>
          {hasMoreProducts ? (
            <div
              ref={loadMoreRef}
              className="flex flex-col items-center justify-center py-4 gap-2"
            >
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) =>
                    Math.min(prev + INVENTORY_SCROLL_STEP, filteredProducts.length)
                  )
                }
                className="h-9 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[12px] font-semibold text-on-surface-variant flex items-center gap-1.5 cursor-pointer tabular-nums"
              >
                <span className="material-symbols-outlined text-[16px] text-primary">
                  expand_more
                </span>
                <span>
                  โหลดสินค้าเพิ่ม ({visibleProducts.length.toLocaleString()} /{" "}
                  {filteredProducts.length.toLocaleString()} รายการ)
                </span>
              </button>
            </div>
          ) : (
            filteredProducts.length > INVENTORY_INITIAL_BATCH && (
              <p className="text-center text-[11.5px] text-on-surface-variant/80 py-2 tabular-nums">
                แสดงครบทั้งหมด {filteredProducts.length.toLocaleString()} รายการแล้ว
              </p>
            )
          )}
        </div>
      )}
      {/* Full-Screen Pinch-to-Zoom Product Lightbox */}
      {lightboxItems && lightboxItems.length > 0 && (
        <ImageLightboxModal
          images={lightboxItems}
          initialIndex={0}
          onClose={() => {
            setLightboxItems(null);
            setLightboxProduct(null);
          }}
          savingTaggedPhoto={
            Boolean(lightboxProduct && savingSkuPhotoId === lightboxProduct.id)
          }
          onSaveTaggedPhoto={
            lightboxProduct
              ? (item) => {
                  void handleSaveSkuTaggedPhoto(lightboxProduct, {
                    imageUrl: item.url,
                    colorName: item.colorName,
                  });
                }
              : undefined
          }
        />
      )}
    </div>
  );
});
