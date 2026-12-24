"use strict";
/**
 * Site publico + area interna da Tripac.
 *
 * O SITE PUBLICO so mostra imovel com status PUBLICADO, e so os campos do bloco
 * 'publico' (ver lib/modelo.js). A AREA INTERNA fica inteira atras de login.
 * Nenhum segredo mora aqui: tudo vem de variavel de ambiente.
 */
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const helmet = require("helmet");
const sessao = require("express-session");
const LojaPg = require("connect-pg-simple")(sessao);
const multer = require("multer");

const { pool, preparar } = require("./lib/db");
const { copiarDoRender } = require("./lib/copiar");
const auth = require("./lib/auth");
const gestao = require("./lib/gestao");
const { enderecoDe } = require("./lib/endereco");
const modelo = require("./lib/modelo");
const vista = require("./lib/html");
const empresa = require("./lib/empresa");
const visitas = require("./lib/visitas");
const avisos = require("./lib/avisos");
const fotosLeves = require("./lib/fotos-leves");

const app = express();
const producao = process.env.NODE_ENV === "production";
app.set("trust proxy", 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "blob:"],
      scriptSrc: ["'self'"],
      // Mapa aproximado do bairro e video do imovel (02/12/2026): so estes dois.
      frameSrc: ["https://www.google.com", "https://www.youtube-nocookie.com"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  // O padrao do helmet (no-referrer) apaga ate o endereco anterior DENTRO do
  // proprio site, e o contador de visitas veria toda troca de pagina como uma
  // chegada nova. Este e o padrao dos navegadores: endereco inteiro so dentro
  // do site; para fora, so o dominio.
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
}));
app.use(express.urlencoded({ extended: false, limit: "256kb" }));
app.use(express.json({ limit: "512kb" }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: producao ? "1h" : 0 }));

if (!process.env.SESSION_SECRET && producao) {
  console.error("SESSION_SECRET nao definido. Defina a variavel de ambiente antes de subir.");
  process.exit(1);
}
app.use(sessao({
  store: new LojaPg({ pool, tableName: "sessoes", createTableIfMissing: true }),
  // "__session": o Firebase Hosting (que serve o dominio tripacimoveis.com.br
  // na frente do Cloud Run) apaga todo cookie com outro nome antes de repassar
  // o pedido. Com outro nome, o login nunca ficaria de pe.
  name: "__session",
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: producao,
    maxAge: 1000 * 60 * 60 * 12,
  },
}));

/* ------------------------------------------------ upload de fotos */
const FOTOS_OK = ["image/jpeg", "image/png", "image/webp"];
const enviarFoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 12 },
  fileFilter: (req, arquivo, ok) => {
    if (!FOTOS_OK.includes(arquivo.mimetype)) return ok(new Error("tipo de imagem nao aceito"));
    ok(null, true);
  },
});

/** Confere os primeiros bytes: o mimetype declarado pelo navegador nao basta. */
function pareceImagem(buffer, tipo) {
  if (!buffer || buffer.length < 12) return false;
  const b = buffer;
  if (tipo === "image/jpeg") return b[0] === 0xff && b[1] === 0xd8;
  if (tipo === "image/png") return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (tipo === "image/webp") return b.slice(0, 4).toString() === "RIFF" && b.slice(8, 12).toString() === "WEBP";
  return false;
}

/**
 * Registro do que importa: quem fez, o que fez, quando, e o antes/depois.
 *
 * Nao registra senha, nem o corpo inteiro de um formulario - so o que permite
 * responder depois "quem tirou este imovel do ar?" e "quem mudou este preco?".
 * Falha de registro NUNCA derruba a acao: o registro e testemunha, nao guarda.
 */
