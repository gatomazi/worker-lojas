# Portão contra a raspagem das páginas de produto

Código: `src/portao.js` (e as 4 linhas de ligação em `src/worker.js`). Testes: `test/portao.unit.test.js` e `test/portao.workerd.test.js`.
Estado ao abrir o PR: **desligado** (nenhum segredo existe; o Worker em produção não muda de comportamento).

## O problema (medido em 10 e 11/12/2026)

Uma farm abre as páginas de produto da loja em **navegadores de verdade**: o JavaScript roda, o GA4 e o contador de visitas da INK contam. O GA4 passou de ~500
sessões/dia para 46 mil em 10/12 (99% "Direct", 1 página por sessão, 31 mil URLs de entrada diferentes: a varredura do catálogo).

As regras da Cloudflare só veem o que vai **na requisição**, e a farm falsifica isso:

| O que a Cloudflare vê (cabeçalho) | O que o navegador diz por dentro (JavaScript, GA4) |
|---|---|
| 5,9 mil de 19,9 mil PDPs servidas em 6 h (05h–11h BRT de 11/12) com `OPR/` no `User-Agent` (as regras 9 e 10 isentam `OPR/`), vindas das mesmas operadoras da farm | 2 sessões Opera em 8 dias; o navegador diz Safari 16.5/18.x ou Chrome 122–138 |
| 7,3 mil requisições com `Referer: www.useorigens.com.br` e sem `origens_r` (o storefront sempre o põe no link) | `(direct)` / `(none)` |
| `Accept-Language` que passa a regra 8 | idioma **English** em 99,5% das sessões de 11/12 |

O cliente que compra é o oposto: de 03 a 05/12 foram 40 compras, **todas** com navegador em português; as 259 sessões em inglês não compraram.

## Como funciona

A **1ª abertura** de uma página de produto por um navegador **sem o cookie do portão** recebe uma página mínima (sem GA4, sem pixel, sem script da INK, `no-store`,
`noindex`). O script dela manda ao Worker o que o navegador diz de si (`navigator.languages`, `webdriver`, `maxTouchPoints`, `userAgent`) e o Worker confere com
os cabeçalhos da mesma requisição:

- **passa** (algum idioma é `pt`, sem automação, `navigator.userAgent` igual ao cabeçalho, celular com toque): grava o cookie `uo_portao` (HMAC-SHA256 preso ao
  User-Agent, `HttpOnly; Secure; SameSite=Lax`, 7 dias) e a página recarrega **a mesma URL** (`utm_*`, `fbclid`, `origens_r` ficam). O cliente vê uma volta a mais, uma vez por semana;
- **não passa** (celular em inglês, por exemplo): aparece o botão **"Continuar para a loja"**; um toque de verdade grava o cookie. **Ninguém é bloqueado.**

Quem tem o cookie, e tudo que não é "primeira abertura de navegador", segue direto para a INK: sub-requisições (`Sec-Fetch-Mode` diferente de `navigate`), Turbo
(a navegação interna da INK), prefetch, POST, outras páginas (home, carrinho, checkout, conta). Nunca passam pelo portão: **Google, Meta e Railway** (ASN
15169, 32934, 400940), **Bing** (ASN 8075 + User-Agent do Bing) e os **pré-visualizadores de link** (WhatsApp, Telegram, Twitter, Slack… sem `Sec-Fetch-Mode: navigate`).
Qualquer erro nosso entrega a página da INK (falha aberta).

## Estados (segredos do Worker, não variáveis)

| `PORTAO_MODE` | Efeito |
|---|---|
| ausente / `off` | nada acontece (padrão; o Worker de hoje) |
| `dry-run` | o portão **não** aparece; a página da INK sai como sempre com um sinalizador no fim do `<body>` que manda o veredito ao log |
| `on:10`, `on:50`, `on` | o portão aparece em 10%, 50% ou 100% das aberturas sem cookie; exige `PORTAO_SECRET` (≥ 16 caracteres), senão fica desligado e o `/__origens/health` mostra `portao_status: "no-secret"` |

