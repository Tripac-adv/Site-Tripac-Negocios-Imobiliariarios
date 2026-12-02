#!/bin/bash
# Troca a senha do banco (Neon) no site (02/12/2026). Rodar no Cloud Shell do
# projeto tripac-imoveis-site, LOGO DEPOIS de clicar em "Reset password" no
# Neon: a partir dali o endereco antigo para de funcionar e o site fica fora
# do ar ate este script terminar (cerca de 1 minuto).
#
# Quem cola o endereco novo e voce. O script nao mostra, nao grava em arquivo e
# nao manda para lugar nenhum alem do Secret Manager do projeto.
P=tripac-imoveis-site
R=southamerica-east1
gcloud config set project $P -q >/dev/null 2>&1
SEGREDO=$(gcloud run services describe site-tripac --region $R --format=json | python3 -c '
import json,sys
c=json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0]
for e in c.get("env",[]):
    if e["name"]=="BANCO_URL": print(e.get("valueFrom",{}).get("secretKeyRef",{}).get("name","")); break')
[ -z "$SEGREDO" ] && { echo "PARADO: BANCO_URL nao vem do Secret Manager"; exit 1; }
echo "Cole o endereco novo do Neon (postgresql://...) e tecle Enter. Ele nao aparece na tela:"
read -rs NOVO; echo
case "$NOVO" in postgresql://*@*neon.tech/*) ;; *) echo "PARADO: isso nao parece o endereco do Neon"; exit 1;; esac
printf '%s' "$NOVO" | gcloud secrets versions add "$SEGREDO" --data-file=- -q >/dev/null && echo "ok segredo $SEGREDO atualizado"
unset NOVO
# Revisao nova do servico para ler a versao nova do segredo.
gcloud run services update site-tripac --region $R --update-env-vars=SENHA_BANCO_TROCADA_EM=$(date +%Y-%m-%d) -q >/dev/null && echo "ok site reiniciado"
sleep 5
curl -s https://tripacimoveis.com.br/health; echo
# A copia semanal le o mesmo segredo (versao latest): nada a fazer nela.
