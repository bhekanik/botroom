import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  changeSkill,
  errorMessage,
  setMySkillScope,
  skillsDiagnostics,
  newSkillActionId as newActionId,
  onForBot,
  userSkillsKey,
  userSkillsQuery,
  type Bot,
  type UserSkillSummary,
} from '@/data';
import type { Skills, UserSkillList } from '../../../../contracts/generated/api-types.generated.ts';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/components';
import { Disclosure, Mono, PanelSheet, Problem } from '@/forms';
import { Confirm } from '../Confirm';
import { Empty, LoadFailed, TextAction } from '../rows';
import { useBusyAction as useAction } from '@/forms';
import { useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { skillsQuery } from './skills-query';
import {
  SkillRow,
  type CatalogSkill as Skill,
  type SkillChange as Change,
  type SkillChoice,
} from './SkillRow';
import { useOnEntry } from './use-on-entry';

function useFence(openBot: string | null, updatedAt: number, onOpened: () => void) {
  const [fencedAt, setFencedAt] = useState<number | null>(null);
  useOnEntry(openBot, () => {
    setFencedAt(null);
    onOpened();
  });
  if (fencedAt !== null && updatedAt > fencedAt) setFencedAt(null);
  return {
    fenced: fencedAt !== null,
    fence: () => setFencedAt(updatedAt),
    clearFence: () => setFencedAt(null),
  };
}

function SkillsRevertControl({
  botName,
  data,
  disabled,
  onRevert,
}: {
  botName: string;
  data: Skills;
  disabled: boolean;
  onRevert: (skill: Skill, auditId: number) => Promise<boolean>;
}) {
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const latest = data.audit[0];
  const firstSkill = data.skills[0];
  if (!latest || !firstSkill) return null;
  return (
    <>
      <div className="flex justify-end">
        <TextAction disabled={disabled} onClick={() => setConfirming(true)}>
          Revert the latest change
        </TextAction>
      </div>
      <Confirm
        open={confirming}
        onOpenChange={setConfirming}
        title="Revert the latest skill change?"
        confirmLabel="Revert change"
        description={`This undoes the latest skill change for ${botName}.`}
        onConfirm={async () => {
          const ok = await onRevert(firstSkill, latest.id);
          if (ok) toast.show('Reverted the latest skill change');
        }}
      />
    </>
  );
}

export function SkillsSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { chatId } = useWorkspace();
  const query = useQuery({ ...skillsQuery(bot.id, chatId), enabled: open });
  const client = useQueryClient();
  const action = useAction();
  const [choice, setChoice] = useState<(SkillChoice & { botId: string }) | null>(null);
  const [lastKind, setLastKind] = useState<'text' | 'other'>('other');
  const { fenced, fence, clearFence } = useFence(open ? bot.id : null, query.dataUpdatedAt, () =>
    action.setProblem(''),
  );

  const change = async (skill: Skill, data: Skills, body: Change) => {
    if (fenced) return false;
    setLastKind('text' in body ? 'text' : 'other');
    const ok = await action.run(async () => {
      fence();
      const next =
        'enabled' in body ? { botId: bot.id, id: skill.id, enabled: body.enabled } : null;
      if (next) setChoice(next);
      const filters = { queryKey: ['skills', bot.id] };
      try {
        const saved = await changeSkill({
          botId: bot.id,
          id: skill.id,
          expectedRevision: data.revision,
          expectedGlobalRevision: data.globalRevision,
          ...body,
        });
        if (next) {
          await client.cancelQueries(filters);
          client.setQueriesData<Skills>(filters, (current) =>
            current &&
            current.revision <= saved.revision &&
            current.globalRevision <= saved.globalRevision
              ? { ...current, ...saved, runs: current.runs }
              : current,
          );
          setChoice(null);
          clearFence();
        }
        return true;
      } catch (error) {
        if (!next) throw error;
        setChoice({ ...next, error: errorMessage(error) });
        clearFence();
        return false;
      } finally {
        await client.invalidateQueries(filters);
      }
    });
    return !!ok;
  };
  const data = query.data;
  return (
    <PanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Skills"
      wide
      description={`Guidance ${bot.name} can load. Overrides here apply to ${bot.name} only; untrusted text can't add scripts, hooks or permissions.`}
    >
      <div className="flex flex-col gap-3">
        {query.isPending && (
          <p className="text-sm text-muted-foreground" aria-busy="true">
            Loading skills…
          </p>
        )}
        {query.isError && (
          <LoadFailed onRetry={() => void query.refetch()} retrying={query.isFetching}>
            {fenced
              ? 'Couldn’t load the latest skills, so changes wait until they do.'
              : 'Couldn’t load skills.'}{' '}
            {query.error.message}
          </LoadFailed>
        )}
        <YourSkills key={bot.id} bot={bot} open={open} onClose={() => onOpenChange(false)} />
        {data && (
          <h3 className="mt-2 px-1 text-sm font-medium text-muted-foreground">Built-in skills</h3>
        )}
        {data && !data.skills.length && <Empty>No skills in the catalog.</Empty>}
        {data &&
          data.skills.map((skill) => (
            <SkillRow
              key={skill.id}
              skill={skill}
              busy={action.busy || fenced}
              choice={choice?.botId === bot.id && choice.id === skill.id ? choice : null}
              onChange={(body) => change(skill, data, body)}
            />
          ))}
        <Problem>
          {action.problem &&
            (lastKind === 'text'
              ? `${action.problem} Your unsaved text stays here.`
              : action.problem)}
        </Problem>
        {data && (
          <SkillsRevertControl
            botName={bot.name}
            data={data}
            disabled={action.busy || fenced}
            onRevert={(skill, auditId) => change(skill, data, { revert: auditId })}
          />
        )}
        {data && (
          <Disclosure summary="App guide, recent runs and audit">
            <Mono>{skillsDiagnostics(data)}</Mono>
          </Disclosure>
        )}
      </div>
    </PanelSheet>
  );
}

