import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { LAYER_ORDER } from './check-layers.ts';

const here = fileURLToPath(new URL('../', import.meta.url));
const NODE_HTTP = /^node:(http|https|http2)$/;
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\1/g;
const CONNECTION_CLIENTS = new Set([
  'web/src/data/settings-api.ts',
  'web/src/settings/ConnectionGroup.tsx',
  'web/src/settings/AccountSection.tsx',
]);
const VOICE_CLIENTS = new Set([
  'web/src/data/settings-api.ts',
  'web/src/voice/voice-data.ts',
  'web/src/voice/voice-api.ts',
  'web/src/voice/VoiceSection.tsx',
  'web/src/voice/use-read-aloud.ts',
  'web/src/voice/ProviderList.tsx',
  'web/src/voice/ProviderSetup.tsx',
  'web/src/voice/ProviderSheet.tsx',
  'web/src/voice/provider-text.ts',
  'web/src/voice/use-dictation.ts',
  'web/src/voice/use-voice-mode.ts',
  'web/src/voice/VoiceModeUi.tsx',
  'web/src/voice/use-auto-read.ts',
  'web/src/voice/use-provider-test.ts',
  'web/src/settings/tool-status.ts',
  'web/src/settings/ToolsSection.tsx',
]);
const WEB_SEARCH_CLIENTS = new Set([
  'web/src/data/settings-api.ts',
  'web/src/web-search/web-search-api.ts',
  'web/src/web-search/WebSearchSection.tsx',
  'web/src/web-search/SearchKeyForm.tsx',
  'web/src/web-search/SearchSetupCard.tsx',
  'web/src/settings/tool-status.ts',
  'web/src/settings/ToolsSection.tsx',
]);
const HOME_ASSISTANT_CLIENTS = new Set([
  'web/src/data/settings-api.ts',
  'web/src/home-assistant/home-assistant-api.ts',
  'web/src/settings/home-assistant/HomeAssistantSection.tsx',
  'web/src/settings/tool-status.ts',
  'web/src/settings/ToolsSection.tsx',
]);
const RECORD_SEARCH_CLIENTS = new Set([
  'web/src/search/search-api.ts',
  'web/src/search/use-search.ts',
  'web/src/search/SearchPage.tsx',
  'web/src/search/SearchFilters.tsx',
  'web/src/search/ResultBody.tsx',
  'web/src/search/kinds.ts',
  'web/src/search/open-result.ts',
  'web/src/search/use-open-result.ts',
  'web/src/search/search-params.ts',
  'web/src/palette/PaletteDialog.tsx',
]);
const BOT_NAME_CLIENTS = new Set([
  'web/src/data/bots-api.ts',
  'web/src/panel/name-api.ts',
  'web/src/panel/BotName.tsx',
  'web/src/panel/MentionsSheet.tsx',
  'web/src/panel/BotPanelView.tsx',
  'web/src/panel/details/DetailsTab.tsx',
]);
const LIBRARY_CLIENTS = new Set([
  'web/src/data/library-api.ts',
  'web/src/panel/library/LibraryTab.tsx',
  'web/src/search/SearchFilters.tsx',
  'web/src/chat/use-message-actions.ts',
]);
const PAGE_CLIENTS = new Set([
  'web/src/bot-pages/page-api.ts',
  'web/src/bot-pages/page-model.ts',
  'web/src/bot-pages/PageRow.tsx',
  'web/src/panel/library/PagesGroup.tsx',
  'web/src/chat/cards/HtmlCard.tsx',
  'web/src/settings/PageExpiryGroup.tsx',
]);
const GENERAL_SETTINGS_CLIENTS = new Set([
  'web/src/data/settings-api.ts',
  'web/src/settings/GeneralSection.tsx',
  'web/src/settings/DefaultModels.tsx',
  'web/src/workspace-context/nerd-view.ts',
]);
const DOCTOR_CLIENTS = new Set([
  'web/src/data/settings-api.ts',
  'web/src/doctor/doctor.ts',
  'web/src/doctor/DoctorPage.tsx',
  'web/src/chat/DoctorLine.tsx',
]);
const USAGE_CLIENTS = new Set([
  'web/src/data/provider-api.ts',
  'web/src/data/usage-data.ts',
  'web/src/settings/usage/UsageSection.tsx',
  'web/src/settings/usage/Budgets.tsx',
  'web/src/settings/usage/SpendChart.tsx',
  'web/src/settings/usage/DailyList.tsx',
]);
const OPENROUTER_CLIENTS = new Set([
  'web/src/data/provider-api.ts',
  'web/src/data/openrouter-data.ts',
  'web/src/settings/OpenRouterSection.tsx',
  'web/src/settings/ModelRanking.tsx',
]);
const CUSTOM_PROVIDER_CLIENTS = new Set([
  'web/src/data/provider-api.ts',
  'web/src/settings/custom-providers-data.ts',
  'web/src/settings/CustomProvidersSection.tsx',
]);
const SUBSCRIPTION_CLIENTS = new Set([
  'web/src/data/provider-api.ts',
  'web/src/settings/subscription-data.ts',
  'web/src/settings/ModelsSection.tsx',
]);
const PROVIDER_PREFERENCE_CLIENTS = new Set([
  'web/src/data/provider-api.ts',
  'web/src/settings/BackgroundModels.tsx',
  'web/src/settings/DefaultModels.tsx',
  'web/src/settings/PickerModels.tsx',
  'web/src/settings/ModelRanking.tsx',
  'web/src/settings/FallbackModels.tsx',
  'web/src/settings/SameModelRoutes.tsx',
  'web/src/forms/HouseholdKey.tsx',
]);
const GENERATED_CONTRACT =
  /^contracts\/generated\/(?:api-types\.generated\.ts|client\.generated\.mjs)$/;
