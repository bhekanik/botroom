export type SpeechKind = 'tts' | 'stt' | 'call';
export type FieldOption = { value: string; label: string };
export type ProviderField = {
  name: string;
  label: string;
  type: 'select' | 'text' | 'url' | 'ip';
  options?: FieldOption[];
  default?: string;
  pattern?: string;
  help?: string;
  required?: boolean;
};
type SpecBase = {
  id: string;
  kind: SpeechKind;
  label: string;
  credentialLabel?: string;
  optionalCredential?: boolean;
  price: string;
  privacy: { status: string; note: string };
  setup: { steps: string[]; cost: string; keysUrl?: string; linkLabel?: string };
  fields: ProviderField[];
  tokenHelp?: string;
  caveat?: string;
  deprecation?: string;
  languages?: string;
};
export type ProviderSpec =
  | (SpecBase & { builtIn: true; credential: null; selfHosted?: undefined })
  | (SpecBase & { builtIn?: undefined; credential: string; selfHosted?: true });
export type ProviderConfig = Record<string, string>;
type SttRate = { perSecond: number; minSeconds: number; perChar?: undefined };
type TtsRate = {
  perChar: number | Readonly<Record<string, number>>;
  perSecond?: undefined;
  minSeconds?: undefined;
};
export type SpeechRate = SttRate | TtsRate;