function YourSkills({ bot, open, onClose }: { bot: Bot; open: boolean; onClose: () => void }) {
  const query = useQuery({ ...userSkillsQuery, enabled: open });
  const client = useQueryClient();
  const settings = useSettingsNavigation();
  const openSkillsSettings = () => {
    onClose();
    settings.open('skills');
  };
  const action = useAction();
  const [choice, setChoice] = useState<
    (SkillChoice & { revision: number; actionId: string }) | null
  >(null);
  const skills = (query.data?.skills ?? []).filter((s) => s.state !== 'archived');
  const toggle = (skill: UserSkillSummary, enabled: boolean, actionId = newActionId()) =>
    void action.run(async () => {
      const next = { id: skill.id, enabled, revision: skill.revision, actionId };
      setChoice(next);
      try {
        const saved = await setMySkillScope(skill.id, {
          expectedRevision: skill.revision,
          actionId,
          bots: { [bot.id]: enabled === skill.scope.all ? null : enabled },
        });
        await client.cancelQueries({ queryKey: userSkillsKey, exact: true });
        client.setQueryData<UserSkillList>(
          userSkillsKey,
          (current) =>
            current && {
              ...current,
              skills: current.skills.map((entry) =>
                entry.id === saved.id && entry.revision <= saved.revision
                  ? {
                      ...entry,
                      scope: saved.scope,
                      revision: saved.revision,
                      updated: saved.updated,
                    }
                  : entry,
              ),
            },
        );
        setChoice(null);
      } catch (error) {
        setChoice({ ...next, error: errorMessage(error) });
      } finally {
        await client.invalidateQueries({ queryKey: userSkillsKey });
      }
    });
  return (
    <section aria-label="Your skills" className="flex flex-col gap-2">
      <h3 className="px-1 text-sm font-medium text-muted-foreground">Your skills</h3>
      {query.isError && (
        <LoadFailed onRetry={() => void query.refetch()} retrying={query.isFetching}>
          Couldn’t load your skills. {query.error.message}
        </LoadFailed>
      )}
      {query.isPending && (
        <p className="text-sm text-muted-foreground" aria-busy="true">
          Loading your skills…
        </p>
      )}
      {query.isSuccess && !skills.length && (
        <p className="rounded-[14px] bg-card px-3.5 py-3 text-sm text-muted-foreground">
          You haven’t added a skill yet.{' '}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={openSkillsSettings}
          >
            Write or import one in Settings
          </button>
          .
        </p>
      )}
      {skills.map((skill) => {
        const selected = choice?.id === skill.id ? choice : null;
        const pending = selected !== null && !selected.error;
        const on =
          skill.state === 'active' && (pending ? selected.enabled : onForBot(skill.scope, bot.id));
        const busy = action.busy || skill.state !== 'active';
        return (
          <div key={skill.id} className="rounded-[14px] bg-card">
            <div className="flex min-h-11 items-center gap-3 px-3.5 py-2.5">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-base">{skill.name}</span>
                <span className="truncate text-sm text-muted-foreground">
                  {skill.state === 'active' ? (
                    `Yours · v${skill.version}`
                  ) : (
                    <>
                      Yours ·{' '}
                      <button
                        type="button"
                        onClick={openSkillsSettings}
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        switched off in Settings
                      </button>
                    </>
                  )}
                </span>
              </span>
              <Switch
                checked={on}
                disabled={busy || query.isError}
                aria-busy={pending}
                onCheckedChange={(next) => toggle(skill, next)}
                aria-label={`${on ? 'Turn off' : 'Turn on'} ${skill.name} for ${bot.name}`}
              />
            </div>
            {selected?.error && (
              <div className="flex items-center gap-2 px-3.5 pb-2.5">
                <Problem>{selected.error}</Problem>
                <TextAction
                  disabled={busy}
                  onClick={() =>
                    toggle(
                      skill,
                      selected.enabled,
                      skill.revision === selected.revision ? selected.actionId : undefined,
                    )
                  }
                >
                  Try again
                </TextAction>
              </div>
            )}
          </div>
        );
      })}
      {skills.length > 0 && (
        <p className="px-1 text-sm text-muted-foreground">
          Only you load these. Other people on this bot never do.
        </p>
      )}
    </section>
  );
}
