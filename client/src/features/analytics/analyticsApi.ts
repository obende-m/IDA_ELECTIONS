import { apiRequest } from '../../lib/apiClient';
import type { ElectionAnalytics } from './types';

export const analyticsApi = {
  get: () => apiRequest<ElectionAnalytics>('/results'),
  declare: (positionId: string, data: { electedCandidateIds: string[]; note?: string }) =>
    apiRequest<ElectionAnalytics>(`/results/declarations/${encodeURIComponent(positionId)}`, { method: 'PUT', body: data }),
};
