import { renderReply } from '@/chat/markdown';

test('an image whose target isn’t http(s) never becomes a link', () => {
  for (const target of ['javascript:alert(1)', 'data:text/html,hi'])
    expect(renderReply(`![x](${target})`, undefined).slots[0]).toMatchObject({
      url: null,
      src: null,
    });
  expect(renderReply('![x](http://plain.example/a.png)', undefined).slots[0]).toMatchObject({
    url: 'http://plain.example/a.png',
    src: null,
  });
});

test('bot markup cannot claim media slots or bypass reply sanitisation', () => {
  const out = renderReply(
    '<span data-media-slot="0-0"></span><span data-favicon-slot="0-0"></span><iframe src="https://evil.example"></iframe><img src="https://evil.example/pixel.gif" onerror="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)">x</a><form><input></form>\n\n[ok](https://example.com)',
    undefined,
  );
  expect(out.html).not.toMatch(/<iframe|<img|onerror|<script|javascript:|<form|<input/);
  expect(out.html).toMatch(
    /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">ok<\/a>/,
  );
  expect(out.html).not.toContain(`data-media-slot="${out.nonce}-`);
  expect(out.html).not.toContain(`data-favicon-slot="${out.nonce}-`);
  expect(out.slots).toEqual([]);
  expect(out.favicons).toEqual([]);
});
