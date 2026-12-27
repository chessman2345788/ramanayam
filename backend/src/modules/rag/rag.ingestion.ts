import { AppError } from "../../common/errors";
import logger from "../../components/logger";
import { EmbeddingProvider } from "./providers/embedding.provider";
import { chunkText } from "./rag.chunking";
import { serializeProductForKnowledge } from "./rag.serializer";
import { ChunkUpsertInput, ExistingChunkSummary, RagRepository } from "./rag.repository";
import { IngestProductsOptions, IngestProductsResult } from "./rag.types";

const DEFAULT_PILOT_MAX_PRODUCTS = 10;

export function getPilotMaxProducts(): number {
  const parsed = Number(process.env.RAG_PILOT_MAX_PRODUCTS ?? DEFAULT_PILOT_MAX_PRODUCTS);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return DEFAULT_PILOT_MAX_PRODUCTS;
  }
  return parsed;
}

function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

export class RagIngestionService {
  constructor(
    private repository: RagRepository,
    private provider: EmbeddingProvider,
  ) {}

  async verifyPrerequisites(): Promise<{
    provider: string;
    model: string;
    dimensions: number;
  }> {
    await this.repository.verifyStorageReady();
    const probe = await this.provider.verifyConnectivity();
    logger.info("RAG prerequisites verified", probe);
    return {
      provider: probe.provider,
      model: probe.model,
      dimensions: probe.dimensions,
    };
  }

  async ingestPublishedProducts(
    options: IngestProductsOptions = {},
  ): Promise<IngestProductsResult> {
    const maxPilot = getPilotMaxProducts();
    const requestedLimit = options.limit ?? maxPilot;

    if (!Number.isInteger(requestedLimit) || requestedLimit <= 0) {
      throw new AppError("Ingestion limit must be a positive integer", 400);
    }

    if (requestedLimit > maxPilot) {
      throw new AppError(
        `Ingestion limit (${requestedLimit}) exceeds configured pilot maximum (${maxPilot}). Full catalogue indexing is disabled.`,
        400,
      );
    }

    await this.verifyPrerequisites();

    const products = await this.repository.findPublishedProducts(
      requestedLimit,
      options.productIds,
    );

    const result: IngestProductsResult = {
      provider: this.provider.providerName,
      model: this.provider.modelName,
      dimensions: this.provider.dimensions,
      requestedLimit,
      fetchedProducts: products.length,
      processedDocuments: 0,
      createdDocuments: 0,
      updatedDocuments: 0,
      skippedDocuments: 0,
      generatedChunks: 0,
      reusedChunks: 0,
      failedProducts: 0,
      failures: [],
    };

    for (const product of products) {
      try {
        const serialized = serializeProductForKnowledge(product);
        if (!serialized.content) {
          throw new AppError(
            `Serialized knowledge content is empty for product ${product.id}`,
            422,
          );
        }

        const chunks = chunkText(serialized.content, {
          chunkSize: options.chunkSize,
          chunkOverlap: options.chunkOverlap,
        });

        if (chunks.length === 0) {
          throw new AppError(`Chunking produced 0 chunks for product ${product.id}`, 422);
        }

        const existingDoc = await this.repository.findDocumentWithChunks(
          serialized.sourceType,
          serialized.sourceId,
        );

        const existingByIndex = new Map<number, ExistingChunkSummary>(
          (existingDoc?.chunks || []).map((c) => [c.chunkIndex, c]),
        );

        const isChunkCurrent = (chunkIndex: number, chunkHash: string): boolean => {
          if (options.force) return false;
          const existing = existingByIndex.get(chunkIndex);
          if (!existing) return false;
          return (
            existing.contentHash === chunkHash &&
            existing.provider === this.provider.providerName &&
            existing.model === this.provider.modelName &&
            existing.dimensions === this.provider.dimensions
          );
        };

        const allChunksCurrent =
          !options.force &&
          existingDoc !== null &&
          existingDoc.status === "published" &&
          existingDoc.contentHash === serialized.contentHash &&
          existingDoc.chunks.length === chunks.length &&
          chunks.every((c) => isChunkCurrent(c.chunkIndex, c.contentHash));

        if (allChunksCurrent) {
          result.skippedDocuments += 1;
          result.reusedChunks += chunks.length;
          continue;
        }

        const chunksNeedingEmbedding = chunks.filter(
          (c) => !isChunkCurrent(c.chunkIndex, c.contentHash),
        );

        let vectors: number[][] = [];
        if (chunksNeedingEmbedding.length > 0) {
          vectors = await this.provider.embedBatch(
            chunksNeedingEmbedding.map((c) => c.content),
            "RETRIEVAL_DOCUMENT",
          );
        }

        const chunksToUpsert: ChunkUpsertInput[] = chunksNeedingEmbedding.map((chunk, idx) => ({
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
          tokenCount: estimateTokenCount(chunk.content),
          contentHash: chunk.contentHash,
          provider: this.provider.providerName,
          model: this.provider.modelName,
          dimensions: this.provider.dimensions,
          embedding: vectors[idx],
          metadata: {
            ...serialized.metadata,
            chunkIndex: chunk.chunkIndex,
            totalChunks: chunks.length,
          },
        }));

        const documentMetadata: Record<string, unknown> = {
          ...serialized.metadata,
          contentHash: serialized.contentHash,
          provider: this.provider.providerName,
          model: this.provider.modelName,
          dimensions: this.provider.dimensions,
          chunkCount: chunks.length,
        };

        const saved = await this.repository.saveDocumentAndChunks({
          sourceType: serialized.sourceType,
          sourceId: serialized.sourceId,
          title: serialized.title,
          language: "en",
          content: serialized.content,
          metadata: documentMetadata,
          totalChunkCount: chunks.length,
          chunksToUpsert,
        });

        result.processedDocuments += 1;
        if (saved.created) {
          result.createdDocuments += 1;
        } else {
          result.updatedDocuments += 1;
        }
        result.generatedChunks += chunksToUpsert.length;
        result.reusedChunks += chunks.length - chunksToUpsert.length;
      } catch (err: unknown) {
        result.failedProducts += 1;
        const message = err instanceof Error ? err.message : "Unknown ingestion error";
        result.failures.push({
          productId: product.id,
          slug: product.slug,
          error: message,
        });
        logger.error("RAG product ingestion failed", {
          productId: product.id,
          slug: product.slug,
          error: message,
        });
      }
    }

    return result;
  }
}
