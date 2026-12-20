import { NextResponse } from "next/server";
import {
  addManualVoyageLog,
  getVoyageSnapshot,
  updateVoyageDailyGoalKm,
  type LearningStrand,
} from "@/lib/voyage";

export async function GET() {
  try {
    const snapshot = await getVoyageSnapshot();
    return NextResponse.json(snapshot);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Voyage データの取得に失敗しました",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: "add_log" | "set_goal";
      strand?: LearningStrand;
      minutes?: number;
      detail?: string;
      dailyGoalKm?: number;
    };

    if (body.action === "set_goal") {
      if (typeof body.dailyGoalKm !== "number" || Number.isNaN(body.dailyGoalKm)) {
        return NextResponse.json(
          { error: "目標距離（km）を数値で指定してください。" },
          { status: 400 }
        );
      }
      updateVoyageDailyGoalKm(body.dailyGoalKm);
    } else {
      const minutes = Number(body.minutes);
      if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 600) {
        return NextResponse.json(
          { error: "学習時間は 1〜600 分の範囲で入力してください。" },
          { status: 400 }
        );
      }
      const strand: LearningStrand =
        body.strand === "input" ||
        body.strand === "output" ||
        body.strand === "language" ||
        body.strand === "fluency"
          ? body.strand
          : "input";
      addManualVoyageLog({
        strand,
        minutes,
        detail: String(body.detail || "").trim(),
      });
    }

    const snapshot = await getVoyageSnapshot();
    return NextResponse.json({ ok: true, snapshot });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Voyage ログの保存に失敗しました",
      },
      { status: 500 }
    );
  }
}
