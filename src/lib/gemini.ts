import { GoogleGenAI, ThinkingLevel, Type, type Schema } from "@google/genai";
import { getAiSettings } from "./db";
import type {
  GeneratedQuestion,
  GradingErrorNature,
  GradingIssue,
  GradingIssueCategory,
  GradingIssueSeverity,
  GradingPolicyDetails,
  GradingTargetCheckItem,
  GradingVerdict,
  GrammarEvaluation,
  PatternEvaluation,
  PatternRecord,
  PracticeTone,
  PriorityTier,
  ProductiveCardData,
  ProductiveVerdict,
  Rating,
  TargetCheckStatus,
  TargetGrammar,
  TargetPattern,
  TargetWord,
  WordEvaluation,
  WordRecord,
} from "./types";

export const GATE_MODEL = "gemini-3.1-pro-preview";
export const GRADE_MODEL = "gemini-3.8-flash";
export const FAST_MODEL = "gemini-3.5-flash-lite";

const TONE_DESCRIPTIONS: Record<PracticeTone, string> = {
  daily: "日常会話（友人・家族・生活の中の自然なやり取り）",
  business: "ビジネス（職場での同僚・上司・取引先との実務的な会話やメール）",
  academic: "アカデミック（議論・レポート・プレゼンなど論理的で知的な場面）",
  casual: "カジュアル（SNS・チャット・くだけた雑談）",
};

declare global {
  var __otyaGeminiClient: { apiKey: string; ai: GoogleGenAI } | undefined;
  var __otyaNoThinkingModels: Set<string> | undefined;
}

export function getGeminiClient() {
  const aiCfg = getAiSettings();
  const apiKey = (aiCfg.geminiApiKey || process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey === "YOUR_GEMINI_API_KEY_HERE") {
    throw new Error(
      "Gemini APIキーが設定されていません。設定画面からご自身の Gemini API キーを入力して保存してください。"
    );
  }
  const model = (aiCfg.model || process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();

  let cached = globalThis.__otyaGeminiClient;
  if (!cached || cached.apiKey !== apiKey) {
    cached = { apiKey, ai: new GoogleGenAI({ apiKey, apiVersion: "v1beta" }) };
    globalThis.__otyaGeminiClient = cached;
  }

  return { ai: cached.ai, model };
}

function getClient() {
  return getGeminiClient();
}

function getNoThinkingModels(): Set<string> {
  if (!globalThis.__otyaNoThinkingModels) {
    globalThis.__otyaNoThinkingModels = new Set();
  }
  return globalThis.__otyaNoThinkingModels;
}

export async function generateJsonWithLowLatency(params: {
  ai: GoogleGenAI;
  model: string;
  contents: string;
  temperature: number;
  responseSchema: Schema;
  thinkingLevel: ThinkingLevel;
}): Promise<string> {
  const { ai, model, contents, temperature, responseSchema, thinkingLevel } = params;
  const noThinking = getNoThinkingModels();
  const lowerModel = model.toLowerCase();

  let thinkingConfig:
    | { thinkingLevel: ThinkingLevel }
    | { thinkingBudget: number }
    | undefined;
  if (!noThinking.has(lowerModel)) {
    if (/^gemini-3(\.\d+)?-/.test(lowerModel) || lowerModel.includes("gemini-3")) {
      thinkingConfig = { thinkingLevel };
    } else if (/^gemini-2\.5-flash/.test(lowerModel)) {
      thinkingConfig = {
        thinkingBudget: thinkingLevel === ThinkingLevel.MINIMAL ? 0 : 256,
      };
    }
  }

  const baseConfig = {
    temperature,
    responseMimeType: "application/json",
    responseSchema,
  };

  if (thinkingConfig) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          ...baseConfig,
          thinkingConfig,
        },
      });
      return response.text || "";
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/thinking|INVALID_ARGUMENT|400|not supported|unknown field/i.test(msg)) {
        noThinking.add(lowerModel);
      } else {
        throw err;
      }
    }
  }

  const response = await ai.models.generateContent({
    model,
    contents,
    config: baseConfig,
  });
  return response.text || "";
}

const SELECTED_WORDS_SCHEMA: Schema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      wordId: { type: Type.INTEGER },
      word: { type: Type.STRING },
      pos: {
        type: Type.STRING,
        description: "品詞の略称（例: 動, 名, 形, 副, 熟）",
      },
    },
    required: ["wordId", "word", "pos"],
  },
};

const GENERATE_SCHEMA_WITHOUT_PATTERN: Schema = {
  type: Type.OBJECT,
  properties: {
    selectedWords: SELECTED_WORDS_SCHEMA,
    draftEnglishAnchor: {
      type: Type.STRING,
      description:
        "選んだターゲット単語すべてを自然に組み込んだ内部確認用の英文（1〜2文、中学英語〜金フレレベルの平易な語彙で構成）",
    },
    sceneContext: {
      type: Type.STRING,
      description: "場面の短い説明（例: 同僚に新しいツール導入を提案する場面）",
    },
    japanesePrompt: {
      type: Type.STRING,
      description:
        "draftEnglishAnchor の意味と論理関係を正確に反映した、自然な1〜2文の日本語お題",
    },
  },
  required: [
    "selectedWords",
    "draftEnglishAnchor",
    "sceneContext",
    "japanesePrompt",
  ],
};

