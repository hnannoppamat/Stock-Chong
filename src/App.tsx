import { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, User } from "firebase/auth";
import { BottomNav } from "./components/BottomNav";
import { CustomersView } from "./components/CustomersView";
import { DashboardView } from "./components/DashboardView";
import { Header } from "./components/Header";
import { InventoryView } from "./components/InventoryView";
import { LoginScreen } from "./components/LoginScreen";
import {
  AddProductModal,
  CreateOrderModal,
  DeliveryConfirmModal,
  EditProductModal,
  PrintLabelModal,
} from "./components/Modals";
import { MultiDeviceModal } from "./components/MultiDeviceModal";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { OrderPaymentQrModal } from "./components/OrderPaymentQrModal";
import { OrdersView } from "./components/OrdersView";
import { OwnerAuthView } from "./components/OwnerAuthView";
import { OwnerPinModal } from "./components/OwnerPinModal";
import { PublicOrderStatusView } from "./components/PublicOrderStatusView";
import { PublicShopOrderView } from "./components/PublicShopOrderView";
import {
  PWAInstallBanner,
  PWAInstallGuideModal,
} from "./components/PWAInstallPrompt";
import { ShareOrderModal } from "./components/ShareOrderModal";
import { ShareShopLinkModal } from "./components/ShareShopLinkModal";
import { StockInHistoryView } from "./components/StockInHistoryView";
import { StockInBatchPayload, StockInModal } from "./components/StockInModal";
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
  getPushPermissionState,
  hasSentSessionInitialLowStockPush,
  loadPushEnabledPreference,
  markSessionInitialLowStockPushSent,
  PushPermissionState,
  requestBrowserPushPermission,
  savePushEnabledPreference,
  sendLowStockPushNotification,
  sendPushEnabledConfirmation,
} from "./utils/pushNotifications";
import {
  exportStoreBackupJson,
  formatBackupSize,
  loadLastJsonBackupLabel,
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
  isPasswordAuthUser,
  registerWithUsernamePassword,
  signInWithUsernamePassword,
  signOutUser,
} from "./firebase";
import {
  confirmOrderDeliveryDoc,
  confirmOrderShipDoc,
  createAccountingDoc,
  createApprovalDoc,
  createCustomerDoc,
  createNotificationDoc,
  createOrderDoc,
  createProductDoc,
  createStockInRecordDoc,
  deleteAccountingDoc,
  deleteApprovalDoc,
  deleteCustomerDoc,
  deleteDeviceSessionDoc,
  deleteDocsBatch,
  deleteNotificationDoc,
  deleteOrderDoc,
  deleteProductDoc,
  deletePublicOrderShareDoc,
  deleteStockInRecordDoc,
  ensureUserWorkspace,
  markIncomingShopOrderStatus,
  markNotificationReadDoc,
  markOrderReadyToShipDoc,
  packOrderDoc,
  resolveApprovalDoc,
  saveOrderShareTokenDoc,
  subscribeApprovals,
  subscribeCustomers,
  subscribeDevices,
  subscribeIncomingShopOrders,
  subscribeNotifications,
  subscribeOrders,
  subscribeProducts,
  subscribeStockInRecords,
  subscribeWorkspace,
  syncFullWorkspaceToCloud,
  updateAccountingDoc,
  updateCustomerDoc,
  updateOrderItemsDoc,
  updateProductDoc,
  updateWorkspaceSettings,
  upsertDeviceSessionDoc,
  upsertPublicOrderShareDoc,
  upsertPublicShopDoc,
} from "./services/firestoreService";
import {
  AccountingEntry,
  AppNotification,
  ConnectedDevice,
  CourierName,
  Customer,
  DeliveryConfirmationMethod,
  IncomingShopOrder,
  LiveActivityEvent,
  LiveExchangeRate,
  LiveStoreSnapshot,
  Order,
  OrderFulfillmentType,
  OrderItem,
  OrdersTab,
  ProductItem,
  RoleMode,
  ShippingOption,
  StockApprovalColorChange,
  StockApprovalRequest,
  StockInRecord,
  StockInRecordItem,
  TabId,
} from "./types";
import {
  detectDeviceFormFactor,
  getOrCreateDeviceId,
  getSavedDeviceName,
  LiveConnectionStatus,
  LiveSyncClient,
  RemoteLiveAction,
  saveDeviceName,
} from "./utils/liveSync";
import {
  enrichOrderWithProductImages,
  findMatchingProductForOrderItem,
  resolveOrderItemImage,
} from "./utils/orderItemImage";
import {
  buildPublicOrderSharePayload,
  deletePublicOrderShareFromServer,
  generateOrderShareToken,
  getTrackTokenFromLocation,
  isValidShareToken,
  publishPublicOrderShareToServer,
} from "./utils/orderShare";
import {
  buildPublicShopPayload,
  fetchPendingShopOrdersFromServer,
  generateShopToken,
  getShopTokenFromLocation,
  markServerShopOrderImported,
  syncPublicShopToServer,
} from "./utils/shopOrderLink";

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

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function App() {
  const [publicTrackToken, setPublicTrackToken] = useState<string | null>(() =>
    getTrackTokenFromLocation()
  );
  const [publicShopToken, setPublicShopToken] = useState<string | null>(() =>
    getShopTokenFromLocation()
  );

  useEffect(() => {
    const syncPublicRoutes = () => {
      setPublicTrackToken(getTrackTokenFromLocation());
      setPublicShopToken(getShopTokenFromLocation());
    };
    window.addEventListener("popstate", syncPublicRoutes);
    return () => window.removeEventListener("popstate", syncPublicRoutes);
  }, []);

  if (publicShopToken) {
    return <PublicShopOrderView shopToken={publicShopToken} />;
  }

  if (publicTrackToken) {
    return <PublicOrderStatusView shareToken={publicTrackToken} />;
  }

  return <DenewStockApp />;
}

