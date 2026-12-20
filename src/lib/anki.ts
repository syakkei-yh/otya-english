import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

interface AnkiConnectResponse<T> {
  result: T;
  error: string | null;
}

export interface AnkiNoteInfo {
  noteId: number;
  modelName: string;
  tags: string[];
  fields: Record<string, { value: string; order: number }>;
}

export async function invokeAnkiConnect<T>(
  action: string,
  params: Record<string, unknown> = {},
  url = "http://127.0.0.1:8765"
): Promise<T> {
  const candidates = [url];
  if (url.includes("://localhost:")) {
    candidates.push(url.replace("://localhost:", "://127.0.0.1:"));
  }

  let response: Response | null = null;
  for (const targetUrl of candidates) {
    try {
      response = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, version: 6, params }),
        cache: "no-store",
      });
      break;
    } catch {
      // Try next candidate (e.g. 127.0.0.1 fallback on Windows IPv6 localhost)
    }
  }

  if (!response) {
    throw new Error(
      `AnkiConnect (${url}) に接続できませんでした。Ankiアプリが起動しているか、AnkiConnectアドオン（コード: 2055492159）が導入されているか確認してください。`
    );
  }

  if (!response.ok) {
    throw new Error(`AnkiConnect からエラーが返されました (HTTP ${response.status})`);
  }

  const data = (await response.json()) as AnkiConnectResponse<T>;
  if (data.error) {
    throw new Error(`AnkiConnectエラー: ${data.error}`);
  }
  return data.result;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

function stripAnkiMarkup(raw: string): string {
  let text = raw || "";
  // Remove [sound:...] tags
  text = text.replace(/\[sound:[^\]]*\]/gi, "");
  // Unwrap cloze deletions: {{c1::answer::hint}} -> answer
  text = text.replace(/\{\{c\d+::(.*?)(?:::(.*?))?\}\}/gi, "$1");
  // Remove <style> and <script> blocks
  text = text.replace(/<style[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<script[\s\S]*?<\/script>/gi, "");
  // Convert block-level HTML tags and <br> to newlines
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/?(?:div|p|li|tr|h[1-6]|hr)[^>]*>/gi, "\n");
  // Strip remaining HTML tags
  text = text.replace(/<[^>]+>/g, "");
  // Decode HTML entities
  text = decodeHtmlEntities(text);
  // Normalize whitespace per line
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Extract pure target English word/phrase from an Anki field,
 * removing sound tags, HTML, phonetic symbols, and trailing example sentences.
 */
export function cleanAnkiWord(raw: string): string {
  const cleaned = stripAnkiMarkup(raw);
  if (!cleaned) return "";

  const lines = cleaned.split("\n");
  // Pick the first line that looks like a headword/phrase
  let candidate = lines[0] || "";

  // Remove leading numbering like "1. " or "001 "
  candidate = candidate.replace(/^\d+[.):\s]+/, "").trim();

  // Remove IPA phonetic transcriptions like /ˈɪm.plɪ.ment/ or [ˈɪmplɪmənt]
  candidate = candidate.replace(/\s*\/[^/]{2,}\/\s*/g, " ");
  candidate = candidate.replace(/\s*\[[^\]]{2,}\]\s*/g, " ");

  // Remove trailing example markers if inline
  candidate = candidate.split(/\s+(?:e\.g\.|ex\.|Example:|例文:?)\s+/i)[0];

  return candidate.replace(/\s+/g, " ").trim();
}

/**
 * Extract concise meaning from an Anki field,
 * removing sound tags, HTML, and unnecessary example sentences.
 */
export function cleanAnkiMeaning(raw: string): string {
  const cleaned = stripAnkiMarkup(raw);
  if (!cleaned) return "";

  const lines = cleaned.split("\n");
  const kept: string[] = [];

  for (const line of lines) {
    // Skip obvious example sentence lines
    if (/^(?:例(?:文)?|e\.g\.|ex\.?|example|usage|用例|※|メモ|note)\s*[:：.]/i.test(line)) {
      continue;
    }
    // Skip lines that look like a full English example sentence (5+ English words)
    const asciiLetters = (line.match(/[A-Za-z]/g) || []).length;
    const totalChars = line.length;
    const englishWordCount = (line.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || []).length;
    if (totalChars > 0 && asciiLetters / totalChars > 0.7 && englishWordCount >= 5) {
      continue;
    }
    kept.push(line);
  }

  const joined = (kept.length > 0 ? kept : [lines[0]]).join(" / ").trim();
  return joined.length > 160 ? `${joined.slice(0, 157)}...` : joined;
}

