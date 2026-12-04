const TARGET_MAX_DIMENSION = 900;
const TARGET_JPEG_QUALITY = 0.8;
const MIN_JPEG_QUALITY = 0.6;
const TARGET_UPLOAD_MAX_BYTES = 165 * 1024;
const TARGET_UPLOAD_MAX_CHARS = 230_000;

const THUMB_FRAGMENT_PREFIX = "#thumb=";

/**
 * Reads client-side ImgBB API key from Vite environment (`VITE_IMGBB_API_KEY`).
 * Allows direct browser-to-ImgBB uploads without needing any backend proxy.
 */
function getClientImgbbApiKey(): string {
  try {
    const env = import.meta.env as Record<string, string | undefined>;
    return (env.VITE_IMGBB_API_KEY || "").trim();
  } catch {
    return "";
  }
}

/**
 * Strictly validates image URLs before saving to Firestore.
 * Blocks Base64 `data:image/` payloads so Firestore documents stay small and fast.
 */
export function sanitizeFirestoreImageUrl(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 4000) return undefined;
  if (trimmed.startsWith("data:")) return undefined;
  if (trimmed.startsWith("https://") || trimmed.startsWith("/api/photos/")) {
    return trimmed;
  }
  return undefined;
}

/**
 * Encodes both full ImgBB URL (900px JPEG @ 80%) and fast medium/thumb URL
 * into a single standard HTTPS URL string using a `#thumb=` fragment.
 */
function encodeDualImageUrl(fullUrl: string, thumbUrl?: string): string {
  const cleanFull = fullUrl.trim().split("#")[0] || "";
  if (!cleanFull) return "";
  const cleanThumb = thumbUrl ? thumbUrl.trim().split("#")[0] : "";
  if (
    cleanThumb &&
    cleanThumb !== cleanFull &&
    cleanThumb.startsWith("https://")
  ) {
    return `${cleanFull}${THUMB_FRAGMENT_PREFIX}${encodeURIComponent(cleanThumb)}`;
  }
  return cleanFull;
}

/**
 * Extracts the fast lightweight thumbnail/medium URL for product grids & tables.
 */
export function getThumbnailImageUrl(rawUrl?: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const hashIdx = trimmed.indexOf(THUMB_FRAGMENT_PREFIX);
  if (hashIdx >= 0) {
    const encoded = trimmed.slice(hashIdx + THUMB_FRAGMENT_PREFIX.length);
    try {
      const decoded = decodeURIComponent(encoded).trim();
      if (decoded.startsWith("https://")) return decoded;
    } catch {
      // Ignore malformed fragment and fall back to base URL
    }
    return trimmed.slice(0, hashIdx);
  }
  return trimmed;
}

/**
 * Extracts the full-resolution URL for zoomable lightbox viewing.
 */
export function getFullResImageUrl(rawUrl?: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const hashIdx = trimmed.indexOf(THUMB_FRAGMENT_PREFIX);
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

function releaseCanvasMemory(canvas: HTMLCanvasElement): void {
  try {
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx?.clearRect(0, 0, 1, 1);
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore cleanup failures
  }
}

function computeResizedDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number
): { width: number; height: number } {
  let width = Math.max(1, srcWidth);
  let height = Math.max(1, srcHeight);
  if (width > maxDimension || height > maxDimension) {
    const scale = maxDimension / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  return { width, height };
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return dataUrl.length;
  return Math.ceil(((dataUrl.length - commaIdx - 1) * 3) / 4);
}

function renderSourceAtDimension(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  targetMaxDim: number,
  initialQuality: number,
  minQuality: number,
  maxBytes?: number,
  maxChars?: number
): string | null {
  const { width, height } = computeResizedDimensions(
    srcWidth,
    srcHeight,
    targetMaxDim
  );

  const canvas = document.createElement("canvas");
  let stepCanvas: HTMLCanvasElement | null = null;
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // Two-step downscaling for large camera photos (>1.9x target) keeps edges crisp
    // while avoiding large iOS WebKit backing-store memory spikes.
    const maxSrc = Math.max(srcWidth, srcHeight);
    const maxDst = Math.max(width, height);
    if (maxSrc > maxDst * 1.9) {
      const midScale = Math.min(1.5, 1400 / Math.max(1, maxDst));
      const midW = Math.min(
        srcWidth,
        Math.max(width + 1, Math.round(width * midScale))
      );
      const midH = Math.min(
        srcHeight,
        Math.max(height + 1, Math.round(height * midScale))
      );
      stepCanvas = document.createElement("canvas");
      stepCanvas.width = midW;
      stepCanvas.height = midH;
      const stepCtx = stepCanvas.getContext("2d");
      if (stepCtx) {
        stepCtx.fillStyle = "#ffffff";
        stepCtx.fillRect(0, 0, midW, midH);
        stepCtx.imageSmoothingEnabled = true;
        stepCtx.imageSmoothingQuality = "high";
        stepCtx.drawImage(source, 0, 0, midW, midH);
        ctx.drawImage(stepCanvas, 0, 0, width, height);
      } else {
        ctx.drawImage(source, 0, 0, width, height);
      }
    } else {
      ctx.drawImage(source, 0, 0, width, height);
    }

    let quality = initialQuality;
    let output = canvas.toDataURL("image/jpeg", quality);

    while (
      quality > minQuality &&
      ((maxBytes !== undefined && estimateBase64Bytes(output) > maxBytes) ||
        (maxChars !== undefined && output.length > maxChars))
    ) {
      quality = Math.max(minQuality, Number((quality - 0.05).toFixed(2)));
      output = canvas.toDataURL("image/jpeg", quality);
    }

    return output;
  } catch {
    return null;
  } finally {
    if (stepCanvas) releaseCanvasMemory(stepCanvas);
    releaseCanvasMemory(canvas);
  }
}

