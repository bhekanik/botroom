import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { traceSlowSteps } from '../slow-steps.ts';
import type { Late } from './late.ts';
import type { SurfaceInput } from './surface-options.ts';

export function wireClose(before: SurfaceInput, late: Late) {
  const {
    directory,
    store,
    execution,
    groupRunner,
    doctor,
    automation,
    attachmentCleanup,
    cloud,
    todoOperations,
    t3Code,
    subscriptions,
    media,
    customProviders,
    recaps,
    recapSweep,
    wake,
    timers,
    views,
    trackedRuns,
    live,
    followThroughRunner,
    contextSweep,
    groupSweep,
    firstGroupSweep,
    calls,
    outboundPhone,
    whatsapp,
    push,
    trustSweep,
    firstAttentionSweep,
    followThroughSweep,
    taskSweep,
    goalSweep,
    openCardCheck,
    firstTrustSweep,
    pagesSweep,
    firstPagesSweep,
  } = before;
  return {
    async close() {
      const trace = traceSlowSteps(`runtime.close ${directory}`);
      try {
        clearInterval(groupSweep);
        clearTimeout(firstGroupSweep);
        clearInterval(recapSweep);
        clearInterval(contextSweep);
        await late.contextFlush.close();
        trace.mark('context flush');
        clearInterval(trustSweep);
        clearInterval(taskSweep);
        clearInterval(goalSweep);
        clearTimeout(openCardCheck);
        clearInterval(followThroughSweep);
        clearTimeout(firstTrustSweep);
        clearTimeout(firstAttentionSweep);
        clearInterval(pagesSweep);
        clearTimeout(firstPagesSweep);
        wake.close();
        late.webhookRunner?.close();
        await late.scriptRuns.close();
        trace.mark('script runs');
        late.closing = true;
        await groupRunner.close();
        trace.mark('group runner');
        live.close();
        calls.close();
        outboundPhone.close();
        await whatsapp.close();
        push.close();
        await late.acknowledgements.close();
        trace.mark('acknowledgements');
        await customProviders.close();
        trace.mark('custom providers');
        await media.close();
        trace.mark('media');
        clearInterval(attachmentCleanup);
        await Promise.all([
          late.dream.close(),
          late.dreamAll.close(),
          late.doctor.close(),
          late.doctorNightly.close(),
          late.doctorJudge.close(),
        ]);
        trace.mark('dream and doctor');
        await recaps.close();
        trace.mark('recaps');
        await subscriptions.close();
        trace.mark('subscriptions');
        await followThroughRunner.idle()?.catch(() => {});
        trace.mark('follow-through pass');
        await late.continuations.close();
        await late.conversationRequests.close();
        trace.mark('continuations');
        await todoOperations.close();
        await t3Code.close();
        trace.mark('todo operations');
        for (const timer of timers.values()) clearTimeout(timer);
        await late.automation.close();
        trace.mark('automation');
        execution.close();
        await cloud.close();
        trace.mark('cloud');
        for (const view of views.values()) view.dispose();
        await late.harness.close(ctx);
        trace.mark('harness');
        await Promise.allSettled(trackedRuns.values());
        trace.mark('tracked runs');
        store.close();
      } finally {
        trace.end();
      }
    },
  };
}
