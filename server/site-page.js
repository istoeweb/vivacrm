// Entrega as páginas institucionais (início, sobre, contato, política, blog) já
// com os textos editados no CRM aplicados no servidor — o Google, o ChatGPT e as
// prévias de links leem o conteúdo final, sem depender de JavaScript.
// Se o banco estiver fora, a página sai com os textos do arquivo (o site não cai).
const db = require('./db');
const { readPage, renderPage, carregarValores } = require('./editable');
const seo = require('./seo');

// Arquivo público → id da página no CRM (usado no título/descrição de SEO).
const PAGE_IDS = {
  'index.html': 'home',
  'sobre.html': 'sobre',
  'contato.html': 'contato',
  'politica-de-privacidade.html': 'politica',
  'blog.html': 'blog',
};

// Tipo schema.org e nome curto (trilha de navegação) de cada página.
const PAGE_SCHEMA = {
  'index.html': { type: 'WebPage' },
  'sobre.html': { type: 'AboutPage', name: 'Sobre' },
  'contato.html': { type: 'ContactPage', name: 'Contato' },
  'politica-de-privacidade.html': { type: 'WebPage', name: 'Política de Privacidade' },
  'blog.html': { type: 'CollectionPage', name: 'Blog' },
};

const meta = (html, re) => seo.textOf((html.match(re) || [])[1]);

function jsonLdFor(arquivo, html, base) {
  const path = seo.PAGE_PATHS[arquivo];
  const { type, name } = PAGE_SCHEMA[arquivo];
  const title = meta(html, /<title[^>]*>([\s\S]*?)<\/title>/);
  const description = meta(html, /<meta name="description"[^>]*content="([^"]*)"/);
  const out = [seo.webPage(base, { path, type, title, description })];
  if (arquivo === 'index.html') {
    out.unshift({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${base}/#site`,
      name: seo.SITE_NAME,
      url: `${base}/`,
      inLanguage: 'pt-BR',
      publisher: seo.organizationRef(base),
    });
  } else {
    out.push(seo.breadcrumb(base, [{ name, path }]));
  }
  const faq = seo.faqFromHtml(html);
  if (faq) out.push(faq);
  return out;
}

module.exports = function sitePage(_siteDir) {
  // extra(html, req): ajuste opcional da página (ex.: lista de artigos no blog).
  return (arquivo, extra) => async (req, res) => {
    let html;
    try {
      html = renderPage(readPage(arquivo), await carregarValores(db), PAGE_IDS[arquivo]);
      if (extra) html = await extra(html, req);
    } catch (err) {
      console.error('Página sem textos do banco:', err.message);
      html = readPage(arquivo);
    }
    const base = seo.siteUrl(req);
    const page = seo.finalize(html, req, { path: seo.PAGE_PATHS[arquivo], jsonLd: jsonLdFor(arquivo, html, base) });
    res.type('html').send(page.html);
  };
};

module.exports.PAGE_IDS = PAGE_IDS;
