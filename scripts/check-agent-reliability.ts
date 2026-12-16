import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readOnlyCliTarget } from '../server/computers/computer-crossings.ts';
import { findMemoryConflicts } from '../server/memory/memory-conflicts.ts';
import { GRANT_EXPIRIES, grantExpiry } from '../server/policy/grant-expiry.ts';
import { initiativeAllows } from '../server/policy/initiative.ts';
import { codeModeCallable, hasInteractiveApproval } from '../server/policy/index.ts';
import { BOT_OPERATING_PRINCIPLES } from '../server/runtime/bot-operating-principles.ts';
import { CORE_TOOLS } from '../server/runtime/core-tools.ts';
import { NATIVE_PACK } from '../server/skills/native-pack.ts';
import {
  WEB_READ_LIMITS,
  isBlockedMetadataOrRouter,
  isHomeHost,
  readUrl,
} from '../server/tools/web-read.ts';
import { canonicalRedirect } from '../server/trust/given-addresses.ts';
import { MAIN_BOT_ROLE } from '../server/work/helper-roles.ts';
import { inlineChildDeadline } from '../server/work/tools.ts';

const root = fileURLToPath(new URL('../', import.meta.url));

function readText(repoRoot: string, rel: string): string {
  return readFileSync(resolve(repoRoot, rel), 'utf8');
}

