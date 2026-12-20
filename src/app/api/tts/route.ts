import { NextResponse } from "next/server";
import { DEFAULT_AZURE_VOICE } from "@/lib/ankiExport";
import { getReaderSettings } from "@/lib/db";

const MAX_CACHE_ENTRIES = 128;

declare global {
  var __otyaTtsCache: Map<string, Buffer> | undefined;
}

function getTtsCache(): Map<string, Buffer> {
  if (!globalThis.__otyaTtsCache) {
    globalThis.__otyaTtsCache = new Map();
  }
  return globalThis.__otyaTtsCache;
}

function escapeXml(text: string): string {
  return (text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isAzureVoiceName(voice: string): boolean {
  return /^[a-z]{2}-[A-Z]{2}-.+Neural$/.test(voice);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      text?: string;
      rate?: number;
      voice?: string;
    };
    const text = (body?.text || "").trim().slice(0, 1200);
    if (!text) {
      return NextResponse.json({ error: "text is required" }, { status: 400 });
    }

    const readerCfg = getReaderSettings();
    const azureKey = (
      readerCfg.azureSpeechKey ||
      process.env.AZURE_SPEECH_KEY ||
      ""
    ).trim();
    const azureRegion = (
      readerCfg.azureSpeechRegion ||
      process.env.AZURE_SPEECH_REGION ||
      ""
    ).trim();

    if (!azureKey || !azureRegion) {
      return new NextResponse(null, { status: 204 });
    }

    const rawVoice =
      body?.voice?.trim() || readerCfg.azureSpeechVoice || DEFAULT_AZURE_VOICE;
    const voice = isAzureVoiceName(rawVoice) ? rawVoice : DEFAULT_AZURE_VOICE;
    const rateNum =
      typeof body?.rate === "number" && Number.isFinite(body.rate)
        ? Math.max(0.5, Math.min(1.5, body.rate))
        : 1.0;

    const cacheKey = `${voice}::${rateNum.toFixed(2)}::${text}`;
    const cache = getTtsCache();
    const cached = cache.get(cacheKey);
    if (cached) {
      // Refresh LRU order
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      return new NextResponse(new Uint8Array(cached), {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "private, max-age=3600",
        },
      });
    }

    const langMatch = voice.match(/^([a-z]{2}-[A-Z]{2})-/);
    const xmlLang = langMatch ? langMatch[1] : "en-US";
    const ratePct = Math.round((rateNum - 1.0) * 100);
    const inner =
      ratePct === 0
        ? escapeXml(text)
        : `<prosody rate="${ratePct >= 0 ? "+" : ""}${ratePct}%">${escapeXml(text)}</prosody>`;
    const ssml = `<speak version="1.0" xml:lang="${xmlLang}"><voice name="${escapeXml(voice)}">${inner}</voice></speak>`;

    const res = await fetch(
      `https://${encodeURIComponent(azureRegion)}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": azureKey,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3",
          "User-Agent": "OtyaEnglish",
        },
        body: ssml,
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!res.ok) {
      return new NextResponse(null, { status: 204 });
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      return new NextResponse(null, { status: 204 });
    }

    cache.set(cacheKey, buf);
    if (cache.size > MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return new NextResponse(null, { status: 204 });
  }
}
