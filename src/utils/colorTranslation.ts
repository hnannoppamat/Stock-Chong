import { AppLang } from "./i18n";

/**
 * Comprehensive Thai & English -> Simplified Chinese bag/fashion color dictionary.
 * Ordered with longer / multi-word phrases first so compound Thai colors match accurately
 * before base color tokens.
 */
const EXACT_COLOR_MAP: Record<string, string> = {
  // Base Thai colors
  "ดำ": "黑色",
  "ขาว": "白色",
  "ครีม": "米白色",
  "เบจ": "米色",
  "น้ำตาล": "棕色",
  "ชมพู": "粉色",
  "แดง": "红色",
  "ฟ้า": "浅蓝色",
  "น้ำเงิน": "蓝色",
  "กรม": "藏青色",
  "กรมท่า": "藏青色",
  "เขียว": "绿色",
  "เหลือง": "黄色",
  "ส้ม": "橙色",
  "ม่วง": "紫色",
  "เทา": "灰色",
  "ทอง": "金色",
  "เงิน": "银色",
  "กากี": "卡其色",
  "คาราเมล": "焦糖色",
  "กาแฟ": "咖啡色",
  "โกโก้": "可可色",
  "ช็อกโกแลต": "巧克力色",
  "ชอคโกแลต": "巧克力色",
  "ชานม": "奶茶色",
  "โอวัลติน": "奶茶色",
  "ลาเต้": "拿铁色",
  "มอคค่า": "摩卡色",
  "ไวน์": "酒红色",
  "ไวน์แดง": "酒红色",
  "แดงไวน์": "酒红色",
  "แดงเลือดหมู": "酒红色",
  "เลือดหมู": "酒红色",
  "เบอร์กันดี": "勃艮第红",
  "บานเย็น": "玫红色",
  "โอรส": "橘粉色",
  "พีช": "蜜桃粉",
  "นู้ด": "裸色",
  "นู๊ด": "裸色",
  "เนื้อ": "杏色",
  "แอปริคอท": "杏色",
  "มิ้นท์": "薄荷绿",
  "มิ้น": "薄荷绿",
  "เขียวมิ้นท์": "薄荷绿",
  "เขียวมิ้น": "薄荷绿",
  "มัทฉะ": "抹茶绿",
  "เขียวมัทฉะ": "抹茶绿",
  "ขี้ม้า": "军绿色",
  "เขียวขี้ม้า": "军绿色",
  "เขียวทหาร": "军绿色",
  "เขียวหัวเป็ด": "孔雀绿",
  "เขียวมะกอก": "橄榄绿",
  "มะกอก": "橄榄绿",
  "เขียวเหนี่ยวทรัพย์": "翠绿色",
  "เขียวใบไม้": "草绿色",
  "เขียวอ่อน": "浅绿色",
  "เขียวเข้ม": "深绿色",
  "เขียวพาสเทล": "马卡龙绿",
  "มรกต": "祖母绿",
  "ลาเวนเดอร์": "薰衣草紫",
  "เผือก": "香芋紫",
  "ม่วงเผือก": "香芋紫",
  "ม่วงอ่อน": "浅紫色",
  "ม่วงเข้ม": "深紫色",
  "ม่วงพาสเทล": "浅紫罗兰",
  "ยีนส์": "牛仔蓝",
  "ยีนส์อ่อน": "浅牛仔蓝",
  "ยีนส์เข้ม": "深牛仔蓝",
  "ฟ้าอ่อน": "浅蓝色",
  "ฟ้าเข้ม": "深天蓝",
  "ฟ้าพาสเทล": "宝宝蓝",
  "ฟ้าหม่น": "雾霾蓝",
  "น้ำเงินเข้ม": "深蓝色",
  "ชมพูอ่อน": "浅粉色",
  "ชมพูเข้ม": "深粉色",
  "ชมพูกะปิ": "豆沙粉",
  "ชมพูตุ่น": "豆沙粉",
  "ชมพูพาสเทล": "樱花粉",
  "ชมพูบานเย็น": "玫红色",
  "ชมพูนม": "奶粉色",
  "ขาวครีม": "乳白色",
  "ขาวนวล": "米白色",
  "ขาวออฟไวท์": "米白色",
  "ออฟไวท์": "米白色",
  "งาช้าง": "象牙白",
  "ขาวงาช้าง": "象牙白",
  "น้ำตาลอ่อน": "浅棕色",
  "น้ำตาลเข้ม": "深棕色",
  "น้ำตาลแดง": "红棕色",
  "น้ำตาลอิฐ": "砖棕色",
  "ส้มอิฐ": "砖橘色",
  "อิฐ": "砖红色",
  "แดงสด": "正红色",
  "แดงเข้ม": "深红色",
  "แดงอมส้ม": "橘红色",
  "เทาอ่อน": "浅灰色",
  "เทาเข้ม": "深灰色",
  "เทาควันบุหรี่": "烟灰色",
  "เหลืองอ่อน": "浅黄色",
  "เหลืองเข้ม": "深黄色",
  "เหลืองมัสตาร์ด": "姜黄色",
  "มัสตาร์ด": "姜黄色",
  "เหลืองเลมอน": "柠檬黄",
  "เหลืองพาสเทล": "奶油黄",
  "โรสโกลด์": "玫瑰金",
  "แชมเปญ": "香槟色",
  "ทองแดง": "古铜色",
  "เมทัลลิค": "金属色",
  "พาสเทล": "粉彩色",
  "คละสี": "混色",
  "สุ่มสี": "随机颜色",
  "ทุกสี": "全色",
  "ทูโทน": "拼色",
  "สลับสี": "拼色",
  "รุ้ง": "彩虹色",
  "ใส": "透明",
  "โปร่งใส": "透明",
  "ลายสก็อต": "格纹",
  "ลายสก๊อต": "格纹",
  "ลายตาราง": "格子",
  "ลายเสือ": "豹纹",
  "ลายวัว": "奶牛纹",
  "ลายดอก": "碎花",
  "ลายดอกไม้": "碎花",
  "ลายทาง": "条纹",
  "ลายจุด": "波点",
  "ลายการ์ตูน": "卡通印花",
  "ลายหมี": "小熊图案",
  "ลายแมว": "猫咪图案",
  "ลายกระต่าย": "兔子图案",
  "ยีน": "牛仔蓝",
  "หนังกลับ": "磨砂色",
  "สีทั่วไป": "常规色",
  "ทั่วไป": "常规色",
  "มาตรฐาน": "标准色",

  // English color names
  black: "黑色",
  white: "白色",
  "off-white": "米白色",
  "off white": "米白色",
  ivory: "象牙白",
  cream: "米白色",
  beige: "米色",
  brown: "棕色",
  "light brown": "浅棕色",
  "dark brown": "深棕色",
  caramel: "焦糖色",
  coffee: "咖啡色",
  chocolate: "巧克力色",
  camel: "驼色",
  khaki: "卡其色",
  tan: "棕褐色",
  apricot: "杏色",
  nude: "裸色",
  pink: "粉色",
  "light pink": "浅粉色",
  "dark pink": "深粉色",
  "hot pink": "玫红色",
  rose: "玫瑰粉",
  "rose gold": "玫瑰金",
  peach: "蜜桃粉",
  coral: "珊瑚粉",
  red: "红色",
  wine: "酒红色",
  burgundy: "酒红色",
  maroon: "枣红色",
  orange: "橙色",
  yellow: "黄色",
  mustard: "姜黄色",
  gold: "金色",
  champagne: "香槟色",
  silver: "银色",
  green: "绿色",
  "light green": "浅绿色",
  "dark green": "深绿色",
  mint: "薄荷绿",
  matcha: "抹茶绿",
  olive: "橄榄绿",
  army: "军绿色",
  "army green": "军绿色",
  blue: "蓝色",
  "light blue": "浅蓝色",
  "sky blue": "天蓝色",
  "dark blue": "深蓝色",
  navy: "藏青色",
  "navy blue": "藏青色",
  denim: "牛仔蓝",
  purple: "紫色",
  lavender: "薰衣草紫",
  violet: "紫罗兰",
  lilac: "浅紫色",
  gray: "灰色",
  grey: "灰色",
  "light gray": "浅灰色",
  "light grey": "浅灰色",
  "dark gray": "深灰色",
  "dark grey": "深灰色",
  charcoal: "炭灰色",
  multicolor: "混色",
  "multi color": "混色",
  mixed: "混色",
  rainbow: "彩虹色",
  transparent: "透明",
  clear: "透明",
  pastel: "粉彩色",
};

