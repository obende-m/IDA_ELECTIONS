import type { Request } from 'express';
import type { Election } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { writeAuditLog } from '../../lib/audit';
import { AppError } from '../../middleware/errorHandler';
import { getElectionAnalytics, type PositionResult } from '../analytics/analytics.service';
import type { Actor } from '../../lib/actor';
import type { DeclareResultInput } from './results.validation';

/** Why this declaration can't stand, or null. The platform never picks for the committee; it only refuses what the count rules out. */
export function declarationProblem(position: PositionResult, electedCandidateIds: string[]): string | null {
  if (new Set(electedCandidateIds).size !== electedCandidateIds.length) return 'A candidate is listed twice.';
  for (const id of electedCandidateIds) {
    const candidate = position.candidates.find((c) => c.id === id);
    if (!candidate) return 'One of the candidates is not standing for this position.';
    if (!candidate.approval?.reachedThreshold) return `${candidate.name} did not reach the pass mark, so cannot be declared elected.`;
  }
  if (electedCandidateIds.length > position.maxSelections) {
    return `${position.title} has ${position.maxSelections} seat${position.maxSelections === 1 ? '' : 's'}, so no more than that can be declared elected.`;
  }
  return null;
}

/**
 * Records who the Electoral Committee declares elected for one position. Works while the election is
 * locked, because closing locks it and the figures themselves are not touched. A declaration can be
 * corrected until the election is archived; each version stays in the audit trail.
 */
export async function declareResult(election: Election, positionId: string, input: DeclareResultInput, actor: Actor, req?: Request): Promise<void> {
  if (election.votingMethod !== 'APPROVAL') throw new AppError('Only Yes/No/Abstain elections need a declaration.', 409);
  if (election.status !== 'CLOSED') throw new AppError('The result can be declared once voting has closed.', 409);

  const position = (await getElectionAnalytics(election.id)).positions.find((p) => p.id === positionId);
  if (!position) throw new AppError('Position not found', 404);
  const problem = declarationProblem(position, input.electedCandidateIds);
  if (problem) throw new AppError(problem, 400);

  const data = {
    electedCandidateIds: input.electedCandidateIds,
    note: input.note || null,
    declaredById: actor.id,
    declaredByName: actor.fullName,
    declaredAt: new Date(),
  };
  await prisma.resultDeclaration.upsert({ where: { positionId }, create: { electionId: election.id, positionId, ...data }, update: data });

  const names = (ids: string[]) => position.candidates.filter((c) => ids.includes(c.id)).map((c) => c.name);
  await writeAuditLog({
    action: position.declaration ? 'RESULT_DECLARATION_CHANGED' : 'RESULT_DECLARED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'POSITION',
    targetId: positionId,
    electionId: election.id,
    metadata: {
      position: position.title,
      elected: names(input.electedCandidateIds),
      reachedPassMark: position.candidates.filter((c) => c.approval?.reachedThreshold).map((c) => c.name),
      ...(input.note ? { note: input.note } : {}),
      ...(position.declaration ? { previouslyElected: names(position.declaration.electedCandidateIds) } : {}),
    },
    req,
  });
}
