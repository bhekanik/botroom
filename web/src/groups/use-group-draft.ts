import { useRef, useState, type RefObject } from 'react';
import type { Group } from '@/data';
import {
  boxText,
  GroupDraftRecovery,
  reduceGroupDraft,
  type GroupDraftEvent,
  type SavedGroupDraft,
} from './group-draft-recovery';
import { readTo, saveTo } from './group-recipients';
import type { GroupMessageQuote } from '../../../contracts/generated/api-types.generated.ts';

const UNSAVED = 'Could not save your draft on this device. Your words are still here.';

function savedFields(saved: SavedGroupDraft | null, group: Group) {
  return {
    to: saved?.to ?? readTo(group),
    text: saved?.text ?? '',
    quote: saved?.quote ?? null,
    next: saved?.next ?? '',
    pending: saved?.pending ?? null,
  };
}

function openingDraft(recovery: GroupDraftRecovery, context: string, group: Group) {
  try {
    const saved = recovery.read(context, group.id);
    return {
      ...savedFields(saved, group),
      blocked: false,
      problem: saved?.pending
        ? 'Your last message is not confirmed. Send again checks the same message.'
        : '',
    };
  } catch {
    return {
      ...savedFields(null, group),
      blocked: true,
      problem: 'Could not read your saved draft. It was not replaced.',
    };
  }
}

export function useGroupDraft({
  group,
  context,
  disabled,
  field,
}: {
  group: Group;
  context: string;
  disabled: string | undefined;
  field: RefObject<HTMLTextAreaElement | null>;
}) {
  const [recovery] = useState(() => new GroupDraftRecovery(sessionStorage));
  const [opening] = useState(() => openingDraft(recovery, context, group));
  const [to, setTo] = useState(opening.to);
  const [text, setText] = useState(opening.text);
  const [quote, setQuote] = useState(opening.quote);
  const [next, setNext] = useState(opening.next);
  const typedNext = useRef(next);
  const [pending, setPending] = useState(opening.pending);
  const [problem, setProblem] = useState(opening.problem);
  const [blocked, setBlocked] = useState(opening.blocked);
  const [refused, setRefused] = useState(false);
  const [sending, setSending] = useState(false);
  const [inFlight, setInFlight] = useState(false);
  const editable = !pending && !sending && !disabled;
  const typable = editable || (inFlight && !disabled);
  const box = inFlight ? next : boxText({ text, next });
  const held: SavedGroupDraft = { context, groupId: group.id, text, to, quote, pending };
  const heldWithNext: SavedGroupDraft = { ...held, ...(next ? { next } : {}) };

  const preserve = (change: Extract<GroupDraftEvent, { type: 'edit' }>['change']) => {
    try {
      const edited = reduceGroupDraft(held, { type: 'edit', change });
      if (edited.disposition === 'applied') recovery.save(edited.draft);
    } catch {
      setBlocked(true);
      setProblem(UNSAVED);
    }
  };
  const typeAhead = (value: string) => {
    typedNext.current = value;
    setNext(value);
    try {
      const ahead = reduceGroupDraft(held, { type: 'type-ahead', text: value });
      if (ahead.disposition === 'applied') recovery.save(ahead.draft);
    } catch {
      setProblem(UNSAVED);
    }
  };
  const write = (value: string) => {
    if (inFlight) typeAhead(value);
    else {
      preserve({ text: value });
      setText(value);
    }
  };
  const remember = (chosen: string[]) => {
    if (!editable) return;
    preserve({ to: chosen });
    setTo(chosen);
    saveTo(group.id, chosen);
  };
  const changeQuote = (changed: GroupMessageQuote | null) => {
    preserve({ quote: changed });
    setQuote(changed);
    field.current?.focus();
  };
  const reply = (quoted: GroupMessageQuote) => {
    if (editable) changeQuote(quoted);
  };
  const hold = (begun: SavedGroupDraft, post: NonNullable<SavedGroupDraft['pending']>) => {
    recovery.save(begun);
    setPending(post);
  };
  const settle = (begun: SavedGroupDraft, answered: string[], kept: string | null) => {
    const members = new Set(group.bots);
    const addressed = answered.filter((id) => members.has(id));
    const typed = typedNext.current;
    const settled = reduceGroupDraft(
      { ...begun, ...(typed ? { next: typed } : {}) },
      { type: 'settle', addressed },
    );
    recovery.save(kept === null ? settled.draft : { ...settled.draft, text: kept });
    setPending(null);
    setQuote(null);
    setTo(addressed);
    setRefused(false);
    if (kept === null) {
      setText(settled.draft.text);
      typedNext.current = '';
      setNext('');
    }
    saveTo(group.id, addressed);
    return settled.draft.text;
  };
  const release = () => {
    if (!refused || sending) return;
    try {
      recovery.save(reduceGroupDraft(heldWithNext, { type: 'release' }).draft);
    } catch {
      setProblem('Could not save your draft. Try again.');
      return;
    }
    setText(box);
    typedNext.current = '';
    setNext('');
    setPending(null);
    setRefused(false);
    setProblem('');
    field.current?.focus();
  };

  return {
    to,
    text,
    quote,
    pending,
    problem,
    blocked,
    refused,
    sending,
    inFlight,
    editable,
    typable,
    box,
    typedNext,
    heldWithNext,
    setProblem,
    setRefused,
    setSending,
    setInFlight,
    write,
    remember,
    changeQuote,
    reply,
    hold,
    settle,
    release,
  };
}

export type GroupDraftState = ReturnType<typeof useGroupDraft>;
