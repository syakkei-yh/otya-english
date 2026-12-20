import crypto from "node:crypto";
import { ThinkingLevel, Type, type Schema } from "@google/genai";
import { generateJsonWithLowLatency, getGeminiClient } from "./gemini";
import { detectExpressionsInText } from "./knowledgeFlow";
import type { LookupWordCard } from "./readerTypes";
import type {
  DiscussSession,
  DiscussTurn,
  SocraticPracticeRequest,
  SocraticPracticeResponse,
  SubskillProgress,
} from "./socraticTypes";

function clipTurnText(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

/* ---------- Text & Target Word Utilities ---------- */

export function excerptArticleBody(body: string, maxChars = 4800): string {
  const cleaned = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (cleaned.length <= maxChars) return cleaned;

  const headBudget = Math.floor(maxChars * 0.55);
  const midBudget = Math.floor(maxChars * 0.2);
  const tailBudget = maxChars - headBudget - midBudget;

  const sliceAtBoundary = (text: string, start: number, len: number): string => {
    const raw = text.slice(start, start + len);
    if (start + len >= text.length) return raw.trim();
    const lastBreak = Math.max(raw.lastIndexOf("\n\n"), raw.lastIndexOf(". "));
    return (lastBreak > len * 0.6 ? raw.slice(0, lastBreak + 1) : raw).trim();
  };

  const head = sliceAtBoundary(cleaned, 0, headBudget);
  const midStart = Math.max(
    headBudget,
    Math.floor((cleaned.length - midBudget) / 2)
  );
  const mid = sliceAtBoundary(cleaned, midStart, midBudget);
  const tailStart = Math.max(midStart + midBudget, cleaned.length - tailBudget);
  const tail = cleaned.slice(tailStart).trim();

  return `${head}\n\n[...]\n\n${mid}\n\n[...]\n\n${tail}`;
}

export function mergeDiscussTargetWords(
  draftWords: LookupWordCard[] = [],
  passedWords: Array<{ expression: string; meaning: string }> = [],
  maxWords = 24
): Array<{ expression: string; meaning: string }> {
  const seen = new Set<string>();
  const merged: Array<{ expression: string; meaning: string }> = [];

  const pushWord = (expressionRaw: unknown, meaningRaw: unknown) => {
    if (merged.length >= maxWords) return;
    if (typeof expressionRaw !== "string") return;
    const expression = expressionRaw.trim();
    if (!expression) return;
    const key = expression.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const meaning = typeof meaningRaw === "string" ? meaningRaw.trim() : "";
    merged.push({ expression, meaning });
  };

  for (const w of passedWords) {
    if (w && typeof w === "object") {
      pushWord(w.expression, w.meaning);
    }
  }
  for (const d of draftWords) {
    if (d && typeof d === "object") {
      pushWord(d.expression, d.context_meaning || d.meaning);
    }
  }

  return merged;
}

function detectTargetWordsInText(
  text: string,
  targetWords: Array<{ expression: string; meaning: string }>
): string[] {
  return detectExpressionsInText(
    text,
    targetWords.map((tw) => tw.expression)
  );
}

/* ---------- 1. Active Vocab Socratic Grading Probe ---------- */

const SOCRATIC_PRACTICE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    readyForFinalGrade: {
      type: Type.BOOLEAN,
      description:
        "すべてのターゲット単語とターゲット構文が意味・文法・コロケーション・品詞の面で自然かつ正確に書けていれば true、1つでも未修正の課題があれば false",
    },
    focusPoint: {
      type: Type.STRING,
      description:
        "今回フォーカスする最重要ポイントの短い日本語ラベル（例: '前置詞とコロケーション', 'ターゲット構文の語順', '時制と意味のズレ', '最終確認完了'）",
    },
    briefVerdict: {
      type: Type.STRING,
      description:
        "お世辞や感嘆符を一切排除した、冷静・簡潔・率直な日本語1文の現状評価",
    },
    probeQuestion: {
      type: Type.STRING,
      description:
        "答えや修正英文を一切明かさずに、ユーザー自身に気づかせる鋭い日本語の問いかけ1つのみ（readyForFinalGrade が true のときは空文字）",
    },
  },
  required: ["readyForFinalGrade", "focusPoint", "briefVerdict", "probeQuestion"],
};

