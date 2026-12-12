/**
 * Vercel Serverless Function: POST /api/products/read-product-photo
 *
 * The Vercel deployment only serves the Vite front-end, so the Express routes in
 * server.ts are not available there. This self-contained function mirrors the
 * Express route of the same path so AI photo reading works on Vercel too.
 *
 * Requires env var GEMINI_API_KEY in Vercel → Project → Settings → Environment Variables.
 */
import crypto from "crypto";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export const maxDuration = 60;

const FIREBASE_PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || "stock-chong").trim();
const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
const rateMap = new Map<string, { count: number; resetAt: number }>();

function sanitizeKey(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/[​-‍﻿]/g, "").trim().replace(/^["'`]+|["'`;,]+$/g, "");
  const m = cleaned.match(/AIza[0-9A-Za-z_-]{20,}/);
  if (m?.[0]) return m[0];
  return cleaned.length >= 10 && !/\s/.test(cleaned) ? cleaned : "";
}

async function getCerts(force = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!force && cachedCerts && cachedCerts.expiresAt > now) return cachedCerts.certs;
  const r = await fetch(FIREBASE_CERTS_URL, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`certs ${r.status}`);
  const certs = (await r.json()) as Record<string, string>;
  const maxAge = Number((r.headers.get("cache-control") || "").match(/max-age=(\d+)/i)?.[1] || 3600);
  cachedCerts = { certs, expiresAt: now + Math.max(60, Math.min(86400, maxAge)) * 1000 };
  return certs;
}

function decodeSeg<T>(seg: string): T | null {
  try {
    return JSON.parse(Buffer.from(seg, "base64url").toString("utf-8")) as T;
  } catch {
    return null;
  }
}

async function verifyIdToken(token: string): Promise<string | null> {
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const header = decodeSeg<{ alg?: string; kid?: string }>(h);
  const payload = decodeSeg<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    firebase?: { sign_in_provider?: string };
  }>(p);
  if (!header || !payload || header.alg !== "RS256" || !header.kid) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
  if (typeof payload.exp !== "number" || payload.exp <= nowSec - 30) return null;
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) return null;
  if (typeof payload.sub !== "string" || !SAFE_UID_REGEX.test(payload.sub)) return null;
  if (payload.firebase?.sign_in_provider !== "password") return null;
  try {
    let pem = (await getCerts())[header.kid];
    if (!pem) pem = (await getCerts(true))[header.kid];
    if (!pem) return null;
    const ok = crypto.verify(
      "RSA-SHA256",
      Buffer.from(`${h}.${p}`, "utf8"),
      pem,
      Buffer.from(s, "base64url")
    );
    return ok ? payload.sub : null;
  } catch {
    return null;
  }
}

function detectMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "image/webp";
  return null;
}

