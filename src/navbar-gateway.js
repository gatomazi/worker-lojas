// GET /__origens/navbar — gateway SOMENTE LEITURA para a configuração pública da navbar (dois grupos de coleções escolhidos no CMS do storefront
// + os estados fixos de "Regiões"). O header desenhado na INK precisa mudar sem novo deploy do Worker e /api/navbar/<região> não envia CORS para
// www.usesul.com.br: só o SERVIDOR (este Worker) lê o storefront e re-serve no mesmo domínio.
// Garantias (mesmo desenho de search-gateway.js): origem FIXA vinda de stores.js (nenhuma URL vem do visitante), sem repassar Cookie/Authorization,
// timeout, limite de tamanho, validação estrita de esquema, só campos públicos. Resposta cacheável por 60 s; falha => 503 e o cliente simplesmente NÃO
// monta a navbar (a da INK segue intacta).
// Contrato v2: { v:2, region, states:[{uf,name,path}], top:[{id,title,slug,url,order}], more:[...], moreLabel?, site? } (`site`: normalizeSite). `top` e `more` são grupos LIVRES (qualquer quantidade),
// na ordem do proprietário; nenhuma coleção tem papel especial. v1 (lista única `collections`) ainda é aceito e tratado como `top`.
import { ACTIVE_STORE } from './stores.js';

export const NAVBAR_PATH = '/__origens/navbar';
const FETCH_TIMEOUT_MS = 3000;
const MAX_CHARS = 65536;
export const MAX_GROUP = 60; // teto de sanidade do payload (o mesmo do storefront), não um limite editorial
const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
const UF = /^[A-Z]{2}$/;
const CONTROL = /[\u0000-\u001f\u007f<>]/;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

const cleanText = (value, max) => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text.length >= 1 && text.length <= max && !CONTROL.test(text) ? text : null;
};

// Uma entrada de coleção. `url`, quando presente, TEM de ser a página pública da coleção na INK desta loja OU a página da coleção no storefront desta
// região (`<storefront>/<região>/colecoes/<slug>`, com ou sem www; o CMS manda essa quando a região tem a página): qualquer outra coisa recusa o payload
// inteiro. A página do storefront sai como `page`, já na origem que o loader usa; sem `page` o loader monta o link da INK pelo slug, como sempre.
const storefrontHosts = (store) => { const h = new URL(store.storefront).hostname; return [h, h.startsWith('www.') ? h.slice(4) : 'www.' + h]; };
function normalizeEntry(item, index, store) {
  if (!item || typeof item !== 'object') return null;
  const title = cleanText(item.title !== undefined ? item.title : item.name, 60);
  if (!title || typeof item.slug !== 'string' || !SLUG.test(item.slug)) return null;
  let page = null;
  if (item.url !== undefined) {
    const pagePath = store.storefrontBase + '/colecoes/' + item.slug;
    const ours = storefrontHosts(store).some((h) => item.url === 'https://' + h + pagePath);
    if (ours) page = store.storefront + pagePath;
    else if (item.url !== 'https://' + store.inkHost + store.inkBase + '/collections/' + item.slug) return null;
  }
  const id = Number.isInteger(item.id) && item.id > 0 ? item.id : null;
  return { id, title, slug: item.slug, order: index + 1, ...(page ? { page } : {}) };
}

function normalizeGroup(list, store) {
  if (!Array.isArray(list) || list.length > MAX_GROUP) return null;
  const out = [];
  for (const [index, item] of list.entries()) { const entry = normalizeEntry(item, index, store); if (!entry) return null; out.push(entry); }
  return out;
}

// Estados de "Regiões": caminhos DENTRO da base do storefront desta loja (nada de host, nada de fora).
function normalizeStates(list, store) {
  if (!Array.isArray(list) || list.length > 8) return null;
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || typeof item.uf !== 'string' || !UF.test(item.uf)) return null;
    const name = cleanText(item.name, 40);
    if (!name || item.path !== store.storefrontBase + '/' + item.uf.toLowerCase()) return null;
    out.push({ uf: item.uf, name, path: item.path });
  }
  return out;
}