async function isHeicOrHeifBlob(file: Blob): Promise<boolean> {
  const mime = (file.type || "").toLowerCase();
  if (
    mime === "image/heic" ||
    mime === "image/heif" ||
    mime === "image/heic-sequence" ||
    mime === "image/heif-sequence"
  ) {
    return true;
  }
  const fileName = "name" in file && typeof file.name === "string"
    ? file.name.toLowerCase()
    : "";
  if (fileName.endsWith(".heic") || fileName.endsWith(".heif")) {
    return true;
  }
  // Inspect ISO BMFF header (`ftypheic`, `ftypheix`, `ftypmif1`, etc.) when iOS omits MIME type
  try {
    const headerBuf = await file.slice(0, 16).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    if (bytes.length >= 12) {
      const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
      if (
        boxType === "ftyp" &&
        (brand.startsWith("hei") ||
          brand.startsWith("hev") ||
          brand === "mif1" ||
          brand === "msf1")
      ) {
        return true;
      }
    }
  } catch {
    // Ignore header inspection errors
  }
  return false;
}

async function convertHeicToJpegBlob(file: Blob): Promise<Blob | null> {
  try {
    const mod = await import("heic2any");
    const heic2any = mod.default;
    const converted = await heic2any({
      blob: file,
      toType: "image/jpeg",
      quality: TARGET_JPEG_QUALITY,
    });
    const resultBlob = Array.isArray(converted) ? converted[0] : converted;
    return resultBlob instanceof Blob ? resultBlob : null;
  } catch {
    return null;
  }
}

async function decodeAndCompressBlob(
  blob: Blob,
  maxDimension: number,
  initialQuality: number,
  maxBytes?: number,
  maxChars?: number
): Promise<string | null> {
  // Prefer ObjectURL + ImageElement + HTML5 Canvas (auto-applies EXIF orientation on modern iOS Safari)
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const decoded = await new Promise<string | null>((resolve) => {
        const img = new Image();
        let settled = false;
        const finish = (val: string | null) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          img.onload = null;
          img.onerror = null;
          img.src = "";
          resolve(val);
        };
        const timeoutId = window.setTimeout(() => finish(null), 15_000);
        img.onerror = () => finish(null);
        img.onload = () => {
          const encoded = renderSourceAtDimension(
            img,
            img.naturalWidth || img.width,
            img.naturalHeight || img.height,
            maxDimension,
            initialQuality,
            MIN_JPEG_QUALITY,
            maxBytes,
            maxChars
          );
          finish(encoded);
        };
        img.src = objectUrl;
      });
      if (decoded) return decoded;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  // Fallback to createImageBitmap
  if (typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob);
      return renderSourceAtDimension(
        bitmap,
        bitmap.width,
        bitmap.height,
        maxDimension,
        initialQuality,
        MIN_JPEG_QUALITY,
        maxBytes,
        maxChars
      );
    } catch {
      return null;
    } finally {
      try {
        bitmap?.close();
      } catch {
        // ignore
      }
    }
  }

  return null;
}

/**
 * Converts iPhone HEIC/HEIF or any image file to an optimized JPEG data URL
 * (max width/height 900px preserving aspect ratio, quality 80%) ready for ImgBB upload.
 */
