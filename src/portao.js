// Portão contra a raspagem das páginas de produto da INK (docs/portao-raspador.md).
//
// O problema: a farm de raspagem abre as páginas de produto em navegadores de verdade (o JavaScript roda, o GA4 e o contador de visitas da INK contam),
// e as regras da Cloudflare só enxergam o que ela manda NA REQUISIÇÃO (cabeçalhos), que ela falsifica: User-Agent "Opera" (a regra isenta OPR/), Referer do
// nosso www, Accept-Language pt-BR. Já o que o navegador diz POR DENTRO (navigator.language, navigator.userAgent, navigator.webdriver) ela não disfarça: no GA4
// 99,5% das sessões de 11/12 são "English", e o cliente que compra é 100% português.
//
// Como funciona: a PRIMEIRA abertura de uma página de produto por um navegador sem o cookie do portão recebe uma página mínima (sem GA4, sem scripts da
// INK, sem cache) cujo script manda ao Worker o que o navegador diz de si; o Worker confere com os cabeçalhos da requisição e, se bater (idioma português,
// sem automação, mesmo User-Agent por dentro e por fora), grava um cookie assinado (HMAC, preso ao User-Agent) e a página recarrega a mesma URL: o cliente
// só percebe uma volta a mais, uma vez por semana. Quem não passa na conferência automática (celular em inglês, por exemplo) vê um botão "Continuar": um
// toque e entra. NINGUÉM é bloqueado: o portão só tira da farm a abertura automática, que não gera mais visita contada.
//
// Estados (segredo PORTAO_MODE do Worker; ausente = desligado):
//   "off" | ausente   nada acontece
//   "dry-run"         o portão NÃO aparece; a página da INK sai como sempre com um sinalizador que só manda ao log o resultado da conferência (para medir)
//   "on" | "on:25"    o portão aparece (em 25% das aberturas sem cookie, no segundo caso); exige PORTAO_SECRET (≥ 16 caracteres), senão fica desligado
// Falha ABERTA: qualquer erro nosso entrega a página da INK. O Google, a Meta e o Railway (ASN) e os pré-visualizadores de link nunca passam por aqui.
import { productPagePattern } from './stores.js';

export const PORTAO_PATH = '/__origens/portao';
export const PORTAO_COOKIE = 'uo_portao';
export const PORTAO_TTL_S = 7 * 24 * 60 * 60;
const SKEW_S = 300;
const MAX_BODY = 2048;
const MIN_SECRET = 16;

// ASN que nunca passam pelo portão (os mesmos das regras da zona): Google (Googlebot, Merchant), Meta (pré-visualização e revisão de anúncios) e o Railway (o storefront).
export const BYPASS_ASNS = [15169, 32934, 400940];
const BING_ASN = 8075; // Microsoft inclui o Azure: só vale junto com o User-Agent do Bing
const BING_UA = /bingbot|BingPreview|msnbot/i;
// Pré-visualizadores de link e buscadores: não são navegadores. Só valem SEM `Sec-Fetch-Mode: navigate` (um navegador de verdade sempre o manda).
const PREVIEW_UA = /facebookexternalhit|meta-external|WhatsApp|Twitterbot|TelegramBot|LinkedInBot|Slackbot|Discordbot|Pinterest|Applebot|Googlebot|Google-InspectionTool|Storebot-Google|AdsBot-Google|Mediapartners-Google|GoogleOther|bingbot|BingPreview|SkypeUriPreview|redditbot|Embedly|vkShare/i;
const MOBILE_UA = /iPhone|iPod|Android[^)]*Mobile|\bMobile\b/;

const enc = new TextEncoder();

