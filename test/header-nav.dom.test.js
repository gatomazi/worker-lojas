import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildLoaderSource, LOADER_VERSION } from '../src/loader-source.js';
import { parseFeatures } from '../src/features.js';

// header-nav: cabeçalho da INK aproximado do storefront + busca textual redirecionada + FAB de WhatsApp (jsdom; HTML REAL do cabeçalho da INK como fixture).
const read = (name) => readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8');
const PRODUCT = read('product-page.html');
const HEADER = read('ink-header.html');
const HEADER_IN = read('ink-header-logged-in.html');
const HELP = read('ink-help.html');
const HOST = 'https://www.usesul.com.br';
const PATH = '/usesul/product/serra-catarinense';
const ALL = ['return-link', 'post-add-discovery', 'city-search', 'cart-discovery', 'cart-mirror', 'product-discovery', 'header-nav'];
const NAV_ONLY = ['header-nav'];
const WITH_MIRROR = ['cart-mirror', 'header-nav'];
const tick = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
const REF = 'AbCdEfGhIjKlMnOpQrStUv';
const IMG = 'https://gcp-images.majestic.ink.rsvcloud.com/images/product_art/final_image/1880b16e4d326a02dea0508acc56925d.jpg';
const WA = 'https://api.whatsapp.com/send?phone=5548988082581'; // o mesmo destino que a INK publica no menu e no Ajuda
const HEADER_NO_WA = HEADER.replace(/<a class="wpp-floater"[^>]*>[^<]*<\/a>/, '');

const STATES = [{ uf: 'PR', name: 'Paraná', path: '/sul/pr' }, { uf: 'SC', name: 'Santa Catarina', path: '/sul/sc' }, { uf: 'RS', name: 'Rio Grande do Sul', path: '/sul/rs' }];
const entries = (names) => names.map((title, i) => ({ id: i + 1, title, slug: title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-'), order: i + 1 }));
const cfg = (top, more = []) => ({ v: 2, states: STATES, top: entries(top), more: entries(more).map((e, i) => ({ ...e, id: 100 + i })) });
const CONFIG = cfg(['Novidades', 'Do Nosso Jeito', 'Feito Para Você'], ['Seu Lugar', 'Fala Daqui', 'Da Nossa Terra', 'Kits']);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const cartHtml = '<div class="cart-drawer"><turbo-frame id="cart"><div><div class="cart-drawer__header"><span>Carrinho <span id="quantity-header" data-quantityheader="1"></span></span></div><div class="cart-drawer__main"><ul>' +
  '<li class="main-list__item"><img src="' + IMG + '"><div class="item-details"><p>Serra Catarinense</p><p>Preta</p><p>M</p></div><div class="price-details"><div class="price"><span>R$ 109,90</span></div></div>' +
  '<form data-turbo="true" data-ink-store--cart-product-id-value="4932916" data-ink-store--cart-product-variant-value="Preta-Masculino-M"><input class="quantity-input" type="text" value="1" name="cart_item[quantity]"></form></li></ul></div>' +
  '<div class="cart-drawer__footer"><div class="footer-details" data-ink-store--cart-discount-value="0.0" data-ink-store--cart-subtotal-value="109.9"><p>Total</p><div><p>R$ 109,90</p></div></div></div></div></turbo-frame></div>';
const EMPTY_CART = '<div class="cart-drawer"><turbo-frame id="cart"><div><header class="cart-drawer__header"><span>(0 produtos)</span></header><div class="empty-cart"><span>Seu carrinho está vazio</span></div></div></turbo-frame></div>';

function page({ header = HEADER, cart = '', help = '' } = {}) {
  return PRODUCT.replace(/(<body[^>]*>)/, '$1' + header).replace('</main>', cart + '</main>').replace('</body>', help + '</body>');
}

function setup({ features = NAV_ONLY, config = CONFIG, cart = '', header = HEADER, help = '', path = PATH, fetchImpl, carry = null, overflow = false, viewport = null } = {}) {
  const virtualConsole = new VirtualConsole();
  const t = { navs: [], lastLink: null, fetches: [], navigations: [] };
  virtualConsole.on('jsdomError', (e) => { if (/navigation/i.test(e.message)) t.navs.push(t.lastLink ? t.lastLink.href : null); });
  const dom = new JSDOM(page({ header, cart, help }), { url: HOST + path, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const w = dom.window;
  // Sem layout no jsdom: "renderizado" = sem atributo hidden, sem display:none e sem a classe utilitária `hidden` (Tailwind) em nenhum ancestral.
  w.HTMLElement.prototype.getClientRects = function () { for (let n = this; n && n.nodeType === 1; n = n.parentElement) { if (n.hasAttribute('hidden') || n.style.display === 'none' || n.classList.contains('hidden')) return []; } return [{}]; };
  // A largura "não cabe" é simulada por página (o jsdom não tem layout).
  Object.defineProperty(w.HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return this.classList && this.classList.contains('o-nav-links') ? (w.__overflow ? 999 : 10) : 0; } });
  Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList && this.classList.contains('o-nav-links') ? 100 : 0; } });
  // Sem barra de rolagem no jsdom: clientWidth/clientHeight do <html> acompanham innerWidth/innerHeight (a propriedade acima do <html> continua 0).
  Object.defineProperty(w.document.documentElement, 'clientWidth', { configurable: true, get: () => w.innerWidth });
  Object.defineProperty(w.document.documentElement, 'clientHeight', { configurable: true, get: () => w.innerHeight });
  w.__overflow = overflow;
  if (viewport) Object.defineProperty(w, 'visualViewport', { configurable: true, value: { height: viewport, addEventListener() {} } });
  if (carry) for (const [k, v] of Object.entries(carry)) w.sessionStorage.setItem(k, v);
  w.fetch = async (url, options = {}) => {
    t.fetches.push({ url: String(url), method: options.method || 'GET', credentials: options.credentials, headers: options.headers, body: options.body });
    if (fetchImpl) return fetchImpl(String(url), options);
    if (String(url).includes('cart-ref')) return json({ ref: REF, ttl: 1800 }, 201);
    if (String(url).includes('/__origens/navbar')) return json(config);
    return new Response('nope', { status: 404 });
  };
  // Cliques que o navegador seguiria sozinho (não interceptados pelo cart-mirror).
  w.document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a'); if (a && a.getAttribute('href')) { t.lastLink = a; if (!e.defaultPrevented) { t.navigations.push(a.href); e.preventDefault(); } } });
  Object.assign(t, { w, doc: w.document, dom });
  w.eval(buildLoaderSource([PATH], features, 'allowlist'));
  t.q = (sel) => w.document.querySelector(sel);
  t.all = (sel) => [...w.document.querySelectorAll(sel)];
  t.navFetches = () => t.fetches.filter((f) => f.url.includes('/__origens/navbar'));
  t.posts = () => t.fetches.filter((f) => f.url.includes('cart-ref'));
  return t;
}
const click = (t, el, init = {}) => { const e = new t.w.MouseEvent('click', { bubbles: true, cancelable: true, ...init }); el.dispatchEvent(e); return e; };
const key = (t, el, k) => el.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const type = (t, text) => { const input = t.q('#o-nav-q'); input.value = text; input.dispatchEvent(new t.w.Event('input', { bubbles: true })); };
const enter = (t) => t.q('#o-nav-search').dispatchEvent(new t.w.Event('submit', { bubbles: true, cancelable: true }));
const desktopLupa = (t) => t.q('[data-origens-nav="desktop"] .o-nav-lupa');
const mobileLupa = (t) => t.q('.navbar__top [data-origens-nav="lupa"]');
const dd = (t, id) => t.q('[data-origens-nav="desktop"] .o-nav-full [data-dd="' + id + '"]');
const ddOpen = (t, id) => !dd(t, id).querySelector('.o-dd-panel').hidden;
const texts = (nodes) => [...nodes].map((n) => n.textContent.trim());

test('header-nav is a known feature; the bundle contains the module (and the FAB) only when it is enabled; no eighth flag exists', () => {
  assert.deepEqual(parseFeatures(ALL.join(',')).features, ALL);
  assert.equal(parseFeatures('header-nav,nao-existe').status, 'invalid');
  assert.equal(parseFeatures(ALL.join(',') + ',whatsapp-fab').status, 'invalid', 'the FAB is part of header-nav, not a flag of its own');
  assert.match(buildLoaderSource([PATH], NAV_ONLY), /id: 'header-nav'/);
  assert.match(buildLoaderSource([PATH], NAV_ONLY), /id: 'whatsapp-fab'/);
  const off = buildLoaderSource([PATH], ['return-link', 'cart-mirror']);
  assert.doesNotMatch(off, /id: 'header-nav'|id: 'whatsapp-fab'|o-wa-fab|__origens\/navbar/);
  const src = buildLoaderSource([PATH], NAV_ONLY);
  assert.ok(!src.includes('__NAV_STORE__'));
  assert.ok(src.includes('"search":"https://useorigens.com.br/sul/busca"') && src.includes('"inkBase":"/usesul"') && src.includes('"origin":"https://useorigens.com.br"'));
});

test('desktop order: Estados ▾ (was Regiões), ALL the Topo collections in CMS order, Categorias ▾ (was Demais categorias), Cidades, lupa; native account and cart untouched', async () => {
  const t = setup(); await tick(300);
  const desk = t.q('[data-origens-nav="desktop"]');
  assert.ok(desk); assert.equal(t.all('[data-origens-nav="desktop"]').length, 1); assert.equal(t.all('#o-nav-search').length, 1);
  const full = desk.querySelector('.o-nav-full');
  assert.deepEqual(texts([...full.children].map((c) => (c.matches('.o-dd') ? c.querySelector('button') : c))), ['Estados', 'Novidades', 'Do Nosso Jeito', 'Feito Para Você', 'Categorias']);
  const topLinks = [...full.querySelectorAll(':scope > a')].map((a) => [a.textContent, a.getAttribute('href')]);
  assert.deepEqual(topLinks, [['Novidades', '/usesul/collections/novidades'], ['Do Nosso Jeito', '/usesul/collections/do-nosso-jeito'], ['Feito Para Você', '/usesul/collections/feito-para-voce']]);
  assert.deepEqual(texts(dd(t, 'demais').querySelectorAll('a')), ['Seu Lugar', 'Fala Daqui', 'Da Nossa Terra', 'Kits']);
  assert.deepEqual([...dd(t, 'regioes').querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]), [['Paraná', 'https://useorigens.com.br/sul/pr'], ['Santa Catarina', 'https://useorigens.com.br/sul/sc'], ['Rio Grande do Sul', 'https://useorigens.com.br/sul/rs'], ['Ver estados', 'https://useorigens.com.br/sul#estados']]);
  const links = desk.querySelector('.o-nav-links'); const last = links.lastElementChild;
  assert.equal(last.textContent, 'Cidades'); assert.equal(last.getAttribute('href'), 'https://useorigens.com.br/sul#estados');
  assert.equal(desk.querySelector('.o-nav-logo').getAttribute('href'), 'https://useorigens.com.br/sul');
  assert.equal(desk.querySelector('.o-nav-logo img').getAttribute('src'), t.q('a.brand img').getAttribute('src'), 'reuses the store logo the INK page already loads');
  assert.ok(desktopLupa(t) && desk.lastElementChild === desktopLupa(t), 'the lupa closes the block, before the native account/cart');
  for (const sel of ['a.brand', 'ul.navbar-list', '#shopping-cart-menu-mob', '.menu-icons', '#menu-hamburger', '#navbar-list-mobile', 'button[aria-label="Pesquisar"]', '#mobile_search']) assert.ok(t.q(sel), sel + ' still exists (hidden by CSS only)');
  const css = t.q('style[data-origens-nav]').textContent;
  assert.match(css, /header:has\(\[data-origens-nav\]\) nav\.navbar:not\(\[data-controller\]\) > ul\.navbar-list/);
  assert.ok(!/menu-icons|menu-user|shopping-cart|checkout|help-button|wpp-floater/.test(css), 'the stylesheet never targets account, cart, Ajuda or the native WhatsApp link');
});

test('there is no editorial limit or special slot: twelve Topo collections and thirty Demais categorias are all rendered; "Novidades" is just a title', async () => {
  const top = Array.from({ length: 12 }, (_, i) => (i === 5 ? 'Novidades' : 'Coleção ' + (i + 1)));
  const more = Array.from({ length: 30 }, (_, i) => 'Outra ' + (i + 1));
  const t = setup({ config: cfg(top, more) }); await tick(300);
  assert.equal(t.all('[data-origens-nav="desktop"] .o-nav-full > a').length, 12);
  assert.equal(dd(t, 'demais').querySelectorAll('a').length, 30);
  assert.deepEqual(texts(t.all('[data-origens-nav="desktop"] .o-nav-full > a')), top, 'the CMS order, verbatim');
  assert.equal(t.all('[data-origens-nav="menu"] > a:not(.o-cta)').length, 12, 'the mobile menu lists all of them too');
  assert.ok(t.q('[data-origens-nav="desktop"] .o-nav-full > a[href$="/novidades"]'), 'Novidades has no role of its own: it is one more link');
});

test('an empty Demais categorias group hides its button (desktop and mobile); an empty Topo still leaves Regiões, Cidades and the search', async () => {
  const noMore = setup({ config: cfg(['Novidades']) }); await tick(300);
  assert.equal(dd(noMore, 'demais'), null); assert.equal(noMore.q('[data-dd="demais"]'), null);
  assert.ok(!texts(noMore.all('[data-origens-nav="menu"] .o-acc-btn')).includes('Categorias'));
  const none = setup({ config: cfg([], []) }); await tick(300);
  assert.ok(none.q('[data-origens-nav="desktop"]'));
  assert.deepEqual([...none.all('[data-origens-nav="desktop"] .o-nav-full > *')].map((c) => c.querySelector('button').textContent.trim()), ['Estados']);
  assert.equal(none.q('[data-origens-nav="menu"] .o-nav-title'), null, 'no "Coleções" heading without collections');
  assert.ok(none.q('[data-origens-nav="menu"] a.o-cta'));
});

test('collection names are plain text: no markup from the config is ever interpreted', async () => {
  const t = setup({ config: { v: 2, states: STATES, top: [{ id: 1, title: '<img src=x onerror=alert(1)>Kits', slug: 'kits', order: 1 }], more: [] } }); await tick(300);
  const link = t.q('.o-nav-full > a');
  assert.equal(link.textContent, '<img src=x onerror=alert(1)>Kits'); assert.equal(link.querySelector('img'), null);
});

