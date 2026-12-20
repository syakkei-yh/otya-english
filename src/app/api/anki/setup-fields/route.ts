import { NextResponse } from "next/server";
import { DEFAULT_ANKI_SETTINGS, getSetting } from "@/lib/db";
import { setupAnkiDynamicExampleFields } from "@/lib/vocabRefresher";
import type { AnkiSettings } from "@/lib/types";

export async function POST(request: Request) {
  try {
    let customUrl: string | undefined;
    try {
      const body = (await request.json()) as { ankiConnectUrl?: string };
      if (body?.ankiConnectUrl?.trim()) {
        customUrl = body.ankiConnectUrl.trim();
      }
    } catch {
      // Optional JSON body
    }

    const settings = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
    const url = customUrl || settings.ankiConnectUrl || "http://127.0.0.1:8765";

    const result = await setupAnkiDynamicExampleFields(url);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Anki 初期セットアップに失敗しました",
      },
      { status: 500 }
    );
  }
}
