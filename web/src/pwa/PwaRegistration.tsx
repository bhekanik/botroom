import { useEffect } from 'react';
import { useToast } from '@/components';
import { registerServiceWorker } from './register';
import { setUpdateReady } from './update-ready';
import './install';

export function PwaRegistration() {
  const toast = useToast();
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    return registerServiceWorker((apply) => {
      setUpdateReady(apply);
      toast.show('Update ready', { label: 'Reload', run: apply });
    });
  }, [toast]);
  return null;
}