test('dropdowns work by click and keyboard: aria-expanded, one open at a time, Escape returns the focus, outside click, link choice and Turbo close them', async () => {
  const t = setup(); await tick(300);
  const regBtn = dd(t, 'regioes').querySelector('button'); const demBtn = dd(t, 'demais').querySelector('button');
  assert.equal(regBtn.getAttribute('aria-expanded'), 'false'); assert.equal(ddOpen(t, 'regioes'), false);
  click(t, regBtn);
  assert.equal(ddOpen(t, 'regioes'), true); assert.equal(regBtn.getAttribute('aria-expanded'), 'true'); assert.equal(regBtn.getAttribute('aria-haspopup'), 'true');
  click(t, demBtn);
  assert.equal(ddOpen(t, 'regioes'), false, 'opening another one closes the first'); assert.equal(ddOpen(t, 'demais'), true);
  // Escape closes and gives the focus back to the button
  dd(t, 'demais').querySelector('a').focus(); key(t, dd(t, 'demais').querySelector('.o-dd-panel'), 'Escape');
  assert.equal(ddOpen(t, 'demais'), false); assert.equal(t.doc.activeElement, demBtn);
  // document-level Escape and outside click
  click(t, regBtn); key(t, t.doc.body, 'Escape'); assert.equal(ddOpen(t, 'regioes'), false);
  click(t, regBtn); click(t, t.q('.navbar__top')); assert.equal(ddOpen(t, 'regioes'), false, 'outside click');
  // choosing a link closes the panel
  click(t, regBtn); click(t, dd(t, 'regioes').querySelector('a')); await tick(30);
  assert.equal(ddOpen(t, 'regioes'), false);
  // Turbo navigation closes
  click(t, demBtn); t.doc.dispatchEvent(new t.w.Event('turbo:visit')); assert.equal(ddOpen(t, 'demais'), false);
  // opening the search closes any dropdown, and opening a dropdown closes the search
  click(t, regBtn); click(t, desktopLupa(t)); assert.equal(ddOpen(t, 'regioes'), false); assert.equal(t.q('#o-nav-search').hidden, false);
  click(t, demBtn); assert.equal(t.q('#o-nav-search').hidden, true, 'a dropdown and the search are never open together');
});

test('keyboard: ArrowDown opens and focuses the first link; arrows/Home/End move inside; leaving the panel with Tab closes it; the panel scrolls internally', async () => {
  const t = setup({ config: cfg(['A'], Array.from({ length: 30 }, (_, i) => 'Cat ' + (i + 1))) }); await tick(300);
  const btn = dd(t, 'demais').querySelector('button'); const panel = dd(t, 'demais').querySelector('.o-dd-panel'); const items = [...panel.querySelectorAll('a')];
  key(t, btn, 'ArrowDown');
  assert.equal(ddOpen(t, 'demais'), true); assert.equal(t.doc.activeElement, items[0]);
  key(t, panel, 'ArrowDown'); assert.equal(t.doc.activeElement, items[1]);
  key(t, panel, 'End'); assert.equal(t.doc.activeElement, items[29]);
  key(t, panel, 'ArrowDown'); assert.equal(t.doc.activeElement, items[0], 'wraps');
  key(t, panel, 'ArrowUp'); assert.equal(t.doc.activeElement, items[29], 'wraps back');
  key(t, panel, 'Home'); assert.equal(t.doc.activeElement, items[0]);
  dd(t, 'demais').dispatchEvent(new t.w.FocusEvent('focusout', { bubbles: true, relatedTarget: t.q('.o-nav-logo') }));
  assert.equal(ddOpen(t, 'demais'), false, 'Tab out of the panel closes it');
  assert.match(t.q('style[data-origens-nav]').textContent, /\.o-dd-panel\{[^}]*max-height:min\(70vh,440px\);overflow-y:auto/, 'a long list scrolls inside the panel');
});

test('without width for everything only the PRESENTATION changes: one compact Menu holds Regiões, Coleções and Demais categorias; the CMS groups are untouched', async () => {
  const t = setup({ overflow: true }); await tick(300);
  const desk = t.q('[data-origens-nav="desktop"]');
  assert.ok(desk.hasAttribute('data-compact'), 'compact when the links do not fit');
  const menu = t.q('[data-origens-nav="desktop"] .o-nav-compact [data-dd="menu"] .o-dd-panel');
  assert.deepEqual(texts(menu.querySelectorAll('.o-dd-h')), ['Estados', 'Coleções', 'Categorias']);
  assert.equal(menu.querySelectorAll('a').length, 4 + 3 + 4, 'states + Ver estados, all Topo, all Demais');
  // the data is intact: the full layout still carries every Topo link and the dropdown, and nothing moved between groups
  assert.equal(t.all('.o-nav-full > a').length, 3); assert.equal(dd(t, 'demais').querySelectorAll('a').length, 4);
  assert.match(t.q('style[data-origens-nav]').textContent, /\[data-compact\] \.o-nav-full\{display:none\}/);
  t.w.__overflow = false; t.w.dispatchEvent(new t.w.Event('resize')); await tick(260);
  assert.equal(desk.hasAttribute('data-compact'), false, 'back to the full layout when it fits again');
});

