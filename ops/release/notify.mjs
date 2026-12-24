import { pathToFileURL } from 'node:url';
import { notifyOwner } from './notify.ts';

export * from './notify.ts';

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [appDir, state, sha] = process.argv.slice(2);
  notifyOwner({
    appDir,
    dataDir: process.env.DATA_DIR,
    secret: process.env.BETTER_AUTH_SECRET,
    ownerLogin: process.env.BOTROOM_OWNER_LOGIN,
    state,
    sha,
  })
    .then((n) => console.log(`delivered=${n}`))
    .catch((error) => {
      console.error(`notify failed: ${error.message}`);
      process.exit(1);
    });
}
