import { NextResponse } from "next/server";
import { ThinkingLevel } from "@google/genai";
import { getGeminiClient } from "@/lib/gemini";

const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // 12 MB safety cap

function normalizeMimeType(raw: string): string {
  const base = (raw || "").split(";")[0].trim().toLowerCase();
  if (
    base === "audio/webm" ||
    base === "audio/ogg" ||
    base === "audio/mp4" ||
    base === "audio/mpeg" ||
    base === "audio/wav" ||
    base === "audio/flac" ||
    base === "audio/aac"
  ) {
    return base;
  }
  return "audio/webm";
}

function buildSttPrompt(language: string): string {
  if (language === "mixed") {
    return [
      "Transcribe the user's speech accurately (English, Japanese, or a mix of both).",
      "Preserve the speaker's exact wording without translating or rewriting their grammar.",
      "Add natural punctuation and capitalization.",
      "Output ONLY the transcribed text with no explanations, labels, or surrounding quotes.",
      "If the audio contains no intelligible speech, output an empty string.",
    ].join(" ");
  }
  return [
    "Transcribe the user's spoken English accurately into text.",
    "Preserve the speaker's exact wording and grammar (do not rewrite or correct mistakes), while adding natural punctuation and capitalization.",
    "Output ONLY the transcribed text with no explanations, labels, or surrounding quotes.",
    "If the audio contains no intelligible speech, output an empty string.",
  ].join(" ");
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const audioField = formData.get("audio");
    const language = String(formData.get("language") || "en");

    if (!audioField || typeof audioField === "string") {
      return NextResponse.json(
        { error: "音声データが見つかりませんでした。" },
        { status: 400 }
      );
    }

    const arrayBuffer = await audioField.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      return NextResponse.json(
        { error: "録音データが空でした。もう一度話してみてください。" },
        { status: 400 }
      );
    }
    if (arrayBuffer.byteLength > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: "音声データが長すぎます（最大12MBまで）。短めに区切って録音してください。" },
        { status: 413 }
      );
    }

    const mimeType = normalizeMimeType(audioField.type);
    const base64Audio = Buffer.from(arrayBuffer).toString("base64");
    const { ai, model } = getGeminiClient();

    const candidateModels = Array.from(
      new Set([model, "gemini-3.5-flash", "gemini-3.5-flash-lite"].filter(Boolean))
    );

    let transcribed = "";
    let lastError: unknown = null;

    for (const candidate of candidateModels) {
      try {
        const isGemini3 = candidate.toLowerCase().includes("gemini-3");
        const response = await ai.models.generateContent({
          model: candidate,
          contents: [
            {
              role: "user",
              parts: [
                { text: buildSttPrompt(language) },
                {
                  inlineData: {
                    mimeType,
                    data: base64Audio,
                  },
                },
              ],
            },
          ],
          config: {
            temperature: 0.1,
            ...(isGemini3
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
              : {}),
          },
        });

        transcribed = (response.text || "").trim();
        // Strip accidental surrounding quotes if model added them
        if (
          (transcribed.startsWith('"') && transcribed.endsWith('"')) ||
          (transcribed.startsWith("「") && transcribed.endsWith("」"))
        ) {
          transcribed = transcribed.slice(1, -1).trim();
        }
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (lastError) {
      throw lastError;
    }

    return NextResponse.json({ text: transcribed });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "音声の文字起こしに失敗しました。",
      },
      { status: 500 }
    );
  }
}
