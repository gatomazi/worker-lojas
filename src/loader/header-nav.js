// header-nav: aproxima o cabeçalho da INK do storefront Use Origens nas páginas de produto cobertas pelo Worker, e acrescenta o FAB de WhatsApp.
//   Com `site` no payload (o topo da vitrine como o storefront o desenha): o MESMO topo, sem lista mantida aqui.
//     Desktop: [logo] [Sua cidade] [Estados ▾] [Categorias ▾ com descrições] [links da barra, os destacados com as cores do CMS] [lupa] + conta e carrinho.
//     Mobile:  o menu lateral nativo ganha no topo "Encontre aqui a sua cidade" e os blocos do menu do site, na ordem e com os títulos publicados.
//   Celular (com ou sem "site"): a busca é um CAMPO aberto no topo, como na vitrine — [☰] [campo que "digita" Busque por lugar/tema…] [etiqueta] [carrinho];
//              tocar abre o mesmo painel de busca com o campo de verdade em foco. Abaixo de 360 px a etiqueta sai (o campo precisa do espaço).
//     Busca:   enquanto a pessoa digita, as MESMAS sugestões da vitrine (lugares, estampas, páginas; /__origens/busca -> /api/busca) e "Ver todos os
//              produtos"; Enter sem escolher uma sugestão -> /sul/busca?q=... Sem resposta da busca, só o campo, como antes.
//   Sem `site` (storefront antigo): o desenho abaixo, de `top`/`more`.
//   Desktop:  [logo] [Regiões ▾] [coleções do Topo] [Demais categorias ▾] [Cidades] [lupa] + conta e carrinho nativos da INK.
//   Mobile:   hambúrguer, logo central, lupa e carrinho; o menu lateral nativo ganha no topo Cidades, Regiões (accordion), as coleções do Topo e
//             "Demais categorias" (accordion fechado); a conta e o atendimento nativos continuam acessíveis (rolagem do menu inteiro).
//   Coleções: DOIS grupos livres escolhidos no CMS (top e more), qualquer quantidade, na ordem do proprietário. Nenhuma coleção é especial ("Novidades" é só
//             um nome). Regiões (estados) e Cidades são fixos. Sem largura para tudo, a APRESENTAÇÃO vira um único menu compacto; os grupos não mudam.
//   Busca:    lupa fechada por padrão; abre UM campo de texto (painel compacto ancorado, sem empurrar a página), sem sugestão nem requisição por tecla.
//             Enter/"Buscar" -> /sul/busca?q=... no storefront. A busca "Buscar cidade ou estado" do bloco de descoberta é outra coisa.
//   Abas:     duas abas compactas empilhadas na lateral direita, logo acima do CTA fixo — WhatsApp (verde, só ícone; destino = o link que a própria INK já
//             publica na página; sem link, não aparece) em cima e Ajuda (texto vertical, botão nativo apenas reestilizado, mesmo menu e handlers da INK)
//             embaixo. Nada de FAB circular grande nem de menu reconstruído: o controlador da INK segue no comando do Ajuda.
// Fail-aberto: o cabeçalho NATIVO só é escondido (CSS, enquanto o nosso existir no mesmo <header>) depois de montado. Conta, carrinho e o menu lateral nativo
// nunca são removidos. Sem configuração, estrutura desconhecida ou qualquer erro => nada muda.
// Saída para o storefront (logo, Cidades, Regiões, Buscar): links reais com [data-origens-nav]; o cart-mirror os trata como nossos (snapshot UMA vez na
// saída, token reaproveitado se o carrinho não mudou, nunca ao digitar/abrir/fechar). Links da INK (coleções, conta) não passam pela ponte.
export const HEADER_NAV = String.raw`
  const NAV = __NAV_STORE__;
  const NAV_ENDPOINT = '/__origens/navbar';
  const NAV_CACHE_KEY = 'origens:nav:v5'; // v5: o 'site' ganhou "mega" (o menu Produtos; um cache v4 não o tem e uma volta de versão não lê o v5); v4: o menu ganhou o bloco "articles" (um cache v3 o refuga, e uma volta de versão não lê o v4); v3: "site"; v2 desenharia o topo antigo por até 5 min
  const NAV_BUSCA = '/__origens/busca';
  const NAV_DEBOUNCE_MS = 140; // o mesmo ritmo da busca da vitrine (GlobalSearch)
  const NAV_REGION_NAME = { sul: 'Sul', norte: 'Norte', 'centro-oeste': 'Centro-Oeste' };
  const NAV_HEX = /^#[0-9a-fA-F]{6}$/;
  // O campo do topo no celular "digita" o que a busca acha: o mesmo texto e o mesmo ritmo da vitrine (src/lib/search/typing-hint.ts no storefront).
  const NAV_TYPING_PREFIX = 'Busque por ';
  const NAV_TYPING_WORDS = ['lugar', 'tema', 'coleção', 'cidade', 'estado'];
  const NAV_TYPING_STILL = 'Busque por lugar, tema ou coleção';
  const NAV_TYPE_MS = 85;
  const NAV_ERASE_MS = 45;
  const NAV_HOLD_MS = 1800;
  const NAV_GAP_MS = 300;
  const NAV_SITE_URL = new RegExp('^' + NAV.origin.replace(/[.]/g, '\\.') + '/[^\\s]*$');
  const NAV_CACHE_MS = 5 * 60 * 1000;
  const NAV_FETCH_MS = 4000;
  const NAV_SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
  const NAV_MAX_GROUP = 60;
  const NAV_QUERY_MAX = 80;
  let navConfig = null;
  let navLoading = null;
  let navFailed = false;
  // Rótulos iguais aos do cabeçalho do site: "Estados" (os estados da região) e "Categorias" (as coleções; o CMS pode renomear o bloco).
  const NAV_STATES_LABEL = 'Estados';
  const NAV_MORE_LABEL = 'Categorias';
  const NAV_PAGE = new RegExp('^' + NAV.origin.replace(/[.]/g, '\\.') + NAV.base + '/colecoes/[a-z0-9][a-z0-9-]{0,80}$');

  function navText(value, max) {
    const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    return text.length >= 1 && text.length <= max ? text : null;
  }
  function navGroup(list) {
    if (!Array.isArray(list) || list.length > NAV_MAX_GROUP) return null;
    const out = []; const seen = new Set();
    for (const item of list) {
      if (!item || typeof item.slug !== 'string' || !NAV_SLUG.test(item.slug)) return null;
      const title = navText(item.title, 60);
      if (!title) return null;
      if (seen.has(item.slug)) continue;
      // page: a página da coleção no storefront desta região (origem e base fixas; nada de outra região ou host). Sem ela, o link é o da INK pelo slug.
      const page = typeof item.page === 'string' && NAV_PAGE.test(item.page) ? item.page : null;
      seen.add(item.slug); out.push({ title: title, slug: item.slug, page: page });
    }
    return out;
  }
  // "site": o topo da vitrine (já validado no gateway; aqui de novo). Endereços só do storefront. Inválido => null e o desenho de top/more.
  function navSiteLinks(list, max) {
    if (!Array.isArray(list) || list.length > max) return null;
    const out = [];
    for (const item of list) {
      const label = item && navText(item.label, 60);
      if (!label || typeof item.url !== 'string' || !NAV_SITE_URL.test(item.url)) return null;
      const link = { label: label, url: item.url };
      if (typeof item.badge === 'string' && /^[A-Z]{2}$/.test(item.badge)) link.badge = item.badge;
      const detail = navText(item.detail, 80);
      if (detail) link.detail = detail;
      const h = item.highlight;
      if (h && typeof h === 'object') {
        const hl = {};
        for (const k of ['background', 'text', 'underline']) if (typeof h[k] === 'string' && NAV_HEX.test(h[k])) hl[k] = h[k];
        if (Object.keys(hl).length > 0) link.highlight = hl;
      }
      out.push(link);
    }
    return out;
  }
  // "mega": o menu Produtos (o gateway já validou; aqui de novo e À PARTE: um 'mega' malformado some sozinho e o resto do 'site' segue como estava).
  const NAV_HOST = new URL(NAV.origin).hostname.replace(/^www[.]/, '');
  const NAV_MEGA_IMAGE = new RegExp('^https://(www[.])?' + NAV_HOST.replace(/[.]/g, '\\.') + '/_next/image[?]url=[A-Za-z0-9%._~-]{1,400}&w=256&q=70$');
  const NAV_MEGA_PRODUCT = new RegExp('^https://' + location.host.replace(/[.]/g, '\\.') + NAV.inkBase + '/product/[a-z0-9][a-z0-9-]{0,140}$');
  function navMegaThumbs(list) {
    if (!Array.isArray(list) || list.length > 8) return null;
    const out = [];
    for (const t of list) {
      const name = t && navText(t.name, 80);
      if (!name || typeof t.url !== 'string' || !(NAV_SITE_URL.test(t.url) || NAV_MEGA_PRODUCT.test(t.url)) || typeof t.image !== 'string' || !NAV_MEGA_IMAGE.test(t.image)) return null;
      out.push({ name: name, url: t.url, image: t.image });
    }
    return out;
  }
  // "Mais vendidos" de uma categoria sem coleção dentro: OPCIONAL (um cache de antes do campo não o tem) e à parte: um cartão ruim sai sozinho e NUNCA derruba o menu.
  const NAV_MEGA_PRICE = /^R[$]\s?[0-9]{1,3}([.][0-9]{3})*,[0-9]{2}$/;
  function navMegaBest(list) {
    const out = [];
    if (!Array.isArray(list)) return out;
    for (const p of list.slice(0, 6)) {
      const name = p && navText(p.name, 80);
      if (!name || typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(p.id) || typeof p.url !== 'string' || !NAV_MEGA_PRODUCT.test(p.url) || typeof p.image !== 'string' || !NAV_MEGA_IMAGE.test(p.image)) continue;
      const price = typeof p.price === 'string' && NAV_MEGA_PRICE.test(p.price) ? p.price : '';
      out.push({ id: p.id, name: name, url: p.url, image: p.image, price: price, listPrice: price && typeof p.listPrice === 'string' && NAV_MEGA_PRICE.test(p.listPrice) ? p.listPrice : '' });
    }
    return out;
  }
  // Todo endereco que o menu "Produtos" ja leva (o da categoria e o de cada item dentro dela). O bloco "Artigos" do celular so sai quando TODOS os links dele
  // estao aqui (o site passou a pôr Canecas e Ecobags como um grupo de Produtos): um site que ainda nao os poe la continua com o bloco, e um grupo com so parte deles
  // tambem (nunca um link perdido).
  function navMegaUrls(mega) {
    const urls = new Set();
    for (const c of mega.categories) { if (c.url) urls.add(c.url); for (const s of c.subcategories) urls.add(s.url); }
    return urls;
  }
  function navMega(mega) {
    try {
      if (!mega || typeof mega !== 'object' || !Array.isArray(mega.categories) || mega.categories.length < 1 || mega.categories.length > 12) return null;
      const label = navText(mega.label, 30); const strip = navSiteLinks(mega.strip, 8); const extra = navSiteLinks(mega.extra, 8);
      if (!label || !strip || !extra) return null;
      const categories = [];
      for (const c of mega.categories) {
        if (!c || typeof c.id !== 'string' || !NAV_SLUG.test(c.id) || ['places', 'collection'].indexOf(c.kind) < 0) return null;
        const name = navText(c.label, 40);
        const url = c.url === null ? null : (typeof c.url === 'string' && NAV_SITE_URL.test(c.url) ? c.url : undefined);
        const subcategories = navSiteLinks(c.subcategories, 40); const thumbs = navMegaThumbs(c.thumbs);
        if (!name || url === undefined || !subcategories || !thumbs || !Array.isArray(c.places) || c.places.length > 8) return null;
        const places = [];
        for (const p of c.places) {
          const place = p && navText(p.label, 40); const cities = p && navSiteLinks(p.cities, 8);
          if (!place || typeof p.uf !== 'string' || !/^[A-Z]{2}$/.test(p.uf) || typeof p.url !== 'string' || !NAV_SITE_URL.test(p.url) || !cities) return null;
          places.push({ uf: p.uf, label: place, url: p.url, detail: navText(p.detail, 80), cities: cities });
        }
        categories.push({ id: c.id, kind: c.kind, label: name, url: url, detail: navText(c.detail, 80), subcategories: subcategories, places: places, thumbs: thumbs, best: navMegaBest(c.best), bestRanked: c.bestRanked === true });
      }
      return { label: label, categories: categories, strip: strip, extra: extra };
    } catch (_) { return null; }
  }
  function navSite(site) {
    if (!site || typeof site !== 'object' || !site.journey || typeof site.journey !== 'object') return null;
    const j = site.journey;
    const journey = { label: navText(j.label, 40), menuLabel: navText(j.menuLabel, 60), url: typeof j.url === 'string' && NAV_SITE_URL.test(j.url) ? j.url : null };
    const states = navSiteLinks(site.states, 8);
    const categories = navSiteLinks(site.categories, NAV_MAX_GROUP);
    const bar = navSiteLinks(site.bar, 20);
    const categoriesLabel = navText(site.categoriesLabel, 30);
    if (!journey.label || !journey.menuLabel || !journey.url || !states || !categories || !bar || !categoriesLabel || !Array.isArray(site.blocks) || site.blocks.length > 6) return null;
    const blocks = [];
    for (const b of site.blocks) {
      const items = b && navSiteLinks(b.items, NAV_MAX_GROUP);
      const label = b && navText(b.label, 40);
      if (!items || !label || ['primary', 'categories', 'articles', 'states', 'regions'].indexOf(b.kind) < 0) return null;
      blocks.push({ kind: b.kind, label: label, items: items });
    }
    const statesMore = typeof site.statesMore === 'string' && NAV_SITE_URL.test(site.statesMore) ? site.statesMore : null;
    return { journey: journey, states: states, statesMore: statesMore, categoriesLabel: categoriesLabel, categories: categories, bar: bar, blocks: blocks, mega: navMega(site.mega) };
  }
  // Resposta de /__origens/busca (o gateway já conferiu cada destino; aqui só o formato). Inválida => null e só o campo, como antes.
  const NAV_BUSCA_GROUPS = { places: 'Cidades e localidades', designs: 'Estampas', editorial: 'Coleções e temas' };
  function navBuscaItems(list) {
    if (!Array.isArray(list) || list.length > 24) return null;
    const out = [];
    for (const r of list) {
      const title = r && navText(r.title, 100);
      if (!title || typeof r.href !== 'string' || !/^https:\/\/[^\s]+$/.test(r.href) || ['site', 'ink', 'external'].indexOf(r.dest) < 0) return null;
      out.push({
        kind: r.kind, region: typeof r.region === 'string' ? r.region : '', title: title, href: r.href, dest: r.dest,
        subtitle: navText(r.subtitle, 160), tag: navText(r.tag, 40), image: typeof r.image === 'string' && /^https:\/\/[^\s"'()]+$/.test(r.image) ? r.image : null
      });
    }
    return out;
  }
  function navBusca(data) {
    if (!data || data.v !== 1 || !Array.isArray(data.groups)) return null;
    const groups = [];
    for (const g of data.groups) {
      const items = g && navBuscaItems(g.items);
      if (!items || !Object.prototype.hasOwnProperty.call(NAV_BUSCA_GROUPS, g.group)) return null;
      groups.push({ group: g.group, items: items });
    }
    const others = navBuscaItems(data.others || []);
    return others ? { groups: groups, others: others } : null;
  }

  // Contrato v2 do gateway (já validado no servidor; o cliente valida de novo: defesa em profundidade e cache do sessionStorage).
  function navValidate(data) {
    if (!data || data.v !== 2 || !Array.isArray(data.states) || data.states.length > 8) return null;
    const top = navGroup(data.top); const more = navGroup(data.more);
    if (!top || !more || more.some((m) => top.some((t) => t.slug === m.slug))) return null;
    const states = [];
    for (const s of data.states) {
      const name = s && navText(s.name, 40);
      if (!s || typeof s.uf !== 'string' || !/^[A-Z]{2}$/.test(s.uf) || !name || s.path !== NAV.base + '/' + s.uf.toLowerCase()) return null;
      states.push({ uf: s.uf, name: name, path: s.path });
    }
    const moreLabel = navText(data.moreLabel, 30) || NAV_MORE_LABEL;
    const site = data.site === undefined ? null : navSite(data.site);
    return { top: top, more: more, states: states, moreLabel: moreLabel, site: site };
  }
  function navReadCache() {
    try {
      const raw = window.sessionStorage.getItem(NAV_CACHE_KEY);
      const stored = raw ? JSON.parse(raw) : null;
      if (stored && stored.region === STORE.region && Number.isFinite(stored.at) && Date.now() - stored.at < NAV_CACHE_MS) return navValidate(stored.data);
    } catch (_) { /* sem armazenamento: só memória */ }
    return null;
  }
  function navWriteCache(data) { try { window.sessionStorage.setItem(NAV_CACHE_KEY, JSON.stringify({ at: Date.now(), region: STORE.region, data: data })); } catch (_) { /* idem */ } }

  // Uma única tentativa por carregamento de página: falhou => a navegação nativa segue sozinha, sem laço de tentativas.
  function loadNav() {
    if (navConfig) return Promise.resolve(navConfig);
    if (navFailed) return Promise.resolve(null);
    const cached = navReadCache();
    if (cached) { navConfig = cached; return Promise.resolve(cached); }
    if (!navLoading) {
      navLoading = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), NAV_FETCH_MS);
        try {
          const response = await fetch(withRegion(NAV_ENDPOINT), { credentials: 'omit', headers: { accept: 'application/json' }, signal: controller.signal });
          if (!response.ok) throw new Error('status');
          const data = await response.json();
          const clean = navValidate(data);
          if (!clean) throw new Error('schema');
          navConfig = clean;
          navWriteCache(data);
          return clean;
        } catch (_) {
          navFailed = true;
          return null;
        } finally {
          clearTimeout(timer);
        }
      })();
    }
    return navLoading;
  }

  function navEl(tag, props, text) {
    const node = document.createElement(tag);
    for (const key of Object.keys(props || {})) node.setAttribute(key, props[key]);
    if (text) node.textContent = text;
    return node;
  }
  const NAV_SVG = {
    search: '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14.75 14.75L10.25 10.25M11.75 6.5C11.75 8.1 11.1 9.6 10.2 10.2 9.6 11.1 8.1 11.75 6.5 11.75 3.6 11.75 1.25 9.4 1.25 6.5 1.25 3.6 3.6 1.25 6.5 1.25 9.4 1.25 11.75 3.6 11.75 6.5Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" xmlns="http://www.w3.org/2000/svg"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    next: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg"><path d="m9 6 6 6-6 6"/></svg>',
    prev: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg"><path d="m15 6-6 6 6 6"/></svg>',
    chevron: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg"><path d="m6 9 6 6 6-6"/></svg>',
    whatsapp: '<svg width="28" height="28" viewBox="0 0 32 32" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M16.02 3C9.4 3 4.03 8.37 4.03 14.99c0 2.11.55 4.17 1.6 5.99L4 29l8.2-1.6a11.95 11.95 0 0 0 3.82.62h.01c6.62 0 12-5.37 12-11.99C28.03 8.37 22.64 3 16.02 3Zm0 21.9h-.01c-1.2 0-2.37-.32-3.4-.93l-.24-.15-4.87.95.99-4.75-.16-.25a9.93 9.93 0 0 1-1.52-5.28c0-5.5 4.48-9.98 9.99-9.98 5.5 0 9.97 4.48 9.97 9.98 0 5.5-4.47 9.41-9.75 10.41Zm5.47-7.48c-.3-.15-1.77-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.27-.47-2.42-1.49-.9-.8-1.5-1.78-1.67-2.08-.17-.3-.02-.46.13-.61.14-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.08 1.77-.72 2.02-1.42.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35Z"/></svg>'
  };
  // Destino de saída para o storefront: link real, marcado como NOSSO (cart-mirror decora com cart_ref no clique).
  function navOut(href, cls, text) { return navEl('a', { href: href, class: cls, 'data-origens-nav': 'link' }, text); }
  // ── Produtos no celular, em camadas, dentro da seção que já entra no menu lateral nativo da INK ────────────────────────────────────────────────
  // Primeira tela: uma linha por categoria (o nome e o que é), as páginas que não são categoria e as fichas das ocasiões. Tocar numa categoria troca o
  // conteúdo da própria seção pela tela dela (com o caminho de volta) e esconde os itens nativos enquanto ela está aberta: nada de painel novo por cima do
  // menu da INK, que segue no comando da rolagem e do foco. TODO endereço do storefront sai por navOut (o cart-mirror leva o carrinho); o produto da INK é
  // um link comum, como as coleções.
  function navProductLink(url, cls, name, detail) {
    const link = NAV_SITE_URL.test(url) ? navOut(url, cls, '') : navEl('a', { href: url, class: cls });
    const text = navEl('span', { class: 'o-prod-text' });
    text.appendChild(navEl('span', { class: 'o-prod-name' }, name));
    if (detail) text.appendChild(navEl('span', { class: 'o-prod-detail' }, detail));
    link.appendChild(text);
    const arrow = navEl('span', { 'aria-hidden': 'true' }); arrow.innerHTML = NAV_SVG.next; link.appendChild(arrow);
    return link;
  }
  function navProductScreen(site, category, back) {
    const box = navEl('div', { class: 'o-prod-box' });
    const backButton = navEl('button', { type: 'button', class: 'o-prod-back' });
    const arrow = navEl('span', { 'aria-hidden': 'true' }); arrow.innerHTML = NAV_SVG.prev; backButton.appendChild(arrow);
    backButton.appendChild(document.createTextNode(site.mega.label));
    backButton.addEventListener('click', back);
    box.appendChild(backButton);
    box.appendChild(navEl('h2', { class: 'o-prod-h', tabindex: '-1' }, category.label));
    if (category.detail) box.appendChild(navEl('p', { class: 'o-prod-sub' }, category.detail));
    const viewAll = category.url ? navProductLink(category.url, 'o-prod-all', 'Ver tudo de ' + category.label, '') : null;
    if (category.kind === 'places') {
      box.appendChild(navOut(site.journey.url, 'o-prod-field', 'Qual é a sua cidade?'));
      if (category.places.length > 0) {
        const states = navEl('div', { class: 'o-prod-states', role: 'group', 'aria-label': 'Estado' });
        const panels = [];
        category.places.forEach((place, index) => {
          const button = navEl('button', { type: 'button', class: 'o-prod-state', 'aria-pressed': index === 0 ? 'true' : 'false', 'aria-label': place.label });
          button.appendChild(navEl('span', { class: 'o-prod-uf', 'aria-hidden': 'true' }, place.uf));
          if (place.detail) button.appendChild(navEl('span', { class: 'o-prod-count', 'aria-hidden': 'true' }, place.detail));
          const panel = navEl('div', { class: 'o-prod-cities' });
          if (index !== 0) panel.hidden = true;
          panel.appendChild(navEl('p', { class: 'o-prod-statename' }, place.label));
          for (const city of place.cities) panel.appendChild(navProductLink(city.url, 'o-prod-link', city.label, ''));
          panel.appendChild(navProductLink(place.url, 'o-prod-link', 'Todas as cidades de ' + place.label, place.detail || ''));
          panels.push({ button: button, panel: panel });
          button.addEventListener('click', () => { for (const other of panels) { const on = other === panels[index]; other.button.setAttribute('aria-pressed', on ? 'true' : 'false'); other.panel.hidden = !on; } });
          states.appendChild(button);
        });
        box.appendChild(states);
        for (const entry of panels) box.appendChild(entry.panel);
      }
      if (viewAll) box.appendChild(viewAll);
    } else {
      if (viewAll) box.appendChild(viewAll);
      for (const sub of category.subcategories) box.appendChild(navProductLink(sub.url, 'o-prod-link', sub.label, sub.detail || ''));
    }
    if (category.thumbs.length > 0) {
      box.appendChild(navEl('p', { class: 'o-nav-title' }, 'Em destaque'));
      const pics = navEl('div', { class: 'o-prod-pics' });
      for (const thumb of category.thumbs) {
        const link = NAV_SITE_URL.test(thumb.url) ? navOut(thumb.url, 'o-prod-pic', '') : navEl('a', { href: thumb.url, class: 'o-prod-pic' });
        link.setAttribute('title', thumb.name);
        link.appendChild(navEl('img', { src: thumb.image, alt: thumb.name, width: '112', height: '112', loading: 'lazy', decoding: 'async' }));
        pics.appendChild(link);
      }
      box.appendChild(pics);
    }
    return box;
  }
  function navProducts(section, site, menuList, signal) {
    const mega = site.mega;
    const root = navEl('div', { class: 'o-prod', 'data-origens-nav': 'products' });
    const screen = navEl('div', { class: 'o-prod-screen', 'data-origens-nav': 'products-screen', hidden: '' });
    const cta = section.querySelector('a.o-cta');
    root.appendChild(navEl('p', { class: 'o-nav-title' }, mega.label));
    let opener = null;
    const show = (screenOpen) => {
      root.hidden = screenOpen; screen.hidden = !screenOpen;
      if (cta) cta.hidden = screenOpen;
      if (screenOpen) menuList.setAttribute('data-origens-drill', ''); else menuList.removeAttribute('data-origens-drill');
    };
    const back = () => {
      show(false); screen.textContent = '';
      if (opener) { if (opener.scrollIntoView) opener.scrollIntoView({ block: 'center' }); opener.focus({ preventScroll: true }); }
    };
    for (const category of mega.categories) {
      const row = navEl('button', { type: 'button', class: 'o-prod-row', 'data-category': category.id });
      const text = navEl('span', { class: 'o-prod-text' });
      text.appendChild(navEl('span', { class: 'o-prod-name' }, category.label));
      if (category.detail) text.appendChild(navEl('span', { class: 'o-prod-detail' }, category.detail));
      row.appendChild(text);
      const arrow = navEl('span', { 'aria-hidden': 'true' }); arrow.innerHTML = NAV_SVG.next; row.appendChild(arrow);
      row.addEventListener('click', () => {
        opener = row;
        screen.textContent = ''; screen.appendChild(navProductScreen(site, category, back));
        show(true);
        if (section.scrollIntoView) section.scrollIntoView({ block: 'start' });
        const title = screen.querySelector('.o-prod-h'); if (title) title.focus({ preventScroll: true });
      }, { signal: signal });
      root.appendChild(row);
    }
    for (const item of mega.extra) root.appendChild(navProductLink(item.url, 'o-prod-link', item.label, ''));
    if (mega.strip.length > 0) {
      const chips = navEl('div', { class: 'o-prod-chips' });
      for (const link of mega.strip) chips.appendChild(navOut(link.url, 'o-prod-chip', link.label));
      root.appendChild(chips);
    }
    section.append(root, screen);
  }
  const navCollectionHref = (slug) => NAV.inkBase + '/collections/' + slug;
  // Coleção: a página dela no storefront quando a região tem uma (saída NOSSA: leva o carrinho junto, como logo e Cidades); senão a página da INK.
  const navCollectionLink = (item) => (item.page ? navOut(item.page, '', item.title) : navEl('a', { href: navCollectionHref(item.slug) }, item.title));
  const navStateHref = (state) => NAV.origin + state.path;

  const NAV_CSS = [
    // Nativo escondido SOMENTE enquanto o nosso existir no mesmo <header> (o Turbo troca o <body>: o cabeçalho volta nativo até remontar).
    'header:has([data-origens-nav]) nav.navbar:not([data-controller]) > ul.navbar-list,header:has([data-origens-nav]) nav.navbar:not([data-controller]) > a.brand,header:has([data-origens-nav]) nav.navbar:not([data-controller]) form[data-controller~="ink-store--input-search"]{display:none!important}',
    'header:has([data-origens-nav]) nav.navbar[data-controller] .navbar__top > a.brand,header:has([data-origens-nav]) nav.navbar[data-controller] .navbar__top button[aria-label="Pesquisar"],header:has([data-origens-nav]) nav.navbar[data-controller] #mobile_search{display:none!important}',
    // Menu lateral: a navegação principal é a nossa (sem uma segunda vitrine "Loja/Produtos/Categorias"); Sobre, conta e atendimento nativos ficam.
    'header:has([data-origens-nav="menu"]) #navbar-list-mobile li:has(> a[href="' + NAV.inkBase + '"]),header:has([data-origens-nav="menu"]) #navbar-list-mobile li[data-drawer-target="product-sidebar"],header:has([data-origens-nav="menu"]) #navbar-list-mobile li[data-drawer-target="collection-sidebar"]{display:none!important}',
    // A área de conta/atendimento nativa era absoluta (bottom:150px): com muitas coleções ela cobriria a lista. Passa ao fluxo: o menu rola por inteiro e o bloco fica sempre alcançável.
    'header:has([data-origens-nav="menu"]) #navbar-list-mobile > section.absolute{position:static!important;bottom:auto!important;margin:8px 0 0!important;padding-bottom:32px}',
    '[data-origens-hide]{display:none!important}',
    '[data-origens-nav]{box-sizing:border-box;font-family:inherit}',
    '[data-origens-nav="desktop"]{display:flex;align-items:center;gap:16px;flex:1 1 auto;min-width:0;color:inherit}',
    '.o-nav-logo{display:flex;align-items:center;gap:8px;min-height:44px;color:inherit;text-decoration:none;flex:0 0 auto}',
    '.o-nav-logo img{display:block;height:36px;width:auto;max-width:none;object-fit:contain}',
    '.o-nav-word{font:800 24px/1 "Big Shoulders Display","Arial Narrow",Impact,sans-serif;letter-spacing:.02em;text-transform:uppercase}',
    // Mobile: só o logo, MAIOR e CENTRALIZADO na faixa (absoluto no meio: hambúrguer à esquerda e busca+carrinho à direita têm larguras diferentes).
    '@media (max-width:1023px){.o-nav-word{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}.navbar__top{position:relative}.navbar__top .o-nav-logo{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:1;min-height:48px}.navbar__top .o-nav-logo img{height:48px}}',
    '.o-nav-links{display:flex;align-items:center;justify-content:center;gap:18px;flex:1 1 auto;min-width:0}',
    '.o-nav-links>*{flex:0 0 auto}',
    '.o-nav-links a,.o-dd-btn{display:inline-flex;align-items:center;gap:6px;min-height:44px;margin:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-size:15px;font-weight:500;line-height:1.2;text-decoration:none;white-space:nowrap;cursor:pointer}',
    '.o-nav-links a:hover,.o-dd-btn:hover{text-decoration:underline;text-underline-offset:4px}',
    '.o-dd-btn svg{transition:transform .15s}.o-dd-btn[aria-expanded="true"] svg{transform:rotate(180deg)}',
    '[data-origens-nav] a:focus-visible,[data-origens-nav] button:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
    // Dropdown no estilo do storefront: painel branco, borda escura, itens de 44 px, rolagem interna quando a lista é longa.
    '.o-dd{position:relative}',
    '.o-dd-panel{position:absolute;left:0;top:100%;z-index:60;min-width:220px;max-width:min(340px,90vw);max-height:min(70vh,440px);overflow-y:auto;margin-top:4px;padding:4px 0;background:#fff;color:#111827;border:2px solid #111827;box-shadow:0 8px 24px rgba(0,0,0,.18)}',
    '.o-dd-panel[hidden]{display:none}',
    '.o-dd-panel a{display:flex;align-items:center;justify-content:flex-start;min-height:44px;padding:0 16px;color:#111827;font-size:15px;font-weight:600;white-space:normal;text-decoration:none}',
    '.o-dd-panel a:hover,.o-dd-panel a:focus-visible{background:#111827;color:#fff;text-decoration:none;outline:0}',
    '.o-dd-panel .o-dd-h{margin:0;padding:10px 16px 4px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6b7280}',
    '.o-dd-panel .o-dd-sep{margin:4px 0;border:0;border-top:1px solid #e5e7eb}',
    // Sem largura para tudo (medido por JS): só a APRESENTAÇÃO muda, tudo vai para um único menu; os grupos do CMS não mudam.
    '.o-nav-full{display:contents}',
    '[data-origens-nav="desktop"] .o-nav-compact{display:none}',
    '[data-origens-nav="desktop"][data-compact] .o-nav-full{display:none}',
    '[data-origens-nav="desktop"][data-compact] .o-nav-compact{display:block}',
    '.o-nav-lupa{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;margin:0;padding:0;border:0;background:transparent;color:inherit;cursor:pointer;flex:0 0 auto}',
    '@media (max-width:1023px){[data-origens-nav="desktop"]{display:none}}',
    // Menu lateral (mobile): CTA de cidades, Regiões e Demais categorias em accordion, coleções do Topo como links.
    '[data-origens-nav="menu"]{display:flex;flex-direction:column;gap:2px;padding:0 0 10px;margin:0 0 4px;border-bottom:1px solid rgba(255,255,255,.25)}',
    '[data-origens-nav="menu"] .o-nav-title{margin:8px 0 0;font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;opacity:.8}',
    '[data-origens-nav="menu"] a.o-cta{display:flex;align-items:center;justify-content:center;min-height:48px;margin:0 0 8px;padding:0 16px;border-radius:9999px;background:#fff;color:#1f2937;font-size:16px;font-weight:700;text-decoration:none}',
    '[data-origens-nav="menu"] a:not(.o-cta),[data-origens-nav="menu"] .o-acc-btn{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;margin:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-size:16px;font-weight:500;line-height:1.2;text-align:left;text-decoration:none;cursor:pointer}',
    '[data-origens-nav="menu"] .o-acc-btn svg{transition:transform .15s}[data-origens-nav="menu"] .o-acc-btn[aria-expanded="true"] svg{transform:rotate(180deg)}',
    '[data-origens-nav="menu"] .o-acc-list{margin:0;padding:0 0 4px 14px;border-left:2px solid rgba(255,255,255,.3)}',
    '[data-origens-nav="menu"] .o-acc-list[hidden]{display:none}',
    // Produtos em camadas (celular): linhas grandes, fichas das ocasiões e a tela de uma categoria. Os itens nativos somem só enquanto ela está aberta.
    '[data-origens-nav="menu"] [hidden]{display:none!important}',
    '[data-origens-drill] > :not([data-origens-nav="menu"]){display:none!important}',
    '[data-origens-nav="menu"] .o-prod{display:flex;flex-direction:column}',
    '[data-origens-nav="menu"] .o-prod-row,[data-origens-nav="menu"] a.o-prod-link,[data-origens-nav="menu"] a.o-prod-all{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:56px;margin:0;padding:6px 0;border:0;border-bottom:1px solid rgba(255,255,255,.18);background:transparent;color:inherit;font:inherit;text-align:left;text-decoration:none;cursor:pointer}',
    '[data-origens-nav="menu"] .o-prod-text{display:flex;flex-direction:column;min-width:0}',
    '[data-origens-nav="menu"] .o-prod-name{font-size:19px;font-weight:600;line-height:1.2}',
    '[data-origens-nav="menu"] .o-prod-detail{margin-top:2px;font-size:14px;font-weight:400;line-height:1.25;opacity:.8}',
    '[data-origens-nav="menu"] .o-prod-chips{display:flex;flex-wrap:wrap;gap:8px;padding:14px 0 6px}',
    '[data-origens-nav="menu"] a.o-prod-chip{display:inline-flex;width:auto;min-height:44px;padding:0 12px;border:2px solid rgba(255,255,255,.55);font-size:15px;font-weight:600}',
    '[data-origens-nav="menu"] button.o-prod-back{display:inline-flex;align-items:center;gap:4px;min-height:44px;margin:0 0 4px -4px;padding:0 4px;border:0;background:transparent;color:inherit;font:inherit;font-size:16px;font-weight:600;cursor:pointer}',
    '[data-origens-nav="menu"] .o-prod-h{margin:6px 0 0;font-size:32px;font-weight:800;line-height:1;text-transform:uppercase;outline:none}',
    '[data-origens-nav="menu"] .o-prod-sub{margin:8px 0 0;font-size:16px;line-height:1.3;opacity:.85}',
    '[data-origens-nav="menu"] a.o-prod-all{margin:16px 0 0;min-height:48px;padding:0 16px;border:2px solid currentColor;font-size:17px;font-weight:600}',
    '[data-origens-nav="menu"] a.o-prod-field{margin:18px 0 0;min-height:56px;padding:0 16px;border:2px solid #111827;background:#fff;color:#6b7280;font-size:17px;font-weight:500}',
    '[data-origens-nav="menu"] .o-prod-states{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:8px;margin:18px 0 0}',
    '[data-origens-nav="menu"] button.o-prod-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:60px;margin:0;padding:0 4px;border:2px solid rgba(255,255,255,.45);background:transparent;color:inherit;font:inherit;cursor:pointer}',
    '[data-origens-nav="menu"] button.o-prod-state[aria-pressed="true"]{border-color:#fff;background:rgba(255,255,255,.18)}',
    '[data-origens-nav="menu"] .o-prod-uf{font-size:22px;font-weight:800;line-height:1}',
    '[data-origens-nav="menu"] .o-prod-count{font-size:12px;opacity:.85}',
    '[data-origens-nav="menu"] .o-prod-statename{margin:14px 0 0;font-size:17px;font-weight:600}',
    '[data-origens-nav="menu"] .o-prod-pics{display:flex;gap:12px;margin:6px 0 0;padding:0 0 8px;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x mandatory}',
    '[data-origens-nav="menu"] a.o-prod-pic{display:block;flex:0 0 auto;width:112px;min-height:112px;height:112px;background:#e5e5e5;scroll-snap-align:start}',
    '[data-origens-nav="menu"] a.o-prod-pic img{display:block;width:100%;height:100%;object-fit:contain}',
    // Celular: o campo de busca aberto no topo (como o da vitrine) e a etiqueta da marca pequena à direita dele, antes do carrinho.
    '.o-nav-field{display:none}',
    '@media (max-width:1023px){.navbar__top .o-nav-field{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0;height:40px;margin:0 8px;padding:0 12px;border:0;border-radius:0;background:#fff;color:#111827;font:inherit;text-align:left;cursor:text}',
    '.navbar__top .o-nav-field svg{flex:0 0 auto}',
    '.o-nav-hint{flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:#6b7280;font-size:15px;line-height:1.2}',
    '.o-nav-caret{display:inline-block;width:1.5px;height:1.05em;margin-left:1px;vertical-align:-.15em;background:currentColor;animation:o-nav-caret 1s steps(1) infinite}',
    '.navbar__top .o-nav-logo.o-nav-tag{position:static;transform:none;flex:0 0 auto;min-height:44px;margin:0}',
    '.navbar__top .o-nav-tag img{height:36px}}',
    '@media (max-width:359px){.navbar__top .o-nav-tag{display:none!important}.o-nav-hint{font-size:14px}}',
    // Ao lado do campo vai só a etiqueta: o tema da INK (theme.js) mostra o nome "USE ORIGENS" junto do logo no celular, o que apertava o campo.
    '.navbar__top .o-nav-tag .o-nav-word{display:none!important}',
    '@keyframes o-nav-caret{50%{opacity:0}}',
    '@media (prefers-reduced-motion:reduce){.o-nav-caret{display:none}}',
    // Busca: uma tela só dela, como a da vitrine (SearchDialog): no celular ocupa a tela inteira; no computador, um painel no alto sobre o fundo escurecido.
    // "O seu lugar, do seu jeito." e "Fechar ×" no alto, o campo grande, as sugestões e "Ver todos os produtos". O "Buscar" fica só para o Enter.
    '[data-origens-nav="search"]{position:fixed;inset:0;z-index:2147483000;display:block;margin:0;padding:0;background:rgba(0,0,0,.6);overscroll-behavior:contain}',
    '[data-origens-nav="search"][hidden]{display:none}',
    '.o-nav-box{box-sizing:border-box;display:flex;flex-direction:column;width:100%;height:100%;margin:0 auto;padding:12px 16px 24px;overflow-y:auto;overscroll-behavior:contain;background:#f4f0e8;color:#111827;font-family:inherit}',
    '@media (min-width:1024px){.o-nav-box{width:min(900px,calc(100vw - 32px));height:auto;max-height:min(85vh,760px);min-height:min(560px,85vh);padding:16px 32px 32px}}',
    '.o-nav-head{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px}',
    '.o-nav-head p{margin:0;font-size:14px;font-weight:600;color:#111827}',
    '.o-nav-close{display:inline-flex;align-items:center;gap:8px;min-height:44px;margin:0;padding:0 4px;border:0;background:transparent;color:#111827;font:inherit;font-size:15px;font-weight:600;cursor:pointer}',
    '.o-nav-close:focus-visible{outline:2px solid #111827;outline-offset:2px}',
    '[data-origens-nav="search"] .o-nav-input{display:block;box-sizing:border-box;width:100%;height:auto;margin:8px 0 0;padding:8px 2px 10px;border:0!important;border-bottom:3px solid #111827!important;border-radius:0;background:transparent!important;color:#111827!important;font-size:clamp(24px,6vw,40px);font-weight:800;line-height:1.1;letter-spacing:-.01em;-webkit-appearance:none;appearance:none;box-shadow:none!important}',
    '[data-origens-nav="search"] .o-nav-input::-webkit-search-cancel-button{-webkit-appearance:none;display:none}',
    '[data-origens-nav="search"] .o-nav-input:focus,[data-origens-nav="search"] .o-nav-input:focus-visible{outline:2px solid #111827!important;outline-offset:4px;box-shadow:none!important}',
    '[data-origens-nav="search"] .o-nav-input::placeholder{color:#6b7280;font-weight:600;font-size:clamp(18px,4.6vw,30px)}',
    '[data-origens-nav="search"] .o-nav-go{display:none}',
    // Sugestões (as mesmas da vitrine) embaixo do campo; a caixa rola sozinha quando a lista é longa.
    '.o-nav-sugg{margin-top:8px;min-width:0}',
    '.o-nav-sugg[hidden]{display:none}',
    '.o-sr-h{margin:12px 4px 2px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6b7280}',
    '.o-sr-row{display:flex;align-items:center;gap:12px;min-height:56px;padding:8px;border-bottom:1px solid #e5e7eb;color:#111827!important;text-decoration:none!important;cursor:pointer}',
    '.o-sr-row[aria-selected="true"],.o-sr-row:hover{background:var(--o-nav-primary,#111827);color:#fff!important}',
    '.o-sr-img{flex:0 0 auto;width:48px;height:48px;object-fit:cover;background:#f3f4f6}',
    '.o-sr-x{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.o-sr-t{font-size:16px;font-weight:800;line-height:1.2;overflow-wrap:anywhere}',
    '.o-sr-s{font-size:13px;line-height:1.3;color:#6b7280}',
    '.o-sr-row[aria-selected="true"] .o-sr-s,.o-sr-row:hover .o-sr-s{color:rgba(255,255,255,.8)}',
    '.o-sr-foot{margin:12px 4px 4px;font-size:15px;line-height:1.4;color:#111827}',
    '.o-sr-foot a{display:inline-flex;align-items:center;min-height:44px;color:#111827!important;font-weight:600;text-decoration:underline;text-underline-offset:3px}',
    '.o-sr-foot .o-sr-muted{display:block;margin-top:2px;color:#6b7280;font-size:14px}',
    // Topo da vitrine: um link da barra em destaque (cores do CMS, como .menu-highlight do site) e as linhas com sigla e descrição nos menus.
    '.o-nav-links a.o-hl{color:var(--hl-text,inherit)}',
    '.o-nav-links a.o-hl[data-hl-bg]{align-self:center;min-height:32px;padding:0 12px;background:var(--hl-bg)}',
    '.o-nav-links a.o-hl[data-hl-line]{text-decoration:underline;text-decoration-color:var(--hl-line);text-decoration-thickness:2px;text-underline-offset:6px}',
    '.o-dd-panel a.o-dd-row{gap:12px;min-height:52px;padding:6px 16px}',
    '.o-dd-badge{flex:0 0 2.5rem;font:800 24px/1 "Big Shoulders Display","Arial Narrow",Impact,sans-serif;text-transform:uppercase}',
    '.o-dd-txt{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.o-dd-sub{font-size:13px;font-weight:400;line-height:1.3;color:#6b7280}',
    '.o-dd-panel a:hover .o-dd-sub,.o-dd-panel a:focus-visible .o-dd-sub{color:rgba(255,255,255,.8)}',
    '.o-dd-panel.o-dd-center{left:50%;transform:translateX(-50%)}',
    '.o-dd-panel.o-dd-states{min-width:288px}', // a largura do menu de estados do site (w-72): "Rio Grande do Sul" numa linha
    '.o-dd-panel.o-dd-wide:not([hidden]){display:grid;grid-template-columns:repeat(2,minmax(220px,1fr));width:min(640px,92vw);max-width:min(640px,92vw);max-height:min(75vh,560px)}',
    // Menu grande "Produtos" (desktop): pendurado na borda de baixo do cabeçalho (posicionado), centrado, com a lista de categorias à esquerda e o painel da ativa à direita.
    // Cor, fundo e sublinhado levam !important: o CSS da INK vaza para o que o Worker injeta (as regras de .o-dd-panel a, acima, valem para QUALQUER link do painel).
    '.o-dd[data-dd="produtos"]{position:static}',
    '.o-dd-panel.o-dd-mega{left:50%;transform:translateX(-50%);width:min(1120px,calc(100vw - 32px));max-width:none;max-height:calc(100vh - 150px);margin-top:0;padding:0;overflow-x:hidden;overflow-y:auto}',
    '.o-dd-mega a{min-height:0;padding:0;background:transparent!important;color:#111827!important;font-weight:600;text-decoration:none!important}',
    '.o-dd-mega a:hover,.o-dd-mega a:focus-visible{background:transparent!important;color:#111827!important}',
    '.o-dd-mega p,.o-dd-mega ul,.o-dd-mega li{margin:0;padding:0;list-style:none}',
    '.o-mega-grid{display:grid;grid-template-columns:288px minmax(0,1fr)}',
    '.o-mega-rail{padding:4px 0;border-right:1px solid #e5e7eb}',
    '.o-dd-mega .o-mega-item{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:56px;margin:0;padding:8px 16px;border:0;border-radius:0;background:transparent;font:inherit;text-align:left;cursor:pointer;color:#111827!important}',
    '.o-dd-mega .o-mega-item:hover,.o-dd-mega .o-mega-item:focus-visible{background:#f3f4f6!important;outline:0}',
    '.o-dd-mega .o-mega-item.o-on{background:#111827!important;color:#fff!important}',
    '.o-mega-text{display:flex;flex-direction:column;min-width:0}',
    '.o-mega-name{font-size:15px;font-weight:600;line-height:1.2}',
    '.o-mega-detail{margin-top:2px;font-size:13px;font-weight:400;line-height:1.25;color:#6b7280}',
    '.o-dd-mega .o-mega-item.o-on .o-mega-detail{color:rgba(255,255,255,.8)}',
    '.o-mega-arrow{display:inline-flex;flex:0 0 auto;opacity:0}',
    '.o-mega-item.o-on .o-mega-arrow{opacity:1}',
    '.o-mega-stage{display:grid;min-width:0;padding:24px}',
    '.o-mega-view{grid-area:1/1;min-width:0;visibility:hidden}',
    '.o-mega-view[data-on="1"]{visibility:visible}',
    '.o-mega-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding-bottom:12px;border-bottom:1px solid #e5e7eb}',
    '.o-mega-h{font:800 28px/1 "Big Shoulders Display","Arial Narrow",Impact,sans-serif;text-transform:uppercase}',
    '.o-mega-sub{margin-top:6px!important;font-size:15px;color:#4b5563}',
    '.o-dd-mega a.o-mega-all,.o-dd-mega a.o-mega-all-of,.o-dd-mega a.o-mega-find-link,.o-dd-mega a.o-mega-inline{text-decoration:underline!important;text-underline-offset:3px;white-space:nowrap}',
    '.o-dd-mega a.o-mega-all{font-size:15px}',
    '.o-mega-places{display:grid;grid-template-columns:repeat(auto-fit,minmax(184px,1fr));gap:24px 32px;margin-top:20px}',
    '.o-dd-mega a.o-mega-state{display:flex;align-items:center;gap:12px}',
    '.o-mega-uf{font:800 28px/1 "Big Shoulders Display","Arial Narrow",Impact,sans-serif;text-transform:uppercase;color:var(--o-nav-primary,#111827)}',
    '.o-mega-cities{margin-top:8px!important}',
    '.o-dd-mega a.o-mega-city{display:flex;align-items:center;min-height:36px;overflow:hidden;font-size:15px;font-weight:400;text-overflow:ellipsis;white-space:nowrap}',
    '.o-dd-mega a.o-mega-city:hover{text-decoration:underline!important}',
    '.o-dd-mega a.o-mega-all-of{display:inline-flex;align-items:center;min-height:36px;margin-top:4px;font-size:14px}',
    '.o-mega-find{margin-top:24px!important;padding-top:12px!important;border-top:1px solid #e5e7eb}',
    '.o-dd-mega a.o-mega-find-link{display:inline-flex;align-items:center;min-height:36px;font-size:15px}',
    '.o-mega-subs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:20px!important}',
    '.o-dd-mega a.o-mega-sub-card{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;height:100%;min-height:64px;padding:12px 16px;border:1px solid #e5e7eb;text-align:left}',
    '.o-dd-mega a.o-mega-sub-card:hover,.o-dd-mega a.o-mega-sub-card:focus-visible{border-color:#111827;background:#111827!important;color:#fff!important}',
    '.o-dd-mega a.o-mega-sub-card:hover .o-mega-detail,.o-dd-mega a.o-mega-sub-card:focus-visible .o-mega-detail{color:rgba(255,255,255,.8)}',
    '.o-mega-best{margin-top:16px}',
    '.o-mega-best-h{margin-bottom:8px!important;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6b7280}',
    '.o-mega-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
    '.o-dd-mega a.o-mega-card{display:flex;align-items:center;gap:12px;height:100%;padding:8px;border:1px solid #e5e7eb;text-align:left}',
    '.o-dd-mega a.o-mega-card:hover,.o-dd-mega a.o-mega-card:focus-visible{border-color:#111827}',
    '.o-dd-mega a.o-mega-card:hover .o-mega-card-name{text-decoration:underline}',
    '.o-mega-card-pic{display:block;flex:0 0 auto;width:80px;height:80px;overflow:hidden;background:#e5e7eb}',
    '.o-mega-card-pic img,.o-mega-thumb img{display:block;width:100%;height:100%;object-fit:contain}',
    '.o-mega-card-name{display:-webkit-box;overflow:hidden;font-size:15px;font-weight:600;line-height:1.2;-webkit-box-orient:vertical;-webkit-line-clamp:2}',
    '.o-mega-price{display:block;margin-top:4px;font-size:15px;font-weight:600}',
    '.o-mega-was{margin-left:8px;font-size:13px;font-weight:400;color:#6b7280;text-decoration:line-through}',
    '.o-mega-empty{margin-top:20px!important;max-width:28rem;font-size:15px;color:#4b5563}',
    '.o-dd-mega a.o-mega-inline{color:#111827!important;font-weight:600}',
    '.o-mega-thumbs{min-height:116px;overflow:hidden;padding:12px 24px;border-top:1px solid #e5e7eb}',
    '.o-mega-track{display:flex;width:max-content}',
    '.o-mega-row{display:flex;flex:0 0 auto;gap:12px;padding-right:12px}',
    '.o-mega-row li{flex:0 0 auto}',
    '.o-mega-row li[hidden]{display:none}',
    '.o-dd-mega a.o-mega-thumb{display:block;width:80px;height:80px;overflow:hidden;background:#e5e7eb;outline-offset:2px}',
    '.o-dd-mega a.o-mega-thumb:hover,.o-dd-mega a.o-mega-thumb:focus-visible{outline:2px solid #111827}',
    '@keyframes o-mega-turn{to{transform:translateX(-50%)}}',
    '.o-mega-track.o-turns{animation:o-mega-turn var(--o-mega-turn,50s) linear infinite}',
    '.o-mega-thumbs:hover .o-turns,.o-mega-thumbs:focus-within .o-turns{animation-play-state:paused}',
    '@media (prefers-reduced-motion:reduce){.o-mega-thumbs{overflow-x:auto}.o-mega-track.o-turns{animation:none}.o-mega-track>ul[aria-hidden="true"],.o-mega-copy{display:none}}',
    '.o-mega-strip{display:flex;flex-wrap:wrap;align-items:center;gap:0 28px;padding:0 24px;border-top:1px solid #e5e7eb;background:#f3f4f6}',
    '.o-dd-mega a.o-mega-chip{display:inline-flex;align-items:center;min-height:44px;font-size:15px;text-decoration:underline!important;text-underline-offset:3px}',
    // Tela baixa (notebook): o mesmo menu mais compacto, como a variante "short" do site.
    '@media (max-height:860px){.o-mega-grid{grid-template-columns:264px minmax(0,1fr)}.o-dd-mega .o-mega-item{min-height:48px;padding:6px 16px}.o-mega-stage{padding:16px}.o-mega-head{padding-bottom:8px}.o-mega-h{font-size:22px}.o-mega-sub{display:none}.o-mega-subs{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:12px!important}.o-dd-mega a.o-mega-sub-card{min-height:48px;padding:8px 16px}.o-mega-places{grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px 32px;margin-top:12px}.o-mega-uf{font-size:22px}.o-mega-cities{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:12px;margin-top:4px!important}.o-dd-mega a.o-mega-city{min-height:32px}.o-mega-find{margin-top:12px!important;padding-top:4px!important}.o-mega-more{display:none}.o-mega-card-pic{width:56px;height:56px}.o-mega-best{margin-top:12px}.o-mega-thumbs{min-height:80px;padding:8px 24px}.o-dd-mega a.o-mega-thumb{width:56px;height:56px}.o-dd-panel.o-dd-mega{max-height:calc(100vh - 130px)}}',
    '.o-nav-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}'
  ].join('');

  register({
    id: 'header-nav',
    shell: true, // também nas páginas de casca (home, coleções, conta/pedidos...)
    loading: false,
    ac: null,
    headerFix: null,
    fitTimer: null,

    mount() {
      if (!pageNow()) return this.unmount();
      // Idempotente pela existência do nosso conteúdo no <header> atual (o Turbo troca o <body> e o cabeçalho vem novo).
      if (document.querySelector('header [data-origens-nav]')) return;
      if (this.loading || navFailed) return;
      if (!this.parts()) return; // estrutura desconhecida: a INK segue sozinha
      this.loading = true;
      loadNav().then((config) => {
        this.loading = false;
        if (!config || !pageNow() || document.querySelector('header [data-origens-nav]')) return;
        const parts = this.parts();
        if (!parts) return;
        try { this.build(parts, config); } catch (err) { console.warn('[Use Origens] header-nav failed (non-critical):', err); navFailed = true; this.unmount(); }
      });
    },

    parts() {
      const header = document.querySelector('header.header') || document.querySelector('header');
      if (!header) return null;
      const desktop = header.querySelector('nav.navbar:not([data-controller])');
      const mobile = header.querySelector('nav.navbar[data-controller]');
      const top = mobile ? mobile.querySelector('.navbar__top') : null;
      if (!desktop && !top) return null;
      return { header: header, desktop: desktop, mobile: mobile, top: top, menu: mobile ? mobile.querySelector('#navbar-list-mobile') : null };
    },

    build(parts, config) {
      if (this.ac) this.ac.abort();
      // A tela da busca mora no <body>: um cabeçalho novo (a INK trocou só o <header>) não pode deixar a anterior sobrando.
      for (const old of document.querySelectorAll('form[data-origens-nav="search"]')) { if (!old.hidden) document.documentElement.style.overflow = ''; old.remove(); }
      this.ac = new AbortController();
      const signal = this.ac.signal;
      const self = this;
      const header = parts.header;
      const nativeLogo = header.querySelector('a.brand img');
      const logoSrc = nativeLogo ? nativeLogo.getAttribute('src') : '';
      const lupas = [];
      const fields = [];
      const dropdowns = [];

      const style = navEl('style', { 'data-origens-nav': 'style' });
      style.textContent = NAV_CSS;
      header.insertBefore(style, header.firstChild);
      // O painel de busca é ancorado ao cabeçalho: ele precisa ser um contêiner de posicionamento.
      if (getComputedStyle(header).position === 'static') { header.style.position = 'relative'; this.headerFix = header; }

      const logo = (cls) => {
        const link = navOut(NAV.home, cls, '');
        link.setAttribute('aria-label', NAV.name + ', página inicial');
        if (logoSrc) link.appendChild(navEl('img', { src: logoSrc, alt: '' }));
        link.appendChild(navEl('span', { class: 'o-nav-word', translate: 'no' }, 'Use Origens'));
        return link;
      };
      const makeLupa = () => {
        const button = navEl('button', { type: 'button', class: 'o-nav-lupa', 'aria-label': 'Buscar produtos', 'aria-expanded': 'false', 'aria-controls': 'o-nav-search', 'data-origens-nav': 'lupa' });
        const icon = navEl('span', { 'aria-hidden': 'true' }); icon.innerHTML = NAV_SVG.search; button.appendChild(icon);
        lupas.push(button);
        return button;
      };
      // O campo do topo no celular: um botão com cara de campo (abre o painel, cujo campo de verdade recebe o foco). As palavras que ele "digita" são
      // decoração (aria-hidden); o nome acessível é o texto parado. Movimento reduzido: o texto inteiro, sem cursor. Aba escondida: pausa na mesma letra.
      const makeField = () => {
        const button = navEl('button', { type: 'button', class: 'o-nav-field', 'aria-label': NAV_TYPING_STILL, 'aria-expanded': 'false', 'aria-controls': 'o-nav-search', 'data-origens-nav': 'lupa' });
        const icon = navEl('span', { 'aria-hidden': 'true' }); icon.innerHTML = NAV_SVG.search; button.appendChild(icon);
        const hint = navEl('span', { class: 'o-nav-hint', 'aria-hidden': 'true' });
        button.appendChild(hint);
        lupas.push(button);
        fields.push(button);
        // Sem matchMedia (ambiente sem tela) conta como movimento reduzido: nada de relógio rodando.
        const reduced = !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) { hint.textContent = NAV_TYPING_STILL; return button; }
        const words = NAV_TYPING_WORDS.map((w) => Array.from(w));
        let index = 0; let length = words[0].length; let erasing = false;
        const caret = navEl('span', { class: 'o-nav-caret' });
        const paint = () => { hint.textContent = NAV_TYPING_PREFIX + words[index].slice(0, length).join(''); hint.appendChild(caret); };
        // O mesmo ritmo da vitrine (nextTyping): digita, segura, apaga, intervalo, próxima palavra.
        const step = () => {
          const size = words[index].length;
          if (!erasing && length < size) { length += 1; return length === size ? NAV_HOLD_MS : NAV_TYPE_MS; }
          if (!erasing) { erasing = true; length = Math.max(0, size - 1); return size <= 1 ? NAV_GAP_MS : NAV_ERASE_MS; }
          if (length > 1) { length -= 1; return NAV_ERASE_MS; }
          if (length === 1) { length = 0; return NAV_GAP_MS; }
          index = (index + 1) % words.length; length = 1; erasing = false;
          return words[index].length <= 1 ? NAV_HOLD_MS : NAV_TYPE_MS;
        };
        let timer = null;
        const tick = () => {
          timer = null;
          if (document.hidden || !button.isConnected) return; // aba escondida: para; volta da mesma letra
          const delay = step(); paint();
          timer = setTimeout(tick, delay);
        };
        paint();
        timer = setTimeout(tick, NAV_HOLD_MS);
        document.addEventListener('visibilitychange', () => { if (!document.hidden && !timer && button.isConnected) timer = setTimeout(tick, NAV_HOLD_MS / 2); }, { signal: signal });
        signal.addEventListener('abort', () => { if (timer) clearTimeout(timer); timer = null; });
        return button;
      };

      // ── Busca: um único campo (painel compacto ancorado) ──────────────────────────────────────────────────────────────────────────────
      const form = navEl('form', { id: 'o-nav-search', role: 'search', 'data-origens-nav': 'search', hidden: '', action: NAV.search, method: 'get' });
      const label = navEl('label', { for: 'o-nav-q', class: 'o-nav-sr' }, 'Buscar produtos');
      const input = navEl('input', { id: 'o-nav-q', class: 'o-nav-input', type: 'search', name: 'q', maxlength: String(NAV_QUERY_MAX), enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Busque uma cidade, estampa ou coleção…', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'o-nav-list' });
      const go = navEl('a', { class: 'o-nav-go', 'data-origens-nav': 'link' }, 'Buscar');
      // Sugestões: a lista (listbox) e um rodapé ("Ver todos os produtos", nada encontrado, falha) que não é opção da lista.
      const sugg = navEl('div', { class: 'o-nav-sugg', hidden: '' });
      const list = navEl('div', { id: 'o-nav-list', role: 'listbox', 'aria-label': 'Resultados da busca' });
      const foot = navEl('div', { class: 'o-sr-foot' });
      const status = navEl('p', { class: 'o-nav-sr', 'aria-live': 'polite' });
      sugg.append(list, foot);
      // A tela da busca: o fundo (o próprio formulário) e a caixa (o diálogo) com o alto "O seu lugar, do seu jeito." + "Fechar ×".
      const box = navEl('div', { class: 'o-nav-box', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Buscar na Use Origens' });
      const head = navEl('div', { class: 'o-nav-head' });
      head.appendChild(navEl('p', {}, 'O seu lugar, do seu jeito.'));
      const closer = navEl('button', { type: 'button', class: 'o-nav-close' }, 'Fechar');
      const x = navEl('span', { 'aria-hidden': 'true' }); x.innerHTML = NAV_SVG.close; closer.appendChild(x);
      head.appendChild(closer);
      box.append(head, label, input, go, sugg, status);
      form.appendChild(box);
      if (NAV.theme && NAV_HEX.test(NAV.theme.primary || '')) form.style.setProperty('--o-nav-primary', NAV.theme.primary);
      // No <body>, não no <header>: o cabeçalho da INK cria o próprio empilhamento, e a tela ficaria por baixo dos botões flutuantes (WhatsApp, cupons).
      document.body.appendChild(form);

      // ── Dropdowns (Regiões, Demais categorias, Menu compacto): clique/teclado, um aberto por vez ────────────────────────────────────────────
      const closeDropdowns = (except) => {
        for (const dd of dropdowns) if (dd !== except && !dd.panel.hidden) { dd.panel.hidden = true; dd.button.setAttribute('aria-expanded', 'false'); }
      };
      const makeDropdown = (id, text, fill, onOpen) => {
        const root = navEl('div', { class: 'o-dd', 'data-dd': id });
        const button = navEl('button', { type: 'button', class: 'o-dd-btn', 'aria-expanded': 'false', 'aria-haspopup': 'true', 'aria-controls': 'o-dd-' + id });
        button.appendChild(document.createTextNode(text));
        const chevron = navEl('span', { 'aria-hidden': 'true' }); chevron.innerHTML = NAV_SVG.chevron; button.appendChild(chevron);
        const panel = navEl('div', { class: 'o-dd-panel', id: 'o-dd-' + id, hidden: '' });
        fill(panel);
        root.append(button, panel);
        const dd = { root: root, button: button, panel: panel };
        // Os itens do teclado: só os que a pessoa vê (o menu grande empilha os painéis das categorias; os escondidos são inertes) e que entram na ordem de Tab.
        const links = () => Array.from(panel.querySelectorAll('a, .o-mega-item')).filter((a) => !a.closest('[inert]') && a.getAttribute('tabindex') !== '-1');
        const open = (focusFirst) => {
          closeDropdowns(dd); setSearch(false, false);
          panel.hidden = false; button.setAttribute('aria-expanded', 'true');
          if (onOpen) onOpen(panel);
          if (focusFirst) { const first = links()[0]; if (first) first.focus(); }
        };
        const close = (refocus) => { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); if (refocus) button.focus(); };
        button.addEventListener('click', () => { if (panel.hidden) open(false); else close(false); }, { signal: signal });
        button.addEventListener('keydown', (event) => { if (event.key === 'ArrowDown') { event.preventDefault(); open(true); } }, { signal: signal });
        panel.addEventListener('keydown', (event) => {
          const items = links(); const at = items.indexOf(document.activeElement);
          if (event.key === 'Escape') { event.preventDefault(); close(true); }
          else if (event.key === 'ArrowDown') { event.preventDefault(); (items[at + 1] || items[0]).focus(); }
          else if (event.key === 'ArrowUp') { event.preventDefault(); (items[at - 1] || items[items.length - 1]).focus(); }
          else if (event.key === 'Home') { event.preventDefault(); items[0].focus(); }
          else if (event.key === 'End') { event.preventDefault(); items[items.length - 1].focus(); }
        }, { signal: signal });
        // Escolher um link fecha; sair do painel com Tab fecha.
        panel.addEventListener('click', (event) => { if (event.target && event.target.closest && event.target.closest('a')) close(false); }, { signal: signal });
        root.addEventListener('focusout', (event) => { if (!panel.hidden && event.relatedTarget && !root.contains(event.relatedTarget)) close(false); }, { signal: signal });
        dropdowns.push(dd);
        return root;
      };
      const linkList = (panel, items) => { for (const item of items) panel.appendChild(navCollectionLink(item)); };
      const stateLinks = (panel) => {
        for (const state of config.states) panel.appendChild(navOut(navStateHref(state), '', state.name));
        panel.appendChild(navOut(NAV.cities, '', 'Ver estados'));
      };
      // Topo da vitrine ("site"): linhas com a sigla do estado e a descrição embaixo do nome, como nos menus do site.
      const site = config.site;
      const articles = site ? site.blocks.find((b) => b.kind === 'articles') || null : null;
      // Com o menu grande, "Artigos" só continua como dropdown se ele NÃO traz todos os links do bloco (um site que ainda não manda o grupo): nenhum link se perde.
      const megaUrls = site && site.mega ? navMegaUrls(site.mega) : null;
      const articlesInMega = Boolean(articles && megaUrls && articles.items.every((item) => megaUrls.has(item.url)));
      const siteRow = (item) => {
        const a = navOut(item.url, item.badge || item.detail ? 'o-dd-row' : '', item.badge || item.detail ? '' : item.label);
        if (item.badge) a.appendChild(navEl('span', { class: 'o-dd-badge', 'aria-hidden': 'true' }, item.badge));
        if (item.badge || item.detail) {
          const text = navEl('span', { class: 'o-dd-txt' });
          text.appendChild(navEl('span', {}, item.label));
          if (item.detail) text.appendChild(navEl('span', { class: 'o-dd-sub' }, item.detail));
          a.appendChild(text);
        }
        return a;
      };
      const siteRows = (panel, items) => { for (const item of items) panel.appendChild(siteRow(item)); };
      const siteStates = (panel) => { siteRows(panel, site.states); if (site.statesMore) panel.appendChild(navOut(site.statesMore, '', 'Ver estados')); };
      // Um link da barra; o destacado leva as cores do CMS (variáveis como as do .menu-highlight do site).
      const siteBarLink = (item) => {
        const a = navOut(item.url, item.highlight ? 'o-hl' : '', item.label);
        const h = item.highlight;
        if (h) {
          if (h.background) { a.style.setProperty('--hl-bg', h.background); a.setAttribute('data-hl-bg', ''); }
          if (h.text) a.style.setProperty('--hl-text', h.text);
          if (h.underline) { a.style.setProperty('--hl-line', h.underline); a.setAttribute('data-hl-line', ''); }
        }
        return a;
      };

      // ── "Produtos" no desktop (site.mega): o menu grande do site ──────────────────────────────────────────────────────────────────────────────
      // A lista de categorias à esquerda, o painel da ativa à direita (cidades por estado, coleções de dentro, ou os mais vendidos), a faixa de miniaturas que gira
      // e as fichas das ocasiões. Pendurado na borda de baixo do cabeçalho (que é posicionado), como no site. O conteúdo nasce na PRIMEIRA abertura (o bloco do
      // desktop também existe no celular, onde ninguém o abre) e as fotos só para a categoria ativa: os painéis ficam todos na página (a caixa tem uma altura só),
      // mas um escondido não baixa imagem. TODO endereço do storefront sai por navOut (o cart-mirror leva o carrinho); o produto da INK é um link comum.
      const MEGA_COVER = 1300; const MEGA_STEP = 92; const MEGA_SPEED = 28;
      const megaLink = (url, cls) => (NAV_SITE_URL.test(url) ? navOut(url, cls, '') : navEl('a', { href: url, class: cls }));
      const megaPhoto = (url, alt) => { const img = navEl('img', { alt: alt, width: '80', height: '80', decoding: 'async' }); img.setAttribute('data-src', url); return img; };
      const megaFill = (img) => { const url = img.getAttribute('data-src'); if (url) { img.setAttribute('src', url); img.removeAttribute('data-src'); } };
      const megaView = (c, mega) => {
        const view = navEl('section', { class: 'o-mega-view', 'aria-label': c.label, 'data-on': '0' });
        view.setAttribute('inert', '');
        const head = navEl('div', { class: 'o-mega-head' });
        const title = navEl('div', { class: 'o-mega-title' });
        title.appendChild(navEl('p', { class: 'o-mega-h' }, c.label));
        if (c.detail) title.appendChild(navEl('p', { class: 'o-mega-sub' }, c.detail));
        head.appendChild(title);
        if (c.url) head.appendChild(navOut(c.url, 'o-mega-all', 'Ver tudo'));
        view.appendChild(head);
        if (c.kind === 'places') {
          const states = navEl('div', { class: 'o-mega-places' });
          for (const place of c.places) {
            const box = navEl('section', { 'aria-label': place.label });
            const name = navOut(place.url, 'o-mega-state', '');
            name.appendChild(navEl('span', { class: 'o-mega-uf', 'aria-hidden': 'true' }, place.uf));
            const text = navEl('span', { class: 'o-mega-text' });
            text.appendChild(navEl('span', { class: 'o-mega-name' }, place.label));
            if (place.detail) text.appendChild(navEl('span', { class: 'o-mega-detail' }, place.detail));
            name.appendChild(text);
            box.appendChild(name);
            if (place.cities.length > 0) {
              const list = navEl('ul', { class: 'o-mega-cities' });
              for (const city of place.cities) { const li = navEl('li'); const a = navOut(city.url, 'o-mega-city', city.label); a.setAttribute('title', city.label); li.appendChild(a); list.appendChild(li); }
              box.appendChild(list);
            }
            box.appendChild(navOut(place.url, 'o-mega-all-of', 'Todas de ' + place.label));
            states.appendChild(box);
          }
          view.appendChild(states);
          view.appendChild(navEl('div', { class: 'o-mega-find' })).appendChild(navOut(site.journey.url, 'o-mega-find-link', 'Não achou? Busque a sua cidade'));
        } else if (c.subcategories.length > 0) {
          const list = navEl('ul', { class: 'o-mega-subs' });
          for (const sub of c.subcategories) {
            const li = navEl('li');
            const a = navOut(sub.url, 'o-mega-sub-card', '');
            a.appendChild(navEl('span', { class: 'o-mega-name' }, sub.label));
            if (sub.detail) a.appendChild(navEl('span', { class: 'o-mega-detail' }, sub.detail));
            li.appendChild(a); list.appendChild(li);
          }
          view.appendChild(list);
        } else if (c.best.length > 0) {
          const label = c.bestRanked ? 'Mais vendidos' : 'Em destaque';
          const box = navEl('section', { class: 'o-mega-best', 'aria-label': label });
          box.appendChild(navEl('p', { class: 'o-mega-best-h', 'aria-hidden': 'true' }, label));
          const list = navEl('ul', { class: 'o-mega-cards' });
          c.best.forEach((p, i) => {
            const li = navEl('li', i >= 4 ? { class: 'o-mega-more' } : {});
            const a = navEl('a', { href: p.url, class: 'o-mega-card' });
            const pic = navEl('span', { class: 'o-mega-card-pic', 'aria-hidden': 'true' });
            pic.appendChild(megaPhoto(p.image, ''));
            const text = navEl('span', { class: 'o-mega-text' });
            text.appendChild(navEl('span', { class: 'o-mega-card-name' }, p.name));
            if (p.price) {
              const price = navEl('span', { class: 'o-mega-price' }, p.price);
              if (p.listPrice) price.appendChild(navEl('s', { class: 'o-mega-was' }, p.listPrice));
              text.appendChild(price);
            }
            a.append(pic, text); li.appendChild(a); list.appendChild(li);
          });
          box.appendChild(list); view.appendChild(box);
        } else {
          const note = navEl('p', { class: 'o-mega-empty' });
          if (c.url) { note.appendChild(document.createTextNode('Todas as estampas de ' + c.label + ' numa página só. ')); note.appendChild(navOut(c.url, 'o-mega-inline', 'Ver tudo')); } else note.textContent = 'Nada por aqui ainda.';
          view.appendChild(note);
        }
        return view;
      };
      const buildMega = (panel) => {
        const mega = site.mega;
        const rail = navEl('ul', { class: 'o-mega-rail' });
        const stage = navEl('div', { class: 'o-mega-stage' });
        const strip = navEl('div', { class: 'o-mega-thumbs' });
        const entries = [];
        // A faixa de miniaturas da categoria ativa: gira devagar, para sob o ponteiro e o foco, e com "menos movimento" é uma fileira que se rola (as cópias somem).
        const showStrip = (category) => {
          strip.textContent = '';
          const items = category.thumbs;
          if (items.length === 0) return;
          const turns = items.length >= 6;
          const times = turns ? Math.max(1, Math.ceil(MEGA_COVER / (items.length * MEGA_STEP))) : 1;
          const track = navEl('div', { class: turns ? 'o-mega-track o-turns' : 'o-mega-track' });
          if (turns) track.style.setProperty('--o-mega-turn', Math.round((times * items.length * MEGA_STEP) / MEGA_SPEED) + 's');
          for (let repeat = 0; repeat < (turns ? 2 : 1); repeat++) {
            const row = navEl('ul', { class: 'o-mega-row' });
            if (repeat === 1) row.setAttribute('aria-hidden', 'true');
            for (let k = 0; k < times; k++) {
              for (const thumb of items) {
                const hidden = repeat === 1 || k > 0;
                const li = navEl('li', hidden && k > 0 ? { class: 'o-mega-copy' } : {});
                const a = megaLink(thumb.url, 'o-mega-thumb');
                a.setAttribute('title', thumb.name);
                if (hidden) a.setAttribute('tabindex', '-1');
                const img = megaPhoto(thumb.image, hidden ? '' : thumb.name);
                img.addEventListener('error', () => { li.hidden = true; }, { signal: signal });
                megaFill(img);
                a.appendChild(img); li.appendChild(a); row.appendChild(li);
              }
            }
            track.appendChild(row);
          }
          strip.appendChild(track);
        };
        let current = -1;
        const activate = (index) => {
          if (index === current) return;
          current = index;
          entries.forEach((entry, i) => {
            const on = i === index;
            if (on) { entry.view.removeAttribute('inert'); entry.view.removeAttribute('aria-hidden'); entry.item.setAttribute('aria-current', 'true'); } else { entry.view.setAttribute('inert', ''); entry.view.setAttribute('aria-hidden', 'true'); entry.item.removeAttribute('aria-current'); }
            entry.view.setAttribute('data-on', on ? '1' : '0');
            entry.item.classList.toggle('o-on', on);
          });
          for (const img of entries[index].view.querySelectorAll('img[data-src]')) megaFill(img);
          showStrip(entries[index].category);
        };
        mega.categories.forEach((c, index) => {
          const li = navEl('li');
          // Um grupo sem página própria é um botão; as categorias são links para a sua página.
          const item = c.url ? navOut(c.url, 'o-mega-item', '') : navEl('button', { type: 'button', class: 'o-mega-item' });
          const text = navEl('span', { class: 'o-mega-text' });
          text.appendChild(navEl('span', { class: 'o-mega-name' }, c.label));
          if (c.detail) text.appendChild(navEl('span', { class: 'o-mega-detail' }, c.detail));
          item.appendChild(text);
          const arrow = navEl('span', { class: 'o-mega-arrow', 'aria-hidden': 'true' }); arrow.innerHTML = NAV_SVG.next; item.appendChild(arrow);
          item.addEventListener('mouseenter', () => activate(index), { signal: signal });
          item.addEventListener('focus', () => activate(index), { signal: signal });
          if (!c.url) item.addEventListener('click', () => activate(index), { signal: signal });
          li.appendChild(item); rail.appendChild(li);
          const view = megaView(c, mega);
          stage.appendChild(view);
          entries.push({ category: c, item: item, view: view });
        });
        // Duas colunas: as setas para baixo e para cima percorrem a lista de categorias (cada uma mostra o seu painel); a seta para a direita entra no painel da ativa
        // e a da esquerda volta à categoria.
        panel.addEventListener('keydown', (event) => {
          const at = document.activeElement;
          if (event.key === 'ArrowRight' && at && at.classList.contains('o-mega-item')) {
            const first = entries[current].view.querySelector('a');
            if (first) { event.preventDefault(); first.focus(); }
          } else if (event.key === 'ArrowLeft' && at && !at.classList.contains('o-mega-item') && panel.contains(at)) { event.preventDefault(); entries[current].item.focus(); }
        }, { signal: signal });
        const grid = navEl('div', { class: 'o-mega-grid' });
        grid.append(rail, stage);
        panel.append(grid, strip);
        if (mega.strip.length > 0) {
          const ribbon = navEl('div', { class: 'o-mega-strip' });
          for (const link of mega.strip) ribbon.appendChild(navOut(link.url, 'o-mega-chip', link.label));
          panel.appendChild(ribbon);
        }
        activate(0);
      };

      // ── Busca: abrir/fechar/enviar ────────────────────────────────────────────────────────────────────────────────────────────────────────
      const isOpen = () => !form.hidden;
      const closeNativeMenu = () => {
        const burger = document.getElementById('menu-hamburger');
        if (burger && burger.getAttribute('aria-expanded') === 'true') burger.click();
      };
      // A página atrás não rola enquanto a tela da busca está aberta (como o diálogo da vitrine); fechar devolve o que estava.
      let pageOverflow = null;
      function setSearch(open, focus) {
        if (open === isOpen()) { if (open && focus) input.focus(); return; }
        if (open) { closeNativeMenu(); closeDropdowns(null); } // busca, menu lateral e dropdowns nunca abertos juntos
        form.hidden = !open;
        const root = document.documentElement;
        if (open) { pageOverflow = root.style.overflow; root.style.overflow = 'hidden'; }
        else if (pageOverflow !== null) { root.style.overflow = pageOverflow; pageOverflow = null; }
        for (const button of lupas) button.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) input.focus();
        else if (focus) { const visible = lupas.find((b) => b.getClientRects().length > 0) || lupas[0]; if (visible) visible.focus(); }
      }
      const query = () => input.value.replace(/\s+/g, ' ').trim().slice(0, NAV_QUERY_MAX);
      // O "Buscar" só é um link quando há texto: sem href não há navegação (nem snapshot do carrinho) para consulta vazia.
      const sync = () => {
        const text = query();
        if (!text) { go.removeAttribute('href'); return; }
        const url = new URL(NAV.search);
        url.searchParams.set('q', text);
        go.setAttribute('href', url.href);
      };
      // ── Sugestões enquanto digita (as mesmas da vitrine). Só a resposta ao texto ATUAL aparece; a anterior é cancelada a cada tecla. ─────────────
      let suggestTimer = null;
      let suggestAc = null;
      let active = -1;
      const options = () => Array.from(list.querySelectorAll('[role="option"]'));
      const setActive = (index) => {
        const all = options();
        active = all.length === 0 ? -1 : (index + all.length) % all.length;
        all.forEach((el, i) => el.setAttribute('aria-selected', i === active ? 'true' : 'false'));
        if (active >= 0) { input.setAttribute('aria-activedescendant', all[active].id); if (all[active].scrollIntoView) all[active].scrollIntoView({ block: 'nearest' }); }
        else input.removeAttribute('aria-activedescendant');
      };
      const showSugg = (rows, footNodes, announce) => {
        list.replaceChildren(...rows);
        foot.replaceChildren(...footNodes);
        sugg.hidden = rows.length === 0 && footNodes.length === 0;
        input.setAttribute('aria-expanded', rows.length > 0 ? 'true' : 'false');
        active = -1; input.removeAttribute('aria-activedescendant');
        status.textContent = announce || '';
      };
      const allLink = (text) => {
        const url = new URL(NAV.search); url.searchParams.set('q', text);
        const p = navEl('p', {}); p.appendChild(navOut(url.href, '', 'Ver todos os produtos para “' + text + '” →'));
        return p;
      };
      let optionId = 0;
      const row = (r, other) => {
        // Um caminho da vitrine é saída NOSSA (leva o carrinho junto, como os outros links do topo); produto da INK e artigo da Uma Penca, links comuns.
        const a = r.dest === 'site' ? navOut(r.href, 'o-sr-row', '') : navEl('a', { href: r.href, class: 'o-sr-row' });
        a.setAttribute('role', 'option'); a.setAttribute('aria-selected', 'false'); a.setAttribute('tabindex', '-1'); a.id = 'o-sr-' + (++optionId);
        if (r.image) {
          const img = navEl('img', { src: r.image, alt: '', loading: 'lazy', decoding: 'async', class: 'o-sr-img' });
          img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true }); // imagem quebrada: quadro vazio, sem ícone nem salto
          a.appendChild(img);
        }
        const text = navEl('span', { class: 'o-sr-x' });
        text.appendChild(navEl('span', { class: 'o-sr-t' }, r.title));
        const place = r.kind === 'locality' || r.kind === 'state';
        const sub = [(!place && (other || r.kind === 'page') && r.tag) ? r.tag + ' · ' : '', r.subtitle || '', other && NAV_REGION_NAME[r.region] ? ' · ' + NAV_REGION_NAME[r.region] : ''].join('');
        if (sub) text.appendChild(navEl('span', { class: 'o-sr-s' }, sub));
        a.appendChild(text);
        a.addEventListener('mousemove', () => { const i = options().indexOf(a); if (i !== active) setActive(i); }, { signal: signal });
        return a;
      };
      const renderSugg = (text, data) => {
        const rows = [];
        const section = (id, title, items, other) => {
          if (items.length === 0) return;
          const group = navEl('div', { role: 'group', 'aria-labelledby': 'o-sr-g-' + id });
          group.appendChild(navEl('p', { class: 'o-sr-h', id: 'o-sr-g-' + id, role: 'presentation' }, title));
          for (const r of items) group.appendChild(row(r, other));
          rows.push(group);
        };
        for (const g of data.groups) section(g.group, NAV_BUSCA_GROUPS[g.group], g.items, false);
        section('others', 'Em outras regiões', data.others, true);
        const count = data.groups.reduce((n, g) => n + g.items.length, data.others.length);
        const footNodes = [];
        if (count === 0 && text.length >= 2) {
          const p = navEl('p', {}, 'Não encontramos nada com esse nome.');
          p.appendChild(navEl('span', { class: 'o-sr-muted' }, 'Tente o nome de uma cidade, de uma estampa ou de uma coleção.'));
          footNodes.push(p);
        }
        if (text.length >= 2) footNodes.push(allLink(text));
        showSugg(rows, footNodes, text.length === 0 ? '' : count > 0 ? count + ' resultados. Use as setas para navegar.' : text.length >= 2 ? 'Nenhum resultado.' : '');
        // Como na vitrine: a primeira sugestão já vem marcada e Enter a abre ("pelotas" + Enter = Pelotas); as setas trocam.
        if (count > 0) setActive(0);
      };
      const suggest = () => {
        clearTimeout(suggestTimer);
        if (suggestAc) { suggestAc.abort(); suggestAc = null; }
        const text = query();
        if (!text) { showSugg([], [], ''); return; }
        suggestTimer = setTimeout(async () => {
          const ac = new AbortController();
          suggestAc = ac;
          const timer = setTimeout(() => ac.abort(), NAV_FETCH_MS);
          try {
            const response = await fetch(withRegion(NAV_BUSCA) + '&q=' + encodeURIComponent(text), { credentials: 'omit', headers: { accept: 'application/json' }, signal: ac.signal });
            if (!response.ok) throw new Error('status');
            const data = navBusca(await response.json());
            if (!data) throw new Error('schema');
            if (suggestAc === ac && query() === text) renderSugg(text, data);
          } catch (_) {
            // Sem sugestões: o campo continua levando à página de resultados da vitrine (Enter ou "Buscar").
            if (suggestAc === ac && query() === text) showSugg([], text.length >= 2 ? [allLink(text)] : [], '');
          } finally {
            clearTimeout(timer);
            if (suggestAc === ac) suggestAc = null;
          }
        }, NAV_DEBOUNCE_MS);
      };
      const submit = () => {
        // A sugestão marcada (a primeira, ou a escolhida pelas setas): Enter a abre, como na vitrine. Sem sugestões, a página de resultados.
        const chosen = active >= 0 ? options()[active] : null;
        if (chosen) { chosen.click(); return; }
        sync();
        if (!go.hasAttribute('href')) { input.focus(); return; } // vazio ou só espaços: não navega, devolve o foco ao campo
        go.click();
      };
      input.addEventListener('input', () => { sync(); suggest(); }, { signal: signal });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' && options().length > 0) { event.preventDefault(); setActive(active + 1); }
        else if (event.key === 'ArrowUp' && options().length > 0) { event.preventDefault(); setActive(active < 0 ? -1 : active - 1); }
      }, { signal: signal });
      form.addEventListener('submit', (event) => { event.preventDefault(); submit(); }, { signal: signal });
      closer.addEventListener('click', () => setSearch(false, true), { signal: signal });
      // Tocar no fundo escurecido (fora da caixa) fecha.
      form.addEventListener('click', (event) => { if (event.target === form) setSearch(false, true); }, { signal: signal });
      // O foco fica dentro da tela da busca (Tab e Shift+Tab dão a volta) e Escape fecha de qualquer lugar dela.
      box.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { event.preventDefault(); setSearch(false, true); return; }
        if (event.key !== 'Tab') return;
        const stops = [closer, input, ...Array.from(foot.querySelectorAll('a'))].filter((el) => el.getClientRects().length > 0);
        const at = stops.indexOf(document.activeElement);
        if (event.shiftKey && at <= 0) { event.preventDefault(); stops[stops.length - 1].focus(); }
        else if (!event.shiftKey && at === stops.length - 1) { event.preventDefault(); stops[0].focus(); }
      }, { signal: signal });
      go.addEventListener('click', (event) => { if (!go.hasAttribute('href')) { event.preventDefault(); input.focus(); } }, { signal: signal });
      const onLupa = () => { if (isOpen() && query()) submit(); else setSearch(!isOpen(), true); };

      // ── Desktop ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
      if (parts.desktop) {
        const block = navEl('div', { 'data-origens-nav': 'desktop' });
        block.appendChild(logo('o-nav-logo'));
        const links = navEl('nav', { class: 'o-nav-links', 'aria-label': 'Principal' });
        const full = navEl('div', { class: 'o-nav-full' });
        const compact = navEl('div', { class: 'o-nav-compact' });
        if (site) {
          // O topo da vitrine: Sua cidade, Estados ▾, Categorias ▾ (com as descrições) e os links da barra, na mesma ordem. Com o menu grande (site.mega), "Produtos ▾"
          // toma o lugar de Estados, Categorias e (quando traz os links dele) Artigos, como no site.
          full.appendChild(navOut(site.journey.url, '', site.journey.label));
          if (site.mega) full.appendChild(makeDropdown('produtos', site.mega.label, (panel) => { panel.classList.add('o-dd-mega'); }, (panel) => { if (!panel.firstChild) buildMega(panel); }));
          if (!site.mega && site.states.length > 0) full.appendChild(makeDropdown('regioes', NAV_STATES_LABEL, (panel) => { panel.classList.add('o-dd-states'); siteStates(panel); }));
          if (!site.mega && site.categories.length > 0) {
            full.appendChild(makeDropdown('demais', site.categoriesLabel, (panel) => {
              panel.classList.add('o-dd-center');
              // Com descrições, duas colunas a partir de cinco (como o site); sem, uma lista.
              if (site.categories.some((c) => c.detail) && site.categories.length > 4) panel.classList.add('o-dd-wide');
              siteRows(panel, site.categories);
            }));
          }
          // "Artigos ▾" (Canecas, Ecobags): o bloco "articles" do menu, logo depois de Categorias, como no site; os links soltos da barra vêm depois.
          if (articles && !articlesInMega) full.appendChild(makeDropdown('artigos', articles.label, (panel) => siteRows(panel, articles.items)));
          for (const item of site.bar) full.appendChild(siteBarLink(item));
          links.appendChild(full);
          // Compacto (mesmos dados, uma só apresentação): Menu ▾ com tudo.
          compact.appendChild(makeDropdown('menu', 'Menu', (panel) => {
            panel.appendChild(navOut(site.journey.url, '', site.journey.label));
            if (site.states.length > 0) { panel.appendChild(navEl('hr', { class: 'o-dd-sep' })); panel.appendChild(navEl('p', { class: 'o-dd-h' }, NAV_STATES_LABEL)); siteStates(panel); }
            if (site.categories.length > 0) { panel.appendChild(navEl('hr', { class: 'o-dd-sep' })); panel.appendChild(navEl('p', { class: 'o-dd-h' }, site.categoriesLabel)); siteRows(panel, site.categories); }
            if (articles) { panel.appendChild(navEl('hr', { class: 'o-dd-sep' })); panel.appendChild(navEl('p', { class: 'o-dd-h' }, articles.label)); siteRows(panel, articles.items); }
            if (site.bar.length > 0) { panel.appendChild(navEl('hr', { class: 'o-dd-sep' })); for (const item of site.bar) panel.appendChild(navOut(item.url, '', item.label)); }
          }));
          links.appendChild(compact);
        } else {
          // Layout completo: Regiões ▾, coleções do Topo, Demais categorias ▾ (só se houver), Cidades.
          full.appendChild(makeDropdown('regioes', NAV_STATES_LABEL, stateLinks));
          for (const item of config.top) full.appendChild(navCollectionLink(item));
          if (config.more.length > 0) full.appendChild(makeDropdown('demais', config.moreLabel, (panel) => linkList(panel, config.more)));
          links.appendChild(full);
          // Layout compacto (mesmos dados, uma só apresentação): Menu ▾ com Regiões, Coleções e Demais categorias.
          compact.appendChild(makeDropdown('menu', 'Menu', (panel) => {
            panel.appendChild(navEl('p', { class: 'o-dd-h' }, NAV_STATES_LABEL)); stateLinks(panel);
            if (config.top.length > 0) { panel.appendChild(navEl('hr', { class: 'o-dd-sep' })); panel.appendChild(navEl('p', { class: 'o-dd-h' }, 'Coleções')); linkList(panel, config.top); }
            if (config.more.length > 0) { panel.appendChild(navEl('hr', { class: 'o-dd-sep' })); panel.appendChild(navEl('p', { class: 'o-dd-h' }, config.moreLabel)); linkList(panel, config.more); }
          }));
          links.appendChild(compact);
          links.appendChild(navOut(NAV.cities, '', 'Cidades'));
        }
        block.appendChild(links);
        block.appendChild(makeLupa());
        parts.desktop.insertBefore(block, parts.desktop.firstElementChild);

        // Cabe tudo? Mede com o layout completo; se estoura, muda só a apresentação. Sem observers: carga, fontes, resize (debounce) e mudança de rota.
        const fit = () => {
          if (!block.isConnected) return;
          block.removeAttribute('data-compact');
          if (block.getClientRects().length > 0 && links.scrollWidth > links.clientWidth + 1) block.setAttribute('data-compact', '');
          closeDropdowns(null);
        };
        window.addEventListener('resize', () => { clearTimeout(self.fitTimer); self.fitTimer = setTimeout(fit, 120); }, { signal: signal });
        fit();
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (block.isConnected) fit(); });
      }

      // ── Mobile ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
      if (parts.top) {
        // [☰] [campo] [etiqueta] [carrinho]: o campo ocupa o lugar do logo nativo (escondido), no meio, e cresce; a etiqueta entra no grupo da direita,
        // onde estava a lupa nativa (escondida), antes do carrinho.
        const nativeBrand = parts.top.querySelector(':scope > a.brand');
        const nativeSearch = parts.top.querySelector('button[aria-label="Pesquisar"]');
        const field = makeField();
        const mobileLogo = logo('o-nav-logo o-nav-tag');
        if (nativeBrand) nativeBrand.insertAdjacentElement('beforebegin', field); else parts.top.appendChild(field);
        if (nativeSearch) nativeSearch.insertAdjacentElement('beforebegin', mobileLogo); else field.insertAdjacentElement('afterend', mobileLogo);
        if (parts.menu) {
          const section = navEl('section', { 'data-origens-nav': 'menu', 'aria-label': 'Navegação principal' });
          section.appendChild(site ? navOut(site.journey.url, 'o-cta', site.journey.menuLabel) : navOut(NAV.cities, 'o-cta', 'Encontrar minha cidade'));
          const accordion = (id, text, fill) => {
            const wrap = navEl('div', { class: 'o-acc' });
            const button = navEl('button', { type: 'button', class: 'o-acc-btn', 'aria-expanded': 'false', 'aria-controls': 'o-acc-' + id });
            button.appendChild(document.createTextNode(text));
            const chevron = navEl('span', { 'aria-hidden': 'true' }); chevron.innerHTML = NAV_SVG.chevron; button.appendChild(chevron);
            const list = navEl('div', { class: 'o-acc-list', id: 'o-acc-' + id, hidden: '' });
            fill(list);
            button.addEventListener('click', () => { const open = list.hidden; list.hidden = !open; button.setAttribute('aria-expanded', open ? 'true' : 'false'); }, { signal: signal });
            wrap.append(button, list);
            return wrap;
          };
          if (site) {
            // Os blocos do menu do site, na ordem e com os títulos publicados: os links do "Comprar" à vista; Categorias, Estados e Regiões em accordion.
            // Com "Produtos" (site.mega): ele toma o lugar de "Comprar", "Categorias" e "Estados" (cada um já coberto por ele); "Artigos" também, quando o menu já
            // traz todos os links dele (Canecas e Ecobags são um grupo de Produtos); as outras regiões ficam.
            if (site.mega) navProducts(section, site, parts.menu, signal);
            for (const block of site.blocks) {
              if (site.mega && (block.kind === 'primary' || block.kind === 'categories' || block.kind === 'states')) continue;
              if (articlesInMega && block.kind === 'articles') continue;
              if (block.kind === 'primary' || block.kind === 'articles') {
                section.appendChild(navEl('p', { class: 'o-nav-title' }, block.label));
                for (const item of block.items) section.appendChild(navOut(item.url, '', item.label));
              } else {
                section.appendChild(accordion(block.kind, block.label, (box) => {
                  for (const item of block.items) box.appendChild(navOut(item.url, '', item.label));
                  if (block.kind === 'states' && site.statesMore) box.appendChild(navOut(site.statesMore, '', 'Ver estados'));
                }));
              }
            }
          } else {
            section.appendChild(accordion('regioes', NAV_STATES_LABEL, (list) => { for (const state of config.states) list.appendChild(navOut(navStateHref(state), '', state.name)); list.appendChild(navOut(NAV.cities, '', 'Ver estados')); }));
            if (config.top.length > 0) {
              section.appendChild(navEl('p', { class: 'o-nav-title' }, 'Coleções'));
              for (const item of config.top) section.appendChild(navCollectionLink(item));
            }
            if (config.more.length > 0) section.appendChild(accordion('demais', config.moreLabel, (list) => linkList(list, config.more)));
          }
          parts.menu.insertBefore(section, parts.menu.firstChild);
          // "Dashboard" sem destino válido (bugado): some da vista; Meus pedidos, Sair, Entrar, Rastreio, Trocar pedido e WhatsApp nativos ficam.
          for (const a of parts.menu.querySelectorAll('li a')) {
            const href = a.getAttribute('href') || '';
            if (/^\s*dashboard\s*$/i.test(a.textContent || '') && (href === '' || href === '#' || /^javascript:/i.test(href))) { const item = a.closest('li'); if (item) item.setAttribute('data-origens-hide', ''); }
          }
        }
      }

      for (const button of lupas) button.addEventListener('click', () => (fields.indexOf(button) >= 0 ? setSearch(true, true) : onLupa()), { signal: signal });
      // Cliques fora fecham os dropdowns; abrir o menu lateral nativo fecha a busca e os dropdowns (sem sobreposição).
      document.addEventListener('click', (event) => {
        const target = event.target;
        if (dropdowns.some((dd) => !dd.panel.hidden && !dd.root.contains(target))) closeDropdowns(null);
        if (target && target.closest && target.closest('#menu-hamburger')) { if (isOpen()) setSearch(false, false); closeDropdowns(null); }
      }, { capture: true, signal: signal });
      document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && dropdowns.some((dd) => !dd.panel.hidden)) closeDropdowns(null); }, { signal: signal });
      for (const name of ['turbo:visit', 'turbo:before-render', 'pagehide']) document.addEventListener(name, () => { closeDropdowns(null); if (isOpen()) setSearch(false, false); }, { signal: signal });
    },

    unmount() {
      this.loading = false;
      clearTimeout(this.fitTimer);
      if (this.ac) { this.ac.abort(); this.ac = null; }
      if (this.headerFix) { this.headerFix.style.position = ''; this.headerFix = null; }
      // A tela da busca aberta quando a página sai (Turbo): a rolagem da página volta.
      if (document.querySelector('form[data-origens-nav="search"]:not([hidden])')) document.documentElement.style.overflow = '';
      for (const node of document.querySelectorAll('[data-origens-nav]')) node.remove();
      for (const node of document.querySelectorAll('[data-origens-hide]')) node.removeAttribute('data-origens-hide');
    }
  });

  // ── Aba de WhatsApp, logo acima da aba de Ajuda ────────────────────────────────────────────────────────────────────────────────────────────
  // Destino: o link de WhatsApp que a própria INK já publica na página (telefone e mensagem dela; nada inventado). Sem link ou sem o Ajuda, não aparece.
  // Posição: calculada a partir do retângulo REAL do Ajuda (que a INK já posiciona com margens próprias); recuada (acima do aviso de cookies) ou escondida, nunca os controles nativos.
  // TAB_SIZE também define a largura da aba de Ajuda (mais abaixo): mesma largura => bordas alinhadas na pilha.
  // TAB_Z: medido ao vivo na INK — o slide ATIVO do carrossel de imagens do produto usa z-index:30 com transform (cria seu próprio contexto de
  // empilhamento na raiz do documento); em telas baixas/estreitas a aba de WhatsApp cai na faixa vertical da imagem. 31 garante que a aba
  // sempre fique por cima da foto, e ainda bem abaixo de qualquer modal real (carrinho, pós-compra), que usam z-index muito mais alto.
  const WA_HOSTS = ['api.whatsapp.com', 'wa.me', 'web.whatsapp.com'];
  const TAB_SIZE = 44;
  const TAB_GAP = 8;
  const TAB_Z = 31;
  function waHref() {
    for (const a of document.querySelectorAll('a[href*="whatsapp.com"], a[href^="https://wa.me/"]')) {
      if (a.id === 'o-wa-fab') continue;
      try {
        const url = new URL(a.getAttribute('href'), window.location.href);
        if (url.protocol === 'https:' && WA_HOSTS.indexOf(url.hostname) !== -1 && !url.username && !url.password) return url.href;
      } catch (_) { /* link inválido: ignora */ }
    }
    return null;
  }
  const waShown = (selector) => { const el = document.querySelector(selector); return !!el && el.getClientRects().length > 0; };
  const waIntersects = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  register({
    id: 'whatsapp-fab',
    shell: true,
    ac: null,
    timer: null,

    mount() {
      if (!pageNow()) return this.unmount();
      const help = document.querySelector('[data-controller~="ink-store--help-button"]');
      const href = help ? waHref() : null;
      let fab = document.getElementById('o-wa-fab');
      if (!help || !href || help.getClientRects().length === 0) { if (fab) { fab.hidden = true; fab.style.display = 'none'; } return; }
      if (!fab) {
        fab = navEl('a', { id: 'o-wa-fab', href: href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Falar pelo WhatsApp', title: 'Falar pelo WhatsApp', 'data-origens-fab': '' });
        fab.style.cssText = 'position:fixed;z-index:' + TAB_Z + ';display:flex;align-items:center;justify-content:center;width:' + TAB_SIZE + 'px;height:' + TAB_SIZE + 'px;border-radius:10px;background:#25d366;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.25);text-decoration:none;outline-offset:3px';
        fab.innerHTML = NAV_SVG.whatsapp;
        document.body.appendChild(fab);
        if (!this.ac) {
          this.ac = new AbortController();
          const signal = this.ac.signal;
          const later = () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.place(), 60); };
          // Sem observers: só eventos (cliques abrem/fecham Ajuda, carrinho, menu e modal; rolagem/resize movem barras fixas; o teclado virtual muda o viewport).
          window.addEventListener('resize', later, { signal: signal });
          window.addEventListener('scroll', later, { passive: true, signal: signal });
          document.addEventListener('click', later, { capture: true, signal: signal });
          document.addEventListener('keydown', later, { signal: signal });
          if (window.visualViewport) window.visualViewport.addEventListener('resize', later, { signal: signal });
        }
      }
      if (fab.getAttribute('href') !== href) fab.setAttribute('href', href);
      this.place();
    },

    // Acima do Ajuda; escondido quando algo nativo precisa do espaço.
    place() {
      const fab = document.getElementById('o-wa-fab');
      const help = document.querySelector('[data-controller~="ink-store--help-button"]');
      if (!fab || !help) return;
      // Garante que o Ajuda já esteja no tamanho FECHADO (44px) antes de medir: os dois widgets são independentes e, sem isto, na primeira
      // montagem esta aba mediria o botão nativo ainda largo (128px) e ficaria desalinhada da aba de Ajuda por um instante (ou até o próximo evento).
      ajudaSync();
      const rect = help.getBoundingClientRect();
      // clientWidth/clientHeight (NUNCA innerWidth/innerHeight) para converter em "right"/"bottom": innerWidth inclui a barra de rolagem, mas o
      // "right:0" de um elemento fixed é medido sem ela — a diferença (a largura da barra) desalinhava esta aba do Ajuda em telas com barra visível.
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const panelOpen = waShown('[data-controller~="ink-store--help-button"] [data-ink-store--help-button-target="linksList"]');
      const burger = document.getElementById('menu-hamburger');
      const menuOpen = !!burger && burger.getAttribute('aria-expanded') === 'true';
      const keyboard = !!window.visualViewport && window.visualViewport.height < window.innerHeight - 120;
      // Âncora: o topo do Ajuda; se o aviso de cookies (que na INK cobre o Ajuda no mobile) ocupa aquela coluna, recuamos para ACIMA dele: nunca o cobrimos.
      let anchor = rect.top;
      const banner = document.querySelector('.cookie-acceptance');
      if (banner && banner.getClientRects().length > 0) { const b = banner.getBoundingClientRect(); if (b.left < rect.right && b.right > rect.left && b.top < rect.bottom) anchor = Math.min(anchor, b.top); }
      const bottom = vh - anchor + TAB_GAP;
      const right = Math.max(0, vw - rect.right + (rect.width - TAB_SIZE) / 2);
      fab.style.bottom = bottom + 'px';
      fab.style.right = right + 'px';
      const ours = { left: vw - right - TAB_SIZE, right: vw - right, top: vh - bottom - TAB_SIZE, bottom: vh - bottom };
      const header = document.querySelector('header');
      const noRoom = ours.top < (header ? Math.max(0, header.getBoundingClientRect().bottom) : 0) + 8;
      const covered = fixedBuyBars().some((el) => waIntersects(ours, el.getBoundingClientRect()));
      const blocked = panelOpen || menuOpen || keyboard || noRoom || covered || waShown('.cart-drawer.open') || waShown('#modal-wrapper');
      fab.hidden = blocked;
      fab.style.display = blocked ? 'none' : 'flex';
    },

    unmount() {
      clearTimeout(this.timer);
      if (this.ac) { this.ac.abort(); this.ac = null; }
      const fab = document.getElementById('o-wa-fab');
      if (fab) fab.remove();
    }
  });

  // ── Aba de Ajuda: o MESMO botão e menu nativos da INK, só reestilizados ────────────────────────────────────────────────────────────────────
  // Não recriamos handlers, links nem o painel: a INK continua abrindo/fechando e o clique fora já fecha sozinha. Só reduzimos e alongamos o
  // botão fechado (ícone em cima, "Ajuda?" na vertical, mesma largura da aba de WhatsApp) e acrescentamos o que falta nela: Escape fecha e
  // devolve o foco, e os rótulos de acessibilidade. Estrutura desconhecida (sem botão, sem painel ou sem o texto/ícone esperado) => nada muda.
  const AJUDA_CLOSED_HEIGHT = 108;
  const AJUDA_PANEL_GAP = 8;
  function ajudaParts() {
    const help = document.querySelector('[data-controller~="ink-store--help-button"]');
    const btn = help ? help.querySelector('button') : null;
    const list = help ? help.querySelector('[data-ink-store--help-button-target="linksList"]') : null;
    const wrap = btn ? btn.querySelector('[data-ink-store--help-button-target="iconAndTextHelp"]') : null;
    if (!help || !btn || !list || !wrap || wrap.children.length < 2) return null;
    return { help: help, btn: btn, list: list, wrap: wrap };
  }
  const ajudaIsOpen = (list) => !list.classList.contains('hidden');
  // Painel: a INK o posiciona sozinha (floating-ui) medindo o BOTÃO na hora de abrir — calibrado para o pill largo original (128×48). Com o
  // botão fechado agora bem mais alto (para caber o texto vertical), aquela conta jogava o painel longe da pilha de abas. Assumimos a posição
  // nós mesmos (com !important: sempre vence o inset/transform que a INK escreve sem !important, seja qual for a ordem), abrindo à ESQUERDA da
  // aba e com a base alinhada à base do botão (perto do "×" de fechar) — a apresentação pedida, sem tocar nos links/handlers de dentro.
  function ajudaPlacePanel(parts) {
    const rect = parts.btn.getBoundingClientRect();
    // clientWidth/clientHeight, não innerWidth/innerHeight (veja o comentário em whatsapp-fab.place): a barra de rolagem não entra na conta.
    const right = document.documentElement.clientWidth - rect.left + AJUDA_PANEL_GAP;
    const bottom = Math.max(8, document.documentElement.clientHeight - rect.bottom);
    const style = parts.list.style;
    style.setProperty('position', 'fixed', 'important');
    style.setProperty('inset', 'auto', 'important');
    style.setProperty('transform', 'none', 'important');
    style.setProperty('margin', '0', 'important');
    style.setProperty('top', 'auto', 'important');
    style.setProperty('left', 'auto', 'important');
    style.setProperty('right', right + 'px', 'important');
    style.setProperty('bottom', bottom + 'px', 'important');
    style.setProperty('max-height', 'min(70vh, 400px)', 'important');
    style.setProperty('overflow-y', 'auto', 'important');
  }
  function ajudaClearPanel(list) {
    for (const prop of ['position', 'inset', 'transform', 'margin', 'top', 'left', 'right', 'bottom', 'max-height', 'overflow-y']) list.style.removeProperty(prop);
  }
  // Fechado: aba estreita e alta (ícone em cima, "Ajuda?" na vertical embaixo). Aberto: a própria INK já encolhe o botão a um quadrado com "×"
  // (e esconde este wrap sozinha) — nossos estilos saem do caminho para não brigar com a classe "hidden" dela; só o painel continua nosso.
  // Função solta (não só método do widget): a aba de WhatsApp chama isto antes de medir o Ajuda, para nunca ler o tamanho largo por engano.
  function ajudaSync() {
    const parts = ajudaParts();
    if (!parts) return;
    const open = ajudaIsOpen(parts.list);
    parts.btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    const label = Array.from(parts.wrap.children).find((el) => !el.querySelector('svg'));
    if (open) {
      parts.btn.style.width = ''; parts.btn.style.height = ''; parts.btn.style.padding = ''; parts.btn.style.borderRadius = '';
      parts.wrap.style.cssText = '';
      if (label) label.style.cssText = '';
      ajudaPlacePanel(parts);
    } else {
      parts.btn.style.width = TAB_SIZE + 'px';
      parts.btn.style.height = AJUDA_CLOSED_HEIGHT + 'px';
      parts.btn.style.padding = '8px 4px';
      parts.btn.style.borderRadius = '10px';
      parts.wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px';
      if (label) label.style.cssText = 'writing-mode:vertical-rl;transform:rotate(180deg);font-size:12px;font-weight:600;letter-spacing:.02em;white-space:nowrap';
      ajudaClearPanel(parts.list);
    }
  }

  register({
    id: 'ajuda-tab',
    shell: true,
    ac: null,
    timer: null,

    mount() {
      if (!pageNow()) return this.unmount();
      const parts = ajudaParts();
      if (!parts) return;
      if (!parts.btn.hasAttribute('data-origens-ajuda')) {
        parts.btn.setAttribute('data-origens-ajuda', '');
        parts.btn.setAttribute('aria-label', 'Abrir ajuda');
        parts.btn.setAttribute('aria-haspopup', 'true');
        if (!parts.list.id) parts.list.id = 'o-ajuda-list';
        parts.btn.setAttribute('aria-controls', parts.list.id);
        // O tema anima mudanças de tamanho (transition do CSS dele). Sem isto, a aba de WhatsApp mediria o botão NO MEIO da animação
        // (largura intermediária, nem 128 nem 44) e ficaria alguns pixels desalinhada até a transição terminar.
        parts.btn.style.transition = 'none';
      }
      if (!this.ac) {
        this.ac = new AbortController();
        const signal = this.ac.signal;
        const later = () => { clearTimeout(this.timer); this.timer = setTimeout(ajudaSync, 60); };
        // Sem observers: reagimos aos mesmos eventos da aba de WhatsApp (clique abre/fecha o menu; teclado só precisa do Escape).
        window.addEventListener('resize', later, { signal: signal });
        window.addEventListener('scroll', later, { passive: true, signal: signal });
        document.addEventListener('click', later, { capture: true, signal: signal });
        document.addEventListener('keydown', (event) => {
          const p = ajudaParts();
          if (event.key === 'Escape' && p && ajudaIsOpen(p.list)) { event.preventDefault(); p.btn.click(); p.btn.focus(); }
          later();
        }, { signal: signal });
        if (window.visualViewport) window.visualViewport.addEventListener('resize', later, { signal: signal });
      }
      ajudaSync();
    },

    unmount() {
      clearTimeout(this.timer);
      if (this.ac) { this.ac.abort(); this.ac = null; }
      const parts = ajudaParts();
      if (!parts || !parts.btn.hasAttribute('data-origens-ajuda')) return;
      parts.btn.removeAttribute('data-origens-ajuda');
      parts.btn.removeAttribute('aria-label'); parts.btn.removeAttribute('aria-haspopup'); parts.btn.removeAttribute('aria-controls'); parts.btn.removeAttribute('aria-expanded');
      parts.btn.style.width = ''; parts.btn.style.height = ''; parts.btn.style.padding = ''; parts.btn.style.borderRadius = ''; parts.btn.style.transition = '';
      parts.wrap.style.cssText = '';
      const label = Array.from(parts.wrap.children).find((el) => !el.querySelector('svg'));
      if (label) label.style.cssText = '';
      ajudaClearPanel(parts.list);
    }
  });
`;
