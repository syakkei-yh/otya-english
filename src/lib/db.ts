import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type {
  AnkiSettings,
  FluencySessionRecord,
  GradingPolicyDetails,
  PatternEvaluation,
  PatternRecord,
  PracticeDefaults,
  PracticeHistoryRecord,
  PriorityTier,
  ProductiveVerdict,
  Rating,
  SheetsSettings,
  TargetPattern,
  TargetWord,
  WordEvaluation,
  WordRecord,
} from "./types";
import {
  DEFAULT_READER_SETTINGS,
  type AiSettings,
  type ReaderSettings,
} from "./readerTypes";
import type { DiscussSession, DiscussSessionSummary } from "./socraticTypes";

export interface DashboardStats {
  totalWords: number;
  eligibleWords: number;
  unjudgedWords: number;
  dueWords: number;
  masteredWords: number;
  totalPatterns: number;
  duePatterns: number;
  masteredPatterns: number;
  totalPractices: number;
  deckCounts: Array<{ deck_name: string; count: number }>;
}

let ensuredDataDir: string | null = null;

export function getDataDir(): string {
  const dir = process.env.OTYA_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  if (ensuredDataDir !== dir) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    ensuredDataDir = dir;
  }
  return dir;
}

const DATA_DIR = getDataDir();

export function getDefaultHubDbPath(): string {
  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "OtyaEnglishHub",
      "english_hub.db"
    );
  }
  if (process.platform === "win32") {
    const appData =
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "OtyaEnglishHub", "english_hub.db");
  }
  const xdg =
    process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(xdg, "OtyaEnglishHub", "english_hub.db");
}

function resolveDbPath(): string {
  const envPath = process.env.OTYA_HUB_DB_PATH?.trim();
  if (envPath) {
    fs.mkdirSync(path.dirname(envPath), { recursive: true });
    return envPath;
  }
  const hubPath = getDefaultHubDbPath();
  if (fs.existsSync(hubPath)) {
    return hubPath;
  }
  const legacyPath = path.join(DATA_DIR, "anki-vocab.db");
  if (fs.existsSync(legacyPath)) {
    return legacyPath;
  }
  fs.mkdirSync(path.dirname(hubPath), { recursive: true });
  return hubPath;
}

const DB_PATH = resolveDbPath();

export function getHubDbPath(): string {
  return DB_PATH;
}

declare global {
  var __ankiVocabDb: DatabaseSync | undefined;
  var __ankiVocabStmts: Map<string, StatementSync> | undefined;
  var __otyaSettingsRawCache: Map<string, string | null> | undefined;
  var __otyaAiSettingsCache: AiSettings | null | undefined;
  var __otyaReaderSettingsCache: ReaderSettings | null | undefined;
  var __otyaStatsCache: { at: number; value: DashboardStats } | null | undefined;
  var __otyaDiscussSummariesCache:
    | { limit: number; value: DiscussSessionSummary[] }
    | null
    | undefined;
}

const STATS_CACHE_TTL_MS = 10_000;

function getRawCache(): Map<string, string | null> {
  if (!globalThis.__otyaSettingsRawCache) {
    globalThis.__otyaSettingsRawCache = new Map();
  }
  return globalThis.__otyaSettingsRawCache;
}

function prepareCached(db: DatabaseSync, sql: string): StatementSync {
  if (!globalThis.__ankiVocabStmts) {
    globalThis.__ankiVocabStmts = new Map();
  }
  let stmt = globalThis.__ankiVocabStmts.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    globalThis.__ankiVocabStmts.set(sql, stmt);
  }
  return stmt;
}

export function invalidateStatsCache() {
  globalThis.__otyaStatsCache = null;
}

