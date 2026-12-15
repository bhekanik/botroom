import { ApiError } from '@/data';

const bot = (botId: string) => `/api/v1/bots/${encodeURIComponent(botId)}`;

export async function readBotComputerStill(
  botId: string,
  signal?: AbortSignal,
): Promise<Blob | null> {
  let response: Response;
  try {
    response = await fetch(`${bot(botId)}/computer/still`, {
      cache: 'no-store',
      signal: signal ?? null,
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  if (response.status === 404) return null;
  if (!response.ok)
    throw new ApiError('Botroom could not show the screen.', { status: response.status });
  return response.blob();
}
