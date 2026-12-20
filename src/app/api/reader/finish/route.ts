import { NextResponse } from "next/server";
import { finishReaderArticle } from "@/lib/reader";
import type { LookupWordCard } from "@/lib/readerTypes";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      file: string;
      title: string;
      words: LookupWordCard[];
      syncToActiveVocab?: boolean;
      durationSec?: number;
    };
    if (!body?.file) {
      return NextResponse.json({ error: "file パラメータが必要です" }, { status: 400 });
    }
    const res = finishReaderArticle({
      ...body,
      words: Array.isArray(body.words) ? body.words : [],
    });
    return NextResponse.json(res);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "読了処理に失敗しました" },
      { status: 500 }
    );
  }
}