function invalidateDiscussSummariesCache() {
  globalThis.__otyaDiscussSummariesCache = null;
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;
    PRAGMA mmap_size = 67108864;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anki_note_id INTEGER UNIQUE NOT NULL,
      word TEXT NOT NULL,
      meaning TEXT NOT NULL,
      deck_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      streak INTEGER NOT NULL DEFAULT 0,
      practice_count INTEGER NOT NULL DEFAULT 0,
      last_practiced_at TEXT,
      next_review_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_words_deck ON words(deck_name);
    CREATE INDEX IF NOT EXISTS idx_words_next_review ON words(next_review_at);
    CREATE INDEX IF NOT EXISTS idx_words_status ON words(status);
    CREATE INDEX IF NOT EXISTS idx_words_deck_status ON words(deck_name, status);
    CREATE INDEX IF NOT EXISTS idx_words_status_review ON words(status, next_review_at);

    CREATE TABLE IF NOT EXISTS patterns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sheet_row_id TEXT UNIQUE NOT NULL,
      category TEXT NOT NULL,
      pattern TEXT NOT NULL,
      meaning TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      streak INTEGER NOT NULL DEFAULT 0,
      practice_count INTEGER NOT NULL DEFAULT 0,
      last_practiced_at TEXT,
      next_review_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_patterns_category ON patterns(category);
    CREATE INDEX IF NOT EXISTS idx_patterns_next_review ON patterns(next_review_at);
    CREATE INDEX IF NOT EXISTS idx_patterns_status ON patterns(status);
    CREATE INDEX IF NOT EXISTS idx_patterns_cat_status ON patterns(category, status);
    CREATE INDEX IF NOT EXISTS idx_patterns_status_review ON patterns(status, next_review_at);

    CREATE TABLE IF NOT EXISTS practice_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      tone TEXT NOT NULL,
      japanese_prompt TEXT NOT NULL,
      target_words_json TEXT NOT NULL,
      target_pattern_json TEXT,
      user_answer TEXT NOT NULL,
      corrected_answer TEXT NOT NULL,
      model_answer TEXT NOT NULL,
      overall_feedback TEXT NOT NULL,
      word_evaluations_json TEXT NOT NULL,
      pattern_evaluation_json TEXT,
      grading_details_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_history_created_at ON practice_history(created_at DESC);

    CREATE TABLE IF NOT EXISTS socratic_sessions (
      id TEXT PRIMARY KEY,
      article_file TEXT NOT NULL,
      article_title TEXT NOT NULL,
      phase TEXT NOT NULL DEFAULT 'diagnostic',
      avg_level REAL NOT NULL DEFAULT 0,
      turn_count INTEGER NOT NULL DEFAULT 0,
      session_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_socratic_sessions_article_updated
      ON socratic_sessions(article_file, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_socratic_sessions_updated
      ON socratic_sessions(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_socratic_sessions_summary
      ON socratic_sessions(article_file, updated_at DESC, id, article_title, phase, avg_level, turn_count);

    CREATE TABLE IF NOT EXISTS learning_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      local_date TEXT NOT NULL,
      app_source TEXT NOT NULL,
      strand TEXT NOT NULL,
      skill TEXT NOT NULL,
      duration_sec INTEGER NOT NULL,
      metric_label TEXT,
      metric_value REAL,
      detail TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_learning_logs_date ON learning_logs(local_date);
    CREATE INDEX IF NOT EXISTS idx_learning_logs_strand ON learning_logs(local_date, strand);

    CREATE TABLE IF NOT EXISTS fluency_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      topic TEXT NOT NULL,
      round1_words INTEGER,
      round1_wpm REAL,
      round2_words INTEGER,
      round2_wpm REAL,
      round3_words INTEGER,
      round3_wpm REAL,
      transcript_r3 TEXT,
      ai_feedback TEXT
    );

    CREATE TABLE IF NOT EXISTS dynamic_examples (
      anki_note_id INTEGER PRIMARY KEY,
      word TEXT NOT NULL,
      example_en TEXT NOT NULL,
      example_ja TEXT NOT NULL,
      used_known_words_json TEXT NOT NULL,
      naturalness_score INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS egiu_units (
      unit_number INTEGER PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'not_started',
      completion_count INTEGER NOT NULL DEFAULT 0,
      needs_review INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      total_seconds INTEGER NOT NULL DEFAULT 0,
      last_studied_at TEXT,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe migration for existing databases created before patterns support
  const historyCols = db
    .prepare("PRAGMA table_info(practice_history)")
    .all() as unknown as Array<{ name: string }>;
  const colNames = new Set(historyCols.map((c) => c.name));
  if (!colNames.has("target_pattern_json")) {
    db.exec("ALTER TABLE practice_history ADD COLUMN target_pattern_json TEXT");
  }
  if (!colNames.has("pattern_evaluation_json")) {
    db.exec(
      "ALTER TABLE practice_history ADD COLUMN pattern_evaluation_json TEXT"
    );
  }
  if (!colNames.has("grading_details_json")) {
    db.exec(
      "ALTER TABLE practice_history ADD COLUMN grading_details_json TEXT"
    );
  }

  const wordCols = db
    .prepare("PRAGMA table_info(words)")
    .all() as unknown as Array<{ name: string }>;
  const wordColNames = new Set(wordCols.map((c) => c.name));
  if (!wordColNames.has("productive_eligible")) {
    db.exec(
      "ALTER TABLE words ADD COLUMN productive_eligible INTEGER NOT NULL DEFAULT 0"
    );
  }
  if (!wordColNames.has("priority_tier")) {
    db.exec(
      "ALTER TABLE words ADD COLUMN priority_tier TEXT NOT NULL DEFAULT 'general'"
    );
  }
  if (!wordColNames.has("verdict")) {
    db.exec("ALTER TABLE words ADD COLUMN verdict TEXT");
  }
  if (!wordColNames.has("duplicate_of")) {
    db.exec("ALTER TABLE words ADD COLUMN duplicate_of TEXT");
  }
  if (!wordColNames.has("verdict_reason")) {
    db.exec("ALTER TABLE words ADD COLUMN verdict_reason TEXT");
  }
  if (!wordColNames.has("productive_anki_note_id")) {
    db.exec("ALTER TABLE words ADD COLUMN productive_anki_note_id INTEGER");
  }
  if (!wordColNames.has("context_example")) {
    db.exec("ALTER TABLE words ADD COLUMN context_example TEXT");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_words_prod_verdict_review ON words(productive_eligible, verdict, next_review_at);
    CREATE INDEX IF NOT EXISTS idx_words_word_lower ON words(LOWER(word));
  `);
}

export function getDb(): DatabaseSync {
  if (!globalThis.__ankiVocabDb) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const db = new DatabaseSync(DB_PATH);
    globalThis.__ankiVocabStmts = new Map();
    initSchema(db);
    globalThis.__ankiVocabDb = db;
  }
  return globalThis.__ankiVocabDb;
}

export const DEFAULT_ANKI_SETTINGS: AnkiSettings = {
  ankiConnectUrl: process.env.ANKI_CONNECT_URL || "http://localhost:8765",
  decks: [],
};

export const DEFAULT_SHEETS_SETTINGS: SheetsSettings = {
  spreadsheetUrl:
    "https://docs.google.com/spreadsheets/d/1vlk4sWTihs64Ku1ci65N0gi8-oA4G8BESo_NcC83Re0/edit?gid=0#gid=0",
};

export const DEFAULT_PRACTICE_DEFAULTS: PracticeDefaults = {
  selectedDecks: [],
  wordCount: 3,
  tone: "daily",
  includePattern: true,
  socraticMode: false,
  hideTargets: true,
};

function getRawSetting(key: string): string | null {
  const cache = getRawCache();
  if (cache.has(key)) {
    return cache.get(key) ?? null;
  }
  const db = getDb();
  const row = prepareCached(
    db,
    "SELECT value FROM settings WHERE key = ?"
  ).get(key) as { value: string } | undefined;
  const val = row ? row.value : null;
  cache.set(key, val);
  return val;
}

function setRawSetting(key: string, json: string): void {
  const db = getDb();
  prepareCached(
    db,
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, json);
  getRawCache().set(key, json);
  if (key === "ai_settings") {
    globalThis.__otyaAiSettingsCache = null;
  } else if (key === "reader_settings") {
    globalThis.__otyaReaderSettingsCache = null;
  }
}

export function getSetting<T>(key: string, fallback: T): T {
  const raw = getRawSetting(key);
  if (raw === null) return fallback;
  try {
    const parsed = JSON.parse(raw) as T;
    if (
      typeof fallback === "object" &&
      fallback !== null &&
      !Array.isArray(fallback) &&
      typeof parsed === "object" &&
      parsed !== null
    ) {
      return { ...fallback, ...parsed };
    }
    return parsed;
  } catch {
    return fallback;
  }
}

export function saveSetting<T>(key: string, value: T): void {
  setRawSetting(key, JSON.stringify(value));
}

export function upsertWords(
  items: Array<{
    ankiNoteId: number;
    word: string;
    meaning: string;
    deckName: string;
  }>
): { added: number; updated: number } {
  if (items.length === 0) return { added: 0, updated: 0 };
  const db = getDb();
  const now = new Date().toISOString();

  const existingIdsStmt = prepareCached(
    db,
    "SELECT anki_note_id FROM words"
  );
  const findSyntheticByWordStmt = prepareCached(
    db,
    "SELECT id FROM words WHERE anki_note_id < 0 AND LOWER(word) = LOWER(?) LIMIT 1"
  );
  const upgradeSyntheticStmt = prepareCached(
    db,
    `UPDATE words
     SET anki_note_id = ?, word = ?, meaning = ?, deck_name = ?, updated_at = ?
     WHERE id = ?`
  );
  const upsertStmt = prepareCached(
    db,
    `INSERT INTO words (
      anki_note_id, word, meaning, deck_name,
      status, streak, practice_count, last_practiced_at, next_review_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'new', 0, 0, NULL, NULL, ?, ?)
    ON CONFLICT(anki_note_id) DO UPDATE SET
      word = excluded.word,
      meaning = excluded.meaning,
      deck_name = excluded.deck_name,
      updated_at = excluded.updated_at`
  );

  let added = 0;
  let updated = 0;

  db.exec("BEGIN");
  try {
    const existingRows = existingIdsStmt.all() as unknown as Array<{
      anki_note_id: number;
    }>;
    const existingSet = new Set<number>(
      existingRows.map((r) => r.anki_note_id)
    );

    for (const item of items) {
      if (!existingSet.has(item.ankiNoteId) && item.ankiNoteId > 0) {
        // Merge into an existing synthetic Reader-origin word instead of creating a duplicate
        const synth = findSyntheticByWordStmt.get(item.word.trim()) as
          | { id: number }
          | undefined;
        if (synth) {
          upgradeSyntheticStmt.run(
            item.ankiNoteId,
            item.word,
            item.meaning,
            item.deckName,
            now,
            synth.id
          );
          existingSet.add(item.ankiNoteId);
          updated += 1;
          continue;
        }
      }
      upsertStmt.run(
        item.ankiNoteId,
        item.word,
        item.meaning,
        item.deckName,
        now,
        now
      );
      if (existingSet.has(item.ankiNoteId)) {
        updated += 1;
      } else {
        existingSet.add(item.ankiNoteId);
        added += 1;
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  invalidateStatsCache();
  return { added, updated };
}

export function upsertPatterns(
  items: Array<{
    sheetRowId: string;
    category: string;
    pattern: string;
    meaning: string;
  }>
): { added: number; updated: number } {
  if (items.length === 0) return { added: 0, updated: 0 };
  const db = getDb();
  const now = new Date().toISOString();

  const existingIdsStmt = prepareCached(
    db,
    "SELECT sheet_row_id FROM patterns"
  );
  const upsertStmt = prepareCached(
    db,
    `INSERT INTO patterns (
      sheet_row_id, category, pattern, meaning,
      status, streak, practice_count, last_practiced_at, next_review_at,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'new', 0, 0, NULL, NULL, ?, ?)
    ON CONFLICT(sheet_row_id) DO UPDATE SET
      category = excluded.category,
      pattern = excluded.pattern,
      meaning = excluded.meaning,
      updated_at = excluded.updated_at`
  );

  let added = 0;
  let updated = 0;

  db.exec("BEGIN");
  try {
    const existingRows = existingIdsStmt.all() as unknown as Array<{
      sheet_row_id: string;
    }>;
    const existingSet = new Set<string>(
      existingRows.map((r) => r.sheet_row_id)
    );

    for (const item of items) {
      upsertStmt.run(
        item.sheetRowId,
        item.category,
        item.pattern,
        item.meaning,
        now,
        now
      );
      if (existingSet.has(item.sheetRowId)) {
        updated += 1;
      } else {
        existingSet.add(item.sheetRowId);
        added += 1;
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  invalidateStatsCache();
  return { added, updated };
}

export function getCandidateWords(
  decks: string[],
  limit = 10,
  excludeWordIds: number[] = [],
  onlyProductive = true
): WordRecord[] {
  const db = getDb();
  const now = new Date().toISOString();

  const deckFilter =
    decks.length > 0
      ? `AND deck_name IN (${decks.map(() => "?").join(", ")})`
      : "";

  const productiveCountRow = onlyProductive
    ? (db
        .prepare(
          `SELECT COUNT(*) as count FROM words WHERE productive_eligible = 1 ${deckFilter}`
        )
        .get(...decks) as { count: number })
    : { count: 0 };
  const productiveFilter =
    onlyProductive && Number(productiveCountRow?.count ?? 0) > 0
      ? "AND productive_eligible = 1"
      : "";

  const excludeInitialFilter =
    excludeWordIds.length > 0
      ? `AND id NOT IN (${excludeWordIds.map(() => "?").join(", ")})`
      : "";

  const dueSql = `
    SELECT w.*, de.example_en AS dynamic_example_en, de.example_ja AS dynamic_example_ja
    FROM words w
    LEFT JOIN dynamic_examples de ON de.anki_note_id = w.anki_note_id
    WHERE (w.next_review_at IS NULL OR w.next_review_at <= ?)
    ${deckFilter.replace(/\bdeck_name\b/g, "w.deck_name")}
    ${productiveFilter.replace(/\bproductive_eligible\b/g, "w.productive_eligible")}
    ${excludeInitialFilter.replace(/\bid\b/g, "w.id")}
    ORDER BY
      CASE w.status
        WHEN '×' THEN 0
        WHEN '△' THEN 1
        WHEN 'new' THEN 2
        ELSE 3
      END ASC,
      COALESCE(w.next_review_at, '1970-01-01T00:00:00.000Z') ASC,
      RANDOM()
    LIMIT ?
  `;
  const dueRows = db
    .prepare(dueSql)
    .all(now, ...decks, ...excludeWordIds, limit) as unknown as WordRecord[];

  if (dueRows.length >= limit) {
    return dueRows;
  }

  const remaining = limit - dueRows.length;
  const excludeIds = [...excludeWordIds, ...dueRows.map((r) => r.id)];
  const excludeFilter =
    excludeIds.length > 0
      ? `AND w.id NOT IN (${excludeIds.map(() => "?").join(", ")})`
      : "";

  const upcomingSql = `
    SELECT w.*, de.example_en AS dynamic_example_en, de.example_ja AS dynamic_example_ja
    FROM words w
    LEFT JOIN dynamic_examples de ON de.anki_note_id = w.anki_note_id
    WHERE 1=1
    ${deckFilter.replace(/\bdeck_name\b/g, "w.deck_name")}
    ${productiveFilter.replace(/\bproductive_eligible\b/g, "w.productive_eligible")}
    ${excludeFilter}
    ORDER BY
      COALESCE(w.next_review_at, '9999-12-31T00:00:00.000Z') ASC,
      RANDOM()
    LIMIT ?
  `;
  const upcomingRows = db
    .prepare(upcomingSql)
    .all(...decks, ...excludeIds, remaining) as unknown as WordRecord[];

  const combined = [...dueRows, ...upcomingRows];
  if (combined.length === 0 && excludeWordIds.length > 0) {
    // Fallback if all words were excluded
    return getCandidateWords(decks, limit, [], onlyProductive);
  }
  return combined;
}

export function getCandidatePatterns(
  limit = 8,
  excludePatternIds: number[] = []
): PatternRecord[] {
  const db = getDb();
  const now = new Date().toISOString();

  const excludeInitialFilter =
    excludePatternIds.length > 0
      ? `AND id NOT IN (${excludePatternIds.map(() => "?").join(", ")})`
      : "";

  const dueRows = db
    .prepare(
      `
      SELECT * FROM patterns
      WHERE (next_review_at IS NULL OR next_review_at <= ?)
      ${excludeInitialFilter}
      ORDER BY
        CASE status
          WHEN '×' THEN 0
          WHEN '△' THEN 1
          WHEN 'new' THEN 2
          ELSE 3
        END ASC,
        COALESCE(next_review_at, '1970-01-01T00:00:00.000Z') ASC,
        RANDOM()
      LIMIT ?
    `
    )
    .all(now, ...excludePatternIds, limit) as unknown as PatternRecord[];

  if (dueRows.length >= limit) {
    return dueRows;
  }

  const remaining = limit - dueRows.length;
  const excludeIds = [...excludePatternIds, ...dueRows.map((r) => r.id)];
  const excludeFilter =
    excludeIds.length > 0
      ? `WHERE id NOT IN (${excludeIds.map(() => "?").join(", ")})`
      : "";

  const upcomingRows = db
    .prepare(
      `
      SELECT * FROM patterns
      ${excludeFilter}
      ORDER BY
        COALESCE(next_review_at, '9999-12-31T00:00:00.000Z') ASC,
        RANDOM()
      LIMIT ?
    `
    )
    .all(...excludeIds, remaining) as unknown as PatternRecord[];

  const combined = [...dueRows, ...upcomingRows];
  if (combined.length === 0 && excludePatternIds.length > 0) {
    return getCandidatePatterns(limit, []);
  }
  return combined;
}

function calcNextSrs(
  prevStreak: number,
  rating: Rating,
  options?: { assisted?: boolean }
) {
  let newStreak = 0;
  let daysToAdd = 1;

  if (rating === "×") {
    newStreak = 0;
    daysToAdd = 1;
  } else if (rating === "△") {
    newStreak = Math.max(0, prevStreak - 1);
    daysToAdd = 3;
  } else if (options?.assisted) {
    // Desirable Difficulty weighting: assisted recall (target revealed via hint) uses a conservative interval
    newStreak = Math.min(prevStreak + 1, 1);
    daysToAdd = 2;
  } else {
    newStreak = prevStreak + 1;
    // Active recall productive schedule: 3d -> 7d -> 14d -> 30d -> 60d -> 120d
    const schedule = [3, 7, 14, 30, 60, 120];
    daysToAdd = schedule[Math.min(newStreak - 1, schedule.length - 1)];
  }

  const now = new Date();
  const nextDate = new Date(now.getTime() + daysToAdd * 24 * 60 * 60 * 1000);
  return {
    nowIso: now.toISOString(),
    nextIso: nextDate.toISOString(),
    daysToAdd,
    newStreak,
  };
}

export function updateWordSrs(
  wordId: number,
  rating: Rating,
  options?: { assisted?: boolean }
): { nextReviewDays: number; nextReviewAt: string; streak: number } {
  const db = getDb();
  const current = prepareCached(
    db,
    "SELECT streak FROM words WHERE id = ?"
  ).get(wordId) as { streak: number } | undefined;

  const { nowIso, nextIso, daysToAdd, newStreak } = calcNextSrs(
    current?.streak ?? 0,
    rating,
    options
  );

  prepareCached(
    db,
    `UPDATE words
     SET status = ?,
         streak = ?,
         practice_count = practice_count + 1,
         last_practiced_at = ?,
         next_review_at = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(rating, newStreak, nowIso, nextIso, nowIso, wordId);

  invalidateStatsCache();
  return {
    nextReviewDays: daysToAdd,
    nextReviewAt: nextIso,
    streak: newStreak,
  };
}

export function updatePatternSrs(
  patternId: number,
  rating: Rating
): { nextReviewDays: number; nextReviewAt: string; streak: number } {
  const db = getDb();
  const current = prepareCached(
    db,
    "SELECT streak FROM patterns WHERE id = ?"
  ).get(patternId) as { streak: number } | undefined;

  const { nowIso, nextIso, daysToAdd, newStreak } = calcNextSrs(
    current?.streak ?? 0,
    rating
  );

  prepareCached(
    db,
    `UPDATE patterns
     SET status = ?,
         streak = ?,
         practice_count = practice_count + 1,
         last_practiced_at = ?,
         next_review_at = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(rating, newStreak, nowIso, nextIso, nowIso, patternId);

  invalidateStatsCache();
  return {
    nextReviewDays: daysToAdd,
    nextReviewAt: nextIso,
    streak: newStreak,
  };
}

export function savePracticeHistory(entry: {
  tone: string;
  japanesePrompt: string;
  targetWords: TargetWord[];
  targetPattern: TargetPattern | null;
  userAnswer: string;
  correctedAnswer: string;
  modelAnswer: string;
  overallFeedback: string;
  wordEvaluations: WordEvaluation[];
  patternEvaluation: PatternEvaluation | null;
  policyDetails?: GradingPolicyDetails | null;
}): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = prepareCached(
    db,
    `INSERT INTO practice_history (
      created_at, tone, japanese_prompt, target_words_json, target_pattern_json,
      user_answer, corrected_answer, model_answer,
      overall_feedback, word_evaluations_json, pattern_evaluation_json, grading_details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    now,
    entry.tone,
    entry.japanesePrompt,
    JSON.stringify(entry.targetWords),
    entry.targetPattern ? JSON.stringify(entry.targetPattern) : null,
    entry.userAnswer,
    entry.correctedAnswer,
    entry.modelAnswer,
    entry.overallFeedback,
    JSON.stringify(entry.wordEvaluations),
    entry.patternEvaluation ? JSON.stringify(entry.patternEvaluation) : null,
    entry.policyDetails ? JSON.stringify(entry.policyDetails) : null
  );

  invalidateStatsCache();
  return Number(res.lastInsertRowid);
}

export function commitGradingResult(entry: {
  tone: string;
  japanesePrompt: string;
  targetWords: TargetWord[];
  targetPattern: TargetPattern | null;
  userAnswer: string;
  correctedAnswer: string;
  modelAnswer: string;
  overallFeedback: string;
  wordEvaluations: WordEvaluation[];
  patternEvaluation: PatternEvaluation | null;
  policyDetails?: GradingPolicyDetails | null;
  assistedWordIds?: number[];
}): {
  historyId: number;
  wordEvaluations: WordEvaluation[];
  patternEvaluation: PatternEvaluation | null;
  stats: DashboardStats;
} {
  const db = getDb();
  let enrichedEvaluations: WordEvaluation[] = [];
  let enrichedPatternEval: PatternEvaluation | null = null;
  let historyId = 0;
  const assistedSet = new Set(entry.assistedWordIds ?? []);

  db.exec("BEGIN");
  try {
    enrichedEvaluations = entry.wordEvaluations.map((ev) => {
      const srs = updateWordSrs(ev.wordId, ev.rating, {
        assisted: assistedSet.has(ev.wordId),
      });
      return {
        ...ev,
        nextReviewDays: srs.nextReviewDays,
      };
    });

    if (entry.patternEvaluation) {
      const srs = updatePatternSrs(
        entry.patternEvaluation.patternId,
        entry.patternEvaluation.rating
      );
      enrichedPatternEval = {
        ...entry.patternEvaluation,
        nextReviewDays: srs.nextReviewDays,
      };
    }

    historyId = savePracticeHistory({
      tone: entry.tone,
      japanesePrompt: entry.japanesePrompt,
      targetWords: entry.targetWords,
      targetPattern: entry.targetPattern,
      userAnswer: entry.userAnswer,
      correctedAnswer: entry.correctedAnswer,
      modelAnswer: entry.modelAnswer,
      overallFeedback: entry.overallFeedback,
      wordEvaluations: enrichedEvaluations,
      patternEvaluation: enrichedPatternEval,
      policyDetails: entry.policyDetails ?? null,
    });

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  invalidateStatsCache();
  const stats = getDashboardStats();
  return {
    historyId,
    wordEvaluations: enrichedEvaluations,
    patternEvaluation: enrichedPatternEval,
    stats,
  };
}

export function listPracticeHistory(limit = 50): PracticeHistoryRecord[] {
  const db = getDb();
  const rows = prepareCached(
    db,
    `SELECT * FROM practice_history ORDER BY created_at DESC LIMIT ?`
  ).all(limit) as unknown as Array<{
    id: number;
    created_at: string;
    tone: PracticeHistoryRecord["tone"];
    japanese_prompt: string;
    target_words_json: string;
    target_pattern_json: string | null;
    user_answer: string;
    corrected_answer: string;
    model_answer: string;
    overall_feedback: string;
    word_evaluations_json: string;
    pattern_evaluation_json: string | null;
    grading_details_json: string | null;
  }>;

  return rows.map((row) => ({
    id: row.id,
    created_at: row.created_at,
    tone: row.tone,
    japanese_prompt: row.japanese_prompt,
    target_words: JSON.parse(row.target_words_json) as TargetWord[],
    target_pattern: row.target_pattern_json
      ? (JSON.parse(row.target_pattern_json) as TargetPattern)
      : null,
    user_answer: row.user_answer,
    corrected_answer: row.corrected_answer,
    model_answer: row.model_answer,
    overall_feedback: row.overall_feedback,
    word_evaluations: JSON.parse(row.word_evaluations_json) as WordEvaluation[],
    pattern_evaluation: row.pattern_evaluation_json
      ? (JSON.parse(row.pattern_evaluation_json) as PatternEvaluation)
      : null,
    policy_details: row.grading_details_json
      ? (JSON.parse(row.grading_details_json) as GradingPolicyDetails)
      : null,
  }));
}

export function listWords(options?: {
  deck?: string;
  status?: string;
  query?: string;
  productiveFilter?: "all" | "eligible" | "receptive";
  verdictFilter?: "all" | "PROMOTE" | "RECEPTIVE_ONLY" | "DUPLICATE" | "unjudged";
  limit?: number;
}): {
  words: WordRecord[];
  decks: string[];
  total: number;
  unjudgedCount: number;
  eligibleCount: number;
} {
  const db = getDb();
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (options?.deck && options.deck !== "all") {
    conditions.push("deck_name = ?");
    params.push(options.deck);
  }
  if (options?.status && options.status !== "all") {
    conditions.push("status = ?");
    params.push(options.status);
  }
  if (options?.productiveFilter === "eligible") {
    conditions.push("productive_eligible = 1");
  } else if (options?.productiveFilter === "receptive") {
    conditions.push("productive_eligible = 0");
  }
  if (options?.verdictFilter && options.verdictFilter !== "all") {
    if (options.verdictFilter === "unjudged") {
      conditions.push("verdict IS NULL");
    } else {
      conditions.push("verdict = ?");
      params.push(options.verdictFilter);
    }
  }
  if (options?.query && options.query.trim()) {
    conditions.push("(word LIKE ? OR meaning LIKE ?)");
    const q = `%${options.query.trim()}%`;
    params.push(q, q);
  }

  const where =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const whereAliased =
    conditions.length > 0
      ? `WHERE ${conditions
          .map((c) =>
            c
              .replace(/\bdeck_name\b/g, "w.deck_name")
              .replace(/\bstatus\b/g, "w.status")
              .replace(/\bproductive_eligible\b/g, "w.productive_eligible")
              .replace(/\bverdict\b/g, "w.verdict")
              .replace(/\bword\b/g, "w.word")
              .replace(/\bmeaning\b/g, "w.meaning")
          )
          .join(" AND ")}`
      : "";
  const limit = options?.limit ?? 200;

  const rawWords = db
    .prepare(
      `SELECT w.*, de.example_en AS dynamic_example_en, de.example_ja AS dynamic_example_ja, de.used_known_words_json AS dynamic_used_words_json
       FROM words w
       LEFT JOIN dynamic_examples de ON de.anki_note_id = w.anki_note_id
       ${whereAliased}
       ORDER BY w.productive_eligible DESC, COALESCE(w.next_review_at, '1970-01-01') ASC, w.id DESC
       LIMIT ?`
    )
    .all(...params, limit) as unknown as Array<
    WordRecord & { dynamic_used_words_json?: string | null }
  >;

  const words: WordRecord[] = rawWords.map((row) => {
    let usedWords: string[] | undefined;
    if (row.dynamic_used_words_json) {
      try {
        const parsed = JSON.parse(row.dynamic_used_words_json);
        if (Array.isArray(parsed)) {
          usedWords = parsed.filter((x): x is string => typeof x === "string");
        }
      } catch {
        // ignore malformed json
      }
    }
    const { dynamic_used_words_json: _ignored, ...rest } = row;
    void _ignored;
    return {
      ...rest,
      dynamic_used_words: usedWords,
    };
  });

  const totalRow = db
    .prepare(`SELECT COUNT(*) as count FROM words ${where}`)
    .get(...params) as { count: number };

  const unjudgedRow = prepareCached(
    db,
    "SELECT COUNT(*) as count FROM words WHERE verdict IS NULL"
  ).get() as { count: number };

  const eligibleRow = prepareCached(
    db,
    "SELECT COUNT(*) as count FROM words WHERE productive_eligible = 1"
  ).get() as { count: number };

  const deckRows = prepareCached(
    db,
    "SELECT DISTINCT deck_name FROM words ORDER BY deck_name ASC"
  ).all() as unknown as Array<{ deck_name: string }>;

  return {
    words,
    decks: deckRows.map((r) => r.deck_name),
    total: totalRow.count,
    unjudgedCount: unjudgedRow.count,
    eligibleCount: eligibleRow.count,
  };
}

export function listPatterns(options?: {
  category?: string;
  status?: string;
  query?: string;
  limit?: number;
}): { patterns: PatternRecord[]; categories: string[]; total: number } {
  const db = getDb();
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (options?.category && options.category !== "all") {
    conditions.push("category = ?");
    params.push(options.category);
  }
  if (options?.status && options.status !== "all") {
    conditions.push("status = ?");
    params.push(options.status);
  }
  if (options?.query && options.query.trim()) {
    conditions.push("(pattern LIKE ? OR meaning LIKE ? OR category LIKE ?)");
    const q = `%${options.query.trim()}%`;
    params.push(q, q, q);
  }

  const where =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = options?.limit ?? 200;

  const patterns = prepareCached(
    db,
    `SELECT * FROM patterns ${where} ORDER BY COALESCE(next_review_at, '1970-01-01') ASC, id ASC LIMIT ?`
  ).all(...params, limit) as unknown as PatternRecord[];

  const totalRow = prepareCached(
    db,
    `SELECT COUNT(*) as count FROM patterns ${where}`
  ).get(...params) as { count: number };

  const catRows = prepareCached(
    db,
    "SELECT DISTINCT category FROM patterns ORDER BY category ASC"
  ).all() as unknown as Array<{ category: string }>;

  return {
    patterns,
    categories: catRows.map((r) => r.category),
    total: totalRow.count,
  };
}

export function getDashboardStats(): DashboardStats {
  const nowMs = Date.now();
  const cached = globalThis.__otyaStatsCache;
  if (cached && nowMs - cached.at < STATS_CACHE_TTL_MS) {
    return {
      ...cached.value,
      deckCounts: cached.value.deckCounts.map((d) => ({ ...d })),
    };
  }

  const db = getDb();
  const now = new Date(nowMs).toISOString();

  const wordAgg = prepareCached(
    db,
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN productive_eligible = 1 THEN 1 ELSE 0 END), 0) AS eligible,
       COALESCE(SUM(CASE WHEN verdict IS NULL THEN 1 ELSE 0 END), 0) AS unjudged,
       COALESCE(SUM(CASE WHEN productive_eligible = 1 AND (next_review_at IS NULL OR next_review_at <= ?) THEN 1 ELSE 0 END), 0) AS due,
       COALESCE(SUM(CASE WHEN productive_eligible = 1 AND status = '◎' THEN 1 ELSE 0 END), 0) AS mastered
     FROM words`
  ).get(now) as {
    total: number;
    eligible: number;
    unjudged: number;
    due: number;
    mastered: number;
  };

  const patternAgg = prepareCached(
    db,
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN next_review_at IS NULL OR next_review_at <= ? THEN 1 ELSE 0 END), 0) AS due,
       COALESCE(SUM(CASE WHEN status = '◎' THEN 1 ELSE 0 END), 0) AS mastered
     FROM patterns`
  ).get(now) as { total: number; due: number; mastered: number };

  const totalPractices = (
    prepareCached(db, "SELECT COUNT(*) as c FROM practice_history").get() as {
      c: number;
    }
  ).c;

  const deckRows = prepareCached(
    db,
    "SELECT deck_name, COUNT(*) as count FROM words GROUP BY deck_name ORDER BY deck_name ASC"
  ).all() as unknown as Array<{ deck_name: string; count: number }>;

  const result: DashboardStats = {
    totalWords: Number(wordAgg?.total ?? 0),
    eligibleWords: Number(wordAgg?.eligible ?? 0),
    unjudgedWords: Number(wordAgg?.unjudged ?? 0),
    dueWords: Number(wordAgg?.due ?? 0),
    masteredWords: Number(wordAgg?.mastered ?? 0),
    totalPatterns: Number(patternAgg?.total ?? 0),
    duePatterns: Number(patternAgg?.due ?? 0),
    masteredPatterns: Number(patternAgg?.mastered ?? 0),
    totalPractices: Number(totalPractices ?? 0),
    deckCounts: deckRows,
  };

  globalThis.__otyaStatsCache = { at: nowMs, value: result };
  return {
    ...result,
    deckCounts: result.deckCounts.map((d) => ({ ...d })),
  };
}


/* ---------- Unified Otya English AI & Reader Settings ---------- */

export function getAiSettings(): AiSettings {
  if (globalThis.__otyaAiSettingsCache) {
    return { ...globalThis.__otyaAiSettingsCache };
  }
  const raw = getRawSetting("ai_settings");
  const fallback: AiSettings = {
    geminiApiKey: "",
    model: process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash",
    onboardingDone: false,
  };
  let resolved = fallback;
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as Partial<AiSettings>;
      let model = parsed.model?.trim() || fallback.model;
      if (/^gemini-2\.(0|5)-/.test(model) || model === "gemini-3.5-flash" || model === "gemini-3.6-flash") {
        model = "gemini-3.8-flash";
      }
      resolved = {
        geminiApiKey: typeof parsed.geminiApiKey === "string" ? parsed.geminiApiKey : "",
        model,
        onboardingDone: Boolean(parsed.onboardingDone),
      };
    } catch {
      resolved = fallback;
    }
  }
  globalThis.__otyaAiSettingsCache = resolved;
  return { ...resolved };
}

export function saveAiSettings(next: Partial<AiSettings>): AiSettings {
  const cur = getAiSettings();
  const merged: AiSettings = {
    geminiApiKey:
      typeof next.geminiApiKey === "string" && next.geminiApiKey.trim() !== ""
        ? next.geminiApiKey.trim()
        : cur.geminiApiKey,
    model: next.model?.trim() || cur.model,
    onboardingDone:
      typeof next.onboardingDone === "boolean"
        ? next.onboardingDone
        : cur.onboardingDone,
  };
  setRawSetting("ai_settings", JSON.stringify(merged));
  globalThis.__otyaAiSettingsCache = merged;
  return { ...merged };
}

function cloneReaderSettings(cfg: ReaderSettings): ReaderSettings {
  return {
    presetIds: [...cfg.presetIds],
    customSources: cfg.customSources.map((s) => ({ ...s })),
    obsidianArticlesDir: cfg.obsidianArticlesDir,
    exportDir: cfg.exportDir,
    ankiExportDeck: cfg.ankiExportDeck || "Otya English",
    azureSpeechKey: cfg.azureSpeechKey || "",
    azureSpeechRegion: cfg.azureSpeechRegion || "",
    azureSpeechVoice: cfg.azureSpeechVoice || "en-US-AvaMultilingualNeural",
  };
}

export function getReaderSettings(): ReaderSettings {
  if (globalThis.__otyaReaderSettingsCache) {
    return cloneReaderSettings(globalThis.__otyaReaderSettingsCache);
  }
  const raw = getRawSetting("reader_settings");
  let resolved: ReaderSettings = cloneReaderSettings(DEFAULT_READER_SETTINGS);
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw) as Partial<ReaderSettings>;
      resolved = {
        presetIds: Array.isArray(parsed.presetIds)
          ? parsed.presetIds.map(String)
          : [...DEFAULT_READER_SETTINGS.presetIds],
        customSources: Array.isArray(parsed.customSources)
          ? parsed.customSources
          : [],
        obsidianArticlesDir: typeof parsed.obsidianArticlesDir === "string" ? parsed.obsidianArticlesDir.trim() : "",
        exportDir: typeof parsed.exportDir === "string" ? parsed.exportDir.trim() : "",
        ankiExportDeck:
          typeof parsed.ankiExportDeck === "string" && parsed.ankiExportDeck.trim()
            ? parsed.ankiExportDeck.trim()
            : "Otya English",
        azureSpeechKey:
          typeof parsed.azureSpeechKey === "string" ? parsed.azureSpeechKey.trim() : "",
        azureSpeechRegion:
          typeof parsed.azureSpeechRegion === "string"
            ? parsed.azureSpeechRegion.trim()
            : "",
        azureSpeechVoice:
          typeof parsed.azureSpeechVoice === "string" && parsed.azureSpeechVoice.trim()
            ? parsed.azureSpeechVoice.trim()
            : "en-US-AvaMultilingualNeural",
      };
    } catch {
      resolved = cloneReaderSettings(DEFAULT_READER_SETTINGS);
    }
  }
  globalThis.__otyaReaderSettingsCache = resolved;
  return cloneReaderSettings(resolved);
}

