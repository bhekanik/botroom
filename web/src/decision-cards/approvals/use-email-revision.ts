import { useState } from 'react';
import { newRequestId, sendMessage, type PolicyCard } from '@/data';
import type { useDecision } from '../decision-state';
import { declineEmail } from './gmail-decisions';

export type EmailRevision = { note: string; requestId: string };

export function useEmailRevision(card: PolicyCard, decision: ReturnType<typeof useDecision>) {
  const [revision, setRevision] = useState<EmailRevision | null>(null);
  const [requested, setRequested] = useState(false);
  const requestRevision = (note: string) => {
    const request = revision ?? { note, requestId: newRequestId() };
    setRevision(request);
    void decision.run(async () => {
      if (card.status === 'pending') await declineEmail(card, decision);
      else if (card.status !== 'denied') throw new Error('This email was already decided.');
      await sendMessage({
        chatId: card.chatId,
        requestId: request.requestId,
        content: `Please revise the email from approval card ${card.id}. Do not send it. Show a new email card for review.\n\n${request.note}`,
      });
      setRequested(true);
    });
  };
  const dismissRevision = () => {
    setRevision(null);
    setRequested(false);
    decision.setProblem('');
  };
  return { revision, requested, requestRevision, dismissRevision };
}
