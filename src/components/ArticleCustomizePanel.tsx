"use client";

import { memo, useState } from "react";
import { Check, ExternalLink, KeyRound, Plus, Rss, Save, Trash2 } from "lucide-react";
import {
  ARTICLE_PRESETS,
  type CustomArticleSource,
  type ReaderSettings,
} from "@/lib/readerTypes";

interface ArticleCustomizePanelProps {
  aiInfo: { hasKey: boolean; keyHint: string; model: string };
  readerSettings: ReaderSettings;
  onSaveUnified: (payload: {
    ai?: { geminiApiKey?: string; model?: string };
    reader?: ReaderSettings;
  }) => Promise<void>;
}

function ArticleCustomizePanel({
  aiInfo,
  readerSettings,
  onSaveUnified,
}: ArticleCustomizePanelProps) {
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(aiInfo.model || "gemini-3.8-flash");
  const [presetIds, setPresetIds] = useState<string[]>(readerSettings.presetIds);
  const [customSources, setCustomSources] = useState<CustomArticleSource[]>(
    readerSettings.customSources
  );
  const [obsidianDir, setObsidianDir] = useState(readerSettings.obsidianArticlesDir);
  const [exportDir, setExportDir] = useState(readerSettings.exportDir);
  const [azureSpeechKey, setAzureSpeechKey] = useState(
    readerSettings.azureSpeechKey || ""
  );
  const [azureSpeechRegion, setAzureSpeechRegion] = useState(
    readerSettings.azureSpeechRegion || ""
  );

  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"topic" | "rss" | "site">("topic");
  const [newValue, setNewValue] = useState("");

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const togglePreset = (id: string) => {
    setPresetIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const addCustomSource = () => {
    const name = newName.trim();
    const value = newValue.trim() || name;
    if (!name) return;
    setCustomSources((prev) => [
      ...prev,
      {
        id: `src_${Date.now()}`,
        name,
        type: newType,
        value,
        enabled: true,
      },
    ]);
    setNewName("");
    setNewValue("");
  };

  const handleSave = async () => {
    setSaving(true);
    setMsg(null);
    try {
      await onSaveUnified({
        ai: {
          ...(apiKey.trim() ? { geminiApiKey: apiKey.trim() } : {}),
          model: model.trim() || "gemini-3.8-flash",
        },
        reader: {
          presetIds,
          customSources,
          obsidianArticlesDir: obsidianDir.trim(),
          exportDir: exportDir.trim(),
          azureSpeechKey: azureSpeechKey.trim(),
          azureSpeechRegion: azureSpeechRegion.trim(),
        },
      });
      setApiKey("");
      setMsg("基本設定・記事カスタマイズを保存しました。");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "保存に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* AI API Key Card */}
      <section className="ed-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#c9cbb6]">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#55563f]" />
            <h2 className="font-display text-[22px] text-[#323325]">
              Gemini AI 設定
            </h2>
          </div>
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-bold text-[#55563f] hover:underline"
          >
            Google AI Studio でAPIキー取得
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-[12px] font-bold text-[#323325]">
              Gemini API キー{" "}
              <span className="font-normal text-[#7c7d6b]">
                {aiInfo.hasKey ? `（設定済み: ${aiInfo.keyHint}）` : "（未設定）"}
              </span>
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="AIzaSy... （変更しない場合は空欄）"
              className="w-full px-3.5 py-2.5 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13.5px] text-[#323325] focus:bg-white focus:outline-none focus:border-[#55563f]"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-[12px] font-bold text-[#323325]">
              使用モデル
            </label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="gemini-3.8-flash"
              className="w-full px-3.5 py-2.5 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13.5px] text-[#323325] focus:bg-white focus:outline-none focus:border-[#55563f]"
            />
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {["gemini-3.8-flash", "gemini-3.1-pro-preview", "gemini-3.5-flash-lite"].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModel(m)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                    model === m
                      ? "bg-[#55563f] text-[#faf6d8] border-[#55563f]"
                      : "bg-[#f4f0e9] text-[#55563f] border-[#c9cbb6] hover:bg-white"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Article Interests & Custom Sources Card */}
      <section className="ed-card p-6 space-y-5">
        <div className="pb-3 border-b border-[#c9cbb6]">
          <div className="flex items-center gap-2">
            <Rss className="w-4 h-4 text-[#55563f]" />
            <h2 className="font-display text-[22px] text-[#323325]">
              記事ジャンルのカスタマイズ（English Reader）
            </h2>
          </div>
          <p className="text-[12.5px] text-[#7c7d6b] mt-1">
            興味のあるプリセットを選ぶほか、好きなトピック・海外メディアURL・RSSフィードを自由に追加できます。
          </p>
        </div>

        {/* Presets */}
        <div className="space-y-2">
          <div className="ed-kicker">プリセットジャンル</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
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
                    <span className="text-[13px] font-bold text-[#323325]">
                      {preset.label}
                    </span>
                    {active && (
                      <span className="w-4 h-4 rounded-full bg-[#55563f] text-[#f3eba8] grid place-items-center">
                        <Check className="w-2.5 h-2.5" />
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
        </div>

        {/* Custom Sources */}
        <div className="space-y-3 pt-2 border-t border-[#c9cbb6]">
          <div className="ed-kicker">
            マイ・カスタムソース（トピック / RSS / メディアURL）
          </div>

          {customSources.length > 0 && (
            <div className="space-y-2">
              {customSources.map((src) => (
                <div
                  key={src.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={src.enabled}
                      onChange={() =>
                        setCustomSources((prev) =>
                          prev.map((x) =>
                            x.id === src.id ? { ...x, enabled: !x.enabled } : x
                          )
                        )
                      }
                      className="accent-[#55563f] cursor-pointer"
                    />
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-white border border-[#c9cbb6] text-[#55563f]">
                      {src.type === "rss"
                        ? "RSS"
                        : src.type === "site"
                        ? "メディア"
                        : "トピック"}
                    </span>
                    <span className="text-[13px] font-bold text-[#323325]">
                      {src.name}
                    </span>
                    <span className="text-[12px] text-[#7c7d6b] truncate">
                      {src.value}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCustomSources((prev) => prev.filter((x) => x.id !== src.id))
                    }
                    className="p-1.5 rounded-full text-[#7c7d6b] hover:text-[#a62b22] hover:bg-white cursor-pointer"
                    aria-label="削除"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-[140px_1fr_1.4fr_auto] gap-2">
            <select
              value={newType}
              onChange={(e) =>
                setNewType(e.target.value as "topic" | "rss" | "site")
              }
              className="px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13px] text-[#323325]"
            >
              <option value="topic">自由トピック</option>
              <option value="rss">RSS フィード</option>
              <option value="site">メディアURL</option>
            </select>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="表示名（例: 映画批評 / The Atlantic）"
              className="px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13px] text-[#323325] focus:bg-white focus:outline-none focus:border-[#55563f]"
            />
            <input
              type="text"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              placeholder={
                newType === "rss"
                  ? "https://example.com/feed.xml"
                  : newType === "site"
                  ? "https://example.com"
                  : "詳しいキーワード（例: film criticism, cinema history）"
              }
              className="px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13px] text-[#323325] focus:bg-white focus:outline-none focus:border-[#55563f]"
            />
            <button
              type="button"
              onClick={addCustomSource}
              className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded-[12px] bg-white hover:bg-[#faf6d8] border border-[#c9cbb6] text-[12.5px] font-bold text-[#323325] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              追加
            </button>
          </div>
        </div>

        {/* Optional Local Folders */}
        <details className="pt-2 border-t border-[#c9cbb6]">
          <summary className="text-[12.5px] font-bold text-[#55563f] cursor-pointer">
            高度な設定：Obsidian フォルダ・CSV出力先（任意）
          </summary>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
            <div className="space-y-1">
              <label className="text-[12px] font-bold text-[#323325]">
                Obsidian 記事フォルダ（空欄ならアプリ内蔵フォルダを使用）
              </label>
              <input
                type="text"
                value={obsidianDir}
                onChange={(e) => setObsidianDir(e.target.value)}
                placeholder="例: /Users/you/Obsidian/English Articles"
                className="w-full px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[12.5px] text-[#323325]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-bold text-[#323325]">
                Anki CSV 出力フォルダ（空欄ならデスクトップの「Otya English Anki CSV」を使用）
              </label>
              <input
                type="text"
                value={exportDir}
                onChange={(e) => setExportDir(e.target.value)}
                placeholder="例: /Users/you/Desktop/Otya English Anki CSV"
                className="w-full px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[12.5px] text-[#323325]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-bold text-[#323325]">
                Microsoft Azure Speech キー（任意・設定時はAnki音声をAzure Neural TTSで生成）
              </label>
              <input
                type="password"
                value={azureSpeechKey}
                onChange={(e) => setAzureSpeechKey(e.target.value)}
                placeholder="Azure Speech APIキー（空欄ならGemini AI音声を使用）"
                className="w-full px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[12.5px] text-[#323325]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-bold text-[#323325]">
                Azure Speech リージョン
              </label>
              <input
                type="text"
                value={azureSpeechRegion}
                onChange={(e) => setAzureSpeechRegion(e.target.value)}
                placeholder="例: japanwest / japaneast / eastus"
                className="w-full px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[12.5px] text-[#323325]"
              />
            </div>
          </div>
        </details>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-[12.5px] text-[#008658] font-bold">
            {msg || ""}
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-[15px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13px] font-bold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving ? "保存中..." : "AI・記事設定を保存"}
          </button>
        </div>
      </section>
    </div>
  );
}

export default memo(ArticleCustomizePanel);
