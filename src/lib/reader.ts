import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ThinkingLevel, Type, type GenerateContentConfig } from "@google/genai";
import {
  getDataDir,
  getReaderSettings,
  importReaderWordsToVocab,
  recordLearningLog,
} from "./db";
import { getGeminiClient } from "./gemini";
import {
  ARTICLE_PRESETS,
  type LookupWordCard,
  type ReaderArticleMeta,
  type SentenceAnalysisCard,
} from "./readerTypes";

/* ---------- In-Memory Caches (mtime/size validated + LRU bounded) ---------- */

interface MetaCacheEntry {
  mtimeMs: number;
  size: number;
  meta: ReaderArticleMeta;
}

interface ArticleCacheEntry {
  mtimeMs: number;
  size: number;
  meta: ReaderArticleMeta;
  body: string;
}

interface JsonCacheEntry<T> {
  mtimeMs: number;
  size: number;
  data: T;
}

interface ReaderRuntimeCache {
  metaByPath: Map<string, MetaCacheEntry>;
  articleByPath: Map<string, ArticleCacheEntry>;
  translationsByPath: Map<string, JsonCacheEntry<Record<string, string>>>;
  draftsCache: {
    filePath: string;
    mtimeMs: number;
    size: number;
    data: Record<string, LookupWordCard[]>;
  } | null;
  lookupCache: Map<string, LookupWordCard>;
  lookupInFlight: Map<string, Promise<LookupWordCard>>;
  analyzeCache: Map<string, SentenceAnalysisCard>;
  analyzeInFlight: Map<string, Promise<SentenceAnalysisCard>>;
  unsupportedThinkingModels: Set<string>;
  ensuredDirs: Set<string>;
}

declare global {
  var __otyaReaderCache: ReaderRuntimeCache | undefined;
}

function getCache(): ReaderRuntimeCache {
  if (!globalThis.__otyaReaderCache) {
    globalThis.__otyaReaderCache = {
      metaByPath: new Map(),
      articleByPath: new Map(),
      translationsByPath: new Map(),
      draftsCache: null,
      lookupCache: new Map(),
      lookupInFlight: new Map(),
      analyzeCache: new Map(),
      analyzeInFlight: new Map(),
      unsupportedThinkingModels: new Set(),
      ensuredDirs: new Set(),
    };
  }
  return globalThis.__otyaReaderCache;
}

function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  const val = map.get(key);
  if (val !== undefined) {
    map.delete(key);
    map.set(key, val);
  }
  return val;
}

