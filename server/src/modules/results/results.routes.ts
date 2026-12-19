import { Router } from 'express';
import * as resultsController from './results.controller';
import { requireAuth, requireRole } from '../../middleware/auth.middleware';
import { validateBody, validateParams } from '../../middleware/validate';
import { asyncHandler } from '../../lib/asyncHandler';
import { declarationParamsSchema, declareResultSchema } from './results.validation';

const router = Router();

router.use(requireAuth, requireRole('ADMIN'));

router.get('/', asyncHandler(resultsController.get));
// Who is elected in a Yes/No/Abstain election is the Electoral Committee's decision, never automatic.
router.put(
  '/declarations/:positionId',
  requireRole('ELECTION_COMMITTEE'),
  validateParams(declarationParamsSchema),
  validateBody(declareResultSchema),
  asyncHandler(resultsController.declare)
);
// Recomputes the tally tables from raw Vote rows — a drift-repair safety valve, restricted to
// SUPER_ADMIN the same way election unlock is (requireRole('ADMIN') above already lets ADMIN
// through; this narrows just this one route).
router.post('/reconcile', requireRole('SUPER_ADMIN'), asyncHandler(resultsController.reconcile));

export default router;
