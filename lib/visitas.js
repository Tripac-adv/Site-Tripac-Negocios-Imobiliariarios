"use strict";
/**
 * Contador de visitas do site, feito em casa e guardado no nosso banco.
 *
 * Por que nao Google Analytics: ele poe cookie de terceiro no visitante (o que
 * pede aviso de cookies pela LGPD) e manda o comportamento de quem visita para
 * fora. Aqui nao sai nada do site, e nada identifica a pessoa:
 *
 *  - NAO se guarda o IP, nem cookie, nem nada que a siga de um dia para o outro.
 *    O "visitante" e um resumo (hash) de IP + navegador + o DIA + um segredo do
 *    servidor: serve para contar pessoas diferentes NAQUELE dia e mais nada.
 *    No dia seguinte a mesma pessoa vira outro resumo, e o resumo nao volta a
 *    ser IP.
 *  - So conta gente: robo de busca e pre-visualizacao de link (WhatsApp,
 *    Facebook) ficam de fora pelo navegador, e quem conta e o vitrine.js -
 *    robo quase nunca roda JavaScript.
 *  - Quem esta logado na area interna nao conta: a equipe olhando o proprio site
 *    inflaria o numero justamente de quem quer saber se ha visita.
 *
 * O registro e testemunha, nao guarda: falhou ao gravar, loga e segue. Visita
 * nenhuma fica sem pagina porque o contador tropecou.
 */
const crypto = require("crypto");

const FUSO = "America/Sao_Paulo";

/** O que pode ser clicado e contado. Fora desta lista, o pedido e ignorado. */
const CLIQUES = {
  ANUNCIO: "Abriu um anúncio",
  WHATSAPP: "Chamou no WhatsApp",
  COMPARTILHAR: "Compartilhou o imóvel",
  COPIAR_LINK: "Copiou o link do imóvel",
  FOTOS: "Ampliou as fotos",
  FORM_VISITA: "Enviou pedido de visita",
  FORM_ANUNCIE: "Enviou \"Anuncie seu imóvel\"",
  TELEFONE: "Tocou no telefone",
  INSTAGRAM: "Abriu o Instagram",
  EMAIL: "Abriu o e-mail",
};

const ROBO = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|axios|node-fetch|go-http|java\//i;

const SEGREDO = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");

function hojeEmSaoPaulo(data) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(data || new Date());
}

/** IP de quem visita. Atras do Firebase Hosting e do Cloud Run, o primeiro do X-Forwarded-For. */
function ipDe(req) {
  const repassado = String(req.get("x-forwarded-for") || "").split(",")[0].trim();
  return repassado || req.ip || "";
}

function visitanteDe(req) {
  return crypto.createHash("sha256")
    .update([SEGREDO, hojeEmSaoPaulo(), ipDe(req), req.get("user-agent") || ""].join("|"))
    .digest("hex").slice(0, 16);
}

function dispositivoDe(ua) {
  if (/ipad|tablet/i.test(ua)) return "Tablet";
  if (/mobi|android|iphone/i.test(ua)) return "Celular";
  return "Computador";
}

/**
 * De onde a pessoa chegou, lido do endereco anterior (document.referrer) ou do
 * utm_source do link. Navegacao dentro do proprio site devolve "" (nao e
 * chegada); sem endereco anterior, "Direto" - que inclui o link aberto pelo
 * aplicativo do WhatsApp, que nao diz de onde veio.
 */
function origemDe(referencia, utm, hostDoSite) {
  const u = String(utm || "").trim().toLowerCase().slice(0, 40);
  if (u) return nomeDaOrigem(u) || u;
  if (!referencia) return "Direto";
  let host;
  try { host = new URL(referencia).hostname.toLowerCase(); } catch { return "Direto"; }
  const proprio = String(hostDoSite || "").toLowerCase().split(":")[0];
  if (host === proprio || host === "www." + proprio || host === "localhost" || host === "127.0.0.1" ||
      /tripacimoveis\.com\.br$|\.run\.app$|\.web\.app$|\.firebaseapp\.com$/.test(host)) return "";
  return nomeDaOrigem(host) || host.replace(/^www\./, "").slice(0, 60);
}

