import http from 'node:http';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { workerModules } from './helpers.js';
import { STORES, withInkDomain } from '../src/stores.js';
import { PORTAO_PATH } from '../src/portao.js';

// Portão contra raspagem no workerd real (docs/portao-raspador.md): a página do portão só na 1ª abertura de uma página de produto por um navegador sem o
// cookie, o cookie preso ao User-Agent, os bypasses (ASN, pré-visualizadores), o dry-run com o sinalizador e a falha aberta.
const store = withInkDomain(STORES.sul, 'next').store;
const HOST = 'https://' + store.inkHost;
const PDP = HOST + store.inkBase + '/product/camiseta-bage';
const SECRET = 'segredo-de-teste-com-32-caracteres!';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';
const INK_HTML = '<!doctype html><html><head><title>INK</title></head><body><main><form id="form-product-1"><button>Adicionar ao carrinho</button></form></main></body></html>';
const NAV = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'user-agent': CHROME };
const GOOD = { m: 'auto', l: 'pt-BR,pt', w: false, t: 0, u: CHROME, h: '' };

const instances = [];
after(async () => { for (const mf of instances) await mf.dispose(); });
async function worker(extra = {}, origin = () => new Response(INK_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })) {
  const seen = [];
  const mf = new Miniflare({
    ...workerModules(), compatibilityDate: '2026-08-01', kvNamespaces: [store.kvBinding],
    bindings: { STORE_ID: 'sul', SINGLE_STORE_DOMAIN: 'next', ENABLE_WIDGET: 'true', WIDGET_SCOPE_MODE: 'product-catalog', WIDGET_ALLOWLIST: '', WIDGET_FEATURES: 'return-link', ...extra },
    outboundService: async (request) => { seen.push(request.method + ' ' + new URL(request.url).pathname); return origin(request); }
  });
  instances.push(mf);
  return { mf, seen };
}
const ON = { PORTAO_MODE: 'on', PORTAO_SECRET: SECRET };
// O fetch do Node (undici) FORÇA `Sec-Fetch-Mode: cors` em toda requisição, o que apagaria justamente o cabeçalho de navegação que o portão usa; por isso o GET
// vai por HTTP cru ao Miniflare (MF-Original-URL leva a URL; MF-CF-Blob leva o request.cf: ASN, país).
async function get(mf, url = PDP, headers = NAV, cf, method = 'GET', body) {
  const base = await mf.ready;
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request({ host: base.hostname, port: base.port, path: '/', method, headers: { 'MF-Original-URL': url, host: target.host, ...(cf ? { 'MF-CF-Blob': JSON.stringify(cf) } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const out = new Headers();
        for (const [key, value] of Object.entries(res.headers)) { if (Array.isArray(value)) value.forEach((v) => out.append(key, v)); else out.set(key, value); }
        resolve(new Response([204, 304].includes(res.statusCode) ? null : Buffer.concat(chunks), { status: res.statusCode, headers: out }));
      });
    });
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
}
const verdict = (mf, body, headers = {}) => mf.dispatchFetch(HOST + PORTAO_PATH, { method: 'POST', headers: { 'content-type': 'application/json', origin: HOST, 'user-agent': CHROME, ...headers }, body: JSON.stringify(body) });
const cookieOf = (response) => (response.headers.get('set-cookie') || '').split(';')[0];

test('ligado: a 1ª abertura recebe o portão (sem tocar a INK, sem cache, fora dos buscadores) e a conferência libera a página', async () => {
  const { mf, seen } = await worker(ON);
  const gate = await get(mf);
  assert.equal(gate.status, 200);
  assert.equal(gate.headers.get('cache-control'), 'no-store, private');
  assert.equal(gate.headers.get('x-robots-tag'), 'noindex, nofollow');
  const html = await gate.text();
  assert.match(html, /id="uo-b"/);
  assert.ok(!html.includes('Adicionar ao carrinho'));
  assert.deepEqual(seen, [], 'nada foi pedido à INK');

  const pass = await verdict(mf, GOOD);
  assert.equal(pass.status, 200);
  assert.deepEqual(await pass.json(), { ok: true });
  const cookie = cookieOf(pass);
  assert.match(cookie, /^uo_portao=v1\./);
  assert.match(pass.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);

  const page = await get(mf, PDP, { ...NAV, cookie });
  assert.equal(page.status, 200);
  const text = await page.text();
  assert.match(text, /Adicionar ao carrinho/);
  assert.ok(!text.includes('uo-b'), 'com o cookie a página é a da INK');
  assert.deepEqual(seen, ['GET ' + store.inkBase + '/product/camiseta-bage']);
});

