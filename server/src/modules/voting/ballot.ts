import type { VoteChoice, VotingMethod } from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import type { CastVoteInput } from './voting.validation';

interface BallotPosition {
  id: string;
  title: string;
  maxSelections: number;
  candidates: { id: string }[];
}

export interface BallotEntry {
  positionId: string;
  candidateId: string;
  choice: VoteChoice;
}

export interface ResolvedBallot {
  entries: BallotEntry[];
  /** Positions on which the voter backed or opposed nobody. */
  abstainedPositionIds: string[];
  positionsVoted: number;
}

const WRONG_METHOD = 'This ballot is out of date. Please reload the page and open your voting link again.';

/** Checks a submitted ballot against the election's positions and voting method, and spells out every choice on it. */
export function resolveBallot(method: VotingMethod, positions: BallotPosition[], selections: CastVoteInput['selections']): ResolvedBallot {
  const positionMap = new Map(positions.map((p) => [p.id, p]));

  // The same position may appear only once: otherwise a voter could split a 1-seat position across
  // two entries and exceed maxSelections.
  const seen = new Set<string>();
  for (const { positionId } of selections) {
    if (seen.has(positionId)) throw new AppError('Each position may only appear once in a ballot.', 400);
    seen.add(positionId);
    if (!positionMap.has(positionId)) throw new AppError('One of the selected positions is invalid.', 400);
  }

  return method === 'APPROVAL' ? resolveApproval(positions, selections) : resolveChosen(positionMap, selections);
}

function assertCandidates(position: BallotPosition, candidateIds: string[]) {
  if (new Set(candidateIds).size !== candidateIds.length) {
    throw new AppError(`Duplicate candidate selection for ${position.title}.`, 400);
  }
  const valid = new Set(position.candidates.map((c) => c.id));
  if (candidateIds.some((id) => !valid.has(id))) {
    throw new AppError(`One of the selected candidates for ${position.title} is invalid.`, 400);
  }
}

function resolveChosen(positions: Map<string, BallotPosition>, selections: CastVoteInput['selections']): ResolvedBallot {
  const entries: BallotEntry[] = [];
  const abstainedPositionIds: string[] = [];
  for (const { positionId, candidateIds, responses } of selections) {
    if (responses || !candidateIds) throw new AppError(WRONG_METHOD, 400);
    const position = positions.get(positionId)!;
    if (candidateIds.length > position.maxSelections) {
      throw new AppError(`You may select at most ${position.maxSelections} candidate(s) for ${position.title}.`, 400);
    }
    assertCandidates(position, candidateIds);
    if (candidateIds.length === 0) abstainedPositionIds.push(positionId);
    for (const candidateId of candidateIds) entries.push({ positionId, candidateId, choice: 'YES' });
  }
  return { entries, abstainedPositionIds, positionsVoted: selections.length - abstainedPositionIds.length };
}

/** Every candidate gets an answer, so Yes + No + Abstain always equals the ballots cast. Anything left blank is an abstention. */
function resolveApproval(positions: BallotPosition[], selections: CastVoteInput['selections']): ResolvedBallot {
  const answers = new Map<string, VoteChoice>();
  for (const { positionId, candidateIds, responses } of selections) {
    if (candidateIds || !responses) throw new AppError(WRONG_METHOD, 400);
    const position = positions.find((p) => p.id === positionId)!;
    assertCandidates(position, responses.map((r) => r.candidateId));
    for (const r of responses) answers.set(r.candidateId, r.choice);
  }
  const entries = positions.flatMap((p) => p.candidates.map((c) => ({ positionId: p.id, candidateId: c.id, choice: answers.get(c.id) ?? ('ABSTAIN' as const) })));
  const abstainedPositionIds = positions.filter((p) => p.candidates.every((c) => (answers.get(c.id) ?? 'ABSTAIN') === 'ABSTAIN')).map((p) => p.id);
  return { entries, abstainedPositionIds, positionsVoted: positions.length - abstainedPositionIds.length };
}