export async function probeActiveVocabAnswer(
  req: SocraticPracticeRequest
): Promise<SocraticPracticeResponse> {
  const round = Number.isFinite(req.round) && req.round > 0 ? Math.floor(req.round) : 1;

  // Hard cap at round 3 so the learner always advances smoothly to final Editorial Review & SRS
  if (round >= 3) {
    return {
      readyForFinalGrade: true,
      focusPoint: "最終添削へ移行",
      briefVerdict: "推敲ラウンドが完了しました。通常添削で最終評価と解説を確認します。",
      probeQuestion: "",
    };
  }

  const { ai, model } = getGeminiClient();

  const targetList = req.targetWords
    .map((w) => `- ${w.word} (${w.pos}) : ${w.meaning}`)
    .join("\n");

  const patternSection = req.targetPattern
    ? `\n# ターゲット構文\n- [${req.targetPattern.category}] ${req.targetPattern.pattern} : ${req.targetPattern.meaning}\n`
    : "";

  const recentHistory = Array.isArray(req.history) ? req.history.slice(-4) : [];
  const historySection =
    recentHistory.length > 0
      ? `\n# これまでのやり取り（直近）\n${recentHistory
          .map(
            (h) =>
              `${h.role === "tutor" ? "Tutor" : "Learner"}: ${clipTurnText(h.content, 600)}`
          )
          .join("\n")}\n`
      : "";

  const prompt = `あなたは Jane Street 流のソクラテス式英作文チューターです。
学習者が自分の力で英文の欠陥に気づき修正できるよう、答えを絶対に教えずに「1つだけの鋭い問いかけ」で導いてください。

# 場面
${req.sceneContext || "自然な英語表現の練習"}

# 日本語のお題
${req.japanesePrompt}

# 必須ターゲット単語
${targetList}
${patternSection}${historySection}
# 現在のラウンド: ${round} / 2（次で最終添削）
# 学習者の最新ドラフト
${req.userAnswer}

# 厳守すべきソクラテス原則
1. **模範解答・修正案の完全禁止（最重要）**: 修正後の英文、正しいフレーズ、正解の前置詞や動詞形を probeQuestion / briefVerdict に絶対に書かないこと。例えば「committed to にしてください」は厳禁。「commit の後に繋ぐ前置詞と動詞の形はこれで自然でしょうか？」のように、学習者自身に考えさせること。
2. **問いは必ず1つだけ**: 課題が複数あっても、最も優先度の高い1点（優先順位: ①未使用・誤用のターゲット単語 → ②ターゲット構文の崩れ → ③コロケーション・前置詞・品詞の不自然さ → ④日本語お題との意味・時制のズレ）に絞り、probeQuestion には質問を1つだけ書くこと。
3. **空虚なお世辞の完全禁止**: 「素晴らしい！」「いい挑戦です！」「惜しい！」「よく頑張りました！」「Great job!」などの褒め言葉・感嘆符を一切使わないこと。冷静・率直・簡潔・知的な口調に徹すること。
4. **readyForFinalGrade の厳格な判定**:
   - すべてのターゲット単語${req.targetPattern ? "とターゲット構文" : ""}が正しく自然に使われ、日本語お題の意図が明確に伝わっていれば true（probeQuestion は空文字）。
   - 1つでも未使用・誤用・文法ミス・不自然なコロケーションが残っていれば false とし、鋭い1問を返すこと。
5. すべての出力テキスト（focusPoint, briefVerdict, probeQuestion）は自然な日本語で簡潔に記述すること。`;

  const text = await generateJsonWithLowLatency({
    ai,
    model,
    contents: prompt,
    temperature: 0.25,
    responseSchema: SOCRATIC_PRACTICE_SCHEMA,
    thinkingLevel: ThinkingLevel.LOW,
  });

  if (!text) {
    throw new Error("Gemini APIからソクラテス応答を取得できませんでした。");
  }

  const parsed = JSON.parse(text) as Partial<SocraticPracticeResponse>;
  const readyForFinalGrade = Boolean(parsed.readyForFinalGrade);
  const focusPoint = (parsed.focusPoint || "").trim() || (readyForFinalGrade ? "最終確認完了" : "表現の精密化");
  const briefVerdict =
    (parsed.briefVerdict || "").trim() ||
    (readyForFinalGrade
      ? "ターゲット表現の要件を満たしています。最終添削へ進みます。"
      : "ターゲット表現の使い方にもう一点検証が必要です。");
  const probeQuestion = readyForFinalGrade
    ? ""
    : (parsed.probeQuestion || "").trim() ||
      "ターゲット単語の品詞と前後の語の繋がりが、お題の意図と一致しているか見直してみてください。どの部分を直すべきでしょうか？";

  return {
    readyForFinalGrade,
    focusPoint,
    briefVerdict,
    probeQuestion,
  };
}

