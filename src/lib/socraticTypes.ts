export interface SocraticPracticeRequest {
  japanesePrompt: string;
  sceneContext: string;
  targetWords: Array<{
    wordId: number;
    word: string;
    meaning: string;
    pos: string;
  }>;
  targetPattern?: {
    patternId: number;
    category: string;
    pattern: string;
    meaning: string;
  } | null;
  userAnswer: string;
  history: Array<{ role: "user" | "tutor"; content: string }>;
  round: number;
}

export interface SocraticPracticeResponse {
  readyForFinalGrade: boolean;
  probeQuestion: string;
  focusPoint: string;
  briefVerdict: string;
}

export interface SubskillProgress {
  id: string;
  name: string;
  description: string;
  level: number;
  verifiedCount: number;
  lastTestedTurn: number;
}

export interface DiscussTurn {
  id: string;
  role: "tutor" | "user";
  content: string;
  phase?: "diagnostic" | "drill" | "review" | "synthesis";
  coachingNote?: string;
  usedWords?: string[];
  createdAt: string;
}

export interface DiscussSession {
  id: string;
  articleFile: string;
  articleTitle: string;
  articleSource: string;
  languageMode: "en" | "mix";
  phase: "diagnostic" | "drill" | "review" | "synthesis" | "completed";
  targetWords: Array<{ expression: string; meaning: string }>;
  usedWords: string[];
  subskills: SubskillProgress[];
  turns: DiscussTurn[];
  updatedAt: string;
}

export interface DiscussSessionSummary {
  id: string;
  articleFile: string;
  articleTitle: string;
  phase: DiscussSession["phase"];
  avgLevel: number;
  turnCount: number;
  updatedAt: string;
}
