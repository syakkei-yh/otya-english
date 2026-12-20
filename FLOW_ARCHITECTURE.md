# Otya English Ecosystem — Knowledge Flow Contract (Single Source of Truth)

このドキュメントは、4アプリ（`otya-english` / `otya-vocab-refresher` / `otya-egiu-tracker` / `otya-voyage`）と共通DB（`~/Library/Application Support/OtyaEnglishHub/english_hub.db`）における**知識の閉ループ契約（Definition of Done）**を定義します。

> **AIエージェント向けルール**：最適化・改修を行う前に必ず本ドキュメントと `npm run verify:flow` を確認し、**片道パッチ（入口だけ実装して出口・逆流を忘れる）やロジック二重化を避けること**。

---

## 1. 共通DBと書き込み責務

| テーブル | 主な書き込み元 | 読み取り元 |
| :--- | :--- | :--- |
| `words` | `otya-english` (Anki同期 / Reader読了 / 採点 / 産出カード / 自発発話), `otya-vocab-refresher` (`extract_and_sync.py`, `unlock_matured_upgrades.py`) | `otya-english`, `otya-voyage` |
| `patterns` | `otya-english` (Sheets同期 / 採点) | `otya-english` |
| `egiu_units` | `otya-egiu-tracker` (`egiu_native_host.py`), `otya-english` (採点時の `needs_review` 更新) | `otya-english`, `otya-voyage` |
| `dynamic_examples` | `otya-vocab-refresher` (`apply_examples.py`) | `otya-english` |
| `practice_history` / `socratic_sessions` / `fluency_sessions` | `otya-english` | `otya-english` |
| `learning_logs` | `otya-english`, `otya-egiu-tracker`, `otya-voyage` (手動ログ) | `otya-voyage` (Four Strands 集計) |

---

## 2. 必ず閉じているべき5つの知識ループ（DoD）

1. **Reader → Active Vocab / Discuss / Fluency**
   - `finishReaderArticle` は `words` へ `productive_eligible = 1, verdict = 'PROMOTE'` で自動登録する（既存語は `verdict IS NULL` の場合のみ昇格し、明示的な `RECEPTIVE_ONLY` / `DUPLICATE` は尊重）。
   - `finishReaderArticle` は `draft_words` を消去する前に `saved_words.json` へ永続化し、読了後に Discuss や 4/3/2 Speaking を開いても保存語彙を引き継げること。
2. **EGIU（文法）↔ Active Vocab（双方向ループ）**
   - `practice/generate` は `excludeEgiuUnitNumbers` で単元をローテーションし、認知負荷ガードとして「構文パターン有効時は `needsReview === true` の単元のみ併用」する。
   - `practice/grade` は `targetGrammar` を採点し、`updateEgiuUnitFromGrading` で `egiu_units.needs_review`（`◎` → 0、`△`/`×` → 1）を更新する。
3. **自由産出（Discuss & 4/3/2 Speaking）→ `words` SRS**
   - `src/lib/knowledgeFlow.ts` の `detectExpressionsInText` を共通利用し、Discuss（`discuss/route.ts`）と 4/3/2 Speaking（`fluency/sessions/route.ts`）の双方から自発使用語を `recordSpontaneousWordUsage` で SRS 更新する。
4. **Anki 産出カード（`00000_産出トレーニング`）↔ `words` SRS（双方向）**
   - 成熟（`interval >= 14d`）は `words` を `◎` へ昇格。
   - 苦戦・忘却（`lapses >= 2 && interval <= 3d`）は `next_review_at = now` へ前倒しし、`◎` → `△` へ降格して Active Vocab で補強。
   - このルールは `src/lib/knowledgeFlow.ts`（`syncProductiveCardStates`）と `otya-vocab-refresher/unlock_matured_upgrades.py` で完全一致させる。
5. **自動契約検証**
   - 変更後は必ず `npm run verify:flow` と `npx tsc --noEmit` を通すこと。
