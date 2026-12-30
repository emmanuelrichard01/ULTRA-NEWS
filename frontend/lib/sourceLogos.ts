/**
 * Canonical publisher & wire-service brand logo registry for ULTRA-NEWS.
 *
 * Every logo is self-hosted as an optimized 128x128 PNG under
 * `/public/logos/sources/<slug>.png` — zero third-party runtime icon requests,
 * zero hotlink failures, zero CORS leaks, and calibrated light/dark framing.
 */

export type SourceLogoFrame =
  /** Full-bleed solid colored or dark square brand mark (object-cover). */
  | 'bleed'
  /** Crisp white rounded tile (for dark-ink marks & white-background emblems). */
  | 'card'
  /** Self-contained circular / rounded-corner colored mark with transparent outer corners. */
  | 'float';

export interface SourceLogoMeta {
  slug: string;
  src: string;
  label: string;
  frame: SourceLogoFrame;
  /** Subtle inner breathing room inside a white card for edge-to-edge transparent marks. */
  padded?: boolean;
}

const REGISTRY: Record<string, SourceLogoMeta> = {
  '404-media': {
    slug: '404-media',
    src: '/logos/sources/404-media.png',
    label: '404 Media',
    frame: 'bleed',
  },
  'abc-australia': {
    slug: 'abc-australia',
    src: '/logos/sources/abc-australia.png',
    label: 'ABC News (Australia)',
    frame: 'card',
    padded: true,
  },
  'abc-news': {
    slug: 'abc-news',
    src: '/logos/sources/abc-news.png',
    label: 'ABC News',
    frame: 'bleed',
  },
  afp: {
    slug: 'afp',
    src: '/logos/sources/afp.png',
    label: 'AFP',
    frame: 'float',
  },
  africanews: {
    slug: 'africanews',
    src: '/logos/sources/africanews.png',
    label: 'Africanews',
    frame: 'float',
  },
  'al-jazeera': {
    slug: 'al-jazeera',
    src: '/logos/sources/al-jazeera.png',
    label: 'Al Jazeera',
    frame: 'bleed',
  },
  anadolu: {
    slug: 'anadolu',
    src: '/logos/sources/anadolu.png',
    label: 'Anadolu Agency',
    frame: 'card',
    padded: true,
  },
  anthropic: {
    slug: 'anthropic',
    src: '/logos/sources/anthropic.png',
    label: 'Anthropic',
    frame: 'card',
  },
  'ap-news': {
    slug: 'ap-news',
    src: '/logos/sources/ap-news.png',
    label: 'AP News',
    frame: 'card',
  },
  'arab-news': {
    slug: 'arab-news',
    src: '/logos/sources/arab-news.png',
    label: 'Arab News',
    frame: 'card',
  },
  'ars-technica': {
    slug: 'ars-technica',
    src: '/logos/sources/ars-technica.png',
    label: 'Ars Technica',
    frame: 'float',
  },
  axios: {
    slug: 'axios',
    src: '/logos/sources/axios.png',
    label: 'Axios',
    frame: 'card',
  },
  'balkan-insight': {
    slug: 'balkan-insight',
    src: '/logos/sources/balkan-insight.png',
    label: 'Balkan Insight',
    frame: 'float',
  },
  'bank-of-england': {
    slug: 'bank-of-england',
    src: '/logos/sources/bank-of-england.png',
    label: 'Bank of England',
    frame: 'card',
    padded: true,
  },
  'bank-of-japan': {
    slug: 'bank-of-japan',
    src: '/logos/sources/bank-of-japan.png',
    label: 'Bank of Japan',
    frame: 'card',
    padded: true,
  },
  bbc: {
    slug: 'bbc',
    src: '/logos/sources/bbc.png',
    label: 'BBC News',
    frame: 'card',
  },
  bis: {
    slug: 'bis',
    src: '/logos/sources/bis.png',
    label: 'Bank for International Settlements',
    frame: 'card',
  },
  bloomberg: {
    slug: 'bloomberg',
    src: '/logos/sources/bloomberg.png',
    label: 'Bloomberg',
    frame: 'bleed',
  },
  'buenos-aires-times': {
    slug: 'buenos-aires-times',
    src: '/logos/sources/buenos-aires-times.png',
    label: 'Buenos Aires Times',
    frame: 'bleed',
  },
  'capital-fm-kenya': {
    slug: 'capital-fm-kenya',
    src: '/logos/sources/capital-fm-kenya.png',
    label: 'Capital FM Kenya',
    frame: 'bleed',
  },
  'cbs-news': {
    slug: 'cbs-news',
    src: '/logos/sources/cbs-news.png',
    label: 'CBS News',
    frame: 'bleed',
  },
  'channels-tv': {
    slug: 'channels-tv',
    src: '/logos/sources/channels-tv.png',
    label: 'Channels Television',
    frame: 'float',
  },
  cloudflare: {
    slug: 'cloudflare',
    src: '/logos/sources/cloudflare.png',
    label: 'Cloudflare Blog',
    frame: 'bleed',
  },
  cna: {
    slug: 'cna',
    src: '/logos/sources/cna.png',
    label: 'CNA (Singapore)',
    frame: 'card',
  },
  'daily-maverick': {
    slug: 'daily-maverick',
    src: '/logos/sources/daily-maverick.png',
    label: 'Daily Maverick',
    frame: 'card',
  },
  'daily-trust': {
    slug: 'daily-trust',
    src: '/logos/sources/daily-trust.png',
    label: 'Daily Trust',
    frame: 'card',
    padded: true,
  },
  dawn: {
    slug: 'dawn',
    src: '/logos/sources/dawn.png',
    label: 'Dawn',
    frame: 'card',
    padded: true,
  },
  deepmind: {
    slug: 'deepmind',
    src: '/logos/sources/deepmind.png',
    label: 'Google DeepMind',
    frame: 'float',
  },
  dw: {
    slug: 'dw',
    src: '/logos/sources/dw.png',
    label: 'DW News',
    frame: 'bleed',
  },
  ecb: {
    slug: 'ecb',
    src: '/logos/sources/ecb.png',
    label: 'European Central Bank',
    frame: 'bleed',
  },
  economist: {
    slug: 'economist',
    src: '/logos/sources/economist.png',
    label: 'The Economist',
    frame: 'bleed',
  },
  'el-pais': {
    slug: 'el-pais',
    src: '/logos/sources/el-pais.png',
    label: 'El País English',
    frame: 'card',
  },
  esa: {
    slug: 'esa',
    src: '/logos/sources/esa.png',
    label: 'European Space Agency',
    frame: 'bleed',
  },
  'euromaidan-press': {
    slug: 'euromaidan-press',
    src: '/logos/sources/euromaidan-press.png',
    label: 'Euromaidan Press',
    frame: 'card',
    padded: true,
  },
  euronews: {
    slug: 'euronews',
    src: '/logos/sources/euronews.png',
    label: 'Euronews',
    frame: 'bleed',
  },
  'european-commission': {
    slug: 'european-commission',
    src: '/logos/sources/european-commission.png',
    label: 'European Commission',
    frame: 'card',
  },
  'federal-reserve': {
    slug: 'federal-reserve',
    src: '/logos/sources/federal-reserve.png',
    label: 'Federal Reserve',
    frame: 'bleed',
  },
  'financial-times': {
    slug: 'financial-times',
    src: '/logos/sources/financial-times.png',
    label: 'Financial Times',
    frame: 'bleed',
  },
  france24: {
    slug: 'france24',
    src: '/logos/sources/france24.png',
    label: 'France 24',
    frame: 'bleed',
  },
  'globe-and-mail': {
    slug: 'globe-and-mail',
    src: '/logos/sources/globe-and-mail.png',
    label: 'The Globe and Mail',
    frame: 'bleed',
  },
  'gov-uk': {
    slug: 'gov-uk',
    src: '/logos/sources/gov-uk.png',
    label: 'UK Government',
    frame: 'bleed',
  },
  guardian: {
    slug: 'guardian',
    src: '/logos/sources/guardian.png',
    label: 'The Guardian',
    frame: 'bleed',
  },
  huggingface: {
    slug: 'huggingface',
    src: '/logos/sources/huggingface.png',
    label: 'Hugging Face',
    frame: 'float',
  },
  iaea: {
    slug: 'iaea',
    src: '/logos/sources/iaea.png',
    label: 'IAEA News',
    frame: 'card',
  },
  'india-today': {
    slug: 'india-today',
    src: '/logos/sources/india-today.png',
    label: 'India Today',
    frame: 'card',
  },
  'inside-climate-news': {
    slug: 'inside-climate-news',
    src: '/logos/sources/inside-climate-news.png',
    label: 'Inside Climate News',
    frame: 'float',
  },
  'japan-times': {
    slug: 'japan-times',
    src: '/logos/sources/japan-times.png',
    label: 'The Japan Times',
    frame: 'card',
  },
  'jerusalem-post': {
    slug: 'jerusalem-post',
    src: '/logos/sources/jerusalem-post.png',
    label: 'The Jerusalem Post',
    frame: 'float',
  },
  'joy-online': {
    slug: 'joy-online',
    src: '/logos/sources/joy-online.png',
    label: 'Joy Online',
    frame: 'card',
  },
  'le-monde': {
    slug: 'le-monde',
    src: '/logos/sources/le-monde.png',
    label: 'Le Monde',
    frame: 'bleed',
  },
  mercopress: {
    slug: 'mercopress',
    src: '/logos/sources/mercopress.png',
    label: 'MercoPress',
    frame: 'bleed',
  },
  meta: {
    slug: 'meta',
    src: '/logos/sources/meta.png',
    label: 'Meta Newsroom',
    frame: 'card',
  },
  'middle-east-eye': {
    slug: 'middle-east-eye',
    src: '/logos/sources/middle-east-eye.png',
    label: 'Middle East Eye',
    frame: 'bleed',
  },
  'mit-tech-review': {
    slug: 'mit-tech-review',
    src: '/logos/sources/mit-tech-review.png',
    label: 'MIT Technology Review',
    frame: 'float',
  },
  nairametrics: {
    slug: 'nairametrics',
    src: '/logos/sources/nairametrics.png',
    label: 'Nairametrics',
    frame: 'bleed',
  },
  nasa: {
    slug: 'nasa',
    src: '/logos/sources/nasa.png',
    label: 'NASA Breaking News',
    frame: 'float',
  },
  'nbc-news': {
    slug: 'nbc-news',
    src: '/logos/sources/nbc-news.png',
    label: 'NBC News',
    frame: 'float',
  },
  'new-scientist': {
    slug: 'new-scientist',
    src: '/logos/sources/new-scientist.png',
    label: 'New Scientist',
    frame: 'card',
  },
  'newsroom-nz': {
    slug: 'newsroom-nz',
    src: '/logos/sources/newsroom-nz.png',
    label: 'Newsroom NZ',
    frame: 'card',
    padded: true,
  },
  npr: {
    slug: 'npr',
    src: '/logos/sources/npr.png',
    label: 'NPR News',
    frame: 'card',
  },
  nvidia: {
    slug: 'nvidia',
    src: '/logos/sources/nvidia.png',
    label: 'NVIDIA Technical Blog',
    frame: 'card',
  },
  nyt: {
    slug: 'nyt',
    src: '/logos/sources/nyt.png',
    label: 'The New York Times',
    frame: 'card',
  },
  openai: {
    slug: 'openai',
    src: '/logos/sources/openai.png',
    label: 'OpenAI',
    frame: 'card',
    padded: true,
  },
  'phys-org': {
    slug: 'phys-org',
    src: '/logos/sources/phys-org.png',
    label: 'Phys.org',
    frame: 'card',
    padded: true,
  },
  politico: {
    slug: 'politico',
    src: '/logos/sources/politico.png',
    label: 'Politico',
    frame: 'bleed',
  },
  'premium-times': {
    slug: 'premium-times',
    src: '/logos/sources/premium-times.png',
    label: 'Premium Times',
    frame: 'card',
  },
  propublica: {
    slug: 'propublica',
    src: '/logos/sources/propublica.png',
    label: 'ProPublica',
    frame: 'card',
    padded: true,
  },
  punch: {
    slug: 'punch',
    src: '/logos/sources/punch.png',
    label: 'Punch',
    frame: 'card',
  },
  rappler: {
    slug: 'rappler',
    src: '/logos/sources/rappler.png',
    label: 'Rappler',
    frame: 'float',
  },
  'rest-of-world': {
    slug: 'rest-of-world',
    src: '/logos/sources/rest-of-world.png',
    label: 'Rest of World',
    frame: 'bleed',
  },
  reuters: {
    slug: 'reuters',
    src: '/logos/sources/reuters.png',
    label: 'Reuters',
    frame: 'card',
    padded: true,
  },
  'rio-times': {
    slug: 'rio-times',
    src: '/logos/sources/rio-times.png',
    label: 'The Rio Times',
    frame: 'float',
  },
  'science-aaas': {
    slug: 'science-aaas',
    src: '/logos/sources/science-aaas.png',
    label: 'Science (AAAS)',
    frame: 'bleed',
  },
  'science-daily': {
    slug: 'science-daily',
    src: '/logos/sources/science-daily.png',
    label: 'Science Daily',
    frame: 'card',
  },
  scmp: {
    slug: 'scmp',
    src: '/logos/sources/scmp.png',
    label: 'South China Morning Post',
    frame: 'card',
    padded: true,
  },
  sec: {
    slug: 'sec',
    src: '/logos/sources/sec.png',
    label: 'US SEC',
    frame: 'card',
    padded: true,
  },
  semafor: {
    slug: 'semafor',
    src: '/logos/sources/semafor.png',
    label: 'Semafor',
    frame: 'bleed',
  },
  'sky-news': {
    slug: 'sky-news',
    src: '/logos/sources/sky-news.png',
    label: 'Sky News',
    frame: 'bleed',
  },
  'stat-news': {
    slug: 'stat-news',
    src: '/logos/sources/stat-news.png',
    label: 'STAT News',
    frame: 'float',
  },
  'straits-times': {
    slug: 'straits-times',
    src: '/logos/sources/straits-times.png',
    label: 'The Straits Times',
    frame: 'bleed',
  },
  'sydney-morning-herald': {
    slug: 'sydney-morning-herald',
    src: '/logos/sources/sydney-morning-herald.png',
    label: 'Sydney Morning Herald',
    frame: 'bleed',
  },
  techcabal: {
    slug: 'techcabal',
    src: '/logos/sources/techcabal.png',
    label: 'TechCabal',
    frame: 'bleed',
  },
  techcrunch: {
    slug: 'techcrunch',
    src: '/logos/sources/techcrunch.png',
    label: 'TechCrunch',
    frame: 'bleed',
  },
  'the-africa-report': {
    slug: 'the-africa-report',
    src: '/logos/sources/the-africa-report.png',
    label: 'The Africa Report',
    frame: 'bleed',
  },
  'the-hindu': {
    slug: 'the-hindu',
    src: '/logos/sources/the-hindu.png',
    label: 'The Hindu',
    frame: 'card',
    padded: true,
  },
  'the-national': {
    slug: 'the-national',
    src: '/logos/sources/the-national.png',
    label: 'The National (UAE)',
    frame: 'card',
  },
  'the-verge': {
    slug: 'the-verge',
    src: '/logos/sources/the-verge.png',
    label: 'The Verge',
    frame: 'card',
    padded: true,
  },
  'times-of-india': {
    slug: 'times-of-india',
    src: '/logos/sources/times-of-india.png',
    label: 'Times of India',
    frame: 'float',
  },
  'un-news': {
    slug: 'un-news',
    src: '/logos/sources/un-news.png',
    label: 'UN News',
    frame: 'card',
    padded: true,
  },
  upi: {
    slug: 'upi',
    src: '/logos/sources/upi.png',
    label: 'UPI World News',
    frame: 'card',
  },
  'us-fda': {
    slug: 'us-fda',
    src: '/logos/sources/us-fda.png',
    label: 'US FDA Press Releases',
    frame: 'bleed',
  },
  'us-state-dept': {
    slug: 'us-state-dept',
    src: '/logos/sources/us-state-dept.png',
    label: 'US State Department',
    frame: 'float',
  },
  vanguard: {
    slug: 'vanguard',
    src: '/logos/sources/vanguard.png',
    label: 'Vanguard Nigeria',
    frame: 'card',
    padded: true,
  },
  'washington-post': {
    slug: 'washington-post',
    src: '/logos/sources/washington-post.png',
    label: 'The Washington Post',
    frame: 'float',
  },
  who: {
    slug: 'who',
    src: '/logos/sources/who.png',
    label: 'WHO News',
    frame: 'card',
    padded: true,
  },
  wired: {
    slug: 'wired',
    src: '/logos/sources/wired.png',
    label: 'WIRED',
    frame: 'bleed',
  },
  wto: {
    slug: 'wto',
    src: '/logos/sources/wto.png',
    label: 'WTO News',
    frame: 'card',
    padded: true,
  },
  yonhap: {
    slug: 'yonhap',
    src: '/logos/sources/yonhap.png',
    label: 'Yonhap News Agency',
    frame: 'card',
  },
};

