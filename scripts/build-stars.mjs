import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { koreaTime, rankSnapshot, repositoryName, validateHistory, weekOf } from '../docs/stars/model.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const historyPath = 'docs/stars/history.json';
const start = '<!-- weekly-stars:start -->';
const end = '<!-- weekly-stars:end -->';

export function catalogRepositories(resources) {
  const repositories = new Map();
  for (const { url } of resources) {
    const source = new URL(url);
    if (source.protocol !== 'https:' || source.hostname !== 'github.com') continue;
    const name = source.pathname.split('/').slice(1, 3).join('/');
    if (repositoryName.test(name)) repositories.set(name.toLowerCase(), name);
  }
  return [...repositories.values()];
}

async function fetchRepository(name, token, fetcher) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2026-03-10',
    'User-Agent': 'Agent-Stack-Brief-stars',
  };
  if (token) headers.Authorization = 'Bearer ' + token;

  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try {
      const url = 'https://api.github.com/repos/' + name.split('/').map(encodeURIComponent).join('/');
      response = await fetcher(url, { headers, signal: AbortSignal.timeout(10000) });
    } catch (error) {
      if (attempt === 2) throw new Error(name + ': GitHub API request failed.', { cause: error });
      await delay(1000 * (attempt + 1));
      continue;
    }
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      return null;
    }
    if (response.ok) {
      const repo = await response.json();
      if (repo.private === true) return null;
      return { id: repo.id, name: repo.full_name, stars: repo.stargazers_count };
    }

    const retryAfter = response.headers.get('retry-after');
    const retrySeconds = Number(retryAfter);
    const retryable = response.status >= 500
      || (response.status === 429 && retryAfter !== null && retrySeconds >= 1 && retrySeconds <= 20);
    await response.body?.cancel();
    if (!retryable || attempt === 2) {
      throw new Error(name + ': GitHub API returned HTTP ' + response.status + '.');
    }
    await delay((retryAfter && retrySeconds >= 1 && retrySeconds <= 20 ? retrySeconds : attempt + 1) * 1000);
  }
}

export async function collectHistory(history, resources, options = {}) {
  const { now = new Date(), token, fetcher = fetch } = options;
  const collectedAt = now.toISOString();
  const latest = history.snapshots.at(-1);
  if (latest && weekOf(latest.collectedAt) >= weekOf(collectedAt)) return history;

  const repos = new Map();
  const unavailable = [];
  for (const name of catalogRepositories(resources)) {
    const repo = await fetchRepository(name, token, fetcher);
    if (repo) repos.set(repo.id, repo);
    else unavailable.push(name);
  }
  const snapshot = {
    collectedAt,
    repos: [...repos.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')),
    unavailable,
  };
  return validateHistory({ ...history, snapshots: [...history.snapshots, snapshot] });
}

export function renderSummary(history, language) {
  const en = language === 'en';
  const lines = [start, '', en ? '## Weekly GitHub stars' : '## 주간 GitHub 스타', ''];
  if (history.snapshots.length === 0) {
    lines.push(en ? 'Waiting for the first weekly count.' : '첫 주간 집계를 기다리고 있습니다.');
  } else {
    const { current, previous, rows } = rankSnapshot(history.snapshots, history.snapshots.length - 1);
    const top = rows.filter(row => row.change !== null).slice(0, 5);
    const date = koreaTime(current.collectedAt).slice(0, 10);
    if (!top.length) {
      lines.push(en
        ? `**${date} KST** · ${rows.length} repositories counted. Weekly changes appear after two consecutive weekly counts.`
        : `**${date} KST** · 저장소 ${rows.length}개 집계. 연속 두 주의 집계가 모이면 주간 순증을 표시합니다.`);
    } else {
      const startDate = koreaTime(previous.collectedAt).slice(0, 10);
      const stars = new Intl.NumberFormat(language);
      const change = new Intl.NumberFormat(language, { signDisplay: 'exceptZero' });
      lines.push(
        `**${startDate} → ${date} KST**`,
        '',
        en ? '| Repository | Weekly change | Total stars |' : '| 저장소 | 주간 순증 | 누적 스타 |',
        '| --- | ---: | ---: |',
        ...top.map(row => `| [${row.name}](https://github.com/${row.name}) | ${change.format(row.change)} | ${stars.format(row.stars)} |`),
      );
    }
  }
  const page = 'https://yunsell.github.io/ai-agent-skills-korean/stars/' + (en ? 'en.html' : 'index.html');
  lines.push('', en ? `[Full rankings and past weeks](${page})` : `[전체 순위와 지난 주 기록](${page})`, '', end);
  return lines.join('\n');
}

async function main() {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const write = (file, content) => fs.writeFileSync(path.join(root, file), content);
  const mode = process.argv[2];
  if (!['--collect', '--check'].includes(mode)) throw new Error('Use --collect or --check.');
  const original = validateHistory(JSON.parse(read(historyPath)));
  const history = mode === '--collect'
    ? await collectHistory(original, JSON.parse(read('docs/catalog/data.json')).resources, {
      token: process.env.GITHUB_TOKEN,
    })
    : original;

  const files = [['README.md', 'ko'], ['README.en.md', 'en']].map(([file, language]) => {
    const before = read(file);
    const blocks = before.match(/<!-- weekly-stars:start -->\n[\s\S]*?<!-- weekly-stars:end -->/g);
    assert.equal(blocks?.length, 1, file + ': expected one weekly stars section.');
    return { file, before, after: before.replace(blocks[0], () => renderSummary(history, language)) };
  });
  if (mode === '--check') {
    for (const { file, before, after } of files) assert.equal(before, after, file + ': stale weekly stars summary.');
    console.log('PASS: verified weekly star history and both README summaries.');
    return;
  }

  if (history !== original) write(historyPath, JSON.stringify(history, null, 2) + '\n');
  for (const { file, before, after } of files) if (before !== after) write(file, after);
  const current = history.snapshots.at(-1);
  console.log(current.collectedAt + ': ' + current.repos.length + ' repositories counted.');
  if (current.unavailable.length) console.log('Unavailable: ' + current.unavailable.join(', '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
