import type { AbstentionRule, BallotSecrecy, ElectionStatus, ThresholdComparison, VotingMethod } from '@prisma/client';

/** The ballot rules chosen in Election settings. Fixed from the moment voting opens. */
export interface ElectionRules {
  ballotSecrecy: BallotSecrecy;
  votingMethod: VotingMethod;
  thresholdNumerator: number;
  thresholdDenominator: number;
  thresholdComparison: ThresholdComparison;
  abstentionRule: AbstentionRule;
  hideResultsUntilClose: boolean;
  /** Open ballots only: whether voters are told on their ballot that officials can look up their vote. */
  showOpenBallotNote: boolean;
}

export const RULE_KEYS = [
  'ballotSecrecy',
  'votingMethod',
  'thresholdNumerator',
  'thresholdDenominator',
  'thresholdComparison',
  'abstentionRule',
  'hideResultsUntilClose',
  'showOpenBallotNote',
] as const satisfies readonly (keyof ElectionRules)[];

export function pickRules(source: ElectionRules): ElectionRules {
  return {
    ballotSecrecy: source.ballotSecrecy,
    votingMethod: source.votingMethod,
    thresholdNumerator: source.thresholdNumerator,
    thresholdDenominator: source.thresholdDenominator,
    thresholdComparison: source.thresholdComparison,
    abstentionRule: source.abstentionRule,
    hideResultsUntilClose: source.hideResultsUntilClose,
    showOpenBallotNote: source.showOpenBallotNote,
  };
}

/** Null when the pass mark makes sense, otherwise what is wrong with it. */
export function thresholdProblem(rules: Pick<ElectionRules, 'thresholdNumerator' | 'thresholdDenominator' | 'thresholdComparison'>): string | null {
  const { thresholdNumerator: num, thresholdDenominator: den, thresholdComparison } = rules;
  if (num > den) return 'The pass mark cannot be more than all of the votes.';
  if (num === den && thresholdComparison === 'MORE_THAN') return 'Nobody can get more than all of the votes. Use "at least" for a unanimous vote.';
  return null;
}

/**
 * Counts are withheld from everyone, whatever their role, while voting can still happen. In a secret
 * election this is not optional: watching the totals move as each member is marked "Voted" would
 * reveal how that member voted.
 */
export function resultsWithheld(election: Pick<ElectionRules, 'ballotSecrecy' | 'hideResultsUntilClose'> & { status: ElectionStatus | string }): boolean {
  if (election.status === 'CLOSED' || election.status === 'ARCHIVED') return false;
  return election.ballotSecrecy === 'SECRET' || election.hideResultsUntilClose;
}

export interface ApprovalOutcome {
  yes: number;
  no: number;
  abstain: number;
  /** The votes the pass mark is measured against: Yes + No, plus abstentions if the rules count them. */
  counted: number;
  /** Fewest Yes votes that reach the pass mark. Null when there are no votes to measure against. */
  required: number | null;
  reachedThreshold: boolean;
}

/** Whole-number arithmetic throughout: rounded percentages must never decide an election. */
export function approvalOutcome(
  votes: { yes: number; no: number; abstain: number },
  rules: Pick<ElectionRules, 'thresholdNumerator' | 'thresholdDenominator' | 'thresholdComparison' | 'abstentionRule'>
): ApprovalOutcome {
  const { yes, no, abstain } = votes;
  const counted = yes + no + (rules.abstentionRule === 'INCLUDED' ? abstain : 0);
  if (counted === 0) return { yes, no, abstain, counted, required: null, reachedThreshold: false };
  const share = rules.thresholdNumerator * counted;
  const required =
    rules.thresholdComparison === 'MORE_THAN'
      ? Math.floor(share / rules.thresholdDenominator) + 1
      : Math.ceil(share / rules.thresholdDenominator);
  return { yes, no, abstain, counted, required, reachedThreshold: yes >= required };
}

const FRACTION_NAMES: Record<string, string> = { '1/2': 'half', '3/5': 'three-fifths', '2/3': 'two-thirds', '3/4': 'three-quarters' };

/** "at least two-thirds of Yes and No votes (abstentions not counted)" */
export function describePassMark(rules: ElectionRules): string {
  const fraction = `${rules.thresholdNumerator}/${rules.thresholdDenominator}`;
  const name = rules.thresholdNumerator === rules.thresholdDenominator ? 'all' : FRACTION_NAMES[fraction] ?? fraction;
  const comparison = rules.thresholdComparison === 'MORE_THAN' ? 'more than' : 'at least';
  return rules.abstentionRule === 'INCLUDED'
    ? `${comparison} ${name} of all votes, with abstentions counted`
    : `${comparison} ${name} of Yes and No votes (abstentions not counted)`;
}

/** Label/value rows stating the rules an election was run under, for every report format. */
export function ruleRows(rules: ElectionRules): [string, string][] {
  return [
    ['Ballot', rules.ballotSecrecy === 'SECRET' ? 'Secret' : 'Open'],
    ['Voting method', rules.votingMethod === 'APPROVAL' ? 'Yes / No / Abstain on each candidate' : 'Choose candidates'],
    ...(rules.votingMethod === 'APPROVAL' ? ([['Pass mark', describePassMark(rules)]] as [string, string][]) : []),
  ];
}
