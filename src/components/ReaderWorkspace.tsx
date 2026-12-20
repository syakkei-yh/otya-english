"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import {
  ARTICLE_PRESETS,
  type LookupWordCard,
  type ReaderArticleMeta,
  type ReaderSettings,
  type SentenceAnalysisCard,
} from "@/lib/readerTypes";
import { playSpeech, stopSpeech } from "@/lib/clientSpeech";
import SpeakButton from "./SpeakButton";
import {
  MotionTabs,
  MotionButton,
  MotionActionButton,
} from "./ui/MotionControls";

interface ReaderWorkspaceProps {
  readerSettings: ReaderSettings;
  onVocabSynced: () => void;
  onOpenSettings: () => void;
  onStartDiscussion?: (
    file: string,
    words: Array<{ expression: string; meaning: string }>
  ) => void;
}

interface ParsedToken {
  text: string;
  lower: string | null;
}

interface ParsedParagraph {
  kind: "heading" | "paragraph";
  cleanText: string;
  isQuote: boolean;
  key: string;
  tokens: ParsedToken[];
  wordSet: Set<string> | null;
  translatable: boolean;
}

interface FinishResultData {
  csv: string;
  csv_path: string;
  syncedVocab: { added: number; updated: number };
  articleFile?: string;
  articleTitle?: string;
  savedWords?: Array<{ expression: string; meaning: string }>;
  savedWordCards?: LookupWordCard[];
}

