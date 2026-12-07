// clarity: Microsoft Clarity (mapas de calor e gravações de sessão) nas páginas da INK em que o loader já roda. O ID do projeto é público e vem de
// src/stores.js (CLARITY_ID → STORE.clarity): o MESMO projeto do storefront; a sessão da INK leva superficie=ink e a região para separar no painel.
// Desligada = nem o módulo entra no loader: a INK fica exatamente como é.
//
// ONDE RODA: só no produto e nas páginas de casca de catálogo (home, listagem, coleções, sobre). NUNCA em conta, pedidos, rastreio, trocas, login, carrinho
// ou checkout: gravação de sessão não pode pegar nome, endereço nem pedido. O Turbo Drive mantém o JavaScript vivo entre páginas e o Clarity carregado não se
// descarrega; por isso, depois que ele carrega, qualquer visita Turbo para FORA desse escopo vira navegação completa (`turbo:before-visit`): a página seguinte
// nasce sem ele. (Voltar/avançar pelo histórico não passa por esse evento: é o limite conhecido.)
//
// CONSENTIMENTO: a INK só tem um aviso informativo de cookies (`.cookie-acceptance`, removido do DOM quando o visitante aceita; ele chega no HTML com
// `hidden` e o controller da INK o remove ou revela). O Clarity nasce DEPOIS do aceite: aviso ainda no DOM = não carrega (e o módulo reavalia a cada mudança
// do DOM, então carrega no instante em que o aviso some). É a mesma regra do tracking.js. Troque CLARITY_WAIT_FOR_NOTICE para false para gravar também sem
// aceite (o storefront já decidiu assim em 25/09/2026, src/lib/consent/policy.ts, igual às tags nativas da INK).
//
// Se `window.clarity` já existir (alguém instalou na INK), não carregamos de novo. Nunca envia nada por conta própria além das tags `superficie` e `regiao`:
// nem carrinho, nem cart_ref, nem dado pessoal; todo campo de formulário em que a pessoa foca fica mascarado (`data-clarity-mask`).
export const CLARITY = String.raw`
  const CLARITY_ID = STORE.clarity || null;
  const CLARITY_WAIT_FOR_NOTICE = true;
  const CLARITY_SHELL_KINDS = ['home', 'products', 'about', 'collection']; // fora: orders, order, exchanges (dados de pedido e de pessoa)
  const CLARITY_NOTICE = '.cookie-acceptance, [data-controller~="ink-store--cookie-acceptance"]';
  const clarityState = { loaded: false, guard: false };

  function clarityNoticeAccepted() {
    return !CLARITY_WAIT_FOR_NOTICE || !document.querySelector(CLARITY_NOTICE);
  }
  // Esta rota (só o pathname) pode ter Clarity? Produto da loja, ou página de casca que não seja de conta/pedido.
  function clarityScope(pathname) {
    if (pathAllowed(pathname)) return true;
    return shellPath(pathname) && CLARITY_SHELL_KINDS.indexOf(shellPageKind(pathname, INK_BASE)) >= 0;
  }

  // O snippet oficial do Clarity, só com a guarda de "já existe" (a mesma do storefront).
  function clarityLoad() {
    if (clarityState.loaded || !CLARITY_ID) return;
    clarityState.loaded = true;
    if (typeof window.clarity !== 'function') {
      window.clarity = function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
      const el = document.createElement('script');
      el.async = true;
      el.src = 'https://www.clarity.ms/tag/' + CLARITY_ID;
      const first = document.getElementsByTagName('script')[0];
      if (first && first.parentNode) first.parentNode.insertBefore(el, first); else (document.head || document.documentElement).appendChild(el);
    }
    window.clarity('set', 'superficie', 'ink');
    window.clarity('set', 'regiao', STORE.region);
    document.addEventListener('focusin', (event) => {
      const field = event.target;
      if (field && field.matches && field.matches('input, textarea, select')) field.setAttribute('data-clarity-mask', 'True');
    }, true);
    clarityGuardLeaving();
  }

  // Depois de carregado ele não descarrega: qualquer visita Turbo para fora do escopo vira navegação completa.
  function clarityGuardLeaving() {
    if (clarityState.guard) return;
    clarityState.guard = true;
    document.addEventListener('turbo:before-visit', (event) => {
      try {
        const raw = event.detail && event.detail.url;
        if (!raw) return;
        const target = new URL(raw, window.location.href);
        if (target.origin !== window.location.origin || clarityScope(target.pathname)) return;
        event.preventDefault();
        window.location.assign(target.href);
      } catch (_) { /* nunca quebra a navegação */ }
    }, true);
  }

  register({
    id: 'clarity',
    shell: true,

    mount() {
      try {
        if (!CLARITY_ID || clarityState.loaded || !clarityScope(window.location.pathname) || !clarityNoticeAccepted()) return;
        clarityLoad();
      } catch (err) { console.warn('[Use Origens] clarity falhou (não crítico):', err); }
    },

    unmount() { /* o Clarity carregado não se descarrega; a saída do escopo é tratada por clarityGuardLeaving */ }
  });
`;
