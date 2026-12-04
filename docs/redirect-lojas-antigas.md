# Redirect das lojas antigas (Use Norte e Use Centro-Oeste) para a loja única

16/10/2026. Os produtos de Norte e Centro-Oeste foram migrados para a Use Sul, que agora vende as três regiões (loja única). Os
planos das lojas antigas foram desativados, e quem chega por um link antigo vai para o lugar certo.

## O que o Worker da loja antiga faz com `LEGACY_REDIRECT=on` (`src/legacy-redirect.js`)

| Caminho | Destino |
|---|---|
| `/usenorte/product/<slug>` com correspondência no mapa | `https://www.usesul.com.br/usesul/product/<slug novo>?origens_r=norte` (o mesmo produto na loja única, com a região de origem) |
| `/usenorte/collections/<slug>` com correspondência no mapa (`c:<slug>`) | a página equivalente no storefront: estado (`/norte/ro`), coleção (`/norte/colecoes/fala-daqui`) ou busca do estilo (`/norte/busca?q=Território`) |
| produto ou coleção sem correspondência, `/usenorte`, `/products`, `/about` | `https://useorigens.com.br/norte` |
| `/usenorte/orders*`, carrinho, checkout, conta, qualquer outro | **sem redirect**: segue para a INK (quem comprou acompanha o pedido) |

- **Parâmetros:** só os de campanha seguem (`utm_*`, `fbclid`, `gclid`…).
- **Status:** 302 por padrão; **301 no ar desde 04/12/2026** (`LEGACY_REDIRECT_STATUS=301`; `use-norte-widget` `25b36b89`, `use-centro-widget` `2549cea4`).
- **Mapa de produtos:** fica no KV `LEGACY_MAP` (slug antigo → slug novo). Vem só das correspondências **confirmadas** da reconciliação: Norte 30.575, Centro-Oeste 37.306.
- **Mapa de coleções:** mesmo KV, chave `c:<slug>`, com um caminho do storefront como valor. O Worker só aceita um destino dentro da região da loja; qualquer outro vai para a home da região. Norte 39, Centro-Oeste 34 (`redirect-colecoes-use-*.bulk.json`). O critério:
  - **estado:** UF, nome do estado e `ZZ - XX - UF` vão para `/<região>/<uf>`;
  - **estilo:** Território, Legado, Traço, Tipografia, Gentílico, Feito em, Ponto de Origem e Eixo (Coordenadas) vão para a busca do estilo, porque a loja única não tem uma coleção pública por estilo;
  - **coleção:** Da Nossa Terra e Fala Daqui vão para a coleção de mesmo nome;
  - **sem equivalente:** as linhas de merch (Made in, Básicos, Identidade, Fala de Onde, 10/10, Lenda, Dito, Personalizados…) vão para a home da região.

  Cada destino foi conferido com 200, e as buscas trazem de 448 a 504 resultados.

## Deploy (dono)

```bash
# 1. KV do mapa (um por loja) e carga
npx wrangler kv namespace create LEGACY_MAP_NORTE      # anotar o id
npx wrangler kv namespace create LEGACY_MAP_CENTRO
npx wrangler kv bulk put --namespace-id <id norte>  <...>/redirect-usenorte.bulk.json --remote
npx wrangler kv bulk put --namespace-id <id centro> <...>/redirect-usecentro.bulk.json --remote
# 2. TOML legado (mesmas rotas e KV do carrinho do TOML resolvido + LEGACY_MAP + LEGACY_REDIRECT=on)
node scripts/legacy-toml.mjs norte <id norte>
node scripts/legacy-toml.mjs centro <id centro>
# 3. deploy com as MESMAS --var da versão no ar (wrangler versions view <versão> --name use-<loja>-widget)
npx wrangler deploy -c wrangler.norte.legado.resolved.toml --var ...    # idem centro
```

**Rollback:** `npx wrangler rollback <versão anterior> --name use-<loja>-widget`. O KV pode ficar, porque sem `LEGACY_REDIRECT` ninguém o lê.

## Domínio antigo da Use Sul (`www.usesul.com.br/usesul`)

A Use Sul é a própria loja única: em 16/10/2026 ela passou para `loja.useorigens.com.br/useorigens` (`SINGLE_STORE_DOMAIN=next`) e o domínio antigo só redireciona
(`src/domain-move.js`). Diferente do Norte e do Centro-Oeste, aqui **não há mapa no KV**: é a mesma loja, e o caminho vai inteiro com os parâmetros.

Conferido ao vivo em 03/12/2026 (`curl -I`, seguindo cada salto):

| Pedido no domínio antigo | Cadeia |
|---|---|
| `/usesul`, `/usesul/`, `/`, `/usesul/products` | 302 → home da loja na INK (`loja.useorigens.com.br/useorigens`). **Termina na INK, não em `/sul`.** |
| `/usesul/product/<slug>` e as outras páginas | 302 → o mesmo caminho no domínio novo |
| `/usesul/collections/<uf>` e `<modelo>` (rs, sc, pr…; territorio, legado…) | 302 → domínio novo → 301 (`old-collections.js`, só se a INK responde 404) → `https://useorigens.com.br/sul/rs` → 301 para o www → 200 (3 saltos) |
| `/usesul/collections/<coleção que a INK tem>` (ex.: `fala-daqui`) | 302 → página da coleção na INK |
| `/usesul/collections` (sem slug) | 302 → 404 na INK |

### O que muda com este PR (nada muda sem a variável)

