import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Resolve Next.js-style extensionless TS imports when executing directly under Node 24
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier) &&
      context.parentURL
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const tsCandidate = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(tsCandidate)) {
        return { url: pathToFileURL(tsCandidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "otya-flow-verify-"));
process.env.OTYA_DATA_DIR = path.join(tmpRoot, "data");
process.env.OTYA_HUB_DB_PATH = path.join(tmpRoot, "english_hub.db");

let activeDb = null;

async function main() {
  const dbMod = await import("../src/lib/db.ts");
  const flowMod = await import("../src/lib/knowledgeFlow.ts");
  const readerMod = await import("../src/lib/reader.ts");

  const db = dbMod.getDb();
  activeDb = db;

  // Seed one productive word so getCandidateWords activates productive_eligible = 1 filter
  dbMod.upsertWords([
    {
      ankiNoteId: 1001,
      word: "mitigate",
      meaning: "軽減する",
      deckName: "TOEFL3800",
    },
  ]);
  db.prepare(
    "UPDATE words SET productive_eligible = 1, verdict = 'PROMOTE' WHERE anki_note_id = 1001"
  ).run();

  // 1. Reader finish -> productive_eligible=1 in words + saved_words preserved for Discuss/Fluency
  const articlesDir = path.join(process.env.OTYA_DATA_DIR, "reader", "articles");
  fs.mkdirSync(articlesDir, { recursive: true });
  const articleFile = "2026-12-18_test-article.md";
  fs.writeFileSync(
    path.join(articlesDir, articleFile),
    `---\ntitle: "Test Article"\nsource: "Test"\nstatus: "unread"\n---\n\nWe need to streamline compliance workflows and push back on vague terms.\n`,
    "utf-8"
  );

  readerMod.finishReaderArticle({
    file: articleFile,
    title: "Test Article",
    words: [
      {
        expression: "streamline",
        wordtype: "verb",
        ipa: "/ˈstriːmlaɪn/",
        meaning: "効率化する",
        context_meaning: "効率化する",
        synonyms: "simplify",
        core_image: "流れをスムーズにする",
        point: "業務や手続きに使う",
        example_en: "We need to streamline compliance workflows.",
        example_ja: "コンプライアンス業務を効率化する必要がある。",
        jp_prompt: "業務を効率化する",
        en_answer: "streamline workflows",
      },
      {
        expression: "push back",
        wordtype: "phrasal verb",
        ipa: "",
        meaning: "反発する・押し戻す",
        context_meaning: "反発する",
        synonyms: "resist",
        core_image: "押し返す",
        point: "on と組むことが多い",
        example_en: "They pushed back on vague terms.",
        example_ja: "曖昧な条件に反発した。",
        jp_prompt: "曖昧な条件に反発する",
        en_answer: "push back on vague terms",
      },
    ],
    syncToActiveVocab: true,
    durationSec: 180,
  });

  const candidates = dbMod.getCandidateWords([], 10, [], true);
  const candidateWords = new Set(candidates.map((w) => w.word.toLowerCase()));
  assert.ok(
    candidateWords.has("streamline"),
    "Reader-saved word 'streamline' must immediately enter Active Vocab productive pool"
  );
  assert.ok(
    candidateWords.has("push back"),
    "Reader-saved phrase 'push back' must immediately enter Active Vocab productive pool"
  );

  const loadedArticle = readerMod.getReaderArticle(articleFile);
  assert.equal(loadedArticle.draft_words.length, 0, "draft_words should be cleared on finish");
  assert.equal(
    loadedArticle.saved_words.length,
    2,
    "saved_words must persist after finish for Discuss / 4-3-2 Speaking"
  );

  // 2. EGIU rotation & grading feedback loop
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO egiu_units (unit_number, status, completion_count, needs_review, note, total_seconds, last_studied_at, updated_at)
     VALUES (1, 'completed', 1, 1, '', 300, ?, ?), (2, 'completed', 1, 1, '', 300, ?, ?)`
  ).run(nowIso, nowIso, nowIso, nowIso);

  const firstBatch = flowMod.getCandidateEgiuUnits(5, []);
  assert.equal(firstBatch.length, 2, "Should return both studied EGIU units");
  const rotatedBatch = flowMod.getCandidateEgiuUnits(5, [firstBatch[0].unitNumber]);
  assert.notEqual(
    rotatedBatch[0].unitNumber,
    firstBatch[0].unitNumber,
    "EGIU candidate selection must rotate when excluding previous unit"
  );

  flowMod.updateEgiuUnitFromGrading(1, "◎");
  const u1 = db
    .prepare("SELECT needs_review FROM egiu_units WHERE unit_number = 1")
    .get();
  assert.equal(u1.needs_review, 0, "Grading ◎ must clear EGIU needs_review");

  flowMod.updateEgiuUnitFromGrading(1, "△");
  const u1After = db
    .prepare("SELECT needs_review FROM egiu_units WHERE unit_number = 1")
    .get();
  assert.equal(u1After.needs_review, 1, "Grading △ must flag EGIU needs_review=1");

  // 3. 4/3/2 Speaking / Discuss spontaneous word detection -> words SRS
  const updatedFromTranscript = flowMod.recordSpontaneousWordsFromTranscript(
    "In our review, we streamlined the contract and mitigated legal risks while pushing back on unfair clauses.",
    ["push back"]
  );
  assert.ok(
    updatedFromTranscript.includes("streamline"),
    "Inflected 'streamlined' must match 'streamline' and update SRS"
  );
  assert.ok(
    updatedFromTranscript.includes("mitigate"),
    "Inflected 'mitigated' must match 'mitigate' and update SRS"
  );
  // Same-day repeat should NOT re-inflate already mastered '◎' word
  const repeatUpdated = flowMod.recordSpontaneousWordsFromTranscript(
    "We mitigated the risk again.",
    []
  );
  assert.ok(
    !repeatUpdated.includes("mitigate"),
    "Same-day repeat of non-due '◎' word must not inflate SRS interval"
  );

  // 4. Anki Productive Card bidirectional sync (maturity promotion + lapse reinforcement)
  dbMod.upsertWords([
    {
      ankiNoteId: 2001,
      word: "allocate",
      meaning: "割り当てる",
      deckName: "TOEIC",
    },
  ]);
  const syncRes = flowMod.syncProductiveCardStates([
    { ankiNoteId: 9001, targetChunk: "allocate", intervalDays: 21, lapses: 0 },
    { ankiNoteId: 9002, targetChunk: "mitigate", intervalDays: 1, lapses: 3 },
  ]);
  assert.equal(syncRes.promoted, 1, "Matured card (>=14d) must be promoted");
  assert.equal(syncRes.reinforced, 1, "Struggling card (lapses>=2, ivl<=3) must be reinforced");

  const allocRow = db
    .prepare("SELECT status, streak FROM words WHERE word = 'allocate'")
    .get();
  assert.equal(allocRow.status, "◎");
  assert.ok(allocRow.streak >= 3);

  const mitRow = db
    .prepare("SELECT status, streak FROM words WHERE word = 'mitigate'")
    .get();
  assert.equal(mitRow.status, "△", "Lapsed productive card must downgrade ◎ -> △ for reinforcement");
  assert.ok(mitRow.streak <= 1);

  console.log("PASS: All 5 Otya English knowledge-flow contract checks succeeded.");
}

main()
  .catch((err) => {
    console.error("FAIL:", err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      activeDb?.close?.();
    } catch {
      // ignore close errors
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      // Windows may briefly hold SQLite WAL handles until process exit
    }
  });