São **segredos** (`wrangler secret put`) de propósito: o `wrangler deploy` não os toca, então os releases do tema/navbar (que passam as variáveis por `--var` e
comparam as demais com o TOML) não desligam o portão sem querer. Os scripts de release ignoram os bindings `PORTAO_*` (`parseVersionBindings`). O TOML e as rotas
**não mudam**: a rota da PDP e a de `/__origens/*` já chamam o Worker.

## Roteiro (cada passo com aprovação)

```bash
cd use-origens-workers   # branch com este PR já em produção
# 0. deploy normal do release (o portão segue desligado); conferir: curl .../__origens/health  ->  portao_mode "off"

# 1. dry-run: mede sem aparecer para ninguém
printf 'dry-run' | npx wrangler secret put PORTAO_MODE -c wrangler.production.toml
npx wrangler tail use-sul-widget -c wrangler.production.toml --format json | grep portao-probe     # 20–30 min de amostra
```

No dry-run cada abertura sem cookie manda um `portao-probe` com `ok`, `reasons`, `campaign` (a URL tinha `utm_*`/`fbclid`/`gclid`/`ttclid`; vem do navegador, não do `Referer`, que depende da política de referenciador da INK), `ref`, `asn`, `country`.
**Ir ou não ir:**
- entre os que têm `campaign: true` (quase todos clientes reais de anúncio), a reprovação precisa ser ≈ 0; se passar de ~3%, **não ligar** e olhar os `reasons`;
- no total, a reprovação deve acompanhar os ~99% de "English" do GA4 (se a maioria reprovar por `user-agent`, é o Opera/UA falsificado).

```bash
# 2. ligar aos poucos
printf '%s' "$(openssl rand -base64 36)" | npx wrangler secret put PORTAO_SECRET -c wrangler.production.toml
printf 'on:10'  | npx wrangler secret put PORTAO_MODE -c wrangler.production.toml     # depois on:50, depois on

# ROLLBACK (instantâneo, sem deploy):
printf 'off' | npx wrangler secret put PORTAO_MODE -c wrangler.production.toml
```

Trocar `PORTAO_SECRET` invalida todos os cookies (todos passam pelo portão de novo, sem dano).

**Depois de ligar, acompanhar:** sessões do GA4 por hora com idioma English na loja (a medida que bate com o contador da INK: 39.155 do painel contra 36,3 mil do GA4 em 10/12 até 16:59), as em português, o Paid Social, e os pedidos por dia.

## Limites (o que isto não é)

- **Eleva o custo da farm, não é à prova de bot.** Quem a operar pode passar ajustando o idioma e o User-Agent do navegador (ou tocando no botão). Hoje ela não faz isso. Se adaptar, o passo seguinte é trocar o botão por um desafio do Cloudflare Turnstile (precisa de um widget criado pelo dono).
- **Atribuição:** o referenciador externo da 1ª abertura (Google orgânico, Instagram sem UTM) vira o da própria loja e o GA4 a conta como direta. Campanhas pagas seguem pela URL. Em 11/12, orgânico + social sem UTM eram ~60 sessões/dia.
- **O caminho de adaptação mais provável:** as exceções do portão (`X-Turbo-Request-Id`, `Turbo-Frame`, `Sec-Purpose`, `Sec-Fetch-Mode` diferente de `navigate`, User-Agent de pré-visualizador sem `Sec-Fetch-Mode: navigate`) olham cabeçalhos que o cliente controla, e esta farm já falsifica cabeçalhos (User-Agent, Referer): é a mesma classe de furo da isenção `OPR/` das regras 9 e 10. Se ela passar a mandar `X-Turbo-Request-Id` ou `Sec-Fetch-Mode: cors` nas aberturas, o portão deixa de pegá-la; a resposta é ainda não confiar nesses cabeçalhos (ex.: exigir o cookie também nas sub-requisições que levam a página inteira) ou ir para o Turnstile.
- Só protege a **página de produto** (a home e as coleções ficam de fora nesta versão).
- Cliente com JavaScript desligado vê o aviso para ativá-lo (a loja da INK não funciona sem ele de qualquer jeito); com cookies bloqueados vê o aviso de cookies em vez de entrar em laço.
- Os logs (`console.log`) só aparecem com `wrangler tail`; não há observabilidade persistente ligada neste Worker.
