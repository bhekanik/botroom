import { z } from 'zod';
import { LIMITS, type CheckedQuery, type ProviderResult } from './web-search-query.ts';

export const TREG = {
  id: 'treg',
  label: 'Treg',
  base: 'https://treg.to',
  keyPattern: /^(?:treg_[a-zA-Z0-9_-]{12,200}|[a-zA-Z0-9_-]{43})$/,
};

function request(source: string, query: string) {
  switch (source) {
    case 'reddit':
    case 'x':
      return { endpoint: `treg.${source}.search.posts`, body: { q: query }, field: 'posts' };
    case 'g2':
      return /^[a-z0-9][a-z0-9-]*$/i.test(query)
        ? { endpoint: 'treg.g2.product.reviews', body: { product: query }, field: 'reviews' }
        : null;
    case 'amazon':
      return /^[a-z0-9]{10}$/i.test(query)
        ? {
            endpoint: 'treg.amazon.product.reviews',
            body: { asin: query.toUpperCase() },
            field: 'reviews',
          }
        : null;
    default:
      return null;
  }
}

const itemSchema = z.record(
  z.string(),
  z.union([z.string(), z.number()]).transform(String).catch(''),
);
const outputSchema = z.object({
  posts: z.array(itemSchema).optional(),
  reviews: z.array(itemSchema).optional(),
});

function row(source: string, query: string, item: z.infer<typeof itemSchema>): ProviderResult {
  const field = (...keys: string[]) => keys.map((k) => item[k]).find((v) => v?.trim());
  const id = field('review_id', 'reviewId', 'tweet_id', 'rest_id', 'id');
  let url = field('reviewUrl', 'review_url', 'url');
  const permalink = field('permalink');
  if (source === 'reddit' && permalink?.startsWith('/')) url = 'https://www.reddit.com' + permalink;
  if (id && /^[a-z0-9]+$/i.test(id)) {
    if (source === 'amazon') url = 'https://www.amazon.com/gp/customer-reviews/' + id;
    if (source === 'g2')
      url ??= `https://www.g2.com/products/${query}/reviews/${query}-review-${id}`;
    if (source === 'x') url ??= 'https://x.com/i/status/' + id;
    if (source === 'reddit' && !permalink) url = 'https://www.reddit.com/comments/' + id;
  }
  if (source === 'amazon') url ??= 'https://www.amazon.com/product-reviews/' + query.toUpperCase();
  if (source === 'g2') url ??= `https://www.g2.com/products/${query}/reviews`;
  const text = field('selftext', 'text', 'full_text', 'rawText', 'body', 'content');
  const content =
    text ??
    [
      field('dislikes', 'cons', 'disliked', 'whatDoYouDislike'),
      field('likes', 'pros', 'liked', 'whatDoYouLike'),
    ]
      .filter(Boolean)
      .join(' ');
  const title = field('title', 'authorUsername', 'screen_name', 'author') ?? source;
  if (!content && !field('title')) return null;
  const review = source === 'amazon' || source === 'g2';
  const rating = field('rating');
  return {
    url,
    title: review && rating ? `${title} (rating ${rating})` : title,
    content,
    reviewKey: review
      ? JSON.stringify([
          title,
          content.slice(0, LIMITS.snippetChars),
          field('date', 'publishedAt', 'published_at'),
        ])
      : undefined,
    published_date: field(
      'publishedAt',
      'published_at',
      'created_at_iso',
      'created_at',
      'date',
      'created',
    ),
  };
}

export async function searchTreg(
  fetchImpl: typeof fetch,
  token: string,
  source: string,
  checked: CheckedQuery,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const req = request(source, checked.query);
  if (!req || checked.site || checked.freshness)
    return {
      status: 'refused',
      reason: 'bad_arguments',
      message:
        'Use x or reddit with keywords, g2 with a product slug, or amazon with an ASIN. Omit site and freshness.',
    };
  const failed = {
    status: 'provider_error',
    message: 'Treg could not return results. Try again later.',
  };
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetchImpl(`${TREG.base}/call/${req.endpoint}:free`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'X-Treg-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403)
        return {
          status: 'no_key',
          reason: 'rejected',
          message: 'Check your Treg key in Settings → Tools → Web search.',
        };
      if (response.status === 429 || response.status === 402)
        return {
          ...failed,
          retryable: false,
          message: 'Treg’s free limit has been reached. Try again later.',
        };
      return failed;
    }
    const reply = z.object({ output: outputSchema }).safeParse(await response.json());
    if (!reply.success) return failed;
    const rows = req.field === 'posts' ? reply.data.output.posts : reply.data.output.reviews;
    if (!rows) return failed;
    return { rows: rows.map((value) => row(source, checked.query, value)) };
  } catch {
    signal?.throwIfAborted();
    return failed;
  }
}