function lruSet<K, V>(map: Map<K, V>, key: K, val: V, maxSize: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

const MAX_ARTICLE_CACHE = 32;
const MAX_TRANSLATION_CACHE = 64;
const MAX_LOOKUP_CACHE = 256;
const MAX_ANALYZE_CACHE = 128;
const FRONTMATTER_PEEK_BYTES = 4096;

function ensureDir(dir: string) {
  const cache = getCache();
  if (cache.ensuredDirs.has(dir)) return;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  cache.ensuredDirs.add(dir);
}

export function getArticlesDir(): string {
  const cfg = getReaderSettings();
  if (cfg.obsidianArticlesDir && fs.existsSync(cfg.obsidianArticlesDir)) {
    return cfg.obsidianArticlesDir;
  }
  const dir = path.join(getDataDir(), "reader", "articles");
  ensureDir(dir);
  return dir;
}

export function getDefaultExportsDir(): string {
  const desktopDir = path.join(os.homedir(), "Desktop");
  if (fs.existsSync(desktopDir)) {
    const dir = path.join(desktopDir, "Otya English Anki CSV");
    try {
      ensureDir(dir);
      return dir;
    } catch {
      // Fallback to app data directory if Desktop is not writable
    }
  }
  const fallback = path.join(getDataDir(), "reader", "exports");
  ensureDir(fallback);
  return fallback;
}

export function getExportsDir(): string {
  const cfg = getReaderSettings();
  if (cfg.exportDir) {
    try {
      ensureDir(cfg.exportDir);
      return cfg.exportDir;
    } catch {
      // Fallback to default Desktop export directory
    }
  }
  return getDefaultExportsDir();
}

function getTranslationsDir(): string {
  const dir = path.join(getDataDir(), "reader", "translations");
  ensureDir(dir);
  return dir;
}

function getDraftsFile(): string {
  const dir = path.join(getDataDir(), "reader");
  ensureDir(dir);
  return path.join(dir, "drafts.json");
}

function getSavedWordsFile(): string {
  const dir = path.join(getDataDir(), "reader");
  ensureDir(dir);
  return path.join(dir, "saved_words.json");
}

function seedWelcomeArticle(dir: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const fileName = `${today}_welcome-to-otya-english.md`;
  const welcomeMd = `---
title: "How Deliberate Reading Turns Passive Vocabulary into Active Fluency"
source: "Otya English Guide"
url: "https://example.com/otya-english-welcome"
published: "${today}"
collected: "${today}"
status: "unread"
category: "Welcome"
full_text: "true"
---

## Executive Summary
英語の記事を毎日少しずつ読み、文脈の中で出会った表現を自分の単語帳と英作文トレーニングへ循環させることで、受動語彙を「実際に使える能動語彙」へ変える学習法を紹介するウェルカム記事です。単語をクリックしてAI解説を試したり、各段落末の「訳」ボタンを押して使い心地を確認してみてください。

## Full Article Text
Reading authentic English articles every day is one of the most reliable ways to expand your vocabulary, yet many learners struggle to bridge the gap between recognizing a word on the page and actually using it in speech or writing.

The obstacle is rarely a lack of motivation—it is friction. When looking up an unfamiliar idiom forces you to juggle dictionaries, spreadsheets, and flashcards, your concentration fractures and reading begins to feel like a chore.

A sustainable routine removes that friction. By inspecting nuances directly beside the sentence that taught them to you, memory anchors itself to a vivid context rather than an isolated definition.

Once you finish an article, transferring those captured expressions into active composition practice closes the loop. Instead of merely recognizing words passively, you begin to deploy them with confidence and precision.
`;
  fs.writeFileSync(path.join(dir, fileName), welcomeMd, "utf-8");
  return fileName;
}

function parseFrontmatterLines(header: string): Record<string, string> {
  const meta: Record<string, string> = {};
  let start = 0;
  const len = header.length;
  while (start <= len) {
    let end = header.indexOf("\n", start);
    if (end === -1) end = len;
    let line = header.slice(start, end);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    const idx = line.indexOf(":");
    if (idx > 0) {
      const key = line.slice(0, idx).trim();
      let val = line.slice(idx + 1).trim();
      if (
        val.length >= 2 &&
        ((val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'")))
      ) {
        val = val.slice(1, -1);
      }
      meta[key] = val;
    }
    start = end + 1;
  }
  return meta;
}

export function parseFrontmatter(text: string): {
  meta: Record<string, string>;
  body: string;
} {
  let headerStart = -1;
  if (text.startsWith("---\n")) {
    headerStart = 4;
  } else if (text.startsWith("---\r\n")) {
    headerStart = 5;
  } else {
    return { meta: {}, body: text };
  }

  let searchFrom = headerStart;
  while (searchFrom < text.length) {
    const closeIdx = text.indexOf("\n---", searchFrom);
    if (closeIdx === -1) return { meta: {}, body: text };

    const afterDashes = closeIdx + 4;
    const nextChar = text[afterDashes];
    let bodyStart = -1;
    if (nextChar === undefined) {
      bodyStart = afterDashes;
    } else if (nextChar === "\n") {
      bodyStart = afterDashes + 1;
    } else if (nextChar === "\r" && text[afterDashes + 1] === "\n") {
      bodyStart = afterDashes + 2;
    }

    if (bodyStart !== -1) {
      const headerEnd =
        closeIdx > headerStart && text[closeIdx - 1] === "\r"
          ? closeIdx - 1
          : closeIdx;
      const header = text.slice(headerStart, headerEnd);
      return {
        meta: parseFrontmatterLines(header),
        body: text.slice(bodyStart),
      };
    }

    searchFrom = afterDashes;
  }

  return { meta: {}, body: text };
}

function buildArticleMeta(
  file: string,
  meta: Record<string, string>
): ReaderArticleMeta {
  return {
    file,
    title: meta.title || file.replace(/\.md$/, ""),
    source: meta.source || "Article",
    url: meta.url || "",
    published: meta.published || "",
    collected: meta.collected || "",
    status: meta.status === "read" ? "read" : "unread",
    category: meta.category || "",
    full_text: String(meta.full_text ?? "true") !== "false",
  };
}

/**
 * Reads only the frontmatter header (first 4KB) of a markdown file to avoid
 * reading full article bodies when listing articles.
 */
function readArticleMetaFromDisk(
  fullPath: string,
  file: string,
  size: number
): ReaderArticleMeta {
  if (size <= FRONTMATTER_PEEK_BYTES) {
    const raw = fs.readFileSync(fullPath, "utf-8");
    return buildArticleMeta(file, parseFrontmatter(raw).meta);
  }

  const fd = fs.openSync(fullPath, "r");
  let peek: string;
  try {
    const buf = Buffer.allocUnsafe(FRONTMATTER_PEEK_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, FRONTMATTER_PEEK_BYTES, 0);
    peek = buf.subarray(0, bytesRead).toString("utf-8");
  } finally {
    fs.closeSync(fd);
  }

  if (!peek.startsWith("---\n") && !peek.startsWith("---\r\n")) {
    return buildArticleMeta(file, {});
  }

  const headerStart = peek.startsWith("---\r\n") ? 5 : 4;
  const closeIdx = peek.indexOf("\n---", headerStart);
  if (closeIdx !== -1) {
    const after = peek[closeIdx + 4];
    if (after === undefined || after === "\n" || after === "\r") {
      const headerEnd =
        closeIdx > headerStart && peek[closeIdx - 1] === "\r"
          ? closeIdx - 1
          : closeIdx;
      return buildArticleMeta(
        file,
        parseFrontmatterLines(peek.slice(headerStart, headerEnd))
      );
    }
  }

  // Fallback for unusually large frontmatter (>4KB)
  const raw = fs.readFileSync(fullPath, "utf-8");
  return buildArticleMeta(file, parseFrontmatter(raw).meta);
}

export function listReaderArticles(): ReaderArticleMeta[] {
  const dir = getArticlesDir();
  const cache = getCache();

  let entries = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md") && !f.startsWith("00 - "));

  if (entries.length === 0) {
    entries = [seedWelcomeArticle(dir)];
  }

  entries.sort().reverse();

  const dirPrefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
  const activePaths = new Set<string>();
  const result: ReaderArticleMeta[] = [];

  for (const file of entries) {
    const fullPath = `${dirPrefix}${file}`;
    activePaths.add(fullPath);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }

    const cached = cache.metaByPath.get(fullPath);
    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      result.push(cached.meta);
      continue;
    }

    const meta = readArticleMetaFromDisk(fullPath, file, stat.size);
    cache.metaByPath.set(fullPath, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      meta,
    });
    result.push(meta);
  }

  // Prune deleted files within this directory from metadata cache
  for (const cachedPath of cache.metaByPath.keys()) {
    if (cachedPath.startsWith(dirPrefix) && !activePaths.has(cachedPath)) {
      cache.metaByPath.delete(cachedPath);
      cache.articleByPath.delete(cachedPath);
    }
  }

  return result;
}

