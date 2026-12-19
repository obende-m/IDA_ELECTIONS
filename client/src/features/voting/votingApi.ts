import { apiRequest } from '../../lib/apiClient';
import type { Ballot, BallotResponses, BallotSelections, CastVoteResult, ResolvedVotingSession } from './types';

export const votingApi = {
  resolveToken: (token: string) =>
    apiRequest<Omit<ResolvedVotingSession, 'token'>>(`/voters/token/${encodeURIComponent(token)}/resolve`),
  getBallot: (token: string) => apiRequest<Ballot>(`/voting/ballot/${encodeURIComponent(token)}`),
  castResponses: (token: string, ballot: Ballot, responses: BallotResponses) =>
    apiRequest<CastVoteResult>(`/voting/cast/${encodeURIComponent(token)}`, {
      method: 'POST',
      body: {
        selections: ballot.positions.map((p) => ({
          positionId: p.id,
          responses: p.candidates.map((c) => ({ candidateId: c.id, choice: responses[p.id]?.[c.id] ?? 'ABSTAIN' })),
        })),
      },
    }),
  castVote: (token: string, selections: BallotSelections) =>
    apiRequest<CastVoteResult>(`/voting/cast/${encodeURIComponent(token)}`, {
      method: 'POST',
      body: { selections: Object.entries(selections).map(([positionId, candidateIds]) => ({ positionId, candidateIds })) },
    }),
};
