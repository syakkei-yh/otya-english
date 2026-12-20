import { getEgiuUnitInfo } from "./egiuUnits";
import { getDb, invalidateStatsCache, updateWordSrs } from "./db";
import type {
  GradingPolicyDetails,
  Rating,
  TargetGrammar,
} from "./types";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Shared expression detector used by both Socratic Discussion and 4/3/2 Speaking
 * to detect spontaneous usage of target words/phrases (tolerating common inflections).
 */
export function detectExpressionsInText(
  text: string,
  expressions: string[]
): string[] {
  if (!text.trim() || expressions.length === 0) return [];
  const lowerText = text.toLowerCase();
  const matched: string[] = [];
  const seen = new Set<string>();

  for (const rawExpr of expressions) {
    const expr = rawExpr.trim();
    if (!expr) continue;
    const dedupeKey = expr.toLowerCase();
    if (seen.has(dedupeKey)) continue;

    const cleanExpr = expr.replace(/\([^)]*\)/g, "").trim();
    if (!cleanExpr) continue;
    const lowerExpr = cleanExpr.toLowerCase();

    // Multi-word expression: check phrase with flexible whitespace
    if (/\s+/.test(lowerExpr)) {
      const pattern = lowerExpr
        .split(/\s+/)
        .map((part) => escapeRegExp(part))
        .join("\\s+");
      const rx = new RegExp(`\\b${pattern}(?:s|es|ed|ing)?\\b`, "i");
      if (rx.test(lowerText)) {
        seen.add(dedupeKey);
        matched.push(expr);
      }
      continue;
    }

    // Single word: tolerate common English inflections
    const stem =
      lowerExpr.length > 4 && lowerExpr.endsWith("e")
        ? lowerExpr.slice(0, -1)
        : lowerExpr.length > 4 && lowerExpr.endsWith("y")
          ? lowerExpr.slice(0, -1)
          : lowerExpr;
    const rxExact = new RegExp(
      `\\b${escapeRegExp(lowerExpr)}(?:s|es|ed|d|ing|ly)?\\b`,
      "i"
    );
    const rxStem =
      stem !== lowerExpr
        ? new RegExp(
            `\\b${escapeRegExp(stem)}(?:e|ed|es|ing|ied|ies|ier|iest)?\\b`,
            "i"
          )
        : null;

    if (rxExact.test(lowerText) || (rxStem && rxStem.test(lowerText))) {
      seen.add(dedupeKey);
      matched.push(expr);
    }
  }

  return matched;
}

/**
 * Fetch studied EGIU grammar units from english_hub.db (prioritizing needs_review,
 * then completed / in_progress units) with rotation via excludeUnitNumbers.
 */
