import { NextResponse } from "next/server";
import { translateParagraphsWithGemini } from "@/lib/reader";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      file: string;
      title?: string;
      items: Array<{ key: string; text: string }>;
    };
    if (!body?.file) {
      return NextResponse.json({ error: "file パラメータが必要です" }, { status: 400 });
    }
    const translations = await translateParagraphsWithGemini({
      file: body.file,
      title: body.title,
      items: Array.isArray(body.items) ? body.items : [],
    });
    return NextResponse.json({ translations });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "翻訳に失敗しました" },
      { status: 500 }
    );
  }
}