test('o cookie vale só para o User-Agent que o recebeu e para um cookie adulterado volta o portão', async () => {
  const { mf } = await worker(ON);
  const cookie = cookieOf(await verdict(mf, GOOD));
  const sameUa = await get(mf, PDP, { ...NAV, cookie });
  assert.match(await sameUa.text(), /Adicionar ao carrinho/);
  const otherUa = await get(mf, PDP, { ...NAV, 'user-agent': IPHONE, cookie });
  assert.match(await otherUa.text(), /id="uo-b"/);
  const tampered = await get(mf, PDP, { ...NAV, cookie: cookie.slice(0, -3) + 'AAA' });
  assert.match(await tampered.text(), /id="uo-b"/);
});

test('o que o JavaScript diz de si contra o cabeçalho: inglês e Opera falso reprovam sem cookie; o botão libera quem é gente', async () => {
  const { mf } = await worker(ON);
  const english = await verdict(mf, { ...GOOD, l: 'en-US' });
  assert.deepEqual(await english.json(), { ok: false });
  assert.equal(english.headers.get('set-cookie'), null);
  // o cabeçalho diz Opera/Android (a regra 9 a isenta), o JavaScript do navegador diz Chrome de computador: User-Agent diferente
  const opera = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36 OPR/80.0.0.0';
  const spoof = await verdict(mf, GOOD, { 'user-agent': opera });
  assert.deepEqual(await spoof.json(), { ok: false });
  const click = await verdict(mf, { ...GOOD, m: 'click', l: 'en-US' });
  assert.deepEqual(await click.json(), { ok: true });
  assert.match(cookieOf(click), /^uo_portao=/);
});

test('nunca passam pelo portão: Google, Meta e Railway (ASN), pré-visualizadores, Turbo, sub-requisições, prefetch e as outras páginas', async () => {
  const { mf, seen } = await worker(ON);
  const same = async (response) => { assert.equal(response.status, 200); assert.match(await response.text(), /Adicionar ao carrinho/); };
  for (const asn of [15169, 32934, 400940]) await same(await get(mf, PDP, NAV, { asn }));
  await same(await get(mf, PDP, { 'user-agent': 'Twitterbot/1.0' }));
  await same(await get(mf, PDP, { 'user-agent': 'WhatsApp/2.23.20.0' }));
  await same(await get(mf, PDP, { ...NAV, 'turbo-frame': 'modal' }));
  await same(await get(mf, PDP, { ...NAV, 'x-turbo-request-id': 'abc' }));
  await same(await get(mf, PDP, { ...NAV, 'sec-fetch-mode': 'cors' }));
  await same(await get(mf, PDP, { ...NAV, 'sec-purpose': 'prefetch' }));
  await same(await get(mf, HOST + store.inkBase, NAV)); // a home
  await same(await get(mf, HOST + store.inkBase + '/cart', NAV));
  assert.equal(seen.length, 11);
  // um navegador de verdade com User-Agent de pré-visualizador não escapa
  assert.match(await (await get(mf, PDP, { ...NAV, 'user-agent': 'Twitterbot/1.0' })).text(), /id="uo-b"/);
  // POST na página de produto não é uma abertura
  const post = await get(mf, PDP, NAV, undefined, 'POST', 'x=1');
  assert.match(await post.text(), /Adicionar ao carrinho/);
});

test('o portão independe do widget: ENABLE_WIDGET=false também o aplica, e o health mostra o estado sem o segredo', async () => {
  const { mf } = await worker({ ...ON, ENABLE_WIDGET: 'false' });
  assert.match(await (await get(mf)).text(), /id="uo-b"/);
  const health = await (await mf.dispatchFetch('https://' + store.inkHost + '/__origens/health')).json();
  assert.deepEqual([health.portao_mode, health.portao_status, health.portao_percent], ['on', 'ok', 100]);
  assert.ok(!JSON.stringify(health).includes(SECRET));
});

