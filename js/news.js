import { esc } from './utils.js';

const topics = {
  '교육부': '교육부', '교육청': '교육청 OR 교육감', '케리스': '케리스 OR 한국교육학술정보원',
  '교총': '교총 OR 한국교원단체총연합회', '전교조': '전교조 OR 전국교직원노동조합',
  '교사노조': '교사노조 OR 교사노동조합연맹 OR 초등교사노조',
};
const feeds = [
  { topic: '교육 현장', url: 'https://www.edpl.co.kr/rss/S1N1.xml' },
  ...Object.entries(topics).map(([topic, query]) => ({
    topic, url: 'https://news.google.com/rss/search?hl=ko&gl=KR&ceid=KR:ko&q=' +
      encodeURIComponent(query + ' when:30d'),
  })),
];
let selected = '';
const koreanDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
const refreshInterval = 15 * 60 * 1000;
let edition;
let pending;

export function viewNews() {
  const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'full' }).format(new Date());
  const buttons = ['', ...Object.keys(topics), '교육 현장'].map(topic =>
    `<button type="button" data-topic="${topic}" aria-pressed="${selected === topic}">${topic || '전체'}</button>`).join('');
  return `<section class="news-edition"><header class="news-mast">
    <time>${date}</time><h1>오늘의 <strong>교육뉴스</strong></h1>
    <p>오늘 보도와 최근 30일의 기관별 교육 이슈</p></header>
    <div id="news-topic" class="news-filters" role="group" aria-label="관심 기관">${buttons}</div>
    <div id="news-list" aria-live="polite">기사를 불러오는 중입니다.</div></section>`;
}

function summarize(description) {
  const plain = new DOMParser().parseFromString(description, 'text/html').body.textContent
    .replace(/^\s*\[교육플러스[^\]]*\]\s*/, '').replace(/\s+/g, ' ').trim();
  const first = plain.match(/^.{12,210}?[다요][.!?](?=\s|$|[가-힣])/u);
  if (first) return first[0];
  return plain.length > 210 ? plain.slice(0, 209).trimEnd() + '…' : plain;
}

async function readFeed({ topic, url }) {
  if (topic !== '교육 현장') {
    try {
      const response = await fetch('/api/education?topic=' + encodeURIComponent(topic), { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('feed');
      const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
      if (!xml.querySelector('rss > channel')) throw new Error('feed');
      return [...xml.querySelectorAll('channel > item')].flatMap(item => {
        const value = tag => item.querySelector(tag)?.textContent.trim() || '';
        const link = value('link');
        const source = value('source');
        const headline = value('title');
        const date = Date.parse(value('pubDate'));
        if (!headline || !Number.isFinite(date) || !link.startsWith('https://news.google.com/')) return [];
        const title = source && headline.endsWith(' - ' + source) ? headline.slice(0, -source.length - 3) : headline;
        const related = new DOMParser().parseFromString(value('description'), 'text/html');
        const other = [...related.querySelectorAll('a')].map(a => a.textContent.trim()).find(t => t && !headline.includes(t));
        return [{ title, source, date: koreanDate.format(date), link, topic, summary: other ? '관련 보도 · ' + other : '' }];
      }).sort((a, b) => b.date.localeCompare(a.date));
    } catch { /* Local static previews can also read the public JSON feed. */ }
  }
  const response = await fetch('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(url),
    { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('feed');
  const data = await response.json();
  if (data.status !== 'ok' || !Array.isArray(data.items)) throw new Error('feed');
  return data.items.flatMap(item => {
    if (!item.title || !/^https?:\/\/(?:news\.google\.com|(?:www\.)?edpl\.co\.kr)\//i.test(item.link) ||
        !/^\d{4}-\d{2}-\d{2}/.test(item.pubDate)) return [];
    const search = topic !== '교육 현장';
    const split = search ? item.title.lastIndexOf(' - ') : -1;
    const title = split < 0 ? item.title : item.title.slice(0, split);
    const source = split >= 0 ? item.title.slice(split + 3) : search ? 'Google 뉴스' : '교육플러스';
    const date = search ? koreanDate.format(new Date(item.pubDate.replace(' ', 'T') + 'Z')) : item.pubDate.slice(0, 10);
    return [{ title, topic, source, date, link: item.link,
      summary: search ? '' : summarize(item.description || item.content || '') }];
  }).sort((a, b) => b.date.localeCompare(a.date));
}

async function fetchEdition() {
  const results = await Promise.allSettled(feeds.map(readFeed));
  if (results.every(result => result.status === 'rejected')) throw new Error('feeds');
  const missing = [];
  const articles = results.flatMap((result, i) => {
    if (result.status === 'fulfilled') return result.value;
    const topic = feeds[i].topic;
    missing.push(topic);
    return edition?.articles.filter(article => article.topic === topic) || [];
  });
  edition = { articles, missing, fetched: Date.now() };
}

function cards(today) {
  const cutoff = koreanDate.format(Date.now() - 30 * 86400000);
  const available = edition.articles.filter(a => (!selected || a.topic === selected) && a.date >= cutoff && a.date <= today);
  // Reserve space for each institution before filling remaining slots by recency.
  const newest = (a, b) => b.date.localeCompare(a.date);
  const priority = feeds.flatMap(({topic}) => available.filter(a => a.topic === topic).slice(0, 2));
  const seen = new Set();
  const articles = [...priority, ...available.sort(newest)].filter(a => {
    if (seen.has(a.title) || seen.has(a.link)) return false;
    seen.add(a.title);
    seen.add(a.link);
    return true;
  }).slice(0, 24).sort(newest);
  const notice = edition.missing.length ? `<p class="muted">갱신 지연 · ${esc(edition.missing.join(', '))}</p>` : '';
  if (!articles.length) return notice + '<p class="card">최근 30일 동안 표시할 기사가 없습니다.</p>';
  return notice + articles.map((item, i) => {
    const group = item.date === today ? '오늘 보도' : '최근 이슈';
    const heading = !i || (articles[i-1].date === today && item.date !== today) ? `<h2 class="news-section-title">${group}</h2>` : '';
    return heading + `<article class="news-story">
    <div><small><b>${esc(item.topic)}</b> ${esc(item.source)} · ${esc(item.date)}</small>
    <h3>${esc(item.title)}</h3>${item.summary ? `<p>${esc(item.summary)}</p>` : ''}</div>
    <a class="news-link" href="${esc(item.link)}" target="_blank" rel="noopener noreferrer"
       aria-label="${esc(item.title)} 원문 보기 (새 창)">원문 보기</a></article>`;
  }).join('');
}

export async function loadNews() {
  const list = document.getElementById('news-list');
  if (!list) return;
  const filters = document.getElementById('news-topic');
  filters.onclick = event => {
    const button = event.target.closest('button[data-topic]');
    if (!button) return;
    selected = button.dataset.topic;
    for (const choice of filters.children) choice.setAttribute('aria-pressed', String(choice === button));
    loadNews();
  };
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