// Chain-of-Draft ordering: lock the pattern and its logical relation FIRST,
// draft the English anchor sentence using that exact pattern + words,
// and ONLY THEN derive the Japanese prompt so concession/causality/etc. never drift.
const GENERATE_SCHEMA_WITH_PATTERN: Schema = {
  type: Type.OBJECT,
  properties: {
    selectedPatternId: {
      type: Type.INTEGER,
      description: "候補構文パターンリストから選んだ1つの patternId",
    },
    patternLogicType: {
      type: Type.STRING,
      description:
        "選んだ構文が表す論理関係の明示（例: 逆接・譲歩（〜にもかかわらず）、原因・理由（〜なので）、対比（〜である一方）、条件（〜すれば）など）",
    },
    selectedWords: SELECTED_WORDS_SCHEMA,
    draftEnglishAnchor: {
      type: Type.STRING,
      description:
        "selectedPatternId の構文を patternLogicType どおりの論理関係で実際に使い、かつ selectedWords 全語を自然に組み込んだ内部確認用の英文（1〜2文）",
    },
    sceneContext: {
      type: Type.STRING,
      description: "場面の短い説明（例: 同僚に新しいツール導入を提案する場面）",
    },
    japanesePrompt: {
      type: Type.STRING,
      description:
        "draftEnglishAnchor と完全に同じ論理関係（逆接なら必ず逆接、因果なら必ず因果）を持つ自然な1〜2文の日本語お題",
    },
  },
  required: [
    "selectedPatternId",
    "patternLogicType",
    "selectedWords",
    "draftEnglishAnchor",
    "sceneContext",
    "japanesePrompt",
  ],
};

const GRADE_POLICY_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    verdict: {
      type: Type.STRING,
      enum: ["pass", "partial", "fail"],
    },
    target_check: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          item_id: {
            type: Type.INTEGER,
            description: "対応する wordId または patternId",
          },
          item: {
            type: Type.STRING,
            description: "ターゲット単語または構文パターン",
          },
          type: {
            type: Type.STRING,
            enum: ["vocab", "syntax", "grammar"],
          },
          status: {
            type: Type.STRING,
            enum: ["correct", "misused", "missing"],
          },
          note: {
            type: Type.STRING,
            description: "ターゲット語彙・構文の使い方に関する簡潔な日本語コメント（1文）",
          },
        },
        required: ["item_id", "item", "type", "status", "note"],
      },
    },
    minimal_edit: {
      type: Type.OBJECT,
      properties: {
        text: {
          type: Type.STRING,
          description:
            "critical/major/minorエラーのみを最小限修正した英文。エラーが無ければユーザー入力と一字一句同一にすること。",
        },
        is_unchanged: {
          type: Type.BOOLEAN,
          description: "ユーザー入力と一字一句同一であれば true、1文字でも修正したら false",
        },
      },
      required: ["text", "is_unchanged"],
    },
    fluency_edit: {
      type: Type.OBJECT,
      properties: {
        text: {
          type: Type.STRING,
          nullable: true,
          description:
            "ターゲット語彙・構文を自然に組み込んだ、より自然な代替表現（中学英語〜金フレレベルの平易な語彙で構成）。minimal_edit が既に十分自然かつターゲットを満たしていれば null。",
        },
        note: {
          type: Type.STRING,
          nullable: true,
          description:
            "fluency_edit.text を提示する場合、なぜそちらが自然なのかを日本語1文で説明。text が null なら null。",
        },
      },
      required: ["text", "note"],
    },
    issues: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            enum: ["accuracy", "fluency", "style"],
          },
          severity: {
            type: Type.STRING,
            enum: ["critical", "major", "minor", "neutral"],
          },
          error_nature: {
            type: Type.STRING,
            enum: ["treatable", "untreatable"],
          },
          original_span: {
            type: Type.STRING,
            description:
              "ユーザー回答内の該当箇所（完全一致）。脱漏（欠落）の場合は前後2〜4語のフレーズをそのまま抜粋。",
          },
          suggested_span: {
            type: Type.STRING,
            description: "修正後の該当箇所（脱漏の場合は欠落語を補ったフレーズ）。",
          },
          explanation: {
            type: Type.STRING,
            description:
              "error_nature に合わせた簡潔な日本語解説（treatableは簡潔な文法ルール、untreatableは自然な表現と短い用法パターン）。",
          },
        },
        required: [
          "category",
          "severity",
          "error_nature",
          "original_span",
          "suggested_span",
          "explanation",
        ],
      },
    },
    summary: {
      type: Type.STRING,
      description:
        "日本語1〜2文の総評。verdict が pass なら明確に良い点を評価し、改善点があれば最優先の1点を簡潔に示す。",
    },
  },
  required: [
    "verdict",
    "target_check",
    "minimal_edit",
    "fluency_edit",
    "issues",
    "summary",
  ],
};

const SEVERITY_RANK: Record<GradingIssueSeverity, number> = {
  critical: 0,
  major: 1,
  minor: 2,
  neutral: 3,
};

function statusToRating(status: TargetCheckStatus): Rating {
  if (status === "correct") return "◎";
  if (status === "misused") return "△";
  return "×";
}

