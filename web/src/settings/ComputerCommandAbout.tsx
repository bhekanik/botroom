import { Disclosure } from '@/forms';
import { HelpLink } from './HelpLink';

export function CommandAbout({
  origin,
  serverHost,
  hosting,
  enrolled,
}: {
  origin: string;
  serverHost: string;
  hosting: boolean;
  enrolled: boolean;
}) {
  return (
    <Disclosure summary="What does this do?">
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
        <li>
          Installs the Botroom helper for your user only, in a folder named .botroom. It needs
          Node.js 24 or later (
          <HelpLink href="https://nodejs.org/en/download">get Node.js</HelpLink>
          ).
        </li>
        <li>
          Asks the computer’s name and where its folders are, in that terminal. Nothing is shared
          until a bot you allowed asks, and you can revoke it any time.
        </li>
        <li>
          Connects this computer to {serverHost} with a code that works once. It then keeps its own
          private credential.
        </li>
        <li>
          Runs the helper in the background, and after restarts. Your password is never typed into
          Botroom.
        </li>
        {hosting && (
          <li>
            Bot computers need one more step on the host, which asks for your password in its own
            terminal. See Bot computer hosts in the docs.
          </li>
        )}
      </ul>
      {enrolled && (
        <p className="mt-2 text-sm text-muted-foreground">
          <a
            href={`${origin}/install/computer.sh`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Read the script
          </a>{' '}
          before you run it. It comes from your own Botroom and checks the helper’s SHA-256.
        </p>
      )}
    </Disclosure>
  );
}
