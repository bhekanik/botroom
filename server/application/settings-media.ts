import { HtmlCardQuery, MediaFaviconQuery, MediaImageQuery } from '../../contracts/index.ts';
import { ApplicationFailure, requireBot, type Principal } from '../access/index.ts';
import { parseInput } from './refusals.ts';
import { serviceFailure } from './settings-operations.ts';
import type { SettingsDependencies, ImageAnswer, CardAnswer } from './settings-types.ts';

export function createMediaSettingsApplication(deps: SettingsDependencies) {
  return {
    async readMediaImage(principal: Principal, query: Record<string, string>) {
      const parsed = parseInput(MediaImageQuery, query, '?u=<address>&s=<signature>&dl=1');
      await deps.assertPrincipal(principal);
      let image: ImageAnswer;
      try {
        image = await deps.mediaImage({ u: parsed.u, s: parsed.s });
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return { ...image, download: parsed.dl === '1' };
    },
    async readMediaFavicon(principal: Principal, query: Record<string, string>) {
      const parsed = parseInput(MediaFaviconQuery, query, '?h=<host>&s=<signature>');
      await deps.assertPrincipal(principal);
      if (!deps.mediaFavicon) throw new ApplicationFailure('not_found', 'Operation not found.');
      let icon: ImageAnswer;
      try {
        icon = await deps.mediaFavicon({ h: parsed.h, s: parsed.s });
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return icon;
    },
    async readHtmlCard(principal: Principal, chatId: string, query: Record<string, string>) {
      const parsed = parseInput(HtmlCardQuery, query, '?call=<id>&theme=light|dark&accent=#rrggbb');
      await deps.assertPrincipal(principal);
      deps.seeChat(principal, chatId);
      requireBot(principal, 'read', deps.botOfChat(chatId), 'Chat');
      let card: CardAnswer | null;
      try {
        card = await deps.htmlCard(principal, chatId, parsed);
      } catch (error) {
        return serviceFailure(error);
      }
      if (!card) throw new ApplicationFailure('not_found', 'Card not found.');
      await deps.assertPrincipal(principal);
      return card;
    },
  };
}
