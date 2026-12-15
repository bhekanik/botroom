import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { TrustRead } from '../../../contracts/generated/api-types.generated.ts';
import {
  viewerIsOwner,
  errorMessage,
  revokeAccessGrant,
  revokeCapability,
  settingsState,
  type SettingsFileGrant as FileGrant,
} from '@/data';
import { ownsBot } from '@/sharing';
import { Face, useWorkspace } from '@/workspace-context';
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
import { TRUST_COPY, actionWords, removeRevokedTrustGrant } from '@/trust';
import { Disclosure, Group, InlineError, Row, destructiveButton, groupAction } from '@/forms';
import { AddCapability } from './AddCapability';

type Capability = TrustRead['capabilities'][number];

const REVOKED_MS = 6000;
const day = (value: number) =>
  new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const dataLabel = (value: string) =>
  value === 'private' ? 'Private' : value === 'public' ? 'Public' : value;

export function SafetyAllowed({
  capabilities,
  loaded,
  onChanged,
}: {
  capabilities: Capability[];
  loaded: boolean;
  onChanged: () => void;
}) {
  const { state, refresh } = useWorkspace();
  const client = useQueryClient();
  const { workers, access, policy } = useMemo(() => settingsState(state), [state]);
  const owner = viewerIsOwner(state);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [confirmCapability, setConfirmCapability] = useState<Capability | null>(null);
  const [revokingFile, setRevokingFile] = useState<FileGrant | null>(null);
  const [revoked, setRevoked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!revoked) return;
    const timer = setTimeout(() => setRevoked(null), REVOKED_MS);
    return () => clearTimeout(timer);
  }, [revoked]);

  const botName = (botId: string) =>
    botId === '*'
      ? 'All my bots'
      : (state.bots.find((bot) => bot.id === botId)?.name ?? 'Unknown bot');
  const canManage = (botId: string) => {
    if (botId === '*') return owner || state.bots.some((bot) => ownsBot(state, bot));
    const bot = state.bots.find((item) => item.id === botId);
    return owner || (!!bot && ownsBot(state, bot));
  };
  const ownerOf = (botId: string) =>
    state.bots.find((bot) => bot.id === botId)?.access?.owner ?? 'the account that added this bot';
  const grantable = state.bots
    .filter((bot) => ownsBot(state, bot))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  const sorted = [...capabilities].sort((a, b) => botName(a.botId).localeCompare(botName(b.botId)));

  const revoke = (capability: Capability) => {
    setRevoking(capability.id);
    setProblem(null);
    setRevoked(null);
    void revokeCapability(capability.id)
      .then(async () => {
        setRevoked(TRUST_COPY.revoked(TRUST_COPY.grantName(capability)));
        await removeRevokedTrustGrant(client, capability.id);
      })
      .catch((reason) => {
        setProblem(errorMessage(reason));
        onChanged();
      })
      .finally(() => setRevoking(null));
  };
  const revokeFile = (grant: FileGrant) => {
    setRevoking(`file:${grant.workerId}:${grant.botId}:${grant.workspaceId}:${grant.action}`);
    setProblem(null);
    void revokeAccessGrant(grant.workerId, {
      botId: grant.botId,
      workspaceId: grant.workspaceId,
      action: grant.action,
      expectedRevision: policy?.revision ?? 0,
    })
      .catch((reason) => {
        setProblem(errorMessage(reason));
      })
      .finally(() => {
        setRevoking(null);
        void refresh().catch(() => {});
      });
  };

  const empty = loaded && !capabilities.length && !access.fileGrants.length;
  return (
    <div className="flex flex-col gap-2">
      <Group
        title="Allowed"
        action={
          loaded && grantable.length ? (
            <button type="button" className={groupAction} onClick={() => setAdding(true)}>
              Allow a destination
            </button>
          ) : undefined
        }
      >
        {!loaded && <Row label="Loading what is allowed…" />}
        {empty && (
          <Row
            label="Nothing is allowed yet."
            help="Allow a read or a send from an approval card and it appears here."
          />
        )}
        {sorted.map((capability) => {
          const targets = (
            capability.sink === 'net.send' && capability.scope.recipients?.length
              ? capability.scope.recipients
              : (capability.scope.hosts ?? [])
          ).join(', ');
          const details = [
            dataLabel(capability.dataClass),
            capability.scope.methods?.join('/'),
            capability.scope.pathPrefix,
            capability.expiresAt === null
              ? 'Until you revoke it'
              : `Until ${day(capability.expiresAt)}`,
            TRUST_COPY.lastUsed(capability.lastUsedAt),
            canManage(capability.botId) ? null : TRUST_COPY.ownerOnly(ownerOf(capability.botId)),
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <Row
              key={capability.id}
              label={
                <span className="break-words">
                  {TRUST_COPY.grantVerb(capability)}{' '}
                  <span className="font-mono text-sm">{targets}</span>
                </span>
              }
              help={
                <>
                  <span>{botName(capability.botId)}</span> · {details}
                </>
              }
            >
              {canManage(capability.botId) && (
                <button
                  type="button"
                  className={destructiveButton}
                  disabled={revoking !== null}
                  aria-label={`Revoke ${botName(capability.botId)} ${TRUST_COPY.grantName(capability)}`}
                  onClick={() => setConfirmCapability(capability)}
                >
                  Revoke
                </button>
              )}
            </Row>
          );
        })}
        {access.fileGrants.map((grant) => {
          const bot = state.bots.find((b) => b.id === grant.botId);
          const worker = workers.find((w) => w.id === grant.workerId);
          return (
            <div
              key={`${grant.workerId}:${grant.botId}:${grant.workspaceId}:${grant.action}`}
              className="flex items-center gap-3 px-4 py-2.5"
            >
              {bot && <Face botId={bot.id} size={24} decorative paused />}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="break-words text-base">
                  {actionWords(grant.action)} in “{grant.workspaceId}”
                </span>
                <span className="break-words text-sm text-muted-foreground">
                  {bot?.name ?? grant.botId} · {worker?.name ?? grant.workerId}
                </span>
              </div>
              <button
                type="button"
                className={destructiveButton}
                disabled={revoking !== null}
                onClick={() => setRevokingFile(grant)}
              >
                Revoke
              </button>
            </div>
          );
        })}
        {empty && (
          <Disclosure summary="How this works" className="px-4 pb-3">
            <p className="text-sm text-muted-foreground">
              After a reply reads mail, a calendar, a file or the web, a send or a read of a new
              place stops on a card. Three things pass without one: a bot’s own computer opening
              public websites, reading an account you connected, and a lookup that carries nothing
              private.
              <strong className="font-medium text-foreground"> Run once</strong> allows that one
              action. <strong className="font-medium text-foreground">Grant</strong> lets that bot
              make the same crossing again, to that destination only, until it expires or you revoke
              it here.
            </p>
          </Disclosure>
        )}
      </Group>
      {revoked && (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          {revoked}
        </p>
      )}
      <InlineError message={problem} />
      <AddCapability
        open={adding}
        onOpenChange={setAdding}
        bots={grantable}
        onRefresh={onChanged}
      />
      <AlertDialog
        open={!!confirmCapability}
        onOpenChange={(open) => {
          if (!open) setConfirmCapability(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this grant?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmCapability
                ? `${confirmCapability.botId === '*' ? 'All of your bots' : botName(confirmCapability.botId)} will stop being allowed to ${TRUST_COPY.grantName(confirmCapability)}. The next request will ask again.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep grant</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const capability = confirmCapability;
                setConfirmCapability(null);
                if (capability) revoke(capability);
              }}
            >
              Revoke grant
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={!!revokingFile}
        onOpenChange={(open) => {
          if (!open) setRevokingFile(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this file access?</AlertDialogTitle>
            <AlertDialogDescription>
              The bot can’t start new work with it, and work already sent is asked to stop.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep access</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const grant = revokingFile;
                setRevokingFile(null);
                if (grant) revokeFile(grant);
              }}
            >
              Revoke access
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