test('the search is closed by default; the lupa opens ONE text field in a screen of its own (like the storefront) and focuses it; Escape closes it and gives the focus back', async () => {
  const t = setup(); await tick(300);
  const form = t.q('#o-nav-search'); const input = t.q('#o-nav-q');
  assert.equal(form.hidden, true); assert.equal(desktopLupa(t).getAttribute('aria-expanded'), 'false');
  assert.equal(t.all('input[type="search"][name="q"]').length, 1, 'a single field of ours');
  click(t, desktopLupa(t));
  assert.equal(form.hidden, false); assert.equal(t.doc.activeElement, input); assert.equal(desktopLupa(t).getAttribute('aria-expanded'), 'true');
  assert.equal(input.getAttribute('enterkeyhint'), 'search'); assert.equal(input.getAttribute('autocomplete'), 'off'); assert.equal(input.getAttribute('placeholder'), 'Busque uma cidade, estampa ou coleção…');
  assert.equal(t.q('label[for="o-nav-q"]').textContent, 'Buscar produtos'); assert.equal(t.q('.o-nav-go').textContent, 'Buscar');
  const css = t.q('style[data-origens-nav]').textContent;
  assert.match(css, /\[data-origens-nav="search"\]\{position:fixed;inset:0;/, 'a screen of its own over the page, like the storefront search');
  const box = t.q('#o-nav-search .o-nav-box');
  assert.equal(box.getAttribute('role'), 'dialog'); assert.equal(box.getAttribute('aria-modal'), 'true');
  assert.equal(box.querySelector('.o-nav-head p').textContent, 'O seu lugar, do seu jeito.');
  assert.equal(t.doc.documentElement.style.overflow, 'hidden', 'the page behind does not scroll');
  key(t, input, 'Escape');
  assert.equal(form.hidden, true); assert.equal(desktopLupa(t).getAttribute('aria-expanded'), 'false'); assert.equal(t.doc.activeElement, desktopLupa(t));
  assert.equal(t.doc.documentElement.style.overflow, '', 'scrolling comes back');
  // "Fechar ×" and a tap on the dimmed background close it too; a tap inside the box does not.
  click(t, desktopLupa(t)); click(t, t.q('.o-nav-close'));
  assert.equal(form.hidden, true);
  click(t, desktopLupa(t)); click(t, box); assert.equal(form.hidden, false);
  click(t, form); assert.equal(form.hidden, true);
});

test('typing, opening and closing without submitting: only the suggestions are asked (once, after the typing pauses), no cart snapshot, no navigation', async () => {
  const t = setup({ features: WITH_MIRROR, cart: cartHtml }); await tick(300);
  const before = t.fetches.length;
  click(t, mobileLupa(t)); await tick(50);
  for (const text of ['c', 'ch', 'chi', 'chimarrão']) type(t, text);
  await tick(700);
  click(t, t.q('#o-nav-q'));
  key(t, t.q('#o-nav-q'), 'Escape');
  click(t, mobileLupa(t)); type(t, ''); click(t, mobileLupa(t));
  click(t, dd(t, 'regioes').querySelector('button')); click(t, dd(t, 'regioes').querySelector('button'));
  click(t, t.q('.o-acc-btn')); click(t, t.q('.o-acc-btn'));
  await tick(300);
  // The typing pauses once ("chimarrão"): ONE suggestions request for that text; menus and accordions are local.
  const after = t.fetches.slice(before);
  assert.equal(after.length, 1, 'one request after mount: the suggestions for the last text');
  assert.match(after[0].url, /^\/__origens\/busca\?origens_r=sul&q=chimarr%C3%A3o$/); assert.equal(after[0].credentials, 'omit');
  assert.equal(t.posts().length, 0); assert.equal(t.navs.length + t.navigations.length, 0);
});

test('Enter goes to /sul/busca?q=<encoded text> on the storefront (accents and symbols encoded, spaces collapsed, max 80)', async () => {
  const t = setup(); await tick(300);
  click(t, desktopLupa(t)); type(t, '  Florianópolis  ');
  enter(t); await tick(80);
  assert.deepEqual(t.navigations, ['https://useorigens.com.br/sul/busca?q=Florian%C3%B3polis']);
  type(t, 'a&b=c #x  y'); enter(t); await tick(80);
  assert.equal(new URL(t.navigations[1]).searchParams.get('q'), 'a&b=c #x y'); assert.equal(new URL(t.navigations[1]).hash, '');
  type(t, 'x'.repeat(200)); enter(t); await tick(80);
  assert.equal(new URL(t.navigations[2]).searchParams.get('q').length, 80);
});

test('the "Buscar" button and the lupa (open, with text) submit too; with an empty field neither navigates and the focus returns', async () => {
  const t = setup(); await tick(300);
  click(t, desktopLupa(t));
  const go = t.q('.o-nav-go');
  assert.equal(go.hasAttribute('href'), false, 'no href, no navigation, for an empty query');
  click(t, go); assert.equal(t.navigations.length + t.navs.length, 0); assert.equal(t.doc.activeElement, t.q('#o-nav-q'));
  type(t, '   '); assert.equal(go.hasAttribute('href'), false, 'whitespace only');
  enter(t); assert.equal(t.navigations.length, 0); assert.equal(t.doc.activeElement, t.q('#o-nav-q'));
  click(t, desktopLupa(t)); assert.equal(t.q('#o-nav-search').hidden, true);
  click(t, desktopLupa(t)); type(t, 'chimarrao'); click(t, go); await tick(60);
  assert.equal(new URL(t.navigations[0]).searchParams.get('q'), 'chimarrao');
  click(t, desktopLupa(t)); await tick(60);
  assert.equal(t.navigations.length, 2);
});

test('with a non-empty cart, Enter waits for ONE snapshot and navigates with cart_ref AND q; nothing was written while typing', async () => {
  const t = setup({ features: WITH_MIRROR, cart: cartHtml }); await tick(300);
  click(t, desktopLupa(t)); type(t, 'gramado'); await tick(500);
  assert.equal(t.posts().length, 0);
  enter(t); await tick(250);
  assert.equal(t.posts().length, 1); assert.equal(t.posts()[0].credentials, 'omit');
  const dest = new URL(t.navs.at(-1));
  assert.equal(dest.origin + dest.pathname, 'https://useorigens.com.br/sul/busca'); assert.equal(dest.searchParams.get('q'), 'gramado'); assert.equal(dest.searchParams.get('cart_ref'), REF);
  assert.ok(!/Serra|109|Preta/.test(dest.href), 'no raw cart data in any URL');
});

test('logo, Cidades and the Regiões links leave through the cart bridge (one snapshot, the token reused while the cart is unchanged); collections and account links do not', async () => {
  const t = setup({ features: WITH_MIRROR, cart: cartHtml }); await tick(300);
  click(t, t.q('[data-origens-nav="desktop"] .o-nav-logo')); await tick(250);
  assert.equal(t.posts().length, 1); assert.equal(new URL(t.navs.at(-1)).searchParams.get('cart_ref'), REF);
  click(t, dd(t, 'regioes').querySelector('button')); click(t, dd(t, 'regioes').querySelector('a'));
  click(t, t.q('.o-nav-links > a[href^="https://useorigens.com.br"]'));
  await tick(200);
  assert.equal(t.posts().length, 1, 'same cart => same token');
  assert.equal(t.navigations.length, 2);
  for (const href of t.navigations) assert.equal(new URL(href).searchParams.get('cart_ref'), REF);
  assert.equal(new URL(t.navigations[0]).pathname, '/sul/pr');
  // INK-side links never get a token
  const before = t.navigations.length;
  click(t, t.q('.o-nav-full > a[href^="/usesul/collections/"]')); click(t, t.q('a[href="/usesul/orders"]'));
  assert.equal(t.navigations.length, before + 2);
  for (const href of t.navigations.slice(before)) assert.equal(new URL(href).searchParams.has('cart_ref'), false);
  assert.equal(t.posts().length, 1);
});

test('an empty cart writes nothing; a failing snapshot still navigates (search keeps working) without a token; without cart-mirror the links are plain', async () => {
  const empty = setup({ features: WITH_MIRROR, cart: EMPTY_CART }); await tick(300);
  click(empty, desktopLupa(empty)); type(empty, 'gramado'); enter(empty); await tick(100);
  assert.equal(empty.posts().length, 0); assert.equal(empty.navigations[0], 'https://useorigens.com.br/sul/busca?q=gramado');
  const failing = setup({ features: WITH_MIRROR, cart: cartHtml, fetchImpl: (url) => (url.includes('cart-ref') ? json({ error: 'unavailable' }, 503) : json(CONFIG)) }); await tick(300);
  click(failing, desktopLupa(failing)); type(failing, 'gramado'); enter(failing); await tick(300);
  const dest = new URL(failing.navs.at(-1));
  assert.equal(dest.searchParams.get('q'), 'gramado'); assert.equal(dest.searchParams.has('cart_ref'), false);
  const plain = setup({ cart: cartHtml }); await tick(300);
  click(plain, desktopLupa(plain)); type(plain, 'gramado'); enter(plain); await tick(80);
  assert.equal(plain.posts().length, 0); assert.deepEqual(plain.navigations, ['https://useorigens.com.br/sul/busca?q=gramado']);
});

test('mobile drawer: Cidades CTA first, Regiões accordion (closed), ALL Topo links, Demais categorias accordion (closed by default) with all its links', async () => {
  const t = setup(); await tick(300);
  const menu = t.q('[data-origens-nav="menu"]');
  assert.equal(menu.parentElement.id, 'navbar-list-mobile'); assert.equal(menu, menu.parentElement.firstElementChild, 'first thing in the native side menu');
  const kids = [...menu.children];
  assert.equal(kids[0].textContent, 'Encontrar minha cidade'); assert.equal(kids[0].getAttribute('href'), 'https://useorigens.com.br/sul#estados'); assert.match(kids[0].className, /o-cta/);
  assert.equal(kids[1].querySelector('button').textContent.trim(), 'Estados'); assert.equal(kids[1].querySelector('button').getAttribute('aria-expanded'), 'false'); assert.equal(kids[1].querySelector('.o-acc-list').hidden, true);
  assert.equal(kids[2].textContent, 'Coleções');
  assert.deepEqual(texts(kids.slice(3, 6)), ['Novidades', 'Do Nosso Jeito', 'Feito Para Você']);
  const demais = kids[6];
  assert.equal(demais.querySelector('button').textContent.trim(), 'Categorias'); assert.equal(demais.querySelector('.o-acc-list').hidden, true, 'closed by default');
  assert.deepEqual(texts(demais.querySelectorAll('.o-acc-list a')), ['Seu Lugar', 'Fala Daqui', 'Da Nossa Terra', 'Kits']);
  assert.deepEqual(texts(kids[1].querySelectorAll('.o-acc-list a')), ['Paraná', 'Santa Catarina', 'Rio Grande do Sul', 'Ver estados']);
  const btn = demais.querySelector('button'); const list = demais.querySelector('.o-acc-list');
  click(t, btn); assert.equal(list.hidden, false); assert.equal(btn.getAttribute('aria-expanded'), 'true');
  click(t, btn); assert.equal(list.hidden, true); assert.equal(btn.getAttribute('aria-expanded'), 'false');
  const css = t.q('style[data-origens-nav]').textContent;
  assert.match(css, /a\.o-cta\{[^}]*min-height:48px/); assert.match(css, /\.o-acc-btn\{[^}]*min-height:44px/, 'touch targets of at least 44 px');
});

test('mobile drawer: the native Loja/Produtos/Categorias entries are hidden, but Sobre and the whole account/support block stay (logged-out: Entrar, Rastreio, Trocar pedido, Avaliar meu pedido, WhatsApp)', async () => {
  const before = setup(); const nativeHtml = before.q('#navbar-list-mobile > section.absolute').outerHTML;
  const t = setup(); await tick(300);
  const css = t.q('style[data-origens-nav]').textContent;
  assert.match(css, /li:has\(> a\[href="\/usesul"\]\)/); assert.match(css, /li\[data-drawer-target="product-sidebar"\]/); assert.match(css, /li\[data-drawer-target="collection-sidebar"\]/);
  assert.ok(t.q('#navbar-list-mobile a[href="/usesul/about"]'), 'Sobre is not hidden by any rule of ours');
  assert.doesNotMatch(css, /about/);
  const account = t.q('#navbar-list-mobile > section.absolute');
  assert.equal(account.outerHTML, nativeHtml, 'the native account block is byte-identical: nothing is removed, edited or hidden by attribute');
  assert.deepEqual(texts(account.querySelectorAll('a')).map((s) => s.replace(/\s+/g, ' ')), ['Entrar', 'Rastreio', 'Trocar pedido', 'Avaliar meu pedido', 'Fale pelo Whatsapp']);
  assert.match(css, /#navbar-list-mobile > section\.absolute\{position:static!important/, 'the absolute block joins the flow: the menu scrolls as a whole and the block stays reachable');
  assert.equal(t.all('[data-origens-hide]').length, 0);
});

test('logged in: Meus pedidos and Sair are preserved and the greeting stays; a Dashboard WITHOUT a destination is hidden; with a real destination it stays', async () => {
  const t = setup({ header: HEADER_IN }); await tick(300);
  const account = t.q('#navbar-list-mobile > section.absolute');
  const dash = [...account.querySelectorAll('li')].find((li) => /Dashboard/.test(li.textContent));
  assert.ok(dash.hasAttribute('data-origens-hide'), 'no destination (href="#"): out of sight, not removed');
  for (const label of ['Meus pedidos', 'Sair']) { const li = [...account.querySelectorAll('li')].find((x) => x.textContent.trim() === label); assert.ok(li, label); assert.equal(li.hasAttribute('data-origens-hide'), false, label + ' stays'); }
  assert.match(account.textContent, /Olá, Maria da Silva Sauro Comprida/, 'the (long) greeting stays; the native `truncate` class handles the overflow');
  assert.match(t.q('style[data-origens-nav]').textContent, /\[data-origens-hide\]\{display:none!important\}/);
  const real = setup({ header: HEADER_IN.replace('href="#" class="truncate">Dashboard', 'href="/usesul/dashboard" class="truncate">Dashboard') }); await tick(300);
  assert.equal(real.all('[data-origens-hide]').length, 0, 'a Dashboard that has a destination is not touched');
  // teardown gives it back
  t.w.history.pushState({}, '', '/usesul'); t.doc.dispatchEvent(new t.w.Event('turbo:load')); await tick(200);
  assert.equal(t.all('[data-origens-hide]').length, 0); assert.equal(t.all('[data-origens-nav]').length, 0);
});

test('opening the search closes an open native side menu, and opening the menu closes the search (never both)', async () => {
  const t = setup(); await tick(300);
  const burger = t.q('#menu-hamburger'); let burgerClicks = 0;
  burger.addEventListener('click', () => { burgerClicks++; burger.setAttribute('aria-expanded', burger.getAttribute('aria-expanded') === 'true' ? 'false' : 'true'); });
  burger.setAttribute('aria-expanded', 'true');
  click(t, mobileLupa(t));
  assert.equal(burgerClicks, 1); assert.equal(burger.getAttribute('aria-expanded'), 'false'); assert.equal(t.q('#o-nav-search').hidden, false);
  click(t, burger);
  assert.equal(t.q('#o-nav-search').hidden, true); assert.equal(burgerClicks, 2);
});

test('config unavailable (503), invalid (old v1, bad slug, overlap, too many, foreign state path) or absent: NOTHING is mounted, the native header is intact, and there is no retry loop', async () => {
  const bad = [
    () => json({ error: 'unavailable' }, 503),
    () => json({ v: 1, collections: [{ name: 'X', slug: 'x' }] }),
    () => json({ ...CONFIG, top: [{ id: 1, title: 'X', slug: '../evil', order: 1 }] }),
    () => json({ ...CONFIG, top: entries(['Kits']), more: entries(['Kits']) }),
    () => json({ ...CONFIG, top: entries(Array.from({ length: 61 }, (_, i) => 'C' + i)) }),
    () => json({ ...CONFIG, states: [{ uf: 'PR', name: 'Paraná', path: 'https://evil.example/pr' }] }),
    () => { throw new Error('offline'); }
  ];
  for (const fetchImpl of bad) {
    const t = setup({ fetchImpl }); await tick(500);
    assert.equal(t.all('[data-origens-nav]').length, 0);
    assert.ok(t.q('ul.navbar-list') && t.q('a.brand') && t.q('#mobile_search'));
    t.doc.body.appendChild(t.doc.createElement('div')); await tick(300);
    assert.equal(t.navFetches().length, 1, 'a single attempt per page load');
  }
});

test('an unknown header structure mounts nothing and does not throw', async () => {
  const t = setup({ header: '<header><nav class="x"><a href="/">home</a></nav></header>' }); await tick(400);
  assert.equal(t.all('[data-origens-nav]').length, 0);
  const none = setup({ header: '' }); await tick(400);
  assert.equal(none.all('[data-origens-nav]').length, 0);
});

test('idempotent and Turbo-safe: repeated syncs keep exactly one header; a fresh native header after a body swap is rebuilt once; a non-product page removes everything', async () => {
  const t = setup(); await tick(300);
  for (let i = 0; i < 5; i++) { t.doc.body.appendChild(t.doc.createElement('i')); await tick(70); }
  assert.equal(t.all('[data-origens-nav="desktop"]').length, 1); assert.equal(t.all('#o-nav-search').length, 1); assert.equal(t.all('[data-origens-nav="menu"]').length, 1);
  t.q('header').outerHTML = HEADER; await tick(300);
  assert.equal(t.all('[data-origens-nav="desktop"]').length, 1); assert.equal(t.all('#o-nav-search').length, 1); assert.equal(t.all('style[data-origens-nav]').length, 1); assert.equal(t.all('[data-dd]').length, 3 + 0, 'Regiões, Demais categorias and the compact Menu: once each');
  assert.equal(t.navFetches().length, 1, 'config kept in memory across body swaps');
  t.w.history.pushState({}, '', '/usesul'); t.doc.dispatchEvent(new t.w.Event('turbo:load')); await tick(200);
  assert.equal(t.all('[data-origens-nav]').length, 0);
  t.w.history.pushState({}, '', PATH); t.doc.dispatchEvent(new t.w.Event('turbo:load')); await tick(300);
  assert.equal(t.all('[data-origens-nav="desktop"]').length, 1, 'back on the product page it mounts again');
});

test('the config is cached for the session (v5 key): a second page load inside the window does not fetch it again; an expired entry is refetched', async () => {
  const first = setup(); await tick(300);
  const stored = { 'origens:nav:v5': first.w.sessionStorage.getItem('origens:nav:v5') };
  assert.ok(stored['origens:nav:v5']);
  const second = setup({ carry: stored }); await tick(300);
  assert.equal(second.navFetches().length, 0); assert.ok(second.q('[data-origens-nav="desktop"]'));
  const stale = JSON.parse(stored['origens:nav:v5']); stale.at = Date.now() - 10 * 60 * 1000;
  const third = setup({ carry: { 'origens:nav:v5': JSON.stringify(stale) } }); await tick(300);
  assert.equal(third.navFetches().length, 1);
  for (const previous of ['origens:nav:v2', 'origens:nav:v3']) {
    const old = setup({ carry: { [previous]: stored['origens:nav:v5'] } }); await tick(300);
    assert.equal(old.navFetches().length, 1, 'an entry from the old contract is never read: ' + previous);
  }
});

test('not mounted at all on a page the loader does not cover (allowlist mode, other path)', async () => {
  const t = setup({ path: '/usesul/product/outro-produto', help: HELP }); await tick(400);
  assert.equal(t.all('[data-origens-nav]').length, 0); assert.equal(t.navFetches().length, 0); assert.equal(t.q('#o-wa-fab'), null);
});

test('coexists with product-discovery: the geographic "Buscar cidade ou estado" block is still separate and unchanged', async () => {
  const t = setup({ features: ALL }); await tick(600);
  assert.ok(t.q('[data-origens-nav="desktop"]'));
  const block = t.q('[data-origens-discovery="product"]');
  if (block) assert.equal(block.querySelector('.o-toggle').textContent, 'Buscar cidade ou estado');
  assert.equal(t.all('#o-nav-q').length, 1);
});

// ── FAB de WhatsApp ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function stubHelpRect(t, rect = { top: 700, right: 1260, bottom: 748, left: 1132, width: 128, height: 48 }) {
  const help = t.q('[data-controller~="ink-store--help-button"]');
  help.getBoundingClientRect = () => rect;
  Object.defineProperty(t.w, 'innerWidth', { configurable: true, value: 1280 }); Object.defineProperty(t.w, 'innerHeight', { configurable: true, value: 800 });
  return help;
}
const settle = async (t) => { t.doc.body.appendChild(t.doc.createElement('i')); await tick(200); };

test('WhatsApp tab: a green, icon-only, rounded-square link ABOVE the native Ajuda, to the WhatsApp destination the INK itself publishes (phone and message kept), safe attributes, 44 px target', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const fab = t.q('#o-wa-fab');
  assert.ok(fab); assert.equal(t.all('#o-wa-fab').length, 1);
  assert.equal(fab.getAttribute('href'), WA); assert.equal(fab.getAttribute('target'), '_blank'); assert.equal(fab.getAttribute('rel'), 'noopener noreferrer'); assert.equal(fab.getAttribute('aria-label'), 'Falar pelo WhatsApp');
  assert.equal(fab.style.position, 'fixed'); assert.equal(fab.style.width, '44px'); assert.equal(fab.style.height, '44px'); assert.equal(fab.style.borderRadius, '10px', 'rounded square/tab, not a circle'); assert.match(fab.style.background, /#25d366|rgb\(37, 211, 102\)/);
  assert.equal(fab.style.bottom, '108px', 'Ajuda top (700) -> 800 - 700 + an 8 px gap'); assert.equal(fab.style.right, '62px', 'centered over the 128 px Ajuda that ends 20 px from the edge');
  assert.equal(fab.style.zIndex, '31', 'above the product image carousel (its active slide is z-index 30 with a transform, measured live on the INK)');
  assert.ok(fab.querySelector('svg'), 'recognizable icon');
  const help = t.q('[data-controller~="ink-store--help-button"]');
  assert.ok(help.querySelector('#dropdownLinksListButton') && help.querySelector('[data-ink-store--help-button-target="linksList"]').children.length === 3, 'the native Ajuda and its list are untouched');
  assert.equal(new t.w.URL(fab.href).hostname, 'api.whatsapp.com');
});

test('WhatsApp tab: converts to "right"/"bottom" with clientWidth/clientHeight, never innerWidth/innerHeight — a real (non-overlay) scrollbar must not push it out of alignment with the Ajuda tab', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); // innerWidth 1280, help right 1260/width 128
  // Simula uma barra de rolagem vertical de 15 px: o <html> tem 15 px a menos de área útil do que window.innerWidth.
  Object.defineProperty(t.w.document.documentElement, 'clientWidth', { configurable: true, value: 1265 });
  await settle(t);
  const fab = t.q('#o-wa-fab');
  assert.equal(fab.style.right, '47px', 'clientWidth(1265) - help.right(1260) + (128-44)/2: usar innerWidth (1280) daria 62px, desalinhado do Ajuda');
});

