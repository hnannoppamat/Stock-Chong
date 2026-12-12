import { auth } from "../firebase";
import { compressPhotoToDataUrl } from "./image";

/** Fields the AI reads from one product photo (SKU, price, colors, size...). */
export interface AnalyzedProductPhotoData {
  sku: string;
  name: string;
  category: string;
  sellPriceThb: number;
  colors: string[];
  size: string;
  material: string;
  usageStyle: string;
  targetGender: string;
  searchTags: string;
}

export type AnalyzeProductPhotoResult =
  | { ok: true; data: AnalyzedProductPhotoData }
  | { ok: false; error: string };

const ANALYZE_TIMEOUT_MS = 60_000;

/**
 * Sends one product photo to the server's Gemini analyzer and returns the
 * SKU / sell price / colors / size it read. Never throws.
 */
export async function analyzeProductPhoto(
  file: File,
  categories: string[]
): Promise<AnalyzeProductPhotoResult> {
  const user = auth.currentUser;
  if (!user) {
    return { ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อนใช้ AI อ่านรูป" };
  }

  let imageDataUrl: string;
  try {
    imageDataUrl = await compressPhotoToDataUrl(file, 1600, 0.88);
  } catch {
    return { ok: false, error: "อ่านไฟล์รูปนี้ไม่ได้" };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ANALYZE_TIMEOUT_MS);
  try {
    const idToken = await user.getIdToken();
    const res = await fetch("/api/products/analyze-photo", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
        "X-Requested-With": "DenewStock",
      },
      body: JSON.stringify({ imageDataUrl, categories: categories.slice(0, 50) }),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => null)) as
      | { ok: true; data: AnalyzedProductPhotoData }
      | { ok?: false; error?: string }
      | null;
    if (res.ok && json && json.ok) return { ok: true, data: json.data };
    const msg = json && !json.ok && typeof json.error === "string" ? json.error.trim() : "";
    return {
      ok: false,
      error:
        msg ||
        (res.status === 503
          ? "ยังไม่ได้ตั้งค่า GEMINI_API_KEY"
          : res.status === 404
            ? "เซิร์ฟเวอร์ยังไม่มีระบบ AI อ่านรูป (ต้อง deploy ใหม่)"
            : `AI อ่านรูปไม่สำเร็จ (รหัส ${res.status})`),
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      ok: false,
      error: isAbort ? "AI อ่านรูปนานเกินไป กดอ่านใหม่" : "เชื่อมต่อ AI ไม่ได้ ตรวจสอบอินเทอร์เน็ต",
    };
  } finally {
    window.clearTimeout(timer);
  }
}