// ── `site`: o topo da vitrine como o storefront o desenha (SiteChrome), para o cabeçalho da INK ser o MESMO, não uma segunda lista mantida à mão ────────
// Sua cidade (`journey`), Estados (`states` + `statesMore`), Categorias (`categoriesLabel` + `categories`, com descrições), os links da barra (`bar`, os
// destacados com as cores), os blocos do menu do celular (`blocks`) e, quando há mais de um, o dropdown "Artigos" (`articles`, que sai daqui como o bloco
// "articles"). Todo endereço TEM de ser do storefront (com ou sem www, https) e sai na origem da loja; um item fora disso sai sozinho. Um `site` inválido
// some inteiro e o cabeçalho volta ao desenho de `top`/`more` (nada quebra).
const HEX = /^#[0-9a-fA-F]{6}$/;
const BLOCK_KINDS = ['primary', 'categories', 'states', 'regions'];
const MAX_BAR = 20;
const MAX_BLOCKS = 6;
const MAX_ARTICLES = 8;
function siteUrl(value, store) {
  if (typeof value !== 'string' || value.length > 300) return null;
  let url;
  try { url = new URL(value); } catch (_) { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !storefrontHosts(store).includes(url.hostname)) return null;
  return store.storefront + url.pathname + url.search + url.hash;
}
function siteLink(item, store) {
  if (!item || typeof item !== 'object') return null;
  const label = cleanText(item.label, 60);
  const url = siteUrl(item.url, store);
  if (!label || !url) return null;
  const out = { label, url };
  if (typeof item.badge === 'string' && UF.test(item.badge)) out.badge = item.badge;
  const detail = cleanText(item.detail, 80); if (detail) out.detail = detail;
  const h = item.highlight;
  if (h && typeof h === 'object') {
    const highlight = {};
    for (const key of ['background', 'text', 'underline']) if (typeof h[key] === 'string' && HEX.test(h[key])) highlight[key] = h[key];
    if (Object.keys(highlight).length > 0) out.highlight = highlight;
  }
  return out;
}
const siteLinks = (list, store, max) => (Array.isArray(list) ? list.slice(0, max).map((i) => siteLink(i, store)).filter(Boolean) : null);

// "Artigos ▾" (Canecas, Ecobags: uma página cada). O storefront manda os artigos de DUAS formas: como links soltos em `bar` e no bloco "primary" (um Worker
// que não conhece `articles` recusa um bloco novo e perderia o `site` inteiro) e como `articles`, com os mesmos links. Aqui os links soltos saem e entra o
// bloco "articles" (depois de "categories", onde o menu do site o põe): o topo desenha o dropdown, o menu do celular a lista. Menos de dois artigos não
// têm o que escolher: ficam os links soltos. `articles` malformado nunca derruba o `site`.
function articlesBlock(value, store) {
  if (!value || typeof value !== 'object') return null;
  const label = cleanText(value.label, 40);
  const items = siteLinks(value.items, store, MAX_ARTICLES);
  return label && items && items.length >= 2 ? { kind: 'articles', label, items } : null;
}
function foldArticles(articles, bar, blocks) {
  if (!articles) return { bar, blocks };
  const own = new Set(articles.items.map((i) => i.url));
  const rest = blocks.map((b) => (b.kind === 'primary' ? { ...b, items: b.items.filter((i) => !own.has(i.url)) } : b)).filter((b) => b.items.length > 0);
  const place = (kind) => rest.findIndex((b) => b.kind === kind) + 1; // 0 = o bloco não existe
  rest.splice(place('categories') || place('primary'), 0, articles);
  return { bar: bar.filter((i) => !own.has(i.url)), blocks: rest };
}

