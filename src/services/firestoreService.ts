import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  INITIAL_CATEGORIES,
  LEGACY_DEFAULT_CATEGORIES,
} from "../data/initialData";
import {
  db,
  ensureFirestoreNetworkOnline,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from "../firebase";
import {
  AccountingEntry,
  AccountingPaymentMethod,
  AppNotification,
  AttendanceConfig,
  AttendanceRecord,
  AttendanceStaffProfile,
  CourierName,
  Customer,
  DailyWorkReport,
  DeliveryConfirmationMethod,
  IncomingShopOrder,
  IncomingShopOrderItem,
  Order,
  OrderChangeRequest,
  OrderChangeRequestItem,
  OrderChangeRequestStatus,
  OrderChangeRequestType,
  OrderFulfillmentType,
  OrderItem,
  OrderStatus,
  ProductColorVariant,
  ProductItem,
  PublicOrderShare,
  PublicOrderShareItem,
  PublicShopCatalog,
  PublicShopColorOption,
  PublicShopProduct,
  RoleMode,
  ShippingOption,
  ShopChatKeywordRule,
  ShopChatMessage,
  ShopChatSettings,
  ShopChatThread,
  StockApprovalColorChange,
  StockApprovalRequest,
  StockInRecord,
  StockInRecordItem,
} from "../types";
import { sanitizeFirestoreImageUrl } from "../utils/image";
import { isSafePublicImageUrl, isValidShareToken } from "../utils/orderShare";

// Constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const LIMITS = {
  OWNER_NAME_MAX: 80,
  OWNER_LINE_ID_MAX: 64,
  PROMPTPAY_ID_MAX: 20,
  PROMPTPAY_NAME_MAX: 80,
  PRODUCT_NAME_MAX: 160,
  SKU_MAX: 64,
  PRODUCT_SIZE_MAX: 100,
  PRODUCT_MATERIAL_MAX: 100,
  PRODUCT_USAGE_STYLE_MAX: 100,
  PRODUCT_TARGET_GENDER_MAX: 60,
  SEARCH_TAGS_MAX: 300,
  CATEGORY_MAX: 80,
  CATEGORIES_COUNT_MAX: 100,
  CUSTOMER_NAME_MAX: 120,
  CUSTOMER_PHONE_MAX: 40,
  CUSTOMER_LINE_MAX: 80,
  CUSTOMER_EMAIL_MAX: 120,
  CUSTOMER_ADDRESS_MAX: 400,
  CUSTOMER_NOTE_MAX: 500,
  CHANNEL_MAX: 60,
  CARRIER_NAME_MAX: 80,
  TRACKING_CODE_MAX: 64,
  DELIVERY_NOTE_MAX: 500,
  IMAGE_URL_MAX: 150000,
  LABEL_MAX: 60,
  REASON_MAX: 300,
  NOTI_TITLE_MAX: 120,
  NOTI_DETAIL_MAX: 300,
  ORDER_ITEMS_MAX: 50,
  ACC_TITLE_MAX: 200,
  ACC_REF_MAX: 64,
  ACC_NOTE_MAX: 500,
} as const;

const STANDARD_COURIERS: CourierName[] = [
  "Flash Express",
  "J&T Express",
  "Kerry Express",
  "ไปรษณีย์ไทย",
];

const ALLOWED_PAYMENT_METHODS: AccountingPaymentMethod[] = [
  "เงินสด",
  "โอนธนาคาร",
  "พร้อมเพย์",
  "บัตรเครดิต",
  "แพลตฟอร์ม (Shopee/TikTok)",
];

export interface WorkspaceDoc {
  uid: string;
  ownerName: string;
  storeLogoUrl?: string;
  ownerPin?: string;
  ownerLineId?: string;
  promptPayId?: string;
  promptPayName?: string;
  shopToken?: string;
  shopEnabled?: boolean;
  lineOaTargetId?: string;
  lineOaNotifyEnabled?: boolean;
  roleMode: RoleMode;
  categories: string[];
  exchangeRate: number;
  freightCost: number;
  splitByQty: boolean;
  autoSave: boolean;
  seeded: boolean;
}

export interface LocalSeedSnapshot {
  ownerName?: string;
  ownerPin?: string;
  ownerLineId?: string;
  promptPayId?: string;
  promptPayName?: string;
  categories?: string[];
  products?: ProductItem[];
  orders?: Order[];
  customers?: Customer[];
  approvals?: StockApprovalRequest[];
  notifications?: AppNotification[];
  accountingEntries?: AccountingEntry[];
  stockInRecords?: StockInRecord[];
}

