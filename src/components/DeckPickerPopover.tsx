"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Minus,
} from "lucide-react";

interface DeckCountItem {
  deck_name: string;
  count: number;
}

interface DeckGroup {
  rootName: string;
  displayLabel: string;
  totalCount: number;
  isHierarchical: boolean;
  items: Array<{
    deckName: string;
    shortName: string;
    count: number;
  }>;
}

function shortenLabel(name: string, maxLen = 22): string {
  const clean = name.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function buildDeckGroups(availableDecks: DeckCountItem[]): DeckGroup[] {
  const map = new Map<string, DeckCountItem[]>();
  for (const d of availableDecks) {
    const idx = d.deck_name.indexOf("::");
    const root = idx >= 0 ? d.deck_name.slice(0, idx) : d.deck_name;
    const list = map.get(root);
    if (list) list.push(d);
    else map.set(root, [d]);
  }

  const groups: DeckGroup[] = [];
  for (const [rootName, rawItems] of map.entries()) {
    const hasSubdecks =
      rawItems.length > 1 || rawItems.some((i) => i.deck_name.includes("::"));
    const items = rawItems.map((item) => {
      const prefix = `${rootName}::`;
      const shortName = item.deck_name.startsWith(prefix)
        ? item.deck_name.slice(prefix.length)
        : item.deck_name;
      return {
        deckName: item.deck_name,
        shortName,
        count: item.count,
      };
    });
    const totalCount = items.reduce((sum, i) => sum + i.count, 0);
    groups.push({
      rootName,
      displayLabel: shortenLabel(rootName, 26),
      totalCount,
      isHierarchical: hasSubdecks,
      items,
    });
  }
  return groups;
}

const TriCheckbox = memo(function TriCheckbox({
  state,
}: {
  state: "all" | "some" | "none";
}) {
  return (
    <span
      aria-hidden
      className={`inline-flex items-center justify-center w-4 h-4 rounded-[5px] border transition-colors shrink-0 ${
        state === "none"
          ? "bg-white border-[#b8baa4]"
          : "bg-[#55563f] border-[#55563f] text-[#f3eba8]"
      }`}
    >
      {state === "all" && <Check className="w-3 h-3 stroke-[2.75]" />}
      {state === "some" && <Minus className="w-3 h-3 stroke-[2.75]" />}
    </span>
  );
});

interface DeckPickerPopoverProps {
  availableDecks: DeckCountItem[];
  selectedDecks: string[];
  onChangeDecks: (next: string[]) => void;
}

function DeckPickerPopover({
  availableDecks,
  selectedDecks,
  onChangeDecks,
}: DeckPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [expandedRoots, setExpandedRoots] = useState<Record<string, boolean>>(
    {}
  );
  const containerRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(
    () => buildDeckGroups(availableDecks),
    [availableDecks]
  );

  const allDeckNames = useMemo(
    () => availableDecks.map((d) => d.deck_name),
    [availableDecks]
  );

  // Empty selectedDecks means "all decks active"
  const isAllMode =
    selectedDecks.length === 0 ||
    allDeckNames.every((name) => selectedDecks.includes(name));

  const effectiveSet = useMemo(
    () => new Set(isAllMode ? allDeckNames : selectedDecks),
    [isAllMode, allDeckNames, selectedDecks]
  );

  const totalWords = useMemo(
    () => availableDecks.reduce((acc, d) => acc + d.count, 0),
    [availableDecks]
  );

  const selectedWords = useMemo(
    () =>
      availableDecks.reduce(
        (acc, d) => (effectiveSet.has(d.deck_name) ? acc + d.count : acc),
        0
      ),
    [availableDecks, effectiveSet]
  );

  const selectedDeckCount = useMemo(
    () => availableDecks.filter((d) => effectiveSet.has(d.deck_name)).length,
    [availableDecks, effectiveSet]
  );

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const commitSet = (nextSet: Set<string>) => {
    const valid = allDeckNames.filter((name) => nextSet.has(name));
    // Normalize "all selected" or "0 selected" back to [] (= all) cleanly
    if (valid.length === 0 || valid.length === allDeckNames.length) {
      onChangeDecks([]);
    } else {
      onChangeDecks(valid);
    }
  };

  const toggleSingleDeck = (deckName: string) => {
    const next = new Set(effectiveSet);
    if (next.has(deckName)) {
      if (next.size <= 1) return; // keep at least 1 deck active
      next.delete(deckName);
    } else {
      next.add(deckName);
    }
    commitSet(next);
  };

  const toggleGroup = (group: DeckGroup) => {
    const next = new Set(effectiveSet);
    const groupNames = group.items.map((i) => i.deckName);
    const allChecked = groupNames.every((n) => next.has(n));
    if (allChecked) {
      // Uncheck entire group unless it would leave 0 decks selected
      const remaining = allDeckNames.filter(
        (n) => next.has(n) && !groupNames.includes(n)
      );
      if (remaining.length === 0) return;
      for (const n of groupNames) next.delete(n);
    } else {
      for (const n of groupNames) next.add(n);
    }
    commitSet(next);
  };

  const selectOnlyGroup = (group: DeckGroup) => {
    const names = group.items.map((i) => i.deckName);
    if (names.length === allDeckNames.length) {
      onChangeDecks([]);
    } else {
      onChangeDecks(names);
    }
  };

  // Concise trigger button summary
  const triggerSummary = useMemo(() => {
    if (isAllMode) {
      return `全デッキ (${totalWords}語)`;
    }
    const activeGroups = groups.filter((g) =>
      g.items.some((i) => effectiveSet.has(i.deckName))
    );
    if (
      activeGroups.length === 1 &&
      activeGroups[0].items.every((i) => effectiveSet.has(i.deckName))
    ) {
      return `${shortenLabel(activeGroups[0].rootName, 16)} (${selectedWords}語)`;
    }
    return `${selectedDeckCount}/${availableDecks.length}デッキ (${selectedWords}語)`;
  }, [
    isAllMode,
    totalWords,
    groups,
    effectiveSet,
    selectedWords,
    selectedDeckCount,
    availableDecks.length,
  ]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`inline-flex items-center gap-2 px-3 py-1 rounded-[12px] border text-[12px] font-semibold transition-colors cursor-pointer ${
          open
            ? "bg-[#faf6d8] border-[#55563f] text-[#323325]"
            : "bg-white hover:bg-[#faf6d8] border-[#c9cbb6] hover:border-[#55563f] text-[#323325]"
        }`}
      >
        <Layers className="w-3.5 h-3.5 text-[#55563f] shrink-0" />
        <span className="tabular-nums whitespace-nowrap">{triggerSummary}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#7c7d6b] transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="出題デッキを選択"
          className="absolute left-0 top-full mt-2 z-40 w-[min(92vw,440px)] rounded-[16px] bg-white border border-[#c9cbb6] shadow-[0_14px_34px_rgba(50,51,37,0.14)] overflow-hidden"
        >
          {/* Header + Quick Presets */}
          <div className="px-4 py-3 bg-[#f4f0e9] border-b border-[#c9cbb6] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="ed-kicker">Decks — 出題デッキ選択</span>
              <span className="text-[11px] text-[#7c7d6b] tabular-nums">
                {selectedDeckCount}/{availableDecks.length} デッキ・{selectedWords}語
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangeDecks([])}
                className={`px-2.5 py-0.5 rounded-[9px] text-[11px] font-bold border transition-colors cursor-pointer ${
                  isAllMode
                    ? "bg-[#55563f] text-[#f3eba8] border-[#55563f]"
                    : "bg-white text-[#55563f] border-[#c9cbb6] hover:bg-[#faf6d8]"
                }`}
              >
                すべて
              </button>
              {groups.length > 1 &&
                groups.map((g) => {
                  const isOnlyThis =
                    !isAllMode &&
                    selectedDeckCount === g.items.length &&
                    g.items.every((i) => effectiveSet.has(i.deckName));
                  return (
                    <button
                      key={g.rootName}
                      type="button"
                      onClick={() => selectOnlyGroup(g)}
                      title={`${g.rootName} のみを選択`}
                      className={`px-2.5 py-0.5 rounded-[9px] text-[11px] font-semibold border transition-colors cursor-pointer ${
                        isOnlyThis
                          ? "bg-[#55563f] text-[#f3eba8] border-[#55563f]"
                          : "bg-white text-[#55563f] border-[#c9cbb6] hover:bg-[#faf6d8]"
                      }`}
                    >
                      {shortenLabel(g.rootName, 14)}のみ
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Hierarchical Deck List */}
          <div className="max-h-[340px] overflow-y-auto divide-y divide-[#c9cbb6]/55 p-2 space-y-1">
            {groups.map((group) => {
              const checkedCount = group.items.filter((i) =>
                effectiveSet.has(i.deckName)
              ).length;
              const checkState: "all" | "some" | "none" =
                checkedCount === group.items.length
                  ? "all"
                  : checkedCount > 0
                  ? "some"
                  : "none";

              if (!group.isHierarchical) {
                const single = group.items[0];
                return (
                  <button
                    key={single.deckName}
                    type="button"
                    onClick={() => toggleSingleDeck(single.deckName)}
                    className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-[10px] hover:bg-[#f4f0e9] transition-colors text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <TriCheckbox state={checkState} />
                      <span
                        className="text-[12.5px] font-semibold text-[#323325] truncate"
                        title={single.deckName}
                      >
                        {single.deckName}
                      </span>
                    </span>
                    <span className="text-[11.5px] text-[#7c7d6b] tabular-nums shrink-0">
                      {single.count}語
                    </span>
                  </button>
                );
              }

              const isExpanded = Boolean(expandedRoots[group.rootName]);

              return (
                <div key={group.rootName} className="pt-1 first:pt-0">
                  {/* Parent Group Row */}
                  <div className="flex items-center gap-1 rounded-[10px] hover:bg-[#f4f0e9] transition-colors pr-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedRoots((prev) => ({
                          ...prev,
                          [group.rootName]: !prev[group.rootName],
                        }))
                      }
                      aria-label={isExpanded ? "サブデッキを閉じる" : "サブデッキを展開"}
                      className="p-2 text-[#7c7d6b] hover:text-[#323325] cursor-pointer shrink-0"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleGroup(group)}
                      className="flex-1 flex items-center justify-between gap-2 py-2 text-left min-w-0 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <TriCheckbox state={checkState} />
                        <span
                          className="text-[12.5px] font-semibold text-[#323325] truncate"
                          title={group.rootName}
                        >
                          {group.rootName}
                        </span>
                      </span>
                      <span className="text-[11px] text-[#7c7d6b] tabular-nums shrink-0">
                        {checkedCount}/{group.items.length}・{group.totalCount}語
                      </span>
                    </button>
                  </div>

                  {/* Child Subdecks */}
                  {isExpanded && (
                    <div className="ml-6 pl-2.5 mt-1 mb-1.5 border-l border-[#c9cbb6] space-y-0.5">
                      {group.items.map((child) => {
                        const childActive = effectiveSet.has(child.deckName);
                        return (
                          <button
                            key={child.deckName}
                            type="button"
                            onClick={() => toggleSingleDeck(child.deckName)}
                            className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[8px] hover:bg-[#f4f0e9] transition-colors text-left cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <TriCheckbox
                                state={childActive ? "all" : "none"}
                              />
                              <span
                                className="text-[12px] text-[#323325] truncate"
                                title={child.deckName}
                              >
                                {child.shortName}
                              </span>
                            </span>
                            <span className="text-[11px] text-[#7c7d6b] tabular-nums shrink-0">
                              {child.count}語
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(DeckPickerPopover);
