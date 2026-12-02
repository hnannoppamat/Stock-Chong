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
      const { messages, useSearch, fastMode, storeContext, roleMode, mode } =
        req.body as {
          messages?: Array<{ role?: string; text?: string }>;
          useSearch?: boolean;
          fastMode?: boolean;
          storeContext?: string;
          roleMode?: "owner" | "staff";
          mode?: "store" | "help";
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

      const isHelpMode = mode === "help";
      const searchEnabled = !isHelpMode && useSearch !== false;
      const model = searchEnabled
        ? "gemini-4-hydrogen"
        : fastMode
          ? "gemini-3.1-flash-lite"
          : "gemini-4-hydrogen";

      const isStaff = roleMode === "staff";
      const safeStoreContext =
        typeof storeContext === "string" ? storeContext.slice(0, 8000) : "";

      const appManualKnowledge = [
        "--- คู่มือวิธีใช้งานแอพ DénewStock (สำหรับตอบคำถามว่าต้องทำยังไง/กดตรงไหน) ---",
        "1. เมนูหลักมี 5 หน้า: แดชบอร์ด, คลังสินค้า, ออเดอร์, ลูกค้า, และ บัญชี/เจ้าของร้าน (โหมดเจ้าของร้านจะเห็นแท็บบัญชีและตั้งค่าเต็มรูปแบบ)",
        "2. วิธีเพิ่มสต็อกสินค้า (ไม่ต้องใส่สีก็ได้): ไปที่หน้า 'คลังสินค้า' หรือ 'แดชบอร์ด' → กดปุ่ม 'รับเข้าสต็อก' → กรอกชื่อผู้เพิ่มสินค้า + รหัสสินค้า (SKU) + ประเภท/หมวดหมู่ + จำนวนที่รับเข้า แล้วกดบันทึกได้เลย (ช่องสี ชื่อสินค้า ราคาขาย และราคาทุน เว้นว่างได้) หรือสลับไปแท็บ 'วางรายการสินค้าด่วน' พิมพ์บรรทัดละรุ่นในรูปแบบ ประเภท, รหัสสินค้า, จำนวน, ราคาขาย (ใส่ทุนต่อท้ายหรือไม่ใส่ก็ได้ ไม่ต้องกรอกสี) เช่น `เป้สีหวาน, 3085, 10, 200` หรือ `เป้สีหวาน, 3085, 10, 200, 85` หรือกด 'เปิดกล้องสแกนบิล' ให้ AI อ่านบิล",
        "3. วิธีเพิ่มสีและรูปสินค้าทีหลัง: ไปที่หน้า 'คลังสินค้า' → ค้นหาและแตะที่ตัวสินค้า → เลื่อนลงมาที่ส่วน 'สีสินค้า & รูปภาพแยกตามสี' → กดเลือกสีด่วนหรือพิมพ์ชื่อสีใหม่แล้วกด '+ เพิ่มสี' → แนบรูปแยกตามสีได้ → กดบันทึก (พนักงานก็ทำได้)",
        "4. ตัวกรองด่วนในคลังสินค้า: กดปุ่ม 'ตัวกรองด่วน' ด้านบนหน้าคลังสินค้า เพื่อสลับดู 'สินค้าทั้งหมด' → 'ใกล้หมด' → 'หมดสต็อก'",
        "5. ลิงก์ให้ลูกค้าสั่งซื้อเอง ('สั่งซื้อสินค้าร้านจง'): กดปุ่ม 'ลิงก์สั่งซื้อลูกค้า' ที่หน้าคลังสินค้า ออเดอร์ หรือแดชบอร์ด → คัดลอกหรือแชร์ลิงก์ให้ลูกค้า ลูกค้าจะเห็นเฉพาะรายการสินค้าในคลัง ไม่เห็นต้นทุนหรือข้อมูลหลังร้าน พอลูกค้าสั่งเข้ามา ออเดอร์จะเด้งเข้าหน้า 'ออเดอร์' และแจ้งเตือน LINE OA อัตโนมัติ",
        "6. การจัดการออเดอร์: ไปหน้า 'ออเดอร์' → แท็บ 'รอดำเนินการ' (เช็กของทีละชิ้นแล้วกดยืนยันแพ็ค) → แท็บ 'รอจัดส่ง' (สร้าง QR พร้อมเพย์, พิมพ์ใบปะหน้า, แชร์ลิงก์สถานะออเดอร์พร้อมชื่อลูกค้า) → กดยืนยันจัดส่งพร้อมแนบรูปหลักฐาน → ย้ายไปแท็บ 'จัดส่งแล้ว'",
        "7. แจ้งเตือน LINE OA: เข้าโหมดเจ้าของร้าน → ไปแท็บ 'เจ้าของร้าน' → ตั้งค่า LINE OA ใส่ Channel Access Token และ Group/User ID เพื่อให้แจ้งเตือนทุกออเดอร์ใหม่",
        "8. สลับโหมดพนักงาน/เจ้าของร้าน: กดปุ่มรูปบัตรพนักงานหรือรูปกุญแจที่มุมขวาบน โหมดพนักงานซ่อนต้นทุน/กำไรและต้องส่งคำขออนุมัติเมื่อแก้ยอดสต็อก ส่วนโหมดเจ้าของร้านปลดล็อกด้วยรหัส PIN",
        "9. ซิงก์หลายเครื่องพร้อมกัน: กดไอคอนรูปเครื่อง/คลาวด์ที่มุมขวาบน เพื่อดูเครื่องที่ออนไลน์และซิงก์ข้อมูลคลาวด์",
      ].join("\n");

      const systemInstruction = [
        isHelpMode
          ? "คุณคือ 'ผู้ช่วยสอนวิธีใช้งานแอพ DénewStock' ที่อธิบายให้เจ้าของร้านและพนักงานเข้าใจง่ายที่สุดโดยไม่ต้องให้เจ้าของร้านมานั่งสอนเอง"
          : "คุณคือ 'ผู้ช่วย AI ร้าน DénewStock' ผู้เชี่ยวชาญด้านการจัดการคลังสินค้า การนำเข้าสินค้าจีน-ไทย การแพ็คและจัดส่งพัสดุในไทย การใช้งานแอพ DénewStock และการวางแผนธุรกิจร้านค้าปลีก/ส่ง",
        "ตอบเป็นภาษาไทยที่สุภาพ เป็นกันเอง กระชับ ชัดเจน อ่านง่าย หากผู้ใช้ถามว่า 'ต้องทำยังไง' หรือ 'อยู่ตรงไหน' ให้ตอบเป็นขั้นตอน 1, 2, 3 ชัดเจนโดยระบุชื่อเมนูและปุ่มจริงในแอพตามคู่มือด้านล่าง",
        isStaff
          ? "ขณะนี้ผู้ใช้งานอยู่ใน 'โหมดพนักงาน' ห้ามเปิดเผย คาดเดา หรือคำนวณต้นทุนนำเข้า ราคาทุนต่อชิ้น ราคาหยวน หรือกำไรสุทธิ ให้เน้นช่วยเรื่องวิธีใช้แอพ สต็อกสินค้า สินค้าใกล้หมด สีสินค้า การแพ็คของ ออเดอร์ และข้อมูลขนส่งทั่วไปเท่านั้น"
          : "ขณะนี้ผู้ใช้งานอยู่ใน 'โหมดเจ้าของร้าน' สามารถตอบวิธีใช้แอพทุกฟีเจอร์ รวมถึงช่วยวิเคราะห์สต็อกใกล้หมด วางแผนสั่งเติมสินค้า ต้นทุนนำเข้า และยอดขายได้อย่างเต็มที่",
        appManualKnowledge,
        !isHelpMode
          ? searchEnabled
            ? "คุณสามารถใช้ Google Search เพื่อค้นหาข้อมูลปัจจุบันแบบเรียลไทม์ เช่น อัตราแลกเปลี่ยน CNY/THB วันนี้ ค่าส่งขนส่งในไทยล่าสุด (Flash, J&T, Kerry, ไปรษณีย์ไทย) เทรนด์สินค้า หรือข่าวสารตลาด เมื่อใช้ข้อมูลจากเว็บให้สรุปชัดเจนและระบุวันที่/บริบทของข้อมูล"
            : "ตอบคำถามจากคู่มือแอพและข้อมูลคลังสินค้าและออเดอร์ของร้านที่ให้ไว้ด้านล่าง อย่าแต่งข้อมูลสต็อกหรือออเดอร์ที่ไม่มีอยู่จริง"
          : "เน้นตอบเฉพาะวิธีใช้งานแอพและการแก้ปัญหาหน้างานแบบทีละขั้นให้ทำตามได้ทันที",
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
      .slice(0, 120)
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
            .slice(0, 40)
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
    const ogImagePath = "/og-preview.jpg?v=2";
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
      const customTitle = "สั่งซื้อสินค้าร้านจง";
      const customDesc =
        inStockCount > 0
          ? `เลือกชมสินค้าพร้อมส่ง ${inStockCount} รุ่น เช็กสีพร้อมส่งและกดสั่งออเดอร์ได้ทันทีที่สั่งซื้อสินค้าร้านจง`
          : "เลือกชมสินค้าพร้อมส่งในคลัง เช็กสีและจำนวนคงเหลือ พร้อมกดสั่งออเดอร์ได้ทันทีที่สั่งซื้อสินค้าร้านจง";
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
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html") || filePath.endsWith("sw.js")) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          }
        },
      })
    );
    app.get("*", async (req, res) => {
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
