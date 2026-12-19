/** The voting rules themselves: pass marks, abstentions, ballots and what is withheld. No database needed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import { approvalOutcome, describePassMark, resultsWithheld, thresholdProblem, type ElectionRules } from '../src/lib/electionRules';
import { resolveBallot } from '../src/modules/voting/ballot';
import { withholdCounts, type ElectionAnalytics } from '../src/modules/analytics/analytics.service';
import { declarationProblem } from '../src/modules/results/declaration.service';
import { candidateResultLabel, declarationLine } from '../src/modules/reports/report.service';
import { drawResults } from '../src/modules/reports/results.pdf';

const twoThirds: ElectionRules = {
  ballotSecrecy: 'SECRET',
  votingMethod: 'APPROVAL',
  thresholdNumerator: 2,
  thresholdDenominator: 3,
  thresholdComparison: 'AT_LEAST',
  abstentionRule: 'EXCLUDED',
  hideResultsUntilClose: false,
  showOpenBallotNote: true,
};
const outcome = (yes: number, no: number, abstain: number, rules: Partial<ElectionRules> = {}) => approvalOutcome({ yes, no, abstain }, { ...twoThirds, ...rules });

test('two-thirds: exactly two-thirds passes "at least" and fails "more than"', () => {
  assert.deepEqual([outcome(52, 26, 6).required, outcome(52, 26, 6).reachedThreshold], [52, true]);
  const more = outcome(52, 26, 6, { thresholdComparison: 'MORE_THAN' });
  assert.deepEqual([more.required, more.reachedThreshold], [53, false]);
});

test('the abstention rule changes the outcome, and only when it is meant to', () => {
  const included = outcome(52, 26, 6, { abstentionRule: 'INCLUDED' });
  assert.deepEqual([included.counted, included.required, included.reachedThreshold], [84, 56, false]);
  assert.equal(outcome(52, 26, 500).reachedThreshold, true, 'excluded abstentions never count against a candidate');
});

test('a share that only rounds up to two-thirds does not pass', () => {
  // 66,666 of 100,000 displays as 66.67% of a 66.67% pass mark, but is one vote short.
  const o = outcome(66666, 33334, 0);
  assert.deepEqual([o.required, o.reachedThreshold], [66667, false]);
});

test('required is always the fewest Yes votes that pass, for every pass mark offered', () => {
  for (const [num, den] of [[1, 2], [3, 5], [2, 3], [3, 4], [1, 1]] as const) {
    for (const comparison of ['AT_LEAST', 'MORE_THAN'] as const) {
      if (num === den && comparison === 'MORE_THAN') continue;
      for (let total = 1; total <= 60; total++) {
        const passes = (yes: number) => (comparison === 'AT_LEAST' ? yes * den >= num * total : yes * den > num * total);
        const { required } = outcome(0, total, 0, { thresholdNumerator: num, thresholdDenominator: den, thresholdComparison: comparison });
        assert.ok(passes(required!) && !passes(required! - 1), `${comparison} ${num}/${den} of ${total}: ${required}`);
      }
    }
  }
});

test('nobody passes when there is nothing to measure against', () => {
  assert.deepEqual(outcome(0, 0, 9), { yes: 0, no: 0, abstain: 9, counted: 0, required: null, reachedThreshold: false });
});

test('impossible pass marks are refused', () => {
  assert.match(thresholdProblem({ ...twoThirds, thresholdNumerator: 4 }) ?? '', /more than all/);
  assert.match(thresholdProblem({ ...twoThirds, thresholdNumerator: 3, thresholdComparison: 'MORE_THAN' }) ?? '', /unanimous/);
  assert.equal(thresholdProblem(twoThirds), null);
  assert.equal(describePassMark(twoThirds), 'at least two-thirds of Yes and No votes (abstentions not counted)');
});

test('a secret election withholds results until it closes, whatever the other setting says', () => {
  for (const status of ['DRAFT', 'ACTIVE', 'PAUSED'] as const) assert.equal(resultsWithheld({ ...twoThirds, status }), true, status);
  for (const status of ['CLOSED', 'ARCHIVED'] as const) assert.equal(resultsWithheld({ ...twoThirds, status }), false, status);
  const open = { ...twoThirds, ballotSecrecy: 'OPEN' as const, status: 'ACTIVE' as const };
  assert.equal(resultsWithheld(open), false);
  assert.equal(resultsWithheld({ ...open, hideResultsUntilClose: true }), true);
});

const positions = [
  { id: 'p1', title: 'Trustees', maxSelections: 2, candidates: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
  { id: 'p2', title: 'Chair', maxSelections: 1, candidates: [{ id: 'd' }] },
];

test('approval ballots: Yes is allowed for more candidates than seats, and blanks become abstentions', () => {
  const ballot = resolveBallot('APPROVAL', positions, [
    { positionId: 'p1', responses: [{ candidateId: 'a', choice: 'YES' }, { candidateId: 'b', choice: 'YES' }, { candidateId: 'c', choice: 'YES' }] },
  ]);
  assert.deepEqual(ballot.entries.map((e) => `${e.candidateId}:${e.choice}`), ['a:YES', 'b:YES', 'c:YES', 'd:ABSTAIN']);
  assert.deepEqual(ballot.abstainedPositionIds, ['p2']);
});

test('ballots in the wrong shape, or naming a candidate twice or from elsewhere, are refused', () => {
  assert.throws(() => resolveBallot('APPROVAL', positions, [{ positionId: 'p1', candidateIds: ['a'] }]), /out of date/);
  assert.throws(() => resolveBallot('CHOOSE', positions, [{ positionId: 'p1', responses: [] }]), /out of date/);
  const twice = [{ candidateId: 'a', choice: 'YES' as const }, { candidateId: 'a', choice: 'NO' as const }];
  assert.throws(() => resolveBallot('APPROVAL', positions, [{ positionId: 'p1', responses: twice }]), /Duplicate/);
  assert.throws(() => resolveBallot('APPROVAL', positions, [{ positionId: 'p1', responses: [{ candidateId: 'd', choice: 'YES' }] }]), /invalid/);
  assert.throws(() => resolveBallot('CHOOSE', positions, [{ positionId: 'p2', candidateIds: ['d'] }, { positionId: 'p2', candidateIds: [] }]), /only appear once/);
});

const result = (id: string, name: string, yes: number, no: number, abstain: number) => {
  const approval = outcome(yes, no, abstain);
  return { id, name, photoUrl: null, voteCount: yes, pct: Math.round((yes / (approval.counted || 1)) * 10000) / 100, approval };
};
const trustees = {
  id: 'p1',
  title: 'Trustees',
  maxSelections: 1,
  abstentions: 2,
  candidates: [result('a', 'Adaeze Okafor', 60, 20, 4), result('b', 'Babatunde Ilori', 58, 22, 4), result('c', 'Chiamaka Eze', 40, 40, 4)],
  winner: null,
  runnerUp: null,
  tied: false,
};
const analytics: ElectionAnalytics = {
  schemaVersion: 1,
  election: { id: 'e', title: 'Trustee Election', year: 2026, status: 'CLOSED', startTime: null, endTime: null },
  rules: twoThirds,
  registeredVoters: 120,
  ballotsCast: 84,
  abstainedVoters: 36,
  turnoutPct: 70,
  positions: [trustees, { ...trustees, id: 'p2', title: 'Chair' }],
  timeline: [],
  recentActivity: [],
  certifiedAt: '2026-12-14T16:00:00Z',
  certifiedById: null,
};

test('the committee decides who is elected, but only among candidates who reached the pass mark and within the seats', () => {
  assert.equal(declarationProblem(trustees, ['b']), null, 'it may choose a qualifier with fewer Yes votes');
  assert.equal(declarationProblem(trustees, []), null, 'it may declare nobody');
  assert.match(declarationProblem(trustees, ['c']) ?? '', /did not reach/);
  assert.match(declarationProblem(trustees, ['a', 'b']) ?? '', /1 seat/);
  assert.match(declarationProblem(trustees, ['z']) ?? '', /not standing/);
});

test('reports never call a candidate elected before the committee does', () => {
  assert.equal(candidateResultLabel(trustees, trustees.candidates[0]!), 'Reached pass mark');
  assert.match(declarationLine(trustees) ?? '', /Awaiting/);
  const declared = { ...trustees, declaration: { electedCandidateIds: ['b'], note: null, declaredByName: 'Grace', declaredAt: '2026-12-14T18:00:00Z' } };
  assert.equal(candidateResultLabel(declared, declared.candidates[1]!), 'Declared elected');
  assert.equal(candidateResultLabel(declared, declared.candidates[0]!), 'Reached pass mark');
});

test('withheld results carry no trace of the counts', () => {
  const hidden = withholdCounts(analytics);
  assert.equal(hidden.resultsWithheld, true);
  assert.equal(hidden.ballotsCast, 84, 'turnout stays visible');
  for (const p of hidden.positions) {
    assert.equal(p.abstentions, 0);
    for (const c of p.candidates) assert.deepEqual([c.voteCount, c.pct, c.approval], [0, 0, undefined]);
  }
});

test('the results PDF renders for a Yes/No/Abstain election, declared or not', async () => {
  const declaration = { electedCandidateIds: ['a'], note: 'Chosen by a run-off at the meeting.', declaredByName: 'Grace Adeyemi', declaredAt: '2026-12-14T18:00:00Z' };
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
  drawResults(doc, { ...analytics, positions: [{ ...trustees, declaration }, analytics.positions[1]!] }, new Map(), 'Official Election Results');
  doc.end();
  await done;
  if (process.env.RESULTS_PDF_OUT) (await import('fs')).writeFileSync(process.env.RESULTS_PDF_OUT, Buffer.concat(chunks));
  assert.ok(Buffer.concat(chunks).length > 10_000);
});
