"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
} from "lucide-react";
import type { ReaderArticleMeta } from "@/lib/readerTypes";
import type {
  DiscussSession,
  DiscussSessionSummary,
  DiscussTurn,
  SubskillProgress,
} from "@/lib/socraticTypes";
import SpeakButton from "./SpeakButton";
import VoiceInputButton from "./VoiceInputButton";

export interface TargetWordSeed {
  expression: string;
  meaning: string;
}

interface DiscussWorkspaceProps {
  initialArticleFile?: string | null;
  initialTargetWords?: TargetWordSeed[];
  initialRequestNonce?: number;
  isActive?: boolean;
  apiKeyConfigured?: boolean;
  onOpenSettings?: () => void;
}

const PHASE_META: Record<
  DiscussSession["phase"],
  { label: string; en: string; badgeClass: string }
> = {
  diagnostic: {
    label: "診断",
    en: "Diagnostic",
    badgeClass: "bg-[#f4f0e9] text-[#55563f] border-[#c9cbb6]",
  },
  drill: {
    label: "深掘り",
    en: "Drill",
    badgeClass: "bg-[#faf6d8] text-[#323325] border-[#c9cbb6]",
  },
  review: {
    label: "抜き打ち復習",
    en: "Review",
    badgeClass: "bg-[#f3eba8]/80 text-[#323325] border-[#55563f]/40",
  },
  synthesis: {
    label: "総仕上げ",
    en: "Synthesis",
    badgeClass: "bg-[#55563f]/10 text-[#323325] border-[#55563f]/40",
  },
  completed: {
    label: "修了",
    en: "Completed",
    badgeClass: "bg-[#e4f6ee] text-[#008658] border-[#b4e2cf]",
  },
};

function computeAverageLevel(subskills: SubskillProgress[]): number {
  if (!subskills || subskills.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < subskills.length; i++) {
    total += subskills[i].level;
  }
  return Math.round((total / subskills.length) * 10) / 10;
}

function summarizeSession(session: DiscussSession): DiscussSessionSummary {
  return {
    id: session.id,
    articleFile: session.articleFile,
    articleTitle: session.articleTitle,
    phase: session.phase,
    avgLevel: computeAverageLevel(session.subskills),
    turnCount: session.turns.length,
    updatedAt: session.updatedAt,
  };
}

const EMPTY_TARGET_WORDS: TargetWordSeed[] = [];
const EMPTY_USED_WORDS: string[] = [];

function normalizeWord(w: string): string {
  return w.trim().toLowerCase();
}

/* ---------- Memoized Left Column: Article & Session Rail ---------- */

interface MergedArticleItem {
  file: string;
  title: string;
  source: string;
  date: string;
  category: string;
  summary: DiscussSessionSummary | null;
}

interface DiscussArticleRailProps {
  items: MergedArticleItem[];
  filter: "all" | "active";
  selectedFile: string | null;
  loadingList: boolean;
  onFilterChange: (next: "all" | "active") => void;
  onRefresh: () => void;
  onSelectArticle: (file: string) => void;
}