export function getCandidateEgiuUnits(
  limit = 5,
  excludeUnitNumbers: number[] = []
): TargetGrammar[] {
  const db = getDb();
  try {
    const cleanExcludes = excludeUnitNumbers.filter((n) => Number.isInteger(n));
    const excludeSql =
      cleanExcludes.length > 0
        ? `AND unit_number NOT IN (${cleanExcludes.map(() => "?").join(", ")})`
        : "";

    let rows = db
      .prepare(
        `SELECT unit_number, status, needs_review, last_studied_at
         FROM egiu_units
         WHERE (needs_review = 1 OR status IN ('completed', 'in_progress'))
         ${excludeSql}
         ORDER BY
           needs_review DESC,
           CASE status WHEN 'completed' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END ASC,
           COALESCE(last_studied_at, updated_at) ASC
         LIMIT ?`
      )
      .all(...cleanExcludes, limit) as unknown as Array<{
      unit_number: number;
      status: string;
      needs_review: number;
    }>;

    // Fallback without exclusions if all studied units were recently used
    if (rows.length === 0 && cleanExcludes.length > 0) {
      rows = db
        .prepare(
          `SELECT unit_number, status, needs_review, last_studied_at
           FROM egiu_units
           WHERE needs_review = 1 OR status IN ('completed', 'in_progress')
           ORDER BY
             needs_review DESC,
             CASE status WHEN 'completed' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END ASC,
             COALESCE(last_studied_at, updated_at) ASC
           LIMIT ?`
        )
        .all(limit) as unknown as Array<{
        unit_number: number;
        status: string;
        needs_review: number;
      }>;
    }

    const results: TargetGrammar[] = [];
    for (const r of rows) {
      const info = getEgiuUnitInfo(Number(r.unit_number));
      if (!info) continue;
      results.push({
        unitNumber: info.unitNumber,
        title: info.title,
        sectionTitleJa: info.sectionTitleJa,
        needsReview: Boolean(r.needs_review),
      });
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Close the EGIU ↔ Active Vocab loop: update needs_review and last_studied_at
 * based on whether the learner applied the target grammar accurately in production.
 */
export function updateEgiuUnitFromGrading(
  unitNumber: number,
  rating: Rating
): void {
  if (!Number.isInteger(unitNumber) || unitNumber < 1) return;
  const db = getDb();
  const nowIso = new Date().toISOString();
  const needsReview = rating === "◎" ? 0 : 1;

  try {
    const existing = db
      .prepare("SELECT unit_number FROM egiu_units WHERE unit_number = ?")
      .get(unitNumber) as { unit_number: number } | undefined;

    if (existing) {
      db.prepare(
        `UPDATE egiu_units
         SET needs_review = ?,
             last_studied_at = ?,
             updated_at = ?
         WHERE unit_number = ?`
      ).run(needsReview, nowIso, nowIso, unitNumber);
    }
  } catch {
    // Non-fatal if egiu_units table is unavailable
  }
}

/**
 * Aggregate recurring error patterns from practice_history.grading_details_json
 * so Active Vocab generation can subtly reinforce weak spots.
 */
export function getRecentErrorWeaknesses(limit = 15): string[] {
  const db = getDb();
  try {
    const rows = db
      .prepare(
        `SELECT grading_details_json
         FROM practice_history
         WHERE grading_details_json IS NOT NULL
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(limit) as unknown as Array<{ grading_details_json: string }>;

    const counts = new Map<string, number>();
    const samples: string[] = [];

    for (const row of rows) {
      try {
        const details = JSON.parse(
          row.grading_details_json
        ) as GradingPolicyDetails;
        if (!Array.isArray(details?.issues)) continue;
        for (const issue of details.issues) {
          if (!issue || issue.severity === "neutral") continue;
          const key = `${issue.category}:${issue.errorNature}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
          if (samples.length < 6 && issue.explanation) {
            samples.push(
              `[${issue.category}/${issue.errorNature}] ${issue.explanation.slice(0, 80)}`
            );
          }
        }
      } catch {
        // ignore malformed json
      }
    }

    if (counts.size === 0) return [];
    const topCats = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k} (${v}回)`);

    return [`頻出エラー分類: ${topCats.join(", ")}`, ...samples.slice(0, 3)];
  } catch {
    return [];
  }
}

/**
 * Advance SRS in `words` when a learner spontaneously uses target expressions
 * during Socratic Article Discussion or 4/3/2 Speaking Fluency.
 */
export function recordSpontaneousWordUsage(expressions: string[]): string[] {
  if (!expressions.length) return [];
  const db = getDb();
  const nowIso = new Date().toISOString();
  const findStmt = db.prepare(
    "SELECT id, word, status, streak, next_review_at FROM words WHERE LOWER(word) = LOWER(?) LIMIT 1"
  );
  const updated: string[] = [];

  for (const raw of expressions) {
    const expr = raw.trim();
    if (!expr) continue;
    const row = findStmt.get(expr) as
      | {
          id: number;
          word: string;
          status: string;
          streak: number;
          next_review_at: string | null;
        }
      | undefined;
    if (!row) continue;

    // Only advance SRS if the word is due or not yet mastered, to avoid inflating intervals on same-day repeats
    const isDue = !row.next_review_at || row.next_review_at <= nowIso;
    if (row.status !== "◎" || isDue) {
      updateWordSrs(row.id, "◎");
      updated.push(row.word);
    }
  }

  return updated;
}

export function findSpontaneousWordCandidates(
  transcript: string,
  priorityExpressions: string[] = []
): string[] {
  if (!transcript.trim()) return [];
  const db = getDb();
  const rows = db
    .prepare("SELECT word FROM words WHERE productive_eligible = 1")
    .all() as unknown as Array<{ word: string }>;

  const poolSet = new Set<string>();
  const pool: string[] = [];
  for (const expr of [...priorityExpressions, ...rows.map((r) => r.word)]) {
    const clean = expr.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (poolSet.has(key)) continue;
    poolSet.add(key);
    pool.push(clean);
  }

  return detectExpressionsInText(transcript, pool);
}

/**
 * Scan a free-form speaking/writing transcript (e.g. 4/3/2 Round 3) against
 * priority topic words and productive_eligible words, advancing SRS for used terms.
 */
export function recordSpontaneousWordsFromTranscript(
  transcript: string,
  priorityExpressions: string[] = []
): string[] {
  const matched = findSpontaneousWordCandidates(transcript, priorityExpressions);
  if (matched.length === 0) return [];
  return recordSpontaneousWordUsage(matched);
}

export interface ProductiveCardStateItem {
  ankiNoteId: number;
  targetChunk: string;
  intervalDays: number;
  lapses?: number;
}

/**
 * Bidirectional sync from Anki's `00000_産出トレーニング` deck back into `words` SRS:
 * 1. Matured cards (interval >= 14d) -> promote `words` SRS (`◎`).
 * 2. Struggling/lapsed cards (lapses >= 2 and interval <= 3d) -> pull `next_review_at`
 *    forward to now and downgrade `◎` -> `△` so Active Vocab reinforces them.
 */
export function syncProductiveCardStates(
  items: ProductiveCardStateItem[]
): { promoted: number; reinforced: number } {
  if (!items.length) return { promoted: 0, reinforced: 0 };
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  const findByProdId = db.prepare(
    "SELECT id, status, streak, next_review_at, last_practiced_at FROM words WHERE productive_anki_note_id = ? LIMIT 1"
  );
  const findByWord = db.prepare(
    "SELECT id, status, streak, next_review_at, last_practiced_at FROM words WHERE LOWER(word) = LOWER(?) LIMIT 1"
  );
  const bindNoteStmt = db.prepare(
    "UPDATE words SET productive_anki_note_id = COALESCE(productive_anki_note_id, ?) WHERE id = ?"
  );
  const promoteStmt = db.prepare(
    `UPDATE words
     SET status = '◎',
         streak = MAX(streak, ?),
         next_review_at = CASE
           WHEN next_review_at IS NULL OR next_review_at < ? THEN ?
           ELSE next_review_at
         END,
         productive_anki_note_id = COALESCE(productive_anki_note_id, ?),
         updated_at = ?
     WHERE id = ?`
  );
  const reinforceStmt = db.prepare(
    `UPDATE words
     SET status = CASE WHEN status = '◎' THEN '△' ELSE status END,
         streak = MIN(streak, 1),
         next_review_at = ?,
         productive_anki_note_id = COALESCE(productive_anki_note_id, ?),
         updated_at = ?
     WHERE id = ?`
  );

  let promoted = 0;
  let reinforced = 0;
  db.exec("BEGIN");
  try {
    for (const item of items) {
      const lapses = Number(item.lapses ?? 0);
      const isMatured = item.intervalDays >= 14;
      const isStruggling = lapses >= 2 && item.intervalDays <= 3;
      if (!isMatured && !isStruggling) continue;

      const row =
        (findByProdId.get(item.ankiNoteId) as
          | { id: number; status: string; streak: number; next_review_at: string | null; last_practiced_at: string | null }
          | undefined) ||
        (item.targetChunk.trim()
          ? (findByWord.get(item.targetChunk.trim()) as
              | { id: number; status: string; streak: number; next_review_at: string | null; last_practiced_at: string | null }
              | undefined)
          : undefined);
      if (!row) continue;

      if (isStruggling) {
        reinforceStmt.run(nowIso, item.ankiNoteId, nowIso, row.id);
        reinforced += 1;
      } else if (isMatured) {
        // Respect recent Active Vocab demotion ('△'/'×') within the last 14 days
        const recentlyDemotedInHub =
          (row.status === "△" || row.status === "×") &&
          Boolean(row.last_practiced_at) &&
          now.getTime() - new Date(row.last_practiced_at!).getTime() <
            14 * 24 * 60 * 60 * 1000;
        if (recentlyDemotedInHub) {
          bindNoteStmt.run(item.ankiNoteId, row.id);
          continue;
        }
        const targetStreak =
          item.intervalDays >= 60 ? 5 : item.intervalDays >= 30 ? 4 : 3;
        const nextReviewIso = new Date(
          now.getTime() + item.intervalDays * 24 * 60 * 60 * 1000
        ).toISOString();
        promoteStmt.run(
          targetStreak,
          nextReviewIso,
          nextReviewIso,
          item.ankiNoteId,
          nowIso,
          row.id
        );
        promoted += 1;
      }
    }
    db.exec("COMMIT");
    if (promoted > 0 || reinforced > 0) invalidateStatsCache();
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return { promoted, reinforced };
}
