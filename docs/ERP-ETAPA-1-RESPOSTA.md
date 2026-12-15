# Tripac Imóveis ERP — Etapa 1 (só leitura): resultado

Data: 15/12/2026. Feito pelo Claude Code, na sessão do repositório The3dig/SIGI.

**O que foi lido:** o plano `docs/ERP-TRIPAC-IMOVEIS.md` (ramo `erp-tripac-imoveis`
do repositório Tripac-adv/Site-Tripac-Negocios-Imobiliariarios, commit 3ae9735),
o código do site (Node) e o código do SIGI v1.8.0 (Python, commit 972c4b5), com o
CLAUDE.md dele.

**O que NÃO foi feito:** nada foi criado nem alterado em repositório, serviço ou
banco. A base real (`sigi.db`) não está no ambiente do Code; tudo abaixo foi
medido no código, não nos dados.

**Conclusão em uma linha:** a arquitetura proposta se confirma (ERP como serviço
Python que importa o pacote `sigi`; o site Node fica como está), com sete
correções.

---

## 1. O que se aproveita

### Do SIGI (quase tudo que importa)

- **Os motores rodam sem janela.** O Tkinter só é importado em 23 arquivos da
  pasta `casca/`. As pastas `imob/`, `dados/` e `nucleo/` não o importam.
  Conferido: `indicadores`, `pendencias`, `repasses` e `pesquisa` carregam num
  Python sem Tkinter instalado.
- **A tela inicial já sai como dado.** `imob/indicadores.levantar()` devolve os
  cartões prontos (número, detalhe, itens, conserto), e o comando
  `sigi inicio --json` já os exporta em arquivo.
- **A troca de banco foi prevista.** A interface `Base` (`dados/base.py`) tem
  seis métodos (`abrir`, `fechar`, `gravar`, `ler`, `contar`, `historico`). O
  `dados/base_sqlite.py` abre dizendo: "nasce uma BasePostgres ao lado desta e o
  resto do programa não percebe". As 85 tabelas estão declaradas em
  `dados/base.py`, com nome, chave e tipo de cada coluna, então o esquema do
  Postgres pode ser gerado dali.
- **Perfis e trilha de acesso existem.** `nucleo/acesso.py` tem os perfis DONO,
  OPERACAO e CONSULTA; o de CONSULTA mascara CPF, inclusive em texto livre. A
  tabela `ACESSOS` registra quem consultou, sem copiar o dado consultado.
- **Doze módulos da casca não têm Tkinter** e servem ao navegador: `abertura`,
  `agenda`, `ajuda`, `ciclo`, `conciliar`, `do_dia`, `emitir`, `janelas`, `menu`,
  `tema`, `visoes`. As vinte listas de tabela (imóveis, contratos, inquilinos,
  extrato etc.) são dado em `visoes.py`.
- **Dependências leves:** `requests`, `openpyxl`, `python-dotenv`, `pypdf`.
  Python 3.9 ou mais novo. Cabe num contêiner pequeno.

### Do site (o desenho e a infraestrutura, não o código)

- **Hospedagem pronta para copiar:** Cloud Run em `southamerica-east1`, Secret
  Manager, deploy por Cloud Build a cada push, cópia semanal do banco em bucket
  (apagada após 120 dias) e alerta de serviço fora do ar. Os scripts estão em
  `scripts/` e a descrição em `docs/GOOGLE.md`.
- **Login como modelo:** `lib/auth.js` usa scrypt, sessão guardada no Postgres,
  limite de tentativas e registro de alterações (`registrar` no `server.js`). O
  ERP reescreve isso em Python, num módulo só. Não dá para importar o código
  Node.
- **Regra do cookie:** se o domínio passar pelo Firebase Hosting (como o site
  faz), a sessão tem de se chamar `__session`; qualquer outro cookie é apagado
  no caminho.

---

## 2. Arquitetura: confirmada, com sete correções

**Confirmado:** ERP = serviço Python novo no Cloud Run, importando o pacote
`sigi`, como uma casca nova ao lado da janela do Mac. Site público continua
Node, só vitrine e captação, sem regra financeira. Reescrever os motores em
JavaScript criaria duas verdades para o mesmo dinheiro.

**Correções:**

1. **O ERP não pode morar no repositório do site, que é público.** O clone saiu
   sem credencial nenhuma. O próprio plano, com os e-mails dos administradores,
   já está público. Proposta: repositório privado novo (por exemplo
   `tripac-imoveis-erp`), com o `sigi` fixado por tag. O driver Postgres, que é
   genérico, entra no SIGI (`dados/base_postgres.py`).
2. **Projeto Neon separado é obrigatório**, e o motivo é segurança, não só
   espaço: a credencial do banco do site público não pode alcançar CPF e
   contrato. O mesmo vale para o serviço no Cloud Run e para a conta de serviço.
   O ideal é um projeto Google separado do site.
3. **A interface da base vaza em três pontos.** O `BaseSqlite` tem métodos fora
   da interface (`anotar_importacao`, `importacoes`, `orfaos`, os dois
   `apagar_*`); `nucleo/registro.py` (o registro de boletos emitidos e o cache
   do banco) e `dados/backup.py` usam SQLite direto. Para a consulta (etapas 2 e
   3) basta um driver Postgres de leitura (`ler`, `contar`, `historico`), que é
   pequeno. Para a virada (etapa 4) o trabalho é bem maior: gravação, histórico,
   migração de esquema e o registro do Integra.
4. **A biblioteca lê a tabela inteira a cada chamada** (`bd.ler(tabela)` devolve
   a lista toda). No disco isso é instantâneo; pela rede, não. O ERP precisa
   carregar a carteira uma vez e guardar por alguns minutos. Isso também pesa
   na etapa 4, quando o Mac passar a ler pela internet.
