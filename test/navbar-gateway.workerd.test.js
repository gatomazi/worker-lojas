import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { workerModules } from './helpers.js';
import { normalizeNavbar } from '../src/navbar-gateway.js';
import { LOADER_VERSION } from '../src/loader-source.js';

// Gateway da configuração pública da navbar no workerd REAL. O storefront é um stub (outboundService).
const HOST = 'https://www.usesul.com.br';
const INK = 'https://www.usesul.com.br/usesul/collections/';
const STATES = [{ uf: 'PR', name: 'Paraná', path: '/sul/pr' }, { uf: 'SC', name: 'Santa Catarina', path: '/sul/sc' }, { uf: 'RS', name: 'Rio Grande do Sul', path: '/sul/rs' }];
const entry = (id, title, slug, order) => ({ id, title, slug, url: INK + slug, order });
// O storefront devolve id, url e order além do necessário; o gateway repassa só o contrato mínimo (sem url: o loader monta o destino).
const GOOD = { v: 2, region: 'sul', states: STATES, top: [entry(1, 'Novidades', 'novidades', 1), entry(2, 'Do Nosso Jeito', 'do-nosso-jeito', 2)], more: [entry(3, 'Seu Lugar', 'seu-lugar', 1)] };
const CLEAN = { v: 2, states: STATES, top: [{ id: 1, title: 'Novidades', slug: 'novidades', order: 1 }, { id: 2, title: 'Do Nosso Jeito', slug: 'do-nosso-jeito', order: 2 }], more: [{ id: 3, title: 'Seu Lugar', slug: 'seu-lugar', order: 1 }] };
const calls = [];
let storefront = () => new Response(JSON.stringify(GOOD), { headers: { 'content-type': 'application/json' } });
const inkPage = '<!doctype html><html><head></head><body>INK</body></html>';

const instances = new Map();
async function worker(bindings) {
  const key = JSON.stringify(bindings);
  if (!instances.has(key)) {
    instances.set(key, new Miniflare({
      ...workerModules(), compatibilityDate: '2026-08-01', bindings,
      outboundService: async (request) => {
        const url = new URL(request.url);
        calls.push({ host: url.host, path: url.pathname, method: request.method, cookie: request.headers.get('cookie'), authorization: request.headers.get('authorization'), headers: [...request.headers.keys()] });
        if (url.host === 'useorigens.com.br') return storefront(request);
        return new Response(inkPage, { headers: { 'content-type': 'text/html' } });
      }
    }));
  }
  return instances.get(key);
}
after(async () => { for (const mf of instances.values()) await mf.dispose(); });

const ON = { ENABLE_WIDGET: 'true', WIDGET_ALLOWLIST: '/usesul/product/serra-catarinense', WIDGET_FEATURES: 'return-link,header-nav' };
const get = async (bindings, init = {}) => { const mf = await worker(bindings); calls.length = 0; return mf.dispatchFetch(HOST + '/__origens/navbar', init); };

test('gateway: returns only the validated public fields, cacheable for 60 s, from the FIXED storefront URL', async () => {
  const res = await get(ON, { headers: { cookie: 'session=secret', authorization: 'Bearer x' } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), CLEAN);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].host, calls[0].path, calls[0].method], ['useorigens.com.br', '/api/navbar/sul', 'GET']);
  assert.equal(calls[0].cookie, null); assert.equal(calls[0].authorization, null, 'visitor headers are never forwarded');
});