test('WhatsApp FAB: the Ajuda still works (its click is not intercepted) and our FAB steps aside while the Ajuda list is open', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const button = t.q('#dropdownLinksListButton'); let helpClicks = 0; let prevented = null;
  t.doc.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#dropdownLinksListButton')) { helpClicks++; prevented = e.defaultPrevented; } });
  const ev = click(t, button); assert.equal(helpClicks, 1); assert.equal(prevented, false); assert.equal(ev.defaultPrevented, true === false);
  assert.notEqual(t.q('#o-wa-fab').style.display, 'none');
  t.q('[data-ink-store--help-button-target="linksList"]').classList.remove('hidden'); // the INK's Stimulus controller opens its list
  click(t, button); await tick(150);
  assert.equal(t.q('#o-wa-fab').hidden, true); assert.equal(t.q('#o-wa-fab').style.display, 'none');
  t.q('[data-ink-store--help-button-target="linksList"]').classList.add('hidden'); click(t, button); await tick(150);
  assert.equal(t.q('#o-wa-fab').hidden, false);
});

test('WhatsApp FAB: hidden (never the native controls) while the cart drawer, the post-add modal, the side menu or the virtual keyboard need the space, or when a fixed bar would be covered', async () => {
  const t = setup({ help: HELP, cart: '<div class="cart-drawer"></div>' }); stubHelpRect(t); await settle(t);
  const fab = () => t.q('#o-wa-fab'); const visible = () => !fab().hidden && fab().style.display !== 'none';
  assert.equal(visible(), true);
  const drawer = t.q('.cart-drawer'); drawer.classList.add('open'); click(t, t.doc.body); await tick(150); assert.equal(visible(), false, 'cart drawer open'); drawer.classList.remove('open'); click(t, t.doc.body); await tick(150); assert.equal(visible(), true);
  const modal = t.doc.createElement('div'); modal.id = 'modal-wrapper'; t.doc.body.appendChild(modal); click(t, t.doc.body); await tick(150); assert.equal(visible(), false, 'post-add modal'); modal.remove(); click(t, t.doc.body); await tick(150); assert.equal(visible(), true);
  const burger = t.q('#menu-hamburger'); burger.setAttribute('aria-expanded', 'true'); click(t, t.doc.body); await tick(150); assert.equal(visible(), false, 'mobile menu open'); burger.setAttribute('aria-expanded', 'false'); click(t, t.doc.body); await tick(150); assert.equal(visible(), true);
  const banner = t.doc.createElement('div'); banner.className = 'cookie-acceptance'; banner.getBoundingClientRect = () => ({ left: 0, right: 1280, top: 640, bottom: 800, width: 1280, height: 160 }); t.doc.body.appendChild(banner);
  click(t, t.doc.body); await tick(150);
  assert.equal(visible(), true, 'the cookie banner covers the Ajuda column: the FAB stacks ABOVE the banner instead of vanishing'); assert.equal(fab().style.bottom, '168px', 'banner top (640) -> 800 - 640 + 8'); assert.ok(t.q('.cookie-acceptance'), 'the banner is untouched');
  banner.getBoundingClientRect = () => ({ left: 0, right: 600, top: 640, bottom: 800, width: 600, height: 160 }); click(t, t.doc.body); await tick(150);
  assert.equal(fab().style.bottom, '108px', 'a banner that does not touch the Ajuda column changes nothing');
  banner.remove(); click(t, t.doc.body); await tick(150); assert.equal(visible(), true); assert.equal(fab().style.bottom, '108px');
  let bar = t.q('#add-to-cart-mob'); const created = !bar; if (created) { bar = t.doc.createElement('div'); bar.id = 'add-to-cart-mob'; t.doc.body.appendChild(bar); }
  bar.getBoundingClientRect = () => ({ left: 0, right: 1280, top: 660, bottom: 800, width: 1280, height: 140 });
  click(t, t.doc.body); await tick(150); assert.equal(visible(), false, 'a fixed purchase bar in its spot: we recede, it never does');
  bar.getBoundingClientRect = () => ({ left: 0, right: 1280, top: 780, bottom: 800, width: 1280, height: 20 }); click(t, t.doc.body); await tick(150); assert.equal(visible(), true);
  const keyboard = setup({ help: HELP, viewport: 300 }); stubHelpRect(keyboard); await settle(keyboard);
  assert.equal(keyboard.q('#o-wa-fab').style.display, 'none', 'virtual keyboard: the visual viewport is much shorter than the window');
  const low = setup({ help: HELP }); stubHelpRect(low, { top: 20, right: 1260, bottom: 68, left: 1132, width: 128, height: 48 }); await settle(low);
  assert.equal(low.q('#o-wa-fab').style.display, 'none', 'no room above the Ajuda (under the header): hidden');
});

test('WhatsApp FAB: never rendered without the Ajuda or without a valid WhatsApp link from the INK (no invented phone, no other hosts, no http)', async () => {
  const noHelp = setup({ help: '<a class="wpp-floater" href="' + WA + '">wa</a>' }); await settle(noHelp);
  assert.equal(noHelp.q('#o-wa-fab'), null, 'no Ajuda to sit above');
  const noLink = setup({ header: HEADER_NO_WA, help: HELP.replace(/<a href="https:\/\/api\.whatsapp\.com[^>]*>WhatsApp<\/a>/, '') }); stubHelpRect(noLink); await settle(noLink);
  assert.equal(noLink.q('#o-wa-fab'), null, 'no source of truth for the number: nothing is shown');
  for (const bad of ['http://api.whatsapp.com/send?phone=5548988082581', 'https://evil.example/send?phone=5548988082581', 'https://api.whatsapp.com.evil.example/send?phone=1', 'https://user:pw@api.whatsapp.com/send?phone=1', 'javascript:alert(1)']) {
    const t = setup({ header: HEADER_NO_WA, help: HELP.replace(WA, bad) }); stubHelpRect(t); await settle(t);
    assert.equal(t.q('#o-wa-fab'), null, bad);
  }
  const wame = setup({ header: HEADER_NO_WA, help: HELP.replace(WA, 'https://wa.me/5548988082581?text=Oi') }); stubHelpRect(wame); await settle(wame);
  assert.equal(wame.q('#o-wa-fab').getAttribute('href'), 'https://wa.me/5548988082581?text=Oi');
});

test('WhatsApp FAB: works when the navbar config fails (independent), appears late with the Ajuda, is never duplicated across syncs/Turbo, and leaves with the loader', async () => {
  const t = setup({ fetchImpl: () => json({ error: 'unavailable' }, 503) }); await tick(300);
  assert.equal(t.q('#o-wa-fab'), null, 'the Ajuda has not appeared yet');
  t.doc.body.insertAdjacentHTML('beforeend', HELP); stubHelpRect(t); await tick(300); // late arrival
  assert.equal(t.all('#o-wa-fab').length, 1); assert.equal(t.all('[data-origens-nav]').length, 0, 'navbar failed => native header intact, FAB still there');
  for (let i = 0; i < 6; i++) { t.doc.body.appendChild(t.doc.createElement('i')); await tick(70); }
  assert.equal(t.all('#o-wa-fab').length, 1);
  t.doc.dispatchEvent(new t.w.Event('turbo:load')); await tick(150); assert.equal(t.all('#o-wa-fab').length, 1);
  t.w.history.pushState({}, '', '/usesul'); t.doc.dispatchEvent(new t.w.Event('turbo:load')); await tick(200);
  assert.equal(t.all('#o-wa-fab').length, 0, 'not a product page: the FAB is removed with everything of ours');
});

test('WhatsApp FAB: no observers of its own and no request of any kind (only events); the click goes straight to WhatsApp in a new tab', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const before = t.fetches.length;
  click(t, t.doc.body); t.w.dispatchEvent(new t.w.Event('resize')); t.w.dispatchEvent(new t.w.Event('scroll')); await tick(200);
  assert.equal(t.fetches.length, before, 'no request');
  click(t, t.q('#o-wa-fab')); assert.equal(t.navigations.at(-1), WA, 'a plain link: nothing intercepted, no cart bridge (it leaves for WhatsApp, not the storefront)');
  assert.equal(t.posts().length, 0);
  const full = buildLoaderSource([PATH], NAV_ONLY);
  const src = full.slice(full.indexOf("id: 'whatsapp-fab'"), full.indexOf('function start()')); // só o widget do FAB (o runtime tem o seu próprio observer)
  assert.doesNotMatch(src, /new MutationObserver|new ResizeObserver|new IntersectionObserver|setInterval/, 'the FAB adds no observer or polling');
});

// ── Aba de Ajuda (mesmo botão e menu nativos, só reestilizados) ───────────────────────────────────────────────────────────────────────────────
test('Ajuda tab: the native button is narrowed and heightened (same width as the WhatsApp tab), icon kept on top and "Ajuda?" written vertically', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const btn = t.q('#dropdownLinksListButton');
  const wrap = btn.querySelector('[data-ink-store--help-button-target="iconAndTextHelp"]');
  assert.equal(btn.style.width, '44px', 'same 44 px width as the WhatsApp tab above it: edges align in the stack');
  assert.equal(t.q('#o-wa-fab').style.width, btn.style.width);
  assert.equal(btn.style.height, '108px'); assert.equal(btn.style.borderRadius, '10px'); assert.equal(btn.style.padding, '8px 4px');
  assert.equal(wrap.style.display, 'flex'); assert.equal(wrap.style.flexDirection, 'column');
  const [icon, label] = [...wrap.children];
  assert.ok(icon.querySelector('svg'), 'the icon stays where it was, on top');
  assert.equal(label.textContent.trim(), 'Ajuda?'); assert.equal(label.style.writingMode, 'vertical-rl'); assert.match(label.style.transform, /rotate\(180deg\)/);
  assert.equal(t.q('[data-ink-store--help-button-target="linksList"]').children.length, 3, 'the native menu and its links are untouched');
});

test('Ajuda tab: accessibility labels are added without touching the native handlers, links, destinations or their order', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const btn = t.q('#dropdownLinksListButton');
  assert.equal(btn.getAttribute('aria-label'), 'Abrir ajuda'); assert.equal(btn.getAttribute('aria-haspopup'), 'true'); assert.equal(btn.getAttribute('aria-expanded'), 'false');
  const list = t.q('[data-ink-store--help-button-target="linksList"]');
  assert.equal(btn.getAttribute('aria-controls'), list.id); assert.ok(list.id, 'an id was assigned so aria-controls can point at it');
  assert.deepEqual(t.all('[data-ink-store--help-button-target="linksList"] a').map((a) => a.textContent.trim()), ['Status do pedido', 'Troca', 'WhatsApp'], 'same links, same order');
  let helpClicks = 0; t.doc.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#dropdownLinksListButton')) helpClicks++; });
  click(t, btn); assert.equal(helpClicks, 1, 'the click still reaches the native controller, nothing intercepts it');
});

test('Ajuda tab: while the native menu is open, aria-expanded follows it and the compact sizing steps aside for the native square/× control', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const btn = t.q('#dropdownLinksListButton'); const list = t.q('[data-ink-store--help-button-target="linksList"]');
  list.classList.remove('hidden'); click(t, t.doc.body); await tick(150); // the INK's Stimulus controller opens it; our sync follows on the next event
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  assert.equal(btn.style.width, '', 'no inline size fighting the native rounded-full 48 px "×" square'); assert.equal(btn.style.height, ''); assert.equal(btn.style.borderRadius, '');
  list.classList.add('hidden'); click(t, t.doc.body); await tick(150);
  assert.equal(btn.getAttribute('aria-expanded'), 'false'); assert.equal(btn.style.width, '44px', 'compact tab restored once closed');
});

test('Ajuda tab: opens the panel to the LEFT of the tab, base aligned with the toggle — not the native floating-ui math (tuned for the old wide pill, it would float away from a tall narrow tab)', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const btn = t.q('#dropdownLinksListButton'); const list = t.q('[data-ink-store--help-button-target="linksList"]');
  btn.getBoundingClientRect = () => ({ top: 700, left: 1200, right: 1244, bottom: 748, width: 44, height: 48 });
  // A INK normalmente escreveria isto sozinha ao abrir (sem !important) — simulamos, para provar que o NOSSO valor vence de qualquer forma.
  list.style.setProperty('transform', 'translate(-13px, -68px)');
  list.classList.remove('hidden'); click(t, t.doc.body); await tick(150);
  assert.equal(list.style.position, 'fixed'); assert.equal(list.style.getPropertyPriority('position'), 'important');
  assert.equal(list.style.right, '88px', 'clientWidth(1280) - btn.left(1200) + gap(8): abre à esquerda da aba'); assert.equal(list.style.getPropertyPriority('right'), 'important');
  assert.equal(list.style.bottom, '52px', 'clientHeight(800) - btn.bottom(748): base alinhada com a base do botão'); assert.equal(list.style.getPropertyPriority('bottom'), 'important');
  assert.equal(list.style.transform, 'none', 'nosso !important vence o transform que a INK escreveu sem !important'); assert.equal(list.style.getPropertyPriority('transform'), 'important');
  list.classList.add('hidden'); click(t, t.doc.body); await tick(150);
  assert.equal(list.style.position, '', 'limpo ao fechar: a próxima abertura nativa (se algum dia recuperarmos o controle) não herda lixo');
  assert.equal(list.style.right, ''); assert.equal(list.style.bottom, '');
});

test('Ajuda tab: the panel also converts with clientWidth (not innerWidth) — a visible scrollbar must not push it away from the tab either', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t);
  Object.defineProperty(t.w.document.documentElement, 'clientWidth', { configurable: true, value: 1265 });
  await settle(t);
  const btn = t.q('#dropdownLinksListButton'); const list = t.q('[data-ink-store--help-button-target="linksList"]');
  btn.getBoundingClientRect = () => ({ top: 700, left: 1200, right: 1244, bottom: 748, width: 44, height: 48 });
  list.classList.remove('hidden'); click(t, t.doc.body); await tick(150);
  assert.equal(list.style.right, '73px', 'clientWidth(1265) - btn.left(1200) + gap(8): usar innerWidth (1280) daria 88px');
});

