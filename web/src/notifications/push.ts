import { readPushKey, subscribePush, testPush, unsubscribePush } from '@/data';

const READY_MS = 5000;

export const pushSupported = () =>
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  typeof window !== 'undefined' &&
  'PushManager' in window &&
  'Notification' in window;

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (!existing) return null;
  if (existing.active) return existing;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(resolve, READY_MS, null)),
  ]);
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  try {
    return (await (await registration())?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  const raw = atob(padded);
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}
const sameKey = (a: ArrayBuffer | null, b: Uint8Array) =>
  !!a && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

export type EnableResult =
  | { ok: true }
  | { ok: false; reason: 'denied' | 'unavailable' | 'failed' };

async function register(renew: boolean): Promise<EnableResult> {
  try {
    const reg = await registration();
    if (!reg) return { ok: false, reason: 'unavailable' };
    const { publicKey } = await readPushKey();
    const key = keyBytes(publicKey);
    let subscription = await reg.pushManager.getSubscription();
    let previousEndpoint: string | null = null;
    if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
      previousEndpoint = subscription.endpoint;
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    const json = subscription.toJSON();
    const keys = json.keys;
    if (!json.endpoint || !keys?.p256dh || !keys.auth)
      throw new Error('The browser returned an incomplete subscription.');
    const result = await subscribePush({
      endpoint: json.endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      ...(renew ? { renew: true as const } : {}),
      ...(renew && previousEndpoint && previousEndpoint !== json.endpoint
        ? { previousEndpoint }
        : {}),
    });
    if (!result.subscribed) return { ok: false, reason: 'failed' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function enablePush(): Promise<EnableResult> {
  if (!pushSupported()) return { ok: false, reason: 'unavailable' };
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };
  return register(false);
}

export async function renewPush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  if (!(await currentSubscription())) return false;
  return (await register(true)).ok;
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  try {
    await unsubscribePush(subscription.endpoint);
  } catch {}
  try {
    await subscription.unsubscribe();
  } catch {}
}

export async function sendTestPush(): Promise<boolean> {
  const subscription = await currentSubscription();
  if (!subscription) return false;
  return (await testPush(subscription.endpoint)).delivered;
}
