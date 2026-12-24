"use strict";
/**
 * Login da area interna.
 *
 * Senha guardada como scrypt (nucleo do Node, sem dependencia compilada), com
 * sal por usuario. O ADMIN inicial nasce das variaveis de ambiente ADMIN_EMAIL
 * e ADMIN_SENHA na primeira subida - nenhuma senha vive no repositorio, e a
 * variavel so e lida uma vez, para criar o usuario.
 *
 * A coluna 'perfil' ja existe com ADMIN; CORRETOR e os outros entram depois sem
 * mexer no login: e so a checagem de permissao que cresce.
 */
const crypto = require("crypto");
const util = require("util");
const { pool } = require("./db");
const gestao = require("./gestao");

const PERFIS = ["ADMIN", "CORRETOR"];
// O que cada um ve no modulo Tripac Imoveis (coluna usuarios.gestao).
const GESTAO = ["", "TUDO", "SEM_CONTATO"];

/* Conferir uma senha leva uns 50 ms de processador. Fora do fio principal, senao cada tentativa
   parava o site inteiro por esse tempo; e duas por vez, porque sai da mesma fila em que o Node le
   os arquivos do site: uma enxurrada de tentativas deixava as paginas publicas lentas. `deFora` e'
   de quem nunca entrou por ali: espera por ultimo, e nao cabendo e' recusado. Quem ja' e' da casa
   passa na frente e nunca e' recusado, senao a enxurrada trancava a todos (24/12/2026). */
const scrypt = util.promisify(crypto.scrypt);
const POR_VEZ = 2, ESPERANDO = 40;
const daCasa = [], deLonge = [];
let conferindo = 0;
class FilaCheia extends Error {}

async function derivar(senha, sal, deFora) {
  if (conferindo < POR_VEZ) conferindo += 1;                        // quem sai passa a vez adiante
  else if (!deFora) await new Promise((ok) => daCasa.push(ok));
  else if (deLonge.length < ESPERANDO) await new Promise((ok) => deLonge.push(ok));
  else throw new FilaCheia("senhas demais ao mesmo tempo");
  try { return await scrypt(String(senha), sal, 64); }
  finally { const outro = daCasa.shift() || deLonge.shift(); if (outro) outro(); else conferindo -= 1; }
}

async function gerarHash(senha, deFora = false) {
  const sal = crypto.randomBytes(16).toString("hex");
  const derivada = (await derivar(senha, sal, deFora)).toString("hex");
  return `scrypt$${sal}$${derivada}`;
}

async function conferirSenha(senha, guardado, deFora = false) {
  try {
    const [algoritmo, sal, esperado] = String(guardado || "").split("$");
    if (algoritmo !== "scrypt" || !sal || !esperado) return false;
    const derivada = await derivar(senha, sal, deFora);
    return crypto.timingSafeEqual(derivada, Buffer.from(esperado, "hex"));
  } catch (erro) {
    if (erro instanceof FilaCheia) throw erro;
    return false;
  }
}

/* E-mail que nao existe gasta o MESMO tempo de quem existe: sem isto, a demora da
   resposta contaria a quem tenta quais e-mails tem conta. */
const DE_NINGUEM = gerarHash(crypto.randomBytes(24).toString("hex"));

/**
 * Recuperar o acesso quando ninguem lembra a senha (22/10/2026: "nao lembro o
 * login e senha"). Com ADMIN_REDEFINIR=sim no painel do Render, a senha do
 * ADMIN_EMAIL passa a ser ADMIN_SENHA - so quem entra no painel consegue isso,
 * que e a mesma porta que criou o primeiro administrador.
 *
 * Vale UMA VEZ por senha: a impressao de (e-mail + senha) fica registrada na
 * auditoria, e o deploy seguinte, com a mesma variavel, nao refaz. Sem isso, a
 * senha trocada depois na tela voltaria para a do painel a cada deploy.
 */
async function redefinirPeloPainel(email, senha) {
  if (String(process.env.ADMIN_REDEFINIR || "").toLowerCase() !== "sim") return null;
  if (senha.length < 10) return { redefinido: false, motivo: "ADMIN_SENHA precisa de 10 caracteres ou mais" };
  const impressao = crypto.createHash("sha256").update(email + "\n" + senha).digest("hex").slice(0, 16);
  const { rows: feito } = await pool.query(
    "SELECT 1 FROM auditoria WHERE acao = 'SENHA REDEFINIDA PELO PAINEL' AND objeto = $1 AND depois->>'impressao' = $2",
    [email, impressao]);
  if (feito.length) return { redefinido: false, motivo: "ja aplicada - pode apagar ADMIN_REDEFINIR e ADMIN_SENHA" };
  const { rowCount } = await pool.query(
    "UPDATE usuarios SET senha_hash = $2, ativo = TRUE, perfil = 'ADMIN' WHERE email = $1", [email, await gerarHash(senha)]);
  if (!rowCount) return null; // o usuario nao existe: a semente normal cria
  await pool.query(
    "INSERT INTO auditoria (usuario_email, acao, objeto, depois) VALUES ('painel do Render', 'SENHA REDEFINIDA PELO PAINEL', $1, $2)",
    [email, JSON.stringify({ impressao })]);
  return { redefinido: true };
}