// ── `site.mega`: o menu "Produtos" (categorias e o que há dentro de cada uma, a faixa das ocasiões e as linhas que o antigo "Comprar" deixa) ──────────────────
// Lido À PARTE do resto do `site`: um `mega` malformado some SOZINHO e o cabeçalho segue com os blocos, "Categorias" e "Estados" de sempre (nunca devolve null
// por causa dele: foi assim que um bloco de tipo desconhecido já derrubou o `site` inteiro). Tetos de tamanho em tudo. Endereços: do storefront (siteUrl);
// miniaturas: um produto desta loja na INK ou uma página do storefront, e uma imagem PEQUENA do otimizador do storefront sobre uma foto de produto da INK
// (nunca a foto crua de 800 px, nunca outro host).
const MEGA_KINDS = ['places', 'collection'];
const MEGA_LIMITS = { categories: 12, subcategories: 40, places: 8, cities: 8, thumbs: 8, best: 6, strip: 8, extra: 8 };
const MEGA_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const MEGA_PRODUCT_SLUG = /^[a-z0-9][a-z0-9-]{0,140}$/;
const MEGA_IMAGE_QUERY = /^\?url=([A-Za-z0-9%._~-]{1,400})&w=256&q=70$/;
const INK_PRODUCT_IMAGES = 'https://gcp-images.majestic.ink.rsvcloud.com/images/product_v2/';
function megaProductUrl(value, store) {
  const prefix = 'https://' + store.inkHost + store.inkBase + '/product/';
  return typeof value === 'string' && value.length <= 300 && value.startsWith(prefix) && MEGA_PRODUCT_SLUG.test(value.slice(prefix.length)) ? value : null;
}
// De onde pode vir a foto do menu (sempre passada pelo otimizador do storefront): a foto de produto da INK, a capa gerada (`/cache/<hash>.jpg`, as capas novas das
// camisetas de cidade) e a foto de um artigo da Uma Penca (imgix: `/<numero>/<uuid>.jpg`, com a query de compressao que o feed traz). Cada uma com a sua regra
// estrita; qualquer outra coisa sai.
const MEGA_INK_CACHE_IMAGE = /^https:\/\/gcp-images\.majestic\.ink\.rsvcloud\.com\/cache\/[a-f0-9]{16,64}\.(?:jpg|jpeg|png|webp)$/;
const MEGA_UMAPENCA_IMAGE = /^https:\/\/(?:umapenca|uma-penca)\.imgix\.net\/[0-9]{1,12}\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:jpg|jpeg|png|webp)(?:\?[a-z0-9=&,._-]{0,120})?$/;
function megaImageSource(source) {
  if (source.startsWith(INK_PRODUCT_IMAGES)) return !/\.\.|[?#\s]/.test(source);
  return MEGA_INK_CACHE_IMAGE.test(source) || MEGA_UMAPENCA_IMAGE.test(source);
}
function megaImage(value, store) {
  if (typeof value !== 'string' || value.length > 600) return null;
  let url;
  try { url = new URL(value); } catch (_) { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !storefrontHosts(store).includes(url.hostname) || url.pathname !== '/_next/image' || url.hash) return null;
  const query = MEGA_IMAGE_QUERY.exec(url.search);
  let source;
  try { source = query ? decodeURIComponent(query[1]) : ''; } catch (_) { return null; }
  if (!megaImageSource(source)) return null;
  return 'https://' + url.hostname + '/_next/image' + url.search; // o host que o storefront mandou (www): sem o salto do domínio sem www
}
function megaThumb(item, store) {
  if (!item || typeof item !== 'object') return null;
  const name = cleanText(item.name, 80);
  const url = siteUrl(item.url, store) || megaProductUrl(item.url, store);
  const image = megaImage(item.image, store);
  return name && url && image ? { name, url, image } : null;
}
// "Mais vendidos" de uma categoria sem coleção dentro: OPCIONAL e à parte (um cartão ruim sai sozinho, uma lista ruim vira vazia; a categoria fica).
const MEGA_PRODUCT_ID = /^[A-Za-z0-9_-]{1,40}$/;
const MEGA_PRICE = /^R\$\s?[0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2}$/;
function megaBest(item, store) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !MEGA_PRODUCT_ID.test(item.id)) return null;
  const name = cleanText(item.name, 80);
  const url = megaProductUrl(item.url, store);
  const image = megaImage(item.image, store);
  if (!name || !url || !image) return null;
  const price = typeof item.price === 'string' && MEGA_PRICE.test(item.price) ? item.price : null;
  const listPrice = price && typeof item.listPrice === 'string' && MEGA_PRICE.test(item.listPrice) ? item.listPrice : null;
  return { id: item.id, name, url, image, ...(price ? { price } : {}), ...(listPrice ? { listPrice } : {}) };
}
function megaPlace(item, store) {
  if (!item || typeof item !== 'object' || typeof item.uf !== 'string' || !UF.test(item.uf)) return null;
  const label = cleanText(item.label, 40);
  const url = siteUrl(item.url, store);
  const cities = siteLinks(item.cities, store, MEGA_LIMITS.cities);
  if (!label || !url || !cities) return null;
  const detail = cleanText(item.detail, 80);
  return { uf: item.uf, label, url, ...(detail ? { detail } : {}), cities };
}
function megaCategory(item, store) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !MEGA_ID.test(item.id) || !MEGA_KINDS.includes(item.kind)) return null;
  const label = cleanText(item.label, 40);
  const url = item.url === null || item.url === undefined ? null : siteUrl(item.url, store);
  if (!label || (item.url !== null && item.url !== undefined && !url)) return null;
  const detail = cleanText(item.detail, 80);
  const list = (value, max, one) => (Array.isArray(value) ? value.slice(0, max).map((i) => one(i, store)).filter(Boolean) : []);
  const best = list(item.best, MEGA_LIMITS.best, megaBest);
  return {
    id: item.id, kind: item.kind, label, url, ...(detail ? { detail } : {}),
    subcategories: list(item.subcategories, MEGA_LIMITS.subcategories, siteLink),
    places: list(item.places, MEGA_LIMITS.places, megaPlace),
    thumbs: list(item.thumbs, MEGA_LIMITS.thumbs, megaThumb),
    ...(best.length > 0 ? { best, bestRanked: item.bestRanked === true } : {})
  };
}
export function normalizeMega(mega, store = ACTIVE_STORE) {
  if (!mega || typeof mega !== 'object' || !Array.isArray(mega.categories)) return null;
  const label = cleanText(mega.label, 30);
  const seen = new Set();
  const categories = mega.categories.slice(0, MEGA_LIMITS.categories).map((c) => megaCategory(c, store)).filter((c) => c && !seen.has(c.id) && seen.add(c.id));
  const strip = siteLinks(mega.strip === undefined ? [] : mega.strip, store, MEGA_LIMITS.strip);
  const extra = siteLinks(mega.extra === undefined ? [] : mega.extra, store, MEGA_LIMITS.extra);
  // Uma categoria de cidades sem nenhum estado, ou de coleções sem nada dentro e sem página, não tem o que mostrar: sai (o resto fica).
  const usable = categories.filter((c) => c.url || c.subcategories.length > 0 || c.places.length > 0 || (c.best && c.best.length > 0));
  return label && usable.length > 0 && strip && extra ? { label, categories: usable, strip, extra } : null;
}

