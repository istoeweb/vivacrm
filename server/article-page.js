// Artigo do blog (/blog/<slug>) montado no servidor: título, descrição, Open Graph,
// dados estruturados e o TEXTO COMPLETO vão no HTML. Robôs que não executam
// JavaScript (ChatGPT, WhatsApp, Facebook, LinkedIn) leem o artigo inteiro.
// O artigo.js só liga o botão "Copiar link" quando o conteúdo já veio pronto.
const db = require('./db');
const seo = require('./seo');
const { readPage } = require('./editable');

const { SITE_NAME, esc } = seo;
const WHATSAPP = '5512976002718';

function absoluteImage(base, url) {
  const u = String(url || '');
  if (/^https:\/\//.test(u)) return u;
  if (/^\/?assets\//.test(u)) return `${base}/${u.replace(/^\//, '')}`;
  return '';
}

// Mesma formatação do editor do CRM (e do artigo.js): "## " subtítulo,
// "### " intertítulo, "• "/"- "/"* " lista, **negrito** e links https://.
const inline = (s) => esc(s)
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/https:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);

function renderContent(text) {
  const out = [];
  let para = [];
  let list = [];
  const flushPara = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
  const flushList = () => { if (list.length) out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join('')}</ul>`); list = []; };
  String(text || '').split(/\r?\n/).forEach((raw) => {
    const line = raw.trim();
    let m;
    if (!line) { flushPara(); flushList(); } else if ((m = line.match(/^(#{2,3})\s+(.+)/))) {
      flushPara(); flushList();
      out.push(m[1].length === 2 ? `<h2>${inline(m[2])}</h2>` : `<h3>${inline(m[2])}</h3>`);
    } else if ((m = line.match(/^[•\-*]\s+(.+)/))) { flushPara(); list.push(m[1]); } else { flushList(); para.push(line); }
  });
  flushPara(); flushList();
  return out.join('');
}

const isoDate = (d) => (d ? String(d).replace(' ', 'T').slice(0, 19) : undefined);
const brDate = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

function articleHtml(post, url) {
  const image = /^(https:\/\/|\/?assets\/)/.test(String(post.imagem_url || '')) ? post.imagem_url : '';
  const words = String(post.conteudo || '').split(/\s+/).filter(Boolean).length;
  const readTime = `${Math.max(1, Math.round(words / 200))} min de leitura`;
  const metaLine = [post.autor_nome ? `Por ${esc(post.autor_nome)}` : '', brDate(post.publicado_em), readTime].filter(Boolean).join(' · ');
  const wa = `https://wa.me/?text=${encodeURIComponent(`${post.titulo} ${url}`)}`;
  return `<header class="article__head"><span class="section-tag">${esc(post.categoria || 'Conteúdo')}</span>`
    + `<h1>${esc(post.titulo)}</h1><p class="article__meta">${metaLine}</p>`
    + (image ? `<img class="article__image" src="${esc(image)}" alt="${esc(post.titulo)}" fetchpriority="high" decoding="async">` : '')
    + `</header><article class="article__body">${renderContent(post.conteudo)}`
    + `<div class="article__share"><span>Compartilhe:</span><a class="share-btn share-btn--wa" href="${esc(wa)}" target="_blank" rel="noopener noreferrer">WhatsApp</a><button type="button" class="share-btn" id="copyLink">Copiar link</button></div>`
    + '<aside class="article__cta"><h2>Precisa de uma cotação?</h2><p>Fale com nossa equipe e receba orientação personalizada.</p>'
    + `<a class="btn btn--whatsapp" target="_blank" rel="noopener noreferrer" href="https://wa.me/${WHATSAPP}">Chamar no WhatsApp</a></aside></article>`;
}

module.exports = function articlePage() {
  return async (req, res) => {
    let html = readPage('artigo.html');
    const slug = String(req.params.slug || '');
    let post;
    try {
      post = seo.isSlug(slug) && await db.get(`SELECT p.titulo,p.slug,p.resumo,p.conteudo,p.categoria,p.imagem_url,p.palavras_chave,
        p.publicado_em,p.atualizado_em,u.nome AS autor_nome FROM blog_posts p LEFT JOIN usuarios u ON u.id=p.autor_id
        WHERE p.slug=? AND p.status='publicado'`, slug);
    } catch (err) {
      // Banco fora: a página sai vazia e o artigo.js tenta buscar pela API.
      console.error('Artigo sem banco:', err.message);
      return res.type('html').send(seo.finalize(html, req, { path: req.path }).html);
    }
    if (!post) {
      html = html.replace('<p>Carregando artigo...</p>', '<div class="article__body"><p>Este artigo não está disponível. <a href="/blog">Veja os artigos do blog</a>.</p></div>');
      return res.status(404).type('html').send(seo.finalize(html, req, { path: req.path, noindex: true }).html);
    }

    const base = seo.siteUrl(req);
    const path = seo.articlePath(post.slug);
    const url = `${base}${path}`;
    const title = `${post.titulo} | ${SITE_NAME}`;
    const desc = post.resumo || `Artigo do Blog ${SITE_NAME}`;
    const image = absoluteImage(base, post.imagem_url);
    const tags = [
      '<meta property="og:type" content="article">',
      `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
      '<meta property="og:locale" content="pt_BR">',
      `<meta property="og:title" content="${esc(post.titulo)}">`,
      `<meta property="og:description" content="${esc(desc)}">`,
      `<meta property="og:url" content="${esc(url)}">`,
      image && `<meta property="og:image" content="${esc(image)}">`,
      post.publicado_em && `<meta property="article:published_time" content="${esc(isoDate(post.publicado_em))}">`,
      `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    ].filter(Boolean).join('\n  ');
    html = html
      .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`)
      .replace(/(<meta name="description" id="metaDescription" content=")[^"]*/, (_m, p1) => p1 + esc(desc))
      .replace(/(<meta name="keywords" id="metaKeywords" content=")[^"]*/, (_m, p1) => p1 + esc(post.palavras_chave || ''))
      .replace(/<meta name="keywords" id="metaKeywords" content="">/, '')
      .replace('</head>', () => `  ${tags}\n</head>`)
      .replace('<div id="articleContent"><p>Carregando artigo...</p></div>', () => `<div id="articleContent" data-ready="1">${articleHtml(post, url)}</div>`);

    const jsonLd = [
      {
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        '@id': `${url}#artigo`,
        headline: post.titulo,
        description: desc,
        image: image || undefined,
        datePublished: isoDate(post.publicado_em),
        dateModified: isoDate(post.atualizado_em || post.publicado_em),
        articleSection: post.categoria || undefined,
        keywords: post.palavras_chave || undefined,
        inLanguage: 'pt-BR',
        mainEntityOfPage: url,
        author: post.autor_nome ? { '@type': 'Person', name: post.autor_nome } : seo.organizationRef(base),
        publisher: {
          ...seo.organizationRef(base),
          logo: { '@type': 'ImageObject', url: `${base}/assets/img/logo-vida-de-ouro-escuro.png` },
        },
      },
      seo.breadcrumb(base, [{ name: 'Blog', path: '/blog' }, { name: post.titulo, path }]),
    ];
    res.type('html').send(seo.finalize(html, req, { path, jsonLd }).html);
  };
};

module.exports.renderContent = renderContent;
