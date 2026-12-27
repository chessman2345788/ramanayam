import assert from "assert";
import * as dotenv from "dotenv";
import * as http from "http";
import * as path from "path";

dotenv.config({ path: path.join(__dirname, "..", ".env") });

import app from "../src/app";
import { prisma } from "../src/prisma";
import { ProductRepository } from "../src/modules/products/product.repository";
import {
  chunkText,
  createEmbeddingProvider,
  RagRepository,
  RagService,
  serializeProductForKnowledge,
} from "../src/modules/rag";
import { RetrievalMode } from "../src/modules/rag/rag.types";

const BENCHMARK_CASES: Array<{ label: string; query: string }> = [
  { label: "Semantic+Keyword (Diya)", query: "Brass diya for evening aarti" },
  { label: "Category+Attribute (Thali)", query: "Pooja thali steel or brass set" },
  { label: "Semantic Synonym (Akhand)", query: "Akhand jyoti oil lamp" },
  { label: "Active Unindexed (Rudraksha)", query: "Rudraksha mala" },
  { label: "Exact Product Name (Indexed)", query: "Brass Ganesha Murti" },
  { label: "Exact Product Name (Indexed 2)", query: "Handcrafted Wooden Home Temple (Mandir)" },
  { label: "Exact SKU (Indexed)", query: "RAM-DIYA-004" },
  { label: "Exact SKU (Active Unindexed)", query: "RAM-ML-001" },
  { label: "Hindi Devanagari", query: "पूजा दिया आरती" },
  { label: "Hinglish Query", query: "mandir ke liye diya aur batti" },
  { label: "Unrelated Question", query: "What is the weather in Tokyo tomorrow?" },
  { label: "Unrelated Tech Product", query: "Wireless Bluetooth gaming mouse" },
  { label: "Absent Product (Draft only)", query: "Premium Brass Pooja Thali Set" },
  { label: "Absent Product (Nonexistent)", query: "Silver Rudraksha Bracelet" },
  { label: "Absent SKU", query: "RAM-NONEXISTENT-999" },
];

async function runDryRunReport(ragRepo: RagRepository) {
  console.log("\n=== SECTION 10: CATALOGUE EXPANSION DRY-RUN (NO WRITES, NO API CALLS) ===");

  const allActive = await ragRepo.findPublishedProducts(1000);
  const indexedRows: Array<{ source_id: string }> = await prisma.$queryRawUnsafe(`
    SELECT source_id
    FROM knowledge_documents
    WHERE source_type = 'PRODUCT' AND status = 'published' AND source_id IS NOT NULL
  `);
  const indexedIds = new Set(indexedRows.map((r) => r.source_id));

  const remaining = allActive.filter((p) => !indexedIds.has(p.id));
  let totalChunks = 0;
  let totalChars = 0;
  let totalTokens = 0;
  let maxChunksPerDoc = 0;

  for (const product of remaining) {
    const doc = serializeProductForKnowledge(product);
    const chunks = chunkText(doc.content);
    totalChunks += chunks.length;
    maxChunksPerDoc = Math.max(maxChunksPerDoc, chunks.length);
    for (const c of chunks) {
      totalChars += c.content.length;
      totalTokens += Math.max(1, Math.ceil(c.content.length / 4));
    }
  }

  // Storage estimate per chunk:
  // vector(1536) = 1536 * 4 + 8 = 6152 bytes; content + jsonb + row overhead ~ 1.2 KB; HNSW index ~ 1.5x vector size (~9.2 KB)
  const estimatedDataBytes = remaining.length * 1024 + totalChunks * (6152 + 1200);
  const estimatedHnswBytes = totalChunks * 9500;
  const estimatedTotalMb = ((estimatedDataBytes + estimatedHnswBytes) / (1024 * 1024)).toFixed(2);

  // Pilot observed ~10082ms for 10 products (sequential per-product embed + transaction), ~1.0s/product
  const estimatedSecSequential = Math.round(remaining.length * 1.0);
  const estimatedSecBatched = Math.round(Math.ceil(totalChunks / 50) * 1.5 + remaining.length * 0.15);

  const summary = {
    totalEligibleActiveProducts: allActive.length,
    alreadyIndexedPublishedDocuments: indexedIds.size,
    remainingDocumentsToIndex: remaining.length,
    estimatedChunksToGenerate: totalChunks,
    maxChunksPerProduct: maxChunksPerDoc,
    totalCharacters: totalChars,
    estimatedEmbeddingTokens: totalTokens,
    geminiBatchApiCalls: totalChunks === 0 ? 0 : remaining.length, // current per-product sequential loop
    geminiMinBatchApiCallsIfGrouped50: Math.ceil(totalChunks / 50),
    estimatedDbStorageMb: Number(estimatedTotalMb),
    estimatedExecutionSecondsSequential: estimatedSecSequential,
    estimatedExecutionSecondsBatched: estimatedSecBatched,
  };

  console.log(JSON.stringify(summary, null, 2));
}

