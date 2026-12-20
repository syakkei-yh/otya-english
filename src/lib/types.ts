export type WordStatus = "new" | "◎" | "△" | "×";
export type Rating = "◎" | "△" | "×";

export type PracticeTone = "daily" | "business" | "academic" | "casual";

export interface DeckConfig {
  deckName: string;
  wordField: string;
  meaningField: string;
  enabled: boolean;
}

export interface AnkiSettings {
  ankiConnectUrl: string;
  decks: DeckConfig[];
}

export interface SheetsSettings {
  spreadsheetUrl: string;
}

export interface PracticeDefaults {
  selectedDecks: string[];
  wordCount: number;
  tone: PracticeTone;
  includePattern: boolean;
  socraticMode?: boolean;
  hideTargets?: boolean;
}

export type ProductiveVerdict = "PROMOTE" | "RECEPTIVE_ONLY" | "DUPLICATE";
export type PriorityTier = "toeic" | "toefl" | "legal" | "general";

export interface ProductiveCardData {
  target_chunk: string;
  hint_initial: string;
  hint_ja: string;
  cloze_blank: string;
  plain_english: string;
  sentence_full: string;
  sentence_ja: string;
  tone_tag: string;
  collocations: string;
}

export interface WordRecord {
  id: number;
  anki_note_id: number;
  word: string;
  meaning: string;
  deck_name: string;
  status: WordStatus;
  streak: number;
  practice_count: number;
  last_practiced_at: string | null;
  next_review_at: string | null;
  created_at: string;
  updated_at: string;
  productive_eligible: number;
  priority_tier: PriorityTier;
  verdict: ProductiveVerdict | null;
  duplicate_of: string | null;
  verdict_reason: string | null;
  productive_anki_note_id: number | null;
  context_example?: string | null;
  dynamic_example_en?: string | null;
  dynamic_example_ja?: string | null;
  dynamic_used_words?: string[];
}

export interface FluencySessionRecord {
  id: number;
  created_at: string;
  topic: string;
  round1_words: number | null;
  round1_wpm: number | null;
  round2_words: number | null;
  round2_wpm: number | null;
  round3_words: number | null;
  round3_wpm: number | null;
  transcript_r3: string | null;
  ai_feedback: string | null;
}

export interface PatternRecord {
  id: number;
  sheet_row_id: string;
  category: string;
  pattern: string;
  meaning: string;
  status: WordStatus;
  streak: number;
  practice_count: number;
  last_practiced_at: string | null;
  next_review_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TargetWord {
  wordId: number;
  word: string;
  pos: string;
  meaning: string;
}

export interface TargetPattern {
  patternId: number;
  category: string;
  pattern: string;
  meaning: string;
}

export interface TargetGrammar {
  unitNumber: number;
  title: string;
  sectionTitleJa: string;
  needsReview: boolean;
}

export interface GeneratedQuestion {
  japanesePrompt: string;
  sceneContext: string;
  tone: PracticeTone;
  targetWords: TargetWord[];
  targetPattern: TargetPattern | null;
  targetGrammar?: TargetGrammar | null;
}

export interface WordEvaluation {
  wordId: number;
  word: string;
  rating: Rating;
  comment: string;
  nextReviewDays?: number;
}

export interface PatternEvaluation {
  patternId: number;
  pattern: string;
  rating: Rating;
  comment: string;
  nextReviewDays?: number;
}

export interface GrammarEvaluation {
  unitNumber: number;
  title: string;
  rating: Rating;
  comment: string;
}

export type GradingVerdict = "pass" | "partial" | "fail";
export type TargetCheckStatus = "correct" | "misused" | "missing";
export type GradingIssueCategory = "accuracy" | "fluency" | "style";
export type GradingIssueSeverity = "critical" | "major" | "minor" | "neutral";
export type GradingErrorNature = "treatable" | "untreatable";

export interface GradingTargetCheckItem {
  itemId?: number;
  item: string;
  type: "vocab" | "syntax" | "grammar";
  status: TargetCheckStatus;
  note: string;
}

export interface GradingIssue {
  category: GradingIssueCategory;
  severity: GradingIssueSeverity;
  errorNature: GradingErrorNature;
  originalSpan: string;
  suggestedSpan: string;
  explanation: string;
}

export interface MinimalEditResult {
  text: string;
  isUnchanged: boolean;
}

export interface FluencyEditResult {
  text: string | null;
  note: string | null;
}

export interface GradingPolicyDetails {
  verdict: GradingVerdict;
  targetCheck: GradingTargetCheckItem[];
  minimalEdit: MinimalEditResult;
  fluencyEdit: FluencyEditResult;
  issues: GradingIssue[];
  summary: string;
}

export interface GradingResult {
  historyId: number;
  wordEvaluations: WordEvaluation[];
  patternEvaluation: PatternEvaluation | null;
  grammarEvaluation?: GrammarEvaluation | null;
  correctedAnswer: string;
  modelAnswer: string;
  overallFeedback: string;
  policyDetails?: GradingPolicyDetails | null;
}

export interface PracticeHistoryRecord {
  id: number;
  created_at: string;
  tone: PracticeTone;
  japanese_prompt: string;
  target_words: TargetWord[];
  target_pattern: TargetPattern | null;
  user_answer: string;
  corrected_answer: string;
  model_answer: string;
  overall_feedback: string;
  word_evaluations: WordEvaluation[];
  pattern_evaluation: PatternEvaluation | null;
  policy_details?: GradingPolicyDetails | null;
}