const WORD_SPLIT_RE = /([A-Za-z][A-Za-z’'-]*[A-Za-z]|[A-Za-z])/g;
const WORD_START_RE = /^[A-Za-z]/;
const HAS_ENGLISH_WORD_RE = /[A-Za-z]{3,}/;

function normKey(text: string) {
  const s = text.trim().replace(/\s+/g, " ");
  return `${s.slice(0, 120)}#${s.length}`;
}

function tokenizeParagraph(text: string): {
  tokens: ParsedToken[];
  wordSet: Set<string>;
} {
  const rawTokens = text.split(WORD_SPLIT_RE);
  const tokens: ParsedToken[] = [];
  const wordSet = new Set<string>();
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (!tok) continue;
    if (WORD_START_RE.test(tok)) {
      const lower = tok.toLowerCase();
      wordSet.add(lower);
      tokens.push({ text: tok, lower });
    } else {
      tokens.push({ text: tok, lower: null });
    }
  }
  return { tokens, wordSet };
}

function splitMarkdownSections(body: string): {
  summary: string;
  paragraphs: ParsedParagraph[];
} {
  const lines = body.split(/\r?\n/);
  let section = "body";
  const summaryLines: string[] = [];
  const bodyLines: string[] = [];

  for (const line of lines) {
    const m = line.match(/^##\s+(.+)$/);
    if (m) {
      const name = m[1].trim().toLowerCase();
      if (name.includes("summary") || name.includes("takeaway")) section = "summary";
      else if (name.includes("full article")) section = "body";
      else {
        section = "body";
        bodyLines.push(line);
      }
      continue;
    }
    if (section === "summary") summaryLines.push(line);
    else bodyLines.push(line);
  }

  const rawBody = bodyLines.join("\n").trim();
  const rawParagraphs = rawBody
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, " ").trim())
    .filter(Boolean);

  const paragraphs: ParsedParagraph[] = rawParagraphs.map((para) => {
    if (para.startsWith("## ") || para.startsWith("### ")) {
      return {
        kind: "heading",
        cleanText: para.replace(/^#{2,3}\s+/, ""),
        isQuote: false,
        key: "",
        tokens: [],
        wordSet: null,
        translatable: false,
      };
    }
    const isQuote = para.startsWith("> ");
    const cleanText = isQuote ? para.slice(2) : para;
    const { tokens, wordSet } = tokenizeParagraph(cleanText);
    return {
      kind: "paragraph",
      cleanText,
      isQuote,
      key: normKey(cleanText),
      tokens,
      wordSet,
      translatable: HAS_ENGLISH_WORD_RE.test(cleanText),
    };
  });

  return {
    summary: summaryLines.join("\n").trim(),
    paragraphs,
  };
}

function speakText(text: string) {
  void playSpeech(text, { rate: 0.98 });
}

/* ---------- Memoized Subcomponents ---------- */

const ArticleBanner = memo(function ArticleBanner() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0;
    let height = 0;
    let t = 0;
    let rafId: number | null = null;
    let lastFrameTime = 0;
    let isVisible = true;

    const draw = (time: number) => {
      if (width <= 0 || height <= 0) return;
      ctx.fillStyle = "#55563f";
      ctx.fillRect(0, 0, width, height);

      // Subtle vertical editorial grid
      ctx.strokeStyle = "rgba(213, 212, 197, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 36; x < width; x += 64) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      ctx.stroke();

      // Gently undulating organic ribbons in warm cream & gentle butter yellow
      const waves = [
        { y: height * 0.42, amp: 16, freq: 0.0055, speed: 0.42, color: "rgba(244, 240, 233, 0.22)", lw: 1.5 },
        { y: height * 0.58, amp: 20, freq: 0.0042, speed: -0.32, color: "rgba(243, 235, 168, 0.52)", lw: 2.1 },
        { y: height * 0.72, amp: 11, freq: 0.007, speed: 0.25, color: "rgba(221, 220, 214, 0.18)", lw: 1 },
      ];
      for (let idx = 0; idx < waves.length; idx++) {
        const w = waves[idx];
        ctx.beginPath();
        for (let x = 0; x <= width; x += 10) {
          const y = w.y + Math.sin(x * w.freq + time * w.speed + idx * 1.4) * w.amp;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = w.color;
        ctx.lineWidth = w.lw;
        ctx.stroke();
      }

      // Drifting orbital ring & soft accent circle
      const cx = width * 0.22 + Math.sin(time * 0.3) * 12;
      const cy = height * 0.5 + Math.cos(time * 0.25) * 6;
      ctx.beginPath();
      ctx.arc(cx, cy, 40, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(243, 235, 168, 0.58)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx + 25, cy - 8, 15, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(243, 235, 168, 0.2)";
      ctx.fill();
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(t);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number) => {
      if (!isVisible || document.hidden) {
        rafId = null;
        return;
      }
      // Smooth 30fps cap (~33ms) keeps CPU usage negligible
      if (now - lastFrameTime >= 33) {
        const dt = lastFrameTime ? Math.min((now - lastFrameTime) / 1000, 0.1) : 0.033;
        lastFrameTime = now;
        t += dt * 0.9;
        draw(t);
      }
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (reducedMotion || !isVisible || document.hidden || rafId !== null) return;
      lastFrameTime = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
        if (isVisible) {
          resize();
          startLoop();
        } else {
          stopLoop();
        }
      },
      { threshold: 0.01 }
    );
    io.observe(container);

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    startLoop();

    return () => {
      stopLoop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative h-[120px] bg-[#55563f] overflow-hidden border-b border-[#c9cbb6]"
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block"
        aria-hidden="true"
      />
      <span className="absolute bottom-2.5 right-4 text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#d5d4c5] pointer-events-none">
        OTYA ENGLISH · DAILY READING
      </span>
    </div>
  );
});

interface ArticleRailProps {
  articles: ReaderArticleMeta[];
  filter: "unread" | "all" | "read";
  currentFile: string | null;
  onFilterChange: (f: "unread" | "all" | "read") => void;
  onOpenFetchModal: () => void;
  onOpenArticle: (file: string) => void;
}

const ArticleRail = memo(function ArticleRail({
  articles,
  filter,
  currentFile,
  onFilterChange,
  onOpenFetchModal,
  onOpenArticle,
}: ArticleRailProps) {
  const filteredArticles = useMemo(() => {
    return articles.filter((a) => {
      if (filter === "all") return true;
      return filter === "read" ? a.status === "read" : a.status !== "read";
    });
  }, [articles, filter]);

  return (
    <aside className="lg:sticky lg:top-[82px] space-y-3.5">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#c9cbb6]">
        <MotionTabs<"unread" | "all" | "read">
          aria-label="記事フィルタ"
          size="sm"
          value={filter}
          onValueChange={onFilterChange}
          highlightClassName="bg-[#f3eba8] border border-[#aaaaaa]/65 rounded-[9px]"
          activeTextClassName="text-[#323325]"
          inactiveTextClassName="text-[#55563f] hover:text-[#323325]"
          itemClassName="px-2.5 py-1 text-[11.5px] rounded-[9px]"
          className="bg-white/75 border border-[#c9cbb6] rounded-[12px]"
          options={[
            { value: "unread", label: "未読" },
            { value: "all", label: "すべて" },
            { value: "read", label: "既読" },
          ]}
        />
        <MotionButton
          onClick={onOpenFetchModal}
          icon={<Plus className="w-3.5 h-3.5" />}
          iconPosition="start"
          className="gap-1 px-3 py-1.5 rounded-[12px] bg-white/80 hover:bg-white border border-[#c9cbb6] hover:border-[#aaaaaa] text-[#323325] text-[11.5px] font-bold"
          title="新しい英語記事を取得"
        >
          取得
        </MotionButton>
      </div>

      <div className="space-y-2 max-h-[calc(100vh-190px)] overflow-y-auto pr-1">
        {filteredArticles.map((a) => {
          const active = currentFile === a.file;
          return (
            <button
              key={a.file}
              type="button"
              onClick={() => onOpenArticle(a.file)}
              className={`w-full text-left p-3.5 rounded-[14px] border transition-all cursor-pointer ${
                active
                  ? "bg-white border-[#c9cbb6] shadow-[0_6px_18px_rgba(85,86,63,0.06)]"
                  : "border-transparent hover:bg-white/65"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#7c7d6b] mb-1">
                <span className="truncate">{a.source}</span>
                <span className="shrink-0">{a.collected}</span>
              </div>
              <div className="font-editorial text-[14px] leading-[1.42] text-[#323325] mb-1.5">
                {a.title}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-[#969787]">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    a.status === "read" ? "bg-[#c9cbb6]" : "bg-[#55563f]"
                  }`}
                />
                <span>{a.status === "read" ? "既読" : "未読"}</span>
                {a.category && (
                  <span className="ml-auto px-2 py-0.5 rounded-full bg-[#f4f0e9] text-[10px] text-[#7c7d6b]">
                    {a.category}
                  </span>
                )}
              </div>
            </button>
          );
        })}
        {filteredArticles.length === 0 && (
          <div className="p-4 text-[12.5px] text-[#7c7d6b] text-center">
            該当する記事がありません
          </div>
        )}
      </div>
    </aside>
  );
});

interface ReaderParagraphProps {
  idx: number;
  para: ParsedParagraph;
  activeWord: string | null;
  savedSignature: string;
  isOpen: boolean;
  isCached: boolean;
  isLoading: boolean;
  translation: string | undefined;
  onToggleTranslation: (cleanText: string) => void;
}

const ReaderParagraph = memo(function ReaderParagraph({
  idx,
  para,
  activeWord,
  savedSignature,
  isOpen,
  isCached,
  isLoading,
  translation,
  onToggleTranslation,
}: ReaderParagraphProps) {
  const savedSet = useMemo(() => {
    if (!savedSignature) return null;
    return new Set(savedSignature.split("\0"));
  }, [savedSignature]);

  const handleToggle = useCallback(() => {
    onToggleTranslation(para.cleanText);
  }, [onToggleTranslation, para.cleanText]);

  if (para.kind === "heading") {
    return (
      <h2 className="font-display text-[28px] text-[#323325] pt-3 pb-1 border-b border-[#c9cbb6]">
        {para.cleanText}
      </h2>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-start gap-3">
        <p
          data-pidx={idx}
          style={{ fontSize: "var(--reader-font-size)", lineHeight: 1.88 }}
          className={`flex-1 font-editorial text-[#323325] ${
            para.isQuote
              ? "border-l-[3px] border-l-[#55563f] bg-[#f4f0e9] rounded-r-[12px] px-4 py-3 italic text-[#55563f]"
              : ""
          }`}
        >
          {para.tokens.map((tok, tidx) => {
            if (tok.lower === null) return tok.text;
            const isLooking = activeWord === tok.lower;
            const isSaved = savedSet !== null && savedSet.has(tok.lower);
            return (
              <span
                key={tidx}
                data-w=""
                className={`cursor-pointer transition-all duration-150 ${
                  isLooking
                    ? "otya-marker-active"
                    : isSaved
                    ? "otya-marker-saved"
                    : "otya-marker-hover"
                }`}
              >
                {tok.text}
              </span>
            );
          })}
        </p>
        <button
          type="button"
          onClick={handleToggle}
          disabled={isLoading}
          className={`mt-2 shrink-0 w-7 h-7 rounded-[9px] border text-[11px] font-bold grid place-items-center transition-colors cursor-pointer ${
            isOpen
              ? "bg-[#f3eba8] border-[#55563f] text-[#323325]"
              : isCached
              ? "bg-[#f4f0e9] border-[#55563f] text-[#323325]"
              : "bg-white border-[#c9cbb6] text-[#7c7d6b] hover:bg-[#f3eba8] hover:border-[#55563f] hover:text-[#323325]"
          }`}
          title="この段落を日本語訳"
        >
          {isLoading ? "…" : "訳"}
        </button>
      </div>

      {isOpen && translation && (
        <div className="bg-[#f4f0e9] rounded-[12px] px-4 py-3 text-[15px] leading-[1.8] text-[#323325]">
          {translation}
        </div>
      )}
    </div>
  );
});

interface ArticleParagraphListProps {
  paragraphs: ParsedParagraph[];
  fontSize: number;
  lookingWord: string | null;
  savedWordsList: string[];
  openTrKeys: Record<string, boolean>;
  translations: Record<string, string>;
  loadingTrKey: string | null;
  onToggleTranslation: (cleanText: string) => void;
  onWordClick: (word: string, paragraphText: string) => void;
}

const ArticleParagraphList = memo(function ArticleParagraphList({
  paragraphs,
  fontSize,
  lookingWord,
  savedWordsList,
  openTrKeys,
  translations,
  loadingTrKey,
  onToggleTranslation,
  onWordClick,
}: ArticleParagraphListProps) {
  const paragraphsRef = useRef(paragraphs);
  const onWordClickRef = useRef(onWordClick);

  useEffect(() => {
    paragraphsRef.current = paragraphs;
    onWordClickRef.current = onWordClick;
  }, [paragraphs, onWordClick]);

  // Single delegated click listener for all word spans in the article
  const handleContainerClick = useCallback((e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const wordEl = target?.closest?.("[data-w]") as HTMLElement | null;
    if (!wordEl) return;
    const selStr = (window.getSelection()?.toString() || "").trim();
    if (selStr && /\s/.test(selStr)) return;
    e.stopPropagation();
    const tok = wordEl.textContent || "";
    const pEl = wordEl.closest("[data-pidx]") as HTMLElement | null;
    const pidx = pEl ? Number(pEl.dataset.pidx) : -1;
    const para = paragraphsRef.current[pidx];
    if (tok && para) {
      onWordClickRef.current(tok, para.cleanText);
    }
  }, []);

  const containerStyle = useMemo(
    () => ({ "--reader-font-size": `${fontSize}px` }) as CSSProperties,
    [fontSize]
  );

  return (
    <div
      className="space-y-6"
      style={containerStyle}
      onClick={handleContainerClick}
    >
      {paragraphs.map((para, idx) => {
        if (para.kind === "heading") {
          return (
            <ReaderParagraph
              key={idx}
              idx={idx}
              para={para}
              activeWord={null}
              savedSignature=""
              isOpen={false}
              isCached={false}
              isLoading={false}
              translation={undefined}
              onToggleTranslation={onToggleTranslation}
            />
          );
        }

        const activeWord =
          lookingWord && para.wordSet?.has(lookingWord) ? lookingWord : null;

        let savedSignature = "";
        if (savedWordsList.length > 0 && para.wordSet) {
          const matched: string[] = [];
          for (let i = 0; i < savedWordsList.length; i++) {
            const w = savedWordsList[i];
            if (para.wordSet.has(w)) matched.push(w);
          }
          if (matched.length > 0) savedSignature = matched.join("\0");
        }

        const translation = translations[para.key];
        const isOpen = Boolean(openTrKeys[para.key]);
        const isCached = Boolean(translation);
        const isLoading = loadingTrKey === para.key;

        return (
          <ReaderParagraph
            key={idx}
            idx={idx}
            para={para}
            activeWord={activeWord}
            savedSignature={savedSignature}
            isOpen={isOpen}
            isCached={isCached}
            isLoading={isLoading}
            translation={isOpen ? translation : undefined}
            onToggleTranslation={onToggleTranslation}
          />
        );
      })}
    </div>
  );
});

interface LookupCardSectionProps {
  lookupLoading: string | null;
  lookupError: string | null;
  sentenceCard: { original: string; data: SentenceAnalysisCard } | null;
  lookupCard: LookupWordCard | null;
  isLookupSaved: boolean;
  onLookupWord: (word: string, sentence: string) => void;
  onAddWord: (card: LookupWordCard) => void;
}

const LookupCardSection = memo(function LookupCardSection({
  lookupLoading,
  lookupError,
  sentenceCard,
  lookupCard,
  isLookupSaved,
  onLookupWord,
  onAddWord,
}: LookupCardSectionProps) {
  return (
    <section className="otya-lime-card p-5 max-h-[54vh] overflow-y-auto">
      {lookupLoading ? (
        <div className="flex items-center gap-2 text-[13.5px] text-[#55563f] py-6">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>{lookupLoading}</span>
        </div>
      ) : lookupError ? (
        <div className="bg-[#fef2f2] border border-[#f5c6c2] rounded-[12px] p-3 text-[13px] text-[#a62b22]">
          {lookupError}
        </div>
      ) : sentenceCard ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-[0.06em] uppercase text-[#55563f]">
              Sentence Analysis
            </span>
            <button
              type="button"
              onClick={() => speakText(sentenceCard.original)}
              className="w-7 h-7 rounded-full bg-[#f3eba8] grid place-items-center text-[#323325] cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <h3 className="font-editorial text-[21px] font-bold text-[#323325]">
            和訳・構文分解
          </h3>
          <div className="bg-white/75 rounded-[12px] p-3 font-editorial text-[14px] text-[#323325]">
            {sentenceCard.original}
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#7c7d6b]">和訳</div>
            <p className="text-[13.5px] text-[#323325] leading-relaxed">
              {sentenceCard.data.translation}
            </p>
          </div>
          <div>
            <div className="text-[11px] font-bold text-[#7c7d6b]">
              スラッシュリーディング
            </div>
            <div className="bg-white/75 rounded-[10px] p-2.5 text-[13px] text-[#323325] leading-relaxed">
              {sentenceCard.data.slash_reading}
            </div>
          </div>
          {sentenceCard.data.structure?.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-[#7c7d6b]">構文ポイント</div>
              <ul className="list-disc pl-4 text-[13px] text-[#323325] space-y-1 mt-1">
                {sentenceCard.data.structure.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {sentenceCard.data.key_terms?.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-[#7c7d6b] mb-1">
                重要語（クリックで詳細）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sentenceCard.data.key_terms.map((t, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onLookupWord(t.term, sentenceCard.original)}
                    className="px-2.5 py-1 rounded-[10px] bg-white/80 hover:bg-[#f3eba8] border border-[#c9cbb6] text-[12px] text-[#323325] cursor-pointer"
                  >
                    <strong>{t.term}</strong>：{t.meaning}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : lookupCard ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-[0.06em] uppercase text-[#55563f]">
              AI Lookup
            </span>
            <span className="px-2.5 py-0.5 rounded-[10px] bg-[#f3eba8] border border-[#55563f]/25 text-[11.5px] font-bold text-[#323325]">
              {lookupCard.wordtype}
            </span>
          </div>

          <h3 className="font-editorial text-[28px] font-bold leading-tight text-[#323325]">
            {lookupCard.expression}
          </h3>

          <div className="inline-flex items-center gap-2 bg-white rounded-full pl-1.5 pr-3 py-1 border border-[#55563f]/15">
            <button
              type="button"
              onClick={() => speakText(lookupCard.expression)}
              className="w-6 h-6 rounded-full bg-[#f3eba8] grid place-items-center text-[#323325] cursor-pointer"
              title="発音を聞く"
            >
              <Volume2 className="w-3.5 h-3.5" />
            </button>
            <span className="text-[12px] text-[#55563f]">{lookupCard.ipa}</span>
          </div>

          <div>
            <div className="text-[11px] font-bold text-[#7c7d6b]">文脈での意味</div>
            <div className="text-[15px] font-bold text-[#323325]">
              {lookupCard.context_meaning}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-bold text-[#7c7d6b]">代表的な意味</div>
            <div className="text-[13.5px] text-[#323325]">{lookupCard.meaning}</div>
            {lookupCard.synonyms?.length > 0 && (
              <div className="text-[11.5px] text-[#7c7d6b] mt-0.5">
                類義語：{lookupCard.synonyms.join(" / ")}
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] font-bold text-[#7c7d6b]">コアイメージ</div>
            <div className="text-[13px] text-[#323325] leading-relaxed">
              {lookupCard.core_image}
            </div>
          </div>

          <div className="bg-white/75 rounded-[12px] p-3 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="font-editorial text-[13.5px] text-[#323325] leading-snug">
                {lookupCard.example_en}
              </div>
              <button
                type="button"
                onClick={() => speakText(lookupCard.example_en)}
                className="w-6 h-6 rounded-full bg-[#f3eba8] grid place-items-center text-[#323325] shrink-0 cursor-pointer"
              >
                <Volume2 className="w-3 h-3" />
              </button>
            </div>
            <div className="text-[12.5px] text-[#55563f]">{lookupCard.example_ja}</div>
          </div>

          <button
            type="button"
            onClick={() => onAddWord(lookupCard)}
            disabled={isLookupSaved}
            className={`w-full py-2.5 rounded-[16px] text-[13.5px] font-bold transition-colors cursor-pointer ${
              isLookupSaved
                ? "bg-[#55563f] text-[#f3eba8]"
                : "bg-white hover:bg-[#f3eba8] border border-[#aaaaaa] text-[#323325]"
            }`}
          >
            {isLookupSaved ? "✓ 単語帳に保存済み" : "＋ 単語帳に追加"}
          </button>
        </div>
      ) : (
        <div className="space-y-2.5 text-[#55563f]">
          <div className="text-[11px] font-bold tracking-[0.06em] uppercase">
            AI Lookup · 読み方ガイド
          </div>
          <div className="bg-white/65 rounded-[14px] p-3.5 text-[13px] leading-[1.8] space-y-1">
            <p>・本文の単語をクリックで意味・発音・コアイメージを表示</p>
            <p>・英文をドラッグ選択すると「和訳・構文分解」が可能</p>
            <p>・各段落末の「訳」で日本語訳を開閉（自動キャッシュ）</p>
            <p>・読了すると Active Vocab ＆ Anki CSV へ連携</p>
          </div>
        </div>
      )}
    </section>
  );
});

interface WordlistSectionProps {
  words: LookupWordCard[];
  hasCurrentFile: boolean;
  finishing: boolean;
  onSelectWord: (word: LookupWordCard) => void;
  onRemoveWord: (idx: number) => void;
  onFinish: () => void;
}

const WordlistSection = memo(function WordlistSection({
  words,
  hasCurrentFile,
  finishing,
  onSelectWord,
  onRemoveWord,
  onFinish,
}: WordlistSectionProps) {
  return (
    <section className="ed-group p-5 space-y-3">
      <div className="flex items-center justify-between">
        <strong className="text-[14px] font-bold text-[#323325]">単語帳</strong>
        <span className="px-2.5 py-0.5 rounded-full bg-[#f4f0e9] text-[12px] font-bold text-[#55563f]">
          {words.length} 語
        </span>
      </div>

      <div className="space-y-1.5 max-h-[190px] overflow-y-auto">
        {words.map((w, idx) => (
          <div
            key={`${w.expression}-${idx}`}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-[11px] bg-[#f4f0e9] hover:bg-[#ebe6dc] text-[13px]"
          >
            <button
              type="button"
              onClick={() => onSelectWord(w)}
              className="flex items-baseline gap-2 min-w-0 flex-1 text-left cursor-pointer"
            >
              <span className="font-editorial font-bold text-[#323325] shrink-0">
                {w.expression}
              </span>
              <span className="text-[12px] text-[#7c7d6b] truncate">
                {w.meaning}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onRemoveWord(idx)}
              className="text-[#969787] hover:text-[#323325] px-1 cursor-pointer"
              aria-label="削除"
            >
              ×
            </button>
          </div>
        ))}
        {words.length === 0 && (
          <div className="text-[12.5px] text-[#7c7d6b] py-2">
            保存した語句はまだありません
          </div>
        )}
      </div>

      <MotionActionButton
        onAction={onFinish}
        disabled={!hasCurrentFile || finishing}
        pendingLabel="書き出し中"
        successLabel="読了・反映済み"
        errorLabel="Finish — 読了・単語帳へ反映"
        resetAfter={2200}
        icon={<Download className="w-4 h-4" />}
        className="w-full py-3 px-4 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13px] font-bold"
      >
        Finish — 読了・単語帳へ反映
      </MotionActionButton>
    </section>
  );
});

interface FetchArticleModalProps {
  readerSettings: ReaderSettings;
  onClose: () => void;
  onFetched: (file?: string) => Promise<void>;
}

const FetchArticleModal = memo(function FetchArticleModal({
  readerSettings,
  onClose,
  onFetched,
}: FetchArticleModalProps) {
  const [fetchTargetId, setFetchTargetId] = useState("auto");
  const [fetchCustomUrl, setFetchCustomUrl] = useState("");
  const [fetchingArticle, setFetchingArticle] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const handleFetchArticle = async () => {
    setFetchingArticle(true);
    setFetchError(null);
    try {
      const res = await fetch("/api/reader/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetId: fetchTargetId,
          customUrl: fetchCustomUrl.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "記事の取得に失敗しました");
      onClose();
      await onFetched(data.file);
    } catch (e) {
      setFetchError(e instanceof Error ? e.message : "記事の取得に失敗しました");
    } finally {
      setFetchingArticle(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#323325]/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[540px] bg-white border border-[#c9cbb6] rounded-[22px] p-6 space-y-4 shadow-[0_20px_50px_rgba(50,51,37,0.22)]">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-[26px] text-[#323325]">
            新しい英語記事を取得
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#7c7d6b] hover:text-[#323325] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="text-[12px] font-bold text-[#323325]">
            取得するジャンル・カスタムソース
          </label>
          <select
            value={fetchTargetId}
            onChange={(e) => setFetchTargetId(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13.5px] text-[#323325]"
          >
            <option value="auto">おまかせ（設定中のジャンル・RSSから自動選定）</option>
            <optgroup label="プリセットジャンル">
              {ARTICLE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            {readerSettings.customSources.length > 0 && (
              <optgroup label="マイ・カスタムソース">
                {readerSettings.customSources.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.type.toUpperCase()}] {c.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-[12px] font-bold text-[#323325]">
            または特定の英語記事URLを直接取り込む（任意）
          </label>
          <input
            type="url"
            value={fetchCustomUrl}
            onChange={(e) => setFetchCustomUrl(e.target.value)}
            placeholder="https://... （空欄なら上のジャンルから自動取得）"
            className="w-full px-3.5 py-2.5 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13.5px] text-[#323325] focus:bg-white focus:outline-none focus:border-[#55563f]"
          />
        </div>

        {fetchError && (
          <div className="bg-[#fef2f2] border border-[#f5c6c2] rounded-[12px] p-3 text-[12.5px] text-[#a62b22]">
            {fetchError}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-[14px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13px] font-bold text-[#55563f] cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleFetchArticle}
            disabled={fetchingArticle}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13px] font-bold cursor-pointer disabled:opacity-50"
          >
            {fetchingArticle && <Loader2 className="w-4 h-4 animate-spin" />}
            {fetchingArticle ? "記事を取得中…" : "記事を取得して開く"}
          </button>
        </div>
      </div>
    </div>
  );
});

interface FinishResultModalProps {
  finishResult: FinishResultData;
  defaultDeckName: string;
  hasAzureSpeech: boolean;
  defaultVoiceName: string;
  onClose: () => void;
  onStartDiscussion?: () => void;
}

const FinishResultModal = memo(function FinishResultModal({
  finishResult,
  defaultDeckName,
  hasAzureSpeech,
  defaultVoiceName,
  onClose,
  onStartDiscussion,
}: FinishResultModalProps) {
  const [copiedCsv, setCopiedCsv] = useState(false);
  const [deckName, setDeckName] = useState(defaultDeckName || "Otya English");
  const [availableDecks, setAvailableDecks] = useState<string[]>([]);
  const [loadingDecks, setLoadingDecks] = useState(false);
  const [includeWordAudio, setIncludeWordAudio] = useState(true);
  const [includeExampleAudio, setIncludeExampleAudio] = useState(true);
  const [voiceName, setVoiceName] = useState(
    hasAzureSpeech
      ? defaultVoiceName || "en-US-AvaMultilingualNeural"
      : "Kore"
  );
  const [importingAnki, setImportingAnki] = useState(false);
  const [ankiError, setAnkiError] = useState<string | null>(null);
  const [ankiResult, setAnkiResult] = useState<{
    importedCount: number;
    skippedDuplicateCount: number;
    audioAttachedCount: number;
    deckName: string;
    audioEngine?: string;
  } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cards = finishResult.savedWordCards ?? [];

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (cards.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/anki/inspect");
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && Array.isArray(data.decks)) {
          setAvailableDecks(data.decks as string[]);
        }
      } catch {
        // Silent fail on modal open if Anki isn't running yet
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cards.length]);

  const handleFetchDecks = async () => {
    setLoadingDecks(true);
    setAnkiError(null);
    try {
      const res = await fetch("/api/anki/inspect");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Anki のデッキ一覧を取得できませんでした。");
      const decks = Array.isArray(data.decks) ? (data.decks as string[]) : [];
      setAvailableDecks(decks);
    } catch (e) {
      setAnkiError(
        e instanceof Error
          ? e.message
          : "AnkiConnect に接続できませんでした。Anki を起動してから再試行してください。"
      );
    } finally {
      setLoadingDecks(false);
    }
  };

  const handleImportToAnki = async () => {
    if (cards.length === 0) return;
    setImportingAnki(true);
    setAnkiError(null);
    try {
      const res = await fetch("/api/reader/anki-export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          words: cards,
          deckName: deckName.trim() || "Otya English",
          articleTitle: finishResult.articleTitle,
          includeWordAudio,
          includeExampleAudio,
          voiceName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Anki デッキへの追加に失敗しました。");
      }
      setAnkiResult({
        importedCount: Number(data.importedCount) || 0,
        skippedDuplicateCount: Number(data.skippedDuplicateCount) || 0,
        audioAttachedCount: Number(data.audioAttachedCount) || 0,
        deckName: String(data.deckName || deckName.trim() || "Otya English"),
        audioEngine: typeof data.audioEngine === "string" ? data.audioEngine : undefined,
      });
    } catch (e) {
      setAnkiError(
        e instanceof Error ? e.message : "Anki デッキへの追加に失敗しました。"
      );
    } finally {
      setImportingAnki(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#323325]/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[600px] max-h-[90vh] overflow-y-auto bg-white border border-[#c9cbb6] rounded-[22px] p-6 space-y-4 shadow-[0_20px_50px_rgba(50,51,37,0.22)]">
        <h3 className="font-display text-[26px] text-[#323325]">読了しました！</h3>

        <div className="bg-[#f4f0e9] rounded-[14px] p-4 text-[13px] text-[#323325] space-y-1.5">
          {finishResult.syncedVocab.added + finishResult.syncedVocab.updated > 0 && (
            <p className="font-bold text-[#008658]">
              ✓ Active Vocab（「Otya Reader」デッキ）に{" "}
              {finishResult.syncedVocab.added}語を追加しました（すぐ英作文練習に使えます）
            </p>
          )}
          {finishResult.csv_path && (
            <p className="text-[12px] text-[#55563f] break-all">
              Anki用CSV保存先：<code>{finishResult.csv_path}</code>
            </p>
          )}
        </div>

        {cards.length > 0 && (
          <div className="bg-[#f8f9f1] border border-[#c9cbb6] rounded-[16px] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[10.5px] font-bold tracking-[0.08em] uppercase text-[#7c7d6b]">
                  ANKICONNECT AUTO-IMPORT
                </div>
                <div className="text-[14px] font-bold text-[#323325]">
                  Anki デッキに自動で直接追加（{cards.length}語）
                </div>
              </div>
              <button
                type="button"
                onClick={handleFetchDecks}
                disabled={loadingDecks || importingAnki}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[11px] bg-white hover:bg-[#f4f0e9] border border-[#c9cbb6] text-[12px] font-bold text-[#323325] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDecks ? "animate-spin" : ""}`} />
                デッキ取得
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={deckName}
                onChange={(e) => setDeckName(e.target.value)}
                disabled={importingAnki}
                placeholder="追加先デッキ名（例: Otya English）"
                className="flex-1 min-w-[200px] px-3 py-2 rounded-[11px] bg-white border border-[#c9cbb6] text-[13px] text-[#323325] focus:outline-none focus:border-[#55563f]"
              />
              {availableDecks.length > 0 && (
                <select
                  value={availableDecks.includes(deckName) ? deckName : ""}
                  onChange={(e) => {
                    if (e.target.value) setDeckName(e.target.value);
                  }}
                  disabled={importingAnki}
                  className="px-3 py-2 rounded-[11px] bg-white border border-[#c9cbb6] text-[12.5px] text-[#323325] max-w-[210px]"
                >
                  <option value="">他のデッキから選ぶ…</option>
                  {availableDecks.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-[#323325]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeWordAudio}
                  onChange={(e) => setIncludeWordAudio(e.target.checked)}
                  disabled={importingAnki}
                  className="accent-[#008658]"
                />
                単語のAI音声を添付
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeExampleAudio}
                  onChange={(e) => setIncludeExampleAudio(e.target.checked)}
                  disabled={importingAnki}
                  className="accent-[#008658]"
                />
                例文のAI音声を添付
              </label>
              {(includeWordAudio || includeExampleAudio) && (
                <select
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  disabled={importingAnki}
                  aria-label="AI音声の声質"
                  className="px-2.5 py-1 rounded-[9px] bg-white border border-[#c9cbb6] text-[12px] text-[#323325]"
                >
                  {hasAzureSpeech ? (
                    <>
                      <option value="en-US-AvaMultilingualNeural">
                        Azure: Ava（自然・米女性・おすすめ）
                      </option>
                      <option value="en-US-AndrewMultilingualNeural">
                        Azure: Andrew（自然・米男性・おすすめ）
                      </option>
                      <option value="en-US-AriaNeural">
                        Azure: Aria（クリア・米女性）
                      </option>
                      <option value="en-GB-SoniaNeural">
                        Azure: Sonia（英女性）
                      </option>
                      <option value="en-GB-RyanNeural">
                        Azure: Ryan（英男性）
                      </option>
                    </>
                  ) : (
                    <>
                      <option value="Kore">Gemini: Kore（クリア・女性）</option>
                      <option value="Puck">Gemini: Puck（自然・男性）</option>
                      <option value="Aoede">Gemini: Aoede（落ち着き・女性）</option>
                      <option value="Charon">Gemini: Charon（低音・男性）</option>
                    </>
                  )}
                </select>
              )}
            </div>

            {ankiResult && (
              <div className="bg-[#eaf7f0] border border-[#a9dbc0] rounded-[12px] p-3 text-[12.5px] text-[#0b5d3e] font-bold">
                ✓ Anki デッキ「{ankiResult.deckName}」に {ankiResult.importedCount}語を追加しました
                {ankiResult.audioAttachedCount > 0 &&
                  `（${
                    ankiResult.audioEngine === "azure"
                      ? "Azure Neural高音質音声"
                      : ankiResult.audioEngine === "gemini"
                        ? "Gemini AI高音質音声"
                        : "音声"
                  }添付: ${ankiResult.audioAttachedCount}語）`}
                {ankiResult.skippedDuplicateCount > 0 &&
                  `・重複スキップ: ${ankiResult.skippedDuplicateCount}語`}
              </div>
            )}

            {ankiError && (
              <div className="bg-[#fef2f2] border border-[#f5c6c2] rounded-[12px] p-3 text-[12.5px] text-[#a62b22]">
                {ankiError}
              </div>
            )}

            <button
              type="button"
              onClick={handleImportToAnki}
              disabled={importingAnki || !!ankiResult}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[13px] bg-[#008658] hover:bg-[#006d47] text-white text-[13px] font-bold transition-colors cursor-pointer disabled:opacity-55"
            >
              {importingAnki ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  音声生成・Anki へ追加中…
                </>
              ) : ankiResult ? (
                <>
                  <Check className="w-4 h-4" />
                  Anki デッキへ追加済み
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  Anki デッキに自動追加（{cards.length}語）
                </>
              )}
            </button>
          </div>
        )}

        {finishResult.csv && (
          <details className="text-[12.5px] text-[#55563f]">
            <summary className="cursor-pointer font-bold select-none">
              手動インポート用 CSV テキストを表示
            </summary>
            <textarea
              readOnly
              value={finishResult.csv}
              rows={4}
              className="w-full mt-2 p-3 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] font-mono text-[11.5px] text-[#323325]"
            />
          </details>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {finishResult.csv && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(finishResult.csv);
                setCopiedCsv(true);
                if (timerRef.current) clearTimeout(timerRef.current);
                timerRef.current = setTimeout(() => setCopiedCsv(false), 1500);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13px] font-bold text-[#323325] cursor-pointer"
            >
              {copiedCsv ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copiedCsv ? "コピー済み" : "CSVをコピー"}
            </button>
          )}
          {onStartDiscussion && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartDiscussion();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] bg-[#55563f] hover:bg-[#323325] text-[#f3eba8] text-[13px] font-bold transition-colors cursor-pointer"
            >
              <MessageSquare className="w-4 h-4" />
              この記事で議論する
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13px] font-bold cursor-pointer"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
});

/* ---------- Main Workspace ---------- */

function ReaderWorkspace({
  readerSettings,
  onVocabSynced,
  onOpenSettings,
  onStartDiscussion,
}: ReaderWorkspaceProps) {
  const [articles, setArticles] = useState<ReaderArticleMeta[]>([]);
  const [filter, setFilter] = useState<"unread" | "all" | "read">("unread");
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const [currentMeta, setCurrentMeta] = useState<ReaderArticleMeta | null>(null);
  const [currentBody, setCurrentBody] = useState("");
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [openTrKeys, setOpenTrKeys] = useState<Record<string, boolean>>({});
  const [loadingTrKey, setLoadingTrKey] = useState<string | null>(null);
  const [preloadingAll, setPreloadingAll] = useState(false);

  const [words, setWords] = useState<LookupWordCard[]>([]);
  const [lookingWord, setLookingWord] = useState<string | null>(null);
  const [lookupCard, setLookupCard] = useState<LookupWordCard | null>(null);
  const [sentenceCard, setSentenceCard] = useState<{
    original: string;
    data: SentenceAnalysisCard;
  } | null>(null);
  const [lookupLoading, setLookupLoading] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const lookupCacheRef = useRef<Record<string, LookupWordCard>>({});
  const sentenceCacheRef = useRef<Record<string, SentenceAnalysisCard>>({});

  const [fontSize, setFontSize] = useState<number>(20.5);
  const [selState, setSelState] = useState<{ text: string; context: string } | null>(null);

  const [showFetchModal, setShowFetchModal] = useState(false);
  const [finishResult, setFinishResult] = useState<FinishResultData | null>(null);
  const [finishing, setFinishing] = useState(false);

  const readerRef = useRef<HTMLDivElement | null>(null);
  const selRafRef = useRef<number | null>(null);
  const articleAbortRef = useRef<AbortController | null>(null);
  const lookupAbortRef = useRef<AbortController | null>(null);

  // Refs for keeping memoized callbacks stable across state transitions
  const currentFileRef = useRef(currentFile);
  const currentMetaRef = useRef(currentMeta);
  const openTrKeysRef = useRef(openTrKeys);
  const translationsRef = useRef(translations);
  const wordsRef = useRef(words);
  const articleOpenedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    articleOpenedAtRef.current = Date.now();
  }, [currentFile]);

  useEffect(() => {
    currentFileRef.current = currentFile;
    currentMetaRef.current = currentMeta;
    openTrKeysRef.current = openTrKeys;
    translationsRef.current = translations;
    wordsRef.current = words;
  }, [currentFile, currentMeta, openTrKeys, translations, words]);

  useEffect(() => {
    const saved = parseFloat(localStorage.getItem("otya:readerFontSize") || "20.5");
    if (!Number.isNaN(saved) && saved >= 16 && saved <= 28 && saved !== 20.5) {
      queueMicrotask(() => setFontSize(saved));
    }
  }, []);

  useEffect(() => {
    return () => {
      if (selRafRef.current !== null) cancelAnimationFrame(selRafRef.current);
      articleAbortRef.current?.abort();
      lookupAbortRef.current?.abort();
      stopSpeech();
    };
  }, []);

  const stepFontSize = useCallback((delta: number) => {
    setFontSize((prev) => {
      const clamped = Math.min(28, Math.max(16, Math.round((prev + delta) * 2) / 2));
      if (clamped !== prev) {
        localStorage.setItem("otya:readerFontSize", String(clamped));
      }
      return clamped;
    });
  }, []);

  const loadArticles = useCallback(async () => {
    const res = await fetch("/api/reader/articles");
    if (res.ok) {
      const data = await res.json();
      setArticles(data.articles || []);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/reader/articles")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setArticles(data.articles || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const openArticle = useCallback(async (file: string) => {
    setSelState((prev) => (prev === null ? prev : null));
    articleAbortRef.current?.abort();
    const controller = new AbortController();
    articleAbortRef.current = controller;

    try {
      const res = await fetch(`/api/reader/article?file=${encodeURIComponent(file)}`, {
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = await res.json();
      if (controller.signal.aborted) return;
      setCurrentFile(file);
      setCurrentMeta(data.meta);
      setCurrentBody(data.body || "");
      setTranslations(data.translations || {});
      setOpenTrKeys({});
      setWords(data.draft_words || []);
      if (readerRef.current) readerRef.current.scrollTop = 0;
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
    }
  }, []);

  const parsed = useMemo(() => splitMarkdownSections(currentBody), [currentBody]);

  const savedWordsList = useMemo(() => {
    if (words.length === 0) return [];
    const set = new Set<string>();
    for (const w of words) {
      set.add(w.expression.toLowerCase());
      if (w._query) set.add(w._query.toLowerCase());
    }
    return Array.from(set);
  }, [words]);

  const savedExpressionSet = useMemo(() => {
    const set = new Set<string>();
    for (const w of words) {
      set.add(w.expression.toLowerCase());
    }
    return set;
  }, [words]);

  const isLookupSaved = useMemo(() => {
    if (!lookupCard) return false;
    return savedExpressionSet.has(lookupCard.expression.toLowerCase());
  }, [lookupCard, savedExpressionSet]);

  const persistDraft = useCallback(
    async (file: string, nextWords: LookupWordCard[]) => {
      await fetch("/api/reader/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file, words: nextWords }),
      }).catch(() => {});
    },
    []
  );

  const handleLookupWord = useCallback(async (word: string, sentence: string) => {
    const clean = word.replace(/[’']s$/i, "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    setLookingWord((prev) => (prev === key ? prev : key));
    setSentenceCard(null);
    setLookupError(null);

    if (lookupCacheRef.current[key]) {
      lookupAbortRef.current?.abort();
      setLookupLoading(null);
      setLookupCard(lookupCacheRef.current[key]);
      return;
    }

    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;

    setLookupLoading(`「${clean}」を調べています…`);
    try {
      const res = await fetch("/api/reader/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          word: clean,
          sentence,
          title: currentMetaRef.current?.title || "",
        }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) throw new Error(data.error || "検索に失敗しました");
      data._query = clean;
      data._sentence = sentence;
      lookupCacheRef.current[key] = data;
      setLookupCard(data);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      setLookupError(e instanceof Error ? e.message : "検索エラー");
    } finally {
      if (!controller.signal.aborted) {
        setLookupLoading(null);
      }
    }
  }, []);

  const handleAnalyzeSentence = useCallback(async (text: string, context: string) => {
    setSelState(null);
    setLookupCard(null);
    setLookupError(null);

    const cacheKey = `${currentFileRef.current || ""}\0${text}`;
    if (sentenceCacheRef.current[cacheKey]) {
      lookupAbortRef.current?.abort();
      setLookupLoading(null);
      setSentenceCard({ original: text, data: sentenceCacheRef.current[cacheKey] });
      return;
    }

    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;

    setLookupLoading("選択した文の和訳と構文を整理しています…");
    try {
      const res = await fetch("/api/reader/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          context,
          title: currentMetaRef.current?.title || "",
        }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) throw new Error(data.error || "構文解析に失敗しました");
      sentenceCacheRef.current[cacheKey] = data;
      setSentenceCard({ original: text, data });
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      setLookupError(e instanceof Error ? e.message : "構文解析エラー");
    } finally {
      if (!controller.signal.aborted) {
        setLookupLoading(null);
      }
    }
  }, []);

  const handleToggleParagraphTranslation = useCallback(async (paragraph: string) => {
    const file = currentFileRef.current;
    if (!file) return;
    const key = normKey(paragraph);
    if (openTrKeysRef.current[key]) {
      setOpenTrKeys((prev) => ({ ...prev, [key]: false }));
      return;
    }
    if (translationsRef.current[key]) {
      setOpenTrKeys((prev) => ({ ...prev, [key]: true }));
      return;
    }
    setLoadingTrKey(key);
    try {
      const res = await fetch("/api/reader/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file,
          title: currentMetaRef.current?.title || "",
          items: [{ key, text: paragraph }],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "翻訳エラー");
      setTranslations(data.translations || {});
      setOpenTrKeys((prev) => ({ ...prev, [key]: true }));
    } catch (e) {
      alert(e instanceof Error ? e.message : "翻訳に失敗しました");
    } finally {
      setLoadingTrKey(null);
    }
  }, []);

  const handleTranslateAll = useCallback(async () => {
    const file = currentFileRef.current;
    if (!file) return;
    const items = parsed.paragraphs
      .filter((p) => p.kind === "paragraph" && p.translatable)
      .map((p) => ({ key: p.key, text: p.cleanText }));
    if (items.length === 0) return;

    const currentOpen = openTrKeysRef.current;
    const currentTr = translationsRef.current;
    const anyOpen = items.some((it) => currentOpen[it.key]);
    const missing = items.filter((it) => !currentTr[it.key]);

    if (missing.length === 0) {
      if (anyOpen) {
        setOpenTrKeys({});
      } else {
        const nextOpen: Record<string, boolean> = {};
        for (const it of items) nextOpen[it.key] = true;
        setOpenTrKeys(nextOpen);
      }
      return;
    }

    setPreloadingAll(true);
    try {
      const res = await fetch("/api/reader/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file,
          title: currentMetaRef.current?.title || "",
          items: missing,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "一括翻訳に失敗しました");
      setTranslations(data.translations || {});
      const nextOpen: Record<string, boolean> = {};
      for (const it of items) nextOpen[it.key] = true;
      setOpenTrKeys(nextOpen);
    } catch (e) {
      alert(e instanceof Error ? e.message : "一括翻訳エラー");
    } finally {
      setPreloadingAll(false);
    }
  }, [parsed.paragraphs]);

  const handleAddWord = useCallback(
    (card: LookupWordCard) => {
      const file = currentFileRef.current;
      if (!file) return;
      const exprLower = card.expression.toLowerCase();
      const prev = wordsRef.current;
      if (prev.some((w) => w.expression.toLowerCase() === exprLower)) {
        return;
      }
      const next = [...prev, card];
      wordsRef.current = next;
      setWords(next);
      persistDraft(file, next);
    },
    [persistDraft]
  );

  const handleRemoveWord = useCallback(
    (idx: number) => {
      const file = currentFileRef.current;
      if (!file) return;
      const next = wordsRef.current.filter((_, i) => i !== idx);
      wordsRef.current = next;
      setWords(next);
      persistDraft(file, next);
    },
    [persistDraft]
  );

  const handleSelectWord = useCallback((w: LookupWordCard) => {
    setSentenceCard(null);
    setLookupCard(w);
  }, []);

  const handleFinish = useCallback(async () => {
    const file = currentFileRef.current;
    const meta = currentMetaRef.current;
    const currentWords = wordsRef.current;
    if (!file || !meta) return;
    const msg = currentWords.length
      ? `${currentWords.length}語を Anki CSV へ書き出し、Active Vocab の単語帳にも自動登録してこの記事を既読にします。よろしいですか？`
      : "単語なしでこの記事を既読にしますか？";
    if (!confirm(msg)) {
      throw new Error("cancelled");
    }
    setFinishing(true);
    try {
      const elapsedSec = Math.round(
        (Date.now() - articleOpenedAtRef.current) / 1000
      );
      const res = await fetch("/api/reader/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file,
          title: meta.title,
          words: currentWords,
          syncToActiveVocab: true,
          durationSec: elapsedSec > 0 ? elapsedSec : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "読了処理に失敗しました");
      setFinishResult({
        ...data,
        articleFile: file,
        articleTitle: meta.title,
        savedWords: currentWords.map((w) => ({
          expression: w.expression,
          meaning: w.meaning,
        })),
        savedWordCards: currentWords,
      });
      wordsRef.current = [];
      setWords([]);
      await loadArticles();
      onVocabSynced();
    } catch (e) {
      alert(e instanceof Error ? e.message : "読了処理エラー");
    } finally {
      setFinishing(false);
    }
  }, [loadArticles, onVocabSynced]);

  const handleOpenFetchModal = useCallback(() => {
    setShowFetchModal(true);
  }, []);

  const handleCloseFetchModal = useCallback(() => {
    setShowFetchModal(false);
  }, []);

  const handleArticleFetched = useCallback(
    async (file?: string) => {
      setFilter("unread");
      await loadArticles();
      if (file) await openArticle(file);
    },
    [loadArticles, openArticle]
  );

  const handleCloseFinishModal = useCallback(() => {
    setFinishResult(null);
  }, []);

  const handleStartDiscussionFromToolbar = useCallback(() => {
    const file = currentFileRef.current;
    if (!file || !onStartDiscussion) return;
    onStartDiscussion(
      file,
      wordsRef.current.map((w) => ({
        expression: w.expression,
        meaning: w.meaning,
      }))
    );
  }, [onStartDiscussion]);

  const handleStartDiscussionFromFinish = useCallback(() => {
    if (!onStartDiscussion || !finishResult?.articleFile) return;
    onStartDiscussion(finishResult.articleFile, finishResult.savedWords || []);
  }, [onStartDiscussion, finishResult]);

  const handleMouseUpInReader = useCallback(() => {
    if (selRafRef.current !== null) cancelAnimationFrame(selRafRef.current);
    selRafRef.current = requestAnimationFrame(() => {
      selRafRef.current = null;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelState((prev) => (prev === null ? prev : null));
        return;
      }
      const raw = sel.toString().trim().replace(/\s+/g, " ");
      const cleaned = raw.replace(/^[^A-Za-z]+|[^A-Za-z0-9.)"”]+$/g, "");
      if (!cleaned || !/\s/.test(cleaned) || cleaned.length > 1000) {
        setSelState((prev) => (prev === null ? prev : null));
        return;
      }
      setSelState((prev) =>
        prev && prev.text === cleaned ? prev : { text: cleaned, context: cleaned }
      );
    });
  }, []);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)_348px] gap-6 items-start">
      {/* Left Rail: Article Queue */}
      <ArticleRail
        articles={articles}
        filter={filter}
        currentFile={currentFile}
        onFilterChange={setFilter}
        onOpenFetchModal={handleOpenFetchModal}
        onOpenArticle={openArticle}
      />

      {/* Center Stage: Spacious Reading Canvas */}
      <main
        ref={readerRef}
        onMouseUp={handleMouseUpInReader}
        className="ed-card overflow-hidden min-h-[76vh]"
      >
        {!currentMeta ? (
          <div className="min-h-[70vh] flex flex-col items-center justify-center text-center gap-5 px-6 py-16">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/otya-logo-square.png"
              alt="Otya English"
              className="w-28 h-auto brightness-105 contrast-106 mix-blend-multiply opacity-95"
            />
            <div className="space-y-2 max-w-md">
              <p className="text-[15.5px] text-[#323325] leading-relaxed">
                左の一覧から記事を選んで読み始めましょう。
              </p>
              <p className="text-[13.5px] text-[#7c7d6b] leading-relaxed">
                単語をクリックすると右のイエローカードにAI解説が表示され、読了すると保存した単語が自動で{" "}
                <strong>Active Vocab</strong> にも追加されます。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleOpenFetchModal}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[15px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                新しい英語記事を取得する
              </button>
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-4 py-2.5 rounded-[15px] bg-[#f4f0e9] hover:bg-[#ebe5da] border border-[#c9cbb6] text-[#55563f] text-[13px] font-bold cursor-pointer"
              >
                興味ジャンルをカスタマイズ
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Direction 5 Olive Geometric Orbital Banner */}
            <ArticleBanner />

            <div className="px-7 sm:px-11 py-8 pb-20">
              <article className="max-w-[780px] mx-auto sm:border-l sm:border-[#c9cbb6] sm:pl-7">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[#7c7d6b] mb-3">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#55563f] inline-block" />
                  <span>{currentMeta.source}</span>
                  {currentMeta.published && (
                    <>
                      <span>·</span>
                      <span>{currentMeta.published}</span>
                    </>
                  )}
                  {currentMeta.url && (
                    <>
                      <span>·</span>
                      <a
                        href={currentMeta.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-[#55563f] hover:underline"
                      >
                        Original
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                </div>

                <h1 className="font-display text-[36px] sm:text-[46px] leading-[1.06] tracking-[-0.02em] text-[#323325] mb-5">
                  {currentMeta.title}
                </h1>

                {parsed.summary && (
                  <details className="bg-[#f4f0e9] rounded-[14px] border-l-[3px] border-l-[#55563f] px-4 py-3 mb-5 text-[14.5px] leading-[1.8] text-[#323325]">
                    <summary className="text-[12.5px] font-bold text-[#55563f] cursor-pointer">
                      日本語要約を見る
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap">{parsed.summary}</p>
                  </details>
                )}

                {/* Reader Toolbar */}
                <div className="flex flex-wrap items-center gap-2.5 pb-5 mb-7 border-b border-[#c9cbb6]">
                  <MotionButton
                    onClick={handleTranslateAll}
                    disabled={preloadingAll}
                    icon={
                      preloadingAll ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : undefined
                    }
                    iconPosition="start"
                    className="gap-1.5 px-4 py-2 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[12.5px] font-bold"
                  >
                    {preloadingAll ? "全段落を翻訳中…" : "全段落の訳を用意 / 表示切替"}
                  </MotionButton>

                  {onStartDiscussion && currentFile && (
                    <MotionButton
                      onClick={handleStartDiscussionFromToolbar}
                      icon={<MessageSquare className="w-3.5 h-3.5 text-[#55563f]" />}
                      iconPosition="start"
                      className="gap-1.5 px-4 py-2 rounded-[14px] bg-[#f4f0e9] hover:bg-[#faf6d8] border border-[#c9cbb6] hover:border-[#aaaaaa] text-[#323325] text-[12.5px] font-bold"
                    >
                      この記事で議論する
                    </MotionButton>
                  )}

                  {parsed.paragraphs.length > 0 && (() => {
                    const plainBody = parsed.paragraphs
                      .map((p) => p.cleanText)
                      .filter(Boolean)
                      .join(" ");
                    const wc = plainBody.split(/\s+/).filter(Boolean).length;
                    const mins = Math.max(1, Math.round(wc / 180));
                    return (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[14px] bg-[#f4f0e9] border border-[#c9cbb6]">
                        <SpeakButton
                          text={plainBody.slice(0, 3500)}
                          label="記事を聴く"
                        />
                        <span className="text-[11px] font-bold text-[#7c7d6b] tabular-nums">
                          {`${wc}語 · 約${mins}分`}
                        </span>
                      </div>
                    );
                  })()}

                  <div className="ml-auto inline-flex items-center gap-0.5 bg-[#f4f0e9] border border-[#c9cbb6] p-1 rounded-[12px]">
                    <button
                      type="button"
                      onClick={() => stepFontSize(-1)}
                      className="px-2.5 py-1 rounded-[8px] hover:bg-white text-[12px] font-bold text-[#323325] cursor-pointer"
                    >
                      A−
                    </button>
                    <span className="px-1.5 text-[11.5px] font-bold text-[#7c7d6b] tabular-nums">
                      {fontSize}px
                    </span>
                    <button
                      type="button"
                      onClick={() => stepFontSize(1)}
                      className="px-2.5 py-1 rounded-[8px] hover:bg-white text-[12px] font-bold text-[#323325] cursor-pointer"
                    >
                      A+
                    </button>
                  </div>
                </div>

                {/* Article Paragraphs */}
                <ArticleParagraphList
                  paragraphs={parsed.paragraphs}
                  fontSize={fontSize}
                  lookingWord={lookingWord}
                  savedWordsList={savedWordsList}
                  openTrKeys={openTrKeys}
                  translations={translations}
                  loadingTrKey={loadingTrKey}
                  onToggleTranslation={handleToggleParagraphTranslation}
                  onWordClick={handleLookupWord}
                />
              </article>
            </div>
          </>
        )}
      </main>

      {/* Right Rail: Signature Lemon-Yellow AI Lookup + Wordlist */}
      <aside className="lg:sticky lg:top-[82px] space-y-4">
        <LookupCardSection
          lookupLoading={lookupLoading}
          lookupError={lookupError}
          sentenceCard={sentenceCard}
          lookupCard={lookupCard}
          isLookupSaved={isLookupSaved}
          onLookupWord={handleLookupWord}
          onAddWord={handleAddWord}
        />

        <WordlistSection
          words={words}
          hasCurrentFile={Boolean(currentFile)}
          finishing={finishing}
          onSelectWord={handleSelectWord}
          onRemoveWord={handleRemoveWord}
          onFinish={handleFinish}
        />
      </aside>

      {/* Floating Selection Bar */}
      {selState && (
        <div className="fixed left-1/2 bottom-6 -translate-x-1/2 z-40 flex items-center gap-2 bg-[#323325] text-[#f4f0e9] pl-4 pr-2 py-2 rounded-full shadow-[0_12px_28px_rgba(50,51,37,0.28)] max-w-[92vw]">
          <span className="text-[12px] text-[#d5d4c5] max-w-[180px] truncate">
            {selState.text}
          </span>
          <button
            type="button"
            onClick={() => handleAnalyzeSentence(selState.text, selState.context)}
            className="px-3.5 py-1.5 rounded-full bg-white text-[#323325] text-[12px] font-bold cursor-pointer"
          >
            和訳・構文
          </button>
          {selState.text.length <= 80 && (
            <button
              type="button"
              onClick={() => {
                const t = selState.text;
                setSelState(null);
                handleLookupWord(t, t);
              }}
              className="px-3.5 py-1.5 rounded-full bg-[#f3eba8] text-[#323325] text-[12px] font-bold cursor-pointer"
            >
              語句を調べる
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelState(null)}
            className="p-1 text-[#d5d4c5] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Fetch New Article Modal */}
      {showFetchModal && (
        <FetchArticleModal
          readerSettings={readerSettings}
          onClose={handleCloseFetchModal}
          onFetched={handleArticleFetched}
        />
      )}

      {/* Finish Result Modal */}
      {finishResult && (
        <FinishResultModal
          finishResult={finishResult}
          defaultDeckName={readerSettings.ankiExportDeck || "Otya English"}
          hasAzureSpeech={Boolean(
            readerSettings.azureSpeechKey && readerSettings.azureSpeechRegion
          )}
          defaultVoiceName={
            readerSettings.azureSpeechVoice || "en-US-AvaMultilingualNeural"
          }
          onClose={handleCloseFinishModal}
          onStartDiscussion={
            onStartDiscussion && finishResult.articleFile
              ? handleStartDiscussionFromFinish
              : undefined
          }
        />
      )}
    </div>
  );
}

export default memo(ReaderWorkspace);