async function prepareJpegForUpload(
  file: File,
  maxDimension = TARGET_MAX_DIMENSION,
  quality = TARGET_JPEG_QUALITY
): Promise<string> {
  const safeMaxDim = Math.min(maxDimension, TARGET_MAX_DIMENSION);
  const safeQuality = Math.min(0.92, Math.max(MIN_JPEG_QUALITY, quality));
  const heicDetected = await isHeicOrHeifBlob(file);

  // Try native browser decode first (iOS Safari decodes HEIC directly onto Canvas -> JPEG)
  const nativeEncoded = await decodeAndCompressBlob(
    file,
    safeMaxDim,
    safeQuality,
    TARGET_UPLOAD_MAX_BYTES,
    TARGET_UPLOAD_MAX_CHARS
  );
  if (nativeEncoded) return nativeEncoded;

  // If native decode failed (e.g. HEIC on non-Safari browsers or unsupported HEIF profile),
  // convert HEIC -> JPEG via lazy-loaded heic2any, then resize to max 900px at 80% quality.
  if (heicDetected || !file.type || file.type.startsWith("image/")) {
    const convertedJpegBlob = await convertHeicToJpegBlob(file);
    if (convertedJpegBlob) {
      const reEncoded = await decodeAndCompressBlob(
        convertedJpegBlob,
        safeMaxDim,
        safeQuality,
        TARGET_UPLOAD_MAX_BYTES,
        TARGET_UPLOAD_MAX_CHARS
      );
      if (reEncoded) return reEncoded;
    }
  }

  throw new Error(
    heicDetected
      ? "ไม่สามารถแปลงไฟล์รูปภาพ HEIC จาก iPhone ได้ กรุณาลองเลือกรูปใหม่อีกครั้ง"
      : "ไม่สามารถอ่านหรือย่อขนาดไฟล์รูปภาพได้ กรุณาเลือกไฟล์รูปภาพที่รองรับ (JPG, PNG, HEIC, WebP)"
  );
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const parts = dataUrl.split(",");
  if (parts.length !== 2) return null;
  try {
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: "image/jpeg" });
  } catch {
    return null;
  }
}

export interface PhotoUploadResult {
  url: string;
  fullUrl?: string;
  thumbUrl?: string;
  uploadedOnline: boolean;
  storage: "imgbb_cdn" | "server_storage";
  missingApiKey?: boolean;
  warningMessage?: string;
}

let cachedExternalCdnReady: boolean | null = null;
let cachedStatusCheckedAt = 0;

async function isServerImgbbRelayReady(): Promise<boolean> {
  if (cachedExternalCdnReady === true) return true;
  if (
    cachedExternalCdnReady === false &&
    Date.now() - cachedStatusCheckedAt < 30_000
  ) {
    return false;
  }
  try {
    const res = await fetch("/api/photos/status", {
      method: "GET",
      cache: "no-store",
    });
    if (res.ok) {
      const data = (await res.json()) as { provider?: string };
      cachedExternalCdnReady = data.provider === "imgbb_cdn";
      cachedStatusCheckedAt = Date.now();
      return cachedExternalCdnReady;
    }
  } catch {
    // Offline or static hosting
  }
  cachedExternalCdnReady = false;
  cachedStatusCheckedAt = Date.now();
  return false;
}

async function uploadDirectlyToImgbb(
  compressedDataUrl: string,
  folder: string,
  apiKey: string
): Promise<{ fullUrl: string; thumbUrl: string } | null> {
  const base64Body = compressedDataUrl.includes(",")
    ? compressedDataUrl.split(",")[1] || ""
    : compressedDataUrl;
  if (!base64Body) return null;

  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const uploadTimeout = window.setTimeout(() => {
    try {
      controller?.abort();
    } catch {
      // ignore
    }
  }, 18_000);

  try {
    const formData = new FormData();
    formData.append("image", base64Body);
    formData.append("name", `${folder}-${Date.now()}`);

    const response = await fetch(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        body: formData,
        signal: controller?.signal,
      }
    );

    if (!response.ok) return null;

    const json = (await response.json()) as {
      success?: boolean;
      data?: {
        url?: string;
        display_url?: string;
        medium?: { url?: string };
        thumb?: { url?: string };
      };
    };

    const fullUrl = json.data?.url || json.data?.display_url;
    if (typeof fullUrl === "string" && fullUrl.startsWith("https://")) {
      const candidateThumb =
        json.data?.medium?.url || json.data?.thumb?.url || fullUrl;
      const thumbUrl =
        typeof candidateThumb === "string" &&
        candidateThumb.startsWith("https://")
          ? candidateThumb
          : fullUrl;
      return { fullUrl, thumbUrl };
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(uploadTimeout);
  }
}

