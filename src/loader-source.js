// Loader entregue pelo próprio Worker, no mesmo hostname da loja (www.usesul.com.br, www.usenorte.com.br, www.usecentro.com.br: um Worker por loja). Um ÚNICO ponto de entrada,
// composto por módulos independentes (src/loader/*): runtime, return-link, post-add-discovery e cart-discovery (estes carregam
// discovery.js sob demanda). Só entram no bundle os módulos liberados por WIDGET_FEATURES.
// A allowlist é embutida na entrega (defesa em profundidade): o Turbo Drive mantém o JS vivo entre páginas.
import { RUNTIME_HEAD, RUNTIME_TAIL } from './loader/runtime.js';
import { RETURN_LINK } from './loader/return-link.js';
import { DRAWER_WATCH } from './loader/drawer-watch.js';
import { CART_WATCH } from './loader/cart-watch.js';
import { DISCOVERY_LOADER } from './loader/discovery-loader.js';
import { CART_MIRROR } from './loader/cart-mirror.js';
import { TRACKING } from './loader/tracking.js';
import { PRODUCT_DISCOVERY } from './loader/product-discovery.js';
import { HEADER_NAV } from './loader/header-nav.js';
import { LIST_WATCH } from './loader/list-watch.js';
import { PROMO_FAB } from './loader/promo-fab.js';
import { TOP_BAR } from './loader/top-bar.js';
import { ASSISTANT } from './loader/assistant.js';
import { RECOMMENDATIONS } from './loader/recommendations.js';
import { PDP_EVENTS, PDP_SHARE, SIZE_GUIDE } from './loader/pdp-extras.js';
import { PDP_GUIDE } from './loader/pdp-guide.js';
import { PDP_CEP, PDP_COUPONS } from './loader/pdp-offers.js';
import { SIZE_FIT_TABLES, SIZE_FIT_CALC, SIZE_FIT } from './loader/size-fit.js';
import { THEME_UI } from './loader/theme-ui.js';
import { POST_ADD_KIT } from './loader/post-add-kit.js';
import { PRODUCT_WAIT } from './loader/product-wait.js';
import { CLARITY } from './loader/clarity.js';
import { ACTIVE_STORE, clientStore } from './stores.js';
import { buildDiscoverySource } from './loader/discovery-ui.js';
import { DEFAULT_FEATURES } from './features.js';
import { shellPageKind, shellEnabled } from './scope.js';

export const LOADER_VERSION = '5.2';
export { buildDiscoverySource };

// Hash de CONTEÚDO (cyrb53, 53 bits): o nome do arquivo muda quando o conteúdo muda, então o navegador pode guardá-lo por um ano
// (imutável) sem risco de servir uma versão velha após deploy, troca de escopo ou rollback. Determinístico e sem segredo.
export function contentHash(text) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const ch = text.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// Opções do discovery.js derivadas das features (mesma regra do Worker e do loader).
export const discoveryOptions = (features) => ({ search: features.includes('city-search'), postAdd: features.includes('post-add-discovery'), cart: features.includes('cart-discovery'), product: features.includes('product-discovery') });

const memo = new Map(); // por isolate: a configuração (features/escopo/allowlist) quase nunca muda; evita refazer a string e o hash a cada pedido
const memoize = (key, make) => { if (!memo.has(key)) { if (memo.size > 64) memo.clear(); memo.set(key, make()); } return memo.get(key); };
export const discoveryQuery = (features) => memoize('d:' + features.join(','), () => 'v=' + LOADER_VERSION + '&c=' + contentHash(buildDiscoverySource(discoveryOptions(features))));