function safeArticlePath(file: string): string {
  const base = getArticlesDir();
  const clean = path.basename(file);
  const full = path.join(base, clean);
  if (!clean.endsWith(".md") || !fs.existsSync(full)) {
    throw new Error("記事ファイルが見つかりません");
  }
  return full;
}

function loadTranslationsForFile(file: string): Record<string, string> {
  const p = path.join(getTranslationsDir(), `${path.basename(file)}.json`);
  const cache = getCache();
  let stat: fs.Stats;
  try {
    stat = fs.statSync(p);
  } catch {
    cache.translationsByPath.delete(p);
    return {};
  }

  const cached = lruGet(cache.translationsByPath, p);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.data;
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(p, "utf-8")) as Record<
      string,
      string
    >;
    lruSet(
      cache.translationsByPath,
      p,
      { mtimeMs: stat.mtimeMs, size: stat.size, data: parsed },
      MAX_TRANSLATION_CACHE
    );
    return parsed;
  } catch {
    return {};
  }
}

function saveTranslationsForFile(file: string, map: Record<string, string>) {
  const p = path.join(getTranslationsDir(), `${path.basename(file)}.json`);
  const copy = { ...map };
  fs.writeFileSync(p, JSON.stringify(copy), "utf-8");
  try {
    const stat = fs.statSync(p);
    lruSet(
      getCache().translationsByPath,
      p,
      { mtimeMs: stat.mtimeMs, size: stat.size, data: copy },
      MAX_TRANSLATION_CACHE
    );
  } catch {
    getCache().translationsByPath.delete(p);
  }
}

function loadAllDrafts(): Record<string, LookupWordCard[]> {
  const p = getDraftsFile();
  const cache = getCache();
  let stat: fs.Stats;
  try {
    stat = fs.statSync(p);
  } catch {
    if (cache.draftsCache?.filePath === p) cache.draftsCache = null;
    return {};
  }

  if (
    cache.draftsCache &&
    cache.draftsCache.filePath === p &&
    cache.draftsCache.mtimeMs === stat.mtimeMs &&
    cache.draftsCache.size === stat.size
  ) {
    return cache.draftsCache.data;
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(p, "utf-8")) as Record<
      string,
      LookupWordCard[]
    >;
    cache.draftsCache = {
      filePath: p,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      data: parsed,
    };
    return parsed;
  } catch {
    return {};
  }
}

export function saveDraftWords(file: string, words: LookupWordCard[]) {
  const drafts = loadAllDrafts();
  const next: Record<string, LookupWordCard[]> = {
    ...drafts,
    [path.basename(file)]: words,
  };
  const p = getDraftsFile();
  fs.writeFileSync(p, JSON.stringify(next), "utf-8");
  try {
    const stat = fs.statSync(p);
    getCache().draftsCache = {
      filePath: p,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      data: next,
    };
  } catch {
    getCache().draftsCache = null;
  }
}

function loadCachedArticle(file: string): {
  baseName: string;
  article: ArticleCacheEntry;
} {
  const full = safeArticlePath(file);
  const baseName = path.basename(file);
  const cache = getCache();
  const stat = fs.statSync(full);

  let cachedArticle = lruGet(cache.articleByPath, full);
  if (
    !cachedArticle ||
    cachedArticle.mtimeMs !== stat.mtimeMs ||
    cachedArticle.size !== stat.size
  ) {
    const raw = fs.readFileSync(full, "utf-8");
    const { meta, body } = parseFrontmatter(raw);
    const parsedMeta = buildArticleMeta(baseName, meta);
    cachedArticle = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      meta: parsedMeta,
      body,
    };
    lruSet(cache.articleByPath, full, cachedArticle, MAX_ARTICLE_CACHE);
    cache.metaByPath.set(full, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      meta: parsedMeta,
    });
  }

  return { baseName, article: cachedArticle };
}

/**
 * Lightweight cached article body lookup that skips reading translations and drafts JSON.
 */
export function getReaderArticleBody(file: string): string {
  return loadCachedArticle(file).article.body;
}

function loadAllSavedWords(): Record<string, LookupWordCard[]> {
  const p = getSavedWordsFile();
  try {
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, "utf-8")) as Record<
      string,
      LookupWordCard[]
    >;
  } catch {
    return {};
  }
}

