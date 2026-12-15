import { useState } from 'react';
import { ApiError, newRequestId, answerCredentialRequest, type CredentialRequest } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useDecision } from '@/decision-cards';

export type CredentialAction = 'save' | 'allow' | 'cancel';

export function useCredentialAnswer(request: CredentialRequest) {
  const { refresh } = useWorkspace();
  const decision = useDecision(`credential-${request.id}`);
  const [values, setValues] = useState<Record<string, string>>({});
  const [actionId] = useState(newRequestId);

  const answer = (action: CredentialAction) => {
    if (action === 'save') {
      const missing = request.fields.find((f) => !(values[f.name] ?? '').length);
      if (missing) {
        decision.setProblem(`Enter ${missing.label.toLowerCase()}.`);
        return;
      }
    }
    const sent = action === 'save' ? { ...values } : undefined;
    void decision.run(
      async () => {
        try {
          await answerCredentialRequest(request.id, {
            chatId: request.chatId,
            fingerprint: request.fingerprint,
            actionId,
            action,
            ...(sent ? { values: sent } : {}),
          });
        } catch (error) {
          if (!(error instanceof ApiError) || error.network) void refresh();
          throw error;
        }
        setValues({});
      },
      action === 'cancel' ? 'cancelled' : 'saved',
    );
  };
  const setValue = (name: string, value: string) =>
    setValues((previous) => ({ ...previous, [name]: value }));

  return { decision, values, setValue, answer };
}