export function saveReaderSettings(next: Partial<ReaderSettings>): ReaderSettings {
  const cur = getReaderSettings();
  const merged: ReaderSettings = {
    presetIds: Array.isArray(next.presetIds) ? next.presetIds.map(String) : cur.presetIds,
    customSources: Array.isArray(next.customSources) ? next.customSources : cur.customSources,
    obsidianArticlesDir:
      typeof next.obsidianArticlesDir === "string"
        ? next.obsidianArticlesDir.trim()
        : cur.obsidianArticlesDir,
    exportDir:
      typeof next.exportDir === "string" ? next.exportDir.trim() : cur.exportDir,
    ankiExportDeck:
      typeof next.ankiExportDeck === "string" && next.ankiExportDeck.trim()
        ? next.ankiExportDeck.trim()
        : cur.ankiExportDeck || "Otya English",
    azureSpeechKey:
      typeof next.azureSpeechKey === "string"
        ? next.azureSpeechKey.trim()
        : cur.azureSpeechKey || "",
    azureSpeechRegion:
      typeof next.azureSpeechRegion === "string"
        ? next.azureSpeechRegion.trim()
        : cur.azureSpeechRegion || "",
    azureSpeechVoice:
      typeof next.azureSpeechVoice === "string" && next.azureSpeechVoice.trim()
        ? next.azureSpeechVoice.trim()
        : cur.azureSpeechVoice || "en-US-AvaMultilingualNeural",
  };
  setRawSetting("reader_settings", JSON.stringify(merged));
  globalThis.__otyaReaderSettingsCache = cloneReaderSettings(merged);
  return cloneReaderSettings(merged);
}

