import { useState } from 'react';
import { Check, Globe } from 'lucide-react';
import { useSettingsNavigation } from '@/routes';
import { StorageNotice, primaryButton, quietButton } from '@/forms';
import { SearchKeyForm, SearchKeySteps } from './SearchKeyForm';
import { useWebSearchSettings } from './web-search-api';

export function SearchSetupCard({ resumable = false }: { resumable?: boolean }) {
  const nav = useSettingsNavigation();
  const query = useWebSearchSettings();
  const [adding, setAdding] = useState(false);
  const data = query.data;
  if (!data) {
    if (query.isPending) return null;
    return (
      <section
        data-search-setup="error"
        aria-label="Web search setup"
        className="mt-1 mb-2 ml-6 flex max-w-[560px] flex-col gap-3 rounded-[14px] border border-border bg-card p-4"
      >
        <p role="alert" className="text-sm text-destructive">
          Couldn’t load web search setup.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryButton} onClick={() => void query.refetch()}>
            Try again
          </button>
          <button type="button" className={quietButton} onClick={() => nav.open('web-search')}>
            Web search settings
          </button>
        </div>
      </section>
    );
  }
  if (data.connected && data.readable !== false) {
    return (
      <div
        data-search-setup="ready"
        className="mt-1 mb-2 ml-6 flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Check aria-hidden className="size-3.5" strokeWidth={2} />
        {resumable
          ? 'Web search is set up. Botroom resumes this request if it is still eligible.'
          : 'Web search is set up. This request does not resume automatically. Ask again to search.'}
      </div>
    );
  }
  return (
    <section
      data-search-setup="needed"
      aria-label="Web search needs a provider"
      className="mt-1 mb-2 ml-6 flex max-w-[560px] flex-col gap-3 rounded-[14px] border border-border bg-card p-4"
    >
      <div className="flex items-center gap-2.5">
        <Globe aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
        <h3 className="text-[15px] font-medium">Web search needs a provider</h3>
      </div>
      <p className="text-sm leading-5 text-muted-foreground">
        Your account has no search provider yet. {data.label} is the default:{' '}
        {data.price.charAt(0).toLowerCase() + data.price.slice(1)}
      </p>
      <SearchKeySteps settings={data} />
      {resumable && (
        <p className="text-sm leading-5 text-muted-foreground">
          After you add the key, Botroom resumes this request once if it is still eligible. You do
          not need to ask again.
        </p>
      )}
      {adding ? (
        <SearchKeyForm
          settings={data}
          onDone={() => setAdding(false)}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primaryButton}
            disabled={!data.storage}
            onClick={() => setAdding(true)}
          >
            Add key
          </button>
          <button type="button" className={quietButton} onClick={() => nav.open('web-search')}>
            Web search settings
          </button>
        </div>
      )}
      <StorageNotice available={data.storage} className="px-0" />
    </section>
  );
}