async function registrar(req, acao, objeto, antes, depois) {
  const usuario = (req.session && req.session.usuario) || {};
  try {
    await pool.query(
      `INSERT INTO auditoria (usuario_id, usuario_email, acao, objeto, antes, depois, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [usuario.id || null, usuario.email || "", String(acao), String(objeto || ""),
       antes ? JSON.stringify(antes) : null, depois ? JSON.stringify(depois) : null,
       enderecoDe(req).escrito]);
  } catch (erro) {
    console.error("auditoria falhou:", erro.message);
  }
}

/**
 * O que um estranho provoca de fora (senha errada, tranca) entra no registro com conta: uma linha
 * por minuto de cada e-mail e, dos que nao tem conta aqui, sessenta por hora ao todo. Sem isso, quem
 * insistisse enchia o banco. Os que tem conta ficam fora do teto: senao bastava gasta-lo com
 * e-mails inventados para depois tentar a senha de alguem sem deixar rastro.
 */
async function registrarPouco(req, acao, email) {
  const quem = modelo.texto(email, 120).toLowerCase(), daCasa = await auth.temConta(quem);
  const daHora = contadores.get(`nota:${acao}`);
  if (!daCasa && daHora && Date.now() < daHora.ate && daHora.contagem >= 60) return;
  if (dentroDoLimite(`nota:${acao}:${quem}`, 1, 1) && (daCasa || dentroDoLimite(`nota:${acao}`, 60, 60))) await registrar(req, acao, quem);
}

/**
 * Limite simples por endereco, na memoria do processo. Nao e defesa contra ataque
 * grande - e o suficiente para spam de formulario publico. A senha tem tambem o
 * limite dela, no banco e por pessoa (auth.entrar).
 *
 * Conta duas vezes: por `visto`, o endereco que falou com o Google, e por `ip`, o que o
 * cabecalho diz (lib/endereco.js). Pelo dominio o visto e' o mesmo para muita gente, e por isso
 * o limite dele e' largo; mas so' ele nao se inventa, e segura quem troca o outro a cada pedido.
 */
function cabe(req, nome, porIp, porVisto, minutos) {
  const { ip, visto } = enderecoDe(req);
  return dentroDoLimite(`${nome}|${visto}`, porVisto, minutos) &&
    (ip === visto || dentroDoLimite(`${nome}:${ip}`, porIp, minutos));     // sem o cabecalho, so' o largo
}

const contadores = new Map();
let faxina = 0;
function dentroDoLimite(chave, quantas, minutos) {
  const agora = Date.now();
  let registro = contadores.get(chave);
  // A janela comeca no PRIMEIRO pedido, e nao no segundo: com "ate: agora" o
  // primeiro nao abria janela nenhuma e o limite deixava passar um a mais.
  if (!registro || agora >= registro.ate) registro = { contagem: 0, ate: agora + minutos * 60000 };
  registro.contagem += 1;
  contadores.set(chave, registro);
  if (contadores.size > 5000 && agora > faxina) {      // uma vez por minuto: percorrer tudo a cada pedido pesava
    faxina = agora + 60000;
    for (const [chaveVelha, valor] of contadores) {
      if (agora >= valor.ate) contadores.delete(chaveVelha);
    }
  }
  return registro.contagem <= quantas;
}

/* ------------------------------------------------ consultas */
async function fotosDe(imovelId) {
  const { rows } = await pool.query(
    "SELECT id, capa, ordem, corte, oculta FROM fotos WHERE imovel_id = $1 ORDER BY ordem, criado_em", [imovelId]);
  return rows;
}

/**
 * As fotos de varios imoveis numa consulta so, agrupadas por imovel. Com uma
 * consulta por imovel, a home com 200 imoveis fazia 201 viagens ao banco.
 */
async function fotosDeVarios(imovelIds) {
  const porImovel = new Map(imovelIds.map((id) => [id, []]));
  if (!imovelIds.length) return porImovel;
  const { rows } = await pool.query(
    `SELECT id, imovel_id, capa, ordem, corte, oculta FROM fotos WHERE imovel_id = ANY($1)
      ORDER BY imovel_id, ordem, criado_em`, [imovelIds]);
  for (const foto of rows) porImovel.get(foto.imovel_id).push(foto);
  return porImovel;
}

async function publicados(busca) {
  const termo = (busca || "").trim().toLowerCase();
  const { rows } = await pool.query(
    "SELECT * FROM imoveis WHERE status = $1 ORDER BY atualizado_em DESC LIMIT 200", [modelo.NO_AR]);
  const fotos = await fotosDeVarios(rows.map((linha) => linha.id));
  const comFotos = [];
  for (const linha of rows) {
    const imovel = modelo.paraOPublico(linha, fotos.get(linha.id));
    if (!termo || JSON.stringify([imovel.bairro, imovel.cidade, imovel.tipo, imovel.titulo])
        .toLowerCase().includes(termo)) comFotos.push(imovel);
  }
  return comFotos;
}

/**
 * "Estou de pe", sem tocar no banco. E o que o Render cutuca para saber se o
 * servico esta vivo, e o que um "ping" de fora pode chamar para o site nao
 * dormir. Se fosse a pagina inicial (que consulta o banco), o banco gratuito do
 * Neon nunca descansaria e gastaria as horas gratuitas dele.
 */
app.get("/vivo", (req, res) => res.type("text/plain").set("Cache-Control", "no-store").send("ok"));

/**
 * Saude do servico. Sem segredo nenhum: diz se a aplicacao responde e se o
 * banco responde, e mais nada. E o que o Render (e voce, do celular) usa para
 * saber se esta de pe.
 */
app.get("/health", async (req, res) => {
  const comeco = Date.now();
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, banco: "ok", ms: Date.now() - comeco });
  } catch (erro) {
    console.error("health: banco fora -", erro.message);
    res.status(503).json({ ok: false, banco: "fora", ms: Date.now() - comeco });
  }
});

/**
 * O endereco do site, para as etiquetas do WhatsApp/Google, que exigem link
 * completo. SITE_URL manda (o dominio de verdade); sem ela, vale o endereco
 * pelo qual o site foi chamado.
 */
function enderecoDoSite(req) {
  return (process.env.SITE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
}

/* ------------------------------------------------ site publico */

/**
 * Quando o dominio estiver ligado, quem chega por www.tripacimoveis.com.br (ou
 * pelo endereco do Render) vai para o endereco oficial: um site so, um link so
 * no Google e no WhatsApp. So age com SITE_URL definida - sem ela, nao ha para
 * onde mandar. /health fica de fora: e o Render quem chama, pelo endereco dele.
 */
app.use((req, res, proximo) => {
  const oficial = process.env.SITE_URL;
  if (!oficial || req.path === "/health" || req.path === "/vivo" || req.method !== "GET") return proximo();
  let alvo;
  try { alvo = new URL(oficial); } catch { return proximo(); }
  const host = String(req.get("host") || "").toLowerCase();
  if (host === alvo.host || host.startsWith("localhost") || host.startsWith("127.0.0.1")) return proximo();
  if (host === "www." + alvo.host || host.endsWith(".onrender.com") ||
      host.endsWith(".web.app") || host.endsWith(".firebaseapp.com")) {
    return res.redirect(301, oficial.replace(/\/+$/, "") + req.originalUrl);
  }
  proximo();
});

app.get("/favicon.ico", (req, res) => res.redirect(301, "/marca/favicon-32.png"));

app.get("/", async (req, res, proximo) => {
  try {
    const imoveis = await publicados("");
    const site = enderecoDoSite(req);
    res.send(vista.paginaInicial(imoveis, { url: site + "/", site }));
  } catch (erro) { proximo(erro); }
});

/**
 * Os filtros da busca, lidos da URL e limpos: so o que se conhece entra. Valor
 * "2.500" e "2500" sao a mesma coisa (modelo.numero ja sabe o milhar).
 */
function filtrosDaBusca(query) {
  const texto = (v, n) => modelo.texto(v, n || 80);
  const f = {
    q: texto(query.q), tipo: texto(query.tipo), bairro: texto(query.bairro),
    dorm: /^[1-9]$/.test(String(query.dorm || "")) ? String(query.dorm) : "",
    ate: modelo.numero(query.ate) ? String(modelo.numero(query.ate)) : "",
    ordem: ["menor", "maior"].includes(query.ordem) ? query.ordem : "",
  };
  return f;
}

const POR_PAGINA = 12;

/** /alugar e /comprar: a mesma busca, com a finalidade de cada uma. */
async function listar(req, res, { finalidade, titulo, subtitulo, acao, ativo }) {
  const filtros = filtrosDaBusca(req.query);
  const todos = (await publicados(filtros.q)).filter((i) => finalidade.test(i.finalidade));
  const valor = (i) => Number(acao === "/alugar" ? i.valor_aluguel : i.valor_venda) || 0;
  // Sem valor publicado, o campo some da busca; link antigo com ?ate= nao pode zerar a lista.
  if (!todos.some((i) => valor(i) > 0)) { filtros.ate = ""; filtros.ordem = ""; }
  let lista = todos.filter((i) =>
    (!filtros.tipo || i.tipo === filtros.tipo) &&
    (!filtros.bairro || i.bairro === filtros.bairro) &&
    (!filtros.dorm || Number(i.dormitorios || 0) >= Number(filtros.dorm)) &&
    (!filtros.ate || (valor(i) > 0 && valor(i) <= Number(filtros.ate))));
  if (filtros.ordem === "menor") lista = lista.slice().sort((a, b) => (valor(a) || Infinity) - (valor(b) || Infinity));
  if (filtros.ordem === "maior") lista = lista.slice().sort((a, b) => valor(b) - valor(a));
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const paginaAtual = Math.min(paginas, Math.max(1, parseInt(req.query.pagina, 10) || 1));
  res.send(vista.listaPublica({
    titulo, subtitulo, acao, ativo, filtros, paginas, paginaAtual,
    total: lista.length,
    imoveis: lista.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA),
    opcoes: vista.opcoesDaBusca(todos),
    social: { url: enderecoDoSite(req) + acao, site: enderecoDoSite(req) },
  }));
}

app.get("/alugar", async (req, res, proximo) => {
  try {
    await listar(req, res, { finalidade: /ALUGAR/, titulo: "Imóveis para alugar", ativo: "alugar",
      subtitulo: "Casas e apartamentos para alugar em Caraguatatuba e região.", acao: "/alugar" });
  } catch (erro) { proximo(erro); }
});

app.get("/comprar", async (req, res, proximo) => {
  // Venda desligada (lib/empresa.js, 24/12/2026): o endereco leva a /alugar.
  if (!empresa.vende) return res.redirect(302, "/alugar");
  try {
    await listar(req, res, { finalidade: /VENDER/, titulo: "Imóveis à venda", ativo: "comprar",
      subtitulo: "Para morar ou investir em Caraguatatuba e região.", acao: "/comprar" });
  } catch (erro) { proximo(erro); }
});

/** A busca da pagina inicial escolhe Alugar ou Comprar e leva os filtros junto. */
app.get("/buscar", (req, res) => {
  const filtros = filtrosDaBusca(req.query);
  const q = new URLSearchParams();
  for (const [c, v] of Object.entries(filtros)) if (v) q.set(c, v);
  const s = q.toString();
  res.redirect((empresa.vende && req.query.f === "comprar" ? "/comprar" : "/alugar") + (s ? "?" + s : ""));
});

app.get("/imovel/:codigo", async (req, res, proximo) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM imoveis WHERE (codigo = $1 OR id = $1) AND status = $2",
      [String(req.params.codigo), modelo.NO_AR]);
    if (!rows.length) return res.status(404).send(vista.pagina({
      titulo: "Imóvel não encontrado",
      corpo: vista.recado("Imóvel não encontrado", "Ele pode ter saído do ar ou já ter sido alugado.",
        ["/alugar", "Ver os imóveis disponíveis"]),
    }));
    const imovel = modelo.paraOPublico(rows[0], await fotosDe(rows[0].id));
    const capa = imovel.fotos.find((f) => f.capa) || imovel.fotos[0];
    const site = enderecoDoSite(req);
    // Parecidos: mesma finalidade; primeiro o mesmo bairro, depois o mesmo tipo.
    const finalidade = /ALUGAR/.test(imovel.finalidade) ? /ALUGAR/ : /VENDER/;
    const nota = (i) => (i.bairro === imovel.bairro ? 2 : 0) + (i.tipo === imovel.tipo ? 1 : 0);
    const semelhantes = (await publicados("")).filter((i) => i.id !== imovel.id && finalidade.test(i.finalidade))
      .sort((a, b) => nota(b) - nota(a)).slice(0, 3);
    res.send(vista.paginaImovel(imovel, {
      url: site + "/imovel/" + encodeURIComponent(imovel.codigo), site,
      imagem: capa ? site + capa.url : "",
    }, semelhantes));
  } catch (erro) { proximo(erro); }
});

/**
 * Paginas de bairro e de tipo (02/12/2026): /bairro/martim-de-sa e
 * /tipo/apartamento. So existem enquanto ha imovel no ar que caiba nelas;
 * sem nenhum, respondem 404 (o Google nao indexa pagina vazia).
 */
function grupos(imoveis, campo) {
  const mapa = new Map();
  for (const i of imoveis) {
    if (!i[campo]) continue;
    const chave = vista.slug(i[campo]);
    if (!chave) continue;
    if (!mapa.has(chave)) mapa.set(chave, { nome: i[campo], imoveis: [] });
    mapa.get(chave).imoveis.push(i);
  }
  return mapa;
}

function finalidadesDe(imoveis) {
  const alugar = imoveis.some((i) => /ALUGAR/.test(i.finalidade));
  const vender = imoveis.some((i) => /VENDER/.test(i.finalidade));
  return alugar && vender ? "para alugar e comprar" : vender ? "à venda" : "para alugar";
}

app.get("/bairro/:slug", async (req, res, proximo) => {
  try {
    const grupo = grupos(await publicados(""), "bairro").get(String(req.params.slug));
    if (!grupo) return proximo();
    const site = enderecoDoSite(req);
    const onde = `${grupo.nome}, ${empresaCidade()}`;
    res.send(vista.paginaDeGrupo({
      titulo: `Imóveis ${finalidadesDe(grupo.imoveis)} no ${grupo.nome}`,
      descricao: `Imóveis ${finalidadesDe(grupo.imoveis)} no bairro ${onde}, com fotos e atendimento da Tripac.`,
      introducao: `Os imóveis da Tripac no bairro ${onde}. Fale pelo WhatsApp para saber valores e agendar visita.`,
      imoveis: grupo.imoveis, migalha: grupo.nome,
      social: { url: site + "/bairro/" + req.params.slug, site },
    }));
  } catch (erro) { proximo(erro); }
});

app.get("/tipo/:slug", async (req, res, proximo) => {
  try {
    const grupo = grupos(await publicados(""), "tipo").get(String(req.params.slug));
    if (!grupo) return proximo();
    const site = enderecoDoSite(req);
    const nome = vista.escrito(grupo.nome);
    res.send(vista.paginaDeGrupo({
      titulo: `${nome} ${finalidadesDe(grupo.imoveis)} em ${empresaCidade()}`,
      descricao: `${nome} ${finalidadesDe(grupo.imoveis)} em ${empresaCidade()} e região, com fotos e atendimento da Tripac.`,
      introducao: `Os anúncios de ${nome.toLowerCase()} da Tripac em ${empresaCidade()} e região. Fale pelo WhatsApp para saber valores e agendar visita.`,
      imoveis: grupo.imoveis, migalha: nome,
      social: { url: site + "/tipo/" + req.params.slug, site },
    }));
  } catch (erro) { proximo(erro); }
});

function empresaCidade() { return empresa.cidade; }

/**
 * Links curtos para a bio e os posts (02/12/2026): tripacimoveis.com.br/ig leva
 * a pagina inicial marcada como "instagram", e a pagina Visitas mostra quantos
 * vieram de la. /ig/AP-001 leva direto ao anuncio, com a mesma marca.
 */
const ORIGENS_CURTAS = { ig: "instagram", fb: "facebook", wa: "whatsapp" };
app.get(["/ig", "/fb", "/wa", "/ig/:codigo", "/fb/:codigo", "/wa/:codigo"], (req, res) => {
  const origem = ORIGENS_CURTAS[req.path.split("/")[1]];
  const codigo = req.params.codigo ? "/imovel/" + encodeURIComponent(req.params.codigo) : "/";
  res.redirect(302, codigo + "?utm_source=" + origem);
});

app.get("/anuncie", (req, res) => {
  const site = enderecoDoSite(req);
  res.send(vista.pagina({ ...vista.paginaAnuncie(), social: { url: site + "/anuncie", site } }));
});

app.get("/administracao", (req, res) => {
  const site = enderecoDoSite(req);
  res.send(vista.pagina({ ...vista.paginaAdministracao(), social: { url: site + "/administracao", site } }));
});

app.get("/privacidade", (req, res) => {
  const site = enderecoDoSite(req);
  res.send(vista.pagina({ ...vista.paginaPrivacidade(), social: { url: site + "/privacidade", site } }));
});

/** O que o proprietario conta no formulario da administracao: so estas tres perguntas. */
const PERGUNTAS_ADM = {
  bairro: "Bairro", tipo_imovel: "Tipo de imóvel", situacao_imovel: "Situação do imóvel",
};

async function guardarContato(req, tipo) {
  const detalhes = {};
  if (tipo === "ADMINISTRACAO") {
    for (const [campo, rotulo] of Object.entries(PERGUNTAS_ADM)) {
      const v = modelo.texto(req.body[campo], 80);
      if (v) detalhes[rotulo] = v;
    }
  }
  const contato = {
    tipo, nome: modelo.texto(req.body.nome, 120), telefone: modelo.texto(req.body.telefone, 40),
    email: modelo.texto(req.body.email, 120), mensagem: modelo.texto(req.body.mensagem, 1000), detalhes,
  };
  const { rows } = await pool.query(
    `INSERT INTO contatos (tipo, imovel_id, nome, telefone, email, mensagem, detalhes)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING (SELECT codigo FROM imoveis WHERE id = $2) AS codigo`,
    [tipo, modelo.texto(req.body.imovel, 60) || null, contato.nome, contato.telefone, contato.email,
     contato.mensagem, JSON.stringify(detalhes)]);
  avisos.avisarContato({ ...contato, imovel: rows[0] && rows[0].codigo }, enderecoDoSite(req));
}

function muitosEnvios(res) {
  return res.status(429).send(vista.pagina({ titulo: "Muitos envios",
    corpo: vista.recado("Muitos envios seguidos",
      "Espere alguns minutos e tente de novo, ou fale com a Tripac pelo WhatsApp.", ["/", "Voltar ao início"]) }));
}

app.post("/anuncie", async (req, res, proximo) => {
  try {
    if (!cabe(req, "form", 8, 80, 60)) return muitosEnvios(res);
    // O formulario da pagina Administracao usa esta mesma rota, com assunto=administracao.
    await guardarContato(req, req.body.assunto === "administracao" ? "ADMINISTRACAO" : "ANUNCIE");
    res.send(vista.pagina({ titulo: "Recebido",
      corpo: vista.recado("Recebemos o seu contato",
        "A Tripac retorna em breve, no telefone que você deixou.", ["/", "Voltar ao início"]) }));
  } catch (erro) { proximo(erro); }
});

app.post("/visita", async (req, res, proximo) => {
  try {
    if (!cabe(req, "form", 8, 80, 60)) return muitosEnvios(res);
    await guardarContato(req, "VISITA");
    res.send(vista.pagina({ titulo: "Pedido enviado",
      corpo: vista.recado("Pedido de visita enviado",
        "A Tripac entra em contato para combinar o dia e o horário.", ["/alugar", "Ver outros imóveis"]) }));
  } catch (erro) { proximo(erro); }
});

/**
 * Para o Google: o que pode ser lido e onde esta a lista. A area interna fica
 * de fora - robots.txt nao e protecao (quem protege e o login no servidor), e
 * so evita que a tela de entrar apareca na busca.
 */
/**
 * O contador de visitas (lib/visitas.js): o vitrine.js manda um aviso curto a
 * cada pagina aberta e a cada clique que interessa. Responde 204 na hora, sem
 * esperar o banco - quem visita nunca espera pelo contador.
 */
app.post("/v", (req, res) => {
  res.status(204).set("Cache-Control", "no-store").end();
  visitas.registrar(pool, req);
});

app.get("/robots.txt", (req, res) => {
  res.type("text/plain").send(
    `User-agent: *\nDisallow: /interna\nDisallow: /api/\n\nSitemap: ${enderecoDoSite(req)}/sitemap.xml\n`);
});

/** A lista das paginas publicas, com cada imovel no ar e a data da ultima mudanca. */
app.get("/sitemap.xml", async (req, res, proximo) => {
  try {
    const site = enderecoDoSite(req);
    const { rows } = await pool.query(
      "SELECT codigo, id, atualizado_em FROM imoveis WHERE status = $1 ORDER BY atualizado_em DESC",
      [modelo.NO_AR]);
    const todos = await publicados("");
    const extras = [...grupos(todos, "bairro").keys()].map((k) => "/bairro/" + k)
      .concat([...grupos(todos, "tipo").keys()].map((k) => "/tipo/" + k));
    const url = (caminho, quando) => `  <url><loc>${vista.e(site + caminho)}</loc>${
      quando ? `<lastmod>${new Date(quando).toISOString().slice(0, 10)}</lastmod>` : ""}</url>`;
    res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["/", "/alugar", ...(empresa.vende ? ["/comprar"] : []), "/administracao", "/anuncie", "/privacidade", ...extras].map((c) => url(c)).join("\n")}
${rows.map((r) => url("/imovel/" + encodeURIComponent(r.codigo || r.id), r.atualizado_em)).join("\n")}
</urlset>
`);
  } catch (erro) { proximo(erro); }
});