const THAI_MODIFIER_PREFIXES: Array<{ suffix: string; zhPrefix: string }> = [
  { suffix: "อ่อน", zhPrefix: "浅" },
  { suffix: "เข้ม", zhPrefix: "深" },
  { suffix: "พาสเทล", zhPrefix: "马卡龙" },
  { suffix: "ตุ่น", zhPrefix: "莫兰迪" },
  { suffix: "หม่น", zhPrefix: "雾霾" },
  { suffix: "สด", zhPrefix: "亮" },
  { suffix: "นม", zhPrefix: "奶" },
  { suffix: "เมทัลลิค", zhPrefix: "金属" },
  { suffix: "ด้าน", zhPrefix: "哑光" },
  { suffix: "เงา", zhPrefix: "亮面" },
  { suffix: "มุก", zhPrefix: "珍珠" },
];

const SORTED_EXACT_KEYS = Object.keys(EXACT_COLOR_MAP).sort(
  (a, b) => b.length - a.length
);

function translateSingleColorToken(rawToken: string): string {
  const original = rawToken.trim();
  if (!original) return "";

  // Already contains Chinese characters — keep as is
  if (/[\u4e00-\u9fff]/.test(original)) {
    return original;
  }

  // Strip leading "สี" prefix (e.g. "สีดำ" -> "ดำ")
  const stripped = original.replace(/^สี\s*/i, "").trim();
  if (!stripped) return original;

  const lower = stripped.toLowerCase();
  if (EXACT_COLOR_MAP[lower]) {
    return EXACT_COLOR_MAP[lower];
  }

  // Handle Thai modifier suffix (e.g. "ฟ้าอ่อน", "น้ำตาลเข้ม", "ชมพูมุก")
  for (const mod of THAI_MODIFIER_PREFIXES) {
    if (stripped.endsWith(mod.suffix) && stripped.length > mod.suffix.length) {
      const base = stripped.slice(0, -mod.suffix.length).trim().toLowerCase();
      if (EXACT_COLOR_MAP[base]) {
        const zhBase = EXACT_COLOR_MAP[base];
        // Avoid double "浅浅" / "深深"
        if (zhBase.startsWith(mod.zhPrefix)) return zhBase;
        return `${mod.zhPrefix}${zhBase}`;
      }
    }
  }

  // Handle combined two-color Thai words without spaces (e.g. "ขาวดำ", "ดำครีม", "ชมพูฟ้า")
  for (const key of SORTED_EXACT_KEYS) {
    if (key.length >= 2 && lower.startsWith(key) && lower.length > key.length) {
      const rest = lower.slice(key.length).trim();
      if (EXACT_COLOR_MAP[rest]) {
        const first = EXACT_COLOR_MAP[key].replace(/色$/, "");
        return `${first}${EXACT_COLOR_MAP[rest]}`;
      }
    }
  }

  // Partial word-level replacement for mixed descriptions (e.g. "ดำ อะไหล่ทอง" or "ครีม ลายหมี")
  let replaced = stripped;
  let matchedAny = false;
  for (const key of SORTED_EXACT_KEYS) {
    const isAscii = /^[a-z\s-]+$/i.test(key);
    const regex = isAscii
      ? new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi")
      : new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    if (regex.test(replaced)) {
      replaced = replaced.replace(regex, EXACT_COLOR_MAP[key]);
      matchedAny = true;
    }
  }

  if (matchedAny) {
    return replaced
      .replace(/อะไหล่/g, "五金")
      .replace(/สาย/g, "肩带")
      .replace(/ขอบ/g, "边")
      .replace(/ลาย/g, "图案")
      .replace(/\s+/g, " ")
      .trim();
  }

  return original;
}

