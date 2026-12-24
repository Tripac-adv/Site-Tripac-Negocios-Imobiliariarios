"use strict";
/**
 * De onde veio o pedido: { ip, visto, escrito }.
 *
 * O site fica atras do Firebase Hosting, e o Cloud Run enxerga o endereco DELE, que e' o mesmo
 * para muita gente. O de quem pediu o Firebase manda num cabecalho proprio, o fastly-client-ip.
 *
 * ELE NAO E' PROVA DE NADA (24/12/2026). O endereco run.app do site tambem atende, porque o
 * Firebase precisa dele, e quem chama por la' escreve nesse cabecalho o que quiser. Por isso:
 * - `ip`, o que o cabecalho diz, so' separa uma pessoa da outra nos limites;
 * - `visto`, o que falou com o Google, nao se inventa, e todo limite conta tambem por ele;
 * - `escrito` leva os dois para o registro, para se ver quando um nao combina com o outro;
 * - nada que abra uma porta, nem que tranque a de alguem, depende de endereco (lib/auth.js).
 */
const net = require("net");

function enderecoDe(req) {
  const visto = String(req.ip || "").slice(0, 45);
  const dito = String(req.get("fastly-client-ip") || "").trim();
  const ip = net.isIP(dito) ? dito : visto;
  return { ip, visto, escrito: ip === visto ? ip : `${ip} via ${visto}` };
}

module.exports = { enderecoDe };
