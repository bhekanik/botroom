import { queryOptions, useQuery } from '@tanstack/react-query';
import {
  disconnectWhatsApp,
  pairWhatsApp,
  readWhatsApp,
  setWhatsAppRecipient,
  testWhatsApp,
  type WhatsAppSettings,
  type WhatsAppTestReceipt,
} from '@/data';

export type { WhatsAppSettings, WhatsAppTestReceipt };
export { disconnectWhatsApp, pairWhatsApp, setWhatsAppRecipient, testWhatsApp };

export const whatsappKey = ['whatsapp'] as const;

export const whatsappQuery = queryOptions({
  queryKey: whatsappKey,
  queryFn: ({ signal }) => readWhatsApp(signal),
  staleTime: 10_000,
  retry: false,
});

export function useWhatsAppSettings() {
  return useQuery({
    ...whatsappQuery,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'pairing' || status === 'connecting' || status === 'reconnecting'
        ? 2_000
        : false;
    },
  });
}
