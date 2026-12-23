import { viewerIsOwner } from '@/data';
import type { WorkspaceState } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { newBotModel, ownModelNote } from './create-bot';
import { Button } from '@/components/ui/button';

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
  if (ownModel && preferred)
    return <p className={`text-sm text-muted-foreground ${text}`}>{ownModelNote(preferred)}</p>;
  if (!noModels) return null;
  if (!defaultGone)
    return (
      <p role="status" className={`text-sm text-muted-foreground ${text}`}>
        Connect a model provider first.{' '}
        <Button variant="link" className="font-normal text-foreground" onClick={openModels}>
          Open Settings → Models
        </Button>{' '}
        to sign in to ChatGPT, add an OpenRouter key, or connect Ollama or another provider.
      </p>
    );
  if (owner)
    return (
      <p role="alert" className={`text-sm text-destructive ${text}`}>
        The default model for new bots isn’t available.{' '}
        <Button variant="link" className="font-normal" onClick={openModels}>
          Choose another in Settings → Models
        </Button>
        .
      </p>
    );
  return (
    <p role="alert" className={`text-sm text-destructive ${text}`}>
      {`The default model for new bots isn’t available. Ask the workspace owner to choose another, ${OWN_MODELS}`}{' '}
      <Button variant="link" className="font-normal" onClick={openModels}>
        Open Models settings
      </Button>
    </p>
  );
}
