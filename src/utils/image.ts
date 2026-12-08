const TARGET_MAX_DIMENSION = 800;
const TARGET_JPEG_QUALITY = 0.7;

const THUMB_FRAGMENT_PREFIX = "#thumb=";

const MAX_LOCAL_BLOB_PREVIEWS = 40;
const localBlobPreviewMap = new Map<string, string>();
const localBlobRefCounts = new Map<string, number>();

const MAX_LOADED_URL_CACHE = 600;
const loadedImageUrlSet = new Set<string>();

/**
 * Registers an already-compressed uploaded Blob as an instant in-memory `blob:` preview URL
 * so newly uploaded photos render in 0ms without re-downloading from the CDN.
 */
function registerLocalBlobPreview(
  blob: Blob,
  keys: (string | undefined)[]
): void {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return;
  }
  const cleanKeys = Array.from(
    new Set(
      keys
        .map((k) => (typeof k === "string" ? k.trim() : ""))
        .filter((k) => k.length > 0)
    )
  );
  if (cleanKeys.length === 0) return;

  try {
    const objectUrl = URL.createObjectURL(blob);
    for (const key of cleanKeys) {
      const prev = localBlobPreviewMap.get(key);
      if (prev && prev !== objectUrl) {
        const nextCount = (localBlobRefCounts.get(prev) || 1) - 1;
        if (nextCount <= 0) {
          localBlobRefCounts.delete(prev);
          try {
            URL.revokeObjectURL(prev);
          } catch {
            // ignore
          }
        } else {
          localBlobRefCounts.set(prev, nextCount);
        }
      }
      localBlobPreviewMap.delete(key);
      localBlobPreviewMap.set(key, objectUrl);
      localBlobRefCounts.set(
        objectUrl,
        (localBlobRefCounts.get(objectUrl) || 0) + 1
      );
      markImageUrlLoaded(objectUrl);
    }

    while (localBlobPreviewMap.size > MAX_LOCAL_BLOB_PREVIEWS) {
      const oldestKey = localBlobPreviewMap.keys().next().value;
      if (!oldestKey) break;
      const oldBlobUrl = localBlobPreviewMap.get(oldestKey);
      localBlobPreviewMap.delete(oldestKey);
      if (oldBlobUrl) {
        const nextCount = (localBlobRefCounts.get(oldBlobUrl) || 1) - 1;
        if (nextCount <= 0) {
          localBlobRefCounts.delete(oldBlobUrl);
          try {
            URL.revokeObjectURL(oldBlobUrl);
          } catch {
            // ignore
          }
        } else {
          localBlobRefCounts.set(oldBlobUrl, nextCount);
        }
      }
    }
  } catch {
    // ignore object URL quota issues
  }
}

export function getLocalBlobPreviewUrl(rawUrl?: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const direct = localBlobPreviewMap.get(trimmed);
  if (direct) return direct;
  const full = getFullResImageUrl(trimmed);
  if (full) {
    const hitFull = localBlobPreviewMap.get(full);
    if (hitFull) return hitFull;
  }
  const thumb = getThumbnailImageUrl(trimmed);
  if (thumb) {
    const hitThumb = localBlobPreviewMap.get(thumb);
    if (hitThumb) return hitThumb;
  }
  return "";
}

export function markImageUrlLoaded(url?: string): void {
  if (!url) return;
  if (loadedImageUrlSet.has(url)) return;
  if (loadedImageUrlSet.size >= MAX_LOADED_URL_CACHE) {
    const first = loadedImageUrlSet.values().next().value;
    if (first) loadedImageUrlSet.delete(first);
  }
  loadedImageUrlSet.add(url);
}

export function hasImageUrlLoaded(url?: string): boolean {
  if (!url) return false;
  return loadedImageUrlSet.has(url);
}

const DEFAULT_CLOUDINARY_CLOUD_NAME = "zp2fadjt";
const DEFAULT_CLOUDINARY_UPLOAD_PRESET = "Stock_chong";

/**
 * Reads Cloudinary Unsigned Upload configuration from Vite environment.
 * Uses only public `VITE_CLOUDINARY_CLOUD_NAME` and `VITE_CLOUDINARY_UPLOAD_PRESET` (no API Secret),
 * with automatic fallback defaults so production uploads work seamlessly.
 */
