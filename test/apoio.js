"use strict";
/**
 * Apoio dos testes: um PostgreSQL temporario, o SITE DE VERDADE num processo dele, e um servico
 * de mentira no lugar do modulo Tripac Imoveis. Nada daqui fala com a internet.
 *
 * Precisa do `initdb` na maquina, ou de TESTE_POSTGRES com o endereco de um servidor vazio.
 */
const { spawn, spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { Pool } = require("pg");

const SENHA = "senha-inventada-de-teste";
const CHAVE = "chave-inventada-de-teste-com-mais-de-32";
const fazer = [];                            // o que desligar no fim, do ultimo para o primeiro

async function desligar() {
  while (fazer.length) await fazer.pop()();
}

function portaLivre() {
  return new Promise((ok) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

/** O endereco de um PostgreSQL novo. */
async function banco() {
  if (process.env.TESTE_POSTGRES) return process.env.TESTE_POSTGRES;
  const casas = ["/usr/lib/postgresql", "/opt/homebrew/opt", "/usr/local/opt"].flatMap((c) =>
    fs.existsSync(c) ? fs.readdirSync(c).map((v) => path.join(c, v, "bin")) : []);
  const bin = casas.filter((c) => fs.existsSync(path.join(c, "initdb"))).sort().pop();
  if (!bin) throw new Error("os testes precisam do PostgreSQL (initdb), ou de TESTE_POSTGRES");
  const raiz = process.getuid && process.getuid() === 0;
  const como = raiz ? ["runuser", "-u", "postgres", "--"] : [];
  const pasta = fs.mkdtempSync(path.join(raiz ? "/var/lib/postgresql" : os.tmpdir(), "site-teste-"));
  if (raiz) spawnSync("chown", ["postgres", pasta]);
  const rodar = (...c) => { const [p, ...a] = [...como, ...c]; return spawnSync(p, a, { encoding: "utf8" }); };
  const porta = await portaLivre();
  for (const c of [[path.join(bin, "initdb"), "-D", pasta + "/d", "-A", "trust", "-U", "site", "-E", "UTF8", "--locale=C"],
    [path.join(bin, "pg_ctl"), "-D", pasta + "/d", "-l", pasta + "/log", "-w", "-o",
      `-p ${porta} -k ${pasta} -c listen_addresses=127.0.0.1 -c fsync=off`, "start"]]) {
    const r = rodar(...c);
    if (r.status) throw new Error("o PostgreSQL de teste nao subiu: " + r.stderr);
  }
  fazer.push(async () => { rodar(path.join(bin, "pg_ctl"), "-D", pasta + "/d", "-m", "immediate", "stop"); rodar("rm", "-rf", pasta); });
  return `postgres://site@127.0.0.1:${porta}/postgres`;
}

/** O site de verdade no ar. { base, sql, registro() } */
async function site(endereco, ambiente = {}) {
  const porta = await portaLivre();
  const filho = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { PATH: process.env.PATH, BANCO_URL: endereco, SESSION_SECRET: "segredo-inventado-de-teste", PORT: String(porta), ...ambiente } });
  let dito = "";
  filho.stdout.on("data", (d) => { dito += d; });
  filho.stderr.on("data", (d) => { dito += d; });
  const saiu = new Promise((ok) => filho.on("exit", ok));
  fazer.push(async () => { filho.kill(); await saiu; });
  const base = "http://127.0.0.1:" + porta;
  for (let i = 0; i < 200; i += 1) {
    if (filho.exitCode !== null) throw new Error("o site nao subiu: " + dito);
    if (await fetch(base + "/vivo").then((r) => r.ok, () => false)) break;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  const pool = new Pool({ connectionString: endereco, max: 2 });
  fazer.push(() => pool.end());
  return { base, sql: async (texto, valores) => (await pool.query(texto, valores)).rows, registro: () => dito, vivo: () => filho.exitCode === null };
}

/** Uma pessoa com conta. O resumo da senha e' o que o proprio site gera. */
async function criarPessoa(s, email, { perfil = "ADMIN", gestao = "", ativo = true } = {}) {
  process.env.BANCO_URL = process.env.BANCO_URL || "postgres://ninguem@127.0.0.1:1/x";
  const { gerarHash } = require("../lib/auth");
  const [linha] = await s.sql(
    "INSERT INTO usuarios (email, nome, senha_hash, perfil, gestao, ativo) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
    [email, "Pessoa de Teste", await gerarHash(SENHA), perfil, gestao, ativo]);
  return linha.id;
}

/** Um navegador: guarda o cookie e o numero do aparelho, nao segue sozinho, e tem o endereco dele. */
let quantos = 0;
class Navegador {
  constructor(s, ip) {
    quantos += 1;
    this.base = s.base; this.cookie = "";
    this.ip = ip === undefined ? `10.0.${quantos >> 8}.${quantos & 255}` : ip;
    this.aparelho = crypto.randomBytes(16).toString("hex");      // public/aparelho.js
  }

  async pedir(metodo, caminho, corpo, cabecalhos = {}) {
    const r = await fetch(this.base + caminho, { method: metodo, redirect: "manual",
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(this.ip ? { "fastly-client-ip": this.ip } : {}),
        "x-forwarded-for": "192.0.2.50", ...cabecalhos },
      body: corpo ? new URLSearchParams(corpo) : undefined });
    for (const c of r.headers.getSetCookie()) if (c.startsWith("__session=")) this.cookie = c.split(";")[0];
    const texto = metodo === "HEAD" ? "" : await r.text();
    return { codigo: r.status, vai: r.headers.get("location"), texto, cabecalhos: r.headers };
  }

  ver(caminho, cabecalhos) { return this.pedir("GET", caminho, null, cabecalhos); }
  mandar(caminho, corpo, cabecalhos) { return this.pedir("POST", caminho, corpo || { nada: "1" }, cabecalhos); }
  entrar(email, senha = SENHA, de = "") { return this.mandar("/interna/login", { email, senha, de, aparelho: this.aparelho }); }
}

/** O servico do modulo, de mentira: guarda o que recebeu e responde o que o teste mandar. */
async function servico() {
  const dele = { pedidos: [], abertos: 0, maximo: 0, responder: null };
  const s = http.createServer((req, res) => {
    dele.pedidos.push({ metodo: req.method, url: req.url, cabecalhos: req.headers });
    dele.abertos += 1; dele.maximo = Math.max(dele.maximo, dele.abertos);
    res.on("close", () => { dele.abertos -= 1; });
    if (dele.responder) return dele.responder(req, res);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'" });
    res.end("<h1>pagina do modulo</h1>");
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
  fazer.push(() => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }));
  dele.base = "http://127.0.0.1:" + s.address().port;
  return dele;
}

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

module.exports = { SENHA, CHAVE, banco, site, servico, criarPessoa, Navegador, desligar, dormir };