/* ---------- 2. Socratic Article Discussion ---------- */

const START_DISCUSS_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    subskills: {
      type: Type.ARRAY,
      description: "この記事に特化した4〜5個の思考・表現サブスキル",
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.STRING,
            description: "英小文字とアンダースコアの短いID（例: core_thesis, underlying_premise, tradeoff, application, vocab_precision）",
          },
          name: {
            type: Type.STRING,
            description: "簡潔なスキル名（16文字以内、例: 核心的主張 / 前提の検証 / 反論とトレードオフ / 実務への応用 / 語彙の精密運用）",
          },
          description: {
            type: Type.STRING,
            description: "この記事の内容に即した1文の具体的な評価基準（日本語）",
          },
        },
        required: ["id", "name", "description"],
      },
    },
    openingQuestion: {
      type: Type.STRING,
      description: "記事の核心的な論点・緊張関係に踏み込む、厳密に1つだけの初回診断質問",
    },
    coachingNote: {
      type: Type.STRING,
      description: "学習の視点や活用できるターゲット語彙を1行で静かに示す日本語メモ（不要なら空文字）",
    },
  },
  required: ["subskills", "openingQuestion", "coachingNote"],
};

export async function startDiscussSession(params: {
  articleFile: string;
  articleTitle: string;
  articleSource: string;
  articleBody: string;
  languageMode: "en" | "mix";
  targetWords: Array<{ expression: string; meaning: string }>;
}): Promise<DiscussSession> {
  const { ai, model } = getGeminiClient();
  const {
    articleFile,
    articleTitle,
    articleSource,
    articleBody,
    languageMode,
    targetWords,
  } = params;

  const excerpt = excerptArticleBody(articleBody, 5000);
  const vocabSection =
    targetWords.length > 0
      ? `\n# 学習者がこの記事から保存したターゲット語彙\n${targetWords
          .map((w) => `- ${w.expression}${w.meaning ? ` (${w.meaning})` : ""}`)
          .join("\n")}\n`
      : "";

  const langRule =
    languageMode === "en"
      ? "openingQuestion は知的で明晰な英語のみで書くこと（2〜3文以内、質問は必ず1つだけ）。"
      : "openingQuestion は自然な英語で核心の問いを1つ提示し、その直後に思考を整理するための簡潔な日本語の補助説明（1文）を添える日英ミックス形式で書くこと（質問は全体で1つだけ）。";

  const subskillCountNote =
    targetWords.length > 0
      ? "5個のサブスキルを設計し、そのうち最後の1つは必ず記事のターゲット語彙を文脈で精密に使う力（例: id='vocab_precision', name='語彙の精密運用'）にすること。"
      : "4〜5個の記事固有の分析サブスキル（例: 核心的主張、前提と根拠の検証、反論・トレードオフ、現実・実務への応用など）を設計すること。";

  const prompt = `あなたは Jane Street 流のソクラテス式チューターです。
学習者が読んだ英語記事について、深い批判的思考と英語での発信力を鍛える1対1ディスカッションを開始します。

# 記事タイトル
${articleTitle}
# 出典
${articleSource}
# 記事本文（抜粋）
${excerpt}
${vocabSection}
# タスク
1. ${subskillCountNote}
   - 各サブスキルの description には、この記事の具体的なテーマ・主張・論点に紐づけた到達目標を日本語1文で書くこと（汎用的な定型文にしないこと）。
2. 初回の診断質問（openingQuestion）を1つだけ作成すること。
   - 「この記事を読んでどう思いましたか？」のような曖昧な質問は禁止。
   - 筆者の核心的な主張、隠れた前提、または中心的なトレードオフに対して立場と根拠を問う、鋭く具体的な1問にすること。
   - 記事の要約や模範解答を先に語らないこと。
   - 空虚なお世辞・挨拶（「こんにちは！」「素晴らしい記事ですね！」等）は一切書かないこと。
3. ${langRule}
4. coachingNote には、回答の着眼点や使うと効果的そうなターゲット語彙（あれば1〜2語）を日本語1行で簡潔に示すこと。`;

  const text = await generateJsonWithLowLatency({
    ai,
    model,
    contents: prompt,
    temperature: 0.35,
    responseSchema: START_DISCUSS_SCHEMA,
    thinkingLevel: ThinkingLevel.LOW,
  });

  if (!text) {
    throw new Error("Gemini APIからディスカッションの開始データを取得できませんでした。");
  }

  const parsed = JSON.parse(text) as {
    subskills?: Array<{ id?: string; name?: string; description?: string }>;
    openingQuestion?: string;
    coachingNote?: string;
  };

  const seenIds = new Set<string>();
  const rawSkills = Array.isArray(parsed.subskills) ? parsed.subskills : [];
  const subskills: SubskillProgress[] = [];

  for (let i = 0; i < rawSkills.length && subskills.length < 5; i++) {
    const s = rawSkills[i];
    const cleanId =
      (s.id || `skill_${i + 1}`)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_") || `skill_${i + 1}`;
    if (seenIds.has(cleanId)) continue;
    seenIds.add(cleanId);
    subskills.push({
      id: cleanId,
      name: (s.name || `観点 ${i + 1}`).trim(),
      description: (s.description || "記事の論点を根拠とともに説明できる").trim(),
      level: 0,
      verifiedCount: 0,
      lastTestedTurn: 0,
    });
  }

  if (subskills.length < 4) {
    const fallbacks: Array<{ id: string; name: string; description: string }> = [
      {
        id: "core_thesis",
        name: "核心的主張",
        description: "筆者の中心的な主張と結論を自分の言葉で正確に定式化できる",
      },
      {
        id: "underlying_premise",
        name: "前提と根拠",
        description: "筆者の議論を支える前提や根拠の強み・弱みを検証できる",
      },
      {
        id: "counterargument",
        name: "反論・トレードオフ",
        description: "筆者の立場に対する有力な反論やトレードオフを具体的に提示できる",
      },
      {
        id: "practical_application",
        name: "現実への応用",
        description: "記事の洞察を別の状況や実務の判断に適用して論じられる",
      },
    ];
    for (const fb of fallbacks) {
      if (subskills.length >= 4) break;
      if (!seenIds.has(fb.id)) {
        seenIds.add(fb.id);
        subskills.push({
          ...fb,
          level: 0,
          verifiedCount: 0,
          lastTestedTurn: 0,
        });
      }
    }
  }

  const now = new Date().toISOString();
  const openingQuestion =
    (parsed.openingQuestion || "").trim() ||
    `What is the central claim of "${articleTitle}", and which single assumption does that claim depend on most?`;
  const coachingNote = (parsed.coachingNote || "").trim() || undefined;

  const firstTurn: DiscussTurn = {
    id: crypto.randomUUID(),
    role: "tutor",
    content: openingQuestion,
    phase: "diagnostic",
    ...(coachingNote ? { coachingNote } : {}),
    createdAt: now,
  };

  return {
    id: crypto.randomUUID(),
    articleFile,
    articleTitle,
    articleSource,
    languageMode,
    phase: "diagnostic",
    targetWords,
    usedWords: [],
    subskills,
    turns: [firstTurn],
    updatedAt: now,
  };
}