test('gateway: HEAD is allowed without a body; POST is refused; the visitor cannot choose any URL', async () => {
  const head = await get(ON, { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(await head.text(), '');
  const post = await get(ON, { method: 'POST', body: '{}' });
  assert.equal(post.status, 405);
  const mf = await worker(ON); calls.length = 0;
  await mf.dispatchFetch(HOST + '/__origens/navbar?region=norte&url=https://evil.example/x');
  assert.ok(calls.every((c) => c.host === 'useorigens.com.br' && c.path === '/api/navbar/sul'));
});

test('gateway: an upstream that fails, is not JSON, has the wrong region/schema, or is oversized answers 503 (no-store) and never leaks it', async () => {
  const ok = (body) => () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  const bad = [
    () => new Response('boom', { status: 500 }),
    () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    ok({ ...GOOD, region: 'norte' }),
    ok({ ...GOOD, top: [{ ...entry(1, 'X', 'x', 1), slug: '../../etc' }] }),
    ok({ ...GOOD, top: [{ ...entry(1, 'X', 'x', 1), url: 'https://evil.example/usesul/collections/x' }] }),
    ok({ ...GOOD, top: [entry(1, 'Kits', 'kits', 1)], more: [entry(2, 'Kits', 'kits', 1)] }), // a collection on both groups
    ok({ ...GOOD, top: Array.from({ length: 61 }, (_, i) => entry(i + 1, 'C' + i, 'c' + i, i + 1)) }),
    ok({ ...GOOD, states: [{ uf: 'PR', name: 'Paraná', path: 'https://evil.example/pr' }] }),
    ok({ ...GOOD, states: [{ uf: 'PR', name: 'Paraná', path: '/sul/sc' }] }),
    ok({ ...GOOD, top: [{ ...entry(1, '<b>x</b>', 'x', 1) }] }),
    ok({ v: 3, region: 'sul' }),
    () => new Response('{"v":2,"region":"sul","states":[],"top":[],"more":[],"pad":"' + 'x'.repeat(70000) + '"}', { headers: { 'content-type': 'application/json' } }),
    () => { throw new Error('network'); }
  ];
  for (const impl of bad) {
    storefront = impl;
    const res = await get(ON);
    assert.equal(res.status, 503); assert.equal(res.headers.get('cache-control'), 'no-store'); assert.deepEqual(await res.json(), { error: 'unavailable' });
  }
  storefront = () => new Response(JSON.stringify(GOOD), { headers: { 'content-type': 'application/json' } });
});

test('gateway: only with ENABLE_WIDGET=true AND the header-nav feature; otherwise the INK answers (nothing of ours, no storefront call)', async () => {
  for (const bindings of [{ ...ON, ENABLE_WIDGET: 'false' }, { ...ON, ENABLE_WIDGET: 'dry-run' }, { ...ON, WIDGET_FEATURES: 'return-link' }, { ...ON, WIDGET_FEATURES: 'header-nav,evil' }]) {
    const res = await get(bindings);
    assert.equal(await res.text(), inkPage, JSON.stringify(bindings));
    assert.ok(calls.every((c) => c.host !== 'useorigens.com.br'));
  }
});

test('the health endpoint lists the feature and the loader carries it (loader 4.4)', async () => {
  const mf = await worker(ON);
  const health = await (await mf.dispatchFetch(HOST + '/__origens/health')).json();
  assert.deepEqual(health.widget_features, ['return-link', 'header-nav']); assert.equal(health.features_status, 'ok'); assert.equal(health.version, LOADER_VERSION);
  const loader = await (await mf.dispatchFetch(HOST + '/__origens/loader.js')).text();
  assert.match(loader, /id: 'header-nav'/); assert.match(loader, /"search":"https:\/\/useorigens\.com\.br\/sul\/busca"/);
});

test('normalizeNavbar: strict v2 shape; free groups (no limit of one/five), in the given order; one collection, one place; plain-text names; v1 still accepted as Topo', () => {
  assert.deepEqual(normalizeNavbar(GOOD), CLEAN);
  const many = { ...GOOD, top: Array.from({ length: 12 }, (_, i) => entry(i + 1, 'Coleção ' + (i + 1), 'colecao-' + (i + 1), i + 1)), more: Array.from({ length: 20 }, (_, i) => entry(100 + i, 'Outra ' + (i + 1), 'outra-' + (i + 1), i + 1)) };
  const out = normalizeNavbar(many);
  assert.equal(out.top.length, 12); assert.equal(out.more.length, 20); assert.deepEqual(out.top.map((e) => e.order), out.top.map((_, i) => i + 1));
  assert.equal(normalizeNavbar(null), null); assert.equal(normalizeNavbar({ ...GOOD, v: 3 }), null); assert.equal(normalizeNavbar({ ...GOOD, top: 'x' }), null);
  assert.equal(normalizeNavbar({ ...GOOD, top: [{ ...entry(1, '<b>x</b>', 'x', 1) }] }), null);
  assert.equal(normalizeNavbar({ ...GOOD, top: [entry(1, '', 'x', 1)] }), null);
  assert.equal(normalizeNavbar({ ...GOOD, top: [entry(1, 'Kits', 'kits', 1)], more: [entry(2, 'Kits', 'kits', 1)] }), null, 'never on both groups');
  assert.equal(normalizeNavbar({ ...GOOD, top: [entry(1, 'A', 'a', 1), entry(2, 'A2', 'a', 2)] }).top.length, 1, 'a repeated slug inside a group is dropped');
  assert.deepEqual(normalizeNavbar({ ...GOOD, top: [entry(1, '  Fala   Daqui ', 'fala-daqui', 1)], more: [] }).top, [{ id: 1, title: 'Fala Daqui', slug: 'fala-daqui', order: 1 }]);
  // no special role for any name: "Novidades" and a launch coexist with the rest, in the owner's order
  assert.deepEqual(normalizeNavbar({ ...GOOD, top: [entry(9, 'Lançamento', 'lancamento', 1), entry(1, 'Novidades', 'novidades', 2), entry(2, 'Kits', 'kits', 3)], more: [] }).top.map((e) => e.title), ['Lançamento', 'Novidades', 'Kits']);
  // legacy single list (an old storefront answering during a rollout) is a Topo group, with no states
  assert.deepEqual(normalizeNavbar({ v: 1, region: 'sul', collections: [{ name: 'Seu Lugar', slug: 'seu-lugar' }] }), { v: 2, states: [], top: [{ id: null, title: 'Seu Lugar', slug: 'seu-lugar', order: 1 }], more: [] });
  assert.equal(normalizeNavbar({ v: 2, region: 'sul', states: STATES, top: [], more: [] }).top.length, 0, 'empty groups are a valid configuration');
});

test('contract: a collection url that is the storefront page of this region becomes `page` (origin normalized, www or not); moreLabel passes through cleaned; INK urls and anything else as before', () => {
  const ours = (slug, host = 'www.useorigens.com.br') => ({ ...entry(7, 'Da Nossa Terra', slug, 1), url: 'https://' + host + '/sul/colecoes/' + slug });
  const r = normalizeNavbar({ ...GOOD, top: [ours('da-nossa-terra')], more: [ours('seu-lugar', 'useorigens.com.br')], moreLabel: '  Categorias  ' });
  assert.deepEqual(r.top, [{ id: 7, title: 'Da Nossa Terra', slug: 'da-nossa-terra', order: 1, page: 'https://useorigens.com.br/sul/colecoes/da-nossa-terra' }]);
  assert.equal(r.more[0].page, 'https://useorigens.com.br/sul/colecoes/seu-lugar'); assert.equal(r.moreLabel, 'Categorias');
  assert.equal(normalizeNavbar({ ...GOOD, moreLabel: '' }).moreLabel, undefined);
  assert.equal(normalizeNavbar({ ...GOOD, top: [{ ...entry(1, 'X', 'x', 1), url: 'https://useorigens.com.br/norte/colecoes/x' }] }), null, 'another region: refused');
  assert.equal(normalizeNavbar({ ...GOOD, top: [{ ...entry(1, 'X', 'x', 1), url: 'https://useorigens.com.br/sul/colecoes/outro' }] }), null, 'another slug: refused');
  assert.equal(normalizeNavbar({ ...GOOD, top: [{ ...entry(1, 'X', 'x', 1), url: 'https://useorigens.com.br/sul/colecoes/x?a=1' }] }), null, 'query: refused');
  assert.deepEqual(normalizeNavbar(GOOD), CLEAN, 'INK urls: unchanged contract');
});

test('contract "site": "Artigos" — the loose links leave `bar` and "Comprar" and come back as one "articles" block after "categories"; fewer than two, or a bad shape, leaves the loose links (and the site) alone', () => {
  const SF = 'https://www.useorigens.com.br';
  const OUT = 'https://useorigens.com.br';
  const canecas = { label: 'Canecas', url: SF + '/sul/canecas' };
  const ecobags = { label: 'Ecobags', url: SF + '/sul/ecobags' };
  const personalize = { label: 'Personalize', url: SF + '/sul/personalizar' };
  const natal = { label: 'Natal', url: SF + '/sul/colecoes/natal' };
  const site = {
    journey: { label: 'Sua cidade', menuLabel: 'Encontre aqui a sua cidade', url: SF + '/sul#sua-cidade' },
    states: [{ label: 'Paraná', url: SF + '/sul/pr', badge: 'PR' }],
    categoriesLabel: 'Categorias',
    categories: [natal],
    bar: [personalize, natal, canecas, ecobags],
    blocks: [{ kind: 'primary', label: 'Comprar', items: [personalize, canecas, ecobags] }, { kind: 'categories', label: 'Categorias', items: [natal] }, { kind: 'states', label: 'Estados do Sul', items: [{ label: 'Paraná', url: SF + '/sul/pr' }] }],
    articles: { label: 'Artigos', items: [canecas, ecobags] }
  };
  const abs = (item) => ({ ...item, url: item.url.replace(SF, OUT) });
  const out = normalizeNavbar({ ...GOOD, site }).site;
  assert.deepEqual(out.bar.map((i) => i.label), ['Personalize', 'Natal'], 'no loose Canecas/Ecobags next to the dropdown');
  assert.deepEqual(out.blocks.map((b) => [b.kind, b.label, b.items.map((i) => i.label)]), [['primary', 'Comprar', ['Personalize']], ['categories', 'Categorias', ['Natal']], ['articles', 'Artigos', ['Canecas', 'Ecobags']], ['states', 'Estados do Sul', ['Paraná']]]);
  assert.deepEqual(out.blocks[2].items, [abs(canecas), abs(ecobags)], 'every address on the storefront origin');
  assert.equal('articles' in out, false, 'the block is the contract; no second copy');

  // "Comprar" hidden: the storefront made the articles its "primary" block. It leaves, and "articles" takes the place after "categories".
  const noComprar = { ...site, bar: [natal, canecas, ecobags], blocks: [{ kind: 'categories', label: 'Categorias', items: [natal] }, { kind: 'primary', label: 'Artigos', items: [canecas, ecobags] }, site.blocks[2]] };
  assert.deepEqual(normalizeNavbar({ ...GOOD, site: noComprar }).site.blocks.map((b) => b.kind), ['categories', 'articles', 'states']);
  // No "categories" either: right after "primary"; no "primary" at all: first.
  const onlyPrimary = { ...site, blocks: [site.blocks[0], site.blocks[2]] };
  assert.deepEqual(normalizeNavbar({ ...GOOD, site: onlyPrimary }).site.blocks.map((b) => b.kind), ['primary', 'articles', 'states']);
  const onlyStates = { ...site, blocks: [site.blocks[2]] };
  assert.deepEqual(normalizeNavbar({ ...GOOD, site: onlyStates }).site.blocks.map((b) => b.kind), ['articles', 'states']);

  // One article only (a region with one kind): nothing to choose from, the loose link stays where it is.
  const one = normalizeNavbar({ ...GOOD, site: { ...site, bar: [personalize, canecas], blocks: [{ kind: 'primary', label: 'Comprar', items: [personalize, canecas] }], articles: { label: 'Artigos', items: [canecas] } } }).site;
  assert.deepEqual(one.bar.map((i) => i.label), ['Personalize', 'Canecas']);
  assert.deepEqual(one.blocks.map((b) => b.kind), ['primary']);
  // An article off the storefront drops alone (and with one left the loose links stay); a malformed `articles` never drops the site.
  const offsite = normalizeNavbar({ ...GOOD, site: { ...site, articles: { label: 'Artigos', items: [canecas, { label: 'Fora', url: 'https://evil.example/x' }] } } }).site;
  assert.deepEqual(offsite.bar.map((i) => i.label), ['Personalize', 'Natal', 'Canecas', 'Ecobags']);
  for (const bad of ['x', 7, { label: '', items: [canecas, ecobags] }, { label: 'Artigos', items: 'x' }, { label: 'Artigos' }, null]) {
    const r = normalizeNavbar({ ...GOOD, site: { ...site, articles: bad } });
    assert.ok(r && r.site, 'the site stays: ' + JSON.stringify(bad));
    assert.deepEqual(r.site.bar.map((i) => i.label), ['Personalize', 'Natal', 'Canecas', 'Ecobags'], 'loose links untouched');
    assert.equal(r.site.blocks.some((b) => b.kind === 'articles'), false);
  }
  // An old payload (no `articles` at all) comes out exactly as before.
  const { articles, ...old } = site;
  assert.deepEqual(normalizeNavbar({ ...GOOD, site: old }).site.blocks.map((b) => b.kind), ['primary', 'categories', 'states']);
  // The storefront never sends the new kind itself: it stays refused (a block kind this Worker does not know drops the site, as before).
  assert.deepEqual(normalizeNavbar({ ...GOOD, site: { ...old, blocks: [{ kind: 'articles', label: 'Artigos', items: [canecas, ecobags] }] } }), CLEAN);
});

test('contract "site": the storefront header passes through with every address on the storefront (www or not -> the store origin); a bad item drops alone; a broken block drops "site" whole, never the navbar', () => {
  const SF = 'https://www.useorigens.com.br';
  const site = {
    journey: { label: 'Sua cidade', menuLabel: 'Encontre aqui a sua cidade', url: SF + '/sul#sua-cidade' },
    states: [{ label: 'Paraná', url: SF + '/sul/pr', badge: 'PR', detail: '399 cidades' }],
    statesMore: SF + '/sul#estados',
    categoriesLabel: 'Categorias',
    categories: [{ label: 'Seu Lugar', url: SF + '/sul/colecoes/seu-lugar', detail: 'Todas as cidades do sul' }, { label: 'Fora', url: 'https://evil.example/x' }],
    bar: [{ label: 'Canecas', url: SF + '/sul#colecao-canecas' }, { label: 'Natal', url: SF + '/sul/colecoes/natal', highlight: { background: '#df4343', text: '#ffffff', underline: 'red' } }],
    blocks: [{ kind: 'primary', label: 'Comprar', items: [{ label: 'Canecas', url: SF + '/sul#colecao-canecas' }] }, { kind: 'regions', label: 'Explorar', items: [] }]
  };
  const out = normalizeNavbar({ ...GOOD, site });
  assert.deepEqual({ ...out, site: undefined }, { ...CLEAN, site: undefined }, 'top/more untouched');
  assert.deepEqual(out.site, {
    journey: { label: 'Sua cidade', menuLabel: 'Encontre aqui a sua cidade', url: 'https://useorigens.com.br/sul#sua-cidade' },
    states: [{ label: 'Paraná', url: 'https://useorigens.com.br/sul/pr', badge: 'PR', detail: '399 cidades' }],
    statesMore: 'https://useorigens.com.br/sul#estados',
    categoriesLabel: 'Categorias',
    categories: [{ label: 'Seu Lugar', url: 'https://useorigens.com.br/sul/colecoes/seu-lugar', detail: 'Todas as cidades do sul' }],
    bar: [{ label: 'Canecas', url: 'https://useorigens.com.br/sul#colecao-canecas' }, { label: 'Natal', url: 'https://useorigens.com.br/sul/colecoes/natal', highlight: { background: '#df4343', text: '#ffffff' } }],
    blocks: [{ kind: 'primary', label: 'Comprar', items: [{ label: 'Canecas', url: 'https://useorigens.com.br/sul#colecao-canecas' }] }]
  });
  for (const broken of [{ ...site, journey: { ...site.journey, url: 'https://evil.example/sul' } }, { ...site, blocks: [{ kind: 'evil', label: 'x', items: [] }] }, { ...site, categories: 'x' }, { ...site, categoriesLabel: '' }, 'x']) {
    const r = normalizeNavbar({ ...GOOD, site: broken });
    assert.deepEqual(r, CLEAN, 'the navbar stays, without "site"');
  }
  assert.deepEqual(normalizeNavbar({ ...GOOD, site: { ...site, journey: { ...site.journey, url: 'http://www.useorigens.com.br/sul' } } }), CLEAN, 'http: refused');
});

test('contract "site.mega": the Produtos menu passes through on its own; every address is the storefront\'s or this store\'s INK product; a bad item drops alone; a broken `mega` drops ITSELF, never the `site`', () => {
  const SF = 'https://www.useorigens.com.br';
  const IMG = (n) => SF + '/_next/image?url=' + encodeURIComponent('https://gcp-images.majestic.ink.rsvcloud.com/images/product_v2/main_image/' + n + '.jpg') + '&w=256&q=70';
  const base = {
    journey: { label: 'Sua cidade', menuLabel: 'Encontre aqui a sua cidade', url: SF + '/sul#sua-cidade' },
    states: [{ label: 'Paraná', url: SF + '/sul/pr', badge: 'PR' }],
    categoriesLabel: 'Categorias',
    categories: [{ label: 'Seu Lugar', url: SF + '/sul/colecoes/seu-lugar' }],
    bar: [],
    blocks: [{ kind: 'primary', label: 'Comprar', items: [{ label: 'Estilos', url: SF + '/sul#estilos' }] }]
  };
  const mega = {
    label: 'Produtos',
    categories: [
      { id: 'seu-lugar', kind: 'places', label: 'Seu Lugar', url: SF + '/sul/colecoes/seu-lugar', detail: 'Todas as cidades do Sul', subcategories: [], places: [{ uf: 'RS', label: 'Rio Grande do Sul', url: SF + '/sul/rs', detail: '497 cidades', cities: [{ label: 'Porto Alegre', url: SF + '/sul/rs/porto-alegre' }, { label: 'Fora', url: 'https://evil.example/x' }] }], thumbs: [{ name: 'Porto Alegre · RS', url: SF + '/sul/rs/porto-alegre', image: IMG('a') }] },
      { id: 'fala-daqui', kind: 'collection', label: 'Fala Daqui', url: SF + '/sul/colecoes/fala-daqui', subcategories: [{ label: 'Dizeres', url: SF + '/sul/colecoes/dizeres', detail: 'Frases' }], places: [], thumbs: [
        { name: 'Produto bom', url: 'https://www.usesul.com.br/usesul/product/produto-bom', image: IMG('b') },
        { name: 'Foto crua', url: 'https://www.usesul.com.br/usesul/product/foto-crua', image: 'https://gcp-images.majestic.ink.rsvcloud.com/images/product_v2/main_image/c.jpg' },
        { name: 'Outro host', url: 'https://www.usesul.com.br/usesul/product/outro-host', image: 'https://evil.example/_next/image?url=' + encodeURIComponent('https://gcp-images.majestic.ink.rsvcloud.com/images/product_v2/x.jpg') + '&w=256&q=70' },
        { name: 'Imagem de fora da INK', url: 'https://www.usesul.com.br/usesul/product/fora', image: SF + '/_next/image?url=' + encodeURIComponent('https://evil.example/x.jpg') + '&w=256&q=70' },
        { name: 'Produto de outra loja', url: 'https://www.usenorte.com.br/usenorte/product/norte', image: IMG('d') }
      ] },
      { id: 'mais-colecoes', kind: 'collection', label: 'Mais coleções', url: null, subcategories: [{ label: 'Pré-treino', url: SF + '/sul/colecoes/pre-treino' }], places: [], thumbs: [] },
      { id: 'sem-nada', kind: 'collection', label: 'Sem nada', url: null, subcategories: [], places: [], thumbs: [] },
      { id: 'EVIL', kind: 'collection', label: 'Id inválido', url: null, subcategories: [{ label: 'x', url: SF + '/sul/x' }], places: [], thumbs: [] }
    ],
    strip: [{ label: 'Natal', url: SF + '/sul/colecoes/natal' }],
    extra: [{ label: 'Personalize', url: SF + '/sul/personalizar' }]
  };
  const out = normalizeNavbar({ ...GOOD, site: { ...base, mega } });
  assert.deepEqual(out.site.blocks, [{ kind: 'primary', label: 'Comprar', items: [{ label: 'Estilos', url: 'https://useorigens.com.br/sul#estilos' }] }], 'the rest of `site` is untouched');
  const m = out.site.mega;
  assert.deepEqual(m.categories.map((c) => c.id), ['seu-lugar', 'fala-daqui', 'mais-colecoes'], 'an empty group and an invalid id leave on their own');
  assert.deepEqual(m.categories[0].places, [{ uf: 'RS', label: 'Rio Grande do Sul', url: 'https://useorigens.com.br/sul/rs', detail: '497 cidades', cities: [{ label: 'Porto Alegre', url: 'https://useorigens.com.br/sul/rs/porto-alegre' }] }]);
  assert.deepEqual(m.categories[0].thumbs, [{ name: 'Porto Alegre · RS', url: 'https://useorigens.com.br/sul/rs/porto-alegre', image: IMG('a') }], 'the image keeps the www host the storefront sent (no extra hop)');
  assert.deepEqual(m.categories[1].thumbs, [{ name: 'Produto bom', url: 'https://www.usesul.com.br/usesul/product/produto-bom', image: IMG('b') }], 'raw INK photos, other hosts, images not of INK and products of another store are dropped, one by one');
  assert.equal(m.categories[2].url, null);
  assert.deepEqual(m.strip, [{ label: 'Natal', url: 'https://useorigens.com.br/sul/colecoes/natal' }]);
  assert.deepEqual(m.extra, [{ label: 'Personalize', url: 'https://useorigens.com.br/sul/personalizar' }]);

  // Without `mega`, or with a broken one, the `site` is exactly what it was before this field existed.
  const without = normalizeNavbar({ ...GOOD, site: base });
  assert.equal('mega' in without.site, false);
  for (const broken of [{ ...mega, label: '' }, { ...mega, categories: 'x' }, { ...mega, categories: [] }, { ...mega, strip: 'x' }, { ...mega, extra: { a: 1 } }, 'x', 7, { label: 'Produtos', categories: [{ id: 'só-lixo' }], strip: [], extra: [] }]) {
    const r = normalizeNavbar({ ...GOOD, site: { ...base, mega: broken } });
    assert.deepEqual(r, without, 'the site stays, without "mega"');
  }
  // The same limits as the contract says: too many categories are cut, never a failure.
  const many = { ...mega, categories: Array.from({ length: 20 }, (_, i) => ({ id: 'c' + i, kind: 'collection', label: 'C' + i, url: SF + '/sul/colecoes/c' + i, subcategories: [], places: [], thumbs: [] })) };
  assert.equal(normalizeNavbar({ ...GOOD, site: { ...base, mega: many } }).site.mega.categories.length, 12);
});

test('site.mega pictures and best sellers: the photo may be a product of the INK, a generated cover (/cache/) or an Uma Penca article (strict rules for each), and `best` is optional and fails on its own', () => {
  const SF = 'https://www.useorigens.com.br';
  const img = (source) => SF + '/_next/image?url=' + encodeURIComponent(source) + '&w=256&q=70';
  const INK = 'https://gcp-images.majestic.ink.rsvcloud.com';
  const UMA = 'https://umapenca.imgix.net/426949/29a74b83-76b8-42a4-a873-f1d3bcab0255.jpg?auto=compress,format&cs=origin&q=65'; // a real URL of the feed
  const base = { journey: { label: 'Sua cidade', menuLabel: 'Encontre aqui a sua cidade', url: SF + '/sul#sua-cidade' }, states: [], categoriesLabel: 'Categorias', categories: [], bar: [], blocks: [] };
  const thumb = (name, source) => ({ name, url: SF + '/sul/canecas', image: img(source) });
  const product = (n, extra = {}) => ({ id: String(n), name: 'Produto ' + n, url: 'https://www.usesul.com.br/usesul/product/produto-' + n, image: img(INK + '/cache/' + 'a'.repeat(31) + n + '.jpg'), price: 'R$ 109,90', ...extra });
  const category = (id, extra) => ({ id, kind: 'collection', label: id, url: null, subcategories: [{ label: 'x', url: SF + '/sul/x' }], places: [], thumbs: [], ...extra });
  const mega = (categories) => ({ label: 'Produtos', categories, strip: [], extra: [] });
  const run = (categories) => normalizeNavbar({ ...GOOD, site: { ...base, mega: mega(categories) } }).site.mega.categories;

  // The pictures: each source with its own rule.
  const sources = [
    ['product of the INK', INK + '/images/product_v2/main_image/67d81d874a33d2ba62d3e853.jpg', true],
    ['generated cover', INK + '/cache/21b550a5c4bb87950eaddd0070490522.jpg', true],
    ['Uma Penca article (with the feed\'s compression query)', UMA, true],
    ['Uma Penca, the other host', 'https://uma-penca.imgix.net/430102/929fff2e-b028-4da9-8ee5-b4f70a89320e.jpg?auto=compress,format', true],
    ['Uma Penca, no query', 'https://umapenca.imgix.net/430103/43c5c881-88bd-4f47-bc6c-4e6f5a19f572.png', true],
    ['cache with a path', INK + '/cache/x/21b550a5c4bb87950eaddd0070490522.jpg', false],
    ['cache that is not a hash', INK + '/cache/../images/secret.jpg', false],
    ['cache of another extension', INK + '/cache/21b550a5c4bb87950eaddd0070490522.svg', false],
    ['imgix of another host', 'https://evil.imgix.net/426949/29a74b83-76b8-42a4-a873-f1d3bcab0255.jpg', false],
    ['Uma Penca with a hash', UMA + '#x', false],
    ['Uma Penca with a space or a quote in the query', 'https://umapenca.imgix.net/426949/29a74b83-76b8-42a4-a873-f1d3bcab0255.jpg?a=b c', false],
    ['Uma Penca with a script in the query', 'https://umapenca.imgix.net/426949/29a74b83-76b8-42a4-a873-f1d3bcab0255.jpg?x=<script>', false],
    ['Uma Penca outside the numbered path', 'https://umapenca.imgix.net/evil/29a74b83-76b8-42a4-a873-f1d3bcab0255.jpg', false],
    ['Uma Penca with a path climbing up', 'https://umapenca.imgix.net/426949/../29a74b83-76b8-42a4-a873-f1d3bcab0255.jpg', false]
  ];
  const thumbs = run([category('c', { thumbs: sources.map(([name, source]) => thumb(name, source)) })])[0].thumbs;
  assert.deepEqual(thumbs.map((t) => t.name), sources.filter((x) => x[2]).map((x) => x[0]), 'only the sources with a rule pass, one by one');

  // `best`: valid cards pass (name, INK page, photo, price, old price only with a price); a bad card leaves ALONE; a bad list is an empty one; the category stays.
  const best = [
    product(1),
    product(2, { price: 'R$ 89,90', listPrice: 'R$ 109,90' }),
    product(3, { listPrice: 'R$ 129,90', price: 'grátis' }),
    product(4, { url: 'https://www.usesul.com.br/usesul/product/produto-4?x=1' }),
    product(5, { image: 'https://evil.example/x.jpg' }),
    product(6, { id: 'a b' }),
    product(7, { url: 'https://www.usenorte.com.br/usenorte/product/norte' }),
    product(8, { name: '' }),
    null
  ];
  const [withBest] = run([category('b', { subcategories: [], best, bestRanked: true })]);
  assert.deepEqual(withBest.best.map((p) => p.id), ['1', '2', '3'], 'the bad cards leave one by one (a query on the product, a photo of another host, a bad id, another store, no name)');
  assert.deepEqual(withBest.best[1], { id: '2', name: 'Produto 2', url: 'https://www.usesul.com.br/usesul/product/produto-2', image: img(INK + '/cache/' + 'a'.repeat(31) + '2.jpg'), price: 'R$ 89,90', listPrice: 'R$ 109,90' });
  assert.equal(withBest.bestRanked, true);
  assert.equal('price' in withBest.best[2], false, 'a price that is not a price is dropped, and so is the old price that came with it');
  assert.equal('listPrice' in withBest.best[2], false);
  const many = run([category('m', { subcategories: [], best: Array.from({ length: 12 }, (_, i) => product(i + 1)) })])[0];
  assert.equal(many.best.length, 6, 'at most six cards');
  for (const broken of ['x', 7, { a: 1 }, [null, 1, 'x']]) {
    const [kept] = run([category('k', { best: broken })]);
    assert.equal(kept.id, 'k', 'the category stays');
    assert.equal('best' in kept, false, 'a broken list is no list: nothing for the loader to read');
  }
  assert.equal('bestRanked' in run([category('n', { best: [] })])[0], false, 'no cards, no flag');
  assert.equal(run([category('p', { subcategories: [], best: [product(1)] })])[0].bestRanked, false, 'ranked is a boolean true or nothing');
});
