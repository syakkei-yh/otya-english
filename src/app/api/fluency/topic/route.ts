import { NextResponse } from "next/server";
import {
  getDiscussSessionById,
  listDiscussSessionSummaries,
} from "@/lib/db";
import { generateFluencyTopicWithGemini } from "@/lib/gemini";
import {
  getReaderArticle,
  getReaderArticleBody,
  listReaderArticles,
} from "@/lib/reader";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      domain?: string;
      source?: "random" | "recent_article" | "recent_discuss";
    };

    const source = body.source || "random";
    let sourceContext:
      | {
          kind: "article" | "discuss";
          title: string;
          excerpt: string;
          targetWords?: string[];
        }
      | undefined;

    if (source === "recent_discuss") {
      const summaries = listDiscussSessionSummaries(1);
      if (summaries.length > 0) {
        const latest = getDiscussSessionById(summaries[0].id);
        if (latest) {
          let excerpt = "";
          try {
            excerpt = getReaderArticleBody(latest.articleFile).slice(0, 1800);
          } catch {
            excerpt = latest.turns
              .slice(-4)
              .map((t) => `${t.role}: ${t.content}`)
              .join("\n")
              .slice(0, 1800);
          }
          sourceContext = {
            kind: "discuss",
            title: latest.articleTitle,
            excerpt,
            targetWords: latest.targetWords.map((w) => w.expression),
          };
        }
      }
    }

    if (
      source === "recent_article" ||
      (source === "recent_discuss" && !sourceContext)
    ) {
      const articles = listReaderArticles();
      const preferred =
        articles.find((a) => a.status === "read") || articles[0];
      if (preferred) {
        try {
          const full = getReaderArticle(preferred.file);
          const articleWords =
            full.draft_words.length > 0
              ? full.draft_words
              : full.saved_words || [];
          sourceContext = {
            kind: "article",
            title: full.meta.title || preferred.file,
            excerpt: full.body.slice(0, 1800),
            targetWords: articleWords.map((w) => w.expression),
          };
        } catch {
          // fall back to random domain
        }
      }
    }

    const result = await generateFluencyTopicWithGemini(
      body.domain || "TOEFL / Everyday",
      sourceContext
    );
    return NextResponse.json({
      ...result,
      targetWords: sourceContext?.targetWords || [],
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "トピック生成に失敗しました。",
      },
      { status: 500 }
    );
  }
}
