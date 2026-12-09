/*
 * SEO do site institucional, aplicado no servidor a toda página HTML pública.
 *
 * - Endereços amigáveis: /sobre, /contato, /blog, /politica-de-privacidade,
 *   /<produto> (ex.: /seguro-auto) e /blog/<artigo>. Os antigos (*.html e
 *   produto.html?slug=...) redirecionam com 301 para estes.
 * - Links internos, imagens e scripts viram caminhos a partir da raiz (/assets/...),
 *   para funcionarem em qualquer nível de URL (/blog/artigo).
 * - Domínio único em canonical, Open Graph, JSON-LD e sitemap: SITE_URL, ou o
 *   host da requisição quando não definido.
 * - Google: verificação do Search Console (GOOGLE_SITE_VERIFICATION), Google Tag
 *   Manager (GTM_ID) ou GA4 direto (GA4_ID), com Consent Mode v2 ligado ao aviso
 *   de cookies do site (LGPD).
 * - robots.txt com acesso explícito ao Googlebot e aos robôs de busca da OpenAI.
 */

const SITE_NAME = 'Vida de Ouro Jacareí';
const LEGACY_HOST = 'https://vidadeouro.com.br';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON seguro dentro de <script>: "</script>" no texto não fecha a tag.
const jsonForScript = (v) => JSON.stringify(v)
  .replace(/</g, '\\u003c')
  .split(String.fromCharCode(0x2028)).join('\\u2028')
  .split(String.fromCharCode(0x2029)).join('\\u2029');

// Arquivo → endereço público.
const PAGE_PATHS = {
  'index.html': '/',
  'sobre.html': '/sobre',
  'contato.html': '/contato',
  'politica-de-privacidade.html': '/politica-de-privacidade',
  'blog.html': '/blog',
};
const PATH_PAGES = Object.fromEntries(Object.entries(PAGE_PATHS).map(([f, p]) => [p, f]));

// Endereços que um produto não pode usar (são páginas ou pastas do sistema).
const RESERVED = new Set(['sobre', 'contato', 'blog', 'politica-de-privacidade', 'crm', 'api', 'assets',
  'robots.txt', 'sitemap.xml', 'favicon.ico', 'index', 'produto', 'artigo', 'produtos', 'seguros']);

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 140 = o mesmo limite do slugify do blog (routes/blog.js): artigos de título longo
// geram slugs maiores que 80 e precisam abrir em /blog/<slug>.
const isSlug = (s) => typeof s === 'string' && s.length <= 140 && SLUG_RE.test(s);
const productPath = (slug) => `/${encodeURIComponent(slug)}`;
const articlePath = (slug) => `/blog/${encodeURIComponent(slug)}`;

