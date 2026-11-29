const queries = {
  '교육부': '교육부', '교육청': '교육청 OR 교육감', '케리스': '케리스 OR 한국교육학술정보원',
  '교총': '교총 OR 한국교원단체총연합회', '전교조': '전교조 OR 전국교직원노동조합',
  '교사노조': '교사노조 OR 교사노동조합연맹 OR 초등교사노조',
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
