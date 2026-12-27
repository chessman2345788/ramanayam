import { createHash } from "crypto";
import { ChunkingOptions, TextChunk } from "./rag.types";

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 150;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function findSplitIndex(windowText: string, targetSize: number): number {
  if (windowText.length <= targetSize) {
    return windowText.length;
  }

  const minBreak = Math.floor(targetSize * 0.5);

  const paragraphBreak = windowText.lastIndexOf("\n\n", targetSize);
  if (paragraphBreak >= minBreak) return paragraphBreak + 2;

  const lineBreak = windowText.lastIndexOf("\n", targetSize);
  if (lineBreak >= minBreak) return lineBreak + 1;

  for (let i = targetSize - 1; i >= minBreak; i--) {
    const ch = windowText[i];
    if (
      (ch === "." || ch === "!" || ch === "?" || ch === "।") &&
      (i + 1 === windowText.length || /\s/.test(windowText[i + 1]))
    ) {
      return i + 1;
    }
  }

  const spaceBreak = windowText.lastIndexOf(" ", targetSize);
  if (spaceBreak >= minBreak) return spaceBreak + 1;

  return targetSize;
}

/**
 * Splits normalized document text into deterministic, overlapping semantic chunks
 * with SHA-256 content hashes for incremental deduplication.
 */
export function chunkText(rawText: string, options: ChunkingOptions = {}): TextChunk[] {
  const normalized = rawText
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!normalized) {
    return [];
  }

  const chunkSize = Math.max(200, options.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const chunkOverlap = Math.min(
    Math.max(0, options.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP),
    Math.floor(chunkSize / 2),
  );

  if (normalized.length <= chunkSize) {
    return [
      {
        chunkIndex: 0,
        content: normalized,
        contentHash: sha256Hex(normalized),
      },
    ];
  }

  const chunks: TextChunk[] = [];
  let start = 0;

  while (start < normalized.length) {
    const remaining = normalized.length - start;
    if (remaining <= chunkSize) {
      const tail = normalized.slice(start).trim();
      if (tail) {
        chunks.push({
          chunkIndex: chunks.length,
          content: tail,
          contentHash: sha256Hex(tail),
        });
      }
      break;
    }

    const sliceEnd = Math.min(start + chunkSize + 100, normalized.length);
    const windowText = normalized.slice(start, sliceEnd);
    const splitOffset = findSplitIndex(windowText, chunkSize);
    const piece = windowText.slice(0, splitOffset).trim();

    if (piece) {
      chunks.push({
        chunkIndex: chunks.length,
        content: piece,
        contentHash: sha256Hex(piece),
      });
    }

    const nextStart = start + splitOffset - chunkOverlap;
    start = nextStart > start ? nextStart : start + splitOffset;

    while (start < normalized.length && /\s/.test(normalized[start])) {
      start++;
    }
  }

  return chunks;
}
