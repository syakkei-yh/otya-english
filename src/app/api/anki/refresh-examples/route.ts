import { NextResponse } from "next/server";
import {
  getDynamicExampleStats,
  refreshDynamicExamples,
} from "@/lib/vocabRefresher";

export async function GET() {
  try {
    const summary = getDynamicExampleStats();
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "動的例文の統計取得に失敗しました",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    let maxWords = 10;
    let cooldownDays = 30;
    try {
      const body = (await request.json()) as {
        maxWords?: number;
        cooldownDays?: number;
      };
      if (typeof body?.maxWords === "number") maxWords = body.maxWords;
      if (typeof body?.cooldownDays === "number") cooldownDays = body.cooldownDays;
    } catch {
      // Optional JSON body
    }

    const result = await refreshDynamicExamples({
      maxWords,
      cooldownDays,
      syncToAnki: true,
    });
    const summary = getDynamicExampleStats();
    return NextResponse.json({ ok: true, ...result, summary });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "動的例文のリフレッシュに失敗しました",
      },
      { status: 500 }
    );
  }
}
