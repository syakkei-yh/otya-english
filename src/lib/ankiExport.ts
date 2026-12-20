import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { invokeAnkiConnect } from "./anki";
import { getAiSettings, getReaderSettings } from "./db";
import type { LookupWordCard } from "./readerTypes";

const execFileAsync = promisify(execFile);

export const DEFAULT_ANKI_EXPORT_DECK = "Otya English";
export const DEFAULT_AZURE_VOICE = "en-US-AvaMultilingualNeural";
export const DEFAULT_GEMINI_VOICE = "Kore";

const GEMINI_TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
] as const;

const TTS_CONCURRENCY = 4;

export interface AnkiExportParams {
  words: LookupWordCard[];
  deckName?: string;
  articleTitle?: string;
  includeWordAudio?: boolean;
  includeExampleAudio?: boolean;
  voiceName?: string;
  ankiConnectUrl?: string;
}

export interface AnkiExportResult {
  importedCount: number;
  skippedDuplicateCount: number;
  audioAttachedCount: number;
  deckName: string;
  audioEngine: "azure" | "gemini" | "system" | "none";
}

interface SynthesizedAudio {
  data: Buffer;
  ext: "mp3" | "m4a" | "wav";
  engine: "azure" | "gemini" | "system";
}

function escapeHtml(text: string): string {
  return (text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r\n/g, "<br>")
    .replace(/\n/g, "<br>");
}

function escapeXml(text: string): string {
  return (text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function audioFilename(
  engine: "azure" | "gemini" | "system",
  prefix: string,
  text: string,
  voice: string,
  ext: "mp3" | "m4a" | "wav"
): string {
  const normalized = text.trim().toLowerCase();
  const seed = `${engine}::${voice.toLowerCase()}::${normalized}`;
  const hex = crypto.createHash("sha256").update(seed).digest("hex").slice(0, 16);
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_]/g, "") || "audio";
  const tag = engine === "azure" ? "az" : engine === "gemini" ? "ai" : "sys";
  return `otya_en_${tag}_${safePrefix}_${hex}.${ext}`;
}

function isAzureVoiceName(voice: string): boolean {
  return /^[a-z]{2}-[A-Z]{2}-.+Neural$/.test(voice);
}

