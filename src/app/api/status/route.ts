import { NextResponse } from "next/server";
import { getAiSettings, getDashboardStats } from "@/lib/db";

export async function GET() {
  const ai = getAiSettings();
  const effectiveKey = (ai.geminiApiKey || process.env.GEMINI_API_KEY || "").trim();
  const apiKeyConfigured =
    effectiveKey.length > 0 && effectiveKey !== "YOUR_GEMINI_API_KEY_HERE";
  const keyHint = apiKeyConfigured
    ? `${effectiveKey.slice(0, 6)}…${effectiveKey.slice(-4)}`
    : "";
  const model = (ai.model || process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();
  const stats = getDashboardStats();

  return NextResponse.json({
    apiKeyConfigured,
    keyHint,
    model,
    onboardingDone: ai.onboardingDone,
    stats,
  });
}