test('Ajuda tab: Escape closes the native menu and returns focus to the toggle (the INK does not handle Escape on its own)', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const btn = t.q('#dropdownLinksListButton'); const list = t.q('[data-ink-store--help-button-target="linksList"]');
  let helpClicks = 0;
  // Estamos em jsdom (o controlador Stimulus real da INK não roda): simulamos o que ele já faz sozinho, alternar o "hidden" a cada clique no botão.
  t.doc.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#dropdownLinksListButton')) { helpClicks++; list.classList.toggle('hidden'); } });
  list.classList.remove('hidden'); // aberto, como se o clique nativo já tivesse acontecido
  t.doc.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick(150);
  assert.equal(helpClicks, 1, 'Escape is turned into a real click on the native toggle, which is what actually closes it');
  assert.equal(list.classList.contains('hidden'), true, 'the (simulated) native toggle closed it');
  assert.equal(t.doc.activeElement, btn, 'focus returns to the toggle, not lost to the body');
  t.doc.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick(150);
  assert.equal(helpClicks, 1, 'already closed: Escape is a no-op, never a phantom toggle');
});

test('Ajuda tab: unknown structure (no icon, only text, or no native button at all) => nothing changes', async () => {
  const flatHelp = HELP.replace(/<span><svg[^]*?<\/svg><\/span><span>Ajuda\?<\/span>/, '<span>Ajuda?</span>');
  const t = setup({ help: flatHelp }); stubHelpRect(t); await settle(t);
  const btn = t.q('#dropdownLinksListButton');
  assert.equal(btn.style.width, '', 'only one child in the icon/text wrap: structure not as expected, left untouched');
  assert.equal(btn.hasAttribute('aria-label'), false);
  const noHelp = setup({ help: '<a class="wpp-floater" href="' + WA + '">wa</a>' }); await settle(noHelp);
  assert.equal(noHelp.q('#dropdownLinksListButton'), null); // nothing to throw on
});

test('Ajuda tab: leaves cleanly with the loader (Turbo away from the product page) — no leftover inline style or attribute on the native button', async () => {
  const t = setup({ help: HELP }); stubHelpRect(t); await settle(t);
  const btn = t.q('#dropdownLinksListButton');
  assert.equal(btn.style.width, '44px');
  t.w.history.pushState({}, '', '/usesul'); t.doc.dispatchEvent(new t.w.Event('turbo:load')); await tick(200);
  assert.equal(btn.style.width, ''); assert.equal(btn.style.height, ''); assert.equal(btn.style.padding, ''); assert.equal(btn.style.borderRadius, '');
  assert.equal(btn.hasAttribute('aria-label'), false); assert.equal(btn.hasAttribute('aria-haspopup'), false); assert.equal(btn.hasAttribute('aria-controls'), false); assert.equal(btn.hasAttribute('aria-expanded'), false);
  assert.equal(btn.hasAttribute('data-origens-ajuda'), false);
});

test('collection pages of the site: an entry with `page` links to the storefront page (our link: cart bridge) and the CMS label renames "Categorias"; without them the INK links and the default label stay', async () => {
  const page = 'https://useorigens.com.br/sul/colecoes/';
  const config = { v: 2, states: STATES, top: [{ id: 1, title: 'Novidades', slug: 'novidades', order: 1, page: page + 'novidades' }, { id: 2, title: 'Só INK', slug: 'so-ink', order: 2 }], more: [{ id: 3, title: 'Seu Lugar', slug: 'seu-lugar', order: 1, page: page + 'seu-lugar' }, { id: 4, title: 'Outra', slug: 'outra', order: 2, page: 'https://evil.example/sul/colecoes/outra' }], moreLabel: 'Coleções da loja' };
  const t = setup({ config }); await tick(300);
  const full = t.q('[data-origens-nav="desktop"] .o-nav-full');
  assert.deepEqual([...full.querySelectorAll(':scope > a')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('data-origens-nav')]), [['Novidades', page + 'novidades', 'link'], ['Só INK', '/usesul/collections/so-ink', null]]);
  assert.equal(full.querySelector('[data-dd="demais"] button').textContent.trim(), 'Coleções da loja');
  assert.deepEqual([...dd(t, 'demais').querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]), [['Seu Lugar', page + 'seu-lugar'], ['Outra', '/usesul/collections/outra']], 'a page outside the storefront of this region is ignored (INK link instead)');
  assert.deepEqual(texts(t.q('[data-origens-nav="desktop"] .o-nav-compact [data-dd="menu"] .o-dd-panel').querySelectorAll('.o-dd-h')), ['Estados', 'Coleções', 'Coleções da loja']);
  const menu = t.q('[data-origens-nav="menu"]');
  assert.equal([...menu.children][5].querySelector('button').textContent.trim(), 'Coleções da loja');
  assert.equal(menu.querySelector('a[href="' + page + 'novidades"]').getAttribute('data-origens-nav'), 'link');
});

// ── O topo da vitrine ("site" no payload) e as sugestões da busca ────────────────────────────────────────────────────────────────────────────
const SF = 'https://useorigens.com.br';
const SITE = {
  journey: { label: 'Sua cidade', menuLabel: 'Encontre aqui a sua cidade', url: SF + '/sul#sua-cidade' },
  states: [{ label: 'Paraná', url: SF + '/sul/pr', badge: 'PR', detail: '399 cidades' }, { label: 'Santa Catarina', url: SF + '/sul/sc', badge: 'SC', detail: '295 cidades' }],
  statesMore: SF + '/sul#estados',
  categoriesLabel: 'Categorias',
  categories: ['Natal', 'Seu Lugar', 'Do Nosso Jeito', 'Da Nossa Terra', 'Fala Daqui'].map((label, i) => ({ label, url: SF + '/sul/colecoes/c' + i, ...(i === 1 ? { detail: 'Todas as cidades do sul' } : {}) })),
  bar: [{ label: 'Canecas', url: SF + '/sul#colecao-canecas' }, { label: 'Natal', url: SF + '/sul/colecoes/natal', highlight: { background: '#df4343', text: '#ffffff' } }],
  blocks: [
    { kind: 'primary', label: 'Comprar', items: [{ label: 'Canecas', url: SF + '/sul#colecao-canecas' }] },
    { kind: 'categories', label: 'Categorias', items: [{ label: 'Natal', url: SF + '/sul/colecoes/natal' }] },
    { kind: 'states', label: 'Estados do Sul', items: [{ label: 'Paraná', url: SF + '/sul/pr', badge: 'PR' }] }
  ]
};
const WITH_SITE = { ...CONFIG, site: SITE };
const BUSCA = {
  v: 1,
  groups: [
    { group: 'places', total: 1, items: [{ kind: 'locality', region: 'sul', title: 'Pelotas', subtitle: 'Rio Grande do Sul · Sudeste Rio-grandense', tag: 'Cidade', href: SF + '/sul/rs/pelotas', dest: 'site' }] },
    { group: 'designs', total: 2, items: [
      { kind: 'design', region: 'sul', title: 'Pelotas · Território', subtitle: 'R$ 109,90', href: 'https://www.usesul.com.br/usesul/product/pelotas-territorio', dest: 'ink', image: IMG },
      { kind: 'design', region: 'sul', title: 'Pelotas · Caneca', subtitle: 'R$ 72,90', tag: 'Caneca', href: 'https://artigos.useorigens.com.br/caneca/la-de-pelotas-rs-446524.html', dest: 'external', image: 'https://umapenca.imgix.net/446524/x.jpg' }
    ] }
  ],
  others: [{ kind: 'locality', region: 'norte', title: 'Pelotas do Norte', subtitle: 'Pará', href: SF + '/norte/pa/x', dest: 'site' }]
};
const withBusca = (body, status = 200) => (url) => {
  if (url.includes('/__origens/navbar')) return json(WITH_SITE);
  if (url.includes('/__origens/busca')) return typeof body === 'function' ? body(url) : json(body, status);
  return new Response('nope', { status: 404 });
};

test('site header: the storefront\'s own bar — Sua cidade, Estados ▾ (UF, name, places, Ver estados), Categorias ▾ (with descriptions, two columns), the bar\'s links with the highlight colours; no "Cidades"', async () => {
  const t = setup({ config: WITH_SITE }); await tick(300);
  const full = t.q('[data-origens-nav="desktop"] .o-nav-full');
  assert.deepEqual([...full.children].map((n) => (n.matches('a') ? 'a:' + n.textContent : 'dd:' + n.querySelector('button').textContent.trim())), ['a:Sua cidade', 'dd:Estados', 'dd:Categorias', 'a:Canecas', 'a:Natal']);
  assert.equal(full.querySelector(':scope > a').getAttribute('href'), SF + '/sul#sua-cidade');
  assert.equal(full.querySelector(':scope > a').getAttribute('data-origens-nav'), 'link', 'our link: the cart travels with it');
  const states = dd(t, 'regioes').querySelectorAll('.o-dd-panel a');
  assert.deepEqual([...states].map((a) => [a.querySelector('.o-dd-badge') && a.querySelector('.o-dd-badge').textContent, a.textContent]), [['PR', 'PRParaná399 cidades'], ['SC', 'SCSanta Catarina295 cidades'], [null, 'Ver estados']]);
  const cats = dd(t, 'demais').querySelector('.o-dd-panel');
  assert.ok(cats.classList.contains('o-dd-wide') && cats.classList.contains('o-dd-center'));
  assert.equal(cats.querySelector('.o-dd-sub').textContent, 'Todas as cidades do sul');
  const natal = [...full.querySelectorAll(':scope > a')].find((a) => a.textContent === 'Natal');
  assert.ok(natal.classList.contains('o-hl')); assert.equal(natal.style.getPropertyValue('--hl-bg'), '#df4343'); assert.equal(natal.style.getPropertyValue('--hl-text'), '#ffffff'); assert.ok(natal.hasAttribute('data-hl-bg'));
  assert.equal(t.all('[data-origens-nav="desktop"] a').some((a) => a.textContent === 'Cidades'), false);
  // Compact: one Menu ▾ with everything, same addresses.
  const compact = t.q('[data-origens-nav="desktop"] .o-nav-compact [data-dd="menu"] .o-dd-panel');
  assert.deepEqual(texts(compact.querySelectorAll('.o-dd-h')), ['Estados', 'Categorias']);
  assert.ok(compact.querySelector('a[href="' + SF + '/sul#colecao-canecas"]'));
});

test('site header on the phone: "Encontre aqui a sua cidade" first, then the site menu\'s blocks in its order (Comprar links in view, the others as closed accordions)', async () => {
  const t = setup({ config: WITH_SITE }); await tick(300);
  const menu = t.q('[data-origens-nav="menu"]');
  const cta = menu.querySelector('a.o-cta');
  assert.equal(cta.textContent, 'Encontre aqui a sua cidade'); assert.equal(cta.getAttribute('href'), SF + '/sul#sua-cidade');
  assert.deepEqual([...menu.children].map((n) => n.matches('.o-acc') ? 'acc:' + n.querySelector('button').textContent.trim() : n.tagName.toLowerCase() + ':' + n.textContent), ['a:Encontre aqui a sua cidade', 'p:Comprar', 'a:Canecas', 'acc:Categorias', 'acc:Estados do Sul']);
  const states = [...menu.querySelectorAll('.o-acc')][1];
  assert.equal(states.querySelector('.o-acc-list').hidden, true);
  assert.deepEqual([...states.querySelectorAll('a')].map((a) => a.textContent), ['Paraná', 'Ver estados']);
});

// "Artigos ▾": o gateway entrega o bloco "articles" (Canecas, Ecobags) no lugar dos links soltos; o topo desenha o dropdown e o menu do celular a lista.
const ARTICLES = { kind: 'articles', label: 'Artigos', items: [{ label: 'Canecas', url: SF + '/sul/canecas' }, { label: 'Ecobags', url: SF + '/sul/ecobags' }] };
const WITH_ARTICLES = {
  ...CONFIG,
  site: {
    ...SITE,
    bar: [{ label: 'Personalize', url: SF + '/sul/personalizar' }, SITE.bar[1]],
    blocks: [{ kind: 'primary', label: 'Comprar', items: [{ label: 'Personalize', url: SF + '/sul/personalizar' }] }, SITE.blocks[1], ARTICLES, SITE.blocks[2]]
  }
};

test('site header: "Artigos ▾" sits right after Categorias, before the bar\'s links, and lists one page per article kind (Canecas, Ecobags)', async () => {
  const t = setup({ config: WITH_ARTICLES }); await tick(300);
  const full = t.q('[data-origens-nav="desktop"] .o-nav-full');
  assert.deepEqual([...full.children].map((n) => (n.matches('a') ? 'a:' + n.textContent : 'dd:' + n.querySelector('button').textContent.trim())), ['a:Sua cidade', 'dd:Estados', 'dd:Categorias', 'dd:Artigos', 'a:Personalize', 'a:Natal']);
  const panel = dd(t, 'artigos').querySelector('.o-dd-panel');
  assert.deepEqual([...panel.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]), [['Canecas', SF + '/sul/canecas'], ['Ecobags', SF + '/sul/ecobags']]);
  assert.equal(panel.querySelector('a').getAttribute('data-origens-nav'), 'link', 'our link: the cart travels with it');
  assert.equal(panel.hidden, true);
  click(t, dd(t, 'artigos').querySelector('button')); assert.equal(panel.hidden, false); assert.equal(ddOpen(t, 'regioes'), false, 'one dropdown open at a time');
  // Compact: the Menu ▾ gets an "Artigos" heading between Categorias and the bar's links.
  const compact = t.q('[data-origens-nav="desktop"] .o-nav-compact [data-dd="menu"] .o-dd-panel');
  assert.deepEqual(texts(compact.querySelectorAll('.o-dd-h')), ['Estados', 'Categorias', 'Artigos']);
  assert.ok(compact.querySelector('a[href="' + SF + '/sul/ecobags"]'));
});

test('site header on the phone: the "Artigos" block stays in view under its title (Canecas, Ecobags), between Categorias and Estados, like the site menu', async () => {
  const t = setup({ config: WITH_ARTICLES }); await tick(300);
  const menu = t.q('[data-origens-nav="menu"]');
  assert.deepEqual([...menu.children].map((n) => (n.matches('.o-acc') ? 'acc:' + n.querySelector('button').textContent.trim() : n.tagName.toLowerCase() + ':' + n.textContent)), ['a:Encontre aqui a sua cidade', 'p:Comprar', 'a:Personalize', 'acc:Categorias', 'p:Artigos', 'a:Canecas', 'a:Ecobags', 'acc:Estados do Sul']);
  assert.equal(menu.querySelector('a[href="' + SF + '/sul/canecas"]').getAttribute('data-origens-nav'), 'link');
});

