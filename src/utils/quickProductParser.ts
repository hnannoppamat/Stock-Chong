import { RoleMode } from "../types";

export interface QuickParsedProductColor {
  name: string;
  stock: number;
  hex: string;
}

export interface QuickParsedProductData {
  sku: string;
  name: string;
  category: string;
  sellPriceThb: number | null;
  landedCostThb: number | null;
  stock: number | null;
  lowThreshold: number | null;
  colors: QuickParsedProductColor[];
  size: string;
  material: string;
  usageStyle: string;
  targetGender: string;
  addedBy: string;
  extraDetails: string;
}

interface ColorEntry {
  aliases: string[];
  canonical: string;
  hex: string;
}

const COLOR_DICTIONARY: ColorEntry[] = [
  { aliases: ["ชมพูพาสเทล", "ชมพูอ่อน", "ชมพูนม", "浅粉", "樱花粉"], canonical: "ชมพูอ่อน", hex: "#fbcfe8" },
  { aliases: ["ชมพูเข้ม", "บานเย็น", "ช็อกกิ้งพิ้งค์", "玫红", "深粉"], canonical: "บานเย็น", hex: "#ec4899" },
  { aliases: ["โรสโกลด์", "ชมพูทอง", "玫瑰金", "rosegold"], canonical: "โรสโกลด์", hex: "#e5a39e" },
  { aliases: ["ชมพูกะปิ", "ชมพูตุ่น", "豆沙粉", "橡皮粉"], canonical: "ชมพูกะปิ", hex: "#d68c9a" },
  { aliases: ["ชมพู", "粉色", "粉红", "粉", "pink"], canonical: "ชมพู", hex: "#f472b6" },
  { aliases: ["แดงเลือดหมู", "ไวน์แดง", "แดงไวน์", "แดงเข้ม", "酒红", "枣红", "burgundy", "wine"], canonical: "แดงไวน์", hex: "#881337" },
  { aliases: ["แดงสด", "แดง", "红色", "大红", "红", "red"], canonical: "แดง", hex: "#ef4444" },
  { aliases: ["น้ำตาลเข้ม", "โกโก้", "กาแฟ", "ช็อกโกแลต", "深棕", "咖啡色", "咖啡", "咖色", "咖", "coffee", "chocolate"], canonical: "น้ำตาลเข้ม", hex: "#5c3a21" },
  { aliases: ["น้ำตาลอ่อน", "คาราเมล", "น้ำตาลทอง", "浅棕", "焦糖色", "焦糖", "caramel", "camel"], canonical: "คาราเมล", hex: "#b47b47" },
  { aliases: ["น้ำตาล", "棕色", "棕", "brown"], canonical: "น้ำตาล", hex: "#8b5a2b" },
  { aliases: ["กากี", "คาคี", "卡其色", "卡其", "khaki"], canonical: "กากี", hex: "#c3b091" },
  { aliases: ["ขาวงาช้าง", "ขาวครีม", "ขาวนวล", "米白", "奶白", "乳白", "象牙白", "offwhite", "ivory"], canonical: "ครีม", hex: "#f5f0e6" },
  { aliases: ["ครีม", "เบจ", "นู้ด", "杏色", "米色", "米", "杏", "beige", "cream", "nude"], canonical: "ครีม", hex: "#e8dcc8" },
  { aliases: ["ขาว", "白色", "白", "white"], canonical: "ขาว", hex: "#f8fafc" },
  { aliases: ["ดำ", "黑色", "黑", "black"], canonical: "ดำ", hex: "#1f2937" },
  { aliases: ["เทาเข้ม", "เทาดำ", "深灰", "炭灰", "charcoal"], canonical: "เทาเข้ม", hex: "#475569" },
  { aliases: ["เทาอ่อน", "เงิน", "ซิลเวอร์", "浅灰", "银色", "银", "silver"], canonical: "เทา/เงิน", hex: "#cbd5e1" },
  { aliases: ["เทา", "灰色", "灰", "grey", "gray"], canonical: "เทา", hex: "#94a3b8" },
  { aliases: ["กรมท่า", "กรม", "น้ำเงินเข้ม", "藏青", "深蓝", "navy"], canonical: "กรม", hex: "#1e3a8a" },
  { aliases: ["ยีนส์", "เดนิม", "牛仔蓝", "牛仔", "denim"], canonical: "ยีนส์", hex: "#4b6b94" },
  { aliases: ["ฟ้าอ่อน", "ฟ้าพาสเทล", "ฟ้า", "浅蓝", "天蓝", "雾霾蓝", "sky", "lightblue"], canonical: "ฟ้า", hex: "#38bdf8" },
  { aliases: ["น้ำเงิน", "蓝色", "蓝", "blue"], canonical: "น้ำเงิน", hex: "#2563eb" },
  { aliases: ["เขียวขี้ม้า", "เขียวมะกอก", "เขียวทหาร", "军绿", "橄榄绿", "olive", "army"], canonical: "เขียวขี้ม้า", hex: "#556b2f" },
  { aliases: ["เขียวมิ้นท์", "เขียวมินต์", "เขียวพาสเทล", "เขียวอ่อน", "薄荷绿", "浅绿", "牛油果绿", "mint"], canonical: "เขียวมิ้นท์", hex: "#6ee7b7" },
  { aliases: ["เขียวเข้ม", "เขียวเหนี่ยวทรัพย์", "墨绿", "深绿"], canonical: "เขียวเข้ม", hex: "#14532d" },
  { aliases: ["เขียว", "绿色", "绿", "green"], canonical: "เขียว", hex: "#22c55e" },
  { aliases: ["ม่วงอ่อน", "ม่วงพาสเทล", "ม่วงเผือก", "ลาเวนเดอร์", "浅紫", "香芋紫", "lavender"], canonical: "ม่วงอ่อน", hex: "#c084fc" },
  { aliases: ["ม่วง", "紫色", "紫", "purple"], canonical: "ม่วง", hex: "#a855f7" },
  { aliases: ["เหลืองมัสตาร์ด", "มัสตาร์ด", "姜黄", "mustard"], canonical: "มัสตาร์ด", hex: "#ca8a04" },
  { aliases: ["เหลืองอ่อน", "เหลืองพาสเทล", "เหลือง", "黄色", "奶黄", "黄", "yellow"], canonical: "เหลือง", hex: "#facc15" },
  { aliases: ["ส้มอิฐ", "ส้มพาสเทล", "ส้ม", "橙色", "橘色", "橘", "橙", "orange"], canonical: "ส้ม", hex: "#f97316" },
  { aliases: ["ทอง", "สีทอง", "金色", "金", "gold"], canonical: "ทอง", hex: "#d4af37" },
  { aliases: ["คละสี", "หลากสี", "ผสมสี", "ลาย", "花色", "拼色", "混色"], canonical: "คละสี", hex: "#a78bfa" },
];

