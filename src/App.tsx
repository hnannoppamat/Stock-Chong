import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import { AppUpdateBanner } from "./components/AppUpdateBanner";
import { BottomNav } from "./components/BottomNav";
import { Header } from "./components/Header";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { PWAInstallBanner } from "./components/PWAInstallPrompt";
import type { StockInBatchPayload } from "./components/StockInModal";
import { lazyWithRetry } from "./utils/lazyWithRetry";

const DashboardView = lazyWithRetry(() =>
  import("./components/DashboardView").then((m) => ({ default: m.DashboardView }))
);
const InventoryView = lazyWithRetry(() =>
  import("./components/InventoryView").then((m) => ({ default: m.InventoryView }))
);
const OrdersView = lazyWithRetry(() =>
  import("./components/OrdersView").then((m) => ({ default: m.OrdersView }))
);
const CustomersView = lazyWithRetry(() =>
  import("./components/CustomersView").then((m) => ({ default: m.CustomersView }))
);
const StockInHistoryView = lazyWithRetry(() =>
  import("./components/StockInHistoryView").then((m) => ({
    default: m.StockInHistoryView,
  }))
);
const SettingsView = lazyWithRetry(() =>
  import("./components/SettingsView").then((m) => ({ default: m.SettingsView }))
);
const AttendanceView = lazyWithRetry(() =>
  import("./components/AttendanceView").then((m) => ({
    default: m.AttendanceView,
  }))
);
const CustomerChatView = lazyWithRetry(() =>
  import("./components/CustomerChatView").then((m) => ({
    default: m.CustomerChatView,
  }))
);
const LoginScreen = lazyWithRetry(() =>
  import("./components/LoginScreen").then((m) => ({ default: m.LoginScreen }))
);
const AddProductModal = lazyWithRetry(() =>
  import("./components/modals/AddProductModal").then((m) => ({
    default: m.AddProductModal,
  }))
);
// [TEMPORARY] Multi-photo AI product importer — remove when done importing
const TempBatchPhotoImportModal = lazyWithRetry(() =>
  import("./components/modals/TempBatchPhotoImportModal").then((m) => ({
    default: m.TempBatchPhotoImportModal,
  }))
);
const CreateOrderModal = lazyWithRetry(() =>
  import("./components/modals/CreateOrderModal").then((m) => ({
    default: m.CreateOrderModal,
  }))
);
const DeliveryConfirmModal = lazyWithRetry(() =>
  import("./components/modals/DeliveryConfirmModal").then((m) => ({
    default: m.DeliveryConfirmModal,
  }))
);
const EditProductModal = lazyWithRetry(() =>
  import("./components/modals/EditProductModal").then((m) => ({
    default: m.EditProductModal,
  }))
);
const PrintLabelModal = lazyWithRetry(() =>
  import("./components/modals/PrintLabelModal").then((m) => ({
    default: m.PrintLabelModal,
  }))
);
const StaffActionConfirmModal = lazyWithRetry(() =>
  import("./components/modals/StaffActionConfirmModal").then((m) => ({
    default: m.StaffActionConfirmModal,
  }))
);
const OrderChangeRequestModal = lazyWithRetry(() =>
  import("./components/modals/OrderChangeRequestModal").then((m) => ({
    default: m.OrderChangeRequestModal,
  }))
);
const DailyWorkReportModal = lazyWithRetry(() =>
  import("./components/modals/DailyWorkReportModal").then((m) => ({
    default: m.DailyWorkReportModal,
  }))
);
const StockInModal = lazyWithRetry(() =>
  import("./components/StockInModal").then((m) => ({ default: m.StockInModal }))
);
const OrderPaymentQrModal = lazyWithRetry(() =>
  import("./components/OrderPaymentQrModal").then((m) => ({
    default: m.OrderPaymentQrModal,
  }))
);
const ShareOrderModal = lazyWithRetry(() =>
  import("./components/ShareOrderModal").then((m) => ({
    default: m.ShareOrderModal,
  }))
);
const ShareShopLinkModal = lazyWithRetry(() =>
  import("./components/ShareShopLinkModal").then((m) => ({
    default: m.ShareShopLinkModal,
  }))
);
const OwnerPinModal = lazyWithRetry(() =>
  import("./components/OwnerPinModal").then((m) => ({ default: m.OwnerPinModal }))
);
const PWAInstallGuideModal = lazyWithRetry(() =>
  import("./components/PWAInstallPrompt").then((m) => ({
    default: m.PWAInstallGuideModal,
  }))
);

function ViewChunkFallback() {
  return (
    <div className="w-full py-12 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
      <span className="w-6 h-6 rounded-full border-2 border-primary/30 border-t-primary animate-spin" />
      <span className="text-[12.5px] font-medium">กำลังโหลดหน้าจอ...</span>
    </div>
  );
}
import { useAppUpdate } from "./hooks/useAppUpdate";
import { usePWAInstall } from "./hooks/usePWAInstall";
import {
  AlertSoundType,
  loadSoundPreferences,
  playAlertSound,
  saveSoundPreferences,
  SoundAlertPreferences,
  unlockAudioContext,
} from "./utils/soundAlerts";
import {
  fetchPushStatus,
  getWebPushCapabilities,
  sendTestWebPush,
  subscribeCurrentDeviceToWebPush,
  unsubscribeCurrentDeviceFromWebPush,
  WebPushCapabilities,
} from "./utils/webPush";
import {
  analyzeOrderShortage,
  buildCustomerShortageMessage,
  findMatchingChatThreadForOrder,
} from "./utils/shortageAlert";
import {
  exportStoreBackupJson,
  formatBackupSize,
  loadLastJsonBackupLabel,
  parseStoreBackupJson,
} from "./utils/jsonBackupExport";
import {
  INITIAL_CATEGORIES,
  LEGACY_DEFAULT_CATEGORIES,
} from "./data/initialData";
import {
  auth,
  changeAccountPassword,
  formatAccountIdentifier,
  formatPasswordAuthError,
  isFirestoreOfflineError,
  isPasswordAuthUser,
  registerWithUsernamePassword,
  signInWithUsernamePassword,
  signOutUser,
} from "./firebase";
import {
  checkOutAttendanceRecordDoc,
  completeOrderExchangeDeliveryDoc,
  confirmOrderDeliveryDoc,
  createApprovalDoc,
  createAttendanceRecordDoc,
  createCustomerDoc,
  createNotificationDoc,
  createOrderChangeRequestDoc,
  createOrderDoc,
  createProductDoc,
  createStockInRecordDoc,
  deleteApprovalDoc,
  deleteAttendanceRecordDoc,
  deleteCustomerDoc,
  deleteDocsBatch,
  deleteNotificationDoc,
  deleteOrderChangeRequestDoc,
  deleteOrderDoc,
  deleteProductDoc,
  deletePublicOrderShareDoc,
  deleteStockInRecordDoc,
  ensureUserWorkspace,
  fetchApprovalsOnce,
  fetchAttendanceConfigOnce,
  fetchAttendanceRecordsOnce,
  fetchCustomersOnce,
  fetchIncomingShopOrdersOnce,
  fetchNotificationsOnce,
  fetchOrderChangeRequestsOnce,
  fetchStockInRecordsOnce,
  fetchWorkspaceOnce,
  markIncomingShopOrderStatus,
  markNotificationReadDoc,
  markOrderReadyToShipDoc,
  packOrderDoc,
  resolveApprovalDoc,
  resolveOrderChangeRequestDoc,
  saveAttendanceConfigDoc,
  saveOrderShareTokenDoc,
  sendStaffChatReply,
  startOrderShippingDoc,
  subscribeOrders,
  subscribeProducts,
  subscribeShopChatThreads,
  syncFullWorkspaceToCloud,
  updateAttendanceRecordDoc,
  updateCustomerDoc,
  updateOrderDetailsDoc,
  updateOrderItemsDoc,
  updateProductDoc,
  updateStockInRecordDoc,
  updateWorkspaceSettings,
  upsertPublicOrderShareDoc,
  upsertPublicShopDoc,
  WorkspaceDoc,
} from "./services/firestoreService";
import type { OrderChangeRequestSubmission } from "./components/modals/OrderChangeRequestModal";
import {
  AccountingEntry,
  AccountingPaymentMethod,
  AppNotification,
  AttendanceConfig,
  AttendanceRecord,
  CourierName,
  Customer,
  DailyWorkReport,
  DeliveryConfirmationMethod,
  IncomingShopOrder,
  Order,
  OrderChangeRequest,
  OrderFulfillmentType,
  OrderItem,
  OrdersTab,
  ProductColorVariant,
  ProductItem,
  PublicShopCatalog,
  RoleMode,
  ShippingOption,
  ShopChatThread,
  StockApprovalColorChange,
  StockApprovalRequest,
  StockInRecord,
  StockInRecordItem,
  TabId,
} from "./types";
import {
  calculateCheckInLateInfo,
  DEFAULT_ATTENDANCE_CONFIG,
  findStaffProfile,
  formatThaiTimeLabel,
  getMonthKey,
  getTodayIsoDate,
} from "./utils/attendance";
import { STORE_BRAND_NAME } from "./utils/i18n";
import { useIosScrollLock } from "./utils/iosScrollLock";
import {
  enrichOrderWithProductImages,
  findMatchingProductForOrderItem,
  resolveOrderItemImage,
} from "./utils/orderItemImage";
import {
  buildPublicOrderSharePayload,
  deletePublicOrderShareFromServer,
  generateOrderShareToken,
  isValidShareToken,
  publishPublicOrderShareToServer,
} from "./utils/orderShare";
import {
  buildPublicShopPayload,
  generateShopToken,
  markServerShopOrderImported,
  syncPublicShopToServer,
} from "./utils/shopOrderLink";
import {
  productHasCategory,
  sanitizeExtraCategories,
} from "./utils/productCategories";

const DEFAULT_OWNER_NAME = "คุณธนวัฒน์";
const DEFAULT_OWNER_PIN = "4145";
const LEGACY_STORAGE_KEY = "denewstock_store_v1";
const ACCOUNT_STORAGE_PREFIX = "denewstock_store_v2_";

function getAccountStorageKey(uid: string): string {
  return `${ACCOUNT_STORAGE_PREFIX}${uid}`;
}

interface PersistedStore {
  ownerName: string;
  ownerPin: string;
  promptPayId: string;
  promptPayName: string;
  shopToken?: string;
  shopEnabled?: boolean;
  categories: string[];
  products: ProductItem[];
  orders: Order[];
  customers: Customer[];
  approvals: StockApprovalRequest[];
  orderChangeRequests?: OrderChangeRequest[];
  notifications: AppNotification[];
  accountingEntries: AccountingEntry[];
  stockInRecords: StockInRecord[];
}

function isLegacyOnlyCategories(cats: unknown): boolean {
  if (!Array.isArray(cats) || cats.length === 0) return true;
  return cats.every(
    (c) => typeof c === "string" && LEGACY_DEFAULT_CATEGORIES.includes(c)
  );
}

function getTodayIso(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function createEmptyStore(): PersistedStore {
  return {
    ownerName: DEFAULT_OWNER_NAME,
    ownerPin: DEFAULT_OWNER_PIN,
    promptPayId: "",
    promptPayName: "",
    shopToken: "",
    shopEnabled: true,
    categories: INITIAL_CATEGORIES,
    products: [],
    orders: [],
    customers: [],
    approvals: [],
    orderChangeRequests: [],
    notifications: [],
    accountingEntries: [],
    stockInRecords: [],
  };
}

function loadAccountStore(uid: string): PersistedStore | null {
  try {
    const raw = window.localStorage.getItem(getAccountStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;

    const categories = isLegacyOnlyCategories(parsed.categories)
      ? INITIAL_CATEGORIES
      : (parsed.categories as string[]);

    const ownerPin =
      typeof parsed.ownerPin === "string" && /^\d{4}$/.test(parsed.ownerPin)
        ? parsed.ownerPin
        : DEFAULT_OWNER_PIN;

    return {
      ownerName:
        typeof parsed.ownerName === "string" && parsed.ownerName.trim()
          ? parsed.ownerName.trim()
          : DEFAULT_OWNER_NAME,
      ownerPin,
      promptPayId:
        typeof parsed.promptPayId === "string"
          ? parsed.promptPayId.trim().slice(0, 20)
          : "",
      promptPayName:
        typeof parsed.promptPayName === "string"
          ? parsed.promptPayName.trim().slice(0, 80)
          : "",
      shopToken:
        typeof parsed.shopToken === "string" && isValidShareToken(parsed.shopToken)
          ? parsed.shopToken
          : "",
      shopEnabled:
        typeof parsed.shopEnabled === "boolean" ? parsed.shopEnabled : true,
      categories,
      products: Array.isArray(parsed.products) ? parsed.products : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      customers: Array.isArray(parsed.customers) ? parsed.customers : [],
      approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
      orderChangeRequests: Array.isArray(parsed.orderChangeRequests)
        ? parsed.orderChangeRequests
        : [],
      notifications: Array.isArray(parsed.notifications)
        ? parsed.notifications
        : [],
      accountingEntries: Array.isArray(parsed.accountingEntries)
        ? parsed.accountingEntries
        : [],
      stockInRecords: Array.isArray(parsed.stockInRecords)
        ? parsed.stockInRecords
        : [],
    };
  } catch {
    return null;
  }
}

interface LegacyDeviceStoreMatch {
  storageKey: string;
  store: PersistedStore;
  imagesCount: number;
  costsCount: number;
}

function parsePersistedStoreRaw(raw: string | null): PersistedStore | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    const categories = isLegacyOnlyCategories(parsed.categories)
      ? INITIAL_CATEGORIES
      : (parsed.categories as string[]);
    const ownerPin =
      typeof parsed.ownerPin === "string" && /^\d{4}$/.test(parsed.ownerPin)
        ? parsed.ownerPin
        : DEFAULT_OWNER_PIN;
    return {
      ownerName:
        typeof parsed.ownerName === "string" && parsed.ownerName.trim()
          ? parsed.ownerName.trim()
          : DEFAULT_OWNER_NAME,
      ownerPin,
      promptPayId:
        typeof parsed.promptPayId === "string"
          ? parsed.promptPayId.trim().slice(0, 20)
          : "",
      promptPayName:
        typeof parsed.promptPayName === "string"
          ? parsed.promptPayName.trim().slice(0, 80)
          : "",
      shopToken:
        typeof parsed.shopToken === "string" && isValidShareToken(parsed.shopToken)
          ? parsed.shopToken
          : "",
      shopEnabled:
        typeof parsed.shopEnabled === "boolean" ? parsed.shopEnabled : true,
      categories,
      products: Array.isArray(parsed.products) ? parsed.products : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      customers: Array.isArray(parsed.customers) ? parsed.customers : [],
      approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
      notifications: Array.isArray(parsed.notifications)
        ? parsed.notifications
        : [],
      accountingEntries: Array.isArray(parsed.accountingEntries)
        ? parsed.accountingEntries
        : [],
      stockInRecords: Array.isArray(parsed.stockInRecords)
        ? parsed.stockInRecords
        : [],
    };
  } catch {
    return null;
  }
}

function countProductsWithImages(list: ProductItem[]): number {
  return list.filter(
    (p) =>
      Boolean(p.imageUrl?.trim() || p.thumbUrl?.trim() || p.mediumUrl?.trim() || p.image?.trim()) ||
      Boolean(p.colors?.some((c) => Boolean(c.imageUrl?.trim())))
  ).length;
}

function countProductsWithCosts(list: ProductItem[]): number {
  return list.filter((p) => Number(p.landedCostThb || 0) > 0).length;
}

function findBestLegacyDeviceStore(currentUid: string): LegacyDeviceStoreMatch | null {
  try {
    const currentKey = getAccountStorageKey(currentUid);
    const candidateKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || key === currentKey) continue;
      if (key.startsWith(ACCOUNT_STORAGE_PREFIX) || key === LEGACY_STORAGE_KEY) {
        candidateKeys.push(key);
      }
    }
    let best: LegacyDeviceStoreMatch | null = null;
    let bestScore = 0;
    for (const key of candidateKeys) {
      const parsed = parsePersistedStoreRaw(window.localStorage.getItem(key));
      if (!parsed) continue;
      if (
        parsed.products.length === 0 &&
        parsed.orders.length === 0 &&
        parsed.customers.length === 0
      ) {
        continue;
      }
      const imagesCount = countProductsWithImages(parsed.products);
      const costsCount = countProductsWithCosts(parsed.products);
      const score =
        imagesCount * 20 +
        costsCount * 10 +
        parsed.products.length * 3 +
        parsed.orders.length * 2 +
        parsed.customers.length;
      if (score > bestScore) {
        bestScore = score;
        best = { storageKey: key, store: parsed, imagesCount, costsCount };
      }
    }
    return best;
  } catch {
    return null;
  }
}

