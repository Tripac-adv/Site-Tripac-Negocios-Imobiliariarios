"use strict";
/**
 * Banco de dados: PostgreSQL, com as tabelas criadas na subida.
 *
 * Por que as fotos ficam no banco (bytea) e nao num disco: no Render, o disco
 * do servico e trocado a cada deploy. Foto em disco sumiria no deploy seguinte,
 * que e exatamente o que nao pode acontecer com uma captacao. O banco e o unico
 * armazenamento persistente que o plano basico garante. Quando o volume crescer,
 * a troca para S3/R2 mexe so em lib/fotos.js.
 */
const { Pool } = require("pg");

/**
 * Qual banco o site usa. BANCO_URL manda; sem ela, DATABASE_URL.
 *
 * Por que duas (23/10/2026, troca do banco gratuito do Render pelo Neon): o
 * DATABASE_URL e preso ao banco do Render pelo render.yaml, e uma sincronizacao
 * do Blueprint poderia devolve-lo ao banco antigo - que o Render apaga. Com o
 * banco novo em BANCO_URL, variavel que o render.yaml nao conhece, ninguem a
 * sobrescreve; e o DATABASE_URL antigo fica de pe como ORIGEM da copia
 * (lib/copiar.js), so lido, nunca escrito.
 */
const ENDERECO = process.env.BANCO_URL || process.env.DATABASE_URL || "";

function opcoesDeConexao(endereco) {
  const precisaSsl = /render\.com|amazonaws|neon\.tech|supabase/.test(endereco || "");
  return { connectionString: endereco, ssl: precisaSsl ? { rejectUnauthorized: false } : false };
}

const pool = new Pool({ ...opcoesDeConexao(ENDERECO), max: 8 });

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS usuarios (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  nome          TEXT NOT NULL DEFAULT '',
  senha_hash    TEXT NOT NULL,
  perfil        TEXT NOT NULL DEFAULT 'ADMIN',
  ativo         BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS imoveis (
  id            TEXT PRIMARY KEY,
  codigo        TEXT UNIQUE,
  status        TEXT NOT NULL DEFAULT 'RASCUNHO',
  publico       JSONB NOT NULL DEFAULT '{}'::jsonb,
  interno       JSONB NOT NULL DEFAULT '{}'::jsonb,
  historico     JSONB NOT NULL DEFAULT '[]'::jsonb,
  criado_por    INTEGER REFERENCES usuarios(id),
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS imoveis_status ON imoveis (status);

CREATE TABLE IF NOT EXISTS fotos (
  id            TEXT PRIMARY KEY,
  imovel_id     TEXT NOT NULL REFERENCES imoveis(id) ON DELETE CASCADE,
  ordem         INTEGER NOT NULL DEFAULT 0,
  capa          BOOLEAN NOT NULL DEFAULT FALSE,
  tipo          TEXT NOT NULL DEFAULT 'image/jpeg',
  bytes         INTEGER NOT NULL DEFAULT 0,
  conteudo      BYTEA NOT NULL,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fotos_imovel ON fotos (imovel_id, ordem);

CREATE TABLE IF NOT EXISTS auditoria (
  id            SERIAL PRIMARY KEY,
  quando        TIMESTAMPTZ NOT NULL DEFAULT now(),
  usuario_id    INTEGER,
  usuario_email TEXT NOT NULL DEFAULT '',
  acao          TEXT NOT NULL,
  objeto        TEXT NOT NULL DEFAULT '',
  antes         JSONB,
  depois        JSONB,
  ip            TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS auditoria_quando ON auditoria (quando DESC);

CREATE TABLE IF NOT EXISTS contatos (
  id            SERIAL PRIMARY KEY,
  tipo          TEXT NOT NULL DEFAULT 'CONTATO',
  imovel_id     TEXT REFERENCES imoveis(id) ON DELETE SET NULL,
  nome          TEXT NOT NULL DEFAULT '',
  telefone      TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL DEFAULT '',
  mensagem      TEXT NOT NULL DEFAULT '',
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Acompanhamento dos contatos (02/12/2026). So acrescenta colunas: os contatos
-- antigos ficam como NOVO, sem perder nada.
ALTER TABLE contatos ADD COLUMN IF NOT EXISTS situacao TEXT NOT NULL DEFAULT 'NOVO';
ALTER TABLE contatos ADD COLUMN IF NOT EXISTS responsavel TEXT NOT NULL DEFAULT '';
ALTER TABLE contatos ADD COLUMN IF NOT EXISTS anotacao TEXT NOT NULL DEFAULT '';
ALTER TABLE contatos ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMPTZ;
ALTER TABLE contatos ADD COLUMN IF NOT EXISTS detalhes JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Quanto do rodape da foto o site nao mostra, em % da altura (24/12/2026): as
-- fotos da vistoria trazem data e hora carimbadas. A foto guardada nao muda.
ALTER TABLE fotos ADD COLUMN IF NOT EXISTS corte SMALLINT NOT NULL DEFAULT 0;

-- Foto fora do site, mas guardada na captacao (24/12/2026): a da fachada com o
-- numero do predio, por exemplo, serve ao escritorio e nao ao visitante.
ALTER TABLE fotos ADD COLUMN IF NOT EXISTS oculta BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS contatos_situacao ON contatos (situacao, criado_em DESC);

-- Contador de visitas (lib/visitas.js). Sem IP e sem cookie: 'visitante' e um
-- resumo que so vale no dia. Tabela nova, so acrescenta: nada existente muda.
CREATE TABLE IF NOT EXISTS visitas (
  id            BIGSERIAL PRIMARY KEY,
  quando        TIMESTAMPTZ NOT NULL DEFAULT now(),
  tipo          TEXT NOT NULL,
  caminho       TEXT NOT NULL DEFAULT '/',
  alvo          TEXT NOT NULL DEFAULT '',
  imovel        TEXT NOT NULL DEFAULT '',
  origem        TEXT NOT NULL DEFAULT '',
  dispositivo   TEXT NOT NULL DEFAULT '',
  visitante     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS visitas_quando ON visitas (quando);
CREATE INDEX IF NOT EXISTS visitas_imovel ON visitas (imovel, quando) WHERE imovel <> '';

-- Tentativas de entrar (24/12/2026), contadas no banco: valem com o servico
-- reiniciado e com mais de uma copia dele. Nunca a senha. Some depois de um dia.
-- 'aparelho' e' a conta a que ela pertence (auth.entrar); vazio, a dos estranhos.
CREATE TABLE IF NOT EXISTS tentativas (
  id            BIGSERIAL PRIMARY KEY,
  quando        TIMESTAMPTZ NOT NULL DEFAULT now(),
  email         TEXT NOT NULL DEFAULT '',
  aparelho      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS tentativas_quem ON tentativas (email, aparelho, quando);
CREATE INDEX IF NOT EXISTS tentativas_quando ON tentativas (quando);

-- Quem ve o modulo Tripac Imoveis (24/12/2026, lib/gestao.js): '' nao ve, 'TUDO', ou
-- 'SEM_CONTATO' (sem CPF, telefone e e-mail). So acrescenta: ninguem comeca vendo.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS gestao TEXT NOT NULL DEFAULT '';
`;

async function preparar() {
  await pool.query(ESQUEMA);
}

module.exports = { pool, preparar, opcoesDeConexao, ENDERECO };
