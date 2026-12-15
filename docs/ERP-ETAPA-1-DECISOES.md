# Tripac Imóveis ERP: decisões do Rone sobre a etapa 1

Data: 15/12/2026. São as respostas às seis decisões de
`docs/ERP-ETAPA-1-RESPOSTA.md`, aprovadas pelo Rone. O Claude da operação
conferiu dois pontos antes:

- o repositório do site é público;
- `imob/contratos_a_vencer.py` não lê `base.ADENDOS`.

Os dois estão certos.

## 1. Arquitetura: APROVADA, com as sete correções

## 2. Código do ERP: repositório PRIVADO novo, `Tripac-adv/tripac-imoveis-erp`

- O `sigi` entra fixado por tag.
- O repositório do site também passa a **privado**. Antes de mudar, confirme
  que a publicação automática pelo Cloud Build continua funcionando com o
  repositório privado.
- Os dois arquivos do plano do ERP (`ERP-*.md`) saem do repositório do site e
  vão para o repositório novo. Eles citam e-mails de administrador e não podem
  ficar públicos.

## 3. Cópia REDUZIDA nas etapas 2 e 3

A cópia vai sem conta bancária, agência, PIX e RG. A cópia completa só entra na
etapa 4, se for necessária.

## 4. Projeto Google NOVO para o ERP

O ERP fica separado do site: projeto Neon próprio, serviço próprio e conta de
serviço própria.

## 5. Término do contrato com os adendos: corrigir JÁ, no SIGI

`imob/contratos_a_vencer.py` e qualquer outro ponto que calcule o término do
contrato passam a considerar `base.ADENDOS`. Os casos são AP-009, AP-015 e
CA-004. A correção entra na próxima montagem do SIGI, e o ERP já nasce certo.

## 6. LJ-031: conferido na base do Mac, é um imóvel fantasma

Na tabela `imoveis` só existe o código, com status ALUGADO, lançado em
04/12/2026 às 17:10:56 pela janela de lançamentos. É o mesmo segundo do
`EV-02-20261204-171056-900` (CADASTRAR CONTRATO CA-009-20261110). É o defeito de
04/12: o cadastro de contrato mandava o status para um código novo. Nenhuma
outra tabela aponta para o LJ-031. O CA-009 já está Alugado.

- O defeito foi corrigido no item 046 e já está na v1.8.0.
- O LJ-031 sai da carteira **pela porta do programa**, com motivo
  ("criado por engano no cadastro do contrato CA-009 em 04/12/2026"). Nada se
  apaga direto no banco.
- Até lá, ele fica **fora da cópia** que vai para o Neon.

## Próximo passo

Começar a etapa 2 com **dados inventados**, como proposto. A cópia real só liga
depois da revisão de vulnerabilidade pelo Fable.
