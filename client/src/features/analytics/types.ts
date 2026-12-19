import type { ElectionRules } from '../elections/types';

/** One candidate's count in a Yes/No/Abstain election. Calculated by the server. */
export interface ApprovalOutcome {
  yes: number;
  no: number;
  abstain: number;
  counted: number;
  required: number | null;
  reachedThreshold: boolean;
}

export interface CandidateResult {
  id: string;
  name: string;
  photoUrl: string | null;
  voteCount: number;
  pct: number;
  approval?: ApprovalOutcome;
}

export interface PositionResult {
  id: string;
  title: string;
  maxSelections: number;
  abstentions: number;
  candidates: CandidateResult[];
  winner: CandidateResult | null;
  runnerUp: CandidateResult | null;
  /** True when two or more candidates are level at the winning position; `winner` should not be shown as a single winner. */
  tied?: boolean;
  /** The Electoral Committee's decision in a Yes/No/Abstain election. */
  declaration?: { electedCandidateIds: string[]; note: string | null; declaredByName: string; declaredAt: string };
}

export interface TimelinePoint {
  hourBucket: string;
  ballotsCast: number;
  cumulativeBallotsCast: number;
  cumulativeTurnoutPct: number;
}

export interface RecentActivityEntry {
  timestamp: string;
  action: string;
  actorName: string | null;
  targetType: string | null;
}

/** Voting-link accounting. Absent on results certified before link tracking existed. */
export interface LinkStats {
  generated: number;
  used: number;
  awaiting: number;
  voided: number;
  reissued: number;
  votersWithLink: number;
  votersWithoutLink: number;
  usedPct: number;
}

export interface ElectionAnalytics {
  schemaVersion: number;
  election: {
    id: string;
    title: string;
    year: number;
    status: string;
    startTime: string | null;
    endTime: string | null;
  };
  rules?: ElectionRules;
  /** Counts are hidden from everyone until voting closes; every candidate figure below is then zero. */
  resultsWithheld?: boolean;
  registeredVoters: number;
  ballotsCast: number;
  abstainedVoters: number;
  turnoutPct: number;
  links?: LinkStats;
  positions: PositionResult[];
  timeline: TimelinePoint[];
  recentActivity: RecentActivityEntry[];
  certifiedAt: string | null;
  certifiedById: string | null;
}

/** What to display as a position's leader. Never names a winner when nobody has votes or the position is tied. */
export type PositionOutcome =
  | { kind: 'none' }
  | { kind: 'tie' }
  | { kind: 'leader'; name: string };

/** Uses the backend flag when present; for single-selection positions falls back to checking the top two counts. */
function isTied(position: PositionResult): boolean {
  if (position.tied !== undefined) return position.tied;
  if (position.maxSelections !== 1) return false;
  const counts = position.candidates.map((c) => c.voteCount).sort((a, b) => b - a);
  return counts.length > 1 && counts[0] > 0 && counts[0] === counts[1];
}

export function getPositionOutcome(position: PositionResult): PositionOutcome {
  const totalVotes = position.candidates.reduce((sum, c) => sum + c.voteCount, 0);
  if (totalVotes === 0) return { kind: 'none' };
  if (isTied(position)) return { kind: 'tie' };
  if (position.winner && position.winner.voteCount > 0) return { kind: 'leader', name: position.winner.name };
  return { kind: 'none' };
}
