"use strict";
/**
 * MODULO TRIPAC IMOVEIS (24/12/2026): a gestao da imobiliaria, so' para consultar, dentro da
 * area interna, em /gestao.
 *
 * O SITE E' SO' A PORTA. Quem monta as telas e' outro servico, em outro projeto do Google e
 * com outro banco (repositorio tripac-imoveis-erp). Aqui se confere quem e' a pessoa e se
 * repassa o pedido. Nada do que passa e' guardado, e nada disto toca o site publico.
 *
 * DUAS TRANCAS no servico de la': o Google so' deixa entrar a conta deste site (`cracha`), e
 * cada pedido leva, assinado, quem pede, o que pede e a hora (`assinar`). Uma assinatura vale
 * um minuto e um endereco so'.
 *
 * DESLIGADO POR PADRAO. Sem GESTAO_URL e GESTAO_CHAVE o endereco /gestao nao existe e nenhuma
 * tela fala dele. Para desligar, basta tirar uma das duas do servico.
 *
 * SE O DE LA' CAIR, so' /gestao diz que esta' fora do ar. E ha' um teto de pedidos ao mesmo
 * tempo, bem abaixo do que esta copia do site atende: o resto nunca espera por ele.
 */
const crypto = require("crypto");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

const RAIZ = "/gestao";
const PARADO = 60 * 60 * 1000;               // uma hora parado, e a senha e' pedida de novo
const ESPERA = 45 * 1000;                    // o Firebase desiste em 60 segundos
const AO_MESMO_TEMPO = 24;                   // la' ele atende oito, e os outros esperam a vez
const DE_CADA_UM = 12;                       // uma pessoa so' nao ocupa o lugar de todas
const CHAVE_MINIMA = 32;
// O que a resposta de la' pode dizer ao navegador. O resto e' do site: cookie, sobretudo.
const PASSAM = ["content-type", "content-disposition", "content-security-policy", "referrer-policy",
  "permissions-policy", "x-robots-tag"];

const endereco = () => String(process.env.GESTAO_URL || "").trim().replace(/\/+$/, "");
const chave = () => String(process.env.GESTAO_CHAVE || "").trim();

function ligado() {
  return /^https?:\/\/[^\s/]+$/.test(endereco()) && chave().length >= CHAVE_MINIMA;
}

/** Esta pessoa ve o modulo? A resposta sai do banco a cada pedido (auth.quemE). */
function podeVer(usuario) {
  return Boolean(ligado() && usuario && (usuario.gestao === "TUDO" || usuario.gestao === "SEM_CONTATO"));
}

/** Os dois cabecalhos que dizem quem pede. O mesmo exemplo e' conferido no teste dos dois lados. */
function assinar(segredo, quem) {
  const dito = Buffer.from(JSON.stringify(quem), "utf8").toString("base64url");
  const prova = crypto.createHmac("sha256", segredo).update(dito).digest("base64url");
  return { "X-Gestao-Quem": dito, "X-Gestao-Prova": prova };
}

