# Microsoft Clarity na INK (`clarity`)

A INK não deixa o lojista colocar scripts livres nas páginas, mas o loader do Worker roda em todas as páginas de produto e de casca. A chave `clarity`
usa isso para instalar o **Microsoft Clarity** (mapas de calor e gravações de sessão) na INK, no **mesmo projeto do storefront** (`yv1dnesj58`,
`NEXT_PUBLIC_CLARITY_PROJECT_ID`). Para separar INK de storefront no painel do Clarity, filtre pelo endereço da página (`loja.useorigens.com.br` ×
`www.useorigens.com.br`): este módulo não envia nenhuma tag personalizada. O ID é público e fica em `CLARITY_ID` (`src/stores.js`); o formato é validado em `test/stores.test.js` (o ID entra em URL de script).

## Onde roda e onde nunca roda

- **Roda:** página de produto da loja e páginas de casca de catálogo: home, listagem de produtos, coleções e sobre.
- **Nunca roda:** conta e pedidos (`/orders`, `/orders/<pedido>`, rastreio), trocas e devoluções, login, carrinho e checkout. Gravação de sessão não pode pegar
  nome, endereço nem pedido. O checkout continua **sem nenhum script nosso** (só CSS do tema).
- **Saída de escopo:** o Turbo Drive mantém o JavaScript vivo entre páginas e o Clarity carregado não se descarrega. Por isso, depois que ele carrega, qualquer
  visita Turbo para fora do escopo vira navegação completa (`turbo:before-visit` → `preventDefault` + `location.assign`): a página seguinte nasce sem ele.
  Limite conhecido: voltar/avançar pelo histórico não passa por esse evento.
- Todo `input`, `textarea` e `select` em que a pessoa foca recebe `data-clarity-mask="True"`, seja qual for o modo de máscara do projeto. Vale conferir as
  primeiras gravações da INK no painel do Clarity (o cabeçalho da INK logada pode mostrar o nome da pessoa).

## O Clarity que a INK já tem (GTM)

A INK carrega um Clarity **próprio**, por GTM (`GTM-TJWKDN9`, projeto `hrk9uhzp1n`, que não é nosso), em **todas** as páginas, inclusive login, antes e
independente do aceite do aviso. Por isso:

- um `window.clarity` já existente **não** é motivo para desistir: só deduplicamos o NOSSO script (a 1ª versão desistia, e na 1ª visita o nosso nunca carregava);
- não chamamos `clarity("set", ...)`: o `window.clarity` pode ser o da INK, e tag nossa não entra no projeto dela;
- medido em navegador real, com a biblioteca real e o GTM ativo, em qualquer ordem (o nosso antes, depois, ou logo após o aceite): **a sessão é gravada no
  nosso projeto**. O projeto da INK não enviou nenhuma sessão nas medições. Se algum dia o GTM da INK deixar de carregar o Clarity dela, nada muda aqui.
- o Clarity da INK continua rodando nas páginas onde o nosso nunca roda (login, pedidos, checkout); o que ele grava lá não é nosso e não passa por este módulo.

## Consentimento (decisão do dono)

A INK só tem um aviso informativo de cookies (`.cookie-acceptance`). Ele chega no HTML com `hidden`; o controller da INK o **remove do DOM** ao aceitar
(conferido em navegador real: depois do aceite e de recarregar, o elemento não existe mais). Regra do módulo: **aviso ainda no DOM = o Clarity não carrega**; o
módulo reavalia a cada mudança do DOM e carrega no instante em que o aviso some. É a mesma regra do `tracking.js`.

O storefront decidiu em 25/09/2026 que a medição não espera o banner (`src/lib/consent/policy.ts`), igual às tags nativas da INK, que disparam antes e
independentemente do aviso. O padrão aqui é o conservador (esperar o aceite), por ser gravação de sessão. Para gravar também sem aceite, troque
`CLARITY_WAIT_FOR_NOTICE` para `false` em `src/loader/clarity.js` e publique um release.

## TikTok Pixel: NÃO é deste módulo

Em 07/12/2026 a INK já servia o pixel da Use Origens (`DCBC15RC77U05GML5QMG`) nativamente em todas as páginas (home, produto e listagem), instalado pelo painel
da INK; antes disso a home trazia outro ID. Por isso este módulo não instala o TikTok: um segundo bootstrap por cima do `ttq` da INK trocaria os métodos
reais por filas e quebraria o pixel dela. Quem precisar de eventos de compra (`AddToCart`, `InitiateCheckout`, `CompletePayment`) precisa deles no
carrinho, no checkout e na confirmação, onde o loader nunca roda: ficam por conta do pixel nativo da INK ou do GTM dela (`GTM-TJWKDN9`).

## Liberar em produção (só com autorização do dono)

```
bash scripts/release-tema.sh --check --add=clarity     # somente leitura: plano, dry-run e versão ativa (rollback)
bash scripts/release-tema.sh --deploy --add=clarity    # publica; depois confere que o loader da PDP traz o módulo
```

- A lista `WIDGET_FEATURES` passa a ter 26 chaves (319 caracteres), a 1 do teto antigo de 320. Por isso `MAX_FEATURES_LENGTH` subiu para 512
  (`src/features.js`): acima do teto a lista **inteira** é descartada e todo módulo desliga. O teste `every feature name enabled at once still fits…`
  deixa uma folga mínima e avisa antes de um release derrubar a lista de produção.
- **Rollback:** o do próprio script (a versão capturada) ou `--remove=clarity`. Sem a chave, nem o módulo entra no loader.
- Mudar `CLARITY_ID` ou `CLARITY_WAIT_FOR_NOTICE` muda o conteúdo do loader (o nome do arquivo tem o hash do conteúdo): publicar um novo release basta.
