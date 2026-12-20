import { NextResponse } from "next/server";
import { getDb, getHubDbPath } from "@/lib/db";

const MAX_UNITS = 145;
const AUTO_IN_PROGRESS_SECONDS = 60;
const MERGE_SESSION_WINDOW_SECONDS = 1800;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function utcNowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function localTodayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getSummary() {
  const db = getDb();
  const today = localTodayStr();
  const rowToday = db
    .prepare(
      `SELECT COALESCE(SUM(duration_sec), 0) AS today_sec
       FROM learning_logs
       WHERE app_source = 'egiu' AND local_date = ?`
    )
    .get(today) as { today_sec?: number } | undefined;

  const rowTotal = db
    .prepare(
      `SELECT COALESCE(SUM(duration_sec), 0) AS total_sec
       FROM learning_logs
       WHERE app_source = 'egiu'`
    )
    .get() as { total_sec?: number } | undefined;

  const rowUnits = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
         SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_count,
         SUM(CASE WHEN needs_review = 1 THEN 1 ELSE 0 END) AS review_count
       FROM egiu_units`
    )
    .get() as
    | {
        completed_count?: number | null;
        in_progress_count?: number | null;
        review_count?: number | null;
      }
    | undefined;

  return {
    today_seconds: Number(rowToday?.today_sec || 0),
    total_seconds: Number(rowTotal?.total_sec || 0),
    completed_count: Number(rowUnits?.completed_count || 0),
    in_progress_count: Number(rowUnits?.in_progress_count || 0),
    review_count: Number(rowUnits?.review_count || 0),
    total_units: MAX_UNITS,
  };
}

function getUnitRow(unitNumber: number) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT unit_number, status, completion_count, needs_review, note, total_seconds, last_studied_at, updated_at
       FROM egiu_units
       WHERE unit_number = ?`
    )
    .get(unitNumber) as
    | {
        unit_number: number;
        status: string;
        completion_count: number;
        needs_review: number;
        note: string;
        total_seconds: number;
        last_studied_at: string | null;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    return {
      unit_number: unitNumber,
      status: "not_started",
      completion_count: 0,
      needs_review: false,
      note: "",
      total_seconds: 0,
      last_studied_at: null,
      updated_at: null,
    };
  }
  return {
    unit_number: Number(row.unit_number),
    status: String(row.status),
    completion_count: Number(row.completion_count),
    needs_review: Boolean(row.needs_review),
    note: String(row.note || ""),
    total_seconds: Number(row.total_seconds || 0),
    last_studied_at: row.last_studied_at,
    updated_at: row.updated_at,
  };
}