export function importReaderWordsToVocab(
  words: Array<{ expression: string; meaning: string; example?: string }>,
  deckName = "Otya Reader"
): { added: number; updated: number } {
  if (!words.length) return { added: 0, updated: 0 };
  const db = getDb();
  const now = new Date().toISOString();
  const findByWordStmt = prepareCached(
    db,
    "SELECT id FROM words WHERE LOWER(word) = LOWER(?) LIMIT 1"
  );
  const findByIdStmt = prepareCached(
    db,
    "SELECT id FROM words WHERE anki_note_id = ?"
  );
  const updateExistingStmt = prepareCached(
    db,
    `UPDATE words
     SET meaning = COALESCE(NULLIF(?, ''), meaning),
         context_example = COALESCE(NULLIF(?, ''), context_example),
         productive_eligible = CASE WHEN verdict IS NULL THEN 1 ELSE productive_eligible END,
         verdict = COALESCE(verdict, 'PROMOTE'),
         verdict_reason = COALESCE(verdict_reason, 'Reader保存語（文脈記憶から即産出対象）'),
         updated_at = ?
     WHERE id = ?`
  );
  const insertStmt = prepareCached(
    db,
    `INSERT INTO words (
       anki_note_id, word, meaning, deck_name, status, streak, practice_count,
       productive_eligible, verdict, verdict_reason, context_example, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'new', 0, 0, 1, 'PROMOTE', 'Reader保存語（文脈記憶から即産出対象）', ?, ?, ?)`
  );

  let added = 0;
  let updated = 0;

  db.exec("BEGIN");
  try {
    for (const w of words) {
      const word = w.expression.trim();
      const meaning = w.meaning.trim();
      const example = (w.example || "").trim();
      if (!word) continue;

      // Deduplicate by case-insensitive expression first so we never duplicate an Anki-synced word
      const existingByWord = findByWordStmt.get(word) as
        | { id: number }
        | undefined;
      if (existingByWord) {
        updateExistingStmt.run(meaning, example, now, existingByWord.id);
        updated++;
        continue;
      }

      // Deterministic negative note id for reader-origin words so they never collide with Anki note IDs
      const lower = word.toLowerCase();
      let hash = 0;
      for (let i = 0; i < lower.length; i++) {
        hash = (hash * 31 + lower.charCodeAt(i)) | 0;
      }
      const syntheticId = -Math.abs(hash || 1);
      const existingById = findByIdStmt.get(syntheticId) as
        | { id: number }
        | undefined;
      if (existingById) {
        updateExistingStmt.run(meaning, example, now, existingById.id);
        updated++;
      } else {
        insertStmt.run(
          syntheticId,
          word,
          meaning,
          deckName,
          example || null,
          now,
          now
        );
        added++;
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  invalidateStatsCache();
  return { added, updated };
}

/* ---------- Socratic Article Discussion Sessions ---------- */

function computeSessionAvgLevel(subskills: DiscussSession["subskills"]): number {
  if (!Array.isArray(subskills) || subskills.length === 0) return 0;
  const total = subskills.reduce(
    (sum, s) => sum + (Number.isFinite(s.level) ? s.level : 0),
    0
  );
  return Math.round((total / subskills.length) * 10) / 10;
}

export function saveDiscussSession(session: DiscussSession): DiscussSession {
  const db = getDb();
  const now = session.updatedAt || new Date().toISOString();
  const normalized: DiscussSession = {
    ...session,
    updatedAt: now,
  };
  const avgLevel = computeSessionAvgLevel(normalized.subskills);
  const turnCount = Array.isArray(normalized.turns) ? normalized.turns.length : 0;
  const json = JSON.stringify(normalized);

  prepareCached(
    db,
    `INSERT INTO socratic_sessions (
      id, article_file, article_title, phase, avg_level, turn_count,
      session_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      article_file = excluded.article_file,
      article_title = excluded.article_title,
      phase = excluded.phase,
      avg_level = excluded.avg_level,
      turn_count = excluded.turn_count,
      session_json = excluded.session_json,
      updated_at = excluded.updated_at`
  ).run(
    normalized.id,
    normalized.articleFile,
    normalized.articleTitle,
    normalized.phase,
    avgLevel,
    turnCount,
    json,
    now,
    now
  );

  invalidateDiscussSummariesCache();
  return normalized;
}

export function getDiscussSessionById(sessionId: string): DiscussSession | null {
  const db = getDb();
  const row = prepareCached(
    db,
    "SELECT session_json FROM socratic_sessions WHERE id = ?"
  ).get(sessionId) as { session_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.session_json) as DiscussSession;
  } catch {
    return null;
  }
}

export function getLatestDiscussSessionByArticle(
  articleFile: string
): DiscussSession | null {
  const db = getDb();
  const row = prepareCached(
    db,
    `SELECT session_json FROM socratic_sessions
     WHERE article_file = ?
     ORDER BY updated_at DESC
     LIMIT 1`
  ).get(articleFile) as { session_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.session_json) as DiscussSession;
  } catch {
    return null;
  }
}

export function listDiscussSessionSummaries(
  limit = 100
): DiscussSessionSummary[] {
  const cached = globalThis.__otyaDiscussSummariesCache;
  if (cached && cached.limit === limit) {
    return cached.value.map((s) => ({ ...s }));
  }

  const db = getDb();
  const rows = prepareCached(
    db,
    `SELECT id, article_file, article_title, phase, avg_level, turn_count, updated_at
     FROM (
       SELECT
         id, article_file, article_title, phase, avg_level, turn_count, updated_at,
         ROW_NUMBER() OVER (PARTITION BY article_file ORDER BY updated_at DESC) AS rn
       FROM socratic_sessions
     )
     WHERE rn = 1
     ORDER BY updated_at DESC
     LIMIT ?`
  ).all(limit) as unknown as Array<{
    id: string;
    article_file: string;
    article_title: string;
    phase: DiscussSession["phase"];
    avg_level: number;
    turn_count: number;
    updated_at: string;
  }>;

  const summaries: DiscussSessionSummary[] = rows.map((row) => ({
    id: row.id,
    articleFile: row.article_file,
    articleTitle: row.article_title,
    phase: row.phase,
    avgLevel: Number(row.avg_level ?? 0),
    turnCount: Number(row.turn_count ?? 0),
    updatedAt: row.updated_at,
  }));

  globalThis.__otyaDiscussSummariesCache = { limit, value: summaries };
  return summaries.map((s) => ({ ...s }));
}

export function deleteDiscussSession(sessionId: string): boolean {
  const db = getDb();
  const res = prepareCached(
    db,
    "DELETE FROM socratic_sessions WHERE id = ?"
  ).run(sessionId);
  const deleted = Number(res.changes) > 0;
  if (deleted) {
    invalidateDiscussSummariesCache();
  }
  return deleted;
}

/* ---------- Active Vocab Hub (Productive Gate, Logs, 4/3/2 Fluency) ---------- */

export function getWordById(wordId: number): WordRecord | null {
  const db = getDb();
  const row = prepareCached(db, "SELECT * FROM words WHERE id = ?").get(
    wordId
  ) as unknown as WordRecord | undefined;
  return row || null;
}

export function getProductiveStockSummary(options?: {
  onlyJudged?: boolean;
  excludeIds?: number[];
}): string {
  const db = getDb();
  const conds = ["productive_eligible = 1"];
  const params: (string | number)[] = [];
  if (options?.onlyJudged) {
    conds.push("verdict IS NOT NULL");
  }
  if (options?.excludeIds && options.excludeIds.length > 0) {
    conds.push(`id NOT IN (${options.excludeIds.map(() => "?").join(", ")})`);
    params.push(...options.excludeIds);
  }
  const wordRows = db
    .prepare(
      `SELECT word, meaning FROM words WHERE ${conds.join(" AND ")} ORDER BY updated_at DESC`
    )
    .all(...params) as unknown as Array<{ word: string; meaning: string }>;

  const patternRows = prepareCached(
    db,
    "SELECT pattern, meaning FROM patterns ORDER BY id ASC"
  ).all() as unknown as Array<{ pattern: string; meaning: string }>;

  const lines: string[] = [];
  for (const r of wordRows) {
    const w = (r.word || "").trim();
    const m = (r.meaning || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (w) lines.push(m ? `${w}: ${m}` : w);
  }
  for (const r of patternRows) {
    const p = (r.pattern || "").trim();
    const m = (r.meaning || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (p) lines.push(m ? `${p}: ${m}` : p);
  }
  return lines.length > 0 ? lines.join("\n") : "(none yet)";
}

export function getUnjudgedWords(limit = 30): WordRecord[] {
  const db = getDb();
  return prepareCached(
    db,
    "SELECT * FROM words WHERE verdict IS NULL ORDER BY id ASC LIMIT ?"
  ).all(limit) as unknown as WordRecord[];
}

export function countUnjudgedWords(): number {
  const db = getDb();
  return (
    prepareCached(
      db,
      "SELECT COUNT(*) as c FROM words WHERE verdict IS NULL"
    ).get() as { c: number }
  ).c;
}

export function applyBatchGateVerdicts(
  items: Array<{
    wordId: number;
    verdict: ProductiveVerdict;
    priorityTier: PriorityTier;
    duplicateOf: string | null;
    verdictReason: string;
  }>
): void {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = prepareCached(
    db,
    `UPDATE words
     SET productive_eligible = ?,
         priority_tier = ?,
         verdict = ?,
         duplicate_of = ?,
         verdict_reason = ?,
         updated_at = ?
     WHERE id = ?`
  );
  db.exec("BEGIN");
  try {
    for (const item of items) {
      const eligible = item.verdict === "PROMOTE" ? 1 : 0;
      stmt.run(
        eligible,
        item.priorityTier,
        item.verdict,
        item.verdict === "DUPLICATE" ? item.duplicateOf : null,
        item.verdictReason,
        now,
        item.wordId
      );
    }
    db.exec("COMMIT");
    invalidateStatsCache();
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function toggleWordProductive(wordId: number, eligible: boolean): void {
  const db = getDb();
  const now = new Date().toISOString();
  prepareCached(
    db,
    `UPDATE words
     SET productive_eligible = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(eligible ? 1 : 0, now, wordId);
  invalidateStatsCache();
}

export function findWordIdByExpression(expression: string): number | null {
  const trimmed = expression.trim();
  if (!trimmed) return null;
  const db = getDb();
  const row = prepareCached(
    db,
    `SELECT id FROM words WHERE LOWER(word) = LOWER(?) LIMIT 1`
  ).get(trimmed) as { id: number } | undefined;
  return row ? Number(row.id) : null;
}

export function setWordProductiveAnkiNoteId(
  wordId: number,
  noteId: number
): void {
  const db = getDb();
  const now = new Date().toISOString();
  prepareCached(
    db,
    `UPDATE words
     SET productive_eligible = 1,
         verdict = COALESCE(verdict, 'PROMOTE'),
         productive_anki_note_id = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(noteId, now, wordId);
  invalidateStatsCache();
}

export function upsertProductiveWordFromCard(params: {
  word: string;
  meaning: string;
  deckName?: string;
  priorityTier?: string;
  verdictReason?: string | null;
  noteId?: number | null;
}): number | null {
  const expr = params.word.trim();
  if (!expr) return null;
  const db = getDb();
  const now = new Date().toISOString();
  const meaning = params.meaning.trim() || "(意味なし)";
  const deckName = (params.deckName || "00000_産出トレーニング").trim();
  const priorityTier = (params.priorityTier || "general").trim();
  const verdictReason = params.verdictReason?.trim() || null;
  const noteId = params.noteId && params.noteId > 0 ? params.noteId : null;

  const existing = prepareCached(
    db,
    `SELECT id FROM words WHERE LOWER(word) = LOWER(?) LIMIT 1`
  ).get(expr) as { id: number } | undefined;

  if (existing) {
    prepareCached(
      db,
      `UPDATE words
       SET productive_eligible = 1,
           verdict = 'PROMOTE',
           priority_tier = COALESCE(NULLIF(?, ''), priority_tier),
           verdict_reason = COALESCE(?, verdict_reason),
           productive_anki_note_id = COALESCE(?, productive_anki_note_id),
           updated_at = ?
       WHERE id = ?`
    ).run(priorityTier, verdictReason, noteId, now, existing.id);
    invalidateStatsCache();
    return Number(existing.id);
  }

  const fallbackAnkiId =
    noteId ??
    -parseInt(
      crypto
        .createHash("sha256")
        .update(expr.toLowerCase())
        .digest("hex")
        .slice(0, 12),
      16
    );

  prepareCached(
    db,
    `INSERT INTO words (
       anki_note_id, word, meaning, deck_name,
       status, streak, practice_count, last_practiced_at, next_review_at,
       created_at, updated_at,
       productive_eligible, priority_tier, verdict, duplicate_of, verdict_reason, productive_anki_note_id
     ) VALUES (?, ?, ?, ?, 'new', 0, 0, NULL, NULL, ?, ?, 1, ?, 'PROMOTE', NULL, ?, ?)
     ON CONFLICT(anki_note_id) DO UPDATE SET
       productive_eligible = 1,
       verdict = 'PROMOTE',
       priority_tier = excluded.priority_tier,
       verdict_reason = COALESCE(excluded.verdict_reason, words.verdict_reason),
       productive_anki_note_id = COALESCE(excluded.productive_anki_note_id, words.productive_anki_note_id),
       updated_at = excluded.updated_at`
  ).run(
    fallbackAnkiId,
    expr,
    meaning,
    deckName,
    now,
    now,
    priorityTier,
    verdictReason,
    noteId
  );

  invalidateStatsCache();
  const inserted = prepareCached(
    db,
    `SELECT id FROM words WHERE LOWER(word) = LOWER(?) LIMIT 1`
  ).get(expr) as { id: number } | undefined;
  return inserted ? Number(inserted.id) : null;
}

function getLocalDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function recordLearningLog(entry: {
  appSource: "reader" | "active_vocab" | "santa" | "manual";
  strand: "input" | "output" | "language" | "fluency";
  skill: "reading" | "listening" | "writing" | "speaking" | "vocab" | "shadowing";
  durationSec: number;
  metricLabel?: string | null;
  metricValue?: number | null;
  detail?: string | null;
}): number {
  const db = getDb();
  const now = new Date();
  const res = prepareCached(
    db,
    `INSERT INTO learning_logs
     (created_at, local_date, app_source, strand, skill, duration_sec, metric_label, metric_value, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    now.toISOString(),
    getLocalDateString(now),
    entry.appSource,
    entry.strand,
    entry.skill,
    Math.max(1, Math.round(entry.durationSec)),
    entry.metricLabel ?? null,
    entry.metricValue ?? null,
    entry.detail ?? null
  );
  return Number(res.lastInsertRowid);
}

export function saveFluencySession(entry: {
  topic: string;
  round1Words: number;
  round1Wpm: number;
  round2Words: number;
  round2Wpm: number;
  round3Words: number;
  round3Wpm: number;
  transcriptR3: string;
  aiFeedback: string;
}): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = prepareCached(
    db,
    `INSERT INTO fluency_sessions
     (created_at, topic, round1_words, round1_wpm, round2_words, round2_wpm, round3_words, round3_wpm, transcript_r3, ai_feedback)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    now,
    entry.topic,
    entry.round1Words,
    entry.round1Wpm,
    entry.round2Words,
    entry.round2Wpm,
    entry.round3Words,
    entry.round3Wpm,
    entry.transcriptR3,
    entry.aiFeedback
  );
  return Number(res.lastInsertRowid);
}

export function listFluencySessions(limit = 20): FluencySessionRecord[] {
  const db = getDb();
  return prepareCached(
    db,
    "SELECT * FROM fluency_sessions ORDER BY created_at DESC LIMIT ?"
  ).all(limit) as unknown as FluencySessionRecord[];
}

/* ---------- Cross-App Knowledge Flow Re-exports ---------- */
export {
  detectExpressionsInText,
  getCandidateEgiuUnits,
  getRecentErrorWeaknesses,
  recordSpontaneousWordsFromTranscript,
  recordSpontaneousWordUsage,
  syncProductiveCardStates,
  updateEgiuUnitFromGrading,
  type ProductiveCardStateItem,
} from "./knowledgeFlow";

export function getWordWithContext(wordId: number): WordRecord | null {
  const db = getDb();
  const row = prepareCached(
    db,
    `SELECT w.*, de.example_en AS dynamic_example_en, de.example_ja AS dynamic_example_ja
     FROM words w
     LEFT JOIN dynamic_examples de ON de.anki_note_id = w.anki_note_id
     WHERE w.id = ?`
  ).get(wordId) as unknown as WordRecord | undefined;
  return row ?? null;
}
