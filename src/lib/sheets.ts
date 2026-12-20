export interface ParsedSheetPattern {
  sheetRowId: string;
  category: string;
  pattern: string;
  meaning: string;
}

export function buildCsvExportUrl(inputUrl: string): string {
  const trimmed = inputUrl.trim();
  const idMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!idMatch) {
    throw new Error(
      "GoogleスプレッドシートのURL形式が正しくありません。ブラウザのURLをそのまま貼り付けてください。"
    );
  }
  const spreadsheetId = idMatch[1];
  const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
  const gid = gidMatch ? gidMatch[1] : "0";
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${gid}`;
}

/**
 * RFC 4180 compliant CSV parser supporting quoted fields and commas/newlines inside quotes.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  // Strip UTF-8 BOM if present
  const input = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else if (ch === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

export async function fetchPatternsFromSheet(
  spreadsheetUrl: string
): Promise<ParsedSheetPattern[]> {
  const csvUrl = buildCsvExportUrl(spreadsheetUrl);
  let res: Response;
  try {
    res = await fetch(csvUrl, { cache: "no-store", redirect: "follow" });
  } catch {
    throw new Error(
      "Googleスプレッドシートに接続できませんでした。インターネット接続を確認してください。"
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error(
      "スプレッドシートにアクセスできませんでした。Googleスプレッドシートの共有設定を「リンクを知っている全員（閲覧者）」にしてください。"
    );
  }
  if (!res.ok) {
    throw new Error(
      `スプレッドシートの取得に失敗しました (HTTP ${res.status})。URLと共有設定を確認してください。`
    );
  }

  const contentType = res.headers.get("content-type") || "";
  const body = await res.text();
  if (contentType.includes("text/html") || body.trim().startsWith("<!DOCTYPE")) {
    throw new Error(
      "スプレッドシートが非公開のため読み込めませんでした。共有設定を「リンクを知っている全員（閲覧者）」にしてください。"
    );
  }

  const rows = parseCsv(body);
  if (rows.length < 2) {
    throw new Error("スプレッドシートにデータ行が見つかりませんでした。");
  }

  const headers = rows[0];
  const findCol = (keywords: string[], fallbackIndex: number) => {
    const idx = headers.findIndex((h) =>
      keywords.some((k) => h.toLowerCase().includes(k.toLowerCase()))
    );
    return idx >= 0 ? idx : fallbackIndex;
  };

  const idIdx = findCol(["id"], 0);
  const categoryIdx = findCol(["カテゴリ", "category", "分類"], 1);
  const patternIdx = findCol(["表現", "構文", "パターン", "pattern", "phrase"], 2);
  const meaningIdx = findCol(["意味", "ニュアンス", "meaning", "訳"], 3);

  const items: ParsedSheetPattern[] = [];

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const pattern = (r[patternIdx] || "").trim();
    if (!pattern) continue;

    const rawId = (r[idIdx] || "").trim();
    const category = (r[categoryIdx] || "その他").trim();
    const meaning = (r[meaningIdx] || "").trim();

    items.push({
      sheetRowId: rawId || `row-${i}-${pattern.slice(0, 24)}`,
      category,
      pattern,
      meaning: meaning || "(意味なし)",
    });
  }

  return items;
}
