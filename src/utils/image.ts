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

function readDataUrlFallback(file: File, maxChars: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.length <= maxChars ? result : result.slice(0, maxChars));
    };
    reader.readAsDataURL(file);
  });
}

export async function readImageAsDataUrl(
  file: File,
  maxDimension = 480,
  maxChars = 140000
): Promise<string> {
  // Prefer createImageBitmap or ObjectURL so 12MP–48MP iPhone photos never spike JS string RAM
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
    img.onerror = () => resolve(dataUrl.slice(0, maxChars));
    img.onload = () => {
      const encoded = encodeImageSourceToDataUrl(
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        maxDimension,
        maxChars
      );
      resolve(encoded || dataUrl.slice(0, maxChars));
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

export async function uploadPhoto(
  file: File,
  options?: {
    folder?: "products" | "colors" | "delivery" | "receipts" | "general";
    maxDimension?: number;
    maxFallbackChars?: number;
  }
): Promise<PhotoUploadResult> {
  const folder = options?.folder || "general";
  const maxDimension = Math.min(options?.maxDimension ?? 960, 1080);
  const maxFallbackChars = options?.maxFallbackChars ?? 135000;

  // Compress image cleanly on client canvas once (low-memory ObjectURL path for iOS Safari)
  const compressedDataUrl = await readImageAsDataUrl(
    file,
    maxDimension,
    Math.max(maxFallbackChars, 420000)
  );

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
      });
    } else {
      response = await fetch("/api/upload-photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dataUrl: compressedDataUrl,
          folder,
        }),
      });
    }

    if (response.ok) {
      const data = (await response.json()) as {
        ok?: boolean;
        url?: string;
        storage?: "imgbb_cdn" | "server_storage";
      };
      if (data.ok && typeof data.url === "string" && data.url.length > 0) {
        return {
          url: data.url,
          uploadedOnline: true,
          storage: data.storage || "server_storage",
        };
      }
    }
  } catch {
    // Offline or API unreachable: fall back smoothly to compact inline thumbnail
  }

  // Reuse already-compressed data URL instead of decoding the raw 12MP iPhone file a second time
  const compactFallback = await recompressDataUrl(
    compressedDataUrl,
    Math.min(maxDimension, 480),
    maxFallbackChars
  );
  return {
    url: compactFallback,
    uploadedOnline: false,
    storage: "local_fallback",
  };
}
