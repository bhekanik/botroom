import { useCallback, useRef } from 'react';
import { useNavigate, useRouter, useRouterState } from '@tanstack/react-router';

export function useGrantVisit() {
  const grantVisit = useRouterState({ select: (s) => s.location.state.__TSR_key });
  const navigate = useNavigate();
  const router = useRouter();
  const claimedGrant = useRef<string | null>(null);
  const claimGrant = useCallback((visit: string) => {
    if (claimedGrant.current === visit) return false;
    claimedGrant.current = visit;
    return true;
  }, []);
  const dismissGrant = useCallback(() => {
    if (router.state.location.state.__TSR_key !== grantVisit) return;
    void navigate({ to: '.', search: (prev) => ({ ...prev, grant: undefined }), replace: true });
  }, [navigate, router, grantVisit]);
  return { grantVisit, claimGrant, dismissGrant };
}