/* O cracha que o Google da' a este servico, para o outro o reconhecer. Vale uma hora. */
let cracha = { valor: "", ate: 0 };
async function pegarCracha() {
  if (!process.env.K_SERVICE) return "";      // fora do Cloud Run nao ha' quem o de'
  if (Date.now() < cracha.ate) return cracha.valor;
  // GCE_METADATA_HOST e' o nome que as bibliotecas do Google usam para o teste trocar este endereco
  const r = await fetch("http://" + (process.env.GCE_METADATA_HOST || "metadata.google.internal") + "/computeMetadata/v1/instance/service-accounts/default/identity?audience="
    + encodeURIComponent(endereco()), { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error("o Google nao deu o cracha: " + r.status);
  const valor = (await r.text()).trim();
  const { exp } = JSON.parse(Buffer.from(valor.split(".")[1], "base64url").toString("utf8"));
  cracha = { valor, ate: exp * 1000 - 5 * 60 * 1000 };
  return valor;
}

/** Ha' quanto tempo a pessoa usa o modulo. Parou uma hora, a senha e' pedida de novo. */
function parado(sessao) {
  return !(Date.now() - Number(sessao.gestaoEm || 0) < PARADO);
}

/** Anota o uso na sessao, no maximo uma vez por minuto: cada anotacao e' uma ida ao banco. */
function anotarUso(sessao) {
  if (Date.now() - Number(sessao.gestaoEm || 0) > 60 * 1000) sessao.gestaoEm = Date.now();
}

/**
 * Para onde vai o pedido, ou null. So' existe um destino: o servico de la'. O endereco que a
 * pessoa escreveu entra como caminho dentro dele, e nunca escolhe a maquina: o pedido leva o
 * cracha e a assinatura, e nao pode ir parar em outro lugar.
 */
function destino(escrito) {
  if (!new RegExp("^" + RAIZ + "(?=[/?]|$)").test(escrito)) return null;
  const casa = new URL(endereco());
  const alvo = new URL(casa.origin + escrito.slice(RAIZ.length).replace(/^(?!\/)/, "/"));
  return alvo.origin === casa.origin ? alvo : null;
}

/**
 * O endereco para onde se volta depois da senha, sem o que se procurou. Um nome ou um CPF
 * digitado na busca vai no endereco, e este se escreve em outro ("?de="), que o Google guarda no
 * registro dele: a busca do modulo fica de fora desse registro, e a volta ficava dentro.
 * E' uma lista do que fica (filtro, mes, ordem e parte), e nao do que sai.
 */
const VOLTAM = { f: /^[A-Za-z]\w{0,39}$/, m: /^(\d{4}-\d\d|[a-z]{1,20})$/, o: /^-?[A-Za-z]\w{0,39}$/, n: /^\d{1,4}$/ };
function semBusca(escrito) {
  if (!new RegExp("^" + RAIZ + "(?=[/?]|$)").test(escrito)) return escrito;
  const [caminho, pedido] = escrito.split("?"), lido = new URLSearchParams(pedido);
  const fica = Object.keys(VOLTAM).filter((k) => VOLTAM[k].test(lido.get(k) || "")).map((k) => `${k}=${lido.get(k)}`);
  return fica.length ? `${caminho}?${fica.join("&")}` : caminho;
}

const agora = new Map();                     // quem esta' pedindo, e quantos de uma vez
/** Repassa o pedido. Devolve false quando o de la' nao respondeu e nada foi escrito ainda. */
async function repassar(req, res, { escrito }) {
  const alvo = destino(req.originalUrl), eu = req.session.usuario;
  const meus = agora.get(eu.id) || 0, todos = [...agora.values()].reduce((s, x) => s + x, 0);
  if (!alvo || meus >= DE_CADA_UM || todos >= AO_MESMO_TEMPO) return false;
  agora.set(eu.id, meus + 1);
  try {
    // assina-se o endereco ja' arrumado, que e' o que vai chegar la'
    const quem = { q: eu.email, n: eu.nome || "", p: eu.gestao === "TUDO" ? "ADMIN" : "CONSULTA", ip: escrito,
      m: req.method, c: alvo.pathname + alvo.search, t: Math.floor(Date.now() / 1000) };
    const cabecalhos = assinar(chave(), quem);
    const meu = await pegarCracha();
    if (meu) cabecalhos.Authorization = "Bearer " + meu;
    const r = await fetch(alvo, {
      method: req.method, headers: cabecalhos, redirect: "manual", signal: AbortSignal.timeout(ESPERA) });
    // 403 e' uma das trancas. E toda pagina de la' leva a politica dela: sem isso, quem respondeu
    // foi o Google, dizendo que o servico nao esta' de pe'. A pessoa le' a mesma coisa.
    if (r.status === 403 || !r.headers.get("content-security-policy")) {
      console.error("gestao: o servico respondeu", r.status);
      cracha = { valor: "", ate: 0 };
      if (r.body) await r.body.cancel();
      return false;
    }
    res.status(r.status);
    for (const nome of PASSAM) if (r.headers.get(nome)) res.setHeader(nome, r.headers.get(nome));
    // Nada daqui fica na rede do Google: so' o estilo e os icones, e so' no navegador da pessoa.
    const guarda = String(r.headers.get("cache-control") || "");
    res.setHeader("Cache-Control", guarda.startsWith("public") ? guarda.replace("public", "private") : "no-store, private");
    const vai = r.headers.get("location");
    if (vai && vai.startsWith(RAIZ + "/")) res.setHeader("Location", vai);
    if (!r.body || req.method === "HEAD") { res.end(); return true; }
    await pipeline(Readable.fromWeb(r.body), res);
    return true;
  } catch (erro) {
    if (res.headersSent) { res.destroy(); return true; }   // caiu no meio, ou a pessoa fechou a pagina
    console.error("gestao: sem resposta -", erro.message);
    return false;
  } finally {
    const restam = agora.get(eu.id) - 1;
    if (restam) agora.set(eu.id, restam); else agora.delete(eu.id);
  }
}

module.exports = { RAIZ, PARADO, ligado, podeVer, assinar, destino, semBusca, parado, anotarUso, repassar };
