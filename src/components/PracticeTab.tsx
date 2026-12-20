"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Zap,
} from "lucide-react";
import type {
  GeneratedQuestion,
  GradingResult,
  PracticeDefaults,
  PracticeTone,
} from "@/lib/types";
import type {
  SocraticPracticeRequest,
  SocraticPracticeResponse,
} from "@/lib/socraticTypes";
import type { DashboardStats } from "./AppShell";
import DiffView from "./DiffView";
import SpeakButton from "./SpeakButton";
import VoiceInputButton from "./VoiceInputButton";
import { GradingIssuesList, VerdictBadge } from "./GradingPolicyBadges";
import DeckPickerPopover from "./DeckPickerPopover";
import { MotionButton } from "./ui/MotionControls";

interface SocraticRoundEntry {
  round: number;
  userDraft: string;
  focusPoint: string;
  briefVerdict: string;
  probeQuestion: string;
}

interface PracticeTabProps {
  availableDecks: Array<{ deck_name: string; count: number }>;
  totalPatterns: number;
  practiceDefaults: PracticeDefaults;
  onUpdateDefaults: (next: PracticeDefaults) => void;
  onGraded: (stats?: DashboardStats) => void;
  apiKeyConfigured: boolean;
  onGoToSettings: () => void;
}

const TONE_OPTIONS: Array<{ value: PracticeTone; label: string }> = [
  { value: "daily", label: "日常会話" },
  { value: "business", label: "ビジネス" },
  { value: "academic", label: "アカデミック" },
  { value: "casual", label: "カジュアル" },
];

const PREFETCH_TARGET = 3;