export async function generateQuestionWithGemini(params: {
  candidates: WordRecord[];
  candidatePatterns?: PatternRecord[];
  candidateEgiuUnits?: Array<{
    unitNumber: number;
    title: string;
    sectionTitleJa: string;
    needsReview: boolean;
  }>;
  recentErrorWeaknesses?: string[];
  wordCount: number;
  tone: PracticeTone;
}): Promise<GeneratedQuestion> {
  const { ai, model } = getClient();
  const {
    candidates,
    candidatePatterns = [],
    candidateEgiuUnits = [],
    recentErrorWeaknesses = [],
    wordCount,
    tone,
  } = params;

  const actualCount = Math.min(wordCount, candidates.length);
  const candidateList = candidates
    .map((c) => {
      const ex = (c.dynamic_example_en || c.context_example || "").trim();
      return `- id:${c.id} | word: ${c.word} | meaning: ${c.meaning}${
        ex ? ` | example: "${ex.slice(0, 120)}"` : ""
      }`;
    })
    .join("\n");

  const hasPatterns = candidatePatterns.length > 0;
  const patternList = candidatePatterns
    .map(
      (p) =>
        `- patternId:${p.id} | [${p.category}] ${p.pattern} | meaning: ${p.meaning}`
    )
    .join("\n");

  const patternSection = hasPatterns
    ? `
# 候補構文パターンリスト（この中から必ず1つ選ぶ）
${patternList}
`
    : "";

  const chosenEgiu = candidateEgiuUnits.length > 0 ? candidateEgiuUnits[0] : null;
  const egiuSection = chosenEgiu
    ? `
# 文法ターゲット（English Grammar in Use 既習/要復習単元）
- Unit ${chosenEgiu.unitNumber} [${chosenEgiu.sectionTitleJa}] ${chosenEgiu.title}${
        chosenEgiu.needsReview ? "（要復習）" : ""
      }
※ 無理のない範囲で、この文法事項を自然に使う場面・日本語お題にしてください（構文パターンと衝突する場合は構文パターンを優先）。
`
    : "";

  const weaknessSection =
    recentErrorWeaknesses.length > 0
      ? `
# 学習者の直近エラー傾向（さりげなく克服練習になる文脈を優先）
${recentErrorWeaknesses.map((w) => `- ${w}`).join("\n")}
`
      : "";

  const patternInstruction = hasPatterns
    ? `5. **【最重要】論理関係の厳密一致（Chain-of-Draft手順）**:
   - まず最初に候補構文パターンリストから【1つの構文（selectedPatternId）】を選び、その構文が持つ論理関係（逆接・譲歩 / 対比 / 原因・理由 / 条件 / 目的 / 比較 / 時間 など）を patternLogicType に明記すること。
   - 次に、その論理関係に自然に噛み合う【${actualCount}語】を候補単語リストから選ぶこと（論理的に不自然になるなら別の単語・構文の組み合わせを選ぶこと）。
   - 続いて draftEnglishAnchor に、選んだ構文と単語すべてを正しい論理関係で実際に使った自然な英文（1〜2文）を内部作成すること。
   - 最後に、draftEnglishAnchor と**完全に同じ論理関係**になる日本語お題（japanesePrompt）を作成すること。
   - **逆接・譲歩（despite, although, even though, whereas, while, no matter, 〜にもかかわらず, 〜だが 等）を選んだ場合**: 前半と後半が「予想に反する結果・対比」になる文にし、日本語にも必ず「〜にもかかわらず」「〜だが」「〜したのに」「〜の一方で」等の明確な逆接マーカーを入れること。**順接（「〜なので」「〜して」「〜だから」）にすることは絶対に禁止**。
   - **原因・理由や条件・比較を選んだ場合**も同様に、選んだ構文の論理構造と日本語の接続関係を1対1で一致させること。`
    : `5. まず選んだ【${actualCount}語】をすべて自然に組み込んだ英文（draftEnglishAnchor）を内部作成し、その意味を正確に反映した自然な日本語お題（japanesePrompt）を作成すること。`;

  const prompt = `あなたは実践的な英作文コーチです。
以下の「候補単語リスト」から、1つの自然な文脈に無理なく同時に組み込める【${actualCount}語】を選び${
    hasPatterns ? "、さらに「候補構文パターンリスト」から相性の良い【1つの構文】を選んで、" : "、"
  }ユーザーが英語で言いたくなる日本語のお題（1〜2文）を作成してください。

# トーン・場面
${TONE_DESCRIPTIONS[tone]}

# 候補単語リスト
${candidateList}
${patternSection}${egiuSection}${weaknessSection}
# 重要な制約
1. 必ず候補単語リストにある id と word だけを使い、ちょうど ${actualCount} 語を選ぶこと。
2. 翻訳テストのような硬い・不自然な日本語（例：「〜することは重要である」等）は避け、実際の会話や実務でそのまま口に出したくなる自然な日本語のワンシーン（1〜2文）にすること。
3. 選んだ各単語について、お題の中で使うべき品詞を短い日本語表記（例: 動, 名, 形, 副, 熟, 前）で pos に記載すること。
4. 日本語お題の中に英単語を直接混ぜないこと（自然な日本語のみにする）。
${patternInstruction}`;

  const text = await generateJsonWithLowLatency({
    ai,
    model,
    contents: prompt,
    temperature: 0.7,
    responseSchema: hasPatterns
      ? GENERATE_SCHEMA_WITH_PATTERN
      : GENERATE_SCHEMA_WITHOUT_PATTERN,
    thinkingLevel: ThinkingLevel.LOW,
  });

  if (!text) {
    throw new Error(
      "Gemini APIから空の応答が返されました。もう一度お試しください。"
    );
  }

  const parsed = JSON.parse(text) as {
    sceneContext: string;
    japanesePrompt: string;
    selectedWords: Array<{ wordId: number; word: string; pos: string }>;
    selectedPatternId?: number;
  };

  const candidateMap = new Map(candidates.map((c) => [c.id, c]));
  const candidateByWord = new Map(
    candidates.map((c) => [c.word.toLowerCase(), c])
  );
  const selectedIds = new Set<number>();
  const targetWords: TargetWord[] = [];

  for (const sw of parsed.selectedWords) {
    const matched =
      candidateMap.get(sw.wordId) ||
      candidateByWord.get(sw.word.trim().toLowerCase());
    if (matched && !selectedIds.has(matched.id)) {
      selectedIds.add(matched.id);
      targetWords.push({
        wordId: matched.id,
        word: matched.word,
        pos: sw.pos || "語",
        meaning: matched.meaning,
      });
    }
  }

  if (targetWords.length === 0) {
    throw new Error(
      "ターゲット単語の選定に失敗しました。もう一度出題してください。"
    );
  }

  let targetPattern: TargetPattern | null = null;
  if (hasPatterns) {
    const matchedPattern =
      candidatePatterns.find((p) => p.id === parsed.selectedPatternId) ||
      candidatePatterns[0];
    if (matchedPattern) {
      targetPattern = {
        patternId: matchedPattern.id,
        category: matchedPattern.category,
        pattern: matchedPattern.pattern,
        meaning: matchedPattern.meaning,
      };
    }
  }

  return {
    japanesePrompt: parsed.japanesePrompt.trim(),
    sceneContext: parsed.sceneContext.trim(),
    tone,
    targetWords,
    targetPattern,
    targetGrammar: chosenEgiu,
  };
}

