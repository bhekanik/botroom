import {
  modelSettings,
  isSubscription,
  createBot,
  deskOpen,
  BotSchema,
  type Bot,
  type WorkspaceState,
} from '@/data';
import { seededFace, type FaceSpec } from '@/faces';
import { DEFAULT_PA_TEMPLATE } from '../../../contracts/display/bot-library';

export const previewFace = (name: string): FaceSpec =>
  seededFace(name.trim().toLowerCase() || 'your first bot');

export function newBotModel(state: WorkspaceState) {
  const defaultGone = modelSettings(state)?.jobs.new_bot.unavailable === true;
  const eligible = state.models.filter((m) => m.orchestratorEligible !== false);
  const included = eligible.filter((m) => isSubscription(m) && !m.needsSignIn);
  const chosen = state.preferred;
  if (chosen && modelSettings(state)?.jobs.new_bot.elsewhere === 'route')
    return { defaultGone: false, noModels: false, preferred: chosen, ownModel: true };
  const ownDefault =
    chosen && included.some((m) => m.provider === chosen.provider && m.id === chosen.id)
      ? chosen
      : null;
  const subscription = defaultGone
    ? undefined
    : (ownDefault ?? included.find((m) => m.visible !== false) ?? included[0]);
  const own = eligible.filter((m) => m.payPerUse || m.custom).find((m) => m.visible !== false);
  const preferred = subscription ?? own;
  return {
    defaultGone,
    noModels: !preferred,
    preferred,
    ownModel: !subscription && Boolean(own?.payPerUse),
  };
}

export function ownModelNote(model: { name: string }): string {
  return `It will use ${model.name} with your own key, paid per use.`;
}

export async function createBotWithChat(
  state: WorkspaceState,
  input: {
    name: string;
    instructions: string;
    face: FaceSpec;
    templateId?: string;
    focusOptions?: string[];
    greet?: boolean;
    firstRun?: boolean;
  },
): Promise<{ bot: Bot; chat: { id: string } | null }> {
  const { preferred } = newBotModel(state);
  const bot = BotSchema.parse(
    await createBot({
      name: input.name,
      instructions: input.instructions,
      ...(preferred ? { provider: preferred.provider, model: preferred.id } : {}),
      face: input.face,
      ...(input.templateId ? { templateId: input.templateId } : {}),
      ...(input.focusOptions?.length ? { focusOptions: input.focusOptions } : {}),
      greet: input.greet ?? true,
      ...(input.firstRun ? { firstRun: true } : {}),
    }),
  );
  try {
    const { chatId } = await deskOpen(bot.id);
    return { bot, chat: { id: chatId } };
  } catch {
    return { bot, chat: null };
  }
}

export async function createDefaultPa(
  state: WorkspaceState,
): Promise<{ bot: Bot; chat: { id: string } | null }> {
  return createBotWithChat(state, {
    name: DEFAULT_PA_TEMPLATE.name,
    instructions: DEFAULT_PA_TEMPLATE.instructions,
    face: DEFAULT_PA_TEMPLATE.face,
    templateId: DEFAULT_PA_TEMPLATE.id,
    focusOptions: [...DEFAULT_PA_TEMPLATE.defaultFocuses],
    greet: true,
    firstRun: true,
  });
}
