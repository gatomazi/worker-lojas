import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { STORES, withInkDomain } from '../src/stores.js';
import {
  parsePortao, gateCandidate, isBypassed, issueCookie, hasValidCookie, setCookie, evaluate, handlePortao, GATE_HTML, GATE_SCRIPT, PROBE_TAG, PORTAO_COOKIE, PORTAO_TTL_S, PORTAO_PATH
} from '../src/portao.js';

// Portão contra raspagem: as funções puras (sem Worker). O Worker de ponta a ponta está em portao.workerd.test.js.
const store = withInkDomain(STORES.sul, 'next').store;
const HOST = 'https://' + store.inkHost;
const PDP = HOST + store.inkBase + '/product/camiseta-bage';
const SECRET = 'segredo-de-teste-com-32-caracteres!';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';
const OPERA_HEADER = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36 OPR/80.0.0.0';

const req = (url = PDP, headers = {}, cf, method = 'GET') => {
  const request = new Request(url, { method, headers });
  if (cf) Object.defineProperty(request, 'cf', { value: cf });
  return request;
};
const nav = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'user-agent': CHROME };

test('PORTAO_MODE: ausente, off e valores inválidos desligam; on exige o segredo; on:N só de 1 a 100', () => {
  assert.deepEqual(parsePortao({}), { mode: 'off', status: 'off', percent: 0, key: null });
  assert.equal(parsePortao({ PORTAO_MODE: 'off' }).status, 'off');
  for (const bad of ['ON', 'sim', 'on:0', 'on:101', 'dry-run:10', 'on:', 1, true, 'on:2.5']) assert.deepEqual([parsePortao({ PORTAO_MODE: bad, PORTAO_SECRET: SECRET }).mode, parsePortao({ PORTAO_MODE: bad, PORTAO_SECRET: SECRET }).status], ['off', 'invalid'], String(bad));
  assert.equal(parsePortao({ PORTAO_MODE: 'on' }).status, 'no-secret');
  assert.equal(parsePortao({ PORTAO_MODE: 'on', PORTAO_SECRET: 'curto' }).mode, 'off');
  const on = parsePortao({ PORTAO_MODE: 'on', PORTAO_SECRET: SECRET });
  assert.deepEqual([on.mode, on.status, on.percent, on.key], ['on', 'ok', 100, SECRET]);
  assert.equal(parsePortao({ PORTAO_MODE: ' on:25 ', PORTAO_SECRET: SECRET }).percent, 25);
  const dry = parsePortao({ PORTAO_MODE: 'dry-run' });
  assert.deepEqual([dry.mode, dry.status, dry.key], ['dry-run', 'ok', null]); // o dry-run não precisa de segredo
});

test('só a 1ª abertura de uma página de produto por um navegador é candidata', () => {
  assert.equal(gateCandidate(req(PDP, nav), new URL(PDP), store), true);
  assert.equal(gateCandidate(req(PDP, { 'user-agent': CHROME }), new URL(PDP), store), true); // sem Sec-Fetch (cliente que não os manda) também
  assert.equal(gateCandidate(req(PDP + '?utm_source=ig&origens_r=sul', nav), new URL(PDP + '?utm_source=ig'), store), true);
  const no = [
    ['POST', req(PDP, nav, undefined, 'POST')],
    ['HEAD', req(PDP, nav, undefined, 'HEAD')],
    ['Turbo-Frame', req(PDP, { ...nav, 'turbo-frame': 'x' })],
    ['Turbo Drive', req(PDP, { ...nav, 'x-turbo-request-id': 'abc' })],
    ['prefetch', req(PDP, { ...nav, 'sec-purpose': 'prefetch' })],
    ['fetch/XHR', req(PDP, { ...nav, 'sec-fetch-mode': 'cors' })],
    ['iframe', req(PDP, { ...nav, 'sec-fetch-dest': 'iframe' })],
    ['home', req(HOST + store.inkBase, nav)],
    ['carrinho', req(HOST + store.inkBase + '/cart', nav)],
    ['checkout', req(HOST + store.inkBase + '/checkout/payment_methods', nav)],
    ['subcaminho do produto', req(PDP + '/extra', nav)]
  ];
  for (const [name, request] of no) assert.equal(gateCandidate(request, new URL(request.url), store), false, name);
});

