import { ApiError } from "@/lib/api/apiError";
import type { ApiResponse } from "@/types/api";

export interface RagChatProduct {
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

export interface RagChatResponse {
  answer: string;
  products: RagChatProduct[];
  sources: Array<{
    productId: string;
    retrievalMethod: "semantic" | "keyword" | "both";
  }>;
  meta: {
    model: string;
    timingMs: number;
  };
}

const CHAT_TIMEOUT_MS = 30000;

export function isValidProductUrl(url: unknown): url is string {
  return typeof url === "string" && /^\/products\/[a-z0-9-]+$/i.test(url.trim());
}

export async function askCatalogAssistant(message: string): Promise<RagChatResponse> {
  const trimmed = message.trim();
  if (!trimmed) {
    throw new ApiError("Please enter a question about our products.", 400);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);

  try {
    const response = await fetch("/api/proxy/rag/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message: trimmed }),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let payload: ApiResponse<RagChatResponse> | null = null;
    try {
      payload = rawText ? (JSON.parse(rawText) as ApiResponse<RagChatResponse>) : null;
    } catch {
      payload = null;
    }

    if (!response.ok || !payload?.success || !payload.data) {
      const errorMessage =
        payload?.message || `Request failed with status ${response.status}`;
      throw new ApiError(errorMessage, response.status, payload?.errors);
    }

    const safeProducts = Array.isArray(payload.data.products)
      ? payload.data.products.filter((p) => p && p.id && p.name && isValidProductUrl(p.url))
      : [];

    return {
      answer: typeof payload.data.answer === "string" ? payload.data.answer : "",
      products: safeProducts,
      sources: Array.isArray(payload.data.sources) ? payload.data.sources : [],
      meta: payload.data.meta || { model: "gemini", timingMs: 0 },
    };
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError("The assistant took too long to respond. Please try again.", 408);
    }
    throw new ApiError(
      err instanceof Error ? err.message : "Unable to reach the catalogue assistant.",
      502,
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