const DOMAIN_TO_SLUG: Record<string, string> = {
  '404media.co': '404-media',
  'aa.com.tr': 'anadolu',
  'abc.net.au': 'abc-australia',
  'abcnews.com': 'abc-news',
  'abcnews.go.com': 'abc-news',
  'about.fb.com': 'meta',
  'about.meta.com': 'meta',
  'afp.com': 'afp',
  'africanews.com': 'africanews',
  'aljazeera.com': 'al-jazeera',
  'anthropic.com': 'anthropic',
  'ap.org': 'ap-news',
  'apnews.com': 'ap-news',
  'arabnews.com': 'arab-news',
  'arstechnica.com': 'ars-technica',
  'axios.com': 'axios',
  'balkaninsight.com': 'balkan-insight',
  'bankofengland.co.uk': 'bank-of-england',
  'batimes.com.ar': 'buenos-aires-times',
  'bbc.co.uk': 'bbc',
  'bbc.com': 'bbc',
  'bbci.co.uk': 'bbc',
  'bis.org': 'bis',
  'blog.cloudflare.com': 'cloudflare',
  'bloomberg.com': 'bloomberg',
  'boj.or.jp': 'bank-of-japan',
  'capitalfm.africa': 'capital-fm-kenya',
  'capitalfm.co.ke': 'capital-fm-kenya',
  'cbsnews.com': 'cbs-news',
  'channelnewsasia.com': 'cna',
  'channelstv.com': 'channels-tv',
  'cloudflare.com': 'cloudflare',
  'dailymaverick.co.za': 'daily-maverick',
  'dailytrust.com': 'daily-trust',
  'dawn.com': 'dawn',
  'deepmind.com': 'deepmind',
  'deepmind.google': 'deepmind',
  'developer.nvidia.com': 'nvidia',
  'dw.com': 'dw',
  'ec.europa.eu': 'european-commission',
  'ecb.europa.eu': 'ecb',
  'economist.com': 'economist',
  'elpais.com': 'el-pais',
  'en.mercopress.com': 'mercopress',
  'en.yna.co.kr': 'yonhap',
  'english.elpais.com': 'el-pais',
  'esa.int': 'esa',
  'euromaidanpress.com': 'euromaidan-press',
  'euronews.com': 'euronews',
  'fb.com': 'meta',
  'fda.gov': 'us-fda',
  'federalreserve.gov': 'federal-reserve',
  'france24.com': 'france24',
  'ft.com': 'financial-times',
  'go.com': 'abc-news',
  'gov.uk': 'gov-uk',
  'guardian.co.uk': 'guardian',
  'huggingface.co': 'huggingface',
  'iaea.org': 'iaea',
  'indiatimes.com': 'times-of-india',
  'indiatoday.in': 'india-today',
  'insideclimatenews.org': 'inside-climate-news',
  'japantimes.co.jp': 'japan-times',
  'jpost.com': 'jerusalem-post',
  'lemonde.fr': 'le-monde',
  'mercopress.com': 'mercopress',
  'meta.com': 'meta',
  'middleeasteye.net': 'middle-east-eye',
  'myjoyonline.com': 'joy-online',
  'nairametrics.com': 'nairametrics',
  'nasa.gov': 'nasa',
  'nbcnews.com': 'nbc-news',
  'news.sky.com': 'sky-news',
  'news.un.org': 'un-news',
  'newscientist.com': 'new-scientist',
  'newsroom.co.nz': 'newsroom-nz',
  'npr.org': 'npr',
  'nvidia.com': 'nvidia',
  'nytimes.com': 'nyt',
  'openai.com': 'openai',
  'phys.org': 'phys-org',
  'politico.com': 'politico',
  'politico.eu': 'politico',
  'premiumtimesng.com': 'premium-times',
  'propublica.org': 'propublica',
  'punchng.com': 'punch',
  'rappler.com': 'rappler',
  'restofworld.org': 'rest-of-world',
  'reuters.com': 'reuters',
  'riotimesonline.com': 'rio-times',
  'science.org': 'science-aaas',
  'sciencedaily.com': 'science-daily',
  'scmp.com': 'scmp',
  'sec.gov': 'sec',
  'semafor.com': 'semafor',
  'sky.com': 'sky-news',
  'skynews.com': 'sky-news',
  'smh.com.au': 'sydney-morning-herald',
  'state.gov': 'us-state-dept',
  'statnews.com': 'stat-news',
  'straitstimes.com': 'straits-times',
  'techcabal.com': 'techcabal',
  'techcrunch.com': 'techcrunch',
  'technologyreview.com': 'mit-tech-review',
  'theafricareport.com': 'the-africa-report',
  'theglobeandmail.com': 'globe-and-mail',
  'theguardian.com': 'guardian',
  'thehindu.com': 'the-hindu',
  'thenationalnews.com': 'the-national',
  'theverge.com': 'the-verge',
  'timesofindia.indiatimes.com': 'times-of-india',
  'un.org': 'un-news',
  'upi.com': 'upi',
  'vanguardngr.com': 'vanguard',
  'washingtonpost.com': 'washington-post',
  'who.int': 'who',
  'wired.com': 'wired',
  'wto.org': 'wto',
  'yna.co.kr': 'yonhap',
};

