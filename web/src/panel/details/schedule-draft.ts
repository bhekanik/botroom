import { useState } from 'react';
import {
  newRequestId,
  bodyFromSpec,
  emptyForm,
  formFromSpec,
  specFromForm,
  type Schedule,
  type ScheduleForm,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useLivePreview } from './schedule-preview';
import { useOnEntry } from './use-on-entry';

function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function readForm(form: ScheduleForm) {
  try {
    return { spec: specFromForm(form), formProblem: '' };
  } catch (error) {
    return { spec: null, formProblem: error instanceof Error ? error.message : String(error) };
  }
}

function openedFrom(schedule: Schedule | null, zone: string) {
  return {
    form: schedule ? formFromSpec(schedule.spec, zone) : emptyForm(zone),
    prompt: schedule?.prompt ?? '',
    openedAt: schedule?.revision ?? 0,
    requestId: newRequestId(),
  };
}

export function useScheduleDraft(schedule: Schedule | null, open: boolean, onOpened: () => void) {
  const { state } = useWorkspace();
  const [draft, setDraft] = useState(() => ({
    form: emptyForm('UTC'),
    prompt: '',
    openedAt: 0,
    requestId: '',
  }));
  useOnEntry(open ? (schedule?.id ?? '') : null, () => {
    setDraft(openedFrom(schedule, state.settings.timezone || deviceZone()));
    onOpened();
  });
  const { spec, formProblem } = readForm(draft.form);
  const preview = useLivePreview(spec, open);
  return {
    ...draft,
    spec,
    formProblem,
    preview,
    ready:
      !!spec &&
      !!preview &&
      !preview.problem &&
      preview.occurrences.length > 0 &&
      !!draft.prompt.trim(),
    setPrompt: (prompt: string) => setDraft((current) => ({ ...current, prompt })),
    update: (patch: Partial<ScheduleForm>) =>
      setDraft((current) => ({ ...current, form: { ...current.form, ...patch } })),
  };
}

export type ScheduleDraft = ReturnType<typeof useScheduleDraft>;

export function isUnchanged(draft: ScheduleDraft, target: Schedule | null): boolean {
  return (
    target !== null &&
    draft.spec !== null &&
    draft.prompt === target.prompt &&
    JSON.stringify(draft.spec) === JSON.stringify(bodyFromSpec(target.spec))
  );
}
