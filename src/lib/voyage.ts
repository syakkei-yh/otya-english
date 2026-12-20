import { invokeAnkiConnect } from "./anki";
import { DEFAULT_ANKI_SETTINGS, getDb, getSetting, saveSetting } from "./db";
import type { AnkiSettings } from "./types";
import {
  TOTAL_ROUTE_KM,
  WORLD_HERITAGE_SITES,
  type WorldHeritageSite,
} from "./worldHeritageData";

export type LearningStrand = "input" | "output" | "language" | "fluency";

export interface StrandMinutes {
  input: number;
  output: number;
  language: number;
  fluency: number;
}

export interface VoyageLogItem {
  id: string;
  source: string;
  strand: LearningStrand;
  skill: string;
  minutes: number;
  km: number;
  detail: string;
  createdAt: string;
}

export interface VoyageSnapshot {
  totalKm: number;
  lapNumber: number;
  lapKm: number;
  routeTotalKm: number;
  todayTotalKm: number;
  dailyGoalKm: number;
  todayStudyMinutes: number;
  totalStudyHours: number;
  todayStrands: StrandMinutes;
  totalStrands: StrandMinutes;
  todayBalanceBonusKm: number;
  todayStrandsAchievedCount: number;
  travelerLevel: number;
  streakDays: number;
  ankiConnected: boolean;
  ankiTodayReviews: number;
  ankiTotalReviews: number;
  visitedCount: number;
  currentSite: WorldHeritageSite;
  nextSite: WorldHeritageSite;
  remainingToNextKm: number;
  routeProgressPercent: number;
  currentLat: number;
  currentLon: number;
  egiuCompleted: number;
  egiuInProgress: number;
  egiuReview: number;
  todayLogs: VoyageLogItem[];
}

export const KM_PER_MINUTE = 5.0;
export const STRAND_THRESHOLD_MINUTES = 15.0;
export const STRAND_TARGET_MINUTES = 30.0;
export const DEFAULT_DAILY_GOAL_KM = 600;
const ANKI_MINUTES_PER_REVIEW = 0.2; // ~12 sec per review

function localDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeStrand(raw: string): LearningStrand {
  const s = (raw || "").toLowerCase();
  if (s === "input" || s === "output" || s === "language" || s === "fluency") {
    return s;
  }
  return "language";
}

function balanceBonusKm(strands: StrandMinutes): { achieved: number; bonus: number } {
  const vals = [strands.input, strands.output, strands.language, strands.fluency];
  const achieved = vals.filter((v) => v >= STRAND_THRESHOLD_MINUTES).length;
  const bonus = achieved >= 4 ? 250 : achieved === 3 ? 100 : 0;
  return { achieved, bonus };
}

async function fetchAnkiReviewStats(): Promise<{
  connected: boolean;
  todayReviews: number;
  totalReviews: number;
  reviewDates: Set<string>;
}> {
  const settings = getSetting<AnkiSettings>("anki_config", DEFAULT_ANKI_SETTINGS);
  const url = settings.ankiConnectUrl || "http://127.0.0.1:8765";
  const today = localDateString();
  const reviewDates = new Set<string>();
  try {
    const byDay = await invokeAnkiConnect<Array<[string, number]>>(
      "getNumCardsReviewedByDay",
      {},
      url
    );
    let todayReviews = 0;
    let totalReviews = 0;
    if (Array.isArray(byDay)) {
      for (const entry of byDay) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const [dayStr, cntRaw] = entry;
        const cnt = Number(cntRaw) || 0;
        if (cnt > 0) {
          totalReviews += cnt;
          if (typeof dayStr === "string") {
            reviewDates.add(dayStr);
            if (dayStr === today) todayReviews += cnt;
          }
        }
      }
    }
    return { connected: true, todayReviews, totalReviews, reviewDates };
  } catch {
    return { connected: false, todayReviews: 0, totalReviews: 0, reviewDates };
  }
}

