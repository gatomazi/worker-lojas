import { buildLoaderSource, buildDiscoverySource, discoveryOptions, discoveryQuery, loaderQuery, LOADER_VERSION } from './loader-source.js';
import { parseAllowlist } from './allowlist.js';
import { parseFeatures } from './features.js';
import { createSearchGateway } from './search-gateway.js';
import { createCartRefs } from './cart-ref.js';
import { createNavbarGateway, NAVBAR_PATH } from './navbar-gateway.js';
import { BUSCA_PATH, createBuscaGateway } from './busca-gateway.js';
import { createListSession, LIST_SESSION_PATH } from './list-session.js';
import { createPromotionsGateway, PROMOTIONS_PATH } from './promotions-gateway.js';
import { createTopBarGateway, TOP_BAR_PATH } from './top-bar-gateway.js';
import { createRecommendationsGateway, RECOMMENDATIONS_PATH } from './recommendations-gateway.js';
import { createGuideGateway, GUIDE_PATH } from './guide-gateway.js';
import { createAssistantGateway, ASSISTANT_PATH } from './assistant-gateway.js';
import { createKitGateway, KIT_PATH } from './kit-gateway.js';
import { createProductWaitGateway, PRODUCT_WAIT_PATH } from './product-wait-gateway.js';
import { parseScopeMode, inScope, isCatalogProductPath, CATALOG_MODE, shellPageKind, shellEnabled } from './scope.js';
import { resolveStore, withInkDomain, productPagePattern, parseServedRegions, storeView, visitorRegion, regionCookie, clientStore } from './stores.js';
import { onFormerHost, domainMoveRedirect, formerHomeOn } from './domain-move.js';
import { legacyRedirect, legacyRedirectOn } from './legacy-redirect.js';
import { oldCollectionRedirect } from './old-collections.js';
import { THEME_PATH, SURFACES, SURFACE_FEATURE, createThemeSource, activeSurfaces, buildThemeCss, themeQuery, themeLinkTag, parseSurfaceParam, checkoutPageKind, accountPageKind, ACCOUNT_CSS_ONLY, incentiveAttr } from './theme.js';
import { PORTAO_PATH, parsePortao, gateCandidate, isBypassed, hasValidCookie, gatePage, handlePortao, withProbe } from './portao.js';

// UM Worker por loja: STORE_ID (var do TOML da loja) escolhe host, prefixo, storefront e KV em src/stores.js. Sem STORE_ID = Use Sul (o Worker em produção nunca
// declarou a variável). STORE_ID desconhecido = fail-closed: só o health responde e todo o resto vai direto à INK.
// Página de produto exata: <inkBase>/product/<slug>. Sem subcaminhos, sem __origens.
const LOADER_PATH = '/__origens/loader.js';
const DISCOVERY_PATH = '/__origens/discovery.js';
const SEARCH_PATH = '/__origens/search';
const CART_REF_PATH = '/__origens/cart-ref';
const HEALTH_PATH = '/__origens/health';
// A URL do loader leva o HASH DO CONTEÚDO (?v=<versão>&c=<hash>): mudou o código, o escopo, as features ou a allowlist => URL nova.
// Por isso o navegador guarda o arquivo por um ano (imutável) e o Worker é invocado para o loader/discovery só na 1ª visita por
// configuração, não a cada visualização de produto. Rollback restaura URLs antigas cujo conteúdo continua o mesmo.
const loaderTag = (query) => '<script src="' + LOADER_PATH + '?' + query + '" defer data-cfasync="false" data-use-origens-widget="' + LOADER_VERSION + '"></script>';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const SHORT = 'public, max-age=60'; // pedido sem hash (tag antiga) ou com hash de outra configuração: serve o conteúdo ATUAL, sem imutabilidade

// ENABLE_WIDGET: "false" (padrão; qualquer valor desconhecido também) | "dry-run" | "true".
function widgetMode(env) {
  const value = String(env.ENABLE_WIDGET ?? 'false').toLowerCase();
  return value === 'true' || value === 'dry-run' ? value : 'false';
}

// Só GET, HTML de página de produto OU (com header-nav + catálogo) de página "de casca" não transacional: home, listagem, coleções, sobre, conta/pedidos.
// Login, carrinho, checkout e qualquer outro caminho nunca. Turbo-Frame devolve fragmento sem <head>: fora do escopo.
function isEligibleRequest(request, url, shellOn, store) {
  if (request.method !== 'GET' || request.headers.has('Turbo-Frame')) return false;
  return productPagePattern(store).test(url.pathname) || (shellOn && shellPageKind(url.pathname, store.inkBase) !== null);
}

