"use strict";
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const net = require("node:net");
const { SENHA, CHAVE, banco, site, servico, criarPessoa, Navegador, desligar, dormir } = require("./apoio");

let endereco, s, sem, modulo;                  // com o modulo ligado, sem ele, e o servico de mentira
before(async () => {
  endereco = await banco();
  modulo = await servico();
  const SITE_URL = "https://site.exemplo.com.br";      // o mesmo nos dois, para comparar as paginas
  s = await site(endereco, { SITE_URL, GESTAO_URL: modulo.base, GESTAO_CHAVE: CHAVE });
  sem = await site(endereco, { SITE_URL });
});
after(desligar);
beforeEach(() => { modulo.responder = null; modulo.pedidos.length = 0; modulo.maximo = 0; });

let n = 0;
async function dentro(opcoes, qual = s) {
  n += 1;
  const email = `gestao${n}@exemplo.com`, id = await criarPessoa(s, email, opcoes), eu = new Navegador(qual, "198.51.100." + n);
  assert.equal((await eu.entrar(email)).vai, "/interna");
  return Object.assign(eu, { email, id });
}
/** O pedido com o endereco letra por letra, sem ninguem o arrumar antes. */
const cru = (qual, eu, linha) => new Promise((ok) => {
  const { hostname, port } = new URL(qual.base);
  const c = net.connect(port, hostname, () => c.write(`GET ${linha} HTTP/1.1\r\nHost: x\r\nCookie: ${eu.cookie}\r\nConnection: close\r\n\r\n`));
  let dito = ""; c.on("data", (d) => { dito += d; }); c.on("close", () => ok(dito)); c.on("error", () => ok(dito));
});
const ler = (pedido) => JSON.parse(Buffer.from(pedido.cabecalhos["x-gestao-quem"], "base64url").toString("utf8"));

test("DESLIGADO, o modulo nao existe: nem o endereco, nem uma palavra nas telas", async () => {
  const eu = await dentro({ gestao: "TUDO" }, sem);
  for (const caminho of ["/gestao", "/gestao/p/imoveis"]) {
    assert.equal((await eu.ver(caminho)).codigo, 404);
    assert.equal((await new Navegador(sem).ver(caminho)).codigo, 404, "nem para quem nao entrou");
  }
  for (const caminho of ["/interna", "/interna/usuarios", "/interna/senha"]) {
    assert.doesNotMatch((await eu.ver(caminho)).texto, /Tripac Im.veis|\/gestao/, caminho);
  }
  const outra = await criarPessoa(s, "nao-muda@exemplo.com");
  await eu.mandar(`/interna/usuarios/${outra}/gestao`, { gestao: "TUDO" });
  assert.equal((await s.sql("SELECT gestao FROM usuarios WHERE id = $1", [outra]))[0].gestao, "");
});

test("chave curta ou endereco torto contam como DESLIGADO", () => {
  const { ligado } = require("../lib/gestao");
  const com = (url, chave) => { process.env.GESTAO_URL = url; process.env.GESTAO_CHAVE = chave; return ligado(); };
  assert.equal(com("https://servico.exemplo.com", CHAVE), true);
  for (const [url, chave] of [["https://servico.exemplo.com", "curta"], ["", CHAVE], ["servico.exemplo.com", CHAVE],
    ["https://servico.exemplo.com/caminho", CHAVE], ["ftp://servico.exemplo.com", CHAVE]]) assert.equal(com(url, chave), false, url);
  delete process.env.GESTAO_URL; delete process.env.GESTAO_CHAVE;
});

test("as paginas PUBLICAS sao as mesmas, com e sem o modulo", async () => {
  await s.sql(`INSERT INTO imoveis (id, codigo, status, publico, criado_por) VALUES ('im_1', 'AP-901', 'PUBLICADO',
    '{"finalidade":"ALUGAR","tipo":"Apartamento","bairro":"Centro","cidade":"Caraguatatuba","uf":"SP","titulo":"Exemplo"}', NULL) ON CONFLICT DO NOTHING`);
  for (const caminho of ["/", "/alugar", "/comprar", "/imovel/AP-901", "/bairro/centro", "/tipo/apartamento", "/anuncie", "/administracao",
    "/privacidade", "/robots.txt", "/sitemap.xml", "/api/imoveis", "/interna/login", "/interna/cadastro", "/nao-existe"]) {
    const [com, semEle] = await Promise.all([s, sem].map((q) => new Navegador(q).ver(caminho)));
    assert.equal(com.codigo, semEle.codigo, caminho);
    assert.ok(com.texto === semEle.texto, caminho + " mudou com o modulo ligado");
  }
});

