import { readSkills } from '@/data';

export function skillsQuery(botId: string, chatId: string | null) {
  return {
    queryKey: ['skills', botId, chatId] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => readSkills(botId, chatId, signal),
    retry: false,
  };
}