function siteUrl(req) {
  const env = process.env.SITE_URL;
  if (env) return env.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

// Caminho antigo/relativo → endereço novo. Devolve null quando não é do site.
function mapPath(value) {
  const m = /^\/?([a-z0-9-]+\.html)?(\?[^#]*)?(#.*)?$/i.exec(value);
  if (m && (m[1] || m[3])) {
    const [, file = '', query = '', hash = ''] = m;
    const f = file.toLowerCase();
    if (!f && hash) return null; // "#secao": âncora da própria página
    const slug = new URLSearchParams(query).get('slug');
    if (f === 'produto.html') return isSlug(slug) ? productPath(slug) + hash : null;
    if (f === 'artigo.html') return isSlug(slug) ? articlePath(slug) + hash : null;
    if (PAGE_PATHS[f]) return PAGE_PATHS[f] + hash;
    return null;
  }
  if (/^assets\//.test(value)) return `/${value}`;
  return null;
}

// Reescreve href/src (e as URLs absolutas do domínio antigo em content/JSON-LD).
function rewriteLinks(html, base) {
  const legacy = new RegExp(`^${LEGACY_HOST.replace(/\./g, '\\.')}(/[^"]*)?$`);
  let out = html.replace(/\b(href|src|content)="([^"]*)"/g, (all, attr, value) => {
    const abs = legacy.exec(value);
    if (abs) {
      const rest = (abs[1] || '/').replace(/^\//, '');
      return `${attr}="${base}${rest ? (mapPath(rest) || `/${rest}`) : '/'}"`;
    }
    if (attr === 'content') return all;
    const mapped = mapPath(value);
    return mapped ? `${attr}="${mapped}"` : all;
  });
  // URLs do domínio antigo que sobraram (ex.: dentro de JSON-LD).
  out = out.split(LEGACY_HOST).join(base);
  return out;
}

/* ---------- Google: Search Console, GTM / GA4 com Consent Mode ---------- */

const GTM_RE = /^GTM-[A-Z0-9]{4,12}$/;
const GA4_RE = /^G-[A-Z0-9]{4,15}$/;

function tracking() {
  const gtm = (process.env.GTM_ID || '').trim().toUpperCase();
  const ga4 = (process.env.GA4_ID || '').trim().toUpperCase();
  return { gtm: GTM_RE.test(gtm) ? gtm : '', ga4: GA4_RE.test(ga4) ? ga4 : '' };
}

// Consent Mode v2: tudo negado até o visitante aceitar no aviso de cookies.
// A escolha fica no localStorage (mesma chave do main.js) e o evento
// cookieConsentChanged atualiza o consentimento sem recarregar a página.
const CONSENT_SCRIPT = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',wait_for_update:500});
(function(){var k='vida_ouro_cookie_consent',g=function(c){gtag('consent','update',{ad_storage:c,ad_user_data:c,ad_personalization:c,analytics_storage:c});};
try{if(localStorage.getItem(k)==='accepted')g('granted');}catch(e){}
window.addEventListener('cookieConsentChanged',function(e){g(e.detail&&e.detail.choice==='accepted'?'granted':'denied');});})();`;

function headTags() {
  const tags = [];
  const gsc = (process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  if (gsc) tags.push(`<meta name="google-site-verification" content="${esc(gsc)}" />`);
  const bing = (process.env.BING_SITE_VERIFICATION || '').trim();
  if (bing) tags.push(`<meta name="msvalidate.01" content="${esc(bing)}" />`);
  const { gtm, ga4 } = tracking();
  if (gtm || ga4) tags.push(`<script>${CONSENT_SCRIPT}</script>`);
  if (gtm) {
    tags.push(`<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${gtm}');</script>`);
  } else if (ga4) {
    tags.push(`<script async src="https://www.googletagmanager.com/gtag/js?id=${ga4}"></script>`);
    tags.push(`<script>gtag('js',new Date());gtag('config','${ga4}');</script>`);
  }
  return tags;
}

function bodyTags() {
  const { gtm } = tracking();
  return gtm
    ? `<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${gtm}" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>`
    : '';
}

// Origens extras na CSP quando GTM/GA4 estão ligados.
function cspExtras() {
  const { gtm, ga4 } = tracking();
  if (!gtm && !ga4) return { script: [], connect: [], frame: [] };
  return {
    script: ['https://www.googletagmanager.com', 'https://*.googletagmanager.com'],
    connect: ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com'],
    frame: gtm ? ['https://www.googletagmanager.com'] : [],
  };
}

/* ---------- dados estruturados comuns ---------- */

// Dados completos da corretora (os mesmos do JSON-LD da página inicial), para o
// Google reconhecer a empresa local em todas as páginas, não só na inicial.
function organizationRef(base) {
  return {
    '@type': 'InsuranceAgency',
    '@id': `${base}/#organizacao`,
    name: SITE_NAME,
    url: `${base}/`,
    image: `${base}/assets/img/logo-vida-de-ouro-escuro.png`,
    logo: `${base}/assets/img/logo-vida-de-ouro-escuro.png`,
    telephone: '+55-12-97600-2718',
    email: 'jacarei@vidadeouro.com.br',
    priceRange: '$$',
    address: {
      '@type': 'PostalAddress',
      streetAddress: 'Rua Dr. Pompílio Mercadante, 398, Sala 2010 – Boulevard Office Mall',
      addressLocality: 'Jacareí',
      addressRegion: 'SP',
      postalCode: '12308-510',
      addressCountry: 'BR',
    },
  };
}

