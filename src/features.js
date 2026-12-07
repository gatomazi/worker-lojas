// WIDGET_FEATURES: módulos do loader liberados por deploy (não é flag de build). Fail-closed:
//   ausente           -> ["return-link"] (comportamento do piloto anterior; mantém compatibilidade)
//   "" (vazia)        -> [] (nenhum módulo)
//   nome desconhecido -> [] e status "invalid" (a lista INTEIRA é descartada)
// As features NÃO ampliam páginas: quem autoriza páginas continua sendo só WIDGET_ALLOWLIST (Worker e loader).
// auto-recommendations: bloco "Você também pode gostar" na página de produto (lista pré-calculada, /__origens/recommendations/<id>). Desligada = nenhum
// pedido e nenhum DOM: nem o módulo entra no loader.
// pdp-share: botão "Compartilhar" abaixo do título da página de produto. size-guide: o link nativo "Confira suas medidas" vira o botão "Guia de medidas"
// (mesmo nó, mesmo modal oficial da INK). size-fit: "Informar medidas" ao lado do link de medidas (compara com uma peça que a pessoa já usa e
// marca o tamanho no seletor da INK só depois do toque). Desligadas = nem o módulo entra no loader.
// pdp-guide: ajuda guiada "Procurando sua cidade ou outra estampa?" na página de produto (painel com busca de cidade, estampas da cidade e coleções da região,
// dados de /__origens/guia). Com ela ligada, o bloco "Continue explorando" (product-discovery) NÃO é montado: um recurso só por função. Desligada = nem o
// módulo nem o gateway entram; o bloco anterior volta como estava (rollback simples).
// top-bar: as mensagens da "Faixa do topo" do CMS na faixa preta do cabeçalho da INK (produto e casca), no lugar das frases nativas. Sem mensagem no ar,
// erro ou feature desligada = a faixa da INK fica exatamente como está (nem o módulo nem o gateway entram).
// theme-pdp, theme-cart, theme-checkout: tema da compra na INK (src/theme.js), um por superfície (PDP; carrinho e confirmação de adição; as duas telas do
// checkout). São o TETO do deploy: cada superfície só aparece se também estiver ligada no painel (Aparência › Tema da INK). Desligadas = nem o CSS
// nem o atributo do <html> nem a leitura da configuração.
// theme-account: o mesmo tema nas páginas de conta (login, pedidos, detalhe, rastreio, avaliação, trocas; src/theme.js accountPageKind). Login e avaliação
// recebem só o CSS (nenhum script nosso); as demais são páginas de casca. O mesmo teto: só com a superfície "Conta" ligada no painel.
// assistant: o assistente "Ajuda" do storefront (sem IA) no canto inferior direito do produto e das páginas de casca, NO LUGAR do botão "Ajuda?" da INK (que
// traz o WhatsApp no menu dele): o nativo só some depois que o nosso montou, e volta ao desmontar. Dados de /__origens/assistente. Convive com o pdp-guide
// (o guia é um convite no fluxo da compra; o assistente, um botão flutuante para qualquer dúvida). Desligada (ou o assistente desligado no painel) = a
// INK fica exatamente como é: nem o módulo nem o gateway entram.
// pdp-cep: o prazo de entrega na própria página de produto (campo de CEP + "Calcular", o prazo logo abaixo) no lugar do link que abre o modal da INK.
// A data é a da INK (o mesmo formulário de CEP dela, atendido pelo Turbo dela); preço de frete a INK não informa ali, e nós também não.
// pdp-coupons: os cupons da INK para o produto (frame de cupons nativo) em abas à vista, uma por código, com "Copiar", no lugar do quadro que abre o
// modal. Só copia: quem valida e aplica é a INK, no carrinho. Desligadas = nem o módulo entra no loader; o link e o quadro nativos ficam como são.
// cart-incentive: no carrinho tematizado (theme-cart), o incentivo de frete grátis por quantidade de peças, SÓ quando o painel publica uma regra
// confirmada (Tema da INK › Incentivo). Sem regra, sem theme-cart ou desligada = nada aparece (a INK fica como é).
// post-add-kit: "Monte seu kit" no modal "Produto adicionado ao carrinho" (página de produto): as faixas da promoção progressiva da INK escolhida no CMS,
// com o preço da peça adicionada (de/por, cada, economia) e o código para copiar; os botões nativos ganham os rótulos "Escolher mais produtos" e
// "Finalizar compra" (continuam os da INK). Dados de /__origens/kit. Sem kit publicado, erro ou desligada = o modal fica como a INK desenha.
// product-wait: a pílula "Criando camiseta…" / "Camiseta pronta!" da compra direta do storefront (personalização com o sobrenome) também nas páginas da
// INK (produto e casca), no centro de baixo, entre o botão de cupons e o assistente. Só monta com o cookie compartilhado uo_produtos (ids de trabalho
// gravados pelo storefront no domínio .useorigens.com.br) e com ao menos um deles respondido por /__origens/produto/<id>. Sem cookie, fora do domínio
// compartilhado, erro ou desligada = nada aparece (nem o módulo nem o gateway entram).
// clarity: Microsoft Clarity (mapas de calor e gravações) nas páginas da INK em que o loader roda (produto e casca de catálogo; NUNCA conta, pedidos, carrinho
// nem checkout), só depois do aceite do aviso de cookies da INK (docs/clarity-ink.md). Desligada = nem o módulo entra no loader: a INK fica exatamente como é.
export const FEATURE_NAMES = ['return-link', 'post-add-discovery', 'city-search', 'cart-discovery', 'cart-mirror', 'product-discovery', 'header-nav', 'list-session', 'promo-fab', 'auto-recommendations', 'pdp-share', 'size-guide', 'pdp-guide', 'size-fit', 'top-bar', 'theme-pdp', 'theme-cart', 'theme-checkout', 'theme-account', 'cart-incentive', 'assistant', 'pdp-cep', 'pdp-coupons', 'post-add-kit', 'product-wait', 'clarity'];
export const DEFAULT_FEATURES = ['return-link'];
// Teto do texto de WIDGET_FEATURES: acima dele a lista INTEIRA é descartada (fail-closed). Com as 26 chaves são 319 caracteres, a 1 do teto antigo (320): sem folga, a próxima feature descartaria a lista de produção.
export const MAX_FEATURES_LENGTH = 512;

export function parseFeatures(raw) {
  if (raw === undefined || raw === null) return { status: 'default', features: [...DEFAULT_FEATURES] };
  if (typeof raw !== 'string' || raw.length > MAX_FEATURES_LENGTH) return { status: 'invalid', features: [] };
  if (raw.trim() === '') return { status: 'empty', features: [] };
  const names = raw.split(',').map((name) => name.trim());
  if (!names.every((name) => FEATURE_NAMES.includes(name))) return { status: 'invalid', features: [] };
  return { status: 'ok', features: FEATURE_NAMES.filter((name) => names.includes(name)) };
}