test('Google, Meta e Railway (ASN) e os pré-visualizadores de link nunca passam pelo portão', () => {
  for (const asn of [15169, 32934, 400940]) assert.equal(isBypassed(req(PDP, nav, { asn })), true, String(asn));
  assert.equal(isBypassed(req(PDP, nav, { asn: 28573 })), false); // operadora comum
  assert.equal(isBypassed(req(PDP, nav, { asn: 14618 })), false); // Amazon: a farm usa
  assert.equal(isBypassed(req(PDP, nav)), false); // sem request.cf
  // Bing: o ASN 8075 é também Azure; só vale com o User-Agent do Bing
  assert.equal(isBypassed(req(PDP, { 'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' }, { asn: 8075 })), true);
  assert.equal(isBypassed(req(PDP, nav, { asn: 8075 })), false);
  // pré-visualizador: UA conhecido SEM Sec-Fetch-Mode navigate; com ele (navegador de verdade com UA falso) não vale
  assert.equal(isBypassed(req(PDP, { 'user-agent': 'TelegramBot (like TwitterBot)' })), true);
  assert.equal(isBypassed(req(PDP, { 'user-agent': 'Twitterbot/1.0' })), true);
  assert.equal(isBypassed(req(PDP, { 'user-agent': 'Googlebot/2.1' }, { asn: 14618 })), true);
  assert.equal(isBypassed(req(PDP, { 'user-agent': 'Twitterbot/1.0', 'sec-fetch-mode': 'navigate' })), false);
  assert.equal(isBypassed(req(PDP, { 'user-agent': CHROME })), false);
});

