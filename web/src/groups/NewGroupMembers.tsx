import { Check, Users, X } from 'lucide-react';
import { cn } from '@/lib';
import { Face, useWorkspace } from '@/workspace-context';
import { Initials, InviteSomeoneButton, ownsBot } from '@/sharing';
import type { NewGroupState } from './use-new-group';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

export function ChosenMembers({
  chosenPeople,
  chosenBots,
  personName,
  botName,
  togglePerson,
  toggleBot,
}: NewGroupState) {
  return (
    <Card
      size="none"
      className="flex-row min-h-12 flex-wrap items-center gap-2 px-3 py-2"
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
          <Button
            aria-label={`Remove ${personName(key)}`}
            onClick={() => togglePerson(key)}
            variant="ghost"
            size="icon-xs"
            className="size-5 rounded-full"
          >
            <X className="size-3" strokeWidth={2} />
          </Button>
        </span>
      ))}
      {chosenBots.map((id) => (
        <span
          key={id}
          className="flex h-7 items-center gap-1.5 rounded-full bg-accent pr-1 pl-1 text-sm"
        >
          <Face botId={id} size={20} decorative />
          <span className="font-medium">{botName(id)}</span>
          <Button
            aria-label={`Remove ${botName(id) ?? 'bot'}`}
            onClick={() => toggleBot(id)}
            variant="ghost"
            size="icon-xs"
            className="size-5 rounded-full"
          >
            <X className="size-3" strokeWidth={2} />
          </Button>
        </span>
      ))}
      {!chosenPeople.length && !chosenBots.length && (
        <span className="text-sm text-muted-foreground">Choose people and bots below</span>
      )}
    </Card>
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
    <Card size="none" className="block p-1.5">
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
        <Button
          key={person.key}
          aria-pressed={pickedPeople.has(person.key)}
          onClick={() => togglePerson(person.key)}
          variant="row"
          className={cn('h-11 rounded-lg px-2.5', pickedPeople.has(person.key) && 'bg-accent')}
        >
          <Initials name={person.name} size={28} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-base text-foreground">{person.name}</span>
            {person.email && (
              <span className="truncate text-xs text-muted-foreground">{person.email}</span>
            )}
          </span>
          {pickedPeople.has(person.key) && <Check aria-hidden className="size-4" strokeWidth={2} />}
        </Button>
      ))}
      <h2 className="px-2.5 pt-3 pb-1 text-xs font-medium text-muted-foreground">Bots</h2>
      {bots.map((b) => (
        <Button
          key={b.id}
          aria-pressed={pickedBots.has(b.id)}
          onClick={() => toggleBot(b.id)}
          variant="row"
          className={cn('h-11 rounded-lg px-2.5', pickedBots.has(b.id) && 'bg-accent')}
        >
          <Face botId={b.id} size={28} decorative />
          <span className="min-w-0 flex-1 truncate text-base text-foreground">{b.name}</span>
          {!ownsBot(state, b) && (
            <span className="text-xs text-muted-foreground">Shared with you</span>
          )}
          {pickedBots.has(b.id) && <Check aria-hidden className="size-4" strokeWidth={2} />}
        </Button>
      ))}
    </Card>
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