async function semearAdministrador() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const senha = process.env.ADMIN_SENHA || "";
  if (!email || !senha) return { criado: false, motivo: "ADMIN_EMAIL/ADMIN_SENHA nao definidos" };
  // 02/12/2026: o ADMIN_EMAIL chegou a ser gravado com o endereco do banco colado
  // antes do e-mail, e a semente criou um usuario com isso. E-mail que nao e
  // e-mail (barra, espaco, "://") nao vira usuario nunca.
  if (!/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(email)) return { criado: false, motivo: "ADMIN_EMAIL nao e um e-mail valido" };
  const redefinicao = await redefinirPeloPainel(email, senha);
  if (redefinicao) return { criado: false, ...redefinicao };
  const { rows } = await pool.query("SELECT id FROM usuarios WHERE email = $1", [email]);
  if (rows.length) return { criado: false, motivo: "ja existe" };
  await pool.query(
    "INSERT INTO usuarios (email, nome, senha_hash, perfil) VALUES ($1, $2, $3, 'ADMIN')",
    [email, process.env.ADMIN_NOME || "Administrador", await gerarHash(senha)]
  );
  return { criado: true };
}

/** O que a sessao guarda de quem entrou. `marca` muda com a senha: trocou, as outras sessoes caem. */
function daSessao(linha) {
  return {
    id: linha.id, email: linha.email, nome: linha.nome, perfil: linha.perfil,
    gestao: GESTAO.includes(linha.gestao) ? linha.gestao : "",
    marca: crypto.createHash("sha256").update(linha.senha_hash).digest("hex").slice(0, 16),
  };
}

async function autenticar(email, senha, deFora = false) {
  const { rows } = await pool.query(
    "SELECT id, email, nome, senha_hash, perfil, ativo, gestao FROM usuarios WHERE email = $1",
    [arrumar(email)]
  );
  const usuario = rows[0];
  const confere = await conferirSenha(senha, usuario ? usuario.senha_hash : await DE_NINGUEM, deFora);
  return usuario && usuario.ativo && confere ? daSessao(usuario) : null;
}

/** Quem e' esta pessoa AGORA: desativada, excluida ou com a senha trocada, deixa de entrar na hora. */
async function quemE(sessao) {
  if (!sessao || !sessao.id) return null;
  const { rows } = await pool.query(
    "SELECT id, email, nome, senha_hash, perfil, ativo, gestao FROM usuarios WHERE id = $1 AND ativo", [sessao.id]);
  if (!rows.length || !PERFIS.includes(rows[0].perfil)) return null;
  const agora = daSessao(rows[0]);
  return sessao.marca && sessao.marca !== agora.marca ? null : agora;
}

function arrumar(email) {
  return String(email || "").trim().toLowerCase().slice(0, 120);
}

/* ------------------------------------------------ tentativas de entrar (24/12/2026) */
const ERROS = { deEstranhos: 5, noAparelho: 10 };
const JANELA = "15 minutes";

/** O resumo do numero que o navegador sorteou (public/aparelho.js); "" se nao veio um. */
function resumoDoAparelho(numero) {
  return /^[0-9a-f]{32}$/.test(String(numero || "")) ? crypto.createHash("sha256").update(numero).digest("hex").slice(0, 32) : "";
}

/** Esta pessoa ja' entrou por este aparelho nos ultimos seis meses? O resumo dele, ou "". */
async function aparelhoDela(email, numero) {
  const resumo = resumoDoAparelho(numero);
  const { rows } = resumo ? await pool.query(
    `SELECT 1 FROM auditoria WHERE acao = 'LOGIN' AND objeto = $1 AND depois->>'aparelho' = $2
        AND quando > now() - interval '180 days' LIMIT 1`, [arrumar(email), resumo]) : { rows: [] };
  return rows.length ? resumo : "";
}

/**
 * A senha confere? { usuario } ou { trancado: true }. Serve ao login e a toda tela que
 * pede a senha de novo.
 *
 * - A tentativa e' anotada ANTES de conferir: varias ao mesmo tempo nao passam da conta.
 * - Os erros contam por pessoa, e cada `aparelho` tem a conta dele: aquele por onde ela ja' entrou,
 *   ou a sessao aberta. Sem nenhum dos dois a conta e' uma so', a dos estranhos, e fecha em cinco:
 *   quem souber o e-mail tranca os outros estranhos, e nao o celular da dona.
 * - A que foi recusada por estar trancada nao conta: contada, a tranca nunca abriria.
 */