const SORTED_COLOR_ALIASES: Array<{ alias: string; canonical: string; hex: string }> =
  COLOR_DICTIONARY.flatMap((entry) =>
    entry.aliases.map((alias) => ({
      alias,
      canonical: entry.canonical,
      hex: entry.hex,
    }))
  ).sort((a, b) => b.alias.length - a.alias.length);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lookupColorMeta(rawName: string): { name: string; hex: string } {
  const cleaned = rawName
    .trim()
    .replace(/^สี\s*/, "")
    .replace(/[:：,，;；/|+]+$/g, "")
    .trim();
  const lower = cleaned.toLowerCase();
  for (const item of SORTED_COLOR_ALIASES) {
    if (item.alias.toLowerCase() === lower) {
      return { name: item.canonical, hex: item.hex };
    }
  }
  for (const item of SORTED_COLOR_ALIASES) {
    if (lower.includes(item.alias.toLowerCase())) {
      return { name: cleaned, hex: item.hex };
    }
  }
  return { name: cleaned, hex: "#94a3b8" };
}

const CATEGORY_SYNONYMS: Array<{ patterns: string[]; preferred: string[] }> = [
  {
    patterns: ["กระเป๋าเป้", "เป้สะพายหลัง", "เป้", "双肩包", "背包", "书包", "backpack"],
    preferred: ["กระเป๋าเป้", "เป้"],
  },
  {
    patterns: ["กระเป๋าสะพายข้าง", "สะพายข้าง", "ครอสบอดี้", "斜挎包", "单肩包", "crossbody"],
    preferred: ["กระเป๋าสะพายข้าง", "สะพายข้าง"],
  },
  {
    patterns: ["กระเป๋าคาดอก", "กระเป๋าคาดเอว", "คาดอก", "คาดเอว", "胸包", "腰包", "sling", "waist"],
    preferred: ["กระเป๋าคาดอก", "กระเป๋าคาดเอว", "คาดอก"],
  },
  {
    patterns: ["กระเป๋าสตางค์", "กระเป๋าตังค์", "กระเป๋าเงิน", "钱包", "卡包", "零钱包", "wallet"],
    preferred: ["กระเป๋าสตางค์", "กระเป๋าตังค์"],
  },
  {
    patterns: ["กระเป๋าเดินทาง", "กระเป๋าล้อลาก", "旅行包", "行李袋", "行李箱", "travel"],
    preferred: ["กระเป๋าเดินทาง"],
  },
  {
    patterns: ["กระเป๋าโท้ท", "โท้ท", "กระเป๋าช้อปปิ้ง", "กระเป๋าผ้า", "托特包", "购物袋", "帆布包", "tote"],
    preferred: ["กระเป๋าโท้ท", "กระเป๋าช้อปปิ้ง", "กระเป๋าถือ"],
  },
  {
    patterns: ["กระเป๋าถือ", "กระเป๋าคล้องแขน", "กระเป๋าออกงาน", "กระเป๋าคลัทช์", "手提包", "手拿包", "晚宴包", "handbag", "clutch"],
    preferred: ["กระเป๋าถือ", "กระเป๋าคลัทช์"],
  },
  {
    patterns: ["กระเป๋าเครื่องสำอาง", "กระเป๋าใส่เครื่องสำอาง", "化妆包", "cosmetic"],
    preferred: ["กระเป๋าเครื่องสำอาง"],
  },
  {
    patterns: ["กระเป๋านักเรียน", "กระเป๋าเด็ก", "儿童包", "学生包"],
    preferred: ["กระเป๋าเด็ก", "กระเป๋าเป้"],
  },
];

