import { NextResponse } from "next/server";
import {
  DEFAULT_ANKI_SETTINGS,
  DEFAULT_PRACTICE_DEFAULTS,
  DEFAULT_SHEETS_SETTINGS,
  getAiSettings,
  getDashboardStats,
  getReaderSettings,
  getSetting,
  saveAiSettings,
  saveReaderSettings,
  saveSetting,
} from "@/lib/db";
import type {
  AnkiSettings,
  PracticeDefaults,
  SheetsSettings,
} from "@/lib/types";
import type { AiSettings, ReaderSettings } from "@/lib/readerTypes";

function maskAi(ai: AiSettings) {
  const eff = (ai.geminiApiKey || process.env.GEMINI_API_KEY || "").trim();
  const hasKey = eff.length > 0 && eff !== "YOUR_GEMINI_API_KEY_HERE";
  return {
    hasKey,
    keyHint: hasKey ? `${eff.slice(0, 6)}…${eff.slice(-4)}` : "",
    model: ai.model,
    onboardingDone: ai.onboardingDone,
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const includeStats = searchParams.get("includeStats") === "1";

  const anki = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
  const sheets = getSetting<SheetsSettings>("sheets_config", DEFAULT_SHEETS_SETTINGS);
  const practice = getSetting<PracticeDefaults>(
    "practice_defaults",
    DEFAULT_PRACTICE_DEFAULTS
  );
  const ai = maskAi(getAiSettings());
  const reader = getReaderSettings();

  if (includeStats) {
    const stats = getDashboardStats();
    return NextResponse.json({ anki, sheets, practice, ai, reader, stats });
  }
  return NextResponse.json({ anki, sheets, practice, ai, reader });
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      anki?: AnkiSettings;
      sheets?: SheetsSettings;
      practice?: PracticeDefaults;
      ai?: Partial<AiSettings>;
      reader?: Partial<ReaderSettings>;
    };

    if (body.anki) saveSetting("anki_config", body.anki);
    if (body.sheets) saveSetting("sheets_config", body.sheets);
    if (body.practice) saveSetting("practice_defaults", body.practice);
    if (body.ai) saveAiSettings(body.ai);
    if (body.reader) saveReaderSettings(body.reader);

    const anki = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
    const sheets = getSetting<SheetsSettings>("sheets_config", DEFAULT_SHEETS_SETTINGS);
    const practice = getSetting<PracticeDefaults>(
      "practice_defaults",
      DEFAULT_PRACTICE_DEFAULTS
    );
    const ai = maskAi(getAiSettings());
    const reader = getReaderSettings();
    return NextResponse.json({ anki, sheets, practice, ai, reader });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "設定の保存に失敗しました。",
      },
      { status: 400 }
    );
  }
}
