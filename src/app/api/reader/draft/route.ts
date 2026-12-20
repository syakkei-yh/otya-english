import { NextResponse } from "next/server";
import { saveDraftWords } from "@/lib/reader";
import type { LookupWordCard } from "@/lib/readerTypes";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      file: string;
      words: LookupWordCard[];
    };
    if (!body?.file) {
      return NextResponse.json({ error: "file パラメータが必要です" }, { status: 400 });
    }
    saveDraftWords(body.file, Array.isArray(body.words) ? body.words : []);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "下書きの保存に失敗しました" },
      { status: 500 }
    );
  }
}