export async function gradeAnswerWithGemini(params: {
  japanesePrompt: string;
  tone: PracticeTone;
  targetWords: TargetWord[];
  targetPattern?: TargetPattern | null;
  targetGrammar?: TargetGrammar | null;
  userAnswer: string;
}): Promise<{
  wordEvaluations: WordEvaluation[];
  patternEvaluation: PatternEvaluation | null;
  grammarEvaluation: GrammarEvaluation | null;
  correctedAnswer: string;
  modelAnswer: string;
  overallFeedback: string;
  policyDetails: GradingPolicyDetails;
}> {
  const { ai, model } = getClient();
  const {
    japanesePrompt,
    tone,
    targetWords,
    targetPattern,
    targetGrammar,
    userAnswer,
  } = params;

  const targetList = targetWords
    .map(
      (t) =>
        `- item_id:${t.wordId} | type:vocab | item:${t.word} (${t.pos}) [意味: ${t.meaning}]`
    )
    .join("\n");

  const patternSection = targetPattern
    ? `
# Assigned Target Syntax (MUST audit in target_check with type:"syntax")
- item_id:${targetPattern.patternId} | type:syntax | item:[${targetPattern.category}] ${targetPattern.pattern} [意味: ${targetPattern.meaning}]
`
    : "";

  const grammarSection = targetGrammar
    ? `
# Assigned Target Grammar (EGIU Unit — MUST audit in target_check with type:"grammar")
- item_id:${targetGrammar.unitNumber} | type:grammar | item:Unit ${targetGrammar.unitNumber}: ${targetGrammar.title} (${targetGrammar.sectionTitleJa})
`
    : "";

  const totalTargetsCount =
    targetWords.length + (targetPattern ? 1 : 0) + (targetGrammar ? 1 : 0);

  const prompt = `You are an expert English composition grader for Japanese learners.
Follow the "English Composition Grading Policy" (Ellis & Ferris + MQM + GEC) strictly and return ONLY the structured JSON matching the schema. All explanatory text (note, explanation, summary) MUST be written in clear, concise Japanese.

# Tone / Target Register
${TONE_DESCRIPTIONS[tone]}

# Japanese Prompt (japanese_prompt)
${japanesePrompt}

# Assigned Target Vocabulary (MUST audit all ${targetWords.length} items in target_check with type:"vocab")
${targetList}
${patternSection}${grammarSection}
# User's English Answer (user_answer)
${userAnswer}

---
# English Composition Grading Policy (Strict Execution Rules)

## 1. Core Principles (3 Pillars)
1. **Target-First Focused Evaluation (Ellis & Ferris)**:
   - Evaluate mastery of the assigned target vocabulary and target syntax FIRST, separately from general English accuracy.
   - Cap actionable feedback in \`issues\` at **max 4 items**, prioritized by severity (\`critical\` -> \`major\` -> \`minor\` -> \`neutral\`).
   - Match explanation style to \`error_nature\`:
     - \`treatable\` (rule-governed: tense, subject-verb agreement, articles, word form, basic syntax): give a concise grammatical rule in Japanese.
     - \`untreatable\` (idiomatic: collocation, preposition choice, lexical nuance, style): give the natural correction directly with a short usage pattern rather than over-explaining theory.
2. **Orthogonal Error Classification (MQM)**:
   - Never mix objective errors with stylistic preferences.
   - \`category\`:
     - \`accuracy\`: Meaning mismatch against \`japanese_prompt\` (mistranslation, omitted key info, unintended addition, logical inversion such as cause vs. concession / 順接と逆接の取り違え).
     - \`fluency\`: Objective English error independent of translation (grammar, broken syntax, unnatural collocation, wrong preposition, spelling).
     - \`style\`: Grammatically and semantically valid, but suboptimal in register/tone or conciseness.
   - \`severity\`:
     - \`critical\`: Meaning is inverted, broken, or unintelligible; target logic fails. (Causes Fail)
     - \`major\`: Clearly unnatural or grammatically wrong; creates reader friction, though meaning is recoverable. (Prevents Pass)
     - \`minor\`: Small slip (single-letter typo that doesn't change meaning, borderline article/punctuation) without harming comprehension. (Does not fail)
     - \`neutral\`: No error; optional polish or alternative phrasing suggestion. (Does not fail)
3. **Minimal-Edit vs. Fluency-Edit Separation (GEC + Anti-Overcorrection)**:
   - \`minimal_edit\`: Fix ONLY \`critical\`, \`major\`, and \`minor\` issues while preserving the user's original sentence structure and vocabulary as much as possible.
   - **Anti-Overcorrection Rule**: If \`user_answer\` accurately conveys \`japanese_prompt\` and is grammatically/idiomatically valid, \`minimal_edit.text\` MUST be **character-for-character identical** to \`user_answer\`, \`minimal_edit.is_unchanged\` MUST be \`true\`, and non-neutral \`issues\` MUST be empty. Never rewrite valid English just to match a single reference answer.
   - \`fluency_edit\`: Provide 1 natural, idiomatic alternative suited to the target Tone/Register that uses ALL assigned target vocabulary and syntax naturally. Keep all non-target words at a practical, accessible level (junior-high English to TOEIC Kin-no-Phrase level; never show off obscure/literary words). If \`minimal_edit\` is already fully natural AND satisfies all assigned targets, set both \`fluency_edit.text\` and \`fluency_edit.note\` to \`null\`.

## 2. Evaluation Workflow (Execute in this exact 4-step order)
- **Step 1 — Target Audit (Ellis)**: Audit all ${totalTargetsCount} assigned targets in \`target_check\`.
  - \`correct\`: Present and used with accurate meaning, grammar, collocation, and logical relation (e.g., concession vs. causality).
  - \`misused\`: Present (or clearly attempted), but with grammar/preposition/part-of-speech/collocation/logical flaws.
  - \`missing\`: Omitted or meaning completely broken/unusable.
- **Step 2 — Meaning & Logic Check (MQM Accuracy)**: Compare \`user_answer\` against \`japanese_prompt\`. Flag omissions, meaning drift, or logical flips (e.g., concession prompt answered with causality = \`accuracy\` + \`critical\`).
- **Step 3 — Objective Error Detection (MQM Fluency)**: Detect objective English errors, tag \`error_nature\` (\`treatable\` / \`untreatable\`) and \`severity\`. Ignore stylistic preferences here (only add \`style\` + \`neutral\` if truly helpful and within the 4-item cap).
  - **Span rule**: \`original_span\` MUST be an exact substring from \`user_answer\`. For omissions (missing article/preposition/subject), quote the surrounding 2–4 word phrase in \`original_span\` and show the phrase with the missing element inserted in \`suggested_span\`.
- **Step 4 — Construct Edits & Verdict (GEC)**:
  - Build \`minimal_edit\` applying ONLY Step 2–3 fixes.
  - Build \`fluency_edit\` independently when a more natural phrasing adds learning value — OR when any target item was \`missing\` (Target Avoidance), in which case \`fluency_edit.text\` MUST demonstrate how to express the prompt naturally using the assigned target items.
  - Set \`verdict\`:
    - \`pass\`: All targets \`correct\` AND zero \`critical\` / \`major\` issues.
    - \`partial\`: Meaning mostly conveyed, OR target item \`misused\`/\`missing\` while English is otherwise understandable (including Target Avoidance where valid English skipped an assigned target).
    - \`fail\`: Any \`critical\` issue exists, OR targets are \`missing\`/\`misused\` alongside \`major\` errors.
  - Write \`summary\` in 1–2 concise Japanese sentences (praise clearly when \`pass\`).`;

  const text = await generateJsonWithLowLatency({
    ai,
    model,
    contents: prompt,
    temperature: 0.25,
    responseSchema: GRADE_POLICY_SCHEMA,
    thinkingLevel: ThinkingLevel.LOW,
  });

  if (!text) {
    throw new Error(
      "Gemini APIから添削結果が返されませんでした。もう一度お試しください。"
    );
  }

  const parsed = JSON.parse(text) as {
    verdict: GradingVerdict;
    target_check: Array<{
      item_id: number;
      item: string;
      type: "vocab" | "syntax" | "grammar";
      status: TargetCheckStatus;
      note: string;
    }>;
    minimal_edit: {
      text: string;
      is_unchanged: boolean;
    };
    fluency_edit: {
      text: string | null;
      note: string | null;
    };
    issues: Array<{
      category: GradingIssueCategory;
      severity: GradingIssueSeverity;
      error_nature: GradingErrorNature;
      original_span: string;
      suggested_span: string;
      explanation: string;
    }>;
    summary: string;
  };

  const normalizeStatus = (s: string | undefined): TargetCheckStatus =>
    s === "correct" || s === "misused" || s === "missing" ? s : "missing";

  // 1. Normalize target_check deterministically against assigned targets
  const vocabChecks = (parsed.target_check || []).filter(
    (c) => c.type === "vocab"
  );
  const vocabById = new Map(vocabChecks.map((c) => [c.item_id, c]));
  const vocabByText = new Map(
    vocabChecks.map((c) => [c.item.trim().toLowerCase(), c])
  );

  const normalizedTargetCheck: GradingTargetCheckItem[] = [];
  const normalizedEvaluations: WordEvaluation[] = targetWords.map((tw) => {
    const found =
      vocabById.get(tw.wordId) ||
      vocabByText.get(tw.word.trim().toLowerCase());
    const status = normalizeStatus(found?.status);
    const note = found?.note?.trim() || "評価を取得できませんでした。";
    normalizedTargetCheck.push({
      itemId: tw.wordId,
      item: tw.word,
      type: "vocab",
      status,
      note,
    });
    return {
      wordId: tw.wordId,
      word: tw.word,
      rating: statusToRating(status),
      comment: note,
    };
  });

  let normalizedPatternEval: PatternEvaluation | null = null;
  if (targetPattern) {
    const syntaxCheck =
      (parsed.target_check || []).find(
        (c) => c.type === "syntax" && c.item_id === targetPattern.patternId
      ) || (parsed.target_check || []).find((c) => c.type === "syntax");
    const status = normalizeStatus(syntaxCheck?.status);
    const note = syntaxCheck?.note?.trim() || "構文の評価を取得できませんでした。";
    normalizedTargetCheck.push({
      itemId: targetPattern.patternId,
      item: targetPattern.pattern,
      type: "syntax",
      status,
      note,
    });
    normalizedPatternEval = {
      patternId: targetPattern.patternId,
      pattern: targetPattern.pattern,
      rating: statusToRating(status),
      comment: note,
    };
  }

  let normalizedGrammarEval: GrammarEvaluation | null = null;
  if (targetGrammar) {
    const grammarCheck =
      (parsed.target_check || []).find(
        (c) => c.type === "grammar" && c.item_id === targetGrammar.unitNumber
      ) || (parsed.target_check || []).find((c) => c.type === "grammar");
    const status = normalizeStatus(grammarCheck?.status);
    const note =
      grammarCheck?.note?.trim() || "文法ターゲットの評価を取得できませんでした。";
    normalizedTargetCheck.push({
      itemId: targetGrammar.unitNumber,
      item: `Unit ${targetGrammar.unitNumber}: ${targetGrammar.title}`,
      type: "grammar",
      status,
      note,
    });
    normalizedGrammarEval = {
      unitNumber: targetGrammar.unitNumber,
      title: targetGrammar.title,
      rating: statusToRating(status),
      comment: note,
    };
  }

  // 2. Normalize, sort (critical -> major -> minor -> neutral), and cap issues at 4
  const validCategory = (c: string): GradingIssueCategory =>
    c === "accuracy" || c === "fluency" || c === "style" ? c : "fluency";
  const validSeverity = (s: string): GradingIssueSeverity =>
    s === "critical" || s === "major" || s === "minor" || s === "neutral"
      ? s
      : "minor";
  const validNature = (n: string): GradingErrorNature =>
    n === "treatable" || n === "untreatable" ? n : "untreatable";

  const normalizedIssues: GradingIssue[] = (parsed.issues || [])
    .map((issue) => ({
      category: validCategory(issue.category),
      severity: validSeverity(issue.severity),
      errorNature: validNature(issue.error_nature),
      originalSpan: (issue.original_span || "").trim(),
      suggestedSpan: (issue.suggested_span || "").trim(),
      explanation: (issue.explanation || "").trim(),
    }))
    .filter((issue) => issue.explanation.length > 0)
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, 4);

  // 3. Enforce GEC Anti-Overcorrection consistency on minimal_edit
  const trimmedUser = userAnswer.trim();
  const rawMinimal = (parsed.minimal_edit?.text || "").trim();
  const hasActionableIssue = normalizedIssues.some(
    (i) => i.severity !== "neutral"
  );
  const isUnchanged =
    Boolean(parsed.minimal_edit?.is_unchanged) && !hasActionableIssue
      ? true
      : rawMinimal === "" || rawMinimal === trimmedUser;
  const minimalText = isUnchanged ? trimmedUser : rawMinimal;

  // 4. Normalize fluency_edit
  const rawFluencyText =
    typeof parsed.fluency_edit?.text === "string"
      ? parsed.fluency_edit.text.trim()
      : "";
  const fluencyText =
    rawFluencyText && rawFluencyText !== minimalText ? rawFluencyText : null;
  const fluencyNote =
    fluencyText && typeof parsed.fluency_edit?.note === "string"
      ? parsed.fluency_edit.note.trim() || null
      : null;

  // 5. Enforce verdict calibration consistency against policy 2.3
  const hasCritical = normalizedIssues.some((i) => i.severity === "critical");
  const hasMajor = normalizedIssues.some((i) => i.severity === "major");
  const allTargetsCorrect = normalizedTargetCheck.every(
    (t) => t.status === "correct"
  );

  let verdict: GradingVerdict =
    parsed.verdict === "pass" ||
    parsed.verdict === "partial" ||
    parsed.verdict === "fail"
      ? parsed.verdict
      : "partial";

  if (hasCritical) {
    verdict = "fail";
  } else if (allTargetsCorrect && !hasMajor) {
    verdict = "pass";
  } else if (verdict === "pass") {
    verdict = "partial";
  }

  const summary = (parsed.summary || "").trim() || "添削が完了しました。";

  const policyDetails: GradingPolicyDetails = {
    verdict,
    targetCheck: normalizedTargetCheck,
    minimalEdit: {
      text: minimalText,
      isUnchanged,
    },
    fluencyEdit: {
      text: fluencyText,
      note: fluencyNote,
    },
    issues: normalizedIssues,
    summary,
  };

  return {
    wordEvaluations: normalizedEvaluations,
    patternEvaluation: normalizedPatternEval,
    grammarEvaluation: normalizedGrammarEval,
    correctedAnswer: minimalText,
    modelAnswer: fluencyText || minimalText,
    overallFeedback: summary,
    policyDetails,
  };
}

