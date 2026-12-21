import { z } from 'zod';

export const upsertElectionSchema = z.object({
  title: z.string().trim().min(1, 'Title is required'),
  year: z.coerce.number().int().min(2000).max(2200),
  description: z.string().trim().optional().or(z.literal('')),
  startTime: z.preprocess((v) => (v === '' ? null : v), z.coerce.date().nullable().optional()),
  endTime: z.preprocess((v) => (v === '' ? null : v), z.coerce.date().nullable().optional()),
});

const electionRulesSchema = z.object({
  ballotSecrecy: z.enum(['OPEN', 'SECRET']),
  votingMethod: z.enum(['CHOOSE', 'APPROVAL']),
  thresholdNumerator: z.number().int().min(1).max(100),
  thresholdDenominator: z.number().int().min(1).max(100),
  thresholdComparison: z.enum(['AT_LEAST', 'MORE_THAN']),
  abstentionRule: z.enum(['EXCLUDED', 'INCLUDED']),
  hideResultsUntilClose: z.boolean(),
  showOpenBallotNote: z.boolean(),
});

export const updateElectionSchema = upsertElectionSchema.merge(electionRulesSchema).partial();

export const lockReasonSchema = z.object({
  reason: z.string().trim().min(5, 'Please provide a brief reason (at least 5 characters).'),
});

export const unlockReasonSchema = z.object({
  reason: z.string().trim().min(10, 'Please provide a justification for unlocking (at least 10 characters).'),
});

export type UpsertElectionInput = z.infer<typeof upsertElectionSchema>;
export type UpdateElectionInput = z.infer<typeof updateElectionSchema>;
export type LockReasonInput = z.infer<typeof lockReasonSchema>;
export type UnlockReasonInput = z.infer<typeof unlockReasonSchema>;
