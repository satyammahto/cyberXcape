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
  accessCode?: string;
  stage1StartedAtMs?: number | null;
  stage2StartedAtMs?: number | null;
  /** Max number of squads that may register (0 = unlimited). */
  maxTeams?: number;
  /** Shuffle Stage 1 question order per squad. */
  shuffleQuestions?: boolean;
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
  accessGranted: boolean;
  qualificationStatus: QualificationStatus;
  disqualificationReason?: string | null;
  strikeCount: number;
  violations: AntiCheatViolation[];
  stage1StartedAtMs?: number | null;
  stage2StartedAtMs?: number | null;
  stage1SubmittedAtMs?: number | null;
  stage2SubmittedAtMs?: number | null;
  stage1Score?: number | null;
  stage2Score?: number | null;
  stage1Draft?: Record<string, number>;
  stage2Draft?: Record<string, string>;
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

export interface SanitizedMcqQuestion {
  id: string;
  category: string;
  prompt: string;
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
  stage2: TeamStage2ProgramDetail[];
}

export interface DiagnosticCaseResult {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  error?: string;
}

export const SCHEMA_LIMITS = {
  teamNameMaxLength: 40,
  memberNameMaxLength: 40,
  accessCodeMaxLength: 24,
  codeSubmissionMaxBytes: 12_000,
  maxQuestions: 200,
  maxChallenges: 30,
  maxCasesPerChallenge: 40,
  maxStrikes: 3,
  violationReasonMaxLength: 160,
} as const;
