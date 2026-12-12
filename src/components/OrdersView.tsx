import {
  memo,
  ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CourierName,
  Order,
  OrderChangeRequest,
  OrderFulfillmentType,
  OrderItem,
  OrdersTab,
  OrderStatus,
  ProductItem,
  RoleMode,
  ShippingOption,
} from "../types";
import { uploadPhoto } from "../utils/image";
import { useIosScrollLock } from "../utils/iosScrollLock";
import { resolveOrderItemImage } from "../utils/orderItemImage";
import { formatOrderOwnerLabel } from "../utils/orderShare";
import { analyzeOrderShortage } from "../utils/shortageAlert";
import { ImageLightboxModal } from "./ImageLightboxModal";
import { PaginationBar } from "./PaginationBar";
import { ResilientImage } from "./ResilientImage";

const ORDERS_PER_PAGE = 20;

interface OrdersViewProps {
  role: RoleMode;
  orders: Order[];
  products?: ProductItem[];
  activeOrderTab: OrdersTab;
  onTabChange: (tab: OrdersTab) => void;
  onOpenCreateOrder: () => void;
  onToggleItemPicked: (orderId: string, itemIndex: number) => void;
  onUpdateItemPick?: (
    orderId: string,
    itemIndex: number,
    update: { pickedQuantity: number; outOfStock: boolean }
  ) => void;
  onConfirmPack: (orderId: string) => void;
  onMarkReadyToShip: (orderId: string) => void;
  onConfirmShip: (
    orderId: string,
    options: {
      shippingOption: ShippingOption;
      carrierName?: string;
      courier?: CourierName;
      trackingCode?: string;
    }
  ) => void;
  onOpenPrintLabel: (order: Order) => void;
  onOpenPaymentQr: (order: Order) => void;
  onOpenShareOrder: (order: Order) => void;
  onOpenDeliveryConfirm: (order: Order) => void;
  onUpdateOrder?: (updatedOrder: Order) => void;
  onDeleteOrder: (orderId: string) => void;
  onAttachItemImage?: (
    orderId: string,
    itemIndex: number,
    imageUrl: string
  ) => void;
  hasMoreCloudOrders?: boolean;
  isLoadingMoreOrders?: boolean;
  onLoadMoreOrders?: () => void;
  orderChangeRequests?: OrderChangeRequest[];
  onOpenExchangeOrder?: (order: Order) => void;
  onOpenReturnOrder?: (order: Order) => void;
  onApproveOrderChangeRequest?: (reqId: string, approved: boolean) => void;
  onCompleteExchangeDelivery?: (req: OrderChangeRequest) => void;
  canSendShortageToChat?: (order: Order) => boolean;
  onNotifyCustomerShortage?: (
    order: Order,
    channel: "chat" | "copy" | "share"
  ) => Promise<boolean> | void;
}

const COURIERS: CourierName[] = [
  "Flash Express",
  "J&T Express",
  "Kerry Express",
  "ไปรษณีย์ไทย",
];

const CUSTOM_CARRIER_VALUE = "__custom__";

const SHIPPING_OPTIONS: {
  id: ShippingOption;
  label: string;
  shortDesc: string;
  icon: string;
}[] = [
  {
    id: "store_delivery",
    label: "ส่งถึงหน้าร้าน",
    shortDesc: "ร้านนำส่งให้ถึงหน้าร้านลูกค้า",
    icon: "store",
  },
  {
    id: "carrier",
    label: "ส่งขนส่ง",
    shortDesc: "ส่งผ่านบริษัทขนส่งพร้อมระบุชื่อขนส่ง",
    icon: "local_shipping",
  },
  {
    id: "store_pickup",
    label: "มารับหน้าร้าน",
    shortDesc: "ลูกค้าเข้ามารับสินค้าด้วยตนเอง",
    icon: "storefront",
  },
];

function getShippingOptionLabel(
  option?: ShippingOption,
  carrierName?: string,
  courier?: CourierName
): string {
  if (option === "store_delivery") return "ส่งถึงหน้าร้าน";
  if (option === "store_pickup") return "มารับหน้าร้าน";
  if (option === "carrier") {
    const name = carrierName || courier;
    return name ? `ส่งขนส่ง (${name})` : "ส่งขนส่ง";
  }
  if (carrierName) return carrierName;
  if (courier) return courier;
  return "จัดส่งสำเร็จ";
}

