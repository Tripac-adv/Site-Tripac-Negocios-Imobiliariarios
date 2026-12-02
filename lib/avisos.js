"use strict";
/**
 * Aviso por e-mail quando chega contato pelo site (02/12/2026).
 *
 * So liga com as variaveis SMTP_HOST, SMTP_USUARIO, SMTP_SENHA e AVISO_PARA
 * (SMTP_PORTA e SMTP_DE sao opcionais). Sem elas, nao faz nada: o contato
 * continua guardado e aparece em /interna/contatos do mesmo jeito.
 *
 * A senha do e-mail fica no Secret Manager do Google, nunca no repositorio.
 * Falha no envio NUNCA derruba o contato: o aviso e testemunha, nao guarda.
 */
const nodemailer = require("nodemailer");

const env = process.env;
const ligado = Boolean(env.SMTP_HOST && env.SMTP_USUARIO && env.SMTP_SENHA && env.AVISO_PARA);

let transporte = null;
function correio() {
  if (!ligado) return null;
  if (!transporte) {
    const porta = Number(env.SMTP_PORTA) || 465;
    transporte = nodemailer.createTransport({
      host: env.SMTP_HOST, port: porta, secure: porta === 465,
      auth: { user: env.SMTP_USUARIO, pass: env.SMTP_SENHA },
    });
  }
  return transporte;
}

const TIPOS = {
  VISITA: "Pedido de visita",
  ANUNCIE: "Proprietário quer anunciar",
  ADMINISTRACAO: "Proprietário quer administração",
};

/** Manda o aviso sem esperar: quem preencheu o formulario nunca espera pelo e-mail. */
function avisarContato(contato, site) {
  const c = correio();
  if (!c) return;
  const assunto = `${TIPOS[contato.tipo] || "Contato"} pelo site: ${contato.nome || "sem nome"}`;
  const linhas = [
    TIPOS[contato.tipo] || contato.tipo,
    "",
    `Nome: ${contato.nome}`,
    `Telefone: ${contato.telefone}`,
    contato.email ? `E-mail: ${contato.email}` : null,
    contato.imovel ? `Imóvel: ${contato.imovel}` : null,
    ...Object.entries(contato.detalhes || {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
    contato.mensagem ? `\nMensagem:\n${contato.mensagem}` : null,
    "",
    `Abrir os contatos: ${site}/interna/contatos`,
  ].filter((l) => l !== null);
  c.sendMail({
    from: env.SMTP_DE || env.SMTP_USUARIO,
    to: env.AVISO_PARA,
    subject: assunto,
    text: linhas.join("\n"),
  }).catch((erro) => console.error("aviso de contato nao enviado:", erro.message));
}

module.exports = { avisarContato, ligado };