export function saveArticleSavedWords(file: string, words: LookupWordCard[]) {
  if (!words.length) return;
  const baseName = path.basename(file);
  const all = loadAllSavedWords();
  const prev = all[baseName] || [];
  const seen = new Set(prev.map((w) => w.expression.trim().toLowerCase()));
  const merged = [...prev];
  for (const w of words) {
    const key = w.expression.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(w);
  }
  const next = { ...all, [baseName]: merged };
  fs.writeFileSync(getSavedWordsFile(), JSON.stringify(next), "utf-8");
}

export function getReaderArticle(file: string) {
  const { baseName, article: cachedArticle } = loadCachedArticle(file);
  const translations = loadTranslationsForFile(baseName);
  const drafts = loadAllDrafts();
  const saved = loadAllSavedWords();
  return {
    file: baseName,
    meta: cachedArticle.meta,
    body: cachedArticle.body,
    translations,
    draft_words: drafts[baseName] || [],
    saved_words: saved[baseName] || [],
  };
}

/* ---------- HTML & RSS Extraction ---------- */

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) =>
      String.fromCharCode(parseInt(n, 16))
    );
}

function htmlToParagraphs(html: string): {
  title: string;
  paragraphs: string[];
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
  );
  const title = decodeEntities(
    (ogTitle?.[1] || titleMatch?.[1] || "Untitled Article").trim()
  );

  let cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");

  const articleMatch =
    cleaned.match(/<article[\s\S]*?<\/article>/i) ||
    cleaned.match(/<main[\s\S]*?<\/main>/i);
  if (articleMatch) cleaned = articleMatch[0];

  const paragraphs: string[] = [];
  const blockRe = /<(p|h2|h3|blockquote|li)[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(cleaned)) !== null) {
    const tag = m[1].toLowerCase();
    const text = decodeEntities(
      m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    );
    if (!text) continue;
    if (tag === "p" && text.length < 40) continue;
    if (tag === "li" && text.length < 25) continue;
    if (!/[A-Za-z]{3,}/.test(text)) continue;
    if (tag === "h2") paragraphs.push(`## ${text}`);
    else if (tag === "h3") paragraphs.push(`### ${text}`);
    else if (tag === "blockquote") paragraphs.push(`> ${text}`);
    else paragraphs.push(text);
  }
  return { title, paragraphs };
}

interface FeedItem {
  title: string;
  link: string;
  published: string;
  source: string;
}

async function fetchRssItems(
  feedUrl: string,
  sourceName: string
): Promise<FeedItem[]> {
  const res = await fetch(feedUrl, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; OtyaEnglish/1.0)" },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const items: FeedItem[] = [];

  // RSS <item>
  const itemRe = /<item[\s>]([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const chunk = m[1];
    const title = decodeEntities(
      (chunk.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").trim()
    );
    const link = decodeEntities(
      (chunk.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || "").trim()
    );
    const pub = (
      chunk.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || ""
    ).trim();
    if (title && link.startsWith("http")) {
      items.push({ title, link, published: pub, source: sourceName });
    }
  }

  // Atom <entry>
  if (items.length === 0) {
    const entryRe = /<entry[\s>]([\s\S]*?)<\/entry>/gi;
    while ((m = entryRe.exec(xml)) !== null) {
      const chunk = m[1];
      const title = decodeEntities(
        (chunk.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").trim()
      );
      const link = decodeEntities(
        (
          chunk.match(/<link[^>]+href=["'](https?:[^"']+)["']/i)?.[1] || ""
        ).trim()
      );
      const pub = (
        chunk.match(
          /<(?:published|updated)[^>]*>([\s\S]*?)<\/(?:published|updated)>/i
        )?.[1] || ""
      ).trim();
      if (title && link) {
        items.push({ title, link, published: pub, source: sourceName });
      }
    }
  }
  return items.slice(0, 12);
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56) || "article"
  );
}

/* ---------- Gemini Helpers (Low-Latency ThinkingConfig + Safe Fallback) ---------- */

function buildThinkingConfig(
  model: string,
  level: "minimal" | "low"
): GenerateContentConfig["thinkingConfig"] | undefined {
  const lower = model.toLowerCase();
  if (getCache().unsupportedThinkingModels.has(lower)) return undefined;

  if (/^gemini-3(\.\d+)?-/.test(lower) || lower.includes("gemini-3")) {
    return {
      thinkingLevel:
        level === "minimal" ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
    };
  }
  if (/^gemini-2\.5-flash/.test(lower)) {
    return {
      thinkingBudget: level === "minimal" ? 0 : 256,
    };
  }
  return undefined;
}

async function generateFastContent(params: {
  contents: string;
  config?: GenerateContentConfig;
  thinkingMode?: "minimal" | "low";
}) {
  const { ai, model } = getGeminiClient();
  const thinkingConfig = params.thinkingMode
    ? buildThinkingConfig(model, params.thinkingMode)
    : undefined;

  const baseConfig: GenerateContentConfig = {
    ...(params.config || {}),
    ...(thinkingConfig ? { thinkingConfig } : {}),
  };

  try {
    return await ai.models.generateContent({
      model,
      contents: params.contents,
      config: baseConfig,
    });
  } catch (err) {
    // Fallback cleanly if a custom/older model rejects thinkingConfig
    if (thinkingConfig) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        /thinking|INVALID_ARGUMENT|400|not supported|unknown field/i.test(msg)
      ) {
        getCache().unsupportedThinkingModels.add(model.toLowerCase());
        const retryConfig: GenerateContentConfig = { ...(params.config || {}) };
        return await ai.models.generateContent({
          model,
          contents: params.contents,
          config: retryConfig,
        });
      }
    }
    throw err;
  }
}

