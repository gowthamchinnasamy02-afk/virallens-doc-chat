import path from 'node:path';
import mammoth from 'mammoth';
import { parse as parseCsv } from 'csv-parse/sync';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { HttpError } from '../errors.js';

export interface ParsedBlock {
  type: 'heading' | 'paragraph' | 'table';
  pageNumber: number;
  heading?: string;
  content: string;
}

export interface ParsedDocument {
  blocks: ParsedBlock[];
  pageCount: number;
  wordCount: number;
  tableCount: number;
  headings: string[];
  plainText: string;
}

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LineCell {
  text: string;
  xStart: number;
  xEnd: number;
  height: number;
}

interface VisualLine {
  y: number;
  height: number;
  cells: LineCell[];
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function formatMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount < 2) {
    return rows.map((r) => r.join(' ')).join('\n');
  }

  const normalizeRow = (row: string[]): string[] => {
    const padded: string[] = [];
    for (let i = 0; i < colCount; i++) {
      padded.push(escapeMarkdownCell(row[i] ?? ''));
    }
    return padded;
  };

  const header = normalizeRow(rows[0] ?? []);
  const separator = Array.from({ length: colCount }, () => '---');
  const body = rows.slice(1).map(normalizeRow);

  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...body.map((r) => `| ${r.join(' | ')} |`),
  ];
  return lines.join('\n');
}

function buildVisualLines(items: RawTextItem[]): VisualLine[] {
  if (items.length === 0) return [];

  // Sort top-to-bottom (higher y first in PDF coords), then left-to-right
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lineGroups: RawTextItem[][] = [];
  for (const item of sorted) {
    const lastGroup = lineGroups[lineGroups.length - 1];
    if (!lastGroup) {
      lineGroups.push([item]);
      continue;
    }
    const refY = lastGroup[0]!.y;
    const tol = Math.max(3.5, Math.min(item.height, lastGroup[0]!.height) * 0.45);
    if (Math.abs(item.y - refY) <= tol) {
      lastGroup.push(item);
    } else {
      lineGroups.push([item]);
    }
  }

  return lineGroups.map((group) => {
    group.sort((a, b) => a.x - b.x);
    const avgHeight =
      group.reduce((sum, it) => sum + (it.height || 10), 0) / Math.max(1, group.length);

    // Merge fragments separated by normal word spaces into cells; split on larger horizontal gaps
    const cells: LineCell[] = [];
    const cellGapThreshold = Math.max(10, avgHeight * 1.15);

    for (const item of group) {
      const text = item.str.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const xStart = item.x;
      const xEnd = item.x + Math.max(item.width, text.length * avgHeight * 0.45);

      const prev = cells[cells.length - 1];
      if (!prev) {
        cells.push({ text, xStart, xEnd, height: item.height || avgHeight });
        continue;
      }

      const gap = xStart - prev.xEnd;
      if (gap <= cellGapThreshold) {
        prev.text = gap > 1.5 ? `${prev.text} ${text}` : `${prev.text}${text}`;
        prev.xEnd = Math.max(prev.xEnd, xEnd);
        prev.height = Math.max(prev.height, item.height || avgHeight);
      } else {
        cells.push({ text, xStart, xEnd, height: item.height || avgHeight });
      }
    }

    return {
      y: group[0]!.y,
      height: avgHeight,
      cells,
    };
  });
}

function clusterTableColumns(lines: VisualLine[]): number[] {
  // Collect all cell xStart values and cluster nearby column starts
  const starts = lines
    .flatMap((l) => l.cells.map((c) => c.xStart))
    .sort((a, b) => a - b);

  const clusters: number[][] = [];
  const colClusterTolerance = 22;

  for (const x of starts) {
    const last = clusters[clusters.length - 1];
    if (!last || x - last[last.length - 1]! > colClusterTolerance) {
      clusters.push([x]);
    } else {
      last.push(x);
    }
  }

  // Representative xStart for each column (minimum xStart in cluster)
  return clusters.map((c) => c[0]!);
}

