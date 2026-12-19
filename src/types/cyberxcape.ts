export type EventPhase = 'waiting' | 'stage1' | 'stage1_ended' | 'stage2' | 'completed';
export type TeamMode = 'solo' | 'duo';
export type QualificationStatus = 'PENDING' | 'QUALIFIED' | 'DISQUALIFIED';

export interface AntiCheatViolation {
  stage: 1 | 2;
  reason: string;
  timestamp: number;
  isoTime: string;
}

export interface EventConfigDoc {
  phase: EventPhase;
  stage1DurationSec: number;
  stage2DurationSec: number;
  stage1CutoffScore?: number;
  /** Top percentage of eligible Stage 1 squads that qualify for Stage 2 (default 50). */
  stage1CutoffPercent?: number;
  accessCode?: string;
  stage1StartedAtMs?: number | null;
  stage2StartedAtMs?: number | null;
  /** Max number of squads that may register (0 = unlimited). */
  maxTeams?: number;
  /** Shuffle Stage 1 question order per squad. */
  shuffleQuestions?: boolean;
  /** Shuffle Stage 1 answer options per squad/question (unless lockOptions is true). */
  shuffleOptions?: boolean;
  /** Shuffle Stage 2 debugging program order per squad. */
  shuffleChallenges?: boolean;
  /** Anti-cheat strike limit before automatic disqualification. */
  maxStrikes?: number;
  /** Max speed bonus points for Stage 1 / Stage 2 (0 disables). */
  stage1SpeedBonus?: number;
  stage2SpeedBonus?: number;
  updatedAt?: string;
}

export interface BrandingConfigDoc {
  collegeLogoUrl?: string | null;
  spcaLogoUrl?: string | null;
  updatedAt?: string;
}

export interface TeamDoc {
  teamCode: string;
  teamName: string;
  teamMode: TeamMode;
  memberNames: string[];
  joinPin?: string;
  accessGranted: boolean;
  qualificationStatus: QualificationStatus;
  disqualificationReason?: string | null;
  /** True when Stage 1 finalization disqualified the squad solely for ranking outside top %. */
  disqualifiedByRank?: boolean;
  strikeCount: number;
  violations: AntiCheatViolation[];
  stage1StartedAtMs?: number | null;
  stage2StartedAtMs?: number | null;
  stage1SubmittedAtMs?: number | null;
  stage2SubmittedAtMs?: number | null;
  stage1Score?: number | null;
  stage2Score?: number | null;
  stage1Draft?: Record<string, number>;
  /** Legacy (JS program mode). Not used now that Stage 2 is a code MCQ round. */
  stage2Draft?: Record<string, string>;
  /** Stage 2 code-MCQ answers: {questionId: optionIndex} (original option order). */
  stage2Answers?: Record<string, number>;
  createdAt: string;
}

export interface StageResultDoc {
  teamCode: string;
  teamName: string;
  teamMode: TeamMode;
  memberNames: string[];
  qualificationStatus: QualificationStatus;
  strikeCount: number;
  disqualificationReason?: string | null;
  stage1Score: number;
  stage1CorrectCount: number;
  stage1ElapsedMs: number;
  stage1SubmittedAtMs: number;
  stage1Proof: string;
  stage2Score: number;
  stage2PassedCount: number;
  stage2TotalCases: number;
  stage2ElapsedMs: number;
  stage2SubmittedAtMs: number | null;
  stage2Proof: string;
  totalScore: number;
  totalElapsedMs: number;
}

export type QuestionStage = 1 | 2;

export interface SanitizedMcqQuestion {
  id: string;
  category: string;
  prompt: string;
  /** Optional code snippet shown under the prompt (Stage 2 C debugging). */
  code?: string;
  options: string[];
  points: number;
}

export interface SanitizedDebugChallenge {
  id: string;
  title: string;
  category: string;
  description: string;
  functionName: string;
  starterCode: string;
  points: number;
  sampleCaseDescription: string;
}

