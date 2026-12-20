"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Compass,
  MessageSquare,
  PenTool,
  RefreshCw,
  Settings,
  Table2,
  X,
} from "lucide-react";
import type {
  AnkiSettings,
  PracticeDefaults,
  SheetsSettings,
} from "@/lib/types";
import {
  DEFAULT_READER_SETTINGS,
  type ReaderSettings,
} from "@/lib/readerTypes";
import ReaderWorkspace from "./ReaderWorkspace";
import DiscussWorkspace from "./DiscussWorkspace";
import VoyageWorkspace from "./VoyageWorkspace";
import PracticeTab from "./PracticeTab";
import SpeakingTab from "./SpeakingTab";
import HistoryTab from "./HistoryTab";
import WordsTab from "./WordsTab";
import SettingsTab from "./SettingsTab";
import AnkiRefresherPanel from "./AnkiRefresherPanel";
import ArticleCustomizePanel from "./ArticleCustomizePanel";
import OnboardingModal from "./OnboardingModal";
import { MotionTabs, MotionButton } from "./ui/MotionControls";

type AppMode = "reader" | "vocab" | "discuss" | "voyage" | "settings";
type VocabTabId = "practice" | "speaking" | "history" | "words";

export interface DashboardStats {
  totalWords: number;
  eligibleWords?: number;
  unjudgedWords?: number;
  dueWords: number;
  masteredWords: number;
  totalPatterns: number;
  duePatterns: number;
  masteredPatterns: number;
  totalPractices: number;
  deckCounts: Array<{ deck_name: string; count: number }>;
}

const VOCAB_TABS: Array<{ id: VocabTabId; label: string; en: string }> = [
  { id: "practice", label: "練習", en: "Practice" },
  { id: "speaking", label: "4/3/2スピーキング", en: "Fluency" },
  { id: "history", label: "履歴", en: "Archive" },
  { id: "words", label: "単語・構文", en: "Lexicon" },
];

