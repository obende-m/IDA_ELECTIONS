import { z } from 'zod';

export const declarationParamsSchema = z.object({ positionId: z.string().uuid() });

export const declareResultSchema = z.object({
  /** Empty when the committee declares nobody elected. */
  electedCandidateIds: z.array(z.string().uuid()).max(200),
  note: z.string().trim().max(500, 'Keep the note under 500 characters.').optional(),
});

export type DeclareResultInput = z.infer<typeof declareResultSchema>;