test('desligado, sem segredo ou com valor inválido: tudo como antes e a rota do portão é da INK', async () => {
  for (const extra of [{}, { PORTAO_MODE: 'off', PORTAO_SECRET: SECRET }, { PORTAO_MODE: 'on' }, { PORTAO_MODE: 'on', PORTAO_SECRET: 'curto' }, { PORTAO_MODE: 'talvez', PORTAO_SECRET: SECRET }]) {
    const { mf, seen } = await worker(extra);
    const page = await get(mf);
    assert.match(await page.text(), /Adicionar ao carrinho/, JSON.stringify(extra));
    const post = await verdict(mf, GOOD);
    assert.equal(post.headers.get('set-cookie'), null);
    assert.ok(seen.includes('POST ' + PORTAO_PATH), 'a INK responde o POST');
    const health = await (await mf.dispatchFetch('https://' + store.inkHost + '/__origens/health')).json();
    assert.equal(health.portao_mode, 'off');
  }
  const { mf } = await worker({ PORTAO_MODE: 'on' });
  assert.equal((await (await mf.dispatchFetch('https://' + store.inkHost + '/__origens/health')).json()).portao_status, 'no-secret');
});

test('on:1 deixa passar quase tudo (amostragem) e on:100 pega todas as aberturas sem cookie', async () => {
  const { mf } = await worker({ PORTAO_MODE: 'on:1', PORTAO_SECRET: SECRET });
  let gated = 0;
  for (let i = 0; i < 60; i++) if ((await (await get(mf)).text()).includes('id="uo-b"')) gated++;
  assert.ok(gated <= 8, 'com 1% esperam-se ~0,6 de 60; vieram ' + gated);
  const { mf: all } = await worker(ON);
  for (let i = 0; i < 10; i++) assert.match(await (await get(all)).text(), /id="uo-b"/);
});

test('dry-run: a página sai como a da INK com o sinalizador no fim do <body>; nada é gravado e o veredito vai só para o log', async () => {
  const { mf, seen } = await worker({ PORTAO_MODE: 'dry-run', ENABLE_WIDGET: 'false' });
  const page = await get(mf);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Adicionar ao carrinho/);
  assert.match(html, /<script data-use-origens-portao>.*sendBeacon.*<\/script><\/body>/s);
  assert.equal(html.split('data-use-origens-portao').length, 2, 'um sinalizador só');
  assert.equal(page.headers.get('set-cookie'), null);
  const probe = await verdict(mf, { ...GOOD, m: 'probe' });
  assert.equal(probe.status, 204);
  assert.equal(probe.headers.get('set-cookie'), null);
  assert.equal(seen.length, 1);
});

test('dry-run não mexe em quem o portão nunca pegaria nem no que não é página HTML', async () => {
  const { mf } = await worker({ PORTAO_MODE: 'dry-run' });
  assert.ok(!(await (await get(mf, PDP, NAV, { asn: 15169 })).text()).includes('data-use-origens-portao'));
  assert.ok(!(await (await get(mf, PDP, { ...NAV, 'turbo-frame': 'x' })).text()).includes('data-use-origens-portao'));
  assert.ok(!(await (await get(mf, HOST + store.inkBase, NAV)).text()).includes('data-use-origens-portao'));
  const { mf: json } = await worker({ PORTAO_MODE: 'dry-run' }, () => new Response('{"ok":1}', { headers: { 'content-type': 'application/json' } }));
  assert.equal(await (await get(json)).text(), '{"ok":1}');
  const { mf: missing } = await worker({ PORTAO_MODE: 'dry-run' }, () => new Response('nao existe', { status: 404, headers: { 'content-type': 'text/html' } }));
  const notFound = await get(missing);
  assert.equal(notFound.status, 404);
  assert.equal(await notFound.text(), 'nao existe');
});

test('falha aberta: a INK fora do ar ou um corpo estranho nunca viram erro do portão', async () => {
  const { mf } = await worker(ON);
  const bad = await verdict(mf, 'isto não é json'.length ? { m: 'zzz' } : {});
  assert.equal(bad.status, 400);
  const { mf: down } = await worker(ON, () => new Response('Bad gateway', { status: 502 }));
  const cookie = cookieOf(await verdict(down, GOOD));
  assert.equal((await get(down, PDP, { ...NAV, cookie })).status, 502, 'com o cookie, o erro da INK chega como é');
});
