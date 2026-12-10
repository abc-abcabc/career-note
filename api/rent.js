// 국토교통부 전월세 실거래가 (공공데이터포털) 중계
// 인증키는 Vercel 환경변수 DATA_GO_KR_KEY 에만 둡니다. (화면 코드에 노출되지 않음)
// GET /api/rent?type=apt|offi|rh|sh&lawd=51110&ym=202611
// sh(단독·다가구)는 개인정보 보호로 건물 이름·층이 없어 동·면적만 옴

const SOURCES = {
  apt: { url: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent', label: '아파트' },
  offi: { url: 'https://apis.data.go.kr/1613000/RTMSDataSvcOffiRent/getRTMSDataSvcOffiRent', label: '오피스텔' },
  rh: { url: 'https://apis.data.go.kr/1613000/RTMSDataSvcRHRent/getRTMSDataSvcRHRent', label: '연립다세대' },
  sh: { url: 'https://apis.data.go.kr/1613000/RTMSDataSvcSHRent/getRTMSDataSvcSHRent', label: '단독다가구' },
};

const decodeXml = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .trim();

function parseItems(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const o = {};
    for (const f of m[1].matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)) o[f[1]] = decodeXml(f[2]);
    items.push(o);
  }
  return items;
}

const toNum = (v) => {
  const n = Number(String(v ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const p2 = (n) => String(n).padStart(2, '0');

function normalize(o, type) {
  const y = toNum(o.dealYear), m = toNum(o.dealMonth), d = toNum(o.dealDay);
  // 면적 칸 이름이 자료마다 달라서(전용·계약·연면적) 처음 나오는 면적 값을 씀
  const areaKey = ['excluUseAr', 'contractArea', 'totalFloorAr'].find((k) => o[k]) || Object.keys(o).find((k) => /Ar$|Area$/i.test(k) && toNum(o[k]));
  return {
    type,
    name: o.aptNm || o.offiNm || o.mhouseNm || (type === 'sh' ? (o.houseType || '단독·다가구') : ''),
    dong: o.umdNm || '',
    jibun: o.jibun || '',
    area: areaKey ? toNum(o[areaKey]) : 0,
    floor: o.floor || '',
    deposit: toNum(o.deposit), // 만원
    monthly: toNum(o.monthlyRent), // 만원
    date: y && m ? `${y}-${p2(m)}-${p2(d || 1)}` : '',
    buildYear: o.buildYear || '',
    contractType: o.contractType || '',
    term: o.contractTerm || '',
    preDeposit: toNum(o.preDeposit),
    houseType: o.houseType || '',
  };
}

module.exports = async function handler(req, res) {
  const { type, lawd, ym } = req.query;
  const src = SOURCES[type];
  if (!src || !/^\d{5}$/.test(String(lawd)) || !/^\d{6}$/.test(String(ym))) return res.status(400).json({ error: 'bad-request' });
  let key = process.env.DATA_GO_KR_KEY;
  if (!key) return res.status(500).json({ error: 'no-key' });
  // 포털의 '인코딩' 키를 넣어도 동작하도록 한 번 풀어 둠
  if (key.includes('%')) { try { key = decodeURIComponent(key); } catch { /* 그대로 사용 */ } }

  const rows = [];
  try {
    for (let page = 1; page <= 5; page += 1) {
      const params = new URLSearchParams({ serviceKey: key, LAWD_CD: lawd, DEAL_YMD: ym, pageNo: String(page), numOfRows: '1000' });
      const upstream = await fetch(`${src.url}?${params}`, { signal: AbortSignal.timeout(9000) });
      const xml = await upstream.text();
      const code = (xml.match(/<resultCode>([^<]*)<\/resultCode>/) || [])[1];
      // 인증키 오류는 resultCode 없이 <returnAuthMsg>만 오는 다른 형식으로 옴
      if (!upstream.ok || !code || !['00', '000'].includes(code) || xml.includes('<returnAuthMsg>')) {
        const msg = (xml.match(/<(?:resultMsg|returnAuthMsg)>([^<]*)</) || [])[1] || `HTTP ${upstream.status}`;
        return res.status(502).json({ error: 'upstream', message: msg });
      }
      const items = parseItems(xml).map((o) => normalize(o, type));
      rows.push(...items);
      const total = toNum((xml.match(/<totalCount>([^<]*)<\/totalCount>/) || [])[1]);
      if (rows.length >= total || items.length < 1000) break;
    }
  } catch {
    return res.status(502).json({ error: 'upstream', message: '국토부 서버에 연결하지 못했어요.' });
  }
  res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=86400');
  return res.status(200).json({ type, lawd, ym, rows });
};

module.exports.parseItems = parseItems;
module.exports.normalize = normalize;
