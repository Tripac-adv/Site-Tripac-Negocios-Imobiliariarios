"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { SENHA, banco, site, criarPessoa, Navegador, desligar, dormir } = require("./apoio");

let s;
before(async () => { s = await site(await banco()); });
after(desligar);

let n = 0;
/** Cada teste com as pessoas dele: um nao tranca o outro. */
const pessoa = async (opcoes) => { n += 1; const email = `pessoa${n}@exemplo.com`; return { email, id: await criarPessoa(s, email, opcoes) }; };
const contar = async (acao, email) => (await s.sql("SELECT count(*)::int AS n FROM auditoria WHERE acao = $1 AND objeto = $2", [acao, email]))[0].n;

test("quem acerta a senha entra, e a tela seguinte ja o conhece", async () => {
  const { email } = await pessoa();
  for (let i = 0; i < 25; i += 1) {
    const eu = new Navegador(s);
    assert.equal((await eu.entrar(email)).vai, "/interna");
    assert.equal((await eu.ver("/interna")).codigo, 200, "a sessao tem de estar gravada antes de seguir");
  }
});

test("com o banco DEVAGAR, a sessao esta gravada antes de o navegador seguir", async () => {
  // O navegador segue assim que le o cabecalho, sem esperar o fim da resposta. Com a sessao
  // ainda a caminho do banco, a tela seguinte nao achava ninguem e pedia a senha outra vez.
  await s.sql("CREATE OR REPLACE FUNCTION devagar() RETURNS trigger AS 'BEGIN PERFORM pg_sleep(0.25); RETURN NEW; END' LANGUAGE plpgsql");
  await s.sql("CREATE TRIGGER devagar BEFORE INSERT OR UPDATE ON sessoes FOR EACH ROW EXECUTE FUNCTION devagar()");
  try {
    const { email } = await pessoa();
    const r = await fetch(s.base + "/interna/login", { method: "POST", redirect: "manual", body: new URLSearchParams({ email, senha: SENHA, de: "/interna/contatos" }) });
    const cookie = r.headers.getSetCookie()[0].split(";")[0];
    const seguinte = await fetch(s.base + r.headers.get("location"), { redirect: "manual", headers: { cookie } });
    assert.equal(seguinte.status, 200);
    await Promise.all([r.text(), seguinte.text()]);
  } finally {
    await s.sql("DROP TRIGGER devagar ON sessoes");
  }
});

test("um ESTRANHO errando a senha nao tranca o login dos outros", async () => {
  const alvo = await pessoa(), outra = await pessoa();
  const celular = new Navegador(s, "198.51.100.77");
  await celular.entrar(alvo.email); await celular.ver("/interna/sair");
  // ele sabe o e-mail, e finge que vem da casa dela
  for (let i = 0; i < 12; i += 1) await new Navegador(s, "198.51.100.77").entrar(alvo.email, "errada-de-proposito");
  assert.equal((await new Navegador(s, "203.0.113.66").entrar(alvo.email)).codigo, 429, "para quem nunca entrou, trancou");
  assert.equal((await new Navegador(s, "198.51.100.77").entrar(outra.email)).vai, "/interna", "outra pessoa entra");
  celular.ip = "203.0.113.200";                                            // e o celular muda de endereco
  assert.equal((await celular.entrar(alvo.email)).vai, "/interna", "a dona, no aparelho dela, entra");
  // o aparelho tambem tem limite: quem o pegar nao tenta para sempre
  await celular.ver("/interna/sair");
  for (let i = 0; i < 10; i += 1) assert.equal((await celular.entrar(alvo.email, "errada")).codigo, 302);
  assert.equal((await celular.entrar(alvo.email)).codigo, 429);
  // e o de uma pessoa nao serve para outra
  const { rows } = { rows: await s.sql("SELECT depois->>'aparelho' AS a FROM auditoria WHERE acao = 'LOGIN' AND objeto = $1", [alvo.email]) };
  assert.ok(rows.every((r) => r.a.length === 32 && r.a !== celular.aparelho), "do numero so' se guarda o resumo");
  for (let i = 0; i < 5; i += 1) await new Navegador(s).entrar(outra.email, "errada");
  assert.equal((await celular.entrar(outra.email)).codigo, 429);
});

test("quem ja esta DENTRO confirma a senha, mesmo com o login trancado por um estranho", async () => {
  const { email } = await pessoa();
  const eu = new Navegador(s);
  await eu.entrar(email);
  for (let i = 0; i < 6; i += 1) await new Navegador(s).entrar(email, "errada");
  assert.equal((await eu.mandar("/interna/confirmar", { senha: SENHA, de: "/interna" })).vai, "/interna");
});