const DiscussArticleRail = memo(function DiscussArticleRail({
  items,
  filter,
  selectedFile,
  loadingList,
  onFilterChange,
  onRefresh,
  onSelectArticle,
}: DiscussArticleRailProps) {
  const activeCount = useMemo(
    () => items.reduce((acc, it) => acc + (it.summary ? 1 : 0), 0),
    [items]
  );

  const visibleItems = useMemo(() => {
    if (filter === "active") return items.filter((it) => it.summary !== null);
    return items;
  }, [items, filter]);

  return (
    <aside className="lg:sticky lg:top-[82px] space-y-3.5">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#c9cbb6]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onFilterChange("all")}
            className={`px-3 py-1.5 rounded-[14px] text-[12.5px] transition-colors cursor-pointer ${
              filter === "all"
                ? "bg-[#f3eba8] text-[#323325] font-bold"
                : "text-[#7c7d6b] hover:text-[#323325]"
            }`}
          >
            すべて
          </button>
          <button
            type="button"
            onClick={() => onFilterChange("active")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[14px] text-[12.5px] transition-colors cursor-pointer ${
              filter === "active"
                ? "bg-[#f3eba8] text-[#323325] font-bold"
                : "text-[#7c7d6b] hover:text-[#323325]"
            }`}
          >
            <span>議論中</span>
            {activeCount > 0 && (
              <span className="text-[11px] tabular-nums opacity-80">
                {activeCount}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loadingList}
          className="w-8 h-8 rounded-[11px] bg-white hover:bg-[#faf6d8] border border-[#c9cbb6] grid place-items-center text-[#55563f] transition-colors cursor-pointer disabled:opacity-45"
          title="記事とセッション一覧を更新"
          aria-label="更新"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loadingList ? "animate-spin" : ""}`}
          />
        </button>
      </div>

      <div className="space-y-2 max-h-[calc(100vh-195px)] overflow-y-auto pr-1">
        {visibleItems.map((item) => {
          const isSelected = selectedFile === item.file;
          const summary = item.summary;
          const phaseMeta = summary ? PHASE_META[summary.phase] : null;
          return (
            <button
              key={item.file}
              type="button"
              onClick={() => onSelectArticle(item.file)}
              className={`w-full text-left p-3.5 rounded-[14px] border transition-all cursor-pointer ${
                isSelected
                  ? "bg-white border-[#c9cbb6] shadow-[0_6px_18px_rgba(85,86,63,0.06)]"
                  : "border-transparent hover:bg-white/65"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#7c7d6b] mb-1">
                <span className="truncate">{item.source || "Article"}</span>
                <span className="shrink-0 tabular-nums">{item.date}</span>
              </div>

              <div className="font-editorial text-[14px] leading-[1.42] text-[#323325] mb-2">
                {item.title}
              </div>

              {summary ? (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold tabular-nums ${
                      summary.phase === "completed"
                        ? "bg-[#e4f6ee] text-[#008658] border border-[#b4e2cf]"
                        : "bg-[#55563f] text-[#f3eba8]"
                    }`}
                  >
                    Lv {summary.avgLevel.toFixed(1)}/5
                  </span>
                  <span className="text-[#7c7d6b] truncate">
                    {phaseMeta?.label} · {summary.turnCount}T
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[11px] text-[#969787]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#c9cbb6]" />
                  <span>未開始</span>
                  {item.category && (
                    <span className="ml-auto px-2 py-0.5 rounded-full bg-[#f4f0e9] text-[10px] text-[#7c7d6b] truncate max-w-[115px]">
                      {item.category}
                    </span>
                  )}
                </div>
              )}
            </button>
          );
        })}

        {visibleItems.length === 0 && !loadingList && (
          <div className="p-4 text-[12.5px] text-[#7c7d6b] text-center">
            {filter === "active"
              ? "進行中のディスカッションはまだありません"
              : "記事がありません。English Reader で記事を取得してください。"}
          </div>
        )}
      </div>
    </aside>
  );
});

/* ---------- Memoized Center Column: Message Thread & Isolated Composer ---------- */

interface DiscussMessageItemProps {
  turn: DiscussTurn;
  isLatestTutor: boolean;
}

const DiscussMessageItem = memo(function DiscussMessageItem({
  turn,
  isLatestTutor,
}: DiscussMessageItemProps) {
  if (turn.role === "tutor") {
    const turnPhase = turn.phase ? PHASE_META[turn.phase] : null;
    return (
      <div className="border-l-[3px] border-l-[#55563f] pl-4 sm:pl-5 py-1 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#55563f]">
              Socratic Tutor
            </span>
            {turnPhase && (
              <span className="px-2 py-0.5 rounded-full bg-[#f4f0e9] border border-[#c9cbb6]/80 text-[10.5px] font-bold text-[#7c7d6b]">
                {turnPhase.label}
              </span>
            )}
          </div>
          <SpeakButton text={turn.content} label="音声" />
        </div>

        <p className="font-editorial text-[18.5px] sm:text-[19.5px] leading-[1.74] text-[#323325] whitespace-pre-wrap">
          {turn.content}
        </p>

        {turn.coachingNote && (
          <details
            open={isLatestTutor}
            className="group rounded-[11px] bg-[#f4f0e9]/85 border border-[#c9cbb6]/60 px-3 py-2 text-[12.5px] text-[#55563f]"
          >
            <summary className="list-none flex items-center gap-1.5 text-[11.5px] font-bold text-[#7c7d6b] cursor-pointer select-none">
              <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
              <span>コーチングメモ</span>
            </summary>
            <p className="mt-1.5 leading-[1.6] text-[#323325]">
              {turn.coachingNote}
            </p>
          </details>
        )}
      </div>
    );
  }

  return (
    <div className="ml-4 sm:ml-10 bg-[#f4f0e9] border border-[#c9cbb6]/80 rounded-[16px] px-5 py-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#7c7d6b]">
          Your Response
        </span>
      </div>

      <p className="font-editorial text-[18px] leading-[1.7] text-[#323325] whitespace-pre-wrap">
        {turn.content}
      </p>

      {turn.usedWords && turn.usedWords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {turn.usedWords.map((word) => (
            <span
              key={word}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#faf6d8] border border-[#c9cbb6] text-[11.5px] font-bold text-[#323325]"
            >
              <Check className="w-3 h-3 text-[#55563f]" />
              {word}
            </span>
          ))}
        </div>
      )}
    </div>
  );
});

interface DiscussMessageListProps {
  turns: DiscussTurn[];
  phase: DiscussSession["phase"];
  sending: boolean;
}

