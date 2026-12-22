import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(p, 'utf8');

function ldBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

test('P2-4: /quiz/ hub has CollectionPage JSON-LD', () => {
  const b = ldBlocks(read('public/quiz/index.html'));
  assert.ok(b.length >= 1);
  const c = b.find((x) => x['@type'] === 'CollectionPage');
  assert.ok(c, 'CollectionPage missing');
  assert.equal(c.url, 'https://www.memoryduel.com/quiz/');
  assert.equal(c.isPartOf['@type'], 'WebSite');
});

test('P2-4: /daily/ has WebPage JSON-LD', () => {
  const b = ldBlocks(read('public/daily/index.html'));
  assert.ok(b.length >= 1);
  const w = b.find((x) => x['@type'] === 'WebPage');
  assert.ok(w, 'WebPage missing');
  assert.equal(w.url, 'https://www.memoryduel.com/daily/');
  assert.equal(w.isPartOf['@type'], 'WebSite');
});
