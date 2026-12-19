import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { redactActorName } from '../../lib/audit';
import { AppError } from '../../middleware/errorHandler';
import { approvalOutcome, pickRules, resultsWithheld, type ApprovalOutcome, type ElectionRules } from '../../lib/electionRules';
import type { BallotEntry } from '../voting/ballot';

/**
 * Single source of truth for every election statistic — Dashboard, Live Results, and Reports all
 * read through this file. Nothing else should query CandidateTally, PositionTally, ElectionTally,
 * ActivityBucket, or ElectionResultSnapshot directly; those tables exist only to make the reads
 * below cheap (O(candidates/positions), never O(votes)). They're kept in sync by recordVoteInTallies,
 * called from inside voting.service.ts's castVote transaction — never written anywhere else except
 * reconcileTallies' drift-repair path.
 */

type DbClient = Prisma.TransactionClient | typeof prisma;

export const CURRENT_SCHEMA_VERSION = 1;

export interface CandidateResult {
  id: string;
  name: string;
  photoUrl: string | null;
  /** Votes received; in a Yes/No/Abstain election, the Yes votes. */
  voteCount: number;
  /** Share of ballots cast; in a Yes/No/Abstain election, Yes as a share of the votes the pass mark is measured against. */
  pct: number;
  /** Yes/No/Abstain elections only. */
  approval?: ApprovalOutcome;
}

/** The Electoral Committee's own decision on who is elected, recorded after voting closed. */
export interface PositionDeclaration {
  electedCandidateIds: string[];
  note: string | null;
  declaredByName: string;
  declaredAt: string;
}

export interface PositionResult {
  id: string;
  title: string;
  maxSelections: number;
  abstentions: number;
  candidates: CandidateResult[];
  winner: CandidateResult | null;
  runnerUp: CandidateResult | null;
  /** True when the vote counts at the cut-off for the seat(s) are equal and above zero, so no single winner can be declared. Absent on snapshots certified before this field existed. */
  tied?: boolean;
  /** Yes/No/Abstain elections only, once the committee has declared the result. */
  declaration?: PositionDeclaration;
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
  /** Redacted to null for voter-actor entries (e.g. VOTE_CAST) — individual voter identity is
   *  restricted to the Vote Records module (ELECTION_COMMITTEE/SUPER_ADMIN only, itself audit-logged
   *  on every read); the Dashboard is visible to every admin role, so it never gets a voter's name. */
  actorName: string | null;
  targetType: string | null;
}

/** Voting-link accounting: how many links were generated, used, voided and are still waiting. */
export interface LinkStats {
  /** Every link ever generated for this election (including voided ones). */
  generated: number;
  /** Links that were used to cast a ballot. */
  used: number;
  /** Live links that have not been used yet. */
  awaiting: number;
  /** Links voided: replaced by a newer link, revoked, or superseded when the voter voted. */
  voided: number;
  /** Links generated as a replacement for an earlier one. */
  reissued: number;
  /** Registered voters who have been issued at least one link / none at all. */
  votersWithLink: number;
  votersWithoutLink: number;
  /** used / generated, as a percentage. */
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
  /** The ballot rules this election runs under. Set by getElectionAnalytics. */
  rules?: ElectionRules;
  /** True while counts are withheld: every candidate figure in this payload is then zero, whatever the real total. */
  resultsWithheld?: boolean;
  registeredVoters: number;
  ballotsCast: number;
  /** Registered voters who never cast a ballot at all (distinct from a position-level abstention). */
  abstainedVoters: number;
  turnoutPct: number;
  /** Absent on snapshots certified before link accounting existed. */
  links?: LinkStats;
  positions: PositionResult[];
  timeline: TimelinePoint[];
  recentActivity: RecentActivityEntry[];
  /** Present only when this payload came from a certified snapshot (closed/archived elections). */
  certifiedAt: string | null;
  certifiedById: string | null;
}

