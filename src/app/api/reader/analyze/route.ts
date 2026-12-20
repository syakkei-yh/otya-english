import { NextResponse } from "next/server";
import { analyzeSentenceWithGemini } from "@/lib/reader";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      text: string;
      context: string;
      title?: string;
    };
    if (!body?.text?.trim()) {
      return NextResponse.json({ error: "text パラメータが必要です" }, { status: 400 });
    }
    const res = await analyzeSentenceWithGemini(body);
    return NextResponse.json(res);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "文の構文解析に失敗しました" },
      { status: 500 }
    );
  }
}