export function agentReliabilityProblems(repoRoot = root): string[] {
  const problems: string[] = [];

  for (const rel of ['server/conversation/chats.ts', 'server/work/tools.ts']) {
    const src = readText(repoRoot, rel);
    if (/thinkingLevel:\s*['"]low['"](?!\s*\|)/.test(src))
      problems.push(
        `${rel}: hardcoded thinkingLevel: 'low' violates D-1207 (must default to 'medium' or higher).`,
      );
    if (!/thinkingLevel:\s*['"](?:medium|high)['"]/.test(src))
      problems.push(`${rel}: missing default thinkingLevel of 'medium' or 'high' (D-1207).`);
  }
  const promptInput = readText(repoRoot, 'server/conversation/prompt/prompt-input.ts');
  if (!/setRunReasoning\??\.\(/.test(promptInput) && !promptInput.includes('setRunReasoning('))
    problems.push(
      'server/conversation/prompt/prompt-input.ts: missing dynamic high-reasoning elevation (D-1207).',
    );
  if (!promptInput.includes("'high'"))
    problems.push(
      'server/conversation/prompt/prompt-input.ts: missing high reasoning target (D-1207).',
    );

  const requiredCoreTools = [
    'ask_user',
    'resolve_user_request',
    'web_search',
    'web_read',
    'remember',
    'remember_about_you',
    'result_read',
    'run_outcome',
    'helper_report',
    'cloud_acquire',
    'cloud_action',
    'cloud_request_takeover',
    'code_mode',
    'computer_run',
    'mail_search',
    'native_agent',
    'publish_page',
  ];
  for (const toolName of requiredCoreTools) {
    if (!CORE_TOOLS.has(toolName))
      problems.push(`server/runtime/core-tools.ts: CORE_TOOLS must include ${toolName} (D-1207).`);
  }
  if (!initiativeAllows('mail_search')) {
    problems.push(
      'server/policy/initiative.ts: initiativeAllows must permit mail_search so mail arrival watches can inspect new messages.',
    );
  }
  if (!initiativeAllows('code_mode')) {
    problems.push(
      'server/policy/initiative.ts: initiativeAllows must permit code_mode so scheduled and unattended runs can execute routine scripts.',
    );
  }
  if (
    !codeModeCallable('web_search') ||
    !codeModeCallable('mail_search') ||
    !codeModeCallable('home_assistant', { action: 'states' }) ||
    codeModeCallable('home_assistant', { action: 'call' }) ||
    codeModeCallable('gmail_send') ||
    codeModeCallable('computer_run') ||
    codeModeCallable('code_mode')
  ) {
    problems.push(
      'server/policy/code-mode-callers.ts: codeModeCallable must allow deterministic read/compute tools and block external sends, writes, interactive approvals, and recursive code_mode calls.',
    );
  }

  const evidenceSkill = NATIVE_PACK.find((s) => s.id === 'evidence-research');
  if (!evidenceSkill) {
    problems.push('server/skills/native-pack.ts: missing bundled evidence-research skill.');
  } else {
    if (/ask the person one question about it before you narrow/i.test(evidenceSkill.body))
      problems.push(
        'server/skills/native-pack.ts: evidence-research must not re-introduce superseded D-1017 ask-before-narrowing rule.',
      );
    if (!/independent/i.test(evidenceSkill.body))
      problems.push(
        'server/skills/native-pack.ts: evidence-research must instruct consulting independent rankings/test labs (D-1207).',
      );
  }

  if (
    /Use 3 to 6 targeted searches and primary-page reads to gather solid evidence, then stop/i.test(
      BOT_OPERATING_PRINCIPLES,
    )
  )
    problems.push(
      'server/runtime/bot-operating-principles.ts: must not cap deep comparison research to 3 to 6 calls (D-1207).',
    );
  if (
    /pacingHint|finish .* in \d+ to \d+ calls/i.test(
      readText(repoRoot, 'server/runtime/tool-wrapper-output.ts'),
    )
  )
    problems.push('Tool results must not tell bots to finish research early (D-1223).');
  const researchBudget = /\d+\s+(?:total|tool)\s+calls|budget your research/i;
  if (researchBudget.test(BOT_OPERATING_PRINCIPLES))
    problems.push(
      'server/runtime/bot-operating-principles.ts: must not give research a call budget (D-1223).',
    );
  if (evidenceSkill && researchBudget.test(evidenceSkill.body))
    problems.push(
      'server/skills/native-pack.ts: evidence-research must not give research a call budget (D-1223).',
    );
  const routineSkill = NATIVE_PACK.find((s) => s.id === 'routine-scripts');
  if (!routineSkill) {
    problems.push('server/skills/native-pack.ts: missing bundled routine-scripts skill.');
  }
  if (
    !/independent/i.test(BOT_OPERATING_PRINCIPLES) ||
    !/helper_run/i.test(BOT_OPERATING_PRINCIPLES) ||
    !/cloud_acquire/i.test(BOT_OPERATING_PRINCIPLES) ||
    !/code_mode/i.test(BOT_OPERATING_PRINCIPLES)
  )
    problems.push(
      'server/runtime/bot-operating-principles.ts: must preserve deep research, direct-research, own-computer form-filling, and code_mode routine-script guidance (D-1207).',
    );

  const browseProto =
    readText(repoRoot, 'workers/protocol/computer-browse.ts') +
    '\n' +
    readText(repoRoot, 'workers/protocol/computer-browse-snippets.ts');
  if (
    !browseProto.includes('selectOption') ||
    !browseProto.includes('formEls') ||
    !browseProto.includes('pickVisible') ||
    !browseProto.includes('COMPACT_SNAPSHOT') ||
    !browseProto.includes('action.fields')
  )
    problems.push(
      'workers/protocol/computer-browse.ts: browse must keep <select> dropdowns, form-first controls, visible-first resolution, compact snapshots, and batch fields fill (D-1207).',
    );

  const stallWatch = readText(repoRoot, 'server/runtime/stall-watch.ts');
  if (!stallWatch.includes("'slice_budget'"))
    problems.push(
      'server/runtime/stall-watch.ts: must ignore slice_budget errors so parallel calls at the slice boundary do not trigger false stall hand-offs (D-1207).',
    );
  if (!stallWatch.includes("createHash('sha256')"))
    problems.push(
      'server/runtime/stall-watch.ts: must hash full canonical tool arguments instead of prefix-clipping at argChars so distinct mail_read calls never trigger false stalls.',
    );

  if (
    !hasInteractiveApproval('phone_call_outbound') ||
    !hasInteractiveApproval('computer_run') ||
    hasInteractiveApproval('web_search')
  )
    problems.push(
      'server/policy/tool-sinks.ts: hasInteractiveApproval must declaratively cover interactive approval tools without including ordinary read tools.',
    );
  const executorSrc = readText(repoRoot, 'server/runtime/tool-wrapper-execute.ts');
  if (!executorSrc.includes('hasInteractiveApproval'))
    problems.push(
      'server/runtime/tool-wrapper-execute.ts: must route interactive approval tools via hasInteractiveApproval rather than a hardcoded name list.',
    );

  if (
    !readOnlyCliTarget('gh pr list --repo planetaryescape/mxr --state open') ||
    !readOnlyCliTarget('gh api repos/planetaryescape/mxr/rules/branches/main') ||
    readOnlyCliTarget('gh api repos/o/r/issues -f title=x') ||
    readOnlyCliTarget('mxr send --to a@example.test --subject hi')
  )
    problems.push(
      'server/computers/computer-crossings.ts: readOnlyCliTarget must allow read-only gh/mxr inspection and reject mutating flags or sends.',
    );

  if (
    !canonicalRedirect(
      'https://www.zoho.eu/mail/help/adminconsole/catch-all-setup.html',
      'https://www.zoho.com/mail/help/adminconsole/catch-all-setup.html',
    ) ||
    canonicalRedirect(
      'https://www.zoho.eu/mail/help/adminconsole/catch-all-setup.html?token=secret',
      'https://www.zoho.com/mail/help/adminconsole/catch-all-setup.html?token=secret',
    ) ||
    canonicalRedirect(
      'https://www.zoho.eu/mail/help/a.html',
      'https://evil.example/mail/help/a.html',
    )
  )
    problems.push(
      'server/trust/given-addresses.ts: canonicalRedirect must allow queryless same-brand regional ICANN redirects while rejecting query-bearing or cross-brand redirects.',
    );

  const now = 1_000_000;
  if (inlineChildDeadline(now + 600_000, now) >= now + 600_000 - 30_000)
    problems.push(
      'server/work/tools.ts: inlineChildDeadline must reserve a parent synthesis window before the parent deadline.',
    );

  if (/For such side work a helper is the default/i.test(MAIN_BOT_ROLE))
    problems.push(
      'server/work/helper-roles.ts: MAIN_BOT_ROLE must not default primary research/comparisons to helper_run (D-1207).',
    );

  if (WEB_READ_LIMITS.textChars < 32 * 1024)
    problems.push(
      `server/tools/web-read.ts: WEB_READ_LIMITS.textChars (${WEB_READ_LIMITS.textChars}) must be >= 32768 (D-1207).`,
    );
  if (WEB_READ_LIMITS.fetchBytes < 2 * 1024 * 1024)
    problems.push(
      `server/tools/web-read.ts: WEB_READ_LIMITS.fetchBytes (${WEB_READ_LIMITS.fetchBytes}) must be >= 2 MiB (D-1207).`,
    );

  for (const allowedUrl of [
    'http://firecrawl.local:3002/',
    'https://service.lan/health',
    'http://192.168.1.50:3000/health',
    'http://100.64.0.15:8080/status',
    'http://localhost:3000/health',
  ]) {
    if (!readUrl(allowedUrl))
      problems.push(
        `server/tools/web-read.ts: readUrl must allow home endpoint ${allowedUrl} (D-1207).`,
      );
  }
  for (const allowedHost of [
    'firecrawl.local',
    'service.lan',
    'nas.home',
    'api.internal',
    'node.example-tailnet.ts.net',
    '192.168.1.50',
    '100.64.0.15',
  ]) {
    if (!isHomeHost(allowedHost))
      problems.push(`server/tools/web-read.ts: isHomeHost must accept ${allowedHost} (D-1207).`);
  }
  if (
    !isHomeHost('firecrawl.home.example', ['home.example']) ||
    isHomeHost('firecrawl.home.example', [])
  ) {
    problems.push(
      'server/tools/web-read.ts: isHomeHost must honour BOTROOM_HOME_DOMAINS without hardcoding private domains.',
    );
  }
  for (const blockedIp of [
    '169.254.169.254',
    '192.168.1.1',
    '192.168.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '0.0.0.0',
    'fd00:ec2::254',
    'fe80::1',
  ]) {
    if (!isBlockedMetadataOrRouter(blockedIp))
      problems.push(
        `server/tools/web-read.ts: isBlockedMetadataOrRouter must block ${blockedIp} (D-1207).`,
      );
  }

  const nft = readText(repoRoot, 'workers/host/egress-guard.nft');
  if (!nft.includes('3000-19999') || !nft.includes('100.64.0.0/10'))
    problems.push(
      'workers/host/egress-guard.nft: must allow home LAN/Tailscale service ports 80, 443, 3000-19999 (D-1207).',
    );
  if (!nft.includes('169.254.0.0/16') || !nft.includes('192.168.1.1'))
    problems.push(
      'workers/host/egress-guard.nft: must keep cloud metadata and router gateway drops (D-1207).',
    );

  const homeSearch = readText(repoRoot, 'server/tools/home-backed-search.ts');
  if (!homeSearch.includes("'no_key'"))
    problems.push(
      "server/tools/home-backed-search.ts: HomeBackedSearch must fall back on 'no_key' (D-1207).",
    );

  const workerFiles = readText(repoRoot, 'workers/agent/files.ts');
  if (!/FILE_LIMIT\s*=\s*256\s*\*\s*1024/.test(workerFiles))
    problems.push('workers/agent/files.ts: FILE_LIMIT must remain at least 256 KiB (D-1207).');

  const hostActions = readText(repoRoot, 'server/computers/host-actions.ts');
  if (/result\.text\.slice\(\s*0\s*,\s*4000\s*\)/.test(hostActions))
    problems.push(
      'server/computers/host-actions.ts: browse.read must not truncate text to 4000 chars (D-1207).',
    );

  const toolDecisions = readText(repoRoot, 'server/policy/tool-decisions.ts');
  if (!toolDecisions.includes('isPublicLookupTool'))
    problems.push(
      'server/policy/tool-decisions.ts: must allow private-tainted public lookups without paranoia cards (D-1207).',
    );

  const connWrites = readText(repoRoot, 'server/policy/connection-writes.ts');
  if (!connWrites.includes('OWN_ACCOUNT_WRITES') || !connWrites.includes('Boolean(ownMail)'))
    problems.push(
      'server/policy/connection-writes.ts: must allow own-account writes and own-address emails directly without cards (D-1207).',
    );

  for (const [sink, classes] of Object.entries(GRANT_EXPIRIES)) {
    for (const [dataClass, rule] of Object.entries(classes)) {
      if (!rule.options.includes('none') || grantExpiry(sink, dataClass, 'none') !== null)
        problems.push(
          `server/policy/grant-expiry.ts: ${sink}/${dataClass} must allow 'none' (Until you revoke it) (D-1207).`,
        );
    }
  }

  const dateConflict = findMemoryConflicts(
    [{ id: 'n1', title: 'Travel policy', text: 'Annual travel policy renews on 14 November.' }],
    'My annual travel policy renews on 29 December.',
  );
  const allergyConflict = findMemoryConflicts(
    [{ id: 'n2', title: 'Allergy', text: 'Daughter has a severe peanut allergy.' }],
    'Daughter has no peanut allergy anymore.',
  );
  if (!dateConflict.length || !allergyConflict.length)
    problems.push(
      'server/memory/memory-conflicts.ts: findMemoryConflicts must catch direct date and allergy contradictions (D-1207).',
    );

  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = agentReliabilityProblems(root);
  if (problems.length) {
    console.error(
      `Agent reliability invariant check failed (${problems.length}):\n${problems.join('\n')}`,
    );
    process.exitCode = 1;
  } else {
    console.log('Agent reliability invariants hold (D-1207).');
  }
}
