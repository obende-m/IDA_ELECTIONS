import { prisma } from '../../lib/prisma';
import { getCurrentElection } from '../../lib/election';
import { AppError } from '../../middleware/errorHandler';
import { writeAuditLog } from '../../lib/audit';
import { assertElectionNotLocked } from '../../lib/electionLock';
import { certifyElectionResults } from '../analytics/analytics.service';
import { RULE_KEYS, pickRules, thresholdProblem } from '../../lib/electionRules';
import type { Actor } from '../../lib/actor';
import type { UpdateElectionInput } from './election.validation';

export async function getCurrentElectionDetail() {
  const current = await getCurrentElection();
  return prisma.election.findUniqueOrThrow({
    where: { id: current.id },
    include: {
      lockedBy: { select: { id: true, fullName: true } },
      unlockedBy: { select: { id: true, fullName: true } },
      _count: { select: { positions: true, voters: true } },
    },
  });
}

export async function updateCurrentElection(input: UpdateElectionInput, actor: Actor, req?: import('express').Request) {
  const election = await getCurrentElection();
  await assertElectionNotLocked(election.id);

  if (election.status === 'CLOSED' || election.status === 'ARCHIVED') {
    throw new AppError('A closed election can no longer be edited.', 409);
  }
  const nextStart = input.startTime !== undefined ? input.startTime : election.startTime;
  const nextEnd = input.endTime !== undefined ? input.endTime : election.endTime;
  if (nextStart && nextEnd && nextEnd <= nextStart) {
    throw new AppError('The end time must be after the start time.', 400);
  }
  if (input.endTime && election.status === 'ACTIVE' && input.endTime <= new Date()) {
    throw new AppError('The end time must be in the future for an election that is already open. Use "Close Election" to end it now.', 400);
  }

  const before = pickRules(election);
  const after = pickRules({ ...election, ...Object.fromEntries(RULE_KEYS.filter((k) => input[k] !== undefined).map((k) => [k, input[k]])) });
  const changedRules = RULE_KEYS.filter((k) => before[k] !== after[k]);
  if (changedRules.length > 0) {
    const problem = thresholdProblem(after);
    if (problem) throw new AppError(problem, 400);
    // Compare-and-swap on DRAFT: voting may open on schedule between the read above and this write, and
    // no ballot may ever be cast under rules that change afterwards.
    const claimed = await prisma.election.updateMany({ where: { id: election.id, status: 'DRAFT' }, data: after });
    if (claimed.count === 0) throw new AppError('The ballot rules are fixed once voting has opened.', 409);
    await writeAuditLog({
      action: 'ELECTION_RULES_CHANGED',
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.fullName,
      targetType: 'ELECTION',
      targetId: election.id,
      electionId: election.id,
      metadata: {
        before: Object.fromEntries(changedRules.map((k) => [k, before[k]])),
        after: Object.fromEntries(changedRules.map((k) => [k, after[k]])),
      },
      req,
    });
  }
  // Saving only the rules is fully covered by the entry above.
  if (!Object.keys(input).some((k) => !(RULE_KEYS as readonly string[]).includes(k))) {
    return prisma.election.findUniqueOrThrow({ where: { id: election.id } });
  }

  const updated = await prisma.election.update({
    where: { id: election.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.year !== undefined ? { year: input.year } : {}),
      ...(input.description !== undefined ? { description: input.description || null } : {}),
      ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
      ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
    },
  });

  await writeAuditLog({
    action: 'ELECTION_UPDATED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    metadata: { changes: input },
    req,
  });

  return updated;
}

/** DRAFT -> ACTIVE. Refuses to open a ballot with nothing on it. */
export async function openElection(actor: Actor, req?: import('express').Request) {
  const election = await getCurrentElection();
  await assertElectionNotLocked(election.id);

  if (election.status !== 'DRAFT' && election.status !== 'PAUSED') {
    throw new AppError(`Cannot open an election from ${election.status} status.`, 409);
  }

  const positionCount = await prisma.position.count({ where: { electionId: election.id } });
  if (positionCount === 0) {
    throw new AppError('Add at least one position before opening the election.', 409);
  }
  const candidateCount = await prisma.candidate.count({ where: { electionId: election.id } });
  if (candidateCount === 0) {
    throw new AppError('Add at least one candidate before opening the election.', 409);
  }

  const updated = await prisma.election.update({ where: { id: election.id }, data: { status: 'ACTIVE' } });

  await writeAuditLog({
    action: 'ELECTION_OPENED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    req,
  });

  return updated;
}