const RECENT_ACTIVITY_ACTIONS = [
  'VOTE_CAST',
  'TOKEN_ISSUED',
  'TOKEN_REPLACEMENT_ISSUED',
  'VOTER_IMPORT_COMPLETED',
  'ELECTION_OPENED',
  'ELECTION_PAUSED',
  'ELECTION_RESUMED',
  'ELECTION_CLOSED',
  'ELECTION_LOCKED',
  'ELECTION_UNLOCKED',
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function startOfHour(date: Date): Date {
  const bucket = new Date(date);
  bucket.setMinutes(0, 0, 0);
  return bucket;
}

async function computeLiveAnalytics(electionId: string, db: DbClient = prisma): Promise<ElectionAnalytics> {
  const election = await db.election.findUniqueOrThrow({ where: { id: electionId } });

  const [registeredVoters, electionTally, positions, activityBuckets, recentLogs, tokenGroups, reissued, votersWithLink] = await Promise.all([
    db.voter.count({ where: { electionId } }),
    db.electionTally.findUnique({ where: { electionId } }),
    db.position.findMany({
      where: { electionId },
      orderBy: { displayOrder: 'asc' },
      include: {
        tally: true,
        candidates: { orderBy: { displayOrder: 'asc' }, include: { tally: true } },
      },
    }),
    db.activityBucket.findMany({ where: { electionId }, orderBy: { hourBucket: 'asc' } }),
    db.auditLog.findMany({
      where: { electionId, action: { in: RECENT_ACTIVITY_ACTIONS } },
      orderBy: { timestamp: 'desc' },
      take: 10,
    }),
    db.votingToken.groupBy({ by: ['status'], where: { electionId }, _count: { _all: true } }),
    db.votingToken.count({ where: { electionId, replacesTokenId: { not: null } } }),
    db.voter.count({ where: { electionId, tokens: { some: {} } } }),
  ]);

  const tokenCount = (status: 'ISSUED' | 'CONSUMED' | 'REVOKED') => tokenGroups.find((g) => g.status === status)?._count._all ?? 0;
  const generated = tokenCount('ISSUED') + tokenCount('CONSUMED') + tokenCount('REVOKED');
  const links: LinkStats = {
    generated,
    used: tokenCount('CONSUMED'),
    awaiting: tokenCount('ISSUED'),
    voided: tokenCount('REVOKED'),
    reissued,
    votersWithLink,
    votersWithoutLink: Math.max(registeredVoters - votersWithLink, 0),
    usedPct: generated > 0 ? round2((tokenCount('CONSUMED') / generated) * 100) : 0,
  };

  const ballotsCast = electionTally?.ballotsCast ?? 0;
  const turnoutPct = registeredVoters > 0 ? round2((ballotsCast / registeredVoters) * 100) : 0;
  const abstainedVoters = Math.max(registeredVoters - ballotsCast, 0);

  const positionResults: PositionResult[] = positions.map((position) => {
    if (election.votingMethod === 'APPROVAL') {
      return {
        id: position.id,
        title: position.title,
        maxSelections: position.maxSelections,
        abstentions: position.tally?.abstentions ?? 0,
        candidates: position.candidates.map((c) => {
          const approval = approvalOutcome({ yes: c.tally?.voteCount ?? 0, no: c.tally?.noCount ?? 0, abstain: c.tally?.abstainCount ?? 0 }, election);
          return {
            id: c.id,
            name: c.name,
            photoUrl: c.photoUrl,
            voteCount: approval.yes,
            pct: approval.counted > 0 ? round2((approval.yes / approval.counted) * 100) : 0,
            approval,
          };
        }),
        // Candidates are measured against the pass mark, not each other, and only the committee names who is elected.
        winner: null,
        runnerUp: null,
        tied: false,
      };
    }
    const candidates: CandidateResult[] = position.candidates.map((c) => {
      const voteCount = c.tally?.voteCount ?? 0;
      return {
        id: c.id,
        name: c.name,
        photoUrl: c.photoUrl,
        voteCount,
        pct: ballotsCast > 0 ? round2((voteCount / ballotsCast) * 100) : 0,
      };
    });
    // Deterministic order: votes desc, then display order (candidates are already in displayOrder, sort is stable).
    const ranked = [...candidates].sort((a, b) => b.voteCount - a.voteCount);
    // Seats = maxSelections: a tie matters when the candidate in the last seat has the same count as the first one outside.
    const seats = Math.max(1, position.maxSelections);
    const lastIn = ranked[seats - 1];
    const firstOut = ranked[seats];
    const tied = !!lastIn && !!firstOut && lastIn.voteCount > 0 && lastIn.voteCount === firstOut.voteCount;
    return {
      id: position.id,
      title: position.title,
      maxSelections: position.maxSelections,
      abstentions: position.tally?.abstentions ?? 0,
      candidates,
      winner: ranked[0] ?? null,
      runnerUp: ranked[1] ?? null,
      tied,
    };
  });

  let cumulative = 0;
  const timeline: TimelinePoint[] = activityBuckets.map((bucket) => {
    cumulative += bucket.ballotsCast;
    return {
      hourBucket: bucket.hourBucket.toISOString(),
      ballotsCast: bucket.ballotsCast,
      cumulativeBallotsCast: cumulative,
      cumulativeTurnoutPct: registeredVoters > 0 ? round2((cumulative / registeredVoters) * 100) : 0,
    };
  });

  const recentActivity: RecentActivityEntry[] = recentLogs.map((log) => ({
    timestamp: log.timestamp.toISOString(),
    action: log.action,
    actorName: redactActorName(log.actorName, log.actorRole),
    targetType: log.targetType,
  }));

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    election: {
      id: election.id,
      title: election.title,
      year: election.year,
      status: election.status,
      startTime: election.startTime?.toISOString() ?? null,
      endTime: election.endTime?.toISOString() ?? null,
    },
    registeredVoters,
    ballotsCast,
    abstainedVoters,
    turnoutPct,
    links,
    positions: positionResults,
    timeline,
    recentActivity,
    certifiedAt: null,
    certifiedById: null,
  };
}

