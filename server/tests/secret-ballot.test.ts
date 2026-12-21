/** Secret ballots and Yes/No/Abstain elections against a REAL Postgres database whose name ends in `_test`. Synthetic data only. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ??= 'test-secret';
process.env.TOKEN_ENCRYPTION_KEY ??= 'a'.repeat(64);
process.env.VOTING_LINK_BASE_URL ??= 'http://localhost:5173';

const dbName = (process.env.DATABASE_URL ?? '').split('?')[0].split('/').pop() ?? '';
if (!dbName.endsWith('_test')) throw new Error(`Refusing to run against database "${dbName}" - its name must end in "_test".`);

import { prisma } from '../src/lib/prisma';
import { assertNoVotesForCandidate } from '../src/lib/voteIntegrity';
import * as votingService from '../src/modules/voting/voting.service';
import * as voterService from '../src/modules/voters/voter.service';
import * as electionService from '../src/modules/elections/election.service';
import { declareResult } from '../src/modules/results/declaration.service';
import { getElectionAnalytics, reconcileTallies } from '../src/modules/analytics/analytics.service';

type Choice = 'YES' | 'NO' | 'ABSTAIN';
let userId: string;
const actor = () => ({ id: userId, fullName: 'Test Committee', role: 'SUPER_ADMIN' as const });

async function makeElection(secrecy: 'OPEN' | 'SECRET', method: 'CHOOSE' | 'APPROVAL', status: 'DRAFT' | 'ACTIVE' = 'ACTIVE') {
  const election = await prisma.election.create({ data: { title: 'Synthetic trustees', year: 2026, status, ballotSecrecy: secrecy, votingMethod: method } });
  const position = await prisma.position.create({ data: { electionId: election.id, title: 'Trustees', maxSelections: 1 } });
  await prisma.positionTally.create({ data: { electionId: election.id, positionId: position.id } });
  const candidates = [];
  for (let i = 0; i < 3; i++) {
    const c = await prisma.candidate.create({ data: { electionId: election.id, positionId: position.id, name: `Candidate ${i + 1}`, displayOrder: i } });
    await prisma.candidateTally.create({ data: { electionId: election.id, candidateId: c.id, positionId: position.id } });
    candidates.push(c);
  }
  return { election, position, candidates };
}

async function vote(electionId: string, n: number, selections: Parameters<typeof votingService.castVote>[1]['selections']) {
  const voter = await prisma.voter.create({ data: { electionId, membershipNumber: `S-${n}`, fullName: `Secret Voter ${n}` } });
  const { votingLink } = await voterService.issueToken(electionId, voter.id, actor());
  return { voter, ...(await votingService.castVote(votingLink.split('/vote/')[1], { selections })) };
}

before(async () => {
  userId = (await prisma.user.create({ data: { email: `secret-${Date.now()}@example.test`, passwordHash: 'x', fullName: 'Test Committee', role: 'SUPER_ADMIN' } })).id;
});
after(async () => {
  await prisma.$disconnect();
});

test('secret Yes/No/Abstain election, from first ballot to declaration', async () => {
  const { election, position, candidates } = await makeElection('SECRET', 'APPROVAL');
  const ballots: Choice[][] = [
    ['YES', 'YES', 'NO'],
    ['YES', 'YES', 'NO'],
    ['NO', 'YES', 'ABSTAIN'],
  ];
  const cast = await Promise.all(
    ballots.map((b, i) => vote(election.id, i, [{ positionId: position.id, responses: candidates.map((c, j) => ({ candidateId: c.id, choice: b[j] })) }]))
  );

  // Nothing stored links a voter to a choice.
  assert.equal(await prisma.vote.count({ where: { electionId: election.id } }), 0);
  const audit = await prisma.auditLog.findMany({ where: { electionId: election.id, action: 'VOTE_CAST' } });
  for (const entry of audit) assert.deepEqual(Object.keys(entry.metadata as object), ['referenceNumber']);
  // Every candidate row was written by the same (last) ballot, so a row's own history gives nothing away.
  const stamps = await prisma.$queryRaw<{ stamps: bigint }[]>`SELECT COUNT(DISTINCT xmin::text) AS stamps FROM candidate_tallies WHERE "electionId" = ${election.id}`;
  assert.equal(Number(stamps[0].stamps), 1);

  // While voting is open nobody sees a count, and nothing can be looked up, recounted or deleted.
  const live = await getElectionAnalytics(election.id);
  assert.equal(live.resultsWithheld, true);
  assert.equal(live.ballotsCast, 3);
  assert.ok(live.positions[0].candidates.every((c) => c.voteCount === 0 && !c.approval));
  await assert.rejects(votingService.listVoteRecords(election.id, { page: 1, pageSize: 25 }), /secret ballot/);
  await assert.rejects(reconcileTallies(election.id), /keeps only its totals/);
  await assert.rejects(assertNoVotesForCandidate(candidates[0].id), /nothing on the ballot can be deleted/);

  // The receipt still proves who voted, without saying anything about the ballot.
  const receipt = await votingService.verifyReceipt(election.id, cast[0].referenceNumber, actor());
  assert.deepEqual([receipt.found, receipt.secret, receipt.voter?.fullName, receipt.contestsVoted], [true, true, 'Secret Voter 0', undefined]);

  const open = await prisma.election.findUniqueOrThrow({ where: { id: election.id } });
  await assert.rejects(declareResult(open, position.id, { electedCandidateIds: [] }, actor()), /once voting has closed/);
  await electionService.closeElection(actor());

  const final = await getElectionAnalytics(election.id);
  assert.equal(final.resultsWithheld, undefined);
  assert.deepEqual(
    final.positions[0].candidates.map((c) => [c.approval!.yes, c.approval!.no, c.approval!.abstain, c.approval!.required, c.approval!.reachedThreshold]),
    [[2, 1, 0, 2, true], [3, 0, 0, 2, true], [0, 2, 1, 2, false]]
  );
  assert.equal(final.positions[0].winner, null, 'the platform never names a winner');

  await assert.rejects(electionService.archiveElection(actor()), /declaration/);
  const closed = await prisma.election.findUniqueOrThrow({ where: { id: election.id } });
  await assert.rejects(declareResult(closed, position.id, { electedCandidateIds: [candidates[2].id] }, actor()), /did not reach/);
  await declareResult(closed, position.id, { electedCandidateIds: [candidates[0].id], note: 'Committee decision' }, actor());
  const declared = await getElectionAnalytics(election.id);
  assert.deepEqual(declared.positions[0].declaration?.electedCandidateIds, [candidates[0].id]);
  assert.deepEqual(declared.positions[0].candidates, final.positions[0].candidates, 'declaring does not touch the certified figures');
  await electionService.archiveElection(actor());
});

test('40 secret ballots at once: every one is counted exactly once', async () => {
  const { election, position, candidates } = await makeElection('SECRET', 'CHOOSE');
  await Promise.all(Array.from({ length: 40 }, (_, i) => vote(election.id, i, [{ positionId: position.id, candidateIds: i % 4 === 3 ? [] : [candidates[i % 4].id] }])));
  const tallies = await prisma.candidateTally.findMany({ where: { electionId: election.id } });
  assert.deepEqual(candidates.map((c) => tallies.find((t) => t.candidateId === c.id)!.voteCount), [10, 10, 10]);
  assert.equal((await prisma.positionTally.findUniqueOrThrow({ where: { positionId: position.id } })).abstentions, 10);
  assert.equal((await prisma.electionTally.findUniqueOrThrow({ where: { electionId: election.id } })).ballotsCast, 40);
});

test('open Yes/No/Abstain election: votes are on record, withheld while results are, and a recount agrees', async () => {
  const { election, position, candidates } = await makeElection('OPEN', 'APPROVAL');
  await vote(election.id, 1, [{ positionId: position.id, responses: [{ candidateId: candidates[0].id, choice: 'NO' }] }]);
  await vote(election.id, 2, [{ positionId: position.id, responses: [] }]);
  const records = await votingService.listVoteRecords(election.id, { page: 1, pageSize: 25 });
  assert.equal(records.total, 6);
  assert.equal(records.records.filter((r) => r.choice === 'NO').length, 1);

  const counts = async () => (await getElectionAnalytics(election.id)).positions.map((p) => [p.abstentions, ...p.candidates.map((c) => c.approval)]);
  const first = await counts();
  assert.equal(first[0][0], 1);
  await reconcileTallies(election.id);
  assert.deepEqual(await counts(), first);

  await prisma.election.update({ where: { id: election.id }, data: { hideResultsUntilClose: true } });
  await assert.rejects(votingService.listVoteRecords(election.id, { page: 1, pageSize: 25 }), /once voting has closed/);
});

test('the open ballot note is on unless switched off, and the ballot carries the choice', async () => {
  const { election } = await makeElection('OPEN', 'CHOOSE');
  const voter = await prisma.voter.create({ data: { electionId: election.id, membershipNumber: 'N-1', fullName: 'Note Voter' } });
  const { votingLink } = await voterService.issueToken(election.id, voter.id, actor());
  const token = votingLink.split('/vote/')[1];
  assert.equal((await votingService.getBallot(token)).election.showOpenBallotNote, true);
  await prisma.election.update({ where: { id: election.id }, data: { showOpenBallotNote: false } });
  assert.equal((await votingService.getBallot(token)).election.showOpenBallotNote, false);
});

test('ballot rules can be changed in draft, are audit-logged, and are fixed once voting opens', async () => {
  const { election } = await makeElection('SECRET', 'CHOOSE', 'DRAFT');
  const updated = await electionService.updateCurrentElection({ votingMethod: 'APPROVAL', thresholdNumerator: 3, thresholdDenominator: 4 }, actor());
  assert.deepEqual([updated.id, updated.votingMethod, updated.thresholdNumerator], [election.id, 'APPROVAL', 3]);
  const log = await prisma.auditLog.findFirstOrThrow({ where: { electionId: election.id, action: 'ELECTION_RULES_CHANGED' } });
  assert.deepEqual((log.metadata as { before: unknown }).before, { votingMethod: 'CHOOSE', thresholdNumerator: 2, thresholdDenominator: 3 });
  await assert.rejects(electionService.updateCurrentElection({ thresholdNumerator: 5 }, actor()), /more than all/);

  await electionService.openElection(actor());
  await assert.rejects(electionService.updateCurrentElection({ ballotSecrecy: 'OPEN' }, actor()), /fixed once voting has opened/);
  // Unchanged rules sent along with another edit are not a rule change.
  await electionService.updateCurrentElection({ title: 'Renamed', ballotSecrecy: 'SECRET' }, actor());
  assert.equal((await prisma.election.findUniqueOrThrow({ where: { id: election.id } })).title, 'Renamed');
});
