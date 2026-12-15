export const SEND_COPY = {
  more: 'More',
  ask: (bot: string) => `Ask ${bot} to change it…`,
  grant: (to: string) => `Allow future sends to ${to}…`,
} as const;
