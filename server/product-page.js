// Página de produto (/<slug>, ex.: /seguro-auto) montada no servidor com o produto
// do banco (editado no CRM): título, descrição, preços, coberturas, seguradoras,
// perguntas frequentes, Open Graph e dados estruturados vão no HTML — Google,
// ChatGPT, WhatsApp e redes sociais leem tudo sem executar JavaScript.
// Os dados completos seguem em window.PRODUTOS para o produto.js (sanfona da FAQ).
const db = require('./db');
const { fromRow } = require('./produtos');
const { readPage, renderPage, carregarValores } = require('./editable');
const seo = require('./seo');

const { SITE_NAME, esc, jsonForScript } = seo;
const WHATSAPP = '5512976002718';
const PRODUTOS_SCRIPT = /<script src="assets\/js\/produtos\.js"><\/script>/;

// Troca o texto interno do elemento com o id informado (elementos sem tags filhas).
function setText(html, id, value) {
  const re = new RegExp(`(<[a-z0-9]+[^>]*\\bid="${id}"[^>]*>)[^<]*(<)`, 'i');
  return html.replace(re, (_m, open, close) => open + esc(value) + close);
}

// Troca o conteúdo de um <div id="..."> que no arquivo só tem um comentário.
function setInner(html, id, inner) {
  const re = new RegExp(`(<div[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(</div>)`);
  return html.replace(re, (_m, open, close) => open + inner + close);
}

// Corta no limite de palavras (descrição do Google: ~155 caracteres).
function clip(text, max = 158) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

const GRUPO_SECAO = { seguros: '/#produtos', saude: '/#saude', outros: '/#outros-produtos' };