function breadcrumb(base, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: 'Início', path: '/' }, ...items].map((it, i) => ({
      '@type': 'ListItem', position: i + 1, name: it.name, item: `${base}${it.path}`,
    })),
  };
}

function webPage(base, { path, type = 'WebPage', title, description }) {
  return {
    '@context': 'https://schema.org',
    '@type': type,
    '@id': `${base}${path}#pagina`,
    url: `${base}${path}`,
    name: title,
    description: description || undefined,
    inLanguage: 'pt-BR',
    isPartOf: { '@type': 'WebSite', '@id': `${base}/#site`, name: SITE_NAME, url: `${base}/` },
    about: organizationRef(base),
  };
}

const textOf = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// FAQ já renderizada na página (.faq__q / .faq__a) → FAQPage.
function faqFromHtml(html) {
  const items = [];
  const re = /<button[^>]*class="faq__q"[^>]*>([\s\S]*?)<\/button>\s*<div[^>]*class="faq__a"[^>]*>([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(html))) {
    const q = textOf(m[1].replace(/<span class="faq__ic">[\s\S]*?<\/span>/, ''));
    const a = textOf(m[2]);
    if (q && a) items.push({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } });
  }
  return items.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items } : null;
}

/*
 * Ajustes finais de toda página pública:
 *   path       — endereço canônico da página (ex.: "/sobre")
 *   jsonLd     — objetos JSON-LD extras
 *   noindex    — página que não deve ir para o Google (404)
 */
function finalize(html, req, { path, jsonLd = [], noindex = false } = {}) {
  const base = siteUrl(req);
  let out = rewriteLinks(html, base);
  const canonical = `${base}${path || '/'}`;

  const title = textOf((out.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1]);
  if (/<link rel="canonical"/.test(out)) {
    out = out.replace(/(<link rel="canonical"[^>]*href=")[^"]*/, (_m, a) => a + esc(canonical));
  } else {
    out = out.replace(/(<title[^>]*>[\s\S]*?<\/title>)/, (m) => `${m}\n  <link rel="canonical" href="${esc(canonical)}" />`);
  }
  if (/<meta property="og:url"/.test(out)) {
    out = out.replace(/(<meta property="og:url"[^>]*content=")[^"]*/, (_m, a) => a + esc(canonical));
  }

  const robots = noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
  out = out.replace(/[ \t]*<meta name="robots"[^>]*>\r?\n?/g, '');
  const head = [`<meta name="robots" content="${robots}" />`, ...headTags()];
  if (!noindex) {
    for (const obj of jsonLd.filter(Boolean)) head.push(`<script type="application/ld+json">${jsonForScript(obj)}</script>`);
  }
  // Logo após o <meta charset>: GTM e verificação ficam no começo do <head>, como o Google pede.
  out = out.replace(/(<meta charset="[^"]*"\s*\/?>)/i, (m) => `${m}\n  ${head.join('\n  ')}`);
  const body = bodyTags();
  if (body) out = out.replace(/(<body[^>]*>)/i, (m) => `${m}\n  ${body}`);
  return { html: out, base, title };
}

function robotsTxt(base) {
  const rules = ['Allow: /', 'Disallow: /crm/', 'Disallow: /api/'];
  const group = (agents) => [...agents.map((a) => `User-agent: ${a}`), ...rules].join('\n');
  return [
    '# Robôs de busca do Google e da OpenAI (ChatGPT) têm acesso a todo o site público.',
    group(['Googlebot', 'Googlebot-Image', 'Bingbot']),
    group(['OAI-SearchBot', 'ChatGPT-User']),
    group(['*']),
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n\n');
}

module.exports = {
  SITE_NAME, PAGE_PATHS, PATH_PAGES, RESERVED, isSlug, productPath, articlePath,
  siteUrl, mapPath, rewriteLinks, finalize, robotsTxt, cspExtras,
  breadcrumb, webPage, organizationRef, faqFromHtml, textOf, esc, jsonForScript,
};