/**
 * Extracts a focused sentence window around the target word when a full
 * long paragraph is passed, keeping context accurate while minimizing prompt tokens.
 */
function focusSentenceWindow(word: string, text: string, maxLen = 480): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;

  const lowerText = trimmed.toLowerCase();
  const lowerWord = word.trim().toLowerCase();
  const hit = lowerText.indexOf(lowerWord);
  if (hit === -1) return trimmed.slice(0, maxLen);

  // Expand to enclosing sentence boundaries
  let start = Math.max(0, hit - 200);
  const prevStop = trimmed.lastIndexOf(". ", hit);
  if (prevStop !== -1 && hit - prevStop <= 260) {
    start = prevStop + 2;
  }
  let end = Math.min(trimmed.length, hit + lowerWord.length + 220);
  const nextStop = trimmed.indexOf(". ", hit + lowerWord.length);
  if (nextStop !== -1 && nextStop - start <= maxLen) {
    end = nextStop + 1;
  }
  return trimmed.slice(start, end).trim();
}

async function summarizeArticleJa(
  title: string,
  bodyText: string
): Promise<string> {
  try {
    const res = await generateFastContent({
      contents: `次の英語記事の要点を、日本語で3〜4文の簡潔なサマリーにまとめてください。\n\nタイトル: ${title}\n\n本文抜粋:\n${bodyText.slice(0, 6000)}`,
      config: { temperature: 0.2 },
      thinkingMode: "minimal",
    });
    return (res.text || "").trim();
  } catch {
    return "";
  }
}

