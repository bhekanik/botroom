import { useState, type ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Plus, X } from 'lucide-react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Face } from '@/workspace-context';
import { useWorkspace } from '@/workspace-context';
import { useWorkspaceLayout } from '@/workspace-context';
import { usePanelFocus } from '@/shortcuts';
import { PANEL_DEFAULT } from '@/routes';
import { IconTip, useToast } from '@/components';
import { errorMessage, groupActions, type Group } from '@/data';
import { Initials, otherPeople, rosterBots } from '@/sharing';
import { GroupFaces, useGroupTitle } from './GroupFaces';
import { ConfirmGroupAction, type GroupConfirm } from './ConfirmGroupAction';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';

export function GroupPanelSlot({
  groupId,
  closing = false,
}: {
  groupId: string;
  closing?: boolean;
}) {
  const { state, panelSheet } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const open = search.panel === 'group';
  const close = () => {
    void navigate({ to: '.', search: (prev) => ({ ...prev, panel: undefined }) });
  };
  const group = state.groups.find((g) => g.id === groupId);
  if (!group) return null;
  if (panelSheet) {
    return (
      <Sheet
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="gap-0 rounded-t-[18px] bg-background p-0 data-[side=bottom]:h-[90dvh]"
        >
          <GroupPanelBody group={group} onClose={close} sheet />
        </SheetContent>
      </Sheet>
    );
  }
  if (!open && !closing) return null;
  return <DesktopGroupPanel group={group} onClose={close} />;
}