const SHARED_CLIENT_CODE =
  /^contracts\/(?:display\/(?:default-view|transcript-input|bot-intent|record-copy|step-words|failure-reasons|delivery-ending|waiting-words|bot-library|bot-inference)|client\/client-values)(?:\.ts)?$/;
const AGGREGATE_CLIENTS = new Set([
  'web/src/data/schema.ts',
  'web/src/data/models.ts',
  'web/src/data/model-fallback.ts',
  'web/src/transcript/delegation.ts',
  'web/src/data/groups.ts',
  'web/src/transcript/transcript-window.ts',
  'web/src/live/live-events.ts',
  'web/src/data/panel-data.ts',
  'web/src/data/settings-data.ts',
  'web/src/forms/HouseholdKey.tsx',
]);
const boundaryClient = (file: string) =>
  AGGREGATE_CLIENTS.has(file) ||
  (!file.startsWith('web/src/pages-shell/') && /^web\/src\/.+-api\.ts$/.test(file));
const COMMON_CLIENTS = new Set([
  'web/src/data/api.ts',
  'web/src/data/conversation-api.ts',
  'web/src/chat/message-interactions-api.ts',
  'web/src/data/retry.ts',
  'web/src/sharing/sharing.ts',
]);

type Violation = { file: string; specifier: string; rule: string };

export const LOCAL_SCHEMA_FILES: ReadonlyMap<string, string> = new Map([
  ['web/src/lib/zod-config.ts', 'the shared zod setup itself'],
  ['web/src/main.tsx', 'loads the shared zod setup once, for the app'],
  ['web/src/pages-shell/main.tsx', 'loads the shared zod setup once, for the page shell'],
  [
    'web/src/faces/face-spec.ts',
    'the ids the face engine can draw; it narrows a face the generated client already parsed, so an unknown id never reaches the engine',
  ],
  [
    'web/src/routes/workspace-search.ts',
    'URL search parameters, which the person or a link writes',
  ],
  ['web/src/search/search-params.ts', 'the search page address, which the person or a link writes'],
  ['web/src/activity/logs-params.ts', 'the logs page address, which the person or a link writes'],
  ['web/src/routes/sections.ts', 'the ?settings= address parameter'],
  [
    'web/src/transcript/preference-words.ts',
    'stored preference values a bot or a person wrote, read as JSON text from the audit row',
  ],
  [
    'web/src/transcript/preference-records.ts',
    'stored preference values a bot or a person wrote, read as JSON text from the audit row',
  ],
  ['web/src/data/drafts.ts', "unsent drafts read back from this tab's sessionStorage"],
  [
    'web/src/app/bot-pins.ts',
    'pin changes and confirmed revisions read from the browser mutation cache',
  ],
  ['web/src/chat/reaction-recovery.ts', "a pending reaction read back from this tab's storage"],
  [
    'web/src/chat/cards/html-card-frame.ts',
    'messages from a sandboxed card frame, which a bot wrote',
  ],
  [
    'web/src/transcript/transcript-steps.ts',
    'tool results inside the transcript, which a bot or a tool wrote',
  ],
  ['web/src/transcript/everyday-steps.ts', 'everyday tool output inside the transcript'],
  ['web/src/transcript/web-search.ts', 'the first line of a web_search tool result'],
  ['web/src/transcript/html-cards.ts', 'show_html call arguments, which a bot wrote'],
  ['web/src/transcript/page-calls.ts', 'publish_page calls and results inside the transcript'],
  ['web/src/transcript/work.ts', 'tool state inside the transcript'],
  [
    'web/src/trust/data.ts',
    'approval card payloads the contract carries as opaque JSON, with bot-written commands and reasons',
  ],
  [
    'web/src/decision-cards/connector-write/data.ts',
    "connector write card payloads, with bot-written summaries and the person's cell values",
  ],
  ['web/src/decision-cards/task/data.ts', 'task card payloads, with bot-written lines'],
  [
    'web/src/panel/computer/ComputerTab.tsx',
    'job progress events, which a worker or a native agent wrote',
  ],
  [
    'web/src/pages-shell/shell-api.ts',
    'the record the page host embeds in a page shell, outside /api/v1',
  ],
]);

const moduleOf = (path: string) =>
  (path.startsWith('server/') ? path.split('/')[1] : path.split('/')[0]) ?? '';

const webSource = (file: string) => file.startsWith('web/src/') || file.startsWith('web/dev/');

