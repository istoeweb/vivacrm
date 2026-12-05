require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');

const db = require('./db');
const { localDir: blogLocalDir } = require('./storage');

const { errorHandler, notFound, asyncHandler } = require('./utils');
const articlePage = require('./article-page');
const productPage = require('./product-page');
const sitePage = require('./site-page');
const sitemap = require('./sitemap');
const seo = require('./seo');

const authRoutes = require('./routes/auth');
const leadsRoutes = require('./routes/leads');
const clientesRoutes = require('./routes/clientes');
const apolicesRoutes = require('./routes/apolices');
const sinistrosRoutes = require('./routes/sinistros');
const agendamentosRoutes = require('./routes/agendamentos');
const usuariosRoutes = require('./routes/usuarios');
const dashboardRoutes = require('./routes/dashboard');
const blogRoutes = require('./routes/blog');
const siteRoutes = require('./routes/site');
const configRoutes = require('./routes/config');
const produtosRoutes = require('./routes/produtos');

const app = express();
const PORT = process.env.PORT || 3001;

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Schema/migrações rodam ao carregar o db; as requisições esperam terminar.
// Se o banco estiver fora (ex.: Supabase hibernado), as páginas públicas, o
// robots.txt e o sitemap continuam no ar com o conteúdo dos arquivos — o Google
// e o ChatGPT nunca recebem erro 500. Só a API e o CRM dependem do banco.
const dependeDoBanco = (p) => p.startsWith('/api') || p.startsWith('/crm');
app.use((req, _res, next) => {
  db.ensureReady().then(() => next(), (err) => (dependeDoBanco(req.path) ? next(err) : next()));
});

// Headers de segurança + CSP. Como o CRM/site usam scripts inline e handlers
// onclick, o script precisa de 'unsafe-inline'; ainda assim mantemos restrição
// de origens, object-src 'none', base-uri e frame-ancestors (anti-clickjacking).
// Com GTM_ID/GA4_ID definidos, as origens do Google entram na lista.
const csp = seo.cspExtras();
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", "'unsafe-inline'", ...csp.script],
      'script-src-attr': ["'unsafe-inline'"],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
      'img-src': ["'self'", 'data:', 'https:'],
      'connect-src': ["'self'", ...csp.connect],
      ...(csp.frame.length ? { 'frame-src': ["'self'", ...csp.frame] } : {}),
    },
  },
}));

// CORS restrito por origem quando ALLOWED_ORIGINS estiver definido
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, cb) {
    if (allowedOrigins.length === 0) return cb(null, true); // dev: libera geral
    if (!origin) return cb(null, true); // ferramentas/servidor sem origem
    if (process.env.RENDER_EXTERNAL_URL && origin === process.env.RENDER_EXTERNAL_URL) return cb(null, true);
    if (allowedOrigins.includes(origin)) return cb(null, true);
    return cb(new Error('Origem não permitida pelo CORS'));
  },
}));

app.use((req, res, next) => {
  const limit = req.path === '/api/blog/admin/upload' ? '7mb'
    : req.path === '/api/site/admin/paginas' ? '1mb' : '100kb';
  express.json({ limit })(req, res, next);
});

// Rate limit geral da API
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas requisições. Tente novamente mais tarde.' },
});

// Rate limit mais estrito para endpoints públicos (captação de leads / login)
const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas requisições. Tente novamente mais tarde.' },
});

