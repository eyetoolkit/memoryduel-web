// P2-4 online SEO audit (read-only). Usage: node p2-seo-audit.mjs > report.md
const SITE = 'https://www.memoryduel.com';
const LANGS = ['de', 'es', 'fr', 'zh', 'ja'];
const ALL = ['en', ...LANGS];
const HL = { en: 'en', de: 'de', es: 'es', fr: 'fr', zh: 'zh-CN', ja: 'ja' };
const urlOf = (lang, slug) => (lang === 'en' ? `${SITE}/quiz/${slug}/` : `${SITE}/${lang}/quiz/${slug}/`);
const targets = [
  ['home', `${SITE}/`, null],
  ['daily', `${SITE}/daily/`, null],
  ['quiz-hub', `${SITE}/quiz/`, null],
  ['movies', `${SITE}/quiz/movies/`, 'movies'],
  ['capitals', `${SITE}/quiz/capitals/`, 'capitals'],
];
for (const slug of ['star-wars', 'pokemon']) for (const l of ALL) {
  targets.push([`${l}/${slug}`, urlOf(l, slug), slug]);
}
async function get(u, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(u, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 seo-audit' } });
      if (r.status === 200) return { status: 200, html: await r.text() };
      if (i === tries - 1) return { status: r.status, html: '' };
    } catch (e) {
      if (i === tries - 1) return { status: 0, html: '' };
    }
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
}
function alts(html) {
  const m = new Map();
  let n = 0;
  for (const l of html.split('\n')) {
    if (!l.includes('rel="alternate"') || !l.includes('hreflang=')) continue;
    const x = l.match(/hreflang="([^"]+)"\s+href="([^"]+)"/);
    if (x) { m.set(x[1], x[2]); n++; }
  }
  return { m, n };
}
let fails = 0;
const rows = [];
for (const [name, url, slug] of targets) {
  const r = await get(url);
  const h = r.html || '';
  const title = (h.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const desc = (h.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  const canon = (h.match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || '';
  const beacon = /cloudflareinsights|data-cf-beacon/.test(h);
  const lds = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  let ldOk = lds.length > 0;
  for (const m of lds) { try { JSON.parse(m[1]); } catch { ldOk = false; } }
  const h1 = [...h.matchAll(/<h1[\s>]/g)].length;
  let hlOk = true;
  let hl = '-';
  if (slug && r.status === 200) {
    const a = alts(h);
    hlOk = a.n === 7;
    for (const l of ALL) if (a.m.get(HL[l]) !== urlOf(l, slug)) hlOk = false;
    if (a.m.get('x-default') !== urlOf('en', slug)) hlOk = false;
    hl = hlOk ? '7/7' : `bad(${a.n})`;
  }
  const ok = r.status === 200 && !!title && !!desc && canon === url && ldOk && h1 === 1 && hlOk;
  if (!ok) fails++;
  rows.push({ name, url, r: r.status, title: title ? 'Y' : 'N', desc: desc ? 'Y' : 'N', canon: canon === url ? 'Y' : 'N', hl, beacon: beacon ? 'Y' : '-', ld: ldOk ? 'Y' : 'N', h1, ok });
}
const sm = await get(`${SITE}/sitemap-quiz.xml`);
const missing = [];
if (sm.status === 200) for (const s of ['star-wars', 'pokemon']) for (const l of ALL) if (!sm.html.includes(`<loc>${urlOf(l, s)}</loc>`)) missing.push(urlOf(l, s));
const smMain = await get(`${SITE}/sitemap.xml`);
console.log('# P2-4 线上 SEO 技术项抽样审计');
console.log('');
console.log(`时间(UTC): ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · 站点: ${SITE}`);
console.log('');
console.log('| 页面 | HTTP | title | desc | canonical | hreflang | beacon | JSON-LD | h1 | 结果 |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const x of rows) console.log(`| ${x.name} | ${x.r} | ${x.title} | ${x.desc} | ${x.canon} | ${x.hl} | ${x.beacon} | ${x.ld} | ${x.h1} | ${x.ok ? 'OK' : 'FAIL'} |`);
console.log('');
console.log(`- 抽样页面: ${rows.length} 个 · 硬错: ${fails}`);
console.log(`- sitemap-quiz.xml: HTTP ${sm.status} · <loc> ${(sm.html.match(/<loc>/g) || []).length} 条 · 新 slug 六语缺失 ${missing.length}`);
console.log(`- sitemap.xml: HTTP ${smMain.status} · <loc> ${(smMain.html.match(/<loc>/g) || []).length} 条 · 含 /daily/: ${smMain.html.includes('/daily/')}`);
console.log('- 说明: CF Web Analytics beacon 由 Cloudflare 边缘自动注入（源码不含 data-cf-beacon），审计为线上观测值；hreflang=7/7 指向 en+de+es+fr+zh-CN+ja+x-default。');
