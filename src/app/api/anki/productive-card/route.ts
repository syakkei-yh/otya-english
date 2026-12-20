import { NextResponse } from "next/server";
import { addProductiveCardToAnki } from "@/lib/anki";
import {
  DEFAULT_ANKI_SETTINGS,
  findWordIdByExpression,
  getSetting,
  getWordWithContext,
  setWordProductiveAnkiNoteId,
  upsertProductiveWordFromCard,
} from "@/lib/db";
import { generateProductiveCardWithGemini } from "@/lib/gemini";
import type { AnkiSettings } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      mode?: "word" | "error";
      wordId?: number;
      expression?: string;
      meaning?: string;
      tone?: string;
      userAnswer?: string;
      correctedAnswer?: string;
      modelAnswer?: string;
      japanesePrompt?: string;
      sourceNote?: string;
    };

    const ankiSettings = getSetting<AnkiSettings>(
      "anki_config",
      DEFAULT_ANKI_SETTINGS
    );
    const ankiUrl = ankiSettings.ankiConnectUrl || "http://127.0.0.1:8765";

    let expression = (body.expression || "").trim();
    let meaning = (body.meaning || "").trim();
    const wordId = body.wordId;
    let priorityTier = "general";
    let contextExample = "";

    if (wordId) {
      const wordRow = getWordWithContext(wordId);
      if (wordRow) {
        if (!expression) expression = wordRow.word;
        if (!meaning) meaning = wordRow.meaning;
        priorityTier = wordRow.priority_tier || "general";
        contextExample = (
          wordRow.dynamic_example_en ||
          wordRow.context_example ||
          ""
        ).trim();
      }
    }

    if (!expression) {
      return NextResponse.json(
        { error: "対象の表現または wordId を指定してください。" },
        { status: 400 }
      );
    }

    const isErrorMode = body.mode === "error" || Boolean(body.userAnswer?.trim());
    const card = await generateProductiveCardWithGemini({
      expression,
      meaning,
      tone: body.tone,
      contextExample: contextExample || undefined,
      userAnswerPlainEnglish: isErrorMode ? body.userAnswer?.trim() : undefined,
      correctedAnswer: body.correctedAnswer,
      modelAnswer: body.modelAnswer,
      japanesePrompt: body.japanesePrompt,
    });

    const today = new Date().toISOString().slice(0, 10);
    const sourceNote =
      body.sourceNote ||
      (isErrorMode
        ? `Otya English 添削エラー由来 (${today})`
        : `Otya English 単語ストック (${today})`);

    const tags = [
      "otya-productive",
      isErrorMode ? "source:active_vocab_error" : "source:active_vocab",
      `tier:${priorityTier}`,
    ];

    const sent = await addProductiveCardToAnki({
      card,
      sourceNote,
      tags,
      url: ankiUrl,
    });

    const resolvedWordId =
      wordId ??
      findWordIdByExpression(expression) ??
      findWordIdByExpression(card.target_chunk);
    if (resolvedWordId && sent.noteId > 0) {
      setWordProductiveAnkiNoteId(resolvedWordId, sent.noteId);
    } else {
      upsertProductiveWordFromCard({
        word: isErrorMode ? card.target_chunk || expression : expression,
        meaning: meaning || card.hint_ja,
        deckName: "00000_産出トレーニング",
        priorityTier,
        verdictReason: sourceNote,
        noteId: sent.noteId > 0 ? sent.noteId : null,
      });
    }

    return NextResponse.json({
      ok: true,
      noteId: sent.noteId,
      duplicate: sent.duplicate,
      card,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "産出カードの生成・送信に失敗しました。",
      },
      { status: 500 }
    );
  }
}
