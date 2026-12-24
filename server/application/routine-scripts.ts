import { ApplicationFailure, requireBot, type Principal, type Privacy } from '../access/index.ts';
import { validateRoutineScriptName, type RoutineScriptStore } from '../tools/index.ts';
import type { ScriptRuns } from '../work/index.ts';
import { runtimeFailure, sessionOnly } from './refusals.ts';

export type RoutineScriptsAdapterDeps = {
  runtime: {
    store: {
      bots(): { id: string; name: string }[];
    };
    routineScripts: RoutineScriptStore;
    scriptRuns: Pick<ScriptRuns, 'live'>;
    live?: { touch(reason?: string): void };
  };
  privacy: Privacy;
  assertPrincipal: (principal: Principal) => Promise<void>;
};

export function createRoutineScriptsApplication({
  runtime,
  privacy,
  assertPrincipal,
}: RoutineScriptsAdapterDeps) {
  const { store, routineScripts, scriptRuns } = runtime;

  const assertVisibleBot = (principal: Principal, botId: string) => {
    const exists = store.bots().some((bot) => bot.id === botId);
    if (!exists || !privacy.canSeeBot(principal.account, botId)) {
      throw new ApplicationFailure('not_found', 'Bot not found.');
    }
    requireBot(principal, 'read', botId, 'Bot');
  };

  const liveRuns = (principal: Principal, botId: string) => {
    const open = new Map(
      scriptRuns.live(botId, principal.account).map(({ name, ...run }) => [name, run] as const),
    );
    return (name: string) => open.get(name) ?? null;
  };

  const validName = (rawName: string) => {
    try {
      return validateRoutineScriptName(rawName);
    } catch (error) {
      throw new ApplicationFailure(
        'invalid_input',
        error instanceof Error ? error.message : 'Invalid script name.',
      );
    }
  };

  return {
    async listBotRoutineScripts(principal: Principal, botId: string) {
      await assertPrincipal(principal);
      assertVisibleBot(principal, botId);
      try {
        const live = liveRuns(principal, botId);
        return {
          botId,
          scripts: routineScripts
            .list(botId, principal.account)
            .map((script) => ({ ...script, live: live(script.name) })),
        };
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async readBotRoutineScript(principal: Principal, botId: string, rawName: string) {
      await assertPrincipal(principal);
      assertVisibleBot(principal, botId);
      const name = validName(rawName);
      let script, live;
      try {
        script = routineScripts.get(botId, principal.account, name);
        live = liveRuns(principal, botId)(name);
      } catch (error) {
        return runtimeFailure(error);
      }
      if (!script) throw new ApplicationFailure('not_found', 'Routine script not found.');
      return { botId, script: { ...script, live } };
    },

    async deleteBotRoutineScript(principal: Principal, botId: string, rawName: string) {
      await assertPrincipal(principal);
      sessionOnly(principal, 'delete a routine script');
      assertVisibleBot(principal, botId);
      const name = validName(rawName);
      try {
        const deleted = routineScripts.remove(botId, principal.account, name);
        if (deleted) runtime.live?.touch('routine_scripts');
        return { botId, name, deleted };
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async resetBotRoutineScriptState(principal: Principal, botId: string, rawName: string) {
      await assertPrincipal(principal);
      sessionOnly(principal, 'reset routine script state');
      assertVisibleBot(principal, botId);
      const name = validName(rawName);
      let script;
      try {
        script = routineScripts.resetState(botId, principal.account, name);
      } catch (error) {
        return runtimeFailure(error);
      }
      if (!script) throw new ApplicationFailure('not_found', 'Routine script not found.');
      runtime.live?.touch('routine_scripts');
      return { botId, script };
    },
  };
}

export type RoutineScriptsApplication = ReturnType<typeof createRoutineScriptsApplication>;
