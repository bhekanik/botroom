import { viewerIsOwner } from '@/data';
import type { WorkspaceState } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { newBotModel, ownModelNote } from './create-bot';

const OWN_MODELS = 'or use your own models: add an OpenRouter key or another provider.';

export function NewBotModelNotice({
  state,
  align = 'start',
  beforeOpen,
}: {
  state: WorkspaceState;
  align?: 'start' | 'center';
  beforeOpen?: () => void;
}) {
  const settings = useSettingsNavigation();
  const { defaultGone, noModels, ownModel, preferred } = newBotModel(state);
  const owner = viewerIsOwner(state);
  const openModels = () => {
    beforeOpen?.();
    settings.open('models');
  };
  const text = align === 'center' ? 'text-center' : '';
  const button = 'underline underline-offset-2';
  if (ownModel && preferred)
    return <p className={`text-sm text-muted-foreground ${text}`}>{ownModelNote(preferred)}</p>;
  if (!noModels) return null;
  if (!defaultGone)
    return (
      <p role="status" className={`text-sm text-muted-foreground ${text}`}>
        Connect a model provider first.{' '}
        <button type="button" className={`${button} text-foreground`} onClick={openModels}>
          Open Settings → Models
        </button>{' '}
        to sign in to ChatGPT, add an OpenRouter key, or connect Ollama or another provider.
      </p>
    );
  if (owner)
    return (
      <p role="alert" className={`text-sm text-destructive ${text}`}>
        The default model for new bots isn’t available.{' '}
        <button type="button" className={button} onClick={openModels}>
          Choose another in Settings → Models
        </button>
        .
      </p>
    );
  return (
    <p role="alert" className={`text-sm text-destructive ${text}`}>
      {`The default model for new bots isn’t available. Ask the workspace owner to choose another, ${OWN_MODELS}`}{' '}
      <button type="button" className={button} onClick={openModels}>
        Open Models settings
      </button>
    </p>
  );
}
