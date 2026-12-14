import { AI_QUESTIONS, PRODUCT_QUESTIONS } from './appliedAi';
import { CHAT_APP } from './chatApp';
import { HOTEL_RESERVATION } from './hotelReservation';
import { MESSAGE_QUEUE } from './messageQueue';
import { NEWS_FEED } from './newsFeed';
import { NOTIFICATION_SYSTEM } from './notificationSystem';
import { PAYMENT_SYSTEM } from './paymentSystem';
import { RATE_LIMITER } from './rateLimiter';
import { SCALE_FROM_ZERO } from './scaleFromZero';
import type { Question } from './types';
import { URL_SHORTENER } from './urlShortener';
import { VIDEO_STREAMING } from './videoStreaming';

/**
 * Every question that can be opened, in course order: the basics first, then
 * harder ideas. Any of them can be opened at any time.
 *
 * Buildsys patch: ONE path, no tabs. The classic foundations come first
 * (slots, queues, caches - the vocabulary every later lesson spends), then
 * the applied-AI chapter: the single-mechanism mechanics lessons first
 * (ids `ai-*` - tokens, inference physics, gateways, retrieval, caching,
 * measurement, agents), then the whole-product exercises (ids `ai-p*`),
 * which assemble the same mechanics into products. The earlier
 * AI-00..AI-29 drafts remain in appliedAi.ts as the step library the
 * product exercises compose from. The picker renders a chapter heading
 * where each group begins.
 */
export const QUESTIONS: readonly Question[] = [
  SCALE_FROM_ZERO,
  URL_SHORTENER,
  RATE_LIMITER,
  NOTIFICATION_SYSTEM,
  NEWS_FEED,
  CHAT_APP,
  VIDEO_STREAMING,
  PAYMENT_SYSTEM,
  MESSAGE_QUEUE,
  HOTEL_RESERVATION,
  ...AI_QUESTIONS,
  ...PRODUCT_QUESTIONS,
];

export function questionById(id: string | null | undefined): Question | undefined {
  return id ? QUESTIONS.find((q) => q.id === id) : undefined;
}

/** The question after this one in course order, or undefined after the last. */
export function questionAfter(id: string): Question | undefined {
  const i = QUESTIONS.findIndex((q) => q.id === id);
  return i >= 0 ? QUESTIONS[i + 1] : undefined;
}
