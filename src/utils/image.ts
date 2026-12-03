const TARGET_MAX_DIMENSION = 1600;
const TARGET_JPEG_QUALITY = 0.85;
const MIN_JPEG_QUALITY = 0.65;
const TARGET_UPLOAD_MAX_BYTES = 500 * 1024; // ~350-500 KB ultra-crisp 1600px JPEG for ImgBB
const TARGET_UPLOAD_MAX_CHARS = 700_000;

const THUMB_FRAGMENT_PREFIX = "#thumb=";

/**
 * Encodes both full high-res ImgBB URL (1600px) and fast medium/thumb URL
 * into a single standard HTTPS URL string using a `#thumb=` fragment.
 * Keeps existing Firebase schema & firestore.rules 100% intact while
 * letting grids load lightweight thumbnails and lightboxes load full 1600px images.
 */
export function encodeDualImageUrl(fullUrl: string, thumbUrl?: string): string {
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
 * Falls back transparently to the plain URL for older images without `#thumb=`.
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
 * Extracts the ultra-crisp 1600px full-resolution URL for zoomable lightbox viewing.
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

function encodeImageSourceToJpegDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  initialQuality: number,
  maxBytes?: number,
  maxChars?: number
): string | null {
  const { width, height } = computeResizedDimensions(
    srcWidth,
    srcHeight,
    maxDimension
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

    // Two-step progressive downscaling for large camera photos (>1.9x target)
    // keeps fine textures & edges razor sharp while staying safe on iOS RAM.
    const maxSrc = Math.max(srcWidth, srcHeight);
    const maxDst = Math.max(width, height);
    if (maxSrc > maxDst * 1.9) {
      const midScale = Math.min(1.5, 2200 / Math.max(1, maxDst));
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

    const minQuality =
      maxChars !== undefined && maxChars <= 160_000 ? 0.48 : MIN_JPEG_QUALITY;
    let quality = initialQuality;
    let output = canvas.toDataURL("image/jpeg", quality);

    // Fine 0.04 quality stepping keeps compressed JPEG crisp within ~350-500KB budget
    while (
      quality > minQuality &&
      ((maxBytes !== undefined && estimateBase64Bytes(output) > maxBytes) ||
        (maxChars !== undefined && output.length > maxChars))
    ) {
      quality = Math.max(minQuality, Number((quality - 0.04).toFixed(2)));
      output = canvas.toDataURL("image/jpeg", quality);
    }

    return output;
  } catch {
    return null;
  } finally {
    // Immediately free iOS Safari canvas backing memory to prevent WebKit tab crashes
    if (stepCanvas) releaseCanvasMemory(stepCanvas);
    releaseCanvasMemory(canvas);
  }
}

function readDataUrlFallback(file: File, maxChars: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
    reader.onload = () => {
      const result = String(reader.result || "");
      if (!result || result.length > maxChars) {
        reject(new Error("ไฟล์รูปภาพมีขนาดใหญ่เกินไป กรุณาเลือกรูปที่เล็กลง"));
        return;
      }
      resolve(result);
    };
    reader.readAsDataURL(file);
  });
}

