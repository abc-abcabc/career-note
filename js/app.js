import { firebaseConfig } from './firebase-config.js';
import { CATEGORIES, CATEGORY_MAP, fieldsOf, getField } from './schema.js';
import {
  esc, primaryDate, fmtDate, fmtPeriod, yearOf, yearSpan, trainingYear, daysUntil, careerMonths, fmtMonths,
  fmtNum, sumBy, tsOf, fmtValue, toCSV, download, todayStr, todayKorean,
} from './utils.js';
import { createFirebaseStore, createDemoStore } from './store.js';
import { SAMPLE_RECORDS } from './sample.js';
import { viewNews, loadNews } from './news.js';

/* ───────────────────────── 상태 ───────────────────────── */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const DEFAULT_SETTINGS = { name: '', position: '', school: '', subject: '', email: '', phone: '', birthDate: '', retirementAge: 65, stopSalaryAtRetirement: false, trainingGoal: 60, alertDays: 90, trainingCategories: ['학교 관련', '학교 외'], financeItems: [], cashflowEntries: [], fixedFlows: [], projectionEvents: [] };
const THIS_YEAR = new Date().getFullYear();

const state = {
  user: null,
  records: [],
  settings: { ...DEFAULT_SETTINGS },
  loaded: false,
  route: { view: 'dashboard', cat: null },
  search: '',
  filterYear: '',
  hospitalView: 'visits',
  growthView: 'dailylog',
  reportUnit: 'week',
  reportOffset: 0,
  filterTag: '',
  filterCat: '',
  trainingFilterCat: '',
  sort: 'desc',
  goalYear: THIS_YEAR,
  challengeYear: THIS_YEAR,
  todayDate: todayStr(),
  todaySearch: '',
  todayDoneOpen: false,
  thoughts: [],
  thinkingId: null,
  thinkingSearch: '',
  thinkingDate: todayStr(),
  thinkingMonth: todayStr().slice(0, 7),
  resume: { cats: CATEGORIES.filter((c) => !['dailylog', 'health', 'hospital', 'reservation'].includes(c.id)).map((c) => c.id), from: '', to: '', desc: false, profile: true },
  modal: { cat: null, record: null, fromPicker: false },
};

function getTrainingCategories() {
  const cats = state.settings?.trainingCategories;
  if (Array.isArray(cats) && cats.length > 0) return cats;
  return ['학교 관련', '학교 외'];
}

let store = null;
let unsubscribe = null;

/* ───────────────────────── 테마 (다크/라이트) ───────────────────────── */
function initTheme() {
  const saved = localStorage.getItem('careernote-theme') || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  applyTheme(saved);
}

function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('careernote-theme', t);
  const btn = $('#btn-theme');
  if (btn) btn.textContent = t === 'light' ? '🌙' : '☀️';
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const next = cur === 'light' ? 'dark' : 'light';
  applyTheme(next);
  toast(`${next === 'light' ? '라이트' : '다크'} 모드로 전환되었어요.`);
}

/* ───────────────────────── 부트 ───────────────────────── */
const isConfigured = () => firebaseConfig?.apiKey && !firebaseConfig.apiKey.startsWith('YOUR');

async function boot() {
  initTheme();
  captureQuickAdd();
  bindEvents();
  renderNavCats();
  applyNavOrder();
  const demo = new URLSearchParams(location.search).has('demo');
  try {
    if (demo) {
      store = createDemoStore(SAMPLE_RECORDS);
    } else if (isConfigured()) {
      // Firebase CDN 로딩에 최대 6초 타임아웃 적용 (네트워크 지연 시 무한 로딩 방지)
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Firebase SDK 연결 시간이 초과되었습니다. 네트워크 연결 상태를 확인해 주세요.')), 6000)
      );
      store = await Promise.race([createFirebaseStore(firebaseConfig), timeoutPromise]);
    } else {
      return showScreen('setup');
    }
  } catch (err) {
    console.error('초기화 실패:', err);
    showScreen('setup');
    const el = $('#setup-error');
    el.innerHTML = `⚠️ <b>초기화 실패:</b> ${esc(err.message)}<br><small style="margin-top:6px;display:inline-block">우선 아래 [샘플 데이터로 미리보기] 버튼을 누르시면 로컬에서 즉시 모든 기능을 체험하실 수 있습니다.</small>`;
    el.hidden = false;
    return;
  }
  document.body.classList.toggle('is-demo', demo);
  store.onAuth((user) => (user ? onLogin(user) : onLogout()));
}

function showScreen(name) {
  ['loading', 'setup', 'login'].forEach((n) => ($(`#screen-${n}`).hidden = n !== name));
  $('#app').hidden = name !== 'app';
}

function onLogin(user) {
  state.user = user;
  state.route = parseHash();
  showScreen('app');
  renderUser();
  render();
  loadTimetable();
  unsubscribe?.();
  unsubscribe = store.subscribe(
    (records) => {
      // Thinking(생각 기록)은 이력과 분리 — 타임라인·대시보드·이력서에 섞이지 않게
      state.thoughts = records.filter((r) => r.category === THINKING_CAT);
      state.records = records.filter((r) => r.category !== THINKING_CAT);
      state.loaded = true;
      renderCounts();
      if (thinkingOnScreen()) refreshThList(); // 쓰는 중인 편집기를 다시 그리지 않음
      else if (!todayTyping()) render();
      runQuickAdd();
    },
    (settings, fromServer) => {
      const keep = todayTyping() ? { daily: state.settings.daily } : {};
      state.settings = { ...DEFAULT_SETTINGS, ...settings, ...keep };
      renderUser();
      applyNavOrder();
      if (state.route.view !== 'settings' && !thinkingOnScreen() && !todayTyping()) render();
      state.settingsSynced = !!fromServer;
      runQuickAdd();
    },
    handleError
  );
}

function onLogout() {
  unsubscribe?.();
  unsubscribe = null;
  Object.assign(state, { user: null, records: [], thoughts: [], thinkingId: null, loaded: false, settingsSynced: false, settings: { ...DEFAULT_SETTINGS } });
  showScreen('login');
}

function handleError(err) {
  console.error(err);
  if (err?.code === 'permission-denied') toast('권한이 없어요. Firestore 보안 규칙을 확인해 주세요.', 'error');
  else toast(`오류가 발생했어요: ${err?.message || err}`, 'error');
}

/* ───────────────────────── 라우팅 ───────────────────────── */
function parseHash() {
  const [view, arg] = location.hash.replace(/^#\/?/, '').split('/');
  if (view === 'c' && arg === 'health') { state.growthView = 'health'; return { view: 'category', cat: 'dailylog' }; }
  if (view === 'c' && CATEGORY_MAP[arg]) return { view: 'category', cat: arg };
  if (['dashboard', 'today', 'matrix', 'thinking', 'news', 'timeline', 'challenges', 'finance', 'realestate', 'resume', 'settings', 'apps'].includes(view)) return { view, cat: null };
  return { view: 'dashboard', cat: null };
}

const PAGE_TITLES = { dashboard: '대시보드', today: 'Today', matrix: '매트릭스', thinking: 'Thinking', news: '교육뉴스', timeline: '타임라인', finance: '금융', realestate: '부동산', challenges: '도전', resume: '이력서 출력', settings: '설정', apps: '내 웹앱' };

function viewChallenges() {
  const year = state.challengeYear;
  const items = (Array.isArray(state.settings.challenges) ? state.settings.challenges : [])
    .filter((item) => Number(item.year) === year);
  const done = items.filter((item) => item.done).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const R = 52, C = 2 * Math.PI * R;
  const fmt = (ts) => { const d = new Date(ts); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
  const card = (item, n) => `<article class="ch-card ${item.done ? 'is-done' : ''} ${state.justDone === item.id ? 'just-done' : ''}" data-ch="${esc(item.id)}">
      <div class="ch-top"><span class="ch-no">GOAL ${String(n).padStart(2, '0')}</span><button class="icon-btn sm ch-del" data-action="challenge-delete" data-id="${esc(item.id)}" aria-label="도전 삭제" title="삭제">🗑</button></div>
      <div class="ch-emoji" aria-hidden="true">${item.done ? '🏆' : '🎯'}</div>
      <h3 class="ch-title">${esc(item.title)}</h3>
      ${item.done
        ? `<div class="ch-badge">✨ 달성${item.doneAt ? ` · ${fmt(item.doneAt)}` : ''}</div><button class="ch-undo" data-action="challenge-undo" data-id="${esc(item.id)}">되돌리기</button>`
        : `<button class="ch-achieve" data-action="challenge-done" data-id="${esc(item.id)}">🎉 달성했어요!</button>`}
    </article>`;
  return `<header class="page-head"><div class="ph-icon">🎯</div><div class="ph-text"><h1>도전</h1><p>올해의 목표. 하나씩 이룰 때마다 축하해요.</p></div></header>
    <section class="card ch-hero ${items.length && done === items.length ? 'all-done' : ''}">
      <div class="ch-ring" role="img" aria-label="${items.length}개 중 ${done}개 달성">
        <svg viewBox="0 0 120 120"><defs><linearGradient id="chg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbbf24"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs>
          <circle cx="60" cy="60" r="${R}" class="ch-ring-bg"/><circle cx="60" cy="60" r="${R}" class="ch-ring-fg" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - pct / 100)).toFixed(1)}"/></svg>
        <div class="ch-ring-txt"><b>${pct}%</b><span>${done}/${items.length}</span></div>
      </div>
      <div class="ch-hero-body">
        <div class="ch-years"><button class="icon-btn sm" data-action="challenge-prev" aria-label="이전 연도">‹</button><strong>${year}년 도전</strong><button class="icon-btn sm" data-action="challenge-next" aria-label="다음 연도">›</button></div>
        <p class="ch-hero-msg">${!items.length ? '목표를 적어 보세요.' : done === items.length ? `🎊 ${year}년 도전을 모두 이뤘어요! 정말 대단해요.` : done ? `벌써 ${done}개를 이뤘어요. 남은 ${items.length - done}개도 응원해요!` : `${items.length}개의 목표가 기다리고 있어요.`}</p>
        <form id="challenge-form" class="challenge-form"><label class="sr-only" for="challenge-title">성취하고 싶은 내용</label><input class="input" id="challenge-title" name="title" maxlength="300" required placeholder="${year}년에 이루고 싶은 목표"><button class="btn btn-primary" type="submit">추가</button></form>
      </div>
    </section>
    ${items.length ? `<div class="ch-grid">${items.map((it, k) => card(it, k + 1)).join('')}</div>` : ''}`;
}

/* 달성 축하 효과 (색종이) */
function celebrate(fromEl) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const r = fromEl?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : innerWidth / 2;
  const y = r ? r.top + r.height / 2 : innerHeight / 3;
  const colors = ['#fbbf24', '#f472b6', '#60a5fa', '#34d399', '#a78bfa', '#fb923c', '#f87171'];
  const wrap = document.createElement('div');
  wrap.className = 'confetti';
  for (let k = 0; k < 110; k++) {
    const p = document.createElement('i');
    const ang = Math.random() * Math.PI * 2;
    const dist = 90 + Math.random() * 280;
    const w = 6 + Math.random() * 6;
    p.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${w * (Math.random() < .5 ? .45 : 1)}px;background:${colors[k % colors.length]};border-radius:${Math.random() < .3 ? '50%' : '2px'};--dx:${(Math.cos(ang) * dist).toFixed(0)}px;--dy:${(Math.sin(ang) * dist - 160).toFixed(0)}px;--r:${(Math.random() * 900 - 450).toFixed(0)}deg;--t:${(1.1 + Math.random() * .9).toFixed(2)}s`;
    wrap.appendChild(p);
  }
  document.body.appendChild(wrap);
  setTimeout(() => wrap.remove(), 2300);
}
const CHEERS = ['멋져요! 목표 하나를 이뤘어요 🎉', '해냈어요! 정말 축하해요 🏆', '대단해요! 한 걸음 더 성장했어요 ✨', '축하해요! 스스로를 칭찬해 주세요 🎊'];
async function setChallengeDone(id, done, fromEl) {
  const items = Array.isArray(state.settings.challenges) ? state.settings.challenges : [];
  const next = items.map((item) => (item.id === id ? { ...item, done, doneAt: done ? Date.now() : null } : item));
  if (done) { celebrate(fromEl); state.justDone = id; }
  state.settings = { ...state.settings, challenges: next };
  render();
  if (done) {
    const year = state.challengeYear;
    const yearItems = next.filter((it) => Number(it.year) === year);
    const all = yearItems.length > 1 && yearItems.every((it) => it.done);
    toast(all ? `🎊 ${year}년 도전을 모두 이뤘어요! 정말 대단해요!` : CHEERS[Math.floor(Math.random() * CHEERS.length)]);
    if (all) setTimeout(() => celebrate(null), 450);
    setTimeout(() => { if (state.justDone === id) state.justDone = null; }, 1200);
  }
  try { await store.saveSettings({ ...state.settings, challenges: next }); } catch (err) { handleError(err); }
}

async function saveChallenges(items) {
  await store.saveSettings({ ...state.settings, challenges: items });
  state.settings = { ...state.settings, challenges: items };
  render();
}

/* ───────────────────────── 아이젠하워 매트릭스 ───────────────────────── */
// 데이터: settings.matrix = [{ id, text, q: 1~4, done, doneAt }]
const MX_QUADS = [
  { q: 1, no: 'Ⅰ', title: '중요하고 급한 일', hint: '지금 바로 하기', c: '#f87171' },
  { q: 2, no: 'Ⅱ', title: '중요하지만 급하지 않은 일', hint: '날을 정해 꾸준히 하기', c: '#fbbf24' },
  { q: 3, no: 'Ⅲ', title: '중요하지 않지만 급한 일', hint: '짧게 끝내거나 맡기기', c: '#60a5fa' },
  { q: 4, no: 'Ⅳ', title: '중요하지도 급하지도 않은 일', hint: '줄이거나 버리기', c: '#34d399' },
];
const mxItems = () => (Array.isArray(state.settings.matrix) ? state.settings.matrix : [])
  .filter((i) => i && i.id)
  .map((i) => ({ id: String(i.id), text: String(i.text || ''), q: [1, 2, 3, 4].includes(Number(i.q)) ? Number(i.q) : 4, done: !!i.done, doneAt: i.doneAt || null }));
state.mxDoneOpen = {};
async function saveMatrix(list, { rerender = true } = {}) {
  state.settings = { ...state.settings, matrix: list };
  if (rerender) render();
  try { await store.saveSettings({ ...state.settings }); } catch (err) { handleError(err); }
}
// beforeId가 없으면 그 칸의 맨 끝으로. 같은 칸 안에서 맨 끝으로 옮길 때는 toEnd: true.
function mxMove(id, q, beforeId = null, { toEnd = false } = {}) {
  const list = mxItems();
  const it = list.find((i) => i.id === id);
  if (beforeId === id) beforeId = null;
  if (!it || (it.q === q && !beforeId && !toEnd)) return;
  const rest = list.filter((i) => i.id !== id);
  const at = beforeId ? rest.findIndex((i) => i.id === beforeId) : -1;
  if (at < 0) rest.push({ ...it, q }); else rest.splice(at, 0, { ...it, q });
  saveMatrix(rest);
}

function viewMatrix() {
  const items = mxItems();
  const li = (i) => `<li class="mx-item ${i.done ? 'done' : ''}" data-mx-id="${esc(i.id)}">
    ${i.done ? '' : '<span class="mx-grip" draggable="true" title="끌어서 옮기기" aria-hidden="true">⋮⋮</span>'}
    <input type="checkbox" class="td-check" data-mx-toggle="${esc(i.id)}" ${i.done ? 'checked' : ''} aria-label="완료 표시">
    <span class="mx-text" ${i.done ? '' : 'contenteditable="true"'} spellcheck="false" data-mx-edit="${esc(i.id)}">${esc(i.text)}</span>
    <span class="mx-tools">
      ${i.done ? '' : `<select class="mx-move" data-mx-move="${esc(i.id)}" title="다른 칸으로 옮기기" aria-label="다른 칸으로 옮기기">${MX_QUADS.map((x) => `<option value="${x.q}" ${x.q === i.q ? 'selected' : ''}>${x.no}</option>`).join('')}</select>
      <button type="button" class="icon-btn sm" data-mx-action="today" data-id="${esc(i.id)}" title="Today 할 일로 보내기" aria-label="Today 할 일로 보내기">📅</button>`}
      <button type="button" class="icon-btn sm danger" data-mx-action="delete" data-id="${esc(i.id)}" title="삭제" aria-label="삭제">✕</button>
    </span>
  </li>`;
  const quad = (x) => {
    const open = items.filter((i) => i.q === x.q && !i.done);
    const done = items.filter((i) => i.q === x.q && i.done);
    return `<section class="card mx-quad" style="--c:${x.c}" data-mx-quad="${x.q}">
      <header class="mx-head"><span class="mx-no">${x.no}</span><h2>${x.title}</h2><span class="mx-count">${open.length}</span></header>
      <p class="mx-hint">${x.hint}</p>
      <form class="mx-add" data-mx-add="${x.q}" autocomplete="off"><input class="input" type="text" name="text" maxlength="300" placeholder="할 일 추가…" aria-label="${x.title}에 할 일 추가"><button class="btn btn-ghost" type="submit">추가</button></form>
      ${open.length ? `<ul class="mx-list">${open.map(li).join('')}</ul>` : '<p class="mx-empty">할 일 없음</p>'}
      ${done.length ? `<details class="mx-done" data-mx-done="${x.q}" ${state.mxDoneOpen[x.q] ? 'open' : ''}><summary>완료 ${done.length}</summary><ul class="mx-list">${done.map(li).join('')}</ul><button type="button" class="btn btn-ghost mx-clear" data-mx-action="clear" data-q="${x.q}">완료 항목 지우기</button></details>` : ''}
    </section>`;
  };
  return `<header class="page-head"><div class="ph-icon">🪟</div><div class="ph-text"><h1>아이젠하워 매트릭스</h1><p>중요한지, 급한지로 할 일을 나눠 보세요. ⋮⋮을 끌거나 Ⅰ~Ⅳ를 골라 칸을 옮길 수 있어요.</p></div></header>
  <div class="mx-grid">${MX_QUADS.map(quad).join('')}</div>`;
}

function bindMatrixEvents() {
  document.addEventListener('submit', (e) => {
    const f = e.target.closest?.('[data-mx-add]');
    if (!f) return;
    e.preventDefault();
    const q = Number(f.dataset.mxAdd);
    const text = f.elements.text.value.trim();
    if (!text) return;
    saveMatrix([...mxItems(), { id: crypto.randomUUID(), text, q, done: false, doneAt: null }]);
    $(`[data-mx-add="${q}"] input`)?.focus();
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset?.mxToggle) {
      const id = el.dataset.mxToggle;
      saveMatrix(mxItems().map((i) => (i.id === id ? { ...i, done: el.checked, doneAt: el.checked ? Date.now() : null } : i)));
    } else if (el.dataset?.mxMove) {
      mxMove(el.dataset.mxMove, Number(el.value));
    }
  });
  document.addEventListener('click', async (e) => {
    const t = e.target.closest?.('[data-mx-action]');
    if (!t) return;
    const id = t.dataset.id;
    const list = mxItems();
    if (t.dataset.mxAction === 'delete') {
      saveMatrix(list.filter((i) => i.id !== id));
    } else if (t.dataset.mxAction === 'today') {
      const it = list.find((i) => i.id === id);
      if (!it) return;
      const d = todayStr();
      const day = getDay(d);
      if (day.items.some((x) => x.text === it.text && !x.done)) { toast('이미 오늘 할 일에 있어요.'); return; }
      await saveDay(d, { items: [...day.items, { id: crypto.randomUUID(), text: it.text, done: false }], memo: day.memo }, { rerender: false });
      toast('Today 할 일에 넣었어요.');
    } else if (t.dataset.mxAction === 'clear') {
      const q = Number(t.dataset.q);
      const n = list.filter((i) => i.q === q && i.done).length;
      if (!(await confirmDialog('완료 항목 지우기', `이 칸의 완료한 할 일 ${n}개를 지울까요?`))) return;
      saveMatrix(list.filter((i) => !(i.q === q && i.done)));
    }
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (!el.dataset?.mxEdit) return;
    const id = el.dataset.mxEdit;
    const text = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 300);
    const cur = mxItems().find((i) => i.id === id);
    if (!cur || cur.text === text) return;
    if (!text) { el.textContent = cur.text; return; }
    saveMatrix(mxItems().map((i) => (i.id === id ? { ...i, text } : i)), { rerender: false });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.dataset?.mxEdit) { e.preventDefault(); e.target.blur(); }
  });
  document.addEventListener('paste', (e) => {
    if (!e.target.dataset?.mxEdit) return;
    e.preventDefault();
    document.execCommand('insertText', false, (e.clipboardData.getData('text/plain') || '').replace(/\s+/g, ' '));
  });
  document.addEventListener('toggle', (e) => {
    if (e.target.dataset?.mxDone) state.mxDoneOpen[e.target.dataset.mxDone] = e.target.open;
  }, true);
  // 끌어서 옮기기 (⋮⋮ 손잡이)
  let dragId = null;
  const clearMarks = () => $$('.mx-dragging, .mx-over').forEach((el) => el.classList.remove('mx-dragging', 'mx-over'));
  document.addEventListener('dragstart', (e) => {
    const grip = e.target.closest?.('.mx-grip');
    if (!grip) return;
    const li = grip.closest('.mx-item');
    dragId = li.dataset.mxId;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
    e.dataTransfer.setDragImage(li, 16, 16);
    li.classList.add('mx-dragging');
  });
  document.addEventListener('dragend', () => { dragId = null; clearMarks(); });
  document.addEventListener('dragover', (e) => {
    if (!dragId) return;
    const quad = e.target.closest?.('[data-mx-quad]');
    if (!quad) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    $$('.mx-over').forEach((el) => el !== quad && el.classList.remove('mx-over'));
    quad.classList.add('mx-over');
  });
  document.addEventListener('drop', (e) => {
    if (!dragId) return;
    const quad = e.target.closest?.('[data-mx-quad]');
    if (!quad) return;
    e.preventDefault();
    // 놓은 자리의 항목 앞(위쪽 절반) 또는 뒤로 넣기
    const id = dragId;
    dragId = null;
    clearMarks();
    const over = e.target.closest('.mx-item:not(.done)');
    if (over && over.dataset.mxId === id) return; // 제자리에 놓음
    let beforeId = null;
    if (over) {
      const r = over.getBoundingClientRect();
      let target = e.clientY < r.top + r.height / 2 ? over : over.nextElementSibling;
      if (target?.dataset.mxId === id) target = target.nextElementSibling; // 끌고 있는 항목 자신은 건너뛰기
      beforeId = target?.dataset.mxId || null;
    }
    mxMove(id, Number(quad.dataset.mxQuad), beforeId, { toEnd: true });
  });
}

/* ───────────────────────── Today (오늘 할 일 + 날짜별 메모) ───────────────────────── */
// 데이터: settings.daily[YYYY-MM-DD] = { items: [{ id, text, done }], memo }
const TD_DOW = ['일', '월', '화', '수', '목', '금', '토'];
const p2 = (n) => String(n).padStart(2, '0');
function dateLabel(s) {
  const [y, m, d] = s.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일 (${TD_DOW[new Date(y, m - 1, d).getDay()]})`;
}
function shiftDate(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}-${p2(dt.getDate())}`;
}
function getDaily() {
  const d = state.settings.daily;
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
}
function getDay(date) {
  const d = getDaily()[date];
  const items = Array.isArray(d?.items) ? d.items.map((i) => ({ id: i.id, text: String(i.text || ''), done: !!i.done })) : [];
  return { items, memo: typeof d?.memo === 'string' ? d.memo : '' };
}
function setDayLocal(date, day) {
  // 비어 있어도 키는 지우지 않음 (Firestore merge 저장에서는 삭제가 반영되지 않기 때문)
  state.settings = { ...state.settings, daily: { ...getDaily(), [date]: { items: day.items, memo: day.memo } } };
}
async function saveDay(date, day, { rerender = true } = {}) {
  setDayLocal(date, day);
  if (rerender) render();
  try { await store.saveSettings({ ...state.settings }); } catch (err) { handleError(err); }
}
const todayTyping = () => ['today', 'matrix', 'thinking'].includes(state.route.view) && !!document.activeElement?.matches?.('#view textarea, #view input[type="text"], #view input[type="search"], #view [contenteditable="true"]');
const dayHasContent = (d) => d.items.length > 0 || d.memo.trim() !== '';

function hl(text, q) {
  if (!q) return esc(text);
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return esc(text);
  return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + hl(text.slice(i + q.length), q);
}
function memoSnippet(memo, q) {
  const i = memo.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return '';
  const s = Math.max(0, i - 30), e = Math.min(memo.length, i + q.length + 60);
  return (s > 0 ? '…' : '') + memo.slice(s, e).replace(/\s*\n\s*/g, ' ') + (e < memo.length ? '…' : '');
}
function todayResultsHtml() {
  const q = state.todaySearch.trim();
  const dates = Object.keys(getDaily()).sort().reverse();
  const hit = (d, body) => `<button type="button" class="td-hit" data-action="today-goto" data-date="${d}"><strong>${dateLabel(d)}</strong>${body}</button>`;
  if (q) {
    const ql = q.toLowerCase();
    const rows = [];
    dates.forEach((d) => {
      const day = getDay(d);
      const its = day.items.filter((i) => i.text.toLowerCase().includes(ql));
      const memoHit = day.memo.toLowerCase().includes(ql);
      if (!its.length && !memoHit) return;
      rows.push(hit(d,
        its.map((i) => `<div class="td-hit-line ${i.done ? 'done' : ''}">${i.done ? '☑' : '☐'} ${hl(i.text, q)}</div>`).join('') +
        (memoHit ? `<div class="td-hit-memo">📝 ${hl(memoSnippet(day.memo, q), q)}</div>` : '')));
    });
    return rows.length ? `<p class="muted sm td-res-count">${rows.length}일에서 찾았어요</p><div class="td-hits">${rows.join('')}</div>` : '<p class="muted td-empty">검색 결과가 없어요.</p>';
  }
  const rows = dates.filter((d) => dayHasContent(getDay(d))).slice(0, 10).map((d) => {
    const day = getDay(d);
    const done = day.items.filter((i) => i.done).length;
    const parts = [];
    if (day.items.length) parts.push(`할 일 ${done}/${day.items.length} 완료`);
    if (day.memo.trim()) parts.push('메모 있음');
    return hit(d, `<div class="td-hit-line muted">${parts.join(' · ')}</div>`);
  });
  return rows.length ? `<p class="muted sm td-res-count">최근 기록</p><div class="td-hits">${rows.join('')}</div>` : '<p class="muted td-empty">아직 기록이 없어요. 위에서 할 일이나 메모를 남겨 보세요.</p>';
}

/* ── Google 캘린더 (오늘 요약용, 읽기 전용) ── */
state.cal = { status: 'idle', date: '', events: [], msg: '', help: '' };
const calTime = (e) => {
  if (e.allDay) return '종일';
  const f = (v) => { const d = new Date(v); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  return e.end ? `${f(e.start)}–${f(e.end)}` : f(e.start);
};
function calBlockHtml() {
  const c = state.cal;
  const connected = !!store.cal?.hasToken();
  const head = (extra = '') => `<div class="td-cal-head"><strong>📆 Google 캘린더</strong>${extra}</div>`;
  if (!store.cal) return '';
  if (connected && (c.date !== state.todayDate || c.status === 'loading')) return head() + '<p class="muted sm td-cal-note">일정을 불러오는 중…</p>';
  if (connected && c.status === 'ok') {
    const rows = c.events.map((e) => `<${e.link ? 'a href="' + esc(e.link) + '" target="_blank" rel="noopener noreferrer"' : 'div'} class="td-sum-row td-cal-row"><span class="td-sum-ic">📆</span><span class="td-sum-text">${esc(e.title)}${e.location ? `<small class="td-cal-sub">📍 ${esc(e.location)}</small>` : ''}${e.calendar ? `<small class="td-cal-sub">${esc(e.calendar)}</small>` : ''}</span><span class="td-sum-time">${calTime(e)}</span></${e.link ? 'a' : 'div'}>`).join('');
    return head(`<span class="td-cal-tools"><button type="button" class="icon-btn sm" data-action="cal-refresh" title="새로고침" aria-label="캘린더 새로고침">⟳</button><button type="button" class="btn btn-ghost td-cal-off" data-action="cal-off">연결 해제</button></span>`)
      + (rows ? `<div class="td-sum-list">${rows}</div>` : '<p class="muted sm td-cal-note">이 날 캘린더에 일정이 없어요.</p>');
  }
  if (c.status === 'error') {
    const help = c.help === 'api' ? `<p class="muted sm td-cal-note">구글 클라우드에서 한 번만 설정이 필요해요. <a class="link" target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=${esc(firebaseConfig.projectId)}">Google Calendar API 사용 설정하기</a> 를 열어 “사용”을 누른 뒤, 아래 버튼을 다시 눌러 주세요.</p>` : '';
    return head() + `<p class="td-cal-err">${esc(c.msg)}</p>` + help + '<button type="button" class="btn btn-ghost" data-action="cal-connect">다시 시도</button>';
  }
  const expired = !connected && localStorage.getItem('careernote.cal');
  return head() + `<p class="muted sm td-cal-note">${expired ? '연결이 만료됐어요. (보안상 약 1시간마다 다시 연결해요.)' : '오늘 일정을 요약에 함께 보려면 구글 캘린더를 연결하세요. 읽기만 하고 수정하지 않아요.'}</p><button type="button" class="btn btn-primary" data-action="cal-connect">📆 ${expired ? '다시 연결' : 'Google 캘린더 연결'}</button>`;
}
const paintCal = () => { const el = $('#td-cal'); if (el) el.innerHTML = calBlockHtml(); };
async function maybeLoadCalendar(force = false) {
  if (state.route.view !== 'today' || !store?.cal) return;
  const date = state.todayDate;
  if (!store.cal.hasToken()) { if (state.cal.status !== 'error') state.cal = { status: 'idle', date, events: [], msg: '', help: '' }; paintCal(); return; }
  if (state.cal.date === date && state.cal.status === 'loading') return;
  if (state.cal.date === date && state.cal.status === 'ok' && !force) { paintCal(); return; }
  state.cal = { status: 'loading', date, events: [], msg: '', help: '' };
  paintCal();
  try {
    const events = await store.cal.events(date);
    if (state.todayDate !== date) return;
    state.cal = { status: 'ok', date, events, msg: '', help: '' };
  } catch (err) {
    if (err.code === 'cal/expired') state.cal = { status: 'idle', date, events: [], msg: '', help: '' };
    else state.cal = { status: 'error', date, events: [], help: err.code === 'cal/403' ? 'api' : '', msg: err.code === 'cal/403' ? '캘린더를 읽을 수 없어요. (Google Calendar API가 꺼져 있거나 권한이 없어요.)' : `캘린더를 불러오지 못했어요: ${err.message}` };
  }
  paintCal();
}
async function connectCalendar() {
  state.cal = { status: 'loading', date: state.todayDate, events: [], msg: '', help: '' };
  paintCal();
  try {
    await store.cal.connect();
    localStorage.setItem('careernote.cal', '1');
    state.cal = { status: 'idle', date: '', events: [], msg: '', help: '' };
    await maybeLoadCalendar(true);
  } catch (err) {
    const msg = {
      'auth/popup-blocked': '팝업이 차단되었어요. 브라우저에서 팝업을 허용해 주세요.',
      'auth/popup-closed-by-user': '연결 창이 닫혔어요.',
      'auth/cancelled-popup-request': '연결 창이 닫혔어요.',
      'auth/user-mismatch': '로그인한 계정과 같은 Google 계정을 선택해 주세요.',
    }[err.code] || `연결하지 못했어요: ${err.message}`;
    state.cal = { status: 'error', date: state.todayDate, events: [], msg, help: '' };
    paintCal();
  }
}

function todaySummaryHtml(date, day) {
  const recs = state.records;
  const rows = [];
  const row = (r, icon, text, time) => rows.push(`<button type="button" class="td-sum-row" data-action="edit" data-id="${esc(r.id)}"><span class="td-sum-ic">${icon}</span><span class="td-sum-text">${esc(text)}</span>${time ? `<span class="td-sum-time">${esc(time)}</span>` : ''}</button>`);
  const appts = recs.filter((r) => (r.category === 'reservation' && r.status === '예약 완료' && r.bookedDate === date) || (r.category === 'hospital' && r.nextVisit === date));
  appts.forEach((r) => (r.category === 'reservation'
    ? row(r, '📅', `${r.title}${r.reason ? ' · ' + r.reason : ''} 예약`, r.bookedTime)
    : row(r, '🏥', `${r.title}${r.department ? ' · ' + r.department : ''} 진료 예약`, r.nextTime)));
  const need = recs.filter((r) => r.category === 'reservation' && r.status !== '예약 완료' && r.date === date);
  need.forEach((r) => row(r, '⏰', `${r.title}${r.reason ? ' · ' + r.reason : ''} — 오늘쯤 예약하기`, ''));
  const training = recs.filter((r) => r.category === 'training' && r.startDate && r.startDate <= date && (r.endDate ? r.endDate >= date : r.startDate === date));
  training.forEach((r) => row(r, '📚', `연수 진행 중: ${r.title}`, ''));
  const done = day.items.filter((i) => i.done).length;
  const open = day.items.length - done;
  const chips = [
    `<span class="td-chip">✅ 할 일 ${done}/${day.items.length} 완료${open ? ` · ${open}개 남음` : ''}</span>`,
    `<span class="td-chip">📅 예약·진료 ${appts.length + need.length}</span>`,
    `<span class="td-chip">📚 연수 ${training.length}</span>`,
    day.memo.trim() ? '<span class="td-chip">📝 메모 있음</span>' : '',
  ].join('');
  const challenges = (Array.isArray(state.settings.challenges) ? state.settings.challenges : []).filter((c) => Number(c.year) === Number(date.slice(0, 4)) && !c.done).length;
  return `<section class="card td-panel td-summary">
    <h2>${date === todayStr() ? '오늘' : dateLabel(date)} 요약</h2>
    <div class="td-chips">${chips}</div>
    ${rows.length ? `<div class="td-sum-list">${rows.join('')}</div>` : '<p class="muted td-empty">이 날 앱에 기록된 예약·연수 일정은 없어요.</p>'}
    <div class="td-cal" id="td-cal">${calBlockHtml()}</div>
    ${date === todayStr() && challenges ? `<p class="muted sm td-sum-foot">🎯 올해 도전 ${challenges}개가 아직 남아 있어요. <a href="#/challenges" class="link">보러 가기</a></p>` : ''}
  </section>`;
}

function viewToday() {
  const date = state.todayDate;
  const day = getDay(date);
  const open = day.items.filter((i) => !i.done);
  const done = day.items.filter((i) => i.done);
  const li = (i) => `<li class="td-item ${i.done ? 'done' : ''}"><input type="checkbox" class="td-check" data-today-toggle="${esc(i.id)}" ${i.done ? 'checked' : ''} aria-label="완료 표시"><span class="td-text" contenteditable="true" spellcheck="false" data-today-edit="${esc(i.id)}">${esc(i.text)}</span><button type="button" class="icon-btn sm danger td-del" data-action="today-delete" data-id="${esc(i.id)}" aria-label="삭제">✕</button></li>`;
  return `<header class="page-head"><div class="ph-icon">✅</div><div class="ph-text"><h1>Today</h1><p>오늘 할 일을 체크하고, 날짜별로 메모를 남겨 보세요.</p></div></header>
  ${todaySummaryHtml(date, day)}
  ${timetableCard(date)}
  <section class="card td-panel">
    <div class="td-datebar">
      <button type="button" class="icon-btn sm" data-action="today-prev" aria-label="전날">‹</button>
      <input type="date" class="input td-date" id="today-date" value="${esc(date)}" aria-label="날짜 선택">
      <button type="button" class="icon-btn sm" data-action="today-next" aria-label="다음 날">›</button>
      <strong class="td-label">${dateLabel(date)}</strong>
      ${date !== todayStr() ? '<button type="button" class="btn btn-ghost" data-action="today-now">오늘로</button>' : '<span class="chip-sm">오늘</span>'}
    </div>
    <form id="today-form" class="td-add" autocomplete="off"><label class="sr-only" for="today-input">할 일 추가</label><input class="input" type="text" id="today-input" maxlength="300" placeholder="할 일 추가…"><button class="btn btn-primary" type="submit">추가</button></form>
    ${day.items.length ? `<ul class="td-list">${day.items.map(li).join('')}</ul>` : '<p class="muted td-empty">아직 할 일이 없어요. 위에서 추가해 보세요.</p>'}
    ${day.items.length && !open.length ? '<p class="muted sm td-allclear">모든 할 일을 마쳤어요 🎉</p>' : ''}
    <div class="td-tools"><button type="button" class="btn btn-ghost" data-action="today-carry">↩ 지난 미완료 항목 가져오기</button></div>
  </section>
  <section class="card td-panel">
    <h2>📝 ${dateLabel(date)} 메모</h2>
    <textarea class="input td-memo" id="today-memo" rows="7" placeholder="이 날의 메모를 자유롭게 적어 보세요. 자동으로 저장돼요.">${esc(day.memo)}</textarea>
  </section>
  <section class="card td-panel">
    <h2>🔍 날짜별 기록 검색</h2>
    <input type="search" class="input" id="today-search" value="${esc(state.todaySearch)}" placeholder="모든 날짜의 할 일·메모에서 검색" autocomplete="off">
    <div id="today-results">${todayResultsHtml()}</div>
  </section>`;
}

let memoTimer = null;
function flushMemo() {
  if (!memoTimer) return;
  clearTimeout(memoTimer);
  memoTimer = null;
  const date = state.todayDate;
  saveDay(date, getDay(date), { rerender: false });
}
async function todayItems(fn) {
  const date = state.todayDate;
  const day = getDay(date);
  await saveDay(date, { items: fn(day.items), memo: day.memo });
}
function gotoDate(d) { flushMemo(); state.todayDate = d; render(); window.scrollTo(0, 0); }

function bindTodayEvents() {
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'today-form') return;
    e.preventDefault();
    const input = $('#today-input');
    const text = input.value.trim();
    if (!text) return;
    todayItems((items) => [...items, { id: crypto.randomUUID(), text, done: false }]);
    $('#today-input')?.focus();
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset?.todayToggle) {
      todayItems((items) => items.map((i) => (i.id === el.dataset.todayToggle ? { ...i, done: el.checked } : i)));
    } else if (el.id === 'today-date' && el.value) {
      gotoDate(el.value);
    }
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'today-memo') {
      const date = state.todayDate;
      setDayLocal(date, { items: getDay(date).items, memo: el.value });
      clearTimeout(memoTimer);
      memoTimer = setTimeout(flushMemo, 700);
    } else if (el.id === 'today-search') {
      state.todaySearch = el.value;
      $('#today-results').innerHTML = todayResultsHtml();
    }
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el.id === 'today-memo') flushMemo();
    else if (el.dataset?.todayEdit) {
      const id = el.dataset.todayEdit;
      const text = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 300);
      const cur = getDay(state.todayDate).items.find((i) => i.id === id);
      if (!cur || cur.text === text) { if (cur && !text) el.textContent = cur.text; return; }
      if (!text) { todayItems((items) => items.filter((i) => i.id !== id)); return; }
      const date = state.todayDate;
      const day = getDay(date);
      saveDay(date, { items: day.items.map((i) => (i.id === id ? { ...i, text } : i)), memo: day.memo }, { rerender: false });
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.dataset?.todayEdit) { e.preventDefault(); e.target.blur(); }
  });
  document.addEventListener('paste', (e) => {
    if (!e.target.dataset?.todayEdit) return;
    e.preventDefault();
    document.execCommand('insertText', false, (e.clipboardData.getData('text/plain') || '').replace(/\s+/g, ' '));
  });
  document.addEventListener('toggle', (e) => {
    if (e.target.id === 'td-done') state.todayDoneOpen = e.target.open;
  }, true);
}

/* ───────────────────────── Thinking (생각 기록 · 일기) ───────────────────────── */
// 데이터: records 컬렉션에 category 'thinking'
//   { body, date: 'YYYY-MM-DD', time: 'HH:MM', createdMs, title(목록·보안규칙용 자동 요약), autoTitle: true }
// 구독 시 state.records 에서 분리해 state.thoughts 로 보관 → 타임라인·대시보드·이력서에 나오지 않음.
const THINKING_CAT = 'thinking';
const TH_UNTITLED = '제목 없음';
let thDirty = false;
let thFocusBody = false;

const newThId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);
const thCurrent = () => state.thoughts.find((t) => t.id === state.thinkingId) || null;
const thMs = (t) => Number(t?.createdMs) || tsOf(t?.createdAt) || 0;
const thIsMobile = () => !!window.matchMedia?.('(max-width: 960px)').matches;
/** 예전(제목 칸이 있던) 기록은 제목을 본문 첫 줄로 합쳐서 보여줌 — 내용 손실 없음 */
function thText(t) {
  const body = String(t?.body || '');
  const title = String(t?.title || '').trim();
  if (t?.autoTitle || !title || title === TH_UNTITLED || body.trim().startsWith(title)) return body;
  return body ? `${title}\n\n${body}` : title;
}
const thSummary = (text) => (String(text).split('\n').find((l) => l.trim()) || '').trim().slice(0, 60);
function thTimeOf(t) {
  if (t?.time) return t.time;
  const ms = thMs(t);
  if (!ms) return '';
  const d = new Date(ms);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
function thDateLabel(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return `${y !== THIS_YEAR ? `${y}. ` : ''}${m}월 ${d}일`;
}
const thDayLabel = (ds) => dateLabel(ds).replace(/^\d+년 /, '');
const thDayList = (date) => state.thoughts.filter((t) => t.date === date).sort((a, b) => thMs(a) - thMs(b));

function thStatsHtml() {
  const days = new Set(state.thoughts.map((t) => t.date).filter(Boolean));
  const month = todayStr().slice(0, 7);
  const monthDays = [...days].filter((d) => d.startsWith(month)).length;
  let streak = 0;
  let d = todayStr();
  if (!days.has(d)) d = shiftDate(d, -1); // 오늘 아직 안 썼어도 어제까지 이어졌으면 유지
  while (days.has(d)) { streak++; d = shiftDate(d, -1); }
  const chip = (icon, label, val) => `<div class="th-stat"><span class="th-stat-ic">${icon}</span><span class="th-stat-k">${label}</span><b>${val}</b></div>`;
  return `<div class="th-stats">${chip('📝', '전체 기록', `${state.thoughts.length}개`)}${chip('🗓', '이번 달 기록한 날', `${monthDays}일`)}${chip('🔥', '연속 기록', `${streak}일`)}</div>`;
}

function thCalHtml() {
  const [y, m] = state.thinkingMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const last = new Date(y, m, 0).getDate();
  const counts = {};
  state.thoughts.forEach((t) => { if (t.date) counts[t.date] = (counts[t.date] || 0) + 1; });
  const today = todayStr();
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<span class="th-cal-cell is-pad"></span>');
  for (let d = 1; d <= last; d++) {
    const ds = `${y}-${p2(m)}-${p2(d)}`;
    const n = counts[ds] || 0;
    const dow = (first + d - 1) % 7;
    const cls = ['th-cal-cell', n && 'has', ds === today && 'is-today', ds === state.thinkingDate && 'is-sel', dow === 0 && 'is-sun', dow === 6 && 'is-sat', ds > today && 'is-future'].filter(Boolean).join(' ');
    cells.push(`<button type="button" class="${cls}" data-th-day="${ds}" aria-label="${m}월 ${d}일${n ? `, 기록 ${n}개` : ''}"><span class="th-cal-num">${d}</span><span class="th-cal-dots">${'<i></i>'.repeat(Math.min(n, 3))}</span></button>`);
  }
  const monthDays = Object.keys(counts).filter((k) => k.startsWith(state.thinkingMonth)).length;
  return `<div class="th-cal-head">
      <button type="button" class="icon-btn sm" data-th="month-prev" aria-label="이전 달">‹</button>
      <strong>${y}년 ${m}월</strong>
      <button type="button" class="icon-btn sm" data-th="month-next" aria-label="다음 달">›</button>
      <span class="th-bar-gap"></span>
      <button type="button" class="btn btn-ghost th-cal-today" data-th="today">오늘</button>
    </div>
    <div class="th-cal-grid">${TD_DOW.map((w, i) => `<span class="th-cal-dow${i === 0 ? ' is-sun' : ''}${i === 6 ? ' is-sat' : ''}">${w}</span>`).join('')}${cells.join('')}</div>
    <p class="muted sm th-cal-foot">이번 달 <b>${monthDays}</b>일 기록했어요</p>`;
}

function thEntryBtn(t, showDate) {
  const text = thText(t).replace(/\s+/g, ' ').trim();
  return `<button type="button" class="th-item${t.id === state.thinkingId ? ' active' : ''}" data-th-open="${esc(t.id)}">
      <span class="th-item-date">${showDate ? `${esc(thDateLabel(t.date))} · ` : ''}${esc(thTimeOf(t) || '시간 없음')}</span>
      <span class="th-item-preview">${text ? esc(text.slice(0, 160)) : '(빈 기록)'}</span>
    </button>`;
}

function thListHtml() {
  const q = state.thinkingSearch.trim().toLowerCase();
  if (q) {
    const hits = state.thoughts.filter((t) => thText(t).toLowerCase().includes(q))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || thMs(a) - thMs(b));
    return `<div class="th-list-head"><strong>검색 결과</strong><span class="chip-sm">${hits.length}개</span></div>
      ${hits.length ? hits.map((t) => thEntryBtn(t, true)).join('') : '<p class="muted sm th-empty-list">검색 결과가 없어요.</p>'}`;
  }
  const list = thDayList(state.thinkingDate);
  return `<div class="th-list-head"><strong>${esc(thDayLabel(state.thinkingDate))}</strong>${list.length ? `<span class="chip-sm">${list.length}개</span>` : ''}<span class="th-bar-gap"></span><button type="button" class="btn btn-ghost th-day-new" data-th="new">＋ 새 기록</button></div>
    ${list.length ? list.map((t) => thEntryBtn(t, false)).join('') : '<p class="muted sm th-empty-list">이 날의 기록이 없어요.</p>'}`;
}

function thEditorHtml() {
  const isNew = state.thinkingId === 'new';
  const t = isNew ? { body: '', date: state.thinkingDate } : thCurrent();
  if (!t) {
    const n = thDayList(state.thinkingDate).length;
    return `<section class="card th-blank">
      <div class="th-blank-ic">💭</div>
      <h2>${esc(thDayLabel(state.thinkingDate))}</h2>
      <p class="muted">${n ? `이 날 기록이 ${n}개 있어요. 목록에서 골라 보거나 새로 적어 보세요.` : '이 날의 생각을 적어 보세요.<br>하루에 여러 개 기록할 수 있어요.'}</p>
      <button type="button" class="btn btn-primary" data-th="new">＋ 새 기록 쓰기</button>
    </section>`;
  }
  const text = thText(t);
  return `<section class="card th-editor">
    <div class="th-editor-bar">
      <button type="button" class="btn btn-ghost th-back" data-th="back">‹ 달력</button>
      <input type="date" id="th-date" class="input th-date" value="${esc(t.date || state.thinkingDate)}" aria-label="날짜">
      ${isNew ? '' : `<span class="muted sm th-time">🕒 ${esc(thTimeOf(t))}</span>`}
      <span class="chip-sm th-status" id="th-status">${isNew ? '새 기록' : '저장됨'}</span>
      <span class="th-bar-gap"></span>
      <span class="muted sm th-count" id="th-count">${text.length.toLocaleString()}자</span>
      ${isNew ? '' : '<button type="button" class="icon-btn sm danger" data-th="delete" title="삭제" aria-label="이 기록 삭제">🗑</button>'}
      <button type="button" class="btn btn-primary th-save" id="th-save" data-th="save">저장</button>
    </div>
    <textarea id="th-body" class="th-body" placeholder="떠오르는 생각을 자유롭게 적고 [저장]을 눌러 주세요…" aria-label="생각 기록">${text.startsWith('\n') ? '\n' : ''}${esc(text)}</textarea>
    <p class="muted sm th-hint">Ctrl + S 로도 저장할 수 있어요.</p>
  </section>`;
}

function viewThinking() {
  if (!thinkingUnlocked) return viewThinkingLock();
  if (state.thinkingId && state.thinkingId !== 'new' && !thCurrent()) state.thinkingId = null;
  const open = !!state.thinkingId;
  return `<header class="page-head" style="--c:#a78bfa"><div class="ph-icon">💭</div><div class="ph-text"><h1>Thinking</h1><p>떠오르는 생각을 일기처럼 기록해요. 나만 볼 수 있어요.</p></div>
      <div class="th-head-actions"><button type="button" class="icon-btn" data-th="lock-now" title="지금 잠그기" aria-label="지금 잠그기">🔒</button><button type="button" class="icon-btn" data-th="lock-change" title="비밀번호 변경" aria-label="비밀번호 변경">🔑</button><button type="button" class="btn btn-primary th-head-new" data-th="new">＋ 새 기록</button></div></header>
    ${thStatsHtml()}
    <div class="th-wrap${open ? ' th-has-open' : ''}">
      <aside class="card th-side" aria-label="달력과 기록 목록">
        <div class="th-cal" id="th-cal">${thCalHtml()}</div>
        <input type="search" id="th-search" class="input th-search" placeholder="🔍 모든 기록에서 검색" value="${esc(state.thinkingSearch)}" autocomplete="off" aria-label="생각 검색">
        <div class="th-list" id="th-list">${thListHtml()}</div>
      </aside>
      <div class="th-main">${thEditorHtml()}</div>
    </div>`;
}

function thAutosize(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}
function afterThinkingRender() {
  if (!thinkingUnlocked) { setTimeout(() => ($('#tl-pw') || $('#tl-new'))?.focus(), 0); return; }
  const b = $('#th-body');
  thAutosize(b);
  if (thFocusBody && b) { thFocusBody = false; b.focus(); b.setSelectionRange(b.value.length, b.value.length); }
}
function setThStatus(text, dirty = false) {
  const el = $('#th-status');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('is-dirty', dirty);
}
/** 왼쪽(달력·목록)과 요약만 다시 그림 — 쓰고 있는 편집기는 건드리지 않음 */
function refreshThList() {
  const cal = $('#th-cal');
  if (cal) cal.innerHTML = thCalHtml();
  const el = $('#th-list');
  if (el) el.innerHTML = thListHtml();
  const st = $('.th-stats');
  if (st) st.outerHTML = thStatsHtml();
}
const thinkingOnScreen = () => state.route.view === 'thinking' && !!$('#th-list');

async function thSave({ quiet = false } = {}) {
  const bEl = $('#th-body');
  if (!bEl) return true;
  const body = bEl.value.replace(/\s+$/, '');
  const date = $('#th-date')?.value || state.thinkingDate || todayStr();
  if (!body.trim()) { if (!quiet) { toast('내용을 입력해 주세요.', 'error'); bEl.focus(); } return false; }
  const data = { body, date, title: thSummary(body) || '생각', autoTitle: true };
  const btn = $('#th-save');
  if (btn) btn.disabled = true;
  setThStatus('저장 중…');
  try {
    if (state.thinkingId === 'new') {
      // id를 미리 만들어 두어 저장 응답 전에 화면이 다시 그려져도 같은 기록을 유지
      const id = newThId();
      const now = new Date();
      const full = { category: THINKING_CAT, ...data, time: `${p2(now.getHours())}:${p2(now.getMinutes())}`, createdMs: now.getTime() };
      state.thinkingId = id;
      state.thoughts = [...state.thoughts, { id, ...full }];
      thDirty = false;
      await store.set(id, full);
    } else {
      const cur = thCurrent();
      if (!cur) return true;
      Object.assign(cur, data);
      thDirty = false;
      await store.update(cur.id, data);
    }
    state.thinkingDate = date;
    state.thinkingMonth = date.slice(0, 7);
    if (!quiet && state.route.view === 'thinking') { thFocusBody = true; render(); toast('저장했어요.'); }
    return true;
  } catch (err) {
    thDirty = true;
    setThStatus('저장 실패', true);
    handleError(err);
    return false;
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** 저장 안 한 내용이 있으면 물어보고 저장 — 이동해도 되면 true */
async function thGuard() {
  if (!thDirty) return true;
  if (!$('#th-body')?.value.trim()) { thDirty = false; return true; }
  const ok = await confirmDialog('저장하지 않은 내용이 있어요', '지금 저장하고 이동할까요? (취소하면 계속 쓸 수 있어요)', '저장하고 이동');
  if (!ok) return false;
  return thSave({ quiet: true });
}

async function thOpen(id) {
  if (!(await thGuard())) return;
  state.thinkingId = id;
  if (id === 'new') thFocusBody = true;
  else {
    const t = thCurrent();
    if (t?.date) { state.thinkingDate = t.date; state.thinkingMonth = t.date.slice(0, 7); }
  }
  render();
  if (thIsMobile()) { window.scrollTo(0, 0); $('#main').scrollTo?.(0, 0); }
}
async function thPickDay(ds) {
  if (!(await thGuard())) return;
  state.thinkingDate = ds;
  state.thinkingMonth = ds.slice(0, 7);
  state.thinkingSearch = '';
  const list = thDayList(ds);
  // 데스크톱: 그날 마지막 기록을 바로 열기 / 모바일: 목록을 먼저 보여 줌
  state.thinkingId = !thIsMobile() && list.length ? list[list.length - 1].id : null;
  render();
}
function thShiftMonth(n) {
  const [y, m] = state.thinkingMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  state.thinkingMonth = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
  const cal = $('#th-cal');
  if (cal) cal.innerHTML = thCalHtml();
}
async function thDelete() {
  const cur = thCurrent();
  if (!cur) return;
  const ok = await confirmDialog('이 기록을 삭제할까요?', `${thDateLabel(cur.date)} ${thTimeOf(cur)} 기록이 영구적으로 삭제됩니다.`);
  if (!ok) return;
  try {
    await store.remove(cur.id);
    state.thoughts = state.thoughts.filter((t) => t.id !== cur.id);
    state.thinkingId = null;
    thDirty = false;
    render();
    toast('삭제했어요.');
  } catch (err) { handleError(err); }
}

function bindThinkingEvents() {
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'thinking-lock-form' || e.target.id === 'thinking-lock-setup') { e.preventDefault(); submitThinkingLock(e.target); }
  });
  // 다른 탭으로 이동할 때 저장 안 한 내용은 자동 저장 (bindEvents의 hashchange 리스너보다 먼저 실행됨)
  window.addEventListener('hashchange', () => {
    // 모바일에서 탭에 다시 들어오면 달력부터 보여 줌
    if (location.hash.startsWith('#/thinking') && thIsMobile() && !thDirty) state.thinkingId = null;
    if (!location.hash.startsWith('#/thinking')) { thinkingUnlocked = false; thinkingLockMode = 'unlock'; }
    if (thDirty) thSave({ quiet: true }).then((ok) => { if (ok) toast('Thinking 기록을 저장했어요.'); });
  });
  window.addEventListener('beforeunload', (e) => { if (thDirty) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('click', (e) => {
    const item = e.target.closest?.('[data-th-open]');
    if (item) { thOpen(item.dataset.thOpen); return; }
    const day = e.target.closest?.('[data-th-day]');
    if (day) { thPickDay(day.dataset.thDay); return; }
    const btn = e.target.closest?.('[data-th]');
    if (!btn) return;
    const act = btn.dataset.th;
    if (act === 'new') thOpen('new');
    else if (act === 'save') thSave();
    else if (act === 'delete') thDelete();
    else if (act === 'month-prev') thShiftMonth(-1);
    else if (act === 'month-next') thShiftMonth(1);
    else if (act === 'today') thPickDay(todayStr());
    else if (act === 'lock-now' || act === 'lock-change') thGuard().then((ok) => { if (ok) { thinkingUnlocked = false; thinkingLockMode = act === 'lock-change' ? 'change' : 'unlock'; render(); } });
    else if (act === 'lock-cancel') { thinkingUnlocked = true; thinkingLockMode = 'unlock'; render(); }
    else if (act === 'lock-forgot') forgotThinkingLock();
    else if (act === 'back') thGuard().then((ok) => { if (ok) { state.thinkingId = null; render(); } });
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'th-body') {
      thAutosize(el);
      const c = $('#th-count');
      if (c) c.textContent = `${el.value.length.toLocaleString()}자`;
      thDirty = true;
      setThStatus('저장 안 됨', true);
    } else if (el.id === 'th-search') {
      state.thinkingSearch = el.value;
      const l = $('#th-list');
      if (l) l.innerHTML = thListHtml();
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'th-date') { thDirty = true; setThStatus('저장 안 됨', true); }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.route.view === 'thinking' && $('#th-body')) {
      e.preventDefault();
      thSave();
    }
  });
  window.addEventListener('resize', () => { if (state.route.view === 'thinking') thAutosize($('#th-body')); });
}

/* ───────── Thinking 탭 비밀번호 잠금 ─────────
   금융 잠금과 같은 방식(PBKDF2-SHA256 해시만 settings.thinkingLock에 보관), 비밀번호는 따로 정함.
   탭을 떠나거나 새로고침하면 다시 잠깁니다. */
let thinkingUnlocked = false;
let thinkingLockMode = 'unlock'; // unlock | change
let thinkingLockFails = 0;
let thinkingLockUntil = 0;
const thinkingLock = () => (state.settings.thinkingLock && state.settings.thinkingLock.hash ? state.settings.thinkingLock : null);
function viewThinkingLock() {
  const lock = thinkingLock();
  const setup = !lock || thinkingLockMode === 'change';
  const head = `<header class="page-head" style="--c:#a78bfa"><div class="ph-icon">🔒</div><div class="ph-text"><h1>Thinking</h1><p>나만의 생각 기록은 비밀번호를 입력해야 볼 수 있어요.</p></div></header>`;
  if (setup) {
    return `${head}<form class="card finance-lock" id="thinking-lock-setup" autocomplete="off">
      <div class="fl-icon">🔐</div>
      <h2>${lock ? 'Thinking 비밀번호 변경' : 'Thinking 비밀번호 설정'}</h2>
      <p class="muted sm">Thinking 탭을 열 때마다 입력할 비밀번호를 정해 주세요. (4자 이상, 금융 비밀번호와는 따로 관리돼요)</p>
      <input type="text" name="username" autocomplete="username" value="career-note-thinking" hidden>
      <div class="field"><label for="tl-new">새 비밀번호</label><input class="input" id="tl-new" name="pw" type="password" minlength="4" maxlength="64" autocomplete="new-password" required></div>
      <div class="field"><label for="tl-new2">새 비밀번호 확인</label><input class="input" id="tl-new2" name="pw2" type="password" minlength="4" maxlength="64" autocomplete="new-password" required></div>
      <p class="finance-form-status" id="tl-status" role="status" aria-live="polite"></p>
      <div class="finance-form-actions">${lock ? '<button type="button" class="btn btn-ghost" data-th="lock-cancel">취소</button>' : ''}<button class="btn btn-primary" type="submit">저장</button></div>
    </form>`;
  }
  const wait = Math.max(0, Math.ceil((thinkingLockUntil - Date.now()) / 1000));
  return `${head}<form class="card finance-lock" id="thinking-lock-form" autocomplete="off">
    <div class="fl-icon">🔒</div>
    <h2>Thinking 탭이 잠겨 있어요</h2>
    <p class="muted sm">지정한 Thinking 비밀번호를 입력하세요.</p>
    <input type="text" name="username" autocomplete="username" value="career-note-thinking" hidden>
    <div class="field"><label for="tl-pw">비밀번호</label><input class="input" id="tl-pw" name="pw" type="password" maxlength="64" autocomplete="current-password" required></div>
    <p class="finance-form-status ${wait ? 'error' : ''}" id="tl-status" role="status" aria-live="polite">${wait ? `여러 번 틀렸어요. ${wait}초 뒤에 다시 시도해 주세요.` : ''}</p>
    <div class="finance-form-actions"><button class="btn btn-primary" type="submit">잠금 해제</button></div>
    <button type="button" class="fl-forgot" data-th="lock-forgot">비밀번호를 잊었어요</button>
  </form>`;
}
async function submitThinkingLock(form) {
  const status = $('#tl-status');
  const setStatus = (msg, cls = 'error') => { status.textContent = msg; status.className = `finance-form-status ${cls}`; };
  const fd = Object.fromEntries(new FormData(form));
  const btn = form.querySelector('button[type="submit"]');
  if (form.id === 'thinking-lock-setup') {
    const pw = String(fd.pw || '');
    if (pw.length < 4) return setStatus('비밀번호는 4자 이상이어야 해요.');
    if (pw !== fd.pw2) return setStatus('두 비밀번호가 서로 달라요.');
    btn.disabled = true;
    setStatus('저장하고 있어요…', 'saving');
    try {
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      const lock = { salt, hash: await hashFinancePassword(pw, salt), iter: FIN_LOCK_ITER, updatedAt: new Date().toISOString() };
      const settings = { ...state.settings, thinkingLock: lock };
      await store.saveSettings(settings);
      state.settings = settings;
      thinkingUnlocked = true;
      thinkingLockMode = 'unlock';
      render();
      toast('Thinking 비밀번호를 저장했어요.');
    } catch (err) { btn.disabled = false; setStatus('저장하지 못했어요.'); handleError(err); }
    return;
  }
  const lock = thinkingLock();
  if (!lock) { render(); return; }
  if (Date.now() < thinkingLockUntil) return setStatus(`여러 번 틀렸어요. ${Math.ceil((thinkingLockUntil - Date.now()) / 1000)}초 뒤에 다시 시도해 주세요.`);
  btn.disabled = true;
  const ok = (await hashFinancePassword(String(fd.pw || ''), lock.salt, lock.iter || FIN_LOCK_ITER)) === lock.hash;
  btn.disabled = false;
  if (ok) { thinkingUnlocked = true; thinkingLockFails = 0; render(); return; }
  thinkingLockFails += 1;
  const input = $('#tl-pw');
  input.value = '';
  input.focus();
  if (thinkingLockFails >= 5) {
    thinkingLockUntil = Date.now() + 30000;
    thinkingLockFails = 0;
    return setStatus('5번 틀렸어요. 30초 뒤에 다시 시도해 주세요.');
  }
  setStatus(`비밀번호가 맞지 않아요. (${thinkingLockFails}/5)`);
}
async function forgotThinkingLock() {
  const ok = await confirmDialog('Thinking 비밀번호 재설정', '로그인한 Google 계정으로 본인 확인을 한 뒤 새 비밀번호를 정할 수 있어요. 계속할까요?', '본인 확인');
  if (!ok) return;
  try {
    await store.reauth();
    const settings = { ...state.settings, thinkingLock: null };
    await store.saveSettings(settings);
    state.settings = settings;
    thinkingUnlocked = false;
    thinkingLockMode = 'unlock';
    render();
    toast('본인 확인이 끝났어요. 새 비밀번호를 정해 주세요.');
  } catch (err) {
    if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') return;
    if (err?.code === 'auth/user-mismatch') { toast('로그인한 계정과 같은 Google 계정을 선택해 주세요.', 'error'); return; }
    handleError(err);
  }
}

/* ───────────────────────── 부동산 ─────────────────────────
   관심 매물(직접 입력·CSV) + 국토부 전월세 실거래가(/api/rent) + 시세 비교.
   매물은 settings.realestateItems, 잠금 해시는 settings.realestateLock(금융·Thinking과 따로)에 보관. */
const RE_TYPES = { apt: '아파트', offi: '오피스텔', rh: '빌라', sh: '다가구(원룸 건물)' };
const RE_NAVER = ['미확인', '네이버 확인', '가격 다름', '매물 없음'];
const RE_REGIONS = [
  ['51110', '강원 춘천시'], ['51130', '강원 원주시'], ['51150', '강원 강릉시'], ['51170', '강원 동해시'], ['51190', '강원 태백시'],
  ['51210', '강원 속초시'], ['51230', '강원 삼척시'], ['51720', '강원 홍천군'], ['51730', '강원 횡성군'], ['51750', '강원 영월군'],
  ['51760', '강원 평창군'], ['51770', '강원 정선군'], ['51780', '강원 철원군'], ['51790', '강원 화천군'], ['51800', '강원 양구군'],
  ['51810', '강원 인제군'], ['51820', '강원 고성군'], ['51830', '강원 양양군'],
];
const RE_CSV_COLS = [
  ['name', '단지'], ['houseType', '유형'], ['region', '지역'], ['deposit', '전세보증금(만원)'], ['area', '전용면적(㎡)'],
  ['dong', '동'], ['floor', '층'], ['approvalDate', '사용승인일'], ['moveIn', '입주 가능일'], ['source', '출처'],
  ['link', '매물 링크'], ['naverStatus', '네이버 확인 상태'], ['matchName', '실거래 단지명'], ['memo', '메모'],
];

let reUnlocked = false;
let reLockMode = 'unlock'; // unlock | change
let reLockFails = 0;
let reLockUntil = 0;
let reSection = 'items'; // items | market | compare
let reEditId = null;
const reLock = () => (state.settings.realestateLock && state.settings.realestateLock.hash ? state.settings.realestateLock : null);
const reItems = () => (Array.isArray(state.settings.realestateItems) ? state.settings.realestateItems : []);
/* 단지별 직접 적은 링크: settings.realestateLinks = { '지역코드|유형|단지명|동': 'https://…' } */
const reLinks = () => (state.settings.realestateLinks && typeof state.settings.realestateLinks === 'object' ? state.settings.realestateLinks : {});
const reLinkKey = (r) => [rePrefs.lawd, r.type, r.name, reDongOf(r)].join('|');
/** 네이버 지도 검색 주소: 시 이름 + 동 + 단지명(다가구는 동까지만) */
function reMapUrl(r) {
  const city = reRegionName(rePrefs.lawd).replace(/^강원\s*/, '').replace(/^지역코드.*/, '');
  const q = [city, r.dong, r.type === 'sh' ? '' : r.name].filter(Boolean).join(' ');
  return `https://map.naver.com/p/search/${encodeURIComponent(q)}`;
}
const reNaverMapFor = (text) => `https://map.naver.com/p/search/${encodeURIComponent(text)}`;
/** 단지 이름 칸: 이름(누르면 직접 적은 링크 또는 네이버 지도) + 링크 직접 적기 버튼 */
function reNameCell(r, bold = true) {
  const custom = reSafeLink(reLinks()[reLinkKey(r)]);
  const label = esc(r.name || '(이름 없음)');
  return `<span class="re-name"><a href="${esc(custom || reMapUrl(r))}" target="_blank" rel="noopener noreferrer" title="${custom ? '직접 적은 링크 열기' : '네이버 지도에서 보기'}">${bold ? `<b>${label}</b>` : label}${custom ? '<span class="re-name-ico">🔗</span>' : ''}</a><button type="button" class="re-link-edit" data-re="link-edit" data-key="${esc(reLinkKey(r))}" data-name="${esc(r.name || r.dong)}" title="이 단지 링크 직접 적기" aria-label="링크 직접 적기">✎</button></span>`;
}
/* 시세 검색 결과에서 바로 관심 매물로 담기 (☆ 버튼) */
const reFavSame = (x, r) => x.name === r.name && x.houseType === r.type && Math.round(Number(x.area) || 0) === Math.round(Number(r.area) || 0);
/** r: 단지 묶음 또는 거래 한 건, deposit: 담을 보증금(만원), extra: 층·건축연도 등 */
function reFavBtn(r, deposit, extra = {}) {
  const has = reItems().some((x) => reFavSame(x, r));
  const data = { name: r.name || '', type: r.type, dong: r.dong || '', area: r.area || 0, deposit: Math.round(deposit || 0), monthly: r.monthly || 0, ...extra };
  return `<button type="button" class="re-fav ${has ? 'on' : ''}" data-re="fav-add" data-fav="${esc(JSON.stringify(data))}" title="${has ? '관심 매물에 있어요' : '관심 매물로 담기'}" aria-label="${has ? '관심 매물에 있음' : '관심 매물로 담기'}">${has ? '★' : '☆'}</button>`;
}
async function addReFav(raw) {
  let d;
  try { d = JSON.parse(raw); } catch { return; }
  if (!RE_TYPES[d.type]) return;
  const list = reItems();
  if (list.some((x) => reFavSame(x, d))) { toast('이미 관심 매물에 있어요. 관심 매물 탭에서 고칠 수 있어요.'); return; }
  const city = reRegionName(rePrefs.lawd).replace(/^강원\s*/, '').replace(/^지역코드.*/, '');
  const memo = [d.basis, d.buildYear ? `${d.buildYear}년 건축` : '', d.monthly ? `월세 ${d.monthly}만 거래` : ''].filter(Boolean).join(' · ');
  const item = {
    id: `re_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: String(d.name || (d.type === 'sh' ? `${d.dong} 단독·다가구` : '이름 없음')).slice(0, 80), houseType: d.type,
    region: [city, d.dong].filter(Boolean).join(' ').slice(0, 40), deposit: Math.max(0, Math.round(Number(d.deposit) || 0)),
    area: Math.max(0, Number(d.area) || 0), dong: '', floor: d.floor ? `${d.floor}층` : '', approvalDate: '', moveIn: '',
    source: '국토부 실거래', link: reSafeLink(reLinks()[reLinkKey(d)]) || '', naverStatus: '미확인', matchName: '', memo: memo.slice(0, 1000),
    createdAt: new Date().toISOString(),
  };
  await saveReItems([...list, item], `'${item.name}'을(를) 관심 매물에 담았어요.`);
  render();
}
async function editReLink(key, name) {
  const cur = reLinks()[key] || '';
  const v = window.prompt(`'${name}'을(를) 누르면 열 주소를 적어 주세요.\n(네이버 부동산 단지 페이지, 네이버 지도 장소 링크 등 · 비우면 네이버 지도 검색으로 돌아가요)`, cur);
  if (v === null) return;
  const url = v.trim();
  if (url && !reSafeLink(url)) { toast('http:// 또는 https:// 로 시작하는 주소를 적어 주세요.', 'error'); return; }
  const links = { ...reLinks() };
  if (url) links[key] = url.slice(0, 500); else delete links[key];
  const settings = { ...state.settings, realestateLinks: links };
  state.settings = settings;
  try { await store.saveSettings(settings); toast(url ? '링크를 저장했어요.' : '네이버 지도 검색으로 되돌렸어요.'); } catch (err) { handleError(err); }
  render();
}

const RE_PREFS_KEY = 'careernote-re-prefs';
const rePrefs = (() => {
  const base = { lawd: '51110', types: ['apt', 'offi', 'rh', 'sh'], months: 6, jeonseOnly: true, q: '', depMin: '', depMax: '', areaMin: '', areaMax: '', yearMin: '', dongs: [], sort: 'count', areaUnit: 'm2', calc: {}, calcOpen: false, marketView: 'complex', itemSort: 'new' };
  try { return { ...base, ...JSON.parse(localStorage.getItem(RE_PREFS_KEY) || '{}') }; } catch { return base; }
})();
const saveRePrefs = () => { try { localStorage.setItem(RE_PREFS_KEY, JSON.stringify(rePrefs)); } catch { /* 무시 */ } };

const reCache = new Map(); // `${type}-${lawd}-${ym}` → rows
const reMarket = { key: '', loading: false, rows: [], error: '', failed: 0, done: 0, total: 0 };

/** 만원 단위 금액 → '2억 9,000만' */
function reMan(n) {
  n = Math.round(Number(n) || 0);
  if (!n) return '0';
  const eok = Math.floor(n / 10000), rest = n % 10000;
  return eok ? `${eok}억${rest ? ` ${rest.toLocaleString('ko-KR')}만` : ''}` : `${rest.toLocaleString('ko-KR')}만`;
}
/** 단위를 붙여 쓴 금액 → 만원 숫자. '1억 6400만', '1억6400', '1.6억', '5천', '164,000,000원' 모두 됨.
   단위 없는 숫자는 100만 이상이면 원, 그보다 작으면 만원으로 봄. 빈칸 → '', 못 읽으면 null */
function reParseMan(str) {
  let t = String(str ?? '').replace(/[\s,]/g, '');
  if (!t) return '';
  const wonOnly = /원$/.test(t);
  t = t.replace(/원$/, '');
  if (!/^(\d+(\.\d+)?(억|천만|백만|만|천)?)+$/.test(t)) return null;
  const parts = [...t.matchAll(/(\d+(?:\.\d+)?)(억|천만|백만|만|천)?/g)];
  if (parts.length === 1 && !parts[0][2]) {
    const n = Number(parts[0][1]);
    return Math.round(wonOnly || n >= 1e6 ? n / 10000 : n);
  }
  const mul = { 억: 10000, 천만: 1000, 백만: 100, 만: 1, 천: 1000 };
  return Math.round(parts.reduce((sum, [, n, u]) => sum + Number(n) * (u ? mul[u] : 1), 0));
}
const reManInput = (v) => (v === '' || v === null || v === undefined ? '' : reMan(v));
const reMedian = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const reNorm = (s) => String(s || '').replace(/\(.*?\)/g, '').replace(/[\s·.\-_]/g, '').replace(/^(강원특별자치도|강원도|강원)?(춘천시|춘천|원주시|원주|강릉시|강릉)?/, '').toLowerCase();
const reSafeLink = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
const reRegionName = (code) => (RE_REGIONS.find(([c]) => c === code) || [code, `지역코드 ${code}`])[1];
function reMonths(n) {
  const out = [];
  const d = new Date();
  d.setDate(1);
  for (let i = 0; i < n; i += 1) {
    out.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`);
    d.setMonth(d.getMonth() - 1);
  }
  return out;
}
const RE_AREA_PRESETS = [['원룸', '', 35], ['소형', '', 60], ['중형', 60, 85], ['대형', 85, '']];
const RE_SORTS = [['count', '거래 많은 순'], ['price', '보증금 낮은 순'], ['recent', '최근 거래 순'], ['new', '새 건물 순']];
const reDongOf = (r) => String(r.dong || '').split(' ')[0];
const reNumOr = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
let reDongOpen = false;
const PYEONG = 3.3058;
const RE_DEP_STEPS = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000, 15000, 18000, 20000, 25000, 30000, 35000, 40000, 50000, 70000];
const RE_DEP_PRESETS = [['5천 이하', '', 5000], ['5천~1억', 5000, 10000], ['1억~2억', 10000, 20000], ['2억~3억', 20000, 30000], ['3억 이상', 30000, '']];
const rePy = (m2) => Math.round((Number(m2) || 0) / PYEONG * 10) / 10;
const reM2 = (py) => Math.round((Number(py) || 0) * PYEONG * 100) / 100;
/** 표의 면적 칸: '공급 / 전용'
    국토부 자료에는 전용면적만 있어서, 아파트만 흔히 쓰는 비율(공급 ≈ 전용 × 1.33)로 공급면적을 추정해 '약'을 붙임.
    오피스텔·빌라·다가구는 건물마다 비율 차이가 커서 전용만 표시. */
const RE_SUPPLY_RATIO = 1.33;
const reArea = (m2, type) => {
  const ex = Math.round(Number(m2) * 10) / 10;
  const sup = type === 'apt' && ex ? `<span class="re-supply">약 ${Math.round(ex * RE_SUPPLY_RATIO)}㎡</span>` : '<span class="re-supply muted">-</span>';
  return `${sup}<span class="re-sep">/</span><b class="re-ex">${ex}㎡</b>`;
};

/* ───────── 잠금 ───────── */
function viewRealestateLock() {
  const lock = reLock();
  const setup = !lock || reLockMode === 'change';
  const head = `<header class="page-head" style="--c:#f59e0b"><div class="ph-icon">🔒</div><div class="ph-text"><h1>부동산</h1><p>관심 매물과 시세는 비밀번호를 입력해야 볼 수 있어요.</p></div></header>`;
  if (setup) {
    return `${head}<form class="card finance-lock" id="re-lock-setup" autocomplete="off">
      <div class="fl-icon">🔐</div>
      <h2>${lock ? '부동산 비밀번호 변경' : '부동산 비밀번호 설정'}</h2>
      <p class="muted sm">부동산 탭을 열 때마다 입력할 비밀번호를 정해 주세요. (4자 이상, 금융·Thinking 비밀번호와는 따로 관리돼요)</p>
      <input type="text" name="username" autocomplete="username" value="career-note-realestate" hidden>
      <div class="field"><label for="rl-new">새 비밀번호</label><input class="input" id="rl-new" name="pw" type="password" minlength="4" maxlength="64" autocomplete="new-password" required></div>
      <div class="field"><label for="rl-new2">새 비밀번호 확인</label><input class="input" id="rl-new2" name="pw2" type="password" minlength="4" maxlength="64" autocomplete="new-password" required></div>
      <p class="finance-form-status" id="rl-status" role="status" aria-live="polite"></p>
      <div class="finance-form-actions">${lock ? '<button type="button" class="btn btn-ghost" data-re="lock-cancel">취소</button>' : ''}<button class="btn btn-primary" type="submit">저장</button></div>
    </form>`;
  }
  const wait = Math.max(0, Math.ceil((reLockUntil - Date.now()) / 1000));
  return `${head}<form class="card finance-lock" id="re-lock-form" autocomplete="off">
    <div class="fl-icon">🔒</div>
    <h2>부동산 탭이 잠겨 있어요</h2>
    <p class="muted sm">지정한 부동산 비밀번호를 입력하세요.</p>
    <input type="text" name="username" autocomplete="username" value="career-note-realestate" hidden>
    <div class="field"><label for="rl-pw">비밀번호</label><input class="input" id="rl-pw" name="pw" type="password" maxlength="64" autocomplete="current-password" required></div>
    <p class="finance-form-status ${wait ? 'error' : ''}" id="rl-status" role="status" aria-live="polite">${wait ? `여러 번 틀렸어요. ${wait}초 뒤에 다시 시도해 주세요.` : ''}</p>
    <div class="finance-form-actions"><button class="btn btn-primary" type="submit">잠금 해제</button></div>
    <button type="button" class="fl-forgot" data-re="lock-forgot">비밀번호를 잊었어요</button>
  </form>`;
}
async function submitRealestateLock(form) {
  const status = $('#rl-status');
  const setStatus = (msg, cls = 'error') => { status.textContent = msg; status.className = `finance-form-status ${cls}`; };
  const fd = Object.fromEntries(new FormData(form));
  const btn = form.querySelector('button[type="submit"]');
  if (form.id === 're-lock-setup') {
    const pw = String(fd.pw || '');
    if (pw.length < 4) return setStatus('비밀번호는 4자 이상이어야 해요.');
    if (pw !== fd.pw2) return setStatus('두 비밀번호가 서로 달라요.');
    btn.disabled = true;
    setStatus('저장하고 있어요…', 'saving');
    try {
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      const lock = { salt, hash: await hashFinancePassword(pw, salt), iter: FIN_LOCK_ITER, updatedAt: new Date().toISOString() };
      const settings = { ...state.settings, realestateLock: lock };
      await store.saveSettings(settings);
      state.settings = settings;
      reUnlocked = true;
      reLockMode = 'unlock';
      render();
      toast('부동산 비밀번호를 저장했어요.');
    } catch (err) { btn.disabled = false; setStatus('저장하지 못했어요.'); handleError(err); }
    return;
  }
  const lock = reLock();
  if (!lock) { render(); return; }
  if (Date.now() < reLockUntil) return setStatus(`여러 번 틀렸어요. ${Math.ceil((reLockUntil - Date.now()) / 1000)}초 뒤에 다시 시도해 주세요.`);
  btn.disabled = true;
  const ok = (await hashFinancePassword(String(fd.pw || ''), lock.salt, lock.iter || FIN_LOCK_ITER)) === lock.hash;
  btn.disabled = false;
  if (ok) { reUnlocked = true; reLockFails = 0; render(); return; }
  reLockFails += 1;
  const input = $('#rl-pw');
  input.value = '';
  input.focus();
  if (reLockFails >= 5) {
    reLockUntil = Date.now() + 30000;
    reLockFails = 0;
    return setStatus('5번 틀렸어요. 30초 뒤에 다시 시도해 주세요.');
  }
  setStatus(`비밀번호가 맞지 않아요. (${reLockFails}/5)`);
}
async function forgotRealestateLock() {
  const ok = await confirmDialog('부동산 비밀번호 재설정', '로그인한 Google 계정으로 본인 확인을 한 뒤 새 비밀번호를 정할 수 있어요. 계속할까요?', '본인 확인');
  if (!ok) return;
  try {
    await store.reauth();
    const settings = { ...state.settings, realestateLock: null };
    await store.saveSettings(settings);
    state.settings = settings;
    reUnlocked = false;
    reLockMode = 'unlock';
    render();
    toast('본인 확인이 끝났어요. 새 비밀번호를 정해 주세요.');
  } catch (err) {
    if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') return;
    if (err?.code === 'auth/user-mismatch') { toast('로그인한 계정과 같은 Google 계정을 선택해 주세요.', 'error'); return; }
    handleError(err);
  }
}

/* ───────── 실거래가 불러오기 ───────── */
const reMarketKey = () => `${rePrefs.lawd}|${rePrefs.types.join(',')}|${rePrefs.months}`;
async function loadReMarket(force = false) {
  const key = reMarketKey();
  if (!force && (reMarket.key === key && (reMarket.loading || reMarket.total))) return;
  if (force) [...reCache.keys()].filter((k) => k.includes(`-${rePrefs.lawd}-`)).forEach((k) => reCache.delete(k));
  const tasks = [];
  rePrefs.types.forEach((type) => reMonths(rePrefs.months).forEach((ym) => tasks.push({ type, ym })));
  Object.assign(reMarket, { key, loading: true, rows: [], error: '', failed: 0, done: 0, total: tasks.length });
  if (!tasks.length) { reMarket.loading = false; render(); return; }
  if (reOnScreen()) render();
  const rows = [];
  let i = 0;
  const worker = async () => {
    while (i < tasks.length) {
      const { type, ym } = tasks[i++];
      const ck = `${type}-${rePrefs.lawd}-${ym}`;
      try {
        if (!reCache.has(ck)) {
          const r = await fetch(`/api/rent?type=${type}&lawd=${rePrefs.lawd}&ym=${ym}`);
          const body = await r.json().catch(() => ({}));
          if (!r.ok) {
            if (body.error === 'no-key') reMarket.error = 'no-key';
            else if (!reMarket.error) reMarket.error = body.message || `서버 응답 ${r.status}`;
            throw new Error('fetch');
          }
          reCache.set(ck, body.rows || []);
        }
        if (reMarket.key === key) rows.push(...reCache.get(ck));
      } catch { reMarket.failed += 1; }
      if (reMarket.key !== key) return;
      reMarket.done += 1;
      const p = $('#re-progress');
      if (p) p.textContent = `${reMarket.done} / ${reMarket.total}`;
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (reMarket.key !== key) return;
  reMarket.rows = rows;
  reMarket.loading = false;
  if (reOnScreen()) render();
}
const reOnScreen = () => state.route.view === 'realestate' && reUnlocked;
const reNeedsMarket = () => reSection === 'market' || reSection === 'compare';

function reFilteredRows() {
  const q = reNorm(rePrefs.q);
  const dMin = reNumOr(rePrefs.depMin), dMax = reNumOr(rePrefs.depMax);
  const aMin = reNumOr(rePrefs.areaMin), aMax = reNumOr(rePrefs.areaMax), yMin = reNumOr(rePrefs.yearMin);
  const dongs = Array.isArray(rePrefs.dongs) ? rePrefs.dongs : [];
  return reMarket.rows.filter((r) => (!rePrefs.jeonseOnly || !r.monthly)
    && (dMin === null || r.deposit >= dMin) && (dMax === null || r.deposit <= dMax)
    && (aMin === null || r.area >= aMin) && (aMax === null || r.area <= aMax)
    && (yMin === null || Number(r.buildYear) >= yMin)
    && (!dongs.length || dongs.includes(reDongOf(r)))
    && (!q || reNorm(r.name).includes(q) || reNorm(r.dong).includes(q)));
}
/* ───────── 전세 비용 추정 ─────────
   금액은 만원 단위. 전세금을 비워 두면 지금 검색 결과의 보증금 중간값을 씀. */
const RE_CALC_DEFAULT = { deposit: '', loan: '', rate: '4.0', saveRate: '3.0', years: '2', insRate: '0.13', fee: true, opp: true };
const reCalc = () => ({ ...RE_CALC_DEFAULT, ...(rePrefs.calc || {}) });
/** 주택 임대차 중개보수 법정 상한(2021.10 개정 요율), 만원 */
function reBrokerFee(dep) {
  const won = dep * 10000;
  const [rate, cap] = won < 5e7 ? [0.005, 200000] : won < 1e8 ? [0.004, 300000] : won < 6e8 ? [0.003, Infinity] : won < 12e8 ? [0.004, Infinity] : won < 15e8 ? [0.005, Infinity] : [0.006, Infinity];
  return Math.min(won * rate, cap) / 10000;
}
function reCalcPanel(medianDep) {
  const c = reCalc();
  const n = (v) => Math.max(0, Number(v) || 0);
  const dep = c.deposit !== '' ? n(c.deposit) : Math.round(medianDep || 0);
  // 대출금은 금액 또는 '80%'처럼 비율로 저장됨. 비율이면 전세금이 바뀌어도 따라 계산
  const loanPct = /%$/.test(String(c.loan)) ? Math.min(100, n(parseFloat(c.loan))) : null;
  const loan = Math.min(dep, loanPct !== null ? Math.round(dep * loanPct / 100) : c.loan !== '' ? n(c.loan) : 0);
  const own = dep - loan;
  const years = Math.max(0.5, n(c.years) || 2), months = years * 12;
  const loanInt = loan * n(c.rate) / 100; // 연, 만원
  const opp = c.opp ? own * n(c.saveRate) / 100 : 0;
  const ins = dep * n(c.insRate) / 100;
  const fee = c.fee ? reBrokerFee(dep) : 0;
  const monthly = (loanInt + opp + ins) / 12 + fee / months;
  const total = (loanInt + opp + ins) * years + fee;
  const cash = (loanInt + ins) / 12 + fee / months; // 실제로 나가는 돈(기회비용 제외)
  const v = (k) => esc(c[k] ?? '');
  const w = (man) => won(man * 10000);
  const row = (label, man, note) => `<div class="re-calc-row"><span>${label}${note ? ` <small class="muted">${note}</small>` : ''}</span><b>${w(man)}</b></div>`;
  return `<details class="re-calc" ${rePrefs.calcOpen ? 'open' : ''}>
    <summary><b>전세 비용 계산</b><span class="muted">전세 ${dep ? reMan(dep) : '-'} 기준</span><strong>월 ${w(monthly)}</strong><i class="re-caret" aria-hidden="true"></i></summary>
    <div class="re-calc-head"><small class="muted">${c.deposit === '' ? `전세금은 지금 검색 결과 중간값(${medianDep ? reMan(medianDep) : '-'})이에요 · 직접 고쳐도 되고, 지우면 다시 중간값` : '직접 넣은 전세금으로 계산해요 · 칸을 지우면 검색 결과 중간값으로 돌아가요'}</small></div>
    <div class="re-calc-body">
      <div class="re-calc-inputs">
        <div class="field"><label for="rc-deposit">전세금</label><input class="input" id="rc-deposit" data-re-calc="deposit" data-re-money type="text" inputmode="text" placeholder="예: 1억 5000만" value="${esc(c.deposit !== '' ? reManInput(c.deposit) : medianDep ? reMan(medianDep) : '')}"></div>
        <div class="field"><label for="rc-loan">대출금</label><input class="input" id="rc-loan" data-re-calc="loan" data-re-money type="text" inputmode="text" placeholder="예: 1억 또는 80%" value="${esc(loanPct !== null ? reMan(loan) : reManInput(c.loan))}"><small class="muted">${loanPct !== null ? `전세금의 ${loanPct}%로 자동 계산` : dep && loan ? `전세금의 ${Math.round(loan / dep * 100)}%` : '금액이나 비율(%)을 넣어요 · 비우면 대출 없음'}</small></div>
        <div class="field"><label for="rc-rate">대출 금리 (연 %)</label><input class="input" id="rc-rate" data-re-calc="rate" type="number" min="0" max="30" step="0.1" value="${v('rate')}"></div>
        <div class="field"><label for="rc-years">거주 기간 (년)</label><select class="input" id="rc-years" data-re-calc="years">${['1', '2', '3', '4'].map((y) => `<option value="${y}" ${String(c.years) === y ? 'selected' : ''}>${y}년</option>`).join('')}</select></div>
        <div class="field"><label for="rc-save">내 돈 예금 금리 (연 %)</label><input class="input" id="rc-save" data-re-calc="saveRate" type="number" min="0" max="20" step="0.1" value="${v('saveRate')}" ${c.opp ? '' : 'disabled'}><small class="muted">자기자금을 예금에 뒀다면 받았을 이자(기회비용)</small></div>
        <div class="field"><label for="rc-ins">보증보험료 (연 %)</label><input class="input" id="rc-ins" data-re-calc="insRate" type="number" min="0" max="2" step="0.01" value="${v('insRate')}"><small class="muted">전세보증금 반환보증 · 안 들면 0</small></div>
        <label class="re-jeonse re-calc-fee"><input type="checkbox" data-re-calc="fee" ${c.fee ? 'checked' : ''}> 중개수수료 포함 <small class="muted">(법정 상한 ${dep ? w(reBrokerFee(dep)) : '-'})</small></label>
        <label class="re-jeonse re-calc-fee"><input type="checkbox" data-re-calc="opp" ${c.opp ? 'checked' : ''}> 자기자금 기회비용 포함 <small class="muted">(내 돈을 예금에 뒀다면 받았을 이자)</small></label>
      </div>
      <div class="re-calc-result">
        <div class="re-calc-big"><span>한 달 주거비${c.opp ? ' (기회비용 포함)' : ''}</span><strong>${w(monthly)}</strong><small>${c.opp ? `실제로 나가는 돈은 월 ${w(cash)}` : '기회비용 빼고 실제로 나가는 돈'}</small></div>
        <div class="re-calc-big alt"><span>${years}년 총비용</span><strong>${w(total)}</strong><small>자기자금 ${reMan(own)} · 대출 ${reMan(loan)}</small></div>
        <div class="re-calc-rows">
          ${row('대출 이자', loanInt / 12, `월 · 연 ${w(loanInt)}`)}
          ${c.opp ? row('자기자금 기회비용', opp / 12, '월') : ''}
          ${row('보증보험료', ins / 12, '월')}
          ${row('중개수수료', fee, '1회')}
        </div>
      </div>
    </div>
    <p class="muted sm re-calc-note">대략적인 추정이에요. 실제 대출 금리·한도와 보증보험료는 은행과 HUG·HF 심사에 따라 달라요.</p>
  </details>`;
}

const reFilterCount = () => ['q', 'depMin', 'depMax', 'areaMin', 'areaMax', 'yearMin'].filter((k) => String(rePrefs[k] ?? '').trim()).length + (rePrefs.dongs?.length ? 1 : 0);

/* ───────── 검색 조건 바: 조건마다 칩 하나, 누르면 아래로 패널이 펼쳐짐 ─────────
   조건 값(rePrefs)의 형식은 예전과 같아서 필터 로직·저장된 설정은 그대로 씀. */
let rePop = null; // 펼쳐진 패널: 'region' | 'deal' | 'type' | 'dep' | 'area' | 'year' | 'dong' | 'months'
/** 슬라이더 눈금(만원). 첫 칸 = 최소(제한 없음), 마지막 칸 = 최대(제한 없음) */
const RE_DEP_SL = [0, ...Array.from({ length: 40 }, (_, i) => (i + 1) * 1000), 45000, 50000, 60000, 70000, 100000, -1];
const RE_DEP_TICKS = [[0, '최소'], [10000, '1억'], [20000, '2억'], [30000, '3억'], [50000, '5억'], [-1, '최대']];
/** 면적 슬라이더 눈금(㎡, 전용) */
const RE_AREA_SL = [0, 20, 30, 40, 50, 60, 70, 85, 100, 115, 135, 165, 200, -1];
const RE_AREA_TICKS = [[0, '최소'], [40, ''], [85, ''], [135, ''], [-1, '최대']];
const RE_AGES = [['', '전체'], [1, '1년 이내'], [5, '5년 이내'], [10, '10년 이내'], [15, '15년 이내'], [20, '20년 이내'], [25, '25년 이내'], [30, '30년 이내']];
const reThisYear = () => new Date().getFullYear();
/** 저장된 값 → 슬라이더 칸 번호 (눈금에 없는 값이면 가장 가까운 칸) */
function reSlIdx(steps, val, isMax) {
  const v = reNumOr(val);
  if (v === null) return isMax ? steps.length - 1 : 0;
  let best = 1, diff = Infinity;
  steps.forEach((s, i) => { if (i === 0 || i === steps.length - 1) return; const d = Math.abs(s - v); if (d < diff) { diff = d; best = i; } });
  return best;
}
const reSlVal = (steps, i) => (i <= 0 || i >= steps.length - 1 ? '' : String(steps[i]));
const reAreaTxt = (m2) => (rePrefs.areaUnit === 'py' ? `${rePy(m2)}평` : `${Math.round(m2)}㎡`);
function reRangeTxt(min, max, fmt) {
  const a = reNumOr(min), b = reNumOr(max);
  if (a === null && b === null) return '';
  if (a === null) return `~${fmt(b)}`;
  if (b === null) return `${fmt(a)}~`;
  return `${fmt(a)}~${fmt(b)}`;
}
const reDepTxt = () => reRangeTxt(rePrefs.depMin, rePrefs.depMax, reMan);
const reAreaRangeTxt = () => reRangeTxt(rePrefs.areaMin, rePrefs.areaMax, reAreaTxt);
const reAgeOf = () => { const y = reNumOr(rePrefs.yearMin); return y === null ? null : reThisYear() - y; };
const reYearTxt = () => {
  const y = reNumOr(rePrefs.yearMin);
  if (y === null) return '';
  const age = reThisYear() - y;
  return RE_AGES.some(([n]) => n === age) ? `~${age}년` : `${y}년 이후`;
};

/** 양쪽 손잡이 슬라이더. kind: 'dep' | 'area' */
function reSlider(kind) {
  const steps = kind === 'dep' ? RE_DEP_SL : RE_AREA_SL;
  const ticks = kind === 'dep' ? RE_DEP_TICKS : RE_AREA_TICKS;
  const [kMin, kMax] = kind === 'dep' ? ['depMin', 'depMax'] : ['areaMin', 'areaMax'];
  const last = steps.length - 1;
  const a = reSlIdx(steps, rePrefs[kMin], false), b = Math.max(a, reSlIdx(steps, rePrefs[kMax], true));
  const pct = (i) => (i / last) * 100;
  const tickLabel = ([v, l]) => (l || (kind === 'area' ? reAreaTxt(v) : reMan(v)));
  return `<div class="re-sl" data-sl="${kind}" style="--a:${pct(a)}%;--b:${pct(b)}%">
      <div class="re-sl-track"><span class="re-sl-fill"></span></div>
      <input type="range" min="0" max="${last}" step="1" value="${a}" data-re-sl="${kind}" data-end="min" aria-label="${kind === 'dep' ? '보증금' : '면적'} 최소">
      <input type="range" min="0" max="${last}" step="1" value="${b}" data-re-sl="${kind}" data-end="max" aria-label="${kind === 'dep' ? '보증금' : '면적'} 최대">
    </div>
    <div class="re-ticks">${ticks.map((t) => { const i = t[0] === -1 ? last : steps.indexOf(t[0]); return `<span style="left:${pct(i)}%">${esc(tickLabel(t))}</span>`; }).join('')}</div>`;
}
/** 슬라이더를 끄는 동안 위쪽 금액 글자만 바꿈 (다 끈 뒤 change 때 저장·다시 그림) */
function reSliderLive(input) {
  const box = input.closest('.re-sl');
  if (!box) return;
  const kind = box.dataset.sl;
  const steps = kind === 'dep' ? RE_DEP_SL : RE_AREA_SL;
  const last = steps.length - 1;
  const [lo, hi] = box.querySelectorAll('input[type=range]');
  if (Number(lo.value) > Number(hi.value)) { if (input === lo) lo.value = hi.value; else hi.value = lo.value; }
  box.style.setProperty('--a', `${(lo.value / last) * 100}%`);
  box.style.setProperty('--b', `${(hi.value / last) * 100}%`);
  const fmt = kind === 'dep' ? reMan : reAreaTxt;
  const label = document.querySelector(`[data-sl-label="${kind}"]`);
  if (label) label.textContent = reRangeTxt(reSlVal(steps, Number(lo.value)), reSlVal(steps, Number(hi.value)), fmt) || '전체';
}

function reFilterBar(mini = false) {
  const types = rePrefs.types || [];
  const allTypes = Object.keys(RE_TYPES);
  const typeTxt = types.length === allTypes.length ? '전체 유형' : types.length ? `${types.slice(0, 2).map((t) => RE_TYPES[t].replace(/\(.*\)/, '')).join(', ')}${types.length > 2 ? ` +${types.length - 2}` : ''}` : '유형 없음';
  const dongs = rePrefs.dongs || [];
  const n = reFilterCount();
  // [key, 칩 글자, 조건이 걸려 있나]
  const chips = [
    ['deal', rePrefs.jeonseOnly ? '전세' : '전세·월세', true],
    ['type', typeTxt, types.length !== allTypes.length],
    ['dep', reDepTxt() ? `보증금 ${reDepTxt()}` : '보증금', !!reDepTxt()],
    ['area', reAreaRangeTxt() ? `면적 ${reAreaRangeTxt()}` : '면적', !!reAreaRangeTxt()],
    ['year', reYearTxt() ? `사용승인일 ${reYearTxt()}` : '사용승인일', !!reYearTxt()],
    ['dong', dongs.length ? `${dongs[0]}${dongs.length > 1 ? ` 외 ${dongs.length - 1}` : ''}` : '동·읍·면', dongs.length > 0],
    ['months', `최근 ${rePrefs.months}개월`, false],
  ];
  const chip = ([k, label, on]) => `<div class="re-chip-wrap">
      <button type="button" class="re-chip ${on ? 'on' : ''} ${rePop === k ? 'open' : ''}" data-re="pop" data-pop="${k}" aria-expanded="${rePop === k}">${esc(label)}<i class="re-caret" aria-hidden="true"></i></button>
      ${rePop === k ? `<div class="re-pop re-pop-${k}" role="dialog">${rePopBody(k)}</div>` : ''}
    </div>`;
  return `<section class="re-bar">
    <div class="re-chip-wrap">
      <button type="button" class="re-chip re-chip-region ${rePop === 'region' ? 'open' : ''}" data-re="pop" data-pop="region" aria-expanded="${rePop === 'region'}">${esc(reRegionName(rePrefs.lawd))}<i class="re-caret" aria-hidden="true"></i></button>
      ${rePop === 'region' ? `<div class="re-pop re-pop-region" role="dialog">${rePopBody('region')}</div>` : ''}
    </div>
    ${mini ? '' : `<label class="re-bar-q"><span aria-hidden="true">🔍</span><input type="search" id="re-q" placeholder="단지명·동 검색" value="${esc(rePrefs.q ?? '')}" autocomplete="off" aria-label="단지명·동 검색"></label>`}
    ${chips.filter(([k]) => !mini || k === 'type' || k === 'months').map(chip).join('')}
    <div class="re-bar-end">
      ${n && !mini ? `<button type="button" class="re-chip re-chip-reset" data-re="filter-reset" title="조건 초기화">초기화 <b>${n}</b></button>` : ''}
      <button type="button" class="icon-btn" data-re="refresh" title="국토부 자료 새로 받기" aria-label="국토부 자료 새로 받기">↻</button>
    </div>
  </section>`;
}

function rePopBody(k) {
  const opt = (act, v, label, on, extra = '') => `<button type="button" class="re-opt ${on ? 'on' : ''}" data-re="${act}" data-v="${esc(v)}" ${extra}>${label}</button>`;
  if (k === 'region') {
    const custom = !RE_REGIONS.some(([c]) => c === rePrefs.lawd);
    return `<h3>지역</h3><div class="re-opts">${RE_REGIONS.map(([c, nm]) => opt('pick-region', c, esc(nm), rePrefs.lawd === c)).join('')}</div>
      <div class="re-pop-custom"><label for="re-lawd-custom" class="muted sm">다른 지역 · 법정동 코드 앞 5자리</label><input class="input" id="re-lawd-custom" inputmode="numeric" maxlength="5" value="${custom ? esc(rePrefs.lawd) : ''}" placeholder="예: 11680 (서울 강남구)"></div>`;
  }
  if (k === 'deal') {
    return `<h3>거래 방식</h3><div class="re-opts">${opt('pick-deal', '1', '전세만', rePrefs.jeonseOnly)}${opt('pick-deal', '0', '전세 + 월세', !rePrefs.jeonseOnly)}</div>
      <p class="muted sm">월세를 넣으면 보증금이 낮은 거래가 섞여 시세가 낮아 보여요.</p>`;
  }
  if (k === 'type') {
    const types = rePrefs.types || [];
    return `<h3>매물 유형 <small class="muted">여러 개 고를 수 있어요</small></h3><div class="re-opts">
      ${opt('pick-type', 'all', '전체', types.length === Object.keys(RE_TYPES).length)}
      ${Object.entries(RE_TYPES).map(([t, label]) => opt('pick-type', t, esc(label), types.includes(t))).join('')}</div>`;
  }
  if (k === 'dep') {
    return `<div class="re-pop-head"><h3>보증금 <b class="re-sl-label" data-sl-label="dep">${esc(reDepTxt() || '전체')}</b></h3><button type="button" class="icon-btn sm" data-re="sl-reset" data-v="dep" title="보증금 조건 지우기" aria-label="보증금 조건 지우기">↺</button></div>
      ${reSlider('dep')}
      <div class="re-presets">${RE_DEP_PRESETS.map((p, i) => `<button type="button" class="${String(rePrefs.depMin) === String(p[1]) && String(rePrefs.depMax) === String(p[2]) ? 'on' : ''}" data-re="dep-preset" data-i="${i}">${p[0]}</button>`).join('')}</div>`;
  }
  if (k === 'area') {
    const unit = rePrefs.areaUnit === 'py' ? 'py' : 'm2';
    const presetOn = ([, mn, mx]) => String(rePrefs.areaMin) === String(mn) && String(rePrefs.areaMax) === String(mx);
    return `<div class="re-pop-head"><h3>전용면적 <b class="re-sl-label" data-sl-label="area">${esc(reAreaRangeTxt() || '전체')}</b></h3>
        <div class="re-unit-toggle" role="group" aria-label="면적 단위">${[['m2', '㎡'], ['py', '평']].map(([u, l]) => `<button type="button" class="${unit === u ? 'on' : ''}" data-re="area-unit" data-unit="${u}">${l}</button>`).join('')}</div>
        <button type="button" class="icon-btn sm" data-re="sl-reset" data-v="area" title="면적 조건 지우기" aria-label="면적 조건 지우기">↺</button></div>
      ${reSlider('area')}
      <div class="re-presets">${RE_AREA_PRESETS.map((p, i) => `<button type="button" class="${presetOn(p) ? 'on' : ''}" data-re="area-preset" data-i="${i}">${p[0]}<small>${unit === 'py' ? `${p[1] ? rePy(p[1]) : 0}~${p[2] ? rePy(p[2]) : ''}평` : `${p[1] || 0}~${p[2] || ''}㎡`}</small></button>`).join('')}</div>
      <p class="muted sm">1평 = 3.3058㎡ · 단위를 바꿔도 조건은 그대로예요</p>`;
  }
  if (k === 'year') {
    const age = reAgeOf();
    return `<h3>사용승인일 <small class="muted">건물이 지어진 지</small></h3><div class="re-opts re-opts-col">${RE_AGES.map(([a, label]) => opt('pick-age', a, label, a === '' ? age === null : age === a)).join('')}</div>`;
  }
  if (k === 'dong') {
    const counts = new Map();
    reMarket.rows.forEach((r) => { const d = reDongOf(r); if (d) counts.set(d, (counts.get(d) || 0) + 1); });
    const list = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ko'));
    const sel = rePrefs.dongs || [];
    return `<div class="re-pop-head"><h3>동·읍·면 <small class="muted">${sel.length ? `${sel.length}곳 선택` : '전체'}</small></h3>${sel.length ? '<button type="button" class="btn btn-ghost sm" data-re="dong-clear">선택 해제</button>' : ''}</div>
      <div class="re-dong-list">${list.map(([d, c]) => `<button type="button" class="${sel.includes(d) ? 'on' : ''}" data-re="dong" data-dong="${esc(d)}">${esc(d)} <small>${c}</small></button>`).join('') || '<span class="muted sm">불러온 거래가 없어요.</span>'}</div>`;
  }
  if (k === 'months') return `<h3>거래 기간</h3><div class="re-opts">${[3, 6, 12].map((m) => opt('pick-months', m, `최근 ${m}개월`, rePrefs.months === m)).join('')}</div>`;
  return '';
}
/** 펼친 패널이 화면 오른쪽 밖으로 나가면 왼쪽으로 당김 */
function reFixPop() {
  const pop = document.querySelector('.re-pop');
  if (!pop) return;
  pop.style.left = '';
  const r = pop.getBoundingClientRect();
  const over = r.right - (window.innerWidth - 12);
  if (over > 0) pop.style.left = `${-Math.min(over, r.left - 12)}px`;
}
const reRender = () => { render(); reFixPop(); };

/* ───────── 화면 ───────── */
/** 글자만 있는 고르기 줄 (정렬 등): [값, 글자] 목록 */
const reTextOpts = (act, opts, cur, label) => `<div class="re-text-opts" role="group" aria-label="${label}">${opts.map(([v, l]) => `<button type="button" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}" data-re="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;

function viewRealestate() {
  if (!reUnlocked) return viewRealestateLock();
  const tabs = [['items', `관심 매물 <b>${reItems().length}</b>`], ['market', '시세 검색'], ['compare', '시세 비교']];
  const body = reSection === 'market' ? viewReMarket() : reSection === 'compare' ? viewReCompare() : viewReItems();
  return `<div class="re-page">
    <header class="re-head">
      <nav class="re-tabs" aria-label="부동산 화면">${tabs.map(([k, label]) => `<button type="button" class="${reSection === k ? 'active' : ''}" ${reSection === k ? 'aria-current="page"' : ''} data-re="section" data-section="${k}">${label}</button>`).join('')}</nav>
      <div class="re-head-actions"><button type="button" class="re-link-btn" data-re="lock-now">잠그기</button><button type="button" class="re-link-btn" data-re="lock-change">비밀번호 변경</button></div>
    </header>
    ${body}
  </div>`;
}

function reItemForm() {
  const it = reEditId && reEditId !== 'new' ? reItems().find((x) => x.id === reEditId) : null;
  const v = (k) => esc(it?.[k] ?? '');
  const sel = (k, opts, def) => opts.map(([val, label]) => `<option value="${esc(val)}" ${(it?.[k] ?? def) === val ? 'selected' : ''}>${esc(label)}</option>`).join('');
  return `<form class="re-form" id="re-item-form" autocomplete="off">
    <div class="re-form-head"><h2>${it ? '매물 수정' : '관심 매물 추가'}</h2><button type="button" class="icon-btn sm" data-re="edit-cancel" aria-label="닫기">✕</button></div>
    <div class="field"><label for="re-name">단지·건물 이름 *</label><input class="input" id="re-name" name="name" maxlength="80" required value="${v('name')}" placeholder="예: 춘천 아테라더퍼스트"></div>
    <div class="finance-form-grid">
      <div class="field"><label for="re-type">유형</label><select class="input" id="re-type" name="houseType">${sel('houseType', Object.entries(RE_TYPES), 'apt')}</select></div>
      <div class="field"><label for="re-region">지역</label><input class="input" id="re-region" name="region" maxlength="40" value="${v('region')}" placeholder="춘천시 동면"></div>
      <div class="field"><label for="re-deposit">전세보증금</label><input class="input" id="re-deposit" name="deposit" type="text" inputmode="text" value="${esc(it?.deposit ? reMan(it.deposit) : '')}" placeholder="예: 2억 9000만"></div>
      <div class="field"><label for="re-area">전용면적(㎡)</label><input class="input" id="re-area" name="area" type="number" min="0" step="0.01" value="${v('area')}" placeholder="59"></div>
      <div class="field"><label for="re-dong">동</label><input class="input" id="re-dong" name="dong" maxlength="20" value="${v('dong')}" placeholder="104동"></div>
      <div class="field"><label for="re-floor">층</label><input class="input" id="re-floor" name="floor" maxlength="30" value="${v('floor')}" placeholder="저층 / 29층"></div>
    </div>
    <div class="field"><label for="re-link">매물 링크</label><input class="input" id="re-link" name="link" type="url" maxlength="500" value="${v('link')}" placeholder="https://"></div>
    <details class="re-form-more" ${it ? 'open' : ''}><summary>더 적기</summary>
    <div class="finance-form-grid">
      <div class="field"><label for="re-approval">사용승인일</label><input class="input" id="re-approval" name="approvalDate" type="date" value="${v('approvalDate')}"></div>
      <div class="field"><label for="re-movein">입주 가능일</label><input class="input" id="re-movein" name="moveIn" maxlength="60" value="${v('moveIn')}" placeholder="즉시 입주 가능"></div>
      <div class="field"><label for="re-source">출처</label><input class="input" id="re-source" name="source" maxlength="40" value="${v('source')}" placeholder="당근부동산, 네이버 등"></div>
      <div class="field"><label for="re-naver">네이버 확인 상태</label><select class="input" id="re-naver" name="naverStatus">${sel('naverStatus', RE_NAVER.map((s) => [s, s]), '미확인')}</select></div>
    </div>
    <div class="field"><label for="re-match">실거래 단지명 <small class="muted">(시세 비교가 안 맞을 때만)</small></label><input class="input" id="re-match" name="matchName" maxlength="80" value="${v('matchName')}" placeholder="국토부 자료에 나오는 이름, 예: 아테라더퍼스트"></div>
    <div class="field"><label for="re-memo">메모</label><textarea class="input" id="re-memo" name="memo" maxlength="1000" rows="3">${v('memo')}</textarea></div>
    </details>
    <div class="finance-form-actions"><button type="button" class="btn btn-ghost" data-re="edit-cancel">취소</button><button class="btn btn-primary" type="submit">${it ? '수정 저장' : '추가'}</button></div>
  </form>`;
}

const RE_ITEM_SORTS = [['new', '최근 담은 순'], ['price', '낮은 가격순'], ['area', '넓은 면적순']];
function viewReItems() {
  const newest = (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '');
  const sorter = {
    price: (a, b) => (num(a.deposit) || Infinity) - (num(b.deposit) || Infinity) || newest(a, b),
    area: (a, b) => num(b.area) - num(a.area) || newest(a, b),
  }[rePrefs.itemSort] || newest;
  const items = [...reItems()].sort((a, b) => sorter(a, b) || 0);
  const naverCls = (s) => ({ '네이버 확인': 'ok', '가격 다름': 'warn', '매물 없음': 'bad' }[s] || '');
  const rows = items.map((it) => {
    const link = reSafeLink(it.link);
    const isDeal = it.source === '국토부 실거래'; // 실제 매물이 아니라 실거래에서 담은 참고값
    const spec = [RE_TYPES[it.houseType] || '', num(it.area) ? `전용 ${it.area}㎡ (${rePy(it.area)}평)` : '', it.floor, it.moveIn].filter(Boolean);
    const place = [it.region, it.approvalDate ? `사용승인 ${fmtDate(it.approvalDate)}` : ''].filter(Boolean);
    const line = (list) => list.map((x) => `<span>${esc(x)}</span>`).join('');
    return `<article class="re-row ${reEditId === it.id ? 'editing' : ''}">
      <div class="re-row-main">
        <div class="re-row-price"><em>전세</em>${num(it.deposit) ? reMan(it.deposit) : '가격 미입력'}</div>
        <h3>${esc([it.name, it.dong].filter(Boolean).join(' '))}</h3>
        <p class="re-line">${line(spec)}</p>
        <p class="re-line muted">${line(place)}</p>
        ${it.memo ? `<details class="re-row-memo"><summary title="눌러서 펼치기·접기">${esc(it.memo)}</summary></details>` : ''}
        <div class="re-row-foot">${it.source ? `<span class="re-badge ${isDeal ? 'deal' : ''}">${isDeal ? '실거래 참고' : esc(it.source)}</span>` : ''}${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">매물 보기</a>` : ''}<a href="${esc(reNaverMapFor([it.region, it.name].filter(Boolean).join(' ')))}" target="_blank" rel="noopener noreferrer">네이버 지도</a></div>
      </div>
      <div class="re-row-side">
        <select class="re-naver ${naverCls(it.naverStatus)}" data-re-naver="${esc(it.id)}" aria-label="네이버 확인 상태">${RE_NAVER.map((s) => `<option ${((it.naverStatus || '미확인') === s) ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <div><button type="button" class="re-link-btn" data-re="edit" data-id="${esc(it.id)}" aria-label="${esc(it.name)} 수정">수정</button><button type="button" class="re-link-btn" data-re="delete" data-id="${esc(it.id)}" aria-label="${esc(it.name)} 삭제">삭제</button></div>
      </div>
    </article>`;
  }).join('');
  return `<div class="re-items-layout ${reEditId ? 'with-form' : ''}">
    <section class="re-panel">
      <div class="re-list-head">
        ${reTextOpts('item-sort', RE_ITEM_SORTS, rePrefs.itemSort, '정렬')}
        <div class="re-list-tools">
          <label class="re-link-btn re-file" title="CSV 첫 줄: 단지, 지역, 전세보증금(만원), 전용면적(㎡), 동, 층, 사용승인일, 입주 가능일, 출처, 매물 링크, 네이버 확인 상태">CSV 가져오기<input type="file" id="re-csv" accept=".csv,text/csv"></label>
          <button type="button" class="re-link-btn" data-re="export" ${items.length ? '' : 'disabled'}>CSV 내보내기</button>
          <button type="button" class="btn btn-primary re-add" data-re="add-new">매물 추가</button>
        </div>
      </div>
      ${rows || '<div class="re-empty">아직 관심 매물이 없어요.<br>‘매물 추가’를 누르거나 시세 검색에서 ☆를 눌러 담아 보세요.</div>'}
    </section>
    ${reEditId ? reItemForm() : ''}
  </div>`;
}

/** 시세 비교 화면용: 지역·유형·기간만 있는 짧은 조건 바 */
const reControls = () => reFilterBar(true);

function reStatusBox() {
  if (!/^\d{5}$/.test(rePrefs.lawd)) return '<div class="finance-empty">지역 코드 5자리를 넣어 주세요. (예: 서울 강남구 11680)</div>';
  if (reMarket.key !== reMarketKey()) return '<div class="finance-empty">실거래가를 불러오는 중…</div>';
  if (reMarket.error === 'no-key') {
    return `<div class="finance-empty re-notice"><b>국토부 API 인증키가 아직 연결되지 않았어요.</b><br>공공데이터포털에서 받은 키를 Vercel 프로젝트 환경변수 <code>DATA_GO_KR_KEY</code>에 넣고 다시 배포하면 여기에 실거래가가 나와요.</div>`;
  }
  if (reMarket.loading) return `<div class="finance-empty">국토부 실거래가를 불러오는 중… <span id="re-progress">${reMarket.done} / ${reMarket.total}</span></div>`;
  if (!rePrefs.types.length) return '<div class="finance-empty">유형을 하나 이상 골라 주세요.</div>';
  if (reMarket.failed && !reMarket.rows.length) return `<div class="finance-empty re-notice">실거래가를 불러오지 못했어요. ${esc(reMarket.error || '')}<br><button type="button" class="btn btn-ghost" data-re="refresh">다시 시도</button></div>`;
  return '';
}

function viewReMarket() {
  const status = reStatusBox();
  if (status) return reFilterBar() + status;
  const rows = reFilteredRows();
  const deposits = rows.map((r) => r.deposit);
  const groups = new Map();
  rows.forEach((r) => {
    const k = `${r.type}|${r.name}|${r.dong}|${Math.round(r.area)}`;
    if (!groups.has(k)) groups.set(k, { type: r.type, name: r.name, dong: r.dong, area: Math.round(r.area), list: [] });
    groups.get(k).list.push(r);
  });
  const table = [...groups.values()].map((g) => {
    const latest = g.list.reduce((a, b) => (b.date > a.date ? b : a));
    return { ...g, count: g.list.length, median: reMedian(g.list.map((r) => r.deposit)), min: Math.min(...g.list.map((r) => r.deposit)), max: Math.max(...g.list.map((r) => r.deposit)), latest };
  });
  const by = {
    count: [(a, b) => b.count - a.count || a.name.localeCompare(b.name), (a, b) => b.date.localeCompare(a.date)],
    price: [(a, b) => a.median - b.median, (a, b) => a.deposit - b.deposit || b.date.localeCompare(a.date)],
    recent: [(a, b) => b.latest.date.localeCompare(a.latest.date), (a, b) => b.date.localeCompare(a.date)],
    new: [(a, b) => (Number(b.latest.buildYear) || 0) - (Number(a.latest.buildYear) || 0) || b.count - a.count, (a, b) => (Number(b.buildYear) || 0) - (Number(a.buildYear) || 0) || b.date.localeCompare(a.date)],
  }[rePrefs.sort] || [];
  table.sort(by[0]);
  const shownTable = table.slice(0, 150);
  const recent = [...rows].sort(by[1]).slice(0, 100);
  const price = (r) => (r.monthly ? `${reMan(r.deposit)} / 월 ${r.monthly}만` : reMan(r.deposit));
  const sub = (r, year) => `<small class="re-sub">${[RE_TYPES[r.type], r.dong, year ? `${year}년` : ''].filter(Boolean).map(esc).join(' · ')}</small>`;
  const areaTh = '<th title="공급면적은 아파트만 전용 × 1.33으로 추정한 값이에요"><span class="re-hide-m">공급(추정) / </span>전용</th>';
  const isDeals = rePrefs.marketView === 'deals';
  const complexTable = () => `<table class="re-table"><thead><tr><th>단지</th>${areaTh}<th class="num">보증금 중간값</th><th class="num re-hide-m">범위</th><th class="num">거래</th><th class="num">최근 거래</th><th><span class="re-sr">담기</span></th></tr></thead><tbody>
      ${shownTable.map((g) => `<tr data-re-q="${esc(g.type === 'sh' ? reDongOf(g) : g.name)}" tabindex="0"><td>${reNameCell(g)}${sub(g, g.latest.buildYear)}</td><td class="re-area">${reArea(g.area, g.type)}</td><td class="num"><b class="re-money">${reMan(g.median)}</b></td><td class="num muted re-hide-m">${g.min === g.max ? '-' : `${reMan(g.min)} ~ ${reMan(g.max)}`}</td><td class="num">${g.count}건</td><td class="num">${price(g.latest)}<small class="re-sub">${esc(fmtDate(g.latest.date))}</small></td><td class="num">${reFavBtn(g, g.median, { buildYear: g.latest.buildYear, basis: `실거래 중간값(${g.count}건)` })}</td></tr>`).join('')}
      </tbody></table>`;
  const dealTable = () => `<table class="re-table"><thead><tr><th>단지</th>${areaTh}<th class="num">층</th><th class="num">보증금</th><th>구분</th><th class="num">계약일</th><th><span class="re-sr">담기</span></th></tr></thead><tbody>
      ${recent.map((r) => `<tr><td>${reNameCell(r)}${sub(r, r.buildYear)}</td><td class="re-area">${reArea(r.area, r.type)}</td><td class="num">${esc(r.floor || '-')}</td><td class="num"><b class="re-money">${price(r)}</b>${r.preDeposit && r.contractType === '갱신' ? `<small class="re-sub">종전 ${reMan(r.preDeposit)}</small>` : ''}</td><td>${esc(r.contractType || '-')}</td><td class="num">${esc(fmtDate(r.date))}</td><td class="num">${reFavBtn(r, r.deposit, { floor: r.floor, buildYear: r.buildYear, basis: `${fmtDate(r.date)} 거래` })}</td></tr>`).join('')}
      </tbody></table>`;
  const limit = isDeals ? (rows.length > 100 ? '100건만 표시' : '') : (table.length > 150 ? '150곳만 표시' : '');
  return `${reFilterBar()}
    <p class="re-sum"><span>거래 <b>${rows.length.toLocaleString('ko-KR')}건</b></span><span>보증금 중간값 <b>${rows.length ? reMan(reMedian(deposits)) : '-'}</b></span><span>평균 <b>${rows.length ? reMan(deposits.reduce((a, b) => a + b, 0) / rows.length) : '-'}</b></span><span class="muted">국토부 실거래 신고 기준${reMarket.failed ? ` · ${reMarket.failed}건 불러오기 실패` : ''}</span></p>
    ${reCalcPanel(rows.length ? reMedian(rows.filter((r) => !r.monthly).map((r) => r.deposit)) || reMedian(deposits) : 0)}
    ${rows.length ? `<section class="re-panel">
      <div class="re-list-head">
        <div class="re-seg" role="group" aria-label="보기 방식">${[['complex', `단지별 ${groups.size}`], ['deals', `거래별 ${rows.length.toLocaleString('ko-KR')}`]].map(([v, l]) => `<button type="button" class="${(isDeals ? 'deals' : 'complex') === v ? 'on' : ''}" aria-pressed="${(isDeals ? 'deals' : 'complex') === v}" data-re="market-view" data-v="${v}">${l}</button>`).join('')}</div>
        ${limit ? `<small class="muted">${limit}</small>` : ''}
        ${reTextOpts('pick-sort', RE_SORTS, rePrefs.sort, '정렬')}
      </div>
      <div class="re-table-scroll">${isDeals ? dealTable() : complexTable()}</div>
    </section>` : '<div class="re-empty">조건에 맞는 거래가 없어요. 조건을 넓혀 보세요.</div>'}`;
}

/** 관심 매물과 같은 단지·비슷한 면적(±3㎡)의 전세 실거래
    다가구는 건물 이름이 없어 '지역' 칸에 적은 동 이름 + 면적으로 비교 */
function reMatches(it) {
  if (it.houseType === 'sh') {
    const region = reNorm(it.region);
    const area = num(it.area);
    if (!region) return [];
    return reMarket.rows.filter((r) => r.type === 'sh' && !r.monthly && r.deposit && r.dong && region.includes(reNorm(r.dong.split(' ')[0])) && (!area || Math.abs(r.area - area) <= 3));
  }
  const key = reNorm(it.matchName || it.name);
  if (key.length < 2) return [];
  const area = num(it.area);
  return reMarket.rows.filter((r) => !r.monthly && r.deposit
    && (!it.houseType || r.type === it.houseType)
    && (!area || Math.abs(r.area - area) <= 3)
    && (() => { const n = reNorm(r.name); return n.length >= 2 && (n.includes(key) || key.includes(n)); })());
}

function viewReCompare() {
  const items = reItems();
  if (!items.length) return '<div class="finance-empty">관심 매물을 먼저 추가해 주세요.</div>';
  const status = reStatusBox();
  if (status) return reControls() + status;
  const rows = items.map((it) => {
    const m = reMatches(it);
    const med = reMedian(m.map((r) => r.deposit));
    const latest = m.length ? m.reduce((a, b) => (b.date > a.date ? b : a)) : null;
    const diff = med && num(it.deposit) ? (num(it.deposit) - med) / med * 100 : null;
    const verdict = diff === null ? '' : diff > 5 ? 'high' : diff < -5 ? 'low' : 'fair';
    const label = { high: '시세보다 높음', low: '시세보다 낮음', fair: '시세 수준' }[verdict] || (m.length ? '보증금 미입력' : '비교할 거래 없음');
    return `<article class="re-cmp ${verdict}">
      <div class="re-item-main"><strong>${esc(it.name)}</strong><span class="muted sm">${esc([RE_TYPES[it.houseType], num(it.area) ? `${it.area}㎡(${rePy(it.area)}평)` : '면적 미입력', it.region].filter(Boolean).join(' · '))}</span>
        ${m.length ? '' : it.houseType === 'sh' ? `<span class="muted sm">같은 동·비슷한 면적의 다가구 전세 거래가 없어요. <b>지역</b> 칸에 '효자동'처럼 동 이름이 들어 있는지 확인해 주세요.</span>` : `<span class="muted sm">국토부 자료에서 이름을 찾지 못했어요. 매물 수정에서 <b>실거래 단지명</b>을 적어 보세요.</span>`}</div>
      <div class="re-cmp-cell"><span>매물 보증금</span><b>${num(it.deposit) ? reMan(it.deposit) : '-'}</b></div>
      <div class="re-cmp-cell"><span>실거래 중간값</span><b>${med ? reMan(med) : '-'}</b><small>${m.length}건</small></div>
      <div class="re-cmp-cell"><span>최근 전세 거래</span><b>${latest ? reMan(latest.deposit) : '-'}</b><small>${latest ? esc(fmtDate(latest.date)) : ''}</small></div>
      <div class="re-verdict"><span>${label}${diff === null ? '' : ` <b>${diff > 0 ? '+' : ''}${diff.toFixed(1)}%</b>`}</span></div>
    </article>`;
  }).join('');
  return `${reControls()}<p class="muted sm re-cmp-note">${esc(reRegionName(rePrefs.lawd))} · 최근 ${rePrefs.months}개월 전세 실거래 중 같은 단지(다가구는 같은 동), 면적 ±3㎡인 거래와 비교해요. ±5% 안이면 시세 수준으로 봐요.</p><div class="re-panel">${rows}</div>`;
}

function afterRealestateRender() {
  if (!reUnlocked) { setTimeout(() => ($('#rl-pw') || $('#rl-new'))?.focus(), 0); return; }
  if (reNeedsMarket() && /^\d{5}$/.test(rePrefs.lawd) && reMarket.key !== reMarketKey()) loadReMarket();
}

/* ───────── 매물 저장 ───────── */
async function saveReItems(list, msg) {
  const settings = { ...state.settings, realestateItems: list };
  state.settings = settings;
  try {
    await store.saveSettings(settings);
    if (msg) toast(msg);
  } catch (err) { handleError(err); }
}
function reItemFromForm(fd) {
  const t = (k, max) => String(fd[k] ?? '').trim().slice(0, max);
  return {
    name: t('name', 80), houseType: RE_TYPES[fd.houseType] ? fd.houseType : 'apt', region: t('region', 40),
    deposit: reParseMan(fd.deposit) || 0, area: Math.max(0, Number(fd.area) || 0), dong: t('dong', 20), floor: t('floor', 30),
    approvalDate: /^\d{4}-\d{2}-\d{2}$/.test(fd.approvalDate || '') ? fd.approvalDate : '', moveIn: t('moveIn', 60), source: t('source', 40),
    link: reSafeLink(t('link', 500)), naverStatus: RE_NAVER.includes(fd.naverStatus) ? fd.naverStatus : '미확인', matchName: t('matchName', 80), memo: t('memo', 1000),
  };
}
async function submitReItem(form) {
  const data = reItemFromForm(Object.fromEntries(new FormData(form)));
  if (!data.name) { toast('단지·건물 이름을 입력해 주세요.', 'error'); return; }
  const list = reItems();
  const editing = reEditId && reEditId !== 'new' ? list.find((x) => x.id === reEditId) : null;
  const next = editing
    ? list.map((x) => (x.id === editing.id ? { ...x, ...data, updatedAt: new Date().toISOString() } : x))
    : [...list, { id: `re_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...data, createdAt: new Date().toISOString() }];
  reEditId = null;
  await saveReItems(next, editing ? '매물을 수정했어요.' : '관심 매물을 추가했어요.');
  render();
}

/* ───────── CSV ───────── */
function parseCsvText(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
async function importReCsv(file) {
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('euc-kr').decode(buf); }
  const rows = parseCsvText(text.replace(/^﻿/, ''));
  if (rows.length < 2) { toast('CSV에 매물 행이 없어요.', 'error'); return; }
  const hk = (s) => String(s).replace(/\s|\(.*?\)/g, '');
  const header = rows[0].map(hk);
  const idx = Object.fromEntries(RE_CSV_COLS.map(([k, label]) => [k, header.indexOf(hk(label))]));
  if (idx.name < 0) { toast('첫 줄에 "단지" 칸이 있어야 해요.', 'error'); return; }
  const typeOf = (label, name) => (Object.entries(RE_TYPES).find(([, l]) => l === String(label).trim()) || [])[0]
    || (/오피스텔/.test(name) ? 'offi' : /원룸|다가구/.test(`${label} ${name}`) ? 'sh' : /빌라|연립|다세대/.test(name) ? 'rh' : 'apt');
  const list = [...reItems()];
  let added = 0, updated = 0;
  rows.slice(1).forEach((r) => {
    const fd = Object.fromEntries(RE_CSV_COLS.map(([k]) => [k, idx[k] >= 0 ? r[idx[k]] ?? '' : '']));
    fd.deposit = String(fd.deposit).replace(/[^\d.]/g, '');
    fd.area = String(fd.area).replace(/[^\d.]/g, '');
    fd.houseType = typeOf(fd.houseType, fd.name);
    const data = reItemFromForm(fd);
    if (!data.name) return;
    const same = list.findIndex((x) => (data.link && x.link === data.link) || (x.name === data.name && num(x.deposit) === data.deposit && (x.dong || '') === data.dong && (x.floor || '') === data.floor));
    if (same >= 0) { list[same] = { ...list[same], ...data, updatedAt: new Date().toISOString() }; updated += 1; }
    else { list.push({ id: `re_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...data, createdAt: new Date().toISOString() }); added += 1; }
  });
  await saveReItems(list, `CSV에서 ${added}건 추가${updated ? `, ${updated}건 갱신` : ''}했어요.`);
  render();
}
function exportReCsv() {
  const rows = [RE_CSV_COLS.map(([, l]) => l), ...reItems().map((it) => RE_CSV_COLS.map(([k]) => (k === 'houseType' ? RE_TYPES[it.houseType] || '' : it[k] ?? '')))];
  download(`부동산 관심 매물 ${todayStr()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
}

function bindRealestateEvents() {
  document.addEventListener('submit', (e) => {
    const id = e.target.id;
    if (id === 're-lock-form' || id === 're-lock-setup') { e.preventDefault(); submitRealestateLock(e.target); }
    else if (id === 're-item-form') { e.preventDefault(); submitReItem(e.target); }
  });
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#/realestate')) { reUnlocked = false; reLockMode = 'unlock'; reEditId = null; }
  });
  document.addEventListener('click', async (e) => {
    // 조건 패널 밖을 누르면 패널 닫기
    // (다른 버튼을 누른 거면 패널을 닫고 그 버튼 동작도 이어서 함)
    if (rePop && state.route.view === 'realestate' && !e.target.closest?.('.re-pop, [data-re="pop"]')) {
      rePop = null;
      if (!e.target.closest?.('[data-re], [data-re-q]')) { reRender(); return; }
    }
    const tr = e.target.closest?.('[data-re-q]');
    if (tr && state.route.view === 'realestate' && !e.target.closest('a, button')) { rePrefs.q = tr.dataset.reQ; saveRePrefs(); render(); return; }
    const btn = e.target.closest?.('[data-re]');
    if (!btn) return;
    const act = btn.dataset.re;
    if (act === 'section') { reSection = btn.dataset.section; render(); }
    else if (act === 'lock-now' || act === 'lock-change') { reUnlocked = false; reLockMode = act === 'lock-change' ? 'change' : 'unlock'; render(); }
    else if (act === 'lock-cancel') { reUnlocked = true; reLockMode = 'unlock'; render(); }
    else if (act === 'lock-forgot') forgotRealestateLock();
    else if (act === 'edit') { reEditId = btn.dataset.id; render(); $('#re-name')?.focus(); }
    else if (act === 'add-new') { reEditId = 'new'; render(); $('#re-name')?.focus(); }
    else if (act === 'item-sort') { rePrefs.itemSort = btn.dataset.v; saveRePrefs(); render(); }
    else if (act === 'market-view') { rePrefs.marketView = btn.dataset.v; saveRePrefs(); render(); }
    else if (act === 'edit-cancel') { reEditId = null; render(); }
    else if (act === 'export') exportReCsv();
    else if (act === 'refresh') loadReMarket(true);
    else if (act === 'link-edit') editReLink(btn.dataset.key, btn.dataset.name);
    else if (act === 'fav-add') addReFav(btn.dataset.fav);
    // ── 조건 바 ──
    else if (act === 'pop') { rePop = rePop === btn.dataset.pop ? null : btn.dataset.pop; reRender(); }
    else if (act === 'pick-region') { rePrefs.lawd = btn.dataset.v; rePrefs.dongs = []; rePop = null; saveRePrefs(); reRender(); }
    else if (act === 'pick-deal') { rePrefs.jeonseOnly = btn.dataset.v === '1'; rePop = null; saveRePrefs(); reRender(); }
    else if (act === 'pick-type') {
      const t = btn.dataset.v, all = Object.keys(RE_TYPES), cur = rePrefs.types || [];
      if (t === 'all') rePrefs.types = cur.length === all.length ? [] : [...all];
      else rePrefs.types = all.filter((k) => (k === t ? !cur.includes(k) : cur.includes(k)));
      saveRePrefs(); reRender();
    } else if (act === 'pick-age') { rePrefs.yearMin = btn.dataset.v === '' ? '' : String(reThisYear() - Number(btn.dataset.v)); rePop = null; saveRePrefs(); reRender(); }
    else if (act === 'pick-months') { rePrefs.months = Number(btn.dataset.v) || 6; rePop = null; saveRePrefs(); reRender(); }
    else if (act === 'pick-sort') { rePrefs.sort = btn.dataset.v; rePop = null; saveRePrefs(); reRender(); }
    else if (act === 'sl-reset') {
      if (btn.dataset.v === 'dep') { rePrefs.depMin = ''; rePrefs.depMax = ''; } else { rePrefs.areaMin = ''; rePrefs.areaMax = ''; }
      saveRePrefs(); reRender();
    }
    else if (act === 'dep-preset') {
      const p = RE_DEP_PRESETS[Number(btn.dataset.i)];
      const on = p && String(rePrefs.depMin) === String(p[1]) && String(rePrefs.depMax) === String(p[2]);
      rePrefs.depMin = on ? '' : String(p[1]); rePrefs.depMax = on ? '' : String(p[2]);
      saveRePrefs(); reRender();
    } else if (act === 'area-unit') { rePrefs.areaUnit = btn.dataset.unit === 'py' ? 'py' : 'm2'; saveRePrefs(); reRender(); }
    else if (act === 'area-preset') {
      const p = RE_AREA_PRESETS[Number(btn.dataset.i)];
      const on = p && String(rePrefs.areaMin) === String(p[1]) && String(rePrefs.areaMax) === String(p[2]);
      rePrefs.areaMin = on ? '' : String(p[1]); rePrefs.areaMax = on ? '' : String(p[2]);
      saveRePrefs(); reRender();
    } else if (act === 'dong') {
      const d = btn.dataset.dong, cur = rePrefs.dongs || [];
      rePrefs.dongs = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d];
      reDongOpen = true; saveRePrefs(); reRender();
    } else if (act === 'dong-clear') { rePrefs.dongs = []; saveRePrefs(); reRender(); }
    else if (act === 'filter-reset') {
      Object.assign(rePrefs, { q: '', depMin: '', depMax: '', areaMin: '', areaMax: '', yearMin: '', dongs: [] });
      rePop = null;
      saveRePrefs(); reRender();
    }
    else if (act === 'delete') {
      const it = reItems().find((x) => x.id === btn.dataset.id);
      if (!it || !(await confirmDialog('이 매물을 삭제할까요?', `${it.name} 매물이 목록에서 지워집니다.`))) return;
      if (reEditId === it.id) reEditId = null;
      await saveReItems(reItems().filter((x) => x.id !== it.id), '삭제했어요.');
      render();
    }
  });
  document.addEventListener('keydown', (e) => {
    const tr = e.target.closest?.('[data-re-q]');
    if (tr && e.key === 'Enter' && e.target === tr) tr.click();
    if (e.key === 'Escape' && rePop && state.route.view === 'realestate') { rePop = null; reRender(); }
  });
  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset?.reNaver) {
      await saveReItems(reItems().map((x) => (x.id === el.dataset.reNaver ? { ...x, naverStatus: el.value } : x)));
      render();
    } else if (el.id === 're-csv' && el.files?.[0]) {
      const f = el.files[0];
      el.value = '';
      importReCsv(f).catch(handleError);
    } else if (el.id === 're-lawd') {
      rePrefs.dongs = [];
      if (el.value !== 'custom') { rePrefs.lawd = el.value; saveRePrefs(); }
      else rePrefs.lawd = '';
      render();
    } else if (el.id === 're-lawd-custom') {
      if (/^\d{5}$/.test(el.value.trim())) { rePrefs.lawd = el.value.trim(); saveRePrefs(); render(); }
      else toast('법정동 코드 앞 5자리 숫자를 넣어 주세요.', 'error');
    } else if (el.dataset?.reType) {
      const t = el.dataset.reType;
      rePrefs.types = el.checked ? [...new Set([...rePrefs.types, t])] : rePrefs.types.filter((x) => x !== t);
      rePrefs.types = Object.keys(RE_TYPES).filter((k) => rePrefs.types.includes(k));
      saveRePrefs(); render();
    } else if (el.id === 're-months') { rePrefs.months = Number(el.value) || 6; saveRePrefs(); render(); }
    else if (el.id === 're-sort') { rePrefs.sort = el.value; saveRePrefs(); render(); }
    else if (el.dataset?.reCalc) {
      const k = el.dataset.reCalc;
      const pct = k === 'loan' && el.value.replace(/\s/g, '').match(/^(\d+(?:\.\d+)?)%$/);
      if (pct) { rePrefs.calc = { ...reCalc(), loan: `${Math.min(100, Number(pct[1]))}%` }; saveRePrefs(); render(); return; }
      if (el.dataset.reMoney !== undefined) {
        const m = reParseMan(el.value);
        if (m === null) { toast('금액을 읽지 못했어요. 예: 1억 6400만, 16400만, 164000000', 'error'); render(); return; }
        rePrefs.calc = { ...reCalc(), [k]: m === '' ? '' : String(m) };
        saveRePrefs(); render(); return;
      }
      rePrefs.calc = { ...reCalc(), [k]: el.type === 'checkbox' ? el.checked : (el.value === '' ? '' : String(Math.max(0, Number(el.value) || 0))) };
      saveRePrefs(); render();
    } else if (el.dataset?.reArea) {
      const x = el.value === '' ? '' : Math.max(0, Number(el.value) || 0);
      rePrefs[el.dataset.reArea] = x === '' ? '' : String(rePrefs.areaUnit === 'py' ? reM2(x) : x);
      saveRePrefs(); render();
    } else if (el.dataset?.reSl) {
      const kind = el.dataset.reSl, steps = kind === 'dep' ? RE_DEP_SL : RE_AREA_SL;
      const [lo, hi] = el.closest('.re-sl').querySelectorAll('input[type=range]');
      const [kMin, kMax] = kind === 'dep' ? ['depMin', 'depMax'] : ['areaMin', 'areaMax'];
      rePrefs[kMin] = reSlVal(steps, Math.min(Number(lo.value), Number(hi.value)));
      rePrefs[kMax] = reSlVal(steps, Math.max(Number(lo.value), Number(hi.value)));
      saveRePrefs(); reRender();
    } else if (el.dataset?.reNum) { rePrefs[el.dataset.reNum] = el.value === '' ? '' : String(Math.max(0, Number(el.value) || 0)); saveRePrefs(); render(); }
    else if (el.id === 're-jeonse') { rePrefs.jeonseOnly = el.checked; saveRePrefs(); render(); }
  });
  document.addEventListener('toggle', (e) => {
    if (e.target.classList?.contains('re-dongs')) reDongOpen = e.target.open;
    else if (e.target.classList?.contains('re-calc') && e.target.isConnected && rePrefs.calcOpen !== e.target.open) { rePrefs.calcOpen = e.target.open; saveRePrefs(); }
  }, true);
  let qTimer = null;
  document.addEventListener('input', (e) => {
    if (e.target.dataset?.reSl) { reSliderLive(e.target); return; }
    if (e.target.id !== 're-q') return;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      rePrefs.q = e.target.value;
      saveRePrefs();
      const pos = e.target.selectionStart;
      render();
      const q = $('#re-q');
      if (q) { q.focus(); q.setSelectionRange(pos, pos); }
    }, 250);
  });
}

/* ───────────────────────── 사이드바 메뉴 순서 바꾸기 (드래그) ─────────────────────────
   묶음(개요·이력 카테고리·도구) 안에서만 이동. 순서는 settings.navOrder = { main: [...], cats: [...], tools: [...] }.
   마우스: 누른 채 끌기 / 터치: 길게 누른 뒤 끌기 */
const navKey = (a) => (a.dataset.cat ? `c:${a.dataset.cat}` : a.dataset.view);
let navDrag = null;
function applyNavOrder() {
  if (navDrag?.active) return;
  const order = state.settings.navOrder || {};
  $$('[data-nav-group]').forEach((g) => {
    const keys = Array.isArray(order[g.dataset.navGroup]) ? order[g.dataset.navGroup] : null;
    if (!keys) return;
    const items = $$(':scope > .nav-item', g);
    const pos = (a) => { const i = keys.indexOf(navKey(a)); return i < 0 ? keys.length + items.indexOf(a) : i; };
    items.slice().sort((a, b) => pos(a) - pos(b)).forEach((a) => g.appendChild(a));
  });
}
async function saveNavOrder(group) {
  const g = $(`[data-nav-group="${group}"]`);
  if (!g) return;
  const navOrder = { ...(state.settings.navOrder || {}), [group]: $$(':scope > .nav-item', g).map(navKey) };
  state.settings = { ...state.settings, navOrder };
  try { await store.saveSettings({ ...state.settings }); } catch (err) { handleError(err); }
}
function bindNavSort() {
  const nav = $('.nav');
  if (!nav) return;
  const start = (d) => {
    d.active = true;
    d.item.classList.add('nav-dragging');
    document.body.classList.add('nav-sorting');
    try { d.item.setPointerCapture(d.pid); } catch {}
    navigator.vibrate?.(15);
  };
  const end = (cancel) => {
    const d = navDrag;
    navDrag = null;
    if (!d) return;
    clearTimeout(d.timer);
    if (!d.active) return;
    d.item.classList.remove('nav-dragging');
    document.body.classList.remove('nav-sorting');
    // 드래그 직후 링크 클릭(화면 이동) 막기
    const block = (e) => { e.preventDefault(); e.stopPropagation(); };
    d.item.addEventListener('click', block, { capture: true, once: true });
    setTimeout(() => d.item.removeEventListener('click', block, { capture: true }), 400);
    if (cancel) { d.items.forEach((a) => d.group.appendChild(a)); return; }
    if (d.order !==$$(':scope > .nav-item', d.group).map(navKey).join('|')) saveNavOrder(d.group.dataset.navGroup);
  };
  nav.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const item = e.target.closest('.nav-item');
    const group = item?.parentElement;
    if (!item || !group?.dataset.navGroup) return;
    const d = { item, group, pid: e.pointerId, x: e.clientX, y: e.clientY, active: false, touch: e.pointerType !== 'mouse', items: $$(':scope > .nav-item', group) };
    d.order = d.items.map(navKey).join('|');
    if (d.touch) d.timer = setTimeout(() => { if (navDrag === d) start(d); }, 380);
    navDrag = d;
  });
  nav.addEventListener('pointermove', (e) => {
    const d = navDrag;
    if (!d || e.pointerId !== d.pid) return;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (!d.active) {
      if (d.touch) { if (moved > 10) { clearTimeout(d.timer); navDrag = null; } return; } // 길게 누르기 전에 움직이면 스크롤
      if (moved < 6) return;
      start(d);
    }
    e.preventDefault();
    const siblings = $$(':scope > .nav-item', d.group).filter((a) => a !== d.item);
    const before = siblings.find((a) => { const r = a.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (before) { if (d.item.nextElementSibling !== before) d.group.insertBefore(d.item, before); }
    else if (d.group.lastElementChild !== d.item) d.group.appendChild(d.item);
    // 목록 끝에서 자동 스크롤
    const nr = nav.getBoundingClientRect();
    if (e.clientY < nr.top + 30) nav.scrollTop -= 8;
    else if (e.clientY > nr.bottom - 30) nav.scrollTop += 8;
  });
  nav.addEventListener('pointerup', () => end(false));
  nav.addEventListener('pointercancel', () => end(true));
  nav.addEventListener('dragstart', (e) => { if (e.target.closest?.('.nav-item')) e.preventDefault(); });
  nav.addEventListener('contextmenu', (e) => { if (navDrag) e.preventDefault(); });
  // 터치로 끄는 중에는 화면 스크롤을 막음
  document.addEventListener('touchmove', (e) => { if (navDrag?.active) e.preventDefault(); }, { passive: false });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && navDrag?.active) end(true); });
}

/* ───────────────────────── 내 웹앱 (외부 링크) ───────────────────────── */
const APPS_KEY = 'careernote.apps';
/* Vercel로 배포된 내 웹앱 기본 목록 (MY.WEB 북마크 기준). 처음 한 번만 합쳐 넣고, 이후 삭제는 유지됩니다. */
const APPS_SEEDED_KEY = 'careernote.apps.seeded1';
const DEFAULT_APPS = [
  { name: 'EduBudget · 연구회 운영비 관리', url: 'https://edubudget-sand.vercel.app/' },
  { name: '킨볼 대회 스코어보드', url: 'https://kinball-scoreboard.vercel.app/' },
  { name: 'dayflow', url: 'https://dayflow-abc-b5c7.vercel.app/' },
  { name: '전담시간표(영어,즐생,도덕)', url: 'https://noam-timetable.vercel.app/' },
  { name: '강원교총 2030청년위원회', url: 'https://gangwon2030.vercel.app/' },
  { name: '지금 뜨는 경제·정치 영상', url: 'https://h-abc-b5c7.vercel.app/' },
  { name: '문장 마스터 PRO', url: 'https://sentence-master-eight.vercel.app/' },
  { name: '제31회 강원초등교원체육대회 선수단 관리', url: 'https://gangeung-pe.vercel.app/' },
  { name: '교원 승진 계산기', url: 'https://promotion-score.vercel.app/' },
];
function loadApps() {
  let list = [];
  try { const a = JSON.parse(localStorage.getItem(APPS_KEY)); list = Array.isArray(a) ? a : []; } catch { list = []; }
  try {
    if (!localStorage.getItem(APPS_SEEDED_KEY)) {
      const have = new Set(list.map((x) => String(x.url).replace(/\/$/, '')));
      DEFAULT_APPS.forEach((d) => { if (!have.has(d.url.replace(/\/$/, ''))) list.push({ ...d }); });
      localStorage.setItem(APPS_KEY, JSON.stringify(list));
      localStorage.setItem(APPS_SEEDED_KEY, '1');
    }
  } catch { /* ignore */ }
  return list;
}
function saveApps(list) {
  try { localStorage.setItem(APPS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}
function viewApps() {
  const apps = loadApps();
  const cards = apps.length
    ? apps.map((a, i) => `
      <div class="card" style="display:flex;align-items:center;gap:12px;justify-content:space-between">
        <a class="app-link" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">
          <span class="app-text"><strong class="app-name">${esc(a.name)}</strong><span class="app-url">${esc(a.url)}</span></span>
        </a>
        <a class="btn btn-primary" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">열기 ↗</a>
        <button class="btn btn-ghost" data-action="delete-app" data-idx="${i}" aria-label="삭제">🗑</button>
      </div>`).join('')
    : '<p class="muted">아직 등록된 웹앱이 없어요. 아래에서 추가해 보세요.</p>';
  return `
  <header class="page-head">
    <div class="ph-icon">🔗</div>
    <div class="ph-text"><h1>내 웹앱</h1><p>다른 웹앱으로 바로 이동할 수 있는 링크 모음입니다.</p></div>
  </header>
  <div class="stack">${cards}</div>
  <form class="card" id="app-form" autocomplete="off" style="margin-top:16px">
    <h2>➕ 웹앱 추가</h2>
    <div class="form-grid">
      <div class="field"><label for="app-name">이름</label><input class="input" id="app-name" name="name" required placeholder="출결 관리"></div>
      <div class="field"><label for="app-url">주소 (URL)</label><input class="input" id="app-url" name="url" type="url" required placeholder="https://..."></div>
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">추가</button></div>
  </form>`;
}

function render() {
  if (!state.user) return;
  const { view, cat } = state.route;
  $$('.nav-item').forEach((a) => {
    const active = a.dataset.view === view && (view !== 'category' || a.dataset.cat === cat);
    a.classList.toggle('active', active);
  });
  $('#page-title').textContent = view === 'category' ? (cat === 'dailylog' ? GROWTH_PAGE.name : CATEGORY_MAP[cat].name) : PAGE_TITLES[view];

  const v = $('#view');
  if (!state.loaded) { v.innerHTML = skeleton(); return; }
  const html = {
    dashboard: viewDashboard,
    today: viewToday,
    matrix: viewMatrix,
    thinking: viewThinking,
    news: viewNews,
    timeline: viewTimeline,
    challenges: viewChallenges,
    category: () => viewCategory(cat),
    finance: viewFinance,
    realestate: viewRealestate,
    resume: viewResume,
    settings: viewSettings,
    apps: viewApps,
  }[view]();
  v.innerHTML = `<div class="view-inner">${html}</div>`;
  if (view === 'dashboard') runCountUps();
  if (view === 'today') maybeLoadCalendar();
  if (view === 'thinking') afterThinkingRender();
  if (view === 'news') loadNews();
  if (view === 'realestate') afterRealestateRender();
  if (view === 'finance' && !financeUnlocked) setTimeout(() => (document.getElementById("fl-pw") || document.getElementById("fl-new"))?.focus(), 0);
}

const skeleton = () =>
  `<div class="view-inner"><div class="skel skel-hero"></div><div class="stats">${'<div class="skel skel-card"></div>'.repeat(4)}</div><div class="skel skel-block"></div></div>`;

/* ───────────────────────── 사이드바 ───────────────────────── */
function renderNavCats() {
  $('#nav-cats').innerHTML = CATEGORIES.filter((c) => !['dailylog', 'health', 'hospital', 'reservation'].includes(c.id)).map(
    (c) => `<a href="#/c/${c.id}" class="nav-item" data-view="category" data-cat="${c.id}" style="--c:${c.color}">
      <span class="ni-icon">${c.icon}</span><span class="ni-text">${c.name}</span><span class="ni-count" data-count="${c.id}">0</span></a>`
  ).join('');
}

function renderCounts() {
  CATEGORIES.forEach((c) => {
    const el = $(`[data-count="${c.id}"]`);
    if (el) el.textContent = state.records.filter((r) => r.category === c.id).length;
  });
  const growthEl = $('[data-count="growth"]');
  if (growthEl) growthEl.textContent = state.records.filter((r) => r.category === 'dailylog' || r.category === 'health').length;
  const n = expiringList().length;
  const badge = $('#nav-alert');
  badge.textContent = n;
  badge.hidden = !n;
}

function renderUser() {
  const u = state.user;
  if (!u) return;
  const name = state.settings.name || u.name || '사용자';
  $('#user-box').innerHTML = `
    <div class="ub-profile" data-action="edit-nickname" title="클릭하여 닉네임 변경">
      ${avatar(u, name)}
      <div class="ub-text"><strong>${esc(name)}</strong><span>${esc(u.email)}</span></div>
    </div>
    <button class="icon-btn" data-action="logout" title="로그아웃" aria-label="로그아웃">⏻</button>`;
}

const avatar = (u, name, cls = 'avatar') =>
  u.photo
    ? `<img class="${cls}" src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="${cls}">${esc((name || '?').slice(0, 1))}</span>`;

/* ───────────────────────── 공통 헬퍼 ───────────────────────── */
const sortKey = (r) => primaryDate(r) || '';

function searchText(r) {
  return [
    CATEGORY_MAP[r.category]?.name,
    ...Object.entries(r)
      .filter(([k]) => !['id', 'createdAt', 'updatedAt', 'category'].includes(k))
      .map(([, v]) => (Array.isArray(v) ? v.join(' ') : typeof v === 'string' || typeof v === 'number' ? v : '')),
  ].join(' ').toLowerCase();
}

function applyFilters(list) {
  const q = state.search.trim().toLowerCase();
  return list
    .filter((r) => {
      if (state.filterYear) {
        const y = Number(state.filterYear);
        // 연수는 이수 연도 기준 (대시보드 연간 목표와 같은 기준)
        if (r.category === 'training') { if (trainingYear(r) !== y) return false; }
        else {
          const span = yearSpan(r);
          if (!span || y < span[0] || y > span[1]) return false;
        }
      }
      if (state.filterCat && r.category !== state.filterCat) return false;
      if (state.filterTag && !(r.tags || []).includes(state.filterTag)) return false;
      if (state.trainingFilterCat && r.category === 'training') {
        const itemCat = r.trainingCategory || '학교 관련';
        if (itemCat !== state.trainingFilterCat) return false;
      }
      if (q && !searchText(r).includes(q)) return false;
      return true;
    })
    .sort((a, b) => (state.sort === 'asc' ? sortKey(a).localeCompare(sortKey(b)) : sortKey(b).localeCompare(sortKey(a))));
}

function detailText(r, c) {
  return (c.detailKeys || []).map((k) => fmtValue(getField(c, k), r[k])).filter(Boolean).join(' · ');
}

function expiringList() {
  const days = Number(state.settings.alertDays) || 90;
  return state.records
    .filter((r) => r.expiryDate)
    .map((r) => ({ r, d: daysUntil(r.expiryDate) }))
    .filter((x) => x.d <= days)
    .sort((a, b) => a.d - b.d);
}

function expiryBadge(r) {
  if (!r.expiryDate) return '';
  const d = daysUntil(r.expiryDate);
  const days = Number(state.settings.alertDays) || 90;
  if (d < 0) return `<span class="badge badge-danger">만료됨</span>`;
  if (d <= days) return `<span class="badge badge-warn">${d === 0 ? 'D-Day' : `D-${d}`}</span>`;
  return `<span class="badge badge-muted">~${fmtDate(r.expiryDate)}</span>`;
}

function visitBadge(r) {
  if (r.category === 'reservation') {
    if (r.status === '예약 완료') return `<span class="badge badge-muted">✅ 예약 완료${r.bookedDate ? ' ' + fmtDate(r.bookedDate) : ''}${r.bookedTime ? ' ' + esc(r.bookedTime) : ''}</span>`;
    const d = daysUntil(r.date);
    if (d < 0) return `<span class="badge badge-danger">예약 필요 · ${-d}일 지남</span>`;
    return `<span class="badge badge-visit">예약 필요 · ${d === 0 ? '오늘' : `D-${d}`}</span>`;
  }
  if (r.category !== 'hospital' || !r.nextVisit) return '';
  const d = daysUntil(r.nextVisit);
  if (d < 0) return '';
  return `<span class="badge badge-visit">🗓 다음 예약 ${d === 0 ? 'D-Day' : `D-${d}`} · ${fmtDate(r.nextVisit)}${r.nextTime ? ' ' + esc(r.nextTime) : ''}</span>`;
}

function upcomingVisits() {
  const visits = state.records
    .filter((r) => r.category === 'hospital' && r.nextVisit && daysUntil(r.nextVisit) >= 0)
    .map((r) => ({ r, d: daysUntil(r.nextVisit), sub: `${fmtDate(r.nextVisit)}${r.nextTime ? ' ' + r.nextTime : ''}${r.department ? ' · ' + r.department : ''}` }));
  const needed = state.records
    .filter((r) => r.category === 'reservation' && r.status !== '예약 완료' && r.date)
    .map((r) => ({ r, d: daysUntil(r.date), sub: `예약 필요 · ${fmtDate(r.date)}${r.reason ? ' · ' + r.reason : ''}` }));
  return [...visits, ...needed].sort((a, b) => a.d - b.d);
}

/** 예약 확정: '예약 완료'로 표시한 예약 + 아직 지나지 않은 다음 예약일이 있는 병원 기록 */
function confirmedAppointments() {
  return state.records.filter((r) =>
    (r.category === 'reservation' && r.status === '예약 완료')
    || (r.category === 'hospital' && r.nextVisit && daysUntil(r.nextVisit) >= 0));
}
const appointmentDateOf = (r) => (r.category === 'reservation' ? r.bookedDate : r.nextVisit) || '';
/** 다가오는 예약을 가까운 순으로, 날짜가 없거나 지난 예약은 뒤에 (최근 순) */
function sortConfirmed(list) {
  const today = todayStr();
  const upcoming = (r) => appointmentDateOf(r) && appointmentDateOf(r) >= today;
  const up = list.filter(upcoming).sort((a, b) => appointmentDateOf(a).localeCompare(appointmentDateOf(b)));
  const rest = list.filter((r) => !upcoming(r)).sort((a, b) => appointmentDateOf(b).localeCompare(appointmentDateOf(a)));
  return [...up, ...rest];
}

const catPill = (c) => `<span class="cat-pill" style="--c:${c.color}">${c.icon} ${c.name}</span>`;

/* ───────────────────────── 대시보드 ───────────────────────── */
/* ───────────────────────── 오늘 수업 (전담시간표 연동, 읽기 전용) ───────────────────────── */
const TIMETABLE_URL = 'https://noam-timetable.vercel.app/';
async function loadTimetable() {
  state.timetable = undefined; // undefined: 불러오는 중, null: 없음/실패
  try { state.timetable = (await store.getTimetable?.()) || null; } catch (e) { console.warn('시간표 불러오기 실패', e); state.timetable = null; }
  if (state.route.view === 'today' && !todayTyping()) render();
}
function todayClasses(ds) {
  const t = state.timetable;
  if (!t) return null;
  const dow = new Date(`${ds}T00:00:00`).getDay(); // 0=일
  if (dow === 0 || dow === 6) return { ds, off: '주말' };
  const holiday = String(t.holidays || '').split('\n').map((l) => l.trim()).find((l) => l.startsWith(ds));
  const ov = t.manualOverrides?.[ds];
  if (holiday && !ov?.slots) return { ds, off: holiday.split(':').slice(1).join(':').trim() || '휴일' };
  if (t.classStartDate && ds < t.classStartDate) return { ds, off: '수업 시작 전' };
  if (t.endDate && ds > t.endDate) return { ds, off: '학기 종료' };
  let slots;
  if (ov?.slots) {
    slots = ov.slots.filter((s) => s.text).map((s) => ({ period: s.period, text: s.text, cancelled: !!s.isStrike }));
  } else {
    slots = (t.baseGrid || {});
    slots = Object.keys(slots).map((r) => ({ period: Number(r) + 1, text: (slots[r] || [])[dow - 1] || '' })).filter((s) => s.text.trim());
  }
  return { ds, slots, note: ov?.note || '' };
}
function timetableCard(ds = todayStr()) {
  const link = `<a class="link sm" href="${TIMETABLE_URL}?date=${ds}#${ds}" target="_blank" rel="noopener noreferrer">시간표 열기 ↗</a>`;
  const tc = state.timetable === undefined ? undefined : todayClasses(ds);
  let body;
  if (tc === undefined) body = '<p class="muted sm">시간표를 불러오는 중…</p>';
  else if (tc === null) body = '<p class="muted sm">시간표를 불러오지 못했어요. (데모 모드이거나 읽기 권한이 없을 수 있어요)</p>';
  else if (tc.off) body = `<p class="muted">수업이 없어요 · ${esc(tc.off)}</p>`;
  else if (!tc.slots.length) body = '<p class="muted">배정된 수업이 없어요.</p>';
  else body = `<ul class="stack" style="list-style:none;padding:0;margin:0">${tc.slots.map((s) => `
    <li style="display:flex;gap:10px;${s.cancelled ? 'text-decoration:line-through;opacity:.5' : ''}"><b>${s.period}교시</b><span>${esc(s.text)}${s.cancelled ? ' (결강)' : ''}</span></li>`).join('')}</ul>
    ${tc.note ? `<p class="muted sm">📝 ${esc(tc.note)}</p>` : ''}`;
  return `<section class="card td-panel"><header class="card-head"><h2>${ds === todayStr() ? '오늘' : dateLabel(ds)} 수업</h2>${link}</header>${body}</section>`;
}

function viewDashboard() {
  const R = state.records;
  const s = state.settings;
  const name = s.name || state.user.name;
  const months = careerMonths(R.filter((r) => r.category === 'career'));
  const tr = R.filter((r) => r.category === 'training');
  const gy = state.goalYear;
  const trY = tr.filter((r) => trainingYear(r) === gy);
  const hours = sumBy(trY, 'hours');
  const credits = sumBy(trY, 'credits');
  const goal = Number(s.trainingGoal) || 0;
  const pct = goal ? Math.min(100, Math.round((hours / goal) * 100)) : 0;
  const C = 2 * Math.PI * 52;
  const thisYearHours = sumBy(tr.filter((r) => trainingYear(r) === THIS_YEAR), 'hours');
  const years = [4, 3, 2, 1, 0].map((i) => gy - i);
  const yh = years.map((y) => sumBy(tr.filter((r) => trainingYear(r) === y), 'hours'));
  const maxH = Math.max(goal, ...yh, 1);
  const exp = expiringList();
  const visits = upcomingVisits();
  const recent = [...R].sort((a, b) => tsOf(b.updatedAt) - tsOf(a.updatedAt)).slice(0, 6);
  const thisYearCount = R.filter((r) => yearOf(r) === THIS_YEAR).length;
  const awards = R.filter((r) => r.category === 'award').length;

  const stat = (icon, label, value, unit, color, countUp = true) => `
    <article class="stat-card" style="--c:${color}">
      <span class="stat-icon">${icon}</span>
      <p class="stat-label">${label}</p>
      <p class="stat-value">${countUp ? `<span data-countup="${value}">0</span>` : esc(value)}<small>${unit}</small></p>
    </article>`;

  return `
  <section class="hero">
    <div class="hero-text">
      <p class="eyebrow">${todayKorean()}</p>
      <h1>안녕하세요, <span class="grad-text">${esc(name ? `${name} ` : '')}선생님</span> 👋</h1>
      <p class="hero-sub">지금까지 <b>${R.length}건</b>의 이력을 기록했어요. 올해 새로 쌓은 이력은 <b>${thisYearCount}건</b>입니다.</p>
    </div>
    <button class="btn btn-primary btn-lg" data-action="add">＋ 새 이력 기록</button>
  </section>

  <section class="stats">
    ${stat('📁', '전체 이력', R.length, '건', '#a78bfa')}
    ${stat('💼', '총 경력', fmtMonths(months), '', '#60a5fa', false)}
    ${stat('📚', `${THIS_YEAR}년 연수`, Math.round(thisYearHours * 10) / 10, '시간', '#34d399')}
    ${stat('🏆', '수상', awards, '건', '#fbbf24')}
  </section>

  <section class="dash-grid">
    <article class="card goal-card">
      <header class="card-head">
        <h2>🎯 연간 연수 목표</h2>
        <div class="year-switch">
          <button class="icon-btn sm" data-action="goal-prev" aria-label="이전 연도">‹</button>
          <span>${gy}</span>
          <button class="icon-btn sm" data-action="goal-next" aria-label="다음 연도">›</button>
        </div>
      </header>
      <div class="goal-body">
        <div class="ring">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#8b5cf6"/><stop offset="100%" stop-color="#22d3ee"/></linearGradient></defs>
            <circle class="ring-bg" cx="60" cy="60" r="52"/>
            <circle class="ring-fg" cx="60" cy="60" r="52" style="--len:${C};--off:${C * (1 - pct / 100)}"/>
          </svg>
          <div class="ring-label"><strong>${pct}%</strong><span>${fmtNum(hours)} / ${fmtNum(goal)}시간</span></div>
        </div>
        <ul class="goal-stats">
          <li><span>이수 시간</span><b>${fmtNum(hours)}시간</b></li>
          <li><span>취득 학점</span><b>${fmtNum(credits)}학점</b></li>
          <li><span>연수 건수</span><b>${trY.length}건</b></li>
          <li><span>남은 시간</span><b class="${hours >= goal ? 'ok' : ''}">${hours >= goal ? '달성 🎉' : `${fmtNum(goal - hours)}시간`}</b></li>
        </ul>
      </div>
      <div class="bars" style="--goal:${(goal / maxH) * 100}">
        ${goal ? '<div class="bars-goal"><span>목표</span></div>' : ''}
        ${years.map((y, i) => `
          <div class="bar ${y === gy ? 'current' : ''}">
            <span class="bar-val">${fmtNum(yh[i])}</span>
            <div class="bar-track"><div class="bar-fill" style="--h:${(yh[i] / maxH) * 100}%"></div></div>
            <span class="bar-year">${y}</span>
          </div>`).join('')}
      </div>
    </article>

    <article class="card alert-card">
      <header class="card-head">
        <h2>⏰ 만료 알림</h2>
        <span class="muted sm">${Number(s.alertDays) || 90}일 이내</span>
      </header>
      ${exp.length ? `<ul class="alert-list">${exp.map(({ r, d }) => {
        const c = CATEGORY_MAP[r.category];
        return `<li class="${d < 0 ? 'expired' : 'soon'}" data-action="edit" data-id="${r.id}">
          <span class="al-icon">${c?.icon || '📌'}</span>
          <div class="al-text"><b>${esc(r.title)}</b><small>${fmtDate(r.expiryDate)} ${d < 0 ? '만료됨' : '만료 예정'}</small></div>
          <span class="dday">${d < 0 ? `+${-d}일` : d === 0 ? 'D-Day' : `D-${d}`}</span></li>`;
      }).join('')}</ul>` : `<div class="empty-mini"><span>✅</span>다가오는 만료 일정이 없어요</div>`}
      <p class="hint">자격증·어학 성적에 만료일을 입력하면 자동으로 알려드려요.</p>
    </article>

    <article class="card alert-card visit-card">
      <header class="card-head">
        <h2>📅 병원 예약</h2>
        <a class="muted sm" href="#/c/hospital" data-action="hospital-view" data-view="reservations">전체 보기</a>
      </header>
      ${visits.length ? `<ul class="alert-list">${visits.map(({ r, d, sub }) => `<li class="visit ${d < 0 ? 'expired' : ''}" data-action="edit" data-id="${r.id}">
          <span class="al-icon">${r.category === 'reservation' ? '📅' : '🏥'}</span>
          <div class="al-text"><b>${esc(r.title)}</b><small>${esc(sub)}</small></div>
          <span class="dday">${d < 0 ? `+${-d}일` : d === 0 ? 'D-Day' : `D-${d}`}</span></li>`).join('')}</ul>` : `<div class="empty-mini"><span>🩺</span>예정된 병원 예약이 없어요</div>`}
    </article>
  </section>

  <section>
    <h2 class="section-title">카테고리</h2>
    <div class="cat-grid">
      ${CATEGORIES.map((c) => {
        const list = R.filter((r) => r.category === c.id).sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
        return `<a class="cat-card" href="#/c/${c.id}" style="--c:${c.color}">
          <div class="cc-top"><span class="cc-icon">${c.icon}</span><strong class="cc-count">${list.length}</strong></div>
          <span class="cc-name">${c.name}</span>
          <p class="cc-latest">${list[0] ? esc(list[0].title) : '아직 기록이 없어요'}</p></a>`;
      }).join('')}
    </div>
  </section>

  <section class="card">
    <header class="card-head"><h2>🕘 최근 기록</h2><a class="link" href="#/timeline">타임라인 보기 →</a></header>
    ${recent.length ? `<ul class="recent-list">${recent.map((r) => {
      const c = CATEGORY_MAP[r.category];
      if (!c) return '';
      return `<li data-action="edit" data-id="${r.id}">${catPill(c)}<b>${esc(recTitle(r))}</b><time>${esc(fmtPeriod(r))}</time></li>`;
    }).join('')}</ul>` : `<div class="empty-mini"><span>🌱</span>첫 이력을 기록해 보세요</div>`}
  </section>`;
}

function runCountUps() {
  $$('[data-countup]').forEach((el) => {
    const to = Number(el.dataset.countup) || 0;
    const start = performance.now();
    const dur = 900;
    const tick = (t) => {
      const p = Math.min(1, (t - start) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmtNum(to * e);
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = fmtNum(to);
    };
    requestAnimationFrame(tick);
  });
}

/* ───────────────────────── 필터 바 ───────────────────────── */
// 앱 내부용 태그 (화면에는 표시하지 않음)
const HIDDEN_TAGS = new Set(['엑셀가져오기']);
const visibleTags = (tags) => (Array.isArray(tags) ? tags.filter((t) => !HIDDEN_TAGS.has(t)) : []);

/** 연수: 연도 버튼(연도별 이수 시간) + 선택한 해 요약 */
function trainingYearStrip(scope) {
  const byYear = new Map();
  scope.forEach((r) => {
    const y = trainingYear(r);
    if (!y) return;
    const o = byYear.get(y) || { hours: 0, credits: 0, count: 0 };
    o.hours += Number(r.hours) || 0; o.credits += Number(r.credits) || 0; o.count++;
    byYear.set(y, o);
  });
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const sel = Number(state.filterYear) || 0;
  const pill = (y, label, hours) => `<button type="button" class="yr-pill ${(y ? sel === y : !sel) ? 'active' : ''}" data-action="training-year" data-year="${y || ''}" aria-pressed="${(y ? sel === y : !sel)}"><b>${label}</b><span>${fmtNum(hours)}시간</span></button>`;
  let summary = '';
  if (sel) {
    const o = byYear.get(sel) || { hours: 0, credits: 0, count: 0 };
    const goal = Number(state.settings.trainingGoal) || 0;
    const pct = goal ? Math.round((o.hours / goal) * 100) : 0;
    summary = `<div class="yr-summary">
      <div class="yr-main"><span>${sel}년에 들은 연수</span><strong>${fmtNum(o.hours)}<small>시간</small></strong></div>
      <div class="yr-facts"><span><b>${o.count}</b>건</span>${o.credits ? `<span><b>${fmtNum(o.credits)}</b>학점</span>` : ''}${goal ? `<span>목표 ${fmtNum(goal)}시간의 <b>${pct}%</b></span>` : ''}</div>
      ${goal ? `<div class="yr-bar" role="progressbar" aria-valuenow="${Math.min(100, pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${Math.min(100, pct)}%"></i></div>` : ''}
    </div>`;
  }
  const total = scope.reduce((s, r) => s + (Number(r.hours) || 0), 0);
  return `<div class="yr-strip">${pill(0, '전체', total)}${years.map((y) => pill(y, `${y}`, byYear.get(y).hours)).join('')}</div>${summary}`;
}

function filterBar(scope, { csvCat = '', showCat = false, extra = '', training = false } = {}) {
  const years = new Set();
  scope.forEach((r) => {
    const sp = yearSpan(r);
    if (sp) for (let y = sp[0]; y <= sp[1]; y++) years.add(y);
  });
  const tags = [...new Set(scope.flatMap((r) => visibleTags(r.tags)))].sort();
  const active = state.filterYear || state.filterTag || state.filterCat || state.search;
  return `
  <div class="filter-bar ${training ? 'filter-bar-training' : ''}">
    ${training ? trainingYearStrip(scope) : ''}
    <div class="filter-row">
      ${showCat ? `<select id="f-cat" class="select" aria-label="구분 필터"><option value="">전체 구분</option>
        ${CATEGORIES.map((c) => `<option value="${c.id}" ${state.filterCat === c.id ? 'selected' : ''}>${c.icon} ${c.name}</option>`).join('')}</select>` : ''}
      ${training ? '' : `<select id="f-year" class="select" aria-label="연도 필터"><option value="">전체 연도</option>
        ${[...years].sort((a, b) => b - a).map((y) => `<option value="${y}" ${state.filterYear === String(y) ? 'selected' : ''}>${y}년</option>`).join('')}</select>`}
      <select id="f-sort" class="select" aria-label="정렬">
        <option value="desc" ${state.sort === 'desc' ? 'selected' : ''}>최신순</option>
        <option value="asc" ${state.sort === 'asc' ? 'selected' : ''}>오래된순</option>
      </select>
      ${extra}
      ${active ? '<button class="btn btn-ghost sm" data-action="reset-filters">필터 초기화</button>' : ''}
      <span class="spacer"></span>
      <button class="btn btn-ghost sm" data-action="csv" data-cat="${csvCat}" id="btn-csv">⬇ CSV 내보내기</button>
    </div>
    ${tags.length ? `<div class="tag-row">${tags.map((t) => `<button class="chip ${state.filterTag === t ? 'active' : ''}" data-action="tag" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
  </div>`;
}

/* ───────────────────────── 카테고리 ───────────────────────── */
function categorySummary(c, scope) {
  if (c.id === 'career') return ` · 총 경력 <b>${fmtMonths(careerMonths(scope))}</b>`;
  if (c.id === 'training') return ` · 누적 <b>${fmtNum(sumBy(scope, 'hours'))}시간 / ${fmtNum(sumBy(scope, 'credits'))}학점</b>`;
  if (c.id === 'volunteer') return ` · 누적 <b>${fmtNum(sumBy(scope, 'hours'))}시간</b>`;
  return '';
}

const GROWTH_PAGE = { name: '성장 건강', icon: '🌿', color: '#10b981', desc: '실천과 배움, 운동 · 영양제 · 음주 등 건강 기록' };

function growthToggle(active) {
  const n = (id) => state.records.filter((r) => r.category === id).length;
  return `<div class="view-toggle" role="tablist">
      <button type="button" class="vt-btn ${active === 'dailylog' ? 'active' : ''}" data-action="growth-view" data-view="dailylog">🌱 성장일지 <span>${n('dailylog')}</span></button>
      <button type="button" class="vt-btn ${active === 'health' ? 'active' : ''}" data-action="growth-view" data-view="health">💪 건강 <span>${n('health')}</span></button>
      <button type="button" class="vt-btn ${active === 'report' ? 'active' : ''}" data-action="growth-view" data-view="report">📊 리포트</button>
    </div>`;
}

/* ───────────────────────── 성장 건강 리포트 (주간 / 월간) ───────────────────────── */
const pad2 = (n) => String(n).padStart(2, '0');
const ymdOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const DOW = ['월', '화', '수', '목', '금', '토', '일'];

function reportRange(unit, offset) {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  let start; let end; let label;
  if (unit === 'week') {
    start = new Date(now); start.setDate(now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
    end = new Date(start); end.setDate(start.getDate() + 6);
    label = `${start.getFullYear()}년 ${start.getMonth() + 1}월 ${start.getDate()}일 ~ ${end.getMonth() + 1}월 ${end.getDate()}일`;
  } else {
    start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    label = `${start.getFullYear()}년 ${start.getMonth() + 1}월`;
  }
  return { start: ymdOf(start), end: ymdOf(end), startD: start, endD: end, label };
}

const isDryValue = (v = '') => /금주|무음주|안\s*마|없|0\s*(잔|병|캔)?$/.test(String(v));
const isDrinkName = (n = '') => /음주|술|맥주|소주|와인|금주/.test(n);

function reportStats(start, end) {
  const inRange = (r) => r.date && r.date >= start && r.date <= end;
  const g = state.records.filter((r) => r.category === 'dailylog' && inRange(r));
  const h = state.records.filter((r) => r.category === 'health' && inRange(r));
  const byItem = new Map();
  const byDay = new Map();
  let total = 0;
  g.forEach((r) => growthMinutesOf(r).forEach((v, k) => {
    byItem.set(k, (byItem.get(k) || 0) + v);
    byDay.set(r.date, (byDay.get(r.date) || 0) + v);
    total += v;
  }));
  const healthDays = new Map(); // 항목명 → 기록한 날짜 Set
  const drink = { drink: new Set(), dry: new Set() };
  h.forEach((r) => (Array.isArray(r.healthItems) ? r.healthItems : []).forEach((it) => {
    if (!it?.name || !it.value) return;
    if (isDrinkName(it.name)) {
      (isDryValue(it.value) ? drink.dry : drink.drink).add(r.date);
      return;
    }
    if (!healthDays.has(it.name)) healthDays.set(it.name, new Set());
    healthDays.get(it.name).add(r.date);
  }));
  return {
    g, h, total, byItem, byDay, healthDays, drink,
    gDays: new Set(g.map((r) => r.date)),
    hDays: new Set(h.map((r) => r.date)),
  };
}

function viewGrowthReport() {
  const unit = state.reportUnit;
  const off = Math.min(0, state.reportOffset);
  const range = reportRange(unit, off);
  const prev = reportRange(unit, off - 1);
  const s = reportStats(range.start, range.end);
  const p = reportStats(prev.start, prev.end);
  const today = todayStr();
  const lastDay = range.end < today ? range.end : today;
  const elapsed = Math.max(1, Math.round((new Date(lastDay) - new Date(range.start)) / 86400000) + 1);
  const unitName = unit === 'week' ? '지난주' : '지난달';

  const delta = s.total - p.total;
  const deltaHTML = p.total || s.total
    ? `<small class="rp-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}">${unitName} 대비 ${delta === 0 ? '변화 없음' : `${delta > 0 ? '▲' : '▼'} ${fmtMinutes(Math.abs(delta))}`}</small>`
    : '';
  const avg = s.gDays.size ? Math.round(s.total / s.gDays.size) : 0;

  const items = [...s.byItem.entries()].sort((a, b) => b[1] - a[1]);
  const maxItem = items[0]?.[1] || 1;
  const itemBars = items.length
    ? items.map(([name, m]) => `
      <div class="rp-row"><span class="rp-name">${growthIconByName(name)} ${esc(name)}</span>
        <div class="rp-bar"><i style="width:${Math.max(4, (m / maxItem) * 100)}%"></i></div>
        <span class="rp-val">${fmtMinutes(m)} <em>${s.total ? Math.round((m / s.total) * 100) : 0}%</em></span></div>`).join('')
    : '<p class="rp-empty">이 기간에 시간이 기록된 성장 항목이 없어요.</p>';

  // 주간: 요일별 막대 / 월간: 주차별 표
  let trendHTML = '';
  if (unit === 'week') {
    const days = [...Array(7)].map((_, i) => {
      const d = new Date(range.startD); d.setDate(d.getDate() + i);
      const key = ymdOf(d);
      return { key, label: DOW[i], m: s.byDay.get(key) || 0, health: s.hDays.has(key), future: key > today };
    });
    const maxDay = Math.max(1, ...days.map((d) => d.m));
    trendHTML = `<div class="rp-days">${days.map((d) => `
      <div class="rp-day ${d.future ? 'future' : ''}">
        <span class="rp-day-val">${d.m ? fmtMinutes(d.m) : ''}</span>
        <div class="rp-day-bar"><i style="height:${d.m ? Math.max(6, (d.m / maxDay) * 100) : 0}%"></i></div>
        <b>${d.label}</b><span class="rp-day-h">${d.health ? '💪' : ''}</span>
      </div>`).join('')}</div>`;
  } else {
    const rows = [];
    const cur = new Date(range.startD);
    cur.setDate(cur.getDate() - ((cur.getDay() + 6) % 7));
    while (cur <= range.endD) {
      const ws = new Date(cur); const we = new Date(cur); we.setDate(we.getDate() + 6);
      const a = ymdOf(ws) < range.start ? range.start : ymdOf(ws);
      const b = ymdOf(we) > range.end ? range.end : ymdOf(we);
      const ws2 = reportStats(a, b);
      rows.push(`<tr><td>${Number(a.slice(5, 7))}/${Number(a.slice(8))} ~ ${Number(b.slice(5, 7))}/${Number(b.slice(8))}</td>
        <td><b>${ws2.total ? fmtMinutes(ws2.total) : '-'}</b></td><td>${ws2.gDays.size}일</td><td>${ws2.hDays.size}일</td></tr>`);
      cur.setDate(cur.getDate() + 7);
    }
    trendHTML = `<table class="rp-table"><thead><tr><th>주차</th><th>노력 시간</th><th>성장 기록</th><th>건강 기록</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }

  const hRows = [...s.healthDays.entries()].sort((a, b) => b[1].size - a[1].size).map(([name, set]) => `
    <div class="rp-row"><span class="rp-name">${healthItemIcon(name)} ${esc(name)}</span>
      <div class="rp-bar health"><i style="width:${Math.max(4, (set.size / elapsed) * 100)}%"></i></div>
      <span class="rp-val">${set.size}일 <em>${Math.round((set.size / elapsed) * 100)}%</em></span></div>`);
  if (s.drink.drink.size || s.drink.dry.size) {
    hRows.push(`<div class="rp-row"><span class="rp-name">🍺 음주</span>
      <div class="rp-bar health warn"><i style="width:${Math.max(4, (s.drink.drink.size / elapsed) * 100)}%"></i></div>
      <span class="rp-val">${s.drink.drink.size}일 음주 · ${s.drink.dry.size}일 금주</span></div>`);
  }
  const healthHTML = hRows.length ? hRows.join('') : '<p class="rp-empty">이 기간에 건강 항목 기록이 없어요.</p>';

  const highlights = [...s.g].filter((r) => r.title || r.desc).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const hlHTML = highlights.length
    ? `<ul class="rp-hl">${highlights.map((r) => `<li data-action="edit" data-id="${r.id}"><time>${esc(fmtDate(r.date))}</time><div><b>${esc(recTitle(r))}</b>${r.desc ? `<p>${esc(r.desc)}</p>` : ''}</div></li>`).join('')}</ul>`
    : '';

  const empty = !s.g.length && !s.h.length;
  return `
  <header class="page-head" style="--c:${GROWTH_PAGE.color}">
    <div class="ph-icon">${GROWTH_PAGE.icon}</div>
    <div class="ph-text"><h1>${GROWTH_PAGE.name}</h1><p>${GROWTH_PAGE.desc}</p></div>
  </header>
  <div class="rp-controls">
    ${growthToggle('report')}
    <div class="view-toggle">
      <button type="button" class="vt-btn ${unit === 'week' ? 'active' : ''}" data-action="report-unit" data-unit="week">주간</button>
      <button type="button" class="vt-btn ${unit === 'month' ? 'active' : ''}" data-action="report-unit" data-unit="month">월간</button>
    </div>
    <div class="rp-nav">
      <button type="button" class="icon-btn sm" data-action="report-nav" data-dir="-1" aria-label="이전">‹</button>
      <b>${range.label}</b>
      <button type="button" class="icon-btn sm" data-action="report-nav" data-dir="1" aria-label="다음" ${off >= 0 ? 'disabled' : ''}>›</button>
      ${off < 0 ? `<button type="button" class="btn btn-ghost sm" data-action="report-nav" data-dir="0">${unit === 'week' ? '이번 주' : '이번 달'}</button>` : ''}
    </div>
  </div>
  <div class="rp-summary">
    <div class="rp-card"><span>총 노력 시간</span><b>${s.total ? fmtMinutes(s.total) : '0분'}</b>${deltaHTML}</div>
    <div class="rp-card"><span>하루 평균</span><b>${avg ? fmtMinutes(avg) : '-'}</b><small>기록한 날 기준</small></div>
    <div class="rp-card"><span>🌱 성장 기록일</span><b>${s.gDays.size}일</b><small>${s.g.length}건</small></div>
    <div class="rp-card"><span>💪 건강 기록일</span><b>${s.hDays.size}일</b><small>${s.h.length}건</small></div>
  </div>
  ${empty ? `<div class="empty"><div class="empty-icon">📊</div><h3>이 기간에는 기록이 없어요</h3><p>성장일지나 건강 기록을 추가하면 리포트가 자동으로 만들어져요.</p></div>` : `
  <div class="rp-grid">
    <section class="card rp-sec"><h2>🌱 성장 — 항목별 시간</h2>${itemBars}</section>
    <section class="card rp-sec"><h2>${unit === 'week' ? '📅 요일별 노력 시간' : '🗓 주차별 요약'}</h2>${trendHTML}</section>
    <section class="card rp-sec"><h2>💪 건강 — 항목별 실천일</h2>${healthHTML}</section>
    ${hlHTML ? `<section class="card rp-sec"><h2>✨ 이 기간의 기록</h2>${hlHTML}</section>` : ''}
  </div>`}`;
}

function viewCategory(pageCat) {
  const isHospital = pageCat === 'hospital';
  const isGrowth = pageCat === 'dailylog';
  const growthView = isGrowth ? state.growthView : '';
  if (isGrowth && growthView === 'report') return viewGrowthReport();
  const isConfirmed = isHospital && state.hospitalView === 'confirmed';
  const catId = isHospital && (state.hospitalView === 'reservations' || isConfirmed) ? 'reservation'
    : isGrowth && growthView === 'health' ? 'health'
    : pageCat;
  const c = CATEGORY_MAP[catId];
  const hc = isGrowth ? GROWTH_PAGE : CATEGORY_MAP[pageCat];
  const allInCat = isConfirmed ? confirmedAppointments() : state.records.filter((r) => r.category === catId);
  const countOf = (id) => state.records.filter((r) => r.category === id).length;
  const hospitalToggle = isHospital
    ? `<div class="view-toggle" role="tablist">
        <button type="button" class="vt-btn ${catId === 'hospital' ? 'active' : ''}" data-action="hospital-view" data-view="visits">방문 기록 <span>${countOf('hospital')}</span></button>
        <button type="button" class="vt-btn ${catId === 'reservation' && !isConfirmed ? 'active' : ''}" data-action="hospital-view" data-view="reservations">예약 <span>${countOf('reservation')}</span></button>
        <button type="button" class="vt-btn ${isConfirmed ? 'active' : ''}" data-action="hospital-view" data-view="confirmed">예약 확정 <span>${confirmedAppointments().length}</span></button>
      </div>`
    : isGrowth ? growthToggle(catId)
    : '';
  const isTraining = catId === 'training';
  const scope = isTraining && state.trainingFilterCat
    ? allInCat.filter((r) => (r.trainingCategory || '학교 관련') === state.trainingFilterCat)
    : allInCat;
  const list = isConfirmed ? sortConfirmed(applyFilters(scope)) : applyFilters(scope);

  const cards = isGrowth ? withGapDays(list, scope, catId) : list;

  let subcatBarHTML = '';
  if (isTraining) {
    const cats = getTrainingCategories();
    subcatBarHTML = `
      <div class="subcat-bar">
        <div class="subcat-tabs">
          <button type="button" class="subcat-tab ${!state.trainingFilterCat ? 'active' : ''}" data-action="training-subcat" data-subcat="">
            전체 <span class="subcat-count">${allInCat.length}</span>
          </button>
          ${cats.map((catName) => {
            const cnt = allInCat.filter((r) => (r.trainingCategory || '학교 관련') === catName).length;
            const icon = catName === '학교 관련' ? '🏫' : (catName === '학교 외' ? '🌐' : '🏷️');
            return `
              <button type="button" class="subcat-tab ${state.trainingFilterCat === catName ? 'active' : ''}" data-action="training-subcat" data-subcat="${esc(catName)}">
                ${icon} ${esc(catName)} <span class="subcat-count">${cnt}</span>
              </button>
            `;
          }).join('')}
        </div>
        <button type="button" class="btn btn-ghost sm subcat-manage-btn" data-action="manage-training-cats" title="연수 분류 추가 및 삭제">
          ⚙️ 분류 관리
        </button>
      </div>
    `;
  }

  const countDesc = isTraining && state.trainingFilterCat
    ? `[${esc(state.trainingFilterCat)}] <b>${scope.length}건</b> (전체 ${allInCat.length}건)`
    : `총 <b>${scope.length}건</b>`;

  return `
  <header class="page-head" style="--c:${hc.color}">
    <div class="ph-icon">${hc.icon}</div>
    <div class="ph-text"><h1>${hc.name}</h1><p>${isConfirmed ? '확정된 병원 예약 · 예약 완료 + 다음 예약일이 있는 방문' : hc.desc} · ${countDesc}${categorySummary(c, scope)}</p></div>
    <div class="ph-actions" style="display:flex;gap:8px;align-items:center;">
      ${isTraining ? `<button class="btn btn-ghost" data-action="upload-excel" title="나이스(NEIS) 또는 교육연수원 엑셀 파일 바로 불러오기">📊 엑셀 가져오기</button>` : ''}
      ${isConfirmed
        ? `<button class="btn btn-primary" data-action="add-confirmed">＋ 예약 확정 추가</button>`
        : `<button class="btn btn-primary" data-action="add" data-cat="${c.id}">＋ ${c.name} 추가</button>`}
    </div>
  </header>
  ${subcatBarHTML}
  ${scope.length || isHospital || isGrowth ? filterBar(scope, { csvCat: c.id, extra: hospitalToggle, training: isTraining }) : ''}
  ${cards.length ? `<div class="record-grid">${cards.map((r) => (r.gap ? gapCard(r) : recordCard(r))).join('')}</div>`
    : isConfirmed && !scope.length ? `<div class="empty" style="--c:${c.color}"><div class="empty-icon">✅</div><h3>확정된 예약이 아직 없어요</h3>
        <p>예약의 상태를 ‘예약 완료’로 바꾸거나, 병원 기록에 다음 예약일을 입력하면 여기에 모여요.</p>
        <button class="btn btn-primary" data-action="add-confirmed">＋ 예약 확정 추가</button></div>`
    : emptyState(c, scope.length)}`;
}

/** 성장일지·건강 목록 사이사이에 기록이 빠진 날을 빈 카드로 끼워 넣음 (첫 기록일~오늘, 최근 1년까지) */
const GAP_MAX_DAYS = 365;
function withGapDays(list, scope, catId) {
  if (state.search.trim() || state.filterTag) return list; // 검색 중에는 '빠진 날'이 의미 없음
  const has = new Set(scope.map((r) => r.date).filter(Boolean));
  if (!has.size) return list;
  const today = todayStr();
  const first = [...has].sort()[0];
  const oldest = shiftDate(today, -(GAP_MAX_DAYS - 1));
  const gaps = [];
  for (let d = first > oldest ? first : oldest; d <= today; d = shiftDate(d, 1)) {
    if (!has.has(d) && (!state.filterYear || d.startsWith(state.filterYear))) gaps.push({ gap: true, category: catId, date: d });
  }
  const dir = state.sort === 'asc' ? 1 : -1;
  return [...list, ...gaps].sort((a, b) => dir * primaryDate(a).localeCompare(primaryDate(b)));
}

function gapCard(r) {
  const label = `${dateLabel(r.date)} 기록 없음 — 눌러서 기록하기`;
  return `<article class="record-card gap-card" data-action="add-day" data-cat="${r.category}" data-date="${r.date}" tabindex="0" role="button" title="${label}" aria-label="${label}">
    <div class="rc-top"><span class="rc-period">${esc(fmtDate(r.date))}</span></div>
  </article>`;
}

function healthItemIcon(name = '') {
  const n = String(name).trim();
  if (n.includes('운동') || n.includes('헬스') || n.includes('러닝') || n.includes('조깅') || n.includes('걷기') || n.includes('수영')) return '🏃';
  if (n.includes('영양제') || n.includes('비타민') || n.includes('약') || n.includes('유산균') || n.includes('오메가')) return '💊';
  if (n.includes('음주') || n.includes('술') || n.includes('맥주') || n.includes('소주') || n.includes('와인') || n.includes('금주')) return '🍺';
  if (n.includes('수면') || n.includes('잠') || n.includes('취침')) return '💤';
  if (n.includes('식단') || n.includes('식사') || n.includes('밥') || n.includes('칼로리')) return '🥗';
  if (n.includes('물') || n.includes('수분')) return '💧';
  if (n.includes('몸무게') || n.includes('체중') || n.includes('인바디')) return '⚖️';
  if (n.includes('혈압') || n.includes('혈당')) return '🩺';
  if (n.includes('스트레칭') || n.includes('요가')) return '🧘';
  return '✨';
}

function getHealthPlaceholder(name = '') {
  const n = String(name).trim();
  if (n.includes('운동')) return '예: 조깅 30분, 헬스 가슴 5세트, 만보 걷기 등';
  if (n.includes('영양제')) return '예: 종합비타민, 오메가3, 유산균, 루테인 복용 등';
  if (n.includes('음주')) return '예: 금주(무음주), 맥주 1캔, 와인 2잔 등';
  if (n.includes('수면')) return '예: 7시간 숙면, 밤 11시 취침 등';
  if (n.includes('식단')) return '예: 샐러드 점심, 과식 안 함, 단백질 위주 등';
  if (n.includes('물')) return '예: 1.5L 섭취 등';
  if (n.includes('몸무게')) return '예: 68.5kg 등';
  return '내용을 입력하세요';
}

/* ───────────────────────── 성장 항목 ───────────────────────── */
const GROWTH_DEFAULT_ITEMS = ['독서', '수업 연구', '연수·강의'];
/** 새 기록을 열 때 기본으로 나오는 성장 항목 — 사용자가 저장한 값이 있으면 그것을, 없으면 처음 구성을 사용 */
function getGrowthDefaults() {
  const saved = state.settings?.growthDefaultItems;
  const list = Array.isArray(saved)
    ? saved.filter((it) => it && String(it.name || '').trim()).map((it) => ({ name: String(it.name).trim(), ...(it.icon ? { icon: it.icon } : {}) }))
    : null;
  // 저장된 값이 없으면(null) 처음 구성. 저장된 빈 목록은 "기본 항목 없음"으로 존중
  return Array.isArray(saved) ? list : GROWTH_DEFAULT_ITEMS.map((name) => ({ name }));
}

const GROWTH_SUGGESTIONS = ['독서', '수업 연구', '연수·강의', '자격증 공부', '영어', '글쓰기', '에듀테크', '연구회·나눔', '영상 시청', '팟캐스트', '자기계발'];

// 위에서부터 먼저 맞는 규칙이 적용돼요. 구체적인 단어(영어, 영상 등)를 앞에 둡니다.
const GROWTH_ICON_RULES = [
  [/영어|외국어|회화|일본어|중국어|토익|토플/, '🔤'],
  [/영상|동영상|유튜브|youtube|강연|ted|다큐|영화|시청/i, '🎬'],
  [/팟캐스트|오디오북|오디오|라디오|듣기/, '🎧'],
  [/독서|책|칼럼|논문|읽기|필사|도서/, '📚'],
  [/연구회|나눔|협의|멘토|동료|토론|스터디|모임|공동체/, '🤝'],
  [/에듀테크|ai|코딩|디지털|프로그램|프로그래밍|엑셀|ppt|앱|웹|컴퓨터/i, '💻'],
  [/수업|교재|교육과정|평가|교안|지도안|학습지/, '🧑‍🏫'],
  [/연수|강의|수강|세미나|워크숍|워크샵|특강|온라인 강좌/, '🎓'],
  [/자격|시험|임용|검정|기출|문제/, '📝'],
  [/글쓰기|블로그|집필|기록|일기|성찰|저널/, '✍️'],
  [/연구|분석|실험|조사|통계|데이터/, '🔬'],
  [/수학|계산|연산/, '🔢'],
  [/과학/, '🧪'],
  [/미술|그림|디자인|만들기|공예/, '🎨'],
  [/음악|악기|노래|피아노|기타|합창/, '🎵'],
  [/체육|운동|스포츠|걷기|달리기/, '🏃'],
  [/사진|촬영|편집/, '📷'],
  [/상담|코칭|대화|면담/, '💬'],
  [/명상|마음|심리|힐링|휴식/, '🧘'],
  [/봉사|나눔활동|기부/, '🙌'],
  [/여행|답사|견학|체험|현장/, '🧭'],
  [/업무|행정|정리|문서|공문/, '🗂️'],
  [/자기계발|계발|성장|습관|목표/, '🚀'],
  [/공부|학습|복습|예습/, '📖'],
];

function growthItemIcon(name = '') {
  const n = String(name).trim();
  if (!n) return '🌱';
  for (const [re, icon] of GROWTH_ICON_RULES) if (re.test(n)) return icon;
  return '🌱';
}

/** 직접 고를 수 있는 아이콘 50개 (이력·성장 기록용) */
const GROWTH_ICON_CHOICES = [
  '📚', '📖', '📝', '✍️', '🧑‍🏫', '🎓', '🏫', '💻', '🤖', '🎬',
  '🎧', '🎤', '🔬', '🧪', '🔢', '🌏', '🔤', '🎨', '🎵', '🏃',
  '🧘', '💬', '🤝', '👥', '🧭', '🗂️', '📊', '📈', '🏆', '🥇',
  '🎯', '💡', '🚀', '🌱', '🧠', '📷', '🛠️', '📅', '⏰', '📌',
  '📎', '🏅', '📜', '🔖', '🙌', '❤️', '⭐', '🔥', '🧩', '🗣️',
];

/** 직접 고른 아이콘이 있으면 그것을, 없으면 이름으로 자동 선택 */
function growthIconOf(it = {}) {
  return it.icon || growthItemIcon(it.name);
}

/** 항목명 → 직접 고른 아이콘 (최근 기록 우선). 리포트처럼 이름만 아는 곳에서 사용 */
function growthIconByName(name = '') {
  const recs = state.records || [];
  for (let i = recs.length - 1; i >= 0; i--) {
    const items = recs[i]?.category === 'dailylog' && Array.isArray(recs[i].growthItems) ? recs[i].growthItems : [];
    const hit = items.find((it) => it && it.icon && it.name === name);
    if (hit) return hit.icon;
  }
  return growthItemIcon(name);
}

/* 아이콘 선택 팝오버 (모듈 전역 1개) */
let iconPop = null;
let iconPopBtn = null;
let iconPopBound = false;

function closeIconPicker() {
  iconPop?.remove();
  iconPop = null;
  iconPopBtn = null;
}

function openIconPicker(btn) {
  closeIconPicker();
  if (!iconPopBound) {
    iconPopBound = true;
    document.addEventListener('click', (e) => {
      if (iconPop && !iconPop.contains(e.target) && !e.target.closest('.hir-icon-btn')) closeIconPicker();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && iconPop) { e.stopPropagation(); closeIconPicker(); }
    }, true);
    document.addEventListener('scroll', () => closeIconPicker(), true);
    window.addEventListener('resize', closeIconPicker);
  }
  const current = btn.dataset.icon || '';
  iconPopBtn = btn;
  iconPop = document.createElement('div');
  iconPop.className = 'icon-pop';
  iconPop.setAttribute('role', 'dialog');
  iconPop.setAttribute('aria-label', '아이콘 선택');
  iconPop.innerHTML = `
    <button type="button" class="icon-pop-auto ${current ? '' : 'on'}">✨ 자동 (제목에 맞게)</button>
    <div class="icon-pop-grid">${GROWTH_ICON_CHOICES.map((ic) =>
      `<button type="button" class="icon-pop-item ${ic === current ? 'on' : ''}" data-ic="${ic}" aria-label="${ic}">${ic}</button>`).join('')}</div>`;
  iconPop.addEventListener('click', (e) => {
    const auto = e.target.closest('.icon-pop-auto');
    const item = e.target.closest('.icon-pop-item');
    if (!auto && !item) return;
    const b = iconPopBtn;
    if (!b) return;
    if (auto) {
      b.dataset.icon = '';
      const name = b.closest('.health-item-row')?.querySelector('.hir-name-input')?.value || '';
      b.textContent = growthItemIcon(name);
    } else {
      b.dataset.icon = item.dataset.ic;
      b.textContent = item.dataset.ic;
    }
    closeIconPicker();
    b.focus();
  });
  document.body.appendChild(iconPop);
  const r = btn.getBoundingClientRect();
  const w = iconPop.offsetWidth;
  const h = iconPop.offsetHeight;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  const top = r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6;
  iconPop.style.left = `${left}px`;
  iconPop.style.top = `${top}px`;
}

function getGrowthPlaceholder(name = '') {
  const n = String(name).trim();
  if (/독서|책/.test(n)) return '예: 교육 칼럼 2편, 「수업 설계」 3장';
  if (/수업/.test(n)) return '예: 사회과 프로젝트 수업안 1차시 구상';
  if (/연수|강의/.test(n)) return '예: AI 디지털교과서 직무연수 3강';
  if (/자격|시험/.test(n)) return '예: 한국사능력검정 기출 1회분';
  if (/영어/.test(n)) return '예: 영어 회화 20분, 단어 30개';
  if (/글쓰기|블로그/.test(n)) return '예: 수업 성찰 일지 작성';
  if (/영상|유튜브|강연|다큐/.test(n)) return '예: 수업 혁신 사례 강연 영상 시청';
  if (/팟캐스트|오디오|듣기/.test(n)) return '예: 교육 팟캐스트 1편 청취';
  if (/에듀테크|AI|코딩|디지털/i.test(n)) return '예: 생성형 AI 활용 수업 자료 만들기';
  if (/연구회|나눔|토론|스터디/.test(n)) return '예: 교과 연구회 협의 참여';
  return '무엇을 했는지 적어 보세요';
}

/** "1시간 30분", "90분", "1.5시간", "2h 10m", "45" → 분 단위 숫자 */
function parseMinutes(str = '') {
  const s = String(str || '').trim().toLowerCase();
  if (!s) return 0;
  let total = 0;
  let matched = false;
  const h = s.match(/(\d+(?:\.\d+)?)\s*(?:시간|시|hours?|hrs?|h)/);
  if (h) { total += parseFloat(h[1]) * 60; matched = true; }
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:분|minutes?|mins?|m)(?!\w)/);
  if (m) { total += parseFloat(m[1]); matched = true; }
  if (!matched) {
    const n = s.match(/^\d+(?:\.\d+)?$/);
    if (n) total = parseFloat(n[0]);
  }
  return Math.round(total);
}

/** 연수 시간 셀 → 시간(소수). "1시간 40분"→1.67, "1:40"→1.67, "90분"→1.5, "15"→15 (글자를 지워 "140"이 되는 오류 방지) */
function parseTrainingHours(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim();
  if (!s) return null;
  const hm = s.match(/^(\d+):(\d{1,2})(?::\d{1,2})?$/);
  if (hm) return Math.round((Number(hm[1]) + Number(hm[2]) / 60) * 100) / 100;
  if (/[시분]|h|m/i.test(s)) {
    const min = parseMinutes(s);
    return min ? Math.round((min / 60) * 100) / 100 : null;
  }
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  return isNaN(n) ? null : n;
}

function fmtMinutes(min) {
  const t = Math.round(Number(min) || 0);
  if (!t) return '0분';
  const h = Math.floor(t / 60);
  const m = t % 60;
  return [h ? `${h}시간` : '', m ? `${m}분` : ''].filter(Boolean).join(' ');
}

function growthRowHTML(it = {}) {
  return `
    <div class="health-item-row growth-item-row">
      <div class="hir-head">
        <button type="button" class="hir-icon hir-icon-btn" data-icon="${esc(it.icon || '')}" title="아이콘 선택 (기본은 제목에 맞게 자동)" aria-label="아이콘 선택">${growthIconOf(it)}</button>
        <input type="text" class="input hir-name-input" value="${esc(it.name || '')}" placeholder="항목명 (예: 독서)" list="growth-name-suggestions">
      </div>
      <textarea class="input hir-val-input" rows="1" placeholder="${esc(getGrowthPlaceholder(it.name))}">${esc(it.value || '')}</textarea>
      <input type="text" class="input hir-time-input" value="${esc(it.time || '')}" placeholder="시간 (30분)" inputmode="text" aria-label="소요 시간">
      <button type="button" class="btn-remove-hir" title="이 항목 삭제" aria-label="이 항목 삭제">✕</button>
    </div>`;
}

/** 성장일지 한 건의 항목별 분 단위 집계 — 구버전(항목 없음)은 '기타'로 합산 */
function growthMinutesOf(r) {
  const items = Array.isArray(r.growthItems) ? r.growthItems : [];
  const out = new Map();
  let attributed = 0;
  items.forEach((it) => {
    const mins = Number(it.minutes) || parseMinutes(it.time);
    if (!mins) return;
    out.set(it.name || '기타', (out.get(it.name || '기타') || 0) + mins);
    attributed += mins;
  });
  if (!attributed) {
    const legacy = parseMinutes(r.effortTime);
    if (legacy) out.set('기타', legacy);
  }
  return out;
}

/** 제목이 비어 있는 기록(성장/건강 항목 전용)의 표시용 이름 */
function recTitle(r) {
  if (r.title) return r.title;
  const items = r.growthItems || r.healthItems;
  const first = Array.isArray(items) ? items.find((it) => it && (it.value || it.name)) : null;
  if (first) return `${first.name}${first.value ? `: ${first.value}` : ''}${items.length > 1 ? ` 외 ${items.length - 1}건` : ''}`;
  return CATEGORY_MAP[r.category]?.name || '기록';
}

function recordCard(r) {
  const c = CATEGORY_MAP[r.category];
  if (!c) return '';
  const detail = (c.detailKeys || [])
    .filter((k) => k !== 'trainingCategory')
    .map((k) => fmtValue(getField(c, k), r[k]))
    .filter(Boolean)
    .map((v) => `<span class="chip-sm">${esc(v)}</span>`).join('');

  const healthBadges = r.category === 'health' && Array.isArray(r.healthItems) && r.healthItems.length
    ? `<div class="health-badges-grid">
        ${r.healthItems.filter((it) => it && it.name && it.value).map((it) => `
          <div class="health-badge-item">
            <span class="hbi-tag">${healthItemIcon(it.name)} ${esc(it.name)}</span>
            <span class="hbi-desc">${esc(it.value)}</span>
          </div>
        `).join('')}
       </div>`
    : '';

  const growthBadges = r.category === 'dailylog' && Array.isArray(r.growthItems) && r.growthItems.length
    ? `<div class="health-badges-grid growth-badges-grid">
        ${r.growthItems.filter((it) => it && it.name).map((it) => `
          <div class="health-badge-item">
            <span class="hbi-tag">${growthIconOf(it)} ${esc(it.name)}</span>
            <span class="hbi-desc">${esc(it.value || '')}</span>
            ${it.time ? `<span class="hbi-time">${esc(it.time)}</span>` : ''}
          </div>
        `).join('')}
       </div>`
    : '';

  const isHealth = r.category === 'health';
  const showTitle = r.title && r.title !== '오늘의 건강 기록' && !(isHealth && r.title.includes(' · '));

  let trainingCatBadge = '';
  if (r.category === 'training') {
    const tCat = r.trainingCategory || '학교 관련';
    const isSchool = tCat === '학교 관련';
    const isNonSchool = tCat === '학교 외';
    const cls = isSchool ? 'badge-school' : (isNonSchool ? 'badge-nonschool' : 'badge-other');
    const icon = isSchool ? '🏫 ' : (isNonSchool ? '🌐 ' : '🏷️ ');
    trainingCatBadge = `<span class="badge-training-cat ${cls}">${icon}${esc(tCat)}</span>`;
  }

  return `
  <article class="record-card" style="--c:${c.color}" data-action="edit" data-id="${r.id}" tabindex="0">
    <div class="rc-top">
      <span class="rc-period">${esc(fmtPeriod(r) + (r.category === 'hospital' && r.visitTime ? ' ' + r.visitTime : '')) || '날짜 미입력'}</span>
      ${trainingCatBadge}
      ${r.ongoing ? '<span class="badge badge-live">진행 중</span>' : ''}
      ${expiryBadge(r)}
      ${visitBadge(r)}
    </div>
    ${showTitle ? `<h3 class="rc-title">${esc(r.title)}</h3>` : ''}
    ${healthBadges}
    ${growthBadges}
    ${r.org ? `<p class="rc-org">${esc(r.org)}</p>` : ''}
    ${detail ? `<div class="rc-chips">${detail}</div>` : ''}
    ${r.desc ? `<p class="rc-desc">${esc(r.desc)}</p>` : ''}
    ${visibleTags(r.tags).length ? `<div class="rc-tags">${visibleTags(r.tags).map((t) => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="rc-actions">
      ${r.link ? `<a class="icon-btn sm" href="${esc(r.link)}" target="_blank" rel="noopener" title="링크 열기" data-stop>🔗</a>` : ''}
      <button class="icon-btn sm" data-action="dup" data-id="${r.id}" title="복제" aria-label="복제">⧉</button>
      <button class="icon-btn sm danger" data-action="delete" data-id="${r.id}" title="삭제" aria-label="삭제">🗑</button>
    </div>
  </article>`;
}

function emptyState(c, total) {
  if (total) {
    return `<div class="empty"><div class="empty-icon">🔍</div><h3>조건에 맞는 이력이 없어요</h3>
      <p>검색어나 필터를 바꿔 보세요.</p><button class="btn btn-ghost" data-action="reset-filters">필터 초기화</button></div>`;
  }
  const isTraining = c?.id === 'training';
  return `<div class="empty" style="--c:${c?.color || '#8b5cf6'}"><div class="empty-icon">${c?.icon || '🌱'}</div>
    <h3>첫 번째 ${c ? c.name : '이력'} 기록을 추가해 보세요</h3><p>${c ? c.desc : '수상, 경력, 연수 등 모든 이력을 한 곳에서 관리하세요.'}</p>
    <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
      ${isTraining ? `<button class="btn btn-ghost" data-action="upload-excel">📊 엑셀 파일로 일괄 가져오기</button>` : ''}
      <button class="btn btn-primary" data-action="add" ${c ? `data-cat="${c.id}"` : ''}>＋ 직접 기록 추가</button>
    </div></div>`;
}

/* ───────────────────────── 타임라인 ───────────────────────── */
function viewTimeline() {
  const list = applyFilters(state.records);
  const groups = new Map();
  list.forEach((r) => {
    const y = yearOf(r) ?? '날짜 미입력';
    if (!groups.has(y)) groups.set(y, []);
    groups.get(y).push(r);
  });
  return `
  <header class="page-head">
    <div class="ph-icon">🕒</div>
    <div class="ph-text"><h1>타임라인</h1><p>모든 이력을 시간순으로 한눈에 살펴보세요. ${state.search ? `· 검색어 <b>“${esc(state.search)}”</b>` : ''}</p></div>
    <button class="btn btn-primary" data-action="add">＋ 새 이력</button>
  </header>
  ${state.records.length ? filterBar(state.records, { showCat: true }) : ''}
  ${list.length ? `<div class="timeline">${[...groups].map(([y, items]) => `
    <section class="tl-year">
      <header class="tl-year-head"><h2>${y}</h2><span>${items.length}건</span></header>
      <ol class="tl-list">${items.map((r) => {
        const c = CATEGORY_MAP[r.category];
        if (!c) return '';
        const det = detailText(r, c);
        return `<li class="tl-item" style="--c:${c.color}">
          <span class="tl-dot"></span>
          <div class="tl-card" data-action="edit" data-id="${r.id}" tabindex="0">
            <div class="tl-meta">${catPill(c)}<time>${esc(fmtPeriod(r))}</time>${expiryBadge(r)}</div>
            <h3>${esc(recTitle(r))}</h3>
            <p>${[r.org, det].filter(Boolean).map(esc).join(' · ')}</p>
          </div></li>`;
      }).join('')}</ol>
    </section>`).join('')}</div>` : emptyState(null, state.records.length)}`;
}

/* ───────────────────────── 이력서 출력 ───────────────────────── */
function inRange(r, from, to) {
  const sp = yearSpan(r);
  if (!sp) return !from && !to;
  return sp[0] <= (to || 9999) && sp[1] >= (from || 0);
}

function viewResume() {
  const o = state.resume;
  return `
  <header class="page-head no-print">
    <div class="ph-icon">📄</div>
    <div class="ph-text"><h1>이력서 출력</h1><p>원하는 항목만 골라 인쇄하거나 PDF로 저장하세요.</p></div>
    <button class="btn btn-primary" data-action="print">🖨 인쇄 / PDF 저장</button>
  </header>
  <div class="resume-layout">
    <aside class="card resume-opts no-print" id="resume-opts">
      <h2>포함할 항목</h2>
      <div class="check-list">
        ${CATEGORIES.map((c) => `<label class="check">
          <input type="checkbox" name="rcat" value="${c.id}" ${o.cats.includes(c.id) ? 'checked' : ''}>
          <span class="check-box"></span><span class="check-text">${c.icon} ${c.name}</span>
          <em>${state.records.filter((r) => r.category === c.id).length}</em></label>`).join('')}
      </div>
      <div class="opt-btns">
        <button class="btn btn-ghost sm" data-action="rcat-all">전체 선택</button>
        <button class="btn btn-ghost sm" data-action="rcat-none">선택 해제</button>
      </div>
      <h2>기간 (연도)</h2>
      <div class="range-row">
        <input class="input" type="number" name="rfrom" placeholder="시작" min="1950" max="2100" value="${esc(o.from)}">
        <span>~</span>
        <input class="input" type="number" name="rto" placeholder="종료" min="1950" max="2100" value="${esc(o.to)}">
      </div>
      <h2>옵션</h2>
      <label class="switch-row"><span>인적 사항 표시</span><input type="checkbox" name="rprofile" class="switch" ${o.profile ? 'checked' : ''}></label>
      <label class="switch-row"><span>상세 내용 포함</span><input type="checkbox" name="rdesc" class="switch" ${o.desc ? 'checked' : ''}></label>
      <p class="hint">💡 인쇄 창에서 대상을 <b>‘PDF로 저장’</b>으로 바꾸면 PDF 파일이 됩니다. 인적 사항은 <a class="link" href="#/settings">설정</a>에서 수정할 수 있어요.</p>
    </aside>
    <div class="resume-preview" id="resume-preview">${resumeDoc()}</div>
  </div>`;
}

function resumeDoc() {
  const o = state.resume;
  const s = state.settings;
  const from = Number(o.from) || 0;
  const to = Number(o.to) || 0;
  const name = s.name || state.user?.name || '';
  const sections = CATEGORIES.filter((c) => o.cats.includes(c.id)).map((c) => {
    const list = state.records
      .filter((r) => r.category === c.id && inRange(r, from, to))
      .sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
    if (!list.length) return '';
    return `<section class="rd-section">
      <h3>${c.name}</h3>
      <table><thead><tr><th class="w-date">${c.period ? '기간' : '일자'}</th><th>내용</th><th class="w-org">기관</th><th class="w-note">비고</th></tr></thead>
      <tbody>${list.map((r) => `<tr>
        <td>${esc(fmtPeriod(r))}</td>
        <td><b>${esc(r.title)}</b>${o.desc && r.desc ? `<div class="rd-desc">${esc(r.desc)}</div>` : ''}</td>
        <td>${esc(r.org || '')}</td>
        <td>${esc(detailText(r, c))}</td></tr>`).join('')}</tbody></table>
    </section>`;
  }).join('');

  const prof = [
    ['성명', name], ['직위', s.position], ['소속', s.school], ['담당 교과', s.subject], ['이메일', s.email], ['연락처', s.phone],
  ].filter(([, v]) => v);

  return `<div class="resume-doc" id="resume-doc">
    <header class="rd-head">
      <h2>이 력 서</h2>
      ${o.profile && prof.length ? `<table class="rd-profile"><tbody>${prof.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>` : ''}
    </header>
    ${sections || '<p class="rd-empty">선택한 조건에 해당하는 이력이 없습니다.</p>'}
    <footer class="rd-foot">
      <p>위 기재 사항은 사실과 다름이 없음을 확인합니다.</p>
      <p>${todayKorean()}</p>
      <p class="rd-sign">작성자 <b>${esc(name)}</b> (인)</p>
    </footer>
  </div>`;
}

/* ───────────────────────── 금융 ───────────────────────── */
const FINANCE_TYPES = {
  cash: { label: '입출금·현금', color: '#38bdf8' },
  deposit: { label: '정기예금', color: '#0ea5e9' },
  savings: { label: '적금', color: '#06b6d4' },
  investment: { label: '주식·펀드', color: '#8b5cf6' },
  pension: { label: '연금', color: '#22c55e' },
  realestate: { label: '부동산', color: '#f59e0b' },
  vehicle: { label: '차량', color: '#14b8a6' },
  insurance: { label: '보험·해약환급금', color: '#ec4899' },
  other: { label: '기타 자산', color: '#94a3b8' },
  loan: { label: '대출·부채', color: '#f43f5e' },
};

const financeItems = () => Array.isArray(state.settings.financeItems) ? state.settings.financeItems : [];
const cashflowEntries = () => Array.isArray(state.settings.cashflowEntries) ? state.settings.cashflowEntries : [];
const fixedFlows = () => Array.isArray(state.settings.fixedFlows) ? state.settings.fixedFlows : [];
const projectionEvents = () => Array.isArray(state.settings.projectionEvents) ? state.settings.projectionEvents : [];
const CASHFLOW_CATEGORIES = {
  income: ['급여', '부수입', '이자·배당', '기타 수입'],
  expense: ['식비', '주거·관리비', '교통', '쇼핑', '의료', '교육', '보험', '대출 상환', '저축·투자', '기타 지출'],
};
let financeSection = 'assets';
let projectionYears = Math.min(100, Math.max(1, Math.trunc(Number(localStorage.getItem('careernote-projection-years')) || 10)));
let cashflowMonth = todayStr().slice(0, 7);
let cashflowMode = 'overview';
const won = (n) => `${fmtNum(Math.round(Number(n) || 0))}원`;
const num = (n) => Number(n) || 0;
const daysFromToday = (date) => date ? Math.ceil((new Date(`${date}T00:00:00`) - new Date(`${todayStr()}T00:00:00`)) / 86400000) : null;
const monthsBetween = (from, to) => {
  if (!from || !to) return 0;
  const a = new Date(`${from}T00:00:00`), b = new Date(`${to}T00:00:00`);
  return Math.max(0, Math.round((b - a) / 2629800000));
};
const termDays = (item) => item.startDate && item.maturityDate
  ? Math.max(0, Math.ceil((new Date(`${item.maturityDate}T00:00:00`) - new Date(`${item.startDate}T00:00:00`)) / 86400000))
  : 365;
function interestEstimate(item) {
  const principal = num(item.amount), rate = num(item.rate) / 100, days = termDays(item);
  if (!principal || !rate) return 0;
  if (item.interestMethod === 'compound') return principal * (Math.pow(1 + rate, days / 365) - 1);
  return principal * rate * days / 365;
}
function maturityEstimate(item) {
  const base = num(item.amount);
  if (item.type !== 'savings') return base + interestEstimate(item);
  const months = monthsBetween(item.startDate || todayStr(), item.maturityDate) || 12;
  const monthly = num(item.monthlyContribution);
  const futurePrincipal = base + monthly * months;
  const savingInterest = monthly * (num(item.rate) / 100 / 12) * (months * (months + 1) / 2);
  return futurePrincipal + interestEstimate(item) + savingInterest;
}
function financeMetaLine(item) {
  const meta = FINANCE_TYPES[item.type] || FINANCE_TYPES.cash;
  return [meta.label, item.institution, num(item.rate) ? `연 ${num(item.rate)}%` : '', item.maturityDate ? `만기 ${fmtDate(item.maturityDate)}` : ''].filter(Boolean).join(' · ');
}

/* ───────── 금융 탭 비밀번호 잠금 ─────────
   비밀번호 원문은 저장하지 않고 PBKDF2-SHA256 해시만 settings.financeLock에 보관합니다.
   탭을 떠나거나 새로고침하면 다시 잠깁니다. */
let financeUnlocked = false;
let financeLockMode = 'unlock'; // unlock | change
let financeLockFails = 0;
let financeLockUntil = 0;
const FIN_LOCK_ITER = 150000;
const financeLock = () => (state.settings.financeLock && state.settings.financeLock.hash ? state.settings.financeLock : null);
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function hashFinancePassword(password, saltB64, iter = FIN_LOCK_ITER) {
  const enc = new TextEncoder();
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, key, 256));
}
function viewFinanceLock() {
  const lock = financeLock();
  const setup = !lock || financeLockMode === 'change';
  const head = `<header class="page-head finance-head"><div class="ph-icon">🔒</div><div class="ph-text"><h1>금융</h1><p>자산 정보는 비밀번호를 입력해야 볼 수 있어요.</p></div></header>`;
  if (setup) {
    return `${head}<form class="card finance-lock" id="finance-lock-setup" autocomplete="off">
      <div class="fl-icon">🔐</div>
      <h2>${lock ? '금융 비밀번호 변경' : '금융 비밀번호 설정'}</h2>
      <p class="muted sm">로그인과 별개로, 금융 탭을 열 때마다 입력할 비밀번호를 정해 주세요. (4자 이상)</p>
      <input type="text" name="username" autocomplete="username" value="career-note-finance" hidden>
      <div class="field"><label for="fl-new">새 비밀번호</label><input class="input" id="fl-new" name="pw" type="password" minlength="4" maxlength="64" autocomplete="new-password" required></div>
      <div class="field"><label for="fl-new2">새 비밀번호 확인</label><input class="input" id="fl-new2" name="pw2" type="password" minlength="4" maxlength="64" autocomplete="new-password" required></div>
      <p class="finance-form-status" id="fl-status" role="status" aria-live="polite"></p>
      <div class="finance-form-actions">${lock ? '<button type="button" class="btn btn-ghost" data-action="finance-lock-cancel">취소</button>' : ''}<button class="btn btn-primary" type="submit">저장</button></div>
    </form>`;
  }
  const wait = Math.max(0, Math.ceil((financeLockUntil - Date.now()) / 1000));
  return `${head}<form class="card finance-lock" id="finance-lock-form" autocomplete="off">
    <div class="fl-icon">🔒</div>
    <h2>금융 탭이 잠겨 있어요</h2>
    <p class="muted sm">지정한 금융 비밀번호를 입력하세요.</p>
    <input type="text" name="username" autocomplete="username" value="career-note-finance" hidden>
    <div class="field"><label for="fl-pw">비밀번호</label><input class="input" id="fl-pw" name="pw" type="password" maxlength="64" autocomplete="current-password" required></div>
    <p class="finance-form-status ${wait ? 'error' : ''}" id="fl-status" role="status" aria-live="polite">${wait ? `여러 번 틀렸어요. ${wait}초 뒤에 다시 시도해 주세요.` : ''}</p>
    <div class="finance-form-actions"><button class="btn btn-primary" type="submit">잠금 해제</button></div>
    <button type="button" class="fl-forgot" data-action="finance-lock-forgot">비밀번호를 잊었어요</button>
  </form>`;
}
async function submitFinanceLock(form) {
  const status = $('#fl-status');
  const setStatus = (msg, cls = 'error') => { status.textContent = msg; status.className = `finance-form-status ${cls}`; };
  const fd = Object.fromEntries(new FormData(form));
  const btn = form.querySelector('button[type="submit"]');
  if (form.id === 'finance-lock-setup') {
    const pw = String(fd.pw || '');
    if (pw.length < 4) return setStatus('비밀번호는 4자 이상이어야 해요.');
    if (pw !== fd.pw2) return setStatus('두 비밀번호가 서로 달라요.');
    btn.disabled = true;
    setStatus('저장하고 있어요…', 'saving');
    try {
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      const lock = { salt, hash: await hashFinancePassword(pw, salt), iter: FIN_LOCK_ITER, updatedAt: new Date().toISOString() };
      const settings = { ...state.settings, financeLock: lock };
      await store.saveSettings(settings);
      state.settings = settings;
      financeUnlocked = true;
      financeLockMode = 'unlock';
      render();
      toast('금융 비밀번호를 저장했어요.');
    } catch (err) { btn.disabled = false; setStatus('저장하지 못했어요.'); handleError(err); }
    return;
  }
  const lock = financeLock();
  if (!lock) { render(); return; }
  if (Date.now() < financeLockUntil) return setStatus(`여러 번 틀렸어요. ${Math.ceil((financeLockUntil - Date.now()) / 1000)}초 뒤에 다시 시도해 주세요.`);
  btn.disabled = true;
  const ok = (await hashFinancePassword(String(fd.pw || ''), lock.salt, lock.iter || FIN_LOCK_ITER)) === lock.hash;
  btn.disabled = false;
  if (ok) { financeUnlocked = true; financeLockFails = 0; render(); return; }
  financeLockFails += 1;
  const input = $('#fl-pw');
  input.value = '';
  input.focus();
  if (financeLockFails >= 5) {
    financeLockUntil = Date.now() + 30000;
    financeLockFails = 0;
    return setStatus('5번 틀렸어요. 30초 뒤에 다시 시도해 주세요.');
  }
  setStatus(`비밀번호가 맞지 않아요. (${financeLockFails}/5)`);
}
async function forgotFinanceLock() {
  const ok = await confirmDialog('금융 비밀번호 재설정', '로그인한 Google 계정으로 본인 확인을 한 뒤 새 비밀번호를 정할 수 있어요. 계속할까요?', '본인 확인');
  if (!ok) return;
  try {
    await store.reauth();
    const settings = { ...state.settings, financeLock: null };
    await store.saveSettings(settings);
    state.settings = settings;
    financeUnlocked = false;
    financeLockMode = 'unlock';
    render();
    toast('본인 확인이 끝났어요. 새 비밀번호를 정해 주세요.');
  } catch (err) {
    if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') return;
    if (err?.code === 'auth/user-mismatch') { toast('로그인한 계정과 같은 Google 계정을 선택해 주세요.', 'error'); return; }
    handleError(err);
  }
}

function viewFinance() {
  if (!financeUnlocked) return viewFinanceLock();
  if (financeSection === 'cashflow') return viewCashflow();
  if (financeSection === 'projection') return viewProjection();
  const items = financeItems();
  const assets = items.filter((x) => x.kind !== 'liability');
  const liabilities = items.filter((x) => x.kind === 'liability');
  const totalAssets = sumBy(assets, 'amount');
  const totalLiabilities = sumBy(liabilities, 'amount');
  const netWorth = totalAssets - totalLiabilities;
  const annualIncomeInterest = assets.reduce((sum, item) => sum + num(item.amount) * num(item.rate) / 100, 0);
  const annualLoanInterest = liabilities.reduce((sum, item) => sum + num(item.amount) * num(item.rate) / 100, 0);
  const upcoming = items.map((item) => ({ item, days: daysFromToday(item.maturityDate) })).filter((x) => x.days !== null && x.days >= 0 && x.days <= 90).sort((a, b) => a.days - b.days);
  const groups = Object.entries(FINANCE_TYPES).filter(([key]) => key !== 'loan').map(([key, meta]) => ({
    key, ...meta, amount: sumBy(assets.filter((x) => x.type === key), 'amount'),
  })).filter((x) => x.amount > 0);
  let cursor = 0;
  const slices = groups.map((g) => {
    const start = cursor;
    cursor += totalAssets ? (g.amount / totalAssets) * 100 : 0;
    return `${g.color} ${start}% ${cursor}%`;
  }).join(', ');
  const cards = items.map((item) => {
    const meta = FINANCE_TYPES[item.type] || FINANCE_TYPES.cash;
    const dday = daysFromToday(item.maturityDate);
    const projected = item.kind === 'liability' ? num(item.amount) * num(item.rate) / 1200 : maturityEstimate(item);
    return `<article class="finance-item finance-item-rich">
      <span class="fi-icon" style="--fc:${meta.color}">${item.kind === 'liability' ? '↓' : '↑'}</span>
      <div class="fi-main"><strong class="fi-inline" data-action="finance-inline" data-id="${esc(item.id)}" data-field="name" role="button" tabindex="0" title="클릭해서 이름 수정">${esc(item.name)}</strong><span>${esc(financeMetaLine(item))}</span>
        <div class="fi-chips">${item.maturityDate ? `<em class="${dday !== null && dday <= 30 ? 'urgent' : ''}">${dday < 0 ? '만기 지남' : `D-${dday}`}</em>` : ''}${item.kind === 'liability' && item.repaymentMethod ? `<em>${esc(item.repaymentMethod)}</em>` : ''}${item.type === 'savings' && num(item.monthlyContribution) ? `<em>월 ${won(item.monthlyContribution)}</em>` : ''}</div>
        ${num(item.targetAmount) > 0 && item.kind !== 'liability' ? `<div class="fi-progress"><span style="width:${Math.min(100, num(item.amount) / num(item.targetAmount) * 100)}%"></span></div><small class="fi-goal">목표 ${won(item.targetAmount)} · ${Math.min(100, Math.round(num(item.amount) / num(item.targetAmount) * 100))}%</small>` : ''}
        ${item.memo ? `<p>${esc(item.memo)}</p>` : ''}
      </div>
      <b class="fi-amount fi-inline ${item.kind === 'liability' ? 'debt' : ''}" data-action="finance-inline" data-id="${esc(item.id)}" data-field="amount" role="button" tabindex="0" title="클릭해서 금액 수정">${item.kind === 'liability' ? '−' : ''}${won(item.amount)}</b>
      ${num(item.rate) ? `<small class="fi-interest">${item.kind === 'liability' ? `월 이자 약 ${won(projected)}` : `예상 만기 ${won(projected)}`}</small>` : ''}
      <div class="fi-actions"><button class="icon-btn sm" data-action="finance-edit" data-id="${esc(item.id)}" aria-label="수정">✎</button><button class="icon-btn sm danger" data-action="finance-delete" data-id="${esc(item.id)}" aria-label="삭제">🗑</button></div>
    </article>`;
  }).join('');
  return `
    <header class="page-head finance-head"><div class="ph-icon">💰</div><div class="ph-text"><h1>내 자산</h1><p>자산과 부채를 한눈에 확인하고 순자산의 변화를 관리하세요.</p></div></header>
    ${financeTabs()}
    <div class="finance-stats">
      <section class="finance-stat net"><span>순자산</span><strong>${won(netWorth)}</strong><small>총자산 − 총부채</small></section>
      <section class="finance-stat"><span>총자산</span><strong>${won(totalAssets)}</strong><small>${assets.length}개 항목</small></section>
      <section class="finance-stat debt"><span>총부채</span><strong>${won(totalLiabilities)}</strong><small>${liabilities.length}개 항목</small></section>
    </div>
    <div class="finance-insights">
      <section><span>예상 연 이자수익</span><strong>${won(annualIncomeInterest)}</strong><small>세전 단순 추정</small></section>
      <section><span>예상 연 대출이자</span><strong class="debt">${won(annualLoanInterest)}</strong><small>현재 잔액·금리 기준</small></section>
      <section><span>부채비율</span><strong>${totalAssets ? Math.round(totalLiabilities / totalAssets * 100) : 0}%</strong><small>총부채 ÷ 총자산</small></section>
      <section><span>90일 내 만기</span><strong>${upcoming.length}건</strong><small>${upcoming[0] ? `${esc(upcoming[0].item.name)} D-${upcoming[0].days}` : '예정 없음'}</small></section>
    </div>
    <div class="finance-layout">
      <section class="card finance-overview">
        <div class="section-title"><div><h2>자산 구성</h2><p class="muted sm">현재 평가금액 기준</p></div></div>
        ${totalAssets ? `<div class="allocation"><div class="allocation-chart" style="background:conic-gradient(${slices})"><span>${groups.length}<small>유형</small></span></div><div class="allocation-list">${groups.map((g) => `<div><i style="--fc:${g.color}"></i><span>${g.label}</span><b>${won(g.amount)}</b><em>${Math.round(g.amount / totalAssets * 100)}%</em></div>`).join('')}</div></div>` : '<div class="finance-empty">자산을 등록하면 유형별 비중이 표시됩니다.</div>'}
        ${upcoming.length ? `<div class="maturity-alert"><strong>⏰ 만기 알림</strong>${upcoming.map(({ item, days }) => `<span><b>${esc(item.name)}</b><em>${fmtDate(item.maturityDate)} · D-${days}</em></span>`).join('')}</div>` : ''}
        <div class="section-title finance-list-title"><div><h2>자산·부채 목록</h2><p class="muted sm">${items.length}개 항목</p></div></div>
        <div class="finance-items">${cards || '<div class="finance-empty">아직 등록된 항목이 없습니다.</div>'}</div>
      </section>
      <form class="card finance-form" id="finance-form" autocomplete="off">
        <input type="hidden" name="id" id="finance-id">
        <h2 id="finance-form-title">＋ 항목 추가</h2>
        <p class="muted sm">기본 정보부터 차례로 입력하세요. 마지막에 확인하고 저장합니다.</p>
        <div class="finance-steps" aria-label="입력 진행 단계"><span class="active">1 기본 정보</span><span>2 금리·일정</span><span>3 확인</span></div>
        <div class="finance-step" data-step="0">
        <div class="field"><label for="finance-kind">구분</label><select class="input" id="finance-kind" name="kind"><option value="asset">자산</option><option value="liability">부채</option></select></div>
        <div class="field"><label for="finance-type">유형</label><select class="input" id="finance-type" name="type">${Object.entries(FINANCE_TYPES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></div>
        <div class="field"><label for="finance-name">항목명</label><input class="input" id="finance-name" name="name" placeholder="예: 급여통장, 주택담보대출" required maxlength="40"></div>
        <div class="field"><label for="finance-institution">금융기관</label><input class="input" id="finance-institution" name="institution" placeholder="예: 국민은행, 미래에셋" maxlength="40"></div>
        <div class="field"><label for="finance-amount">현재 금액·잔액</label><div class="unit-wrap"><input class="input" id="finance-amount" name="amount" type="number" min="0" step="any" inputmode="numeric" placeholder="0" required><span>원</span></div></div>
        </div>
        <div class="finance-step" data-step="1" hidden>
        <div class="finance-form-grid">
          <div class="field"><label for="finance-rate">연 이자율</label><div class="unit-wrap"><input class="input" id="finance-rate" name="rate" type="number" min="0" step="0.01" placeholder="0.00"><span>%</span></div></div>
          <div class="field"><label for="finance-interest-method">이자 방식</label><select class="input" id="finance-interest-method" name="interestMethod"><option value="simple">단리</option><option value="compound">복리</option></select></div>
          <div class="field"><label for="finance-start-date">가입·대출일</label><input class="input" id="finance-start-date" name="startDate" type="date"></div>
          <div class="field"><label for="finance-maturity-date">만기일</label><input class="input" id="finance-maturity-date" name="maturityDate" type="date"></div>
          <div class="field"><label for="finance-monthly">월 납입·상환액</label><div class="unit-wrap"><input class="input" id="finance-monthly" name="monthlyContribution" type="number" min="0" step="any" placeholder="0"><span>원</span></div></div>
          <div class="field"><label for="finance-payment-day">월 납입일</label><div class="unit-wrap"><input class="input" id="finance-payment-day" name="paymentDay" type="number" min="1" max="31" step="1" placeholder="25"><span>일</span></div></div>
        </div>
        <div class="field"><label for="finance-repayment">대출 상환방식</label><select class="input" id="finance-repayment" name="repaymentMethod"><option value="">해당 없음</option><option>만기일시상환</option><option>원리금균등상환</option><option>원금균등상환</option><option>마이너스통장</option></select></div>
        <div class="field"><label for="finance-rate-note">금리 조건</label><input class="input" id="finance-rate-note" name="rateNote" placeholder="예: 고정금리, 6개월 변동, 우대금리 포함" maxlength="80"></div>
        <div class="field"><label for="finance-target">목표 금액</label><div class="unit-wrap"><input class="input" id="finance-target" name="targetAmount" type="number" min="0" step="any" placeholder="선택 입력"><span>원</span></div></div>
        <div class="field"><label for="finance-memo">메모</label><textarea class="input" id="finance-memo" name="memo" placeholder="중도해지 조건, 자동이체, 우대 조건 등" maxlength="300" rows="3"></textarea></div>
        </div>
        <div class="finance-step" data-step="2" hidden><h3>입력 내용 확인</h3><div id="finance-review" class="finance-review"></div><p class="muted sm">예상 이자는 세전 추정치이며 실제 지급액과 다를 수 있습니다.</p></div>
        <p class="finance-form-status" id="finance-form-status" role="status" aria-live="polite"></p>
        <div class="finance-form-actions"><button type="button" class="btn btn-ghost" data-action="finance-cancel" id="finance-cancel" hidden>취소</button><button type="button" class="btn btn-ghost" data-action="finance-prev" id="finance-prev" hidden>이전</button><button type="button" class="btn btn-primary" data-action="finance-next" id="finance-next">다음</button><button class="btn btn-primary" type="button" data-action="finance-save" id="finance-save" hidden>저장</button></div>
        <p class="finance-privacy">🔒 계좌번호, 비밀번호, 인증정보는 입력하지 마세요.</p>
      </form>
    </div>`;
}

function financeTabs() {
  return `<nav class="finance-tabs" aria-label="금융 메뉴"><button type="button" class="${financeSection === 'assets' ? 'active' : ''}" data-action="finance-section" data-section="assets">자산 현황</button><button type="button" class="${financeSection === 'cashflow' ? 'active' : ''}" data-action="finance-section" data-section="cashflow">현금흐름</button><button type="button" class="${financeSection === 'projection' ? 'active' : ''}" data-action="finance-section" data-section="projection">미래 자산</button><span class="finance-tabs-spacer"></span><button type="button" class="finance-lock-btn" data-action="finance-lock-change">🔑 비밀번호 변경</button><button type="button" class="finance-lock-btn" data-action="finance-lock-now">🔒 잠그기</button></nav>`;
}

function projectionEventDate(event, year) {
  if (!event.date) return '';
  if (event.recurrence !== 'yearly') return Number(event.date.slice(0, 4)) === year ? event.date : '';
  if (year < Number(event.date.slice(0, 4)) || (event.endYear && year > Number(event.endYear))) return '';
  const monthDay = event.date.slice(5);
  const month = Number(monthDay.slice(0, 2));
  const day = Math.min(Number(monthDay.slice(3)), new Date(year, month, 0).getDate());
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function retirementDate() {
  const birthDate = state.settings.birthDate;
  const age = Number(state.settings.retirementAge);
  if (!birthDate || !Number.isInteger(age) || age < 18 || age > 100) return '';
  const year = Number(birthDate.slice(0, 4)) + age;
  const month = Number(birthDate.slice(5, 7));
  const day = Math.min(Number(birthDate.slice(8, 10)), new Date(year, month, 0).getDate());
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function calculateProjection(yearCount = projectionYears) {
  const start = todayStr();
  const retirement = retirementDate();
  const startYear = Number(start.slice(0, 4));
  const assets = sumBy(financeItems().filter((item) => item.kind !== 'liability'), 'amount');
  const liabilities = sumBy(financeItems().filter((item) => item.kind === 'liability'), 'amount');
  let balance = assets - liabilities;
  const rows = [];
  for (let year = startYear; year < startYear + yearCount; year++) {
    let income = 0, expense = 0, transfer = 0;
    for (let month = 1; month <= 12; month++) {
      const monthKey = `${year}-${String(month).padStart(2, '0')}`;
      if (monthKey < start.slice(0, 7)) continue;
      for (const item of monthlyFixedFlows(monthKey)) {
        if (item.date <= start) continue;
        if (state.settings.stopSalaryAtRetirement && retirement && item.kind === 'income' && item.category === '급여' && item.date >= retirement) continue;
        if (item.kind === 'income') income += num(item.amount);
        else if (item.category === '저축·투자') transfer += num(item.amount);
        else expense += num(item.amount);
      }
    }
    for (const item of cashflowEntries()) {
      if (!item.date || item.date <= start || Number(item.date.slice(0, 4)) !== year) continue;
      if (item.kind === 'income') income += num(item.amount);
      else if (item.category === '저축·투자') transfer += num(item.amount);
      else expense += num(item.amount);
    }
    for (const event of projectionEvents()) {
      const date = projectionEventDate(event, year);
      if (!date || date <= start) continue;
      if (event.kind === 'income') income += num(event.amount);
      else expense += num(event.amount);
    }
    balance += income - expense;
    rows.push({ year, income, expense, transfer, change: income - expense, balance });
  }
  return { initial: assets - liabilities, rows };
}

function viewProjection() {
  const { initial, rows } = calculateProjection();
  const birthDate = state.settings.birthDate || '';
  const retirement = retirementDate();
  const retirementYear = retirement ? Number(retirement.slice(0, 4)) : 0;
  const ageAtYearEnd = (year) => birthDate ? year - Number(birthDate.slice(0, 4)) : null;
  const last = rows.at(-1);
  const min = Math.min(initial, ...rows.map((row) => row.balance));
  const max = Math.max(initial, ...rows.map((row) => row.balance));
  const range = max - min || 1;
  const events = projectionEvents().slice().sort((a, b) => a.date.localeCompare(b.date));
  return `<header class="page-head finance-head"><div class="ph-icon">📈</div><div class="ph-text"><h1>미래 자산</h1><p>현재 순자산과 예정된 현금흐름을 연결한 연도별 추정입니다.</p></div></header>
    ${financeTabs()}
    <div class="projection-controls"><div><strong>예측 기간</strong><span>오늘 이후의 거래부터 계산</span></div><label class="projection-year-field"><input class="input" id="projection-years" type="number" min="1" max="100" step="1" required inputmode="numeric" aria-label="예측 기간 (년)" value="${projectionYears}"><span>년</span></label></div>
    <div class="projection-birth projection-retirement"><div><strong>퇴직 계획</strong><span>${retirement ? `만 ${state.settings.retirementAge}세 · ${retirement} 퇴직 예정` : '생년월일과 목표 퇴직 나이를 입력해 주세요.'}</span></div><label for="projection-birth-date">생년월일<input class="input" id="projection-birth-date" type="date" value="${esc(birthDate)}" max="${todayStr()}"></label><label for="projection-retirement-age">목표 퇴직 나이 (만)<input class="input" id="projection-retirement-age" type="number" min="18" max="100" step="1" value="${esc(state.settings.retirementAge)}"></label><label class="projection-stop-salary"><input type="checkbox" id="projection-stop-salary" ${state.settings.stopSalaryAtRetirement ? 'checked' : ''}>퇴직일 이후 고정수입 ‘급여’ 제외</label><button type="button" class="btn btn-ghost" data-action="projection-birth-save">퇴직 계획 저장</button></div>
    <div class="finance-stats"><section class="finance-stat"><span>현재 순자산</span><strong>${won(initial)}</strong></section><section class="finance-stat net"><span>${last.year}년 말 예상 자산</span><strong>${won(last.balance)}</strong><small>미래 수입 − 지출 누적</small></section><section class="finance-stat"><span>예상 변화</span><strong>${last.change >= 0 ? '+' : ''}${won(last.balance - initial)}</strong></section></div>
    <section class="card projection-chart-card"><h2>연도별 자산 흐름</h2><div class="projection-chart" role="img" aria-label="연도별 예상 자산 그래프">${rows.map((row) => `<div class="projection-column ${row.year === retirementYear ? 'retirement-year' : ''}" title="${row.year}년 말${birthDate ? ` · 만 ${ageAtYearEnd(row.year)}세` : ''} · ${won(row.balance)}"><strong>${won(row.balance)}</strong><div class="projection-track"><span style="height:${Math.max(6, (row.balance - min) / range * 90 + 6)}%"></span></div><small>${row.year}년${birthDate ? `<br>만 ${ageAtYearEnd(row.year)}세` : ''}${row.year === retirementYear ? '<br>퇴직 예정' : ''}</small></div>`).join('')}</div></section>
    <div class="finance-layout projection-layout"><section class="card"><h2>연도별 상세</h2><div class="projection-table-wrap"><table class="projection-table"><thead><tr><th>연도 · 연말 만 나이</th><th>예상 수입</th><th>예상 지출</th><th>연간 변화</th><th>연말 예상 자산</th></tr></thead><tbody>${rows.map((row) => `<tr class="${row.year === retirementYear ? 'retirement-row' : ''}"><th>${row.year}년 <span class="projection-age">${birthDate ? `만 ${ageAtYearEnd(row.year)}세` : '나이 미설정'}</span>${row.year === retirementYear ? '<span class="retirement-tag">퇴직 예정</span>' : ''}</th><td>${won(row.income)}</td><td>${won(row.expense)}</td><td class="${row.change < 0 ? 'negative' : 'positive'}">${row.change >= 0 ? '+' : ''}${won(row.change)}</td><td><strong>${won(row.balance)}</strong></td></tr>`).join('')}</tbody></table></div><p class="muted sm projection-note">현재 자산·부채 잔액을 시작점으로 고정수입·고정지출, 미래 날짜의 일반 거래, 아래 추가 항목을 합산합니다. 저축·투자는 자산 간 이동으로 보고 지출에서 제외합니다. 이미 자산 잔액에 반영된 과거 거래는 다시 더하지 않습니다. 같은 수당을 일반 거래와 추가 일정에 모두 입력하면 중복 합산됩니다.</p><p class="muted sm projection-note">대출 원금 감소, 투자 수익, 물가·세금 변화는 자동 추정하지 않습니다. 대출 상환액은 현금 유출로 반영되므로 실제 순자산과 차이가 날 수 있습니다.</p></section>
    <div class="projection-side"><form class="card projection-form" id="projection-form" autocomplete="off"><input type="hidden" id="projection-id" name="id"><h2 id="projection-form-title">＋ 특별 수입·지출</h2><p class="muted sm">성과급, 명절상여금, 정근수당 등을 일정에 추가하세요.</p><div class="field"><label for="projection-kind">구분</label><select class="input" id="projection-kind" name="kind"><option value="income">수입</option><option value="expense">지출</option></select></div><div class="field"><label for="projection-title">항목명</label><input class="input" id="projection-title" name="title" list="projection-suggestions" maxlength="60" placeholder="예: 성과급" required><datalist id="projection-suggestions"><option value="성과급"><option value="설 명절상여금"><option value="추석 명절상여금"><option value="정근수당"><option value="정근수당 가산금"></datalist></div><div class="field"><label for="projection-amount">예상 금액</label><div class="unit-wrap"><input class="input" id="projection-amount" name="amount" type="number" min="1" step="any" inputmode="numeric" required><span>원</span></div></div><div class="field"><label for="projection-date">예정일</label><input class="input" id="projection-date" name="date" type="date" required></div><div class="field"><label for="projection-recurrence">반복</label><select class="input" id="projection-recurrence" name="recurrence"><option value="once">한 번만</option><option value="yearly">매년 같은 월·일</option></select></div><div class="field"><label for="projection-end-year">반복 종료 연도</label><input class="input" id="projection-end-year" name="endYear" type="number" min="2026" max="2100" step="1" placeholder="비우면 계속 반복"></div><p class="finance-form-status" id="projection-status" role="status" aria-live="polite"></p><div class="finance-form-actions"><button type="button" class="btn btn-ghost" id="projection-cancel" data-action="projection-cancel" hidden>취소</button><button type="button" class="btn btn-primary" id="projection-save" data-action="projection-save">저장</button></div></form>
    <section class="card projection-events"><h2>추가 일정 <small>${events.length}건</small></h2>${events.map((event) => `<article><div><strong>${esc(event.title)}</strong><small>${esc(event.date)} · ${event.recurrence === 'yearly' ? `매년 반복${event.endYear ? ` ~${esc(event.endYear)}년` : ''}` : '1회'} · ${event.kind === 'income' ? '수입' : '지출'}</small></div><b class="${event.kind}">${event.kind === 'income' ? '+' : '−'}${won(event.amount)}</b><button type="button" class="icon-btn sm" data-action="projection-edit" data-id="${esc(event.id)}" aria-label="수정">✎</button><button type="button" class="icon-btn sm danger" data-action="projection-delete" data-id="${esc(event.id)}" aria-label="삭제">🗑</button></article>`).join('') || '<p class="muted sm">추가 일정이 없습니다.</p>'}</section></div></div>`;
}

async function saveProjectionBirthDate() {
  const input = $('#projection-birth-date');
  const ageInput = $('#projection-retirement-age');
  if (!input.reportValidity() || !ageInput.reportValidity()) return;
  const button = $('[data-action="projection-birth-save"]');
  button.disabled = true;
  try {
    const settings = { ...state.settings, birthDate: input.value, retirementAge: Number(ageInput.value), stopSalaryAtRetirement: $('#projection-stop-salary').checked };
    await store.saveSettings(settings);
    state.settings = settings;
    const year = Number(input.value.slice(0, 4)) + settings.retirementAge;
    const neededYears = year - Number(todayStr().slice(0, 4)) + 1;
    if (input.value && neededYears > projectionYears) projectionYears = Math.min(100, neededYears);
    localStorage.setItem('careernote-projection-years', String(projectionYears));
    render();
    toast(input.value ? '퇴직 계획을 저장했어요.' : '퇴직 나이를 저장했어요. 생년월일을 입력하면 예정 연도가 표시됩니다.');
  } catch (error) { handleError(error); button.disabled = false; }
}

function editProjectionEvent(id) {
  const event = projectionEvents().find((item) => item.id === id);
  if (!event) return;
  ['id', 'kind', 'title', 'amount', 'date', 'recurrence', 'endYear'].forEach((key) => { $(`#projection-${key === 'endYear' ? 'end-year' : key}`).value = event[key] ?? ''; });
  $('#projection-form-title').textContent = '일정 수정';
  $('#projection-cancel').hidden = false;
  $('#projection-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function saveProjectionEvent() {
  const form = $('#projection-form');
  if (!form.reportValidity()) return;
  const data = Object.fromEntries(new FormData(form));
  const status = $('#projection-status');
  if (data.recurrence === 'yearly' && data.endYear && Number(data.endYear) < Number(data.date.slice(0, 4))) { status.textContent = '반복 종료 연도를 예정일 이후로 입력해 주세요.'; status.className = 'finance-form-status error'; return; }
  const item = { id: data.id || `event-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind: data.kind, title: data.title.trim(), amount: Number(data.amount), date: data.date, recurrence: data.recurrence, endYear: data.recurrence === 'yearly' ? data.endYear : '' };
  const next = data.id ? projectionEvents().map((entry) => entry.id === data.id ? item : entry) : [...projectionEvents(), item];
  const button = $('#projection-save'); button.disabled = true; status.textContent = '저장 중…';
  try { const settings = { ...state.settings, projectionEvents: next }; await store.saveSettings(settings); state.settings = settings; render(); toast('미래 자산 일정을 저장했어요.'); }
  catch (error) { handleError(error); status.textContent = `저장 실패: ${error.message}`; button.disabled = false; }
}

async function deleteProjectionEvent(id) {
  const item = projectionEvents().find((entry) => entry.id === id);
  if (!item || !await confirmDialog('일정 삭제', `“${item.title}” 일정을 삭제할까요?`)) return;
  try { const settings = { ...state.settings, projectionEvents: projectionEvents().filter((entry) => entry.id !== id) }; await store.saveSettings(settings); state.settings = settings; render(); toast('일정을 삭제했어요.'); }
  catch (error) { handleError(error); }
}

function cashflowMonthShift(delta) {
  const [year, month] = cashflowMonth.split('-').map(Number);
  const date = new Date(year, month - 1 + delta, 1);
  cashflowMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  render();
}

function cashflowTabs() {
  return `<nav class="cashflow-tabs" aria-label="현금흐름 메뉴">${[['overview', '월별 현황'], ['income', '고정수입'], ['expense', '고정지출']].map(([mode, label]) => `<button type="button" class="${cashflowMode === mode ? 'active' : ''}" data-action="cashflow-mode" data-mode="${mode}">${label}</button>`).join('')}</nav>`;
}

function monthlyFixedFlows(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return fixedFlows().filter((entry) => (!entry.startMonth || entry.startMonth <= monthKey) && (!entry.endMonth || entry.endMonth >= monthKey)).map((entry) => ({ ...entry, date: `${monthKey}-${String(Math.min(lastDay, Math.max(1, Number(entry.day) || 1))).padStart(2, '0')}`, fixed: true }));
}

function viewCashflow() {
  if (cashflowMode !== 'overview') return viewFixedFlows(cashflowMode);
  const entries = cashflowEntries();
  const monthly = [...entries.filter((entry) => entry.date?.startsWith(cashflowMonth)), ...monthlyFixedFlows(cashflowMonth)].sort((a, b) => b.date.localeCompare(a.date));
  const income = sumBy(monthly.filter((entry) => entry.kind === 'income'), 'amount');
  const expense = sumBy(monthly.filter((entry) => entry.kind === 'expense'), 'amount');
  const expenses = CASHFLOW_CATEGORIES.expense.map((category) => ({ category, amount: sumBy(monthly.filter((entry) => entry.kind === 'expense' && entry.category === category), 'amount') })).filter((item) => item.amount > 0).sort((a, b) => b.amount - a.amount);
  const [year, month] = cashflowMonth.split('-').map(Number);
  const trend = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(year, month - 6 + index, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const list = [...entries.filter((entry) => entry.date?.startsWith(key)), ...monthlyFixedFlows(key)];
    return { label: `${date.getMonth() + 1}월`, income: sumBy(list.filter((entry) => entry.kind === 'income'), 'amount'), expense: sumBy(list.filter((entry) => entry.kind === 'expense'), 'amount') };
  });
  const maximum = Math.max(1, ...trend.flatMap((item) => [item.income, item.expense]));
  return `
    <header class="page-head finance-head"><div class="ph-icon">💸</div><div class="ph-text"><h1>현금흐름</h1><p>매달 들어오고 나간 돈을 기록하고 흐름을 확인하세요.</p></div></header>
    ${financeTabs()}
    ${cashflowTabs()}
    <p class="muted sm cashflow-note">월별 합계에는 고정수입·고정지출 예정액이 포함됩니다. 실제 거래를 따로 기록하면 중복 합산됩니다.</p>
    <div class="cashflow-month"><button type="button" class="icon-btn" data-action="cashflow-prev" aria-label="이전 달">‹</button><strong>${year}년 ${month}월</strong><button type="button" class="icon-btn" data-action="cashflow-next" aria-label="다음 달">›</button></div>
    <div class="finance-stats cashflow-stats"><section class="finance-stat"><span>수입</span><strong>${won(income)}</strong></section><section class="finance-stat debt"><span>지출</span><strong>${won(expense)}</strong></section><section class="finance-stat net"><span>이번 달 잔액</span><strong>${won(income - expense)}</strong><small>수입 − 지출</small></section></div>
    <div class="finance-layout cashflow-layout"><div class="cashflow-content">
      <section class="card"><h2>최근 6개월 흐름</h2><div class="cashflow-legend"><span>● 수입</span><span>● 지출</span></div><div class="cashflow-chart">${trend.map((item) => `<div class="cashflow-column"><div class="cashflow-bars" title="${item.label}: 수입 ${won(item.income)}, 지출 ${won(item.expense)}"><i style="height:${item.income ? Math.max(4, item.income / maximum * 100) : 0}%"></i><b style="height:${item.expense ? Math.max(4, item.expense / maximum * 100) : 0}%"></b></div><small>${item.label}</small></div>`).join('')}</div></section>
      <section class="card"><h2>지출 카테고리</h2>${expenses.length ? `<div class="cashflow-categories">${expenses.map((item) => `<div><span>${esc(item.category)}</span><div><i style="width:${item.amount / expense * 100}%"></i></div><strong>${won(item.amount)}</strong></div>`).join('')}</div>` : '<p class="muted sm">선택한 달의 지출이 없습니다.</p>'}</section>
      <section class="card"><h2>거래 내역 <small>${monthly.length}건</small></h2><div class="cashflow-list">${monthly.map((entry) => `<article class="cashflow-entry"><time>${esc(entry.date)}</time><div><strong>${esc(entry.title)}${entry.fixed ? ' <em class="fixed-badge">고정 예정</em>' : ''}</strong><small>${esc(entry.category)}${entry.memo ? ` · ${esc(entry.memo)}` : ''}</small></div><b class="${entry.kind}">${entry.kind === 'income' ? '+' : '−'}${won(entry.amount)}</b><button type="button" class="icon-btn sm" data-action="${entry.fixed ? 'fixed-edit' : 'cashflow-edit'}" data-id="${esc(entry.id)}" ${entry.fixed ? `data-mode="${entry.kind}"` : ''} aria-label="수정">✎</button><button type="button" class="icon-btn sm danger" data-action="${entry.fixed ? 'fixed-delete' : 'cashflow-delete'}" data-id="${esc(entry.id)}" aria-label="삭제">🗑</button></article>`).join('') || '<p class="muted sm">아직 기록된 거래가 없습니다.</p>'}</div></section>
    </div><form class="card cashflow-form" id="cashflow-form" autocomplete="off"><input type="hidden" name="id" id="cashflow-id"><h2 id="cashflow-form-title">＋ 거래 추가</h2><div class="field"><label for="cashflow-kind">구분</label><select class="input" id="cashflow-kind" name="kind"><option value="expense">지출</option><option value="income">수입</option></select></div><div class="field"><label for="cashflow-date">날짜</label><input class="input" type="date" id="cashflow-date" name="date" value="${cashflowMonth === todayStr().slice(0, 7) ? todayStr() : `${cashflowMonth}-01`}" required></div><div class="field"><label for="cashflow-category">카테고리</label><select class="input" id="cashflow-category" name="category">${CASHFLOW_CATEGORIES.expense.map((category) => `<option>${category}</option>`).join('')}</select></div><div class="field"><label for="cashflow-title">내용</label><input class="input" id="cashflow-title" name="title" maxlength="60" placeholder="예: 점심 식사" required></div><div class="field"><label for="cashflow-amount">금액</label><div class="unit-wrap"><input class="input" id="cashflow-amount" name="amount" type="number" min="1" step="any" inputmode="numeric" placeholder="0" required><span>원</span></div></div><div class="field"><label for="cashflow-memo">메모</label><input class="input" id="cashflow-memo" name="memo" maxlength="100" placeholder="선택 입력"></div><p class="finance-form-status" id="cashflow-status" role="status" aria-live="polite"></p><div class="finance-form-actions"><button type="button" class="btn btn-ghost" data-action="cashflow-cancel" id="cashflow-cancel" hidden>취소</button><button type="button" class="btn btn-primary" data-action="cashflow-save" id="cashflow-save">저장</button></div><p class="muted sm">현금흐름 기록은 자산 잔액에 자동 반영되지 않습니다.</p></form></div>`;
}

function viewFixedFlows(kind) {
  const isIncome = kind === 'income';
  const label = isIncome ? '고정수입' : '고정지출';
  const items = fixedFlows().filter((entry) => entry.kind === kind).sort((a, b) => Number(a.day) - Number(b.day));
  const active = monthlyFixedFlows(cashflowMonth).filter((entry) => entry.kind === kind);
  return `<header class="page-head finance-head"><div class="ph-icon">${isIncome ? '💵' : '🧾'}</div><div class="ph-text"><h1>${label}</h1><p>매월 반복되는 ${isIncome ? '수입' : '지출'}을 등록하고 예정액을 확인하세요.</p></div></header>
    ${financeTabs()}${cashflowTabs()}
    ${!isIncome ? `<div class="fixed-import"><div><strong>고정지출 파일 가져오기</strong><span>제공한 목록 파일을 선택하면 본인 계정에 일괄 저장합니다.</span></div><button type="button" class="btn btn-ghost" data-action="fixed-import">파일 가져오기</button><input type="file" id="fixed-import-file" accept=".json,application/json" hidden></div>` : ''}
    <section class="finance-stat fixed-total"><span>${cashflowMonth.replace('-', '년 ')}월 예정 ${label}</span><strong>${won(sumBy(active, 'amount'))}</strong><small>${active.length}건 · 실제 입출금 여부와 무관한 예정액</small></section>
    <div class="finance-layout cashflow-layout"><section class="card"><h2>등록된 ${label} <small>${items.length}건</small></h2><div class="cashflow-list">${items.map((entry) => `<article class="cashflow-entry fixed-entry"><time>매월 ${esc(entry.day)}일</time><div><strong>${esc(entry.title)}</strong><small>${esc(entry.category)}${entry.startMonth ? ` · ${esc(entry.startMonth)}부터` : ''}${entry.endMonth ? ` · ${esc(entry.endMonth)}까지` : ''}</small></div><b class="${kind}">${kind === 'income' ? '+' : '−'}${won(entry.amount)}</b><button type="button" class="icon-btn sm" data-action="fixed-edit" data-id="${esc(entry.id)}" aria-label="수정">✎</button><button type="button" class="icon-btn sm danger" data-action="fixed-delete" data-id="${esc(entry.id)}" aria-label="삭제">🗑</button></article>`).join('') || `<p class="muted sm">등록된 ${label}이 없습니다.</p>`}</div></section>
    <form class="card cashflow-form" id="fixed-form" autocomplete="off"><input type="hidden" id="fixed-id" name="id"><h2 id="fixed-form-title">＋ ${label} 추가</h2><div class="field"><label for="fixed-title">내용</label><input class="input" id="fixed-title" name="title" maxlength="60" placeholder="${isIncome ? '예: 월급' : '예: 월세, 통신비'}" required></div><div class="field"><label for="fixed-category">카테고리</label><select class="input" id="fixed-category" name="category">${CASHFLOW_CATEGORIES[kind].map((category) => `<option>${category}</option>`).join('')}</select></div><div class="field"><label for="fixed-amount">월 금액</label><div class="unit-wrap"><input class="input" id="fixed-amount" name="amount" type="number" min="1" step="any" inputmode="numeric" required><span>원</span></div></div><div class="field"><label for="fixed-day">매월 예정일</label><div class="unit-wrap"><input class="input" id="fixed-day" name="day" type="number" min="1" max="31" step="1" value="1" required><span>일</span></div></div><div class="finance-form-grid"><div class="field"><label for="fixed-start">시작 월</label><input class="input" id="fixed-start" name="startMonth" type="month" value="${todayStr().slice(0, 7)}"></div><div class="field"><label for="fixed-end">종료 월</label><input class="input" id="fixed-end" name="endMonth" type="month"></div></div><div class="field"><label for="fixed-memo">메모</label><input class="input" id="fixed-memo" name="memo" maxlength="100" placeholder="선택 입력"></div><p class="finance-form-status" id="fixed-status" role="status" aria-live="polite"></p><div class="finance-form-actions"><button type="button" class="btn btn-ghost" id="fixed-cancel" data-action="fixed-cancel" hidden>취소</button><button type="button" class="btn btn-primary" id="fixed-save" data-action="fixed-save">저장</button></div></form></div>`;
}

function editFixedFlow(id) {
  const entry = fixedFlows().find((item) => item.id === id);
  if (!entry) return;
  cashflowMode = entry.kind;
  render();
  ['id', 'title', 'category', 'amount', 'day', 'startMonth', 'endMonth', 'memo'].forEach((key) => {
    const field = { startMonth: 'start', endMonth: 'end' }[key] || key;
    $(`#fixed-${field}`).value = entry[key] ?? '';
  });
  $('#fixed-form-title').textContent = `${entry.kind === 'income' ? '고정수입' : '고정지출'} 수정`;
  $('#fixed-cancel').hidden = false;
  $('#fixed-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function saveFixedFlow() {
  const form = $('#fixed-form');
  if (!form.reportValidity()) return;
  const fd = Object.fromEntries(new FormData(form));
  const status = $('#fixed-status');
  if (fd.startMonth && fd.endMonth && fd.endMonth < fd.startMonth) { status.textContent = '종료 월은 시작 월 이후로 입력해 주세요.'; status.className = 'finance-form-status error'; return; }
  const item = { id: fd.id || `fixed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind: cashflowMode, title: fd.title.trim(), category: fd.category, amount: Number(fd.amount), day: Number(fd.day), startMonth: fd.startMonth, endMonth: fd.endMonth, memo: fd.memo.trim() };
  const next = fd.id ? fixedFlows().map((entry) => entry.id === fd.id ? item : entry) : [...fixedFlows(), item];
  const button = $('#fixed-save');
  button.disabled = true;
  status.textContent = '저장 중…';
  try { const settings = { ...state.settings, fixedFlows: next }; await store.saveSettings(settings); state.settings = settings; render(); toast('고정 항목을 저장했어요.'); }
  catch (error) { handleError(error); status.textContent = `저장 실패: ${error.message}`; button.disabled = false; }
}

async function deleteFixedFlow(id) {
  const entry = fixedFlows().find((item) => item.id === id);
  if (!entry || !await confirmDialog('고정 항목 삭제', `“${entry.title}” 반복 항목을 삭제할까요?`)) return;
  try { const settings = { ...state.settings, fixedFlows: fixedFlows().filter((item) => item.id !== id) }; await store.saveSettings(settings); state.settings = settings; render(); toast('고정 항목을 삭제했어요.'); }
  catch (error) { handleError(error); }
}

async function importUserFixedExpenses(file) {
  if (!file) return;
  let rows;
  try { rows = JSON.parse(await file.text()); }
  catch { toast('JSON 파일을 읽을 수 없습니다.', 'error'); return; }
  if (!Array.isArray(rows) || !rows.length || rows.length > 200 || rows.some((row) => !Array.isArray(row) || row.length < 2 || typeof row[0] !== 'string' || !Number.isFinite(Number(row[1])) || Number(row[1]) <= 0)) {
    toast('고정지출 파일 형식을 확인해 주세요.', 'error'); return;
  }
  const existing = fixedFlows();
  const startMonth = todayStr().slice(0, 7);
  const additions = rows.map(([title, tenThousands, category], index) => ({
    id: `import-fixed-${index + 1}-${title.slice(0, 20)}`, kind: 'expense', title: title.slice(0, 60), category: CASHFLOW_CATEGORIES.expense.includes(category) ? category : '기타 지출', amount: Math.round(Number(tenThousands) * 10000),
    day: 1, startMonth, endMonth: '', memo: '제공한 고정지출 표에서 가져옴 · 납입일 확인 필요',
  })).filter((item) => !existing.some((entry) => entry.id === item.id || (entry.kind === 'expense' && entry.title === item.title && Number(entry.amount) === item.amount)));
  if (!additions.length) { toast('이미 모두 등록되어 있어요.'); return; }
  const confirmed = await confirmDialog('고정지출 일괄 등록', `${additions.length}건, 월 ${won(sumBy(additions, 'amount'))}을 등록할까요? 납입일은 매월 1일로 설정됩니다.`, '등록');
  if (!confirmed) return;
  const button = $('[data-action="fixed-import"]');
  button.disabled = true;
  try {
    const settings = { ...state.settings, fixedFlows: [...existing, ...additions] };
    await store.saveSettings(settings);
    state.settings = settings;
    cashflowMonth = startMonth;
    render();
    toast(`고정지출 ${additions.length}건을 등록했어요.`);
  } catch (error) { handleError(error); button.disabled = false; }
}

function syncCashflowCategories(selected = '') {
  const kind = $('#cashflow-kind').value;
  $('#cashflow-category').innerHTML = CASHFLOW_CATEGORIES[kind].map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join('');
  if (selected) $('#cashflow-category').value = selected;
}

function editCashflowEntry(id) {
  const entry = cashflowEntries().find((item) => item.id === id);
  if (!entry) return;
  ['id', 'kind', 'date', 'title', 'amount', 'memo'].forEach((key) => { $(`#cashflow-${key}`).value = entry[key] || ''; });
  syncCashflowCategories(entry.category);
  $('#cashflow-form-title').textContent = '거래 수정';
  $('#cashflow-cancel').hidden = false;
  $('#cashflow-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function saveCashflowEntry(form) {
  if (!form.reportValidity()) return;
  const fd = Object.fromEntries(new FormData(form));
  const item = { id: fd.id || `flow-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind: fd.kind, date: fd.date, category: fd.category, title: fd.title.trim(), amount: Number(fd.amount), memo: fd.memo.trim() };
  if (!item.title || !Number.isFinite(item.amount) || item.amount <= 0) return;
  const entries = cashflowEntries();
  const next = fd.id ? entries.map((entry) => entry.id === fd.id ? item : entry) : [...entries, item];
  const button = $('#cashflow-save'), status = $('#cashflow-status');
  button.disabled = true;
  status.textContent = '저장 중…';
  try {
    const nextSettings = { ...state.settings, cashflowEntries: next };
    await store.saveSettings(nextSettings);
    state.settings = nextSettings;
    cashflowMonth = item.date.slice(0, 7);
    render();
    toast(fd.id ? '거래를 수정했어요.' : '거래를 추가했어요.');
  } catch (error) { handleError(error); status.textContent = `저장 실패: ${error.message}`; button.disabled = false; }
}

async function deleteCashflowEntry(id) {
  const entry = cashflowEntries().find((item) => item.id === id);
  if (!entry || !await confirmDialog('거래 삭제', `“${entry.title}” 기록을 삭제할까요?`)) return;
  try {
    const nextSettings = { ...state.settings, cashflowEntries: cashflowEntries().filter((item) => item.id !== id) };
    await store.saveSettings(nextSettings);
    state.settings = nextSettings;
    render();
    toast('거래를 삭제했어요.');
  } catch (error) { handleError(error); }
}

function editFinanceItem(id) {
  const item = financeItems().find((x) => x.id === id);
  if (!item) return;
  ['id', 'kind', 'type', 'name', 'institution', 'amount', 'rate', 'interestMethod', 'startDate', 'maturityDate', 'monthlyContribution', 'paymentDay', 'repaymentMethod', 'rateNote', 'targetAmount', 'memo'].forEach((key) => {
    const el = $(`#finance-${key === 'monthlyContribution' ? 'monthly' : key === 'repaymentMethod' ? 'repayment' : key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`);
    const optionalNumber = ['rate', 'monthlyContribution', 'paymentDay', 'targetAmount'].includes(key);
    if (el) el.value = optionalNumber && !num(item[key]) ? '' : (item[key] ?? '');
  });
  $('#finance-form-title').textContent = '항목 수정';
  $('#finance-cancel').hidden = false;
  showFinanceStep(0);
  $('#finance-name').focus();
}

let financeStep = 0;
function showFinanceStep(step) {
  financeStep = Math.max(0, Math.min(2, step));
  $$('.finance-step', $('#finance-form')).forEach((el, i) => { el.hidden = i !== financeStep; });
  $$('.finance-steps span', $('#finance-form')).forEach((el, i) => { el.classList.toggle('active', i === financeStep); el.classList.toggle('done', i < financeStep); });
  $('#finance-prev').hidden = financeStep === 0;
  $('#finance-next').hidden = financeStep === 2;
  $('#finance-save').hidden = financeStep !== 2;
  const status = $('#finance-form-status');
  status.textContent = '';
  status.className = 'finance-form-status';
  if (financeStep === 2) renderFinanceReview();
  $('#finance-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderFinanceReview() {
  const fd = Object.fromEntries(new FormData($('#finance-form')));
  const values = [
    ['구분', fd.kind === 'liability' ? '부채' : '자산'], ['유형', FINANCE_TYPES[fd.type]?.label || '대출·부채'],
    ['항목명', fd.name], ['금융기관', fd.institution], ['현재 금액', won(fd.amount)],
    ['연 이자율', fd.rate ? `${fd.rate}%` : '미입력'], ['가입·대출일', fd.startDate], ['만기일', fd.maturityDate],
    ['월 납입·상환액', fd.monthlyContribution ? won(fd.monthlyContribution) : ''], ['상환방식', fd.repaymentMethod],
    ['목표 금액', fd.targetAmount ? won(fd.targetAmount) : ''], ['메모', fd.memo],
  ].filter(([, value]) => value);
  $('#finance-review').innerHTML = values.map(([label, value]) => `<div><span>${label}</span><strong>${esc(value)}</strong></div>`).join('');
}

function nextFinanceStep() {
  const current = $(`.finance-step[data-step="${financeStep}"]`, $('#finance-form'));
  const fields = $$('input, select, textarea', current);
  const invalid = fields.find((el) => !el.checkValidity());
  if (invalid) { invalid.reportValidity(); return; }
  if (financeStep === 1) {
    const start = $('#finance-start-date').value, end = $('#finance-maturity-date').value;
    if (start && end && end < start) {
      $('#finance-form-status').textContent = '만기일은 가입·대출일 이후로 입력해 주세요.';
      $('#finance-form-status').className = 'finance-form-status error';
      $('#finance-maturity-date').focus();
      return;
    }
  }
  showFinanceStep(financeStep + 1);
}

async function saveFinanceItems(items, message) {
  const nextSettings = { ...state.settings, financeItems: items };
  await store.saveSettings(nextSettings);
  state.settings = nextSettings;
  render();
  toast(message);
}

/* 목록에서 이름·금액 바로 수정 */
function startFinanceInline(el) {
  if (!el || el.querySelector('input')) return;
  const item = financeItems().find((x) => x.id === el.dataset.id);
  if (!item) return;
  const field = el.dataset.field;
  const isAmount = field === 'amount';
  const input = document.createElement('input');
  input.className = 'input fi-inline-input' + (isAmount ? ' amount' : '');
  input.value = isAmount ? String(Math.round(num(item.amount))) : item.name;
  if (isAmount) { input.inputMode = 'numeric'; input.setAttribute('aria-label', `${item.name} 금액`); }
  else { input.maxLength = 40; input.setAttribute('aria-label', '항목명'); }
  const original = el.innerHTML;
  el.innerHTML = '';
  el.appendChild(input);
  if (isAmount) {
    const unit = document.createElement('span');
    unit.className = 'fi-inline-unit';
    unit.textContent = '원';
    el.appendChild(unit);
    input.addEventListener('input', () => {
      const digits = input.value.replace(/[^0-9]/g, '');
      input.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
    });
    input.dispatchEvent(new Event('input'));
  }
  input.focus();
  input.select();
  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    const raw = input.value.trim();
    const value = isAmount ? Number(raw.replace(/[^0-9]/g, '')) : raw;
    const invalid = isAmount ? (raw === '' || !Number.isFinite(value) || value < 0) : !value;
    if (!commit || invalid || value === (isAmount ? Math.round(num(item.amount)) : item.name)) {
      if (commit && invalid) toast(isAmount ? '0원 이상의 금액을 입력해 주세요.' : '항목명을 입력해 주세요.');
      el.innerHTML = original;
      return;
    }
    input.disabled = true;
    try {
      await saveFinanceItems(financeItems().map((x) => x.id === item.id ? { ...x, [field]: value } : x),
        isAmount ? `${item.name} 금액을 수정했어요.` : '항목명을 수정했어요.');
    } catch (err) { el.innerHTML = original; handleError(err); }
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

async function deleteFinanceItem(id) {
  const item = financeItems().find((x) => x.id === id);
  if (!item) return;
  const ok = await confirmDialog('금융 항목 삭제', `“${item.name}” 항목을 삭제할까요?`);
  if (!ok) return;
  try {
    await saveFinanceItems(financeItems().filter((x) => x.id !== id), '금융 항목을 삭제했어요.');
  } catch (err) { handleError(err); }
}

async function saveFinanceForm(form = $('#finance-form')) {
  if (financeStep !== 2) { nextFinanceStep(); return; }
  if (!form || !form.reportValidity()) return;
  const fd = Object.fromEntries(new FormData(form));
  const cleanText = (key) => String(fd[key] || '').trim();
  const cleanNumber = (key) => fd[key] === '' || fd[key] == null ? 0 : Number(fd[key]);
  const item = {
    id: fd.id || `fin-${Date.now()}`, kind: fd.kind || 'asset', type: fd.kind === 'liability' ? 'loan' : (fd.type || 'cash'),
    name: cleanText('name'), institution: cleanText('institution'), amount: cleanNumber('amount'), rate: cleanNumber('rate'),
    interestMethod: cleanText('interestMethod') || 'simple', startDate: cleanText('startDate'), maturityDate: cleanText('maturityDate'),
    monthlyContribution: cleanNumber('monthlyContribution'), paymentDay: cleanNumber('paymentDay'), repaymentMethod: cleanText('repaymentMethod'),
    rateNote: cleanText('rateNote'), targetAmount: cleanNumber('targetAmount'), memo: cleanText('memo'),
  };
  const status = $('#finance-form-status');
  if (!item.name || !Number.isFinite(item.amount) || item.amount < 0) {
    status.textContent = '항목명과 0원 이상의 금액을 확인해 주세요.';
    status.className = 'finance-form-status error';
    return;
  }
  if (item.startDate && item.maturityDate && item.maturityDate < item.startDate) {
    status.textContent = '만기일은 가입일·대출일 이후로 입력해 주세요.';
    status.className = 'finance-form-status error';
    return;
  }
  const items = financeItems();
  const next = fd.id ? items.map((x) => x.id === fd.id ? item : x) : [...items, item];
  const btn = $('#finance-save');
  btn.disabled = true;
  btn.textContent = '저장 중…';
  status.textContent = '클라우드에 저장하고 있어요…';
  status.className = 'finance-form-status saving';
  try {
    await saveFinanceItems(next, fd.id ? '금융 항목을 수정했어요.' : '금융 항목을 추가했어요.');
    financeStep = 0;
  } catch (err) {
    console.error('금융 항목 저장 실패:', err);
    status.textContent = err?.code === 'permission-denied'
      ? '저장 권한이 없습니다. 다시 로그인하거나 Firestore 규칙을 확인해 주세요.'
      : `저장하지 못했습니다: ${err?.message || '알 수 없는 오류'}`;
    status.className = 'finance-form-status error';
    handleError(err);
    btn.disabled = false;
    btn.textContent = '다시 저장';
  }
}

/* ───────────────────────── 설정 ───────────────────────── */
function viewSettings() {
  const s = state.settings;
  const u = state.user;
  const inp = (key, label, type = 'text', ph = '', extra = '') =>
    `<div class="field"><label for="s-${key}">${label}</label><input class="input" id="s-${key}" name="${key}" type="${type}" placeholder="${ph}" value="${esc(s[key])}" ${extra}></div>`;
  return `
  <header class="page-head">
    <div class="ph-icon">⚙️</div>
    <div class="ph-text"><h1>설정</h1><p>인적 사항, 목표, 데이터를 관리합니다.</p></div>
  </header>
  <div class="settings-grid">
    <form class="card" id="settings-form" autocomplete="off">
      <h2>👤 인적 사항</h2>
      <p class="muted sm">대시보드 인사말과 이력서 출력에 사용됩니다.</p>
      <div class="form-grid">
        ${inp('name', '이름', 'text', '홍길동')}
        ${inp('position', '직위', 'text', '교사')}
        ${inp('school', '소속 학교·기관', 'text', '○○초등학교')}
        ${inp('subject', '담당 교과', 'text', '국어 / 초등 전 교과')}
        ${inp('email', '이메일', 'email', 'name@example.com')}
        ${inp('phone', '연락처', 'tel', '010-0000-0000')}
      </div>
      <h2>🎯 목표 및 알림</h2>
      <div class="form-grid">
        ${inp('trainingGoal', '연간 연수 목표 (시간)', 'number', '60', 'min="0" step="1"')}
        ${inp('alertDays', '만료 알림 기준 (일 전)', 'number', '90', 'min="1" step="1"')}
      </div>
      <div class="form-actions"><button class="btn btn-primary" type="submit" id="settings-save">변경 사항 저장</button></div>
    </form>

    <div class="settings-side">
      <section class="card">
        <h2>💾 데이터 관리</h2>
        <p class="muted sm">총 ${state.records.length}건의 이력이 ${store.mode === 'demo' ? '이 브라우저(데모)' : 'Firebase 클라우드'}에 저장되어 있어요.</p>
        <div class="stack">
          <button class="btn btn-ghost block" data-action="csv" data-cat="">⬇ 전체 이력 CSV (엑셀)</button>
          <button class="btn btn-ghost block" data-action="export-json">⬇ JSON 백업 저장</button>
          <button class="btn btn-ghost block" data-action="import-json">⬆ JSON 백업 불러오기</button>
          <input type="file" id="import-file" accept=".json,application/json" hidden>
        </div>
      </section>
      <section class="card">
        <h2>🔐 계정</h2>
        <div class="account">
          ${avatar(u, s.name || u.name, 'avatar lg')}
          <div><strong>${esc(u.name || s.name || '사용자')}</strong><span>${esc(u.email)}</span>
          <em class="mode ${store.mode}">${store.mode === 'demo' ? '데모 모드' : 'Google 계정 · 클라우드 동기화'}</em></div>
        </div>
        <button class="btn btn-danger-ghost block" data-action="logout">${store.mode === 'demo' ? '데모 종료' : '로그아웃'}</button>
      </section>
    </div>
  </div>`;
}

/* ───────────────────────── 모달 (추가/수정) ───────────────────────── */
function openModal({ cat = null, record = null, prefill = null } = {}) {
  state.modal = { cat: cat || record?.category || null, record, fromPicker: !cat && !record };
  state.modalDirty = false;
  if (state.modal.cat) renderForm(record || prefill);
  else renderPicker();
  const m = $('#record-modal');
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  growHirInputs($('#modal-body')); // 모달이 보인 뒤에야 높이를 잴 수 있음
}

let overlayDownTarget = null;

let hirGrowBound = false;
function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}
function growHirInputs(scope) {
  scope?.querySelectorAll('.hir-val-input').forEach((el) => {
    if (el.tagName === 'TEXTAREA') autoGrow(el);
  });
}

function closeModal() {
  state.modalDirty = false;
  closeIconPicker();
  const m = $('#record-modal');
  m.classList.remove('open');
  m.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
}

function renderPicker() {
  $('#modal-icon').textContent = '✨';
  $('#modal-title').textContent = '어떤 이력을 기록할까요?';
  $('#modal-body').innerHTML = `<div class="cat-picker">${CATEGORIES.map((c) => `
    <button type="button" class="pick" data-action="pick-cat" data-cat="${c.id}" style="--c:${c.color}">
      <span class="pick-icon">${c.icon}</span><b>${c.name}</b><small>${c.desc}</small></button>`).join('')}</div>`;
}

function normalizeDateStr(str) {
  if (!str) return '';
  const trimmed = String(str).trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  const parts = trimmed.split(/[./-]/).filter(Boolean);
  if (parts.length === 3) {
    const y = parts[0].length === 2 ? `20${parts[0]}` : parts[0];
    const m = parts[1].padStart(2, '0');
    const d = parts[2].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (parts.length === 2 && digits.length <= 6) {
    const y = parts[0].length === 2 ? `20${parts[0]}` : parts[0];
    const m = parts[1].padStart(2, '0');
    return `${y}-${m}`;
  }
  return trimmed;
}

function fieldHTML(f, val) {
  const id = `fld-${f.key}`;
  const req = f.required ? 'required' : '';
  const label = `<label for="${id}">${esc(f.label)}${f.required ? ' <em class="req">*</em>' : ''}</label>`;
  let control;
  switch (f.type) {
    case 'textarea':
      control = `<textarea class="input" id="${id}" name="${f.key}" rows="3" placeholder="${esc(f.placeholder || '')}">${esc(val)}</textarea>`;
      break;
    case 'select': {
      const opts = [...f.options];
      const isCustomVal = f.allowCustom && val && !opts.includes(val) && val !== '직접 입력…' && val !== '직접 입력';
      const isCustomSelected = f.allowCustom && (isCustomVal || val === '직접 입력…' || val === '직접 입력');
      if (val && !opts.includes(val) && !f.allowCustom) opts.push(val);

      control = `
        <div class="select-custom-wrap">
          <select class="input ${f.allowCustom ? 'select-with-custom' : ''}" id="${id}" name="${f.key}" ${f.allowCustom ? `data-custom-target="${id}-custom"` : ''} ${req}>
            <option value="">선택</option>
            ${opts.map((o) => {
              const selected = o === val || (isCustomSelected && (o === '직접 입력…' || o === '직접 입력'));
              return `<option value="${esc(o)}" ${selected ? 'selected' : ''}>${esc(o)}</option>`;
            }).join('')}
          </select>
          ${f.allowCustom ? `
            <input class="input custom-text-input" id="${id}-custom" type="text" placeholder="${esc(f.placeholder || '직접 입력 (예: 1시간 30분, 4시간)')}" value="${esc(isCustomVal ? val : '')}" style="margin-top: 8px; display: ${isCustomSelected ? 'block' : 'none'};">
          ` : ''}
        </div>`;
      break;
    }
    case 'training-cat': {
      const cats = getTrainingCategories();
      const cur = val || state.trainingFilterCat || cats[0] || '학교 관련';
      control = `
        <div class="training-cat-selector">
          <div class="cat-radio-group">
            ${cats.map((catName) => {
              const isChecked = catName === cur;
              const icon = catName === '학교 관련' ? '🏫' : (catName === '학교 외' ? '🌐' : '🏷️');
              return `
                <label class="cat-radio-chip ${isChecked ? 'active' : ''}">
                  <input type="radio" name="${f.key}" value="${esc(catName)}" ${isChecked ? 'checked' : ''}>
                  <span>${icon} ${esc(catName)}</span>
                </label>
              `;
            }).join('')}
          </div>
          <button type="button" class="btn btn-ghost sm btn-add-inline-cat" id="btn-quick-add-training-cat" title="새 분류 추가">
            ＋ 새 분류 추가
          </button>
        </div>`;
      break;
    }
    case 'checkbox':
      return `<div class="field field-check"><label class="switch-row"><span>${esc(f.label)}</span><input type="checkbox" class="switch" id="${id}" name="${f.key}" ${val ? 'checked' : ''}></label></div>`;
    case 'date':
      control = `
        <div class="input-date-wrap">
          <input class="input date-input" id="${id}" name="${f.key}" type="text" inputmode="numeric" placeholder="${esc(f.placeholder || '예: 2024-03-01 또는 20240301')}" value="${esc(val || '')}" maxlength="10" ${req}>
          <input type="date" class="date-picker-helper" tabindex="-1" aria-hidden="true" value="${esc(val || '')}">
          <button type="button" class="btn-date-picker" data-for="${id}" title="달력에서 선택" aria-label="달력 열기">📅</button>
        </div>`;
      break;
    case 'health-items': {
      const defaultItems = [
        { name: '운동', value: '' },
        { name: '영양제', value: '' },
        { name: '음주', value: '' },
      ];
      const items = Array.isArray(val) && val.length ? val : defaultItems;
      control = `
        <div class="health-items-builder" id="health-items-builder">
          <datalist id="health-name-suggestions">
            <option value="운동">
            <option value="영양제">
            <option value="음주">
            <option value="수면">
            <option value="식단">
            <option value="물 섭취">
            <option value="몸무게">
            <option value="스트레칭">
          </datalist>
          <div class="health-items-list" id="health-items-list">
            ${items.map((it, idx) => `
              <div class="health-item-row" data-idx="${idx}">
                <div class="hir-head">
                  <span class="hir-icon">${healthItemIcon(it.name)}</span>
                  <input type="text" class="input hir-name-input" value="${esc(it.name)}" placeholder="항목명" list="health-name-suggestions">
                </div>
                <textarea class="input hir-val-input" rows="1" placeholder="${esc(getHealthPlaceholder(it.name))}">${esc(it.value || '')}</textarea>
                <button type="button" class="btn-remove-hir" title="이 항목 삭제" aria-label="이 항목 삭제">✕</button>
              </div>
            `).join('')}
          </div>
          <button type="button" class="btn btn-ghost sm add-health-item-btn" id="btn-add-health-item">
            ＋ 새 항목 추가 (예: 수면, 식단 등)
          </button>
        </div>`;
      break;
    }
    case 'growth-items': {
      const items = Array.isArray(val) && val.length ? val : getGrowthDefaults().map((d) => ({ ...d, value: '', time: '' }));
      control = `
        <div class="health-items-builder" id="growth-items-builder">
          <datalist id="growth-name-suggestions">
            ${GROWTH_SUGGESTIONS.map((s) => `<option value="${esc(s)}">`).join('')}
          </datalist>
          <div class="health-items-list growth-items-list" id="growth-items-list">
            ${items.map((it) => growthRowHTML(it)).join('')}
          </div>
          <div class="growth-total" id="growth-total"></div>
          <button type="button" class="btn btn-ghost sm add-health-item-btn" id="btn-add-growth-item">
            ＋ 새 항목 추가 (예: 글쓰기, 영어 등)
          </button>
          <div class="growth-defaults-bar">
            <button type="button" class="btn btn-ghost sm" id="btn-save-growth-defaults" title="지금 보이는 항목 이름과 아이콘을 앞으로 새 기록의 기본 항목으로 저장해요">⭐ 지금 항목을 기본으로 저장</button>
            <button type="button" class="btn btn-ghost sm" id="btn-reset-growth-defaults" title="독서·수업 연구·연수·강의로 되돌려요">↺ 처음 구성으로</button>
          </div>
          <p class="muted sm growth-defaults-hint">항목을 추가·삭제·수정한 뒤 ‘기본으로 저장’을 누르면, 다음 새 기록부터 그 항목들이 기본으로 나와요.</p>
        </div>`;
      break;
    }
    case 'tags':
      control = `<input class="input" id="${id}" name="${f.key}" type="text" placeholder="${esc(f.placeholder || '')}" value="${esc(visibleTags(val).join(', '))}">`;
      break;
    case 'number':
      control = `<div class="input-unit"><input class="input" id="${id}" name="${f.key}" type="number" min="0" step="${f.step || 'any'}" value="${val ?? ''}" ${req}>${f.unit ? `<span>${f.unit}</span>` : ''}</div>`;
      break;
    default:
      control = `<input class="input" id="${id}" name="${f.key}" type="${f.type}" placeholder="${esc(f.placeholder || '')}" value="${esc(val)}" ${req}>`;
  }
  return `<div class="field ${f.full ? 'full' : ''}">${label}${control}</div>`;
}

function renderForm(data) {
  const c = CATEGORY_MAP[state.modal.cat];
  const editing = !!state.modal.record;
  const formData = data ? { ...data } : null;
  // 건강 탭: 이전에 자동 저장되었던 요약 문구(운동: ... · 영양제: ...)는 제목 입력창에 채우지 않고 빈칸으로 유지
  if (formData && c.id === 'health') {
    if (formData.title === '오늘의 건강 기록' || (formData.healthItems && formData.title.includes(' · '))) {
      formData.title = '';
    }
  }
  $('#modal-icon').textContent = c.icon;
  $('#modal-icon').style.setProperty('--c', c.color);
  $('#modal-title').textContent = `${c.name} ${editing ? '수정' : '추가'}`;
  $('#modal-body').innerHTML = `
    <form id="record-form" data-cat="${c.id}" autocomplete="off">
      <div class="form-grid">${fieldsOf(c).filter((f) => !f.hidden).map((f) => fieldHTML(f, formData?.[f.key])).join('')}</div>
      <footer class="modal-foot">
        ${editing ? '<button type="button" class="btn btn-danger-ghost" data-action="delete-current">삭제</button>' : ''}
        ${state.modal.fromPicker ? '<button type="button" class="btn btn-ghost" data-action="back-picker">← 다른 항목</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn btn-ghost" data-action="close-modal">취소</button>
        <button type="submit" class="btn btn-primary" id="record-save">저장</button>
      </footer>
    </form>`;

  // 연수 분류 라디오 칩 인터랙션
  $$('.cat-radio-chip', $('#modal-body')).forEach((chip) => {
    chip.addEventListener('click', () => {
      $$('.cat-radio-chip', $('#modal-body')).forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      const radio = chip.querySelector('input[type="radio"]');
      if (radio) radio.checked = true;
    });
  });

  $('#btn-quick-add-training-cat', $('#modal-body'))?.addEventListener('click', async () => {
    const name = prompt('새 연수 분류명을 입력해 주세요 (예: 자율 연수, 대학원 등):');
    if (name && name.trim()) {
      await addTrainingCategory(name.trim());
      const form = $('#record-form');
      const currentVals = form ? Object.fromEntries(new FormData(form)) : {};
      currentVals.trainingCategory = name.trim();
      renderForm(currentVals);
    }
  });

  // 날짜 입력 인터랙션 (숫자 입력 자동 포맷 + 달력 헬퍼 연동)
  $$('.input-date-wrap', $('#modal-body')).forEach((wrap) => {
    const textInput = wrap.querySelector('.date-input');
    const helper = wrap.querySelector('.date-picker-helper');
    const calBtn = wrap.querySelector('.btn-date-picker');

    textInput.addEventListener('input', (e) => {
      if (e.inputType === 'deleteContentBackward') return;
      const digits = textInput.value.replace(/\D/g, '');
      if (digits.length >= 8 && !textInput.value.includes('-') && !textInput.value.includes('.')) {
        textInput.value = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
      }
    });

    textInput.addEventListener('blur', () => {
      if (textInput.value) {
        textInput.value = normalizeDateStr(textInput.value);
        if (helper) helper.value = textInput.value;
      }
    });

    if (calBtn && helper) {
      calBtn.addEventListener('click', () => {
        try {
          if (typeof helper.showPicker === 'function') helper.showPicker();
          else helper.click();
        } catch {
          helper.click();
        }
      });
      helper.addEventListener('change', () => {
        if (helper.value) {
          textInput.value = helper.value;
          textInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    }
  });

  // 직접 입력 지원 select 연동
  $$('.select-with-custom', $('#modal-body')).forEach((sel) => {
    const targetId = sel.dataset.customTarget;
    const customInput = $(`#${targetId}`, $('#modal-body'));
    if (!customInput) return;
    sel.addEventListener('change', () => {
      if (sel.value === '직접 입력…' || sel.value === '직접 입력') {
        customInput.style.display = 'block';
        customInput.focus();
      } else {
        customInput.style.display = 'none';
      }
    });
  });

  // 건강 항목 동적 추가/삭제/아이콘 연동
  const healthListEl = $('#health-items-list', $('#modal-body'));
  const addHealthBtn = $('#btn-add-health-item', $('#modal-body'));
  if (healthListEl && addHealthBtn) {
    healthListEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-remove-hir');
      if (!btn) return;
      const row = btn.closest('.health-item-row');
      if (row) row.remove();
    });

    healthListEl.addEventListener('input', (e) => {
      if (e.target.classList.contains('hir-name-input')) {
        const row = e.target.closest('.health-item-row');
        const iconEl = row?.querySelector('.hir-icon');
        const valInput = row?.querySelector('.hir-val-input');
        if (iconEl) iconEl.textContent = healthItemIcon(e.target.value);
        if (valInput && !valInput.value) valInput.placeholder = getHealthPlaceholder(e.target.value);
      }
    });

    addHealthBtn.addEventListener('click', () => {
      const newRow = document.createElement('div');
      newRow.className = 'health-item-row';
      newRow.innerHTML = `
        <div class="hir-head">
          <span class="hir-icon">✨</span>
          <input type="text" class="input hir-name-input" value="" placeholder="항목명 (예: 수면)" list="health-name-suggestions">
        </div>
        <textarea class="input hir-val-input" rows="1" placeholder="내용을 입력하세요"></textarea>
        <button type="button" class="btn-remove-hir" title="이 항목 삭제" aria-label="이 항목 삭제">✕</button>
      `;
      healthListEl.appendChild(newRow);
      newRow.querySelector('.hir-name-input')?.focus();
    });
  }

  // 성장 항목 동적 추가/삭제/아이콘·총 시간 연동
  const growthListEl = $('#growth-items-list', $('#modal-body'));
  const addGrowthBtn = $('#btn-add-growth-item', $('#modal-body'));
  if (growthListEl && addGrowthBtn) {
    const updateTotal = () => {
      const total = [...growthListEl.querySelectorAll('.hir-time-input')].reduce((a, el) => a + parseMinutes(el.value), 0);
      const t = $('#growth-total', $('#modal-body'));
      if (t) t.innerHTML = total ? `⏱ 오늘 총 노력 시간 <b>${fmtMinutes(total)}</b>` : '';
    };
    growthListEl.addEventListener('click', (e) => {
      const iconBtn = e.target.closest('.hir-icon-btn');
      if (iconBtn) {
        if (iconPopBtn === iconBtn) closeIconPicker(); else openIconPicker(iconBtn);
        return;
      }
      const btn = e.target.closest('.btn-remove-hir');
      if (!btn) return;
      btn.closest('.health-item-row')?.remove();
      updateTotal();
    });
    growthListEl.addEventListener('input', (e) => {
      const row = e.target.closest('.health-item-row');
      if (e.target.classList.contains('hir-name-input')) {
        const iconEl = row?.querySelector('.hir-icon');
        const valInput = row?.querySelector('.hir-val-input');
        if (iconEl && !iconEl.dataset.icon) iconEl.textContent = growthItemIcon(e.target.value);
        if (valInput && !valInput.value) valInput.placeholder = getGrowthPlaceholder(e.target.value);
      }
      if (e.target.classList.contains('hir-time-input')) updateTotal();
    });
    addGrowthBtn.addEventListener('click', () => {
      growthListEl.insertAdjacentHTML('beforeend', growthRowHTML({ name: '', value: '', time: '' }));
      growthListEl.lastElementChild.querySelector('.hir-name-input')?.focus();
    });
    $('#btn-save-growth-defaults', $('#modal-body'))?.addEventListener('click', async () => {
      const seen = new Set();
      const list = [...growthListEl.querySelectorAll('.health-item-row')].map((row) => {
        const name = row.querySelector('.hir-name-input')?.value.trim() || '';
        const icon = row.querySelector('.hir-icon-btn')?.dataset.icon || '';
        return { name, ...(icon ? { icon } : {}) };
      }).filter((it) => it.name && !seen.has(it.name) && seen.add(it.name));
      state.settings = state.settings || {};
      state.settings.growthDefaultItems = list;
      try {
        await store.saveSettings(state.settings);
        toast(list.length ? `기본 항목 ${list.length}개를 저장했어요. (${list.map((it) => it.name).join(', ')})` : '기본 항목을 비웠어요. 새 기록은 빈 목록으로 시작해요.');
      } catch (err) {
        handleError(err);
      }
    });
    $('#btn-reset-growth-defaults', $('#modal-body'))?.addEventListener('click', async () => {
      state.settings = state.settings || {};
      state.settings.growthDefaultItems = null;
      try {
        await store.saveSettings(state.settings);
        toast('기본 항목을 처음 구성(독서·수업 연구·연수·강의)으로 되돌렸어요.');
      } catch (err) {
        handleError(err);
      }
    });
    updateTotal();
  }

  // 항목 설명 입력칸: 줄바꿈 가능, 내용 길이에 맞춰 높이 자동 조절
  growHirInputs($('#modal-body'));
  if (!hirGrowBound) {
    hirGrowBound = true;
    document.addEventListener('input', (e) => {
      if (e.target.classList?.contains('hir-val-input')) autoGrow(e.target);
    });
  }

  syncOngoing();
  setTimeout(() => $('#fld-title')?.focus(), 60);
}

function syncOngoing() {
  const on = $('#fld-ongoing');
  const end = $('#fld-endDate');
  if (on && end) {
    end.disabled = on.checked;
    if (on.checked) end.value = '';
  }
}

async function saveRecord(form) {
  const c = CATEGORY_MAP[form.dataset.cat];
  const data = { category: c.id };
  for (const f of fieldsOf(c).filter((x) => !x.hidden)) {
    if (f.type === 'growth-items') {
      const listEl = form.querySelector('#growth-items-list');
      if (listEl) {
        data.growthItems = [...listEl.querySelectorAll('.health-item-row')].map((row) => {
          const time = row.querySelector('.hir-time-input')?.value.trim() || '';
          const icon = row.querySelector('.hir-icon-btn')?.dataset.icon || '';
          return {
            name: row.querySelector('.hir-name-input')?.value.trim() || '기타',
            value: row.querySelector('.hir-val-input')?.value.trim() || '',
            time,
            minutes: parseMinutes(time),
            ...(icon ? { icon } : {}),
          };
        }).filter((it) => it.value || it.minutes);
        const total = data.growthItems.reduce((a, it) => a + it.minutes, 0);
        // 항목별 시간이 없으면 기존(구버전) 총 노력 시간 값을 보존
        data.effortTime = total ? fmtMinutes(total) : (state.modal.record?.effortTime || '');
      }
      continue;
    }
    if (f.type === 'training-cat') {
      const checked = form.querySelector(`input[name="${f.key}"]:checked`);
      data[f.key] = checked ? checked.value.trim() : (getTrainingCategories()[0] || '학교 관련');
      continue;
    }
    const el = form.elements[f.key];
    if (f.type === 'health-items') {
      const listEl = form.querySelector('#health-items-list');
      if (listEl) {
        const rows = [...listEl.querySelectorAll('.health-item-row')];
        data.healthItems = rows.map((row) => ({
          name: row.querySelector('.hir-name-input')?.value.trim() || '기타',
          value: row.querySelector('.hir-val-input')?.value.trim() || '',
        })).filter((it) => it.name && (it.value || rows.length <= 3));
      }
      continue;
    }
    if (!el) continue;
    if (f.type === 'checkbox') data[f.key] = el.checked;
    else if (f.type === 'select' && f.allowCustom) {
      const customEl = form.querySelector(`#fld-${f.key}-custom`);
      if (el.value === '직접 입력…' || el.value === '직접 입력') {
        data[f.key] = customEl?.value.trim() || '직접 입력';
      } else {
        data[f.key] = el.value.trim();
      }
    }
    else if (f.type === 'date') data[f.key] = normalizeDateStr(el.value);
    else if (f.type === 'number') data[f.key] = el.value === '' ? null : Number(el.value);
    else if (f.type === 'tags') {
      // 화면에 숨긴 내부 태그는 수정해도 유지
      const hidden = (state.modal.record?.[f.key] || []).filter((t) => HIDDEN_TAGS.has(t));
      data[f.key] = [...new Set([...el.value.split(',').map((s) => s.trim().replace(/^#/, '')).filter(Boolean), ...hidden])];
    }
    else data[f.key] = el.value.trim();
  }
  if (data.ongoing) data.endDate = '';
  if (c.id === 'dailylog' && !data.title && !data.growthItems?.length && !data.desc) {
    toast('성장 항목의 내용이나 시간을 하나 이상 입력해 주세요.', 'error');
    return;
  }
  if (data.startDate && data.endDate && data.endDate < data.startDate) {
    toast('종료일이 시작일보다 빠를 수 없어요.', 'error');
    $('#fld-endDate')?.focus();
    return;
  }
  const btn = $('#record-save');
  btn.disabled = true;
  btn.textContent = '저장 중…';
  try {
    if (state.modal.record) await store.update(state.modal.record.id, data);
    else await store.add(data);
    closeModal();
    toast(`${c.name} 이력을 ${state.modal.record ? '수정' : '저장'}했어요.`);
  } catch (err) {
    handleError(err);
    btn.disabled = false;
    btn.textContent = '저장';
  }
}

async function deleteRecord(id) {
  const r = state.records.find((x) => x.id === id);
  if (!r) return;
  const ok = await confirmDialog('이력을 삭제할까요?', `“${recTitle(r)}” 기록이 영구적으로 삭제됩니다.`);
  if (!ok) return;
  try {
    await store.remove(id);
    closeModal();
    toast('삭제했어요.');
  } catch (err) { handleError(err); }
}

function confirmDialog(title, msg, okText = '삭제') {
  return new Promise((resolve) => {
    const m = $('#confirm-modal');
    $('#confirm-title').textContent = title;
    $('#confirm-msg').textContent = msg;
    $('#confirm-ok').textContent = okText;
    m.classList.add('open');
    const done = (v) => {
      m.classList.remove('open');
      $('#confirm-ok').onclick = $('#confirm-cancel').onclick = null;
      resolve(v);
    };
    $('#confirm-ok').onclick = () => done(true);
    $('#confirm-cancel').onclick = () => done(false);
    setTimeout(() => $('#confirm-cancel').focus(), 50);
  });
}

/* ───────────────────────── 채팅에서 바로 입력 (#/add/…) ─────────────────────────
   Claude Code가 여는 링크: #/add/<base64url(JSON)>
   JSON = { v: 1, key, entries: [{ id, type, ...필드 }] }
   type = 카테고리 id(training, dailylog, hospital …) | todo | matrix | thinking
   - 내용은 # 뒤에 있어 서버로 전송되지 않음
   - 처음 보는 key는 내용을 보여주고 확인받은 뒤에만 저장. 확인한 key는 이 브라우저에서 다음부터 바로 저장
   - 새로 추가만 하고 기존 기록은 고치거나 지우지 않음. 같은 id는 한 번만 저장 */
const QA_KEY = 'careernote.quickKey';
const QA_PENDING = 'careernote.quickPending';
let qaRunning = false;

function captureQuickAdd() {
  const m = location.hash.match(/^#\/add\/([\w-]+)$/);
  if (!m) return false;
  sessionStorage.setItem(QA_PENDING, m[1]); // 로그인하거나 새로고침해도 유지
  history.replaceState(null, '', '#/dashboard');
  return true;
}

function qaClean(e) {
  const str = (v, n = 5000) => (v == null || typeof v === 'object' ? '' : String(v).trim().slice(0, n));
  const day = (v) => {
    const s = normalizeDateStr(str(v, 20));
    const d = new Date(`${s}T00:00:00Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
  };
  const id = str(e?.id, 60);
  if (!/^[\w-]{8,60}$/.test(id)) throw new Error('항목 id가 올바르지 않아요.');
  const date = day(e.date) || todayStr();
  const text = str(e.text);
  if (['todo', 'matrix', 'thinking'].includes(e.type)) {
    if (!text) throw new Error('내용이 비어 있어요.');
    if (e.type === 'todo') return { id, type: 'todo', date, text: text.slice(0, 300), label: `✅ Today ${fmtDate(date)} · ${text}` };
    if (e.type === 'thinking') return { id, type: 'thinking', date, text, label: `💭 Thinking ${fmtDate(date)} · ${text}` };
    const q = [1, 2, 3, 4].includes(Number(e.q)) ? Number(e.q) : 2;
    return { id, type: 'matrix', q, text: text.slice(0, 300), label: `🪟 매트릭스 ${MX_QUADS[q - 1].title} · ${text}` };
  }
  const c = Object.hasOwn(CATEGORY_MAP, e.type) ? CATEGORY_MAP[e.type] : null;
  if (!c) throw new Error(`알 수 없는 종류예요: ${str(e.type, 30)}`);
  const data = { category: c.id };
  const items = (v) => (Array.isArray(v) ? v : []).slice(0, 30).map((it) => ({ name: str(it?.name, 60) || '기타', value: str(it?.value), time: str(it?.time, 30) }));
  for (const f of fieldsOf(c)) {
    const v = e[f.key];
    if (f.type === 'growth-items') {
      data.growthItems = items(v).map((it) => ({ ...it, minutes: parseMinutes(it.time) })).filter((it) => it.value || it.minutes);
      const total = data.growthItems.reduce((n, it) => n + it.minutes, 0);
      data.effortTime = total ? fmtMinutes(total) : '';
    } else if (f.type === 'health-items') data.healthItems = items(v).filter((it) => it.value).map(({ name, value }) => ({ name, value }));
    else if (f.hidden) continue;
    else if (f.type === 'training-cat') data[f.key] = getTrainingCategories().includes(str(v)) ? str(v) : getTrainingCategories()[0];
    else if (f.type === 'checkbox') data[f.key] = v === true;
    else if (f.type === 'number') data[f.key] = v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
    else if (f.type === 'date') {
      data[f.key] = day(v);
      if (v && !data[f.key]) throw new Error(`날짜가 올바르지 않아요: ${str(v, 20)}`);
    } else if (f.type === 'tags') data[f.key] = [...new Set((Array.isArray(v) ? v : []).map((t) => str(t, 40).replace(/^#/, '')).filter(Boolean))];
    else if (f.type === 'url') data[f.key] = /^https?:\/\//i.test(str(v)) ? str(v) : '';
    else if (f.type === 'select') data[f.key] = f.allowCustom || f.options.includes(str(v)) ? str(v, 60) : '';
    else data[f.key] = str(v, f.key === 'title' ? 300 : 5000);
  }
  const main = fieldsOf(c).find((f) => f.type === 'date' && f.required);
  if (main && !data[main.key]) data[main.key] = todayStr();
  if (data.ongoing) data.endDate = '';
  if (data.startDate && data.endDate && data.endDate < data.startDate) throw new Error('종료일이 시작일보다 빨라요.');
  if (!data.title) {
    const has = data.growthItems?.length || data.healthItems?.length || data.desc;
    if (!['dailylog', 'health'].includes(c.id) || !has) throw new Error(`${c.name}: 제목이나 내용이 비어 있어요.`);
    // 보안 규칙상 제목은 비울 수 없음
    data.title = c.id === 'health' ? '오늘의 건강 기록' : (data.growthItems.length ? recTitle({ growthItems: data.growthItems }) : thSummary(data.desc)).slice(0, 300);
  }
  const shown = fieldsOf(c).filter((f) => !['title', 'tags'].includes(f.key) && !['growth-items', 'health-items'].includes(f.type)).map((f) => fmtValue(f, data[f.key])).filter(Boolean);
  const list = (data.growthItems || data.healthItems || []).map((it) => [it.name, it.value, it.time].filter(Boolean).join(' '));
  return { id, type: 'record', data, label: `${c.icon} ${c.name} · ${[data.title, ...list, ...shown].join(' · ')}` };
}

async function qaSave(e) {
  if (e.type === 'record') {
    if (state.records.some((r) => r.id === e.id)) return false;
    await store.set(e.id, e.data);
  } else if (e.type === 'thinking') {
    if (state.thoughts.some((t) => t.id === e.id)) return false;
    const now = new Date();
    await store.set(e.id, { category: THINKING_CAT, body: e.text, date: e.date, title: thSummary(e.text) || '생각', autoTitle: true, time: `${p2(now.getHours())}:${p2(now.getMinutes())}`, createdMs: now.getTime() });
  } else if (e.type === 'todo') {
    const day = getDay(e.date);
    if (day.items.some((i) => i.id === e.id)) return false;
    // 설정 전체가 아니라 그 날짜만 저장 (다른 기기에서 바꾼 설정을 덮어쓰지 않게)
    const next = { items: [...day.items, { id: e.id, text: e.text, done: false }], memo: day.memo };
    await store.saveSettings({ daily: { [e.date]: next } });
    setDayLocal(e.date, next);
  } else {
    const list = mxItems();
    if (list.some((i) => i.id === e.id)) return false;
    const matrix = [...list, { id: e.id, text: e.text, q: e.q, done: false, doneAt: null }];
    await store.saveSettings({ matrix });
    state.settings = { ...state.settings, matrix };
  }
  return true;
}

async function runQuickAdd() {
  const raw = sessionStorage.getItem(QA_PENDING);
  if (!raw || qaRunning || !state.user || !state.loaded || !state.settingsSynced) return;
  qaRunning = true;
  try {
    let key, entries;
    try {
      const bytes = Uint8Array.from(atob(raw.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
      const p = JSON.parse(new TextDecoder().decode(bytes));
      if (p?.v !== 1 || !/^[\w-]{32,100}$/.test(p.key) || !Array.isArray(p.entries) || !p.entries.length || p.entries.length > 30) throw new Error('입력 링크 형식이 올바르지 않아요.');
      key = `${state.user.uid}:${p.key}`;
      entries = p.entries.map(qaClean);
    } catch (err) {
      sessionStorage.removeItem(QA_PENDING);
      throw err;
    }
    if (localStorage.getItem(QA_KEY) !== key) {
      const ok = await confirmDialog('채팅에서 보낸 내용을 저장할까요?',
        `${entries.map((e) => e.label).join('\n')}\n\n저장할 계정: ${state.user.email}\n\n저장하면 이 브라우저에서는 다음부터 묻지 않고 바로 저장해요. 직접 채팅에 적은 내용이 아니라면 취소하세요.`, '저장');
      if (!ok) { sessionStorage.removeItem(QA_PENDING); toast('저장하지 않았어요.'); return; }
      localStorage.setItem(QA_KEY, key);
    }
    let n = 0;
    for (const e of entries) if (await qaSave(e)) n += 1;
    sessionStorage.removeItem(QA_PENDING);
    const last = entries[entries.length - 1];
    location.hash = last.type === 'record' ? `#/c/${last.data.category}` : `#/${{ todo: 'today', matrix: 'matrix', thinking: 'thinking' }[last.type]}`;
    if (last.type === 'todo') state.todayDate = last.date;
    render();
    toast(n ? `채팅에서 보낸 내용 ${n}건을 저장했어요.` : '이미 저장된 내용이에요.');
  } catch (err) { handleError(err); } finally { qaRunning = false; }
}

/* ───────────────────────── 내보내기 / 가져오기 ───────────────────────── */
function csvCell(f, v) {
  if (v == null || v === false) return '';
  if (v === true) return 'Y';
  if (Array.isArray(v)) {
    return v.map((x) => (x && typeof x === 'object'
      ? `${x.name || ''}${x.value ? `: ${x.value}` : ''}${x.time ? ` (${x.time})` : ''}`
      : x)).join(' / ');
  }
  return v;
}

function exportCSV(catId) {
  const fname = (state.settings.name || '내') + '_이력';
  if (catId) {
    const c = CATEGORY_MAP[catId];
    const list = applyFilters(state.records.filter((r) => r.category === catId));
    const fs = fieldsOf(c);
    const rows = [fs.map((f) => f.label), ...list.map((r) => fs.map((f) => csvCell(f, r[f.key])))];
    download(`${fname}_${c.name}_${todayStr()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
    return toast(`${c.name} ${list.length}건을 CSV로 내보냈어요.`);
  }
  const list = state.route.view === 'timeline' ? applyFilters(state.records) : [...state.records].sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  const rows = [
    ['구분', '제목', '기관', '일자/기간', '상세', '태그', '메모'],
    ...list.map((r) => {
      const c = CATEGORY_MAP[r.category];
      return [c?.name, recTitle(r), r.org, fmtPeriod(r), c ? detailText(r, c) : '', (r.tags || []).join(', '), r.memo];
    }),
  ];
  download(`${fname}_전체_${todayStr()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
  toast(`${list.length}건을 CSV로 내보냈어요.`);
}

function exportJSON() {
  const records = [...state.records, ...state.thoughts].map(({ id, createdAt, updatedAt, ...rest }) => rest);
  const payload = { app: 'careernote', version: 1, exportedAt: new Date().toISOString(), settings: state.settings, records };
  download(`CareerNote_backup_${todayStr()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  toast('백업 파일을 저장했어요.');
}
async function importJSON(file) {
  try {
    const json = JSON.parse(await file.text());
    const list = (Array.isArray(json) ? json : json.records || []).filter((r) => r && (CATEGORY_MAP[r.category] || r.category === THINKING_CAT) && (r.title || r.healthItems || r.growthItems));
    if (!list.length) return toast('불러올 수 있는 이력이 없어요.', 'error');
    const ok = await confirmDialog('백업을 불러올까요?', `${list.length}건의 이력이 기존 데이터에 추가됩니다.`, '불러오기');
    if (!ok) return;
    const clean = list.map(({ id, createdAt, updatedAt, ...rest }) => rest);
    await store.importMany(clean);
    if (json.settings && !state.settings.name) await store.saveSettings({ ...state.settings, ...json.settings });
    toast(`${clean.length}건을 불러왔어요.`);
  } catch (err) {
    console.error(err);
    toast('파일을 읽을 수 없어요. 올바른 백업 파일인지 확인해 주세요.', 'error');
  }
}

let parsedExcelRecords = [];

/** 같은 연수 판별: 이수번호가 있으면 이수번호, 없으면 연수명+시작일 */
const trainingKey = (r) => {
  const cert = String(r.certNo || '').replace(/\s+/g, '');
  return cert ? `c:${cert}` : `t:${String(r.title || '').replace(/\s+/g, '')}|${r.startDate || ''}`;
};

/** 엑셀 연수 가져오기: 이미 있는 연수는 새 값으로 고치고(잘못 저장된 시간 보정), 없는 것만 추가.
 *  예전 가져오기로 생긴 중복(#엑셀가져오기 태그)은 하나만 남기고 지운다. */
async function importTrainingRecords(list) {
  const existing = new Map();
  state.records.filter((r) => r.category === 'training').forEach((r) => {
    const k = trainingKey(r);
    if (!existing.has(k)) existing.set(k, []);
    existing.get(k).push(r);
  });
  const fresh = [];
  let updated = 0, removed = 0;
  for (const d of list) {
    const k = trainingKey(d);
    const matches = existing.get(k);
    if (!matches || !matches.length) { fresh.push(d); continue; }
    existing.delete(k); // 엑셀 안에 같은 행이 두 번 있으면 두 번째는 새로 추가
    const [keep, ...dups] = matches;
    // 분류·태그·메모처럼 사용자가 바꿨을 수 있는 값은 두고, 엑셀에서 온 값만 덮어쓴다
    const { tags, trainingCategory, ...fields } = d;
    await store.update(keep.id, fields);
    updated++;
    for (const dup of dups) {
      if ((dup.tags || []).includes('엑셀가져오기')) { await store.remove(dup.id); removed++; }
    }
  }
  if (fresh.length) await store.importMany(fresh);
  return { added: fresh.length, updated, removed };
}

function openExcelModal(list, filename) {
  parsedExcelRecords = list;
  const totalHours = sumBy(list, 'hours');
  const totalCredits = sumBy(list, 'credits');
  $('#excel-modal-title').textContent = `연수 이력 ${list.length}건 확인 (${filename})`;
  $('#excel-modal-body').innerHTML = `
    <div style="margin-bottom:14px;padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:12px;font-size:13.5px;">
      💡 파일에서 <b>총 ${list.length}건</b>의 연수 이력을 찾았습니다. (합계: <b>${fmtNum(totalHours)}시간</b> / <b>${fmtNum(totalCredits)}학점</b>)<br>
      아래 내용을 확인하신 후 [가져오기 실행]을 누르세요. 이미 등록된 연수(같은 이수번호)는 새로 추가하지 않고 이 값으로 고쳐집니다.
    </div>
    <div style="max-height:360px;overflow-y:auto;border:1px solid var(--border);border-radius:12px;">
      <table style="width:100%;border-collapse:collapse;font-size:13px;text-align:left;">
        <thead>
          <tr style="background:var(--surface-2);border-bottom:1px solid var(--border);position:sticky;top:0;">
            <th style="padding:8px 10px;">연수명</th>
            <th style="padding:8px 10px;width:120px;">기관</th>
            <th style="padding:8px 10px;width:140px;">기간/이수일</th>
            <th style="padding:8px 10px;width:80px;text-align:right;">시간/학점</th>
          </tr>
        </thead>
        <tbody>
          ${list.map((r) => `
            <tr style="border-bottom:1px solid var(--border);">
              <td style="padding:8px 10px;"><b>${esc(r.title)}</b><div style="font-size:11.5px;color:var(--muted);">${esc(r.trainingType || '')} ${r.certNo ? `· ${esc(r.certNo)}` : ''}</div></td>
              <td style="padding:8px 10px;color:var(--text-2);">${esc(r.org || '-')}</td>
              <td style="padding:8px 10px;font-family:var(--font-num);font-size:12px;">${esc(fmtPeriod(r))}</td>
              <td style="padding:8px 10px;text-align:right;font-family:var(--font-num);font-weight:600;">${r.hours ? `${r.hours}h` : ''} ${r.credits ? `(${r.credits}점)` : ''}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  $('#excel-modal').classList.add('open');
  document.body.classList.add('modal-open');
}

function closeExcelModal() {
  $('#excel-modal').classList.remove('open');
  document.body.classList.remove('modal-open');
  parsedExcelRecords = [];
}

async function handleExcelFile(file) {
  if (typeof XLSX === 'undefined') {
    return toast('엑셀 라이브러리를 불러오는 중입니다. 잠시 후 다시 시도해 주세요.', 'error');
  }
  try {
    const data = await file.arrayBuffer();
    const workbook = XLSX.read(data, { type: 'array', cellDates: true });
    const firstSheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

    if (!rows || rows.length < 2) {
      return toast('엑셀 파일에 유효한 데이터가 없습니다.', 'error');
    }

    // 헤더 행 찾기 (제목, 과정명, 연수명 등이 있는 행 탐색)
    let headerIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const rowStr = rows[i].map((c) => String(c).trim()).join(' ');
      if (/(연수명|과정명|연수과정|연수종별|이수시간|이수일)/.test(rowStr)) {
        headerIdx = i;
        break;
      }
    }

    if (headerIdx === -1) headerIdx = 0;
    const headers = rows[headerIdx].map((c) => String(c).trim());

    // 컬럼 인덱스 매핑 (나이스 NEIS 및 교육청 연수원 양식 유연 매칭)
    const findCol = (...regexes) => headers.findIndex((h) => regexes.some((r) => r.test(h)));
    const titleCol = findCol(/연수명/, /과정명/, /연수과정/, /교과목/, /과목명/, /제목/);
    const orgCol = findCol(/연수기관/, /주관기관/, /기관명/, /시행기관/, /교육기관/);
    const typeCol = findCol(/연수종별/, /연수구분/, /종별/, /구분/);
    const methodCol = findCol(/연수방법/, /방식/, /형태/);
    const startCol = findCol(/시작일/, /연수시작/, /시작일자/);
    const endCol = findCol(/종료일/, /이수일자/, /이수일/, /연수종료/, /연수기간/);
    const hoursCol = findCol(/이수시간/, /연수시간/, /시간/);
    const creditsCol = findCol(/학점/);
    const certCol = findCol(/이수번호/, /증서번호/, /등록번호/);
    const scoreCol = findCol(/성적/, /점수/, /평가결과/);

    if (titleCol === -1) {
      return toast('엑셀에서 [연수명] 또는 [과정명] 열을 찾을 수 없습니다. 파일 서식을 확인해 주세요.', 'error');
    }

    const cleanDate = (val) => {
      if (!val) return '';
      if (val instanceof Date && !isNaN(val)) {
        const y = val.getFullYear();
        const m = String(val.getMonth() + 1).padStart(2, '0');
        const d = String(val.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
      const s = String(val).trim();
      const m = s.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
      if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
      return s;
    };

    const results = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const title = String(row[titleCol] || '').trim();
      if (!title || /^(합계|소계|총계)/.test(title)) continue;

      let startDate = startCol !== -1 ? cleanDate(row[startCol]) : '';
      let endDate = endCol !== -1 ? cleanDate(row[endCol]) : '';

      // 나이스 양식: [연수기간] 시작일 | "~" | 종료일 — 세 칸으로 나뉜 경우
      if (!startDate && endCol !== -1 && /^~$/.test(String(row[endCol + 1] ?? '').trim())) {
        startDate = endDate;
        endDate = cleanDate(row[endCol + 2]);
      }
      // 기간 열이 "2026.03.01 ~ 2026.03.15" 형태인 경우 분리
      if (!startDate && endDate && endDate.includes('~')) {
        const parts = endDate.split('~');
        startDate = cleanDate(parts[0]);
        endDate = cleanDate(parts[1]);
      } else if (!startDate && endDate) {
        startDate = endDate;
      }

      const hoursRaw = hoursCol !== -1 ? parseTrainingHours(row[hoursCol]) : null;
      const creditsRaw = creditsCol !== -1 ? parseFloat(String(row[creditsCol]).replace(/[^0-9.]/g, '')) : null;

      results.push({
        category: 'training',
        trainingCategory: '학교 관련',
        title,
        org: orgCol !== -1 ? String(row[orgCol] || '').trim() : '',
        trainingType: typeCol !== -1 ? String(row[typeCol] || '').trim() : '직무연수',
        method: methodCol !== -1 ? String(row[methodCol] || '').trim() : '',
        startDate: startDate || todayStr(),
        endDate: endDate || '',
        hours: isNaN(hoursRaw) ? null : hoursRaw,
        credits: isNaN(creditsRaw) ? null : creditsRaw,
        certNo: certCol !== -1 ? String(row[certCol] || '').trim() : '',
        score: scoreCol !== -1 ? String(row[scoreCol] || '').trim() : '',
        tags: ['엑셀가져오기'],
      });
    }

    if (!results.length) {
      return toast('엑셀에서 가져올 수 있는 연수 행이 없습니다.', 'error');
    }

    openExcelModal(results, file.name);
  } catch (err) {
    console.error('엑셀 파싱 오류:', err);
    toast(`엑셀 파일을 읽는 중 오류가 발생했습니다: ${err.message}`, 'error');
  }
}

/* ───────────────────────── 토스트 ───────────────────────── */
function toast(msg, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span>${type === 'error' ? '⚠️' : '✅'}</span><p>${esc(msg)}</p>`;
  $('#toasts').appendChild(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3600);
}

/* ───────────────────────── 이벤트 ───────────────────────── */
function resetFilters() {
  Object.assign(state, { filterYear: '', filterTag: '', filterCat: '', trainingFilterCat: '', search: '' });
  $('#search').value = '';
}

function bindEvents() {
  bindTodayEvents();
  bindMatrixEvents();
  bindThinkingEvents();
  bindRealestateEvents();
  bindNavSort();
  window.addEventListener('hashchange', () => {
    if (captureQuickAdd()) runQuickAdd();
    state.route = parseHash();
    if (state.route.view !== 'finance') { financeUnlocked = false; financeLockMode = 'unlock'; }
    Object.assign(state, { filterYear: '', filterTag: '', filterCat: '' });
    if (state.route.cat !== 'training') state.trainingFilterCat = '';
    document.body.classList.remove('nav-open');
    render();
    $('#main').scrollTo?.(0, 0);
    window.scrollTo(0, 0);
  });

  $('#btn-login').addEventListener('click', async () => {
    const btn = $('#btn-login');
    btn.disabled = true;
    try {
      await store.signIn();
    } catch (err) {
      console.error(err);
      const msg = {
        'auth/unauthorized-domain': '이 도메인은 승인되지 않았어요. Firebase 콘솔 → Authentication → 설정 → 승인된 도메인에 추가해 주세요.',
        'auth/operation-not-allowed': 'Google 로그인이 비활성화되어 있어요. Firebase 콘솔에서 Google 제공업체를 사용 설정해 주세요.',
        'auth/popup-closed-by-user': '로그인 창이 닫혔어요.',
        'auth/popup-blocked': '팝업이 차단되었어요. 브라우저에서 팝업을 허용해 주세요.',
      }[err.code] || `로그인 실패: ${err.message}`;
      toast(msg, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('#search').addEventListener('input', (e) => {
    state.search = e.target.value;
    if (state.search && !['timeline', 'category'].includes(state.route.view)) location.hash = '#/timeline';
    else render();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.classList?.contains('fi-inline')) { e.preventDefault(); startFinanceInline(e.target); return; }
    if (e.key === 'Escape') {
      if ($('#confirm-modal').classList.contains('open')) $('#confirm-cancel').click();
      else if ($('#training-cat-modal').classList.contains('open')) closeTrainingCatModal();
      // 작성 창(record-modal)은 Esc로 닫지 않음 — ✕·취소 버튼으로만 닫힘
      document.body.classList.remove('nav-open');
    }
    // 백스페이스: 입력칸이 아닌 곳에서는 브라우저 기본 동작(뒤로가기 등)을 막아 창이 꺼지지 않게 함
    if (e.key === 'Backspace') {
      const t = e.target;
      const editable = t && (t.isContentEditable ||
        (t.tagName === 'TEXTAREA' && !t.readOnly && !t.disabled) ||
        (t.tagName === 'INPUT' && !t.readOnly && !t.disabled &&
          !/^(button|checkbox|radio|submit|reset|file|image|range|color)$/i.test(t.type)));
      if (!editable) e.preventDefault();
    }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (e.key === '/' && !typing && state.user) { e.preventDefault(); $('#search').focus(); }
    if (e.key === 'Enter' && document.activeElement?.matches('.record-card, .tl-card')) document.activeElement.click();
  });

  // 모달 보호: 입력칸에서 드래그하다 바깥에서 마우스를 놓아도 닫히지 않게, 누른 곳도 바깥일 때만 닫음
  document.addEventListener('pointerdown', (e) => { overlayDownTarget = e.target; }, true);
  document.addEventListener('input', (e) => {
    if (e.target.closest?.('#record-modal')) state.modalDirty = true;
  });
  // 작성 중에 탭을 닫거나 새로고침·뒤로가기 하면 확인
  window.addEventListener('beforeunload', (e) => {
    if (state.modalDirty && $('#record-modal').classList.contains('open')) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-stop]')) return;
    if (e.target.classList.contains('modal-overlay')) {
      if (overlayDownTarget !== e.target) return;
      if (e.target.id === 'record-modal') { /* 작성 창은 바깥을 눌러도 닫지 않음 */ }
      else if (e.target.id === 'training-cat-modal') closeTrainingCatModal();
      else $('#confirm-cancel').click();
      return;
    }
    const t = e.target.closest('[data-action]');
    if (!t) return;
    const { action, id, cat, tag, subcat, catName } = t.dataset;
    const rec = id ? state.records.find((r) => r.id === id) : null;
    switch (action) {
      case 'add': openModal({ cat: cat || null }); break;
      case 'add-day': openModal({ cat, prefill: { date: t.dataset.date } }); break;
      case 'edit': if (rec) openModal({ record: rec }); break;
      case 'dup': if (rec) { const { id: _, createdAt, updatedAt, ...copy } = rec; openModal({ cat: rec.category, prefill: copy }); } break;
      case 'delete': deleteRecord(id); break;
      case 'delete-current': if (state.modal.record) deleteRecord(state.modal.record.id); break;
      case 'pick-cat': state.modal.cat = cat; renderForm(null); break;
      case 'back-picker': state.modal.cat = null; renderPicker(); break;
      case 'close-modal': closeModal(); break;
      case 'growth-view': state.growthView = ['health', 'report'].includes(t.dataset.view) ? t.dataset.view : 'dailylog'; render(); break;
      case 'report-unit': state.reportUnit = t.dataset.unit === 'month' ? 'month' : 'week'; state.reportOffset = 0; render(); break;
      case 'report-nav': {
        const dir = Number(t.dataset.dir);
        state.reportOffset = dir === 0 ? 0 : Math.min(0, state.reportOffset + dir);
        render();
        break;
      }
      case 'hospital-view': state.hospitalView = ['reservations', 'confirmed'].includes(t.dataset.view) ? t.dataset.view : 'visits'; render(); break;
      case 'add-confirmed': openModal({ cat: 'reservation', prefill: { status: '예약 완료', date: todayStr() } }); break;
      case 'training-subcat': state.trainingFilterCat = subcat || ''; render(); break;
      case 'manage-training-cats': openTrainingCatModal(); break;
      case 'close-training-cat-modal': closeTrainingCatModal(); break;
      case 'delete-training-cat': deleteTrainingCategory(catName); break;
      case 'tag': state.filterTag = state.filterTag === tag ? '' : tag; render(); break;
      case 'training-year': state.filterYear = t.dataset.year || ''; render(); break;
      case 'reset-filters': resetFilters(); render(); break;
      case 'csv': exportCSV(cat); break;
      case 'goal-prev': state.goalYear--; render(); break;
      case 'goal-next': state.goalYear++; render(); break;
      case 'challenge-prev': state.challengeYear--; render(); break;
      case 'challenge-next': state.challengeYear++; render(); break;
      case 'challenge-done': setChallengeDone(id, true, t.closest('.ch-card')); break;
      case 'challenge-undo': setChallengeDone(id, false); break;
      case 'challenge-delete': {
        const target = (Array.isArray(state.settings.challenges) ? state.settings.challenges : []).find((item) => item.id === id);
        if (target && !(await confirmDialog('도전 삭제', `"${target.title}" 목표를 삭제할까요?`))) break;
        const items = Array.isArray(state.settings.challenges) ? state.settings.challenges : [];
        try { await saveChallenges(items.filter((item) => item.id !== id)); toast('도전을 삭제했어요.'); }
        catch (err) { handleError(err); }
        break;
      }
      case 'today-prev': gotoDate(shiftDate(state.todayDate, -1)); break;
      case 'today-next': gotoDate(shiftDate(state.todayDate, 1)); break;
      case 'today-now': gotoDate(todayStr()); break;
      case 'today-goto': gotoDate(t.dataset.date); break;
      case 'today-delete': todayItems((items) => items.filter((i) => i.id !== id)); break;
      case 'today-carry': {
        const prev = Object.keys(getDaily()).filter((d) => d < state.todayDate && getDay(d).items.some((i) => !i.done)).sort().pop();
        if (!prev) { toast('가져올 미완료 항목이 없어요.'); break; }
        const have = new Set(getDay(state.todayDate).items.map((i) => i.text));
        const more = getDay(prev).items.filter((i) => !i.done && !have.has(i.text)).map((i) => ({ id: crypto.randomUUID(), text: i.text, done: false }));
        if (!more.length) { toast('이미 모두 가져왔어요.'); break; }
        todayItems((items) => [...items, ...more]);
        toast(`${dateLabel(prev)}의 미완료 ${more.length}개를 가져왔어요.`);
        break;
      }
      case 'cal-connect': connectCalendar(); break;
      case 'cal-refresh': maybeLoadCalendar(true); break;
      case 'cal-off': store.cal.disconnect(); localStorage.removeItem('careernote.cal'); state.cal = { status: 'idle', date: '', events: [], msg: '', help: '' }; paintCal(); break;
      case 'delete-app': { const l = loadApps(); l.splice(Number(t.dataset.idx), 1); saveApps(l); render(); break; }
      case 'print': window.print(); break;
      case 'rcat-all': state.resume.cats = CATEGORIES.map((c) => c.id); render(); break;
      case 'rcat-none': state.resume.cats = []; render(); break;
      case 'export-json': exportJSON(); break;
      case 'import-json': $('#import-file').click(); break;
      case 'upload-excel': $('#excel-file-input').click(); break;
      case 'close-excel-modal': closeExcelModal(); break;
      case 'edit-nickname': openNicknameModal(); break;
      case 'close-nickname-modal': closeNicknameModal(); break;
      case 'finance-inline': startFinanceInline(t); break;
      case 'finance-lock-now': financeUnlocked = false; financeLockMode = 'unlock'; render(); break;
      case 'finance-lock-change': financeUnlocked = false; financeLockMode = 'change'; render(); break;
      case 'finance-lock-cancel': financeUnlocked = true; financeLockMode = 'unlock'; render(); break;
      case 'finance-lock-forgot': forgotFinanceLock(); break;
      case 'finance-edit': editFinanceItem(id); break;
      case 'finance-delete': deleteFinanceItem(id); break;
      case 'finance-save': saveFinanceForm(); break;
      case 'finance-next': nextFinanceStep(); break;
      case 'finance-prev': showFinanceStep(financeStep - 1); break;
      case 'finance-cancel': financeStep = 0; render(); break;
      case 'finance-section': financeSection = ['assets', 'cashflow', 'projection'].includes(t.dataset.section) ? t.dataset.section : 'assets'; render(); break;
      case 'projection-edit': editProjectionEvent(id); break;
      case 'projection-delete': deleteProjectionEvent(id); break;
      case 'projection-save': saveProjectionEvent(); break;
      case 'projection-birth-save': saveProjectionBirthDate(); break;
      case 'projection-cancel': render(); break;
      case 'cashflow-prev': cashflowMonthShift(-1); break;
      case 'cashflow-next': cashflowMonthShift(1); break;
      case 'cashflow-edit': editCashflowEntry(id); break;
      case 'cashflow-delete': deleteCashflowEntry(id); break;
      case 'cashflow-save': saveCashflowEntry($('#cashflow-form')); break;
      case 'cashflow-cancel': render(); break;
      case 'cashflow-mode': cashflowMode = ['overview', 'income', 'expense'].includes(t.dataset.mode) ? t.dataset.mode : 'overview'; render(); break;
      case 'fixed-edit': editFixedFlow(id); break;
      case 'fixed-delete': deleteFixedFlow(id); break;
      case 'fixed-save': saveFixedFlow(); break;
      case 'fixed-import': $('#fixed-import-file').click(); break;
      case 'fixed-cancel': render(); break;
      case 'toggle-theme': toggleTheme(); break;
      case 'toggle-nav': document.body.classList.toggle('nav-open'); break;
      case 'reload-app': e.preventDefault(); location.hash = '#/dashboard'; location.reload(); break;
      case 'logout': store.signOut(); break;
    }
  });

  $('#btn-confirm-import-excel')?.addEventListener('click', async () => {
    if (!parsedExcelRecords || !parsedExcelRecords.length) return;
    const btn = $('#btn-confirm-import-excel');
    btn.disabled = true;
    btn.textContent = '가져오는 중…';
    try {
      const { added, updated, removed } = await importTrainingRecords(parsedExcelRecords);
      closeExcelModal();
      const parts = [added ? `새로 ${added}건 추가` : '', updated ? `기존 ${updated}건 최신 값으로 고침` : '', removed ? `중복 ${removed}건 정리` : ''].filter(Boolean);
      toast(`연수 이력: ${parts.join(' · ') || '변경 없음'} 🎉`);
    } catch (err) {
      handleError(err);
      btn.disabled = false;
      btn.textContent = '가져오기 실행';
    }
  });

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.challengeToggle) {
      const items = Array.isArray(state.settings.challenges) ? state.settings.challenges : [];
      saveChallenges(items.map((item) => item.id === el.dataset.challengeToggle ? { ...item, done: el.checked } : item)).catch(handleError);
      return;
    }
    if (el.id === 'f-year') { state.filterYear = el.value; render(); }
    else if (el.id === 'projection-years') {
      if (!el.checkValidity()) { el.reportValidity(); return; }
      projectionYears = Number(el.value);
      localStorage.setItem('careernote-projection-years', String(projectionYears));
      render();
    }
    else if (el.id === 'finance-kind') {
      const type = $('#finance-type');
      if (el.value === 'liability') type.value = 'loan';
      else if (type.value === 'loan') type.value = 'cash';
    }
    else if (el.id === 'cashflow-kind') syncCashflowCategories();
    else if (el.id === 'fixed-import-file' && el.files[0]) { importUserFixedExpenses(el.files[0]); el.value = ''; }
    else if (el.id === 'f-sort') { state.sort = el.value; render(); }
    else if (el.id === 'f-cat') { state.filterCat = el.value; render(); }
    else if (el.id === 'fld-ongoing') syncOngoing();
    else if (el.id === 'excel-file-input' && el.files[0]) { handleExcelFile(el.files[0]); el.value = ''; }
    else if (el.id === 'import-file' && el.files[0]) { importJSON(el.files[0]); el.value = ''; }
    else if (el.closest('#resume-opts')) updateResumeOpts();
  });

  document.addEventListener('input', (e) => {
    if (e.target.closest('#resume-opts') && e.target.type === 'number') updateResumeOpts();
  });

  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.id === 'finance-lock-form' || e.target.id === 'finance-lock-setup') { submitFinanceLock(e.target); return; }
    if (e.target.id === 'challenge-form') {
      const title = $('#challenge-title').value.trim();
      if (!title) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      const items = Array.isArray(state.settings.challenges) ? state.settings.challenges : [];
      try {
        await saveChallenges([...items, { id: crypto.randomUUID(), year: state.challengeYear, title, done: false }]);
        toast('도전을 추가했어요.');
      } catch (err) { btn.disabled = false; handleError(err); }
      return;
    }
    if (e.target.id === 'projection-form') { await saveProjectionEvent(); return; }
    if (e.target.id === 'cashflow-form') { await saveCashflowEntry(e.target); return; }
    if (e.target.id === 'fixed-form') { await saveFixedFlow(); return; }
    if (e.target.id === 'record-form') saveRecord(e.target);
    if (e.target.id === 'app-form') {
      const fd = Object.fromEntries(new FormData(e.target));
      if (!/^https?:\/\//i.test(fd.url)) return toast('주소는 http:// 또는 https:// 로 시작해야 해요.', 'error');
      saveApps([...loadApps(), { name: fd.name.trim(), url: fd.url.trim() }]);
      render();
      toast('웹앱을 추가했어요.');
    }
    if (e.target.id === 'settings-form') {
      const fd = Object.fromEntries(new FormData(e.target));
      fd.trainingGoal = Number(fd.trainingGoal) || 0;
      fd.alertDays = Number(fd.alertDays) || 90;
      const btn = $('#settings-save');
      btn.disabled = true;
      try {
        await store.saveSettings({ ...state.settings, ...fd });
        state.settings = { ...state.settings, ...fd };
        renderUser();
        renderCounts();
        toast('설정을 저장했어요.');
      } catch (err) { handleError(err); }
      btn.disabled = false;
    }
    if (e.target.id === 'finance-form') {
      saveFinanceForm(e.target);
    }
    if (e.target.id === 'nickname-form') {
      const val = $('#nickname-input').value.trim();
      if (!val) return;
      const btn = $('#nickname-save');
      btn.disabled = true;
      try {
        await store.saveSettings({ ...state.settings, name: val });
        state.settings.name = val;
        closeNicknameModal();
        renderUser();
        render();
        toast('닉네임이 변경되었어요.');
      } catch (err) { handleError(err); }
      btn.disabled = false;
    }
  });
}

function openNicknameModal() {
  const cur = state.settings.name || state.user?.name || '';
  const inp = $('#nickname-input');
  inp.value = cur;
  $('#nickname-modal').classList.add('open');
  document.body.classList.add('modal-open');
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
}

function closeNicknameModal() {
  $('#nickname-modal').classList.remove('open');
  document.body.classList.remove('modal-open');
}

/* ───────────────────── 연수 분류(카테고리) 관리 ───────────────────── */
function openTrainingCatModal() {
  renderTrainingCatModalBody();
  $('#training-cat-modal').classList.add('open');
  document.body.classList.add('modal-open');
}

function closeTrainingCatModal() {
  $('#training-cat-modal').classList.remove('open');
  document.body.classList.remove('modal-open');
}

function renderTrainingCatModalBody() {
  const cats = getTrainingCategories();
  const allTraining = state.records.filter((r) => r.category === 'training');

  $('#training-cat-modal-body').innerHTML = `
    <p class="muted sm" style="margin-bottom:12px;line-height:1.5;">
      연수를 목적과 성격에 맞게 분류해 보세요. (기본: 학교 관련, 학교 외)<br>
      분류를 삭제하면 해당 연수들은 자동으로 <b>'학교 관련'</b>으로 이동됩니다.
    </p>
    <div class="training-cat-list">
      ${cats.map((catName) => {
        const cnt = allTraining.filter((r) => (r.trainingCategory || '학교 관련') === catName).length;
        const icon = catName === '학교 관련' ? '🏫' : (catName === '학교 외' ? '🌐' : '🏷️');
        return `
          <div class="training-cat-item">
            <div class="tci-info">
              <span>${icon}</span>
              <strong>${esc(catName)}</strong>
              <span class="tci-count">${cnt}건</span>
            </div>
            <div class="tci-actions">
              <button type="button" class="icon-btn sm danger" data-action="delete-training-cat" data-cat-name="${esc(catName)}" title="“${esc(catName)}” 분류 삭제" aria-label="삭제">
                🗑
              </button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
    <form id="add-training-cat-form" autocomplete="off" style="margin-top:12px;">
      <div class="new-cat-row">
        <input type="text" class="input" id="new-training-cat-input" placeholder="새 분류명 (예: 대학원, 자율연수)" maxlength="20" required>
        <button type="submit" class="btn btn-primary sm" id="btn-add-training-cat-submit" style="white-space:nowrap;height:40px;padding:0 16px;">＋ 추가</button>
      </div>
    </form>
    <div class="modal-foot" style="margin-top:16px;">
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-action="close-training-cat-modal">닫기</button>
    </div>
  `;

  $('#add-training-cat-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('#new-training-cat-input');
    const val = inp?.value.trim();
    if (!val) return;
    await addTrainingCategory(val);
    inp.value = '';
    inp.focus();
  });
}

async function addTrainingCategory(name) {
  const trimmed = name.trim();
  if (!trimmed) return;
  const cats = getTrainingCategories();
  if (cats.includes(trimmed)) {
    return toast('이미 존재하는 분류 이름이에요.', 'error');
  }
  const next = [...cats, trimmed];
  state.settings.trainingCategories = next;
  try {
    await store.saveSettings(state.settings);
    renderTrainingCatModalBody();
    render();
    toast(`“${trimmed}” 분류를 추가했어요.`);
  } catch (err) {
    handleError(err);
  }
}

async function deleteTrainingCategory(catName) {
  const cats = getTrainingCategories();
  if (cats.length <= 1) {
    return toast('최소 1개 이상의 분류를 유지해야 합니다.', 'error');
  }
  const affected = state.records.filter((r) => r.category === 'training' && (r.trainingCategory || '학교 관련') === catName);
  const msg = affected.length > 0
    ? `“${catName}” 분류를 사용하는 연수가 ${affected.length}건 있습니다.\n삭제 시 해당 연수들은 '학교 관련'으로 자동 이동됩니다. 삭제할까요?`
    : `“${catName}” 분류를 삭제할까요?`;

  const ok = await confirmDialog('연수 분류 삭제', msg, '삭제');
  if (!ok) return;

  try {
    if (affected.length > 0) {
      for (const r of affected) {
        await store.update(r.id, { trainingCategory: '학교 관련' });
      }
    }
    const next = cats.filter((c) => c !== catName);
    state.settings.trainingCategories = next;
    await store.saveSettings(state.settings);

    if (state.trainingFilterCat === catName) {
      state.trainingFilterCat = '';
    }
    renderTrainingCatModalBody();
    render();
    toast(`“${catName}” 분류를 삭제했어요.`);
  } catch (err) {
    handleError(err);
  }
}

function updateResumeOpts() {
  const box = $('#resume-opts');
  state.resume = {
    cats: $$('input[name="rcat"]:checked', box).map((i) => i.value),
    from: box.querySelector('[name="rfrom"]').value,
    to: box.querySelector('[name="rto"]').value,
    profile: box.querySelector('[name="rprofile"]').checked,
    desc: box.querySelector('[name="rdesc"]').checked,
  };
  $('#resume-preview').innerHTML = resumeDoc();
}

boot();
