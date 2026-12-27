import { AppError } from "../../../common/errors";
import { EmbeddingTaskType } from "../rag.types";
import { EmbeddingProvider, validateAndNormalizeEmbedding } from "./embedding.provider";

export interface OpenAIEmbeddingConfig {
  apiKey: string;
  model?: string;
  dimensions?: number;
  timeoutMs?: number;
  baseUrl?: string;
}

const DEFAULT_OPENAI_MODEL = "text-embedding-3-small";
const DEFAULT_DIMENSIONS = 1536;
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_BASE_URL = "https://api.openai.com/v1";

/**
 * Modular OpenAI embedding provider adapter (ready for drop-in activation via
 * EMBEDDING_PROVIDER=openai and OPENAI_API_KEY without changing ingestion/search).
 */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly providerName = "openai";
  readonly modelName: string;
  readonly dimensions: number;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(config: OpenAIEmbeddingConfig) {
    if (!config.apiKey || !config.apiKey.trim()) {
      throw new AppError("OPENAI_API_KEY is missing or empty", 500);
    }

    const dimensions = config.dimensions ?? DEFAULT_DIMENSIONS;
    if (!Number.isInteger(dimensions) || dimensions <= 0) {
      throw new AppError(`Invalid embedding dimensions: ${dimensions}`, 500);
    }

    this.apiKey = config.apiKey.trim();
    this.modelName = (config.model || DEFAULT_OPENAI_MODEL).trim();
    this.dimensions = dimensions;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.baseUrl = (config.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  }

  async verifyConnectivity(): Promise<{
    ok: true;
    provider: string;
    model: string;
    dimensions: number;
  }> {
    const vector = await this.embedText(
      "Ramanayam RAG connectivity and dimension verification probe",
      "RETRIEVAL_QUERY",
    );
    return {
      ok: true,
      provider: this.providerName,
      model: this.modelName,
      dimensions: vector.length,
    };
  }

  async embedText(
    text: string,
    _taskType: EmbeddingTaskType = "RETRIEVAL_DOCUMENT",
  ): Promise<number[]> {
    const [vec] = await this.embedBatch([text]);
    return vec;
  }

  async embedBatch(
    texts: string[],
    _taskType: EmbeddingTaskType = "RETRIEVAL_DOCUMENT",
  ): Promise<number[][]> {
    if (texts.length === 0) return [];
    const cleaned = texts.map((t) => {
      const trimmed = t.trim();
      if (!trimmed) {
        throw new AppError("Cannot generate embedding for empty text", 400);
      }
      return trimmed;
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}/embeddings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.modelName,
          input: cleaned,
          dimensions: this.dimensions,
        }),
        signal: controller.signal,
      });

      const parsed = (await response.json().catch(() => null)) as {
        data?: Array<{ index?: number; embedding?: unknown }>;
        error?: { message?: string };
      } | null;
      if (!response.ok) {
        throw new AppError(
          `OpenAI embedding request failed (${response.status}): ${parsed?.error?.message || "Unknown error"}`,
          502,
        );
      }

      const items = parsed?.data;
      if (!Array.isArray(items) || items.length !== cleaned.length) {
        throw new AppError("OpenAI embedding response count mismatch", 502);
      }

      const sorted = [...items].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      return sorted.map((item) =>
        validateAndNormalizeEmbedding(
          item?.embedding,
          this.dimensions,
          `OpenAI (${this.modelName})`,
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
