import { NextResponse } from "next/server";
import { lookupWordWithGemini } from "@/lib/reader";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      word: string;
      sentence: string;
      title?: string;
    };
    if (!body?.word?.trim()) {
      return NextResponse.json({ error: "word パラメータが必要です" }, { status: 400 });
    }
    const card = await lookupWordWithGemini(body);
    return NextResponse.json(card);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "単語の検索に失敗しました" },
      { status: 500 }
    );
  }
}
