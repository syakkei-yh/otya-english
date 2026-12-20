"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Award,
  BookOpen,
  Compass,
  Flame,
  Globe2,
  MapPin,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
} from "lucide-react";
import {
  WORLD_HERITAGE_SITES,
  type WorldHeritageSite,
} from "@/lib/worldHeritageData";
import type { LearningStrand, VoyageSnapshot } from "@/lib/voyage";

const STRAND_META: Array<{
  id: LearningStrand;
  label: string;
  sub: string;
  color: string;
  bg: string;
}> = [
  {
    id: "input",
    label: "Input",
    sub: "多読・多聴・模試",
    color: "#3a6b82",
    bg: "#eaf2f6",
  },
  {
    id: "output",
    label: "Output",
    sub: "英作文・スピーキング",
    color: "#9e4435",
    bg: "#f8ece9",
  },
  {
    id: "language",
    label: "Language",
    sub: "Anki・精読・文法",
    color: "#55563f",
    bg: "#f2f2e8",
  },
  {
    id: "fluency",
    label: "Fluency",
    sub: "4/3/2・シャドーイング",
    color: "#b68b40",
    bg: "#faf3e3",
  },
];

function projectPoint(lat: number, lon: number) {
  const x = ((lon + 180) / 360) * 1000;
  const y = ((90 - lat) / 180) * 500;
  return { x, y };
}