function clampString(value: string, maxLen: number, fallback = "-"): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function clampNumber(value: number, minVal: number, maxVal: number): number {
  if (!Number.isFinite(value)) return minVal;
  return Math.min(maxVal, Math.max(minVal, value));
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 120);
  return cleaned || `id-${Date.now()}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as Partial<T>;
}

function sanitizeColors(colors?: ProductColorVariant[]): ProductColorVariant[] | undefined {
  if (!Array.isArray(colors) || colors.length === 0) return undefined;
  return colors.slice(0, 20).map((c) => {
    const clean: ProductColorVariant = {
      name: clampString(c.name, 40, "สีทั่วไป"),
      hex: clampString(c.hex, 16, "#18181b"),
    };
    if (typeof c.stock === "number" && Number.isFinite(c.stock)) {
      clean.stock = clampNumber(Math.round(c.stock), 0, 1000000);
    }
    const safeColorUrl = sanitizeFirestoreImageUrl(c.imageUrl);
    if (safeColorUrl) {
      clean.imageUrl = safeColorUrl;
    }
    return clean;
  });
}

function buildProductPayload(uid: string, prod: Omit<ProductItem, "id" | "updatedAt"> & { updatedAt?: string }) {
  const payload: Record<string, unknown> = {
    ownerUid: uid,
    name: clampString(prod.name, LIMITS.PRODUCT_NAME_MAX, "สินค้าใหม่"),
    sku: clampString(prod.sku, LIMITS.SKU_MAX, `SKU-${Date.now().toString().slice(-4)}`),
    origin: prod.origin === "th" ? "th" : "cn",
    category: clampString(prod.category, LIMITS.CATEGORY_MAX, "ทั่วไป"),
    stock: clampNumber(prod.stock, 0, 1000000),
    lowThreshold: clampNumber(prod.lowThreshold, 0, 100000),
    landedCostThb: clampNumber(prod.landedCostThb, 0, 10000000),
    sellPriceThb: clampNumber(prod.sellPriceThb, 0, 10000000),
    updatedAtLabel: clampString(prod.updatedAt || "เมื่อสักครู่", LIMITS.LABEL_MAX, "เมื่อสักครู่"),
  };
  if (typeof prod.cnyUnitPrice === "number") {
    payload.cnyUnitPrice = clampNumber(prod.cnyUnitPrice, 0, 1000000);
  }
  if (typeof prod.freightPerUnitThb === "number") {
    payload.freightPerUnitThb = clampNumber(prod.freightPerUnitThb, 0, 1000000);
  }
  const safeImageUrl = sanitizeFirestoreImageUrl(prod.imageUrl);
  if (safeImageUrl) {
    payload.imageUrl = safeImageUrl;
  }
  const cleanColors = sanitizeColors(prod.colors);
  if (cleanColors && cleanColors.length > 0) {
    payload.colors = cleanColors;
  }
  if (typeof prod.size === "string" && prod.size.trim()) {
    payload.size = prod.size.trim().slice(0, LIMITS.PRODUCT_SIZE_MAX);
  }
  if (typeof prod.material === "string" && prod.material.trim()) {
    payload.material = prod.material.trim().slice(0, LIMITS.PRODUCT_MATERIAL_MAX);
  }
  if (typeof prod.usageStyle === "string" && prod.usageStyle.trim()) {
    payload.usageStyle = prod.usageStyle.trim().slice(0, LIMITS.PRODUCT_USAGE_STYLE_MAX);
  }
  if (typeof prod.targetGender === "string" && prod.targetGender.trim()) {
    payload.targetGender = prod.targetGender.trim().slice(0, LIMITS.PRODUCT_TARGET_GENDER_MAX);
  }
  if (typeof prod.searchTags === "string" && prod.searchTags.trim()) {
    payload.searchTags = prod.searchTags.trim().slice(0, LIMITS.SEARCH_TAGS_MAX);
  }
  if (
    prod.restockStatus === "waiting_restock" ||
    prod.restockStatus === "no_restock"
  ) {
    payload.restockStatus = prod.restockStatus;
  }
  if (typeof prod.addedBy === "string" && prod.addedBy.trim()) {
    payload.addedBy = prod.addedBy.trim().slice(0, LIMITS.OWNER_NAME_MAX);
  }
  return payload;
}

function sanitizeOrderItems(items: OrderItem[]): OrderItem[] {
  return items.slice(0, LIMITS.ORDER_ITEMS_MAX).map((item) => {
    const clean: OrderItem = {
      productId: sanitizeDocId(item.productId),
      name: clampString(item.name, LIMITS.PRODUCT_NAME_MAX),
      sku: clampString(item.sku, LIMITS.SKU_MAX),
      quantity: clampNumber(item.quantity, 1, 100000),
      unitPriceThb: clampNumber(item.unitPriceThb, 0, 10000000),
      picked: Boolean(item.picked),
    };
    if (typeof item.pickedQuantity === "number" && Number.isFinite(item.pickedQuantity)) {
      clean.pickedQuantity = clampNumber(Math.round(item.pickedQuantity), 0, clean.quantity);
    }
    if (
      typeof item.returnedQuantity === "number" &&
      Number.isFinite(item.returnedQuantity) &&
      item.returnedQuantity > 0
    ) {
      clean.returnedQuantity = clampNumber(
        Math.round(item.returnedQuantity),
        0,
        clean.quantity
      );
    }
    if (item.outOfStock === true) {
      clean.outOfStock = true;
      clean.picked = false;
      clean.pickedQuantity = 0;
    }
    const safeItemImage = sanitizeFirestoreImageUrl(item.imageUrl);
    if (safeItemImage) {
      clean.imageUrl = safeItemImage;
    }
    if (typeof item.colorName === "string" && item.colorName.trim()) {
      clean.colorName = item.colorName.trim().slice(0, 40);
    }
    if (typeof item.colorHex === "string" && item.colorHex.trim()) {
      clean.colorHex = item.colorHex.trim().slice(0, 16);
    }
    return clean;
  });
}

function normalizeIsoDate(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function buildAccountingPayload(
  uid: string,
  entry: Omit<AccountingEntry, "id">
): Record<string, unknown> {
  const paymentMethod: AccountingPaymentMethod = ALLOWED_PAYMENT_METHODS.includes(
    entry.paymentMethod
  )
    ? entry.paymentMethod
    : "โอนธนาคาร";

  return stripUndefined({
    ownerUid: uid,
    date: normalizeIsoDate(entry.date),
    type: entry.type === "expense" ? "expense" : "income",
    category: clampString(entry.category, LIMITS.CATEGORY_MAX, "รายรับอื่นๆ"),
    title: clampString(entry.title, LIMITS.ACC_TITLE_MAX, "รายการบัญชี"),
    amountThb: clampNumber(entry.amountThb, 0.01, 100000000),
    paymentMethod,
    referenceCode:
      typeof entry.referenceCode === "string" && entry.referenceCode.trim()
        ? entry.referenceCode.trim().slice(0, LIMITS.ACC_REF_MAX)
        : undefined,
    note:
      typeof entry.note === "string" && entry.note.trim()
        ? entry.note.trim().slice(0, LIMITS.ACC_NOTE_MAX)
        : undefined,
    sourceOrderId:
      typeof entry.sourceOrderId === "string" && entry.sourceOrderId.trim()
        ? sanitizeDocId(entry.sourceOrderId)
        : undefined,
    receiptImageUrl: sanitizeFirestoreImageUrl(entry.receiptImageUrl),
  });
}

function sanitizeStockInItems(items: StockInRecordItem[]): StockInRecordItem[] {
  return items.slice(0, 100).map((item) => {
    const clean: StockInRecordItem = {
      sku: clampString(item.sku, LIMITS.SKU_MAX, "SKU"),
      name: clampString(item.name, LIMITS.PRODUCT_NAME_MAX, "สินค้า"),
      category: clampString(item.category, LIMITS.CATEGORY_MAX, "ทั่วไป"),
      quantity: Math.round(clampNumber(item.quantity, 0, 1000000)),
      sellPriceThb: Number(clampNumber(item.sellPriceThb, 0, 10000000).toFixed(2)),
    };
    if (typeof item.colorName === "string" && item.colorName.trim()) {
      clean.colorName = item.colorName.trim().slice(0, 40);
    }
    if (typeof item.colorHex === "string" && item.colorHex.trim()) {
      clean.colorHex = item.colorHex.trim().slice(0, 16);
    }
    if (typeof item.unitCostThb === "number" && Number.isFinite(item.unitCostThb)) {
      clean.unitCostThb = Number(clampNumber(item.unitCostThb, 0, 10000000).toFixed(2));
    }
    return clean;
  });
}

function buildStockInRecordPayload(
  uid: string,
  record: Omit<StockInRecord, "id" | "createdAtMillis">
): Record<string, unknown> {
  const paymentMethod: AccountingPaymentMethod = ALLOWED_PAYMENT_METHODS.includes(
    record.paymentMethod
  )
    ? record.paymentMethod
    : "โอนธนาคาร";

  const cleanItems = sanitizeStockInItems(record.items);
  return stripUndefined({
    ownerUid: uid,
    date: normalizeIsoDate(record.date),
    receivedAtLabel: clampString(record.receivedAtLabel, LIMITS.LABEL_MAX, "วันนี้"),
    billNumber: clampString(record.billNumber, LIMITS.ACC_REF_MAX, "-"),
    paymentMethod,
    totalUnits: Math.round(clampNumber(record.totalUnits, 0, 10000000)),
    skuCount: Math.max(1, Math.round(clampNumber(record.skuCount, 1, 500))),
    totalCostThb:
      typeof record.totalCostThb === "number" && Number.isFinite(record.totalCostThb)
        ? Number(clampNumber(record.totalCostThb, 0, 100000000).toFixed(2))
        : undefined,
    recordedBy: clampString(record.recordedBy, LIMITS.OWNER_NAME_MAX, "อุปกรณ์ร้านค้า"),
    receiptImageUrl: sanitizeFirestoreImageUrl(record.receiptImageUrl),
    items: cleanItems,
  });
}

export async function ensureUserWorkspace(
  uid: string,
  defaultOwnerName: string,
  seedSnapshot?: LocalSeedSnapshot
): Promise<WorkspaceDoc | null> {
  const workspacePath = `users/${uid}`;
  const workspaceRef = doc(db, "users", uid);

  let snap;
  try {
    await ensureFirestoreNetworkOnline();
    snap = await getDoc(workspaceRef);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      // Transient Safari/network wake hiccup — retry once softly before letting caller schedule background reconnect
      await new Promise<void>((resolve) => {
        if (typeof window !== "undefined") {
          window.setTimeout(resolve, 800);
        } else {
          setTimeout(resolve, 800);
        }
      });
      await ensureFirestoreNetworkOnline();
      try {
        snap = await getDoc(workspaceRef);
      } catch (retryError) {
        if (isFirestoreOfflineError(retryError)) {
          throw retryError;
        }
        handleFirestoreError(retryError, OperationType.GET, workspacePath);
      }
    } else {
      handleFirestoreError(error, OperationType.GET, workspacePath);
    }
  }

  if (snap.exists()) {
    const data = snap.data() as WorkspaceDoc;
    const existingCats: string[] = Array.isArray(data?.categories)
      ? data.categories.filter((c: unknown): c is string => typeof c === "string")
      : [];
    const hasLegacyDefault = existingCats.some((c) =>
      LEGACY_DEFAULT_CATEGORIES.includes(c)
    );
    if (hasLegacyDefault || existingCats.length === 0) {
      const customCats = existingCats.filter(
        (c) =>
          !LEGACY_DEFAULT_CATEGORIES.includes(c) &&
          !INITIAL_CATEGORIES.includes(c)
      );
      const migratedCategories = [...INITIAL_CATEGORIES, ...customCats].slice(
        0,
        LIMITS.CATEGORIES_COUNT_MAX
      );
      try {
        await updateDoc(workspaceRef, {
          categories: migratedCategories,
          updatedAt: serverTimestamp(),
        });
        return { ...data, categories: migratedCategories };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, workspacePath);
      }
    }
    return data;
  }

  const seedOwnerName = clampString(
    seedSnapshot?.ownerName || defaultOwnerName,
    LIMITS.OWNER_NAME_MAX,
    "คุณธนวัฒน์"
  );
  const seedOwnerPin =
    seedSnapshot?.ownerPin && /^\d{4}$/.test(seedSnapshot.ownerPin)
      ? seedSnapshot.ownerPin
      : "4145";
  const seedCategories =
    seedSnapshot?.categories && seedSnapshot.categories.length > 0
      ? seedSnapshot.categories
          .slice(0, LIMITS.CATEGORIES_COUNT_MAX)
          .map((c) => clampString(c, LIMITS.CATEGORY_MAX))
      : INITIAL_CATEGORIES.slice(0, LIMITS.CATEGORIES_COUNT_MAX);

  const seedPromptPayId =
    typeof seedSnapshot?.promptPayId === "string" &&
    seedSnapshot.promptPayId.trim().length > 0
      ? seedSnapshot.promptPayId.trim().slice(0, LIMITS.PROMPTPAY_ID_MAX)
      : undefined;
  const seedPromptPayName =
    typeof seedSnapshot?.promptPayName === "string" &&
    seedSnapshot.promptPayName.trim().length > 0
      ? seedSnapshot.promptPayName.trim().slice(0, LIMITS.PROMPTPAY_NAME_MAX)
      : undefined;

  // Step 1: Create parent workspace document first so workspaceExists(uid) passes for subcollections
  try {
    await setDoc(
      workspaceRef,
      stripUndefined({
        uid,
        ownerName: seedOwnerName,
        ownerPin: seedOwnerPin,
        promptPayId: seedPromptPayId,
        promptPayName: seedPromptPayName,
        roleMode: "staff",
        categories: seedCategories,
        exchangeRate: 4.95,
        freightCost: 1250,
        splitByQty: true,
        autoSave: true,
        seeded: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, workspacePath);
  }

  // Brand-new accounts start with empty store collections unless explicitly provided for this account
  const seedProducts = seedSnapshot?.products ?? [];
  const seedCustomers = seedSnapshot?.customers ?? [];
  const seedOrders = seedSnapshot?.orders ?? [];
  const seedApprovals = seedSnapshot?.approvals ?? [];
  const seedNotifications = seedSnapshot?.notifications ?? [];
  const seedAccounting = seedSnapshot?.accountingEntries ?? [];
  const seedStockInRecords = seedSnapshot?.stockInRecords ?? [];

  const seededProductIds = new Set<string>();
  const seededCustomerIds = new Set<string>();

  // Step 2: Seed products and customers first so approval & order references satisfy exists() rules
  const productsBatch = writeBatch(db);
  for (const prod of seedProducts) {
    const id = sanitizeDocId(prod.id);
    seededProductIds.add(id);
    const ref = doc(db, "users", uid, "products", id);
    productsBatch.set(ref, {
      ...buildProductPayload(uid, prod),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  for (const cust of seedCustomers) {
    const id = sanitizeDocId(cust.id);
    seededCustomerIds.add(id);
    const ref = doc(db, "users", uid, "customers", id);
    productsBatch.set(
      ref,
      stripUndefined({
        ownerUid: uid,
        name: clampString(cust.name, LIMITS.CUSTOMER_NAME_MAX, "ลูกค้า"),
        phone: cust.phone
          ? cust.phone.trim().slice(0, LIMITS.CUSTOMER_PHONE_MAX)
          : undefined,
        lineId: cust.lineId
          ? cust.lineId.trim().slice(0, LIMITS.CUSTOMER_LINE_MAX)
          : undefined,
        email: cust.email
          ? cust.email.trim().slice(0, LIMITS.CUSTOMER_EMAIL_MAX)
          : undefined,
        address: cust.address
          ? cust.address.trim().slice(0, LIMITS.CUSTOMER_ADDRESS_MAX)
          : undefined,
        note: cust.note
          ? cust.note.trim().slice(0, LIMITS.CUSTOMER_NOTE_MAX)
          : undefined,
        createdAtLabel: clampString(cust.createdAt, LIMITS.LABEL_MAX, "วันนี้"),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }
  try {
    await productsBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/products`);
  }

  // Step 3: Seed orders, approvals, notifications, and accounting entries
  const restBatch = writeBatch(db);
  for (const order of seedOrders) {
    const id = sanitizeDocId(order.id);
    const ref = doc(db, "users", uid, "orders", id);
    const orderDoc: Record<string, unknown> = {
      ownerUid: uid,
      customerName: clampString(order.customerName, LIMITS.CUSTOMER_NAME_MAX),
      status: order.status,
      totalThb: clampNumber(order.totalThb, 0, 10000000),
      createdAtLabel: clampString(order.createdAt, LIMITS.LABEL_MAX),
      items: sanitizeOrderItems(order.items),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (order.customerId) {
      const cleanCustId = sanitizeDocId(order.customerId);
      if (seededCustomerIds.has(cleanCustId)) {
        orderDoc.customerId = cleanCustId;
      }
    }
    if (order.channel) {
      orderDoc.channel = clampString(order.channel, LIMITS.CHANNEL_MAX);
    }
    if (order.orderType === "walk_in" || order.orderType === "delivery") {
      orderDoc.orderType = order.orderType;
    }
    if (
      order.shippingOption === "store_delivery" ||
      order.shippingOption === "carrier" ||
      order.shippingOption === "store_pickup"
    ) {
      orderDoc.shippingOption = order.shippingOption;
    }
    if (order.carrierName) {
      orderDoc.carrierName = clampString(order.carrierName, LIMITS.CARRIER_NAME_MAX);
    }
    if (order.courier) orderDoc.courier = order.courier;
    if (order.trackingCode) {
      orderDoc.trackingCode = clampString(order.trackingCode, LIMITS.TRACKING_CODE_MAX);
    }
    restBatch.set(ref, orderDoc);
  }

  for (const req of seedApprovals) {
    const cleanProdId = sanitizeDocId(req.productId);
    if (!seededProductIds.has(cleanProdId)) continue;
    const id = sanitizeDocId(req.id);
    const ref = doc(db, "users", uid, "approvals", id);
    restBatch.set(
      ref,
      stripUndefined({
        ownerUid: uid,
        productId: cleanProdId,
        productName: clampString(req.productName, LIMITS.PRODUCT_NAME_MAX),
        sku: clampString(req.sku, LIMITS.SKU_MAX),
        requestedBy: clampString(req.requestedBy, LIMITS.OWNER_NAME_MAX),
        currentStock: clampNumber(req.currentStock, 0, 1000000),
        requestedStock: clampNumber(req.requestedStock, 0, 1000000),
        requestedColors: sanitizeApprovalColors(req.requestedColors),
        reason: clampString(req.reason, LIMITS.REASON_MAX),
        createdAtLabel: clampString(req.createdAt, LIMITS.LABEL_MAX),
        status: req.status === "pending" ? "pending" : "pending",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const noti of seedNotifications) {
    const id = sanitizeDocId(noti.id);
    const ref = doc(db, "users", uid, "notifications", id);
    restBatch.set(ref, {
      ownerUid: uid,
      title: clampString(noti.title, LIMITS.NOTI_TITLE_MAX),
      detail: clampString(noti.detail, LIMITS.NOTI_DETAIL_MAX),
      timeLabel: clampString(noti.time, LIMITS.LABEL_MAX),
      type: noti.type,
      read: Boolean(noti.read),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const entry of seedAccounting) {
    const id = sanitizeDocId(entry.id);
    const ref = doc(db, "users", uid, "accounting", id);
    restBatch.set(ref, {
      ...buildAccountingPayload(uid, entry),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const rec of seedStockInRecords) {
    if (!Array.isArray(rec.items) || rec.items.length === 0) continue;
    const id = sanitizeDocId(rec.id);
    const ref = doc(db, "users", uid, "stockInRecords", id);
    restBatch.set(ref, {
      ...buildStockInRecordPayload(uid, rec),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await restBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}/orders`);
  }

  return {
    uid,
    ownerName: seedOwnerName,
    ownerPin: seedOwnerPin,
    promptPayId: seedPromptPayId,
    promptPayName: seedPromptPayName,
    roleMode: "staff",
    categories: seedCategories,
    exchangeRate: 4.95,
    freightCost: 1250,
    splitByQty: true,
    autoSave: true,
    seeded: true,
  };
}

export async function fetchWorkspaceOnce(uid: string): Promise<WorkspaceDoc | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, "users", uid));
    return snap.exists() ? (snap.data() as WorkspaceDoc) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

export async function fetchCustomersOnce(
  uid: string,
  maxItems = 300
): Promise<Customer[]> {
  const path = `users/${uid}/customers`;
  const q = query(
    collection(db, "users", uid, "customers"),
    where("ownerUid", "==", uid),
    limit(maxItems)
  );
  try {
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => {
        const data = d.data();
        const createdMillis =
          data.createdAt && typeof data.createdAt.toMillis === "function"
            ? data.createdAt.toMillis()
            : 0;
        return {
          _sort: createdMillis,
          customer: {
            id: d.id,
            name: String(data.name || ""),
            phone:
              typeof data.phone === "string" && data.phone.trim()
                ? data.phone
                : undefined,
            lineId:
              typeof data.lineId === "string" && data.lineId.trim()
                ? data.lineId
                : undefined,
            email:
              typeof data.email === "string" && data.email.trim()
                ? data.email
                : undefined,
            address:
              typeof data.address === "string" && data.address.trim()
                ? data.address
                : undefined,
            note:
              typeof data.note === "string" && data.note.trim()
                ? data.note
                : undefined,
            createdAt: String(data.createdAtLabel || "วันนี้"),
          } as Customer,
        };
      })
      .sort((a, b) => b._sort - a._sort)
      .map((entry) => entry.customer);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function fetchApprovalsOnce(
  uid: string,
  maxItems = 100
): Promise<StockApprovalRequest[]> {
  const path = `users/${uid}/approvals`;
  const q = query(
    collection(db, "users", uid, "approvals"),
    where("ownerUid", "==", uid),
    limit(maxItems)
  );
  try {
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => {
      const data = d.data();
      const rawReqColors = Array.isArray(data.requestedColors)
        ? (data.requestedColors as Array<Record<string, unknown>>)
            .slice(0, 20)
            .filter(
              (c) => c && typeof c.name === "string" && c.name.trim().length > 0
            )
            .map((c) => ({
              name: String(c.name).trim().slice(0, 40),
              hex:
                typeof c.hex === "string" && c.hex.trim()
                  ? c.hex.trim().slice(0, 16)
                  : "#94A3B8",
              currentStock: clampNumber(Number(c.currentStock ?? 0), 0, 1000000),
              requestedStock: clampNumber(
                Number(c.requestedStock ?? 0),
                0,
                1000000
              ),
            }))
        : undefined;
      return {
        id: d.id,
        productId: String(data.productId || ""),
        productName: String(data.productName || ""),
        sku: String(data.sku || ""),
        requestedBy: String(data.requestedBy || "พนักงานหน้าร้าน"),
        currentStock: Number(data.currentStock || 0),
        requestedStock: Number(data.requestedStock || 0),
        requestedColors:
          rawReqColors && rawReqColors.length > 0 ? rawReqColors : undefined,
        reason: String(data.reason || ""),
        createdAt: String(data.createdAtLabel || ""),
        status: data.status || "pending",
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

function sanitizeOrderChangeItems(
  items: OrderChangeRequestItem[]
): OrderChangeRequestItem[] {
  return items.slice(0, LIMITS.ORDER_ITEMS_MAX).map((item) => {
    const clean: OrderChangeRequestItem = {
      itemIndex: Math.max(0, Math.round(Number(item.itemIndex) || 0)),
      productId: sanitizeDocId(item.productId),
      name: clampString(item.name, LIMITS.PRODUCT_NAME_MAX),
      sku: clampString(item.sku, LIMITS.SKU_MAX),
      quantity: clampNumber(Math.round(Number(item.quantity) || 1), 1, 100000),
      unitPriceThb: clampNumber(Number(item.unitPriceThb) || 0, 0, 10000000),
    };
    if (typeof item.colorName === "string" && item.colorName.trim()) {
      clean.colorName = item.colorName.trim().slice(0, 40);
    }
    if (typeof item.colorHex === "string" && item.colorHex.trim()) {
      clean.colorHex = item.colorHex.trim().slice(0, 16);
    }
    const safeImg = sanitizeFirestoreImageUrl(item.imageUrl);
    if (safeImg && safeImg.length <= 4000) {
      clean.imageUrl = safeImg;
    }
    if (
      typeof item.replacementProductId === "string" &&
      item.replacementProductId.trim()
    ) {
      clean.replacementProductId = sanitizeDocId(item.replacementProductId);
    }
    if (
      typeof item.replacementProductName === "string" &&
      item.replacementProductName.trim()
    ) {
      clean.replacementProductName = clampString(
        item.replacementProductName,
        LIMITS.PRODUCT_NAME_MAX
      );
    }
    if (typeof item.replacementSku === "string" && item.replacementSku.trim()) {
      clean.replacementSku = clampString(item.replacementSku, LIMITS.SKU_MAX);
    }
    if (
      typeof item.replacementColorName === "string" &&
      item.replacementColorName.trim()
    ) {
      clean.replacementColorName = item.replacementColorName.trim().slice(0, 40);
    }
    if (
      typeof item.replacementColorHex === "string" &&
      item.replacementColorHex.trim()
    ) {
      clean.replacementColorHex = item.replacementColorHex.trim().slice(0, 16);
    }
    if (
      typeof item.replacementUnitPriceThb === "number" &&
      Number.isFinite(item.replacementUnitPriceThb)
    ) {
      clean.replacementUnitPriceThb = clampNumber(
        item.replacementUnitPriceThb,
        0,
        10000000
      );
    }
    const safeRepImg = sanitizeFirestoreImageUrl(item.replacementImageUrl);
    if (safeRepImg && safeRepImg.length <= 4000) {
      clean.replacementImageUrl = safeRepImg;
    }
    return clean;
  });
}

export async function fetchOrderChangeRequestsOnce(
  uid: string,
  maxItems = 150
): Promise<OrderChangeRequest[]> {
  const path = `users/${uid}/orderChangeRequests`;
  const q = query(
    collection(db, "users", uid, "orderChangeRequests"),
    where("ownerUid", "==", uid),
    limit(maxItems)
  );
  try {
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => {
        const data = d.data();
        const createdMillis =
          data.createdAt && typeof data.createdAt.toMillis === "function"
            ? data.createdAt.toMillis()
            : 0;
        const rawType = String(data.type || "exchange_same");
        const safeType: OrderChangeRequestType =
          rawType === "exchange_different" || rawType === "return"
            ? rawType
            : "exchange_same";
        const rawStatus = String(data.status || "pending");
        const safeStatus: OrderChangeRequestStatus =
          rawStatus === "approved" ||
          rawStatus === "rejected" ||
          rawStatus === "completed"
            ? rawStatus
            : "pending";
        const parsedItems: OrderChangeRequestItem[] = Array.isArray(data.items)
          ? (data.items as Array<Record<string, unknown>>)
              .slice(0, LIMITS.ORDER_ITEMS_MAX)
              .map((it) => ({
                itemIndex: Math.max(0, Math.round(Number(it.itemIndex ?? 0))),
                productId: String(it.productId || ""),
                name: String(it.name || ""),
                sku: String(it.sku || ""),
                quantity: Math.max(1, Math.round(Number(it.quantity ?? 1))),
                unitPriceThb: Number(it.unitPriceThb ?? 0),
                colorName:
                  typeof it.colorName === "string" && it.colorName.trim()
                    ? it.colorName.trim()
                    : undefined,
                colorHex:
                  typeof it.colorHex === "string" && it.colorHex.trim()
                    ? it.colorHex.trim()
                    : undefined,
                imageUrl:
                  typeof it.imageUrl === "string" && it.imageUrl.trim()
                    ? it.imageUrl.trim()
                    : undefined,
                replacementProductId:
                  typeof it.replacementProductId === "string" &&
                  it.replacementProductId.trim()
                    ? it.replacementProductId.trim()
                    : undefined,
                replacementProductName:
                  typeof it.replacementProductName === "string" &&
                  it.replacementProductName.trim()
                    ? it.replacementProductName.trim()
                    : undefined,
                replacementSku:
                  typeof it.replacementSku === "string" &&
                  it.replacementSku.trim()
                    ? it.replacementSku.trim()
                    : undefined,
                replacementColorName:
                  typeof it.replacementColorName === "string" &&
                  it.replacementColorName.trim()
                    ? it.replacementColorName.trim()
                    : undefined,
                replacementColorHex:
                  typeof it.replacementColorHex === "string" &&
                  it.replacementColorHex.trim()
                    ? it.replacementColorHex.trim()
                    : undefined,
                replacementUnitPriceThb:
                  typeof it.replacementUnitPriceThb === "number"
                    ? it.replacementUnitPriceThb
                    : undefined,
                replacementImageUrl:
                  typeof it.replacementImageUrl === "string" &&
                  it.replacementImageUrl.trim()
                    ? it.replacementImageUrl.trim()
                    : undefined,
              }))
          : [];
        const req: OrderChangeRequest = {
          id: d.id,
          orderId: String(data.orderId || ""),
          customerName: String(data.customerName || "ลูกค้า"),
          type: safeType,
          status: safeStatus,
          reason: String(data.reason || ""),
          requestedBy: String(data.requestedBy || "พนักงานหน้าร้าน"),
          createdAt: String(data.createdAtLabel || "วันนี้"),
          items: parsedItems,
          replacementProductId:
            typeof data.replacementProductId === "string" &&
            data.replacementProductId.trim()
              ? data.replacementProductId
              : undefined,
          replacementProductName:
            typeof data.replacementProductName === "string" &&
            data.replacementProductName.trim()
              ? data.replacementProductName
              : undefined,
          replacementSku:
            typeof data.replacementSku === "string" && data.replacementSku.trim()
              ? data.replacementSku
              : undefined,
          replacementColorName:
            typeof data.replacementColorName === "string" &&
            data.replacementColorName.trim()
              ? data.replacementColorName
              : undefined,
          replacementColorHex:
            typeof data.replacementColorHex === "string" &&
            data.replacementColorHex.trim()
              ? data.replacementColorHex
              : undefined,
          replacementUnitPriceThb:
            typeof data.replacementUnitPriceThb === "number"
              ? data.replacementUnitPriceThb
              : undefined,
          replacementImageUrl:
            typeof data.replacementImageUrl === "string" &&
            data.replacementImageUrl.trim()
              ? data.replacementImageUrl
              : undefined,
          resolvedBy:
            typeof data.resolvedBy === "string" && data.resolvedBy.trim()
              ? data.resolvedBy
              : undefined,
          resolvedAtLabel:
            typeof data.resolvedAtLabel === "string" &&
            data.resolvedAtLabel.trim()
              ? data.resolvedAtLabel
              : undefined,
          exchangeDeliveredBy:
            typeof data.exchangeDeliveredBy === "string" &&
            data.exchangeDeliveredBy.trim()
              ? data.exchangeDeliveredBy
              : undefined,
          exchangeDeliveredAtLabel:
            typeof data.exchangeDeliveredAtLabel === "string" &&
            data.exchangeDeliveredAtLabel.trim()
              ? data.exchangeDeliveredAtLabel
              : undefined,
        };
        return { _sort: createdMillis, req };
      })
      .sort((a, b) => b._sort - a._sort)
      .map((entry) => entry.req);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function fetchNotificationsOnce(
  uid: string,
  maxItems = 50
): Promise<AppNotification[]> {
  const path = `users/${uid}/notifications`;
  const q = query(
    collection(db, "users", uid, "notifications"),
    where("ownerUid", "==", uid),
    limit(maxItems)
  );
  try {
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => {
        const data = d.data();
        const createdMillis =
          data.createdAt && typeof data.createdAt.toMillis === "function"
            ? data.createdAt.toMillis()
            : 0;
        return {
          _sort: createdMillis,
          noti: {
            id: d.id,
            title: String(data.title || ""),
            detail: String(data.detail || ""),
            time: String(data.timeLabel || ""),
            type: data.type || "system",
            read: Boolean(data.read),
          } as AppNotification,
        };
      })
      .sort((a, b) => b._sort - a._sort)
      .map((entry) => entry.noti);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function fetchStockInRecordsOnce(
  uid: string,
  maxItems = 150
): Promise<StockInRecord[]> {
  const path = `users/${uid}/stockInRecords`;
  const q = query(
    collection(db, "users", uid, "stockInRecords"),
    where("ownerUid", "==", uid),
    limit(maxItems)
  );
  try {
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => {
        const data = d.data();
        const createdMillis =
          data.createdAt && typeof data.createdAt.toMillis === "function"
            ? data.createdAt.toMillis()
            : 0;
        return {
          _sort: createdMillis,
          record: {
            id: d.id,
            date: String(data.date || normalizeIsoDate("")),
            receivedAtLabel: String(data.receivedAtLabel || ""),
            createdAtMillis: createdMillis > 0 ? createdMillis : undefined,
            billNumber: String(data.billNumber || "-"),
            paymentMethod: (ALLOWED_PAYMENT_METHODS.includes(
              data.paymentMethod as AccountingPaymentMethod
            )
              ? data.paymentMethod
              : "โอนธนาคาร") as AccountingPaymentMethod,
            totalUnits: Number(data.totalUnits || 0),
            skuCount: Number(data.skuCount || 1),
            totalCostThb:
              typeof data.totalCostThb === "number"
                ? data.totalCostThb
                : undefined,
            recordedBy: String(data.recordedBy || "อุปกรณ์ร้านค้า"),
            receiptImageUrl:
              typeof data.receiptImageUrl === "string" &&
              data.receiptImageUrl.trim().length > 0
                ? data.receiptImageUrl
                : undefined,
            items: Array.isArray(data.items)
              ? (data.items as StockInRecordItem[])
              : [],
          } as StockInRecord,
        };
      })
      .sort((a, b) => {
        if (b.record.date !== a.record.date) {
          return b.record.date.localeCompare(a.record.date);
        }
        return b._sort - a._sort;
      })
      .map((entry) => entry.record);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export function subscribeProducts(
  uid: string,
  onData: (products: ProductItem[]) => void,
  onError: (err: unknown) => void,
  maxItems = 500
) {
  const path = `users/${uid}/products`;
  const q = query(
    collection(db, "users", uid, "products"),
    where("ownerUid", "==", uid),
    limit(maxItems)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const withTime = snapshot.docs.map((d) => {
        const data = d.data();
        const createdMs =
          data.createdAt && typeof data.createdAt.toMillis === "function"
            ? data.createdAt.toMillis()
            : 0;
        const updatedMs =
          data.updatedAt && typeof data.updatedAt.toMillis === "function"
            ? data.updatedAt.toMillis()
            : 0;
        const idTsMatch = d.id.match(/(\d{10,13})/);
        const idMs = idTsMatch ? Number(idTsMatch[1]) : 0;
        const sortMs = createdMs || updatedMs || idMs;
        const item: ProductItem = {
          id: d.id,
          name: String(data.name || ""),
          sku: String(data.sku || ""),
          origin: data.origin === "th" ? "th" : "cn",
          category: String(data.category || "ทั่วไป"),
          stock: Number(data.stock || 0),
          lowThreshold: Number(data.lowThreshold || 10),
          landedCostThb: Number(data.landedCostThb || 0),
          cnyUnitPrice: typeof data.cnyUnitPrice === "number" ? data.cnyUnitPrice : undefined,
          freightPerUnitThb:
            typeof data.freightPerUnitThb === "number" ? data.freightPerUnitThb : undefined,
          sellPriceThb: Number(data.sellPriceThb || 0),
          imageUrl: typeof data.imageUrl === "string" ? data.imageUrl : undefined,
          thumbUrl: typeof data.thumbUrl === "string" ? data.thumbUrl : undefined,
          mediumUrl: typeof data.mediumUrl === "string" ? data.mediumUrl : undefined,
          image: typeof data.image === "string" ? data.image : undefined,
          colors: Array.isArray(data.colors)
            ? (data.colors as ProductColorVariant[])
            : undefined,
          size:
            typeof data.size === "string" && data.size.trim()
              ? data.size.trim().slice(0, LIMITS.PRODUCT_SIZE_MAX)
              : undefined,
          material:
            typeof data.material === "string" && data.material.trim()
              ? data.material.trim().slice(0, LIMITS.PRODUCT_MATERIAL_MAX)
              : undefined,
          usageStyle:
            typeof data.usageStyle === "string" && data.usageStyle.trim()
              ? data.usageStyle.trim().slice(0, LIMITS.PRODUCT_USAGE_STYLE_MAX)
              : undefined,
          targetGender:
            typeof data.targetGender === "string" && data.targetGender.trim()
              ? data.targetGender.trim().slice(0, LIMITS.PRODUCT_TARGET_GENDER_MAX)
              : undefined,
          searchTags:
            typeof data.searchTags === "string" && data.searchTags.trim()
              ? data.searchTags.trim().slice(0, LIMITS.SEARCH_TAGS_MAX)
              : undefined,
          restockStatus:
            data.restockStatus === "waiting_restock" ||
            data.restockStatus === "no_restock"
              ? data.restockStatus
              : undefined,
          addedBy:
            typeof data.addedBy === "string" && data.addedBy.trim()
              ? data.addedBy.trim()
              : undefined,
          updatedAt: String(data.updatedAtLabel || "เมื่อสักครู่"),
        };
        return { item, sortMs };
      });
      withTime.sort((a, b) => b.sortMs - a.sortMs);
      onData(withTime.map((entry) => entry.item));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeOrders(
  uid: string,
  onData: (orders: Order[], meta?: { reachedLimit: boolean }) => void,
  onError: (err: unknown) => void,
  maxItems = 80
) {
  const path = `users/${uid}/orders`;
  let activeUnsub: (() => void) | null = null;
  let unsubscribed = false;

  const mapSnapshot = (snapshot: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) =>
    snapshot.docs
      .map((d) => {
        const data = d.data() as Record<string, any>;
        const createdMillis =
          data.createdAt && typeof data.createdAt.toMillis === "function"
            ? data.createdAt.toMillis()
            : 0;
        return {
          _sort: createdMillis,
          order: {
            id: d.id,
            customerId:
              typeof data.customerId === "string" ? data.customerId : undefined,
            customerName: String(data.customerName || ""),
            channel: typeof data.channel === "string" ? data.channel : undefined,
            orderType:
              data.orderType === "walk_in" || data.orderType === "delivery"
                ? (data.orderType as OrderFulfillmentType)
                : undefined,
            status: data.status || "pending",
            totalThb: Number(data.totalThb || 0),
            createdAt: String(data.createdAtLabel || ""),
            createdAtMillis: createdMillis > 0 ? createdMillis : undefined,
            shippingOption:
              data.shippingOption === "store_delivery" ||
              data.shippingOption === "carrier" ||
              data.shippingOption === "store_pickup"
                ? (data.shippingOption as ShippingOption)
                : undefined,
            carrierName:
              typeof data.carrierName === "string" ? data.carrierName : undefined,
            courier: data.courier as CourierName | undefined,
            trackingCode: typeof data.trackingCode === "string" ? data.trackingCode : undefined,
            deliveryMethod: data.deliveryMethod as DeliveryConfirmationMethod | undefined,
            deliveryProofImage:
              typeof data.deliveryProofImage === "string" ? data.deliveryProofImage : undefined,
            cashReceivedThb:
              typeof data.cashReceivedThb === "number" ? data.cashReceivedThb : undefined,
            deliveryNote: typeof data.deliveryNote === "string" ? data.deliveryNote : undefined,
            deliveryConfirmedAt:
              typeof data.deliveryConfirmedAt === "string"
                ? data.deliveryConfirmedAt
                : undefined,
            createdBy:
              typeof data.createdBy === "string" && data.createdBy.trim()
                ? data.createdBy.trim()
                : undefined,
            packedBy:
              typeof data.packedBy === "string" && data.packedBy.trim()
                ? data.packedBy.trim()
                : undefined,
            readyBy:
              typeof data.readyBy === "string" && data.readyBy.trim()
                ? data.readyBy.trim()
                : undefined,
            shippedBy:
              typeof data.shippedBy === "string" && data.shippedBy.trim()
                ? data.shippedBy.trim()
                : undefined,
            deliveryConfirmedBy:
              typeof data.deliveryConfirmedBy === "string" &&
              data.deliveryConfirmedBy.trim()
                ? data.deliveryConfirmedBy.trim()
                : undefined,
            shareToken: isValidShareToken(data.shareToken)
              ? data.shareToken
              : undefined,
            referencePhotos: Array.isArray(data.referencePhotos)
              ? data.referencePhotos
                  .filter(
                    (u: unknown): u is string =>
                      typeof u === "string" &&
                      (u.startsWith("https://") || u.startsWith("/api/photos/")) &&
                      u.length <= 2000
                  )
                  .slice(0, 6)
              : undefined,
            items: Array.isArray(data.items) ? (data.items as OrderItem[]) : [],
          } as Order,
        };
      })
      .sort((a, b) => b._sort - a._sort)
      .map((entry) => entry.order);

  const attachFallback = () => {
    if (unsubscribed) return;
    const fallbackLimit = Math.max(maxItems, 300);
    const fallbackQ = query(
      collection(db, "users", uid, "orders"),
      where("ownerUid", "==", uid),
      limit(fallbackLimit)
    );
    activeUnsub = onSnapshot(
      fallbackQ,
      (snapshot) => {
        if (unsubscribed) return;
        onData(mapSnapshot(snapshot), {
          reachedLimit: snapshot.docs.length >= fallbackLimit,
        });
      },
      (error) => {
        if (unsubscribed) return;
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped);
        }
      }
    );
  };

  const orderedQ = query(
    collection(db, "users", uid, "orders"),
    where("ownerUid", "==", uid),
    orderBy("createdAt", "desc"),
    limit(maxItems)
  );

  activeUnsub = onSnapshot(
    orderedQ,
    (snapshot) => {
      if (unsubscribed) return;
      onData(mapSnapshot(snapshot), {
        reachedLimit: snapshot.docs.length >= maxItems,
      });
    },
    (error) => {
      if (unsubscribed) return;
      const code = (error as { code?: string })?.code || "";
      const msg = String((error as { message?: string })?.message || "").toLowerCase();
      if (code === "failed-precondition" || msg.includes("index")) {
        try {
          activeUnsub?.();
        } catch {
          // ignore
        }
        attachFallback();
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );

  return () => {
    unsubscribed = true;
    try {
      activeUnsub?.();
    } catch {
      // ignore
    }
  };
}

// --- Write Operations ---

export async function updateWorkspaceSettings(
  uid: string,
  updates: Partial<{
    ownerName: string;
    storeLogoUrl: string;
    ownerPin: string;
    promptPayId: string;
    promptPayName: string;
    shopToken: string;
    shopEnabled: boolean;
    lineOaTargetId: string;
    lineOaNotifyEnabled: boolean;
    roleMode: RoleMode;
    categories: string[];
    exchangeRate: number;
    freightCost: number;
    splitByQty: boolean;
    autoSave: boolean;
  }>
) {
  const path = `users/${uid}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.ownerName !== undefined) {
    clean.ownerName = clampString(updates.ownerName, LIMITS.OWNER_NAME_MAX, "คุณธนวัฒน์");
  }
  if (updates.storeLogoUrl !== undefined) {
    const safeLogo = sanitizeFirestoreImageUrl(updates.storeLogoUrl);
    if (safeLogo) {
      clean.storeLogoUrl = safeLogo;
    } else if (updates.storeLogoUrl.trim() === "") {
      clean.storeLogoUrl = deleteField();
    }
  }
  if (updates.ownerPin !== undefined && /^\d{4}$/.test(updates.ownerPin)) {
    clean.ownerPin = updates.ownerPin;
  }
  if (updates.promptPayId !== undefined) {
    clean.promptPayId = updates.promptPayId.trim().slice(0, LIMITS.PROMPTPAY_ID_MAX);
  }
  if (updates.promptPayName !== undefined) {
    clean.promptPayName = updates.promptPayName.trim().slice(0, LIMITS.PROMPTPAY_NAME_MAX);
  }
  if (updates.shopToken !== undefined && isValidShareToken(updates.shopToken)) {
    clean.shopToken = updates.shopToken;
  }
  if (updates.shopEnabled !== undefined) {
    clean.shopEnabled = Boolean(updates.shopEnabled);
  }
  if (updates.lineOaTargetId !== undefined) {
    clean.lineOaTargetId = updates.lineOaTargetId.trim().slice(0, LIMITS.OWNER_LINE_ID_MAX);
  }
  if (updates.lineOaNotifyEnabled !== undefined) {
    clean.lineOaNotifyEnabled = Boolean(updates.lineOaNotifyEnabled);
  }
  if (updates.roleMode !== undefined) {
    clean.roleMode = updates.roleMode === "staff" ? "staff" : "owner";
  }
  if (updates.categories !== undefined) {
    clean.categories = updates.categories
      .slice(0, LIMITS.CATEGORIES_COUNT_MAX)
      .map((c) => clampString(c, LIMITS.CATEGORY_MAX));
  }
  if (updates.exchangeRate !== undefined) {
    clean.exchangeRate = clampNumber(updates.exchangeRate, 0, 1000);
  }
  if (updates.freightCost !== undefined) {
    clean.freightCost = clampNumber(updates.freightCost, 0, 1000000);
  }
  if (updates.splitByQty !== undefined) {
    clean.splitByQty = Boolean(updates.splitByQty);
  }
  if (updates.autoSave !== undefined) {
    clean.autoSave = Boolean(updates.autoSave);
  }

  try {
    await updateDoc(doc(db, "users", uid), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createProductDoc(
  uid: string,
  productId: string,
  product: Omit<ProductItem, "id" | "updatedAt">
) {
  const id = sanitizeDocId(productId);
  const path = `users/${uid}/products/${id}`;
  try {
    await setDoc(doc(db, "users", uid, "products", id), {
      ...buildProductPayload(uid, product),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProductDoc(
  uid: string,
  productId: string,
  updates: Partial<{
    name: string;
    sku: string;
    category: string;
    stock: number;
    lowThreshold: number;
    landedCostThb: number;
    cnyUnitPrice: number;
    freightPerUnitThb: number;
    sellPriceThb: number;
    imageUrl: string;
    colors: ProductColorVariant[];
    size: string;
    material: string;
    usageStyle: string;
    targetGender: string;
    searchTags: string;
    restockStatus: "waiting_restock" | "no_restock" | "";
    addedBy: string;
    updatedAtLabel: string;
  }>
) {
  const id = sanitizeDocId(productId);
  const path = `users/${uid}/products/${id}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.name !== undefined) clean.name = clampString(updates.name, LIMITS.PRODUCT_NAME_MAX);
  if (updates.sku !== undefined) clean.sku = clampString(updates.sku, LIMITS.SKU_MAX);
  if (updates.category !== undefined) clean.category = clampString(updates.category, LIMITS.CATEGORY_MAX);
  if (updates.stock !== undefined) clean.stock = clampNumber(updates.stock, 0, 1000000);
  if (updates.lowThreshold !== undefined) clean.lowThreshold = clampNumber(updates.lowThreshold, 0, 100000);
  if (updates.landedCostThb !== undefined) clean.landedCostThb = clampNumber(updates.landedCostThb, 0, 10000000);
  if (updates.cnyUnitPrice !== undefined) clean.cnyUnitPrice = clampNumber(updates.cnyUnitPrice, 0, 1000000);
  if (updates.freightPerUnitThb !== undefined) clean.freightPerUnitThb = clampNumber(updates.freightPerUnitThb, 0, 1000000);
  if (updates.sellPriceThb !== undefined) clean.sellPriceThb = clampNumber(updates.sellPriceThb, 0, 10000000);
  if (updates.imageUrl !== undefined) {
    const safeUpdateImg = sanitizeFirestoreImageUrl(updates.imageUrl);
    if (safeUpdateImg) {
      clean.imageUrl = safeUpdateImg;
    } else if (updates.imageUrl === "") {
      clean.imageUrl = deleteField();
    }
  }
  if (updates.colors !== undefined) {
    const cleanColors = sanitizeColors(updates.colors);
    clean.colors = cleanColors ?? [];
  }
  if (updates.size !== undefined) {
    const trimmedSize = updates.size.trim().slice(0, LIMITS.PRODUCT_SIZE_MAX);
    clean.size = trimmedSize ? trimmedSize : deleteField();
  }
  if (updates.material !== undefined) {
    const trimmedMaterial = updates.material.trim().slice(0, LIMITS.PRODUCT_MATERIAL_MAX);
    clean.material = trimmedMaterial ? trimmedMaterial : deleteField();
  }
  if (updates.usageStyle !== undefined) {
    const trimmedStyle = updates.usageStyle.trim().slice(0, LIMITS.PRODUCT_USAGE_STYLE_MAX);
    clean.usageStyle = trimmedStyle ? trimmedStyle : deleteField();
  }
  if (updates.targetGender !== undefined) {
    const trimmedGender = updates.targetGender.trim().slice(0, LIMITS.PRODUCT_TARGET_GENDER_MAX);
    clean.targetGender = trimmedGender ? trimmedGender : deleteField();
  }
  if (updates.searchTags !== undefined) {
    const trimmedTags = updates.searchTags.trim().slice(0, LIMITS.SEARCH_TAGS_MAX);
    clean.searchTags = trimmedTags ? trimmedTags : deleteField();
  }
  if (updates.restockStatus !== undefined) {
    clean.restockStatus =
      updates.restockStatus === "waiting_restock" ||
      updates.restockStatus === "no_restock"
        ? updates.restockStatus
        : deleteField();
  }
  if (updates.addedBy !== undefined && updates.addedBy.trim()) {
    clean.addedBy = updates.addedBy.trim().slice(0, LIMITS.OWNER_NAME_MAX);
  }
  if (updates.updatedAtLabel !== undefined) {
    clean.updatedAtLabel = clampString(updates.updatedAtLabel, LIMITS.LABEL_MAX);
  }

  try {
    await updateDoc(doc(db, "users", uid, "products", id), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProductDoc(uid: string, productId: string) {
  const id = sanitizeDocId(productId);
  const path = `users/${uid}/products/${id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "products", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createOrderDoc(uid: string, order: Order) {
  const id = sanitizeDocId(order.id);
  const path = `users/${uid}/orders/${id}`;
  const payload = stripUndefined({
    ownerUid: uid,
    customerId: order.customerId ? sanitizeDocId(order.customerId) : undefined,
    customerName: clampString(order.customerName, LIMITS.CUSTOMER_NAME_MAX),
    channel: order.channel
      ? clampString(order.channel, LIMITS.CHANNEL_MAX)
      : undefined,
    orderType:
      order.orderType === "walk_in" || order.orderType === "delivery"
        ? order.orderType
        : undefined,
    status: order.status,
    totalThb: clampNumber(order.totalThb, 0, 10000000),
    createdAtLabel: clampString(order.createdAt, LIMITS.LABEL_MAX),
    createdBy:
      typeof order.createdBy === "string" && order.createdBy.trim()
        ? order.createdBy.trim().slice(0, LIMITS.OWNER_NAME_MAX)
        : undefined,
    shareToken: isValidShareToken(order.shareToken) ? order.shareToken : undefined,
    referencePhotos:
      Array.isArray(order.referencePhotos) && order.referencePhotos.length > 0
        ? order.referencePhotos
            .map((u) => sanitizeFirestoreImageUrl(u))
            .filter((u): u is string => Boolean(u && u.length <= 2000))
            .slice(0, 6)
        : undefined,
    items: sanitizeOrderItems(order.items),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, "users", uid, "orders", id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOrderItemsDoc(
  uid: string,
  orderId: string,
  items: OrderItem[],
  totalThb?: number
) {
  const id = sanitizeDocId(orderId);
  const path = `users/${uid}/orders/${id}`;
  const patch: Record<string, unknown> = {
    items: sanitizeOrderItems(items),
    updatedAt: serverTimestamp(),
  };
  if (typeof totalThb === "number" && Number.isFinite(totalThb) && totalThb >= 0) {
    patch.totalThb = Math.min(100_000_000, Number(totalThb.toFixed(2)));
  }
  try {
    await updateDoc(doc(db, "users", uid, "orders", id), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function packOrderDoc(
  uid: string,
  orderId: string,
  items?: OrderItem[],
  packedBy?: string
) {
  const id = sanitizeDocId(orderId);
  const path = `users/${uid}/orders/${id}`;
  const patch: Record<string, unknown> = {
    status: "packing",
    updatedAt: serverTimestamp(),
  };
  if (Array.isArray(items) && items.length > 0) {
    patch.items = sanitizeOrderItems(items);
  }
  if (typeof packedBy === "string" && packedBy.trim()) {
    patch.packedBy = packedBy.trim().slice(0, LIMITS.OWNER_NAME_MAX);
  }
  try {
    await updateDoc(doc(db, "users", uid, "orders", id), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markOrderReadyToShipDoc(
  uid: string,
  orderId: string,
  items?: OrderItem[],
  readyBy?: string
) {
  const id = sanitizeDocId(orderId);
  const path = `users/${uid}/orders/${id}`;
  const patch: Record<string, unknown> = {
    status: "ready_to_ship",
    updatedAt: serverTimestamp(),
  };
  if (Array.isArray(items) && items.length > 0) {
    patch.items = sanitizeOrderItems(items);
  }
  if (typeof readyBy === "string" && readyBy.trim()) {
    patch.readyBy = readyBy.trim().slice(0, LIMITS.OWNER_NAME_MAX);
  }
  try {
    await updateDoc(doc(db, "users", uid, "orders", id), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function startOrderShippingDoc(
  uid: string,
  orderId: string,
  options: {
    shippingOption: ShippingOption;
    carrierName?: string;
    courier?: CourierName;
    trackingCode?: string;
  }
) {
  const id = sanitizeDocId(orderId);
  const path = `users/${uid}/orders/${id}`;
  const payload: Record<string, unknown> = {
    status: "shipping",
    shippingOption: options.shippingOption,
    updatedAt: serverTimestamp(),
  };

  if (options.shippingOption === "carrier") {
    const cleanCarrier = clampString(
      options.carrierName || options.courier || "Flash Express",
      LIMITS.CARRIER_NAME_MAX,
      "Flash Express"
    );
    payload.carrierName = cleanCarrier;
    if (STANDARD_COURIERS.includes(cleanCarrier as CourierName)) {
      payload.courier = cleanCarrier as CourierName;
    } else if (options.courier && STANDARD_COURIERS.includes(options.courier)) {
      payload.courier = options.courier;
    }
    if (options.trackingCode && options.trackingCode.trim()) {
      payload.trackingCode = clampString(
        options.trackingCode,
        LIMITS.TRACKING_CODE_MAX
      );
    }
  } else if (options.trackingCode && options.trackingCode.trim()) {
    payload.trackingCode = clampString(
      options.trackingCode,
      LIMITS.TRACKING_CODE_MAX
    );
  }

  try {
    await updateDoc(doc(db, "users", uid, "orders", id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function confirmOrderShipDoc(
  uid: string,
  orderId: string,
  options: {
    shippingOption: ShippingOption;
    carrierName?: string;
    courier?: CourierName;
    trackingCode?: string;
    shippedBy?: string;
  }
) {
  const id = sanitizeDocId(orderId);
  const path = `users/${uid}/orders/${id}`;
  const payload: Record<string, unknown> = {
    status: "shipped",
    shippingOption: options.shippingOption,
    updatedAt: serverTimestamp(),
  };
  if (typeof options.shippedBy === "string" && options.shippedBy.trim()) {
    payload.shippedBy = options.shippedBy.trim().slice(0, LIMITS.OWNER_NAME_MAX);
  }

  if (options.shippingOption === "carrier") {
    const cleanCarrier = clampString(
      options.carrierName || options.courier || "Flash Express",
      LIMITS.CARRIER_NAME_MAX,
      "Flash Express"
    );
    payload.carrierName = cleanCarrier;
    if (STANDARD_COURIERS.includes(cleanCarrier as CourierName)) {
      payload.courier = cleanCarrier as CourierName;
    } else if (options.courier && STANDARD_COURIERS.includes(options.courier)) {
      payload.courier = options.courier;
    }
    if (options.trackingCode && options.trackingCode.trim()) {
      payload.trackingCode = clampString(
        options.trackingCode,
        LIMITS.TRACKING_CODE_MAX
      );
    }
  } else if (options.trackingCode && options.trackingCode.trim()) {
    payload.trackingCode = clampString(
      options.trackingCode,
      LIMITS.TRACKING_CODE_MAX
    );
  }

  try {
    await updateDoc(doc(db, "users", uid, "orders", id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function confirmOrderDeliveryDoc(
  uid: string,
  payload: {
    orderId: string;
    method: DeliveryConfirmationMethod;
    proofImage?: string;
    cashReceivedThb?: number;
    note?: string;
    confirmedAt: string;
    deliveryConfirmedBy?: string;
    markShipped?: boolean;
    shippedBy?: string;
  }
) {
  const id = sanitizeDocId(payload.orderId);
  const path = `users/${uid}/orders/${id}`;
  const updatePayload: Record<string, unknown> = {
    deliveryMethod: payload.method,
    deliveryConfirmedAt: clampString(payload.confirmedAt, LIMITS.LABEL_MAX),
    updatedAt: serverTimestamp(),
  };
  if (payload.markShipped) {
    updatePayload.status = "shipped";
  }
  if (typeof payload.shippedBy === "string" && payload.shippedBy.trim()) {
    updatePayload.shippedBy = payload.shippedBy
      .trim()
      .slice(0, LIMITS.OWNER_NAME_MAX);
  }
  if (
    typeof payload.deliveryConfirmedBy === "string" &&
    payload.deliveryConfirmedBy.trim()
  ) {
    updatePayload.deliveryConfirmedBy = payload.deliveryConfirmedBy
      .trim()
      .slice(0, LIMITS.OWNER_NAME_MAX);
  }
  const safeProofImage = sanitizeFirestoreImageUrl(payload.proofImage);
  if (safeProofImage) {
    updatePayload.deliveryProofImage = safeProofImage;
  }
  if (typeof payload.cashReceivedThb === "number") {
    updatePayload.cashReceivedThb = clampNumber(payload.cashReceivedThb, 0, 10000000);
  }
  if (typeof payload.note === "string" && payload.note.trim().length > 0) {
    updatePayload.deliveryNote = payload.note.trim().slice(0, LIMITS.DELIVERY_NOTE_MAX);
  }

  try {
    await updateDoc(doc(db, "users", uid, "orders", id), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateOrderDetailsDoc(
  uid: string,
  order: Order
) {
  const id = sanitizeDocId(order.id);
  const path = `users/${uid}/orders/${id}`;
  const cleanItems = sanitizeOrderItems(order.items);
  if (cleanItems.length === 0) return;

  const updatePayload: Record<string, unknown> = {
    customerName: clampString(order.customerName, LIMITS.CUSTOMER_NAME_MAX, "ลูกค้า"),
    status: order.status,
    totalThb: clampNumber(order.totalThb, 0, 10000000),
    items: cleanItems,
    updatedAt: serverTimestamp(),
  };

  if (order.channel && order.channel.trim()) {
    updatePayload.channel = clampString(order.channel, LIMITS.CHANNEL_MAX);
  } else {
    updatePayload.channel = deleteField();
  }
  if (order.orderType === "walk_in" || order.orderType === "delivery") {
    updatePayload.orderType = order.orderType;
  }
  if (
    order.shippingOption === "store_delivery" ||
    order.shippingOption === "carrier" ||
    order.shippingOption === "store_pickup"
  ) {
    updatePayload.shippingOption = order.shippingOption;
  }
  if (order.carrierName && order.carrierName.trim()) {
    updatePayload.carrierName = clampString(order.carrierName, LIMITS.CARRIER_NAME_MAX);
  } else {
    updatePayload.carrierName = deleteField();
  }
  if (order.courier && STANDARD_COURIERS.includes(order.courier)) {
    updatePayload.courier = order.courier;
  } else if (!order.courier) {
    updatePayload.courier = deleteField();
  }
  if (order.trackingCode && order.trackingCode.trim()) {
    updatePayload.trackingCode = clampString(order.trackingCode, LIMITS.TRACKING_CODE_MAX);
  } else {
    updatePayload.trackingCode = deleteField();
  }
  if (order.deliveryNote && order.deliveryNote.trim()) {
    updatePayload.deliveryNote = order.deliveryNote.trim().slice(0, LIMITS.DELIVERY_NOTE_MAX);
  } else {
    updatePayload.deliveryNote = deleteField();
  }

  try {
    await updateDoc(doc(db, "users", uid, "orders", id), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOrderDoc(uid: string, orderId: string) {
  const id = sanitizeDocId(orderId);
  const path = `users/${uid}/orders/${id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "orders", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function sanitizeApprovalColors(
  colors?: StockApprovalColorChange[]
): StockApprovalColorChange[] | undefined {
  if (!Array.isArray(colors) || colors.length === 0) return undefined;
  const cleaned = colors
    .slice(0, 20)
    .filter((c) => c && typeof c.name === "string" && c.name.trim().length > 0)
    .map((c) => ({
      name: clampString(c.name, 40),
      hex: clampString(c.hex || "#94A3B8", 16),
      currentStock: Math.round(clampNumber(c.currentStock, 0, 1000000)),
      requestedStock: Math.round(clampNumber(c.requestedStock, 0, 1000000)),
    }));
  return cleaned.length > 0 ? cleaned : undefined;
}

export async function createApprovalDoc(uid: string, req: StockApprovalRequest) {
  const id = sanitizeDocId(req.id);
  const path = `users/${uid}/approvals/${id}`;
  try {
    await setDoc(
      doc(db, "users", uid, "approvals", id),
      stripUndefined({
        ownerUid: uid,
        productId: sanitizeDocId(req.productId),
        productName: clampString(req.productName, LIMITS.PRODUCT_NAME_MAX),
        sku: clampString(req.sku, LIMITS.SKU_MAX),
        requestedBy: clampString(req.requestedBy, LIMITS.OWNER_NAME_MAX),
        currentStock: clampNumber(req.currentStock, 0, 1000000),
        requestedStock: clampNumber(req.requestedStock, 0, 1000000),
        requestedColors: sanitizeApprovalColors(req.requestedColors),
        reason: clampString(req.reason, LIMITS.REASON_MAX),
        createdAtLabel: clampString(req.createdAt, LIMITS.LABEL_MAX),
        status: "pending",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function resolveApprovalDoc(
  uid: string,
  approvalId: string,
  status: "approved" | "rejected"
) {
  const id = sanitizeDocId(approvalId);
  const path = `users/${uid}/approvals/${id}`;
  try {
    await updateDoc(doc(db, "users", uid, "approvals", id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteApprovalDoc(uid: string, approvalId: string) {
  const id = sanitizeDocId(approvalId);
  const path = `users/${uid}/approvals/${id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "approvals", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createOrderChangeRequestDoc(
  uid: string,
  req: OrderChangeRequest
) {
  const id = sanitizeDocId(req.id);
  const path = `users/${uid}/orderChangeRequests/${id}`;
  const cleanItems = sanitizeOrderChangeItems(req.items);
  if (cleanItems.length === 0) return;

  const safeRepImg = sanitizeFirestoreImageUrl(req.replacementImageUrl);
  try {
    await setDoc(
      doc(db, "users", uid, "orderChangeRequests", id),
      stripUndefined({
        ownerUid: uid,
        orderId: sanitizeDocId(req.orderId),
        customerName: clampString(req.customerName, LIMITS.CUSTOMER_NAME_MAX, "ลูกค้า"),
        type: req.type,
        status: "pending",
        reason: clampString(req.reason, 500, "ขอเปลี่ยน/คืนสินค้า"),
        requestedBy: clampString(req.requestedBy, LIMITS.OWNER_NAME_MAX, "พนักงาน"),
        createdAtLabel: clampString(req.createdAt, LIMITS.LABEL_MAX, "วันนี้"),
        items: cleanItems,
        replacementProductId: req.replacementProductId
          ? sanitizeDocId(req.replacementProductId)
          : undefined,
        replacementProductName: req.replacementProductName
          ? clampString(req.replacementProductName, LIMITS.PRODUCT_NAME_MAX)
          : undefined,
        replacementSku: req.replacementSku
          ? clampString(req.replacementSku, LIMITS.SKU_MAX)
          : undefined,
        replacementColorName: req.replacementColorName
          ? clampString(req.replacementColorName, 40)
          : undefined,
        replacementColorHex: req.replacementColorHex
          ? clampString(req.replacementColorHex, 16)
          : undefined,
        replacementUnitPriceThb:
          typeof req.replacementUnitPriceThb === "number"
            ? clampNumber(req.replacementUnitPriceThb, 0, 10000000)
            : undefined,
        replacementImageUrl:
          safeRepImg && safeRepImg.length <= 4000 ? safeRepImg : undefined,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function resolveOrderChangeRequestDoc(
  uid: string,
  requestId: string,
  status: "approved" | "rejected",
  resolvedBy: string,
  resolvedAtLabel: string
) {
  const id = sanitizeDocId(requestId);
  const path = `users/${uid}/orderChangeRequests/${id}`;
  try {
    await updateDoc(doc(db, "users", uid, "orderChangeRequests", id), {
      status,
      resolvedBy: clampString(resolvedBy, LIMITS.OWNER_NAME_MAX, "เจ้าของร้าน"),
      resolvedAtLabel: clampString(resolvedAtLabel, LIMITS.LABEL_MAX, "วันนี้"),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function completeOrderExchangeDeliveryDoc(
  uid: string,
  requestId: string,
  exchangeDeliveredBy: string,
  exchangeDeliveredAtLabel: string
) {
  const id = sanitizeDocId(requestId);
  const path = `users/${uid}/orderChangeRequests/${id}`;
  try {
    await updateDoc(doc(db, "users", uid, "orderChangeRequests", id), {
      status: "completed",
      exchangeDeliveredBy: clampString(
        exchangeDeliveredBy,
        LIMITS.OWNER_NAME_MAX,
        "พนักงาน"
      ),
      exchangeDeliveredAtLabel: clampString(
        exchangeDeliveredAtLabel,
        LIMITS.LABEL_MAX,
        "วันนี้"
      ),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteOrderChangeRequestDoc(
  uid: string,
  requestId: string
) {
  const id = sanitizeDocId(requestId);
  const path = `users/${uid}/orderChangeRequests/${id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "orderChangeRequests", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createNotificationDoc(uid: string, noti: AppNotification) {
  const id = sanitizeDocId(noti.id);
  const path = `users/${uid}/notifications/${id}`;
  try {
    await setDoc(doc(db, "users", uid, "notifications", id), {
      ownerUid: uid,
      title: clampString(noti.title, LIMITS.NOTI_TITLE_MAX),
      detail: clampString(noti.detail, LIMITS.NOTI_DETAIL_MAX),
      timeLabel: clampString(noti.time, LIMITS.LABEL_MAX),
      type: noti.type,
      read: Boolean(noti.read),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markNotificationReadDoc(uid: string, notiId: string) {
  const id = sanitizeDocId(notiId);
  const path = `users/${uid}/notifications/${id}`;
  try {
    await updateDoc(doc(db, "users", uid, "notifications", id), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteNotificationDoc(uid: string, notiId: string) {
  const id = sanitizeDocId(notiId);
  const path = `users/${uid}/notifications/${id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "notifications", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createCustomerDoc(
  uid: string,
  customerId: string,
  customer: Omit<Customer, "id" | "createdAt"> & { createdAt?: string }
) {
  const id = sanitizeDocId(customerId);
  const path = `users/${uid}/customers/${id}`;
  const todayLabel =
    customer.createdAt ||
    new Date().toLocaleDateString("th-TH", {
      day: "numeric",
      month: "short",
      year: "2-digit",
    });
  const payload = stripUndefined({
    ownerUid: uid,
    name: clampString(customer.name, LIMITS.CUSTOMER_NAME_MAX, "ลูกค้าใหม่"),
    phone:
      typeof customer.phone === "string" && customer.phone.trim()
        ? customer.phone.trim().slice(0, LIMITS.CUSTOMER_PHONE_MAX)
        : undefined,
    lineId:
      typeof customer.lineId === "string" && customer.lineId.trim()
        ? customer.lineId.trim().slice(0, LIMITS.CUSTOMER_LINE_MAX)
        : undefined,
    email:
      typeof customer.email === "string" && customer.email.trim()
        ? customer.email.trim().slice(0, LIMITS.CUSTOMER_EMAIL_MAX)
        : undefined,
    address:
      typeof customer.address === "string" && customer.address.trim()
        ? customer.address.trim().slice(0, LIMITS.CUSTOMER_ADDRESS_MAX)
        : undefined,
    note:
      typeof customer.note === "string" && customer.note.trim()
        ? customer.note.trim().slice(0, LIMITS.CUSTOMER_NOTE_MAX)
        : undefined,
    createdAtLabel: clampString(todayLabel, LIMITS.LABEL_MAX, "วันนี้"),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, "users", uid, "customers", id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomerDoc(
  uid: string,
  customerId: string,
  updates: Partial<{
    name: string;
    phone: string;
    lineId: string;
    email: string;
    address: string;
    note: string;
  }>
) {
  const id = sanitizeDocId(customerId);
  const path = `users/${uid}/customers/${id}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.name !== undefined) {
    clean.name = clampString(updates.name, LIMITS.CUSTOMER_NAME_MAX, "ลูกค้า");
  }
  if (updates.phone !== undefined) {
    clean.phone = updates.phone.trim().slice(0, LIMITS.CUSTOMER_PHONE_MAX);
  }
  if (updates.lineId !== undefined) {
    clean.lineId = updates.lineId.trim().slice(0, LIMITS.CUSTOMER_LINE_MAX);
  }
  if (updates.email !== undefined) {
    clean.email = updates.email.trim().slice(0, LIMITS.CUSTOMER_EMAIL_MAX);
  }
  if (updates.address !== undefined) {
    clean.address = updates.address.trim().slice(0, LIMITS.CUSTOMER_ADDRESS_MAX);
  }
  if (updates.note !== undefined) {
    clean.note = updates.note.trim().slice(0, LIMITS.CUSTOMER_NOTE_MAX);
  }
  try {
    await updateDoc(doc(db, "users", uid, "customers", id), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomerDoc(uid: string, customerId: string) {
  const id = sanitizeDocId(customerId);
  const path = `users/${uid}/customers/${id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "customers", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createAccountingDoc(
  uid: string,
  entryId: string,
  entry: Omit<AccountingEntry, "id">
) {
  const id = sanitizeDocId(entryId);
  const path = `users/${uid}/accounting/${id}`;
  try {
    await setDoc(doc(db, "users", uid, "accounting", id), {
      ...buildAccountingPayload(uid, entry),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAccountingDoc(
  uid: string,
  entryId: string,
  updates: Omit<AccountingEntry, "id">
) {
  const id = sanitizeDocId(entryId);
  const path = `users/${uid}/accounting/${id}`;
  const fullPayload = buildAccountingPayload(uid, updates);
  delete fullPayload.ownerUid;

  const updatePayload: Record<string, unknown> = {
    ...fullPayload,
    referenceCode: fullPayload.referenceCode ?? deleteField(),
    note: fullPayload.note ?? deleteField(),
    receiptImageUrl: fullPayload.receiptImageUrl ?? deleteField(),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, "users", uid, "accounting", id), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createStockInRecordDoc(
  uid: string,
  recordId: string,
  record: Omit<StockInRecord, "id" | "createdAtMillis">
) {
  if (!Array.isArray(record.items) || record.items.length === 0) return;
  const id = sanitizeDocId(recordId);
  const path = `users/${uid}/stockInRecords/${id}`;
  try {
    await setDoc(doc(db, "users", uid, "stockInRecords", id), {
      ...buildStockInRecordPayload(uid, record),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStockInRecordDoc(
  uid: string,
  recordId: string,
  patch: {
    date: string;
    billNumber: string;
    paymentMethod: AccountingPaymentMethod;
    recordedBy: string;
    totalCostThb?: number;
    receiptImageUrl?: string;
  }
) {
  const id = sanitizeDocId(recordId);
  const path = `users/${uid}/stockInRecords/${id}`;
  const safeReceipt = sanitizeFirestoreImageUrl(patch.receiptImageUrl);
  const updatePayload: Record<string, unknown> = {
    date: normalizeIsoDate(patch.date),
    billNumber: clampString(patch.billNumber, 64, "BILL"),
    paymentMethod: patch.paymentMethod,
    recordedBy: clampString(patch.recordedBy, 80, "เจ้าของร้าน"),
    updatedAt: serverTimestamp(),
  };
  if (typeof patch.totalCostThb === "number" && Number.isFinite(patch.totalCostThb)) {
    updatePayload.totalCostThb = clampNumber(patch.totalCostThb, 0, 100000000);
  }
  if (safeReceipt) {
    updatePayload.receiptImageUrl = safeReceipt;
  } else if (patch.receiptImageUrl === "") {
    updatePayload.receiptImageUrl = deleteField();
  }
  try {
    await updateDoc(doc(db, "users", uid, "stockInRecords", id), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStockInRecordDoc(uid: string, recordId: string) {
  const id = sanitizeDocId(recordId);
  const path = `users/${uid}/stockInRecords/${id}`;
  try {
    await deleteDoc(doc(db, "users", uid, "stockInRecords", id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteDocsBatch(
  uid: string,
  subcollection: "accounting" | "approvals" | "notifications",
  ids: string[]
) {
  if (ids.length === 0) return;
  const path = `users/${uid}/${subcollection}`;
  const batch = writeBatch(db);
  ids.slice(0, 400).forEach((rawId) => {
    const id = sanitizeDocId(rawId);
    batch.delete(doc(db, "users", uid, subcollection, id));
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface FullCloudSyncSummary {
  products: number;
  customers: number;
  orders: number;
  approvals: number;
  notifications: number;
  accounting: number;
  stockInRecords: number;
  totalSynced: number;
}

/**
 * Safely saves and synchronizes ALL local/live-room store data into Google Cloud Firestore
 * without violating immutable `createdAt`, foreign-key `exists()`, or terminal lock rules.
 */
export async function syncFullWorkspaceToCloud(
  uid: string,
  snapshot: LocalSeedSnapshot
): Promise<FullCloudSyncSummary> {
  // 1. Ensure parent workspace document exists and sync settings + categories
  await ensureUserWorkspace(
    uid,
    snapshot.ownerName || "คุณธนวัฒน์",
    snapshot
  );

  const settingsPatch: Parameters<typeof updateWorkspaceSettings>[1] = {};
  if (snapshot.ownerName && snapshot.ownerName.trim()) {
    settingsPatch.ownerName = snapshot.ownerName.trim();
  }
  if (snapshot.ownerPin && /^\d{4}$/.test(snapshot.ownerPin)) {
    settingsPatch.ownerPin = snapshot.ownerPin;
  }
  if (typeof snapshot.promptPayId === "string" && snapshot.promptPayId.trim()) {
    settingsPatch.promptPayId = snapshot.promptPayId.trim();
  }
  if (typeof snapshot.promptPayName === "string" && snapshot.promptPayName.trim()) {
    settingsPatch.promptPayName = snapshot.promptPayName.trim();
  }
  if (Array.isArray(snapshot.categories) && snapshot.categories.length > 0) {
    settingsPatch.categories = snapshot.categories;
  }
  if (Object.keys(settingsPatch).length > 0) {
    await updateWorkspaceSettings(uid, settingsPatch);
  }

  // Helper to commit batched operations cleanly in chunks of <= 350 writes
  type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
  const commitOps = async (ops: BatchOp[], pathLabel: string) => {
    const CHUNK = 350;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      ops.slice(i, i + CHUNK).forEach((fn) => fn(batch));
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, pathLabel);
      }
    }
  };

  // 2. Read existing IDs across all subcollections so we use updateDoc for existing docs and setDoc for missing docs
  const [
    existingProductsSnap,
    existingCustomersSnap,
    existingOrdersSnap,
    existingApprovalsSnap,
    existingNotisSnap,
    existingAccountingSnap,
    existingStockInSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, "users", uid, "products"), where("ownerUid", "==", uid))),
    getDocs(query(collection(db, "users", uid, "customers"), where("ownerUid", "==", uid))),
    getDocs(query(collection(db, "users", uid, "orders"), where("ownerUid", "==", uid))),
    getDocs(query(collection(db, "users", uid, "approvals"), where("ownerUid", "==", uid))),
    getDocs(query(collection(db, "users", uid, "notifications"), where("ownerUid", "==", uid))),
    getDocs(query(collection(db, "users", uid, "accounting"), where("ownerUid", "==", uid))),
    getDocs(query(collection(db, "users", uid, "stockInRecords"), where("ownerUid", "==", uid))),
  ]);

  const existingProductIds = new Set(existingProductsSnap.docs.map((d) => d.id));
  const existingCustomerIds = new Set(existingCustomersSnap.docs.map((d) => d.id));
  const existingOrderIds = new Set(existingOrdersSnap.docs.map((d) => d.id));
  const existingApprovalStatus = new Map(
    existingApprovalsSnap.docs.map((d) => [d.id, String(d.data().status || "pending")])
  );
  const existingNotiRead = new Map(
    existingNotisSnap.docs.map((d) => [d.id, Boolean(d.data().read)])
  );
  const existingAccountingIds = new Set(existingAccountingSnap.docs.map((d) => d.id));
  const existingStockInIds = new Set(existingStockInSnap.docs.map((d) => d.id));

  const summary: FullCloudSyncSummary = {
    products: 0,
    customers: 0,
    orders: 0,
    approvals: 0,
    notifications: 0,
    accounting: 0,
    stockInRecords: 0,
    totalSynced: 0,
  };

  // 3. Stage 1: Upsert Products and Customers FIRST (required by exists() rules on orders & approvals)
  const stage1Ops: BatchOp[] = [];
  const allCloudProductIds = new Set(existingProductIds);
  const allCloudCustomerIds = new Set(existingCustomerIds);

  for (const prod of snapshot.products ?? []) {
    const id = sanitizeDocId(prod.id);
    allCloudProductIds.add(id);
    const ref = doc(db, "users", uid, "products", id);
    const fullPayload = buildProductPayload(uid, prod);
    if (existingProductIds.has(id)) {
      const updatePayload: Record<string, unknown> = { ...fullPayload };
      delete updatePayload.ownerUid;
      delete updatePayload.origin; // origin is immutable in product update allowlist
      updatePayload.updatedAt = serverTimestamp();
      stage1Ops.push((batch) => batch.update(ref, updatePayload));
    } else {
      stage1Ops.push((batch) =>
        batch.set(ref, {
          ...fullPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    summary.products += 1;
  }

  for (const cust of snapshot.customers ?? []) {
    const id = sanitizeDocId(cust.id);
    allCloudCustomerIds.add(id);
    const ref = doc(db, "users", uid, "customers", id);
    const baseFields = stripUndefined({
      name: clampString(cust.name, LIMITS.CUSTOMER_NAME_MAX, "ลูกค้า"),
      phone:
        typeof cust.phone === "string" && cust.phone.trim()
          ? cust.phone.trim().slice(0, LIMITS.CUSTOMER_PHONE_MAX)
          : undefined,
      lineId:
        typeof cust.lineId === "string" && cust.lineId.trim()
          ? cust.lineId.trim().slice(0, LIMITS.CUSTOMER_LINE_MAX)
          : undefined,
      email:
        typeof cust.email === "string" && cust.email.trim()
          ? cust.email.trim().slice(0, LIMITS.CUSTOMER_EMAIL_MAX)
          : undefined,
      address:
        typeof cust.address === "string" && cust.address.trim()
          ? cust.address.trim().slice(0, LIMITS.CUSTOMER_ADDRESS_MAX)
          : undefined,
      note:
        typeof cust.note === "string" && cust.note.trim()
          ? cust.note.trim().slice(0, LIMITS.CUSTOMER_NOTE_MAX)
          : undefined,
    });

    if (existingCustomerIds.has(id)) {
      stage1Ops.push((batch) =>
        batch.update(ref, {
          ...baseFields,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      stage1Ops.push((batch) =>
        batch.set(ref, {
          ownerUid: uid,
          ...baseFields,
          createdAtLabel: clampString(cust.createdAt || "วันนี้", LIMITS.LABEL_MAX, "วันนี้"),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    summary.customers += 1;
  }

  if (stage1Ops.length > 0) {
    await commitOps(stage1Ops, `users/${uid}/products`);
  }

  // 4. Stage 2: Sync Orders, Approvals, Notifications, and Accounting Entries
  const stage2Ops: BatchOp[] = [];

  for (const order of snapshot.orders ?? []) {
    const id = sanitizeDocId(order.id);
    if (existingOrderIds.has(id)) {
      // Existing orders are kept intact to respect strict order state-machine & terminal delivery locks
      summary.orders += 1;
      continue;
    }
    if (!Array.isArray(order.items) || order.items.length === 0) continue;

    const ref = doc(db, "users", uid, "orders", id);
    const orderDoc: Record<string, unknown> = {
      ownerUid: uid,
      customerName: clampString(order.customerName, LIMITS.CUSTOMER_NAME_MAX),
      status: order.status,
      totalThb: clampNumber(order.totalThb, 0, 10000000),
      createdAtLabel: clampString(order.createdAt || "วันนี้", LIMITS.LABEL_MAX),
      items: sanitizeOrderItems(order.items),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (order.customerId) {
      const cleanCustId = sanitizeDocId(order.customerId);
      if (allCloudCustomerIds.has(cleanCustId)) {
        orderDoc.customerId = cleanCustId;
      }
    }
    if (order.channel) orderDoc.channel = clampString(order.channel, LIMITS.CHANNEL_MAX);
    if (order.orderType === "walk_in" || order.orderType === "delivery") {
      orderDoc.orderType = order.orderType;
    }
    if (
      order.shippingOption === "store_delivery" ||
      order.shippingOption === "carrier" ||
      order.shippingOption === "store_pickup"
    ) {
      orderDoc.shippingOption = order.shippingOption;
    }
    if (order.carrierName) {
      orderDoc.carrierName = clampString(order.carrierName, LIMITS.CARRIER_NAME_MAX);
    }
    if (order.courier && STANDARD_COURIERS.includes(order.courier)) {
      orderDoc.courier = order.courier;
    }
    if (order.trackingCode) {
      orderDoc.trackingCode = clampString(order.trackingCode, LIMITS.TRACKING_CODE_MAX);
    }
    if (order.deliveryMethod === "photo_proof" || order.deliveryMethod === "cash") {
      orderDoc.deliveryMethod = order.deliveryMethod;
    }
    const safeProof = sanitizeFirestoreImageUrl(order.deliveryProofImage);
    if (safeProof) {
      orderDoc.deliveryProofImage = safeProof;
    }
    if (typeof order.cashReceivedThb === "number") {
      orderDoc.cashReceivedThb = clampNumber(order.cashReceivedThb, 0, 10000000);
    }
    if (typeof order.deliveryNote === "string" && order.deliveryNote.trim()) {
      orderDoc.deliveryNote = order.deliveryNote.trim().slice(0, LIMITS.DELIVERY_NOTE_MAX);
    }
    if (typeof order.deliveryConfirmedAt === "string" && order.deliveryConfirmedAt.trim()) {
      orderDoc.deliveryConfirmedAt = clampString(order.deliveryConfirmedAt, LIMITS.LABEL_MAX);
    }
    if (isValidShareToken(order.shareToken)) {
      orderDoc.shareToken = order.shareToken;
    }
    stage2Ops.push((batch) => batch.set(ref, orderDoc));
    summary.orders += 1;
  }

  for (const req of snapshot.approvals ?? []) {
    const id = sanitizeDocId(req.id);
    const cleanProdId = sanitizeDocId(req.productId);
    const ref = doc(db, "users", uid, "approvals", id);
    const prevStatus = existingApprovalStatus.get(id);
    if (prevStatus) {
      if (prevStatus === "pending" && (req.status === "approved" || req.status === "rejected")) {
        stage2Ops.push((batch) =>
          batch.update(ref, {
            status: req.status,
            updatedAt: serverTimestamp(),
          })
        );
      }
      summary.approvals += 1;
    } else if (req.status === "pending" && allCloudProductIds.has(cleanProdId)) {
      stage2Ops.push((batch) =>
        batch.set(
          ref,
          stripUndefined({
            ownerUid: uid,
            productId: cleanProdId,
            productName: clampString(req.productName, LIMITS.PRODUCT_NAME_MAX),
            sku: clampString(req.sku, LIMITS.SKU_MAX),
            requestedBy: clampString(req.requestedBy, LIMITS.OWNER_NAME_MAX),
            currentStock: clampNumber(req.currentStock, 0, 1000000),
            requestedStock: clampNumber(req.requestedStock, 0, 1000000),
            requestedColors: sanitizeApprovalColors(req.requestedColors),
            reason: clampString(req.reason, LIMITS.REASON_MAX),
            createdAtLabel: clampString(req.createdAt || "เมื่อสักครู่", LIMITS.LABEL_MAX),
            status: "pending",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        )
      );
      summary.approvals += 1;
    }
  }

  for (const noti of snapshot.notifications ?? []) {
    const id = sanitizeDocId(noti.id);
    const ref = doc(db, "users", uid, "notifications", id);
    if (existingNotiRead.has(id)) {
      if (!existingNotiRead.get(id) && noti.read) {
        stage2Ops.push((batch) =>
          batch.update(ref, {
            read: true,
            updatedAt: serverTimestamp(),
          })
        );
      }
      summary.notifications += 1;
    } else {
      stage2Ops.push((batch) =>
        batch.set(ref, {
          ownerUid: uid,
          title: clampString(noti.title, LIMITS.NOTI_TITLE_MAX),
          detail: clampString(noti.detail, LIMITS.NOTI_DETAIL_MAX),
          timeLabel: clampString(noti.time || "เมื่อสักครู่", LIMITS.LABEL_MAX),
          type: noti.type,
          read: Boolean(noti.read),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      summary.notifications += 1;
    }
  }

  for (const entry of snapshot.accountingEntries ?? []) {
    if (!Number.isFinite(entry.amountThb) || entry.amountThb <= 0) continue;
    const id = sanitizeDocId(entry.id);
    const ref = doc(db, "users", uid, "accounting", id);
    const payload = buildAccountingPayload(uid, entry);
    if (existingAccountingIds.has(id)) {
      const updatePayload: Record<string, unknown> = { ...payload };
      delete updatePayload.ownerUid;
      updatePayload.updatedAt = serverTimestamp();
      stage2Ops.push((batch) => batch.update(ref, updatePayload));
    } else {
      stage2Ops.push((batch) =>
        batch.set(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    summary.accounting += 1;
  }

  for (const rec of snapshot.stockInRecords ?? []) {
    if (!Array.isArray(rec.items) || rec.items.length === 0) continue;
    const id = sanitizeDocId(rec.id);
    if (existingStockInIds.has(id)) {
      summary.stockInRecords += 1;
      continue;
    }
    const ref = doc(db, "users", uid, "stockInRecords", id);
    stage2Ops.push((batch) =>
      batch.set(ref, {
        ...buildStockInRecordPayload(uid, rec),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    summary.stockInRecords += 1;
  }

  if (stage2Ops.length > 0) {
    await commitOps(stage2Ops, `users/${uid}/accounting`);
  }

  summary.totalSynced =
    summary.products +
    summary.customers +
    summary.orders +
    summary.approvals +
    summary.notifications +
    summary.accounting +
    summary.stockInRecords;

  return summary;
}

// --- Public Customer Order Status Shares ---

const VALID_ORDER_STATUSES: OrderStatus[] = [
  "pending",
  "packing",
  "ready_to_ship",
  "shipping",
  "shipped",
];

function sanitizePublicOrderShareItems(
  items: PublicOrderShareItem[]
): PublicOrderShareItem[] {
  return items.slice(0, LIMITS.ORDER_ITEMS_MAX).map((item) => {
    const qty = Math.max(
      1,
      clampNumber(Math.round(Number(item.quantity) || 1), 1, 100000)
    );
    const isOut = item.outOfStock === true;
    const pickedQty = isOut
      ? 0
      : typeof item.pickedQuantity === "number" &&
          Number.isFinite(item.pickedQuantity)
        ? clampNumber(Math.round(item.pickedQuantity), 0, qty)
        : undefined;
    return stripUndefined({
      name: clampString(item.name || "สินค้า", LIMITS.PRODUCT_NAME_MAX),
      sku: clampString(item.sku || "SKU", LIMITS.SKU_MAX),
      quantity: qty,
      unitPriceThb: clampNumber(Number(item.unitPriceThb) || 0, 0, 10000000),
      imageUrl: isSafePublicImageUrl(item.imageUrl) ? item.imageUrl : undefined,
      picked: isOut ? false : Boolean(item.picked),
      pickedQuantity: pickedQty,
      outOfStock: isOut ? true : undefined,
      colorName:
        typeof item.colorName === "string" && item.colorName.trim()
          ? item.colorName.trim().slice(0, 40)
          : undefined,
      colorHex:
        typeof item.colorHex === "string" && item.colorHex.trim()
          ? item.colorHex.trim().slice(0, 16)
          : undefined,
    });
  }) as PublicOrderShareItem[];
}

export async function saveOrderShareTokenDoc(
  uid: string,
  orderId: string,
  shareToken: string
) {
  if (!isValidShareToken(shareToken)) return;
  const id = sanitizeDocId(orderId);
  const path = `users/${uid}/orders/${id}`;
  try {
    await updateDoc(doc(db, "users", uid, "orders", id), {
      shareToken,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function upsertPublicOrderShareDoc(
  uid: string,
  share: PublicOrderShare
) {
  if (!isValidShareToken(share.shareToken)) return;
  const token = share.shareToken;
  const cleanOrderId = sanitizeDocId(share.orderId);
  const path = `publicOrderShares/${token}`;
  const ref = doc(db, "publicOrderShares", token);

  const safeStatus: OrderStatus = VALID_ORDER_STATUSES.includes(share.status)
    ? share.status
    : "pending";
  const safeItems = sanitizePublicOrderShareItems(share.items);
  if (safeItems.length === 0) return;

  const mutableFields = stripUndefined({
    storeName: clampString(share.storeName || "ร้านจง Dénew Bag Store", LIMITS.OWNER_NAME_MAX),
    customerName: clampString(share.customerName || "ลูกค้า", LIMITS.CUSTOMER_NAME_MAX),
    orderType:
      share.orderType === "walk_in" || share.orderType === "delivery"
        ? share.orderType
        : undefined,
    status: safeStatus,
    totalThb: clampNumber(share.totalThb, 0, 10000000),
    updatedAtLabel: clampString(share.updatedAtLabel || "อัปเดตล่าสุด", LIMITS.LABEL_MAX),
    shippingOption:
      share.shippingOption === "store_delivery" ||
      share.shippingOption === "carrier" ||
      share.shippingOption === "store_pickup"
        ? share.shippingOption
        : undefined,
    carrierName:
      typeof share.carrierName === "string" && share.carrierName.trim()
        ? share.carrierName.trim().slice(0, LIMITS.CARRIER_NAME_MAX)
        : undefined,
    courier:
      share.courier && STANDARD_COURIERS.includes(share.courier)
        ? share.courier
        : undefined,
    trackingCode:
      typeof share.trackingCode === "string" && share.trackingCode.trim()
        ? share.trackingCode.trim().slice(0, LIMITS.TRACKING_CODE_MAX)
        : undefined,
    deliveryMethod:
      share.deliveryMethod === "photo_proof" || share.deliveryMethod === "cash"
        ? share.deliveryMethod
        : undefined,
    deliveryConfirmedAt:
      typeof share.deliveryConfirmedAt === "string" &&
      share.deliveryConfirmedAt.trim()
        ? share.deliveryConfirmedAt.trim().slice(0, LIMITS.LABEL_MAX)
        : undefined,
    items: safeItems,
  });

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(
        ref,
        stripUndefined({
          shareToken: token,
          ownerUid: uid,
          orderId: cleanOrderId,
          createdAtLabel: clampString(share.createdAtLabel || "วันนี้", LIMITS.LABEL_MAX),
          ...mutableFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePublicOrderShareDoc(shareToken: string) {
  if (!isValidShareToken(shareToken)) return;
  try {
    await deleteDoc(doc(db, "publicOrderShares", shareToken));
  } catch {
    // Non-fatal cleanup if share document was never created or already removed
  }
}

// --- Public Customer Storefront Catalog & Self-Order Dropbox ---

function sanitizePublicShopProducts(
  products: PublicShopProduct[]
): PublicShopProduct[] {
  const keepSafeImage = (raw: unknown): string | undefined => {
    const safeUrl = sanitizeFirestoreImageUrl(raw);
    return safeUrl ? safeUrl.slice(0, 2000) : undefined;
  };

  return products
    .slice(0, 2000)
    .map((p) => {
      const clean: PublicShopProduct = {
        id: sanitizeDocId(p.id),
        name: clampString(p.name, LIMITS.PRODUCT_NAME_MAX, "สินค้า"),
        sku: clampString(p.sku, LIMITS.SKU_MAX, "SKU"),
        category: clampString(p.category, LIMITS.CATEGORY_MAX, "ทั่วไป"),
        stock: Math.round(clampNumber(p.stock, 0, 1000000)),
        sellPriceThb: Number(clampNumber(p.sellPriceThb, 0, 10000000).toFixed(2)),
      };
      const safeMainImg = keepSafeImage(
        p.thumbUrl || p.mediumUrl || p.imageUrl || p.image
      );
      if (safeMainImg) {
        clean.imageUrl = safeMainImg;
      }
      if (Array.isArray(p.colors) && p.colors.length > 0) {
        const cleanColors: PublicShopColorOption[] = p.colors
          .slice(0, 20)
          .filter((c) => c && typeof c.name === "string" && c.name.trim())
          .map((c) => {
            const item: PublicShopColorOption = {
              name: c.name.trim().slice(0, 40),
              hex:
                typeof c.hex === "string" && c.hex.trim()
                  ? c.hex.trim().slice(0, 16)
                  : "#94a3b8",
            };
            if (typeof c.stock === "number" && Number.isFinite(c.stock)) {
              item.stock = Math.round(clampNumber(c.stock, 0, 1000000));
            }
            const safeColorImg = keepSafeImage(c.imageUrl);
            if (safeColorImg) {
              item.imageUrl = safeColorImg;
            }
            return item;
          });
        if (cleanColors.length > 0) clean.colors = cleanColors;
      }
      if (typeof p.size === "string" && p.size.trim()) {
        clean.size = p.size.trim().slice(0, LIMITS.PRODUCT_SIZE_MAX);
      }
      if (typeof p.material === "string" && p.material.trim()) {
        clean.material = p.material.trim().slice(0, LIMITS.PRODUCT_MATERIAL_MAX);
      }
      if (typeof p.usageStyle === "string" && p.usageStyle.trim()) {
        clean.usageStyle = p.usageStyle.trim().slice(0, LIMITS.PRODUCT_USAGE_STYLE_MAX);
      }
      if (typeof p.targetGender === "string" && p.targetGender.trim()) {
        clean.targetGender = p.targetGender.trim().slice(0, LIMITS.PRODUCT_TARGET_GENDER_MAX);
      }
      if (typeof p.searchTags === "string" && p.searchTags.trim()) {
        clean.searchTags = p.searchTags.trim().slice(0, LIMITS.SEARCH_TAGS_MAX);
      }
      return clean;
    })
    .filter((p) => p.id.length > 0);
}

export async function upsertPublicShopDoc(
  uid: string,
  catalog: PublicShopCatalog
): Promise<boolean> {
  if (!isValidShareToken(catalog.shopToken) || !uid) return false;
  const token = catalog.shopToken;
  const path = `publicShops/${token}`;
  const ref = doc(db, "publicShops", token);

  const safeCategories = (catalog.categories || [])
    .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    .map((c) => clampString(c, LIMITS.CATEGORY_MAX))
    .filter((c) => c.length > 0)
    .slice(0, LIMITS.CATEGORIES_COUNT_MAX);
  const safeProducts = sanitizePublicShopProducts(catalog.products || []);

  const mutableFields = stripUndefined({
    storeName: clampString(
      catalog.storeName || "ร้านจง Dénew Bag Store",
      LIMITS.OWNER_NAME_MAX,
      "ร้านจง Dénew Bag Store"
    ),
    enabled: Boolean(catalog.enabled),
    promptPayId:
      typeof catalog.promptPayId === "string" && catalog.promptPayId.trim()
        ? catalog.promptPayId.trim().slice(0, LIMITS.PROMPTPAY_ID_MAX)
        : undefined,
    promptPayName:
      typeof catalog.promptPayName === "string" && catalog.promptPayName.trim()
        ? catalog.promptPayName.trim().slice(0, LIMITS.PROMPTPAY_NAME_MAX)
        : undefined,
    shopWelcomeNote:
      typeof catalog.shopWelcomeNote === "string" && catalog.shopWelcomeNote.trim()
        ? catalog.shopWelcomeNote.trim().slice(0, 240)
        : undefined,
    categories: safeCategories,
    products: safeProducts,
    updatedAtLabel: clampString(
      catalog.updatedAtLabel || "อัปเดตล่าสุด",
      LIMITS.LABEL_MAX,
      "อัปเดตล่าสุด"
    ),
  });

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(
        ref,
        stripUndefined({
          shopToken: token,
          ownerUid: uid,
          ...mutableFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    return false;
  }
}

export async function fetchIncomingShopOrdersOnce(
  uid: string,
  shopToken: string
): Promise<IncomingShopOrder[]> {
  if (!isValidShareToken(shopToken)) return [];
  const path = `publicShops/${shopToken}/incomingOrders`;
  const q = query(
    collection(db, "publicShops", shopToken, "incomingOrders"),
    where("ownerUid", "==", uid),
    limit(100)
  );
  try {
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => {
        const data = d.data();
        const rawItems = Array.isArray(data.items) ? data.items : [];
        return {
          orderId: String(data.orderId || d.id),
          shopToken,
          ownerUid: String(data.ownerUid || uid),
          shareToken: String(data.shareToken || ""),
          customerName: String(data.customerName || "ลูกค้าออนไลน์"),
          customerPhone: String(data.customerPhone || ""),
          customerLineId:
            typeof data.customerLineId === "string" && data.customerLineId.trim()
              ? data.customerLineId
              : undefined,
          shippingOption:
            data.shippingOption === "store_delivery" ||
            data.shippingOption === "store_pickup"
              ? (data.shippingOption as ShippingOption)
              : "carrier",
          shippingAddress:
            typeof data.shippingAddress === "string" &&
            data.shippingAddress.trim()
              ? data.shippingAddress
              : undefined,
          note:
            typeof data.note === "string" && data.note.trim()
              ? data.note
              : undefined,
          totalThb: Number(data.totalThb || 0),
          status:
            data.status === "imported" || data.status === "rejected"
              ? data.status
              : "new",
          createdAtLabel: String(data.createdAtLabel || "วันนี้"),
          items: rawItems.slice(0, LIMITS.ORDER_ITEMS_MAX).map(
            (item: Record<string, unknown>): IncomingShopOrderItem => ({
              productId: String(item.productId || ""),
              name: String(item.name || "สินค้า"),
              sku: String(item.sku || "SKU"),
              quantity: Math.max(1, Number(item.quantity || 1)),
              unitPriceThb: Math.max(0, Number(item.unitPriceThb || 0)),
              imageUrl: isSafePublicImageUrl(item.imageUrl)
                ? item.imageUrl
                : undefined,
              colorName:
                typeof item.colorName === "string" && item.colorName.trim()
                  ? item.colorName
                  : undefined,
              colorHex:
                typeof item.colorHex === "string" && item.colorHex.trim()
                  ? item.colorHex
                  : undefined,
            })
          ),
        } as IncomingShopOrder;
      })
      .filter((o) => o.status === "new");
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function markIncomingShopOrderStatus(
  shopToken: string,
  orderId: string,
  status: "imported" | "rejected"
): Promise<void> {
  if (!isValidShareToken(shopToken)) return;
  const cleanOrderId = sanitizeDocId(orderId);
  const path = `publicShops/${shopToken}/incomingOrders/${cleanOrderId}`;
  try {
    await updateDoc(
      doc(db, "publicShops", shopToken, "incomingOrders", cleanOrderId),
      {
        status,
        updatedAt: serverTimestamp(),
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Staff Work Check-In Attendance & Late Deduction Policy ---

export async function fetchAttendanceConfigOnce(
  uid: string
): Promise<AttendanceConfig | null> {
  try {
    const snap = await getDoc(doc(db, "users", uid, "attendanceMeta", "config"));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    const rawProfiles = Array.isArray(data.staffProfiles)
      ? data.staffProfiles
      : [];
    const staffProfiles: AttendanceStaffProfile[] = rawProfiles
      .slice(0, 50)
      .map((p: Record<string, unknown>, idx) => ({
        id: sanitizeDocId(String(p.id || `staff-${idx}`)),
        name: clampString(String(p.name || "พนักงาน"), 80, "พนักงาน"),
        firstWorkMonth:
          typeof p.firstWorkMonth === "string" &&
          /^\d{4}-\d{2}$/.test(p.firstWorkMonth)
            ? p.firstWorkMonth
            : normalizeIsoDate("").slice(0, 7),
        active: p.active !== false,
      }));
    return {
      workStartTime:
        typeof data.workStartTime === "string" &&
        /^([01]\d|2[0-3]):([0-5]\d)$/.test(data.workStartTime)
          ? data.workStartTime
          : "08:15",
      graceMinutes: Math.round(
        clampNumber(Number(data.graceMinutes ?? 0), 0, 120)
      ),
      baseLateRateThb: clampNumber(Number(data.baseLateRateThb ?? 1), 0, 1000),
      escalationMode: data.escalationMode === "linear" ? "linear" : "double",
      staffProfiles,
    };
  } catch {
    return null;
  }
}

export async function saveAttendanceConfigDoc(
  uid: string,
  config: AttendanceConfig
): Promise<boolean> {
  const safeProfiles = (config.staffProfiles || []).slice(0, 50).map((p) => ({
    id: sanitizeDocId(p.id),
    name: clampString(p.name, 80, "พนักงาน"),
    firstWorkMonth: /^\d{4}-\d{2}$/.test(p.firstWorkMonth)
      ? p.firstWorkMonth
      : normalizeIsoDate("").slice(0, 7),
    active: p.active !== false,
  }));
  const mutableFields = {
    workStartTime: /^([01]\d|2[0-3]):([0-5]\d)$/.test(config.workStartTime)
      ? config.workStartTime
      : "08:15",
    graceMinutes: Math.round(clampNumber(config.graceMinutes, 0, 120)),
    baseLateRateThb: clampNumber(config.baseLateRateThb, 0, 1000),
    escalationMode: config.escalationMode === "linear" ? "linear" : "double",
    staffProfiles: safeProfiles,
  };
  const ref = doc(db, "users", uid, "attendanceMeta", "config");
  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ownerUid: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...mutableFields,
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function fetchAttendanceRecordsOnce(
  uid: string,
  maxItems = 180
): Promise<AttendanceRecord[]> {
  const q = query(
    collection(db, "users", uid, "attendanceRecords"),
    where("ownerUid", "==", uid),
    limit(maxItems)
  );
  try {
    const snapshot = await getDocs(q);
    return snapshot.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          staffId: String(data.staffId || "staff"),
          staffName: String(data.staffName || "พนักงาน"),
          date: normalizeIsoDate(String(data.date || "")),
          monthKey:
            typeof data.monthKey === "string" && /^\d{4}-\d{2}$/.test(data.monthKey)
              ? data.monthKey
              : normalizeIsoDate(String(data.date || "")).slice(0, 7),
          checkInMillis: Number(data.checkInMillis || 0),
          checkInAtLabel: String(data.checkInAtLabel || "--:--"),
          checkOutMillis:
            typeof data.checkOutMillis === "number"
              ? data.checkOutMillis
              : undefined,
          checkOutAtLabel:
            typeof data.checkOutAtLabel === "string"
              ? data.checkOutAtLabel
              : undefined,
          durationMinutes:
            typeof data.durationMinutes === "number"
              ? data.durationMinutes
              : undefined,
          photoUrl: sanitizeFirestoreImageUrl(data.photoUrl) || "",
          workStartTime: String(data.workStartTime || "08:15"),
          firstWorkMonth: String(data.firstWorkMonth || ""),
          monthNumber: Math.max(1, Number(data.monthNumber || 1)),
          lateMinutes: Math.max(0, Number(data.lateMinutes || 0)),
          ratePerMinuteThb: Math.max(0, Number(data.ratePerMinuteThb || 1)),
          deductionThb: Math.max(0, Number(data.deductionThb || 0)),
          note: typeof data.note === "string" ? data.note : undefined,
          dailyReport: parseDailyWorkReport(data.dailyReport),
        } as AttendanceRecord;
      })
      .sort((a, b) => b.checkInMillis - a.checkInMillis);
  } catch {
    return [];
  }
}

function parseDailyWorkReport(raw: unknown): DailyWorkReport | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const report: DailyWorkReport = {};
  if (r.receiveAndCount && typeof r.receiveAndCount === "object") {
    const rc = r.receiveAndCount as Record<string, unknown>;
    const level =
      rc.level === "all_day" ||
      rc.level === "many_over_5_sacks" ||
      rc.level === "few"
        ? rc.level
        : "few";
    if (rc.done === true) {
      report.receiveAndCount = { done: true, level };
    }
  }
  if (r.arrangeProducts && typeof r.arrangeProducts === "object") {
    const ap = r.arrangeProducts as Record<string, unknown>;
    if (ap.done === true) {
      report.arrangeProducts = {
        done: true,
        detail: typeof ap.detail === "string" ? ap.detail.trim().slice(0, 300) : "",
      };
    }
  }
  if (r.checkStock && typeof r.checkStock === "object") {
    const cs = r.checkStock as Record<string, unknown>;
    if (cs.done === true) {
      report.checkStock = {
        done: true,
        detail: typeof cs.detail === "string" ? cs.detail.trim().slice(0, 300) : "",
      };
    }
  }
  if (r.repairBags && typeof r.repairBags === "object") {
    const rb = r.repairBags as Record<string, unknown>;
    if (rb.done === true) {
      report.repairBags = {
        done: true,
        quantity: Math.round(clampNumber(Number(rb.quantity || 0), 0, 10000)),
      };
    }
  }
  if (r.photoOrVideo === true) {
    report.photoOrVideo = true;
  }
  if (r.attachBarcode === true) {
    report.attachBarcode = true;
  }
  if (r.specialTasks && typeof r.specialTasks === "object") {
    const st = r.specialTasks as Record<string, unknown>;
    if (st.done === true) {
      report.specialTasks = {
        done: true,
        detail: typeof st.detail === "string" ? st.detail.trim().slice(0, 500) : "",
      };
    }
  }
  if (typeof r.submittedAtLabel === "string" && r.submittedAtLabel.trim()) {
    report.submittedAtLabel = r.submittedAtLabel.trim().slice(0, 60);
  }
  return Object.keys(report).length > 0 ? report : undefined;
}

function sanitizeDailyWorkReport(
  report?: DailyWorkReport
): Record<string, unknown> | undefined {
  if (!report) return undefined;
  const clean: Record<string, unknown> = {};
  if (report.receiveAndCount?.done) {
    const level =
      report.receiveAndCount.level === "all_day" ||
      report.receiveAndCount.level === "many_over_5_sacks" ||
      report.receiveAndCount.level === "few"
        ? report.receiveAndCount.level
        : "few";
    clean.receiveAndCount = { done: true, level };
  }
  if (report.arrangeProducts?.done) {
    clean.arrangeProducts = {
      done: true,
      detail: (report.arrangeProducts.detail || "").trim().slice(0, 300),
    };
  }
  if (report.checkStock?.done) {
    clean.checkStock = {
      done: true,
      detail: (report.checkStock.detail || "").trim().slice(0, 300),
    };
  }
  if (report.repairBags?.done) {
    clean.repairBags = {
      done: true,
      quantity: Math.round(clampNumber(report.repairBags.quantity || 0, 0, 10000)),
    };
  }
  if (report.photoOrVideo === true) {
    clean.photoOrVideo = true;
  }
  if (report.attachBarcode === true) {
    clean.attachBarcode = true;
  }
  if (report.specialTasks?.done) {
    clean.specialTasks = {
      done: true,
      detail: (report.specialTasks.detail || "").trim().slice(0, 500),
    };
  }
  if (report.submittedAtLabel && report.submittedAtLabel.trim()) {
    clean.submittedAtLabel = report.submittedAtLabel.trim().slice(0, 60);
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export async function createAttendanceRecordDoc(
  uid: string,
  record: AttendanceRecord
): Promise<boolean> {
  const id = sanitizeDocId(record.id);
  const safePhoto = sanitizeFirestoreImageUrl(record.photoUrl);
  const payload = stripUndefined({
    ownerUid: uid,
    staffId: sanitizeDocId(record.staffId),
    staffName: clampString(record.staffName, 80, "พนักงาน"),
    date: normalizeIsoDate(record.date),
    monthKey: /^\d{4}-\d{2}$/.test(record.monthKey)
      ? record.monthKey
      : normalizeIsoDate(record.date).slice(0, 7),
    checkInMillis: clampNumber(record.checkInMillis, 0, 9999999999999),
    checkInAtLabel: clampString(record.checkInAtLabel, 60, "--:--"),
    photoUrl: safePhoto || "",
    workStartTime: clampString(record.workStartTime, 10, "08:15"),
    firstWorkMonth: clampString(record.firstWorkMonth, 10, ""),
    monthNumber: Math.round(clampNumber(record.monthNumber, 1, 600)),
    lateMinutes: Math.round(clampNumber(record.lateMinutes, 0, 1440)),
    ratePerMinuteThb: clampNumber(record.ratePerMinuteThb, 0, 10000),
    deductionThb: clampNumber(record.deductionThb, 0, 10000000),
    note: record.note?.trim() ? record.note.trim().slice(0, 300) : undefined,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, "users", uid, "attendanceRecords", id), payload);
    return true;
  } catch {
    return false;
  }
}

export async function checkOutAttendanceRecordDoc(
  uid: string,
  recordId: string,
  checkOutMillis: number,
  checkOutAtLabel: string,
  durationMinutes: number,
  dailyReport?: DailyWorkReport
): Promise<boolean> {
  const id = sanitizeDocId(recordId);
  const safeReport = sanitizeDailyWorkReport(dailyReport);
  const payload: Record<string, unknown> = {
    checkOutMillis: clampNumber(checkOutMillis, 0, 9999999999999),
    checkOutAtLabel: clampString(checkOutAtLabel, 60, "--:--"),
    durationMinutes: Math.round(clampNumber(durationMinutes, 0, 100000)),
    updatedAt: serverTimestamp(),
  };
  if (safeReport) {
    payload.dailyReport = safeReport;
  }
  try {
    await updateDoc(doc(db, "users", uid, "attendanceRecords", id), payload);
    return true;
  } catch {
    return false;
  }
}

export async function updateAttendanceRecordDoc(
  uid: string,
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
): Promise<boolean> {
  const id = sanitizeDocId(recordId);
  const cleanDate = normalizeIsoDate(patch.date);
  const updatePayload: Record<string, unknown> = {
    staffName: clampString(patch.staffName, 80, "พนักงาน"),
    date: cleanDate,
    monthKey: cleanDate.slice(0, 7),
    checkInAtLabel: clampString(patch.checkInAtLabel, 60, "--:--"),
    lateMinutes: Math.round(clampNumber(patch.lateMinutes, 0, 1440)),
    deductionThb: clampNumber(patch.deductionThb, 0, 10000000),
    updatedAt: serverTimestamp(),
  };
  if (patch.checkOutAtLabel && patch.checkOutAtLabel.trim()) {
    updatePayload.checkOutAtLabel = clampString(patch.checkOutAtLabel, 60);
  } else {
    updatePayload.checkOutAtLabel = deleteField();
  }
  if (patch.note && patch.note.trim()) {
    updatePayload.note = patch.note.trim().slice(0, 300);
  } else {
    updatePayload.note = deleteField();
  }
  try {
    await updateDoc(doc(db, "users", uid, "attendanceRecords", id), updatePayload);
    return true;
  } catch {
    return false;
  }
}

export async function deleteAttendanceRecordDoc(
  uid: string,
  recordId: string
): Promise<boolean> {
  const id = sanitizeDocId(recordId);
  try {
    await deleteDoc(doc(db, "users", uid, "attendanceRecords", id));
    return true;
  } catch {
    return false;
  }
}

// --- Customer-to-Staff Live Shop Chat Inbox ---

export function subscribeShopChatThreads(
  uid: string,
  shopToken: string,
  onData: (threads: ShopChatThread[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!uid || !isValidShareToken(shopToken)) {
    onData([]);
    return () => {};
  }
  const path = `publicShops/${shopToken}/chats`;
  const q = query(
    collection(db, "publicShops", shopToken, "chats"),
    where("ownerUid", "==", uid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: ShopChatThread[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          chatToken: String(data.chatToken || d.id),
          shopToken: String(data.shopToken || shopToken),
          ownerUid: String(data.ownerUid || uid),
          customerName: String(data.customerName || "ลูกค้าออนไลน์"),
          customerPhone:
            typeof data.customerPhone === "string" && data.customerPhone.trim()
              ? data.customerPhone.trim()
              : undefined,
          lastMessage: String(data.lastMessage || ""),
          lastSender: data.lastSender === "staff" ? "staff" : "customer",
          lastMessageAtLabel: String(data.lastMessageAtLabel || ""),
          lastMessageAtMillis: Math.max(0, Number(data.lastMessageAtMillis || 0)),
          unreadByStaff: Math.max(0, Math.round(Number(data.unreadByStaff || 0))),
          unreadByCustomer: Math.max(
            0,
            Math.round(Number(data.unreadByCustomer || 0))
          ),
        };
      });
      list.sort((a, b) => b.lastMessageAtMillis - a.lastMessageAtMillis);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
      onError?.(error);
    }
  );
}

export function subscribeShopChatMessages(
  shopToken: string,
  chatToken: string,
  onData: (messages: ShopChatMessage[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!isValidShareToken(shopToken) || !isValidShareToken(chatToken)) {
    onData([]);
    return () => {};
  }
  const path = `publicShops/${shopToken}/chats/${chatToken}/messages`;
  const q = query(
    collection(db, "publicShops", shopToken, "chats", chatToken, "messages"),
    where("chatToken", "==", chatToken),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: ShopChatMessage[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const senderRaw = data.sender;
        const safeProductImg =
          typeof data.productImageUrl === "string" &&
          isSafePublicImageUrl(data.productImageUrl)
            ? data.productImageUrl.trim()
            : undefined;
        const safeImg =
          typeof data.imageUrl === "string" && isSafePublicImageUrl(data.imageUrl)
            ? data.imageUrl.trim()
            : undefined;
        return {
          messageId: String(data.messageId || d.id),
          chatToken: String(data.chatToken || chatToken),
          shopToken: String(data.shopToken || shopToken),
          ownerUid: String(data.ownerUid || ""),
          sender:
            senderRaw === "staff"
              ? "staff"
              : senderRaw === "auto"
                ? "auto"
                : "customer",
          senderName: String(
            data.senderName ||
              (senderRaw === "staff"
                ? "พนักงานร้าน"
                : senderRaw === "auto"
                  ? "ตอบอัตโนมัติ"
                  : "ลูกค้า")
          ),
          text: String(data.text || ""),
          productId:
            typeof data.productId === "string" && data.productId.trim()
              ? data.productId.trim()
              : undefined,
          productSku:
            typeof data.productSku === "string" && data.productSku.trim()
              ? data.productSku.trim()
              : undefined,
          productName:
            typeof data.productName === "string" && data.productName.trim()
              ? data.productName.trim()
              : undefined,
          productPriceThb:
            typeof data.productPriceThb === "number" &&
            Number.isFinite(data.productPriceThb)
              ? Math.max(0, data.productPriceThb)
              : undefined,
          productImageUrl: safeProductImg,
          productStock:
            typeof data.productStock === "number" &&
            Number.isFinite(data.productStock)
              ? Math.max(0, Math.round(data.productStock))
              : undefined,
          imageUrl: safeImg,
          createdAtLabel: String(data.createdAtLabel || ""),
          createdAtMillis: Math.max(0, Number(data.createdAtMillis || 0)),
        };
      });
      list.sort((a, b) => a.createdAtMillis - b.createdAtMillis);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
      onError?.(error);
    }
  );
}

export async function sendStaffChatReply(params: {
  uid: string;
  shopToken: string;
  chatToken: string;
  staffName: string;
  text: string;
  productId?: string;
  productSku?: string;
  productName?: string;
  productPriceThb?: number;
  productImageUrl?: string;
  productStock?: number;
  imageUrl?: string;
  currentUnreadByCustomer?: number;
}): Promise<boolean> {
  const { uid, shopToken, chatToken } = params;
  if (!uid || !isValidShareToken(shopToken) || !isValidShareToken(chatToken)) {
    return false;
  }
  const cleanProductId =
    typeof params.productId === "string" && params.productId.trim()
      ? params.productId.trim().slice(0, 128)
      : undefined;
  const cleanProductSku =
    typeof params.productSku === "string" && params.productSku.trim()
      ? params.productSku.trim().slice(0, 64)
      : undefined;
  const cleanProductName =
    typeof params.productName === "string" && params.productName.trim()
      ? params.productName.trim().slice(0, 160)
      : undefined;
  const cleanProductPrice =
    typeof params.productPriceThb === "number" &&
    Number.isFinite(params.productPriceThb)
      ? Math.max(0, Math.min(10_000_000, Number(params.productPriceThb.toFixed(2))))
      : undefined;
  const cleanProductImg =
    typeof params.productImageUrl === "string" &&
    isSafePublicImageUrl(params.productImageUrl)
      ? params.productImageUrl.trim().slice(0, 4000)
      : undefined;
  const cleanProductStock =
    typeof params.productStock === "number" && Number.isFinite(params.productStock)
      ? Math.max(0, Math.min(1_000_000, Math.round(params.productStock)))
      : undefined;
  const cleanImg =
    typeof params.imageUrl === "string" && isSafePublicImageUrl(params.imageUrl)
      ? params.imageUrl.trim().slice(0, 4000)
      : undefined;

  const fallbackText = cleanProductName
    ? `แนะนำสินค้า: ${cleanProductSku ? `[${cleanProductSku}] ` : ""}${cleanProductName}`
    : cleanImg
      ? "ส่งรูปภาพให้คุณ"
      : "";
  const cleanText = clampString(params.text || fallbackText, 1000);
  if (!cleanText) return false;

  const cleanStaffName = clampString(
    params.staffName || "พนักงานร้าน",
    120,
    "พนักงานร้าน"
  );
  const nowMillis = Date.now();
  const nowLabel = (() => {
    try {
      return new Date(nowMillis).toLocaleTimeString("th-TH", {
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return "เมื่อสักครู่";
    }
  })();
  const messageId = sanitizeDocId(
    `staff-${nowMillis}-${Math.random().toString(36).slice(2, 7)}`
  );
  const threadRef = doc(db, "publicShops", shopToken, "chats", chatToken);
  const msgRef = doc(
    db,
    "publicShops",
    shopToken,
    "chats",
    chatToken,
    "messages",
    messageId
  );
  const msgPayload: Record<string, unknown> = {
    messageId,
    chatToken,
    shopToken,
    ownerUid: uid,
    sender: "staff",
    senderName: cleanStaffName,
    text: cleanText,
    createdAtLabel: nowLabel,
    createdAtMillis: nowMillis,
    createdAt: serverTimestamp(),
  };
  if (cleanProductId) msgPayload.productId = cleanProductId;
  if (cleanProductSku) msgPayload.productSku = cleanProductSku;
  if (cleanProductName) msgPayload.productName = cleanProductName;
  if (cleanProductPrice !== undefined) msgPayload.productPriceThb = cleanProductPrice;
  if (cleanProductImg) msgPayload.productImageUrl = cleanProductImg;
  if (cleanProductStock !== undefined) msgPayload.productStock = cleanProductStock;
  if (cleanImg) msgPayload.imageUrl = cleanImg;

  const lastMessagePreview = (
    cleanProductName && !params.text.trim()
      ? `[ส่งสินค้า] ${cleanProductSku ? `[${cleanProductSku}] ` : ""}${cleanProductName}`
      : cleanImg && !params.text.trim()
        ? "[รูปภาพ]"
        : cleanText
  ).slice(0, 300);

  try {
    await ensureFirestoreNetworkOnline();
    await setDoc(msgRef, msgPayload);
    await updateDoc(threadRef, {
      lastMessage: lastMessagePreview,
      lastSender: "staff",
      lastMessageAtLabel: nowLabel,
      lastMessageAtMillis: nowMillis,
      unreadByStaff: 0,
      unreadByCustomer: Math.min(
        999,
        Math.max(1, Math.round((params.currentUnreadByCustomer || 0) + 1))
      ),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `publicShops/${shopToken}/chats/${chatToken}`
    );
    return false;
  }
}

export function subscribeShopChatSettings(
  shopToken: string,
  onData: (settings: ShopChatSettings | null) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!isValidShareToken(shopToken)) {
    onData(null);
    return () => {};
  }
  const path = `publicShops/${shopToken}/chatSettings/default`;
  const ref = doc(db, "publicShops", shopToken, "chatSettings", "default");
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      const keywordReplies: ShopChatKeywordRule[] = Array.isArray(
        data.keywordReplies
      )
        ? data.keywordReplies
            .slice(0, 15)
            .filter((item): item is Record<string, unknown> =>
              Boolean(item && typeof item === "object")
            )
            .map((item, idx) => ({
              id: String(item.id || `kw-${idx}`),
              keyword: String(item.keyword || "").slice(0, 120),
              reply: String(item.reply || "").slice(0, 500),
            }))
            .filter((r) => r.keyword.trim() && r.reply.trim())
        : [];
      const quickReplies: string[] = Array.isArray(data.quickReplies)
        ? data.quickReplies
            .slice(0, 12)
            .filter(
              (s): s is string => typeof s === "string" && Boolean(s.trim())
            )
            .map((s) => s.trim().slice(0, 250))
        : [];
      onData({
        shopToken: String(data.shopToken || shopToken),
        ownerUid: String(data.ownerUid || ""),
        autoReplyEnabled: Boolean(data.autoReplyEnabled),
        welcomeMessage: String(data.welcomeMessage || "").slice(0, 500),
        firstMessageAutoReply: String(data.firstMessageAutoReply || "").slice(
          0,
          500
        ),
        outOfHoursEnabled: Boolean(data.outOfHoursEnabled),
        businessHoursStart: String(data.businessHoursStart || "09:00").slice(
          0,
          5
        ),
        businessHoursEnd: String(data.businessHoursEnd || "20:00").slice(0, 5),
        outOfHoursMessage: String(data.outOfHoursMessage || "").slice(0, 500),
        keywordReplies,
        quickReplies,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
      onError?.(error);
    }
  );
}

export async function saveShopChatSettings(
  settings: ShopChatSettings
): Promise<boolean> {
  const { shopToken, ownerUid } = settings;
  if (!isValidShareToken(shopToken) || !ownerUid) return false;

  const sanitizeTime = (val: string, fallback: string) =>
    /^([01]\d|2[0-3]):[0-5]\d$/.test((val || "").trim())
      ? val.trim()
      : fallback;

  const cleanKeywords = (settings.keywordReplies || [])
    .slice(0, 15)
    .map((rule, idx) => ({
      id: sanitizeDocId(rule.id || `kw-${idx + 1}`),
      keyword: clampString(rule.keyword || "", 120),
      reply: clampString(rule.reply || "", 500),
    }))
    .filter((r) => r.keyword && r.reply);

  const cleanQuickReplies = (settings.quickReplies || [])
    .slice(0, 12)
    .map((s) => clampString(s || "", 250))
    .filter(Boolean);

  const ref = doc(db, "publicShops", shopToken, "chatSettings", "default");
  const path = `publicShops/${shopToken}/chatSettings/default`;

  const updateFields = {
    autoReplyEnabled: Boolean(settings.autoReplyEnabled),
    welcomeMessage: clampString(settings.welcomeMessage || "", 500),
    firstMessageAutoReply: clampString(
      settings.firstMessageAutoReply || "",
      500
    ),
    outOfHoursEnabled: Boolean(settings.outOfHoursEnabled),
    businessHoursStart: sanitizeTime(settings.businessHoursStart, "09:00"),
    businessHoursEnd: sanitizeTime(settings.businessHoursEnd, "20:00"),
    outOfHoursMessage: clampString(settings.outOfHoursMessage || "", 500),
    keywordReplies: cleanKeywords,
    quickReplies: cleanQuickReplies,
    updatedAt: serverTimestamp(),
  };

  try {
    await ensureFirestoreNetworkOnline();
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, updateFields);
    } else {
      await setDoc(ref, {
        shopToken,
        ownerUid: sanitizeDocId(ownerUid),
        ...updateFields,
        createdAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    return false;
  }
}

export async function markShopChatReadByStaff(
  shopToken: string,
  chatToken: string
): Promise<void> {
  if (!isValidShareToken(shopToken) || !isValidShareToken(chatToken)) return;
  const threadRef = doc(db, "publicShops", shopToken, "chats", chatToken);
  try {
    await updateDoc(threadRef, {
      unreadByStaff: 0,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `publicShops/${shopToken}/chats/${chatToken}`
    );
  }
}

export async function deleteShopChatThread(
  shopToken: string,
  chatToken: string
): Promise<boolean> {
  if (!isValidShareToken(shopToken) || !isValidShareToken(chatToken)) {
    return false;
  }
  try {
    const msgsQuery = query(
      collection(db, "publicShops", shopToken, "chats", chatToken, "messages"),
      where("chatToken", "==", chatToken),
      limit(100)
    );
    const msgsSnap = await getDocs(msgsQuery);
    const batch = writeBatch(db);
    msgsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, "publicShops", shopToken, "chats", chatToken));
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `publicShops/${shopToken}/chats/${chatToken}`
    );
    return false;
  }
}