function handleRecordTime(msg: Record<string, unknown>) {
  const db = getDb();
  let durationSec = Math.floor(Number(msg.duration_sec || 0));
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { ok: true, skipped: true, summary: getSummary() };
  }
  durationSec = Math.min(durationSec, 3600);

  const rawUnit = msg.unit_number;
  const unitNumber =
    typeof rawUnit === "number" &&
    Number.isInteger(rawUnit) &&
    rawUnit >= 1 &&
    rawUnit <= MAX_UNITS
      ? rawUnit
      : null;

  const unitTitle = String(msg.unit_title || "").trim();
  const detail =
    unitNumber && unitTitle
      ? `Unit ${unitNumber}: ${unitTitle}`
      : unitNumber
        ? `Unit ${unitNumber}`
        : "English Grammar in Use eBook";

  const nowMs = Date.now();
  const nowIso = utcNowIso();
  const rawDate = String(msg.local_date || "").trim();
  const today = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : localTodayStr();

  const lastRow = db
    .prepare(
      `SELECT id, created_at, duration_sec, metric_value
       FROM learning_logs
       WHERE app_source = 'egiu' AND local_date = ?
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(today) as
    | {
        id: number;
        created_at: string;
        duration_sec: number;
        metric_value: number | null;
      }
    | undefined;

  let merged = false;
  if (lastRow) {
    const lastUnit =
      lastRow.metric_value !== null && lastRow.metric_value !== undefined
        ? Math.floor(Number(lastRow.metric_value))
        : null;
    const lastCreatedMs = Date.parse(lastRow.created_at);
    if (lastUnit === unitNumber && Number.isFinite(lastCreatedMs)) {
      const elapsedSinceEnd =
        (nowMs - lastCreatedMs) / 1000 - Number(lastRow.duration_sec || 0);
      if (elapsedSinceEnd <= MERGE_SESSION_WINDOW_SECONDS) {
        db.prepare(
          `UPDATE learning_logs
           SET duration_sec = duration_sec + ?, detail = ?
           WHERE id = ?`
        ).run(durationSec, detail, lastRow.id);
        merged = true;
      }
    }
  }

  if (!merged) {
    db.prepare(
      `INSERT INTO learning_logs (
         created_at, local_date, app_source, strand, skill, duration_sec, metric_label, metric_value, detail
       ) VALUES (?, ?, 'egiu', 'language', 'grammar', ?, ?, ?, ?)`
    ).run(
      nowIso,
      today,
      durationSec,
      unitNumber !== null ? "unit" : null,
      unitNumber !== null ? unitNumber : null,
      detail
    );
  }

  let unitState = null;
  if (unitNumber !== null) {
    const existing = db
      .prepare("SELECT status, total_seconds FROM egiu_units WHERE unit_number = ?")
      .get(unitNumber) as { status: string; total_seconds: number } | undefined;

    if (!existing) {
      const newStatus =
        durationSec >= AUTO_IN_PROGRESS_SECONDS ? "in_progress" : "not_started";
      db.prepare(
        `INSERT INTO egiu_units (
           unit_number, status, completion_count, needs_review, note, total_seconds, last_studied_at, updated_at
         ) VALUES (?, ?, 0, 0, '', ?, ?, ?)`
      ).run(unitNumber, newStatus, durationSec, nowIso, nowIso);
    } else {
      const newTotal = Number(existing.total_seconds || 0) + durationSec;
      const newStatus =
        existing.status === "not_started" && newTotal >= AUTO_IN_PROGRESS_SECONDS
          ? "in_progress"
          : existing.status;
      db.prepare(
        `UPDATE egiu_units
         SET status = ?, total_seconds = ?, last_studied_at = ?, updated_at = ?
         WHERE unit_number = ?`
      ).run(newStatus, newTotal, nowIso, nowIso, unitNumber);
    }
    unitState = getUnitRow(unitNumber);
  }

  return {
    ok: true,
    merged,
    unit: unitState,
    summary: getSummary(),
  };
}

function handleUpdateUnit(msg: Record<string, unknown>) {
  const unitNumber = msg.unit_number;
  if (
    typeof unitNumber !== "number" ||
    !Number.isInteger(unitNumber) ||
    unitNumber < 1 ||
    unitNumber > MAX_UNITS
  ) {
    return { ok: false, error: "Invalid unit_number" };
  }

  const db = getDb();
  const nowIso = utcNowIso();
  const cur = getUnitRow(unitNumber);

  let status = cur.status;
  let completionCount = cur.completion_count;
  let needsReview = cur.needs_review;
  let note = cur.note;

  if (msg.complete_round) {
    status = "completed";
    completionCount += 1;
  } else if (
    msg.status === "not_started" ||
    msg.status === "in_progress" ||
    msg.status === "completed"
  ) {
    if (msg.status === "completed" && status !== "completed" && completionCount === 0) {
      completionCount = 1;
    } else if (msg.status === "not_started") {
      completionCount = 0;
    }
    status = msg.status;
  }

  if (typeof msg.completion_count === "number" && Number.isInteger(msg.completion_count)) {
    completionCount = Math.max(0, msg.completion_count);
  }
  if ("needs_review" in msg) {
    needsReview = Boolean(msg.needs_review);
  }
  if (typeof msg.note === "string") {
    note = msg.note;
  }

  db.prepare(
    `INSERT INTO egiu_units (
       unit_number, status, completion_count, needs_review, note, total_seconds, last_studied_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(unit_number) DO UPDATE SET
       status = excluded.status,
       completion_count = excluded.completion_count,
       needs_review = excluded.needs_review,
       note = excluded.note,
       updated_at = excluded.updated_at`
  ).run(
    unitNumber,
    status,
    completionCount,
    needsReview ? 1 : 0,
    note,
    cur.total_seconds,
    cur.last_studied_at,
    nowIso
  );

  return {
    ok: true,
    unit: getUnitRow(unitNumber),
    summary: getSummary(),
  };
}

function handleBulkMark(msg: Record<string, unknown>) {
  if (!Array.isArray(msg.units)) {
    return { ok: false, error: "units must be a list" };
  }
  const status = String(msg.status || "completed");
  if (status !== "not_started" && status !== "in_progress" && status !== "completed") {
    return { ok: false, error: "invalid status" };
  }

  const db = getDb();
  const nowIso = utcNowIso();
  let updated = 0;
  for (const u of msg.units) {
    if (typeof u !== "number" || !Number.isInteger(u) || u < 1 || u > MAX_UNITS) {
      continue;
    }
    const cur = getUnitRow(u);
    let comp = cur.completion_count;
    if (status === "completed" && comp === 0) comp = 1;
    else if (status === "not_started") comp = 0;

    db.prepare(
      `INSERT INTO egiu_units (
         unit_number, status, completion_count, needs_review, note, total_seconds, last_studied_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(unit_number) DO UPDATE SET
         status = excluded.status,
         completion_count = excluded.completion_count,
         updated_at = excluded.updated_at`
    ).run(
      u,
      status,
      comp,
      cur.needs_review ? 1 : 0,
      cur.note,
      cur.total_seconds,
      cur.last_studied_at,
      nowIso
    );
    updated += 1;
  }

  return { ok: true, updated, summary: getSummary() };
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  try {
    const msg = (await request.json()) as Record<string, unknown>;
    const action = msg.action;

    let result: Record<string, unknown>;
    if (action === "ping") {
      result = {
        ok: true,
        bridge: "http",
        db_path: getHubDbPath(),
        summary: getSummary(),
      };
    } else if (action === "record_time") {
      result = handleRecordTime(msg);
    } else if (action === "get_state") {
      const rawUnit = msg.unit_number;
      const unitState =
        typeof rawUnit === "number" &&
        Number.isInteger(rawUnit) &&
        rawUnit >= 1 &&
        rawUnit <= MAX_UNITS
          ? getUnitRow(rawUnit)
          : null;
      result = { ok: true, unit: unitState, summary: getSummary() };
    } else if (action === "update_unit") {
      result = handleUpdateUnit(msg);
    } else if (action === "bulk_mark") {
      result = handleBulkMark(msg);
    } else {
      result = { ok: false, error: `Unknown action: ${String(action)}` };
    }

    return NextResponse.json(result, { headers: CORS_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Bridge error" },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