test('cookie: assinado, preso ao User-Agent, com validade e à prova de adulteração', async () => {
  const now = Date.parse('2026-12-11T15:00:00Z');
  const value = await issueCookie(SECRET, CHROME, now);
  assert.match(value, /^v1\.\d{10}\.[A-Za-z0-9_-]{43}$/);
  const withCookie = (v, ua = CHROME) => req(PDP, { cookie: 'a=1; ' + PORTAO_COOKIE + '=' + v + '; b=2', 'user-agent': ua });
  assert.equal(await hasValidCookie(withCookie(value), SECRET, now + 1000), true);
  assert.equal(await hasValidCookie(withCookie(value), SECRET, now + (PORTAO_TTL_S - 5) * 1000), true);
  assert.equal(await hasValidCookie(withCookie(value), SECRET, now + (PORTAO_TTL_S + 5) * 1000), false, 'vencido');
  assert.equal(await hasValidCookie(withCookie(value), SECRET, now - 400 * 1000), false, 'emitido no futuro');
  assert.equal(await hasValidCookie(withCookie(value, IPHONE), SECRET, now + 1000), false, 'outro User-Agent');
  assert.equal(await hasValidCookie(withCookie(value), 'outro-segredo-com-bastantes-caracteres', now + 1000), false, 'outro segredo');
  assert.equal(await hasValidCookie(withCookie(value), null, now + 1000), false, 'sem segredo');
  const [v, iat, sig] = value.split('.');
  const forged = [v, String(Number(iat) + 60), sig].join('.');
  assert.equal(await hasValidCookie(withCookie(forged), SECRET, now + 1000), false, 'emissão alterada');
  for (const junk of ['', 'v1', 'v2.' + iat + '.' + sig, 'v1.abc.' + sig, 'v1.' + iat + '.', 'v1.' + iat + '.' + sig + '.x', 'v1.' + iat + '.@@@']) {
    assert.equal(await hasValidCookie(withCookie(junk), SECRET, now + 1000), false, junk);
  }
  assert.equal(await hasValidCookie(req(PDP, { 'user-agent': CHROME }), SECRET, now), false, 'sem cookie');
  assert.match(setCookie(value), /^uo_portao=v1\.\d+\.\S+; Max-Age=604800; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
});

test('conferência: português passa; inglês, automação, User-Agent diferente e celular sem toque reprovam', () => {
  const ok = { l: 'pt-BR,pt,en-US', w: false, t: 0, u: CHROME };
  assert.deepEqual(evaluate(ok, CHROME), []);
  assert.deepEqual(evaluate({ ...ok, l: 'en-US,pt-BR' }, CHROME), [], 'inglês primeiro, português na lista: passa');
  assert.deepEqual(evaluate({ ...ok, l: 'pt' }, CHROME), []);
  assert.deepEqual(evaluate({ ...ok, l: 'pt_BR' }, CHROME), []);
  assert.deepEqual(evaluate({ ...ok, l: 'en-US' }, CHROME), ['idioma']);
  assert.deepEqual(evaluate({ ...ok, l: '' }, CHROME), ['idioma']);
  assert.deepEqual(evaluate({ ...ok, l: 'ptolemaic' }, CHROME), ['idioma'], 'só "pt" ou "pt-"');
  assert.deepEqual(evaluate({ ...ok, w: true }, CHROME), ['webdriver']);
  // o caso medido em 11/12: o cabeçalho diz Opera (a regra 9 a isenta), o JavaScript do navegador diz Chrome
  assert.deepEqual(evaluate({ ...ok, u: CHROME }, OPERA_HEADER), ['user-agent', 'toque']);
  assert.deepEqual(evaluate({ ...ok, u: OPERA_HEADER, t: 5 }, OPERA_HEADER), []);
  assert.deepEqual(evaluate({ ...ok, u: IPHONE, t: 0 }, IPHONE), ['toque']);
  assert.deepEqual(evaluate({ ...ok, u: IPHONE, t: 5 }, IPHONE), []);
  assert.deepEqual(evaluate({ ...ok, u: IPHONE + ' ', t: 5 }, ' ' + IPHONE), [], 'espaços nas pontas não contam');
  assert.deepEqual(evaluate({ l: 'en', w: true }, CHROME), ['idioma', 'webdriver', 'user-agent']);
  assert.deepEqual(evaluate(null, CHROME), ['idioma', 'user-agent']);
});

// ── POST /__origens/portao ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const ON = { mode: 'on', status: 'ok', percent: 100, key: SECRET };
const DRY = { mode: 'dry-run', status: 'ok', percent: 100, key: null };
const post = (body, headers = {}, cf = { asn: 28573, country: 'BR' }) => {
  const request = new Request(HOST + PORTAO_PATH, { method: 'POST', headers: { 'content-type': 'application/json', origin: HOST, 'user-agent': CHROME, referer: PDP, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  Object.defineProperty(request, 'cf', { value: cf });
  return request;
};
const run = async (request, cfg = ON) => { const logs = []; const response = await handlePortao(request, new URL(request.url), cfg, (level, event, fields) => logs.push({ level, event, ...fields })); return { response, logs }; };
const GOOD = { m: 'auto', l: 'pt-BR,pt', w: false, t: 0, u: CHROME, h: 'www.google.com' };

test('auto aprovado grava o cookie assinado; reprovado devolve ok:false sem cookie e sem dizer o motivo', async () => {
  const pass = await run(post(GOOD));
  assert.equal(pass.response.status, 200);
  assert.deepEqual(await pass.response.json(), { ok: true });
  assert.equal(pass.response.headers.get('cache-control'), 'no-store');
  const cookie = pass.response.headers.get('set-cookie');
  assert.match(cookie, /^uo_portao=v1\./);
  assert.equal(await hasValidCookie(req(PDP, { cookie: cookie.split(';')[0], 'user-agent': CHROME }), SECRET), true);
  assert.deepEqual(pass.logs.map((l) => [l.event, l.ok, l.reasons.join(',')]), [['portao-auto', true, '']]);

  const fail = await run(post({ ...GOOD, l: 'en-US' }));
  assert.equal(fail.response.headers.get('set-cookie'), null);
  assert.deepEqual(await fail.response.json(), { ok: false });
  assert.deepEqual(fail.logs.map((l) => l.reasons), [['idioma']]);
});

test('o toque em "Continuar" sempre grava o cookie; o motivo só vai para o log', async () => {
  const { response, logs } = await run(post({ ...GOOD, m: 'click', l: 'en-US' }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /^uo_portao=/);
  assert.deepEqual(logs.map((l) => [l.event, l.ok, l.reasons]), [['portao-click', false, ['idioma']]]);
});

test('o log não leva IP, cookie, URL nem User-Agent; leva só veredito, campanha, origem, ASN e país', async () => {
  const { logs } = await run(post(GOOD, { referer: PDP + '?utm_source=ig&fbclid=ABC', cookie: 'sessao=SEGREDO' }));
  const text = JSON.stringify(logs);
  for (const leak of ['SEGREDO', 'fbclid', 'ABC', 'Mozilla', 'camiseta-bage']) assert.ok(!text.includes(leak), leak);
  assert.deepEqual(Object.keys(logs[0]).sort(), ['asn', 'bot_management', 'campaign', 'country', 'event', 'level', 'mode', 'ok', 'reasons', 'ref']);
  assert.equal(logs[0].campaign, true);
  assert.equal(logs[0].asn, 28573);
  assert.equal((await run(post(GOOD))).logs[0].campaign, false);
  // o navegador diz se a URL tem campanha (a política de referenciador da INK pode tirar a query do Referer); sem `c`, vale o Referer
  assert.equal((await run(post({ ...GOOD, c: true }))).logs[0].campaign, true, 'c do navegador, Referer sem query');
  assert.equal((await run(post({ ...GOOD, c: false }, { referer: PDP + '?utm_source=ig' }))).logs[0].campaign, false, 'c do navegador manda');
  assert.equal((await run(post({ ...GOOD, c: 'sim' }, { referer: PDP + '?gclid=1' }))).logs[0].campaign, true, 'c que não é booleano cai no Referer');
});

test('dry-run só registra: nunca grava cookie, mesmo no auto aprovado', async () => {
  for (const m of ['probe', 'auto', 'click']) {
    const { response, logs } = await run(post({ ...GOOD, m }), DRY);
    assert.equal(response.status, 204, m);
    assert.equal(response.headers.get('set-cookie'), null, m);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].mode, 'dry-run');
  }
  const probeOn = await run(post({ ...GOOD, m: 'probe' }), ON);
  assert.equal(probeOn.response.status, 204);
  assert.equal(probeOn.response.headers.get('set-cookie'), null);
});

test('pedidos inválidos: método, origem, corpo, tamanho e tipo de mensagem', async () => {
  assert.equal((await run(new Request(HOST + PORTAO_PATH))).response.status, 405);
  assert.equal((await run(post(GOOD, { origin: 'https://outro.example' }))).response.status, 403);
  assert.equal((await run(post('{não é json'))).response.status, 400);
  assert.equal((await run(post({ ...GOOD, m: 'x' }))).response.status, 400);
  assert.equal((await run(post({ ...GOOD, h: 'a'.repeat(3000) }))).response.status, 413);
  // sem Origin (alguns navegadores omitem no sendBeacon do mesmo site) é aceito
  const noOrigin = new Request(HOST + PORTAO_PATH, { method: 'POST', headers: { 'user-agent': CHROME }, body: JSON.stringify({ ...GOOD, m: 'probe' }) });
  assert.equal((await run(noOrigin, DRY)).response.status, 204);
  const long = await run(post({ ...GOOD, m: 'probe', h: 'a'.repeat(200) }), DRY);
  assert.equal(long.logs[0].ref.length, 60, 'o host de origem entra no log com no máximo 60 caracteres');
});

// ── a página e o script do navegador ─────────────────────────────────────────────────────────────────────────────────────────────────
test('a página do portão: sem GA4/pixel/INK, fora dos buscadores e com script ES5 que compila', () => {
  assert.match(GATE_HTML, /<meta name="robots" content="noindex,nofollow">/);
  assert.match(GATE_HTML, /<html lang="pt-BR">/);
  for (const forbidden of ['gtag', 'googletagmanager', 'fbq', 'clarity', 'tiktok', 'useorigens.com.br/api']) assert.ok(!GATE_HTML.toLowerCase().includes(forbidden), forbidden);
  assert.doesNotThrow(() => new vm.Script(GATE_SCRIPT));
  assert.doesNotMatch(GATE_SCRIPT, /=>|`|\bconst\b|\blet\b|\basync\b|\bawait\b/, 'ES5: roda em Safari antigo');
  const inline = /<script>([\s\S]*)<\/script>/.exec(GATE_HTML)[1];
  assert.equal(inline, GATE_SCRIPT);
  const probe = /<script data-use-origens-portao>([\s\S]*)<\/script>/.exec(PROBE_TAG)[1];
  assert.doesNotThrow(() => new vm.Script(probe));
  assert.doesNotMatch(probe, /=>|`|\bconst\b|\blet\b|\basync\b|\bawait\b/);
});

// Executa o script do portão num "navegador" mínimo: elementos, navigator, fetch, location e sessionStorage de mentira.
function browser({ search = '?utm_source=ig', languages = ['pt-BR', 'pt'], webdriver = false, touch = 0, ua = CHROME, replies = [{ ok: true }], referrer = 'https://www.google.com/', stored = null, rejectFetch = false } = {}) {
  const calls = { fetch: [], replace: [] };
  const el = (id) => ({ id, hidden: false, textContent: '', disabled: false, handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; }, focus() { this.focused = true; } });
  const els = { 'uo-b': el('uo-b'), 'uo-s': el('uo-s'), 'uo-w': el('uo-w') };
  els['uo-b'].hidden = true;
  const store = new Map(stored ? [['uo_portao_t', stored]] : []);
  const sandbox = {
    navigator: { languages, language: languages[0], webdriver, maxTouchPoints: touch, userAgent: ua },
    document: { getElementById: (id) => els[id], referrer },
    location: { href: PDP + search, search, replace: (href) => calls.replace.push(href) },
    sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
    fetch: (url, init) => { calls.fetch.push({ url, init, body: JSON.parse(init.body) }); return rejectFetch ? Promise.reject(new Error('rede')) : Promise.resolve({ json: () => Promise.resolve(replies.shift() ?? { ok: false }) }); },
    URL, JSON, Array, Number, Date, String
  };
  vm.runInNewContext(GATE_SCRIPT, sandbox);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return { calls, els, settle, store };
}

test('script: conferência aprovada recarrega a MESMA URL (utm e origens_r intactos) e manda o que o navegador diz de si', async () => {
  const b = browser({ languages: ['pt-BR', 'en'], touch: 5, ua: IPHONE });
  await b.settle();
  assert.equal(b.calls.fetch.length, 1);
  assert.equal(b.calls.fetch[0].url, PORTAO_PATH);
  assert.equal(b.calls.fetch[0].init.method, 'POST');
  assert.equal(b.calls.fetch[0].init.credentials, 'same-origin');
  assert.deepEqual(b.calls.fetch[0].body, { m: 'auto', l: 'pt-BR,en', w: false, t: 5, u: IPHONE, h: 'www.google.com', c: true });
  assert.deepEqual(b.calls.replace, [PDP + '?utm_source=ig']);
  const plain = browser({ search: '?origens_r=sul&variant=9' });
  await plain.settle();
  assert.equal(plain.calls.fetch[0].body.c, false, 'origens_r não é campanha');
  for (const q of ['?fbclid=x', '?a=1&gclid=y', '?ttclid=z', '?utm_medium=cpc']) { const withCampaign = browser({ search: q }); await withCampaign.settle(); assert.equal(withCampaign.calls.fetch[0].body.c, true, q); }
});

test('script: reprovada mostra o botão (sem recarregar); o toque de verdade envia click e recarrega; clique sintético é ignorado', async () => {
  const b = browser({ languages: ['en-US'], replies: [{ ok: false }, { ok: true }], referrer: '' });
  await b.settle();
  assert.equal(b.calls.replace.length, 0);
  assert.equal(b.els['uo-b'].hidden, false);
  assert.equal(b.els['uo-w'].hidden, true);
  assert.equal(b.calls.fetch[0].body.h, '');
  b.els['uo-b'].handlers.click({ isTrusted: false });
  await b.settle();
  assert.equal(b.calls.fetch.length, 1, 'clique sintético não envia');
  b.els['uo-b'].handlers.click({ isTrusted: true });
  await b.settle();
  assert.equal(b.calls.fetch[1].body.m, 'click');
  assert.deepEqual(b.calls.replace, [PDP + '?utm_source=ig']);
});

test('script: falha de rede ou de resposta cai no botão; automação (webdriver) é enviada como tal', async () => {
  const down = browser({ rejectFetch: true });
  await down.settle();
  assert.equal(down.els['uo-b'].hidden, false);
  assert.equal(down.calls.replace.length, 0);
  const bot = browser({ webdriver: true, replies: [{ ok: false }] });
  await bot.settle();
  assert.equal(bot.calls.fetch[0].body.w, true);
});

test('script: se o cookie não pega (voltou ao portão em menos de 15 s), avisa em vez de entrar em laço', async () => {
  const b = browser({ stored: String(Date.now() - 3000) });
  await b.settle();
  assert.equal(b.calls.replace.length, 0);
  assert.match(b.els['uo-s'].textContent, /cookies/);
  const later = browser({ stored: String(Date.now() - 60000) });
  await later.settle();
  assert.equal(later.calls.replace.length, 1);
});
