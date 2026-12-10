const dayMs = 24 * 60 * 60 * 1000;
const koreaOffsetMs = 9 * 60 * 60 * 1000;

export const repositoryName = /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/;

export function koreaTime(timestamp) {
  return new Date(Date.parse(timestamp) + koreaOffsetMs).toISOString();
}

export function weekOf(timestamp) {
  const date = new Date(koreaTime(timestamp).slice(0, 10) + 'T00:00:00Z');
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - daysSinceMonday * dayMs).toISOString().slice(0, 10);
}

export function validateHistory(data) {
  if (data?.schema !== 1 || !Array.isArray(data.snapshots)) {
    throw new Error('Invalid star history.');
  }

  let lastWeek = '';
  for (const snapshot of data.snapshots) {
    if (typeof snapshot?.collectedAt !== 'string' || !snapshot.collectedAt.endsWith('Z')
      || !Number.isFinite(Date.parse(snapshot.collectedAt)) || !Array.isArray(snapshot.repos)
      || !snapshot.repos.length || !Array.isArray(snapshot.unavailable)) {
      throw new Error('Invalid star snapshot.');
    }
    const week = weekOf(snapshot.collectedAt);
    if (week <= lastWeek) throw new Error('Snapshots must be ordered with one per week.');
    lastWeek = week;

    const ids = new Set();
    const names = new Set();
    for (const repo of snapshot.repos) {
      if (!Number.isSafeInteger(repo?.id) || repo.id <= 0 || typeof repo.name !== 'string'
        || !repositoryName.test(repo.name) || !Number.isSafeInteger(repo.stars)
        || repo.stars < 0 || ids.has(repo.id) || names.has(repo.name.toLowerCase())) {
        throw new Error('Invalid repository in star snapshot.');
      }
      ids.add(repo.id);
      names.add(repo.name.toLowerCase());
    }
    if (!snapshot.unavailable.every(name => typeof name === 'string' && repositoryName.test(name))) {
      throw new Error('Invalid unavailable repository.');
    }
  }
  return data;
}

export function rankSnapshot(snapshots, index) {
  const current = snapshots[index];
  const prior = snapshots[index - 1];
  const currentWeek = Date.parse(weekOf(current.collectedAt));
  const previous = prior && currentWeek - Date.parse(weekOf(prior.collectedAt)) === 7 * dayMs
    ? prior
    : null;

  const previousCounts = new Map(previous?.repos.map(repo => [repo.id, repo.stars]));
  const rows = current.repos.map(repo => ({
    ...repo,
    change: previousCounts.has(repo.id) ? repo.stars - previousCounts.get(repo.id) : null,
  }));
  rows.sort((a, b) => {
    if (a.change !== b.change) {
      if (a.change === null) return 1;
      if (b.change === null) return -1;
      return b.change - a.change;
    }
    return b.stars - a.stars || a.name.localeCompare(b.name, 'en');
  });

  return { current, previous, rows };
}
