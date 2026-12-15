import { guide } from './contract.ts';
import { Command } from 'commander';
import { commands, words, type Command as Operation } from './catalog.ts';
import { configure, list, value } from './help.ts';
import { chat, ask } from './chat.ts';
import { use, coordinator } from './session.ts';
import { print } from './transport.ts';
import type { Options } from './input.ts';

export function program(run: (operation: Operation, values: Options) => Promise<void>) {
  const root = new Command('botroom')
    .exitOverride()
    .enablePositionalOptions()
    .helpCommand(false)
    .description('Use Botroom from the terminal. BOTROOM_URL overrides the saved coordinator.')
    .addHelpText(
      'before',
      `  botroom use https://YOUR-HOST
  botroom guide
  botroom login --email you@example.org
  botroom bot list
  botroom chat --bot-id BOT_ID
  botroom ask BOT_ID "What needs my attention?"
  botroom help bot create
  botroom events observe
`,
    );
  root
    .command('guide')
    .description('Print the Botroom skill and examples offline')
    .action(() => {
      process.stdout.write(guide);
    });
  root
    .command('use <origin>')
    .description('Select a coordinator')
    .action((origin: string) => {
      print({ selected: use(origin), active: coordinator() });
    });
  root
    .command('commands [search...]')
    .description('Search all operations')
    .action((search: string[]) => {
      console.log(list(search.join(' ')));
    });
  root
    .command('ask <bot> <text>')
    .description('Wait up to five minutes for a receipt. Use - for stdin.')
    .action(ask);
  for (const c of commands.values()) {
    let node = root;
    for (const word of words(c.id).split(' ')) {
      node = node.commands.find((cmd) => cmd.name() === word) ?? node.command(word);
    }
    configure(node, c).action((options: Options) => run(c, options));
  }
  const conversation = root.commands.find((cmd) => cmd.name() === 'chat')!;
  value(conversation, 'bot-id', 'Start an interactive conversation', 'id');
  conversation.action(({ botId }: { botId?: string }) =>
    botId ? chat(botId) : conversation.outputHelp(),
  );
  return root;
}

export function argumentsFor(args: string[]) {
  const input = args[0] === 'help' ? [...args.slice(1), '--help'] : args;
  if (['ask', 'use', 'commands'].includes(input[0] ?? '')) return input;
  const path: string[] = [];
  let offset = 0;
  for (const part of input) {
    if (part.startsWith('-')) break;
    path.push(...words(part).split(' '));
    offset++;
  }
  const options = input.slice(offset);
  if (
    !options.length &&
    (!path.length || [...commands.keys()].some((id) => words(id).startsWith(path.join(' ') + ' ')))
  )
    return [...path, '--help'];
  return [...path, ...options];
}