test('site header: an invalid "site" (a link off the storefront) is ignored and the top/more layout stays; the rest of the payload still mounts', async () => {
  const bad = { ...CONFIG, site: { ...SITE, bar: [{ label: 'Fora', url: 'https://evil.example/x' }] } };
  const t = setup({ config: bad }); await tick(300);
  assert.ok(t.q('[data-origens-nav="desktop"]'));
  assert.ok(t.all('[data-origens-nav="desktop"] a').some((a) => a.textContent === 'Cidades'), 'the old layout');
  assert.equal(t.all('a').some((a) => a.textContent === 'Fora'), false);
});

test('search suggestions: the storefront\'s own groups while typing (one request after the pause), site rows through the cart bridge, INK and Uma Penca rows as plain links, "Ver todos os produtos"', async () => {
  const t = setup({ config: WITH_SITE, fetchImpl: withBusca(BUSCA) }); await tick(300);
  click(t, desktopLupa(t)); type(t, 'Pel'); await tick(400);
  const busca = t.fetches.filter((f) => f.url.includes('/__origens/busca'));
  assert.equal(busca.length, 1); assert.equal(busca[0].url, '/__origens/busca?origens_r=sul&q=Pel');
  const input = t.q('#o-nav-q');
  assert.equal(input.getAttribute('role'), 'combobox'); assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(texts(t.all('#o-nav-list .o-sr-h')), ['Cidades e localidades', 'Estampas', 'Em outras regiões']);
  const rows = t.all('#o-nav-list [role="option"]');
  assert.deepEqual(rows.map((a) => [a.querySelector('.o-sr-t').textContent, a.getAttribute('href'), a.getAttribute('data-origens-nav')]), [
    ['Pelotas', SF + '/sul/rs/pelotas', 'link'],
    ['Pelotas · Território', 'https://www.usesul.com.br/usesul/product/pelotas-territorio', null],
    ['Pelotas · Caneca', 'https://artigos.useorigens.com.br/caneca/la-de-pelotas-rs-446524.html', null],
    ['Pelotas do Norte', SF + '/norte/pa/x', 'link']
  ]);
  assert.equal(rows[1].querySelector('img').getAttribute('src'), IMG);
  assert.equal(rows[3].querySelector('.o-sr-s').textContent, 'Pará · Norte', 'another region says which');
  const all = t.q('.o-sr-foot a');
  assert.equal(all.textContent, 'Ver todos os produtos para “Pel” →'); assert.equal(all.getAttribute('href'), SF + '/sul/busca?q=Pel');
});

test('search suggestions: like the storefront, the first row is marked and Enter opens it; the arrows walk the rows; with no suggestion Enter goes to the results page', async () => {
  const t = setup({ config: WITH_SITE, fetchImpl: withBusca(BUSCA) }); await tick(300);
  click(t, desktopLupa(t)); type(t, 'Pel'); await tick(400);
  const input = t.q('#o-nav-q');
  let rows = t.all('#o-nav-list [role="option"]');
  assert.equal(rows[0].getAttribute('aria-selected'), 'true'); assert.equal(input.getAttribute('aria-activedescendant'), rows[0].id);
  enter(t); await tick(80);
  assert.deepEqual(t.navigations, [SF + '/sul/rs/pelotas']);
  type(t, 'Pelo'); await tick(400);
  key(t, input, 'ArrowDown');
  rows = t.all('#o-nav-list [role="option"]');
  assert.equal(rows[1].getAttribute('aria-selected'), 'true');
  enter(t); await tick(80);
  assert.equal(t.navigations[1], 'https://www.usesul.com.br/usesul/product/pelotas-territorio');
  const none = setup({ config: WITH_SITE, fetchImpl: withBusca({ v: 1, groups: [], others: [] }) }); await tick(300);
  click(none, desktopLupa(none)); type(none, 'Pelo'); await tick(400);
  enter(none); await tick(80);
  assert.deepEqual(none.navigations, [SF + '/sul/busca?q=Pelo']);
});

test('site header: "Sua cidade" with a cart in the INK goes to the storefront with the cart token AND the #sua-cidade mark (the journey still opens there)', async () => {
  const t = setup({ features: WITH_MIRROR, cart: cartHtml, config: WITH_SITE }); await tick(300);
  click(t, t.q('[data-origens-nav="desktop"] .o-nav-full > a')); await tick(400);
  assert.equal(t.posts().length, 1);
  const out = new URL(t.navs.at(-1));
  assert.equal(out.origin + out.pathname, SF + '/sul'); assert.equal(out.searchParams.get('cart_ref'), REF); assert.equal(out.hash, '#sua-cidade');
});

test('search suggestions: nothing found says so; a failing or malformed answer leaves only the field and "Ver todos"; a stale answer never replaces the current one', async () => {
  const empty = setup({ config: WITH_SITE, fetchImpl: withBusca({ v: 1, groups: [], others: [] }) }); await tick(300);
  click(empty, desktopLupa(empty)); type(empty, 'zzz'); await tick(400);
  assert.equal(empty.all('#o-nav-list [role="option"]').length, 0);
  assert.match(empty.q('.o-sr-foot').textContent, /Não encontramos nada com esse nome\./);
  for (const fetchImpl of [withBusca({ error: 'unavailable' }, 503), withBusca({ v: 1, groups: [{ group: 'places', items: [{ title: 'x', href: 'javascript:alert(1)', dest: 'site' }] }] })]) {
    const t = setup({ config: WITH_SITE, fetchImpl }); await tick(300);
    click(t, desktopLupa(t)); type(t, 'Pel'); await tick(400);
    assert.equal(t.all('#o-nav-list [role="option"]').length, 0);
    assert.equal(t.q('.o-sr-foot a').getAttribute('href'), SF + '/sul/busca?q=Pel');
  }
  // The answer for "Pe" arrives after "Pel" was typed: it is dropped.
  let release;
  const slow = setup({ config: WITH_SITE, fetchImpl: withBusca((url) => (url.endsWith('q=Pe') ? new Promise((r) => { release = () => r(json(BUSCA)); }) : json({ v: 1, groups: [], others: [] }))) }); await tick(300);
  click(slow, desktopLupa(slow)); type(slow, 'Pe'); await tick(250); type(slow, 'Pel'); await tick(400);
  release(); await tick(100);
  assert.equal(slow.all('#o-nav-list [role="option"]').length, 0);
});

test('phone: the search is a FIELD open in the top bar, like the storefront — [menu] [field] [brand tag] [cart]; a tap opens the search panel with the real field focused (it never closes it)', async () => {
  const t = setup({ config: WITH_SITE }); await tick(300);
  const top = t.q('.navbar__top');
  const field = top.querySelector('.o-nav-field');
  assert.ok(field); assert.equal(top.querySelectorAll('.o-nav-lupa').length, 0, 'no lupa on the phone any more');
  assert.equal(field.getAttribute('aria-label'), 'Busque por lugar, tema ou coleção');
  assert.equal(field.parentElement, top, 'the field sits in the bar itself, where the native logo was (it can grow)');
  assert.equal(top.querySelector('.o-nav-tag').nextElementSibling, top.querySelector('button[aria-label="Pesquisar"]'), 'the tag in the right group, before the cart');
  assert.equal(top.querySelector('.o-nav-tag').getAttribute('href'), 'https://useorigens.com.br/sul');
  const order = [...top.querySelectorAll('.o-nav-field, .o-nav-tag, [href*="cart"], button[aria-label="Pesquisar"], #menu-hamburger')].map((n) => n.className.includes('o-nav-field') ? 'field' : n.className.includes('o-nav-tag') ? 'tag' : n.id === 'menu-hamburger' ? 'menu' : n.getAttribute('aria-label') === 'Pesquisar' ? 'native-search' : 'cart');
  assert.ok(order.indexOf('menu') < order.indexOf('field') && order.indexOf('field') < order.indexOf('tag'), order.join(','));
  // No matchMedia (no screen): the still text, no clock.
  assert.equal(field.querySelector('.o-nav-hint').textContent, 'Busque por lugar, tema ou coleção');
  click(t, field); click(t, field);
  assert.equal(t.q('#o-nav-search').hidden, false); assert.equal(t.doc.activeElement, t.q('#o-nav-q')); assert.equal(field.getAttribute('aria-expanded'), 'true');
  const css = t.q('style[data-origens-nav]').textContent;
  assert.match(css, /@media \(max-width:359px\)\{\.navbar__top \.o-nav-tag\{display:none!important\}/, 'below 360 px the tag steps out for the field');
  assert.ok(css.includes('.navbar__top .o-nav-tag .o-nav-word{display:none!important}'), 'only the tag next to the field: the theme\'s wordmark stays out');
});

test('phone: the field "types" what the search finds, with the storefront\'s words and rhythm (typed, held, erased, next word); it stops when the page goes', async () => {
  const t = setup({ config: WITH_SITE });
  t.w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  await tick(300);
  const hint = () => t.q('.navbar__top .o-nav-hint').textContent;
  assert.equal(hint(), 'Busque por lugar', 'starts with the first word whole');
  assert.ok(t.q('.navbar__top .o-nav-caret'));
  await tick(1800 + 45 * 5 + 300 + 85 * 2 + 150); // held, "lugar" erased, gap, "te" typed
  assert.match(hint(), /^Busque por te/);
  t.w.close();
});

// ── "Produtos" no celular (site.mega): em camadas, dentro da seção do menu lateral nativo ────────────────────────────────────────────────────────
const PICT = (n) => 'https://www.useorigens.com.br/_next/image?url=' + encodeURIComponent('https://gcp-images.majestic.ink.rsvcloud.com/images/product_v2/main_image/' + n + '.jpg') + '&w=256&q=70';
const MEGA = {
  label: 'Produtos',
  categories: [
    { id: 'seu-lugar', kind: 'places', label: 'Seu Lugar', url: SF + '/sul/colecoes/seu-lugar', detail: 'Todas as cidades do Sul', subcategories: [], thumbs: [{ name: 'Curitiba · PR', url: SF + '/sul/pr/curitiba', image: PICT('a') }],
      places: [
        { uf: 'PR', label: 'Paraná', url: SF + '/sul/pr', detail: '399 cidades', cities: [{ label: 'Curitiba', url: SF + '/sul/pr/curitiba' }, { label: 'Londrina', url: SF + '/sul/pr/londrina' }] },
        { uf: 'RS', label: 'Rio Grande do Sul', url: SF + '/sul/rs', detail: '497 cidades', cities: [{ label: 'Porto Alegre', url: SF + '/sul/rs/porto-alegre' }] }
      ] },
    { id: 'fala-daqui', kind: 'collection', label: 'Fala Daqui', url: SF + '/sul/colecoes/fala-daqui', detail: 'Frases & Expressões', places: [], subcategories: [{ label: 'Dizeres', url: SF + '/sul/colecoes/dizeres', detail: 'Frases' }],
      thumbs: [{ name: 'Produto bom', url: HOST + PATH, image: PICT('b') }] },
    { id: 'mais-colecoes', kind: 'collection', label: 'Mais coleções', url: null, detail: undefined, places: [], subcategories: [{ label: 'Pré-treino', url: SF + '/sul/colecoes/pre-treino' }], thumbs: [] }
  ],
  strip: [{ label: 'Natal', url: SF + '/sul/colecoes/natal' }, { label: 'Kids', url: SF + '/sul/colecoes/kids' }],
  extra: [{ label: 'Personalize', url: SF + '/sul/personalizar' }]
};
const WITH_MEGA = { ...CONFIG, site: { ...SITE, blocks: [SITE.blocks[0], SITE.blocks[1], ARTICLES, SITE.blocks[2]], mega: MEGA } };
const menuList = (t) => t.q('#navbar-list-mobile');
const rowOf = (t, id) => t.q('[data-origens-nav="menu"] .o-prod-row[data-category="' + id + '"]');

test('site header on the phone with "Produtos": it takes the place of "Comprar", "Categorias" and "Estados"; the CTA, "Artigos" and the rest of the native menu stay', async () => {
  const t = setup({ config: WITH_MEGA }); await tick(300);
  const menu = t.q('[data-origens-nav="menu"]');
  assert.deepEqual([...menu.children].map((n) => (n.matches('.o-prod') ? 'produtos' : n.matches('.o-prod-screen') ? 'tela' : n.matches('.o-acc') ? 'acc:' + n.querySelector('button').textContent.trim() : n.tagName.toLowerCase() + ':' + n.textContent)), ['a:Encontre aqui a sua cidade', 'produtos', 'tela', 'p:Artigos', 'a:Canecas', 'a:Ecobags']);
  const root = menu.querySelector('.o-prod');
  assert.equal(root.querySelector('.o-nav-title').textContent, 'Produtos');
  assert.deepEqual([...root.querySelectorAll('.o-prod-row')].map((r) => [r.querySelector('.o-prod-name').textContent, r.querySelector('.o-prod-detail') ? r.querySelector('.o-prod-detail').textContent : null]), [['Seu Lugar', 'Todas as cidades do Sul'], ['Fala Daqui', 'Frases & Expressões'], ['Mais coleções', null]]);
  assert.deepEqual([...root.querySelectorAll('a.o-prod-link')].map((a) => [a.querySelector('.o-prod-name').textContent, a.getAttribute('href')]), [['Personalize', SF + '/sul/personalizar']], 'the page that is not a category is a row of Produtos');
  assert.deepEqual([...root.querySelectorAll('a.o-prod-chip')].map((a) => a.textContent), ['Natal', 'Kids']);
  assert.equal(menu.querySelector('.o-prod-screen').hidden, true);
  assert.equal(t.all('[data-origens-nav="menu"] .o-acc').length, 0, 'no accordion of Categorias or Estados');
  assert.ok(!menu.textContent.includes('Comprar'));
  assert.equal(menuList(t).hasAttribute('data-origens-drill'), false);
});

// ── "Artigos" dentro de Produtos: o grupo traz Canecas e Ecobags, o bloco solto do celular sai ───────────────────────────────────────────────────
const GROUP = (items) => ({ id: 'artigos-uma-penca', kind: 'collection', label: 'Artigos', url: null, detail: 'Compra à parte, pela Uma Penca', places: [], thumbs: [], subcategories: items.map((i) => ({ label: i.label, url: i.url, detail: i.label + ' com as nossas estampas' })) });
const withGroup = (items, blocks = [SITE.blocks[0], SITE.blocks[1], ARTICLES, SITE.blocks[2]]) => ({ ...CONFIG, site: { ...SITE, blocks, mega: { ...MEGA, categories: [...MEGA.categories.slice(0, 2), GROUP(items), MEGA.categories[2]] } } });
const titles = (t) => [...t.q('[data-origens-nav="menu"]').querySelectorAll('.o-nav-title')].map((n) => n.textContent);

test('Artigos inside Produtos on the phone: when the menu carries EVERY link of the "Artigos" block, the block is gone (Canecas and Ecobags are a row of Produtos with their own screen)', async () => {
  const t = setup({ config: withGroup(ARTICLES.items) }); await tick(300);
  assert.ok(!titles(t).includes('Artigos'), 'no block of its own: it would say it twice');
  assert.equal(titles(t).filter((x) => x === 'Produtos').length, 1);
  const menu = t.q('[data-origens-nav="menu"]');
  assert.deepEqual([...menu.querySelectorAll('.o-prod .o-prod-row')].map((r) => r.querySelector('.o-prod-name').textContent), ['Seu Lugar', 'Fala Daqui', 'Artigos', 'Mais coleções']);
  click(t, rowOf(t, 'artigos-uma-penca'));
  const screen = menu.querySelector('.o-prod-screen');
  assert.equal(screen.querySelector('.o-prod-h').textContent, 'Artigos');
  assert.equal(screen.querySelector('a.o-prod-all'), null, 'a group with no page of its own has no "Ver tudo"');
  assert.deepEqual([...screen.querySelectorAll('.o-prod-box a')].map((a) => [a.getAttribute('href'), a.getAttribute('data-origens-nav')]), [[SF + '/sul/canecas', 'link'], [SF + '/sul/ecobags', 'link']], 'both kinds, and storefront links carry the cart');
});

test('Artigos inside Produtos on the phone: a menu that carries only SOME of the block\'s links (or none: a site that predates the group) keeps the block, so no link is lost', async () => {
  const partial = setup({ config: withGroup([ARTICLES.items[0]]) }); await tick(300);
  assert.ok(titles(partial).includes('Artigos'), 'Ecobags would be lost');
  const none = setup({ config: WITH_MEGA }); await tick(300);
  assert.ok(titles(none).includes('Artigos'));
  // No articles block at all (the site hid it): nothing to skip, and the group in the menu is whatever the site sent.
  const hidden = setup({ config: withGroup(ARTICLES.items, [SITE.blocks[0], SITE.blocks[1], SITE.blocks[2]]) }); await tick(300);
  assert.ok(!titles(hidden).includes('Artigos'));
});

// ── "Produtos" no desktop (site.mega): o menu grande, como no site ────────────────────────────────────────────────────────────────────────────
const cards = (n, ranked) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: 'Produto ' + (i + 1), url: HOST + '/usesul/product/produto-' + (i + 1), image: PICT('p' + i), price: 'R$ 109,90', listPrice: i === 0 ? 'R$ 129,90' : '' }));
const DESK_MEGA = {
  label: 'Produtos',
  categories: [
    { id: 'seu-lugar', kind: 'places', label: 'Seu Lugar', url: SF + '/sul/colecoes/seu-lugar', detail: 'Todas as cidades do Sul', subcategories: [], thumbs: Array.from({ length: 8 }, (_, i) => ({ name: 'Cidade ' + i, url: SF + '/sul/pr/cidade-' + i, image: PICT('c' + i) })),
      places: [
        { uf: 'PR', label: 'Paraná', url: SF + '/sul/pr', detail: '399 cidades', cities: [{ label: 'Curitiba', url: SF + '/sul/pr/curitiba' }, { label: 'Londrina', url: SF + '/sul/pr/londrina' }] },
        { uf: 'RS', label: 'Rio Grande do Sul', url: SF + '/sul/rs', detail: '497 cidades', cities: [{ label: 'Porto Alegre', url: SF + '/sul/rs/porto-alegre' }] }
      ] },
    { id: 'do-nosso-jeito', kind: 'collection', label: 'Do Nosso Jeito', url: SF + '/sul/colecoes/do-nosso-jeito', detail: 'Releituras regionais', places: [], subcategories: [], thumbs: [{ name: 'Produto bom', url: HOST + PATH, image: PICT('b') }, { name: 'Outro', url: HOST + '/usesul/product/outro', image: PICT('o') }], best: cards(6), bestRanked: true },
    { id: 'fala-daqui', kind: 'collection', label: 'Fala Daqui', url: SF + '/sul/colecoes/fala-daqui', detail: 'Frases & Expressões', places: [], subcategories: [{ label: 'Dizeres', url: SF + '/sul/colecoes/dizeres', detail: 'Frases' }, { label: 'Fala de Onde', url: SF + '/sul/colecoes/fala-de-onde' }], thumbs: [] },
    { id: 'sem-nada', kind: 'collection', label: 'Sem Nada', url: SF + '/sul/colecoes/sem-nada', places: [], subcategories: [], thumbs: [] },
    { ...GROUP(ARTICLES.items), thumbs: [{ name: 'Caneca Lá de Bagé', url: SF + '/sul/canecas', image: PICT('k') }] },
    { id: 'mais-colecoes', kind: 'collection', label: 'Mais coleções', url: null, places: [], subcategories: [{ label: 'Pré-treino', url: SF + '/sul/colecoes/pre-treino' }], thumbs: [] }
  ],
  strip: [{ label: 'Natal', url: SF + '/sul/colecoes/natal' }, { label: 'Kids', url: SF + '/sul/colecoes/kids' }],
  extra: []
};
const DESK = (mega = DESK_MEGA, blocks = [SITE.blocks[0], SITE.blocks[1], ARTICLES, SITE.blocks[2]]) => ({ ...CONFIG, site: { ...SITE, blocks, mega } });
const megaPanel = (t) => dd(t, 'produtos').querySelector('.o-dd-panel');
const openMega = (t) => { click(t, dd(t, 'produtos').querySelector('button')); return megaPanel(t); };
const megaItem = (t, id) => [...megaPanel(t).querySelectorAll('.o-mega-rail li')][DESK_MEGA.categories.findIndex((c) => c.id === id)].firstElementChild;
const megaView = (t, id) => megaPanel(t).querySelectorAll('.o-mega-view')[DESK_MEGA.categories.findIndex((c) => c.id === id)];
const hover = (t, el) => el.dispatchEvent(new t.w.MouseEvent('mouseenter', { bubbles: false }));

