import { NextResponse } from "next/server";
import {
  DEFAULT_SHEETS_SETTINGS,
  getDashboardStats,
  getSetting,
  saveSetting,
  upsertPatterns,
} from "@/lib/db";
import { fetchPatternsFromSheet } from "@/lib/sheets";
import type { SheetsSettings } from "@/lib/types";

export async function POST(request: Request) {
  try {
    let customUrl = "";
    try {
      const body = (await request.json()) as { spreadsheetUrl?: string };
      if (body?.spreadsheetUrl) {
        customUrl = body.spreadsheetUrl.trim();
      }
    } catch {
      // No JSON body is fine
    }

    const saved = getSetting<SheetsSettings>(
      "sheets_config",
      DEFAULT_SHEETS_SETTINGS
    );
    const spreadsheetUrl = customUrl || saved.spreadsheetUrl;

    if (!spreadsheetUrl) {
      return NextResponse.json(
        { error: "スプレッドシートのURLが設定されていません。" },
        { status: 400 }
      );
    }

    if (customUrl && customUrl !== saved.spreadsheetUrl) {
      saveSetting<SheetsSettings>("sheets_config", { spreadsheetUrl: customUrl });
    }

    const items = await fetchPatternsFromSheet(spreadsheetUrl);
    const { added, updated } = upsertPatterns(items);
    const stats = getDashboardStats();

    return NextResponse.json({
      synced: items.length,
      added,
      updated,
      stats,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "スプレッドシートの同期中にエラーが発生しました。",
      },
      { status: 500 }
    );
  }
}