type SubskillOutcome = "pass_strong" | "pass_partial" | "fail";

const ADVANCE_DISCUSS_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    subskillUpdates: {
      type: Type.ARRAY,
      description: "今回の学習者の発言によって評価できたサブスキルごとの判定",
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          tested: {
            type: Type.BOOLEAN,
            description: "今回の発言がこのサブスキルの検証に該当したか",
          },
          outcome: {
            type: Type.STRING,
            enum: ["pass_strong", "pass_partial", "fail"],
            description:
              "pass_strong: 明確な根拠・論理で独立して説明できた / pass_partial: 方向性は合っているが浅い・曖昧・根拠不足 / fail: 誤解・論点ズレ・質問に答えられていない",
          },
        },
        required: ["id", "tested", "outcome"],
      },
    },
    usedTargetWords: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "今回の学習者の発言の中で、文脈に即して意味正しく使われていたターゲット語彙のリスト（提示された expression の文字列のまま返す）",
    },
    tutorMessage: {
      type: Type.STRING,
      description:
        "チューターの応答。空虚なお世辞は禁止。1〜2文の率直な論理フィードバックのあと、厳密に1つだけの鋭い問いかけを行う（セッション修了時のみ、達成された点と今後の課題を簡潔に総括する）",
    },
    coachingNote: {
      type: Type.STRING,
      description:
        "英語表現の改善ヒント、語彙のコロケーション、または抜き打ち復習・次の論点の意図を1行で静かに伝える日本語メモ（不要なら空文字）",
    },
  },
  required: ["subskillUpdates", "usedTargetWords", "tutorMessage", "coachingNote"],
};

