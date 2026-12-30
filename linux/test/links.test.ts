import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationIn, linkIn, parseLink } from '../src/links.ts';

const path = (raw: string) => {
  const link = parseLink(raw);
  return link?.kind === 'path' ? link.path : null;
};

test('home and chat links become paths on the server', () => {
  assert.equal(path('botroom://home'), '/');
  assert.equal(path('botroom://chat/bot-1'), '/b/bot-1');
  assert.equal(path('botroom://chat/bot-1/chat-1'), '/b/bot-1/c/chat-1');
  assert.equal(path('botroom://chat/bot-1/chat-1?card=c%201'), '/b/bot-1/c/chat-1?card=c%201');
});

test('a link cannot leave the conversation paths', () => {
  assert.equal(path('botroom://chat/..%2F..%2Fapi/x'), '/b/..%2F..%2Fapi/c/x');
  assert.equal(path('botroom://chat/a?draft=send+this'), '/b/a');
  for (const raw of [
    'botroom://chat',
    'botroom://chat/a/b/c',
    'botroom://chat/%E0%A4%A/b',
    'botroom://signed-in?code=1',
    'https://example.com/b/a',
    'nonsense',
  ])
    assert.equal(parseLink(raw), null, raw);
});

test('a connect link names one acceptable server', () => {
  assert.deepEqual(parseLink('botroom://connect?server=https://botroom.example.com/x'), {
    kind: 'connect',
    server: 'https://botroom.example.com',
  });
  for (const query of [
    '',
    '?server=http://example.com',
    '?server=https://a.test&server=https://b.test',
  ])
    assert.equal(parseLink(`botroom://connect${query}`), null, query);
});

test('the link is found among the switches that Chromium adds', () => {
  assert.equal(linkIn(['app', '--ozone-platform=wayland', 'botroom://home']), 'botroom://home');
  assert.equal(linkIn(['app', '--message']), null);
});

test('only an open conversation on the server is remembered', () => {
  const server = 'https://botroom.example.com';
  assert.equal(conversationIn(`${server}/b/a/c/1?card=x`, server), '/b/a/c/1');
  assert.equal(conversationIn(`${server}/g/team`, server), '/g/team');
  for (const url of ['/', '/b/a', '/b/a/chats', '/g/new', '/search'])
    assert.equal(conversationIn(server + url, server), null, url);
  assert.equal(conversationIn('https://other.example.com/b/a/c/1', server), null);
});
