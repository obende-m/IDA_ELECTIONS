export type ElectionStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'CLOSED' | 'ARCHIVED';

/** Chosen in Election settings while the election is a draft, then fixed. */
export interface ElectionRules {
  ballotSecrecy: 'OPEN' | 'SECRET';
  votingMethod: 'CHOOSE' | 'APPROVAL';
  thresholdNumerator: number;
  thresholdDenominator: number;
  thresholdComparison: 'AT_LEAST' | 'MORE_THAN';
  abstentionRule: 'EXCLUDED' | 'INCLUDED';
  hideResultsUntilClose: boolean;
  /** Open ballots only: tell voters on their ballot that officials can look up their vote. */
  showOpenBallotNote: boolean;
}

export interface Election extends ElectionRules {
  id: string;
  title: string;
  year: number;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  status: ElectionStatus;
  isLocked: boolean;
  lockedAt: string | null;
  lockedBy: { id: string; fullName: string } | null;
  unlockedAt: string | null;
  unlockedBy: { id: string; fullName: string } | null;
  _count?: { positions: number; voters: number };
}

export interface ElectionFormValues {
  title: string;
  year: number;
  description?: string;
  /** ISO-8601 UTC string; null (or empty) clears the scheduled time. */
  startTime?: string | null;
  endTime?: string | null;
}