const WORD_FIELD_EXACT = [
  "expression",
  "word",
  "vocabulary",
  "vocab",
  "term",
  "headword",
  "english",
  "front",
  "単語",
  "英単語",
  "英語",
  "表現",
  "見出し語",
  "語句",
  "おもて",
  "表",
];

const MEANING_FIELD_EXACT = [
  "meaning",
  "definition",
  "def",
  "gloss",
  "translation",
  "japanese",
  "back",
  "意味",
  "日本語",
  "和訳",
  "訳",
  "語義",
  "うら",
  "裏",
];

const NON_TEXT_FIELD_RE =
  /audio|sound|voice|tts|mp3|image|img|pic|photo|furigana|reading|kana|pronunciation|ipa|phonetic|音声|画像|発音|記号/i;

const EXAMPLE_FIELD_RE =
  /example|sentence|phrase|context|usage|stock|memo|note|例文|フレーズ|用例|メモ|備考/i;

/**
 * Smartly infer the English word field and Japanese meaning field from Anki note field names
 * (and optional sample values). Works cleanly for Basic (Front/Back), TOEFL/Otya (Expression/Meaning),
 * Kin-no-Phrase (単語/意味), and arbitrary custom note types.
 */
export function detectAnkiFields(
  fields: string[],
  sampleValues?: Record<string, string>
): { wordField: string; meaningField: string } {
  if (fields.length === 0) return { wordField: "", meaningField: "" };

  const normalized = fields.map((name) => ({
    name,
    lower: name.trim().toLowerCase(),
  }));

  // 1. Exact priority match for word field
  let wordField = "";
  for (const key of WORD_FIELD_EXACT) {
    const found = normalized.find((f) => f.lower === key);
    if (found) {
      wordField = found.name;
      break;
    }
  }

  // 2. Partial match for word field (excluding audio/image/example/meaning fields)
  if (!wordField) {
    const partial = normalized.find(
      (f) =>
        !NON_TEXT_FIELD_RE.test(f.name) &&
        !EXAMPLE_FIELD_RE.test(f.name) &&
        /word|expr|vocab|term|eng|front|単語|英語|表現|見出し/i.test(f.name)
    );
    if (partial) wordField = partial.name;
  }

  // 3. Content-based fallback for word field: first non-empty mostly-ASCII field
  if (!wordField && sampleValues) {
    const byContent = fields.find((name) => {
      if (NON_TEXT_FIELD_RE.test(name)) return false;
      const val = cleanAnkiWord(sampleValues[name] || "");
      return val.length > 0 && /[A-Za-z]/.test(val);
    });
    if (byContent) wordField = byContent;
  }

  if (!wordField) {
    wordField =
      fields.find((name) => !NON_TEXT_FIELD_RE.test(name)) || fields[0];
  }

  // 1. Exact priority match for meaning field (excluding wordField)
  let meaningField = "";
  for (const key of MEANING_FIELD_EXACT) {
    const found = normalized.find(
      (f) => f.name !== wordField && f.lower === key
    );
    if (found) {
      meaningField = found.name;
      break;
    }
  }

  // 2. Partial match for meaning field (prefer non-example fields first)
  if (!meaningField) {
    const partial =
      normalized.find(
        (f) =>
          f.name !== wordField &&
          !NON_TEXT_FIELD_RE.test(f.name) &&
          !EXAMPLE_FIELD_RE.test(f.name) &&
          /mean|def|trans|japan|back|意味|日本語|和訳|訳/i.test(f.name)
      ) ||
      normalized.find(
        (f) =>
          f.name !== wordField &&
          !NON_TEXT_FIELD_RE.test(f.name) &&
          /mean|def|trans|japan|back|意味|日本語|和訳|訳/i.test(f.name)
      );
    if (partial) meaningField = partial.name;
  }

  // 3. Content-based fallback for meaning field: first non-word field with Japanese text
  if (!meaningField && sampleValues) {
    const byJapanese = fields.find((name) => {
      if (name === wordField || NON_TEXT_FIELD_RE.test(name)) return false;
      const val = stripAnkiMarkup(sampleValues[name] || "");
      return /[\u3040-\u30ff\u4e00-\u9fff]/.test(val);
    });
    if (byJapanese) meaningField = byJapanese;
  }

  if (!meaningField) {
    meaningField =
      fields.find((name) => name !== wordField && !NON_TEXT_FIELD_RE.test(name)) ||
      fields[1] ||
      fields[0];
  }

  return { wordField, meaningField };
}

