import { Prisma, PrismaClient, ProductStatus } from "@prisma/client";
import { AppError } from "../../common/errors";
import { formatPgVector } from "./providers/embedding.provider";
import { KeywordQueryPlan } from "./rag.hybrid";
import { KeywordCandidate, PublishedProductSource, SemanticCandidate } from "./rag.types";

export interface ExistingChunkSummary {
  id: string;
  chunkIndex: number;
  contentHash: string | null;
  provider: string | null;
  model: string | null;
  dimensions: number | null;
}

export interface ExistingDocumentWithChunks {
  id: string;
  sourceType: string;
  sourceId: string | null;
  status: string;
  contentHash: string | null;
  chunks: ExistingChunkSummary[];
}

export interface ChunkUpsertInput {
  chunkIndex: number;
  content: string;
  tokenCount: number;
  contentHash: string;
  provider: string;
  model: string;
  dimensions: number;
  embedding: number[];
  metadata: Record<string, unknown>;
}

function asMetadataRecord(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export class RagRepository {
  constructor(private prisma: PrismaClient) {}

  async verifyStorageReady(): Promise<void> {
    const extRows: Array<{ extname: string }> = await this.prisma.$queryRawUnsafe(
      "SELECT extname FROM pg_extension WHERE extname = 'vector'",
    );

    if (!extRows || extRows.length === 0) {
      throw new AppError(
        "pgvector extension is not enabled in the connected PostgreSQL database. Enable `CREATE EXTENSION IF NOT EXISTS vector;` on Supabase before running RAG ingestion.",
        500,
      );
    }

    const tableRows: Array<{ table_name: string }> = await this.prisma.$queryRawUnsafe(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('knowledge_documents', 'knowledge_chunks')",
    );

    const names = new Set(tableRows.map((r) => r.table_name));
    if (!names.has("knowledge_documents") || !names.has("knowledge_chunks")) {
      throw new AppError(
        "RAG tables (knowledge_documents, knowledge_chunks) are missing. Apply the non-destructive Prisma migration first.",
        500,
      );
    }

    const uniqueIndexRows: Array<{ indexname: string }> = await this.prisma.$queryRawUnsafe(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'knowledge_documents' AND indexname = 'knowledge_documents_source_type_source_id_key'",
    );

    if (!uniqueIndexRows || uniqueIndexRows.length === 0) {
      throw new AppError(
        "Partial unique index knowledge_documents_source_type_source_id_key is missing. Run `npx prisma migrate deploy` first.",
        500,
      );
    }
  }

  async findPublishedProducts(
    limit: number,
    productIds?: string[],
  ): Promise<PublishedProductSource[]> {
    return this.prisma.product.findMany({
      where: {
        status: ProductStatus.ACTIVE,
        category: { isActive: true },
        ...(productIds && productIds.length > 0 ? { id: { in: productIds } } : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        name: true,
        nameHi: true,
        slug: true,
        shortDescription: true,
        description: true,
        variantType: true,
        featured: true,
        seoTitle: true,
        seoDescription: true,
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
            description: true,
          },
        },
        collections: {
          select: {
            collection: {
              select: {
                id: true,
                name: true,
                slug: true,
                description: true,
                isActive: true,
              },
            },
          },
        },
        variants: {
          where: { isActive: true },
          select: {
            variantName: true,
            attributes: true,
            isDefault: true,
            isActive: true,
          },
        },
      },
    });
  }

  async findDocumentWithChunks(
    sourceType: string,
    sourceId: string,
  ): Promise<ExistingDocumentWithChunks | null> {
    const doc = await this.prisma.knowledgeDocument.findFirst({
      where: { sourceType, sourceId },
      select: {
        id: true,
        sourceType: true,
        sourceId: true,
        status: true,
        metadata: true,
        chunks: {
          orderBy: { chunkIndex: "asc" },
          select: {
            id: true,
            chunkIndex: true,
            metadata: true,
          },
        },
      },
    });

    if (!doc) return null;

    const docMeta = asMetadataRecord(doc.metadata);

    return {
      id: doc.id,
      sourceType: doc.sourceType,
      sourceId: doc.sourceId,
      status: doc.status,
      contentHash: typeof docMeta.contentHash === "string" ? docMeta.contentHash : null,
      chunks: doc.chunks.map((c) => {
        const chunkMeta = asMetadataRecord(c.metadata);
        return {
          id: c.id,
          chunkIndex: c.chunkIndex,
          contentHash: typeof chunkMeta.contentHash === "string" ? chunkMeta.contentHash : null,
          provider: typeof chunkMeta.provider === "string" ? chunkMeta.provider : null,
          model: typeof chunkMeta.model === "string" ? chunkMeta.model : null,
          dimensions: typeof chunkMeta.dimensions === "number" ? chunkMeta.dimensions : null,
        };
      }),
    };
  }

  async saveDocumentAndChunks(params: {
    sourceType: string;
    sourceId: string;
    title: string;
    language?: string;
    content: string;
    metadata: Record<string, unknown>;
    totalChunkCount: number;
    chunksToUpsert: ChunkUpsertInput[];
  }): Promise<{ documentId: string; created: boolean }> {
    if (params.totalChunkCount <= 0) {
      throw new AppError("Cannot publish knowledge document with zero chunks", 400);
    }

    return this.prisma.$transaction(async (tx) => {
      const docMetadataJson = JSON.stringify(params.metadata);
      const language = params.language || "en";

      // Atomic upsert targeting the partial unique index (source_type, source_id) WHERE source_id IS NOT NULL.
      // Starts as 'draft' and is promoted to 'published' only after all chunk embeddings are stored.
      const upsertedDocs = await tx.$queryRaw<Array<{ id: string; inserted: boolean }>>(
        Prisma.sql`
          INSERT INTO "knowledge_documents" (
            "id",
            "title",
            "source_type",
            "source_id",
            "language",
            "content",
            "status",
            "metadata",
            "created_at",
            "updated_at"
          )
          VALUES (
            gen_random_uuid(),
            ${params.title},
            ${params.sourceType},
            ${params.sourceId},
            ${language},
            ${params.content},
            'draft',
            CAST(${docMetadataJson} AS jsonb),
            NOW(),
            NOW()
          )
          ON CONFLICT ("source_type", "source_id") WHERE "source_id" IS NOT NULL
          DO UPDATE SET
            "title" = EXCLUDED."title",
            "language" = EXCLUDED."language",
            "content" = EXCLUDED."content",
            "status" = 'draft',
            "metadata" = EXCLUDED."metadata",
            "updated_at" = NOW()
          RETURNING "id"::text AS "id", ("xmax" = 0) AS "inserted"
        `,
      );

      const doc = upsertedDocs[0];
      if (!doc) {
        throw new AppError("Failed to upsert knowledge_documents row", 500);
      }

      for (const chunk of params.chunksToUpsert) {
        const vectorLiteral = formatPgVector(chunk.embedding, chunk.dimensions);
        const chunkMetadataJson = JSON.stringify({
          ...chunk.metadata,
          contentHash: chunk.contentHash,
          provider: chunk.provider,
          model: chunk.model,
          dimensions: chunk.dimensions,
        });

        await tx.$executeRaw(
          Prisma.sql`
            INSERT INTO "knowledge_chunks" (
              "id",
              "document_id",
              "chunk_index",
              "content",
              "embedding",
              "token_count",
              "metadata",
              "created_at"
            )
            VALUES (
              gen_random_uuid(),
              CAST(${doc.id} AS uuid),
              ${chunk.chunkIndex},
              ${chunk.content},
              CAST(${vectorLiteral} AS vector),
              ${chunk.tokenCount},
              CAST(${chunkMetadataJson} AS jsonb),
              NOW()
            )
            ON CONFLICT ("document_id", "chunk_index")
            DO UPDATE SET
              "content" = EXCLUDED."content",
              "embedding" = EXCLUDED."embedding",
              "token_count" = EXCLUDED."token_count",
              "metadata" = EXCLUDED."metadata"
          `,
        );
      }

      await tx.$executeRaw(
        Prisma.sql`
          DELETE FROM "knowledge_chunks"
          WHERE "document_id" = CAST(${doc.id} AS uuid)
            AND "chunk_index" >= ${params.totalChunkCount}
        `,
      );

      const embeddedChunkCountRows = await tx.$queryRaw<Array<{ count: number }>>(
        Prisma.sql`
          SELECT COUNT(*)::int AS "count"
          FROM "knowledge_chunks"
          WHERE "document_id" = CAST(${doc.id} AS uuid)
            AND "embedding" IS NOT NULL
        `,
      );

      const embeddedCount = embeddedChunkCountRows[0]?.count ?? 0;
      if (embeddedCount !== params.totalChunkCount) {
        throw new AppError(
          `Expected ${params.totalChunkCount} embedded chunks before publishing document ${doc.id}, found ${embeddedCount}`,
          500,
        );
      }

      // Promote to 'published' only after verifying all embeddings are persisted.
      await tx.$executeRaw(
        Prisma.sql`
          UPDATE "knowledge_documents"
          SET "status" = 'published', "updated_at" = NOW()
          WHERE "id" = CAST(${doc.id} AS uuid)
        `,
      );

      return { documentId: doc.id, created: Boolean(doc.inserted) };
    });
  }

  async searchSimilarChunks(params: {
    queryVector: number[];
    dimensions: number;
    topK: number;
    minScore: number;
    categoryId?: string;
  }): Promise<SemanticCandidate[]> {
    const vectorLiteral = formatPgVector(params.queryVector, params.dimensions);

    const categoryFilter = params.categoryId
      ? Prisma.sql`AND p."category_id" = CAST(${params.categoryId} AS uuid)`
      : Prisma.empty;

    const rows = await this.prisma.$queryRaw<
      Array<{
        productId: string;
        documentId: string;
        chunkId: string;
        chunkIndex: number;
        chunkContent: string;
        similarity: number;
      }>
    >(Prisma.sql`
      WITH ranked_chunks AS (
        SELECT
          p."id"::text AS "productId",
          kd."id"::text AS "documentId",
          kc."id"::text AS "chunkId",
          kc."chunk_index" AS "chunkIndex",
          kc."content" AS "chunkContent",
          (1 - (kc."embedding" <=> CAST(${vectorLiteral} AS vector)))::float8 AS "similarity",
          ROW_NUMBER() OVER (
            PARTITION BY p."id"
            ORDER BY kc."embedding" <=> CAST(${vectorLiteral} AS vector) ASC
          ) AS "productRank"
        FROM "knowledge_chunks" kc
        INNER JOIN "knowledge_documents" kd ON kd."id" = kc."document_id"
        INNER JOIN "products" p ON kd."source_type" = 'PRODUCT' AND kd."source_id" = p."id"::text
        INNER JOIN "categories" c ON c."id" = p."category_id"
        WHERE kd."status" = 'published'
          AND p."status" = 'ACTIVE'
          AND c."is_active" = true
          AND kc."embedding" IS NOT NULL
          AND COALESCE((kc."metadata"->>'dimensions')::int, ${params.dimensions}) = ${params.dimensions}
          ${categoryFilter}
          AND (1 - (kc."embedding" <=> CAST(${vectorLiteral} AS vector))) >= ${params.minScore}
      )
      SELECT
        "productId",
        "documentId",
        "chunkId",
        "chunkIndex",
        "chunkContent",
        "similarity"
      FROM ranked_chunks
      WHERE "productRank" = 1
      ORDER BY "similarity" DESC
      LIMIT ${params.topK}
    `);

    return rows.map((row) => ({
      productId: row.productId,
      documentId: row.documentId,
      chunkId: row.chunkId,
      chunkIndex: Number(row.chunkIndex),
      similarity: Number(Number(row.similarity).toFixed(6)),
      chunkContent: row.chunkContent,
    }));
  }

  async keywordSearchProducts(params: {
    plan: KeywordQueryPlan;
    limit: number;
    categoryId?: string;
  }): Promise<KeywordCandidate[]> {
    const { plan } = params;
    if (!plan.trimmedQuery || (plan.groupQueries.length === 0 && !plan.looksLikeSku)) {
      return [];
    }

    const categoryFilter = params.categoryId
      ? Prisma.sql`AND p."category_id" = CAST(${params.categoryId} AS uuid)`
      : Prisma.empty;

    const hasFtsTerms = plan.groupQueries.length > 0;
    const combinedOrQuery = hasFtsTerms ? plan.combinedOrQuery : "";
    const groupCount = Math.max(plan.groupQueries.length, 1);

    const rows = await this.prisma.$queryRaw<
      Array<{
        productId: string;
        documentId: string | null;
        chunkId: string | null;
        keywordScore: number;
        matchedGroups: number;
        exactNameMatch: boolean;
        exactSkuMatch: boolean;
        matchedContent: string;
      }>
    >(Prisma.sql`
      WITH candidate_ids AS (
        SELECT p."id"
        FROM "products" p
        WHERE p."status" = 'ACTIVE'
          AND (
            LOWER(p."name") = LOWER(${plan.trimmedQuery})
            OR (p."name_hi" IS NOT NULL AND LOWER(p."name_hi") = LOWER(${plan.trimmedQuery}))
            OR (
              ${hasFtsTerms}
              AND (
                to_tsvector('simple', coalesce(p."name", '') || ' ' || coalesce(p."name_hi", '') || ' ' || coalesce(p."short_description", '') || ' ' || coalesce(p."description", '')) @@ to_tsquery('simple', ${combinedOrQuery})
                OR to_tsvector('english', coalesce(p."name", '') || ' ' || coalesce(p."short_description", '') || ' ' || coalesce(p."description", '')) @@ to_tsquery('english', ${combinedOrQuery})
              )
            )
          )
        UNION
        SELECT p."id"
        FROM "products" p
        INNER JOIN "categories" c ON c."id" = p."category_id"
        WHERE p."status" = 'ACTIVE'
          AND c."is_active" = true
          AND ${hasFtsTerms}
          AND to_tsvector('simple', coalesce(c."name", '')) @@ to_tsquery('simple', ${combinedOrQuery})
        UNION
        SELECT pv."product_id" AS "id"
        FROM "product_variants" pv
        WHERE pv."is_active" = true
          AND (
            LOWER(pv."sku") = LOWER(${plan.trimmedQuery})
            OR (
              ${hasFtsTerms}
              AND to_tsvector('simple', coalesce(pv."sku", '') || ' ' || coalesce(pv."variant_name", '')) @@ to_tsquery('simple', ${combinedOrQuery})
            )
          )
        UNION
        SELECT kd."source_id"::uuid AS "id"
        FROM "knowledge_chunks" kc
        INNER JOIN "knowledge_documents" kd ON kd."id" = kc."document_id"
        WHERE kd."source_type" = 'PRODUCT'
          AND kd."status" = 'published'
          AND kd."source_id" IS NOT NULL
          AND ${hasFtsTerms}
          AND (
            to_tsvector('simple', kc."content") @@ to_tsquery('simple', ${combinedOrQuery})
            OR to_tsvector('english', kc."content") @@ to_tsquery('english', ${combinedOrQuery})
          )
      ),
      product_docs AS (
        SELECT
          p."id"::text AS "productId",
          MAX(kd."id"::text) AS "documentId",
          (
            SELECT kc2."id"::text
            FROM "knowledge_chunks" kc2
            WHERE kc2."document_id"::text = MAX(kd."id"::text)
            ORDER BY kc2."chunk_index" ASC
            LIMIT 1
          ) AS "chunkId",
          p."name" AS "name",
          COALESCE(p."name_hi", '') AS "nameHi",
          c."name" AS "categoryName",
          COALESCE(p."short_description", '') AS "shortDescription",
          COALESCE(p."description", '') AS "description",
          COALESCE(
            string_agg(DISTINCT (pv."sku" || ' ' || pv."variant_name"), ' '),
            ''
          ) AS "variantText",
          COALESCE(
            string_agg(
              DISTINCT (
                SELECT string_agg(kv."key" || ' ' || kv."value", ' ')
                FROM jsonb_each_text(COALESCE(pv."attributes", '{}'::jsonb)) AS kv("key", "value")
                WHERE kv."key" !~* 'price|cost|mrp|stock|inventory|qty|quantity|margin|discount|tax|gst|pan|email|phone|mobile|secret|password|token|sku|barcode|needspricing'
                  AND kv."value" !~* '(₹|\\minr\\s*[0-9]|\\mrs\\.?\\s*[0-9])'
              ),
              ' '
            ),
            ''
          ) AS "safeAttrText",
          COALESCE(string_agg(DISTINCT kc."content", E'\n'), '') AS "chunkText",
          (
            LOWER(p."name") = LOWER(${plan.trimmedQuery})
            OR (p."name_hi" IS NOT NULL AND LOWER(p."name_hi") = LOWER(${plan.trimmedQuery}))
          ) AS "exactNameMatch",
          BOOL_OR(LOWER(COALESCE(pv."sku", '')) = LOWER(${plan.trimmedQuery})) AS "exactSkuMatch"
        FROM "products" p
        INNER JOIN candidate_ids cid ON cid."id" = p."id"
        INNER JOIN "categories" c ON c."id" = p."category_id"
        LEFT JOIN "product_variants" pv ON pv."product_id" = p."id" AND pv."is_active" = true
        LEFT JOIN "knowledge_documents" kd ON kd."source_type" = 'PRODUCT' AND kd."source_id" = p."id"::text AND kd."status" = 'published'
        LEFT JOIN "knowledge_chunks" kc ON kc."document_id" = kd."id"
        WHERE p."status" = 'ACTIVE'
          AND c."is_active" = true
          ${categoryFilter}
        GROUP BY p."id", p."name", p."name_hi", c."name", p."short_description", p."description"
      ),
      scored AS (
        SELECT
          pd.*,
          (
            setweight(to_tsvector('simple', pd."name" || ' ' || pd."nameHi"), 'A') ||
            setweight(to_tsvector('simple', pd."categoryName" || ' ' || pd."variantText"), 'B') ||
            setweight(to_tsvector('simple', pd."shortDescription" || ' ' || pd."description" || ' ' || pd."safeAttrText" || ' ' || pd."chunkText"), 'C')
          ) AS "vecSimple",
          (
            setweight(to_tsvector('english', pd."name"), 'A') ||
            setweight(to_tsvector('english', pd."categoryName" || ' ' || pd."variantText"), 'B') ||
            setweight(to_tsvector('english', pd."shortDescription" || ' ' || pd."description" || ' ' || pd."safeAttrText" || ' ' || pd."chunkText"), 'C')
          ) AS "vecEnglish"
        FROM product_docs pd
      ),
      filtered AS (
        SELECT
          s."productId",
          s."documentId",
          s."chunkId",
          s."exactNameMatch",
          s."exactSkuMatch",
          CASE
            WHEN NULLIF(s."chunkText", '') IS NOT NULL THEN LEFT(s."chunkText", 600)
            ELSE TRIM(
              'Product: ' || s."name" ||
              E'\nCategory: ' || s."categoryName" ||
              CASE WHEN s."shortDescription" <> '' THEN E'\nSummary: ' || s."shortDescription" ELSE '' END
            )
          END AS "matchedContent",
          CASE
            WHEN ${hasFtsTerms} THEN (
              SELECT COUNT(*)::int
              FROM unnest(${plan.groupQueries}::text[]) AS gq
              WHERE s."vecSimple" @@ to_tsquery('simple', gq)
                 OR s."vecEnglish" @@ to_tsquery('english', gq)
            )
            ELSE 0
          END AS "matchedGroups",
          CASE
            WHEN ${hasFtsTerms} THEN (
              ts_rank_cd(s."vecSimple", to_tsquery('simple', ${combinedOrQuery})) +
              ts_rank_cd(s."vecEnglish", to_tsquery('english', ${combinedOrQuery}))
            )::float8
            ELSE 0::float8
          END AS "rawTsRank"
        FROM scored s
        WHERE s."exactSkuMatch" = true
           OR s."exactNameMatch" = true
           OR (
             ${hasFtsTerms}
             AND (
               s."vecSimple" @@ to_tsquery('simple', ${combinedOrQuery})
               OR s."vecEnglish" @@ to_tsquery('english', ${combinedOrQuery})
             )
           )
      )
      SELECT
        "productId",
        "documentId",
        "chunkId",
        "exactNameMatch",
        "exactSkuMatch",
        "matchedContent",
        "matchedGroups",
        (
          (CASE WHEN "exactSkuMatch" THEN 10.0 ELSE 0.0 END) +
          (CASE WHEN "exactNameMatch" THEN 5.0 ELSE 0.0 END) +
          ("matchedGroups"::float8 / ${groupCount}::float8) +
          "rawTsRank"
        )::float8 AS "keywordScore"
      FROM filtered
      WHERE "exactSkuMatch" = true
         OR (
           ${!plan.looksLikeSku}
           AND (
             "exactNameMatch" = true
             OR "matchedGroups" >= ${plan.minMatchedGroups}
           )
         )
      ORDER BY
        "exactSkuMatch" DESC,
        "exactNameMatch" DESC,
        "matchedGroups" DESC,
        "keywordScore" DESC
      LIMIT ${params.limit}
    `);

    return rows.map((row) => ({
      productId: row.productId,
      documentId: row.documentId,
      chunkId: row.chunkId,
      keywordScore: Number(Number(row.keywordScore).toFixed(6)),
      matchedGroups: Number(row.matchedGroups),
      totalGroups: plan.groupQueries.length,
      exactNameMatch: Boolean(row.exactNameMatch),
      exactSkuMatch: Boolean(row.exactSkuMatch),
      matchedContent: row.matchedContent,
    }));
  }

  async getStatusCounts(): Promise<{
    documentsCount: number;
    publishedDocumentsCount: number;
    chunksCount: number;
    activePublishedProducts: number;
  }> {
    const [documentsCount, publishedDocumentsCount, chunksCount, activePublishedProducts] =
      await this.prisma.$transaction([
        this.prisma.knowledgeDocument.count(),
        this.prisma.knowledgeDocument.count({ where: { status: "published" } }),
        this.prisma.knowledgeChunk.count(),
        this.prisma.product.count({
          where: { status: ProductStatus.ACTIVE, category: { isActive: true } },
        }),
      ]);

    return {
      documentsCount,
      publishedDocumentsCount,
      chunksCount,
      activePublishedProducts,
    };
  }
}