function generateTrackingCode(courierName: string): string {
  const num = Math.floor(100000000 + Math.random() * 900000000);
  if (courierName === "Flash Express") return `TH${num}A`;
  if (courierName === "J&T Express") return `82${num}`;
  if (courierName === "Kerry Express") return `KEX${num}`;
  if (courierName === "ไปรษณีย์ไทย") return `ED${num}TH`;
  return `SF${num}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeCodeText(value: string): string {
  return value.toLowerCase().replace(/[#\s\-_]+/g, "");
}

function renderHighlightedText(text: string, query: string): ReactNode {
  const tokens = query
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^#+/, ""))
    .filter((t) => t.length > 0);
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

const ORDER_STATUS_META: Record<
  Order["status"],
  { label: string; badgeClass: string }
> = {
  pending: {
    label: "รอยืนยันออเดอร์",
    badgeClass: "bg-tertiary-fixed/85 text-on-tertiary-fixed",
  },
  packing: {
    label: "กำลังแพ็ค",
    badgeClass: "bg-amber-100 text-amber-900",
  },
  ready_to_ship: {
    label: "รอจัดส่ง",
    badgeClass: "bg-primary-fixed/85 text-on-primary-fixed",
  },
  shipping: {
    label: "กำลังจัดส่ง",
    badgeClass: "bg-sky-100 text-sky-900",
  },
  shipped: {
    label: "จัดส่งแล้ว",
    badgeClass: "bg-secondary-container text-on-secondary-container",
  },
};

export const OrdersView = memo(function OrdersView({
  role,
  orders,
  products,
  activeOrderTab,
  onTabChange,
  onOpenCreateOrder,
  onToggleItemPicked,
  onUpdateItemPick,
  onConfirmPack,
  onMarkReadyToShip,
  onConfirmShip,
  onOpenPrintLabel,
  onOpenPaymentQr,
  onOpenShareOrder,
  onOpenDeliveryConfirm,
  onUpdateOrder,
  onDeleteOrder,
  onAttachItemImage,
  hasMoreCloudOrders = false,
  isLoadingMoreOrders = false,
  onLoadMoreOrders,
  orderChangeRequests = [],
  onOpenExchangeOrder,
  onOpenReturnOrder,
  onApproveOrderChangeRequest,
  onCompleteExchangeDelivery,
  canSendShortageToChat,
  onNotifyCustomerShortage,
}: OrdersViewProps) {
  const [notifyingShortageOrderId, setNotifyingShortageOrderId] = useState<
    string | null
  >(null);
  const [notifiedShortageOrders, setNotifiedShortageOrders] = useState<
    Record<string, string>
  >({});
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [currentPage, setCurrentPage] = useState(1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const ordersListTopRef = useRef<HTMLDivElement | null>(null);
  const attachPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const attachPhotoTargetRef = useRef<{
    orderId: string;
    itemIndex: number;
    hasColor: boolean;
  } | null>(null);
  const [uploadingPhotoKey, setUploadingPhotoKey] = useState<string | null>(
    null
  );
  const [failedImageSignatures, setFailedImageSignatures] = useState<
    Record<string, string>
  >({});
  const [previewItemImage, setPreviewItemImage] = useState<{
    src: string;
    fallbackSrc?: string;
    fallbackUrls?: string[];
    title: string;
    subtitle?: string;
  } | null>(null);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(
    null
  );
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editCustomerName, setEditCustomerName] = useState("");
  const [editChannel, setEditChannel] = useState("");
  const [editOrderType, setEditOrderType] = useState<OrderFulfillmentType>("delivery");
  const [editStatus, setEditStatus] = useState<OrderStatus>("pending");
  const [editShippingOption, setEditShippingOption] = useState<ShippingOption>("carrier");
  const [editCarrierName, setEditCarrierName] = useState("");
  const [editTrackingCode, setEditTrackingCode] = useState("");
  const [editDeliveryNote, setEditDeliveryNote] = useState("");
  const [editItems, setEditItems] = useState<OrderItem[]>([]);

  useIosScrollLock(Boolean(editingOrder));

  const pendingOrderChangeRequests = useMemo(
    () => orderChangeRequests.filter((r) => r.status === "pending"),
    [orderChangeRequests]
  );

  const changeRequestsByOrderId = useMemo(() => {
    const map = new Map<string, OrderChangeRequest[]>();
    for (const req of orderChangeRequests) {
      const list = map.get(req.orderId) ?? [];
      list.push(req);
      map.set(req.orderId, list);
    }
    return map;
  }, [orderChangeRequests]);

  const openEditOrder = (order: Order) => {
    setEditingOrder(order);
    setEditCustomerName(order.customerName);
    setEditChannel(order.channel || "");
    setEditOrderType(order.orderType || "delivery");
    setEditStatus(order.status);
    setEditShippingOption(order.shippingOption || "carrier");
    setEditCarrierName(order.carrierName || order.courier || "");
    setEditTrackingCode(order.trackingCode || "");
    setEditDeliveryNote(order.deliveryNote || "");
    setEditItems(order.items.map((it) => ({ ...it })));
  };

  const handleSaveEditOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder || !onUpdateOrder) return;
    const cleanCustomer = editCustomerName.trim();
    if (!cleanCustomer || editItems.length === 0) return;
    const sanitizedItems = editItems.map((it) => ({
      ...it,
      quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
      unitPriceThb: Math.max(0, Number(it.unitPriceThb) || 0),
    }));
    const nextTotal = sanitizedItems.reduce(
      (sum, it) => sum + it.quantity * it.unitPriceThb,
      0
    );
    const cleanCarrier = editCarrierName.trim();
    const matchedCourier = COURIERS.find((c) => c === cleanCarrier);
    onUpdateOrder({
      ...editingOrder,
      customerName: cleanCustomer.slice(0, 120),
      channel: editChannel.trim() ? editChannel.trim().slice(0, 60) : undefined,
      orderType: editOrderType,
      status: editStatus,
      shippingOption: editShippingOption,
      carrierName: cleanCarrier ? cleanCarrier.slice(0, 80) : undefined,
      courier: matchedCourier,
      trackingCode: editTrackingCode.trim()
        ? editTrackingCode.trim().slice(0, 64)
        : undefined,
      deliveryNote: editDeliveryNote.trim()
        ? editDeliveryNote.trim().slice(0, 500)
        : undefined,
      items: sanitizedItems,
      totalThb: nextTotal,
    });
    setEditingOrder(null);
  };
  const [shippingOptionByOrder, setShippingOptionByOrder] = useState<
    Record<string, ShippingOption>
  >({});
  const [carrierSelectByOrder, setCarrierSelectByOrder] = useState<
    Record<string, string>
  >({});
  const [customCarrierByOrder, setCustomCarrierByOrder] = useState<
    Record<string, string>
  >({});
  const [trackingByOrder, setTrackingByOrder] = useState<Record<string, string>>(
    {}
  );
  const [carrierErrorByOrder, setCarrierErrorByOrder] = useState<
    Record<string, string>
  >({});
  const [photoAlert, setPhotoAlert] = useState<{
    type: "warning" | "error";
    message: string;
  } | null>(null);
  const [editingPickKey, setEditingPickKey] = useState<string | null>(null);
  const [pickQtyDraft, setPickQtyDraft] = useState<string>("");
  const [pickFilterByOrder, setPickFilterByOrder] = useState<
    Record<string, "all" | "unpicked" | "picked">
  >({});
  const [autoSavedPickByOrder, setAutoSavedPickByOrder] = useState<
    Record<string, string>
  >({});

  const markPickAutoSaved = (orderId: string) => {
    const nowLabel = new Date().toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    setAutoSavedPickByOrder((prev) => ({ ...prev, [orderId]: nowLabel }));
  };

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

  const {
    pendingOrders,
    packingOrders,
    readyToShipOrders,
    shippingOrders,
    shippedOrders,
  } = useMemo(() => {
    const pending: Order[] = [];
    const packing: Order[] = [];
    const readyToShip: Order[] = [];
    const shipping: Order[] = [];
    const shipped: Order[] = [];
    for (const o of orders) {
      if (o.status === "pending") pending.push(o);
      else if (o.status === "packing") packing.push(o);
      else if (o.status === "ready_to_ship") readyToShip.push(o);
      else if (o.status === "shipping") shipping.push(o);
      else if (o.status === "shipped") shipped.push(o);
    }
    return {
      pendingOrders: pending,
      packingOrders: packing,
      readyToShipOrders: readyToShip,
      shippingOrders: shipping,
      shippedOrders: shipped,
    };
  }, [orders]);

  const uniqueCustomerNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const order of orders) {
      const clean = (order.customerName || "").trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        list.push(clean);
      }
    }
    return list;
  }, [orders]);

  const hasActiveSearch = deferredSearchQuery.trim().length > 0;

  const allSearchMatches = useMemo(() => {
    const trimmed = deferredSearchQuery.trim().toLowerCase();
    if (!trimmed) return orders;
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    const normalizedQuery = normalizeCodeText(trimmed);

    return orders.filter((order) => {
      const customerLower = (order.customerName || "").toLowerCase();
      const normalizedCustomer = normalizeCodeText(order.customerName || "");
      const idLower = order.id.toLowerCase();
      const idWithHash = `#${idLower}`;
      const normalizedId = normalizeCodeText(order.id);
      const effectiveTracking = (
        trackingByOrder[order.id] ??
        order.trackingCode ??
        ""
      ).trim();
      const trackingLower = effectiveTracking.toLowerCase();
      const normalizedTracking = normalizeCodeText(effectiveTracking);

      if (
        normalizedQuery.length > 0 &&
        (normalizedCustomer.includes(normalizedQuery) ||
          normalizedId.includes(normalizedQuery) ||
          (normalizedTracking.length > 0 &&
            normalizedTracking.includes(normalizedQuery)))
      ) {
        return true;
      }

      return tokens.every((token) => {
        const cleanToken = token.replace(/^#+/, "");
        const normalizedToken = normalizeCodeText(token);
        return (
          customerLower.includes(token) ||
          (normalizedToken.length > 0 &&
            normalizedCustomer.includes(normalizedToken)) ||
          idLower.includes(cleanToken) ||
          idWithHash.includes(token) ||
          (normalizedToken.length > 0 &&
            normalizedId.includes(normalizedToken)) ||
          (trackingLower.length > 0 && trackingLower.includes(cleanToken)) ||
          (normalizedToken.length > 0 &&
            normalizedTracking.length > 0 &&
            normalizedTracking.includes(normalizedToken))
        );
      });
    });
  }, [orders, deferredSearchQuery, trackingByOrder]);

  const visibleOrders = useMemo(() => {
    if (hasActiveSearch) {
      return allSearchMatches;
    }
    if (activeOrderTab === "pending") return pendingOrders;
    if (activeOrderTab === "packing") return packingOrders;
    if (activeOrderTab === "ready_to_ship") return readyToShipOrders;
    if (activeOrderTab === "shipping") return shippingOrders;
    if (activeOrderTab === "shipped") return shippedOrders;
    return pendingOrders;
  }, [
    hasActiveSearch,
    allSearchMatches,
    activeOrderTab,
    pendingOrders,
    packingOrders,
    readyToShipOrders,
    shippingOrders,
    shippedOrders,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [activeOrderTab, deferredSearchQuery]);

  const totalOrderPages = Math.max(
    1,
    Math.ceil(visibleOrders.length / ORDERS_PER_PAGE)
  );
  const safeOrderPage = Math.min(currentPage, totalOrderPages);
  const pagedOrders = useMemo(() => {
    const start = (safeOrderPage - 1) * ORDERS_PER_PAGE;
    return visibleOrders.slice(start, start + ORDERS_PER_PAGE);
  }, [visibleOrders, safeOrderPage]);

  const handleOrderPageChange = (page: number) => {
    setCurrentPage(page);
    ordersListTopRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const getSelectedShippingOption = (order: Order): ShippingOption => {
    if (shippingOptionByOrder[order.id]) return shippingOptionByOrder[order.id];
    if (order.shippingOption) return order.shippingOption;
    return order.orderType === "walk_in" ? "store_pickup" : "carrier";
  };

  const getSelectedCarrierChoice = (order: Order): string => {
    if (carrierSelectByOrder[order.id]) return carrierSelectByOrder[order.id];
    if (order.carrierName) {
      if (COURIERS.includes(order.carrierName as CourierName)) {
        return order.carrierName;
      }
      return CUSTOM_CARRIER_VALUE;
    }
    return order.courier ?? "Flash Express";
  };

  const getResolvedCarrierName = (order: Order): string => {
    const choice = getSelectedCarrierChoice(order);
    if (choice === CUSTOM_CARRIER_VALUE) {
      return (
        customCarrierByOrder[order.id] ??
        (order.carrierName && !COURIERS.includes(order.carrierName as CourierName)
          ? order.carrierName
          : "")
      ).trim();
    }
    return choice;
  };

  const statusSource = hasActiveSearch ? allSearchMatches : orders;

  const tabs: {
    id: OrdersTab;
    label: string;
    count?: number;
    icon?: string;
  }[] = [
    {
      id: "pending",
      label: "รอยืนยัน",
      count: statusSource.filter((o) => o.status === "pending").length,
    },
    {
      id: "packing",
      label: "กำลังแพ็ค",
      count: statusSource.filter((o) => o.status === "packing").length,
    },
    {
      id: "ready_to_ship",
      label: "รอจัดส่ง",
      count: statusSource.filter((o) => o.status === "ready_to_ship").length,
    },
    {
      id: "shipping",
      label: "กำลังจัดส่ง",
      count: statusSource.filter((o) => o.status === "shipping").length,
    },
    {
      id: "shipped",
      label: "จัดส่งแล้ว",
      count: statusSource.filter((o) => o.status === "shipped").length,
    },
  ];

  const handleSelectStatusCard = (status: OrdersTab) => {
    if (hasActiveSearch) {
      setSearchQuery("");
    }
    onTabChange(status);
  };

  const handleTriggerAttachPhoto = (
    orderId: string,
    itemIndex: number,
    hasColor: boolean
  ) => {
    if (!onAttachItemImage) return;
    attachPhotoTargetRef.current = { orderId, itemIndex, hasColor };
    attachPhotoInputRef.current?.click();
  };

  const handleAttachPhotoFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    const target = attachPhotoTargetRef.current;
    e.target.value = "";
    if (!file || !target || !onAttachItemImage) return;
    const key = `${target.orderId}:${target.itemIndex}`;
    setUploadingPhotoKey(key);
    setPhotoAlert(null);
    try {
      const result = await uploadPhoto(file, {
        folder: target.hasColor ? "colors" : "products",
        maxDimension: 900,
      });
      onAttachItemImage(target.orderId, target.itemIndex, result.url);
      if (result.warningMessage) {
        setPhotoAlert({ type: "warning", message: result.warningMessage });
      }
      setFailedImageSignatures((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    } catch (err) {
      setPhotoAlert({
        type: "error",
        message:
          err instanceof Error && err.message
            ? err.message
            : "อัปโหลดรูปสินค้าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
      });
    } finally {
      setUploadingPhotoKey(null);
      attachPhotoTargetRef.current = null;
    }
  };

  return (
    <div className="flex flex-col w-full gap-4 pb-6">
      <input
        ref={attachPhotoInputRef}
        type="file"
        accept="image/*,.heic,.heif"
        className="hidden"
        onChange={handleAttachPhotoFileChange}
      />
      {photoAlert && (
        <div
          role="alert"
          className={`rounded-xl px-3.5 py-2.5 text-[12px] leading-snug flex items-start gap-2 border ${
            photoAlert.type === "error"
              ? "bg-error-container/50 border-error/40 text-error"
              : "bg-amber-50 border-amber-300/80 text-amber-900"
          }`}
        >
          <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
            {photoAlert.type === "error" ? "error" : "warning"}
          </span>
          <span className="flex-1">{photoAlert.message}</span>
          <button
            type="button"
            onClick={() => setPhotoAlert(null)}
            aria-label="ปิดการแจ้งเตือน"
            className="text-current opacity-75 hover:opacity-100 cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}
      {/* Top-of-Page Real-Time Customer & Order Search Bar */}
      <div className="bg-surface-container-lowest border border-outline-variant/45 rounded-2xl p-2 shadow-xs">
        <div
          role="search"
          aria-label="ค้นหาออเดอร์ด้วยชื่อลูกค้า เลขออเดอร์ หรือเลขพัสดุ"
          className="relative flex items-center w-full bg-white border-2 border-primary/55 hover:border-primary/80 rounded-xl px-3.5 h-11 shadow-[0_2px_10px_rgba(201,77,127,0.12)] transition-all focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15"
        >
          <span className="material-symbols-outlined text-[20px] mr-2 text-primary shrink-0">
            search
          </span>
          <input
            ref={searchInputRef}
            type="text"
            role="searchbox"
            list="orders-customer-suggestions"
            aria-label="ค้นหาออเดอร์ด้วยชื่อลูกค้า เลขออเดอร์ หรือเลขพัสดุ"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && searchQuery) {
                e.preventDefault();
                setSearchQuery("");
              }
            }}
            placeholder="ค้นหาชื่อลูกค้าแบบเรียลไทม์, เลขออเดอร์ หรือเลขพัสดุ..."
            className="w-full min-w-0 bg-transparent text-on-surface placeholder:text-on-surface-variant/85 text-[14px] font-medium focus:outline-none"
          />
          <datalist id="orders-customer-suggestions">
            {uniqueCustomerNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {hasActiveSearch ? (
            <div className="flex items-center gap-1.5 shrink-0 ml-2">
              <span className="text-[11px] font-semibold text-primary bg-primary-fixed/65 px-2 py-0.5 rounded-md tabular-nums whitespace-nowrap">
                พบ {visibleOrders.length}
              </span>
              <button
                type="button"
                aria-label="ล้างคำค้นหาออเดอร์"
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
      </div>

      {/* Top Quick Order CTA */}
      <button
        type="button"
        onClick={onOpenCreateOrder}
        className="w-full min-h-[48px] px-4 rounded-xl bg-primary text-on-primary font-semibold text-[14px] flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-transform cursor-pointer hover:bg-primary-dim"
      >
        <span className="material-symbols-outlined text-[20px]">
          add_shopping_cart
        </span>
        <span>+ สร้างออเดอร์ใหม่</span>
      </button>

      {/* Owner Pending Exchange / Return Approval Banner */}
      {role === "owner" &&
        pendingOrderChangeRequests.length > 0 &&
        onApproveOrderChangeRequest && (
          <div className="bg-amber-50 border border-amber-300/80 rounded-xl p-3.5 space-y-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-amber-200/80 text-amber-900 flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[18px]">
                    approval
                  </span>
                </span>
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-amber-950 truncate">
                    คำขออนุมัติเปลี่ยน / คืนสินค้า ({pendingOrderChangeRequests.length} รายการ)
                  </p>
                  <p className="text-[11px] text-amber-900/80">
                    ตรวจสอบเหตุผลและกดอนุมัติเพื่อให้ระบบอัปเดตบิลและสต็อกอัตโนมัติ
                  </p>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              {pendingOrderChangeRequests.slice(0, 6).map((req) => {
                const reqTypeLabel =
                  req.type === "return"
                    ? "คืนสินค้าเข้าคลัง"
                    : req.type === "exchange_different"
                      ? "เปลี่ยนรหัสสินค้าในบิล"
                      : "เปลี่ยนรหัสเดิม (ใบเดิม)";
                return (
                  <div
                    key={req.id}
                    className="bg-surface-container-lowest rounded-lg p-2.5 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                            req.type === "return"
                              ? "bg-error-container text-error"
                              : req.type === "exchange_different"
                                ? "bg-primary-fixed text-on-primary-fixed"
                                : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          {reqTypeLabel}
                        </span>
                        <span className="text-[12.5px] font-bold text-on-surface">
                          #{req.orderId} · {req.customerName}
                        </span>
                        {req.items.length > 1 && (
                          <span className="text-[11px] font-semibold text-on-surface-variant tabular-nums">
                            · {req.items.length} รายการ
                          </span>
                        )}
                      </div>
                      <div className="text-[11.5px] text-on-surface space-y-0.5">
                        {req.items.map((it, itemIdx) => {
                          const repSku =
                            it.replacementSku ||
                            (req.items.length === 1
                              ? req.replacementSku
                              : undefined);
                          const repName =
                            it.replacementProductName ||
                            (req.items.length === 1
                              ? req.replacementProductName
                              : undefined);
                          const repColor = it.replacementSku
                            ? it.replacementColorName
                            : req.items.length === 1
                              ? req.replacementColorName
                              : undefined;
                          return (
                            <p
                              key={`${it.productId}-${it.itemIndex}-${itemIdx}`}
                              className="leading-snug"
                            >
                              {req.items.length > 1 ? `${itemIdx + 1}. ` : ""}
                              {it.name} ({it.sku}
                              {it.colorName ? ` · ${it.colorName}` : ""}) ×
                              {it.quantity}
                              {req.type === "exchange_different" && repSku && (
                                <>
                                  {" → "}
                                  <strong className="text-primary">
                                    {repName} ({repSku}
                                    {repColor ? ` · ${repColor}` : ""})
                                  </strong>
                                </>
                              )}
                            </p>
                          );
                        })}
                      </div>
                      <p className="text-[11px] text-on-surface-variant">
                        เหตุผล: <span className="text-on-surface font-medium">{req.reason}</span> · โดย {req.requestedBy} ({req.createdAt})
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onApproveOrderChangeRequest(req.id, true)}
                        className="h-9 px-3 rounded-lg bg-secondary text-on-secondary text-[12px] font-bold cursor-pointer"
                      >
                        อนุมัติ
                      </button>
                      <button
                        type="button"
                        onClick={() => onApproveOrderChangeRequest(req.id, false)}
                        className="h-9 px-3 rounded-lg bg-error-container text-error text-[12px] font-bold cursor-pointer"
                      >
                        ปฏิเสธ
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

      {/* Status Tabs */}
      <div
        className="bg-surface-container rounded-xl p-1 grid grid-cols-2 sm:grid-cols-5 gap-1"
        role="tablist"
      >
        {tabs.map((tab) => {
          const isActive = activeOrderTab === tab.id && !hasActiveSearch;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => handleSelectStatusCard(tab.id)}
              className={`py-2 px-1.5 sm:px-2 rounded-lg text-[11.5px] sm:text-[12px] font-medium transition-all flex items-center justify-center gap-1 sm:gap-1.5 min-h-[44px] cursor-pointer ${
                isActive
                  ? "bg-surface-container-lowest text-primary shadow-sm font-semibold"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              {tab.icon && (
                <span className="material-symbols-outlined text-[16px]">
                  {tab.icon}
                </span>
              )}
              <span className="whitespace-nowrap">{tab.label}</span>
              {typeof tab.count === "number" && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${
                    isActive
                      ? "bg-primary-fixed text-on-primary-fixed font-semibold"
                      : "bg-surface-container-highest text-on-surface-variant"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Search Summary Strip */}
      {hasActiveSearch && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[12px] text-on-surface-variant tabular-nums">
          <span>
            แสดง {visibleOrders.length} ออเดอร์ จากทั้งหมด {orders.length} ออเดอร์
            {` · ค้นหา: "${searchQuery.trim()}"`}
          </span>
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            className="text-[11.5px] font-semibold text-primary hover:underline cursor-pointer"
          >
            ล้างคำค้นหา
          </button>
        </div>
      )}

      <div ref={ordersListTopRef} />
      {visibleOrders.length === 0 ? (
        <div className="bg-surface-container-lowest rounded-xl p-10 text-center flex flex-col items-center justify-center gap-2 shadow-sm border border-outline-variant/30">
          <div className="w-14 h-14 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant">
            <span className="material-symbols-outlined text-[28px]">
              {hasActiveSearch ? "search_off" : "inventory_2"}
            </span>
          </div>
          <p className="text-[16px] font-semibold text-on-surface">
            {hasActiveSearch
              ? "ไม่พบออเดอร์ที่ตรงกับคำค้นหา"
              : "ไม่มีออเดอร์ในหมวดนี้"}
          </p>
          <p className="text-[13px] text-on-surface-variant">
            {hasActiveSearch
              ? `ไม่พบข้อมูลสำหรับ "${searchQuery.trim()}" จากชื่อลูกค้า เลขออเดอร์ หรือเลขพัสดุ`
              : "ออเดอร์ที่อัปเดตสถานะแล้วจะแสดงที่นี่โดยอัตโนมัติ"}
          </p>
          {hasActiveSearch && (
            <div className="flex items-center justify-center gap-2 flex-wrap mt-2">
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="h-9 px-3.5 rounded-lg bg-surface-container text-on-surface text-[12px] font-semibold cursor-pointer"
              >
                ล้างคำค้นหา
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <PaginationBar
            currentPage={safeOrderPage}
            totalItems={visibleOrders.length}
            pageSize={ORDERS_PER_PAGE}
            itemLabel="ออเดอร์"
            onPageChange={handleOrderPageChange}
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {pagedOrders.map((order) => {
            const getItemPickedQty = (item: Order["items"][number]) => {
              if (item.outOfStock) return 0;
              if (typeof item.pickedQuantity === "number") {
                return Math.max(0, Math.min(item.quantity, item.pickedQuantity));
              }
              return item.picked ? item.quantity : 0;
            };
            const unpickedCount = order.items.filter(
              (i) => !i.outOfStock && getItemPickedQty(i) === 0
            ).length;
            const checkedCount = Math.max(
              0,
              order.items.length - unpickedCount
            );
            const shortOrOutCount = order.items.filter((i) => {
              const qty = getItemPickedQty(i);
              return Boolean(i.outOfStock) || (qty > 0 && qty < i.quantity);
            }).length;
            const canPickItems = order.status === "packing";
            const activePickFilter = pickFilterByOrder[order.id] ?? "all";
            const pickPercent =
              order.items.length > 0
                ? Math.round((checkedCount / order.items.length) * 100)
                : 0;
            const statusMeta = ORDER_STATUS_META[order.status];
            const orderTypeLabel =
              order.orderType === "walk_in"
                ? "Walk-in"
                : order.orderType === "delivery"
                  ? "ส่งของ"
                  : order.channel;
            const sameDeliveryStaff =
              Boolean(order.shippedBy) &&
              Boolean(order.deliveryConfirmedBy) &&
              order.shippedBy?.trim().toLowerCase() ===
                order.deliveryConfirmedBy?.trim().toLowerCase();
            const samePackStaff =
              Boolean(order.packedBy) &&
              Boolean(order.readyBy) &&
              order.packedBy?.trim().toLowerCase() ===
                order.readyBy?.trim().toLowerCase();
            const staffSteps = [
              order.createdBy
                ? { label: "สร้าง", name: order.createdBy }
                : null,
              order.packedBy
                ? { label: "ยืนยัน/แพ็ค", name: order.packedBy }
                : null,
              order.readyBy && !samePackStaff
                ? { label: "แพ็คเสร็จ", name: order.readyBy }
                : null,
              sameDeliveryStaff && order.deliveryConfirmedBy
                ? { label: "จัดส่ง", name: order.deliveryConfirmedBy }
                : null,
              !sameDeliveryStaff && order.shippedBy
                ? { label: "จัดส่ง", name: order.shippedBy }
                : null,
              !sameDeliveryStaff && order.deliveryConfirmedBy
                ? { label: "ส่งมอบ", name: order.deliveryConfirmedBy }
                : null,
            ].filter(Boolean) as { label: string; name: string }[];

            return (
              <div
                key={order.id}
                className="bg-surface-container-lowest rounded-xl p-4 shadow-sm border border-outline-variant/35 flex flex-col gap-3 transition-all"
              >
                <div className="flex items-start justify-between gap-2 flex-wrap sm:flex-nowrap">
                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[15.5px] sm:text-[16px] font-semibold text-on-surface">
                        #{renderHighlightedText(order.id, searchQuery)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      {orderTypeLabel && (
                        <span
                          className={`text-[12px] font-semibold inline-flex items-center gap-1 ${
                            order.orderType === "walk_in"
                              ? "text-secondary"
                              : "text-primary"
                          }`}
                        >
                          <span className="material-symbols-outlined text-[14px]">
                            {order.orderType === "walk_in"
                              ? "storefront"
                              : "local_shipping"}
                          </span>
                          <span>{orderTypeLabel}</span>
                        </span>
                      )}
                      {canPickItems && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[10.5px] font-bold tabular-nums ${
                            unpickedCount === 0
                              ? "bg-secondary-container text-on-secondary-container"
                              : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          {unpickedCount === 0
                            ? shortOrOutCount > 0
                              ? `เช็กครบ ${checkedCount}/${order.items.length}`
                              : `หยิบครบ ${checkedCount}/${order.items.length}`
                            : `รอหยิบ ${unpickedCount}/${order.items.length}`}
                        </span>
                      )}
                      {shortOrOutCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-error-container text-error text-[10.5px] font-semibold tabular-nums">
                          ไม่ครบ/หมด {shortOrOutCount} รายการ
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 text-on-surface-variant flex-wrap">
                      <span className="material-symbols-outlined text-[16px]">
                        person
                      </span>
                      <span className="text-[14px] text-on-surface font-medium">
                        {renderHighlightedText(order.customerName, searchQuery)}
                      </span>
                      <span className="text-[11px] text-on-surface-variant">
                        · {order.createdAt}
                      </span>
                    </div>

                    {staffSteps.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                        {staffSteps.map((step) => (
                          <span
                            key={`${step.label}-${step.name}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-surface-container-low border border-outline-variant/40 text-[10.5px] text-on-surface-variant"
                          >
                            <span className="material-symbols-outlined text-[12px] text-primary">
                              badge
                            </span>
                            <span className="font-semibold text-on-surface">
                              {step.label}:
                            </span>
                            <span>{step.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center sm:items-start gap-2 shrink-0 ml-auto">
                    <div className="text-right">
                      <p className="text-[11px] text-on-surface-variant">
                        ยอดรวม
                      </p>
                      <p className="text-[17px] sm:text-[18px] font-semibold text-primary tabular-nums">
                        ฿{order.totalThb.toLocaleString()}
                      </p>
                    </div>
                    {role === "owner" && (
                      confirmDeleteOrderId === order.id ? (
                        <div className="flex items-center gap-1 pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteOrder(order.id);
                              setConfirmDeleteOrderId(null);
                            }}
                            className="h-9 sm:h-8 px-2.5 rounded-lg bg-error text-on-error text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            ยืนยันลบ
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteOrderId(null)}
                            className="h-9 sm:h-8 px-2 rounded-lg bg-surface-container text-on-surface-variant text-[11px] font-medium cursor-pointer whitespace-nowrap"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 mt-0.5">
                          {onUpdateOrder && (
                            <button
                              type="button"
                              aria-label={`แก้ไขออเดอร์ ${order.id}`}
                              title="แก้ไขออเดอร์นี้"
                              onClick={() => openEditOrder(order)}
                              className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg bg-primary-fixed/65 hover:bg-primary text-primary hover:text-on-primary flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px] sm:text-[17px]">
                                edit
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`ลบออเดอร์ ${order.id}`}
                            title="ลบออเดอร์นี้"
                            onClick={() => setConfirmDeleteOrderId(order.id)}
                            className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg bg-error-container/50 hover:bg-error text-error hover:text-on-error flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px] sm:text-[17px]">
                              delete
                            </span>
                          </button>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Order Items Checklist */}
                <div className="bg-surface-container-low rounded-lg p-2.5 flex flex-col gap-2.5">
                  {canPickItems && (
                    <div className="bg-surface-container-lowest/90 rounded-lg p-2.5 border border-outline-variant/35 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold">
                          <span className="material-symbols-outlined text-[15px] text-secondary">
                            {unpickedCount === 0 ? "task_alt" : "checklist"}
                          </span>
                          <span className="text-on-surface tabular-nums">
                            เช็กแล้ว {checkedCount}/{order.items.length} รายการ
                          </span>
                          {unpickedCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10.5px] font-bold tabular-nums">
                              รอหยิบ {unpickedCount}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-secondary">
                          <span className="material-symbols-outlined text-[13px]">
                            cloud_done
                          </span>
                          <span>
                            {autoSavedPickByOrder[order.id]
                              ? `บันทึกอัตโนมัติ ${autoSavedPickByOrder[order.id]}`
                              : "บันทึกอัตโนมัติทุกครั้งที่กดหยิบ"}
                          </span>
                        </span>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-surface-container overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            unpickedCount === 0 ? "bg-secondary" : "bg-primary"
                          }`}
                          style={{ width: `${pickPercent}%` }}
                        />
                      </div>

                      {order.items.length > 1 && (
                        <div className="flex items-center gap-1 flex-wrap">
                          {(
                            [
                              {
                                id: "all",
                                label: `ทั้งหมด (${order.items.length})`,
                              },
                              {
                                id: "unpicked",
                                label: `รอหยิบ (${unpickedCount})`,
                              },
                              {
                                id: "picked",
                                label: `เช็กแล้ว (${checkedCount})`,
                              },
                            ] as const
                          ).map((tabOpt) => {
                            const isSelected = activePickFilter === tabOpt.id;
                            return (
                              <button
                                key={tabOpt.id}
                                type="button"
                                onClick={() =>
                                  setPickFilterByOrder((prev) => ({
                                    ...prev,
                                    [order.id]: tabOpt.id,
                                  }))
                                }
                                className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer tabular-nums ${
                                  isSelected
                                    ? tabOpt.id === "unpicked" && unpickedCount > 0
                                      ? "bg-amber-600 text-white"
                                      : "bg-primary text-on-primary"
                                    : "bg-surface-container text-on-surface-variant hover:text-on-surface"
                                }`}
                              >
                                {tabOpt.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Attached Customer Chat Reference Photos (for side-by-side verification during packing) */}
                  {order.referencePhotos && order.referencePhotos.length > 0 && (
                    <div className="rounded-xl bg-[#f0f7ff]/75 border border-[#93c5fd]/70 px-3 py-2 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#144a8c] flex items-center gap-1">
                          <span className="material-symbols-outlined text-[15px]">
                            photo_library
                          </span>
                          <span>
                            รูปแชทอ้างอิงจากลูกค้า ({order.referencePhotos.length} รูป)
                          </span>
                        </span>
                        <span className="text-[10.5px] text-[#1d5ba6]">
                          แตะรูปเพื่อขยายเทียบตอนแพ็ค
                        </span>
                      </div>
                      <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                        {order.referencePhotos.map((photoUrl, pIdx) => (
                          <button
                            key={`${order.id}-ref-${pIdx}`}
                            type="button"
                            onClick={() =>
                              setPreviewItemImage({
                                src: photoUrl,
                                title: `รูปแชทลูกค้า #${order.id} (${pIdx + 1}/${order.referencePhotos!.length})`,
                                subtitle: `ลูกค้า: ${order.customerName}`,
                              })
                            }
                            className="relative w-14 h-16 rounded-lg overflow-hidden border border-[#93c5fd] bg-white shrink-0 cursor-zoom-in group"
                            title="แตะเพื่อขยายรูปแชทลูกค้า"
                          >
                            <img
                              src={photoUrl}
                              alt={`รูปแชทลูกค้า ${pIdx + 1}`}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                            />
                            <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/65 text-white text-[9px] font-bold tabular-nums">
                              {pIdx + 1}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {order.items.map((item, itemIdx) => {
                    const resolvedImg = resolveOrderItemImage(item, products);
                    const itemPhotoKey = `${order.id}:${itemIdx}`;
                    const imageSignature = [
                      resolvedImg.src || "",
                      ...resolvedImg.fallbackUrls,
                    ].join("|");
                    const isImageMissing =
                      !resolvedImg.src ||
                      failedImageSignatures[itemPhotoKey] === imageSignature;
                    const isUploadingThisPhoto =
                      uploadingPhotoKey === itemPhotoKey;

                    const itemPickedQty = getItemPickedQty(item);
                    const isOutOfStock = Boolean(item.outOfStock);
                    const isPartialPicked =
                      !isOutOfStock &&
                      itemPickedQty > 0 &&
                      itemPickedQty < item.quantity;
                    const isFullyPicked =
                      !isOutOfStock && itemPickedQty >= item.quantity;
                    const missingQty = Math.max(0, item.quantity - itemPickedQty);
                    const isEditingPick = editingPickKey === itemPhotoKey;

                    const isItemUnpicked = !isOutOfStock && itemPickedQty === 0;

                    if (canPickItems) {
                      if (activePickFilter === "unpicked" && !isItemUnpicked) {
                        return null;
                      }
                      if (activePickFilter === "picked" && isItemUnpicked) {
                        return null;
                      }
                    }

                    const commitPickQuantity = (rawVal: number) => {
                      const clamped = Math.max(
                        0,
                        Math.min(item.quantity, Math.round(rawVal))
                      );
                      if (onUpdateItemPick) {
                        onUpdateItemPick(order.id, itemIdx, {
                          pickedQuantity: clamped,
                          outOfStock: clamped === 0,
                        });
                        markPickAutoSaved(order.id);
                      } else if (clamped >= item.quantity && !item.picked) {
                        onToggleItemPicked(order.id, itemIdx);
                        markPickAutoSaved(order.id);
                      }
                      setEditingPickKey(null);
                    };

                    return (
                      <div
                        key={`${order.id}-${itemIdx}-${item.sku}`}
                        className={`flex flex-col gap-2 bg-surface-container-lowest/95 p-2.5 rounded-xl border transition-colors ${
                          isOutOfStock
                            ? "border-error/55 bg-error-container/15"
                            : isPartialPicked
                              ? "border-amber-400/75 bg-amber-50/40"
                              : canPickItems && isFullyPicked
                                ? "border-secondary/45 bg-secondary-container/10"
                                : canPickItems && !isFullyPicked
                                  ? "border-l-4 border-l-amber-500 border-outline-variant/45"
                                  : "border-outline-variant/35"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                        {isImageMissing && onAttachItemImage ? (
                          <button
                            type="button"
                            disabled={isUploadingThisPhoto}
                            onClick={() =>
                              handleTriggerAttachPhoto(
                                order.id,
                                itemIdx,
                                Boolean(item.colorName)
                              )
                            }
                            title="แตะเพื่อเพิ่มรูปสินค้าให้พนักงานดูตอนหยิบ"
                            className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden shrink-0 bg-tertiary-fixed/40 hover:bg-tertiary-fixed/70 border-2 border-dashed border-tertiary/55 flex flex-col items-center justify-center gap-1 text-tertiary cursor-pointer transition-colors"
                          >
                            <span className="material-symbols-outlined text-[24px]">
                              {isUploadingThisPhoto ? "progress_activity" : "add_a_photo"}
                            </span>
                            <span className="text-[10.5px] font-bold leading-tight text-center px-1">
                              {isUploadingThisPhoto ? "กำลังย่อและอัปโหลดรูป..." : "เพิ่มรูปสินค้า"}
                            </span>
                            {item.colorHex && (
                              <span
                                className="absolute bottom-1.5 right-1.5 w-3.5 h-3.5 rounded-full border-2 border-white shadow-xs"
                                style={{ backgroundColor: item.colorHex }}
                              />
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (!resolvedImg.src) return;
                              setPreviewItemImage({
                                src: resolvedImg.src,
                                fallbackSrc: resolvedImg.fallbackSrc,
                                fallbackUrls: resolvedImg.fallbackUrls,
                                title: item.name,
                                subtitle: [
                                  item.sku,
                                  item.colorName ? `สี${item.colorName}` : "",
                                  `x${item.quantity}`,
                                ]
                                  .filter(Boolean)
                                  .join(" · "),
                              });
                            }}
                            disabled={!resolvedImg.src}
                            title={
                              resolvedImg.src
                                ? "แตะเพื่อดูรูปสินค้าขนาดใหญ่"
                                : item.name
                            }
                            className={`relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden shrink-0 bg-surface-container border border-outline-variant/40 shadow-2xs ${
                              resolvedImg.src
                                ? "cursor-pointer hover:ring-2 hover:ring-primary/50 transition-all"
                                : "cursor-default"
                            }`}
                          >
                            <ResilientImage
                              src={resolvedImg.src}
                              fallbackSrc={resolvedImg.fallbackSrc}
                              fallbackUrls={resolvedImg.fallbackUrls}
                              alt={item.name}
                              emptyLabel="ไม่มีรูป"
                              onUnavailable={(unavailable) => {
                                setFailedImageSignatures((prev) => {
                                  if (unavailable) {
                                    if (prev[itemPhotoKey] === imageSignature) {
                                      return prev;
                                    }
                                    return {
                                      ...prev,
                                      [itemPhotoKey]: imageSignature,
                                    };
                                  }
                                  if (!prev[itemPhotoKey]) return prev;
                                  const next = { ...prev };
                                  delete next[itemPhotoKey];
                                  return next;
                                });
                              }}
                              className="w-full h-full object-cover"
                            />
                            {resolvedImg.src && !isImageMissing && (
                              <span
                                aria-hidden="true"
                                className="absolute top-1 right-1 w-5 h-5 rounded-md bg-black/60 text-white flex items-center justify-center"
                              >
                                <span className="material-symbols-outlined text-[13px]">
                                  zoom_in
                                </span>
                              </span>
                            )}
                            {item.colorHex && (
                              <span
                                className="absolute bottom-1.5 right-1.5 w-3.5 h-3.5 rounded-full border-2 border-white shadow-xs"
                                style={{ backgroundColor: item.colorHex }}
                                title={
                                  item.colorName
                                    ? `สี${item.colorName}`
                                    : undefined
                                }
                              />
                            )}
                          </button>
                        )}
                        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-[14px] font-semibold text-on-surface leading-snug line-clamp-2 min-w-0">
                              {item.name}
                            </p>
                            <span className="px-2 py-0.5 rounded-md bg-primary-fixed/75 text-on-primary-fixed text-[12.5px] font-bold tabular-nums shrink-0">
                              x{item.quantity}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap text-[11.5px] text-on-surface-variant min-w-0">
                              <span className="font-mono">{item.sku}</span>
                              {item.productId?.startsWith("temp_") && (
                                <span className="text-primary font-semibold">
                                  · ชั่วคราว (ยังไม่ลงคลัง)
                                </span>
                              )}
                              {item.colorName && (
                                <span className="inline-flex items-center gap-1 text-on-surface font-semibold bg-surface-container px-1.5 py-0.5 rounded-md">
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                                    style={{
                                      backgroundColor:
                                        item.colorHex || "#94a3b8",
                                    }}
                                  />
                                  <span>สี{item.colorName}</span>
                                </span>
                              )}
                              {typeof item.returnedQuantity === "number" &&
                                item.returnedQuantity > 0 && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-error-container text-error text-[10.5px] font-bold tabular-nums">
                                    คืนแล้ว x{item.returnedQuantity}
                                  </span>
                                )}
                            </div>
                            {canPickItems ? (
                              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPickKey(null);
                                    onToggleItemPicked(order.id, itemIdx);
                                    markPickAutoSaved(order.id);
                                  }}
                                  className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold active:scale-[0.98] transition-transform cursor-pointer shrink-0 tabular-nums ${
                                    isOutOfStock
                                      ? "bg-error-container text-error"
                                      : isPartialPicked
                                        ? "bg-amber-100 text-amber-900"
                                        : isFullyPicked
                                          ? "bg-secondary-container text-on-secondary-container"
                                          : "bg-amber-50 text-amber-900 border border-amber-300/80 hover:bg-amber-100"
                                  }`}
                                >
                                  {(isOutOfStock ||
                                    isPartialPicked ||
                                    isFullyPicked) && (
                                    <span className="material-symbols-outlined text-[15px]">
                                      {isOutOfStock
                                        ? "block"
                                        : isPartialPicked
                                          ? "warning"
                                          : "check_circle"}
                                    </span>
                                  )}
                                  <span>
                                    {isOutOfStock
                                      ? `สินค้าหมด (0/${item.quantity})`
                                      : isPartialPicked
                                        ? `หยิบไม่ครบ (${itemPickedQty}/${item.quantity} · ขาด ${missingQty})`
                                        : isFullyPicked
                                          ? `หยิบแล้ว (${item.quantity}/${item.quantity})`
                                          : `รอหยิบ (0/${item.quantity})`}
                                  </span>
                                </button>
                                {onUpdateItemPick && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEditingPick) {
                                        setEditingPickKey(null);
                                      } else {
                                        setEditingPickKey(itemPhotoKey);
                                        setPickQtyDraft(
                                          String(
                                            isOutOfStock
                                              ? 0
                                              : isPartialPicked
                                                ? itemPickedQty
                                                : Math.max(0, item.quantity - 1)
                                          )
                                        );
                                      }
                                    }}
                                    className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 ${
                                      isEditingPick
                                        ? "bg-primary text-on-primary border-primary"
                                        : "bg-surface-container-lowest text-on-surface-variant hover:text-on-surface border-outline-variant/55"
                                    }`}
                                  >
                                    {isEditingPick
                                      ? "ปิด"
                                      : isOutOfStock || isPartialPicked
                                        ? "แก้จำนวน"
                                        : "ไม่ครบ/หมด"}
                                  </button>
                                )}
                              </div>
                            ) : order.status !== "pending" ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold tabular-nums shrink-0 ${
                                  isOutOfStock
                                    ? "bg-error-container text-error"
                                    : isPartialPicked
                                      ? "bg-amber-100 text-amber-900"
                                      : "bg-secondary-container/75 text-on-secondary-container"
                                }`}
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  {isOutOfStock
                                    ? "block"
                                    : isPartialPicked
                                      ? "warning"
                                      : "check_circle"}
                                </span>
                                <span>
                                  {isOutOfStock
                                    ? `สินค้าหมด (0/${item.quantity})`
                                    : isPartialPicked
                                      ? `ได้ไม่ครบ (${itemPickedQty}/${item.quantity} · ขาด ${missingQty})`
                                      : `หยิบแล้ว (${item.quantity}/${item.quantity})`}
                                </span>
                              </span>
                            ) : null}
                          </div>
                        </div>
                        </div>

                        {canPickItems && isEditingPick && onUpdateItemPick && (
                          <div className="pt-2 border-t border-outline-variant/30 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateItemPick(order.id, itemIdx, {
                                    pickedQuantity: 0,
                                    outOfStock: true,
                                  });
                                  markPickAutoSaved(order.id);
                                  setEditingPickKey(null);
                                }}
                                className={`h-8 px-2.5 rounded-lg text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                                  isOutOfStock
                                    ? "bg-error text-on-error"
                                    : "bg-error-container/75 hover:bg-error text-error hover:text-on-error"
                                }`}
                              >
                                <span className="material-symbols-outlined text-[15px]">
                                  block
                                </span>
                                <span>สินค้าหมด</span>
                              </button>

                              <div className="flex items-center gap-1 bg-surface-container-low rounded-lg px-2 py-1 border border-outline-variant/45">
                                <span className="text-[11px] text-on-surface-variant whitespace-nowrap">
                                  ได้จริง
                                </span>
                                <button
                                  type="button"
                                  aria-label="ลดจำนวนที่ได้"
                                  onClick={() => {
                                    const cur = parseInt(pickQtyDraft, 10);
                                    const next = Math.max(
                                      0,
                                      (Number.isNaN(cur) ? 0 : cur) - 1
                                    );
                                    setPickQtyDraft(String(next));
                                  }}
                                  className="w-6 h-6 rounded-md bg-surface-container hover:bg-surface-container-high text-on-surface font-bold text-[13px] flex items-center justify-center cursor-pointer"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={item.quantity}
                                  aria-label="จำนวนที่หยิบได้จริง"
                                  value={pickQtyDraft}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === "") {
                                      setPickQtyDraft("");
                                      return;
                                    }
                                    const n = parseInt(raw, 10);
                                    if (!Number.isNaN(n)) {
                                      setPickQtyDraft(
                                        String(
                                          Math.max(0, Math.min(item.quantity, n))
                                        )
                                      );
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      const parsed = parseInt(pickQtyDraft, 10);
                                      commitPickQuantity(
                                        Number.isNaN(parsed) ? 0 : parsed
                                      );
                                    }
                                  }}
                                  className="w-12 h-6 text-center rounded-md bg-surface-container-lowest border border-outline-variant/50 text-[12.5px] font-bold text-on-surface tabular-nums focus:outline-none focus:border-primary"
                                />
                                <button
                                  type="button"
                                  aria-label="เพิ่มจำนวนที่ได้"
                                  onClick={() => {
                                    const cur = parseInt(pickQtyDraft, 10);
                                    const next = Math.min(
                                      item.quantity,
                                      (Number.isNaN(cur) ? 0 : cur) + 1
                                    );
                                    setPickQtyDraft(String(next));
                                  }}
                                  className="w-6 h-6 rounded-md bg-surface-container hover:bg-surface-container-high text-on-surface font-bold text-[13px] flex items-center justify-center cursor-pointer"
                                >
                                  +
                                </button>
                                <span className="text-[11px] text-on-surface-variant tabular-nums">
                                  /{item.quantity}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const parsed = parseInt(pickQtyDraft, 10);
                                  commitPickQuantity(
                                    Number.isNaN(parsed) ? 0 : parsed
                                  );
                                }}
                                className="h-8 px-3 rounded-lg bg-primary hover:bg-primary-dim text-on-primary text-[11.5px] font-semibold cursor-pointer"
                              >
                                บันทึก
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateItemPick(order.id, itemIdx, {
                                    pickedQuantity: item.quantity,
                                    outOfStock: false,
                                  });
                                  markPickAutoSaved(order.id);
                                  setEditingPickKey(null);
                                }}
                                className="h-8 px-2.5 rounded-lg bg-secondary-container text-on-secondary-container text-[11.5px] font-semibold cursor-pointer"
                              >
                                หยิบครบ
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {canPickItems &&
                    activePickFilter === "unpicked" &&
                    unpickedCount === 0 && (
                      <div className="py-3 px-2 text-center text-[12px] font-semibold text-secondary flex items-center justify-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px]">
                          check_circle
                        </span>
                        <span>หยิบสินค้าครบทุกรายการในออเดอร์นี้แล้ว</span>
                      </div>
                    )}
                  {canPickItems &&
                    activePickFilter === "picked" &&
                    checkedCount === 0 && (
                      <div className="py-3 px-2 text-center text-[12px] text-on-surface-variant">
                        ยังไม่มีรายการที่ตรวจเช็กแล้ว
                      </div>
                    )}
                </div>

                {/* Customer Shortage / Out-of-Stock 1-Tap Notification Bar */}
                {(() => {
                  const shortage = analyzeOrderShortage(order.items, order.totalThb);
                  if (!shortage.hasShortage) return null;
                  const hasChatLink = Boolean(canSendShortageToChat?.(order));
                  const isSendingAlert = notifyingShortageOrderId === order.id;
                  const notifiedLabel = notifiedShortageOrders[order.id];
                  const canNativeShare =
                    typeof navigator !== "undefined" &&
                    typeof navigator.share === "function";

                  const triggerNotify = async (
                    channel: "chat" | "copy" | "share"
                  ) => {
                    if (!onNotifyCustomerShortage || isSendingAlert) return;
                    setNotifyingShortageOrderId(order.id);
                    try {
                      const ok = await onNotifyCustomerShortage(order, channel);
                      if (ok !== false) {
                        const nowStr = new Date().toLocaleTimeString("th-TH", {
                          hour: "2-digit",
                          minute: "2-digit",
                        });
                        setNotifiedShortageOrders((prev) => ({
                          ...prev,
                          [order.id]:
                            channel === "chat"
                              ? `ส่งแจ้งในแชทแล้ว ${nowStr}`
                              : `คัดลอกแจ้งลูกค้าแล้ว ${nowStr}`,
                        }));
                      }
                    } finally {
                      setNotifyingShortageOrderId(null);
                    }
                  };

                  return (
                    <div className="rounded-xl border border-[#f59e0b]/60 bg-[#fffbeb] p-3 flex flex-col gap-2">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="material-symbols-outlined text-[18px] text-[#b45309] shrink-0 mt-0.5">
                            notification_important
                          </span>
                          <div className="min-w-0">
                            <p className="text-[12.5px] font-bold text-[#92400e] leading-snug">
                              มีรายการสินค้าหมด/หยิบไม่ครบ (
                              {shortage.outOfStockCount > 0
                                ? `หมด ${shortage.outOfStockCount}`
                                : ""}
                              {shortage.outOfStockCount > 0 && shortage.partialCount > 0
                                ? " · "
                                : ""}
                              {shortage.partialCount > 0
                                ? `ไม่ครบ ${shortage.partialCount}`
                                : ""}
                              )
                            </p>
                            <p className="text-[11px] text-[#78350f] leading-snug mt-0.5 tabular-nums">
                              ระบบอัปเดตแจ้งเตือนบนหน้าเช็กออเดอร์ลูกค้าแล้ว
                              {shortage.deductedThb > 0
                                ? ` · ยอดตามของที่ได้จริง ฿${shortage.adjustedTotalThb.toLocaleString()}`
                                : ""}
                            </p>
                          </div>
                        </div>
                        {notifiedLabel && (
                          <span className="px-2 py-0.5 rounded-full bg-[#dcfce7] text-[#15803d] text-[10.5px] font-bold inline-flex items-center gap-1 shrink-0">
                            <span className="material-symbols-outlined text-[13px]">
                              check_circle
                            </span>
                            <span>{notifiedLabel}</span>
                          </span>
                        )}
                      </div>

                      {onNotifyCustomerShortage && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {hasChatLink && (
                            <button
                              type="button"
                              disabled={isSendingAlert}
                              onClick={() => void triggerNotify("chat")}
                              className="h-8 px-3 rounded-lg bg-[#b45309] hover:bg-[#92400e] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                send
                              </span>
                              <span>
                                {isSendingAlert
                                  ? "กำลังส่ง..."
                                  : "ส่งแจ้งเตือนเข้าแชทลูกค้า"}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isSendingAlert}
                            onClick={() => void triggerNotify("copy")}
                            className="h-8 px-3 rounded-lg bg-white hover:bg-[#fef3c7] border border-[#f59e0b]/65 text-[#92400e] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <span className="material-symbols-outlined text-[15px]">
                              content_copy
                            </span>
                            <span>คัดลอกข้อความแจ้งลูกค้า (LINE)</span>
                          </button>
                          {canNativeShare && (
                            <button
                              type="button"
                              disabled={isSendingAlert}
                              onClick={() => void triggerNotify("share")}
                              className="h-8 px-2.5 rounded-lg bg-white hover:bg-[#fef3c7] border border-[#f59e0b]/65 text-[#92400e] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                share
                              </span>
                              <span>แชร์</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Ready-to-Ship Fulfillment Options: ส่งถึงหน้าร้าน / ส่งขนส่ง (พร้อมระบุขนส่ง) / มารับหน้าร้าน */}
                {order.status === "ready_to_ship" &&
                  (() => {
                    const selectedOption = getSelectedShippingOption(order);
                    const selectedCarrierChoice =
                      getSelectedCarrierChoice(order);
                    const isCustomCarrier =
                      selectedCarrierChoice === CUSTOM_CARRIER_VALUE;
                    const customCarrierVal =
                      customCarrierByOrder[order.id] ??
                      (order.carrierName &&
                      !COURIERS.includes(order.carrierName as CourierName)
                        ? order.carrierName
                        : "");
                    const trackingVal =
                      trackingByOrder[order.id] ?? order.trackingCode ?? "";
                    const carrierError = carrierErrorByOrder[order.id];

                    return (
                      <div className="bg-primary-fixed/30 border border-primary/25 rounded-xl p-3 flex flex-col gap-2.5">
                        <span className="text-[12px] font-semibold text-primary flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[16px]">
                            outbox
                          </span>
                          <span>เลือกวิธีจัดส่งสินค้า (สถานะรอจัดส่ง)</span>
                        </span>

                        {/* 3-Option Fulfillment Selector */}
                        <div className="grid grid-cols-3 gap-1.5">
                          {SHIPPING_OPTIONS.map((opt) => {
                            const active = selectedOption === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setShippingOptionByOrder((prev) => ({
                                    ...prev,
                                    [order.id]: opt.id,
                                  }));
                                  setCarrierErrorByOrder((prev) => ({
                                    ...prev,
                                    [order.id]: "",
                                  }));
                                }}
                                className={`py-2 px-1.5 rounded-lg border text-[11px] font-semibold flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                                  active
                                    ? "bg-primary text-on-primary border-primary shadow-sm"
                                    : "bg-surface-container-lowest text-on-surface border-outline-variant/50 hover:bg-surface-container-low"
                                }`}
                              >
                                <span className="material-symbols-outlined text-[18px]">
                                  {opt.icon}
                                </span>
                                <span className="whitespace-nowrap">
                                  {opt.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Conditional Details based on Selected Shipping Option */}
                        {selectedOption === "carrier" ? (
                          <div className="flex flex-col gap-2">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <select
                                aria-label="เลือกบริษัทขนส่ง"
                                value={selectedCarrierChoice}
                                onChange={(e) => {
                                  setCarrierSelectByOrder((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value,
                                  }));
                                  setCarrierErrorByOrder((prev) => ({
                                    ...prev,
                                    [order.id]: "",
                                  }));
                                }}
                                className="h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-[12px] font-medium text-on-surface focus:outline-none focus:border-primary"
                              >
                                {COURIERS.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                                <option value={CUSTOM_CARRIER_VALUE}>
                                  ขนส่งอื่นๆ (ระบุชื่อขนส่งเอง)
                                </option>
                              </select>

                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={trackingVal}
                                  onChange={(e) =>
                                    setTrackingByOrder((prev) => ({
                                      ...prev,
                                      [order.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="เลขพัสดุ (ว่างไว้สุ่มอัตโนมัติ)"
                                  className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-[12px] font-mono text-on-surface placeholder:font-sans placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary"
                                />
                                <button
                                  type="button"
                                  title="สร้างเลขพัสดุอัตโนมัติ"
                                  onClick={() =>
                                    setTrackingByOrder((prev) => ({
                                      ...prev,
                                      [order.id]: generateTrackingCode(
                                        getResolvedCarrierName(order) ||
                                          "Flash Express"
                                      ),
                                    }))
                                  }
                                  className="h-9 w-9 shrink-0 rounded-lg bg-surface-container-lowest border border-outline-variant/60 text-primary hover:bg-primary-fixed/40 flex items-center justify-center cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[18px]">
                                    qr_code_2
                                  </span>
                                </button>
                              </div>
                            </div>

                            {isCustomCarrier && (
                              <div>
                                <input
                                  type="text"
                                  maxLength={80}
                                  value={customCarrierVal}
                                  onChange={(e) => {
                                    setCustomCarrierByOrder((prev) => ({
                                      ...prev,
                                      [order.id]: e.target.value,
                                    }));
                                    setCarrierErrorByOrder((prev) => ({
                                      ...prev,
                                      [order.id]: "",
                                    }));
                                  }}
                                  placeholder="ระบุชื่อบริษัทขนส่ง เช่น นิ่มเอ็กซ์เพรส, Lalamove, ขนส่งเอกชน..."
                                  className="w-full h-9 px-2.5 rounded-lg bg-surface-container-lowest border border-primary/50 text-[12px] text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary"
                                />
                              </div>
                            )}

                            {carrierError && (
                              <p className="text-[11px] font-medium text-error">
                                {carrierError}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="px-2.5 py-2 rounded-lg bg-surface-container-lowest/90 border border-outline-variant/40 text-[12px] text-on-surface-variant flex items-center gap-2">
                            <span className="material-symbols-outlined text-[16px] text-secondary shrink-0">
                              {selectedOption === "store_delivery"
                                ? "store"
                                : "storefront"}
                            </span>
                            <span>
                              {selectedOption === "store_delivery"
                                ? "จัดส่งสินค้าถึงหน้าร้านลูกค้าโดยตรง"
                                : "ลูกค้าเข้ามารับสินค้าเองที่หน้าร้าน"}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                {/* Active Shipping Status Info Banner */}
                {order.status === "shipping" && (
                  <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-sky-100 text-sky-800 flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-[20px]">
                          local_shipping
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-bold text-sky-950 truncate">
                          กำลังจัดส่งสินค้า ·{" "}
                          {getShippingOptionLabel(
                            order.shippingOption,
                            order.carrierName,
                            order.courier
                          )}
                        </p>
                        <p className="text-[11px] text-sky-800/85 truncate">
                          {order.trackingCode ? (
                            <>
                              เลขพัสดุ:{" "}
                              <span className="font-mono font-semibold">
                                {renderHighlightedText(
                                  order.trackingCode,
                                  searchQuery
                                )}
                              </span>
                              {" · "}
                            </>
                          ) : null}
                          เมื่อส่งเสร็จแล้ว กรอกชื่อพนักงานและถ่ายรูปยืนยัน 1 ครั้ง
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Delivery Confirmation Proof / Cash Summary for Shipped Orders */}
                {order.status === "shipped" && (
                  <div className="bg-secondary-container/35 border border-secondary/25 rounded-lg p-2.5 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {order.deliveryProofImage ? (
                        <button
                          type="button"
                          onClick={() => onOpenDeliveryConfirm(order)}
                          className="w-11 h-11 rounded-lg overflow-hidden shrink-0 border border-secondary/30 cursor-pointer"
                        >
                          <img
                            src={order.deliveryProofImage}
                            alt="หลักฐานจัดส่ง"
                            width={44}
                            height={44}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                          <span className="material-symbols-outlined text-[19px]">
                            {order.deliveryMethod === "cash"
                              ? "payments"
                              : "photo_camera"}
                          </span>
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-[12px] font-semibold text-on-surface truncate">
                          {order.deliveryMethod === "cash"
                            ? `ชำระเงินสดแล้ว (รับ ฿${(order.cashReceivedThb ?? order.totalThb).toLocaleString()})`
                            : order.deliveryMethod === "photo_proof"
                              ? "ถ่ายรูปยืนยันการจัดส่งแล้ว"
                              : "จัดส่งสินค้าแล้ว (รอแนบหลักฐาน)"}
                        </p>
                        <p className="text-[11px] text-on-surface-variant truncate">
                          {getShippingOptionLabel(
                            order.shippingOption,
                            order.carrierName,
                            order.courier
                          )}
                          {order.trackingCode ? (
                            <>
                              {" · "}
                              <span className="font-mono">
                                {renderHighlightedText(
                                  order.trackingCode,
                                  searchQuery
                                )}
                              </span>
                            </>
                          ) : null}
                          {order.deliveryConfirmedAt
                            ? ` · ${order.deliveryConfirmedAt}`
                            : ""}
                        </p>
                        {order.deliveryNote && (
                          <p className="text-[11px] text-on-surface-variant truncate">
                            หมายเหตุ: {order.deliveryNote}
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenDeliveryConfirm(order)}
                      className={`shrink-0 h-9 px-3 rounded-lg text-[11.5px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                        order.deliveryMethod
                          ? "bg-surface-container-lowest text-primary border border-outline-variant/50 hover:bg-primary-fixed/30"
                          : "bg-secondary text-on-secondary shadow-sm"
                      }`}
                    >
                      <span>
                        {order.deliveryMethod
                          ? "ดูหลักฐาน"
                          : "ถ่ายรูปยืนยัน"}
                      </span>
                    </button>
                  </div>
                )}

                {/* Exchange / Return Requests Status Trail for This Order */}
                {(() => {
                  const orderReqs = changeRequestsByOrderId.get(order.id);
                  if (!orderReqs || orderReqs.length === 0) return null;
                  return (
                    <div className="space-y-2">
                      {orderReqs.map((req) => {
                        const isReturn = req.type === "return";
                        const isDiffSku = req.type === "exchange_different";
                        const isPending = req.status === "pending";
                        const isApprovedWaitingExchange =
                          req.status === "approved" && !isReturn;
                        const isCompleted =
                          req.status === "completed" ||
                          (req.status === "approved" && isReturn);
                        const isRejected = req.status === "rejected";

                        const statusTitle = isPending
                          ? isReturn
                            ? "รออนุมัติคืนสินค้า"
                            : isDiffSku
                              ? "รออนุมัติเปลี่ยนรหัสสินค้าในบิล"
                              : "รออนุมัติเปลี่ยนสินค้า (รหัสเดิม)"
                          : isApprovedWaitingExchange
                            ? isDiffSku
                              ? "เปลี่ยนรหัสสินค้าในบิลแล้ว (รอส่งเปลี่ยน)"
                              : "เปลี่ยนสินค้า (รอส่งเปลี่ยน)"
                            : isCompleted
                              ? isReturn
                                ? "คืนสินค้าแล้ว (เพิ่มเข้าคลังแล้ว)"
                                : "เปลี่ยนสินค้าเสร็จแล้ว"
                              : "ปฏิเสธคำขอเปลี่ยน/คืนสินค้า";

                        const boxClass = isPending
                          ? "bg-amber-50/90 border-amber-300/80"
                          : isApprovedWaitingExchange
                            ? "bg-sky-50/90 border-sky-300/80"
                            : isCompleted
                              ? "bg-secondary-container/35 border-secondary/30"
                              : "bg-error-container/30 border-error/30";

                        const badgeClass = isPending
                          ? "bg-amber-200/80 text-amber-950"
                          : isApprovedWaitingExchange
                            ? "bg-sky-200/80 text-sky-950"
                            : isCompleted
                              ? "bg-secondary-container text-on-secondary-container"
                              : "bg-error-container text-error";

                        return (
                          <div
                            key={req.id}
                            className={`rounded-lg p-2.5 border space-y-1.5 ${boxClass}`}
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold ${badgeClass}`}
                              >
                                <span className="material-symbols-outlined text-[14px]">
                                  {isReturn ? "restore" : "autorenew"}
                                </span>
                                <span>
                                  {statusTitle}
                                  {req.items.length > 1
                                    ? ` (${req.items.length} รายการ)`
                                    : ""}
                                </span>
                              </span>
                              <span className="text-[10.5px] text-on-surface-variant">
                                {req.createdAt}
                              </span>
                            </div>

                            <div className="text-[11.5px] text-on-surface leading-snug space-y-0.5">
                              {req.items.map((it, itemIdx) => {
                                const repSku =
                                  it.replacementSku ||
                                  (req.items.length === 1
                                    ? req.replacementSku
                                    : undefined);
                                const repName =
                                  it.replacementProductName ||
                                  (req.items.length === 1
                                    ? req.replacementProductName
                                    : undefined);
                                const repColor = it.replacementSku
                                  ? it.replacementColorName
                                  : req.items.length === 1
                                    ? req.replacementColorName
                                    : undefined;
                                return (
                                  <p
                                    key={`${it.productId}-${it.itemIndex}-${itemIdx}`}
                                  >
                                    <span className="font-semibold">
                                      {req.items.length > 1
                                        ? `${itemIdx + 1}. `
                                        : ""}
                                      {it.name} ({it.sku}
                                      {it.colorName ? ` · ${it.colorName}` : ""}
                                      ) ×{it.quantity}
                                    </span>
                                    {isDiffSku && repSku && (
                                      <>
                                        {" → "}
                                        <strong className="text-primary">
                                          {repName} ({repSku}
                                          {repColor ? ` · ${repColor}` : ""})
                                        </strong>
                                      </>
                                    )}
                                  </p>
                                );
                              })}
                            </div>

                            <p className="text-[11px] text-on-surface-variant leading-snug">
                              เหตุผล:{" "}
                              <span className="text-on-surface font-medium">
                                {req.reason}
                              </span>
                            </p>

                            <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] text-on-surface-variant">
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-surface-container-lowest/80 border border-outline-variant/35">
                                แจ้งโดย: <strong className="text-on-surface">{req.requestedBy}</strong>
                              </span>
                              {req.resolvedBy && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-surface-container-lowest/80 border border-outline-variant/35">
                                  {isRejected ? "ปฏิเสธโดย:" : "อนุมัติโดย:"}{" "}
                                  <strong className="text-on-surface">{req.resolvedBy}</strong>
                                </span>
                              )}
                              {req.exchangeDeliveredBy && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-secondary-container/70 text-on-secondary-container font-semibold">
                                  ส่งเปลี่ยนโดย: {req.exchangeDeliveredBy}
                                  {req.exchangeDeliveredAtLabel
                                    ? ` (${req.exchangeDeliveredAtLabel})`
                                    : ""}
                                </span>
                              )}
                            </div>

                            {isPending &&
                              role === "owner" &&
                              onApproveOrderChangeRequest && (
                                <div className="flex items-center gap-1.5 pt-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onApproveOrderChangeRequest(req.id, true)
                                    }
                                    className="flex-1 h-9 rounded-lg bg-secondary text-on-secondary text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">
                                      check_circle
                                    </span>
                                    <span>อนุมัติคำขอ</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onApproveOrderChangeRequest(req.id, false)
                                    }
                                    className="flex-1 h-9 rounded-lg bg-error-container text-error text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <span className="material-symbols-outlined text-[15px]">
                                      cancel
                                    </span>
                                    <span>ปฏิเสธ</span>
                                  </button>
                                </div>
                              )}

                            {isApprovedWaitingExchange &&
                              onCompleteExchangeDelivery && (
                                <button
                                  type="button"
                                  onClick={() => onCompleteExchangeDelivery(req)}
                                  className="w-full h-9 mt-1 rounded-lg bg-primary text-on-primary hover:bg-primary-dim text-[12px] font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[16px]">
                                    local_shipping
                                  </span>
                                  <span>ส่งเปลี่ยนสินค้าเสร็จแล้ว (กรอกชื่อพนักงาน)</span>
                                </button>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* Actions Footer */}
                <div className="flex flex-col gap-2 pt-1">
                  {order.status !== "pending" && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenShareOrder(order)}
                        title={`แชร์ออเดอร์ของ${formatOrderOwnerLabel(order.customerName)} (#${order.id})`}
                        className="col-span-2 sm:col-span-1 min-h-[42px] px-3 rounded-lg bg-primary-fixed/80 hover:bg-primary-fixed text-on-primary-fixed border border-primary/25 font-semibold text-[12.5px] flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer min-w-0"
                      >
                        <span className="material-symbols-outlined text-[18px] shrink-0">
                          share
                        </span>
                        <span className="truncate">
                          ส่งสถานะให้ลูกค้า · {formatOrderOwnerLabel(order.customerName)}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenPaymentQr(order)}
                        className="min-h-[42px] px-3 rounded-lg bg-[#113566] hover:bg-[#0d2a52] text-white font-semibold text-[12.5px] flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          qr_code_2
                        </span>
                        <span className="whitespace-nowrap">QR ชำระเงิน</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (order.status === "ready_to_ship") {
                            const selectedOption =
                              getSelectedShippingOption(order);
                            const carrierName =
                              selectedOption === "carrier"
                                ? getResolvedCarrierName(order) || "Flash Express"
                                : undefined;
                            const trackingVal =
                              trackingByOrder[order.id] ?? order.trackingCode;
                            onOpenPrintLabel({
                              ...order,
                              shippingOption: selectedOption,
                              carrierName,
                              courier:
                                carrierName &&
                                COURIERS.includes(carrierName as CourierName)
                                  ? (carrierName as CourierName)
                                  : order.courier,
                              trackingCode: trackingVal || undefined,
                            });
                          } else {
                            onOpenPrintLabel(order);
                          }
                        }}
                        className="min-h-[42px] px-3 rounded-lg bg-surface-container text-on-surface font-semibold text-[12.5px] flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer hover:bg-surface-container-high"
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          print
                        </span>
                        <span className="truncate">พิมพ์ใบปะหน้า</span>
                      </button>
                    </div>
                  )}

                  {order.status === "pending" && (
                    <button
                      type="button"
                      onClick={() => onConfirmPack(order.id)}
                      className="w-full min-h-[46px] px-3 rounded-lg bg-primary text-on-primary font-semibold text-[13.5px] flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-transform cursor-pointer hover:bg-primary-dim"
                    >
                      <span className="material-symbols-outlined text-[19px]">
                        check_circle
                      </span>
                      <span className="truncate">คอนเฟิร์มออเดอร์</span>
                    </button>
                  )}

                  {order.status === "packing" && (
                    <button
                      type="button"
                      onClick={() => onMarkReadyToShip(order.id)}
                      className="w-full min-h-[46px] px-3 rounded-lg bg-primary text-on-primary font-semibold text-[13px] flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-transform cursor-pointer hover:bg-primary-dim"
                    >
                      <span className="material-symbols-outlined text-[19px]">
                        outbox
                      </span>
                      <span className="truncate">แพ็คเสร็จ · รอจัดส่ง</span>
                    </button>
                  )}

                  {order.status === "ready_to_ship" &&
                    (() => {
                      const selectedOption = getSelectedShippingOption(order);
                      const startLabel =
                        selectedOption === "store_delivery"
                          ? "เริ่มจัดส่งถึงหน้าร้าน"
                          : selectedOption === "store_pickup"
                            ? "เริ่มส่งมอบหน้าร้าน"
                            : "เริ่มจัดส่งผ่านขนส่ง";
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedOption === "carrier") {
                              const resolvedCarrier =
                                getResolvedCarrierName(order);
                              if (!resolvedCarrier) {
                                setCarrierErrorByOrder((prev) => ({
                                  ...prev,
                                  [order.id]: "กรุณาระบุชื่อบริษัทขนส่งก่อนเริ่มจัดส่ง",
                                }));
                                return;
                              }
                              const trackingVal = (
                                trackingByOrder[order.id] ??
                                order.trackingCode ??
                                ""
                              ).trim();
                              onConfirmShip(order.id, {
                                shippingOption: "carrier",
                                carrierName: resolvedCarrier,
                                courier: COURIERS.includes(
                                  resolvedCarrier as CourierName
                                )
                                  ? (resolvedCarrier as CourierName)
                                  : undefined,
                                trackingCode: trackingVal || undefined,
                              });
                            } else {
                              onConfirmShip(order.id, {
                                shippingOption: selectedOption,
                              });
                            }
                          }}
                          className="w-full min-h-[46px] px-3 rounded-lg bg-secondary text-on-secondary hover:bg-secondary-dim font-semibold text-[13px] flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-transform cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[19px]">
                            {selectedOption === "store_delivery"
                              ? "store"
                              : selectedOption === "store_pickup"
                                ? "storefront"
                                : "local_shipping"}
                          </span>
                          <span className="truncate">{startLabel}</span>
                        </button>
                      );
                    })()}

                  {order.status === "shipping" && (
                    <button
                      type="button"
                      onClick={() => onOpenDeliveryConfirm(order)}
                      className="w-full min-h-[46px] px-3 rounded-lg bg-secondary text-on-secondary hover:bg-secondary-dim font-semibold text-[13.5px] flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[19px] shrink-0">
                        photo_camera
                      </span>
                      <span className="truncate">
                        จัดส่งเสร็จแล้ว · ถ่ายรูปยืนยัน
                      </span>
                    </button>
                  )}

                  {order.status === "shipped" && (
                    <button
                      type="button"
                      onClick={() => onOpenDeliveryConfirm(order)}
                      className="w-full min-h-[46px] px-3 rounded-lg bg-secondary-container/70 hover:bg-secondary-container text-on-secondary-container text-[12.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <span className="material-symbols-outlined text-[18px] shrink-0">
                        {order.deliveryMethod === "cash"
                          ? "payments"
                          : "photo_camera"}
                      </span>
                      <span className="truncate">
                        {order.deliveryMethod
                          ? "ดู/แก้ไขหลักฐานจัดส่ง"
                          : "ถ่ายรูปยืนยันการจัดส่ง"}
                      </span>
                    </button>
                  )}

                  {(order.status === "shipping" || order.status === "shipped") &&
                    (onOpenExchangeOrder || onOpenReturnOrder) && (
                      <div className="grid grid-cols-2 gap-2">
                        {onOpenExchangeOrder && (
                          <button
                            type="button"
                            onClick={() => onOpenExchangeOrder(order)}
                            className="min-h-[42px] px-3 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300/80 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px] text-amber-700 shrink-0">
                              autorenew
                            </span>
                            <span className="truncate">เปลี่ยนสินค้า</span>
                          </button>
                        )}
                        {onOpenReturnOrder && (
                          <button
                            type="button"
                            onClick={() => onOpenReturnOrder(order)}
                            className="min-h-[42px] px-3 rounded-lg bg-error-container/50 hover:bg-error-container text-error border border-error/25 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px] shrink-0">
                              restore
                            </span>
                            <span className="truncate">คืนสินค้า</span>
                          </button>
                        )}
                      </div>
                    )}
                </div>
              </div>
            );
          })}
          </div>
          <PaginationBar
            currentPage={safeOrderPage}
            totalItems={visibleOrders.length}
            pageSize={ORDERS_PER_PAGE}
            itemLabel="ออเดอร์"
            onPageChange={handleOrderPageChange}
          />
          {hasMoreCloudOrders && onLoadMoreOrders && (
            <div className="flex justify-center pt-1 pb-2">
              <button
                type="button"
                disabled={isLoadingMoreOrders}
                onClick={onLoadMoreOrders}
                className="h-10 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-[13px] font-semibold text-on-surface flex items-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <span
                  className={`material-symbols-outlined text-[18px] text-primary ${
                    isLoadingMoreOrders ? "animate-spin" : ""
                  }`}
                >
                  {isLoadingMoreOrders ? "progress_activity" : "history"}
                </span>
                <span>
                  {isLoadingMoreOrders
                    ? "กำลังโหลดออเดอร์เก่าเพิ่ม..."
                    : "โหลดออเดอร์เก่าเพิ่ม (+100 รายการ)"}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Owner Edit Order Modal */}
      {editingOrder && (
        <div
          className="fixed inset-0 z-50 bg-inverse-surface/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditingOrder(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-md max-h-[92dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 pt-4 pb-3 border-b border-surface-container flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-[16px] font-bold text-on-surface truncate">
                  แก้ไขออเดอร์ #{editingOrder.id}
                </h3>
                <p className="text-[11.5px] text-on-surface-variant">
                  โหมดเจ้าของร้าน · แก้ไขรายละเอียดและยอดสินค้า
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingOrder(null)}
                className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant text-[12px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
                <span>ปิด</span>
              </button>
            </div>

            <form
              onSubmit={handleSaveEditOrder}
              className="flex-1 overflow-y-auto px-5 py-4 pb-safe-4 flex flex-col gap-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ชื่อลูกค้า *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={editCustomerName}
                    onChange={(e) => setEditCustomerName(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ช่องทางสั่งซื้อ
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={editChannel}
                    onChange={(e) => setEditChannel(e.target.value)}
                    placeholder="เช่น หน้าร้าน, LINE, Shopee"
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    สถานะออเดอร์
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as OrderStatus)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  >
                    <option value="pending">รอยืนยันออเดอร์</option>
                    <option value="packing">กำลังแพ็ค</option>
                    <option value="ready_to_ship">รอจัดส่ง</option>
                    <option value="shipping">กำลังจัดส่ง</option>
                    <option value="shipped">จัดส่งแล้ว</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ประเภทออเดอร์
                  </label>
                  <select
                    value={editOrderType}
                    onChange={(e) =>
                      setEditOrderType(e.target.value as OrderFulfillmentType)
                    }
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  >
                    <option value="delivery">จัดส่งให้ลูกค้า</option>
                    <option value="walk_in">หน้าร้าน (Walk-in)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    วิธีจัดส่ง
                  </label>
                  <select
                    value={editShippingOption}
                    onChange={(e) =>
                      setEditShippingOption(e.target.value as ShippingOption)
                    }
                    className="w-full h-10 px-2.5 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  >
                    <option value="carrier">ขนส่งเอกชน</option>
                    <option value="store_delivery">ร้านจัดส่งเอง</option>
                    <option value="store_pickup">รับหน้าร้าน</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    ขนส่ง
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={editCarrierName}
                    onChange={(e) => setEditCarrierName(e.target.value)}
                    placeholder="Flash / J&T / Kerry"
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                    เลขพัสดุ
                  </label>
                  <input
                    type="text"
                    maxLength={64}
                    value={editTrackingCode}
                    onChange={(e) => setEditTrackingCode(e.target.value)}
                    placeholder="เลข Tracking"
                    className="w-full h-10 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                  หมายเหตุ / ที่อยู่จัดส่ง
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={editDeliveryNote}
                  onChange={(e) => setEditDeliveryNote(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[13px] text-on-surface focus:outline-none focus:border-primary"
                />
              </div>

              <div className="rounded-xl bg-surface-container-low/80 border border-outline-variant/40 p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-on-surface">
                    รายการสินค้า ({editItems.length} รายการ)
                  </span>
                  <span className="text-[13px] font-bold text-primary tabular-nums">
                    รวม ฿
                    {editItems
                      .reduce(
                        (sum, it) =>
                          sum +
                          Math.max(1, Number(it.quantity) || 1) *
                            Math.max(0, Number(it.unitPriceThb) || 0),
                        0
                      )
                      .toLocaleString()}
                  </span>
                </div>
                {editItems.map((item, idx) => (
                  <div
                    key={`${item.sku}-${item.colorName || ""}-${idx}`}
                    className="rounded-lg bg-surface-container-lowest border border-outline-variant/35 p-2 flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold text-on-surface truncate">
                        {item.name}
                        {item.colorName ? ` (สี${item.colorName})` : ""}
                      </span>
                      {editItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditItems((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          aria-label="ลบรายการนี้"
                          className="w-7 h-7 rounded-lg text-error hover:bg-error-container/50 flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <span className="material-symbols-outlined text-[16px]">
                            delete
                          </span>
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-on-surface-variant mb-0.5">
                          จำนวน
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={item.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                            setEditItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, quantity: val } : row
                              )
                            );
                          }}
                          className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[13px] tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-on-surface-variant mb-0.5">
                          ราคาต่อชิ้น (฿)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={item.unitPriceThb}
                          onChange={(e) => {
                            const val = Math.max(0, parseFloat(e.target.value) || 0);
                            setEditItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, unitPriceThb: val } : row
                              )
                            );
                          }}
                          className="w-full h-9 px-2.5 rounded-lg bg-surface-container-low border border-outline-variant/45 text-[13px] tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-surface-container">
                <button
                  type="button"
                  onClick={() => setEditingOrder(null)}
                  className="h-10 px-4 rounded-xl bg-surface-container text-on-surface-variant text-[13px] font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-primary text-on-primary text-[13px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">save</span>
                  <span>บันทึกการแก้ไข</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-Screen Pinch-to-Zoom Product Image Lightbox */}
      {previewItemImage && (
        <ImageLightboxModal
          images={[
            {
              url: previewItemImage.src,
              fallbackUrls: [
                ...(previewItemImage.fallbackSrc ? [previewItemImage.fallbackSrc] : []),
                ...(previewItemImage.fallbackUrls ?? []),
              ],
              label: previewItemImage.title,
              subtitle: previewItemImage.subtitle,
            },
          ]}
          initialIndex={0}
          onClose={() => setPreviewItemImage(null)}
        />
      )}
    </div>
  );
});
