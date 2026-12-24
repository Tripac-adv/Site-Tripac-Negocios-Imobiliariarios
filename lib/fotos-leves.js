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

/** Rodape com a data carimbada nas fotos da vistoria: 62 px em 768, com folga (24/12/2026). */
const CORTE_DA_DATA = 9;

/** A imagem pronta para o sharp, ja em pe e sem o rodape cortado. */
async function semRodape(conteudo, corte) {
  const imagem = sharp(conteudo).rotate();
  if (!corte) return imagem;
  const m = await sharp(conteudo).metadata();
  const [w, h] = m.orientation >= 5 ? [m.height, m.width] : [m.width, m.height];
  return imagem.extract({ left: 0, top: 0, width: w, height: Math.round(h * (100 - corte) / 100) });
}

/** A foto inteira (ampliada), sem o rodape. A guardada no banco nao muda. */
async function cortada(id, conteudo, corte) {
  return comCache(id + ":inteira:" + corte, async () =>
    (await semRodape(conteudo, corte)).jpeg({ quality: 88 }).toBuffer());
}

async function reduzir(id, largura, conteudo, corte) {
  return comCache(id + ":" + largura + ":" + (corte || 0), async () =>
    (await semRodape(conteudo, corte)).resize({ width: largura, withoutEnlargement: true })
      .webp({ quality: 78 }).toBuffer());
}

async function comCache(chave, fazer) {
  if (cache.has(chave)) {
    const pronta = cache.get(chave);
    cache.delete(chave); cache.set(chave, pronta); // mais recente vai para o fim
    return pronta;
  }
  const pronta = await fazer();
  cache.set(chave, pronta);
  if (cache.size > MAXIMO_NO_CACHE) cache.delete(cache.keys().next().value);
  return pronta;
}

/**
 * O endereco da foto. Com corte, leva ?c=: o cache guarda /fotos/<id> por 30
 * dias, e sem mudar o endereco a versao antiga continuaria aparecendo.
 */
function endereco(foto) {
  return "/fotos/" + foto.id + (foto.corte ? "?c=" + foto.corte : "");
}

/** O endereco da foto numa largura: o mesmo, com l=. */
function url(foto, largura) {
  return foto.url + (largura ? (foto.url.includes("?") ? "&" : "?") + "l=" + largura : "");
}

/** srcset para o navegador escolher o tamanho certo para a tela. */
function srcset(foto) {
  return LARGURAS.map((l) => `${url(foto, l)} ${l}w`).join(", ");
}

module.exports = { LARGURAS, larguraPedida, reduzir, cortada, CORTE_DA_DATA, endereco, url, srcset };
