import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const apple = join(import.meta.dirname, '..');
const readTrimmed = (path) => (existsSync(path) ? readFileSync(path, 'utf8').trim() : '');
const readLocalXcconfig = (key) => {
  const path = join(apple, 'Config', 'Local.xcconfig');
  if (!existsSync(path)) return '';
  const match = readFileSync(path, 'utf8').match(new RegExp(`^\\s*${key}\\s*=\\s*([^\\s/]+)`, 'm'));
  return match ? match[1].trim() : '';
};

const BUNDLE_ID =
  process.env.BOTROOM_APP_BUNDLE_ID?.trim() ||
  readLocalXcconfig('BOTROOM_APP_BUNDLE_ID') ||
  'xyz.planetaryescape.Botroom';
const TEAM_ID =
  process.env.BOTROOM_DEVELOPMENT_TEAM?.trim() ||
  process.env.ASC_TEAM_ID?.trim() ||
  readTrimmed(join(homedir(), '.config', 'botroom-release', 'team-id')) ||
  readLocalXcconfig('BOTROOM_DEVELOPMENT_TEAM');
if (!TEAM_ID || TEAM_ID === 'TEAMID1234') {
  throw new Error(
    'Set BOTROOM_DEVELOPMENT_TEAM (or put your Apple Team ID in ~/.config/botroom-release/team-id or apple/Config/Local.xcconfig)',
  );
}
const GROUP = process.env.BOTROOM_TESTFLIGHT_GROUP?.trim() || 'Household';
const notes = process.argv[2];
if (!notes || /bug fixes and improvements/i.test(notes)) {
  throw new Error('pass the What to test notes; "bug fixes and improvements" is refused');
}

const out = join(apple, '.build', 'release');
mkdirSync(out, { recursive: true });
const stamp = process.env.RELEASE_STAMP ?? new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const reuse = Boolean(process.env.RELEASE_STAMP);
const issuerId =
  process.env.ASC_ISSUER_ID?.trim() ||
  readTrimmed(join(homedir(), '.config', 'botroom-release', 'asc-issuer-id'));
if (issuerId && !process.env.ASC_ISSUER_ID) process.env.ASC_ISSUER_ID = issuerId;
const keyId =
  process.env.ASC_KEY_ID?.trim() ||
  readTrimmed(join(homedir(), '.config', 'botroom-release', 'asc-key-id'));
if (keyId && !process.env.ASC_KEY_ID) process.env.ASC_KEY_ID = keyId;
if (keyId && !process.env.ASC_KEY_PATH) {
  process.env.ASC_KEY_PATH = join(homedir(), '.appstoreconnect', 'private_keys', `AuthKey_${keyId}.p8`);
}
const { asc } = await import('./asc.mjs');
const authArgs = ['-allowProvisioningUpdates', '-authenticationKeyPath', process.env.ASC_KEY_PATH,
  '-authenticationKeyID', process.env.ASC_KEY_ID, '-authenticationKeyIssuerID', issuerId];
const env = { ...process.env, PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH}` };
const run = (cmd, args, extra = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: apple, env: { ...env, ...extra } });
const resolveBuildWrapper = () => {
  const configured = process.env.BOTROOM_BUILD_WRAPPER;
  if (configured !== undefined) {
    const trimmed = configured.trim();
    if (!trimmed || trimmed.toLowerCase() === 'none') return [];
    return trimmed.split(/\s+/);
  }
  const probe = spawnSync('which', ['agent-work'], { env, stdio: 'ignore' });
  return probe.status === 0 ? ['agent-work', 'run', '--'] : [];
};
const buildWrapper = resolveBuildWrapper();
const runXcodebuild = (args, extra = {}) => {
  if (buildWrapper.length === 0) return run('xcodebuild', args, extra);
  return run(buildWrapper[0], [...buildWrapper.slice(1), 'xcodebuild', ...args], extra);
};
const must = (result, what) => {
  if (result.status >= 300) throw new Error(`${what}: ${result.status} ${JSON.stringify(result.json?.errors ?? result.json)}`);
  return result.json;
};

const app = must(await asc('GET', `/v1/apps?filter[bundleId]=${BUNDLE_ID}`), 'read app').data[0];
if (!app) {
  let bundle = must(await asc('GET', `/v1/bundleIds?filter[identifier]=${BUNDLE_ID}`), 'read bundle id').data[0];
  if (!bundle) {
    bundle = must(await asc('POST', '/v1/bundleIds', { data: { type: 'bundleIds', attributes: { identifier: BUNDLE_ID, name: 'Botroom', platform: 'UNIVERSAL' } } }), 'register bundle id').data;
    console.log('registered', BUNDLE_ID);
  }
  throw new Error(`no App Store Connect app for ${BUNDLE_ID}: create it at https://appstoreconnect.apple.com/apps (New App, iOS and macOS)`);
}

