import path from "node:path";
import { NextResponse, connection } from "next/server";
import {
  deleteDiscussSession,
  getDiscussSessionById,
  getLatestDiscussSessionByArticle,
  listDiscussSessionSummaries,
  recordLearningLog,
  recordSpontaneousWordUsage,
  saveDiscussSession,
} from "@/lib/db";
import { getReaderArticle, getReaderArticleBody } from "@/lib/reader";
import {
  advanceDiscussSession,
  mergeDiscussTargetWords,
  startDiscussSession,
} from "@/lib/socratic";

export async function GET(request: Request) {
  await connection();
  try {
    const { searchParams } = new URL(request.url);
    const file = searchParams.get("file")?.trim();

    if (file) {
      const session = getLatestDiscussSessionByArticle(path.basename(file));
      return NextResponse.json({ session });
    }

    const sessions = listDiscussSessionSummaries();
    return NextResponse.json({ sessions });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "ディスカッションセッションの取得に失敗しました。",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let body: {
    file?: unknown;
    languageMode?: unknown;
    targetWords?: unknown;
  };
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object") {
      return NextResponse.json(
        { error: "リクエスト形式が不正です。" },
        { status: 400 }
      );
    }
    body = parsed as {
      file?: unknown;
      languageMode?: unknown;
      targetWords?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "JSONリクエストの解析に失敗しました。" },
      { status: 400 }
    );
  }

  const file = typeof body.file === "string" ? body.file.trim() : "";
  if (!file) {
    return NextResponse.json(
      { error: "記事ファイル名（file）を指定してください。" },
      { status: 400 }
    );
  }

  const languageMode: "en" | "mix" = body.languageMode === "mix" ? "mix" : "en";
  const passedWords = Array.isArray(body.targetWords)
    ? (body.targetWords as Array<{ expression: string; meaning: string }>)
    : [];

  let article: ReturnType<typeof getReaderArticle>;
  try {
    article = getReaderArticle(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    const msg =
      error instanceof Error ? error.message : "記事を読み込めませんでした。";
    const status = code === "ENOENT" ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }

  try {
    const articleWords =
      article.draft_words.length > 0
        ? article.draft_words
        : article.saved_words || [];
    const targetWords = mergeDiscussTargetWords(articleWords, passedWords);
    const session = await startDiscussSession({
      articleFile: article.file,
      articleTitle: article.meta.title || article.file,
      articleSource: article.meta.source || "Otya Reader",
      articleBody: article.body,
      languageMode,
      targetWords,
    });

    const saved = saveDiscussSession(session);
    return NextResponse.json({ session: saved });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "ディスカッションの開始に失敗しました。",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  let body: {
    sessionId?: unknown;
    userMessage?: unknown;
    languageMode?: unknown;
  };
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object") {
      return NextResponse.json(
        { error: "リクエスト形式が不正です。" },
        { status: 400 }
      );
    }
    body = parsed as {
      sessionId?: unknown;
      userMessage?: unknown;
      languageMode?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "JSONリクエストの解析に失敗しました。" },
      { status: 400 }
    );
  }

  const sessionId =
    typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  const userMessage =
    typeof body.userMessage === "string" ? body.userMessage.trim() : "";

  if (!sessionId) {
    return NextResponse.json(
      { error: "sessionId を指定してください。" },
      { status: 400 }
    );
  }
  if (!userMessage) {
    return NextResponse.json(
      { error: "回答を入力してから送信してください。" },
      { status: 400 }
    );
  }

  const existing = getDiscussSessionById(sessionId);
  if (!existing) {
    return NextResponse.json(
      { error: "指定されたディスカッションセッションが見つかりません。" },
      { status: 404 }
    );
  }

  const languageMode: "en" | "mix" | undefined =
    body.languageMode === "en" || body.languageMode === "mix"
      ? body.languageMode
      : undefined;

  let articleBody = "";
  try {
    articleBody = getReaderArticleBody(existing.articleFile);
  } catch {
    articleBody = "";
  }

  try {
    const updated = await advanceDiscussSession({
      session: existing,
      articleBody,
      userMessage,
      languageMode,
    });
    const saved = saveDiscussSession(updated);

    // Feed spontaneous target word usage from Discuss back into Active Vocab SRS
    let srsUpdatedWords: string[] = [];
    try {
      const prevUsed = new Set(
        (existing.usedWords || []).map((w) => w.toLowerCase())
      );
      const newlyUsed = (saved.usedWords || []).filter(
        (w) => !prevUsed.has(w.toLowerCase())
      );
      if (newlyUsed.length > 0) {
        srsUpdatedWords = recordSpontaneousWordUsage(newlyUsed);
      }
    } catch {
      // Non-fatal SRS feedback failure
    }

    try {
      const prevMs = Date.parse(existing.updatedAt);
      const rawElapsed = Number.isFinite(prevMs)
        ? Math.round((Date.now() - prevMs) / 1000)
        : 90;
      const durationSec = Math.min(300, Math.max(30, rawElapsed));
      const userTurnCount = saved.turns.filter((t) => t.role === "user").length;
      recordLearningLog({
        appSource: "reader",
        strand: "output",
        skill: "writing",
        durationSec,
        metricLabel: "discuss_turn",
        metricValue: userTurnCount,
        detail: JSON.stringify({
          sessionId: saved.id,
          articleFile: saved.articleFile,
          phase: saved.phase,
          srsUpdatedWords,
        }),
      });
    } catch {
      // Non-fatal logging failure
    }
    return NextResponse.json({ session: saved, srsUpdatedWords });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "ディスカッションの更新に失敗しました。",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get("sessionId")?.trim() || "";

    if (!sessionId) {
      return NextResponse.json(
        { error: "削除する sessionId を指定してください。" },
        { status: 400 }
      );
    }

    deleteDiscussSession(sessionId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "ディスカッションセッションの削除に失敗しました。",
      },
      { status: 500 }
    );
  }
}