// PORTAO_MODE: "off" | "dry-run" | "on" | "on:<1..100>". Qualquer outro valor = desligado e status "invalid"; "on" sem PORTAO_SECRET = desligado e "no-secret".
export function parsePortao(env) {
  const off = (status) => ({ mode: 'off', status, percent: 0, key: null });
  const raw = env?.PORTAO_MODE;
  if (raw === undefined || raw === null || raw === '') return off('off');
  if (typeof raw !== 'string') return off('invalid');
  const m = /^(off|dry-run|on)(?::(\d{1,3}))?$/.exec(raw.trim());
  if (!m) return off('invalid');
  const percent = m[2] === undefined ? 100 : Number(m[2]);
  if (m[2] !== undefined && (m[1] !== 'on' || percent < 1 || percent > 100)) return off('invalid');
  if (m[1] === 'off') return off('off');
  const key = typeof env.PORTAO_SECRET === 'string' && env.PORTAO_SECRET.length >= MIN_SECRET ? env.PORTAO_SECRET : null;
  if (m[1] === 'on' && !key) return off('no-secret');
  return { mode: m[1], status: 'ok', percent, key };
}

// Só a PRIMEIRA abertura de uma página de produto por um navegador: GET, sem Turbo (a navegação interna da INK), sem prefetch e sem sub-requisição (fetch/XHR).
export function gateCandidate(request, url, store) {
  if (request.method !== 'GET' || !productPagePattern(store).test(url.pathname)) return false;
  const h = request.headers;
  if (h.has('turbo-frame') || h.has('x-turbo-request-id')) return false;
  const purpose = (h.get('sec-purpose') || h.get('purpose') || '').toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('prerender')) return false;
  const mode = (h.get('sec-fetch-mode') || '').toLowerCase();
  const dest = (h.get('sec-fetch-dest') || '').toLowerCase();
  if ((mode && mode !== 'navigate') || (dest && dest !== 'document')) return false;
  return true;
}

export function isBypassed(request) {
  const asn = Number(request.cf?.asn);
  if (BYPASS_ASNS.includes(asn)) return true;
  const ua = request.headers.get('user-agent') || '';
  if (asn === BING_ASN && BING_UA.test(ua)) return true;
  const navigates = (request.headers.get('sec-fetch-mode') || '').toLowerCase() === 'navigate';
  return !navigates && PREVIEW_UA.test(ua);
}

// ── cookie assinado ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const b64url = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hmacKey = (secret, usages) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usages);
async function uaTag(ua) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(ua)));
  return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const message = async (iat, ua) => 'v1.' + iat + '.' + (await uaTag(ua));

/** Valor do cookie: `v1.<emitido em s>.<assinatura>`; a assinatura cobre a emissão e o hash do User-Agent da requisição. */
export async function issueCookie(secret, ua, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret, ['sign']), enc.encode(await message(iat, ua)));
  return 'v1.' + iat + '.' + b64url(signature);
}

export const setCookie = (value) => PORTAO_COOKIE + '=' + value + '; Max-Age=' + PORTAO_TTL_S + '; Path=/; Secure; HttpOnly; SameSite=Lax';

/** O cookie do portão está presente, é desta versão, não venceu e foi assinado por nós para ESTE User-Agent? (verificação em tempo constante) */
export async function hasValidCookie(request, secret, now = Date.now()) {
  if (!secret) return false;
  const found = new RegExp('(?:^|;\\s*)' + PORTAO_COOKIE + '=([^;\\s]+)').exec(request.headers.get('cookie') || '');
  const parts = found ? found[1].split('.') : [];
  if (parts.length !== 3 || parts[0] !== 'v1' || !/^\d{9,11}$/.test(parts[1])) return false;
  const age = Math.floor(now / 1000) - Number(parts[1]);
  if (age > PORTAO_TTL_S || age < -SKEW_S) return false;
  try {
    return await crypto.subtle.verify('HMAC', await hmacKey(secret, ['verify']), fromB64url(parts[2]), enc.encode(await message(parts[1], request.headers.get('user-agent') || '')));
  } catch (_) {
    return false;
  }
}