export async function batchGateWordsWithGemini(params: {
  words: WordRecord[];
  stockSummary: string;
}): Promise<
  Array<{
    wordId: number;
    word: string;
    verdict: ProductiveVerdict;
    priorityTier: PriorityTier;
    duplicateOf: string | null;
    verdictReason: string;
  }>
> {
  const { ai } = getClient();
  const model = GATE_MODEL;
  const { words, stockSummary } = params;

  const targetLines = words
    .map((w) => `- wordId:${w.id} | word: ${w.word} | meaning: ${w.meaning}`)
    .join("\n");

  const prompt = `あなたは厳格な産出語彙ゲートキーパーです。
日本人学習者（TOEIC → TOEFL iBT → 国際企業法務）が「英作文・スピーキングで能動的に使うべき最小限の汎用表現」だけを厳選するため、以下の候補語を1語ずつ3段階で判定してください。

# 厳格な4つの判定軸（全体の70%以上は落とすこと）
1. **トピック横断の汎用性（Range）**：法務・AI・経済・TOEFL・ビジネスの複数テーマで使い回せる骨格語彙か（狭い専門語・具体名詞・文語すぎる語は RECEPTIVE_ONLY）。
2. **既存ストックとの重複排除（Deduplication）**：下の「現在の産出ストック」または同じバッチ内の先行語と同じ役割・意味の表現がすでにある場合は **DUPLICATE** として弾き、代替可能な既存語を duplicate_of に明示する。
3. **言い換え価値（Upgrade Value）**：中学英語の冗長な表現を1〜2語で端的に格上げできるか。
4. **誤用リスクの低さ（Safety）**：コロケーション・前置詞の型が明確で、TOEFLや実務で安全に使えるか。

# ステータス定義
- PROMOTE（上位20〜30%のみ）：汎用性・言い換え価値・安全性がすべて高く、既存ストックと重複しない。
- RECEPTIVE_ONLY（60〜70%）：読解・リスニングで分かれば十分。
- DUPLICATE（10%前後）：既存ストック（または同バッチ内のより汎用的な語）と役割が重複。duplicate_of に既存語名を記載。

# priority_tier
- toeic / toefl / legal / general のいずれか1つを付与。

# 現在の産出ストック（重複チェック対象）
${stockSummary || "(none yet)"}

# 今回の判定対象（全${words.length}語すべてを必ず出力すること）
${targetLines}`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          results: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                wordId: { type: Type.INTEGER },
                word: { type: Type.STRING },
                productive_verdict: {
                  type: Type.STRING,
                  enum: ["PROMOTE", "RECEPTIVE_ONLY", "DUPLICATE"],
                },
                priority_tier: {
                  type: Type.STRING,
                  enum: ["toeic", "toefl", "legal", "general"],
                },
                duplicate_of: {
                  type: Type.STRING,
                  nullable: true,
                },
                verdict_reason: {
                  type: Type.STRING,
                  description: "1行の簡潔な日本語理由",
                },
              },
              required: [
                "wordId",
                "word",
                "productive_verdict",
                "priority_tier",
                "verdict_reason",
              ],
            },
          },
        },
        required: ["results"],
      },
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error("AI一括仕分けの応答が空でした。");
  }

  const parsed = JSON.parse(text) as {
    results: Array<{
      wordId: number;
      word: string;
      productive_verdict: ProductiveVerdict;
      priority_tier: PriorityTier;
      duplicate_of?: string | null;
      verdict_reason: string;
    }>;
  };

  return words.map((w) => {
    const found =
      parsed.results.find((r) => r.wordId === w.id) ||
      parsed.results.find(
        (r) => r.word.trim().toLowerCase() === w.word.trim().toLowerCase()
      );
    const verdict: ProductiveVerdict =
      found?.productive_verdict === "PROMOTE" ||
      found?.productive_verdict === "RECEPTIVE_ONLY" ||
      found?.productive_verdict === "DUPLICATE"
        ? found.productive_verdict
        : "RECEPTIVE_ONLY";
    const priorityTier: PriorityTier =
      found?.priority_tier === "toeic" ||
      found?.priority_tier === "toefl" ||
      found?.priority_tier === "legal" ||
      found?.priority_tier === "general"
        ? found.priority_tier
        : "general";
    return {
      wordId: w.id,
      word: w.word,
      verdict,
      priorityTier,
      duplicateOf:
        verdict === "DUPLICATE" ? found?.duplicate_of?.trim() || null : null,
      verdictReason:
        found?.verdict_reason?.trim() || "AI自動判定により分類されました。",
    };
  });
}