async function writeSnapshot(db: DbClient, electionId: string, certifiedById: string | null): Promise<ElectionAnalytics> {
  const analytics = await computeLiveAnalytics(electionId, db);
  await db.electionResultSnapshot.upsert({
    where: { electionId },
    create: {
      electionId,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      data: analytics as unknown as Prisma.InputJsonValue,
      certifiedById,
    },
    update: {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      data: analytics as unknown as Prisma.InputJsonValue,
    },
  });
  return analytics;
}

/** Called from inside closeElection's transaction — computes and freezes the final analytics payload. certifiedById is null for system-triggered (scheduled) closes. */
export async function certifyElectionResults(tx: Prisma.TransactionClient, electionId: string, certifiedById: string | null): Promise<void> {
  await writeSnapshot(tx, electionId, certifiedById);
}

/**
 * Recomputes CandidateTally/ElectionTally/ActivityBucket from raw Vote rows and overwrites them —
 * a drift-repair safety net (see server/prisma migrations for the equivalent one-time backfill).
 * PositionTally abstentions can only be reconciled for maxSelections = 1 positions; a multi-select
 * position's true abstention count isn't derivable from Vote rows alone (see schema.prisma comment).
 */
export async function reconcileTallies(electionId: string): Promise<void> {
  const { ballotSecrecy, votingMethod } = await prisma.election.findUniqueOrThrow({
    where: { id: electionId },
    select: { ballotSecrecy: true, votingMethod: true },
  });
  // The totals ARE the record of a secret election. Recomputing them from vote rows would wipe the result.
  if (ballotSecrecy === 'SECRET') {
    throw new AppError('A secret ballot keeps only its totals, so there are no individual votes to recount them from.', 409);
  }

  await prisma.$transaction(async (tx) => {
    const candidates = await tx.candidate.findMany({ where: { electionId }, select: { id: true } });
    const voteCounts = await tx.vote.groupBy({ by: ['candidateId', 'choice'], where: { electionId }, _count: { _all: true } });
    const countOf = (candidateId: string, choice: BallotEntry['choice']) =>
      voteCounts.find((v) => v.candidateId === candidateId && v.choice === choice)?._count._all ?? 0;
    for (const candidate of candidates) {
      await tx.candidateTally.update({
        where: { candidateId: candidate.id },
        data: { voteCount: countOf(candidate.id, 'YES'), noCount: countOf(candidate.id, 'NO'), abstainCount: countOf(candidate.id, 'ABSTAIN') },
      });
    }

    const ballotGroups = await tx.vote.groupBy({ by: ['referenceNumber'], where: { electionId }, _min: { castAt: true } });
    const ballotsCast = ballotGroups.length;
    const lastVoteAt = ballotGroups.reduce<Date | null>((max, g) => {
      const at = g._min.castAt;
      return at && (!max || at > max) ? at : max;
    }, null);

    await tx.electionTally.upsert({
      where: { electionId },
      create: { electionId, ballotsCast, lastVoteAt },
      update: { ballotsCast, lastVoteAt },
    });

    const positions = await tx.position.findMany({ where: { electionId }, select: { id: true, maxSelections: true } });
    for (const position of positions) {
      if (votingMethod === 'APPROVAL') {
        const answered = await tx.vote.groupBy({ by: ['referenceNumber'], where: { electionId, positionId: position.id, choice: { not: 'ABSTAIN' } } });
        await tx.positionTally.update({ where: { positionId: position.id }, data: { abstentions: Math.max(ballotsCast - answered.length, 0) } });
        continue;
      }
      if (position.maxSelections !== 1) continue;
      const positionVotes = await tx.vote.count({ where: { electionId, positionId: position.id } });
      await tx.positionTally.update({
        where: { positionId: position.id },
        data: { abstentions: Math.max(ballotsCast - positionVotes, 0) },
      });
    }

    const bucketCounts = new Map<string, number>();
    for (const g of ballotGroups) {
      const at = g._min.castAt;
      if (!at) continue;
      const key = startOfHour(at).toISOString();
      bucketCounts.set(key, (bucketCounts.get(key) ?? 0) + 1);
    }
    await tx.activityBucket.deleteMany({ where: { electionId } });
    if (bucketCounts.size > 0) {
      await tx.activityBucket.createMany({
        data: Array.from(bucketCounts.entries()).map(([iso, count]) => ({
          electionId,
          hourBucket: new Date(iso),
          ballotsCast: count,
        })),
      });
    }
  });
}