export async function fetchAndSaveArticle(params: {
  targetId?: string;
  customUrl?: string;
}): Promise<{ file: string; title: string; source: string }> {
  const cfg = getReaderSettings();
  const existing = listReaderArticles();
  const existingUrls = new Set(existing.map((a) => a.url));

  let chosenUrl = (params.customUrl || "").trim();
  let chosenTitle = "";
  let chosenSource = "";
  let chosenCategory = "Custom";
  let chosenPublished = new Date().toISOString().slice(0, 10);

  if (!chosenUrl) {
    // Build candidate RSS feeds from selected presets & custom RSS sources
    const feeds: Array<{ name: string; url: string; category: string }> = [];

    if (params.targetId && params.targetId !== "auto") {
      const preset = ARTICLE_PRESETS.find((p) => p.id === params.targetId);
      if (preset) {
        for (const f of preset.rssFeeds)
          feeds.push({ ...f, category: preset.label });
      } else {
        const custom = cfg.customSources.find((c) => c.id === params.targetId);
        if (custom && custom.type === "rss") {
          feeds.push({
            name: custom.name,
            url: custom.value,
            category: custom.name,
          });
        } else if (custom && custom.type === "site") {
          const base = custom.value.replace(/\/+$/, "");
          feeds.push({
            name: custom.name,
            url: `${base}/feed/`,
            category: custom.name,
          });
          feeds.push({
            name: custom.name,
            url: `${base}/rss`,
            category: custom.name,
          });
        }
      }
    } else {
      for (const pid of cfg.presetIds) {
        const preset = ARTICLE_PRESETS.find((p) => p.id === pid);
        if (preset) {
          for (const f of preset.rssFeeds)
            feeds.push({ ...f, category: preset.label });
        }
      }
      for (const cs of cfg.customSources.filter((c) => c.enabled)) {
        if (cs.type === "rss") {
          feeds.push({ name: cs.name, url: cs.value, category: cs.name });
        } else if (cs.type === "site") {
          const base = cs.value.replace(/\/+$/, "");
          feeds.push({
            name: cs.name,
            url: `${base}/feed/`,
            category: cs.name,
          });
        }
      }
    }

    // Shuffle feeds for variety
    feeds.sort(() => Math.random() - 0.5);

    // Fetch RSS feeds in small concurrent batches (3 at a time) so slow/dead feeds don't stall discovery
    const BATCH_SIZE = 3;
    for (let i = 0; i < feeds.length && !chosenUrl; i += BATCH_SIZE) {
      const batch = feeds.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(
        batch.map(async (feed) => {
          const items = await fetchRssItems(feed.url, feed.name);
          const fresh = items.find((it) => !existingUrls.has(it.link));
          return fresh ? { feed, fresh } : null;
        })
      );

      for (const r of settled) {
        if (r.status === "fulfilled" && r.value) {
          const { feed, fresh } = r.value;
          chosenUrl = fresh.link;
          chosenTitle = fresh.title;
          chosenSource = fresh.source;
          chosenCategory = feed.category;
          if (fresh.published) {
            const d = new Date(fresh.published);
            if (!Number.isNaN(d.getTime()))
              chosenPublished = d.toISOString().slice(0, 10);
          }
          break;
        }
      }
    }

    // If a custom topic (keyword) was chosen or no RSS returned an article, generate a rich custom English reading essay via Gemini!
    if (!chosenUrl) {
      const customTopic =
        cfg.customSources.find((c) => c.id === params.targetId) ||
        cfg.customSources.find((c) => c.enabled && c.type === "topic");
      const preset =
        ARTICLE_PRESETS.find((p) => p.id === params.targetId) ||
        ARTICLE_PRESETS.find((p) => cfg.presetIds.includes(p.id)) ||
        ARTICLE_PRESETS[0];

      const topicLabel = customTopic
        ? `${customTopic.name} (${customTopic.value})`
        : preset.label;
      const res = await generateFastContent({
        contents: `Write an engaging, publication-grade English feature article (6 to 8 well-crafted paragraphs, ~650 words, Economist / Atlantic style) on a compelling current theme related to: ${topicLabel}.
Return JSON with: title (English), summary_ja (3-sentence Japanese summary), body (English markdown paragraphs).`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary_ja: { type: Type.STRING },
              body: { type: Type.STRING },
            },
            required: ["title", "summary_ja", "body"],
          },
        },
        thinkingMode: "minimal",
      });
      const parsed = JSON.parse(res.text || "{}") as {
        title: string;
        summary_ja: string;
        body: string;
      };
      const today = new Date().toISOString().slice(0, 10);
      const fileName = `${today}_${slugify(parsed.title)}.md`;
      const md = `---
title: "${parsed.title.replace(/"/g, "'")}"
source: "Otya Curated · ${customTopic?.name || preset.label}"
url: ""
published: "${today}"
collected: "${today}"
status: "unread"
category: "${customTopic?.name || preset.label}"
full_text: "true"
---

## Executive Summary
${parsed.summary_ja}

## Full Article Text
${parsed.body}
`;
      const fullPath = path.join(getArticlesDir(), fileName);
      fs.writeFileSync(fullPath, md, "utf-8");
      getCache().metaByPath.delete(fullPath);
      getCache().articleByPath.delete(fullPath);
      return {
        file: fileName,
        title: parsed.title,
        source: customTopic?.name || preset.label,
      };
    }
  }

  // Fetch the chosen URL HTML & extract readable paragraphs
  const pageRes = await fetch(chosenUrl, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!pageRes.ok) {
    throw new Error(`記事ページの取得に失敗しました (HTTP ${pageRes.status})`);
  }
  const html = await pageRes.text();
  const extracted = htmlToParagraphs(html);
  const title = chosenTitle || extracted.title;
  const source =
    chosenSource || new URL(chosenUrl).hostname.replace(/^www\./, "");
  const bodyMd = extracted.paragraphs.join("\n\n");
  const isFull = bodyMd.length > 250;
  const summaryJa = isFull ? await summarizeArticleJa(title, bodyMd) : "";

  const today = new Date().toISOString().slice(0, 10);
  const fileName = `${today}_${slugify(title)}.md`;
  const md = `---
title: "${title.replace(/"/g, "'")}"
source: "${source.replace(/"/g, "'")}"
url: "${chosenUrl}"
published: "${chosenPublished}"
collected: "${today}"
status: "unread"
category: "${chosenCategory.replace(/"/g, "'")}"
full_text: "${isFull ? "true" : "false"}"
---

## Executive Summary
${summaryJa || "（要約は本文から生成できませんでした）"}

## Full Article Text
${isFull ? bodyMd : "この記事はサイト側の制限により全文を抽出できませんでした。上の Original リンクから原文をご覧ください。"}
`;
  const fullPath = path.join(getArticlesDir(), fileName);
  fs.writeFileSync(fullPath, md, "utf-8");
  getCache().metaByPath.delete(fullPath);
  getCache().articleByPath.delete(fullPath);
  return { file: fileName, title, source };
}

/* ---------- Gemini Lookup / Analysis / Translation ---------- */

const LOOKUP_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    expression: { type: Type.STRING },
    ipa: { type: Type.STRING },
    wordtype: { type: Type.STRING },
    context_meaning: { type: Type.STRING },
    meaning: { type: Type.STRING },
    synonyms: { type: Type.ARRAY, items: { type: Type.STRING } },
    core_image: { type: Type.STRING },
    example_en: { type: Type.STRING },
    example_ja: { type: Type.STRING },
    jp_prompt: { type: Type.STRING },
    en_answer: { type: Type.STRING },
    point: { type: Type.STRING },
  },
  required: [
    "expression",
    "ipa",
    "wordtype",
    "context_meaning",
    "meaning",
    "synonyms",
    "core_image",
    "example_en",
    "example_ja",
    "jp_prompt",
    "en_answer",
    "point",
  ],
};

const ANALYZE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    translation: { type: Type.STRING },
    slash_reading: { type: Type.STRING },
    structure: { type: Type.ARRAY, items: { type: Type.STRING } },
    key_terms: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING },
          meaning: { type: Type.STRING },
        },
        required: ["term", "meaning"],
      },
    },
  },
  required: ["translation", "slash_reading", "structure", "key_terms"],
};

const TRANSLATE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    translations: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["translations"],
};

