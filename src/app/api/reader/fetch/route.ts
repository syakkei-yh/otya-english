import { NextResponse } from "next/server";
import { fetchAndSaveArticle } from "@/lib/reader";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      targetId?: string;
      customUrl?: string;
    };
    const res = await fetchAndSaveArticle(body);
    return NextResponse.json(res);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "記事の取得に失敗しました" },
      { status: 500 }
    );
  }
}
