import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

interface VercelLikeRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  [Symbol.asyncIterator]?: () => AsyncIterator<Buffer | string>;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  setHeader: (name: string, value: string) => void;
  json: (payload: unknown) => void;
}

const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const BATCH_PHOTO_DATA_URL_REGEX =
  /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

const RATE_WINDOW_MS = 60_000;
const MAX_REQ_PER_WINDOW = 60;
const rateBuckets = new Map<string, number[]>();

let cachedProjectId: string | null = null;
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null =
  null;

const DEFAULT_FIREBASE_PROJECT_ID = "stock-chong";

async function getFirebaseProjectId(): Promise<string> {
  if (cachedProjectId) return cachedProjectId;
  const envProjectId = (process.env.FIREBASE_PROJECT_ID || "").trim();
  if (envProjectId) {
    cachedProjectId = envProjectId;
    return cachedProjectId;
  }
  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json"),
    path.resolve(process.cwd(), "..", "firebase-applet-config.json"),
  ];
  for (const candidate of candidates) {
    try {
      const raw = await fs.readFile(candidate, "utf-8");
      const parsed = JSON.parse(raw) as { projectId?: unknown };
      if (typeof parsed.projectId === "string" && parsed.projectId.trim()) {
        cachedProjectId = parsed.projectId.trim();
        return cachedProjectId;
      }
    } catch {
      // try next path
    }
  }
  cachedProjectId = DEFAULT_FIREBASE_PROJECT_ID;
  return cachedProjectId;
}

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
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
  cachedCerts = {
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
  const parts = token.trim().split(".");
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
      cachedCerts = null;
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

function checkRateLimit(uid: string): boolean {
  const now = Date.now();
  const prev = rateBuckets.get(uid) || [];
  const recent = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= MAX_REQ_PER_WINDOW) {
    rateBuckets.set(uid, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(uid, recent);
  if (rateBuckets.size > 500) {
    for (const [key, list] of rateBuckets.entries()) {
      if (list.every((ts) => now - ts >= RATE_WINDOW_MS)) {
        rateBuckets.delete(key);
      }
    }
  }
  return true;
}

async function readRequestJsonBody(
  req: VercelLikeRequest
): Promise<Record<string, unknown>> {
  const { body } = req;
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  if (typeof body === "string" && body.trim()) {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  if (typeof req[Symbol.asyncIterator] === "function") {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 6 * 1024 * 1024;
    for await (const chunk of req as AsyncIterable<Buffer | string>) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        return {};
      }
      chunks.push(buf);
    }
    const raw = Buffer.concat(chunks).toString("utf-8").trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return {};
      }
    }
  }
  return {};
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({
      ok: false,
      errorCode: "METHOD_NOT_ALLOWED",
      error: "Method Not Allowed",
    });
    return;
  }

  try {
    const rawAuth = req.headers.authorization;
    const authHeader = Array.isArray(rawAuth)
      ? String(rawAuth[0] || "").trim()
      : String(rawAuth || "").trim();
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

    if (!checkRateLimit(verified.uid)) {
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
          "ยังไม่ได้ตั้งค่า GEMINI_API_KEY บนเซิร์ฟเวอร์ (เพิ่มคีย์จาก Google AI Studio ที่ขึ้นต้นด้วย AIza... ใน Environment Variables ของ Vercel แล้วกด Redeploy)",
      });
      return;
    }

    const body = await readRequestJsonBody(req);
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
      '1. sku: อ่านรหัสสินค้า/รหัสรุ่นที่พิมพ์อยู่บนรูป ป้ายแท็ก หรือลายน้ำ (เช่น 3085, No.551 -> 551, A128) หากไม่มีตัวเลข/รหัสบนรูปให้คืนค่าว่าง "" ห้ามเดารหัสเอง',
      '2. name: ตั้งชื่อสินค้าภาษาไทยสั้นกระชับ ชัดเจน เห็นภาพสินค้า (เช่น "กระเป๋าสะพายข้างหนัง PU ทรงกล่อง", "เป้ผ้าไนลอนกันน้ำ")',
      "3. sellPriceThb: ราคาขาย (บาท) เฉพาะเมื่อมีตัวเลขราคาขายระบุชัดบนรูป/ป้ายราคา หากไม่มีราคาบนรูปให้คืน -1 ห้ามเดาราคาเอง",
      "4. landedCostThb: ต้นทุน (บาท) เฉพาะเมื่อมีป้ายระบุว่าเป็นราคาทุนชัดเจน มิฉะนั้นคืน -1",
      "5. colors: รายชื่อสีกระเป๋าทั้งหมดที่มองเห็นในรูปเป็นภาษาไทยสั้นๆ (เช่น ดำ, ขาว, ครีม, เบจ, น้ำตาล, น้ำตาลเข้ม, ชมพู, แดง, เทา, เขียว, ฟ้า, กรมท่า, กากี, ม่วง, เหลือง) หากในรูปมีหลายใบหลายสีให้ระบุทุกสีที่เห็น",
      '6. size: ถ้ามีขนาดพิมพ์บนรูปให้อ่านตามจริง (เช่น "24×16×8 ซม." หรือ "8 นิ้ว") ถ้าไม่มีให้ประเมินสั้นๆ จากสัดส่วน (เช่น "ใบเล็ก/มินิ", "ขนาดกลาง", "ใบใหญ่ ใส่ A4 ได้")',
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
      const msg =
        firstErr instanceof Error ? firstErr.message : String(firstErr);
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

    res.status(200).json({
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
    console.error("[vercel analyze-batch-photo] Gemini error:", errStatus, errMsg);

    if (errStatus === 429 || /RESOURCE_EXHAUSTED|quota|429/i.test(errMsg)) {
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
      res.status(503).json({
        ok: false,
        errorCode: "INVALID_API_KEY",
        error:
          "GEMINI_API_KEY ไม่ถูกต้อง กรุณาใช้คีย์จาก Google AI Studio ที่ขึ้นต้นด้วย AIza... ใน Environment Variables ของ Vercel แล้ว Redeploy",
      });
      return;
    }
    if (/timeout|ETIMEDOUT|AbortError/i.test(errMsg)) {
      res.status(504).json({
        ok: false,
        errorCode: "TIMEOUT",
        error: "AI ใช้เวลาอ่านรูปนานเกินไป กรุณากดลองใหม่อีกครั้ง",
      });
      return;
    }

    res.status(502).json({
      ok: false,
      errorCode: "AI_ERROR",
      error: "AI อ่านรูปไม่สำเร็จชั่วคราว กรุณากดลองใหม่หรือคีย์ข้อมูลเอง",
    });
  }
}
