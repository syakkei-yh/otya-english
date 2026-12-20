export interface AiSettings {
  geminiApiKey: string;
  model: string;
  onboardingDone: boolean;
}

export interface CustomArticleSource {
  id: string;
  name: string;
  type: "topic" | "rss" | "site";
  value: string;
  enabled: boolean;
}

export interface ReaderSettings {
  presetIds: string[];
  customSources: CustomArticleSource[];
  obsidianArticlesDir: string;
  exportDir: string;
  ankiExportDeck?: string;
  azureSpeechKey?: string;
  azureSpeechRegion?: string;
  azureSpeechVoice?: string;
}

export interface ArticlePreset {
  id: string;
  label: string;
  description: string;
  rssFeeds: Array<{ name: string; url: string }>;
  keywords: string;
}

export const ARTICLE_PRESETS: ArticlePreset[] = [
  {
    id: "tech_ai",
    label: "AI・テクノロジー",
    description: "AI・ソフトウェア・スタートアップ・最新テック動向",
    rssFeeds: [
      { name: "MIT Technology Review", url: "https://www.technologyreview.com/feed/" },
      { name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index" },
      { name: "The Verge", url: "https://www.theverge.com/rss/index.xml" },
    ],
    keywords: "artificial intelligence, software engineering, technology innovation",
  },
  {
    id: "business_econ",
    label: "ビジネス・経済",
    description: "世界経済・経営戦略・金融・マーケット分析",
    rssFeeds: [
      { name: "Harvard Business Review", url: "https://hbr.org/resources/pdfs/rss.xml" },
      { name: "Brookings", url: "https://www.brookings.edu/feed/" },
      { name: "BBC Business", url: "https://feeds.bbci.co.uk/news/business/rss.xml" },
    ],
    keywords: "global economy, business strategy, finance, markets",
  },
  {
    id: "science_health",
    label: "科学・医療・環境",
    description: "物理学・生命科学・心理学・気候変動",
    rssFeeds: [
      { name: "Quanta Magazine", url: "https://api.quantamagazine.org/feed/" },
      { name: "Nature News", url: "https://www.nature.com/nature.rss" },
      { name: "BBC Science", url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml" },
    ],
    keywords: "science discovery, neuroscience, medicine, climate",
  },
  {
    id: "law_policy",
    label: "法務・公共政策",
    description: "テック規制・国際法・コーポレートガバナンス・政策",
    rssFeeds: [
      { name: "Lawfare", url: "https://www.lawfaremedia.org/feed" },
      { name: "Harvard Law CorpGov", url: "https://corpgov.law.harvard.edu/feed/" },
      { name: "Brookings TechTank", url: "https://www.brookings.edu/topic/technology-innovation/feed/" },
    ],
    keywords: "AI regulation, corporate law, international policy, governance",
  },
  {
    id: "culture_ideas",
    label: "カルチャー・思考・エッセイ",
    description: "知的な長文エッセイ・デザイン・歴史・社会論",
    rssFeeds: [
      { name: "Aeon Essays", url: "https://aeon.co/feed.rss" },
      { name: "Works in Progress", url: "https://worksinprogress.co/feed/" },
      { name: "Nautilus", url: "https://nautil.us/feed/" },
    ],
    keywords: "essays, philosophy, design, history, society",
  },
  {
    id: "daily_global",
    label: "国際ニュース・時事",
    description: "読みやすい国際ニュース・世界のトピック全般",
    rssFeeds: [
      { name: "NPR News", url: "https://feeds.npr.org/1001/rss.xml" },
      { name: "BBC World", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
      { name: "The Guardian World", url: "https://www.theguardian.com/world/rss" },
    ],
    keywords: "world news, international affairs, society",
  },
];

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  presetIds: ["tech_ai", "culture_ideas"],
  customSources: [],
  obsidianArticlesDir: "",
  exportDir: "",
  ankiExportDeck: "Otya English",
  azureSpeechKey: "",
  azureSpeechRegion: "",
  azureSpeechVoice: "en-US-AvaMultilingualNeural",
};

export interface ReaderArticleMeta {
  file: string;
  title: string;
  source: string;
  url: string;
  published: string;
  collected: string;
  status: "unread" | "read";
  category: string;
  full_text: boolean;
}

export interface LookupWordCard {
  expression: string;
  ipa: string;
  wordtype: string;
  context_meaning: string;
  meaning: string;
  synonyms: string[];
  core_image: string;
  example_en: string;
  example_ja: string;
  jp_prompt: string;
  en_answer: string;
  point: string;
  _query?: string;
  _sentence?: string;
}

export interface SentenceAnalysisCard {
  translation: string;
  slash_reading: string;
  structure: string[];
  key_terms: Array<{ term: string; meaning: string }>;
}