export async function lookupWordWithGemini(params: {
  word: string;
  sentence: string;
  title?: string;
}): Promise<LookupWordCard> {
  const cleanWord = params.word.trim();
  const focusedSentence = focusSentenceWindow(cleanWord, params.sentence || "");
  const { model } = getGeminiClient();
  const cache = getCache();
  const cacheKey = `${model}\0${cleanWord.toLowerCase()}\0${focusedSentence.slice(0, 220)}`;

  const hit = lruGet(cache.lookupCache, cacheKey);
  if (hit) return { ...hit };

  const existingPromise = cache.lookupInFlight.get(cacheKey);
  if (existingPromise) {
    const shared = await existingPromise;
    return { ...shared };
  }

  const task = (async () => {
    const res = await generateFastContent({
      contents: `あなたは日本人英語学習者向けの最高峰の辞書・語彙コーチです。
記事タイトル: ${params.title || "(不明)"}
文脈の文: ${focusedSentence}
調べる語句: ${cleanWord}

この語句を文脈に沿って解説し、厳密なJSONで返してください。
- expression: 基本形または自然な熟語表現
- ipa: 米国英語のIPA発音記号（例: /ˈfrɪk.ʃən/）
- wordtype: 品詞（日本語、括弧なし。例: 名詞 / 動詞 / 形容詞 / 副詞 / 前置詞 / 接続詞 / 句動詞 / 表現）
- context_meaning: この文脈での的確な日本語訳（英語・語源・類義語などのネタバレは絶対に含めない）
- meaning: 汎用・ビジネス頻出の代表的な日本語訳のみ（純粋な日本語のみ。英単語そのもの、語源の英語分解、「【類】...」、HTMLタグは絶対に含めない）
- synonyms: 本当に意味や使い分けで迷う重要な類義語がある場合のみ英語1〜2個（迷わない単語の場合は無理に挙げず必ず空配列 [] にする）
- core_image: synonymsを挙げた場合はその使い分けを1文目に書き、続けて語源やコアイメージを1〜2文でわかりやすく。synonymsが空の場合は語源やコアイメージのみ1〜2文で書く
- example_en: 実用的で自然な英語例文1文
- example_ja: 上記例文の自然な日本語訳（答えの英単語やカタカナヒント、英語補足を含めない）
- jp_prompt: この語句を使って瞬間英作文するための短い日本語お題
- en_answer: 上記お題の自然な英語模範解答
- point: [活用ストック: <汎用構文パターン> / 既習語: <例文中の重要語2〜3個>] の形式で1行（例: [活用ストック: It depends on [疑問詞節] / 既習語: recede, largely]）`,
      config: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: LOOKUP_RESPONSE_SCHEMA,
      },
      thinkingMode: "minimal",
    });
    const parsed = JSON.parse(res.text || "{}") as LookupWordCard;
    lruSet(cache.lookupCache, cacheKey, parsed, MAX_LOOKUP_CACHE);
    return parsed;
  })();

  cache.lookupInFlight.set(cacheKey, task);
  try {
    const result = await task;
    return { ...result };
  } finally {
    cache.lookupInFlight.delete(cacheKey);
  }
}

export async function analyzeSentenceWithGemini(params: {
  text: string;
  context: string;
  title?: string;
}): Promise<SentenceAnalysisCard> {
  const cleanText = params.text.trim();
  const cleanContext = (params.context || cleanText).trim().slice(0, 600);
  const { model } = getGeminiClient();
  const cache = getCache();
  const cacheKey = `${model}\0${cleanText}\0${cleanContext.slice(0, 220)}`;

  const hit = lruGet(cache.analyzeCache, cacheKey);
  if (hit) return { ...hit };

  const existingPromise = cache.analyzeInFlight.get(cacheKey);
  if (existingPromise) {
    const shared = await existingPromise;
    return { ...shared };
  }

  const task = (async () => {
    const res = await generateFastContent({
      contents: `次の英文を日本人学習者向けに和訳・スラッシュリーディング・構文分解してください。
記事タイトル: ${params.title || "(不明)"}
前後文脈: ${cleanContext}
対象の英文: ${cleanText}

厳密なJSONで返してください:
- translation: 自然で正確な日本語訳
- slash_reading: 意味のカタマリごとに「 / 」で区切った英文
- structure: 文構造のポイント（箇条書き2〜4項目）
- key_terms: 重要な単語・熟語（最大5個、{ term, meaning }）`,
      config: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: ANALYZE_RESPONSE_SCHEMA,
      },
      thinkingMode: "low",
    });
    const parsed = JSON.parse(res.text || "{}") as SentenceAnalysisCard;
    lruSet(cache.analyzeCache, cacheKey, parsed, MAX_ANALYZE_CACHE);
    return parsed;
  })();

  cache.analyzeInFlight.set(cacheKey, task);
  try {
    const result = await task;
    return { ...result };
  } finally {
    cache.analyzeInFlight.delete(cacheKey);
  }
}

