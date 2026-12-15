import { useEffect } from 'react';
import { renewPush } from './push';

export function useRenewPush() {
  useEffect(() => {
    void renewPush();
  }, []);
}
