import { ExternalLink, Lock } from 'lucide-react';
import type { CredentialRequest } from '@/data';
import { useSettingsNavigation } from '@/routes';
import { fieldClass } from '@/forms';
import {
  autocompleteFor,
  credentialHome,
  howToLink,
  keyedSteps,
  storageLine,
} from './credential-words';

export function HowTo({ howTo }: { howTo: NonNullable<CredentialRequest['howTo']> }) {
  const link = howToLink(howTo.url);
  return (
    <div className="flex flex-col gap-1.5 rounded-[10px] bg-muted/40 px-3 py-2.5 text-sm">
      {link ? (
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="-my-1.5 flex min-h-11 min-w-0 items-center gap-1.5 self-start rounded-md text-foreground/90 underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
        >
          How to get it<span className="min-w-0 truncate text-muted-foreground">· {link.host}</span>
          <ExternalLink
            aria-hidden
            className="size-3 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        </a>
      ) : (
        <span className="text-foreground/90">How to get it</span>
      )}
      {howTo.steps.length > 0 && (
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-muted-foreground marker:text-muted-foreground/70">
          {keyedSteps(howTo.steps).map(({ key, step }) => (
            <li key={key} className="break-words">
              {step}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function CredentialFields({
  formId,
  fields,
  values,
  oneTime = false,
  onChange,
}: {
  formId: string;
  fields: CredentialRequest['fields'];
  values: Record<string, string>;
  oneTime?: boolean;
  onChange: (name: string, value: string) => void;
}) {
  return (
    <div className="mt-1 flex flex-col gap-2.5">
      {fields.map((field, index) => (
        <div key={field.name} className="flex flex-col gap-1">
          <label htmlFor={`${formId}-${field.name}`} className="text-sm text-foreground/90">
            {field.label}
          </label>
          <input
            id={`${formId}-${field.name}`}
            name={field.secret ? 'password' : field.name}
            type={field.secret ? 'password' : 'text'}
            autoComplete={autocompleteFor(field, oneTime)}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={8192}
            value={values[field.name] ?? ''}
            autoFocus={index === 0}
            aria-describedby={field.hint ? `${formId}-${field.name}-hint` : undefined}
            data-credential-field={field.name}
            onChange={(event) => onChange(field.name, event.target.value)}
            className={fieldClass}
          />
          {field.hint && (
            <p
              id={`${formId}-${field.name}-hint`}
              className="break-words text-xs text-muted-foreground"
            >
              Format hint: {field.hint}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

export function StorageNote({ request, botName }: { request: CredentialRequest; botName: string }) {
  const settings = useSettingsNavigation();
  const storage = storageLine(request, botName);
  const home = credentialHome(request.name);
  return (
    <p className="flex items-start gap-1.5 text-xs">
      <Lock aria-hidden className="mt-0.5 size-3 shrink-0" strokeWidth={1.75} />
      <span>
        {storage.stored}
        {storage.stays && (
          <>
            {' Stays until you remove it in '}
            <button
              type="button"
              onClick={() => settings.open(home)}
              className="underline underline-offset-4 hover:text-foreground"
            >
              {home === 'job-search' ? 'Job search' : 'Secrets'}
            </button>
            .
          </>
        )}
      </span>
    </p>
  );
}