const DiscussMessageList = memo(function DiscussMessageList({
  turns,
  phase,
  sending,
}: DiscussMessageListProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const prevLenRef = useRef(0);

  const latestTutorIndex = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].role === "tutor") return i;
    }
    return -1;
  }, [turns]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const isInitialOrReset = prevLenRef.current === 0 || turns.length < prevLenRef.current;
    prevLenRef.current = turns.length;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: isInitialOrReset ? "auto" : "smooth",
    });
  }, [turns.length, sending]);

  return (
    <div
      ref={listRef}
      className="px-6 sm:px-8 py-6 space-y-6 max-h-[58vh] min-h-[340px] overflow-y-auto"
    >
      {turns.map((turn, idx) => (
        <DiscussMessageItem
          key={turn.id || `${turn.role}-${idx}`}
          turn={turn}
          isLatestTutor={idx === latestTutorIndex}
        />
      ))}

      {sending && (
        <div className="border-l-[3px] border-l-[#c9cbb6] pl-4 sm:pl-5 py-2 flex items-center gap-2 text-[13px] text-[#7c7d6b]">
          <Loader2 className="w-4 h-4 animate-spin text-[#55563f]" />
          <span>応答を評価し、次の問いを組み立てています…</span>
        </div>
      )}

      {phase === "completed" && !sending && (
        <div className="rounded-[16px] bg-[#e4f6ee]/75 border border-[#b4e2cf] px-5 py-4 text-[13.5px] text-[#008658] space-y-1">
          <div className="font-bold">
            全サブスキルが到達基準（Lv 4 以上）に達しました。
          </div>
          <p className="text-[12.5px] text-[#323325]">
            さらに深掘りして返信を続けることも、左の一覧から別の記事へ進むこともできます。
          </p>
        </div>
      )}
    </div>
  );
});

interface ReplyComposerProps {
  languageMode: "en" | "mix";
  sending: boolean;
  disabled?: boolean;
  onSubmit: (text: string) => Promise<boolean>;
}

const ReplyComposer = memo(function ReplyComposer({
  languageMode,
  sending,
  disabled,
  onSubmit,
}: ReplyComposerProps) {
  const [draft, setDraft] = useState("");
  const draftRef = useRef("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const handleSend = useCallback(async () => {
    const trimmed = draftRef.current.trim();
    if (!trimmed || sending || disabled) return;
    const ok = await onSubmit(trimmed);
    if (ok) {
      draftRef.current = "";
      setDraft("");
      textareaRef.current?.focus();
    }
  }, [sending, disabled, onSubmit]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void handleSend();
      }
    },
    [handleSend]
  );

  return (
    <div className="border-t border-[#c9cbb6] bg-[#f4f0e9]/55 px-6 sm:px-8 py-4 space-y-2.5">
      <textarea
        ref={textareaRef}
        value={draft}
        onChange={(e) => {
          const val = e.target.value;
          draftRef.current = val;
          setDraft(val);
        }}
        onKeyDown={handleKeyDown}
        disabled={sending || disabled}
        rows={3}
        placeholder={
          languageMode === "en"
            ? "Write your reasoning in English… (⌘+Enter to submit)"
            : "英語・日本語ミックスで自分の考えを書いてください… (⌘+Enter で送信)"
        }
        className="w-full font-editorial text-[18px] leading-[1.65] bg-white border border-[#c9cbb6] focus:border-[#55563f] focus:outline-none rounded-[14px] px-4 py-3 text-[#323325] placeholder:text-[#969787] resize-y disabled:opacity-60"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <VoiceInputButton
            language={languageMode === "en" ? "en" : "mixed"}
            disabled={sending || disabled}
            onTranscript={(spoken) => {
              const prev = draftRef.current;
              const next = prev.trim()
                ? `${prev.replace(/\s+$/, "")} ${spoken}`
                : spoken;
              draftRef.current = next;
              setDraft(next);
              textareaRef.current?.focus();
            }}
          />
          <span className="text-[11.5px] text-[#7c7d6b]">
            ⌘ + Enter で送信 · 完璧な文より自分の論理と根拠を端的に
          </span>
        </div>
        <button
          type="button"
          onClick={handleSend}
          disabled={sending || disabled || draft.trim().length === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13px] font-bold transition-colors cursor-pointer disabled:opacity-45"
        >
          {sending ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          {sending ? "送信中…" : "回答を送信"}
        </button>
      </div>
    </div>
  );
});

/* ---------- Memoized Right Column: 0–5 Skill Map & Target Vocabulary ---------- */

interface SubskillRowProps {
  skill: SubskillProgress;
}

const SEGMENTS = [1, 2, 3, 4, 5] as const;

const SubskillRow = memo(function SubskillRow({ skill }: SubskillRowProps) {
  const filledCount = Math.max(0, Math.min(5, Math.round(skill.level)));
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-bold text-[#323325] leading-snug">
          {skill.name}
        </span>
        <span className="text-[12px] font-bold tabular-nums text-[#55563f] shrink-0">
          Lv {skill.level} / 5
        </span>
      </div>

      <div
        className="grid grid-cols-5 gap-1.5"
        role="progressbar"
        aria-label={skill.name}
        aria-valuemin={0}
        aria-valuemax={5}
        aria-valuenow={skill.level}
      >
        {SEGMENTS.map((step) => (
          <div
            key={step}
            className={`h-2 rounded-full transition-colors ${
              step <= filledCount ? "bg-[#55563f]" : "bg-[#e5e1d6]"
            }`}
          />
        ))}
      </div>

      <div className="flex items-start justify-between gap-2">
        <p className="text-[11.5px] leading-[1.55] text-[#7c7d6b]">
          {skill.description}
        </p>
        {skill.verifiedCount > 0 && (
          <span className="text-[10.5px] text-[#969787] tabular-nums shrink-0">
            検証 {skill.verifiedCount}
          </span>
        )}
      </div>
    </div>
  );
});

