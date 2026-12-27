import { AppError } from "../../../common/errors";
import { EmbeddingTaskType } from "../rag.types";

export interface EmbeddingProvider {
  readonly providerName: string;
  readonly modelName: string;
  readonly dimensions: number;
  verifyConnectivity(): Promise<{ ok: true; provider: string; model: string; dimensions: number }>;
  embedText(text: string, taskType?: EmbeddingTaskType): Promise<number[]>;
  embedBatch(texts: string[], taskType?: EmbeddingTaskType): Promise<number[][]>;
}

/**
 * Validates that an embedding vector has the exact expected dimensionality,
 * contains only finite numbers, and normalizes it to unit L2 norm so cosine
 * similarity on truncated embeddings remains accurate.
 */
export function validateAndNormalizeEmbedding(
  rawValues: unknown,
  expectedDimensions: number,
  providerLabel: string,
): number[] {
  if (!Array.isArray(rawValues)) {
    throw new AppError(`${providerLabel} returned a non-array embedding vector`, 502);
  }

  if (rawValues.length !== expectedDimensions) {
    throw new AppError(
      `${providerLabel} embedding dimension mismatch: expected ${expectedDimensions}, got ${rawValues.length}`,
      502,
    );
  }

  let sumSquares = 0;
  const numeric = new Array<number>(expectedDimensions);

  for (let i = 0; i < expectedDimensions; i++) {
    const val = rawValues[i];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new AppError(
        `${providerLabel} returned invalid non-finite coordinate at index ${i}`,
        502,
      );
    }
    numeric[i] = val;
    sumSquares += val * val;
  }

  const norm = Math.sqrt(sumSquares);
  if (norm === 0 || !Number.isFinite(norm)) {
    throw new AppError(`${providerLabel} returned a zero-norm embedding vector`, 502);
  }

  for (let i = 0; i < expectedDimensions; i++) {
    numeric[i] = numeric[i] / norm;
  }

  return numeric;
}

export function formatPgVector(vector: number[], expectedDimensions: number): string {
  if (vector.length !== expectedDimensions) {
    throw new AppError(
      `Cannot format pgvector literal: expected ${expectedDimensions} dimensions, got ${vector.length}`,
      400,
    );
  }
  for (let i = 0; i < vector.length; i++) {
    if (!Number.isFinite(vector[i])) {
      throw new AppError(`Invalid embedding value at index ${i}`, 400);
    }
  }
  return `[${vector.join(",")}]`;
}
