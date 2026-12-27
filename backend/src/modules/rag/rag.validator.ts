import { z } from "zod";

export const ingestRagSchema = z.object({
  body: z.object({
    limit: z.number().int().min(1).max(10).optional().default(10),
    force: z.boolean().optional().default(false),
    productIds: z.array(z.string().uuid("Invalid product ID format")).max(10).optional(),
    chunkSize: z.number().int().min(200).max(4000).optional(),
    chunkOverlap: z.number().int().min(0).max(1000).optional(),
  }),
});

export const searchRagSchema = z.object({
  body: z.object({
    query: z.string().trim().min(1, "Search query is required").max(500),
    mode: z.enum(["hybrid", "semantic", "keyword"]).optional().default("hybrid"),
    topK: z.number().int().min(1).max(20).optional().default(5),
    minScore: z.number().min(0).max(1).optional().default(0.66),
    categoryId: z.string().uuid("Invalid category ID format").optional(),
    semanticCandidates: z.number().int().min(1).max(50).optional(),
    keywordCandidates: z.number().int().min(1).max(50).optional(),
    rrfK: z.number().int().min(1).max(200).optional(),
    semanticWeight: z.number().min(0).max(5).optional(),
    keywordWeight: z.number().min(0).max(5).optional(),
  }),
});

export const chatRagSchema = z.object({
  body: z.object({
    message: z.string().trim().min(1, "Message is required").max(500),
    topK: z.number().int().min(1).max(10).optional().default(5),
    categoryId: z.string().uuid("Invalid category ID format").optional(),
    minPrice: z.number().min(0).optional(),
    maxPrice: z.number().positive().optional(),
    inStockOnly: z.boolean().optional().default(false),
  }),
});
