"use client";

import { useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Layers,
  RefreshCw,
  Sparkles,
  AlertCircle,
} from "lucide-react";
import {
  ARTICLE_PRESETS,
  type CustomArticleSource,
  type ReaderSettings,
} from "@/lib/readerTypes";

interface OnboardingModalProps {
  initialReaderSettings: ReaderSettings;
  hasApiKey: boolean;
  onComplete: (payload: {
    geminiApiKey: string;
    reader: ReaderSettings;
  }) => Promise<void>;
}

export default function OnboardingModal({
  initialReaderSettings,
  hasApiKey,
  onComplete,
}: OnboardingModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [apiKey, setApiKey] = useState("");
  const [presetIds, setPresetIds] = useState<string[]>(
    initialReaderSettings.presetIds.length > 0
      ? initialReaderSettings.presetIds
      : ["tech_ai", "culture_ideas"]
  );
  const [customTopic, setCustomTopic] = useState("");
  const [saving, setSaving] = useState(false);

  // Step 2: Anki quick connection & auto-setup
  const [testingAnki, setTestingAnki] = useState(false);
  const [ankiStatus, setAnkiStatus] = useState<{
    ok: boolean;
    text: string;
    decks?: string[];
  } | null>(null);

  const togglePreset = (id: string) => {
    setPresetIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleTestAndSetupAnki = async () => {
    setTestingAnki(true);
    setAnkiStatus(null);
    try {
      const inspectRes = await fetch("/api/anki/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ankiConnectUrl: "http://127.0.0.1:8765" }),
      });
      const inspectData = await inspectRes.json();
      if (!inspectRes.ok) {
        throw new Error(
          inspectData.error ||
            "AnkiConnect に接続できませんでした。Anki を起動し、アドオン 2055492159 を導入したうえで Anki を再起動してください。"
        );
      }

      const setupRes = await fetch("/api/anki/setup-fields", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ankiConnectUrl: "http://127.0.0.1:8765" }),
      });
      const setupData = await setupRes.json();
      if (!setupRes.ok) {
        throw new Error(setupData.error || "Anki の自動初期設定に失敗しました");
      }

      const decks: string[] = Array.isArray(inspectData.decks)
        ? inspectData.decks
        : [];
      setAnkiStatus({
        ok: true,
        text: `Anki 接続＆自動初期設定が完了しました！（デッキ ${decks.length} 件を検出・産出カード用デッキ＆動的例文フィールドを準備済み）`,
        decks,
      });
    } catch (err) {
      setAnkiStatus({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : "AnkiConnect に接続できませんでした",
      });
    } finally {
      setTestingAnki(false);
    }
  };

  const handleFinish = async () => {
    setSaving(true);
    try {
      const customSources: CustomArticleSource[] = [
        ...initialReaderSettings.customSources,
      ];
      if (customTopic.trim()) {
        customSources.push({
          id: `custom_${Date.now()}`,
          name: customTopic.trim(),
          type: "topic",
          value: customTopic.trim(),
          enabled: true,
        });
      }
      await onComplete({
        geminiApiKey: apiKey.trim(),
        reader: {
          ...initialReaderSettings,
          presetIds: presetIds.length > 0 ? presetIds : ["tech_ai"],
          customSources,
        },
      });
    } finally {
      setSaving(false);
    }
  };

  const headerTitle =
    step === 1
      ? "はじめの初期設定（AI キー）"
      : step === 2
        ? "Anki と連携する（30秒）"
        : "興味のある記事ジャンルを選ぶ";

  return (
    <div className="fixed inset-0 z-50 bg-[#323325]/45 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[620px] bg-white border border-[#c9cbb6] rounded-[24px] shadow-[0_20px_50px_rgba(50,51,37,0.22)] overflow-hidden">
        {/* Olive Geometric Top Strip */}
        <div className="bg-[#55563f] px-7 py-5 text-[#f4f0e9] flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold tracking-[0.08em] uppercase text-[#f3eba8]">
              WELCOME TO OTYA ENGLISH · STEP {step} / 3
            </div>
            <h2 className="font-display text-[26px] leading-tight mt-0.5 text-white">
              {headerTitle}
            </h2>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/otya-icon.png"
            alt="Otya English"
            decoding="async"
            className="w-12 h-12 rounded-[12px] shadow-sm"
          />
        </div>

        <div className="p-7 space-y-5">
          {step === 1 && (
            <>
              <p className="text-[14px] text-[#55563f] leading-relaxed">
                Otya English は、英語記事の多読・英作文・Anki連携・世界一周学習ログ（Voyage）をまとめたオールインワン英語学習スタジオです。AI辞書・翻訳・英作文添削のために、ご自身の{" "}
                <strong className="text-[#323325]">Gemini API キー</strong>
                （Google AI Studio で無料取得可能）を入力してください。
              </p>

              <div className="bg-[#f4f0e9] border border-[#c9cbb6] rounded-[16px] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="onboard-api-key"
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[#323325]"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-[#55563f]" />
                    Gemini API キー {hasApiKey ? "（設定済み）" : ""}
                  </label>
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[12px] font-bold text-[#55563f] hover:underline"
                  >
                    無料でキーを取得
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <input
                  id="onboard-api-key"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    hasApiKey
                      ? "設定済み（変更する場合のみ入力）"
                      : "AIzaSy..."
                  }
                  className="w-full px-3.5 py-2.5 rounded-[12px] bg-white border border-[#c9cbb6] text-[14px] text-[#323325] focus:outline-none focus:border-[#55563f]"
                />
                <p className="text-[11.5px] text-[#7c7d6b]">
                  ※ APIキーはこのPC内にのみ保存され、外部サーバーへ送信されることはありません。後から設定画面で変更できます。
                </p>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-[13px] font-medium text-[#7c7d6b] hover:text-[#323325] cursor-pointer"
                >
                  あとで設定する
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-[15px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold cursor-pointer"
                >
                  次へ：Anki 連携設定
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="text-[14px] text-[#55563f] leading-relaxed">
                すでに Anki をお使いの場合、無料アドオン{" "}
                <strong className="text-[#323325]">AnkiConnect</strong>{" "}
                を入れるだけで単語同期・産出カード作成・AI動的例文・Voyage学習距離の自動集計が使えます。
              </p>

              <div className="bg-[#f4f0e9] border border-[#c9cbb6] rounded-[16px] p-4 space-y-3 text-[13px] text-[#323325]">
                <div className="font-bold flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[#55563f]" />
                  AnkiConnect の入れ方（初回のみ）
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-[12.5px] text-[#55563f]">
                  <li>Anki を開き、上部メニューの「ツール」→「アドオン」を開く</li>
                  <li>「新たにアドオンを取得」を押し、コードに <code className="px-2 py-0.5 rounded bg-white border border-[#c9cbb6] font-mono font-bold text-[#323325] select-all">2055492159</code> を入力して OK</li>
                  <li>Anki を一度終了して、もう一度起動した状態で下のボタンを押す</li>
                </ol>

                <button
                  type="button"
                  onClick={handleTestAndSetupAnki}
                  disabled={testingAnki}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[12px] bg-[#55563f] hover:bg-[#434431] text-white text-[13px] font-bold cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${testingAnki ? "animate-spin" : ""}`} />
                  {testingAnki
                    ? "Anki に接続して初期設定中..."
                    : "Anki 接続テスト＆自動初期設定を実行"}
                </button>

                {ankiStatus && (
                  <div
                    className={`flex items-start gap-2 rounded-[10px] px-3 py-2.5 text-[12px] font-medium border ${
                      ankiStatus.ok
                        ? "bg-[#e4f6ee] border-[#b4e2cf] text-[#008658]"
                        : "bg-[#fef2f2] border-[#f5c6c2] text-[#a62b22]"
                    }`}
                  >
                    {ankiStatus.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{ankiStatus.text}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-[13px] font-medium text-[#7c7d6b] hover:text-[#323325] cursor-pointer"
                >
                  ← 戻る
                </button>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="text-[12.5px] font-medium text-[#7c7d6b] hover:text-[#323325] cursor-pointer"
                  >
                    あとで設定する
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-[15px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold cursor-pointer"
                  >
                    次へ：記事ジャンル
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <p className="text-[14px] text-[#55563f] leading-relaxed">
                読みたい英語記事のジャンルを複数選んでください。あとから設定画面で、お気に入りの海外メディアやRSSも自由に追加できます。
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ARTICLE_PRESETS.map((preset) => {
                  const active = presetIds.includes(preset.id);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => togglePreset(preset.id)}
                      className={`text-left p-3.5 rounded-[14px] border transition-colors cursor-pointer ${
                        active
                          ? "bg-[#faf6d8] border-[#55563f]"
                          : "bg-[#f4f0e9] border-[#c9cbb6] hover:bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-bold text-[#323325]">
                          {preset.label}
                        </span>
                        {active && (
                          <span className="w-5 h-5 rounded-full bg-[#55563f] text-[#f3eba8] grid place-items-center shrink-0">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-[#7c7d6b] mt-1 leading-snug">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <label className="text-[12px] font-bold text-[#323325]">
                  その他に読みたいテーマがあれば自由入力（任意）
                </label>
                <input
                  type="text"
                  value={customTopic}
                  onChange={(e) => setCustomTopic(e.target.value)}
                  placeholder="例：映画批評、建築デザイン、サッカー戦術、スタートアップ投資..."
                  className="w-full px-3.5 py-2.5 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13.5px] text-[#323325] focus:bg-white focus:outline-none focus:border-[#55563f]"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-[13px] font-medium text-[#7c7d6b] hover:text-[#323325] cursor-pointer"
                >
                  ← 戻る
                </button>
                <button
                  type="button"
                  onClick={handleFinish}
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-[15px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4" />
                  {saving ? "保存中..." : "Otya English を始める"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
