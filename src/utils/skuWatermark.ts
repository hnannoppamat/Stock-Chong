import { ProductItem } from "../types";
import {
  getFullResImageUrl,
  getLocalBlobPreviewUrl,
  getProxiedImageUrl,
  getThumbnailImageUrl,
} from "./image";
import {
  resolveProductDisplayImage,
  resolveProductHighResImage,
} from "./orderItemImage";

/**
 * Loads an image URL safely for HTML5 Canvas drawing without CORS tainting.
 * Prefers local blob previews or same-origin `/api/image-proxy?url=...` first.
 */
export async function loadImageForCanvas(
  rawUrl: string
): Promise<HTMLImageElement> {
  const candidates: string[] = [];
  const pushUnique = (u?: string) => {
    if (u && !candidates.includes(u)) candidates.push(u);
  };

  const trimmed = rawUrl.trim();
  const localBlob = getLocalBlobPreviewUrl(trimmed);
  if (localBlob) pushUnique(localBlob);

  const full = getFullResImageUrl(trimmed);
  const thumb = getThumbnailImageUrl(trimmed);

  // Prefer same-origin proxy first for remote HTTPS URLs so canvas export never taints
  for (const url of [full, thumb]) {
    if (!url) continue;
    if (url.startsWith("https://")) {
      const proxied = getProxiedImageUrl(url);
      if (proxied) pushUnique(proxied);
      pushUnique(url);
    } else {
      pushUnique(url);
    }
  }

  for (const candidate of candidates) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        if (candidate.startsWith("https://")) {
          el.crossOrigin = "anonymous";
        }
        const timer = window.setTimeout(() => {
          el.onload = null;
          el.onerror = null;
          reject(new Error("timeout"));
        }, 12_000);
        el.onload = () => {
          window.clearTimeout(timer);
          if ((el.naturalWidth || el.width) > 0) {
            resolve(el);
          } else {
            reject(new Error("empty"));
          }
        };
        el.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error("load_error"));
        };
        el.src = candidate;
      });
      return img;
    } catch {
      // Try next candidate
    }
  }

  throw new Error("ไม่สามารถโหลดรูปสินค้าเพื่อสร้างป้ายรหัสได้");
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function truncateTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

export interface SkuWatermarkOptions {
  imageUrl?: string;
  colorName?: string;
  storeName?: string;
}

/**
 * Generates a high-clarity JPEG product photo stamped with SKU code + Price + Model Name
 * so when customers send the photo back in LINE chat, staff or OCR can identify the exact model instantly.
 */