function assignCellToColumn(cell: LineCell, colStarts: number[]): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < colStarts.length; i++) {
    const dist = Math.abs(cell.xStart - colStarts[i]!);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function extractBlocksFromPageLines(
  lines: VisualLine[],
  pageNumber: number,
  currentHeading: { value: string | undefined },
): ParsedBlock[] {
  if (lines.length === 0) return [];

  const heights = lines.map((l) => l.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] ?? 10;

  const blocks: ParsedBlock[] = [];
  let paragraphBuf: string[] = [];

  const flushParagraph = (): void => {
    if (paragraphBuf.length === 0) return;
    const text = paragraphBuf.join(' ').replace(/\s+/g, ' ').trim();
    if (text) {
      blocks.push({
        type: 'paragraph',
        pageNumber,
        heading: currentHeading.value,
        content: text,
      });
    }
    paragraphBuf = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    // Detect contiguous multi-cell table block (>= 2 consecutive lines with >= 2 cells)
    if (line.cells.length >= 2) {
      let j = i;
      while (j < lines.length && lines[j]!.cells.length >= 2) {
        j++;
      }

      const candidateLines = lines.slice(i, j);
      if (candidateLines.length >= 2) {
        const colStarts = clusterTableColumns(candidateLines);
        if (colStarts.length >= 2) {
          flushParagraph();
          const matrix: string[][] = candidateLines.map((rowLine) => {
            const row = Array.from({ length: colStarts.length }, () => '');
            for (const cell of rowLine.cells) {
              const colIdx = assignCellToColumn(cell, colStarts);
              row[colIdx] = row[colIdx] ? `${row[colIdx]} ${cell.text}` : cell.text;
            }
            return row;
          });

          const totalCells = matrix.length * colStarts.length;
          const filledCells = matrix.flat().filter((c) => c.trim().length > 0).length;
          if (filledCells / Math.max(1, totalCells) >= 0.4) {
            blocks.push({
              type: 'table',
              pageNumber,
              heading: currentHeading.value,
              content: formatMarkdownTable(matrix),
            });
            i = j;
            continue;
          }
        }
      }
    }

    const lineText = line.cells.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
    if (!lineText) {
      flushParagraph();
      i++;
      continue;
    }

    const isLikelyHeading =
      lineText.length <= 100 &&
      (line.height >= medianHeight * 1.18 ||
        /^(?:section|article|chapter|appendix)\s+[a-z0-9]+/i.test(lineText) ||
        /^\d+(?:\.\d+){0,2}\s+[A-Z][A-Za-z0-9\s,&/-]{2,60}$/.test(lineText));

    if (isLikelyHeading) {
      flushParagraph();
      currentHeading.value = lineText;
      blocks.push({
        type: 'heading',
        pageNumber,
        heading: lineText,
        content: lineText,
      });
    } else {
      paragraphBuf.push(lineText);
      // Break paragraphs on large vertical gaps
      const nextLine = lines[i + 1];
      if (nextLine && line.y - nextLine.y > line.height * 1.75) {
        flushParagraph();
      }
    }

    i++;
  }

  flushParagraph();
  return blocks;
}

async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    verbosity: 0,
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const allBlocks: ParsedBlock[] = [];
  const currentHeading: { value: string | undefined } = { value: undefined };

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const rawItems: RawTextItem[] = [];

    for (const item of textContent.items) {
      if (!('str' in item) || typeof item.str !== 'string') continue;
      if (!item.str.trim()) continue;
      const tr = item.transform as number[];
      const x = tr[4] ?? 0;
      const y = tr[5] ?? 0;
      const height = item.height && item.height > 0 ? item.height : Math.abs(tr[3] ?? 10);
      rawItems.push({
        str: item.str,
        x,
        y,
        width: item.width ?? 0,
        height,
      });
    }

    const visualLines = buildVisualLines(rawItems);
    const pageBlocks = extractBlocksFromPageLines(visualLines, pageNum, currentHeading);
    allBlocks.push(...pageBlocks);
  }

  await pdf.destroy();
  return finalizeParsedDocument(allBlocks, pageCount);
}