// ── a conferência ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * O que o navegador disse de si (`l` idiomas, `w` webdriver, `t` pontos de toque, `u` navigator.userAgent) contra o cabeçalho da requisição.
 * Devolve os motivos de reprovação (vazio = passa). O idioma vale se QUALQUER um dos idiomas do navegador for português.
 */
export function evaluate(payload, headerUa) {
  const reasons = [];
  const languages = String(payload?.l ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!languages.some((l) => /^pt(-|_|$)/i.test(l))) reasons.push('idioma');
  if (payload?.w === true) reasons.push('webdriver');
  if (typeof payload?.u !== 'string' || payload.u.trim() !== String(headerUa || '').trim()) reasons.push('user-agent');
  if (MOBILE_UA.test(headerUa || '') && !(Number(payload?.t) > 0)) reasons.push('toque');
  return reasons;
}

const hasCampaign = (referer) => {
  try { return /(^|&)(utm_[a-z]+|fbclid|gclid|ttclid)=/.test(new URL(referer).search.slice(1)); } catch (_) { return false; }
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/**
 * POST /__origens/portao com `{ m: "auto" | "click" | "probe", l, w, t, u, h }`.
 *   auto   confere sozinho: passou = cookie; não passou = { ok: false } (a página mostra o botão)
 *   click  o toque no botão "Continuar": cookie sempre (o motivo da reprovação só vai para o log)
 *   probe  (dry-run) só registra o resultado; nada é gravado
 * Os logs não levam IP, cookie nem URL: só o veredito, a campanha (sim/não), o ASN, o país e o host de origem.
 */
export async function handlePortao(request, url, cfg, log) {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return json({ error: 'forbidden' }, 403);
  let payload;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: 'too-large' }, 413);
    payload = JSON.parse(text);
  } catch (_) {
    return json({ error: 'bad-request' }, 400);
  }
  const kind = payload?.m;
  if (kind !== 'auto' && kind !== 'click' && kind !== 'probe') return json({ error: 'bad-request' }, 400);
  const reasons = evaluate(payload, request.headers.get('user-agent'));
  log('log', 'portao-' + kind, {
    ok: reasons.length === 0,
    reasons,
    campaign: typeof payload.c === 'boolean' ? payload.c : hasCampaign(request.headers.get('referer') || ''),
    ref: typeof payload.h === 'string' ? payload.h.slice(0, 60) : '',
    asn: request.cf?.asn ?? null,
    country: request.cf?.country ?? null,
    bot_management: Boolean(request.cf?.botManagement),
    mode: cfg.mode
  });
  if (kind === 'probe' || cfg.mode !== 'on' || !cfg.key) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (kind === 'auto' && reasons.length > 0) return json({ ok: false });
  const value = await issueCookie(cfg.key, request.headers.get('user-agent') || '');
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  headers.append('Set-Cookie', setCookie(value));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

// ── a página do portão ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Sem GA4, sem pixel, sem script da INK, sem cache, fora dos buscadores. O script é ES5 (Safari antigo). A volta (`location.replace`) mantém utm, fbclid e
// origens_r; o referenciador externo da primeira abertura vira o da própria loja (o GA4 a conta como direta): custo conhecido, as campanhas pagas seguem pela URL.
// `c`: a URL da página tem campanha (utm_*, fbclid, gclid, ttclid)? Vem do navegador porque o Referer do POST depende da política de referenciador da INK e pode
// chegar sem a query: sem isto a medida "reprovação entre cliques de anúncio" do dry-run ficaria cega.
const SIGNALS = "function sig(k){var l='';try{l=(n.languages&&n.languages.length?Array.prototype.slice.call(n.languages):[n.language||'']).join(',')}catch(e){}" +
  "var h='';try{h=new URL(document.referrer).hostname.slice(0,60)}catch(e){}" +
  "var c=false;try{c=/[?&](utm_[a-z_]+|fbclid|gclid|ttclid)=/.test(location.search)}catch(e){}" +
  "return JSON.stringify({m:k,l:l,w:n.webdriver===true,t:n.maxTouchPoints||0,u:n.userAgent||'',h:h,c:c})}";
