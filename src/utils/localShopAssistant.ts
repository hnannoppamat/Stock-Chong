import { PublicShopProduct } from "../types";
import { matchesColorSearchQuery } from "./colorTranslation";

export interface LocalAssistantResult {
  reply: string;
  matchedProductIds: string[];
  followUpSuggestions: string[];
}

interface ConceptGroup {
  id: string;
  labelTh: string;
  labelZh: string;
  triggers: string[];
  catalogTerms: string[];
}

const CONCEPT_GROUPS: ConceptGroup[] = [
  {
    id: "two_in_one",
    labelTh: "เป้สะพาย 2-in-1",
    labelZh: "双肩单肩两用包",
    triggers: [
      "เป้ได้สะพายได้",
      "เป้สะพายได้",
      "สะพายได้เป้ได้",
      "2in1",
      "2 in 1",
      "ทูอินวัน",
      "3in1",
      "ปรับสาย",
      "ได้2แบบ",
      "ได้ 2 แบบ",
      "สองแบบ",
      "两用",
      "双肩单肩",
      "单肩双肩",
      "多用",
    ],
    catalogTerms: [
      "2in1",
      "2 in 1",
      "ทูอินวัน",
      "เป้สะพาย",
      "เป้ได้",
      "สะพายได้",
      "两用",
      "เป้",
      "สะพาย",
    ],
  },
  {
    id: "backpack",
    labelTh: "กระเป๋าเป้",
    labelZh: "双肩包",
    triggers: ["เป้", "สะพายหลัง", "backpack", "双肩", "书包", "背包"],
    catalogTerms: ["เป้", "สะพายหลัง", "backpack", "双肩", "书包", "นักเรียน"],
  },
  {
    id: "kids_school",
    labelTh: "เป้เด็ก/นักเรียน",
    labelZh: "儿童/学生包",
    triggers: [
      "เด็ก",
      "นักเรียน",
      "ไปโรงเรียน",
      "อนุบาล",
      "ประถม",
      "ลูก",
      "การ์ตูน",
      "ลายน่ารัก",
      "สีหวาน",
      "พาสเทล",
      "儿童",
      "学生",
      "书包",
      "卡通",
    ],
    catalogTerms: [
      "เด็ก",
      "นักเรียน",
      "อนุบาล",
      "การ์ตูน",
      "สีหวาน",
      "พาสเทล",
      "น่ารัก",
      "ผ้าเกาหลี",
      "เป้",
    ],
  },
  {
    id: "crossbody",
    labelTh: "กระเป๋าสะพายข้าง/ครอสบอดี้",
    labelZh: "斜挎/单肩包",
    triggers: [
      "สะพายข้าง",
      "สะพายไหล่",
      "สะพาย",
      "ครอสบอดี้",
      "crossbody",
      "คาดอก",
      "คาดเอว",
      "斜挎",
      "单肩",
      "胸包",
      "腰包",
    ],
    catalogTerms: [
      "สะพาย",
      "ข้าง",
      "ไหล่",
      "ครอสบอดี้",
      "crossbody",
      "คาดอก",
      "คาดเอว",
      "斜挎",
      "单肩",
    ],
  },
  {
    id: "handbag_tote",
    labelTh: "กระเป๋าถือ/โท้ท",
    labelZh: "手提/托特包",
    triggers: [
      "ถือ",
      "กระเป๋าถือ",
      "โท้ท",
      "tote",
      "ช้อปปิ้ง",
      "ใส่เอกสาร",
      "ใส่a4",
      "ใส่ a4",
      "手提",
      "托特",
      "通勤",
    ],
    catalogTerms: ["ถือ", "โท้ท", "tote", "แฟชั่น", "ทำงาน", "a4", "手提", "托特"],
  },
  {
    id: "wallet",
    labelTh: "กระเป๋าสตางค์",
    labelZh: "钱包",
    triggers: [
      "สตางค์",
      "กระเป๋าตัง",
      "ตังค์",
      "ใส่บัตร",
      "ใบสั้น",
      "ใบยาว",
      "wallet",
      "钱包",
      "卡包",
      "零钱包",
    ],
    catalogTerms: ["สตางค์", "ตัง", "บัตร", "ใบสั้น", "ใบยาว", "wallet", "钱包"],
  },
  {
    id: "women",
    labelTh: "กระเป๋าผู้หญิง",
    labelZh: "女包",
    triggers: ["ผู้หญิง", "ผญ", "หญิง", "สาว", "แฟชั่น", "女士", "女包", "女生", "女款"],
    catalogTerms: ["ผู้หญิง", "หญิง", "แฟชั่น", "สะพาย", "ถือ", "หวาน", "เกาหลี", "女"],
  },
  {
    id: "men",
    labelTh: "กระเป๋าผู้ชาย",
    labelZh: "男包",
    triggers: ["ผู้ชาย", "ผช", "ชาย", "หนุ่ม", "男士", "男包", "男生", "男款"],
    catalogTerms: ["ผู้ชาย", "ชาย", "คาดอก", "คาดเอว", "แมสเซนเจอร์", "หนัง", "男"],
  },
  {
    id: "leather_lychee",
    labelTh: "หนังลิ้นจี่/หนังนิ่ม",
    labelZh: "荔枝纹/皮质",
    triggers: ["หนังลิ้นจี่", "ลิ้นจี่", "荔枝纹", "荔枝皮"],
    catalogTerms: ["ลิ้นจี่", "หนังลิ้นจี่", "หนังนิ่ม", "หนัง", "pu", "荔枝"],
  },
  {
    id: "leather",
    labelTh: "กระเป๋าหนัง",
    labelZh: "皮质包",
    triggers: ["หนัง", "หนังนิ่ม", "หนังpu", "pu", "皮", "皮质", "软皮"],
    catalogTerms: ["หนัง", "pu", "ลิ้นจี่", "皮"],
  },
  {
    id: "fabric_korean",
    labelTh: "กระเป๋าผ้า/ผ้าเกาหลี",
    labelZh: "布包/韩系布料",
    triggers: [
      "ผ้าเกาหลี",
      "ผ้า",
      "แคนวาส",
      "ไนลอน",
      "ผ้าร่ม",
      "กันน้ำ",
      "canvas",
      "nylon",
      "帆布",
      "尼龙",
      "防水",
      "布包",
      "韩系",
    ],
    catalogTerms: ["ผ้า", "เกาหลี", "แคนวาส", "ไนลอน", "ผ้าร่ม", "กันน้ำ", "帆布", "尼龙"],
  },
  {
    id: "lacoste",
    labelTh: "ลาคอส",
    labelZh: "鳄鱼款",
    triggers: ["ลาคอส", "ลาคอสต์", "lacoste", "จระเข้", "鳄鱼"],
    catalogTerms: ["ลาคอส", "ลาคอสต์", "lacoste", "จระเข้", "鳄鱼"],
  },
  {
    id: "unisex",
    labelTh: "ใช้ได้ทั้งชายและหญิง",
    labelZh: "男女通用",
    triggers: ["ยูนิเซ็กส์", "unisex", "ทั้งชายและหญิง", "ชายหญิง", "ผู้ชายผู้หญิง", "男女通用", "中性"],
    catalogTerms: ["ยูนิเซ็กส์", "unisex", "ทั้งชายและหญิง", "ชายหญิง", "男女通用"],
  },
  {
    id: "size_small",
    labelTh: "ไซส์เล็ก / มินิ",
    labelZh: "小号/迷你",
    triggers: ["ใบเล็ก", "ไซส์เล็ก", "ขนาดเล็ก", "มินิ", "mini", "ไซส์ s", "ไซส์s", "小号", "迷你"],
    catalogTerms: ["เล็ก", "มินิ", "mini", "ไซส์ s", "ไซส์s", "(s)", "小号", "迷你"],
  },
  {
    id: "size_medium",
    labelTh: "ไซส์กลาง",
    labelZh: "中号",
    triggers: ["ใบกลาง", "ไซส์กลาง", "ขนาดกลาง", "medium", "ไซส์ m", "ไซส์m", "中号"],
    catalogTerms: ["กลาง", "medium", "ไซส์ m", "ไซส์m", "(m)", "中号"],
  },
  {
    id: "size_large",
    labelTh: "ไซส์ใหญ่ / ใส่ A4",
    labelZh: "大号/可放A4",
    triggers: [
      "ใบใหญ่",
      "ไซส์ใหญ่",
      "ขนาดใหญ่",
      "ไซส์ l",
      "ไซส์l",
      "ใส่ a4",
      "ใส่a4",
      "a4",
      "โน้ตบุ๊ก",
      "โน๊ตบุ๊ค",
      "ไอแพด",
      "จุของเยอะ",
      "大号",
      "大容量",
      "电脑",
    ],
    catalogTerms: [
      "ใหญ่",
      "ไซส์ l",
      "ไซส์l",
      "(l)",
      "a4",
      "โน้ตบุ๊ก",
      "โน๊ตบุ๊ค",
      "ไอแพด",
      "จุของ",
      "大号",
      "大容量",
    ],
  },
  {
    id: "travel",
    labelTh: "กระเป๋าเดินทาง",
    labelZh: "旅行包",
    triggers: ["เดินทาง", "ฟิตเนส", "กีฬา", "travel", "旅行", "出差", "运动"],
    catalogTerms: ["เดินทาง", "ฟิตเนส", "กีฬา", "travel", "旅行"],
  },
];

