/**
 * What the AI did since this server started, and what the code around it did about it: the page
 * "How the AI is checked" shows this to everybody (GET /api/ai). Counted in memory, never per fan.
 */
export const aiCounts = {
  since: new Date().toISOString(),
  /** Questions: answered by code alone, read by the AI and answered by code, not in the data, not understood. */
  ask: { data: 0, ai: 0, refused: 0, unclear: 0 },
  /** Chat messages: turned down by a rule, by the AI, held because the AI gave no answer, let through. */
  chat: { rule: 0, ai: 0, held: 0, allowed: 0 },
  /** Innings summaries by the AI, and by code when none of the AI's passed the checks. */
  summaries: { ai: 0, template: 0 },
};
