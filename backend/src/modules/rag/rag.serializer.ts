import { sha256Hex } from "./rag.chunking";
import { PublishedProductSource, SerializedKnowledgeDocument } from "./rag.types";

const FORBIDDEN_ATTRIBUTE_KEY_PATTERN =
  /price|cost|mrp|stock|inventory|qty|quantity|margin|discount|tax|gst|pan|email|phone|mobile|secret|password|token|sku|barcode|needspricing/i;

const CURRENCY_AMOUNT_PATTERN = /(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d+)?/gi;

function sanitizeTextValue(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(CURRENCY_AMOUNT_PATTERN, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

function sanitizeVariantAttributes(attributes: unknown): string[] {
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) {
    return [];
  }

  const pairs: string[] = [];
  for (const [rawKey, rawVal] of Object.entries(attributes as Record<string, unknown>)) {
    if (FORBIDDEN_ATTRIBUTE_KEY_PATTERN.test(rawKey)) {
      continue;
    }
    if (rawVal === null || rawVal === undefined) {
      continue;
    }
    const valStr = typeof rawVal === "string" ? rawVal : String(rawVal);
    if (CURRENCY_AMOUNT_PATTERN.test(valStr)) {
      CURRENCY_AMOUNT_PATTERN.lastIndex = 0;
      continue;
    }
    CURRENCY_AMOUNT_PATTERN.lastIndex = 0;

    const cleanVal = sanitizeTextValue(valStr);
    if (cleanVal) {
      pairs.push(`${rawKey}: ${cleanVal}`);
    }
  }
  return pairs;
}

/**
 * Serializes a published product into non-confidential, price-free, stock-free
 * knowledge text suitable for embedding and semantic retrieval.
 */
export function serializeProductForKnowledge(
  product: PublishedProductSource,
): SerializedKnowledgeDocument {
  const lines: string[] = [];

  const cleanName = sanitizeTextValue(product.name);
  const cleanNameHi = sanitizeTextValue(product.nameHi);
  lines.push(`Product: ${cleanName}`);
  if (cleanNameHi) {
    lines.push(`Hindi Name: ${cleanNameHi}`);
  }

  const cleanCategoryName = sanitizeTextValue(product.category?.name);
  if (cleanCategoryName) {
    lines.push(`Category: ${cleanCategoryName}`);
  }

  const cleanCategoryDesc = sanitizeTextValue(product.category?.description);
  if (cleanCategoryDesc) {
    lines.push(`Category Context: ${cleanCategoryDesc}`);
  }

  const activeCollections = (product.collections || [])
    .map((c) => c.collection)
    .filter((c) => c && c.isActive)
    .map((c) => sanitizeTextValue(c.name))
    .filter(Boolean);

  if (activeCollections.length > 0) {
    lines.push(`Collections: ${Array.from(new Set(activeCollections)).join(", ")}`);
  }

  const cleanShortDesc = sanitizeTextValue(product.shortDescription);
  if (cleanShortDesc) {
    lines.push(`Summary: ${cleanShortDesc}`);
  }

  const cleanDesc = sanitizeTextValue(product.description);
  if (cleanDesc) {
    lines.push(`Description: ${cleanDesc}`);
  }

  const activeVariants = (product.variants || []).filter((v) => v.isActive);
  if (activeVariants.length > 0) {
    const variantNames = Array.from(
      new Set(
        activeVariants
          .map((v) => sanitizeTextValue(v.variantName))
          .filter((v) => v && v.toLowerCase() !== "standard"),
      ),
    );
    if (variantNames.length > 0) {
      lines.push(`Available Variants: ${variantNames.join(", ")}`);
    }

    const attrLines = Array.from(
      new Set(activeVariants.flatMap((v) => sanitizeVariantAttributes(v.attributes))),
    );
    if (attrLines.length > 0) {
      lines.push(`Attributes: ${attrLines.join("; ")}`);
    }
  }

  const cleanSeoTitle = sanitizeTextValue(product.seoTitle);
  const cleanSeoDesc = sanitizeTextValue(product.seoDescription);
  if (cleanSeoTitle && cleanSeoTitle.toLowerCase() !== cleanName.toLowerCase()) {
    lines.push(`Topic: ${cleanSeoTitle}`);
  }
  if (cleanSeoDesc && cleanSeoDesc !== cleanShortDesc && cleanSeoDesc !== cleanDesc) {
    lines.push(`Highlights: ${cleanSeoDesc}`);
  }

  const content = lines.join("\n").trim();
  const contentHash = sha256Hex(content);

  const metadata: Record<string, unknown> = {
    sourceType: "PRODUCT",
    productId: product.id,
    slug: product.slug,
    categoryId: product.category?.id,
    categoryName: cleanCategoryName,
    categorySlug: product.category?.slug,
    featured: Boolean(product.featured),
    variantType: product.variantType || null,
    collections: activeCollections,
  };

  return {
    sourceType: "PRODUCT",
    sourceId: product.id,
    title: cleanName,
    content,
    contentHash,
    metadata,
  };
}