async function translateBatchWithGemini(
  title: string,
  batch: Array<{ key: string; text: string }>
): Promise<Array<{ key: string; translation: string }>> {
  const numbered = batch.map((it, idx) => `[${idx}] ${it.text}`).join("\n\n");
  const res = await generateFastContent({
    contents: `次の英語段落を、文脈を踏まえて自然で読みやすい日本語に翻訳してください。
記事タイトル: ${title}

${numbered}

各段落の番号順に translations 配列へ入れてJSONで返してください（要素数は必ず ${batch.length} 個）。`,
    config: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: TRANSLATE_RESPONSE_SCHEMA,
    },
    thinkingMode: "minimal",
  });
  const parsed = JSON.parse(res.text || "{}") as { translations?: string[] };
  const list = parsed.translations || [];
  const results: Array<{ key: string; translation: string }> = [];
  batch.forEach((it, idx) => {
    if (list[idx]) results.push({ key: it.key, translation: list[idx] });
  });
  return results;
}

export async function translateParagraphsWithGemini(params: {
  file: string;
  title?: string;
  items: Array<{ key: string; text: string }>;
}): Promise<Record<string, string>> {
  const cached = loadTranslationsForFile(params.file);
  const seen = new Set<string>();
  const missing: Array<{ key: string; text: string }> = [];
  for (const it of params.items || []) {
    if (!it?.key || !it?.text || cached[it.key] || seen.has(it.key)) continue;
    seen.add(it.key);
    missing.push(it);
  }
  if (missing.length === 0) return cached;

  const title = params.title || "";
  const updated: Record<string, string> = { ...cached };

  if (missing.length <= 8) {
    const translated = await translateBatchWithGemini(title, missing);
    for (const r of translated) updated[r.key] = r.translation;
  } else {
    // Chunk long articles and run up to 3 chunks concurrently for dramatically lower latency
    const CHUNK_SIZE = 6;
    const MAX_CONCURRENCY = 3;
    const chunks: Array<Array<{ key: string; text: string }>> = [];
    for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
      chunks.push(missing.slice(i, i + CHUNK_SIZE));
    }

    for (let i = 0; i < chunks.length; i += MAX_CONCURRENCY) {
      const wave = chunks.slice(i, i + MAX_CONCURRENCY);
      const waveResults = await Promise.all(
        wave.map((chunk) => translateBatchWithGemini(title, chunk))
      );
      for (const batchRes of waveResults) {
        for (const r of batchRes) updated[r.key] = r.translation;
      }
    }
  }

  saveTranslationsForFile(params.file, updated);
  return updated;
}

/* ---------- Finish Article: Mark Read + Export Anki CSV + Sync to Active Vocab ---------- */

function csvEscape(s: string): string {
  const clean = String(s ?? "").replace(/\r?\n/g, "<br>").replace(/;/g, "；");
  return clean;
}

export function finishReaderArticle(params: {
  file: string;
  title: string;
  words: LookupWordCard[];
  syncToActiveVocab?: boolean;
  durationSec?: number;
}) {
  const full = safeArticlePath(params.file);
  const raw = fs.readFileSync(full, "utf-8");
  const updated = raw.replace(/^status:\s*["']?unread["']?/m, 'status: "read"');
  if (updated !== raw) {
    fs.writeFileSync(full, updated, "utf-8");
    const cache = getCache();
    cache.metaByPath.delete(full);
    cache.articleByPath.delete(full);
  }

  let csv = "";
  let csvPath = "";
  if (params.words.length > 0) {
    const lines = params.words.map((w) =>
      [
        w.expression,
        w.wordtype,
        w.meaning,
        w.example_en,
        w.example_ja,
        "",
        "",
        w.jp_prompt,
        w.en_answer,
      ]
        .map(csvEscape)
        .join(";")
    );
    csv = lines.join("\n");
    const stamp = new Date().toISOString().slice(0, 10);
    const outName = `anki_${stamp}_${slugify(params.title).slice(0, 32)}.csv`;
    csvPath = path.join(getExportsDir(), outName);
    fs.writeFileSync(csvPath, csv, "utf-8");
  }

  // Persist saved words for later Discuss / 4-3-2 Speaking before clearing active draft
  if (params.words.length > 0) {
    saveArticleSavedWords(params.file, params.words);
  }
  saveDraftWords(params.file, []);

  // Also add words directly to Active Vocab's built-in database (deduped + preserving article context example)
  const syncedVocab =
    params.syncToActiveVocab !== false && params.words.length > 0
      ? importReaderWordsToVocab(
          params.words.map((w) => ({
            expression: w.expression,
            meaning: w.meaning || w.context_meaning,
            example: w.example_en,
          }))
        )
      : { added: 0, updated: 0 };

  // Record Input/Reading session into shared english_hub.db learning_logs for Otya Voyage Four Strands
  const { body } = parseFrontmatter(raw);
  const wordCount = (body.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || []).length;
  const fallbackSec = Math.max(60, Math.round((wordCount / 180) * 60));
  const rawDuration = Number(params.durationSec);
  const durationSec =
    Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.min(3600, Math.max(60, Math.round(rawDuration)))
      : Math.min(3600, fallbackSec);

  try {
    recordLearningLog({
      appSource: "reader",
      strand: "input",
      skill: "reading",
      durationSec,
      metricLabel: "article_words",
      metricValue: wordCount,
      detail: JSON.stringify({
        file: params.file,
        title: params.title,
        savedWordsCount: params.words.length,
      }),
    });
  } catch {
    // Non-fatal logging failure
  }

  return { csv, csv_path: csvPath, syncedVocab, loggedDurationSec: durationSec };
}
