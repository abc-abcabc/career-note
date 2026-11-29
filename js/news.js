import { esc } from './utils.js';

const feed = 'https://www.edpl.co.kr/rss/S1N1.xml';
const koreanDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
const refreshInterval = 15 * 60 * 1000;
let edition;
let pending;

export function viewNews() {
  return `<header class="page-head"><div class="ph-icon">📰</div><div class="ph-text">
    <h1>오늘의 교육뉴스</h1><p>교육플러스에서 전하는 교육 현장과 정책 소식</p></div></header>
    <div id="news-list" class="stack" aria-live="polite">기사를 불러오는 중입니다.</div>`;
}

function summarize(description) {
  const plain = new DOMParser().parseFromString(description, 'text/html').body.textContent
    .replace(/^\s*\[교육플러스[^\]]*\]\s*/, '').replace(/\s+/g, ' ').trim();
  const first = plain.match(/^.{12,210}?[다요][.!?](?=\s|$|[가-힣])/u);
  if (first) return first[0];
  return plain.length > 210 ? plain.slice(0, 209).trimEnd() + '…' : plain;
}

async function fetchEdition() {
  const response = await fetch('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(feed),
    { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('feed');
  const data = await response.json();
  if (data.status !== 'ok' || !Array.isArray(data.items)) throw new Error('feed');
  const seen = new Set();
  const articles = data.items.filter(item => {
    if (!item.title || !/^https?:\/\/(?:www\.)?edpl\.co\.kr\//i.test(item.link) ||
        !/^\d{4}-\d{2}-\d{2}/.test(item.pubDate) || seen.has(item.link)) return false;
    seen.add(item.link);
    return true;
  }).sort((a, b) => b.pubDate.localeCompare(a.pubDate));
  edition = { articles, fetched: Date.now() };
}

function cards(today) {
  const articles = edition.articles.filter(item => item.pubDate.startsWith(today)).slice(0, 5);
  if (!articles.length) return `<p class="card">${today}에 발행된 기사가 아직 없습니다.</p>`;
  return articles.map(item => `<article class="card news-story">
    <div><small class="muted">교육플러스 · ${esc(item.pubDate.slice(0, 16))}</small>
    <h2>${esc(item.title)}</h2><p>${esc(summarize(item.description || item.content || ''))}</p></div>
    <a class="btn btn-ghost" href="${esc(item.link)}" target="_blank" rel="noopener noreferrer"
       aria-label="${esc(item.title)} 원문 보기 (새 창)">원문 보기</a></article>`).join('');
}

export async function loadNews() {
  const list = document.getElementById('news-list');
  if (!list) return;
  let failed = false;
  if (!edition || Date.now() - edition.fetched >= refreshInterval ||
      koreanDate.format(edition.fetched) !== koreanDate.format(new Date())) {
    try {
      pending ??= fetchEdition().finally(() => { pending = undefined; });
      await pending;
    } catch { failed = true; }
  }
  if (!list.isConnected) return;
  list.innerHTML = (failed ? '<p role="status">뉴스를 갱신하지 못했습니다. <button class="btn btn-ghost" type="button">다시 시도</button></p>' : '') +
    (edition ? cards(koreanDate.format(new Date())) : '');
  list.querySelector('button')?.addEventListener('click', loadNews);
}

window.setInterval(() => { if (!document.hidden) loadNews(); }, refreshInterval);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadNews(); });