export function normalizeSite(site, store = ACTIVE_STORE) {
  if (!site || typeof site !== 'object' || !site.journey || typeof site.journey !== 'object') return null;
  const journey = { label: cleanText(site.journey.label, 40), menuLabel: cleanText(site.journey.menuLabel, 60), url: siteUrl(site.journey.url, store) };
  const states = siteLinks(site.states, store, 8);
  const categories = siteLinks(site.categories, store, MAX_GROUP);
  const bar = siteLinks(site.bar, store, MAX_BAR);
  const categoriesLabel = cleanText(site.categoriesLabel, 30);
  if (!journey.label || !journey.menuLabel || !journey.url || !states || !categories || !bar || !categoriesLabel || !Array.isArray(site.blocks)) return null;
  const blocks = [];
  for (const block of site.blocks.slice(0, MAX_BLOCKS)) {
    if (!block || !BLOCK_KINDS.includes(block.kind) || blocks.some((b) => b.kind === block.kind)) return null;
    const label = cleanText(block.label, 40);
    const items = siteLinks(block.items, store, MAX_GROUP);
    if (!label || !items) return null;
    if (items.length > 0) blocks.push({ kind: block.kind, label, items });
  }
  const statesMore = site.statesMore === undefined ? null : siteUrl(site.statesMore, store);
  const folded = foldArticles(articlesBlock(site.articles, store), bar, blocks);
  const mega = normalizeMega(site.mega, store);
  return { journey, states, ...(statesMore ? { statesMore } : {}), categoriesLabel, categories, bar: folded.bar, blocks: folded.blocks, ...(mega ? { mega } : {}) };
}

