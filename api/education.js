// 카테고리별 Google 뉴스 검색어 (js/news.js 의 topics 와 같게 유지)
const queries = {
  '정책·제도': '교육부 OR 교육정책 OR 교육과정 개정',
  '강원 교육': '강원교육청 OR 강원특별자치도교육청 OR 강원교총',
  '교원단체': '교총 OR 전교조 OR 교사노조 OR 교사노동조합연맹',
  '학교안전·교권': '학교폭력 OR 학교안전 OR 교권 OR 안전교육',
  '수업': '수업 사례 OR 수업 혁신 OR 교과 수업 OR 수업 나눔 OR 학생 참여 수업',
  'AI·에듀테크': 'AI 교육 OR 에듀테크 OR AI 교과서 OR 디지털 교육 OR 케리스',
  '교육 현장': 'site:hangyo.com OR site:edupress.kr OR site:educhang.co.kr OR site:eduinnews.co.kr',
};

module.exports = async function handler(req, res) {
  const topic = req.query.topic;
  if (!Object.hasOwn(queries, topic)) return res.status(400).end();
  const params = new URLSearchParams({ hl: 'ko', gl: 'KR', ceid: 'KR:ko', q: queries[topic] + ' when:30d' });
  try {
    const upstream = await fetch('https://news.google.com/rss/search?' + params, { signal: AbortSignal.timeout(8000) });
    if (!upstream.ok) throw new Error('feed');
    const xml = await upstream.text();
    if (!xml.includes('<channel>')) throw new Error('feed');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
    return res.status(200).send(xml);
  } catch { return res.status(502).end(); }
};