test("sem entrar, pede o login e volta para onde ia", async () => {
  const eu = new Navegador(s);
  // o que se procurou (um nome, um CPF) nao vai junto: este endereco fica no registro do Google
  assert.equal((await eu.ver("/gestao/p/imoveis?q=111.444.777-35")).vai, "/interna/login?de=" + encodeURIComponent("/gestao/p/imoveis"));
  assert.equal((await eu.ver("/gestao/p/cobrancas?m=2026-12&q=Fulana&f=EM_ATRASO&o=-valor&n=2&f2=Fulana")).vai,
    "/interna/login?de=" + encodeURIComponent("/gestao/p/cobrancas?f=EM_ATRASO&m=2026-12&o=-valor&n=2"), "filtro, mes, ordem e parte ficam");
  assert.equal((await eu.ver("/gestao/p/cobrancas?m=Fulana&f=111.444.777-35&n=x")).vai, "/interna/login?de=" + encodeURIComponent("/gestao/p/cobrancas"));
  assert.equal((await eu.ver("/interna/contatos?situacao=NOVO")).vai, "/interna/login?de=" + encodeURIComponent("/interna/contatos?situacao=NOVO"));
  assert.equal(modulo.pedidos.length, 0);
});

test("so' quem foi LIBERADO ve, administrador ou nao; e quem perde o acesso perde na hora", async () => {
  const chefe = await dentro(), corretor = await dentro({ perfil: "CORRETOR" });
  for (const eu of [chefe, corretor]) {
    assert.equal((await eu.ver("/gestao")).codigo, 404);
    assert.doesNotMatch((await eu.ver("/interna")).texto, /href="\/gestao"/);
  }
  assert.equal(modulo.pedidos.length, 0);
  assert.equal((await corretor.mandar(`/interna/usuarios/${corretor.id}/gestao`, { gestao: "TUDO" })).codigo, 403);
  await chefe.mandar(`/interna/usuarios/${chefe.id}/gestao`, { gestao: "TUDO" });
  await chefe.mandar(`/interna/usuarios/${corretor.id}/gestao`, { gestao: "SEM_CONTATO" });
  await chefe.mandar(`/interna/usuarios/${corretor.id}/gestao`, { gestao: "QUALQUER" });
  assert.match((await chefe.ver("/interna")).texto, /href="\/gestao"/);
  assert.equal((await chefe.ver("/gestao")).codigo, 200);
  assert.equal((await corretor.ver("/gestao")).codigo, 200);
  assert.deepEqual(modulo.pedidos.map((p) => ler(p).p), ["ADMIN", "CONSULTA"]);
  await chefe.mandar(`/interna/usuarios/${corretor.id}/gestao`, { gestao: "" });
  assert.equal((await corretor.ver("/gestao")).codigo, 404);
  const ditos = await s.sql("SELECT objeto, depois->>'gestao' AS agora FROM auditoria WHERE acao = 'ACESSO AO TRIPAC IMOVEIS' ORDER BY id");
  assert.deepEqual(ditos.map((d) => [d.objeto, d.agora]), [[chefe.email, "TUDO"], [corretor.email, "SEM_CONTATO"], [corretor.email, ""]]);
});

test("cada pedido vai ASSINADO, com quem pede, o que pede e de onde", async () => {
  const eu = await dentro({ gestao: "TUDO" });
  for (const [caminho, chega] of [["/gestao", "/"], ["/gestao/", "/"], ["/gestao?f=x", "/?f=x"],
    ["/gestao/p/cobrancas?m=2026-12&q=jo%C3%A3o", "/p/cobrancas?m=2026-12&q=jo%C3%A3o"], ["/gestao/buscar?q=\"a'b\"", null]]) {
    modulo.pedidos.length = 0;
    assert.equal((await eu.ver(caminho)).codigo, 200, caminho);
    const [pedido] = modulo.pedidos, dito = pedido.cabecalhos["x-gestao-quem"];
    assert.equal(pedido.cabecalhos["x-gestao-prova"], crypto.createHmac("sha256", CHAVE).update(dito).digest("base64url"));
    const quem = ler(pedido);
    assert.equal(quem.c, pedido.url, "assina-se o que chega la', letra por letra");
    if (chega) assert.equal(pedido.url, chega);
    // o endereco que o cabecalho diz e o que o Google viu: o primeiro se inventa, o segundo nao
    assert.deepEqual([quem.q, quem.n, quem.p, quem.ip, quem.m], [eu.email, "Pessoa de Teste", "ADMIN", eu.ip + " via 192.0.2.50", "GET"]);
    assert.ok(Math.abs(quem.t - Date.now() / 1000) < 5);
    assert.equal(pedido.cabecalhos.cookie, undefined, "o cookie do site nao sai dele");
  }
});