test('site header on the desktop with "Produtos": it takes the place of Estados, Categorias and Artigos (their links are inside it); the journey and the bar stay; the compact Menu keeps everything', async () => {
  const t = setup({ config: DESK() }); await tick(300);
  const full = t.q('[data-origens-nav="desktop"] .o-nav-full');
  assert.deepEqual([...full.children].map((n) => (n.matches('a') ? 'a:' + n.textContent : 'dd:' + n.querySelector('button').textContent.trim())), ['a:Sua cidade', 'dd:Produtos', 'a:Canecas', 'a:Natal']);
  const compact = t.q('[data-origens-nav="desktop"] .o-nav-compact [data-dd="menu"] .o-dd-panel');
  assert.deepEqual(texts(compact.querySelectorAll('.o-dd-h')), ['Estados', 'Categorias', 'Artigos'], 'the narrow-desktop menu is the one it always was');
});

test('Produtos on the desktop: a menu that does NOT carry every link of the "Artigos" block keeps the dropdown (nothing is lost), and a site without mega is the old desktop', async () => {
  const partial = setup({ config: DESK({ ...DESK_MEGA, categories: DESK_MEGA.categories.map((c) => (c.id === 'artigos-uma-penca' ? GROUP([ARTICLES.items[0]]) : c)) }) }); await tick(300);
  assert.ok(dd(partial, 'produtos') && dd(partial, 'artigos'), 'Produtos AND Artigos: Ecobags would be lost');
  const without = setup({ config: WITH_ARTICLES }); await tick(300);
  assert.equal(dd(without, 'produtos'), null);
  assert.deepEqual([...without.q('[data-origens-nav="desktop"] .o-nav-full').children].map((n) => (n.matches('a') ? 'a:' + n.textContent : 'dd:' + n.querySelector('button').textContent.trim())).slice(0, 4), ['a:Sua cidade', 'dd:Estados', 'dd:Categorias', 'dd:Artigos']);
});

test('Produtos on the desktop: the panel is built on the FIRST opening (never at load), with one row per category, the first active, and photos only for the active one', async () => {
  const t = setup({ config: DESK() }); await tick(300);
  const panel = megaPanel(t);
  assert.equal(panel.hidden, true); assert.equal(panel.firstChild, null, 'nothing built until it is opened');
  openMega(t);
  assert.equal(panel.hidden, false); assert.ok(panel.classList.contains('o-dd-mega'));
  assert.deepEqual([...panel.querySelectorAll('.o-mega-rail .o-mega-name')].map((n) => n.textContent), ['Seu Lugar', 'Do Nosso Jeito', 'Fala Daqui', 'Sem Nada', 'Artigos', 'Mais coleções']);
  assert.deepEqual([...panel.querySelectorAll('.o-mega-rail .o-mega-detail')].map((n) => n.textContent), ['Todas as cidades do Sul', 'Releituras regionais', 'Frases & Expressões', 'Compra à parte, pela Uma Penca']);
  assert.deepEqual([...panel.querySelectorAll('.o-mega-view')].map((v) => [v.getAttribute('data-on'), v.hasAttribute('inert')]), [['1', false], ['0', true], ['0', true], ['0', true], ['0', true], ['0', true]]);
  assert.equal(megaItem(t, 'seu-lugar').getAttribute('aria-current'), 'true');
  assert.equal(panel.querySelectorAll('.o-mega-view img[src]').length, 0, 'Seu Lugar has no photos of its own in the panel');
  assert.ok(panel.querySelectorAll('.o-mega-view img[data-src]').length === 6, 'the best sellers of the hidden category wait without a src (they would be downloaded behind the panel)');
  click(t, dd(t, 'produtos').querySelector('button')); click(t, dd(t, 'produtos').querySelector('button'));
  assert.equal(panel.querySelectorAll('.o-mega-grid').length, 1, 'opening again does not build again');
});

test('Produtos on the desktop: pointing at or focusing a category shows its panel (the others become inert), loads only ITS photos and swaps the strip; a group with no page is a button', async () => {
  const t = setup({ config: DESK() }); await tick(300);
  const panel = openMega(t);
  const jeito = megaItem(t, 'do-nosso-jeito');
  assert.equal(jeito.tagName, 'A'); assert.equal(jeito.getAttribute('href'), SF + '/sul/colecoes/do-nosso-jeito'); assert.equal(jeito.getAttribute('data-origens-nav'), 'link');
  hover(t, jeito);
  assert.equal(megaView(t, 'do-nosso-jeito').getAttribute('data-on'), '1'); assert.equal(megaView(t, 'do-nosso-jeito').hasAttribute('inert'), false);
  assert.equal(megaView(t, 'seu-lugar').hasAttribute('inert'), true);
  assert.equal(jeito.getAttribute('aria-current'), 'true'); assert.equal(megaItem(t, 'seu-lugar').hasAttribute('aria-current'), false);
  assert.equal(megaView(t, 'do-nosso-jeito').querySelectorAll('img[src]').length, 6); assert.equal(panel.querySelectorAll('img[data-src]').length, 0);
  assert.deepEqual([...panel.querySelectorAll('.o-mega-thumbs img')].map((i) => i.getAttribute('alt')), ['Produto bom', 'Outro'], 'two pictures: a still row, no turning, no copies');
  assert.equal(panel.querySelectorAll('.o-mega-track.o-turns').length, 0);
  // Focus does the same (keyboard), and a group with no page of its own is a button that activates on click.
  megaItem(t, 'fala-daqui').focus();
  assert.equal(megaView(t, 'fala-daqui').getAttribute('data-on'), '1');
  const more = megaItem(t, 'mais-colecoes');
  assert.equal(more.tagName, 'BUTTON');
  click(t, more);
  assert.equal(megaView(t, 'mais-colecoes').getAttribute('data-on'), '1'); assert.equal(megaView(t, 'mais-colecoes').querySelector('.o-mega-all'), null, 'no "Ver tudo" for a group with no page');
  assert.equal(ddOpen(t, 'produtos'), true, 'choosing the button does not close the menu');
});

test('Produtos on the desktop: what each panel shows: states with their cities, the collections inside, the best sellers with price (old price struck), or the way to the whole category', async () => {
  const t = setup({ config: DESK() }); await tick(300);
  const panel = openMega(t);
  const places = megaView(t, 'seu-lugar');
  assert.equal(places.querySelector('.o-mega-h').textContent, 'Seu Lugar'); assert.equal(places.querySelector('a.o-mega-all').getAttribute('href'), SF + '/sul/colecoes/seu-lugar');
  assert.deepEqual([...places.querySelectorAll('.o-mega-places > section')].map((x) => [x.querySelector('.o-mega-uf').textContent, x.querySelector('.o-mega-name').textContent, x.querySelector('.o-mega-detail').textContent, texts(x.querySelectorAll('a.o-mega-city')), x.querySelector('a.o-mega-all-of').textContent]), [
    ['PR', 'Paraná', '399 cidades', ['Curitiba', 'Londrina'], 'Todas de Paraná'], ['RS', 'Rio Grande do Sul', '497 cidades', ['Porto Alegre'], 'Todas de Rio Grande do Sul']]);
  assert.equal(places.querySelector('a.o-mega-find-link').getAttribute('href'), SF + '/sul#sua-cidade'); assert.equal(places.querySelector('a.o-mega-find-link').textContent, 'Não achou? Busque a sua cidade');
  assert.deepEqual([...megaView(t, 'fala-daqui').querySelectorAll('a.o-mega-sub-card')].map((a) => [a.getAttribute('href'), texts(a.querySelectorAll('span'))]), [[SF + '/sul/colecoes/dizeres', ['Dizeres', 'Frases']], [SF + '/sul/colecoes/fala-de-onde', ['Fala de Onde']]]);
  const best = megaView(t, 'do-nosso-jeito');
  assert.equal(best.querySelector('.o-mega-best').getAttribute('aria-label'), 'Mais vendidos');
  const first = best.querySelector('a.o-mega-card');
  assert.equal(first.getAttribute('href'), HOST + '/usesul/product/produto-1'); assert.equal(first.hasAttribute('data-origens-nav'), false, 'a product of the INK is not a storefront exit');
  assert.equal(first.querySelector('.o-mega-card-name').textContent, 'Produto 1');
  assert.equal(first.querySelector('.o-mega-price').firstChild.textContent, 'R$ 109,90'); assert.equal(first.querySelector('s.o-mega-was').textContent, 'R$ 129,90');
  assert.equal(best.querySelectorAll('a.o-mega-card').length, 6); assert.equal(best.querySelectorAll('li.o-mega-more').length, 2, 'the cards beyond the fourth step aside on a short screen');
  assert.equal(best.querySelectorAll('a.o-mega-card')[1].querySelector('s'), null, 'no old price when there is none');
  const unranked = setup({ config: DESK({ ...DESK_MEGA, categories: DESK_MEGA.categories.map((c) => (c.id === 'do-nosso-jeito' ? { ...c, bestRanked: false } : c)) }) }); await tick(300);
  openMega(unranked);
  assert.equal(megaView(unranked, 'do-nosso-jeito').querySelector('.o-mega-best').getAttribute('aria-label'), 'Em destaque', 'no sales known: never "Mais vendidos"');
  const empty = megaView(t, 'sem-nada');
  assert.equal(empty.querySelector('.o-mega-empty').textContent, 'Todas as estampas de Sem Nada numa página só. Ver tudo'); assert.equal(empty.querySelector('a.o-mega-inline').getAttribute('href'), SF + '/sul/colecoes/sem-nada');
  const group = megaView(t, 'artigos-uma-penca');
  assert.deepEqual([...group.querySelectorAll('a.o-mega-sub-card')].map((a) => [a.getAttribute('href'), a.querySelector('.o-mega-name').textContent]), [[SF + '/sul/canecas', 'Canecas'], [SF + '/sul/ecobags', 'Ecobags']]);
  assert.deepEqual([...panel.querySelectorAll('.o-mega-strip a')].map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('data-origens-nav')]), [['Natal', SF + '/sul/colecoes/natal', 'link'], ['Kids', SF + '/sul/colecoes/kids', 'link']]);
});