const EditorialSwitch = memo(function EditorialSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full transition-colors duration-150 cursor-pointer ${
        checked ? "bg-[#55563f]" : "bg-[#c9cbb6]"
      }`}
    >
      <span
        className={`inline-block h-[16px] w-[16px] transform rounded-full bg-white shadow-xs transition-transform duration-150 ${
          checked ? "translate-x-[18px]" : "translate-x-[2px]"
        }`}
      />
    </button>
  );
});

const RatingBadge = memo(function RatingBadge({
  rating,
}: {
  rating: "◎" | "△" | "×";
}) {
  if (rating === "◎") {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#55563f] text-[#f3eba8]">
        ◎ 完璧
      </span>
    );
  }
  if (rating === "△") {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#f4f0e9] text-[#55563f] border border-[#8c8d77]">
        △ 微妙
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white text-[#7a3b32] border border-[#cfa9a2]">
      × 要復習
    </span>
  );
});

const OrbitalBanner = memo(function OrbitalBanner() {
  return (
    <div className="relative h-[86px] bg-[#55563f] overflow-hidden border-b border-[#c9cbb6]">
      <svg
        className="w-full h-full block"
        viewBox="0 0 900 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <g stroke="rgba(213,212,197,0.14)" strokeWidth="1">
          <line x1="90" y1="0" x2="90" y2="100" />
          <line x1="210" y1="0" x2="210" y2="100" />
          <line x1="330" y1="0" x2="330" y2="100" />
          <line x1="450" y1="0" x2="450" y2="100" />
          <line x1="570" y1="0" x2="570" y2="100" />
          <line x1="690" y1="0" x2="690" y2="100" />
          <line x1="810" y1="0" x2="810" y2="100" />
        </g>
        <path
          d="M0 44 Q 225 18, 450 44 T 900 44"
          fill="none"
          stroke="rgba(244,240,233,0.26)"
          strokeWidth="1.5"
        />
        <path
          d="M0 62 Q 225 88, 450 58 T 900 66"
          fill="none"
          stroke="rgba(243,235,168,0.55)"
          strokeWidth="2.2"
        />
        <circle
          cx="175"
          cy="50"
          r="34"
          fill="none"
          stroke="rgba(243,235,168,0.6)"
          strokeWidth="1.4"
        />
        <circle cx="198" cy="42" r="13" fill="rgba(243,235,168,0.2)" />
      </svg>
      <span className="absolute bottom-2.5 right-4 text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#d5d4c5]">
        OTYA ENGLISH · ACTIVE VOCAB
      </span>
    </div>
  );
});

function formatWordHint(word: string): string {
  return word
    .trim()
    .split(/\s+/)
    .map((part) => {
      if (part.length <= 1) return part;
      const first = part[0];
      const rest = part.slice(1).replace(/[A-Za-z]/g, "_");
      return `${first}${rest}`;
    })
    .join(" ");
}

const QuestionPromptSection = memo(function QuestionPromptSection({
  question,
  showMeanings,
  hideTargets,
  hasGradingResult,
  onToggleMeanings,
  onWordsAssisted,
}: {
  question: GeneratedQuestion;
  showMeanings: boolean;
  hideTargets: boolean;
  hasGradingResult: boolean;
  onToggleMeanings: () => void;
  onWordsAssisted: (wordIds: number[]) => void;
}) {
  // Progressive reveal stages per target card (0: hidden, 1: light hint, 2: fully revealed).
  // Component is keyed by questionVersion so stages reset automatically on every new question.
  const [wordStages, setWordStages] = useState<Record<number, 0 | 1 | 2>>({});
  const [patternStage, setPatternStage] = useState<0 | 1 | 2>(0);

  const forceRevealAll = !hideTargets || hasGradingResult;

  const getWordStage = (wordId: number): 0 | 1 | 2 =>
    forceRevealAll ? 2 : (wordStages[wordId] ?? 0);

  const effectivePatternStage: 0 | 1 | 2 = forceRevealAll ? 2 : patternStage;

  const allRevealed =
    forceRevealAll ||
    (question.targetWords.every((tw) => (wordStages[tw.wordId] ?? 0) === 2) &&
      (!question.targetPattern || patternStage === 2));

  const cycleWordStage = (wordId: number) => {
    if (forceRevealAll) return;
    setWordStages((prev) => {
      const cur = prev[wordId] ?? 0;
      const next: 0 | 1 | 2 = cur === 0 ? 1 : cur === 1 ? 2 : 0;
      if (next === 2) {
        onWordsAssisted([wordId]);
      }
      return { ...prev, [wordId]: next };
    });
  };

  const cyclePatternStage = () => {
    if (forceRevealAll) return;
    setPatternStage((cur) => (cur === 0 ? 1 : cur === 1 ? 2 : 0));
  };

  const handleToggleRevealAll = () => {
    if (allRevealed) {
      setWordStages({});
      setPatternStage(0);
    } else {
      const next: Record<number, 0 | 1 | 2> = {};
      const ids: number[] = [];
      for (const tw of question.targetWords) {
        next[tw.wordId] = 2;
        ids.push(tw.wordId);
      }
      setWordStages(next);
      setPatternStage(2);
      onWordsAssisted(ids);
    }
  };

  return (
    <>
      {/* Kicker & Prompt */}
      <div className="space-y-3 pb-5 border-b border-[#c9cbb6]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="ed-kicker inline-flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#55563f] inline-block" />
            {question.sceneContext}
          </span>
          <div className="flex items-center gap-1.5">
            {hideTargets && !hasGradingResult && (
              <button
                type="button"
                onClick={handleToggleRevealAll}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[15px] border border-[#c9cbb6] bg-[#f4f0e9] hover:bg-[#faf6d8] text-[11.5px] font-bold text-[#55563f] transition-colors cursor-pointer"
              >
                {allRevealed ? (
                  <>
                    <EyeOff className="w-3 h-3" />
                    ターゲットを隠す
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    すべて表示
                  </>
                )}
              </button>
            )}
            {(allRevealed ||
              question.targetWords.some((tw) => getWordStage(tw.wordId) === 2) ||
              effectivePatternStage === 2) && (
              <button
                type="button"
                onClick={onToggleMeanings}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[15px] border border-[#c9cbb6] bg-white hover:bg-[#faf6d8] text-[11.5px] font-bold text-[#55563f] transition-colors cursor-pointer"
              >
                {showMeanings ? (
                  <>
                    <EyeOff className="w-3 h-3" />
                    意味を隠す
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    意味ヒント
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        <p className="text-[21px] sm:text-[23px] font-semibold tracking-[-0.01em] text-[#323325] leading-[1.72]">
          {question.japanesePrompt}
        </p>
      </div>

      {/* Target Vocabulary (supports 3-stage progressive reveal in Recall Mode) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="ed-kicker">
            Target Vocabulary ({question.targetWords.length}語)
          </div>
          {hideTargets && !hasGradingResult && !allRevealed && (
            <span className="text-[11px] text-[#7c7d6b]">
              まず日本語から自力で想起 → カードをクリックで頭文字ヒント → 全表示
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2.5">
          {question.targetWords.map((tw, idx) => {
            const stage = getWordStage(tw.wordId);

            if (stage === 0) {
              return (
                <button
                  key={tw.wordId}
                  type="button"
                  onClick={() => cycleWordStage(tw.wordId)}
                  className="group rounded-[12px] bg-[#f4f0e9]/85 hover:bg-[#faf6d8] border border-dashed border-[#b6b8a2] hover:border-[#55563f] px-3.5 py-2 text-left transition-colors cursor-pointer"
                  title="クリックで頭文字ヒントを表示"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-bold text-[#55563f]">
                      単語 #{idx + 1}
                    </span>
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded-[6px] bg-white border border-[#c9cbb6] text-[#7c7d6b] group-hover:text-[#323325]">
                      ヒント
                    </span>
                  </div>
                </button>
              );
            }

            if (stage === 1) {
              return (
                <button
                  key={tw.wordId}
                  type="button"
                  onClick={() => cycleWordStage(tw.wordId)}
                  className="group rounded-[12px] bg-[#faf6d8] hover:bg-[#f3eba8] border border-[#c9cbb6] hover:border-[#55563f] px-3.5 py-2 text-left transition-colors cursor-pointer"
                  title="もう一度クリックで単語を表示"
                >
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-[15px] font-bold tracking-[0.06em] text-[#323325]">
                      {formatWordHint(tw.word)}
                    </span>
                    <span className="text-[11px] font-bold text-[#55563f]">
                      ({tw.pos})
                    </span>
                    <span className="text-[10px] text-[#7c7d6b] group-hover:text-[#323325]">
                      答え
                    </span>
                  </div>
                </button>
              );
            }

            return (
              <div
                key={tw.wordId}
                onClick={
                  hideTargets && !hasGradingResult
                    ? () => cycleWordStage(tw.wordId)
                    : undefined
                }
                title={
                  hideTargets && !hasGradingResult
                    ? "クリックで伏せる"
                    : undefined
                }
                className={`rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] px-3.5 py-2 ${
                  hideTargets && !hasGradingResult
                    ? "cursor-pointer hover:border-[#55563f] transition-colors"
                    : ""
                }`}
              >
                <div className="flex items-baseline gap-1.5">
                  <span className="font-editorial text-[18px] font-semibold text-[#323325]">
                    {tw.word}
                  </span>
                  <span className="text-[11.5px] font-bold text-[#55563f]">
                    ({tw.pos})
                  </span>
                </div>
                {showMeanings && (
                  <div className="text-[11.5px] text-[#7c7d6b] mt-0.5">
                    {tw.meaning}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Target Structure (supports 3-stage progressive reveal in Recall Mode) */}
      {question.targetPattern && (
        <div className="space-y-2">
          <div className="ed-kicker">Target Structure</div>
          {effectivePatternStage === 0 ? (
            <button
              type="button"
              onClick={cyclePatternStage}
              className="w-full text-left bg-[#f4f0e9]/85 hover:bg-[#faf6d8] rounded-[12px] border border-dashed border-[#b6b8a2] hover:border-[#55563f] border-l-[3px] border-l-[#55563f] px-4 py-2.5 transition-colors cursor-pointer flex items-center justify-between gap-2"
              title="クリックで構文のカテゴリ・意味ヒントを表示"
            >
              <span className="text-[13px] font-bold text-[#55563f]">
                ターゲット構文（伏せ中）
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-[7px] bg-white border border-[#c9cbb6] text-[#7c7d6b]">
                クリックでヒント
              </span>
            </button>
          ) : effectivePatternStage === 1 ? (
            <button
              type="button"
              onClick={cyclePatternStage}
              className="w-full text-left bg-[#faf6d8] hover:bg-[#f3eba8] rounded-[12px] border border-[#c9cbb6] hover:border-[#55563f] border-l-[3px] border-l-[#55563f] px-4 py-2.5 transition-colors cursor-pointer flex flex-wrap items-center justify-between gap-2"
              title="もう一度クリックで構文パターンを表示"
            >
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-display text-[11px] font-bold tracking-[0.06em] uppercase text-[#55563f]">
                  {question.targetPattern.category}
                </span>
                <span className="text-[#c9cbb6]">/</span>
                <span className="text-[13.5px] font-semibold text-[#323325]">
                  {question.targetPattern.meaning}
                </span>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-[7px] bg-white/80 border border-[#c9cbb6] text-[#55563f] font-semibold">
                構文を見る
              </span>
            </button>
          ) : (
            <div
              onClick={
                hideTargets && !hasGradingResult ? cyclePatternStage : undefined
              }
              title={
                hideTargets && !hasGradingResult ? "クリックで伏せる" : undefined
              }
              className={`bg-[#f4f0e9] rounded-[12px] border border-[#c9cbb6] border-l-[3px] border-l-[#55563f] px-4 py-2.5 ${
                hideTargets && !hasGradingResult
                  ? "cursor-pointer hover:border-[#55563f] transition-colors"
                  : ""
              }`}
            >
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-display text-[11px] font-bold tracking-[0.06em] uppercase text-[#55563f]">
                  {question.targetPattern.category}
                </span>
                <span className="text-[#c9cbb6]">/</span>
                <span className="font-editorial text-[16px] font-semibold text-[#323325]">
                  {question.targetPattern.pattern}
                </span>
              </div>
              {showMeanings && (
                <div className="text-[12px] text-[#55563f] mt-1">
                  {question.targetPattern.meaning}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* EGIU Grammar Target (from English Grammar in Use tracker) */}
      {question.targetGrammar && (
        <div className="space-y-1.5">
          <div className="ed-kicker">EGIU Grammar Focus</div>
          <div className="rounded-[12px] bg-[#edf3ec] border border-[#b9ceb8] px-4 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-display text-[11px] font-bold tracking-[0.06em] uppercase text-[#2b5239]">
                Unit {question.targetGrammar.unitNumber}
              </span>
              <span className="text-[#9bb89a]">·</span>
              <span className="text-[13px] font-semibold text-[#233b2c]">
                {question.targetGrammar.title}
              </span>
            </div>
            <span className="text-[11px] px-2 py-0.5 rounded-[7px] bg-white/80 border border-[#b9ceb8] text-[#2b5239] font-semibold">
              {question.targetGrammar.needsReview
                ? `要復習 · ${question.targetGrammar.sectionTitleJa}`
                : question.targetGrammar.sectionTitleJa}
            </span>
          </div>
        </div>
      )}
    </>
  );
});

const CompositionEditor = memo(function CompositionEditor({
  initialValue,
  grading,
  probing,
  hasGradingResult,
  socraticMode,
  socraticRoundCount,
  onDraftChange,
  onSubmit,
}: {
  initialValue: string;
  grading: boolean;
  probing: boolean;
  hasGradingResult: boolean;
  socraticMode: boolean;
  socraticRoundCount: number;
  onDraftChange: (value: string) => void;
  onSubmit: (answer: string) => void;
}) {
  const [draft, setDraft] = useState(initialValue);
  const busy = grading || probing;

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (!trimmed || busy || hasGradingResult) return;
    onSubmit(draft);
  };

  return (
    <div className="space-y-2 pt-2 border-t border-[#c9cbb6]">
      <div className="flex items-center justify-between pt-1">
        <label htmlFor="english-answer" className="ed-kicker">
          Your Composition
        </label>
        {!hasGradingResult && (
          <span className="text-[11px] text-[#7c7d6b]">
            {socraticRoundCount > 0
              ? "問いかけを踏まえて推敲 · ⌘ + Return で再提出"
              : "⌘ + Return で送信"}
          </span>
        )}
      </div>
      <textarea
        id="english-answer"
        rows={hasGradingResult ? 4 : 5}
        value={draft}
        onChange={(e) => {
          const val = e.target.value;
          setDraft(val);
          onDraftChange(val);
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            handleSubmit();
          }
        }}
        disabled={busy || hasGradingResult}
        placeholder="Write your English sentence here..."
        className="w-full rounded-[14px] border border-[#c9cbb6] bg-[#f4f0e9] focus:bg-white px-4 py-3.5 font-editorial text-[19px] leading-[1.8] text-[#323325] placeholder:font-sans placeholder:text-[14px] placeholder:text-[#969787] focus:outline-none focus:border-[#55563f] disabled:opacity-80 transition-colors resize-y"
      />

      {!hasGradingResult && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <VoiceInputButton
            language="en"
            disabled={busy}
            onTranscript={(spoken) => {
              setDraft((prev) => {
                const next = prev.trim()
                  ? `${prev.replace(/\s+$/, "")} ${spoken}`
                  : spoken;
                onDraftChange(next);
                return next;
              });
            }}
          />
          <MotionButton
            onClick={handleSubmit}
            disabled={!draft.trim() || busy}
            icon={
              grading || probing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : undefined
            }
            iconPosition="start"
            className="gap-2 px-6 py-2.5 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold"
          >
            {grading
              ? "添削中..."
              : probing
              ? "問いかけを作成中..."
              : socraticMode
              ? socraticRoundCount > 0
                ? `推敲して再提出（Round ${socraticRoundCount + 1}）`
                : "ソクラテス添削で提出"
              : "AIに添削してもらう"}
          </MotionButton>
        </div>
      )}
    </div>
  );
});

const SocraticDialoguePanel = memo(function SocraticDialoguePanel({
  rounds,
  probing,
  grading,
  onProceedToFinalGrade,
}: {
  rounds: SocraticRoundEntry[];
  probing: boolean;
  grading: boolean;
  onProceedToFinalGrade: () => void;
}) {
  const latestRound = rounds[rounds.length - 1];
  const previousRounds = rounds.slice(0, -1);

  if (!latestRound) return null;

  return (
    <section className="ed-card p-6 sm:p-7 space-y-5 lg:col-span-5">
      {/* Editorial Masthead */}
      <div className="pb-3 border-b-2 border-[#323325] flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-[22px] font-bold text-[#323325]">
          Socratic Tutor
        </h2>
        <span className="font-display text-[11px] uppercase tracking-[0.09em] text-[#7c7d6b] font-semibold tabular-nums">
          Round {latestRound.round} / 3
        </span>
      </div>

      {/* Compact Previous Turns Thread */}
      {previousRounds.length > 0 && (
        <div className="space-y-2.5 pb-4 border-b border-[#c9cbb6]">
          <div className="ed-kicker">Previous Turns</div>
          {previousRounds.map((turn) => (
            <div
              key={turn.round}
              className="rounded-[12px] bg-[#f4f0e9]/75 border border-[#c9cbb6]/80 px-3.5 py-2.5 space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-[#7c7d6b] tabular-nums">
                  Round {turn.round}
                </span>
                {turn.focusPoint && (
                  <span className="text-[11px] font-medium text-[#55563f]">
                    {turn.focusPoint}
                  </span>
                )}
              </div>
              <p className="font-editorial text-[14.5px] text-[#55563f] leading-[1.6]">
                {turn.userDraft}
              </p>
              <p className="text-[12.5px] text-[#7c7d6b] leading-[1.65] pl-2.5 border-l-2 border-[#c9cbb6]">
                {turn.probeQuestion}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Current Round Dialogue */}
      <div className="space-y-4">
        {/* Submitted Draft */}
        <div className="space-y-1.5">
          <div className="ed-kicker">
            Round {latestRound.round} — 提出した英文
          </div>
          <p className="rounded-[12px] bg-[#f4f0e9]/60 border border-[#c9cbb6] px-4 py-3 font-editorial text-[16px] text-[#323325] leading-[1.72]">
            {latestRound.userDraft}
          </p>
        </div>

        {/* Focus Point & Brief Verdict */}
        {(latestRound.focusPoint || latestRound.briefVerdict) && (
          <div className="space-y-1.5">
            {latestRound.focusPoint && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#f4f0e9] text-[#55563f] border border-[#c9cbb6]">
                着眼点: {latestRound.focusPoint}
              </span>
            )}
            {latestRound.briefVerdict && (
              <p className="text-[13px] text-[#55563f] leading-[1.72]">
                {latestRound.briefVerdict}
              </p>
            )}
          </div>
        )}

        {/* Tutor Probe Question (Zero Spoilers) */}
        <div className="rounded-[14px] bg-[#f4f0e9] border border-[#c9cbb6] border-l-[3px] border-l-[#55563f] px-4 py-3.5 space-y-1.5">
          <div className="ed-kicker">Tutor&apos;s Question — 推敲の問いかけ</div>
          <p className="text-[15.5px] font-medium text-[#323325] leading-[1.82] whitespace-pre-wrap">
            {latestRound.probeQuestion}
          </p>
        </div>

        {probing && (
          <div className="flex items-center gap-2 text-[12px] text-[#55563f]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>改訂案を確認しています...</span>
          </div>
        )}
      </div>

      {/* Subtle Secondary Escape Hatch */}
      <div className="pt-3 border-t border-[#c9cbb6] flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11.5px] text-[#7c7d6b]">
          {latestRound.round >= 2
            ? "次の提出で自動的に通常添削へ進みます"
            : "左の欄で英文を推敲して再提出できます"}
        </span>
        <button
          type="button"
          onClick={onProceedToFinalGrade}
          disabled={grading || probing}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[12px] bg-white hover:bg-[#f4f0e9] border border-[#c9cbb6] text-[#55563f] hover:text-[#323325] text-[12px] font-semibold transition-colors disabled:opacity-45 cursor-pointer shrink-0"
        >
          {grading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              通常添削中...
            </>
          ) : (
            <>
              このまま通常添削へ進む
              <ArrowRight className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>
    </section>
  );
});

const RetryEditor = memo(function RetryEditor({
  retryChecked,
  onBack,
  onCheck,
  onLiveChangeChecked,
}: {
  retryChecked: boolean;
  onBack: () => void;
  onCheck: (answer: string) => void;
  onLiveChangeChecked: (answer: string) => void;
}) {
  const [retryDraft, setRetryDraft] = useState("");

  return (
    <div className="space-y-3 pt-2 border-t-2 border-[#55563f]">
      <div className="flex items-center justify-between pt-1">
        <label htmlFor="retry-answer" className="ed-kicker">
          Retry — 清書モード（模範解答を非表示中）
        </label>
        <span className="text-[11px] text-[#7c7d6b]">⌘ + Return で確認</span>
      </div>
      <textarea
        id="retry-answer"
        rows={4}
        autoFocus
        value={retryDraft}
        onChange={(e) => {
          const val = e.target.value;
          setRetryDraft(val);
          if (retryChecked) {
            onLiveChangeChecked(val);
          }
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            if (retryDraft.trim()) onCheck(retryDraft);
          }
        }}
        placeholder="修正ポイントを意識して、正しい英文を自分の手で清書してみましょう..."
        className="w-full rounded-[12px] border-2 border-[#55563f] bg-white px-4 py-3 font-editorial text-[17px] leading-[1.7] text-[#323325] placeholder:font-sans placeholder:text-[13px] placeholder:text-[#969787] focus:outline-none resize-y"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="px-3.5 py-1.5 rounded-[12px] border border-[#c9cbb6] text-[12px] font-medium text-[#7c7d6b] hover:text-[#323325] hover:bg-[#f4f0e9] cursor-pointer"
          >
            添削結果に戻る
          </button>
          <VoiceInputButton
            language="en"
            compact
            onTranscript={(spoken) => {
              setRetryDraft((prev) => {
                const next = prev.trim()
                  ? `${prev.replace(/\s+$/, "")} ${spoken}`
                  : spoken;
                if (retryChecked) {
                  onLiveChangeChecked(next);
                }
                return next;
              });
            }}
          />
        </div>
        <button
          type="button"
          onClick={() => onCheck(retryDraft)}
          disabled={!retryDraft.trim()}
          className="inline-flex items-center gap-1.5 px-5 py-1.5 rounded-[12px] bg-[#55563f] hover:bg-[#55563f] text-white text-[12.5px] font-semibold disabled:opacity-40 cursor-pointer"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          清書をチェック
        </button>
      </div>
    </div>
  );
});

const EditorialReviewPanel = memo(function EditorialReviewPanel({
  gradingResult,
  submittedAnswer,
  retryMode,
  retryChecked,
  checkedRetryAnswer,
  hasNonPerfect,
  generating,
  queueLength,
  onStartRetry,
  onNextQuestion,
}: {
  gradingResult: GradingResult;
  submittedAnswer: string;
  retryMode: boolean;
  retryChecked: boolean;
  checkedRetryAnswer: string;
  hasNonPerfect: boolean;
  generating: boolean;
  queueLength: number;
  onStartRetry: () => void;
  onNextQuestion: () => void;
}) {
  const policy = gradingResult.policyDetails ?? null;
  const isUnchanged = policy?.minimalEdit.isUnchanged ?? false;
  const minimalText = policy?.minimalEdit.text ?? gradingResult.correctedAnswer;
  const fluencyText = policy
    ? policy.fluencyEdit.text
    : gradingResult.modelAnswer;
  const fluencyNote = policy?.fluencyEdit.note ?? null;
  const issues = policy?.issues ?? [];

  const [sendingCardKey, setSendingCardKey] = useState<string | null>(null);
  const [sentCardKeys, setSentCardKeys] = useState<Record<string, boolean>>({});
  const [cardToast, setCardToast] = useState<string | null>(null);
  const [oralUptakeDone, setOralUptakeDone] = useState(false);

  const handleSendErrorCard = async (
    key: string,
    expression: string,
    wordId?: number
  ) => {
    setSendingCardKey(key);
    setCardToast(null);
    try {
      const res = await fetch("/api/anki/productive-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "error",
          wordId,
          expression,
          userAnswer: submittedAnswer,
          correctedAnswer: minimalText,
          modelAnswer: fluencyText || minimalText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCardToast(data.error || "Anki産出カード化に失敗しました");
        return;
      }
      setSentCardKeys((prev) => ({ ...prev, [key]: true }));
      setCardToast(
        data.duplicate
          ? `「${data.card?.target_chunk || expression}」は既に 00000_産出トレーニング に登録済みです`
          : `Anki「00000_産出トレーニング」に産出カード（①②）を追加しました: ${data.card?.target_chunk || expression}`
      );
    } catch {
      setCardToast("AnkiConnect との通信に失敗しました");
    } finally {
      setSendingCardKey(null);
    }
  };

  return (
    <section className="ed-card p-6 sm:p-7 space-y-6 lg:col-span-7">
      {retryMode && !retryChecked ? (
        /* Hidden State during Retry */
        <div className="py-16 px-6 text-center space-y-4 bg-[#f4f0e9] border border-dashed border-[#c9cbb6]">
          <div className="ed-kicker">Answer Hidden</div>
          <h2 className="font-display text-[22px] font-bold text-[#55563f]">
            模範解答と差分を隠しています
          </h2>
          <p className="text-[13px] text-[#7c7d6b] max-w-md mx-auto leading-relaxed">
            左の欄に正しい英文を自分の手で1回清書し、「清書をチェック」を押すと答え合わせができます。
          </p>
        </div>
      ) : (
        <>
          {/* Header with Verdict Badge */}
          <div className="pb-3 border-b-2 border-[#323325] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-[22px] font-bold text-[#323325]">
                {retryChecked ? "Retry Check" : "Editorial Review"}
              </h2>
              {!retryChecked && policy && (
                <VerdictBadge verdict={policy.verdict} />
              )}
            </div>
            <span className="font-display text-[11px] uppercase tracking-[0.09em] text-[#7c7d6b] font-semibold">
              {retryChecked ? "清書チェック結果" : "SRS Updated"}
            </span>
          </div>

          {/* Summary Callout */}
          {!retryChecked && (
            <div className="bg-[#f4f0e9] rounded-[14px] border border-[#c9cbb6] border-l-[3px] border-l-[#55563f] px-5 py-3.5 space-y-1">
              <div className="ed-kicker">Summary — 総評</div>
              <p className="text-[14.5px] text-[#323325] whitespace-pre-wrap leading-[1.8]">
                {policy?.summary ?? gradingResult.overallFeedback}
              </p>
            </div>
          )}

          {/* Retry Check Diff Banner */}
          {retryChecked && (
            <div className="bg-[#f4f0e9] rounded-[14px] border border-[#c9cbb6] border-l-[3px] border-l-[#55563f] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="ed-kicker">清書 vs Minimal Edit（差分）</span>
                <button
                  type="button"
                  onClick={onStartRetry}
                  className="text-[11.5px] font-bold text-[#55563f] hover:underline cursor-pointer"
                >
                  もう1回清書する
                </button>
              </div>
              <DiffView original={checkedRetryAnswer} revised={minimalText} />
            </div>
          )}

          {/* Diff Highlight (Initial Answer vs Minimal Edit) */}
          {!retryChecked && !isUnchanged && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="ed-kicker">
                  Diff — 回答と Minimal Edit の差分
                </span>
                <div className="flex items-center gap-3 text-[11px] text-[#7c7d6b]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#e8e3d9] border border-[#c9cbb6]" />
                    削除
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#f5eebd] border border-[#c9cbb6]" />
                    最小修正
                  </span>
                </div>
              </div>
              <div className="rounded-[14px] bg-[#f4f0e9] border border-[#c9cbb6] px-5 py-4">
                <DiffView original={submittedAnswer} revised={minimalText} />
              </div>
            </div>
          )}

          {/* 2-Column Broadsheet: Minimal Edit vs Fluency Edit (GEC Separation) */}
          <div className="grid grid-cols-1 md:grid-cols-2 md:divide-x divide-[#c9cbb6] border-y border-[#c9cbb6] py-5 gap-y-5 md:gap-y-0">
            <div className="md:pr-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="ed-kicker">
                  Minimal Edit — 最小修正
                </span>
                <div className="flex items-center gap-1">
                  <SpeakButton text={minimalText} rate={0.98} label="再生" />
                  <SpeakButton text={minimalText} rate={0.78} label="0.8x" />
                </div>
              </div>
              {isUnchanged && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[8px] bg-[#e4f6ee] border border-[#b4e2cf] text-[#008658] text-[11.5px] font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  修正なし（そのまま正確な英語です）
                </div>
              )}
              <p className="font-editorial text-[18px] text-[#323325] leading-[1.82]">
                {minimalText}
              </p>
            </div>

            <div className="md:pl-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="ed-kicker">
                  Fluency Edit — より自然な表現（任意）
                </span>
                {fluencyText && (
                  <div className="flex items-center gap-1">
                    <SpeakButton text={fluencyText} rate={0.98} label="再生" />
                    <SpeakButton text={fluencyText} rate={0.78} label="0.8x" />
                  </div>
                )}
              </div>
              {fluencyText ? (
                <>
                  <p className="font-editorial text-[18px] text-[#323325] leading-[1.82]">
                    {fluencyText}
                  </p>
                  {fluencyNote && (
                    <p className="text-[12.5px] text-[#55563f] leading-relaxed bg-[#f4f0e9] rounded-[10px] px-3 py-2 border border-[#c9cbb6]/70">
                      {fluencyNote}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[13.5px] text-[#7c7d6b] leading-relaxed pt-1">
                  Minimal Edit の時点で十分に自然な表現のため、追加の言い換えは不要です。
                </p>
              )}
            </div>
          </div>

          {/* Focused MQM Issues (Max 4, Severity-Ordered) */}
          {!retryChecked && issues.length > 0 && (
            <GradingIssuesList issues={issues} />
          )}

          {/* Per-Word & Pattern Target Audit + SRS */}
          <div className="space-y-2">
            <div className="ed-kicker">Target Audit — ターゲット語彙・構文</div>
            <div className="divide-y divide-[#c9cbb6] border-y border-[#c9cbb6]">
              {gradingResult.wordEvaluations.map((ev) => (
                <div
                  key={ev.wordId}
                  className="py-3 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="space-y-1 flex-1 min-w-[200px]">
                    <div className="flex items-center gap-2">
                      <RatingBadge rating={ev.rating} />
                      <span className="font-editorial text-[16px] font-semibold text-[#323325]">
                        {ev.word}
                      </span>
                    </div>
                    <p className="text-[13px] text-[#55563f] leading-relaxed">
                      {ev.comment}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0 pt-0.5">
                    {ev.nextReviewDays && (
                      <span className="text-[11px] font-medium text-[#7c7d6b] tabular-nums">
                        次回:{" "}
                        {ev.nextReviewDays === 1
                          ? "翌日"
                          : `${ev.nextReviewDays}日後`}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleSendErrorCard(`word-${ev.wordId}`, ev.word, ev.wordId)
                      }
                      disabled={sendingCardKey !== null}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[10px] border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        sentCardKeys[`word-${ev.wordId}`]
                          ? "bg-[#e4f6ee] border-[#b4e2cf] text-[#2b5239]"
                          : "bg-white hover:bg-[#faffb5] border-[#c9cbb6] text-[#323325]"
                      }`}
                    >
                      {sendingCardKey === `word-${ev.wordId}`
                        ? "送信中..."
                        : sentCardKeys[`word-${ev.wordId}`]
                          ? "Anki直送済"
                          : "Anki産出カード化"}
                    </button>
                  </div>
                </div>
              ))}

              {gradingResult.patternEvaluation && (
                <div className="py-3 flex flex-wrap items-start justify-between gap-3 bg-[#f4f0e9] -mx-3 px-3">
                  <div className="space-y-1 flex-1 min-w-[200px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <RatingBadge
                        rating={gradingResult.patternEvaluation.rating}
                      />
                      <span className="font-display text-[10.5px] font-bold tracking-[0.06em] uppercase text-[#55563f]">
                        構文
                      </span>
                      <span className="font-editorial text-[16px] font-semibold text-[#323325]">
                        {gradingResult.patternEvaluation.pattern}
                      </span>
                    </div>
                    <p className="text-[13px] text-[#55563f] leading-relaxed">
                      {gradingResult.patternEvaluation.comment}
                    </p>
                  </div>
                  {gradingResult.patternEvaluation.nextReviewDays && (
                    <span className="text-[11px] font-medium text-[#55563f] tabular-nums shrink-0 pt-0.5">
                      次回:{" "}
                      {gradingResult.patternEvaluation.nextReviewDays === 1
                        ? "翌日"
                        : `${gradingResult.patternEvaluation.nextReviewDays}日後`}
                    </span>
                  )}
                </div>
              )}
            </div>
            {cardToast && (
              <div className="px-3.5 py-2 rounded-[10px] bg-[#faf8f3] border border-[#c9cbb6] text-[12px] text-[#323325]">
                {cardToast}
              </div>
            )}
          </div>

          {/* Bottom Actions: Uptake (Oral/Retry) + Next Question */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#c9cbb6]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onStartRetry}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] border text-[12.5px] font-bold transition-colors cursor-pointer ${
                  hasNonPerfect && !retryChecked
                    ? "bg-[#f4f0e9] hover:bg-[#ebe5da] border-[#55563f] text-[#323325]"
                    : "bg-white hover:bg-[#f4f0e9] border-[#c9cbb6] text-[#55563f]"
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                模範解答を隠してもう一度書く（リトライ）
              </button>

              {hasNonPerfect && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[14px] border border-[#c9cbb6] bg-[#faf8f3]">
                  <SpeakButton
                    text={fluencyText || minimalText}
                    label="お手本を聴く"
                  />
                  <button
                    type="button"
                    onClick={() => setOralUptakeDone((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[10px] text-[11.5px] font-bold transition-colors cursor-pointer ${
                      oralUptakeDone
                        ? "bg-[#008658] text-white"
                        : "bg-white hover:bg-[#f3eba8] text-[#323325] border border-[#c9cbb6]"
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    {oralUptakeDone ? "音読定着済" : "音読した"}
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onNextQuestion}
              disabled={generating}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-[15px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold tracking-[0.01em] transition-colors disabled:opacity-40 cursor-pointer"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  作成中...
                </>
              ) : (
                <>
                  次の問題へ
                  {queueLength > 0 && (
                    <span className="text-[11px] font-medium text-[#55563f]">
                      (先読み済)
                    </span>
                  )}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </>
      )}
    </section>
  );
});

function PracticeTab({
  availableDecks,
  totalPatterns,
  practiceDefaults,
  onUpdateDefaults,
  onGraded,
  apiKeyConfigured,
  onGoToSettings,
}: PracticeTabProps) {
  const [selectedDecks, setSelectedDecks] = useState<string[]>(
    practiceDefaults.selectedDecks
  );
  const [wordCount, setWordCount] = useState<number>(
    practiceDefaults.wordCount || 3
  );
  const [tone, setTone] = useState<PracticeTone>(
    practiceDefaults.tone || "daily"
  );
  const [includePattern, setIncludePattern] = useState<boolean>(
    practiceDefaults.includePattern !== false
  );
  const [socraticMode, setSocraticMode] = useState<boolean>(
    Boolean(practiceDefaults.socraticMode)
  );
  const [hideTargets, setHideTargets] = useState<boolean>(
    practiceDefaults.hideTargets !== false
  );

  const [question, setQuestion] = useState<GeneratedQuestion | null>(null);
  const [questionVersion, setQuestionVersion] = useState(0);
  const questionVersionRef = useRef(0);
  const questionStartedAtRef = useRef<number>(Date.now());
  const latestDraftRef = useRef("");
  const assistedWordIdsRef = useRef<Set<number>>(new Set());
  const [showMeanings, setShowMeanings] = useState(false);
  const [submittedAnswer, setSubmittedAnswer] = useState("");
  const [gradingResult, setGradingResult] = useState<GradingResult | null>(
    null
  );

  // Socratic Grading Mode dialogue rounds
  const [socraticRounds, setSocraticRounds] = useState<SocraticRoundEntry[]>(
    []
  );
  const [probing, setProbing] = useState(false);

  // Phase 2: Retry (rewrite without seeing model answer)
  const [retryMode, setRetryMode] = useState(false);
  const [retrySessionId, setRetrySessionId] = useState(0);
  const [checkedRetryAnswer, setCheckedRetryAnswer] = useState("");
  const [retryChecked, setRetryChecked] = useState(false);

  // Phase 2: Prefetch queue (preserves in-flight requests across question pops)
  const [queue, setQueue] = useState<GeneratedQuestion[]>([]);
  const [prefetching, setPrefetching] = useState(false);
  const [prefetchTick, setPrefetchTick] = useState(0);
  const prefetchLockRef = useRef(false);
  const settingsVersionRef = useRef(0);
  const mountedRef = useRef(true);
  const inFlightPrefetchRef = useRef<{
    version: number;
    promise: Promise<GeneratedQuestion | null>;
    consumed: boolean;
  } | null>(null);

  const [generating, setGenerating] = useState(false);
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actionAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      actionAbortRef.current?.abort();
    };
  }, []);

  const totalWordsCount = useMemo(
    () => availableDecks.reduce((acc, d) => acc + d.count, 0),
    [availableDecks]
  );

  const invalidateQueue = useCallback(() => {
    settingsVersionRef.current += 1;
    inFlightPrefetchRef.current = null;
    setQueue([]);
  }, []);

  const handleChangeDecks = useCallback(
    (next: string[]) => {
      setSelectedDecks(next);
      invalidateQueue();
      onUpdateDefaults({
        selectedDecks: next,
        wordCount,
        tone,
        includePattern,
        socraticMode,
        hideTargets,
      });
    },
    [
      wordCount,
      tone,
      includePattern,
      socraticMode,
      hideTargets,
      invalidateQueue,
      onUpdateDefaults,
    ]
  );

  const handleWordCountChange = useCallback(
    (count: number) => {
      setWordCount(count);
      invalidateQueue();
      onUpdateDefaults({
        selectedDecks,
        wordCount: count,
        tone,
        includePattern,
        socraticMode,
        hideTargets,
      });
    },
    [
      selectedDecks,
      tone,
      includePattern,
      socraticMode,
      hideTargets,
      invalidateQueue,
      onUpdateDefaults,
    ]
  );

  const handleToneChange = useCallback(
    (nextTone: PracticeTone) => {
      setTone(nextTone);
      invalidateQueue();
      onUpdateDefaults({
        selectedDecks,
        wordCount,
        tone: nextTone,
        includePattern,
        socraticMode,
        hideTargets,
      });
    },
    [
      selectedDecks,
      wordCount,
      includePattern,
      socraticMode,
      hideTargets,
      invalidateQueue,
      onUpdateDefaults,
    ]
  );

  const handleIncludePatternChange = useCallback(
    (nextVal: boolean) => {
      setIncludePattern(nextVal);
      invalidateQueue();
      onUpdateDefaults({
        selectedDecks,
        wordCount,
        tone,
        includePattern: nextVal,
        socraticMode,
        hideTargets,
      });
    },
    [
      selectedDecks,
      wordCount,
      tone,
      socraticMode,
      hideTargets,
      invalidateQueue,
      onUpdateDefaults,
    ]
  );

  const handleSocraticModeChange = useCallback(
    (nextVal: boolean) => {
      setSocraticMode(nextVal);
      onUpdateDefaults({
        selectedDecks,
        wordCount,
        tone,
        includePattern,
        socraticMode: nextVal,
        hideTargets,
      });
    },
    [
      selectedDecks,
      wordCount,
      tone,
      includePattern,
      hideTargets,
      onUpdateDefaults,
    ]
  );

  const handleHideTargetsChange = useCallback(
    (nextVal: boolean) => {
      setHideTargets(nextVal);
      onUpdateDefaults({
        selectedDecks,
        wordCount,
        tone,
        includePattern,
        socraticMode,
        hideTargets: nextVal,
      });
    },
    [
      selectedDecks,
      wordCount,
      tone,
      includePattern,
      socraticMode,
      onUpdateDefaults,
    ]
  );

  const fetchOneQuestion = useCallback(
    async (
      excludeWordIds: number[] = [],
      excludePatternIds: number[] = [],
      excludeEgiuUnitNumbers: number[] = []
    ): Promise<GeneratedQuestion> => {
      const res = await fetch("/api/practice/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decks: selectedDecks,
          wordCount,
          tone,
          includePattern,
          excludeWordIds,
          excludePatternIds,
          excludeEgiuUnitNumbers,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "問題の生成に失敗しました");
      return data.question as GeneratedQuestion;
    },
    [selectedDecks, wordCount, tone, includePattern]
  );

  // Background prefetcher: once a practice session has started, keep up to PREFETCH_TARGET questions ready
  // Unlike naive effect cancellation, in-flight requests are preserved across question advances and only invalidated on settings change.
  useEffect(() => {
    if (!question || !apiKeyConfigured || totalWordsCount === 0) return;
    if (queue.length >= PREFETCH_TARGET || prefetchLockRef.current) return;

    const myVersion = settingsVersionRef.current;
    prefetchLockRef.current = true;
    setPrefetching(true);

    const excludeWordIds = new Set<number>();
    const excludePatternIds = new Set<number>();
    const excludeEgiuUnits = new Set<number>();

    question.targetWords.forEach((w) => excludeWordIds.add(w.wordId));
    if (question.targetPattern) {
      excludePatternIds.add(question.targetPattern.patternId);
    }
    if (question.targetGrammar) {
      excludeEgiuUnits.add(question.targetGrammar.unitNumber);
    }
    queue.forEach((q) => {
      q.targetWords.forEach((w) => excludeWordIds.add(w.wordId));
      if (q.targetPattern) excludePatternIds.add(q.targetPattern.patternId);
      if (q.targetGrammar) excludeEgiuUnits.add(q.targetGrammar.unitNumber);
    });

    const entry = {
      version: myVersion,
      consumed: false,
      promise: fetchOneQuestion(
        Array.from(excludeWordIds),
        Array.from(excludePatternIds),
        Array.from(excludeEgiuUnits)
      ).catch(() => null),
    };
    inFlightPrefetchRef.current = entry;

    entry.promise.then((nextQ) => {
      prefetchLockRef.current = false;
      if (inFlightPrefetchRef.current === entry) {
        inFlightPrefetchRef.current = null;
      }
      if (!mountedRef.current) return;
      setPrefetching(false);
      if (
        nextQ &&
        !entry.consumed &&
        settingsVersionRef.current === myVersion
      ) {
        setQueue((prev) =>
          prev.length < PREFETCH_TARGET ? [...prev, nextQ] : prev
        );
      } else if (entry.consumed && settingsVersionRef.current === myVersion) {
        // Trigger re-evaluation only when the question was consumed directly by "next"
        setPrefetchTick((t) => t + 1);
      }
    });
  }, [
    question,
    queue,
    prefetchTick,
    apiKeyConfigured,
    totalWordsCount,
    fetchOneQuestion,
  ]);

  const resetQuestionState = useCallback((nextQuestion: GeneratedQuestion) => {
    actionAbortRef.current?.abort();
    actionAbortRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    questionVersionRef.current += 1;
    questionStartedAtRef.current = Date.now();
    latestDraftRef.current = "";
    assistedWordIdsRef.current = new Set();
    setQuestion(nextQuestion);
    setQuestionVersion(questionVersionRef.current);
    setGradingResult(null);
    setSubmittedAnswer("");
    setSocraticRounds([]);
    setProbing(false);
    setGrading(false);
    setShowMeanings(false);
    setRetryMode(false);
    setCheckedRetryAnswer("");
    setRetryChecked(false);
    setError(null);
  }, []);

  const nextOrGenerateQuestion = useCallback(async () => {
    // Instant pop from prefetch queue if available!
    if (queue.length > 0) {
      const [first, ...rest] = queue;
      setQueue(rest);
      resetQuestionState(first);
      return;
    }

    setGenerating(true);
    setError(null);
    try {
      // Reuse an already in-flight prefetch for the same settings instead of firing a duplicate Gemini request!
      const inFlight = inFlightPrefetchRef.current;
      if (
        inFlight &&
        !inFlight.consumed &&
        inFlight.version === settingsVersionRef.current
      ) {
        inFlight.consumed = true;
        const awaited = await inFlight.promise;
        if (awaited) {
          resetQuestionState(awaited);
          return;
        }
      }

      const excludeWordIds = question
        ? question.targetWords.map((w) => w.wordId)
        : [];
      const excludePatternIds = question?.targetPattern
        ? [question.targetPattern.patternId]
        : [];
      const q = await fetchOneQuestion(excludeWordIds, excludePatternIds);
      resetQuestionState(q);
    } catch (err) {
      setError(err instanceof Error ? err.message : "出題に失敗しました");
    } finally {
      setGenerating(false);
    }
  }, [queue, question, fetchOneQuestion, resetQuestionState]);

  const handleDraftChange = useCallback((value: string) => {
    latestDraftRef.current = value;
  }, []);

  const runFinalGrade = useCallback(
    async (rawAnswer: string, activeVersion: number) => {
      const trimmed = rawAnswer.trim();
      if (!question || !trimmed) return;
      actionAbortRef.current?.abort();
      const controller = new AbortController();
      actionAbortRef.current = controller;
      setGrading(true);
      setError(null);
      setSubmittedAnswer(rawAnswer);
      try {
        const elapsedSec = Math.round(
          (Date.now() - questionStartedAtRef.current) / 1000
        );
        const res = await fetch("/api/practice/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            japanesePrompt: question.japanesePrompt,
            tone: question.tone,
            targetWords: question.targetWords,
            targetPattern: question.targetPattern,
            targetGrammar: question.targetGrammar ?? null,
            userAnswer: trimmed,
            durationSec: elapsedSec > 0 ? elapsedSec : undefined,
            assistedWordIds: hideTargets
              ? Array.from(assistedWordIdsRef.current)
              : [],
          }),
          signal: controller.signal,
        });
        const data = await res.json();
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          questionVersionRef.current !== activeVersion
        ) {
          return;
        }
        if (!res.ok) throw new Error(data.error || "添削に失敗しました");
        setGradingResult(data.result);
        onGraded(data.stats);
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError") ||
          !mountedRef.current ||
          questionVersionRef.current !== activeVersion
        ) {
          return;
        }
        setError(err instanceof Error ? err.message : "添削に失敗しました");
      } finally {
        if (
          !controller.signal.aborted &&
          mountedRef.current &&
          questionVersionRef.current === activeVersion
        ) {
          setGrading(false);
        }
      }
    },
    [question, onGraded]
  );

  const submitAnswer = useCallback(
    async (rawAnswer: string) => {
      const trimmed = rawAnswer.trim();
      if (!question || !trimmed || grading || probing) return;
      const activeVersion = questionVersionRef.current;

      if (!socraticMode) {
        await runFinalGrade(rawAnswer, activeVersion);
        return;
      }

      setProbing(true);
      setError(null);
      setSubmittedAnswer(rawAnswer);

      const nextRound = socraticRounds.length + 1;
      const history: SocraticPracticeRequest["history"] =
        socraticRounds.flatMap((r) => [
          { role: "user" as const, content: r.userDraft },
          { role: "tutor" as const, content: r.probeQuestion },
        ]);

      const payload: SocraticPracticeRequest = {
        japanesePrompt: question.japanesePrompt,
        sceneContext: question.sceneContext,
        targetWords: question.targetWords,
        targetPattern: question.targetPattern,
        userAnswer: trimmed,
        history,
        round: nextRound,
      };

      actionAbortRef.current?.abort();
      const controller = new AbortController();
      actionAbortRef.current = controller;

      try {
        const res = await fetch("/api/practice/socratic", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const data = await res.json();
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          questionVersionRef.current !== activeVersion
        ) {
          return;
        }
        if (!res.ok) {
          throw new Error(data.error || "ソクラテス添削に失敗しました");
        }

        const socraticRes = data as SocraticPracticeResponse;
        if (socraticRes.readyForFinalGrade) {
          setProbing(false);
          await runFinalGrade(rawAnswer, activeVersion);
          return;
        }

        setSocraticRounds((prev) => [
          ...prev,
          {
            round: nextRound,
            userDraft: trimmed,
            focusPoint: socraticRes.focusPoint,
            briefVerdict: socraticRes.briefVerdict,
            probeQuestion: socraticRes.probeQuestion,
          },
        ]);
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError") ||
          !mountedRef.current ||
          questionVersionRef.current !== activeVersion
        ) {
          return;
        }
        setError(
          err instanceof Error ? err.message : "ソクラテス添削に失敗しました"
        );
      } finally {
        if (
          !controller.signal.aborted &&
          mountedRef.current &&
          questionVersionRef.current === activeVersion
        ) {
          setProbing(false);
        }
      }
    },
    [question, grading, probing, socraticMode, socraticRounds, runFinalGrade]
  );

  const handleProceedToFinalGrade = useCallback(() => {
    if (!question || grading || probing) return;
    const candidate = latestDraftRef.current.trim()
      ? latestDraftRef.current
      : submittedAnswer;
    if (!candidate.trim()) return;
    void runFinalGrade(candidate, questionVersionRef.current);
  }, [question, grading, probing, submittedAnswer, runFinalGrade]);

  const startRetry = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setRetryMode(true);
    setRetrySessionId((s) => s + 1);
    setCheckedRetryAnswer("");
    setRetryChecked(false);
  }, []);

  const exitRetry = useCallback(() => {
    setRetryMode(false);
    setRetryChecked(false);
  }, []);

  const handleCheckRetry = useCallback((answer: string) => {
    setCheckedRetryAnswer(answer);
    setRetryChecked(true);
  }, []);

  const handleToggleMeanings = useCallback(() => {
    setShowMeanings((v) => !v);
  }, []);

  const hasNonPerfect = useMemo(
    () =>
      gradingResult
        ? gradingResult.wordEvaluations.some((e) => e.rating !== "◎") ||
          (gradingResult.patternEvaluation !== null &&
            gradingResult.patternEvaluation.rating !== "◎")
        : false,
    [gradingResult]
  );

  return (
    <div className="space-y-5">
      {/* Compact Single-Row Editorial Control Bar */}
      <section className="ed-group px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* Compact Hierarchical Deck Picker Popover */}
          {availableDecks.length > 0 ? (
            <DeckPickerPopover
              availableDecks={availableDecks}
              selectedDecks={selectedDecks}
              onChangeDecks={handleChangeDecks}
            />
          ) : (
            <button
              type="button"
              onClick={onGoToSettings}
              className="px-3 py-1 rounded-[12px] bg-[#55563f] text-white text-[12px] font-medium cursor-pointer"
            >
              Ankiデッキを設定
            </button>
          )}

          {/* Word Count */}
          <div className="flex items-center gap-1.5">
            <span className="font-display text-[12px] font-semibold text-[#7c7d6b]">
              Words
            </span>
            <div className="inline-flex border border-[#c9cbb6] rounded-[11px] overflow-hidden bg-white">
              {[2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => handleWordCountChange(n)}
                  className={`px-2 py-0.5 text-[12px] font-medium border-r last:border-r-0 border-[#c9cbb6] transition-colors tabular-nums cursor-pointer ${
                    wordCount === n
                      ? "bg-[#55563f] text-white"
                      : "text-[#7c7d6b] hover:bg-[#faf6d8] hover:text-[#323325]"
                  }`}
                >
                  {n}語
                </button>
              ))}
            </div>
          </div>

          {/* Tone */}
          <div className="flex items-center gap-1.5">
            <span className="font-display text-[12px] font-semibold text-[#7c7d6b]">
              Tone
            </span>
            <select
              value={tone}
              onChange={(e) =>
                handleToneChange(e.target.value as PracticeTone)
              }
              className="rounded-[11px] bg-white border border-[#c9cbb6] hover:border-[#55563f] px-2.5 py-0.5 text-[12px] font-medium text-[#323325] focus:outline-none focus:border-[#55563f] cursor-pointer"
            >
              {TONE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Pattern Switch */}
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-medium text-[#323325]">
              構文
              <span className="text-[11px] text-[#7c7d6b] ml-0.5 tabular-nums">
                ({totalPatterns})
              </span>
            </span>
            <EditorialSwitch
              checked={includePattern}
              onChange={handleIncludePatternChange}
              label="構文を含める"
            />
          </div>

          {/* Recall Mode Switch */}
          <div
            className="flex items-center gap-1.5"
            title="出題時に単語・構文を伏せて、日本語から自力で思い出す想起トレーニングを行います"
          >
            <span className="text-[12px] font-medium text-[#323325]">
              想起モード
            </span>
            <EditorialSwitch
              checked={hideTargets}
              onChange={handleHideTargetsChange}
              label="想起モード"
            />
          </div>

          {/* Socratic Grading Switch */}
          <div
            className="flex items-center gap-1.5"
            title="すぐ答えを出さず、問いかけで自力の推敲を促すソクラテス添削モード"
          >
            <span className="text-[12px] font-medium text-[#323325]">
              ソクラテス添削
            </span>
            <EditorialSwitch
              checked={socraticMode}
              onChange={handleSocraticModeChange}
              label="ソクラテス添削"
            />
          </div>
        </div>

        {/* Right: Prefetch status + Generate button */}
        <div className="flex items-center gap-3 ml-auto shrink-0">
          {question && (
            <div className="hidden sm:flex items-center gap-1.5 text-[11.5px] text-[#7c7d6b] tabular-nums">
              {prefetching ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin text-[#55563f]" />
                  <span>先読み中 ({queue.length}/{PREFETCH_TARGET})</span>
                </>
              ) : (
                <>
                  <Zap className="w-3 h-3 text-[#55563f]" />
                  <span>先読み済: {queue.length}問</span>
                </>
              )}
            </div>
          )}

          <MotionButton
            onClick={nextOrGenerateQuestion}
            disabled={generating || totalWordsCount === 0 || !apiKeyConfigured}
            icon={
              generating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : undefined
            }
            iconPosition="start"
            className="gap-1.5 px-5 py-2 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13px] font-bold shrink-0"
          >
            {generating
              ? "出題を作成中..."
              : question
              ? queue.length > 0
                ? "次の問題へ（即表示）"
                : "別の問題を出題"
              : "問題を出題する"}
          </MotionButton>
        </div>
      </section>

      {error && (
        <div className="flex items-start gap-2.5 bg-[#f9ecec] border border-[#e2bcbc] border-l-[3px] border-l-[#9b2c2c] px-4 py-3 text-[13px] text-[#9b2c2c]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Workspace: Wide 2-Column Layout during Socratic dialogue or when graded, spacious single broadsheet initially */}
      {question && (
        <div
          className={
            gradingResult || socraticRounds.length > 0
              ? "grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
              : "space-y-5"
          }
        >
          {/* Left Column (or Full Width before grading): Prompt, Targets & Writing Canvas */}
          <article
            className={`ed-card overflow-hidden ${
              gradingResult
                ? "lg:col-span-5"
                : socraticRounds.length > 0
                  ? "lg:col-span-7"
                  : ""
            }`}
          >
            {/* Direction 5 Olive Geometric Orbital Banner */}
            <OrbitalBanner />

            <div className="p-6 sm:p-8 space-y-6">
              <QuestionPromptSection
                key={questionVersion}
                question={question}
                showMeanings={showMeanings}
                hideTargets={hideTargets}
                hasGradingResult={Boolean(gradingResult)}
                onToggleMeanings={handleToggleMeanings}
                onWordsAssisted={(ids) => {
                  for (const id of ids) assistedWordIdsRef.current.add(id);
                }}
              />

              {/* Composition Input OR Retry Mode Input (typing state isolated to prevent sibling re-renders) */}
              {!retryMode ? (
                <CompositionEditor
                  key={questionVersion}
                  initialValue={submittedAnswer}
                  grading={grading}
                  probing={probing}
                  hasGradingResult={Boolean(gradingResult)}
                  socraticMode={socraticMode}
                  socraticRoundCount={socraticRounds.length}
                  onDraftChange={handleDraftChange}
                  onSubmit={submitAnswer}
                />
              ) : (
                <RetryEditor
                  key={retrySessionId}
                  retryChecked={retryChecked}
                  onBack={exitRetry}
                  onCheck={handleCheckRetry}
                  onLiveChangeChecked={setCheckedRetryAnswer}
                />
              )}
            </div>
          </article>

          {/* Right Column: Socratic Tutor Dialogue (while probing before final grade) */}
          {!gradingResult && socraticRounds.length > 0 && (
            <SocraticDialoguePanel
              rounds={socraticRounds}
              probing={probing}
              grading={grading}
              onProceedToFinalGrade={handleProceedToFinalGrade}
            />
          )}

          {/* Right Column: Editorial Review (or Masked Retry View) */}
          {gradingResult && (
            <EditorialReviewPanel
              gradingResult={gradingResult}
              submittedAnswer={submittedAnswer}
              retryMode={retryMode}
              retryChecked={retryChecked}
              checkedRetryAnswer={checkedRetryAnswer}
              hasNonPerfect={hasNonPerfect}
              generating={generating}
              queueLength={queue.length}
              onStartRetry={startRetry}
              onNextQuestion={nextOrGenerateQuestion}
            />
          )}
        </div>
      )}

      {!question && !generating && (
        <div className="ed-card py-16 px-6 flex flex-col items-center justify-center text-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/otya-logo-square.png"
            alt="Otya English"
            decoding="async"
            className="w-28 h-auto brightness-105 contrast-106 mix-blend-multiply opacity-95"
          />
          <p className="text-[15px] text-[#55563f] max-w-md leading-relaxed">
            上の「問題を出題する」を押すと、Ankiの単語と構文ストックから今日の英作文トレーニングが始まります。
          </p>
        </div>
      )}
    </div>
  );
}

export default memo(PracticeTab);
