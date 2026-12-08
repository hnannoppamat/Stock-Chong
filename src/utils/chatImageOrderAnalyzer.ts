import {
  Customer,
  OrderFulfillmentType,
  ProductColorVariant,
  ProductItem,
} from "../types";
import {
  compressPhotoToDataUrl,
  getProxiedImageUrl,
  getThumbnailImageUrl,
  uploadPhoto,
} from "./image";
import { resolveProductDisplayImage } from "./orderItemImage";

export interface ChatImageProductMatch {
  product: ProductItem;
  score: number; // 0..100
  matchType: "ai" | "sku" | "text" | "visual";
  reason: string;
  suggestedColor?: ProductColorVariant;
  suggestedColorName?: string;
  suggestedQty: number;
}

export interface ChatImageAnalysisResult {
  engine: "ai" | "local" | "error";
  engineNotice?: string;
  engineErrorCode?: string;
  detectedCustomerName?: string;
  matchedCustomers: Customer[];
  detectedPhone?: string;
  detectedOrderType?: OrderFulfillmentType;
  detectedNote?: string;
  detectedSkus: string[];
  detectedColors: string[];
  detectedQty: number;
  rawOcrText?: string;
  matches: ChatImageProductMatch[];
}

// --- Thai & English Color Dictionary for Chat & OCR Extraction ---
const COLOR_KEYWORDS: { label: string; aliases: string[] }[] = [
  { label: "ดำ", aliases: ["สีดำ", "ดำ", "black", "blk", "黒", "黑"] },
  { label: "ขาว", aliases: ["สีขาว", "ขาว", "white", "wht", "白"] },
  { label: "ครีม", aliases: ["สีครีม", "ครีม", "cream", "ivory", "ออฟไวท์", "米白", "奶白"] },
  { label: "เบจ", aliases: ["สีเบจ", "เบจ", "beige", "杏"] },
  { label: "กากี", aliases: ["สีกากี", "กากี", "khaki", "卡其"] },
  { label: "น้ำตาล", aliases: ["สีน้ำตาล", "น้ำตาล", "brown", "tan", "ช็อกโกแลต", "棕", "咖"] },
  { label: "กาแฟ", aliases: ["สีกาแฟ", "กาแฟ", "coffee", "มอคค่า", "mocha", "โกโก้"] },
  { label: "เทา", aliases: ["สีเทา", "เทา", "gray", "grey", "灰"] },
  { label: "กรม", aliases: ["สีกรม", "กรมท่า", "กรม", "navy", "藏青"] },
  { label: "น้ำเงิน", aliases: ["สีน้ำเงิน", "น้ำเงิน", "blue", "蓝"] },
  { label: "ฟ้า", aliases: ["สีฟ้า", "ฟ้า", "sky", "light blue", "浅蓝"] },
  { label: "แดง", aliases: ["สีแดง", "แดง", "red", "ไวน์แดง", "เบอร์กันดี", "红"] },
  { label: "ชมพู", aliases: ["สีชมพู", "ชมพู", "pink", "โรส", "rose", "粉"] },
  { label: "เขียว", aliases: ["สีเขียว", "เขียว", "green", "เขียวมิ้นท์", "เขียวขี้ม้า", "绿"] },
  { label: "ม่วง", aliases: ["สีม่วง", "ม่วง", "purple", "lavender", "紫"] },
  { label: "เหลือง", aliases: ["สีเหลือง", "เหลือง", "yellow", "มัสตาร์ด", "黄"] },
  { label: "ส้ม", aliases: ["สีส้ม", "ส้ม", "orange", "อิฐ", "橘", "橙"] },
  { label: "เงิน", aliases: ["สีเงิน", "เงิน", "silver", "银"] },
  { label: "ทอง", aliases: ["สีทอง", "ทอง", "gold", "金"] },
];

function normalizeToken(val: string): string {
  return val
    .toLowerCase()
    .replace(/[^a-z0-9ก-๙]+/g, "")
    .trim();
}

function extractColorHintsFromText(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (const entry of COLOR_KEYWORDS) {
    if (entry.aliases.some((alias) => lower.includes(alias.toLowerCase()))) {
      if (!found.includes(entry.label)) found.push(entry.label);
    }
  }
  return found;
}

function findMatchingColorVariant(
  product: ProductItem,
  colorHints: string[]
): ProductColorVariant | undefined {
  if (!product.colors || product.colors.length === 0 || colorHints.length === 0) {
    return undefined;
  }
  for (const hint of colorHints) {
    const hLower = hint.trim().toLowerCase();
    if (!hLower) continue;
    const direct = product.colors.find((c) => {
      const cLower = c.name.toLowerCase();
      return cLower.includes(hLower) || hLower.includes(cLower);
    });
    if (direct) return direct;

    // Cross-match via dictionary aliases
    const dict = COLOR_KEYWORDS.find(
      (k) =>
        k.label === hLower ||
        k.aliases.some((a) => hLower.includes(a.toLowerCase()))
    );
    if (dict) {
      const viaAlias = product.colors.find((c) => {
        const cLower = c.name.toLowerCase();
        return dict.aliases.some((a) => cLower.includes(a.toLowerCase()));
      });
      if (viaAlias) return viaAlias;
    }
  }
  return undefined;
}

