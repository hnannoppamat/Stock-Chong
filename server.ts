import express from "express";
import fs from "fs/promises";
import crypto from "crypto";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import multer from "multer";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import {
  attachLiveSyncServer,
  roomIdForUid,
  verifyFirebaseIdToken,
} from "./serverLiveSync.ts";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "15mb" }));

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

  async function tryUploadToImgbb(
    buf: Buffer,
    name: string
  ): Promise<string | null> {
    const apiKey = process.env.IMGBB_API_KEY?.trim();
    if (!apiKey) return null;
    try {
      const form = new URLSearchParams();
      form.set("image", buf.toString("base64"));
      form.set("name", name);
      const res = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
          signal: AbortSignal.timeout(10000),
        }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        success?: boolean;
        data?: { url?: string; display_url?: string };
      };
      const url = json.data?.display_url || json.data?.url;
      if (typeof url === "string" && url.startsWith("https://")) {
        return url;
      }
      return null;
    } catch {
      return null;
    }
  }

  app.get("/api/photos/status", (_req, res) => {
    const hasImgbb = Boolean(process.env.IMGBB_API_KEY?.trim());
    res.json({
      ready: true,
      provider: hasImgbb ? "imgbb_cdn" : "server_storage",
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

      // Try optional permanent CDN first if IMGBB_API_KEY is configured
      const cdnUrl = await tryUploadToImgbb(rawBuffer, id);
      if (cdnUrl) {
        res.status(201).json({
          ok: true,
          id,
          filename,
          url: cdnUrl,
          mimeType: detected.mimeType,
          size: rawBuffer.length,
          storage: "imgbb_cdn",
        });
        return;
      }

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

  app.post("/api/upload-photo", handleMulterOrNext, handlePhotoUpload);
  app.post("/api/photos/upload", handleMulterOrNext, handlePhotoUpload);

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
      res.status(404).json({ error: "ไม่พบรูปภาพที่ต้องการ" });
    }
  });

  app.delete("/api/photos/:filename", async (req, res) => {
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
  });

  app.post("/api/chat", async (req, res) => {
    try {
      const { messages, useSearch, fastMode, storeContext, roleMode } =
        req.body as {
          messages?: Array<{ role?: string; text?: string }>;
          useSearch?: boolean;
          fastMode?: boolean;
          storeContext?: string;
          roleMode?: "owner" | "staff";
        };

      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: "กรุณาส่งข้อความที่ต้องการสอบถาม" });
        return;
      }

      const sanitizedMessages = messages
        .slice(-20)
        .filter(
          (m): m is { role: "user" | "model"; text: string } =>
            (m?.role === "user" || m?.role === "model") &&
            typeof m?.text === "string" &&
            m.text.trim().length > 0
        )
        .map((m) => ({
          role: m.role,
          text: m.text.trim().slice(0, 4000),
        }));

      if (
        sanitizedMessages.length === 0 ||
        sanitizedMessages[sanitizedMessages.length - 1].role !== "user"
      ) {
        res.status(400).json({ error: "รูปแบบข้อความสนทนาไม่ถูกต้อง" });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Secrets panel จึงไม่สามารถใช้งานผู้ช่วย AI ได้",
        });
        return;
      }

      const searchEnabled = useSearch !== false;
      const model = searchEnabled
        ? "gemini-4-hydrogen"
        : fastMode
          ? "gemini-3.1-flash-lite"
          : "gemini-4-hydrogen";

      const isStaff = roleMode === "staff";
      const safeStoreContext =
        typeof storeContext === "string" ? storeContext.slice(0, 8000) : "";

      const systemInstruction = [
        "คุณคือ 'ผู้ช่วย AI ร้าน DénewStock' ผู้เชี่ยวชาญด้านการจัดการคลังสินค้า การนำเข้าสินค้าจีน-ไทย การแพ็คและจัดส่งพัสดุในไทย และการวางแผนธุรกิจร้านค้าปลีก/ส่ง",
        "ตอบเป็นภาษาไทยที่สุภาพ กระชับ ชัดเจน อ่านง่าย ใช้หัวข้อย่อยและตัวเลขให้ชัดเจนเมื่อสรุปข้อมูล",
        isStaff
          ? "ขณะนี้ผู้ใช้งานอยู่ใน 'โหมดพนักงาน' ห้ามเปิดเผย คาดเดา หรือคำนวณต้นทุนนำเข้า ราคาทุนต่อชิ้น ราคาหยวน หรือกำไรสุทธิ ให้เน้นช่วยเรื่องสต็อกสินค้า สินค้าใกล้หมด สีสินค้า การแพ็คของ ออเดอร์ และข้อมูลขนส่งทั่วไปเท่านั้น"
          : "ขณะนี้ผู้ใช้งานอยู่ใน 'โหมดเจ้าของร้าน' สามารถช่วยวิเคราะห์สต็อกใกล้หมด วางแผนสั่งเติมสินค้า วิเคราะห์ต้นทุนนำเข้า อัตราแลกเปลี่ยนหยวน-บาท กำไรต่อชิ้น และยอดขายได้อย่างเต็มที่",
        searchEnabled
          ? "คุณสามารถใช้ Google Search เพื่อค้นหาข้อมูลปัจจุบันแบบเรียลไทม์ เช่น อัตราแลกเปลี่ยน CNY/THB วันนี้ ค่าส่งขนส่งในไทยล่าสุด (Flash, J&T, Kerry, ไปรษณีย์ไทย) เทรนด์สินค้า หรือข่าวสารตลาด เมื่อใช้ข้อมูลจากเว็บให้สรุปชัดเจนและระบุวันที่/บริบทของข้อมูล"
          : "ตอบคำถามจากข้อมูลคลังสินค้าและออเดอร์ของร้านที่ให้ไว้ด้านล่าง อย่าแต่งข้อมูลสต็อกหรือออเดอร์ที่ไม่มีอยู่จริง",
        safeStoreContext
          ? `\n--- ข้อมูลร้านค้าปัจจุบัน (อัปเดตสดจากระบบ) ---\n${safeStoreContext}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");

      const contents = sanitizedMessages.map((msg) => ({
        role: msg.role,
        parts: [{ text: msg.text }],
      }));

      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          ...(searchEnabled ? { tools: [{ googleSearch: {} }] } : {}),
        },
      });

      const replyText =
        response.text?.trim() ||
        "ขออภัย ระบบไม่สามารถสร้างคำตอบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง";

      const groundingMetadata = response.candidates?.[0]?.groundingMetadata;
      const rawChunks = groundingMetadata?.groundingChunks ?? [];
      const seenUris = new Set<string>();
      const sources: Array<{ title: string; uri: string }> = [];

      for (const chunk of rawChunks) {
        const uri = chunk.web?.uri;
        const title = chunk.web?.title;
        if (
          typeof uri === "string" &&
          (uri.startsWith("https://") || uri.startsWith("http://")) &&
          !seenUris.has(uri)
        ) {
          seenUris.add(uri);
          sources.push({
            title:
              typeof title === "string" && title.trim()
                ? title.trim()
                : uri,
            uri,
          });
        }
      }

      const searchQueries = Array.isArray(groundingMetadata?.webSearchQueries)
        ? groundingMetadata.webSearchQueries.filter(
            (q): q is string => typeof q === "string" && q.trim().length > 0
          )
        : [];

      res.json({
        reply: replyText,
        sources,
        searchQueries,
        modelUsed: model,
        searchUsed: searchEnabled,
      });
    } catch (error) {
      console.error("Error in /api/chat:", error);
      const message =
        error instanceof Error
          ? error.message
          : "เกิดข้อผิดพลาดในการเชื่อมต่อผู้ช่วย AI";
      res.status(500).json({ error: message });
    }
  });

  // --- AI Stock-In Bill Scanner (Gemini Vision Structured Extraction) ---
  const BILL_SCAN_ALLOWED_PAYMENTS = new Set([
    "โอนธนาคาร",
    "เงินสด",
    "พร้อมเพย์",
    "บัตรเครดิต",
  ]);
  const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

  interface ScannedBillItem {
    sku: string;
    name: string;
    category: string;
    colorName: string;
    quantity: number;
    unitCostThb?: number;
    sellPriceThb: number;
  }

  app.post("/api/scan-stock-bill", handleMulterOrNext, async (req, res) => {
    try {
      const authHeader = req.header("authorization") || "";
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({
          error: "กรุณาเข้าสู่ระบบร้านค้าก่อนใช้งานสแกนบิลด้วย AI",
        });
        return;
      }

      const filesMap = req.files as
        | Record<string, Express.Multer.File[]>
        | undefined;
      const uploadedFile = filesMap?.photo?.[0] || filesMap?.file?.[0];

      const body =
        req.body && typeof req.body === "object"
          ? (req.body as Record<string, unknown>)
          : {};

      let rawBuffer: Buffer | null = null;
      if (uploadedFile && uploadedFile.buffer?.length) {
        rawBuffer = uploadedFile.buffer;
      } else {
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
        res.status(400).json({ error: "กรุณาถ่ายรูปหรือเลือกรูปบิลที่ต้องการสแกน" });
        return;
      }

      if (rawBuffer.length > MAX_PHOTO_BYTES) {
        res.status(413).json({ error: "ขนาดไฟล์รูปบิลต้องไม่เกิน 5 MB" });
        return;
      }

      const detected = detectImageMagicBytes(rawBuffer);
      if (!detected) {
        res.status(400).json({
          error: "รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WebP หรือ GIF เท่านั้น",
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Settings > Secrets จึงไม่สามารถสแกนบิลด้วย AI ได้",
        });
        return;
      }

      const isStaff = body.roleMode === "staff";
      const safeCategories = Array.isArray(body.categories)
        ? body.categories
            .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
            .slice(0, 30)
            .map((c) => c.trim().slice(0, 60))
        : [];
      const safeExistingSkus = Array.isArray(body.existingSkus)
        ? body.existingSkus
            .slice(0, 80)
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
            .map((item) => ({
              sku: String(item.sku || "").trim().slice(0, 48),
              name: String(item.name || "").trim().slice(0, 100),
              category: String(item.category || "").trim().slice(0, 60),
            }))
            .filter((item) => item.sku.length > 0)
        : [];

      const systemInstruction = [
        "คุณคือระบบอ่านบิลรับสินค้าเข้าคลัง (Stock-In Bill OCR) สำหรับร้านขายกระเป๋าและสินค้าแฟชั่นในไทย (DénewStock)",
        "หน้าที่ของคุณคืออ่านข้อมูลจากรูปใบเสร็จ บิลเงินสด ใบส่งของ หรือรายการสั่งซื้อ (ภาษาไทย จีน หรืออังกฤษ ทั้งลายมือและพิมพ์) แล้วแปลงเป็น JSON ตาม schema ที่กำหนดอย่างแม่นยำ",
        "กฎการแปลงข้อมูล:",
        "1. date: แปลงเป็นรูปแบบ YYYY-MM-DD (ค.ศ.) หากในบิลเป็น พ.ศ. เช่น 2568 หรือ 68 ให้ลบ 543 (เช่น 2569 -> 2026) หากไม่มีวันที่ในบิลให้ใส่ค่าว่าง \"\"",
        "2. billNumber: เลขที่บิล / เลขอ้างอิง หากไม่มีให้ใส่ค่าว่าง \"\"",
        "3. paymentMethod: เลือกเฉพาะหนึ่งใน [\"โอนธนาคาร\", \"เงินสด\", \"พร้อมเพย์\", \"บัตรเครดิต\"] หรือ \"\" หากไม่ระบุ",
        "4. items: แยกรายการสินค้าแต่ละรุ่น/สีออกมาเป็นรายการย่อยอย่างละเอียด หากบรรทัดเดียวมีหลายสี (เช่น 3085 ดำ 10 ฟ้า 5) ให้แยกเป็น 2 item ที่มี sku เดียวกันแต่แยก colorName และ quantity",
        "5. sku: รหัสสินค้า เช่น 3085, 70959-EC หากไม่มีรหัสชัดเจนให้สร้างรหัสสั้นๆ จากชื่อสินค้า เช่น BAG-01",
        "6. category: เลือกหมวดหมู่ที่ใกล้เคียงจากรายการหมวดหมู่ที่มีอยู่ของร้าน หรือตั้งชื่อสั้นๆ เป็นภาษาไทย เช่น กระเป๋าแฟชั่น, เป้สะพายหลัง",
        "7. colorName: ชื่อสีภาษาไทยสั้นๆ ไม่มีตัวเลข เช่น ดำ, ครีม, น้ำตาล, ชมพู, ฟ้า, ขาว หากไม่ระบุสีให้ใส่ \"คละสี\"",
        "8. quantity: จำนวนชิ้น/ใบ เป็นจำนวนเต็มบวก (>= 1)",
        isStaff
          ? "9. unitCostThb: ใส่ 0 เสมอ"
          : "9. unitCostThb: ราคาต้นทุนต่อชิ้น (บาท) หากในบิลระบุเฉพาะราคารวมบรรทัด ให้หารด้วย quantity เพื่อหาราคาต่อชิ้น หากบิลเป็นเงินหยวน (CNY/RMB/¥) ให้ใส่ตัวเลขตามบิลและแจ้งไว้ใน currencyNote หากไม่พบราคาทุนให้ใส่ 0",
        "10. sellPriceThb: ราคาขายต่อชิ้น (บาท) หากระบุในบิลให้ใส่ตัวเลข หากไม่ระบุให้ใส่ 0",
        "11. ห้ามแต่งรายการสินค้าที่ไม่ได้อยู่ในรูปภาพ หากอ่านไม่ออกหรือไม่ใช่บิลสินค้า ให้คืน items เป็น [] และอธิบายสั้นๆ ใน currencyNote",
      ].join("\n");

      const contextLines: string[] = [
        "กรุณาอ่านข้อมูลจากรูปบิลรับสินค้านี้และส่งคืนเป็น JSON ตาม schema",
      ];
      if (safeCategories.length > 0) {
        contextLines.push(`หมวดหมู่ที่มีอยู่ในร้าน: ${safeCategories.join(", ")}`);
      }
      if (safeExistingSkus.length > 0) {
        const skuSummary = safeExistingSkus
          .map((s) => `${s.sku} (${s.name}${s.category ? ` / ${s.category}` : ""})`)
          .join("; ");
        contextLines.push(`ตัวอย่างรหัสสินค้าเดิมในคลัง (ใช้อ้างอิงจับคู่ SKU/ชื่อ/หมวดหมู่ถ้าตรงกัน): ${skuSummary}`);
      }

      const imagePart = {
        inlineData: {
          mimeType: detected.mimeType,
          data: rawBuffer.toString("base64"),
        },
      };
      const textPart = { text: contextLines.join("\n") };

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          billNumber: {
            type: Type.STRING,
            description: "Bill or receipt reference number, or empty string if absent",
          },
          date: {
            type: Type.STRING,
            description: "Bill date in Gregorian YYYY-MM-DD format, or empty string if absent",
          },
          paymentMethod: {
            type: Type.STRING,
            description: "One of โอนธนาคาร, เงินสด, พร้อมเพย์, บัตรเครดิต, or empty string",
          },
          currencyNote: {
            type: Type.STRING,
            description: "Short Thai note about currency, totals, or legibility if relevant",
          },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sku: { type: Type.STRING, description: "Product code / SKU" },
                name: { type: Type.STRING, description: "Product name" },
                category: { type: Type.STRING, description: "Product category in Thai" },
                colorName: { type: Type.STRING, description: "Color name in Thai without digits" },
                quantity: { type: Type.INTEGER, description: "Positive integer quantity" },
                unitCostThb: { type: Type.NUMBER, description: "Unit cost price (>= 0)" },
                sellPriceThb: { type: Type.NUMBER, description: "Unit sell price (>= 0)" },
              },
              required: ["sku", "name", "category", "colorName", "quantity", "unitCostThb", "sellPriceThb"],
            },
          },
        },
        required: ["billNumber", "date", "paymentMethod", "currencyNote", "items"],
      };

      let responseText: string | undefined;
      let lastError: unknown = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: { parts: [imagePart, textPart] },
            config: {
              systemInstruction,
              responseMimeType: "application/json",
              responseSchema,
            },
          });
          responseText = response.text?.trim();
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          const status =
            typeof (err as { status?: unknown })?.status === "number"
              ? (err as { status: number }).status
              : 0;
          // Do not retry client/auth/quota errors
          if (status === 400 || status === 401 || status === 403 || status === 404 || status === 429) {
            break;
          }
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 700));
          }
        }
      }

      if (lastError) {
        const errMsg = lastError instanceof Error ? lastError.message : String(lastError);
        const status =
          typeof (lastError as { status?: unknown })?.status === "number"
            ? (lastError as { status: number }).status
            : 0;
        if (
          status === 403 ||
          errMsg.includes("PERMISSION_DENIED") ||
          errMsg.includes("API_KEY_INVALID")
        ) {
          res.status(403).json({
            error:
              "Gemini API key ไม่ถูกต้องหรือไม่มีสิทธิ์เข้าถึง กรุณาตรวจสอบคีย์ใน Settings > Secrets",
          });
          return;
        }
        if (status === 429 || errMsg.includes("RESOURCE_EXHAUSTED")) {
          res.status(429).json({
            error:
              "ใช้งาน Gemini API เกินโควตาชั่วคราว กรุณารอสักครู่แล้วลองสแกนใหม่อีกครั้ง",
          });
          return;
        }
        throw lastError;
      }

      if (!responseText) {
        res.status(422).json({
          error: "ไม่สามารถอ่านข้อมูลจากรูปบิลนี้ได้ กรุณาถ่ายรูปให้ชัดขึ้นแล้วลองใหม่",
        });
        return;
      }

      let parsed: Record<string, unknown>;
      try {
        const cleanJson = responseText
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();
        const obj = JSON.parse(cleanJson) as unknown;
        if (!obj || typeof obj !== "object") {
          throw new Error("Invalid JSON root");
        }
        parsed = obj as Record<string, unknown>;
      } catch {
        res.status(422).json({
          error: "AI อ่านข้อมูลบิลไม่สมบูรณ์ กรุณาถ่ายรูปให้แสงสว่างและเห็นตัวอักษรชัดเจนแล้วลองใหม่",
        });
        return;
      }

      const rawDate = typeof parsed.date === "string" ? parsed.date.trim() : "";
      let safeDate = "";
      if (ISO_DATE_REGEX.test(rawDate)) {
        const year = Number(rawDate.slice(0, 4));
        if (year >= 2500 && year <= 2650) {
          safeDate = `${year - 543}${rawDate.slice(4)}`;
        } else if (year >= 2000 && year <= 2100) {
          safeDate = rawDate;
        }
      }

      const safeBillNumber =
        typeof parsed.billNumber === "string"
          ? parsed.billNumber.trim().slice(0, 64)
          : "";
      const rawPayment =
        typeof parsed.paymentMethod === "string"
          ? parsed.paymentMethod.trim()
          : "";
      const safePaymentMethod =
        !isStaff && BILL_SCAN_ALLOWED_PAYMENTS.has(rawPayment)
          ? rawPayment
          : "";
      const safeCurrencyNote =
        typeof parsed.currencyNote === "string"
          ? parsed.currencyNote.trim().slice(0, 200)
          : "";

      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const sanitizedItems: ScannedBillItem[] = [];

      for (const entry of rawItems.slice(0, 50)) {
        if (!entry || typeof entry !== "object") continue;
        const row = entry as Record<string, unknown>;
        const sku = String(row.sku || "")
          .replace(/[\r\n,]+/g, " ")
          .trim()
          .slice(0, 48);
        const name = String(row.name || "")
          .replace(/[\r\n,]+/g, " ")
          .trim()
          .slice(0, 120);
        const category =
          String(row.category || "")
            .replace(/[\r\n,]+/g, " ")
            .trim()
            .slice(0, 60) ||
          safeCategories[0] ||
          "กระเป๋าแฟชั่น";
        const colorRaw = String(row.colorName || "")
          .replace(/[\r\n,\d]+/g, " ")
          .replace(/^สี\s*/i, "")
          .trim()
          .slice(0, 32);
        const colorName = colorRaw || "คละสี";

        const qtyNum = Math.round(Number(row.quantity));
        const quantity =
          Number.isFinite(qtyNum) && qtyNum >= 1
            ? Math.min(qtyNum, 100_000)
            : 1;

        const sellNum = Number(row.sellPriceThb);
        const sellPriceThb =
          Number.isFinite(sellNum) && sellNum >= 0
            ? Number(Math.min(sellNum, 10_000_000).toFixed(2))
            : 0;

        if (!sku && !name) continue;

        const itemOut: ScannedBillItem = {
          sku: sku || `ITEM-${sanitizedItems.length + 1}`,
          name: name || `${category} ${sku || sanitizedItems.length + 1}`,
          category,
          colorName,
          quantity,
          sellPriceThb,
        };

        if (!isStaff) {
          const costNum = Number(row.unitCostThb);
          if (Number.isFinite(costNum) && costNum > 0) {
            itemOut.unitCostThb = Number(
              Math.min(costNum, 10_000_000).toFixed(2)
            );
          }
        }

        sanitizedItems.push(itemOut);
      }

      if (sanitizedItems.length === 0) {
        res.status(422).json({
          error:
            safeCurrencyNote ||
            "ไม่พบรายการสินค้าในรูปบิลนี้ กรุณาถ่ายภาพบิลให้ชัดขึ้นแล้วลองสแกนใหม่",
        });
        return;
      }

      res.json({
        ok: true,
        billNumber: safeBillNumber,
        date: safeDate,
        paymentMethod: safePaymentMethod,
        currencyNote: safeCurrencyNote,
        items: sanitizedItems,
      });
    } catch (error) {
      console.error("Error in /api/scan-stock-bill:", error);
      res.status(500).json({
        error: "เกิดข้อผิดพลาดระหว่างสแกนบิลด้วย AI กรุณาลองใหม่อีกครั้ง",
      });
    }
  });

  // --- Public Customer Order Status Shares (Validated fallback alongside Firestore) ---
  const PUBLIC_SHARE_TOKEN_REGEX = /^[a-zA-Z0-9_-]{24,64}$/;
  const PUBLIC_SHARE_STATUSES = new Set([
    "pending",
    "packing",
    "ready_to_ship",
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
    status: "pending" | "packing" | "ready_to_ship" | "shipped";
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
  const liveSync = await attachLiveSyncServer(httpServer);

  app.get("/api/live/status", async (req, res) => {
    try {
      const authHeader = req.header("authorization") || "";
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({
          ok: false,
          error: "กรุณาเข้าสู่ระบบด้วยบัญชี Google เพื่อดูสถานะการซิงก์",
        });
        return;
      }
      const status = await liveSync.getRoomStatus(roomIdForUid(verified.uid));
      res.json(status);
    } catch {
      res.status(500).json({ ok: false, error: "ไม่สามารถดึงสถานะห้องซิงก์ได้" });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`DenewStock running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
