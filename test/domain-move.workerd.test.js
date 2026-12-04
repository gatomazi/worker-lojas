import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { workerModules } from './helpers.js';
import { STORES } from '../src/stores.js';

// Mudança de domínio da loja única no workerd real: com SINGLE_STORE_DOMAIN=next a Use Sul atende em loja.useorigens.com.br/useorigens, o domínio
// antigo redireciona com o caminho e TODOS os parâmetros (é a mesma loja), e as lojas antigas mandam direto para o domínio novo.
const sul = STORES.sul;
const NEW = 'https://loja.useorigens.com.br';
const INK_HTML = '<!doctype html><html><head><title>Produto</title></head><body><main><form id="form-product-1" class="form-product-options" action="/useorigens/cart?product_id=1" method="post"><button type="submit">Adicionar ao carrinho</button></form></main></body></html>';
const instances = [];
after(async () => { for (const mf of instances) await mf.dispose(); });
async function worker(bindings, kv = [sul.kvBinding]) {
  const seen = [];
  const mf = new Miniflare({
    ...workerModules(), compatibilityDate: '2026-08-01', kvNamespaces: kv,
    bindings: { ENABLE_WIDGET: 'true', WIDGET_SCOPE_MODE: 'product-catalog', WIDGET_ALLOWLIST: '', WIDGET_FEATURES: 'return-link,header-nav', ...bindings },
    outboundService: async (request) => { seen.push(request.url); return new Response(INK_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } }); }
  });
  instances.push(mf);
  return { mf, seen };
}
const go = (mf, href, init = {}) => mf.dispatchFetch(href, { redirect: 'manual', ...init });

test('with SINGLE_STORE_DOMAIN=next, the old Sul host sends every path to the same place on the new domain, with all parameters and no INK call', async () => {
  const { mf, seen } = await worker({ STORE_ID: 'sul', SINGLE_STORE_DOMAIN: 'next', SERVE_REGIONS: 'sul,norte,centro-oeste' });
  const cases = [
    ['/usesul/product/acara-origem-pa-123?variant=99&utm_source=meta&coupon=X', NEW + '/useorigens/product/acara-origem-pa-123?variant=99&utm_source=meta&coupon=X'],
    ['/usesul', NEW + '/useorigens'],
    ['/usesul/', NEW + '/useorigens/'],
    ['/', NEW + '/useorigens'],
    ['/usesul/collections/fala-daqui', NEW + '/useorigens/collections/fala-daqui'],
    ['/usesul/orders/ABC123', NEW + '/useorigens/orders/ABC123'],
    ['/usesul/cart', NEW + '/useorigens/cart'],
    ['/checkout?step=2', NEW + '/checkout?step=2'],
    ['/usesul-outra', NEW + '/usesul-outra']
  ];
  for (const [path, location] of cases) {
    const res = await go(mf, 'https://' + sul.inkHost + path);
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('location'), location, path);
  }
  assert.deepEqual(seen, [], 'the old domain never reaches INK');
  // A região que estava no cookie do domínio antigo vai como parâmetro; a do link vence; a da própria loja não precisa ir.
  assert.equal((await go(mf, 'https://' + sul.inkHost + '/usesul/product/x', { headers: { cookie: 'origens_r=norte' } })).headers.get('location'), NEW + '/useorigens/product/x?origens_r=norte');
  assert.equal((await go(mf, 'https://' + sul.inkHost + '/usesul/product/x?origens_r=centro-oeste', { headers: { cookie: 'origens_r=norte' } })).headers.get('location'), NEW + '/useorigens/product/x?origens_r=centro-oeste');
  assert.equal((await go(mf, 'https://' + sul.inkHost + '/usesul/product/x', { headers: { cookie: 'origens_r=sul' } })).headers.get('location'), NEW + '/useorigens/product/x');
  // POST mantém o método (307).
  assert.equal((await go(mf, 'https://' + sul.inkHost + '/usesul/cart?product_id=1', { method: 'POST', body: 'a=1' })).status, 307);
  // O health continua respondendo no domínio antigo (para conferir o deploy).
  const health = await (await mf.dispatchFetch('https://' + sul.inkHost + '/__origens/health')).json();
  assert.equal(health.ink_host, 'loja.useorigens.com.br');
  assert.equal(health.former_ink_host, 'www.usesul.com.br');
  assert.equal(health.ink_domain_status, 'ok');
});

