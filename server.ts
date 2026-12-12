import express from "express";
import fs from "fs/promises";
import crypto from "crypto";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import multer from "multer";
import dotenv from "dotenv";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function sanitizeEnvApiKey(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  let cleaned = raw
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .replace(/^(?:GEMINI_API_KEY|API_KEY)\s*[:=]\s*/i, "")
    .trim()
    .replace(/^["'`]+|["'`;,]+$/g, "")
    .trim();
  const aizaMatch = cleaned.match(/AIza[0-9A-Za-z_-]{20,}/);
  if (aizaMatch?.[0]) {
    cleaned = aizaMatch[0];
  }
  if (!cleaned || cleaned.length < 10 || /\s/.test(cleaned)) return "";
  if (
    /^(MY_GEMINI_API_KEY|YOUR_API_KEY|YOUR_GEMINI_API_KEY|GEMINI_API_KEY|API_KEY|PLACEHOLDER|REPLACE_ME|CHANGEME|UNDEFINED|NULL|<[^>]+>)$/i.test(
      cleaned
    )
  ) {
    return "";
  }
  return cleaned;
}

function getCandidateGeminiApiKeys(): string[] {
  const candidates = [
    sanitizeEnvApiKey(process.env.GEMINI_API_KEY),
    sanitizeEnvApiKey(process.env.API_KEY),
  ].filter(Boolean);
  return Array.from(new Set(candidates));
}

function getServerGeminiApiKey(): string {
  return getCandidateGeminiApiKeys()[0] || "";
}

function isGeminiInvalidKeyError(error: unknown): boolean {
  const errMsg = error instanceof Error ? error.message : String(error || "");
  const errStatus =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status?: unknown }).status) || 0
      : 0;
  return (
    errMsg.includes("API_KEY_INVALID") ||
    errMsg.includes("API key not valid") ||
    errMsg.includes("PERMISSION_DENIED") ||
    errStatus === 403
  );
}

