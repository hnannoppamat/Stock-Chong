import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Customer,
  OrderFulfillmentType,
  OrderItem,
  ProductColorVariant,
  ProductItem,
} from "../../types";
import {
  resolveOrderItemImage,
  resolveProductDisplayImage,
  resolveProductHighResImage,
} from "../../utils/orderItemImage";
import { ImageLightboxModal } from "../ImageLightboxModal";
import { PaginationBar } from "../PaginationBar";
import { ResilientImage } from "../ResilientImage";
import { CREATE_ORDER_PRODUCTS_PER_PAGE, PRESET_COLORS } from "./modalConstants";

interface CreateOrderModalProps {
  products: ProductItem[];
  customers: Customer[];
  staffNames?: string[];
  initialCustomer?: Customer | null;
  initialProduct?: ProductItem | null;
  onClose: () => void;
  onCreateOrder: (
    customerName: string,
    items: OrderItem[],
    orderType: OrderFulfillmentType,
    customerId?: string,
    createdBy?: string
  ) => void;
}

export function CreateOrderModal({
  products,
  customers,
  staffNames = [],
  initialCustomer,
  initialProduct,
  onClose,
  onCreateOrder,
}: CreateOrderModalProps) {
  const createdByInputRef = useRef<HTMLInputElement>(null);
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
    const normalizedQuery = deferredSearchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (!normalizedQuery) return true;
      const matchesText =
        p.name.toLowerCase().includes(normalizedQuery) ||
        p.sku.toLowerCase().includes(normalizedQuery) ||
        p.category.toLowerCase().includes(normalizedQuery);
      const matchesColor = p.colors?.some((c) =>
        c.name.toLowerCase().includes(normalizedQuery)
      );
      return matchesText || Boolean(matchesColor);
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

  const draftTotal = draftItems.reduce(
    (sum, item) => sum + item.quantity * item.unitPriceThb,
    0
  );
  const draftTotalPieces = draftItems.reduce(
    (sum, item) => sum + item.quantity,
    0
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draftItems.length === 0) return;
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
    onCreateOrder(
      cleanName,
      draftItems,
      orderType,
      verifiedCustomerId,
      cleanCreatedBy
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-inverse-surface/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md max-h-[92vh] flex flex-col overflow-hidden"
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

        {/* Scrollable Body */}
        <form
          id="create-order-modal-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4"
        >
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
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อสินค้า, SKU, หมวดหมู่ หรือสี..."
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
                        {item.colorName && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-on-surface-variant">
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
            disabled={draftItems.length === 0}
            className="flex-[1.6] h-11 rounded-xl bg-primary text-on-primary font-semibold text-[14px] flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98] transition-transform disabled:opacity-45 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">check</span>
            <span>
              {draftItems.length > 0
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

