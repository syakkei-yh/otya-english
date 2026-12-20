import { NextResponse } from "next/server";
import { getAnkiDeckNames, inspectDeckFields } from "@/lib/anki";
import { DEFAULT_ANKI_SETTINGS, getSetting } from "@/lib/db";
import type { AnkiSettings } from "@/lib/types";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const saved = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
    const url = searchParams.get("url") || saved.ankiConnectUrl || "http://localhost:8765";
    const deck = searchParams.get("deck");

    if (deck) {
      const info = await inspectDeckFields(deck, url);
      return NextResponse.json({ deck, ...info });
    }

    const decks = await getAnkiDeckNames(url);
    return NextResponse.json({ decks });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Ankiの情報を取得できませんでした。",
      },
      { status: 502 }
    );
  }
}