5. **Documentos não estão no banco.** Recibos, contratos e comprovantes ficam
   nas pastas do iCloud. A etapa 3 mostra números e listas, não PDF. Se o Doutor
   precisar abrir documento fora, é trabalho à parte (bucket privado).
6. **A revisão de vulnerabilidade tem de vir antes dos dados reais** (decisão do
   Rone de 15/12). Então as etapas 2 e 3 se constroem com dados inventados, e a
   cópia real só liga depois da revisão. Isso muda a ordem prática: driver e
   cópia com dado de teste, ERP, revisão, e só então a cópia de verdade.
7. **A cópia das etapas 2 e 3 pode ser reduzida.** A consulta não precisa de
   conta bancária, PIX e RG de proprietário. Levar só o necessário até a etapa 4
   é minimização de LGPD a custo baixo. É decisão do Rone. (O CLAUDE.md do SIGI,
   em 16/10/2026, já recomendava o espelho reduzido para o acesso do Dr. Allan.)

**Como a cópia da etapa 2 funcionaria:** um comando no Mac (por exemplo
`sigi publicar-na-nuvem`) lê cada tabela pela interface da base, grava no Neon e
confere contagem e resumo tabela por tabela. Roda uma vez por dia (o SIGI já tem
agendador) e por botão. "A cada gravação" fica para depois. O Mac guarda a
credencial de escrita do Neon no `.env` da pasta `SIGI-dados`, ao lado das do
Inter. Plano B, se o driver atrasar: subir a cópia do próprio arquivo SQLite
(o motor de backup já existe) para um bucket privado, e o ERP abre o arquivo
somente leitura.

### Os cinco itens "a corrigir" do plano

| Item | Situação no SIGI v1.8.0 |
|---|---|
| Status da cobrança desatualizado (CA-004 37/66, CA-009 01/30, AP-030 09/24) | **Resolvido** pelo item 052 (09/12): a liquidação do banco é a quinta evidência de pagamento. O ERP herda, desde que nunca mostre a coluna `status` e sempre pergunte a `imob/inadimplencia.py` |
| Carência e pagamento direto contando como atraso (CM-013) | **Resolvido** pelos itens 030 e 010 |
| Término do contrato sem os adendos (AP-009, AP-015, CA-004) | **Aberto.** `base.ADENDOS` existe, mas `imob/contratos_a_vencer.py` não lê dele; o adendo só corrige o total de parcelas (`vigencia.py`, `mes.py`). Corrige-se no SIGI, e o ERP herda |
| Locação continuada | **Pela metade.** `imob/locacao.py` e a tabela existem desde 23/10, mas só a previsão de rescisão os usa. A `tbContratos` continua com uma linha por imóvel |
| LJ-031 sem proprietário nem endereço | **Não verificado**: a base não está no ambiente do Code. Hipótese a conferir: resíduo do defeito de 04/12, em que o cadastro de contrato criava um imóvel novo e o identificador nascia com prefixo de outro imóvel (`LJ-002-GAR-02`, `LJ-003-ALU-08`) |

---

## 3. Prazo por etapa

Estimativas em dias úteis de trabalho do Code, sem contar o tempo de conferência
do Rone.

| Etapa | Prazo | Observação |
|---|---|---|
| 1. Ler e planejar | feita | este documento |
| 2. Cópia para o Neon | 3 a 5 dias | driver de leitura, comando no Mac, conferência por tabela |
| 3. ERP de consulta | 8 a 12 dias, mais 2 de revisão | login, tela inicial, imóveis, contratos, cobranças, extrato, repasses |
| 4. Virada do Mac para o banco único | 3 a 5 semanas, mais um mês rodando em paralelo | a mais arriscada; só decidir depois de a etapa 3 rodar sem divergência, e com a regra do "sem internet" definida |
| 5. Lançamentos pelo navegador | 4 a 8 semanas | uma tela por vez, pelas portas que o SIGI já tem |
| 6. Boletos e conciliação do Inter | 2 a 3 semanas | serviço privado à parte, nunca pelo site |
| 7. Área do proprietário e do inquilino | 3 a 4 semanas | |

O Doutor fica atendido ao fim da etapa 3, cerca de quatro semanas depois da
aprovação.

---

## 4. Custo mensal

**Ressalva:** o Code não conseguiu abrir os sites de preço. Os valores são os
conhecidos por ele; conferir no painel antes de contratar.

| Item | Custo |
|---|---|
| Cloud Run (dois usuários, desliga quando ocioso) | R$ 0, dentro da faixa gratuita. A primeira abertura do dia demora alguns segundos |
| Neon, projeto separado (base de 15 MB; limite gratuito da ordem de 0,5 GB) | R$ 0 |
| Neon pago, se quiser janela de recuperação maior | US$ 5 a 19 |
| Secret Manager, bucket de cópias, Cloud Build | centavos |
| `erp.tripacimoveis.com.br` | R$ 0: é subdomínio do domínio já pago |

Total esperado: **R$ 0 a R$ 30 por mês** nas etapas 2 e 3; até cerca de US$ 20
por mês se o Neon for pago na etapa 4.

---

## 5. Decisões que ficam com o Rone

1. Aprovar a arquitetura com as sete correções.
2. Onde mora o código do ERP: repositório privado novo (recomendado) ou outro.
3. Cópia reduzida (sem conta bancária, PIX e RG) nas etapas 2 e 3, ou completa.
4. Projeto Google novo para o ERP, ou o mesmo do site com serviço e conta de
   serviço separados.
5. Corrigir já no SIGI o término com adendos, ou deixar para depois da etapa 3.
6. Conferir o LJ-031 na base do Mac.

Nada começa antes da aprovação. A proposta é começar a etapa 2 com dados
inventados.
