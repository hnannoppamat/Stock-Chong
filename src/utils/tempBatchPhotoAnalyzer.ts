import { compressPhotoToDataUrl, uploadPhoto } from "./image";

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

export interface AnalyzeProductPhotoOutcome {
  ok: true;
  imageUrl: string;
  data: AnalyzedProductPhotoData;
}

export interface AnalyzeProductPhotoFailure {
  ok: false;
  imageUrl?: string;
  error: string;
  errorCode?: string;
}

export async function analyzeAndUploadProductPhoto(
  file: File,
  categories: string[],
  idToken: string
): Promise<AnalyzeProductPhotoOutcome | AnalyzeProductPhotoFailure> {
  if (!idToken) {
    return {
      ok: false,
      error: "กรุณาเข้าสู่ระบบร้านค้าก่อนใช้งาน AI วิเคราะห์รูปสินค้า",
      errorCode: "UNAUTHENTICATED",
    };
  }

  let imageDataUrl: string;
  try {
    imageDataUrl = await compressPhotoToDataUrl(file, 1280, 0.86);
  } catch {
    return {
      ok: false,
      error: "ไม่สามารถอ่านไฟล์รูปภาพนี้ได้",
      errorCode: "IMAGE_READ_ERROR",
    };
  }

  const uploadPromise = uploadPhoto(file, {
    folder: "products",
    maxDimension: 800,
    quality: 0.72,
  })
    .then((r) => r.url)
    .catch(() => "");

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 30_000);

  try {
    const [res, uploadedUrl] = await Promise.all([
      fetch("/api/products/analyze-photo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
          "X-Requested-With": "DenewStock",
        },
        body: JSON.stringify({
          imageDataUrl,
          categories: categories.slice(0, 50),
        }),
        signal: controller.signal,
      }),
      uploadPromise,
    ]);

    const json = (await res.json().catch(() => null)) as
      | { ok: true; data: AnalyzedProductPhotoData }
      | { ok?: false; error?: string; errorCode?: string }
      | null;

    if (!res.ok || !json || !json.ok) {
      const errObj = json && !json.ok ? json : null;
      return {
        ok: false,
        imageUrl: uploadedUrl || undefined,
        error:
          (typeof errObj?.error === "string" && errObj.error.trim()) ||
          (res.status === 503
            ? "คีย์ Gemini API ไม่ถูกต้องหรือยังไม่ได้ตั้งค่า กรุณาตรวจสอบ GEMINI_API_KEY ในเมนู Settings > Secrets"
            : "วิเคราะห์รูปสินค้าไม่สำเร็จ กรุณาลองใหม่"),
        errorCode:
          (typeof errObj?.errorCode === "string" && errObj.errorCode.trim()) ||
          (res.status === 503 ? "API_KEY_INVALID" : "UPSTREAM_ERROR"),
      };
    }

    return {
      ok: true,
      imageUrl: uploadedUrl || imageDataUrl,
      data: json.data,
    };
  } catch (err) {
    const uploadedUrl = await uploadPromise;
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      ok: false,
      imageUrl: uploadedUrl || undefined,
      error: isAbort
        ? "วิเคราะห์รูปเกินเวลาที่กำหนด กรุณากดลองใหม่"
        : "ไม่สามารถเชื่อมต่อระบบ AI ได้ กรุณาตรวจสอบอินเทอร์เน็ต",
      errorCode: "NETWORK_ERROR",
    };
  } finally {
    window.clearTimeout(timer);
  }
}
