"use client";

import { memo } from "react";
import type {
  GradingErrorNature,
  GradingIssue,
  GradingIssueCategory,
  GradingIssueSeverity,
  GradingVerdict,
} from "@/lib/types";

const VERDICT_META: Record<
  GradingVerdict,
  { label: string; en: string; className: string }
> = {
  pass: {
    en: "PASS",
    label: "合格",
    className: "bg-[#e4f6ee] text-[#008658] border-[#b4e2cf]",
  },
  partial: {
    en: "PARTIAL",
    label: "あと一歩",
    className: "bg-[#faf6d8] text-[#55563f] border-[#c9cbb6]",
  },
  fail: {
    en: "FAIL",
    label: "要修正",
    className: "bg-[#f9ecec] text-[#9b2c2c] border-[#e2bcbc]",
  },
};

const SEVERITY_META: Record<
  GradingIssueSeverity,
  { label: string; className: string }
> = {
  critical: {
    label: "Critical",
    className: "bg-[#f9ecec] text-[#9b2c2c] border-[#e2bcbc]",
  },
  major: {
    label: "Major",
    className: "bg-[#fdf3e3] text-[#8a5314] border-[#e6cca2]",
  },
  minor: {
    label: "Minor",
    className: "bg-[#f4f0e9] text-[#55563f] border-[#c9cbb6]",
  },
  neutral: {
    label: "任意",
    className: "bg-white text-[#7c7d6b] border-[#c9cbb6]",
  },
};

const CATEGORY_LABELS: Record<GradingIssueCategory, string> = {
  accuracy: "意味・論理",
  fluency: "文法・語法",
  style: "スタイル",
};

const NATURE_LABELS: Record<GradingErrorNature, string> = {
  treatable: "ルール修正",
  untreatable: "自然な表現",
};

export const VerdictBadge = memo(function VerdictBadge({
  verdict,
  compact = false,
}: {
  verdict: GradingVerdict;
  compact?: boolean;
}) {
  const meta = VERDICT_META[verdict];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[9px] border font-bold tracking-[0.04em] ${
        compact ? "px-2 py-0.5 text-[10.5px]" : "px-2.5 py-0.5 text-[11.5px]"
      } ${meta.className}`}
    >
      <span className="font-mono">{meta.en}</span>
      <span className="opacity-85 font-sans font-semibold">{meta.label}</span>
    </span>
  );
});

export const GradingIssuesList = memo(function GradingIssuesList({
  issues,
  compact = false,
}: {
  issues: GradingIssue[];
  compact?: boolean;
}) {
  if (issues.length === 0) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="ed-kicker">
          Focused Feedback — 改善ポイント（{issues.length}点）
        </span>
      </div>
      <div className="space-y-2">
        {issues.map((issue, idx) => {
          const sev = SEVERITY_META[issue.severity];
          return (
            <div
              key={`${issue.category}-${issue.severity}-${idx}`}
              className={`rounded-[13px] bg-[#f4f0e9] border border-[#c9cbb6] ${
                compact ? "px-3.5 py-2.5" : "px-4 py-3"
              } space-y-2`}
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`px-2 py-0.5 rounded-[7px] border font-bold ${sev.className}`}
                >
                  {sev.label}
                </span>
                <span className="px-2 py-0.5 rounded-[7px] bg-white border border-[#c9cbb6] text-[#323325] font-semibold">
                  {CATEGORY_LABELS[issue.category]}
                </span>
                <span className="px-2 py-0.5 rounded-[7px] bg-white/60 border border-[#c9cbb6]/80 text-[#7c7d6b] font-medium">
                  {NATURE_LABELS[issue.errorNature]}
                </span>
              </div>

              {(issue.originalSpan || issue.suggestedSpan) && (
                <div className="flex flex-wrap items-center gap-2 font-editorial text-[14.5px] leading-snug">
                  {issue.originalSpan && (
                    <span className="px-2 py-0.5 rounded-[6px] bg-[#e8e3d9] text-[#7c7d6b] line-through decoration-[#969787]">
                      {issue.originalSpan}
                    </span>
                  )}
                  {issue.originalSpan && issue.suggestedSpan && (
                    <span className="font-sans text-[12px] text-[#7c7d6b]">
                      →
                    </span>
                  )}
                  {issue.suggestedSpan && (
                    <span className="px-2 py-0.5 rounded-[6px] bg-[#f5eebd] text-[#323325] font-semibold">
                      {issue.suggestedSpan}
                    </span>
                  )}
                </div>
              )}

              <p
                className={`${
                  compact ? "text-[12.5px]" : "text-[13.5px]"
                } text-[#323325] leading-[1.7]`}
              >
                {issue.explanation}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
});
