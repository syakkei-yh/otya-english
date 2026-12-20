"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Keyboard,
  Loader2,
  Lock,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Timer,
} from "lucide-react";
import type { FluencySessionRecord } from "@/lib/types";

type FluencyInputMode = "speaking" | "typing";

const ROUND_CONFIGS = [
  {
    id: 0,
    label: "Round 1",
    minutes: 4,
    seconds: 240,
    hint: "まずは4分で全体像を出し切る",
    typingHint: "まずは4分で全体像を止めずに打ち切る",
  },
  {
    id: 1,
    label: "Round 2",
    minutes: 3,
    seconds: 180,
    hint: "同じ内容を3分に圧縮して話す",
    typingHint: "前を見ずに同じ内容を3分で圧縮して打ち直す",
  },
  {
    id: 2,
    label: "Round 3",
    minutes: 2,
    seconds: 120,
    hint: "同じ内容を2分で一気に話し切る",
    typingHint: "前を見ずに同じ内容を2分で一気に打ち切る",
  },
] as const;

const DOMAIN_OPTIONS = [
  { value: "TOEFL / Everyday", label: "TOEFL / 日常・意見" },
  { value: "Business / Work", label: "ビジネス・キャリア" },
  { value: "Law / AI / Society", label: "法務・AI・社会" },
];

interface RoundState {
  elapsedSec: number;
  transcript: string;
  audioUrl: string | null;
}

function countEnglishWords(text: string): number {
  const matches = text.match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)?/g);
  return matches ? matches.length : 0;
}

