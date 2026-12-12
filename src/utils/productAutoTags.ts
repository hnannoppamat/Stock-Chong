const BAG_KEYWORD_RULES: Array<{ pattern: RegExp; tags: string[] }> = [
  { pattern: /(เป้|backpack|หลัง)/i, tags: ["กระเป๋าเป้", "สะพายหลัง", "ไปเรียน", "เดินทาง"] },
  { pattern: /(สะพายข้าง|crossbody|shoulder)/i, tags: ["กระเป๋าสะพายข้าง", "สะพายไหล่", "ใช้งานทุกวัน"] },
  { pattern: /(คาดอก|คาดเอว|waist|chest|sling)/i, tags: ["กระเป๋าคาดอก", "คาดเอว", "สปอร์ต", "พกพาสะดวก"] },
  { pattern: /(ถือ|handbag|tote|ช้อปปิ้ง|โท้ท)/i, tags: ["กระเป๋าถือ", "ทรงสวย", "ใส่ของได้เยอะ"] },
  { pattern: /(สตางค์|ตังค์|wallet|card|บัตร)/i, tags: ["กระเป๋าสตางค์", "ใส่บัตร", "ใส่ธนบัตร", "ขนาดพกพา"] },
  { pattern: /(เดินทาง|travel|duffel|ล้อลาก|ขึ้นเครื่อง)/i, tags: ["กระเป๋าเดินทาง", "จุของเยอะ", "ออกทริป"] },
  { pattern: /(ทำงาน|laptop|โน้ตบุ๊ก|a4|เอกสาร)/i, tags: ["กระเป๋าทำงาน", "ใส่เอกสาร A4", "เรียบหรู"] },
  { pattern: /(เด็ก|นักเรียน|การ์ตูน|น่ารัก|หวาน)/i, tags: ["ลายน่ารัก", "สีสันสดใส", "น้ำหนักเบา"] },
  { pattern: /(ผ้า|ไนลอน|แคนวาส|canvas|nylon)/i, tags: ["ผ้าคุณภาพดี", "น้ำหนักเบา", "กันละอองน้ำ"] },
  { pattern: /(หนัง|pu|leather)/i, tags: ["หนัง PU นิ่ม", "ทรงสวยอยู่ทรง", "ทำความสะอาดง่าย"] },
];

/**
 * Generates clean Thai search tags 100% locally in-browser without requiring any paid AI API key.
 */
export async function generateProductSearchTagsFromPhoto(params: {
  imageUrl?: string;
  imageDataUrl?: string;
  name?: string;
  category?: string;
}): Promise<{ ok: boolean; tags?: string; error?: string }> {
  const sourceText = `${params.name || ""} ${params.category || ""}`.trim();
  const tagSet = new Set<string>();

  if (params.category?.trim()) {
    tagSet.add(params.category.trim());
  }

  for (const rule of BAG_KEYWORD_RULES) {
    if (rule.pattern.test(sourceText)) {
      for (const tag of rule.tags) {
        tagSet.add(tag);
      }
    }
  }

  if (tagSet.size < 3) {
    tagSet.add("กระเป๋าแฟชั่น");
    tagSet.add("พร้อมส่ง");
    tagSet.add("งานสวยตรงปก");
    tagSet.add("ใช้งานได้ทุกวัน");
  }

  const tags = Array.from(tagSet).slice(0, 8).join(", ").slice(0, 260);
  return { ok: true, tags };
}