// Aceita só o formato conhecido; qualquer coisa fora dele => null (a navbar não monta). Nomes são texto puro (o cliente usa textContent).
// Um slug repetido dentro de um grupo é descartado; o mesmo slug nos DOIS grupos invalida o payload (uma coleção, um lugar).
export function normalizeNavbar(data, store = ACTIVE_STORE) {
  if (!data || typeof data !== 'object' || data.region !== store.region) return null;
  let top; let more; let states = [];
  if (data.v === 2) {
    top = normalizeGroup(data.top, store); more = normalizeGroup(data.more, store);
    const st = normalizeStates(data.states, store); if (!top || !more || !st) return null;
    states = st;
  } else if (data.v === 1) {
    top = normalizeGroup(data.collections, store); more = [];
    if (!top) return null;
  } else return null;
  const dedupe = (list) => { const seen = new Set(); return list.filter((e) => (seen.has(e.slug) ? false : (seen.add(e.slug), true))).map((e, i) => ({ ...e, order: i + 1 })); };
  top = dedupe(top); more = dedupe(more);
  if (more.some((e) => top.some((t) => t.slug === e.slug))) return null;
  // Rótulo do grupo "Categorias" (o nome que o dono deu ao bloco no CMS); ausente = o loader usa o padrão do site.
  const moreLabel = data.v === 2 ? cleanText(data.moreLabel, 30) : null;
  const site = data.v === 2 ? normalizeSite(data.site, store) : null;
  return { v: 2, states, top, more, ...(moreLabel ? { moreLabel } : {}), ...(site ? { site } : {}) };
}

export function createNavbarGateway({ upstream = (request, init) => fetch(request, init), store = ACTIVE_STORE } = {}) {
  return {
    async handle(request) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        // Pedido novo e sem cabeçalhos do visitante: nunca Cookie/Authorization.
        const response = await upstream(new Request(store.storefront + store.navbarApi, { method: 'GET', headers: { accept: 'application/json' } }), {
          redirect: 'manual', signal: controller.signal, cf: { cacheTtl: 60, cacheEverything: true }
        });
        if (response.status !== 200 || !/json/i.test(response.headers.get('content-type') || '')) throw new Error('status ' + response.status);
        const text = await response.text();
        if (text.length > MAX_CHARS) throw new Error('too large');
        const clean = normalizeNavbar(JSON.parse(text), store);
        if (!clean) throw new Error('schema');
        return new Response(request.method === 'HEAD' ? null : JSON.stringify(clean), {
          status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60' }
        });
      } catch (error) {
        console.warn(JSON.stringify({ event: 'use-origens.navbar-config-error', reason: String(error && error.message).slice(0, 40) }));
        return json({ error: 'unavailable' }, 503);
      } finally {
        clearTimeout(timer);
      }
    }
  };
}