// Redirects e erros da origem chegam ao cliente sem serem seguidos nem alterados.
// `upstream` é o fetch da origem; em produção é o fetch global (ver createWorker).
function passThrough(request, upstream) {
  return upstream(request, { redirect: 'manual' });
}

// Logs estruturados sem cookie, sessão nem query string: só o caminho do produto (público).
function logEvent(level, event, fields) {
  console[level](JSON.stringify({ event: 'use-origens.' + event, ...fields }));
}

class LoaderInjector {
  constructor(tag) { this.alreadyPresent = false; this.tag = tag; }
  element(head) {
    // onEndTag corre depois de todo o conteúdo do <head>, então a detecção abaixo já terminou.
    head.onEndTag((end) => {
      if (!this.alreadyPresent) end.before(this.tag, { html: true });
    });
  }
}

// Modo product-catalog: só injeta se o HTML tem o formulário NATIVO de compra da INK (form#form-product-<id>), visto no MESMO
// passe de streaming (nada é bufferizado nem duplicado). O ponto de injeção é o fim do <body>, quando a detecção já terminou;
// sem </body> ou sem formulário, o HTML segue intacto.
class ProductFormDetector {
  constructor(state) { this.state = state; }
  element() { this.state.product = true; }
}
class BodyLoaderInjector {
  constructor(state) { this.state = state; }
  element(body) {
    body.onEndTag((end) => {
      if (this.state.product && !this.state.alreadyPresent) end.before(this.state.tag, { html: true });
    });
  }
}
// Página de casca: só injeta se o HTML tem o cabeçalho nativo da INK (nav.navbar), visto no MESMO passe; sem ele o HTML segue intacto.
class ShellHeaderDetector {
  constructor(state) { this.state = state; }
  element() { this.state.product = true; }
}
class ExistingLoaderMarker {
  constructor(state) { this.state = state; }
  element() { this.state.alreadyPresent = true; }
}

class ExistingLoaderDetector {
  constructor(injector) { this.injector = injector; }
  element() { this.injector.alreadyPresent = true; }
}

function javascript(request, body, cache) {
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': cache }
  });
}
const DISABLED_JS = '/* use-origens widget disabled */';

// Publicar o loader NÃO autoriza injetá-lo: quem autoriza páginas é só a allowlist, aplicada em
// injectLoader e reaplicada dentro do próprio loader (embutida aqui). Só entram os módulos de WIDGET_FEATURES.
function serveLoader(request, url, mode, allowlist, features, scope, store) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  // Com a flag desligada (ou dry-run) o loader vira no-op: páginas em cache no navegador não quebram.
  if (mode !== 'true') return javascript(request, DISABLED_JS, 'no-store');
  const expected = loaderQuery(allowlist.paths, features.features, scope.mode, store).split('&r=')[0];
  const cache = url.searchParams.get('c') === expected.split('&c=')[1] && url.searchParams.get('v') === LOADER_VERSION ? IMMUTABLE : SHORT;
  return javascript(request, buildLoaderSource(allowlist.paths, features.features, scope.mode, store), cache);
}

// Módulo de descoberta carregado sob demanda pelo loader, só quando o drawer pós-adição abre.
function serveDiscovery(request, url, mode, features) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const postAdd = features.features.includes('post-add-discovery');
  const cart = features.features.includes('cart-discovery');
  const product = features.features.includes('product-discovery');
  if (mode !== 'true' || (!postAdd && !cart && !product)) return javascript(request, DISABLED_JS, 'no-store');
  const cache = url.searchParams.get('c') === discoveryQuery(features.features).split('&c=')[1] && url.searchParams.get('v') === LOADER_VERSION ? IMMUTABLE : SHORT;
  return javascript(request, buildDiscoverySource(discoveryOptions(features.features)), cache);
}

