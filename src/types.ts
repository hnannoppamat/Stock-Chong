export type TabId =
  | "dashboard"
  | "inventory"
  | "stock-history"
  | "accounting"
  | "orders"
  | "customers"
  | "customer-chat"
  | "attendance"
  | "owner-auth"
  | "settings";

export type RoleMode = "owner" | "staff";

export type ProductOrigin = "cn" | "th";

export type OrderChannel = "Shopee" | "TikTok Shop" | "Line OA" | "หน้าร้าน";

export type OrderStatus =
  | "pending"
  | "packing"
  | "ready_to_ship"
  | "shipping"
  | "shipped";

export type OrdersTab = OrderStatus | "weekly_chart";

export type OrderFulfillmentType = "walk_in" | "delivery";

export type ShippingOption = "store_delivery" | "carrier" | "store_pickup";

export type CourierName =
  | "Flash Express"
  | "J&T Express"
  | "Kerry Express"
  | "ไปรษณีย์ไทย";

export type AccountingEntryType = "income" | "expense";

export type AccountingPaymentMethod =
  | "เงินสด"
  | "โอนธนาคาร"
  | "พร้อมเพย์"
  | "บัตรเครดิต"
  | "แพลตฟอร์ม (Shopee/TikTok)";

export interface AccountingEntry {
  id: string;
  date: string; // YYYY-MM-DD
  type: AccountingEntryType;
  category: string;
  title: string;
  amountThb: number;
  paymentMethod: AccountingPaymentMethod;
  referenceCode?: string;
  note?: string;
  sourceOrderId?: string;
  receiptImageUrl?: string;
}

export interface StockInRecordItem {
  sku: string;
  name: string;
  category: string;
  colorName?: string;
  colorHex?: string;
  quantity: number;
  unitCostThb?: number;
  sellPriceThb: number;
}

export interface StockInRecord {
  id: string;
  date: string; // YYYY-MM-DD
  receivedAtLabel: string;
  createdAtMillis?: number;
  billNumber: string;
  paymentMethod: AccountingPaymentMethod;
  totalUnits: number;
  skuCount: number;
  totalCostThb?: number;
  recordedBy: string;
  receiptImageUrl?: string;
  items: StockInRecordItem[];
}

export interface ProductColorVariant {
  name: string;
  hex: string;
  stock?: number;
  imageUrl?: string;
}

export interface ProductItem {
  id: string;
  name: string;
  sku: string;
  origin: ProductOrigin;
  category: string;
  stock: number;
  lowThreshold: number;
  landedCostThb: number;
  cnyUnitPrice?: number;
  freightPerUnitThb?: number;
  sellPriceThb: number;
  imageUrl?: string;
  thumbUrl?: string;
  mediumUrl?: string;
  image?: string;
  colors?: ProductColorVariant[];
  size?: string;
  material?: string;
  usageStyle?: string;
  targetGender?: string;
  searchTags?: string;
  restockStatus?: "waiting_restock" | "no_restock";
  addedBy?: string;
  updatedAt: string;
}

export interface OrderItem {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPriceThb: number;
  picked: boolean;
  pickedQuantity?: number;
  returnedQuantity?: number;
  outOfStock?: boolean;
  imageUrl?: string;
  colorName?: string;
  colorHex?: string;
}

export type DeliveryConfirmationMethod = "photo_proof" | "cash";

export interface Order {
  id: string;
  customerId?: string;
  customerName: string;
  channel?: string;
  orderType?: OrderFulfillmentType;
  status: OrderStatus;
  totalThb: number;
  createdAt: string;
  createdAtMillis?: number;
  shippingOption?: ShippingOption;
  carrierName?: string;
  courier?: CourierName;
  trackingCode?: string;
  deliveryMethod?: DeliveryConfirmationMethod;
  deliveryProofImage?: string;
  cashReceivedThb?: number;
  deliveryNote?: string;
  deliveryConfirmedAt?: string;
  createdBy?: string;
  packedBy?: string;
  readyBy?: string;
  shippedBy?: string;
  deliveryConfirmedBy?: string;
  shareToken?: string;
  referencePhotos?: string[];
  items: OrderItem[];
}

export interface PublicOrderShareItem {
  name: string;
  sku: string;
  quantity: number;
  unitPriceThb: number;
  picked: boolean;
  pickedQuantity?: number;
  returnedQuantity?: number;
  outOfStock?: boolean;
  imageUrl?: string;
  colorName?: string;
  colorHex?: string;
}