// allowedPaths e features já vêm validados (parseAllowlist/parseFeatures): só [a-z0-9_/-] e nomes conhecidos,
// então JSON.stringify é seguro aqui.
// `store`: a loja deste Worker (src/stores.js). O loader carrega host, prefixo, storefront e GA4 DELA e nenhum de outra loja.
export function buildLoaderSource(allowedPaths = [], features = DEFAULT_FEATURES, scopeMode = 'allowlist', store = ACTIVE_STORE) {
  const parts = [RUNTIME_HEAD];
  // Medição dos cliques nos nossos links: só quando algum módulo que cria links para o storefront está ligado.
  if (features.includes('return-link') || features.includes('post-add-discovery') || features.includes('cart-discovery') || features.includes('product-discovery') || features.includes('pdp-guide')) parts.push(TRACKING);
  if (features.includes('return-link')) parts.push(RETURN_LINK);
  if (features.includes('post-add-discovery') || features.includes('cart-discovery') || features.includes('product-discovery')) parts.push(DISCOVERY_LOADER);
  if (features.includes('post-add-discovery')) parts.push(DRAWER_WATCH);
  if (features.includes('cart-discovery')) parts.push(CART_WATCH);
  if (features.includes('cart-mirror')) parts.push(CART_MIRROR);
  // Página de produto: o guia (pdp-guide) substitui o bloco "Continue explorando" (product-discovery); nunca os dois. O discovery.js dos drawers não muda.
  if (features.includes('pdp-guide')) parts.push(PDP_GUIDE);
  else if (features.includes('product-discovery')) parts.push(PRODUCT_DISCOVERY);
  if (features.includes('header-nav')) parts.push(HEADER_NAV);
  if (features.includes('list-session')) parts.push(LIST_WATCH);
  // Botão de cupons (CMS do storefront): produto e, com header-nav no escopo de catálogo, também as páginas de casca.
  if (features.includes('promo-fab')) parts.push(PROMO_FAB);
  // Faixa do topo (CMS do storefront): produto e, com header-nav no escopo de catálogo, também as páginas de casca.
  if (features.includes('top-bar')) parts.push(TOP_BAR);
  // Assistente "Ajuda" (CMS do storefront), no lugar do "Ajuda?" da INK: produto e, com header-nav no escopo de catálogo, também as páginas de casca.
  if (features.includes('assistant')) parts.push(ASSISTANT);
  if (features.includes('auto-recommendations')) parts.push(RECOMMENDATIONS);
  // Página de produto: "Compartilhar", o "Guia de medidas" (o link nativo da INK, só reestilizado) e "Informar medidas". Cada um atrás da sua flag.
  if (['pdp-share', 'size-guide', 'size-fit', 'pdp-cep', 'pdp-coupons'].some((name) => features.includes(name))) parts.push(PDP_EVENTS);
  if (features.includes('pdp-share')) parts.push(PDP_SHARE);
  if (features.includes('size-guide')) parts.push(SIZE_GUIDE);
  if (features.includes('size-fit')) parts.push(SIZE_FIT_TABLES, SIZE_FIT_CALC, SIZE_FIT);
  // Prazo de entrega e cupons à vista (sem os modais da INK): o cálculo e os códigos continuam os da INK. Cada um atrás da sua flag.
  if (features.includes('pdp-cep')) parts.push(PDP_CEP);
  if (features.includes('pdp-coupons')) parts.push(PDP_COUPONS);
  // "Monte seu kit" (CMS do storefront + promoção progressiva da INK) no modal pós-adição: as faixas antes dos botões nativos, que só mudam de rótulo.
  if (features.includes('post-add-kit')) parts.push(POST_ADD_KIT);
  // Camiseta em criação (compra direta do storefront): a pílula no centro de baixo do produto e das páginas de casca, só com o cookie uo_produtos.
  if (features.includes('product-wait')) parts.push(PRODUCT_WAIT);
  // Microsoft Clarity na INK: produto e casca de catálogo (nunca conta/pedidos/checkout), só depois do aceite do aviso de cookies da INK.
  if (features.includes('clarity')) parts.push(CLARITY);
  // Tema da compra (theme-pdp / theme-cart): só o que o CSS não faz sozinho (barra fixa do celular, Esc no carrinho). O checkout nunca recebe o loader.
  if (features.includes('theme-pdp') || features.includes('theme-cart')) parts.push(THEME_UI);
  parts.push(RUNTIME_TAIL);
  return parts.join('')
    .replace('__DISCOVERY_QUERY__', () => discoveryQuery(features))
    .replaceAll('__VERSION__', () => LOADER_VERSION)
    .replace('__NAV_STORE__', () => JSON.stringify(clientStore(store)))
    .replaceAll('__STORE__', () => JSON.stringify(clientStore(store)))
    .replace('__SHELL_FN__', () => shellPageKind.toString())
    .replace('__SHELL_ENABLED__', () => String(shellEnabled(scopeMode, features, store.shellPages)))
    .replace('__ALLOWED_PATHS__', () => JSON.stringify(allowedPaths))
    .replace('__FEATURES__', () => JSON.stringify(features))
    .replace('__SCOPE_MODE__', () => JSON.stringify(scopeMode === 'product-catalog' ? 'product-catalog' : 'allowlist'));
}

// A loja vista de outra região (loja única) tem outro conteúdo (navbar, cor, volta) e leva a região na URL (&r=), para o Worker servir o arquivo dela.
export const loaderQuery = (allowedPaths, features, scopeMode, store = ACTIVE_STORE) => memoize('l:' + JSON.stringify([store.viewKey ?? store.id, store.inkHost, allowedPaths, features, scopeMode]), () => 'v=' + LOADER_VERSION + '&c=' + contentHash(buildLoaderSource(allowedPaths, features, scopeMode, store)) + (store.viewKey ? '&r=' + store.region : ''));

// Sem allowlist embutida: nunca monta. Mantido para compatibilidade e testes de fail-closed.
export const LOADER_SOURCE = buildLoaderSource([]);