function applySubskillUpdates(
  currentSubskills: SubskillProgress[],
  updates: Array<{ id: string; tested: boolean; outcome: SubskillOutcome }>,
  currentUserTurn: number,
  currentPhase: DiscussSession["phase"]
): SubskillProgress[] {
  const updateMap = new Map<string, { tested: boolean; outcome: SubskillOutcome }>();
  for (const u of updates) {
    if (u && typeof u.id === "string") {
      updateMap.set(u.id.trim().toLowerCase(), {
        tested: Boolean(u.tested),
        outcome:
          u.outcome === "pass_strong" ||
          u.outcome === "pass_partial" ||
          u.outcome === "fail"
            ? u.outcome
            : "pass_partial",
      });
    }
  }

  return currentSubskills.map((skill) => {
    const upd = updateMap.get(skill.id.toLowerCase());
    if (!upd || !upd.tested) {
      return { ...skill };
    }

    const wasSpacedReview =
      skill.level >= 3 &&
      skill.lastTestedTurn > 0 &&
      currentUserTurn - skill.lastTestedTurn >= 2;

    let nextLevel = skill.level;
    let nextVerified = skill.verifiedCount;

    if (upd.outcome === "fail") {
      if (wasSpacedReview || skill.level >= 3) {
        // Jane Street principle: failing a spaced review or probing check drops mastery
        nextLevel = Math.max(1, skill.level - 1);
        nextVerified = Math.max(0, skill.verifiedCount - 1);
      } else {
        nextLevel = Math.min(skill.level, 1);
        nextVerified = 0;
      }
    } else if (upd.outcome === "pass_partial") {
      if (skill.level < 2) {
        nextLevel = skill.level + 1;
      }
      // Partial answers never increment verifiedCount or cross into mastery (Lv 3+)
    } else {
      // pass_strong
      nextVerified = skill.verifiedCount + 1;
      if (skill.level === 0) {
        // First strong showing reaches Lv 2; requires independent confirmation to reach 3+
        nextLevel = 2;
      } else if (skill.level === 1) {
        nextLevel = nextVerified >= 2 ? 3 : 2;
      } else if (skill.level === 2) {
        nextLevel = 3;
      } else if (skill.level === 3) {
        nextLevel = 4;
      } else if (skill.level === 4) {
        nextLevel =
          wasSpacedReview ||
          currentPhase === "review" ||
          currentPhase === "synthesis" ||
          nextVerified >= 4
            ? 5
            : 4;
      } else {
        nextLevel = 5;
      }
    }

    return {
      ...skill,
      level: Math.max(0, Math.min(5, nextLevel)),
      verifiedCount: nextVerified,
      lastTestedTurn: currentUserTurn,
    };
  });
}

