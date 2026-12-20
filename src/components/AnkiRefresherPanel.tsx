"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Puzzle,
  RefreshCw,
  Sparkles,
  Wrench,
  AlertCircle,
} from "lucide-react";

interface DynamicExampleSummary {
  totalGenerated: number;
  lastUpdatedAt: string | null;
  recent: Array<{
    ankiNoteId: number;
    word: string;
    exampleEn: string;
    exampleJa: string;
    usedKnownWords: string[];
    naturalnessScore: number;
    updatedAt: string;
  }>;
}

export default function AnkiRefresherPanel({
  ankiConnectUrl,
}: {
  ankiConnectUrl: string;
}) {
  const [summary, setSummary] = useState<DynamicExampleSummary | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [maxWords, setMaxWords] = useState(10);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadSummary = useCallback(async () => {
    try {
      const res = await fetch("/api/anki/refresh-examples", { cache: "no-store" });
      if (res.ok) {
        setSummary(await res.json());
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleSetupFields = async () => {
    setSettingUp(true);
    setMessage(null);
    try {
      const res = await fetch("/api/anki/setup-fields", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ankiConnectUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Anki セットアップに失敗しました");
      const patchedCount = Array.isArray(data.models) ? data.models.length : 0;
      const prodNote =
        data.productive?.createdDeck || data.productive?.createdModel
          ? "産出トレーニング用デッキ・ノートタイプを作成し、"
          : "";
      setMessage({
        type: "success",
        text: `${prodNote}${patchedCount} 個のノートタイプで AI 動的例文フィールドを確認・設定しました。`,
      });
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "セットアップエラー",
      });
    } finally {
      setSettingUp(false);
    }
  };

  const handleRefreshExamples = async () => {
    setRefreshing(true);
    setMessage(null);
    try {
      const res = await fetch("/api/anki/refresh-examples", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxWords, cooldownDays: 30 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "動的例文の生成に失敗しました");
      if (data.summary) setSummary(data.summary);
      if (data.processed === 0) {
        setMessage({
          type: "success",
          text: "更新対象の既習単語がありません（まずは「Anki同期」を実行するか、30日経過後に再実行してください）。",
        });
      } else {
        setMessage({
          type: "success",
          text: `${data.savedToDb} 語の動的例文を生成しました${
            data.ankiConnected
              ? `（Anki カード ${data.updatedInAnki} 件へ自動反映済み）`
              : "（Anki 未起動のためアプリ内 DB のみに保存）"
          }`,
        });
      }
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "動的例文生成エラー",
      });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Vocab Refresher & Anki Auto-Setup */}
      <div className="bg-white border border-[#c9cbb6] rounded-[18px] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold text-[#323325] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#55563f]" />
              Anki 自動初期設定 &amp; AI 動的例文リフレッシュ
            </h2>
            <p className="text-[12.5px] text-[#7c7d6b] mt-1">
              Anki の産出トレーニング用デッキ作成・動的例文フィールド追加・既習語を使った最新例文の自動生成をすべてアプリ内で完結できます（Python 不要）。
            </p>
          </div>
          {summary && (
            <div className="text-right text-[12px] text-[#55563f]">
              <div>
                生成済み例文: <strong>{summary.totalGenerated}</strong> 語
              </div>
              {summary.lastUpdatedAt && (
                <div className="text-[11px] text-[#7c7d6b]">
                  最終更新: {new Date(summary.lastUpdatedAt).toLocaleString("ja-JP")}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleSetupFields}
            disabled={settingUp}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#f4f0e9] hover:bg-[#faf6d8] border border-[#c9cbb6] text-[#323325] text-[13px] font-bold cursor-pointer disabled:opacity-50"
          >
            <Wrench className={`w-3.5 h-3.5 ${settingUp ? "animate-spin" : ""}`} />
            {settingUp ? "セットアップ中..." : "Anki フィールド＆産出デッキを自動セットアップ"}
          </button>

          <div className="inline-flex items-center gap-2">
            <select
              value={maxWords}
              onChange={(e) => setMaxWords(Number(e.target.value))}
              className="px-2.5 py-2 rounded-[10px] bg-white border border-[#c9cbb6] text-[12.5px] text-[#323325]"
              aria-label="生成語数"
            >
              <option value={5}>5 語</option>
              <option value={10}>10 語</option>
              <option value={15}>15 語</option>
              <option value={20}>20 語</option>
            </select>
            <button
              type="button"
              onClick={handleRefreshExamples}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#55563f] hover:bg-[#434431] text-white text-[13px] font-bold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "AI 例文を生成中..." : "AI 動的例文を生成して Anki へ反映"}
            </button>
          </div>
        </div>

        {message && (
          <div
            className={`flex items-center gap-2 rounded-[10px] px-3.5 py-2.5 text-[12.5px] font-medium border ${
              message.type === "success"
                ? "bg-[#e4f6ee] border-[#b4e2cf] text-[#008658]"
                : "bg-[#fef2f2] border-[#f5c6c2] text-[#a62b22]"
            }`}
          >
            {message.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
        )}

        {summary && summary.recent.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[12px] font-bold text-[#55563f]">
              最近生成された動的例文
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {summary.recent.slice(0, 4).map((item) => (
                <div
                  key={item.ankiNoteId}
                  className="rounded-[12px] bg-[#f4f0e9] border border-[#d9dbc9] p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-[#323325]">
                      {item.word}
                    </span>
                    <span className="text-[10.5px] text-[#7c7d6b]">
                      自然さ {item.naturalnessScore}/5
                    </span>
                  </div>
                  <p className="text-[12.5px] text-[#323325] leading-snug">
                    {item.exampleEn}
                  </p>
                  <p className="text-[11.5px] text-[#6b6c5a]">{item.exampleJa}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Optional EGIU Chrome Extension Info */}
      <div className="bg-white border border-[#c9cbb6] rounded-[18px] p-5 sm:p-6 space-y-2.5">
        <h2 className="text-[15px] font-bold text-[#323325] flex items-center gap-2">
          <Puzzle className="w-4 h-4 text-[#55563f]" />
          【オプション】EGIU Tracker（Chrome 拡張機能）の連携
        </h2>
        <p className="text-[12.5px] text-[#55563f] leading-relaxed">
          Cambridge One の <em>English Grammar in Use</em> をお使いの方は、配布パッケージ同梱の{" "}
          <code className="px-1.5 py-0.5 rounded bg-[#f4f0e9] text-[#323325]">
            otya-egiu-tracker-chrome-extension.zip
          </code>{" "}
          を解凍し、Chrome の <code className="px-1.5 py-0.5 rounded bg-[#f4f0e9]">chrome://extensions</code>{" "}
          から「デベロッパーモード」→「パッケージ化されていない拡張機能を読み込む」で追加するだけで、
          <strong>Windows / Mac とも Python 不要</strong>で Otya English・Voyage へ自動記録されます。
        </p>
      </div>
    </div>
  );
}
