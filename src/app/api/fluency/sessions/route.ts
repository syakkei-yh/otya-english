import { NextResponse } from "next/server";
import {
  listFluencySessions,
  recordLearningLog,
  saveFluencySession,
} from "@/lib/db";
import {
  findSpontaneousWordCandidates,
  recordSpontaneousWordUsage,
} from "@/lib/knowledgeFlow";
import { evaluateFluencySpeakingWithGemini } from "@/lib/gemini";

export async function GET() {
  const sessions = listFluencySessions(20);
  return NextResponse.json({ sessions });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      topic: string;
      round1Words: number;
      round1Wpm: number;
      round2Words: number;
      round2Wpm: number;
      round3Words: number;
      round3Wpm: number;
      transcriptR3?: string;
      targetWords?: string[];
      totalDurationSec?: number;
      generateFeedback?: boolean;
      mode?: "speaking" | "typing";
    };

    const mode: "speaking" | "typing" =
      body.mode === "typing" ? "typing" : "speaking";

    const topic = (body.topic || "").trim();
    if (!topic) {
      return NextResponse.json(
        { error: "トピックを入力してください。" },
        { status: 400 }
      );
    }

    const r1Words = Math.max(0, Math.round(Number(body.round1Words || 0)));
    const r2Words = Math.max(0, Math.round(Number(body.round2Words || 0)));
    const r3Words = Math.max(0, Math.round(Number(body.round3Words || 0)));
    const r1Wpm = Number(body.round1Wpm || 0);
    const r2Wpm = Number(body.round2Wpm || 0);
    const r3Wpm = Number(body.round3Wpm || 0);
    const transcriptR3 = (body.transcriptR3 || "").trim();

    const priorityWords = Array.isArray(body.targetWords)
      ? body.targetWords.filter((w): w is string => typeof w === "string")
      : [];
    const candidateUsedWords = transcriptR3
      ? findSpontaneousWordCandidates(transcriptR3, priorityWords)
      : [];

    let aiFeedback = "";
    let verifiedUsedWords: string[] = candidateUsedWords;
    if (body.generateFeedback !== false) {
      try {
        const evalRes = await evaluateFluencySpeakingWithGemini({
          topic,
          round1Wpm: r1Wpm,
          round2Wpm: r2Wpm,
          round3Wpm: r3Wpm,
          transcriptR3,
          mode,
          candidateUsedWords,
        });
        aiFeedback = evalRes.feedback;
        verifiedUsedWords = evalRes.verifiedUsedWords;
      } catch {
        aiFeedback = "（AIフィードバック生成をスキップしました）";
        verifiedUsedWords = candidateUsedWords;
      }
    }

    const sessionId = saveFluencySession({
      topic,
      round1Words: r1Words,
      round1Wpm: r1Wpm,
      round2Words: r2Words,
      round2Wpm: r2Wpm,
      round3Words: r3Words,
      round3Wpm: r3Wpm,
      transcriptR3,
      aiFeedback,
    });

    // Close the Fluency -> Active Vocab SRS loop using context-verified spontaneous vocabulary
    let srsUpdatedWords: string[] = [];
    if (verifiedUsedWords.length > 0) {
      try {
        srsUpdatedWords = recordSpontaneousWordUsage(verifiedUsedWords);
      } catch {
        // Non-fatal SRS feedback failure
      }
    }

    const totalDurationSec = Math.max(
      1,
      Math.round(Number(body.totalDurationSec || 540))
    );
    const bestWpm = r3Wpm || r2Wpm || r1Wpm;
    const logId = recordLearningLog({
      appSource: "active_vocab",
      strand: "fluency",
      skill: mode === "typing" ? "writing" : "speaking",
      durationSec: totalDurationSec,
      metricLabel: "wpm",
      metricValue: bestWpm,
      detail: JSON.stringify({
        sessionId,
        mode,
        topic,
        round1Wpm: r1Wpm,
        round2Wpm: r2Wpm,
        round3Wpm: r3Wpm,
        srsUpdatedWords,
      }),
    });

    return NextResponse.json({
      ok: true,
      sessionId,
      logId,
      aiFeedback,
      srsUpdatedWords,
      sessions: listFluencySessions(20),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "4/3/2セッションの保存に失敗しました。",
      },
      { status: 500 }
    );
  }
}
