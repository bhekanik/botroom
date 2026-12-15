import { useState } from 'react';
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
import { InlineError, Row, StatusDot, UsingHouseholdKey } from '@/forms';
import { ChatGPTControls } from './ChatGPTControls';
import { ChatGPTSignInSteps } from './ChatGPTSignInSteps';
import { subscriptionStatus } from './subscription-status';
import { useChatGPTSignIn } from './use-chatgpt-sign-in';

const SIGN_OUT_EFFECT =
  'Your bots stop using your ChatGPT subscription; same-model routes and your fallback list take over.';

export function ChatGPTRows() {
  const signIn = useChatGPTSignIn();
  const { query, data, flow, pending, action } = signIn;
  const [signingOut, setSigningOut] = useState(false);
  const problem = action.error ?? flow?.error ?? (data && query.error ? query.error.message : null);
  const unknown = query.isPending ? 'Checking your connection…' : 'Couldn’t check your connection.';
  return (
    <>
      <Row
        className="max-sm:flex-col max-sm:items-stretch max-sm:[&>span:last-child]:flex-wrap max-sm:[&_button]:min-h-11"
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone={data?.connected || data?.usingHouseholdSignIn ? 'online' : 'off'} />
            ChatGPT
          </span>
        }
        help={data ? subscriptionStatus(data) : unknown}
      >
        <ChatGPTControls signIn={signIn} onSignOut={() => setSigningOut(true)} />
      </Row>
      {data?.usingHouseholdSignIn && !pending && <UsingHouseholdKey what="ChatGPT sign-in" />}
      {pending && flow && (
        <ChatGPTSignInSteps
          flow={flow}
          busy={!!action.pending}
          callback={signIn.callback}
          onCallback={signIn.setCallback}
          onRespond={signIn.respond}
        />
      )}
      <InlineError message={problem} className="px-4 pb-3" />
      <AlertDialog open={signingOut} onOpenChange={setSigningOut}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out of ChatGPT?</AlertDialogTitle>
            <AlertDialogDescription>
              {SIGN_OUT_EFFECT} Replies already being written finish. Botroom deletes your saved
              sign-in; you can sign in again at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay signed in</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setSigningOut(false);
                void signIn.signOut();
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