// Domínio único: com SITE_URL definida, a variante com/sem "www" redireciona (301)
// para o domínio oficial — o Google não vê duas cópias do site.
app.use((req, res, next) => {
  const site = process.env.SITE_URL;
  if (!site || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
  let oficial;
  try { oficial = new URL(site); } catch { return next(); }
  const host = String(req.get('host') || '').toLowerCase();
  const alvo = oficial.host.toLowerCase();
  const gemeo = alvo.startsWith('www.') ? alvo.slice(4) : `www.${alvo}`;
  if (host !== gemeo) return next();
  return res.redirect(301, `${oficial.origin}${req.originalUrl}`);
});

app.use('/api', apiLimiter);

// Servir frontend admin CRM
const crmDir = path.join(__dirname, '..', 'crm');
if (fs.existsSync(crmDir)) {
  app.use('/crm', express.static(crmDir));
}

// Servir assets do site institucional (logo, imagens) usados também pelo CRM
const assetsDir = path.join(__dirname, '..', 'assets');
// Imagens do blog gravadas em disco (quando o Supabase Storage não está configurado)
const blogUploadDir = blogLocalDir();
fs.mkdirSync(blogUploadDir, { recursive: true });
app.use('/assets/img/blog', express.static(blogUploadDir));
if (fs.existsSync(assetsDir)) {
  app.use('/assets', express.static(assetsDir));
}

// Site institucional: somente as páginas públicas, em endereços amigáveis.
// Não expõe a raiz do projeto (que também contém .env, banco SQLite, PHP e ZIP).
//   /  /sobre  /contato  /blog  /politica-de-privacidade
//   /<produto>        (ex.: /seguro-auto)  — antes: produto.html?slug=seguro-auto
//   /blog/<artigo>                         — antes: artigo.html?slug=<artigo>
// Os endereços antigos respondem 301 para os novos (o Google transfere a relevância).
const siteDir = path.join(__dirname, '..');
const renderSite = sitePage(siteDir);
const renderProduct = productPage(siteDir);
const renderArticle = articlePage(siteDir);

// Lista de artigos já no HTML do /blog: links rastreáveis sem JavaScript.
async function blogList(html) {
  const posts = await db.all(`SELECT titulo, slug, resumo, categoria, imagem_url, publicado_em FROM blog_posts
    WHERE status='publicado' ORDER BY publicado_em DESC LIMIT 30`);
  if (!posts.length) return html;
  const items = posts.map((p) => {
    const href = seo.articlePath(p.slug);
    const img = /^(https:\/\/|\/?assets\/)/.test(String(p.imagem_url || ''))
      ? `<img class="news-item__image" src="${seo.esc(p.imagem_url)}" alt="${seo.esc(p.titulo)}" loading="lazy" decoding="async">`
      : '<div class="news-item__cover" aria-hidden="true">VO</div>';
    return `<article class="news-item"><a href="${href}">${img}</a><div><span class="news-item__tag">${seo.esc(p.categoria || 'Conteúdo')}</span>`
      + `<h2><a href="${href}">${seo.esc(p.titulo)}</a></h2><p>${seo.esc(p.resumo || '')}</p></div></article>`;
  }).join('');
  return html.replace('<div id="blogGrid"></div>', () => `<div id="blogGrid">${items}</div>`);
}

const redirect301 = (res, to) => res.redirect(301, to);
const legacyTarget = (req, to) => {
  const qs = new URLSearchParams(req.query);
  qs.delete('slug');
  qs.delete('id');
  const rest = qs.toString();
  return rest ? `${to}?${rest}` : to; // preserva utm_* e afins
};

// Barra no fim: /sobre/ → /sobre (um único endereço por página).
app.get(/^\/(.+)\/$/, (req, res, next) => {
  if (dependeDoBanco(req.path)) return next();
  const q = req.originalUrl.slice(req.path.length);
  // Uma barra só no começo: "//outro-site.com/" nunca vira redirecionamento externo.
  return redirect301(res, `/${req.path.replace(/^\/+|\/+$/g, '')}${q}`);
});

app.get('/', asyncHandler(renderSite('index.html')));
app.get('/blog', asyncHandler(renderSite('blog.html', blogList)));
app.get('/blog/:slug', asyncHandler(renderArticle));
for (const [arquivo, rota] of Object.entries(seo.PAGE_PATHS)) {
  if (rota !== '/' && rota !== '/blog') app.get(rota, asyncHandler(renderSite(arquivo)));
  app.get(`/${arquivo}`, (req, res) => redirect301(res, legacyTarget(req, rota)));
}
app.get('/produto.html', (req, res, next) => {
  const slug = String(req.query.slug || req.query.id || '');
  if (seo.isSlug(slug)) return redirect301(res, legacyTarget(req, seo.productPath(slug)));
  req.params.slug = '';
  return renderProduct(req, res).catch(next);
});
app.get('/artigo.html', (req, res, next) => {
  const slug = String(req.query.slug || '');
  if (seo.isSlug(slug)) return redirect301(res, legacyTarget(req, seo.articlePath(slug)));
  req.params.slug = '';
  return renderArticle(req, res).catch(next);
});
app.get('/robots.txt', (req, res) => res.type('text/plain').send(seo.robotsTxt(seo.siteUrl(req))));
app.get('/sitemap.xml', asyncHandler(sitemap(siteDir)));
// Favicon global (site + CRM): usa o símbolo da logo da marca e evita o 404 de /favicon.ico
app.get('/favicon.ico', (_req, res) => res.sendFile(path.join(assetsDir, 'img', 'logo-simbolo.png')));

// Página de produto: /<slug>. Fica por último entre as rotas do site.
app.get('/:slug', (req, res, next) => {
  if (!seo.isSlug(req.params.slug) || seo.RESERVED.has(req.params.slug)) return next();
  return renderProduct(req, res).catch(next);
});

// Rate limit estrito nas rotas públicas antes das rotas gerais
app.use('/api/auth/login', publicLimiter);
// Só o envio público do formulário (POST /api/leads); ações do CRM em /api/leads/:id/* ficam no limite geral.
app.use('/api/leads', (req, res, next) => (req.method === 'POST' && req.path === '/' ? publicLimiter(req, res, next) : next()));

// Rotas
app.use('/api/auth', authRoutes);
app.use('/api/leads', leadsRoutes);
app.use('/api/clientes', clientesRoutes);
app.use('/api/apolices', apolicesRoutes);
app.use('/api/sinistros', sinistrosRoutes);
app.use('/api/agendamentos', agendamentosRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/blog', blogRoutes);
app.use('/api/site', siteRoutes);
app.use('/api/config', configRoutes);
app.use('/api/produtos', produtosRoutes);

app.get('/api/health', (req, res) => res.json({ ok: true, ts: Date.now() }));

// 404 e tratamento de erros da API
app.use('/api', notFound);
app.use(errorHandler);

// Com ADMIN_PASSWORD definida, cria o admin no primeiro start (hospedagens sem
// terminal, como a Hostinger, que carrega este arquivo por um wrapper — por isso
// fica fora do bloco require.main). Não faz nada se o admin já existe.
const adminReady = process.env.ADMIN_PASSWORD
  ? db.ready.then(() => require('./seed').seed().catch((err) => console.error('Seed do admin falhou:', err)))
  : db.ready;

// Abre a porta quando executado direto (npm start) e também quando a hospedagem
// carrega este arquivo por um wrapper (Hostinger/LiteSpeed, Passenger), que só
// repassa as requisições se o app chamar listen(). Não escuta na Vercel (que usa
// api/index.js) nem nos testes. Banco fora no início não derruba o processo: o
// site público sobe com os arquivos e a API reconecta sozinha (db.ensureReady).
const shouldListen = require.main === module
  || (!process.env.VERCEL && process.env.NODE_ENV !== 'test' && process.env.NO_LISTEN !== '1');

if (shouldListen) {
  const start = () => app.listen(PORT, () => {
    console.log(`CRM Vida de Ouro rodando na porta ${PORT}`);
    console.log(`Banco: ${db.driver}`);
  });
  adminReady.then(start, (err) => {
    console.error('Banco indisponível no início; site público no ar, API tentará reconectar:', err.message);
    start();
  });
}

module.exports = app;