export interface PublicOrderShare {
  shareToken: string;
  ownerUid: string;
  orderId: string;
  storeName: string;
  customerName: string;
  orderType?: OrderFulfillmentType;
  status: OrderStatus;
  totalThb: number;
  createdAtLabel: string;
  updatedAtLabel: string;
  shippingOption?: ShippingOption;
  carrierName?: string;
  courier?: CourierName;
  trackingCode?: string;
  deliveryMethod?: DeliveryConfirmationMethod;
  deliveryConfirmedAt?: string;
  items: PublicOrderShareItem[];
}

export interface PublicShopColorOption {
  name: string;
  hex: string;
  stock?: number;
  imageUrl?: string;
}

export interface PublicShopProduct {
  id: string;
  name: string;
  sku: string;
  category: string;
  stock: number;
  sellPriceThb: number;
  imageUrl?: string;
  thumbUrl?: string;
  mediumUrl?: string;
  image?: string;
  colors?: PublicShopColorOption[];
  size?: string;
  material?: string;
  usageStyle?: string;
  targetGender?: string;
  searchTags?: string;
}

export interface PublicShopCatalog {
  shopToken: string;
  ownerUid: string;
  storeName: string;
  enabled: boolean;
  promptPayId?: string;
  promptPayName?: string;
  shopWelcomeNote?: string;
  categories: string[];
  products: PublicShopProduct[];
  updatedAtLabel: string;
}

export interface IncomingShopOrderItem {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPriceThb: number;
  imageUrl?: string;
  colorName?: string;
  colorHex?: string;
}

export interface IncomingShopOrder {
  orderId: string;
  shopToken: string;
  ownerUid: string;
  shareToken: string;
  customerName: string;
  customerPhone: string;
  customerLineId?: string;
  shippingOption: ShippingOption;
  shippingAddress?: string;
  note?: string;
  totalThb: number;
  status: "new" | "imported" | "rejected";
  createdAtLabel: string;
  items: IncomingShopOrderItem[];
}

export interface LineOaDestination {
  id: string;
  type: "user" | "group" | "room";
  label: string;
  lastSeenAt: string;
}

export interface LineOaStatusInfo {
  tokenConfigured: boolean;
  secretConfigured: boolean;
  envTargetId: string;
  webhookUrl: string;
  recentDestinations: LineOaDestination[];
}

export interface StockApprovalColorChange {
  name: string;
  hex: string;
  currentStock: number;
  requestedStock: number;
}

export interface StockApprovalRequest {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  requestedBy: string;
  currentStock: number;
  requestedStock: number;
  requestedColors?: StockApprovalColorChange[];
  reason: string;
  createdAt: string;
  status: "pending" | "approved" | "rejected";
}

export type OrderChangeRequestType =
  | "exchange_same"
  | "exchange_different"
  | "return";

export type OrderChangeRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "completed";

export interface OrderChangeRequestItem {
  itemIndex: number;
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPriceThb: number;
  colorName?: string;
  colorHex?: string;
  imageUrl?: string;
  replacementProductId?: string;
  replacementProductName?: string;
  replacementSku?: string;
  replacementColorName?: string;
  replacementColorHex?: string;
  replacementUnitPriceThb?: number;
  replacementImageUrl?: string;
}

export interface OrderChangeRequest {
  id: string;
  orderId: string;
  customerName: string;
  type: OrderChangeRequestType;
  status: OrderChangeRequestStatus;
  reason: string;
  requestedBy: string;
  createdAt: string;
  items: OrderChangeRequestItem[];
  replacementProductId?: string;
  replacementProductName?: string;
  replacementSku?: string;
  replacementColorName?: string;
  replacementColorHex?: string;
  replacementUnitPriceThb?: number;
  replacementImageUrl?: string;
  resolvedBy?: string;
  resolvedAtLabel?: string;
  exchangeDeliveredBy?: string;
  exchangeDeliveredAtLabel?: string;
}

export interface AppNotification {
  id: string;
  title: string;
  detail: string;
  time: string;
  type: "order" | "stock" | "approval" | "system";
  read: boolean;
}

export interface Customer {
  id: string;
  name: string;
  phone?: string;
  lineId?: string;
  email?: string;
  address?: string;
  note?: string;
  createdAt: string;
}

export type DeviceFormFactor = "mobile" | "tablet" | "desktop";

