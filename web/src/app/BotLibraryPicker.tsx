import { useState } from 'react';
import { Check, Plug, X } from 'lucide-react';
import { cn } from '@/lib';
import { BotFace } from '@/faces';
import {
  BOT_LIBRARY_CATEGORIES,
  availableBotTemplates,
  formatConnectionSuggestion,
  type BotTemplate,
  type BotTemplateCategory,
} from '../../../contracts/display/bot-library';
import type { InferredBotProfile } from '../../../contracts/display/bot-inference';

function LibraryCard({
  template,
  selected,
  disabled,
  onSelect,
}: {
  template: BotTemplate;
  selected: boolean;
  disabled: boolean;
  onSelect: (template: BotTemplate) => void;
}) {
  const preview = template.starterPrompts[0]?.label;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onSelect(template)}
      className={cn(
        'flex items-start gap-2.5 rounded-[12px] border p-2.5 text-left transition-colors duration-[120ms] disabled:opacity-50',
        selected
          ? 'border-foreground/40 bg-secondary/75'
          : 'border-border bg-card hover:bg-accent/60',
      )}
    >
      <div className="mt-0.5 shrink-0">
        <BotFace face={template.face} state="idle" size={30} paused label="" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <span className="truncate text-sm font-medium text-foreground">{template.name}</span>
          {selected && (
            <Check aria-hidden className="size-3.5 shrink-0 text-foreground" strokeWidth={2.25} />
          )}
        </div>
        <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">
          {template.tagline}
        </p>
        {preview && (
          <p className="mt-1 truncate text-[11px] text-muted-foreground">Try: {preview}</p>
        )}
      </div>
    </button>
  );
}