const COLOR_KEYWORDS: Array<{ query: string; labelTh: string; labelZh: string }> = [
  { query: "ดำ", labelTh: "ดำ", labelZh: "黑色" },
  { query: "黑", labelTh: "ดำ", labelZh: "黑色" },
  { query: "ขาว", labelTh: "ขาว", labelZh: "白色" },
  { query: "白", labelTh: "ขาว", labelZh: "白色" },
  { query: "ครีม", labelTh: "ครีม", labelZh: "米白色" },
  { query: "米", labelTh: "ครีม", labelZh: "米白色" },
  { query: "ชมพู", labelTh: "ชมพู", labelZh: "粉色" },
  { query: "粉", labelTh: "ชมพู", labelZh: "粉色" },
  { query: "ฟ้า", labelTh: "ฟ้า", labelZh: "蓝色" },
  { query: "น้ำเงิน", labelTh: "น้ำเงิน", labelZh: "深蓝色" },
  { query: "กรม", labelTh: "กรม", labelZh: "藏青色" },
  { query: "蓝", labelTh: "ฟ้า/น้ำเงิน", labelZh: "蓝色" },
  { query: "น้ำตาล", labelTh: "น้ำตาล", labelZh: "棕色" },
  { query: "棕", labelTh: "น้ำตาล", labelZh: "棕色" },
  { query: "กาแฟ", labelTh: "กาแฟ", labelZh: "咖啡色" },
  { query: "咖", labelTh: "กาแฟ", labelZh: "咖啡色" },
  { query: "กากี", labelTh: "กากี", labelZh: "卡其色" },
  { query: "卡其", labelTh: "กากี", labelZh: "卡其色" },
  { query: "เขียว", labelTh: "เขียว", labelZh: "绿色" },
  { query: "绿", labelTh: "เขียว", labelZh: "绿色" },
  { query: "แดง", labelTh: "แดง", labelZh: "红色" },
  { query: "红", labelTh: "แดง", labelZh: "红色" },
  { query: "ม่วง", labelTh: "ม่วง", labelZh: "紫色" },
  { query: "紫", labelTh: "ม่วง", labelZh: "紫色" },
  { query: "เทา", labelTh: "เทา", labelZh: "灰色" },
  { query: "灰", labelTh: "เทา", labelZh: "灰色" },
  { query: "เหลือง", labelTh: "เหลือง", labelZh: "黄色" },
  { query: "黄", labelTh: "เหลือง", labelZh: "黄色" },
  { query: "ส้ม", labelTh: "ส้ม", labelZh: "橙色" },
  { query: "橙", labelTh: "ส้ม", labelZh: "橙色" },
  { query: "เงิน", labelTh: "เงิน", labelZh: "银色" },
  { query: "ทอง", labelTh: "ทอง", labelZh: "金色" },
];

