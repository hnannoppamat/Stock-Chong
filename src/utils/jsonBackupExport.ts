import {
  AccountingEntry,
  AppNotification,
  Customer,
  Order,
  ProductItem,
  StockApprovalRequest,
  StockInRecord,
} from "../types";

const LAST_JSON_BACKUP_STORAGE_KEY = "denewstock_last_json_backup_at_v1";

export interface StoreJsonBackupInput {
  ownerName: string;
  accountIdentifier?: string | null;
  promptPayId?: string;
  promptPayName?: string;
  categories: string[];
  products: ProductItem[];
  orders: Order[];
  customers: Customer[];
  accountingEntries: AccountingEntry[];
  stockInRecords: StockInRecord[];
  approvals: StockApprovalRequest[];
  notifications: AppNotification[];
}

export interface StoreJsonBackupPayload {
  schemaVersion: "1.0";
  app: "DenewStock";
  exportedAt: string;
  exportedAtThai: string;
  store: {
    ownerName: string;
    accountIdentifier: string;
    promptPayId: string;
    promptPayName: string;
    categories: string[];
  };
  summary: {
    productsCount: number;
    ordersCount: number;
    customersCount: number;
    accountingCount: number;
    stockInRecordsCount: number;
    approvalsCount: number;
    notificationsCount: number;
    totalStockUnits: number;
  };
  products: ProductItem[];
  orders: Order[];
  customers: Customer[];
  accounting: AccountingEntry[];
  stockInRecords: StockInRecord[];
  approvals: StockApprovalRequest[];
  notifications: AppNotification[];
}

export interface StoreJsonBackupResult {
  filename: string;
  sizeBytes: number;
  exportedAtLabel: string;
  summary: StoreJsonBackupPayload["summary"];
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function buildBackupFilename(now: Date): string {
  const yyyy = now.getFullYear();
  const mm = pad2(now.getMonth() + 1);
  const dd = pad2(now.getDate());
  const hh = pad2(now.getHours());
  const min = pad2(now.getMinutes());
  return `denewstock-backup-${yyyy}-${mm}-${dd}-${hh}${min}.json`;
}

function formatThaiTimestamp(now: Date): string {
  try {
    return now.toLocaleString("th-TH", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return now.toISOString();
  }
}

export function formatBackupSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${Math.max(0, Math.round(bytes))} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function loadLastJsonBackupLabel(): string | null {
  try {
    const raw = window.localStorage.getItem(LAST_JSON_BACKUP_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function saveLastJsonBackupLabel(label: string): void {
  try {
    window.localStorage.setItem(LAST_JSON_BACKUP_STORAGE_KEY, label);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function exportStoreBackupJson(
  input: StoreJsonBackupInput
): StoreJsonBackupResult {
  const now = new Date();
  const exportedAt = now.toISOString();
  const exportedAtThai = formatThaiTimestamp(now);
  const filename = buildBackupFilename(now);

  const totalStockUnits = input.products.reduce(
    (sum, product) => sum + (Number.isFinite(product.stock) ? product.stock : 0),
    0
  );

  // Explicitly exclude sensitive credentials such as ownerPin or auth tokens
  const payload: StoreJsonBackupPayload = {
    schemaVersion: "1.0",
    app: "DenewStock",
    exportedAt,
    exportedAtThai,
    store: {
      ownerName: input.ownerName,
      accountIdentifier: input.accountIdentifier || "",
      promptPayId: input.promptPayId || "",
      promptPayName: input.promptPayName || "",
      categories: [...input.categories],
    },
    summary: {
      productsCount: input.products.length,
      ordersCount: input.orders.length,
      customersCount: input.customers.length,
      accountingCount: input.accountingEntries.length,
      stockInRecordsCount: input.stockInRecords.length,
      approvalsCount: input.approvals.length,
      notificationsCount: input.notifications.length,
      totalStockUnits,
    },
    products: input.products,
    orders: input.orders,
    customers: input.customers,
    accounting: input.accountingEntries,
    stockInRecords: input.stockInRecords,
    approvals: input.approvals,
    notifications: input.notifications,
  };

  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);

  saveLastJsonBackupLabel(exportedAtThai);

  return {
    filename,
    sizeBytes: blob.size,
    exportedAtLabel: exportedAtThai,
    summary: payload.summary,
  };
}

export interface ParsedStoreJsonBackup {
  ownerName?: string;
  promptPayId?: string;
  promptPayName?: string;
  categories: string[];
  products: ProductItem[];
  orders: Order[];
  customers: Customer[];
  accountingEntries: AccountingEntry[];
  stockInRecords: StockInRecord[];
  approvals: StockApprovalRequest[];
  notifications: AppNotification[];
}

export function parseStoreBackupJson(rawText: string): ParsedStoreJsonBackup {
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("ไฟล์ JSON ไม่ถูกต้อง");
  }
  const storeObj =
    parsed.store && typeof parsed.store === "object"
      ? (parsed.store as Record<string, unknown>)
      : parsed;

  const products = Array.isArray(parsed.products)
    ? (parsed.products as ProductItem[])
    : [];
  const orders = Array.isArray(parsed.orders) ? (parsed.orders as Order[]) : [];
  const customers = Array.isArray(parsed.customers)
    ? (parsed.customers as Customer[])
    : [];
  const accountingEntries = Array.isArray(parsed.accounting)
    ? (parsed.accounting as AccountingEntry[])
    : Array.isArray(parsed.accountingEntries)
      ? (parsed.accountingEntries as AccountingEntry[])
      : [];
  const stockInRecords = Array.isArray(parsed.stockInRecords)
    ? (parsed.stockInRecords as StockInRecord[])
    : [];
  const approvals = Array.isArray(parsed.approvals)
    ? (parsed.approvals as StockApprovalRequest[])
    : [];
  const notifications = Array.isArray(parsed.notifications)
    ? (parsed.notifications as AppNotification[])
    : [];
  const categories = Array.isArray(storeObj.categories)
    ? storeObj.categories.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    : [];

  if (
    products.length === 0 &&
    orders.length === 0 &&
    customers.length === 0 &&
    stockInRecords.length === 0
  ) {
    throw new Error("ไม่พบข้อมูลสินค้า ออเดอร์ หรือลูกค้าในไฟล์สำรองนี้");
  }

  return {
    ownerName:
      typeof storeObj.ownerName === "string" && storeObj.ownerName.trim()
        ? storeObj.ownerName.trim()
        : undefined,
    promptPayId:
      typeof storeObj.promptPayId === "string"
        ? storeObj.promptPayId.trim()
        : undefined,
    promptPayName:
      typeof storeObj.promptPayName === "string"
        ? storeObj.promptPayName.trim()
        : undefined,
    categories,
    products,
    orders,
    customers,
    accountingEntries,
    stockInRecords,
    approvals,
    notifications,
  };
}