function determineNextPhase(
  subskills: SubskillProgress[],
  currentUserTurn: number,
  prevPhase: DiscussSession["phase"]
): DiscussSession["phase"] {
  if (subskills.length === 0) return "drill";

  const allMastered = subskills.every((s) => s.level >= 4);
  if (allMastered) {
    return "completed";
  }

  const allReadyForSynthesis = subskills.every((s) => s.level >= 3);
  if (allReadyForSynthesis) {
    return "synthesis";
  }

  // Trigger a surprise spaced review when an earlier Lv 3+ skill hasn't been tested for >= 2 turns
  const hasDueSpacedReview = subskills.some(
    (s) =>
      s.level >= 3 &&
      s.lastTestedTurn > 0 &&
      currentUserTurn - s.lastTestedTurn >= 2
  );
  if (hasDueSpacedReview && prevPhase !== "review") {
    return "review";
  }

  const untestedCount = subskills.filter((s) => s.level === 0).length;
  if (currentUserTurn <= 1 && untestedCount >= Math.ceil(subskills.length / 2)) {
    return "diagnostic";
  }

  return "drill";
}

function buildNextPedagogicalDirective(
  subskills: SubskillProgress[],
  currentUserTurn: number,
  prevPhase: DiscussSession["phase"]
): { projectedPhase: DiscussSession["phase"]; directive: string } {
  // Identify candidate targets so Gemini asks a question aligned with the upcoming phase
  const dueReview = subskills.find(
    (s) =>
      s.level >= 3 &&
      s.lastTestedTurn > 0 &&
      currentUserTurn - s.lastTestedTurn >= 2
  );
  const lowest = [...subskills].sort((a, b) => a.level - b.level)[0];
  const nearCompletion = subskills.every((s) => s.level >= 3);

  if (nearCompletion && subskills.every((s) => s.level >= 4)) {
    return {
      projectedPhase: "completed",
      directive:
        "全サブスキルがLv4以上に到達見込みです。もし今回の回答で全スキルが基準を満たすなら、空虚な称賛なしで到達できた論点と今後の深化ポイントを簡潔に総括してください。",
    };
  }
  if (nearCompletion) {
    return {
      projectedPhase: "synthesis",
      directive:
        "フェーズ方針: 総仕上げ（Synthesis）。複数のサブスキルを統合し、記事全体の主張・反論・実務応用を1つの一貫した英語の主張として構築させる鋭い質問を1つ出してください。",
    };
  }
  if (dueReview && prevPhase !== "review") {
    return {
      projectedPhase: "review",
      directive: `フェーズ方針: 抜き打ち復習（Review）。しばらく検証していない「${dueReview.name} (id:${dueReview.id}, Lv${dueReview.level})」を、以前とは違う角度や反例から不意に問い直して定着度を厳格にテストしてください。`,
    };
  }
  if (lowest) {
    return {
      projectedPhase: currentUserTurn <= 1 ? "diagnostic" : "drill",
      directive: `フェーズ方針: 深掘り（Drill）。現在もっとも習熟度が低い「${lowest.name} (id:${lowest.id}, Lv${lowest.level})」に焦点を当て、根拠・因果・具体例を引き出す1問を出してください。`,
    };
  }
  return {
    projectedPhase: "drill",
    directive: "フェーズ方針: 深掘り（Drill）。学習者の発言の最も曖昧な前提を突く鋭い1問を出してください。",
  };
}