export default function VoyageWorkspace() {
  const [snapshot, setSnapshot] = useState<VoyageSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Manual log form
  const [strand, setStrand] = useState<LearningStrand>("input");
  const [minutes, setMinutes] = useState(15);
  const [detail, setDetail] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Daily goal edit
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState("600");

  // Selected site preview on map/passport
  const [selectedSite, setSelectedSite] = useState<WorldHeritageSite | null>(
    null
  );

  const fetchVoyage = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/voyage", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Voyage データの読み込みに失敗しました");
      setSnapshot(data);
      setGoalDraft(String(data.dailyGoalKm));
    } catch (err) {
      setError(err instanceof Error ? err.message : "読み込みエラー");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchVoyage();
  }, [fetchVoyage]);

  const handleAddLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (minutes <= 0) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/voyage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_log",
          strand,
          minutes,
          detail: detail.trim() || `${strand.toUpperCase()} 学習`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存に失敗しました");
      setSnapshot(data.snapshot);
      setDetail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存エラー");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveGoal = async () => {
    const val = Number(goalDraft);
    if (!Number.isFinite(val) || val < 50) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/voyage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_goal", dailyGoalKm: val }),
      });
      const data = await res.json();
      if (res.ok && data.snapshot) {
        setSnapshot(data.snapshot);
        setEditingGoal(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const projectedSites = useMemo(
    () =>
      WORLD_HERITAGE_SITES.map((s) => ({
        ...s,
        ...projectPoint(s.lat, s.lon),
      })),
    []
  );

  const routeSegments = useMemo(() => {
    if (!snapshot) return { visited: [] as string[], unvisited: [] as string[] };
    const visited: string[] = [];
    const unvisited: string[] = [];
    for (let i = 0; i < projectedSites.length - 1; i++) {
      const a = projectedSites[i];
      const b = projectedSites[i + 1];
      // Avoid drawing horizontal lines across the antimeridian wrap
      if (Math.abs(a.x - b.x) > 500) continue;
      const seg = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      if (snapshot.lapNumber > 1 || b.cumulativeKm <= snapshot.lapKm) {
        visited.push(seg);
      } else {
        unvisited.push(seg);
      }
    }
    return { visited, unvisited };
  }, [projectedSites, snapshot]);

  if (loading && !snapshot) {
    return (
      <div className="max-w-[1200px] mx-auto px-6 py-12 text-center text-[#55563f]">
        <Compass className="w-8 h-8 mx-auto mb-3 animate-spin" />
        <p className="text-[14px] font-medium">Voyage データを集計しています...</p>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="max-w-[900px] mx-auto px-6 py-12 text-center">
        <p className="text-[14px] text-[#9e4435] mb-4">{error || "データを取得できませんでした"}</p>
        <button
          type="button"
          onClick={fetchVoyage}
          className="px-4 py-2 rounded-[12px] bg-[#55563f] text-white text-[13px] font-bold cursor-pointer"
        >
          再読み込み
        </button>
      </div>
    );
  }

  const activeSite = selectedSite || snapshot.currentSite;
  const currentPos = projectPoint(snapshot.currentLat, snapshot.currentLon);
  const dailyGoalPct = Math.min(
    100,
    Math.round((snapshot.todayTotalKm / Math.max(1, snapshot.dailyGoalKm)) * 100)
  );
  const upcomingSites = WORLD_HERITAGE_SITES.slice(
    Math.max(0, snapshot.currentSite.id - 2),
    Math.min(WORLD_HERITAGE_SITES.length, snapshot.currentSite.id + 10)
  );

  return (
    <div className="max-w-[1240px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header Summary Bar */}
      <div className="bg-[#55563f] text-[#f4f0e9] rounded-[24px] p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold tracking-[0.1em] uppercase text-[#f3eba8]">
              <Globe2 className="w-3.5 h-3.5" />
              OTYA VOYAGE · WORLD HERITAGE 200 · LAP {snapshot.lapNumber}
            </div>
            <h1 className="font-display text-[26px] sm:text-[30px] leading-tight text-white">
              {snapshot.currentSite.nameJa}
            </h1>
            <p className="text-[13px] text-[#e6e4d5]">
              {snapshot.currentSite.nameEn} · {snapshot.currentSite.countryJa}（{snapshot.currentSite.category}）
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-3 py-1.5 rounded-full text-[11.5px] font-bold ${
                snapshot.ankiConnected
                  ? "bg-[#f3eba8]/20 text-[#f3eba8] border border-[#f3eba8]/40"
                  : "bg-white/10 text-[#d8d8c8]"
              }`}
            >
              Anki: {snapshot.ankiConnected ? `接続中（本日 ${snapshot.ankiTodayReviews} 復習）` : "未接続"}
            </span>
            <button
              type="button"
              onClick={fetchVoyage}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[12px] bg-white/15 hover:bg-white/25 text-white text-[12px] font-bold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              更新
            </button>
          </div>
        </div>

        {/* Key KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
          <div className="bg-white/10 rounded-[16px] p-3.5">
            <div className="text-[11px] text-[#e6e4d5]">本日の飛行距離</div>
            <div className="text-[22px] font-bold text-[#f3eba8] mt-0.5">
              {snapshot.todayTotalKm.toLocaleString()} <span className="text-[12px]">km</span>
            </div>
            <div className="text-[11px] text-[#e6e4d5]/80 mt-0.5">
              目標 {snapshot.dailyGoalKm} km ({dailyGoalPct}%)
            </div>
          </div>
          <div className="bg-white/10 rounded-[16px] p-3.5">
            <div className="text-[11px] text-[#e6e4d5]">累計距離</div>
            <div className="text-[22px] font-bold text-white mt-0.5">
              {snapshot.totalKm.toLocaleString()} <span className="text-[12px]">km</span>
            </div>
            <div className="text-[11px] text-[#e6e4d5]/80 mt-0.5">
              世界遺産 {snapshot.visitedCount} / 200 踏破
            </div>
          </div>
          <div className="bg-white/10 rounded-[16px] p-3.5">
            <div className="text-[11px] text-[#e6e4d5] flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-[#f3eba8]" />
              連続学習日数
            </div>
            <div className="text-[22px] font-bold text-white mt-0.5">
              {snapshot.streakDays} <span className="text-[12px]">日</span>
            </div>
            <div className="text-[11px] text-[#e6e4d5]/80 mt-0.5">
              累計 {snapshot.totalStudyHours} 時間
            </div>
          </div>
          <div className="bg-white/10 rounded-[16px] p-3.5">
            <div className="text-[11px] text-[#e6e4d5] flex items-center gap-1">
              <Award className="w-3.5 h-3.5 text-[#f3eba8]" />
              次の目的地まで
            </div>
            <div className="text-[22px] font-bold text-white mt-0.5">
              {snapshot.remainingToNextKm.toLocaleString()} <span className="text-[12px]">km</span>
            </div>
            <div className="text-[11px] text-[#e6e4d5]/80 mt-0.5 truncate">
              → {snapshot.nextSite.nameJa}
            </div>
          </div>
        </div>

        {/* Daily Goal Progress Bar */}
        <div className="mt-4 bg-white/10 rounded-[14px] p-3">
          <div className="flex items-center justify-between text-[12px] mb-1.5">
            <span className="font-bold text-[#f3eba8] inline-flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5" />
              本日のゴール進捗（{snapshot.todayStudyMinutes} 分学習 / 1分 = 5km）
            </span>
            <div className="flex items-center gap-2">
              {snapshot.todayBalanceBonusKm > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#f3eba8] text-[#323325] text-[11px] font-bold">
                  4軸バランスボーナス +{snapshot.todayBalanceBonusKm} km
                </span>
              )}
              {editingGoal ? (
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={50}
                    max={5000}
                    step={50}
                    value={goalDraft}
                    onChange={(e) => setGoalDraft(e.target.value)}
                    className="w-20 px-2 py-0.5 rounded bg-white text-[#323325] text-[12px] font-bold"
                  />
                  <button
                    type="button"
                    onClick={handleSaveGoal}
                    className="px-2 py-0.5 rounded bg-[#f3eba8] text-[#323325] text-[11px] font-bold cursor-pointer"
                  >
                    保存
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingGoal(true)}
                  className="text-[11px] underline text-[#e6e4d5] hover:text-white cursor-pointer"
                >
                  目標を変更
                </button>
              )}
            </div>
          </div>
          <div className="h-2.5 rounded-full bg-white/20 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#f3eba8] transition-all duration-500"
              style={{ width: `${dailyGoalPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* World Route Map + Selected Heritage Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white border border-[#c9cbb6] rounded-[20px] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-[#323325] flex items-center gap-2">
              <Compass className="w-4 h-4 text-[#55563f]" />
              世界遺産200選ルートマップ（進捗 {snapshot.routeProgressPercent}%）
            </h2>
            <span className="text-[11.5px] text-[#7c7d6b]">
              Lv.{snapshot.travelerLevel} · {snapshot.lapKm.toLocaleString()} / {snapshot.routeTotalKm.toLocaleString()} km
            </span>
          </div>

          <div className="relative rounded-[16px] overflow-hidden border border-[#d9dbc9] bg-[#dce8ec]">
            <svg
              viewBox="0 0 1000 500"
              className="w-full h-auto block"
              role="img"
              aria-label="Otya Voyage World Heritage Route Map"
            >
              {/* Subtle latitude/longitude graticule */}
              {[100, 200, 250, 300, 400].map((y) => (
                <line
                  key={`lat-${y}`}
                  x1={0}
                  y1={y}
                  x2={1000}
                  y2={y}
                  stroke="#c5d7de"
                  strokeWidth={y === 250 ? 1.2 : 0.7}
                  strokeDasharray={y === 250 ? "4 4" : undefined}
                />
              ))}
              {[166, 333, 500, 666, 833].map((x) => (
                <line
                  key={`lon-${x}`}
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={500}
                  stroke="#c5d7de"
                  strokeWidth={0.7}
                />
              ))}

              {/* Unvisited route */}
              {routeSegments.unvisited.map((d, idx) => (
                <path
                  key={`u-${idx}`}
                  d={d}
                  fill="none"
                  stroke="#8ea3ab"
                  strokeWidth={1.3}
                  strokeDasharray="3 4"
                  opacity={0.75}
                />
              ))}

              {/* Visited route */}
              {routeSegments.visited.map((d, idx) => (
                <path
                  key={`v-${idx}`}
                  d={d}
                  fill="none"
                  stroke="#55563f"
                  strokeWidth={2.2}
                />
              ))}

              {/* Heritage site dots */}
              {projectedSites.map((s) => {
                const visited =
                  snapshot.lapNumber > 1 || s.cumulativeKm <= snapshot.lapKm;
                const isSelected = activeSite.id === s.id;
                return (
                  <circle
                    key={s.id}
                    cx={s.x}
                    cy={s.y}
                    r={isSelected ? 5.5 : visited ? 3.2 : 2.1}
                    fill={isSelected ? "#b84a39" : visited ? "#55563f" : "#98abb3"}
                    stroke={isSelected ? "#ffffff" : "none"}
                    strokeWidth={1.5}
                    className="cursor-pointer"
                    onClick={() => setSelectedSite(s)}
                  >
                    <title>{`${s.id}. ${s.nameJa} (${s.countryJa})`}</title>
                  </circle>
                );
              })}

              {/* Current traveler marker */}
              <g transform={`translate(${currentPos.x}, ${currentPos.y})`}>
                <circle r={11} fill="#b84a39" opacity={0.22} />
                <circle r={5.5} fill="#b84a39" stroke="#ffffff" strokeWidth={2} />
              </g>
            </svg>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-[#6b6c5a]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-[#b84a39] inline-block" />
              現在地
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-[#55563f] inline-block" />
              踏破済み世界遺産
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-[#98abb3] inline-block" />
              未踏破（クリックで詳細表示）
            </span>
          </div>
        </div>

        {/* Selected / Current Heritage Site Detail */}
        <div className="bg-white border border-[#c9cbb6] rounded-[20px] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span
                className="px-2.5 py-1 rounded-full text-[11px] font-bold text-white"
                style={{ backgroundColor: activeSite.stampColor }}
              >
                #{activeSite.id} · {activeSite.code} · {activeSite.regionJa}
              </span>
              <span className="text-[11px] text-[#7c7d6b]">
                {activeSite.cumulativeKm.toLocaleString()} km 地点
              </span>
            </div>

            <div>
              <h3 className="text-[18px] font-bold text-[#323325] leading-snug">
                {activeSite.nameJa}
              </h3>
              <p className="text-[12px] text-[#6b6c5a] mt-0.5">
                {activeSite.nameEn}
              </p>
              <p className="text-[12px] text-[#55563f] mt-1 inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {activeSite.countryJa}（{activeSite.yearInscribed}年登録 · {activeSite.coordsText}）
              </p>
            </div>

            <p className="text-[13px] text-[#323325] leading-relaxed bg-[#f4f0e9] rounded-[12px] p-3">
              {activeSite.shortDescriptionJa}
            </p>

            <div className="border-l-3 border-[#55563f] pl-3 py-1 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#7c7d6b]">
                Travel Phrase
              </div>
              <p className="text-[13.5px] font-medium text-[#323325] italic">
                &ldquo;{activeSite.travelPhraseEn}&rdquo;
              </p>
              <p className="text-[12px] text-[#6b6c5a]">{activeSite.travelPhraseJa}</p>
            </div>
          </div>

          {selectedSite && selectedSite.id !== snapshot.currentSite.id && (
            <button
              type="button"
              onClick={() => setSelectedSite(null)}
              className="w-full py-2 rounded-[12px] bg-[#f4f0e9] hover:bg-[#e9e4d9] text-[#323325] text-[12px] font-bold cursor-pointer"
            >
              現在地（{snapshot.currentSite.nameJa}）に戻る
            </button>
          )}
        </div>
      </div>

      {/* Four Strands + Quick Manual Log */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white border border-[#c9cbb6] rounded-[20px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-[#323325] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#55563f]" />
                Four Strands（本日の4軸バランス）
              </h2>
              <p className="text-[12px] text-[#7c7d6b] mt-0.5">
                各軸 15分以上で達成：3軸達成で +100km、4軸すべて達成で +250km ボーナス
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-[#faf6d8] border border-[#c9cbb6] text-[12px] font-bold text-[#323325]">
              達成: {snapshot.todayStrandsAchievedCount} / 4 軸
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {STRAND_META.map((item) => {
              const mins = snapshot.todayStrands[item.id];
              const totalMins = snapshot.totalStrands[item.id];
              const pct = Math.min(100, Math.round((mins / 30) * 100));
              const achieved = mins >= 15;
              return (
                <div
                  key={item.id}
                  className="rounded-[16px] border border-[#d9dbc9] p-4 space-y-2"
                  style={{ backgroundColor: item.bg }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-[14px] font-bold text-[#323325]">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-[#6b6c5a]">{item.sub}</div>
                    </div>
                    <div className="text-right">
                      <div
                        className="text-[18px] font-bold"
                        style={{ color: item.color }}
                      >
                        {mins} 分
                      </div>
                      <div className="text-[10.5px] text-[#6b6c5a]">
                        累計 {(totalMins / 60).toFixed(1)}h
                      </div>
                    </div>
                  </div>
                  <div className="h-2 rounded-full bg-white/80 overflow-hidden relative">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${pct}%`, backgroundColor: item.color }}
                    />
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-[#323325]/35"
                      style={{ left: "50%" }}
                      title="15分達成ライン"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={achieved ? "font-bold text-[#2f5d3a]" : "text-[#7c7d6b]"}>
                      {achieved ? "✓ 15分ライン達成" : `あと ${Math.max(0, Math.ceil(15 - mins))} 分で達成`}
                    </span>
                    <span className="text-[#7c7d6b]">目標 30分</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* EGIU Grammar Mini Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f4f0e9] border border-[#d9dbc9] rounded-[14px] px-4 py-3 text-[12.5px]">
            <div className="flex items-center gap-2 text-[#323325] font-bold">
              <BookOpen className="w-4 h-4 text-[#55563f]" />
              EGIU 文法進捗（Unit 1〜145）
            </div>
            <div className="flex items-center gap-3 text-[#55563f]">
              <span>完了: <strong>{snapshot.egiuCompleted}</strong></span>
              <span>学習中: <strong>{snapshot.egiuInProgress}</strong></span>
              <span>要復習: <strong>{snapshot.egiuReview}</strong></span>
            </div>
          </div>
        </div>

        {/* Manual Log Form */}
        <form
          onSubmit={handleAddLog}
          className="bg-white border border-[#c9cbb6] rounded-[20px] p-5 space-y-4"
        >
          <div>
            <h2 className="text-[15px] font-bold text-[#323325] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#55563f]" />
              外部学習を手動で記録
            </h2>
            <p className="text-[12px] text-[#7c7d6b] mt-0.5">
              Podcast、シャドーイング、模試、洋書などアプリ外の学習も距離に加算できます。
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-[12px] font-bold text-[#323325]">学習軸（Four Strands）</label>
            <div className="grid grid-cols-2 gap-2">
              {STRAND_META.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStrand(item.id)}
                  className={`px-3 py-2 rounded-[12px] text-left border text-[12px] font-bold cursor-pointer ${
                    strand === item.id
                      ? "bg-[#faf6d8] border-[#55563f] text-[#323325]"
                      : "bg-[#f4f0e9] border-[#c9cbb6] text-[#6b6c5a]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-bold text-[#323325]">
              時間（分） — +{Math.round(minutes * 5)} km
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={600}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value) || 0)}
                className="w-24 px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13.5px] font-bold text-[#323325]"
              />
              {[15, 30, 45, 60].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setMinutes(preset)}
                  className="px-2.5 py-1.5 rounded-[10px] bg-[#f4f0e9] hover:bg-[#faf6d8] border border-[#c9cbb6] text-[11.5px] font-bold text-[#323325] cursor-pointer"
                >
                  {preset}m
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-bold text-[#323325]">メモ（任意）</label>
            <input
              type="text"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="例：BBC Podcast 聴き流し、TOEFL 模試"
              className="w-full px-3 py-2 rounded-[12px] bg-[#f4f0e9] border border-[#c9cbb6] text-[13px] text-[#323325] focus:bg-white focus:outline-none focus:border-[#55563f]"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || minutes <= 0}
            className="w-full py-2.5 rounded-[14px] bg-[#f3eba8] hover:bg-[#faf6d8] border border-[#aaaaaa] text-[#323325] text-[13.5px] font-bold cursor-pointer disabled:opacity-50"
          >
            {submitting ? "記録中..." : `記録して +${Math.round(minutes * 5)} km 進む`}
          </button>
        </form>
      </div>

      {/* Today's Logs & Upcoming Route */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-[#c9cbb6] rounded-[20px] p-5 space-y-3">
          <h2 className="text-[15px] font-bold text-[#323325]">本日の学習ログ</h2>
          {snapshot.todayLogs.length === 0 ? (
            <p className="text-[13px] text-[#7c7d6b] py-4">
              本日のログはまだありません。Reader・英作文・Anki・手動ログから自動で記録されます。
            </p>
          ) : (
            <div className="divide-y divide-[#eceee0] max-h-[280px] overflow-y-auto">
              {snapshot.todayLogs.map((log) => (
                <div
                  key={log.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-[13px]"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#323325] truncate">
                      {log.detail}
                    </div>
                    <div className="text-[11px] text-[#7c7d6b]">
                      {log.strand.toUpperCase()} · {log.source}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-[#55563f]">+{log.km} km</div>
                    <div className="text-[11px] text-[#7c7d6b]">{log.minutes} 分</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#c9cbb6] rounded-[20px] p-5 space-y-3">
          <h2 className="text-[15px] font-bold text-[#323325]">周辺の世界遺産ルート</h2>
          <div className="divide-y divide-[#eceee0] max-h-[280px] overflow-y-auto">
            {upcomingSites.map((s) => {
              const reached =
                snapshot.lapNumber > 1 || s.cumulativeKm <= snapshot.lapKm;
              const isCurrent = s.id === snapshot.currentSite.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedSite(s)}
                  className={`w-full text-left py-2.5 px-2 rounded-[10px] flex items-center justify-between gap-3 text-[13px] hover:bg-[#f4f0e9] cursor-pointer ${
                    isCurrent ? "bg-[#faf6d8]/70" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#323325] truncate">
                      #{s.id} {s.nameJa}
                    </div>
                    <div className="text-[11px] text-[#7c7d6b]">
                      {s.countryJa} · {s.regionJa}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                        isCurrent
                          ? "bg-[#b84a39] text-white"
                          : reached
                            ? "bg-[#55563f] text-white"
                            : "bg-[#f4f0e9] text-[#6b6c5a]"
                      }`}
                    >
                      {isCurrent
                        ? "現在地"
                        : reached
                          ? "踏破済"
                          : `あと ${(s.cumulativeKm - snapshot.lapKm).toLocaleString()} km`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
