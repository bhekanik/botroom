import { useId, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib';
import {
  addCustomModel,
  refreshCustomProvider,
  removeCustomProvider,
  setCustomFilter,
} from '@/data';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { filterSentence, filterText, type CustomProvider } from './custom-providers-data';
import { UsingHouseholdKey } from '@/forms';
import {
  Disclosure,
  Row,
  StatusDot,
  destructiveButton,
  fieldClass,
  primaryButton,
  quietButton,
} from '@/forms';
import { type Action, type Reload, FILTER_HELP } from './custom-provider-reload';
export { type Preset, useCustomReload } from './custom-provider-reload';
export { AddProviderForm } from './AddCustomProviderForm';

export function CustomProviderRows({
  provider,
  action,
  reload,
}: {
  provider: CustomProvider;
  action: Action;
  reload: Reload;
}) {
  const [removing, setRemoving] = useState(false);
  const [editingFilter, setEditingFilter] = useState(false);
  const busy = !!action.pending;
  const call = (key: string, send: () => Promise<unknown>) =>
    action.run(key, async () => {
      await send();
      await reload();
    });
  const enabled = provider.models.filter((model) => model.enabled).length;
  if (!provider.mine) {
    return (
      <>
        <Row
          label={
            <span className="flex items-center gap-2">
              <StatusDot tone="online" />
              {provider.name}
            </span>
          }
          help={`${enabled} models in pickers`}
        />
        <UsingHouseholdKey what={provider.name} />
      </>
    );
  }
  const testing = action.pending === `refresh:${provider.id}`;
  return (
    <>
      <Row
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone="online" />
            {provider.name}
          </span>
        }
        help={
          <span className="wrap-anywhere">
            {provider.baseUrl}
            {provider.reachVia ? ` through ${provider.reachVia}` : ''} · {provider.models.length}{' '}
            models
          </span>
        }
      >
        <button
          type="button"
          className={quietButton}
          disabled={busy}
          onClick={() =>
            void call(`refresh:${provider.id}`, () => refreshCustomProvider(provider.id))
          }
        >
          <RefreshCw
            aria-hidden
            className={cn('size-3.5', testing && 'animate-spin')}
            strokeWidth={1.75}
          />
          {testing ? 'Testing…' : 'Test connection'}
        </button>
        <button
          type="button"
          className={destructiveButton}
          disabled={busy}
          onClick={() => setRemoving(true)}
        >
          Remove
        </button>
      </Row>
      {!provider.keyless && (
        <Row
          label="API key"
          help={
            provider.key
              ? provider.key.readable
                ? `Saved, ending ${provider.key.last4}.`
                : 'Saved but unreadable. Remove the provider and add it again.'
              : 'None saved.'
          }
        />
      )}
      <div className="px-4 py-2.5">
        <Disclosure summary="Advanced">
          <div className="-mx-4 flex flex-col divide-y divide-border/70">
            <Row label="Model filter" help={filterSentence(provider.filter)}>
              {!editingFilter && (
                <button
                  type="button"
                  className={quietButton}
                  disabled={busy}
                  onClick={() => setEditingFilter(true)}
                >
                  Change
                </button>
              )}
            </Row>
            {editingFilter && (
              <FilterForm
                provider={provider}
                action={action}
                onSave={(filter) =>
                  call(`filter:${provider.id}`, () => setCustomFilter(provider.id, filter)).then(
                    (saved) => {
                      if (saved) setEditingFilter(false);
                    },
                  )
                }
                onCancel={() => setEditingFilter(false)}
              />
            )}
            <AddModel provider={provider} action={action} reload={reload} />
          </div>
        </Disclosure>
      </div>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {provider.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {provider.keyless
                ? 'Bots and chats set to its models stop working for you, and for anyone using it through the household. Nothing switches to another model.'
                : 'The saved key is deleted. Bots and chats set to its models stop working for you, and for anyone using it through the household. Nothing switches to another model.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setRemoving(false);
                void call(`remove:${provider.id}`, () => removeCustomProvider(provider.id));
              }}
            >
              Remove provider
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function FilterForm({
  provider,
  action,
  onSave,
  onCancel,
}: {
  provider: CustomProvider;
  action: Action;
  onSave: (filter: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(() => filterText(provider.filter));
  const fieldId = useId(),
    helpId = useId();
  return (
    <form
      className="flex flex-col gap-2 px-4 py-3"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSave(value);
      }}
    >
      <label htmlFor={fieldId} className="text-sm text-muted-foreground">
        Model filter
      </label>
      <input
        id={fieldId}
        autoComplete="off"
        spellCheck={false}
        maxLength={2000}
        value={value}
        aria-describedby={helpId}
        onChange={(event) => setValue(event.target.value)}
        className={cn(fieldClass, 'font-mono text-sm')}
      />
      <p id={helpId} className="text-sm text-muted-foreground">
        {FILTER_HELP}
      </p>
      <div className="flex gap-2">
        <button type="submit" className={cn(primaryButton, 'h-9')} disabled={!!action.pending}>
          Save filter
        </button>
        <button type="button" className={cn(quietButton, 'h-9')} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function AddModel({
  provider,
  action,
  reload,
}: {
  provider: CustomProvider;
  action: Action;
  reload: Reload;
}) {
  const [model, setModel] = useState('');
  const fieldId = useId();
  const add = (event: FormEvent) => {
    event.preventDefault();
    void action.run(`add:${provider.id}`, async () => {
      await addCustomModel(provider.id, model.trim());
      setModel('');
      await reload();
    });
  };
  return (
    <form onSubmit={add} className="flex items-end gap-2 px-4 py-3">
      <div className="flex flex-1 flex-col gap-1.5">
        <label htmlFor={fieldId} className="text-sm text-muted-foreground">
          Add a model by hand
        </label>
        <input
          id={fieldId}
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          value={model}
          onChange={(event) => setModel(event.target.value)}
          className={cn(fieldClass, 'font-mono text-sm')}
        />
      </div>
      <button
        type="submit"
        className={cn(quietButton, 'h-9')}
        disabled={!!action.pending || !model.trim()}
      >
        Add
      </button>
    </form>
  );
}
