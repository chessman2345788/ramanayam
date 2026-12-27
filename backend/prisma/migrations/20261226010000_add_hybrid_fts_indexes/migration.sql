-- Proposed additive GIN & lower-SKU indexes for hybrid keyword + semantic search.
-- Safe and non-destructive: adds indexes only, preserves all existing tables, rows, and RLS.

CREATE INDEX IF NOT EXISTS "idx_knowledge_chunks_content_fts_en"
    ON "knowledge_chunks" USING GIN (to_tsvector('english', "content"));

CREATE INDEX IF NOT EXISTS "idx_knowledge_chunks_content_fts_simple"
    ON "knowledge_chunks" USING GIN (to_tsvector('simple', "content"));

CREATE INDEX IF NOT EXISTS "idx_products_fts_en"
    ON "products" USING GIN (
        to_tsvector(
            'english',
            coalesce("name", '') || ' ' || coalesce("short_description", '') || ' ' || coalesce("description", '')
        )
    );

CREATE INDEX IF NOT EXISTS "idx_products_fts_simple"
    ON "products" USING GIN (
        to_tsvector(
            'simple',
            coalesce("name", '') || ' ' || coalesce("name_hi", '') || ' ' || coalesce("short_description", '') || ' ' || coalesce("description", '')
        )
    );

CREATE INDEX IF NOT EXISTS "idx_categories_name_fts_simple"
    ON "categories" USING GIN (to_tsvector('simple', coalesce("name", '')));

CREATE INDEX IF NOT EXISTS "idx_product_variants_sku_lower"
    ON "product_variants" (LOWER("sku"));

CREATE INDEX IF NOT EXISTS "idx_product_variants_fts_simple"
    ON "product_variants" USING GIN (
        to_tsvector('simple', coalesce("sku", '') || ' ' || coalesce("variant_name", ''))
    );
