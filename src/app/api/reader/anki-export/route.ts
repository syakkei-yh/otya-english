import { NextResponse } from "next/server";
import { exportWordsToAnki } from "@/lib/ankiExport";
import {
  DEFAULT_ANKI_SETTINGS,
  getReaderSettings,
  getSetting,
  saveReaderSettings,
} from "@/lib/db";
import type { LookupWordCard } from "@/lib/readerTypes";
import type { AnkiSettings } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      words?: LookupWordCard[];
      deckName?: string;
      articleTitle?: string;
      includeWordAudio?: boolean;
      includeExampleAudio?: boolean;
      voiceName?: string;
    };

    const words = Array.isArray(body?.words) ? body.words : [];
    if (words.length === 0) {
      return NextResponse.json(
        { error: "追加する単語がありません。" },
        { status: 400 }
      );
    }

    const readerCfg = getReaderSettings();
    const deckName =
      body.deckName?.trim() || readerCfg.ankiExportDeck || "Otya English";

    const updates: { ankiExportDeck?: string; azureSpeechVoice?: string } = {};
    if (body.deckName?.trim() && body.deckName.trim() !== readerCfg.ankiExportDeck) {
      updates.ankiExportDeck = body.deckName.trim();
    }
    if (
      body.voiceName?.trim() &&
      /^[a-z]{2}-[A-Z]{2}-.+Neural$/.test(body.voiceName.trim()) &&
      body.voiceName.trim() !== readerCfg.azureSpeechVoice
    ) {
      updates.azureSpeechVoice = body.voiceName.trim();
    }
    if (Object.keys(updates).length > 0) {
      saveReaderSettings(updates);
    }

    const ankiCfg = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
    const result = await exportWordsToAnki({
      words,
      deckName,
      articleTitle: body.articleTitle,
      includeWordAudio: body.includeWordAudio,
      includeExampleAudio: body.includeExampleAudio,
      voiceName: body.voiceName,
      ankiConnectUrl: ankiCfg.ankiConnectUrl || "http://localhost:8765",
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Anki への自動追加に失敗しました。",
      },
      { status: 502 }
    );
  }
}
