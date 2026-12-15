export type Hookable = (this: unknown, ...args: never[]) => unknown;

export function after<Target extends Record<Method, Hookable>, Method extends string>(
  object: Target,
  method: Method,
  hook: (args: Parameters<Target[Method]>) => void,
): void {
  const original = object[method];
  (object as Record<Method, Hookable>)[method] = function (...args) {
    try {
      return original.apply(this, args);
    } finally {
      try {
        hook(args as Parameters<Target[Method]>);
      } catch {}
    }
  };
}