// Tema da compra (src/theme.js) nas páginas de produto e de casca: as superfícies da PDP e do carrinho ligadas no painel E no deploy. Lido em PARALELO
// com a página da INK (não soma latência); sem configuração válida = []. O checkout, o login e a avaliação têm o próprio caminho (injectCssOnlyTheme).
// Nas páginas de casca que são da conta (pedidos, detalhe, rastreio, trocas), a superfície da conta entra junto.
const PAGE_SURFACES = ['pdp', 'cart'];
const pageSurfaces = (pathname, store) => (accountPageKind(pathname, store.inkBase) !== null ? [...PAGE_SURFACES, 'account'] : PAGE_SURFACES);
const usesTheme = (features, surfaces) => surfaces.some((s) => features.includes(SURFACE_FEATURE[s]));
async function pageThemeFor(themeSource, features, surfaces) {
  if (!themeSource || !usesTheme(features, surfaces)) return { theme: null, surfaces: [] };
  const theme = await themeSource.get();
  return { theme, surfaces: activeSurfaces(theme, features).filter((s) => surfaces.includes(s)) };
}
// <body data-origens-theme="pdp cart"> (o escopo de todo o CSS e o sinal do estado EFETIVO para o loader) e o <link> no fim do <head>. É no <body> porque
// o Turbo troca o <body> a cada visita: o atributo é sempre o da resposta atual, conforme o painel publicado (o <html> e os <link> do <head> sobrevivem às
// visitas e poderiam religar uma superfície já desligada).
// Com o carrinho tematizado e cart-incentive no deploy, a regra publicada do incentivo vai junto, no mesmo <body> (nenhuma requisição a mais no navegador).
class ThemeBodyMarker {
  constructor(value, incentive = '', step = '') { this.value = value; this.incentive = incentive; this.step = step; }
  element(body) {
    body.setAttribute('data-origens-theme', this.value);
    if (this.incentive) body.setAttribute('data-origens-incentive', this.incentive);
    // A confirmação do pedido (data-origens-step="confirmation"): as regras só dela usam este atributo; as telas do checkout não o recebem.
    if (this.step) body.setAttribute('data-origens-step', this.step);
  }
}
class ThemeLinkInjector {
  constructor(tag) { this.tag = tag; }
  element(head) { head.onEndTag((end) => { end.before(this.tag, { html: true }); }); }
}
// Assinatura no cabeçalho do checkout: o nome ao lado do símbolo (o logo da loja), como no storefront. Texto fixo, decorativo (o link já tem o nome no alt).
class CheckoutBrand {
  constructor(home) { this.done = false; this.home = home; }
  element(link) {
    if (this.done) return;
    this.done = true;
    // O logo leva à home do storefront da região do visitante (a INK manda para a home dela, que a loja única não usa como vitrine).
    if (this.home) link.setAttribute('href', this.home);
    link.append('<span data-origens-brand aria-hidden="true">Use Origens</span>', { html: true });
  }
}
// Login com o tema da conta: o "Voltar" e o símbolo da loja (links para a home da INK) levam à home do storefront da região, como o logo do checkout.
class HomeLink {
  constructor(home) { this.home = home; }
  element(link) { if (this.home) link.setAttribute('href', this.home); }
}
const withTheme = (rewriter, pageTheme, features) => (pageTheme.surfaces.length === 0 ? rewriter : rewriter
  .on('body', new ThemeBodyMarker(pageTheme.surfaces.join(' '), pageTheme.surfaces.includes('cart') && features.includes('cart-incentive') ? incentiveAttr(pageTheme.theme) : ''))
  .on('head', new ThemeLinkInjector(themeLinkTag(pageTheme.theme, pageTheme.surfaces))));

