import type { ParsedBlock, ParsedDocument } from './parserService.js';

export interface DocumentChunk {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  hasTable: boolean;
  content: string;
  tokenCount: number;
}

const MAX_CHUNK_CHARS = 1500;
const OVERLAP_CHARS = 180;

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function splitMarkdownTable(
  block: ParsedBlock,
  maxChars: number,
): Array<{ content: string; pageNumber: number; heading?: string }> {
  const lines = block.content.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= 3 || block.content.length <= maxChars) {
    return [{ content: block.content, pageNumber: block.pageNumber, heading: block.heading }];
  }

  const headerLine = lines[0]!;
  const separatorLine = lines[1]!;
  const headerPrefix = `${headerLine}\n${separatorLine}`;
  const dataRows = lines.slice(2);

  const pieces: Array<{ content: string; pageNumber: number; heading?: string }> = [];
  let currentRows: string[] = [];
  let currentLen = headerPrefix.length;

  for (const row of dataRows) {
    if (currentRows.length > 0 && currentLen + row.length + 1 > maxChars) {
      pieces.push({
        content: `${headerPrefix}\n${currentRows.join('\n')}`,
        pageNumber: block.pageNumber,
        heading: block.heading,
      });
      currentRows = [row];
      currentLen = headerPrefix.length + row.length + 1;
    } else {
      currentRows.push(row);
      currentLen += row.length + 1;
    }
  }

  if (currentRows.length > 0) {
    pieces.push({
      content: `${headerPrefix}\n${currentRows.join('\n')}`,
      pageNumber: block.pageNumber,
      heading: block.heading,
    });
  }

  return pieces;
}

function splitLongProse(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];

  const sentences = text.split(/(?<=[.!?])\s+/);
  const parts: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        parts.push(current.trim());
        current = '';
      }
      // Hard wrap overly long unpunctuated spans
      for (let i = 0; i < sentence.length; i += maxChars - OVERLAP_CHARS) {
        parts.push(sentence.slice(i, i + maxChars).trim());
      }
      continue;
    }

    if (current && current.length + sentence.length + 1 > maxChars) {
      parts.push(current.trim());
      const tail = current.slice(-OVERLAP_CHARS);
      current = `${tail} ${sentence}`;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }

  if (current.trim()) {
    parts.push(current.trim());
  }

  return parts;
}

export function chunkParsedDocument(parsed: ParsedDocument): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  let bufferBlocks: Array<{
    text: string;
    pageNumber: number;
    heading?: string;
    hasTable: boolean;
  }> = [];
  let bufferLength = 0;

  const flushBuffer = (): void => {
    if (bufferBlocks.length === 0) return;

    const first = bufferBlocks[0]!;
    const last = bufferBlocks[bufferBlocks.length - 1]!;
    const heading =
      bufferBlocks.find((b) => b.heading)?.heading ??
      last.heading ??
      null;
    const hasTable = bufferBlocks.some((b) => b.hasTable);
    const body = bufferBlocks.map((b) => b.text).join('\n\n').trim();

    if (body) {
      const content = heading && !body.startsWith(heading) ? `[Section: ${heading}]\n${body}` : body;
      chunks.push({
        chunkIndex: chunks.length,
        pageStart: Math.min(...bufferBlocks.map((b) => b.pageNumber)),
        pageEnd: Math.max(...bufferBlocks.map((b) => b.pageNumber)),
        sectionHeading: heading,
        hasTable,
        content,
        tokenCount: estimateTokens(content),
      });
    }

    // Carry slight prose overlap if the last block wasn't a table
    if (!last.hasTable && last.text.length > 0 && bufferBlocks.length > 1) {
      const overlapText = last.text.slice(-OVERLAP_CHARS).trim();
      if (overlapText && overlapText.length >= 40) {
        bufferBlocks = [
          {
            text: overlapText,
            pageNumber: last.pageNumber,
            heading: last.heading,
            hasTable: false,
          },
        ];
        bufferLength = overlapText.length;
        return;
      }
    }
    void first;
    bufferBlocks = [];
    bufferLength = 0;
  };

  for (const block of parsed.blocks) {
    if (block.type === 'heading') {
      // Always start a new chunk at section headings so citations map cleanly to sections & pages
      if (bufferBlocks.length > 0) {
        flushBuffer();
      }
      continue;
    }

    if (block.type === 'table') {
      if (bufferLength > 400 || (bufferBlocks[0] && bufferBlocks[0].pageNumber !== block.pageNumber)) {
        flushBuffer();
      }
      const tablePieces = splitMarkdownTable(block, MAX_CHUNK_CHARS);
      for (const piece of tablePieces) {
        if (bufferLength + piece.content.length > MAX_CHUNK_CHARS && bufferBlocks.length > 0) {
          flushBuffer();
        }
        bufferBlocks.push({
          text: piece.content,
          pageNumber: piece.pageNumber,
          heading: piece.heading,
          hasTable: true,
        });
        bufferLength += piece.content.length;
        flushBuffer();
      }
      continue;
    }

    const prosePieces = splitLongProse(block.content, MAX_CHUNK_CHARS);
    for (const piece of prosePieces) {
      if (
        bufferBlocks.length > 0 &&
        (bufferLength + piece.length > MAX_CHUNK_CHARS ||
          bufferBlocks.some((b) => b.hasTable && b.pageNumber !== block.pageNumber))
      ) {
        flushBuffer();
      }
      bufferBlocks.push({
        text: piece,
        pageNumber: block.pageNumber,
        heading: block.heading,
        hasTable: false,
      });
      bufferLength += piece.length;
    }
  }

  flushBuffer();
  return chunks;
}
