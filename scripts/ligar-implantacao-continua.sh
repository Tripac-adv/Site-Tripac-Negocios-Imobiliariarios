#!/bin/bash
# Liga a implantação contínua do site (01/12/2026). Rodar no Cloud Shell do
# projeto tripac-imoveis-site. Pode rodar de novo sem estragar nada: o que já
# existe é mantido.
P=tripac-imoveis-site
N=$(gcloud projects describe $P --format='value(projectNumber)')
R=southamerica-east1
SA=deploy-site@$P.iam.gserviceaccount.com
REPO_URL=https://github.com/Tripac-adv/Site-Tripac-Negocios-Imobiliariarios.git

gcloud config set project $P -q >/dev/null 2>&1
gcloud iam service-accounts describe $SA >/dev/null 2>&1 || \
  gcloud iam service-accounts create deploy-site --display-name="Deploy do site (Cloud Build)" -q
for ROLE in run.admin cloudbuild.builds.editor storage.admin artifactregistry.writer logging.logWriter; do
  gcloud projects add-iam-policy-binding $P --member=serviceAccount:$SA --role=roles/$ROLE --condition=None -q >/dev/null && echo "ok $ROLE"
done
RUN_SA=$(gcloud run services describe site-tripac --region $R --format='value(spec.template.spec.serviceAccountName)')
RUN_SA=${RUN_SA:-$N-compute@developer.gserviceaccount.com}
gcloud iam service-accounts add-iam-policy-binding $RUN_SA --member=serviceAccount:$SA --role=roles/iam.serviceAccountUser -q >/dev/null && echo "ok actAs $RUN_SA"
gcloud projects add-iam-policy-binding $P --member=serviceAccount:service-$N@gcp-sa-cloudbuild.iam.gserviceaccount.com --role=roles/secretmanager.admin --condition=None -q >/dev/null && echo "ok agente do Cloud Build"

if ! gcloud builds connections describe tripac-github --region=$R >/dev/null 2>&1; then
  gcloud builds connections create github tripac-github --region=$R -q
fi
ESTADO=$(gcloud builds connections describe tripac-github --region=$R --format='value(installationState.stage)')
echo "CONEXAO: $ESTADO"
gcloud builds connections describe tripac-github --region=$R --format='value(installationState.actionUri)'
if [ "$ESTADO" != "COMPLETE" ]; then
  echo "PARADO: falta autorizar o GitHub no link acima. Depois rode o script de novo."
  exit 0
fi

gcloud builds repositories describe site --connection=tripac-github --region=$R >/dev/null 2>&1 || \
  gcloud builds repositories create site --remote-uri=$REPO_URL --connection=tripac-github --region=$R -q
gcloud builds triggers describe site-tripac-main --region=$R >/dev/null 2>&1 || \
  gcloud builds triggers create github --name=site-tripac-main --region=$R \
    --repository=projects/$P/locations/$R/connections/tripac-github/repositories/site \
    --branch-pattern='^main$' --build-config=cloudbuild.yaml \
    --service-account=projects/$P/serviceAccounts/$SA -q
gcloud builds triggers list --region=$R --format='value(name,github.push.branch,repositoryEventConfig.push.branch)'
gcloud builds triggers describe site-tripac-main --region=$R >/dev/null 2>&1 && echo "PRONTO" || echo "FALHOU"
