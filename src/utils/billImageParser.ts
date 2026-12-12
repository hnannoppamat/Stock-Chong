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

function normalizeSkuToken(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Reads supplier bill images 100% locally in-browser using free Tesseract OCR
 * (no server or GEMINI_API_KEY required — works directly on Vercel).
 */
export async function parseSupplierBillImage(
  file: File,
  products: ProductItem[],
  categories: string[],
  _idToken: string
): Promise<ParsedSupplierBillResult | ParsedSupplierBillError> {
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

  try {
    const mod = await import("tesseract.js");
    const worker = await mod.createWorker("eng+tha");
    let rawText = "";
    try {
      const { data } = await worker.recognize(imageDataUrl);
      rawText = data?.text || "";
    } finally {
      await worker.terminate();
    }

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const byNormalizedSku = new Map<string, ProductItem>();
    for (const p of products) {
      const norm = normalizeSkuToken(p.sku);
      if (norm.length >= 2) {
        byNormalizedSku.set(norm, p);
      }
    }

    const defaultCategory = categories[0] || "ทั่วไป";
    const items: ParsedBillItem[] = [];
    const seenSkus = new Set<string>();

    let billNumber = "";
    let billDate = "";

    for (const line of lines) {
      if (!billNumber) {
        const billMatch = line.match(/(?:NO\.?|INV|BILL|เลขที่)[:#\s-]*([A-Z0-9-]{4,24})/i);
        if (billMatch) billNumber = billMatch[1];
      }
      if (!billDate) {
        const dateMatch = line.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/);
        if (dateMatch) billDate = dateMatch[1];
      }

      const tokens = line.match(/[A-Za-z0-9][A-Za-z0-9-]{2,16}/g) || [];
      let matchedProd: ProductItem | null = null;
      let matchedSkuToken = "";

      for (const tok of tokens) {
        const norm = normalizeSkuToken(tok);
        if (norm.length >= 3 && byNormalizedSku.has(norm)) {
          matchedProd = byNormalizedSku.get(norm) || null;
          matchedSkuToken = matchedProd?.sku || tok;
          break;
        }
      }

      if (!matchedProd) continue;
      const dedupKey = normalizeSkuToken(matchedSkuToken);
      if (seenSkus.has(dedupKey)) continue;
      seenSkus.add(dedupKey);

      const nums = (line.match(/\b\d+(?:\.\d{1,2})?\b/g) || [])
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n > 0 && String(n) !== dedupKey);

      const qty =
        nums.find((n) => Number.isInteger(n) && n >= 1 && n <= 500) ?? 1;
      const priceCandidate = nums.find((n) => n !== qty && n >= 10 && n <= 50000);

      items.push({
        sku: matchedProd.sku,
        name: matchedProd.name,
        category: matchedProd.category || defaultCategory,
        colorName: "",
        quantity: qty,
        unitCostThb:
          priceCandidate ??
          (typeof matchedProd.landedCostThb === "number"
            ? matchedProd.landedCostThb
            : 0),
        sellPriceThb: matchedProd.sellPriceThb || 0,
      });
    }

    if (items.length === 0) {
      return {
        ok: false,
        error:
          "อ่านข้อความในบิลแล้วแต่ยังไม่พบรหัสสินค้าที่ตรงกับในคลัง กรุณาเพิ่มรายการด้วยตนเองหรือพิมพ์ข้อความด่วนได้เลยค่ะ",
        errorCode: "NO_ITEMS_FOUND",
      };
    }

    return {
      ok: true,
      billNumber,
      billDate,
      supplierName: "",
      missingOnBill: [],
      items,
    };
  } catch {
    return {
      ok: false,
      error: "ไม่สามารถอ่านข้อความจากรูปบิลในเครื่องได้ กรุณาเพิ่มรายการด้วยตนเองค่ะ",
      errorCode: "OCR_ERROR",
    };
  }
}