/**
 * Called from inside castVote's existing transaction. Uses one set-based raw UPDATE per table
 * (not a per-candidate/per-position loop in app code) — looping individual updates in iteration
 * order risks a lock-ordering deadlock the moment two concurrent ballots touch an overlapping set
 * of rows in a different order (any position with maxSelections > 1 makes this possible). The
 * election-wide tally row is taken first, so ballots queue on that one row before touching the rest.
 *
 * SECRET ballots rewrite every candidate and position row (adding 0 to most) and leave updatedAt
 * alone. Otherwise the row's change time, or Postgres' own per-row transaction stamp, would show
 * which candidates the latest voter chose.
 */
export async function recordVoteInTallies(
  tx: Prisma.TransactionClient,
  electionId: string,
  params: { entries: BallotEntry[]; abstainedPositionIds: string[]; castAt: Date; secret: boolean }
): Promise<void> {
  const { entries, abstainedPositionIds, castAt, secret } = params;

  await tx.electionTally.upsert({
    where: { electionId },
    create: { electionId, ballotsCast: 1, lastVoteAt: castAt },
    update: { ballotsCast: { increment: 1 }, lastVoteAt: castAt },
  });

  const idsFor = (choice: BallotEntry['choice']) => entries.filter((e) => e.choice === choice).map((e) => e.candidateId);
  const added = Prisma.sql`
    "voteCount" = "voteCount" + ("candidateId" = ANY(${idsFor('YES')}::text[]))::int,
    "noCount" = "noCount" + ("candidateId" = ANY(${idsFor('NO')}::text[]))::int,
    "abstainCount" = "abstainCount" + ("candidateId" = ANY(${idsFor('ABSTAIN')}::text[]))::int`;
  if (secret) {
    await tx.$executeRaw`UPDATE candidate_tallies SET ${added} WHERE "electionId" = ${electionId}`;
    await tx.$executeRaw`UPDATE position_tallies SET "abstentions" = "abstentions" + ("positionId" = ANY(${abstainedPositionIds}::text[]))::int WHERE "electionId" = ${electionId}`;
  } else {
    if (entries.length > 0) {
      await tx.$executeRaw`UPDATE candidate_tallies SET ${added}, "updatedAt" = NOW() WHERE "candidateId" = ANY(${entries.map((e) => e.candidateId)}::text[])`;
    }
    if (abstainedPositionIds.length > 0) {
      await tx.$executeRaw`UPDATE position_tallies SET "abstentions" = "abstentions" + 1 WHERE "positionId" = ANY(${abstainedPositionIds}::text[])`;
    }
  }

  const hourBucket = startOfHour(castAt);
  await tx.activityBucket.upsert({
    where: { electionId_hourBucket: { electionId, hourBucket } },
    create: { electionId, hourBucket, ballotsCast: 1 },
    update: { ballotsCast: { increment: 1 } },
  });
}