function imagemAbsoluta(base, url) {
  if (/^https:\/\//.test(url)) return url;
  if (url) return `${base}/${url.replace(/^\//, '')}`;
  return '';
}

function render(template, valores, p, base) {
  const { id, ativo, ordem, atualizado_em, ...dados } = p;
  const path = seo.productPath(p.slug);
  const url = `${base}${path}`;
  const title = `${p.nome} | ${SITE_NAME}`;
  const desc = clip(`${p.tagline || p.nome} — ${SITE_NAME}, corretora de seguros em Jacareí, Vale do Paraíba e Litoral Norte. Cotação gratuita.`);
  const image = imagemAbsoluta(base, p.imagem_url) || `${base}/assets/img/logo-vida-de-ouro-escuro.png`;
  const wpp = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(`Olá! Vim pelo site e gostaria de uma cotação de ${p.nome}.`)}`;
  const secao = GRUPO_SECAO[p.grupo] || '/#produtos';

  let html = renderPage(template, valores)
    .replace(/<title[^>]*>[\s\S]*?<\/title>/, () => `<title id="pageTitle">${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, (_m, a) => a + esc(desc))
    .replace(/<meta name="description"[^>]*>/, (m) => (p.palavras_chave
      ? `${m}\n  <meta name="keywords" content="${esc(p.palavras_chave)}" />` : m))
    .replace(/(<meta property="og:title" id="ogTitle" content=")[^"]*/, (_m, a) => a + esc(title))
    .replace(/(<meta property="og:description" id="ogDescription" content=")[^"]*/, (_m, a) => a + esc(desc))
    .replace(/(<meta property="og:image" content=")[^"]*/, (_m, a) => a + esc(image))
    .replace(PRODUTOS_SCRIPT, () => `<script>window.PRODUTOS = ${jsonForScript({ [p.slug]: dados })};</script>`)
    .replace(/(<span id="bcCategoria">)/, `<a href="${secao}">$1`).replace(/(<span id="bcCategoria">[^<]*<\/span>)/, '$1</a>')
    .replace(/(<a id="(?:heroCtaWpp|ctaWpp)" href=")[^"]*/g, (_m, a) => a + esc(wpp))
    .replace(/<img id="produtoHeroImg" class="produto-hero__img" alt="" \/>/, () => (p.imagem_url
      ? `<img id="produtoHeroImg" class="produto-hero__img" src="${esc(p.imagem_url)}" alt="${esc(p.nome)}" fetchpriority="high" decoding="async" />`
      : '<img id="produtoHeroImg" class="produto-hero__img" alt="" />'));

  const textos = {
    pageH1: p.nome, pageTagline: p.tagline, pageTag: p.tag, bcNome: p.nome, bcCategoria: p.categoria,
    introCategoria: p.categoria, introNome: p.nome, pageDescricao: p.descricao, pagePublico: p.publico,
    faqNome: String(p.nome || '').toLowerCase(),
  };
  for (const [elId, value] of Object.entries(textos)) html = setText(html, elId, value);

  if (p.precos.length) {
    html = html.replace('<div class="precos" id="pagePrecos" hidden></div>', () => `<div class="precos" id="pagePrecos">`
      + `<div class="precos__lista">${p.precos.map((x) => `<div class="preco"><small>${esc(x.rotulo)}</small><strong>a partir de ${esc(x.valor)} <span>/mês</span></strong></div>`).join('')}</div>`
      + '<p class="precos__nota">Valores de referência por pessoa, sujeitos a idade, perfil e reajustes da operadora.</p></div>');
  }
  html = setInner(html, 'coberturasGrid', p.coberturas.map((c) => `<div class="cob-card"><h3>${esc(c.t)}</h3><p>${esc(c.d)}</p></div>`).join(''));
  html = setInner(html, 'segList', p.seguradoras.map((s) => `<span class="seg-chip">${esc(s)}</span>`).join(''));
  html = setInner(html, 'faqList', p.faq.map((f) => '<div class="faq__item">'
    + `<button class="faq__q" aria-expanded="false">${esc(f.q)} <span class="faq__ic">+</span></button>`
    + `<div class="faq__a"><p>${esc(f.a)}</p></div></div>`).join(''));

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Service',
      '@id': `${url}#servico`,
      name: p.nome,
      description: p.descricao || p.tagline,
      serviceType: p.categoria || undefined,
      category: p.categoria || undefined,
      image,
      url,
      areaServed: [
        { '@type': 'City', name: 'Jacareí' },
        { '@type': 'City', name: 'São José dos Campos' },
        { '@type': 'AdministrativeArea', name: 'Vale do Paraíba e Litoral Norte – SP' },
      ],
      provider: seo.organizationRef(base),
      brand: p.seguradoras.length ? p.seguradoras.map((name) => ({ '@type': 'Brand', name })) : undefined,
    },
    seo.webPage(base, { path, title, description: desc }),
    seo.breadcrumb(base, [
      ...(p.categoria ? [{ name: p.categoria, path: secao }] : []),
      { name: p.nome, path },
    ]),
    p.faq.length ? {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: p.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    } : null,
  ];
  return { html, path, jsonLd };
}

// Página de produto inexistente/oculto: 404 com noindex (nunca vai para o Google).
function notFound(req, res, template) {
  const html = template.replace(PRODUTOS_SCRIPT, '<script>window.PRODUTOS = {};</script>');
  const page = seo.finalize(html, req, { path: req.path, noindex: true });
  return res.status(404).type('html').send(page.html);
}

module.exports = function productPage() {
  return async (req, res) => {
    const template = readPage('produto.html');
    const slug = String(req.params.slug || '');
    let row;
    let valores = {};
    try {
      row = seo.isSlug(slug) ? await db.get('SELECT * FROM produtos WHERE slug=? AND ativo=1', slug) : undefined;
      // Textos comuns da página de produto e rodapé editados no CRM.
      valores = await carregarValores(db);
    } catch (err) {
      // Banco indisponível: entrega a página com o catálogo estático do site.
      console.error('Página de produto sem banco:', err.message);
      const page = seo.finalize(template, req, { path: req.path });
      return res.type('html').send(page.html);
    }
    if (!row) return notFound(req, res, renderPage(template, valores));

    const out = render(template, valores, fromRow(row), seo.siteUrl(req));
    res.type('html').send(seo.finalize(out.html, req, { path: out.path, jsonLd: out.jsonLd }).html);
  };
};

module.exports.notFound = notFound;
