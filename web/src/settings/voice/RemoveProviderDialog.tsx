import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { type VoiceProvider } from '@/voice';
import type { Change } from './provider-change';

export function RemoveProviderDialog({
  provider,
  open,
  onOpenChange,
  change,
}: {
  provider: VoiceProvider;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  change: (key: string, change: Change) => Promise<boolean>;
}) {
  const credential = provider.credential;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {provider.selfHosted
              ? `Forget ${provider.label}?`
              : `Remove your ${provider.credentialLabel?.toLowerCase() ?? 'key'}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {provider.selfHosted
              ? 'Its address and token are deleted. If it is your default or fallback, the default moves back to the browser voice or Groq.'
              : 'Anything that uses it stops working for you, and a default or fallback that needs it moves back to the initial one. Your spend history stays.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              onOpenChange(false);
              void change(
                'remove',
                provider.selfHosted || !credential
                  ? { kind: 'removeProvider', provider: provider.id }
                  : { kind: 'removeKey', provider: credential },
              );
            }}
          >
            {provider.selfHosted ? 'Forget server' : 'Remove key'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