const INDEX_IMPORT = /\b(import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\4;?/g;
const INDEX_EXPORT = /\bexport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]\.\/([^'"\n]+)['"]/g;
const imported = (part: string) =>
  part
    .trim()
    .replace(/^type\s+/, '')
    .split(/\s+as\s+/);

function indexNames(root: string, index: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const match of readFileSync(resolve(root, index), 'utf8').matchAll(INDEX_EXPORT)) {
    for (const part of match[1]!.split(',')) {
      const name = imported(part).pop();
      if (name) names.set(name, match[2]!);
    }
  }
  return names;
}

export function throughIndexes(root: string, file: string, source: string): string {
  return source.replace(
    INDEX_IMPORT,
    (
      statement: string,
      keyword: string,
      typeOnly: string | undefined,
      list: string,
      _quote: string,
      specifier: string,
    ) => {
      const local = specifier.startsWith('@/')
        ? `web/src/${specifier.slice(2)}`
        : specifier.startsWith('.')
          ? relative(root, resolve(dirname(resolve(root, file)), specifier))
              .split(sep)
              .join('/')
          : null;
      const folder = /^web\/src\/([^/]+)(?:\/index(?:\.ts)?)?$/.exec(local ?? '')?.[1];
      if (
        !folder ||
        file.startsWith(`web/src/${folder}/`) ||
        !existsSync(resolve(root, `web/src/${folder}/index.ts`))
      )
        return statement;
      const names = indexNames(root, `web/src/${folder}/index.ts`),
        byOwner = new Map<string, string[]>();
      for (const part of list
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)) {
        const owner = names.get(imported(part)[0]!);
        const from = owner ? `@/${folder}/${owner}` : specifier;
        byOwner.set(from, [...(byOwner.get(from) ?? []), part]);
      }
      return [...byOwner]
        .map(
          ([from, parts]) => `${keyword} ${typeOnly ?? ''}{ ${parts.join(', ')} } from '${from}';`,
        )
        .join('\n');
    },
  );
}

