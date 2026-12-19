import type { ElectionRules } from './types';

/** Pass marks offered in Election settings. */
export const PASS_MARKS = [
  { value: '1/2', label: 'Half (1/2)', name: 'half' },
  { value: '3/5', label: 'Three-fifths (3/5)', name: 'three-fifths' },
  { value: '2/3', label: 'Two-thirds (2/3)', name: 'two-thirds' },
  { value: '3/4', label: 'Three-quarters (3/4)', name: 'three-quarters' },
];

export function describePassMark(rules: ElectionRules): string {
  const fraction = `${rules.thresholdNumerator}/${rules.thresholdDenominator}`;
  const name = PASS_MARKS.find((p) => p.value === fraction)?.name ?? fraction;
  const comparison = rules.thresholdComparison === 'MORE_THAN' ? 'more than' : 'at least';
  return rules.abstentionRule === 'INCLUDED' ? `${comparison} ${name} of all votes, with abstentions counted` : `${comparison} ${name} of Yes and No votes`;
}

/** Fewest Yes votes that pass. Only for the worked example in settings; real results are calculated by the server. */
export function votesNeeded(rules: ElectionRules, counted: number): number {
  const share = rules.thresholdNumerator * counted;
  return rules.thresholdComparison === 'MORE_THAN' ? Math.floor(share / rules.thresholdDenominator) + 1 : Math.ceil(share / rules.thresholdDenominator);
}

/** True while the server withholds every count from every role. */
export function areResultsWithheld(election: Pick<ElectionRules, 'ballotSecrecy' | 'hideResultsUntilClose'> & { status: string }): boolean {
  return election.status !== 'CLOSED' && election.status !== 'ARCHIVED' && (election.ballotSecrecy === 'SECRET' || election.hideResultsUntilClose);
}