- **`FORMER_HOME_REDIRECT=on`** (padrão desligado; só o valor exato `on` liga): no domínio **antigo**, a raiz e `/usesul/products` vão para a home da região no storefront
  (`https://www.useorigens.com.br/sul`, ou `/norte` e `/centro-oeste` se o cookie ou `?origens_r=` do visitante for outra região), como o Norte e o Centro-Oeste antigos já fazem.
  Só os parâmetros de campanha (`utm_*`, `fbclid`, `gclid`…) seguem. GET/HEAD; outros métodos continuam no redirect de sempre. A home da INK no domínio novo, produto, coleções,
  pedidos, carrinho e checkout **não mudam**. O status segue `DOMAIN_MOVE_STATUS` (302, ou 301). O health mostra `former_home_redirect`.
  É a ideia de 04/10 de levar quem chega por `usesul.com.br/usesul` à home do storefront, limitada ao domínio antigo (onde já é tudo redirect; o risco de Turbo/CORS da home da INK não existe).
- **Sem o salto do www** no redirect de coleção antiga: o `Location` já aponta para `https://www.useorigens.com.br/...` (campo `redirectOrigin` em `stores.js`). `storefront`, usado nas APIs e na validação de links, não mudou.
- Ficou como está: o 302 e a cadeia de 2 saltos das coleções (a checagem de 404 precisa perguntar à INK, então não dá para encurtar no domínio antigo sem chamá-la). O Norte e o Centro-Oeste antigos ainda apontam para o domínio sem www (um salto a mais).

### No ar desde 04/12/2026

`FORMER_HOME_REDIRECT=on` está publicado no `use-sul-widget` (versão `6b29f058`; rollback `89596dc1`, a anterior, sem a variável). Conferido ao vivo: `/usesul`, `/`, `/usesul/products` →
302 `https://www.useorigens.com.br/sul` (`x-origens-moved-to: storefront`); `utm_*`/`fbclid` seguem e o resto cai; `?origens_r=norte` → `/norte`; produto, coleção da INK, `POST` e a loja nova
(`loja.useorigens.com.br`) iguais ao de antes; coleção antiga `rs` em 2 saltos. A variável também está em `wrangler.production.toml`: sem isso o `release-tema.sh` para ("existe na produção e não no TOML")
e os outros releases a desligariam. Para desligar: apague a linha e publique, ou `wrangler rollback`.

### Deploy (dono)

```bash
# 1. veja as --var da versão no ar e repita TODAS (o deploy troca o conjunto de variáveis; SINGLE_STORE_DOMAIN="next" já está no [vars] de wrangler.production.toml)
npx wrangler versions view <versão no ar> --name use-sul-widget
# 2. ligar a raiz do domínio antigo → storefront (tudo o mais igual ao que está no ar)
npx wrangler deploy -c wrangler.production.toml --var ...mesmas... --var FORMER_HOME_REDIRECT:on
# 3. conferir
curl -sI https://www.usesul.com.br/usesul | grep -i "^location\|^x-origens"   # Location: https://www.useorigens.com.br/sul + x-origens-moved-to: storefront
curl -s https://www.usesul.com.br/__origens/health | grep -o '"former_home_redirect":[a-z]*'
```

**Rollback:** `npx wrangler rollback <versão anterior> --name use-sul-widget` (ou redeploy sem `FORMER_HOME_REDIRECT`).

### 302 → 301 e mudança de endereço

Com 302 o Google mantém as URLs antigas indexadas. Passar para permanente é só variável (`DOMAIN_MOVE_STATUS=301` no Sul, `LEGACY_REDIRECT_STATUS=301` no Norte e no Centro-Oeste), depois de conferir os destinos;
só então vem a mudança de endereço no Search Console (a ferramenta exige 301 em todo o domínio antigo).

**O que é difícil de desfazer:** não é o cache do navegador (todos estes redirects mandam `Cache-Control: no-store`, ver `domain-move.js` e `legacy-redirect.js`), e sim o Google consolidar as URLs antigas
nas novas. Voltar a 302 é só tirar a variável, mas o que o Google já consolidou não volta de imediato.

**Estado em 04/12/2026 (dono autorizou "pode"):**
- Norte e Centro-Oeste: **301 no ar** (só `LEGACY_REDIRECT_STATUS`; mesmo código da `main`, variáveis iguais às da produção). Conferido antes×depois: os 10 redirects de cada loja mudaram de 302 para 301, todo `Location`
  igual, pedidos/login/rastreio iguais. Cadeia da raiz: `www.use<loja>.com.br/` 301 (origem) → `/use<loja>` 301 → `useorigens.com.br/<região>` 301 → `www` 200. Rollback: `npx wrangler rollback <versão anterior> --name use-<loja>-widget`
  (Norte `b1cd2e06-2101-4910-b555-45af440d9215`, Centro-Oeste `a1892daf-51b3-4ce5-b024-a5cbb6229706`).
- Sul: `DOMAIN_MOVE_STATUS = "301"` está no TOML (este PR). Vira 301 no deploy depois do merge, com as mesmas variáveis da produção (o `release-tema.sh --check` para antes desse deploy, porque o TOML já diz 301
  e a produção ainda não tem a variável; rode-o depois como confirmação).
- `scripts/legacy-toml.mjs` agora grava `LEGACY_REDIRECT_STATUS = "301"` no TOML legado gerado, para uma regeneração não voltar a 302 em silêncio.

**Search Console** (feito pelo dono; uma solicitação por propriedade antiga: `usesul.com.br`, `usenorte.com.br`, `usecentro.com.br`, todas para `useorigens.com.br`): a ferramenta valida o 301 na raiz de cada uma. Manter
os redirects por pelo menos ~180 dias. O apex `usenorte.com.br` (sem `www`) não respondeu em 04/12: se a ferramenta recusar a mudança, olhar primeiro isso.
