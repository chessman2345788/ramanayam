import { AppError } from "../../../common/errors";
import logger from "../../../components/logger";

export interface GeminiGeneratorConfig {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  maxRetries?: number;
  baseUrl?: string;
}

export interface TokenUsage {
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
}

export interface StructuredRagGeneration {
  answer: string;
  referencedProductIds: string[];
  model: string;
  usage: TokenUsage;
}

const DEFAULT_GENERATION_MODEL = "gemini-2.5-flash";
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_MAX_OUTPUT_TOKENS = 450;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export class GeminiGenerator {
  readonly modelName: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxOutputTokens: number;
  private readonly maxRetries: number;
  private readonly baseUrl: string;

  constructor(config: GeminiGeneratorConfig) {
    if (!config.apiKey || !config.apiKey.trim()) {
      throw new AppError("GEMINI_API_KEY is missing or empty", 500);
    }
    this.apiKey = config.apiKey.trim();
    this.modelName = (config.model || DEFAULT_GENERATION_MODEL).trim();
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxOutputTokens = config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.baseUrl = (config.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  }

  async generateGroundedAnswer(params: {
    systemInstruction: string;
    userPrompt: string;
  }): Promise<StructuredRagGeneration> {
    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.modelName)}:generateContent`;

    const payload = {
      systemInstruction: {
        parts: [{ text: params.systemInstruction }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: params.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: this.maxOutputTokens,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            answer: { type: "STRING" },
            referencedProductIds: {
              type: "ARRAY",
              items: { type: "STRING" },
            },
          },
          required: ["answer", "referencedProductIds"],
        },
      },
    };

    const data = await this.postWithRetry(endpoint, payload);
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== "string" || !rawText.trim()) {
      throw new AppError(`Gemini (${this.modelName}) returned an empty generation response`, 502);
    }

    let parsedJson: { answer?: unknown; referencedProductIds?: unknown };
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new AppError(`Gemini (${this.modelName}) returned invalid JSON output`, 502);
    }

    if (typeof parsedJson.answer !== "string" || !parsedJson.answer.trim()) {
      throw new AppError(`Gemini (${this.modelName}) response is missing answer text`, 502);
    }

    const referencedProductIds = Array.isArray(parsedJson.referencedProductIds)
      ? parsedJson.referencedProductIds.filter((id): id is string => typeof id === "string")
      : [];

    const usageMeta = data?.usageMetadata || {};
    return {
      answer: parsedJson.answer.trim(),
      referencedProductIds,
      model: this.modelName,
      usage: {
        promptTokens: Number(usageMeta.promptTokenCount || 0),
        candidatesTokens: Number(usageMeta.candidatesTokenCount || 0),
        totalTokens: Number(usageMeta.totalTokenCount || 0),
      },
    };
  }

  private async postWithRetry(
    url: string,
    body: unknown,
  ): Promise<{
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
    error?: { message?: string };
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
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
          };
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
            `Gemini generation request failed (${response.status}): ${apiMessage}`,
            response.status >= 400 && response.status < 500 ? 502 : 503,
          );
        }

        const backoffMs = 500 * Math.pow(2, attempt);
        logger.warn("Transient Gemini generation error; retrying", {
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
        if (attempt === this.maxRetries) {
          throw new AppError(
            errObj?.name === "AbortError"
              ? `Gemini generation request timed out after ${this.timeoutMs}ms`
              : `Gemini generation network error: ${errObj?.message || "Unknown error"}`,
            503,
          );
        }
        const backoffMs = 500 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new AppError("Gemini generation request failed", 503);
  }
}

export function createGeminiGenerator(): GeminiGenerator {
  const timeoutMs = Number(process.env.GEMINI_GENERATION_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  const maxOutputTokens = Number(
    process.env.GEMINI_GENERATION_MAX_TOKENS ?? DEFAULT_MAX_OUTPUT_TOKENS,
  );

  return new GeminiGenerator({
    apiKey: process.env.GEMINI_API_KEY ?? "",
    model: process.env.GEMINI_GENERATION_MODEL || DEFAULT_GENERATION_MODEL,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS,
    maxOutputTokens:
      Number.isFinite(maxOutputTokens) && maxOutputTokens > 0
        ? maxOutputTokens
        : DEFAULT_MAX_OUTPUT_TOKENS,
  });
}
