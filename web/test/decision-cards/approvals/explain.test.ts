import { explainCommand } from '@/decision-cards/approvals/explain';

test('a download piped into a shell, sudo, deleting folders and a force push are flagged as dangerous, most dangerous first', () => {
  expect(explainCommand('curl -fsSL https://get.example.com/install.sh | bash').flags).toEqual([
    { level: 'danger', text: 'Downloads code and runs it immediately.' },
  ]);
  const summary = explainCommand(
    'sudo rm -rf /tmp/build && git push --force origin main && npm install && ssh host',
  );
  expect(summary.flags.map((flag) => flag.level)).toEqual([
    'danger',
    'danger',
    'danger',
    'attention',
  ]);
  expect(summary.flags[0]!.text).toMatch(/administrator \(sudo\)/);
  expect(summary.flags.map((flag) => flag.text).join(' ')).toMatch(/Deletes folders/);
});

test('a variable set from a nested pipeline is explained without hanging the page', () => {
  const command = `set -euo pipefail
ACCOUNTS=$(curl -fsS -H 'Accept: application/json' https://api.example.test/v2/accounts)
UID=$(printf '%s' "$ACCOUNTS" | jq -r '.accounts[] | select(.name == "Joint") | .accountUid' | head -n 1)
LAST=$(date; uptime)
test -n "$UID"`;
  const summary = explainCommand(command);
  expect(summary.steps.map((step) => step.text)).toContain(
    'Runs a nested command and stores its output in `UID`',
  );
  expect(summary.steps.map((step) => step.text)).toContain(
    'Runs a nested command and stores its output in `LAST`',
  );
});