const STOP_WORDS = [
  "กระเป๋า",
  "อยากได้",
  "อยากหา",
  "หา",
  "มีมั้ย",
  "มีไหม",
  "มีของมั้ย",
  "มีของไหม",
  "มีของรึยัง",
  "มารึยัง",
  "มาหรือยัง",
  "เข้ายัง",
  "เข้าหรือยัง",
  "มีแบบไหนบ้าง",
  "มีรุ่นไหนบ้าง",
  "แบบไหน",
  "รุ่นไหน",
  "บ้าง",
  "ราคา",
  "ราคานี้",
  "งบ",
  "ไม่เกิน",
  "ต่ำกว่า",
  "ประมาณ",
  "บาท",
  "ครับ",
  "ค่ะ",
  "คะ",
  "หน่อย",
  "แนะนำ",
  "ช่วย",
  "สี",
  "มี",
  "ที่",
  "ของ",
  "แบบ",
  "รุ่น",
  "ตัว",
  "ใบ",
  "มั้ย",
  "ไหม",
  "หรือ",
  "กับ",
  "และ",
  "เอา",
  "ขอ",
  "ดู",
  "请问",
  "有没有",
  "有货吗",
  "到货了吗",
  "有哪些",
  "推荐",
  "什么",
  "款式",
  "现货",
  "泰铢",
  "以内",
  "不超过",
  "以下",
  "预算",
  "包",
  "包包",
];

