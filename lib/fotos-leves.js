"use strict";
/**
 * Fotos mais leves para o celular (02/12/2026).
 *
 * A foto guardada no banco continua a mesma (1600 px, como sai da captacao).
 * Quando a pagina pede /fotos/<id>?l=480, o servidor entrega uma copia
 * reduzida para aquela largura, em WebP. A copia nao e guardada no banco:
 * fica num cache pequeno na memoria e no cache do Google (Firebase Hosting),
 * que guarda a resposta pelo Cache-Control. Assim o banco nao cresce.
 *
 * So larguras desta lista: ninguem de fora consegue pedir mil tamanhos
 * diferentes e ocupar a memoria do servidor.
 */
const sharp = require("sharp");

const LARGURAS = [320, 480, 800, 1200];
const MAXIMO_NO_CACHE = 300;
const cache = new Map();

function larguraPedida(valor) {
  const n = parseInt(valor, 10);
  return LARGURAS.includes(n) ? n : null;
}

async function reduzir(id, largura, conteudo) {
  const chave = id + ":" + largura;
  if (cache.has(chave)) {
    const pronta = cache.get(chave);
    cache.delete(chave); cache.set(chave, pronta); // mais recente vai para o fim
    return pronta;
  }
  const pronta = await sharp(conteudo).rotate()
    .resize({ width: largura, withoutEnlargement: true })
    .webp({ quality: 78 }).toBuffer();
  cache.set(chave, pronta);
  if (cache.size > MAXIMO_NO_CACHE) cache.delete(cache.keys().next().value);
  return pronta;
}

/** O endereco da foto numa largura: o mesmo /fotos/<id>, com ?l=. */
function url(foto, largura) {
  return foto.url + (largura ? "?l=" + largura : "");
}

/** srcset para o navegador escolher o tamanho certo para a tela. */
function srcset(foto) {
  return LARGURAS.map((l) => `${url(foto, l)} ${l}w`).join(", ");
}

module.exports = { LARGURAS, larguraPedida, reduzir, url, srcset };
