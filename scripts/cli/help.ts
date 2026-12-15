import { Command, Option } from 'commander';
import {
  commands,
  generatedField,
  variants,
  requiredFields,
  describe,
  fields,
  flag,
  words,
  type Command as Operation,
} from './catalog.ts';

export function value(command: Command, key: string, description: string, label = 'value') {
  const option = new Option('--' + flag(key) + ' <' + label + '>', description);
  option.argParser((input: string, previous?: string) => {
    if (input === '--help' || input === '-h') command.help();
    if (input === '--dry-run' || input === '--schema')
      throw new Error('Missing option value before ' + input);
    if (previous !== undefined) throw new Error('Repeated option --' + flag(key));
    return input;
  });
  command.addOption(option);
  return option;
}
export function configure(command: Command, c: Operation) {
  command
    .description(c.description)
    .addHelpText('before', c.method + ' ' + c.path)
    .option('--schema', 'Show nested input definitions')
    .option('--dry-run', 'Check inputs without sending a request')
    .option('--raw', 'Write bytes to stdout');
  value(command, 'timeout', 'Limit the wait. Use 0 to wait indefinitely.', 'seconds');
  if (c.method === 'WS') {
    command.addHelpText(
      'after',
      'One JSON frame per line. Use {"base64":"..."} for binary frames.',
    );
    if (c.id === 'voice.live')
      command
        .option('--pcm', 'Read 16 kHz mono PCM16 from stdin')
        .option('--audio', 'Use your microphone and play replies with FFmpeg');
    if (c.id === 'phone.listen') command.option('--audio', 'Play audio with ffplay');
  } else {
    value(command, 'output', 'Save to a new file', 'file').conflicts(['raw', 'data']);
    command.addOption(new Option('--data', 'Print the data field').conflicts('raw'));
  }
  for (const p of c.params) {
    const generated = c.id === 'attachment.upload' && ['name', 'operationId'].includes(p.name);
    value(
      command,
      p.name,
      [
        p.in,
        describe(p.schema ?? { type: 'string' }),
        generated ? 'inferred if omitted' : p.required ? 'required' : '',
      ]
        .filter(Boolean)
        .join(', '),
    );
  }
  if (c.media) {
    value(command, 'upload', 'File to send. Use - for stdin.');
    value(command, 'mime', c.media.join(' or '));
  }
  if (!c.body) return command;
  value(command, 'json', 'Body as JSON, @file or - for stdin');
  const required = requiredFields(c.body);
  for (const [name, s] of Object.entries(fields(c.body))) {
    if (/password$/i.test(name)) {
      command.addHelpText('after', name + ' comes from a prompt or JSON input.');
      continue;
    }
    const note = required.includes(name)
      ? generatedField(c, name)
        ? ', generated if omitted'
        : ', required'
      : '';
    value(command, name, describe(s) + note);
  }
  const choices = variants(c.body);
  if (choices.length > 1) {
    const lines = choices.map((b) =>
      (b.required ?? [])
        .filter((k) => !generatedField(c, k))
        .map(
          (k) =>
            '--' +
            flag(k) +
            (b.properties?.[k]?.const !== undefined ? ' ' + String(b.properties[k].const) : ''),
        )
        .join(' '),
    );
    command.addHelpText(
      'after',
      'Required fields by choice\n  ' + [...new Set(lines)].join('\n  '),
    );
  }
  return command;
}

export function list(filter = '') {
  const matches = [...commands.values()].filter(
    (c) =>
      !filter ||
      words(c.id).includes(flag(filter.replaceAll('.', ' '))) ||
      c.description.toLowerCase().includes(filter.toLowerCase()),
  );
  if (!matches.length) throw new Error('No commands match ' + filter);
  return matches
    .map((c) => words(c.id).padEnd(36) + c.description)
    .sort()
    .join('\n');
}
