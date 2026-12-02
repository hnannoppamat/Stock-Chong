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

function encodeImageSourceToDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  maxChars: number
): string | null {
  let width = Math.max(1, srcWidth);
  let height = Math.max(1, srcHeight);
  if (width > maxDimension || height > maxDimension) {
    if (width > height) {
      height = Math.max(1, Math.round((height * maxDimension) / width));
      width = maxDimension;
    } else {
      width = Math.max(1, Math.round((width * maxDimension) / height));
      height = maxDimension;
    }
  }

  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);

    let quality = 0.72;
    let output = canvas.toDataURL("image/jpeg", quality);
    while (output.length > maxChars && quality > 0.22) {
      quality -= 0.12;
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

function isIOSDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    /iP(ad|hone|od)/i.test(ua) ||
    (navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1)
  );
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

async function decodeWithImageBitmap(
  file: File,
  maxDimension: number,
  maxChars: number
): Promise<string | null> {
  if (typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    // Native downscale decode avoids allocating full 12MP–48MP iPhone camera bitmaps in GPU RAM
    bitmap = await createImageBitmap(file, {
      resizeWidth: maxDimension,
      resizeQuality: "medium",
    });
    return encodeImageSourceToDataUrl(
      bitmap,
      bitmap.width,
      bitmap.height,
      maxDimension,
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

export async function readImageAsDataUrl(
  file: File,
  maxDimension = 480,
  maxChars = 140000
): Promise<string> {
  const safeMaxDim = isIOSDevice() ? Math.min(maxDimension, 800) : maxDimension;

  // Prefer native downscaled ImageBitmap first on modern iOS Safari / Chrome
  const fromBitmap = await decodeWithImageBitmap(file, safeMaxDim, maxChars);
  if (fromBitmap) return fromBitmap;

  // Fallback to ObjectURL + Image so 12MP–48MP photos never spike JS string RAM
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
            safeMaxDim,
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
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  try {
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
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

async function isPermanentExternalCdnReady(): Promise<boolean> {
  if (cachedExternalCdnReady !== null) return cachedExternalCdnReady;
  try {
    const res = await fetch("/api/photos/status", {
      method: "GET",
      cache: "no-store",
    });
    if (res.ok) {
      const data = (await res.json()) as { provider?: string };
      cachedExternalCdnReady = data.provider === "imgbb_cdn";
      return cachedExternalCdnReady;
    }
  } catch {
    // Offline or unreachable
  }
  cachedExternalCdnReady = false;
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
  const maxDimension = isIOSDevice()
    ? Math.min(options?.maxDimension ?? 680, 680)
    : Math.min(options?.maxDimension ?? 800, 800);

  // Compress image cleanly on client canvas once (low-memory ImageBitmap/ObjectURL path for iOS Safari)
  const compressedDataUrl = await readImageAsDataUrl(
    file,
    maxDimension,
    Math.max(maxFallbackChars, 180000)
  );

  // Only upload to server when a permanent external CDN (ImgBB) is configured.
  // Local container disk (/api/photos/...) is ephemeral and gets wiped on restart,
  // whereas compact JPEG data URLs persist permanently in Firestore across all devices.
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

  // Fit cleanly within Firestore size budget so it syncs permanently to every device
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
