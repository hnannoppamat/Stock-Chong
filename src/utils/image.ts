const TARGET_MAX_DIMENSION = 1200;
const TARGET_IMAGE_QUALITY = 0.86;
const MIN_IMAGE_QUALITY = 0.64;
const TARGET_UPLOAD_MAX_BYTES = 280 * 1024; // ~180-280 KB crisp photo for ImgBB & fast iPad loading
const TARGET_UPLOAD_MAX_CHARS = 400_000;

let cachedPreferredMime: "image/webp" | "image/jpeg" | null = null;

function getPreferredOutputMime(): "image/webp" | "image/jpeg" {
  if (cachedPreferredMime) return cachedPreferredMime;
  try {
    const testCanvas = document.createElement("canvas");
    testCanvas.width = 2;
    testCanvas.height = 2;
    const dataUrl = testCanvas.toDataURL("image/webp", 0.85);
    releaseCanvasMemory(testCanvas);
    if (dataUrl.startsWith("data:image/webp")) {
      cachedPreferredMime = "image/webp";
      return cachedPreferredMime;
    }
  } catch {
    // Fallback cleanly to JPEG (e.g. iOS Safari canvas encoder)
  }
  cachedPreferredMime = "image/jpeg";
  return cachedPreferredMime;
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

function encodeImageSourceToDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  initialQuality: number,
  maxBytes?: number,
  maxChars?: number,
  forceJpeg = false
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

    // Two-step progressive downscaling when shrinking large phone/iPad photos (>1.9x)
    // produces noticeably sharper edges & textures without hurting speed or iOS RAM.
    const maxSrc = Math.max(srcWidth, srcHeight);
    const maxDst = Math.max(width, height);
    if (maxSrc > maxDst * 1.9) {
      const midScale = Math.min(1.6, (2000 / Math.max(1, maxDst)));
      const midW = Math.min(srcWidth, Math.max(width + 1, Math.round(width * midScale)));
      const midH = Math.min(srcHeight, Math.max(height + 1, Math.round(height * midScale)));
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

    const mime = forceJpeg ? "image/jpeg" : getPreferredOutputMime();
    const minQuality = maxChars !== undefined && maxChars <= 160_000 ? 0.48 : MIN_IMAGE_QUALITY;
    let quality = initialQuality;
    let output = canvas.toDataURL(mime, quality);

    // Fine 0.04 quality steps preserve crisp product detail while staying lightweight
    while (
      quality > minQuality &&
      ((maxBytes !== undefined && estimateBase64Bytes(output) > maxBytes) ||
        (maxChars !== undefined && output.length > maxChars))
    ) {
      quality = Math.max(minQuality, Number((quality - 0.04).toFixed(2)));
      output = canvas.toDataURL(mime, quality);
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
  // Prefer ObjectURL + ImageElement + HTML5 Canvas so exact aspect ratio & target resolution are respected without upscaling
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
          const encoded = encodeImageSourceToDataUrl(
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
      return encodeImageSourceToDataUrl(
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
    TARGET_IMAGE_QUALITY,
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
      const encoded = encodeImageSourceToDataUrl(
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

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string } | null {
  const parts = dataUrl.split(",");
  if (parts.length !== 2) return null;
  try {
    const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
    const mimeType = mimeMatch?.[1] || "image/jpeg";
    const ext = mimeType === "image/webp" ? "webp" : "jpg";
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { blob: new Blob([bytes], { type: mimeType }), ext };
  } catch {
    return null;
  }
}

export interface PhotoUploadResult {
  url: string;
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
        ? 135000
        : 135000;
  const maxFallbackChars = Math.min(
    options?.maxFallbackChars ?? defaultChars,
    folder === "colors" ? 85000 : 155000
  );

  // Resize client-side via 2-step high-quality HTML5 Canvas (up to 1200px, keeping aspect ratio)
  // and encode at sharp 0.86 quality (~180-280KB) BEFORE uploading to ImgBB
  const maxDimension = Math.min(
    options?.maxDimension ?? TARGET_MAX_DIMENSION,
    TARGET_MAX_DIMENSION
  );

  const compressedDataUrl = await readImageAsDataUrl(
    file,
    maxDimension,
    TARGET_UPLOAD_MAX_CHARS
  );

  // Upload ONLY the optimized crisp image to ImgBB (using existing IMGBB_API_KEY on server)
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
    }, 15_000);

    try {
      const converted = dataUrlToBlob(compressedDataUrl);
      let response: Response;

      if (converted) {
        const formData = new FormData();
        formData.append(
          "photo",
          converted.blob,
          `upload-${Date.now()}.${converted.ext}`
        );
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
          storage?: "imgbb_cdn" | "server_storage";
        };
        if (
          data.ok &&
          data.storage === "imgbb_cdn" &&
          typeof data.url === "string" &&
          data.url.startsWith("https://")
        ) {
          return {
            url: data.url,
            uploadedOnline: true,
            storage: "imgbb_cdn",
          };
        }
      }
    } catch {
      // Fallback smoothly to permanent compact data URL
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
    uploadedOnline: true,
    storage: "local_fallback",
  };
}
