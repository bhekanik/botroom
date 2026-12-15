import { Check, Users, X } from 'lucide-react';
import { cn } from '@/lib';
import { Face, useWorkspace } from '@/workspace-context';
import { Initials, InviteSomeoneButton, ownsBot } from '@/sharing';
import type { NewGroupState } from './use-new-group';

export function ChosenMembers({
  chosenPeople,
  chosenBots,
  personName,
  botName,
  togglePerson,
  toggleBot,
}: NewGroupState) {
  return (
    <div
      className="flex min-h-12 flex-wrap items-center gap-2 rounded-[14px] border border-border bg-card px-3 py-2"
      aria-label="To"
      role="group"
    >
      <span className="text-sm text-muted-foreground">To</span>
      {chosenPeople.map((key) => (
        <span
          key={key}
          className="flex h-7 items-center gap-1.5 rounded-full bg-accent pr-1 pl-1 text-sm"
        >
          <Initials name={personName(key)} size={20} />
          <span className="font-medium">{personName(key)}</span>
          <button
            type="button"
            aria-label={`Remove ${personName(key)}`}
            onClick={() => togglePerson(key)}
            className="flex size-5 items-center justify-center rounded-full text-muted-foreground"
          >
            <X className="size-3" strokeWidth={2} />
          </button>
        </span>
      ))}
      {chosenBots.map((id) => (
        <span
          key={id}
          className="flex h-7 items-center gap-1.5 rounded-full bg-accent pr-1 pl-1 text-sm"
        >
          <Face botId={id} size={20} decorative />
          <span className="font-medium">{botName(id)}</span>
          <button
            type="button"
            aria-label={`Remove ${botName(id) ?? 'bot'}`}
            onClick={() => toggleBot(id)}
            className="flex size-5 items-center justify-center rounded-full text-muted-foreground"
          >
            <X className="size-3" strokeWidth={2} />
          </button>
        </span>
      ))}
      {!chosenPeople.length && !chosenBots.length && (
        <span className="text-sm text-muted-foreground">Choose people and bots below</span>
      )}
    </div>
  );
}

export function MemberPicker({
  people,
  bots,
  chosenPeople,
  chosenBots,
  togglePerson,
  toggleBot,
}: NewGroupState) {
  const { state } = useWorkspace();
  const pickedPeople = new Set(chosenPeople);
  const pickedBots = new Set(chosenBots);
  return (
    <div className="rounded-[14px] border border-border bg-card p-1.5">
      <h2 className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground">People</h2>
      {people.length === 0 && (
        <div className="flex flex-col items-start gap-2.5 px-2.5 pb-2.5">
          <p className="text-sm text-muted-foreground">
            Invite someone first. Groups need at least one other person.
          </p>
          <InviteSomeoneButton className="h-8" />
        </div>
      )}
      {people.map((person) => (
        <button
          key={person.key}
          type="button"
          aria-pressed={pickedPeople.has(person.key)}
          onClick={() => togglePerson(person.key)}
          className={cn(
            'flex h-11 w-full items-center gap-3 rounded-[10px] px-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/60',
            pickedPeople.has(person.key) && 'bg-accent',
          )}
        >
          <Initials name={person.name} size={28} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-base text-foreground">{person.name}</span>
            {person.email && (
              <span className="truncate text-xs text-muted-foreground">{person.email}</span>
            )}
          </span>
          {pickedPeople.has(person.key) && <Check aria-hidden className="size-4" strokeWidth={2} />}
        </button>
      ))}
      <h2 className="px-2.5 pt-3 pb-1 text-xs font-medium text-muted-foreground">Bots</h2>
      {bots.map((b) => (
        <button
          key={b.id}
          type="button"
          aria-pressed={pickedBots.has(b.id)}
          onClick={() => toggleBot(b.id)}
          className={cn(
            'flex h-11 w-full items-center gap-3 rounded-[10px] px-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/60',
            pickedBots.has(b.id) && 'bg-accent',
          )}
        >
          <Face botId={b.id} size={28} decorative />
          <span className="min-w-0 flex-1 truncate text-base text-foreground">{b.name}</span>
          {!ownsBot(state, b) && (
            <span className="text-xs text-muted-foreground">Shared with you</span>
          )}
          {pickedBots.has(b.id) && <Check aria-hidden className="size-4" strokeWidth={2} />}
        </button>
      ))}
    </div>
  );
}

export function SharingNote({ chosenPeople, newlySharedBots, personName, botName }: NewGroupState) {
  if (!newlySharedBots.length || !chosenPeople.length) return null;
  return (
    <p className="flex gap-2.5 rounded-[10px] bg-accent/60 px-3.5 py-2.5 text-sm text-muted-foreground">
      <Users aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
      <span>
        {chosenPeople.map(personName).join(' and ')} will be able to talk to{' '}
        {newlySharedBots.map(botName).join(' and ')} in this group.{' '}
        {newlySharedBots.length === 1 ? 'It' : 'They'} won’t use anything from your private chats.
      </span>
    </p>
  );
}
