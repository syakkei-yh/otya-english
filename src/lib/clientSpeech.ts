"use client";

const PREFERRED_VOICE_NAMES = [
  "Samantha",
  "Daniel",
  "Karen",
  "Moira",
  "Tessa",
  "Alex",
  "Google US English",
  "Google UK English Female",
];

const NOVELTY_VOICE_RE =
  /Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox/i;

const MAX_BLOB_CACHE = 64;
const blobUrlCache = new Map<string, string>();

let activeAudio: HTMLAudioElement | null = null;
let activeAbort: AbortController | null = null;
let activeOnEnd: (() => void) | null = null;
let playSeq = 0;

let cachedEnglishVoice: SpeechSynthesisVoice | null | undefined = undefined;
let voiceListenerBound = false;

function pickEnglishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  if (
    !voiceListenerBound &&
    typeof window.speechSynthesis.addEventListener === "function"
  ) {
    voiceListenerBound = true;
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      cachedEnglishVoice = undefined;
    });
  }
  if (cachedEnglishVoice !== undefined) {
    return cachedEnglishVoice;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  for (const name of PREFERRED_VOICE_NAMES) {
    const found = voices.find((v) => v.name.includes(name));
    if (found) {
      cachedEnglishVoice = found;
      return found;
    }
  }

  cachedEnglishVoice =
    voices.find((v) => v.lang === "en-US" && !NOVELTY_VOICE_RE.test(v.name)) ||
    voices.find((v) => v.lang.startsWith("en") && !NOVELTY_VOICE_RE.test(v.name)) ||
    null;
  return cachedEnglishVoice;
}

export function stopSpeech() {
  playSeq += 1;
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
    }
  }
  if (activeOnEnd) {
    const cb = activeOnEnd;
    activeOnEnd = null;
    cb();
  }
}

function speakWithWebSpeech(text: string, rate: number, seq: number, onEnd?: () => void) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onEnd?.();
    return;
  }
  const synth = window.speechSynthesis;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  u.rate = rate;
  const voice = pickEnglishVoice();
  if (voice) u.voice = voice;

  const done = () => {
    if (playSeq === seq) {
      activeOnEnd = null;
      onEnd?.();
    }
  };
  u.onend = done;
  u.onerror = done;
  activeOnEnd = onEnd ?? null;

  if (synth.speaking || synth.pending) {
    synth.cancel();
  }
  synth.speak(u);
}

export async function playSpeech(
  text: string,
  options?: { rate?: number; onEnd?: () => void }
): Promise<void> {
  const cleaned = (text || "").trim();
  if (!cleaned || typeof window === "undefined") {
    options?.onEnd?.();
    return;
  }

  stopSpeech();
  const seq = playSeq;
  const rate = options?.rate ?? 1.0;
  const onEnd = options?.onEnd;
  activeOnEnd = onEnd ?? null;

  const cacheKey = `${rate.toFixed(2)}::${cleaned}`;
  const playBlobUrl = (url: string) => {
    if (playSeq !== seq) return;
    const audio = new Audio(url);
    activeAudio = audio;
    const finish = () => {
      if (activeAudio === audio) activeAudio = null;
      if (playSeq === seq) {
        activeOnEnd = null;
        onEnd?.();
      }
    };
    audio.onended = finish;
    audio.onerror = finish;
    audio.play().catch(() => {
      if (playSeq === seq) {
        speakWithWebSpeech(cleaned, rate, seq, onEnd);
      }
    });
  };

  const cachedUrl = blobUrlCache.get(cacheKey);
  if (cachedUrl) {
    blobUrlCache.delete(cacheKey);
    blobUrlCache.set(cacheKey, cachedUrl);
    playBlobUrl(cachedUrl);
    return;
  }

  const controller = new AbortController();
  activeAbort = controller;

  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: cleaned, rate }),
      signal: controller.signal,
    });

    if (playSeq !== seq) return;
    activeAbort = null;

    if (res.status === 200) {
      const blob = await res.blob();
      if (playSeq !== seq) return;
      if (blob.size > 0) {
        const url = URL.createObjectURL(blob);
        blobUrlCache.set(cacheKey, url);
        if (blobUrlCache.size > MAX_BLOB_CACHE) {
          const oldestKey = blobUrlCache.keys().next().value;
          if (oldestKey !== undefined) {
            const oldUrl = blobUrlCache.get(oldestKey);
            blobUrlCache.delete(oldestKey);
            if (oldUrl) URL.revokeObjectURL(oldUrl);
          }
        }
        playBlobUrl(url);
        return;
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return;
    }
  }

  if (playSeq !== seq) return;
  speakWithWebSpeech(cleaned, rate, seq, onEnd);
}