/** Removes every figure that says how people voted, keeping who is standing and how many have voted. */
export function withholdCounts(analytics: ElectionAnalytics): ElectionAnalytics {
  return {
    ...analytics,
    resultsWithheld: true,
    positions: analytics.positions.map(({ id, title, maxSelections, candidates }) => ({
      id,
      title,
      maxSelections,
      abstentions: 0,
      candidates: candidates.map((c) => ({ id: c.id, name: c.name, photoUrl: c.photoUrl, voteCount: 0, pct: 0 })),
      winner: null,
      runnerUp: null,
      tied: false,
    })),
  };
}

/**
 * The one read path every consumer (Dashboard, Results, Reports) goes through. Counts are withheld
 * here, on the server, until the rules allow them to be seen; no role is exempt.
 */
export async function getElectionAnalytics(electionId: string): Promise<ElectionAnalytics> {
  const election = await prisma.election.findUniqueOrThrow({ where: { id: electionId } });
  const analytics = { ...(await loadAnalytics(electionId)), rules: pickRules(election) };
  if (resultsWithheld(election)) return withholdCounts(analytics);
  if (election.votingMethod !== 'APPROVAL') return analytics;

  // Added on top of the frozen snapshot: the committee declares after the figures are certified.
  const declarations = await prisma.resultDeclaration.findMany({ where: { electionId } });
  return {
    ...analytics,
    positions: analytics.positions.map((position) => {
      const d = declarations.find((x) => x.positionId === position.id);
      return d
        ? { ...position, declaration: { electedCandidateIds: d.electedCandidateIds, note: d.note, declaredByName: d.declaredByName, declaredAt: d.declaredAt.toISOString() } }
        : position;
    }),
  };
}

/**
 * Active/draft/paused
 * elections always compute live from the tally tables. Closed/archived elections read the frozen
 * certified snapshot when one exists at the current schema version; otherwise (an election closed
 * before this feature existed, or a schema version bump) they compute live once and lazily (re)certify
 * — safe because votes are immutably locked at that point, so the numbers can't have changed.
 */
async function loadAnalytics(electionId: string): Promise<ElectionAnalytics> {
  const election = await prisma.election.findUniqueOrThrow({ where: { id: electionId } });

  if (election.status !== 'CLOSED' && election.status !== 'ARCHIVED') {
    return computeLiveAnalytics(electionId);
  }

  const snapshot = await prisma.electionResultSnapshot.findUnique({ where: { electionId } });
  if (snapshot && snapshot.schemaVersion === CURRENT_SCHEMA_VERSION) {
    return { ...(snapshot.data as unknown as ElectionAnalytics), certifiedAt: snapshot.certifiedAt.toISOString(), certifiedById: snapshot.certifiedById };
  }

  const analytics = await writeSnapshot(prisma, electionId, snapshot?.certifiedById ?? null);
  const refreshed = await prisma.electionResultSnapshot.findUniqueOrThrow({ where: { electionId } });
  return { ...analytics, certifiedAt: refreshed.certifiedAt.toISOString(), certifiedById: refreshed.certifiedById };
}
