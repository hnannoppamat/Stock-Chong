import { Order, OrderItem, ProductItem } from "../types";

export interface ResolvedOrderItemImage {
  src?: string;
  fallbackSrc?: string;
  fallbackUrls: string[];
}

type OrderItemImageLike = Pick<
  OrderItem,
  "productId" | "sku" | "colorName" | "imageUrl"
> & {
  name?: string;
  colorHex?: string;
};

function normalizeKey(value?: string): string {
  return (value || "")
    .trim()
    .toLowerCase()
    .replace(/[#\s\-_]+/g, "");
}

function normalizeColorName(value?: string): string {
  return (value || "")
    .trim()
    .toLowerCase()
    .replace(/^สี\s*/, "")
    .replace(/\s+/g, "");
}

function stripSkuPrefix(normalized: string): string {
  return normalized.replace(/^sku/, "");
}

export function findMatchingProductForOrderItem(
  item: Pick<OrderItemImageLike, "productId" | "sku" | "name">,
  products?: ProductItem[]
): ProductItem | undefined {
  if (!products || products.length === 0) return undefined;

  const targetId = item.productId?.trim();
  if (targetId) {
    const byId = products.find((p) => p.id === targetId);
    if (byId) return byId;
  }

  const targetSku = item.sku?.trim().toLowerCase();
  if (targetSku) {
    const byExactSku = products.find(
      (p) => p.sku.trim().toLowerCase() === targetSku
    );
    if (byExactSku) return byExactSku;

    const normalizedSku = normalizeKey(targetSku);
    if (normalizedSku) {
      const byNormalizedSku = products.find(
        (p) => normalizeKey(p.sku) === normalizedSku
      );
      if (byNormalizedSku) return byNormalizedSku;

      const coreSku = stripSkuPrefix(normalizedSku);
      if (coreSku.length >= 2) {
        const byCoreSku = products.find(
          (p) => stripSkuPrefix(normalizeKey(p.sku)) === coreSku
        );
        if (byCoreSku) return byCoreSku;
      }
    }
  }

  const targetName = item.name?.trim().toLowerCase();
  if (targetName) {
    const byExactName = products.find(
      (p) => p.name.trim().toLowerCase() === targetName
    );
    if (byExactName) return byExactName;

    const normalizedName = normalizeKey(targetName);
    if (normalizedName) {
      const byNormalizedName = products.find(
        (p) => normalizeKey(p.name) === normalizedName
      );
      if (byNormalizedName) return byNormalizedName;

      // Fallback: match when product SKU (>= 3 chars) appears inside item name
      const bySkuInName = products.find((p) => {
        const pSku = normalizeKey(p.sku);
        return pSku.length >= 3 && normalizedName.includes(pSku);
      });
      if (bySkuInName) return bySkuInName;
    }
  }

  if (targetSku) {
    const normalizedSku = normalizeKey(targetSku);
    if (normalizedSku.length >= 3) {
      const byItemSkuInProdName = products.find((p) =>
        normalizeKey(p.name).includes(normalizedSku)
      );
      if (byItemSkuInProdName) return byItemSkuInProdName;
    }
  }

  return undefined;
}

function isEphemeralServerPhoto(url: string): boolean {
  return url.startsWith("/api/photos/");
}

function buildOrderedImageCandidates(rawCandidates: (string | undefined)[]): ResolvedOrderItemImage {
  const persistent: string[] = [];
  const ephemeral: string[] = [];
  for (const raw of rawCandidates) {
    const url = raw?.trim();
    if (!url) continue;
    if (persistent.includes(url) || ephemeral.includes(url)) continue;
    if (isEphemeralServerPhoto(url)) {
      ephemeral.push(url);
    } else {
      persistent.push(url);
    }
  }
  const unique = [...persistent, ...ephemeral];
  return {
    src: unique[0],
    fallbackSrc: unique[1],
    fallbackUrls: unique.slice(1),
  };
}

/**
 * Resolves the primary display image for a product in Inventory,
 * shared with Orders so both views stay 100% in sync.
 */
export function resolveProductDisplayImage(
  product: Pick<ProductItem, "imageUrl" | "colors">
): ResolvedOrderItemImage {
  const colorImages = (product.colors ?? []).map((c) => c.imageUrl);
  return buildOrderedImageCandidates([product.imageUrl, ...colorImages]);
}

/**
 * Resolves the display image (and fallback chain) for an order item,
 * linked directly to Inventory as the single source of truth:
 * 1) Live matching color variant photo in Inventory
 * 2) Live main product photo in Inventory
 * 3) Other live color photos in Inventory
 * 4) Stored snapshot `item.imageUrl` (fallback if product was deleted)
 */
export function resolveOrderItemImage(
  item: OrderItemImageLike,
  products?: ProductItem[]
): ResolvedOrderItemImage {
  const matchedProduct = findMatchingProductForOrderItem(item, products);

  const normalizedColor = normalizeColorName(item.colorName);
  const normalizedHex = item.colorHex?.trim().toLowerCase();
  const matchedColorVariant =
    matchedProduct?.colors && matchedProduct.colors.length > 0
      ? matchedProduct.colors.find((c) => {
          if (normalizedColor && normalizeColorName(c.name) === normalizedColor) {
            return true;
          }
          if (normalizedHex && c.hex?.trim().toLowerCase() === normalizedHex) {
            return true;
          }
          return false;
        })
      : undefined;

  const otherColorImages = (matchedProduct?.colors ?? []).map((c) => c.imageUrl);

  return buildOrderedImageCandidates([
    matchedColorVariant?.imageUrl,
    matchedProduct?.imageUrl,
    ...otherColorImages,
    item.imageUrl,
  ]);
}

/**
 * Returns a copy of the order with each item's `imageUrl` populated from the
 * live inventory catalog whenever the item didn't store one.
 */
export function enrichOrderWithProductImages(
  order: Order,
  products?: ProductItem[]
): Order {
  if (!products || products.length === 0) return order;
  let changed = false;
  const nextItems = order.items.map((item) => {
    const resolved = resolveOrderItemImage(item, products);
    const nextUrl = resolved.src;
    if (nextUrl && nextUrl !== item.imageUrl) {
      changed = true;
      return { ...item, imageUrl: nextUrl };
    }
    return item;
  });
  return changed ? { ...order, items: nextItems } : order;
}

/**
 * Extracts up to `limit` unique product image previews from an order list.
 */
export function getOrdersPreviewImages(
  orders: Order[],
  products?: ProductItem[],
  limit = 4
): { src: string; fallbackSrc?: string; fallbackUrls: string[]; alt: string }[] {
  const result: {
    src: string;
    fallbackSrc?: string;
    fallbackUrls: string[];
    alt: string;
  }[] = [];
  const seen = new Set<string>();
  for (const order of orders) {
    for (const item of order.items) {
      const resolved = resolveOrderItemImage(item, products);
      if (resolved.src && !seen.has(resolved.src)) {
        seen.add(resolved.src);
        result.push({
          src: resolved.src,
          fallbackSrc: resolved.fallbackSrc,
          fallbackUrls: resolved.fallbackUrls,
          alt: item.name,
        });
        if (result.length >= limit) return result;
      }
    }
  }
  return result;
}
