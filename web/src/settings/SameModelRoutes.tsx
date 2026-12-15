import { useState } from 'react';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { Switch } from '@/components/ui/switch';
import { setSameModel, type Fallback } from '@/data';
import { Row } from '@/forms';
import type { useAction } from '@/forms';

export function SameModelRow({
  sameModel,
  action,
}: {
  sameModel: NonNullable<Fallback['sameModel']>;
  action: ReturnType<typeof useAction>;
}) {
  const { refresh } = useWorkspace();
  const toast = useToast();
  const [saving, setSaving] = useState<boolean | null>(null);
  const save = (next: boolean, expectedRevision: number) =>
    action.run('same-model', async () => {
      setSaving(next);
      try {
        const result = await setSameModel({ sameModel: next, expectedRevision });
        await refresh();
        const revision = result.sameModel?.revision;
        toast.show(
          next
            ? 'Same model tried through your other providers first'
            : 'Failed models go straight to your list',
          typeof revision === 'number'
            ? {
                label: 'Undo',
                run: () => {
                  void setSameModel({ sameModel: !next, expectedRevision: revision }).then(
                    () => refresh(),
                    () => toast.show('A newer change exists; undo skipped'),
                  );
                },
              }
            : undefined,
        );
      } finally {
        setSaving(null);
      }
    });
  return (
    <Row
      label="Try the same model through my other providers first"
      labelFor="same-model-routes"
      help="Your subscription first, then your OpenRouter key. OpenRouter charges its price for that model, within your monthly limit."
    >
      <Switch
        id="same-model-routes"
        checked={saving ?? sameModel.enabled}
        disabled={!!action.pending}
        onCheckedChange={(next) => void save(next, sameModel.revision)}
      />
    </Row>
  );
}
