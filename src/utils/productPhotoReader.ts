import { auth } from "../firebase";
import { compressPhotoToDataUrl } from "./image";

export interface ProductPhotoReadResult {
  ok: true;
  sku: string;
  sellPriceThb: number;
  colors: string[];
  colorsSource: "text" | "visual" | "none";
  size: string;
  note: string;
}

export interface ProductPhotoReadError {
  ok: false;
  error: string;
  errorCode?: string;
}

/**
 * Ask the server-side Gemini reader to pull SKU / sell price / colors / size
 * from a single product photo (used by the batch photo import modal).
 */
export async function readProductPhotoWithAi(
  file: File,
  category: string
): Promise<ProductPhotoReadResult | ProductPhotoReadError> {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      error: "กรุณาเข้าสู่ระบบร้านค้าก่อนใช้ AI อ่านรูป",
      errorCode: "UNAUTHENTICATED",
    };
  }

  let imageDataUrl: string;
  try {
    // Text on photos is small — keep enough resolution for the AI to read it.
    imageDataUrl = await compressPhotoToDataUrl(file, 1400, 0.85);
  } catch {
    return {
      ok: false,
      error: "อ่านไฟล์รูปไม่ได้",
      errorCode: "IMAGE_READ_ERROR",
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 32_000);

  try {
    const idToken = await user.getIdToken();
    const res = await fetch("/api/products/read-product-photo", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
        "X-Requested-With": "DenewStock",
      },
      body: JSON.stringify({ imageDataUrl, category }),
      signal: controller.signal,
    });

    const json = (await res.json().catch(() => null)) as
      | (Partial<ProductPhotoReadResult> & { ok?: boolean; error?: string; errorCode?: string })
      | null;

    if (!res.ok || !json || !json.ok) {
      return {
        ok: false,
        error:
          (typeof json?.error === "string" && json.error.trim()) ||
          (res.status === 404 || res.status === 405
            ? `ไม่พบระบบ AI บนเซิร์ฟเวอร์ (HTTP ${res.status})`
            : `AI อ่านรูปไม่สำเร็จ (HTTP ${res.status}) กรุณากดอ่านใหม่`),
        errorCode:
          (typeof json?.errorCode === "string" && json.errorCode) || "UPSTREAM_ERROR",
      };
    }

    return {
      ok: true,
      sku: typeof json.sku === "string" ? json.sku : "",
      sellPriceThb:
        typeof json.sellPriceThb === "number" && json.sellPriceThb > 0
          ? json.sellPriceThb
          : 0,
      colors: Array.isArray(json.colors)
        ? json.colors.filter((c): c is string => typeof c === "string")
        : [],
      colorsSource:
        json.colorsSource === "text" || json.colorsSource === "visual"
          ? json.colorsSource
          : "none",
      size: typeof json.size === "string" ? json.size : "",
      note: typeof json.note === "string" ? json.note : "",
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      ok: false,
      error: isAbort
        ? "AI อ่านรูปนานเกินไป กรุณากดอ่านใหม่"
        : "เชื่อมต่อ AI ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต",
      errorCode: "NETWORK_ERROR",
    };
  } finally {
    window.clearTimeout(timer);
  }
}