function DesktopGroupPanel({ group, onClose }: { group: Group; onClose: () => void }) {
  const panel = usePanelFocus(onClose, '[data-panel-close]');
  const width = useWorkspaceLayout({ panelOpen: true, panelWidth: PANEL_DEFAULT }).panelWidth;
  return (
    <aside
      ref={panel}
      aria-label="Group"
      style={{ width }}
      className="relative flex h-full shrink-0 flex-col border-l border-border bg-background"
    >
      <GroupPanelBody group={group} onClose={onClose} />
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-border px-5 py-4">
      <h3 className="pb-2 text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function GroupPanelBody({
  group,
  onClose,
  sheet,
}: {
  group: Group;
  onClose: () => void;
  sheet?: boolean;
}) {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const navigate = useNavigate();
  const title = useGroupTitle(group);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirmProblem, setConfirmProblem] = useState('');
  const [ask, setAsk] = useState<GroupConfirm | null>(null);
  const [kept, setKept] = useState<boolean | null>(null);
  const persistent = kept ?? group.persistent;
  const botName = (id: string) => state.bots.find((bot) => bot.id === id)?.name ?? 'A bot';
  const members = new Set(group.bots);
  const addable = rosterBots(state).filter((bot) => !members.has(bot.id));
  const memberPeople = new Set(group.people.map((person) => person.key));
  const addablePeople = group.mine
    ? otherPeople(state).filter((person) => !memberPeople.has(person.key))
    : [];
  const act = async (work: () => Promise<unknown>, done?: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setProblem('');
    try {
      await work();
      await refresh();
      if (done) toast.show(done);
      return true;
    } catch (error) {
      setProblem(errorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const actConfirmed = async (work: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(true);
    setConfirmProblem('');
    try {
      await work();
      setAsk(null);
      await refresh();
      if (done) toast.show(done);
    } catch (error) {
      setConfirmProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const Title = sheet ? SheetTitle : 'h2';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center justify-end px-3">
        <IconTip label="Close panel" side="bottom">
          <Button
            onClick={onClose}
            aria-label="Close group panel"
            data-panel-close=""
            variant="ghost"
            size="icon-lg"
            className="rounded-full max-sm:size-11 pointer-coarse:size-11"
          >
            <X className="size-4" strokeWidth={1.75} />
          </Button>
        </IconTip>
      </div>
      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col items-center gap-2 px-5 pb-5">
          <GroupFaces bots={group.bots} size={72} />
          <Title className="pt-1 text-lg font-semibold text-foreground">{title}</Title>
          <p className="text-sm text-muted-foreground">
            {group.people.length} {group.people.length === 1 ? 'person' : 'people'} ·{' '}
            {group.bots.length} {group.bots.length === 1 ? 'bot' : 'bots'}
          </p>
        </div>
        <Section title="People">
          {group.people.map((person) => (
            <div key={person.key} className="flex h-11 items-center gap-3">
              <Initials name={person.name ?? '?'} size={28} />
              <span className="min-w-0 flex-1 truncate text-base text-foreground">
                {person.name ?? 'Someone'}
              </span>
              {person.you ? (
                <span className="text-sm text-muted-foreground">
                  You{group.mine ? ' · Owner' : ''}
                </span>
              ) : (
                group.mine && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setConfirmProblem('');
                      setAsk({ kind: 'person', key: person.key, name: person.name ?? 'Someone' });
                    }}
                    variant="ghost"
                    size="sm"
                  >
                    Remove
                  </Button>
                )
              )}
            </div>
          ))}
          {addablePeople.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button disabled={busy} variant="quiet" className="h-9 w-full gap-3 text-left">
                    <span aria-hidden className="flex size-7 items-center justify-center">
                      <Plus className="size-4" strokeWidth={1.75} />
                    </span>
                    Add a person
                  </Button>
                }
              />
              <DropdownMenuContent align="start" className="w-64 p-1.5">
                {addablePeople.map((person) => (
                  <DropdownMenuItem
                    key={person.key}
                    onClick={() =>
                      void act(
                        () => groupActions.member(group.id, { person: person.key }, true),
                        `Added ${person.name}`,
                      )
                    }
                  >
                    <Initials name={person.name} size={22} />
                    {person.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </Section>
        <Section title="Bots">
          {group.bots.map((id) => (
            <div key={id} className="flex h-11 items-center gap-3">
              <Face botId={id} size={28} decorative />
              <span className="min-w-0 flex-1 truncate text-base text-foreground">
                {botName(id)}
              </span>
              {group.bots.length > 1 && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setConfirmProblem('');
                    setAsk({ kind: 'bot', id, name: botName(id) });
                  }}
                  variant="ghost"
                  size="sm"
                >
                  Remove
                </Button>
              )}
            </div>
          ))}
          {addable.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button disabled={busy} variant="quiet" className="h-9 w-full gap-3 text-left">
                    <span aria-hidden className="flex size-7 items-center justify-center">
                      <Plus className="size-4" strokeWidth={1.75} />
                    </span>
                    Add a bot
                  </Button>
                }
              />
              <DropdownMenuContent align="start" className="w-64 p-1.5">
                {addable.map((bot) => (
                  <DropdownMenuItem
                    key={bot.id}
                    onClick={() =>
                      void act(
                        () => groupActions.member(group.id, { botId: bot.id }, true),
                        `Added ${bot.name}`,
                      )
                    }
                  >
                    <Face botId={bot.id} size={22} decorative />
                    {bot.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </Section>
        <Section title="Keeping">
          <div className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-base text-foreground">Keep this group</span>
              <span className="text-sm text-muted-foreground">
                Off: tidied after 3 quiet days, or a day after its work is done. What mattered goes
                into the bots’ memory first, and a tidied group can be restored.
              </span>
            </div>
            <Switch
              checked={persistent}
              disabled={busy}
              aria-label="Keep this group"
              onCheckedChange={(value) => {
                setKept(value);
                void act(
                  () => groupActions.settings(group.id, { persistent: value }),
                  value ? 'This group is kept' : 'This group can be tidied',
                ).then(() => setKept(null));
              }}
            />
          </div>
        </Section>
        <Section title="Runs and costs">
          <p className="text-sm text-muted-foreground">
            Whoever asks a bot pays for that run, and any work runs on their own computers.
          </p>
        </Section>
        {problem && <FieldError className="px-5 pb-3">{problem}</FieldError>}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-border px-5 py-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        <Button
          disabled={busy}
          onClick={() => {
            setConfirmProblem('');
            setAsk({ kind: 'leave' });
          }}
          variant="outline"
          size="lg"
          className="flex-1"
        >
          Leave group
        </Button>
      </div>
      <ConfirmGroupAction
        ask={ask}
        group={title}
        owner={group.mine}
        alone={group.people.length <= 1}
        busy={busy}
        problem={confirmProblem}
        onCancel={() => {
          setConfirmProblem('');
          setAsk(null);
        }}
        onConfirm={(confirmed) => {
          if (confirmed.kind === 'person')
            void actConfirmed(
              () => groupActions.member(group.id, { person: confirmed.key }, false),
              `Removed ${confirmed.name}`,
            );
          else if (confirmed.kind === 'bot')
            void actConfirmed(
              () => groupActions.member(group.id, { botId: confirmed.id }, false),
              `Removed ${confirmed.name}`,
            );
          else
            void actConfirmed(async () => {
              await groupActions.leave(group.id);
              void navigate({ to: '/' });
            }, 'You left the group');
        }}
      />
    </div>
  );
}