export async function generateProductiveCardWithGemini(params: {
  expression: string;
  meaning?: string;
  tone?: string;
  contextExample?: string;
  userAnswerPlainEnglish?: string;
  correctedAnswer?: string;
  modelAnswer?: string;
  japanesePrompt?: string;
}): Promise<ProductiveCardData> {
  const { ai } = getClient();
  const model = GATE_MODEL;
  const {
    expression,
    meaning,
    tone,
    contextExample,
    userAnswerPlainEnglish,
    correctedAnswer,
    modelAnswer,
    japanesePrompt,
  } = params;

  const isErrorToCard = Boolean(userAnswerPlainEnglish?.trim());
  const prompt = isErrorToCard
    ? `日本人英語学習者の英作文添削エラーから、Anki「Otya Productive Card」（①コロケーション・クローズ＋②英→英アップグレード）を1枚生成してください。

# 対象表現・差分ポイント
${expression}
${meaning ? `意味: ${meaning}` : ""}
${japanesePrompt ? `元のお題: ${japanesePrompt}` : ""}
ユーザーの元の英文（これをそのまま Plain_English として扱う）: "${userAnswerPlainEnglish}"
${correctedAnswer ? `AI修正案: "${correctedAnswer}"` : ""}
${modelAnswer ? `模範解答: "${modelAnswer}"` : ""}
トーン: ${tone || "TOEFL / Business"}

# 生成ガードレール
- target_chunk: 対象表現を含む2〜5語の自然なチャンク（1カード1つ）。
- sentence_full: 10〜15語以内。AI修正案または模範解答をベースに、target_chunk を使った自然で再利用しやすい1文に整える。
- sentence_ja: sentence_full 全体の自然で分かりやすい日本語訳（余計な解説・括弧書きなし、1文）。
- cloze_blank: sentence_full の target_chunk 部分を "[ _____ ]" に置換した文。
- plain_english: ユーザーの元の英文 "${userAnswerPlainEnglish}" をそのまま使う（長すぎる場合のみ対象文に絞る）。
- hint_initial: target_chunk の主要語の頭文字ヒント（例: [m-]）。
- hint_ja: target_chunk の短い日本語ヒント。
- tone_tag: 例 "TOEFL / Business" や "Daily / Business"。
- collocations: 他に使えるコロケーション2〜4個を " / " 区切りで記載。`
    : `日本人英語学習者向けに、表現 "${expression}"（意味: ${meaning || "文脈に応じて"}）の Anki「Otya Productive Card」（①コロケーション・クローズ＋②英→英アップグレード）を1枚生成してください。
${contextExample ? `\n# 参考文脈（既習記事・動的例文）\n"${contextExample}"\n※ この文脈の自然なニュアンスを活かしつつ、10〜15語以内の再利用しやすい1文に整えてください。\n` : ""}
# 生成ガードレール
- sentence_full: 10〜15語以内の自然な TOEFL / Business 例文。
- sentence_ja: sentence_full 全体の自然で分かりやすい日本語訳（余計な解説・括弧書きなし、1文）。
- target_chunk: "${expression}" を含む2〜5語のコロケーション・チャンク（1カード1つ）。
- cloze_blank: sentence_full の target_chunk 部分を "[ _____ ]" に置換した文。
- plain_english: 中学英語（CEFR A2〜B1）での言い換え文。target_chunk の主要語を含めないこと。
- hint_initial: 例 "[m-]"。
- hint_ja: target_chunk の短い日本語意味。
- tone_tag: "${tone || "TOEFL / Business"}"。
- collocations: 他の自然なコロケーション2〜4個を " / " 区切りで記載。`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      temperature: 0.3,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          target_chunk: { type: Type.STRING },
          hint_initial: { type: Type.STRING },
          hint_ja: { type: Type.STRING },
          cloze_blank: { type: Type.STRING },
          plain_english: { type: Type.STRING },
          sentence_full: { type: Type.STRING },
          sentence_ja: { type: Type.STRING },
          tone_tag: { type: Type.STRING },
          collocations: { type: Type.STRING },
        },
        required: [
          "target_chunk",
          "hint_initial",
          "hint_ja",
          "cloze_blank",
          "plain_english",
          "sentence_full",
          "sentence_ja",
          "tone_tag",
          "collocations",
        ],
      },
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error("産出カードの生成に失敗しました。");
  }
  const card = JSON.parse(text) as ProductiveCardData;
  if (isErrorToCard && userAnswerPlainEnglish?.trim()) {
    card.plain_english = userAnswerPlainEnglish.trim();
  }
  return card;
}

export async function generateFluencyTopicWithGemini(
  domain: string,
  sourceContext?: {
    kind: "article" | "discuss";
    title: string;
    excerpt: string;
    targetWords?: string[];
  }
): Promise<{
  topic: string;
  topicJa: string;
  bulletHints: string[];
  sourceLabel?: string;
}> {
  const { ai } = getClient();
  const model = FAST_MODEL;
  const prompt = sourceContext
    ? `Generate ONE engaging 4/3/2 speaking fluency topic based on an English article the learner JUST read/discussed (Paul Nation's Fluency Development principle: 100% familiar content & vocabulary under time pressure).
Source (${sourceContext.kind === "discuss" ? "Recent Socratic Discussion" : "Recent Reader Article"}): "${sourceContext.title}"
Content Excerpt:
${sourceContext.excerpt.slice(0, 1800)}
${
  sourceContext.targetWords && sourceContext.targetWords.length > 0
    ? `Familiar vocabulary from this article: ${sourceContext.targetWords.slice(0, 8).join(", ")}`
    : ""
}
Rules:
- Ask the learner to summarize the core issue and give their own opinion for 4 minutes without needing new specialist research.
- Provide a clear 1-2 sentence English topic question, a concise Japanese translation, and 3 short bullet hints (in English, optionally weaving in 2-3 familiar words from the article) to keep speaking smoothly.`
    : `Generate ONE engaging 4/3/2 speaking fluency topic for a Japanese learner preparing for TOEFL iBT and international legal/business work.
Domain: ${domain || "TOEFL / Everyday"}
Rules:
- Familiar enough that the learner can speak for 4 minutes without needing specialist research (Fluency Development requires known vocabulary).
- Provide a clear 1-2 sentence English topic question, a concise Japanese translation, and 3 short bullet hints (in English) to keep speaking.`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      temperature: sourceContext ? 0.5 : 0.8,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          topicJa: { type: Type.STRING },
          bulletHints: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["topic", "topicJa", "bulletHints"],
      },
    },
  });

  const text = response.text;
  if (!text) throw new Error("トピック生成に失敗しました。");
  const parsed = JSON.parse(text) as {
    topic: string;
    topicJa: string;
    bulletHints: string[];
  };
  return {
    ...parsed,
    sourceLabel: sourceContext
      ? `${sourceContext.kind === "discuss" ? "Discuss" : "Reader"}: ${sourceContext.title}`
      : undefined,
  };
}

export async function evaluateFluencySpeakingWithGemini(params: {
  topic: string;
  round1Wpm: number;
  round2Wpm: number;
  round3Wpm: number;
  transcriptR3: string;
  mode?: "speaking" | "typing";
  candidateUsedWords?: string[];
}): Promise<{ feedback: string; verifiedUsedWords: string[] }> {
  const { ai } = getClient();
  const model = GRADE_MODEL;
  const isTyping = params.mode === "typing";
  const candidates = (params.candidateUsedWords ?? []).filter((w) => w.trim().length > 0);
  const candidateSection =
    candidates.length > 0
      ? `\n# 発話テキストから検出された既習語彙候補\n${candidates.map((w) => `- ${w}`).join("\n")}\n\n# 語彙正誤判定ルール（verifiedUsedWords）\n- 上記候補のうち、Round 3 の文脈で「意味・品詞・コロケーションが自然に正しく使われていた語」だけを、候補の表記そのまま配列で返すこと。\n- 誤用・不自然なコロケーション・文脈と無関係な使用は除外すること。`
      : "";

  const prompt = `あなたは4/3/2${isTyping ? "タイピング（Timed Writing）" : "スピーキング"}（Paul Nation 流暢さトレーニング）のコーチです。
以下の結果に対して、日本語で簡潔（4〜6行）にフィードバックしてください。

# モード
${isTyping ? "タイピング入力（声出し不可時の流暢さ・語彙想起自動化トレーニング）" : "スピーキング（音声発話トレーニング）"}

# トピック
${params.topic}

# WPM推移
- Round 1 (4分): ${params.round1Wpm} WPM
- Round 2 (3分): ${params.round2Wpm} WPM
- Round 3 (2分): ${params.round3Wpm} WPM

# Round 3 の${isTyping ? "英文テキスト" : "発話メモ・トランスクリプト"}
${params.transcriptR3 || "(テキストなし)"}${candidateSection}

# フィードバック方針
1. WPMの伸び（流暢さ・語彙想起の自動化${isTyping ? "。タイピングは一般に30〜60 WPM前後が目安" : ""}）を1文で評価する。
2. Round 3 の英文がある場合、詰まりやすかった箇所や中学英語でよりスッキリ言い換えられる表現を2点だけ具体的に提案する。`;

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      temperature: 0.3,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          feedback: { type: Type.STRING },
          verifiedUsedWords: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["feedback", "verifiedUsedWords"],
      },
    },
  });

  const raw = (response.text || "").trim();
  if (!raw) {
    return {
      feedback: "お疲れさまでした！WPMの推移を記録しました。",
      verifiedUsedWords: candidates,
    };
  }
  const parsed = JSON.parse(raw) as {
    feedback?: string;
    verifiedUsedWords?: string[];
  };
  const candidateMap = new Map(candidates.map((c) => [c.toLowerCase(), c]));
  const verified = Array.isArray(parsed.verifiedUsedWords)
    ? parsed.verifiedUsedWords
        .map((w) => candidateMap.get(String(w).trim().toLowerCase()))
        .filter((w): w is string => Boolean(w))
    : [];
  return {
    feedback:
      (parsed.feedback || "").trim() ||
      "お疲れさまでした！WPMの推移を記録しました。",
    verifiedUsedWords: Array.from(new Set(verified)),
  };
}