function getCloudinaryConfig(): { cloudName: string; uploadPreset: string } {
  try {
    const env = import.meta.env as Record<string, string | undefined>;
    return {
      cloudName:
        (env.VITE_CLOUDINARY_CLOUD_NAME || "").trim() ||
        DEFAULT_CLOUDINARY_CLOUD_NAME,
      uploadPreset:
        (env.VITE_CLOUDINARY_UPLOAD_PRESET || "").trim() ||
        DEFAULT_CLOUDINARY_UPLOAD_PRESET,
    };
  } catch {
    return {
      cloudName: DEFAULT_CLOUDINARY_CLOUD_NAME,
      uploadPreset: DEFAULT_CLOUDINARY_UPLOAD_PRESET,
    };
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
 * Builds a fast Cloudinary thumbnail delivery URL (400px, auto format/quality)
 * while preserving legacy ImgBB (`i.ibb.co`) `#thumb=` URLs intact.
 */
function buildCloudinaryThumbUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() !== "res.cloudinary.com") return url;
    const marker = "/image/upload/";
    const idx = parsed.pathname.indexOf(marker);
    if (idx < 0) return url;
    const afterMarker = parsed.pathname.slice(idx + marker.length);
    // Avoid double-inserting transformations if already transformed
    if (/^(?:[a-z]{1,3}_[^/]+,?)+(\/|$)/.test(afterMarker)) {
      return url;
    }
    const prefix = parsed.pathname.slice(0, idx + marker.length);
    parsed.pathname = `${prefix}f_auto,q_auto,w_400,c_limit/${afterMarker}`;
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * Extracts the fast lightweight thumbnail/medium URL for product grids & tables.
 * Supports both new Cloudinary URLs and legacy ImgBB (`i.ibb.co`) URLs.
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
  if (trimmed.startsWith("https://res.cloudinary.com/")) {
    return buildCloudinaryThumbUrl(trimmed);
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

const PROXYABLE_IMAGE_HOSTS = new Set([
  "res.cloudinary.com",
  "i.ibb.co",
  "ibb.co",
  "image.ibb.co",
  "firebasestorage.googleapis.com",
  "storage.googleapis.com",
  "lh3.googleusercontent.com",
]);

const PROXY_PREF_SESSION_KEY = "denew_prefer_image_proxy";
let directCdnFailureCount = 0;
let preferProxiedImagesState = false;
const proxyPrefListeners = new Set<() => void>();

try {
  if (
    typeof window !== "undefined" &&
    window.sessionStorage.getItem(PROXY_PREF_SESSION_KEY) === "1"
  ) {
    preferProxiedImagesState = true;
  }
} catch {
  // ignore restricted storage
}

/**
 * Returns a same-origin `/api/image-proxy?url=...` URL for allowed external CDN images
 * so iPad/iPhone Safari still displays photos when direct CDN access is blocked or stalled
 * by iCloud Private Relay, Safari content blockers, or ISP routing.
 */
export function getProxiedImageUrl(rawUrl?: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const clean = rawUrl.trim().split("#")[0] || "";
  if (!clean.startsWith("https://")) return "";
  try {
    const parsed = new URL(clean);
    if (!PROXYABLE_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return "";
    }
    return `/api/image-proxy?url=${encodeURIComponent(clean)}`;
  } catch {
    return "";
  }
}

export function shouldPreferProxiedImages(): boolean {
  return preferProxiedImagesState;
}

export function reportDirectCdnImageFailure(): void {
  directCdnFailureCount += 1;
  if (!preferProxiedImagesState && directCdnFailureCount >= 2) {
    preferProxiedImagesState = true;
    try {
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(PROXY_PREF_SESSION_KEY, "1");
      }
    } catch {
      // ignore
    }
    proxyPrefListeners.forEach((listener) => {
      try {
        listener();
      } catch {
        // ignore
      }
    });
  }
}

export function subscribeProxyPreference(listener: () => void): () => void {
  proxyPrefListeners.add(listener);
  return () => {
    proxyPrefListeners.delete(listener);
  };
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

function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob | null> {
  if (typeof canvas.toBlob === "function") {
    return new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
      } catch {
        resolve(null);
      }
    });
  }
  try {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const parts = dataUrl.split(",");
    if (parts.length !== 2) return Promise.resolve(null);
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return Promise.resolve(new Blob([bytes], { type: "image/jpeg" }));
  } catch {
    return Promise.resolve(null);
  }
}

