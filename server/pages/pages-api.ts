import { NotFound } from '../access/index.ts';
import { pageId } from './pages.ts';
import type { Pages } from './pages.ts';

type OpenPageRequest<Response, Sent> = {
  res: Response;
  url: URL;
  account: string;
  runtime: { pages: Pick<Pages, 'row' | 'link' | 'mintHandoff'>; pagesConfig: { host: string } };
  redirect: (res: Response, location: string) => Sent;
};

export function openPage<Response, Sent>({
  res,
  url,
  account,
  runtime,
  redirect,
}: OpenPageRequest<Response, Sent>): Sent {
  for (const key of url.searchParams.keys())
    if (!['page', 'v'].includes(key)) throw new NotFound('Unsupported pages query.', 400);
  const pages = runtime.pages;
  const id = url.searchParams.get('page'),
    asked = url.searchParams.get('v');
  const row = pageId(id) ? pages.row(id!) : null;
  if (!row) throw new NotFound('Page not found.', 404);
  if (!runtime.pagesConfig.host)
    return redirect(res, `/p/${id}/${asked && /^\d{1,6}$/.test(asked) ? `?v=${asked}` : ''}`);
  if (row.removed !== null) return redirect(res, pages.link(id as string));
  const grant = pages.mintHandoff(account, id as string);
  return redirect(
    res,
    `${pages.link(id as string)}_open?g=${encodeURIComponent(grant)}${asked && /^\d{1,6}$/.test(asked) ? `&v=${asked}` : ''}`,
  );
}