function mergeRecoveredProducts(
  baseProducts: ProductItem[],
  incomingProducts: ProductItem[]
): ProductItem[] {
  const normalizeSku = (s?: string) => (s || "").trim().toLowerCase();
  const byId = new Map<string, ProductItem>();
  const bySku = new Map<string, ProductItem>();

  for (const prod of baseProducts) {
    byId.set(prod.id, prod);
    const skuKey = normalizeSku(prod.sku);
    if (skuKey) bySku.set(skuKey, prod);
  }

  const mergedList: ProductItem[] = baseProducts.map((base) => {
    const match =
      incomingProducts.find((inc) => inc.id === base.id) ||
      incomingProducts.find(
        (inc) => normalizeSku(inc.sku) && normalizeSku(inc.sku) === normalizeSku(base.sku)
      );
    if (!match) return base;

    const mergedColors = (base.colors && base.colors.length > 0 ? base.colors : match.colors)?.map(
      (c) => {
        const matchColor = match.colors?.find(
          (mc) => mc.name.trim().toLowerCase() === c.name.trim().toLowerCase()
        );
        return {
          ...c,
          imageUrl: c.imageUrl || matchColor?.imageUrl,
          hex: c.hex || matchColor?.hex || "#94A3B8",
          stock: typeof c.stock === "number" ? c.stock : matchColor?.stock,
        };
      }
    );

    return {
      ...base,
      imageUrl: base.imageUrl || match.imageUrl || match.image || match.mediumUrl || match.thumbUrl,
      thumbUrl: base.thumbUrl || match.thumbUrl,
      mediumUrl: base.mediumUrl || match.mediumUrl,
      image: base.image || match.image,
      landedCostThb:
        Number(base.landedCostThb || 0) > 0
          ? base.landedCostThb
          : Number(match.landedCostThb || 0),
      cnyUnitPrice:
        typeof base.cnyUnitPrice === "number" && base.cnyUnitPrice > 0
          ? base.cnyUnitPrice
          : match.cnyUnitPrice,
      freightPerUnitThb:
        typeof base.freightPerUnitThb === "number" && base.freightPerUnitThb > 0
          ? base.freightPerUnitThb
          : match.freightPerUnitThb,
      sellPriceThb:
        Number(base.sellPriceThb || 0) > 0
          ? base.sellPriceThb
          : Number(match.sellPriceThb || 0),
      stock: Number.isFinite(base.stock) ? base.stock : Number(match.stock || 0),
      lowThreshold:
        Number(base.lowThreshold || 0) > 0
          ? base.lowThreshold
          : Number(match.lowThreshold || 5),
      origin: base.origin || match.origin || "cn",
      colors: mergedColors,
    };
  });

  for (const inc of incomingProducts) {
    const skuKey = normalizeSku(inc.sku);
    if (!byId.has(inc.id) && (!skuKey || !bySku.has(skuKey))) {
      mergedList.push(inc);
    }
  }

  return mergedList;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function App() {
  return <DenewStockApp />;
}

function DenewStockApp() {
  const [activeTab, setActiveTab] = useState<TabId>("dashboard");
  const [inventoryInitialFilter, setInventoryInitialFilter] = useState<
    "all" | "low" | undefined
  >(undefined);
  // Staff mode by default after Username & Password login; Owner mode unlocks via 4-digit PIN
  const [role, setRole] = useState<RoleMode>("staff");
  const [ownerName, setOwnerName] = useState<string>(DEFAULT_OWNER_NAME);
  const [storeLogoUrl, setStoreLogoUrl] = useState<string>(() => {
    try {
      return localStorage.getItem("denewstock_store_logo_url_v1") || "";
    } catch {
      return "";
    }
  });
  const [ownerPin, setOwnerPin] = useState<string>(DEFAULT_OWNER_PIN);
  const [promptPayId, setPromptPayId] = useState<string>("");
  const [promptPayName, setPromptPayName] = useState<string>("");
  const [shopToken, setShopToken] = useState<string>("");
  const [shopChatThreads, setShopChatThreads] = useState<ShopChatThread[]>([]);
  const prevUnreadChatRef = useRef<number | null>(null);
  const [webPushCaps, setWebPushCaps] = useState<WebPushCapabilities>(() =>
    getWebPushCapabilities()
  );
  const [webPushSubscribed, setWebPushSubscribed] = useState<boolean>(false);
  const [webPushDeviceCount, setWebPushDeviceCount] = useState<number>(0);
  const [webPushBusy, setWebPushBusy] = useState<boolean>(false);
  const [shopEnabled, setShopEnabled] = useState<boolean>(true);
  const [showShareShopLinkModal, setShowShareShopLinkModal] = useState(false);
  const [isSyncingPublicShop, setIsSyncingPublicShop] = useState(false);
  const importedIncomingOrderIdsRef = useRef<Set<string>>(new Set());
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [categories, setCategories] = useState<string[]>(INITIAL_CATEGORIES);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [approvals, setApprovals] = useState<StockApprovalRequest[]>([]);
  const [orderChangeRequests, setOrderChangeRequests] = useState<
    OrderChangeRequest[]
  >([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [accountingEntries, setAccountingEntries] = useState<AccountingEntry[]>(
    []
  );
  const [stockInRecords, setStockInRecords] = useState<StockInRecord[]>([]);

  // Online Cloud Sync state (Firebase Auth + real-time Firestore)
  const [authReady, setAuthReady] = useState(false);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudStatus, setCloudStatus] = useState<
    "connected" | "connecting" | "local"
  >("local");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authProviderDisabled, setAuthProviderDisabled] = useState(false);
  const [isSyncingCloudAll, setIsSyncingCloudAll] = useState(false);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const manualSyncTimerRef = useRef<number | null>(null);
  const [lastJsonBackupLabel, setLastJsonBackupLabel] = useState<string | null>(
    () => loadLastJsonBackupLabel()
  );
  const [legacyDeviceCache, setLegacyDeviceCache] =
    useState<LegacyDeviceStoreMatch | null>(null);
  const autoRecoveredLegacyRef = useRef<Set<string>>(new Set());
  const legacyCheckedUidRef = useRef<string | null>(null);
  const [ordersFetchLimit, setOrdersFetchLimit] = useState<number>(80);
  const [hasMoreCloudOrders, setHasMoreCloudOrders] = useState<boolean>(false);
  const [isLoadingMoreOrders, setIsLoadingMoreOrders] = useState<boolean>(false);

  const accountIdentifier = formatAccountIdentifier(cloudUser);

  const [activeOrderTab, setActiveOrderTab] = useState<OrdersTab>("pending");
  const [showCreateOrderModal, setShowCreateOrderModal] = useState(false);
  const [preselectedOrderCustomer, setPreselectedOrderCustomer] =
    useState<Customer | null>(null);
  const [preselectedOrderProduct, setPreselectedOrderProduct] =
    useState<ProductItem | null>(null);
  const [lastSyncedLabel, setLastSyncedLabel] = useState<string>("เมื่อสักครู่");

  const [showAddProductModal, setShowAddProductModal] = useState(false);
  // [TEMPORARY] Multi-photo AI product importer state
  const [showTempBatchPhotoModal, setShowTempBatchPhotoModal] = useState(false);
  const [stockInModalMode, setStockInModalMode] = useState<
    "single" | "quick_paste" | "ai_bill" | null
  >(null);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(
    null
  );
  const [lastAddedProductSignal, setLastAddedProductSignal] = useState<{
    seq: number;
    categories: string[];
  } | null>(null);
  const [printingOrder, setPrintingOrder] = useState<Order | null>(null);
  const [paymentQrOrder, setPaymentQrOrder] = useState<Order | null>(null);
  const [sharingOrderId, setSharingOrderId] = useState<string | null>(null);
  const [syncingShareOrderId, setSyncingShareOrderId] = useState<string | null>(
    null
  );
  const [confirmingDeliveryOrder, setConfirmingDeliveryOrder] =
    useState<Order | null>(null);
  const [orderChangeModalTarget, setOrderChangeModalTarget] = useState<{
    order: Order;
    mode: "exchange" | "return";
  } | null>(null);
  const [completingExchangeRequest, setCompletingExchangeRequest] =
    useState<OrderChangeRequest | null>(null);
  const [checkoutReportTarget, setCheckoutReportTarget] =
    useState<AttendanceRecord | null>(null);
  const [isSubmittingCheckoutReport, setIsSubmittingCheckoutReport] =
    useState(false);
  const [pendingStaffAction, setPendingStaffAction] = useState<
    | { type: "pack"; orderId: string }
    | null
  >(null);
  const [showOwnerPinModal, setShowOwnerPinModal] = useState(false);

  // Staff Work Check-In & Progressive Monthly Late Deduction state
  const [attendanceConfig, setAttendanceConfig] = useState<AttendanceConfig>(
    DEFAULT_ATTENDANCE_CONFIG
  );
  const activeStaffNames = useMemo(
    () =>
      attendanceConfig.staffProfiles
        .filter((s) => s.active)
        .map((s) => s.name.trim())
        .filter(Boolean),
    [attendanceConfig.staffProfiles]
  );
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(
    []
  );
  const [isLoadingAttendance, setIsLoadingAttendance] = useState(false);
  const hasLoadedAttendanceUidRef = useRef<string | null>(null);

  const loadAttendanceForUser = async (uid: string, force = false) => {
    if (!force && hasLoadedAttendanceUidRef.current === uid) return;
    const localKey = `denew_attendance_v1_${uid}`;
    try {
      const raw = window.localStorage.getItem(localKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          config?: AttendanceConfig;
          records?: AttendanceRecord[];
        };
        if (parsed.config) setAttendanceConfig(parsed.config);
        if (Array.isArray(parsed.records)) setAttendanceRecords(parsed.records);
      }
    } catch {
      // Ignore corrupt local attendance cache
    }
    setIsLoadingAttendance(true);
    try {
      const [cloudCfg, cloudRecs] = await Promise.all([
        fetchAttendanceConfigOnce(uid),
        fetchAttendanceRecordsOnce(uid),
      ]);
      if (cloudCfg) {
        setAttendanceConfig(cloudCfg);
      }
      if (cloudRecs.length > 0) {
        setAttendanceRecords((prev) => {
          const map = new Map<string, AttendanceRecord>();
          for (const r of prev) map.set(r.id, r);
          for (const r of cloudRecs) map.set(r.id, r);
          return Array.from(map.values()).sort(
            (a, b) => b.checkInMillis - a.checkInMillis
          );
        });
      }
      hasLoadedAttendanceUidRef.current = uid;
    } finally {
      setIsLoadingAttendance(false);
    }
  };

  const persistAttendanceLocal = (
    uid: string,
    nextConfig: AttendanceConfig,
    nextRecords: AttendanceRecord[]
  ) => {
    try {
      window.localStorage.setItem(
        `denew_attendance_v1_${uid}`,
        JSON.stringify({ config: nextConfig, records: nextRecords })
      );
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleAttendanceCheckIn = async (payload: {
    staffName: string;
    photoUrl: string;
    note?: string;
  }) => {
    const uid = cloudUserRef.current?.uid || "local";
    const nowMillis = Date.now();
    const dateIso = getTodayIsoDate(new Date(nowMillis));
    const monthKey = getMonthKey(dateIso);
    const cleanName = payload.staffName.trim().slice(0, 80);

    const lateInfo = calculateCheckInLateInfo({
      staffName: cleanName,
      checkInMillis: nowMillis,
      dateIso,
      config: attendanceConfig,
      records: attendanceRecords,
    });

    // Auto-register staff profile on first check-in so their firstWorkMonth is tracked
    let nextConfig = attendanceConfig;
    let staffProfile = findStaffProfile(cleanName, attendanceConfig.staffProfiles);
    if (!staffProfile) {
      staffProfile = {
        id: `stf_${Date.now().toString(36)}`,
        name: cleanName,
        firstWorkMonth: lateInfo.firstWorkMonth,
        active: true,
      };
      nextConfig = {
        ...attendanceConfig,
        staffProfiles: [...attendanceConfig.staffProfiles, staffProfile],
      };
      setAttendanceConfig(nextConfig);
      if (cloudUserRef.current?.uid) {
        void saveAttendanceConfigDoc(cloudUserRef.current.uid, nextConfig);
      }
    }

    const newRecord: AttendanceRecord = {
      id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      staffId: staffProfile.id,
      staffName: cleanName,
      date: dateIso,
      monthKey,
      checkInMillis: nowMillis,
      checkInAtLabel: formatThaiTimeLabel(nowMillis),
      photoUrl: payload.photoUrl,
      workStartTime: lateInfo.workStartTime,
      firstWorkMonth: lateInfo.firstWorkMonth,
      monthNumber: lateInfo.monthNumber,
      lateMinutes: lateInfo.lateMinutes,
      ratePerMinuteThb: lateInfo.ratePerMinuteThb,
      deductionThb: lateInfo.deductionThb,
      note: payload.note,
    };

    const nextRecords = [newRecord, ...attendanceRecords];
    setAttendanceRecords(nextRecords);
    persistAttendanceLocal(uid, nextConfig, nextRecords);

    if (cloudUserRef.current?.uid) {
      void createAttendanceRecordDoc(cloudUserRef.current.uid, newRecord);
    }

    if (lateInfo.isLate) {
      showToast(
        `${cleanName} เช็คอินแล้ว (สายครั้งที่ ${lateInfo.lateOccurrenceNumber} · ${lateInfo.lateMinutes} นาที · หัก ฿${lateInfo.deductionThb.toLocaleString()})`,
        "schedule"
      );
    } else {
      showToast(`${cleanName} เช็คอินเข้างานตรงเวลาเรียบร้อยแล้ว`, "how_to_reg");
    }
  };

  const handleRequestAttendanceCheckOut = async (recordId: string) => {
    const target = attendanceRecords.find((r) => r.id === recordId);
    if (!target) return;
    setCheckoutReportTarget(target);
  };

  const handleCompleteAttendanceCheckOut = async (
    recordId: string,
    dailyReport: DailyWorkReport
  ) => {
    const uid = cloudUserRef.current?.uid || "local";
    const target = attendanceRecords.find((r) => r.id === recordId);
    if (!target) {
      setCheckoutReportTarget(null);
      return;
    }
    setIsSubmittingCheckoutReport(true);
    try {
      const nowMillis = Date.now();
      const checkOutAtLabel = formatThaiTimeLabel(nowMillis);
      const durationMinutes = Math.max(
        1,
        Math.round((nowMillis - target.checkInMillis) / 60000)
      );
      const nextRecords = attendanceRecords.map((r) =>
        r.id === recordId
          ? {
              ...r,
              checkOutMillis: nowMillis,
              checkOutAtLabel,
              durationMinutes,
              dailyReport,
            }
          : r
      );
      setAttendanceRecords(nextRecords);
      persistAttendanceLocal(uid, attendanceConfig, nextRecords);
      if (cloudUserRef.current?.uid) {
        void checkOutAttendanceRecordDoc(
          cloudUserRef.current.uid,
          recordId,
          nowMillis,
          checkOutAtLabel,
          durationMinutes,
          dailyReport
        );
      }
      setCheckoutReportTarget(null);
      showToast(
        `บันทึกรายงานประจำวันและเวลาออกงาน ${target.staffName} (${checkOutAtLabel} น.) แล้ว`,
        "logout"
      );
    } finally {
      setIsSubmittingCheckoutReport(false);
    }
  };

  const handleUpdateAttendanceRecord = async (
    recordId: string,
    patch: {
      staffName: string;
      date: string;
      checkInAtLabel: string;
      checkOutAtLabel?: string;
      lateMinutes: number;
      deductionThb: number;
      note?: string;
    }
  ) => {
    if (role !== "owner") {
      showToast("เฉพาะเจ้าของร้านเท่านั้นที่แก้ไขประวัติเช็คอินได้", "lock");
      return;
    }
    const uid = cloudUserRef.current?.uid || "local";
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(patch.date)
      ? patch.date
      : getTodayIsoDate();
    const nextRecords = attendanceRecords.map((r) =>
      r.id === recordId
        ? {
            ...r,
            staffName: patch.staffName,
            date: cleanDate,
            monthKey: cleanDate.slice(0, 7),
            checkInAtLabel: patch.checkInAtLabel,
            checkOutAtLabel: patch.checkOutAtLabel,
            lateMinutes: patch.lateMinutes,
            deductionThb: patch.deductionThb,
            note: patch.note,
          }
        : r
    );
    setAttendanceRecords(nextRecords);
    persistAttendanceLocal(uid, attendanceConfig, nextRecords);
    if (cloudUserRef.current?.uid) {
      void updateAttendanceRecordDoc(cloudUserRef.current.uid, recordId, {
        ...patch,
        date: cleanDate,
      });
    }
    showToast("บันทึกการแก้ไขประวัติเช็คอินแล้ว", "save");
  };

  const handleDeleteAttendanceRecord = async (recordId: string) => {
    const uid = cloudUserRef.current?.uid || "local";
    const nextRecords = attendanceRecords.filter((r) => r.id !== recordId);
    setAttendanceRecords(nextRecords);
    persistAttendanceLocal(uid, attendanceConfig, nextRecords);
    if (cloudUserRef.current?.uid) {
      void deleteAttendanceRecordDoc(cloudUserRef.current.uid, recordId);
    }
    showToast("ลบรายการเช็คอินเรียบร้อยแล้ว", "delete");
  };

  const handleUpdateAttendanceConfig = async (nextConfig: AttendanceConfig) => {
    const uid = cloudUserRef.current?.uid || "local";
    setAttendanceConfig(nextConfig);
    persistAttendanceLocal(uid, nextConfig, attendanceRecords);
    if (cloudUserRef.current?.uid) {
      void saveAttendanceConfigDoc(cloudUserRef.current.uid, nextConfig);
    }
    showToast("บันทึกกติกาเข้างานและอัตราหักสายแล้ว", "tune");
  };

  const pwa = usePWAInstall();
  const appUpdate = useAppUpdate();
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [soundPrefs, setSoundPrefs] = useState<SoundAlertPreferences>(() =>
    loadSoundPreferences()
  );
  const soundPrefsRef = useRef(soundPrefs);
  soundPrefsRef.current = soundPrefs;

  const seenOrderStatusesRef = useRef<Map<string, Order["status"]>>(new Map());
  const hasHydratedOrdersRef = useRef(false);
  const seenApprovalIdsRef = useRef<Set<string>>(new Set());
  const hasHydratedApprovalsRef = useRef(false);
  const prevLowStockMapRef = useRef<Map<string, number>>(new Map());
  const hasHydratedLowStockPushRef = useRef(false);

  const triggerAlertSound = (type: AlertSoundType, force = false) => {
    playAlertSound(type, {
      enabled: soundPrefsRef.current.enabled,
      force,
    });
  };

  useEffect(() => {
    saveSoundPreferences(soundPrefs);
  }, [soundPrefs]);

  // Unlock browser Web Audio once on first user gesture (when sound is enabled), then detach listeners
  // so iOS Safari doesn't invoke AudioContext on every tap or keep an idle audio session active.
  useEffect(() => {
    const handleUnlock = () => {
      if (!soundPrefsRef.current.enabled) return;
      const isRunning = unlockAudioContext();
      if (isRunning) {
        window.removeEventListener("pointerdown", handleUnlock);
        window.removeEventListener("keydown", handleUnlock);
      }
    };
    window.addEventListener("pointerdown", handleUnlock, { passive: true });
    window.addEventListener("keydown", handleUnlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", handleUnlock);
      window.removeEventListener("keydown", handleUnlock);
    };
  }, []);

  // Lock background page scroll cleanly on iOS whenever any full-screen modal is open
  const anyModalOpen = Boolean(
    showAddProductModal ||
      showTempBatchPhotoModal ||
      stockInModalMode ||
      editingProduct ||
      showOwnerPinModal ||
      printingOrder ||
      paymentQrOrder ||
      sharingOrderId ||
      showShareShopLinkModal ||
      showCreateOrderModal ||
      confirmingDeliveryOrder ||
      pendingStaffAction ||
      checkoutReportTarget ||
      showInstallGuide
  );

  useIosScrollLock(anyModalOpen);

  const [toast, setToast] = useState<{
    visible: boolean;
    message: string;
    icon: string;
  }>({ visible: false, message: "", icon: "check_circle" });

  // Refs to access freshest state inside Firestore callbacks without re-subscribing
  const cloudUserRef = useRef<User | null>(null);
  cloudUserRef.current = cloudUser;

  const lastPersistedCacheRef = useRef<string>("");
  const lastSecondaryFetchRef = useRef<Record<string, number>>({});
  const lastSyncedShopSigRef = useRef<string>("");
  const checkIncomingOrdersRef = useRef<((force?: boolean) => Promise<void>) | null>(null);

  const localSnapshotRef = useRef<PersistedStore>({
    ownerName,
    ownerPin,
    promptPayId,
    promptPayName,
    shopToken,
    shopEnabled,
    categories,
    products,
    orders,
    customers,
    approvals,
    notifications,
    accountingEntries,
    stockInRecords,
  });
  localSnapshotRef.current = {
    ownerName,
    ownerPin,
    promptPayId,
    promptPayName,
    shopToken,
    shopEnabled,
    categories,
    products,
    orders,
    customers,
    approvals,
    notifications,
    accountingEntries,
    stockInRecords,
  };

  const applyStoreState = (store: PersistedStore) => {
    setOwnerName(store.ownerName);
    setOwnerPin(store.ownerPin);
    setPromptPayId(store.promptPayId);
    setPromptPayName(store.promptPayName);
    setShopToken(
      typeof store.shopToken === "string" && isValidShareToken(store.shopToken)
        ? store.shopToken
        : ""
    );
    setShopEnabled(
      typeof store.shopEnabled === "boolean" ? store.shopEnabled : true
    );
    setCategories(
      store.categories.length > 0 ? store.categories : INITIAL_CATEGORIES
    );
    setProducts(store.products);
    setOrders(store.orders);
    setCustomers(store.customers);
    setApprovals(store.approvals);
    setOrderChangeRequests(store.orderChangeRequests || []);
    setNotifications(store.notifications);
    setAccountingEntries(store.accountingEntries);
    setStockInRecords(store.stockInRecords);
  };

  const resetStoreToEmpty = () => {
    applyStoreState(createEmptyStore());
    importedIncomingOrderIdsRef.current = new Set();
    lastSecondaryFetchRef.current = {};
    lastSyncedShopSigRef.current = "";
    setRole("staff");
    setActiveTab("dashboard");
    setShowShareShopLinkModal(false);
    setEditingProduct(null);
    setPrintingOrder(null);
    setPaymentQrOrder(null);
    setConfirmingDeliveryOrder(null);
    setOrderChangeModalTarget(null);
    setCompletingExchangeRequest(null);
    setCheckoutReportTarget(null);
    setShowAddProductModal(false);
    setShowTempBatchPhotoModal(false);
    setStockInModalMode(null);
    setShowCreateOrderModal(false);
  };

  const stampSynced = () => {
    const now = new Date();
    setLastSyncedLabel(
      now.toLocaleTimeString("th-TH", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    );
  };

  const showToast = (message: string, icon = "check_circle") => {
    setToast({ visible: true, message, icon });
    window.clearTimeout((window as unknown as { _sfToast?: number })._sfToast);
    (window as unknown as { _sfToast?: number })._sfToast = window.setTimeout(
      () => {
        setToast((prev) => ({ ...prev, visible: false }));
      },
      2800
    );
  };

  const runCloudWrite = (task: Promise<unknown>, errorMessage?: string) => {
    void task.catch((err) => {
      console.error("Cloud sync write error:", err);
      if (errorMessage) {
        showToast(errorMessage, "cloud_off");
      }
    });
  };

  const applyWorkspaceDoc = (ws: WorkspaceDoc | null) => {
    if (!ws) return;
    if (ws.ownerName) setOwnerName(ws.ownerName);
    const syncedLogo =
      typeof ws.storeLogoUrl === "string" ? ws.storeLogoUrl.trim() : "";
    setStoreLogoUrl(syncedLogo);
    try {
      if (syncedLogo) {
        localStorage.setItem("denewstock_store_logo_url_v1", syncedLogo);
      } else {
        localStorage.removeItem("denewstock_store_logo_url_v1");
      }
    } catch {
      // ignore storage errors
    }
    if (ws.ownerPin && /^\d{4}$/.test(ws.ownerPin)) {
      setOwnerPin(ws.ownerPin);
    }
    if (typeof ws.promptPayId === "string") {
      setPromptPayId(ws.promptPayId.trim().slice(0, 20));
    }
    if (typeof ws.promptPayName === "string") {
      setPromptPayName(ws.promptPayName.trim().slice(0, 80));
    }
    if (typeof ws.shopToken === "string" && isValidShareToken(ws.shopToken)) {
      setShopToken(ws.shopToken);
    }
    if (typeof ws.shopEnabled === "boolean") {
      setShopEnabled(ws.shopEnabled);
    }
    if (Array.isArray(ws.categories) && ws.categories.length > 0) {
      setCategories(ws.categories);
    }
  };

  // One-time Firestore fetches for rarely-changing secondary collections (saves Free Tier reads & iPad RAM)
  const refreshSecondaryCloudData = async (
    uid: string,
    targets: Array<
      | "workspace"
      | "customers"
      | "approvals"
      | "orderChangeRequests"
      | "notifications"
      | "stockInRecords"
    >,
    force = false
  ) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const now = Date.now();
    const COOLDOWN_MS = 60_000;
    const due = targets.filter((t) => {
      if (force) return true;
      const last = lastSecondaryFetchRef.current[t] || 0;
      return now - last > COOLDOWN_MS;
    });
    if (due.length === 0) return;
    due.forEach((t) => {
      lastSecondaryFetchRef.current[t] = now;
    });

    await Promise.allSettled(
      due.map(async (target) => {
        if (target === "workspace") {
          const ws = await fetchWorkspaceOnce(uid);
          applyWorkspaceDoc(ws);
        } else if (target === "customers") {
          const list = await fetchCustomersOnce(uid);
          setCustomers(list);
        } else if (target === "approvals") {
          const list = await fetchApprovalsOnce(uid);
          if (!hasHydratedApprovalsRef.current) {
            seenApprovalIdsRef.current = new Set(list.map((a) => a.id));
            hasHydratedApprovalsRef.current = true;
          } else {
            const prevSet = seenApprovalIdsRef.current;
            const hasNewPending = list.some(
              (a) => a.status === "pending" && !prevSet.has(a.id)
            );
            seenApprovalIdsRef.current = new Set(list.map((a) => a.id));
            if (hasNewPending) triggerAlertSound("urgent_alert");
          }
          setApprovals(list);
        } else if (target === "orderChangeRequests") {
          const list = await fetchOrderChangeRequestsOnce(uid);
          setOrderChangeRequests(list);
        } else if (target === "notifications") {
          const list = await fetchNotificationsOnce(uid);
          setNotifications(list);
        } else if (target === "stockInRecords") {
          const list = await fetchStockInRecordsOnce(uid);
          setStockInRecords(list);
        }
      })
    );
    stampSynced();
  };

  // Auto-persist lightweight store cache strictly to the signed-in account's localStorage
  // during browser idle time so 1,000+ product JSON serialization never causes iOS UI jank.
  useEffect(() => {
    if (!cloudUser) return;
    const uid = cloudUser.uid;
    let idleHandle: number | null = null;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const persistNow = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      try {
        // Keep local cache compact so mobile/iPad JSON.stringify & localStorage stay <5ms
        const compactOrders = orders.slice(0, 60).map((o) =>
          o.deliveryProofImage && o.deliveryProofImage.startsWith("data:")
            ? { ...o, deliveryProofImage: undefined }
            : o
        );
        const compactStockIn = stockInRecords.slice(0, 30).map((rec) =>
          rec.receiptImageUrl && rec.receiptImageUrl.startsWith("data:")
            ? { ...rec, receiptImageUrl: undefined }
            : rec
        );
        const payload: PersistedStore = {
          ownerName,
          ownerPin,
          promptPayId,
          promptPayName,
          shopToken,
          shopEnabled,
          categories,
          products,
          orders: compactOrders,
          customers: customers.slice(0, 60),
          approvals: approvals.slice(0, 30),
          orderChangeRequests: orderChangeRequests.slice(0, 50),
          notifications: [],
          accountingEntries: [],
          stockInRecords: compactStockIn,
        };
        const storageKey = getAccountStorageKey(uid);
        const serialized = JSON.stringify(payload);
        if (
          serialized.length <= 900_000 &&
          serialized !== lastPersistedCacheRef.current
        ) {
          window.localStorage.setItem(storageKey, serialized);
          lastPersistedCacheRef.current = serialized;
        }
      } catch {
        // Ignore storage quota errors gracefully (iOS private mode / 5MB cap)
      }
    };

    const timer = window.setTimeout(() => {
      if (typeof win.requestIdleCallback === "function") {
        idleHandle = win.requestIdleCallback(persistNow, { timeout: 2500 });
      } else {
        persistNow();
      }
    }, 8000);

    return () => {
      window.clearTimeout(timer);
      if (idleHandle !== null && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleHandle);
      }
    };
  }, [
    cloudUser,
    ownerName,
    ownerPin,
    promptPayId,
    promptPayName,
    shopToken,
    shopEnabled,
    categories,
    products,
    orders,
    customers,
    approvals,
    orderChangeRequests,
    stockInRecords,
  ]);

  // Firebase Firestore sync: ONLY 2 real-time listeners (products + orders);
  // secondary collections (workspace, customers, approvals, notifications, stockInRecords) use one-time getDocs fetches
  useEffect(() => {
    let activeUnsubscribers: (() => void)[] = [];
    let retryTimer: number | null = null;
    let retryAttempt = 0;
    let activeSessionGeneration = 0;
    let pendingRetryUser: { user: User; defaultName: string } | null = null;
    let cancelled = false;

    const cleanupSubs = () => {
      activeUnsubscribers.forEach((unsub) => {
        try {
          unsub();
        } catch {
          // ignore
        }
      });
      activeUnsubscribers = [];
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      pendingRetryUser = null;
    };

    const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const id = window.setTimeout(
          () => reject(new Error("Cloud workspace initialization timed out")),
          ms
        );
        promise.then(
          (val) => {
            window.clearTimeout(id);
            resolve(val);
          },
          (err) => {
            window.clearTimeout(id);
            reject(err);
          }
        );
      });

    const attachCloudWorkspace = async (
      user: User,
      defaultName: string,
      generation: number
    ) => {
      if (cancelled || generation !== activeSessionGeneration) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        pendingRetryUser = { user, defaultName };
        setCloudStatus("local");
        return;
      }

      setCloudStatus("connecting");
      let workspaceDoc: WorkspaceDoc | null = null;
      try {
        workspaceDoc = await withTimeout(
          ensureUserWorkspace(user.uid, defaultName),
          12_000
        );
      } catch (err) {
        const isOffline = isFirestoreOfflineError(err);
        if (!isOffline) {
          console.error("Failed to initialize cloud workspace:", err);
        }
        if (cancelled || generation !== activeSessionGeneration) return;
        setCloudStatus("local");
        pendingRetryUser = { user, defaultName };
        retryAttempt += 1;
        const backoffMs = Math.min(20_000, 3_000 * Math.pow(1.6, retryAttempt - 1));
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          if (!cancelled && generation === activeSessionGeneration) {
            void attachCloudWorkspace(user, defaultName, generation);
          }
        }, backoffMs);
        return;
      }

      if (cancelled || generation !== activeSessionGeneration) return;
      pendingRetryUser = null;
      retryAttempt = 0;

      // Apply workspace settings directly from ensureUserWorkspace (no duplicate getDoc or listener)
      applyWorkspaceDoc(workspaceDoc);
      lastSecondaryFetchRef.current.workspace = Date.now();

      const handleSnapshotError = (err: unknown) => {
        if (isFirestoreOfflineError(err)) {
          setCloudStatus("local");
          return;
        }
        console.error("Firestore realtime listener error:", err);
      };

      // Always detach any prior listeners before attaching fresh ones so resume never duplicates streams
      cleanupSubs();

      // Keep ONLY 2 simultaneous real-time onSnapshot listeners: products & orders
      activeUnsubscribers = [
        subscribeProducts(
          user.uid,
          (cloudProducts) => {
            setProducts(cloudProducts);
            stampSynced();

            // Run legacy localStorage scan at most ONCE per signed-in user session
            if (legacyCheckedUidRef.current === user.uid) {
              return;
            }
            legacyCheckedUidRef.current = user.uid;

            const legacyMatch = findBestLegacyDeviceStore(user.uid);
            setLegacyDeviceCache(legacyMatch);

            if (legacyMatch) {
              const migrationMarkerKey = `denewstock_auto_migrated_${legacyMatch.storageKey}_to_${user.uid}`;
              let alreadyMigrated = false;
              try {
                alreadyMigrated = window.localStorage.getItem(migrationMarkerKey) === "1";
              } catch {
                // ignore
              }
              const cloudImgCount = countProductsWithImages(cloudProducts);
              const cloudCostCount = countProductsWithCosts(cloudProducts);
              const legacyHasRicherData =
                (legacyMatch.imagesCount > cloudImgCount) ||
                (legacyMatch.costsCount > cloudCostCount) ||
                (legacyMatch.store.products.length > cloudProducts.length);

              if (
                !alreadyMigrated &&
                legacyHasRicherData &&
                !autoRecoveredLegacyRef.current.has(migrationMarkerKey)
              ) {
                autoRecoveredLegacyRef.current.add(migrationMarkerKey);
                const mergedProducts = mergeRecoveredProducts(
                  cloudProducts,
                  legacyMatch.store.products
                );
                const mergedCategories = Array.from(
                  new Set([
                    ...localSnapshotRef.current.categories,
                    ...legacyMatch.store.categories,
                  ])
                );
                const mergedSnapshot: PersistedStore = {
                  ...localSnapshotRef.current,
                  ownerName:
                    localSnapshotRef.current.ownerName !== DEFAULT_OWNER_NAME
                      ? localSnapshotRef.current.ownerName
                      : legacyMatch.store.ownerName,
                  ownerPin: legacyMatch.store.ownerPin || localSnapshotRef.current.ownerPin,
                  promptPayId:
                    localSnapshotRef.current.promptPayId || legacyMatch.store.promptPayId,
                  promptPayName:
                    localSnapshotRef.current.promptPayName || legacyMatch.store.promptPayName,
                  categories: mergedCategories.length > 0 ? mergedCategories : INITIAL_CATEGORIES,
                  products: mergedProducts,
                  orders:
                    localSnapshotRef.current.orders.length > 0
                      ? localSnapshotRef.current.orders
                      : legacyMatch.store.orders,
                  customers:
                    localSnapshotRef.current.customers.length > 0
                      ? localSnapshotRef.current.customers
                      : legacyMatch.store.customers,
                  accountingEntries:
                    localSnapshotRef.current.accountingEntries.length > 0
                      ? localSnapshotRef.current.accountingEntries
                      : legacyMatch.store.accountingEntries,
                  stockInRecords:
                    localSnapshotRef.current.stockInRecords.length > 0
                      ? localSnapshotRef.current.stockInRecords
                      : legacyMatch.store.stockInRecords,
                };
                applyStoreState(mergedSnapshot);
                void syncFullWorkspaceToCloud(user.uid, mergedSnapshot)
                  .then((summary) => {
                    try {
                      window.localStorage.setItem(migrationMarkerKey, "1");
                    } catch {
                      // ignore
                    }
                    stampSynced();
                    showToast(
                      `กู้คืนข้อมูลเดิมจากเครื่องนี้ขึ้นคลาวด์สำเร็จ (สินค้า ${summary.products} รายการ)`,
                      "cloud_done"
                    );
                  })
                  .catch((err) => {
                    console.error("Auto legacy recovery failed:", err);
                    autoRecoveredLegacyRef.current.delete(migrationMarkerKey);
                  });
              }
            }
          },
          handleSnapshotError
        ),
      ];

      setCloudStatus("connected");

      // Defer lightweight header-badge collections briefly after initial boot so first paint &
      // products/orders stay instant; customers & stockInRecords load strictly on-demand when opened.
      window.setTimeout(() => {
        if (!cancelled && generation === activeSessionGeneration) {
          void refreshSecondaryCloudData(
            user.uid,
            ["approvals", "orderChangeRequests", "notifications"],
            true
          );
        }
      }, 1500);
    };

    // Instantly retry pending cloud workspace attachment when iOS returns online or wakes up
    const handleCloudWakeRetry = () => {
      if (cancelled || !pendingRetryUser) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      const { user, defaultName } = pendingRetryUser;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      retryAttempt = 0;
      void attachCloudWorkspace(user, defaultName, activeSessionGeneration);
    };

    window.addEventListener("online", handleCloudWakeRetry);
    document.addEventListener("visibilitychange", handleCloudWakeRetry);

    // Safety fallback: never stay trapped on loading screen if iOS WebKit delays auth initialization
    const authReadyFallbackTimer = window.setTimeout(() => {
      if (!cancelled) {
        setAuthReady(true);
      }
    }, 4500);

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      activeSessionGeneration += 1;
      const myGeneration = activeSessionGeneration;
      window.clearTimeout(authReadyFallbackTimer);
      cleanupSubs();
      retryAttempt = 0;
      hasHydratedOrdersRef.current = false;
      seenOrderStatusesRef.current = new Map();
      hasHydratedApprovalsRef.current = false;
      seenApprovalIdsRef.current = new Set();
      setAuthReady(true);

      if (!user) {
        setCloudUser(null);
        setCloudStatus("local");
        resetStoreToEmpty();
        try {
          window.localStorage.removeItem(LEGACY_STORAGE_KEY);
        } catch {
          // ignore
        }
        return;
      }

      // Enforce Username & Password login only: sign out any legacy Google-only session
      if (!isPasswordAuthUser(user)) {
        setCloudUser(null);
        setCloudStatus("local");
        resetStoreToEmpty();
        setAuthError(
          "ระบบเปลี่ยนมาใช้การเข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่าน (Username & Password) เท่านั้น กรุณาเข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่าน"
        );
        void signOutUser().catch(() => {});
        return;
      }

      const cachedForAccount = loadAccountStore(user.uid);
      const detectedLegacy = findBestLegacyDeviceStore(user.uid);
      setLegacyDeviceCache(detectedLegacy);
      applyStoreState(cachedForAccount || createEmptyStore());
      setAuthError(null);
      setAuthProviderDisabled(false);
      setCloudUser(user);

      await attachCloudWorkspace(
        user,
        cachedForAccount?.ownerName || user.displayName || DEFAULT_OWNER_NAME,
        myGeneration
      );
    });

    return () => {
      cancelled = true;
      activeSessionGeneration += 1;
      window.removeEventListener("online", handleCloudWakeRetry);
      document.removeEventListener("visibilitychange", handleCloudWakeRetry);
      window.clearTimeout(authReadyFallbackTimer);
      cleanupSubs();
      unsubAuth();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dedicated orders listener bounded to newest N orders (default 80, expandable on demand)
  // so startup reads & mobile memory stay fast even as historical orders grow.
  useEffect(() => {
    const uid = cloudUser?.uid;
    if (!uid || cloudStatus !== "connected") {
      return;
    }

    let cancelled = false;
    const unsubscribe = subscribeOrders(
      uid,
      (cloudOrders, meta) => {
        if (cancelled) return;
        if (!hasHydratedOrdersRef.current) {
          seenOrderStatusesRef.current = new Map(
            cloudOrders.map((o) => [o.id, o.status])
          );
          hasHydratedOrdersRef.current = true;
        } else {
          let hasNewOrder = false;
          let hasNewReadyToShip = false;
          let hasOtherOrderChange = false;
          const prevMap = seenOrderStatusesRef.current;

          for (const o of cloudOrders) {
            const prevStatus = prevMap.get(o.id);
            if (!prevStatus) {
              // Avoid false new-order alert when simply loading older historical pages
              if (!isLoadingMoreOrders) {
                hasNewOrder = true;
              }
            } else if (prevStatus !== o.status) {
              if (o.status === "ready_to_ship") {
                hasNewReadyToShip = true;
              } else if (o.status === "packing" || o.status === "shipped") {
                hasOtherOrderChange = true;
              }
            }
          }

          seenOrderStatusesRef.current = new Map(
            cloudOrders.map((o) => [o.id, o.status])
          );

          if (hasNewOrder) {
            triggerAlertSound("new_order");
          } else if (hasNewReadyToShip) {
            triggerAlertSound("ready_to_ship");
          } else if (hasOtherOrderChange) {
            triggerAlertSound("important_change");
          }
        }
        setOrders(cloudOrders);
        setHasMoreCloudOrders(
          Boolean(meta?.reachedLimit) && ordersFetchLimit < 500
        );
        setIsLoadingMoreOrders(false);
        stampSynced();
      },
      (err) => {
        if (cancelled) return;
        setIsLoadingMoreOrders(false);
        console.error("Firestore orders listener error:", err);
      },
      ordersFetchLimit
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser?.uid, cloudStatus, ordersFetchLimit]);

  const handleSignInWithPassword = async (
    username: string,
    password: string
  ) => {
    try {
      setAuthError(null);
      setAuthProviderDisabled(false);
      setCloudStatus("connecting");
      const cred = await signInWithUsernamePassword(username, password);
      const label = formatAccountIdentifier(cred.user) || username;
      showToast(`เข้าสู่ระบบสำเร็จ (${label})`, "cloud_done");
    } catch (err) {
      setCloudStatus(cloudUser ? "connected" : "local");
      const parsed = formatPasswordAuthError(err);
      setAuthProviderDisabled(Boolean(parsed.isProviderDisabled));
      setAuthError(parsed.message);
      showToast(parsed.message, "error");
    }
  };

  const handleRegisterWithPassword = async (
    username: string,
    password: string,
    storeDisplayName?: string
  ) => {
    try {
      setAuthError(null);
      setAuthProviderDisabled(false);
      setCloudStatus("connecting");
      const cred = await registerWithUsernamePassword(
        username,
        password,
        storeDisplayName
      );
      const label = formatAccountIdentifier(cred.user) || username;
      showToast(`สร้างบัญชีร้าน "${label}" และเข้าสู่ระบบแล้ว`, "cloud_done");
    } catch (err) {
      setCloudStatus(cloudUser ? "connected" : "local");
      const parsed = formatPasswordAuthError(err);
      setAuthProviderDisabled(Boolean(parsed.isProviderDisabled));
      setAuthError(parsed.message);
      showToast(parsed.message, "error");
    }
  };

  const handleChangeLoginPassword = async (
    currentPassword: string,
    newPassword: string
  ) => {
    if (role !== "owner") {
      return {
        ok: false,
        error: "เฉพาะเจ้าของร้านเท่านั้นที่สามารถเปลี่ยนรหัสผ่านเข้าสู่ระบบได้",
      };
    }
    try {
      await changeAccountPassword(currentPassword, newPassword);
      showToast("เปลี่ยนรหัสผ่านเข้าสู่ระบบเรียบร้อยแล้ว", "key");
      return { ok: true };
    } catch (err) {
      const parsed = formatPasswordAuthError(err);
      showToast(parsed.message, "error");
      return {
        ok: false,
        error: parsed.message,
        providerDisabled: parsed.isProviderDisabled,
      };
    }
  };

  const handleDisconnectCloud = async () => {
    try {
      await signOutUser();
      resetStoreToEmpty();
      showToast("ออกจากระบบแล้ว", "logout");
    } catch {
      showToast("ไม่สามารถออกจากระบบได้", "error");
    }
  };

  const handleSyncAllToCloud = async () => {
    if (isSyncingCloudAll) return;
    setIsSyncingCloudAll(true);
    try {
      const targetUser = cloudUserRef.current;
      if (
        !targetUser ||
        (targetUser.emailVerified === false && !isPasswordAuthUser(targetUser))
      ) {
        showToast(
          "กรุณาเข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านก่อนซิงก์ข้อมูล",
          "error"
        );
        return;
      }

      const summary = await syncFullWorkspaceToCloud(
        targetUser.uid,
        localSnapshotRef.current
      );
      stampSynced();
      showToast(
        `บันทึกข้อมูลทุกอย่างขึ้นคลาวด์สำเร็จ (สินค้า ${summary.products}, ออเดอร์ ${summary.orders}, บัญชี ${summary.accounting} รายการ)`,
        "cloud_done"
      );
    } catch (err) {
      console.error("Full Cloud sync failed:", err);
      showToast(
        "ไม่สามารถซิงก์ข้อมูลขึ้นคลาวด์ได้ กรุณาลองใหม่อีกครั้ง",
        "cloud_off"
      );
    } finally {
      setIsSyncingCloudAll(false);
    }
  };

  const handleExportStoreBackupJson = () => {
    if (role !== "owner") {
      showToast(
        "เฉพาะเจ้าของร้านเท่านั้นที่สามารถส่งออกไฟล์สำรองข้อมูลได้",
        "lock"
      );
      return;
    }

    try {
      const result = exportStoreBackupJson({
        ownerName,
        accountIdentifier,
        promptPayId,
        promptPayName,
        categories,
        products,
        orders,
        customers,
        accountingEntries,
        stockInRecords,
        approvals,
        notifications,
      });
      setLastJsonBackupLabel(result.exportedAtLabel);
      showToast(
        `ดาวน์โหลดไฟล์สำรอง ${result.filename} (${formatBackupSize(result.sizeBytes)}) เรียบร้อยแล้ว`,
        "download_done"
      );
    } catch (err) {
      console.error("Failed to export store JSON backup:", err);
      showToast(
        "ไม่สามารถสร้างไฟล์สำรองข้อมูลได้ กรุณาลองใหม่อีกครั้ง",
        "error"
      );
    }
  };

  const handleRestoreLegacyDeviceCache = async () => {
    const targetUser = cloudUserRef.current;
    if (!targetUser) {
      showToast("กรุณาเข้าสู่ระบบก่อนกู้คืนข้อมูล", "error");
      return;
    }
    const legacyMatch = findBestLegacyDeviceStore(targetUser.uid);
    if (!legacyMatch) {
      setLegacyDeviceCache(null);
      showToast("ไม่พบข้อมูลแคชเก่าบนเครื่องนี้", "info");
      return;
    }
    if (isSyncingCloudAll) return;
    setIsSyncingCloudAll(true);
    try {
      const mergedProducts = mergeRecoveredProducts(
        localSnapshotRef.current.products,
        legacyMatch.store.products
      );
      const mergedCategories = Array.from(
        new Set([
          ...localSnapshotRef.current.categories,
          ...legacyMatch.store.categories,
        ])
      );
      const mergedSnapshot: PersistedStore = {
        ...localSnapshotRef.current,
        ownerName:
          localSnapshotRef.current.ownerName !== DEFAULT_OWNER_NAME
            ? localSnapshotRef.current.ownerName
            : legacyMatch.store.ownerName,
        ownerPin: legacyMatch.store.ownerPin || localSnapshotRef.current.ownerPin,
        promptPayId:
          localSnapshotRef.current.promptPayId || legacyMatch.store.promptPayId,
        promptPayName:
          localSnapshotRef.current.promptPayName || legacyMatch.store.promptPayName,
        categories: mergedCategories.length > 0 ? mergedCategories : INITIAL_CATEGORIES,
        products: mergedProducts,
        orders:
          localSnapshotRef.current.orders.length > 0
            ? localSnapshotRef.current.orders
            : legacyMatch.store.orders,
        customers:
          localSnapshotRef.current.customers.length > 0
            ? localSnapshotRef.current.customers
            : legacyMatch.store.customers,
        accountingEntries:
          localSnapshotRef.current.accountingEntries.length > 0
            ? localSnapshotRef.current.accountingEntries
            : legacyMatch.store.accountingEntries,
        stockInRecords:
          localSnapshotRef.current.stockInRecords.length > 0
            ? localSnapshotRef.current.stockInRecords
            : legacyMatch.store.stockInRecords,
      };
      applyStoreState(mergedSnapshot);
      const summary = await syncFullWorkspaceToCloud(targetUser.uid, mergedSnapshot);
      stampSynced();
      showToast(
        `กู้คืนข้อมูลเดิมสำเร็จ (สินค้า ${summary.products}, ออเดอร์ ${summary.orders}, ลูกค้า ${summary.customers} รายการ)`,
        "cloud_done"
      );
    } catch (err) {
      console.error("Failed to restore legacy device cache:", err);
      showToast("ไม่สามารถกู้คืนข้อมูลขึ้นคลาวด์ได้ กรุณาลองใหม่", "error");
    } finally {
      setIsSyncingCloudAll(false);
    }
  };

  const handleImportStoreBackupJson = async (file: File) => {
    const targetUser = cloudUserRef.current;
    if (!targetUser) {
      showToast("กรุณาเข้าสู่ระบบก่อนนำเข้าไฟล์สำรอง", "error");
      return;
    }
    if (isSyncingCloudAll) return;
    setIsSyncingCloudAll(true);
    try {
      const text = await file.text();
      const imported = parseStoreBackupJson(text);
      const mergedProducts = mergeRecoveredProducts(
        localSnapshotRef.current.products,
        imported.products
      );
      const mergedCategories = Array.from(
        new Set([...localSnapshotRef.current.categories, ...imported.categories])
      );
      const mergedSnapshot: PersistedStore = {
        ...localSnapshotRef.current,
        ownerName: imported.ownerName || localSnapshotRef.current.ownerName,
        promptPayId: imported.promptPayId || localSnapshotRef.current.promptPayId,
        promptPayName:
          imported.promptPayName || localSnapshotRef.current.promptPayName,
        categories: mergedCategories.length > 0 ? mergedCategories : INITIAL_CATEGORIES,
        products: mergedProducts,
        orders:
          imported.orders.length > 0
            ? imported.orders
            : localSnapshotRef.current.orders,
        customers:
          imported.customers.length > 0
            ? imported.customers
            : localSnapshotRef.current.customers,
        accountingEntries:
          imported.accountingEntries.length > 0
            ? imported.accountingEntries
            : localSnapshotRef.current.accountingEntries,
        stockInRecords:
          imported.stockInRecords.length > 0
            ? imported.stockInRecords
            : localSnapshotRef.current.stockInRecords,
        approvals:
          imported.approvals.length > 0
            ? imported.approvals
            : localSnapshotRef.current.approvals,
        notifications:
          imported.notifications.length > 0
            ? imported.notifications
            : localSnapshotRef.current.notifications,
      };
      applyStoreState(mergedSnapshot);
      const summary = await syncFullWorkspaceToCloud(targetUser.uid, mergedSnapshot);
      stampSynced();
      showToast(
        `นำเข้าไฟล์สำรองและซิงก์ขึ้นคลาวด์สำเร็จ (สินค้า ${summary.products}, ออเดอร์ ${summary.orders} รายการ)`,
        "cloud_done"
      );
    } catch (err) {
      console.error("Failed to import store JSON backup:", err);
      showToast(
        err instanceof Error ? err.message : "ไฟล์สำรองข้อมูลไม่ถูกต้อง",
        "error"
      );
    } finally {
      setIsSyncingCloudAll(false);
    }
  };

  // Accounting and weekly sales chart are restricted to Owner mode only
  useEffect(() => {
    if (role === "staff" && activeTab === "accounting") {
      setActiveTab("dashboard");
    }
    if (role === "staff" && activeOrderTab === "weekly_chart") {
      setActiveOrderTab("pending");
    }
  }, [role, activeTab, activeOrderTab]);

  const pushNotification = (
    title: string,
    detail: string,
    type: AppNotification["type"]
  ): AppNotification => {
    const noti: AppNotification = {
      id: makeId("noti"),
      title,
      detail,
      time: "เมื่อสักครู่",
      type,
      read: false,
    };
    setNotifications((prev) => [noti, ...prev].slice(0, 50));
    if (cloudUser) {
      runCloudWrite(createNotificationDoc(cloudUser.uid, noti));
    }
    return noti;
  };

  const { pendingOrdersCount, readyToShipOrdersCount } = useMemo(() => {
    let pending = 0;
    let ready = 0;
    for (const o of orders) {
      if (o.status === "pending") pending += 1;
      else if (o.status === "ready_to_ship") ready += 1;
    }
    return {
      pendingOrdersCount: pending,
      readyToShipOrdersCount: ready,
    };
  }, [orders]);

  const pendingApprovalsCount = useMemo(
    () =>
      approvals.filter((a) => a.status === "pending").length +
      orderChangeRequests.filter((r) => r.status === "pending").length,
    [approvals, orderChangeRequests]
  );

  const lowStockProducts = useMemo(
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

  // Periodic reminder chime every 5 minutes when urgent orders are still waiting
  useEffect(() => {
    if (!cloudUser || !soundPrefs.enabled || !soundPrefs.remindReadyToShip) {
      return;
    }
    if (pendingOrdersCount === 0 && readyToShipOrdersCount === 0) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (!soundPrefsRef.current.enabled || !soundPrefsRef.current.remindReadyToShip) {
        return;
      }
      playAlertSound("ready_to_ship", { enabled: true });
      const parts: string[] = [];
      if (pendingOrdersCount > 0) parts.push(`ออเดอร์ใหม่ ${pendingOrdersCount}`);
      if (readyToShipOrdersCount > 0) {
        parts.push(`รอจัดส่ง ${readyToShipOrdersCount}`);
      }
      if (parts.length > 0) {
        showToast(`แจ้งเตือนรายการรอจัดการ: ${parts.join(" · ")} รายการ`, "notifications_active");
      }
    }, 5 * 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cloudUser?.uid,
    soundPrefs.enabled,
    soundPrefs.remindReadyToShip,
    pendingOrdersCount,
    readyToShipOrdersCount,
  ]);

  // Automatic Push Notification when any active low-stock product drops below threshold
  // OR when a "ไม่รับเพิ่ม" (no_restock) product sells out to 0
  useEffect(() => {
    if (!cloudUser) {
      hasHydratedLowStockPushRef.current = false;
      prevLowStockMapRef.current = new Map();
      return;
    }

    const allBelowThreshold = products.filter((p) => p.stock < p.lowThreshold);
    const currentLowMap = new Map<string, number>(
      allBelowThreshold.map((p) => [p.id, p.stock])
    );

    if (!hasHydratedLowStockPushRef.current) {
      if (products.length > 0) {
        hasHydratedLowStockPushRef.current = true;
        prevLowStockMapRef.current = currentLowMap;
      }
      return;
    }

    const prevMap = prevLowStockMapRef.current;
    const noRestockSoldOut = allBelowThreshold.filter((p) => {
      if (p.restockStatus !== "no_restock") return false;
      const prevStock = prevMap.get(p.id);
      return prevStock !== undefined && prevStock > 0 && p.stock <= 0;
    });
    const otherLowItems = lowStockProducts.filter((p) => {
      const prevStock = prevMap.get(p.id);
      return prevStock === undefined || (prevStock > 0 && p.stock <= 0);
    });

    prevLowStockMapRef.current = currentLowMap;

    if (noRestockSoldOut.length > 0 || otherLowItems.length > 0) {
      triggerAlertSound("urgent_alert");

      if (noRestockSoldOut.length > 0) {
        const firstNoRestock = noRestockSoldOut[0];
        showToast(
          noRestockSoldOut.length === 1
            ? `สินค้าหมดแล้ว: ${firstNoRestock.name} — แสดงสถานะ "สินค้าหมด" ในคลังสินค้าและลิ้งค์สั่งซื้อแล้ว`
            : `สินค้าหมดแล้ว ${noRestockSoldOut.length} รายการ — แสดงสถานะ "สินค้าหมด" ในคลังสินค้าและลิ้งค์สั่งซื้อแล้ว`,
          "error"
        );
        const soldOutTitle =
          noRestockSoldOut.length === 1
            ? `สินค้าหมด: ${firstNoRestock.name}`
            : `สินค้าหมดแล้ว ${noRestockSoldOut.length} รายการ`;
        const soldOutDetail =
          noRestockSoldOut.length === 1
            ? `${firstNoRestock.sku} · สินค้าหมดสต็อกแล้ว (0 ชิ้น) — แสดงแจ้งเตือน "สินค้าหมด" ทั้งในหน้าคลังสินค้าและลิ้งค์สั่งซื้อสินค้าแล้ว`
            : `เช่น ${noRestockSoldOut
                .slice(0, 2)
                .map((item) => item.name)
                .join(", ")} — แสดงแจ้งเตือน "สินค้าหมด" ทั้งในหน้าคลังสินค้าและลิ้งค์สั่งซื้อสินค้าแล้ว`;
        pushNotification(soldOutTitle, soldOutDetail, "stock");
      }

      if (otherLowItems.length > 0) {
        const firstItem = otherLowItems[0];
        showToast(
          otherLowItems.length === 1
            ? `${firstItem.stock <= 0 ? "สินค้าหมด" : "สต็อกใกล้หมด"}: ${firstItem.sku} ${firstItem.name} (เหลือ ${firstItem.stock}/${firstItem.lowThreshold} ชิ้น)`
            : `มีสินค้า ${otherLowItems.length} รายการใกล้หมด · แจ้งเตือนเจ้าของร้านแล้ว`,
          "notification_important"
        );
        const notifTitle =
          otherLowItems.length === 1
            ? `${firstItem.stock <= 0 ? "สินค้าหมด" : "สินค้าใกล้หมด"}: ${firstItem.name}`
            : `สินค้าใกล้หมด ${otherLowItems.length} รายการ`;
        const notifDetail =
          otherLowItems.length === 1
            ? `${firstItem.sku} · คงเหลือ ${firstItem.stock}/${firstItem.lowThreshold} ชิ้น — รับสินค้ารุ่นนี้เข้าคลังเพิ่มหรือไม่? (รับเพิ่ม = แจ้งเตือนต่อ / ไม่รับเพิ่ม = หยุดแจ้งจนกว่าสินค้าจะหมด)`
            : `เช่น ${otherLowItems
                .slice(0, 2)
                .map((item) => `${item.name} (${item.stock}/${item.lowThreshold})`)
                .join(", ")} — เลือกรับสินค้ารุ่นนี้เข้าคลังเพิ่มหรือไม่ได้ที่หน้าแรกหรือกระดิ่งแจ้งเตือน`;
        pushNotification(notifTitle, notifDetail, "stock");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser?.uid, products]);

  const handleQuickCreateOrder = () => {
    setPreselectedOrderCustomer(null);
    setPreselectedOrderProduct(null);
    setShowCreateOrderModal(true);
  };

  const handleQuickCreateOrderForCustomer = (customer: Customer) => {
    setPreselectedOrderProduct(null);
    setPreselectedOrderCustomer(customer);
    setShowCreateOrderModal(true);
  };

  const handleQuickCreateOrderForProduct = (product: ProductItem) => {
    setPreselectedOrderCustomer(null);
    setPreselectedOrderProduct(product);
    setShowCreateOrderModal(true);
  };

  const handleTabChange = (nextTab: TabId) => {
    if (nextTab === "accounting") {
      setActiveTab("dashboard");
      return;
    }
    const resolvedTab: TabId = nextTab === "owner-auth" ? "settings" : nextTab;
    setActiveTab(resolvedTab);
    const uid = cloudUserRef.current?.uid;
    if (!uid) return;
    if (resolvedTab === "customers") {
      void refreshSecondaryCloudData(uid, ["customers"]);
    } else if (resolvedTab === "stock-history") {
      void refreshSecondaryCloudData(uid, ["stockInRecords"]);
    } else if (resolvedTab === "settings") {
      void refreshSecondaryCloudData(uid, [
        "approvals",
        "orderChangeRequests",
        "workspace",
      ]);
    } else if (resolvedTab === "attendance") {
      void loadAttendanceForUser(uid);
    } else if (resolvedTab === "orders") {
      void refreshSecondaryCloudData(uid, ["orderChangeRequests"]);
      void checkIncomingOrdersRef.current?.(false);
    }
  };

  const handleNavigateInventory = (filter?: "all" | "low") => {
    setInventoryInitialFilter(filter || "all");
    setActiveTab("inventory");
  };

  const handleRoleChange = (
    nextRole: RoleMode,
    toastMsg: string,
    icon: string
  ) => {
    setRole(nextRole);
    if (nextRole === "staff" && activeTab === "accounting") {
      setActiveTab("dashboard");
    }
    showToast(toastMsg, icon);
  };

  const formatProductCloudWriteError = (err: unknown): string => {
    const raw = String(
      err instanceof Error ? err.message : err || ""
    ).toLowerCase();
    if (raw.includes("quota exceeded")) {
      return "โควต้าฐานข้อมูลคลาวด์วันนี้เต็มแล้ว ระบบจึงไม่สามารถบันทึกเพิ่มได้ กรุณารอรีเซ็ตหรืออัปเกรดแผน Firebase";
    }
    if (raw.includes("permission-denied") || raw.includes("insufficient permissions")) {
      return "สิทธิ์การบันทึกข้อมูลบนคลาวด์ถูกปฏิเสธ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่อีกครั้ง";
    }
    if (isFirestoreOfflineError(err)) {
      return "ไม่สามารถเชื่อมต่ออินเทอร์เน็ตได้ชั่วคราว กรุณาตรวจสอบสัญญาณแล้วลองบันทึกใหม่";
    }
    return "บันทึกสินค้าลงคลาวด์ไม่สำเร็จ กรุณากดลองบันทึกใหม่อีกครั้ง";
  };

  const ensureCloudWorkspaceReadyForWrite = async () => {
    if (!cloudUser) return;
    if (cloudStatus === "connected") return;
    try {
      await ensureUserWorkspace(
        cloudUser.uid,
        ownerName || cloudUser.displayName || DEFAULT_OWNER_NAME
      );
    } catch {
      // Proceed and let createProductDoc surface the concrete error if workspace is still unavailable
    }
  };

  const handleAddProduct = async (
    newProd: Omit<ProductItem, "id" | "updatedAt">
  ): Promise<boolean> => {
    const cleanAddedBy = (newProd.addedBy || "").trim().slice(0, 80);
    if (!cleanAddedBy) {
      showToast("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนบันทึก", "error");
      return false;
    }
    const cleanProd: Omit<ProductItem, "id" | "updatedAt"> = {
      ...newProd,
      addedBy: cleanAddedBy,
    };
    const id = makeId("prod");
    const createdAtMillis = Date.now();
    const created: ProductItem = {
      ...cleanProd,
      id,
      updatedAt: "เมื่อสักครู่",
      createdAtMillis,
    };
    setProducts((prev) => [created, ...prev]);

    if (cloudUser) {
      try {
        await ensureCloudWorkspaceReadyForWrite();
        await createProductDoc(cloudUser.uid, id, cleanProd);
        stampSynced();
      } catch (err) {
        console.error("Cloud createProductDoc error:", err);
        if (isFirestoreOfflineError(err)) {
          setLastAddedProductSignal((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            categories: [cleanProd.category, ...(cleanProd.extraCategories ?? [])],
          }));
          showToast(
            `บันทึก "${cleanProd.name}" ไว้ในเครื่องชั่วคราว (ออฟไลน์) — จะซิงค์เมื่อต่อเน็ต`,
            "cloud_off"
          );
          return true;
        }
        setProducts((prev) => prev.filter((p) => p.id !== id));
        showToast(formatProductCloudWriteError(err), "error");
        return false;
      }
    }

    setLastAddedProductSignal((prev) => ({
      seq: (prev?.seq ?? 0) + 1,
      categories: [cleanProd.category, ...(cleanProd.extraCategories ?? [])],
    }));
    showToast(
      `เพิ่มสินค้า "${cleanProd.name}" เข้าคลังและบันทึกขึ้นคลาวด์แล้ว (โดย ${cleanAddedBy})`,
      "add_box"
    );
    return true;
  };

  // [TEMPORARY] Batch save handler for TempBatchPhotoImportModal
  const handleAddProductsBatch = async (
    items: Omit<ProductItem, "id" | "updatedAt">[]
  ): Promise<{
    ok: boolean;
    savedCount: number;
    savedIndices: number[];
    failedIndices: number[];
    errorMessage?: string;
  }> => {
    if (!items || items.length === 0) {
      return {
        ok: false,
        savedCount: 0,
        savedIndices: [],
        failedIndices: [],
        errorMessage: "ไม่มีรายการสินค้าที่พร้อมบันทึก",
      };
    }

    const baseNow = Date.now();
    const seenNewCats = new Set(categories);
    const prepared: Array<{
      index: number;
      id: string;
      cleanProd: Omit<ProductItem, "id" | "updatedAt">;
      created: ProductItem;
    }> = [];

    items.forEach((rawItem, idx) => {
      const cleanAddedBy = (rawItem.addedBy || "").trim().slice(0, 80);
      if (!cleanAddedBy) return;
      const cleanCat = (rawItem.category || "").trim();
      if (cleanCat && !seenNewCats.has(cleanCat)) {
        seenNewCats.add(cleanCat);
        handleAddCategory(cleanCat);
      }
      const cleanProd: Omit<ProductItem, "id" | "updatedAt"> = {
        ...rawItem,
        addedBy: cleanAddedBy,
      };
      const id = `${makeId("prod")}-${idx}`;
      const created: ProductItem = {
        ...cleanProd,
        id,
        updatedAt: "เมื่อสักครู่",
        createdAtMillis: baseNow + (items.length - idx),
      };
      prepared.push({ index: idx, id, cleanProd, created });
    });

    if (prepared.length === 0) {
      return {
        ok: false,
        savedCount: 0,
        savedIndices: [],
        failedIndices: items.map((_, i) => i),
        errorMessage: "กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนบันทึก",
      };
    }

    const savedIndices: number[] = [];
    const failedIndices: number[] = [];
    const savedProducts: ProductItem[] = [];
    let firstErrorMessage: string | undefined;

    if (cloudUser) {
      await ensureCloudWorkspaceReadyForWrite();
      // Write in small chunks so Safari/iOS long-polling stays reliable and every doc commits before closing
      const CHUNK_SIZE = 4;
      for (let i = 0; i < prepared.length; i += CHUNK_SIZE) {
        const chunk = prepared.slice(i, i + CHUNK_SIZE);
        const results = await Promise.allSettled(
          chunk.map((entry) =>
            createProductDoc(cloudUser.uid, entry.id, entry.cleanProd)
          )
        );
        results.forEach((res, offset) => {
          const entry = chunk[offset];
          if (res.status === "fulfilled") {
            savedIndices.push(entry.index);
            savedProducts.push(entry.created);
          } else {
            console.error("Cloud batch createProductDoc error:", res.reason);
            if (isFirestoreOfflineError(res.reason)) {
              savedIndices.push(entry.index);
              savedProducts.push(entry.created);
            } else {
              failedIndices.push(entry.index);
              if (!firstErrorMessage) {
                firstErrorMessage = formatProductCloudWriteError(res.reason);
              }
            }
          }
        });
      }
    } else {
      prepared.forEach((entry) => {
        savedIndices.push(entry.index);
        savedProducts.push(entry.created);
      });
    }

    if (savedProducts.length > 0) {
      setProducts((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const dedupedNew = savedProducts.filter((p) => !existingIds.has(p.id));
        return [...dedupedNew, ...prev];
      });
      const addedCategories = Array.from(
        new Set(
          savedProducts.flatMap((p) => [
            p.category,
            ...(p.extraCategories ?? []),
          ])
        )
      );
      setLastAddedProductSignal((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        categories: addedCategories,
      }));
      stampSynced();
    }

    if (failedIndices.length > 0) {
      const msg =
        savedProducts.length > 0
          ? `บันทึกสำเร็จ ${savedProducts.length} รายการ แต่ไม่สำเร็จ ${failedIndices.length} รายการ (${firstErrorMessage || "กรุณากดลองใหม่อีกครั้ง"})`
          : firstErrorMessage ||
            "บันทึกสินค้าลงคลาวด์ไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง";
      showToast(msg, "error");
      return {
        ok: false,
        savedCount: savedProducts.length,
        savedIndices,
        failedIndices,
        errorMessage: msg,
      };
    }

    setShowTempBatchPhotoModal(false);
    showToast(
      `บันทึกสินค้าเข้าคลังและซิงค์ขึ้นคลาวด์แล้ว ${savedProducts.length} รายการ`,
      "add_box"
    );
    return {
      ok: true,
      savedCount: savedProducts.length,
      savedIndices,
      failedIndices: [],
    };
  };

  const handleRestockExistingProduct = (
    productId: string,
    payload: {
      addStock: number;
      addedBy: string;
      unitCostThb?: number;
      sellPriceThb?: number;
      colors?: ProductItem["colors"];
    }
  ) => {
    const existing = products.find((p) => p.id === productId);
    if (!existing) return;
    const addQty = Math.max(0, Math.round(payload.addStock || 0));
    const nextStock = Math.min(1000000, existing.stock + addQty);

    const mergedColors = (existing.colors ?? []).map((c) => ({ ...c }));
    if (payload.colors && payload.colors.length > 0) {
      for (const incomingColor of payload.colors) {
        const idx = mergedColors.findIndex(
          (c) => c.name.trim().toLowerCase() === incomingColor.name.trim().toLowerCase()
        );
        const colorQty = Math.max(0, Math.round(incomingColor.stock ?? 0));
        if (idx >= 0) {
          mergedColors[idx] = {
            ...mergedColors[idx],
            stock: (mergedColors[idx].stock ?? 0) + colorQty,
            imageUrl: mergedColors[idx].imageUrl || incomingColor.imageUrl,
          };
        } else if (mergedColors.length < 20) {
          mergedColors.push({ ...incomingColor, stock: colorQty });
        }
      }
    }

    const nextCost =
      role === "owner" &&
      payload.unitCostThb !== undefined &&
      payload.unitCostThb > 0 &&
      nextStock > 0
        ? Math.min(
            10000000,
            Number(
              (
                (existing.stock * existing.landedCostThb +
                  addQty * payload.unitCostThb) /
                nextStock
              ).toFixed(2)
            )
          )
        : existing.landedCostThb;

    const nextSell =
      payload.sellPriceThb !== undefined && payload.sellPriceThb > 0
        ? Math.min(10000000, Number(payload.sellPriceThb.toFixed(2)))
        : existing.sellPriceThb;

    const updated: ProductItem = {
      ...existing,
      stock: nextStock,
      landedCostThb: nextCost,
      sellPriceThb: nextSell,
      ...(mergedColors.length > 0 ? { colors: mergedColors } : {}),
      updatedAt: "เพิ่มสต็อกเมื่อสักครู่",
    };

    setProducts((prev) => prev.map((p) => (p.id === existing.id ? updated : p)));
    if (cloudUser) {
      runCloudWrite(
        updateProductDoc(cloudUser.uid, existing.id, {
          stock: updated.stock,
          landedCostThb: updated.landedCostThb,
          sellPriceThb: updated.sellPriceThb,
          ...(updated.colors ? { colors: updated.colors } : {}),
          updatedAtLabel: "เพิ่มสต็อกเมื่อสักครู่",
        }),
        "อัปเดตสต็อกบนคลาวด์ไม่สำเร็จ"
      );
    }
    showToast(
      `เพิ่มสต็อก "${existing.name}" (+${addQty} ใบ · รวม ${nextStock} ใบ) โดย ${payload.addedBy}`,
      "move_to_inbox"
    );
  };

  const handleReceiveStockBatch = (payload: StockInBatchPayload) => {
    const cleanRecordedBy = (payload.recordedBy || "").trim().slice(0, 80);
    if (!cleanRecordedBy) {
      showToast("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนบันทึก", "error");
      return;
    }
    const canRecordCost = role === "owner";
    const validItems = payload.items
      .filter(
        (item) =>
          item.sku.trim().length > 0 &&
          Number.isFinite(item.quantity) &&
          item.quantity >= 0 &&
          (item.unitCostThb === undefined ||
            (Number.isFinite(item.unitCostThb) && item.unitCostThb >= 0))
      )
      .map((item) => ({
        ...item,
        unitCostThb: canRecordCost ? item.unitCostThb : undefined,
      }));
    if (validItems.length === 0) return;

    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(payload.date)
      ? payload.date
      : getTodayIso();
    const cleanBillNumber = payload.billNumber.trim().slice(0, 64);

    // 1. Auto-register any newly used categories so filters & cloud workspace stay in sync
    const incomingCategories = Array.from(
      new Set(
        validItems
          .map((item) => item.category.trim().slice(0, 80))
          .filter(Boolean)
      )
    );
    const missingCategories = incomingCategories.filter(
      (cat) => !categories.includes(cat)
    );
    if (missingCategories.length > 0) {
      const nextCategories = [...categories, ...missingCategories].slice(0, 40);
      setCategories(nextCategories);
      if (cloudUser) {
        runCloudWrite(
          updateWorkspaceSettings(cloudUser.uid, { categories: nextCategories })
        );
      }
    }

    // 2. Group incoming rows by explicit targetProductId (for duplicate-SKU selection) or normalized SKU
    const normalizeSkuKey = (sku: string) =>
      sku.trim().replace(/#/g, "").toLowerCase();
    const groupedEntries = new Map<
      string,
      { targetProductId?: string; forceCreateNew?: boolean; items: typeof validItems }
    >();
    validItems.forEach((item, idx) => {
      const groupKey = item.targetProductId
        ? `id:${item.targetProductId}`
        : item.forceCreateNew
          ? `new:${normalizeSkuKey(item.sku)}:${idx}`
          : `sku:${normalizeSkuKey(item.sku)}`;
      const existingGroup = groupedEntries.get(groupKey);
      if (existingGroup) {
        existingGroup.items.push(item);
      } else {
        groupedEntries.set(groupKey, {
          targetProductId: item.targetProductId,
          forceCreateNew: item.forceCreateNew,
          items: [item],
        });
      }
    });

    const existingById = new Map<string, ProductItem>();
    const existingBySku = new Map<string, ProductItem>();
    for (const prod of products) {
      existingById.set(prod.id, prod);
      const skuKey = normalizeSkuKey(prod.sku);
      if (skuKey && !existingBySku.has(skuKey)) {
        existingBySku.set(skuKey, prod);
      }
    }

    const updatedProductsMap = new Map<string, ProductItem>();
    const newlyCreatedProducts: ProductItem[] = [];
    let totalAddedUnits = 0;
    let totalBatchCostThb = 0;
    const summarySegments: string[] = [];

    for (const [, groupMeta] of groupedEntries.entries()) {
      const groupItems = groupMeta.items;
      const addedQtyForSku = groupItems.reduce(
        (sum, it) => sum + Math.round(it.quantity),
        0
      );
      const hasExplicitCostForSku =
        canRecordCost && groupItems.some((it) => it.unitCostThb !== undefined);
      const addedCostForSku = groupItems.reduce(
        (sum, it) => sum + Math.round(it.quantity) * (it.unitCostThb ?? 0),
        0
      );
      totalAddedUnits += addedQtyForSku;
      if (hasExplicitCostForSku) {
        totalBatchCostThb += addedCostForSku;
      }

      const existing = groupMeta.forceCreateNew
        ? undefined
        : groupMeta.targetProductId
          ? existingById.get(groupMeta.targetProductId)
          : existingBySku.get(normalizeSkuKey(groupItems[0].sku));

      if (existing) {
        const mergedColors = (existing.colors ?? []).map((c) => ({ ...c }));
        for (const item of groupItems) {
          const colorLabel = item.colorName.trim();
          const qty = Math.round(item.quantity);
          if (colorLabel && qty > 0) {
            const colorIdx = mergedColors.findIndex(
              (c) => c.name.trim().toLowerCase() === colorLabel.toLowerCase()
            );
            if (colorIdx >= 0) {
              mergedColors[colorIdx] = {
                ...mergedColors[colorIdx],
                stock: (mergedColors[colorIdx].stock ?? 0) + qty,
              };
            } else if (mergedColors.length < 20) {
              mergedColors.push({
                name: colorLabel.slice(0, 40),
                hex: item.colorHex || "#94A3B8",
                stock: qty,
              });
            }
          }
          summarySegments.push(
            `${existing.sku}${colorLabel ? `(${colorLabel})` : ""} x${qty}`
          );
        }

        const nextStock = Math.min(1000000, existing.stock + addedQtyForSku);
        // Preserve existing landedCostThb if cost was omitted (e.g. staff mode)
        const nextLandedCost =
          hasExplicitCostForSku && nextStock > 0
            ? Math.min(
                10000000,
                Number(
                  (
                    (existing.stock * existing.landedCostThb + addedCostForSku) /
                    nextStock
                  ).toFixed(2)
                )
              )
            : existing.landedCostThb;
        const firstPositiveSell =
          groupItems.find((it) => it.sellPriceThb > 0)?.sellPriceThb ?? 0;
        const nextSellPrice =
          firstPositiveSell > 0
            ? Math.min(10000000, Number(firstPositiveSell.toFixed(2)))
            : existing.sellPriceThb;

        const updatedProduct: ProductItem = {
          ...existing,
          stock: nextStock,
          landedCostThb: nextLandedCost,
          sellPriceThb: nextSellPrice,
          ...(mergedColors.length > 0 ? { colors: mergedColors } : {}),
          updatedAt: "รับเข้าเมื่อสักครู่",
        };
        updatedProductsMap.set(existing.id, updatedProduct);

        if (cloudUser) {
          runCloudWrite(
            updateProductDoc(cloudUser.uid, existing.id, {
              stock: updatedProduct.stock,
              landedCostThb: updatedProduct.landedCostThb,
              sellPriceThb: updatedProduct.sellPriceThb,
              ...(updatedProduct.colors
                ? { colors: updatedProduct.colors }
                : {}),
              updatedAtLabel: "รับเข้าเมื่อสักครู่",
            }),
            "อัปเดตสต็อกรับเข้าบนคลาวด์ไม่สำเร็จ"
          );
        }
      } else {
        const firstItem = groupItems[0];
        const cleanSku = firstItem.sku.trim().slice(0, 64);
        const cleanName = (
          firstItem.name.trim() || `${firstItem.category.trim()} ${cleanSku}`
        ).slice(0, 160);
        const cleanCategory = (
          firstItem.category.trim() ||
          categories[0] ||
          "กระเป๋าแฟชั่น"
        ).slice(0, 80);

        const colorMap = new Map<
          string,
          { name: string; hex: string; stock: number }
        >();
        for (const item of groupItems) {
          const colorLabel = item.colorName.trim();
          const qty = Math.round(item.quantity);
          if (colorLabel && qty > 0) {
            const key = colorLabel.toLowerCase();
            const existingColor = colorMap.get(key);
            if (existingColor) {
              existingColor.stock += qty;
            } else if (colorMap.size < 20) {
              colorMap.set(key, {
                name: colorLabel.slice(0, 40),
                hex: item.colorHex || "#94A3B8",
                stock: qty,
              });
            }
          }
          summarySegments.push(
            `${cleanSku}${colorLabel ? `(${colorLabel})` : ""} x${qty}`
          );
        }

        const nextStock = Math.min(1000000, addedQtyForSku);
        const firstExplicitCost =
          groupItems.find((it) => it.unitCostThb !== undefined)?.unitCostThb ??
          0;
        const avgUnitCost =
          hasExplicitCostForSku && nextStock > 0
            ? Math.min(
                10000000,
                Number((addedCostForSku / nextStock).toFixed(2))
              )
            : Math.min(10000000, Number(firstExplicitCost.toFixed(2)));
        const firstPositiveSell =
          groupItems.find((it) => it.sellPriceThb > 0)?.sellPriceThb ?? 0;
        const nextSellPrice = Math.min(
          10000000,
          Number(
            (firstPositiveSell > 0
              ? firstPositiveSell
              : Math.round(avgUnitCost * 2)
            ).toFixed(2)
          )
        );
        const newId = makeId("prod");
        const newProductBody: Omit<ProductItem, "id" | "updatedAt"> = {
          name: cleanName,
          sku: cleanSku,
          origin: "th",
          category: cleanCategory,
          stock: nextStock,
          lowThreshold: Math.max(5, Math.min(20, Math.round(nextStock * 0.2))),
          landedCostThb: avgUnitCost,
          sellPriceThb: nextSellPrice,
          imageUrl: "",
          addedBy: cleanRecordedBy,
          ...(colorMap.size > 0
            ? { colors: Array.from(colorMap.values()) }
            : {}),
        };
        const createdProduct: ProductItem = {
          ...newProductBody,
          id: newId,
          updatedAt: "รับเข้าเมื่อสักครู่",
          createdAtMillis: Date.now() + newlyCreatedProducts.length,
        };
        newlyCreatedProducts.push(createdProduct);

        if (cloudUser) {
          runCloudWrite(
            createProductDoc(cloudUser.uid, newId, newProductBody),
            "บันทึกสินค้าใหม่ลงคลาวด์ไม่สำเร็จ"
          );
        }
      }
    }

    setProducts((prev) => [
      ...newlyCreatedProducts,
      ...prev.map((p) => updatedProductsMap.get(p.id) ?? p),
    ]);
    if (newlyCreatedProducts.length > 0) {
      const createdCats = Array.from(
        new Set(newlyCreatedProducts.map((p) => p.category))
      );
      setLastAddedProductSignal((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        categories: createdCats,
      }));
    }

    // 3. Always create a Stock-In History record (so both Owner & Staff can audit what came in, when, and under which bill number)
    const nowTime = new Date();
    const receivedAtLabel = `${nowTime.toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
    })} น.`;
    const fallbackBillNumber = `IN-${cleanDate.replace(/-/g, "")}-${String(
      nowTime.getHours()
    ).padStart(2, "0")}${String(nowTime.getMinutes()).padStart(2, "0")}`;
    const finalBillNumber = cleanBillNumber || fallbackBillNumber;
    const roundedTotalCost = canRecordCost
      ? Math.min(100000000, Number(totalBatchCostThb.toFixed(2)))
      : 0;

    const historyItems: StockInRecordItem[] = validItems
      .slice(0, 100)
      .map((item) => {
        const cleanSku = item.sku.trim().slice(0, 64);
        const existingProd = item.forceCreateNew
          ? undefined
          : item.targetProductId
            ? existingById.get(item.targetProductId)
            : existingBySku.get(normalizeSkuKey(cleanSku));
        const resolvedName = (
          item.name.trim() ||
          existingProd?.name ||
          `${item.category.trim() || "สินค้า"} ${cleanSku}`
        ).slice(0, 160);
        const resolvedCategory = (
          item.category.trim() ||
          existingProd?.category ||
          categories[0] ||
          "ทั่วไป"
        ).slice(0, 80);
        const resolvedSellPrice =
          item.sellPriceThb > 0
            ? Number(item.sellPriceThb.toFixed(2))
            : existingProd?.sellPriceThb ?? 0;

        return {
          sku: cleanSku,
          name: resolvedName,
          category: resolvedCategory,
          ...(item.colorName.trim()
            ? { colorName: item.colorName.trim().slice(0, 40) }
            : {}),
          ...(item.colorHex ? { colorHex: item.colorHex.slice(0, 16) } : {}),
          quantity: Math.round(item.quantity),
          ...(canRecordCost && item.unitCostThb !== undefined
            ? { unitCostThb: Number(item.unitCostThb.toFixed(2)) }
            : {}),
          sellPriceThb: resolvedSellPrice,
        };
      });

    const stockInRecordId = makeId("sti");
    const stockInRecordBody: Omit<StockInRecord, "id" | "createdAtMillis"> = {
      date: cleanDate,
      receivedAtLabel,
      billNumber: finalBillNumber,
      paymentMethod: payload.paymentMethod,
      totalUnits: totalAddedUnits,
      skuCount: Math.max(1, groupedEntries.size),
      ...(canRecordCost && roundedTotalCost > 0
        ? { totalCostThb: roundedTotalCost }
        : {}),
      recordedBy: cleanRecordedBy,
      ...(payload.receiptImageUrl
        ? { receiptImageUrl: payload.receiptImageUrl }
        : {}),
      items: historyItems,
    };
    const createdStockInRecord: StockInRecord = {
      id: stockInRecordId,
      createdAtMillis: nowTime.getTime(),
      ...stockInRecordBody,
    };
    setStockInRecords((prev) => [createdStockInRecord, ...prev]);
    if (cloudUser) {
      runCloudWrite(
        createStockInRecordDoc(
          cloudUser.uid,
          stockInRecordId,
          stockInRecordBody
        ),
        "บันทึกประวัติการรับเข้าสต็อกขึ้นคลาวด์ไม่สำเร็จ"
      );
    }

    // Shared notification stays free of purchase cost figures so staff mode never sees cost
    pushNotification(
      "รับสินค้าเข้าสต็อกเรียบร้อย",
      `บิล ${finalBillNumber} · เพิ่ม ${totalAddedUnits.toLocaleString()} ชิ้น (${groupedEntries.size} รุ่น) โดย ${cleanRecordedBy}`,
      "stock"
    );

    triggerAlertSound("important_change");
    showToast(
      `รับสินค้าเข้าคลัง +${totalAddedUnits.toLocaleString()} ชิ้น (บิล ${finalBillNumber}) บันทึกประวัติเรียบร้อยแล้ว`,
      "move_to_inbox"
    );
  };

  const handleUpdateStockInRecord = (
    recordId: string,
    patch: {
      date: string;
      billNumber: string;
      paymentMethod: AccountingPaymentMethod;
      recordedBy: string;
      totalCostThb?: number;
      receiptImageUrl?: string;
    }
  ) => {
    if (role !== "owner") {
      showToast("เฉพาะเจ้าของร้านเท่านั้นที่แก้ไขประวัติการรับเข้าได้", "lock");
      return;
    }
    setStockInRecords((prev) =>
      prev.map((r) =>
        r.id === recordId
          ? {
              ...r,
              date: patch.date,
              billNumber: patch.billNumber,
              paymentMethod: patch.paymentMethod,
              recordedBy: patch.recordedBy,
              totalCostThb: patch.totalCostThb,
              receiptImageUrl: patch.receiptImageUrl || undefined,
            }
          : r
      )
    );
    if (cloudUser) {
      runCloudWrite(
        updateStockInRecordDoc(cloudUser.uid, recordId, patch),
        "แก้ไขประวัติการรับเข้าบนคลาวด์ไม่สำเร็จ"
      );
    }
    showToast(`บันทึกการแก้ไขบิล ${patch.billNumber} เรียบร้อยแล้ว`, "save");
  };

  const handleDeleteStockInRecord = (recordId: string) => {
    if (role !== "owner") {
      showToast("เฉพาะเจ้าของร้านเท่านั้นที่ลบประวัติการรับเข้าได้", "lock");
      return;
    }
    setStockInRecords((prev) => prev.filter((r) => r.id !== recordId));
    if (cloudUser) {
      runCloudWrite(
        deleteStockInRecordDoc(cloudUser.uid, recordId),
        "ลบประวัติการรับเข้าบนคลาวด์ไม่สำเร็จ"
      );
    }
    showToast("ลบรายการประวัติการรับเข้าสต็อกแล้ว", "delete");
  };

  const handleAddCategory = (categoryName: string) => {
    const cleanName = categoryName.trim().slice(0, 80);
    if (!cleanName || categories.includes(cleanName)) return;
    const nextCategories = [...categories, cleanName].slice(0, 40);
    setCategories(nextCategories);
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, { categories: nextCategories })
      );
    }
    showToast(`เพิ่มหมวดหมู่ "${cleanName}" แล้ว`, "category");
  };

  const handleRenameCategory = (oldName: string, newName: string) => {
    const cleanOld = oldName.trim();
    const cleanNew = newName.trim().slice(0, 80);
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return;

    const existsNew = categories.includes(cleanNew);
    const nextCategories = existsNew
      ? categories.filter((c) => c !== cleanOld)
      : categories.includes(cleanOld)
        ? categories.map((c) => (c === cleanOld ? cleanNew : c))
        : [...categories, cleanNew].slice(0, 40);

    const affected = products.filter((p) => productHasCategory(p, cleanOld));

    const renameOnProduct = (p: ProductItem): ProductItem => {
      const nextPrimary = p.category.trim() === cleanOld ? cleanNew : p.category;
      const mappedExtras = (p.extraCategories ?? []).map((c) =>
        c.trim() === cleanOld ? cleanNew : c
      );
      const nextExtras = sanitizeExtraCategories(nextPrimary, mappedExtras);
      return {
        ...p,
        category: nextPrimary,
        extraCategories: nextExtras.length > 0 ? nextExtras : undefined,
        updatedAt: "เมื่อสักครู่",
      };
    };

    setCategories(nextCategories);
    if (affected.length > 0) {
      setProducts((prev) =>
        prev.map((p) => (productHasCategory(p, cleanOld) ? renameOnProduct(p) : p))
      );
      setEditingProduct((prev) =>
        prev && productHasCategory(prev, cleanOld) ? renameOnProduct(prev) : prev
      );
    }

    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, { categories: nextCategories }),
        "อัปเดตชื่อหมวดหมู่บนคลาวด์ไม่สำเร็จ"
      );
      affected.forEach((prod) => {
        const updatedProd = renameOnProduct(prod);
        runCloudWrite(
          updateProductDoc(cloudUser.uid, prod.id, {
            category: updatedProd.category,
            extraCategories: updatedProd.extraCategories ?? [],
            updatedAtLabel: "เมื่อสักครู่",
          }),
          "อัปเดตหมวดหมู่สินค้าบนคลาวด์ไม่สำเร็จ"
        );
      });
    }

    showToast(
      existsNew
        ? `รวมหมวด "${cleanOld}" เข้ากับ "${cleanNew}" (${affected.length} รายการ) แล้ว`
        : `เปลี่ยนชื่อหมวด "${cleanOld}" เป็น "${cleanNew}" แล้ว`,
      "edit"
    );
  };

  const handleMoveProductsCategory = (
    productIds: string[],
    targetCategory: string
  ) => {
    const cleanTarget = targetCategory.trim().slice(0, 80);
    if (!cleanTarget || productIds.length === 0) return;

    const idSet = new Set(productIds);
    const affected = products.filter(
      (p) => idSet.has(p.id) && p.category.trim() !== cleanTarget
    );

    if (!categories.includes(cleanTarget)) {
      const nextCategories = [...categories, cleanTarget].slice(0, 40);
      setCategories(nextCategories);
      if (cloudUser) {
        runCloudWrite(
          updateWorkspaceSettings(cloudUser.uid, { categories: nextCategories })
        );
      }
    }

    if (affected.length === 0) {
      showToast(`สินค้าอยู่ในหมวด "${cleanTarget}" อยู่แล้ว`, "info");
      return;
    }

    const moveOnProduct = (p: ProductItem): ProductItem => {
      const nextExtras = sanitizeExtraCategories(cleanTarget, p.extraCategories);
      return {
        ...p,
        category: cleanTarget,
        extraCategories: nextExtras.length > 0 ? nextExtras : undefined,
        updatedAt: "เมื่อสักครู่",
      };
    };

    setProducts((prev) =>
      prev.map((p) => (idSet.has(p.id) ? moveOnProduct(p) : p))
    );
    setEditingProduct((prev) =>
      prev && idSet.has(prev.id) ? moveOnProduct(prev) : prev
    );

    affected.forEach((prod) => {
      if (cloudUser) {
        const nextExtras = sanitizeExtraCategories(
          cleanTarget,
          prod.extraCategories
        );
        runCloudWrite(
          updateProductDoc(cloudUser.uid, prod.id, {
            category: cleanTarget,
            extraCategories: nextExtras,
            updatedAtLabel: "เมื่อสักครู่",
          }),
          "ย้ายหมวดหมู่สินค้าบนคลาวด์ไม่สำเร็จ"
        );
      }
    });

    showToast(
      affected.length === 1
        ? `ย้าย "${affected[0].name}" ไปหมวด "${cleanTarget}" แล้ว`
        : `ย้ายสินค้า ${affected.length} รายการ ไปหมวด "${cleanTarget}" แล้ว`,
      "drive_file_move"
    );
  };

  const recordLowStockAlert = (items: ProductItem[]) => {
    if (items.length === 0) return;
    triggerAlertSound("urgent_alert");
    pushNotification(
      "แจ้งเตือนสินค้าใกล้หมด",
      items
        .map((p) => `${p.name} เหลือ ${p.stock}/${p.lowThreshold} ชิ้น`)
        .join(", "),
      "stock"
    );
  };

  const syncOrdersWithUpdatedProduct = (
    updatedProduct: ProductItem,
    previousSku?: string
  ) => {
    const nextSkuLower = updatedProduct.sku.trim().toLowerCase();
    const prevSkuLower = (previousSku || "").trim().toLowerCase();
    const updatedOrdersToPersist: {
      id: string;
      items: OrderItem[];
      totalThb: number;
      shareToken?: string;
      order: Order;
    }[] = [];

    setOrders((prev) =>
      prev.map((ord) => {
        const isActiveOrder = ord.status !== "shipped";
        let changed = false;
        const nextItems = ord.items.map((it) => {
          const itSkuLower = it.sku.trim().toLowerCase();
          const matchedById = it.productId === updatedProduct.id;
          const matchedBySku =
            Boolean(itSkuLower) &&
            (itSkuLower === nextSkuLower ||
              (Boolean(prevSkuLower) && itSkuLower === prevSkuLower));
          const matchedByHelper =
            !matchedById &&
            !matchedBySku &&
            Boolean(findMatchingProductForOrderItem(it, [updatedProduct]));

          if (!matchedById && !matchedBySku && !matchedByHelper) {
            return it;
          }

          const resolved = resolveOrderItemImage(it, [updatedProduct]);
          const nextImageUrl = resolved.src;
          const nextProductId = updatedProduct.id;
          const nextSku = updatedProduct.sku.trim() || it.sku;
          const nextName = updatedProduct.name.trim() || it.name;
          const nextPrice =
            isActiveOrder && Number.isFinite(updatedProduct.sellPriceThb)
              ? updatedProduct.sellPriceThb
              : it.unitPriceThb;

          if (
            nextImageUrl !== it.imageUrl ||
            nextProductId !== it.productId ||
            nextSku !== it.sku ||
            nextName !== it.name ||
            nextPrice !== it.unitPriceThb
          ) {
            changed = true;
            return {
              ...it,
              productId: nextProductId,
              sku: nextSku,
              name: nextName,
              unitPriceThb: nextPrice,
              ...(nextImageUrl ? { imageUrl: nextImageUrl } : {}),
            };
          }
          return it;
        });

        if (!changed) return ord;
        const nextTotalThb = isActiveOrder
          ? Number(
              nextItems
                .reduce((sum, item) => sum + item.quantity * item.unitPriceThb, 0)
                .toFixed(2)
            )
          : ord.totalThb;
        const nextOrder = { ...ord, items: nextItems, totalThb: nextTotalThb };
        updatedOrdersToPersist.push({
          id: ord.id,
          items: nextItems,
          totalThb: nextTotalThb,
          shareToken: ord.shareToken,
          order: nextOrder,
        });
        return nextOrder;
      })
    );

    updatedOrdersToPersist.forEach(
      ({ id, items, totalThb, shareToken, order: updatedOrd }) => {
        if (cloudUser) {
          runCloudWrite(updateOrderItemsDoc(cloudUser.uid, id, items, totalThb));
        }
        if (isValidShareToken(shareToken)) {
          void syncPublicOrderShare(updatedOrd, shareToken);
        }
      }
    );
  };

  const handleUpdateProductOwner = (
    updated: ProductItem,
    staffName?: string
  ) => {
    const previous = products.find((p) => p.id === updated.id);
    const shouldClearRestock = updated.stock >= updated.lowThreshold;
    const nextRestockStatus = shouldClearRestock
      ? undefined
      : updated.restockStatus ?? previous?.restockStatus;
    const cleanExtraCategories = sanitizeExtraCategories(
      updated.category,
      updated.extraCategories
    );
    const updatedItem: ProductItem = {
      ...(previous || updated),
      name: updated.name,
      sku: updated.sku,
      category: updated.category,
      extraCategories:
        cleanExtraCategories.length > 0 ? cleanExtraCategories : undefined,
      lowThreshold: updated.lowThreshold,
      stock: updated.stock,
      sellPriceThb: updated.sellPriceThb,
      landedCostThb: updated.landedCostThb,
      imageUrl: updated.imageUrl,
      ...(updated.colors !== undefined ? { colors: updated.colors } : {}),
      size: updated.size?.trim() || undefined,
      material: updated.material?.trim() || undefined,
      usageStyle: updated.usageStyle?.trim() || undefined,
      targetGender: updated.targetGender?.trim() || undefined,
      searchTags: updated.searchTags?.trim() || undefined,
      restockStatus: nextRestockStatus,
      updatedAt: "เมื่อสักครู่",
    };

    setProducts((prev) =>
      prev.map((p) => (p.id === updated.id ? updatedItem : p))
    );
    syncOrdersWithUpdatedProduct(updatedItem, previous?.sku);
    if (cloudUser) {
      runCloudWrite(
        updateProductDoc(cloudUser.uid, updated.id, {
          name: updatedItem.name,
          sku: updatedItem.sku,
          category: updatedItem.category,
          extraCategories: cleanExtraCategories,
          lowThreshold: updatedItem.lowThreshold,
          stock: updatedItem.stock,
          sellPriceThb: updatedItem.sellPriceThb,
          landedCostThb: updatedItem.landedCostThb,
          imageUrl: updatedItem.imageUrl ?? "",
          ...(updatedItem.colors !== undefined
            ? { colors: updatedItem.colors }
            : {}),
          size: updatedItem.size ?? "",
          material: updatedItem.material ?? "",
          usageStyle: updatedItem.usageStyle ?? "",
          targetGender: updatedItem.targetGender ?? "",
          searchTags: updatedItem.searchTags ?? "",
          restockStatus:
            nextRestockStatus === "waiting_restock" ||
            nextRestockStatus === "no_restock"
              ? nextRestockStatus
              : "",
          updatedAtLabel: "เมื่อสักครู่",
        }),
        "อัปเดตสินค้าบนคลาวด์ไม่สำเร็จ"
      );
    }
    const actorSuffix = staffName?.trim() ? ` (โดย ${staffName.trim()})` : "";
    showToast(
      `บันทึกการแก้ไขสินค้า "${updated.name}" เรียบร้อยแล้ว${actorSuffix}`,
      "save"
    );

    if (
      updatedItem.stock < updatedItem.lowThreshold &&
      (!previous || updatedItem.stock < previous.stock)
    ) {
      recordLowStockAlert([updatedItem]);
    }
  };

  const handleUpdateProductDetails = (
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
      | "size"
      | "material"
      | "usageStyle"
      | "targetGender"
      | "searchTags"
    >,
    staffName?: string
  ) => {
    const previous = products.find((p) => p.id === updated.id);
    const cleanExtraCategories = sanitizeExtraCategories(
      updated.category,
      updated.extraCategories
    );
    const patch = {
      name: updated.name,
      sku: updated.sku,
      category: updated.category,
      extraCategories:
        cleanExtraCategories.length > 0 ? cleanExtraCategories : undefined,
      sellPriceThb: updated.sellPriceThb,
      lowThreshold: updated.lowThreshold,
      imageUrl: updated.imageUrl,
      ...(updated.colors !== undefined ? { colors: updated.colors } : {}),
      size: updated.size?.trim() || undefined,
      material: updated.material?.trim() || undefined,
      usageStyle: updated.usageStyle?.trim() || undefined,
      targetGender: updated.targetGender?.trim() || undefined,
      searchTags: updated.searchTags?.trim() || undefined,
      updatedAt: "เมื่อสักครู่",
    };

    const mergedProduct: ProductItem | null = previous
      ? { ...previous, ...patch }
      : null;

    setProducts((prev) =>
      prev.map((p) => (p.id === updated.id ? { ...p, ...patch } : p))
    );
    if (mergedProduct) {
      syncOrdersWithUpdatedProduct(mergedProduct, previous?.sku);
    }
    setEditingProduct((prev) =>
      prev && prev.id === updated.id ? { ...prev, ...patch } : prev
    );
    if (cloudUser) {
      runCloudWrite(
        updateProductDoc(cloudUser.uid, updated.id, {
          name: updated.name,
          sku: updated.sku,
          category: updated.category,
          extraCategories: cleanExtraCategories,
          sellPriceThb: updated.sellPriceThb,
          lowThreshold: updated.lowThreshold,
          imageUrl: updated.imageUrl ?? "",
          ...(updated.colors !== undefined ? { colors: updated.colors } : {}),
          size: patch.size ?? "",
          material: patch.material ?? "",
          usageStyle: patch.usageStyle ?? "",
          targetGender: patch.targetGender ?? "",
          searchTags: patch.searchTags ?? "",
          updatedAtLabel: "เมื่อสักครู่",
        }),
        "อัปเดตข้อมูลสินค้าบนคลาวด์ไม่สำเร็จ"
      );
    }
    const actorSuffix = staffName?.trim() ? ` (โดย ${staffName.trim()})` : "";
    showToast(`อัปเดตข้อมูลสินค้า "${updated.name}" แล้ว${actorSuffix}`, "save");
  };

  const handleQuickSaveProductPhoto = async (
    productId: string,
    payload: { imageUrl?: string; colors?: ProductColorVariant[] }
  ): Promise<boolean> => {
    const previous = products.find((p) => p.id === productId);
    if (!previous) return false;
    const patch: Partial<ProductItem> = {
      updatedAt: "อัปเดตรูปเมื่อสักครู่",
      ...(payload.imageUrl !== undefined ? { imageUrl: payload.imageUrl } : {}),
      ...(payload.colors !== undefined ? { colors: payload.colors } : {}),
    };
    const mergedProduct: ProductItem = { ...previous, ...patch };
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? mergedProduct : p))
    );
    setEditingProduct((prev) =>
      prev && prev.id === productId ? { ...prev, ...patch } : prev
    );
    syncOrdersWithUpdatedProduct(mergedProduct, previous.sku);

    if (cloudUser) {
      try {
        await updateProductDoc(cloudUser.uid, productId, {
          ...(payload.imageUrl !== undefined
            ? { imageUrl: payload.imageUrl || "" }
            : {}),
          ...(payload.colors !== undefined ? { colors: payload.colors } : {}),
          updatedAtLabel: "อัปเดตรูปเมื่อสักครู่",
        });
        stampSynced();
      } catch (err) {
        console.error("Cloud quick photo save error:", err);
        if (isFirestoreOfflineError(err)) {
          showToast("บันทึกรูปไว้ในเครื่องชั่วคราว (ออฟไลน์)", "cloud_off");
          return true;
        }
        setProducts((prev) =>
          prev.map((p) => (p.id === productId ? previous : p))
        );
        setEditingProduct((prev) =>
          prev && prev.id === productId ? previous : prev
        );
        showToast(formatProductCloudWriteError(err), "error");
        return false;
      }
    }
    showToast("บันทึกรูปสินค้าลงคลังแล้ว", "cloud_done");
    return true;
  };

  const handleRequestStockChange = (
    product: ProductItem,
    requestedStock: number,
    reason: string,
    requestedColors?: StockApprovalColorChange[],
    requestedBy?: string
  ): StockApprovalRequest => {
    const cleanRequestedBy =
      requestedBy?.trim().slice(0, 80) || "พนักงานหน้าร้าน";
    const cleanRequestedColors =
      Array.isArray(requestedColors) && requestedColors.length > 0
        ? requestedColors.slice(0, 20).map((c) => ({
            name: c.name.trim().slice(0, 40),
            hex: (c.hex || "#94A3B8").trim().slice(0, 16),
            currentStock: Math.max(0, Math.round(Number(c.currentStock) || 0)),
            requestedStock: Math.max(0, Math.round(Number(c.requestedStock) || 0)),
          }))
        : undefined;
    // Always enforce total stock strictly equals sum of bag colors when colors exist
    const finalRequestedStock = cleanRequestedColors
      ? cleanRequestedColors.reduce((sum, c) => sum + c.requestedStock, 0)
      : Math.max(0, Math.round(Number(requestedStock) || 0));

    const req: StockApprovalRequest = {
      id: `REQ-${Date.now().toString().slice(-5)}`,
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      requestedBy: cleanRequestedBy,
      currentStock: product.stock,
      requestedStock: finalRequestedStock,
      ...(cleanRequestedColors ? { requestedColors: cleanRequestedColors } : {}),
      reason,
      createdAt: new Date().toLocaleTimeString("th-TH", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      status: "pending",
    };
    setApprovals((prev) => [req, ...prev]);

    const changedColorText = cleanRequestedColors
      ? cleanRequestedColors
          .filter((c) => c.requestedStock !== c.currentStock)
          .slice(0, 3)
          .map((c) => `${c.name} ${c.currentStock}→${c.requestedStock}`)
          .join(", ")
      : "";
    const notiDetail = changedColorText
      ? `${product.name} (${product.sku}): ${changedColorText} · รวม ${finalRequestedStock} ใบ · โดย ${cleanRequestedBy}`
      : `${product.name} (${product.sku}): ขอปรับ ${product.stock} → ${finalRequestedStock} ใบ · โดย ${cleanRequestedBy}`;

    pushNotification(
      "คำขออนุญาตแก้ไขสต็อก",
      notiDetail,
      "approval"
    );
    if (cloudUser) {
      runCloudWrite(
        createApprovalDoc(cloudUser.uid, req),
        "บันทึกคำขออนุมัติลงคลาวด์ไม่สำเร็จ"
      );
    }
    showToast(
      `ส่งคำขออนุญาตไปที่เจ้าของร้านแล้ว (โดย ${cleanRequestedBy})`,
      "send"
    );
    triggerAlertSound("urgent_alert");
    return req;
  };

  const handleApproveStockRequest = (reqId: string, approve: boolean) => {
    const target = approvals.find((r) => r.id === reqId);
    if (!target) return;

    const nextStatus = approve ? "approved" : "rejected";
    setApprovals((prev) =>
      prev.map((r) => (r.id === reqId ? { ...r, status: nextStatus } : r))
    );
    if (cloudUser) {
      runCloudWrite(resolveApprovalDoc(cloudUser.uid, reqId, nextStatus));
    }

    if (approve) {
      const targetProduct = products.find((p) => p.id === target.productId);
      let updatedProduct: ProductItem | null = null;
      let nextColorsForCloud: ProductItem["colors"] | undefined;
      let finalApprovedStock = target.requestedStock;

      if (targetProduct) {
        if (target.requestedColors && target.requestedColors.length > 0) {
          const existingColors = targetProduct.colors ?? [];
          const existingByLower = new Map(
            existingColors.map((c) => [c.name.trim().toLowerCase(), c])
          );
          const mergedColors = target.requestedColors.map((rc) => {
            const matched = existingByLower.get(rc.name.trim().toLowerCase());
            return {
              ...(matched ?? {}),
              name: matched?.name || rc.name,
              hex: matched?.hex || rc.hex || "#94A3B8",
              stock: Math.max(0, Math.round(rc.requestedStock)),
            };
          });
          // Recompute total stock strictly as the sum of all bag colors
          finalApprovedStock = mergedColors.reduce(
            (sum, c) => sum + Math.max(0, c.stock ?? 0),
            0
          );
          nextColorsForCloud = mergedColors;
          updatedProduct = {
            ...targetProduct,
            stock: finalApprovedStock,
            colors: mergedColors,
            updatedAt: "เมื่อสักครู่",
          };
        } else {
          updatedProduct = {
            ...targetProduct,
            stock: target.requestedStock,
            updatedAt: "เมื่อสักครู่",
          };
        }
      }

      if (updatedProduct) {
        const appliedProduct = updatedProduct;
        setProducts((prev) =>
          prev.map((p) => (p.id === target.productId ? appliedProduct : p))
        );
      }


      if (cloudUser && targetProduct) {
        runCloudWrite(
          updateProductDoc(cloudUser.uid, targetProduct.id, {
            stock: finalApprovedStock,
            ...(nextColorsForCloud !== undefined
              ? { colors: nextColorsForCloud }
              : {}),
            updatedAtLabel: "เมื่อสักครู่",
          })
        );
      }
      triggerAlertSound("important_change");
      showToast(
        `อนุมัติปรับสต็อก ${target.sku} เป็น ${finalApprovedStock} ใบแล้ว`,
        "check_circle"
      );

      if (
        updatedProduct &&
        targetProduct &&
        updatedProduct.stock < updatedProduct.lowThreshold &&
        updatedProduct.stock < targetProduct.stock
      ) {
        recordLowStockAlert([updatedProduct]);
      }
    } else {
      triggerAlertSound("important_change");
      showToast(`ปฏิเสธคำขอปรับสต็อก ${target.sku} แล้ว`, "cancel");
    }
  };

  const applyStockDeltaToProduct = (
    product: ProductItem,
    deltaQty: number,
    colorName: string | undefined,
    updatedAtLabel: string
  ): {
    updated: ProductItem;
    cloudPatch: {
      stock: number;
      colors?: ProductItem["colors"];
      updatedAtLabel: string;
    };
  } => {
    const cleanColorLower = (colorName || "").trim().toLowerCase();
    if (
      product.colors &&
      product.colors.length > 0 &&
      cleanColorLower.length > 0
    ) {
      let matched = false;
      const nextColors = product.colors.map((c) => {
        if (!matched && c.name.trim().toLowerCase() === cleanColorLower) {
          matched = true;
          return {
            ...c,
            stock: Math.max(0, Math.round((c.stock ?? 0) + deltaQty)),
          };
        }
        return c;
      });
      if (matched) {
        const nextTotal = nextColors.reduce(
          (sum, c) => sum + Math.max(0, c.stock ?? 0),
          0
        );
        return {
          updated: {
            ...product,
            stock: nextTotal,
            colors: nextColors,
            updatedAt: updatedAtLabel,
          },
          cloudPatch: {
            stock: nextTotal,
            colors: nextColors,
            updatedAtLabel,
          },
        };
      }
    }
    const nextStock = Math.max(0, Math.round(product.stock + deltaQty));
    return {
      updated: {
        ...product,
        stock: nextStock,
        updatedAt: updatedAtLabel,
      },
      cloudPatch: {
        stock: nextStock,
        updatedAtLabel,
      },
    };
  };

  const handleSubmitOrderChangeRequest = (
    payload: OrderChangeRequestSubmission
  ) => {
    const nowLabel = new Date().toLocaleString("th-TH", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    const req: OrderChangeRequest = {
      id: makeId("ochg"),
      orderId: payload.orderId,
      customerName: payload.customerName,
      type: payload.type,
      status: "pending",
      reason: payload.reason,
      requestedBy: payload.requestedBy,
      createdAt: nowLabel,
      items: payload.items,
      ...(payload.replacementProductId
        ? {
            replacementProductId: payload.replacementProductId,
            replacementProductName: payload.replacementProductName,
            replacementSku: payload.replacementSku,
            replacementColorName: payload.replacementColorName,
            replacementColorHex: payload.replacementColorHex,
            replacementUnitPriceThb: payload.replacementUnitPriceThb,
            replacementImageUrl: payload.replacementImageUrl,
          }
        : {}),
    };

    setOrderChangeRequests((prev) => [req, ...prev]);
    setOrderChangeModalTarget(null);

    if (cloudUser) {
      runCloudWrite(
        createOrderChangeRequestDoc(cloudUser.uid, req),
        "ส่งคำขอเปลี่ยน/คืนสินค้าขึ้นคลาวด์ไม่สำเร็จ"
      );
    }

    const typeTitle =
      req.type === "return"
        ? "คำขอคืนสินค้าเข้าคลัง"
        : req.type === "exchange_different"
          ? "คำขอเปลี่ยนรหัสสินค้าในบิล"
          : "คำขอเปลี่ยนสินค้า (รหัสเดิม)";

    pushNotification(
      `${typeTitle} #${req.orderId}`,
      `${req.customerName} · แจ้งโดย ${req.requestedBy} · เหตุผล: ${req.reason}`,
      "approval"
    );
    triggerAlertSound("urgent_alert");
    showToast(`ส่ง${typeTitle}ให้เจ้าของร้านอนุมัติแล้ว`, "approval");
  };

  const handleApproveOrderChangeRequest = (reqId: string, approve: boolean) => {
    if (role !== "owner") {
      showToast("เฉพาะเจ้าของร้านเท่านั้นที่อนุมัติคำขอเปลี่ยน/คืนสินค้าได้", "lock");
      return;
    }
    const target = orderChangeRequests.find((r) => r.id === reqId);
    if (!target || target.status !== "pending") return;

    const resolvedBy = ownerName || "เจ้าของร้าน";
    const resolvedAtLabel = new Date().toLocaleString("th-TH", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    const nextStatus = approve ? "approved" : "rejected";

    setOrderChangeRequests((prev) =>
      prev.map((r) =>
        r.id === reqId
          ? { ...r, status: nextStatus, resolvedBy, resolvedAtLabel }
          : r
      )
    );
    if (cloudUser) {
      runCloudWrite(
        resolveOrderChangeRequestDoc(
          cloudUser.uid,
          reqId,
          nextStatus,
          resolvedBy,
          resolvedAtLabel
        )
      );
    }

    if (!approve) {
      triggerAlertSound("important_change");
      showToast(`ปฏิเสธคำขอเปลี่ยน/คืนสินค้า #${target.orderId} แล้ว`, "cancel");
      return;
    }

    // Approved: apply business rules per request type
    if (target.type === "exchange_same") {
      triggerAlertSound("important_change");
      showToast(
        `อนุมัติเปลี่ยนสินค้าใบเดิม #${target.orderId} แล้ว — รอกรอกชื่อพนักงานเมื่อส่งเปลี่ยนเสร็จ`,
        "check_circle"
      );
      return;
    }

    const targetOrder = orders.find((o) => o.id === target.orderId);

    if (target.type === "exchange_different") {
      const resolveReplacement = (origReqItem: OrderChangeRequest["items"][number]) => {
        const usePerItem = Boolean(origReqItem.replacementProductId);
        const productId = usePerItem
          ? origReqItem.replacementProductId
          : target.replacementProductId;
        if (!productId) return null;
        return {
          productId,
          productName:
            (usePerItem
              ? origReqItem.replacementProductName
              : target.replacementProductName) || "สินค้าเปลี่ยน",
          sku:
            (usePerItem ? origReqItem.replacementSku : target.replacementSku) ||
            "",
          colorName: usePerItem
            ? origReqItem.replacementColorName
            : target.replacementColorName,
          colorHex: usePerItem
            ? origReqItem.replacementColorHex
            : target.replacementColorHex,
          unitPriceThb:
            typeof origReqItem.replacementUnitPriceThb === "number"
              ? origReqItem.replacementUnitPriceThb
              : typeof target.replacementUnitPriceThb === "number"
                ? target.replacementUnitPriceThb
                : origReqItem.unitPriceThb,
          imageUrl: usePerItem
            ? origReqItem.replacementImageUrl
            : target.replacementImageUrl,
        };
      };

      // 1) Update order bill for every exchanged item (preserving original indices to prevent shifting bugs)
      if (targetOrder && target.items.length > 0) {
        const indexedLines: Array<{ origIdx: number | null; item: OrderItem }> =
          targetOrder.items.map((item, idx) => ({ origIdx: idx, item }));
        let billModified = false;

        for (const origReqItem of target.items) {
          const rep = resolveReplacement(origReqItem);
          if (!rep) continue;
          billModified = true;

          let matchPos = indexedLines.findIndex(
            (l) =>
              l.origIdx === origReqItem.itemIndex &&
              l.item.productId === origReqItem.productId
          );
          if (matchPos < 0) {
            matchPos = indexedLines.findIndex(
              (l) =>
                l.origIdx !== null &&
                l.item.productId === origReqItem.productId &&
                (l.item.colorName || "") === (origReqItem.colorName || "")
            );
          }
          if (matchPos < 0) {
            matchPos = indexedLines.findIndex(
              (l) =>
                l.origIdx !== null &&
                l.item.productId === origReqItem.productId
            );
          }

          const replacementLine: OrderItem = {
            productId: rep.productId,
            name: rep.productName,
            sku: rep.sku,
            quantity: origReqItem.quantity,
            unitPriceThb: rep.unitPriceThb,
            picked: true,
            pickedQuantity: origReqItem.quantity,
            ...(rep.colorName ? { colorName: rep.colorName } : {}),
            ...(rep.colorHex ? { colorHex: rep.colorHex } : {}),
            ...(rep.imageUrl ? { imageUrl: rep.imageUrl } : {}),
          };

          if (matchPos >= 0) {
            const existingLine = indexedLines[matchPos].item;
            if (origReqItem.quantity >= existingLine.quantity) {
              indexedLines[matchPos] = { origIdx: null, item: replacementLine };
            } else {
              const remainQty = existingLine.quantity - origReqItem.quantity;
              indexedLines[matchPos] = {
                origIdx: indexedLines[matchPos].origIdx,
                item: {
                  ...existingLine,
                  quantity: remainQty,
                  pickedQuantity:
                    typeof existingLine.pickedQuantity === "number"
                      ? Math.min(existingLine.pickedQuantity, remainQty)
                      : undefined,
                },
              };
              indexedLines.splice(matchPos + 1, 0, {
                origIdx: null,
                item: replacementLine,
              });
            }
          } else {
            indexedLines.push({ origIdx: null, item: replacementLine });
          }
        }

        if (billModified) {
          const nextItems = indexedLines.map((l) => l.item);
          const nextTotalThb = Math.max(
            0,
            nextItems.reduce((sum, it) => {
              const activeQty = Math.max(
                0,
                it.quantity - Math.max(0, it.returnedQuantity ?? 0)
              );
              return sum + activeQty * it.unitPriceThb;
            }, 0)
          );

          const updatedOrder: Order = {
            ...targetOrder,
            items: nextItems,
            totalThb: nextTotalThb,
          };
          setOrders((prev) =>
            prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
          );
          if (cloudUser) {
            runCloudWrite(updateOrderDetailsDoc(cloudUser.uid, updatedOrder));
          }
          if (
            updatedOrder.shareToken &&
            isValidShareToken(updatedOrder.shareToken)
          ) {
            void syncPublicOrderShare(updatedOrder, updatedOrder.shareToken);
          }
        }
      }

      // 2) Adjust inventory stock for all exchanged items (+original back, -replacement out)
      const cloudUpdates = new Map<
        string,
        {
          stock: number;
          colors?: ProductItem["colors"];
          updatedAtLabel: string;
        }
      >();
      const nextProducts = [...products];

      for (const origReqItem of target.items) {
        const rep = resolveReplacement(origReqItem);
        const origIdx = nextProducts.findIndex(
          (p) => p.id === origReqItem.productId
        );
        if (origIdx >= 0) {
          const res = applyStockDeltaToProduct(
            nextProducts[origIdx],
            origReqItem.quantity,
            origReqItem.colorName,
            "เปลี่ยนสินค้า (คืนเข้าคลัง)"
          );
          nextProducts[origIdx] = res.updated;
          cloudUpdates.set(res.updated.id, res.cloudPatch);
        }

        if (rep) {
          const repIdx = nextProducts.findIndex((p) => p.id === rep.productId);
          if (repIdx >= 0) {
            const res = applyStockDeltaToProduct(
              nextProducts[repIdx],
              -origReqItem.quantity,
              rep.colorName,
              "เปลี่ยนสินค้า (ตัดสต็อกตัวใหม่)"
            );
            nextProducts[repIdx] = res.updated;
            cloudUpdates.set(res.updated.id, res.cloudPatch);
          }
        }
      }

      if (cloudUpdates.size > 0) {
        setProducts(nextProducts);
        if (cloudUser) {
          cloudUpdates.forEach((patch, prodId) => {
            runCloudWrite(updateProductDoc(cloudUser.uid, prodId, patch));
          });
        }
      }

      triggerAlertSound("important_change");
      showToast(
        `อนุมัติเปลี่ยนรหัสสินค้าในบิล #${target.orderId} (${target.items.length} รายการ) และปรับสต็อกแล้ว — รอส่งเปลี่ยนสินค้า`,
        "check_circle"
      );
      return;
    }

    if (target.type === "return") {
      // 1) Restock every returned item back into inventory
      const cloudUpdates = new Map<
        string,
        {
          stock: number;
          colors?: ProductItem["colors"];
          updatedAtLabel: string;
        }
      >();
      const nextProducts = [...products];
      for (const retItem of target.items) {
        const pIdx = nextProducts.findIndex((p) => p.id === retItem.productId);
        if (pIdx >= 0) {
          const res = applyStockDeltaToProduct(
            nextProducts[pIdx],
            retItem.quantity,
            retItem.colorName,
            "คืนสินค้าเข้าคลัง"
          );
          nextProducts[pIdx] = res.updated;
          cloudUpdates.set(res.updated.id, res.cloudPatch);
        }
      }

      if (cloudUpdates.size > 0) {
        setProducts(nextProducts);
        if (cloudUser) {
          cloudUpdates.forEach((patch, prodId) => {
            runCloudWrite(updateProductDoc(cloudUser.uid, prodId, patch));
          });
        }
      }

      // 2) Record returnedQuantity on order items & reduce order totalThb
      if (targetOrder) {
        const nextItems = targetOrder.items.map((it) => ({ ...it }));
        for (const retItem of target.items) {
          let matchIdx =
            retItem.itemIndex >= 0 &&
            retItem.itemIndex < nextItems.length &&
            nextItems[retItem.itemIndex].productId === retItem.productId
              ? retItem.itemIndex
              : nextItems.findIndex(
                  (it) =>
                    it.productId === retItem.productId &&
                    (it.colorName || "") === (retItem.colorName || "")
                );
          if (matchIdx < 0) {
            matchIdx = nextItems.findIndex(
              (it) => it.productId === retItem.productId
            );
          }
          if (matchIdx >= 0) {
            const prevReturned = Math.max(
              0,
              nextItems[matchIdx].returnedQuantity ?? 0
            );
            nextItems[matchIdx].returnedQuantity = Math.min(
              nextItems[matchIdx].quantity,
              prevReturned + retItem.quantity
            );
          }
        }

        const nextTotalThb = Math.max(
          0,
          nextItems.reduce((sum, it) => {
            const activeQty = Math.max(
              0,
              it.quantity - Math.max(0, it.returnedQuantity ?? 0)
            );
            return sum + activeQty * it.unitPriceThb;
          }, 0)
        );

        const updatedOrder: Order = {
          ...targetOrder,
          items: nextItems,
          totalThb: nextTotalThb,
        };
        setOrders((prev) =>
          prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
        );
        if (cloudUser) {
          runCloudWrite(updateOrderDetailsDoc(cloudUser.uid, updatedOrder));
        }
        if (
          updatedOrder.shareToken &&
          isValidShareToken(updatedOrder.shareToken)
        ) {
          void syncPublicOrderShare(updatedOrder, updatedOrder.shareToken);
        }
      }

      triggerAlertSound("important_change");
      showToast(
        `อนุมัติคืนสินค้า #${target.orderId} และเพิ่มสินค้าเข้าคลังอัตโนมัติแล้ว`,
        "inventory_2"
      );
    }
  };

  const handleCompleteExchangeDelivery = (reqId: string, staffName: string) => {
    const cleanStaff = staffName.trim();
    if (!cleanStaff) return;
    const deliveredAtLabel = new Date().toLocaleString("th-TH", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });

    setOrderChangeRequests((prev) =>
      prev.map((r) =>
        r.id === reqId
          ? {
              ...r,
              status: "completed",
              exchangeDeliveredBy: cleanStaff,
              exchangeDeliveredAtLabel: deliveredAtLabel,
            }
          : r
      )
    );
    if (cloudUser) {
      runCloudWrite(
        completeOrderExchangeDeliveryDoc(
          cloudUser.uid,
          reqId,
          cleanStaff,
          deliveredAtLabel
        )
      );
    }
    triggerAlertSound("important_change");
    showToast(`บันทึกส่งเปลี่ยนสินค้าเสร็จแล้ว (โดย ${cleanStaff})`, "check_circle");
  };

  const handleDeleteOrderChangeRequest = (reqId: string) => {
    if (role !== "owner") return;
    setOrderChangeRequests((prev) => prev.filter((r) => r.id !== reqId));
    if (cloudUser) {
      runCloudWrite(deleteOrderChangeRequestDoc(cloudUser.uid, reqId));
    }
    showToast("ลบประวัติคำขอเปลี่ยน/คืนสินค้าแล้ว", "delete");
  };

  const syncPublicOrderShare = async (order: Order, shareToken: string) => {
    if (!isValidShareToken(shareToken)) return;
    const enrichedOrder = enrichOrderWithProductImages(order, products);
    const publicShare = buildPublicOrderSharePayload(
      enrichedOrder,
      ownerName || "ร้านจง Dénew Bag Store",
      shareToken,
      cloudUser?.uid || "local"
    );
    setSyncingShareOrderId(order.id);
    try {
      if (cloudUser) {
        try {
          await upsertPublicOrderShareDoc(cloudUser.uid, publicShare);
          return;
        } catch {
          // Fallback to server route only if Firestore write fails
        }
      }
      let idToken: string | null = null;
      if (cloudUser) {
        try {
          idToken = await cloudUser.getIdToken();
        } catch {
          idToken = null;
        }
      }
      await publishPublicOrderShareToServer(publicShare, idToken);
    } finally {
      setSyncingShareOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const ensureShopToken = (): string => {
    if (isValidShareToken(shopToken)) return shopToken;
    const nextToken = generateShopToken();
    setShopToken(nextToken);
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, {
          shopToken: nextToken,
          shopEnabled,
        })
      );
    }
    return nextToken;
  };

  const computePublicShopSig = (payload: PublicShopCatalog): string =>
    JSON.stringify({
      shopToken: payload.shopToken,
      storeName: payload.storeName,
      enabled: payload.enabled,
      promptPayId: payload.promptPayId,
      promptPayName: payload.promptPayName,
      categories: payload.categories,
      products: payload.products.map((p) => [
        p.id,
        p.name,
        p.sku,
        p.category,
        p.stock,
        p.sellPriceThb,
        p.imageUrl || "",
        p.colors?.map((c) => `${c.name}:${c.stock ?? ""}:${c.imageUrl || ""}`).join("|") || "",
      ]),
    });

  const syncPublicShopNow = async (opts?: {
    token?: string;
    enabled?: boolean;
    force?: boolean;
  }): Promise<boolean> => {
    const activeUser = cloudUserRef.current;
    const activeToken = opts?.token || shopToken;
    const activeEnabled =
      typeof opts?.enabled === "boolean" ? opts.enabled : shopEnabled;
    if (!activeUser || !isValidShareToken(activeToken)) return false;
    if (!opts?.force && products.length === 0) return false;

    const payload = buildPublicShopPayload({
      shopToken: activeToken,
      ownerUid: activeUser.uid,
      storeName: ownerName || "ร้านจง Dénew Bag Store",
      enabled: activeEnabled,
      promptPayId,
      promptPayName,
      categories,
      products,
    });
    const sig = computePublicShopSig(payload);
    if (!opts?.force && sig === lastSyncedShopSigRef.current) return true;

    setIsSyncingPublicShop(true);
    try {
      const cloudOk = await upsertPublicShopDoc(activeUser.uid, payload).catch(
        () => false
      );
      if (cloudOk) {
        lastSyncedShopSigRef.current = sig;
        return true;
      }
      let idToken: string | null = null;
      try {
        idToken = await activeUser.getIdToken();
      } catch {
        idToken = null;
      }
      const serverOk = await syncPublicShopToServer(payload, idToken).catch(
        () => false
      );
      if (serverOk) {
        lastSyncedShopSigRef.current = sig;
      }
      return serverOk;
    } finally {
      setIsSyncingPublicShop(false);
    }
  };

  const handleOpenShareShopLink = () => {
    const activeToken = ensureShopToken();
    setShowShareShopLinkModal(true);
    void syncPublicShopNow({ token: activeToken, force: true });
  };

  const handleSyncCustomerShopLink = async () => {
    const activeToken = ensureShopToken();
    const ok = await syncPublicShopNow({ token: activeToken, force: true });
    setShowShareShopLinkModal(true);
    if (ok) {
      showToast(
        `เชื่อมข้อมูลสินค้า ${products.length.toLocaleString()} รายการไปที่ลิงก์ลูกค้าแล้ว`,
        "storefront"
      );
    } else {
      showToast(
        "ไม่สามารถเชื่อมข้อมูลไปที่ลิงก์ลูกค้าได้ กรุณาตรวจสอบอินเทอร์เน็ต",
        "cloud_off"
      );
    }
  };

  const handleClearAppCache = async () => {
    try {
      const uid = cloudUserRef.current?.uid;
      if (uid) {
        try {
          window.localStorage.removeItem(getAccountStorageKey(uid));
        } catch {
          // ignore
        }
      }
      try {
        window.sessionStorage.clear();
      } catch {
        // ignore
      }
      lastPersistedCacheRef.current = "";
      lastSecondaryFetchRef.current = {};
      lastSyncedShopSigRef.current = "";

      if (typeof window !== "undefined" && "caches" in window) {
        try {
          const cacheNames = await window.caches.keys();
          await Promise.all(cacheNames.map((name) => window.caches.delete(name)));
        } catch {
          // ignore
        }
      }
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        try {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((reg) => reg.unregister()));
        } catch {
          // ignore
        }
      }

      showToast("เคลียร์แคชเรียบร้อยแล้ว กำลังโหลดข้อมูลใหม่...", "cleaning_services");
      window.setTimeout(() => {
        window.location.reload();
      }, 450);
    } catch {
      showToast("ไม่สามารถเคลียร์แคชได้ กรุณารีเฟรชหน้าจออีกครั้ง", "error");
    }
  };

  const handleCheckAndUpdateApp = async () => {
    if (appUpdate.updateAvailable) {
      showToast("กำลังอัปเดตแอพเป็นเวอร์ชันล่าสุด...", "refresh");
      await appUpdate.applyUpdate();
      return;
    }
    const result = await appUpdate.checkNow();
    if (result === "update_available") {
      showToast("พบแอพเวอร์ชันใหม่ กำลังอัปเดต...", "refresh");
      window.setTimeout(() => {
        void appUpdate.applyUpdate();
      }, 350);
    } else if (result === "up_to_date") {
      showToast("ใช้งานแอพเวอร์ชันล่าสุดอยู่แล้ว", "check_circle");
    } else {
      showToast(
        "ไม่สามารถตรวจสอบอัปเดตได้ กรุณาเช็กการเชื่อมต่ออินเทอร์เน็ต",
        "wifi_off"
      );
    }
  };

  const handleToggleShopEnabled = (enabled: boolean) => {
    const activeToken = ensureShopToken();
    setShopEnabled(enabled);
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, {
          shopToken: activeToken,
          shopEnabled: enabled,
        })
      );
      void syncPublicShopNow({ token: activeToken, enabled, force: true });
    }
    showToast(
      enabled
        ? "เปิดรับออเดอร์จากลิงก์สั่งซื้อลูกค้าแล้ว"
        : "ปิดรับออเดอร์จากลิงก์ชั่วคราวแล้ว",
      enabled ? "storefront" : "pause_circle"
    );
  };

  const handleRegenerateShopToken = () => {
    if (role !== "owner") return;
    const nextToken = generateShopToken();
    setShopToken(nextToken);
    lastSyncedShopSigRef.current = "";
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, {
          shopToken: nextToken,
          shopEnabled,
        })
      );
      void syncPublicShopNow({ token: nextToken, enabled: shopEnabled, force: true });
    }
    showToast("สร้างลิงก์สั่งซื้อลูกค้าใหม่เรียบร้อยแล้ว", "autorenew");
  };

  // Auto-sync public inventory-only storefront catalog ONLY when its public payload actually changed
  useEffect(() => {
    if (!cloudUser || !isValidShareToken(shopToken) || products.length === 0) return;
    const payload = buildPublicShopPayload({
      shopToken,
      ownerUid: cloudUser.uid,
      storeName: ownerName || "ร้านจง Dénew Bag Store",
      enabled: shopEnabled,
      promptPayId,
      promptPayName,
      categories,
      products,
    });
    const sig = computePublicShopSig(payload);
    if (sig === lastSyncedShopSigRef.current) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setIsSyncingPublicShop(true);
        try {
          const cloudOk = await upsertPublicShopDoc(cloudUser.uid, payload).catch(
            () => false
          );
          if (!cancelled && cloudOk) {
            lastSyncedShopSigRef.current = sig;
          }
        } finally {
          if (!cancelled) setIsSyncingPublicShop(false);
        }
      })();
    }, 2000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    cloudUser,
    shopToken,
    shopEnabled,
    ownerName,
    promptPayId,
    promptPayName,
    categories,
    products,
  ]);

  // Auto-import incoming customer orders submitted from the isolated /?shop= storefront
  useEffect(() => {
    if (!cloudUser || !isValidShareToken(shopToken)) return;
    let cancelled = false;
    const uid = cloudUser.uid;
    const activeToken = shopToken;

    const importIncomingOrder = async (
      inc: IncomingShopOrder,
      idToken?: string | null
    ) => {
      if (cancelled || !inc?.orderId) return;
      if (importedIncomingOrderIdsRef.current.has(inc.orderId)) return;

      const snapshot = localSnapshotRef.current;
      if (snapshot.orders.some((o) => o.id === inc.orderId)) {
        importedIncomingOrderIdsRef.current.add(inc.orderId);
        void markIncomingShopOrderStatus(activeToken, inc.orderId, "imported").catch(
          () => {}
        );
        void markServerShopOrderImported(activeToken, inc.orderId, idToken);
        return;
      }

      importedIncomingOrderIdsRef.current.add(inc.orderId);

      // Match existing customer or create new contact record
      const cleanPhoneDigits = (inc.customerPhone || "").replace(/\D/g, "");
      const cleanNameLower = (inc.customerName || "").trim().toLowerCase();
      let matchedCustomer = snapshot.customers.find(
        (c) =>
          (cleanPhoneDigits.length >= 8 &&
            (c.phone || "").replace(/\D/g, "") === cleanPhoneDigits) ||
          (cleanNameLower && c.name.trim().toLowerCase() === cleanNameLower)
      );

      if (!matchedCustomer && inc.customerName.trim()) {
        const custId = makeId("cust");
        const createdAt = new Date().toLocaleDateString("th-TH", {
          day: "numeric",
          month: "short",
          year: "2-digit",
        });
        const newCustData: Omit<Customer, "id"> = {
          name: inc.customerName.trim(),
          ...(inc.customerPhone ? { phone: inc.customerPhone.trim() } : {}),
          ...(inc.customerLineId ? { lineId: inc.customerLineId.trim() } : {}),
          ...(inc.shippingAddress
            ? { address: inc.shippingAddress.trim() }
            : {}),
          note: "สั่งซื้อผ่านลิงก์แค็ตตาล็อกลูกค้า",
          createdAt,
        };
        matchedCustomer = { id: custId, ...newCustData };
        setCustomers((prev) =>
          prev.some((c) => c.id === custId) ? prev : [matchedCustomer!, ...prev]
        );
        runCloudWrite(createCustomerDoc(uid, custId, newCustData));
      }

      const noteParts: string[] = [];
      if (inc.customerPhone) noteParts.push(`โทร: ${inc.customerPhone}`);
      if (inc.customerLineId) noteParts.push(`LINE: ${inc.customerLineId}`);
      if (inc.shippingAddress) noteParts.push(`ที่อยู่: ${inc.shippingAddress}`);
      if (inc.note) noteParts.push(`หมายเหตุ: ${inc.note}`);

      const orderItems: OrderItem[] = (inc.items || []).map((item) => ({
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        quantity: item.quantity,
        unitPriceThb: item.unitPriceThb,
        picked: false,
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        ...(item.colorName ? { colorName: item.colorName } : {}),
        ...(item.colorHex ? { colorHex: item.colorHex } : {}),
      }));

      const newOrder: Order = enrichOrderWithProductImages(
        {
          id: inc.orderId,
          ...(matchedCustomer ? { customerId: matchedCustomer.id } : {}),
          customerName: inc.customerName || "ลูกค้าออนไลน์",
          channel: "ลิงก์สั่งซื้อลูกค้า",
          orderType:
            inc.shippingOption === "store_pickup" ? "walk_in" : "delivery",
          shippingOption: inc.shippingOption,
          status: "pending",
          totalThb: inc.totalThb,
          createdAt:
            inc.createdAtLabel ||
            new Date().toLocaleTimeString("th-TH", {
              hour: "2-digit",
              minute: "2-digit",
            }),
          createdAtMillis: Date.now(),
          ...(isValidShareToken(inc.shareToken)
            ? { shareToken: inc.shareToken }
            : {}),
          ...(noteParts.length > 0
            ? { deliveryNote: noteParts.join(" · ") }
            : {}),
          items: orderItems,
        },
        products
      );

      setOrders((prev) =>
        prev.some((o) => o.id === newOrder.id) ? prev : [newOrder, ...prev]
      );

      pushNotification(
        `ออเดอร์ใหม่จากลิงก์ลูกค้า #${newOrder.id}`,
        `${newOrder.customerName} · ฿${newOrder.totalThb.toLocaleString()} (${orderItems.length} รายการ)`,
        "order"
      );

      runCloudWrite(createOrderDoc(uid, newOrder));

      if (isValidShareToken(newOrder.shareToken)) {
        void syncPublicOrderShare(newOrder, newOrder.shareToken);
      }

      void markIncomingShopOrderStatus(activeToken, inc.orderId, "imported").catch(
        () => {}
      );
      if (idToken) {
        void markServerShopOrderImported(activeToken, inc.orderId, idToken);
      }

      triggerAlertSound("new_order");
      showToast(
        `มีออเดอร์ใหม่จากลูกค้า #${newOrder.id} (${newOrder.customerName})`,
        "shopping_bag"
      );
    };

    const checkIncomingShopOrders = async (force = false) => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const now = Date.now();
      const lastCheck = lastSecondaryFetchRef.current.incomingOrders || 0;
      if (!force && now - lastCheck < 45_000) return;
      lastSecondaryFetchRef.current.incomingOrders = now;

      try {
        const cloudIncoming = await fetchIncomingShopOrdersOnce(
          uid,
          activeToken
        ).catch(() => []);
        for (const inc of cloudIncoming) {
          await importIncomingOrder(inc, null);
        }
      } catch {
        // non-fatal
      }
    };

    checkIncomingOrdersRef.current = checkIncomingShopOrders;
    void checkIncomingShopOrders(true);

    const handleVisibilityCheck = () => {
      if (document.visibilityState === "visible") {
        void checkIncomingShopOrders(false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityCheck);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityCheck);
      if (checkIncomingOrdersRef.current === checkIncomingShopOrders) {
        checkIncomingOrdersRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser?.uid, shopToken]);

  // Real-time subscription to customer live chats from the public storefront link
  useEffect(() => {
    const uid = cloudUser?.uid;
    if (!uid || !isValidShareToken(shopToken)) {
      setShopChatThreads([]);
      prevUnreadChatRef.current = null;
      return;
    }
    const unsubscribe = subscribeShopChatThreads(uid, shopToken, (threads) => {
      setShopChatThreads(threads);
      const nextUnread = threads.reduce(
        (sum, th) => sum + (th.unreadByStaff || 0),
        0
      );
      if (
        prevUnreadChatRef.current !== null &&
        nextUnread > prevUnreadChatRef.current &&
        threads.length > 0
      ) {
        const newest = threads.find((th) => th.unreadByStaff > 0);
        if (newest) {
          if (soundPrefs.enabled) {
            playAlertSound("customer_chat");
          }
          showToast(`ข้อความแชทใหม่จาก ${newest.customerName}`, "chat");
        }
      }
      prevUnreadChatRef.current = nextUnread;
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser?.uid, shopToken, soundPrefs.enabled]);

  // Deep-link from Push Notification click (?openTab=customer-chat or ?openTab=orders)
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const openTab = url.searchParams.get("openTab");
      if (openTab === "customer-chat" || openTab === "orders") {
        setActiveTab(openTab);
        url.searchParams.delete("openTab");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore invalid URL
    }
  }, []);

  // Listen to messages from Service Worker when a Push arrives or is tapped while app is open
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        tab?: string;
        pushType?: string;
      } | null;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "OPEN_TAB") {
        if (msg.tab === "customer-chat" || msg.tab === "orders") {
          setActiveTab(msg.tab);
        }
      } else if (msg.type === "PUSH_RECEIVED") {
        if (soundPrefs.enabled) {
          playAlertSound(
            msg.pushType === "customer_chat" ? "customer_chat" : "new_order"
          );
        }
      }
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", onSwMessage);
    };
  }, [soundPrefs.enabled]);

  // Load current device Web Push subscription status whenever user & shopToken are ready
  useEffect(() => {
    setWebPushCaps(getWebPushCapabilities());
    if (!cloudUser || !isValidShareToken(shopToken)) {
      setWebPushSubscribed(false);
      setWebPushDeviceCount(0);
      return;
    }
    let cancelled = false;
    void cloudUser
      .getIdToken()
      .then((idToken) => fetchPushStatus(idToken, shopToken))
      .then((status) => {
        if (cancelled) return;
        setWebPushSubscribed(status.currentDeviceSubscribed);
        setWebPushDeviceCount(status.deviceCount);
        setWebPushCaps(getWebPushCapabilities());
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cloudUser, shopToken]);

  const handleToggleWebPush = async () => {
    if (webPushBusy) return;
    const caps = getWebPushCapabilities();
    setWebPushCaps(caps);

    if (caps.requiresIOSHomeScreen) {
      setShowInstallGuide(true);
      showToast(
        "บน iPhone กรุณาเพิ่มแอปลงหน้าจอโฮม แล้วเปิดจากหน้าจอโฮมก่อนเปิดแจ้งเตือนค่ะ",
        "install_mobile"
      );
      return;
    }

    if (!cloudUser || !isValidShareToken(shopToken)) {
      showToast(
        "กรุณาเข้าสู่ระบบและเปิดใช้งานลิงก์สั่งซื้อร้านค้าก่อนเปิดแจ้งเตือน",
        "info"
      );
      return;
    }

    setWebPushBusy(true);
    try {
      const idToken = await cloudUser.getIdToken();
      if (webPushSubscribed) {
        const res = await unsubscribeCurrentDeviceFromWebPush(idToken);
        if (res.ok) {
          setWebPushSubscribed(false);
          const refreshed = await fetchPushStatus(idToken, shopToken);
          setWebPushDeviceCount(refreshed.deviceCount);
          showToast("ปิดการแจ้งเตือนเด้งหน้าจอบนเครื่องนี้แล้ว", "notifications_off");
        }
      } else {
        unlockAudioContext();
        const res = await subscribeCurrentDeviceToWebPush({
          idToken,
          shopToken,
        });
        setWebPushCaps(getWebPushCapabilities());
        if (res.ok) {
          setWebPushSubscribed(true);
          setWebPushDeviceCount(res.deviceCount ?? 1);
          playAlertSound("customer_chat", { force: true });
          showToast(
            "เปิดแจ้งเตือนเด้งหน้าจอมือถือเรียบร้อยแล้ว! (รับเตือนทั้งแชทและออเดอร์ใหม่)",
            "notifications_active"
          );
        } else {
          showToast(
            res.error || "ไม่สามารถเปิดแจ้งเตือนบนเครื่องนี้ได้",
            "warning"
          );
        }
      }
    } catch {
      showToast("ไม่สามารถเชื่อมต่อระบบแจ้งเตือนได้ กรุณาลองใหม่", "error");
    } finally {
      setWebPushBusy(false);
    }
  };

  const handleTestWebPush = async () => {
    if (webPushBusy) return;
    if (!cloudUser || !isValidShareToken(shopToken)) {
      showToast("กรุณาเข้าสู่ระบบก่อนทดสอบการแจ้งเตือน", "info");
      return;
    }
    setWebPushBusy(true);
    try {
      unlockAudioContext();
      const idToken = await cloudUser.getIdToken();
      const res = await sendTestWebPush(idToken, shopToken);
      if (res.ok) {
        playAlertSound("new_order", { force: true });
        showToast(
          `ส่งแจ้งเตือนทดสอบไปยังมือถือแล้ว (${res.sent ?? 1} เครื่อง)`,
          "notifications_active"
        );
      } else {
        showToast(res.error || "ส่งข้อความทดสอบไม่สำเร็จ", "warning");
      }
    } catch {
      showToast("ไม่สามารถส่งข้อความทดสอบได้", "error");
    } finally {
      setWebPushBusy(false);
    }
  };

  const unreadCustomerChatsCount = useMemo(
    () =>
      shopChatThreads.reduce((sum, th) => sum + (th.unreadByStaff || 0), 0),
    [shopChatThreads]
  );

  const handleOpenShareOrder = (order: Order) => {
    const existingToken = isValidShareToken(order.shareToken)
      ? order.shareToken
      : null;
    const shareToken = existingToken || generateOrderShareToken();
    const orderWithToken: Order = existingToken
      ? order
      : { ...order, shareToken };

    if (!existingToken) {
      setOrders((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, shareToken } : o))
      );
      if (cloudUser) {
        runCloudWrite(
          saveOrderShareTokenDoc(cloudUser.uid, order.id, shareToken)
        );
      }
    }

    setSharingOrderId(order.id);
    void syncPublicOrderShare(orderWithToken, shareToken);
  };

  const handleToggleItemPicked = (orderId: string, itemIndex: number) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder || targetOrder.status === "shipped") return;
    const nextItems = targetOrder.items.map((item, idx) => {
      if (idx !== itemIndex) return item;
      const isFullyPicked =
        item.picked &&
        !item.outOfStock &&
        (item.pickedQuantity === undefined ||
          item.pickedQuantity >= item.quantity);
      if (isFullyPicked) {
        return {
          ...item,
          picked: false,
          pickedQuantity: 0,
          outOfStock: false,
        };
      }
      return {
        ...item,
        picked: true,
        pickedQuantity: item.quantity,
        outOfStock: false,
      };
    });

    const nextOrders = orders.map((order) =>
      order.id === orderId ? { ...order, items: nextItems } : order
    );
    setOrders(nextOrders);
    if (cloudUser) {
      runCloudWrite(updateOrderItemsDoc(cloudUser.uid, orderId, nextItems));
    }
    if (isValidShareToken(targetOrder.shareToken)) {
      void syncPublicOrderShare(
        { ...targetOrder, items: nextItems },
        targetOrder.shareToken
      );
    }
    // Immediate local save for picking progress so closing Safari mid-pick never loses checks
    const storageKey = cloudUser ? getAccountStorageKey(cloudUser.uid) : null;
    if (storageKey) {
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          parsed.orders = nextOrders;
          window.localStorage.setItem(storageKey, JSON.stringify(parsed));
        }
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  const handleUpdateOrderItemPick = (
    orderId: string,
    itemIndex: number,
    update: { pickedQuantity: number; outOfStock: boolean }
  ) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder || targetOrder.status === "shipped") return;
    const nextItems = targetOrder.items.map((item, idx) => {
      if (idx !== itemIndex) return item;
      if (update.outOfStock) {
        return {
          ...item,
          picked: false,
          pickedQuantity: 0,
          outOfStock: true,
        };
      }
      const clampedQty = Math.max(
        0,
        Math.min(item.quantity, Math.round(update.pickedQuantity))
      );
      return {
        ...item,
        picked: clampedQty >= item.quantity,
        pickedQuantity: clampedQty,
        outOfStock: false,
      };
    });

    const isShortageUpdate =
      update.outOfStock ||
      (targetOrder.items[itemIndex] &&
        update.pickedQuantity > 0 &&
        update.pickedQuantity < targetOrder.items[itemIndex].quantity);

    const resolvedShareToken = isValidShareToken(targetOrder.shareToken)
      ? targetOrder.shareToken
      : isShortageUpdate
        ? generateOrderShareToken()
        : undefined;

    const nextOrders = orders.map((order) =>
      order.id === orderId
        ? {
            ...order,
            items: nextItems,
            ...(resolvedShareToken ? { shareToken: resolvedShareToken } : {}),
          }
        : order
    );
    setOrders(nextOrders);
    if (cloudUser) {
      runCloudWrite(updateOrderItemsDoc(cloudUser.uid, orderId, nextItems));
      if (
        resolvedShareToken &&
        !isValidShareToken(targetOrder.shareToken)
      ) {
        runCloudWrite(
          saveOrderShareTokenDoc(cloudUser.uid, orderId, resolvedShareToken)
        );
      }
    }
    if (resolvedShareToken) {
      void syncPublicOrderShare(
        { ...targetOrder, items: nextItems, shareToken: resolvedShareToken },
        resolvedShareToken
      );
    }
    const storageKey = cloudUser ? getAccountStorageKey(cloudUser.uid) : null;
    if (storageKey) {
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          parsed.orders = nextOrders;
          window.localStorage.setItem(storageKey, JSON.stringify(parsed));
        }
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  const canSendShortageToChat = (order: Order): boolean => {
    if (!cloudUser || !isValidShareToken(shopToken)) return false;
    return Boolean(
      findMatchingChatThreadForOrder(order, customers, shopChatThreads)
    );
  };

  const handleNotifyCustomerShortage = async (
    order: Order,
    channel: "chat" | "copy" | "share"
  ): Promise<boolean> => {
    const report = analyzeOrderShortage(order.items, order.totalThb);
    if (!report.hasShortage) {
      showToast("ออเดอร์นี้ไม่มีรายการสินค้าหมดหรือหยิบไม่ครบ", "info");
      return false;
    }

    // Ensure order has a live shareToken synced so customer tracking page reflects the shortage
    let shareToken = isValidShareToken(order.shareToken)
      ? order.shareToken
      : generateOrderShareToken();
    if (!isValidShareToken(order.shareToken)) {
      const updatedWithToken = { ...order, shareToken };
      setOrders((prev) =>
        prev.map((o) => (o.id === order.id ? updatedWithToken : o))
      );
      if (cloudUser) {
        runCloudWrite(
          saveOrderShareTokenDoc(cloudUser.uid, order.id, shareToken)
        );
      }
      void syncPublicOrderShare(updatedWithToken, shareToken);
    } else {
      void syncPublicOrderShare(order, shareToken);
    }

    const messageText = buildCustomerShortageMessage({
      storeName: ownerName || "ร้านจง Dénew Bag Store",
      orderId: order.id,
      customerName: order.customerName,
      report,
      shareToken,
      includeTrackLink: channel !== "chat",
    });

    if (channel === "chat") {
      if (!cloudUser || !isValidShareToken(shopToken)) {
        showToast("ไม่พบการเชื่อมต่อแชทร้านค้า", "warning");
        return false;
      }
      const matchedThread = findMatchingChatThreadForOrder(
        order,
        customers,
        shopChatThreads
      );
      if (!matchedThread) {
        showToast(
          "ยังไม่มีห้องแชทของลูกค้าคนนี้ แนะนำกดคัดลอกข้อความส่งทาง LINE ค่ะ",
          "info"
        );
        return false;
      }
      const sent = await sendStaffChatReply({
        uid: cloudUser.uid,
        shopToken,
        chatToken: matchedThread.chatToken,
        staffName:
          role === "owner" ? ownerName || "เจ้าของร้าน" : "พนักงานร้าน",
        text: messageText,
      });
      if (sent) {
        showToast(
          `ส่งแจ้งเตือนสินค้าไม่ครบเข้าแชทของ ${order.customerName} แล้ว`,
          "chat"
        );
        return true;
      }
      showToast("ส่งข้อความเข้าแชทลูกค้าไม่สำเร็จ กรุณาลองใหม่", "error");
      return false;
    }

    if (
      channel === "share" &&
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function"
    ) {
      try {
        await navigator.share({
          title: `แจ้งเตือนออเดอร์ #${order.id}`,
          text: messageText,
        });
        showToast("แชร์ข้อความแจ้งเตือนลูกค้าเรียบร้อย", "share");
        return true;
      } catch {
        // Fall back to clipboard copy if user cancels or share fails
      }
    }

    try {
      await navigator.clipboard.writeText(messageText);
      showToast(
        "คัดลอกข้อความแจ้งสินค้าหมด/ไม่ครบ (พร้อมลิงก์เช็กออเดอร์) แล้ว นำไปวางส่งใน LINE ได้เลย!",
        "content_copy"
      );
      return true;
    } catch {
      showToast("ไม่สามารถคัดลอกข้อความอัตโนมัติได้ กรุณาลองใหม่", "warning");
      return false;
    }
  };

  const handleAttachOrderItemImage = (
    orderId: string,
    itemIndex: number,
    imageUrl: string
  ) => {
    const cleanUrl = imageUrl.trim();
    if (!cleanUrl) return;
    const targetOrder = orders.find((o) => o.id === orderId);
    const targetItem = targetOrder?.items[itemIndex];
    if (!targetOrder || !targetItem) return;

    const targetSkuLower = targetItem.sku?.trim().toLowerCase() || "";
    const targetColorLower =
      targetItem.colorName?.trim().toLowerCase().replace(/^สี\s*/, "") || "";

    // 1. Update matching product (and matching color variant) in inventory so all future & existing orders show it
    const matchedProd = findMatchingProductForOrderItem(targetItem, products);

    if (matchedProd) {
      const nextColors = matchedProd.colors?.map((c) => {
        const cNorm = c.name.trim().toLowerCase().replace(/^สี\s*/, "");
        if (targetColorLower && cNorm === targetColorLower) {
          return { ...c, imageUrl: cleanUrl };
        }
        return c;
      });
      const shouldReplaceMainImage =
        !matchedProd.imageUrl ||
        matchedProd.imageUrl.startsWith("/api/photos/") ||
        !targetColorLower;
      const nextMainImage = shouldReplaceMainImage
        ? cleanUrl
        : matchedProd.imageUrl;

      setProducts((prev) =>
        prev.map((p) =>
          p.id === matchedProd.id
            ? {
                ...p,
                imageUrl: nextMainImage,
                ...(nextColors ? { colors: nextColors } : {}),
                updatedAt: "เมื่อสักครู่",
              }
            : p
        )
      );

      const cloudUpdates: Partial<ProductItem> = {
        updatedAt: "เมื่อสักครู่",
        ...(nextMainImage ? { imageUrl: nextMainImage } : {}),
        ...(nextColors ? { colors: nextColors } : {}),
      };
      if (cloudUser) {
        runCloudWrite(
          updateProductDoc(cloudUser.uid, matchedProd.id, cloudUpdates)
        );
      }
    }

    // 2. Update this order item AND any other matching order items so every order card immediately displays the photo
    const updatedOrderIds: { id: string; items: OrderItem[]; shareToken?: string; order: Order }[] = [];
    setOrders((prev) =>
      prev.map((ord) => {
        let changed = false;
        const nextItems = ord.items.map((it, idx) => {
          const isExactTarget = ord.id === orderId && idx === itemIndex;
          const sameProduct =
            (targetItem.productId && it.productId === targetItem.productId) ||
            (targetSkuLower && it.sku.trim().toLowerCase() === targetSkuLower);
          const itColorLower =
            it.colorName?.trim().toLowerCase().replace(/^สี\s*/, "") || "";
          const sameColor = !targetColorLower || itColorLower === targetColorLower;

          if (isExactTarget || (sameProduct && sameColor)) {
            changed = true;
            return { ...it, imageUrl: cleanUrl };
          }
          return it;
        });
        if (!changed) return ord;
        const nextOrder = { ...ord, items: nextItems };
        updatedOrderIds.push({
          id: ord.id,
          items: nextItems,
          shareToken: ord.shareToken,
          order: nextOrder,
        });
        return nextOrder;
      })
    );

    updatedOrderIds.forEach(({ id, items, shareToken, order: updatedOrd }) => {
      if (cloudUser) {
        runCloudWrite(updateOrderItemsDoc(cloudUser.uid, id, items));
      }
      if (isValidShareToken(shareToken)) {
        void syncPublicOrderShare(updatedOrd, shareToken);
      }
    });

    showToast(
      `บันทึกรูปสินค้า "${targetItem.name}" เรียบร้อยแล้ว`,
      "add_a_photo"
    );
  };

  const executeConfirmPack = (orderId: string, staffName: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order || order.status !== "pending") return;
    const cleanStaff = staffName.trim().slice(0, 80);

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: "packing",
              packedBy: cleanStaff,
            }
          : o
      )
    );

    if (cloudUser) {
      runCloudWrite(
        packOrderDoc(cloudUser.uid, orderId, undefined, cleanStaff)
      );
    }
    if (isValidShareToken(order.shareToken)) {
      void syncPublicOrderShare(
        { ...order, status: "packing", packedBy: cleanStaff },
        order.shareToken
      );
    }

    triggerAlertSound("important_change");
    showToast(
      `คอนเฟิร์มออเดอร์ #${orderId} แล้ว (โดย ${cleanStaff}) — ย้ายไปสถานะกำลังแพ็ค`,
      "check_circle"
    );
  };

  const handleConfirmPack = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order || order.status !== "pending") return;
    setPendingStaffAction({ type: "pack", orderId });
  };

  const handleMarkReadyToShip = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order || order.status !== "packing") return;

    // Aggregate stock deductions per product based on actual picked quantities
    // (out-of-stock items deduct 0; partial items deduct only pickedQuantity)
    const deductionsByProduct = new Map<
      string,
      { totalQty: number; byColor: Map<string, number> }
    >();
    order.items.forEach((orderItem) => {
      const actualQty = orderItem.outOfStock
        ? 0
        : typeof orderItem.pickedQuantity === "number" &&
            orderItem.pickedQuantity > 0 &&
            orderItem.pickedQuantity < orderItem.quantity
          ? orderItem.pickedQuantity
          : orderItem.quantity;
      if (actualQty <= 0) return;
      if (orderItem.productId?.startsWith("temp_")) return;
      const prod = products.find(
        (p) => p.id === orderItem.productId || p.sku === orderItem.sku
      );
      if (!prod) return;
      const entry = deductionsByProduct.get(prod.id) ?? {
        totalQty: 0,
        byColor: new Map<string, number>(),
      };
      entry.totalQty += actualQty;
      if (orderItem.colorName) {
        entry.byColor.set(
          orderItem.colorName,
          (entry.byColor.get(orderItem.colorName) ?? 0) + actualQty
        );
      }
      deductionsByProduct.set(prod.id, entry);
    });

    const newlyLowProducts: ProductItem[] = [];
    const updatedProductsForCloud: ProductItem[] = [];
    const nextProducts = products.map((prod) => {
      const deduction = deductionsByProduct.get(prod.id);
      if (!deduction) return prod;
      const nextStock = Math.max(0, prod.stock - deduction.totalQty);
      const updatedColors = prod.colors?.map((c) => {
        const colorDeduct = deduction.byColor.get(c.name) ?? 0;
        if (colorDeduct > 0 && typeof c.stock === "number") {
          return { ...c, stock: Math.max(0, c.stock - colorDeduct) };
        }
        return c;
      });
      const updatedProd: ProductItem = {
        ...prod,
        stock: nextStock,
        ...(updatedColors ? { colors: updatedColors } : {}),
        updatedAt: "ตัดสต็อกอัตโนมัติ",
      };
      updatedProductsForCloud.push(updatedProd);

      const colorJustRanOut = Boolean(
        updatedColors?.some((c, idx) => {
          const prevColorStock = prod.colors?.[idx]?.stock;
          return (
            typeof c.stock === "number" &&
            c.stock <= 0 &&
            typeof prevColorStock === "number" &&
            prevColorStock > 0
          );
        })
      );

      if (nextStock < prod.lowThreshold || colorJustRanOut) {
        newlyLowProducts.push(updatedProd);
      }

      return updatedProd;
    });

    const pickedItems = order.items.map((i) => {
      if (i.outOfStock) {
        return { ...i, picked: false, pickedQuantity: 0, outOfStock: true };
      }
      if (
        typeof i.pickedQuantity === "number" &&
        i.pickedQuantity > 0 &&
        i.pickedQuantity < i.quantity
      ) {
        return {
          ...i,
          picked: true,
          pickedQuantity: i.pickedQuantity,
          outOfStock: false,
        };
      }
      return {
        ...i,
        picked: true,
        pickedQuantity: i.quantity,
        outOfStock: false,
      };
    });

    setProducts(nextProducts);
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? { ...o, status: "ready_to_ship", items: pickedItems }
          : o
      )
    );
    pushNotification(
      `ออเดอร์รอจัดส่ง #${orderId}`,
      `${order.customerName} · ฿${order.totalThb.toLocaleString()} แพ็คเสร็จพร้อมจัดส่งแล้ว`,
      "order"
    );
    if (cloudUser) {
      runCloudWrite(
        markOrderReadyToShipDoc(cloudUser.uid, orderId, pickedItems)
      );
      updatedProductsForCloud.forEach((p) => {
        runCloudWrite(
          updateProductDoc(cloudUser.uid, p.id, {
            stock: p.stock,
            ...(p.colors ? { colors: p.colors } : {}),
            updatedAtLabel: "ตัดสต็อกอัตโนมัติ",
          })
        );
      });
    }
    if (isValidShareToken(order.shareToken)) {
      void syncPublicOrderShare(
        { ...order, status: "ready_to_ship", items: pickedItems },
        order.shareToken
      );
    }
    triggerAlertSound("ready_to_ship");
    showToast(
      `แพ็ค #${orderId} เสร็จแล้ว — ตัดสต็อกและเปลี่ยนเป็นสถานะรอจัดส่ง`,
      "outbox"
    );

    if (newlyLowProducts.length > 0) {
      recordLowStockAlert(newlyLowProducts);
    }
  };

  const handleConfirmShip = (
    orderId: string,
    options: {
      shippingOption: ShippingOption;
      carrierName?: string;
      courier?: CourierName;
      trackingCode?: string;
    }
  ) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder || targetOrder.status !== "ready_to_ship") return;

    const isCarrier = options.shippingOption === "carrier";
    const tracking = isCarrier
      ? options.trackingCode ||
        `TH${Math.floor(100000000 + Math.random() * 900000000)}A`
      : options.trackingCode;

    const shipUpdates = {
      shippingOption: options.shippingOption,
      carrierName: options.carrierName,
      courier: options.courier,
      trackingCode: tracking,
    };

    const updatedOrder: Order = {
      ...targetOrder,
      status: "shipping",
      ...shipUpdates,
    };

    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? updatedOrder : o))
    );
    if (cloudUser) {
      runCloudWrite(
        startOrderShippingDoc(cloudUser.uid, orderId, shipUpdates)
      );
    }
    if (isValidShareToken(updatedOrder.shareToken)) {
      void syncPublicOrderShare(updatedOrder, updatedOrder.shareToken);
    }

    const shippingLabel =
      options.shippingOption === "store_delivery"
        ? "ส่งถึงหน้าร้าน"
        : options.shippingOption === "store_pickup"
          ? "มารับหน้าร้าน"
          : options.carrierName || options.courier || "ขนส่งพัสดุ";

    triggerAlertSound("important_change");
    showToast(
      `กำลังจัดส่ง #${orderId} (${shippingLabel}${tracking ? ` · ${tracking}` : ""})`,
      "local_shipping"
    );
  };

  const handleConfirmDelivery = (payload: {
    orderId: string;
    method: DeliveryConfirmationMethod;
    proofImage?: string;
    cashReceivedThb?: number;
    note?: string;
    deliveryConfirmedBy: string;
  }) => {
    const confirmedTime = new Date().toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
    });
    const cleanStaff = payload.deliveryConfirmedBy.trim().slice(0, 80);
    const targetOrder = orders.find((o) => o.id === payload.orderId);
    const isCompletingShipping = targetOrder?.status === "shipping";

    const deliveryUpdates: Partial<Order> = {
      ...(isCompletingShipping
        ? { status: "shipped" as const, shippedBy: cleanStaff }
        : {}),
      deliveryMethod: payload.method,
      deliveryProofImage: payload.proofImage,
      cashReceivedThb: payload.cashReceivedThb,
      deliveryNote: payload.note,
      deliveryConfirmedAt: confirmedTime,
      deliveryConfirmedBy: cleanStaff,
    };

    setOrders((prev) =>
      prev.map((o) =>
        o.id === payload.orderId ? { ...o, ...deliveryUpdates } : o
      )
    );
    if (cloudUser) {
      runCloudWrite(
        confirmOrderDeliveryDoc(cloudUser.uid, {
          ...payload,
          confirmedAt: confirmedTime,
          deliveryConfirmedBy: cleanStaff,
          markShipped: isCompletingShipping,
          shippedBy: isCompletingShipping ? cleanStaff : undefined,
        })
      );
    }
    if (targetOrder && isValidShareToken(targetOrder.shareToken)) {
      void syncPublicOrderShare(
        { ...targetOrder, ...deliveryUpdates },
        targetOrder.shareToken
      );
    }

    triggerAlertSound("important_change");
    showToast(
      payload.method === "cash"
        ? `จัดส่งและรับเงินสด #${payload.orderId} เสร็จเรียบร้อย (โดย ${cleanStaff})`
        : `จัดส่ง #${payload.orderId} เสร็จเรียบร้อยพร้อมรูปยืนยัน (โดย ${cleanStaff})`,
      payload.method === "cash" ? "payments" : "check_circle"
    );
  };

  const handleCreateOrder = (
    customerName: string,
    items: OrderItem[],
    orderType: OrderFulfillmentType,
    customerId?: string,
    createdBy?: string,
    referencePhotos?: string[]
  ) => {
    const cleanCreatedBy = createdBy?.trim().slice(0, 80) || undefined;
    const cleanReferencePhotos = Array.isArray(referencePhotos)
      ? referencePhotos
          .filter(
            (u): u is string =>
              typeof u === "string" &&
              (u.startsWith("https://") || u.startsWith("/api/photos/")) &&
              u.length <= 2000
          )
          .slice(0, 6)
      : [];
    const totalThb = items.reduce(
      (sum, i) => sum + i.quantity * i.unitPriceThb,
      0
    );
    const newId = `ORD-${Math.floor(202504 + Math.random() * 8000)}`;
    const newOrder: Order = enrichOrderWithProductImages(
      {
        id: newId,
        ...(customerId ? { customerId } : {}),
        ...(cleanCreatedBy ? { createdBy: cleanCreatedBy } : {}),
        ...(cleanReferencePhotos.length > 0
          ? { referencePhotos: cleanReferencePhotos }
          : {}),
        customerName,
        orderType,
        status: "pending",
        totalThb,
        createdAt: new Date().toLocaleTimeString("th-TH", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        createdAtMillis: Date.now(),
        items,
      },
      products
    );
    setOrders((prev) => [newOrder, ...prev]);

    const typeLabel = orderType === "walk_in" ? "Walk-in" : "ส่งของ";
    pushNotification(
      `ออเดอร์ใหม่ #${newId} (${typeLabel})`,
      `${customerName} · ฿${totalThb.toLocaleString()}${
        cleanCreatedBy ? ` · สร้างโดย ${cleanCreatedBy}` : ""
      }`,
      "order"
    );

    if (cloudUser) {
      runCloudWrite(
        createOrderDoc(cloudUser.uid, newOrder),
        "บันทึกออเดอร์ลงคลาวด์ไม่สำเร็จ"
      );
    }

    setPreselectedOrderCustomer(null);
    setPreselectedOrderProduct(null);
    setActiveOrderTab("pending");
    setActiveTab("orders");
    triggerAlertSound("new_order");
    showToast(
      `สร้างออเดอร์ #${newId} (${typeLabel}) สำเร็จ${
        cleanCreatedBy ? ` · โดย ${cleanCreatedBy}` : ""
      }`,
      "add_shopping_cart"
    );
  };

  // --- Store Payment Settings ---

  const handleUpdatePromptPayConfig = (config: {
    promptPayId: string;
    promptPayName: string;
  }) => {
    const cleanId = config.promptPayId.trim().slice(0, 20);
    const cleanName = config.promptPayName.trim().slice(0, 80);
    setPromptPayId(cleanId);
    setPromptPayName(cleanName);
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, {
          promptPayId: cleanId,
          promptPayName: cleanName,
        }),
        "บันทึกบัญชีพร้อมเพย์ขึ้นคลาวด์ไม่สำเร็จ"
      );
    }
    showToast("บันทึกบัญชีรับเงินพร้อมเพย์ (QR) เรียบร้อยแล้ว", "qr_code_2");
  };

  // --- Customer & Owner Delete Handlers ---

  const handleCreateCustomer = (data: Omit<Customer, "id" | "createdAt">) => {
    const id = makeId("cust");
    const createdAt = new Date().toLocaleDateString("th-TH", {
      day: "numeric",
      month: "short",
      year: "2-digit",
    });
    const newCustomer: Customer = {
      ...data,
      id,
      createdAt,
    };
    setCustomers((prev) => [newCustomer, ...prev]);
    if (cloudUser) {
      runCloudWrite(
        createCustomerDoc(cloudUser.uid, id, { ...data, createdAt })
      );
    }
    showToast(`เพิ่มลูกค้า "${data.name}" เรียบร้อยแล้ว`, "person_add");
  };

  const handleUpdateCustomer = (
    customerId: string,
    updates: Omit<Customer, "id" | "createdAt">
  ) => {
    const cleanUpdates = {
      name: updates.name,
      phone: updates.phone || "",
      lineId: updates.lineId || "",
      email: updates.email || "",
      address: updates.address || "",
      note: updates.note || "",
    };
    setCustomers((prev) =>
      prev.map((c) => (c.id === customerId ? { ...c, ...cleanUpdates } : c))
    );
    if (cloudUser) {
      runCloudWrite(updateCustomerDoc(cloudUser.uid, customerId, updates));
    }
    showToast(`อัปเดตข้อมูล "${updates.name}" แล้ว`, "save");
  };

  const handleDeleteCustomer = (customerId: string) => {
    if (role !== "owner") return;
    const target = customers.find((c) => c.id === customerId);
    setCustomers((prev) => prev.filter((c) => c.id !== customerId));
    if (cloudUser) {
      runCloudWrite(deleteCustomerDoc(cloudUser.uid, customerId));
    }
    showToast(
      `ลบลูกค้า "${target?.name || ""}" ออกจากรายชื่อแล้ว`,
      "person_remove"
    );
  };

  const handleDeleteProduct = (productId: string) => {
    if (role !== "owner") return;
    const target = products.find((p) => p.id === productId);
    const relatedApprovalIds = approvals
      .filter((a) => a.productId === productId)
      .map((a) => a.id);
    setProducts((prev) => prev.filter((p) => p.id !== productId));
    setApprovals((prev) => prev.filter((a) => a.productId !== productId));
    setEditingProduct((prev) => (prev?.id === productId ? null : prev));
    setPreselectedOrderProduct((prev) => (prev?.id === productId ? null : prev));
    if (cloudUser) {
      runCloudWrite(deleteProductDoc(cloudUser.uid, productId));
      if (relatedApprovalIds.length > 0) {
        runCloudWrite(
          deleteDocsBatch(cloudUser.uid, "approvals", relatedApprovalIds)
        );
      }
    }
    showToast(
      `ลบสินค้า "${target?.name || ""}" ออกจากคลังแล้ว`,
      "delete"
    );
  };

  const handleMarkProductWaitingRestock = (productId: string) => {
    if (role !== "owner") return;
    const target = products.find((p) => p.id === productId);
    if (!target) return;
    setProducts((prev) =>
      prev.map((p) =>
        p.id === productId
          ? { ...p, restockStatus: "waiting_restock", updatedAt: "เมื่อสักครู่" }
          : p
      )
    );
    if (cloudUser) {
      runCloudWrite(
        updateProductDoc(cloudUser.uid, productId, {
          restockStatus: "waiting_restock",
          updatedAtLabel: "เมื่อสักครู่",
        })
      );
    }
    showToast(
      `เลือก "รับเพิ่ม" ให้ "${target.name}" แล้ว · ระบบจะแจ้งเตือนสินค้าใกล้หมดต่อไปจนกว่าจะเติมสต็อก`,
      "notifications_active"
    );
  };

  const handleMarkProductNoRestock = (productId: string) => {
    if (role !== "owner") return;
    const target = products.find((p) => p.id === productId);
    if (!target) return;
    setProducts((prev) =>
      prev.map((p) =>
        p.id === productId
          ? { ...p, restockStatus: "no_restock", updatedAt: "เมื่อสักครู่" }
          : p
      )
    );
    if (cloudUser) {
      runCloudWrite(
        updateProductDoc(cloudUser.uid, productId, {
          restockStatus: "no_restock",
          updatedAtLabel: "เมื่อสักครู่",
        })
      );
    }
    showToast(
      target.stock <= 0
        ? `เลือก "ไม่รับเพิ่ม" ให้ "${target.name}" แล้ว · แสดงสถานะ "สินค้าหมด" ในคลังสินค้าและลิ้งค์สั่งซื้อแล้ว`
        : `เลือก "ไม่รับเพิ่ม" ให้ "${target.name}" แล้ว · หยุดแจ้งเตือนใกล้หมดจนกว่าสินค้าจะหมด`,
      "notifications_off"
    );
  };

  const handleDeleteCategory = (categoryName: string) => {
    if (role !== "owner") return;
    if (categories.length <= 1) return;
    const remaining = categories.filter((c) => c !== categoryName);
    setCategories(remaining);
    const fallbackCategory = remaining[0];
    const affectedProducts = products.filter((p) =>
      productHasCategory(p, categoryName)
    );
    const removeDeletedCategory = (p: ProductItem): ProductItem => {
      const remainingExtras = (p.extraCategories ?? []).filter(
        (c) => c.trim() !== categoryName
      );
      if (p.category.trim() === categoryName) {
        const promoted = remainingExtras[0] || fallbackCategory || p.category;
        const nextExtras = sanitizeExtraCategories(
          promoted,
          remainingExtras.slice(promoted === remainingExtras[0] ? 1 : 0)
        );
        return {
          ...p,
          category: promoted,
          extraCategories: nextExtras.length > 0 ? nextExtras : undefined,
        };
      }
      const nextExtras = sanitizeExtraCategories(p.category, remainingExtras);
      return {
        ...p,
        extraCategories: nextExtras.length > 0 ? nextExtras : undefined,
      };
    };

    if (fallbackCategory) {
      setProducts((prev) =>
        prev.map((p) =>
          productHasCategory(p, categoryName) ? removeDeletedCategory(p) : p
        )
      );
    }
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, { categories: remaining })
      );
      if (fallbackCategory) {
        affectedProducts.forEach((prod) => {
          const nextProd = removeDeletedCategory(prod);
          runCloudWrite(
            updateProductDoc(cloudUser.uid, prod.id, {
              category: nextProd.category,
              extraCategories: nextProd.extraCategories ?? [],
            })
          );
        });
      }
    }
    showToast(`ลบหมวดหมู่ "${categoryName}" แล้ว`, "delete");
  };

  const handleUpdateOrderOwner = (updatedOrder: Order) => {
    if (role !== "owner") {
      showToast("เฉพาะเจ้าของร้านเท่านั้นที่แก้ไขออเดอร์ได้", "lock");
      return;
    }
    setOrders((prev) =>
      prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
    );
    if (cloudUser) {
      runCloudWrite(
        updateOrderDetailsDoc(cloudUser.uid, updatedOrder),
        "แก้ไขออเดอร์บนคลาวด์ไม่สำเร็จ"
      );
    }
    if (updatedOrder.shareToken && isValidShareToken(updatedOrder.shareToken)) {
      void syncPublicOrderShare(updatedOrder, updatedOrder.shareToken);
    }
    showToast(`บันทึกการแก้ไขออเดอร์ #${updatedOrder.id} เรียบร้อยแล้ว`, "save");
  };

  const handleDeleteOrder = (orderId: string) => {
    if (role !== "owner") return;
    const targetOrder = orders.find((o) => o.id === orderId);
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
    setPrintingOrder((prev) => (prev?.id === orderId ? null : prev));
    setPaymentQrOrder((prev) => (prev?.id === orderId ? null : prev));
    setSharingOrderId((prev) => (prev === orderId ? null : prev));
    setConfirmingDeliveryOrder((prev) => (prev?.id === orderId ? null : prev));
    if (cloudUser) {
      runCloudWrite(deleteOrderDoc(cloudUser.uid, orderId));
    }
    if (targetOrder && isValidShareToken(targetOrder.shareToken)) {
      const tokenToDelete = targetOrder.shareToken;
      void (async () => {
        let idToken: string | null = null;
        if (cloudUser) {
          try {
            idToken = await cloudUser.getIdToken();
          } catch {
            idToken = null;
          }
          await deletePublicOrderShareDoc(tokenToDelete);
        }
        await deletePublicOrderShareFromServer(tokenToDelete, idToken);
      })();
    }
    showToast(`ลบออเดอร์ #${orderId} เรียบร้อยแล้ว`, "delete");
  };

  const handleDeleteNotification = (notiId: string) => {
    if (role !== "owner") return;
    setNotifications((prev) => prev.filter((n) => n.id !== notiId));
    if (cloudUser) {
      runCloudWrite(deleteNotificationDoc(cloudUser.uid, notiId));
    }
    showToast("ลบการแจ้งเตือนแล้ว", "delete");
  };

  const handleClearAllNotifications = () => {
    if (role !== "owner") return;
    const ids = notifications.map((n) => n.id);
    setNotifications([]);
    if (cloudUser && ids.length > 0) {
      runCloudWrite(deleteDocsBatch(cloudUser.uid, "notifications", ids));
    }
    showToast("ลบการแจ้งเตือนทั้งหมดแล้ว", "delete_sweep");
  };

  const handleDeleteApprovalRequest = (reqId: string) => {
    if (role !== "owner") return;
    setApprovals((prev) => prev.filter((a) => a.id !== reqId));
    if (cloudUser) {
      runCloudWrite(deleteApprovalDoc(cloudUser.uid, reqId));
    }
    showToast(`ลบคำขออนุมัติ #${reqId} แล้ว`, "delete");
  };

  const handleClearAllApprovals = () => {
    if (role !== "owner") return;
    const ids = approvals.map((a) => a.id);
    setApprovals([]);
    if (cloudUser && ids.length > 0) {
      runCloudWrite(deleteDocsBatch(cloudUser.uid, "approvals", ids));
    }
    showToast("ลบคำขออนุมัติทั้งหมดแล้ว", "delete_sweep");
  };

  const handleImportOrderCustomers = (names: string[]) => {
    const createdAt = new Date().toLocaleDateString("th-TH", {
      day: "numeric",
      month: "short",
      year: "2-digit",
    });
    const imported: Customer[] = names.map((name, idx) => ({
      id: `${makeId("cust")}-${idx}`,
      name,
      createdAt,
    }));
    setCustomers((prev) => [...imported, ...prev]);
    if (cloudUser) {
      imported.forEach((c) => {
        runCloudWrite(
          createCustomerDoc(cloudUser.uid, c.id, {
            name: c.name,
            createdAt: c.createdAt,
          })
        );
      });
    }
    showToast(`นำเข้าลูกค้าจากออเดอร์เดิม ${names.length} รายแล้ว`, "group_add");
  };

  const handleSyncNow = () => {
    setIsManualSyncing(true);
    if (manualSyncTimerRef.current !== null) {
      window.clearTimeout(manualSyncTimerRef.current);
    }
    manualSyncTimerRef.current = window.setTimeout(() => {
      setIsManualSyncing(false);
      manualSyncTimerRef.current = null;
    }, 850);
    const uid = cloudUserRef.current?.uid;
    if (uid) {
      void refreshSecondaryCloudData(
        uid,
        [
          "workspace",
          "customers",
          "approvals",
          "orderChangeRequests",
          "notifications",
          "stockInRecords",
        ],
        true
      );
      void checkIncomingOrdersRef.current?.(true);
    }
    stampSynced();
  };

  const liveSyncDisplayLabel =
    cloudStatus === "connected"
      ? `คลาวด์ · ${lastSyncedLabel}`
      : lastSyncedLabel;

  const handleTriggerInstallApp = async () => {
    const outcome = await pwa.promptInstall();
    if (outcome === "accepted") {
      showToast("กำลังติดตั้งแอพ ร้านจง Dénew Bag Store ลงหน้าจอหลัก", "install_mobile");
    } else if (outcome === "manual") {
      setShowInstallGuide(true);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-[100dvh] bg-surface text-on-surface flex flex-col items-center justify-center gap-3 px-4 pt-safe pb-safe">
        <img
          src="/icon.svg"
          alt="ร้านจง Dénew Bag Store"
          loading="lazy"
          decoding="async"
          className="w-16 h-16 rounded-2xl shadow-md border border-outline-variant/40"
        />
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-on-surface-variant">
          <span className="material-symbols-outlined text-[18px] text-primary animate-spin">
            progress_activity
          </span>
          <span>กำลังตรวจสอบสถานะการเข้าสู่ระบบ...</span>
        </div>
      </div>
    );
  }

  if (!cloudUser) {
    return (
      <Suspense fallback={<ViewChunkFallback />}>
        <LoginScreen
          storeLogoUrl={storeLogoUrl}
          isSigningIn={cloudStatus === "connecting"}
          errorMessage={authError}
          providerDisabled={authProviderDisabled}
          onSignInWithPassword={handleSignInWithPassword}
          onRegisterWithPassword={handleRegisterWithPassword}
          onClearError={() => {
            setAuthError(null);
            setAuthProviderDisabled(false);
          }}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-surface text-on-surface flex flex-col">
      <Header
        role={role}
        ownerName={ownerName}
        storeLogoUrl={storeLogoUrl}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onEnterStaffMode={() =>
          handleRoleChange("staff", "เข้าสู่ระบบโหมดพนักงานแล้ว", "badge")
        }
        onOpenOwnerLogin={() => setShowOwnerPinModal(true)}
        lowStockProducts={lowStockProducts}
        onSelectLowStockProduct={(prod) => {
          setActiveTab("inventory");
          setEditingProduct(prod);
        }}
        onMarkProductWaitingRestock={handleMarkProductWaitingRestock}
        onMarkProductNoRestock={handleMarkProductNoRestock}
        onDeleteLowStockProduct={handleDeleteProduct}
        notifications={notifications}
        onMarkAllRead={() => {
          const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
          if (cloudUser) {
            unreadIds.forEach((id) => {
              runCloudWrite(markNotificationReadDoc(cloudUser.uid, id));
            });
          }
        }}
        onSelectNotification={(noti) => {
          if (!noti.read) {
            setNotifications((prev) =>
              prev.map((n) => (n.id === noti.id ? { ...n, read: true } : n))
            );
            if (cloudUser) {
              runCloudWrite(markNotificationReadDoc(cloudUser.uid, noti.id));
            }
          }
          if (noti.type === "order") setActiveTab("orders");
          else if (noti.type === "stock") {
            setActiveTab(
              noti.title.includes("รับสินค้าเข้าสต็อก")
                ? "stock-history"
                : "inventory"
            );
          } else if (noti.type === "approval") handleTabChange("settings");
        }}
        onDeleteNotification={handleDeleteNotification}
        onClearAllNotifications={handleClearAllNotifications}
        cloudStatus={cloudStatus}
        cloudUserEmail={accountIdentifier}
        cloudUserName={cloudUser?.displayName}
        onCloudSyncClick={handleSyncNow}
        onDisconnectCloud={() => void handleDisconnectCloud()}
        onSyncAllToCloud={() => void handleSyncAllToCloud()}
        onExportStoreBackupJson={handleExportStoreBackupJson}
        isSyncingCloudAll={isSyncingCloudAll || isManualSyncing}
        isStandalone={pwa.isStandalone}
        onInstallApp={() => void handleTriggerInstallApp()}
        pendingOrdersCount={pendingOrdersCount}
        readyToShipOrdersCount={readyToShipOrdersCount}
        pendingApprovalsCount={pendingApprovalsCount}
        onJumpToOrdersTab={(orderTab) => {
          setActiveOrderTab(orderTab);
          setActiveTab("orders");
        }}
        soundEnabled={soundPrefs.enabled}
        remindReadyToShip={soundPrefs.remindReadyToShip}
        onToggleSound={() => {
          unlockAudioContext();
          setSoundPrefs((prev) => {
            const nextEnabled = !prev.enabled;
            if (nextEnabled) {
              playAlertSound("important_change", { force: true });
              showToast("เปิดเสียงแจ้งเตือนร้านค้าแล้ว", "volume_up");
            } else {
              showToast("ปิดเสียงแจ้งเตือนชั่วคราวแล้ว", "volume_off");
            }
            return { ...prev, enabled: nextEnabled };
          });
        }}
        onToggleRemindReadyToShip={() => {
          setSoundPrefs((prev) => ({
            ...prev,
            remindReadyToShip: !prev.remindReadyToShip,
          }));
        }}
        onTestSound={() => {
          unlockAudioContext();
          playAlertSound("new_order", { force: true });
          showToast("ทดสอบเสียงแจ้งเตือนออเดอร์ใหม่", "notifications_active");
        }}
        onOpenShareShopLink={handleOpenShareShopLink}
        shopEnabled={shopEnabled}
        unreadCustomerChatsCount={unreadCustomerChatsCount}
      />

      <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-4 md:px-6 main-mobile-spacing">
        <AppUpdateBanner
          visible={appUpdate.updateAvailable && !appUpdate.bannerDismissed}
          isUpdating={appUpdate.isUpdating}
          onUpdateNow={() => {
            showToast("กำลังอัปเดตแอพเป็นเวอร์ชันล่าสุด...", "refresh");
            void appUpdate.applyUpdate();
          }}
          onDismiss={appUpdate.dismissBanner}
        />

        <PWAInstallBanner
          pwa={pwa}
          onTriggerInstall={() => void handleTriggerInstallApp()}
        />

        <Suspense fallback={<ViewChunkFallback />}>
        {activeTab === "dashboard" && (
          <DashboardView
            role={role}
            products={products}
            orders={orders}
            categories={categories}
            lastSyncedLabel={liveSyncDisplayLabel}
            cloudStatus={cloudStatus}
            onSyncNow={handleSyncNow}
            onQuickCreateOrder={handleQuickCreateOrder}
            onQuickCreateOrderForProduct={handleQuickCreateOrderForProduct}
            onNavigateInventory={handleNavigateInventory}
            onNavigateOrdersWithTab={(tab) => {
              setActiveOrderTab(tab);
              handleTabChange("orders");
            }}
            onSelectProductForEdit={(prod) => setEditingProduct(prod)}
            onConfirmPack={handleConfirmPack}
            onMarkReadyToShip={handleMarkReadyToShip}
            onOpenPaymentQr={(order) => setPaymentQrOrder(order)}
            onOpenShareOrder={handleOpenShareOrder}
            onOpenAttendance={() => handleTabChange("attendance")}
            attendanceRecords={attendanceRecords}
            attendanceConfig={attendanceConfig}
            onAttendanceCheckIn={handleAttendanceCheckIn}
            onAttendanceCheckOut={handleRequestAttendanceCheckOut}
            onNotify={showToast}
            onDeleteOrder={handleDeleteOrder}
            onDeleteProduct={handleDeleteProduct}
            onMarkProductWaitingRestock={handleMarkProductWaitingRestock}
            onMarkProductNoRestock={handleMarkProductNoRestock}
          />
        )}

        {activeTab === "inventory" && (
          <InventoryView
            role={role}
            products={products}
            orders={orders}
            categories={categories}
            initialStockFilter={inventoryInitialFilter}
            onConsumeInitialFilter={() => setInventoryInitialFilter(undefined)}
            lastSyncedLabel={liveSyncDisplayLabel}
            onSyncNow={handleSyncNow}
            onNotify={showToast}
            onQuickCreateOrderForProduct={handleQuickCreateOrderForProduct}
            onOpenStockHistory={() => handleTabChange("stock-history")}
            stockInCount={stockInRecords.length}
            onOpenAddProduct={() => setShowAddProductModal(true)}
            onAddCategory={handleAddCategory}
            onRenameCategory={handleRenameCategory}
            onMoveProductsCategory={handleMoveProductsCategory}
            onSelectProduct={(prod) => setEditingProduct(prod)}
            onDeleteProduct={handleDeleteProduct}
            onDeleteCategory={handleDeleteCategory}
            lastAddedProductSignal={lastAddedProductSignal}
          />
        )}

        {activeTab === "stock-history" && (
          <StockInHistoryView
            role={role}
            records={stockInRecords}
            accountingEntries={[]}
            onBackToInventory={() => handleTabChange("inventory")}
            onOpenStockIn={(mode) => setStockInModalMode(mode || "single")}
            onUpdateRecord={handleUpdateStockInRecord}
            onDeleteRecord={handleDeleteStockInRecord}
            onNotify={showToast}
          />
        )}

        {activeTab === "orders" && (
          <OrdersView
            role={role}
            orders={orders}
            products={products}
            activeOrderTab={activeOrderTab}
            onTabChange={setActiveOrderTab}
            onOpenCreateOrder={() => {
              if (cloudUser) {
                void refreshSecondaryCloudData(cloudUser.uid, ["customers"]);
              }
              setPreselectedOrderCustomer(null);
              setPreselectedOrderProduct(null);
              setShowCreateOrderModal(true);
            }}
            onToggleItemPicked={handleToggleItemPicked}
            onUpdateItemPick={handleUpdateOrderItemPick}
            onConfirmPack={handleConfirmPack}
            onMarkReadyToShip={handleMarkReadyToShip}
            onConfirmShip={handleConfirmShip}
            onOpenPrintLabel={(order) => setPrintingOrder(order)}
            onOpenPaymentQr={(order) => setPaymentQrOrder(order)}
            onOpenShareOrder={handleOpenShareOrder}
            onOpenDeliveryConfirm={(order) => setConfirmingDeliveryOrder(order)}
            onUpdateOrder={handleUpdateOrderOwner}
            onDeleteOrder={handleDeleteOrder}
            onAttachItemImage={handleAttachOrderItemImage}
            hasMoreCloudOrders={hasMoreCloudOrders}
            isLoadingMoreOrders={isLoadingMoreOrders}
            onLoadMoreOrders={() => {
              setIsLoadingMoreOrders(true);
              setOrdersFetchLimit((prev) => Math.min(500, prev + 100));
            }}
            orderChangeRequests={orderChangeRequests}
            onOpenExchangeOrder={(order) =>
              setOrderChangeModalTarget({ order, mode: "exchange" })
            }
            onOpenReturnOrder={(order) =>
              setOrderChangeModalTarget({ order, mode: "return" })
            }
            onApproveOrderChangeRequest={handleApproveOrderChangeRequest}
            onCompleteExchangeDelivery={(req) =>
              setCompletingExchangeRequest(req)
            }
            canSendShortageToChat={canSendShortageToChat}
            onNotifyCustomerShortage={handleNotifyCustomerShortage}
          />
        )}

        {activeTab === "customers" && (
          <CustomersView
            role={role}
            customers={customers}
            orders={orders}
            products={products}
            onCreateCustomer={handleCreateCustomer}
            onUpdateCustomer={handleUpdateCustomer}
            onDeleteCustomer={handleDeleteCustomer}
            onQuickCreateOrderForCustomer={handleQuickCreateOrderForCustomer}
            onImportOrderCustomers={handleImportOrderCustomers}
          />
        )}

        {activeTab === "customer-chat" && (
          <CustomerChatView
            role={role}
            ownerName={ownerName}
            cloudUid={cloudUser?.uid}
            shopToken={shopToken}
            threads={shopChatThreads}
            products={products}
            webPushSubscribed={webPushSubscribed}
            webPushBusy={webPushBusy}
            onToggleWebPush={() => void handleToggleWebPush()}
            onOpenShareShopLink={handleOpenShareShopLink}
            onNotify={showToast}
          />
        )}

        {activeTab === "attendance" && (
          <AttendanceView
            role={role}
            records={attendanceRecords}
            config={attendanceConfig}
            isLoading={isLoadingAttendance}
            onCheckIn={handleAttendanceCheckIn}
            onCheckOut={handleRequestAttendanceCheckOut}
            onUpdateRecord={handleUpdateAttendanceRecord}
            onDeleteRecord={handleDeleteAttendanceRecord}
            onUpdateConfig={handleUpdateAttendanceConfig}
            onNotify={showToast}
          />
        )}

        {(activeTab === "settings" || activeTab === "owner-auth") && (
          <SettingsView
            role={role}
            ownerName={ownerName}
            onUpdateOwnerName={(newName) => {
              setOwnerName(newName);
              if (cloudUser) {
                runCloudWrite(
                  updateWorkspaceSettings(cloudUser.uid, { ownerName: newName })
                );
              }
              showToast(`อัปเดตชื่อร้านค้าเป็น "${newName}" แล้ว`, "badge");
            }}
            storeLogoUrl={storeLogoUrl}
            onUpdateStoreLogo={(nextLogoUrl) => {
              const cleanLogo = nextLogoUrl.trim();
              setStoreLogoUrl(cleanLogo);
              try {
                if (cleanLogo) {
                  localStorage.setItem("denewstock_store_logo_url_v1", cleanLogo);
                } else {
                  localStorage.removeItem("denewstock_store_logo_url_v1");
                }
              } catch {
                // ignore storage errors
              }
              if (cloudUser) {
                runCloudWrite(
                  updateWorkspaceSettings(cloudUser.uid, {
                    storeLogoUrl: cleanLogo,
                  }),
                  "บันทึกโลโก้ร้านขึ้นคลาวด์ไม่สำเร็จ กรุณาลองใหม่"
                );
              }
              showToast(
                cleanLogo
                  ? "อัปเดตโลโก้ร้านเรียบร้อยแล้ว"
                  : "รีเซ็ตเป็นโลโก้เริ่มต้นแล้ว",
                cleanLogo ? "image" : "restart_alt"
              );
            }}
            ownerPin={ownerPin}
            onChangeOwnerPin={(newPin) => {
              setOwnerPin(newPin);
              if (cloudUser) {
                runCloudWrite(
                  updateWorkspaceSettings(cloudUser.uid, { ownerPin: newPin })
                );
              }
              showToast("เปลี่ยนรหัส PIN เจ้าของร้านเรียบร้อยแล้ว", "key");
            }}
            promptPayId={promptPayId}
            promptPayName={promptPayName}
            onUpdatePromptPayConfig={(nextPromptPayId, nextPromptPayName) =>
              handleUpdatePromptPayConfig({
                promptPayId: nextPromptPayId,
                promptPayName: nextPromptPayName,
              })
            }
            shopEnabled={shopEnabled}
            onToggleShopEnabled={handleToggleShopEnabled}
            onOpenShareShopLink={handleOpenShareShopLink}
            onSyncCustomerShopLink={handleSyncCustomerShopLink}
            isSyncingCustomerShopLink={isSyncingPublicShop}
            soundEnabled={soundPrefs.enabled}
            remindReadyToShip={soundPrefs.remindReadyToShip}
            onToggleSound={() => {
              unlockAudioContext();
              setSoundPrefs((prev) => {
                const nextEnabled = !prev.enabled;
                if (nextEnabled) {
                  playAlertSound("important_change", { force: true });
                  showToast("เปิดเสียงแจ้งเตือนร้านค้าแล้ว", "volume_up");
                } else {
                  showToast("ปิดเสียงแจ้งเตือนชั่วคราวแล้ว", "volume_off");
                }
                return { ...prev, enabled: nextEnabled };
              });
            }}
            onToggleRemindReadyToShip={() => {
              setSoundPrefs((prev) => ({
                ...prev,
                remindReadyToShip: !prev.remindReadyToShip,
              }));
            }}
            onTestSound={() => {
              unlockAudioContext();
              playAlertSound("new_order", { force: true });
              showToast("ทดสอบเสียงแจ้งเตือนออเดอร์ใหม่", "notifications_active");
            }}
            onTestChatSound={() => {
              unlockAudioContext();
              playAlertSound("customer_chat", { force: true });
              showToast("ทดสอบเสียงแจ้งเตือนแชทลูกค้าใหม่", "chat");
            }}
            webPushSupported={webPushCaps.supported}
            webPushRequiresIOSHomeScreen={webPushCaps.requiresIOSHomeScreen}
            webPushPermission={webPushCaps.permission}
            webPushSubscribed={webPushSubscribed}
            webPushDeviceCount={webPushDeviceCount}
            webPushBusy={webPushBusy}
            onToggleWebPush={() => void handleToggleWebPush()}
            onTestWebPush={() => void handleTestWebPush()}
            onOpenPwaInstallGuide={() => setShowInstallGuide(true)}
            approvalRequests={approvals}
            onApproveStockRequest={handleApproveStockRequest}
            onDeleteApprovalRequest={handleDeleteApprovalRequest}
            onClearAllApprovals={handleClearAllApprovals}
            orderChangeRequests={orderChangeRequests}
            onApproveOrderChangeRequest={handleApproveOrderChangeRequest}
            onDeleteOrderChangeRequest={handleDeleteOrderChangeRequest}
            cloudStatus={cloudStatus}
            cloudUserEmail={accountIdentifier}
            cloudUserName={cloudUser?.displayName}
            lastSyncedLabel={liveSyncDisplayLabel}
            isSyncingCloudAll={isSyncingCloudAll}
            onRefreshCloudData={handleSyncNow}
            onSyncAllToCloud={() => void handleSyncAllToCloud()}
            onClearCache={handleClearAppCache}
            updateAvailable={appUpdate.updateAvailable}
            isCheckingUpdate={appUpdate.isChecking}
            isUpdatingApp={appUpdate.isUpdating}
            onCheckAndUpdateApp={handleCheckAndUpdateApp}
            onChangeLoginPassword={async (currentPassword, newPassword) => {
              const result = await handleChangeLoginPassword(
                currentPassword,
                newPassword
              );
              if (!result.ok) {
                throw new Error(
                  result.error || "ไม่สามารถเปลี่ยนรหัสผ่านได้ กรุณาลองใหม่"
                );
              }
            }}
            onDisconnectCloud={() => void handleDisconnectCloud()}
            onSwitchToStaff={() =>
              handleRoleChange("staff", "เข้าสู่โหมดพนักงานแล้ว", "badge")
            }
            onOpenOwnerLogin={() => setShowOwnerPinModal(true)}
            backupCounts={{
              products: products.length,
              orders: orders.length,
              customers: customers.length,
              stockInRecords: stockInRecords.length,
            }}
            lastJsonBackupLabel={lastJsonBackupLabel}
            onExportStoreBackupJson={handleExportStoreBackupJson}
            onImportStoreBackupJson={handleImportStoreBackupJson}
            legacyBackupInfo={
              legacyDeviceCache
                ? {
                    productsCount: legacyDeviceCache.store.products.length,
                    imagesCount: legacyDeviceCache.imagesCount,
                    costsCount: legacyDeviceCache.costsCount,
                    ordersCount: legacyDeviceCache.store.orders.length,
                  }
                : null
            }
            onRestoreLegacyDeviceCache={handleRestoreLegacyDeviceCache}
            isStandalone={pwa.isStandalone}
            onInstallApp={() => void handleTriggerInstallApp()}
            onNotify={showToast}
          />
        )}
        </Suspense>
      </main>

      <BottomNav
        role={role}
        ownerName={ownerName}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        lowStockCount={lowStockProducts.length}
        pendingOrdersCount={pendingOrdersCount}
        pendingApprovalsCount={pendingApprovalsCount}
      />

      <OfflineIndicator />

      {/* Toast Notification */}
      <div
        className={`fixed bottom-above-nav left-4 right-4 z-50 pointer-events-none transition-all duration-200 flex justify-center ${
          toast.visible
            ? "opacity-100 translate-y-0"
            : "opacity-0 translate-y-2"
        }`}
      >
        <div className="bg-inverse-surface text-inverse-on-surface px-4 py-2.5 rounded-xl shadow-md flex items-center gap-2 max-w-sm w-full">
          <span className="material-symbols-outlined text-secondary-fixed-dim text-[20px]">
            {toast.icon}
          </span>
          <span className="text-[13px] flex-1">{toast.message}</span>
        </div>
      </div>

      {/* Modals (Lazy-loaded on demand so initial mobile bundle stays ultra-light) */}
      <Suspense fallback={null}>
      {showAddProductModal && (
        <AddProductModal
          role={role}
          products={products}
          categories={categories}
          staffNames={activeStaffNames}
          onAddCategory={handleAddCategory}
          onSwitchToBulkPaste={() => {
            setShowAddProductModal(false);
            setStockInModalMode("quick_paste");
          }}
          onSwitchToAiBill={
            role === "owner"
              ? () => {
                  setShowAddProductModal(false);
                  setStockInModalMode("ai_bill");
                }
              : undefined
          }
          onSwitchToTempBatchPhoto={() => {
            setShowAddProductModal(false);
            setShowTempBatchPhotoModal(true);
          }}
          onRestockExistingProduct={handleRestockExistingProduct}
          onClose={() => setShowAddProductModal(false)}
          onSave={handleAddProduct}
        />
      )}

      {/* [TEMPORARY] Multi-photo product importer — remove when done importing */}
      {showTempBatchPhotoModal && (
        <TempBatchPhotoImportModal
          role={role}
          products={products}
          categories={categories}
          staffNames={activeStaffNames}
          onAddCategory={handleAddCategory}
          onSaveBatch={handleAddProductsBatch}
          onClose={() => setShowTempBatchPhotoModal(false)}
        />
      )}

      {stockInModalMode && (
        <StockInModal
          role={role}
          initialMode={stockInModalMode}
          products={products}
          categories={categories}
          staffNames={activeStaffNames}
          onGetAuthToken={async () =>
            cloudUser ? await cloudUser.getIdToken() : null
          }
          onSubmitBatch={handleReceiveStockBatch}
          onNotify={showToast}
          onClose={() => setStockInModalMode(null)}
        />
      )}

      {editingProduct && (
        <EditProductModal
          key={editingProduct.id}
          product={editingProduct}
          role={role}
          categories={categories}
          staffNames={activeStaffNames}
          pendingRequest={
            approvals.find(
              (a) =>
                a.productId === editingProduct.id && a.status === "pending"
            ) || null
          }
          onClose={() => setEditingProduct(null)}
          onUpdateOwner={handleUpdateProductOwner}
          onUpdateProductDetails={handleUpdateProductDetails}
          onQuickSavePhoto={handleQuickSaveProductPhoto}
          onRequestStockChange={handleRequestStockChange}
          onDeleteProduct={handleDeleteProduct}
          onMoveProductCategory={(productId, targetCategory) =>
            handleMoveProductsCategory([productId], targetCategory)
          }
          onSwitchToOwnerAuth={() => {
            if (role === "staff") {
              setShowOwnerPinModal(true);
            } else {
              handleTabChange("settings");
            }
          }}
        />
      )}

      {showOwnerPinModal && role === "staff" && (
        <OwnerPinModal
          ownerPin={ownerPin}
          ownerName={ownerName}
          onSuccess={() => {
            setShowOwnerPinModal(false);
            handleRoleChange(
              "owner",
              "ปลดล็อกโหมดเจ้าของร้านแล้ว",
              "admin_panel_settings"
            );
          }}
          onClose={() => setShowOwnerPinModal(false)}
          onNotify={showToast}
        />
      )}

      {printingOrder && (
        <PrintLabelModal
          order={printingOrder}
          products={products}
          onClose={() => setPrintingOrder(null)}
          onPrinted={(orderId) =>
            showToast(`กำลังส่งคำสั่งพิมพ์ใบปะหน้า #${orderId}`, "print")
          }
        />
      )}

      {paymentQrOrder && (
        <OrderPaymentQrModal
          order={paymentQrOrder}
          products={products}
          role={role}
          ownerName={ownerName}
          promptPayId={promptPayId}
          promptPayName={promptPayName}
          onSavePromptPayConfig={handleUpdatePromptPayConfig}
          onNotify={showToast}
          onClose={() => setPaymentQrOrder(null)}
        />
      )}

      {sharingOrderId &&
        (() => {
          const sharingOrder = orders.find((o) => o.id === sharingOrderId);
          if (!sharingOrder || !isValidShareToken(sharingOrder.shareToken)) {
            return null;
          }
          const shareToken = sharingOrder.shareToken;
          const enrichedSharingOrder = enrichOrderWithProductImages(
            sharingOrder,
            products
          );
          return (
            <ShareOrderModal
              order={enrichedSharingOrder}
              products={products}
              storeName={ownerName || STORE_BRAND_NAME}
              shareToken={shareToken}
              publicShare={buildPublicOrderSharePayload(
                enrichedSharingOrder,
                ownerName || STORE_BRAND_NAME,
                shareToken,
                cloudUser?.uid || "local"
              )}
              isSyncing={syncingShareOrderId === sharingOrder.id}
              onUpdateShareCustomerName={(displayName) => {
                void syncPublicOrderShare(
                  { ...enrichedSharingOrder, customerName: displayName },
                  shareToken
                );
              }}
              onNotify={showToast}
              onClose={() => setSharingOrderId(null)}
            />
          );
        })()}

      {showShareShopLinkModal && isValidShareToken(shopToken) && (
        <ShareShopLinkModal
          role={role}
          storeName={ownerName || STORE_BRAND_NAME}
          shopToken={shopToken}
          shopEnabled={shopEnabled}
          catalogPreview={buildPublicShopPayload({
            shopToken,
            ownerUid: cloudUser?.uid || "local",
            storeName: ownerName || STORE_BRAND_NAME,
            enabled: shopEnabled,
            promptPayId,
            promptPayName,
            categories,
            products,
          })}
          isSyncing={isSyncingPublicShop}
          onToggleEnabled={handleToggleShopEnabled}
          onRegenerateToken={handleRegenerateShopToken}
          onForceSyncNow={() => {
            void syncPublicShopNow({ force: true }).then((ok) => {
              showToast(
                ok
                  ? "อัปเดตลิงก์สั่งซื้อลูกค้าเรียบร้อยแล้ว พร้อมแชร์ได้ทันที"
                  : "ไม่สามารถอัปเดตลิงก์ได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต",
                ok ? "cloud_done" : "error"
              );
            });
          }}
          onNotify={showToast}
          onClose={() => setShowShareShopLinkModal(false)}
        />
      )}

      {showCreateOrderModal && (
        <CreateOrderModal
          products={products}
          customers={customers}
          staffNames={activeStaffNames}
          initialCustomer={preselectedOrderCustomer}
          initialProduct={preselectedOrderProduct}
          getAuthToken={async () => {
            try {
              return cloudUser ? await cloudUser.getIdToken() : null;
            } catch {
              return null;
            }
          }}
          onClose={() => {
            setShowCreateOrderModal(false);
            setPreselectedOrderCustomer(null);
            setPreselectedOrderProduct(null);
          }}
          onCreateOrder={handleCreateOrder}
        />
      )}

      {confirmingDeliveryOrder && (
        <DeliveryConfirmModal
          order={confirmingDeliveryOrder}
          products={products}
          staffNames={activeStaffNames}
          canEdit={
            role === "owner" || !confirmingDeliveryOrder.deliveryConfirmedAt
          }
          onClose={() => setConfirmingDeliveryOrder(null)}
          onConfirm={handleConfirmDelivery}
        />
      )}

      {pendingStaffAction &&
        (() => {
          const targetOrder = orders.find(
            (o) => o.id === pendingStaffAction.orderId
          );
          const subtitle = targetOrder
            ? `#${targetOrder.id} · ${targetOrder.customerName} · ฿${targetOrder.totalThb.toLocaleString()}`
            : `#${pendingStaffAction.orderId}`;

          return (
            <StaffActionConfirmModal
              key={`${pendingStaffAction.type}-${pendingStaffAction.orderId}`}
              title="คอนเฟิร์มออเดอร์ (เริ่มแพ็คสินค้า)"
              subtitle={subtitle}
              stepHint="ระบุชื่อพนักงานผู้รับออเดอร์เพื่อย้ายไปสถานะกำลังแพ็ค และเริ่มหยิบสินค้าตามรายการ"
              confirmLabel="ยืนยันคอนเฟิร์มออเดอร์"
              confirmIcon="check_circle"
              confirmTone="primary"
              staffNames={activeStaffNames}
              onClose={() => setPendingStaffAction(null)}
              onConfirm={(staffName) => {
                const action = pendingStaffAction;
                setPendingStaffAction(null);
                executeConfirmPack(action.orderId, staffName);
              }}
            />
          );
        })()}

      {orderChangeModalTarget && (
        <OrderChangeRequestModal
          order={orderChangeModalTarget.order}
          mode={orderChangeModalTarget.mode}
          products={products}
          staffNames={activeStaffNames}
          onClose={() => setOrderChangeModalTarget(null)}
          onSubmit={handleSubmitOrderChangeRequest}
        />
      )}

      {completingExchangeRequest && (
        <StaffActionConfirmModal
          key={`complete-exchange-${completingExchangeRequest.id}`}
          title="บันทึกส่งเปลี่ยนสินค้าเสร็จแล้ว"
          subtitle={`#${completingExchangeRequest.orderId} · ${completingExchangeRequest.customerName}`}
          stepHint="กรอกชื่อพนักงานผู้ส่งเปลี่ยนสินค้าคืนให้ลูกค้าเรียบร้อยแล้ว"
          confirmLabel="ยืนยันส่งเปลี่ยนเสร็จแล้ว"
          confirmIcon="local_shipping"
          confirmTone="secondary"
          staffNames={activeStaffNames}
          onClose={() => setCompletingExchangeRequest(null)}
          onConfirm={(staffName) => {
            const reqId = completingExchangeRequest.id;
            setCompletingExchangeRequest(null);
            handleCompleteExchangeDelivery(reqId, staffName);
          }}
        />
      )}

      {checkoutReportTarget && (
        <DailyWorkReportModal
          record={checkoutReportTarget}
          isSubmitting={isSubmittingCheckoutReport}
          onClose={() => {
            if (!isSubmittingCheckoutReport) {
              setCheckoutReportTarget(null);
            }
          }}
          onConfirm={(report) =>
            handleCompleteAttendanceCheckOut(checkoutReportTarget.id, report)
          }
        />
      )}

      {showInstallGuide && (
        <PWAInstallGuideModal
          open={showInstallGuide}
          onClose={() => setShowInstallGuide(false)}
          isIOS={pwa.isIOS}
          isAndroid={pwa.isAndroid}
        />
      )}
      </Suspense>
    </div>
  );
}
