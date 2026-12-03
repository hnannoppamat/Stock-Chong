import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  IncomingShopOrder,
  PublicShopCatalog,
  PublicShopColorOption,
  PublicShopProduct,
  ShippingOption,
} from "../types";
import {
  createIncomingShopOrderDoc,
  fetchPublicShopOnce,
} from "../services/firestoreService";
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
  SHOP_SHARE_TITLE,
  submitCustomerOrderToServer,
} from "../utils/shopOrderLink";
import { PaginationBar } from "./PaginationBar";
import { ResilientImage } from "./ResilientImage";

const SHOP_PRODUCTS_PER_PAGE = 20;

interface PublicShopOrderViewProps {
  shopToken: string;
  initialCatalog?: PublicShopCatalog | null;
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
  isPreview = false,
  onClosePreview,
}: PublicShopOrderViewProps) {
  const [catalog, setCatalog] = useState<PublicShopCatalog | null>(
    initialCatalog
  );
  const [loading, setLoading] = useState<boolean>(!initialCatalog);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [inStockOnly, setInStockOnly] = useState<boolean>(true);
  const [selectedColorByProduct, setSelectedColorByProduct] = useState<
    Record<string, string>
  >({});

  const [cart, setCart] = useState<CartItem[]>([]);
  const [showCheckout, setShowCheckout] = useState(false);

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
        // 1. Direct single-read Firestore fetch (works 100% free on Vercel/Cloud Run/iPad Safari without hanging WebChannel)
        const fromCloud = await fetchPublicShopOnce(shopToken);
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

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [currentPage, setCurrentPage] = useState(1);

  const filteredProducts = useMemo(() => {
    if (!catalog) return [];
    const q = deferredSearchQuery.trim().toLowerCase();
    return catalog.products.filter((p) => {
      if (inStockOnly && p.stock <= 0) return false;
      if (selectedCategory !== "all" && p.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const colorMatch = p.colors?.some((c) =>
        c.name.toLowerCase().includes(q)
      );
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        Boolean(colorMatch)
      );
    });
  }, [catalog, deferredSearchQuery, selectedCategory, inStockOnly]);

  useEffect(() => {
    setCurrentPage(1);
  }, [deferredSearchQuery, selectedCategory, inStockOnly]);

  const totalShopPages = Math.max(
    1,
    Math.ceil(filteredProducts.length / SHOP_PRODUCTS_PER_PAGE)
  );
  const safeShopPage = Math.min(currentPage, totalShopPages);
  const pagedProducts = useMemo(() => {
    const start = (safeShopPage - 1) * SHOP_PRODUCTS_PER_PAGE;
    return filteredProducts.slice(start, start + SHOP_PRODUCTS_PER_PAGE);
  }, [filteredProducts, safeShopPage]);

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
    color?: PublicShopColorOption
  ) => {
    const maxStock = getEffectiveStock(product, color);
    if (maxStock <= 0) return;

    const key = getCartKey(product.id, color?.name);
    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        if (existing.quantity >= maxStock) return prev;
        return prev.map((c) =>
          c.key === key ? { ...c, quantity: c.quantity + 1, maxStock } : c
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
          imageUrl: color?.imageUrl || product.imageUrl,
          colorName: color?.name,
          colorHex: color?.hex,
          maxStock,
          quantity: 1,
        },
      ];
    });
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
      let storeNameOut = catalog?.storeName || "DénewStock";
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
        const savedCloud = await createIncomingShopOrderDoc(shopToken, directOrder);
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
          <div className="max-w-xl mx-auto px-4 py-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[24px]">
                check_circle
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-secondary">
                ส่งคำสั่งซื้อสำเร็จแล้ว
              </p>
              <h1 className="text-[17px] font-bold text-on-surface truncate">
                {confirmedOrder.storeName}
              </h1>
            </div>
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
                              <span>สี{item.colorName}</span>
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
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary text-on-primary flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[22px]">
                storefront
              </span>
            </div>
            <div className="min-w-0">
              <h1 className="text-[16px] sm:text-[18px] font-bold text-on-surface truncate leading-tight">
                {SHOP_SHARE_TITLE}
              </h1>
              <p className="text-[11.5px] text-on-surface-variant truncate tabular-nums">
                สินค้าพร้อมส่งในคลัง {inStockProductsCount} รุ่น · กดเลือกใส่ตะกร้าแล้วสั่งได้ทันที
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isPreview && (
              <button
                type="button"
                onClick={() => void loadCatalog(false)}
                disabled={refreshing}
                aria-label="อัปเดตสต็อกล่าสุด"
                className="h-9 px-2.5 rounded-xl bg-surface-container-low border border-outline-variant/45 text-[12px] font-semibold text-on-surface-variant hover:text-primary flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <span
                  className={`material-symbols-outlined text-[17px] ${
                    refreshing ? "animate-spin" : ""
                  }`}
                >
                  refresh
                </span>
                <span className="hidden sm:inline">เช็กสต็อกสด</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCheckout(true)}
              className="h-9 px-3 rounded-xl bg-primary text-on-primary hover:bg-primary-dim text-[12.5px] font-semibold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">
                shopping_cart
              </span>
              <span className="tabular-nums">
                ตะกร้า{totalCartItems > 0 ? ` (${totalCartItems})` : ""}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Catalog Area */}
      <main className="max-w-6xl mx-auto px-4 pt-4 flex flex-col gap-4">
        {/* Search & Stock Filter Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 flex items-center bg-surface-container-low/80 border border-outline-variant/50 rounded-xl px-3.5 h-11 focus-within:bg-white focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition-all">
            <span className="material-symbols-outlined text-[20px] text-on-surface-variant mr-2">
              search
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่อสินค้า, รหัส SKU หรือสีที่ต้องการ..."
              className="w-full bg-transparent text-[13.5px] text-on-surface placeholder:text-on-surface-variant focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="ล้างคำค้นหา"
                className="w-7 h-7 rounded-lg text-on-surface-variant hover:bg-surface-container flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  close
                </span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setInStockOnly((prev) => !prev)}
            className={`h-11 px-3.5 rounded-xl border text-[12.5px] font-semibold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              inStockOnly
                ? "bg-[#e8fbf0] border-[#82d9ac] text-[#126642]"
                : "bg-white border-outline-variant/50 text-on-surface-variant"
            }`}
          >
            <span className="material-symbols-outlined text-[17px]">
              {inStockOnly ? "check_circle" : "inventory_2"}
            </span>
            <span>{inStockOnly ? "แสดงเฉพาะพร้อมส่ง" : "แสดงสินค้าทั้งหมด"}</span>
          </button>
        </div>

        {/* Category Filter Strip */}
        {categories.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
            <button
              type="button"
              onClick={() => setSelectedCategory("all")}
              className={`h-9 px-3.5 rounded-lg text-[12.5px] font-semibold shrink-0 cursor-pointer transition-colors ${
                selectedCategory === "all"
                  ? "bg-primary text-on-primary shadow-xs"
                  : "bg-surface-container-low text-on-surface-variant hover:text-on-surface"
              }`}
            >
              ทั้งหมด ({catalog.products.filter((p) => !inStockOnly || p.stock > 0).length})
            </button>
            {categories.map((cat) => {
              const count = catalog.products.filter(
                (p) => p.category === cat && (!inStockOnly || p.stock > 0)
              ).length;
              if (count === 0 && selectedCategory !== cat) return null;
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`h-9 px-3.5 rounded-lg text-[12.5px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    active
                      ? "bg-primary text-on-primary shadow-xs"
                      : "bg-surface-container-low text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* Product Grid */}
        {filteredProducts.length === 0 ? (
          <div className="rounded-2xl border border-outline-variant/40 bg-surface-container-low/40 p-10 text-center flex flex-col items-center gap-2">
            <span className="material-symbols-outlined text-[36px] text-on-surface-variant">
              inventory_2
            </span>
            <p className="text-[15px] font-semibold text-on-surface">
              ไม่พบสินค้าที่ตรงกับตัวกรอง
            </p>
            <p className="text-[12.5px] text-on-surface-variant">
              ลองล้างคำค้นหาหรือเปลี่ยนหมวดหมู่เพื่อดูสินค้าพร้อมส่งทั้งหมดในคลัง
            </p>
            {(searchQuery || selectedCategory !== "all" || inStockOnly) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedCategory("all");
                  setInStockOnly(false);
                }}
                className="mt-1 h-9 px-4 rounded-xl bg-primary text-on-primary text-[12.5px] font-semibold cursor-pointer"
              >
                ดูสินค้าทั้งหมด
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <PaginationBar
              currentPage={safeShopPage}
              totalItems={filteredProducts.length}
              pageSize={SHOP_PRODUCTS_PER_PAGE}
              itemLabel="สินค้า"
              onPageChange={(page) => {
                setCurrentPage(page);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {pagedProducts.map((product) => {
              const activeColor = getSelectedColorForProduct(product);
              const effectiveStock = getEffectiveStock(product, activeColor);
              const displayImage =
                (activeColor?.imageUrl && isSafePublicImageUrl(activeColor.imageUrl)
                  ? activeColor.imageUrl
                  : product.imageUrl) || "";
              const qtyInCart = getCartQty(product.id, activeColor?.name);
              const isOutOfStock = effectiveStock <= 0;

              return (
                <article
                  key={product.id}
                  className="bg-white rounded-2xl border border-outline-variant/40 overflow-hidden flex flex-col justify-between shadow-2xs hover:shadow-md transition-shadow"
                >
                  <div>
                    {/* Product Photo (4:3 clean aspect ratio) */}
                    <div className="relative aspect-[4/3] bg-surface-container-low overflow-hidden">
                      <ResilientImage
                        src={displayImage}
                        alt={product.name}
                        className={`w-full h-full object-cover ${
                          isOutOfStock ? "opacity-55 grayscale-[30%]" : ""
                        }`}
                      />
                      {isOutOfStock && (
                        <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                          <span className="px-2.5 py-1 rounded-lg bg-white/95 text-on-surface text-[11.5px] font-bold">
                            สินค้าหมดชั่วคราว
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Details */}
                    <div className="p-3 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-1 text-[10.5px] text-on-surface-variant">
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
                            ? "หมด"
                            : effectiveStock <= 5
                              ? `เหลือ ${effectiveStock.toLocaleString()} ใบ`
                              : "พร้อมส่ง"}
                        </span>
                      </div>

                      <h2 className="text-[13.5px] font-semibold text-on-surface leading-snug line-clamp-2 min-h-[36px]">
                        {product.name}
                      </h2>

                      <p className="text-[17px] font-bold text-primary tabular-nums">
                        ฿{product.sellPriceThb.toLocaleString()}
                      </p>

                      {/* Color Variant Picker */}
                      {product.colors && product.colors.length > 0 && (
                        <div className="pt-1 flex flex-col gap-1">
                          <span className="text-[10.5px] text-on-surface-variant truncate">
                            สีที่เลือก:{" "}
                            <strong className="text-on-surface">
                              {activeColor?.name || "-"}
                            </strong>
                          </span>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {product.colors.map((c) => {
                              const isSelected = activeColor?.name === c.name;
                              const colorOut =
                                typeof c.stock === "number" && c.stock <= 0;
                              return (
                                <button
                                  key={c.name}
                                  type="button"
                                  title={`${c.name}${
                                    typeof c.stock === "number" && c.stock <= 5
                                      ? c.stock <= 0
                                        ? " (หมด)"
                                        : ` (เหลือ ${c.stock} ใบ)`
                                      : ""
                                  }`}
                                  onClick={() =>
                                    setSelectedColorByProduct((prev) => ({
                                      ...prev,
                                      [product.id]: c.name,
                                    }))
                                  }
                                  className={`h-6 px-2 rounded-md border text-[10.5px] font-medium flex items-center gap-1 cursor-pointer transition-all ${
                                    isSelected
                                      ? "border-primary bg-primary-fixed/50 text-on-surface ring-1 ring-primary/40"
                                      : "border-outline-variant/50 bg-white text-on-surface-variant hover:border-primary/50"
                                  } ${colorOut ? "opacity-45 line-through" : ""}`}
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                                    style={{ backgroundColor: c.hex || "#94a3b8" }}
                                  />
                                  <span className="truncate max-w-[68px]">
                                    {c.name}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Add to Cart / Quantity Stepper */}
                  <div className="px-3 pb-3 pt-1">
                    {qtyInCart > 0 ? (
                      <div className="h-9 rounded-xl bg-primary-fixed/45 border border-primary/30 flex items-center justify-between px-1">
                        <button
                          type="button"
                          aria-label="ลดจำนวน"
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
                        <span className="text-[13px] font-bold text-on-primary-fixed tabular-nums">
                          {qtyInCart} ชิ้น
                        </span>
                        <button
                          type="button"
                          aria-label="เพิ่มจำนวน"
                          disabled={qtyInCart >= effectiveStock}
                          onClick={() => handleAddToCart(product, activeColor)}
                          className="w-8 h-7 rounded-lg bg-primary text-on-primary font-bold flex items-center justify-center cursor-pointer disabled:opacity-40 shadow-2xs"
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isOutOfStock}
                        onClick={() => handleAddToCart(product, activeColor)}
                        className="w-full h-9 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[12.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed transition-colors"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          add_shopping_cart
                        </span>
                        <span>{isOutOfStock ? "สินค้าหมด" : "ใส่ตะกร้า"}</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
            </div>
            <PaginationBar
              currentPage={safeShopPage}
              totalItems={filteredProducts.length}
              pageSize={SHOP_PRODUCTS_PER_PAGE}
              itemLabel="สินค้า"
              onPageChange={(page) => {
                setCurrentPage(page);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
          </div>
        )}
      </main>

      {/* Sticky Bottom Cart Bar */}
      {totalCartItems > 0 && !showCheckout && (
        <div className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-outline-variant/45 px-4 py-3 shadow-md">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11.5px] text-on-surface-variant tabular-nums">
                เลือกแล้ว {totalCartItems} ชิ้น ({cart.length} รายการ)
              </p>
              <p className="text-[18px] font-bold text-primary tabular-nums leading-tight">
                ฿{totalCartThb.toLocaleString()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCheckout(true)}
              className="h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-semibold flex items-center gap-2 shadow-sm cursor-pointer active:scale-[0.98] transition-all shrink-0"
            >
              <span>สรุปตะกร้า &amp; สั่งซื้อ</span>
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
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowCheckout(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-md border border-outline-variant/50 max-h-[92vh] flex flex-col overflow-hidden"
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
                  <h2 className="text-[15px] font-bold text-on-surface truncate">
                    ตะกร้าสินค้า &amp; ยืนยันสั่งซื้อ
                  </h2>
                  <p className="text-[11.5px] text-on-surface-variant tabular-nums">
                    {totalCartItems} ชิ้น · ยอดรวม ฿{totalCartThb.toLocaleString()}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="ปิดตะกร้าสินค้า"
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
                  ยังไม่มีสินค้าในตะกร้า
                </p>
                <button
                  type="button"
                  onClick={() => setShowCheckout(false)}
                  className="mt-2 h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-semibold cursor-pointer"
                >
                  เลือกสินค้าต่อ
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
                          {item.colorName ? ` · สี${item.colorName}` : ""} · ฿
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
                    ข้อมูลผู้สั่งซื้อ
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-semibold text-on-surface-variant">
                        ชื่อผู้สั่ง / ชื่อร้าน *
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="เช่น คุณแนน / ร้านส้มโอ"
                        className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-semibold text-on-surface-variant">
                        เบอร์โทรศัพท์ *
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
                      LINE ID (ไม่บังคับ)
                    </span>
                    <input
                      type="text"
                      maxLength={80}
                      value={customerLineId}
                      onChange={(e) => setCustomerLineId(e.target.value)}
                      placeholder="@lineid ของลูกค้า"
                      className="h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary"
                    />
                  </label>

                  {/* Shipping Method */}
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11.5px] font-semibold text-on-surface-variant">
                      วิธีรับสินค้า
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {SHIPPING_CHOICES.map((opt) => {
                        const active = shippingOption === opt.id;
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
                              {opt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {shippingOption !== "store_pickup" && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11.5px] font-semibold text-on-surface-variant">
                        ที่อยู่สำหรับจัดส่ง *
                      </span>
                      <textarea
                        rows={2}
                        required
                        maxLength={400}
                        value={shippingAddress}
                        onChange={(e) => setShippingAddress(e.target.value)}
                        placeholder="บ้านเลขที่ ถนน ตำบล อำเภอ จังหวัด รหัสไปรษณีย์"
                        className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:bg-white focus:border-primary resize-none"
                      />
                    </label>
                  )}

                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-semibold text-on-surface-variant">
                      หมายเหตุถึงร้าน (ไม่บังคับ)
                    </span>
                    <input
                      type="text"
                      maxLength={300}
                      value={orderNote}
                      onChange={(e) => setOrderNote(e.target.value)}
                      placeholder="เช่น ขอส่งวันพรุ่งนี้ หรือรายละเอียดเพิ่มเติม"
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
                      ยอดรวมทั้งหมด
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
                      {submitting ? "กำลังส่งคำสั่งซื้อ..." : "ยืนยันส่งคำสั่งซื้อ"}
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
