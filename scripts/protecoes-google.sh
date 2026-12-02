#!/bin/bash
# Protecoes do site no Google Cloud (02/12/2026). Rodar no Cloud Shell do
# projeto tripac-imoveis-site. Pode rodar de novo: o que ja existe e mantido.
#
#  1. tira do servico as variaveis ADMIN_* (a semente do primeiro administrador
#     ja cumpriu o papel; com elas o site chegou a criar um usuario errado);
#  2. copia de seguranca semanal do banco (domingo 3h) num bucket do projeto,
#     guardada por 120 dias;
#  3. alerta por e-mail se o site sair do ar.
#
# Nenhum segredo e escrito aqui: o endereco do banco vem do Secret Manager.
# A copia usa o endereco sem os parametros do fim (?...) e so com sslmode=require:
# o pg_dump recusou o channel_binding do segredo (02/12/2026), e o site (Node)
# continua lendo o segredo inteiro, sem mudanca.
P=tripac-imoveis-site
R=southamerica-east1
N=$(gcloud projects describe $P --format='value(projectNumber)')
BUCKET=gs://$P-copias
SA_COPIA=copia-banco@$P.iam.gserviceaccount.com
EMAIL_ALERTA=${EMAIL_ALERTA:-tripac.adv@gmail.com}
gcloud config set project $P -q >/dev/null 2>&1

echo "== 1. variaveis ADMIN_* do servico"
read -r ENV_ADMIN SEG_ADMIN < <(gcloud run services describe site-tripac --region $R --format=json | python3 -c '
import json,sys
c=json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0]
alvo={"ADMIN_EMAIL","ADMIN_SENHA","ADMIN_NOME","ADMIN_REDEFINIR"}
env=[e["name"] for e in c.get("env",[]) if e["name"] in alvo and "valueFrom" not in e]
seg=[e["name"] for e in c.get("env",[]) if e["name"] in alvo and "valueFrom" in e]
print(",".join(env) or "-", ",".join(seg) or "-")')
echo "ADMIN_* como variavel: $ENV_ADMIN | como segredo: $SEG_ADMIN"
ARGS=""
[ "$ENV_ADMIN" != "-" ] && ARGS="$ARGS --remove-env-vars=$ENV_ADMIN"
[ "$SEG_ADMIN" != "-" ] && ARGS="$ARGS --remove-secrets=$SEG_ADMIN"
if [ -n "$ARGS" ]; then gcloud run services update site-tripac --region $R $ARGS -q && echo "ok ADMIN_* tiradas do servico"
else echo "ok nenhuma ADMIN_* no servico"; fi
SEGREDO_BANCO=$(gcloud run services describe site-tripac --region $R --format=json | python3 -c '
import json,sys
c=json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0]
for e in c.get("env",[]):
    if e["name"]=="BANCO_URL":
        r=e.get("valueFrom",{}).get("secretKeyRef",{}); print(r.get("name","")); break')
echo "segredo do banco: ${SEGREDO_BANCO:-NAO ACHADO}"
[ -z "$SEGREDO_BANCO" ] && { echo "PARADO: BANCO_URL nao vem do Secret Manager"; exit 1; }

echo "== 2. copia de seguranca semanal"
gcloud services enable run.googleapis.com cloudscheduler.googleapis.com storage.googleapis.com monitoring.googleapis.com -q
gcloud storage buckets describe $BUCKET >/dev/null 2>&1 || \
  gcloud storage buckets create $BUCKET --location=$R --uniform-bucket-level-access --public-access-prevention -q
cat > /tmp/ciclo.json <<'JSON'
{"rule":[{"action":{"type":"Delete"},"condition":{"age":120}}]}
JSON
gcloud storage buckets update $BUCKET --lifecycle-file=/tmp/ciclo.json -q >/dev/null && echo "ok bucket $BUCKET (apaga copia com mais de 120 dias)"
gcloud iam service-accounts describe $SA_COPIA >/dev/null 2>&1 || \
  gcloud iam service-accounts create copia-banco --display-name="Copia semanal do banco do site" -q
