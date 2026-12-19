import { prisma } from '../../lib/prisma';
import { redactActorName } from '../../lib/audit';
import { getElectionAnalytics, type CandidateResult, type ElectionAnalytics, type PositionResult } from '../analytics/analytics.service';
import { AppError } from '../../middleware/errorHandler';
import { resultsWithheld, ruleRows, type ElectionRules } from '../../lib/electionRules';

/**
 * Every report type here is a thin presentation wrapper around analytics.service.ts's
 * getElectionAnalytics — no report may run its own query against Vote/CandidateTally/etc.
 * The one exception is buildAuditReport, which needs the full audit trail (not the Dashboard's
 * curated latest-10) and so queries AuditLog directly — see its redaction note below.
 */

function formatDuration(startTime: string | null, endTime: string | null): string {
  if (!startTime) return 'Not yet started';
  const start = new Date(startTime);
  const end = endTime ? new Date(endTime) : new Date();
  const totalMinutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : '0m';
}

/** Results reports do not exist, in any format, while counts are withheld. */
export function assertResultsAvailable(election: Parameters<typeof resultsWithheld>[0]): void {
  if (resultsWithheld(election)) {
    throw new AppError('Results are withheld until voting closes. The participation and audit reports are available now.', 409);
  }
}

/** Rows stating the ballot rules. Empty for an election run before they could be chosen. */
export function rulesRows(rules: ElectionRules | undefined): [string, string][] {
  return rules ? ruleRows(rules) : [];
}

/** The result column for a candidate, in the same words in every spreadsheet and CSV. */
export function candidateResultLabel(position: PositionResult, candidate: CandidateResult): string {
  if (candidate.approval) {
    if (position.declaration?.electedCandidateIds.includes(candidate.id)) return 'Declared elected';
    return candidate.approval.reachedThreshold ? 'Reached pass mark' : 'Did not reach pass mark';
  }
  if (candidate.voteCount === 0) return '';
  if (candidate.id === position.winner?.id) return 'Winner';
  return candidate.id === position.runnerUp?.id ? 'Runner-up' : '';
}

/** One line on where the committee's declaration stands. Null for elections that have none. */
export function declarationLine(position: PositionResult): string | null {
  if (!position.candidates.some((c) => c.approval)) return null;
  const d = position.declaration;
  if (!d) return 'Awaiting declaration by the Electoral Committee';
  const names = position.candidates.filter((c) => d.electedCandidateIds.includes(c.id)).map((c) => c.name);
  return `Declared elected: ${names.join(', ') || 'nobody'}${d.note ? ` (${d.note})` : ''}`;
}

export interface ElectionSummaryReport {
  analytics: ElectionAnalytics;
  durationLabel: string;
  certificationLabel: string | null;
}

export async function buildElectionSummary(electionId: string): Promise<ElectionSummaryReport> {
  const analytics = await getElectionAnalytics(electionId);
  return {
    analytics,
    durationLabel: formatDuration(analytics.election.startTime, analytics.election.endTime),
    certificationLabel: analytics.certifiedAt ? `Certified ${new Date(analytics.certifiedAt).toLocaleString()}` : null,
  };
}

export interface PositionResultsReport {
  election: ElectionAnalytics['election'];
  positions: ElectionAnalytics['positions'];
  registeredVoters: number;
  ballotsCast: number;
  abstainedVoters: number;
  turnoutPct: number;
  certifiedAt: string | null;
  rules?: ElectionRules;
}

export async function buildPositionResults(electionId: string): Promise<PositionResultsReport> {
  const analytics = await getElectionAnalytics(electionId);
  return {
    election: analytics.election,
    positions: analytics.positions,
    registeredVoters: analytics.registeredVoters,
    ballotsCast: analytics.ballotsCast,
    abstainedVoters: analytics.abstainedVoters,
    turnoutPct: analytics.turnoutPct,
    certifiedAt: analytics.certifiedAt,
    rules: analytics.rules,
  };
}

export interface ParticipationReport {
  election: ElectionAnalytics['election'];
  registeredVoters: number;
  ballotsCast: number;
  abstainedVoters: number;
  turnoutPct: number;
  links?: ElectionAnalytics['links'];
  timeline: ElectionAnalytics['timeline'];
}

/** Label/value rows for the voting-link accounting block, shared by every report format. */
export function linkStatRows(links: ElectionAnalytics['links']): [string, number | string][] {
  if (!links) return [['Voting links', 'Not recorded for this election']];
  return [
    ['Voting links generated', links.generated],
    ['Links used to vote', links.used],
    ['Links awaiting use', links.awaiting],
    ['Links voided (replaced or revoked)', links.voided],
    ['Links re-issued', links.reissued],
    ['Voters issued a link', links.votersWithLink],
    ['Voters with no link yet', links.votersWithoutLink],
    ['Links used (% of generated)', `${links.usedPct}%`],
  ];
}

export async function buildParticipationReport(electionId: string): Promise<ParticipationReport> {
  const analytics = await getElectionAnalytics(electionId);
  return {
    election: analytics.election,
    registeredVoters: analytics.registeredVoters,
    ballotsCast: analytics.ballotsCast,
    abstainedVoters: analytics.abstainedVoters,
    turnoutPct: analytics.turnoutPct,
    links: analytics.links,
    timeline: analytics.timeline,
  };
}

export interface AuditReportEntry {
  timestamp: string;
  action: string;
  /** Redacted to null for voter-actor entries — same rule as analytics.service.ts's recentActivity;
   *  individual voter identity must never appear in an exported report. */
  actorName: string | null;
  actorRole: string | null;
  targetType: string | null;
  targetId: string | null;
}

export interface AuditReport {
  electionId: string;
  electionTitle: string;
  from: string | null;
  to: string | null;
  entries: AuditReportEntry[];
}

export async function buildAuditReport(electionId: string, range: { from?: Date; to?: Date } = {}): Promise<AuditReport> {
  const election = await prisma.election.findUniqueOrThrow({ where: { id: electionId }, select: { title: true } });
  const logs = await prisma.auditLog.findMany({
    where: {
      electionId,
      ...(range.from || range.to
        ? { timestamp: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } }
        : {}),
    },
    orderBy: { timestamp: 'asc' },
  });

  return {
    electionId,
    electionTitle: election.title,
    from: range.from?.toISOString() ?? null,
    to: range.to?.toISOString() ?? null,
    entries: logs.map((log) => ({
      timestamp: log.timestamp.toISOString(),
      action: log.action,
      actorName: redactActorName(log.actorName, log.actorRole),
      actorRole: log.actorRole,
      targetType: log.targetType,
      targetId: log.targetId,
    })),
  };
}
