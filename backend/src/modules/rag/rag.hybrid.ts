import { KeywordCandidate, RetrievalMethod, SemanticCandidate } from "./rag.types";

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "do",
  "does",
  "did",
  "can",
  "could",
  "would",
  "should",
  "for",
  "and",
  "or",
  "of",
  "in",
  "on",
  "at",
  "to",
  "from",
  "with",
  "by",
  "about",
  "me",
  "my",
  "you",
  "your",
  "i",
  "we",
  "what",
  "which",
  "where",
  "when",
  "who",
  "how",
  "please",
  "show",
  "find",
  "buy",
  "want",
  "need",
  "give",
  "tell",
  "today",
  "tomorrow",
  "ka",
  "ki",
  "ke",
  "ko",
  "mein",
  "mujhe",
  "liye",
  "chahiye",
  "chahie",
  "hai",
  "hain",
  "kya",
  "batao",
  "dikhao",
  "के",
  "लिए",
  "चाहिए",
  "मुझे",
  "है",
  "हैं",
  "क्या",
]);

const TRANSLITERATION_SYNONYMS: Record<string, string[]> = {
  puja: ["puja", "pooja", "पूजा"],
  pooja: ["pooja", "puja", "पूजा"],
  पूजा: ["पूजा", "pooja", "puja"],
  aarti: ["aarti", "arti", "आरती"],
  arti: ["arti", "aarti", "आरती"],
  आरती: ["आरती", "aarti", "arti"],
  diya: ["diya", "deepak", "दिया", "दीपक"],
  deepak: ["deepak", "diya", "दीपक", "दिया"],
  दिया: ["दिया", "diya", "deepak"],
  दीपक: ["दीपक", "deepak", "diya"],
  thali: ["thali", "thaali", "थाली"],
  thaali: ["thaali", "thali", "थाली"],
  थाली: ["थाली", "thali"],
  mandir: ["mandir", "temple", "मंदिर"],
  temple: ["temple", "mandir", "मंदिर"],
  मंदिर: ["मंदिर", "mandir", "temple"],
  murti: ["murti", "idol", "मूर्ति"],
  idol: ["idol", "murti", "मूर्ति"],
  मूर्ति: ["मूर्ति", "murti", "idol"],
  agarbatti: ["agarbatti", "incense", "अगरबत्ती"],
  incense: ["incense", "agarbatti"],
  dhoop: ["dhoop", "dhup", "धूप"],
  dhup: ["dhup", "dhoop"],
  rudraksha: ["rudraksha", "rudraksh", "रुद्राक्ष"],
  rudraksh: ["rudraksh", "rudraksha"],
  रुद्राक्ष: ["रुद्राक्ष", "rudraksha"],
  batti: ["batti", "wick"],
  wick: ["wick", "batti"],
  sphatik: ["sphatik", "crystal"],
  crystal: ["crystal", "sphatik"],
  akshat: ["akshat", "rice", "अक्षत"],
  ghanti: ["ghanti", "bell", "घंटी"],
  bell: ["bell", "ghanti"],
  mala: ["mala", "माला"],
  माला: ["माला", "mala"],
};

export interface KeywordQueryPlan {
  trimmedQuery: string;
  groupQueries: string[];
  combinedOrQuery: string;
  minMatchedGroups: number;
  looksLikeSku: boolean;
}

function sanitizeTsToken(token: string): string {
  return token.replace(/[^\p{L}\p{M}\p{N}_]/gu, "").toLowerCase();
}

