import { NextResponse } from "next/server";
import {
  cleanAnkiMeaning,
  cleanAnkiWord,
  fetchProductiveCardStates,
  fetchReviewedNotesForDeck,
  isProductiveDeck,
  PRODUCTIVE_MODEL_NAME,
  resolveNoteFields,
} from "@/lib/anki";
import {
  DEFAULT_ANKI_SETTINGS,
  getDashboardStats,
  getSetting,
  saveSetting,
  syncProductiveCardStates,
  upsertWords,
} from "@/lib/db";
import type { AnkiSettings } from "@/lib/types";

export async function POST() {
  try {
    const settings = getSetting<AnkiSettings>(
      "anki_config",
      DEFAULT_ANKI_SETTINGS
    );
    const enabledDecks = settings.decks.filter(
      (d) => d.enabled && !isProductiveDeck(d.deckName)
    );

    if (enabledDecks.length === 0) {
      return NextResponse.json(
        {
          error:
            "同期対象のデッキが設定されていません。「設定」タブから同期したいデッキを追加・有効化してください。",
        },
        { status: 400 }
      );
    }

    const url = settings.ankiConnectUrl || "http://localhost:8765";
    const itemsToUpsert: Array<{
      ankiNoteId: number;
      word: string;
      meaning: string;
      deckName: string;
    }> = [];
    let skipped = 0;
    let totalFetched = 0;
    const perDeck: Array<{
      deckName: string;
      fetched: number;
      synced: number;
      wordField: string;
      meaningField: string;
      autoDetected: boolean;
    }> = [];
    const autoFixedMap = new Map<
      string,
      { wordField: string; meaningField: string }
    >();

    for (const deck of enabledDecks) {
      const notes = await fetchReviewedNotesForDeck(deck.deckName, url);
      totalFetched += notes.length;
      let deckSynced = 0;
      let deckAutoDetected = false;
      let effectiveWordField = deck.wordField;
      let effectiveMeaningField = deck.meaningField;

      for (const note of notes) {
        if (note.modelName === PRODUCTIVE_MODEL_NAME) {
          skipped += 1;
          continue;
        }
        const resolved = resolveNoteFields(
          note,
          deck.wordField,
          deck.meaningField
        );
        const word = cleanAnkiWord(resolved.rawWord);
        const meaning = cleanAnkiMeaning(resolved.rawMeaning);

        if (!word) {
          skipped += 1;
          continue;
        }

        if (resolved.autoDetected && !deckAutoDetected) {
          deckAutoDetected = true;
          effectiveWordField = resolved.wordField;
          effectiveMeaningField = resolved.meaningField;
        }

        itemsToUpsert.push({
          ankiNoteId: note.noteId,
          word,
          meaning: meaning || "(意味なし)",
          deckName: deck.deckName,
        });
        deckSynced += 1;
      }

      if (deckAutoDetected && deckSynced > 0) {
        autoFixedMap.set(deck.deckName, {
          wordField: effectiveWordField,
          meaningField: effectiveMeaningField,
        });
      }

      perDeck.push({
        deckName: deck.deckName,
        fetched: notes.length,
        synced: deckSynced,
        wordField: effectiveWordField,
        meaningField: effectiveMeaningField,
        autoDetected: deckAutoDetected,
      });
    }

    // Auto-heal saved field mappings when configured fields (e.g. Front/Back) didn't match the deck's actual note fields
    let updatedAnkiSettings: AnkiSettings | undefined;
    if (autoFixedMap.size > 0) {
      updatedAnkiSettings = {
        ...settings,
        decks: settings.decks.map((d) => {
          const fix = autoFixedMap.get(d.deckName);
          return fix
            ? { ...d, wordField: fix.wordField, meaningField: fix.meaningField }
            : d;
        }),
      };
      saveSetting("anki_config", updatedAnkiSettings);
    }

    if (itemsToUpsert.length === 0) {
      const reason =
        totalFetched === 0
          ? "有効なデッキに学習済み（復習・学習中）カードがまだありません。Ankiでカードを1回以上学習してから同期してください。"
          : `カードは ${totalFetched} 件見つかりましたが、英単語フィールドが空のため取り込めませんでした。設定画面で各デッキの「フィールド取得」を実行し、英単語・意味のフィールドを確認してください。`;
      return NextResponse.json({ error: reason, perDeck }, { status: 400 });
    }

    const { added, updated } = upsertWords(itemsToUpsert);

    // Bidirectional sync for 00000_産出トレーニング: promote matured (>=14d) and reinforce lapsed (lapses>=2, ivl<=3d)
    let productiveMaturitySynced = 0;
    let productiveLapseReinforced = 0;
    try {
      const states = await fetchProductiveCardStates(url, 14);
      if (states.length > 0) {
        const res = syncProductiveCardStates(states);
        productiveMaturitySynced = res.promoted;
        productiveLapseReinforced = res.reinforced;
      }
    } catch {
      // Non-fatal productive state sync
    }

    const stats = getDashboardStats();

    return NextResponse.json({
      synced: itemsToUpsert.length,
      added,
      updated,
      skipped,
      autoFixedCount: autoFixedMap.size,
      productiveMaturitySynced,
      productiveLapseReinforced,
      anki: updatedAnkiSettings,
      perDeck,
      stats,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Ankiとの同期中にエラーが発生しました。",
      },
      { status: 500 }
    );
  }
}