function extractPriceRange(text: string): { minPrice?: number; maxPrice?: number } {
  const normalized = text.replace(/,/g, "");

  // Range like 150-300 or 150 ถึง 300
  const rangeMatch = normalized.match(/(\d{2,5})\s*(?:-|–|ถึง|到|~)\s*(\d{2,5})/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (a > 0 && b > 0) {
      return { minPrice: Math.min(a, b), maxPrice: Math.max(a, b) };
    }
  }

  // Max budget like ไม่เกิน 250, ต่ำกว่า 300, งบ 250, 250 以内, 不超过 250
  const maxMatch =
    normalized.match(/(?:ไม่เกิน|ต่ำกว่า|งบ|งบประมาณ|งบไม่เกิน|ราคาไม่เกิน|不超过|低于|预算)\s*(\d{2,5})/) ||
    normalized.match(/(\d{2,5})\s*(?:บาทลงมา|ลงมา|以内|以下|泰铢以内)/);
  if (maxMatch) {
    const val = Number(maxMatch[1]);
    if (val >= 20 && val <= 100000) {
      return { maxPrice: val };
    }
  }

  // Approximate price like ราคา 250 / 250 บาท
  const approxMatch = normalized.match(/(?:ราคา|ประมาณ)\s*(\d{2,5})/) ||
    normalized.match(/(\d{2,5})\s*(?:บาท|泰铢)/);
  if (approxMatch) {
    const val = Number(approxMatch[1]);
    if (val >= 20 && val <= 100000) {
      return {
        minPrice: Math.max(0, Math.round(val * 0.7)),
        maxPrice: Math.round(val * 1.2),
      };
    }
  }

  return {};
}

function detectLanguage(question: string, preferredLang: "th" | "zh"): "th" | "zh" {
  const hasThai = /[\u0E00-\u0E7F]/.test(question);
  const hasZh = /[\u4E00-\u9FFF]/.test(question);
  if (hasZh && !hasThai) return "zh";
  if (hasThai && !hasZh) return "th";
  return preferredLang;
}