test('on the new domain the Sul Worker works as before, with the new prefix', async () => {
  const { mf, seen } = await worker({ STORE_ID: 'sul', SINGLE_STORE_DOMAIN: 'next' });
  const res = await mf.dispatchFetch(NEW + '/useorigens/product/belem-territorio-pa');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /\/__origens\/loader\.js\?/, 'the loader is injected on the new domain');
  assert.equal(seen[0], NEW + '/useorigens/product/belem-territorio-pa');
  const src = /src="(\/__origens\/loader\.js\?[^"]+)"/.exec(html)[1];
  assert.match(await (await mf.dispatchFetch(NEW + src)).text(), /"inkHost":"loja\.useorigens\.com\.br","inkBase":"\/useorigens"/);
  // O caminho antigo no host novo não é página de produto: só repassa.
  const old = await mf.dispatchFetch(NEW + '/usesul/product/belem-territorio-pa');
  assert.doesNotMatch(await old.text(), /__origens\/loader/);
  assert.equal(seen.at(-1), NEW + '/usesul/product/belem-territorio-pa');
});

test('a permanent move is 301/308; without SINGLE_STORE_DOMAIN (today) or with an unknown value nothing changes', async () => {
  const { mf: permanent } = await worker({ STORE_ID: 'sul', SINGLE_STORE_DOMAIN: 'next', DOMAIN_MOVE_STATUS: '301' });
  assert.equal((await go(permanent, 'https://' + sul.inkHost + '/usesul/product/x')).status, 301);
  assert.equal((await go(permanent, 'https://' + sul.inkHost + '/usesul/cart', { method: 'POST', body: 'a=1' })).status, 308);
  for (const value of [undefined, 'current', 'proxima']) {
    const { mf } = await worker({ STORE_ID: 'sul', ...(value ? { SINGLE_STORE_DOMAIN: value } : {}) });
    const res = await go(mf, 'https://' + sul.inkHost + '/usesul/product/belem-territorio-pa');
    assert.equal(res.status, 200, String(value));
    const health = await (await mf.dispatchFetch('https://' + sul.inkHost + '/__origens/health')).json();
    assert.equal(health.ink_host, 'www.usesul.com.br');
    assert.equal(health.ink_domain_status, value === 'proxima' ? 'invalid' : value ? 'ok' : 'default');
  }
});

test('the old Norte store sends a mapped product straight to the new domain when SINGLE_STORE_DOMAIN=next', async () => {
  const norte = STORES.norte;
  const { mf } = await worker({ STORE_ID: 'norte', LEGACY_REDIRECT: 'on', SINGLE_STORE_DOMAIN: 'next' }, [norte.kvBinding, 'LEGACY_MAP']);
  await (await mf.getKVNamespace('LEGACY_MAP')).put('acara-origem-pa-51b9a32f', 'acara-origem-pa-novo-123');
  const res = await go(mf, 'https://' + norte.inkHost + norte.inkBase + '/product/acara-origem-pa-51b9a32f?utm_source=meta');
  assert.equal(res.headers.get('location'), NEW + '/useorigens/product/acara-origem-pa-novo-123?origens_r=norte&utm_source=meta');
  // A loja antiga continua no domínio dela (SINGLE_STORE_DOMAIN não a move).
  assert.equal((await (await mf.dispatchFetch('https://' + norte.inkHost + '/__origens/health')).json()).ink_host, norte.inkHost);
});

// FORMER_HOME_REDIRECT=on: só a raiz e a listagem do domínio ANTIGO vão para a home da região no storefront (como o Norte e o Centro-Oeste antigos).
const WWW = 'https://www.useorigens.com.br';
const SINGLE = { STORE_ID: 'sul', SINGLE_STORE_DOMAIN: 'next', SERVE_REGIONS: 'sul,norte,centro-oeste' };

