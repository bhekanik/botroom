import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { newSkillActionId as newActionId, userSkillsKey, type UserSkill } from '@/data';
import { useToast } from '@/components';
import { useAction } from '@/forms';

export function useSkillWriter(revision: number) {
  const client = useQueryClient();
  const toast = useToast();
  const action = useAction();
  const actionId = useActionId();
  const [stale, setStale] = useState(false);
  const openedAt = useRef(revision);

  const refresh = () => client.invalidateQueries({ queryKey: userSkillsKey });
  const fail = (error: unknown): never => {
    const message = error instanceof Error ? error.message : 'That didn’t save.';
    if (/changed; reload/.test(message)) setStale(true);
    throw error;
  };
  const advance = (from: number, saved: UserSkill) => {
    if (openedAt.current === from) openedAt.current = saved.revision;
  };

  return { toast, action, actionId, stale, openedAt, refresh, fail, advance };
}

export type SkillWriter = ReturnType<typeof useSkillWriter>;

function useActionId() {
  const last = useRef<{ key: string; id: string } | null>(null);
  return (key: string) => {
    if (last.current?.key !== key) last.current = { key, id: newActionId() };
    return last.current.id;
  };
}