/** API publica: so o que esta no ar, so campos publicos. */
app.get("/api/imoveis", async (req, res, proximo) => {
  try { res.json({ imoveis: await publicados(req.query.q) }); }
  catch (erro) { proximo(erro); }
});

/**
 * A foto so aparece se o imovel estiver publicado - ou, fora do ar, para quem
 * pode ver aquela captacao: o ADMIN e quem captou (ver podeVerCaptacao). Foto
 * oculta segue a mesma regra da captacao fora do ar.
 */
app.get("/fotos/:id", async (req, res, proximo) => {
  try {
    const { rows } = await pool.query(
      `SELECT f.conteudo, f.tipo, f.corte, f.oculta, i.status, i.criado_por FROM fotos f
         JOIN imoveis i ON i.id = f.imovel_id WHERE f.id = $1`, [String(req.params.id)]);
    const foto = rows[0];
    const publica = Boolean(foto) && foto.status === modelo.NO_AR && !foto.oculta;
    // A que nao e' publica: a pessoa e' relida do banco, e quem foi desativado nao ve mais (auth.quemE).
    if (!foto || (!publica && !podeVerCaptacao(await auth.quemE(req.session && req.session.usuario), foto.criado_por))) {
      return res.status(404).end();
    }
    // No ar: o navegador guarda por 1 dia e o cache do Google (Firebase Hosting)
    // por 30 dias. A foto de um id nunca muda: trocar foto gera id novo, e o
    // corte do rodape muda o endereco (?c=, ver lib/fotos-leves.js).
    res.set("Cache-Control", publica
      ? "public, max-age=86400, s-maxage=2592000" : "private, no-store");
    const largura = fotosLeves.larguraPedida(req.query.l);
    if (largura) {
      try {
        const leve = await fotosLeves.reduzir(String(req.params.id), largura, foto.conteudo, foto.corte);
        res.set("Content-Type", "image/webp");
        return res.send(leve);
      } catch (erro) {
        console.error("foto leve falhou, vai a original:", erro.message);
      }
    }
    if (foto.corte) {
      const inteira = await fotosLeves.cortada(String(req.params.id), foto.conteudo, foto.corte);
      res.set("Content-Type", "image/jpeg");
      return res.send(inteira);
    }
    res.set("Content-Type", foto.tipo);
    res.send(foto.conteudo);
  } catch (erro) { proximo(erro); }
});

/* ------------------------------------------------ login */
app.get("/interna/login", (req, res) => {
  if (req.session.usuario) return res.redirect("/interna");
  res.send(vista.pagina({
    titulo: "Entrar", interna: true,
    corpo: `<section class="entrar">
      <h1>Área interna</h1>
      ${req.query.erro ? `<p class="erro">E-mail ou senha não conferem.</p>` : ""}
      ${req.query.pendente ? `<p class="aviso-pendente">Seu cadastro ainda está aguardando a aprovação de um administrador.</p>` : ""}
      ${req.query.cadastro ? `<p class="ok-msg">Cadastro recebido. Assim que um administrador aprovar, você entra com o seu e-mail e a sua senha.</p>` : ""}
      ${req.query.pedido ? `<p class="ok-msg">Pedido enviado. Um administrador vai gerar uma senha provisória e mandar para você.</p>` : ""}
      <form method="post" action="/interna/login">
        <input type="hidden" name="de" value="${vista.e(req.query.de || "/interna")}">
        <input type="hidden" name="aparelho">
        <label>E-mail<input name="email" type="email" required autocomplete="username"></label>
        <label>Senha<input name="senha" type="password" required autocomplete="current-password"></label>
        <button class="principal">Entrar</button>
      </form>
      <p class="links-login"><a href="/interna/esqueci">Esqueci a senha</a> · <a href="/interna/cadastro">Criar cadastro</a></p>
      </section><script src="${vista.ARQUIVO.aparelho}" defer></script>`,
  }));
});

/* ------------------------------------------------ cadastro e esqueci a senha (sem login) */
function telaDeEntrada(titulo, corpo) {
  return vista.pagina({ titulo, interna: true, corpo: `<section class="entrar">${corpo}
    <p class="links-login"><a href="/interna/login">Voltar para o login</a></p></section>` });
}

app.get("/interna/cadastro", (req, res) => {
  res.send(telaDeEntrada("Criar cadastro", `<h1>Criar cadastro</h1>
    ${req.query.erro ? `<p class="erro">${vista.e(req.query.erro)}</p>` : ""}
    <form method="post" action="/interna/cadastro">
      <label>Nome<input name="nome" required maxlength="120" autocomplete="name"></label>
      <label>E-mail<input name="email" type="email" required maxlength="120" autocomplete="email"></label>
      <label>Senha<input name="senha" type="password" required minlength="10" autocomplete="new-password"></label>
      <label>Repita a senha<input name="repetida" type="password" required minlength="10" autocomplete="new-password"></label>
      <label>Perfil<select name="perfil">
        <option value="CORRETOR">Corretor — capta e publica os seus imóveis</option>
        <option value="ADMIN">Administrador — vê tudo e cuida dos usuários</option></select></label>
      <p class="dica">Senha com pelo menos 10 caracteres. O cadastro passa pela aprovação de um
        administrador da Tripac antes do primeiro acesso.</p>
      <button class="principal">Pedir cadastro</button>
    </form>`));
});