export function rulesFor(file: string, specifier: string, root: string): string | null {
  const top = moduleOf(file);
  const local = specifier.startsWith('.')
    ? relative(root, resolve(dirname(resolve(root, file)), specifier))
        .split(sep)
        .join('/')
    : specifier.startsWith('@/')
      ? `web/src/${specifier.slice(2)}`
      : null;
  const into = local === null ? null : moduleOf(local);
  if (top === 'contracts') {
    if (specifier === 'zod' || into === 'contracts') return null;
    return 'contracts imports only zod and contracts';
  }
  if (top === 'application') {
    if (into === 'http' || NODE_HTTP.test(specifier)) return 'application imports no http module';
    return null;
  }
  if (top === 'http') {
    if (
      local !== null &&
      into !== 'http' &&
      into !== 'application' &&
      into !== 'contracts' &&
      into !== 'access'
    )
      return 'http imports no domain module';
    return null;
  }
  if (top === 'web' && webSource(file)) {
    if (
      local !== null &&
      into === 'contracts' &&
      !GENERATED_CONTRACT.test(local) &&
      !SHARED_CLIENT_CODE.test(local)
    )
      return 'web domain schemas and types use generated contract entries';
    if (
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '')) &&
      !LOCAL_SCHEMA_FILES.has(file) &&
      !file.startsWith('web/dev/') &&
      !/\.test\.tsx?$/.test(file)
    )
      return 'a local schema is only for data a bot, a person or the browser wrote; name the file and its reason in LOCAL_SCHEMA_FILES';
    if (
      boundaryClient(file) &&
      (/^zod(?:\/|$)/.test(specifier) || /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? ''))
    )
      return 'API and aggregate clients use generated validators';
    if (
      COMMON_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '') ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Common clients use the generated contract entry';
    if (CONNECTION_CLIENTS.has(file) || file === 'web/src/data/settings-data.ts') {
      if (
        /^zod(?:\/|$)/.test(specifier) ||
        (CONNECTION_CLIENTS.has(file) &&
          (local === 'web/src/lib/zod-config' || local === 'web/src/lib/zod-config.ts')) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local))
      )
        return 'Connection clients use the generated contract entry';
    }
    if (
      VOICE_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/(?:lib\/zod-config|data\/schema|data\/parse-values)(?:\.ts)?$/.test(
          local ?? '',
        ) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Voice clients use the generated contract entry';
    if (
      WEB_SEARCH_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/(?:lib\/zod-config|data\/schema|data\/parse-values)(?:\.ts)?$/.test(
          local ?? '',
        ) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Web search clients use the generated contract entry';
    if (
      HOME_ASSISTANT_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/(?:lib\/zod-config|data\/schema|data\/parse-values)(?:\.ts)?$/.test(
          local ?? '',
        ) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Home Assistant clients use the generated contract entry';
    if (
      RECORD_SEARCH_CLIENTS.has(file) &&
      ((file !== 'web/src/search/search-params.ts' &&
        (/^zod(?:\/|$)/.test(specifier) ||
          /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? ''))) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Record search clients use the generated contract entry';
    if (
      BOT_NAME_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '') ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Bot name clients use the generated contract entry';
    if (
      LIBRARY_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '') ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Library clients use the generated contract entry';
    if (
      PAGE_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '') ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Pages clients use the generated contract entry';
    if (
      GENERAL_SETTINGS_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '') ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'General settings clients use the generated contract entry';
    if (
      DOCTOR_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '') ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Doctor clients use the generated contract entry';
    if (
      OPENROUTER_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/(?:lib\/zod-config|data\/schema|data\/parse-values)(?:\.ts)?$/.test(
          local ?? '',
        ) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'OpenRouter clients use the generated contract entry';
    if (
      CUSTOM_PROVIDER_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/(?:lib\/zod-config|data\/schema|data\/parse-values)(?:\.ts)?$/.test(
          local ?? '',
        ) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Custom-provider clients use the generated contract entry';
    if (
      SUBSCRIPTION_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/(?:lib\/zod-config|data\/schema|data\/parse-values)(?:\.ts)?$/.test(
          local ?? '',
        ) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Subscription clients use the generated contract entry';
    if (
      PROVIDER_PREFERENCE_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/lib\/zod-config(?:\.ts)?$/.test(local ?? '') ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Provider preference clients use the generated contract entry';
    if (
      USAGE_CLIENTS.has(file) &&
      (/^zod(?:\/|$)/.test(specifier) ||
        /^web\/src\/(?:lib\/zod-config|data\/schema|data\/parse-values)(?:\.ts)?$/.test(
          local ?? '',
        ) ||
        (local !== null && into === 'contracts' && !GENERATED_CONTRACT.test(local)))
    )
      return 'Usage clients use the generated contract entry';
    if (/^zod(?:\/|$)/.test(specifier) && file !== 'web/src/lib/zod-config.ts')
      return 'web/src takes z from zod-config, never from zod';
    if (local !== null && !local.startsWith('web/') && into !== 'contracts')
      return 'web/src imports no server module';
    return null;
  }
  return null;
}

function* sources(root: string, directory: string): Generator<string> {
  for (const entry of readdirSync(resolve(root, directory), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist')
      continue;
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) yield* sources(root, path);
    else if (/\.(mjs|ts|tsx)$/.test(entry.name)) yield path;
  }
}

const parsesWith = (declaration: string, parser: string): boolean =>
  new RegExp(`\\.then\\s*\\(\\s*${parser}\\s*,?\\s*\\)`).test(declaration);

export function violationsIn(root: string): Violation[] {
  const found: Violation[] = [];
  for (const directory of [
    'contracts',
    'server/application',
    'server/http',
    'web/src',
    'web/dev',
  ]) {
    if (!existsSync(resolve(root, directory))) continue;
    for (const file of sources(root, directory)) {
      const text = readFileSync(resolve(root, file), 'utf8');
      const source = webSource(file) ? throughIndexes(root, file, text) : text;
      if (webSource(file)) {
        for (const line of source.split('\n')) {
          if (
            /^\s*(?:\/\/|\*|\/\*)/.test(line) ||
            /\bfunction\s+(?:getV1|postV1|readV1)\b/.test(line)
          )
            continue;
          for (const match of line.matchAll(/\b(?:getV1|postV1|readV1)\s*<([^>]+)>\s*\(/g)) {
            if (match[1]!.trim() !== 'unknown')
              found.push({
                file,
                specifier: match[0],
                rule: 'API response types come from generated parsing, never transport assertions',
              });
          }
        }
      }
      if (OPENROUTER_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:OpenRouterSchema|PaidModelSchema|RankingsSchema)\b|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\bas\s+(?:OpenRouterView|OpenRouterSettings|PaidModel|Rankings|V1Envelope)\b/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\bconnected|\bmodels|\brankings)\??\s*:/.test(code) ||
          /\b(?:type|interface)\s+(?:OpenRouterView|OpenRouterSettings|PaidModel|Rankings)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<)/.test(
            code,
          ) ||
          /\b(?:getV1|postV1)\s*<\s*(?:OpenRouterView|OpenRouterSettings|\{[^}]*(?:\bconnected|\bmodels|\brankings)\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'OpenRouter',
            rule: 'OpenRouter has no local output validator or response assertion',
          });
        }
        if (file === 'web/src/data/provider-api.ts') {
          for (const method of [
            'readOpenRouter',
            'setOpenRouterKey',
            'removeOpenRouterKey',
            'enableOpenRouterModel',
            'refreshOpenRouter',
            'setRankingsKey',
            'removeRankingsKey',
          ]) {
            const declaration = source.match(new RegExp(`export const ${method} =[^;]+;`))?.[0];
            if (declaration && !parsesWith(declaration, 'parseOpenRouter'))
              found.push({
                file,
                specifier: method,
                rule: 'OpenRouter methods parse through the generated facade',
              });
          }
        }
      }
      if (CUSTOM_PROVIDER_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:ProviderSchema|CustomProvidersSchema|ModelSchema|TestSchema)\b|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\bas\s+(?:CustomProvider|CustomProviders|CustomModel|CustomProviderTested|V1Envelope)\b/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\bproviders|\bmodels|\bmine)\??\s*:/.test(code) ||
          /\b(?:type|interface)\s+(?:CustomProvider|CustomProviders|CustomModel|CustomProviderTested)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<)/.test(
            code,
          ) ||
          /\b(?:getV1|postV1)\s*<\s*(?:CustomProvider|CustomProviders|CustomProviderTested|\{[^}]*(?:\bproviders|\bmodels|\bmine)\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'CustomProvider',
            rule: 'Custom-provider has no local output validator or response assertion',
          });
        }
        if (file === 'web/src/data/provider-api.ts') {
          for (const [method, parser] of [
            ['readCustomProviders', 'parseCustomProviders'],
            ['testCustomProvider', 'parseCustomProviderTested'],
            ['createCustomProvider', 'parseCustomProvider'],
            ['refreshCustomProvider', 'parseCustomProvider'],
            ['setCustomFilter', 'parseCustomProvider'],
            ['enableCustomModel', 'parseCustomProvider'],
            ['addCustomModel', 'parseCustomProvider'],
            ['removeCustomProvider', 'parseCustomProviders'],
          ] as const) {
            const declaration = source.match(new RegExp(`export const ${method} =[^;]+;`))?.[0];
            if (declaration && !parsesWith(declaration, parser))
              found.push({
                file,
                specifier: method,
                rule: 'Custom-provider methods parse through the generated facade',
              });
          }
        }
      }
      if (SUBSCRIPTION_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:SubscriptionSchema|SubscriptionFlowSchema)\b|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\bas\s+(?:Subscription|SubscriptionView|SubscriptionFlow|SubscriptionLogin|SubscriptionModels|SubscriptionSubmitted|V1Envelope)\b/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\bconnected|\bflow|\bsubmitted)\??\s*:/.test(code) ||
          /\b(?:type|interface)\s+(?:Subscription|SubscriptionView|SubscriptionFlow|SubscriptionLogin|SubscriptionModels|SubscriptionSubmitted)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<)/.test(
            code,
          ) ||
          /\b(?:getV1|postV1)\s*<\s*(?:Subscription|SubscriptionView|SubscriptionLogin|SubscriptionModels|SubscriptionSubmitted|\{[^}]*(?:\bconnected|\bflow|\bsubmitted)\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'Subscription',
            rule: 'Subscription has no local output validator or response assertion',
          });
        }
        if (file === 'web/src/data/provider-api.ts') {
          for (const [method, parser] of [
            ['readSubscription', 'parseSubscription'],
            ['startSubscription', 'parseSubscriptionLogin'],
            ['respondSubscription', 'parseSubscriptionSubmitted'],
            ['cancelSubscription', 'parseSubscriptionLogin'],
            ['signOutSubscription', 'parseSubscriptionModels'],
            ['refreshSubscription', 'parseSubscriptionModels'],
          ] as const) {
            const declaration = source.match(new RegExp(`export const ${method} =[^;]+;`))?.[0];
            if (declaration && !parsesWith(declaration, parser))
              found.push({
                file,
                specifier: method,
                rule: 'Subscription methods parse through the generated facade',
              });
          }
        }
      }
      if (PROVIDER_PREFERENCE_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(code) ||
          /\bas\s+(?:ModelSettingSaved|BackgroundModelSaved|BackgroundModelUndone|ModelFallbackSaved|HouseholdShared)\b/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'Provider preferences',
            rule: 'Provider preference clients have no local output validator or response assertion',
          });
        }
        if (file === 'web/src/data/provider-api.ts') {
          for (const [method, parser] of [
            ['setModelSetting', 'parseModelSettingSaved'],
            ['undoModelSetting', 'parseModelSettingSaved'],
            ['setBackgroundModel', 'parseBackgroundModelSaved'],
            ['undoBackgroundModel', 'parseBackgroundModelUndone'],
            ['setModelFallback', 'parseModelFallbackSaved'],
            ['undoModelFallback', 'parseModelFallbackSaved'],
            ['setSameModel', 'parseModelFallbackSaved'],
            ['shareWithHousehold', 'parseHouseholdShared'],
          ] as const) {
            const declaration = source.match(new RegExp(`export const ${method} =[^;]+;`))?.[0];
            if (declaration && !parsesWith(declaration, parser))
              found.push({
                file,
                specifier: method,
                rule: 'Provider preference methods parse through the generated facade',
              });
          }
        }
      }
      if (USAGE_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\bUsageSchema\b|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\bas\s+(?:Usage|Budget|Overall|V1Envelope)\b/.test(code) ||
          /\bas\s*\{[^}]*(?:\btotals|\boverall|\bbudgets|\bdaily)\??\s*:/.test(code) ||
          /\b(?:type|interface)\s+(?:Usage|Budget|Overall|DailyRow)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<)/.test(
            code,
          ) ||
          /\b(?:getV1|postV1)\s*<\s*(?:Usage|\{[^}]*(?:\btotals|\boverall|\bdaily)\??\s*:)/.test(
            code,
          ) ||
          /import\s*\{[^}]*\b(?:bool|int|list|maybe|num|optText|text)\b[^}]*\}\s*from\s*['"][^'"]*data\/schema/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'Usage',
            rule: 'Usage has no local output validator or response assertion',
          });
        }
        if (file === 'web/src/data/provider-api.ts') {
          for (const method of ['readUsage', 'setBudget', 'addFixedCost', 'removeFixedCost']) {
            const declaration = source.match(new RegExp(`export const ${method} =[^;]+;`))?.[0];
            if (declaration && !parsesWith(declaration, 'parseUsage'))
              found.push({
                file,
                specifier: method,
                rule: 'Usage methods parse through the generated facade',
              });
          }
        }
      }
      if (DOCTOR_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:Case|CaseDetail|DoctorPage|Event|Nightly|Doctor|DoctorRan|DoctorSettingsSaved|DoctorSkipped)Schema\b/.test(
            code,
          ) ||
          /\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(code) ||
          /\bas\s+(?:Doctor(?:Case|Ran|SettingsSaved|Skipped)?|CaseDetail|V1Envelope)\b/.test(
            code,
          ) ||
          /\b(?:type|interface)\s+(?:Doctor(?:Page|Case|Ran|SettingsSaved|Skipped)?|CaseDetail|DoctorEvent|Nightly)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<|&)/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\branNow|\bskipped|\benabled|\bchecked|\bsettings|\bcases|\bevents|\bauditId)\??\s*:/.test(
            code,
          ) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:Doctor\w*|\{[^}]*(?:\branNow|\bskipped|\bchecked|\bsettings|\bcases|\bevents|\bauditId)\??\s*:)/.test(
            code,
          ) ||
          /import\s*\{[^}]*\b(?:bool|int|list|maybe|num|optText|text)\b[^}]*\}\s*from\s*['"][^'"]*data\/schema/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'Doctor',
            rule: 'Doctor has no local output validator or response assertion',
          });
        }
        if (file === 'web/src/data/settings-api.ts') {
          for (const [method, parser] of [
            ['readDoctor', 'parseDoctor'],
            ['readDoctorCase', 'parseDoctorCase'],
            ['runDoctor', 'parseDoctorRan'],
            ['setDoctor', 'parseDoctorSettingsSaved'],
            ['skipDoctorRetry', 'parseDoctorSkipped'],
          ] as const) {
            const declaration = source.match(new RegExp(`export const ${method} =[^;]+;`))?.[0];
            if (declaration && !parsesWith(declaration, parser))
              found.push({
                file,
                specifier: method,
                rule: 'Doctor methods parse through the generated facade',
              });
          }
        }
      }
      if (VOICE_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\bVoiceSchema\b|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\{[^{}]*(?:\btext\??\s*:[^{}]*\bseconds\??\s*:|\bseconds\??\s*:[^{}]*\btext\??\s*:)/.test(
            code,
          ) ||
          /\{[^{}]*\bbrowser\??\s*:[^{}]*\breason\??\s*:/.test(code) ||
          /\b(?:type|interface)\s+(?:Voice(?:Settings|Provider|Transcript)?|BrowserVoice)\b[^;\n]*(?:Record\s*<|\[\s*\w+\s*:\s*string\s*\])/.test(
            code,
          ) ||
          /\btype\s+(?:VoiceSettings|VoiceProvider|VoiceTranscript|BrowserVoice)\s*=[^;\n]*&/.test(
            code,
          ) ||
          /\bas\s+(?:Voice(?:Transcript|Settings|Provider)?|BrowserVoice|V1Envelope)\b/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\btext\??\s*:|\bbrowser\??\s*:)/.test(code) ||
          /\breadV1\s*</.test(code)
        ) {
          found.push({
            file,
            specifier: 'Voice',
            rule: 'Voice has no local wire schema, copied speech result or response assertion',
          });
        }
      }
      if (WEB_SEARCH_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\bWebSearchSchema\b|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\{[^{}]*(?:\bprovider\??\s*:[^{}]*\bconnected\??\s*:|\bconnected\??\s*:[^{}]*\bprovider\??\s*:)/.test(
            code,
          ) ||
          /\b(?:type|interface)\s+WebSearch(?:Settings)?\b[^;\n]*(?:Record\s*<|\[\s*\w+\s*:\s*string\s*\])/.test(
            code,
          ) ||
          /\btype\s+WebSearch(?:Settings)?\s*=[^;\n]*&/.test(code) ||
          /\bas\s+(?:WebSearch(?:Settings)?|V1Envelope)\b/.test(code) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:WebSearch(?:Settings)?\b|\{[^}]*\bprovider\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'WebSearch',
            rule: 'Web search has no local wire schema, copied settings or response assertion',
          });
        }
      }
      if (HOME_ASSISTANT_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\bHomeAssistantSchema\b|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\{[^{}]*(?:\bhost\??\s*:[^{}]*\bconnected\??\s*:|\bconnected\??\s*:[^{}]*\bhost\??\s*:)/.test(
            code,
          ) ||
          /\b(?:type|interface)\s+HomeAssistant(?:Settings)?\b[^;\n]*(?:Record\s*<|\[\s*\w+\s*:\s*string\s*\])/.test(
            code,
          ) ||
          /\btype\s+HomeAssistant(?:Settings)?\s*=[^;\n]*&/.test(code) ||
          /\bas\s+(?:HomeAssistant(?:Settings)?|V1Envelope)\b/.test(code) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:HomeAssistant(?:Settings)?\b|\{[^}]*\bhost\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'HomeAssistant',
            rule: 'Home Assistant has no local wire schema, copied settings or response assertion',
          });
        }
      }
      if (RECORD_SEARCH_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n')
          .replace(
            file === 'web/src/search/search-params.ts'
              ? /export const searchPageParams = z\.object\(\{[^;]+;/
              : /$^/,
            '',
          );
        if (
          /\b(?:ResultSchema|EnvelopeSchema|SearchResultsSchema|SearchResultSchema)\b|\bimport\s*\{[^}]*\b(?:record|list)\b[^}]*\}\s*from\s*['"][^'"]*data\/schema['"]|\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(
            code,
          ) ||
          /\{[^{}]*\b(?:citation|compactionId)\??\s*:[^{}]*\b(?:anchor|snippet)\??\s*:/.test(
            code,
          ) ||
          /\b(?:type|interface)\s+Search(?:Result|Results|Kind)\b[^;\n]*(?:Record\s*<|\[\s*\w+\s*:\s*string\s*\])/.test(
            code,
          ) ||
          /\btype\s+Search(?:Result|Results)\s*=[^;\n]*&/.test(code) ||
          /\btype\s+SearchKind\s*=\s*\(?\s*typeof\s+SEARCH_KINDS\b/.test(code) ||
          /\bas\s+(?:Search(?:Result|Results|Envelope|EventEnvelope)|V1Envelope)\b/.test(code) ||
          /\bas\s*\{[^}]*\b(?:results|citation|compactionId)\??\s*:/.test(code) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:Search(?:Result|Results|Envelope|EventEnvelope)\b|\{[^}]*\bresults\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'SearchResults',
            rule: 'Record search has no local wire schema, copied result or response assertion',
          });
        }
      }
      if (BOT_NAME_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:Mention|Renamed|Applied|Mentions|AliasReleased|BotRenamed|MentionsApplied)Schema\b/.test(
            code,
          ) ||
          /\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(code) ||
          /\bimport\s*\{[^}]*\b(?:record|list|bool|int|optText|text)\b[^}]*\}\s*from\s*['"][^'"]*data\/(?:schema|parse-values)['"]/.test(
            code,
          ) ||
          /\{[^{}]*\bkind\??\s*:[^{}]*\beditable\??\s*:/.test(code) ||
          /\b(?:type|interface)\s+(?:Mention|Renamed|Applied|AppliedResult|BotRenamed|AliasReleased|Mentions|MentionsApplied)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<|&|\[\s*\w+\s*:\s*string\s*\])/.test(
            code,
          ) ||
          /\bas\s+(?:Mention|Renamed|Applied|AppliedResult|BotRenamed|AliasReleased|Mentions|MentionsApplied|V1Envelope)\b/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\bauditId\??\s*:|\bmentions\??\s*:|\bapplied\??\s*:)/.test(code) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:BotRenamed|AliasReleased|Mentions|MentionsApplied|Renamed|AppliedResult|V1Envelope)\b/.test(
            code,
          ) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*\{[^}]*(?:\bauditId\??\s*:|\bmentions\??\s*:|\bapplied\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'BotNames',
            rule: 'Bot names have no local wire schema, copied output or response assertion',
          });
        }
      }
      if (LIBRARY_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:LibraryRowSchema|BotArtifactsSchema|ArtifactsSchema|Library(?:List|Saved|Removed|Deleted)Schema)\b/.test(
            code,
          ) ||
          /\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(code) ||
          /\bimport\s*\{[^}]*\b(?:record|list|bool|int|optText|text)\b[^}]*\}\s*from\s*['"][^'"]*data\/(?:schema|parse-values)['"]/.test(
            code,
          ) ||
          /\bas\s+(?:Library(?:List|Saved|Removed|Deleted)|V1Envelope)\b/.test(code) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:Library(?:List|Saved|Removed|Deleted)|\{[^}]*(?:\bartifacts|\bname|\bremoved|\bdeleted)\??\s*:)/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\bartifacts|\bremoved|\bdeleted)\??\s*:/.test(code) ||
          /\b(?:type|interface)\s+Library(?:List|Saved|Removed|Deleted)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<|&)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'Library',
            rule: 'Library has no local wire schema, copied output or response assertion',
          });
        }
      }
      if (GENERAL_SETTINGS_CLIENTS.has(file)) {
        if (file === 'web/src/data/settings-api.ts') {
          for (const [method, parser] of [
            ['setTimezone', 'parseTimezoneSaved'],
            ['setViewSettings', 'parseViewSettings'],
            ['answerSettingCard', 'parseSettingCard'],
            ['cancelSettingCard', 'parseSettingCardCancelled'],
            ['changePreference', 'parsePreferenceChanged'],
            ['undoPreference', 'parsePreferenceUndone'],
            ['applyBotsModel', 'parseBotsModelApplied'],
            ['undoBotsModel', 'parsePreferenceUndone'],
            ['answerQuestion', 'parseQuestionAnswered'],
            ['stepOnboarding', 'parseOnboardingStepped'],
          ] as const) {
            const declaration = source.match(new RegExp(`export const ${method} =[^;]+;`))?.[0];
            if (declaration && !parsesWith(declaration, parser))
              found.push({
                file,
                specifier: method,
                rule: 'General settings methods parse through the generated facade',
              });
          }
        }
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:TimezoneSaved|ViewSettings)Schema\b/.test(code) ||
          /\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(code) ||
          /\bimport\s*\{[^}]*\b(?:record|list|bool|int|optText|text)\b[^}]*\}\s*from\s*['"][^'"]*data\/(?:schema|parse-values)['"]/.test(
            code,
          ) ||
          /\b(?:type|interface)\s+(?:TimezoneSaved|ViewSettings)\b[^;\n]*(?:\{|extends\b|Record\s*<|&)/.test(
            code,
          ) ||
          /\{[^{}]*\btimezone\??\s*:[^{}]*\bauditId\??\s*:/.test(code) ||
          /\bas\s+(?:TimezoneSaved|ViewSettings)\b/.test(code) ||
          /\bas\s*\{[^}]*(?:\btimezone|\bnerdView|\bauditId)\??\s*:/.test(code) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:TimezoneSaved|ViewSettings|\{[^}]*(?:\btimezone|\bnerdView|\bauditId)\??\s*:)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'GeneralSettings',
            rule: 'General settings has no local wire schema, copied output or response assertion',
          });
        }
      }
      if (PAGE_CLIENTS.has(file)) {
        const code = source
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
          .join('\n');
        if (
          /\b(?:PageSchema|PagesResponse|SettingsResponse|Page(?:Record|List|One|Settings)Schema)\b/.test(
            code,
          ) ||
          /\b(?:const|let)\s+\w+\s*=\s*\w+\.(?:looseObject|strictObject|object)\s*\(/.test(code) ||
          /\bimport\s*\{[^}]*\b(?:record|list|bool|int|num|optText|text)\b[^}]*\}\s*from\s*['"][^'"]*data\/(?:schema|parse-values)['"]/.test(
            code,
          ) ||
          /\bas\s+(?:Page(?:Record|List|One|Settings)|PagesResponse|SettingsResponse|V1Envelope)\b/.test(
            code,
          ) ||
          /\bas\s*\{[^}]*(?:\bpages|\bpage|\bexpiryDays)\??\s*:/.test(code) ||
          /\b(?:getV1|postV1|readV1)\s*<\s*(?:Page(?:Record|List|One|Settings)|\{[^}]*(?:\bpages|\bpage|\bexpiryDays)\??\s*:)/.test(
            code,
          ) ||
          /\b(?:type|interface)\s+(?:Page(?:Record|List|One|Settings)|PagesResponse|SettingsResponse)\b[^;\n]*(?:=\s*\{|extends\b|Record\s*<|&)/.test(
            code,
          )
        ) {
          found.push({
            file,
            specifier: 'Pages',
            rule: 'Pages has no local wire schema, copied output or response assertion',
          });
        }
      }
      for (const line of source.split('\n')) {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
        if (
          (CONNECTION_CLIENTS.has(file) || file === 'web/src/data/settings-data.ts') &&
          (/\bConnectionSchema\b|\b(?:const|type|interface)\s+Connection\b|['"]\/api\/settings\/connection['"]/.test(
            line,
          ) ||
            /\bConnection\b.*\bfrom\s+['"][^'"]*settings-data/.test(line) ||
            (file !== 'web/src/data/settings-api.ts' &&
              /['"]\/api\/v1\/settings\/connection['"]/.test(line)))
        ) {
          found.push({
            file,
            specifier: 'Connection',
            rule: 'Connection has no local wire schema or legacy caller',
          });
        }
        for (const match of line.matchAll(SPECIFIER)) {
          const specifier = match[2]!;
          const rule = rulesFor(file, specifier, root);
          if (rule) found.push({ file, specifier, rule });
        }
      }
    }
  }
  return found;
}

export function boundaryProblems(
  found: readonly Violation[],
  baseline: ReadonlySet<string>,
): string[] {
  const key = (v: Violation) => `${v.file} -> ${v.specifier} [${v.rule}]`;
  const current = new Set(found.map(key));
  return [
    ...[...current]
      .filter((entry) => !baseline.has(entry))
      .map((entry) => `new forbidden import: ${entry}`),
    ...[...baseline]
      .filter((entry) => !current.has(entry))
      .map((entry) => `fixed, so remove it from scripts/module-boundaries-baseline.json: ${entry}`),
  ];
}

const SERVER_DOMAINS = new Set(
  LAYER_ORDER.filter((layer) => !layer.includes('/') && layer !== 'contracts'),
);
const ROOT_ENTRY = 'server.mjs';
const CODE = /\.(?:mjs|cjs|js|ts|mts)$/;

export function layoutProblems(root: string): string[] {
  const problems: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && CODE.test(entry.name) && entry.name !== ROOT_ENTRY) {
      problems.push(
        `${entry.name} is a backend module at the repository root; put it in the server/ folder of its domain.`,
      );
    }
  }
  if (!existsSync(resolve(root, 'server'))) return problems;
  for (const entry of readdirSync(resolve(root, 'server'), { withFileTypes: true })) {
    if (entry.isDirectory() && !SERVER_DOMAINS.has(entry.name))
      problems.push(
        `server/${entry.name}/ has no layer; use an existing domain or register the new layer in scripts/check-layers.ts.`,
      );
    else if (entry.isDirectory() && !existsSync(resolve(root, 'server', entry.name, 'index.ts')))
      problems.push(`server/${entry.name}/ needs an index.ts as its public entry point.`);
    else if (entry.isFile() && CODE.test(entry.name) && entry.name !== 'index.ts')
      problems.push(
        `server/${entry.name} sits outside a module folder; put it in the folder of its domain.`,
      );
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = violationsIn(here);
  const baseline = new Set(
    z
      .array(z.string().min(1))
      .parse(
        JSON.parse(readFileSync(resolve(here, 'scripts/module-boundaries-baseline.json'), 'utf8')),
      ),
  );
  if (process.argv.includes('--write-baseline')) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(
      resolve(here, 'scripts/module-boundaries-baseline.json'),
      `${JSON.stringify([...new Set(found.map((v) => `${v.file} -> ${v.specifier} [${v.rule}]`))].sort(), null, 2)}\n`,
    );
  } else {
    const problems = [...layoutProblems(here), ...boundaryProblems(found, baseline)];
    if (problems.length) throw new Error(`Module boundary problems:\n${problems.join('\n')}`);
    console.log(
      `Module boundaries hold: ${found.length} forbidden imports, all in the baseline (it may only shrink). The layer rules are in scripts/check-layers.ts.`,
    );
  }
}
