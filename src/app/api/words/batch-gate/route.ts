import { NextResponse } from "next/server";
import {
  applyBatchGateVerdicts,
  countUnjudgedWords,
  getDashboardStats,
  getProductiveStockSummary,
  getUnjudgedWords,
} from "@/lib/db";
import { batchGateWordsWithGemini, GATE_MODEL } from "@/lib/gemini";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      batchSize?: number;
    };
    const batchSize = Math.min(Math.max(Number(body.batchSize || 30), 1), 50);

    const targets = getUnjudgedWords(batchSize);
    if (targets.length === 0) {
      return NextResponse.json({
        processed: 0,
        remaining: 0,
        promoted: 0,
        receptiveOnly: 0,
        duplicate: 0,
        model: GATE_MODEL,
        results: [],
        stats: getDashboardStats(),
      });
    }

    const stockSummary = getProductiveStockSummary({
      onlyJudged: true,
      excludeIds: targets.map((w) => w.id),
    });

    const results = await batchGateWordsWithGemini({
      words: targets,
      stockSummary,
    });

    applyBatchGateVerdicts(results);

    const remaining = countUnjudgedWords();
    const promoted = results.filter((r) => r.verdict === "PROMOTE").length;
    const receptiveOnly = results.filter(
      (r) => r.verdict === "RECEPTIVE_ONLY"
    ).length;
    const duplicate = results.filter((r) => r.verdict === "DUPLICATE").length;

    return NextResponse.json({
      processed: results.length,
      remaining,
      promoted,
      receptiveOnly,
      duplicate,
      model: GATE_MODEL,
      results,
      stats: getDashboardStats(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "AI一括仕分け中にエラーが発生しました。",
      },
      { status: 500 }
    );
  }
}