test("o exemplo que o SERVICO tambem confere", () => {
  // O MESMO esta' em tests/test_porta_do_site.py, no repositorio tripac-imoveis-erp
  const { assinar } = require("../lib/gestao");
  assert.deepEqual(assinar(CHAVE, { q: "pessoa@exemplo.com", n: "Fulana Açaí", p: "ADMIN", ip: "203.0.113.7", m: "GET",
    c: "/p/cobrancas?m=2026-12&q=jo%C3%A3o", t: 1798142149 }), {
    "X-Gestao-Quem": "eyJxIjoicGVzc29hQGV4ZW1wbG8uY29tIiwibiI6IkZ1bGFuYSBBw6dhw60iLCJwIjoiQURNSU4iLCJpcCI6IjIwMy4wLjExMy43IiwibSI6IkdFVCIsImMiOiIvcC9jb2JyYW5jYXM_bT0yMDI2LTEyJnE9am8lQzMlQTNvIiwidCI6MTc5ODE0MjE0OX0",
    "X-Gestao-Prova": "QFa-KsF4UCZI2uG-zDpXI5NYoKUIAZyQV-RHF1x5WcU" });
});

test("ninguem de fora escolhe para qual maquina o pedido assinado vai", async () => {
  const outro = await servico(), casa = new URL(outro.base).host;
  const eu = await dentro({ gestao: "TUDO" });
  for (const linha of [`http://${casa}/gestao`, `http://${casa}/gestao/p/x`, `/gestao//${casa}/x`, `/gestao/@${casa}/`, `/gestao/..//${casa}`,
    `//${casa}/gestao`, `/gestao/\\${casa}/x`, `/gestao/%2e%2e/%2e%2e/x`, `/gestao@${casa}/`, `/gestao:80@${casa}/`]) await cru(s, eu, linha);
  assert.equal(outro.pedidos.length, 0);
  for (const p of modulo.pedidos) assert.equal(ler(p).c, p.url);
  assert.ok(s.vivo());
});

test("o destino e' sempre a maquina do modulo, ou nenhuma", () => {
  process.env.GESTAO_URL = "https://servico.exemplo.com";
  const { destino } = require("../lib/gestao");
  for (const [escrito, vai] of [["/gestao", "/"], ["/gestao/", "/"], ["/gestao?a=1", "/?a=1"], ["/gestao/p/x?q=1", "/p/x?q=1"],
    ["/gestao//outro.exemplo.com/x", "//outro.exemplo.com/x"], ["/gestao/../x", "/x"]]) {
    assert.equal(destino(escrito).href, "https://servico.exemplo.com" + vai, escrito);
  }
  for (const escrito of ["http://outro.exemplo.com/gestao", "/gestaofalsa", "/gestao@outro.exemplo.com", "/gestao:80@outro.exemplo.com/x", "/", "", "gestao"]) {
    assert.equal(destino(escrito), null, escrito);
  }
  delete process.env.GESTAO_URL;
});

test("so' se LE: nada que mande alguma coisa passa pela porta", async () => {
  const eu = await dentro({ gestao: "TUDO" });
  for (const metodo of ["POST", "PUT", "DELETE", "PATCH"]) assert.equal((await eu.pedir(metodo, "/gestao/p/imoveis", { a: "1" })).codigo, 404);
  assert.equal(modulo.pedidos.length, 0);
  assert.equal((await eu.pedir("HEAD", "/gestao")).codigo, 200);
});

