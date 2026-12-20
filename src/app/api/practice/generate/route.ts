import { NextResponse } from "next/server";
import {
  getCandidateEgiuUnits,
  getCandidatePatterns,
  getCandidateWords,
  getRecentErrorWeaknesses,
} from "@/lib/db";
import { generateQuestionWithGemini } from "@/lib/gemini";
import type { PracticeTone } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      decks?: string[];
      wordCount?: number;
      tone?: PracticeTone;
      includePattern?: boolean;
      excludeWordIds?: number[];
      excludePatternIds?: number[];
      excludeEgiuUnitNumbers?: number[];
    };

    const decks = Array.isArray(body.decks) ? body.decks : [];
    const wordCount = Math.min(Math.max(Number(body.wordCount || 3), 2), 5);
    const tone: PracticeTone =
      body.tone === "business" ||
      body.tone === "academic" ||
      body.tone === "casual"
        ? body.tone
        : "daily";
    const includePattern = body.includePattern !== false;
    const excludeWordIds = Array.isArray(body.excludeWordIds)
      ? body.excludeWordIds.filter((n) => Number.isInteger(n))
      : [];
    const excludePatternIds = Array.isArray(body.excludePatternIds)
      ? body.excludePatternIds.filter((n) => Number.isInteger(n))
      : [];
    const excludeEgiuUnitNumbers = Array.isArray(body.excludeEgiuUnitNumbers)
      ? body.excludeEgiuUnitNumbers.filter((n) => Number.isInteger(n))
      : [];

    const candidates = getCandidateWords(decks, 10, excludeWordIds);
    if (candidates.length === 0) {
      return NextResponse.json(
        {
          error:
            "出題できる単語がデータベースにありません。まず「設定」タブでデッキを設定し、「Anki同期」を実行してください。",
        },
        { status: 400 }
      );
    }

    const candidatePatterns = includePattern
      ? getCandidatePatterns(8, excludePatternIds)
      : [];

    const rawEgiuUnits = getCandidateEgiuUnits(5, excludeEgiuUnitNumbers);
    // Cognitive load guard: avoid stacking syntax pattern + non-urgent EGIU grammar simultaneously
    const candidateEgiuUnits =
      candidatePatterns.length === 0
        ? rawEgiuUnits
        : rawEgiuUnits.filter((u) => u.needsReview);
    const recentErrorWeaknesses = getRecentErrorWeaknesses(15);

    const question = await generateQuestionWithGemini({
      candidates,
      candidatePatterns,
      candidateEgiuUnits,
      recentErrorWeaknesses,
      wordCount,
      tone,
    });

    return NextResponse.json({
      question,
      candidateCount: candidates.length,
      candidatePatternCount: candidatePatterns.length,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "問題の生成中にエラーが発生しました。",
      },
      { status: 500 }
    );
  }
}
