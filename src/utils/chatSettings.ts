import { ShopChatKeywordRule, ShopChatMessage, ShopChatSettings } from "../types";

export const DEFAULT_STAFF_QUICK_REPLIES: string[] = [
  "สวัสดีค่ะ มีสินค้าพร้อมส่งค่ะ สามารถกดสั่งซื้อได้เลยนะคะ",
  "สักครู่นะคะ ทางร้านกำลังเช็กสต็อกและสีให้ค่ะ",
  "ได้รับออเดอร์เรียบร้อยแล้วค่ะ กำลังจัดเตรียมสินค้าให้นะคะ",
  "จัดส่งสินค้าให้แล้วนะคะ สามารถดูเลขพัสดุในเมนูออเดอร์ของฉันได้เลยค่ะ",
];

export const DEFAULT_KEYWORD_RULES: ShopChatKeywordRule[] = [
  {
    id: "kw-shipping",
    keyword: "ค่าส่ง,จัดส่ง,ส่งกี่วัน,รอบส่ง",
    reply:
      "ทางร้านจัดส่งทุกวันค่ะ สามารถเลือกสินค้าลงตะกร้าเพื่อดูวิธีจัดส่ง (ขนส่งพัสดุ / ไรเดอร์ / รับหน้าร้าน) ได้เลยนะคะ",
  },
  {
    id: "kw-stock",
    keyword: "พร้อมส่ง,มีของไหม,มีสีอะไร",
    reply:
      "สินค้าที่มีสต็อกในหน้าร้านพร้อมส่งทันทีค่ะ สามารถกดปุ่ม 'เลือกสินค้าถามร้าน' ส่งรุ่นที่สนใจมาให้พนักงานเช็กสีเพิ่มเติมได้เลยนะคะ",
  },
];

export function createDefaultShopChatSettings(
  shopToken: string,
  ownerUid: string
): ShopChatSettings {
  return {
    shopToken,
    ownerUid,
    autoReplyEnabled: true,
    welcomeMessage:
      "สวัสดีค่ะ ยินดีต้อนรับ! สอบถามสต็อก สี ขนาด หรือส่งรูป/เลือกสินค้าจากคลังมาถามพนักงานได้เลยนะคะ",
    firstMessageAutoReply:
      "ขอบคุณที่ทักมานะคะ พนักงานได้รับข้อความแล้ว จะรีบตรวจสอบและตอบกลับให้โดยเร็วที่สุดค่ะ",
    outOfHoursEnabled: false,
    businessHoursStart: "09:00",
    businessHoursEnd: "20:00",
    outOfHoursMessage:
      "ขณะนี้อยู่นอกเวลาทำการ (เปิดบริการ 09:00–20:00 น.) สามารถฝากข้อความหรือกดสั่งสินค้าผ่านหน้าร้านไว้ก่อนได้เลยนะคะ พนักงานจะรีบตอบกลับทันทีเมื่อเปิดร้านค่ะ",
    keywordReplies: DEFAULT_KEYWORD_RULES.map((r) => ({ ...r })),
    quickReplies: [...DEFAULT_STAFF_QUICK_REPLIES],
  };
}

function parseHhMmToMinutes(hhmm: string, fallbackMinutes: number): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((hhmm || "").trim());
  if (!m) return fallbackMinutes;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function isCurrentlyOutsideBusinessHours(
  startHhMm: string,
  endHhMm: string,
  nowDate: Date = new Date()
): boolean {
  const start = parseHhMmToMinutes(startHhMm, 9 * 60);
  const end = parseHhMmToMinutes(endHhMm, 20 * 60);
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  if (start === end) return false;
  if (start < end) {
    return nowMin < start || nowMin >= end;
  }
  // Overnight hours (e.g. 18:00 - 02:00)
  return nowMin < start && nowMin >= end;
}

/**
 * Evaluates whether a newly sent customer message should trigger an automatic reply
 * based on the store owner's configured ShopChatSettings.
 */
export function resolveAutoReplyText(params: {
  settings: ShopChatSettings | null;
  customerText: string;
  previousMessages: ShopChatMessage[];
  nowMillis?: number;
}): string | null {
  const { settings, customerText, previousMessages } = params;
  if (!settings || !settings.autoReplyEnabled) return null;

  const normalized = customerText.trim().toLowerCase();
  const nowMillis = params.nowMillis ?? Date.now();

  // 1. Keyword-based auto-reply (highest priority)
  if (normalized && Array.isArray(settings.keywordReplies)) {
    for (const rule of settings.keywordReplies) {
      const reply = (rule.reply || "").trim();
      if (!reply) continue;
      const keywords = (rule.keyword || "")
        .split(",")
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      if (keywords.some((kw) => normalized.includes(kw))) {
        // Avoid repeating identical auto-reply back-to-back within 2 minutes
        const lastAuto = [...previousMessages]
          .reverse()
          .find((m) => m.sender === "auto");
        if (
          lastAuto &&
          lastAuto.text.trim() === reply &&
          nowMillis - lastAuto.createdAtMillis < 2 * 60 * 1000
        ) {
          return null;
        }
        return reply;
      }
    }
  }

  // Throttle non-keyword auto-replies if an auto-reply was already sent in the last 10 minutes
  const recentAuto = [...previousMessages]
    .reverse()
    .find((m) => m.sender === "auto");
  if (recentAuto && nowMillis - recentAuto.createdAtMillis < 10 * 60 * 1000) {
    return null;
  }

  // 2. Out-of-hours auto-reply
  if (
    settings.outOfHoursEnabled &&
    settings.outOfHoursMessage.trim() &&
    isCurrentlyOutsideBusinessHours(
      settings.businessHoursStart,
      settings.businessHoursEnd,
      new Date(nowMillis)
    )
  ) {
    return settings.outOfHoursMessage.trim();
  }

  // 3. First-message auto-reply (when no previous customer/staff exchange in this room yet,
  //    or when the last message was > 6 hours ago)
  const firstReply = settings.firstMessageAutoReply.trim();
  if (!firstReply) return null;

  if (previousMessages.length === 0) {
    return firstReply;
  }
  const latestPrev = previousMessages[previousMessages.length - 1];
  if (latestPrev && nowMillis - latestPrev.createdAtMillis > 6 * 60 * 60 * 1000) {
    return firstReply;
  }

  return null;
}
