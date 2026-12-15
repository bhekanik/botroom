import BigNumber from 'bignumber.js';

const Decimal = BigNumber.clone({
  DECIMAL_PLACES: 20,
  ROUNDING_MODE: BigNumber.ROUND_HALF_UP,
  EXPONENTIAL_AT: [-30, 40],
  POW_PRECISION: 0,
});

const MAX_EXPRESSION_LENGTH = 500;
const MAX_TOKENS = 400;
const MAX_DEPTH = 40;
const MAX_DIGITS = 1000;
const MAX_EXPONENT = 10_000;

type Value = BigNumber & { approximate?: boolean };
type Args = [Value, Value, ...Value[]];
type ExactFunction = {
  arity: readonly [min: number, max: number];
  approximate?: boolean;
  run: (args: Args) => Value;
};
type Token = { type: 'number' | 'name' | 'op'; text: string };

const fail: (message: string) => never = (message) => {
  throw new Error(message);
};
const own = <Entry>(map: Readonly<Record<string, Entry>>, key: string): Entry | undefined =>
  Object.hasOwn(map, key) ? map[key] : undefined;

const CONSTANTS: Readonly<Record<string, Value>> = Object.freeze({
  pi: new Decimal('3.141592653589793238462643383279502884197'),
  e: new Decimal('2.718281828459045235360287471352662497757'),
});

const FLOAT_FUNCTIONS: Readonly<Record<string, (x: number) => number>> = Object.freeze({
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  ln: Math.log,
  log10: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
});

function check(value: Value): Value {
  if (!value.isFinite())
    fail('That result is not a finite number (for example a division by zero).');
  if (value.precision(true)! > MAX_DIGITS) fail('That result has too many digits to compute.');
  return value;
}

function integerArg(value: Value, label: string): Value {
  if (!value.isInteger()) fail(`${label} must be a whole number.`);
  return value;
}

const FUNCTIONS: Readonly<Record<string, ExactFunction>> = Object.freeze({
  sqrt: {
    arity: [1, 1],
    run: ([x]) =>
      x.isNegative()
        ? fail('The square root of a negative number is not a real number.')
        : x.sqrt(),
  },
  cbrt: { arity: [1, 1], approximate: true, run: ([x]) => new Decimal(Math.cbrt(x.toNumber())) },
  abs: { arity: [1, 1], run: ([x]) => x.abs() },
  floor: { arity: [1, 1], run: ([x]) => x.integerValue(Decimal.ROUND_FLOOR) },
  ceil: { arity: [1, 1], run: ([x]) => x.integerValue(Decimal.ROUND_CEIL) },
  trunc: { arity: [1, 1], run: ([x]) => x.integerValue(Decimal.ROUND_DOWN) },
  round: {
    arity: [1, 2],
    run: ([x, places]) => {
      const n = places ? integerArg(places, 'Decimal places').toNumber() : 0;
      if (n < 0 || n > 20) fail('round keeps 0 to 20 decimal places.');
      return x.decimalPlaces(n, Decimal.ROUND_HALF_UP);
    },
  },
  min: { arity: [1, 50], run: (args) => Decimal.minimum(...args) },
  max: { arity: [1, 50], run: (args) => Decimal.maximum(...args) },
  mod: {
    arity: [2, 2],
    run: ([x, y]) => (y.isZero() ? fail('Cannot take a remainder by zero.') : x.modulo(y)),
  },
  pow: { arity: [2, 2], run: ([x, y]) => power(x, y) },
  fact: { arity: [1, 1], run: ([x]) => factorial(integerArg(x, 'A factorial')) },
  sum: { arity: [1, 50], run: (args) => args.reduce((total, v) => total.plus(v), new Decimal(0)) },
  avg: {
    arity: [1, 50],
    run: (args) => args.reduce((total, v) => total.plus(v), new Decimal(0)).dividedBy(args.length),
  },
});

function factorial(x: Value): Value {
  if (x.isNegative() || x.gt(200)) fail('Factorials are limited to 0 through 200.');
  let result = new Decimal(1);
  for (let i = 2; i <= x.toNumber(); i += 1) result = result.times(i);
  return result;
}

function power(base: Value, exponent: Value): Value {
  if (!exponent.isInteger()) {
    if (base.isNegative()) fail('A negative number to a fractional power is not a real number.');
    const approx = Math.pow(base.toNumber(), exponent.toNumber());
    return Number.isFinite(approx)
      ? Object.assign(new Decimal(approx), { approximate: true })
      : fail('That result is too large to compute.');
  }
  const n = exponent.abs().toNumber();
  if (n > MAX_EXPONENT || (base.precision(true) as number) * n > MAX_DIGITS * 5)
    fail('That power is too large to compute.');
  return base.pow(exponent);
}

function tokenise(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern =
    /\s*(?:(\d+(?:_\d{3})*\.?\d*|\.\d+)(?:[eE]([+-]?\d{1,4}))?|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[-+*/^%(),×÷]))/y;
  let at = 0;
  while (at < source.length) {
    pattern.lastIndex = at;
    const match = pattern.exec(source);
    if (!match) {
      if (/^\s*$/.test(source.slice(at))) break;
      fail(
        `I can't read “${source.slice(at).trim().slice(0, 12)}” in that expression. Use numbers, + - * / ^ ( ), % and the listed functions.`,
      );
    }
    if (match[1] !== undefined)
      tokens.push({
        type: 'number',
        text: match[1].replaceAll('_', '') + (match[2] !== undefined ? `e${match[2]}` : ''),
      });
    else if (match[3] !== undefined) tokens.push({ type: 'name', text: match[3] });
    else
      tokens.push({
        type: 'op',
        text: match[4] === '×' ? '*' : match[4] === '÷' ? '/' : match[4] === '**' ? '^' : match[4]!,
      });
    at = pattern.lastIndex;
    if (tokens.length > MAX_TOKENS) fail('That expression is too long.');
  }
  return tokens;
}

