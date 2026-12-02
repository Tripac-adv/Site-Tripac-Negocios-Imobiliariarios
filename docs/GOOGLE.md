# Hospedagem no Google (desde 18/11/2026)

O Render foi abandonado em 18/11/2026: o banco gratuito dele expirou e o serviço
ficou reiniciando sem parar. O site passou para:

| Parte | Onde |
|---|---|
| Programa | Google Cloud Run, serviço `site-tripac`, região `southamerica-east1` (São Paulo), projeto próprio `tripac-imoveis-site`, separado do publicador do Instagram |
| Banco (imóveis, fotos, contatos, usuários, sessões) | Neon, projeto `site-tripac-imoveis`, região AWS São Paulo, conta do GitHub Tripac-adv |
| Domínio `tripacimoveis.com.br` | Firebase Hosting do mesmo projeto, que só repassa tudo ao Cloud Run (`firebase.json`) |

## Regras que nascem desta troca

- O cookie de sessão se chama `__session`. O Firebase Hosting apaga qualquer
  outro cookie antes de repassar o pedido ao Cloud Run; com outro nome o login
  não fica de pé.
- A pasta `hosting-vazio` existe só porque o Firebase exige uma pasta pública.
  Nada de `index.html` nela: arquivo ali passaria na frente do site.
- Segredos (`BANCO_URL`, `SESSION_SECRET`, `ADMIN_*`) ficam no Secret Manager
  do projeto, nunca no repositório.

## Atualizar o site depois de mudar o código

Desde 01/12/2026 é automático: cada push na `main` dispara o gatilho
`site-tripac-main` do Cloud Build (região `southamerica-east1`), que roda o
`cloudbuild.yaml` e faz o mesmo deploy de antes. Acompanhar em
Cloud Build → Histórico, no projeto `tripac-imoveis-site`.

O gatilho roda com a conta de serviço `deploy-site`, que só tem o necessário
para o deploy. A ligação com o GitHub é a conexão `tripac-github` do Cloud
Build (app do Google Cloud Build instalado na conta Tripac-adv, só neste
repositório).

Deploy manual, se o gatilho falhar, no Cloud Shell do projeto:

```bash
cd site-tripac-negocios-imobiliariarios && git pull
gcloud run deploy site-tripac --source . --region southamerica-east1
```

O banco não é tocado no deploy.

Dois pushes seguidos disparam dois deploys ao mesmo tempo, e o segundo falha
com "Conflict for resource 'site-tripac'" (02/12/2026). Não é defeito: o
primeiro já publicou. Se o último commit for o que falhou, rodar o gatilho de
novo em Cloud Build → Gatilhos → site-tripac-main → Executar.

## Proteções (02/12/2026, `scripts/protecoes-google.sh`)

| O quê | Onde |
|---|---|
| Cópia do banco todo domingo às 3h (pg_dump 18, mesma versão do Neon) | job `copia-banco` (Cloud Run), agendado por `copia-semanal` (Cloud Scheduler); arquivos em `gs://tripac-imoveis-site-copias`, apagados depois de 120 dias |
| Alerta de site fora do ar | verificação `site-tripac` em `/vivo` a cada 15 min; e-mail para tripac.adv@gmail.com pela política "Site fora do ar" |
| Variáveis `ADMIN_*` | tiradas do serviço; o primeiro administrador já existe e a semente recusa e-mail inválido |

Cópia na hora: `gcloud run jobs execute copia-banco --region southamerica-east1 --wait`.
Restaurar: baixar o `.dump` do bucket e seguir `docs/BACKUP.md` (`pg_restore`).

## Trocar a senha do banco (`scripts/trocar-senha-banco.sh`)

1. No Neon (console.neon.tech), projeto `site-tripac-imoveis` → Roles →
   `neondb_owner` → Reset password; copiar o endereço de conexão novo.
2. No Cloud Shell: `cd site-tripac-negocios-imobiliariarios && git pull && bash scripts/trocar-senha-banco.sh`
   e colar o endereço quando pedir (não aparece na tela).

Entre o passo 1 e o fim do 2 o site fica fora do ar (cerca de 1 minuto).

## Aviso por e-mail de contato novo (`lib/avisos.js`)

Liga com `SMTP_HOST`, `SMTP_PORTA` (465), `SMTP_USUARIO`, `SMTP_SENHA` (no
Secret Manager) e `AVISO_PARA`. Sem elas, o contato só aparece em
/interna/contatos e no aviso da tela inicial interna.