test("trocar o endereco do cabecalho a cada pedido nao fura o limite", async () => {
  const cadastrar = (i) => new Navegador(s, `198.18.0.${i}`).mandar("/interna/cadastro",
    { nome: "Fulana", email: `robo${i}@exemplo.com`, senha: SENHA, repetida: SENHA, perfil: "ADMIN" }, { "x-forwarded-for": "192.0.2.99" });
  const ditos = [];
  for (let i = 0; i < 25; i += 1) ditos.push((await cadastrar(i)).vai);
  assert.equal(ditos.filter((v) => v === "/interna/login?cadastro=1").length, 20);
  assert.match(ditos[24], /Muitos%20pedidos/);
});

test("o navegador guarda o numero do aparelho e o manda com a senha", () => {
  const vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
  const script = fs.readFileSync(path.join(__dirname, "../public/aparelho.js"), "utf8");
  const abrir = (guardado) => {
    const campo = { value: "" };
    const localStorage = { getItem: (k) => (k in guardado ? guardado[k] : null), setItem: (k, v) => { guardado[k] = v; } };
    vm.runInNewContext(script, { document: { querySelector: () => campo }, localStorage, crypto: globalThis.crypto, Uint8Array, Array });
    return campo.value;
  };
  const este = {};
  const numero = abrir(este);
  assert.match(numero, /^[0-9a-f]{32}$/);
  assert.equal(abrir(este), numero, "o mesmo na proxima vez");
  assert.notEqual(abrir({}), numero);
  // sem armazenamento, a tela funciona igual, sem numero
  const campo = { value: "" };
  vm.runInNewContext(script, { document: { querySelector: () => campo }, crypto: globalThis.crypto, get localStorage() { throw new Error("bloqueado"); } });
  assert.equal(campo.value, "");
});

test("a foto que nao esta no site nao abre para quem foi desativado", async () => {
  const { email, id } = await pessoa();
  await s.sql("INSERT INTO imoveis (id, codigo, status, publico, interno, criado_por) VALUES ('im_1', 'AP-777', 'RASCUNHO', '{}', '{}', $1), ('im_2', 'AP-778', 'PUBLICADO', '{}', '{}', $1)", [id]);
  await s.sql("INSERT INTO fotos (id, imovel_id, tipo, conteudo, oculta) VALUES ('ft_rascunho', 'im_1', 'image/png', 'x', FALSE), ('ft_oculta', 'im_2', 'image/png', 'x', TRUE), ('ft_no_ar', 'im_2', 'image/png', 'x', FALSE)");
  const eu = new Navegador(s), visitante = new Navegador(s);
  await eu.entrar(email);
  const codigos = async (quem) => Promise.all(["ft_rascunho", "ft_oculta", "ft_no_ar"].map(async (f) => (await quem.ver("/fotos/" + f)).codigo));
  assert.deepEqual(await codigos(eu), [200, 200, 200]);
  assert.deepEqual(await codigos(visitante), [404, 404, 200]);
  await s.sql("UPDATE usuarios SET ativo = FALSE WHERE id = $1", [id]);
  assert.deepEqual(await codigos(eu), [404, 404, 200]);
});

test("cinco erros trancam a pessoa, mesmo com a senha certa, e a janela passa", async () => {
  const { email } = await pessoa();
  const eu = new Navegador(s, "203.0.113.70");
  for (let i = 0; i < 5; i += 1) assert.equal((await eu.entrar(email, "errada")).vai, "/interna/login?erro=1");
  const trancado = await eu.entrar(email);
  assert.equal(trancado.codigo, 429);
  assert.match(trancado.texto, /15 minutos/);
  await eu.entrar(email);
  assert.equal(await contar("LOGIN TRANCADO", email), 1, "quem insiste trancado nao enche o registro");
  assert.equal(await contar("LOGIN RECUSADO", email), 1);
  await s.sql("UPDATE tentativas SET quando = quando - interval '16 minutes' WHERE email = $1", [email]);
  assert.equal((await eu.entrar(email)).vai, "/interna");
});

test("quem acerta num aparelho novo nao zera a conta de quem esta' tentando adivinhar", async () => {
  const { email } = await pessoa();
  for (let i = 0; i < 4; i += 1) await new Navegador(s).entrar(email, "errada");
  assert.equal((await new Navegador(s).entrar(email)).vai, "/interna");
  await new Navegador(s).entrar(email, "errada");
  assert.equal((await new Navegador(s).entrar(email, "errada")).codigo, 429);
});

test("varias tentativas AO MESMO TEMPO nao passam da conta", async () => {
  const { email } = await pessoa();
  const todas = await Promise.all(Array.from({ length: 16 }, () => new Navegador(s, "203.0.113.71").entrar(email, "errada")));
  assert.ok(todas.filter((r) => r.codigo === 429).length >= 11);
});

