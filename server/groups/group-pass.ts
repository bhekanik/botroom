export const GROUP_PASS = '[[pass]]';

export const GROUP_PASS_RULE = `If you have nothing worth adding to what was asked, your whole reply must be exactly ${GROUP_PASS} and nothing else; the room then shows nothing.`;

export function groupPass(text: unknown): boolean {
  return typeof text === 'string' && text.trim() === GROUP_PASS;
}