async function injectLoader(request, url, mode, allowlist, features, scope, store, upstream, themeSource) {
  const shell = !productPagePattern(store).test(url.pathname); // só chega aqui uma página de produto ou de casca (isEligibleRequest)
  const allowlisted = shell ? shellEnabled(scope.mode, features.features, store.shellPages) : inScope(scope, allowlist, url.pathname, store);

  // Fail-closed: fora do escopo nada é reescrito, e nem sequer se olha a resposta.
  if (mode === 'true' && !allowlisted) return passThrough(request, upstream);

  const surfaces = pageSurfaces(url.pathname, store);
  // Páginas da conta com theme-account no deploy: a página é pedida sem compressão (a INK entrega as telas dinâmicas em brotli, que não pode ser reescrito;
  // a Cloudflare comprime de novo para o cliente). Sem a feature, o pedido à INK é o de sempre.
  const asked = mode === 'true' && surfaces.includes('account') && features.features.includes(SURFACE_FEATURE.account) ? uncompressed(request) : request;
  const [response, pageTheme] = await Promise.all([
    passThrough(asked, upstream),
    mode === 'true' ? pageThemeFor(themeSource, features.features, surfaces).catch(() => ({ theme: null, surfaces: [] })) : { theme: null, surfaces: [] }
  ]);
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (response.status !== 200 || !contentType.startsWith('text/html')) return response;
  if (/attachment/i.test(response.headers.get('content-disposition') || '')) return response;

  if (mode === 'dry-run') {
    // Só observabilidade: mesmo pedido à origem, corpo e cabeçalhos intactos, um log por página elegível.
    logEvent('log', 'dry-run', {
      path: url.pathname,
      allowlisted,
      would_inject: allowlisted,
      allowlist_status: allowlist.status
    });
    return response;
  }

  // Se o runtime não decodificou o corpo (Content-Encoding ainda presente), reescrever corromperia a página.
  const encoding = response.headers.get('content-encoding');
  if (encoding) {
    logEvent('warn', 'skip-encoded-body', { path: url.pathname, encoding: encoding.slice(0, 16) });
    return response;
  }

  let transformed;
  if (scope.mode === CATALOG_MODE) {
    const state = { product: false, alreadyPresent: false, tag: loaderTag(loaderQuery(allowlist.paths, features.features, scope.mode, store)) };
    transformed = withTheme(new HTMLRewriter()
      .on('script[data-use-origens-widget]', new ExistingLoaderMarker(state))
      .on(shell ? 'nav.navbar' : 'form[id^="form-product-"]', shell ? new ShellHeaderDetector(state) : new ProductFormDetector(state))
      .on('body', new BodyLoaderInjector(state)), pageTheme, features.features)
      .transform(response);
  } else {
    const injector = new LoaderInjector(loaderTag(loaderQuery(allowlist.paths, features.features, scope.mode, store)));
    transformed = withTheme(new HTMLRewriter()
      .on('script[data-use-origens-widget]', new ExistingLoaderDetector(injector))
      .on('head', injector), pageTheme, features.features)
      .transform(response);
  }

  // Copia status/headers (incluindo múltiplos Set-Cookie) e remove só o que deixa de valer após reescrever.
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(transformed.body, { status: response.status, statusText: response.statusText, headers });
}

