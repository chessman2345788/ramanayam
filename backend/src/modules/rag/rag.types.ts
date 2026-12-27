export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export type RetrievalMode = "hybrid" | "semantic" | "keyword";
export type RetrievalMethod = "semantic" | "keyword" | "both";

export interface TextChunk {
  chunkIndex: number;
  content: string;
  contentHash: string;
}

export interface ChunkingOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

export interface PublishedProductVariantSource {
  variantName: string;
  attributes: unknown;
  isDefault: boolean;
  isActive: boolean;
}

export interface PublishedProductSource {
  id: string;
  name: string;
  nameHi: string | null;
  slug: string;
  shortDescription: string | null;
  description: string | null;
  variantType: string | null;
  featured: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  category: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
  };
  collections: Array<{
    collection: {
      id: string;
      name: string;
      slug: string;
      description: string | null;
      isActive: boolean;
    };
  }>;
  variants: PublishedProductVariantSource[];
}

export interface SerializedKnowledgeDocument {
  sourceType: "PRODUCT";
  sourceId: string;
  title: string;
  content: string;
  contentHash: string;
  metadata: Record<string, unknown>;
}

export interface IngestProductsOptions {
  limit?: number;
  force?: boolean;
  productIds?: string[];
  chunkSize?: number;
  chunkOverlap?: number;
}

export interface IngestProductFailure {
  productId: string;
  slug: string;
  error: string;
}

export interface IngestProductsResult {
  provider: string;
  model: string;
  dimensions: number;
  requestedLimit: number;
  fetchedProducts: number;
  processedDocuments: number;
  createdDocuments: number;
  updatedDocuments: number;
  skippedDocuments: number;
  generatedChunks: number;
  reusedChunks: number;
  failedProducts: number;
  failures: IngestProductFailure[];
}

export interface SemanticCandidate {
  productId: string;
  documentId: string;
  chunkId: string;
  chunkIndex: number;
  similarity: number;
  chunkContent: string;
}

export interface KeywordCandidate {
  productId: string;
  documentId: string | null;
  chunkId: string | null;
  keywordScore: number;
  matchedGroups: number;
  totalGroups: number;
  exactNameMatch: boolean;
  exactSkuMatch: boolean;
  matchedContent: string;
}

export interface HybridSearchOptions {
  query: string;
  mode?: RetrievalMode;
  topK?: number;
  minScore?: number;
  categoryId?: string;
  semanticCandidates?: number;
  keywordCandidates?: number;
  rrfK?: number;
  semanticWeight?: number;
  keywordWeight?: number;
}

export interface EnrichedPublicProduct {
  id: string;
  name: string;
  nameHi: string | null;
  slug: string;
  shortDescription: string | null;
  featured: boolean;
  price: number | null;
  compareAtPrice: number | null;
  inStock: boolean;
  primaryImage: string | null;
  category: {
    id: string;
    name: string;
    slug: string;
  };
  url: string;
}

export interface HybridSearchMatch {
  productId: string;
  documentId: string | null;
  chunkId: string | null;
  retrievalMethod: RetrievalMethod;
  matchedContent: string;
  scores: {
    rrfScore: number;
    semanticSimilarity: number | null;
    semanticRank: number | null;
    keywordRankScore: number | null;
    keywordRank: number | null;
    exactNameMatch: boolean;
    exactSkuMatch: boolean;
  };
  product: EnrichedPublicProduct;
}

export interface RagStatusResult {
  provider: string;
  model: string;
  dimensions: number;
  pilotMaxProducts: number;
  documentsCount: number;
  publishedDocumentsCount: number;
  chunksCount: number;
  activePublishedProducts: number;
}

export interface ChatRequestOptions {
  message: string;
  topK?: number;
  categoryId?: string;
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
}

export interface ChatProductReference {
  id: string;
  name: string;
  price: number | null;
  inStock: boolean;
  primaryImage: string | null;
  url: string;
  category: {
    id: string;
    name: string;
    slug: string;
  };
}

export interface ChatSourceReference {
  productId: string;
  documentId: string | null;
  chunkId: string | null;
  retrievalMethod: RetrievalMethod;
  matchedContent: string;
  scores: HybridSearchMatch["scores"];
}

export interface ChatResponseResult {
  answer: string;
  products: ChatProductReference[];
  sources: ChatSourceReference[];
  meta: {
    model: string;
    timingMs: number;
    usage: {
      promptTokens: number;
      candidatesTokens: number;
      totalTokens: number;
    };
  };
}
