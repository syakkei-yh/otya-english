import { NextResponse } from "next/server";
import { listPatterns } from "@/lib/db";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category") || "all";
  const status = searchParams.get("status") || "all";
  const query = searchParams.get("q") || "";
  const limit = Math.min(Number(searchParams.get("limit") || 200), 500);

  const result = listPatterns({ category, status, query, limit });
  return NextResponse.json(result);
}
