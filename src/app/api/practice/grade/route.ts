import { NextResponse } from "next/server";
import {
  commitGradingResult,
  recordLearningLog,
  updateEgiuUnitFromGrading,
} from "@/lib/db";
import { gradeAnswerWithGemini } from "@/lib/gemini";
import type {
  PracticeTone,
  TargetGrammar,
  TargetPattern,
  TargetWord,
} from "@/lib/types";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      japanesePrompt: string;
      tone: PracticeTone;
      targetWords: TargetWord[];
      targetPattern?: TargetPattern | null;
      targetGrammar?: TargetGrammar | null;
      userAnswer: string;
      durationSec?: number;
      assistedWordIds?: number[];
    };

    const trimmedAnswer = body.userAnswer?.trim() || "";
    if (!trimmedAnswer) {
      return NextResponse.json(
        { error: "英文を入力してから添削ボタンを押してください。" },
        { status: 400 }
      );
    }

    if (!Array.isArray(body.targetWords) || body.targetWords.length === 0) {
      return NextResponse.json(
        { error: "ターゲット単語の情報が不足しています。" },
        { status: 400 }
      );
    }

    const tone: PracticeTone = body.tone || "daily";
    const targetPattern = body.targetPattern || null;
    const targetGrammar = body.targetGrammar || null;

    const graded = await gradeAnswerWithGemini({
      japanesePrompt: body.japanesePrompt,
      tone,
      targetWords: body.targetWords,
      targetPattern,
      targetGrammar,
      userAnswer: trimmedAnswer,
    });

    // Atomically update all word/pattern SRS records and save history in a single SQLite transaction
    const { historyId, wordEvaluations, patternEvaluation, stats } =
      commitGradingResult({
        tone,
        japanesePrompt: body.japanesePrompt,
        targetWords: body.targetWords,
        targetPattern,
        userAnswer: trimmedAnswer,
        correctedAnswer: graded.correctedAnswer,
        modelAnswer: graded.modelAnswer,
        overallFeedback: graded.overallFeedback,
        wordEvaluations: graded.wordEvaluations,
        patternEvaluation: graded.patternEvaluation,
        policyDetails: graded.policyDetails,
        assistedWordIds: Array.isArray(body.assistedWordIds)
          ? body.assistedWordIds.filter((n) => Number.isInteger(n))
          : [],
      });

    // Close the EGIU ↔ Active Vocab loop
    if (graded.grammarEvaluation) {
      updateEgiuUnitFromGrading(
        graded.grammarEvaluation.unitNumber,
        graded.grammarEvaluation.rating
      );
    }

    const totalTargets =
      wordEvaluations.length +
      (patternEvaluation ? 1 : 0) +
      (graded.grammarEvaluation ? 1 : 0);
    const okCount =
      wordEvaluations.filter((w) => w.rating === "◎").length +
      (patternEvaluation?.rating === "◎" ? 1 : 0) +
      (graded.grammarEvaluation?.rating === "◎" ? 1 : 0);
    const okRate =
      totalTargets > 0 ? Math.round((okCount / totalTargets) * 100) / 100 : 0;
    const rawDuration = Number(body.durationSec);
    const durationSec =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.min(1800, Math.max(30, Math.round(rawDuration)))
        : 120;
    try {
      recordLearningLog({
        appSource: "active_vocab",
        strand: "output",
        skill: "writing",
        durationSec,
        metricLabel: "grade_ok_rate",
        metricValue: okRate,
        detail: JSON.stringify({
          historyId,
          tone,
          targetCount: totalTargets,
          okCount,
        }),
      });
    } catch {
      // Non-fatal logging failure
    }

    return NextResponse.json({
      result: {
        historyId,
        wordEvaluations,
        patternEvaluation,
        grammarEvaluation: graded.grammarEvaluation,
        correctedAnswer: graded.correctedAnswer,
        modelAnswer: graded.modelAnswer,
        overallFeedback: graded.overallFeedback,
        policyDetails: graded.policyDetails,
      },
      stats,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "添削中にエラーが発生しました。",
      },
      { status: 500 }
    );
  }
}
