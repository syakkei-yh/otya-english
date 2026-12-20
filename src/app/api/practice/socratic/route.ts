import { NextResponse } from "next/server";
import { probeActiveVocabAnswer } from "@/lib/socratic";
import type { SocraticPracticeRequest } from "@/lib/socraticTypes";

export async function POST(request: Request) {
  let body: Partial<SocraticPracticeRequest>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object") {
      return NextResponse.json(
        { error: "リクエスト形式が不正です。" },
        { status: 400 }
      );
    }
    body = parsed as Partial<SocraticPracticeRequest>;
  } catch {
    return NextResponse.json(
      { error: "JSONリクエストの解析に失敗しました。" },
      { status: 400 }
    );
  }

  const japanesePrompt =
    typeof body.japanesePrompt === "string" ? body.japanesePrompt.trim() : "";
  const userAnswer =
    typeof body.userAnswer === "string" ? body.userAnswer.trim() : "";

  if (!userAnswer) {
    return NextResponse.json(
      { error: "英文を入力してから送信してください。" },
      { status: 400 }
    );
  }

  if (!japanesePrompt) {
    return NextResponse.json(
      { error: "お題（japanesePrompt）が不足しています。" },
      { status: 400 }
    );
  }

  if (!Array.isArray(body.targetWords) || body.targetWords.length === 0) {
    return NextResponse.json(
      { error: "ターゲット単語の情報が不足しています。" },
      { status: 400 }
    );
  }

  const normalizedRequest: SocraticPracticeRequest = {
    japanesePrompt,
    sceneContext:
      typeof body.sceneContext === "string" ? body.sceneContext.trim() : "",
    targetWords: body.targetWords,
    targetPattern: body.targetPattern ?? null,
    userAnswer,
    history: Array.isArray(body.history)
      ? body.history.filter(
          (h): h is { role: "user" | "tutor"; content: string } =>
            Boolean(h) &&
            (h.role === "user" || h.role === "tutor") &&
            typeof h.content === "string"
        )
      : [],
    round:
      typeof body.round === "number" && Number.isFinite(body.round) && body.round >= 1
        ? Math.floor(body.round)
        : 1,
  };

  try {
    const result = await probeActiveVocabAnswer(normalizedRequest);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "ソクラテス添削の処理中にエラーが発生しました。",
      },
      { status: 500 }
    );
  }
}