async function entrar(email, senha, aparelho = "") {
  const quem = arrumar(email);
  pool.query("DELETE FROM tentativas WHERE quando < now() - interval '1 day'").catch(() => {});
  const { rows: [minha] } = await pool.query(
    "INSERT INTO tentativas (email, aparelho) VALUES ($1, $2) RETURNING id", [quem, aparelho]);
  const retirar = () => pool.query("DELETE FROM tentativas WHERE id = $1", [minha.id]);
  const { rows: [{ erros }] } = await pool.query(
    `SELECT count(*)::int AS erros FROM tentativas
      WHERE email = $1 AND aparelho = $2 AND quando > now() - interval '${JANELA}'`, [quem, aparelho]);
  if (erros > (aparelho ? ERROS.noAparelho : ERROS.deEstranhos)) {
    await retirar();
    return { trancado: true };
  }
  try {
    const usuario = await autenticar(quem, senha, !aparelho);
    // Acertar limpa a conta do aparelho. A dos estranhos nao: os erros la' podem ser de outro.
    if (usuario && aparelho) await pool.query("DELETE FROM tentativas WHERE email = $1 AND aparelho = $2", [quem, aparelho]);
    else if (usuario) await retirar();
    return { usuario };
  } catch (erro) {
    if (!(erro instanceof FilaCheia)) throw erro;
    await retirar();
    return { trancado: true };
  }
}

/* Os e-mails que tem conta valendo, relidos no maximo uma vez por segundo (server.js, registrarPouco). */
let contas = { ate: 0, emails: new Set() };
async function temConta(email) {
  if (Date.now() >= contas.ate) {
    contas.ate = Date.now() + 1000;
    contas.emails = new Set((await pool.query("SELECT email FROM usuarios WHERE ativo")).rows.map((l) => l.email));
  }
  return contas.emails.has(arrumar(email));
}

/**
 * Cadastro pela tela de login (pedido do Rone em 22/10/2026: "tem que ser igual
 * aos sites comuns"). Qualquer um se cadastra e diz o perfil que quer, mas a
 * conta nasce PENDENTE e sem acesso: so entra depois que um ADMIN aprovar. Sem
 * isso, qualquer pessoa na internet viraria administrador e veria os dados dos
 * proprietarios. O perfil pedido fica na propria coluna ('PENDENTE:ADMIN' ou
 * 'PENDENTE:CORRETOR'), sem mudar o esquema do banco.
 */
const PENDENTE = "PENDENTE:";

async function pedirCadastro({ nome, email, senha, perfil }) {
  const pedido = PERFIS.includes(perfil) ? perfil : "CORRETOR";
  const resumo = await gerarHash(senha, true).catch((erro) => { if (erro instanceof FilaCheia) return ""; throw erro; });
  if (!resumo) return { criado: false, motivo: "fila cheia" };
  const { rows } = await pool.query(
    `INSERT INTO usuarios (email, nome, senha_hash, perfil, ativo) VALUES ($1, $2, $3, $4, FALSE)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [email, nome, resumo, PENDENTE + pedido]);
  return rows.length ? { criado: true } : { criado: false, motivo: "ja existe" };
}

/** Senha certa de uma conta que ainda espera aprovacao: a tela diz isso, em vez de "nao confere". */
async function aguardandoAprovacao(email, senha) {
  const { rows } = await pool.query("SELECT senha_hash, perfil FROM usuarios WHERE email = $1", [arrumar(email)]);
  if (!rows[0] || !String(rows[0].perfil).startsWith(PENDENTE)) return false;
  // com a fila cheia, a tela diz so' que nao confere: quem se cadastrou ainda nao e' da casa
  return conferirSenha(senha, rows[0].senha_hash, true).catch((erro) => { if (erro instanceof FilaCheia) return false; throw erro; });
}

/**
 * Toda rota da area interna passa por aqui. Sem sessao, vai para o login.
 *
 * A pessoa e' relida do banco a cada pedido (24/12/2026). Antes valia o que a sessao
 * guardou na entrada: quem era desativado seguia dentro por ate 12 horas.
 */
async function exigirLogin(req, res, proximo) {
  try {
    const usuario = await quemE(req.session && req.session.usuario);
    if (usuario) { req.session.usuario = usuario; return proximo(); }
    if (req.session) delete req.session.usuario;
    if (req.path.startsWith("/api/")) return res.status(401).json({ erro: "faça login" });
    return res.redirect("/interna/login?de=" + encodeURIComponent(gestao.semBusca(req.originalUrl || "/interna")));
  } catch (erro) { return proximo(erro); }
}

function exigirPerfil(...perfis) {
  return function (req, res, proximo) {
    const usuario = req.session && req.session.usuario;
    if (usuario && perfis.includes(usuario.perfil)) return proximo();
    return res.status(403).send("Sem permissão.");
  };
}

/** Senha provisoria para entregar a quem entra pela primeira vez: 12 caracteres, sem os que se confundem (0/O, 1/l/I). */
function senhaProvisoria() {
  const letras = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(12);
  let s = "";
  for (const b of bytes) s += letras[b % letras.length];
  return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12);
}

module.exports = { PERFIS, PENDENTE, GESTAO, pedirCadastro, aguardandoAprovacao, gerarHash, senhaProvisoria, conferirSenha, semearAdministrador, autenticar, resumoDoAparelho, aparelhoDela, entrar, temConta, quemE, exigirLogin, exigirPerfil };