export async function uploadPhoto(
  file: File,
  options?: {
    folder?: "products" | "colors" | "delivery" | "receipts" | "general";
    maxDimension?: number;
    quality?: number;
    maxFallbackChars?: number;
  }
): Promise<PhotoUploadResult> {
  const folder = options?.folder || "general";

  // 1. Always convert HEIC/HEIF -> JPEG and resize client-side to max 900px at 80% quality
  // BEFORE uploading to ImgBB (~100-150 KB) so uploads on mobile & iPhone/iPad stay fast and crisp.
  const maxDimension = Math.min(
    options?.maxDimension ?? TARGET_MAX_DIMENSION,
    TARGET_MAX_DIMENSION
  );
  const quality = options?.quality ?? TARGET_JPEG_QUALITY;
  const compressedDataUrl = await prepareJpegForUpload(file, maxDimension, quality);

  let imgbbConfigured = false;
  let imgbbUploadFailed = false;

  // 2. Direct client-side ImgBB upload using VITE_IMGBB_API_KEY
  const clientApiKey = getClientImgbbApiKey();
  if (clientApiKey) {
    imgbbConfigured = true;
    const directResult = await uploadDirectlyToImgbb(
      compressedDataUrl,
      folder,
      clientApiKey
    );
    if (directResult) {
      return {
        url: encodeDualImageUrl(directResult.fullUrl, directResult.thumbUrl),
        fullUrl: directResult.fullUrl,
        thumbUrl: directResult.thumbUrl,
        uploadedOnline: true,
        storage: "imgbb_cdn",
      };
    }
    imgbbUploadFailed = true;
  }

  // 3. Server-side ImgBB relay using IMGBB_API_KEY
  const useServerRelay = await isServerImgbbRelayReady();
  if (useServerRelay) {
    imgbbConfigured = true;
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const uploadTimeout = window.setTimeout(() => {
      try {
        controller?.abort();
      } catch {
        // ignore
      }
    }, 18_000);

    try {
      const blob = dataUrlToBlob(compressedDataUrl);
      let response: Response;

      if (blob) {
        const formData = new FormData();
        formData.append("photo", blob, `upload-${Date.now()}.jpg`);
        formData.append("folder", folder);
        response = await fetch("/api/upload-photo", {
          method: "POST",
          body: formData,
          signal: controller?.signal,
        });
      } else {
        response = await fetch("/api/upload-photo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dataUrl: compressedDataUrl,
            folder,
          }),
          signal: controller?.signal,
        });
      }

      if (response.ok) {
        const data = (await response.json()) as {
          ok?: boolean;
          url?: string;
          thumbUrl?: string;
          storage?: "imgbb_cdn" | "server_storage";
        };
        if (
          data.ok &&
          typeof data.url === "string" &&
          (data.url.startsWith("https://") || data.url.startsWith("/api/photos/"))
        ) {
          const fullUrl = data.url;
          const thumbUrl =
            typeof data.thumbUrl === "string" &&
            data.thumbUrl.startsWith("https://")
              ? data.thumbUrl
              : fullUrl;
          return {
            url: encodeDualImageUrl(fullUrl, thumbUrl),
            fullUrl,
            thumbUrl,
            uploadedOnline: true,
            storage: data.storage === "imgbb_cdn" ? "imgbb_cdn" : "server_storage",
          };
        }
      }
      imgbbUploadFailed = true;
    } catch {
      imgbbUploadFailed = true;
    } finally {
      window.clearTimeout(uploadTimeout);
    }
  }

  // Never store large Base64 images directly in Firestore.
  if (!imgbbConfigured) {
    throw new Error(
      "ยังไม่ได้ตั้งค่า ImgBB API Key (VITE_IMGBB_API_KEY หรือ IMGBB_API_KEY) — ระบบงดเก็บรูป Base64 ลงฐานข้อมูลเพื่อความเร็ว กรุณาตั้งค่า ImgBB ก่อนอัปโหลดรูป"
    );
  }
  throw new Error(
    imgbbUploadFailed
      ? "อัปโหลดรูปขึ้น ImgBB ไม่สำเร็จชั่วคราว กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง"
      : "ไม่สามารถอัปโหลดรูปภาพได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง"
  );
}
