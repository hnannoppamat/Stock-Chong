import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  IncomingShopOrder,
  PublicShopCatalog,
  PublicShopColorOption,
  PublicShopProduct,
  ShippingOption,
} from "../types";
import {
  createIncomingShopOrderViaRest,
  fetchPublicShopViaRest,
} from "../utils/publicFirestoreRest";
import {
  matchesColorSearchQuery,
  translateColorName,
} from "../utils/colorTranslation";
import { runLocalShopAssistant } from "../utils/localShopAssistant";
import {
  buildOrderShareUrl,
  generateOrderShareToken,
  isSafePublicImageUrl,
  isValidShareToken,
} from "../utils/orderShare";
import {
  generatePromptPayPayload,
  parsePromptPayTarget,
} from "../utils/promptpay";
import {
  fetchPublicShopFromServer,
  getShopCategoriesFromLocation,
  SHOP_SHARE_TITLE,
  submitCustomerOrderToServer,
} from "../utils/shopOrderLink";
import { useLanguage } from "../utils/i18n";
import { useIosScrollLock } from "../utils/iosScrollLock";
import { ResilientImage } from "./ResilientImage";

const SHOP_INITIAL_BATCH = 24;
const SHOP_SCROLL_STEP = 24;

type ShopFontSize = "sm" | "md" | "lg" | "xl";

const SHOP_FONT_SIZE_STORAGE_KEY = "denew_public_shop_font_size";
const SHOP_FONT_ORDER: ShopFontSize[] = ["sm", "md", "lg", "xl"];

const SHOP_FONT_PRESETS: Array<{
  id: ShopFontSize;
  labelTh: string;
  labelZh: string;
  previewClass: string;
}> = [
  { id: "sm", labelTh: "เล็ก", labelZh: "小", previewClass: "text-[12px]" },
  { id: "md", labelTh: "ปกติ", labelZh: "标准", previewClass: "text-[14px]" },
  { id: "lg", labelTh: "ใหญ่", labelZh: "大", previewClass: "text-[17px]" },
  { id: "xl", labelTh: "ใหญ่มาก", labelZh: "特大", previewClass: "text-[20px]" },
];

const SHOP_FONT_CLASSES: Record<
  ShopFontSize,
  {
    productTitle: string;
    newArrivalTitle: string;
    price: string;
    meta: string;
    body: string;
    actionBtn: string;
    modalTitle: string;
    modalPrice: string;
    sectionHeading: string;
  }
> = {
  sm: {
    productTitle: "text-[10.5px] sm:text-[11px] min-h-[28px]",
    newArrivalTitle: "text-[10.5px]",
    price: "text-[15px]",
    meta: "text-[10px]",
    body: "text-[11.5px]",
    actionBtn: "text-[11.5px]",
    modalTitle: "text-[14.5px] sm:text-[15.5px]",
    modalPrice: "text-[19px]",
    sectionHeading: "text-[13px] sm:text-[14px]",
  },
  md: {
    productTitle: "text-[11.5px] sm:text-[12px] min-h-[32px]",
    newArrivalTitle: "text-[11px]",
    price: "text-[16.5px]",
    meta: "text-[10.5px]",
    body: "text-[12.5px]",
    actionBtn: "text-[12px]",
    modalTitle: "text-[15.5px] sm:text-[16.5px]",
    modalPrice: "text-[21px]",
    sectionHeading: "text-[14px] sm:text-[15px]",
  },
  lg: {
    productTitle: "text-[13.5px] sm:text-[14px] min-h-[38px]",
    newArrivalTitle: "text-[12.5px]",
    price: "text-[18.5px]",
    meta: "text-[12px]",
    body: "text-[14px]",
    actionBtn: "text-[13.5px]",
    modalTitle: "text-[18px] sm:text-[19px]",
    modalPrice: "text-[23px]",
    sectionHeading: "text-[15.5px] sm:text-[16.5px]",
  },
  xl: {
    productTitle: "text-[15.5px] sm:text-[16px] min-h-[44px]",
    newArrivalTitle: "text-[14px]",
    price: "text-[20.5px]",
    meta: "text-[13.5px]",
    body: "text-[15.5px]",
    actionBtn: "text-[15px]",
    modalTitle: "text-[20px] sm:text-[22px]",
    modalPrice: "text-[25px]",
    sectionHeading: "text-[17px] sm:text-[18px]",
  },
};

function loadSavedShopFontSize(): ShopFontSize {
  try {
    const raw = window.localStorage.getItem(SHOP_FONT_SIZE_STORAGE_KEY);
    if (raw === "sm" || raw === "md" || raw === "lg" || raw === "xl") {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return "md";
}

function saveShopFontSize(size: ShopFontSize) {
  try {
    window.localStorage.setItem(SHOP_FONT_SIZE_STORAGE_KEY, size);
  } catch {
    // ignore storage errors
  }
}

interface PublicShopOrderViewProps {
  shopToken: string;
  initialCatalog?: PublicShopCatalog | null;
  initialCategories?: string[];
  isPreview?: boolean;
  onClosePreview?: () => void;
}

interface CartItem {
  key: string;
  productId: string;
  sku: string;
  name: string;
  unitPriceThb: number;
  imageUrl?: string;
  colorName?: string;
  colorHex?: string;
  maxStock: number;
  quantity: number;
}

function getCartKey(productId: string, colorName?: string): string {
  return `${productId}::${(colorName || "").trim().toLowerCase()}`;
}

function getShopCartStorageKey(shopToken: string): string {
  return `denew_customer_cart_v1_${shopToken}`;
}

function loadSavedShopCart(shopToken: string): CartItem[] {
  if (typeof window === "undefined" || !shopToken) return [];
  try {
    const raw = window.localStorage.getItem(getShopCartStorageKey(shopToken));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is CartItem =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof (item as CartItem).productId === "string" &&
              typeof (item as CartItem).name === "string" &&
              Number.isFinite(Number((item as CartItem).quantity)) &&
              Number((item as CartItem).quantity) > 0
          )
      )
      .slice(0, 50)
      .map((item) => {
        const qty = Math.max(1, Math.min(999, Math.round(Number(item.quantity))));
        const maxStock = Math.max(
          qty,
          Math.round(Number(item.maxStock) || qty)
        );
        return {
          key: item.key || getCartKey(item.productId, item.colorName),
          productId: item.productId,
          sku: String(item.sku || "SKU"),
          name: String(item.name),
          unitPriceThb: Math.max(0, Number(item.unitPriceThb) || 0),
          imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : undefined,
          colorName:
            typeof item.colorName === "string" && item.colorName.trim()
              ? item.colorName.trim()
              : undefined,
          colorHex:
            typeof item.colorHex === "string" && item.colorHex.trim()
              ? item.colorHex.trim()
              : undefined,
          maxStock,
          quantity: qty,
        };
      });
  } catch {
    return [];
  }
}

function saveShopCart(shopToken: string, items: CartItem[]): void {
  if (typeof window === "undefined" || !shopToken) return;
  try {
    const key = getShopCartStorageKey(shopToken);
    if (items.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(items.slice(0, 50)));
    }
  } catch {
    // Ignore storage quota or Safari Private Browsing restrictions
  }
}

function clearSavedShopCart(shopToken: string): void {
  if (typeof window === "undefined" || !shopToken) return;
  try {
    window.localStorage.removeItem(getShopCartStorageKey(shopToken));
  } catch {
    // Ignore
  }
}

function getEffectiveStock(
  product: PublicShopProduct,
  color?: PublicShopColorOption
): number {
  if (color && typeof color.stock === "number") {
    return Math.max(0, Math.min(product.stock, color.stock));
  }
  return Math.max(0, product.stock);
}

const SHIPPING_CHOICES: {
  id: ShippingOption;
  label: string;
  desc: string;
  icon: string;
}[] = [
  {
    id: "carrier",
    label: "ส่งขนส่งพัสดุ",
    desc: "จัดส่งตามที่อยู่ลูกค้า",
    icon: "local_shipping",
  },
  {
    id: "store_delivery",
    label: "ร้านส่งให้ถึงที่",
    desc: "ทางร้านนำส่งให้ถึงที่อยู่",
    icon: "store",
  },
  {
    id: "store_pickup",
    label: "มารับที่หน้าร้าน",
    desc: "เข้ามารับสินค้าด้วยตนเอง",
    icon: "storefront",
  },
];