/** ACTIVE -> PAUSED. Voters see the "election paused" state; nothing already cast is affected. */
export async function pauseElection(actor: Actor, req?: import('express').Request) {
  const election = await getCurrentElection();
  await assertElectionNotLocked(election.id);

  if (election.status !== 'ACTIVE') {
    throw new AppError('Only an active election can be paused.', 409);
  }

  const updated = await prisma.election.update({ where: { id: election.id }, data: { status: 'PAUSED' } });

  await writeAuditLog({
    action: 'ELECTION_PAUSED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    req,
  });

  return updated;
}

/** PAUSED -> ACTIVE. */
export async function resumeElection(actor: Actor, req?: import('express').Request) {
  const election = await getCurrentElection();
  await assertElectionNotLocked(election.id);

  if (election.status !== 'PAUSED') {
    throw new AppError('Only a paused election can be resumed.', 409);
  }

  const updated = await prisma.election.update({ where: { id: election.id }, data: { status: 'ACTIVE' } });

  await writeAuditLog({
    action: 'ELECTION_RESUMED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    req,
  });

  return updated;
}

/** CLOSED -> ARCHIVED. Allowed even while locked — archiving only changes organizational status, never results. */
export async function archiveElection(actor: Actor, req?: import('express').Request) {
  const election = await getCurrentElection();

  if (election.status !== 'CLOSED') {
    throw new AppError('Only a closed election can be archived.', 409);
  }
  if (election.votingMethod === 'APPROVAL') {
    const undeclared = await prisma.position.count({
      where: { electionId: election.id, declaration: null, candidates: { some: {} } },
    });
    if (undeclared > 0) {
      throw new AppError('Record the Electoral Committee’s declaration for every position on the Results page before archiving.', 409);
    }
  }

  const updated = await prisma.election.update({ where: { id: election.id }, data: { status: 'ARCHIVED' } });

  await writeAuditLog({
    action: 'ELECTION_ARCHIVED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    req,
  });

  return updated;
}

/**
 * Ends voting and automatically locks the election — the point at which results become final.
 * Locking the election row and certifying its final analytics snapshot happen in one transaction
 * (mirrors castVote's mutate-in-tx-then-log-after-commit pattern) so it's never possible to end up
 * with a CLOSED election and no certified snapshot from a mid-write failure.
 */
export async function closeElection(actor: Actor, req?: import('express').Request) {
  const election = await getCurrentElection();
  if (election.status !== 'ACTIVE' && election.status !== 'PAUSED') {
    throw new AppError('Only an open or paused election can be closed.', 409);
  }

  const updated = await prisma.$transaction(
    async (tx) => {
      const result = await tx.election.update({
        where: { id: election.id },
        data: { status: 'CLOSED', isLocked: true, lockedAt: new Date(), lockedById: actor.id },
      });
      await certifyElectionResults(tx, election.id, actor.id);
      return result;
    },
    // Default 5s interactive-transaction timeout is too tight for certifyElectionResults' read
    // fan-out (positions/candidates/activity/audit log) over the network to Supabase's pooler.
    { maxWait: 20000, timeout: 15000 }
  );

  await writeAuditLog({
    action: 'ELECTION_CLOSED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    req,
  });
  await writeAuditLog({
    action: 'ELECTION_LOCKED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    metadata: { reason: 'election_closed' },
    req,
  });
  await writeAuditLog({
    action: 'ELECTION_RESULTS_CERTIFIED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    req,
  });

  return updated;
}

/** Manual/emergency lock — can be triggered at any time, independent of election status. */
export async function lockElection(actor: Actor, reason: string, req?: import('express').Request) {
  const election = await getCurrentElection();
  if (election.isLocked) {
    throw new AppError('This election is already locked.', 409);
  }

  const updated = await prisma.election.update({
    where: { id: election.id },
    data: { isLocked: true, lockedAt: new Date(), lockedById: actor.id },
  });

  await writeAuditLog({
    action: 'ELECTION_LOCKED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    metadata: { reason },
    req,
  });

  return updated;
}

/** SUPER_ADMIN only (enforced at the route level). A mandatory reason is required for the audit trail. */
export async function unlockElection(actor: Actor, reason: string, req?: import('express').Request) {
  const election = await getCurrentElection();
  if (!election.isLocked) {
    throw new AppError('This election is not locked.', 409);
  }

  const updated = await prisma.election.update({
    where: { id: election.id },
    data: { isLocked: false, unlockedAt: new Date(), unlockedById: actor.id },
  });

  await writeAuditLog({
    action: 'ELECTION_UNLOCKED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'ELECTION',
    targetId: election.id,
    electionId: election.id,
    metadata: { reason },
    req,
  });

  return updated;
}
