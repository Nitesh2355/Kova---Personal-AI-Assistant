import {
  handleAiWeeklyReview,
  type ApiRequest,
  type ApiResponse,
} from '../../server/apiHandlers.ts';

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleAiWeeklyReview(req, res);
}
