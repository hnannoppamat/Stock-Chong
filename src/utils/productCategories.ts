export const MAX_EXTRA_CATEGORIES = 5;

const MAX_CATEGORY_LEN = 80;

/**
 * Normalizes optional extra categories for a product:
 * trims whitespace, limits length, removes empty entries, deduplicates,
 * excludes the primary category, and caps at MAX_EXTRA_CATEGORIES.
 */
export function sanitizeExtraCategories(
  primaryCategory: string,
  extra?: readonly unknown[]
): string[] {
  if (!Array.isArray(extra) || extra.length === 0) return [];
  const primaryNorm = (primaryCategory || "").trim().toLowerCase();
  const seen = new Set<string>();
  if (primaryNorm) seen.add(primaryNorm);

  const result: string[] = [];
  for (const raw of extra) {
    if (typeof raw !== "string") continue;
    const clean = raw.trim().slice(0, MAX_CATEGORY_LEN);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= MAX_EXTRA_CATEGORIES) break;
  }
  return result;
}

/**
 * Returns all categories a product belongs to (primary first, followed by optional extra categories).
 */
export function getProductCategories(product: {
  category?: string;
  extraCategories?: string[];
}): string[] {
  const primary = (product.category || "").trim();
  const extras = sanitizeExtraCategories(primary, product.extraCategories);
  return primary ? [primary, ...extras] : extras;
}

/**
 * Checks whether a product belongs to the specified category (primary or any extra category).
 */
export function productHasCategory(
  product: { category?: string; extraCategories?: string[] },
  targetCategory: string
): boolean {
  const target = (targetCategory || "").trim();
  if (!target) return false;
  if ((product.category || "").trim() === target) return true;
  if (!Array.isArray(product.extraCategories) || product.extraCategories.length === 0) {
    return false;
  }
  return product.extraCategories.some((cat) => (cat || "").trim() === target);
}

/**
 * Checks whether a product belongs to any category in the given list.
 */
export function productMatchesAnyCategory(
  product: { category?: string; extraCategories?: string[] },
  selectedCategories: readonly string[]
): boolean {
  if (selectedCategories.length === 0) return true;
  const prodCats = getProductCategories(product);
  return prodCats.some((cat) => selectedCategories.includes(cat));
}
