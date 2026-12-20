import { Type, type Schema } from "@google/genai";
import {
  ensureProductiveDeckAndModel,
  invokeAnkiConnect,
  isProductiveDeck,
  PRODUCTIVE_MODEL_NAME,
} from "./anki";
import { DEFAULT_ANKI_SETTINGS, getDb, getSetting } from "./db";
import { getGeminiClient } from "./gemini";
import type { AnkiSettings } from "./types";

export const DYNAMIC_EXAMPLE_FIELD = "AI_Dynamic_Example";
export const DYNAMIC_EXAMPLE_JA_FIELD = "AI_Dynamic_Example_Ja";
const TEMPLATE_MARKER = "<!-- otya-dynamic-example -->";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildTemplateBlock(enField: string, jaField: string): string {
  return (
    `\n${TEMPLATE_MARKER}\n` +
    `{{#${enField}}}\n` +
    `<div class="otya-ai-example" style="margin-top:14px;padding:10px 12px;` +
    `border-left:3px solid #6366f1;background:rgba(99,102,241,0.08);border-radius:6px;text-align:left;">` +
    `<div style="font-size:11px;opacity:0.7;margin-bottom:4px;">AI Dynamic Example</div>` +
    `<div style="font-size:15px;line-height:1.5;">{{${enField}}}</div>` +
    `{{#${jaField}}}` +
    `<div style="font-size:13px;opacity:0.82;margin-top:4px;">{{${jaField}}}</div>` +
    `{{/${jaField}}}` +
    `</div>\n` +
    `{{/${enField}}}\n`
  );
}

function formatExampleHtml(exampleEn: string, usedKnownWords: string[]): string {
  const safeEn = escapeHtml(exampleEn.trim());
  if (usedKnownWords.length > 0) {
    const badges = usedKnownWords
      .slice(0, 3)
      .map((w) => escapeHtml(w))
      .join(", ");
    return `${safeEn}<div style="font-size:11px;opacity:0.65;margin-top:4px;">既習語リンク: ${badges}</div>`;
  }
  return safeEn;
}

export interface ModelSetupReport {
  model: string;
  addedFields: string[];
  updatedTemplates: string[];
}

async function detectTargetModelsFromDecks(
  url: string,
  deckNames: string[]
): Promise<string[]> {
  const models = new Set<string>();
  for (const deck of deckNames) {
    if (!deck || isProductiveDeck(deck)) continue;
    try {
      const escaped = deck.replace(/"/g, '\\"');
      const noteIds = await invokeAnkiConnect<number[]>(
        "findNotes",
        { query: `deck:"${escaped}"` },
        url
      );
      if (!Array.isArray(noteIds) || noteIds.length === 0) continue;
      const sample = noteIds.slice(0, 30);
      const infos = await invokeAnkiConnect<Array<{ modelName: string }>>(
        "notesInfo",
        { notes: sample },
        url
      );
      for (const info of infos) {
        if (info.modelName && info.modelName !== PRODUCTIVE_MODEL_NAME) {
          models.add(info.modelName);
        }
      }
    } catch {
      // Ignore individual deck errors
    }
  }
  return Array.from(models);
}

export async function setupAnkiDynamicExampleFields(
  url: string,
  targetModels?: string[]
): Promise<{
  productive: { createdDeck: boolean; createdModel: boolean };
  models: ModelSetupReport[];
}> {
  const productive = await ensureProductiveDeckAndModel(url);
  const existingModels = await invokeAnkiConnect<string[]>("modelNames", {}, url);
  const existingSet = new Set(existingModels);

  let modelsToPatch = targetModels?.filter((m) => existingSet.has(m)) ?? [];
  if (modelsToPatch.length === 0) {
    const settings = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
    const enabledDecks = settings.decks
      .filter((d) => d.enabled && !isProductiveDeck(d.deckName))
      .map((d) => d.deckName);
    if (enabledDecks.length > 0) {
      modelsToPatch = await detectTargetModelsFromDecks(url, enabledDecks);
    }
  }
  if (modelsToPatch.length === 0) {
    modelsToPatch = existingModels.filter((m) => m !== PRODUCTIVE_MODEL_NAME);
  }

  const report: ModelSetupReport[] = [];
  const block = buildTemplateBlock(DYNAMIC_EXAMPLE_FIELD, DYNAMIC_EXAMPLE_JA_FIELD);

  for (const modelName of modelsToPatch) {
    if (!existingSet.has(modelName) || modelName === PRODUCTIVE_MODEL_NAME) continue;
    try {
      const fields = await invokeAnkiConnect<string[]>(
        "modelFieldNames",
        { modelName },
        url
      );
      const addedFields: string[] = [];
      for (const fname of [DYNAMIC_EXAMPLE_FIELD, DYNAMIC_EXAMPLE_JA_FIELD]) {
        if (!fields.includes(fname)) {
          await invokeAnkiConnect(
            "modelFieldAdd",
            { modelName, fieldName: fname },
            url
          );
          addedFields.push(fname);
        }
      }

      const templates = await invokeAnkiConnect<
        Record<string, { Front?: string; Back?: string }>
      >("modelTemplates", { modelName }, url);
      const updatedTemplates: Record<string, { Back: string }> = {};
      for (const [tmplName, tmplBody] of Object.entries(templates)) {
        const back = tmplBody?.Back || "";
        if (
          !back.includes(TEMPLATE_MARKER) &&
          !back.includes(`{{${DYNAMIC_EXAMPLE_FIELD}}}`)
        ) {
          updatedTemplates[tmplName] = { Back: back + block };
        }
      }

      if (Object.keys(updatedTemplates).length > 0) {
        await invokeAnkiConnect(
          "updateModelTemplates",
          {
            model: {
              name: modelName,
              templates: updatedTemplates,
            },
          },
          url
        );
      }

      report.push({
        model: modelName,
        addedFields,
        updatedTemplates: Object.keys(updatedTemplates),
      });
    } catch {
      // Skip models that reject modification (e.g. locked add-on models)
    }
  }

  return { productive, models: report };
}

export interface DynamicExampleSummary {
  totalGenerated: number;
  lastUpdatedAt: string | null;
  recent: Array<{
    ankiNoteId: number;
    word: string;
    exampleEn: string;
    exampleJa: string;
    usedKnownWords: string[];
    naturalnessScore: number;
    updatedAt: string;
  }>;
}

export function getDynamicExampleStats(): DynamicExampleSummary {
  const db = getDb();
  const countRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt, MAX(updated_at) AS latest FROM dynamic_examples"
    )
    .get() as { cnt?: number; latest?: string | null } | undefined;

  const recentRows = db
    .prepare(
      `SELECT anki_note_id, word, example_en, example_ja, used_known_words_json, naturalness_score, updated_at
       FROM dynamic_examples
       ORDER BY updated_at DESC
       LIMIT 6`
    )
    .all() as Array<{
    anki_note_id: number;
    word: string;
    example_en: string;
    example_ja: string;
    used_known_words_json: string;
    naturalness_score: number;
    updated_at: string;
  }>;

  return {
    totalGenerated: Number(countRow?.cnt || 0),
    lastUpdatedAt: countRow?.latest || null,
    recent: recentRows.map((r) => {
      let used: string[] = [];
      try {
        const parsed = JSON.parse(r.used_known_words_json);
        if (Array.isArray(parsed)) used = parsed.map(String);
      } catch {
        // ignore
      }
      return {
        ankiNoteId: r.anki_note_id,
        word: r.word,
        exampleEn: r.example_en,
        exampleJa: r.example_ja,
        usedKnownWords: used,
        naturalnessScore: r.naturalness_score,
        updatedAt: r.updated_at,
      };
    }),
  };
}

