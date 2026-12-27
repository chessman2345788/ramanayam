import assert from "assert";
import * as dotenv from "dotenv";
import * as path from "path";

dotenv.config({ path: path.join(__dirname, "..", ".env") });

import { prisma } from "../src/prisma";
import { createEmbeddingProvider, RagRepository, RagService } from "../src/modules/rag";

async function main() {
  const totalStart = Date.now();
  const dbUrl = process.env.DATABASE_URL || "";
  let host = "unknown";
  try {
    host = new URL(dbUrl).hostname;
  } catch {
    host = "invalid";
  }

  console.log("=== RAMANAYAM RAG 10-PRODUCT PILOT VERIFICATION ===");
  console.log(`Target DB Host: ${host}`);

  if (host === "localhost" || host === "127.0.0.1") {
    throw new Error(
      "ABORT: DATABASE_URL points to localhost instead of Supabase. Refusing to run pilot against localhost.",
    );
  }

  const repository = new RagRepository(prisma);
  const provider = createEmbeddingProvider();
  const ragService = new RagService(repository, provider);

  const tVerifyStart = Date.now();
  console.log("\n1. Verifying DB storage (pgvector, knowledge tables, partial unique index) and Gemini 1536-dim API...");
  const verified = await ragService.verifyConnectivity();
  console.log(`Verified in ${Date.now() - tVerifyStart}ms:`, verified);

  const tRun1Start = Date.now();
  console.log("\n2. Running initial pilot ingestion (max 10 published ACTIVE products)...");
  const run1 = await ragService.ingestPublishedProducts({ limit: 10 });
  const run1Ms = Date.now() - tRun1Start;
  console.log(`Ingestion Run 1 (${run1Ms}ms):`, JSON.stringify(run1, null, 2));
  assert.strictEqual(run1.failedProducts, 0, "Expected 0 failed products in Run 1");
  assert(run1.fetchedProducts <= 10 && run1.fetchedProducts > 0, "Expected 1-10 ACTIVE products");

  const tRun2Start = Date.now();
  console.log("\n3. Running incremental re-ingestion check on same 10 products (should skip all unchanged)...");
  const run2 = await ragService.ingestPublishedProducts({ limit: 10 });
  const run2Ms = Date.now() - tRun2Start;
  console.log(`Ingestion Run 2 (${run2Ms}ms):`, JSON.stringify(run2, null, 2));
  assert.strictEqual(run2.createdDocuments, 0, "Incremental run must create 0 new documents");
  assert.strictEqual(run2.updatedDocuments, 0, "Incremental run must update 0 unchanged documents");
  assert.strictEqual(run2.skippedDocuments, run1.fetchedProducts, "Incremental run must skip all unchanged documents");

  console.log("\n4. Inspecting persisted Supabase records, vector dimensions, status, duplicates & safety checks...");
  const status = await ragService.getStatus();
  const dimCheck: Array<{ actual_dim: number; count: number }> = await prisma.$queryRawUnsafe(`
    SELECT vector_dims(embedding)::int AS actual_dim, COUNT(*)::int AS count
    FROM knowledge_chunks
    GROUP BY vector_dims(embedding)
  `);
  const docStatusCheck: Array<{ status: string; count: number }> = await prisma.$queryRawUnsafe(`
    SELECT status, COUNT(*)::int AS count
    FROM knowledge_documents
    GROUP BY status
  `);
  const dupCheck: Array<{ source_type: string; source_id: string; count: number }> = await prisma.$queryRawUnsafe(`
    SELECT source_type, source_id, COUNT(*)::int AS count
    FROM knowledge_documents
    WHERE source_id IS NOT NULL
    GROUP BY source_type, source_id
    HAVING COUNT(*) > 1
  `);
  const unpublishedLeakCheck: Array<{ count: number }> = await prisma.$queryRawUnsafe(`
    SELECT COUNT(*)::int AS count
    FROM knowledge_documents kd
    JOIN products p ON kd.source_type = 'PRODUCT' AND kd.source_id = p.id::text
    WHERE p.status <> 'ACTIVE'
  `);
  const sensitiveLeakCheck: Array<{ count: number }> = await prisma.$queryRawUnsafe(`
    SELECT COUNT(*)::int AS count
    FROM knowledge_chunks
    WHERE content ~* '(₹|\\minr\\s*[0-9]|\\mrs\\.?\\s*[0-9]|availableStock|costPrice|priceRangeMin|priceRangeMax|gstNumber|panNumber)'
  `);

  console.log("RAG Status:", status);
  console.log("Vector Dimensions:", dimCheck);
  console.log("Document Statuses:", docStatusCheck);
  console.log("Duplicate Check:", dupCheck);
  console.log("Unpublished Product Leak Count:", unpublishedLeakCheck[0]?.count);
  console.log("Sensitive/Price Token Leak Count:", sensitiveLeakCheck[0]?.count);

  assert.strictEqual(dupCheck.length, 0, "Duplicate documents detected");
  assert.strictEqual(unpublishedLeakCheck[0]?.count, 0, "Unpublished products leaked into knowledge_documents");
  assert.strictEqual(sensitiveLeakCheck[0]?.count, 0, "Price/confidential tokens leaked into knowledge_chunks");
  assert(dimCheck.some((d) => d.actual_dim === 1536 && d.count > 0), "Expected 1536-dim vectors in knowledge_chunks");

  console.log("\n5. Testing semantic retrieval against Supabase...");
  const queries = [
    "brass diya lamp for evening aarti",
    "pooja thali steel or brass set",
    "akhand jyoti oil lamp for temple",
  ];

  for (const q of queries) {
    const tSearchStart = Date.now();
    const searchResult = await ragService.semanticSearch({
      query: q,
      topK: 5,
      minScore: 0.2,
    });
    const searchMs = Date.now() - tSearchStart;
    console.log(
      `\nQuery (${searchMs}ms): "${q}" -> ${searchResult.matches.length} matches`,
    );
    console.log(
      JSON.stringify(
        searchResult.matches.map((m) => ({
          similarity: m.scores.semanticSimilarity,
          productName: m.product.name,
          slug: m.product.slug,
          category: m.product.category.name,
        })),
        null,
        2,
      ),
    );
  }

  console.log(`\nPILOT VERIFICATION COMPLETED SUCCESSFULLY in ${Date.now() - totalStart}ms.`);
}

main()
  .catch((err) => {
    console.error("PILOT VERIFICATION FAILED:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
