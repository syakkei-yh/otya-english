# Otya English — Personal Reading & Active Vocab Studio

**English Reader**（英語記事の多読・AI辞書・段落翻訳）と **Active Vocab**（Anki連携・能動語彙英作文トレーニング）を1つに統合した、Mac / Windows 両対応のデスクトップアプリです。

## 特徴
- **インストールだけで完結**：Python や Node.js の導入不要（Mac は `.dmg`、Windows は `.exe`）。
- **初回セットアップウィザード**：起動直後の画面で Gemini API キーと興味のある記事ジャンルを選ぶだけでスタートできます。
- **記事の自由なカスタマイズ**：プリセット（AI・テック / ビジネス・経済 / 科学・医療 / 法務・政策 / カルチャー / 国際ニュース）に加え、好きなトピック・海外メディアURL・RSSフィードを自由に追加できます。
- **Reader → Active Vocab の自動循環**：記事で保存した単語は Anki 用 CSV 出力と同時に Active Vocab の単語帳にも自動反映されます（AnkiConnect との同期にも対応）。

---

## ローカルでビルドする（Mac）
```bash
npm install
npm run dist:mac
```
`dist/` フォルダに `.dmg` インストーラーが生成されます。

## Windows 版（`.exe`）＆ Mac 版（`.dmg`）を自動ビルドして配布する
1. このフォルダを GitHub のリポジトリにプッシュします。
2. GitHub の **Actions** タブから `Build & Release Otya English (Mac & Windows)` を実行する（または `git tag v1.0.0 && git push origin v1.0.0` でタグをプッシュ）。
3. 数分で **Mac 用 `.dmg`** と **Windows 用 `.exe` インストーラー** が自動生成され、友達にそのまま配布できます。

> **配布時のメモ（コード署名なしの場合）**
> - **Windows**: 初回実行時に SmartScreen の警告が出た場合は「詳細情報 → 実行」を押してください。
> - **Mac**: 初回起動時に開発元の警告が出た場合は、アプリアイコンを右クリック →「開く」から起動してください。