function extractResidualKeywords(rawQuestion: string): string[] {
  let cleaned = rawQuestion.toLowerCase().replace(/[?!.,/\\()\[\]"'`~฿]+/g, " ");
  // Remove standalone numbers already handled as budget
  cleaned = cleaned.replace(/\b\d{2,5}\b/g, " ");
  const sortedStops = [...STOP_WORDS].sort((a, b) => b.length - a.length);
  for (const sw of sortedStops) {
    cleaned = cleaned.split(sw).join(" ");
  }
  return cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export function runLocalShopAssistant(params: {
  question: string;
  lang: "th" | "zh";
  products: PublicShopProduct[];
}): LocalAssistantResult {
  const { question, lang, products } = params;
  const replyLang = detectLanguage(question, lang);
  const qLower = question.trim().toLowerCase();

  if (products.length === 0) {
    return {
      reply:
        replyLang === "zh"
          ? "目前店铺暂无商品目录，请稍后再试。"
          : "ยังไม่มีรายการสินค้าในหน้าร้านขณะนี้ค่ะ",
      matchedProductIds: [],
      followUpSuggestions: [],
    };
  }

  const { minPrice, maxPrice } = extractPriceRange(qLower);

  // Detect matched concept groups
  const matchedConcepts = CONCEPT_GROUPS.filter((group) =>
    group.triggers.some((trigger) => qLower.includes(trigger))
  );

  // Detect requested colors
  const requestedColors: Array<{ query: string; labelTh: string; labelZh: string }> = [];
  const seenColorLabel = new Set<string>();
  for (const c of COLOR_KEYWORDS) {
    if (qLower.includes(c.query) && !seenColorLabel.has(c.labelTh)) {
      seenColorLabel.add(c.labelTh);
      requestedColors.push(c);
    }
  }

  // Extract explicit SKU / code-like tokens (e.g. A123, B-08, 8821)
  const rawCodeTokens = (question.match(/[a-zA-Z]{1,4}[-_]?[0-9]{1,5}|[0-9]{3,6}/g) || [])
    .map((s) => s.toLowerCase().replace(/[-_\s]/g, ""))
    .filter((s) => {
      const asNum = Number(s);
      // Exclude numbers that were budget values
      if (!Number.isNaN(asNum) && (asNum === maxPrice || asNum === minPrice)) {
        return false;
      }
      return s.length >= 2;
    });

  // Residual specific words (e.g. brand names or custom product words not in concept list)
  const residualTokens = extractResidualKeywords(qLower).filter((tok) => {
    const coveredByConcept = matchedConcepts.some((g) =>
      g.triggers.some((tr) => tr.includes(tok) || tok.includes(tr))
    );
    const coveredByColor = requestedColors.some((c) => tok.includes(c.query));
    return !coveredByConcept && !coveredByColor;
  });

  const isAskingAvailability =
    /มารึยัง|มาหรือยัง|เข้ายัง|มีของ|มีมั้ย|มีไหม|有货吗|到货了吗/.test(qLower);

  interface ScoredProduct {
    product: PublicShopProduct;
    score: number;
    exactHits: number;
    withinBudget: boolean;
    colorMatched: boolean;
  }

  const scored: ScoredProduct[] = products.map((product) => {
    const skuNorm = product.sku.toLowerCase().replace(/[-_\s#]+/g, "");
    const specText = [
      product.size || "",
      product.material || "",
      product.usageStyle || "",
      product.targetGender || "",
    ]
      .join(" ")
      .toLowerCase();
    const haystack = [
      product.name,
      product.sku,
      product.category,
      ...(product.extraCategories ?? []),
      specText,
      product.searchTags || "",
    ]
      .join(" ")
      .toLowerCase();

    let score = 0;
    let exactHits = 0;

    // 1. Direct SKU/code match
    for (const code of rawCodeTokens) {
      if (skuNorm === code) {
        score += 120;
        exactHits += 2;
      } else if (skuNorm.includes(code) || haystack.includes(code)) {
        score += 65;
        exactHits += 1;
      }
    }

    // 2. Direct full phrase match
    if (qLower.length >= 3 && haystack.includes(qLower)) {
      score += 80;
      exactHits += 2;
    }

    // 3. Concept group matches
    for (const group of matchedConcepts) {
      let groupMatched = false;
      for (const term of group.catalogTerms) {
        if (haystack.includes(term)) {
          // Stronger score if the primary trigger term appears directly
          const isPrimary = group.triggers.includes(term);
          score += isPrimary ? 34 : 18;
          groupMatched = true;
          break;
        }
      }
      if (groupMatched) {
        exactHits += 1;
      }
    }

    // 4. Residual specific keywords (brands, styles, materials, sizes typed by customer)
    for (const tok of residualTokens) {
      if (haystack.includes(tok)) {
        score += specText.includes(tok) ? 52 : 42;
        exactHits += 1;
      }
    }

    // 5. Color matching
    let colorMatched = requestedColors.length === 0;
    if (requestedColors.length > 0) {
      const hasColor = requestedColors.some(
        (rc) =>
          (product.colors || []).some(
            (c) =>
              matchesColorSearchQuery(c.name, rc.query) &&
              (typeof c.stock !== "number" || c.stock > 0)
          ) || haystack.includes(rc.query)
      );
      if (hasColor) {
        score += 26;
        colorMatched = true;
        exactHits += 1;
      }
    }

    // 6. Budget / price matching
    let withinBudget = true;
    if (typeof maxPrice === "number") {
      if (product.sellPriceThb <= maxPrice) {
        score += 18;
        if (typeof minPrice === "number" && product.sellPriceThb >= minPrice) {
          score += 10;
        }
      } else {
        withinBudget = false;
        score -= 22;
      }
    }

    // 7. Stock availability preference
    if (product.stock > 0) {
      score += 8;
    } else if (!isAskingAvailability) {
      score -= 10;
    }

    return { product, score, exactHits, withinBudget, colorMatched };
  });

  // Strong matches: ALL products genuinely related to customer intent (no artificial cap)
  const strongMatches = scored
    .filter((s) => {
      if (
        typeof maxPrice === "number" &&
        matchedConcepts.length === 0 &&
        residualTokens.length === 0 &&
        rawCodeTokens.length === 0 &&
        requestedColors.length === 0
      ) {
        return s.withinBudget;
      }
      if (s.exactHits <= 0) return false;
      if (typeof maxPrice === "number" && !s.withinBudget) return false;
      return true;
    })
    .sort((a, b) => {
      // Exact in-stock first, then highest relevance score
      const aStock = a.product.stock > 0 ? 1 : 0;
      const bStock = b.product.stock > 0 ? 1 : 0;
      if (bStock !== aStock) return bStock - aStock;
      if (b.score !== a.score) return b.score - a.score;
      return a.product.sellPriceThb - b.product.sellPriceThb;
    });

  const inStockStrong = strongMatches.filter((s) => s.product.stock > 0);
  const outOfStockStrong = strongMatches.filter((s) => s.product.stock <= 0);

  // Close in-stock alternatives if exact matches are missing
  const strongIdSet = new Set(strongMatches.map((s) => s.product.id));
  const fallbackPool = scored
    .filter((s) => s.product.stock > 0 && !strongIdSet.has(s.product.id))
    .sort((a, b) => {
      if (typeof maxPrice === "number") {
        const aDiff = Math.abs(a.product.sellPriceThb - maxPrice);
        const bDiff = Math.abs(b.product.sellPriceThb - maxPrice);
        if (a.withinBudget !== b.withinBudget) return a.withinBudget ? -1 : 1;
        if (b.score !== a.score) return b.score - a.score;
        return aDiff - bDiff;
      }
      return b.score - a.score;
    });

  let finalIds: string[] = [];
  let reply = "";

  const formatSampleNames = (items: ScoredProduct[], max = 3) =>
    items
      .slice(0, max)
      .map(
        (s) =>
          `${s.product.name} (฿${s.product.sellPriceThb.toLocaleString()})`
      )
      .join(replyLang === "zh" ? "、" : ", ");

  if (inStockStrong.length > 0) {
    // Return ALL matching products related to the search (in-stock first, then out-of-stock matches)
    finalIds = [...inStockStrong, ...outOfStockStrong].map((s) => s.product.id);

    const budgetNoteTh =
      typeof maxPrice === "number" ? ` ในงบไม่เกิน ฿${maxPrice.toLocaleString()}` : "";
    const budgetNoteZh =
      typeof maxPrice === "number" ? `（预算 ฿${maxPrice.toLocaleString()} 以内）` : "";

    const totalMatched = finalIds.length;
    const stockSummaryTh =
      outOfStockStrong.length > 0
        ? `พบสินค้าที่เกี่ยวข้องทั้งหมด ${totalMatched} รุ่น (พร้อมส่ง ${inStockStrong.length} รุ่น)${budgetNoteTh}ค่ะ`
        : `พบสินค้าพร้อมส่งที่เกี่ยวข้องทั้งหมด ${inStockStrong.length} รุ่น${budgetNoteTh}ค่ะ`;
    const stockSummaryZh =
      outOfStockStrong.length > 0
        ? `共找到 ${totalMatched} 款相关商品（其中现货 ${inStockStrong.length} 款）${budgetNoteZh}`
        : `共找到 ${inStockStrong.length} 款符合条件的现货${budgetNoteZh}`;

    reply =
      replyLang === "zh"
        ? `${stockSummaryZh}，例如：${formatSampleNames(
            inStockStrong
          )}。下方已为您展示全部相关款式，可直接点击查看颜色和库存。`
        : `${stockSummaryTh} เช่น ${formatSampleNames(
            inStockStrong
          )} แสดงครบทุกรุ่นที่เกี่ยวข้องด้านล่างแล้ว แตะดูรูปและเลือกสีได้เลยค่ะ`;
  } else if (outOfStockStrong.length > 0) {
    // Return ALL matching out-of-stock items plus closest in-stock alternatives
    const alts = fallbackPool.slice(0, 8);
    finalIds = [...outOfStockStrong, ...alts].map((s) => s.product.id);

    reply =
      replyLang === "zh"
        ? `找到 ${outOfStockStrong.length} 款相关款式（${formatSampleNames(
            outOfStockStrong,
            2
          )}）目前暂时缺货。下方已全部列出，并附上 ${alts.length} 款相近现货供参考。`
        : `พบสินค้าที่เกี่ยวข้อง ${outOfStockStrong.length} รุ่น (${formatSampleNames(
            outOfStockStrong,
            2
          )}) แต่ตอนนี้สินค้าหมดแล้วค่ะ แสดงทั้งหมดด้านล่างพร้อมรุ่นใกล้เคียงที่พร้อมส่งอีก ${alts.length} รุ่นนะคะ`;
  } else {
    // Honest "not found in catalog" + offer closest in-stock alternatives
    const alts = fallbackPool.slice(0, 12);
    finalIds = alts.map((s) => s.product.id);
    const shortQ = question.trim().slice(0, 36);

    reply =
      replyLang === "zh"
        ? `目前线上库存中暂未找到“${shortQ}”的完全匹配款，建议联系店员确认是否为刚到店新品。下方先为您推荐 ${alts.length} 款热门现货供参考。`
        : `ตอนนี้ยังไม่พบ "${shortQ}" ในสต็อกออนไลน์ค่ะ แนะนำทักสอบถามพนักงานเพิ่มเติมเผื่อเป็นสินค้าเพิ่งเข้าใหม่นะคะ ด้านล่างคัดสินค้าพร้อมส่งยอดนิยมมาให้ดูเปรียบเทียบ ${alts.length} รุ่นค่ะ`;
  }

  // Generate 2-3 helpful follow-up chips
  const followUpSuggestions: string[] = [];
  const matchedProducts = finalIds
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is PublicShopProduct => Boolean(p));

  const topCategories = Array.from(
    new Set(
      matchedProducts
        .flatMap((p) => [p.category, ...(p.extraCategories ?? [])])
        .map((c) => c.trim())
        .filter(Boolean)
    )
  ).slice(0, 2);

  if (typeof maxPrice !== "number") {
    followUpSuggestions.push(
      replyLang === "zh" ? "250泰铢以内有什么推荐" : "งบไม่เกิน 250 มีรุ่นไหนบ้าง"
    );
  }
  if (requestedColors.length === 0) {
    followUpSuggestions.push(
      replyLang === "zh" ? "有黑色现货吗" : "มีสีดำพร้อมส่งมั้ย"
    );
  }
  if (topCategories.length > 0 && followUpSuggestions.length < 3) {
    const cat = topCategories[0].slice(0, 16);
    followUpSuggestions.push(
      replyLang === "zh" ? `看更多${cat}` : `ดูหมวด${cat}เพิ่ม`
    );
  }

  return {
    reply,
    matchedProductIds: finalIds,
    followUpSuggestions: followUpSuggestions.slice(0, 3),
  };
}