function DenewStockApp() {
  // Device identity & authenticated live multi-device sync
  const [deviceId] = useState<string>(() => getOrCreateDeviceId());
  const [deviceType] = useState(() => detectDeviceFormFactor());
  const [deviceName, setDeviceName] = useState<string>(() =>
    getSavedDeviceName(detectDeviceFormFactor())
  );
  const [liveStatus, setLiveStatus] =
    useState<LiveConnectionStatus>("offline");
  const [liveDevices, setLiveDevices] = useState<ConnectedDevice[]>([]);
  const [cloudDevices, setCloudDevices] = useState<ConnectedDevice[]>([]);
  const [liveEvents, setLiveEvents] = useState<LiveActivityEvent[]>([]);
  const [liveLatencyMs, setLiveLatencyMs] = useState<number | null>(null);
  const [liveCnyRate, setLiveCnyRate] = useState<LiveExchangeRate | null>(null);
  const [isRefreshingRate, setIsRefreshingRate] = useState(false);
  const [showMultiDeviceModal, setShowMultiDeviceModal] = useState(false);

  const [activeTab, setActiveTab] = useState<TabId>("dashboard");
  const [inventoryInitialFilter, setInventoryInitialFilter] = useState<
    "all" | "low" | undefined
  >(undefined);
  // Staff mode by default after Username & Password login; Owner mode unlocks via 4-digit PIN
  const [role, setRole] = useState<RoleMode>("staff");
  const [ownerName, setOwnerName] = useState<string>(DEFAULT_OWNER_NAME);
  const [ownerPin, setOwnerPin] = useState<string>(DEFAULT_OWNER_PIN);
  const [promptPayId, setPromptPayId] = useState<string>("");
  const [promptPayName, setPromptPayName] = useState<string>("");
  const [shopToken, setShopToken] = useState<string>("");
  const [shopEnabled, setShopEnabled] = useState<boolean>(true);
  const [showShareShopLinkModal, setShowShareShopLinkModal] = useState(false);
  const [isSyncingPublicShop, setIsSyncingPublicShop] = useState(false);
  const importedIncomingOrderIdsRef = useRef<Set<string>>(new Set());
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [categories, setCategories] = useState<string[]>(INITIAL_CATEGORIES);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [approvals, setApprovals] = useState<StockApprovalRequest[]>([]);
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
  const [lastJsonBackupLabel, setLastJsonBackupLabel] = useState<string | null>(
    () => loadLastJsonBackupLabel()
  );

  const accountRoomId = cloudUser ? `acct-${cloudUser.uid}` : "";
  const accountIdentifier = formatAccountIdentifier(cloudUser);

  const [activeOrderTab, setActiveOrderTab] = useState<OrdersTab>("pending");
  const [showCreateOrderModal, setShowCreateOrderModal] = useState(false);
  const [preselectedOrderCustomer, setPreselectedOrderCustomer] =
    useState<Customer | null>(null);
  const [preselectedOrderProduct, setPreselectedOrderProduct] =
    useState<ProductItem | null>(null);
  const [lastSyncedLabel, setLastSyncedLabel] = useState<string>("เมื่อสักครู่");

  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [stockInModalMode, setStockInModalMode] = useState<
    "single" | "quick_paste" | null
  >(null);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(
    null
  );
  const [printingOrder, setPrintingOrder] = useState<Order | null>(null);
  const [paymentQrOrder, setPaymentQrOrder] = useState<Order | null>(null);
  const [sharingOrderId, setSharingOrderId] = useState<string | null>(null);
  const [syncingShareOrderId, setSyncingShareOrderId] = useState<string | null>(
    null
  );
  const [confirmingDeliveryOrder, setConfirmingDeliveryOrder] =
    useState<Order | null>(null);
  const [showOwnerPinModal, setShowOwnerPinModal] = useState(false);
  const pwa = usePWAInstall();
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

  // Browser / PWA Push Notification state for Low-Stock Threshold alerts
  const [pushPermission, setPushPermission] = useState<PushPermissionState>(
    () => getPushPermissionState()
  );
  const [pushEnabled, setPushEnabled] = useState<boolean>(() =>
    loadPushEnabledPreference()
  );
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

  useEffect(() => {
    savePushEnabledPreference(pushEnabled);
  }, [pushEnabled]);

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
    showMultiDeviceModal ||
      showAddProductModal ||
      stockInModalMode ||
      editingProduct ||
      showOwnerPinModal ||
      printingOrder ||
      paymentQrOrder ||
      sharingOrderId ||
      showShareShopLinkModal ||
      showCreateOrderModal ||
      confirmingDeliveryOrder ||
      showInstallGuide
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.toggle("modal-scroll-locked", anyModalOpen);
    return () => {
      document.body.classList.remove("modal-scroll-locked");
    };
  }, [anyModalOpen]);

  const [toast, setToast] = useState<{
    visible: boolean;
    message: string;
    icon: string;
  }>({ visible: false, message: "", icon: "check_circle" });

  // Refs to access freshest state inside WebSocket & Firestore callbacks without re-subscribing
  const liveClientRef = useRef<LiveSyncClient | null>(null);
  const cloudUserRef = useRef<User | null>(null);
  cloudUserRef.current = cloudUser;

  const cloudStatusRef = useRef<"connected" | "connecting" | "local">(cloudStatus);
  cloudStatusRef.current = cloudStatus;

  const lastPersistedCacheRef = useRef<string>("");

  const roleRef = useRef<RoleMode>(role);
  roleRef.current = role;

  const deviceNameRef = useRef<string>(deviceName);
  deviceNameRef.current = deviceName;

  const accountRoomIdRef = useRef<string>(accountRoomId);
  accountRoomIdRef.current = accountRoomId;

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
    setNotifications(store.notifications);
    setAccountingEntries(store.accountingEntries);
    setStockInRecords(store.stockInRecords);
  };

  const resetStoreToEmpty = () => {
    applyStoreState(createEmptyStore());
    importedIncomingOrderIdsRef.current = new Set();
    setRole("staff");
    setActiveTab("dashboard");
    setShowMultiDeviceModal(false);
    setShowShareShopLinkModal(false);
    setEditingProduct(null);
    setPrintingOrder(null);
    setPaymentQrOrder(null);
    setConfirmingDeliveryOrder(null);
    setShowAddProductModal(false);
    setStockInModalMode(null);
    setShowCreateOrderModal(false);
  };

  // Merge WebSocket account room devices + Firestore cloud devices (deduplicated by deviceId)
  const mergedDevices = useMemo<ConnectedDevice[]>(() => {
    if (!cloudUser) return [];
    const byId = new Map<string, ConnectedDevice>();
    for (const dev of cloudDevices) {
      byId.set(dev.deviceId, dev);
    }
    for (const dev of liveDevices) {
      byId.set(dev.deviceId, dev);
    }
    if (!byId.has(deviceId)) {
      byId.set(deviceId, {
        deviceId,
        deviceName,
        deviceType,
        roleMode: role,
        roomId: accountRoomId,
        lastActiveAt: Date.now(),
        source: "live",
      });
    }
    return Array.from(byId.values()).sort((a, b) => {
      if (a.deviceId === deviceId) return -1;
      if (b.deviceId === deviceId) return 1;
      return b.lastActiveAt - a.lastActiveAt;
    });
  }, [
    cloudUser,
    cloudDevices,
    liveDevices,
    deviceId,
    deviceName,
    deviceType,
    role,
    accountRoomId,
  ]);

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

  const fetchLiveCnyRate = async (force = false) => {
    setIsRefreshingRate(true);
    try {
      const res = await fetch(
        `/api/rates/cny-thb${force ? "?refresh=1" : ""}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        pair?: string;
        rate?: number;
        updatedAt?: string;
        source?: string;
        isFallback?: boolean;
      };
      if (data.ok && typeof data.rate === "number" && Number.isFinite(data.rate)) {
        setLiveCnyRate({
          pair: data.pair || "CNY/THB",
          rate: data.rate,
          updatedAt: data.updatedAt || new Date().toISOString(),
          source: data.source || "Live FX",
          isFallback: Boolean(data.isFallback),
        });
      }
    } catch {
      // Keep last known rate if temporarily offline
    } finally {
      setIsRefreshingRate(false);
    }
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

  const emitLiveAction = (action: string, payload: Record<string, unknown>) => {
    liveClientRef.current?.sendAction(
      action,
      payload,
      Boolean(cloudUserRef.current)
    );
  };

  // Mirror an incoming WebSocket action from another device up to Firestore if this device is cloud-connected
  const mirrorRemoteActionToCloud = (event: RemoteLiveAction) => {
    const uid = cloudUserRef.current?.uid;
    if (!uid || event.syncedToCloud || event.senderDeviceId === deviceId) return;

    const p = event.payload;
    switch (event.action) {
      case "product:create": {
        const prod = p.product as ProductItem | undefined;
        if (prod?.id) {
          const { id, updatedAt: _u, ...rest } = prod;
          runCloudWrite(createProductDoc(uid, id, rest));
        }
        break;
      }
      case "product:update": {
        const productId = p.productId as string | undefined;
        const updates = p.updates as Partial<ProductItem> | undefined;
        if (productId && updates) {
          runCloudWrite(
            updateProductDoc(uid, productId, {
              ...(updates.name !== undefined ? { name: updates.name } : {}),
              ...(updates.sku !== undefined ? { sku: updates.sku } : {}),
              ...(updates.category !== undefined
                ? { category: updates.category }
                : {}),
              ...(updates.stock !== undefined ? { stock: updates.stock } : {}),
              ...(updates.lowThreshold !== undefined
                ? { lowThreshold: updates.lowThreshold }
                : {}),
              ...(updates.landedCostThb !== undefined
                ? { landedCostThb: updates.landedCostThb }
                : {}),
              ...(updates.sellPriceThb !== undefined
                ? { sellPriceThb: updates.sellPriceThb }
                : {}),
              ...(updates.imageUrl !== undefined
                ? { imageUrl: updates.imageUrl }
                : {}),
              ...(updates.colors !== undefined ? { colors: updates.colors } : {}),
              updatedAtLabel: updates.updatedAt || "เมื่อสักครู่",
            })
          );
        }
        break;
      }
      case "product:delete": {
        if (typeof p.productId === "string") {
          runCloudWrite(deleteProductDoc(uid, p.productId));
        }
        break;
      }
      case "category:add": {
        const cat = p.categoryName as string | undefined;
        if (cat && !localSnapshotRef.current.categories.includes(cat)) {
          runCloudWrite(
            updateWorkspaceSettings(uid, {
              categories: [...localSnapshotRef.current.categories, cat],
            })
          );
        }
        break;
      }
      case "category:rename": {
        const oldName = typeof p.oldName === "string" ? p.oldName.trim() : "";
        const newName = typeof p.newName === "string" ? p.newName.trim().slice(0, 80) : "";
        if (oldName && newName && oldName !== newName) {
          const curCats = localSnapshotRef.current.categories;
          const existsNew = curCats.includes(newName);
          const nextCategories = existsNew
            ? curCats.filter((c) => c !== oldName)
            : curCats.includes(oldName)
              ? curCats.map((c) => (c === oldName ? newName : c))
              : [...curCats, newName].slice(0, 40);
          runCloudWrite(updateWorkspaceSettings(uid, { categories: nextCategories }));
          localSnapshotRef.current.products
            .filter((prod) => prod.category.trim() === oldName)
            .forEach((prod) => {
              runCloudWrite(
                updateProductDoc(uid, prod.id, {
                  category: newName,
                  updatedAtLabel: "เมื่อสักครู่",
                })
              );
            });
        }
        break;
      }
      case "category:delete": {
        const cat = p.categoryName as string | undefined;
        if (cat) {
          const remaining = localSnapshotRef.current.categories.filter(
            (c) => c !== cat
          );
          if (remaining.length > 0) {
            runCloudWrite(updateWorkspaceSettings(uid, { categories: remaining }));
          }
        }
        break;
      }
      case "order:create": {
        const order = p.order as Order | undefined;
        if (order?.id) {
          runCloudWrite(createOrderDoc(uid, order));
        }
        const acc = p.accountingEntry as AccountingEntry | undefined;
        if (acc?.id) {
          const { id, ...rest } = acc;
          runCloudWrite(createAccountingDoc(uid, id, rest));
        }
        const noti = p.notification as AppNotification | undefined;
        if (noti?.id) {
          runCloudWrite(createNotificationDoc(uid, noti));
        }
        break;
      }
      case "order:pack": {
        const orderId = p.orderId as string | undefined;
        const items = p.items as OrderItem[] | undefined;
        const updatedProducts = p.updatedProducts as ProductItem[] | undefined;
        if (orderId && Array.isArray(items)) {
          runCloudWrite(packOrderDoc(uid, orderId, items));
        }
        if (Array.isArray(updatedProducts)) {
          updatedProducts.forEach((prod) => {
            runCloudWrite(
              updateProductDoc(uid, prod.id, {
                stock: prod.stock,
                ...(prod.colors ? { colors: prod.colors } : {}),
                updatedAtLabel: "ตัดสต็อกอัตโนมัติ",
              })
            );
          });
        }
        break;
      }
      case "order:ready_to_ship": {
        if (typeof p.orderId === "string") {
          runCloudWrite(markOrderReadyToShipDoc(uid, p.orderId));
        }
        break;
      }
      case "order:ship": {
        const orderId = p.orderId as string | undefined;
        const updates = p.updates as
          | {
              shippingOption: ShippingOption;
              carrierName?: string;
              courier?: CourierName;
              trackingCode?: string;
            }
          | undefined;
        if (orderId && updates?.shippingOption) {
          runCloudWrite(confirmOrderShipDoc(uid, orderId, updates));
        }
        break;
      }
      case "order:confirm_delivery": {
        const orderId = p.orderId as string | undefined;
        const updates = p.updates as
          | {
              deliveryMethod?: DeliveryConfirmationMethod;
              deliveryProofImage?: string;
              cashReceivedThb?: number;
              deliveryNote?: string;
              deliveryConfirmedAt?: string;
            }
          | undefined;
        if (orderId && updates?.deliveryMethod) {
          runCloudWrite(
            confirmOrderDeliveryDoc(uid, {
              orderId,
              method: updates.deliveryMethod,
              proofImage: updates.deliveryProofImage,
              cashReceivedThb: updates.cashReceivedThb,
              note: updates.deliveryNote,
              confirmedAt: updates.deliveryConfirmedAt || "เมื่อสักครู่",
            })
          );
        }
        break;
      }
      case "order:delete": {
        if (typeof p.orderId === "string") {
          runCloudWrite(deleteOrderDoc(uid, p.orderId));
        }
        break;
      }
      case "approval:create": {
        const approval = p.approval as StockApprovalRequest | undefined;
        if (approval?.id) {
          runCloudWrite(createApprovalDoc(uid, approval));
        }
        const noti = p.notification as AppNotification | undefined;
        if (noti?.id) {
          runCloudWrite(createNotificationDoc(uid, noti));
        }
        break;
      }
      case "approval:resolve": {
        const reqId = p.reqId as string | undefined;
        const approve = Boolean(p.approve);
        const updatedProduct = p.updatedProduct as ProductItem | undefined;
        if (reqId) {
          runCloudWrite(
            resolveApprovalDoc(uid, reqId, approve ? "approved" : "rejected")
          );
        }
        if (approve && updatedProduct?.id) {
          runCloudWrite(
            updateProductDoc(uid, updatedProduct.id, {
              stock: updatedProduct.stock,
              updatedAtLabel: "เมื่อสักครู่",
            })
          );
        }
        break;
      }
      case "approval:delete": {
        if (typeof p.reqId === "string") {
          runCloudWrite(deleteApprovalDoc(uid, p.reqId));
        }
        break;
      }
      case "customer:create": {
        const cust = p.customer as Customer | undefined;
        if (cust?.id) {
          const { id, ...rest } = cust;
          runCloudWrite(createCustomerDoc(uid, id, rest));
        }
        break;
      }
      case "customer:update": {
        const customerId = p.customerId as string | undefined;
        const updates = p.updates as Partial<Customer> | undefined;
        if (customerId && updates) {
          runCloudWrite(updateCustomerDoc(uid, customerId, updates));
        }
        break;
      }
      case "customer:delete": {
        if (typeof p.customerId === "string") {
          runCloudWrite(deleteCustomerDoc(uid, p.customerId));
        }
        break;
      }
      case "accounting:create": {
        const entry = p.entry as AccountingEntry | undefined;
        if (entry?.id) {
          const { id, ...rest } = entry;
          runCloudWrite(createAccountingDoc(uid, id, rest));
        }
        break;
      }
      case "accounting:update": {
        const entryId = p.entryId as string | undefined;
        const updates = p.updates as Omit<AccountingEntry, "id"> | undefined;
        if (entryId && updates) {
          runCloudWrite(updateAccountingDoc(uid, entryId, updates));
        }
        break;
      }
      case "accounting:delete": {
        if (typeof p.entryId === "string") {
          runCloudWrite(deleteAccountingDoc(uid, p.entryId));
        }
        break;
      }
      case "stock_in:create": {
        const record = p.record as StockInRecord | undefined;
        if (record?.id) {
          const { id, createdAtMillis: _c, ...rest } = record;
          runCloudWrite(createStockInRecordDoc(uid, id, rest));
        }
        break;
      }
      case "stock_in:delete": {
        if (typeof p.recordId === "string") {
          runCloudWrite(deleteStockInRecordDoc(uid, p.recordId));
        }
        break;
      }
      case "notification:create": {
        const noti = p.notification as AppNotification | undefined;
        if (noti?.id) {
          runCloudWrite(createNotificationDoc(uid, noti));
        }
        break;
      }
      case "settings:update": {
        const updates: Partial<{
          ownerName: string;
          ownerPin: string;
          promptPayId: string;
          promptPayName: string;
        }> = {};
        if (typeof p.ownerName === "string") updates.ownerName = p.ownerName;
        if (typeof p.ownerPin === "string") updates.ownerPin = p.ownerPin;
        if (typeof p.promptPayId === "string") updates.promptPayId = p.promptPayId;
        if (typeof p.promptPayName === "string") updates.promptPayName = p.promptPayName;
        if (Object.keys(updates).length > 0) {
          runCloudWrite(updateWorkspaceSettings(uid, updates));
        }
        break;
      }
      default:
        break;
    }
  };

  // Apply incoming WebSocket event idempotently to local React state
  const applyRemoteLiveAction = (event: RemoteLiveAction) => {
    const p = event.payload;
    const isFromOtherDevice = event.senderDeviceId !== deviceId;

    switch (event.action) {
      case "product:create": {
        const product = p.product as ProductItem | undefined;
        if (!product?.id) return;
        setProducts((prev) =>
          prev.some((item) => item.id === product.id) ? prev : [product, ...prev]
        );
        if (isFromOtherDevice) {
          triggerAlertSound("important_change");
          showToast(
            `${event.senderDeviceName} เพิ่มสินค้า "${product.name}"`,
            "add_box"
          );
        }
        break;
      }

      case "product:update": {
        const productId = p.productId as string | undefined;
        const updates = p.updates as Partial<ProductItem> | undefined;
        if (!productId || !updates) return;
        setProducts((prev) =>
          prev.map((prod) =>
            prod.id === productId ? { ...prod, ...updates } : prod
          )
        );
        setEditingProduct((prev) =>
          prev && prev.id === productId ? { ...prev, ...updates } : prev
        );
        if (isFromOtherDevice) {
          triggerAlertSound("important_change");
        }
        break;
      }

      case "product:delete": {
        const productId = p.productId as string | undefined;
        if (!productId) return;
        setProducts((prev) => prev.filter((prod) => prod.id !== productId));
        setApprovals((prev) => prev.filter((a) => a.productId !== productId));
        setEditingProduct((prev) => (prev?.id === productId ? null : prev));
        break;
      }

      case "category:add": {
        const categoryName = p.categoryName as string | undefined;
        if (!categoryName) return;
        setCategories((prev) =>
          prev.includes(categoryName) ? prev : [...prev, categoryName]
        );
        break;
      }

      case "category:rename": {
        const oldName = typeof p.oldName === "string" ? p.oldName.trim() : "";
        const newName = typeof p.newName === "string" ? p.newName.trim().slice(0, 80) : "";
        if (!oldName || !newName || oldName === newName) return;
        setCategories((prev) => {
          const existsNew = prev.includes(newName);
          if (existsNew) return prev.filter((c) => c !== oldName);
          if (prev.includes(oldName)) {
            return prev.map((c) => (c === oldName ? newName : c));
          }
          return [...prev, newName].slice(0, 40);
        });
        setProducts((prev) =>
          prev.map((prod) =>
            prod.category.trim() === oldName
              ? { ...prod, category: newName, updatedAt: "เมื่อสักครู่" }
              : prod
          )
        );
        break;
      }

      case "category:delete": {
        const categoryName = p.categoryName as string | undefined;
        const fallbackCategory = p.fallbackCategory as string | undefined;
        if (!categoryName) return;
        setCategories((prev) => prev.filter((c) => c !== categoryName));
        if (fallbackCategory) {
          setProducts((prev) =>
            prev.map((prod) =>
              prod.category === categoryName
                ? { ...prod, category: fallbackCategory }
                : prod
            )
          );
        }
        break;
      }

      case "order:create": {
        const order = p.order as Order | undefined;
        if (!order?.id) return;
        setOrders((prev) =>
          prev.some((o) => o.id === order.id) ? prev : [order, ...prev]
        );
        const acc = p.accountingEntry as AccountingEntry | undefined;
        if (acc?.id) {
          setAccountingEntries((prev) =>
            prev.some((e) => e.id === acc.id) ? prev : [acc, ...prev]
          );
        }
        const noti = p.notification as AppNotification | undefined;
        if (noti?.id) {
          setNotifications((prev) =>
            prev.some((n) => n.id === noti.id)
              ? prev
              : [noti, ...prev].slice(0, 50)
          );
        }
        if (isFromOtherDevice) {
          triggerAlertSound("new_order");
          showToast(
            `ออเดอร์ใหม่ #${order.id} จาก ${event.senderDeviceName}`,
            "add_shopping_cart"
          );
        }
        break;
      }

      case "order:toggle_pick": {
        const orderId = p.orderId as string | undefined;
        const itemIndex = p.itemIndex as number | undefined;
        if (!orderId || typeof itemIndex !== "number") return;
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId && o.status !== "shipped"
              ? {
                  ...o,
                  items: o.items.map((item, idx) =>
                    idx === itemIndex ? { ...item, picked: !item.picked } : item
                  ),
                }
              : o
          )
        );
        break;
      }

      case "order:pack": {
        const orderId = p.orderId as string | undefined;
        const updatedProducts = p.updatedProducts as ProductItem[] | undefined;
        const items = p.items as OrderItem[] | undefined;
        if (!orderId) return;
        if (Array.isArray(updatedProducts) && updatedProducts.length > 0) {
          const updatedMap = new Map(updatedProducts.map((u) => [u.id, u]));
          setProducts((prev) =>
            prev.map((prod) => updatedMap.get(prod.id) ?? prod)
          );
        }
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  status: "packing",
                  items: Array.isArray(items)
                    ? items
                    : o.items.map((i) => ({ ...i, picked: true })),
                }
              : o
          )
        );
        if (isFromOtherDevice) {
          triggerAlertSound("important_change");
          showToast(
            `${event.senderDeviceName} แพ็ค #${orderId} และตัดสต็อกแล้ว`,
            "inventory_2"
          );
        }
        break;
      }

      case "order:ready_to_ship": {
        const orderId = p.orderId as string | undefined;
        if (!orderId) return;
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, status: "ready_to_ship" } : o
          )
        );
        const noti = p.notification as AppNotification | undefined;
        if (noti?.id) {
          setNotifications((prev) =>
            prev.some((n) => n.id === noti.id)
              ? prev
              : [noti, ...prev].slice(0, 50)
          );
        }
        if (isFromOtherDevice) {
          triggerAlertSound("ready_to_ship");
          showToast(
            `ออเดอร์ #${orderId} รอการจัดส่งแล้ว (${event.senderDeviceName})`,
            "outbox"
          );
        }
        break;
      }

      case "order:ship": {
        const orderId = p.orderId as string | undefined;
        const updates = p.updates as Partial<Order> | undefined;
        if (!orderId || !updates) return;
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, ...updates, status: "shipped" } : o
          )
        );
        if (isFromOtherDevice) {
          triggerAlertSound("important_change");
          showToast(
            `${event.senderDeviceName} จัดส่งออเดอร์ #${orderId} แล้ว`,
            "local_shipping"
          );
        }
        break;
      }

      case "order:confirm_delivery": {
        const orderId = p.orderId as string | undefined;
        const updates = p.updates as Partial<Order> | undefined;
        if (!orderId || !updates) return;
        setOrders((prev) =>
          prev.map((o) => (o.id === orderId ? { ...o, ...updates } : o))
        );
        break;
      }

      case "order:delete": {
        const orderId = p.orderId as string | undefined;
        if (!orderId) return;
        setOrders((prev) => prev.filter((o) => o.id !== orderId));
        setPrintingOrder((prev) => (prev?.id === orderId ? null : prev));
        setPaymentQrOrder((prev) => (prev?.id === orderId ? null : prev));
        setConfirmingDeliveryOrder((prev) =>
          prev?.id === orderId ? null : prev
        );
        break;
      }

      case "approval:create": {
        const approval = p.approval as StockApprovalRequest | undefined;
        if (!approval?.id) return;
        setApprovals((prev) =>
          prev.some((a) => a.id === approval.id) ? prev : [approval, ...prev]
        );
        const noti = p.notification as AppNotification | undefined;
        if (noti?.id) {
          setNotifications((prev) =>
            prev.some((n) => n.id === noti.id)
              ? prev
              : [noti, ...prev].slice(0, 50)
          );
        }
        if (isFromOtherDevice) {
          triggerAlertSound("urgent_alert");
          showToast(
            `คำขออนุมัติปรับสต็อก ${approval.sku} จาก ${event.senderDeviceName}`,
            "approval"
          );
        }
        break;
      }

      case "approval:resolve": {
        const reqId = p.reqId as string | undefined;
        const approve = Boolean(p.approve);
        const updatedProduct = p.updatedProduct as ProductItem | undefined;
        if (!reqId) return;
        setApprovals((prev) =>
          prev.map((a) =>
            a.id === reqId
              ? { ...a, status: approve ? "approved" : "rejected" }
              : a
          )
        );
        if (approve && updatedProduct?.id) {
          setProducts((prev) =>
            prev.map((prod) =>
              prod.id === updatedProduct.id ? updatedProduct : prod
            )
          );
        }
        if (isFromOtherDevice) {
          triggerAlertSound("important_change");
          showToast(
            approve
              ? `เจ้าของร้านอนุมัติคำขอ #${reqId} แล้ว (อัปเดตสต็อกทันที)`
              : `เจ้าของร้านปฏิเสธคำขอ #${reqId}`,
            approve ? "check_circle" : "cancel"
          );
        }
        break;
      }

      case "approval:delete": {
        const reqId = p.reqId as string | undefined;
        if (!reqId) return;
        setApprovals((prev) => prev.filter((a) => a.id !== reqId));
        break;
      }

      case "approval:clear": {
        setApprovals([]);
        break;
      }

      case "customer:create": {
        const customer = p.customer as Customer | undefined;
        if (!customer?.id) return;
        setCustomers((prev) =>
          prev.some((c) => c.id === customer.id) ? prev : [customer, ...prev]
        );
        break;
      }

      case "customer:update": {
        const customerId = p.customerId as string | undefined;
        const updates = p.updates as Partial<Customer> | undefined;
        if (!customerId || !updates) return;
        setCustomers((prev) =>
          prev.map((c) => (c.id === customerId ? { ...c, ...updates } : c))
        );
        break;
      }

      case "customer:delete": {
        const customerId = p.customerId as string | undefined;
        if (!customerId) return;
        setCustomers((prev) => prev.filter((c) => c.id !== customerId));
        break;
      }

      case "customer:import": {
        const incoming = p.customers as Customer[] | undefined;
        if (!Array.isArray(incoming)) return;
        setCustomers((prev) => {
          const existingIds = new Set(prev.map((c) => c.id));
          const toAdd = incoming.filter((c) => !existingIds.has(c.id));
          return toAdd.length > 0 ? [...toAdd, ...prev] : prev;
        });
        break;
      }

      case "accounting:create": {
        const entry = p.entry as AccountingEntry | undefined;
        if (!entry?.id) return;
        setAccountingEntries((prev) =>
          prev.some((e) => e.id === entry.id) ? prev : [entry, ...prev]
        );
        break;
      }

      case "accounting:update": {
        const entryId = p.entryId as string | undefined;
        const updates = p.updates as Omit<AccountingEntry, "id"> | undefined;
        if (!entryId || !updates) return;
        setAccountingEntries((prev) =>
          prev.map((e) => (e.id === entryId ? { id: entryId, ...updates } : e))
        );
        break;
      }

      case "accounting:delete": {
        const entryId = p.entryId as string | undefined;
        if (!entryId) return;
        setAccountingEntries((prev) => prev.filter((e) => e.id !== entryId));
        break;
      }

      case "accounting:clear": {
        setAccountingEntries([]);
        break;
      }

      case "accounting:sync_orders": {
        const entries = p.entries as AccountingEntry[] | undefined;
        if (!Array.isArray(entries)) return;
        setAccountingEntries((prev) => {
          const existingIds = new Set(prev.map((e) => e.id));
          const toAdd = entries.filter((e) => !existingIds.has(e.id));
          return toAdd.length > 0 ? [...toAdd, ...prev] : prev;
        });
        break;
      }

      case "stock_in:create": {
        const record = p.record as StockInRecord | undefined;
        if (!record?.id) return;
        setStockInRecords((prev) =>
          prev.some((r) => r.id === record.id) ? prev : [record, ...prev]
        );
        break;
      }

      case "stock_in:delete": {
        const recordId = p.recordId as string | undefined;
        if (!recordId) return;
        setStockInRecords((prev) => prev.filter((r) => r.id !== recordId));
        break;
      }

      case "notification:create": {
        const notification = p.notification as AppNotification | undefined;
        if (!notification?.id) return;
        setNotifications((prev) =>
          prev.some((n) => n.id === notification.id)
            ? prev
            : [notification, ...prev].slice(0, 50)
        );
        break;
      }

      case "notification:read": {
        const notiId = p.notiId as string | undefined;
        if (!notiId) return;
        setNotifications((prev) =>
          prev.map((n) => (n.id === notiId ? { ...n, read: true } : n))
        );
        break;
      }

      case "notification:read_all": {
        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
        break;
      }

      case "notification:delete": {
        const notiId = p.notiId as string | undefined;
        if (!notiId) return;
        setNotifications((prev) => prev.filter((n) => n.id !== notiId));
        break;
      }

      case "notification:clear": {
        setNotifications([]);
        break;
      }

      case "settings:update": {
        if (typeof p.ownerName === "string" && p.ownerName.trim()) {
          setOwnerName(p.ownerName.trim());
        }
        if (typeof p.ownerPin === "string" && /^\d{4}$/.test(p.ownerPin)) {
          setOwnerPin(p.ownerPin);
        }
        if (typeof p.promptPayId === "string") {
          setPromptPayId(p.promptPayId.trim().slice(0, 20));
        }
        if (typeof p.promptPayName === "string") {
          setPromptPayName(p.promptPayName.trim().slice(0, 80));
        }
        break;
      }

      default:
        break;
    }

    stampSynced();
    mirrorRemoteActionToCloud(event);
  };

  // Real-Time Multi-Device WebSocket Sync — locked strictly to the signed-in Google account
  useEffect(() => {
    if (!cloudUser) {
      setLiveStatus("offline");
      setLiveDevices([]);
      setLiveEvents([]);
      setLiveLatencyMs(null);
      return;
    }

    const signedInUser = cloudUser;
    const targetRoomId = `acct-${signedInUser.uid}`;

    const client = new LiveSyncClient({
      roomId: targetRoomId,
      deviceId,
      deviceName: deviceNameRef.current,
      deviceType,
      roleMode: roleRef.current,
      getIdToken: (forceRefresh) =>
        signedInUser.getIdToken(Boolean(forceRefresh)),
      getHydrateSnapshot: () => localSnapshotRef.current,
      onStatusChange: (status) => {
        setLiveStatus(status);
      },
      onInitState: (snapshot: LiveStoreSnapshot) => {
        // When Firestore real-time listeners are already connected, Firestore is authoritative;
        // skipping full WebSocket state replacement avoids wiping images & iOS re-render storms on wake.
        if (cloudStatusRef.current === "connected") {
          return;
        }
        if (snapshot.ownerName) setOwnerName(snapshot.ownerName);
        if (snapshot.ownerPin && /^\d{4}$/.test(snapshot.ownerPin)) {
          setOwnerPin(snapshot.ownerPin);
        }
        if (typeof snapshot.promptPayId === "string") {
          setPromptPayId(snapshot.promptPayId.trim().slice(0, 20));
        }
        if (typeof snapshot.promptPayName === "string") {
          setPromptPayName(snapshot.promptPayName.trim().slice(0, 80));
        }
        if (Array.isArray(snapshot.categories) && snapshot.categories.length > 0) {
          setCategories(snapshot.categories);
        }
        if (Array.isArray(snapshot.products)) setProducts(snapshot.products);
        if (Array.isArray(snapshot.orders)) setOrders(snapshot.orders);
        if (Array.isArray(snapshot.customers)) setCustomers(snapshot.customers);
        if (Array.isArray(snapshot.approvals)) setApprovals(snapshot.approvals);
        if (Array.isArray(snapshot.notifications)) {
          setNotifications(snapshot.notifications);
        }
        if (Array.isArray(snapshot.accountingEntries)) {
          setAccountingEntries(snapshot.accountingEntries);
        }
        if (Array.isArray(snapshot.stockInRecords)) {
          setStockInRecords(snapshot.stockInRecords);
        }
        stampSynced();
      },
      onRemoteAction: (event) => {
        applyRemoteLiveAction(event);
      },
      onPresenceChange: (devices) => {
        setLiveDevices(devices);
      },
      onActivityEvents: (events) => {
        setLiveEvents(events);
      },
      onActivityEvent: (event) => {
        setLiveEvents((prev) =>
          [event, ...prev.filter((item) => item.id !== event.id)].slice(0, 25)
        );
      },
      onLatencyChange: (ms) => {
        setLiveLatencyMs(ms);
      },
    });

    liveClientRef.current = client;
    return () => {
      client.destroy();
      if (liveClientRef.current === client) {
        liveClientRef.current = null;
      }
    };
    // Reconnect only when authenticated Google account UID changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser?.uid, deviceId, deviceType]);

  // Fetch real-time live CNY/THB exchange rate on startup & every 5 minutes while visible
  useEffect(() => {
    void fetchLiveCnyRate(false);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchLiveCnyRate(false);
      }
    }, 5 * 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep presence metadata in sync when role, deviceName, or cloudStatus changes
  useEffect(() => {
    liveClientRef.current?.updatePresence({
      deviceName,
      roleMode: role,
    });
    if (cloudUser && cloudStatus === "connected") {
      runCloudWrite(
        upsertDeviceSessionDoc(cloudUser.uid, deviceId, {
          deviceName,
          deviceType,
          roleMode: role,
          roomId: accountRoomId,
        })
      );
    }
  }, [role, deviceName, accountRoomId, cloudUser, cloudStatus, deviceId, deviceType]);

  // Auto-persist lightweight store cache strictly to the signed-in account's localStorage.
  // Single-pass serialization strips large inline base64 images so iOS Safari never freezes or
  // hits its 5MB UTF-16 quota (which would evict Firebase Auth tokens).
  useEffect(() => {
    if (!cloudUser) return;
    const uid = cloudUser.uid;
    const timer = window.setTimeout(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      try {
        const payload: PersistedStore = {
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
        const storageKey = getAccountStorageKey(uid);
        const compactSerialized = JSON.stringify(payload, (_key, value) => {
          if (
            typeof value === "string" &&
            value.startsWith("data:image/") &&
            value.length > 8_000
          ) {
            return "";
          }
          return value;
        });
        if (
          compactSerialized.length <= 1_500_000 &&
          compactSerialized !== lastPersistedCacheRef.current
        ) {
          window.localStorage.setItem(storageKey, compactSerialized);
          lastPersistedCacheRef.current = compactSerialized;
        }
      } catch {
        // Ignore storage quota errors gracefully (iOS private mode / 5MB cap)
      }
    }, 2500);
    return () => {
      window.clearTimeout(timer);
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
    notifications,
    accountingEntries,
    stockInRecords,
  ]);

  // Real-time Firebase Firestore online sync for the authenticated Username & Password store account
  useEffect(() => {
    let activeUnsubscribers: (() => void)[] = [];
    let heartbeatTimer: number | null = null;
    let cloudPushTimer: number | null = null;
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
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (cloudPushTimer !== null) {
        window.clearTimeout(cloudPushTimer);
        cloudPushTimer = null;
      }
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      pendingRetryUser = null;
    };

    // Debounced bridge: whenever Firestore delivers real-time changes from cloud,
    // push the authoritative snapshot into the WebSocket room so all connected staff devices stay in sync
    const scheduleCloudPushToLiveRoom = () => {
      if (cloudPushTimer !== null) {
        window.clearTimeout(cloudPushTimer);
      }
      cloudPushTimer = window.setTimeout(() => {
        cloudPushTimer = null;
        if (
          !cancelled &&
          document.visibilityState === "visible" &&
          (typeof navigator === "undefined" || navigator.onLine !== false)
        ) {
          liveClientRef.current?.pushCloudSnapshot(localSnapshotRef.current);
        }
      }, 3500);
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
      try {
        await withTimeout(ensureUserWorkspace(user.uid, defaultName), 10_000);
      } catch (err) {
        console.error("Failed to initialize cloud workspace:", err);
        if (cancelled || generation !== activeSessionGeneration) return;
        setCloudStatus("local");
        pendingRetryUser = { user, defaultName };
        if (retryAttempt === 0) {
          showToast(
            "กำลังรอสัญญาณอินเทอร์เน็ตเพื่อเชื่อมต่อคลาวด์อัตโนมัติ...",
            "cloud_off"
          );
        }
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

      const handleSnapshotError = (err: unknown) => {
        console.error("Firestore realtime listener error:", err);
      };

      // Periodically refresh this device in Firestore presence every 90s while visible & online
      heartbeatTimer = window.setInterval(() => {
        if (
          document.visibilityState !== "visible" ||
          (typeof navigator !== "undefined" && navigator.onLine === false)
        ) {
          return;
        }
        runCloudWrite(
          upsertDeviceSessionDoc(user.uid, deviceId, {
            deviceName: deviceNameRef.current,
            deviceType,
            roleMode: roleRef.current,
            roomId: accountRoomIdRef.current,
          })
        );
      }, 90_000);

      activeUnsubscribers = [
        subscribeWorkspace(
          user.uid,
          (ws) => {
            if (ws.ownerName) setOwnerName(ws.ownerName);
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
            stampSynced();
            scheduleCloudPushToLiveRoom();
          },
          handleSnapshotError
        ),
        subscribeProducts(
          user.uid,
          (cloudProducts) => {
            setProducts(cloudProducts);
            stampSynced();
            scheduleCloudPushToLiveRoom();
          },
          handleSnapshotError
        ),
        subscribeOrders(
          user.uid,
          (cloudOrders) => {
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
                  hasNewOrder = true;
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
            stampSynced();
            scheduleCloudPushToLiveRoom();
          },
          handleSnapshotError
        ),
        subscribeCustomers(
          user.uid,
          (cloudCustomers) => {
            setCustomers(cloudCustomers);
            stampSynced();
            scheduleCloudPushToLiveRoom();
          },
          handleSnapshotError
        ),
        subscribeApprovals(
          user.uid,
          (cloudApprovals) => {
            if (!hasHydratedApprovalsRef.current) {
              seenApprovalIdsRef.current = new Set(
                cloudApprovals.map((a) => a.id)
              );
              hasHydratedApprovalsRef.current = true;
            } else {
              const prevSet = seenApprovalIdsRef.current;
              const hasNewPendingApproval = cloudApprovals.some(
                (a) => a.status === "pending" && !prevSet.has(a.id)
              );
              seenApprovalIdsRef.current = new Set(
                cloudApprovals.map((a) => a.id)
              );
              if (hasNewPendingApproval) {
                triggerAlertSound("urgent_alert");
              }
            }
            setApprovals(cloudApprovals);
            stampSynced();
            scheduleCloudPushToLiveRoom();
          },
          handleSnapshotError
        ),
        subscribeNotifications(
          user.uid,
          (cloudNotifications) => {
            setNotifications(cloudNotifications);
            stampSynced();
            scheduleCloudPushToLiveRoom();
          },
          handleSnapshotError
        ),
        subscribeStockInRecords(
          user.uid,
          (cloudStockInRecords) => {
            setStockInRecords(cloudStockInRecords);
            stampSynced();
            scheduleCloudPushToLiveRoom();
          },
          handleSnapshotError
        ),
        subscribeDevices(
          user.uid,
          (devices) => {
            setCloudDevices(devices);
          },
          handleSnapshotError
        ),
      ];

      setCloudStatus("connected");

      // After initial Firestore snapshots settle, push authoritative cloud data to live room
      window.setTimeout(() => {
        if (!cancelled && generation === activeSessionGeneration) {
          liveClientRef.current?.pushCloudSnapshot(localSnapshotRef.current);
        }
      }, 2000);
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
        setCloudDevices([]);
        setLiveDevices([]);
        setLiveEvents([]);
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
        setCloudDevices([]);
        setLiveDevices([]);
        setLiveEvents([]);
        resetStoreToEmpty();
        setAuthError(
          "ระบบเปลี่ยนมาใช้การเข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่าน (Username & Password) เท่านั้น กรุณาเข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่าน"
        );
        void signOutUser().catch(() => {});
        return;
      }

      try {
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // ignore
      }

      const cachedForAccount = loadAccountStore(user.uid);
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
  }, [deviceId, deviceType]);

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
      if (cloudUser) {
        await deleteDeviceSessionDoc(cloudUser.uid, deviceId).catch(() => {});
      }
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

  const handleRenameDevice = (nextName: string) => {
    const clean = saveDeviceName(nextName);
    setDeviceName(clean);
    showToast(`เปลี่ยนชื่อเครื่องเป็น "${clean}" แล้ว`, "devices");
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
    type: AppNotification["type"],
    emitLive = true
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
    if (emitLive) {
      emitLiveAction("notification:create", { notification: noti });
    }
    if (cloudUser) {
      runCloudWrite(createNotificationDoc(cloudUser.uid, noti));
    }
    return noti;
  };

  const {
    pendingOrdersCount,
    packingOrdersCount,
    readyToShipOrdersCount,
    shippedOrdersCount,
  } = useMemo(() => {
    let pending = 0;
    let packing = 0;
    let ready = 0;
    let shipped = 0;
    for (const o of orders) {
      if (o.status === "pending") pending += 1;
      else if (o.status === "packing") packing += 1;
      else if (o.status === "ready_to_ship") ready += 1;
      else if (o.status === "shipped") shipped += 1;
    }
    return {
      pendingOrdersCount: pending,
      packingOrdersCount: packing,
      readyToShipOrdersCount: ready,
      shippedOrdersCount: shipped,
    };
  }, [orders]);

  const pendingApprovalsCount = useMemo(
    () => approvals.filter((a) => a.status === "pending").length,
    [approvals]
  );

  const lowStockProducts = useMemo(
    () =>
      products
        .filter((p) => p.stock < p.lowThreshold)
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

  // Automatic Push Notification when any product drops below its Low Threshold (or hits 0)
  useEffect(() => {
    if (!cloudUser) {
      hasHydratedLowStockPushRef.current = false;
      prevLowStockMapRef.current = new Map();
      return;
    }

    const currentLowMap = new Map<string, number>(
      lowStockProducts.map((p) => [p.id, p.stock])
    );

    if (!hasHydratedLowStockPushRef.current) {
      if (products.length > 0) {
        hasHydratedLowStockPushRef.current = true;
        prevLowStockMapRef.current = currentLowMap;

        if (
          lowStockProducts.length > 0 &&
          pushPermission === "granted" &&
          pushEnabled &&
          !hasSentSessionInitialLowStockPush(cloudUser.uid)
        ) {
          markSessionInitialLowStockPushSent(cloudUser.uid);
          void sendLowStockPushNotification(lowStockProducts, {
            onClick: () => handleNavigateInventory("low"),
          });
        }
      }
      return;
    }

    const prevMap = prevLowStockMapRef.current;
    const newlyTriggered = lowStockProducts.filter((p) => {
      const prevStock = prevMap.get(p.id);
      // Trigger if newly dropped below threshold OR newly dropped to 0 (out of stock)
      return prevStock === undefined || (prevStock > 0 && p.stock <= 0);
    });

    prevLowStockMapRef.current = currentLowMap;

    if (newlyTriggered.length > 0) {
      triggerAlertSound("urgent_alert");
      if (pushPermission === "granted" && pushEnabled) {
        void sendLowStockPushNotification(lowStockProducts, {
          newlyTriggered,
          onClick: () => handleNavigateInventory("low"),
        });
      }
      const firstItem = newlyTriggered[0];
      showToast(
        newlyTriggered.length === 1
          ? `⚠️ สต็อกต่ำกว่าเกณฑ์: ${firstItem.sku} ${firstItem.name} (เหลือ ${firstItem.stock}/${firstItem.lowThreshold} ชิ้น)`
          : `⚠️ มีสินค้า ${newlyTriggered.length} รายการลดต่ำกว่าเกณฑ์ ต้องสั่งซื้อเพิ่ม!`,
        "notification_important"
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser?.uid, products, pushPermission, pushEnabled]);

  const handleEnableOrTogglePush = async () => {
    const currentPerm = getPushPermissionState();
    setPushPermission(currentPerm);

    if (currentPerm === "unsupported") {
      showToast(
        "เบราว์เซอร์นี้ไม่รองรับ Push Notification (แต่แถบสีแดงหน้าแรกยังแจ้งเตือนให้อัตโนมัติ)",
        "info"
      );
      return;
    }

    if (currentPerm === "denied") {
      showToast(
        "การแจ้งเตือน Push ถูกบล็อกอยู่ กรุณาเปิดอนุญาตการแจ้งเตือนที่ไอคอนรูปกุญแจหน้าแถบ URL ของเบราว์เซอร์",
        "notifications_paused"
      );
      return;
    }

    if (currentPerm === "granted") {
      const nextEnabled = !pushEnabled;
      setPushEnabled(nextEnabled);
      if (nextEnabled) {
        const sent = await sendPushEnabledConfirmation(lowStockProducts, () =>
          handleNavigateInventory("low")
        );
        showToast(
          sent
            ? "เปิดการแจ้งเตือน Push สต็อกต่ำแล้ว"
            : "เปิดการแจ้งเตือน Push แล้ว (ระบบพร้อมส่งแจ้งเตือนเมื่อสต็อกต่ำกว่าเกณฑ์)",
          "notifications_active"
        );
      } else {
        showToast("ปิดการแจ้งเตือน Push ชั่วคราวแล้ว", "notifications_off");
      }
      return;
    }

    // Request permission from the browser
    const nextPerm = await requestBrowserPushPermission();
    setPushPermission(nextPerm);
    if (nextPerm === "granted") {
      setPushEnabled(true);
      const sent = await sendPushEnabledConfirmation(lowStockProducts, () =>
        handleNavigateInventory("low")
      );
      showToast(
        sent
          ? "เปิดรับแจ้งเตือน Push สต็อกต่ำเรียบร้อยแล้ว!"
          : "อนุญาตการแจ้งเตือน Push เรียบร้อยแล้ว",
        "notifications_active"
      );
    } else if (nextPerm === "denied") {
      showToast(
        "ไม่อนุญาต Push Notification — คุณยังสามารถดูแถบแจ้งเตือนสีแดงที่หน้าแรกได้ตลอดเวลา",
        "notifications_off"
      );
    } else {
      showToast(
        "ยังไม่ได้ยืนยันสิทธิ์ Push Notification (หากเปิดในหน้าต่างพรีวิว ลองเปิดแอปในแท็บเต็มเพื่อรับ Push)",
        "info"
      );
    }
  };

  const handleSendLowStockPushNow = async () => {
    const currentPerm = getPushPermissionState();
    setPushPermission(currentPerm);
    if (currentPerm !== "granted") {
      await handleEnableOrTogglePush();
      return;
    }
    const sent =
      lowStockProducts.length > 0
        ? await sendLowStockPushNotification(lowStockProducts, {
            onClick: () => handleNavigateInventory("low"),
          })
        : await sendPushEnabledConfirmation([], () =>
            handleNavigateInventory("low")
          );
    if (sent) {
      showToast(
        lowStockProducts.length > 0
          ? `ส่ง Push Notification เตือนสินค้าใกล้หมด ${lowStockProducts.length} รายการแล้ว`
          : "ส่ง Push Notification ทดสอบเรียบร้อยแล้ว",
        "notifications_active"
      );
    } else {
      showToast(
        "ไม่สามารถแสดง Push ในหน้าต่างนี้ได้ (ลองเปิดแอปในแท็บเต็มหรือติดตั้งเป็นแอปบนมือถือ)",
        "info"
      );
    }
  };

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
    setActiveTab(nextTab);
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

  const handleAddProduct = (newProd: Omit<ProductItem, "id" | "updatedAt">) => {
    const cleanAddedBy = (newProd.addedBy || "").trim().slice(0, 80);
    if (!cleanAddedBy) {
      showToast("กรุณาระบุชื่อผู้เพิ่มสินค้าก่อนบันทึก", "error");
      return;
    }
    const cleanProd: Omit<ProductItem, "id" | "updatedAt"> = {
      ...newProd,
      addedBy: cleanAddedBy,
    };
    const id = makeId("prod");
    const created: ProductItem = {
      ...cleanProd,
      id,
      updatedAt: "เมื่อสักครู่",
    };
    setProducts((prev) => [created, ...prev]);
    emitLiveAction("product:create", { product: created });
    if (cloudUser) {
      runCloudWrite(
        createProductDoc(cloudUser.uid, id, cleanProd),
        "บันทึกสินค้าลงคลาวด์ไม่สำเร็จ"
      );
    }
    showToast(
      `เพิ่มสินค้า "${cleanProd.name}" เข้าคลังแล้ว (โดย ${cleanAddedBy})`,
      "add_box"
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
      missingCategories.forEach((categoryName) => {
        emitLiveAction("category:add", { categoryName });
      });
      if (cloudUser) {
        runCloudWrite(
          updateWorkspaceSettings(cloudUser.uid, { categories: nextCategories })
        );
      }
    }

    // 2. Group incoming rows by normalized SKU (ignoring optional '#') so multiple colors & #/non-# variants merge cleanly
    const normalizeSkuKey = (sku: string) =>
      sku.trim().replace(/#/g, "").toLowerCase();
    const groupedBySku = new Map<string, typeof validItems>();
    for (const item of validItems) {
      const key = normalizeSkuKey(item.sku);
      const existingGroup = groupedBySku.get(key) ?? [];
      existingGroup.push(item);
      groupedBySku.set(key, existingGroup);
    }

    const existingBySku = new Map<string, ProductItem>();
    for (const prod of products) {
      existingBySku.set(normalizeSkuKey(prod.sku), prod);
    }

    const updatedProductsMap = new Map<string, ProductItem>();
    const newlyCreatedProducts: ProductItem[] = [];
    let totalAddedUnits = 0;
    let totalBatchCostThb = 0;
    const summarySegments: string[] = [];

    for (const [skuKey, groupItems] of groupedBySku.entries()) {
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

      const existing = existingBySku.get(skuKey);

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

        emitLiveAction("product:update", {
          productId: existing.id,
          updates: {
            stock: updatedProduct.stock,
            landedCostThb: updatedProduct.landedCostThb,
            sellPriceThb: updatedProduct.sellPriceThb,
            ...(updatedProduct.colors ? { colors: updatedProduct.colors } : {}),
            updatedAt: updatedProduct.updatedAt,
          },
        });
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
        };
        newlyCreatedProducts.push(createdProduct);

        emitLiveAction("product:create", { product: createdProduct });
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
        const existingProd = existingBySku.get(cleanSku.toLowerCase());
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
      skuCount: Math.max(1, groupedBySku.size),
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
    emitLiveAction("stock_in:create", { record: createdStockInRecord });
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

    // 4. Automatically record total bill cost as an Accounting Expense ("ค่าสินค้าเข้าสต็อก") in Owner mode when cost is provided
    if (canRecordCost && roundedTotalCost > 0) {
      const accId = makeId("acc");
      const skuCount = groupedBySku.size;
      const expenseTitle = (
        `รับสินค้าเข้าสต็อก บิล ${finalBillNumber} (${skuCount} รุ่น · ${totalAddedUnits.toLocaleString()} ชิ้น)`
      ).slice(0, 200);
      const expenseNote = `รายการรับเข้า: ${summarySegments.join(", ")}`.slice(
        0,
        480
      );
      const entryBody: Omit<AccountingEntry, "id"> = {
        date: cleanDate,
        type: "expense",
        category: "ค่าสินค้าเข้าสต็อก",
        title: expenseTitle,
        amountThb: roundedTotalCost,
        paymentMethod: payload.paymentMethod,
        referenceCode: finalBillNumber,
        note: expenseNote,
        receiptImageUrl: payload.receiptImageUrl || undefined,
      };
      const createdEntry: AccountingEntry = { id: accId, ...entryBody };
      setAccountingEntries((prev) => [createdEntry, ...prev]);
      emitLiveAction("accounting:create", { entry: createdEntry });
      if (cloudUser) {
        runCloudWrite(
          createAccountingDoc(cloudUser.uid, accId, entryBody),
          "บันทึกรายจ่ายค่าสินค้าเข้าบัญชีคลาวด์ไม่สำเร็จ"
        );
      }
    }

    // Shared notification stays free of purchase cost figures so staff mode never sees cost
    pushNotification(
      "รับสินค้าเข้าสต็อกเรียบร้อย",
      `บิล ${finalBillNumber} · เพิ่ม ${totalAddedUnits.toLocaleString()} ชิ้น (${groupedBySku.size} รุ่น) โดย ${cleanRecordedBy}`,
      "stock"
    );

    triggerAlertSound("important_change");
    showToast(
      `รับสินค้าเข้าคลัง +${totalAddedUnits.toLocaleString()} ชิ้น (บิล ${finalBillNumber})${
        canRecordCost && roundedTotalCost > 0
          ? ` และลงรายจ่าย ฿${roundedTotalCost.toLocaleString()} ในหน้าบัญชีแล้ว`
          : " บันทึกประวัติเรียบร้อยแล้ว"
      }`,
      "move_to_inbox"
    );
  };

  const handleDeleteStockInRecord = (recordId: string) => {
    if (role !== "owner") {
      showToast("เฉพาะเจ้าของร้านเท่านั้นที่ลบประวัติการรับเข้าได้", "lock");
      return;
    }
    setStockInRecords((prev) => prev.filter((r) => r.id !== recordId));
    emitLiveAction("stock_in:delete", { recordId });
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
    emitLiveAction("category:add", { categoryName: cleanName });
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

    const affected = products.filter((p) => p.category.trim() === cleanOld);

    setCategories(nextCategories);
    if (affected.length > 0) {
      setProducts((prev) =>
        prev.map((p) =>
          p.category.trim() === cleanOld
            ? { ...p, category: cleanNew, updatedAt: "เมื่อสักครู่" }
            : p
        )
      );
      setEditingProduct((prev) =>
        prev && prev.category.trim() === cleanOld
          ? { ...prev, category: cleanNew, updatedAt: "เมื่อสักครู่" }
          : prev
      );
    }

    emitLiveAction("category:rename", { oldName: cleanOld, newName: cleanNew });
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, { categories: nextCategories }),
        "อัปเดตชื่อหมวดหมู่บนคลาวด์ไม่สำเร็จ"
      );
      affected.forEach((prod) => {
        runCloudWrite(
          updateProductDoc(cloudUser.uid, prod.id, {
            category: cleanNew,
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
      emitLiveAction("category:add", { categoryName: cleanTarget });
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

    setProducts((prev) =>
      prev.map((p) =>
        idSet.has(p.id)
          ? { ...p, category: cleanTarget, updatedAt: "เมื่อสักครู่" }
          : p
      )
    );
    setEditingProduct((prev) =>
      prev && idSet.has(prev.id)
        ? { ...prev, category: cleanTarget, updatedAt: "เมื่อสักครู่" }
        : prev
    );

    affected.forEach((prod) => {
      emitLiveAction("product:update", {
        productId: prod.id,
        updates: {
          name: prod.name,
          category: cleanTarget,
          updatedAt: "เมื่อสักครู่",
        },
      });
      if (cloudUser) {
        runCloudWrite(
          updateProductDoc(cloudUser.uid, prod.id, {
            category: cleanTarget,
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
      shareToken?: string;
      order: Order;
    }[] = [];

    setOrders((prev) =>
      prev.map((ord) => {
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

          if (
            nextImageUrl !== it.imageUrl ||
            nextProductId !== it.productId
          ) {
            changed = true;
            return {
              ...it,
              productId: nextProductId,
              ...(nextImageUrl ? { imageUrl: nextImageUrl } : {}),
            };
          }
          return it;
        });

        if (!changed) return ord;
        const nextOrder = { ...ord, items: nextItems };
        updatedOrdersToPersist.push({
          id: ord.id,
          items: nextItems,
          shareToken: ord.shareToken,
          order: nextOrder,
        });
        return nextOrder;
      })
    );

    updatedOrdersToPersist.forEach(
      ({ id, items, shareToken, order: updatedOrd }) => {
        if (cloudUser) {
          runCloudWrite(updateOrderItemsDoc(cloudUser.uid, id, items));
        }
        if (isValidShareToken(shareToken)) {
          void syncPublicOrderShare(updatedOrd, shareToken);
        }
      }
    );
  };

  const handleUpdateProductOwner = (updated: ProductItem) => {
    const previous = products.find((p) => p.id === updated.id);
    const updatedItem: ProductItem = {
      ...(previous || updated),
      name: updated.name,
      sku: updated.sku,
      category: updated.category,
      lowThreshold: updated.lowThreshold,
      stock: updated.stock,
      sellPriceThb: updated.sellPriceThb,
      landedCostThb: updated.landedCostThb,
      imageUrl: updated.imageUrl,
      ...(updated.colors !== undefined ? { colors: updated.colors } : {}),
      updatedAt: "เมื่อสักครู่",
    };

    setProducts((prev) =>
      prev.map((p) => (p.id === updated.id ? updatedItem : p))
    );
    syncOrdersWithUpdatedProduct(updatedItem, previous?.sku);
    emitLiveAction("product:update", {
      productId: updated.id,
      updates: {
        name: updatedItem.name,
        sku: updatedItem.sku,
        category: updatedItem.category,
        lowThreshold: updatedItem.lowThreshold,
        stock: updatedItem.stock,
        sellPriceThb: updatedItem.sellPriceThb,
        landedCostThb: updatedItem.landedCostThb,
        imageUrl: updatedItem.imageUrl,
        ...(updatedItem.colors !== undefined
          ? { colors: updatedItem.colors }
          : {}),
        updatedAt: updatedItem.updatedAt,
      },
    });
    if (cloudUser) {
      runCloudWrite(
        updateProductDoc(cloudUser.uid, updated.id, {
          name: updatedItem.name,
          sku: updatedItem.sku,
          category: updatedItem.category,
          lowThreshold: updatedItem.lowThreshold,
          stock: updatedItem.stock,
          sellPriceThb: updatedItem.sellPriceThb,
          landedCostThb: updatedItem.landedCostThb,
          ...(updatedItem.imageUrl !== undefined
            ? { imageUrl: updatedItem.imageUrl }
            : {}),
          ...(updatedItem.colors !== undefined
            ? { colors: updatedItem.colors }
            : {}),
          updatedAtLabel: "เมื่อสักครู่",
        }),
        "อัปเดตสินค้าบนคลาวด์ไม่สำเร็จ"
      );
    }
    showToast(`บันทึกการแก้ไขสินค้า "${updated.name}" เรียบร้อยแล้ว`, "save");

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
      | "sellPriceThb"
      | "lowThreshold"
      | "imageUrl"
      | "colors"
    >
  ) => {
    const previous = products.find((p) => p.id === updated.id);
    const patch = {
      name: updated.name,
      sku: updated.sku,
      category: updated.category,
      sellPriceThb: updated.sellPriceThb,
      lowThreshold: updated.lowThreshold,
      imageUrl: updated.imageUrl,
      ...(updated.colors !== undefined ? { colors: updated.colors } : {}),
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
    emitLiveAction("product:update", {
      productId: updated.id,
      updates: patch,
    });
    if (cloudUser) {
      runCloudWrite(
        updateProductDoc(cloudUser.uid, updated.id, {
          name: updated.name,
          sku: updated.sku,
          category: updated.category,
          sellPriceThb: updated.sellPriceThb,
          lowThreshold: updated.lowThreshold,
          ...(updated.imageUrl !== undefined
            ? { imageUrl: updated.imageUrl }
            : {}),
          ...(updated.colors !== undefined ? { colors: updated.colors } : {}),
          updatedAtLabel: "เมื่อสักครู่",
        }),
        "อัปเดตข้อมูลสินค้าบนคลาวด์ไม่สำเร็จ"
      );
    }
    showToast(`อัปเดตข้อมูลสินค้า "${updated.name}" แล้ว`, "save");
  };

  const handleRequestStockChange = (
    product: ProductItem,
    requestedStock: number,
    reason: string,
    requestedColors?: StockApprovalColorChange[]
  ): StockApprovalRequest => {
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
      requestedBy: deviceName || "พนักงานหน้าร้าน",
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
      ? `${product.name} (${product.sku}): ${changedColorText} · รวม ${finalRequestedStock} ใบ`
      : `${product.name} (${product.sku}): ขอปรับ ${product.stock} → ${finalRequestedStock} ใบ`;

    const noti = pushNotification(
      "คำขออนุญาตแก้ไขสต็อก",
      notiDetail,
      "approval",
      false
    );
    emitLiveAction("approval:create", { approval: req, notification: noti });
    if (cloudUser) {
      runCloudWrite(
        createApprovalDoc(cloudUser.uid, req),
        "บันทึกคำขออนุมัติลงคลาวด์ไม่สำเร็จ"
      );
    }
    showToast("ส่งคำขออนุญาตไปที่เจ้าของร้านแล้ว", "send");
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

      emitLiveAction("approval:resolve", {
        reqId,
        approve,
        ...(updatedProduct ? { updatedProduct } : {}),
      });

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
      emitLiveAction("approval:resolve", { reqId, approve });
      triggerAlertSound("important_change");
      showToast(`ปฏิเสธคำขอปรับสต็อก ${target.sku} แล้ว`, "cancel");
    }
  };

  const syncPublicOrderShare = async (order: Order, shareToken: string) => {
    if (!isValidShareToken(shareToken)) return;
    const enrichedOrder = enrichOrderWithProductImages(order, products);
    const publicShare = buildPublicOrderSharePayload(
      enrichedOrder,
      ownerName || "DénewStock",
      shareToken,
      cloudUser?.uid || "local"
    );
    setSyncingShareOrderId(order.id);
    try {
      let idToken: string | null = null;
      if (cloudUser) {
        try {
          idToken = await cloudUser.getIdToken();
        } catch {
          idToken = null;
        }
        try {
          await upsertPublicOrderShareDoc(cloudUser.uid, publicShare);
        } catch {
          // Server fallback below still keeps the customer status link live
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

  const handleOpenShareShopLink = () => {
    ensureShopToken();
    setShowShareShopLinkModal(true);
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
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, {
          shopToken: nextToken,
          shopEnabled,
        })
      );
    }
    showToast("สร้างลิงก์สั่งซื้อลูกค้าใหม่เรียบร้อยแล้ว", "autorenew");
  };

  // Auto-sync public inventory-only storefront catalog whenever inventory or settings change
  useEffect(() => {
    if (!cloudUser || !isValidShareToken(shopToken)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setIsSyncingPublicShop(true);
        try {
          const payload = buildPublicShopPayload({
            shopToken,
            ownerUid: cloudUser.uid,
            storeName: ownerName || "DénewStock",
            enabled: shopEnabled,
            promptPayId,
            promptPayName,
            categories,
            products,
          });
          let idToken: string | null = null;
          try {
            idToken = await cloudUser.getIdToken();
          } catch {
            idToken = null;
          }
          await Promise.allSettled([
            upsertPublicShopDoc(cloudUser.uid, payload),
            syncPublicShopToServer(payload, { notifyEnabled: false }, idToken),
          ]);
        } finally {
          if (!cancelled) setIsSyncingPublicShop(false);
        }
      })();
    }, 550);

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
        emitLiveAction("customer:create", { customer: matchedCustomer });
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

      let createdAccEntry: AccountingEntry | undefined;
      if (newOrder.totalThb > 0) {
        const accId = makeId("acc");
        const accData: Omit<AccountingEntry, "id"> = {
          date: getTodayIso(),
          type: "income",
          category: "ยอดขายสินค้า",
          title: `ออเดอร์ลูกค้าสั่งเอง #${newOrder.id} (${newOrder.customerName})`,
          amountThb: newOrder.totalThb,
          paymentMethod:
            newOrder.shippingOption === "store_pickup" ? "เงินสด" : "โอนธนาคาร",
          referenceCode: newOrder.id,
          note: orderItems
            .map(
              (i) =>
                `${i.name}${i.colorName ? `(${i.colorName})` : ""} x${i.quantity}`
            )
            .join(", "),
          sourceOrderId: newOrder.id,
        };
        createdAccEntry = { id: accId, ...accData };
        setAccountingEntries((prev) => [createdAccEntry!, ...prev]);
        runCloudWrite(createAccountingDoc(uid, accId, accData));
      }

      const noti = pushNotification(
        `ออเดอร์ใหม่จากลิงก์ลูกค้า #${newOrder.id}`,
        `${newOrder.customerName} · ฿${newOrder.totalThb.toLocaleString()} (${orderItems.length} รายการ)`,
        "order",
        false
      );

      emitLiveAction("order:create", {
        order: newOrder,
        accountingEntry: createdAccEntry,
        notification: noti,
      });
      runCloudWrite(createOrderDoc(uid, newOrder));

      if (isValidShareToken(newOrder.shareToken)) {
        void syncPublicOrderShare(newOrder, newOrder.shareToken);
      }

      void markIncomingShopOrderStatus(activeToken, inc.orderId, "imported").catch(
        () => {}
      );
      void markServerShopOrderImported(activeToken, inc.orderId, idToken);

      triggerAlertSound("new_order");
      showToast(
        `มีออเดอร์ใหม่จากลูกค้า #${newOrder.id} (${newOrder.customerName})`,
        "shopping_bag"
      );
    };

    const unsubIncoming = subscribeIncomingShopOrders(
      uid,
      activeToken,
      (incomingList) => {
        if (cancelled || incomingList.length === 0) return;
        void (async () => {
          let token: string | null = null;
          try {
            token = await cloudUser.getIdToken();
          } catch {
            token = null;
          }
          for (const inc of incomingList) {
            await importIncomingOrder(inc, token);
          }
        })();
      },
      (err) => {
        console.error("Incoming customer orders listener error:", err);
      }
    );

    const pollServerOrders = async () => {
      if (cancelled || document.visibilityState === "hidden") return;
      try {
        const token = await cloudUser.getIdToken();
        const serverOrders = await fetchPendingShopOrdersFromServer(
          activeToken,
          token
        );
        for (const inc of serverOrders) {
          await importIncomingOrder(inc, token);
        }
      } catch {
        // non-fatal
      }
    };

    void pollServerOrders();
    const pollTimer = window.setInterval(() => {
      void pollServerOrders();
    }, 25_000);

    return () => {
      cancelled = true;
      unsubIncoming();
      window.clearInterval(pollTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudUser?.uid, shopToken]);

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
    const nextItems = targetOrder.items.map((item, idx) =>
      idx === itemIndex ? { ...item, picked: !item.picked } : item
    );

    setOrders((prev) =>
      prev.map((order) =>
        order.id === orderId ? { ...order, items: nextItems } : order
      )
    );
    emitLiveAction("order:toggle_pick", { orderId, itemIndex });
    if (cloudUser) {
      runCloudWrite(updateOrderItemsDoc(cloudUser.uid, orderId, nextItems));
    }
    if (isValidShareToken(targetOrder.shareToken)) {
      void syncPublicOrderShare(
        { ...targetOrder, items: nextItems },
        targetOrder.shareToken
      );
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
      emitLiveAction("product:update", {
        productId: matchedProd.id,
        updates: cloudUpdates,
      });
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

  const handleConfirmPack = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order || order.status !== "pending") return;

    // Aggregate stock deductions per product (including per-color quantities)
    const deductionsByProduct = new Map<
      string,
      { totalQty: number; byColor: Map<string, number> }
    >();
    order.items.forEach((orderItem) => {
      const prod = products.find(
        (p) => p.id === orderItem.productId || p.sku === orderItem.sku
      );
      if (!prod) return;
      const entry = deductionsByProduct.get(prod.id) ?? {
        totalQty: 0,
        byColor: new Map<string, number>(),
      };
      entry.totalQty += orderItem.quantity;
      if (orderItem.colorName) {
        entry.byColor.set(
          orderItem.colorName,
          (entry.byColor.get(orderItem.colorName) ?? 0) + orderItem.quantity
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

    const pickedItems = order.items.map((i) => ({ ...i, picked: true }));

    setProducts(nextProducts);
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId ? { ...o, status: "packing", items: pickedItems } : o
      )
    );
    emitLiveAction("order:pack", { orderId });

    if (cloudUser) {
      runCloudWrite(packOrderDoc(cloudUser.uid, orderId, pickedItems));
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
        { ...order, status: "packing", items: pickedItems },
        order.shareToken
      );
    }

    triggerAlertSound("important_change");
    showToast(`แพ็ค #${orderId} สำเร็จ — ตัดสต็อกอัตโนมัติแล้ว`, "check_circle");

    if (newlyLowProducts.length > 0) {
      recordLowStockAlert(newlyLowProducts);
    }
  };

  const handleMarkReadyToShip = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order || order.status !== "packing") return;
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId ? { ...o, status: "ready_to_ship" } : o
      )
    );
    const noti = pushNotification(
      `ออเดอร์รอจัดส่ง #${orderId}`,
      `${order.customerName} · ฿${order.totalThb.toLocaleString()} พร้อมส่งแล้ว`,
      "order",
      false
    );
    emitLiveAction("order:ready_to_ship", { orderId, notification: noti });
    if (cloudUser) {
      runCloudWrite(markOrderReadyToShipDoc(cloudUser.uid, orderId));
    }
    if (isValidShareToken(order.shareToken)) {
      void syncPublicOrderShare(
        { ...order, status: "ready_to_ship" },
        order.shareToken
      );
    }
    triggerAlertSound("ready_to_ship");
    showToast(`ออเดอร์ #${orderId} พร้อมจัดส่งแล้ว (สถานะรอจัดส่ง)`, "outbox");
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
      status: "shipped",
      ...shipUpdates,
    };

    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? updatedOrder : o))
    );
    emitLiveAction("order:ship", { orderId, updates: shipUpdates });
    if (cloudUser) {
      runCloudWrite(
        confirmOrderShipDoc(cloudUser.uid, orderId, shipUpdates)
      );
    }
    if (isValidShareToken(updatedOrder.shareToken)) {
      void syncPublicOrderShare(updatedOrder, updatedOrder.shareToken);
    }

    const shippingLabel =
      options.shippingOption === "store_delivery"
        ? "ร้านจัดส่งเอง"
        : options.shippingOption === "store_pickup"
          ? "ลูกค้ารับเองหน้าร้าน"
          : options.carrierName || options.courier || "ขนส่งพัสดุ";

    const toastSummary =
      options.shippingOption === "store_delivery"
        ? `ยืนยันส่งถึงหน้าร้าน #${orderId} แล้ว`
        : options.shippingOption === "store_pickup"
          ? `ยืนยันลูกค้ามารับหน้าร้าน #${orderId} แล้ว`
          : `จัดส่ง #${orderId} แล้ว (${shippingLabel}: ${tracking})`;

    triggerAlertSound("important_change");
    showToast(toastSummary, "local_shipping");
    setConfirmingDeliveryOrder(updatedOrder);
  };

  const handleConfirmDelivery = (payload: {
    orderId: string;
    method: DeliveryConfirmationMethod;
    proofImage?: string;
    cashReceivedThb?: number;
    note?: string;
  }) => {
    const confirmedTime = new Date().toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
    });

    const deliveryUpdates = {
      deliveryMethod: payload.method,
      deliveryProofImage: payload.proofImage,
      cashReceivedThb: payload.cashReceivedThb,
      deliveryNote: payload.note,
      deliveryConfirmedAt: confirmedTime,
    };

    const targetOrder = orders.find((o) => o.id === payload.orderId);
    setOrders((prev) =>
      prev.map((o) =>
        o.id === payload.orderId ? { ...o, ...deliveryUpdates } : o
      )
    );
    emitLiveAction("order:confirm_delivery", {
      orderId: payload.orderId,
      updates: deliveryUpdates,
    });
    if (cloudUser) {
      runCloudWrite(
        confirmOrderDeliveryDoc(cloudUser.uid, {
          ...payload,
          confirmedAt: confirmedTime,
        })
      );
    }
    if (targetOrder && isValidShareToken(targetOrder.shareToken)) {
      void syncPublicOrderShare(
        { ...targetOrder, ...deliveryUpdates },
        targetOrder.shareToken
      );
    }

    showToast(
      payload.method === "cash"
        ? `บันทึกชำระเงินสด #${payload.orderId} เรียบร้อยแล้ว`
        : `บันทึกรูปยืนยันการจัดส่ง #${payload.orderId} เรียบร้อยแล้ว`,
      payload.method === "cash" ? "payments" : "photo_camera"
    );
  };

  const handleCreateOrder = (
    customerName: string,
    items: OrderItem[],
    orderType: OrderFulfillmentType,
    customerId?: string
  ) => {
    const totalThb = items.reduce(
      (sum, i) => sum + i.quantity * i.unitPriceThb,
      0
    );
    const newId = `ORD-${Math.floor(202504 + Math.random() * 8000)}`;
    const newOrder: Order = enrichOrderWithProductImages(
      {
        id: newId,
        ...(customerId ? { customerId } : {}),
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

    // Auto-log income entry in Accounting ledger for this order
    let createdAccEntry: AccountingEntry | undefined;
    if (totalThb > 0) {
      const accId = makeId("acc");
      const accEntryData: Omit<AccountingEntry, "id"> = {
        date: getTodayIso(),
        type: "income",
        category: "ยอดขายสินค้า",
        title: `ยอดขายออเดอร์ #${newId} (${customerName})`,
        amountThb: totalThb,
        paymentMethod: orderType === "walk_in" ? "เงินสด" : "โอนธนาคาร",
        referenceCode: newId,
        note: items
          .map(
            (i) =>
              `${i.name}${i.colorName ? `(${i.colorName})` : ""} x${i.quantity}`
          )
          .join(", "),
        sourceOrderId: newId,
      };
      createdAccEntry = { id: accId, ...accEntryData };
      setAccountingEntries((prev) => [createdAccEntry!, ...prev]);
      if (cloudUser) {
        runCloudWrite(createAccountingDoc(cloudUser.uid, accId, accEntryData));
      }
    }

    const typeLabel = orderType === "walk_in" ? "Walk-in" : "ส่งของ";
    const noti = pushNotification(
      `ออเดอร์ใหม่ #${newId} (${typeLabel})`,
      `${customerName} · ฿${totalThb.toLocaleString()}`,
      "order",
      false
    );

    emitLiveAction("order:create", {
      order: newOrder,
      accountingEntry: createdAccEntry,
      notification: noti,
    });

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
    showToast(`สร้างออเดอร์ #${newId} (${typeLabel}) สำเร็จ`, "add_shopping_cart");
  };

  // --- Accounting Handlers (Owner-only) ---

  const handleAddAccountingEntry = (entry: Omit<AccountingEntry, "id">) => {
    if (role !== "owner") return;
    const id = makeId("acc");
    const created: AccountingEntry = { id, ...entry };
    setAccountingEntries((prev) => [created, ...prev]);
    emitLiveAction("accounting:create", { entry: created });
    if (cloudUser) {
      runCloudWrite(
        createAccountingDoc(cloudUser.uid, id, entry),
        "บันทึกรายการบัญชีลงคลาวด์ไม่สำเร็จ"
      );
    }
    showToast(
      `บันทึก${entry.type === "income" ? "รายรับ" : "รายจ่าย"} ฿${entry.amountThb.toLocaleString()} แล้ว`,
      "account_balance_wallet"
    );
  };

  const handleUpdateAccountingEntry = (
    id: string,
    updates: Omit<AccountingEntry, "id">
  ) => {
    if (role !== "owner") return;
    setAccountingEntries((prev) =>
      prev.map((e) => (e.id === id ? { id, ...updates } : e))
    );
    emitLiveAction("accounting:update", { entryId: id, updates });
    if (cloudUser) {
      runCloudWrite(
        updateAccountingDoc(cloudUser.uid, id, updates),
        "อัปเดตรายการบัญชีบนคลาวด์ไม่สำเร็จ"
      );
    }
    showToast("อัปเดตรายการบัญชีเรียบร้อยแล้ว", "save");
  };

  const handleDeleteAccountingEntry = (id: string) => {
    if (role !== "owner") return;
    setAccountingEntries((prev) => prev.filter((e) => e.id !== id));
    emitLiveAction("accounting:delete", { entryId: id });
    if (cloudUser) {
      runCloudWrite(deleteAccountingDoc(cloudUser.uid, id));
    }
    showToast("ลบรายการบัญชีเรียบร้อยแล้ว", "delete");
  };

  const handleClearAllAccountingEntries = () => {
    if (role !== "owner") return;
    const ids = accountingEntries.map((e) => e.id);
    setAccountingEntries([]);
    emitLiveAction("accounting:clear", {});
    if (cloudUser && ids.length > 0) {
      runCloudWrite(deleteDocsBatch(cloudUser.uid, "accounting", ids));
    }
    showToast("ล้างรายการบัญชีทั้งหมดแล้ว", "delete_sweep");
  };

  const handleSyncOrdersToAccounting = () => {
    if (role !== "owner") return;
    const syncedOrderIds = new Set(
      accountingEntries
        .map((e) => e.sourceOrderId)
        .filter((id): id is string => Boolean(id))
    );
    const unsyncedOrders = orders.filter(
      (o) => !syncedOrderIds.has(o.id) && o.totalThb > 0
    );

    if (unsyncedOrders.length === 0) {
      showToast("ออเดอร์ทั้งหมดถูกบันทึกลงสมุดบัญชีครบแล้ว", "check_circle");
      return;
    }

    const today = getTodayIso();
    const newEntries: AccountingEntry[] = unsyncedOrders.map((order, idx) => ({
      id: `${makeId("acc")}-${idx}`,
      date: today,
      type: "income",
      category: "ยอดขายสินค้า",
      title: `ยอดขายออเดอร์ #${order.id} (${order.customerName})`,
      amountThb: order.totalThb,
      paymentMethod:
        order.deliveryMethod === "cash" || order.orderType === "walk_in"
          ? "เงินสด"
          : "โอนธนาคาร",
      referenceCode: order.id,
      note: order.items
        .map(
          (i) =>
            `${i.name}${i.colorName ? `(${i.colorName})` : ""} x${i.quantity}`
        )
        .join(", "),
      sourceOrderId: order.id,
    }));

    setAccountingEntries((prev) => [...newEntries, ...prev]);
    emitLiveAction("accounting:sync_orders", { entries: newEntries });
    if (cloudUser) {
      newEntries.forEach(({ id, ...rest }) => {
        runCloudWrite(createAccountingDoc(cloudUser.uid, id, rest));
      });
    }
    showToast(
      `ดึงยอดขายจากออเดอร์เข้าบัญชี ${newEntries.length} รายการแล้ว`,
      "sync"
    );
  };

  const handleUpdatePromptPayConfig = (config: {
    promptPayId: string;
    promptPayName: string;
  }) => {
    const cleanId = config.promptPayId.trim().slice(0, 20);
    const cleanName = config.promptPayName.trim().slice(0, 80);
    setPromptPayId(cleanId);
    setPromptPayName(cleanName);
    emitLiveAction("settings:update", {
      promptPayId: cleanId,
      promptPayName: cleanName,
    });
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

  const handleRecordPromptPayPayment = (
    order: Order,
    paidAmountThb: number
  ) => {
    const amount = Number.isFinite(paidAmountThb) && paidAmountThb > 0
      ? Number(paidAmountThb.toFixed(2))
      : order.totalThb;
    const existing = accountingEntries.find(
      (e) => e.sourceOrderId === order.id
    );

    if (existing) {
      const updatedFields: Omit<AccountingEntry, "id"> = {
        date: existing.date || getTodayIso(),
        type: "income",
        category: existing.category || "ยอดขายสินค้า",
        title: `รับโอนพร้อมเพย์ออเดอร์ #${order.id} (${order.customerName})`,
        amountThb: amount,
        paymentMethod: "พร้อมเพย์",
        referenceCode: existing.referenceCode || order.id,
        note:
          existing.note ||
          order.items
            .map(
              (i) =>
                `${i.name}${i.colorName ? `(${i.colorName})` : ""} x${i.quantity}`
            )
            .join(", "),
        sourceOrderId: order.id,
        ...(existing.receiptImageUrl
          ? { receiptImageUrl: existing.receiptImageUrl }
          : {}),
      };
      setAccountingEntries((prev) =>
        prev.map((e) =>
          e.id === existing.id ? { id: existing.id, ...updatedFields } : e
        )
      );
      emitLiveAction("accounting:update", {
        entryId: existing.id,
        updates: updatedFields,
      });
      if (cloudUser) {
        runCloudWrite(
          updateAccountingDoc(cloudUser.uid, existing.id, updatedFields),
          "อัปเดตรายการรับโอนพร้อมเพย์บนคลาวด์ไม่สำเร็จ"
        );
      }
    } else {
      const accId = makeId("acc");
      const entryData: Omit<AccountingEntry, "id"> = {
        date: getTodayIso(),
        type: "income",
        category: "ยอดขายสินค้า",
        title: `รับโอนพร้อมเพย์ออเดอร์ #${order.id} (${order.customerName})`,
        amountThb: amount,
        paymentMethod: "พร้อมเพย์",
        referenceCode: order.id,
        note: order.items
          .map(
            (i) =>
              `${i.name}${i.colorName ? `(${i.colorName})` : ""} x${i.quantity}`
          )
          .join(", "),
        sourceOrderId: order.id,
      };
      const created: AccountingEntry = { id: accId, ...entryData };
      setAccountingEntries((prev) => [created, ...prev]);
      emitLiveAction("accounting:create", { entry: created });
      if (cloudUser) {
        runCloudWrite(
          createAccountingDoc(cloudUser.uid, accId, entryData),
          "บันทึกรับโอนพร้อมเพย์ลงคลาวด์ไม่สำเร็จ"
        );
      }
    }

    showToast(
      `ยืนยันรับโอนพร้อมเพย์ #${order.id} (฿${amount.toLocaleString()}) และบันทึกลงบัญชีแล้ว`,
      "task_alt"
    );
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
    emitLiveAction("customer:create", { customer: newCustomer });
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
    emitLiveAction("customer:update", { customerId, updates: cleanUpdates });
    if (cloudUser) {
      runCloudWrite(updateCustomerDoc(cloudUser.uid, customerId, updates));
    }
    showToast(`อัปเดตข้อมูล "${updates.name}" แล้ว`, "save");
  };

  const handleDeleteCustomer = (customerId: string) => {
    if (role !== "owner") return;
    const target = customers.find((c) => c.id === customerId);
    setCustomers((prev) => prev.filter((c) => c.id !== customerId));
    emitLiveAction("customer:delete", { customerId });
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
    emitLiveAction("product:delete", { productId });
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

  const handleDeleteCategory = (categoryName: string) => {
    if (role !== "owner") return;
    if (categories.length <= 1) return;
    const remaining = categories.filter((c) => c !== categoryName);
    setCategories(remaining);
    const fallbackCategory = remaining[0];
    const affectedProductIds = products
      .filter((p) => p.category === categoryName)
      .map((p) => p.id);
    if (fallbackCategory) {
      setProducts((prev) =>
        prev.map((p) =>
          p.category === categoryName ? { ...p, category: fallbackCategory } : p
        )
      );
    }
    emitLiveAction("category:delete", { categoryName });
    if (cloudUser) {
      runCloudWrite(
        updateWorkspaceSettings(cloudUser.uid, { categories: remaining })
      );
      if (fallbackCategory) {
        affectedProductIds.forEach((pid) => {
          runCloudWrite(
            updateProductDoc(cloudUser.uid, pid, { category: fallbackCategory })
          );
        });
      }
    }
    showToast(`ลบหมวดหมู่ "${categoryName}" แล้ว`, "delete");
  };

  const handleDeleteOrder = (orderId: string) => {
    if (role !== "owner") return;
    const targetOrder = orders.find((o) => o.id === orderId);
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
    setPrintingOrder((prev) => (prev?.id === orderId ? null : prev));
    setPaymentQrOrder((prev) => (prev?.id === orderId ? null : prev));
    setSharingOrderId((prev) => (prev === orderId ? null : prev));
    setConfirmingDeliveryOrder((prev) => (prev?.id === orderId ? null : prev));
    emitLiveAction("order:delete", { orderId });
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
    emitLiveAction("notification:delete", { notiId });
    if (cloudUser) {
      runCloudWrite(deleteNotificationDoc(cloudUser.uid, notiId));
    }
    showToast("ลบการแจ้งเตือนแล้ว", "delete");
  };

  const handleClearAllNotifications = () => {
    if (role !== "owner") return;
    const ids = notifications.map((n) => n.id);
    setNotifications([]);
    emitLiveAction("notification:clear", {});
    if (cloudUser && ids.length > 0) {
      runCloudWrite(deleteDocsBatch(cloudUser.uid, "notifications", ids));
    }
    showToast("ลบการแจ้งเตือนทั้งหมดแล้ว", "delete_sweep");
  };

  const handleDeleteApprovalRequest = (reqId: string) => {
    if (role !== "owner") return;
    setApprovals((prev) => prev.filter((a) => a.id !== reqId));
    emitLiveAction("approval:delete", { reqId });
    if (cloudUser) {
      runCloudWrite(deleteApprovalDoc(cloudUser.uid, reqId));
    }
    showToast(`ลบคำขออนุมัติ #${reqId} แล้ว`, "delete");
  };

  const handleClearAllApprovals = () => {
    if (role !== "owner") return;
    const ids = approvals.map((a) => a.id);
    setApprovals([]);
    emitLiveAction("approval:clear", {});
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
    emitLiveAction("customer:import", { customers: imported });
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
    liveClientRef.current?.requestResync();
    void fetchLiveCnyRate(true);
    if (cloudUser) {
      liveClientRef.current?.pushCloudSnapshot(localSnapshotRef.current);
    }
    stampSynced();
    showToast("ดึงข้อมูลเรียลไทม์ล่าสุดแล้ว", "sync");
  };

  const liveSyncDisplayLabel =
    liveStatus === "connected"
      ? `สด ${mergedDevices.length} เครื่อง · ${lastSyncedLabel}`
      : cloudStatus === "connected"
        ? `คลาวด์ · ${lastSyncedLabel}`
        : lastSyncedLabel;

  const handleTriggerInstallApp = async () => {
    const outcome = await pwa.promptInstall();
    if (outcome === "accepted") {
      showToast("กำลังติดตั้งแอพ DénewStock ลงหน้าจอหลัก", "install_mobile");
    } else if (outcome === "manual") {
      setShowInstallGuide(true);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-[100dvh] bg-surface text-on-surface flex flex-col items-center justify-center gap-3 px-4 pt-safe pb-safe">
        <img
          src="/icon.svg"
          alt="DénewStock"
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
      <LoginScreen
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
    );
  }

  return (
    <div className="min-h-[100dvh] bg-surface text-on-surface flex flex-col">
      <Header
        role={role}
        ownerName={ownerName}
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
        notifications={notifications}
        onMarkAllRead={() => {
          const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
          emitLiveAction("notification:read_all", {});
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
            emitLiveAction("notification:read", { notiId: noti.id });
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
          } else if (noti.type === "approval") setActiveTab("owner-auth");
        }}
        onDeleteNotification={handleDeleteNotification}
        onClearAllNotifications={handleClearAllNotifications}
        cloudStatus={cloudStatus}
        cloudUserEmail={accountIdentifier}
        cloudUserName={cloudUser?.displayName}
        liveStatus={liveStatus}
        onlineDevicesCount={mergedDevices.length}
        onCloudSyncClick={() => setShowMultiDeviceModal(true)}
        onDisconnectCloud={() => void handleDisconnectCloud()}
        onSyncAllToCloud={() => void handleSyncAllToCloud()}
        onExportStoreBackupJson={handleExportStoreBackupJson}
        isSyncingCloudAll={isSyncingCloudAll}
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
        pushPermission={pushPermission}
        pushEnabled={pushEnabled}
        onEnableOrTogglePush={() => void handleEnableOrTogglePush()}
        onSendLowStockPushNow={() => void handleSendLowStockPushNow()}
      />

      <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-4 md:px-6 main-mobile-spacing">
        <PWAInstallBanner
          pwa={pwa}
          onTriggerInstall={() => void handleTriggerInstallApp()}
        />

        {activeTab === "dashboard" && (
          <DashboardView
            role={role}
            products={products}
            orders={orders}
            categories={categories}
            lastSyncedLabel={liveSyncDisplayLabel}
            liveStatus={liveStatus}
            cloudStatus={cloudStatus}
            onlineDevicesCount={mergedDevices.length}
            liveLatencyMs={liveLatencyMs}
            onOpenMultiDevice={() => setShowMultiDeviceModal(true)}
            onSyncNow={handleSyncNow}
            onQuickCreateOrder={handleQuickCreateOrder}
            onQuickCreateOrderForProduct={handleQuickCreateOrderForProduct}
            onNavigateInventory={handleNavigateInventory}
            onNavigateOrdersWithTab={(tab) => {
              setActiveOrderTab(tab);
              setActiveTab("orders");
            }}
            onOpenStockIn={(mode) => setStockInModalMode(mode || "single")}
            onSelectProductForEdit={(prod) => setEditingProduct(prod)}
            onConfirmPack={handleConfirmPack}
            onMarkReadyToShip={handleMarkReadyToShip}
            onOpenPaymentQr={(order) => setPaymentQrOrder(order)}
            onOpenShareOrder={handleOpenShareOrder}
            onOpenShareShopLink={handleOpenShareShopLink}
            onDeleteOrder={handleDeleteOrder}
            onDeleteProduct={handleDeleteProduct}
            pushPermission={pushPermission}
            pushEnabled={pushEnabled}
            onEnableOrTogglePush={() => void handleEnableOrTogglePush()}
            onSendLowStockPushNow={() => void handleSendLowStockPushNow()}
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
            onOpenStockIn={(mode) => setStockInModalMode(mode || "single")}
            onOpenStockHistory={() => setActiveTab("stock-history")}
            onOpenShareShopLink={handleOpenShareShopLink}
            stockInCount={stockInRecords.length}
            onOpenAddProduct={() => setShowAddProductModal(true)}
            onAddCategory={handleAddCategory}
            onRenameCategory={handleRenameCategory}
            onMoveProductsCategory={handleMoveProductsCategory}
            onSelectProduct={(prod) => setEditingProduct(prod)}
            onDeleteProduct={handleDeleteProduct}
            onDeleteCategory={handleDeleteCategory}
          />
        )}

        {activeTab === "stock-history" && (
          <StockInHistoryView
            role={role}
            records={stockInRecords}
            accountingEntries={[]}
            onBackToInventory={() => setActiveTab("inventory")}
            onOpenStockIn={(mode) => setStockInModalMode(mode || "single")}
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
              setPreselectedOrderCustomer(null);
              setPreselectedOrderProduct(null);
              setShowCreateOrderModal(true);
            }}
            onOpenShareShopLink={handleOpenShareShopLink}
            shopEnabled={shopEnabled}
            onToggleItemPicked={handleToggleItemPicked}
            onConfirmPack={handleConfirmPack}
            onMarkReadyToShip={handleMarkReadyToShip}
            onConfirmShip={handleConfirmShip}
            onOpenPrintLabel={(order) => setPrintingOrder(order)}
            onOpenPaymentQr={(order) => setPaymentQrOrder(order)}
            onOpenShareOrder={handleOpenShareOrder}
            onOpenDeliveryConfirm={(order) => setConfirmingDeliveryOrder(order)}
            onDeleteOrder={handleDeleteOrder}
            onAttachItemImage={handleAttachOrderItemImage}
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

        {activeTab === "owner-auth" && (
          <OwnerAuthView
            role={role}
            ownerName={ownerName}
            onUpdateOwnerName={(newName) => {
              setOwnerName(newName);
              emitLiveAction("settings:update", { ownerName: newName });
              if (cloudUser) {
                runCloudWrite(
                  updateWorkspaceSettings(cloudUser.uid, { ownerName: newName })
                );
              }
              showToast(`อัปเดตชื่อเจ้าของร้านเป็น "${newName}" แล้ว`, "badge");
            }}
            ownerPin={ownerPin}
            onChangeOwnerPin={(newPin) => {
              setOwnerPin(newPin);
              emitLiveAction("settings:update", { ownerPin: newPin });
              if (cloudUser) {
                runCloudWrite(
                  updateWorkspaceSettings(cloudUser.uid, { ownerPin: newPin })
                );
              }
              showToast("เปลี่ยนรหัสผ่านเจ้าของร้านเรียบร้อยแล้ว", "key");
            }}
            promptPayId={promptPayId}
            promptPayName={promptPayName}
            onUpdatePromptPayConfig={handleUpdatePromptPayConfig}
            pendingCount={pendingOrdersCount}
            packingCount={packingOrdersCount}
            readyToShipCount={readyToShipOrdersCount}
            shippedCount={shippedOrdersCount}
            approvalRequests={approvals}
            onQuickCreateOrder={handleQuickCreateOrder}
            onGoToOrders={() => setActiveTab("orders")}
            onAuthenticateOwner={() =>
              handleRoleChange(
                "owner",
                "ปลดล็อกโหมดเจ้าของร้านแล้ว",
                "admin_panel_settings"
              )
            }
            onSwitchToStaff={() =>
              handleRoleChange("staff", "เข้าสู่โหมดพนักงานแล้ว", "badge")
            }
            onApproveStockRequest={handleApproveStockRequest}
            onDeleteApprovalRequest={handleDeleteApprovalRequest}
            onClearAllApprovals={handleClearAllApprovals}
            onNotify={showToast}
            cloudStatus={cloudStatus}
            cloudUserEmail={accountIdentifier}
            cloudUserName={cloudUser?.displayName}
            onChangeLoginPassword={handleChangeLoginPassword}
            isSyncingCloudAll={isSyncingCloudAll}
            liveStatus={liveStatus}
            onlineDevicesCount={mergedDevices.length}
            onOpenMultiDevice={() => setShowMultiDeviceModal(true)}
            onDisconnectCloud={() => void handleDisconnectCloud()}
            onSyncAllToCloud={() => void handleSyncAllToCloud()}
            backupCounts={{
              products: products.length,
              orders: orders.length,
              customers: customers.length,
              stockInRecords: stockInRecords.length,
            }}
            lastJsonBackupLabel={lastJsonBackupLabel}
            onExportStoreBackupJson={handleExportStoreBackupJson}
            isStandalone={pwa.isStandalone}
            onInstallApp={() => void handleTriggerInstallApp()}
          />
        )}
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
        <div className="bg-inverse-surface text-inverse-on-surface px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 max-w-sm w-full">
          <span className="material-symbols-outlined text-secondary-fixed-dim text-[20px]">
            {toast.icon}
          </span>
          <span className="text-[13px] flex-1">{toast.message}</span>
        </div>
      </div>

      {/* Modals */}
      {showMultiDeviceModal && (
        <MultiDeviceModal
          liveStatus={liveStatus}
          currentDeviceId={deviceId}
          currentDeviceName={deviceName}
          devices={mergedDevices}
          cloudStatus={cloudStatus}
          cloudUserEmail={accountIdentifier}
          isSyncingCloudAll={isSyncingCloudAll}
          cloudRecordCounts={{
            products: products.length,
            orders: orders.length,
            customers: customers.length,
          }}
          onRenameDevice={handleRenameDevice}
          onDisconnectCloud={() => void handleDisconnectCloud()}
          onSyncAllToCloud={() => void handleSyncAllToCloud()}
          onNotify={showToast}
          onClose={() => setShowMultiDeviceModal(false)}
        />
      )}

      {showAddProductModal && (
        <AddProductModal
          role={role}
          categories={categories}
          onAddCategory={handleAddCategory}
          onClose={() => setShowAddProductModal(false)}
          onSave={handleAddProduct}
        />
      )}

      {stockInModalMode && (
        <StockInModal
          role={role}
          initialMode={
            stockInModalMode === "quick_paste" ? "quick_paste" : "single"
          }
          products={products}
          categories={categories}
          onSubmitBatch={handleReceiveStockBatch}
          onNotify={showToast}
          onClose={() => setStockInModalMode(null)}
        />
      )}

      {editingProduct && (
        <EditProductModal
          product={editingProduct}
          role={role}
          categories={categories}
          pendingRequest={
            approvals.find(
              (a) =>
                a.productId === editingProduct.id && a.status === "pending"
            ) || null
          }
          onClose={() => setEditingProduct(null)}
          onUpdateOwner={handleUpdateProductOwner}
          onUpdateProductDetails={handleUpdateProductDetails}
          onRequestStockChange={handleRequestStockChange}
          onDeleteProduct={handleDeleteProduct}
          onSwitchToOwnerAuth={() => {
            if (role === "staff") {
              setShowOwnerPinModal(true);
            } else {
              setActiveTab("owner-auth");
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
              storeName={ownerName || "DénewStock"}
              shareToken={shareToken}
              publicShare={buildPublicOrderSharePayload(
                enrichedSharingOrder,
                ownerName || "DénewStock",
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
          storeName={ownerName || "DénewStock"}
          shopToken={shopToken}
          shopEnabled={shopEnabled}
          catalogPreview={buildPublicShopPayload({
            shopToken,
            ownerUid: cloudUser?.uid || "local",
            storeName: ownerName || "DénewStock",
            enabled: shopEnabled,
            promptPayId,
            promptPayName,
            categories,
            products,
          })}
          isSyncing={isSyncingPublicShop}
          onToggleEnabled={handleToggleShopEnabled}
          onRegenerateToken={handleRegenerateShopToken}
          onNotify={showToast}
          onClose={() => setShowShareShopLinkModal(false)}
        />
      )}

      {showCreateOrderModal && (
        <CreateOrderModal
          products={products}
          customers={customers}
          initialCustomer={preselectedOrderCustomer}
          initialProduct={preselectedOrderProduct}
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
          canEdit={
            role === "owner" || !confirmingDeliveryOrder.deliveryConfirmedAt
          }
          onClose={() => setConfirmingDeliveryOrder(null)}
          onConfirm={handleConfirmDelivery}
        />
      )}

      <PWAInstallGuideModal
        open={showInstallGuide}
        onClose={() => setShowInstallGuide(false)}
        isIOS={pwa.isIOS}
        isAndroid={pwa.isAndroid}
      />
    </div>
  );
}
