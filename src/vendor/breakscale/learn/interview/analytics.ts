/**
 * Archflow patch: Breakscale counted lesson starts and finishes with Vercel
 * analytics. Archflow sends no telemetry, so this is a deliberate no-op.
 */
export function trackLearn(
  _event: 'learn_start' | 'learn_finish',
  _question: string,
): void {}
