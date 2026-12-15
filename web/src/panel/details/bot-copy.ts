import { ApiError, v1Failure, botCopyUrl } from '@/data';

export async function downloadBotCopy(botId: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(botCopyUrl(botId));
  } catch {
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  if (!response.ok) throw v1Failure(response.status, await response.json().catch(() => undefined));
  const filename = /filename\*=UTF-8''([^;]+)/.exec(
    response.headers.get('Content-Disposition') ?? '',
  )?.[1];
  const name = filename ? decodeURIComponent(filename) : 'bot.md';
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return name;
}
