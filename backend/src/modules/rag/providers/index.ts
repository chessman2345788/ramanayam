import { AppError } from "../../../common/errors";
import { EmbeddingProvider } from "./embedding.provider";
import { GeminiEmbeddingProvider } from "./gemini.provider";
import { OpenAIEmbeddingProvider } from "./openai.provider";

export * from "./embedding.provider";
export * from "./gemini.provider";
export * from "./gemini.generator";
export * from "./openai.provider";

export type SupportedEmbeddingProvider = "gemini" | "openai";

export interface EmbeddingProviderFactoryOptions {
  provider?: string;
  model?: string;
  dimensions?: number;
  geminiApiKey?: string;
  openaiApiKey?: string;
}

export function createEmbeddingProvider(
  options: EmbeddingProviderFactoryOptions = {},
): EmbeddingProvider {
  const provider = (options.provider || process.env.EMBEDDING_PROVIDER || "gemini")
    .toLowerCase()
    .trim();

  const dimensions = Number(options.dimensions ?? process.env.EMBEDDING_DIMENSIONS ?? 1536);

  if (dimensions !== 1536) {
    throw new AppError(
      `Unsupported EMBEDDING_DIMENSIONS=${dimensions}. The knowledge_chunks table requires exactly 1536 dimensions.`,
      500,
    );
  }

  if (provider === "gemini") {
    return new GeminiEmbeddingProvider({
      apiKey: options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "",
      model: options.model ?? process.env.EMBEDDING_MODEL ?? "gemini-embedding-001",
      dimensions,
    });
  }

  if (provider === "openai") {
    return new OpenAIEmbeddingProvider({
      apiKey: options.openaiApiKey ?? process.env.OPENAI_API_KEY ?? "",
      model: options.model ?? process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small",
      dimensions,
    });
  }

  throw new AppError(
    `Unsupported EMBEDDING_PROVIDER "${provider}". Expected "gemini" or "openai".`,
    500,
  );
}
