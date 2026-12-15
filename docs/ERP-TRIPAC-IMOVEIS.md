# Tripac Imóveis ERP — o sistema da imobiliária no navegador

Projeto novo, aberto em 15/12/2026. Este arquivo é o ponto de partida do Code.
**A primeira tarefa é só leitura (etapa 1). Nada se altera antes da aprovação.**

## O nome

**Tripac Imóveis ERP**, em **erp.tripacimoveis.com.br**. Não se chama SIGI:
o SIGI é o programa do Mac, e os dois vão conviver.

## Objetivo

O sistema da imobiliária acessado pelo navegador, com login, no modelo da Kenlo.
O Doutor precisa de informação rápida, precisa e automática quando estiver fora,
sem instalar nada. O programa SIGI do Mac continua funcionando.

## Os três que vão conviver

| | O que é | Papel na transição |
|---|---|---|
| **Planilha** (SIGI_v1.2.0, .xlsm) | a segurança | continua sendo lançada |
| **SIGI** (programa do Mac, repositório The3dig/SIGI) | onde se trabalha hoje | continua sendo a fonte |
| **Tripac Imóveis ERP** (este) | o sistema no navegador | começa só consultando |

Três sistemas lançados à mão são trabalho triplo e três chances de divergir.
Por isso o ERP **nasce só de consulta**, lendo o que o SIGI tem, e só passa a
receber lançamentos depois de conferido contra o SIGI.

## Já decidido

- O SIGI atual é mantido.
- Banco de dados único para o programa e o site, como **destino**. O caminho até
  lá é por etapas, abaixo.
- Hospedagem no Google Cloud Run, banco no Neon, separado do publicador do
  Instagram.
- Dois administradores: contato@tripacadvogados.com.br e allan@tripacadvogados.com.br.
- O site público nunca acessa o Banco Inter. Certificado, client secret e senha
  do banco não vão para o site nem para nenhum repositório.
- Toda função tem de funcionar à mão, sem depender de IA.

## Como está hoje (visto em 15/12/2026)

- O banco do SIGI é um arquivo SQLite no MacBook: `~/SIGI-dados/dados/sigi.db`,
  com cerca de 15 MB.
- Ele tem 56 imóveis, 45 contratos vigentes, 770 cobranças e 745 lançamentos de
  extrato.
- Contratos, recibos e comprovantes estão nas pastas do iCloud.
- A planilha Excel é mantida como segurança.
- Existe um Painel SIGI no Claude, com a posição de 15/12. Ele serve de modelo
  para a tela inicial, mas não se atualiza sozinho.
- O SIGI v1.8.0 já tem a tela inicial com os números do mês (`casca/inicio.py`
  e `imob/indicadores.py`), que é o modelo mais fiel do que o Doutor quer ver.

## A decisão de arquitetura mais importante (proposta, falta aprovar)

**O ERP não reescreve as regras de dinheiro: ele USA o SIGI como biblioteca.**

O SIGI está escrito em Python e foi desenhado para isto. O CLAUDE.md dele diz:
*"`sigi` é biblioteca, e janela/planilha/servidor são apresentação
descartável"*. Os motores de dinheiro foram conferidos contra os dados reais
centavo a centavo durante meses:

- `esperado.py`: o repasse por beneficiário, conferido contra 104 cobranças;
- `mora.py`: a mora;
- `inadimplencia.py`: a fonte única de "em atraso", que já lê a liquidação do
  banco;
- `vigencia.py`, `recibo.py`, `prestacao.py`, `competencia.py`.

Reescrever isso em JavaScript criaria duas verdades para o mesmo dinheiro, e a
errada apareceria no repasse de um proprietário.

Então:

- **O ERP é um serviço Python novo no Cloud Run** que importa o pacote `sigi` e
  serve páginas web. É uma nova "casca", ao lado da janela do Mac.
- **O site público** (este repositório, Node) **continua como está**: vitrine e
  captação. Ele não carrega regra financeira.

O Code deve confirmar ou derrubar isto na etapa 1, com o motivo.

## Etapas

1. **Ler e planejar (só leitura).** Ler o código do SIGI (The3dig/SIGI) e deste
   repositório. Dizer o que se aproveita, o prazo e o custo mensal (Cloud Run,
   Neon, domínio), e confirmar a arquitetura acima.