function htmlTableToMarkdown(tableHtml: string): string {
  const rowMatches = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows: string[][] = [];
  for (const rowMatch of rowMatches) {
    const rowContent = rowMatch[1] ?? '';
    const cellMatches = [...rowContent.matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)];
    const cells = cellMatches.map((m) =>
      (m[1] ?? '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    if (cells.length > 0) rows.push(cells);
  }
  return formatMarkdownTable(rows);
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  const result = await mammoth.convertToHtml({ buffer });
  const html = result.value;

  const blocks: ParsedBlock[] = [];
  let currentHeading: string | undefined;

  // Split HTML sequentially around tables, headings, and paragraphs
  const tokenRegex =
    /<table[^>]*>[\s\S]*?<\/table>|<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>|<p[^>]*>[\s\S]*?<\/p>|<li[^>]*>[\s\S]*?<\/li>/gi;

  const matches = html.match(tokenRegex) ?? [];
  for (const node of matches) {
    if (/^<table/i.test(node)) {
      const mdTable = htmlTableToMarkdown(node);
      if (mdTable) {
        blocks.push({ type: 'table', pageNumber: 1, heading: currentHeading, content: mdTable });
      }
    } else if (/^<h[1-6]/i.test(node)) {
      const headingText = decodeHtmlEntities(node.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (headingText) {
        currentHeading = headingText;
        blocks.push({
          type: 'heading',
          pageNumber: 1,
          heading: headingText,
          content: headingText,
        });
      }
    } else {
      const text = decodeHtmlEntities(node.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (text) {
        const prefix = /^<li/i.test(node) ? '- ' : '';
        blocks.push({
          type: 'paragraph',
          pageNumber: 1,
          heading: currentHeading,
          content: `${prefix}${text}`,
        });
      }
    }
  }

  return finalizeParsedDocument(blocks, 1);
}

function parseCsvDocument(buffer: Buffer, delimiter: string): ParsedDocument {
  const raw = buffer.toString('utf8');
  const records = parseCsv(raw, {
    delimiter,
    skip_empty_lines: true,
    relax_column_count: true,
  }) as string[][];

  const blocks: ParsedBlock[] = [];
  if (records.length > 0) {
    blocks.push({
      type: 'table',
      pageNumber: 1,
      content: formatMarkdownTable(records),
    });
  }
  return finalizeParsedDocument(blocks, 1);
}

function parseMarkdownOrText(buffer: Buffer): ParsedDocument {
  const text = buffer.toString('utf8').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const blocks: ParsedBlock[] = [];

  let currentHeading: string | undefined;
  let currentPage = 1;
  let paragraphLines: string[] = [];
  let tableLines: string[] = [];

  const flushParagraph = (): void => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) {
      blocks.push({
        type: 'paragraph',
        pageNumber: currentPage,
        heading: currentHeading,
        content: joined,
      });
    }
    paragraphLines = [];
  };

  const flushTable = (): void => {
    if (tableLines.length === 0) return;
    blocks.push({
      type: 'table',
      pageNumber: currentPage,
      heading: currentHeading,
      content: tableLines.join('\n'),
    });
    tableLines = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    // Support explicit page-break markers if present
    if (trimmed === '\f' || /^---\s*page\s+\d+\s*---$/i.test(trimmed)) {
      flushParagraph();
      flushTable();
      currentPage++;
      continue;
    }

    if (/^\|.*\|$/.test(trimmed)) {
      flushParagraph();
      tableLines.push(trimmed);
      continue;
    } else if (tableLines.length > 0) {
      flushTable();
    }

    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      currentHeading = headingMatch[1]!.trim();
      blocks.push({
        type: 'heading',
        pageNumber: currentPage,
        heading: currentHeading,
        content: currentHeading,
      });
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    paragraphLines.push(trimmed);
  }

  flushParagraph();
  flushTable();

  return finalizeParsedDocument(blocks, currentPage);
}

function finalizeParsedDocument(blocks: ParsedBlock[], pageCount: number): ParsedDocument {
  const headings: string[] = [];
  const seenHeadings = new Set<string>();
  let tableCount = 0;

  for (const block of blocks) {
    if (block.type === 'table') tableCount++;
    if (block.type === 'heading' && !seenHeadings.has(block.content)) {
      seenHeadings.add(block.content);
      headings.push(block.content);
    }
  }

  const plainText = blocks.map((b) => b.content).join('\n\n');
  const wordCount = plainText.trim() ? plainText.trim().split(/\s+/).length : 0;

  return {
    blocks,
    pageCount: Math.max(1, pageCount),
    wordCount,
    tableCount,
    headings: headings.slice(0, 30),
    plainText,
  };
}

export async function parseUploadedDocument(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
): Promise<ParsedDocument> {
  const ext = path.extname(originalFilename).toLowerCase();

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    return parsePdf(buffer);
  }

  if (
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return parseDocx(buffer);
  }

  if (ext === '.csv' || mimeType === 'text/csv') {
    return parseCsvDocument(buffer, ',');
  }

  if (ext === '.tsv' || mimeType === 'text/tab-separated-values') {
    return parseCsvDocument(buffer, '\t');
  }

  if (
    ext === '.txt' ||
    ext === '.md' ||
    ext === '.markdown' ||
    ext === '.json' ||
    mimeType.startsWith('text/')
  ) {
    return parseMarkdownOrText(buffer);
  }

  throw new HttpError(
    400,
    `Unsupported file format (${ext || mimeType}). Supported formats: PDF, DOCX, CSV, TSV, MD, TXT.`,
    'UNSUPPORTED_FORMAT',
  );
}
