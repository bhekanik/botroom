import test from 'node:test';
import assert from 'node:assert/strict';
import { checkBaseUrl, checkReachVia } from '../../server/models/own-server.ts';

test('checkBaseUrl allows http for loopback, LAN, and Tailscale hosts while requiring https for public hosts', () => {
  assert.equal(checkBaseUrl('https://ollama.example.com/', 'Ollama'), 'https://ollama.example.com');
  assert.equal(checkBaseUrl('http://127.0.0.1:11434/', 'Ollama'), 'http://127.0.0.1:11434');
  assert.equal(checkBaseUrl('http://192.168.1.40:11434/v1', 'Ollama'), 'http://192.168.1.40:11434');
  assert.equal(checkBaseUrl('http://100.64.2.5:8880/', 'speech'), 'http://100.64.2.5:8880');
  assert.equal(checkBaseUrl('http://gpu-box.local:11434', 'Ollama'), 'http://gpu-box.local:11434');
  assert.equal(
    checkBaseUrl('http://gpu-box.tailnet.ts.net:11434', 'Ollama'),
    'http://gpu-box.tailnet.ts.net:11434',
  );
  assert.throws(() => checkBaseUrl('http://ollama.example.com', 'Ollama'), /https/i);
  assert.throws(() => checkBaseUrl('http://169.254.169.254:80', 'Ollama'), /https/i);
});

test('checkReachVia allows private LAN and Tailscale IPs for plain http while blocking public IPs', () => {
  assert.equal(checkReachVia('127.0.0.1', 'http://localhost:11434'), '127.0.0.1');
  assert.equal(checkReachVia('192.168.1.40', 'http://gpu.local:11434'), '192.168.1.40');
  assert.equal(checkReachVia('100.64.2.5', 'http://gpu.tailnet.ts.net:11434'), '100.64.2.5');
  assert.equal(checkReachVia('203.0.113.10', 'https://gpu.example.com'), '203.0.113.10');
  assert.throws(() => checkReachVia('203.0.113.10', 'http://gpu.local:11434'), /public address/i);
});