export interface ConnectedDevice {
  deviceId: string;
  deviceName: string;
  deviceType: DeviceFormFactor;
  roleMode: RoleMode;
  roomId?: string;
  connectedAt?: string;
  lastActiveAt: number;
  source?: "live" | "cloud";
}

export interface LiveActivityEvent {
  id: string;
  action: string;
  summary: string;
  category:
    | "order"
    | "stock"
    | "accounting"
    | "customer"
    | "approval"
    | "cloud"
    | "system";
  deviceName: string;
  timestamp: number;
  source: "live" | "cloud";
}

export interface LiveExchangeRate {
  pair: string;
  rate: number;
  updatedAt: string;
  source: string;
  isFallback?: boolean;
}

export interface LiveStoreSnapshot {
  version: number;
  ownerName: string;
  ownerPin: string;
  promptPayId?: string;
  promptPayName?: string;
  categories: string[];
  products: ProductItem[];
  orders: Order[];
  customers: Customer[];
  approvals: StockApprovalRequest[];
  notifications: AppNotification[];
  accountingEntries: AccountingEntry[];
  stockInRecords?: StockInRecord[];
  recentEvents?: LiveActivityEvent[];
}

export type AttendanceEscalationMode = "double" | "linear";

export interface AttendanceStaffProfile {
  id: string;
  name: string;
  firstWorkMonth: string; // YYYY-MM
  active: boolean;
}

export interface AttendanceConfig {
  workStartTime: string; // HH:mm e.g. "09:00"
  graceMinutes: number; // 0 = 09:01 counts as 1 min late
  baseLateRateThb: number; // default 1 THB/min in Month 1
  escalationMode: AttendanceEscalationMode; // "double" (1->2->4->8) or "linear" (1->2->3->4)
  staffProfiles: AttendanceStaffProfile[];
}

export type ReceiveCountLevel = "all_day" | "many_over_5_sacks" | "few";

export interface DailyWorkReport {
  receiveAndCount?: {
    done: boolean;
    level: ReceiveCountLevel;
  };
  arrangeProducts?: {
    done: boolean;
    detail: string;
  };
  checkStock?: {
    done: boolean;
    detail: string;
  };
  repairBags?: {
    done: boolean;
    quantity: number;
  };
  photoOrVideo?: boolean;
  attachBarcode?: boolean;
  specialTasks?: {
    done: boolean;
    detail: string;
  };
  submittedAtLabel?: string;
}

export interface AttendanceRecord {
  id: string;
  staffId: string;
  staffName: string;
  date: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  checkInMillis: number;
  checkInAtLabel: string;
  checkOutMillis?: number;
  checkOutAtLabel?: string;
  durationMinutes?: number;
  photoUrl: string;
  workStartTime: string; // HH:mm snapshot
  firstWorkMonth: string; // YYYY-MM snapshot
  monthNumber: number; // 1 = first month of work, 2 = second month, ...
  lateMinutes: number;
  ratePerMinuteThb: number;
  deductionThb: number;
  note?: string;
  dailyReport?: DailyWorkReport;
}

export type ShopChatSender = "customer" | "staff" | "auto";

export interface ShopChatKeywordRule {
  id: string;
  keyword: string;
  reply: string;
}

export interface ShopChatSettings {
  shopToken: string;
  ownerUid: string;
  autoReplyEnabled: boolean;
  welcomeMessage: string;
  firstMessageAutoReply: string;
  outOfHoursEnabled: boolean;
  businessHoursStart: string; // HH:mm
  businessHoursEnd: string; // HH:mm
  outOfHoursMessage: string;
  keywordReplies: ShopChatKeywordRule[];
  quickReplies: string[];
}

export interface ShopChatThread {
  chatToken: string;
  shopToken: string;
  ownerUid: string;
  customerName: string;
  customerPhone?: string;
  lastMessage: string;
  lastSender: ShopChatSender;
  lastMessageAtLabel: string;
  lastMessageAtMillis: number;
  unreadByStaff: number;
  unreadByCustomer: number;
}

export interface ShopChatMessage {
  messageId: string;
  chatToken: string;
  shopToken: string;
  ownerUid: string;
  sender: ShopChatSender;
  senderName: string;
  text: string;
  productId?: string;
  productSku?: string;
  productName?: string;
  productPriceThb?: number;
  productImageUrl?: string;
  productStock?: number;
  imageUrl?: string;
  createdAtLabel: string;
  createdAtMillis: number;
}