async function decodeAndCompressFile(
  file: File,
  maxDimension: number,
  initialQuality: number,
  maxBytes?: number,
  maxChars?: number
): Promise<string | null> {
  // Prefer ObjectURL + ImageElement + HTML5 Canvas so aspect ratio & max 1600px are preserved without upscaling
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    const objectUrl = URL.createObjectURL(file);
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
        const timeoutId = window.setTimeout(() => finish(null), 15000);
        img.onerror = () => finish(null);
        img.onload = () => {
          const encoded = encodeImageSourceToJpegDataUrl(
            img,
            img.naturalWidth || img.width,
            img.naturalHeight || img.height,
            maxDimension,
            initialQuality,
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

  // Fallback to createImageBitmap if ObjectURL decode fails
  if (typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      return encodeImageSourceToJpegDataUrl(
        bitmap,
        bitmap.width,
        bitmap.height,
        maxDimension,
        initialQuality,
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

export async function readImageAsDataUrl(
  file: File,
  maxDimension = TARGET_MAX_DIMENSION,
  maxChars = TARGET_UPLOAD_MAX_CHARS
): Promise<string> {
  const safeMaxDim = Math.min(maxDimension, TARGET_MAX_DIMENSION);
  const compressed = await decodeAndCompressFile(
    file,
    safeMaxDim,
    TARGET_JPEG_QUALITY,
    TARGET_UPLOAD_MAX_BYTES,
    maxChars
  );
  if (compressed) return compressed;
  return readDataUrlFallback(file, maxChars);
}

function recompressDataUrl(
  dataUrl: string,
  maxDimension: number,
  maxChars: number
): Promise<string> {
  if (dataUrl.length <= maxChars) return Promise.resolve(dataUrl);
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      img.src = "";
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(""), 10000);
    img.onerror = () => finish("");
    img.onload = () => {
      const encoded = encodeImageSourceToJpegDataUrl(
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        maxDimension,
        0.82,
        undefined,
        maxChars
      );
      finish(encoded || "");
    };
    img.src = dataUrl;
  });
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
  storage: "imgbb_cdn" | "server_storage" | "local_fallback";
}

let cachedExternalCdnReady: boolean | null = null;
let cachedStatusCheckedAt = 0;

async function isPermanentExternalCdnReady(): Promise<boolean> {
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
    // Offline or unreachable
  }
  cachedExternalCdnReady = false;
  cachedStatusCheckedAt = Date.now();
  return false;
}

export async function uploadPhoto(
  file: File,
  options?: {
    folder?: "products" | "colors" | "delivery" | "receipts" | "general";
    maxDimension?: number;
    maxFallbackChars?: number;
  }
): Promise<PhotoUploadResult> {
  const folder = options?.folder || "general";
  const defaultChars =
    folder === "colors"
      ? 72000
      : folder === "products"
        ? 145000
        : 145000;
  const maxFallbackChars = Math.min(
    options?.maxFallbackChars ?? defaultChars,
    folder === "colors" ? 85000 : 155000
  );

  // Resize client-side via HTML5 Canvas to max 1600px (keeping aspect ratio)
  // and JPEG 0.85 (~350-500KB) BEFORE uploading to ImgBB
  const maxDimension = Math.min(
    options?.maxDimension ?? TARGET_MAX_DIMENSION,
    TARGET_MAX_DIMENSION
  );

  const compressedDataUrl = await readImageAsDataUrl(
    file,
    maxDimension,
    TARGET_UPLOAD_MAX_CHARS
  );

  // Upload ONLY the compressed 1600px JPEG to ImgBB (using existing IMGBB_API_KEY on server)
  const useExternalCdn = await isPermanentExternalCdnReady();
  if (useExternalCdn) {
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
          data.storage === "imgbb_cdn" &&
          typeof data.url === "string" &&
          data.url.startsWith("https://")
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
            storage: "imgbb_cdn",
          };
        }
      }
    } catch {
      // Fallback smoothly to permanent compact JPEG data URL
    } finally {
      window.clearTimeout(uploadTimeout);
    }
  }

  // Fit cleanly within Firestore size budget if ImgBB is unavailable
  const compactFallback = await recompressDataUrl(
    compressedDataUrl,
    Math.min(maxDimension, folder === "colors" ? 640 : 880),
    maxFallbackChars
  );
  if (!compactFallback) {
    throw new Error("ไม่สามารถย่อขนาดรูปภาพได้ กรุณาลองใหม่อีกครั้ง");
  }
  return {
    url: compactFallback,
    fullUrl: compactFallback,
    thumbUrl: compactFallback,
    uploadedOnline: true,
    storage: "local_fallback",
  };
}
