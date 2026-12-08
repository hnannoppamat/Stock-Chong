import { ProductItem } from "../types";
import { compressPhotoToDataUrl } from "./image";

export interface ParsedBillItem {
  sku: string;
  name: string;
  category: string;
  colorName: string;
  quantity: number;
  unitCostThb: number;
  sellPriceThb: number;
}

export interface ParsedSupplierBillResult {
  ok: true;
  billNumber: string;
  billDate: string;
  supplierName: string;
  missingOnBill: string[];
  items: ParsedBillItem[];
}

export interface ParsedSupplierBillError {
  ok: false;
  error: string;
  errorCode?: string;
}

export async function parseSupplierBillImage(
  file: File,
  products: ProductItem[],
  categories: string[],
  idToken: string
): Promise<ParsedSupplierBillResult | ParsedSupplierBillError> {
  if (!idToken) {
    return {
      ok: false,
      error: "กรุณาเข้าสู่ระบบร้านค้าก่อนใช้งาน AI อ่านบิล",
      errorCode: "UNAUTHENTICATED",
    };
  }

  let imageDataUrl: string;
  try {
    imageDataUrl = await compressPhotoToDataUrl(file, 1400, 0.85);
  } catch {
    return {
      ok: false,
      error: "ไม่สามารถอ่านไฟล์รูปภาพบิลได้ กรุณาลองเลือกรูปใหม่อีกครั้ง",
      errorCode: "IMAGE_READ_ERROR",
    };
  }

  const catalogHints = products.slice(0, 600).map((p) => ({
    sku: p.sku.slice(0, 40),
    name: p.name.slice(0, 80),
    category: (p.category || "").slice(0, 40),
  }));

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 32_000);

  try {
    const res = await fetch("/api/stock-in/parse-bill-image", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
        "X-Requested-With": "DenewStock",
      },
      body: JSON.stringify({
        imageDataUrl,
        categories: categories.slice(0, 50),
        catalogHints,
      }),
      signal: controller.signal,
    });

    const json = (await res.json().catch(() => null)) as
      | (ParsedSupplierBillResult & { error?: string; errorCode?: string })
      | { ok?: false; error?: string; errorCode?: string }
      | null;

    if (!res.ok || !json || !json.ok) {
      return {
        ok: false,
        error:
          (typeof json?.error === "string" && json.error.trim()) ||
          (res.status === 503
            ? "คีย์ Gemini API ไม่ถูกต้องหรือยังไม่ได้ตั้งค่า กรุณาตรวจสอบ GEMINI_API_KEY ในเมนู Settings > Secrets"
            : "ไม่สามารถให้ AI อ่านรูปบิลได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง"),
        errorCode:
          (typeof json?.errorCode === "string" && json.errorCode.trim()) ||
          (res.status === 503 ? "API_KEY_INVALID" : "UPSTREAM_ERROR"),
      };
    }

    return {
      ok: true,
      billNumber: json.billNumber || "",
      billDate: json.billDate || "",
      supplierName: json.supplierName || "",
      missingOnBill: Array.isArray(json.missingOnBill) ? json.missingOnBill : [],
      items: Array.isArray(json.items) ? json.items : [],
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      ok: false,
      error: isAbort
        ? "ระบบ AI อ่านบิลใช้เวลานานเกินกำหนด กรุณาลองใหม่อีกครั้ง"
        : "ไม่สามารถเชื่อมต่อระบบ AI อ่านบิลได้ กรุณาตรวจสอบอินเทอร์เน็ต",
      errorCode: "NETWORK_ERROR",
    };
  } finally {
    window.clearTimeout(timer);
  }
}