export const GATE_SCRIPT = "(function(){var n=navigator,b=document.getElementById('uo-b'),s=document.getElementById('uo-s'),w=document.getElementById('uo-w');" + SIGNALS +
  "function send(k){return fetch('" + PORTAO_PATH + "',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:sig(k)}).then(function(r){return r.json()})}" +
  "function go(){var t=0;try{t=Number(sessionStorage.getItem('uo_portao_t')||0);sessionStorage.setItem('uo_portao_t',String(Date.now()))}catch(e){}" +
  "if(t&&Date.now()-t<15000){w.hidden=true;b.hidden=true;s.textContent='Ative os cookies do navegador para continuar.';return}location.replace(location.href)}" +
  "function ask(){w.hidden=true;s.textContent='Confirme para continuar para a loja.';b.hidden=false;b.focus()}" +
  "b.addEventListener('click',function(e){if(e.isTrusted===false)return;b.disabled=true;send('click').then(function(r){if(r&&r.ok)go();else b.disabled=false},function(){b.disabled=false})});" +
  "send('auto').then(function(r){if(r&&r.ok)go();else ask()},ask)})();";

export const GATE_HTML = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<meta name="robots" content="noindex,nofollow"><title>Use Origens</title><style>' +
  'html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#f6f1e7;color:#2f3426;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
  'main{text-align:center;padding:24px;max-width:360px}h1{font-size:20px;margin:0 0 8px;letter-spacing:.02em}p{margin:0 0 16px}' +
  'button{font:inherit;font-weight:600;color:#fff;background:#4d543d;border:0;border-radius:8px;padding:12px 28px;cursor:pointer}button:disabled{opacity:.6}' +
  '.w{width:28px;height:28px;margin:0 auto;border:3px solid #d6ba8d;border-top-color:#4d543d;border-radius:50%;animation:r .8s linear infinite}@keyframes r{to{transform:rotate(360deg)}}' +
  '[hidden]{display:none}</style></head><body><main><h1>Use Origens</h1><p id="uo-s">Só um instante…</p><div class="w" id="uo-w" role="status" aria-label="Carregando"></div>' +
  '<button id="uo-b" type="button" hidden>Continuar para a loja</button><noscript><p>Ative o JavaScript do navegador para continuar.</p></noscript></main><script>' + GATE_SCRIPT + '</script></body></html>';

export const gatePage = () => new Response(GATE_HTML, {
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store, private', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'same-origin' }
});

// ── dry-run: o sinalizador na página da INK ─────────────────────────────────────────────────────────────────────────────────────────────
// Roda depois do carregamento, manda UM sinal por página (sendBeacon) e não toca em nada da página.
export const PROBE_TAG = '<script data-use-origens-portao>(function(){var n=navigator;' + SIGNALS +
  "function send(){try{n.sendBeacon('" + PORTAO_PATH + "',new Blob([sig('probe')],{type:'application/json'}))}catch(e){}}" +
  "if(document.readyState==='complete')setTimeout(send,500);else window.addEventListener('load',function(){setTimeout(send,500)})})();</script>";

class ProbeInjector {
  element(body) { body.onEndTag((end) => { end.before(PROBE_TAG, { html: true }); }); }
}

/** Página de produto HTML da INK + o sinalizador do dry-run no fim do <body>; qualquer outra resposta passa intacta. */
export function withProbe(response) {
  const type = (response.headers.get('content-type') || '').toLowerCase();
  if (response.status !== 200 || !type.startsWith('text/html') || response.headers.get('content-encoding')) return response;
  const transformed = new HTMLRewriter().on('body', new ProbeInjector()).transform(response);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(transformed.body, { status: response.status, statusText: response.statusText, headers });
}
