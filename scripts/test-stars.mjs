import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankSnapshot, validateHistory, weekOf } from '../docs/stars/model.mjs';
import { catalogRepositories, collectHistory, renderSummary } from './build-stars.mjs';

const empty = { schema: 1, snapshots: [] };
const repo = (id, name, stars) => ({ id, name, stars });
const snapshot = (collectedAt, repos) => ({ collectedAt, repos, unavailable: [] });
const initial = snapshot('2026-12-10T12:17:24.000Z', [
  repo(1, 'agent/alpha', 1_000), repo(2, 'agent/beta', 50), repo(3, 'agent/gamma', 5),
]);
const next = snapshot('2026-12-17T12:17:24.000Z', [
  repo(1, 'new-owner/alpha', 1_004), repo(2, 'agent/beta', 59),
  repo(3, 'agent/gamma', 2), repo(4, 'agent/new', 1_900),
]);

test('weeks start on Mondays in Korea time', () => {
  assert.equal(weekOf('2026-12-06T14:59:59Z'), '2026-11-30');
  assert.equal(weekOf('2026-12-06T15:00:00Z'), '2026-12-07');
});

test('ranking matches renamed repositories by ID and keeps missing changes after numeric changes', () => {
  const first = rankSnapshot([initial], 0);
  assert.equal(first.previous, null);
  assert.deepEqual(first.rows.map(row => [row.name, row.change]), [
    ['agent/alpha', null], ['agent/beta', null], ['agent/gamma', null],
  ]);

  const week = rankSnapshot([initial, next], 1);
  assert.equal(week.previous, initial);
  assert.deepEqual(week.rows.map(row => [row.name, row.change]), [
    ['agent/beta', 9], ['new-owner/alpha', 4], ['agent/gamma', -3], ['agent/new', null],
  ]);
  const gap = rankSnapshot([initial, { ...next, collectedAt: '2026-12-24T12:17:24Z' }], 1);
  assert.equal(gap.previous, null);
  assert(gap.rows.every(row => row.change === null));
});

test('both README summaries show the same top five and the actual dates', () => {
  const previous = snapshot(initial.collectedAt, Array.from({ length: 6 }, (_, i) => repo(i + 1, 'test/repo-' + i, 100)));
  const current = snapshot(next.collectedAt, Array.from({ length: 6 }, (_, i) => repo(i + 1, 'test/repo-' + i, 100 + i)));
  const history = validateHistory({ ...empty, snapshots: [previous, current] });
  for (const language of ['ko', 'en']) {
    const summary = renderSummary(history, language);
    assert(summary.includes('2026-12-10 → 2026-12-17 KST'));
    assert.equal(summary.match(/^\| \[/gm).length, 5);
    assert(summary.includes('[test/repo-5](https://github.com/test/repo-5) | +5 | 105'));
    assert(!summary.includes('test/repo-0'));
    assert(!renderSummary({ ...empty, snapshots: [initial] }, language).includes('| ---'));
  }
});

test('catalog URLs group folders and duplicate repository links', () => {
  const resources = [
    'https://github.com/agent/alpha',
    'https://github.com/AGENT/alpha/tree/main/skills',
    'https://github.com/agent/beta?ref=main',
    'https://official.example.com/docs',
  ].map(url => ({ url }));
  assert.deepEqual(catalogRepositories(resources), ['AGENT/alpha', 'agent/beta']);
});

test('collection deduplicates repository redirects and records missing repositories', async () => {
  const resources = ['old-alpha', 'alpha', 'missing'].map(name => ({ url: 'https://github.com/agent/' + name }));
  const requests = [];
  const saved = await collectHistory(empty, resources, {
    now: new Date(initial.collectedAt),
    fetcher: async url => {
      requests.push(url);
      if (url.endsWith('/missing')) return new Response(null, { status: 404 });
      return Response.json({ id: 1, full_name: 'agent/alpha', stargazers_count: 42, private: false });
    },
  });
  assert.equal(requests.length, 3);
  assert.deepEqual(saved.snapshots[0], { ...initial, repos: [repo(1, 'agent/alpha', 42)], unavailable: ['agent/missing'] });
  assert.equal(await collectHistory(saved, resources, {
    now: new Date('2026-12-11T00:00:00Z'),
    fetcher: () => assert.fail('A repeated collection in the same week should skip requests'),
  }), saved);
});

test('a failed request leaves the previous snapshot available', async () => {
  const history = { ...empty, snapshots: [initial] };
  const resources = ['alpha', 'beta'].map(name => ({ url: 'https://github.com/agent/' + name }));
  await assert.rejects(collectHistory(history, resources, {
    now: new Date(next.collectedAt),
    fetcher: async url => url.endsWith('/alpha')
      ? Response.json({ id: 1, full_name: 'agent/alpha', stargazers_count: 55, private: false })
      : new Response(null, { status: 403 }),
  }), /HTTP 403/);
  assert.deepEqual(history.snapshots, [initial]);
  assert.throws(() => validateHistory({ ...empty, snapshots: [initial, initial] }), /one per week/);
});
