import { raceWithAbortSignal } from '@earendil-works/pi-ai/utils/abort';
import type { AssistantMessage, Message, Tool } from '@earendil-works/pi-ai';
import type { ModelSet, PiModel } from './model-ref.ts';

export type PreparationCall = {
  model: PiModel;
  systemPrompt: string;
  messages: Message[];
  tools?: Tool[];
  signal: AbortSignal;
};
export type PreparationGenerator = (call: PreparationCall) => Promise<AssistantMessage>;

export function createAcknowledgementGenerator<Scope>(modelsFor: (scope: Scope) => ModelSet) {
  return (scope: Scope): PreparationGenerator => {
    const models = modelsFor(scope);
    return ({ model, systemPrompt, messages, signal }) =>
      raceWithAbortSignal(
        models
          .streamSimple(
            model,
            { systemPrompt, messages },
            { signal, maxTokens: 96, reasoning: 'minimal' },
          )
          .result(),
        signal,
      );
  };
}

export function createUnderstandingGenerator<Scope>(modelsFor: (scope: Scope) => ModelSet) {
  return (scope: Scope): PreparationGenerator => {
    const models = modelsFor(scope);
    return ({ model, systemPrompt, messages, tools, signal }) =>
      raceWithAbortSignal(
        models
          .streamSimple(
            model,
            { systemPrompt, messages, tools },
            { signal, maxTokens: 1800, reasoning: 'medium' },
          )
          .result(),
        signal,
      );
  };
}

export function createNarrationGenerator<Scope>(modelsFor: (scope: Scope) => ModelSet) {
  return (scope: Scope): PreparationGenerator => {
    const models = modelsFor(scope);
    return ({ model, systemPrompt, messages, signal }) =>
      raceWithAbortSignal(
        models
          .streamSimple(
            model,
            { systemPrompt, messages },
            { signal, maxTokens: 1600, reasoning: 'minimal' },
          )
          .result(),
        signal,
      );
  };
}

export function createStatusNarrationGenerator<Scope>(modelsFor: (scope: Scope) => ModelSet) {
  return (scope: Scope): PreparationGenerator => {
    const models = modelsFor(scope);
    return ({ model, systemPrompt, messages, signal }) =>
      raceWithAbortSignal(
        models
          .streamSimple(
            model,
            { systemPrompt, messages },
            { signal, maxTokens: 64, reasoning: 'minimal' },
          )
          .result(),
        signal,
      );
  };
}