function nomeDaOrigem(texto) {
  const regras = [
    [/google/, "Google"], [/instagram/, "Instagram"], [/(^|\.)(facebook|fb)\b|^fb$|l\.facebook/, "Facebook"],
    [/whatsapp|wa\.me/, "WhatsApp"], [/bing/, "Bing"], [/youtube/, "YouTube"], [/zapimoveis|^zap$/, "ZAP Imóveis"],
    [/vivareal/, "VivaReal"], [/olx/, "OLX"], [/yahoo/, "Yahoo"], [/duckduckgo/, "DuckDuckGo"],
    [/linkedin/, "LinkedIn"], [/tiktok/, "TikTok"],
  ];
  const achou = regras.find(([r]) => r.test(texto));
  return achou ? achou[1] : "";
}

/** Caminho limpo: so a pagina, sem ?filtros (nao guardar o que a pessoa digitou na busca). */
function caminhoLimpo(c) {
  let s = String(c || "/");
  try { s = new URL(s, "http://x").pathname; } catch { s = "/"; }
  s = s.slice(0, 120);
  return s.startsWith("/") ? s : "/" + s;
}

function codigoDoImovel(caminho) {
  const m = /^\/imovel\/([^/]+)$/.exec(caminho);
  if (!m) return "";
  try { return decodeURIComponent(m[1]).slice(0, 40); } catch { return ""; }
}

/** Freio contra quem mande milhares de pedidos: por visitante, 300 por hora. */
const freio = new Map();
function passouDoLimite(visitante) {
  const agora = Date.now();
  const r = freio.get(visitante);
  if (!r || agora - r.desde > 3600e3) { freio.set(visitante, { desde: agora, n: 1 }); return false; }
  r.n += 1;
  if (freio.size > 20000) freio.clear();
  return r.n > 300;
}

/**
 * Le o pedido do vitrine.js e devolve a linha a gravar, ou null quando nao e
 * para contar (robo, equipe logada, area interna, clique desconhecido).
 */
function lerPedido(req) {
  const ua = String(req.get("user-agent") || "");
  if (!ua || ROBO.test(ua)) return null;
  if (req.session && req.session.usuario) return null;
  const b = req.body || {};
  const tipo = b.t === "c" ? "CLIQUE" : b.t === "p" ? "PAGINA" : "";
  if (!tipo) return null;
  const caminho = caminhoLimpo(b.c);
  if (caminho.startsWith("/interna")) return null;
  const visitante = visitanteDe(req);
  if (passouDoLimite(visitante)) return null;
  let alvo = "", imovel = codigoDoImovel(caminho), origem = "";
  if (tipo === "CLIQUE") {
    alvo = String(b.a || "").toUpperCase();
    if (!CLIQUES[alvo]) return null;
    if (alvo === "ANUNCIO") {
      imovel = String(b.i || "").slice(0, 40);
      if (!imovel) return null;
    }
  } else {
    origem = origemDe(String(b.o || "").slice(0, 300), b.u, req.get("host"));
  }
  return { tipo, caminho, alvo, imovel, origem, dispositivo: dispositivoDe(ua), visitante };
}

