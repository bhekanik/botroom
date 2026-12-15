import { createRoot } from 'react-dom/client';

import { BotroomIcon, type BotroomIconMode, type BotroomIconVariant } from '../src/components';
import { BotFace } from '../src/faces/BotFace';

const params = new URLSearchParams(location.search);
const size = Number(params.get('size') ?? 512);
const kind = params.get('kind') ?? 'any';
const modeParam = params.get('mode');
const mode: BotroomIconMode =
  modeParam === 'dark' || modeParam === 'tinted' ? modeParam : 'default';
const theme = params.get('theme') === 'light' ? 'light' : 'dark';

if (theme === 'dark') document.documentElement.classList.add('dark');
document.body.style.margin = '0';
document.body.style.background = 'transparent';

function variantFor(iconKind: string): BotroomIconVariant {
  if (iconKind === 'macos') return 'macos';
  if (iconKind === 'maskable' || iconKind === 'watch') return 'maskable';
  if (iconKind === 'apple') return 'fullbleed';
  return 'app';
}

createRoot(document.getElementById('root')!).render(
  <div
    data-icon
    style={{
      width: size,
      height: size,
      background: 'transparent',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    }}
  >
    {kind === 'face' ? (
      <BotFace
        face={{ v: 1, body: 'blob', color: 'sky', eyes: 'pill', eyeScale: 1 }}
        state="idle"
        size={size}
        paused
      />
    ) : (
      <BotroomIcon size={size} variant={variantFor(kind)} mode={mode} />
    )}
  </div>,
);
