import { AppError } from "../../../common/errors";
import logger from "../../../components/logger";
import { EmbeddingTaskType } from "../rag.types";
import { EmbeddingProvider, validateAndNormalizeEmbedding } from "./embedding.provider";

export interface GeminiEmbeddingConfig {
  apiKey: string;
  model?: string;
  dimensions?: number;
  timeoutMs?: number;
  maxRetries?: number;
  baseUrl?: string;
}

const DEFAULT_GEMINI_MODEL = "gemini-embedding-001";
const DEFAULT_DIMENSIONS = 1536;
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly providerName = "gemini";
  readonly modelName: string;
  readonly dimensions: number;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseUrl: string;

  constructor(config: GeminiEmbeddingConfig) {
    if (!config.apiKey || !config.apiKey.trim()) {
      throw new AppError("GEMINI_API_KEY is missing or empty", 500);
    }

    const dimensions = config.dimensions ?? DEFAULT_DIMENSIONS;
    if (!Number.isInteger(dimensions) || dimensions <= 0) {
      throw new AppError(`Invalid embedding dimensions: ${dimensions}`, 500);
    }

    this.apiKey = config.apiKey.trim();
    this.modelName = (config.model || DEFAULT_GEMINI_MODEL).trim();
    this.dimensions = dimensions;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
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
    if (vector.length !== this.dimensions) {
      throw new AppError(
        `Gemini connectivity probe returned ${vector.length} dimensions instead of ${this.dimensions}`,
        502,
      );
    }
    return {
      ok: true,
      provider: this.providerName,
      model: this.modelName,
      dimensions: vector.length,
    };
  }

  async embedText(
    text: string,
    taskType: EmbeddingTaskType = "RETRIEVAL_DOCUMENT",
  ): Promise<number[]> {
    const clean = text.trim();
    if (!clean) {
      throw new AppError("Cannot generate embedding for empty text", 400);
    }

    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.modelName)}:embedContent`;
    const payload = {
      model: `models/${this.modelName}`,
      content: { parts: [{ text: clean }] },
      taskType,
      outputDimensionality: this.dimensions,
    };

    const data = await this.postWithRetry(endpoint, payload);
    return validateAndNormalizeEmbedding(
      data?.embedding?.values,
      this.dimensions,
      `Gemini (${this.modelName})`,
    );
  }

  async embedBatch(
    texts: string[],
    taskType: EmbeddingTaskType = "RETRIEVAL_DOCUMENT",
  ): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (texts.length === 1) {
      return [await this.embedText(texts[0], taskType)];
    }

    const cleaned = texts.map((t) => {
      const trimmed = t.trim();
      if (!trimmed) {
        throw new AppError("Cannot generate batch embeddings with an empty text chunk", 400);
      }
      return trimmed;
    });

    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.modelName)}:batchEmbedContents`;
    const requests = cleaned.map((text) => ({
      model: `models/${this.modelName}`,
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: this.dimensions,
    }));

    const data = await this.postWithRetry(endpoint, { requests });
    const embeddings = data?.embeddings;

    if (!Array.isArray(embeddings) || embeddings.length !== cleaned.length) {
      throw new AppError(
        `Gemini batchEmbedContents count mismatch: expected ${cleaned.length}, got ${Array.isArray(embeddings) ? embeddings.length : "non-array"}`,
        502,
      );
    }

    return embeddings.map((item: { values?: unknown }) =>
      validateAndNormalizeEmbedding(item?.values, this.dimensions, `Gemini (${this.modelName})`),
    );
  }

  private async postWithRetry(
    url: string,
    body: unknown,
  ): Promise<{
    embedding?: { values?: unknown };
    embeddings?: Array<{ values?: unknown }>;
  } | null> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        const rawText = await response.text();
        let parsed: {
          embedding?: { values?: unknown };
          embeddings?: Array<{ values?: unknown }>;
          error?: { message?: string };
        } | null = null;
        try {
          parsed = rawText ? JSON.parse(rawText) : null;
        } catch {
          parsed = null;
        }

        if (response.ok) {
          return parsed;
        }

        const apiMessage =
          parsed?.error?.message || rawText || `HTTP ${response.status} from Gemini API`;
        const isRetryable = response.status === 429 || response.status >= 500;

        if (!isRetryable || attempt === this.maxRetries) {
          throw new AppError(
            `Gemini embedding request failed (${response.status}): ${apiMessage}`,
            response.status >= 400 && response.status < 500 ? 502 : 503,
          );
        }

        const backoffMs = 500 * Math.pow(2, attempt);
        logger.warn("Transient Gemini embedding error; retrying", {
          status: response.status,
          attempt: attempt + 1,
          backoffMs,
        });
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      } catch (err: unknown) {
        lastError = err;
        if (err instanceof AppError) {
          throw err;
        }

        const errObj = err as { name?: string; message?: string };
        const isAbort = errObj?.name === "AbortError";
        if (attempt === this.maxRetries) {
          throw new AppError(
            isAbort
              ? `Gemini embedding request timed out after ${this.timeoutMs}ms`
              : `Gemini embedding network error: ${errObj?.message || "Unknown error"}`,
            503,
          );
        }

        const backoffMs = 500 * Math.pow(2, attempt);
        logger.warn("Gemini embedding network failure; retrying", {
          attempt: attempt + 1,
          backoffMs,
          error: errObj?.message,
        });
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new AppError("Gemini embedding request failed", 503);
  }
}