function computeStreakDays(activeDates: Set<string>): number {
  if (activeDates.size === 0) return 0;
  let streak = 0;
  const cursor = new Date();
  const todayStr = localDateString(cursor);
  if (!activeDates.has(todayStr)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (true) {
    const dStr = localDateString(cursor);
    if (!activeDates.has(dStr)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
    if (streak > 3650) break;
  }
  return streak;
}

export async function getVoyageSnapshot(): Promise<VoyageSnapshot> {
  const db = getDb();
  const today = localDateString();
  const dailyGoalKm = Math.max(
    50,
    Math.min(
      5000,
      Number(getSetting<number>("voyage_daily_goal_km", DEFAULT_DAILY_GOAL_KM)) ||
        DEFAULT_DAILY_GOAL_KM
    )
  );

  // Aggregate learning_logs
  const strandRows = db
    .prepare(
      `SELECT strand,
              SUM(duration_sec) AS total_sec,
              SUM(CASE WHEN local_date = ? THEN duration_sec ELSE 0 END) AS today_sec
       FROM learning_logs
       GROUP BY strand`
    )
    .all(today) as Array<{
    strand: string;
    total_sec: number | null;
    today_sec: number | null;
  }>;

  const todayStrands: StrandMinutes = {
    input: 0,
    output: 0,
    language: 0,
    fluency: 0,
  };
  const totalStrands: StrandMinutes = {
    input: 0,
    output: 0,
    language: 0,
    fluency: 0,
  };

  for (const r of strandRows) {
    const st = normalizeStrand(r.strand);
    totalStrands[st] += (Number(r.total_sec) || 0) / 60;
    todayStrands[st] += (Number(r.today_sec) || 0) / 60;
  }

  // Historical balance bonuses across past days
  const dailyStrandRows = db
    .prepare(
      `SELECT local_date, strand, SUM(duration_sec) AS sec
       FROM learning_logs
       GROUP BY local_date, strand`
    )
    .all() as Array<{ local_date: string; strand: string; sec: number | null }>;

  const activeDates = new Set<string>();
  const byDate = new Map<string, StrandMinutes>();
  for (const r of dailyStrandRows) {
    if (!r.local_date) continue;
    activeDates.add(r.local_date);
    const cur = byDate.get(r.local_date) ?? {
      input: 0,
      output: 0,
      language: 0,
      fluency: 0,
    };
    cur[normalizeStrand(r.strand)] += (Number(r.sec) || 0) / 60;
    byDate.set(r.local_date, cur);
  }

  // Merge AnkiConnect review counts (if running)
  const anki = await fetchAnkiReviewStats();
  if (anki.connected) {
    const ankiTodayMin = anki.todayReviews * ANKI_MINUTES_PER_REVIEW;
    const ankiTotalMin = anki.totalReviews * ANKI_MINUTES_PER_REVIEW;
    todayStrands.language += ankiTodayMin;
    totalStrands.language += ankiTotalMin;
    for (const d of anki.reviewDates) activeDates.add(d);
    if (ankiTodayMin > 0) {
      const cur = byDate.get(today) ?? {
        input: 0,
        output: 0,
        language: 0,
        fluency: 0,
      };
      cur.language += ankiTodayMin;
      byDate.set(today, cur);
    }
  }

  let totalBonusKm = 0;
  for (const [, sm] of byDate.entries()) {
    totalBonusKm += balanceBonusKm(sm).bonus;
  }

  const todayBonus = balanceBonusKm(todayStrands);
  const todayStudyMinutes =
    todayStrands.input +
    todayStrands.output +
    todayStrands.language +
    todayStrands.fluency;
  const totalStudyMinutes =
    totalStrands.input +
    totalStrands.output +
    totalStrands.language +
    totalStrands.fluency;

  const todayTotalKm = Math.round(todayStudyMinutes * KM_PER_MINUTE) + todayBonus.bonus;
  const totalKm = Math.round(totalStudyMinutes * KM_PER_MINUTE) + totalBonusKm;

  // Lap & Heritage site progress
  const routeTotalKm = TOTAL_ROUTE_KM;
  const lapNumber = Math.floor(totalKm / routeTotalKm) + 1;
  const lapKm = totalKm % routeTotalKm;

  let currentIdx = 0;
  for (let i = 0; i < WORLD_HERITAGE_SITES.length; i++) {
    if (WORLD_HERITAGE_SITES[i].cumulativeKm <= lapKm) {
      currentIdx = i;
    } else {
      break;
    }
  }
  const currentSite = WORLD_HERITAGE_SITES[currentIdx];
  const nextIdx = Math.min(currentIdx + 1, WORLD_HERITAGE_SITES.length - 1);
  const nextSite = WORLD_HERITAGE_SITES[nextIdx];
  const remainingToNextKm = Math.max(0, nextSite.cumulativeKm - lapKm);
  const visitedCount =
    lapNumber > 1 ? WORLD_HERITAGE_SITES.length : currentIdx + 1;

  // Interpolate current coordinates between currentSite and nextSite
  let currentLat = currentSite.lat;
  let currentLon = currentSite.lon;
  if (nextIdx > currentIdx) {
    const legSpan = Math.max(1, nextSite.cumulativeKm - currentSite.cumulativeKm);
    const ratio = Math.min(
      1,
      Math.max(0, (lapKm - currentSite.cumulativeKm) / legSpan)
    );
    currentLat = currentSite.lat + (nextSite.lat - currentSite.lat) * ratio;
    currentLon = currentSite.lon + (nextSite.lon - currentSite.lon) * ratio;
  }

  // Today's detailed logs
  const todayRows = db
    .prepare(
      `SELECT id, created_at, app_source, strand, skill, duration_sec, detail
       FROM learning_logs
       WHERE local_date = ?
       ORDER BY id DESC
       LIMIT 30`
    )
    .all(today) as Array<{
    id: number;
    created_at: string;
    app_source: string;
    strand: string;
    skill: string;
    duration_sec: number;
    detail: string | null;
  }>;

  const todayLogs: VoyageLogItem[] = todayRows.map((r) => {
    const mins = (Number(r.duration_sec) || 0) / 60;
    return {
      id: `log-${r.id}`,
      source: r.app_source,
      strand: normalizeStrand(r.strand),
      skill: r.skill,
      minutes: Math.round(mins * 10) / 10,
      km: Math.round(mins * KM_PER_MINUTE),
      detail: r.detail || r.skill || r.app_source,
      createdAt: r.created_at,
    };
  });

  if (anki.connected && anki.todayReviews > 0) {
    const mins = Math.round(anki.todayReviews * ANKI_MINUTES_PER_REVIEW * 10) / 10;
    todayLogs.unshift({
      id: "anki-today",
      source: "anki",
      strand: "language",
      skill: "Anki Review",
      minutes: mins,
      km: Math.round(mins * KM_PER_MINUTE),
      detail: `Anki 復習 ${anki.todayReviews} 枚`,
      createdAt: new Date().toISOString(),
    });
  }

  // EGIU summary
  const egiuRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
         SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
         SUM(CASE WHEN needs_review = 1 THEN 1 ELSE 0 END) AS review
       FROM egiu_units`
    )
    .get() as
    | { completed?: number | null; in_progress?: number | null; review?: number | null }
    | undefined;

  const travelerLevel = Math.max(1, Math.floor(totalKm / 500) + 1);
  const streakDays = computeStreakDays(activeDates);

  return {
    totalKm,
    lapNumber,
    lapKm,
    routeTotalKm,
    todayTotalKm,
    dailyGoalKm,
    todayStudyMinutes: Math.round(todayStudyMinutes * 10) / 10,
    totalStudyHours: Math.round((totalStudyMinutes / 60) * 10) / 10,
    todayStrands: {
      input: Math.round(todayStrands.input * 10) / 10,
      output: Math.round(todayStrands.output * 10) / 10,
      language: Math.round(todayStrands.language * 10) / 10,
      fluency: Math.round(todayStrands.fluency * 10) / 10,
    },
    totalStrands: {
      input: Math.round(totalStrands.input * 10) / 10,
      output: Math.round(totalStrands.output * 10) / 10,
      language: Math.round(totalStrands.language * 10) / 10,
      fluency: Math.round(totalStrands.fluency * 10) / 10,
    },
    todayBalanceBonusKm: todayBonus.bonus,
    todayStrandsAchievedCount: todayBonus.achieved,
    travelerLevel,
    streakDays,
    ankiConnected: anki.connected,
    ankiTodayReviews: anki.todayReviews,
    ankiTotalReviews: anki.totalReviews,
    visitedCount,
    currentSite,
    nextSite,
    remainingToNextKm,
    routeProgressPercent: Math.round((lapKm / routeTotalKm) * 1000) / 10,
    currentLat,
    currentLon,
    egiuCompleted: Number(egiuRow?.completed || 0),
    egiuInProgress: Number(egiuRow?.in_progress || 0),
    egiuReview: Number(egiuRow?.review || 0),
    todayLogs,
  };
}

export function addManualVoyageLog(params: {
  strand: LearningStrand;
  minutes: number;
  detail: string;
}): void {
  const db = getDb();
  const durationSec = Math.max(60, Math.round(params.minutes * 60));
  const nowIso = new Date().toISOString();
  const today = localDateString();
  const strand = normalizeStrand(params.strand);
  const detail = params.detail.trim() || "手動学習ログ";
  db.prepare(
    `INSERT INTO learning_logs (
       created_at, local_date, app_source, strand, skill, duration_sec, metric_label, metric_value, detail
     ) VALUES (?, ?, 'manual', ?, ?, ?, 'minutes', ?, ?)`
  ).run(nowIso, today, strand, strand, durationSec, params.minutes, detail);
}

export function updateVoyageDailyGoalKm(goalKm: number): number {
  const clamped = Math.max(50, Math.min(5000, Math.round(goalKm)));
  saveSetting("voyage_daily_goal_km", clamped);
  return clamped;
}
