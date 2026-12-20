"use client";

import { memo, useState } from "react";
import {
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  AlertCircle,
  HelpCircle,
} from "lucide-react";
import type { AnkiSettings, DeckConfig, SheetsSettings } from "@/lib/types";

interface SettingsTabProps {
  ankiSettings: AnkiSettings;
  sheetsSettings: SheetsSettings;
  onSaveSettings: (next: AnkiSettings) => Promise<void>;
  onSaveSheetsSettings: (next: SheetsSettings) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onSyncSheetsNow: (customUrl?: string) => Promise<void>;
  syncing: boolean;
  syncingSheets: boolean;
}

interface DeckInspection {
  fields: string[];
  sampleValues: Record<string, string>;
  reviewCardCount: number;
  suggestedWordField?: string;
  suggestedMeaningField?: string;
}

function EditorialSwitch({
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
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer ${
        checked ? "bg-[#55563f]" : "bg-[#c9cbb6]"
      }`}
    >
      <span
        className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-[0_1px_2px_rgba(23,33,28,0.22)] transition-transform duration-200 ${
          checked ? "translate-x-[18px]" : "translate-x-[2px]"
        }`}
      />
    </button>
  );
}

function SettingsTab({
  ankiSettings,
  sheetsSettings,
  onSaveSettings,
  onSaveSheetsSettings,
  onSyncNow,
  onSyncSheetsNow,
  syncing,
  syncingSheets,
}: SettingsTabProps) {
  const [prevAnkiSettings, setPrevAnkiSettings] = useState(ankiSettings);
  const [prevSheetsSettings, setPrevSheetsSettings] = useState(sheetsSettings);
  const [url, setUrl] = useState(ankiSettings.ankiConnectUrl);
  const [decks, setDecks] = useState<DeckConfig[]>(ankiSettings.decks);
  const [sheetUrl, setSheetUrl] = useState(sheetsSettings.spreadsheetUrl);

  if (prevAnkiSettings !== ankiSettings) {
    setPrevAnkiSettings(ankiSettings);
    setUrl(ankiSettings.ankiConnectUrl);
    setDecks(ankiSettings.decks);
  }

  if (prevSheetsSettings !== sheetsSettings) {
    setPrevSheetsSettings(sheetsSettings);
    setSheetUrl(sheetsSettings.spreadsheetUrl);
  }

  const [availableDecks, setAvailableDecks] = useState<string[]>([]);
  const [loadingDecks, setLoadingDecks] = useState(false);
  const [inspections, setInspections] = useState<
    Record<string, DeckInspection>
  >({});
  const [inspectingIndex, setInspectingIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const fetchAnkiDecks = async () => {
    setLoadingDecks(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/anki/inspect?url=${encodeURIComponent(url)}`
      );
      const data = await res.json();
      if (!res.ok)
        throw new Error(data.error || "デッキ一覧の取得に失敗しました");
      setAvailableDecks(data.decks || []);
      setMessage({
        type: "success",
        text: `Ankiから ${data.decks.length} 件のデッキを取得しました。`,
      });
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "接続に失敗しました",
      });
    } finally {
      setLoadingDecks(false);
    }
  };

  const inspectDeck = async (index: number, deckName: string) => {
    if (!deckName.trim()) return;
    setInspectingIndex(index);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/anki/inspect?url=${encodeURIComponent(url)}&deck=${encodeURIComponent(deckName)}`
      );
      const data = await res.json();
      if (!res.ok)
        throw new Error(data.error || "フィールド取得に失敗しました");

      const info: DeckInspection = {
        fields: data.fields || [],
        sampleValues: data.sampleValues || {},
        reviewCardCount: data.reviewCardCount ?? 0,
        suggestedWordField: data.suggestedWordField || "",
        suggestedMeaningField: data.suggestedMeaningField || "",
      };
      setInspections((prev) => ({ ...prev, [deckName]: info }));

      if (info.fields.length > 0) {
        setDecks((prev) =>
          prev.map((d, i) => {
            if (i !== index) return d;
            const validWord = d.wordField && info.fields.includes(d.wordField);
            const validMeaning =
              d.meaningField && info.fields.includes(d.meaningField);
            return {
              ...d,
              wordField: validWord
                ? d.wordField
                : info.suggestedWordField || info.fields[0] || "",
              meaningField: validMeaning
                ? d.meaningField
                : info.suggestedMeaningField ||
                  info.fields[1] ||
                  info.fields[0] ||
                  "",
            };
          })
        );
      }
    } catch (err) {
      setMessage({
        type: "error",
        text:
          err instanceof Error ? err.message : "フィールド取得に失敗しました",
      });
    } finally {
      setInspectingIndex(null);
    }
  };

  const addDeckRow = () => {
    const unusedDeck =
      availableDecks.find((name) => !decks.some((d) => d.deckName === name)) ||
      "";
    const nextIndex = decks.length;
    setDecks((prev) => [
      ...prev,
      {
        deckName: unusedDeck,
        wordField: "",
        meaningField: "",
        enabled: true,
      },
    ]);
    if (unusedDeck) {
      void inspectDeck(nextIndex, unusedDeck);
    }
  };

  const updateDeck = (index: number, patch: Partial<DeckConfig>) => {
    setDecks((prev) =>
      prev.map((d, i) => (i === index ? { ...d, ...patch } : d))
    );
  };

  const removeDeck = (index: number) => {
    setDecks((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const cleanedDecks = decks.filter((d) => d.deckName.trim().length > 0);
      await onSaveSettings({
        ankiConnectUrl: url.trim() || "http://localhost:8765",
        decks: cleanedDecks,
      });
      setDecks(cleanedDecks);
      setMessage({
        type: "success",
        text: "Anki設定を保存しました。「今すぐAnki同期」を押して単語を取り込んでください。",
      });
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "保存に失敗しました",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndSyncAnki = async () => {
    setMessage(null);
    try {
      const cleanedDecks = decks.filter((d) => d.deckName.trim().length > 0);
      await onSaveSettings({
        ankiConnectUrl: url.trim() || "http://localhost:8765",
        decks: cleanedDecks,
      });
      setDecks(cleanedDecks);
      await onSyncNow();
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "同期に失敗しました",
      });
    }
  };

  const handleSaveAndSyncSheets = async () => {
    setMessage(null);
    try {
      await onSaveSheetsSettings({ spreadsheetUrl: sheetUrl.trim() });
      await onSyncSheetsNow(sheetUrl.trim());
    } catch (err) {
      setMessage({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "スプレッドシート同期に失敗しました",
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Google Sheets */}
      <div className="space-y-2">
        <div className="ed-kicker px-1">Google Sheets — 構文ストック</div>
        <div className="ed-card divide-y divide-[#d8dfd9]">
          <div className="px-5 py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-semibold text-[#17211c]">
                  スプレッドシート URL
                </div>
                <p className="text-[12px] text-[#5c6b62]">
                  共有設定「リンクを知っている全員（閲覧者）」のシートから構文を取り込みます
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveAndSyncSheets}
                disabled={syncingSheets || !sheetUrl.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[7px] bg-[#55563f] hover:bg-[#55563f] active:scale-[0.98] text-white text-[12.5px] font-medium transition-all disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    syncingSheets ? "animate-spin" : ""
                  }`}
                />
                {syncingSheets ? "同期中..." : "構文を同期"}
              </button>
            </div>
            <input
              type="text"
              value={sheetUrl}
              onChange={(e) => setSheetUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="w-full rounded-[7px] bg-[#f4f0e9] focus:bg-white border border-[#c9cbb6] focus:border-[#55563f] focus:ring-2 focus:ring-[#55563f]/12 px-3 py-2 text-[12px] font-mono text-[#17211c] focus:outline-none transition-all"
            />
          </div>
        </div>
      </div>

      {/* Section 2: AnkiConnect */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <div className="ed-kicker">AnkiConnect — 学習済み単語同期</div>
          <details className="text-[12px] text-[#55563f]">
            <summary className="cursor-pointer select-none inline-flex items-center gap-1 font-medium list-none hover:underline">
              <HelpCircle className="w-3.5 h-3.5" />
              事前準備ガイド
            </summary>
            <div className="mt-2 p-4 rounded-[10px] bg-white border border-[#c9cbb6] shadow-md text-[#17211c] text-[12px] space-y-1.5 max-w-md">
              <p>1. Macで Anki アプリを起動します。</p>
              <p>
                2. Anki「ツール」→「アドオン」でコード{" "}
                <code className="bg-[#f4f0e9] px-1.5 py-0.5 rounded font-mono">
                  2055492159
                </code>{" "}
                を導入し再起動します。
              </p>
              <p>
                3. 下のボタンでデッキとフィールドを選び、保存→同期します（学習済み・学習中カードを取得、フィールド名は自動判定されます）。
              </p>
            </div>
          </details>
        </div>

        <div className="ed-card divide-y divide-[#d8dfd9]">
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[14px] font-semibold text-[#17211c]">
                AnkiConnect URL
              </label>
              <p className="text-[12px] text-[#5c6b62]">
                通常は初期値（http://localhost:8765）のまま利用できます
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-56 rounded-[7px] bg-[#f4f0e9] focus:bg-white border border-[#c9cbb6] focus:border-[#55563f] px-3 py-1.5 text-[12.5px] font-mono text-[#17211c] focus:outline-none"
              />
              <button
                type="button"
                onClick={fetchAnkiDecks}
                disabled={loadingDecks}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[7px] bg-[#f4f0e9] hover:bg-[#faf6d8] border border-[#c9cbb6] hover:border-[#55563f] text-[#55563f] text-[12px] font-medium transition-colors disabled:opacity-45 cursor-pointer"
              >
                {loadingDecks ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                デッキ一覧を取得
              </button>
            </div>
          </div>

          {/* Deck Rows */}
          <div className="px-5 py-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[14px] font-semibold text-[#17211c]">
                  同期するデッキとフィールド
                </div>
                <p className="text-[12px] text-[#5c6b62]">
                  複数デッキを登録できます
                </p>
              </div>
              <button
                type="button"
                onClick={addDeckRow}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[7px] bg-[#faf6d8] hover:bg-[#d3e2d8] text-[#55563f] text-[12px] font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                デッキを追加
              </button>
            </div>

            {decks.length === 0 ? (
              <div className="text-center py-8 rounded-[8px] bg-[#f4f0e9] border border-dashed border-[#c9cbb6] text-[13px] text-[#5c6b62]">
                まだデッキが登録されていません。「デッキを追加」から追加してください。
              </div>
            ) : (
              <div className="space-y-3">
                {decks.map((deck, index) => {
                  const info = inspections[deck.deckName];
                  return (
                    <div
                      key={index}
                      className="rounded-[10px] bg-[#f4f0e9] border border-[#d8dfd9] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <EditorialSwitch
                            checked={deck.enabled}
                            onChange={(val) =>
                              updateDeck(index, { enabled: val })
                            }
                            label="このデッキを同期"
                          />
                          <span className="text-[13px] font-medium text-[#17211c]">
                            同期を有効にする
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => inspectDeck(index, deck.deckName)}
                            disabled={
                              !deck.deckName.trim() || inspectingIndex === index
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[6px] bg-white border border-[#c9cbb6] text-[12px] font-medium text-[#17211c] hover:bg-[#faf6d8] disabled:opacity-45 cursor-pointer"
                          >
                            {inspectingIndex === index ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Search className="w-3 h-3" />
                            )}
                            フィールド取得
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDeck(index)}
                            className="p-1.5 rounded-[6px] text-[#5c6b62] hover:text-[#9b2c2c] hover:bg-[#f9ecec] transition-colors cursor-pointer"
                            title="削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[#5c6b62] mb-1">
                            デッキ名
                          </label>
                          {availableDecks.length > 0 ? (
                            <select
                              value={deck.deckName}
                              onChange={(e) => {
                                const nextDeck = e.target.value;
                                updateDeck(index, {
                                  deckName: nextDeck,
                                  wordField: "",
                                  meaningField: "",
                                });
                                if (nextDeck) {
                                  void inspectDeck(index, nextDeck);
                                }
                              }}
                              className="w-full rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-2 text-[13px] text-[#17211c] focus:outline-none focus:border-[#55563f]"
                            >
                              <option value="">-- 選択 --</option>
                              {availableDecks.map((name) => (
                                <option key={name} value={name}>
                                  {name}
                                </option>
                              ))}
                              {deck.deckName &&
                                !availableDecks.includes(deck.deckName) && (
                                  <option value={deck.deckName}>
                                    {deck.deckName}
                                  </option>
                                )}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={deck.deckName}
                              onChange={(e) =>
                                updateDeck(index, { deckName: e.target.value })
                              }
                              placeholder="例: English::TOEIC"
                              className="w-full rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-2 text-[13px] text-[#17211c] focus:outline-none focus:border-[#55563f]"
                            />
                          )}
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-[#5c6b62] mb-1">
                            英単語フィールド
                          </label>
                          {info && info.fields.length > 0 ? (
                            <select
                              value={deck.wordField}
                              onChange={(e) =>
                                updateDeck(index, { wordField: e.target.value })
                              }
                              className="w-full rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-2 text-[13px] text-[#17211c] focus:outline-none focus:border-[#55563f]"
                            >
                              {info.fields.map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                  {info.sampleValues[f]
                                    ? ` (${info.sampleValues[f].slice(0, 18)})`
                                    : ""}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={deck.wordField}
                              onChange={(e) =>
                                updateDeck(index, { wordField: e.target.value })
                              }
                              placeholder="Front / Word"
                              className="w-full rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-2 text-[13px] text-[#17211c] focus:outline-none focus:border-[#55563f]"
                            />
                          )}
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-[#5c6b62] mb-1">
                            日本語の意味フィールド
                          </label>
                          {info && info.fields.length > 0 ? (
                            <select
                              value={deck.meaningField}
                              onChange={(e) =>
                                updateDeck(index, {
                                  meaningField: e.target.value,
                                })
                              }
                              className="w-full rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-2 text-[13px] text-[#17211c] focus:outline-none focus:border-[#55563f]"
                            >
                              {info.fields.map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                  {info.sampleValues[f]
                                    ? ` (${info.sampleValues[f].slice(0, 18)})`
                                    : ""}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={deck.meaningField}
                              onChange={(e) =>
                                updateDeck(index, {
                                  meaningField: e.target.value,
                                })
                              }
                              placeholder="Back / Meaning"
                              className="w-full rounded-[7px] bg-white border border-[#c9cbb6] px-3 py-2 text-[13px] text-[#17211c] focus:outline-none focus:border-[#55563f]"
                            />
                          )}
                        </div>
                      </div>

                      {info && (
                        <p className="text-[12px] text-[#55563f] bg-[#e4f6ee] border border-[#b4e2cf] rounded-[6px] px-3 py-1.5">
                          学習済み・学習中カード:{" "}
                          <strong className="tabular-nums">
                            {info.reviewCardCount} 件
                          </strong>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {message && (
              <div
                className={`flex items-center gap-2 rounded-[8px] px-3.5 py-2.5 text-[13px] font-medium border ${
                  message.type === "success"
                    ? "bg-[#faf6d8] border-[#b4e2cf] text-[#55563f]"
                    : "bg-[#f9ecec] border-[#e2bcbc] text-[#9b2c2c]"
                }`}
              >
                {message.type === "success" ? (
                  <Check className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{message.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-[7px] bg-[#55563f] hover:bg-[#55563f] active:scale-[0.98] text-white text-[13px] font-medium transition-all disabled:opacity-45 cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                設定を保存
              </button>

              <button
                type="button"
                onClick={handleSaveAndSyncAnki}
                disabled={syncing || saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#f4f0e9] hover:bg-[#faf6d8] border border-[#c9cbb6] hover:border-[#55563f] text-[#55563f] text-[13px] font-medium transition-colors disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
                />
                今すぐAnki同期
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(SettingsTab);
