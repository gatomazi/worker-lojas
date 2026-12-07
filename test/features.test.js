import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFeatures, FEATURE_NAMES, DEFAULT_FEATURES, MAX_FEATURES_LENGTH } from '../src/features.js';
import { buildLoaderSource, buildDiscoverySource, LOADER_VERSION } from '../src/loader-source.js';

test('missing WIDGET_FEATURES keeps the current pilot behavior (return-link only)', () => {
  assert.deepEqual(parseFeatures(undefined), { status: 'default', features: ['return-link'] });
  assert.deepEqual(parseFeatures(null), { status: 'default', features: ['return-link'] });
  assert.deepEqual(DEFAULT_FEATURES, ['return-link']);
});

test('empty WIDGET_FEATURES means no module at all', () => {
  for (const raw of ['', '   ']) assert.deepEqual(parseFeatures(raw), { status: 'empty', features: [] });
});

test('known names are accepted, trimmed, ordered and de-duplicated', () => {
  assert.deepEqual(parseFeatures(' city-search , return-link,post-add-discovery,return-link '), { status: 'ok', features: ['return-link', 'post-add-discovery', 'city-search'] });
  assert.deepEqual(parseFeatures('cart-discovery,city-search'), { status: 'ok', features: ['city-search', 'cart-discovery'] });
  assert.deepEqual(parseFeatures('post-add-discovery'), { status: 'ok', features: ['post-add-discovery'] });
});

test('any unknown or malformed name invalidates the WHOLE list (fail-closed)', () => {
  for (const raw of ['return-link,evil', 'RETURN-LINK', 'return-link;city-search', 'return-link,,city-search', 'all', '*', 'return_link', 123, {}, ['return-link'], 'x'.repeat(300)]) {
    assert.deepEqual(parseFeatures(raw), { status: 'invalid', features: [] }, JSON.stringify(raw));
  }
});

test('loader bundles ONLY the enabled modules', () => {
  const paths = ['/usesul/product/serra-catarinense'];
  const link = buildLoaderSource(paths, ['return-link']);
  const both = buildLoaderSource(paths, ['return-link', 'post-add-discovery', 'city-search']);
  const none = buildLoaderSource(paths, []);
  assert.match(link, /id: 'return-link'/); assert.doesNotMatch(link, /post-add-discovery|discovery\.js/);
  assert.match(both, /id: 'return-link'/); assert.match(both, /id: 'post-add-discovery'/); assert.match(both, /discovery\.js\?v=/);
  assert.doesNotMatch(none, /id: 'return-link'|id: 'post-add-discovery'/);
  assert.ok(both.includes('const FEATURES = ["return-link","post-add-discovery","city-search"];'));
  assert.ok(both.includes('const ALLOWED_PATHS = ["/usesul/product/serra-catarinense"];'));
  assert.ok(!both.includes('__VERSION__') && !both.includes('__ALLOWED_PATHS__') && !both.includes('__FEATURES__'));
  assert.ok(both.includes("window.__useOrigensLoader = '" + LOADER_VERSION + "'"));
});

// Desde o loader 4.1 o núcleo ESCUTA cliques (medição + marcador de origem em capture), mas nunca intercepta: sem preventDefault/stopPropagation.
test('the core loader stays free of network calls, click interception, cookies and storage', () => {
  const core = buildLoaderSource(['/usesul/product/serra-catarinense'], ['return-link', 'post-add-discovery', 'city-search']);
  for (const forbidden of [/fetch\(/, /XMLHttpRequest/, /sendBeacon/, /preventDefault|stopPropagation|stopImmediatePropagation/, /document\.cookie/, /localStorage|sessionStorage|indexedDB/, /\.submit\(/, /innerHTML|insertAdjacentHTML|document\.write|\beval\(/]) {
    assert.doesNotMatch(core, forbidden, String(forbidden));
  }
});

test('discovery module: no HTML injection, no cookies/storage, no external hosts, no polling', () => {
  const src = buildDiscoverySource({ search: true });
  for (const forbidden of [/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, /document\.cookie|localStorage|sessionStorage|indexedDB/, /setInterval/, /https?:\/\/(?!www\.w3\.org)/, /@import|url\(/, /googleapis|gstatic|cdn\./i]) {
    assert.doesNotMatch(src, forbidden, String(forbidden));
  }
  assert.match(src, /credentials: 'omit'/);
  assert.match(buildDiscoverySource({ search: false }), /const SEARCH = false;/);
  assert.match(src, /const SEARCH = true;/);
});

// WIDGET_FEATURES acima do teto (MAX_FEATURES_LENGTH) invalida a lista INTEIRA (fail-closed: todo módulo desliga). Com TODAS as chaves ligadas ainda cabe.
// O teto já subiu duas vezes (260 → 320 → 512) por causa de uma feature nova: este teste é o que avisa ANTES de um release descartar a lista de produção.
test('every feature name enabled at once still fits under the cap (pdp-cep, pdp-coupons and clarity included)', () => {
  const all = FEATURE_NAMES.join(',');
  assert.ok(FEATURE_NAMES.includes('pdp-cep') && FEATURE_NAMES.includes('pdp-coupons') && FEATURE_NAMES.includes('clarity'));
  assert.ok(all.length <= MAX_FEATURES_LENGTH - 64, all.length + ' chars: sem folga para a próxima feature, suba o teto antes');
  assert.deepEqual(parseFeatures(all), { status: 'ok', features: FEATURE_NAMES });
});

test('a list over the cap is discarded whole (fail-closed), and the cap is above the old 320 that no longer held every feature', () => {
  assert.ok(MAX_FEATURES_LENGTH > 320);
  assert.deepEqual(parseFeatures('return-link,'.repeat(Math.ceil(MAX_FEATURES_LENGTH / 12) + 1)), { status: 'invalid', features: [] });
});