app.post("/interna/cadastro", async (req, res, proximo) => {
  try {
    const volta = (msg) => res.redirect("/interna/cadastro?erro=" + encodeURIComponent(msg));
    if (!cabe(req, "cadastro", 5, 20, 60)) return volta("Muitos pedidos seguidos. Tente mais tarde.");
    const email = modelo.texto(req.body.email, 120).toLowerCase();
    const nome = modelo.texto(req.body.nome, 120);
    const senha = String(req.body.senha || "");
    if (!nome) return volta("Informe o seu nome.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return volta("E-mail inválido.");
    if (senha.length < 10) return volta("A senha precisa de pelo menos 10 caracteres.");
    if (senha !== String(req.body.repetida || "")) return volta("As duas senhas não são iguais.");
    const feito = await auth.pedirCadastro({ nome, email, senha, perfil: req.body.perfil });
    if (feito.motivo === "fila cheia") return volta("Muitos pedidos seguidos. Tente mais tarde.");
    if (!feito.criado) return volta("Já existe cadastro com este e-mail. Se esqueceu a senha, use \"Esqueci a senha\".");
    await registrar(req, "CADASTRO PEDIDO", email, null, { nome, perfil: req.body.perfil === "ADMIN" ? "ADMIN" : "CORRETOR" });
    res.redirect("/interna/login?cadastro=1");
  } catch (erro) { proximo(erro); }
});

/**
 * Esqueci a senha. Sem e-mail configurado no site, o pedido vai para o
 * ADMIN, que gera uma senha provisoria em Usuarios e manda para a pessoa. A
 * resposta e a mesma exista o e-mail ou nao: a tela nao serve para descobrir
 * quem tem conta.
 */
app.get("/interna/esqueci", (req, res) => {
  res.send(telaDeEntrada("Esqueci a senha", `<h1>Esqueci a senha</h1>
    <form method="post" action="/interna/esqueci">
      <label>Seu e-mail<input name="email" type="email" required maxlength="120" autocomplete="email"></label>
      <p class="dica">Um administrador da Tripac recebe o pedido, gera uma senha provisória e manda para você.
        No primeiro acesso, troque em "Minha conta".</p>
      <button class="principal">Pedir nova senha</button>
    </form>`));
});

app.post("/interna/esqueci", async (req, res, proximo) => {
  try {
    const email = modelo.texto(req.body.email, 120).toLowerCase();
    if (cabe(req, "esqueci", 5, 50, 60)) {
      const { rows } = await pool.query("SELECT 1 FROM usuarios WHERE email = $1 AND ativo", [email]);
      if (rows.length) await registrar(req, "PEDIDO DE NOVA SENHA", email);
    }
    res.redirect("/interna/login?pedido=1");
  } catch (erro) { proximo(erro); }
});

app.post("/interna/login", async (req, res, proximo) => {
  try {
    // O aparelho por onde ela ja' entrou tem a conta dele, que um estranho nao gasta (auth.entrar).
    const aparelho = await auth.aparelhoDela(req.body.email, req.body.aparelho);
    if (!aparelho && !cabe(req, "login", 30, 300, 15)) return muitasTentativas(req, res, req.body.email);
    const { usuario, trancado } = await auth.entrar(req.body.email, req.body.senha, aparelho);
    if (trancado) return muitasTentativas(req, res, req.body.email);
    if (!usuario) {
      if (await auth.aguardandoAprovacao(req.body.email, req.body.senha)) {
        return res.redirect("/interna/login?pendente=1");
      }
      await registrarPouco(req, "LOGIN RECUSADO", req.body.email);
      return res.redirect("/interna/login?erro=1");
    }
    req.session.regenerate(async (erro) => {
      if (erro) return proximo(erro);
      req.session.usuario = usuario;
      req.session.gestaoEm = Date.now();
      await registrar(req, "LOGIN", usuario.email, null, { aparelho: auth.resumoDoAparelho(req.body.aparelho) });
      seguirCom(req, res, proximo, req.body.de);
    });
  } catch (erro) { proximo(erro); }
});

/** So' enderecos desta area: um link de fora nao escolhe para onde se vai depois da senha. */
function paraOndeIa(de) {
  const destino = String(de || "");
  return /^\/(interna|gestao)(?=[/?]|$)/.test(destino) ? destino : "/interna";
}

/**
 * Grava a sessao ANTES de mandar seguir. O redirecionamento chegava ao navegador antes de a
 * sessao estar no banco: a tela seguinte nao achava ninguem e pedia a senha outra vez.
 */
function seguirCom(req, res, proximo, de) {
  req.session.save((erro) => (erro ? proximo(erro) : res.redirect(paraOndeIa(de))));
}

async function muitasTentativas(req, res, email) {
  await registrarPouco(req, "LOGIN TRANCADO", email);
  res.status(429).send(telaDeEntrada("Entrar", `<h1>Muitas tentativas</h1>
    <p>Espere 15 minutos e tente de novo, ou entre por um aparelho que você já usou aqui.</p>
    <p>Se esqueceu a senha, use <a href="/interna/esqueci">Esqueci a senha</a>.</p>`));
}

app.get("/interna/sair", (req, res) => {
  req.session.destroy(() => res.redirect("/interna/login"));
});

/* ------------------------------------------------ area interna */
app.use("/interna", auth.exigirLogin);

/* ------------------------------------------------ modulo Tripac Imoveis (lib/gestao.js) */
app.get([gestao.RAIZ, gestao.RAIZ + "/*"], (req, res, proximo) => (gestao.ligado() ? proximo() : proximo("route")),
  auth.exigirLogin, async (req, res, proximo) => {
    try {
      // Para quem nao pode ver, o endereco nao existe.
      if (!gestao.podeVer(req.session.usuario)) return proximo("route");
      // Este endereco pode levar o que se procurou, e o navegador o contaria a' pagina seguinte.
      res.set("Referrer-Policy", "strict-origin");
      // So' estilo e icone nao contam como uso. Olha-se o endereco ja' arrumado: "/static/../p/x" e' tela.
      const alvo = gestao.destino(req.originalUrl);
      if (!alvo || !alvo.pathname.startsWith("/static/")) {
        if (gestao.parado(req.session)) {
          return res.redirect("/interna/confirmar?de=" + encodeURIComponent(gestao.semBusca(req.originalUrl)));
        }
        gestao.anotarUso(req.session);
      }
      if (await gestao.repassar(req, res, enderecoDe(req))) return;
      res.status(503).set("Cache-Control", "no-store, private").send(vista.pagina({
        titulo: "Tripac Imóveis", interna: true, usuario: req.session.usuario,
        corpo: vista.recado("Fora do ar por enquanto",
          "O módulo Tripac Imóveis não respondeu. O site e o resto da área interna continuam normais. Tente de novo em alguns minutos.",
          [req.originalUrl, "Tentar de novo"]),
      }));
    } catch (erro) { proximo(erro); }
  });

/** Uma hora sem usar o modulo, e a senha e' pedida de novo. O resto da area interna segue aberto. */
app.get("/interna/confirmar", (req, res) => {
  res.send(vista.pagina({
    titulo: "Confirme a sua senha", interna: true, usuario: req.session.usuario,
    corpo: `<section class="entrar"><h1>Confirme a sua senha</h1>
      <p>O módulo Tripac Imóveis fecha depois de uma hora sem uso.</p>
      ${req.query.erro ? `<p class="erro">A senha não confere.</p>` : ""}
      <form method="post" action="/interna/confirmar">
        <input type="hidden" name="de" value="${vista.e(req.query.de || gestao.RAIZ)}">
        <input type="hidden" autocomplete="username" value="${vista.e(req.session.usuario.email)}">
        <label>Senha<input name="senha" type="password" required autofocus autocomplete="current-password"></label>
        <button class="principal">Continuar</button>
      </form></section>`,
  }));
});

app.post("/interna/confirmar", async (req, res, proximo) => {
  try {
    const eu = req.session.usuario;
    const { usuario, trancado } = await auth.entrar(eu.email, req.body.senha, "sessao-" + eu.id);
    if (trancado) return muitasTentativas(req, res, eu.email);
    if (!usuario) {
      await registrarPouco(req, "SENHA RECUSADA", eu.email);
      return res.redirect("/interna/confirmar?erro=1&de=" + encodeURIComponent(paraOndeIa(req.body.de)));
    }
    req.session.gestaoEm = Date.now();
    seguirCom(req, res, proximo, req.body.de);
  } catch (erro) { proximo(erro); }
});

/**
 * Quem ve cada captacao (decidido pelo Rone em 22/10/2026): o ADMIN ve e mexe
 * em todas; o CORRETOR, so nas que ele captou (imoveis.criado_por). A regra e
 * do SERVIDOR e esta num lugar so: o porteiro abaixo fica na frente de TODAS
 * as rotas que recebem o id de uma captacao - pagina, leitura, gravacao,
 * fotos, ordem e exclusao de foto -, e a lista e as fotos usam a mesma funcao.
 * Rota nova de captacao debaixo desses dois caminhos ja nasce protegida.
 */
function podeVerCaptacao(usuario, criadoPor) {
  if (!usuario) return false;
  return usuario.perfil === "ADMIN" || (criadoPor !== null && Number(criadoPor) === Number(usuario.id));
}

app.use(["/interna/captacao/:id", "/interna/api/captacao/:id"], async (req, res, proximo) => {
  try {
    if (req.params.id === "nova") return proximo();
    const usuario = req.session.usuario;
    if (usuario.perfil === "ADMIN") return proximo();
    const { rows } = await pool.query("SELECT criado_por FROM imoveis WHERE id = $1", [String(req.params.id)]);
    if (rows.length && podeVerCaptacao(usuario, rows[0].criado_por)) return proximo();
    // 404, e nao 403: para quem nao pode ver, a captacao do outro nao existe.
    if (req.originalUrl.startsWith("/interna/api/")) return res.status(404).json({ erro: "não encontrada" });
    return res.status(404).send("Captação não encontrada.");
  } catch (erro) { proximo(erro); }
});

const ESTADOS_ESCRITOS = { RASCUNHO: "Rascunho", REVISAO: "Em revisão", PUBLICADO: "Publicado", PAUSADO: "Pausado", ARQUIVADO: "Arquivado" };

app.get("/interna", async (req, res, proximo) => {
  try {
    const eu = req.session.usuario;
    const admin = eu.perfil === "ADMIN";
    const estado = modelo.ESTADOS.includes(req.query.estado) ? req.query.estado : "";
    const por = admin && /^\d+$/.test(String(req.query.por || "")) ? Number(req.query.por) : null;
    const condicoes = [], valores = [];
    if (!admin) { valores.push(eu.id); condicoes.push(`i.criado_por = $${valores.length}`); }
    if (por !== null) { valores.push(por); condicoes.push(`i.criado_por = $${valores.length}`); }
    if (estado) { valores.push(estado); condicoes.push(`i.status = $${valores.length}`); }
    const { rows } = await pool.query(
      `SELECT i.*, u.nome AS captador_nome, u.email AS captador_email
         FROM imoveis i LEFT JOIN usuarios u ON u.id = i.criado_por
        ${condicoes.length ? "WHERE " + condicoes.join(" AND ") : ""}
        ORDER BY i.atualizado_em DESC LIMIT 300`, valores);
    const fotos = await fotosDeVarios(rows.map((linha) => linha.id));
    const cartoes = rows.map((linha) => {
      const dela = fotos.get(linha.id);
      const capa = dela.find((f) => f.capa) || dela[0];
      const p = linha.publico || {}, i = linha.interno || {};
      const titulo = p.titulo || [i.logradouro, i.numero].filter(Boolean).join(", ")
        || [p.tipo, p.bairro].filter(Boolean).join(" · ") || "Sem endereço ainda";
      const captador = linha.captador_nome || linha.captador_email || i.captado_por || "sem registro";
      return `<a class="item" href="/interna/captacao/${vista.e(linha.id)}">
        ${capa ? `<img src="${vista.e(fotosLeves.endereco(capa))}" alt="">` : `<span class="semfoto">sem foto</span>`}
        <span class="txt"><strong>${vista.e(titulo)}</strong>
          <span>captado por <b>${vista.e(captador)}</b> · ${vista.e(dela.length)} foto(s) · ${vista.e(new Date(linha.atualizado_em).toLocaleString("pt-BR"))}</span></span>
        <span class="chip ${vista.e(linha.status)}">${vista.e(linha.status)}</span></a>`;
    });
    let filtroPessoa = "", avisoAdmin = "";
    const novos = await contatosNovos(eu);
    const avisoContatos = novos ? `<p class="aviso-admin"><a href="/interna/contatos">${novos === 1 ? "1 contato do site sem resposta" : novos + " contatos do site sem resposta"} — abrir Contatos</a></p>` : "";
    if (admin) {
      const { pendentes, pedidosDeSenha } = await listaDeUsuarios();
      const partes = [
        pendentes.length && (pendentes.length === 1 ? "1 cadastro aguardando aprovação" : pendentes.length + " cadastros aguardando aprovação"),
        pedidosDeSenha.length && (pedidosDeSenha.length === 1 ? "1 pedido de nova senha" : pedidosDeSenha.length + " pedidos de nova senha"),
      ].filter(Boolean);
      if (partes.length) avisoAdmin = `<p class="aviso-admin"><a href="/interna/usuarios">${partes.join(" e ")} — abrir Usuários</a></p>`;
      const { rows: pessoas } = await pool.query(
        `SELECT DISTINCT u.id, COALESCE(NULLIF(u.nome, ''), u.email) AS nome
           FROM usuarios u JOIN imoveis i ON i.criado_por = u.id ORDER BY 2`);
      filtroPessoa = `<label>Captado por<select name="por">
          <option value="">Todos</option>
          ${pessoas.map((u) => `<option value="${u.id}"${por === u.id ? " selected" : ""}>${vista.e(u.nome)}</option>`).join("")}
        </select></label>`;
    }
    res.send(vista.pagina({
      titulo: "Captações", interna: true, usuario: eu,
      corpo: `${gestao.podeVer(eu) ? `<a class="modulo" href="${gestao.RAIZ}"><img src="/marca/icone-180.png" alt="" width="52" height="52">
          <span><strong>Tripac Imóveis</strong><small>Imóveis, contratos, cobranças, repasses e recibos, para consultar de qualquer lugar.</small></span><b>Abrir</b></a>
        ` : ""}${avisoContatos}${avisoAdmin}<div class="acoes-topo"><a class="botao principal" href="/interna/captacao/nova">+ Nova captação</a></div>
        <form class="filtros-internos" method="get" action="/interna">
          <label>Estado<select name="estado">
            <option value="">Todos</option>
            ${modelo.ESTADOS.map((s) => `<option value="${s}"${estado === s ? " selected" : ""}>${ESTADOS_ESCRITOS[s]}</option>`).join("")}
          </select></label>
          ${filtroPessoa}
          <button class="botao claro">Filtrar</button>
        </form>
        <p class="dica">${admin ? "Você vê as captações de todos." : "Você vê as captações que você fez."}
          ${rows.length === 1 ? "1 captação" : rows.length + " captações"}${estado || por !== null ? ' · <a href="/interna">limpar filtros</a>' : ""}</p>
        <section class="lista">${cartoes.join("") || `<p class="vazio">Nenhuma captação aqui.</p>`}</section>`,
    }));
  } catch (erro) { proximo(erro); }
});

app.get("/interna/captacao/nova", async (req, res, proximo) => {
  try {
    const id = modelo.novoId();
    await pool.query(
      `INSERT INTO imoveis (id, codigo, status, publico, interno, historico, criado_por)
       VALUES ($1, $2, 'RASCUNHO', $3, $4, $5, $6)`,
      [id, id.replace("im_", "TR-").toUpperCase().slice(0, 14),
       JSON.stringify(modelo.limparPublico({ finalidade: "ALUGAR", tipo: "APARTAMENTO", uf: "SP" })),
       JSON.stringify(modelo.limparInterno({ captado_por: req.session.usuario.nome })),
       JSON.stringify([{ quando: new Date().toISOString(), quem: req.session.usuario.nome, o_que: "captação criada" }]),
       req.session.usuario.id]);
    res.redirect("/interna/captacao/" + id);
  } catch (erro) { proximo(erro); }
});

app.get("/interna/captacao/:id", async (req, res, proximo) => {
  try {
    const { rows } = await pool.query("SELECT * FROM imoveis WHERE id = $1", [String(req.params.id)]);
    if (!rows.length) return res.status(404).send("Captação não encontrada.");
    res.send(vista.pagina({
      titulo: "Captação", interna: true, usuario: req.session.usuario,
      corpo: `<div id="captacao" data-id="${vista.e(rows[0].id)}"></div><script src="${vista.ARQUIVO.captacao}" defer></script>`,
    }));
  } catch (erro) { proximo(erro); }
});

/* ------------------------------------------------ API da area interna */
app.get("/interna/api/captacao/:id", async (req, res, proximo) => {
  try {
    const { rows } = await pool.query("SELECT * FROM imoveis WHERE id = $1", [String(req.params.id)]);
    if (!rows.length) return res.status(404).json({ erro: "não encontrada" });
    const linha = rows[0];
    res.json({
      id: linha.id, codigo: linha.codigo, status: linha.status,
      publico: linha.publico, interno: linha.interno, historico: linha.historico,
      atualizado_em: linha.atualizado_em,
      fotos: (await fotosDe(linha.id)).map((f) => ({ id: f.id, capa: f.capa, corte: f.corte, oculta: f.oculta, url: fotosLeves.endereco(f) })),
    });
  } catch (erro) { proximo(erro); }
});

app.put("/interna/api/captacao/:id", async (req, res, proximo) => {
  try {
    const id = String(req.params.id);
    const { rows } = await pool.query("SELECT historico, status, publico FROM imoveis WHERE id = $1", [id]);
    if (!rows.length) return res.status(404).json({ erro: "não encontrada" });
    const status = modelo.limparEstado(req.body.status, rows[0].status);
    const historico = Array.isArray(rows[0].historico) ? rows[0].historico.slice(-60) : [];
    if (status !== rows[0].status) {
      historico.push({ quando: new Date().toISOString(), quem: req.session.usuario.nome,
                       o_que: "estado: " + rows[0].status + " → " + status });
    }
    const publicoNovo = modelo.limparPublico(req.body.publico);
    await pool.query(
      `UPDATE imoveis SET publico = $2, interno = $3, status = $4, historico = $5,
              atualizado_em = now() WHERE id = $1`,
      [id, JSON.stringify(publicoNovo),
       JSON.stringify(modelo.limparInterno(req.body.interno)), status, JSON.stringify(historico)]);

    // So o que muda o dinheiro ou a visibilidade vira linha de auditoria: um
    // registro por tecla digitada seria ruido, e ruido ninguem le.
    if (status !== rows[0].status) {
      await registrar(req, "ESTADO", id, { status: rows[0].status }, { status });
    }
    const antes = rows[0].publico || {};
    for (const campo of ["valor_aluguel", "valor_venda", "condominio", "iptu"]) {
      if (String(antes[campo] || "") !== String(publicoNovo[campo] || "")) {
        await registrar(req, "PRECO", id, { [campo]: antes[campo] }, { [campo]: publicoNovo[campo] });
      }
    }
    res.json({ ok: true, salvo_em: new Date().toISOString(), status });
  } catch (erro) { proximo(erro); }
});

app.post("/interna/api/captacao/:id/fotos", enviarFoto.array("foto", 12), async (req, res, proximo) => {
  try {
    const id = String(req.params.id);
    const { rows } = await pool.query("SELECT id FROM imoveis WHERE id = $1", [id]);
    if (!rows.length) return res.status(404).json({ erro: "não encontrada" });
    const { rows: contagem } = await pool.query(
      "SELECT COUNT(*)::int AS quantas FROM fotos WHERE imovel_id = $1", [id]);
    let ordem = contagem[0].quantas;
    const criadas = [];
    for (const arquivo of req.files || []) {
      if (!pareceImagem(arquivo.buffer, arquivo.mimetype)) continue;
      const fotoId = "ft_" + crypto.randomBytes(10).toString("hex");
      await pool.query(
        `INSERT INTO fotos (id, imovel_id, ordem, capa, tipo, bytes, conteudo)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [fotoId, id, ordem, ordem === 0, arquivo.mimetype, arquivo.size, arquivo.buffer]);
      criadas.push({ id: fotoId, capa: ordem === 0, url: "/fotos/" + fotoId });
      ordem += 1;
    }
    await pool.query("UPDATE imoveis SET atualizado_em = now() WHERE id = $1", [id]);
    if (!criadas.length) return res.status(400).json({ erro: "nenhuma imagem válida" });
    res.json({ fotos: criadas });
  } catch (erro) { proximo(erro); }
});

app.post("/interna/api/captacao/:id/fotos/ordem", async (req, res, proximo) => {
  try {
    const id = String(req.params.id);
    const ordem = Array.isArray(req.body.ordem) ? req.body.ordem.slice(0, 60) : [];
    const capa = modelo.texto(req.body.capa, 60);
    for (let i = 0; i < ordem.length; i += 1) {
      await pool.query("UPDATE fotos SET ordem = $3, capa = ($1 = $4) WHERE id = $1 AND imovel_id = $2",
        [String(ordem[i]), id, i, capa]);
    }
    res.json({ ok: true });
  } catch (erro) { proximo(erro); }
});

/** Esconde (ou devolve) o rodape com a data carimbada, nas fotos pedidas. */
app.post("/interna/api/captacao/:id/fotos/corte", async (req, res, proximo) => {
  try {
    const id = String(req.params.id);
    const ids = (Array.isArray(req.body.fotos) ? req.body.fotos.slice(0, 60) : []).map(String);
    const corte = req.body.cortar ? fotosLeves.CORTE_DA_DATA : 0;
    const { rows } = await pool.query(
      "UPDATE fotos SET corte = $3 WHERE imovel_id = $1 AND id = ANY($2) RETURNING id, corte", [id, ids, corte]);
    await registrar(req, "CORTE DA FOTO", id, null, { fotos: rows.length, corte });
    res.json({ fotos: rows.map((f) => ({ id: f.id, corte: f.corte, url: fotosLeves.endereco(f) })) });
  } catch (erro) { proximo(erro); }
});

/** Tira do site (ou devolve) as fotos pedidas, sem apagar do banco. */
app.post("/interna/api/captacao/:id/fotos/ocultar", async (req, res, proximo) => {
  try {
    const id = String(req.params.id);
    const ids = (Array.isArray(req.body.fotos) ? req.body.fotos.slice(0, 60) : []).map(String);
    const oculta = req.body.ocultar === true;
    const { rows } = await pool.query(
      "UPDATE fotos SET oculta = $3 WHERE imovel_id = $1 AND id = ANY($2) RETURNING id, oculta", [id, ids, oculta]);
    await registrar(req, oculta ? "FOTO FORA DO SITE" : "FOTO DE VOLTA AO SITE", id, null, { fotos: rows.map((f) => f.id) });
    res.json({ fotos: rows });
  } catch (erro) { proximo(erro); }
});

app.delete("/interna/api/captacao/:id/fotos/:foto", async (req, res, proximo) => {
  try {
    await pool.query("DELETE FROM fotos WHERE id = $1 AND imovel_id = $2",
      [String(req.params.foto), String(req.params.id)]);
    await registrar(req, "FOTO EXCLUIDA", String(req.params.id),
                    { foto: String(req.params.foto) }, null);
    const restantes = await fotosDe(String(req.params.id));
    if (restantes.length && !restantes.some((f) => f.capa)) {
      await pool.query("UPDATE fotos SET capa = TRUE WHERE id = $1", [restantes[0].id]);
    }
    res.json({ ok: true });
  } catch (erro) { proximo(erro); }
});

app.get("/interna/senha", (req, res) => {
  res.send(vista.pagina({
    titulo: "Minha conta", interna: true, usuario: req.session.usuario,
    corpo: `<section class="entrar">
      <h1>Minha conta</h1>
      <p>${vista.e(req.session.usuario.nome || "")} · ${vista.e(req.session.usuario.email)} ·
        ${req.session.usuario.perfil === "ADMIN" ? "Administrador" : "Corretor"}</p>
      <h2>Trocar a senha</h2>
      ${req.query.erro ? `<p class="erro">${vista.e(req.query.erro)}</p>` : ""}
      ${req.query.ok ? `<p class="ok-msg">Senha trocada. Ela já vale no próximo login.</p>` : ""}
      <form method="post" action="/interna/senha">
        <label>Senha atual<input type="password" name="atual" required
          autocomplete="current-password"></label>
        <label>Senha nova<input type="password" name="nova" required minlength="10"
          autocomplete="new-password"></label>
        <label>Repita a senha nova<input type="password" name="repetida" required
          minlength="10" autocomplete="new-password"></label>
        <p class="dica">Pelo menos 10 caracteres. Depois de trocar aqui, apague a
          variável ADMIN_SENHA do painel do Render: ela não é mais usada.</p>
        <button class="principal">Trocar a senha</button>
      </form></section>`,
  }));
});

app.post("/interna/senha", async (req, res, proximo) => {
  try {
    const usuario = req.session.usuario;
    const nova = String(req.body.nova || "");
    if (nova.length < 10) {
      return res.redirect("/interna/senha?erro=" + encodeURIComponent("A senha nova precisa de pelo menos 10 caracteres."));
    }
    if (nova !== String(req.body.repetida || "")) {
      return res.redirect("/interna/senha?erro=" + encodeURIComponent("As duas senhas novas não são iguais."));
    }
    const { usuario: conferido, trancado } = await auth.entrar(usuario.email, req.body.atual, "sessao-" + usuario.id);
    if (trancado) return muitasTentativas(req, res, usuario.email);
    if (!conferido) {
      await registrarPouco(req, "SENHA RECUSADA", usuario.email);
      return res.redirect("/interna/senha?erro=" + encodeURIComponent("A senha atual não confere."));
    }
    await pool.query("UPDATE usuarios SET senha_hash = $2 WHERE id = $1",
                     [usuario.id, await auth.gerarHash(nova)]);
    // A senha nova derruba as outras sessoes desta pessoa (auth.quemE), e esta continua.
    req.session.usuario = await auth.quemE({ id: usuario.id });
    await registrar(req, "SENHA TROCADA", usuario.email);
    res.redirect("/interna/senha?ok=1");
  } catch (erro) { proximo(erro); }
});

/* ------------------------------------------------ usuarios (so ADMIN) */
/**
 * Quem entra na area interna. So ADMIN mexe aqui, e a regra e do SERVIDOR
 * (exigirPerfil), nao do botao: esconder o link nao e permissao.
 *
 * A senha de quem entra pela primeira vez e PROVISORIA, gerada aqui e mostrada
 * UMA vez na tela, para ser passada a pessoa; ela troca em "Senha" no primeiro
 * acesso. Ninguem escolhe a senha do outro, e a senha nunca fica guardada
 * legivel - nem na sessao depois de mostrada.
 */
const soAdmin = auth.exigirPerfil("ADMIN");

/** So' com o modulo ligado: quem ve o Tripac Imoveis, escolhido pessoa por pessoa. */
const VE_A_GESTAO = [["", "não vê"], ["TUDO", "vê tudo"], ["SEM_CONTATO", "vê, sem CPF, telefone e e-mail"]];
function quemVeAGestao(u) {
  if (!gestao.ligado() || !u.ativo) return "";
  return `
        <form method="post" action="/interna/usuarios/${u.id}/gestao" class="em-linha quem-ve">
          <label>Módulo Tripac Imóveis<select name="gestao">${VE_A_GESTAO.map(([v, t]) =>
            `<option value="${v}"${u.gestao === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
          <button class="botao claro">Salvar</button></form>`;
}

function paginaUsuarios(req, dados, recado) {
  const { usuarios, pendentes, pedidosDeSenha } = dados;
  const eu = req.session.usuario;
  const mostrar = req.session.senhaParaMostrar;
  delete req.session.senhaParaMostrar;
  const perfilPedido = (u) => String(u.perfil).slice(auth.PENDENTE.length) === "ADMIN" ? "Administrador" : "Corretor";
  return vista.pagina({
    titulo: "Usuários", interna: true, usuario: eu,
    corpo: `<h1 class="titulo-secao">Quem entra na área interna</h1>
      ${recado ? `<p class="erro">${vista.e(recado)}</p>` : ""}
      ${mostrar ? `<section class="faixa senha-provisoria">
        <h2>Senha provisória de ${vista.e(mostrar.nome || mostrar.email)}</h2>
        <p>E-mail: <strong>${vista.e(mostrar.email)}</strong><br>
           Senha: <strong class="senha-mostrada">${vista.e(mostrar.senha)}</strong></p>
        <p class="dica">Ela aparece só agora. Passe para a pessoa (WhatsApp ou pessoalmente) e peça para
          trocar em <em>Minha conta</em> no primeiro acesso. Se fechar sem anotar, gere outra.</p></section>` : ""}
      ${pendentes.length ? `<h2 class="subtitulo-interno">Aguardando aprovação</h2>
      <section class="lista">${pendentes.map((u) => `<div class="item pendente">
        <span class="txt"><strong>${vista.e(u.nome || u.email)}</strong>
          <span>${vista.e(u.email)} · pediu: <b>${perfilPedido(u)}</b> · em ${vista.e(new Date(u.criado_em).toLocaleString("pt-BR"))}</span></span>
        <form method="post" action="/interna/usuarios/${u.id}/aprovar" class="em-linha"><input type="hidden" name="perfil" value="CORRETOR">
          <button class="botao claro">Aprovar como corretor</button></form>
        <form method="post" action="/interna/usuarios/${u.id}/aprovar" class="em-linha"><input type="hidden" name="perfil" value="ADMIN">
          <button class="botao claro">Aprovar como administrador</button></form>
        <form method="post" action="/interna/usuarios/${u.id}/recusar" class="em-linha">
          <button class="botao claro">Recusar</button></form>
      </div>`).join("")}</section>` : ""}
      ${pedidosDeSenha.length ? `<h2 class="subtitulo-interno">Pedidos de nova senha</h2>
      <section class="lista">${pedidosDeSenha.map((u) => `<div class="item pendente">
        <span class="txt"><strong>${vista.e(u.nome || u.email)}</strong>
          <span>${vista.e(u.email)} · pediu em ${vista.e(new Date(u.quando).toLocaleString("pt-BR"))}</span></span>
        <form method="post" action="/interna/usuarios/${u.id}/senha" class="em-linha">
          <button class="botao claro">Gerar senha provisória</button></form>
      </div>`).join("")}</section>` : ""}
      <h2 class="subtitulo-interno">Usuários</h2>
      ${gestao.ligado() ? `<p class="dica">O módulo Tripac Imóveis só aparece para quem for liberado aqui. Todo administrador
        pode mudar essa escolha, inclusive a própria, e a mudança fica no registro.</p>` : ""}
      <section class="lista">${usuarios.map((u) => `<div class="item">
        <span class="txt"><strong>${vista.e(u.nome || u.email)}${u.id === eu.id ? " (você)" : ""}</strong>
          <span>${vista.e(u.email)} · ${u.perfil === "ADMIN" ? "Administrador" : "Corretor"} · desde ${vista.e(new Date(u.criado_em).toLocaleDateString("pt-BR"))}</span></span>
        <span class="chip ${u.ativo ? "PUBLICADO" : "ARQUIVADO"}">${u.ativo ? "ATIVO" : "DESATIVADO"}</span>${quemVeAGestao(u)}
        ${u.id === eu.id ? "" : `<form method="post" action="/interna/usuarios/${u.id}/senha" class="em-linha">
            <button class="botao claro">Nova senha provisória</button></form>
          <form method="post" action="/interna/usuarios/${u.id}/ativo" class="em-linha">
            <button class="botao claro">${u.ativo ? "Desativar" : "Reativar"}</button></form>${u.ativo ? "" : `
          <form method="post" action="/interna/usuarios/${u.id}/excluir" class="em-linha">
            <button class="botao claro">Excluir da lista</button></form>`}`}
      </div>`).join("")}</section>
      <section class="entrar">
        <h2>Novo usuário</h2>
        <form method="post" action="/interna/usuarios">
          <label>Nome<input name="nome" required maxlength="120" placeholder="Ex.: Dr. Allan"></label>
          <label>E-mail (é o login)<input name="email" type="email" required maxlength="120"></label>
          <label>Perfil<select name="perfil">
            <option value="ADMIN">Administrador — vê e muda tudo, inclusive usuários</option>
            <option value="CORRETOR">Corretor — capta e publica os seus imóveis</option></select></label>
          <p class="dica">A senha provisória é gerada na hora e aparece uma vez, nesta tela.
            A pessoa também pode se cadastrar sozinha em "Criar cadastro", na tela de login.</p>
          <button class="principal">Criar e gerar a senha</button>
        </form></section>`,
  });
}

/**
 * Os tres grupos da tela. Pedido de nova senha conta enquanto nenhuma senha
 * nova foi feita para a pessoa DEPOIS dele (provisoria, troca ou painel).
 */
async function listaDeUsuarios() {
  const { rows } = await pool.query(
    "SELECT id, email, nome, perfil, ativo, criado_em, gestao FROM usuarios WHERE perfil NOT IN ('RECUSADO', 'EXCLUIDO') ORDER BY ativo DESC, nome, email");
  const { rows: pedidos } = await pool.query(
    `SELECT u.id, u.email, u.nome, MAX(a.quando) AS quando
       FROM auditoria a JOIN usuarios u ON u.email = a.objeto AND u.ativo
      WHERE a.acao = 'PEDIDO DE NOVA SENHA'
        AND NOT EXISTS (SELECT 1 FROM auditoria b WHERE b.objeto = a.objeto AND b.quando > a.quando
              AND b.acao IN ('SENHA PROVISORIA', 'SENHA TROCADA', 'SENHA REDEFINIDA PELO PAINEL'))
      GROUP BY u.id, u.email, u.nome ORDER BY quando`);
  return {
    pendentes: rows.filter((u) => String(u.perfil).startsWith(auth.PENDENTE)),
    usuarios: rows.filter((u) => !String(u.perfil).startsWith(auth.PENDENTE)),
    pedidosDeSenha: pedidos,
  };
}

app.post("/interna/usuarios/:id/aprovar", soAdmin, async (req, res, proximo) => {
  try {
    const perfil = req.body.perfil === "ADMIN" ? "ADMIN" : "CORRETOR";
    const { rows } = await pool.query(
      "UPDATE usuarios SET perfil = $2, ativo = TRUE WHERE id = $1 AND perfil LIKE 'PENDENTE:%' RETURNING email",
      [parseInt(req.params.id, 10), perfil]);
    if (rows.length) await registrar(req, "CADASTRO APROVADO", rows[0].email, null, { perfil });
    res.redirect("/interna/usuarios");
  } catch (erro) { proximo(erro); }
});

app.post("/interna/usuarios/:id/recusar", soAdmin, async (req, res, proximo) => {
  try {
    // Nao apaga: fica RECUSADO e sem acesso, e o registro diz quem recusou.
    const { rows } = await pool.query(
      "UPDATE usuarios SET perfil = 'RECUSADO', ativo = FALSE WHERE id = $1 AND perfil LIKE 'PENDENTE:%' RETURNING email",
      [parseInt(req.params.id, 10)]);
    if (rows.length) await registrar(req, "CADASTRO RECUSADO", rows[0].email);
    res.redirect("/interna/usuarios");
  } catch (erro) { proximo(erro); }
});

app.get("/interna/usuarios", soAdmin, async (req, res, proximo) => {
  try { res.send(paginaUsuarios(req, await listaDeUsuarios(), req.query.erro)); }
  catch (erro) { proximo(erro); }
});

app.post("/interna/usuarios", soAdmin, async (req, res, proximo) => {
  try {
    const email = modelo.texto(req.body.email, 120).toLowerCase();
    const nome = modelo.texto(req.body.nome, 120);
    const perfil = auth.PERFIS.includes(req.body.perfil) ? req.body.perfil : "CORRETOR";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.redirect("/interna/usuarios?erro=" + encodeURIComponent("E-mail inválido."));
    }
    const { rows: existe } = await pool.query("SELECT 1 FROM usuarios WHERE email = $1", [email]);
    if (existe.length) {
      return res.redirect("/interna/usuarios?erro=" + encodeURIComponent(
        "Já existe usuário com este e-mail. Use 'Nova senha provisória' na linha dele."));
    }
    const senha = auth.senhaProvisoria();
    await pool.query("INSERT INTO usuarios (email, nome, senha_hash, perfil) VALUES ($1, $2, $3, $4)",
      [email, nome, await auth.gerarHash(senha), perfil]);
    await registrar(req, "USUARIO CRIADO", email, null, { nome, perfil });
    req.session.senhaParaMostrar = { email, nome, senha };
    res.redirect("/interna/usuarios");
  } catch (erro) { proximo(erro); }
});

app.post("/interna/usuarios/:id/senha", soAdmin, async (req, res, proximo) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (id === req.session.usuario.id) return res.redirect("/interna/senha");
    const senha = auth.senhaProvisoria();
    const { rows } = await pool.query(
      "UPDATE usuarios SET senha_hash = $2 WHERE id = $1 AND perfil IN ('ADMIN', 'CORRETOR') RETURNING email, nome", [id, await auth.gerarHash(senha)]);
    if (!rows.length) return res.redirect("/interna/usuarios?erro=" + encodeURIComponent("Usuário não encontrado."));
    await registrar(req, "SENHA PROVISORIA", rows[0].email);
    req.session.senhaParaMostrar = { email: rows[0].email, nome: rows[0].nome, senha };
    res.redirect("/interna/usuarios");
  } catch (erro) { proximo(erro); }
});

app.post("/interna/usuarios/:id/gestao", soAdmin, async (req, res, proximo) => {
  try {
    const nova = String(req.body.gestao || "");
    if (!gestao.ligado() || !auth.GESTAO.includes(nova)) return res.redirect("/interna/usuarios");
    const { rows } = await pool.query(
      `UPDATE usuarios u SET gestao = $2 FROM (SELECT id, gestao FROM usuarios WHERE id = $1) antes
        WHERE u.id = antes.id AND u.ativo AND u.perfil IN ('ADMIN', 'CORRETOR') RETURNING u.email, antes.gestao AS era`,
      [parseInt(req.params.id, 10) || 0, nova]);
    if (!rows.length) return res.redirect("/interna/usuarios?erro=" + encodeURIComponent("Usuário não encontrado."));
    if (rows[0].era !== nova) {
      await registrar(req, "ACESSO AO TRIPAC IMOVEIS", rows[0].email, { gestao: rows[0].era }, { gestao: nova });
    }
    res.redirect("/interna/usuarios");
  } catch (erro) { proximo(erro); }
});

app.post("/interna/usuarios/:id/ativo", soAdmin, async (req, res, proximo) => {
  try {
    const id = parseInt(req.params.id, 10);
    // Desativar a si mesmo trancaria a porta por dentro.
    if (id === req.session.usuario.id) {
      return res.redirect("/interna/usuarios?erro=" + encodeURIComponent("Você não pode desativar a si mesmo."));
    }
    const { rows } = await pool.query(
      "UPDATE usuarios SET ativo = NOT ativo WHERE id = $1 AND perfil IN ('ADMIN', 'CORRETOR') RETURNING email, ativo", [id]);
    if (!rows.length) return res.redirect("/interna/usuarios?erro=" + encodeURIComponent("Usuário não encontrado."));
    await registrar(req, rows[0].ativo ? "USUARIO REATIVADO" : "USUARIO DESATIVADO", rows[0].email);
    res.redirect("/interna/usuarios");
  } catch (erro) { proximo(erro); }
});

/**
 * Tirar da lista um usuario JA DESATIVADO (02/12/2026). Nao apaga a linha (a
 * auditoria e as captacoes apontam para ela): marca como EXCLUIDO e troca o
 * e-mail por um que nao existe, para o login antigo nunca mais servir e o
 * e-mail ficar livre. Foi feito para o cadastro que nasceu com o endereco do
 * banco no lugar do e-mail. O registro guarda so o numero, nunca o e-mail velho.
 */
app.post("/interna/usuarios/:id/excluir", soAdmin, async (req, res, proximo) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (id === req.session.usuario.id) return res.redirect("/interna/usuarios");
    const { rows } = await pool.query(
      `UPDATE usuarios u SET perfil = 'EXCLUIDO', email = 'excluido-' || u.id || '@tripac.invalid'
         FROM (SELECT id, email FROM usuarios WHERE id = $1) velho
        WHERE u.id = velho.id AND NOT u.ativo AND u.perfil IN ('ADMIN', 'CORRETOR') RETURNING velho.email`, [id]);
    if (!rows.length) return res.redirect("/interna/usuarios?erro=" + encodeURIComponent("Só dá para excluir quem já está desativado."));
    // E-mail que era um endereco com senha (tinha "://"): sai tambem do registro.
    if (rows[0].email.includes("://")) {
      await pool.query("UPDATE auditoria SET objeto = $2 WHERE objeto = $1",
        [rows[0].email, "usuario " + id + " (e-mail invalido removido)"]);
    }
    await registrar(req, "USUARIO EXCLUIDO", "usuario " + id);
    res.redirect("/interna/usuarios");
  } catch (erro) { proximo(erro); }
});

/* ------------------------------------------------ visitas (so ADMIN) */
app.get("/interna/visitas", soAdmin, async (req, res, proximo) => {
  try {
    const r = await visitas.resumo(pool, parseInt(req.query.dias, 10) || 30);
    res.send(vista.pagina({ titulo: "Visitas", interna: true, usuario: req.session.usuario, corpo: vista.paginaVisitas(r) }));
  } catch (erro) { proximo(erro); }
});

/**
 * Contatos do site com acompanhamento (02/12/2026): cada contato tem situacao,
 * quem atendeu e uma anotacao, para nenhum interessado ficar sem resposta.
 * Visibilidade como antes: pedido de VISITA so do imovel de quem captou (ou
 * ADMIN); anuncio e administracao sao oportunidade de captacao, todos veem.
 */
const SITUACOES = [
  ["NOVO", "Novo, sem resposta"], ["EM_ATENDIMENTO", "Em atendimento"], ["VISITA_MARCADA", "Visita marcada"],
  ["FECHADO", "Fechado"], ["SEM_INTERESSE", "Sem interesse / sem retorno"],
];
const SITUACAO_ESCRITA = Object.fromEntries(SITUACOES);
const TIPO_DE_CONTATO = { VISITA: "Pedido de visita", ANUNCIE: "Quer anunciar", ADMINISTRACAO: "Quer administração" };

function filtroDeContatos(eu) {
  return eu.perfil === "ADMIN" ? { onde: "TRUE", valores: [] }
    : { onde: "(c.tipo <> 'VISITA' OR i.criado_por = $1)", valores: [eu.id] };
}

async function contatosNovos(eu) {
  const f = filtroDeContatos(eu);
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM contatos c LEFT JOIN imoveis i ON i.id = c.imovel_id
      WHERE c.situacao = 'NOVO' AND ${f.onde}`, f.valores);
  return rows[0].n;
}

app.get("/interna/contatos", async (req, res, proximo) => {
  try {
    const eu = req.session.usuario;
    const f = filtroDeContatos(eu);
    const situacao = SITUACAO_ESCRITA[req.query.situacao] ? req.query.situacao : "";
    const valores = [...f.valores];
    let onde = f.onde;
    if (situacao) { valores.push(situacao); onde += ` AND c.situacao = $${valores.length}`; }
    else if (req.query.todos !== "1") onde += " AND c.situacao NOT IN ('FECHADO', 'SEM_INTERESSE')";
    const { rows } = await pool.query(
      `SELECT c.*, i.codigo AS imovel_codigo FROM contatos c LEFT JOIN imoveis i ON i.id = c.imovel_id
        WHERE ${onde} ORDER BY (c.situacao = 'NOVO') DESC, c.criado_em DESC LIMIT 300`, valores);
    const quando = (d) => new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
    const zap = (tel) => { const d = String(tel || "").replace(/\D/g, ""); return d.length >= 10 ? "https://wa.me/" + (d.length <= 11 ? "55" + d : d) : ""; };
    const cartao = (c) => {
      const detalhes = Object.entries(c.detalhes || {}).map(([k, v]) => `${vista.e(k)}: ${vista.e(v)}`).join(" · ");
      const link = zap(c.telefone);
      return `<div class="item contato contato-${vista.e(String(c.situacao).toLowerCase())}">
        <span class="txt"><strong>${vista.e(c.nome || "Sem nome")} · ${link ? `<a href="${vista.e(link)}" target="_blank" rel="noopener">${vista.e(c.telefone)}</a>` : vista.e(c.telefone)}</strong>
          <span><b>${vista.e(TIPO_DE_CONTATO[c.tipo] || c.tipo)}</b>${c.imovel_codigo ? ` · imóvel <a href="/imovel/${vista.e(encodeURIComponent(c.imovel_codigo))}" target="_blank" rel="noopener">${vista.e(c.imovel_codigo)}</a>` : ""}
            · chegou em ${vista.e(quando(c.criado_em))}${c.email ? " · " + vista.e(c.email) : ""}</span>
          ${detalhes ? `<span>${detalhes}</span>` : ""}
          ${c.mensagem ? `<span class="mensagem">${vista.e(c.mensagem)}</span>` : ""}
          ${c.responsavel ? `<span class="dica">Atendido por ${vista.e(c.responsavel)}${c.atualizado_em ? " · " + vista.e(quando(c.atualizado_em)) : ""}</span>` : ""}</span>
        <form method="post" action="/interna/contatos/${c.id}" class="acompanhar">
          <label>Situação<select name="situacao">${SITUACOES.map(([v, t]) =>
            `<option value="${v}"${c.situacao === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
          <label>Anotação<input name="anotacao" maxlength="500" value="${vista.e(c.anotacao || "")}" placeholder="Ex.: visita sábado 10h"></label>
          <button class="botao claro">Salvar</button>
        </form></div>`;
    };
    const filtro = (v, t) => `<a href="/interna/contatos${v ? "?" + v : ""}"${(v === "" && !situacao && req.query.todos !== "1") || v === "situacao=" + situacao || (v === "todos=1" && req.query.todos === "1" && !situacao) ? ' aria-current="page"' : ""}>${t}</a>`;
    res.send(vista.pagina({
      titulo: "Contatos do site", interna: true, usuario: eu,
      corpo: `<h1 class="titulo-secao">Contatos do site</h1>
        <nav class="periodos" aria-label="Situação">${filtro("", "Em aberto")}${SITUACOES.map(([v, t]) => filtro("situacao=" + v, t.split(",")[0])).join("")}${filtro("todos=1", "Todos")}</nav>
        <p class="dica">${eu.perfil === "ADMIN" ? "Você vê todos os contatos." :
          "Você vê os pedidos de visita dos seus imóveis e todos os pedidos de anúncio e de administração."}
          Ao salvar, o contato fica marcado como atendido por você.</p>
        <section class="lista">${rows.map(cartao).join("") || `<p class="vazio">Nenhum contato aqui.</p>`}</section>`,
    }));
  } catch (erro) { proximo(erro); }
});

app.post("/interna/contatos/:id", async (req, res, proximo) => {
  try {
    const eu = req.session.usuario;
    const id = parseInt(req.params.id, 10);
    const situacao = SITUACAO_ESCRITA[req.body.situacao] ? req.body.situacao : null;
    if (!id || !situacao) return res.redirect("/interna/contatos");
    const f = filtroDeContatos(eu);
    const valores = [...f.valores, id, situacao, modelo.texto(req.body.anotacao, 500), eu.nome || eu.email];
    const n = f.valores.length;
    const { rows } = await pool.query(
      `WITH antes AS (SELECT c.id, c.situacao, c.anotacao FROM contatos c LEFT JOIN imoveis i ON i.id = c.imovel_id
                       WHERE c.id = $${n + 1} AND ${f.onde})
       UPDATE contatos c SET situacao = $${n + 2}, anotacao = $${n + 3}, responsavel = $${n + 4}, atualizado_em = now()
         FROM antes WHERE c.id = antes.id RETURNING antes.situacao AS antes_situacao, antes.anotacao AS antes_anotacao`, valores);
    if (rows.length && (rows[0].antes_situacao !== situacao || rows[0].antes_anotacao !== modelo.texto(req.body.anotacao, 500))) {
      await registrar(req, "CONTATO", "contato " + id,
        { situacao: rows[0].antes_situacao }, { situacao, anotacao: modelo.texto(req.body.anotacao, 500) });
    }
    res.redirect("/interna/contatos" + (req.get("referer") && /situacao=|todos=/.test(req.get("referer"))
      ? "?" + new URL(req.get("referer")).searchParams.toString() : ""));
  } catch (erro) { proximo(erro); }
});

/* ------------------------------------------------ erros e subida */
app.use((req, res) => res.status(404).send(vista.pagina({
  titulo: "Página não encontrada", interna: req.path.startsWith("/interna"),
  corpo: vista.recado("Página não encontrada", "O endereço pode ter mudado.", ["/", "Voltar ao início"]),
})));

app.use((erro, req, res, proximo) => {
  console.error("erro:", erro && erro.message);
  const codigo = erro && erro.message === "tipo de imagem nao aceito" ? 400 : 500;
  if (req.path.startsWith("/interna/api/") || req.path.startsWith("/api/")) {
    return res.status(codigo).json({ erro: codigo === 400 ? erro.message : "falha no servidor" });
  }
  res.status(codigo).send(vista.pagina({
    titulo: "Erro", interna: req.path.startsWith("/interna"),
    corpo: vista.recado("Algo deu errado", "Tente de novo. Se continuar, avise a Tripac.", ["/", "Voltar ao início"]),
  }));
});

const porta = process.env.PORT || 3000;
preparar()
  .then(async () => {
    // Antes da semente: o administrador que vier na copia e o de verdade.
    const copia = await copiarDoRender();
    if (copia) console.log(copia.copiado
      ? "BANCO COPIADO do Render para o banco novo: " + JSON.stringify(copia.contagens) + " - pode apagar COPIAR_DO_RENDER"
      : "COPIAR_DO_RENDER: " + copia.motivo);
    const semeado = await auth.semearAdministrador();
    if (semeado.criado) console.log("administrador criado a partir de ADMIN_EMAIL");
    if (semeado.redefinido) console.log("senha do administrador REDEFINIDA pelo painel - apague ADMIN_REDEFINIR e ADMIN_SENHA");
    else if (process.env.ADMIN_REDEFINIR) console.log("ADMIN_REDEFINIR: " + (semeado.motivo || "nada feito"));
    app.listen(porta, () => console.log("no ar na porta " + porta));
  })
  .catch((erro) => { console.error("nao subiu:", erro.message); process.exit(1); });
