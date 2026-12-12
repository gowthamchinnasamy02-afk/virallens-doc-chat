import crypto from 'node:crypto';
import type { AppConfig } from '../config.js';

export interface EmbeddingResult {
  vectors: number[][];
  providerKey: string;
}

const LOCAL_DIM = 384;

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'he',
  'in', 'is', 'it', 'its', 'of', 'on', 'that', 'the', 'to', 'was', 'were',
  'will', 'with', 'this', 'these', 'those', 'or', 'if', 'not', 'but', 'can',
  'could', 'would', 'should', 'what', 'which', 'who', 'whom', 'when', 'where',
  'why', 'how', 'do', 'does', 'did', 'have', 'had', 'about', 'into', 'than',
]);

export function tokenizeForSearch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[`*_~|]/g, ' ')
    .split(/[^a-z0-9.$%-]+/i)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function hashFeature(feature: string): { index: number; sign: number } {
  const digest = crypto.createHash('blake2b512').update(feature).digest();
  const index = digest.readUInt32LE(0) % LOCAL_DIM;
  const sign = (digest[4]! & 1) === 0 ? 1 : -1;
  return { index, sign };
}

export function embedLocalText(text: string): number[] {
  const vec = new Float64Array(LOCAL_DIM);
  const tokens = tokenizeForSearch(text);

  if (tokens.length === 0) {
    return Array.from(vec);
  }

  const addFeature = (feat: string, weight: number): void => {
    const { index, sign } = hashFeature(feat);
    vec[index] = (vec[index] ?? 0) + sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    // Numbers, codes, and longer domain words get stronger weights
    const isNumericOrCode = /\d/.test(tok);
    const wordWeight = isNumericOrCode ? 2.2 : Math.min(2.0, 1.0 + tok.length * 0.08);
    addFeature(`w:${tok}`, wordWeight);

    // Simple suffix-stripped stem feature for recall across inflections
    const stem = tok.replace(/(ing|ed|es|s|ment|tion|ly)$/i, '');
    if (stem.length >= 3 && stem !== tok) {
      addFeature(`s:${stem}`, 1.1);
    }

    // Word bigrams capture phrase context (e.g. "refund window", "annual fee")
    if (i + 1 < tokens.length) {
      addFeature(`b:${tok}_${tokens[i + 1]!}`, 1.3);
    }

    // Character 4-grams help with partial matches & slight typos
    if (tok.length >= 5) {
      for (let j = 0; j <= tok.length - 4; j++) {
        addFeature(`c:${tok.slice(j, j + 4)}`, 0.35);
      }
    }
  }

  let norm = 0;
  for (let i = 0; i < LOCAL_DIM; i++) {
    norm += vec[i]! * vec[i]!;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return Array.from(vec);

  const normalized = new Array<number>(LOCAL_DIM);
  for (let i = 0; i < LOCAL_DIM; i++) {
    normalized[i] = Number((vec[i]! / norm).toFixed(6));
  }
  return normalized;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export class EmbeddingService {
  constructor(private readonly config: AppConfig) {}

  public resolveProviderKey(): string {
    const mode = this.config.llmProvider;
    if (mode === 'extractive') return 'local:v1';
    if ((mode === 'auto' || mode === 'openai') && this.config.openaiApiKey) {
      return `openai:${this.config.openaiEmbedModel}`;
    }
    if ((mode === 'auto' || mode === 'gemini') && this.config.geminiApiKey) {
      return `gemini:${this.config.geminiEmbedModel}`;
    }
    if (mode === 'ollama') {
      return `ollama:${this.config.ollamaEmbedModel}`;
    }
    return 'local:v1';
  }

  public async embedTexts(texts: string[], forcedProviderKey?: string): Promise<EmbeddingResult> {
    if (texts.length === 0) {
      return { vectors: [], providerKey: forcedProviderKey ?? this.resolveProviderKey() };
    }

    const providerKey = forcedProviderKey ?? this.resolveProviderKey();

    try {
      if (providerKey.startsWith('openai:') && this.config.openaiApiKey) {
        const model = providerKey.slice('openai:'.length);
        const vectors = await this.embedWithOpenAI(texts, model);
        return { vectors, providerKey };
      }
      if (providerKey.startsWith('gemini:') && this.config.geminiApiKey) {
        const model = providerKey.slice('gemini:'.length);
        const vectors = await this.embedWithGemini(texts, model);
        return { vectors, providerKey };
      }
      if (providerKey.startsWith('ollama:')) {
        const model = providerKey.slice('ollama:'.length);
        const vectors = await this.embedWithOllama(texts, model);
        return { vectors, providerKey };
      }
    } catch (err) {
      console.warn(
        `[EmbeddingService] Provider ${providerKey} failed, falling back to local embeddings:`,
        err instanceof Error ? err.message : err,
      );
    }

    return {
      vectors: texts.map((t) => embedLocalText(t)),
      providerKey: 'local:v1',
    };
  }

  private async embedWithOpenAI(texts: string[], model: string): Promise<number[][]> {
    const vectors: number[][] = [];
    // Batch up to 64 chunks per request
    for (let i = 0; i < texts.length; i += 64) {
      const batch = texts.slice(i, i + 64);
      const res = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.openaiApiKey}`,
        },
        body: JSON.stringify({ model, input: batch }),
      });
      if (!res.ok) {
        throw new Error(`OpenAI embeddings error (${res.status}): ${await res.text()}`);
      }
      const data = (await res.json()) as { data: Array<{ embedding: number[]; index: number }> };
      const sorted = [...data.data].sort((a, b) => a.index - b.index);
      for (const item of sorted) {
        vectors.push(item.embedding);
      }
    }
    return vectors;
  }

  private async embedWithGemini(texts: string[], model: string): Promise<number[][]> {
    const vectors: number[][] = [];
    for (const text of texts) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model,
      )}:embedContent?key=${encodeURIComponent(this.config.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: { parts: [{ text }] },
        }),
      });
      if (!res.ok) {
        throw new Error(`Gemini embeddings error (${res.status}): ${await res.text()}`);
      }
      const data = (await res.json()) as { embedding: { values: number[] } };
      vectors.push(data.embedding.values);
    }
    return vectors;
  }

  private async embedWithOllama(texts: string[], model: string): Promise<number[][]> {
    const vectors: number[][] = [];
    for (const text of texts) {
      const res = await fetch(`${this.config.ollamaBaseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt: text }),
      });
      if (!res.ok) {
        throw new Error(`Ollama embeddings error (${res.status})`);
      }
      const data = (await res.json()) as { embedding: number[] };
      vectors.push(data.embedding);
    }
    return vectors;
  }
}