export function buildKeywordQueryPlan(rawQuery: string): KeywordQueryPlan {
  const trimmedQuery = rawQuery
    .normalize("NFC")
    .trim()
    .replace(/[.,!?]+$/g, "")
    .trim();
  const looksLikeSku = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+$/.test(trimmedQuery);

  const rawWords = trimmedQuery
    .split(/[\s,.;:!?/\\()[\]{}"']+/)
    .map((w) => w.trim())
    .filter(Boolean);

  const tokenGroups: string[][] = [];
  const seenGroupKeys = new Set<string>();

  for (const rawWord of rawWords) {
    // If the word is hyphenated (e.g. RAM-DIYA-004), include its sub-tokens so PostgreSQL simple/english tsvectors match.
    const subParts = rawWord.includes("-") ? rawWord.split("-").filter(Boolean) : [rawWord];

    for (const part of subParts) {
      const clean = sanitizeTsToken(part);
      if (!clean || clean.length < 2) continue;
      if (!looksLikeSku && STOPWORDS.has(clean)) continue;

      const synonyms = TRANSLITERATION_SYNONYMS[clean] || [clean];
      const safeTerms = Array.from(
        new Set(synonyms.map(sanitizeTsToken).filter((t) => t.length >= 2)),
      );
      if (safeTerms.length === 0) continue;

      const groupKey = [...safeTerms].sort().join("|");
      if (seenGroupKeys.has(groupKey)) continue;
      seenGroupKeys.add(groupKey);
      tokenGroups.push(safeTerms);
    }
  }

  const groupQueries = tokenGroups.map((terms) =>
    terms.length === 1 ? terms[0] : `(${terms.join(" | ")})`,
  );

  const combinedOrQuery = groupQueries.join(" | ");
  const minMatchedGroups =
    groupQueries.length <= 2 ? groupQueries.length : Math.ceil(groupQueries.length * 0.5);

  return {
    trimmedQuery,
    groupQueries,
    combinedOrQuery,
    minMatchedGroups,
    looksLikeSku,
  };
}

export interface RrfFusionOptions {
  topK: number;
  rrfK?: number;
  semanticWeight?: number;
  keywordWeight?: number;
  exactNameBoost?: number;
  exactSkuBoost?: number;
}

export interface FusedCandidate {
  productId: string;
  documentId: string | null;
  chunkId: string | null;
  retrievalMethod: RetrievalMethod;
  matchedContent: string;
  rrfScore: number;
  semanticSimilarity: number | null;
  semanticRank: number | null;
  keywordRankScore: number | null;
  keywordRank: number | null;
  exactNameMatch: boolean;
  exactSkuMatch: boolean;
}

/**
 * Combines ranked semantic and keyword candidates using Reciprocal Rank Fusion (RRF)
 * without blending incompatible raw similarity and ts_rank scales, while prioritizing
 * exact product name and SKU matches.
 */
export function fuseHybridCandidates(
  semanticList: SemanticCandidate[],
  keywordList: KeywordCandidate[],
  options: RrfFusionOptions,
): FusedCandidate[] {
  const rrfK = options.rrfK ?? 60;
  const semanticWeight = options.semanticWeight ?? 1.0;
  const keywordWeight = options.keywordWeight ?? 1.0;
  const exactNameBoost = options.exactNameBoost ?? 0.05;
  const exactSkuBoost = options.exactSkuBoost ?? 0.08;

  const map = new Map<
    string,
    {
      semantic?: SemanticCandidate;
      semanticRank: number | null;
      keyword?: KeywordCandidate;
      keywordRank: number | null;
    }
  >();

  semanticList.forEach((item, idx) => {
    const existing = map.get(item.productId);
    if (!existing) {
      map.set(item.productId, {
        semantic: item,
        semanticRank: idx + 1,
        keywordRank: null,
      });
    }
  });

  keywordList.forEach((item, idx) => {
    const existing = map.get(item.productId);
    if (existing) {
      if (!existing.keyword) {
        existing.keyword = item;
        existing.keywordRank = idx + 1;
      }
    } else {
      map.set(item.productId, {
        semanticRank: null,
        keyword: item,
        keywordRank: idx + 1,
      });
    }
  });

  const fused: FusedCandidate[] = [];

  for (const [productId, entry] of map.entries()) {
    const sRank = entry.semanticRank;
    const kRank = entry.keywordRank;
    const exactNameMatch = Boolean(entry.keyword?.exactNameMatch);
    const exactSkuMatch = Boolean(entry.keyword?.exactSkuMatch);

    const rrfScore =
      (sRank !== null ? semanticWeight / (rrfK + sRank) : 0) +
      (kRank !== null ? keywordWeight / (rrfK + kRank) : 0) +
      (exactNameMatch ? exactNameBoost : 0) +
      (exactSkuMatch ? exactSkuBoost : 0);

    const retrievalMethod: RetrievalMethod =
      sRank !== null && kRank !== null ? "both" : sRank !== null ? "semantic" : "keyword";

    const matchedContent = entry.semantic?.chunkContent || entry.keyword?.matchedContent || "";

    fused.push({
      productId,
      documentId: entry.semantic?.documentId || entry.keyword?.documentId || null,
      chunkId: entry.semantic?.chunkId || entry.keyword?.chunkId || null,
      retrievalMethod,
      matchedContent,
      rrfScore: Number(rrfScore.toFixed(6)),
      semanticSimilarity: entry.semantic ? entry.semantic.similarity : null,
      semanticRank: sRank,
      keywordRankScore: entry.keyword ? entry.keyword.keywordScore : null,
      keywordRank: kRank,
      exactNameMatch,
      exactSkuMatch,
    });
  }

  fused.sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
    if (a.exactSkuMatch !== b.exactSkuMatch) return a.exactSkuMatch ? -1 : 1;
    if (a.exactNameMatch !== b.exactNameMatch) return a.exactNameMatch ? -1 : 1;
    return (b.semanticSimilarity ?? 0) - (a.semanticSimilarity ?? 0);
  });

  return fused.slice(0, options.topK);
}