export function PublicShopOrderView({
  shopToken,
  initialCatalog = null,
  initialCategories,
  isPreview = false,
  onClosePreview,
}: PublicShopOrderViewProps) {
  const { lang, toggleLang, t } = useLanguage();
  const [catalog, setCatalog] = useState<PublicShopCatalog | null>(
    initialCatalog
  );
  const [loading, setLoading] = useState<boolean>(!initialCatalog);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>(() => {
    if (Array.isArray(initialCategories) && initialCategories.length > 0) {
      return initialCategories;
    }
    return isPreview ? [] : getShopCategoriesFromLocation();
  });
  const [inStockOnly, setInStockOnly] = useState<boolean>(true);
  const [selectedColorByProduct, setSelectedColorByProduct] = useState<
    Record<string, string>
  >({});

  // Top New Arrivals showcase toggle
  const [showNewArrivals, setShowNewArrivals] = useState<boolean>(true);
  const catalogSectionRef = useRef<HTMLDivElement | null>(null);

  // Customer-customizable font size preference (saved in localStorage)
  const [fontSize, setFontSize] = useState<ShopFontSize>(() =>
    loadSavedShopFontSize()
  );
  const [fontMenuOpen, setFontMenuOpen] = useState<boolean>(false);
  const fontMenuRef = useRef<HTMLDivElement | null>(null);
  const fontClasses = SHOP_FONT_CLASSES[fontSize];
  const fontSizeIndex = SHOP_FONT_ORDER.indexOf(fontSize);

  const handleSelectFontSize = useCallback((next: ShopFontSize) => {
    setFontSize(next);
    saveShopFontSize(next);
  }, []);

  const handleStepFontSize = useCallback(
    (delta: -1 | 1) => {
      const nextIdx = Math.max(
        0,
        Math.min(SHOP_FONT_ORDER.length - 1, fontSizeIndex + delta)
      );
      const nextSize = SHOP_FONT_ORDER[nextIdx];
      setFontSize(nextSize);
      saveShopFontSize(nextSize);
    },
    [fontSizeIndex]
  );

  useEffect(() => {
    if (!fontMenuOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (
        fontMenuRef.current &&
        e.target instanceof Node &&
        !fontMenuRef.current.contains(e.target)
      ) {
        setFontMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFontMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [fontMenuOpen]);

  // Conversational Search Assistant state ("ผู้ช่วยค้นหา")
  const [assistantOpen, setAssistantOpen] = useState<boolean>(false);
  const [assistantInput, setAssistantInput] = useState<string>("");
  const [assistantLoading, setAssistantLoading] = useState<boolean>(false);
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [assistantMessages, setAssistantMessages] = useState<
    Array<{ role: "user" | "assistant"; text: string }>
  >([]);
  const [assistantMatchIds, setAssistantMatchIds] = useState<string[] | null>(
    null
  );
  const [assistantFollowUps, setAssistantFollowUps] = useState<string[]>([]);

  // Product detail popup state
  const [activeProductModal, setActiveProductModal] =
    useState<PublicShopProduct | null>(null);
  const [modalQty, setModalQty] = useState<number>(1);
  const [customColorInput, setCustomColorInput] = useState<string>("");
  const [addedToast, setAddedToast] = useState<string | null>(null);

  const [cart, setCart] = useState<CartItem[]>(() =>
    isPreview ? [] : loadSavedShopCart(shopToken)
  );
  const [showCheckout, setShowCheckout] = useState(false);

  // Lock background page scroll on iOS/iPadOS whenever product popup or checkout sheet is open
  useIosScrollLock(Boolean(activeProductModal || showCheckout));

  // Persist customer's own cart on this device so items stay if they leave and reopen the link
  useEffect(() => {
    if (isPreview) return;
    saveShopCart(shopToken, cart);
  }, [cart, shopToken, isPreview]);

  // Reconcile saved cart items with latest catalog prices, images, and available stock
  useEffect(() => {
    if (!catalog) return;
    setCart((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next: CartItem[] = [];
      for (const item of prev) {
        const prod = catalog.products.find((p) => p.id === item.productId);
        if (!prod) {
          changed = true;
          continue;
        }
        const matchedColor =
          item.colorName && prod.colors
            ? prod.colors.find(
                (c) =>
                  c.name.trim().toLowerCase() ===
                  item.colorName!.trim().toLowerCase()
              )
            : undefined;
        // Preserve customer-typed custom colors instead of dropping cart item when not in preset colors
        const liveMaxStock = getEffectiveStock(prod, matchedColor);
        if (liveMaxStock <= 0) {
          changed = true;
          continue;
        }
        const liveQty = Math.min(liveMaxStock, item.quantity);
        const liveImg =
          matchedColor?.imageUrl ||
          prod.thumbUrl ||
          prod.mediumUrl ||
          prod.imageUrl ||
          prod.image ||
          item.imageUrl;
        if (
          liveQty !== item.quantity ||
          liveMaxStock !== item.maxStock ||
          prod.sellPriceThb !== item.unitPriceThb ||
          prod.name !== item.name ||
          prod.sku !== item.sku ||
          liveImg !== item.imageUrl
        ) {
          changed = true;
        }
        next.push({
          ...item,
          sku: prod.sku,
          name: prod.name,
          unitPriceThb: prod.sellPriceThb,
          imageUrl: liveImg,
          colorName: matchedColor?.name ?? item.colorName,
          colorHex: matchedColor?.hex ?? item.colorHex,
          maxStock: liveMaxStock,
          quantity: liveQty,
        });
      }
      return changed ? next : prev;
    });
  }, [catalog]);

  // Checkout customer form
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerLineId, setCustomerLineId] = useState("");
  const [shippingOption, setShippingOption] =
    useState<ShippingOption>("carrier");
  const [shippingAddress, setShippingAddress] = useState("");
  const [orderNote, setOrderNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Order confirmation receipt state
  const [confirmedOrder, setConfirmedOrder] = useState<{
    order: IncomingShopOrder;
    storeName: string;
    promptPayId?: string;
    promptPayName?: string;
  } | null>(null);
  const [receiptQrDataUrl, setReceiptQrDataUrl] = useState<string | null>(null);
  const [copiedTrackLink, setCopiedTrackLink] = useState(false);

  const loadCatalog = useCallback(
    async (silent = false) => {
      if (!isValidShareToken(shopToken)) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      if (!silent) setRefreshing(true);
      try {
        // 1. Lightweight direct Firestore REST fetch (zero Firebase SDK bundle on customer link!)
        const fromCloud = await fetchPublicShopViaRest(shopToken);
        if (fromCloud) {
          setCatalog(fromCloud);
          setNotFound(false);
          return;
        }
        // 2. Fallback to built-in Express endpoint if running with local dev server
        const fromServer = await fetchPublicShopFromServer(shopToken);
        if (fromServer) {
          setCatalog(fromServer);
          setNotFound(false);
          return;
        }
        if (!initialCatalog) {
          setCatalog((prev) => {
            if (!prev) setNotFound(true);
            return prev;
          });
        }
      } finally {
        setLoading(false);
        if (!silent) setRefreshing(false);
      }
    },
    [shopToken, initialCatalog]
  );

  useEffect(() => {
    if (initialCatalog) {
      setCatalog(initialCatalog);
      setLoading(false);
      setNotFound(false);
    }
  }, [initialCatalog]);

  useEffect(() => {
    if (isPreview && initialCatalog) return;
    if (!isValidShareToken(shopToken)) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        setLoading(false);
      }
    }, 10_000);

    void loadCatalog(true).finally(() => {
      window.clearTimeout(timeoutId);
    });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [shopToken, isPreview, initialCatalog, loadCatalog]);

  useEffect(() => {
    if (!catalog || isPreview) return;
    const prevTitle = document.title;
    document.title = SHOP_SHARE_TITLE;
    return () => {
      document.title = prevTitle;
    };
  }, [catalog, isPreview]);

  // Generate dynamic PromptPay QR after order is placed (if shop configured PromptPay)
  useEffect(() => {
    let active = true;
    const ppId = confirmedOrder?.promptPayId;
    const total = confirmedOrder?.order.totalThb || 0;
    if (!ppId || total <= 0) {
      setReceiptQrDataUrl(null);
      return;
    }
    const parsed = parsePromptPayTarget(ppId);
    if (!parsed.valid) {
      setReceiptQrDataUrl(null);
      return;
    }
    try {
      const payload = generatePromptPayPayload(parsed.digits, total);
      if (!payload) {
        setReceiptQrDataUrl(null);
        return;
      }
      void import("qrcode")
        .then(({ default: QRCode }) =>
          QRCode.toDataURL(payload, {
            width: 300,
            margin: 2,
            color: { dark: "#113566", light: "#ffffff" },
          })
        )
        .then((url) => {
          if (active) setReceiptQrDataUrl(url);
        })
        .catch(() => {
          if (active) setReceiptQrDataUrl(null);
        });
    } catch {
      setReceiptQrDataUrl(null);
    }
    return () => {
      active = false;
    };
  }, [confirmedOrder]);

  const categories = useMemo(() => {
    if (!catalog) return [];
    const fromProducts = catalog.products
      .map((p) => p.category)
      .filter((c) => Boolean(c && c.trim()));
    return Array.from(new Set([...catalog.categories, ...fromProducts]));
  }, [catalog]);

  // Featured New Arrivals at top of storefront: prioritize newest item per category first so shoppers can jump into fresh categories
  const newArrivalShowcase = useMemo(() => {
    if (!catalog || catalog.products.length === 0) return [];
    const inStock = catalog.products.filter((p) => p.stock > 0);
    const pool = inStock.length > 0 ? inStock : catalog.products;

    const categoryCountMap = new Map<string, number>();
    for (const p of pool) {
      const cat = (p.category || "").trim();
      if (!cat) continue;
      categoryCountMap.set(cat, (categoryCountMap.get(cat) ?? 0) + 1);
    }

    const picked: PublicShopProduct[] = [];
    const pickedIds = new Set<string>();
    const seenCategories = new Set<string>();

    // Pass 1: newest arrival from each distinct category
    for (const p of pool) {
      const cat = (p.category || "").trim();
      if (cat && !seenCategories.has(cat)) {
        seenCategories.add(cat);
        picked.push(p);
        pickedIds.add(p.id);
        if (picked.length >= 8) break;
      }
    }
    // Pass 2: fill remaining slots up to 8 with next newest arrivals
    if (picked.length < 8) {
      for (const p of pool) {
        if (pickedIds.has(p.id)) continue;
        picked.push(p);
        pickedIds.add(p.id);
        if (picked.length >= 8) break;
      }
    }

    return picked.map((product) => ({
      product,
      categoryCount: categoryCountMap.get((product.category || "").trim()) ?? 1,
    }));
  }, [catalog]);

  const handleEnterCategoryFromNewArrivals = (categoryName: string) => {
    const cleanCat = categoryName.trim();
    if (!cleanCat) return;
    setSearchQuery("");
    if (assistantMatchIds !== null) {
      setAssistantMatchIds(null);
      setAssistantFollowUps([]);
    }
    setSelectedCategories([cleanCat]);
    setVisibleCount(SHOP_INITIAL_BATCH);
    window.requestAnimationFrame(() => {
      catalogSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  const clearAssistantSearch = () => {
    setAssistantMessages([]);
    setAssistantMatchIds(null);
    setAssistantFollowUps([]);
    setAssistantError(null);
    setAssistantInput("");
  };

  const askShopAssistant = useCallback(
    async (rawQuestion: string) => {
      const q = rawQuestion.trim().slice(0, 300);
      if (!q || !catalog || catalog.products.length === 0 || assistantLoading) {
        return;
      }
      setAssistantOpen(true);
      setAssistantInput("");
      setAssistantError(null);
      setAssistantLoading(true);
      const nextHistory = [...assistantMessages, { role: "user" as const, text: q }];
      setAssistantMessages(nextHistory);

      const applyAssistantResult = (result: {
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
        // Reset category filter & text query so matched items from any category appear clearly
        setSelectedCategories([]);
        if (searchQuery.trim()) setSearchQuery("");
        setVisibleCount(SHOP_INITIAL_BATCH);
      };

      const runFallback = () => {
        const localResult = runLocalShopAssistant({
          question: q,
          lang,
          products: catalog.products,
        });
        applyAssistantResult(localResult);
      };

      try {
        const compactCatalog = catalog.products.slice(0, 400).map((p) => ({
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
              lang,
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
          error?: string;
          reply?: string;
          matchedProductIds?: string[];
          followUpSuggestions?: string[];
        };
        if (!data.ok) {
          runFallback();
          return;
        }

        const matched = Array.isArray(data.matchedProductIds)
          ? data.matchedProductIds.filter(
              (id): id is string => typeof id === "string"
            )
          : [];
        const followUps = Array.isArray(data.followUpSuggestions)
          ? data.followUpSuggestions
              .filter(
                (s): s is string => typeof s === "string" && s.trim().length > 0
              )
              .slice(0, 3)
          : [];
        applyAssistantResult({
          reply: (data.reply || "").trim(),
          matchedProductIds: matched,
          followUpSuggestions: followUps,
        });
      } catch {
        runFallback();
      } finally {
        setAssistantLoading(false);
      }
    },
    [assistantLoading, assistantMessages, catalog, lang, searchQuery]
  );

  const toggleCategoryFilter = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [visibleCount, setVisibleCount] = useState(SHOP_INITIAL_BATCH);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const assistantMatchRankMap = useMemo(() => {
    const map = new Map<string, number>();
    if (assistantMatchIds) {
      assistantMatchIds.forEach((id, idx) => {
        if (!map.has(id)) map.set(id, idx);
      });
    }
    return map;
  }, [assistantMatchIds]);

  const filteredProducts = useMemo(() => {
    if (!catalog) return [];
    const q = deferredSearchQuery.trim().toLowerCase();

    // When conversational assistant has ranked results, show them in relevance order
    if (assistantMatchIds !== null) {
      const byId = new Map(catalog.products.map((p) => [p.id, p]));
      const ranked: PublicShopProduct[] = [];
      for (const id of assistantMatchIds) {
        const prod = byId.get(id);
        if (!prod) continue;
        if (
          selectedCategories.length > 0 &&
          !selectedCategories.includes(prod.category)
        ) {
          continue;
        }
        if (q) {
          const colorMatch = prod.colors?.some((c) =>
            matchesColorSearchQuery(c.name, q)
          );
          if (
            !prod.name.toLowerCase().includes(q) &&
            !prod.sku.toLowerCase().includes(q) &&
            !prod.category.toLowerCase().includes(q) &&
            !(prod.searchTags || "").toLowerCase().includes(q) &&
            !colorMatch
          ) {
            continue;
          }
        }
        ranked.push(prod);
      }
      return ranked;
    }

    return catalog.products.filter((p) => {
      if (inStockOnly && p.stock <= 0) return false;
      if (
        selectedCategories.length > 0 &&
        !selectedCategories.includes(p.category)
      ) {
        return false;
      }
      if (!q) return true;
      const colorMatch = p.colors?.some((c) =>
        matchesColorSearchQuery(c.name, q)
      );
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.searchTags || "").toLowerCase().includes(q) ||
        Boolean(colorMatch)
      );
    });
  }, [
    catalog,
    deferredSearchQuery,
    selectedCategories,
    inStockOnly,
    assistantMatchIds,
  ]);

  useEffect(() => {
    setVisibleCount(SHOP_INITIAL_BATCH);
  }, [deferredSearchQuery, selectedCategories, inStockOnly, assistantMatchIds]);

  const hasMoreShopProducts = visibleCount < filteredProducts.length;
  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleCount),
    [filteredProducts, visibleCount]
  );

  useEffect(() => {
    if (!hasMoreShopProducts) return;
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
            Math.min(prev + SHOP_SCROLL_STEP, filteredProducts.length)
          );
        }
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreShopProducts, filteredProducts.length]);

  const totalCartItems = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const totalCartThb = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity * item.unitPriceThb, 0),
    [cart]
  );

  const getSelectedColorForProduct = (
    product: PublicShopProduct
  ): PublicShopColorOption | undefined => {
    if (!product.colors || product.colors.length === 0) return undefined;
    const savedName = selectedColorByProduct[product.id];
    if (savedName) {
      const found = product.colors.find((c) => c.name === savedName);
      if (found) return found;
    }
    const firstInStock = product.colors.find(
      (c) => typeof c.stock !== "number" || c.stock > 0
    );
    return firstInStock || product.colors[0];
  };

  const getCartQty = (productId: string, colorName?: string): number => {
    const key = getCartKey(productId, colorName);
    return cart.find((c) => c.key === key)?.quantity || 0;
  };

  const handleAddToCart = (
    product: PublicShopProduct,
    color?: PublicShopColorOption,
    quantityToAdd = 1
  ) => {
    const maxStock = getEffectiveStock(product, color);
    if (maxStock <= 0) return;
    const safeDelta = Math.max(1, Math.min(maxStock, Math.round(quantityToAdd)));

    const key = getCartKey(product.id, color?.name);
    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        if (existing.quantity >= maxStock) return prev;
        return prev.map((c) =>
          c.key === key
            ? {
                ...c,
                quantity: Math.min(maxStock, c.quantity + safeDelta),
                maxStock,
              }
            : c
        );
      }
      return [
        ...prev,
        {
          key,
          productId: product.id,
          sku: product.sku,
          name: product.name,
          unitPriceThb: product.sellPriceThb,
          imageUrl:
            color?.imageUrl ||
            product.thumbUrl ||
            product.mediumUrl ||
            product.imageUrl ||
            product.image,
          colorName: color?.name,
          colorHex: color?.hex,
          maxStock,
          quantity: safeDelta,
        },
      ];
    });
  };

  const openProductPopup = (product: PublicShopProduct) => {
    setActiveProductModal(product);
    setModalQty(1);
    setCustomColorInput("");
  };

  const handleUpdateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.key !== key) return item;
          const next = item.quantity + delta;
          if (next <= 0) return null;
          return { ...item, quantity: Math.min(item.maxStock, next) };
        })
        .filter((item): item is CartItem => item !== null)
    );
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || cart.length === 0) return;
    setSubmitError(null);

    const cleanName = customerName.trim();
    const cleanPhone = customerPhone.trim();
    const cleanAddress = shippingAddress.trim();

    if (!cleanName) {
      setSubmitError("กรุณากรอกชื่อผู้สั่งซื้อหรือชื่อร้าน");
      return;
    }
    if (cleanPhone.replace(/\D/g, "").length < 8) {
      setSubmitError("กรุณากรอกเบอร์โทรศัพท์ที่ติดต่อได้");
      return;
    }
    if (shippingOption !== "store_pickup" && !cleanAddress) {
      setSubmitError("กรุณากรอกที่อยู่สำหรับจัดส่งสินค้า");
      return;
    }

    if (isPreview) {
      setSubmitError(
        "โหมดตัวอย่างสำหรับเจ้าของร้าน — กดคัดลอกลิงก์ส่งให้ลูกค้าเพื่อทดสอบสั่งซื้อจริง"
      );
      return;
    }

    setSubmitting(true);
    try {
      const nowLabel = (() => {
        try {
          return new Date().toLocaleString("th-TH", {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          });
        } catch {
          return "วันนี้";
        }
      })();

      // Build authoritative order directly from loaded catalog (re-checking stock & prices)
      const catalogItems = cart.map((item) => {
        const matchedProd = catalog?.products.find((p) => p.id === item.productId);
        const unitPrice = matchedProd ? matchedProd.sellPriceThb : item.unitPriceThb;
        return {
          productId: item.productId,
          sku: matchedProd?.sku || item.sku,
          name: matchedProd?.name || item.name,
          quantity: item.quantity,
          unitPriceThb: unitPrice,
          imageUrl: item.imageUrl,
          colorName: item.colorName,
          colorHex: item.colorHex,
        };
      });

      const computedTotalThb = Number(
        catalogItems
          .reduce((sum, item) => sum + item.unitPriceThb * item.quantity, 0)
          .toFixed(2)
      );

      let confirmed: IncomingShopOrder | null = null;
      let storeNameOut = catalog?.storeName || "ร้านจง Dénew Bag Store";
      let promptPayIdOut = catalog?.promptPayId;
      let promptPayNameOut = catalog?.promptPayName;

      // 1. Save directly to Firestore incomingOrders dropbox FIRST (works 100% free on Vercel & Cloud Run without backend server!)
      if (catalog?.ownerUid) {
        const directOrder: IncomingShopOrder = {
          orderId: `shopord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          shopToken,
          ownerUid: catalog.ownerUid,
          shareToken: generateOrderShareToken(),
          customerName: cleanName,
          customerPhone: cleanPhone,
          customerLineId: customerLineId.trim() || undefined,
          shippingOption,
          shippingAddress: cleanAddress || undefined,
          note: orderNote.trim() || undefined,
          totalThb: computedTotalThb,
          status: "new",
          createdAtLabel: nowLabel,
          items: catalogItems,
        };
        const savedCloud = await createIncomingShopOrderViaRest(shopToken, directOrder);
        if (savedCloud) {
          confirmed = directOrder;
        }
      }

      // 2. Fallback to built-in Express server endpoint only if direct Firestore write wasn't available
      if (!confirmed) {
        const result = await submitCustomerOrderToServer(shopToken, {
          customerName: cleanName,
          customerPhone: cleanPhone,
          customerLineId: customerLineId.trim() || undefined,
          shippingOption,
          shippingAddress: cleanAddress || undefined,
          note: orderNote.trim() || undefined,
          items: catalogItems,
        });
        if (!result.ok || !result.order) {
          setSubmitError(
            result.error ||
              "ไม่สามารถส่งคำสั่งซื้อได้ กรุณาตรวจสอบอินเทอร์เน็ตหรือติดต่อร้านค้า"
          );
          return;
        }
        confirmed = result.order;
        storeNameOut = result.storeName || storeNameOut;
        promptPayIdOut = result.promptPayId || promptPayIdOut;
        promptPayNameOut = result.promptPayName || promptPayNameOut;
      }

      setConfirmedOrder({
        order: confirmed,
        storeName: storeNameOut,
        promptPayId: promptPayIdOut,
        promptPayName: promptPayNameOut,
      });
      setCart([]);
      clearSavedShopCart(shopToken);
      setShowCheckout(false);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center">
          <span className="material-symbols-outlined text-[26px]">
            storefront
          </span>
        </div>
        <p className="text-[15px] font-semibold text-on-surface">
          กำลังโหลดรายการสินค้าในคลัง...
        </p>
        <p className="text-[12px] text-on-surface-variant">
          โปรดรอสักครู่ ระบบกำลังดึงสต็อกพร้อมส่งล่าสุด
        </p>
      </div>
    );
  }

  if (notFound || !catalog) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-md bg-white border border-outline-variant/45 rounded-2xl p-6 shadow-sm flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-error-container/60 text-error flex items-center justify-center">
            <span className="material-symbols-outlined text-[30px]">
              storefront
            </span>
          </div>
          <h1 className="text-[18px] font-bold text-on-surface">
            ไม่พบลิงก์สั่งซื้อสินค้านี้
          </h1>
          <p className="text-[13px] text-on-surface-variant leading-relaxed">
            ลิงก์สั่งซื้ออาจไม่ถูกต้อง หรือร้านค้าสร้างลิงก์ใหม่แล้ว กรุณาติดต่อร้านค้าเพื่อขอลิงก์สั่งซื้อล่าสุด
          </p>
          <div className="flex items-center gap-2 mt-2">
            <button
              type="button"
              onClick={() => void loadCatalog(false)}
              className="h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">
                refresh
              </span>
              <span>ลองใหม่อีกครั้ง</span>
            </button>
            {isPreview && onClosePreview && (
              <button
                type="button"
                onClick={onClosePreview}
                className="h-10 px-4 rounded-xl bg-surface-container text-on-surface text-[13px] font-semibold cursor-pointer"
              >
                ปิดตัวอย่าง
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!catalog.enabled && !isPreview) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-md bg-white border border-outline-variant/45 rounded-2xl p-6 shadow-sm flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-tertiary-fixed/70 text-on-tertiary-fixed flex items-center justify-center">
            <span className="material-symbols-outlined text-[30px]">
              pause_circle
            </span>
          </div>
          <h1 className="text-[18px] font-bold text-on-surface">
            {catalog.storeName} ปิดรับออเดอร์ออนไลน์ชั่วคราว
          </h1>
          <p className="text-[13px] text-on-surface-variant leading-relaxed">
            ขณะนี้ทางร้านหยุดรับคำสั่งซื้อผ่านลิงก์ชั่วคราว กรุณาติดต่อร้านค้าโดยตรงหรือลองเปิดใหม่อีกครั้งในภายหลัง
          </p>
        </div>
      </div>
    );
  }

  // Order Confirmation Screen
  if (confirmedOrder) {
    const trackUrl = buildOrderShareUrl(confirmedOrder.order.shareToken);
    const parsedPp = confirmedOrder.promptPayId
      ? parsePromptPayTarget(confirmedOrder.promptPayId)
      : null;

    return (
      <div className="min-h-screen bg-white text-on-surface pb-12">
        <header className="bg-white border-b border-outline-variant/35">
          <div className="max-w-xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[24px]">
                  check_circle
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-secondary">
                  {t("ส่งคำสั่งซื้อสำเร็จแล้ว", "订单提交成功")}
                </p>
                <h1 className="text-[17px] font-bold text-on-surface truncate">
                  {confirmedOrder.storeName}
                </h1>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleLang}
              className="h-8 px-2.5 rounded-full bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <span className={lang === "th" ? "text-primary font-extrabold" : "text-on-surface-variant/65"}>
                ไทย
              </span>
              <span className="text-outline-variant">/</span>
              <span className={lang === "zh" ? "text-primary font-extrabold" : "text-on-surface-variant/65"}>
                中文
              </span>
            </button>
          </div>
        </header>

        <main className="max-w-xl mx-auto px-4 pt-5 flex flex-col gap-4">
          <section className="rounded-2xl border border-secondary/35 bg-[#e8fbf0]/60 p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <p className="text-[12px] text-on-surface-variant">
                  หมายเลขคำสั่งซื้อของคุณ
                </p>
                <p className="text-[20px] font-bold text-on-surface tabular-nums">
                  #{confirmedOrder.order.orderId}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[12px] text-on-surface-variant">ยอดรวมสุทธิ</p>
                <p className="text-[22px] font-bold text-primary tabular-nums">
                  ฿{confirmedOrder.order.totalThb.toLocaleString()}
                </p>
              </div>
            </div>
            <p className="text-[12.5px] text-on-surface-variant leading-relaxed">
              ร้านได้รับออเดอร์ของคุณ{" "}
              <span className="font-semibold text-on-surface">
                {confirmedOrder.order.customerName}
              </span>{" "}
              เรียบร้อยแล้ว สามารถกดดูสถานะการจัดเตรียมและเลขพัสดุได้ตลอดเวลาจากปุ่มด้านล่าง
            </p>
          </section>

          {/* Optional PromptPay Dynamic QR */}
          {receiptQrDataUrl && parsedPp?.valid && (
            <section className="rounded-2xl border border-outline-variant/45 bg-white p-4 shadow-xs flex flex-col items-center gap-2.5 text-center">
              <div className="flex items-center gap-1.5 text-[#113566] font-bold text-[14px]">
                <span className="material-symbols-outlined text-[20px]">
                  qr_code_2
                </span>
                <span>สแกนชำระเงินพร้อมเพย์ (ยอดตรงอัตโนมัติ)</span>
              </div>
              <img
                src={receiptQrDataUrl}
                alt="PromptPay QR"
                loading="lazy"
                decoding="async"
                className="w-52 h-52 rounded-xl border border-outline-variant/40 bg-white p-2"
              />
              <div className="text-[12px] text-on-surface-variant space-y-0.5">
                <p className="font-semibold text-on-surface">
                  {confirmedOrder.promptPayName || confirmedOrder.storeName}
                </p>
                <p className="font-mono">{parsedPp.formattedDisplay}</p>
                <p className="text-[15px] font-bold text-primary tabular-nums">
                  ยอดโอน ฿{confirmedOrder.order.totalThb.toLocaleString()}
                </p>
              </div>
              <a
                href={receiptQrDataUrl}
                download={`QR-${confirmedOrder.order.orderId}.png`}
                className="h-9 px-3.5 rounded-xl bg-[#113566] text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[16px]">
                  download
                </span>
                <span>บันทึกรูป QR ชำระเงิน</span>
              </a>
            </section>
          )}

          {/* Ordered Items */}
          <section className="rounded-2xl border border-outline-variant/40 bg-white p-4 flex flex-col gap-2.5">
            <h2 className="text-[14px] font-bold text-on-surface">
              รายการที่สั่งซื้อ ({confirmedOrder.order.items.length} รายการ)
            </h2>
            <div className="flex flex-col gap-2">
              {confirmedOrder.order.items.map((item, idx) => {
                const matchedProd = catalog?.products.find(
                  (p) => p.id === item.productId || p.sku === item.sku
                );
                const matchedColor = item.colorName
                  ? matchedProd?.colors?.find(
                      (c) =>
                        c.name.trim().toLowerCase() ===
                        item.colorName?.trim().toLowerCase()
                    )
                  : undefined;
                const imgSrc =
                  item.imageUrl ||
                  matchedColor?.imageUrl ||
                  matchedProd?.imageUrl;
                const fallbackSrc =
                  matchedProd?.imageUrl && matchedProd.imageUrl !== imgSrc
                    ? matchedProd.imageUrl
                    : undefined;
                return (
                  <div
                    key={`${item.productId}-${item.colorName || idx}`}
                    className="flex items-center justify-between gap-2.5 text-[13px] py-2 border-b border-surface-container last:border-b-0"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ResilientImage
                        src={imgSrc}
                        fallbackSrc={fallbackSrc}
                        alt={item.name}
                        className="w-12 h-12 rounded-lg object-cover shrink-0 bg-surface-container border border-outline-variant/30"
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-on-surface truncate">
                          {item.name}
                        </p>
                        <p className="text-[11.5px] text-on-surface-variant flex items-center gap-1 flex-wrap">
                          <span>{item.sku}</span>
                          {item.colorName && (
                            <span className="inline-flex items-center gap-1">
                              <span>·</span>
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                                style={{
                                  backgroundColor: item.colorHex || "#94a3b8",
                                }}
                              />
                              <span>
                                {t("สี", "颜色")}
                                {translateColorName(item.colorName, lang)}
                              </span>
                            </span>
                          )}
                          <span>· x{item.quantity}</span>
                        </p>
                      </div>
                    </div>
                    <span className="font-bold text-on-surface tabular-nums shrink-0">
                      ฿{(item.quantity * item.unitPriceThb).toLocaleString()}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Actions */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <a
              href={trackUrl}
              className="flex-1 h-11 px-4 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-semibold flex items-center justify-center gap-1.5 shadow-xs"
            >
              <span className="material-symbols-outlined text-[19px]">
                local_shipping
              </span>
              <span>ติดตามสถานะออเดอร์นี้</span>
            </a>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(trackUrl);
                  setCopiedTrackLink(true);
                  setTimeout(() => setCopiedTrackLink(false), 2000);
                } catch {
                  // ignore
                }
              }}
              className="h-11 px-4 rounded-xl bg-surface-container text-on-surface hover:bg-surface-container-high text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">
                {copiedTrackLink ? "check" : "content_copy"}
              </span>
              <span>
                {copiedTrackLink ? "คัดลอกลิงก์แล้ว" : "คัดลอกลิงก์เช็กสถานะ"}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setConfirmedOrder(null);
              void loadCatalog(true);
            }}
            className="h-10 rounded-xl border border-outline-variant/50 text-on-surface-variant hover:text-on-surface text-[13px] font-semibold cursor-pointer"
          >
            กลับไปเลือกสินค้าเพิ่ม
          </button>
        </main>
      </div>
    );
  }

  const inStockProductsCount = catalog.products.filter((p) => p.stock > 0).length;

  return (
    <div className="min-h-screen bg-white text-on-surface pb-28">
      {/* Preview Banner when opened by shop owner */}
      {isPreview && onClosePreview && (
        <div className="sticky top-0 z-40 bg-on-surface text-surface px-4 py-2.5 flex items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2 text-[12px] font-medium min-w-0">
            <span className="material-symbols-outlined text-[17px] text-primary-fixed shrink-0">
              visibility
            </span>
            <span className="truncate">
              ตัวอย่างหน้าสั่งซื้อที่ลูกค้าจะเห็น (เห็นเฉพาะสินค้าในคลัง ไม่เห็นข้อมูลร้านอื่น)
            </span>
          </div>
          <button
            type="button"
            onClick={onClosePreview}
            className="h-8 px-3 rounded-lg bg-white text-on-surface text-[12px] font-bold shrink-0 cursor-pointer hover:opacity-90"
          >
            กลับหน้าจัดการร้าน
          </button>
        </div>
      )}

      {/* Clean Minimal Storefront Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-outline-variant/40">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <img
              src="/icon.svg"
              alt="ร้านจง หาดใหญ่ Dénewbagstore"
              referrerPolicy="no-referrer"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl shrink-0 shadow-xs object-cover"
            />
            <div className="min-w-0">
              <h1 className="text-[13.5px] sm:text-[16px] font-bold text-on-surface truncate leading-tight">
                {t(SHOP_SHARE_TITLE, "สั่งซื้อสินค้า ร้านจง หาดใหญ่ Dénewbagstore")}
              </h1>
              <p className="text-[11px] sm:text-[11.5px] text-on-surface-variant truncate tabular-nums">
                {t(
                  `สินค้าพร้อมส่งในคลัง ${inStockProductsCount} รุ่น · แตะสินค้าเพื่อเลือกสีและสั่งซื้อ`,
                  `现货库存 ${inStockProductsCount} 款 · 点击商品查看详情并加入购物车`
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Customer Font Size Customizer ("ขนาดตัวอักษร") */}
            <div ref={fontMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setFontMenuOpen((prev) => !prev)}
                aria-expanded={fontMenuOpen}
                aria-haspopup="dialog"
                aria-label={t("ตั้งค่าขนาดตัวอักษร", "调整字体大小")}
                title={t("ตั้งค่าขนาดตัวอักษร", "调整字体大小")}
                className={`h-9 px-2 sm:px-2.5 rounded-xl border text-[12px] font-bold flex items-center gap-1 shrink-0 cursor-pointer active:scale-95 transition-colors whitespace-nowrap ${
                  fontMenuOpen || fontSize !== "md"
                    ? "bg-primary-fixed/80 border-primary/50 text-on-primary-fixed"
                    : "bg-surface-container-low hover:bg-surface-container border-outline-variant/60 text-on-surface"
                }`}
              >
                <span className="leading-none tracking-tight">
                  <span className="text-[11px]">ก</span>
                  <span className="text-[14px]">ก</span>
                </span>
                <span className="hidden md:inline text-[11.5px]">
                  {t("อักษร", "字号")}
                </span>
              </button>

              {fontMenuOpen && (
                <div
                  role="dialog"
                  aria-label={t("ตั้งค่าขนาดตัวอักษร", "调整字体大小")}
                  className="fixed top-[60px] left-3 right-3 sm:left-auto sm:top-auto sm:absolute sm:right-0 sm:mt-2 sm:w-[296px] rounded-2xl bg-white border border-outline-variant/60 shadow-xl p-3.5 z-50 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-on-surface">
                      {t("ขนาดตัวอักษร", "字体大小")}
                    </span>
                    {fontSize !== "md" && (
                      <button
                        type="button"
                        onClick={() => handleSelectFontSize("md")}
                        className="text-[11.5px] font-semibold text-primary hover:underline cursor-pointer"
                      >
                        {t("ค่าเริ่มต้น", "恢复默认")}
                      </button>
                    )}
                  </div>

                  {/* Quick Stepper (− / Current / +) */}
                  <div className="flex items-center justify-between gap-2 bg-surface-container-low rounded-xl p-1 border border-outline-variant/45">
                    <button
                      type="button"
                      disabled={fontSizeIndex <= 0}
                      onClick={() => handleStepFontSize(-1)}
                      aria-label={t("ลดขนาดตัวอักษร", "缩小字体")}
                      className="h-9 px-3 rounded-lg bg-white hover:bg-surface-container text-on-surface font-bold text-[13px] flex items-center justify-center gap-0.5 shadow-2xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <span>ก−</span>
                    </button>
                    <span className="text-[12.5px] font-bold text-on-surface text-center px-1 whitespace-nowrap">
                      {t(
                        SHOP_FONT_PRESETS[fontSizeIndex].labelTh,
                        SHOP_FONT_PRESETS[fontSizeIndex].labelZh
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={fontSizeIndex >= SHOP_FONT_ORDER.length - 1}
                      onClick={() => handleStepFontSize(1)}
                      aria-label={t("เพิ่มขนาดตัวอักษร", "放大字体")}
                      className="h-9 px-3 rounded-lg bg-white hover:bg-surface-container text-on-surface font-bold text-[14px] flex items-center justify-center gap-0.5 shadow-2xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <span>ก+</span>
                    </button>
                  </div>

                  {/* Direct 4-Level Preset Buttons */}
                  <div className="grid grid-cols-4 gap-1.5">
                    {SHOP_FONT_PRESETS.map((preset) => {
                      const active = fontSize === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSelectFontSize(preset.id)}
                          className={`min-h-[52px] px-1 py-1.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                            active
                              ? "bg-primary text-on-primary border-primary shadow-2xs"
                              : "bg-surface-container-low/70 hover:bg-surface-container border-outline-variant/45 text-on-surface"
                          }`}
                        >
                          <span className={`${preset.previewClass} font-bold leading-none`}>
                            ก
                          </span>
                          <span className="text-[10.5px] font-semibold leading-tight whitespace-nowrap">
                            {t(preset.labelTh, preset.labelZh)}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Live Size Preview */}
                  <div className="rounded-xl bg-surface-container-low/70 border border-outline-variant/35 px-2.5 py-2 flex items-center justify-between gap-2">
                    <span
                      className={`${fontClasses.productTitle} min-h-0 font-semibold text-on-surface truncate`}
                    >
                      {t("ตัวอย่างชื่อกระเป๋าสะพาย", "示例：经典百搭斜挎包")}
                    </span>
                    <span
                      className={`${fontClasses.price} font-bold text-primary tabular-nums shrink-0`}
                    >
                      ฿290
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Thai / Chinese Language Switcher for Customers */}
            <button
              type="button"
              onClick={toggleLang}
              aria-label={t("สลับภาษาไทย / จีน", "切换泰语 / 中文")}
              className="h-9 px-2 sm:px-2.5 rounded-full bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-[11px] sm:text-[11.5px] font-bold flex items-center gap-1 shrink-0 cursor-pointer active:scale-95 transition-colors whitespace-nowrap"
            >
              <span
                className={
                  lang === "th"
                    ? "text-primary font-extrabold"
                    : "text-on-surface-variant/65"
                }
              >
                ไทย
              </span>
              <span className="text-outline-variant">/</span>
              <span
                className={
                  lang === "zh"
                    ? "text-primary font-extrabold"
                    : "text-on-surface-variant/65"
                }
              >
                中文
              </span>
            </button>

            {!isPreview && (
              <button
                type="button"
                onClick={() => void loadCatalog(false)}
                disabled={refreshing}
                aria-label={t("อัปเดตสต็อกล่าสุด", "刷新最新库存")}
                className="h-9 px-2 sm:px-2.5 rounded-xl bg-surface-container-low border border-outline-variant/45 text-[12px] font-semibold text-on-surface-variant hover:text-primary flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <span
                  className={`material-symbols-outlined text-[17px] ${
                    refreshing ? "animate-spin" : ""
                  }`}
                >
                  refresh
                </span>
                <span className="hidden lg:inline">
                  {t("เช็กสต็อกสด", "刷新库存")}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCheckout(true)}
              className="h-9 px-2.5 sm:px-3 rounded-xl bg-primary text-on-primary hover:bg-primary-dim text-[12px] sm:text-[12.5px] font-semibold flex items-center gap-1 sm:gap-1.5 shadow-xs cursor-pointer transition-colors whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px]">
                shopping_cart
              </span>
              <span className="tabular-nums">
                {t("ตะกร้า", "购物车")}
                {totalCartItems > 0 ? ` (${totalCartItems})` : ""}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Brief Added-to-Cart Feedback Toast */}
      {addedToast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[60] px-4 py-2 rounded-full bg-on-surface text-surface text-[12.5px] font-semibold shadow-lg flex items-center gap-1.5 whitespace-nowrap">
          <span className="material-symbols-outlined text-[17px] text-[#7ce0b5]">
            check_circle
          </span>
          <span>{addedToast}</span>
        </div>
      )}

      {/* Main Catalog Area */}
      <main className="max-w-7xl mx-auto px-2.5 sm:px-4 pt-4 flex flex-col gap-4">
        {/* Top New Arrivals Showcase Window ("สินค้าเข้าใหม่") — tap any item to jump straight into its category */}
        {newArrivalShowcase.length > 0 && (
          <section
            aria-label={t("แนะนำสินค้าเข้าใหม่", "新品上新推荐")}
            className="rounded-2xl border border-primary/35 bg-gradient-to-br from-[#fff5fa] via-white to-[#fff9f2] p-3.5 sm:p-4 shadow-xs flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-primary text-on-primary flex items-center justify-center shrink-0 shadow-2xs">
                  <span className="material-symbols-outlined text-[19px]">
                    fiber_new
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h2 className={`${fontClasses.sectionHeading} font-bold text-on-surface leading-tight`}>
                      {t("สินค้าเข้าใหม่", "新品上新推荐")}
                    </h2>
                    <span className="px-1.5 py-0.5 rounded-md bg-primary-fixed text-on-primary-fixed text-[10px] font-bold tabular-nums">
                      {newArrivalShowcase.length} {t("รุ่นแนะนำ", "款上新")}
                    </span>
                  </div>
                  <p className={`${fontClasses.meta} text-on-surface-variant truncate`}>
                    {t(
                      "กดที่สินค้าเพื่อเข้าไปดูทั้งหมดในหมวดหมู่นั้นทันที",
                      "点击任意新品，立即进入对应分类查看全部款式"
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNewArrivals((prev) => !prev)}
                className="h-8 px-2.5 rounded-lg bg-white border border-outline-variant/50 text-[11.5px] font-semibold text-on-surface-variant hover:text-primary flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <span>
                  {showNewArrivals ? t("พับเก็บ", "收起") : t("ดูเข้าใหม่", "展开")}
                </span>
                <span className="material-symbols-outlined text-[16px]">
                  {showNewArrivals ? "expand_less" : "expand_more"}
                </span>
              </button>
            </div>

            {showNewArrivals && (
              <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1 -mx-1 px-1 snap-x snap-mandatory">
                {newArrivalShowcase.map(({ product, categoryCount }, idx) => {
                  const thumb =
                    product.thumbUrl ||
                    product.mediumUrl ||
                    product.imageUrl ||
                    product.image ||
                    "";
                  const cleanCat = (product.category || "").trim();
                  const isCurrentCat =
                    cleanCat.length > 0 &&
                    selectedCategories.length === 1 &&
                    selectedCategories[0] === cleanCat;

                  return (
                    <div
                      key={`new-arrival-${product.id}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (cleanCat) {
                          handleEnterCategoryFromNewArrivals(cleanCat);
                        } else {
                          openProductPopup(product);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          if (cleanCat) {
                            handleEnterCategoryFromNewArrivals(cleanCat);
                          } else {
                            openProductPopup(product);
                          }
                        }
                      }}
                      className={`w-[196px] sm:w-[232px] shrink-0 snap-start rounded-xl bg-white border overflow-hidden flex flex-col justify-between transition-all cursor-pointer group ${
                        isCurrentCat
                          ? "border-primary ring-2 ring-primary/25 shadow-sm"
                          : "border-outline-variant/45 hover:border-primary/60 hover:shadow-sm"
                      }`}
                    >
                      <div>
                        <div className="relative aspect-square bg-surface-container-low overflow-hidden">
                          <ResilientImage
                            src={thumb}
                            alt={product.name}
                            eager={idx < 4}
                            className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-200"
                          />
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-primary text-on-primary text-[9.5px] font-bold shadow-2xs">
                            {t("เข้าใหม่", "新品")}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openProductPopup(product);
                            }}
                            title={t("ดูรายละเอียด / หยิบใส่ตะกร้า", "查看详情 / 加入购物车")}
                            aria-label={t("ดูรายละเอียดสินค้า", "查看商品详情")}
                            className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-white/95 hover:bg-primary hover:text-on-primary text-on-surface border border-outline-variant/40 flex items-center justify-center shadow-2xs transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]">
                              add_shopping_cart
                            </span>
                          </button>
                        </div>

                        <div className="px-2.5 pt-2 pb-1.5 flex flex-col gap-0.5">
                          <p className={`${fontClasses.newArrivalTitle} font-semibold text-on-surface truncate leading-snug`}>
                            {product.name}
                          </p>
                          <div className="flex items-center justify-between gap-1">
                            <span className={`${fontClasses.meta} font-mono text-on-surface-variant truncate`}>
                              {product.sku}
                            </span>
                            <span className={`${fontClasses.body} font-extrabold text-primary tabular-nums shrink-0`}>
                              ฿{product.sellPriceThb.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </div>

                      {cleanCat && (
                        <div
                          className={`px-2.5 py-1.5 border-t flex items-center justify-between gap-1 ${fontClasses.meta} font-bold transition-colors ${
                            isCurrentCat
                              ? "bg-primary text-on-primary border-primary"
                              : "bg-primary-fixed/45 group-hover:bg-primary-fixed text-on-primary-fixed border-primary/15"
                          }`}
                        >
                          <span className="truncate">
                            {cleanCat}
                            {categoryCount > 1 ? ` (${categoryCount})` : ""}
                          </span>
                          <span className="material-symbols-outlined text-[14px] shrink-0">
                            arrow_forward
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Search & Stock Filter Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 flex items-center bg-white border-2 border-primary/55 hover:border-primary/80 rounded-xl px-3 h-11 shadow-[0_2px_10px_rgba(201,77,127,0.12)] focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15 transition-all gap-1.5">
            <span className="material-symbols-outlined text-[20px] text-primary shrink-0">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t(
                "ค้นหาชื่อสินค้า, รหัส SKU หรือสีที่ต้องการ...",
                "搜索商品名称、货号 SKU 或颜色..."
              )}
              className="w-full min-w-0 bg-transparent text-[14px] font-medium text-on-surface placeholder:text-on-surface-variant/85 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={t("ล้างคำค้นหา", "清除搜索")}
                className="w-7 h-7 rounded-lg text-on-surface-variant hover:bg-surface-container flex items-center justify-center cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">
                  close
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAssistantOpen((prev) => !prev)}
              className={`h-11 px-3.5 rounded-xl border text-[12.5px] font-bold flex items-center justify-center gap-1.5 flex-1 sm:flex-initial shrink-0 cursor-pointer transition-colors ${
                assistantOpen || assistantMatchIds !== null
                  ? "bg-primary text-on-primary border-primary shadow-xs"
                  : "bg-primary-fixed/65 hover:bg-primary-fixed border-primary/40 text-on-primary-fixed"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                auto_awesome
              </span>
              <span>{t("ผู้ช่วยค้นหา", "找款助手")}</span>
              {assistantMatchIds !== null && (
                <span className="px-1.5 py-0.5 rounded-md bg-white/25 text-[10.5px] font-extrabold tabular-nums">
                  {assistantMatchIds.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setInStockOnly((prev) => !prev)}
              className={`h-11 px-3.5 rounded-xl border text-[12.5px] font-semibold flex items-center justify-center gap-1.5 flex-1 sm:flex-initial shrink-0 cursor-pointer transition-colors ${
                inStockOnly
                  ? "bg-[#e8fbf0] border-[#82d9ac] text-[#126642]"
                  : "bg-white border-outline-variant/50 text-on-surface-variant"
              }`}
            >
              <span className="material-symbols-outlined text-[17px]">
                {inStockOnly ? "check_circle" : "inventory_2"}
              </span>
              <span>
                {inStockOnly
                  ? t("เฉพาะพร้อมส่ง", "仅看现货")
                  : t("สินค้าทั้งหมด", "全部商品")}
              </span>
            </button>
          </div>
        </div>

        {/* Conversational Search Assistant Panel ("ผู้ช่วยค้นหา") */}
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
                    {t(
                      "ผู้ช่วยค้นหาสินค้า (พิมพ์ถามเหมือนคุยกับร้านได้เลย)",
                      "智能找款助手（直接问型号、材质、颜色或预算）"
                    )}
                  </h2>
                  <p className="text-[11.5px] text-on-surface-variant">
                    {t(
                      "ไม่ต้องจำรหัส เช่น กระเป๋าลาคอสมารึยัง, เป้ได้สะพายได้, หนังลิ้นจี่, งบไม่เกิน 250",
                      "无需记货号，例如：鳄鱼款到货了吗、双肩单肩两用包、荔枝纹男包、250以内"
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {(assistantMessages.length > 0 || assistantMatchIds !== null) && (
                  <button
                    type="button"
                    onClick={clearAssistantSearch}
                    className="h-7 px-2.5 rounded-lg bg-white border border-outline-variant/55 text-[11px] font-semibold text-on-surface-variant hover:text-error cursor-pointer"
                  >
                    {t("เริ่มใหม่", "重置")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAssistantOpen(false)}
                  aria-label={t("พับผู้ช่วยค้นหา", "收起助手")}
                  className="w-7 h-7 rounded-lg bg-white border border-outline-variant/55 text-on-surface-variant hover:text-on-surface flex items-center justify-center cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    close
                  </span>
                </button>
              </div>
            </div>

            {/* Quick Starter Question Chips when no messages yet */}
            {assistantMessages.length === 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(lang === "zh"
                  ? [
                      "双肩单肩两用包有货吗",
                      "女士斜挎包有哪些现货",
                      "男包有什么款式",
                      "250泰铢以内有什么推荐",
                    ]
                  : [
                      "เป้ได้สะพายได้มีมั้ย",
                      "กระเป๋าสะพายผู้หญิงมีแบบไหนบ้าง",
                      "กระเป๋าผู้ชายมีของมั้ย",
                      "งบไม่เกิน 250 มีรุ่นไหนบ้าง",
                    ]
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={assistantLoading}
                    onClick={() => void askShopAssistant(preset)}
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

            {/* Conversation History */}
            {assistantMessages.length > 0 && (
              <div className="flex flex-col gap-2 max-h-52 overflow-y-auto pr-0.5">
                {assistantMessages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`flex ${
                      msg.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    <div
                      className={`max-w-[90%] rounded-2xl px-3 py-2 ${fontClasses.body} leading-relaxed whitespace-pre-line ${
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
                      <span>
                        {t(
                          "กำลังเช็กสต็อกและคัดรุ่นให้สักครู่...",
                          "正在为您查询库存并筛选合适款式..."
                        )}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {assistantError && (
              <p className="text-[12px] font-semibold text-error flex items-center gap-1">
                <span className="material-symbols-outlined text-[16px]">error</span>
                <span>{assistantError}</span>
              </p>
            )}

            {/* Follow-up Suggestion Chips */}
            {assistantFollowUps.length > 0 && !assistantLoading && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-on-surface-variant">
                  {t("ถามต่อ:", "继续问：")}
                </span>
                {assistantFollowUps.map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    onClick={() => void askShopAssistant(sug)}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-primary-fixed/60 border border-outline-variant/55 text-[11.5px] font-semibold text-primary cursor-pointer transition-colors"
                  >
                    {sug}
                  </button>
                ))}
              </div>
            )}

            {/* Question Input Row */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askShopAssistant(assistantInput);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                maxLength={300}
                value={assistantInput}
                onChange={(e) => setAssistantInput(e.target.value)}
                placeholder={t(
                  "พิมพ์ถาม เช่น กระเป๋าลาคอสมารึยัง, กระเป๋าผู้ชายหนังลิ้นจี่มีมั้ย...",
                  "输入想找的包包，如：鳄鱼款有货吗、荔枝纹男包、黑色双肩包..."
                )}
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
                <span>{t("ถามเลย", "发送")}</span>
              </button>
            </form>

            {assistantMatchIds !== null && !assistantLoading && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-primary/20 text-[11.5px]">
                <span className="font-semibold text-on-surface">
                  {assistantMatchIds.length > 0
                    ? t(
                        `แสดงสินค้าที่ผู้ช่วยคัดให้ด้านล่าง ${filteredProducts.length} รุ่น`,
                        `下方已为您展示筛选出的 ${filteredProducts.length} 款商品`
                      )
                    : t(
                        "ไม่พบรุ่นที่ตรงเป๊ะ กด 'เริ่มใหม่' เพื่อดูสินค้าทั้งหมดในร้าน",
                        "未找到完全匹配的款式，点击「重置」查看全部商品"
                      )}
                </span>
                <button
                  type="button"
                  onClick={clearAssistantSearch}
                  className="font-bold text-primary hover:underline cursor-pointer shrink-0"
                >
                  {t("ดูสินค้าทั้งหมด", "查看全部商品")}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Compact Banner when Assistant filter is active but panel collapsed */}
        {!assistantOpen && assistantMatchIds !== null && (
          <div className="rounded-xl bg-[#fff7fb] border border-primary/35 px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-[12px] text-on-surface font-semibold min-w-0">
              <span className="material-symbols-outlined text-[16px] text-primary shrink-0">
                auto_awesome
              </span>
              <span className="truncate">
                {t(
                  `กำลังแสดงผลจากผู้ช่วยค้นหา (${filteredProducts.length} รุ่น)`,
                  `正在展示找款助手推荐（共 ${filteredProducts.length} 款）`
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setAssistantOpen(true)}
                className="text-[11.5px] font-bold text-primary hover:underline cursor-pointer"
              >
                {t("ถามต่อ", "继续提问")}
              </button>
              <button
                type="button"
                onClick={clearAssistantSearch}
                className="text-[11.5px] font-semibold text-on-surface-variant hover:text-error cursor-pointer"
              >
                {t("ล้างผล", "清除")}
              </button>
            </div>
          </div>
        )}

        {/* Multi-Category Filter Strip (Tap multiple categories together, e.g. เป้สีหวาน + เป้ผ้าเกาหลี + เป้นักเรียน) */}
        {categories.length > 0 && (
          <div ref={catalogSectionRef} className="flex flex-col gap-2 scroll-mt-20">
            {selectedCategories.length > 0 && (
              <div className="rounded-xl bg-[#ebf6ff] border border-[#a8d4ff] px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 text-[12px] text-[#144a8c] font-semibold min-w-0">
                  <span className="material-symbols-outlined text-[16px] shrink-0">
                    category
                  </span>
                  <span className="truncate">
                    {t(
                      `กำลังดู ${selectedCategories.length} หมวดที่เลือก: ${selectedCategories.join(" · ")}`,
                      `已选 ${selectedCategories.length} 个分类：${selectedCategories.join(" · ")}`
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className="text-[11.5px] font-bold text-[#144a8c] underline hover:opacity-80 cursor-pointer shrink-0"
                >
                  {t("ดูสินค้าทุกหมวด", "查看全部分类")}
                </button>
              </div>
            )}

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
              <button
                type="button"
                onClick={() => setSelectedCategories([])}
                className={`h-9 px-3.5 rounded-lg ${fontClasses.body} font-semibold shrink-0 cursor-pointer transition-colors whitespace-nowrap ${
                  selectedCategories.length === 0
                    ? "bg-primary text-on-primary shadow-xs"
                    : "bg-surface-container-low text-on-surface-variant hover:text-on-surface"
                }`}
              >
                {t("ทั้งหมด", "全部")} ({catalog.products.filter((p) => !inStockOnly || p.stock > 0).length})
              </button>
              {categories.map((cat) => {
                const count = catalog.products.filter(
                  (p) => p.category === cat && (!inStockOnly || p.stock > 0)
                ).length;
                const active = selectedCategories.includes(cat);
                if (count === 0 && !active) return null;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategoryFilter(cat)}
                    className={`h-9 px-3.5 rounded-lg ${fontClasses.body} font-semibold shrink-0 cursor-pointer transition-colors flex items-center gap-1 whitespace-nowrap ${
                      active
                        ? "bg-primary text-on-primary shadow-xs"
                        : "bg-surface-container-low text-on-surface-variant hover:text-on-surface"
                    }`}
                  >
                    {active && (
                      <span className="material-symbols-outlined text-[15px]">
                        check
                      </span>
                    )}
                    <span>
                      {cat} ({count})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Product Grid */}
        {filteredProducts.length === 0 ? (
          <div className="rounded-2xl border border-outline-variant/40 bg-surface-container-low/40 p-10 text-center flex flex-col items-center gap-2">
            <span className="material-symbols-outlined text-[36px] text-on-surface-variant">
              inventory_2
            </span>
            <p className="text-[15px] font-semibold text-on-surface">
              {t("ไม่พบสินค้าที่ตรงกับตัวกรอง", "未找到符合条件的商品")}
            </p>
            <p className="text-[12.5px] text-on-surface-variant">
              {t(
                "ลองล้างคำค้นหา หรือเปลี่ยนหมวดหมู่เพื่อดูสินค้าพร้อมส่งทั้งหมดในคลัง",
                "请尝试清除搜索词或切换分类查看全部现货"
              )}
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap mt-1">
              {searchQuery.trim() && (
                <button
                  type="button"
                  disabled={assistantLoading}
                  onClick={() => void askShopAssistant(searchQuery.trim())}
                  className="h-9 px-4 rounded-xl bg-primary text-on-primary text-[12.5px] font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    auto_awesome
                  </span>
                  <span>
                    {t(
                      `ให้ผู้ช่วยค้นหา "${searchQuery.trim().slice(0, 24)}"`,
                      `让找款助手搜「${searchQuery.trim().slice(0, 18)}」`
                    )}
                  </span>
                </button>
              )}
              {(searchQuery ||
                selectedCategories.length > 0 ||
                inStockOnly ||
                assistantMatchIds !== null) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedCategories([]);
                    setInStockOnly(false);
                    clearAssistantSearch();
                  }}
                  className="h-9 px-4 rounded-xl bg-surface-container text-on-surface text-[12.5px] font-semibold cursor-pointer"
                >
                  {t("ดูสินค้าทั้งหมด", "查看全部商品")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
            {visibleProducts.map((product, productIdx) => {
              const activeColor = getSelectedColorForProduct(product);
              const effectiveStock = getEffectiveStock(product, activeColor);
              const displayImage =
                (activeColor?.imageUrl && isSafePublicImageUrl(activeColor.imageUrl)
                  ? activeColor.imageUrl
                  : product.thumbUrl ||
                    product.mediumUrl ||
                    product.imageUrl ||
                    product.image) || "";
              const qtyInCart = getCartQty(product.id, activeColor?.name);
              const isOutOfStock = effectiveStock <= 0;

              const assistantRank = assistantMatchRankMap.get(product.id);
              return (
                <article
                  key={product.id}
                  onClick={() => openProductPopup(product)}
                  className="bg-white rounded-2xl border border-outline-variant/40 overflow-hidden flex flex-col justify-between shadow-2xs hover:shadow-md hover:border-primary/40 transition-all cursor-pointer group"
                >
                  <div>
                    {/* Large Product Photo (5:6 tall portrait showcase — tap opens product popup) */}
                    <div className="relative aspect-[5/6] bg-surface-container-low overflow-hidden">
                      <ResilientImage
                        src={displayImage}
                        alt={product.name}
                        eager={productIdx < 6}
                        className={`w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200 ${
                          isOutOfStock ? "opacity-55 grayscale-[30%]" : ""
                        }`}
                      />
                      {typeof assistantRank === "number" && (
                        <span
                          className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-bold shadow-xs ${
                            assistantRank < 3
                              ? "bg-primary text-on-primary"
                              : "bg-white/95 text-on-surface border border-outline-variant/50"
                          }`}
                        >
                          {assistantRank < 3
                            ? t("ตรงคำถาม", "符合需求")
                            : t("แนะนำใกล้เคียง", "相似推荐")}
                        </span>
                      )}
                      {isOutOfStock && (
                        <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                          <span className="px-2.5 py-1 rounded-lg bg-white/95 text-on-surface text-[11.5px] font-bold">
                            {t("สินค้าหมดชั่วคราว", "暂时缺货")}
                          </span>
                        </div>
                      )}
                      {qtyInCart > 0 && (
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-primary text-on-primary text-[10.5px] font-bold shadow-xs tabular-nums">
                          {t(`ในตะกร้า ${qtyInCart}`, `已选 ${qtyInCart}`)}
                        </span>
                      )}
                    </div>

                    {/* Details */}
                    <div className="p-2.5 sm:p-3 flex flex-col gap-1">
                      <div className={`flex items-center justify-between gap-1 ${fontClasses.meta} text-on-surface-variant`}>
                        <span className="font-mono truncate">{product.sku}</span>
                        <span
                          className={`font-semibold shrink-0 tabular-nums ${
                            isOutOfStock
                              ? "text-error"
                              : effectiveStock <= 5
                                ? "text-primary"
                                : "text-[#146e48]"
                          }`}
                        >
                          {isOutOfStock
                            ? t("หมด", "缺货")
                            : effectiveStock <= 5
                              ? t(`เหลือ ${effectiveStock.toLocaleString()} ใบ`, `剩 ${effectiveStock.toLocaleString()} 件`)
                              : t("พร้อมส่ง", "现货")}
                        </span>
                      </div>

                      <h2 className={`${fontClasses.productTitle} font-semibold text-on-surface leading-snug line-clamp-2`}>
                        {product.name}
                      </h2>

                      <p className={`${fontClasses.price} font-bold text-primary tabular-nums`}>
                        ฿{product.sellPriceThb.toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {/* Card Footer Action: Opens Product Popup immediately on tap */}
                  <div className="px-2.5 sm:px-3 pb-2.5 sm:pb-3 pt-0.5">
                    {qtyInCart > 0 ? (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="h-9 rounded-xl bg-primary-fixed/45 border border-primary/30 flex items-center justify-between px-1"
                      >
                        <button
                          type="button"
                          aria-label={t("ลดจำนวน", "减少数量")}
                          onClick={() =>
                            handleUpdateCartQty(
                              getCartKey(product.id, activeColor?.name),
                              -1
                            )
                          }
                          className="w-8 h-7 rounded-lg bg-white text-on-surface font-bold flex items-center justify-center cursor-pointer shadow-2xs"
                        >
                          −
                        </button>
                        <button
                          type="button"
                          onClick={() => openProductPopup(product)}
                          className={`${fontClasses.actionBtn} font-bold text-on-primary-fixed tabular-nums cursor-pointer px-2`}
                        >
                          {t(`${qtyInCart} ชิ้น`, `${qtyInCart} 件`)}
                        </button>
                        <button
                          type="button"
                          aria-label={t("เพิ่มจำนวน", "增加数量")}
                          disabled={qtyInCart >= effectiveStock}
                          onClick={() => handleAddToCart(product, activeColor, 1)}
                          className="w-8 h-7 rounded-lg bg-primary text-on-primary font-bold flex items-center justify-center cursor-pointer disabled:opacity-40 shadow-2xs"
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isOutOfStock}
                        onClick={(e) => {
                          e.stopPropagation();
                          openProductPopup(product);
                        }}
                        className={`w-full h-9 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary ${fontClasses.actionBtn} font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed transition-colors`}
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          add_shopping_cart
                        </span>
                        <span>
                          {isOutOfStock
                            ? t("สินค้าหมด", "缺货")
                            : t("เลือกสินค้า", "选购商品")}
                        </span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
            </div>
            {hasMoreShopProducts ? (
              <div
                ref={loadMoreRef}
                className="flex flex-col items-center justify-center py-4 gap-2"
              >
                <button
                  type="button"
                  onClick={() =>
                    setVisibleCount((prev) =>
                      Math.min(prev + SHOP_SCROLL_STEP, filteredProducts.length)
                    )
                  }
                  className="h-9 px-4 rounded-xl bg-white hover:bg-surface-container-low border border-outline-variant/55 text-[12px] font-semibold text-on-surface-variant flex items-center gap-1.5 cursor-pointer tabular-nums"
                >
                  <span className="material-symbols-outlined text-[16px] text-primary">
                    expand_more
                  </span>
                  <span>
                    {t(
                      `โหลดสินค้าเพิ่ม (${visibleProducts.length.toLocaleString()} / ${filteredProducts.length.toLocaleString()} รุ่น)`,
                      `加载更多商品（${visibleProducts.length.toLocaleString()} / ${filteredProducts.length.toLocaleString()} 款）`
                    )}
                  </span>
                </button>
              </div>
            ) : (
              filteredProducts.length > SHOP_INITIAL_BATCH && (
                <p className="text-center text-[11.5px] text-on-surface-variant/80 py-2 tabular-nums">
                  {t(
                    `แสดงสินค้าครบทั้งหมด ${filteredProducts.length.toLocaleString()} รุ่นแล้ว`,
                    `已展示全部 ${filteredProducts.length.toLocaleString()} 款商品`
                  )}
                </p>
              )
            )}
          </div>
        )}
      </main>

      {/* Product Detail Popup Modal (opens immediately when customer selects a product) */}
      {activeProductModal && (() => {
        const prod = activeProductModal;
        const activeColor = getSelectedColorForProduct(prod);
        const trimmedCustomColor = customColorInput.trim().slice(0, 40);
        const matchedCustomPreset =
          trimmedCustomColor && prod.colors && prod.colors.length > 0
            ? prod.colors.find(
                (c) =>
                  c.name.trim().toLowerCase() === trimmedCustomColor.toLowerCase() ||
                  translateColorName(c.name, "zh").toLowerCase() ===
                    trimmedCustomColor.toLowerCase()
              )
            : undefined;
        const resolvedModalColor: PublicShopColorOption | undefined =
          matchedCustomPreset
            ? matchedCustomPreset
            : trimmedCustomColor
              ? { name: trimmedCustomColor, hex: "#94a3b8" }
              : activeColor;
        const effectiveStock = getEffectiveStock(
          prod,
          matchedCustomPreset || (trimmedCustomColor ? undefined : activeColor)
        );
        const existingQtyInCart = getCartQty(prod.id, resolvedModalColor?.name);
        const remainingAddable = Math.max(0, effectiveStock - existingQtyInCart);
        const isOut = effectiveStock <= 0;
        const modalImg =
          (activeColor?.imageUrl && isSafePublicImageUrl(activeColor.imageUrl)
            ? activeColor.imageUrl
            : prod.imageUrl || prod.mediumUrl || prod.thumbUrl || prod.image) || "";
        const safeQty = Math.max(1, Math.min(Math.max(1, remainingAddable), modalQty));

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={prod.name}
            onClick={() => setActiveProductModal(null)}
            className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-outline-variant/50 max-h-[92dvh] flex flex-col overflow-hidden pb-safe"
            >
              {/* Large Product Photo Header */}
              <div className="relative aspect-square max-h-[50dvh] bg-surface-container-low overflow-hidden shrink-0">
                <ResilientImage
                  src={modalImg}
                  alt={prod.name}
                  width={480}
                  height={480}
                  eager
                  variant="full"
                  className="w-full h-full object-contain bg-white"
                />
                <button
                  type="button"
                  onClick={() => setActiveProductModal(null)}
                  aria-label={t("ปิดหน้าต่างสินค้า", "关闭商品窗口")}
                  className="absolute top-3 right-3 h-9 px-3 rounded-full bg-black/70 hover:bg-black/85 text-white text-[12px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">close</span>
                  <span>{t("ปิด", "关闭")}</span>
                </button>
                <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-white/95 text-on-surface text-[11px] font-mono font-bold shadow-xs">
                  {prod.sku}
                </span>
              </div>

              {/* Product Details & Controls */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {prod.category && (
                      <span className={`inline-block px-2 py-0.5 rounded-md bg-surface-container text-on-surface-variant ${fontClasses.meta} font-semibold mb-1`}>
                        {prod.category}
                      </span>
                    )}
                    <h2 className={`${fontClasses.modalTitle} font-bold text-on-surface leading-snug`}>
                      {prod.name}
                    </h2>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={`${fontClasses.modalPrice} font-extrabold text-primary tabular-nums leading-none`}>
                      ฿{prod.sellPriceThb.toLocaleString()}
                    </p>
                    <p
                      className={`${fontClasses.meta} font-bold mt-1 tabular-nums ${
                        isOut
                          ? "text-error"
                          : effectiveStock <= 5
                            ? "text-primary"
                            : "text-[#146e48]"
                      }`}
                    >
                      {isOut
                        ? t("สินค้าหมดชั่วคราว", "暂时缺货")
                        : effectiveStock <= 5
                          ? t(`เหลือ ${effectiveStock} ใบ`, `仅剩 ${effectiveStock} 件`)
                          : t("สินค้าพร้อมส่ง", "现货充足")}
                    </p>
                  </div>
                </div>

                {/* Color Selection + Custom Color Input inside Popup */}
                <div className="flex flex-col gap-2 pt-2 border-t border-surface-container">
                  {prod.colors && prod.colors.length > 0 && (
                    <>
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-bold text-on-surface">
                          {t("เลือกสีสินค้า", "选择颜色")}
                        </span>
                        <span className="font-semibold text-primary">
                          {resolvedModalColor?.name
                            ? translateColorName(resolvedModalColor.name, lang)
                            : "-"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        {prod.colors.map((c) => {
                          const isSelected =
                            !trimmedCustomColor && activeColor?.name === c.name;
                          const colorOut =
                            typeof c.stock === "number" && c.stock <= 0;
                          const displayColor = translateColorName(c.name, lang);
                          return (
                            <button
                              key={c.name}
                              type="button"
                              onClick={() => {
                                setSelectedColorByProduct((prev) => ({
                                  ...prev,
                                  [prod.id]: c.name,
                                }));
                                setCustomColorInput("");
                                setModalQty(1);
                              }}
                              className={`h-9 px-3 rounded-xl border text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer transition-all ${
                                isSelected
                                  ? "border-primary bg-primary-fixed/60 text-on-surface ring-1 ring-primary/40"
                                  : "border-outline-variant/60 bg-white text-on-surface-variant hover:border-primary/50"
                              } ${colorOut ? "opacity-45 line-through" : ""}`}
                            >
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                                style={{ backgroundColor: c.hex || "#94a3b8" }}
                              />
                              <span>{displayColor}</span>
                              {typeof c.stock === "number" && c.stock <= 5 && (
                                <span className="text-[10.5px] opacity-80 tabular-nums">
                                  ({c.stock <= 0 ? t("หมด", "缺货") : c.stock})
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* Custom color input so customers can type their desired color directly */}
                  <div className="flex flex-col gap-1 pt-0.5">
                    <label className="text-[11.5px] font-semibold text-on-surface-variant flex items-center gap-1">
                      <span className="material-symbols-outlined text-[15px] text-primary">
                        palette
                      </span>
                      <span>
                        {t(
                          "ระบุสีที่ต้องการ (กรอกเองได้)",
                          "填写想要的颜色（可自定义）"
                        )}
                      </span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={40}
                        value={customColorInput}
                        onChange={(e) => setCustomColorInput(e.target.value)}
                        placeholder={t(
                          "เช่น ชมพูอ่อน, ดำ, ขาว-ฟ้า หรือสีตามรูป...",
                          "如浅粉色、黑色、蓝白色或按图颜色..."
                        )}
                        className="flex-1 h-9 px-3 rounded-xl bg-surface-container-low/70 border border-outline-variant/60 focus:border-primary focus:bg-white text-[13px] text-on-surface placeholder:text-on-surface-variant/70 focus:outline-none"
                      />
                      {customColorInput && (
                        <button
                          type="button"
                          onClick={() => setCustomColorInput("")}
                          aria-label={t("ล้างสีที่กรอก", "清除输入颜色")}
                          className="w-9 h-9 rounded-xl bg-surface-container text-on-surface-variant flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            close
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quantity Selector */}
                {!isOut && (
                  <div className="flex items-center justify-between pt-2 border-t border-surface-container">
                    <div>
                      <p className="text-[12.5px] font-bold text-on-surface">
                        {t("จำนวนที่ต้องการ", "购买数量")}
                      </p>
                      {existingQtyInCart > 0 && (
                        <p className="text-[11px] text-primary font-semibold tabular-nums">
                          {t(
                            `มีในตะกร้าแล้ว ${existingQtyInCart} ชิ้น`,
                            `购物车已有 ${existingQtyInCart} 件`
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 bg-surface-container-low border border-outline-variant/50 rounded-xl p-1">
                      <button
                        type="button"
                        disabled={safeQty <= 1}
                        onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                        className="w-9 h-9 rounded-lg bg-white text-on-surface font-bold text-[18px] flex items-center justify-center shadow-2xs cursor-pointer disabled:opacity-40"
                      >
                        −
                      </button>
                      <span className="w-10 text-center text-[15px] font-extrabold text-on-surface tabular-nums">
                        {safeQty}
                      </span>
                      <button
                        type="button"
                        disabled={safeQty >= remainingAddable}
                        onClick={() =>
                          setModalQty((q) => Math.min(Math.max(1, remainingAddable), q + 1))
                        }
                        className="w-9 h-9 rounded-lg bg-primary text-on-primary font-bold text-[18px] flex items-center justify-center shadow-2xs cursor-pointer disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Popup Footer CTA */}
              <div className="p-4 border-t border-surface-container bg-white flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isOut || remainingAddable <= 0}
                  onClick={() => {
                    handleAddToCart(prod, resolvedModalColor, safeQty);
                    setActiveProductModal(null);
                    const colorText = resolvedModalColor?.name
                      ? ` (${translateColorName(resolvedModalColor.name, lang)})`
                      : "";
                    setAddedToast(
                      t(
                        `เพิ่ม ${prod.name}${colorText} ×${safeQty} ลงตะกร้าแล้ว`,
                        `已加入购物车：${prod.name}${colorText} ×${safeQty}`
                      )
                    );
                    window.setTimeout(() => setAddedToast(null), 2200);
                  }}
                  className="flex-1 h-12 px-4 rounded-2xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[14px] font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:cursor-not-allowed active:scale-[0.98] transition-all"
                >
                  <span className="material-symbols-outlined text-[20px]">
                    add_shopping_cart
                  </span>
                  <span className="tabular-nums">
                    {isOut
                      ? t("สินค้าหมดชั่วคราว", "暂时缺货")
                      : remainingAddable <= 0
                        ? t("เลือกครบจำนวนสต็อกแล้ว", "已达库存上限")
                        : t(
                            `เพิ่มลงตะกร้า · ฿${(prod.sellPriceThb * safeQty).toLocaleString()}`,
                            `加入购物车 · ฿${(prod.sellPriceThb * safeQty).toLocaleString()}`
                          )}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Sticky Bottom Cart Bar */}
      {totalCartItems > 0 && !showCheckout && (
        <div className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-outline-variant/45 px-4 pt-3 pb-safe-3 shadow-md">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className={`${fontClasses.meta} text-on-surface-variant tabular-nums`}>
                {t(
                  `เลือกแล้ว ${totalCartItems} ชิ้น (${cart.length} รายการ)`,
                  `已选 ${totalCartItems} 件（${cart.length} 款）`
                )}
              </p>
              <p className={`${fontClasses.price} font-bold text-primary tabular-nums leading-tight`}>
                ฿{totalCartThb.toLocaleString()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCheckout(true)}
              className={`h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary ${fontClasses.actionBtn} font-semibold flex items-center gap-2 shadow-sm cursor-pointer active:scale-[0.98] transition-all shrink-0`}
            >
              <span>{t("สรุปตะกร้า & สั่งซื้อ", "去结算下单")}</span>
              <span className="material-symbols-outlined text-[18px]">
                arrow_forward
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Cart & Checkout Drawer / Modal */}
      {showCheckout && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowCheckout(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-md border border-outline-variant/50 max-h-[92dvh] flex flex-col overflow-hidden pb-safe"
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-surface-container flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[20px]">
                    shopping_cart_checkout
                  </span>
                </div>
                <div className="min-w-0">
                  <h2 className={`${fontClasses.sectionHeading} font-bold text-on-surface truncate`}>
                    {t("ตะกร้าสินค้า & ยืนยันสั่งซื้อ", "购物车与确认订单")}
                  </h2>
                  <p className={`${fontClasses.meta} text-on-surface-variant tabular-nums`}>
                    {t(
                      `${totalCartItems} ชิ้น · ยอดรวม ฿${totalCartThb.toLocaleString()}`,
                      `共 ${totalCartItems} 件 · 合计 ฿${totalCartThb.toLocaleString()}`
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label={t("ปิดตะกร้าสินค้า", "关闭购物车")}
                onClick={() => setShowCheckout(false)}
                className="w-8 h-8 rounded-lg text-on-surface-variant hover:bg-surface-container flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[19px]">
                  close
                </span>
              </button>
            </div>

            {cart.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center gap-2">
                <span className="material-symbols-outlined text-[38px] text-on-surface-variant">
                  remove_shopping_cart
                </span>
                <p className="text-[14px] font-semibold text-on-surface">
                  {t("ยังไม่มีสินค้าในตะกร้า", "购物车还是空的")}
                </p>
                <button
                  type="button"
                  onClick={() => setShowCheckout(false)}
                  className="mt-2 h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-semibold cursor-pointer"
                >
                  {t("เลือกสินค้าต่อ", "继续选购")}
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleSubmitOrder(e)}
                className="flex-1 overflow-y-auto p-4 flex flex-col gap-4"
              >
                {/* Cart Items List */}
                <div className="flex flex-col gap-2">
                  {cart.map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center gap-2.5 p-2.5 rounded-xl bg-surface-container-low/70 border border-outline-variant/35"
                    >
                      <ResilientImage
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-12 h-12 rounded-lg object-cover shrink-0 bg-white"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-semibold text-on-surface truncate">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-on-surface-variant">
                          {item.sku}
                          {item.colorName
                            ? ` · ${t("สี", "颜色")}${translateColorName(
                                item.colorName,
                                lang
                              )}`
                            : ""}{" "}
                          · ฿
                          {item.unitPriceThb.toLocaleString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleUpdateCartQty(item.key, -1)}
                          className="w-7 h-7 rounded-lg bg-white border border-outline-variant/50 font-bold text-[13px] cursor-pointer"
                        >
                          −
                        </button>
                        <span className="w-7 text-center text-[12.5px] font-bold tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={item.quantity >= item.maxStock}
                          onClick={() => handleUpdateCartQty(item.key, 1)}
                          className="w-7 h-7 rounded-lg bg-primary text-on-primary font-bold text-[13px] cursor-pointer disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Customer Info Form */}
                <div className="flex flex-col gap-3 pt-2 border-t border-surface-container">
                  <h3 className="text-[13.5px] font-bold text-on-surface">
                    {t("ข้อมูลผู้สั่งซื้อ", "收货人信息")}
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-semibold text-on-surface-variant">
                        {t("ชื่อผู้สั่ง / ชื่อร้าน *", "姓名 / 店名 *")}
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder={t("เช่น คุณแนน / ร้านส้มโอ", "例如：王先生 / 店铺名称")}
                        className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-semibold text-on-surface-variant">
                        {t("เบอร์โทรศัพท์ *", "联系电话 *")}
                      </span>
                      <input
                        type="tel"
                        required
                        maxLength={32}
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="08x-xxx-xxxx"
                        className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-semibold text-on-surface-variant">
                      {t("LINE ID (ไม่บังคับ)", "LINE ID / 微信号（选填）")}
                    </span>
                    <input
                      type="text"
                      maxLength={80}
                      value={customerLineId}
                      onChange={(e) => setCustomerLineId(e.target.value)}
                      placeholder={t("@lineid ของลูกค้า", "输入 LINE ID 或微信号")}
                      className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary"
                    />
                  </label>

                  {/* Shipping Method */}
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11.5px] font-semibold text-on-surface-variant">
                      {t("วิธีรับสินค้า", "配送方式")}
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {SHIPPING_CHOICES.map((opt) => {
                        const active = shippingOption === opt.id;
                        const optLabel =
                          opt.id === "carrier"
                            ? t("ส่งขนส่งพัสดุ", "快递配送")
                            : opt.id === "store_delivery"
                              ? t("ร้านส่งให้ถึงที่", "商家送货")
                              : t("มารับที่หน้าร้าน", "到店自提");
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setShippingOption(opt.id)}
                            className={`p-2 rounded-xl border text-center flex flex-col items-center gap-1 cursor-pointer transition-all ${
                              active
                                ? "bg-primary-fixed/55 border-primary text-on-primary-fixed font-bold"
                                : "bg-white border-outline-variant/50 text-on-surface-variant"
                            }`}
                          >
                            <span className="material-symbols-outlined text-[18px]">
                              {opt.icon}
                            </span>
                            <span className="text-[11px] leading-tight">
                              {optLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {shippingOption !== "store_pickup" && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-semibold text-on-surface-variant">
                        {t("ที่อยู่สำหรับจัดส่ง *", "收货地址 *")}
                      </span>
                      <textarea
                        rows={2}
                        required
                        maxLength={400}
                        value={shippingAddress}
                        onChange={(e) => setShippingAddress(e.target.value)}
                        placeholder={t(
                          "บ้านเลขที่ ถนน ตำบล อำเภอ จังหวัด รหัสไปรษณีย์",
                          "请填写详细收货地址及邮编"
                        )}
                        className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary resize-none"
                      />
                    </label>
                  )}

                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-semibold text-on-surface-variant">
                      {t("หมายเหตุถึงร้าน (ไม่บังคับ)", "给商家的留言（选填）")}
                    </span>
                    <input
                      type="text"
                      maxLength={300}
                      value={orderNote}
                      onChange={(e) => setOrderNote(e.target.value)}
                      placeholder={t(
                        "เช่น ขอส่งวันพรุ่งนี้ หรือรายละเอียดเพิ่มเติม",
                        "例如：明天发货或其他备注"
                      )}
                      className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary"
                    />
                  </label>
                </div>

                {submitError && (
                  <div className="rounded-xl bg-error-container text-on-error-container px-3 py-2.5 text-[12px] font-medium">
                    {submitError}
                  </div>
                )}

                {/* Submit Bar */}
                <div className="pt-2 border-t border-surface-container flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-on-surface-variant">
                      {t("ยอดรวมทั้งหมด", "订单总额")}
                    </p>
                    <p className="text-[19px] font-bold text-primary tabular-nums">
                      ฿{totalCartThb.toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    {submitting && (
                      <span className="material-symbols-outlined text-[18px] animate-spin">
                        progress_activity
                      </span>
                    )}
                    <span>
                      {submitting
                        ? t("กำลังส่งคำสั่งซื้อ...", "正在提交订单...")
                        : t("ยืนยันส่งคำสั่งซื้อ", "确认提交订单")}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
