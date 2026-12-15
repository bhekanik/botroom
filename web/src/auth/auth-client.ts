import { createAuthClient } from 'better-auth/client';
import { passkeyClient } from '@better-auth/passkey/client';
import { accountChanged, changesSession } from '@/data';

export const authClient = createAuthClient({
  plugins: [passkeyClient()],
  fetchOptions: {
    onSuccess: ({ request }) => {
      if (request.method.toUpperCase() !== 'GET' && changesSession(request.url)) accountChanged();
    },
  },
});