const MATERIAL_PATTERNS: Array<{ regex: RegExp; normalized?: string }> = [
  { regex: /ผ้าไนลอนกันน้ำ/gi, normalized: "ผ้าไนลอนกันน้ำ" },
  { regex: /ผ้าร่มกันน้ำ/gi, normalized: "ผ้าร่มกันน้ำ" },
  { regex: /ผ้าออกซ์?ฟอร์ดกันน้ำ|ผ้าอ๊อกซ์?ฟอร์ดกันน้ำ/gi, normalized: "ผ้าออกซ์ฟอร์ดกันน้ำ" },
  { regex: /ผ้าไนลอน|ไนลอน|尼龙|防水尼龙|nylon/gi, normalized: "ผ้าไนลอน" },
  { regex: /ผ้าแคนวาส|แคนวาส|帆布|canvas/gi, normalized: "ผ้าแคนวาส" },
  { regex: /ผ้าออกซ์?ฟอร์ด|ผ้าอ๊อกซ์?ฟอร์ด|牛津布|oxford/gi, normalized: "ผ้าออกซ์ฟอร์ด" },
  { regex: /ผ้าลูกฟูก|ลูกฟูก|灯芯绒|corduroy/gi, normalized: "ผ้าลูกฟูก" },
  { regex: /ผ้าร่ม|ร่มกันน้ำ/gi, normalized: "ผ้าร่ม" },
  { regex: /ผ้าทวีด|ทวีด|粗花呢|tweed/gi, normalized: "ผ้าทวีด" },
  { regex: /ผ้าขนแกะ|ขนแกะ|羊羔毛/gi, normalized: "ผ้าขนแกะ" },
  { regex: /ผ้ากระสอบ|ป่าน|麻布/gi, normalized: "ผ้ากระสอบ" },
  { regex: /หนังลิ้นจี่|荔枝纹/gi, normalized: "หนังลิ้นจี่" },
  { regex: /หนังวัวแท้|หนังแท้|真皮|头层牛皮|牛皮/gi, normalized: "หนังแท้" },
  { regex: /หนังกลับ|麂皮|磨砂皮|suede/gi, normalized: "หนังกลับ" },
  { regex: /หนัง\s*PU\s*กันน้ำ|หนังพียูกันน้ำ/gi, normalized: "หนัง PU กันน้ำ" },
  { regex: /หนัง\s*PU|หนังพียู|หนังเทียม|PU皮|PU/gi, normalized: "หนัง PU" },
  { regex: /หนังนิ่ม|หนังเรียบ|หนังแก้ว|หนังเงา|软皮|漆皮/gi },
  { regex: /พีวีซี|PVC/gi, normalized: "PVC" },
];

const USAGE_PATTERNS: Array<{ regex: RegExp; normalized?: string }> = [
  { regex: /ถือได้\s*[/\\]?\s*สะพายได้|สะพายได้\s*[/\\]?\s*ถือได้|สะพายได้ถือได้|ถือได้สะพายได้|手提斜挎|两用/gi, normalized: "ถือได้/สะพายได้" },
  { regex: /เป้ได้\s*[/\\]?\s*สะพายได้|สะพายได้\s*[/\\]?\s*เป้ได้|เป้ได้สะพายได้|สะพายได้\s*3\s*แบบ|三用/gi, normalized: "เป้ได้/สะพายได้" },
  { regex: /สะพายได้\s*2\s*แบบ/gi, normalized: "ถือได้/สะพายได้" },
  { regex: /คาดอก\s*[/\\]?\s*คาดเอว|คาดเอว\s*[/\\]?\s*คาดอก/gi, normalized: "คาดอก/คาดเอว" },
  { regex: /เป้สะพายหลัง|双肩背/gi, normalized: "เป้สะพายหลัง" },
  { regex: /สะพายข้าง|สะพายไหล่|ครอสบอดี้|单肩斜挎|斜挎|crossbody/gi, normalized: "สะพายข้าง" },
  { regex: /คาดอก/gi, normalized: "คาดอก" },
  { regex: /คาดเอว/gi, normalized: "คาดเอว" },
  { regex: /ทำงาน\s*[/\\]?\s*เรียน|ไปทำงาน|ใส่ไปทำงาน/gi, normalized: "ทำงาน/เรียน" },
  { regex: /เดินทาง\s*[/\\]?\s*เที่ยว|ไปเที่ยว|เดินทาง/gi, normalized: "เดินทาง/เที่ยว" },
  { regex: /ถือออกงาน|ออกงาน/gi, normalized: "ถือออกงาน" },
];

const GENDER_PATTERNS: Array<{ regex: RegExp; normalized: string }> = [
  { regex: /ใช้ได้ทั้งชาย[\s-]*หญิง|ทั้งชายและหญิง|ชาย[\s/-]*หญิง|ยูนิเซ็กส์|男女通用|男女款|unisex/gi, normalized: "ใช้ได้ทั้งชาย-หญิง" },
  { regex: /เด็กผู้หญิง|เด็กผู้ชาย|สำหรับเด็ก|เด็กเล็ก|เด็ก|儿童款|儿童|kids?/gi, normalized: "เด็ก" },
  { regex: /ผู้หญิง|สุภาพสตรี|สำหรับผู้หญิง|女款|女士|女性|women|woman|lady/gi, normalized: "ผู้หญิง" },
  { regex: /ผู้ชาย|สุภาพบุรุษ|สำหรับผู้ชาย|男款|男士|男性|men|man/gi, normalized: "ผู้ชาย" },
];