export function resolveNoteFields(
  note: AnkiNoteInfo,
  configuredWordField: string,
  configuredMeaningField: string
): {
  wordField: string;
  meaningField: string;
  rawWord: string;
  rawMeaning: string;
  autoDetected: boolean;
} {
  const orderedFields = Object.entries(note.fields)
    .sort((a, b) => a[1].order - b[1].order)
    .map(([name]) => name);

  const hasWord =
    Boolean(configuredWordField) &&
    Object.prototype.hasOwnProperty.call(note.fields, configuredWordField);
  const hasMeaning =
    Boolean(configuredMeaningField) &&
    Object.prototype.hasOwnProperty.call(note.fields, configuredMeaningField);

  if (hasWord && hasMeaning) {
    return {
      wordField: configuredWordField,
      meaningField: configuredMeaningField,
      rawWord: note.fields[configuredWordField]?.value ?? "",
      rawMeaning: note.fields[configuredMeaningField]?.value ?? "",
      autoDetected: false,
    };
  }

  const samples: Record<string, string> = {};
  for (const name of orderedFields) {
    samples[name] = note.fields[name]?.value ?? "";
  }
  const detected = detectAnkiFields(orderedFields, samples);
  const wordField = hasWord ? configuredWordField : detected.wordField;
  const meaningField = hasMeaning ? configuredMeaningField : detected.meaningField;

  return {
    wordField,
    meaningField,
    rawWord: note.fields[wordField]?.value ?? "",
    rawMeaning: note.fields[meaningField]?.value ?? "",
    autoDetected: true,
  };
}

export async function getAnkiDeckNames(url: string): Promise<string[]> {
  const decks = await invokeAnkiConnect<string[]>("deckNames", {}, url);
  return decks.sort((a, b) => a.localeCompare(b));
}