interface SkillMapCardProps {
  subskills: SubskillProgress[] | null;
}

const SkillMapCard = memo(function SkillMapCard({
  subskills,
}: SkillMapCardProps) {
  const avgLevel = useMemo(
    () => (subskills ? computeAverageLevel(subskills) : 0),
    [subskills]
  );

  return (
    <section className="ed-group p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <strong className="text-[14px] font-bold text-[#323325]">
            スキルマップ
          </strong>
          <div className="text-[11px] text-[#7c7d6b]">
            0–5 Mastery Rubric
          </div>
        </div>
        {subskills && subskills.length > 0 && (
          <span className="px-2.5 py-0.5 rounded-full bg-[#f4f0e9] border border-[#c9cbb6] text-[12px] font-bold tabular-nums text-[#55563f]">
            Avg {avgLevel.toFixed(1)} / 5
          </span>
        )}
      </div>

      {subskills && subskills.length > 0 ? (
        <div className="space-y-4">
          {subskills.map((skill) => (
            <SubskillRow key={skill.id} skill={skill} />
          ))}
        </div>
      ) : (
        <div className="bg-[#f4f0e9] rounded-[13px] p-3.5 text-[12.5px] leading-[1.7] text-[#55563f] space-y-1.5">
          <p className="font-bold text-[#323325]">Jane Street 式 0〜5 段階評価</p>
          <p>・Lv 0–1：未検証 / 曖昧な把握</p>
          <p>・Lv 2–3：自分の言葉で因果・前提を説明</p>
          <p>・Lv 4–5：反論・応用・抜き打ち復習でも盤石</p>
        </div>
      )}
    </section>
  );
});

interface TargetVocabCardProps {
  targetWords: TargetWordSeed[];
  usedWords: string[];
}

const TargetVocabCard = memo(function TargetVocabCard({
  targetWords,
  usedWords,
}: TargetVocabCardProps) {
  const usedSet = useMemo(() => {
    const s = new Set<string>();
    for (let i = 0; i < usedWords.length; i++) {
      s.add(normalizeWord(usedWords[i]));
    }
    return s;
  }, [usedWords]);

  const deployedCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < targetWords.length; i++) {
      if (usedSet.has(normalizeWord(targetWords[i].expression))) count++;
    }
    return count;
  }, [targetWords, usedSet]);

  return (
    <section className="ed-group p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <strong className="text-[14px] font-bold text-[#323325]">
          ターゲット語彙
        </strong>
        <span className="px-2.5 py-0.5 rounded-full bg-[#f4f0e9] text-[12px] font-bold tabular-nums text-[#55563f]">
          {deployedCount} / {targetWords.length}
        </span>
      </div>

      {targetWords.length > 0 ? (
        <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-0.5">
          {targetWords.map((word) => {
            const isUsed = usedSet.has(normalizeWord(word.expression));
            return (
              <div
                key={word.expression}
                className={`flex items-start gap-2.5 px-3 py-2 rounded-[11px] border text-[13px] transition-colors ${
                  isUsed
                    ? "bg-[#faf6d8]/80 border-[#c9cbb6]"
                    : "bg-[#f4f0e9] border-transparent"
                }`}
              >
                <span
                  className={`mt-0.5 w-4 h-4 rounded-full grid place-items-center shrink-0 ${
                    isUsed
                      ? "bg-[#55563f] text-[#f3eba8]"
                      : "border border-[#c9cbb6] bg-white"
                  }`}
                  aria-label={isUsed ? "使用済み" : "未使用"}
                >
                  {isUsed && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-editorial font-bold text-[#323325] leading-snug">
                    {word.expression}
                  </div>
                  {word.meaning && (
                    <div className="text-[11.5px] text-[#7c7d6b] leading-snug mt-0.5">
                      {word.meaning}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-[12.5px] leading-[1.65] text-[#7c7d6b]">
          English Reader で保存した単語がここに表示され、議論の中で使うと自動で{" "}
          <span className="font-bold text-[#55563f]">✓</span> が付きます。
        </div>
      )}
    </section>
  );
});

/* ---------- Main Workspace ---------- */

function DiscussWorkspace({
  initialArticleFile = null,
  initialTargetWords,
  initialRequestNonce,
  isActive = true,
  apiKeyConfigured = true,
  onOpenSettings,
}: DiscussWorkspaceProps) {
  const [articles, setArticles] = useState<ReaderArticleMeta[]>([]);
  const [sessions, setSessions] = useState<DiscussSessionSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [filter, setFilter] = useState<"all" | "active">("all");

  const [selectedFile, setSelectedFile] = useState<string | null>(
    initialArticleFile
  );
  const [session, setSession] = useState<DiscussSession | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [languageMode, setLanguageMode] = useState<"en" | "mix">("en");
  const [error, setError] = useState<string | null>(null);

  const sessionAbortRef = useRef<AbortController | null>(null);
  const mutationAbortRef = useRef<AbortController | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const wasActiveRef = useRef(false);
  const hasLoadedListRef = useRef(false);
  const lastListLoadedAtRef = useRef(0);
  const lastConsumedNonceRef = useRef<number | undefined>(undefined);

  // Refs for referentially stable callbacks (keeps ReplyComposer & rails memoized)
  const selectedFileRef = useRef(selectedFile);
  const sessionRef = useRef(session);
  const startingRef = useRef(starting);
  const sendingRef = useRef(sending);
  const resettingRef = useRef(resetting);
  const languageModeRef = useRef(languageMode);
  const initialArticleFileRef = useRef(initialArticleFile);
  const initialTargetWordsRef = useRef(initialTargetWords);

  useEffect(() => {
    selectedFileRef.current = selectedFile;
    sessionRef.current = session;
    startingRef.current = starting;
    sendingRef.current = sending;
    resettingRef.current = resetting;
    languageModeRef.current = languageMode;
    initialArticleFileRef.current = initialArticleFile;
    initialTargetWordsRef.current = initialTargetWords;
  }, [
    selectedFile,
    session,
    starting,
    sending,
    resetting,
    languageMode,
    initialArticleFile,
    initialTargetWords,
  ]);

  const loadList = useCallback(async (options?: { silent?: boolean }) => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    if (!options?.silent) {
      setLoadingList(true);
    }
    try {
      const [artRes, sesRes] = await Promise.all([
        fetch("/api/reader/articles", { signal: controller.signal }),
        fetch("/api/discuss", { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      if (artRes.ok) {
        const data = await artRes.json();
        setArticles(data.articles || []);
      }
      if (sesRes.ok) {
        const data = await sesRes.json();
        setSessions(data.sessions || []);
      }
      hasLoadedListRef.current = true;
      lastListLoadedAtRef.current = Date.now();
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
    } finally {
      if (!controller.signal.aborted && !options?.silent) {
        setLoadingList(false);
      }
    }
  }, []);

  const handleManualRefresh = useCallback(() => {
    void loadList({ silent: false });
  }, [loadList]);

  const loadSessionForFile = useCallback(
    async (file: string, options?: { showAllFilter?: boolean }) => {
      sessionAbortRef.current?.abort();
      mutationAbortRef.current?.abort();
      mutationAbortRef.current = null;
      const controller = new AbortController();
      sessionAbortRef.current = controller;
      if (options?.showAllFilter) {
        setFilter("all");
      }
      selectedFileRef.current = file;
      startingRef.current = false;
      sendingRef.current = false;
      setSelectedFile(file);
      setStarting(false);
      setSending(false);
      setError(null);
      setLoadingSession(true);
      try {
        const res = await fetch(
          `/api/discuss?file=${encodeURIComponent(file)}`,
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "セッションの読み込みに失敗しました");
        }
        const data = await res.json();
        if (controller.signal.aborted) return;
        const loaded: DiscussSession | null = data.session || null;
        sessionRef.current = loaded;
        setSession(loaded);
        if (loaded) {
          languageModeRef.current = loaded.languageMode;
          setLanguageMode(loaded.languageMode);
        }
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return;
        sessionRef.current = null;
        setSession(null);
        setError(
          e instanceof Error ? e.message : "セッションの読み込みに失敗しました"
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoadingSession(false);
        }
      }
    },
    []
  );

  // Load articles & sessions on first activation; refresh quietly on return when stale; abort when hidden
  useEffect(() => {
    if (isActive && !wasActiveRef.current) {
      wasActiveRef.current = true;
      if (!hasLoadedListRef.current) {
        void loadList({ silent: false });
      } else if (Date.now() - lastListLoadedAtRef.current > 2500) {
        void loadList({ silent: true });
      }
    } else if (!isActive) {
      wasActiveRef.current = false;
      listAbortRef.current?.abort();
    }
  }, [isActive, loadList]);

  useEffect(() => {
    return () => {
      sessionAbortRef.current?.abort();
      mutationAbortRef.current?.abort();
      listAbortRef.current?.abort();
    };
  }, []);

  // Handle direct handoff from English Reader ("この記事で議論する")
  useEffect(() => {
    if (!initialArticleFile) return;
    if (
      initialRequestNonce !== undefined &&
      lastConsumedNonceRef.current === initialRequestNonce
    ) {
      return;
    }
    lastConsumedNonceRef.current = initialRequestNonce;
    lastListLoadedAtRef.current = 0;
    void loadSessionForFile(initialArticleFile, { showAllFilter: true });
  }, [initialArticleFile, initialRequestNonce, loadSessionForFile]);

  const mergedItems = useMemo<MergedArticleItem[]>(() => {
    const summaryByFile = new Map<string, DiscussSessionSummary>();
    for (let i = 0; i < sessions.length; i++) {
      summaryByFile.set(sessions[i].articleFile, sessions[i]);
    }

    const seen = new Set<string>();
    const list: MergedArticleItem[] = [];

    for (let i = 0; i < articles.length; i++) {
      const a = articles[i];
      seen.add(a.file);
      list.push({
        file: a.file,
        title: a.title,
        source: a.source,
        date: a.collected || a.published || "",
        category: a.category,
        summary: summaryByFile.get(a.file) ?? null,
      });
    }

    // Include any saved sessions whose article file is no longer in the Reader folder
    for (let i = 0; i < sessions.length; i++) {
      const s = sessions[i];
      if (!seen.has(s.articleFile)) {
        list.push({
          file: s.articleFile,
          title: s.articleTitle,
          source: "Saved Session",
          date: s.updatedAt ? s.updatedAt.slice(0, 10) : "",
          category: "",
          summary: s,
        });
      }
    }

    return list;
  }, [articles, sessions]);

  const selectedArticleMeta = useMemo(() => {
    if (!selectedFile) return null;
    return mergedItems.find((it) => it.file === selectedFile) ?? null;
  }, [mergedItems, selectedFile]);

  const upsertSessionSummary = useCallback((nextSession: DiscussSession) => {
    const summary = summarizeSession(nextSession);
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.articleFile === summary.articleFile);
      if (idx === -1) return [summary, ...prev];
      const next = prev.slice();
      next[idx] = summary;
      return next;
    });
  }, []);

  const handleStartSession = useCallback(
    async (mode: "en" | "mix") => {
      const file = selectedFileRef.current;
      if (!file || startingRef.current) return;
      mutationAbortRef.current?.abort();
      const controller = new AbortController();
      mutationAbortRef.current = controller;
      startingRef.current = true;
      setStarting(true);
      setError(null);
      languageModeRef.current = mode;
      setLanguageMode(mode);
      try {
        const initWords = initialTargetWordsRef.current;
        const targetWords =
          file === initialArticleFileRef.current &&
          initWords &&
          initWords.length > 0
            ? initWords
            : undefined;
        const res = await fetch("/api/discuss", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            file,
            languageMode: mode,
            ...(targetWords ? { targetWords } : {}),
          }),
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error(data.error || "ディスカッションの開始に失敗しました");
        }
        const created: DiscussSession = data.session;
        sessionRef.current = created;
        languageModeRef.current = created.languageMode;
        setSession(created);
        setLanguageMode(created.languageMode);
        upsertSessionSummary(created);
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return;
        setError(
          e instanceof Error
            ? e.message
            : "ディスカッションの開始に失敗しました"
        );
      } finally {
        if (!controller.signal.aborted) {
          startingRef.current = false;
          setStarting(false);
        }
      }
    },
    [upsertSessionSummary]
  );

  const handleSendReply = useCallback(
    async (userMessage: string): Promise<boolean> => {
      const currentSession = sessionRef.current;
      if (!currentSession || sendingRef.current) return false;
      mutationAbortRef.current?.abort();
      const controller = new AbortController();
      mutationAbortRef.current = controller;
      sendingRef.current = true;
      setSending(true);
      setError(null);
      try {
        const res = await fetch("/api/discuss", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: currentSession.id,
            userMessage,
            languageMode: languageModeRef.current,
          }),
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return false;
        if (!res.ok) {
          throw new Error(data.error || "回答の送信に失敗しました");
        }
        const updated: DiscussSession = data.session;
        sessionRef.current = updated;
        languageModeRef.current = updated.languageMode;
        setSession(updated);
        setLanguageMode(updated.languageMode);
        upsertSessionSummary(updated);
        return true;
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return false;
        setError(
          e instanceof Error ? e.message : "回答の送信に失敗しました"
        );
        return false;
      } finally {
        if (!controller.signal.aborted) {
          sendingRef.current = false;
          setSending(false);
        }
      }
    },
    [upsertSessionSummary]
  );

  const handleResetSession = useCallback(async () => {
    const currentSession = sessionRef.current;
    if (!currentSession || resettingRef.current) return;
    if (
      !confirm(
        "このディスカッション履歴とスキル記録をリセットしますか？（最初からやり直せます）"
      )
    ) {
      return;
    }
    resettingRef.current = true;
    setResetting(true);
    setError(null);
    const removedId = currentSession.id;
    const removedFile = currentSession.articleFile;
    try {
      const res = await fetch(
        `/api/discuss?sessionId=${encodeURIComponent(removedId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "リセットに失敗しました");
      }
      sessionRef.current = null;
      setSession(null);
      setSessions((prev) =>
        prev.filter((s) => s.id !== removedId && s.articleFile !== removedFile)
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "リセットに失敗しました");
    } finally {
      resettingRef.current = false;
      setResetting(false);
    }
  }, []);

  const rightTargetWords = useMemo<TargetWordSeed[]>(() => {
    if (session) return session.targetWords || EMPTY_TARGET_WORDS;
    if (
      selectedFile &&
      selectedFile === initialArticleFile &&
      initialTargetWords &&
      initialTargetWords.length > 0
    ) {
      return initialTargetWords;
    }
    return EMPTY_TARGET_WORDS;
  }, [session, selectedFile, initialArticleFile, initialTargetWords]);

  const rightUsedWords = useMemo(
    () => (session ? session.usedWords || EMPTY_USED_WORDS : EMPTY_USED_WORDS),
    [session]
  );

  const phaseMeta = session ? PHASE_META[session.phase] : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[256px_minmax(0,1fr)_320px] gap-6 items-start">
      {/* Left Column: Articles & Active Discussion Sessions */}
      <DiscussArticleRail
        items={mergedItems}
        filter={filter}
        selectedFile={selectedFile}
        loadingList={loadingList}
        onFilterChange={setFilter}
        onRefresh={handleManualRefresh}
        onSelectArticle={loadSessionForFile}
      />

      {/* Center Column: Socratic Discussion Canvas */}
      <main className="ed-card overflow-hidden min-h-[76vh] flex flex-col">
        {!selectedFile ? (
          <div className="flex-1 min-h-[68vh] flex flex-col items-center justify-center text-center gap-4 px-7 py-16">
            <div className="w-14 h-14 rounded-[18px] bg-[#f4f0e9] border border-[#c9cbb6] grid place-items-center text-[#55563f]">
              <MessageSquare className="w-6 h-6" />
            </div>
            <div className="space-y-2 max-w-md">
              <h1 className="font-display text-[34px] text-[#323325] leading-tight">
                Socratic Discussion
              </h1>
              <p className="text-[14.5px] text-[#323325] leading-relaxed">
                左の一覧から記事を選んで、ソクラテス式ディスカッションを始めましょう。
              </p>
              <p className="text-[13px] text-[#7c7d6b] leading-relaxed">
                記事の主張・前提・反論・応用を1問ずつ深掘りし、0〜5のスキルマップとターゲット語彙の定着度をリアルタイムに可視化します。
              </p>
            </div>
          </div>
        ) : loadingSession ? (
          <div className="flex-1 min-h-[68vh] flex items-center justify-center gap-2.5 text-[14px] text-[#55563f]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>セッションを読み込んでいます…</span>
          </div>
        ) : !session ? (
          /* Crisp Start Card for Selected Article */
          <div className="flex-1 flex flex-col">
            <div className="relative h-[86px] bg-[#55563f] overflow-hidden border-b border-[#c9cbb6]">
              <svg
                className="w-full h-full block"
                viewBox="0 0 900 86"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d="M0 42 Q 225 14, 450 42 T 900 42"
                  fill="none"
                  stroke="rgba(244,240,233,0.22)"
                  strokeWidth="1.5"
                />
                <path
                  d="M0 58 Q 225 78, 450 52 T 900 60"
                  fill="none"
                  stroke="rgba(243,235,168,0.48)"
                  strokeWidth="2"
                />
                <circle
                  cx="160"
                  cy="44"
                  r="28"
                  fill="none"
                  stroke="rgba(243,235,168,0.5)"
                  strokeWidth="1.4"
                />
              </svg>
              <span className="absolute bottom-2.5 right-4 text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#d5d4c5]">
                OTYA ENGLISH · SOCRATIC SEMINAR
              </span>
            </div>

            <div className="px-7 sm:px-10 py-8 space-y-6 max-w-[740px]">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#7c7d6b]">
                  <span className="w-2 h-2 rounded-[2px] bg-[#55563f]" />
                  <span>{selectedArticleMeta?.source || "Article"}</span>
                  {selectedArticleMeta?.date && (
                    <>
                      <span>·</span>
                      <span>{selectedArticleMeta.date}</span>
                    </>
                  )}
                </div>
                <h1 className="font-display text-[34px] sm:text-[40px] leading-[1.08] tracking-[-0.015em] text-[#323325]">
                  {selectedArticleMeta?.title || selectedFile}
                </h1>
              </div>

              <div className="bg-[#f4f0e9] rounded-[16px] border border-[#c9cbb6]/75 p-5 space-y-2 text-[13.5px] leading-[1.75] text-[#323325]">
                <div className="text-[11px] font-bold tracking-[0.06em] uppercase text-[#55563f]">
                  ディスカッションの進め方
                </div>
                <p>
                  記事から 4〜5
                  の思考サブスキルを抽出し、答えを先出しせず<strong>1ターン1問</strong>の対話で理解を検証します。
                </p>
                <p className="text-[#55563f] text-[13px]">
                  診断（Diagnostic）→ 深掘り（Drill）→ 抜き打ち復習（Review）→
                  総仕上げ（Synthesis）の順で Lv 5 を目指します。
                </p>
              </div>

              {rightTargetWords.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-bold text-[#7c7d6b]">
                    この記事のターゲット語彙（{rightTargetWords.length}語）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {rightTargetWords.map((w) => (
                      <span
                        key={w.expression}
                        className="px-2.5 py-1 rounded-full bg-[#f4f0e9] border border-[#c9cbb6] text-[12px] text-[#323325]"
                      >
                        <strong className="font-editorial">
                          {w.expression}
                        </strong>
                        {w.meaning ? ` — ${w.meaning}` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <div className="bg-[#fef2f2] border border-[#f5c6c2] rounded-[13px] px-4 py-3 text-[13px] text-[#a62b22] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {!apiKeyConfigured ? (
                <div className="bg-[#faf6d8] border border-[#aaaaaa] rounded-[14px] p-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#323325]">
                  <span>
                    ディスカッションを開始するには Gemini API
                    キーの設定が必要です。
                  </span>
                  {onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="px-3.5 py-1.5 rounded-[11px] bg-white border border-[#c9cbb6] text-[12px] font-bold cursor-pointer"
                    >
                      設定を開く
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => handleStartSession("en")}
                    disabled={starting}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[15px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {starting && languageMode === "en" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    {starting && languageMode === "en"
                      ? "スキルマップと最初の問いを生成中…"
                      : "英語で議論を始める"}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleStartSession("mix")}
                    disabled={starting}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[15px] bg-[#f4f0e9] hover:bg-[#ebe6dc] border border-[#c9cbb6] text-[#323325] text-[13.5px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {starting && languageMode === "mix" && (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    )}
                    {starting && languageMode === "mix"
                      ? "スキルマップと最初の問いを生成中…"
                      : "日英ミックスで始める"}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Active Socratic Session View */
          <>
            <header className="px-6 sm:px-8 py-4 border-b border-[#c9cbb6] bg-white space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-[11.5px] text-[#7c7d6b] truncate">
                    {session.articleSource || "Article"}
                  </span>
                  {phaseMeta && (
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-bold ${phaseMeta.badgeClass}`}
                    >
                      <span>{phaseMeta.label}</span>
                      <span className="opacity-75 font-normal">
                        {phaseMeta.en}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Language Mode Toggle */}
                  <div
                    role="group"
                    aria-label="言語モード"
                    className="inline-flex items-center bg-[#f4f0e9] p-0.5 rounded-[11px] border border-[#c9cbb6]"
                  >
                    <button
                      type="button"
                      onClick={() => setLanguageMode("en")}
                      className={`px-2.5 py-1 rounded-[8px] text-[11.5px] font-bold transition-colors cursor-pointer ${
                        languageMode === "en"
                          ? "bg-white text-[#323325] shadow-xs"
                          : "text-[#7c7d6b] hover:text-[#323325]"
                      }`}
                    >
                      英語
                    </button>
                    <button
                      type="button"
                      onClick={() => setLanguageMode("mix")}
                      className={`px-2.5 py-1 rounded-[8px] text-[11.5px] font-bold transition-colors cursor-pointer ${
                        languageMode === "mix"
                          ? "bg-white text-[#323325] shadow-xs"
                          : "text-[#7c7d6b] hover:text-[#323325]"
                      }`}
                    >
                      日英ミックス
                    </button>
                  </div>

                  {/* Reset Button */}
                  <button
                    type="button"
                    onClick={handleResetSession}
                    disabled={resetting || sending}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[11px] bg-white hover:bg-[#f4f0e9] border border-[#c9cbb6] text-[11.5px] font-bold text-[#7c7d6b] hover:text-[#323325] transition-colors cursor-pointer disabled:opacity-45"
                    title="この議論をリセット"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    リセット
                  </button>
                </div>
              </div>

              <h1 className="font-display text-[28px] sm:text-[32px] leading-[1.1] tracking-[-0.015em] text-[#323325]">
                {session.articleTitle}
              </h1>
            </header>

            {error && (
              <div className="mx-6 sm:mx-8 mt-4 bg-[#fef2f2] border border-[#f5c6c2] rounded-[12px] px-4 py-2.5 text-[12.5px] text-[#a62b22] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex-1">
              <DiscussMessageList
                turns={session.turns}
                phase={session.phase}
                sending={sending}
              />
            </div>

            <ReplyComposer
              key={session.id}
              languageMode={languageMode}
              sending={sending}
              disabled={!apiKeyConfigured}
              onSubmit={handleSendReply}
            />
          </>
        )}
      </main>

      {/* Right Column: Jane Street 0–5 Skill Map & Target Vocabulary */}
      <aside className="lg:sticky lg:top-[82px] space-y-4">
        <SkillMapCard subskills={session ? session.subskills : null} />
        <TargetVocabCard
          targetWords={rightTargetWords}
          usedWords={rightUsedWords}
        />
      </aside>
    </div>
  );
}

export default memo(DiscussWorkspace);