async function synthesizeWithAzureTTS(
  text: string,
  voiceName: string,
  azureKey: string,
  azureRegion: string
): Promise<SynthesizedAudio | null> {
  const cleaned = text.trim();
  if (!cleaned || !azureKey || !azureRegion) return null;

  const resolvedVoice = isAzureVoiceName(voiceName)
    ? voiceName
    : DEFAULT_AZURE_VOICE;
  const langMatch = resolvedVoice.match(/^([a-z]{2}-[A-Z]{2})-/);
  const xmlLang = langMatch ? langMatch[1] : "en-US";

  const ssml = `<speak version="1.0" xml:lang="${xmlLang}"><voice name="${escapeXml(resolvedVoice)}">${escapeXml(cleaned)}</voice></speak>`;

  try {
    const res = await fetch(
      `https://${encodeURIComponent(azureRegion)}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": azureKey,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3",
          "User-Agent": "OtyaEnglish",
        },
        body: ssml,
        signal: AbortSignal.timeout(20000),
      }
    );

    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 ? { data: buf, ext: "mp3", engine: "azure" } : null;
  } catch {
    return null;
  }
}

function wrapPcmAsWav(
  pcm: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function convertWavToM4A(wavBuf: Buffer): Promise<Buffer | null> {
  if (process.platform !== "darwin") return null;
  const tmpDir = os.tmpdir();
  const token = crypto.randomUUID();
  const wavPath = path.join(tmpDir, `otya_en_ai_${token}.wav`);
  const m4aPath = path.join(tmpDir, `otya_en_ai_${token}.m4a`);

  try {
    fs.writeFileSync(wavPath, wavBuf);
    await execFileAsync(
      "/usr/bin/afconvert",
      ["-f", "m4af", "-d", "aac", "-b", "128000", wavPath, m4aPath],
      { timeout: 15000 }
    );
    const out = fs.readFileSync(m4aPath);
    return out.length > 0 ? out : null;
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(m4aPath)) fs.unlinkSync(m4aPath);
    } catch {
      // ignore
    }
  }
}

async function synthesizeWithGeminiTTS(
  text: string,
  kind: "word" | "example",
  voiceName: string,
  apiKey: string
): Promise<SynthesizedAudio | null> {
  const cleaned = text.trim();
  if (!cleaned || !apiKey) return null;

  const geminiVoice = isAzureVoiceName(voiceName)
    ? DEFAULT_GEMINI_VOICE
    : voiceName || DEFAULT_GEMINI_VOICE;

  const prompt =
    kind === "word"
      ? `Pronounce the following English word or phrase clearly and naturally in standard American English. Say only the word or phrase itself:\n${cleaned}`
      : `Read the following English sentence clearly and naturally in standard American English. Say only the sentence itself:\n${cleaned}`;

  for (const model of GEMINI_TTS_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: geminiVoice },
                },
              },
            },
          }),
          signal: AbortSignal.timeout(25000),
        }
      );

      if (!res.ok) continue;

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }>;
      };

      const inline = data?.candidates?.[0]?.content?.parts?.find(
        (p) => p.inlineData?.data
      )?.inlineData;
      if (!inline?.data) continue;

      const rawBuf = Buffer.from(inline.data, "base64");
      if (rawBuf.length === 0) continue;

      const mime = (inline.mimeType || "").toLowerCase();
      let wavBuf: Buffer;
      if (
        mime.includes("wav") ||
        rawBuf.subarray(0, 4).toString("ascii") === "RIFF"
      ) {
        wavBuf = rawBuf;
      } else {
        const rateMatch = mime.match(/rate=(\d+)/);
        const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
        wavBuf = wrapPcmAsWav(rawBuf, sampleRate);
      }

      const m4aBuf = await convertWavToM4A(wavBuf);
      if (m4aBuf) {
        return { data: m4aBuf, ext: "m4a", engine: "gemini" };
      }
      return { data: wavBuf, ext: "wav", engine: "gemini" };
    } catch {
      // Try next TTS model
    }
  }
  return null;
}

async function synthesizeWithSystemSay(
  text: string
): Promise<SynthesizedAudio | null> {
  if (process.platform !== "darwin") return null;
  const cleaned = text.trim();
  if (!cleaned) return null;

  const tmpDir = os.tmpdir();
  const token = crypto.randomUUID();
  const aiffPath = path.join(tmpDir, `otya_en_tts_${token}.aiff`);
  const m4aPath = path.join(tmpDir, `otya_en_tts_${token}.m4a`);

  try {
    try {
      await execFileAsync(
        "/usr/bin/say",
        ["-v", "Samantha", "-o", aiffPath, "--", cleaned],
        { timeout: 15000 }
      );
    } catch {
      await execFileAsync("/usr/bin/say", ["-o", aiffPath, "--", cleaned], {
        timeout: 15000,
      });
    }

    await execFileAsync(
      "/usr/bin/afconvert",
      ["-f", "m4af", "-d", "aac", "-b", "128000", aiffPath, m4aPath],
      { timeout: 15000 }
    );

    const buf = fs.readFileSync(m4aPath);
    return buf.length > 0 ? { data: buf, ext: "m4a", engine: "system" } : null;
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(aiffPath)) fs.unlinkSync(aiffPath);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(m4aPath)) fs.unlinkSync(m4aPath);
    } catch {
      // ignore
    }
  }
}

async function synthesizeSpeech(
  text: string,
  kind: "word" | "example",
  voiceName: string,
  azureKey: string,
  azureRegion: string,
  geminiApiKey: string
): Promise<SynthesizedAudio | null> {
  if (azureKey && azureRegion) {
    const azureAudio = await synthesizeWithAzureTTS(
      text,
      voiceName,
      azureKey,
      azureRegion
    );
    if (azureAudio) return azureAudio;
  }
  if (geminiApiKey) {
    const aiAudio = await synthesizeWithGeminiTTS(
      text,
      kind,
      voiceName,
      geminiApiKey
    );
    if (aiAudio) return aiAudio;
  }
  return synthesizeWithSystemSay(text);
}

async function resolveModelAndFields(url: string): Promise<{
  modelName: string;
  frontField: string;
  backField: string;
  isEnglishForJapanese: boolean;
}> {
  let availableModels: string[] = [];
  try {
    availableModels =
      (await invokeAnkiConnect<string[]>("modelNames", {}, url)) || [];
  } catch {
    availableModels = [];
  }

  if (availableModels.includes("EnglishForJapanese")) {
    try {
      const efjFields =
        (await invokeAnkiConnect<string[]>(
          "modelFieldNames",
          { modelName: "EnglishForJapanese" },
          url
        )) || [];
      if (
        efjFields.includes("Expression") &&
        efjFields.includes("Meaning") &&
        efjFields.includes("Example")
      ) {
        return {
          modelName: "EnglishForJapanese",
          frontField: "Expression",
          backField: "Meaning",
          isEnglishForJapanese: true,
        };
      }
    } catch {
      // fallback to Basic below
    }
  }

  const chosenModel =
    availableModels.find((m) => m === "Basic" || m === "基本") ||
    availableModels[0] ||
    "Basic";

  let fields: string[] = [];
  try {
    fields =
      (await invokeAnkiConnect<string[]>(
        "modelFieldNames",
        { modelName: chosenModel },
        url
      )) || [];
  } catch {
    fields = [];
  }

  const frontField =
    fields.find((f) => f === "Front" || f === "表面") || fields[0] || "Front";
  const backField =
    fields.find((f) => f === "Back" || f === "裏面") ||
    fields[1] ||
    fields[0] ||
    "Back";

  return {
    modelName: chosenModel,
    frontField,
    backField,
    isEnglishForJapanese: false,
  };
}

function normalizeWordType(raw: string): string {
  const cleaned = (raw || "")
    .replace(/<[^>]+>/g, "")
    .replace(/^[\[【(（]+|[\]】)）]+$/g, "")
    .trim();
  if (!cleaned) return "表現";
  if (/句動詞/.test(cleaned)) return "句動詞";
  if (/名詞/.test(cleaned)) return "名詞";
  if (/動詞/.test(cleaned)) return "動詞";
  if (/形容詞/.test(cleaned)) return "形容詞";
  if (/副詞/.test(cleaned)) return "副詞";
  if (/前置詞/.test(cleaned)) return "前置詞";
  if (/接続詞/.test(cleaned)) return "接続詞";
  return cleaned;
}

function sanitizeNoSpoilerText(raw: string): string {
  return (raw || "")
    .replace(/\[sound:[^\]]*\]/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/【類】[\s\S]*$/g, "")
    .replace(/Paraphrases?:[\s\S]*$/gi, "")
    .replace(/（[A-Za-z][^）]*）/g, "")
    .replace(/\([A-Za-z][^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function formatIpa(raw: string): string {
  const cleaned = (raw || "").replace(/<[^>]+>/g, "").trim();
  if (!cleaned) return "";
  if (cleaned.startsWith("/") && cleaned.endsWith("/")) return cleaned;
  return `/${cleaned.replace(/^\/+|\/+$/g, "")}/`;
}

function formatStock(raw: string): string {
  const cleaned = (raw || "").replace(/<[^>]+>/g, "").trim();
  if (!cleaned) return "";
  if (cleaned.startsWith("[活用ストック:")) return cleaned;
  return `[活用ストック: ${cleaned}]`;
}

function buildEnglishForJapaneseFields(
  word: LookupWordCard,
  wordAudioFile?: string
): Record<string, string> {
  const cleanExpr = (word.expression || "")
    .replace(/\[sound:[^\]]*\]/gi, "")
    .replace(/<[^>]+>/g, "")
    .trim();
  const expression = wordAudioFile
    ? `${cleanExpr} [sound:${wordAudioFile}]`
    : cleanExpr;

  const meaning = sanitizeNoSpoilerText(
    word.meaning || word.context_meaning || ""
  );
  const example = (word.example_en || "")
    .replace(/\[sound:[^\]]*\]/gi, "")
    .replace(/<[^>]+>/g, "")
    .trim();
  const japanese = sanitizeNoSpoilerText(word.example_ja || "");

  const synonyms = (word.synonyms || [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2);
  const coreImage = (word.core_image || "").replace(/<[^>]+>/g, "").trim();

  let imageField = "";
  if (synonyms.length > 0 && coreImage) {
    imageField = `${escapeHtml(synonyms.join(", "))}\n<br>${escapeHtml(coreImage)}`;
  } else if (synonyms.length > 0) {
    imageField = escapeHtml(synonyms.join(", "));
  } else if (coreImage) {
    imageField = escapeHtml(coreImage);
  }

  return {
    Expression: expression,
    WordType: normalizeWordType(word.wordtype),
    Meaning: meaning,
    Example: example,
    Japanese: japanese,
    Audio: "",
    Image: imageField,
    Pronunciation: formatIpa(word.ipa),
    Stock: formatStock(word.point),
  };
}

function buildFrontHtml(word: LookupWordCard, wordAudioFile?: string): string {
  const parts: string[] = [];
  parts.push(
    `<div style="font-size:22px;font-weight:bold;">${escapeHtml(word.expression)}</div>`
  );

  const meta: string[] = [];
  if (word.ipa?.trim()) {
    meta.push(
      `<span style="color:#6b6c5a;">${escapeHtml(word.ipa.trim())}</span>`
    );
  }
  if (word.wordtype?.trim()) {
    meta.push(`<i>[${escapeHtml(word.wordtype.trim())}]</i>`);
  }
  if (meta.length > 0) {
    parts.push(`<div>${meta.join(" ")}</div>`);
  }

  if (wordAudioFile) {
    parts.push(`<div>[sound:${wordAudioFile}]</div>`);
  }

  return parts.join("<br>");
}

function buildBackHtml(
  word: LookupWordCard,
  exampleAudioFile?: string
): string {
  const parts: string[] = [];
  const mainMeaning = sanitizeNoSpoilerText(
    word.meaning || word.context_meaning || ""
  );
  if (mainMeaning) {
    parts.push(
      `<div style="font-size:17px;font-weight:bold;">${escapeHtml(mainMeaning)}</div>`
    );
  }

  const cleanContextMeaning = sanitizeNoSpoilerText(word.context_meaning || "");
  if (cleanContextMeaning && cleanContextMeaning !== mainMeaning) {
    parts.push(
      `<div style="color:#55563f;"><b>文脈:</b> ${escapeHtml(cleanContextMeaning)}</div>`
    );
  }

  const synonyms = (word.synonyms || [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (synonyms.length > 0) {
    parts.push(
      `<div><b>Synonyms:</b> ${synonyms.map(escapeHtml).join(", ")}</div>`
    );
  }

  if (word.core_image?.trim()) {
    parts.push(
      `<div style="font-size:13px;color:#55563f;">${escapeHtml(word.core_image.trim())}</div>`
    );
  }

  if (word.example_en?.trim()) {
    let block = `<div><i>${escapeHtml(word.example_en.trim())}</i>`;
    if (exampleAudioFile) {
      block += ` [sound:${exampleAudioFile}]`;
    }
    if (word.example_ja?.trim()) {
      block += `<br><span style="font-size:13px;color:#6b6c5a;">${escapeHtml(word.example_ja.trim())}</span>`;
    }
    block += "</div>";
    parts.push(block);
  }

  if (word.jp_prompt?.trim() && word.en_answer?.trim()) {
    parts.push(
      `<div style="font-size:13px;border-top:1px solid #d5d7c8;padding-top:6px;"><b>英作文:</b> ${escapeHtml(word.jp_prompt.trim())}<br>→ ${escapeHtml(word.en_answer.trim())}</div>`
    );
  }

  return parts.join("<br>");
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => run()
  );
  await Promise.all(runners);
  return results;
}

export async function exportWordsToAnki(
  params: AnkiExportParams
): Promise<AnkiExportResult> {
  const words = (params.words || []).filter((w) => w.expression?.trim());
  if (words.length === 0) {
    throw new Error("インポート対象の単語がありません。");
  }

  const url = params.ankiConnectUrl?.trim() || "http://localhost:8765";
  const targetDeck = params.deckName?.trim() || DEFAULT_ANKI_EXPORT_DECK;
  const includeWordAudio = params.includeWordAudio !== false;
  const includeExampleAudio = params.includeExampleAudio !== false;

  const readerCfg = getReaderSettings();
  const azureKey = (
    readerCfg.azureSpeechKey ||
    process.env.AZURE_SPEECH_KEY ||
    ""
  ).trim();
  const azureRegion = (
    readerCfg.azureSpeechRegion ||
    process.env.AZURE_SPEECH_REGION ||
    ""
  ).trim();

  const voice =
    params.voiceName?.trim() ||
    (azureKey && azureRegion
      ? readerCfg.azureSpeechVoice || DEFAULT_AZURE_VOICE
      : DEFAULT_GEMINI_VOICE);

  const aiCfg = getAiSettings();
  const geminiApiKey = (
    aiCfg.geminiApiKey ||
    process.env.GEMINI_API_KEY ||
    ""
  ).trim();
  const validApiKey =
    geminiApiKey && geminiApiKey !== "YOUR_GEMINI_API_KEY_HERE"
      ? geminiApiKey
      : "";

  // Verify connection and ensure deck exists
  await invokeAnkiConnect<number>("version", {}, url);
  await invokeAnkiConnect<number>("createDeck", { deck: targetDeck }, url);

  const { modelName, frontField, backField, isEnglishForJapanese } =
    await resolveModelAndFields(url);

  // Synthesize all requested audio in parallel (bounded concurrency)
  const synthesized = await mapWithConcurrency(
    words,
    TTS_CONCURRENCY,
    async (word) => {
      const [wordAudio, exampleAudio] = await Promise.all([
        includeWordAudio && word.expression?.trim()
          ? synthesizeSpeech(
              word.expression,
              "word",
              voice,
              azureKey,
              azureRegion,
              validApiKey
            )
          : Promise.resolve(null),
        !isEnglishForJapanese &&
        includeExampleAudio &&
        word.example_en?.trim()
          ? synthesizeSpeech(
              word.example_en,
              "example",
              voice,
              azureKey,
              azureRegion,
              validApiKey
            )
          : Promise.resolve(null),
      ]);
      return { word, wordAudio, exampleAudio };
    }
  );

  let importedCount = 0;
  let skippedDuplicateCount = 0;
  let audioAttachedCount = 0;
  let usedAzure = false;
  let usedGemini = false;
  let usedSystem = false;
  const addedEfjNoteIds: number[] = [];

  const tags = ["otya_english"];

  for (const { word, wordAudio, exampleAudio } of synthesized) {
    let wordAudioFile: string | undefined;
    let exampleAudioFile: string | undefined;

    if (wordAudio) {
      const filename = audioFilename(
        wordAudio.engine,
        "w",
        word.expression,
        voice,
        wordAudio.ext
      );
      await invokeAnkiConnect(
        "storeMediaFile",
        { filename, data: wordAudio.data.toString("base64") },
        url
      );
      wordAudioFile = filename;
      if (wordAudio.engine === "azure") usedAzure = true;
      else if (wordAudio.engine === "gemini") usedGemini = true;
      else usedSystem = true;
    }

    if (exampleAudio) {
      const filename = audioFilename(
        exampleAudio.engine,
        "ex",
        word.example_en,
        voice,
        exampleAudio.ext
      );
      await invokeAnkiConnect(
        "storeMediaFile",
        { filename, data: exampleAudio.data.toString("base64") },
        url
      );
      exampleAudioFile = filename;
      if (exampleAudio.engine === "azure") usedAzure = true;
      else if (exampleAudio.engine === "gemini") usedGemini = true;
      else usedSystem = true;
    }

    let fields: Record<string, string> = {};
    if (isEnglishForJapanese) {
      fields = buildEnglishForJapaneseFields(word, wordAudioFile);
    } else {
      const frontHtml = buildFrontHtml(word, wordAudioFile);
      const backHtml = buildBackHtml(word, exampleAudioFile);

      if (frontField === backField) {
        fields[frontField] = `${frontHtml}<hr>${backHtml}`;
      } else {
        fields[frontField] = frontHtml;
        fields[backField] = backHtml;
      }
    }

    try {
      const noteId = await invokeAnkiConnect<number>(
        "addNote",
        {
          note: {
            deckName: targetDeck,
            modelName,
            fields,
            options: {
              allowDuplicate: false,
              duplicateScope: "deck",
            },
            tags,
          },
        },
        url
      );
      if (isEnglishForJapanese && typeof noteId === "number" && noteId > 0) {
        addedEfjNoteIds.push(noteId);
      }
      importedCount += 1;
      if (wordAudioFile || exampleAudioFile) {
        audioAttachedCount += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes("duplicate")) {
        skippedDuplicateCount += 1;
      } else {
        throw err;
      }
    }
  }

  // Keep receptive decks (EnglishForJapanese) strictly Recognition-only (EN->JA):
  // auto-suspend newly generated ord=1 (Recall / JA->EN) sibling cards.
  if (addedEfjNoteIds.length > 0) {
    try {
      const query = addedEfjNoteIds.map((id) => `nid:${id}`).join(" OR ");
      const cardIds =
        (await invokeAnkiConnect<number[]>("findCards", { query }, url)) || [];
      if (cardIds.length > 0) {
        const infos =
          (await invokeAnkiConnect<Array<{ cardId: number; ord: number }>>(
            "cardsInfo",
            { cards: cardIds },
            url
          )) || [];
        const recallCardIds = infos
          .filter((c) => c.ord === 1)
          .map((c) => c.cardId);
        if (recallCardIds.length > 0) {
          await invokeAnkiConnect("suspend", { cards: recallCardIds }, url);
        }
      }
    } catch {
      // Non-fatal safeguard
    }
  }

  return {
    importedCount,
    skippedDuplicateCount,
    audioAttachedCount,
    deckName: targetDeck,
    audioEngine: usedAzure
      ? "azure"
      : usedGemini
        ? "gemini"
        : usedSystem
          ? "system"
          : "none",
  };
}
