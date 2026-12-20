"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Loader2 } from "lucide-react";
import type { PracticeHistoryRecord, PracticeTone } from "@/lib/types";
import DiffView from "./DiffView";
import SpeakButton from "./SpeakButton";
import { GradingIssuesList, VerdictBadge } from "./GradingPolicyBadges";

const TONE_LABELS: Record<PracticeTone, string> = {
  daily: "日常会話",
  business: "ビジネス",
  academic: "アカデミック",
  casual: "カジュアル",
};

const HISTORY_DATE_FORMATTER = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const RatingPill = memo(function RatingPill({
  rating,
  label,
  isPattern = false,
}: {
  rating: string;
  label: string;
  isPattern?: boolean;
}) {
  const styles =
    rating === "◎"
      ? "bg-[#55563f] text-[#f3eba8] border-[#55563f]"
      : rating === "△"
      ? "bg-[#f4f0e9] text-[#55563f] border-[#8c8d77]"
      : "bg-white text-[#7a3b32] border-[#cfa9a2]";

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] text-[11px] font-medium border ${styles}`}
    >
      <span className="font-semibold">{rating}</span>
      {isPattern && <span className="opacity-75 text-[10px]">構文</span>}
      <span className="font-editorial text-[12.5px]">{label}</span>
    </span>
  );
});

const HistoryCard = memo(function HistoryCard({
  item,
  isOpen,
  onToggle,
}: {
  item: PracticeHistoryRecord;
  isOpen: boolean;
  onToggle: (id: number) => void;
}) {
  const dateStr = useMemo(
    () => HISTORY_DATE_FORMATTER.format(new Date(item.created_at)),
    [item.created_at]
  );

  return (
    <article className="ed-card otya-history-card overflow-hidden">
      <button
        type="button"
        onClick={() => onToggle(item.id)}
        className="w-full text-left px-5 py-4 hover:bg-[#f4f0e9] transition-colors cursor-pointer"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#7c7d6b] tabular-nums">
              <span className="font-display">{dateStr}</span>
              <span className="px-2 py-0.5 rounded-[8px] bg-[#f4f0e9] border border-[#c9cbb6] text-[#55563f] text-[10.5px] font-semibold">
                {TONE_LABELS[item.tone] || item.tone}
              </span>
              {item.policy_details && (
                <VerdictBadge verdict={item.policy_details.verdict} compact />
              )}
            </div>
            <p className="text-[15.5px] font-semibold text-[#323325] leading-relaxed">
              {item.japanese_prompt}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {item.word_evaluations.map((ev) => (
                <RatingPill
                  key={ev.wordId}
                  rating={ev.rating}
                  label={ev.word}
                />
              ))}
              {item.pattern_evaluation && (
                <RatingPill
                  rating={item.pattern_evaluation.rating}
                  label={item.pattern_evaluation.pattern}
                  isPattern
                />
              )}
            </div>
          </div>
          <div className="text-[#7c7d6b] pt-1">
            {isOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </div>
        </div>
      </button>

      {isOpen && (
        <div className="border-t border-[#c9cbb6] px-5 py-5 bg-[#f4f0e9] space-y-5">
          {/* Diff Comparison */}
          {!item.policy_details?.minimalEdit.isUnchanged && (
            <div className="space-y-1.5">
              <div className="ed-kicker">Diff — 回答と最小修正の差分</div>
              <div className="rounded-[12px] bg-white border border-[#c9cbb6] px-4 py-3">
                <DiffView
                  original={item.user_answer}
                  revised={
                    item.policy_details?.minimalEdit.text ?? item.corrected_answer
                  }
                  className="text-[15.5px]"
                />
              </div>
            </div>
          )}

          {/* 2-column Minimal Edit vs Fluency Edit with Audio */}
          <div className="grid grid-cols-1 md:grid-cols-2 md:divide-x divide-[#c9cbb6] bg-white border border-[#c9cbb6] rounded-[12px] p-4 gap-y-4 md:gap-y-0">
            <div className="md:pr-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="ed-kicker">
                  {item.policy_details
                    ? item.policy_details.minimalEdit.isUnchanged
                      ? "Minimal Edit — 修正不要"
                      : "Minimal Edit — 最小修正"
                    : "Revised — 修正案"}
                </span>
                <SpeakButton
                  text={
                    item.policy_details?.minimalEdit.text ?? item.corrected_answer
                  }
                />
              </div>
              <p className="font-editorial text-[16px] text-[#323325] leading-[1.7]">
                {item.policy_details?.minimalEdit.text ?? item.corrected_answer}
              </p>
            </div>
            <div className="md:pl-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="ed-kicker">
                  {item.policy_details
                    ? "Fluency Edit — より自然な表現"
                    : "Model — 模範解答"}
                </span>
                {(item.policy_details
                  ? item.policy_details.fluencyEdit.text
                  : item.model_answer) && (
                  <SpeakButton
                    text={
                      item.policy_details
                        ? (item.policy_details.fluencyEdit.text as string)
                        : item.model_answer
                    }
                  />
                )}
              </div>
              {(item.policy_details
                ? item.policy_details.fluencyEdit.text
                : item.model_answer) ? (
                <>
                  <p className="font-editorial text-[16px] text-[#323325] leading-[1.7]">
                    {item.policy_details
                      ? item.policy_details.fluencyEdit.text
                      : item.model_answer}
                  </p>
                  {item.policy_details?.fluencyEdit.note && (
                    <p className="text-[12px] text-[#55563f] leading-relaxed">
                      {item.policy_details.fluencyEdit.note}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[13px] text-[#7c7d6b]">
                  Minimal Edit の時点で十分に自然な表現です。
                </p>
              )}
            </div>
          </div>

          {item.policy_details && item.policy_details.issues.length > 0 && (
            <GradingIssuesList issues={item.policy_details.issues} compact />
          )}

          {/* Evaluations */}
          <div className="space-y-1.5">
            <div className="ed-kicker">Evaluation</div>
            <div className="rounded-[12px] bg-white border border-[#c9cbb6] divide-y divide-[#c9cbb6] overflow-hidden">
              {item.word_evaluations.map((ev) => (
                <div
                  key={ev.wordId}
                  className="flex flex-wrap items-center gap-2.5 px-3.5 py-2.5"
                >
                  <RatingPill rating={ev.rating} label={ev.word} />
                  <span className="text-[13px] text-[#55563f]">
                    {ev.comment}
                  </span>
                </div>
              ))}
              {item.pattern_evaluation && (
                <div className="flex flex-wrap items-center gap-2.5 px-3.5 py-2.5 bg-[#f4f0e9]/75">
                  <RatingPill
                    rating={item.pattern_evaluation.rating}
                    label={item.pattern_evaluation.pattern}
                    isPattern
                  />
                  <span className="text-[13px] text-[#55563f]">
                    {item.pattern_evaluation.comment}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="bg-[#f4f0e9] rounded-[12px] border border-[#c9cbb6] border-l-[3px] border-l-[#55563f] px-4 py-3 space-y-1">
            <div className="ed-kicker">Notes</div>
            <p className="text-[13.5px] text-[#323325] whitespace-pre-wrap leading-[1.8]">
              {item.overall_feedback}
            </p>
          </div>
        </div>
      )}
    </article>
  );
});

function HistoryTab({
  refreshKey,
  isActive = true,
}: {
  refreshKey: number;
  isActive?: boolean;
}) {
  const [items, setItems] = useState<PracticeHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const lastFetchedKeyRef = useRef<number | null>(null);
  const hasLoadedRef = useRef(false);

  const handleToggle = useCallback((id: number) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  useEffect(() => {
    if (!isActive) return;
    if (lastFetchedKeyRef.current === refreshKey) return;

    const controller = new AbortController();
    (async () => {
      if (!hasLoadedRef.current) setLoading(true);
      try {
        const res = await fetch("/api/history?limit=50", {
          signal: controller.signal,
        });
        const data = await res.json();
        if (!controller.signal.aborted && res.ok) {
          const list = (data.history || []) as PracticeHistoryRecord[];
          setItems(list);
          lastFetchedKeyRef.current = refreshKey;
          hasLoadedRef.current = true;
          setExpandedId((prev) =>
            prev === null && list.length > 0 ? list[0].id : prev
          );
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [refreshKey, isActive]);

  if (loading) {
    return (
      <div className="ed-card py-14 flex items-center justify-center text-[#7c7d6b] text-[13px] gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[#55563f]" />
        読み込み中...
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="ed-card py-14 text-center text-[14px] text-[#7c7d6b]">
        まだ練習履歴がありません。「Practice 練習」タブから最初の1問に挑戦してみましょう。
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <HistoryCard
          key={item.id}
          item={item}
          isOpen={expandedId === item.id}
          onToggle={handleToggle}
        />
      ))}
    </div>
  );
}

export default memo(HistoryTab);
