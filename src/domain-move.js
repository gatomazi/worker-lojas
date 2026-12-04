// Mudança de domínio da loja na INK (SINGLE_STORE_DOMAIN=next, stores.js withInkDomain): a Use Sul sai de www.usesul.com.br/usesul para
// loja.useorigens.com.br/useorigens. É a MESMA loja (mesmos produtos, slugs, variantes, cupons e pedidos), então o redirect leva o caminho inteiro e
// TODOS os parâmetros: /usesul/product/x?variant=9 -> /useorigens/product/x?variant=9. Inclui pedidos, carrinho e checkout (a INK só atende no domínio novo).
// A região do visitante, que no domínio antigo vivia num cookie, vai junto como ?origens_r= (o cookie não atravessa domínios).
import { REGION_PARAM, storeView, visitorRegion } from './stores.js';
import { shellPageKind } from './scope.js';
import { withCampaign } from './legacy-redirect.js';

export const onFormerHost = (store, url) => Boolean(store && store.formerInk) && (url.hostname === store.formerInk.host || url.hostname === store.formerInk.host.replace(/^www\./, ''));

// Caminho no domínio novo: o prefixo antigo vira o novo; a raiz do host vira a home da loja; o resto (/checkout, /__origens/…) segue igual.
function nextPath(pathname, store) {
  const { base } = store.formerInk;
  if (pathname === '/' || pathname === '') return store.inkBase;
  if (pathname === base) return store.inkBase;
  if (pathname.startsWith(base + '/')) return store.inkBase + pathname.slice(base.length);
  return pathname;
}

// FORMER_HOME_REDIRECT=on: no domínio antigo, a raiz e a listagem (/usesul, /usesul/, /, /usesul/products) vão para a home da região no storefront (/sul,
// /norte, /centro-oeste), como as lojas antigas do Norte e do Centro-Oeste já fazem, e não para a home da loja na INK. É só o domínio ANTIGO: a home da INK
// no domínio novo, produtos, coleções, pedidos, carrinho e checkout seguem como estão. Desligado por padrão (o rollback é redeploy sem a variável).
export const formerHomeOn = (env) => String(env?.FORMER_HOME_REDIRECT ?? '').toLowerCase() === 'on';

function formerHome(request, url, store, served, env) {
  if (!formerHomeOn(env) || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const kind = url.pathname === '/' || url.pathname === '' ? 'home' : shellPageKind(url.pathname, store.formerInk.base);
  if (kind !== 'home' && kind !== 'products') return null;
  // A região que estava no cookie do domínio antigo decide a home (um visitante do Norte vai para /norte), como no redirect do produto.
  const view = storeView(store, visitorRegion(url, request.headers.get('cookie'), served, store).region);
  const target = withCampaign(new URL(view.redirectOrigin + view.storefrontBase), url);
  const status = String(env.DOMAIN_MOVE_STATUS ?? '') === '301' ? 301 : 302;
  return new Response(null, { status, headers: { Location: target.href, 'Cache-Control': 'no-store', 'X-Origens-Moved': '1', 'X-Origens-Moved-To': 'storefront' } });
}

export function domainMoveRedirect(request, url, store, served, env = {}) {
  const home = formerHome(request, url, store, served, env);
  if (home) return home;
  const target = new URL('https://' + store.inkHost + nextPath(url.pathname, store) + url.search);
  if (!target.searchParams.has(REGION_PARAM)) {
    const visitor = visitorRegion(url, request.headers.get('cookie'), served, store);
    if (visitor.region !== store.region) target.searchParams.set(REGION_PARAM, visitor.region);
  }
  const permanent = String(env.DOMAIN_MOVE_STATUS ?? '') === '301';
  // GET/HEAD: 302 (ou 301). Outros métodos: 307/308, que mantêm o método e o corpo.
  const status = request.method === 'GET' || request.method === 'HEAD' ? (permanent ? 301 : 302) : (permanent ? 308 : 307);
  return new Response(null, { status, headers: { Location: target.href, 'Cache-Control': 'no-store', 'X-Origens-Moved': '1' } });
}