/** Ordered from most specific to most general to avoid collisions (e.g. ABC Australia vs ABC News, Science Daily vs Science AAAS). */
const NAME_RULES: readonly [RegExp, string][] = [
  [/abc\s*news\s*\(?australia\)?|australian broadcasting/i, 'abc-australia'],
  [/\babc\s*news\b/i, 'abc-news'],
  [/\b404\s*media\b/i, '404-media'],
  [/\bafricanews\b/i, 'africanews'],
  [/\bthe\s*africa\s*report\b|\bafrica\s*report\b/i, 'the-africa-report'],
  [/\bal\s*jazeera\b/i, 'al-jazeera'],
  [/\banadolu(?:\s*agency)?\b/i, 'anadolu'],
  [/\banthropic\b/i, 'anthropic'],
  [/\bap\s*news\b|\bassociated\s*press\b|^ap$/i, 'ap-news'],
  [/\barab\s*news\b/i, 'arab-news'],
  [/\bars\s*technica\b/i, 'ars-technica'],
  [/\baxios\b/i, 'axios'],
  [/\bbalkan\s*insight\b/i, 'balkan-insight'],
  [/bank\s*of\s*england/i, 'bank-of-england'],
  [/bank\s*of\s*japan|\bboj\b/i, 'bank-of-japan'],
  [/bank\s*for\s*international\s*settlements|\bbis\b/i, 'bis'],
  [/\bbbc\b/i, 'bbc'],
  [/\bbloomberg\b/i, 'bloomberg'],
  [/buenos\s*aires\s*times|\bbatimes\b/i, 'buenos-aires-times'],
  [/capital\s*fm(?:\s*kenya)?/i, 'capital-fm-kenya'],
  [/\bcbs\s*news\b/i, 'cbs-news'],
  [/channels\s*t(?:ele)?v(?:ision)?\b/i, 'channels-tv'],
  [/\bcloudflare\b/i, 'cloudflare'],
  [/\bcna\b|channel\s*news\s*asia/i, 'cna'],
  [/daily\s*maverick/i, 'daily-maverick'],
  [/daily\s*trust/i, 'daily-trust'],
  [/\bdawn(?:\s*news|\s*pakistan)?\b/i, 'dawn'],
  [/deepmind/i, 'deepmind'],
  [/\bdw\s*news\b|deutsche\s*welle|\bdw\b/i, 'dw'],
  [/european\s*central\s*bank|\becb\b/i, 'ecb'],
  [/european\s*commission|\bec\.europa\.eu\b/i, 'european-commission'],
  [/european\s*space\s*agency|\besa\b/i, 'esa'],
  [/economist/i, 'economist'],
  [/el\s*pa[ií]s/i, 'el-pais'],
  [/euromaidan\s*press/i, 'euromaidan-press'],
  [/\beuronews\b/i, 'euronews'],
  [/federal\s*reserve|\bfed\b/i, 'federal-reserve'],
  [/financial\s*times|^ft$/i, 'financial-times'],
  [/france\s*24/i, 'france24'],
  [/globe\s*(?:and|&)\s*mail/i, 'globe-and-mail'],
  [/uk\s*government|\bgov\.uk\b/i, 'gov-uk'],
  [/\bguardian\b/i, 'guardian'],
  [/hugging\s*face/i, 'huggingface'],
  [/\biaea\b|international\s*atomic\s*energy/i, 'iaea'],
  [/india\s*today/i, 'india-today'],
  [/inside\s*climate\s*news/i, 'inside-climate-news'],
  [/japan\s*times/i, 'japan-times'],
  [/jerusalem\s*post|\bjpost\b/i, 'jerusalem-post'],
  [/\bjoy\s*online\b|\bmyjoyonline\b/i, 'joy-online'],
  [/le\s*monde/i, 'le-monde'],
  [/\bmercopress\b/i, 'mercopress'],
  [/\bmeta\s*newsroom\b|\bmeta\s*platforms\b|\bmeta\s*ai\b|^meta$/i, 'meta'],
  [/middle\s*east\s*eye/i, 'middle-east-eye'],
  [/mit\s*tech(?:nology)?\s*review/i, 'mit-tech-review'],
  [/\bnairametrics\b/i, 'nairametrics'],
  [/\bnasa\b|national\s*aeronautics/i, 'nasa'],
  [/\bnbc\s*news\b/i, 'nbc-news'],
  [/new\s*scientist/i, 'new-scientist'],
  [/\bnewsroom\s*nz\b|\bnewsroom\.co\.nz\b/i, 'newsroom-nz'],
  [/\bnpr\b/i, 'npr'],
  [/\bnvidia\b/i, 'nvidia'],
  [/new\s*york\s*times|\bnyt\b/i, 'nyt'],
  [/\bopenai\b/i, 'openai'],
  [/phys\.org/i, 'phys-org'],
  [/\bpolitico\b/i, 'politico'],
  [/premium\s*times/i, 'premium-times'],
  [/\bpropublica\b/i, 'propublica'],
  [/\bpunch\b/i, 'punch'],
  [/\brappler\b/i, 'rappler'],
  [/rest\s*of\s*world/i, 'rest-of-world'],
  [/\breuters\b/i, 'reuters'],
  [/\bafp\b|agence\s*france/i, 'afp'],
  [/\bupi\b|united\s*press\s*international/i, 'upi'],
  [/\byonhap\b/i, 'yonhap'],
  [/\brio\s*times\b/i, 'rio-times'],
  [/science\s*daily/i, 'science-daily'],
  [/\bscience\s*\(aaas\)|\baaas\b|^science$/i, 'science-aaas'],
  [/south\s*china\s*morning\s*post|\bscmp\b/i, 'scmp'],
  [/\bus\s*sec\b|securities\s*and\s*exchange/i, 'sec'],
  [/\bsemafor\b/i, 'semafor'],
  [/sky\s*news/i, 'sky-news'],
  [/\bstat\s*news\b|^stat$/i, 'stat-news'],
  [/straits\s*times/i, 'straits-times'],
  [/sydney\s*morning\s*herald|\bsmh\b/i, 'sydney-morning-herald'],
  [/techcabal/i, 'techcabal'],
  [/techcrunch/i, 'techcrunch'],
  [/\bthe\s*hindu\b/i, 'the-hindu'],
  [/the\s*national\s*\(?uae\)?|\bthenationalnews\b/i, 'the-national'],
  [/the\s*verge/i, 'the-verge'],
  [/times\s*of\s*india/i, 'times-of-india'],
  [/\bun\s*news\b|united\s*nations/i, 'un-news'],
  [/\b(?:us|u\.s\.)?\s*fda\b|food\s*and\s*drug\s*administration/i, 'us-fda'],
  [/\b(?:us|u\.s\.)\s*state\s*dep(?:artmen)?t\b|department\s*of\s*state/i, 'us-state-dept'],
  [/\bvanguard\b/i, 'vanguard'],
  [/washington\s*post/i, 'washington-post'],
  [/world\s*health\s*organization|\bwho\s*news\b|^who$/i, 'who'],
  [/\bwired\b/i, 'wired'],
  [/\bwto\b|world\s*trade\s*organization/i, 'wto'],
];

