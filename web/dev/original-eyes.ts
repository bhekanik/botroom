import type { Ring } from '../src/faces/engine/eyes';

export const ORIGINAL_FACE_CENTRE: [number, number] = [120, 122.5];

export function originalExpressions(): Ring[][] {
  const found = import.meta.glob<string>(
    '../../../../.orchestrate/botroom-ui/refs/openmausbot/src/components/cursor-face-data.ts',
    {
      query: '?raw',
      import: 'default',
      eager: true,
    },
  );
  const source = Object.values(found)[0];
  return source ? decodeOriginal(source) : [];
}

export function decodeOriginal(text: string): Ring[][] {
  const start = text.indexOf('const ENCODED');
  if (start < 0) return [];
  const end = text.indexOf('\n]', start);
  const block = text.slice(start, end);
  return [...block.matchAll(/"([^"]+)"/g)].map((m) =>
    m[1]!.split('|').map((ring) =>
      ring.split(' ').map((pair): [number, number] => {
        const [x, y] = pair.split(',');
        return [Number(x), Number(y)];
      }),
    ),
  );
}