test("da resposta so' passa o que e' da pagina; cookie e ordem de guardar sao do site", async () => {
  const eu = await dentro({ gestao: "TUDO" });
  modulo.responder = (req, res) => { res.writeHead(req.url === "/velho" ? 302 : 200, { "content-type": "text/css", "content-security-policy": "default-src 'none'",
    "set-cookie": "__session=invasor", "cache-control": "public, max-age=31536000, immutable", "strict-transport-security": "max-age=1",
    "x-segredo": "1", location: "https://outro.exemplo.com/" }); res.end("x"); };
  const r = await eu.ver("/gestao/static/estilo.css");
  assert.equal(r.cabecalhos.get("set-cookie"), null);
  assert.equal(r.cabecalhos.get("cache-control"), "private, max-age=31536000, immutable", "nunca na rede do Google");
  assert.equal(r.cabecalhos.get("content-security-policy"), "default-src 'none'");
  assert.equal(r.cabecalhos.get("x-segredo"), null);
  assert.equal((await eu.ver("/gestao/velho")).vai, null, "nao manda ninguem para fora");
  modulo.responder = null;
  assert.equal((await eu.ver("/gestao")).cabecalhos.get("cache-control"), "no-store, private");
});

test("com o modulo FORA DO AR, so' ele diz: o site e a area interna seguem", async () => {
  const eu = await dentro({ gestao: "TUDO" });
  const respostas = {
    "recusou a assinatura": (_q, r) => { r.writeHead(403, { "content-type": "text/plain" }); r.end("Pedido recusado."); },
    "o Google diz que nao ha' ninguem": (_q, r) => { r.writeHead(503, { "content-type": "text/html" }); r.end("<title>503 Server Error</title>"); },
    "o servico nao existe": (_q, r) => { r.writeHead(404, { "content-type": "text/html" }); r.end("<title>404 Page not found</title>"); },
    "derrubou a ligacao": (q) => q.socket.destroy(),
  };
  for (const [qual, responder] of Object.entries(respostas)) {
    modulo.responder = responder;
    const r = await eu.ver("/gestao/p/imoveis");
    assert.equal(r.codigo, 503, qual);
    assert.match(r.texto, /Fora do ar por enquanto/, qual);
    assert.doesNotMatch(r.texto, /Server Error|Page not found|recusado/, qual);
    assert.equal(r.cabecalhos.get("cache-control"), "no-store, private");
    assert.equal(r.cabecalhos.get("referrer-policy"), "strict-origin", "o que se procurou nao vai para a pagina seguinte");
    assert.equal((await eu.ver("/interna")).codigo, 200, qual);
    assert.equal((await new Navegador(s).ver("/")).codigo, 200, qual);
  }
  // a pagina de aviso do proprio modulo passa como ele a escreveu
  modulo.responder = (_q, r) => { r.writeHead(503, { "content-type": "text/html", "content-security-policy": "default-src 'none'" }); r.end("Ainda nao ha dados"); };
  assert.match((await eu.ver("/gestao")).texto, /Ainda nao ha dados/);
});

test("resposta que cai no MEIO nao derruba o site", async () => {
  const eu = await dentro({ gestao: "TUDO" });
  modulo.responder = (_q, r) => { r.writeHead(200, { "content-type": "text/html", "content-length": "1000", "content-security-policy": "x" }); r.write("metade"); setTimeout(() => r.destroy(), 30); };
  await assert.rejects(eu.ver("/gestao"));
  await dormir(50);
  assert.ok(s.vivo());
  assert.equal((await new Navegador(s).ver("/")).codigo, 200);
});

test("o modulo lento NAO segura o site: ha' um teto, e quem passa dele nem espera", async () => {
  const [eu, ela, ele] = [await dentro({ gestao: "TUDO" }), await dentro({ gestao: "TUDO" }), await dentro({ gestao: "TUDO" })];
  modulo.responder = (_q, r) => setTimeout(() => { r.writeHead(200, { "content-type": "text/html", "content-security-policy": "x" }); r.end("ok"); }, 900);
  const abrir = (quem, n) => Array.from({ length: n }, () => quem.ver("/gestao/p/banco"));
  const meus = abrir(eu, 20);                                   // abriu vinte abas de uma vez
  await dormir(150);
  const delas = abrir(ela, 3);
  await dormir(100);
  const antes = Date.now();
  assert.equal((await new Navegador(s).ver("/")).codigo, 200);
  assert.ok(Date.now() - antes < 300, "a pagina inicial esperou pelo modulo");
  const certos = async (quais) => (await Promise.all(quais)).filter((r) => r.codigo === 200).length;
  assert.equal(await certos(meus), 12, "uma pessoa so' nao ocupa o lugar de todas");
  assert.equal(await certos(delas), 3, "e a outra nem percebe");
  modulo.maximo = 0;
  assert.equal(await certos([...abrir(eu, 12), ...abrir(ela, 12), ...abrir(ele, 12)]), 24);
  assert.equal(modulo.maximo, 24);
  modulo.responder = null;
  assert.equal((await eu.ver("/gestao")).codigo, 200, "e a vez volta");
});