async function registrar(pool, req) {
  const linha = lerPedido(req);
  if (!linha) return false;
  try {
    await pool.query(
      `INSERT INTO visitas (tipo, caminho, alvo, imovel, origem, dispositivo, visitante)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [linha.tipo, linha.caminho, linha.alvo, linha.imovel, linha.origem, linha.dispositivo, linha.visitante]);
    return true;
  } catch (erro) {
    console.error("[visitas] nao gravou:", erro.message);
    return false;
  }
}

/* ------------------------------------------------ o painel */

const PERIODOS = { 1: "Hoje", 7: "Últimos 7 dias", 30: "Últimos 30 dias", 90: "Últimos 90 dias", 365: "Último ano" };

/**
 * Tudo o que o painel mostra, para os ultimos 'dias' (1 = hoje, desde a
 * meia-noite de Sao Paulo). Cada consulta e uma soma no banco: o painel nao
 * traz as linhas para contar no programa.
 */
async function resumo(pool, dias) {
  const d = PERIODOS[dias] ? Number(dias) : 30;
  // Inicio do periodo na meia-noite de Sao Paulo, para "hoje" ser hoje e nao as ultimas 24 h.
  const desde = `((date_trunc('day', now() AT TIME ZONE '${FUSO}') - interval '${d - 1} days') AT TIME ZONE '${FUSO}')`;
  const q = (sql) => pool.query(sql).then((r) => r.rows);
  const [totais, porDia, paginas, imoveis, cliques, origens, aparelhos, ultimos] = await Promise.all([
    q(`SELECT
         count(DISTINCT visitante) FILTER (WHERE tipo='PAGINA') AS visitantes,
         count(*) FILTER (WHERE tipo='PAGINA') AS paginas,
         count(*) FILTER (WHERE tipo='CLIQUE' AND alvo='ANUNCIO') AS anuncios,
         count(*) FILTER (WHERE tipo='CLIQUE' AND alvo='WHATSAPP') AS whatsapp,
         count(*) FILTER (WHERE tipo='CLIQUE' AND alvo IN ('FORM_VISITA','FORM_ANUNCIE')) AS formularios
       FROM visitas WHERE quando >= ${desde}`),
    q(`SELECT (quando AT TIME ZONE '${FUSO}')::date AS dia,
         count(DISTINCT visitante) FILTER (WHERE tipo='PAGINA') AS visitantes,
         count(*) FILTER (WHERE tipo='PAGINA') AS paginas
       FROM visitas WHERE quando >= ${desde} GROUP BY 1 ORDER BY 1`),
    q(`SELECT caminho, count(*) AS vezes, count(DISTINCT visitante) AS pessoas
       FROM visitas WHERE tipo='PAGINA' AND quando >= ${desde}
       GROUP BY caminho ORDER BY vezes DESC, caminho LIMIT 20`),
    q(`SELECT v.imovel AS codigo,
         count(*) FILTER (WHERE v.tipo='PAGINA') AS vistas,
         count(DISTINCT v.visitante) FILTER (WHERE v.tipo='PAGINA') AS pessoas,
         count(*) FILTER (WHERE v.tipo='CLIQUE' AND v.alvo='ANUNCIO') AS cliques,
         count(*) FILTER (WHERE v.tipo='CLIQUE' AND v.alvo='WHATSAPP') AS whatsapp,
         count(*) FILTER (WHERE v.tipo='CLIQUE' AND v.alvo='FORM_VISITA') AS visitas,
         (array_agg(i.publico))[1] AS publico, max(i.status) AS status
       FROM visitas v LEFT JOIN imoveis i ON i.codigo = v.imovel
       WHERE v.imovel <> '' AND v.quando >= ${desde}
       GROUP BY v.imovel ORDER BY vistas DESC, cliques DESC LIMIT 30`),
    q(`SELECT alvo, count(*) AS vezes FROM visitas
       WHERE tipo='CLIQUE' AND quando >= ${desde} GROUP BY alvo ORDER BY vezes DESC`),
    q(`SELECT origem, count(*) AS vezes FROM visitas
       WHERE tipo='PAGINA' AND origem <> '' AND quando >= ${desde} GROUP BY origem ORDER BY vezes DESC LIMIT 12`),
    q(`SELECT dispositivo, count(DISTINCT visitante) AS pessoas FROM visitas
       WHERE tipo='PAGINA' AND quando >= ${desde} GROUP BY dispositivo ORDER BY pessoas DESC`),
    q(`SELECT quando, tipo, caminho, alvo, imovel, origem, dispositivo FROM visitas
       ORDER BY quando DESC LIMIT 25`),
  ]);
  const n = (v) => Number(v) || 0;
  return {
    dias: d, periodo: PERIODOS[d],
    totais: Object.fromEntries(Object.entries(totais[0] || {}).map(([k, v]) => [k, n(v)])),
    porDia: porDia.map((r) => ({ dia: r.dia, visitantes: n(r.visitantes), paginas: n(r.paginas) })),
    paginas: paginas.map((r) => ({ caminho: r.caminho, vezes: n(r.vezes), pessoas: n(r.pessoas) })),
    imoveis: imoveis.map((r) => ({ ...r, vistas: n(r.vistas), pessoas: n(r.pessoas), cliques: n(r.cliques), whatsapp: n(r.whatsapp), visitas: n(r.visitas) })),
    cliques: cliques.map((r) => ({ alvo: r.alvo, nome: CLIQUES[r.alvo] || r.alvo, vezes: n(r.vezes) })),
    origens: origens.map((r) => ({ origem: r.origem, vezes: n(r.vezes) })),
    aparelhos: aparelhos.map((r) => ({ dispositivo: r.dispositivo, pessoas: n(r.pessoas) })),
    ultimos,
  };
}

module.exports = { registrar, resumo, lerPedido, origemDe, caminhoLimpo, CLIQUES, PERIODOS, FUSO };
