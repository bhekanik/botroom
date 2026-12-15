import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  viewerIsOwner,
  accessRequest,
  accessUnavailable,
  householdRequest,
  useAccess,
  initials,
  drafts,
  InviteSchema,
} from '@/data';
import {
  CopyButton,
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  fieldClass,
  primaryButton,
  quietButton,
} from '@/forms';
import { useAction } from '@/forms';
import { disablePush } from '@/notifications';
import { HouseholdSharing } from './HouseholdSharing';
import { useWorkspace } from '@/workspace-context';
import { ConnectionGroup } from './ConnectionGroup';
import { Passkeys } from './AccountPasskeys';
import { Devices } from './AccountDevices';

export function AccountSection() {
  const access = useAccess();
  const { state } = useWorkspace();
  const user = access.data?.user ?? null;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Account</SectionTitle>
      {access.isPending ? (
        <Help>Loading your account…</Help>
      ) : access.error && !accessUnavailable(access.error) ? (
        <Group>
          <Row label="Couldn’t load your account" help={access.error.message}>
            <button type="button" className={quietButton} onClick={() => void access.refetch()}>
              Try again
            </button>
          </Row>
        </Group>
      ) : !user ? (
        <Help>This Botroom runs without accounts, so there’s nothing to manage here.</Help>
      ) : (
        <>
          <Identity name={user.name} email={user.email} />
          <Passkeys />
          <PasswordGroup />
          <Devices />
          <Household canInvite={access.data?.canInvite ?? false} />
          {viewerIsOwner(state) && <HouseholdSharing />}
          <ConnectionGroup />
        </>
      )}
    </div>
  );
}

function Identity({ name, email }: { name: string; email: string }) {
  const navigate = useNavigate();
  const action = useAction();
  const signOut = () =>
    action.run('sign-out', async () => {
      await disablePush();
      await accessRequest('/api/auth/sign-out', {});
      drafts.clear();
      void navigate({ to: '/sign-in' });
    });
  return (
    <Group>
      <div className="flex min-h-16 items-center gap-3 px-4 py-3">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-medium tracking-wide text-muted-foreground"
        >
          {initials(name)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-base font-medium">{name}</span>
          <span className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            <span className="truncate">{email}</span>
            <CopyButton value={email} label="Copy email" className="size-6" />
          </span>
        </div>
        <button
          type="button"
          className={quietButton}
          disabled={!!action.pending}
          onClick={() => void signOut()}
        >
          Sign out
        </button>
      </div>
      <InlineError message={action.error} className="px-4 pb-3" />
    </Group>
  );
}

function PasswordGroup() {
  const action = useAction();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [open, setOpen] = useState(false);
  const ids = useId();
  const mismatch = confirm.length > 0 && confirm !== next;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mismatch || next.length < 12) return;
    setDone(false);
    void action.run('password', async () => {
      await accessRequest('/api/auth/change-password', {
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(true);
      setOpen(false);
    });
  };
  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        <Group>
          <Row label="Password" help="Changing it signs out your other devices.">
            <button
              type="button"
              className={quietButton}
              onClick={() => {
                setOpen(true);
                setDone(false);
              }}
            >
              Change password…
            </button>
          </Row>
        </Group>
        {done && (
          <p role="status" className="px-1 text-sm text-muted-foreground">
            Password changed. Your other devices are signed out.
          </p>
        )}
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2" aria-label="Change password">
      <Group title="Password">
        <div className="grid gap-3 px-4 py-3.5">
          <Field id={`${ids}-current`} label="Current password">
            <input
              id={`${ids}-current`}
              type="password"
              autoComplete="current-password"
              required
              maxLength={128}
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className={fieldClass}
            />
          </Field>
          <Field id={`${ids}-new`} label="New password">
            <input
              id={`${ids}-new`}
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              className={fieldClass}
            />
          </Field>
          <Field id={`${ids}-confirm`} label="Confirm new password">
            <input
              id={`${ids}-confirm`}
              type="password"
              autoComplete="new-password"
              required
              maxLength={128}
              value={confirm}
              aria-invalid={mismatch}
              onChange={(e) => setConfirm(e.target.value)}
              className={fieldClass}
            />
          </Field>
          <div className="flex items-center gap-2 pt-1">
            <span className="mr-auto text-sm text-muted-foreground">
              {mismatch ? (
                <span className="text-destructive">The new passwords don’t match.</span>
              ) : (
                'At least 12 characters.'
              )}
            </span>
            <button
              type="button"
              className={quietButton}
              onClick={() => {
                setOpen(false);
                setCurrent('');
                setNext('');
                setConfirm('');
                action.setError(null);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={primaryButton}
              disabled={!!action.pending || mismatch || !current || next.length < 12}
            >
              Change password
            </button>
          </div>
        </div>
      </Group>
      <InlineError message={action.error} />
    </form>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

function Household({ canInvite }: { canInvite: boolean }) {
  const action = useAction();
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [copyHint, setCopyHint] = useState(false);
  const linkField = useRef<HTMLInputElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!householdRequest.pending) return;
    const frame = requestAnimationFrame(() => {
      householdRequest.pending = false;
      group.current?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action.run('invite', async () => {
      const result = InviteSchema.parse(await accessRequest('/api/access/invite', { email }));
      setLink(result.url);
      setCopyHint(false);
    });
  };
  if (!canInvite) {
    return (
      <div ref={group}>
        <Group title="Household">
          <Row
            label="Invite someone"
            help="Only the workspace owner can invite, and only while the household has room."
          />
        </Group>
      </div>
    );
  }
  return (
    <div ref={group} className="flex flex-col gap-2">
      <Group title="Household">
        <form onSubmit={submit} className="grid gap-3 px-4 py-3.5" aria-label="Invite someone">
          <Field id={id} label="Invite someone to your household">
            <div className="flex gap-2 max-sm:flex-col">
              <input
                id={id}
                type="email"
                autoComplete="off"
                required
                maxLength={254}
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={fieldClass}
              />
              <button
                type="submit"
                className={primaryButton + ' h-9 shrink-0'}
                disabled={!!action.pending || !email}
              >
                Create invitation
              </button>
            </div>
          </Field>
          {link && (
            <div className="grid gap-1.5">
              <span className="text-sm text-muted-foreground">
                Private invitation link · valid for 24 hours · replaces any earlier one
              </span>
              <div className="flex items-center gap-1">
                <input
                  ref={linkField}
                  readOnly
                  value={link}
                  aria-label="Invitation link"
                  onFocus={(e) => e.currentTarget.select()}
                  className={fieldClass + ' font-mono text-xs'}
                />
                <CopyButton
                  value={link}
                  label="Copy invitation"
                  className="size-9"
                  onFallback={() => {
                    linkField.current?.select();
                    setCopyHint(true);
                  }}
                />
              </div>
              {copyHint && (
                <span className="text-sm text-muted-foreground">Select and copy the link.</span>
              )}
            </div>
          )}
        </form>
      </Group>
      <InlineError message={action.error} />
    </div>
  );
}
