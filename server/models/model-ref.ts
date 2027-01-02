import type {
  Api,
  AssistantMessage,
  AssistantMessageEventStream,
  Context,
  Model,
  SimpleStreamOptions,
} from '@earendil-works/pi-ai';

export type Milliseconds = number;
export type ModelRef = { provider: string; model: string };
export type ModelChoiceRef = { provider: string; id: string };
export type InputKind = 'text' | 'image';
export type PiModel = Model<Api>;
export type ModelResponse = AssistantMessage;
export type ModelCallOptions = SimpleStreamOptions & {
  costKind?: string;
  assertCurrent?: () => void;
  neverSent?: () => void;
};
export type ModelSet = {
  getModel(provider: string, id: string | null | undefined): PiModel | undefined;
  streamSimple(
    model: PiModel,
    context: Context,
    options?: ModelCallOptions,
  ): AssistantMessageEventStream;
};
