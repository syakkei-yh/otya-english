"use client";

import { memo, useMemo } from "react";
import { diffWordsWithSpace } from "diff";

interface DiffViewProps {
  original: string;
  revised: string;
  className?: string;
}

function DiffView({
  original,
  revised,
  className = "",
}: DiffViewProps) {
  const parts = useMemo(
    () => diffWordsWithSpace(original.trim(), revised.trim()),
    [original, revised]
  );

  return (
    <div
      className={`font-editorial text-[18px] leading-[1.85] text-[#323325] break-words ${className}`}
    >
      {parts.map((part, idx) => {
        if (part.removed) {
          return (
            <del
              key={idx}
              className="bg-[#e8e3d9] text-[#7c7d6b] line-through decoration-[#7c7d6b]/80 px-1 mx-[1px] rounded-[5px]"
            >
              {part.value}
            </del>
          );
        }
        if (part.added) {
          return (
            <ins
              key={idx}
              className="no-underline bg-[#f5eebd] text-[#323325] font-semibold px-1 mx-[1px] rounded-[5px]"
            >
              {part.value}
            </ins>
          );
        }
        return <span key={idx}>{part.value}</span>;
      })}
    </div>
  );
}

export default memo(DiffView);
