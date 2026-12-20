import { NextResponse } from "next/server";
import { listPracticeHistory } from "@/lib/db";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Math.min(Number(searchParams.get("limit") || 50), 200);
  const history = listPracticeHistory(limit);
  return NextResponse.json({ history });
}