test("um endereco que tenta muitos e-mails para; sem saber de quem e' o endereco, os outros seguem", async () => {
  const { email } = await pessoa();
  const estranho = new Navegador(s, "203.0.113.80");
  for (let i = 0; i < 30; i += 1) await estranho.entrar(`ninguem${i}@exemplo.com`, "errada");
  assert.equal((await estranho.entrar(email)).codigo, 429);
  // sem o cabecalho do Firebase, o que se enxerga e' o endereco DELE, que e' o mesmo de todos
  const pelaRua = new Navegador(s, "");
  for (let i = 0; i < 35; i += 1) await pelaRua.entrar(`outro${i}@exemplo.com`, "errada");
  assert.equal((await pelaRua.entrar(email)).vai, "/interna");
});

test("a recusa e' a mesma para senha errada, e-mail que nao existe e conta desativada", async () => {
  const { email } = await pessoa(), desativada = await pessoa({ ativo: false });
  const ditas = [];
  for (const [quem, senha] of [[email, "errada"], ["nao-existe@exemplo.com", SENHA], [desativada.email, SENHA]]) {
    const r = await new Navegador(s, "203.0.113.81").entrar(quem, senha);
    ditas.push([r.codigo, r.vai]);
  }
  assert.deepEqual(new Set(ditas.map(String)).size, 1, String(ditas));
});

test("quem e' desativado ou excluido sai NA HORA, e nao em 12 horas", async () => {
  const { email, id } = await pessoa();
  const eu = new Navegador(s);
  await eu.entrar(email);
  assert.equal((await eu.ver("/interna")).codigo, 200);
  await s.sql("UPDATE usuarios SET ativo = FALSE WHERE id = $1", [id]);
  assert.equal((await eu.ver("/interna")).vai, "/interna/login?de=%2Finterna");
  assert.equal((await eu.ver("/interna/api/captacao/x")).codigo, 401);
  await s.sql("UPDATE usuarios SET ativo = TRUE WHERE id = $1", [id]);
  assert.equal((await eu.ver("/interna")).codigo, 302, "reativada, entra de novo com a senha");
});

test("trocar a senha derruba as outras sessoes, e nao esta", async () => {
  const { email } = await pessoa();
  const aqui = new Navegador(s), perdido = new Navegador(s);
  await aqui.entrar(email); await perdido.entrar(email);
  assert.match((await aqui.mandar("/interna/senha", { atual: "errada", nova: "outra-senha-inventada", repetida: "outra-senha-inventada" })).vai, /erro=/);
  assert.equal((await aqui.mandar("/interna/senha", { atual: SENHA, nova: "outra-senha-inventada", repetida: "outra-senha-inventada" })).vai, "/interna/senha?ok=1");
  assert.equal((await aqui.ver("/interna")).codigo, 200);
  assert.equal((await perdido.ver("/interna")).codigo, 302);
  assert.equal((await new Navegador(s).entrar(email)).vai, "/interna/login?erro=1", "a antiga nao serve mais");
  assert.equal((await new Navegador(s).entrar(email, "outra-senha-inventada")).vai, "/interna");
});

test("a sessao de antes desta mudanca continua valendo", async () => {
  const { email } = await pessoa();
  const eu = new Navegador(s);
  await eu.entrar(email);
  await s.sql("UPDATE sessoes SET sess = (sess::jsonb #- '{usuario,marca}' #- '{usuario,gestao}')::json");
  assert.equal((await eu.ver("/interna")).codigo, 200);
});

test("depois da senha so' se vai para dentro desta area", async () => {
  const { email } = await pessoa();
  for (const [de, vai] of [["/interna/contatos", "/interna/contatos"], ["/gestao/p/imoveis?q=x", "/gestao/p/imoveis?q=x"],
    ["//outro.exemplo.com", "/interna"], ["https://outro.exemplo.com", "/interna"], ["/interna@outro.exemplo.com", "/interna"],
    ["/gestaofalsa", "/interna"], ["/alugar", "/interna"], ["", "/interna"]]) {
    assert.equal((await new Navegador(s).entrar(email, SENHA, de)).vai, vai, de);
  }
});

test("o limite dos formularios do site e' por pessoa, e nao de todo mundo junto", async () => {
  const mandar = (ip) => new Navegador(s, ip).mandar("/anuncie", { nome: "Pessoa de Teste", telefone: "(00) 90000-0000", mensagem: "teste" });
  const ditos = [];
  for (let i = 0; i < 9; i += 1) ditos.push((await mandar("203.0.113.90")).codigo);
  assert.equal(ditos[8], 429, String(ditos));
  assert.notEqual((await mandar("203.0.113.91")).codigo, 429);
});