async function runWithServerGeminiClient<T>(
  runner: (ai: GoogleGenAI) => Promise<T>
): Promise<T> {
  const keys = getCandidateGeminiApiKeys();
  let lastError: unknown;
  for (let i = 0; i < keys.length; i++) {
    const ai = new GoogleGenAI({
      apiKey: keys[i],
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    try {
      return await runner(ai);
    } catch (error) {
      lastError = error;
      if (isGeminiInvalidKeyError(error) && i + 1 < keys.length) {
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new Error("API_KEY_MISSING");
}

function classifyGeminiApiError(
  error: unknown,
  featureLabel: string,
  logPrefix: string
): {
  status: number;
  error: string;
  errorCode: "API_KEY_INVALID" | "QUOTA_EXHAUSTED" | "UPSTREAM_ERROR";
} {
  const errMsg = error instanceof Error ? error.message : String(error || "");
  const errStatus =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status?: unknown }).status) || 0
      : 0;
  const redactedMsg = errMsg
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]")
    .slice(0, 260);

  if (isGeminiInvalidKeyError(error)) {
    console.warn(
      `${logPrefix}: Gemini API key rejected (${errStatus || 400}). Please check GEMINI_API_KEY in Settings > Secrets.`
    );
    return {
      status: 503,
      errorCode: "API_KEY_INVALID",
      error:
        "คีย์ Gemini API ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน กรุณาตรวจสอบหรือเลือก GEMINI_API_KEY ใหม่ในเมนู Settings > Secrets",
    };
  }

  console.error(`${logPrefix}:`, errStatus || "ERR", redactedMsg);

  const isQuota =
    errStatus === 429 ||
    errMsg.includes("429") ||
    errMsg.includes("RESOURCE_EXHAUSTED");
  if (isQuota) {
    return {
      status: 429,
      errorCode: "QUOTA_EXHAUSTED",
      error: `${featureLabel}ใช้งานเต็มโควต้าชั่วคราว กรุณาลองใหม่ภายหลัง หรือตรวจสอบแผนคีย์ใน Settings > Secrets`,
    };
  }

  return {
    status: 502,
    errorCode: "UPSTREAM_ERROR",
    error: `ไม่สามารถใช้งาน${featureLabel}ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง`,
  };
}

const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let cachedFirebaseProjectId: string | null = null;
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebaseProjectId(): Promise<string | null> {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  try {
    const raw = await fs.readFile(
      path.resolve(__dirname, "firebase-applet-config.json"),
      "utf-8"
    );
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    if (typeof parsed.projectId === "string" && parsed.projectId.trim()) {
      cachedFirebaseProjectId = parsed.projectId.trim();
      return cachedFirebaseProjectId;
    }
  } catch {
    // ignore
  }
  return null;
}

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > now) {
    return cachedFirebaseCerts.certs;
  }
  const res = await fetch(FIREBASE_CERTS_URL, {
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public certs: ${res.status}`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch
    ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1])))
    : 3600;
  cachedFirebaseCerts = {
    certs,
    expiresAt: now + ttlSec * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const json = Buffer.from(segment, "base64url").toString("utf-8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdToken(
  token: unknown
): Promise<{ uid: string; email: string | null } | null> {
  if (typeof token !== "string") return null;
  const trimmed = token.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    firebase?: { sign_in_provider?: string };
  }>(payloadB64);

  if (!header || !payload) return null;
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    return null;
  }

  const projectId = await getFirebaseProjectId();
  if (!projectId) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (typeof payload.exp !== "number" || payload.exp <= nowSec - 30) return null;
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) return null;
  if (typeof payload.sub !== "string" || !SAFE_UID_REGEX.test(payload.sub)) {
    return null;
  }
  if (payload.firebase?.sign_in_provider !== "password") {
    return null;
  }

  try {
    let certs = await getFirebasePublicCerts();
    let certPem = certs[header.kid];
    if (!certPem) {
      cachedFirebaseCerts = null;
      certs = await getFirebasePublicCerts();
      certPem = certs[header.kid];
    }
    if (!certPem) return null;

    const sigBuf = Buffer.from(sigB64, "base64url");
    const verified = crypto.verify(
      "RSA-SHA256",
      Buffer.from(`${headerB64}.${payloadB64}`, "utf8"),
      certPem,
      sigBuf
    );
    if (!verified) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
    };
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: "15mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  // --- Real-Time Live CNY -> THB Market Exchange Rate (5-min server cache) ---
  interface CachedFxRate {
    pair: string;
    rate: number;
    updatedAt: string;
    fetchedAtMs: number;
    source: string;
    isFallback: boolean;
  }

  let cachedCnyThbRate: CachedFxRate = {
    pair: "CNY/THB",
    rate: 4.95,
    updatedAt: new Date().toISOString(),
    fetchedAtMs: 0,
    source: "อัตราอ้างอิงเริ่มต้น",
    isFallback: true,
  };

  async function fetchLiveCnyThbRate(force = false): Promise<CachedFxRate> {
    const now = Date.now();
    const ageMs = now - cachedCnyThbRate.fetchedAtMs;
    const minCooldown = force ? 15_000 : 5 * 60_000;
    if (!cachedCnyThbRate.isFallback && ageMs < minCooldown) {
      return cachedCnyThbRate;
    }

    // Provider 1: Frankfurter (European Central Bank live market feed)
    try {
      const res = await fetch(
        "https://api.frankfurter.app/latest?from=CNY&to=THB",
        { signal: AbortSignal.timeout(5000) }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          rates?: { THB?: number };
          date?: string;
        };
        const rate = Number(json.rates?.THB);
        if (Number.isFinite(rate) && rate > 1 && rate < 20) {
          cachedCnyThbRate = {
            pair: "CNY/THB",
            rate: Number(rate.toFixed(4)),
            updatedAt: new Date().toISOString(),
            fetchedAtMs: now,
            source: "ECB Live FX",
            isFallback: false,
          };
          return cachedCnyThbRate;
        }
      }
    } catch {
      // Fallback to Provider 2
    }

    // Provider 2: Open Exchange Rates (open.er-api.com)
    try {
      const res = await fetch("https://open.er-api.com/v6/latest/CNY", {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          rates?: { THB?: number };
        };
        const rate = Number(json.rates?.THB);
        if (Number.isFinite(rate) && rate > 1 && rate < 20) {
          cachedCnyThbRate = {
            pair: "CNY/THB",
            rate: Number(rate.toFixed(4)),
            updatedAt: new Date().toISOString(),
            fetchedAtMs: now,
            source: "Open ER Live",
            isFallback: false,
          };
          return cachedCnyThbRate;
        }
      }
    } catch {
      // Return last known good or fallback rate
    }

    return cachedCnyThbRate;
  }

  app.get("/api/rates/cny-thb", async (req, res) => {
    const force = req.query.refresh === "1" || req.query.refresh === "true";
    const data = await fetchLiveCnyThbRate(force);
    res.json({
      ok: true,
      pair: data.pair,
      rate: data.rate,
      updatedAt: data.updatedAt,
      source: data.source,
      isFallback: data.isFallback,
    });
  });

  // --- Photo Upload API (Online-ready: local server storage + optional ImgBB CDN relay) ---
  const UPLOADS_DIR = path.resolve(__dirname, "uploads");
  await fs.mkdir(UPLOADS_DIR, { recursive: true });

  const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB
  const PHOTO_FILENAME_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif)$/;
  const ALLOWED_FOLDERS = new Set([
    "products",
    "colors",
    "delivery",
    "receipts",
    "general",
  ]);

  const uploadMiddleware = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_PHOTO_BYTES,
      files: 1,
    },
  });

  function detectImageMagicBytes(
    buf: Buffer
  ): { ext: "jpg" | "png" | "webp" | "gif"; mimeType: string } | null {
    if (buf.length < 12) return null;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: "jpg", mimeType: "image/jpeg" };
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return { ext: "png", mimeType: "image/png" };
    }
    // WEBP: RIFF....WEBP
    if (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return { ext: "webp", mimeType: "image/webp" };
    }
    // GIF: GIF87a or GIF89a
    const gifHeader = buf.subarray(0, 6).toString("ascii");
    if (gifHeader === "GIF87a" || gifHeader === "GIF89a") {
      return { ext: "gif", mimeType: "image/gif" };
    }
    return null;
  }

  function resolveSafePhotoPath(filename: string): string | null {
    if (!PHOTO_FILENAME_REGEX.test(filename)) return null;
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
    return resolved;
  }

  function mimeFromExt(ext: string): string {
    switch (ext.toLowerCase()) {
      case ".jpg":
      case ".jpeg":
        return "image/jpeg";
      case ".png":
        return "image/png";
      case ".webp":
        return "image/webp";
      case ".gif":
        return "image/gif";
      default:
        return "application/octet-stream";
    }
  }

  app.get("/api/photos/status", (_req, res) => {
    res.json({
      ready: true,
      provider: "cloudinary",
      maxSizeMb: 5,
      acceptedFormats: ["image/jpeg", "image/png", "image/webp", "image/gif"],
    });
  });

  const handlePhotoUpload: express.RequestHandler = async (req, res) => {
    try {
      const filesMap = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined;
      const uploadedFile = filesMap?.photo?.[0] || filesMap?.file?.[0];

      let rawBuffer: Buffer | null = null;
      let folder = "general";

      if (uploadedFile && uploadedFile.buffer?.length) {
        rawBuffer = uploadedFile.buffer;
        if (
          typeof req.body?.folder === "string" &&
          ALLOWED_FOLDERS.has(req.body.folder)
        ) {
          folder = req.body.folder;
        }
      } else if (req.body && typeof req.body === "object") {
        const body = req.body as {
          dataUrl?: unknown;
          image?: unknown;
          folder?: unknown;
        };
        if (typeof body.folder === "string" && ALLOWED_FOLDERS.has(body.folder)) {
          folder = body.folder;
        }
        const rawStr =
          typeof body.dataUrl === "string"
            ? body.dataUrl
            : typeof body.image === "string"
              ? body.image
              : "";
        if (rawStr) {
          const base64Part = rawStr.includes(",")
            ? rawStr.split(",")[1] || ""
            : rawStr;
          rawBuffer = Buffer.from(base64Part, "base64");
        }
      }

      if (!rawBuffer || rawBuffer.length === 0) {
        res.status(400).json({ error: "กรุณาเลือกรูปภาพที่ต้องการอัปโหลด" });
        return;
      }

      if (rawBuffer.length > MAX_PHOTO_BYTES) {
        res.status(413).json({ error: "ขนาดไฟล์รูปภาพต้องไม่เกิน 5 MB" });
        return;
      }

      const detected = detectImageMagicBytes(rawBuffer);
      if (!detected) {
        res.status(400).json({
          error: "รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WebP หรือ GIF เท่านั้น",
        });
        return;
      }

      const id = `${folder}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
      const filename = `${id}.${detected.ext}`;

      const targetPath = resolveSafePhotoPath(filename);
      if (!targetPath) {
        res.status(400).json({ error: "ชื่อไฟล์ไม่ถูกต้อง" });
        return;
      }

      await fs.writeFile(targetPath, rawBuffer);
      const relativeUrl = `/api/photos/${filename}`;
      const appBaseUrl = process.env.APP_URL?.trim().replace(/\/$/, "");
      const absoluteUrl = appBaseUrl ? `${appBaseUrl}${relativeUrl}` : relativeUrl;

      res.status(201).json({
        ok: true,
        id,
        filename,
        url: relativeUrl,
        absoluteUrl,
        mimeType: detected.mimeType,
        size: rawBuffer.length,
        storage: "server_storage",
      });
    } catch (error) {
      console.error("Photo upload error:", error);
      res.status(500).json({ error: "เกิดข้อผิดพลาดในการอัปโหลดรูปภาพ" });
    }
  };

  const photoUploadFields = uploadMiddleware.fields([
    { name: "photo", maxCount: 1 },
    { name: "file", maxCount: 1 },
  ]);

  const handleMulterOrNext: express.RequestHandler = (req, res, next) => {
    const contentType = req.headers["content-type"] || "";
    if (contentType.includes("multipart/form-data")) {
      photoUploadFields(req, res, (err) => {
        if (err) {
          const message =
            err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
              ? "ขนาดไฟล์รูปภาพต้องไม่เกิน 5 MB"
              : "รูปแบบไฟล์อัปโหลดไม่ถูกต้อง";
          res.status(400).json({ error: message });
          return;
        }
        next();
      });
    } else {
      next();
    }
  };

  const requireAuthenticatedPhotoAdmin: express.RequestHandler = async (
    req,
    res,
    next
  ) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ error: "กรุณาเข้าสู่ระบบร้านค้าก่อนจัดการรูปภาพ" });
      return;
    }
    next();
  };

  app.post(
    "/api/upload-photo",
    requireAuthenticatedPhotoAdmin,
    handleMulterOrNext,
    handlePhotoUpload
  );
  app.post(
    "/api/photos/upload",
    requireAuthenticatedPhotoAdmin,
    handleMulterOrNext,
    handlePhotoUpload
  );

  app.get("/api/photos/:filename", async (req, res) => {
    const safePath = resolveSafePhotoPath(req.params.filename || "");
    if (!safePath) {
      res.status(400).json({ error: "รหัสรูปภาพไม่ถูกต้อง" });
      return;
    }
    try {
      const fileBuf = await fs.readFile(safePath);
      const ext = path.extname(safePath);
      res.setHeader("Content-Type", mimeFromExt(ext));
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.send(fileBuf);
    } catch {
      res.setHeader("Cache-Control", "no-store");
      res.status(404).json({ error: "ไม่พบรูปภาพที่ต้องการ" });
    }
  });

  app.delete(
    "/api/photos/:filename",
    requireAuthenticatedPhotoAdmin,
    async (req, res) => {
      const safePath = resolveSafePhotoPath(req.params.filename || "");
      if (!safePath) {
        res.status(400).json({ error: "รหัสรูปภาพไม่ถูกต้อง" });
        return;
      }
      try {
        await fs.unlink(safePath);
        res.json({ ok: true });
      } catch {
        res.status(404).json({ error: "ไม่พบรูปภาพที่ต้องการลบ" });
      }
    }
  );

  // --- Same-Origin Image Proxy (Hardened allowlist + LRU cache for reliable iPad/iOS Safari loading) ---
  const ALLOWED_PROXY_IMAGE_HOSTS = new Set([
    "res.cloudinary.com",
    "i.ibb.co",
    "ibb.co",
    "image.ibb.co",
    "firebasestorage.googleapis.com",
    "storage.googleapis.com",
    "lh3.googleusercontent.com",
  ]);
  const ALLOWED_PROXY_IMAGE_MIMES = new Set([
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/avif",
  ]);
  const IMAGE_PROXY_MAX_ENTRIES = 250;
  const IMAGE_PROXY_MAX_TOTAL_BYTES = 45 * 1024 * 1024; // 45 MB RAM cap
  const IMAGE_PROXY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

  interface CachedProxyImage {
    buffer: Buffer;
    contentType: string;
    expiresAtMs: number;
  }

  type ProxyFetchOutcome =
    | { ok: true; buffer: Buffer; contentType: string }
    | { ok: false; status: number; error: string };

  const imageProxyCache = new Map<string, CachedProxyImage>();
  const imageProxyInFlight = new Map<string, Promise<ProxyFetchOutcome>>();
  let imageProxyCacheTotalBytes = 0;

  function validateAllowedImageProxyUrl(raw: unknown): URL | null {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2048) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") return null;
      if (parsed.username || parsed.password) return null;
      if (parsed.port && parsed.port !== "443") return null;
      const host = parsed.hostname.toLowerCase();
      if (!ALLOWED_PROXY_IMAGE_HOSTS.has(host)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function evictImageProxyCacheIfNeeded() {
    while (
      imageProxyCache.size > IMAGE_PROXY_MAX_ENTRIES ||
      imageProxyCacheTotalBytes > IMAGE_PROXY_MAX_TOTAL_BYTES
    ) {
      const oldestKey = imageProxyCache.keys().next().value;
      if (!oldestKey) break;
      const entry = imageProxyCache.get(oldestKey);
      imageProxyCache.delete(oldestKey);
      if (entry) {
        imageProxyCacheTotalBytes = Math.max(
          0,
          imageProxyCacheTotalBytes - entry.buffer.length
        );
      }
    }
  }

  app.get("/api/image-proxy", async (req, res) => {
    const initialUrl = validateAllowedImageProxyUrl(req.query.url);
    if (!initialUrl) {
      res.setHeader("Cache-Control", "no-store");
      res.status(400).json({ error: "URL รูปภาพไม่ได้รับอนุญาต" });
      return;
    }

    const cacheKey = initialUrl.toString();
    const now = Date.now();
    const cached = imageProxyCache.get(cacheKey);
    if (cached && cached.expiresAtMs > now) {
      // Refresh LRU position
      imageProxyCache.delete(cacheKey);
      imageProxyCache.set(cacheKey, cached);
      res.setHeader("Content-Type", cached.contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "public, max-age=604800, immutable");
      res.send(cached.buffer);
      return;
    }
    if (cached) {
      imageProxyCache.delete(cacheKey);
      imageProxyCacheTotalBytes = Math.max(
        0,
        imageProxyCacheTotalBytes - cached.buffer.length
      );
    }

    let pending = imageProxyInFlight.get(cacheKey);
    if (!pending) {
      pending = (async (): Promise<ProxyFetchOutcome> => {
        try {
          let currentUrl = initialUrl;
          let upstream: Response | null = null;

          for (let hop = 0; hop <= 2; hop++) {
            const resp = await fetch(currentUrl.toString(), {
              method: "GET",
              redirect: "manual",
              headers: {
                Accept:
                  "image/jpeg,image/png,image/webp,image/gif,image/avif,*/*;q=0.5",
                "User-Agent": "Mozilla/5.0 (compatible; DenewStockImageProxy/1.0)",
              },
              signal: AbortSignal.timeout(5500),
            });

            if (resp.status >= 300 && resp.status < 400) {
              const location = resp.headers.get("location");
              if (!location || hop === 2) {
                return {
                  ok: false,
                  status: 502,
                  error: "ไม่สามารถติดตามลิงก์รูปภาพได้",
                };
              }
              let resolvedNext: URL | null = null;
              try {
                resolvedNext = validateAllowedImageProxyUrl(
                  new URL(location, currentUrl).toString()
                );
              } catch {
                resolvedNext = null;
              }
              if (!resolvedNext) {
                return {
                  ok: false,
                  status: 403,
                  error: "ปลายทางรูปภาพไม่ได้รับอนุญาต",
                };
              }
              currentUrl = resolvedNext;
              continue;
            }

            upstream = resp;
            break;
          }

          if (!upstream || !upstream.ok) {
            return {
              ok: false,
              status: upstream?.status === 404 ? 404 : 502,
              error: "ไม่สามารถโหลดรูปภาพจากต้นทางได้",
            };
          }

          const rawContentType = (upstream.headers.get("content-type") || "")
            .split(";")[0]
            .trim()
            .toLowerCase();
          const contentLengthHeader = Number(
            upstream.headers.get("content-length") || "0"
          );
          if (
            Number.isFinite(contentLengthHeader) &&
            contentLengthHeader > MAX_PHOTO_BYTES
          ) {
            return {
              ok: false,
              status: 413,
              error: "ไฟล์รูปภาพมีขนาดใหญ่เกินกำหนด",
            };
          }

          const arrayBuf = await upstream.arrayBuffer();
          const buffer = Buffer.from(arrayBuf);
          if (buffer.length === 0 || buffer.length > MAX_PHOTO_BYTES) {
            return {
              ok: false,
              status: 502,
              error: "ข้อมูลรูปภาพไม่ถูกต้อง",
            };
          }

          const detectedMagic = detectImageMagicBytes(buffer);
          const finalMime = ALLOWED_PROXY_IMAGE_MIMES.has(rawContentType)
            ? rawContentType === "image/jpg"
              ? "image/jpeg"
              : rawContentType
            : detectedMagic?.mimeType || "";

          if (!finalMime) {
            return {
              ok: false,
              status: 415,
              error: "ไฟล์ต้นทางไม่ใช่รูปภาพที่รองรับ",
            };
          }

          if (buffer.length <= 2 * 1024 * 1024) {
            imageProxyCache.set(cacheKey, {
              buffer,
              contentType: finalMime,
              expiresAtMs: Date.now() + IMAGE_PROXY_TTL_MS,
            });
            imageProxyCacheTotalBytes += buffer.length;
            evictImageProxyCacheIfNeeded();
          }

          return { ok: true, buffer, contentType: finalMime };
        } catch {
          return {
            ok: false,
            status: 504,
            error: "หมดเวลาโหลดรูปภาพจากต้นทาง",
          };
        } finally {
          imageProxyInFlight.delete(cacheKey);
        }
      })();
      imageProxyInFlight.set(cacheKey, pending);
    }

    const outcome = await pending;
    if (!outcome.ok) {
      res.setHeader("Cache-Control", "no-store");
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    res.setHeader("Content-Type", outcome.contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    res.send(outcome.buffer);
  });

  // --- Public Customer Order Status Shares (Validated fallback alongside Firestore) ---
  const PUBLIC_SHARE_TOKEN_REGEX = /^[a-zA-Z0-9_-]{24,64}$/;
  const PUBLIC_SHARE_STATUSES = new Set([
    "pending",
    "packing",
    "ready_to_ship",
    "shipping",
    "shipped",
  ]);
  const PUBLIC_SHARE_SHIPPING_OPTIONS = new Set([
    "store_delivery",
    "carrier",
    "store_pickup",
  ]);
  const PUBLIC_SHARE_COURIERS = new Set([
    "Flash Express",
    "J&T Express",
    "Kerry Express",
    "ไปรษณีย์ไทย",
  ]);
  const PUBLIC_SHARES_MAX_ENTRIES = 500;
  const PUBLIC_SHARES_STORE_PATH = path.resolve(
    UPLOADS_DIR,
    "public-order-shares.json"
  );

  interface StoredPublicShareItem {
    name: string;
    sku: string;
    quantity: number;
    unitPriceThb: number;
    imageUrl?: string;
    picked: boolean;
    colorName?: string;
    colorHex?: string;
  }

  interface StoredPublicShare {
    shareToken: string;
    orderId: string;
    storeName: string;
    customerName: string;
    orderType?: "walk_in" | "delivery";
    status: "pending" | "packing" | "ready_to_ship" | "shipping" | "shipped";
    totalThb: number;
    createdAtLabel: string;
    updatedAtLabel: string;
    shippingOption?: "store_delivery" | "carrier" | "store_pickup";
    carrierName?: string;
    courier?: "Flash Express" | "J&T Express" | "Kerry Express" | "ไปรษณีย์ไทย";
    trackingCode?: string;
    deliveryMethod?: "photo_proof" | "cash";
    deliveryConfirmedAt?: string;
    items: StoredPublicShareItem[];
  }

  interface StoredPublicShareRecord {
    share: StoredPublicShare;
    verifiedOwnerUid?: string;
    updatedAtMs: number;
  }

  const publicOrderSharesMap = new Map<string, StoredPublicShareRecord>();

  if (PUBLIC_SHARES_STORE_PATH.startsWith(UPLOADS_DIR + path.sep)) {
    try {
      const rawFile = await fs.readFile(PUBLIC_SHARES_STORE_PATH, "utf-8");
      const parsed = JSON.parse(rawFile) as unknown;
      if (Array.isArray(parsed)) {
        for (const rec of parsed.slice(-PUBLIC_SHARES_MAX_ENTRIES)) {
          if (
            rec &&
            typeof rec === "object" &&
            typeof (rec as StoredPublicShareRecord).share?.shareToken === "string" &&
            PUBLIC_SHARE_TOKEN_REGEX.test(
              (rec as StoredPublicShareRecord).share.shareToken
            )
          ) {
            const typed = rec as StoredPublicShareRecord;
            publicOrderSharesMap.set(typed.share.shareToken, typed);
          }
        }
      }
    } catch {
      // Fresh store file on first run
    }
  }

  async function persistPublicOrderShares(): Promise<void> {
    if (!PUBLIC_SHARES_STORE_PATH.startsWith(UPLOADS_DIR + path.sep)) return;
    try {
      const records = Array.from(publicOrderSharesMap.values()).slice(
        -PUBLIC_SHARES_MAX_ENTRIES
      );
      await fs.writeFile(
        PUBLIC_SHARES_STORE_PATH,
        JSON.stringify(records),
        "utf-8"
      );
    } catch {
      // Non-fatal persistence fallback
    }
  }

  function isSafePublicShareImage(url: unknown): url is string {
    if (typeof url !== "string") return false;
    const trimmed = url.trim();
    if (!trimmed || trimmed.length > 45_000) return false;
    return (
      trimmed.startsWith("https://") ||
      trimmed.startsWith("/api/photos/") ||
      trimmed.startsWith("data:image/jpeg;base64,") ||
      trimmed.startsWith("data:image/png;base64,") ||
      trimmed.startsWith("data:image/webp;base64,")
    );
  }

  function sanitizeIncomingPublicShare(raw: unknown): StoredPublicShare | null {
    if (!raw || typeof raw !== "object") return null;
    const body = raw as Record<string, unknown>;
    const shareToken =
      typeof body.shareToken === "string" ? body.shareToken.trim() : "";
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shareToken)) return null;

    const orderId =
      typeof body.orderId === "string" ? body.orderId.trim().slice(0, 128) : "";
    if (!orderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) return null;

    const status = typeof body.status === "string" ? body.status : "";
    if (!PUBLIC_SHARE_STATUSES.has(status)) return null;

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 50) return null;

    const safeItems: StoredPublicShareItem[] = [];
    for (const item of rawItems) {
      if (!item || typeof item !== "object") continue;
      const it = item as Record<string, unknown>;
      const name = String(it.name || "").trim().slice(0, 160);
      const sku = String(it.sku || "").trim().slice(0, 64);
      const qty = Math.round(Number(it.quantity));
      const unitPrice = Number(it.unitPriceThb);
      if (
        !name ||
        !sku ||
        !Number.isFinite(qty) ||
        qty < 1 ||
        qty > 100_000 ||
        !Number.isFinite(unitPrice) ||
        unitPrice < 0 ||
        unitPrice > 10_000_000
      ) {
        continue;
      }
      const cleanItem: StoredPublicShareItem = {
        name,
        sku,
        quantity: qty,
        unitPriceThb: unitPrice,
        picked: Boolean(it.picked),
      };
      if (isSafePublicShareImage(it.imageUrl)) {
        cleanItem.imageUrl = it.imageUrl.trim();
      }
      if (typeof it.colorName === "string" && it.colorName.trim()) {
        cleanItem.colorName = it.colorName.trim().slice(0, 40);
      }
      if (typeof it.colorHex === "string" && it.colorHex.trim()) {
        cleanItem.colorHex = it.colorHex.trim().slice(0, 16);
      }
      safeItems.push(cleanItem);
    }

    if (safeItems.length === 0) return null;

    const totalThb = Number(body.totalThb);
    if (!Number.isFinite(totalThb) || totalThb < 0 || totalThb > 10_000_000) {
      return null;
    }

    const sanitized: StoredPublicShare = {
      shareToken,
      orderId,
      storeName:
        (typeof body.storeName === "string" ? body.storeName.trim() : "").slice(
          0,
          80
        ) || "DénewStock",
      customerName:
        (typeof body.customerName === "string"
          ? body.customerName.trim()
          : ""
        ).slice(0, 120) || "ลูกค้า",
      status: status as StoredPublicShare["status"],
      totalThb,
      createdAtLabel:
        (typeof body.createdAtLabel === "string"
          ? body.createdAtLabel.trim()
          : ""
        ).slice(0, 60) || "วันนี้",
      updatedAtLabel:
        (typeof body.updatedAtLabel === "string"
          ? body.updatedAtLabel.trim()
          : ""
        ).slice(0, 60) || "อัปเดตล่าสุด",
      items: safeItems,
    };

    if (body.orderType === "walk_in" || body.orderType === "delivery") {
      sanitized.orderType = body.orderType;
    }
    if (
      typeof body.shippingOption === "string" &&
      PUBLIC_SHARE_SHIPPING_OPTIONS.has(body.shippingOption)
    ) {
      sanitized.shippingOption =
        body.shippingOption as StoredPublicShare["shippingOption"];
    }
    if (typeof body.carrierName === "string" && body.carrierName.trim()) {
      sanitized.carrierName = body.carrierName.trim().slice(0, 80);
    }
    if (
      typeof body.courier === "string" &&
      PUBLIC_SHARE_COURIERS.has(body.courier)
    ) {
      sanitized.courier = body.courier as StoredPublicShare["courier"];
    }
    if (typeof body.trackingCode === "string" && body.trackingCode.trim()) {
      sanitized.trackingCode = body.trackingCode.trim().slice(0, 64);
    }
    if (body.deliveryMethod === "photo_proof" || body.deliveryMethod === "cash") {
      sanitized.deliveryMethod = body.deliveryMethod;
    }
    if (
      typeof body.deliveryConfirmedAt === "string" &&
      body.deliveryConfirmedAt.trim()
    ) {
      sanitized.deliveryConfirmedAt = body.deliveryConfirmedAt
        .trim()
        .slice(0, 60);
    }

    return sanitized;
  }

  app.post("/api/public-orders", async (req, res) => {
    try {
      const authHeader = req.header("authorization") || "";
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res
          .status(401)
          .json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าเพื่อสร้างลิงก์ออเดอร์" });
        return;
      }

      const cleanShare = sanitizeIncomingPublicShare(req.body);
      if (!cleanShare) {
        res.status(400).json({ ok: false, error: "ข้อมูลสรุปออเดอร์ไม่ถูกต้อง" });
        return;
      }

      const existing = publicOrderSharesMap.get(cleanShare.shareToken);
      if (
        existing?.verifiedOwnerUid &&
        existing.verifiedOwnerUid !== verified.uid
      ) {
        res
          .status(403)
          .json({ ok: false, error: "ไม่มีสิทธิ์แก้ไขลิงก์ออเดอร์นี้" });
        return;
      }

      // Refresh LRU insertion order
      publicOrderSharesMap.delete(cleanShare.shareToken);
      publicOrderSharesMap.set(cleanShare.shareToken, {
        share: cleanShare,
        verifiedOwnerUid: verified.uid,
        updatedAtMs: Date.now(),
      });

      while (publicOrderSharesMap.size > PUBLIC_SHARES_MAX_ENTRIES) {
        const oldestKey = publicOrderSharesMap.keys().next().value;
        if (!oldestKey) break;
        publicOrderSharesMap.delete(oldestKey);
      }

      await persistPublicOrderShares();
      res.json({ ok: true, shareToken: cleanShare.shareToken });
    } catch {
      res
        .status(500)
        .json({ ok: false, error: "ไม่สามารถบันทึกลิงก์ออเดอร์ได้" });
    }
  });

  app.get("/api/public-orders/:token", (req, res) => {
    const token = (req.params.token || "").trim();
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(token)) {
      res.status(400).json({ ok: false, error: "รหัสลิงก์ออเดอร์ไม่ถูกต้อง" });
      return;
    }
    const record = publicOrderSharesMap.get(token);
    if (!record) {
      res.status(404).json({ ok: false, error: "ไม่พบข้อมูลออเดอร์นี้" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      share: {
        ...record.share,
        ownerUid: "",
      },
    });
  });

  app.delete("/api/public-orders/:token", async (req, res) => {
    const token = (req.params.token || "").trim();
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(token)) {
      res.status(400).json({ ok: false, error: "รหัสลิงก์ออเดอร์ไม่ถูกต้อง" });
      return;
    }

    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res
        .status(401)
        .json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าเพื่อลบลิงก์ออเดอร์" });
      return;
    }

    const existing = publicOrderSharesMap.get(token);
    if (!existing) {
      res.json({ ok: true });
      return;
    }
    if (
      existing.verifiedOwnerUid &&
      existing.verifiedOwnerUid !== verified.uid
    ) {
      res
        .status(403)
        .json({ ok: false, error: "ไม่มีสิทธิ์ลบลิงก์ออเดอร์นี้" });
      return;
    }

    publicOrderSharesMap.delete(token);
    await persistPublicOrderShares();
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);

  const escapeHtmlAttr = (value: string): string =>
    value
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const resolveRequestOrigin = (req: express.Request): string => {
    const forwardedHost = (req.header("x-forwarded-host") || "")
      .split(",")[0]
      .trim();
    const rawHost = forwardedHost || (req.get("host") || "").trim();
    const safeHost = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost)
      ? rawHost
      : "";
    if (safeHost) {
      const forwardedProto = (req.header("x-forwarded-proto") || "")
        .split(",")[0]
        .trim()
        .toLowerCase();
      const isLocal =
        safeHost.startsWith("localhost") || safeHost.startsWith("127.0.0.1");
      const proto =
        forwardedProto === "https" || forwardedProto === "http"
          ? forwardedProto
          : isLocal
            ? "http"
            : "https";
      return `${proto}://${safeHost}`;
    }
    const envUrl = (process.env.APP_URL || "").trim().replace(/\/$/, "");
    if (/^https?:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(envUrl)) {
      return envUrl;
    }
    return `http://localhost:${PORT}`;
  };

  // --- LINE Official Account (LINE Messaging API) Notifications & Webhook ---
  const LINE_TARGET_ID_REGEX = /^[UCR][0-9a-fA-F]{16,63}$/;
  const LINE_DESTINATIONS_FILE = path.resolve(
    __dirname,
    "data",
    "line-oa-destinations.json"
  );

  interface StoredLineDestination {
    id: string;
    type: "user" | "group" | "room";
    label: string;
    lastSeenAt: string;
  }

  const recentLineDestinationsMap = new Map<string, StoredLineDestination>();

  const loadLineDestinations = async () => {
    try {
      const raw = await fs.readFile(LINE_DESTINATIONS_FILE, "utf-8");
      const parsed = JSON.parse(raw) as StoredLineDestination[];
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(0, 30)) {
          if (item && typeof item.id === "string" && LINE_TARGET_ID_REGEX.test(item.id)) {
            recentLineDestinationsMap.set(item.id, item);
          }
        }
      }
    } catch {
      // Fresh startup without persisted destinations
    }
  };

  const persistLineDestinations = async () => {
    try {
      await fs.mkdir(path.dirname(LINE_DESTINATIONS_FILE), { recursive: true });
      const list = Array.from(recentLineDestinationsMap.values()).slice(0, 30);
      await fs.writeFile(LINE_DESTINATIONS_FILE, JSON.stringify(list), "utf-8");
    } catch {
      // Non-fatal persistence failure
    }
  };

  await loadLineDestinations();

  const getLineOaChannelToken = (): string =>
    (process.env.LINE_OA_CHANNEL_ACCESS_TOKEN || "").trim();

  const getLineOaChannelSecret = (): string =>
    (process.env.LINE_OA_CHANNEL_SECRET || "").trim();

  const getLineOaEnvTargetId = (): string => {
    const raw = (process.env.LINE_OA_TARGET_ID || "").trim();
    return LINE_TARGET_ID_REGEX.test(raw) ? raw : "";
  };

  const resolveLineTargetId = (requestedTargetId?: string): string => {
    const clean = typeof requestedTargetId === "string" ? requestedTargetId.trim() : "";
    if (LINE_TARGET_ID_REGEX.test(clean)) return clean;
    return getLineOaEnvTargetId();
  };

  const formatShippingLabelTh = (option?: string): string => {
    if (option === "store_delivery") return "ส่งถึงหน้าร้าน";
    if (option === "store_pickup") return "มารับหน้าร้าน";
    return "ส่งขนส่ง";
  };

  interface LineOrderAlertPayload {
    targetId?: string;
    storeName: string;
    sourceLabel: string;
    orderId: string;
    shareToken?: string;
    customerName: string;
    customerPhone?: string;
    shippingOption?: string;
    shippingAddress?: string;
    note?: string;
    totalThb: number;
    originUrl: string;
    items: {
      name: string;
      sku: string;
      colorName?: string;
      quantity: number;
      unitPriceThb: number;
    }[];
  }

  const sendLineOaPushOrderFlex = async (
    payload: LineOrderAlertPayload
  ): Promise<{ ok: boolean; skipped?: boolean; error?: string }> => {
    const token = getLineOaChannelToken();
    if (!token) {
      return {
        ok: false,
        skipped: true,
        error: "ยังไม่ได้ตั้งค่า LINE_OA_CHANNEL_ACCESS_TOKEN ใน Secrets ของเซิร์ฟเวอร์",
      };
    }

    const to = resolveLineTargetId(payload.targetId);
    if (!to) {
      return {
        ok: false,
        skipped: true,
        error: "ยังไม่ได้ระบุรหัสปลายทาง LINE OA (User ID / Group ID ที่ขึ้นต้นด้วย U หรือ C)",
      };
    }

    const totalPieces = payload.items.reduce(
      (sum, item) => sum + Math.max(1, Number(item.quantity) || 1),
      0
    );
    const formattedTotal = `฿${Math.max(0, Number(payload.totalThb) || 0).toLocaleString("th-TH")}`;
    const altText = `ออเดอร์ใหม่ #${payload.orderId} · ${payload.customerName} · ${formattedTotal} (${totalPieces} ชิ้น)`.slice(
      0,
      390
    );

    const visibleItems = payload.items.slice(0, 8);
    const itemRows: Record<string, unknown>[] = visibleItems.map((item) => {
      const colorText = item.colorName ? ` (${item.colorName})` : "";
      const lineTotal =
        Math.max(1, Number(item.quantity) || 1) *
        Math.max(0, Number(item.unitPriceThb) || 0);
      return {
        type: "box",
        layout: "horizontal",
        spacing: "sm",
        contents: [
          {
            type: "text",
            text: `${item.name}${colorText} x${item.quantity}`.slice(0, 80),
            size: "sm",
            color: "#334155",
            flex: 5,
            wrap: true,
          },
          {
            type: "text",
            text: `฿${lineTotal.toLocaleString("th-TH")}`,
            size: "sm",
            color: "#0f172a",
            weight: "bold",
            align: "end",
            flex: 2,
          },
        ],
      };
    });

    if (payload.items.length > visibleItems.length) {
      itemRows.push({
        type: "text",
        text: `+ อีก ${payload.items.length - visibleItems.length} รายการ`,
        size: "xs",
        color: "#64748b",
      });
    }

    const infoRows: Record<string, unknown>[] = [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "ลูกค้า", size: "xs", color: "#64748b", flex: 2 },
          {
            type: "text",
            text: payload.customerName.slice(0, 80),
            size: "sm",
            color: "#0f172a",
            weight: "bold",
            flex: 5,
            wrap: true,
          },
        ],
      },
    ];

    if (payload.customerPhone && payload.customerPhone.trim()) {
      infoRows.push({
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "เบอร์โทร", size: "xs", color: "#64748b", flex: 2 },
          {
            type: "text",
            text: payload.customerPhone.trim().slice(0, 40),
            size: "sm",
            color: "#0f172a",
            flex: 5,
          },
        ],
      });
    }

    infoRows.push({
      type: "box",
      layout: "horizontal",
      contents: [
        { type: "text", text: "การจัดส่ง", size: "xs", color: "#64748b", flex: 2 },
        {
          type: "text",
          text: formatShippingLabelTh(payload.shippingOption),
          size: "sm",
          color: "#0f172a",
          flex: 5,
        },
      ],
    });

    if (payload.shippingAddress && payload.shippingAddress.trim()) {
      infoRows.push({
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "ที่อยู่", size: "xs", color: "#64748b", flex: 2 },
          {
            type: "text",
            text: payload.shippingAddress.trim().slice(0, 220),
            size: "xs",
            color: "#334155",
            flex: 5,
            wrap: true,
          },
        ],
      });
    }

    if (payload.note && payload.note.trim()) {
      infoRows.push({
        type: "box",
        layout: "horizontal",
        contents: [
          { type: "text", text: "หมายเหตุ", size: "xs", color: "#64748b", flex: 2 },
          {
            type: "text",
            text: payload.note.trim().slice(0, 200),
            size: "xs",
            color: "#9a3412",
            flex: 5,
            wrap: true,
          },
        ],
      });
    }

    const actionUrl =
      payload.shareToken && PUBLIC_SHARE_TOKEN_REGEX.test(payload.shareToken)
        ? `${payload.originUrl}/?track=${encodeURIComponent(payload.shareToken)}`
        : `${payload.originUrl}/`;
    const isHttpsActionUrl = actionUrl.startsWith("https://");

    const flexBubble: Record<string, unknown> = {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#FFC2DA",
        paddingAll: "16px",
        contents: [
          {
            type: "text",
            text: `${payload.storeName.slice(0, 40)} · ${payload.sourceLabel.slice(0, 30)}`,
            size: "xs",
            color: "#781A44",
            weight: "bold",
          },
          {
            type: "text",
            text: `ออเดอร์ใหม่ #${payload.orderId}`,
            size: "lg",
            color: "#781A44",
            weight: "bold",
            margin: "xs",
          },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "md",
        paddingAll: "16px",
        contents: [
          {
            type: "box",
            layout: "vertical",
            spacing: "xs",
            contents: infoRows,
          },
          { type: "separator", color: "#E2E8F0" },
          {
            type: "text",
            text: `รายการสินค้า (${totalPieces} ชิ้น)`,
            size: "xs",
            weight: "bold",
            color: "#64748b",
          },
          {
            type: "box",
            layout: "vertical",
            spacing: "xs",
            contents: itemRows,
          },
          { type: "separator", color: "#E2E8F0" },
          {
            type: "box",
            layout: "horizontal",
            contents: [
              {
                type: "text",
                text: "ยอดรวมสุทธิ",
                size: "sm",
                weight: "bold",
                color: "#0f172a",
              },
              {
                type: "text",
                text: formattedTotal,
                size: "lg",
                weight: "bold",
                color: "#C94D7F",
                align: "end",
              },
            ],
          },
        ],
      },
    };

    if (isHttpsActionUrl) {
      flexBubble.footer = {
        type: "box",
        layout: "vertical",
        paddingAll: "12px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#C94D7F",
            height: "sm",
            action: {
              type: "uri",
              label: payload.shareToken ? "เปิดดูสถานะออเดอร์" : "เปิดแอป DénewStock",
              uri: actionUrl,
            },
          },
        ],
      };
    }

    try {
      const response = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          to,
          messages: [
            {
              type: "flex",
              altText,
              contents: flexBubble,
            },
          ],
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        return {
          ok: false,
          error: `LINE API ตอบกลับสถานะ ${response.status}${errBody ? `: ${errBody.slice(0, 140)}` : ""}`,
        };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "เชื่อมต่อ LINE Messaging API ไม่สำเร็จ" };
    }
  };

  // LINE OA Webhook: captures User ID / Group ID and replies to "/id"
  app.post("/api/line/webhook", async (req, res) => {
    const channelSecret = getLineOaChannelSecret();
    if (channelSecret) {
      const sigHeader = (req.header("x-line-signature") || "").trim();
      const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
      if (!sigHeader || !rawBody) {
        res.status(401).json({ ok: false, error: "Invalid LINE signature" });
        return;
      }
      const expectedSig = crypto
        .createHmac("sha256", channelSecret)
        .update(rawBody)
        .digest("base64");
      const a = Buffer.from(sigHeader);
      const b = Buffer.from(expectedSig);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ ok: false, error: "Signature mismatch" });
        return;
      }
    }

    const events = Array.isArray(req.body?.events) ? req.body.events : [];
    const nowLabel = new Date().toLocaleString("th-TH", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });

    let updated = false;
    const token = getLineOaChannelToken();

    for (const evt of events.slice(0, 20)) {
      if (!evt || typeof evt !== "object") continue;
      const source = (evt as { source?: Record<string, unknown> }).source;
      if (!source || typeof source !== "object") continue;

      let destId = "";
      let destType: "user" | "group" | "room" = "user";
      let destLabel = "แชทส่วนตัว LINE";

      if (typeof source.groupId === "string" && LINE_TARGET_ID_REGEX.test(source.groupId)) {
        destId = source.groupId;
        destType = "group";
        destLabel = `กลุ่ม LINE (${destId.slice(0, 6)}...${destId.slice(-4)})`;
      } else if (typeof source.roomId === "string" && LINE_TARGET_ID_REGEX.test(source.roomId)) {
        destId = source.roomId;
        destType = "room";
        destLabel = `ห้องแชท LINE (${destId.slice(0, 6)}...${destId.slice(-4)})`;
      } else if (typeof source.userId === "string" && LINE_TARGET_ID_REGEX.test(source.userId)) {
        destId = source.userId;
        destType = "user";
        destLabel = `บัญชี LINE (${destId.slice(0, 6)}...${destId.slice(-4)})`;
      }

      if (destId) {
        recentLineDestinationsMap.delete(destId);
        recentLineDestinationsMap.set(destId, {
          id: destId,
          type: destType,
          label: destLabel,
          lastSeenAt: nowLabel,
        });
        updated = true;

        const msg = (evt as { message?: { type?: string; text?: string }; replyToken?: string }).message;
        const replyToken = (evt as { replyToken?: string }).replyToken;
        const text = typeof msg?.text === "string" ? msg.text.trim().toLowerCase() : "";
        if (
          token &&
          typeof replyToken === "string" &&
          replyToken.length > 0 &&
          (text === "/id" || text === "id" || text === "เช็คไอดี" || text === "เช็กไอดี")
        ) {
          void fetch("https://api.line.me/v2/bot/message/reply", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              replyToken,
              messages: [
                {
                  type: "text",
                  text: `รหัสปลายทางสำหรับเชื่อมแจ้งเตือน DénewStock (${destType === "group" ? "Group ID" : "User ID"}):\n${destId}`,
                },
              ],
            }),
            signal: AbortSignal.timeout(6000),
          }).catch(() => {});
        }
      }
    }

    if (updated) {
      await persistLineDestinations();
    }
    res.status(200).json({ ok: true });
  });

  app.get("/api/line-oa/status", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const origin = resolveRequestOrigin(req);
    const envTargetId = getLineOaEnvTargetId();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      tokenConfigured: getLineOaChannelToken().length > 0,
      secretConfigured: getLineOaChannelSecret().length > 0,
      envTargetId,
      webhookUrl: `${origin}/api/line/webhook`,
      recentDestinations: Array.from(recentLineDestinationsMap.values()).reverse(),
    });
  });

  app.post("/api/line-oa/test", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const body = req.body as { targetId?: string; storeName?: string };
    const result = await sendLineOaPushOrderFlex({
      targetId: typeof body?.targetId === "string" ? body.targetId : "",
      storeName:
        typeof body?.storeName === "string" && body.storeName.trim()
          ? body.storeName.trim().slice(0, 80)
          : "DénewStock",
      sourceLabel: "ทดสอบเชื่อมต่อสำเร็จ",
      orderId: "TEST-001",
      customerName: "ทดสอบการแจ้งเตือน LINE OA",
      customerPhone: "081-234-5678",
      shippingOption: "carrier",
      shippingAddress: "ระบบพร้อมส่งแจ้งเตือนออเดอร์ใหม่ทุกครั้งอัตโนมัติ",
      totalThb: 590,
      originUrl: resolveRequestOrigin(req),
      items: [
        {
          name: "กระเป๋าแฟชั่นตัวอย่าง (ทดสอบระบบ)",
          sku: "TEST-SKU",
          colorName: "ชมพูพาสเทล",
          quantity: 1,
          unitPriceThb: 590,
        },
      ],
    });

    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      message: "ส่งข้อความทดสอบไปยัง LINE OA เรียบร้อยแล้ว กรุณาตรวจสอบในแอป LINE",
    });
  });

  app.post("/api/line-oa/notify-order", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const body = req.body as Partial<LineOrderAlertPayload>;
    if (!body || typeof body.orderId !== "string" || !Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ ok: false, error: "ข้อมูลออเดอร์ไม่ครบถ้วน" });
      return;
    }

    const result = await sendLineOaPushOrderFlex({
      targetId: typeof body.targetId === "string" ? body.targetId : "",
      storeName:
        typeof body.storeName === "string" && body.storeName.trim()
          ? body.storeName.trim().slice(0, 80)
          : "DénewStock",
      sourceLabel:
        typeof body.sourceLabel === "string" && body.sourceLabel.trim()
          ? body.sourceLabel.trim().slice(0, 40)
          : "ออเดอร์ใหม่จากหน้าร้าน",
      orderId: body.orderId.trim().slice(0, 64),
      shareToken: typeof body.shareToken === "string" ? body.shareToken.trim() : "",
      customerName:
        typeof body.customerName === "string" && body.customerName.trim()
          ? body.customerName.trim().slice(0, 120)
          : "ลูกค้าทั่วไป",
      customerPhone: typeof body.customerPhone === "string" ? body.customerPhone : "",
      shippingOption: typeof body.shippingOption === "string" ? body.shippingOption : "carrier",
      shippingAddress: typeof body.shippingAddress === "string" ? body.shippingAddress : "",
      note: typeof body.note === "string" ? body.note : "",
      totalThb: Math.max(0, Math.min(10_000_000, Number(body.totalThb) || 0)),
      originUrl: resolveRequestOrigin(req),
      items: body.items.slice(0, 20).map((item) => ({
        name: String(item.name || "สินค้า").slice(0, 120),
        sku: String(item.sku || "SKU").slice(0, 64),
        colorName: typeof item.colorName === "string" ? item.colorName.slice(0, 40) : undefined,
        quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
        unitPriceThb: Math.max(0, Number(item.unitPriceThb) || 0),
      })),
    });

    res.json(result);
  });

  // --- Public Customer Storefront Catalogs & Incoming Self-Orders ---
  const PUBLIC_SHOPS_FILE = path.resolve(__dirname, "data", "public-shops.json");
  const PUBLIC_SHOP_ORDERS_FILE = path.resolve(
    __dirname,
    "data",
    "public-shop-orders.json"
  );

  interface StoredPublicShopProduct {
    id: string;
    name: string;
    sku: string;
    category: string;
    stock: number;
    sellPriceThb: number;
    imageUrl?: string;
    colors?: { name: string; hex: string; stock?: number; imageUrl?: string }[];
    size?: string;
    material?: string;
    usageStyle?: string;
    targetGender?: string;
    searchTags?: string;
  }

  interface StoredPublicShopRecord {
    shopToken: string;
    verifiedOwnerUid: string;
    storeName: string;
    enabled: boolean;
    promptPayId?: string;
    promptPayName?: string;
    shopWelcomeNote?: string;
    categories: string[];
    products: StoredPublicShopProduct[];
    updatedAtLabel: string;
    lineOaTargetId?: string;
    lineOaNotifyEnabled: boolean;
    updatedAtMs: number;
  }

  interface StoredIncomingShopOrder {
    orderId: string;
    shopToken: string;
    ownerUid: string;
    shareToken: string;
    customerName: string;
    customerPhone: string;
    customerLineId?: string;
    shippingOption: "store_delivery" | "carrier" | "store_pickup";
    shippingAddress?: string;
    note?: string;
    totalThb: number;
    status: "new" | "imported" | "rejected";
    createdAtLabel: string;
    items: {
      productId: string;
      name: string;
      sku: string;
      quantity: number;
      unitPriceThb: number;
      imageUrl?: string;
      colorName?: string;
      colorHex?: string;
    }[];
  }

  const publicShopsMap = new Map<string, StoredPublicShopRecord>();
  const publicShopOrdersMap = new Map<string, StoredIncomingShopOrder[]>();
  const shopOrderRateLimitMap = new Map<string, { count: number; resetAt: number }>();

  const loadPublicShops = async () => {
    try {
      const raw = await fs.readFile(PUBLIC_SHOPS_FILE, "utf-8");
      const parsed = JSON.parse(raw) as StoredPublicShopRecord[];
      if (Array.isArray(parsed)) {
        for (const shop of parsed.slice(0, 200)) {
          if (shop && PUBLIC_SHARE_TOKEN_REGEX.test(shop.shopToken)) {
            publicShopsMap.set(shop.shopToken, shop);
          }
        }
      }
    } catch {
      // Fresh start
    }
    try {
      const rawOrders = await fs.readFile(PUBLIC_SHOP_ORDERS_FILE, "utf-8");
      const parsedOrders = JSON.parse(rawOrders) as Record<
        string,
        StoredIncomingShopOrder[]
      >;
      if (parsedOrders && typeof parsedOrders === "object") {
        for (const [token, list] of Object.entries(parsedOrders)) {
          if (PUBLIC_SHARE_TOKEN_REGEX.test(token) && Array.isArray(list)) {
            publicShopOrdersMap.set(token, list.slice(0, 200));
          }
        }
      }
    } catch {
      // Fresh start
    }
  };

  const persistPublicShops = async () => {
    try {
      await fs.mkdir(path.dirname(PUBLIC_SHOPS_FILE), { recursive: true });
      await fs.writeFile(
        PUBLIC_SHOPS_FILE,
        JSON.stringify(Array.from(publicShopsMap.values()).slice(0, 200)),
        "utf-8"
      );
    } catch {
      // Non-fatal
    }
  };

  const persistPublicShopOrders = async () => {
    try {
      await fs.mkdir(path.dirname(PUBLIC_SHOP_ORDERS_FILE), { recursive: true });
      const obj: Record<string, StoredIncomingShopOrder[]> = {};
      for (const [token, list] of publicShopOrdersMap.entries()) {
        obj[token] = list.slice(0, 200);
      }
      await fs.writeFile(PUBLIC_SHOP_ORDERS_FILE, JSON.stringify(obj), "utf-8");
    } catch {
      // Non-fatal
    }
  };

  await loadPublicShops();

  app.put("/api/public-shop/:shopToken", async (req, res) => {
    const shopToken = (req.params.shopToken || "").trim();
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shopToken)) {
      res.status(400).json({ ok: false, error: "รหัสลิงก์หน้าร้านไม่ถูกต้อง" });
      return;
    }

    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const existing = publicShopsMap.get(shopToken);
    if (existing && existing.verifiedOwnerUid !== verified.uid) {
      res.status(403).json({ ok: false, error: "ไม่มีสิทธิ์แก้ไขหน้าร้านนี้" });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const rawProducts = Array.isArray(body.products) ? body.products : [];
    const safeProducts: StoredPublicShopProduct[] = rawProducts
      .slice(0, 2000)
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
      .map((p) => {
        const clean: StoredPublicShopProduct = {
          id: String(p.id || "").trim().slice(0, 128),
          name: String(p.name || "สินค้า").trim().slice(0, 160) || "สินค้า",
          sku: String(p.sku || "SKU").trim().slice(0, 64) || "SKU",
          category: String(p.category || "ทั่วไป").trim().slice(0, 80) || "ทั่วไป",
          stock: Math.max(0, Math.min(1_000_000, Math.round(Number(p.stock) || 0))),
          sellPriceThb: Math.max(
            0,
            Math.min(10_000_000, Number((Number(p.sellPriceThb) || 0).toFixed(2)))
          ),
        };
        if (typeof p.imageUrl === "string" && isSafePublicShareImage(p.imageUrl)) {
          clean.imageUrl = p.imageUrl.trim();
        }
        if (Array.isArray(p.colors)) {
          const colors = p.colors
            .slice(0, 20)
            .filter(
              (c): c is Record<string, unknown> =>
                Boolean(c && typeof c === "object" && typeof c.name === "string" && c.name.trim())
            )
            .map((c) => {
              const colorObj: {
                name: string;
                hex: string;
                stock?: number;
                imageUrl?: string;
              } = {
                name: String(c.name).trim().slice(0, 40),
                hex:
                  typeof c.hex === "string" && c.hex.trim()
                    ? c.hex.trim().slice(0, 16)
                    : "#94a3b8",
              };
              if (typeof c.stock === "number" && Number.isFinite(c.stock)) {
                colorObj.stock = Math.max(0, Math.min(1_000_000, Math.round(c.stock)));
              }
              if (typeof c.imageUrl === "string" && isSafePublicShareImage(c.imageUrl)) {
                colorObj.imageUrl = c.imageUrl.trim();
              }
              return colorObj;
            });
          if (colors.length > 0) clean.colors = colors;
        }
        if (typeof p.size === "string" && p.size.trim()) {
          clean.size = p.size.trim().slice(0, 100);
        }
        if (typeof p.material === "string" && p.material.trim()) {
          clean.material = p.material.trim().slice(0, 100);
        }
        if (typeof p.usageStyle === "string" && p.usageStyle.trim()) {
          clean.usageStyle = p.usageStyle.trim().slice(0, 100);
        }
        if (typeof p.targetGender === "string" && p.targetGender.trim()) {
          clean.targetGender = p.targetGender.trim().slice(0, 60);
        }
        if (typeof p.searchTags === "string" && p.searchTags.trim()) {
          clean.searchTags = p.searchTags.trim().slice(0, 300);
        }
        return clean;
      })
      .filter((p) => p.id.length > 0);

    const record: StoredPublicShopRecord = {
      shopToken,
      verifiedOwnerUid: verified.uid,
      storeName:
        (typeof body.storeName === "string" ? body.storeName.trim() : "").slice(0, 80) ||
        "DénewStock",
      enabled: body.enabled !== false,
      promptPayId:
        typeof body.promptPayId === "string" && body.promptPayId.trim()
          ? body.promptPayId.trim().slice(0, 20)
          : undefined,
      promptPayName:
        typeof body.promptPayName === "string" && body.promptPayName.trim()
          ? body.promptPayName.trim().slice(0, 80)
          : undefined,
      shopWelcomeNote:
        typeof body.shopWelcomeNote === "string" && body.shopWelcomeNote.trim()
          ? body.shopWelcomeNote.trim().slice(0, 240)
          : undefined,
      categories: Array.isArray(body.categories)
        ? body.categories
            .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
            .map((c) => c.trim().slice(0, 80))
            .slice(0, 100)
        : [],
      products: safeProducts,
      updatedAtLabel:
        (typeof body.updatedAtLabel === "string" ? body.updatedAtLabel.trim() : "").slice(0, 60) ||
        "อัปเดตล่าสุด",
      lineOaTargetId:
        typeof body.lineOaTargetId === "string" &&
        LINE_TARGET_ID_REGEX.test(body.lineOaTargetId.trim())
          ? body.lineOaTargetId.trim()
          : undefined,
      lineOaNotifyEnabled: body.lineOaNotifyEnabled !== false,
      updatedAtMs: Date.now(),
    };

    publicShopsMap.set(shopToken, record);
    await persistPublicShops();
    res.json({ ok: true, shopToken });
  });

  app.get("/api/public-shop/:shopToken", (req, res) => {
    const shopToken = (req.params.shopToken || "").trim();
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shopToken)) {
      res.status(400).json({ ok: false, error: "ลิงก์หน้าร้านไม่ถูกต้อง" });
      return;
    }
    const record = publicShopsMap.get(shopToken);
    if (!record) {
      res.status(404).json({ ok: false, error: "ไม่พบหน้าร้านออนไลน์นี้" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      shop: {
        shopToken: record.shopToken,
        ownerUid: "",
        storeName: record.storeName,
        enabled: record.enabled,
        promptPayId: record.promptPayId,
        promptPayName: record.promptPayName,
        shopWelcomeNote: record.shopWelcomeNote,
        categories: record.categories,
        products: record.products,
        updatedAtLabel: record.updatedAtLabel,
      },
    });
  });

  // --- Allowlisted Image Thumbnail Helper (used by Server-side Product Auto-Tags) ---
  async function fetchAllowlistedThumbnailInlineData(
    rawUrl: string
  ): Promise<{ mimeType: string; data: string } | null> {
    const validUrl = validateAllowedImageProxyUrl(rawUrl);
    if (!validUrl) return null;
    const cacheKey = validUrl.toString();
    const now = Date.now();
    const cached = imageProxyCache.get(cacheKey);
    if (cached && cached.expiresAtMs > now && cached.buffer.length <= 1_500_000) {
      return {
        mimeType: cached.contentType,
        data: cached.buffer.toString("base64"),
      };
    }

    try {
      let currentUrl = validUrl;
      let upstream: Response | null = null;
      for (let hop = 0; hop <= 1; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          method: "GET",
          redirect: "manual",
          headers: {
            Accept: "image/jpeg,image/png,image/webp,*/*;q=0.5",
            "User-Agent": "Mozilla/5.0 (compatible; DenewStockVisualSearch/1.0)",
          },
          signal: AbortSignal.timeout(2500),
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get("location");
          if (!loc || hop === 1) return null;
          const nextUrl = validateAllowedImageProxyUrl(
            new URL(loc, currentUrl).toString()
          );
          if (!nextUrl) return null;
          currentUrl = nextUrl;
          continue;
        }
        upstream = resp;
        break;
      }
      if (!upstream || !upstream.ok) return null;
      const arr = await upstream.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length === 0 || buf.length > 1_500_000) return null;
      const detected = detectImageMagicBytes(buf);
      if (!detected) return null;
      imageProxyCache.set(cacheKey, {
        buffer: buf,
        contentType: detected.mimeType,
        expiresAtMs: now + IMAGE_PROXY_TTL_MS,
      });
      imageProxyCacheTotalBytes += buf.length;
      evictImageProxyCacheIfNeeded();
      return {
        mimeType: detected.mimeType,
        data: buf.toString("base64"),
      };
    } catch {
      return null;
    }
  }

  // --- Customer Storefront Conversational Search Assistant (Server-side Gemini API) ---
  const shopAssistantRateLimitMap = new Map<
    string,
    { count: number; resetAt: number }
  >();

  app.post("/api/public-shop/ask-assistant", async (req, res) => {
    const ipKey = (req.ip || req.socket.remoteAddress || "unknown").slice(0, 64);
    const nowMs = Date.now();
    const rate = shopAssistantRateLimitMap.get(ipKey);
    if (!rate || rate.resetAt < nowMs) {
      shopAssistantRateLimitMap.set(ipKey, { count: 1, resetAt: nowMs + 60_000 });
    } else if (rate.count >= 25) {
      res.status(429).json({
        ok: false,
        error: "ถามผู้ช่วยค้นหาถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
      });
      return;
    } else {
      rate.count += 1;
    }

    const geminiApiKey = getServerGeminiApiKey();
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        error:
          "ยังไม่ได้ตั้งค่า GEMINI_API_KEY กรุณาตรวจสอบหรือเลือกคีย์ในเมนู Settings > Secrets",
      });
      return;
    }

    try {
      const body = req.body as {
        question?: unknown;
        lang?: unknown;
        history?: unknown;
        catalog?: unknown;
      };

      const question =
        typeof body.question === "string" ? body.question.trim().slice(0, 300) : "";
      if (!question) {
        res.status(400).json({
          ok: false,
          error: "กรุณาพิมพ์คำถามหรือลักษณะสินค้าที่ต้องการค้นหา",
        });
        return;
      }

      const preferredLang: "th" | "zh" = body.lang === "zh" ? "zh" : "th";
      const rawCatalog = Array.isArray(body.catalog) ? body.catalog : [];
      if (rawCatalog.length === 0) {
        res.status(400).json({
          ok: false,
          error: "ไม่พบรายการสินค้าในร้านสำหรับค้นหา",
        });
        return;
      }

      interface AssistantCatalogItem {
        id: string;
        sku: string;
        name: string;
        category: string;
        stock: number;
        sellPriceThb: number;
        colors: { name: string; stock?: number }[];
        size: string;
        material: string;
        usageStyle: string;
        targetGender: string;
        searchTags: string;
      }

      const safeCatalog: AssistantCatalogItem[] = rawCatalog
        .slice(0, 2000)
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object")
        )
        .map((item) => ({
          id: String(item.id || "").trim().slice(0, 128),
          sku: String(item.sku || "").trim().slice(0, 64),
          name: String(item.name || "").trim().slice(0, 120),
          category: String(item.category || "").trim().slice(0, 60),
          stock: Math.max(0, Math.min(1_000_000, Math.round(Number(item.stock) || 0))),
          sellPriceThb: Math.max(
            0,
            Math.min(10_000_000, Number((Number(item.sellPriceThb) || 0).toFixed(2)))
          ),
          colors: Array.isArray(item.colors)
            ? item.colors
                .slice(0, 14)
                .map((c) => {
                  if (typeof c === "string") {
                    return { name: c.trim().slice(0, 30) };
                  }
                  if (c && typeof c === "object") {
                    const obj = c as Record<string, unknown>;
                    const name =
                      typeof obj.name === "string" ? obj.name.trim().slice(0, 30) : "";
                    const stockVal =
                      typeof obj.stock === "number" && Number.isFinite(obj.stock)
                        ? Math.max(0, Math.round(obj.stock))
                        : undefined;
                    return { name, stock: stockVal };
                  }
                  return { name: "" };
                })
                .filter((c) => c.name.length > 0)
            : [],
          size:
            typeof item.size === "string" ? item.size.trim().slice(0, 100) : "",
          material:
            typeof item.material === "string"
              ? item.material.trim().slice(0, 100)
              : "",
          usageStyle:
            typeof item.usageStyle === "string"
              ? item.usageStyle.trim().slice(0, 100)
              : "",
          targetGender:
            typeof item.targetGender === "string"
              ? item.targetGender.trim().slice(0, 60)
              : "",
          searchTags:
            typeof item.searchTags === "string"
              ? item.searchTags.trim().slice(0, 240)
              : "",
        }))
        .filter((item) => item.id.length > 0);

      if (safeCatalog.length === 0) {
        res.status(400).json({
          ok: false,
          error: "ไม่พบรายการสินค้าในร้านสำหรับค้นหา",
        });
        return;
      }

      const catalogById = new Map(safeCatalog.map((item) => [item.id, item]));

      const safeHistory = Array.isArray(body.history)
        ? body.history
            .slice(-6)
            .filter(
              (entry): entry is { role?: unknown; text?: unknown } =>
                Boolean(entry && typeof entry === "object")
            )
            .map((entry) => ({
              role: entry.role === "assistant" ? "assistant" : "user",
              text:
                typeof entry.text === "string" ? entry.text.trim().slice(0, 240) : "",
            }))
            .filter((entry) => entry.text.length > 0)
        : [];

      const catalogLines = safeCatalog
        .map((item) => {
          const colorText =
            item.colors.length > 0
              ? item.colors
                  .map((c) =>
                    typeof c.stock === "number" ? `${c.name}(${c.stock})` : c.name
                  )
                  .join(",")
              : "";
          return [
            `ID:${item.id}`,
            `SKU:${item.sku}`,
            `Cat:${item.category}`,
            `Name:${item.name}`,
            `Price:฿${item.sellPriceThb}`,
            `Stock:${item.stock}`,
            colorText ? `Colors:${colorText}` : "",
            item.size ? `Size:${item.size}` : "",
            item.material ? `Material:${item.material}` : "",
            item.usageStyle ? `Style:${item.usageStyle}` : "",
            item.targetGender ? `Gender:${item.targetGender}` : "",
            item.searchTags ? `Tags:${item.searchTags}` : "",
          ]
            .filter(Boolean)
            .join(" | ");
        })
        .join("\n");

      const historyText =
        safeHistory.length > 0
          ? [
              "RECENT CONVERSATION:",
              ...safeHistory.map(
                (h) => `${h.role === "user" ? "Customer" : "Assistant"}: ${h.text}`
              ),
              "",
            ].join("\n")
          : "";

      const prompt = [
        "You are a warm, helpful, honest shop search assistant for ร้านจง Dénew Bag Store (a Thai-Chinese wholesale & retail bag store).",
        "Customers ask naturally without knowing SKUs — e.g. brand/style nicknames ('กระเป๋าลาคอสมารึยัง'), bag types ('กระเป๋าสะพายผู้หญิงมีแบบไหนบ้าง', 'เป้ได้สะพายได้'), sizes ('ไซส์ใหญ่', 'ใส่ A4 ได้'), materials ('หนังลิ้นจี่', 'ผ้าเกาหลี', 'ไนลอนกันน้ำ'), audience ('เด็ก', 'ผู้ชาย', 'ผู้หญิง', 'นักเรียน', 'ยูนิเซ็กส์'), colors, price/budget ('ไม่เกิน 250', 'ราคานี้มีมั้ย'), and stock availability ('มีของมั้ย', 'มารึยัง').",
        "STRICT RULES:",
        "1. ONLY recommend or claim stock for products that ACTUALLY EXIST in STORE CATALOG below. NEVER invent SKUs, colors, prices, or stock.",
        "2. Check Stock carefully: Stock > 0 means ready to ship (พร้อมส่ง / 有现货); Stock == 0 means out of stock (หมดชั่วคราว / 暂时缺货).",
        "3. If the exact requested item/brand/material is NOT clearly listed in the catalog or is out of stock (Stock:0), tell the customer honestly (e.g. ยังไม่มีรุ่นนี้ในสต็อกตอนนี้ หรือ แนะนำสอบถามพนักงานเพิ่มเติมหากเป็นรุ่นเข้าใหม่) AND offer relevant in-stock alternatives from related categories.",
        "4. IMPORTANT: Return ALL matching product IDs related to the customer's search from STORE CATALOG verbatim — DO NOT stop at 10 or 12 items when more products match. Order exact in-stock matches FIRST, then related in-stock items, then matching out-of-stock items.",
        `5. Language: Reply in ${
          preferredLang === "zh"
            ? "Simplified Chinese (简体中文)"
            : "polite natural Thai (ใช้คำลงท้าย ค่ะ/ครับ สั้น กระชับ อ่านง่าย 2–4 ประโยค)"
        }. However, if the customer wrote their question clearly in Chinese, reply in Simplified Chinese; if in Thai, reply in Thai.`,
        "6. Provide 2-3 very short tappable followUpSuggestions (<= 28 chars each) in the reply language to help the customer narrow down by color, budget, or related style.",
        "",
        historyText,
        `CUSTOMER QUESTION: ${question}`,
        "",
        "STORE CATALOG:",
        catalogLines,
      ].join("\n");

      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description:
                  "Helpful, honest, concise answer (2-4 short sentences) quoting real matched models, colors, prices, and stock status.",
              },
              matchedProductIds: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  "ALL matching product IDs verbatim from STORE CATALOG related to the search, exact in-stock matches first.",
              },
              followUpSuggestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  "2 to 3 short tappable follow-up questions (max 28 chars each) in the same language as reply.",
              },
            },
            required: ["reply", "matchedProductIds", "followUpSuggestions"],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        reply?: string;
        matchedProductIds?: string[];
        followUpSuggestions?: string[];
      };

      const validIds = Array.from(
        new Set(
          (Array.isArray(parsed.matchedProductIds)
            ? parsed.matchedProductIds
            : []
          ).filter((id): id is string => typeof id === "string" && catalogById.has(id))
        )
      );

      const cleanFollowUps = Array.isArray(parsed.followUpSuggestions)
        ? parsed.followUpSuggestions
            .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 36))
            .slice(0, 3)
        : [];

      const cleanReply =
        typeof parsed.reply === "string" && parsed.reply.trim()
          ? parsed.reply.trim().slice(0, 600)
          : preferredLang === "zh"
            ? "已为您筛选出以下相关现货款式，点击商品即可查看颜色并加入购物车。"
            : "คัดรุ่นที่ตรงและใกล้เคียงจากสต็อกร้านให้แล้วค่ะ แตะดูรายละเอียดสีและราคาด้านล่างได้เลยค่ะ";

      res.json({
        ok: true,
        reply: cleanReply,
        matchedProductIds: validIds,
        followUpSuggestions: cleanFollowUps,
      });
    } catch (error) {
      const classified = classifyGeminiApiError(
        error,
        "ผู้ช่วยค้นหา",
        "Shop search assistant error"
      );
      res.status(classified.status).json({
        ok: false,
        errorCode: classified.errorCode,
        error: classified.error,
      });
    }
  });

  // --- Authenticated Staff/Owner Auto-Tag Product from Photo (Server-side Gemini API) ---
  const autoTagRateLimitMap = new Map<string, { count: number; resetAt: number }>();

  app.post("/api/products/auto-tags", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const nowMs = Date.now();
    const rate = autoTagRateLimitMap.get(verified.uid);
    if (!rate || rate.resetAt < nowMs) {
      autoTagRateLimitMap.set(verified.uid, { count: 1, resetAt: nowMs + 60_000 });
    } else if (rate.count >= 20) {
      res.status(429).json({
        ok: false,
        error: "สร้างรายละเอียดเพิ่มเติมจากรูปถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
      });
      return;
    } else {
      rate.count += 1;
    }

    const geminiApiKey = getServerGeminiApiKey();
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        error:
          "ยังไม่ได้ตั้งค่า GEMINI_API_KEY กรุณาตรวจสอบหรือเลือกคีย์ในเมนู Settings > Secrets",
      });
      return;
    }

    try {
      const body = req.body as {
        imageUrl?: unknown;
        imageDataUrl?: unknown;
        name?: unknown;
        category?: unknown;
      };

      let inlineImg: { mimeType: string; data: string } | null = null;
      if (typeof body.imageDataUrl === "string" && body.imageDataUrl.trim()) {
        const raw = body.imageDataUrl.trim();
        if (raw.length <= 4_500_000) {
          const base64Part = raw.includes(",") ? raw.split(",")[1] || "" : raw;
          const buf = Buffer.from(base64Part, "base64");
          if (buf.length > 0 && buf.length <= 3 * 1024 * 1024) {
            const detected = detectImageMagicBytes(buf);
            if (detected) {
              inlineImg = {
                mimeType: detected.mimeType,
                data: buf.toString("base64"),
              };
            }
          }
        }
      } else if (typeof body.imageUrl === "string" && body.imageUrl.trim()) {
        inlineImg = await fetchAllowlistedThumbnailInlineData(body.imageUrl.trim());
      }

      if (!inlineImg) {
        res.status(400).json({
          ok: false,
          error: "ไม่พบรูปสินค้าที่รองรับสำหรับวิเคราะห์ กรุณาอัปโหลดรูปสินค้าก่อน",
        });
        return;
      }

      const prodName =
        typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
      const prodCategory =
        typeof body.category === "string" ? body.category.trim().slice(0, 80) : "";

      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const prompt = [
        "Analyze this bag/fashion product photo for a Thai wholesale & retail shop.",
        prodName ? `Product Name: ${prodName}` : "",
        prodCategory ? `Category: ${prodCategory}` : "",
        "Generate 6 to 10 concise Thai product highlight phrases describing ONLY what is clearly visible: bag type & carry style (e.g. เป้, สะพายข้าง, เป้ได้สะพายได้, ถือได้, คาดอก), material/texture (e.g. หนังลิ้นจี่, หนังเรียบ, ผ้าไนลอน, ผ้าแคนวาส, กันน้ำ), target audience (e.g. ผู้หญิง, ผู้ชาย, เด็ก, นักเรียน), style/vibe (e.g. เกาหลี, สีหวาน, มินิมอล, ทำงาน, แฟชั่น), and notable visual features.",
        "Return a single comma-separated Thai string under 220 characters (no hashtags, no bullet points).",
      ]
        .filter(Boolean)
        .join("\n");

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: {
          parts: [{ inlineData: inlineImg }, { text: prompt }],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              tags: {
                type: Type.STRING,
                description:
                  "Comma-separated concise Thai product details (max 220 chars).",
              },
            },
            required: ["tags"],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim()) as { tags?: string };
      const cleanTags = String(parsed.tags || "")
        .replace(/#/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 280);

      res.json({ ok: true, tags: cleanTags });
    } catch (error) {
      const classified = classifyGeminiApiError(
        error,
        "ระบบสร้างรายละเอียดเพิ่มเติมจากรูป",
        "Auto-tag product error"
      );
      res.status(classified.status).json({
        ok: false,
        errorCode: classified.errorCode,
        error: classified.error,
      });
    }
  });

  // --- Authenticated Staff/Owner LINE Chat Screenshot Order Analyzer (Server-side Gemini API) ---
  const chatOrderAnalyzeRateLimitMap = new Map<
    string,
    { count: number; resetAt: number }
  >();

  app.post("/api/orders/analyze-chat-image", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const nowMs = Date.now();
    const rate = chatOrderAnalyzeRateLimitMap.get(verified.uid);
    if (!rate || rate.resetAt < nowMs) {
      chatOrderAnalyzeRateLimitMap.set(verified.uid, {
        count: 1,
        resetAt: nowMs + 60_000,
      });
    } else if (rate.count >= 25) {
      res.status(429).json({
        ok: false,
        error: "วิเคราะห์รูปแชทถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
      });
      return;
    } else {
      rate.count += 1;
    }

    const geminiApiKey = getServerGeminiApiKey();
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        errorCode: "API_KEY_MISSING",
        error:
          "ยังไม่ได้ตั้งค่า GEMINI_API_KEY กรุณาตรวจสอบหรือเลือกคีย์ในเมนู Settings > Secrets",
      });
      return;
    }

    try {
      const body = req.body as {
        imageDataUrl?: unknown;
        catalogHints?: unknown;
        customerHints?: unknown;
        candidateThumbnails?: unknown;
      };

      let inlineImg: { mimeType: string; data: string } | null = null;
      if (typeof body.imageDataUrl === "string" && body.imageDataUrl.trim()) {
        const raw = body.imageDataUrl.trim();
        if (raw.length <= 4_500_000) {
          const base64Part = raw.includes(",") ? raw.split(",")[1] || "" : raw;
          const buf = Buffer.from(base64Part, "base64");
          if (buf.length > 0 && buf.length <= 3 * 1024 * 1024) {
            const detected = detectImageMagicBytes(buf);
            if (detected) {
              inlineImg = {
                mimeType: detected.mimeType,
                data: buf.toString("base64"),
              };
            }
          }
        }
      }

      if (!inlineImg) {
        res.status(400).json({
          ok: false,
          error: "ไม่พบรูปภาพที่รองรับสำหรับวิเคราะห์",
        });
        return;
      }

      // Optional visual candidate thumbnails (up to 6 small product photos from store catalog for direct visual comparison)
      const visualCandidateParts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];
      if (Array.isArray(body.candidateThumbnails)) {
        for (const cand of body.candidateThumbnails.slice(0, 6)) {
          if (!cand || typeof cand !== "object") continue;
          const cObj = cand as Record<string, unknown>;
          const cid =
            typeof cObj.id === "string" ? cObj.id.trim().slice(0, 80) : "";
          const csku =
            typeof cObj.sku === "string" ? cObj.sku.trim().slice(0, 40) : "";
          const cname =
            typeof cObj.name === "string" ? cObj.name.trim().slice(0, 80) : "";
          const rawData =
            typeof cObj.imageDataUrl === "string"
              ? cObj.imageDataUrl.trim()
              : "";
          if (!cid || !csku || !rawData || rawData.length > 220_000) continue;
          const b64 = rawData.includes(",")
            ? rawData.split(",")[1] || ""
            : rawData;
          const cBuf = Buffer.from(b64, "base64");
          if (cBuf.length === 0 || cBuf.length > 160_000) continue;
          const cDet = detectImageMagicBytes(cBuf);
          if (!cDet) continue;
          visualCandidateParts.push({
            text: `Store reference photo -> id=${cid} | sku=${csku} | name=${cname}`,
          });
          visualCandidateParts.push({
            inlineData: {
              mimeType: cDet.mimeType,
              data: cBuf.toString("base64"),
            },
          });
        }
      }

      const rawCatalog = Array.isArray(body.catalogHints)
        ? body.catalogHints.slice(0, 800)
        : [];
      const catalogLines = rawCatalog
        .map((entry: any) => {
          if (!entry || typeof entry !== "object") return "";
          const id =
            typeof entry.id === "string" ? entry.id.trim().slice(0, 80) : "";
          const sku =
            typeof entry.sku === "string" ? entry.sku.trim().slice(0, 40) : "";
          const name =
            typeof entry.name === "string" ? entry.name.trim().slice(0, 80) : "";
          const category =
            typeof entry.category === "string"
              ? entry.category.trim().slice(0, 32)
              : "";
          const price =
            typeof entry.price === "number" && Number.isFinite(entry.price)
              ? Math.round(entry.price)
              : 0;
          const colors = Array.isArray(entry.colors)
            ? entry.colors
                .slice(0, 10)
                .map((c: unknown) =>
                  typeof c === "string" ? c.trim().slice(0, 20) : ""
                )
                .filter(Boolean)
                .join("/")
            : "";
          if (!id || !sku) return "";
          return `id=${id}|sku=${sku}|name=${name}${
            category ? `|cat=${category}` : ""
          }|price=${price}${colors ? `|colors=${colors}` : ""}`;
        })
        .filter(Boolean);

      const rawCustomers = Array.isArray(body.customerHints)
        ? body.customerHints.slice(0, 150)
        : [];
      const customerNames = rawCustomers
        .map((c: unknown) => (typeof c === "string" ? c.trim().slice(0, 60) : ""))
        .filter(Boolean);

      const prompt = [
        "You are an expert Thai bag-shop order-entry AI. Read ALL order details from the FIRST image (a customer LINE/Messenger/WhatsApp chat screenshot or product photo) so staff does not need to type anything manually.",
        "1. customerName: If the image is a chat screenshot (e.g. LINE), carefully read the customer's name from the top chat header bar (ignore clock, signal/Wi-Fi, battery %, back arrow, unread number like (3), phone/menu icons). Also check if the customer wrote their own name in the chat text. If it closely matches one of the known customers below, use that exact known customer name.",
        "2. customerPhone: Extract Thai phone number (e.g. 08x/09x/06x) if visible anywhere in the image.",
        "3. orderType: Return 'delivery' if this is an online chat shipping order, mentions delivery/courier (ส่ง/จัดส่ง/แฟลช/J&T/เคอรี่/ไปรษณีย์/ที่อยู่), or shows a shipping address/phone number. Return 'walk_in' only if the customer explicitly says they will pick up in person at the store (มารับเอง/หน้าร้าน/walk-in). Otherwise return '' (empty string).",
        "4. items: Extract EVERY product & color ordered in the image! If the customer orders multiple colors of the SAME model (e.g. สีดำ 2 ใบ, สีน้ำตาล 1 ใบ) or multiple models, output a SEPARATE item entry for EACH color/model with its exact quantity.",
        "5. Visual & SKU Matching: Match each ordered item to the Store Catalog below using matchedProductId. First check any visible SKU code/tag/price in the image. If store reference photos are attached after the customer image, visually compare the bag shape, strap, hardware, quilting, texture, and style in the customer image against those reference photos to identify the exact matchedProductId. Always map colorHint to one of the product's listed Thai color names if possible.",
        customerNames.length > 0
          ? `Known store customers: ${customerNames.join(", ")}`
          : "",
        catalogLines.length > 0
          ? `Store catalog:\n${catalogLines.join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const contentParts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [
        { text: "CUSTOMER ORDER IMAGE (analyze this image):" },
        { inlineData: inlineImg },
        ...visualCandidateParts,
        { text: prompt },
      ];

      const response = await runWithServerGeminiClient((ai) =>
        ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: {
            parts: contentParts,
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                customerName: {
                  type: Type.STRING,
                  description:
                    "Customer display name from LINE/chat header or chat message if visible, else empty string.",
                },
                customerPhone: {
                  type: Type.STRING,
                  description:
                    "Customer phone number if visible, else empty string.",
                },
                orderType: {
                  type: Type.STRING,
                  description: "'delivery', 'walk_in', or empty string if unclear.",
                },
                orderNote: {
                  type: Type.STRING,
                  description:
                    "Short Thai summary of extra note/address if visible.",
                },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      matchedProductId: {
                        type: Type.STRING,
                        description:
                          "Exact catalog id if matched, else empty string.",
                      },
                      skuHint: {
                        type: Type.STRING,
                        description: "Visible SKU code if any.",
                      },
                      productNameHint: {
                        type: Type.STRING,
                        description:
                          "Short Thai description of the bag/item shown.",
                      },
                      colorHint: {
                        type: Type.STRING,
                        description: "Requested color in Thai if visible.",
                      },
                      quantity: {
                        type: Type.INTEGER,
                        description:
                          "Quantity requested for this color/model (default 1).",
                      },
                      reason: {
                        type: Type.STRING,
                        description:
                          "Short Thai reason why matched (max 50 chars).",
                      },
                    },
                  },
                },
              },
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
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
      };

      const rawOrderType =
        typeof parsed.orderType === "string"
          ? parsed.orderType.trim().toLowerCase()
          : "";
      const cleanOrderType =
        rawOrderType === "delivery" || rawOrderType === "walk_in"
          ? rawOrderType
          : "";

      res.json({
        ok: true,
        customerName:
          typeof parsed.customerName === "string"
            ? parsed.customerName.trim().slice(0, 80)
            : "",
        customerPhone:
          typeof parsed.customerPhone === "string"
            ? parsed.customerPhone.trim().slice(0, 20)
            : "",
        orderType: cleanOrderType,
        orderNote:
          typeof parsed.orderNote === "string"
            ? parsed.orderNote.trim().slice(0, 200)
            : "",
        items: Array.isArray(parsed.items) ? parsed.items.slice(0, 15) : [],
      });
    } catch (error) {
      const classified = classifyGeminiApiError(
        error,
        "ระบบวิเคราะห์รูปแชทลูกค้า",
        "Analyze chat order image error"
      );
      res.status(classified.status).json({
        ok: false,
        errorCode: classified.errorCode,
        error: classified.error,
      });
    }
  });

  // --- Authenticated Owner Supplier Bill Image Parser (Server-side Gemini API) ---
  const stockInBillParseRateLimitMap = new Map<
    string,
    { count: number; resetAt: number }
  >();

  app.post("/api/stock-in/parse-bill-image", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const nowMs = Date.now();
    const rate = stockInBillParseRateLimitMap.get(verified.uid);
    if (!rate || rate.resetAt < nowMs) {
      stockInBillParseRateLimitMap.set(verified.uid, {
        count: 1,
        resetAt: nowMs + 60_000,
      });
    } else if (rate.count >= 25) {
      res.status(429).json({
        ok: false,
        error: "อ่านรูปบิลถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
      });
      return;
    } else {
      rate.count += 1;
    }

    const geminiApiKey = getServerGeminiApiKey();
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        errorCode: "API_KEY_MISSING",
        error:
          "ยังไม่ได้ตั้งค่า GEMINI_API_KEY กรุณาตรวจสอบหรือเลือกคีย์ในเมนู Settings > Secrets",
      });
      return;
    }

    try {
      const body = req.body as {
        imageDataUrl?: unknown;
        categories?: unknown;
        catalogHints?: unknown;
      };

      let inlineImg: { mimeType: string; data: string } | null = null;
      if (typeof body.imageDataUrl === "string" && body.imageDataUrl.trim()) {
        const raw = body.imageDataUrl.trim();
        if (raw.length <= 4_500_000) {
          const base64Part = raw.includes(",") ? raw.split(",")[1] || "" : raw;
          const buf = Buffer.from(base64Part, "base64");
          if (buf.length > 0 && buf.length <= 3 * 1024 * 1024) {
            const detected = detectImageMagicBytes(buf);
            if (detected) {
              inlineImg = {
                mimeType: detected.mimeType,
                data: buf.toString("base64"),
              };
            }
          }
        }
      }

      if (!inlineImg) {
        res.status(400).json({
          ok: false,
          error: "ไม่พบรูปภาพบิลที่รองรับ (รองรับ JPG, PNG, WebP ขนาดไม่เกิน 3 MB)",
        });
        return;
      }

      const categoryList = Array.isArray(body.categories)
        ? body.categories
            .slice(0, 50)
            .map((c: unknown) => (typeof c === "string" ? c.trim().slice(0, 60) : ""))
            .filter(Boolean)
        : [];

      const rawCatalog = Array.isArray(body.catalogHints)
        ? body.catalogHints.slice(0, 600)
        : [];
      const catalogLines = rawCatalog
        .map((entry: any) => {
          if (!entry || typeof entry !== "object") return "";
          const sku =
            typeof entry.sku === "string" ? entry.sku.trim().slice(0, 40) : "";
          const name =
            typeof entry.name === "string" ? entry.name.trim().slice(0, 80) : "";
          const category =
            typeof entry.category === "string"
              ? entry.category.trim().slice(0, 40)
              : "";
          if (!sku) return "";
          return `sku=${sku}|name=${name}${category ? `|cat=${category}` : ""}`;
        })
        .filter(Boolean);

      const prompt = [
        "You are an expert Thai/Chinese/English wholesale bag-shop supplier invoice & stock-in receipt OCR reader.",
        "Carefully extract EVERY product line item from this supplier bill/receipt photo so the shop owner does not have to retype it.",
        "Rules:",
        "1. billNumber: Extract the invoice/receipt/bill number if printed or handwritten, else empty string.",
        "2. billDate: Extract the date formatted strictly as YYYY-MM-DD (if Thai Buddhist year like 2569 or 69, convert to Gregorian e.g. 2026). If not shown, return empty string.",
        "3. items (up to 50): For each line item on the bill:",
        "   - sku: Exact model code / SKU (e.g. 3085, A12, BG-01). If no SKU is written on the bill, return empty string (do NOT invent a fake SKU).",
        "   - name: Short product name/description from the bill if present, else empty string.",
        "   - category: Match to one of the known store categories below if clearly identifiable from the bill or matching catalog SKU; otherwise return empty string so the owner knows to fill it.",
        "   - colorName: Color in Thai if written on the bill (e.g. ดำ, ครีม, น้ำตาล, คละสี), else empty string.",
        "   - quantity: Integer quantity received (number of bags/pieces). If unclear, return 0.",
        "   - unitCostThb: Wholesale/unit cost per piece in THB printed on the bill. If the bill only shows line total and quantity, divide line total by quantity. If no cost is printed, return 0.",
        "   - sellPriceThb: Retail selling price ONLY if explicitly written on the bill. Supplier/wholesale bills normally do NOT contain retail selling price — return 0 when absent so the owner knows to fill sell price manually!",
        "4. missingOnBill: List short Thai field names that were NOT found on the bill and require the owner to fill in manually (e.g. 'ราคาขาย', 'ประเภทสินค้า', 'รหัสสินค้าบางรายการ', 'สีสินค้า', 'เลขที่บิล').",
        categoryList.length > 0
          ? `Known store categories: ${categoryList.join(", ")}`
          : "",
        catalogLines.length > 0
          ? `Existing store catalog SKUs (for category/name hints):\n${catalogLines.join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const response = await runWithServerGeminiClient((ai) =>
        ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: {
            parts: [
              { text: "SUPPLIER BILL / STOCK-IN RECEIPT IMAGE:" },
              { inlineData: inlineImg },
              { text: prompt },
            ],
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                billNumber: {
                  type: Type.STRING,
                  description: "Invoice/bill number if visible, else empty string.",
                },
                billDate: {
                  type: Type.STRING,
                  description: "YYYY-MM-DD Gregorian date if visible, else empty string.",
                },
                supplierName: {
                  type: Type.STRING,
                  description: "Supplier/shop name on the bill if visible, else empty string.",
                },
                missingOnBill: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Short Thai names of fields not present on the bill.",
                },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      sku: { type: Type.STRING },
                      name: { type: Type.STRING },
                      category: { type: Type.STRING },
                      colorName: { type: Type.STRING },
                      quantity: { type: Type.INTEGER },
                      unitCostThb: { type: Type.NUMBER },
                      sellPriceThb: { type: Type.NUMBER },
                    },
                  },
                },
              },
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        billNumber?: string;
        billDate?: string;
        supplierName?: string;
        missingOnBill?: string[];
        items?: Array<{
          sku?: string;
          name?: string;
          category?: string;
          colorName?: string;
          quantity?: number;
          unitCostThb?: number;
          sellPriceThb?: number;
        }>;
      };

      const cleanBillDate =
        typeof parsed.billDate === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(parsed.billDate.trim())
          ? parsed.billDate.trim()
          : "";

      const cleanItems = (Array.isArray(parsed.items) ? parsed.items : [])
        .slice(0, 50)
        .map((it) => ({
          sku: typeof it.sku === "string" ? it.sku.trim().slice(0, 64) : "",
          name: typeof it.name === "string" ? it.name.trim().slice(0, 140) : "",
          category:
            typeof it.category === "string" ? it.category.trim().slice(0, 80) : "",
          colorName:
            typeof it.colorName === "string" ? it.colorName.trim().slice(0, 40) : "",
          quantity:
            typeof it.quantity === "number" &&
            Number.isFinite(it.quantity) &&
            it.quantity > 0
              ? Math.min(100000, Math.round(it.quantity))
              : 0,
          unitCostThb:
            typeof it.unitCostThb === "number" &&
            Number.isFinite(it.unitCostThb) &&
            it.unitCostThb > 0
              ? Number(it.unitCostThb.toFixed(2))
              : 0,
          sellPriceThb:
            typeof it.sellPriceThb === "number" &&
            Number.isFinite(it.sellPriceThb) &&
            it.sellPriceThb > 0
              ? Number(it.sellPriceThb.toFixed(2))
              : 0,
        }))
        .filter((it) => it.sku || it.name || it.quantity > 0 || it.unitCostThb > 0);

      res.json({
        ok: true,
        billNumber:
          typeof parsed.billNumber === "string"
            ? parsed.billNumber.trim().slice(0, 64)
            : "",
        billDate: cleanBillDate,
        supplierName:
          typeof parsed.supplierName === "string"
            ? parsed.supplierName.trim().slice(0, 100)
            : "",
        missingOnBill: Array.isArray(parsed.missingOnBill)
          ? parsed.missingOnBill
              .slice(0, 10)
              .map((s) => (typeof s === "string" ? s.trim().slice(0, 60) : ""))
              .filter(Boolean)
          : [],
        items: cleanItems,
      });
    } catch (error) {
      const classified = classifyGeminiApiError(
        error,
        "ระบบ AI อ่านบิลรับสินค้า",
        "Parse stock-in bill image error"
      );
      res.status(classified.status).json({
        ok: false,
        errorCode: classified.errorCode,
        error: classified.error,
      });
    }
  });

  // --- Batch Product-Photo AI Analyzer (reads SKU / price / colors from each photo) (Server-side Gemini API) ---
  const productPhotoAnalyzeRateLimitMap = new Map<
    string,
    { count: number; resetAt: number }
  >();

  app.post("/api/products/analyze-photo", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const nowMs = Date.now();
    const rate = productPhotoAnalyzeRateLimitMap.get(verified.uid);
    if (!rate || rate.resetAt < nowMs) {
      productPhotoAnalyzeRateLimitMap.set(verified.uid, {
        count: 1,
        resetAt: nowMs + 60_000,
      });
    } else if (rate.count >= 60) {
      res.status(429).json({
        ok: false,
        error: "วิเคราะห์รูปสินค้าถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
      });
      return;
    } else {
      rate.count += 1;
    }

    const geminiApiKey = getServerGeminiApiKey();
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        errorCode: "API_KEY_MISSING",
        error:
          "ยังไม่ได้ตั้งค่า GEMINI_API_KEY กรุณาตรวจสอบหรือเลือกคีย์ในเมนู Settings > Secrets",
      });
      return;
    }

    try {
      const body = req.body as {
        imageDataUrl?: unknown;
        categories?: unknown;
      };

      let inlineImg: { mimeType: string; data: string } | null = null;
      if (typeof body.imageDataUrl === "string" && body.imageDataUrl.trim()) {
        const raw = body.imageDataUrl.trim();
        if (raw.length <= 4_500_000) {
          const base64Part = raw.includes(",") ? raw.split(",")[1] || "" : raw;
          const buf = Buffer.from(base64Part, "base64");
          if (buf.length > 0 && buf.length <= 3 * 1024 * 1024) {
            const detected = detectImageMagicBytes(buf);
            if (detected) {
              inlineImg = {
                mimeType: detected.mimeType,
                data: buf.toString("base64"),
              };
            }
          }
        }
      }

      if (!inlineImg) {
        res.status(400).json({
          ok: false,
          error: "ไม่พบรูปภาพสินค้าที่รองรับ (รองรับ JPG, PNG, WebP ขนาดไม่เกิน 3 MB)",
        });
        return;
      }

      const categoryList = Array.isArray(body.categories)
        ? body.categories
            .slice(0, 50)
            .map((c: unknown) => (typeof c === "string" ? c.trim().slice(0, 60) : ""))
            .filter(Boolean)
        : [];

      const prompt = [
        "You are an expert Thai bag-shop OCR and catalog AI. Carefully read ALL text, numbers, labels, and visual details in this product photo (Thai, English, and Chinese) and extract structured catalog data in Thai.",
        "IMPORTANT — Standard Layout of This Shop's Product Photos (ALWAYS inspect these exact positions first!):",
        "1. sku (รหัสสินค้า): Look FIRST at the TOP-RIGHT CORNER (มุมขวาบน) of the image. The SKU is typically printed as 'No.' followed by the product code (e.g. 'No.3085', 'No. 3085', 'NO.A12', 'No.8820'). Also check anywhere else on the photo if not in the top-right corner. Extract ONLY the code itself without 'No.' / '#' / 'รุ่น' (for example, 'No.3085' -> '3085'). Return empty string ONLY if truly no code exists anywhere on the photo.",
        "2. sellPriceThb (ราคาขาย): Look FIRST at the TOP-CENTER (ตรงกลางด้านบน) of the image! Almost every photo has the selling price in Thai Baht displayed prominently at the top-center (e.g. '290', '290.-', '290฿', '฿290', 'ราคา 290', '290 บาท', '350', '490'). Also check any price badges/banners elsewhere on the photo. If both wholesale (ส่ง) and retail (ปลีก) prices appear, return the retail price (ปลีก). Return a plain positive number (e.g. 290). Do NOT confuse the top-right 'No.xxxx' SKU or cm measurements with the price. Return 0 ONLY if truly no price appears anywhere.",
        "3. colors (ชื่อสีทั้งหมดในรูป): Look carefully across the ENTIRE image for color names printed next to each bag, below each photo, or in a text list (in Thai, English, or Chinese). Extract EVERY single color label printed in the photo! Keep Thai color names clean (strip leading 'สี', e.g. 'สีดำ' -> 'ดำ', 'สีครีม' -> 'ครีม'). Translate English/Chinese color labels into short natural Thai (e.g. Black->ดำ, White->ขาว, Cream/Beige->ครีม, Khaki->กากี, Brown->น้ำตาล, Coffee->น้ำตาลกาแฟ, Pink->ชมพู, Red->แดง, Blue->ฟ้า, Navy->กรม, Green->เขียว, Grey->เทา, Yellow->เหลือง, Purple->ม่วง, Apricot->แอปริคอต). If no color text is printed anywhere, list the visible colors of the product(s) shown.",
        "4. size (ขนาด / ไซส์ / ซม.): Look carefully for ANY size label or measurements printed anywhere on the image in Thai/Chinese/English (e.g. 'กว้าง 25 สูง 18 หนา 10 ซม.', '25×18×10 cm', 'ไซส์ S/M/L', '8 นิ้ว', '长25 高18 厚10cm' -> '25×18×10 ซม.', '20cm' -> '20 ซม.'). Preserve the exact measurements/size written on the photo using Thai units (ซม. / นิ้ว / ไซส์). ONLY if no size text is written anywhere in the image, visually estimate the size in Thai ('มินิ', 'เล็ก', 'กลาง', 'ใหญ่').",
        "5. name (ชื่อสินค้า): Extract a product name/title ONLY IF an explicit product name is printed on the photo (do NOT treat 'No.xxxx', price numbers, or color labels as a product name). If NO explicit product title is written on the photo, you MUST return an EMPTY STRING \"\" so the system automatically names it '<category> <sku>'.",
        "6. category: Pick the closest matching category from the Known store categories below.",
        "7. material: Short Thai material description from text or visual inspection (e.g. 'หนัง PU', 'ผ้าไนลอนกันน้ำ', 'ผ้าแคนวาส', 'ผ้าร่ม', 'หนังกลับ', 'ABS/PC').",
        "8. usageStyle: Short Thai usage style (e.g. 'สะพายข้าง', 'สะพายไหล่', 'สะพายหลัง', 'ถือ/สะพายได้', 'คาดอก', 'ล้อลาก', 'ใส่บัตร/ธนบัตร').",
        "9. targetGender: One of 'ผู้หญิง', 'ผู้ชาย', 'ใช้ได้ทุกเพศ', or 'เด็ก/นักเรียน'.",
        "10. searchTags: Comma-separated concise Thai keywords describing strap, zipper, quilting, pockets, style (max 150 chars).",
        categoryList.length > 0
          ? `Known store categories (first is the currently selected batch category): ${categoryList.join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const response = await runWithServerGeminiClient((ai) =>
        ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: {
            parts: [
              { inlineData: inlineImg },
              { text: prompt },
            ],
          },
          config: {
            systemInstruction:
              "You are a high-precision OCR and Thai e-commerce catalog extraction engine. Always read the top-right 'No.xxx' SKU, top-center selling price in THB, all printed color names, and any cm/inch/size text on the image accurately before returning JSON.",
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              required: [
                "sku",
                "name",
                "category",
                "sellPriceThb",
                "colors",
                "size",
                "material",
                "usageStyle",
                "targetGender",
                "searchTags",
              ],
              properties: {
                sku: {
                  type: Type.STRING,
                  description:
                    "Product code extracted from top-right 'No.xxx' (or elsewhere on photo), stripped of 'No.' prefix.",
                },
                name: {
                  type: Type.STRING,
                  description:
                    "Explicit product title printed on photo only; empty string if none is written.",
                },
                category: {
                  type: Type.STRING,
                  description: "Closest matching store category.",
                },
                sellPriceThb: {
                  type: Type.NUMBER,
                  description:
                    "Retail selling price in Thai Baht read from top-center (or price badge) of the photo.",
                },
                colors: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description:
                    "All color names printed on the photo (in Thai, without leading 'สี').",
                },
                size: {
                  type: Type.STRING,
                  description:
                    "Exact size/cm/inch written on the photo in Thai units, or visual estimate if none printed.",
                },
                material: {
                  type: Type.STRING,
                  description: "Material in short Thai.",
                },
                usageStyle: {
                  type: Type.STRING,
                  description: "Carry/usage style in short Thai.",
                },
                targetGender: {
                  type: Type.STRING,
                  description: "Target gender in Thai.",
                },
                searchTags: {
                  type: Type.STRING,
                  description: "Comma-separated concise Thai search keywords.",
                },
              },
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        sku?: string;
        name?: string;
        category?: string;
        sellPriceThb?: number | string;
        colors?: string[];
        size?: string;
        material?: string;
        usageStyle?: string;
        targetGender?: string;
        searchTags?: string;
      };

      const cleanSku =
        typeof parsed.sku === "string"
          ? parsed.sku
              .trim()
              .replace(/^(?:no\.?\s*|#|รุ่น\s*|รหัส(?:สินค้า)?\s*|货号\s*|款号\s*)/i, "")
              .trim()
              .slice(0, 64)
          : "";

      const numericPrice =
        typeof parsed.sellPriceThb === "number"
          ? parsed.sellPriceThb
          : typeof parsed.sellPriceThb === "string"
            ? Number(parsed.sellPriceThb.replace(/[^\d.]/g, ""))
            : 0;

      const cleanColors = Array.isArray(parsed.colors)
        ? Array.from(
            new Set(
              parsed.colors
                .slice(0, 12)
                .map((c) =>
                  typeof c === "string"
                    ? c.trim().replace(/^สี/, "").trim().slice(0, 30)
                    : ""
                )
                .filter(Boolean)
            )
          )
        : [];

      res.json({
        ok: true,
        data: {
          sku: cleanSku,
          name:
            typeof parsed.name === "string" ? parsed.name.trim().slice(0, 140) : "",
          category:
            typeof parsed.category === "string"
              ? parsed.category.trim().slice(0, 80)
              : "",
          sellPriceThb:
            Number.isFinite(numericPrice) && numericPrice > 0
              ? Number(numericPrice.toFixed(2))
              : 0,
          colors: cleanColors,
          size:
            typeof parsed.size === "string" ? parsed.size.trim().slice(0, 80) : "",
          material:
            typeof parsed.material === "string"
              ? parsed.material.trim().slice(0, 80)
              : "",
          usageStyle:
            typeof parsed.usageStyle === "string"
              ? parsed.usageStyle.trim().slice(0, 80)
              : "",
          targetGender:
            typeof parsed.targetGender === "string"
              ? parsed.targetGender.trim().slice(0, 60)
              : "",
          searchTags:
            typeof parsed.searchTags === "string"
              ? parsed.searchTags.trim().slice(0, 260)
              : "",
        },
      });
    } catch (error) {
      const classified = classifyGeminiApiError(
        error,
        "ระบบ AI วิเคราะห์รูปสินค้า",
        "Analyze product photo error"
      );
      res.status(classified.status).json({
        ok: false,
        errorCode: classified.errorCode,
        error: classified.error,
      });
    }
  });

  // --- Authenticated Staff/Owner Quick-Paste Single Product Parser (Server-side Gemini API) ---
  const quickParseRateLimitMap = new Map<string, { count: number; resetAt: number }>();

  app.post("/api/products/parse-quick-text", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const nowMs = Date.now();
    const rate = quickParseRateLimitMap.get(verified.uid);
    if (!rate || rate.resetAt < nowMs) {
      quickParseRateLimitMap.set(verified.uid, { count: 1, resetAt: nowMs + 60_000 });
    } else if (rate.count >= 30) {
      res.status(429).json({
        ok: false,
        error: "วิเคราะห์ข้อความด่วนถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
      });
      return;
    } else {
      rate.count += 1;
    }

    const geminiApiKey = getServerGeminiApiKey();
    if (!geminiApiKey) {
      res.status(503).json({
        ok: false,
        error:
          "ยังไม่ได้ตั้งค่า GEMINI_API_KEY กรุณาตรวจสอบหรือเลือกคีย์ในเมนู Settings > Secrets",
      });
      return;
    }

    try {
      const body = req.body as {
        text?: unknown;
        categories?: unknown;
        role?: unknown;
      };

      const rawText = typeof body.text === "string" ? body.text.trim().slice(0, 3000) : "";
      if (!rawText) {
        res.status(400).json({
          ok: false,
          error: "กรุณาวางหรือพิมพ์รายละเอียดสินค้าก่อนวิเคราะห์",
        });
        return;
      }

      const categories = Array.isArray(body.categories)
        ? body.categories
            .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
            .map((c) => c.trim().slice(0, 80))
            .slice(0, 60)
        : [];
      const isOwner = body.role === "owner";

      const ai = new GoogleGenAI({
        apiKey: geminiApiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const systemInstruction = [
        "You are an expert product data extraction assistant for a Thai-Chinese wholesale & retail bag shop (ร้านจง Dénew Bag Store).",
        "Users paste freeform product descriptions in Thai, Chinese, English, or mixed format (from LINE, WeChat, supplier notes, or manual shorthand).",
        "Extract EVERY piece of information accurately into the structured JSON fields:",
        "- sku: product code / model code / SKU (e.g. '3085', 'A-12', 'BG88'). Empty string if not found.",
        "- name: clean concise product name (do not stuff price/stock/all colors into name). Empty string if not clearly stated.",
        "- category: pick the EXACT best-matching category from the provided shop categories list whenever possible; only invent a concise Thai category name if the text clearly states a category not in the list; empty string if unknown.",
        "- sellPriceThb: selling/retail/wholesale price in THB as a number (e.g. 'ขาย 290', 'ราคา 199 บาท', '250฿'). Omit or set -1 if not mentioned.",
        "- landedCostThb: cost/import price in THB as a number (e.g. 'ทุน 140', 'ต้นทุน 125'). Omit or set -1 if not mentioned.",
        "- stock: total stock quantity as integer (e.g. '20 ใบ', 'จำนวน 30', 'สต็อก 15'). Omit or set -1 if not mentioned.",
        "- lowThreshold: low stock warning threshold as integer ONLY if explicitly mentioned (e.g. 'เตือนต่ำ 5'). Omit or set -1 if not mentioned.",
        "- colors: array of color variants mentioned (e.g. 'สีดำ 10 ใบ สีครีม 5 ใบ' or 'มีสี ดำ, ขาว, ชมพู'). Each item has { name: clean color name in Thai without leading 'สี' word (e.g. 'ดำ', 'ครีม', 'ชมพูพาสเทล'), stock: integer quantity for that color (if not specified per color, divide total stock evenly or use 0), hex: valid #RRGGBB hex color matching that color }.",
        "- size: bag dimensions or size label (e.g. '8 นิ้ว', '22×15×8 ซม.', 'กลาง', 'ใส่ A4 ได้'). Empty string if not mentioned.",
        "- material: fabric/leather/material (e.g. 'หนัง PU', 'ผ้าไนลอนกันน้ำ', 'หนังลิ้นจี่', 'ผ้าแคนวาส'). Empty string if not mentioned.",
        "- usageStyle: carry/usage style (e.g. 'สะพายข้าง', 'ถือได้/สะพายได้', 'เป้สะพายหลัง', 'คาดอก/คาดเอว', 'ทำงาน'). Empty string if not mentioned.",
        "- targetGender: target audience/gender (e.g. 'ผู้หญิง', 'ผู้ชาย', 'ใช้ได้ทั้งชาย-หญิง', 'เด็ก'). Empty string if not mentioned.",
        "- addedBy: staff/person name ONLY if explicitly labeled as adder/recorder (e.g. 'ผู้เพิ่ม: น้องแพร'). Empty string otherwise.",
        "- extraDetails: CRITICAL — put ALL remaining details, highlights, notes, accessories, strap info, compartment/pocket counts, hardware/zipper style, brand/vibe, special remarks, or anything else from the user's text that did NOT go into the fields above! Never lose user information. Format as clean concise Thai phrases separated by commas (max 280 chars). Empty string only if nothing remains.",
      ].join("\n");

      const userPrompt = [
        categories.length > 0
          ? `Shop existing categories: ${categories.join(", ")}`
          : "",
        "Raw product text to recognize and extract:",
        rawText,
      ]
        .filter(Boolean)
        .join("\n\n");

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: userPrompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sku: { type: Type.STRING },
              name: { type: Type.STRING },
              category: { type: Type.STRING },
              sellPriceThb: { type: Type.NUMBER },
              landedCostThb: { type: Type.NUMBER },
              stock: { type: Type.INTEGER },
              lowThreshold: { type: Type.INTEGER },
              colors: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    stock: { type: Type.INTEGER },
                    hex: { type: Type.STRING },
                  },
                  required: ["name", "stock", "hex"],
                },
              },
              size: { type: Type.STRING },
              material: { type: Type.STRING },
              usageStyle: { type: Type.STRING },
              targetGender: { type: Type.STRING },
              addedBy: { type: Type.STRING },
              extraDetails: { type: Type.STRING },
            },
            required: [
              "sku",
              "name",
              "category",
              "size",
              "material",
              "usageStyle",
              "targetGender",
              "extraDetails",
              "colors",
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        sku?: unknown;
        name?: unknown;
        category?: unknown;
        sellPriceThb?: unknown;
        landedCostThb?: unknown;
        stock?: unknown;
        lowThreshold?: unknown;
        colors?: Array<{ name?: unknown; stock?: unknown; hex?: unknown }>;
        size?: unknown;
        material?: unknown;
        usageStyle?: unknown;
        targetGender?: unknown;
        addedBy?: unknown;
        extraDetails?: unknown;
      };

      const cleanStr = (val: unknown, maxLen: number): string =>
        typeof val === "string" ? val.replace(/\s+/g, " ").trim().slice(0, maxLen) : "";
      const cleanPosNum = (val: unknown): number | null => {
        if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return null;
        return Math.min(1_000_000, Math.round(val * 100) / 100);
      };
      const cleanPosInt = (val: unknown): number | null => {
        if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return null;
        return Math.min(1_000_000, Math.round(val));
      };
      const cleanHex = (val: unknown): string => {
        if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
          return val.trim();
        }
        return "#94a3b8";
      };

      const seenColorNames = new Set<string>();
      const cleanColors = Array.isArray(parsed.colors)
        ? parsed.colors
            .map((c) => {
              const rawName = cleanStr(c?.name, 40).replace(/^สี\s*/, "");
              const qty = cleanPosInt(c?.stock);
              return {
                name: rawName,
                stock: qty ?? 0,
                hex: cleanHex(c?.hex),
              };
            })
            .filter((c) => {
              if (!c.name) return false;
              const key = c.name.toLowerCase();
              if (seenColorNames.has(key)) return false;
              seenColorNames.add(key);
              return true;
            })
            .slice(0, 20)
        : [];

      res.json({
        ok: true,
        parsed: {
          sku: cleanStr(parsed.sku, 80),
          name: cleanStr(parsed.name, 160),
          category: cleanStr(parsed.category, 80),
          sellPriceThb: cleanPosNum(parsed.sellPriceThb),
          landedCostThb: isOwner ? cleanPosNum(parsed.landedCostThb) : null,
          stock: cleanPosInt(parsed.stock),
          lowThreshold:
            typeof parsed.lowThreshold === "number" &&
            Number.isFinite(parsed.lowThreshold) &&
            parsed.lowThreshold >= 1
              ? Math.min(100_000, Math.round(parsed.lowThreshold))
              : null,
          colors: cleanColors,
          size: cleanStr(parsed.size, 100),
          material: cleanStr(parsed.material, 100),
          usageStyle: cleanStr(parsed.usageStyle, 100),
          targetGender: cleanStr(parsed.targetGender, 60),
          addedBy: cleanStr(parsed.addedBy, 80),
          extraDetails: cleanStr(parsed.extraDetails, 300),
        },
      });
    } catch (error) {
      const classified = classifyGeminiApiError(
        error,
        "ระบบวิเคราะห์ข้อความด่วน",
        "Quick-parse product text error"
      );
      res.status(classified.status).json({
        ok: false,
        errorCode: classified.errorCode,
        error: classified.error,
      });
    }
  });

  app.post("/api/public-shop/:shopToken/orders", async (req, res) => {
    const shopToken = (req.params.shopToken || "").trim();
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shopToken)) {
      res.status(400).json({ ok: false, error: "ลิงก์ร้านค้าไม่ถูกต้อง" });
      return;
    }

    // Per-IP spam protection: max 12 submissions per minute
    const ipKey = (req.ip || req.socket.remoteAddress || "unknown").slice(0, 64);
    const nowMs = Date.now();
    const rate = shopOrderRateLimitMap.get(ipKey);
    if (!rate || rate.resetAt < nowMs) {
      shopOrderRateLimitMap.set(ipKey, { count: 1, resetAt: nowMs + 60_000 });
    } else if (rate.count >= 12) {
      res.status(429).json({
        ok: false,
        error: "ส่งคำสั่งซื้อถี่เกินไป กรุณารอสักครู่แล้วลองใหม่",
      });
      return;
    } else {
      rate.count += 1;
    }

    const shop = publicShopsMap.get(shopToken);
    if (!shop) {
      res.status(404).json({ ok: false, error: "ไม่พบหน้าร้านค้านี้" });
      return;
    }
    if (!shop.enabled) {
      res.status(403).json({
        ok: false,
        error: "ขณะนี้ร้านปิดรับออเดอร์ผ่านลิงก์ชั่วคราว กรุณาติดต่อร้านโดยตรง",
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const customerName =
      typeof body.customerName === "string" ? body.customerName.trim().slice(0, 120) : "";
    const customerPhone =
      typeof body.customerPhone === "string" ? body.customerPhone.trim().slice(0, 40) : "";
    const customerLineId =
      typeof body.customerLineId === "string" && body.customerLineId.trim()
        ? body.customerLineId.trim().slice(0, 80)
        : undefined;
    const shippingOption: "store_delivery" | "carrier" | "store_pickup" =
      body.shippingOption === "store_delivery" || body.shippingOption === "store_pickup"
        ? body.shippingOption
        : "carrier";
    const shippingAddress =
      typeof body.shippingAddress === "string" && body.shippingAddress.trim()
        ? body.shippingAddress.trim().slice(0, 400)
        : undefined;
    const note =
      typeof body.note === "string" && body.note.trim()
        ? body.note.trim().slice(0, 500)
        : undefined;

    if (customerName.length < 1) {
      res.status(400).json({ ok: false, error: "กรุณาระบุชื่อผู้สั่งซื้อ" });
      return;
    }
    if (customerPhone.length < 6) {
      res.status(400).json({ ok: false, error: "กรุณาระบุเบอร์โทรศัพท์ติดต่อ" });
      return;
    }
    if (shippingOption !== "store_pickup" && !shippingAddress) {
      res.status(400).json({ ok: false, error: "กรุณาระบุที่อยู่สำหรับจัดส่ง" });
      return;
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 50) {
      res.status(400).json({ ok: false, error: "กรุณาเลือกสินค้าอย่างน้อย 1 รายการ" });
      return;
    }

    // Validate items & compute authoritative price strictly against server catalog
    const validatedItems: StoredIncomingShopOrder["items"] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") continue;
      const itemObj = raw as Record<string, unknown>;
      const productId = typeof itemObj.productId === "string" ? itemObj.productId.trim() : "";
      const colorName =
        typeof itemObj.colorName === "string" && itemObj.colorName.trim()
          ? itemObj.colorName.trim().slice(0, 40)
          : undefined;
      const quantity = Math.round(Number(itemObj.quantity) || 0);
      if (!productId || quantity < 1 || quantity > 999) continue;

      const product = shop.products.find((p) => p.id === productId);
      if (!product) {
        res.status(400).json({
          ok: false,
          error: "มีสินค้าบางรายการไม่พร้อมจำหน่าย กรุณารีเฟรชหน้าเว็บ",
        });
        return;
      }

      let matchedColorHex: string | undefined;
      let matchedImage = product.imageUrl;
      let availableStock = product.stock;

      if (colorName && Array.isArray(product.colors) && product.colors.length > 0) {
        const variant = product.colors.find((c) => c.name === colorName);
        if (variant) {
          matchedColorHex = variant.hex;
          if (variant.imageUrl) matchedImage = variant.imageUrl;
          if (typeof variant.stock === "number") {
            availableStock = variant.stock;
          }
        }
      }

      if (availableStock < quantity) {
        res.status(400).json({
          ok: false,
          error: `สินค้า "${product.name}${colorName ? ` (${colorName})` : ""}" คงเหลือ ${availableStock} ชิ้น ไม่พอตามจำนวนที่สั่ง`,
        });
        return;
      }

      validatedItems.push({
        productId: product.id,
        name: product.name,
        sku: product.sku,
        quantity,
        unitPriceThb: product.sellPriceThb,
        ...(matchedImage ? { imageUrl: matchedImage } : {}),
        ...(colorName ? { colorName } : {}),
        ...(matchedColorHex ? { colorHex: matchedColorHex } : {}),
      });
    }

    if (validatedItems.length === 0) {
      res.status(400).json({ ok: false, error: "ไม่พบรายการสินค้าที่ถูกต้อง" });
      return;
    }

    // Reserve stock in server's cached storefront catalog immediately
    for (const ordered of validatedItems) {
      const product = shop.products.find((p) => p.id === ordered.productId);
      if (!product) continue;
      if (ordered.colorName && Array.isArray(product.colors) && product.colors.length > 0) {
        const variant = product.colors.find((c) => c.name === ordered.colorName);
        if (variant && typeof variant.stock === "number") {
          variant.stock = Math.max(0, variant.stock - ordered.quantity);
          product.stock = product.colors.reduce(
            (sum, c) => sum + (typeof c.stock === "number" ? c.stock : 0),
            0
          );
          continue;
        }
      }
      product.stock = Math.max(0, product.stock - ordered.quantity);
    }

    const totalThb = Number(
      validatedItems
        .reduce((sum, item) => sum + item.quantity * item.unitPriceThb, 0)
        .toFixed(2)
    );
    const orderId = `WEB-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 89)}`;
    const shareToken = `ord_${crypto.randomBytes(18).toString("base64url")}`;
    const createdAtLabel = new Date().toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
    });

    const incomingOrder: StoredIncomingShopOrder = {
      orderId,
      shopToken,
      ownerUid: shop.verifiedOwnerUid,
      shareToken,
      customerName,
      customerPhone,
      ...(customerLineId ? { customerLineId } : {}),
      shippingOption,
      ...(shippingAddress ? { shippingAddress } : {}),
      ...(note ? { note } : {}),
      totalThb,
      status: "new",
      createdAtLabel,
      items: validatedItems,
    };

    const existingList = publicShopOrdersMap.get(shopToken) || [];
    publicShopOrdersMap.set(shopToken, [incomingOrder, ...existingList].slice(0, 200));

    // Also create immediate tracking status record so customer's ?track=... works right away
    publicOrderSharesMap.set(shareToken, {
      share: {
        shareToken,
        orderId,
        storeName: shop.storeName,
        customerName,
        orderType: shippingOption === "store_pickup" ? "walk_in" : "delivery",
        status: "pending",
        totalThb,
        createdAtLabel,
        updatedAtLabel: createdAtLabel,
        shippingOption,
        items: validatedItems.map((i) => ({
          name: i.name,
          sku: i.sku,
          quantity: i.quantity,
          unitPriceThb: i.unitPriceThb,
          picked: false,
          ...(i.imageUrl ? { imageUrl: i.imageUrl } : {}),
          ...(i.colorName ? { colorName: i.colorName } : {}),
          ...(i.colorHex ? { colorHex: i.colorHex } : {}),
        })),
      },
      verifiedOwnerUid: shop.verifiedOwnerUid,
      updatedAtMs: Date.now(),
    });

    await Promise.all([
      persistPublicShops(),
      persistPublicShopOrders(),
      persistPublicOrderShares(),
    ]);

    // Immediately notify LINE OA on every new customer order!
    let lineNotified = false;
    if (shop.lineOaNotifyEnabled) {
      const lineRes = await sendLineOaPushOrderFlex({
        targetId: shop.lineOaTargetId,
        storeName: shop.storeName,
        sourceLabel: "ลิงก์สั่งซื้อลูกค้า",
        orderId,
        shareToken,
        customerName,
        customerPhone,
        shippingOption,
        shippingAddress,
        note,
        totalThb,
        originUrl: resolveRequestOrigin(req),
        items: validatedItems,
      });
      lineNotified = lineRes.ok;
    }

    res.status(201).json({
      ok: true,
      order: incomingOrder,
      lineNotified,
      storeName: shop.storeName,
      promptPayId: shop.promptPayId,
      promptPayName: shop.promptPayName,
    });
  });

  app.get("/api/public-shop/:shopToken/orders", async (req, res) => {
    const shopToken = (req.params.shopToken || "").trim();
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shopToken)) {
      res.status(400).json({ ok: false, error: "รหัสหน้าร้านไม่ถูกต้อง" });
      return;
    }
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const shop = publicShopsMap.get(shopToken);
    if (shop && shop.verifiedOwnerUid !== verified.uid) {
      res.status(403).json({ ok: false, error: "ไม่มีสิทธิ์ดูออเดอร์ของร้านนี้" });
      return;
    }
    const list = (publicShopOrdersMap.get(shopToken) || []).filter(
      (o) => o.status === "new" && o.ownerUid === verified.uid
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, orders: list });
  });

  app.post("/api/public-shop/:shopToken/orders/:orderId/imported", async (req, res) => {
    const shopToken = (req.params.shopToken || "").trim();
    const orderId = (req.params.orderId || "").trim();
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shopToken) || !orderId) {
      res.status(400).json({ ok: false, error: "พารามิเตอร์ไม่ถูกต้อง" });
      return;
    }
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const list = publicShopOrdersMap.get(shopToken) || [];
    let changed = false;
    for (const item of list) {
      if (item.orderId === orderId && item.ownerUid === verified.uid) {
        item.status = "imported";
        changed = true;
      }
    }
    if (changed) {
      await persistPublicShopOrders();
    }
    res.json({ ok: true });
  });

  let cachedFirebaseAppletConfig: {
    projectId: string;
    firestoreDatabaseId: string;
  } | null = null;
  try {
    const cfgRaw = await fs.readFile(
      path.resolve(__dirname, "firebase-applet-config.json"),
      "utf-8"
    );
    const cfgParsed = JSON.parse(cfgRaw) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    if (cfgParsed.projectId) {
      cachedFirebaseAppletConfig = {
        projectId: cfgParsed.projectId,
        firestoreDatabaseId: cfgParsed.firestoreDatabaseId || "(default)",
      };
    }
  } catch {
    cachedFirebaseAppletConfig = null;
  }

  const formatShareOwnerLabelServer = (name: string): string => {
    const clean = (name || "").trim();
    if (!clean) return "ลูกค้า";
    if (/^(คุณ|พี่|น้อง|ร้าน|บจก\.|หจก\.|บริษัท)/u.test(clean)) {
      return clean;
    }
    return `คุณ${clean}`;
  };

  const ORDER_STATUS_TH_LABEL: Record<string, string> = {
    pending: "รับออเดอร์แล้ว",
    packing: "กำลังแพ็คสินค้า",
    ready_to_ship: "แพ็คเสร็จ รอจัดส่ง",
    shipped: "จัดส่งแล้ว",
  };

  const resolvePublicOrderShareForMeta = async (
    trackToken: string
  ): Promise<{
    orderId: string;
    storeName: string;
    customerName: string;
    status: string;
    totalThb: number;
    itemCount: number;
  } | null> => {
    const cached = publicOrderSharesMap.get(trackToken);
    if (cached) {
      const share = cached.share;
      const itemCount = share.items.reduce(
        (sum, item) => sum + (Number(item.quantity) || 0),
        0
      );
      return {
        orderId: share.orderId,
        storeName: share.storeName || "DénewStock",
        customerName: share.customerName || "ลูกค้า",
        status: share.status || "pending",
        totalThb: Number(share.totalThb) || 0,
        itemCount,
      };
    }

    if (!cachedFirebaseAppletConfig) return null;
    try {
      const { projectId, firestoreDatabaseId } = cachedFirebaseAppletConfig;
      const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(
        firestoreDatabaseId
      )}/documents/publicOrderShares/${encodeURIComponent(trackToken)}`;
      const resp = await fetch(docUrl, { signal: AbortSignal.timeout(1800) });
      if (!resp.ok) return null;
      const docJson = (await resp.json()) as {
        fields?: Record<
          string,
          {
            stringValue?: string;
            integerValue?: string;
            doubleValue?: number;
            arrayValue?: {
              values?: Array<{
                mapValue?: {
                  fields?: Record<
                    string,
                    { integerValue?: string; doubleValue?: number }
                  >;
                };
              }>;
            };
          }
        >;
      };
      const fields = docJson.fields;
      if (!fields) return null;
      const orderId = fields.orderId?.stringValue || "";
      const customerName = fields.customerName?.stringValue || "ลูกค้า";
      const storeName = fields.storeName?.stringValue || "DénewStock";
      const status = fields.status?.stringValue || "pending";
      const totalThb = Number(
        fields.totalThb?.doubleValue ?? fields.totalThb?.integerValue ?? 0
      );
      const values = fields.items?.arrayValue?.values || [];
      const itemCount = values.reduce((sum, v) => {
        const qtyField = v.mapValue?.fields?.quantity;
        const qty = Number(qtyField?.integerValue ?? qtyField?.doubleValue ?? 1);
        return sum + (Number.isFinite(qty) && qty > 0 ? qty : 1);
      }, 0);
      if (!orderId) return null;
      return {
        orderId,
        storeName,
        customerName,
        status,
        totalThb: Number.isFinite(totalThb) ? totalThb : 0,
        itemCount: itemCount > 0 ? itemCount : values.length,
      };
    } catch {
      return null;
    }
  };

  const injectShareMetaTags = async (
    html: string,
    req: express.Request
  ): Promise<string> => {
    const origin = resolveRequestOrigin(req);
    const ogImagePath = "/og-shop-cover.jpg?v=3";
    const absoluteOgImage = `${origin}${ogImagePath}`;

    const rawTrack =
      typeof req.query.track === "string" ? req.query.track.trim() : "";
    const hasValidTrack = PUBLIC_SHARE_TOKEN_REGEX.test(rawTrack);
    const trackedMeta = hasValidTrack
      ? await resolvePublicOrderShareForMeta(rawTrack)
      : null;

    const rawShop =
      typeof req.query.shop === "string" ? req.query.shop.trim() : "";
    const hasValidShop = PUBLIC_SHARE_TOKEN_REGEX.test(rawShop);
    const shopRecord = hasValidShop ? publicShopsMap.get(rawShop) : undefined;

    const canonicalUrl = hasValidTrack
      ? `${origin}/?track=${encodeURIComponent(rawTrack)}`
      : hasValidShop
        ? `${origin}/?shop=${encodeURIComponent(rawShop)}`
        : `${origin}/`;

    let result = html.replaceAll(
      `content="${ogImagePath}"`,
      `content="${escapeHtmlAttr(absoluteOgImage)}"`
    );
    result = result.replaceAll(
      `"image": "${ogImagePath}"`,
      `"image": "${escapeHtmlAttr(absoluteOgImage)}"`
    );

    if (trackedMeta) {
      const ownerLabel = formatShareOwnerLabelServer(trackedMeta.customerName);
      const statusLabel =
        ORDER_STATUS_TH_LABEL[trackedMeta.status] || "ตรวจสอบสถานะล่าสุด";
      const customTitle = `ออเดอร์ของ${ownerLabel} (#${trackedMeta.orderId}) · DénewStock`;
      const customDesc = `สรุปออเดอร์ของ${ownerLabel} · ${trackedMeta.itemCount} ชิ้น · ยอดรวม ฿${trackedMeta.totalThb.toLocaleString("th-TH")} · สถานะ: ${statusLabel} · ร้าน ${trackedMeta.storeName}`;
      const safeTitle = escapeHtmlAttr(customTitle);
      const safeDesc = escapeHtmlAttr(customDesc);

      result = result
        .replace(/<title>[^<]*<\/title>/, `<title>${safeTitle}</title>`)
        .replace(
          /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
          `<meta name="description" content="${safeDesc}" />`
        )
        .replace(
          /<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/,
          `<meta property="og:title" content="${safeTitle}" />`
        )
        .replace(
          /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/,
          `<meta name="twitter:title" content="${safeTitle}" />`
        )
        .replace(
          /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/,
          `<meta property="og:description" content="${safeDesc}" />`
        )
        .replace(
          /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/,
          `<meta name="twitter:description" content="${safeDesc}" />`
        );
    } else if (hasValidShop) {
      const inStockCount = shopRecord
        ? shopRecord.products.filter((p) => p.stock > 0).length
        : 0;
      const customTitle = "สั่งซื้อสินค้า ร้านจง หาดใหญ่ Dénewbagstore";
      const customDesc =
        inStockCount > 0
          ? `เลือกชมสินค้าพร้อมส่ง ${inStockCount} รุ่น เช็กสีพร้อมส่งและกดสั่งออเดอร์ได้ทันทีที่ ร้านจง หาดใหญ่ Dénewbagstore`
          : "เลือกชมสินค้าพร้อมส่งในคลัง เช็กสีและจำนวนคงเหลือ พร้อมกดสั่งออเดอร์ได้ทันทีที่ ร้านจง หาดใหญ่ Dénewbagstore";
      const safeTitle = escapeHtmlAttr(customTitle);
      const safeDesc = escapeHtmlAttr(customDesc);

      result = result
        .replace(/<title>[^<]*<\/title>/, `<title>${safeTitle}</title>`)
        .replace(
          /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
          `<meta name="description" content="${safeDesc}" />`
        )
        .replace(
          /<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/,
          `<meta property="og:title" content="${safeTitle}" />`
        )
        .replace(
          /<meta\s+property="og:site_name"\s+content="[^"]*"\s*\/>/,
          `<meta property="og:site_name" content="${safeTitle}" />`
        )
        .replace(
          /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/,
          `<meta name="twitter:title" content="${safeTitle}" />`
        )
        .replace(
          /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/,
          `<meta property="og:description" content="${safeDesc}" />`
        )
        .replace(
          /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/,
          `<meta name="twitter:description" content="${safeDesc}" />`
        );
    }

    const extraHeadTags = [
      `    <meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`,
      `    <link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`,
    ].join("\n");

    return result.replace("</head>", `${extraHeadTags}\n  </head>`);
  };

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: "spa",
    });

    app.get(["/", "/index.html"], async (req, res, next) => {
      try {
        const indexPath = path.resolve(__dirname, "index.html");
        const rawHtml = await fs.readFile(indexPath, "utf-8");
        const transformed = await vite.transformIndexHtml(
          req.originalUrl,
          rawHtml
        );
        const finalHtml = await injectShareMetaTags(transformed, req);
        res
          .status(200)
          .setHeader("Content-Type", "text/html; charset=utf-8")
          .setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
          .setHeader("Pragma", "no-cache")
          .end(finalHtml);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    const STATIC_ASSET_EXT_REGEX =
      /\.(js|mjs|cjs|css|map|json|webmanifest|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot)$/i;

    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, "/");
          if (
            normalized.endsWith(".html") ||
            normalized.endsWith("/sw.js") ||
            normalized.endsWith("/manifest.webmanifest") ||
            /\/workbox-[^/]+\.js$/.test(normalized)
          ) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          } else if (normalized.includes("/assets/")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      })
    );
    app.get("*", async (req, res) => {
      // Never return index.html for missing JS/CSS chunks or asset requests (causes Safari "Importing a module script failed")
      if (
        req.path.startsWith("/assets/") ||
        req.path.startsWith("/api/") ||
        STATIC_ASSET_EXT_REGEX.test(req.path)
      ) {
        res
          .status(404)
          .setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
          .type("text/plain")
          .end("Not Found");
        return;
      }

      try {
        const rawHtml = await fs.readFile(
          path.join(distPath, "index.html"),
          "utf-8"
        );
        const finalHtml = await injectShareMetaTags(rawHtml, req);
        res
          .status(200)
          .setHeader("Content-Type", "text/html; charset=utf-8")
          .setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
          .setHeader("Pragma", "no-cache")
          .end(finalHtml);
      } catch {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        res.sendFile(path.join(distPath, "index.html"));
      }
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`DenewStock running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