function errInfo(error: unknown): { msg: string; status: number } {
  const msg = error instanceof Error ? error.message : String(error || "");
  const status =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status?: unknown }).status) || 0
      : 0;
  return { msg, status };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function handler(req: any, res: any) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }

  const authHeader = String(req.headers?.authorization || "");
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const uid = idToken ? await verifyIdToken(idToken) : null;
  if (!uid) {
    res.status(401).json({ ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าใหม่อีกครั้ง" });
    return;
  }

  const now = Date.now();
  const rate = rateMap.get(uid);
  if (!rate || rate.resetAt < now) {
    rateMap.set(uid, { count: 1, resetAt: now + 60_000 });
  } else if (rate.count >= 40) {
    res.status(429).json({ ok: false, error: "ให้ AI อ่านรูปถี่เกินไป กรุณารอสักครู่แล้วกดอ่านใหม่" });
    return;
  } else {
    rate.count += 1;
  }

  const apiKey = sanitizeKey(process.env.GEMINI_API_KEY) || sanitizeKey(process.env.API_KEY);
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      errorCode: "API_KEY_MISSING",
      error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Vercel (Settings → Environment Variables)",
    });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  const imageDataUrl = typeof body?.imageDataUrl === "string" ? body.imageDataUrl.trim() : "";
  const category = typeof body?.category === "string" ? body.category.trim().slice(0, 60) : "";

  let inlineImg: { mimeType: string; data: string } | null = null;
  if (imageDataUrl && imageDataUrl.length <= 4_500_000) {
    const b64 = imageDataUrl.includes(",") ? imageDataUrl.split(",")[1] || "" : imageDataUrl;
    const buf = Buffer.from(b64, "base64");
    const mime = buf.length > 0 && buf.length <= 3 * 1024 * 1024 ? detectMime(buf) : null;
    if (mime) inlineImg = { mimeType: mime, data: buf.toString("base64") };
  }
  if (!inlineImg) {
    res.status(400).json({ ok: false, error: "ไม่พบรูปที่รองรับ (JPG, PNG, WebP ไม่เกิน 3 MB)" });
    return;
  }

  const prompt = [
    "You read product photos for a Thai bag shop that imports from China.",
    "The photo usually shows a bag (or a collage of the same bag in several colors) with text written or printed on it, e.g. 'No.3085', 'No 9953', '#A12', 'ราคา 290', '290฿', '100฿', 'สี ดำ ครีม'. Text may be Thai, Chinese or English, typed or handwritten, and may be small — look carefully at corners and labels.",
    category ? `The shop is currently adding products in category: ${category}.` : "",
    "Extract:",
    "- sku: the model code / product number exactly as written (drop prefixes like 'No.', 'No', '#', '款号', 'รหัส'). Empty string if no code is visible. NEVER invent one.",
    "- sellPriceThb: the selling price written on the photo as a number in THB (e.g. '100฿' → 100). If several prices are shown, take the retail/selling price (not yuan ¥/元). 0 if none visible.",
    "- colors: available colors in short Thai words (ดำ, ขาว, ครีม, น้ำตาล, ชมพู, เทา, ฟ้า, กรม, เขียว, แดง, ม่วง, เหลือง, เบจ, กากี, ส้ม). Use written colors first; if none are written, list the distinct bag colors you can clearly SEE (one per color variant). Max 12.",
    "- colorsSource: 'text' if from written text, 'visual' if judged from the bags, 'none' if empty.",
    "- size: size/dimensions if written, else empty string.",
    "- note: one short Thai sentence about anything uncertain, else empty string.",
  ]
    .filter(Boolean)
    .join("\n");

  const models = Array.from(
    new Set(
      [process.env.GEMINI_PHOTO_MODEL, "gemini-4-hydrogen", "gemini-2.5-flash"]
        .map((m) => (m || "").trim())
        .filter(Boolean)
    )
  );

  const ai = new GoogleGenAI({ apiKey });
  let lastError: unknown = null;
  let text = "";
  for (const model of models) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: {
          parts: [{ text: "PRODUCT PHOTO:" }, { inlineData: inlineImg }, { text: prompt }],
        },
        config: {
          ...(model.startsWith("gemini-2") ? {} : { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sku: { type: Type.STRING },
              sellPriceThb: { type: Type.NUMBER },
              colors: { type: Type.ARRAY, items: { type: Type.STRING } },
              colorsSource: { type: Type.STRING },
              size: { type: Type.STRING },
              note: { type: Type.STRING },
            },
          },
        },
      });
      text = response.text ?? "";
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      const { msg, status } = errInfo(error);
      const modelProblem =
        status === 404 || /not found|NOT_FOUND|not supported|thinking/i.test(msg);
      if (!modelProblem) break; // only fall back to the next model for model-availability errors
    }
  }

  if (lastError) {
    const { msg, status } = errInfo(lastError);
    console.error("read-product-photo:", status || "ERR", msg.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]").slice(0, 300));
    if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED/.test(msg) || status === 403) {
      res.status(503).json({
        ok: false,
        errorCode: "API_KEY_INVALID",
        error: "คีย์ GEMINI_API_KEY ใน Vercel ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน",
      });
    } else if (status === 429 || /RESOURCE_EXHAUSTED/.test(msg)) {
      res.status(429).json({ ok: false, errorCode: "QUOTA_EXHAUSTED", error: "AI ใช้งานเต็มโควต้าชั่วคราว กรุณาลองใหม่ภายหลัง" });
    } else {
      res.status(502).json({ ok: false, errorCode: "UPSTREAM_ERROR", error: `AI อ่านรูปไม่สำเร็จ (${status || "ERR"})` });
    }
    return;
  }

  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text.trim() || "{}");
  } catch {
    parsed = {};
  }

  const sku =
    typeof parsed.sku === "string"
      ? parsed.sku.trim().replace(/^(?:no\.?|#|款号[:：]?|รหัส)\s*/i, "").trim().slice(0, 64)
      : "";
  const price =
    typeof parsed.sellPriceThb === "number" &&
    Number.isFinite(parsed.sellPriceThb) &&
    parsed.sellPriceThb > 0 &&
    parsed.sellPriceThb < 1_000_000
      ? Math.round(parsed.sellPriceThb * 100) / 100
      : 0;
  const colors = Array.isArray(parsed.colors)
    ? Array.from(
        new Set(
          parsed.colors
            .map((c) => (typeof c === "string" ? c.trim().replace(/^สี/, "").trim().slice(0, 40) : ""))
            .filter(Boolean)
        )
      ).slice(0, 12)
    : [];
  const colorsSource =
    parsed.colorsSource === "text" || parsed.colorsSource === "visual"
      ? parsed.colorsSource
      : colors.length > 0
        ? "visual"
        : "none";

  res.status(200).json({
    ok: true,
    sku,
    sellPriceThb: price,
    colors,
    colorsSource,
    size: typeof parsed.size === "string" ? parsed.size.trim().slice(0, 100) : "",
    note: typeof parsed.note === "string" ? parsed.note.trim().slice(0, 160) : "",
  });
}