test('Produtos on the desktop: the strip of pictures turns (two rows, the second hidden from the keyboard and the readers, each picture repeated enough to cover the width) when there are enough; EVERY link to the storefront is ours', async () => {
  const t = setup({ config: DESK() }); await tick(300);
  const panel = openMega(t);
  const track = panel.querySelector('.o-mega-thumbs .o-mega-track');
  assert.ok(track.classList.contains('o-turns')); assert.match(track.style.getPropertyValue('--o-mega-turn'), /^[0-9]+s$/);
  const rows = track.querySelectorAll('.o-mega-row');
  assert.equal(rows.length, 2); assert.equal(rows[1].getAttribute('aria-hidden'), 'true');
  assert.equal(rows[0].querySelectorAll('li').length, 16, '8 pictures twice: ' + Math.ceil(1300 / (8 * 92)) + ' repeats to cover the 1300 px');
  assert.deepEqual([...rows[0].querySelectorAll('a')].map((a) => a.hasAttribute('tabindex')).filter(Boolean).length, 8, 'the repeats of the first row are out of the tab order');
  assert.ok([...rows[1].querySelectorAll('a')].every((a) => a.getAttribute('tabindex') === '-1'));
  assert.ok([...rows[0].querySelectorAll('img')].slice(0, 8).every((i) => i.getAttribute('alt') && i.getAttribute('src')), 'the first picture of each is described and loaded; the repeats are not described');
  assert.ok([...rows[0].querySelectorAll('li.o-mega-copy img')].every((i) => i.getAttribute('alt') === ''));
  const mine = [...panel.querySelectorAll('a')].filter((a) => a.getAttribute('href').startsWith(SF));
  assert.ok(mine.length > 20);
  assert.ok(mine.every((a) => a.getAttribute('data-origens-nav') === 'link'), 'without the mark the cart link is lost on the way out');
});

test('Produtos on the desktop: the keyboard (ArrowDown opens and goes through what the person sees, never into a hidden panel; Escape closes and returns to the button) and a link closes the menu', async () => {
  const t = setup({ config: DESK() }); await tick(300);
  const button = dd(t, 'produtos').querySelector('button');
  key(t, button, 'ArrowDown');
  const panel = megaPanel(t);
  assert.equal(panel.hidden, false);
  assert.equal(t.doc.activeElement, megaItem(t, 'seu-lugar'), 'the first item is the first category');
  // Down and up walk the list of categories (each shows its panel as it is reached); right enters the panel of the active one, left goes back to the category.
  const walked = [];
  for (let i = 0; i < 8; i++) { key(t, panel, 'ArrowDown'); walked.push(t.doc.activeElement); }
  assert.ok(walked.slice(0, 5).every((at) => at.matches('.o-mega-item')), 'the first steps are the categories');
  assert.equal(megaView(t, 'artigos-uma-penca').getAttribute('data-on') === '1' || walked.some((at) => at === megaItem(t, 'artigos-uma-penca')), true);
  const home = megaItem(t, 'seu-lugar'); home.focus();
  assert.equal(megaView(t, 'seu-lugar').getAttribute('data-on'), '1');
  key(t, home, 'ArrowRight');
  assert.ok(megaView(t, 'seu-lugar').contains(t.doc.activeElement), 'right enters the panel of the active category');
  const inside = [];
  for (let i = 0; i < 12; i++) { key(t, panel, 'ArrowDown'); const at = t.doc.activeElement; inside.push(at); assert.equal(at.closest('[inert]'), null, 'never inside a hidden panel'); assert.notEqual(at.getAttribute('tabindex'), '-1'); }
  assert.ok(inside.some((at) => at.matches('.o-mega-city')), 'it walks what is in the open panel');
  key(t, t.doc.activeElement, 'ArrowLeft');
  assert.equal(t.doc.activeElement, megaItem(t, 'seu-lugar'), 'left goes back to the category');
  key(t, panel, 'Escape');
  assert.equal(panel.hidden, true); assert.equal(t.doc.activeElement, button);
  openMega(t);
  const link = megaView(t, 'seu-lugar').querySelector('a.o-mega-city');
  click(t, link);
  assert.equal(megaPanel(t).hidden, true, 'a link closes the menu');
});

test('Produtos: "best" is optional and never takes the menu down: a missing, broken or half-broken list leaves the categories as they are (a cache from before the field has none)', async () => {
  const withBest = (best) => ({ ...WITH_MEGA, site: { ...WITH_MEGA.site, mega: { ...MEGA, categories: MEGA.categories.map((c) => (c.id === 'fala-daqui' ? { ...c, best, bestRanked: true } : c)) } } });
  const card = { id: '1', name: 'Produto bom', url: HOST + PATH, image: PICT('b'), price: 'R$ 109,90', listPrice: 'R$ 129,90' };
  for (const best of [undefined, 'x', 7, { a: 1 }, [null, 1, 'x'], [card], [card, { ...card, id: 'a b' }, { ...card, image: 'https://evil.example/x.jpg' }, { ...card, url: 'https://evil.example/p' }]]) {
    const t = setup({ config: withBest(best) }); await tick(300);
    assert.deepEqual([...t.q('[data-origens-nav="menu"] .o-prod').querySelectorAll('.o-prod-row')].map((r) => r.querySelector('.o-prod-name').textContent), ['Seu Lugar', 'Fala Daqui', 'Mais coleções'], JSON.stringify(best));
  }
});

test('Produtos on the phone: touching a category opens its own screen (the native items and the CTA step aside), the way back returns to the same row, and the choice of state swaps the cities', async () => {
  const t = setup({ config: WITH_MEGA }); await tick(300);
  const menu = t.q('[data-origens-nav="menu"]'); const root = menu.querySelector('.o-prod'); const screen = menu.querySelector('.o-prod-screen');
  const row = rowOf(t, 'seu-lugar');
  click(t, row);
  assert.equal(root.hidden, true); assert.equal(screen.hidden, false);
  assert.equal(menu.querySelector('a.o-cta').hidden, true, 'the CTA steps aside while a category is open');
  assert.equal(menuList(t).hasAttribute('data-origens-drill'), true, 'the native items are hidden by this attribute (CSS) only while the screen is open');
  assert.equal(t.doc.activeElement, screen.querySelector('.o-prod-h'), 'the reading position goes to the name');
  assert.equal(screen.querySelector('.o-prod-h').textContent, 'Seu Lugar');
  assert.equal(screen.querySelector('a.o-prod-field').getAttribute('href'), SF + '/sul#sua-cidade');
  const states = [...screen.querySelectorAll('.o-prod-state')];
  assert.deepEqual(states.map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]), [['Paraná', 'true'], ['Rio Grande do Sul', 'false']]);
  const cities = () => [...screen.querySelectorAll('.o-prod-cities')].map((p) => [p.hidden, [...p.querySelectorAll('a .o-prod-name')].map((n) => n.textContent)]);
  assert.deepEqual(cities(), [[false, ['Curitiba', 'Londrina', 'Todas as cidades de Paraná']], [true, ['Porto Alegre', 'Todas as cidades de Rio Grande do Sul']]]);
  click(t, states[1]);
  assert.deepEqual(states.map((b) => b.getAttribute('aria-pressed')), ['false', 'true']);
  assert.deepEqual(cities().map((c) => c[0]), [true, false]);
  assert.equal(screen.querySelector('a.o-prod-all').getAttribute('href'), SF + '/sul/colecoes/seu-lugar', 'the way to the whole category is the last row for the cities');
  click(t, screen.querySelector('.o-prod-back'));
  assert.equal(root.hidden, false); assert.equal(screen.hidden, true); assert.equal(screen.children.length, 0);
  assert.equal(menu.querySelector('a.o-cta').hidden, false);
  assert.equal(menuList(t).hasAttribute('data-origens-drill'), false);
  assert.equal(t.doc.activeElement, row, 'back on the row it came from');
  // A category of collections: the way to its page first, then what is inside with what each one is.
  click(t, rowOf(t, 'fala-daqui'));
  assert.deepEqual([...screen.querySelectorAll('.o-prod-box > a')].map((a) => [a.getAttribute('href'), a.textContent.replace(/\s+/g, ' ').trim()]), [[SF + '/sul/colecoes/fala-daqui', 'Ver tudo de Fala Daqui'], [SF + '/sul/colecoes/dizeres', 'DizeresFrases']]);
  // A group with no page of its own has no "Ver tudo".
  click(t, screen.querySelector('.o-prod-back')); click(t, rowOf(t, 'mais-colecoes'));
  assert.equal(screen.querySelector('a.o-prod-all'), null);
});

test('Produtos on the phone: EVERY link to the storefront is ours (the cart goes along), a product of the INK is a plain link, and the pictures are the small ones from the storefront\'s optimizer', async () => {
  const t = setup({ config: WITH_MEGA }); await tick(300);
  const menu = t.q('[data-origens-nav="menu"]');
  for (const id of ['seu-lugar', 'fala-daqui', 'mais-colecoes']) { click(t, rowOf(t, id)); click(t, menu.querySelector('.o-prod-back')); }
  click(t, rowOf(t, 'fala-daqui'));
  const all = [...menu.querySelectorAll('.o-prod a'), ...menu.querySelectorAll('.o-prod-screen a')];
  const site = all.filter((a) => a.getAttribute('href').startsWith(SF));
  assert.ok(site.length >= 5);
  assert.ok(site.every((a) => a.getAttribute('data-origens-nav') === 'link'), 'every storefront link is ours: without the mark the cart link is lost on the way out');
  const pic = menu.querySelector('.o-prod-pic');
  assert.equal(pic.getAttribute('href'), HOST + PATH);
  assert.equal(pic.hasAttribute('data-origens-nav'), false, 'a product of the INK is not a storefront exit');
  const img = pic.querySelector('img');
  assert.equal(img.getAttribute('src'), PICT('b')); assert.equal(img.getAttribute('loading'), 'lazy'); assert.equal(img.getAttribute('alt'), 'Produto bom');
  assert.equal(t.navFetches().length, 1);
  // The carried cart: a storefront click goes through the mirror like the logo's.
  click(t, menu.querySelector('.o-prod a.o-prod-chip'));
});

test('Produtos on the phone: a malformed "mega" (or one with an address that is not the storefront\'s, or a picture that is not a small one) drops ITSELF; the site menu stays as it was', async () => {
  const bad = (change) => ({ ...WITH_MEGA, site: { ...WITH_MEGA.site, mega: change } });
  const raw = 'https://gcp-images.majestic.ink.rsvcloud.com/images/product_v2/main_image/c.jpg';
  const cases = [
    { ...MEGA, categories: 'x' }, { ...MEGA, label: '' }, { ...MEGA, categories: [] }, { ...MEGA, strip: [{ label: 'x', url: 'https://evil.example/x' }] },
    { ...MEGA, categories: [{ ...MEGA.categories[1], thumbs: [{ name: 'cru', url: HOST + PATH, image: raw }] }] },
    { ...MEGA, categories: [{ ...MEGA.categories[1], thumbs: [{ name: 'fora', url: 'https://evil.example/p', image: PICT('b') }] }] },
    { ...MEGA, categories: [{ ...MEGA.categories[1], url: 'https://evil.example/x' }] }, 'x'
  ];
  for (const mega of cases) {
    const t = setup({ config: bad(mega) }); await tick(300);
    const menu = t.q('[data-origens-nav="menu"]');
    assert.ok(menu, 'the site menu is still drawn');
    assert.equal(menu.querySelector('.o-prod'), null);
    assert.deepEqual([...menu.children].map((n) => (n.matches('.o-acc') ? 'acc:' + n.querySelector('button').textContent.trim() : n.tagName.toLowerCase() + ':' + n.textContent)).slice(0, 4), ['a:Encontre aqui a sua cidade', 'p:Comprar', 'a:Canecas', 'acc:Categorias']);
  }
});

test('the navbar cache carries the new contract version: a stored v4 payload (no "mega") is not read as the new one', async () => {
  const t = setup({ config: WITH_MEGA }); await tick(300);
  const keys = Array.from({ length: t.w.sessionStorage.length }, (_, i) => t.w.sessionStorage.key(i));
  assert.ok(keys.includes('origens:nav:v5')); assert.ok(!keys.includes('origens:nav:v4'));
  const old = setup({ config: WITH_MEGA, carry: { 'origens:nav:v4': JSON.stringify({ at: Date.now(), region: 'sul', data: { ...CONFIG, site: SITE } }) } }); await tick(300);
  assert.equal(old.navFetches().length, 1, 'the old cache is ignored and the payload is fetched again');
  assert.ok(old.q('[data-origens-nav="menu"] .o-prod'));
});