export async function advanceDiscussSession(params: {
  session: DiscussSession;
  articleBody: string;
  userMessage: string;
  languageMode?: "en" | "mix";
}): Promise<DiscussSession> {
  const { ai, model } = getGeminiClient();
  const { session, articleBody, userMessage } = params;
  const languageMode = params.languageMode || session.languageMode;
  const trimmedUserMsg = userMessage.trim();
  const nowUser = new Date().toISOString();

  const prevUserTurns = session.turns.filter((t) => t.role === "user").length;
  const currentUserTurn = prevUserTurns + 1;

  // Compact context for low latency even after 15+ turns
  const excerptBudget = currentUserTurn <= 2 ? 3400 : 2600;
  const excerpt = articleBody ? excerptArticleBody(articleBody, excerptBudget) : "";
  const recentTurns = session.turns.slice(-8);
  const omittedTurns = Math.max(0, session.turns.length - recentTurns.length);

  const usedSet = new Set(session.usedWords.map((w) => w.toLowerCase()));
  const vocabSection =
    session.targetWords.length > 0
      ? `\n# ターゲット語彙（[済] は過去に使用済み、[未] は未使用）\n${session.targetWords
          .map((w) => {
            const isUsed = usedSet.has(w.expression.toLowerCase());
            return isUsed
              ? `- [済] ${w.expression}`
              : `- [未] ${w.expression}${w.meaning ? ` : ${w.meaning}` : ""}`;
          })
          .join("\n")}\n`
      : "";

  const subskillTable = session.subskills
    .map(
      (s) =>
        `- id:${s.id} | ${s.name} | Lv:${s.level}/5 | verified:${s.verifiedCount} | lastTestedTurn:${s.lastTestedTurn} | 基準: ${s.description}`
    )
    .join("\n");

  const historyLines = recentTurns
    .map((t, idx) => {
      const maxLen = idx >= recentTurns.length - 2 ? 1200 : 420;
      return `${t.role === "tutor" ? "Tutor" : "Learner"}: ${clipTurnText(t.content, maxLen)}`;
    })
    .join("\n");

  const { directive } = buildNextPedagogicalDirective(
    session.subskills,
    currentUserTurn,
    session.phase
  );

  const langRule =
    languageMode === "en"
      ? "tutorMessage は簡潔で知的な英語のみで書くこと（フィードバック1〜2文＋鋭い質問1つ）。"
      : "tutorMessage は英語を軸にしつつ、思考を深める補足や問いかけの要点を簡潔な日本語で添える日英ミックス形式で書くこと（質問は全体で1つだけ）。";

  const prompt = `あなたは Jane Street 流のソクラテス式英語ディスカッションチューターです。
学習者の最新の回答を厳格に評価し、次の1問を提示してください。

# 記事情報
タイトル: ${session.articleTitle}
出典: ${session.articleSource}
${excerpt ? `# 記事本文（要約抜粋）\n${excerpt}\n` : ""}
# 現在のフェーズ: ${session.phase} | 今回の学習者ターン番号: ${currentUserTurn}
# サブスキル現状（0〜5段階）
${subskillTable}
${vocabSection}
# 直近の会話履歴${omittedTurns > 0 ? `（それ以前の ${omittedTurns} ターンは省略）` : ""}
${historyLines}

# 学習者の最新回答（Turn ${currentUserTurn}）
${trimmedUserMsg}

# 次ターンの指導方針
${directive}

# 厳守すべき Jane Street ソクラテス原則
1. **模範解答の完全禁止**: 学習者の代わりに完璧な英語論述や理想的な答えを書いて見せないこと。学習者自身の思考を引き出すこと。
2. **問いは厳密に1つだけ**: tutorMessage に複数の質問を並べないこと（修了時を除く）。
3. **空虚なお世辞の完全禁止**: 「素晴らしい！」「いい視点ですね！」「Great point!」「Excellent!」「よく考えましたね！」などは一切禁止。冷静・誠実・論理的・簡潔なトーンを保つこと。
4. **厳格なサブスキル評価（subskillUpdates）**:
   - すべてのサブスキルIDについて tested (true/false) と outcome を返すこと。
   - 学習者の回答で直接テスト・実証されたスキルのみ tested: true にする（根拠のない一律加点は厳禁）。
   - pass_strong: 明確な根拠・因果・具体性をもって独立に説明できた場合のみ。
   - pass_partial: 方向性は合っているが曖昧・表層的・根拠が弱い場合。
   - fail: 誤解、論点のすり替え、根拠なき主張、または抜き打ち復習に答えられなかった場合。
5. **ターゲット語彙の判定（usedTargetWords）**:
   - 学習者の最新回答で、ターゲット語彙リストにある表現（活用形含む）が文脈に即して意味正しく使われていた場合のみ、リスト表記そのままの expression を返すこと。
6. **言語ルール**: ${langRule}
7. **coachingNote**: 学習者の英語表現・論理構造の微修正ポイント（答えの丸写しは不可）や未使用ターゲット語彙の活用ヒントを日本語1行で簡潔に記すこと。`;

  const text = await generateJsonWithLowLatency({
    ai,
    model,
    contents: prompt,
    temperature: 0.3,
    responseSchema: ADVANCE_DISCUSS_SCHEMA,
    thinkingLevel: ThinkingLevel.LOW,
  });

  if (!text) {
    throw new Error("Gemini APIからディスカッション応答を取得できませんでした。");
  }

  const parsed = JSON.parse(text) as {
    subskillUpdates?: Array<{
      id: string;
      tested: boolean;
      outcome: SubskillOutcome;
    }>;
    usedTargetWords?: string[];
    tutorMessage?: string;
    coachingNote?: string;
  };

  // Canonicalize & merge target words used in this turn
  const canonicalByLower = new Map(
    session.targetWords.map((w) => [w.expression.toLowerCase(), w.expression])
  );
  const turnUsedSet = new Set<string>();

  if (Array.isArray(parsed.usedTargetWords)) {
    for (const rawWord of parsed.usedTargetWords) {
      if (typeof rawWord !== "string") continue;
      const canon = canonicalByLower.get(rawWord.trim().toLowerCase());
      if (canon) turnUsedSet.add(canon);
    }
  }
  for (const matched of detectTargetWordsInText(trimmedUserMsg, session.targetWords)) {
    turnUsedSet.add(matched);
  }

  const turnUsedWords = Array.from(turnUsedSet);
  const allUsedSet = new Set(session.usedWords);
  for (const w of turnUsedWords) allUsedSet.add(w);
  const mergedUsedWords = Array.from(allUsedSet);

  // Deterministically apply Jane Street mastery guardrails & phase transition
  const nextSubskills = applySubskillUpdates(
    session.subskills,
    Array.isArray(parsed.subskillUpdates) ? parsed.subskillUpdates : [],
    currentUserTurn,
    session.phase
  );
  const nextPhase = determineNextPhase(
    nextSubskills,
    currentUserTurn,
    session.phase
  );

  const nowTutor = new Date().toISOString();
  const userTurn: DiscussTurn = {
    id: crypto.randomUUID(),
    role: "user",
    content: trimmedUserMsg,
    ...(turnUsedWords.length > 0 ? { usedWords: turnUsedWords } : {}),
    createdAt: nowUser,
  };

  const tutorTurnPhase: DiscussTurn["phase"] =
    nextPhase === "completed" ? "synthesis" : nextPhase;
  const coachingNote = (parsed.coachingNote || "").trim() || undefined;
  const tutorMessage =
    (parsed.tutorMessage || "").trim() ||
    (nextPhase === "completed"
      ? "You have independently demonstrated mastery across all target subskills for this article. Review any remaining target vocabulary when writing your next summary."
      : "Your point needs stronger backing from the text. Which specific claim or trade-off in the article directly supports your conclusion?");

  const tutorTurn: DiscussTurn = {
    id: crypto.randomUUID(),
    role: "tutor",
    content: tutorMessage,
    phase: tutorTurnPhase,
    ...(coachingNote ? { coachingNote } : {}),
    createdAt: nowTutor,
  };

  return {
    ...session,
    languageMode,
    phase: nextPhase,
    usedWords: mergedUsedWords,
    subskills: nextSubskills,
    turns: [...session.turns, userTurn, tutorTurn],
    updatedAt: nowTutor,
  };
}