2. **Cópia do banco para o Neon**, só de ida: do Mac para a nuvem, uma vez por
   dia ou a cada gravação. A cópia é conferida tabela por tabela, e o Mac segue
   como principal.
3. **ERP só de consulta:** tela inicial, imóveis, contratos, cobranças, extrato
   e repasses. **Com isto o Doutor já está atendido.**
4. **Virada:** o programa do Mac passa a ler e gravar no banco da internet. Antes
   disso há cópia de segurança e caminho de volta. Só se faz depois de a etapa 3
   rodar sem divergência, e com a regra do que acontece sem internet definida.
5. **Lançamentos pelo navegador:** cadastros, contratos, repasses e recibos.
6. **Boletos e conciliação do Inter**, por um serviço privado à parte, nunca
   pelo site.
7. **Área do proprietário e do inquilino.**

**Por que a cópia só de ida vem antes do banco único:** com o banco na internet,
o programa do Mac passa a depender de conexão, e o que ele faz sem internet
(item 055(e) do SIGI) muda de natureza. A cópia de ida entrega ao Doutor o que
ele pediu sem pôr em risco o trabalho de todo dia.

## A corrigir na mudança: conferir primeiro o que o SIGI já resolveu

Antes de corrigir, o Code confere no SIGI v1.8.0 se já está resolvido. Parte
disto foi consertado lá em 09/12/2026.

- **O status da cobrança fica desatualizado.** CA-004 37/66, CA-009 01/30 e
  AP-030 09/24 estão pagas no extrato e constam "A VENCER". O status tem de ser
  calculado pelo extrato e pelo banco, nunca lido de coluna.
  - *SIGI: item 052, a liquidação do banco como quinta evidência.*
- **O término do contrato não considera os adendos** (AP-009, AP-015 e CA-004).
  - *SIGI: `base.ADENDOS` existe desde 30/11; conferir se o término lê dele.*
- **Falta a locação continuada:** um contrato com seus aditamentos, sem apagar o
  histórico na renovação. É defeito de modelagem do SIGI desde 23/10. No banco
  novo, nasce certo.
- **Contrato em carência ou pago direto ao locador não pode contar como atraso**
  (CM-013 até 15/02/2027).
  - *SIGI: itens 030 e 010, a carência e a forma de pagamento.*
- **O imóvel LJ-031 está no banco sem proprietário nem endereço:** verificar.

## Cuidados

- Login com verificação em duas etapas, registro de quem alterou o quê, e backup
  diário com teste de restauração.
- LGPD: o banco tem CPF, contratos e valores de clientes.
- Com o banco na internet, o programa do Mac depende de conexão. Definir o que
  acontece sem internet (etapa 4).
- Evitar que o programa e o site alterem o mesmo registro ao mesmo tempo.
- **O Neon gratuito tem limite de espaço**, e as fotos do site já moram nele
  (`docs/BANCO.md`). Conferir se o banco do ERP vai num projeto Neon separado.

## Decidido pelo Rone em 15/12/2026

- **É só da Tripac Imóveis.** Não nasce preparado para outras imobiliárias. Quem
  poderá ser vendido no futuro é o SIGI, que o Rone vai separar aos poucos.
  Aqui não se gasta trabalho com várias empresas, planos ou cobrança de
  assinatura.
- **Os dados dos clientes podem ir para a nuvem.** É disso que o Doutor precisa
  agora. Os cuidados da LGPD continuam valendo: acesso só com login, conexão
  cifrada, backup e registro de quem viu e alterou.
- **O acesso é por login e senha.** Entram os dois administradores já decididos.
  A verificação em duas etapas fica como melhoria, sem bloquear a entrega.
- **Depois de pronto, o Fable faz a revisão de vulnerabilidades**, a pedido
  expresso do Rone. Ela acontece antes de os dados reais entrarem. Por isso o
  código precisa ser legível e a autenticação e as permissões precisam ficar num
  lugar só.

## Primeira tarefa do Code

A etapa 1, só leitura. O Code entrega:

1. o que se aproveita do SIGI e deste repositório;
2. a confirmação ou correção da arquitetura proposta, com o motivo;
3. o prazo por etapa;
4. o custo mensal.

Ele não cria serviço, não mexe no banco e não altera código antes da aprovação.
