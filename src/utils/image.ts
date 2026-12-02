const TARGET_MAX_DIMENSION = 800;
const TARGET_JPEG_QUALITY = 0.75;
const TARGET_UPLOAD_MAX_BYTES = 200 * 1024; // ~200 KB max compressed JPEG for ImgBB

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
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);

    let quality = initialQuality;
    let output = canvas.toDataURL("image/jpeg", quality);

    // Keep compressed JPEG cleanly within target size budget (100-200KB) if a very detailed image exceeds it
    while (
      quality > 0.3 &&
      ((maxBytes !== undefined && estimateBase64Bytes(output) > maxBytes) ||
        (maxChars !== undefined && output.length > maxChars))
    ) {
      quality = Math.max(0.3, Number((quality - 0.1).toFixed(2)));
      output = canvas.toDataURL("image/jpeg", quality);
    }

    return output;
  } catch {
    return null;
  } finally {
    // Immediately free iOS Safari canvas backing memory to prevent WebKit tab crashes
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
  // Prefer ObjectURL + ImageElement + HTML5 Canvas so exact aspect ratio & max 800px are respected without upscaling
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
  maxChars = 280000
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
        TARGET_JPEG_QUALITY,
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
      ? 42000
      : folder === "products"
        ? 85000
        : 90000;
  const maxFallbackChars = Math.min(
    options?.maxFallbackChars ?? defaultChars,
    folder === "colors" ? 65000 : 120000
  );

  // Always resize client-side via HTML5 Canvas to max 800px (keeping aspect ratio)
  // and compress to JPEG 0.75 (~100-200KB) BEFORE uploading to ImgBB
  const maxDimension = Math.min(
    options?.maxDimension ?? TARGET_MAX_DIMENSION,
    TARGET_MAX_DIMENSION
  );

  const compressedDataUrl = await readImageAsDataUrl(
    file,
    maxDimension,
    280000
  );

  // Upload ONLY the compressed JPEG to ImgBB (using existing IMGBB_API_KEY on server)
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
      // Fallback smoothly to permanent compact JPEG data URL
    } finally {
      window.clearTimeout(uploadTimeout);
    }
  }

  // Fit cleanly within Firestore size budget if ImgBB is unavailable
  const compactFallback = await recompressDataUrl(
    compressedDataUrl,
    Math.min(maxDimension, folder === "colors" ? 420 : 640),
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