export default function AppShell() {
  const [appMode, setAppMode] = useState<AppMode>("reader");
  const [vocabTab, setVocabTab] = useState<VocabTabId>("practice");

  // Lazy-mount and keep workspaces/tabs alive so switching is 0ms with zero re-fetch
  const [visitedModes, setVisitedModes] = useState<Record<AppMode, boolean>>({
    reader: true,
    vocab: false,
    discuss: false,
    voyage: false,
    settings: false,
  });
  const [visitedVocabTabs, setVisitedVocabTabs] = useState<
    Record<VocabTabId, boolean>
  >({
    practice: true,
    speaking: false,
    history: false,
    words: false,
  });

  const switchAppMode = useCallback((next: AppMode) => {
    setAppMode(next);
    setVisitedModes((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
  }, []);

  const switchVocabTab = useCallback((next: VocabTabId) => {
    setVocabTab(next);
    setVisitedVocabTabs((prev) =>
      prev[next] ? prev : { ...prev, [next]: true }
    );
  }, []);

  const [apiKeyConfigured, setApiKeyConfigured] = useState(true);
  const [aiInfo, setAiInfo] = useState({
    hasKey: false,
    keyHint: "",
    model: "gemini-3.8-flash",
    onboardingDone: true,
  });
  const [readerSettings, setReaderSettings] = useState<ReaderSettings>(
    DEFAULT_READER_SETTINGS
  );

  const [stats, setStats] = useState<DashboardStats>({
    totalWords: 0,
    dueWords: 0,
    masteredWords: 0,
    totalPatterns: 0,
    duePatterns: 0,
    masteredPatterns: 0,
    totalPractices: 0,
    deckCounts: [],
  });
  const [ankiSettings, setAnkiSettings] = useState<AnkiSettings>({
    ankiConnectUrl: "http://localhost:8765",
    decks: [],
  });
  const [sheetsSettings, setSheetsSettings] = useState<SheetsSettings>({
    spreadsheetUrl: "",
  });
  const [practiceDefaults, setPracticeDefaults] = useState<PracticeDefaults>({
    selectedDecks: [],
    wordCount: 3,
    tone: "daily",
    includePattern: true,
    socraticMode: false,
    hideTargets: true,
  });
  const [loaded, setLoaded] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadInitialData = useCallback(async () => {
    try {
      const settingsRes = await fetch("/api/settings?includeStats=1");
      if (settingsRes.ok) {
        const cfg = await settingsRes.json();
        setAnkiSettings(cfg.anki);
        if (cfg.sheets) setSheetsSettings(cfg.sheets);
        setPracticeDefaults(cfg.practice);
        if (cfg.ai) {
          setAiInfo(cfg.ai);
          setApiKeyConfigured(Boolean(cfg.ai.hasKey));
        }
        if (cfg.reader) setReaderSettings(cfg.reader);
        if (cfg.stats) setStats(cfg.stats);
      }
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const handleSyncAnki = useCallback(async () => {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await fetch("/api/anki/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ankiとの同期に失敗しました");
      if (data.stats) setStats(data.stats);
      if (data.anki) setAnkiSettings(data.anki);
      setRefreshKey((k) => k + 1);
      const autoNote =
        data.autoFixedCount > 0
          ? `（${data.autoFixedCount}デッキのフィールド名を自動補正）`
          : "";
      setBanner({
        type: "success",
        text: `Anki同期完了 — ${data.synced}語を処理（新規 ${data.added} / 更新 ${data.updated}）${autoNote}`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "同期に失敗しました",
      });
    } finally {
      setSyncing(false);
    }
  }, []);

  const handleSyncSheets = useCallback(async (customUrl?: string) => {
    setSyncingSheets(true);
    setBanner(null);
    try {
      const res = await fetch("/api/sheets/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(customUrl ? { spreadsheetUrl: customUrl } : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "スプレッドシートの同期に失敗しました");
      }
      if (data.stats) setStats(data.stats);
      setRefreshKey((k) => k + 1);
      setBanner({
        type: "success",
        text: `構文シート同期完了 — ${data.synced}件を処理（新規 ${data.added} / 更新 ${data.updated}）`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "構文同期に失敗しました",
      });
    } finally {
      setSyncingSheets(false);
    }
  }, []);

  const handleSaveAnkiSettings = useCallback(async (next: AnkiSettings) => {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ anki: next }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "設定の保存に失敗しました");
    setAnkiSettings(data.anki);
  }, []);

  const handleSaveSheetsSettings = useCallback(async (next: SheetsSettings) => {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sheets: next }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "設定の保存に失敗しました");
    if (data.sheets) setSheetsSettings(data.sheets);
  }, []);

  const handleSaveUnified = useCallback(
    async (payload: {
      ai?: { geminiApiKey?: string; model?: string; onboardingDone?: boolean };
      reader?: ReaderSettings;
    }) => {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "設定の保存に失敗しました");
      if (data.ai) {
        setAiInfo(data.ai);
        setApiKeyConfigured(Boolean(data.ai.hasKey));
      }
      if (data.reader) setReaderSettings(data.reader);
    },
    []
  );

  const handleUpdatePracticeDefaults = useCallback(
    async (next: PracticeDefaults) => {
      setPracticeDefaults(next);
      await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ practice: next }),
      }).catch(() => {});
    },
    []
  );

  const refreshStats = useCallback(async (nextStats?: DashboardStats) => {
    setRefreshKey((k) => k + 1);
    if (nextStats) {
      setStats(nextStats);
      return;
    }
    const res = await fetch("/api/status");
    if (res.ok) {
      const s = await res.json();
      setStats(s.stats);
    }
  }, []);

  const handleOpenSettings = useCallback(() => {
    switchAppMode("settings");
  }, [switchAppMode]);

  const [discussLaunch, setDiscussLaunch] = useState<{
    file: string;
    words: Array<{ expression: string; meaning: string }>;
    nonce: number;
  } | null>(null);

  const handleDiscussArticle = useCallback(
    (file: string, words: Array<{ expression: string; meaning: string }>) => {
      setDiscussLaunch({ file, words, nonce: Date.now() });
      switchAppMode("discuss");
    },
    [switchAppMode]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f0e9]">
      {/* Unified Otya English Desktop Studio Header */}
      <header className="otya-sticky-header sticky top-0 z-30 bg-[#f4f0e9]/95 backdrop-blur-md border-b border-[#c9cbb6]">
        <div className="max-w-[1540px] mx-auto px-5 sm:px-7 py-3 flex flex-wrap items-center justify-between gap-4">
          {/* Left: Brand Logo + Seamless In-App Mode Switcher */}
          <div className="flex items-center gap-4 sm:gap-5 min-w-0">
            <button
              type="button"
              onClick={() => switchAppMode("reader")}
              className="inline-flex items-center shrink-0 cursor-pointer"
              aria-label="Otya English"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/otya-logo-wide.png"
                alt="Otya English"
                decoding="async"
                className="h-8 w-auto brightness-105 contrast-106 mix-blend-multiply"
              />
            </button>

            <MotionTabs<"reader" | "vocab" | "discuss" | "voyage">
              aria-label="ワークスペース切替"
              size="md"
              value={appMode === "settings" ? null : appMode}
              onValueChange={(next) => switchAppMode(next)}
              highlightClassName="bg-[#f3eba8] border border-[#aaaaaa]/70 rounded-[11px]"
              activeTextClassName="text-[#323325]"
              inactiveTextClassName="text-[#55563f] hover:text-[#323325]"
              itemClassName="rounded-[11px]"
              className="bg-white/75 border border-[#c9cbb6] rounded-[15px]"
              options={[
                {
                  value: "reader",
                  label: "English Reader",
                  icon: <BookOpen className="w-3.5 h-3.5" />,
                },
                {
                  value: "vocab",
                  label: "Active Vocab",
                  icon: <PenTool className="w-3.5 h-3.5" />,
                },
                {
                  value: "discuss",
                  label: "記事ディスカッション",
                  icon: <MessageSquare className="w-3.5 h-3.5" />,
                },
                {
                  value: "voyage",
                  label: "Voyage",
                  icon: <Compass className="w-3.5 h-3.5" />,
                },
              ]}
            />
          </div>

          {/* Right: Stats + Sync + Settings */}
          <div className="flex items-center gap-2.5 sm:gap-3">
            {loaded && (
              <div className="hidden xl:flex items-center gap-4 text-[12px] text-[#7c7d6b] tabular-nums pr-2">
                <span className="inline-flex items-baseline gap-1.5">
                  <span>単語</span>
                  <strong className="font-display text-[21px] font-normal text-[#323325] leading-none">
                    {stats.totalWords}
                  </strong>
                </span>
                <span className="w-px h-4 bg-[#c9cbb6]" />
                <span className="inline-flex items-baseline gap-1.5">
                  <span>構文</span>
                  <strong className="font-display text-[21px] font-normal text-[#55563f] leading-none">
                    {stats.totalPatterns}
                  </strong>
                </span>
                <span className="w-px h-4 bg-[#c9cbb6]" />
                <span
                  className="inline-flex items-baseline gap-1.5"
                  title="産出語彙・構文の習得数（◎）"
                >
                  <span>産出習得</span>
                  <strong className="font-display text-[21px] font-normal text-[#008658] leading-none">
                    {stats.masteredWords + stats.masteredPatterns}
                  </strong>
                </span>
              </div>
            )}

            {appMode === "vocab" && (
              <>
                <MotionButton
                  onClick={() => handleSyncSheets()}
                  disabled={syncingSheets}
                  icon={
                    <Table2
                      className={`w-3.5 h-3.5 ${syncingSheets ? "animate-pulse" : ""}`}
                    />
                  }
                  iconPosition="start"
                  className="gap-1.5 px-3.5 py-2 rounded-[14px] bg-white/75 hover:bg-white border border-[#c9cbb6] hover:border-[#aaaaaa] text-[#55563f] text-[12px] font-bold"
                >
                  {syncingSheets ? "同期中..." : "構文同期"}
                </MotionButton>

                <MotionButton
                  onClick={handleSyncAnki}
                  disabled={syncing}
                  icon={
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
                    />
                  }
                  iconPosition="start"
                  className="gap-1.5 px-4 py-2 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[12px] font-bold"
                >
                  {syncing ? "同期中..." : "Anki同期"}
                </MotionButton>
              </>
            )}

            <MotionButton
              onClick={() =>
                switchAppMode(appMode === "settings" ? "reader" : "settings")
              }
              className={`p-2 rounded-[14px] border ${
                appMode === "settings"
                  ? "bg-[#55563f] border-[#55563f] text-[#f3eba8]"
                  : "bg-white/75 hover:bg-white border-[#c9cbb6] hover:border-[#aaaaaa] text-[#55563f]"
              }`}
              title="設定・記事カスタマイズ"
              aria-label="設定"
              icon={<Settings className="w-4 h-4" />}
              iconPosition="start"
            />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1540px] w-full mx-auto px-5 sm:px-7 py-5 space-y-5">
        {/* Missing API Key Banner */}
        {loaded && !apiKeyConfigured && appMode !== "settings" && (
          <div className="bg-[#faf6d8] border border-[#aaaaaa] rounded-[16px] px-5 py-3 text-[13px] text-[#323325] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#55563f] shrink-0" />
              <span>
                <strong>Gemini APIキーが未設定です。</strong>
                設定画面からキーを入力するとAI辞書・翻訳・英作文添削が使えるようになります。
              </span>
            </div>
            <button
              type="button"
              onClick={handleOpenSettings}
              className="px-3.5 py-1.5 rounded-[12px] bg-white border border-[#c9cbb6] text-[12px] font-bold text-[#323325] cursor-pointer"
            >
              設定を開く
            </button>
          </div>
        )}

        {/* Sync Notification Banner */}
        {banner && (
          <div
            className={`px-5 py-3 rounded-[15px] text-[13px] font-bold flex items-center justify-between gap-3 border ${
              banner.type === "success"
                ? "bg-[#e4f6ee] border-[#b4e2cf] text-[#008658]"
                : "bg-[#fef2f2] border-[#f5c6c2] text-[#a62b22]"
            }`}
          >
            <div className="flex items-center gap-2">
              {banner.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-[#008658]" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#a62b22]" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="p-1 rounded-full hover:bg-black/[0.06] cursor-pointer"
              aria-label="閉じる"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Single workspace wrapper preserves exact space-y-5 layout while keeping mounted panes alive */}
        {loaded && (
          <div>
            {/* MODE 1: ENGLISH READER */}
            {visitedModes.reader && (
              <div
                className={appMode === "reader" ? undefined : "hidden"}
                aria-hidden={appMode !== "reader"}
              >
                <ReaderWorkspace
                  key={readerSettings.obsidianArticlesDir}
                  readerSettings={readerSettings}
                  onVocabSynced={refreshStats}
                  onOpenSettings={handleOpenSettings}
                  onStartDiscussion={handleDiscussArticle}
                />
              </div>
            )}

            {/* MODE 2: ACTIVE VOCAB */}
            {visitedModes.vocab && (
              <div
                className={appMode === "vocab" ? "space-y-5" : "hidden"}
                aria-hidden={appMode !== "vocab"}
              >
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#c9cbb6]">
                  <MotionTabs<VocabTabId>
                    aria-label="Active Vocab セクション"
                    size="sm"
                    value={vocabTab}
                    onValueChange={switchVocabTab}
                    highlightClassName="bg-[#f3eba8] border border-[#aaaaaa]/65 rounded-[10px]"
                    activeTextClassName="text-[#323325]"
                    inactiveTextClassName="text-[#55563f] hover:text-[#323325]"
                    itemClassName="rounded-[10px]"
                    className="bg-white/75 border border-[#c9cbb6] rounded-[14px]"
                    options={VOCAB_TABS.map((tab) => ({
                      value: tab.id,
                      label: (
                        <span className="inline-flex items-baseline gap-1.5">
                          <span className="font-display text-[16px] leading-none font-normal">
                            {tab.en}
                          </span>
                          <span className="text-[11px] opacity-85">{tab.label}</span>
                        </span>
                      ),
                    }))}
                  />

                  <div className="hidden sm:flex items-center gap-3 text-[12px] text-[#7c7d6b] tabular-nums">
                    <span>履歴 {stats.totalPractices}件</span>
                    <span className="w-px h-3.5 bg-[#c9cbb6]" />
                    <span className="font-mono text-[11px]">{aiInfo.model}</span>
                  </div>
                </div>

                <div>
                  {visitedVocabTabs.practice && (
                    <div
                      className={vocabTab === "practice" ? undefined : "hidden"}
                      aria-hidden={vocabTab !== "practice"}
                    >
                      <PracticeTab
                        availableDecks={stats.deckCounts}
                        totalPatterns={stats.totalPatterns}
                        practiceDefaults={practiceDefaults}
                        onUpdateDefaults={handleUpdatePracticeDefaults}
                        onGraded={refreshStats}
                        apiKeyConfigured={apiKeyConfigured}
                        onGoToSettings={handleOpenSettings}
                      />
                    </div>
                  )}
                  {visitedVocabTabs.speaking && (
                    <div
                      className={vocabTab === "speaking" ? undefined : "hidden"}
                      aria-hidden={vocabTab !== "speaking"}
                    >
                      <SpeakingTab onSaved={refreshStats} />
                    </div>
                  )}
                  {visitedVocabTabs.history && (
                    <div
                      className={vocabTab === "history" ? undefined : "hidden"}
                      aria-hidden={vocabTab !== "history"}
                    >
                      <HistoryTab
                        refreshKey={refreshKey}
                        isActive={appMode === "vocab" && vocabTab === "history"}
                      />
                    </div>
                  )}
                  {visitedVocabTabs.words && (
                    <div
                      className={vocabTab === "words" ? undefined : "hidden"}
                      aria-hidden={vocabTab !== "words"}
                    >
                      <WordsTab
                        refreshKey={refreshKey}
                        onStatsChanged={refreshStats}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* MODE 3: SOCRATIC ARTICLE DISCUSSION */}
            {visitedModes.discuss && (
              <div
                className={appMode === "discuss" ? undefined : "hidden"}
                aria-hidden={appMode !== "discuss"}
              >
                <DiscussWorkspace
                  key={readerSettings.obsidianArticlesDir}
                  initialArticleFile={discussLaunch?.file ?? null}
                  initialTargetWords={discussLaunch?.words}
                  initialRequestNonce={discussLaunch?.nonce}
                  isActive={appMode === "discuss"}
                  apiKeyConfigured={apiKeyConfigured}
                  onOpenSettings={handleOpenSettings}
                />
              </div>
            )}

            {/* MODE 4: OTYA VOYAGE */}
            {visitedModes.voyage && (
              <div
                className={appMode === "voyage" ? undefined : "hidden"}
                aria-hidden={appMode !== "voyage"}
              >
                <VoyageWorkspace />
              </div>
            )}

            {/* MODE 5: UNIFIED SETTINGS */}
            {visitedModes.settings && (
              <div
                className={
                  appMode === "settings"
                    ? "max-w-[1060px] mx-auto space-y-6 pb-10"
                    : "hidden"
                }
                aria-hidden={appMode !== "settings"}
              >
                <div className="flex items-center justify-between pb-3 border-b border-[#c9cbb6]">
                  <div>
                    <h1 className="font-display text-[32px] text-[#323325] leading-none">
                      Settings &amp; Customization
                    </h1>
                    <p className="text-[13px] text-[#7c7d6b] mt-1">
                      APIキー・記事ジャンル・Ankiデッキ・構文シートを自由にカスタマイズできます
                    </p>
                  </div>
                </div>

                <ArticleCustomizePanel
                  aiInfo={aiInfo}
                  readerSettings={readerSettings}
                  onSaveUnified={handleSaveUnified}
                />

                <SettingsTab
                  ankiSettings={ankiSettings}
                  sheetsSettings={sheetsSettings}
                  onSaveSettings={handleSaveAnkiSettings}
                  onSaveSheetsSettings={handleSaveSheetsSettings}
                  onSyncNow={handleSyncAnki}
                  onSyncSheetsNow={handleSyncSheets}
                  syncing={syncing}
                  syncingSheets={syncingSheets}
                />

                <AnkiRefresherPanel
                  ankiConnectUrl={ankiSettings.ankiConnectUrl}
                />
              </div>
            )}
          </div>
        )}
      </main>

      {/* First-Run Onboarding Wizard */}
      {loaded && !aiInfo.onboardingDone && (
        <OnboardingModal
          initialReaderSettings={readerSettings}
          hasApiKey={aiInfo.hasKey}
          onComplete={async ({ geminiApiKey, reader }) => {
            await handleSaveUnified({
              ai: {
                ...(geminiApiKey ? { geminiApiKey } : {}),
                onboardingDone: true,
              },
              reader,
            });
          }}
        />
      )}
    </div>
  );
}
