import { esc } from './utils.js';

// 카테고리별 Google 뉴스 검색어 (api/education.js 와 같게 유지)
const topics = {
  '정책·제도': '교육부 OR 교육정책 OR 교육과정 개정',
  '강원 교육': '강원교육청 OR 강원특별자치도교육청 OR 강원교총',
  '교원단체': '교총 OR 전교조 OR 교사노조 OR 교사노동조합연맹',
  '학교안전·교권': '학교폭력 OR 학교안전 OR 교권 OR 안전교육',
  '수업': '수업 사례 OR 수업 혁신 OR 교과 수업 OR 수업 나눔 OR 학생 참여 수업',
  'AI·에듀테크': 'AI 교육 OR 에듀테크 OR AI 교과서 OR 디지털 교육 OR 케리스',
  '교육 현장': 'site:hangyo.com OR site:edupress.kr OR site:educhang.co.kr OR site:eduinnews.co.kr',
};
const feeds = [
  // 교육 현장: 교육플러스 RSS + 교육 전문지(Google 뉴스)
  { topic: '교육 현장', url: 'https://www.edpl.co.kr/rss/S1N1.xml', rss: true },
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

const topicColors = {
  '정책·제도': '#3b82f6', '강원 교육': '#06b6d4', '교원단체': '#f59e0b', '학교안전·교권': '#ef4444',
  '수업': '#10b981', 'AI·에듀테크': '#8b5cf6', '교육 현장': '#64748b',
};

export function viewNews() {
  const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'full' }).format(new Date());
  const buttons = ['', ...Object.keys(topics)].map(topic =>
    `<button type="button" class="chip${selected === topic ? ' active' : ''}" data-topic="${topic}" aria-pressed="${selected === topic}">${topic || '전체'}</button>`).join('');
  return `<header class="page-head" style="--c:#f59e0b">
    <div class="ph-icon">🗞️</div>
    <div class="ph-text"><h1>교육뉴스</h1><p>${date} · 오늘 보도와 최근 30일 주제별 교육 이슈</p></div>
    <button type="button" class="btn btn-ghost" id="news-refresh">↻ 새로고침</button>
  </header>
  <div id="news-topic" class="tag-row news-filters" role="group" aria-label="관심 주제">${buttons}</div>
  <div id="news-list" aria-live="polite"><div class="empty-mini"><span>🗞️</span>기사를 불러오는 중이에요…</div></div>`;
}

function summarize(description) {
  const plain = new DOMParser().parseFromString(description, 'text/html').body.textContent
    .replace(/^\s*\[교육플러스[^\]]*\]\s*/, '').replace(/\s+/g, ' ').trim();
  const first = plain.match(/^.{12,210}?[다요][.!?](?=\s|$|[가-힣])/u);
  if (first) return first[0];
  return plain.length > 210 ? plain.slice(0, 209).trimEnd() + '…' : plain;
}

async function readFeed({ topic, url, rss }) {
  if (!rss) {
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
    const search = !rss;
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
  const priority = Object.keys(topics).flatMap(topic => available.filter(a => a.topic === topic).slice(0, 2));
  const seen = new Set();
  const articles = [...priority, ...available.sort(newest)].filter(a => {
    if (seen.has(a.title) || seen.has(a.link)) return false;
    seen.add(a.title);
    seen.add(a.link);
    return true;
  }).slice(0, 24).sort(newest);
  const notice = edition.missing.length ? `<p class="news-notice">⚠ 갱신 지연 · ${esc(edition.missing.join(', '))}</p>` : '';
  if (!articles.length) return notice + '<div class="empty-mini"><span>🗞</span>최근 30일 동안 표시할 기사가 없어요.</div>';
  const card = item => `<a class="record-card news-card" style="--c:${topicColors[item.topic] || '#3b82f6'}"
      href="${esc(item.link)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(item.title)} 원문 보기 (새 창)">
    <div class="rc-top"><span class="news-pill">${esc(item.topic)}</span><span class="rc-period">${esc(item.date.slice(5).replace('-', '.'))}</span></div>
    <h3 class="rc-title">${esc(item.title)}</h3>
    ${item.summary ? `<p class="rc-desc">${esc(item.summary)}</p>` : ''}
    <div class="news-foot"><span>${esc(item.source)}</span><span class="news-go">원문 보기 ↗</span></div>
  </a>`;
  const groups = [['오늘 보도', articles.filter(a => a.date === today)], ['최근 이슈', articles.filter(a => a.date !== today)]];
  return notice + groups.filter(([, list]) => list.length).map(([name, list]) => `<section class="news-group">
    <header class="card-head news-group-head"><h2>${name}</h2><span class="chip-sm">${list.length}건</span></header>
    <div class="record-grid">${list.map(card).join('')}</div></section>`).join('');
}

export async function loadNews() {
  const list = document.getElementById('news-list');
  if (!list) return;
  const filters = document.getElementById('news-topic');
  filters.onclick = event => {
    const button = event.target.closest('button[data-topic]');
    if (!button) return;
    selected = button.dataset.topic;
    for (const choice of filters.children) {
      choice.setAttribute('aria-pressed', String(choice === button));
      choice.classList.toggle('active', choice === button);
    }
    loadNews();
  };
  const refresh = document.getElementById('news-refresh');
  if (refresh) refresh.onclick = () => { if (edition) edition.fetched = 0; loadNews(); };
  let failed = false;
  if (!edition || Date.now() - edition.fetched >= refreshInterval ||
      koreanDate.format(edition.fetched) !== koreanDate.format(new Date())) {
    try {
      pending ??= fetchEdition().finally(() => { pending = undefined; });
      await pending;
    } catch { failed = true; }
  }
  if (!list.isConnected) return;
  list.innerHTML = (failed ? '<p class="news-notice" role="status">뉴스를 갱신하지 못했어요. <button class="btn btn-ghost" type="button">다시 시도</button></p>' : '') +
    (edition ? cards(koreanDate.format(new Date())) : '');
  list.querySelector('button')?.addEventListener('click', loadNews);
}

window.setInterval(() => { if (!document.hidden) loadNews(); }, refreshInterval);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadNews(); });