function matchShopCategory(
  text: string,
  categories: string[]
): { category: string; matchedText?: string } {
  const lower = text.toLowerCase();
  // 1. Exact match against shop's existing categories (longest first)
  const sortedCats = [...categories]
    .map((c) => c.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const cat of sortedCats) {
    if (lower.includes(cat.toLowerCase())) {
      return { category: cat, matchedText: cat };
    }
  }
  // 2. Match via synonyms and map onto shop's existing categories
  for (const group of CATEGORY_SYNONYMS) {
    for (const pat of group.patterns) {
      if (lower.includes(pat.toLowerCase())) {
        for (const pref of group.preferred) {
          const found = sortedCats.find((c) =>
            c.toLowerCase().includes(pref.toLowerCase())
          );
          if (found) return { category: found, matchedText: pat };
        }
        return { category: group.preferred[0], matchedText: pat };
      }
    }
  }
  return { category: "" };
}

function parseColorListSegment(
  rawSegment: string
): QuickParsedProductColor[] {
  const results: QuickParsedProductColor[] = [];
  const seen = new Set<string>();
  const addColor = (rawName: string, qty: number) => {
    const meta = lookupColorMeta(rawName);
    if (!meta.name) return;
    const key = meta.name.toLowerCase();
    if (seen.has(key)) {
      const existing = results.find((c) => c.name.toLowerCase() === key);
      if (existing && qty > 0) existing.stock += qty;
      return;
    }
    seen.add(key);
    results.push({
      name: meta.name.slice(0, 40),
      stock: Math.max(0, Math.round(qty)),
      hex: meta.hex,
    });
  };

  // Split by common separators first
  const chunks = rawSegment
    .split(/[,،、;；/|+\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const chunk of chunks) {
    // Check if chunk contains multiple space-separated "color qty" pairs (e.g. "ดำ 10 ครีม 5")
    const multiPairRegex =
      /(?:สี\s*)?([^\s\d:=x×]+)\s*(?:[:=x×*]|\s)\s*(\d+)\s*(?:ใบ|ชิ้น|อัน|个|件)?/gi;
    const tightPairRegex =
      /(?:สี\s*)?([^\s\d:=x×]+?)(\d+)\s*(?:ใบ|ชิ้น|อัน|个|件)?(?=$|\s)/gi;

    let matchedAny = false;
    let m: RegExpExecArray | null;
    while ((m = multiPairRegex.exec(chunk)) !== null) {
      const candidate = m[1].trim();
      const qty = parseInt(m[2], 10);
      if (candidate && Number.isFinite(qty)) {
        addColor(candidate, qty);
        matchedAny = true;
      }
    }
    if (!matchedAny) {
      while ((m = tightPairRegex.exec(chunk)) !== null) {
        const candidate = m[1].trim();
        const qty = parseInt(m[2], 10);
        if (candidate && Number.isFinite(qty)) {
          addColor(candidate, qty);
          matchedAny = true;
        }
      }
    }
    if (!matchedAny) {
      // Pure color names without counts (e.g. "ดำ ครีม น้ำตาล" or "ชมพูพาสเทล")
      const words = chunk.split(/\s+/).filter(Boolean);
      const exactWhole = SORTED_COLOR_ALIASES.some(
        (a) => a.alias.toLowerCase() === chunk.replace(/^สี\s*/, "").toLowerCase()
      );
      if (exactWhole || words.length === 1) {
        addColor(chunk, 0);
      } else {
        for (const w of words) {
          addColor(w, 0);
        }
      }
    }
  }

  return results.slice(0, 20);
}

function extractInlineColors(text: string): {
  colors: QuickParsedProductColor[];
  remainingText: string;
} {
  let working = text;
  const colors: QuickParsedProductColor[] = [];
  const seen = new Set<string>();

  const pushColor = (rawName: string, qty: number) => {
    const meta = lookupColorMeta(rawName);
    if (!meta.name) return;
    const key = meta.name.toLowerCase();
    if (seen.has(key)) {
      const existing = colors.find((c) => c.name.toLowerCase() === key);
      if (existing && qty > 0) existing.stock += qty;
      return;
    }
    seen.add(key);
    colors.push({
      name: meta.name.slice(0, 40),
      stock: Math.max(0, Math.round(qty)),
      hex: meta.hex,
    });
  };

  // Pass 1: Explicit "สี<name> <qty> [ใบ/ชิ้น]" (catches custom color names too like "สีชานม 6 ใบ")
  const explicitThaiColorQtyRegex =
    /สี([ก-๙a-zA-Z]+(?:\s*(?:อ่อน|เข้ม|พาสเทล|หม่น|ตุ่น|สด|มุก|ด้าน|เงา))?)\s*(?:[:=x×*]|\s)?\s*(\d+)\s*(?:ใบ|ชิ้น|อัน)?/gi;
  working = working.replace(explicitThaiColorQtyRegex, (full, colorWord, qtyStr) => {
    const qty = parseInt(qtyStr, 10);
    if (!Number.isFinite(qty)) return full;
    pushColor(colorWord, qty);
    return " , ";
  });

  // Pass 2: Known dictionary color aliases + quantity (e.g. "ดำ 10 ใบ", "ดำ10", "黑色12", "米白 8")
  const aliasUnion = SORTED_COLOR_ALIASES.map((a) => escapeRegex(a.alias)).join("|");
  const knownColorQtyRegex = new RegExp(
    `(?:^|[\\s,;，、/|+(])(?:สี\\s*)?(${aliasUnion})\\s*(?:[:=x×*]|\\s)?\\s*(\\d+)\\s*(?:ใบ|ชิ้น|อัน|个|件)?(?=$|[\\s,;，、/|+)])`,
    "gi"
  );
  working = working.replace(knownColorQtyRegex, (full, aliasWord, qtyStr) => {
    const qty = parseInt(qtyStr, 10);
    if (!Number.isFinite(qty)) return full;
    pushColor(aliasWord, qty);
    return " , ";
  });

  // Pass 3: Inline "มีสี ..." / "สี ..." list without quantities (e.g. "มีสี ดำ, ครีม, น้ำตาล")
  const inlineColorListRegex =
    /(?:มีสี|สีที่มี|สีให้เลือก|สีพร้อมส่ง)\s*[:：=]?\s*([ก-๙a-zA-Z\u4e00-\u9fff\s,，、/|]+?)(?=$|\n|ราคา|ขาย|ทุน|ขนาด|ไซส์|วัสดุ|ผ้า|หนัง|จำนวน|สต็อก)/gi;
  working = working.replace(inlineColorListRegex, (_full, listPart) => {
    const parsedList = parseColorListSegment(listPart);
    for (const c of parsedList) {
      pushColor(c.name, c.stock);
    }
    return " , ";
  });

  // Pass 4: Standalone "สี<knownColor>" (e.g. "สีดำ สีครีม") if still present
  const standaloneThaiColorRegex = new RegExp(
    `สี(${aliasUnion})(?=$|[\\s,;，、/|+)])`,
    "gi"
  );
  working = working.replace(standaloneThaiColorRegex, (_full, aliasWord) => {
    pushColor(aliasWord, 0);
    return " , ";
  });

  return { colors: colors.slice(0, 20), remainingText: working };
}

function cleanResidualSegment(raw: string): string {
  return raw
    .replace(/^[\s•·\-*–—,:：;；/|]+|[\s•·\-*–—,:：;；/|]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Instant, deterministic local Thai/Chinese/English product text recognizer
 * for single-item Quick Paste in AddProductModal.
 * Zero network latency, works offline and on static hosts, and preserves all
 * unrecognized details in `extraDetails` (รายละเอียดเพิ่มเติม).
 */
export function parseQuickProductTextLocal(params: {
  text: string;
  categories: string[];
  role: RoleMode;
}): QuickParsedProductData {
  const rawInput = params.text.replace(/\r\n/g, "\n").trim().slice(0, 3000);
  const isOwner = params.role === "owner";

  let sku = "";
  let name = "";
  let category = "";
  let sellPriceThb: number | null = null;
  let landedCostThb: number | null = null;
  let stock: number | null = null;
  let lowThreshold: number | null = null;
  let size = "";
  let material = "";
  let usageStyle = "";
  let targetGender = "";
  let addedBy = "";
  const colors: QuickParsedProductColor[] = [];
  const extraParts: string[] = [];

  const mergeColors = (incoming: QuickParsedProductColor[]) => {
    for (const item of incoming) {
      const key = item.name.toLowerCase();
      const existing = colors.find((c) => c.name.toLowerCase() === key);
      if (existing) {
        if (item.stock > 0) existing.stock += item.stock;
      } else if (colors.length < 20) {
        colors.push({ ...item });
      }
    }
  };

  // --- Step 1: Parse explicit "Label: Value" lines first ---
  const lines = rawInput
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const freeformLines: string[] = [];

  const parseNumberVal = (val: string): number | null => {
    const m = val.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) && n >= 0 ? Math.min(1_000_000, n) : null;
  };

  for (const line of lines) {
    const kvMatch = line.match(
      /^([ก-๙a-zA-Z\u4e00-\u9fff/\s]{1,28}?)\s*[:：=]\s*(.+)$/
    );
    if (kvMatch) {
      const key = kvMatch[1].trim().toLowerCase();
      const val = kvMatch[2].trim();

      if (/^(รหัสสินค้า|รหัส|รุ่น|sku|โค้ด|code|no\.?|เบอร์|款号|货号|型号|编号)$/i.test(key)) {
        if (!sku) sku = val.slice(0, 80);
        continue;
      }
      if (/^(ชื่อสินค้า|ชื่อรุ่น|ชื่อ|สินค้า|品名|名称|商品)$/i.test(key)) {
        if (!name) name = val.slice(0, 160);
        continue;
      }
      if (/^(หมวดหมู่|หมวด|ประเภท|ประเภทสินค้า|ชนิด|分类|类别)$/i.test(key)) {
        const matched = matchShopCategory(val, params.categories);
        category = matched.category || val.slice(0, 80);
        continue;
      }
      if (/^(ราคาขาย|ขายปลีก|ขายส่ง|ราคา|ขาย|ปลีก|售价|价格|卖价|price)$/i.test(key)) {
        const n = parseNumberVal(val);
        if (n !== null) sellPriceThb = Math.round(n * 100) / 100;
        continue;
      }
      if (/^(ต้นทุน|ราคาทุน|ทุน|ทุนจีน|成本|进价|拿货价|cost)$/i.test(key)) {
        const n = parseNumberVal(val);
        if (isOwner && n !== null) landedCostThb = Math.round(n * 100) / 100;
        continue;
      }
      if (/^(จำนวนคงเหลือ|จำนวน|สต็อก|สต๊อก|คงเหลือ|รับเข้า|เข้าคลัง|库存|数量|stock|qty)$/i.test(key)) {
        const n = parseNumberVal(val);
        if (n !== null) stock = Math.round(n);
        continue;
      }
      if (/^(เตือนต่ำ|แจ้งเตือนใกล้หมด|แจ้งเตือน|เกณฑ์เตือน|ขั้นต่ำ)$/i.test(key)) {
        const n = parseNumberVal(val);
        if (n !== null && n >= 1) lowThreshold = Math.round(n);
        continue;
      }
      if (/^(สี|สีสินค้า|สีที่มี|มีสี|颜色|color|colors)$/i.test(key)) {
        mergeColors(parseColorListSegment(val));
        continue;
      }
      if (/^(ขนาด|ขนาดกระเป๋า|ไซส์|ไซซ์|size|尺寸|大小)$/i.test(key)) {
        size = size ? `${size} ${val}`.slice(0, 100) : val.slice(0, 100);
        continue;
      }
      if (/^(วัสดุ|ผ้า|ผ้า\s*\/\s*วัสดุ|เนื้อผ้า|หนัง|material|材质|面料)$/i.test(key)) {
        material = material ? `${material}, ${val}`.slice(0, 100) : val.slice(0, 100);
        continue;
      }
      if (/^(รูปแบบใช้งาน|รูปแบบ|การใช้งาน|วิธีใช้|ทรง|背法|用途|style)$/i.test(key)) {
        usageStyle = usageStyle ? `${usageStyle}, ${val}`.slice(0, 100) : val.slice(0, 100);
        continue;
      }
      if (/^(สำหรับเพศ|เพศ|กลุ่มเป้าหมาย|เหมาะกับ|性别|适用人群|gender)$/i.test(key)) {
        const gm = GENDER_PATTERNS.find((g) => g.regex.test(val));
        targetGender = gm ? gm.normalized : val.slice(0, 60);
        continue;
      }
      if (/^(ผู้เพิ่ม|ชื่อผู้เพิ่ม|ชื่อผู้เพิ่มสินค้า|เพิ่มโดย|พนักงาน|บันทึกโดย)$/i.test(key)) {
        if (!addedBy) addedBy = val.slice(0, 80);
        continue;
      }
      if (/^(รายละเอียดเพิ่มเติม|รายละเอียด|จุดเด่น|จุดเด่น\s*\/\s*คำค้น|คำค้น|หมายเหตุ|เพิ่มเติม|备注|特点|亮点|note|notes)$/i.test(key)) {
        extraParts.push(val);
        continue;
      }
    }
    freeformLines.push(line);
  }

  // --- Step 2: Extract structured fields from freeform text ---
  let working = freeformLines.join(" , ");

  // 2a. Explicit adder name inline
  working = working.replace(
    /(?:ผู้เพิ่ม|เพิ่มโดย|บันทึกโดย)\s*[:：=]?\s*([ก-๙a-zA-Z0-9._-]{2,40})/gi,
    (_m, person) => {
      if (!addedBy) addedBy = String(person).trim().slice(0, 80);
      return " , ";
    }
  );

  // 2b. SKU (explicit prefix like "รุ่น 3085", "รหัส BG-102", "SKU 123", "款号 9921", "#3085")
  if (!sku) {
    working = working.replace(
      /(?:รหัสสินค้า|รหัส|รุ่น|sku|code|款号|货号|型号|编号|#)\s*[:：=]?\s*([a-zA-Z0-9][a-zA-Z0-9._-]{1,30})/i,
      (_m, code) => {
        sku = String(code).trim().slice(0, 80);
        return " , ";
      }
    );
  }
  // Fallback SKU: leading alphanumeric code token like "3085 กระเป๋าสะพาย..." or "A88 กระเป๋า..."
  if (!sku) {
    const leadingCode = working.match(
      /^\s*([A-Za-z]{0,4}\d{2,6}[A-Za-z0-9-]{0,6})(?=\s|$)/
    );
    if (leadingCode) {
      sku = leadingCode[1].trim().slice(0, 80);
      working = working.slice(leadingCode[0].length).trim();
    }
  }

  // 2c. Cost price (ต้นทุน / ทุน / 进价 / 成本)
  working = working.replace(
    /(?:ราคาทุน|ต้นทุน|ทุนจีน|ทุน|成本|进价|拿货价)\s*[:：=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:บาท|฿|บ\.|元)?/gi,
    (_m, numStr) => {
      const n = Number(String(numStr).replace(/,/g, ""));
      if (isOwner && Number.isFinite(n) && n >= 0 && landedCostThb === null) {
        landedCostThb = Math.round(n * 100) / 100;
      }
      return " , ";
    }
  );

  // 2d. Sell price (ราคาขาย / ขาย / ราคา / 售价 / 290฿ / 290 บาท)
  working = working.replace(
    /(?:ราคาขาย|ขายปลีก|ขายส่ง|ราคา|ขาย|售价|价格|卖价)\s*[:：=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:บาท|฿|บ\.)?/gi,
    (_m, numStr) => {
      const n = Number(String(numStr).replace(/,/g, ""));
      if (Number.isFinite(n) && n >= 0 && sellPriceThb === null) {
        sellPriceThb = Math.round(n * 100) / 100;
      }
      return " , ";
    }
  );
  if (sellPriceThb === null) {
    working = working.replace(
      /(?:฿\s*(\d+(?:,\d{3})*(?:\.\d+)?)|(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:บาท|฿))/gi,
      (_m, n1, n2) => {
        const n = Number(String(n1 || n2).replace(/,/g, ""));
        if (Number.isFinite(n) && n >= 0 && sellPriceThb === null) {
          sellPriceThb = Math.round(n * 100) / 100;
        }
        return " , ";
      }
    );
  }

  // 2e. Low threshold inline
  working = working.replace(
    /(?:แจ้งเตือนใกล้หมด|เตือนต่ำ|แจ้งเตือน|เกณฑ์เตือน)\s*[:：=]?\s*(\d+)\s*(?:ใบ|ชิ้น)?/gi,
    (_m, numStr) => {
      const n = parseInt(numStr, 10);
      if (Number.isFinite(n) && n >= 1 && lowThreshold === null) {
        lowThreshold = n;
      }
      return " , ";
    }
  );

  // 2f. Colors & per-color counts inline (run BEFORE generic stock count so "สีดำ 10 ใบ" isn't eaten as total stock)
  const colorExtraction = extractInlineColors(working);
  mergeColors(colorExtraction.colors);
  working = colorExtraction.remainingText;

  // 2g. Generic total stock inline
  working = working.replace(
    /(?:จำนวนคงเหลือ|จำนวน|สต็อก|สต๊อก|คงเหลือ|รับเข้า|库存|数量)\s*[:：=]?\s*(\d+)\s*(?:ใบ|ชิ้น|อัน|个|件)?/gi,
    (_m, numStr) => {
      const n = parseInt(numStr, 10);
      if (Number.isFinite(n) && n >= 0 && stock === null) {
        stock = n;
      }
      return " , ";
    }
  );
  if (stock === null && colors.length === 0) {
    working = working.replace(
      /(?:^|[\s,،])(\d+)\s*(?:ใบ|ชิ้น)(?=$|[\s,،])/i,
      (_m, numStr) => {
        const n = parseInt(numStr, 10);
        if (Number.isFinite(n) && n >= 0) {
          stock = n;
        }
        return " , ";
      }
    );
  }

  // 2h. Size / Dimensions (e.g. "ขนาด 8 นิ้ว", "22x15x8 ซม.", "35*28cm", "ใส่ A4 ได้", "大号/中号/小号")
  const sizeParts: string[] = [];
  if (size) sizeParts.push(size);

  // Explicit "ขนาด ..." or "ไซส์ ..."
  working = working.replace(
    /(?:ขนาดกระเป๋า|ขนาด|ไซส์|ไซซ์|尺寸|size)\s*[:：=]?\s*((?:\d+(?:\.\d+)?\s*(?:[x×*]\s*\d+(?:\.\d+)?){0,2}\s*(?:นิ้ว|ซม\.?|cm|มม\.?|mm|")?)|(?:มินิ|เล็ก|กลาง|ใหญ่|ฟรีไซส์|S|M|L|XL|XXL))/gi,
    (_m, sVal) => {
      sizeParts.push(String(sVal).trim());
      return " , ";
    }
  );
  // Dimensions like "22x15x8 ซม.", "35*28cm", "8 นิ้ว"
  working = working.replace(
    /(\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?(?:\s*[x×*]\s*\d+(?:\.\d+)?)?\s*(?:ซม\.?|cm|นิ้ว|มม\.?|mm)?)/gi,
    (_m, dim) => {
      sizeParts.push(String(dim).replace(/\*/g, "×").replace(/cm/i, " ซม.").replace(/\s+/g, " ").trim());
      return " , ";
    }
  );
  working = working.replace(
    /(\d+(?:\.\d+)?\s*(?:นิ้ว|ซม\.?|cm))/gi,
    (_m, dim) => {
      sizeParts.push(String(dim).replace(/cm/i, " ซม.").replace(/\s+/g, " ").trim());
      return " , ";
    }
  );
  // Fit/preset size phrases
  const fitSizeRegexes: Array<{ regex: RegExp; label: string }> = [
    { regex: /ใส่\s*A4\s*ได้/gi, label: "ใส่ A4 ได้" },
    { regex: /ใส่โน้ตบุ๊กได้|ใส่โน๊ตบุ๊คได้|ใส่แล็ปท็อปได้/gi, label: "ใส่โน้ตบุ๊กได้" },
    { regex: /ใส่ไอแพดได้|ใส่\s*iPad\s*ได้/gi, label: "ใส่ไอแพดได้" },
    { regex: /ไซส์มินิ|ขนาดมินิ|迷你/gi, label: "มินิ / เล็ก" },
    { regex: /ขนาดเล็ก|小号/gi, label: "มินิ / เล็ก" },
    { regex: /ขนาดกลาง|中号/gi, label: "กลาง" },
    { regex: /ขนาดใหญ่|大号/gi, label: "ใหญ่" },
  ];
  for (const fs of fitSizeRegexes) {
    if (fs.regex.test(working)) {
      fs.regex.lastIndex = 0;
      working = working.replace(fs.regex, " , ");
      sizeParts.push(fs.label);
    }
  }
  if (sizeParts.length > 0) {
    const uniqSizes = Array.from(new Set(sizeParts.map((s) => s.trim()).filter(Boolean)));
    size = uniqSizes.join(" · ").slice(0, 100);
  }

  // 2i. Material (ผ้า/วัสดุ)
  const materialParts: string[] = [];
  if (material) materialParts.push(material);
  for (const mp of MATERIAL_PATTERNS) {
    mp.regex.lastIndex = 0;
    const match = working.match(mp.regex);
    if (match) {
      mp.regex.lastIndex = 0;
      working = working.replace(mp.regex, " , ");
      materialParts.push(mp.normalized || match[0].trim());
    }
  }
  if (materialParts.length > 0) {
    material = Array.from(new Set(materialParts)).join(", ").slice(0, 100);
  }

  // 2j. Usage style (รูปแบบใช้งาน)
  const usageParts: string[] = [];
  if (usageStyle) usageParts.push(usageStyle);
  for (const up of USAGE_PATTERNS) {
    up.regex.lastIndex = 0;
    const match = working.match(up.regex);
    if (match) {
      up.regex.lastIndex = 0;
      // Don't strip "สะพายข้าง" if it's part of "กระเป๋าสะพายข้าง" (preserve category/name detection first!)
      if (up.normalized === "สะพายข้าง" && /กระเป๋าสะพายข้าง/i.test(working)) {
        usageParts.push(up.normalized);
      } else {
        working = working.replace(up.regex, " , ");
        usageParts.push(up.normalized || match[0].trim());
      }
    }
  }
  if (usageParts.length > 0) {
    usageStyle = Array.from(new Set(usageParts)).join(", ").slice(0, 100);
  }

  // 2k. Target gender (สำหรับเพศ)
  if (!targetGender) {
    for (const gp of GENDER_PATTERNS) {
      gp.regex.lastIndex = 0;
      if (gp.regex.test(working)) {
        gp.regex.lastIndex = 0;
        working = working.replace(gp.regex, " , ");
        targetGender = gp.normalized;
        break;
      }
    }
  }

  // 2l. Category detection (check both full raw input and remaining working text)
  if (!category) {
    const catHit = matchShopCategory(`${name} ${working} ${rawInput}`, params.categories);
    if (catHit.category) {
      category = catHit.category;
    }
  }

  // 2m. Derive clean product name if not explicitly given, and send ALL remaining text to extraDetails!
  const residualSegments = working
    .split(/[,،、;；\n]+/)
    .map(cleanResidualSegment)
    .filter((seg) => seg.length > 0 && !/^(สี|บาท|ใบ|ชิ้น|ราคา|ขาย|ทุน|ขนาด|ไซส์|รุ่น|รหัส)$/i.test(seg));

  const remainingExtra: string[] = [...extraParts];

  for (const seg of residualSegments) {
    // If name is still empty and this segment looks like a product title (starts with กระเป๋า / contains category / short noun phrase)
    if (!name && /(?:กระเป๋า|เป้|包|bag)/i.test(seg)) {
      // Split off trailing feature phrases if segment is very long
      const words = seg.split(/\s+/).filter(Boolean);
      if (words.length <= 4 && seg.length <= 55) {
        name = seg;
        continue;
      }
      // Take the leading bag phrase (first 1-2 chunks) as name, rest goes to extraDetails
      const nameCandidate = words.slice(0, 2).join(" ");
      const restCandidate = words.slice(2).join(" ").trim();
      name = nameCandidate;
      if (restCandidate) remainingExtra.push(restCandidate);
      continue;
    }
    remainingExtra.push(seg);
  }

  // Clean up duplicate or redundant phrases in extraDetails
  const finalExtraList: string[] = [];
  const seenExtra = new Set<string>();
  for (const item of remainingExtra) {
    const subParts = item
      .split(/\s{2,}|[,،、;；]+/)
      .map(cleanResidualSegment)
      .filter((p) => p.length > 0);
    for (const part of subParts) {
      const lower = part.toLowerCase();
      if (seenExtra.has(lower)) continue;
      if (name && lower === name.toLowerCase()) continue;
      if (sku && lower === sku.toLowerCase()) continue;
      if (category && lower === category.toLowerCase()) continue;
      seenExtra.add(lower);
      finalExtraList.push(part);
    }
  }

  // If colors were found without per-color counts, distribute total stock if available
  if (colors.length > 0 && colors.every((c) => c.stock === 0) && stock && stock > 0) {
    const base = Math.floor(stock / colors.length);
    let rem = stock % colors.length;
    for (const c of colors) {
      c.stock = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
    }
  }

  return {
    sku,
    name,
    category,
    sellPriceThb,
    landedCostThb,
    stock,
    lowThreshold,
    colors,
    size,
    material,
    usageStyle,
    targetGender,
    addedBy,
    extraDetails: finalExtraList.join(", ").slice(0, 300),
  };
}