if (!reuse) {
  writeFileSync(join(apple, 'Botroom', 'WhatsNew.txt'), `${notes.trim()}\n`);
  run('xcodegen', ['generate']);
}
const internalOnly = process.env.BOTROOM_APP_STORE_ELIGIBLE !== '1';
writeFileSync(join(out, 'ExportOptions.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>${TEAM_ID}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
  <key>testFlightInternalTestingOnly</key><${internalOnly ? 'true' : 'false'}/>
</dict></plist>`);
for (const [platform, destination] of [['ios', 'generic/platform=iOS'], ['macos', 'generic/platform=macOS']]) {
  const archive = join(out, `Botroom-${platform}-${stamp}.xcarchive`);
  if (!reuse) runXcodebuild(['archive', '-project', 'Botroom.xcodeproj', '-scheme', 'Botroom', '-configuration', 'Release',
    '-destination', destination, '-archivePath', archive, '-derivedDataPath', join(out, 'dd'), '-jobs', '5', '-skipPackagePluginValidation',
    '-xcconfig', join(apple, 'Config', 'CompileCache.xcconfig'), `BOTROOM_DEVELOPMENT_TEAM=${TEAM_ID}`, `BOTROOM_APP_BUNDLE_ID=${BUNDLE_ID}`,
    `CURRENT_PROJECT_VERSION=${stamp}`, ...authArgs]);
  if (platform === 'macos') {
    const bin = join(archive, 'Products', 'Applications', 'Botroom.app', 'Contents', 'Resources', 'bin');
    if (existsSync(join(bin, 'botroom')) || existsSync(join(bin, 'SKILL.md'))) {
      throw new Error('The Mac archive contains the optional CLI or its guide. Rebuild the archive before uploading.');
    }
  }
  runXcodebuild(['-exportArchive', '-archivePath', archive, '-exportOptionsPlist', join(out, 'ExportOptions.plist'),
    '-exportPath', join(out, `export-${platform}`), ...authArgs], buildWrapper.length > 0 ? { AGENT_WORK_LANE: 'light', AGENT_WORK_IDLE_SECONDS: '0' } : {});
  console.log('uploaded', platform, stamp);
}

const deadline = Date.now() + 60 * 60 * 1000;
let builds = [];
while (Date.now() < deadline) {
  builds = must(await asc('GET', `/v1/builds?filter[app]=${app.id}&filter[version]=${stamp}&include=preReleaseVersion&limit=10`), 'read builds').data;
  if (builds.length >= 2 && builds.every(build => build.attributes.processingState === 'VALID')) break;
  const failed = builds.find(build => ['FAILED', 'INVALID'].includes(build.attributes.processingState));
  if (failed) throw new Error(`build ${failed.id} is ${failed.attributes.processingState}`);
  console.log('processing', builds.map(build => build.attributes.processingState).join(', ') || 'not visible yet');
  await new Promise(resolve => setTimeout(resolve, 30_000));
}
if (!(builds.length >= 2 && builds.every(build => build.attributes.processingState === 'VALID'))) throw new Error('builds still processing after 60 minutes');
for (const build of builds) {
  const localizations = must(await asc('GET', `/v1/builds/${build.id}/betaBuildLocalizations`), 'read notes').data;
  const existing = localizations.find(l => l.attributes.locale === 'en-GB') ?? localizations[0];
  if (existing) must(await asc('PATCH', `/v1/betaBuildLocalizations/${existing.id}`, { data: { type: 'betaBuildLocalizations', id: existing.id, attributes: { whatsNew: notes } } }), 'update notes');
  else must(await asc('POST', '/v1/betaBuildLocalizations', { data: { type: 'betaBuildLocalizations', attributes: { locale: 'en-GB', whatsNew: notes }, relationships: { build: { data: { type: 'builds', id: build.id } } } } }), 'write notes');
}

let group = must(await asc('GET', `/v1/apps/${app.id}/betaGroups?limit=50`), 'read groups').data.find(g => g.attributes.name === GROUP);
if (group && !group.attributes.hasAccessToAllBuilds) {
  must(await asc('POST', `/v1/betaGroups/${group.id}/relationships/builds`, { data: builds.map(build => ({ type: 'builds', id: build.id })) }), 'add the builds to the group');
}
if (!group) {
  group = must(await asc('POST', '/v1/betaGroups', { data: { type: 'betaGroups', attributes: { name: GROUP, isInternalGroup: true, hasAccessToAllBuilds: true }, relationships: { app: { data: { type: 'apps', id: app.id } } } } }), 'create group').data;
  console.log('created internal group', GROUP);
}
const members = must(await asc('GET', `/v1/betaGroups/${group.id}/betaTesters?limit=50`), 'read testers').data.map(t => t.attributes.email);
for (const email of (process.env.BOTROOM_TESTERS ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
  if (members.includes(email)) continue;
  must(await asc('POST', '/v1/betaTesters', { data: { type: 'betaTesters', attributes: { email }, relationships: { betaGroups: { data: [{ type: 'betaGroups', id: group.id }] } } } }), `add tester ${email}`);
  console.log('invited', email);
}
console.log(`TestFlight: build ${stamp} is ready for ${GROUP}`);
