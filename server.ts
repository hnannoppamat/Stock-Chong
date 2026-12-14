import express from "express";
import fs from "fs/promises";
import crypto from "crypto";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import multer from "multer";
import dotenv from "dotenv";
import * as webpush from "web-push";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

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

  // --- Server-Side Gemini Vision: Batch Product Photo Analyzer ---
  const BATCH_AI_RATE_WINDOW_MS = 60_000;
  const BATCH_AI_MAX_REQ_PER_WINDOW = 60;
  const batchAiRateBuckets = new Map<string, number[]>();

  const checkBatchAiRateLimit = (uid: string): boolean => {
    const now = Date.now();
    const prev = batchAiRateBuckets.get(uid) || [];
    const recent = prev.filter((ts) => now - ts < BATCH_AI_RATE_WINDOW_MS);
    if (recent.length >= BATCH_AI_MAX_REQ_PER_WINDOW) {
      batchAiRateBuckets.set(uid, recent);
      return false;
    }
    recent.push(now);
    batchAiRateBuckets.set(uid, recent);
    if (batchAiRateBuckets.size > 500) {
      for (const [key, list] of batchAiRateBuckets.entries()) {
        if (list.every((ts) => now - ts >= BATCH_AI_RATE_WINDOW_MS)) {
          batchAiRateBuckets.delete(key);
        }
      }
    }
    return true;
  };

  const BATCH_PHOTO_DATA_URL_REGEX =
    /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

  app.post("/api/products/analyze-batch-photo", async (req, res) => {
    try {
      const authHeader = String(req.headers.authorization || "").trim();
      const idToken = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const verified = await verifyFirebaseIdToken(idToken);
      if (!verified) {
        res.status(401).json({
          ok: false,
          errorCode: "UNAUTHORIZED",
          error: "กรุณาเข้าสู่ระบบใหม่อีกครั้งก่อนใช้ AI อ่านรูป",
        });
        return;
      }

      if (!checkBatchAiRateLimit(verified.uid)) {
        res.status(429).json({
          ok: false,
          errorCode: "RATE_LIMIT",
          error: "ส่งคำขอ AI ถี่เกินกำหนดชั่วคราว กรุณารอสักครู่แล้วกดลองใหม่",
        });
        return;
      }

      const apiKey = (process.env.GEMINI_API_KEY || "")
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim();
      if (!apiKey) {
        res.status(503).json({
          ok: false,
          errorCode: "MISSING_API_KEY",
          error:
            "ยังไม่ได้ตั้งค่า GEMINI_API_KEY บนเซิร์ฟเวอร์ (เพิ่มคีย์จาก Google AI Studio ที่ขึ้นต้นด้วย AIza... ใน Settings > Secrets หรือ Environment Variables เพื่อใช้ AI อ่านรูป)",
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const imageDataUrl =
        typeof body.imageDataUrl === "string" ? body.imageDataUrl.trim() : "";
      const match = imageDataUrl.match(BATCH_PHOTO_DATA_URL_REGEX);
      if (!match) {
        res.status(400).json({
          ok: false,
          errorCode: "INVALID_IMAGE",
          error: "รูปแบบไฟล์รูปภาพไม่รองรับ (รองรับ JPG, PNG, WebP)",
        });
        return;
      }

      const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
      const base64Data = match[2].replace(/\s+/g, "");
      if (base64Data.length === 0 || base64Data.length > 4_500_000) {
        res.status(400).json({
          ok: false,
          errorCode: "IMAGE_TOO_LARGE",
          error: "ขนาดรูปภาพใหญ่เกินไป กรุณาลองเลือกไฟล์ใหม่",
        });
        return;
      }

      const categoryHint =
        typeof body.categoryHint === "string"
          ? body.categoryHint.trim().slice(0, 80)
          : "";
      const rawCategories = Array.isArray(body.categories) ? body.categories : [];
      const categoriesList = rawCategories
        .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        .map((c) => c.trim().slice(0, 60))
        .slice(0, 30);
      const isOwner = body.role === "owner";

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const promptLines = [
        "คุณคือผู้ช่วยจัดการสต็อกร้านกระเป๋าและแฟชั่นในไทย (ร้านจง หาดใหญ่ Dénewbagstore)",
        "วิเคราะห์รูปภาพสินค้านี้แล้วดึงข้อมูลสำคัญเป็นภาษาไทยที่กระชับ ใช้งานได้จริงในระบบคลังสินค้า:",
        categoryHint ? `- หมวดหมู่ที่พนักงานเลือกไว้: "${categoryHint}"` : "",
        categoriesList.length > 0
          ? `- หมวดหมู่ที่มีในร้าน: ${categoriesList.join(", ")}`
          : "",
        "กติกาสำคัญ:",
        "1. sku: อ่านรหัสสินค้า/รหัสรุ่นที่พิมพ์อยู่บนรูป ป้ายแท็ก หรือลายน้ำ (เช่น 3085, No.551 -> 551, A128) หากไม่มีตัวเลข/รหัสบนรูปให้คืนค่าว่าง \"\" ห้ามเดารหัสเอง",
        "2. name: ตั้งชื่อสินค้าภาษาไทยสั้นกระชับ ชัดเจน เห็นภาพสินค้า (เช่น \"กระเป๋าสะพายข้างหนัง PU ทรงกล่อง\", \"เป้ผ้าไนลอนกันน้ำ\")",
        "3. sellPriceThb: ราคาขาย (บาท) เฉพาะเมื่อมีตัวเลขราคาขายระบุชัดบนรูป/ป้ายราคา หากไม่มีราคาบนรูปให้คืน -1 ห้ามเดาราคาเอง",
        "4. landedCostThb: ต้นทุน (บาท) เฉพาะเมื่อมีป้ายระบุว่าเป็นราคาทุนชัดเจน มิฉะนั้นคืน -1",
        "5. colors: รายชื่อสีกระเป๋าทั้งหมดที่มองเห็นในรูปเป็นภาษาไทยสั้นๆ (เช่น ดำ, ขาว, ครีม, เบจ, น้ำตาล, น้ำตาลเข้ม, ชมพู, แดง, เทา, เขียว, ฟ้า, กรมท่า, กากี, ม่วง, เหลือง) หากในรูปมีหลายใบหลายสีให้ระบุทุกสีที่เห็น",
        "6. size: ถ้ามีขนาดพิมพ์บนรูปให้อ่านตามจริง (เช่น \"24×16×8 ซม.\" หรือ \"8 นิ้ว\") ถ้าไม่มีให้ประเมินสั้นๆ จากสัดส่วน (เช่น \"ใบเล็ก/มินิ\", \"ขนาดกลาง\", \"ใบใหญ่ ใส่ A4 ได้\")",
        "7. material: วัสดุหลักที่สังเกตเห็น (เช่น หนัง PU, ผ้าไนลอน, ผ้าแคนวาส, ผ้าลูกฟูก, ผ้าร่มกันน้ำ, หนังกลับ)",
        "8. usageStyle: รูปแบบการใช้งาน (เช่น สะพายข้าง, สะพายไหล่, ถือ/สะพายได้, เป้สะพายหลัง, คาดอก/คาดเอว, กระเป๋าสตางค์, กระเป๋าเดินทาง)",
        "9. targetGender: เลือกหนึ่งค่าจาก ผู้หญิง, ผู้ชาย, ใช้ได้ทั้งชาย-หญิง, เด็ก",
        "10. searchTags: คีย์เวิร์ดภาษาไทย 4-8 คำคั่นด้วยลูกน้ำ ช่วยค้นหาในคลัง (เช่น ทรงกล่อง, สายโซ่, ซิปบน, มินิมอล, ไปทำงาน)",
      ].filter(Boolean);

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          sku: { type: Type.STRING },
          name: { type: Type.STRING },
          sellPriceThb: { type: Type.NUMBER },
          landedCostThb: { type: Type.NUMBER },
          colors: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          size: { type: Type.STRING },
          material: { type: Type.STRING },
          usageStyle: { type: Type.STRING },
          targetGender: { type: Type.STRING },
          searchTags: { type: Type.STRING },
        },
        required: [
          "sku",
          "name",
          "sellPriceThb",
          "landedCostThb",
          "colors",
          "size",
          "material",
          "usageStyle",
          "targetGender",
          "searchTags",
        ],
      };

      const runGeminiCall = async () => {
        return await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
              {
                text: promptLines.join("\n"),
              },
            ],
          },
          config: {
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
            responseMimeType: "application/json",
            responseSchema,
          },
        });
      };

      let response;
      try {
        response = await runGeminiCall();
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const status =
          typeof (firstErr as { status?: unknown })?.status === "number"
            ? (firstErr as { status: number }).status
            : 0;
        const isTransient =
          status >= 500 ||
          /timeout|ETIMEDOUT|ECONNRESET|UNAVAILABLE|503|502|500/i.test(msg);
        if (!isTransient) throw firstErr;
        await new Promise((r) => setTimeout(r, 600));
        response = await runGeminiCall();
      }

      const rawText = (response.text || "").trim();
      if (!rawText) {
        res.status(502).json({
          ok: false,
          errorCode: "EMPTY_RESPONSE",
          error: "AI ไม่ส่งผลลัพธ์กลับมา กรุณากดลองใหม่อีกครั้ง",
        });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const cleanStr = (v: unknown, maxLen: number): string =>
        typeof v === "string" ? v.trim().slice(0, maxLen) : "";
      const cleanPrice = (v: unknown): number | null => {
        const n = typeof v === "number" ? v : Number(v);
        if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) return null;
        return Math.round(n * 100) / 100;
      };

      const rawColors = Array.isArray(parsed.colors) ? parsed.colors : [];
      const colors = Array.from(
        new Set(
          rawColors
            .filter((c): c is string => typeof c === "string")
            .map((c) => c.trim().replace(/^สี/, "").trim().slice(0, 32))
            .filter(Boolean)
        )
      ).slice(0, 10);

      const rawSku = cleanStr(parsed.sku, 64)
        .replace(/^(no\.?|sku[:\s-]*|#)/i, "")
        .trim();

      res.json({
        ok: true,
        data: {
          sku: rawSku,
          name: cleanStr(parsed.name, 140),
          sellPriceThb: cleanPrice(parsed.sellPriceThb),
          landedCostThb: isOwner ? cleanPrice(parsed.landedCostThb) : null,
          colors,
          size: cleanStr(parsed.size, 100),
          material: cleanStr(parsed.material, 100),
          usageStyle: cleanStr(parsed.usageStyle, 100),
          targetGender: cleanStr(parsed.targetGender, 60),
          searchTags: cleanStr(parsed.searchTags, 240),
        },
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const errStatus =
        typeof (err as { status?: unknown })?.status === "number"
          ? (err as { status: number }).status
          : 0;

      if (
        errStatus === 429 ||
        /RESOURCE_EXHAUSTED|quota|429/i.test(errMsg)
      ) {
        console.warn("[analyze-batch-photo] Gemini rate limited (429)");
        res.status(429).json({
          ok: false,
          errorCode: "RATE_LIMIT",
          error:
            "ใช้งาน AI เกินโควต้าชั่วคราว กรุณารอสักครู่แล้วกดลองใหม่ หรือคีย์ข้อมูลเองได้ทันที",
        });
        return;
      }
      if (
        errStatus === 401 ||
        errStatus === 403 ||
        /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i.test(
          errMsg
        )
      ) {
        console.warn("[analyze-batch-photo] Invalid or unauthorized GEMINI_API_KEY");
        res.status(503).json({
          ok: false,
          errorCode: "INVALID_API_KEY",
          error:
            "GEMINI_API_KEY ไม่ถูกต้อง กรุณาเปลี่ยนเป็นคีย์จาก Google AI Studio ที่ขึ้นต้นด้วย AIza... ใน Settings > Secrets (หรือ Environment Variables)",
        });
        return;
      }
      if (/timeout|ETIMEDOUT|AbortError/i.test(errMsg)) {
        console.warn("[analyze-batch-photo] Gemini request timed out");
        res.status(504).json({
          ok: false,
          errorCode: "TIMEOUT",
          error: "AI ใช้เวลาอ่านรูปนานเกินไป กรุณากดลองใหม่อีกครั้ง",
        });
        return;
      }

      console.error("[analyze-batch-photo] Unexpected Gemini error:", errStatus);
      res.status(502).json({
        ok: false,
        errorCode: "AI_ERROR",
        error: "AI อ่านรูปไม่สำเร็จชั่วคราว กรุณากดลองใหม่หรือคีย์ข้อมูลเอง",
      });
    }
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

    // Immediately notify registered mobile/desktop devices via Web Push
    void dispatchShopWebPush({
      shopToken,
      type: "new_order",
      title: `ออเดอร์ใหม่ #${orderId}`,
      body: `${customerName} สั่งซื้อ ${validatedItems.length} รายการ รวม ฿${totalThb.toLocaleString()}`,
      url: "/?openTab=orders",
      tag: `order-${orderId}`,
    });

    res.status(201).json({
      ok: true,
      order: incomingOrder,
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

  // --- Real Web Push Notifications (Background Mobile/Desktop Alerts for New Orders & Customer Chat) ---
  const VAPID_KEYS_FILE = path.resolve(__dirname, "data", "vapid-keys.json");
  const PUSH_SUBS_FILE = path.resolve(
    __dirname,
    "data",
    "push-subscriptions.json"
  );

  interface StoredPushSubscriptionRecord {
    endpoint: string;
    keys: {
      p256dh: string;
      auth: string;
    };
    ownerUid: string;
    shopToken: string;
    deviceLabel: string;
    enabledForOrders: boolean;
    enabledForChat: boolean;
    updatedAtMs: number;
  }

  let vapidPublicKey = "";
  let vapidPrivateKey = "";
  const vapidSubject = "mailto:notifications@denewbagstore.app";

  try {
    const savedVapidRaw = await fs.readFile(VAPID_KEYS_FILE, "utf-8");
    const parsed = JSON.parse(savedVapidRaw) as {
      publicKey?: string;
      privateKey?: string;
    };
    if (parsed.publicKey && parsed.privateKey) {
      vapidPublicKey = parsed.publicKey.trim();
      vapidPrivateKey = parsed.privateKey.trim();
    }
  } catch {
    // Generate persistent VAPID keys automatically once if none exist yet
  }

  if (!vapidPublicKey || !vapidPrivateKey) {
    const generated = webpush.generateVAPIDKeys();
    vapidPublicKey = generated.publicKey;
    vapidPrivateKey = generated.privateKey;
    try {
      await fs.mkdir(path.dirname(VAPID_KEYS_FILE), { recursive: true });
      await fs.writeFile(
        VAPID_KEYS_FILE,
        JSON.stringify(
          { publicKey: vapidPublicKey, privateKey: vapidPrivateKey },
          null,
          2
        ),
        { encoding: "utf-8", mode: 0o600 }
      );
    } catch {
      // Non-fatal in ephemeral read-only environments
    }
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  const pushSubscriptionsMap = new Map<string, StoredPushSubscriptionRecord>();

  const loadPushSubscriptions = async () => {
    try {
      const raw = await fs.readFile(PUSH_SUBS_FILE, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (
            item &&
            typeof item === "object" &&
            typeof (item as StoredPushSubscriptionRecord).endpoint === "string" &&
            (item as StoredPushSubscriptionRecord).endpoint.startsWith("https://") &&
            typeof (item as StoredPushSubscriptionRecord).keys?.p256dh === "string" &&
            typeof (item as StoredPushSubscriptionRecord).keys?.auth === "string" &&
            typeof (item as StoredPushSubscriptionRecord).ownerUid === "string" &&
            typeof (item as StoredPushSubscriptionRecord).shopToken === "string"
          ) {
            const rec = item as StoredPushSubscriptionRecord;
            pushSubscriptionsMap.set(rec.endpoint, rec);
          }
        }
      }
    } catch {
      // Fresh start
    }
  };

  const persistPushSubscriptions = async () => {
    try {
      await fs.mkdir(path.dirname(PUSH_SUBS_FILE), { recursive: true });
      await fs.writeFile(
        PUSH_SUBS_FILE,
        JSON.stringify(Array.from(pushSubscriptionsMap.values()), null, 2),
        { encoding: "utf-8", mode: 0o600 }
      );
    } catch {
      // Non-fatal
    }
  };

  await loadPushSubscriptions();

  const pushEventRateMap = new Map<string, number[]>();

  function isWithinPushRateLimit(key: string, maxPerMinute = 18): boolean {
    const now = Date.now();
    const cutoff = now - 60_000;
    const recent = (pushEventRateMap.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxPerMinute) {
      pushEventRateMap.set(key, recent);
      return false;
    }
    recent.push(now);
    pushEventRateMap.set(key, recent);
    return true;
  }

  async function dispatchShopWebPush(params: {
    shopToken: string;
    ownerUid?: string;
    type: "new_order" | "customer_chat" | "test";
    title: string;
    body: string;
    url: string;
    tag: string;
  }): Promise<{ sent: number; failed: number }> {
    const targets = Array.from(pushSubscriptionsMap.values()).filter((sub) => {
      if (params.ownerUid) {
        if (sub.ownerUid !== params.ownerUid) return false;
      } else if (sub.shopToken !== params.shopToken) {
        return false;
      }
      if (params.type === "new_order" && !sub.enabledForOrders) return false;
      if (params.type === "customer_chat" && !sub.enabledForChat) return false;
      return true;
    });

    if (targets.length === 0) return { sent: 0, failed: 0 };

    const payload = JSON.stringify({
      type: params.type,
      title: params.title.slice(0, 120),
      body: params.body.slice(0, 220),
      url: params.url.startsWith("/") ? params.url : "/",
      tag: params.tag.slice(0, 64),
      timestamp: Date.now(),
    });

    let sent = 0;
    let failed = 0;
    let pruned = false;

    await Promise.all(
      targets.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: sub.keys,
            },
            payload,
            {
              TTL: 60 * 60 * 12,
              urgency: "high",
            }
          );
          sent += 1;
        } catch (err: unknown) {
          failed += 1;
          const statusCode =
            typeof err === "object" && err !== null && "statusCode" in err
              ? Number((err as { statusCode?: unknown }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            pushSubscriptionsMap.delete(sub.endpoint);
            pruned = true;
          }
        }
      })
    );

    if (pruned) {
      await persistPushSubscriptions();
    }
    return { sent, failed };
  }

  app.get("/api/push/vapid-public-key", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, publicKey: vapidPublicKey });
  });

  app.get("/api/push/status", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }
    const shopToken = String(req.query.shopToken || "").trim();
    const matching = Array.from(pushSubscriptionsMap.values()).filter(
      (s) =>
        s.ownerUid === verified.uid &&
        (!shopToken || s.shopToken === shopToken)
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      deviceCount: matching.length,
      devices: matching.map((s) => ({
        deviceLabel: s.deviceLabel,
        enabledForOrders: s.enabledForOrders,
        enabledForChat: s.enabledForChat,
        updatedAtMs: s.updatedAtMs,
      })),
    });
  });

  app.post("/api/push/subscribe", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }

    const body = req.body as {
      shopToken?: unknown;
      deviceLabel?: unknown;
      enabledForOrders?: unknown;
      enabledForChat?: unknown;
      subscription?: {
        endpoint?: unknown;
        keys?: { p256dh?: unknown; auth?: unknown };
      };
    };

    const shopToken =
      typeof body?.shopToken === "string" ? body.shopToken.trim() : "";
    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shopToken)) {
      res.status(400).json({ ok: false, error: "รหัสลิงก์หน้าร้านไม่ถูกต้อง" });
      return;
    }

    const endpoint =
      typeof body?.subscription?.endpoint === "string"
        ? body.subscription.endpoint.trim()
        : "";
    const p256dh =
      typeof body?.subscription?.keys?.p256dh === "string"
        ? body.subscription.keys.p256dh.trim()
        : "";
    const auth =
      typeof body?.subscription?.keys?.auth === "string"
        ? body.subscription.keys.auth.trim()
        : "";

    if (
      !endpoint.startsWith("https://") ||
      endpoint.length > 2048 ||
      !p256dh ||
      p256dh.length > 512 ||
      !auth ||
      auth.length > 512
    ) {
      res
        .status(400)
        .json({ ok: false, error: "ข้อมูลอุปกรณ์สำหรับรับแจ้งเตือนไม่ถูกต้อง" });
      return;
    }

    const deviceLabel =
      typeof body?.deviceLabel === "string" && body.deviceLabel.trim()
        ? body.deviceLabel.trim().slice(0, 80)
        : "อุปกรณ์ร้านค้า";

    pushSubscriptionsMap.set(endpoint, {
      endpoint,
      keys: { p256dh, auth },
      ownerUid: verified.uid,
      shopToken,
      deviceLabel,
      enabledForOrders: body?.enabledForOrders !== false,
      enabledForChat: body?.enabledForChat !== false,
      updatedAtMs: Date.now(),
    });

    // Enforce reasonable global cap (max 500 devices)
    while (pushSubscriptionsMap.size > 500) {
      const oldestKey = pushSubscriptionsMap.keys().next().value;
      if (!oldestKey) break;
      pushSubscriptionsMap.delete(oldestKey);
    }

    await persistPushSubscriptions();

    const ownerDeviceCount = Array.from(pushSubscriptionsMap.values()).filter(
      (s) => s.ownerUid === verified.uid && s.shopToken === shopToken
    ).length;

    res.json({ ok: true, deviceCount: ownerDeviceCount });
  });

  app.post("/api/push/unsubscribe", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }
    const body = req.body as { endpoint?: unknown };
    const endpoint =
      typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
    const existing = pushSubscriptionsMap.get(endpoint);
    if (existing && existing.ownerUid === verified.uid) {
      pushSubscriptionsMap.delete(endpoint);
      await persistPushSubscriptions();
    }
    res.json({ ok: true });
  });

  app.post("/api/push/test", async (req, res) => {
    const authHeader = req.header("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อน" });
      return;
    }
    const body = req.body as { shopToken?: unknown };
    const shopToken =
      typeof body?.shopToken === "string" ? body.shopToken.trim() : "";
    const result = await dispatchShopWebPush({
      shopToken,
      ownerUid: verified.uid,
      type: "test",
      title: "ทดสอบแจ้งเตือน ร้านจง Dénew Bag Store",
      body: "แจ้งเตือนเด้งหน้าจอพร้อมใช้งานแล้ว! เมื่อลูกค้าทักแชทหรือสั่งสินค้าจะเด้งทันที",
      url: "/?openTab=customer-chat",
      tag: `test-${Date.now()}`,
    });
    if (result.sent === 0) {
      res.status(400).json({
        ok: false,
        error: "ยังไม่มีอุปกรณ์ที่เปิดรับแจ้งเตือนไว้ กรุณากดเปิดแจ้งเตือนบนเครื่องนี้ก่อนค่ะ",
      });
      return;
    }
    res.json({ ok: true, sent: result.sent });
  });

  app.post("/api/push/notify-event", async (req, res) => {
    const body = req.body as {
      shopToken?: unknown;
      type?: unknown;
      customerName?: unknown;
      preview?: unknown;
      orderId?: unknown;
      totalThb?: unknown;
      itemCount?: unknown;
    };

    const shopToken =
      typeof body?.shopToken === "string" ? body.shopToken.trim() : "";
    const eventType =
      body?.type === "new_order" || body?.type === "customer_chat"
        ? body.type
        : null;

    if (!PUBLIC_SHARE_TOKEN_REGEX.test(shopToken) || !eventType) {
      res.status(400).json({ ok: false, error: "พารามิเตอร์ไม่ถูกต้อง" });
      return;
    }

    if (!isWithinPushRateLimit(`push:${shopToken}`, 18)) {
      res.status(429).json({ ok: false, error: "ส่งแจ้งเตือนถี่เกินไป" });
      return;
    }

    const customerName =
      typeof body?.customerName === "string" && body.customerName.trim()
        ? body.customerName.trim().slice(0, 60)
        : "ลูกค้าหน้าร้าน";

    if (eventType === "new_order") {
      const orderId =
        typeof body?.orderId === "string"
          ? body.orderId.trim().slice(0, 48)
          : "";
      const totalThb = Math.max(
        0,
        Math.min(10_000_000, Number(body?.totalThb) || 0)
      );
      const itemCount = Math.max(
        1,
        Math.min(999, Math.round(Number(body?.itemCount) || 1))
      );
      const result = await dispatchShopWebPush({
        shopToken,
        type: "new_order",
        title: orderId ? `ออเดอร์ใหม่ #${orderId}` : "มีออเดอร์ใหม่จากหน้าร้าน!",
        body: `${customerName} สั่งซื้อ ${itemCount} รายการ ยอดรวม ฿${totalThb.toLocaleString()}`,
        url: "/?openTab=orders",
        tag: orderId ? `order-${orderId}` : `order-${Date.now()}`,
      });
      res.json({ ok: true, sent: result.sent });
      return;
    }

    const preview =
      typeof body?.preview === "string" && body.preview.trim()
        ? body.preview.trim().slice(0, 140)
        : "ส่งข้อความใหม่ถึงร้านค้า";

    const result = await dispatchShopWebPush({
      shopToken,
      type: "customer_chat",
      title: `แชทใหม่จาก ${customerName}`,
      body: preview,
      url: "/?openTab=customer-chat",
      tag: `chat-${shopToken.slice(0, 12)}`,
    });
    res.json({ ok: true, sent: result.sent });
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
