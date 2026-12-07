import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildLoaderSource } from '../src/loader-source.js';
import { CLARITY_ID } from '../src/stores.js';

// Microsoft Clarity na INK (módulo clarity, jsdom): onde carrega, quando (aviso de cookies da INK), o que marca e como sai de cena (visita Turbo para fora do
// escopo = navegação completa). Nenhuma rede: só olhamos o que o módulo insere na página e o que enfileira.
const FIXTURE = readFileSync(new URL('./fixtures/product-page.html', import.meta.url), 'utf8');
const HOST = 'https://www.usesul.com.br';
const PRODUCT = '/usesul/product/serra-catarinense';
const OTHER_PRODUCT = '/usesul/product/bah-dizeres';
const FEATURES = ['header-nav', 'clarity'];
const NOTICE = '<div class="cookie-acceptance" data-controller="ink-store--cookie-acceptance" hidden><button id="accept">Aceitar cookies</button></div>';
const NO_FORM = FIXTURE.replace(/<form[^>]*id="form-product-[\s\S]*?<\/form>/, ''); // páginas de casca não têm o formulário de compra
const tick = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));

function setup({ path = PRODUCT, features = FEATURES, notice = false, html = FIXTURE, before = '' } = {}) {
  const navigations = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => { if (/navigation/i.test(String(e && e.message))) navigations.push(e.message); });
  const dom = new JSDOM(html.replace('</body>', (notice ? NOTICE : '') + '<script>/* a INK tem scripts */</script></body>'), { url: HOST + path, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const w = dom.window;
  w.HTMLElement.prototype.getClientRects = function () { return [{}]; };
  w.fetch = async () => new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  if (before) w.eval(before);
  w.eval(buildLoaderSource([], features, 'product-catalog'));
  const scripts = () => [...w.document.querySelectorAll('script[src]')].map((s) => s.src).filter((src) => src.includes('clarity.ms'));
  return { w, doc: w.document, scripts, navigations };
}
// A página nova do Turbo: troca a URL e avisa o loader com os mesmos eventos do Turbo.
const turboTo = async (t, path) => {
  t.w.history.pushState({}, '', path);
  for (const n of ['turbo:visit', 'turbo:before-render', 'turbo:render', 'turbo:load']) t.doc.dispatchEvent(new t.w.CustomEvent(n, { detail: { url: HOST + path } }));
  await tick(300);
};
const beforeVisit = (t, path) => {
  const event = new t.w.CustomEvent('turbo:before-visit', { cancelable: true, bubbles: true, detail: { url: HOST + path } });
  t.doc.dispatchEvent(event);
  return event.defaultPrevented;
};

test('sem a chave clarity o módulo nem entra no loader: nenhum script, nenhum window.clarity', async () => {
  const t = setup({ features: ['header-nav'] }); await tick();
  assert.equal(t.scripts().length, 0); assert.equal(typeof t.w.clarity, 'undefined');
  assert.ok(!buildLoaderSource([], ['header-nav'], 'product-catalog').includes("id: 'clarity'"));
  assert.ok(buildLoaderSource([], FEATURES, 'product-catalog').includes("id: 'clarity'"));
});

test('aviso de cookies da INK ainda no DOM (hidden ou visível): nada carrega; no instante em que o aviso some o Clarity carrega UMA vez, com o ID do projeto', async () => {
  const t = setup({ notice: true }); await tick(300);
  assert.equal(t.scripts().length, 0, 'a espera do aceite vale com o aviso escondido também (ele chega com hidden no HTML)');
  assert.equal(typeof t.w.clarity, 'undefined');
  t.doc.querySelector('.cookie-acceptance').remove(); // o controller da INK remove o aviso ao aceitar
  await tick(300);
  assert.deepEqual(t.scripts(), ['https://www.clarity.ms/tag/' + CLARITY_ID]);
  await turboTo(t, OTHER_PRODUCT); await turboTo(t, PRODUCT);
  assert.equal(t.scripts().length, 1, 'navegar e mutações do DOM não carregam de novo');
});

test('nenhuma tag personalizada é enviada (o window.clarity pode ser o da INK), e todo campo em que a pessoa foca fica mascarado', async () => {
  const t = setup(); await tick(300);
  assert.equal(typeof t.w.clarity, 'function'); assert.deepEqual([...(t.w.clarity.q || [])], [], 'nenhum clarity("set", ...) nosso');
  for (const tag of ['input', 'textarea', 'select']) {
    const field = t.doc.createElement(tag); t.doc.body.appendChild(field);
    field.dispatchEvent(new t.w.FocusEvent('focusin', { bubbles: true }));
    assert.equal(field.getAttribute('data-clarity-mask'), 'True', tag);
  }
  const div = t.doc.createElement('div'); t.doc.body.appendChild(div); div.dispatchEvent(new t.w.FocusEvent('focusin', { bubbles: true }));
  assert.equal(div.getAttribute('data-clarity-mask'), null, 'só campos de formulário');
});

test('casca de catálogo (home, listagem, coleção, sobre) recebe o Clarity; conta, pedidos, rastreio e trocas NUNCA', async () => {
  for (const path of ['/usesul', '/usesul/products', '/usesul/collections/parana', '/usesul/about']) {
    const t = setup({ path, html: NO_FORM }); await tick(300);
    assert.equal(t.scripts().length, 1, path);
  }
  for (const path of ['/usesul/orders', '/usesul/orders/0ac3-abc', '/usesul/orders/trackings', '/usesul/exchanges_and_returns', '/usesul/store_sessions/new', '/usesul/checkout/payment_methods']) {
    const t = setup({ path, html: NO_FORM }); await tick(300);
    assert.equal(t.scripts().length, 0, path); assert.equal(typeof t.w.clarity, 'undefined', path);
  }
});

test('depois de carregado, uma visita Turbo para FORA do escopo (pedidos, carrinho, checkout, login) vira navegação completa; dentro do escopo, o Turbo segue', async () => {
  const t = setup(); await tick(300);
  assert.equal(beforeVisit(t, OTHER_PRODUCT), false, 'outro produto: o Turbo navega normalmente');
  assert.equal(beforeVisit(t, '/usesul'), false, 'a home é casca de catálogo: ok');
  for (const away of ['/usesul/orders', '/usesul/orders/trackings', '/usesul/store_sessions/new', '/usesul/checkout/payment_methods', '/usesul/cart']) {
    t.navigations.length = 0;
    assert.equal(beforeVisit(t, away), true, away);
    assert.equal(t.navigations.length, 1, 'tentou a navegação completa para ' + away);
  }
});

test('com o aviso ainda pendente (nada carregado) o módulo não interfere nas visitas do Turbo', async () => {
  const t = setup({ notice: true }); await tick(300);
  assert.equal(beforeVisit(t, '/usesul/orders'), false);
});

test('o Clarity da INK (GTM, outro projeto) já na página NÃO impede o nosso: o nosso script entra mesmo assim, e o window.clarity dela não é trocado', async () => {
  const inks = `window.clarity = function () { (window.clarity.q = window.clarity.q || []).push(arguments); }; window.__inkClarity = window.clarity;
    const s = document.createElement('script'); s.src = 'https://www.clarity.ms/tag/hrk9uhzp1n?ref=gtm2'; document.body.appendChild(s);`;
  const t = setup({ before: inks }); await tick(300);
  assert.deepEqual([...t.scripts()].sort(), ['https://www.clarity.ms/tag/hrk9uhzp1n?ref=gtm2', 'https://www.clarity.ms/tag/' + CLARITY_ID].sort());
  assert.equal(t.w.clarity, t.w.__inkClarity, 'não substituímos o window.clarity que a INK criou');
  await turboTo(t, OTHER_PRODUCT); await tick(300);
  assert.equal(t.scripts().filter((src) => src.includes(CLARITY_ID)).length, 1, 'e só uma vez');
});

test('se o nosso script já está na página, não o inserimos de novo', async () => {
  const t = setup({ before: `const s = document.createElement('script'); s.src = 'https://www.clarity.ms/tag/yv1dnesj58'; document.body.appendChild(s);` }); await tick(300);
  assert.equal(t.scripts().filter((src) => src.includes(CLARITY_ID)).length, 1);
});

test('sem ID do projeto o Clarity simplesmente não existe', async () => {
  const source = buildLoaderSource([], FEATURES, 'product-catalog').replace('const CLARITY_ID = STORE.clarity || null;', 'const CLARITY_ID = null;');
  const dom = new JSDOM(FIXTURE.replace('</body>', '<script></script></body>'), { url: HOST + PRODUCT, runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.HTMLElement.prototype.getClientRects = function () { return [{}]; };
  dom.window.fetch = async () => new Response('{}', { status: 200 });
  dom.window.eval(source); await tick(300);
  assert.equal([...dom.window.document.querySelectorAll('script[src]')].filter((el) => el.src.includes('clarity.ms')).length, 0); assert.equal(typeof dom.window.clarity, 'undefined');
});
