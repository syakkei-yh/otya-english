import { NextResponse, connection } from "next/server";
import { listReaderArticles } from "@/lib/reader";
import { getReaderSettings } from "@/lib/db";
import { ARTICLE_PRESETS } from "@/lib/readerTypes";

export async function GET() {
  await connection();
  try {
    const articles = listReaderArticles();
    const settings = getReaderSettings();
    return NextResponse.json({
      articles,
      settings,
      presets: ARTICLE_PRESETS,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "記事一覧の取得に失敗しました" },
      { status: 500 }
    );
  }
}