export async function inspectDeckFields(
  deckName: string,
  url: string
): Promise<{
  fields: string[];
  sampleValues: Record<string, string>;
  reviewCardCount: number;
  suggestedWordField: string;
  suggestedMeaningField: string;
}> {
  const escapedDeck = deckName.replace(/"/g, '\\"');
  const reviewNoteIds = await invokeAnkiConnect<number[]>(
    "findNotes",
    { query: `deck:"${escapedDeck}" (is:review OR is:learn)` },
    url
  );

  // Fall back to any note in the deck just to inspect field names if 0 reviewed cards yet
  let sampleIds = reviewNoteIds.slice(0, 3);
  if (sampleIds.length === 0) {
    const anyIds = await invokeAnkiConnect<number[]>(
      "findNotes",
      { query: `deck:"${escapedDeck}"` },
      url
    );
    sampleIds = anyIds.slice(0, 3);
  }

  if (sampleIds.length === 0) {
    return {
      fields: [],
      sampleValues: {},
      reviewCardCount: 0,
      suggestedWordField: "",
      suggestedMeaningField: "",
    };
  }

  const notes = await invokeAnkiConnect<AnkiNoteInfo[]>(
    "notesInfo",
    { notes: sampleIds },
    url
  );

  const fieldSet = new Set<string>();
  const sampleValues: Record<string, string> = {};

  for (const note of notes) {
    const sorted = Object.entries(note.fields).sort(
      (a, b) => a[1].order - b[1].order
    );
    for (const [name, info] of sorted) {
      fieldSet.add(name);
      if (!sampleValues[name] && info.value) {
        const preview = stripAnkiMarkup(info.value).replace(/\n/g, " ");
        sampleValues[name] =
          preview.length > 60 ? `${preview.slice(0, 57)}...` : preview;
      }
    }
  }

  const fields = Array.from(fieldSet);
  const { wordField: suggestedWordField, meaningField: suggestedMeaningField } =
    detectAnkiFields(fields, sampleValues);

  return {
    fields,
    sampleValues,
    reviewCardCount: reviewNoteIds.length,
    suggestedWordField,
    suggestedMeaningField,
  };
}

export async function fetchReviewedNotesForDeck(
  deckName: string,
  url: string
): Promise<AnkiNoteInfo[]> {
  const escapedDeck = deckName.replace(/"/g, '\\"');
  const noteIds = await invokeAnkiConnect<number[]>(
    "findNotes",
    { query: `deck:"${escapedDeck}" (is:review OR is:learn)` },
    url
  );

  if (noteIds.length === 0) return [];

  // Fetch in chunks of 250 to avoid large payloads
  const allNotes: AnkiNoteInfo[] = [];
  const chunkSize = 250;
  for (let i = 0; i < noteIds.length; i += chunkSize) {
    const chunk = noteIds.slice(i, i + chunkSize);
    const notes = await invokeAnkiConnect<AnkiNoteInfo[]>(
      "notesInfo",
      { notes: chunk },
      url
    );
    allNotes.push(...notes);
  }

  return allNotes;
}

export const PRODUCTIVE_DECK_NAME = "00000_産出トレーニング";
export const PRODUCTIVE_MODEL_NAME = "Otya Productive Card";

const PRODUCTIVE_MODEL_FIELDS = [
  "Target_Chunk",
  "Hint_Initial",
  "Hint_Ja",
  "Cloze_Blank",
  "Plain_English",
  "Sentence_Full",
  "Sentence_Ja",
  "Tone_Tag",
  "Collocations",
  "Audio",
  "Source_Note",
];

const PRODUCTIVE_MODEL_CSS = `.card {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Meiryo", sans-serif;
  font-size: 18px;
  line-height: 1.6;
  color: #323325;
  background-color: #f4f0e9;
  text-align: left;
  padding: 20px;
}
.otya-card {
  max-width: 640px;
  margin: 0 auto;
  background: #ffffff;
  border: 1px solid #c9cbb6;
  border-radius: 16px;
  padding: 22px;
}
.otya-badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  color: #55563f;
  background: #f3eba8;
  padding: 3px 10px;
  border-radius: 999px;
  margin-bottom: 12px;
}
.otya-prompt {
  font-size: 19px;
  font-weight: 600;
  color: #323325;
  margin-bottom: 12px;
}
.otya-hint {
  font-size: 14px;
  color: #55563f;
  background: #f4f0e9;
  padding: 10px 12px;
  border-radius: 10px;
  margin-top: 10px;
}
.otya-answer {
  font-size: 22px;
  font-weight: 700;
  color: #2f5d3a;
  margin-bottom: 10px;
}
.otya-sentence {
  font-size: 16px;
  color: #323325;
  margin-top: 8px;
}
.otya-ja {
  font-size: 14px;
  color: #6b6c5a;
  margin-top: 4px;
}
.otya-colloc {
  font-size: 13px;
  color: #55563f;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed #c9cbb6;
}`;

export async function ensureProductiveDeckAndModel(
  url = "http://127.0.0.1:8765"
): Promise<{ createdDeck: boolean; createdModel: boolean }> {
  let createdDeck = false;
  let createdModel = false;

  const decks = await invokeAnkiConnect<string[]>("deckNames", {}, url);
  if (!decks.includes(PRODUCTIVE_DECK_NAME)) {
    await invokeAnkiConnect("createDeck", { deck: PRODUCTIVE_DECK_NAME }, url);
    createdDeck = true;
  }

  const models = await invokeAnkiConnect<string[]>("modelNames", {}, url);
  if (!models.includes(PRODUCTIVE_MODEL_NAME)) {
    await invokeAnkiConnect(
      "createModel",
      {
        modelName: PRODUCTIVE_MODEL_NAME,
        inOrderFields: PRODUCTIVE_MODEL_FIELDS,
        css: PRODUCTIVE_MODEL_CSS,
        cardTemplates: [
          {
            Name: "Productive Recall",
            Front: `<div class="otya-card">
  {{#Tone_Tag}}<div class="otya-badge">{{Tone_Tag}}</div>{{/Tone_Tag}}
  <div class="otya-prompt">{{Cloze_Blank}}</div>
  {{#Plain_English}}<div class="otya-hint">Plain English: {{Plain_English}}</div>{{/Plain_English}}
  {{#Hint_Ja}}<div class="otya-hint">Hint: {{Hint_Ja}}{{#Hint_Initial}} ({{Hint_Initial}}){{/Hint_Initial}}</div>{{/Hint_Ja}}
</div>`,
            Back: `<div class="otya-card">
  {{#Tone_Tag}}<div class="otya-badge">{{Tone_Tag}}</div>{{/Tone_Tag}}
  <div class="otya-answer">{{Target_Chunk}}</div>
  <div class="otya-sentence">{{Sentence_Full}}</div>
  {{#Sentence_Ja}}<div class="otya-ja">{{Sentence_Ja}}</div>{{/Sentence_Ja}}
  {{#Audio}}<div style="margin-top:10px;">{{Audio}}</div>{{/Audio}}
  {{#Collocations}}<div class="otya-colloc">Collocations: {{Collocations}}</div>{{/Collocations}}
</div>`,
          },
        ],
      },
      url
    );
    createdModel = true;
  }

  return { createdDeck, createdModel };
}

export function isProductiveDeck(deckName: string): boolean {
  const trimmed = deckName.trim();
  return (
    trimmed === PRODUCTIVE_DECK_NAME ||
    trimmed.startsWith(`${PRODUCTIVE_DECK_NAME}::`)
  );
}

async function findExistingProductiveNoteId(
  targetChunk: string,
  url: string
): Promise<number | null> {
  const norm = targetChunk.trim().toLowerCase();
  if (!norm) return null;
  const escaped = targetChunk.trim().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const candidates = await invokeAnkiConnect<number[]>(
    "findNotes",
    { query: `deck:"${PRODUCTIVE_DECK_NAME}" "Target_Chunk:${escaped}"` },
    url
  );
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }
  const infos = await invokeAnkiConnect<AnkiNoteInfo[]>(
    "notesInfo",
    { notes: candidates.slice(0, 30) },
    url
  );
  for (const info of infos) {
    const val = (info.fields?.Target_Chunk?.value || "").trim().toLowerCase();
    if (val === norm) {
      return info.noteId;
    }
  }
  return null;
}

async function generateAndStoreProductiveAudio(
  text: string,
  url: string
): Promise<string> {
  if (process.platform !== "darwin" && process.platform !== "win32") return "";
  const spokenText = stripAnkiMarkup(text).replace(/\s+/g, " ").trim();
  if (!spokenText) return "";

  const deadline = Date.now() + 12_000;
  let tmpDir: string | null = null;
  try {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "otya-tts-"));
    let audioBuf: Buffer = Buffer.alloc(0);
    let ext = "m4a";

    if (process.platform === "darwin") {
      const aiffPath = path.join(tmpDir, "tts.aiff");
      const m4aPath = path.join(tmpDir, "tts.m4a");

      const sayTimeout = Math.max(1000, Math.min(6000, deadline - Date.now()));
      await execFileAsync(
        "/usr/bin/say",
        ["-v", "Samantha", "-o", aiffPath, spokenText],
        { timeout: sayTimeout }
      );

      const remainingForConvert = deadline - Date.now();
      if (remainingForConvert <= 500) return "";
      await execFileAsync(
        "/usr/bin/afconvert",
        ["-f", "m4af", "-d", "aac", aiffPath, m4aPath],
        { timeout: Math.min(4000, remainingForConvert) }
      );

      audioBuf = await fs.readFile(m4aPath);
      ext = "m4a";
    } else if (process.platform === "win32") {
      const wavPath = path.join(tmpDir, "tts.wav");
      const safeText = spokenText.replace(/'/g, "''");
      const safeOut = wavPath.replace(/'/g, "''");
      const psScript = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${safeOut}'); $s.Speak('${safeText}'); $s.Dispose()`;
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psScript],
        { timeout: Math.max(2000, deadline - Date.now()), windowsHide: true }
      );
      audioBuf = await fs.readFile(wavPath);
      ext = "wav";
    }

    if (audioBuf.length === 0) return "";

    const hash = crypto
      .createHash("sha1")
      .update(spokenText.toLowerCase())
      .digest("hex")
      .slice(0, 12);
    const slug =
      spokenText
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 24) || "chunk";
    const filename = `otya_prod_${slug}_${hash}.${ext}`;

    const storedName = await invokeAnkiConnect<string>(
      "storeMediaFile",
      {
        filename,
        data: audioBuf.toString("base64"),
      },
      url
    );

    return `[sound:${storedName || filename}]`;
  } catch {
    return "";
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function addProductiveCardToAnki(params: {
  card: {
    target_chunk: string;
    hint_initial: string;
    hint_ja: string;
    cloze_blank: string;
    plain_english: string;
    sentence_full: string;
    sentence_ja?: string;
    tone_tag: string;
    collocations: string;
  };
  sourceNote: string;
  audio?: string;
  tags?: string[];
  url?: string;
}): Promise<{ noteId: number; duplicate: boolean }> {
  const url = params.url || "http://127.0.0.1:8765";
  const targetChunk = params.card.target_chunk.trim();
  if (!targetChunk) {
    throw new Error("target_chunk が空です。");
  }

  await ensureProductiveDeckAndModel(url);

  const existingId = await findExistingProductiveNoteId(targetChunk, url);
  if (existingId !== null) {
    return { noteId: existingId, duplicate: true };
  }

  const sentenceFull = params.card.sentence_full.trim();
  const audioField =
    params.audio?.trim() ||
    (await generateAndStoreProductiveAudio(sentenceFull || targetChunk, url));

  try {
    const noteId = await invokeAnkiConnect<number>(
      "addNote",
      {
        note: {
          deckName: PRODUCTIVE_DECK_NAME,
          modelName: PRODUCTIVE_MODEL_NAME,
          fields: {
            Target_Chunk: targetChunk,
            Hint_Initial: params.card.hint_initial.trim(),
            Hint_Ja: params.card.hint_ja.trim(),
            Cloze_Blank: params.card.cloze_blank.trim(),
            Plain_English: params.card.plain_english.trim(),
            Sentence_Full: sentenceFull,
            Sentence_Ja: (params.card.sentence_ja || "").trim(),
            Tone_Tag: params.card.tone_tag.trim() || "TOEFL / Business",
            Collocations: params.card.collocations.trim(),
            Audio: audioField,
            Source_Note: params.sourceNote,
          },
          options: {
            allowDuplicate: false,
            duplicateScope: "deck",
          },
          tags: params.tags || ["otya-productive", "source:active_vocab"],
        },
      },
      url
    );

    return { noteId, duplicate: false };
  } catch (err) {
    if (err instanceof Error && err.message.toLowerCase().includes("duplicate")) {
      const dupId = await findExistingProductiveNoteId(targetChunk, url);
      return { noteId: dupId ?? 0, duplicate: true };
    }
    throw err;
  }
}

export async function fetchProductiveCardStates(
  url: string,
  minIntervalDays = 14
): Promise<
  Array<{
    ankiNoteId: number;
    targetChunk: string;
    intervalDays: number;
    lapses: number;
  }>
> {
  try {
    const cids = await invokeAnkiConnect<number[]>(
      "findCards",
      { query: `deck:"${PRODUCTIVE_DECK_NAME}" -is:new` },
      url
    );
    if (!Array.isArray(cids) || cids.length === 0) return [];

    const cards = await invokeAnkiConnect<
      Array<{ cardId: number; note: number; interval?: number; lapses?: number }>
    >("cardsInfo", { cards: cids }, url);

    const byNote = new Map<number, { maxIvl: number; maxLapses: number }>();
    for (const c of cards) {
      const ivl = Number(c.interval || 0);
      const lapses = Number(c.lapses || 0);
      const prev = byNote.get(c.note) ?? { maxIvl: 0, maxLapses: 0 };
      byNote.set(c.note, {
        maxIvl: Math.max(prev.maxIvl, ivl),
        maxLapses: Math.max(prev.maxLapses, lapses),
      });
    }

    const relevantIds: number[] = [];
    for (const [nid, st] of byNote.entries()) {
      if (st.maxIvl >= minIntervalDays || (st.maxLapses >= 2 && st.maxIvl <= 3)) {
        relevantIds.push(nid);
      }
    }
    if (relevantIds.length === 0) return [];

    const notes = await invokeAnkiConnect<AnkiNoteInfo[]>(
      "notesInfo",
      { notes: relevantIds },
      url
    );

    const results: Array<{
      ankiNoteId: number;
      targetChunk: string;
      intervalDays: number;
      lapses: number;
    }> = [];
    for (const n of notes) {
      const st = byNote.get(n.noteId);
      if (!st) continue;
      const targetChunk = cleanAnkiWord(n.fields?.Target_Chunk?.value || "");
      results.push({
        ankiNoteId: n.noteId,
        targetChunk,
        intervalDays: st.maxIvl,
        lapses: st.maxLapses,
      });
    }
    return results;
  } catch {
    return [];
  }
}