async function renderSourceAtDimension(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  targetMaxDim: number,
  quality: number
): Promise<Blob | null> {
  const { width, height } = computeResizedDimensions(
    srcWidth,
    srcHeight,
    targetMaxDim
  );

  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);

    return await canvasToJpegBlob(canvas, quality);
  } catch {
    return null;
  } finally {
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
  const fileName =
    "name" in file && typeof file.name === "string"
      ? file.name.toLowerCase()
      : "";
  if (fileName.endsWith(".heic") || fileName.endsWith(".heif")) {
    return true;
  }
  try {
    const headerBuf = await file.slice(0, 16).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    if (bytes.length >= 12) {
      const boxType = String.fromCharCode(
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7]
      );
      const brand = String.fromCharCode(
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11]
      ).toLowerCase();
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
  quality: number
): Promise<Blob | null> {
  // Prefer ObjectURL + ImageElement + HTML5 Canvas (auto-applies EXIF orientation on modern iOS Safari)
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const decoded = await new Promise<Blob | null>((resolve) => {
        const img = new Image();
        let settled = false;
        const finish = (val: Blob | null) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          img.onload = null;
          img.onerror = null;
          img.src = "";
          resolve(val);
        };
        const timeoutId = window.setTimeout(() => finish(null), 12_000);
        img.onerror = () => finish(null);
        img.onload = () => {
          void renderSourceAtDimension(
            img,
            img.naturalWidth || img.width,
            img.naturalHeight || img.height,
            maxDimension,
            quality
          ).then(finish, () => finish(null));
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
      return await renderSourceAtDimension(
        bitmap,
        bitmap.width,
        bitmap.height,
        maxDimension,
        quality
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
 * Resizes any selected image (including iPhone HEIC/HEIF) so the longest side is <= 800px
 * preserving aspect ratio, and compresses it to JPEG quality 0.7 (70%) before upload.
 */
async function prepareJpegForUpload(
  file: File,
  maxDimension = TARGET_MAX_DIMENSION,
  quality = TARGET_JPEG_QUALITY,
  allowHighRes = false
): Promise<Blob> {
  const cap = allowHighRes ? 2400 : TARGET_MAX_DIMENSION;
  const safeMaxDim = Math.min(Math.max(320, maxDimension), cap);
  const safeQuality = Math.min(0.95, Math.max(0.4, quality));
  const heicDetected = await isHeicOrHeifBlob(file);

  // Try native browser decode first (iOS Safari decodes HEIC directly onto Canvas -> JPEG)
  const nativeEncoded = await decodeAndCompressBlob(
    file,
    safeMaxDim,
    safeQuality
  );
  if (nativeEncoded) return nativeEncoded;

  // If native decode failed (e.g. HEIC on non-Safari browsers), convert HEIC -> JPEG via heic2any
  if (heicDetected || !file.type || file.type.startsWith("image/")) {
    const convertedJpegBlob = await convertHeicToJpegBlob(file);
    if (convertedJpegBlob) {
      const reEncoded = await decodeAndCompressBlob(
        convertedJpegBlob,
        safeMaxDim,
        safeQuality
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

export type PhotoUploadStage = "compressing" | "uploading";

export interface PhotoUploadResult {
  url: string;
  fullUrl?: string;
  thumbUrl?: string;
  uploadedOnline: boolean;
  storage: "cloudinary";
  warningMessage?: string;
}

async function uploadToCloudinaryUnsigned(
  compressedBlob: Blob,
  folder: string,
  cloudName: string,
  uploadPreset: string
): Promise<string> {
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    cloudName
  )}/image/upload`;

  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const uploadTimeout = window.setTimeout(() => {
    try {
      controller?.abort();
    } catch {
      // ignore
    }
  }, 20_000);

  try {
    const filename = `${folder}-${Date.now()}.jpg`;
    const formData = new FormData();
    formData.append("file", compressedBlob, filename);
    formData.append("upload_preset", uploadPreset);

    const response = await fetch(endpoint, {
      method: "POST",
      body: formData,
      signal: controller?.signal,
    });

    let json: {
      secure_url?: string;
      url?: string;
      error?: { message?: string };
    } | null = null;
    try {
      json = (await response.json()) as {
        secure_url?: string;
        url?: string;
        error?: { message?: string };
      };
    } catch {
      json = null;
    }

    if (!response.ok) {
      const cloudErr = json?.error?.message?.trim();
      throw new Error(
        cloudErr
          ? `อัปโหลดรูปขึ้น Cloudinary ไม่สำเร็จ: ${cloudErr}`
          : `อัปโหลดรูปขึ้น Cloudinary ไม่สำเร็จ (HTTP ${response.status})`
      );
    }

    const secureUrl =
      typeof json?.secure_url === "string" ? json.secure_url.trim() : "";
    if (!secureUrl || !secureUrl.startsWith("https://")) {
      throw new Error(
        "Cloudinary ไม่ได้ส่งลิงก์รูปภาพ (secure_url) กลับมา กรุณาลองใหม่อีกครั้ง"
      );
    }

    return secureUrl;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(
        "อัปโหลดรูปขึ้น Cloudinary ใช้เวลานานเกินกำหนด กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง"
      );
    }
    if (err instanceof Error && err.message) {
      if (err.message.includes("Cloudinary")) {
        throw err;
      }
      throw new Error(
        `เชื่อมต่อ Cloudinary ไม่สำเร็จ (${err.message}) กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง`
      );
    }
    throw new Error(
      "อัปโหลดรูปขึ้น Cloudinary ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง"
    );
  } finally {
    window.clearTimeout(uploadTimeout);
  }
}

export async function compressPhotoToDataUrl(
  file: File,
  maxDimension = TARGET_MAX_DIMENSION,
  quality = TARGET_JPEG_QUALITY
): Promise<string> {
  const allowHighRes = maxDimension > TARGET_MAX_DIMENSION;
  const blob = await prepareJpegForUpload(
    file,
    maxDimension,
    quality,
    allowHighRes
  );
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (
        typeof reader.result === "string" &&
        reader.result.startsWith("data:")
      ) {
        resolve(reader.result);
      } else {
        reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
      }
    };
    reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
    reader.readAsDataURL(blob);
  });
}

export async function uploadPhoto(
  file: File,
  options?: {
    folder?: "products" | "colors" | "delivery" | "receipts" | "general";
    maxDimension?: number;
    quality?: number;
    maxFallbackChars?: number;
    onStageChange?: (stage: PhotoUploadStage) => void;
  }
): Promise<PhotoUploadResult> {
  const folder = options?.folder || "general";
  const { cloudName, uploadPreset } = getCloudinaryConfig();

  if (!cloudName || !uploadPreset) {
    const missing: string[] = [];
    if (!cloudName) missing.push("VITE_CLOUDINARY_CLOUD_NAME");
    if (!uploadPreset) missing.push("VITE_CLOUDINARY_UPLOAD_PRESET");
    throw new Error(
      `ยังไม่ได้ตั้งค่า Cloudinary (${missing.join(", ")}) กรุณาตั้งค่าตัวแปรสภาพแวดล้อมให้ครบก่อนอัปโหลดรูปภาพ`
    );
  }

  // 1. Client-side resize (longest side <= 800px, preserving aspect ratio) & JPEG quality 0.7 (70%)
  options?.onStageChange?.("compressing");
  const maxDimension = Math.min(
    options?.maxDimension ?? TARGET_MAX_DIMENSION,
    TARGET_MAX_DIMENSION
  );
  const quality = options?.quality ?? TARGET_JPEG_QUALITY;
  const compressedBlob = await prepareJpegForUpload(file, maxDimension, quality);

  // 2. Direct Cloudinary Unsigned Upload (no API secret)
  options?.onStageChange?.("uploading");
  const secureUrl = await uploadToCloudinaryUnsigned(
    compressedBlob,
    folder,
    cloudName,
    uploadPreset
  );

  const thumbUrl = buildCloudinaryThumbUrl(secureUrl);
  registerLocalBlobPreview(compressedBlob, [secureUrl, thumbUrl]);

  return {
    url: secureUrl,
    fullUrl: secureUrl,
    thumbUrl,
    uploadedOnline: true,
    storage: "cloudinary",
  };
}