function calcWpm(words: number, elapsedSec: number, fallbackSec: number): number {
  if (words <= 0) return 0;
  const sec = elapsedSec >= 5 ? elapsedSec : fallbackSec;
  return Math.round((words / (sec / 60)) * 10) / 10;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export default function SpeakingTab({
  onSaved,
}: {
  onSaved?: () => void;
}) {
  const [inputMode, setInputMode] = useState<FluencyInputMode>("speaking");
  const [strictFluencyLock, setStrictFluencyLock] = useState(false);
  const [domain, setDomain] = useState(DOMAIN_OPTIONS[0].value);
  const [topic, setTopic] = useState("");
  const [topicJa, setTopicJa] = useState("");
  const [bulletHints, setBulletHints] = useState<string[]>([]);
  const [topicTargetWords, setTopicTargetWords] = useState<string[]>([]);
  const [topicSourceLabel, setTopicSourceLabel] = useState<string | null>(null);
  const [generatingTopic, setGeneratingTopic] = useState(false);
  const [cardPhrase, setCardPhrase] = useState("");
  const [sendingCard, setSendingCard] = useState(false);
  const [cardToast, setCardToast] = useState<string | null>(null);

  const [activeRound, setActiveRound] = useState<number>(0);
  const [rounds, setRounds] = useState<RoundState[]>([
    { elapsedSec: 0, transcript: "", audioUrl: null },
    { elapsedSec: 0, transcript: "", audioUrl: null },
    { elapsedSec: 0, transcript: "", audioUrl: null },
  ]);

  const [running, setRunning] = useState(false);
  const [remainingSec, setRemainingSec] = useState<number>(
    ROUND_CONFIGS[0].seconds
  );
  const [micActive, setMicActive] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [sessions, setSessions] = useState<FluencySessionRecord[]>([]);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const activeRoundRef = useRef<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    activeRoundRef.current = activeRound;
  }, [activeRound]);

  const loadSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/fluency/sessions");
      if (res.ok) {
        const data = await res.json();
        setSessions(data.sessions || []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const stopRecordingAndSpeech = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    setMicActive(false);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRunning(false);
    stopRecordingAndSpeech();
  }, [stopRecordingAndSpeech]);

  useEffect(() => {
    return () => {
      stopTimer();
    };
  }, [stopTimer]);

  const startMicAndSpeech = async (roundIdx: number) => {
    setMicNote(null);
    if (typeof window === "undefined") return;

    // 1. Audio recording via MediaRecorder
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        mediaChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) mediaChunksRef.current.push(ev.data);
        };
        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          if (mediaChunksRef.current.length > 0) {
            const blob = new Blob(mediaChunksRef.current, { type: "audio/webm" });
            const url = URL.createObjectURL(blob);
            setRounds((prev) =>
              prev.map((r, i) => (i === roundIdx ? { ...r, audioUrl: url } : r))
            );
          }
        };
        recorder.start();
        mediaRecorderRef.current = recorder;
        setMicActive(true);
      } catch {
        setMicNote("マイク許可がないためタイマーのみで計測します（下欄に発話テキストを入力可能）。");
      }
    }

    // 2. Optional Web Speech API live transcription (Chrome / Safari)
    const SpeechRecognitionCtor =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (typeof SpeechRecognitionCtor === "function") {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const recog = new (SpeechRecognitionCtor as any)();
        recog.lang = "en-US";
        recog.continuous = true;
        recog.interimResults = false;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        recog.onresult = (event: any) => {
          let added = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            if (event.results[i].isFinal) {
              added += event.results[i][0].transcript + " ";
            }
          }
          if (added.trim()) {
            const idx = activeRoundRef.current;
            setRounds((prev) =>
              prev.map((r, i) =>
                i === idx
                  ? {
                      ...r,
                      transcript: (r.transcript
                        ? r.transcript.trimEnd() + " "
                        : "") + added.trim(),
                    }
                  : r
              )
            );
          }
        };
        recog.onerror = () => {};
        recog.start();
        recognitionRef.current = recog;
      } catch {
        // SpeechRecognition optional
      }
    }
  };

  const handleSwitchMode = (nextMode: FluencyInputMode) => {
    if (nextMode === inputMode) return;
    stopTimer();
    setMicNote(null);
    setInputMode(nextMode);
  };

  const handleStartRound = async () => {
    if (running) return;
    setError(null);
    setSavedToast(null);
    const idx = activeRound;
    const cfg = ROUND_CONFIGS[idx];
    const startRemaining =
      remainingSec <= 0 ? cfg.seconds : remainingSec;
    setRemainingSec(startRemaining);
    setRunning(true);
    if (inputMode === "speaking") {
      await startMicAndSpeech(idx);
    } else {
      setMicNote(null);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }

    timerRef.current = setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          stopTimer();
          return 0;
        }
        return prev - 1;
      });
      setRounds((prev) =>
        prev.map((r, i) =>
          i === idx ? { ...r, elapsedSec: r.elapsedSec + 1 } : r
        )
      );
    }, 1000);
  };

  const selectRound = (idx: number) => {
    stopTimer();
    setActiveRound(idx);
    const targetSec = ROUND_CONFIGS[idx].seconds;
    const already = rounds[idx].elapsedSec;
    setRemainingSec(Math.max(0, targetSec - already));
  };

  const resetCurrentRound = () => {
    stopTimer();
    const idx = activeRound;
    setRounds((prev) =>
      prev.map((r, i) =>
        i === idx ? { elapsedSec: 0, transcript: "", audioUrl: null } : r
      )
    );
    setRemainingSec(ROUND_CONFIGS[idx].seconds);
  };

  const handleGenerateTopic = async (
    source: "random" | "recent_article" | "recent_discuss" = "random"
  ) => {
    setGeneratingTopic(true);
    setError(null);
    try {
      const res = await fetch("/api/fluency/topic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain, source }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "トピック生成に失敗しました");
      setTopic(data.topic || "");
      setTopicJa(data.topicJa || "");
      setBulletHints(Array.isArray(data.bulletHints) ? data.bulletHints : []);
      setTopicTargetWords(Array.isArray(data.targetWords) ? data.targetWords : []);
      setTopicSourceLabel(data.sourceLabel || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "トピック生成に失敗しました");
    } finally {
      setGeneratingTopic(false);
    }
  };

  const handleSendToProductiveCard = async () => {
    const expr = cardPhrase.trim();
    if (!expr) return;
    setSendingCard(true);
    setCardToast(null);
    setError(null);
    try {
      const res = await fetch("/api/anki/productive-card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "error",
          expression: expr,
          tone: "TOEFL / Everyday",
          userAnswer: rounds[2].transcript.trim().slice(0, 260) || undefined,
          sourceNote: `Otya English 4/3/2 Fluency (${topic.slice(0, 60)})`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "産出カードの送信に失敗しました");
      }
      setCardPhrase("");
      setCardToast(
        `「${data.card?.target_chunk || expr}」を Anki 産出トレーニングへ追加しました。`
      );
      onSaved?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "産出カードの送信に失敗しました"
      );
    } finally {
      setSendingCard(false);
    }
  };

  const roundStats = ROUND_CONFIGS.map((cfg, i) => {
    const words = countEnglishWords(rounds[i].transcript);
    const wpm = calcWpm(words, rounds[i].elapsedSec, cfg.seconds);
    return { ...cfg, words, wpm, elapsedSec: rounds[i].elapsedSec };
  });

  const handleSaveSession = async () => {
    if (!topic.trim()) {
      setError("トピックを入力してから保存してください。");
      return;
    }
    stopTimer();
    setSaving(true);
    setError(null);
    setSavedToast(null);
    try {
      const totalDurationSec =
        rounds.reduce((acc, r) => acc + r.elapsedSec, 0) || 540;
      const res = await fetch("/api/fluency/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: topic.trim(),
          round1Words: roundStats[0].words,
          round1Wpm: roundStats[0].wpm,
          round2Words: roundStats[1].words,
          round2Wpm: roundStats[1].wpm,
          round3Words: roundStats[2].words,
          round3Wpm: roundStats[2].wpm,
          transcriptR3: rounds[2].transcript.trim(),
          targetWords: topicTargetWords,
          totalDurationSec,
          generateFeedback: true,
          mode: inputMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存に失敗しました");
      setAiFeedback(data.aiFeedback || null);
      if (data.sessions) setSessions(data.sessions);
      const srsUpdated: string[] = Array.isArray(data.srsUpdatedWords)
        ? data.srsUpdatedWords
        : [];
      const skillName = inputMode === "typing" ? "writing" : "speaking";
      setSavedToast(
        srsUpdated.length > 0
          ? `保存しました（自発産出でSRS更新: ${srsUpdated.slice(0, 5).join(", ")}${srsUpdated.length > 5 ? ` 他${srsUpdated.length - 5}語` : ""}）`
          : `fluency_sessions と learning_logs（strand='fluency', skill='${skillName}'）に保存しました。`
      );
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  const currentCfg = ROUND_CONFIGS[activeRound];
  const currentRound = rounds[activeRound];
  const wpmDelta =
    roundStats[0].wpm > 0 && roundStats[2].wpm > 0
      ? Math.round((roundStats[2].wpm - roundStats[0].wpm) * 10) / 10
      : null;

  return (
    <div className="space-y-5">
      {/* Topic Card */}
      <section className="ed-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="ed-kicker">Fluency Development · 4/3/2 Technique</div>
            <div className="flex flex-wrap items-center gap-3 mt-0.5">
              <h2 className="font-display text-[22px] font-bold text-[#323325]">
                {inputMode === "typing"
                  ? "4 / 3 / 2 タイピング"
                  : "4 / 3 / 2 スピーキング"}
              </h2>
              <div
                className="inline-flex items-center rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] p-0.5"
                role="tablist"
                aria-label="4/3/2 入力モード"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={inputMode === "speaking"}
                  onClick={() => handleSwitchMode("speaking")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] text-[12px] font-bold transition-colors cursor-pointer ${
                    inputMode === "speaking"
                      ? "bg-[#55563f] text-[#f9ff70]"
                      : "text-[#55563f] hover:text-[#323325]"
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" />
                  スピーキング
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inputMode === "typing"}
                  onClick={() => handleSwitchMode("typing")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] text-[12px] font-bold transition-colors cursor-pointer ${
                    inputMode === "typing"
                      ? "bg-[#55563f] text-[#f9ff70]"
                      : "text-[#55563f] hover:text-[#323325]"
                  }`}
                >
                  <Keyboard className="w-3.5 h-3.5" />
                  タイピング
                </button>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              className="rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] px-3 py-1.5 text-[12.5px] font-medium text-[#323325] focus:outline-none focus:border-[#55563f] cursor-pointer"
            >
              {DOMAIN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleGenerateTopic("recent_discuss")}
              disabled={generatingTopic}
              title="直近のDiscussまたは読了記事（既知の内容・語彙）から4/3/2トピックを作成"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[15px] bg-[#edf3ec] hover:bg-[#dfebd9] border border-[#b9ceb8] text-[#2b5239] text-[12.5px] font-bold disabled:opacity-45 cursor-pointer"
            >
              {generatingTopic ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              直近の記事/Discussから作成
            </button>
            <button
              type="button"
              onClick={() => handleGenerateTopic("random")}
              disabled={generatingTopic}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[15px] bg-[#f9ff70] hover:bg-[#faffb5] border border-[#aaaaaa] text-[#323325] text-[12.5px] font-bold disabled:opacity-45 cursor-pointer"
            >
              {generatingTopic ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              AIでトピック生成
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {topicSourceLabel && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[8px] bg-[#edf3ec] border border-[#b9ceb8] text-[11.5px] font-semibold text-[#2b5239]">
              既知コンテンツ連携 · {topicSourceLabel}
            </div>
          )}
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={
              inputMode === "typing"
                ? "書くトピックを入力するか、右上の「AIでトピック生成」を押してください..."
                : "話すトピックを入力するか、右上の「AIでトピック生成」を押してください..."
            }
            className="w-full rounded-[12px] border border-[#c9cbb6] bg-[#f4f0e9] focus:bg-white px-4 py-2.5 font-editorial text-[17px] text-[#323325] placeholder:font-sans placeholder:text-[13.5px] placeholder:text-[#969787] focus:outline-none focus:border-[#55563f]"
          />
          {topicJa && (
            <p className="text-[13px] text-[#55563f] px-1">{topicJa}</p>
          )}
          {bulletHints.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {bulletHints.map((h, i) => (
                <span
                  key={i}
                  className="px-3 py-1 rounded-[10px] bg-[#f4f0e9] border border-[#c9cbb6] text-[12px] text-[#55563f]"
                >
                  • {h}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Main 4/3/2 Timer & Recording Workspace */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Timer + Controls */}
        <div className="ed-card p-6 lg:col-span-5 space-y-5">
          {/* Round Selector */}
          <div className="grid grid-cols-3 gap-2">
            {ROUND_CONFIGS.map((cfg, idx) => {
              const active = activeRound === idx;
              return (
                <button
                  key={cfg.id}
                  type="button"
                  onClick={() => selectRound(idx)}
                  className={`py-2 px-3 rounded-[12px] border text-center transition-colors cursor-pointer ${
                    active
                      ? "bg-[#55563f] text-[#f9ff70] border-[#55563f] font-bold"
                      : "bg-[#f4f0e9] text-[#323325] border-[#c9cbb6] hover:bg-[#faffb5]"
                  }`}
                >
                  <div className="text-[11px] opacity-85">{cfg.label}</div>
                  <div className="font-display text-[18px] leading-tight">
                    {cfg.minutes}分
                  </div>
                </button>
              );
            })}
          </div>

          {/* Big Countdown Clock */}
          <div className="rounded-[16px] bg-[#f4f0e9] border border-[#c9cbb6] py-6 px-4 text-center space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-[0.06em] text-[#55563f]">
              <Timer className="w-3.5 h-3.5" />
              <span>
                {currentCfg.label} · {currentCfg.minutes} min
              </span>
              {micActive && inputMode === "speaking" && (
                <span className="inline-flex items-center gap-1 ml-2 px-2 py-0.5 rounded-full bg-[#9b2c2c] text-white text-[10px]">
                  <Mic className="w-2.5 h-2.5" /> REC
                </span>
              )}
              {running && inputMode === "typing" && (
                <span className="inline-flex items-center gap-1 ml-2 px-2 py-0.5 rounded-full bg-[#2b5239] text-white text-[10px]">
                  <Keyboard className="w-2.5 h-2.5" /> TYPING
                </span>
              )}
            </div>
            <div className="font-display text-[56px] leading-none text-[#323325] tabular-nums">
              {formatClock(remainingSec)}
            </div>
            <p className="text-[12px] text-[#7c7d6b]">
              {inputMode === "typing" ? currentCfg.typingHint : currentCfg.hint}
            </p>
          </div>

          {/* Timer Controls */}
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {!running ? (
              <button
                type="button"
                onClick={handleStartRound}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-[15px] bg-[#f9ff70] hover:bg-[#faffb5] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold cursor-pointer"
              >
                <Play className="w-4 h-4" />
                {inputMode === "typing"
                  ? "タイピング＆タイマー開始"
                  : "録音＆タイマー開始"}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopTimer}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-[15px] bg-[#55563f] text-white text-[13.5px] font-bold cursor-pointer"
              >
                <Pause className="w-4 h-4" />
                一時停止 / 終了
              </button>
            )}
            <button
              type="button"
              onClick={resetCurrentRound}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[15px] bg-white hover:bg-[#f4f0e9] border border-[#c9cbb6] text-[#55563f] text-[12.5px] font-bold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              リセット
            </button>
          </div>

          {micNote && (
            <p className="text-[11.5px] text-[#7c7d6b] text-center">{micNote}</p>
          )}

          {currentRound.audioUrl && (
            <div className="pt-2 border-t border-[#c9cbb6] space-y-1.5">
              <div className="text-[11.5px] font-bold text-[#55563f]">
                {currentCfg.label} 録音プレイバック
              </div>
              <audio
                controls
                src={currentRound.audioUrl}
                className="w-full h-9"
              />
            </div>
          )}
        </div>

        {/* Right: Transcript + WPM Comparison + Save */}
        <div className="ed-card p-6 lg:col-span-7 space-y-5">
          {/* 3-Round WPM Comparison Strip */}
          <div className="grid grid-cols-3 gap-3">
            {roundStats.map((rs, idx) => (
              <div
                key={rs.id}
                onClick={() => selectRound(idx)}
                className={`rounded-[14px] p-3.5 border transition-colors cursor-pointer ${
                  activeRound === idx
                    ? "bg-[#faffb5]/60 border-[#55563f]"
                    : "bg-[#f4f0e9] border-[#c9cbb6]"
                }`}
              >
                <div className="text-[11px] font-bold text-[#55563f]">
                  {rs.label} ({rs.minutes}分)
                </div>
                <div className="font-display text-[28px] leading-tight text-[#323325] tabular-nums mt-1">
                  {rs.wpm}
                  <span className="text-[12px] font-sans font-semibold text-[#7c7d6b] ml-1">
                    WPM
                  </span>
                </div>
                <div className="text-[11.5px] text-[#7c7d6b] tabular-nums">
                  {rs.words}語 · {formatClock(rs.elapsedSec)}
                </div>
              </div>
            ))}
          </div>

          {wpmDelta !== null && (
            <div className="px-4 py-2 rounded-[10px] bg-[#e4f6ee] border border-[#b4e2cf] text-[#2b5239] text-[12.5px] font-bold">
              Round 1 → Round 3 の速度変化:{" "}
              {wpmDelta >= 0 ? `+${wpmDelta}` : wpmDelta} WPM
            </div>
          )}

          {/* Transcript Box for Active Round */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="fluency-transcript"
                className="ed-kicker"
              >
                {inputMode === "typing"
                  ? `${currentCfg.label} タイピング入力（打ち始めるとタイマー自動開始）`
                  : `${currentCfg.label} 発話トランスクリプト（音声自動認識 / 手動編集可）`}
              </label>
              <div className="flex items-center gap-2.5">
                {inputMode === "typing" && (
                  <button
                    type="button"
                    onClick={() => setStrictFluencyLock((v) => !v)}
                    title="推敲（書き直し）を防ぎ、流暢さトレーニングに集中するため Backspace を無効化します"
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[8px] border text-[11px] font-bold transition-colors cursor-pointer ${
                      strictFluencyLock
                        ? "bg-[#55563f] text-[#f9ff70] border-[#55563f]"
                        : "bg-[#f4f0e9] text-[#55563f] border-[#c9cbb6] hover:bg-[#faffb5]"
                    }`}
                  >
                    <Lock className="w-3 h-3" />
                    推敲ロック {strictFluencyLock ? "ON" : "OFF"}
                  </button>
                )}
                <span className="text-[12px] font-bold text-[#55563f] tabular-nums">
                  {roundStats[activeRound].words} words ·{" "}
                  {roundStats[activeRound].wpm} WPM
                </span>
              </div>
            </div>
            <textarea
              ref={textareaRef}
              id="fluency-transcript"
              rows={inputMode === "typing" ? 8 : 6}
              value={currentRound.transcript}
              onKeyDown={(e) => {
                if (
                  inputMode === "typing" &&
                  running &&
                  strictFluencyLock &&
                  (e.key === "Backspace" || e.key === "Delete")
                ) {
                  e.preventDefault();
                }
              }}
              onPaste={(e) => {
                if (inputMode === "typing" && running) {
                  e.preventDefault();
                }
              }}
              onChange={(e) => {
                const val = e.target.value;
                if (
                  inputMode === "typing" &&
                  !running &&
                  remainingSec > 0 &&
                  currentRound.transcript.length === 0 &&
                  val.trim().length > 0
                ) {
                  void handleStartRound();
                }
                setRounds((prev) =>
                  prev.map((r, i) =>
                    i === activeRound ? { ...r, transcript: val } : r
                  )
                );
              }}
              placeholder={
                inputMode === "typing"
                  ? "ここに英語で一気に打ち込んでください（打ち始めるとタイマーが自動スタートします）。タイポや細かい文法は気にせず、止めずに書き切るのがコツです。"
                  : "音声入力（録音ボタン）またはタイピングモードで入力できます。手動編集するとWPMが即座に再計算されます。"
              }
              className="w-full rounded-[14px] border border-[#c9cbb6] bg-[#f4f0e9] focus:bg-white px-4 py-3 font-editorial text-[16.5px] leading-[1.75] text-[#323325] placeholder:font-sans placeholder:text-[13px] placeholder:text-[#969787] focus:outline-none focus:border-[#55563f] resize-y"
            />
            {inputMode === "typing" && (
              <p className="text-[11.5px] text-[#7c7d6b]">
                ※ タイピング計測中はペースト無効です。Round 2・3 では前の文を見ずに記憶から圧縮して打ち直すと、流暢さ（想起自動化）の効果が最大化されます。
              </p>
            )}
          </div>

          {error && (
            <div className="px-4 py-2.5 rounded-[10px] bg-[#f9ecec] border border-[#e2bcbc] text-[#9b2c2c] text-[12.5px]">
              {error}
            </div>
          )}
          {savedToast && (
            <div className="px-4 py-2.5 rounded-[10px] bg-[#e4f6ee] border border-[#b4e2cf] text-[#2b5239] text-[12.5px] font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedToast}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#c9cbb6]">
            {activeRound < 2 ? (
              <button
                type="button"
                onClick={() => selectRound(activeRound + 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] bg-white hover:bg-[#f4f0e9] border border-[#c9cbb6] text-[#55563f] text-[12.5px] font-bold cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                次のラウンド（{ROUND_CONFIGS[activeRound + 1].minutes}分）へ
              </button>
            ) : (
              <span className="text-[12px] text-[#7c7d6b]">
                Round 3 完了後に保存するとAIフィードバックを生成します
              </span>
            )}

            <button
              type="button"
              onClick={handleSaveSession}
              disabled={saving || !topic.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[15px] bg-[#f9ff70] hover:bg-[#faffb5] border border-[#aaaaaa] text-[#323325] text-[13px] font-bold disabled:opacity-45 cursor-pointer"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              セッション保存＆AIフィードバック
            </button>
          </div>

          {aiFeedback && (
            <div className="bg-[#f4f0e9] rounded-[14px] border border-[#c9cbb6] border-l-[3px] border-l-[#55563f] px-5 py-4 space-y-3">
              <div className="ed-kicker">AI Fluency Feedback (gemini-3.8-flash)</div>
              <p className="text-[14px] text-[#323325] whitespace-pre-wrap leading-[1.8]">
                {aiFeedback}
              </p>
              <div className="pt-2.5 border-t border-[#d8dac8] space-y-2">
                <div className="text-[11.5px] font-bold text-[#55563f]">
                  詰まった表現・AI提案表現を Anki 産出カードへ送る
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={cardPhrase}
                    onChange={(e) => setCardPhrase(e.target.value)}
                    placeholder="例: weigh the pros and cons / put it another way"
                    className="flex-1 min-w-[200px] rounded-[10px] border border-[#c9cbb6] bg-white px-3 py-1.5 text-[13px] text-[#323325] placeholder:text-[#969787] focus:outline-none focus:border-[#55563f]"
                  />
                  <button
                    type="button"
                    onClick={handleSendToProductiveCard}
                    disabled={sendingCard || !cardPhrase.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[10px] bg-[#55563f] hover:bg-[#3f402e] text-[#f9ff70] text-[12px] font-bold disabled:opacity-45 cursor-pointer"
                  >
                    {sendingCard ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    産出カードに追加
                  </button>
                </div>
                {cardToast && (
                  <p className="text-[12px] font-semibold text-[#2b5239]">
                    {cardToast}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Past 4/3/2 Sessions History */}
      {sessions.length > 0 && (
        <section className="ed-card p-5 space-y-3">
          <div className="ed-kicker">Recent 4/3/2 Sessions</div>
          <div className="divide-y divide-[#c9cbb6]">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="py-3 flex flex-wrap items-start justify-between gap-3"
              >
                <div className="space-y-1 flex-1 min-w-[220px]">
                  <div className="font-editorial text-[15.5px] font-semibold text-[#323325]">
                    {s.topic}
                  </div>
                  <div className="text-[11.5px] text-[#7c7d6b] tabular-nums">
                    {new Date(s.created_at).toLocaleString("ja-JP")} · R1:{" "}
                    <strong>{s.round1_wpm ?? 0}</strong> WPM ({s.round1_words ?? 0}語) → R2:{" "}
                    <strong>{s.round2_wpm ?? 0}</strong> WPM ({s.round2_words ?? 0}語) → R3:{" "}
                    <strong>{s.round3_wpm ?? 0}</strong> WPM ({s.round3_words ?? 0}語)
                  </div>
                  {s.ai_feedback && (
                    <p className="text-[12.5px] text-[#55563f] whitespace-pre-wrap leading-relaxed pt-1">
                      {s.ai_feedback}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