export async function generateSkuTaggedPhotoBlob(
  product: ProductItem,
  options?: SkuWatermarkOptions
): Promise<{ blob: Blob; filename: string }> {
  const sourceUrl =
    options?.imageUrl?.trim() ||
    resolveProductHighResImage(product) ||
    resolveProductDisplayImage(product).src;

  if (!sourceUrl) {
    throw new Error("สินค้านี้ยังไม่มีรูปภาพ");
  }

  const img = await loadImageForCanvas(sourceUrl);
  const naturalW = Math.max(1, img.naturalWidth || img.width);
  const naturalH = Math.max(1, img.naturalHeight || img.height);

  // Target crisp output (800–1200px longest side) so SKU text is razor sharp
  const targetLongest = Math.min(1200, Math.max(840, Math.max(naturalW, naturalH)));
  const scale = targetLongest / Math.max(naturalW, naturalH);
  const width = Math.max(480, Math.round(naturalW * scale));
  const height = Math.max(480, Math.round(naturalH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    throw new Error("เบราว์เซอร์ไม่รองรับการสร้างรูปภาพ");
  }

  try {
    // 1. Draw base product image
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, width, height);

    const pad = Math.round(Math.min(width, height) * 0.032);
    const fontFamily =
      '"Kanit", "Noto Sans Thai", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const monoFamily =
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

    // 2. Top-left crisp SKU pill (high contrast black/white for instant eye & OCR readability)
    const skuText = `SKU: ${product.sku.trim()}`;
    const skuFontSize = Math.max(22, Math.round(width * 0.042));
    ctx.font = `800 ${skuFontSize}px ${monoFamily}`;
    const skuTextW = ctx.measureText(skuText).width;
    const skuPadX = Math.round(skuFontSize * 0.65);
    const skuPadY = Math.round(skuFontSize * 0.36);
    const skuBoxW = Math.min(width - pad * 2, Math.round(skuTextW + skuPadX * 2));
    const skuBoxH = Math.round(skuFontSize + skuPadY * 2);

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    drawRoundedRectPath(ctx, pad, pad, skuBoxW, skuBoxH, Math.round(skuBoxH * 0.28));
    ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = Math.max(2, Math.round(width * 0.003));
    drawRoundedRectPath(ctx, pad, pad, skuBoxW, skuBoxH, Math.round(skuBoxH * 0.28));
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(
      truncateTextToWidth(ctx, skuText, skuBoxW - skuPadX * 2),
      pad + skuPadX,
      pad + skuBoxH / 2 + 1
    );

    // 3. Bottom sleek info bar (Model Name + optional Color + Price)
    const barH = Math.max(76, Math.round(height * 0.125));
    const barY = height - barH;
    const grad = ctx.createLinearGradient(0, barY - 24, 0, height);
    grad.addColorStop(0, "rgba(15, 23, 42, 0)");
    grad.addColorStop(0.28, "rgba(15, 23, 42, 0.78)");
    grad.addColorStop(1, "rgba(15, 23, 42, 0.92)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, barY - 24, width, barH + 24);

    const priceText = `฿${Math.round(product.sellPriceThb).toLocaleString()}`;
    const priceFontSize = Math.max(26, Math.round(width * 0.052));
    ctx.font = `800 ${priceFontSize}px ${fontFamily}`;
    const priceW = ctx.measureText(priceText).width;
    const pricePillPadX = Math.round(priceFontSize * 0.45);
    const pricePillW = Math.round(priceW + pricePillPadX * 2);
    const pricePillH = Math.round(priceFontSize * 1.38);
    const pricePillX = width - pad - pricePillW;
    const pricePillY = Math.round(barY + (barH - pricePillH) / 2);

    drawRoundedRectPath(
      ctx,
      pricePillX,
      pricePillY,
      pricePillW,
      pricePillH,
      Math.round(pricePillH * 0.26)
    );
    ctx.fillStyle = "#f97316";
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(priceText, pricePillX + pricePillPadX, pricePillY + pricePillH / 2 + 1);

    // Left text block: Product Name + SKU/Color/Store subtitle
    const textMaxW = Math.max(120, pricePillX - pad * 2);
    const titleFontSize = Math.max(18, Math.round(width * 0.032));
    ctx.font = `700 ${titleFontSize}px ${fontFamily}`;
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "alphabetic";
    const titleLine = truncateTextToWidth(ctx, product.name.trim(), textMaxW);
    ctx.fillText(titleLine, pad, barY + Math.round(barH * 0.48));

    const subParts: string[] = [];
    if (options?.colorName?.trim()) subParts.push(`สี: ${options.colorName.trim()}`);
    if (product.size?.trim()) subParts.push(product.size.trim());
    subParts.push(options?.storeName?.trim() || "ร้านจง Dénew Bag Store");
    const subFontSize = Math.max(13, Math.round(width * 0.022));
    ctx.font = `500 ${subFontSize}px ${fontFamily}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.fillText(
      truncateTextToWidth(ctx, subParts.join(" · "), textMaxW),
      pad,
      barY + Math.round(barH * 0.8)
    );

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9);
    });
    if (!blob) {
      throw new Error("สร้างไฟล์รูปภาพไม่สำเร็จ");
    }

    const safeSku = product.sku
      .trim()
      .replace(/[^a-zA-Z0-9ก-๙_-]+/g, "_")
      .slice(0, 40) || "product";
    const safeColor = options?.colorName
      ? `-${options.colorName.trim().replace(/[^a-zA-Z0-9ก-๙_-]+/g, "_").slice(0, 20)}`
      : "";
    return {
      blob,
      filename: `${safeSku}${safeColor}-SKU.jpg`,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Saves or shares a SKU-tagged product photo.
 * Uses native Web Share (with image file) on mobile devices when requested, or direct JPEG download.
 */
export async function exportSkuTaggedProductPhoto(
  product: ProductItem,
  options?: SkuWatermarkOptions & { preferShare?: boolean }
): Promise<"shared" | "downloaded"> {
  const { blob, filename } = await generateSkuTaggedPhotoBlob(product, options);

  if (options?.preferShare && typeof navigator !== "undefined" && typeof File !== "undefined") {
    try {
      const file = new File([blob], filename, { type: "image/jpeg" });
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof nav.share === "function" && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          files: [file],
          title: `${product.sku} · ${product.name}`,
          text: `${product.sku} ${product.name} ราคา ฿${product.sellPriceThb.toLocaleString()}`,
        });
        return "shared";
      }
    } catch (err) {
      // User cancelled share sheet or browser rejected file share -> fall back to download unless AbortError
      if (err instanceof DOMException && err.name === "AbortError") {
        return "shared";
      }
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }, 3000);
  }
  return "downloaded";
}
