import { auth } from "../firebase";
import { RoleMode } from "../types";
import { compressPhotoToDataUrl } from "./image";

export interface BatchPhotoAiResult {
  sku: string;
  name: string;
  sellPriceThb: number | null;
  landedCostThb: number | null;
  colors: string[];
  size: string;
  material: string;
  usageStyle: string;
  targetGender: string;
  searchTags: string;
}

export type BatchPhotoAiResponse =
  | { ok: true; data: BatchPhotoAiResult }
  | { ok: false; error: string; errorCode?: string };

export async function analyzeBatchProductPhoto(
  file: File,
  options: {
    categoryHint: string;
    categories: string[];
    role: RoleMode;
  }
): Promise<BatchPhotoAiResponse> {
  try {
    const idToken = await auth.currentUser?.getIdToken().catch(() => "");
    if (!idToken) {
      return {
        ok: false,
        errorCode: "UNAUTHORIZED",
        error: "กรุณาเข้าสู่ระบบก่อนใช้ AI อ่านรูป",
      };
    }

    const imageDataUrl = await compressPhotoToDataUrl(file, 720, 0.72);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 55_000);

    try {
      const res = await fetch("/api/products/analyze-batch-photo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          imageDataUrl,
          categoryHint: options.categoryHint,
          categories: options.categories,
          role: options.role,
        }),
        signal: controller.signal,
      });

      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        if (res.status === 413) {
          return {
            ok: false,
            errorCode: "IMAGE_TOO_LARGE",
            error: "ไฟล์รูปภาพใหญ่เกินกว่าที่เซิร์ฟเวอร์รองรับ กรุณาลองเลือกรูปขนาดเล็กลง",
          };
        }
        if (res.status === 504) {
          return {
            ok: false,
            errorCode: "TIMEOUT",
            error: "เซิร์ฟเวอร์ใช้เวลาอ่านรูปนานเกินไป กรุณากดลองใหม่อีกครั้ง",
          };
        }
        if (res.status >= 500) {
          return {
            ok: false,
            errorCode: "SERVER_ERROR",
            error:
              "เซิร์ฟเวอร์ AI ขัดข้องชั่วคราว กรุณาตรวจสอบ GEMINI_API_KEY ใน Environment Variables และ Redeploy ใหม่อีกครั้ง",
          };
        }
        return {
          ok: false,
          errorCode: "SERVER_UNAVAILABLE",
          error: `ยังไม่พบบริการ API อ่านรูปบนเซิร์ฟเวอร์นี้ (HTTP ${res.status}) กรุณาตรวจสอบว่า Push โค้ดล่าสุดขึ้น GitHub/Vercel แล้วตั้งค่า Framework Preset เป็น Vite และ Redeploy`,
        };
      }

      const payload = (await res.json()) as {
        ok?: boolean;
        data?: BatchPhotoAiResult;
        error?: string;
        errorCode?: string;
      };

      if (!res.ok || !payload.ok || !payload.data) {
        return {
          ok: false,
          errorCode: payload.errorCode,
          error:
            payload.error ||
            "AI อ่านรูปไม่สำเร็จชั่วคราว กรุณากดลองใหม่หรือคีย์ข้อมูลเอง",
        };
      }

      return { ok: true, data: payload.data };
    } finally {
      window.clearTimeout(timeoutId);
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return {
        ok: false,
        errorCode: "TIMEOUT",
        error: "AI ใช้เวลาอ่านรูปนานเกินไป กรุณากดลองใหม่",
      };
    }
    return {
      ok: false,
      errorCode: "NETWORK_ERROR",
      error: "ไม่สามารถเชื่อมต่อบริการ AI ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่",
    };
  }
}
