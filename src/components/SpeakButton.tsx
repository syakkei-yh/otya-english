"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Square, Volume2 } from "lucide-react";
import { playSpeech, stopSpeech } from "@/lib/clientSpeech";

interface SpeakButtonProps {
  text: string;
  rate?: number;
  label?: string;
}

function SpeakButton({
  text,
  rate = 0.98,
  label = "読み上げ",
}: SpeakButtonProps) {
  const [speaking, setSpeaking] = useState(false);
  const speakingRef = useRef(false);

  useEffect(() => {
    return () => {
      if (speakingRef.current) {
        stopSpeech();
      }
    };
  }, []);

  const handleToggle = useCallback(() => {
    if (speakingRef.current) {
      stopSpeech();
      speakingRef.current = false;
      setSpeaking(false);
      return;
    }

    speakingRef.current = true;
    setSpeaking(true);
    void playSpeech(text, {
      rate,
      onEnd: () => {
        speakingRef.current = false;
        setSpeaking(false);
      },
    });
  }, [text, rate]);

  return (
    <button
      type="button"
      onClick={handleToggle}
      title={speaking ? "停止" : `${label}（Azure Neural / 音声再生）`}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[12px] border text-[11px] font-medium transition-colors cursor-pointer ${
        speaking
          ? "bg-[#55563f] text-white border-[#55563f]"
          : "bg-[#f4f0e9] hover:bg-[#faf6d8] text-[#55563f] border-[#c9cbb6] hover:border-[#55563f]"
      }`}
    >
      {speaking ? (
        <>
          <Square className="w-2.5 h-2.5 fill-current" />
          停止
        </>
      ) : (
        <>
          <Volume2 className="w-3 h-3" />
          {label}
        </>
      )}
    </button>
  );
}

export default memo(SpeakButton);
