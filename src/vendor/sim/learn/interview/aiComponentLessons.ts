import { INFERENCE_COMPONENT_QUESTIONS } from './aiLessonsInference';
import { RAG_COMPONENT_QUESTIONS } from './aiLessonsRag';
import { RL_COMPONENT_QUESTIONS } from './aiLessonsRl';
import type { Question } from './types';

/**
 * Dedicated per-component lessons for every AI component not already given
 * its own focused lesson in AI_QUESTIONS. Ordered by category:
 * AI Inference -> RAG Pipeline -> AI Training & RL.
 */
export const AI_COMPONENT_QUESTIONS: readonly Question[] = [
  ...INFERENCE_COMPONENT_QUESTIONS,
  ...RAG_COMPONENT_QUESTIONS,
  ...RL_COMPONENT_QUESTIONS,
];
