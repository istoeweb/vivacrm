// sitemap.xml gerado a partir do banco: páginas fixas do site + produtos ativos
// + artigos publicados, com endereços amigáveis (/seguro-auto, /blog/<artigo>).
// Um produto criado ou desativado no CRM entra ou sai do mapa do Google sem
// editar arquivos. Se o banco falhar, usa o sitemap.xml do projeto (no domínio certo).
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { ORDER_BY } = require('./produtos');
const seo = require('./seo');

const PAGINAS = [
  ['/', 'weekly', '1.0'],
  ['/sobre', 'monthly', '0.7'],
  ['/contato', 'monthly', '0.8'],
  ['/blog', 'weekly', '0.8'],
  ['/politica-de-privacidade', 'yearly', '0.3'],
];

const xmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const day = (d) => (d ? String(d).slice(0, 10) : '');

function imagem(base, url) {
  if (/^https:\/\//.test(url || '')) return url;
  return url ? `${base}/${String(url).replace(/^\//, '')}` : '';
}

module.exports = function sitemap(siteDir) {
  return async (req, res) => {
    const base = seo.siteUrl(req);
    let produtos;
    let posts;
    try {
      produtos = await db.all('SELECT slug, nome, imagem_url, atualizado_em FROM produtos WHERE ativo=1 ORDER BY ' + ORDER_BY);
      posts = await db.all("SELECT slug, titulo, imagem_url, COALESCE(atualizado_em, publicado_em) AS data FROM blog_posts WHERE status='publicado' ORDER BY publicado_em DESC");
    } catch (err) {
      console.error('Sitemap sem banco:', err.message);
      const xml = fs.readFileSync(path.join(siteDir, 'sitemap.xml'), 'utf8').split('https://vidadeouro.com.br').join(base);
      return res.type('application/xml').send(xml);
    }
    const ultimoPost = posts.map((p) => day(p.data)).filter(Boolean).sort().pop();
    const url = (loc, freq, prio, lastmod, img, titulo) => [
      '  <url>',
      `    <loc>${xmlEsc(loc)}</loc>`,
      lastmod ? `    <lastmod>${lastmod}</lastmod>` : null,
      `    <changefreq>${freq}</changefreq>`,
      `    <priority>${prio}</priority>`,
      img ? `    <image:image><image:loc>${xmlEsc(img)}</image:loc>${titulo ? `<image:title>${xmlEsc(titulo)}</image:title>` : ''}</image:image>` : null,
      '  </url>',
    ].filter(Boolean).join('\n');
    const entries = [
      ...PAGINAS.map(([p, f, pr]) => url(`${base}${p}`, f, pr, p === '/blog' ? ultimoPost : '')),
      ...produtos.map((p) => url(`${base}${seo.productPath(p.slug)}`, 'monthly', '0.9', day(p.atualizado_em), imagem(base, p.imagem_url), p.nome)),
      ...posts.map((p) => url(`${base}${seo.articlePath(p.slug)}`, 'monthly', '0.6', day(p.data), imagem(base, p.imagem_url), p.titulo)),
    ];
    res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'
      + `${entries.join('\n')}\n</urlset>\n`);
  };
};
