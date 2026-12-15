import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const LATIN =
  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const FACES = [
  { family: 'Geist Variable', pkg: 'geist', file: 'geist-latin-wght-normal.woff2', range: LATIN },
  {
    family: 'Geist Variable',
    pkg: 'geist',
    file: 'geist-latin-ext-wght-normal.woff2',
    range: LATIN_EXT,
  },
  {
    family: 'Geist Mono Variable',
    pkg: 'geist-mono',
    file: 'geist-mono-latin-wght-normal.woff2',
    range: LATIN,
  },
  {
    family: 'Geist Mono Variable',
    pkg: 'geist-mono',
    file: 'geist-mono-latin-ext-wght-normal.woff2',
    range: LATIN_EXT,
  },
];
const location = (face: (typeof FACES)[number]) =>
  fileURLToPath(
    new URL(
      `../../node_modules/@fontsource-variable/${face.pkg}/files/${face.file}`,
      import.meta.url,
    ),
  );

export const FONT_PATH = '/_f/';

export const fontFaceCss = () =>
  FACES.map(
    (face) =>
      `@font-face{font-family:'${face.family}';font-style:normal;font-display:swap;font-weight:100 900;src:url(${FONT_PATH}${face.file}) format('woff2-variations');unicode-range:${face.range}}`,
  ).join('');

export async function readFont(name: string): Promise<Buffer | null> {
  const face = FACES.find((candidate) => candidate.file === name);
  if (!face) return null;
  try {
    return await readFile(location(face));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
