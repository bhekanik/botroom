import { useEffect, useEffectEvent, useRef, useState, type MouseEvent } from 'react';
import {
  acquireBotComputer,
  actOnBotComputer,
  newRequestId,
  TERMINAL_CLOUD,
  type Cloud,
  type CloudActionBody,
  type CloudJob,
} from '@/data';
import { useBusyAction as useAction } from '@/forms';
import { useWorkspace } from '@/workspace-context';

const SCREEN = { width: 1024, height: 768 };

const WAITING = ['waiting_resource', 'acquiring', 'leased'];

function screenPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
) {
  return {
    x: Math.min(
      SCREEN.width - 1,
      Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * SCREEN.width)),
    ),
    y: Math.min(
      SCREEN.height - 1,
      Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * SCREEN.height)),
    ),
  };
}

function cloudJobs(cloud: Cloud) {
  const mine = cloud.jobs.find((j) => j.owner && !TERMINAL_CLOUD.includes(j.state)) ?? null;
  const botJob =
    cloud.jobs.find(
      (j) => !j.owner && (j.state === 'leased' || j.state === 'waiting_controller'),
    ) ?? null;
  const leased = mine?.state === 'leased' ? mine : null;
  return {
    mine,
    botJob,
    held: botJob?.heldByYou === true,
    leased,
    live: leased?.view === true ? leased : null,
    watching: !leased && botJob?.view === true ? botJob : null,
  };
}

function useAcquire(chatId: string, cloud: Cloud, mine: CloudJob | null) {
  const { refresh } = useWorkspace();
  const request = useRef<{ chatId: string; requestId: string } | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    const sent = request.current;
    if (!sent) return;
    const ended =
      mine === null &&
      cloud.jobs.some((j) => j.requestId === sent.requestId && TERMINAL_CLOUD.includes(j.state));
    if (sent.chatId !== chatId || ended) request.current = null;
  }, [chatId, cloud.jobs, mine]);
  const acquire = async () => {
    const waiting = cloud.jobs.find((j) => j.owner && WAITING.includes(j.state));
    if (!request.current || request.current.chatId !== chatId)
      request.current = { chatId, requestId: waiting?.requestId || newRequestId() };
    const result = await acquireBotComputer(request.current.chatId, request.current.requestId);
    setNote(
      result.status === 'leased'
        ? ''
        : `Computer: ${String(result.reason || result.status || 'not ready yet')}`,
    );
    await refresh();
  };
  const forget = () => {
    request.current = null;
  };
  return { note, acquire, forget };
}

type Shot = { chatId: string; jobId: string; src: string };

export function useCloudComputer(chatId: string, cloud: Cloud) {
  const jobs = cloudJobs(cloud);
  const { mine, leased, live } = jobs;
  const action = useAction();
  const request = useAcquire(chatId, cloud, mine);
  const [shot, setShot] = useState<Shot | null>(null);
  const shown = shot && shot.chatId === chatId && shot.jobId === leased?.id ? shot : null;

  const act = async (body: CloudActionBody, job: CloudJob) => {
    const target = { chatId, jobId: job.id };
    const result = await actOnBotComputer(chatId, { jobId: job.id, action: body });
    if (
      result.mimeType === 'image/png' &&
      typeof result.data === 'string' &&
      /^[A-Za-z0-9+/=]+$/.test(result.data)
    )
      setShot({ ...target, src: `data:image/png;base64,${result.data}` });
    return result;
  };
  const screenshot = () => leased && action.run(() => act({ type: 'screenshot' }, leased));
  const click = (event: MouseEvent<HTMLElement>) => {
    if (!leased || (!event.clientX && !event.clientY)) return;
    const point = screenPoint(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
    void action.run(async () => {
      await act({ type: 'click', ...point }, leased);
      await act({ type: 'screenshot' }, leased);
    });
  };

  const unseen = leased && !live ? leased.id : null;
  const first = useRef<string | null>(null);
  const takeFirst = useEffectEvent(() => void screenshot());
  useEffect(() => {
    if (!unseen || first.current === unseen) return;
    first.current = unseen;
    takeFirst();
  }, [unseen]);

  return {
    ...jobs,
    action,
    note: request.note,
    shown,
    act,
    screenshot,
    click,
    acquire: () => void action.run(request.acquire),
    released: () => {
      request.forget();
      setShot(null);
    },
  };
}

export type CloudComputerSession = ReturnType<typeof useCloudComputer>;
