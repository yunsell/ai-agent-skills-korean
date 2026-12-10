import { koreaTime, rankSnapshot, validateHistory, weekOf } from './model.mjs';

const language = document.documentElement.lang;
const en = language === 'en';
const number = new Intl.NumberFormat(language);
const signedNumber = new Intl.NumberFormat(language, { signDisplay: 'exceptZero' });
const select = document.querySelector('#week');
const weekControl = document.querySelector('#week-control');
const status = document.querySelector('#status');
const period = document.querySelector('#period');
const message = document.querySelector('#message');
const table = document.querySelector('#rankings');
const tbody = document.querySelector('#rows');
const coverage = document.querySelector('#coverage');
const error = document.querySelector('#error');
const retry = document.querySelector('#retry');
const languageLink = document.querySelector('#language');
const otherLanguage = new URL(languageLink.href);
let snapshots = [];

function formatDate(timestamp) {
  return koreaTime(timestamp).slice(0, 16).replace('T', ' ');
}

function renderRows(rows) {
  tbody.replaceChildren(...rows.map((row, index) => {
    const tr = document.createElement('tr');
    tr.insertCell().textContent = number.format(index + 1);
    const name = document.createElement('th');
    name.scope = 'row';
    const link = document.createElement('a');
    link.href = 'https://github.com/' + row.name;
    link.textContent = row.name;
    name.append(link);
    tr.append(name);

    const change = tr.insertCell();
    change.className = 'number';
    change.classList.toggle('positive', row.change > 0);
    change.textContent = row.change === null ? '—' : signedNumber.format(row.change);

    const total = tr.insertCell();
    total.className = 'number';
    total.textContent = number.format(row.stars);
    return tr;
  }));
}

function render() {
  if (snapshots.length === 0) {
    status.textContent = en ? 'Waiting for the first weekly count.' : '첫 주간 집계를 기다리고 있습니다.';
    return;
  }

  const week = new URL(location.href).searchParams.get('week');
  const requested = snapshots.findIndex(snapshot => weekOf(snapshot.collectedAt) === week);
  const index = requested < 0 ? snapshots.length - 1 : requested;
  const { current, previous, rows } = rankSnapshot(snapshots, index);
  select.value = weekOf(current.collectedAt);
  if (requested >= 0) otherLanguage.searchParams.set('week', week);
  else otherLanguage.searchParams.delete('week');
  languageLink.href = otherLanguage.href;

  const compared = rows.some(row => row.change !== null);
  const count = number.format(rows.length);
  status.textContent = en
    ? `${count} repositories · sorted by ${compared ? 'weekly change' : 'total stars'}`
    : `저장소 ${count}개 · ${compared ? '주간 순증순' : '누적 스타순'}`;
  const currentTime = formatDate(current.collectedAt);
  period.textContent = (previous ? formatDate(previous.collectedAt) + ' → ' : '') + currentTime + ' KST';
  period.hidden = false;
  message.hidden = compared;
  message.textContent = en
    ? 'Weekly changes appear after two comparable weekly counts.'
    : '연속 두 주의 집계가 모이면 주간 순증을 표시합니다.';
  coverage.hidden = current.unavailable.length === 0;
  if (!coverage.hidden) {
    coverage.textContent = en
      ? `Unavailable at this count · ${current.unavailable.join(', ')}`
      : `이번 집계에서 확인할 수 없었던 저장소 · ${current.unavailable.join(', ')}`;
  }
  renderRows(rows);
  table.hidden = false;
  weekControl.hidden = false;
}

async function loadHistory() {
  retry.disabled = true;
  error.hidden = true;
  status.textContent = en ? 'Loading star history…' : '집계 기록을 불러오는 중입니다…';
  try {
    const response = await fetch('./history.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Failed to load history.');
    ({ snapshots } = validateHistory(await response.json()));
    select.replaceChildren(...[...snapshots].reverse().map(snapshot => {
      const option = document.createElement('option');
      option.value = weekOf(snapshot.collectedAt);
      option.textContent = koreaTime(snapshot.collectedAt).slice(0, 10);
      return option;
    }));
    select.disabled = snapshots.length < 2;
    render();
  } catch {
    status.textContent = '';
    error.hidden = false;
  } finally {
    retry.disabled = false;
  }
}

select.addEventListener('change', () => {
  const url = new URL(location.href);
  const latest = snapshots.at(-1);
  if (select.value === weekOf(latest.collectedAt)) url.searchParams.delete('week');
  else url.searchParams.set('week', select.value);
  history.pushState(null, '', url);
  render();
});
window.addEventListener('popstate', render);
retry.addEventListener('click', loadHistory);
loadHistory();
