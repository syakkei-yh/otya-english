import { NextResponse } from "next/server";
import { getDashboardStats, listWords, toggleWordProductive } from "@/lib/db";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const deck = searchParams.get("deck") || "all";
  const status = searchParams.get("status") || "all";
  const productiveFilter = (searchParams.get("productive") || "all") as
    | "all"
    | "eligible"
    | "receptive";
  const verdictFilter = (searchParams.get("verdict") || "all") as
    | "all"
    | "PROMOTE"
    | "RECEPTIVE_ONLY"
    | "DUPLICATE"
    | "unjudged";
  const query = searchParams.get("q") || "";
  const limit = Math.min(Number(searchParams.get("limit") || 200), 500);

  const result = listWords({
    deck,
    status,
    productiveFilter,
    verdictFilter,
    query,
    limit,
  });
  return NextResponse.json(result);
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      wordId?: number;
      productiveEligible?: boolean;
    };
    if (!body.wordId || typeof body.productiveEligible !== "boolean") {
      return NextResponse.json(
        { error: "wordId と productiveEligible を指定してください。" },
        { status: 400 }
      );
    }
    toggleWordProductive(body.wordId, body.productiveEligible);
    return NextResponse.json({
      ok: true,
      stats: getDashboardStats(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "産出対象の更新に失敗しました。",
      },
      { status: 500 }
    );
  }
}
