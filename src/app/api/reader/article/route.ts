import { NextResponse } from "next/server";
import { getReaderArticle } from "@/lib/reader";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const file = searchParams.get("file");
    if (!file) {
      return NextResponse.json({ error: "file パラメータが必要です" }, { status: 400 });
    }
    const data = getReaderArticle(file);
    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "記事の読み込みに失敗しました" },
      { status: 404 }
    );
  }
}