test('with FORMER_HOME_REDIRECT=on the old Sul root and listing go to the region home of the storefront; everything else is untouched', async () => {
  const { mf, seen } = await worker({ ...SINGLE, FORMER_HOME_REDIRECT: 'on' });
  const old = (path, init) => go(mf, 'https://' + sul.inkHost + path, init);
  for (const path of ['/usesul', '/usesul/', '/', '/usesul/products', '/usesul/products/']) {
    const res = await old(path);
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('location'), WWW + '/sul', path);
    assert.equal(res.headers.get('x-origens-moved-to'), 'storefront', path);
  }
  // Só os parâmetros de campanha seguem; os da INK (variante, cupom) não fazem sentido na vitrine.
  assert.equal((await old('/usesul?utm_source=google&utm_medium=organic&coupon=X&variant=9')).headers.get('location'), WWW + '/sul?utm_source=google&utm_medium=organic');
  // O host sem www do domínio antigo também.
  assert.equal((await go(mf, 'https://usesul.com.br/usesul')).headers.get('location'), WWW + '/sul');
  // A região do visitante (link ou cookie do domínio antigo) escolhe a home.
  assert.equal((await old('/usesul', { headers: { cookie: 'origens_r=norte' } })).headers.get('location'), WWW + '/norte');
  assert.equal((await old('/usesul?origens_r=centro-oeste', { headers: { cookie: 'origens_r=norte' } })).headers.get('location'), WWW + '/centro-oeste');
  assert.equal((await old('/usesul', { headers: { cookie: 'origens_r=desconhecida' } })).headers.get('location'), WWW + '/sul');
  // Tudo o que não é a raiz nem a listagem continua indo para o MESMO caminho no domínio novo, com todos os parâmetros (o redirect do produto é o de antes).
  for (const [path, location] of [
    ['/usesul/product/acara-origem-pa-123?variant=99&utm_source=meta', NEW + '/useorigens/product/acara-origem-pa-123?variant=99&utm_source=meta'],
    ['/usesul/collections/fala-daqui', NEW + '/useorigens/collections/fala-daqui'],
    ['/usesul/collections/rs', NEW + '/useorigens/collections/rs'],
    ['/usesul/about', NEW + '/useorigens/about'],
    ['/usesul/orders/ABC123', NEW + '/useorigens/orders/ABC123'],
    ['/usesul/cart', NEW + '/useorigens/cart'],
    ['/checkout?step=2', NEW + '/checkout?step=2'],
    ['/usesul-outra', NEW + '/usesul-outra']
  ]) {
    const res = await old(path);
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('location'), location, path);
    assert.equal(res.headers.get('x-origens-moved-to'), null, path);
  }
  // Método que não é GET/HEAD segue o redirect de sempre (307 para o mesmo caminho no domínio novo).
  const post = await old('/usesul', { method: 'POST', body: 'a=1' });
  assert.equal(post.status, 307);
  assert.equal(post.headers.get('location'), NEW + '/useorigens');
  assert.deepEqual(seen, [], 'the old domain never reaches INK');
  // O health mostra que está ligado.
  assert.equal((await (await mf.dispatchFetch('https://' + sul.inkHost + '/__origens/health')).json()).former_home_redirect, true);
});

test('FORMER_HOME_REDIRECT is off by default and only the exact value "on" turns it on; the permanent status follows DOMAIN_MOVE_STATUS', async () => {
  for (const value of [undefined, '', 'off', 'storefront', 'true']) {
    const { mf } = await worker({ ...SINGLE, ...(value === undefined ? {} : { FORMER_HOME_REDIRECT: value }) });
    assert.equal((await go(mf, 'https://' + sul.inkHost + '/usesul')).headers.get('location'), NEW + '/useorigens', String(value));
    assert.equal((await (await mf.dispatchFetch('https://' + sul.inkHost + '/__origens/health')).json()).former_home_redirect, false, String(value));
  }
  const { mf: permanent } = await worker({ ...SINGLE, FORMER_HOME_REDIRECT: 'on', DOMAIN_MOVE_STATUS: '301' });
  const res = await go(permanent, 'https://' + sul.inkHost + '/usesul');
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), WWW + '/sul');
  // A home da INK no domínio NOVO não é tocada pela variável (só o domínio antigo redireciona).
  const { mf: next, seen } = await worker({ ...SINGLE, FORMER_HOME_REDIRECT: 'on' });
  const home = await go(next, NEW + '/useorigens');
  assert.equal(home.status, 200);
  assert.equal(seen[0], NEW + '/useorigens');
});