function parse(tokens: Token[]): { value: Value; approximate: boolean } {
  let at = 0,
    depth = 0,
    approximate = false;
  const peek = () => tokens[at];
  const take = () => tokens[at++];
  const isOp = (token: Token | undefined, ...ops: string[]) =>
    token?.type === 'op' && ops.includes(token.text);
  const enter = () => {
    depth += 1;
    if (depth > MAX_DEPTH) fail('That expression is nested too deeply.');
  };
  const leave = () => {
    depth -= 1;
  };

  function expression(): Value {
    enter();
    let left = term();
    while (isOp(peek(), '+', '-')) {
      const op = take()!.text;
      const right = term();
      left = check(op === '+' ? left.plus(right) : left.minus(right));
    }
    leave();
    return left;
  }
  function term(): Value {
    let left = unary();
    while (isOp(peek(), '*', '/')) {
      const op = take()!.text;
      const right = unary();
      if (op === '/' && right.isZero()) fail('Division by zero.');
      left = check(op === '*' ? left.times(right) : left.dividedBy(right));
    }
    return left;
  }
  function unary(): Value {
    if (isOp(peek(), '-', '+')) {
      const op = take()!.text;
      enter();
      const value = unary();
      leave();
      return op === '-' ? value.negated() : value;
    }
    return exponent();
  }
  function exponent(): Value {
    const base = percent();
    if (!isOp(peek(), '^')) return base;
    take();
    enter();
    const right = unary();
    leave();
    const result = check(power(base, right));
    if (result.approximate) approximate = true;
    return result;
  }
  function percent(): Value {
    let value = primary();
    while (isOp(peek(), '%')) {
      take();
      value = value.dividedBy(100);
    }
    return value;
  }
  function primary(): Value {
    const token = take();
    if (!token) fail('That expression ends too early.');
    if (token.type === 'number') {
      const value = new Decimal(token.text);
      if (!value.isFinite()) fail(`I can't read the number ${token.text}.`);
      return check(value);
    }
    if (token.type === 'name') {
      if (isOp(peek(), '(')) return call(token.text);
      const constant = own(CONSTANTS, token.text.toLowerCase());
      if (!constant)
        fail(
          `I don't know “${token.text}”. Constants are pi and e; functions are ${Object.keys({ ...FUNCTIONS, ...FLOAT_FUNCTIONS }).join(', ')}.`,
        );
      return constant;
    }
    if (isOp(token, '(')) {
      const value = expression();
      if (!isOp(take(), ')')) fail('A bracket is not closed.');
      return value;
    }
    return fail(`Unexpected “${token.text}” in that expression.`);
  }
  function call(name: string): Value {
    take();
    const args: Value[] = [];
    enter();
    if (!isOp(peek(), ')')) {
      do {
        args.push(expression());
      } while (isOp(peek(), ',') && take());
    }
    leave();
    if (!isOp(take(), ')')) fail('A bracket is not closed.');
    const key = name.toLowerCase();
    const exact = own(FUNCTIONS, key),
      floating = own(FLOAT_FUNCTIONS, key);
    if (!exact && !floating)
      fail(
        `I don't know the function “${name}”. Available: ${Object.keys({ ...FUNCTIONS, ...FLOAT_FUNCTIONS }).join(', ')}.`,
      );
    if (floating) {
      if (args.length !== 1) fail(`${key} takes one number.`);
      const out = floating(args[0]!.toNumber());
      if (!Number.isFinite(out)) fail(`${key} has no real result for ${args[0]!.toString()}.`);
      approximate = true;
      return new Decimal(out);
    }
    const [min, max] = exact!.arity;
    if (args.length < min || args.length > max)
      fail(
        `${key} takes ${min === max ? min : `${min} to ${max}`} argument${max === 1 ? '' : 's'}.`,
      );
    if (exact!.approximate) approximate = true;
    const result = check(exact!.run(args as Args));
    if (result.approximate) approximate = true;
    return result;
  }

  const value = expression();
  if (at < tokens.length) fail(`Unexpected “${tokens[at]!.text}” in that expression.`);
  return { value, approximate };
}

export function calculate(input: { expression?: unknown } | null | undefined) {
  const source = input?.expression;
  if (typeof source !== 'string' || !source.trim())
    fail('Give an expression to calculate, such as 120 * 1.2 or sqrt(2).');
  if (source.length > MAX_EXPRESSION_LENGTH)
    fail(`That expression is longer than ${MAX_EXPRESSION_LENGTH} characters.`);
  const { value, approximate } = parse(tokenise(source));
  const result = value.toFixed(
    (value.decimalPlaces() as number) > 20 ? 20 : (value.decimalPlaces() as number),
  );
  return {
    expression: source.trim(),
    result: result === '-0' ? '0' : result,
    ...(approximate
      ? {
          approximate: true,
          notice:
            'Includes a trigonometric, logarithmic, root or fractional-power step, which is a 15-digit approximation.',
        }
      : {}),
  };
}