/** Full Stage 1 MCQ record (admin only; never sent to participants as-is). */
export interface McqQuestionDoc {
  id: string;
  position: number;
  category: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  points: number;
  negativePoints: number;
  explanation: string;
  lockOptions?: boolean;
  /** 1 = Stage 1 quiz, 2 = Stage 2 code MCQ round. Missing means 1. */
  stage?: QuestionStage;
  /** Optional code snippet shown under the prompt, whitespace preserved. */
  code?: string | null;
  isActive: boolean;
}

export interface ChallengeTestCase {
  name: string;
  args: unknown[];
  expected: unknown;
  isSample?: boolean;
}

/** Full Stage 2 program record (admin only; hidden test cases never reach participants). */
export interface ChallengeDoc {
  id: string;
  position: number;
  title: string;
  category: string;
  description: string;
  functionName: string;
  starterCode: string;
  referenceSolution: string;
  points: number;
  sampleCaseDescription: string;
  cases: ChallengeTestCase[];
  isActive: boolean;
}

export interface TeamStage1AnswerDetail {
  questionId: string;
  position: number;
  prompt: string;
  options: string[];
  selectedIndex: number | null;
  correctIndex: number;
  isCorrect: boolean;
  pointsAwarded: number;
}

export interface TeamStage2ProgramDetail {
  challengeId: string;
  title: string;
  code: string;
  passedCount: number | null;
  totalCases: number;
  results: DiagnosticCaseResult[] | null;
}

export interface TeamDetail {
  team: TeamDoc;
  result: StageResultDoc | null;
  stage1: TeamStage1AnswerDetail[];
  /** Legacy program details (always empty in code-MCQ mode). */
  stage2: TeamStage2ProgramDetail[];
  /** Stage 2 code-MCQ answers. */
  stage2Mcq: TeamStage1AnswerDetail[];
}

export interface DiagnosticCaseResult {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  error?: string;
}

export interface OnlineByStage {
  waiting: number;
  stage1: number;
  stage2: number;
  total: number;
}

export interface DbStatus {
  kind: 'file' | 'supabase';
  pendingWrites: number;
  lastError: string | null;
}

export interface MultiInstanceConflict {
  active: boolean;
  otherInstanceId: string | null;
  detectedAt: string | null;
}

export interface PdfImportedQuestion {
  category: string;
  prompt: string;
  options: string[];
  correctIndex: number | null;
  points?: number;
  negativePoints?: number;
  explanation?: string;
  lockOptions?: boolean;
  stage?: QuestionStage;
  code?: string | null;
  warning?: string | null;
}

export interface PdfImportPreviewResponse {
  questions: PdfImportedQuestion[];
  warnings: string[];
  source: 'gemini' | 'rule-based';
}

export interface QuestionAccuracyStat {
  questionId: string;
  stage: QuestionStage;
  position: number;
  category: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  answeredCount: number;
  correctCount: number;
  accuracyPct: number;
  optionCounts: number[];
}

export interface AdminResultsDetailsResponse {
  questionStats: QuestionAccuracyStat[];
  stage1Matrix: Array<{
    teamCode: string;
    teamName: string;
    answers: Record<string, number | null>;
  }>;
  stage2PerTest: Array<{
    teamCode: string;
    teamName: string;
    challengeId: string;
    challengeTitle: string;
    caseName: string;
    passed: boolean;
    expected: string;
    actual: string;
    error?: string;
  }>;
}

export const SCHEMA_LIMITS = {
  teamNameMaxLength: 40,
  memberNameMaxLength: 40,
  accessCodeMaxLength: 24,
  codeSubmissionMaxBytes: 12_000,
  questionCodeMaxLength: 6_000,
  maxQuestions: 200,
  maxChallenges: 30,
  maxCasesPerChallenge: 40,
  maxStrikes: 3,
  violationReasonMaxLength: 160,
} as const;
