"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";

interface VoiceInputButtonProps {
  onTranscript: (text: string) => void;
  language?: "en" | "mixed";
  disabled?: boolean;
  compact?: boolean;
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function VoiceInputButton({
  onTranscript,
  language = "en",
  disabled = false,
  compact = false,
}: VoiceInputButtonProps) {
  const [status, setStatus] = useState<"idle" | "recording" | "transcribing">("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const showTempError = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    setErrorMsg(msg);
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setErrorMsg(null);
    }, 4500);
  }, []);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.onstop = null;
          rec.stop();
        } catch {
          // ignore
        }
      }
      cleanupMedia();
    };
  }, [cleanupMedia]);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        cleanupMedia();
        setStatus("idle");
      }
    }
  }, [cleanupMedia]);

  const startRecording = useCallback(async () => {
    if (disabled || status !== "idle") return;
    setErrorMsg(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      showTempError("この環境ではマイク録音を利用できません。");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const recordedMime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: recordedMime });
        chunksRef.current = [];
        cleanupMedia();

        if (!mountedRef.current) return;
        if (blob.size < 400) {
          setStatus("idle");
          showTempError("音声が短すぎました。もう一度話してみてください。");
          return;
        }

        setStatus("transcribing");
        try {
          const ext = recordedMime.includes("mp4")
            ? "m4a"
            : recordedMime.includes("ogg")
              ? "ogg"
              : "webm";
          const form = new FormData();
          form.append("audio", blob, `voice.${ext}`);
          form.append("language", language);

          const res = await fetch("/api/stt", {
            method: "POST",
            body: form,
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!mountedRef.current) return;
          if (!res.ok) {
            throw new Error(data.error || "文字起こしに失敗しました。");
          }
          const transcript = (data.text || "").trim();
          if (!transcript) {
            showTempError("音声を聞き取れませんでした。もう一度お試しください。");
          } else {
            onTranscript(transcript);
          }
        } catch (err) {
          showTempError(
            err instanceof Error ? err.message : "文字起こしに失敗しました。"
          );
        } finally {
          if (mountedRef.current) setStatus("idle");
        }
      };

      recorder.onerror = () => {
        cleanupMedia();
        if (mountedRef.current) {
          setStatus("idle");
          showTempError("録音中にエラーが発生しました。");
        }
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setElapsedSec(0);
      setStatus("recording");
      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      cleanupMedia();
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        showTempError(
          "マイクへのアクセスが許可されていません。Macの「システム設定 → プライバシーとセキュリティ → マイク」を確認してください。"
        );
      } else if (name === "NotFoundError") {
        showTempError("マイクが見つかりませんでした。");
      } else {
        showTempError("マイクの起動に失敗しました。");
      }
    }
  }, [cleanupMedia, disabled, language, onTranscript, showTempError, status]);

  const handleClick = useCallback(() => {
    if (status === "recording") {
      stopRecording();
    } else if (status === "idle") {
      void startRecording();
    }
  }, [startRecording, status, stopRecording]);

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={disabled || status === "transcribing"}
        title={
          status === "recording"
            ? "クリックして録音を終了・文字起こし"
            : "マイクで話して英語を音声入力"
        }
        className={`inline-flex items-center gap-1.5 rounded-[13px] border font-bold transition-colors cursor-pointer disabled:opacity-45 ${
          compact ? "px-3 py-1.5 text-[12px]" : "px-3.5 py-2 text-[12.5px]"
        } ${
          status === "recording"
            ? "bg-[#a62b22] hover:bg-[#8c231b] border-[#8c231b] text-white"
            : status === "transcribing"
              ? "bg-[#f4f0e9] border-[#c9cbb6] text-[#55563f]"
              : "bg-white hover:bg-[#f4f0e9] border-[#c9cbb6] hover:border-[#55563f] text-[#323325]"
        }`}
      >
        {status === "recording" ? (
          <>
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            <Square className="w-3 h-3 fill-current" />
            <span>録音停止 ({formatDuration(elapsedSec)})</span>
          </>
        ) : status === "transcribing" ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>文字起こし中…</span>
          </>
        ) : (
          <>
            <Mic className="w-3.5 h-3.5 text-[#008658]" />
            <span>音声入力</span>
          </>
        )}
      </button>
      {errorMsg && (
        <span className="text-[11.5px] text-[#a62b22] max-w-[340px] leading-snug">
          {errorMsg}
        </span>
      )}
    </div>
  );
}

export default memo(VoiceInputButton);