interface GeneratedExampleItem {
  noteId: number;
  word: string;
  example_en: string;
  example_ja: string;
  used_known_words: string[];
  naturalness_score: number;
}

const DYNAMIC_EXAMPLE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    examples: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          noteId: { type: Type.INTEGER },
          word: { type: Type.STRING },
          example_en: { type: Type.STRING },
          example_ja: { type: Type.STRING },
          used_known_words: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          naturalness_score: { type: Type.INTEGER },
        },
        required: [
          "noteId",
          "word",
          "example_en",
          "example_ja",
          "used_known_words",
          "naturalness_score",
        ],
      },
    },
  },
  required: ["examples"],
};

function validateGeneratedEntry(
  entry: GeneratedExampleItem,
  minScore = 4
): boolean {
  if (!Number.isInteger(entry.noteId) || entry.noteId <= 0) return false;
  const word = (entry.word || "").trim();
  const en = (entry.example_en || "").trim();
  const ja = (entry.example_ja || "").trim();
  if (!word || !en || !ja) return false;
  if (Number(entry.naturalness_score || 0) < minScore) return false;
  const head = word.toLowerCase().split(/\s+/)[0] || "";
  const stem = head.replace(/(?:ing|ed|es|s)$/, "");
  if (stem.length >= 3 && !en.toLowerCase().includes(stem)) {
    return false;
  }
  return true;
}

