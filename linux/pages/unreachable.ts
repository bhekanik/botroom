import { botroomSetup, element } from './setup.ts';

element('retry').addEventListener('click', () => botroomSetup.retry());
element('change').addEventListener('click', () => botroomSetup.openSettings());
const { server } = await botroomSetup.state();
element('server').textContent = server;