/**
 * Translates a Thai/English product color name into Simplified Chinese when `lang === "zh"`.
 * Handles single colors, modifiers ("อ่อน/เข้ม/พาสเทล"), and compound colors ("ดำ-ขาว", "ครีม/น้ำตาล").
 */
export function translateColorName(
  colorName: string | undefined,
  lang: AppLang
): string {
  const raw = (colorName || "").trim();
  if (!raw) return "";
  if (lang !== "zh") return raw;

  // Already contains Chinese
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;

  const direct = translateSingleColorToken(raw);
  if (direct !== raw && !/[ก-๙]/.test(direct)) {
    return direct;
  }

  // Split compound delimiters like "/", "-", "+", "&", ","
  if (/[\/\-+&,]+/.test(raw)) {
    const parts = raw
      .split(/([\/\-+&,]+)/)
      .map((seg) => {
        if (/^[\/\-+&,]+$/.test(seg)) return "/";
        return translateSingleColorToken(seg);
      });
    return parts.join("").replace(/\/+/g, "/").trim();
  }

  return direct;
}

/**
 * Checks whether a product color name matches a search query in either Thai, English, or Chinese.
 */
export function matchesColorSearchQuery(
  colorName: string | undefined,
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q || !colorName) return false;
  if (colorName.toLowerCase().includes(q)) return true;
  const zhName = translateColorName(colorName, "zh").toLowerCase();
  if (zhName.includes(q)) return true;
  // Also match stripped "สี" or "色" (e.g. searching "粉" matches "粉色")
  const qNoSuffix = q.replace(/色$/, "").replace(/^สี/, "").trim();
  if (qNoSuffix && (zhName.includes(qNoSuffix) || colorName.toLowerCase().includes(qNoSuffix))) {
    return true;
  }
  return false;
}
