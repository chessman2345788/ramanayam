-- Non-destructive, idempotent migration aligned with Supabase RAG schema (pgvector 1536-dim)
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS "knowledge_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en',
    "content" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "knowledge_documents_status_check" CHECK ("status" = ANY (ARRAY['draft'::text, 'published'::text, 'archived'::text]))
);

CREATE TABLE IF NOT EXISTS "knowledge_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "document_id" UUID NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "embedding" vector(1536),
    "token_count" INTEGER,
    "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_knowledge_documents_source"
    ON "knowledge_documents"("source_type");

CREATE INDEX IF NOT EXISTS "idx_knowledge_documents_status"
    ON "knowledge_documents"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_documents_source_type_source_id_key"
    ON "knowledge_documents"("source_type", "source_id")
    WHERE "source_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_knowledge_chunks_document"
    ON "knowledge_chunks"("document_id");

CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_chunks_document_id_chunk_index_key"
    ON "knowledge_chunks"("document_id", "chunk_index");

CREATE INDEX IF NOT EXISTS "idx_knowledge_chunks_embedding"
    ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'knowledge_chunks_document_id_fkey'
    ) THEN
        ALTER TABLE "knowledge_chunks"
            ADD CONSTRAINT "knowledge_chunks_document_id_fkey"
            FOREIGN KEY ("document_id") REFERENCES "knowledge_documents"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