export function BotLibraryPicker({
  existingNames,
  selectedId,
  disabled,
  onSelect,
  compact = false,
}: {
  existingNames: readonly string[];
  selectedId: string | null;
  disabled: boolean;
  onSelect: (template: BotTemplate) => void;
  compact?: boolean;
}) {
  const [category, setCategory] = useState<'all' | BotTemplateCategory>('all');
  const { recommended, alreadyAdded } = availableBotTemplates(existingNames);
  const filterByCategory = (items: BotTemplate[]) =>
    category === 'all' ? items : items.filter((item) => item.category === category);
  const visibleRecommended = filterByCategory(recommended);
  const visibleAdded = filterByCategory(alreadyAdded);

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="shrink-0 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Ready-made bots
        </span>
        <div
          className="scroll-quiet flex min-w-0 flex-nowrap gap-1 overflow-x-auto pb-0.5"
          role="group"
          aria-label="Filter ready-made bots by category"
        >
          {BOT_LIBRARY_CATEGORIES.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              onClick={() => setCategory(item.id)}
              className={cn(
                'h-6 shrink-0 rounded-full px-2.5 text-xs whitespace-nowrap transition-colors duration-[120ms] disabled:opacity-50',
                category === item.id
                  ? 'bg-secondary font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div
        className={cn(
          'scroll-quiet overflow-y-auto pr-0.5',
          compact ? 'max-h-[280px]' : 'max-h-[296px] sm:max-h-[320px]',
        )}
      >
        {visibleRecommended.length > 0 && (
          <div
            role="group"
            aria-label="Suggested bots"
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {visibleRecommended.map((template) => (
              <LibraryCard
                key={template.id}
                template={template}
                selected={selectedId === template.id}
                disabled={disabled}
                onSelect={onSelect}
              />
            ))}
          </div>
        )}
        {visibleAdded.length > 0 && (
          <div
            className={cn(visibleRecommended.length > 0 && 'mt-3 border-t border-border/70 pt-2.5')}
          >
            <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
              Already on your team
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Already added bots">
              {visibleAdded.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelect(template)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border/80 bg-muted/35 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  <BotFace face={template.face} state="idle" size={16} paused label="" />
                  <span>{template.name}</span>
                  <span className="text-[10px]">Open</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function LibraryMatchStrip({
  matches,
  activeTemplateId,
  disabled,
  onPickTemplate,
}: {
  matches: readonly BotTemplate[];
  activeTemplateId: string | null;
  disabled: boolean;
  onPickTemplate: (template: BotTemplate) => void;
}) {
  const alternatives = matches.filter((template) => template.id !== activeTemplateId);
  if (!alternatives.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2">
      <span className="text-[11px] font-medium text-muted-foreground">Library match:</span>
      {alternatives.map((template) => (
        <button
          key={template.id}
          type="button"
          disabled={disabled}
          onClick={() => onPickTemplate(template)}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-input bg-background px-2.5 text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          <BotFace face={template.face} state="idle" size={16} paused label="" />
          {template.name}
        </button>
      ))}
    </div>
  );
}

export function InferredRolePanel({
  name,
  inferred,
  matchingTemplates = [],
  selectedFocuses,
  ignored,
  refining = false,
  disabled,
  onToggleFocus,
  onIgnore,
  onRestore,
  onPickTemplate,
}: {
  name: string;
  inferred: InferredBotProfile;
  matchingTemplates?: readonly BotTemplate[];
  selectedFocuses: readonly string[];
  ignored: boolean;
  refining?: boolean;
  disabled: boolean;
  onToggleFocus: (option: string) => void;
  onIgnore: () => void;
  onRestore: () => void;
  onPickTemplate: (template: BotTemplate) => void;
}) {
  const trimmed = name.trim();
  if (!trimmed) return null;

  if (ignored) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border/80 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
        <span>Suggestions ignored. Describe its job below or tell {trimmed} in chat.</span>
        <button
          type="button"
          disabled={disabled}
          onClick={onRestore}
          className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline"
        >
          Show ideas
        </button>
      </div>
    );
  }

  if (inferred.kind === 'vague') {
    return (
      <div className="flex flex-col gap-2.5 rounded-[12px] border border-border bg-muted/30 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">
              What should {trimmed} focus on?
              {refining && (
                <span className="ml-2 font-normal text-muted-foreground">Checking ideas…</span>
              )}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Give {trimmed} a ready-made role below, describe its job, or just create it and tell{' '}
              {trimmed} in chat.
            </p>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={onIgnore}
            aria-label="Ignore suggestions"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
        {inferred.uncoveredTemplates.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested roles">
            {inferred.uncoveredTemplates.map((template) => (
              <button
                key={template.id}
                type="button"
                disabled={disabled}
                onClick={() => onPickTemplate(template)}
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-input bg-background px-2.5 text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-50"
              >
                <BotFace face={template.face} state="idle" size={16} paused label="" />
                {template.name}
              </button>
            ))}
          </div>
        )}
        {inferred.recommendedConnections.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-border/70 pt-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <Plug aria-hidden className="size-3" strokeWidth={2} />
              Optional connections you can add in chat
            </p>
            {inferred.recommendedConnections.slice(0, 2).map((item) => (
              <p key={item.id} className="text-xs leading-snug text-muted-foreground">
                {formatConnectionSuggestion(item)}
              </p>
            ))}
          </div>
        )}
        <LibraryMatchStrip
          matches={matchingTemplates}
          activeTemplateId={null}
          disabled={disabled}
          onPickTemplate={onPickTemplate}
        />
      </div>
    );
  }

  const selectedSet = new Set(selectedFocuses);
  return (
    <div className="flex flex-col gap-2.5 rounded-[12px] border border-border bg-muted/30 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-foreground">{inferred.roleSummary}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Brief ready with {selectedFocuses.length}{' '}
            {selectedFocuses.length === 1 ? 'priority' : 'priorities'}. Toggle any option or ignore.
          </p>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onIgnore}
          className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Ignore
        </button>
      </div>
      {inferred.focusOptions.length > 0 && (
        <div className="grid grid-cols-1 gap-1.5" role="group" aria-label="Suggested focus options">
          {inferred.focusOptions.map((option) => {
            const active = selectedSet.has(option);
            return (
              <button
                key={option}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => onToggleFocus(option)}
                className={cn(
                  'flex items-center gap-2 rounded-[9px] border px-2.5 py-1.5 text-left text-xs transition-colors duration-[120ms] disabled:opacity-50',
                  active
                    ? 'border-foreground/30 bg-secondary/80 text-foreground'
                    : 'border-input bg-background/80 text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded-[5px] border',
                    active
                      ? 'border-foreground/40 bg-foreground text-background'
                      : 'border-muted-foreground/35 bg-transparent',
                  )}
                >
                  {active && <Check className="size-2.5" strokeWidth={3} />}
                </span>
                <span className="leading-snug">{option}</span>
              </button>
            );
          })}
        </div>
      )}
      {inferred.recommendedConnections.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-border/70 pt-2">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <Plug aria-hidden className="size-3" strokeWidth={2} />
            Optional connections you can add in chat
          </p>
          {inferred.recommendedConnections.slice(0, 2).map((item) => (
            <p key={item.id} className="text-xs leading-snug text-muted-foreground">
              {formatConnectionSuggestion(item)}
            </p>
          ))}
        </div>
      )}
      <LibraryMatchStrip
        matches={matchingTemplates}
        activeTemplateId={inferred.templateId}
        disabled={disabled}
        onPickTemplate={onPickTemplate}
      />
    </div>
  );
}