// /__origens/theme.css?s=<superfícies>&v=&c=: o CSS das superfícies pedidas que estão ligadas AGORA (painel + deploy). Hash igual ao da configuração
// atual = imutável por um ano; diferente (o tema mudou depois de a página ser servida) = conteúdo atual com cache curto. Sem tema = CSS vazio, sem cache.
async function serveThemeCss(request, url, mode, features, themeSource) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  const css = (body, cache) => new Response(request.method === 'HEAD' ? null : body, { status: 200, headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': cache } });
  const requested = parseSurfaceParam(url.searchParams.get('s'));
  if (mode !== 'true' || requested.length === 0 || !usesTheme(features, requested)) return css('/* use-origens theme off */', 'no-store');
  const theme = await themeSource.get();
  const surfaces = activeSurfaces(theme, features).filter((s) => requested.includes(s));
  if (surfaces.length === 0) return css('/* use-origens theme off */', 'no-store');
  const expected = themeQuery(theme, surfaces);
  const fresh = url.searchParams.get('c') === expected.split('&c=')[1] && url.searchParams.get('v') === expected.split('&v=')[1].split('&')[0] && url.searchParams.get('s') === surfaces.join(',');
  return css(buildThemeCss(theme, surfaces), fresh ? IMMUTABLE : SHORT);
}

// Telas só com CSS (o checkout: contato/entrega e pagamento; a conta: login e avaliação): SÓ o atributo no <body>, o <link> do CSS e, no checkout, o nome ao
// lado do logo; no login, o "Voltar" e o símbolo para a home do storefront. Nenhum script nosso, nenhum outro nó da INK tocado, nada guardado; o caminho
// (que leva o uuid do carrinho ou o número do pedido) nunca vai para log. Qualquer falha = a página original da INK.
// A INK entrega essas telas comprimidas (brotli), e um corpo ainda codificado não pode ser reescrito (medido em 17/10/2026: a página de produto vem sem
// compressão, o checkout e o login não). Só aqui, pede-se a página sem compressão; a Cloudflare comprime de novo para o cliente. Os demais cabeçalhos
// (cookie de sessão incluído) vão como vieram.
function uncompressed(request) {
  const plain = new Request(request, { headers: new Headers(request.headers) });
  plain.headers.set('accept-encoding', 'identity');
  return plain;
}
async function injectCssOnlyTheme(request, upstream, themeSource, features, store, surface, kind) {
  const [response, theme] = await Promise.all([passThrough(uncompressed(request), upstream), themeSource.get().catch(() => null)]);
  if (!activeSurfaces(theme, features).includes(surface)) return response;
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (response.status !== 200 || !contentType.startsWith('text/html') || response.headers.get('content-encoding')) return response;
  if (/attachment/i.test(response.headers.get('content-disposition') || '')) return response;
  let rewriter = new HTMLRewriter()
    .on('body', new ThemeBodyMarker(surface, '', kind === 'confirmation' ? kind : ''))
    .on('head', new ThemeLinkInjector(themeLinkTag(theme, [surface])));
  if (surface === 'checkout') rewriter = rewriter.on('nav.bg-store-primary a[href]', new CheckoutBrand(clientStore(store).home));
  if (kind === 'login') rewriter = rewriter.on('a[href="' + store.inkBase + '"]', new HomeLink(clientStore(store).home));
  const transformed = rewriter.transform(response);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(transformed.body, { status: response.status, statusText: response.statusText, headers });
}

// Loja única: grava a região do visitante (veio no link do storefront) num cookie desta loja, para as próximas páginas e chamadas aos gateways.
function withRegionCookie(response, region) {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', regionCookie(region));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// Fábrica: permite trocar só a origem (fixtures no preview e nos testes). O Worker de produção
// (src/worker.js como `main`) usa sempre o fetch global; nada de preview é importado aqui.
// Os gateways (busca, navbar, sessão de compra) são POR LOJA: nascem sob demanda para a loja do STORE_ID (um Worker só atende uma). Os testes podem injetar os seus.
export function createWorker(upstream, { gateway = null, cartRefs = createCartRefs(), navbar = null, listSession = null, promotions = null, topBar = null, recommendations = null, guide = null, assistant = null, kit = null, productWait = null, themeSource = null, busca = null } = {}) {
  const services = new Map();
  // Por loja E região (loja única: a loja vista de cada região tem a própria navbar, busca, guia…).
  const servicesOf = (store) => {
    const key = (store.viewKey ?? store.id) + '|' + store.inkHost;
    if (!services.has(key)) services.set(key, { gateway: gateway ?? createSearchGateway({ store }), navbar: navbar ?? createNavbarGateway({ store }), listSession: listSession ?? createListSession({ store }), promotions: promotions ?? createPromotionsGateway({ store }), topBar: topBar ?? createTopBarGateway({ store }), recommendations: recommendations ?? createRecommendationsGateway({ store }), guide: guide ?? createGuideGateway({ store }), assistant: assistant ?? createAssistantGateway({ store }), kit: kit ?? createKitGateway({ store }), productWait: productWait ?? createProductWaitGateway({ store }), theme: themeSource ?? createThemeSource({ store }), busca: busca ?? createBuscaGateway({ store }) });
    return services.get(key);
  };
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      const mode = widgetMode(env);
      const resolved = resolveStore(env.STORE_ID);
      // SINGLE_STORE_DOMAIN=next: a Use Sul atende no domínio novo (loja.useorigens.com.br) e o antigo só redireciona.
      const domain = withInkDomain(resolved.store, env.SINGLE_STORE_DOMAIN);
      const store = domain.store;
      const allowlist = parseAllowlist(env.WIDGET_ALLOWLIST, store ?? undefined);
      const features = parseFeatures(env.WIDGET_FEATURES);
      const scope = parseScopeMode(env.WIDGET_SCOPE_MODE);
      const served = parseServedRegions(env.SERVE_REGIONS, store);
      const portao = parsePortao(env);

      // Health não depende da origem: valida a publicação antes de qualquer ativação. Sem loja válida (STORE_ID desconhecido) só o health responde.
      if (url.pathname === HEALTH_PATH || (url.pathname === '/__health' && (!store || url.hostname !== store.inkHost))) {
        return Response.json({
          service: store ? store.workerName : 'use-origens-widget',
          store: resolved.id,
          store_status: resolved.status,
          version: LOADER_VERSION,
          widget_mode: store ? mode : 'false',
          allowlist_status: allowlist.status,
          allowlist_size: allowlist.paths.length,
          scope_mode: scope.mode,
          scope_status: scope.status,
          served_regions: served.regions,
          served_regions_status: served.status,
          ink_host: store ? store.inkHost : null,
          ink_domain_status: domain.status,
          former_ink_host: store?.formerInk ? store.formerInk.host : null,
          // A raiz do domínio antigo vai para a home da região no storefront (domain-move.js, FORMER_HOME_REDIRECT=on); só faz sentido com o domínio novo.
          former_home_redirect: Boolean(store?.formerInk) && formerHomeOn(env),
          // Loja antiga redirecionando para a loja única (legacy-redirect.js) e se o mapa de produtos está ligado (nunca o conteúdo).
          legacy_redirect: legacyRedirectOn(env, store),
          legacy_map_bound: Boolean(env.LEGACY_MAP),
          shell_pages: store ? shellEnabled(scope.mode, features.features, store.shellPages) : false,
          features_status: features.status,
          widget_features: store ? features.features : [],
          // Portão contra raspagem (src/portao.js): o estado e a porcentagem (nunca o segredo).
          portao_mode: store ? portao.mode : 'off',
          portao_status: portao.status,
          portao_percent: portao.percent,
          // Só a EXISTÊNCIA do binding do KV desta loja (nunca o id nem o conteúdo).
          kv_bound: store ? Boolean(env[store.kvBinding]) : false,
          cart_ref_stats: cartRefs.stats()
        });
      }

      // Loja desconhecida: fail-closed, a INK responde tudo.
      if (!store) return passThrough(request, upstream);

      // Domínio antigo da loja (depois da mudança): tudo vai para o mesmo caminho no domínio novo, com todos os parâmetros.
      if (onFormerHost(store, url)) return domainMoveRedirect(request, url, store, served.regions, env);

      // workers.dev (ou qualquer host que não seja o da loja deste Worker) não é espelho da INK.
      if (url.hostname !== store.inkHost) {
        return new Response('Test host: use /__health. The integration requires a Worker Route on www.', { status: 404 });
      }

      // Loja antiga depois da loja única: produto -> o mesmo produto na loja única; home/listagens/coleções -> a região no storefront.
      // Pedidos, carrinho, checkout e conta seguem para a INK (legacyRedirect devolve null).
      if (legacyRedirectOn(env, store) && !url.pathname.startsWith('/__origens/')) {
        const moved = await legacyRedirect(request, url, store, env.LEGACY_MAP, env);
        if (moved) return moved;
      }

      // Coleção antiga da loja única que a INK não tem mais (sigla do estado, modelo): a página equivalente no storefront (old-collections.js).
      if (mode !== 'false') {
        const old = await oldCollectionRedirect(request, url, store, upstream);
        if (old) return old;
      }

      // Portão contra raspagem (src/portao.js): a 1ª abertura de uma página de produto por um navegador sem o cookie do portão. Independe do widget (ENABLE_WIDGET)
      // e falha ABERTA: qualquer erro nosso segue para a página da INK. Em dry-run a página sai como sempre, com um sinalizador que só manda o veredito ao log.
      let probe = false;
      if (portao.mode !== 'off' && gateCandidate(request, url, store)) {
        try {
          if (!isBypassed(request) && (portao.mode === 'dry-run' || Math.random() * 100 < portao.percent) && !(await hasValidCookie(request, portao.key))) {
            if (portao.mode === 'on') {
              logEvent('log', 'portao-gate', { asn: request.cf?.asn ?? null, country: request.cf?.country ?? null });
              return gatePage();
            }
            probe = true;
          }
        } catch (_) {
          logEvent('error', 'portao-failed', {});
          probe = false;
        }
      }
      const finish = (response) => {
        if (!probe) return response;
        try { return withProbe(response); } catch (_) { return response; }
      };

      // A região do visitante decide o que ele vê (loja única); sem SERVE_REGIONS ela é sempre a da loja e `view` é a própria loja.
      const visitor = visitorRegion(url, request.headers.get('cookie'), served.regions, store);
      const view = storeView(store, visitor.region);
      const remember = visitor.fromParam && served.regions.length > 1 ? (response) => withRegionCookie(response, visitor.region) : (response) => response;

      // O loader leva a região na URL (&r=): o arquivo é o da região da página que o pediu, nunca o de um cookie mais novo.
      if (url.pathname === LOADER_PATH) {
        const r = url.searchParams.get('r');
        return serveLoader(request, url, mode, allowlist, features, scope, served.regions.includes(r) ? storeView(store, r) : view);
      }
      if (url.pathname === DISCOVERY_PATH) return serveDiscovery(request, url, mode, features);
      // Conferência do portão (POST do script da página do portão e do sinalizador do dry-run); desligado = a INK responde (404 dela).
      if (url.pathname === PORTAO_PATH) {
        if (portao.mode === 'off') return passThrough(request, upstream);
        try {
          return await handlePortao(request, url, portao, logEvent);
        } catch (_) {
          logEvent('error', 'portao-verdict-failed', {});
          return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } });
        }
      }
      // Gateway de busca: só com a flag ligada E a feature city-search; caso contrário a INK responde (404 dela).
      // Ponte do espelho do carrinho: só com true + cart-mirror (e o KV DESTA LOJA provisionado); senão a INK responde.
      if (url.pathname === CART_REF_PATH || url.pathname.startsWith(CART_REF_PATH + '/')) {
        if (mode !== 'true' || !features.features.includes('cart-mirror')) return passThrough(request, upstream);
        try {
          if (url.pathname === CART_REF_PATH) return await cartRefs.create(request, { kv: env[store.kvBinding], store: store.id, allowedPaths: allowlist.paths, pathAllowed: scope.mode === CATALOG_MODE ? (path) => isCatalogProductPath(path, store) : null, origin: 'https://' + store.inkHost });
          return await cartRefs.read(request, { kv: env[store.kvBinding], store: store.id, token: url.pathname.slice(CART_REF_PATH.length + 1) });
        } catch (_) {
          // O espelho é opcional: erro inesperado = 503 JSON (o cliente navega sem token); nunca uma página de erro da Cloudflare.
          logEvent('error', 'cart-ref-failed', {});
          return Response.json({ error: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } });
        }
      }
      // Configuração pública da navbar (coleções do CMS): só com true + header-nav; caso contrário a INK responde (404 dela).
      if (url.pathname === NAVBAR_PATH) {
        return mode === 'true' && features.features.includes('header-nav') ? servicesOf(view).navbar.handle(request) : passThrough(request, upstream);
      }
      // Sugestões da busca do cabeçalho (a mesma do storefront): parte do header-nav, só com true + header-nav; caso contrário a INK responde.
      if (url.pathname === BUSCA_PATH) {
        return mode === 'true' && features.features.includes('header-nav') ? servicesOf(view).busca.handle(request) : passThrough(request, upstream);
      }
      // Cupons e promoções do CMS: só com true + promo-fab; caso contrário a INK responde (404 dela).
      if (url.pathname === PROMOTIONS_PATH) {
        return mode === 'true' && features.features.includes('promo-fab') ? servicesOf(view).promotions.handle(request) : passThrough(request, upstream);
      }
      // Faixa do topo do CMS: só com true + top-bar; caso contrário a INK responde (404 dela).
      if (url.pathname === TOP_BAR_PATH) {
        return mode === 'true' && features.features.includes('top-bar') ? servicesOf(view).topBar.handle(request) : passThrough(request, upstream);
      }
      // Sessão de compra de "Meus Lugares": só com true + list-session; caso contrário a INK responde (404 dela).
      if (url.pathname === LIST_SESSION_PATH) {
        return mode === 'true' && features.features.includes('list-session') ? servicesOf(view).listSession.handle(request) : passThrough(request, upstream);
      }
      // Recomendações da página de produto: só com true + auto-recommendations; caso contrário a INK responde (404 dela).
      if (url.pathname.startsWith(RECOMMENDATIONS_PATH)) {
        return mode === 'true' && features.features.includes('auto-recommendations') ? servicesOf(view).recommendations.handle(request) : passThrough(request, upstream);
      }
      // Guia da página de produto: só com true + pdp-guide; caso contrário a INK responde (404 dela).
      if (url.pathname === GUIDE_PATH) {
        return mode === 'true' && features.features.includes('pdp-guide') ? servicesOf(view).guide.handle(request) : passThrough(request, upstream);
      }
      // Assistente "Ajuda" (GET abre o chat, POST responde uma mensagem): só com true + assistant; caso contrário a INK responde (404 dela).
      if (url.pathname === ASSISTANT_PATH) {
        return mode === 'true' && features.features.includes('assistant') ? servicesOf(view).assistant.handle(request) : passThrough(request, upstream);
      }
      // Camiseta em criação (compra direta do storefront): GET /__origens/produto/<id>, só com true + product-wait; caso contrário a INK responde (404 dela).
      if (url.pathname.startsWith(PRODUCT_WAIT_PATH)) {
        return mode === 'true' && features.features.includes('product-wait') ? servicesOf(view).productWait.handle(request) : passThrough(request, upstream);
      }
      // "Monte seu kit" do CMS: só com true + post-add-kit; caso contrário a INK responde (404 dela).
      if (url.pathname === KIT_PATH) {
        return mode === 'true' && features.features.includes('post-add-kit') ? servicesOf(view).kit.handle(request) : passThrough(request, upstream);
      }
      // CSS do tema da compra: só com true + ao menos uma feature theme-*; caso contrário a INK responde (404 dela).
      if (url.pathname === THEME_PATH) {
        return mode === 'true' && usesTheme(features.features, SURFACES) ? serveThemeCss(request, url, mode, features.features, servicesOf(view).theme) : passThrough(request, upstream);
      }
      // Telas do checkout e a confirmação do pedido: só com true + theme-checkout, GET de documento inteiro (nunca Turbo-Frame, nunca POST). A rota da zona que traz esses caminhos
      // ao Worker é separada (ver docs/tema-fluxo-ink.md); sem ela este ramo nunca é alcançado. Em exceção a Cloudflare entrega a origem (fail-open).
      const checkoutKind = checkoutPageKind(url.pathname, store.inkBase);
      if (checkoutKind !== null) {
        if (mode !== 'true' || !features.features.includes('theme-checkout') || request.method !== 'GET' || request.headers.has('Turbo-Frame')) return passThrough(request, upstream);
        if (ctx && typeof ctx.passThroughOnException === 'function') ctx.passThroughOnException();
        try {
          return await injectCssOnlyTheme(request, upstream, servicesOf(view).theme, features.features, view, 'checkout', checkoutKind);
        } catch (_) {
          logEvent('error', 'checkout-theme-failed', {});
          return passThrough(request, upstream);
        }
      }
      // Login e avaliação (fora da casca): só com true + theme-account, GET de documento inteiro (nunca Turbo-Frame, nunca o POST do login). A rota do login
      // (store_sessions/new*) é própria; a avaliação chega pela de pedidos. Sem a feature, a INK responde como sempre. Em exceção a Cloudflare entrega a origem.
      const accountKind = accountPageKind(url.pathname, store.inkBase);
      if (accountKind !== null && ACCOUNT_CSS_ONLY.includes(accountKind)) {
        if (mode !== 'true' || !features.features.includes(SURFACE_FEATURE.account) || request.method !== 'GET' || request.headers.has('Turbo-Frame')) return remember(await passThrough(request, upstream));
        if (ctx && typeof ctx.passThroughOnException === 'function') ctx.passThroughOnException();
        try {
          return remember(await injectCssOnlyTheme(request, upstream, servicesOf(view).theme, features.features, view, 'account', accountKind));
        } catch (_) {
          logEvent('error', 'account-theme-failed', {});
          return remember(await passThrough(request, upstream));
        }
      }
      if (url.pathname === SEARCH_PATH) {
        return mode === 'true' && features.features.includes('city-search') ? servicesOf(view).gateway.handle(request, ctx) : passThrough(request, upstream);
      }

      // Sem nenhum módulo liberado não há o que injetar (fail-closed).
      if (mode === 'false' || features.features.length === 0 || !isEligibleRequest(request, url, shellEnabled(scope.mode, features.features, store.shellPages), store)) return finish(remember(await passThrough(request, upstream)));
      // Falha ABERTA: qualquer erro nosso ao reescrever devolve a página original da INK (a compra nunca depende do widget).
      try {
        return finish(remember(await injectLoader(request, url, mode, allowlist, features, scope, view, upstream, servicesOf(view).theme)));
      } catch (_) {
        logEvent('error', 'inject-failed', { path: url.pathname });
        return finish(remember(await passThrough(request, upstream)));
      }
    }
  };
}

// O fetch global é resolvido a cada chamada (os testes com mock substituem globalThis.fetch).
export default createWorker((request, init) => fetch(request, init));