test("uma hora parado, a senha e' pedida de novo; o resto da area interna segue aberto", async () => {
  const eu = await dentro({ gestao: "TUDO" });
  const envelhecer = (minutos) => s.sql("UPDATE sessoes SET sess = jsonb_set(sess::jsonb, '{gestaoEm}', to_jsonb($1::bigint))::json WHERE sess->'usuario'->>'email' = $2",
    [Date.now() - minutos * 60000, eu.email]);
  await envelhecer(59);
  assert.equal((await eu.ver("/gestao")).codigo, 200, "usando, renova");
  await envelhecer(61);
  assert.equal((await eu.ver("/gestao/p/imoveis?q=111.444.777-35")).vai, "/interna/confirmar?de=%2Fgestao%2Fp%2Fimoveis");
  assert.equal((await eu.ver("/interna")).codigo, 200);
  // estilo e icone abrem, e fingir que uma tela e' um deles nao adianta
  assert.equal((await eu.ver("/gestao/static/estilo.css")).codigo, 200);
  for (const torto of ["/gestao/static/../p/imoveis", "/gestao/static/%2e%2e/p/imoveis", "/gestao/static/x/../../p/imoveis"]) {
    assert.match(await cru(s, eu, torto), /^HTTP\/1\.1 302 /, torto);
  }
  assert.match((await eu.ver("/interna/confirmar?de=%2Fgestao")).texto, /Confirme a sua senha/);
  assert.match((await eu.mandar("/interna/confirmar", { senha: "errada", de: "/gestao/p/imoveis" })).vai, /erro=1&de=%2Fgestao%2Fp%2Fimoveis/);
  assert.equal((await eu.ver("/gestao")).codigo, 302, "errou, continua fechado");
  assert.equal((await eu.mandar("/interna/confirmar", { senha: SENHA, de: "/gestao/p/imoveis" })).vai, "/gestao/p/imoveis");
  assert.equal((await eu.ver("/gestao/p/imoveis")).codigo, 200);
  assert.equal((await eu.mandar("/interna/confirmar", { senha: SENHA, de: "https://outro.exemplo.com" })).vai, "/interna");
});

test("quem erra a senha da confirmacao esbarra na mesma tranca do login", async () => {
  const eu = await dentro({ gestao: "TUDO" });
  let ultimo;
  for (let i = 0; i < 12; i += 1) ultimo = await eu.mandar("/interna/confirmar", { senha: "errada", de: "/gestao" });
  assert.equal(ultimo.codigo, 429);
});

test("no Google, leva o cracha deste servico, e pede outro quando recusam", async () => {
  let pedidosDeCracha = 0;
  const google = http.createServer((req, res) => {
    pedidosDeCracha += 1;
    assert.equal(req.headers["metadata-flavor"], "Google");
    assert.equal(new URL(req.url, "http://x").searchParams.get("audience"), modulo.base);
    res.end(["x", Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600, n: pedidosDeCracha })).toString("base64url"), "y"].join("."));
  });
  await new Promise((ok) => google.listen(0, "127.0.0.1", ok));
  const noGoogle = await site(endereco, { GESTAO_URL: modulo.base, GESTAO_CHAVE: CHAVE, K_SERVICE: "site", GCE_METADATA_HOST: "127.0.0.1:" + google.address().port });
  const eu = await dentro({ gestao: "TUDO" }, noGoogle);
  await eu.ver("/gestao"); await eu.ver("/gestao/p/imoveis");
  assert.equal(pedidosDeCracha, 1, "vale uma hora: nao se pede a cada tela");
  assert.match(modulo.pedidos[0].cabecalhos.authorization, /^Bearer x\./);
  modulo.responder = (_q, r) => { r.writeHead(403); r.end(); };
  assert.equal((await eu.ver("/gestao")).codigo, 503);
  modulo.responder = null;
  assert.equal((await eu.ver("/gestao")).codigo, 200);
  assert.equal(pedidosDeCracha, 2);
  google.close();
  assert.doesNotMatch(noGoogle.registro(), /Bearer|eyJ/, "o cracha nao vai para o registro");
});
