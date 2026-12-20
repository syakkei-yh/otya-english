"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Search,
  Sparkles,
  Square,
  Send,
} from "lucide-react";
import type { PatternRecord, ProductiveVerdict, WordRecord } from "@/lib/types";

function formatNextReview(iso: string | null): string {
  if (!iso) return "未出題";
  const date = new Date(iso);
  const now = new Date();
  const diffDays = Math.ceil(
    (date.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
  );
  if (diffDays <= 0) return "今日";
  return `${diffDays}日後 (${date.toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" })})`;
}

function StatusBadge({ status }: { status: WordRecord["status"] }) {
  if (status === "◎") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] text-[11px] font-semibold bg-[#e4f6ee] text-[#55563f] border border-[#b4e2cf]">
        ◎ 完璧
      </span>
    );
  }
  if (status === "△") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] text-[11px] font-semibold bg-[#f6efe2] text-[#7c5111] border border-[#dfd0b1]">
        △ 微妙
      </span>
    );
  }
  if (status === "×") {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] text-[11px] font-semibold bg-[#f9ecec] text-[#9b2c2c] border border-[#e2bcbc]">
        × 要復習
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#f4f0e9] text-[#5c6b62] border border-[#d8dfd9]">
      未出題
    </span>
  );
}

function VerdictBadge({
  verdict,
  tier,
  duplicateOf,
}: {
  verdict: ProductiveVerdict | null;
  tier?: string;
  duplicateOf?: string | null;
}) {
  if (!verdict) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] text-[10.5px] font-medium bg-[#f4f0e9] text-[#7c7d6b] border border-[#d8dfd9]">
        未判定
      </span>
    );
  }
  if (verdict === "PROMOTE") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[10.5px] font-bold bg-[#e4f6ee] text-[#2b5239] border border-[#b4e2cf]">
        PROMOTE
        {tier && <span className="opacity-75 font-medium">({tier})</span>}
      </span>
    );
  }
  if (verdict === "DUPLICATE") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[10.5px] font-bold bg-[#f6efe2] text-[#7c5111] border border-[#dfd0b1]">
        DUPLICATE{duplicateOf ? `: ${duplicateOf}` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[10.5px] font-medium bg-[#f0ede6] text-[#6d6e5e] border border-[#d8dfd9]">
      RECEPTIVE
      {tier && <span className="opacity-70">({tier})</span>}
    </span>
  );
}

export default function WordsTab({
  refreshKey,
  onStatsChanged,
}: {
  refreshKey: number;
  onStatsChanged?: () => void;
}) {
  const [mode, setMode] = useState<"words" | "patterns">("words");

  const [words, setWords] = useState<WordRecord[]>([]);
  const [decks, setDecks] = useState<string[]>([]);
  const [totalWords, setTotalWords] = useState(0);
  const [unjudgedCount, setUnjudgedCount] = useState(0);
  const [eligibleCount, setEligibleCount] = useState(0);
  const [deck, setDeck] = useState("all");
  const [productiveFilter, setProductiveFilter] = useState("all");

  const [patterns, setPatterns] = useState<PatternRecord[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [totalPatterns, setTotalPatterns] = useState(0);
  const [category, setCategory] = useState("all");

  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [localRefresh, setLocalRefresh] = useState(0);

  // Batch AI gate state
  const [gating, setGating] = useState(false);
  const [gateProgress, setGateProgress] = useState<string | null>(null);
  const [gateError, setGateError] = useState<string | null>(null);
  const stopGateRef = useRef(false);

  // Per-word action state
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [sendingCardId, setSendingCardId] = useState<number | null>(null);
  const [cardToast, setCardToast] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (mode === "words") {
        const params = new URLSearchParams({
          deck,
          status,
          productive: productiveFilter,
          q: query,
          limit: "200",
        });
        const res = await fetch(`/api/words?${params.toString()}`);
        const data = await res.json();
        if (res.ok) {
          setWords(data.words || []);
          setDecks(data.decks || []);
          setTotalWords(data.total || 0);
          setUnjudgedCount(data.unjudgedCount ?? 0);
          setEligibleCount(data.eligibleCount ?? 0);
        }
      } else {
        const params = new URLSearchParams({
          category,
          status,
          q: query,
          limit: "200",
        });
        const res = await fetch(`/api/patterns?${params.toString()}`);
        const data = await res.json();
        if (res.ok) {
          setPatterns(data.patterns || []);
          setCategories(data.categories || []);
          setTotalPatterns(data.total || 0);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [mode, deck, category, status, productiveFilter, query]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadData, refreshKey, localRefresh]);

  const runBatchGate = async (runAll: boolean) => {
    if (gating) return;
    setGating(true);
    setGateError(null);
    stopGateRef.current = false;
    let totalProcessed = 0;
    let totalPromoted = 0;
    let totalReceptive = 0;
    let totalDup = 0;
    let batchNum = 0;

    try {
      while (!stopGateRef.current) {
        batchNum += 1;
        setGateProgress(
          `バッチ ${batchNum} を処理中（30語ずつ直列実行 / 完了 ${totalProcessed}語）...`
        );
        const res = await fetch("/api/words/batch-gate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ batchSize: 30 }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "AI一括仕分けに失敗しました");
        }
        totalProcessed += data.processed || 0;
        totalPromoted += data.promoted || 0;
        totalReceptive += data.receptiveOnly || 0;
        totalDup += data.duplicate || 0;
        setUnjudgedCount(data.remaining ?? 0);
        setLocalRefresh((k) => k + 1);
        onStatsChanged?.();

        if (!runAll || !data.remaining || data.processed === 0) {
          break;
        }
      }
      setGateProgress(
        `仕分け完了: ${totalProcessed}語処理（PROMOTE ${totalPromoted} / RECEPTIVE ${totalReceptive} / DUPLICATE ${totalDup}）`
      );
    } catch (err) {
      setGateError(
        err instanceof Error ? err.message : "AI仕分け中にエラーが発生しました"
      );
    } finally {
      setGating(false);
    }
  };

  const handleToggleProductive = async (w: WordRecord) => {
    const nextVal = w.productive_eligible !== 1;
    setTogglingId(w.id);
    try {
      const res = await fetch("/api/words", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wordId: w.id, productiveEligible: nextVal }),
      });
      if (res.ok) {
        setWords((prev) =>
          prev.map((item) =>
            item.id === w.id
              ? { ...item, productive_eligible: nextVal ? 1 : 0 }
              : item
          )
        );
        setEligibleCount((c) => c + (nextVal ? 1 : -1));
        onStatsChanged?.();
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleSendProductiveCard = async (w: WordRecord) => {
    setSendingCardId(w.id);
    setCardToast(null);
    try {
      const res = await fetch("/api/anki/productive-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "word",
          wordId: w.id,
          expression: w.word,
          meaning: w.meaning,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Ankiカード生成に失敗しました");
      }
      setWords((prev) =>
        prev.map((item) =>
          item.id === w.id
            ? {
                ...item,
                productive_eligible: 1,
                productive_anki_note_id: data.noteId,
              }
            : item
        )
      );
      setCardToast(
        `「${w.word}」の①②産出カード（${data.card?.target_chunk}）を Anki へ送信しました${data.duplicate ? "（既存）" : ""}。`
      );
      onStatsChanged?.();
    } catch (err) {
      setGateError(
        err instanceof Error ? err.message : "Ankiカード送信に失敗しました"
      );
    } finally {
      setSendingCardId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation & count */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-0.5 rounded-[9px] bg-[#f4f0e9] border border-[#d8dfd9]">
          <button
            type="button"
            onClick={() => {
              setMode("words");
              setQuery("");
              setStatus("all");
            }}
            className={`px-4 py-1.5 rounded-[7px] text-[12.5px] font-medium transition-all cursor-pointer ${
              mode === "words"
                ? "bg-white text-[#55563f] font-semibold shadow-[0_1px_2px_rgba(23,33,28,0.08)]"
                : "text-[#5c6b62] hover:text-[#17211c]"
            }`}
          >
            Anki単語
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("patterns");
              setQuery("");
              setStatus("all");
            }}
            className={`px-4 py-1.5 rounded-[7px] text-[12.5px] font-medium transition-all cursor-pointer ${
              mode === "patterns"
                ? "bg-white text-[#55563f] font-semibold shadow-[0_1px_2px_rgba(23,33,28,0.08)]"
                : "text-[#5c6b62] hover:text-[#17211c]"
            }`}
          >
            構文ストック
          </button>
        </div>

        <span className="text-[12px] text-[#5c6b62] tabular-nums">
          {mode === "words"
            ? `${totalWords} 件（産出対象 ${eligibleCount} / 未判定 ${unjudgedCount}）`
            : `${totalPatterns} 件`}
        </span>
      </div>

      {/* AI Batch Gate Bar (Words mode only) */}
      {mode === "words" && (
        <div className="ed-group p-3.5 flex flex-wrap items-center justify-between gap-3 bg-[#faf8f3]">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-[13px] font-bold text-[#323325]">
              <Sparkles className="w-4 h-4 text-[#55563f]" />
              <span>既存ストック参照型 AI一括仕分け（gemini-3.1-pro-preview）</span>
            </div>
            <p className="text-[12px] text-[#5c6b62]">
              未判定 <strong className="text-[#323325]">{unjudgedCount}語</strong> を30語ずつ直列バッチで判定し、産出語彙（PROMOTE）だけを厳選します。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {gating ? (
              <button
                type="button"
                onClick={() => {
                  stopGateRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[12px] bg-white border border-[#cfa9a2] text-[#9b2c2c] text-[12px] font-bold cursor-pointer"
              >
                <Square className="w-3 h-3" />
                停止
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => runBatchGate(false)}
                  disabled={unjudgedCount === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[12px] bg-white hover:bg-[#faffb5] border border-[#c9cbb6] text-[#323325] text-[12px] font-bold disabled:opacity-40 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#55563f]" />
                  30語だけAI仕分け
                </button>
                <button
                  type="button"
                  onClick={() => runBatchGate(true)}
                  disabled={unjudgedCount === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[12px] bg-[#f9ff70] hover:bg-[#faffb5] border border-[#aaaaaa] text-[#323325] text-[12px] font-bold disabled:opacity-40 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  未判定をすべて直列仕分け
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {gateProgress && (
        <div className="px-4 py-2.5 rounded-[12px] bg-[#e4f6ee] border border-[#b4e2cf] text-[#2b5239] text-[12.5px] font-medium flex items-center gap-2">
          {gating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{gateProgress}</span>
        </div>
      )}

      {cardToast && (
        <div className="px-4 py-2.5 rounded-[12px] bg-[#e4f6ee] border border-[#b4e2cf] text-[#2b5239] text-[12.5px] font-medium flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{cardToast}</span>
        </div>
      )}

      {gateError && (
        <div className="px-4 py-2.5 rounded-[12px] bg-[#f9ecec] border border-[#e2bcbc] text-[#9b2c2c] text-[12.5px] font-medium">
          {gateError}
        </div>
      )}

      {/* Filter Bar */}
      <div className="ed-group p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[#5c6b62] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              mode === "words"
                ? "単語・意味で検索"
                : "構文・意味・カテゴリで検索"
            }
            className="w-full pl-9 pr-3 py-1.5 rounded-[7px] bg-white border border-[#c9cbb6] focus:border-[#55563f] focus:ring-2 focus:ring-[#55563f]/12 text-[13px] text-[#17211c] placeholder:text-[#969787] focus:outline-none transition-all"
          />
        </div>

        {mode === "words" ? (
          <select
            value={deck}
            onChange={(e) => setDeck(e.target.value)}
            className="rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-1.5 text-[12.5px] font-medium text-[#17211c] focus:outline-none focus:border-[#55563f] cursor-pointer"
          >
            <option value="all">すべてのデッキ</option>
            {decks.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        ) : (
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-1.5 text-[12.5px] font-medium text-[#17211c] focus:outline-none focus:border-[#55563f] cursor-pointer"
          >
            <option value="all">すべてのカテゴリ</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}

        {mode === "words" && (
          <select
            value={productiveFilter}
            onChange={(e) => setProductiveFilter(e.target.value)}
            className="rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-1.5 text-[12.5px] font-medium text-[#17211c] focus:outline-none focus:border-[#55563f] cursor-pointer"
          >
            <option value="all">産出: すべて</option>
            <option value="eligible">産出対象 (ON) のみ</option>
            <option value="receptive">受容のみ (OFF)</option>
            <option value="unjudged">未判定のみ</option>
          </select>
        )}

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-1.5 text-[12.5px] font-medium text-[#17211c] focus:outline-none focus:border-[#55563f] cursor-pointer"
        >
          <option value="all">すべての状態</option>
          <option value="new">未出題</option>
          <option value="×">× 要復習</option>
          <option value="△">△ 微妙</option>
          <option value="◎">◎ 完璧</option>
        </select>
      </div>

      {/* Table */}
      <div className="ed-card overflow-hidden">
        {loading ? (
          <div className="py-14 flex items-center justify-center text-[#5c6b62] text-[13px] gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#55563f]" />
            読み込み中...
          </div>
        ) : mode === "words" ? (
          words.length === 0 ? (
            <div className="py-14 text-center text-[14px] text-[#5c6b62]">
              表示できる単語がありません。「設定」タブからAnkiを同期してください。
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-[#f4f0e9] border-b border-[#d8dfd9] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#55563f]">
                  <tr>
                    <th className="py-2.5 px-4">Word</th>
                    <th className="py-2.5 px-4">Meaning</th>
                    <th className="py-2.5 px-4">AIゲート判定</th>
                    <th className="py-2.5 px-4">産出ON/OFF</th>
                    <th className="py-2.5 px-4">①②Ankiカード</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Next Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d8dfd9]">
                  {words.map((w) => {
                    const isEligible = w.productive_eligible === 1;
                    return (
                      <tr
                        key={w.id}
                        className={`hover:bg-[#f4f0e9]/80 transition-colors ${
                          isEligible ? "" : "opacity-65"
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-editorial text-[15px] font-semibold text-[#17211c]">
                            {w.word}
                          </div>
                          <div className="text-[11px] text-[#7c7d6b]">
                            {w.deck_name}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[#55563f] max-w-[220px] truncate">
                          {w.meaning}
                        </td>
                        <td className="py-3 px-4 max-w-[260px]">
                          <div className="space-y-1">
                            <VerdictBadge
                              verdict={w.verdict}
                              tier={w.priority_tier}
                              duplicateOf={w.duplicate_of}
                            />
                            {w.verdict_reason && (
                              <p className="text-[11px] text-[#5c6b62] leading-snug line-clamp-2">
                                {w.verdict_reason}
                              </p>
                            )}
                            {(w.dynamic_example_en || w.context_example) && (
                              <p
                                className="text-[11px] text-[#425449] italic leading-snug line-clamp-2 bg-[#f4f0e9] px-2 py-1 rounded-[6px] border border-[#dfe1cf]"
                                title={w.dynamic_example_ja || w.dynamic_example_en || w.context_example || ""}
                              >
                                “{w.dynamic_example_en || w.context_example}”
                                {w.dynamic_used_words && w.dynamic_used_words.length > 0 && (
                                  <span className="not-italic text-[10px] text-[#6d745f] ml-1">
                                    [リンク: {w.dynamic_used_words.slice(0, 3).join(", ")}]
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={togglingId === w.id}
                            onClick={() => handleToggleProductive(w)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                              isEligible
                                ? "bg-[#55563f] text-[#f9ff70] border-[#55563f]"
                                : "bg-white text-[#7c7d6b] border-[#c9cbb6] hover:border-[#55563f]"
                            }`}
                          >
                            {isEligible ? "ON (産出)" : "OFF (受容)"}
                          </button>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {w.productive_anki_note_id ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#e4f6ee] text-[#2b5239] border border-[#b4e2cf] text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              登録済
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={sendingCardId === w.id}
                              onClick={() => handleSendProductiveCard(w)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-[#f9ff70] hover:bg-[#faffb5] border border-[#aaaaaa] text-[#323325] text-[11px] font-bold disabled:opacity-45 cursor-pointer"
                            >
                              {sendingCardId === w.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Send className="w-3 h-3" />
                              )}
                              ①②カード生成
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge status={w.status} />
                        </td>
                        <td className="py-3 px-4 text-[12px] text-[#5c6b62] tabular-nums whitespace-nowrap">
                          {formatNextReview(w.next_review_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : patterns.length === 0 ? (
          <div className="py-14 text-center text-[14px] text-[#5c6b62]">
            表示できる構文がありません。右上の「構文同期」から取り込んでください。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-[#f4f0e9] border-b border-[#d8dfd9] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#55563f]">
                <tr>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Pattern</th>
                  <th className="py-2.5 px-4">Meaning</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Next Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#d8dfd9]">
                {patterns.map((p) => (
                  <tr
                    key={p.id}
                    className="hover:bg-[#f4f0e9]/80 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#faffb5] text-[#55563f] text-[11px] font-semibold whitespace-nowrap">
                        {p.category}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-editorial text-[14.5px] font-semibold text-[#17211c]">
                      {p.pattern}
                    </td>
                    <td className="py-3 px-4 text-[#55563f] text-[12.5px]">
                      {p.meaning}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="py-3 px-4 text-[12px] text-[#5c6b62] tabular-nums whitespace-nowrap">
                      {formatNextReview(p.next_review_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