function cleanHost(input: string): string {
  let s = input.trim().toLowerCase();
  if (!s) return '';
  if (s.includes('://')) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      // keep raw
    }
  }
  s = s.split('/')[0].split('?')[0].split('#')[0];
  s = s.replace(/^(www|feeds|rss|api|m|mobile|amp)\./, '');
  return s;
}

/**
 * Resolve a publisher's canonical brand logo metadata from its domain, feed
 * URL, display name, or wire credit.
 */
export function resolveSourceLogo(
  domainOrName?: string | null,
  fallbackName?: string | null
): SourceLogoMeta | null {
  const probes = [domainOrName, fallbackName].filter(
    (v): v is string => Boolean(v && v.trim())
  );

  // Pass 1: exact & suffix domain lookup
  for (const raw of probes) {
    if (raw.includes('.') && !raw.includes(' ')) {
      const host = cleanHost(raw);
      const exact = DOMAIN_TO_SLUG[host];
      if (exact && REGISTRY[exact]) return REGISTRY[exact];

      // Try last 2 or 3 labels (e.g. feeds.bbci.co.uk -> bbci.co.uk, en.yna.co.kr -> yna.co.kr)
      const parts = host.split('.');
      if (parts.length > 2) {
        const last3 = parts.slice(-3).join('.');
        const last2 = parts.slice(-2).join('.');
        const slug = DOMAIN_TO_SLUG[last3] ?? DOMAIN_TO_SLUG[last2];
        if (slug && REGISTRY[slug]) return REGISTRY[slug];
      }
    }
  }

  // Pass 2: display name & wire credit matching
  for (const raw of probes) {
    const trimmed = raw.trim();
    for (const [pattern, slug] of NAME_RULES) {
      if (pattern.test(trimmed) && REGISTRY[slug]) {
        return REGISTRY[slug];
      }
    }
  }

  // Legacy bare `europa.eu` fallback (disambiguated by Pass 2 when fallbackName is present)
  for (const raw of probes) {
    if (raw.includes('.') && !raw.includes(' ') && cleanHost(raw) === 'europa.eu') {
      return REGISTRY.ecb;
    }
  }

  return null;
}

/** Convenience accessor for pure SVG `<image href={...} />` renderers. */
export function getSourceLogoSrc(
  domainOrName?: string | null,
  fallbackName?: string | null
): string | null {
  return resolveSourceLogo(domainOrName, fallbackName)?.src ?? null;
}

/** Crisp 1-2 character fallback monogram when an unknown future domain appears. */
export function getSourceInitials(name?: string | null): string {
  const cleaned = (name || '')
    .replace(/^the\s+/i, '')
    .replace(/\([^)]*\)/g, '')
    .trim();
  if (!cleaned) return 'U';
  const words = cleaned.split(/[\s.-]+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}