function extractQuantityFromText(text: string): number {
  const patterns = [
    /(?:จำนวน|เอา|รับ|สั่ง|ขอ)\s*[:=]?\s*(\d{1,3})\s*(?:ใบ|ชิ้น|อัน|ตัว|คู่)?/i,
    /(\d{1,3})\s*(?:ใบ|ชิ้น|อัน|pcs|pc|ea)/i,
    /[x×*]\s*(\d{1,3})\b/i,
    /\b(\d{1,3})\s*[x×*]\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= 1 && n <= 200) {
        return Math.round(n);
      }
    }
  }
  return 1;
}

function extractPhoneFromText(text: string): string | undefined {
  const m = text.match(/\b(0[689]\d[-.\s]?\d{3}[-.\s]?\d{4})\b/);
  if (!m) return undefined;
  return m[1].replace(/[^\d]/g, "");
}

function cleanLineHeaderCustomerName(rawHeaderText: string): string | undefined {
  const lines = rawHeaderText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const noiseTokens = [
    /\b\d{1,2}[:.]\d{2}\b/g, // clock time like 14:32
    /\b(?:4G|5G|LTE|Wi-?Fi|AIS|TRUE|DTAC|TRUE-H|NT|VoLTE|VPN)\b/gi,
    /\b\d{1,3}\s*%/g, // battery %
    /[<>«»‹›←→|•·▪▫■□▲△▼▽📞🔍☰≡⋮⋯]+/g,
    /\(\s*\d{1,3}\s*\)/g, // LINE unread badge like (3)
    /\b(?:LINE|Chat|แชท|ค้นหา|โทร|เมนู|วันนี้|Today|Yesterday|เมื่อวาน)\b/gi,
  ];

  let bestCandidate = "";
  let bestScore = -1;

  for (const line of lines) {
    let cleaned = line;
    for (const re of noiseTokens) {
      cleaned = cleaned.replace(re, " ");
    }
    cleaned = cleaned
      .replace(/^[\s\-_.,:;!?/\\()[\]{}'"`~*+=]+/, "")
      .replace(/[\s\-_.,:;!?/\\()[\]{}'"`~*+=]+$/, "")
      .replace(/\s+/g, " ")
      .trim();

    if (cleaned.length < 2 || cleaned.length > 60) continue;
    // Skip lines that are purely digits or symbols
    if (/^[\d\s\-+.,]+$/.test(cleaned)) continue;
    // Skip obvious SKU lines
    if (/^SKU\s*[:#-]?\s*[A-Z0-9-]+$/i.test(cleaned)) continue;

    // Prefer lines containing Thai or Latin letters with sensible word length
    const letterCount = (cleaned.match(/[a-zA-Zก-๙]/g) || []).length;
    const ratio = letterCount / cleaned.length;
    if (letterCount < 2 || ratio < 0.45) continue;

    const score = letterCount * 2 + (cleaned.length <= 32 ? 10 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = cleaned;
    }
  }

  return bestCandidate || undefined;
}

export function matchCustomersByNameOrPhone(
  customers: Customer[],
  nameHint?: string,
  phoneHint?: string
): Customer[] {
  const scored: { customer: Customer; score: number }[] = [];
  const normName = nameHint ? normalizeToken(nameHint) : "";
  const cleanPhone = phoneHint ? phoneHint.replace(/[^\d]/g, "") : "";
  const nameParts = (nameHint || "")
    .toLowerCase()
    .split(/\s+/)
    .map((t) => normalizeToken(t))
    .filter((t) => t.length >= 2);

  for (const c of customers) {
    let score = 0;
    const cNormName = normalizeToken(c.name);
    const cNormLine = c.lineId ? normalizeToken(c.lineId) : "";
    const cPhone = c.phone ? c.phone.replace(/[^\d]/g, "") : "";

    if (cleanPhone && cPhone && (cPhone === cleanPhone || cPhone.endsWith(cleanPhone.slice(-7)))) {
      score += 100;
    }
    if (normName && cNormName) {
      if (cNormName === normName) {
        score += 95;
      } else if (cNormName.includes(normName) || normName.includes(cNormName)) {
        const overlap = Math.min(cNormName.length, normName.length) / Math.max(cNormName.length, normName.length);
        score += Math.round(55 + overlap * 35);
      } else if (nameParts.length > 0) {
        const hits = nameParts.filter(
          (p) => cNormName.includes(p) || (cNormLine && cNormLine.includes(p))
        ).length;
        if (hits > 0) {
          score += Math.round((hits / nameParts.length) * 60);
        }
      }
    }
    if (normName && cNormLine) {
      if (cNormLine === normName) score += 90;
      else if (cNormLine.includes(normName) || normName.includes(cNormLine)) score += 65;
    }

    if (score >= 35) {
      scored.push({ customer: c, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4).map((s) => s.customer);
}

// --- In-Browser Visual Fingerprint & Similarity Matcher ---
interface VisualSignature {
  grid: Float32Array; // 12*12*3 normalized RGB spatial grid
  hsvHist: Float32Array; // 24-bin hue/sat/val color histogram
  aspect: number;
}

const productVisualCache = new Map<string, VisualSignature>();
const productVisualFailed = new Set<string>();

function computeSignatureFromCanvas(
  source: HTMLImageElement,
  cropRect?: { sx: number; sy: number; sw: number; sh: number }
): VisualSignature | null {
  const SIZE = 12;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  try {
    const natW = Math.max(1, source.naturalWidth || source.width);
    const natH = Math.max(1, source.naturalHeight || source.height);
    const sx = cropRect ? cropRect.sx : 0;
    const sy = cropRect ? cropRect.sy : 0;
    const sw = cropRect ? cropRect.sw : natW;
    const sh = cropRect ? cropRect.sh : natH;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, SIZE, SIZE);

    const data = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const grid = new Float32Array(SIZE * SIZE * 3);
    const hsvHist = new Float32Array(24);

    let gSumSq = 0;
    for (let i = 0; i < SIZE * SIZE; i++) {
      const r = data[i * 4] / 255;
      const g = data[i * 4 + 1] / 255;
      const b = data[i * 4 + 2] / 255;

      grid[i * 3] = r;
      grid[i * 3 + 1] = g;
      grid[i * 3 + 2] = b;
      gSumSq += r * r + g * g + b * b;

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const delta = max - min;
      const s = max === 0 ? 0 : delta / max;
      const v = max;

      if (s < 0.14) {
        // Low-saturation neutral bins (black, dark gray, light gray, white) -> bins 18..23
        const vBin = Math.min(5, Math.floor(v * 6));
        hsvHist[18 + vBin] += 1;
      } else {
        let h = 0;
        if (delta > 0) {
          if (max === r) h = ((g - b) / delta) % 6;
          else if (max === g) h = (b - r) / delta + 2;
          else h = (r - g) / delta + 4;
          h *= 60;
          if (h < 0) h += 360;
        }
        const hBin = Math.min(17, Math.floor((h / 360) * 18));
        hsvHist[hBin] += 1;
      }
    }

    // L2 normalize grid & histogram for clean cosine similarity
    const gNorm = Math.sqrt(gSumSq) || 1;
    for (let i = 0; i < grid.length; i++) grid[i] /= gNorm;

    let hSumSq = 0;
    for (let i = 0; i < hsvHist.length; i++) hSumSq += hsvHist[i] * hsvHist[i];
    const hNorm = Math.sqrt(hSumSq) || 1;
    for (let i = 0; i < hsvHist.length; i++) hsvHist[i] /= hNorm;

    return {
      grid,
      hsvHist,
      aspect: sw / Math.max(1, sh),
    };
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function compareVisualSignatures(a: VisualSignature, b: VisualSignature): number {
  let gridDot = 0;
  for (let i = 0; i < a.grid.length; i++) {
    gridDot += a.grid[i] * b.grid[i];
  }
  let histDot = 0;
  for (let i = 0; i < a.hsvHist.length; i++) {
    histDot += a.hsvHist[i] * b.hsvHist[i];
  }
  // Weighted blend: color distribution (55%) + spatial structure (45%)
  const combined = Math.max(0, Math.min(1, histDot * 0.55 + gridDot * 0.45));
  return Math.round(combined * 100);
}

async function loadImageElement(src: string, crossOrigin?: boolean): Promise<HTMLImageElement | null> {
  return await new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      resolve(null);
    }, 6_000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve((img.naturalWidth || img.width) > 0 ? img : null);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

async function getProductVisualSignature(product: ProductItem): Promise<VisualSignature | null> {
  const cached = productVisualCache.get(product.id);
  if (cached) return cached;
  if (productVisualFailed.has(product.id)) return null;

  const rawSrc = resolveProductDisplayImage(product).src;
  if (!rawSrc) {
    productVisualFailed.add(product.id);
    return null;
  }

  const thumb = getThumbnailImageUrl(rawSrc) || rawSrc;
  // Prefer same-origin proxy for remote HTTPS images so canvas pixel readback always works
  const canvasSafeSrc = thumb.startsWith("https://")
    ? getProxiedImageUrl(thumb) || thumb
    : thumb;

  const img = await loadImageElement(
    canvasSafeSrc,
    canvasSafeSrc.startsWith("https://")
  );
  if (!img) {
    productVisualFailed.add(product.id);
    return null;
  }
  const sig = computeSignatureFromCanvas(img);
  if (!sig) {
    productVisualFailed.add(product.id);
    return null;
  }
  productVisualCache.set(product.id, sig);
  return sig;
}

async function runVisualMatch(
  queryImage: HTMLImageElement,
  products: ProductItem[],
  maxProductsToScan = 160
): Promise<Map<string, number>> {
  const natW = Math.max(1, queryImage.naturalWidth || queryImage.width);
  const natH = Math.max(1, queryImage.naturalHeight || queryImage.height);
  const isTallScreenshot = natH / natW >= 1.35;

  const querySigs: VisualSignature[] = [];
  const fullSig = computeSignatureFromCanvas(queryImage);
  if (fullSig) querySigs.push(fullSig);

  if (isTallScreenshot) {
    // Also sample the central photo-bubble region inside a LINE screenshot
    const centerSig = computeSignatureFromCanvas(queryImage, {
      sx: Math.round(natW * 0.1),
      sy: Math.round(natH * 0.2),
      sw: Math.round(natW * 0.8),
      sh: Math.round(natH * 0.52),
    });
    if (centerSig) querySigs.push(centerSig);
  }

  const scores = new Map<string, number>();
  if (querySigs.length === 0) return scores;

  const candidates = products
    .filter((p) => Boolean(resolveProductDisplayImage(p).src))
    .slice(0, maxProductsToScan);

  // Batch with concurrency 10 so browser stays snappy
  const BATCH = 10;
  for (let i = 0; i < candidates.length; i += BATCH) {
    const slice = candidates.slice(i, i + BATCH);
    const sigs = await Promise.all(slice.map((p) => getProductVisualSignature(p)));
    slice.forEach((prod, idx) => {
      const pSig = sigs[idx];
      if (!pSig) return;
      let best = 0;
      for (const qSig of querySigs) {
        const s = compareVisualSignatures(qSig, pSig);
        if (s > best) best = s;
      }
      scores.set(prod.id, best);
    });
  }
  return scores;
}

// --- In-Browser OCR using Tesseract.js (Lazy-loaded, zero API key required) ---
async function renderRegionForOcr(
  img: HTMLImageElement,
  rect: { sx: number; sy: number; sw: number; sh: number },
  upscale = 1.5,
  highContrast = false
): Promise<HTMLCanvasElement> {
  const maxW = 1200;
  const targetW = Math.min(maxW, Math.max(160, Math.round(rect.sw * upscale)));
  const scale = targetW / Math.max(1, rect.sw);
  const targetH = Math.max(60, Math.round(rect.sh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      img,
      rect.sx,
      rect.sy,
      rect.sw,
      rect.sh,
      0,
      0,
      targetW,
      targetH
    );
    if (highContrast) {
      const imgData = ctx.getImageData(0, 0, targetW, targetH);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const boosted = gray > 165 ? 255 : gray < 95 ? 0 : (gray - 95) * (255 / 70);
        d[i] = boosted;
        d[i + 1] = boosted;
        d[i + 2] = boosted;
      }
      ctx.putImageData(imgData, 0, 0);
    }
  }
  return canvas;
}

let sharedTesseractWorkerPromise: Promise<any> | null = null;

async function getOcrWorker(): Promise<any> {
  if (!sharedTesseractWorkerPromise) {
    sharedTesseractWorkerPromise = (async () => {
      const mod = await import("tesseract.js");
      const createWorker = mod.createWorker || (mod as any).default?.createWorker;
      const worker = await createWorker(["tha", "eng"]);
      return worker;
    })().catch((err) => {
      sharedTesseractWorkerPromise = null;
      throw err;
    });
  }
  return await sharedTesseractWorkerPromise;
}

async function runInBrowserOcr(
  img: HTMLImageElement
): Promise<{ headerText: string; bodyText: string }> {
  const natW = Math.max(1, img.naturalWidth || img.width);
  const natH = Math.max(1, img.naturalHeight || img.height);
  const isTallScreenshot = natH / natW >= 1.32;

  const worker = await getOcrWorker();
  let headerText = "";
  let bodyText = "";

  if (isTallScreenshot) {
    // Crop the LINE top chat header region (skips top 3.5% status bar, captures 3.5%..15.5% header)
    const headerCanvas = await renderRegionForOcr(
      img,
      {
        sx: Math.round(natW * 0.08),
        sy: Math.round(natH * 0.035),
        sw: Math.round(natW * 0.72),
        sh: Math.round(natH * 0.125),
      },
      2.2,
      true
    );
    try {
      const headerRes = await worker.recognize(headerCanvas);
      headerText = String(headerRes?.data?.text || "").trim();
    } finally {
      headerCanvas.width = 0;
      headerCanvas.height = 0;
    }
  }

  const fullCanvas = await renderRegionForOcr(
    img,
    { sx: 0, sy: 0, sw: natW, sh: natH },
    natW < 700 ? 1.5 : 1.0,
    false
  );
  try {
    const bodyRes = await worker.recognize(fullCanvas);
    bodyText = String(bodyRes?.data?.text || "").trim();
  } finally {
    fullCanvas.width = 0;
    fullCanvas.height = 0;
  }

  return { headerText, bodyText };
}

function matchProductsByOcrText(
  ocrText: string,
  products: ProductItem[],
  colorHints: string[],
  qty: number
): { matches: ChatImageProductMatch[]; detectedSkus: string[] } {
  const normalizedAll = normalizeToken(ocrText);
  const lowerAll = ocrText.toLowerCase();
  const detectedSkus: string[] = [];
  const results: ChatImageProductMatch[] = [];

  if (!normalizedAll) {
    return { matches: [], detectedSkus: [] };
  }

  // Extract explicit "SKU: XXXX" patterns first
  const explicitSkuMatches = ocrText.match(/SKU\s*[:#-]?\s*([A-Z0-9ก-๙\-_]{2,24})/gi) || [];
  for (const raw of explicitSkuMatches) {
    const cleaned = raw.replace(/^SKU\s*[:#-]?\s*/i, "").trim();
    if (cleaned && !detectedSkus.includes(cleaned)) {
      detectedSkus.push(cleaned);
    }
  }

  for (const product of products) {
    const normSku = normalizeToken(product.sku);
    let score = 0;
    let matchType: "sku" | "text" = "text";
    let reason = "";

    // 1. Direct SKU hit inside OCR text (highest precision, especially with SKU-watermarked photos!)
    if (normSku.length >= 2 && normalizedAll.includes(normSku)) {
      score = 98;
      matchType = "sku";
      reason = `พบรหัส ${product.sku} ในรูป`;
      if (!detectedSkus.includes(product.sku)) detectedSkus.push(product.sku);
    } else if (normSku.length >= 4) {
      // Allow 1-char OCR typo tolerance (e.g. O vs 0, I vs 1, S vs 5)
      const ocrFuzzy = normalizedAll
        .replace(/o/g, "0")
        .replace(/[il]/g, "1");
      const skuFuzzy = normSku.replace(/o/g, "0").replace(/[il]/g, "1");
      if (ocrFuzzy.includes(skuFuzzy)) {
        score = 92;
        matchType = "sku";
        reason = `พบรหัสใกล้เคียง ${product.sku}`;
        if (!detectedSkus.includes(product.sku)) detectedSkus.push(product.sku);
      }
    }

    // 2. Product name keyword overlap
    if (score === 0) {
      const nameWords = product.name
        .toLowerCase()
        .split(/[\s/()\-_,]+/)
        .filter((w) => w.length >= 3);
      if (nameWords.length > 0) {
        const hits = nameWords.filter((w) => lowerAll.includes(w));
        if (hits.length >= 2 || (hits.length === 1 && hits[0].length >= 5)) {
          score = Math.min(82, 48 + hits.length * 14);
          matchType = "text";
          reason = `ตรงคำในแชท (${hits.slice(0, 2).join(", ")})`;
        }
      }
    }

    if (score > 0) {
      const matchedColor = findMatchingColorVariant(product, colorHints);
      results.push({
        product,
        score,
        matchType,
        reason,
        suggestedColor: matchedColor,
        suggestedColorName: matchedColor?.name || colorHints[0],
        suggestedQty: qty,
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return { matches: results.slice(0, 6), detectedSkus };
}

// --- Server-Side Gemini Multimodal Call (Primary AI Visual + Text Reader) ---
interface ServerAnalyzeResponse {
  ok: boolean;
  error?: string;
  errorCode?: string;
  customerName?: string;
  customerPhone?: string;
  orderType?: string;
  orderNote?: string;
  items?: Array<{
    matchedProductId?: string;
    skuHint?: string;
    productNameHint?: string;
    colorHint?: string;
    quantity?: number;
    reason?: string;
  }>;
}

interface ServerAnalyzeAttempt {
  result: ChatImageAnalysisResult | null;
  errorMessage?: string;
  errorCode?: string;
}

const productThumbDataUrlCache = new Map<string, string>();

async function getCompactProductThumbDataUrl(
  product: ProductItem
): Promise<string | null> {
  const cached = productThumbDataUrlCache.get(product.id);
  if (cached) return cached;

  const rawSrc = resolveProductDisplayImage(product).src;
  if (!rawSrc) return null;

  const thumb = getThumbnailImageUrl(rawSrc) || rawSrc;
  const safeSrc = thumb.startsWith("https://")
    ? getProxiedImageUrl(thumb) || thumb
    : thumb;

  const img = await loadImageElement(safeSrc, safeSrc.startsWith("https://"));
  if (!img) return null;

  const maxSide = 192;
  const w = Math.max(1, img.naturalWidth || img.width);
  const h = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const tw = Math.max(24, Math.round(w * scale));
  const th = Math.max(24, Math.round(h * scale));

  const canvas = document.createElement("canvas");
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  try {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(img, 0, 0, tw, th);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.65);
    if (dataUrl && dataUrl.length <= 150_000) {
      productThumbDataUrlCache.set(product.id, dataUrl);
      return dataUrl;
    }
    return null;
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function inferOrderTypeFromText(text: string): OrderFulfillmentType | undefined {
  if (!text) return undefined;
  const lower = text.toLowerCase();
  if (/(มารับเอง|รับหน้าร้าน|รับที่ร้าน|walk[\s-]?in)/i.test(lower)) {
    return "walk_in";
  }
  if (
    /(จัดส่ง|ส่งของ|ส่งแฟลช|แฟลช|flash|j&t|เคอรี่|kerry|ไปรษณีย์|ที่อยู่|ตำบล|อำเภอ|จังหวัด|แขวง|เขต|รหัสไปรษณีย์|0[689]\d{8})/i.test(
      lower
    )
  ) {
    return "delivery";
  }
  return undefined;
}

async function tryServerGeminiAnalysis(
  imageDataUrl: string,
  products: ProductItem[],
  customers: Customer[],
  idToken?: string | null,
  visualTopCandidates: ProductItem[] = []
): Promise<ServerAnalyzeAttempt> {
  if (!idToken) return { result: null };

  try {
    const catalogHints = products.slice(0, 800).map((p) => ({
      id: p.id,
      sku: p.sku.slice(0, 40),
      name: p.name.slice(0, 80),
      category: (p.category || "").slice(0, 32),
      price: p.sellPriceThb,
      colors: (p.colors || []).slice(0, 10).map((c) => c.name.slice(0, 20)),
    }));
    const customerHints = customers.slice(0, 150).map((c) => c.name.slice(0, 60));

    // Attach up to 6 compact thumbnails of visually closest inventory items so AI can visually compare bags!
    const candidateThumbnails: Array<{
      id: string;
      sku: string;
      name: string;
      imageDataUrl: string;
    }> = [];
    if (visualTopCandidates.length > 0) {
      const thumbResults = await Promise.all(
        visualTopCandidates.slice(0, 6).map(async (prod) => {
          const dataUrl = await getCompactProductThumbDataUrl(prod);
          return dataUrl
            ? {
                id: prod.id,
                sku: prod.sku.slice(0, 40),
                name: prod.name.slice(0, 80),
                imageDataUrl: dataUrl,
              }
            : null;
        })
      );
      for (const item of thumbResults) {
        if (item) candidateThumbnails.push(item);
      }
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 28_000);

    try {
      const res = await fetch("/api/orders/analyze-chat-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
          "X-Requested-With": "DenewStock",
        },
        body: JSON.stringify({
          imageDataUrl,
          catalogHints,
          customerHints,
          candidateThumbnails,
        }),
        signal: controller.signal,
      });

      const json = (await res
        .json()
        .catch(() => null)) as ServerAnalyzeResponse | null;
      if (!res.ok || !json?.ok) {
        return {
          result: null,
          errorMessage:
            (typeof json?.error === "string" && json.error.trim()) ||
            (res.status === 503
              ? "คีย์ Gemini API ไม่ถูกต้องหรือยังไม่ได้ตั้งค่า กรุณาตรวจสอบหรือเลือก GEMINI_API_KEY ใหม่ในเมนู Settings > Secrets"
              : "ไม่สามารถเชื่อมต่อระบบ AI อ่านรูปได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง"),
          errorCode:
            (typeof json?.errorCode === "string" && json.errorCode.trim()) ||
            (res.status === 503
              ? "API_KEY_INVALID"
              : res.status === 429
                ? "QUOTA_EXHAUSTED"
                : "UPSTREAM_ERROR"),
        };
      }

      const byId = new Map(products.map((p) => [p.id, p]));
      const bySku = new Map(products.map((p) => [normalizeToken(p.sku), p]));

      const matches: ChatImageProductMatch[] = [];
      const seenProductColorKeys = new Set<string>();
      const detectedSkus: string[] = [];
      const detectedColors: string[] = [];
      let detectedQty = 1;

      for (const item of json.items || []) {
        const qty =
          typeof item.quantity === "number" && Number.isFinite(item.quantity)
            ? Math.max(1, Math.min(200, Math.round(item.quantity)))
            : 1;
        detectedQty = qty;
        const colorHint = typeof item.colorHint === "string" ? item.colorHint.trim() : "";
        if (colorHint && !detectedColors.includes(colorHint)) {
          detectedColors.push(colorHint);
        }
        const skuHint = typeof item.skuHint === "string" ? item.skuHint.trim() : "";
        if (skuHint && !detectedSkus.includes(skuHint)) {
          detectedSkus.push(skuHint);
        }

        let prod = item.matchedProductId ? byId.get(item.matchedProductId) : undefined;
        if (!prod && skuHint) {
          prod = bySku.get(normalizeToken(skuHint));
        }
        if (!prod && item.productNameHint) {
          const hintNorm = normalizeToken(item.productNameHint);
          if (hintNorm.length >= 3) {
            prod = products.find((p) => {
              const pNorm = normalizeToken(p.name);
              return pNorm.includes(hintNorm) || hintNorm.includes(pNorm);
            });
          }
        }
        if (prod) {
          const matchedColor = findMatchingColorVariant(
            prod,
            colorHint ? [colorHint] : []
          );
          const colorKey = normalizeToken(matchedColor?.name || colorHint || "default");
          const dedupKey = `${prod.id}::${colorKey}`;
          if (!seenProductColorKeys.has(dedupKey)) {
            seenProductColorKeys.add(dedupKey);
            matches.push({
              product: prod,
              score: 96,
              matchType: "ai",
              reason:
                (typeof item.reason === "string" && item.reason.trim()) ||
                (skuHint ? `AI พบรหัส ${skuHint}` : "AI อ่านตรงรุ่น"),
              suggestedColor: matchedColor,
              suggestedColorName: matchedColor?.name || colorHint || undefined,
              suggestedQty: qty,
            });
          }
        }
      }

      const detectedCustomerName =
        typeof json.customerName === "string" && json.customerName.trim()
          ? json.customerName.trim().slice(0, 80)
          : undefined;
      const detectedPhone =
        typeof json.customerPhone === "string" && json.customerPhone.trim()
          ? json.customerPhone.replace(/[^\d]/g, "").slice(0, 15)
          : undefined;
      const detectedOrderType: OrderFulfillmentType | undefined =
        json.orderType === "delivery" || json.orderType === "walk_in"
          ? json.orderType
          : detectedPhone
            ? "delivery"
            : undefined;

      return {
        result: {
          engine: "ai",
          detectedCustomerName,
          matchedCustomers: matchCustomersByNameOrPhone(
            customers,
            detectedCustomerName,
            detectedPhone
          ),
          detectedPhone: detectedPhone || undefined,
          detectedOrderType,
          detectedNote:
            typeof json.orderNote === "string" && json.orderNote.trim()
              ? json.orderNote.trim().slice(0, 200)
              : undefined,
          detectedSkus,
          detectedColors,
          detectedQty,
          matches,
        },
      };
    } finally {
      window.clearTimeout(timer);
    }
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      result: null,
      errorMessage: isAbort
        ? "เชื่อมต่อระบบ AI อ่านรูปเกินเวลา กรุณาลองใหม่อีกครั้ง"
        : "ไม่สามารถเชื่อมต่อระบบ AI อ่านรูปได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่",
      errorCode: "NETWORK_ERROR",
    };
  }
}

/**
 * Main Hybrid Analyzer:
 * 1. Pre-ranks top visually similar inventory photos in browser, then sends customer image +
 *    top candidate photos + store catalog to server-side Gemini multimodal (`gemini-4-hydrogen`)
 *    so AI reads customer name, order type, and ALL ordered products/colors/quantities automatically.
 * 2. Seamlessly falls back to Zero-Key In-Browser OCR + Visual Similarity Matcher when AI is unavailable.
 */
export async function analyzeChatOrderImage(
  file: File,
  products: ProductItem[],
  customers: Customer[],
  options?: {
    idToken?: string | null;
    preferLocalOnly?: boolean;
    onProgress?: (label: string) => void;
  }
): Promise<ChatImageAnalysisResult> {
  options?.onProgress?.("กำลังเตรียมรูปภาพให้ AI อ่าน...");
  const imageDataUrl = await compressPhotoToDataUrl(file, 1024, 0.82);
  const queryImg = await loadImageElement(imageDataUrl);

  // Pre-compute visual similarity quickly so AI can also visually inspect the top 6 candidate bag photos
  let visualScores = new Map<string, number>();
  if (queryImg && products.length > 0) {
    options?.onProgress?.("กำลังเทียบภาพสินค้าในคลัง...");
    visualScores = await runVisualMatch(queryImg, products).catch(
      () => new Map<string, number>()
    );
  }

  const visualTopCandidates = products
    .filter((p) => (visualScores.get(p.id) || 0) >= 45)
    .sort((a, b) => (visualScores.get(b.id) || 0) - (visualScores.get(a.id) || 0))
    .slice(0, 6);

  // 1. Primary AI Multimodal Analysis (reads LINE header, chat messages, bag photos, colors & quantities)
  if (!options?.preferLocalOnly && options?.idToken) {
    options?.onProgress?.("AI กำลังอ่านข้อมูลในรูปและกรอกออเดอร์ให้อัตโนมัติ...");
    const aiAttempt = await tryServerGeminiAnalysis(
      imageDataUrl,
      products,
      customers,
      options.idToken,
      visualTopCandidates
    );
    if (aiAttempt.result) {
      const aiResult = aiAttempt.result;
      // Supplement with visual alternatives if AI returned fewer than 3 distinct products
      if (aiResult.matches.length < 3) {
        const existingIds = new Set(aiResult.matches.map((m) => m.product.id));
        const visualExtras = products
          .filter((p) => !existingIds.has(p.id) && (visualScores.get(p.id) || 0) >= 62)
          .map((p) => {
            const vs = visualScores.get(p.id) || 0;
            const mc = findMatchingColorVariant(p, aiResult.detectedColors);
            return {
              product: p,
              score: vs,
              matchType: "visual" as const,
              reason: `ภาพคล้าย ${vs}%`,
              suggestedColor: mc,
              suggestedColorName: mc?.name || aiResult.detectedColors[0],
              suggestedQty: aiResult.detectedQty,
            };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, Math.max(0, 4 - aiResult.matches.length));
        aiResult.matches = [...aiResult.matches, ...visualExtras];
      }
      return aiResult;
    }

    // Never silently mask missing/invalid API key or upstream Gemini errors with heuristic output
    if (aiAttempt.errorMessage) {
      return {
        engine: "error",
        engineNotice: aiAttempt.errorMessage,
        engineErrorCode: aiAttempt.errorCode,
        matchedCustomers: [],
        detectedSkus: [],
        detectedColors: [],
        detectedQty: 1,
        matches: [],
      };
    }
  }

  // 2. Zero-Key In-Browser Fallback: LINE Header OCR + Body OCR + Visual Similarity Matcher
  let headerText = "";
  let bodyText = "";

  if (queryImg) {
    options?.onProgress?.("กำลังอ่านชื่อลูกค้าและรายละเอียดจากรูปในเครื่อง...");
    const ocrRes = await runInBrowserOcr(queryImg).catch(() => ({
      headerText: "",
      bodyText: "",
    }));
    headerText = ocrRes.headerText;
    bodyText = ocrRes.bodyText;
  }

  const combinedText = [headerText, bodyText].filter(Boolean).join("\n");
  const detectedCustomerName =
    cleanLineHeaderCustomerName(headerText) ||
    cleanLineHeaderCustomerName(bodyText.split(/\r?\n/).slice(0, 3).join("\n"));
  const detectedPhone = extractPhoneFromText(combinedText);
  const detectedColors = extractColorHintsFromText(bodyText || combinedText);
  const detectedQty = extractQuantityFromText(bodyText || combinedText);
  const detectedOrderType =
    inferOrderTypeFromText(combinedText) ||
    (detectedPhone ? "delivery" : undefined);

  const matchedCustomers = matchCustomersByNameOrPhone(
    customers,
    detectedCustomerName,
    detectedPhone
  );

  const { matches: ocrMatches, detectedSkus } = matchProductsByOcrText(
    combinedText,
    products,
    detectedColors,
    detectedQty
  );

  // Merge OCR hits + Visual Similarity hits cleanly
  const mergedMap = new Map<string, ChatImageProductMatch>();
  for (const m of ocrMatches) {
    const vScore = visualScores.get(m.product.id) || 0;
    mergedMap.set(m.product.id, {
      ...m,
      score: Math.min(100, Math.round(m.score + vScore * 0.08)),
    });
  }

  for (const product of products) {
    if (mergedMap.has(product.id)) continue;
    const vScore = visualScores.get(product.id) || 0;
    if (vScore < 55) continue;
    const mc = findMatchingColorVariant(product, detectedColors);
    mergedMap.set(product.id, {
      product,
      score: vScore,
      matchType: "visual",
      reason: `ภาพคล้าย ${vScore}%`,
      suggestedColor: mc,
      suggestedColorName: mc?.name || detectedColors[0],
      suggestedQty: detectedQty,
    });
  }

  const finalMatches = Array.from(mergedMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  return {
    engine: "local",
    detectedCustomerName,
    matchedCustomers,
    detectedPhone,
    detectedOrderType,
    detectedSkus,
    detectedColors,
    detectedQty,
    rawOcrText: combinedText.slice(0, 350) || undefined,
    matches: finalMatches,
  };
}

/**
 * Uploads a customer chat screenshot to Cloudinary so its HTTPS URL can be safely attached
 * to the Order document (`referencePhotos`) for packing verification without storing base64 in Firestore.
 */
export async function uploadOrderReferencePhoto(file: File): Promise<string> {
  const result = await uploadPhoto(file, {
    folder: "receipts",
    maxDimension: 800,
    quality: 0.7,
  });
  return result.url;
}
