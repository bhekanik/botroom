export type Word = {
  text: string;
  dynamic: boolean;
  quoted?: boolean;
  tmpdir?: boolean;
  expands?: boolean;
};
type Redirect = { op: string; target: Word };
export type LexSegment = { words: Word[]; redirects: Redirect[]; piped: boolean };

export function lex(source: string, depth = 0) {
  const segments: LexSegment[] = [];
  const problems: string[] = [];
  const nested: string[] = [];
  const operators: string[] = [];
  let words: Word[] = [];
  let redirects: Redirect[] = [];
  let word = null as Word | null;
  let piped = false;
  let pendingRedirect = null as string | null;
  const startWord = () => {
    word ??= { text: '', dynamic: false, quoted: false };
  };
  const endWord = () => {
    if (!word) return;
    if (pendingRedirect) {
      redirects.push({ op: pendingRedirect, target: word });
      pendingRedirect = null;
    } else words.push(word);
    word = null;
  };
  const endSegment = (pipeNext: boolean) => {
    endWord();
    if (pendingRedirect) problems.push('A redirection has no target.');
    if (words.length || redirects.length) segments.push({ words, redirects, piped });
    words = [];
    redirects = [];
    piped = pipeNext;
  };
  const substitution = (start: number, open: string, close: string) => {
    let level = 1;
    for (let j = start; j < source.length; j++) {
      const c = source[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === "'" && open === '(') {
        const end = source.indexOf("'", j + 1);
        if (end < 0) return -1;
        j = end;
        continue;
      }
      if (c === open && open !== close) level++;
      else if (c === close && --level === 0) return j;
    }
    return -1;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (c === '\\') {
      if (source[i + 1] === '\n') {
        i++;
        continue;
      }
      startWord();
      word!.text += source[i + 1] ?? '';
      word!.quoted = true;
      i++;
      continue;
    }
    if (c === "'") {
      const end = source.indexOf("'", i + 1);
      if (end < 0) {
        problems.push('A quote is never closed.');
        break;
      }
      startWord();
      word!.text += source.slice(i + 1, end);
      word!.quoted = true;
      i = end;
      continue;
    }
    if (c === '"') {
      startWord();
      word!.quoted = true;
      let j = i + 1;
      let closed = false;
      for (; j < source.length; j++) {
        const d = source[j]!;
        if (d === '\\' && j + 1 < source.length) {
          word!.text += source[j + 1]!;
          j++;
          continue;
        }
        if (d === '"') {
          closed = true;
          break;
        }
        if (d === '`' || (d === '$' && source[j + 1] === '(')) {
          const open = d === '`' ? '`' : '(';
          const from = d === '`' ? j + 1 : j + 2;
          const end = substitution(from, open, d === '`' ? '`' : ')');
          if (end < 0) {
            problems.push('A command substitution is never closed.');
            break;
          }
          nested.push(source.slice(from, end));
          word!.text += '$(…)';
          word!.dynamic = true;
          j = end;
          continue;
        }
        if (d === '$') word!.dynamic = true;
        word!.text += d;
      }
      if (!closed) {
        problems.push('A quote is never closed.');
        break;
      }
      i = j;
      continue;
    }
    if (
      c === '`' ||
      (c === '$' && source[i + 1] === '(') ||
      ((c === '<' || c === '>') && source[i + 1] === '(')
    ) {
      const process = c !== '`' && c !== '$';
      const from = c === '`' ? i + 1 : i + 2;
      const end = substitution(from, c === '`' ? '`' : '(', c === '`' ? '`' : ')');
      if (end < 0) {
        problems.push('A command substitution is never closed.');
        break;
      }
      nested.push(source.slice(from, end));
      if (process) {
        endWord();
        words.push({ text: '/dev/fd/…', dynamic: true, quoted: false });
      } else {
        startWord();
        word!.text += '$(…)';
        word!.dynamic = true;
      }
      i = end;
      continue;
    }
    if (c === '#' && !word) {
      const end = source.indexOf('\n', i);
      if (end < 0) break;
      i = end - 1;
      continue;
    }
    if (c === '\n' || c === ';') {
      operators.push(c);
      endSegment(false);
      continue;
    }
    if (c === '&' && source[i + 1] === '&') {
      operators.push('&&');
      endSegment(false);
      i++;
      continue;
    }
    if (c === '|' && source[i + 1] === '|') {
      operators.push('||');
      endSegment(false);
      i++;
      continue;
    }
    if (c === '|') {
      operators.push(source[i + 1] === '&' ? '|&' : '|');
      endSegment(true);
      if (source[i + 1] === '&') i++;
      continue;
    }
    if (c === '&' && source[i + 1] === '>') {
      endWord();
      pendingRedirect = '>';
      i += source[i + 2] === '>' ? 2 : 1;
      continue;
    }
    if (c === '&') {
      operators.push(c);
      endSegment(false);
      continue;
    }
    if (
      c === '(' ||
      c === ')' ||
      ((c === '{' || c === '}') && !word && /[\s;]/.test(source[i + 1] ?? ' '))
    ) {
      operators.push(c);
      endSegment(false);
      continue;
    }
    if (c === '<' || c === '>') {
      if (word && /^\d+$/.test(word.text) && !word.quoted) word = null;
      else endWord();
      if (c === '<' && source[i + 1] === '<' && source[i + 2] !== '<') {
        problems.push('It uses a here-document; review the full text.');
        break;
      }
      let op = c;
      let j = i + 1;
      while (j < source.length && /[<>|&]/.test(source[j]!)) op += source[j++]!;
      i = j - 1;
      if (/&$/.test(op) && /^\d|-/.test(source[j] ?? '')) {
        while (j < source.length && /[\d-]/.test(source[j]!)) j++;
        i = j - 1;
        continue;
      }
      pendingRedirect = op.replace(/&$/, '');
      continue;
    }
    if (/\s/.test(c)) {
      endWord();
      continue;
    }
    startWord();
    if (c === '$' && word!.text === '' && source.startsWith('${TMPDIR}', i)) {
      word!.tmpdir = true;
      word!.text = '$TMPDIR';
      i += 8;
      continue;
    }
    if (c === '$' && word!.text === '' && /^\$TMPDIR(?![A-Za-z0-9_])/.test(source.slice(i, i + 8)))
      word!.tmpdir = true;
    else if (c === '$' && !word!.quoted) word!.dynamic = true;
    if (c === '$' && word!.text === '' && /^\$HOME(?![A-Za-z0-9_])/.test(source.slice(i, i + 6))) {
      word!.text = '~';
      i += 4;
      continue;
    }
    if (c === '$' && word!.text === '' && source.startsWith('${HOME}', i)) {
      word!.text = '~';
      i += 6;
      continue;
    }
    if (/[*?[\]{}]/.test(c)) word!.expands = true;
    word!.text += c;
  }
  endSegment(false);
  if (depth > 3 && nested.length) problems.push('Command substitutions are nested too deeply.');
  return { segments, problems, operators, nested: depth > 3 ? [] : nested };
}