sleep 5
gcloud secrets add-iam-policy-binding $SEGREDO_BANCO --member=serviceAccount:$SA_COPIA --role=roles/secretmanager.secretAccessor -q >/dev/null && echo "ok le o segredo do banco"
gcloud storage buckets add-iam-policy-binding $BUCKET --member=serviceAccount:$SA_COPIA --role=roles/storage.objectAdmin -q >/dev/null && echo "ok grava no bucket"
gcloud run jobs deploy copia-banco --region $R --image=docker.io/library/postgres:18-alpine \
  --service-account=$SA_COPIA --set-secrets=BANCO_URL=$SEGREDO_BANCO:latest \
  --add-volume=name=copias,type=cloud-storage,bucket=${BUCKET#gs://} --add-volume-mount=volume=copias,mount-path=/copias \
  --command=sh --args=-c,'set -e; ARQ=/copias/tripac-$(date +%Y-%m-%d-%H%M).dump; pg_dump "${BANCO_URL%%\?*}?sslmode=require" -Fc -f "$ARQ"; pg_restore -l "$ARQ" | grep -c "TABLE DATA" | sed "s/^/tabelas copiadas: /"; ls -l "$ARQ"' \
  --task-timeout=1800 --max-retries=1 --memory=1Gi -q
gcloud run jobs add-iam-policy-binding copia-banco --region $R --member=serviceAccount:$SA_COPIA --role=roles/run.invoker -q >/dev/null && echo "ok o agendador pode rodar a copia"
gcloud scheduler jobs describe copia-semanal --location $R >/dev/null 2>&1 || \
  gcloud scheduler jobs create http copia-semanal --location $R --schedule="0 3 * * 0" --time-zone="America/Sao_Paulo" \
    --uri="https://run.googleapis.com/v2/projects/$P/locations/$R/jobs/copia-banco:run" --http-method=POST \
    --oauth-service-account-email=$SA_COPIA -q
echo "ok agenda: domingo 3h"
echo "-- primeira copia agora (teste):"
gcloud run jobs execute copia-banco --region $R --wait -q && gcloud storage ls -l $BUCKET | tail -3

echo "== 3. alerta de site fora do ar ($EMAIL_ALERTA)"
CHECK=$(gcloud monitoring uptime list-configs --format='value(name)' --filter='displayName="site-tripac"' 2>/dev/null | head -1)
if [ -z "$CHECK" ]; then
  gcloud monitoring uptime create site-tripac --resource-type=uptime-url \
    --resource-labels=host=tripacimoveis.com.br,project_id=$P --protocol=https --path=/vivo --period=15 \
    --regions=usa-oregon,usa-virginia,europe,south-america -q
  CHECK=$(gcloud monitoring uptime list-configs --format='value(name)' --filter='displayName="site-tripac"' | head -1)
fi
ID_CHECK=${CHECK##*/}; echo "ok verificacao: $ID_CHECK (a cada 15 min, em /vivo)"
CANAL=$(gcloud beta monitoring channels list --format='value(name)' --filter="labels.email_address=\"$EMAIL_ALERTA\"" 2>/dev/null | head -1)
[ -z "$CANAL" ] && CANAL=$(gcloud beta monitoring channels create --type=email --display-name="Alerta do site" \
  --channel-labels=email_address=$EMAIL_ALERTA --format='value(name)' -q)
echo "ok canal: $CANAL"
if ! gcloud alpha monitoring policies list --format='value(displayName)' 2>/dev/null | grep -qx "Site fora do ar"; then
  cat > /tmp/politica.json <<JSON
{
  "displayName": "Site fora do ar",
  "documentation": {"content": "tripacimoveis.com.br nao respondeu em mais de uma regiao. Abrir https://tripacimoveis.com.br e, se nao abrir, ver o Cloud Run site-tripac no projeto tripac-imoveis-site.", "mimeType": "text/markdown"},
  "combiner": "OR",
  "conditions": [{
    "displayName": "Verificacao do site falhou",
    "conditionThreshold": {
      "filter": "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND metric.label.check_id=\"$ID_CHECK\" AND resource.type=\"uptime_url\"",
      "aggregations": [{"alignmentPeriod": "1200s", "perSeriesAligner": "ALIGN_NEXT_OLDER", "crossSeriesReducer": "REDUCE_COUNT_FALSE", "groupByFields": ["resource.label.project_id", "resource.label.host"]}],
      "comparison": "COMPARISON_GT", "thresholdValue": 1, "duration": "0s",
      "trigger": {"count": 1}
    }
  }],
  "notificationChannels": ["$CANAL"],
  "alertStrategy": {"autoClose": "86400s"}
}
JSON
  gcloud alpha monitoring policies create --policy-from-file=/tmp/politica.json -q >/dev/null && echo "ok politica de alerta criada"
else
  echo "ok politica de alerta ja existe"
fi
echo PRONTO