async function testExpressEndpoint() {
  console.log("\n=== EXPRESS ENDPOINT TEST: POST /api/rag/search ===");
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/rag/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "RAM-DIYA-004", mode: "hybrid", topK: 3 }),
    });
    const json: any = await res.json();
    assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
    assert.strictEqual(json.success, true);
    assert(Array.isArray(json.data.matches) && json.data.matches.length >= 1, "Expected SKU match");
    const top = json.data.matches[0];
    assert.strictEqual(top.product.slug, "brass-akhand-diya-glass-cover");
    assert.strictEqual(top.retrievalMethod, "keyword");
    assert.strictEqual(top.scores.exactSkuMatch, true);
    assert(typeof top.product.price === "number", "Live price must be enriched");
    assert(typeof top.product.inStock === "boolean", "Live stock flag must be enriched");
    assert.strictEqual(top.product.url, "/products/brass-akhand-diya-glass-cover");

    const serializedResponse = JSON.stringify(json);
    assert(!serializedResponse.includes("costPrice"), "Must not expose costPrice");
    assert(!serializedResponse.includes("gstNumber"), "Must not expose vendor GST");

    // Validation check (empty query -> 400)
    const badRes = await fetch(`http://127.0.0.1:${port}/api/rag/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "   " }),
    });
    assert.strictEqual(badRes.status, 400, "Empty query must return 400 validation error");

    console.log("POST /api/rag/search top match:", JSON.stringify({
      name: top.product.name,
      price: top.product.price,
      inStock: top.product.inStock,
      url: top.product.url,
      retrievalMethod: top.retrievalMethod,
      scores: top.scores,
    }, null, 2));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function main() {
  const ragRepo = new RagRepository(prisma);
  const productRepo = new ProductRepository(prisma);
  const provider = createEmbeddingProvider();
  const ragService = new RagService(ragRepo, provider, productRepo);

  console.log("=== HYBRID vs SEMANTIC vs KEYWORD BENCHMARK ===");
  const modes: RetrievalMode[] = ["semantic", "keyword", "hybrid"];

  for (const testCase of BENCHMARK_CASES) {
    console.log(`\n--- [${testCase.label}] "${testCase.query}" ---`);
    for (const mode of modes) {
      const result = await ragService.search({
        query: testCase.query,
        mode,
        topK: 3,
      });

      const summary = result.matches.map((m) => ({
        name: m.product.name,
        method: m.retrievalMethod,
        rrf: m.scores.rrfScore,
        sim: m.scores.semanticSimilarity,
        kw: m.scores.keywordRankScore,
        exactSku: m.scores.exactSkuMatch,
        exactName: m.scores.exactNameMatch,
        price: m.product.price,
        inStock: m.product.inStock,
      }));

      console.log(`  ${mode.padEnd(8)} (${String(result.timingMs).padStart(4)}ms, ${result.matches.length} hits): ${JSON.stringify(summary)}`);
    }
  }

  await testExpressEndpoint();
  await runDryRunReport(ragRepo);
}

main()
  .catch((err) => {
    console.error("BENCHMARK FAILED:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