export async function refreshDynamicExamples(options?: {
  maxWords?: number;
  cooldownDays?: number;
  syncToAnki?: boolean;
}): Promise<{
  processed: number;
  savedToDb: number;
  updatedInAnki: number;
  ankiConnected: boolean;
  examples: GeneratedExampleItem[];
}> {
  const maxWords = Math.min(20, Math.max(1, options?.maxWords ?? 10));
  const cooldownDays = Math.max(1, options?.cooldownDays ?? 30);
  const syncToAnki = options?.syncToAnki !== false;

  const db = getDb();
  const cutoffIso = new Date(
    Date.now() - cooldownDays * 24 * 60 * 60 * 1000
  ).toISOString();

  // Select Anki-synced words (anki_note_id > 0) not refreshed within cooldownDays
  const targets = db
    .prepare(
      `SELECT w.anki_note_id, w.word, w.meaning, w.deck_name
       FROM words w
       LEFT JOIN dynamic_examples d ON d.anki_note_id = w.anki_note_id
       WHERE w.anki_note_id > 0
         AND (d.updated_at IS NULL OR d.updated_at < ?)
       ORDER BY (d.updated_at IS NULL) DESC, d.updated_at ASC, w.updated_at DESC
       LIMIT ?`
    )
    .all(cutoffIso, maxWords) as Array<{
    anki_note_id: number;
    word: string;
    meaning: string;
    deck_name: string;
  }>;

  if (targets.length === 0) {
    return {
      processed: 0,
      savedToDb: 0,
      updatedInAnki: 0,
      ankiConnected: false,
      examples: [],
    };
  }

  // Known word pool for organic i+1 linking
  const knownPoolRows = db
    .prepare(
      `SELECT DISTINCT word FROM words
       WHERE anki_note_id > 0
       ORDER BY RANDOM()
       LIMIT 60`
    )
    .all() as Array<{ word: string }>;
  const knownPool = knownPoolRows.map((r) => r.word).filter(Boolean);

  const { ai, model } = getGeminiClient();
  const prompt = `あなたは英語学習用の自然な例文を作成するエキスパートです。
以下の対象単語リストそれぞれについて、実用的な1文の英語例文と自然な日本語訳を作成してください。

ルール:
1. 各例文は必ず対象単語（またはその自然な活用形）を含むこと。
2. できるだけ以下の「既習語プール」から1〜2語を無理なく自然に組み込み、組み込んだ語を used_known_words に記載すること（不自然になる場合は無理に入れなくてよい）。
3. 例文は12〜24語程度で、ビジネス・日常・時事の自然な文脈にすること。
4. naturalness_score は 1〜5 の整数で自己評価すること（4以上が自然）。

既習語プール:
${knownPool.slice(0, 50).join(", ")}

対象単語リスト:
${JSON.stringify(
  targets.map((t) => ({
    noteId: t.anki_note_id,
    word: t.word,
    meaning: t.meaning,
  })),
  null,
  2
)}`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: DYNAMIC_EXAMPLE_SCHEMA,
      temperature: 0.7,
    },
  });

  const rawText = response.text || "{}";
  const parsed = JSON.parse(rawText) as { examples?: GeneratedExampleItem[] };
  const validExamples = (parsed.examples || []).filter((e) =>
    validateGeneratedEntry(e, 4)
  );

  const nowIso = new Date().toISOString();
  const upsertStmt = db.prepare(
    `INSERT INTO dynamic_examples (
       anki_note_id, word, example_en, example_ja, used_known_words_json, naturalness_score, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(anki_note_id) DO UPDATE SET
       word = excluded.word,
       example_en = excluded.example_en,
       example_ja = excluded.example_ja,
       used_known_words_json = excluded.used_known_words_json,
       naturalness_score = excluded.naturalness_score,
       updated_at = excluded.updated_at`
  );

  for (const e of validExamples) {
    upsertStmt.run(
      e.noteId,
      e.word.trim(),
      e.example_en.trim(),
      e.example_ja.trim(),
      JSON.stringify(e.used_known_words || []),
      Math.min(5, Math.max(1, Number(e.naturalness_score) || 4)),
      nowIso
    );
  }

  let ankiConnected = false;
  let updatedInAnki = 0;

  if (syncToAnki && validExamples.length > 0) {
    const settings = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
    const url = settings.ankiConnectUrl || "http://127.0.0.1:8765";
    try {
      await invokeAnkiConnect("version", {}, url);
      ankiConnected = true;

      // Ensure fields exist on models of updated notes
      const noteIds = validExamples.map((e) => e.noteId);
      const infos = await invokeAnkiConnect<
        Array<{ noteId: number; modelName: string; fields: Record<string, unknown> }>
      >("notesInfo", { notes: noteIds }, url);

      const modelsMissingFields = new Set<string>();
      for (const info of infos) {
        if (
          info.modelName &&
          info.modelName !== PRODUCTIVE_MODEL_NAME &&
          (!info.fields?.[DYNAMIC_EXAMPLE_FIELD] ||
            !info.fields?.[DYNAMIC_EXAMPLE_JA_FIELD])
        ) {
          modelsMissingFields.add(info.modelName);
        }
      }

      if (modelsMissingFields.size > 0) {
        await setupAnkiDynamicExampleFields(url, Array.from(modelsMissingFields));
      }

      for (const e of validExamples) {
        try {
          await invokeAnkiConnect(
            "updateNoteFields",
            {
              note: {
                id: e.noteId,
                fields: {
                  [DYNAMIC_EXAMPLE_FIELD]: formatExampleHtml(
                    e.example_en,
                    e.used_known_words || []
                  ),
                  [DYNAMIC_EXAMPLE_JA_FIELD]: escapeHtml(e.example_ja.trim()),
                },
              },
            },
            url
          );
          updatedInAnki += 1;
        } catch {
          // Skip individual note failure (e.g. deleted note)
        }
      }
    } catch {
      ankiConnected = false;
    }
  }

  return {
    processed: targets.length,
    savedToDb: validExamples.length,
    updatedInAnki,
    ankiConnected,
    examples: validExamples,
  };
}
