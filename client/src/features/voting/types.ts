export type VotingTokenStatus = 'ISSUED' | 'CONSUMED' | 'REVOKED';

export interface ResolvedVotingSession {
  token: string;
  voterId: string;
  fullName: string;
  membershipNumber: string;
  status: VotingTokenStatus;
  /** When voting opens and closes (ISO strings). Missing on sessions from before this field existed. */
  election?: {
    title: string;
    status: string;
    isLocked: boolean;
    startTime: string | null;
    endTime: string | null;
  };
}

export interface BallotCandidate {
  id: string;
  name: string;
  bio: string | null;
  photoUrl: string | null;
}

export interface BallotPosition {
  id: string;
  title: string;
  description: string | null;
  maxSelections: number;
  displayOrder: number;
  candidates: BallotCandidate[];
}

export type VoteChoice = 'YES' | 'NO' | 'ABSTAIN';

export interface Ballot {
  /** The optional fields are missing on ballots opened before they existed. */
  election: { id: string; title: string; year: number; votingMethod?: 'CHOOSE' | 'APPROVAL'; ballotSecrecy?: 'OPEN' | 'SECRET'; showOpenBallotNote?: boolean };
  positions: BallotPosition[];
}

/** positionId -> selected candidateIds (empty array means the voter abstained on that position) */
export type BallotSelections = Record<string, string[]>;

/** Yes/No/Abstain elections: positionId -> candidateId -> answer. A missing answer counts as Abstain. */
export type BallotResponses = Record<string, Record<string, VoteChoice>>;

export interface CastVoteResult {
  referenceNumber: string;
}
