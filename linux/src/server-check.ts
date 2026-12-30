export type Reply =
  | { kind: 'answer'; status: number; body: string }
  | { kind: 'redirect'; to: string }
  | { kind: 'failed'; reason: string };
export type Ask = (url: string) => Promise<Reply>;
export type ServerCheck = { ok: true } | { ok: false; message: string };

const isBotroom = (body: string) => {
  try {
    return typeof (JSON.parse(body) as { setupRequired?: unknown }).setupRequired === 'boolean';
  } catch {
    return false;
  }
};

export async function checkServer(origin: string, ask: Ask): Promise<ServerCheck> {
  const { host } = new URL(origin);
  const reply = await ask(`${origin}/api/access`);
  if (reply.kind === 'failed')
    return {
      ok: false,
      message: reply.reason.includes('ERR_CERT')
        ? `This computer does not trust the security certificate of ${host}.`
        : `Botroom can’t reach ${host}. Check the address and your network, then try again.`,
    };
  if (reply.kind === 'redirect') {
    const target = new URL(reply.to, origin);
    return {
      ok: false,
      message:
        target.origin === origin
          ? `${host} answered, but it is not a Botroom server.`
          : `This address leads to ${target.origin}. If that is your server, enter it instead.`,
    };
  }
  if (reply.status >= 500)
    return { ok: false, message: `${host} has a problem right now. Try again in a moment.` };
  if (reply.status === 200 && isBotroom(reply.body)) return { ok: true };
  return { ok: false, message: `${host} answered, but it is not a Botroom server.` };
}