test("o cadastro pela tela continua pedindo aprovacao", async () => {
  const eu = new Navegador(s, "203.0.113.92");
  const email = "novata@exemplo.com";
  assert.equal((await eu.mandar("/interna/cadastro", { nome: "Novata", email, senha: SENHA, repetida: SENHA, perfil: "ADMIN" })).vai, "/interna/login?cadastro=1");
  assert.equal((await eu.entrar(email)).vai, "/interna/login?pendente=1");
  const chefe = await pessoa(), dela = new Navegador(s);
  await dela.entrar(chefe.email);
  const [{ id }] = await s.sql("SELECT id FROM usuarios WHERE email = $1", [email]);
  await dela.mandar(`/interna/usuarios/${id}/aprovar`, { perfil: "CORRETOR" });
  assert.equal((await eu.entrar(email)).vai, "/interna");
  assert.equal((await eu.ver("/interna/usuarios")).codigo, 403, "corretor nao mexe em usuarios");
});

test("na fila de senhas, quem e' da casa passa na frente e nunca e' recusado", async () => {
  await pessoa();                                                          // deixa o endereco do banco no ambiente
  const { gerarHash, conferirSenha } = require("../lib/auth");
  const guardado = await gerarHash(SENHA), ordem = [];
  const deFora = Array.from({ length: 60 }, () => conferirSenha("errada", guardado, true).then(() => ordem.push("de fora"), () => ordem.push("recusado")));
  const daCasa = Array.from({ length: 3 }, () => conferirSenha(SENHA, guardado).then((certa) => { assert.ok(certa); ordem.push("da casa"); }));
  await Promise.all([...deFora, ...daCasa]);
  assert.equal(ordem.filter((o) => o === "recusado").length, 18, "duas por vez e quarenta esperando");
  assert.ok(ordem.filter((o) => o !== "recusado").lastIndexOf("da casa") <= 5, String(ordem));
});

// por ultimo: gasta, no processo do teste, o que o registro aceita por hora
test("uma ENXURRADA de senhas nao deixa o site lento, nem enche o registro, nem tranca quem e' da casa", async () => {
  const dona = await pessoa(), celular = new Navegador(s), aberto = new Navegador(s);
  await celular.entrar(dona.email); await celular.ver("/interna/sair"); await aberto.entrar(dona.email);
  const antes = (await s.sql("SELECT count(*)::int AS n FROM auditoria"))[0].n;
  let ligada = true, i = 0, recusados = 0;
  const estranho = async () => {
    while (ligada) {
      i += 1;
      const r = await new Navegador(s, `198.18.${i >> 8}.${i & 255}`).mandar("/interna/login",
        { email: `enxurrada${i}@exemplo.com`, senha: "errada" }, { "x-forwarded-for": `192.0.2.${100 + (i % 40)}` });
      if (r.codigo === 429) recusados += 1;
    }
  };
  const todas = Promise.all(Array.from({ length: 120 }, estranho));
  await dormir(400);
  try {
    const comeco = Date.now();
    assert.equal((await new Navegador(s).ver("/estilo.css")).codigo, 200);
    assert.equal((await new Navegador(s).ver("/")).codigo, 200);
    assert.ok(Date.now() - comeco < 1200, `as paginas esperaram ${Date.now() - comeco} ms`);
    // com a fila cheia de estranhos, quem ja' entrou por este aparelho passa na frente
    assert.equal((await celular.entrar(dona.email)).vai, "/interna");
    assert.equal((await aberto.mandar("/interna/confirmar", { senha: SENHA, de: "/interna" })).vai, "/interna");
    assert.equal((await aberto.mandar("/interna/usuarios", { nome: "Novata", email: "criada-na-enxurrada@exemplo.com", perfil: "CORRETOR" })).vai, "/interna/usuarios");
  } finally { ligada = false; await todas; }
  assert.ok(recusados > 0, "quem nao cabe na espera e' recusado");
  assert.ok((await s.sql("SELECT count(*)::int AS n FROM auditoria"))[0].n - antes <= 125, "sessenta de cada, por hora");
  // gasto o teto da hora, a tentativa contra quem tem conta continua deixando rastro
  await dormir(1100);
  for (let k = 0; k < 6; k += 1) await new Navegador(s).entrar(dona.email, "errada");
  assert.deepEqual([await contar("LOGIN RECUSADO", dona.email), await contar("LOGIN TRANCADO", dona.email)], [1, 1]);
  assert.equal((await new Navegador(s).entrar((await pessoa()).email)).vai, "/interna", "passou, e a vez volta");
});
