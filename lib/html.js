"use strict";
/**
 * As paginas. Sem motor de template: string com escape em todo valor.
 *
 * Dois desenhos, de proposito: a AREA INTERNA (captacao pelo celular) fica com
 * o leiaute dela, que funciona e que quem capta ja conhece; o SITE PUBLICO tem
 * o desenho da vitrine, com o logo da Tripac. Nada do que e interno aparece
 * aqui: as paginas publicas so recebem o que passou por modelo.paraOPublico().
 */
const fs = require("fs");
const path = require("path");
const { moeda } = require("./modelo");
const empresa = require("./empresa");
const fotosLeves = require("./fotos-leves");
const gestao = require("./gestao");

const WHATSAPP = empresa.whatsapp;

function linkWhatsApp(mensagem) {
  if (!WHATSAPP) return "";
  return "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(mensagem);
}

function e(valor) {
  return String(valor === undefined || valor === null ? "" : valor)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * A foto da cidade no alto da pagina inicial. Mora em public/img/caragua.jpg;
 * o credito (exigido por foto de licenca livre) vai em public/img/caragua.txt.
 * Sem o arquivo, a capa usa a foto do imovel mais recente - e, sem nenhuma
 * foto, um fundo da marca. Desenho imitando foto, nunca mais.
 */
/**
 * O endereco de cada arquivo leva a impressao digital do conteudo
 * (/vitrine.css?v=3f9a1c2b). O servidor manda o navegador guardar os arquivos
 * por 1 hora; com o mesmo nome, o Safari que ja tinha aberto o site juntou a
 * pagina NOVA com o visual ANTIGO guardado - "tudo bugado" no Safari e normal
 * no Chrome, em 22/10/2026. Com a impressao no endereco, arquivo novo e
 * endereco novo, e nenhum navegador usa o velho.
 */
const crypto = require("crypto");
const PASTA_PUBLICA = path.join(__dirname, "..", "public");
function versionado(arquivo) {
  try {
    const conteudo = fs.readFileSync(path.join(PASTA_PUBLICA, arquivo));
    return "/" + arquivo + "?v=" + crypto.createHash("md5").update(conteudo).digest("hex").slice(0, 10);
  } catch { return "/" + arquivo; }
}
const ARQUIVO = {
  estilo: versionado("estilo.css"), vitrine: versionado("vitrine.css"),
  vitrineJs: versionado("vitrine.js"), captacao: versionado("captacao.js"),
  equipe: versionado("equipe.js"), aparelho: versionado("aparelho.js"),
};

const PASTA_IMG = path.join(__dirname, "..", "public", "img");
const FOTO_CIDADE = fs.existsSync(path.join(PASTA_IMG, "caragua.jpg")) ? "/img/caragua.jpg" : "";
const CREDITO_CIDADE = fs.existsSync(path.join(PASTA_IMG, "caragua.txt"))
  ? fs.readFileSync(path.join(PASTA_IMG, "caragua.txt"), "utf8").trim() : "";

/* ------------------------------------------------ pequenas ajudas */

/**
 * <img> de foto de imovel no tamanho certo para a tela (02/12/2026): o
 * navegador escolhe na lista (srcset) pela largura em que a foto aparece
 * (sizes). 'atributos' vai cru: so texto fixo do proprio codigo.
 */
function imagemDeFoto(foto, alt, sizes, atributos) {
  return `<img src="${e(fotosLeves.url(foto, 800))}" srcset="${e(fotosLeves.srcset(foto))}" sizes="${sizes}" alt="${e(alt)}"${atributos || ""}>`;
}

/** Titulo escapado, com o codigo "(AP-001)" sem quebrar no hifen (24/12/2026). */
function semQuebrarCodigo(titulo) {
  return e(titulo).replace(/\([A-Z]{2}-\d{3}\)/, '<span class="junto">$&</span>');
}

/** "SALA COMERCIAL" -> "Sala comercial". */
function escrito(valor) {
  const t = String(valor || "").trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function finalidadeEscrita(finalidade) {
  const f = String(finalidade || "");
  if (/ALUGAR/.test(f) && /VENDER/.test(f)) return "Aluguel ou venda";
  return /ALUGAR/.test(f) ? "Para alugar" : /VENDER/.test(f) ? "À venda" : "";
}

/**
 * O nome do imovel numa frase, para titulo e para o texto alternativo das fotos
 * ("Apartamento em Martim de Sa, Caraguatatuba"). Foto com alt="" e foto que o
 * leitor de tela anuncia como "imagem" e o Google nao sabe do que e.
 */
function nomeDoImovel(imovel) {
  if (imovel.titulo) return imovel.titulo;
  const onde = [imovel.bairro, imovel.cidade].filter(Boolean).join(", ");
  return escrito(imovel.tipo || "Imóvel") + (onde ? " em " + onde : "");
}

function capaDe(imovel) {
  const fotos = imovel.fotos || [];
  return fotos.find((f) => f.capa) || fotos[0];
}

function precoPrincipal(imovel) {
  if (imovel.valor_aluguel) return { valor: moeda(imovel.valor_aluguel), sufixo: "/mês" };
  if (imovel.valor_venda) return { valor: moeda(imovel.valor_venda), sufixo: "" };
  return { valor: WHATSAPP ? "Valor pelo WhatsApp" : "Consulte", sufixo: "" };
}

/**
 * O que ja vem no aluguel, para o cartao: o campo "incluso" da captacao ou, sem
 * ele, a frase que a descricao ja traz ("No aluguel já estão incluídos o IPTU, a
 * água e a luz." -> "IPTU, água e luz incluídos"). Outra redacao nao casa, e o
 * cartao fica sem a linha: melhor faltar do que afirmar errado.
 */
function noAluguel(imovel) {
  if (imovel.incluso) return imovel.incluso;
  const m = /No aluguel já estão incluídos ([^.]+)\./.exec(imovel.descricao || "");
  if (!m) return "";
  return m[1].replace(/(^|, | e )(?:os|as|o|a) /g, "$1") + " incluídos";
}

/** "para alugar" ou "para alugar e comprar", conforme a casa venda ou nao. */
const PARA = empresa.vende ? "para alugar e comprar" : "para alugar";
const SERVICOS = empresa.vende ? "Locação, venda e administração" : "Locação e administração";

/**
 * Aviso de recesso nos formularios (24/12/2026): aparece e some sozinho nas
 * datas de empresa.recesso, no fuso de Sao Paulo.
 */
function avisoDeRecesso(agora) {
  const m = /^(\d{4}-\d{2}-\d{2}):(\d{4}-(\d{2})-(\d{2}))$/.exec(empresa.recesso || "");
  if (!m) return "";
  const hoje = (agora || new Date()).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  if (hoje < m[1] || hoje >= m[2]) return "";
  const meses = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  return `<p class="recesso" role="note">Estamos em recesso. Os contatos serão respondidos a partir de ${Number(m[4])} de ${meses[Number(m[3]) - 1]}.</p>`;
}

/** Icones de linha, desenhados aqui: nada de biblioteca de fora (a CSP nao deixa, e nao precisa). */
const ICONE = {
  dorm: '<path d="M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 14h18M6 10V7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3M3 18v2M21 18v2"/>',
  banho: '<path d="M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-3zM6 12V6a2 2 0 0 1 4 0M7 19l-1 2M17 19l1 2"/>',
  vaga: '<path d="M5 16V11l2-5h10l2 5v5M5 16h14M5 16v2M19 16v2M7.5 13h.01M16.5 13h.01"/>',
  area: '<path d="M4 4h16v16H4zM4 9h3M4 14h3M9 4v3M14 4v3"/>',
  local: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  zap: '<path d="M20 11.5A8.5 8.5 0 0 1 7.6 19L3 20.5l1.5-4.4A8.5 8.5 0 1 1 20 11.5z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 1c-1.2-.5-2.4-1.7-2.9-2.9l1-1-1-2L9 8.5z"/>',
  escudo: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  chave: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>',
  conversa: '<path d="M4 5h16v11H9l-5 4V5z"/><path d="M8 10h8M8 13h5"/>',
  seta: '<path d="M5 12h14M13 6l6 6-6 6"/>',
};
function icone(nome, classe) {
  return `<svg class="icone ${classe || ""}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONE[nome]}</svg>`;
}

function tracos(imovel) {
  return [
    imovel.dormitorios && [icone("dorm"), imovel.dormitorios + (Number(imovel.dormitorios) === 1 ? " dorm." : " dorms.")],
    imovel.banheiros && [icone("banho"), imovel.banheiros + (Number(imovel.banheiros) === 1 ? " banh." : " banhs.")],
    imovel.vagas && [icone("vaga"), imovel.vagas + (Number(imovel.vagas) === 1 ? " vaga" : " vagas")],
    imovel.area && [icone("area"), imovel.area + " m²"],
  ].filter(Boolean);
}

/* ------------------------------------------------ etiquetas do WhatsApp/Google */

/**
 * As etiquetas que o WhatsApp, o Facebook e o Google leem quando alguem cola o
 * link: sem elas, o link do imovel chega no WhatsApp sem foto e sem titulo.
 * Pedem endereco completo (https://...), por isso 'social.url' e 'social.imagem'
 * ja chegam absolutos. Sem foto, vai o logo (social.site + /marca/compartilhar.jpg).
 */
function etiquetasSociais(social, titulo, descricao) {
  if (!social || !social.url) return "";
  const texto = descricao || `${SERVICOS} de imóveis em ${empresa.cidade} e região.`;
  const imagem = social.imagem || (social.site ? social.site + "/marca/compartilhar.jpg" : "");
  return `
<link rel="canonical" href="${e(social.url)}">
<meta property="og:site_name" content="${e(empresa.nome)}">
<meta property="og:locale" content="pt_BR">
<meta property="og:type" content="website">
<meta property="og:title" content="${e(titulo)}">
<meta property="og:description" content="${e(texto)}">
<meta property="og:url" content="${e(social.url)}">${imagem ? `
<meta property="og:image" content="${e(imagem)}">
<meta property="og:image:alt" content="${e(titulo)}">` : ""}
<meta name="twitter:card" content="${imagem ? "summary_large_image" : "summary"}">
<meta name="twitter:title" content="${e(titulo)}">
<meta name="twitter:description" content="${e(texto)}">`;
}

/* ------------------------------------------------ o leiaute */

function pagina(opcoes) {
  return opcoes.interna ? paginaInterna(opcoes) : paginaPublica(opcoes);
}

/** A area interna, como sempre foi: quem capta pelo celular ja conhece esta tela. */
function paginaInterna({ titulo, corpo, usuario }) {
  return `<!doctype html>
<html lang="pt-BR"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>${e(titulo)} · ${e(empresa.nome)}</title>
<meta name="description" content="${SERVICOS} de imóveis em ${e(empresa.cidade)} e região.">
<link rel="icon" href="/marca/favicon-32.png">
<link rel="stylesheet" href="${ARQUIVO.estilo}">${usuario ? `
<script src="${ARQUIVO.equipe}" defer></script>` : ""}
</head><body class="interna">
<header class="topo">
  <a class="marca" href="/interna">TRIPAC<span> · Área interna</span></a>
  <nav>
    <a href="/interna">Captações</a><a href="/interna/contatos">Contatos</a>${gestao.podeVer(usuario) ? `<a href="${gestao.RAIZ}">Tripac Imóveis</a>` : ""}${usuario && usuario.perfil === "ADMIN" ? '<a href="/interna/visitas">Visitas</a><a href="/interna/usuarios">Usuários</a>' : ""}<a href="/" target="_blank" rel="noopener">Ver o site</a><a href="/interna/sair">Sair</a>
  </nav>
  ${usuario ? `<a class="quem" href="/interna/senha" title="Minha conta: trocar a senha">${e(usuario.nome || usuario.email)} · minha conta</a>` : ""}
</header>
<main id="conteudo">${corpo}</main>
<footer>
  <p>${e(empresa.nome)} · ${e(empresa.cidade)}/${e(empresa.uf)}</p>
</footer>
</body></html>`;
}

function paginaPublica({ titulo, corpo, descricao, social, ativo, semTituloDaMarca, classe }) {
  const item = (href, texto, chave) =>
    `<a href="${href}"${ativo === chave ? ' aria-current="page"' : ""}>${texto}</a>`;
  const contato = [
    WHATSAPP && `<a href="${e(linkWhatsApp("Olá! Vim pelo site da Tripac."))}" target="_blank" rel="noopener">${icone("zap")} ${e(empresa.telefone)}</a>`,
    empresa.email && `<a href="mailto:${e(empresa.email)}">${e(empresa.email)}</a>`,
    empresa.instagram && `<a href="https://instagram.com/${e(empresa.instagram)}" target="_blank" rel="noopener">@${e(empresa.instagram)}</a>`,
    empresa.endereco && `<span class="rodape-endereco">${e(empresa.endereco)}, ${e(empresa.cidade)}, ${e(empresa.uf)}${empresa.cep ? `, CEP ${e(empresa.cep.replace(/^(\d{2})(\d{3}-)/, "$1.$2"))}` : ""}</span>`,
  ].filter(Boolean);
  return `<!doctype html>
<html lang="pt-BR"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${e(semTituloDaMarca ? titulo : titulo + " · " + empresa.nome)}</title>
<meta name="description" content="${e(descricao || `Casas, apartamentos e imóveis comerciais ${PARA} em ${empresa.cidade} e região.`)}">${etiquetasSociais(social, titulo, (social && social.descricao) || descricao)}
<meta name="theme-color" content="#6E5446">
<meta name="google-site-verification" content="KQT0hegm85BiOWcwrNdVYeWZmOJV4sKUBn7e1SL3sUc">
<link rel="icon" href="/marca/favicon-32.png">
<link rel="apple-touch-icon" href="/marca/icone-180.png">
<link rel="stylesheet" href="${ARQUIVO.vitrine}">
<script src="${ARQUIVO.vitrineJs}" defer></script>
</head><body class="publico${classe ? " " + e(classe) : ""}">
<a class="pular-conteudo" href="#conteudo">Pular para o conteúdo</a>
<header class="cabecalho">
  <div class="cabecalho-dentro">
    <a class="logo" href="/" aria-label="${e(empresa.nome)}, página inicial">
      <img src="/marca/casa.png" alt="" width="52" height="49">
      <span><strong>${e(empresa.marca)}</strong><small>${e(empresa.complemento)}</small></span>
    </a>
    <nav class="menu" aria-label="Principal">
      ${item("/alugar", "Alugar", "alugar")}
      ${empresa.vende ? item("/comprar", "Comprar", "comprar") : ""}
      ${item("/administracao", "Administração", "administracao")}
      <a class="menu-tripac" href="/#quem-somos">A Tripac</a>
      <a class="menu-anuncie" href="/anuncie"${ativo === "anuncie" ? ' aria-current="page"' : ""}>Anuncie<span class="menu-extra"> seu imóvel</span></a>
      <a class="menu-entrar" href="/interna" title="Área interna da equipe Tripac">Entrar</a>
    </nav>
  </div>
</header>
<main id="conteudo">${corpo}</main>
<footer class="rodape">
  <div class="rodape-dentro">
    <div class="rodape-marca">
      <img src="/marca/logo-branco.png" alt="${e(empresa.nome)}" width="120" height="156">
      <p>${SERVICOS} de imóveis em ${e(empresa.cidade)} e região.</p>
    </div>
    <div>
      <h2>Imóveis</h2>
      <a href="/alugar">Para alugar</a>
      ${empresa.vende ? '<a href="/comprar">À venda</a>' : ""}
      <a href="/anuncie">Anunciar meu imóvel</a>
      <a href="/administracao">Administração de imóveis</a>
      <a class="rodape-equipe" href="/interna">Área interna</a>
    </div>
    <div>
      <h2>Contato</h2>
      ${contato.join("\n      ") || "<span>Em breve.</span>"}
    </div>
  </div>
  <div class="rodape-legal">
    <p>${e(empresa.nome)} · CNPJ ${e(empresa.cnpj)} · CRECI/SP ${e(empresa.creciEmpresa)}
      · Responsável: ${e(empresa.responsavel)}, CRECI/SP ${e(empresa.creciResponsavel)}</p>
    <p><a href="/privacidade">Política de privacidade</a> · <a href="/interna">Área interna</a>${CREDITO_CIDADE
      ? ` · Foto de ${e(empresa.cidade)}: ${e(CREDITO_CIDADE)}` : ""}</p>
  </div>
</footer>${WHATSAPP ? `
<a class="whats-flutuante" href="${e(linkWhatsApp("Olá! Vim pelo site da Tripac."))}" target="_blank" rel="noopener"
   aria-label="Falar com a Tripac pelo WhatsApp">${icone("zap")}<span>WhatsApp</span></a>` : ""}
</body></html>`;
}

/* ------------------------------------------------ busca */

/** As opcoes dos filtros saem do que esta no ar: nunca oferecer bairro sem imovel. */
function opcoesDaBusca(imoveis) {
  const unicos = (campo) => [...new Set(imoveis.map((i) => String(i[campo] || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
  return { bairros: unicos("bairro"), tipos: unicos("tipo"),
    // Sem nenhum valor publicado, filtrar ou ordenar por valor so daria lista vazia.
    temValor: imoveis.some((i) => Number(i.valor_aluguel) || Number(i.valor_venda)) };
}

function selecao(nome, rotulo, valores, atual, primeiro, mostrar) {
  return `<label class="campo"><span>${rotulo}</span><select name="${nome}">
    ${primeiro === null ? "" : `<option value="">${primeiro}</option>`}
    ${valores.map((v) => {
      const [valor, texto] = Array.isArray(v) ? v : [v, mostrar ? mostrar(v) : v];
      return `<option value="${e(valor)}"${String(atual || "") === String(valor) ? " selected" : ""}>${e(texto)}</option>`;
    }).join("")}
  </select></label>`;
}

const DORMITORIOS = [["1", "1 ou mais"], ["2", "2 ou mais"], ["3", "3 ou mais"], ["4", "4 ou mais"]];
const ORDENS = [["recentes", "Mais recentes"], ["menor", "Menor valor"], ["maior", "Maior valor"]];

function formularioDeBusca({ acao, filtros, opcoes, naCapa }) {
  const f = filtros || {};
  const finalidade = naCapa && empresa.vende ? `
    <fieldset class="abas-busca"><legend class="so-leitor">O que você procura</legend>
      <label><input type="radio" name="f" value="alugar"${f.f !== "comprar" ? " checked" : ""}><span>Alugar</span></label>
      <label><input type="radio" name="f" value="comprar"${f.f === "comprar" ? " checked" : ""}><span>Comprar</span></label>
    </fieldset>` : "";
  return `<form class="busca${naCapa ? " busca-capa" : ""}" method="get" action="${e(acao)}" role="search">${finalidade}
    <div class="busca-campos">
      ${selecao("tipo", "Tipo", opcoes.tipos, f.tipo, "Todos os tipos", escrito)}
      ${selecao("bairro", "Bairro", opcoes.bairros, f.bairro, "Todos os bairros")}
      ${selecao("dorm", "Dormitórios", DORMITORIOS, f.dorm, "Qualquer")}
      ${opcoes.temValor ? `<label class="campo"><span>Valor até</span><input name="ate" inputmode="numeric" placeholder="R$" value="${e(f.ate || "")}"></label>` : ""}
      ${naCapa || !opcoes.temValor ? "" : selecao("ordem", "Ordenar", ORDENS, f.ordem || "recentes", null)}
      <button class="botao primario">Buscar</button>
    </div>
  </form>`;
}

/* ------------------------------------------------ cartao */

function cartaoImovel(imovel) {
  const capa = capaDe(imovel);
  const preco = precoPrincipal(imovel);
  const quantas = (imovel.fotos || []).length;
  const incluso = noAluguel(imovel);
  return `<a class="cartao" href="/imovel/${e(encodeURIComponent(imovel.codigo))}">
    <div class="cartao-foto">
      ${capa ? imagemDeFoto(capa, nomeDoImovel(imovel), "(max-width: 700px) 100vw, 400px", ' loading="lazy"')
             : `<div class="sem-foto"><img src="/marca/casa.png" alt="" width="60"><span>Fotos em breve</span></div>`}
      <span class="selo">${e(finalidadeEscrita(imovel.finalidade))}</span>
      ${quantas > 1 ? `<span class="contagem-fotos">${quantas} fotos</span>` : ""}
    </div>
    <div class="cartao-dados">
      <p class="cartao-onde">${icone("local")} ${e([imovel.bairro, imovel.cidade].filter(Boolean).join(", "))}${nomeDoImovel(imovel).includes(imovel.codigo) ? "" : `<span class="cartao-codigo">${e(imovel.codigo)}</span>`}</p>
      <h3>${semQuebrarCodigo(nomeDoImovel(imovel))}</h3>
      <ul class="tracos">${tracos(imovel).map(([i, t]) => `<li>${i}${e(t)}</li>`).join("")}</ul>
      <p class="cartao-preco"><strong>${e(preco.valor)}</strong>${preco.sufixo ? `<span>${preco.sufixo}</span>` : ""}</p>
      ${incluso ? `<p class="cartao-incluso">${e(incluso)}</p>` : ""}
      ${imovel.valor_aluguel && imovel.valor_venda ? `<p class="cartao-venda">Venda: ${e(moeda(imovel.valor_venda))}</p>` : ""}
    </div></a>`;
}

function semResultado(busca, acao) {
  return `<div class="vazio">
    <img src="/marca/casa.png" alt="" width="56">
    <h3>${busca ? "Nenhum imóvel com esses filtros agora" : "Novos imóveis chegando"}</h3>
    <p>${busca ? "Tente tirar um filtro, ou conte o que você procura: a Tripac avisa quando entrar." :
      "Estamos captando. Conte o que você procura e avisamos quando entrar."}</p>
    <p class="vazio-acoes">${busca ? `<a class="botao contorno" href="${e(acao)}">Ver todos</a>` : ""}
      ${WHATSAPP ? `<a class="botao whats" href="${e(linkWhatsApp("Olá! Estou procurando um imóvel em Caraguatatuba e gostaria de ajuda."))}" target="_blank" rel="noopener">${icone("zap")} Falar com a Tripac</a>` : ""}</p>
  </div>`;
}

/* ------------------------------------------------ pagina inicial */

/**
 * O carrossel do alto da pagina (ideia do Rone, 22/10/2026: "tipo Amazon quando
 * aparecem os filmes em destaque, em vez de uma foto parada"). Ate 6 imoveis
 * COM foto, primeiro os para alugar; cada um com bairro, nome, preco e o link
 * para a pagina dele. Sem vitrine.js ainda funciona: os slides sao uma faixa
 * de arrastar (scroll-snap). Com menos de um imovel com foto, devolve "" e a
 * pagina usa a capa parada.
 */
function carrosselDeDestaques(imoveis, opcoes) {
  const carrossel = carrosselDeFotos(imoveis, true);
  if (!carrossel) return "";
  return `${carrossel}
    <section class="busca-faixa">
      <div class="busca-faixa-dentro">
        <h1>Aluguel e administração de imóveis em ${e(empresa.cidade)}</h1>
        ${formularioDeBusca({ acao: "/buscar", opcoes, naCapa: true })}
      </div>
    </section>`;
}

/**
 * So a faixa de fotos, para a abertura do site e para o alto de /alugar e
 * /comprar (18/11/2026). 'comDono' poe na frente o quadro do proprietario
 * (24/12/2026): captar administracao e o foco da casa. Os imoveis com mais
 * dormitorios vem primeiro.
 */
function carrosselDeFotos(imoveis, comDono) {
  const comFoto = imoveis.filter((i) => capaDe(i))
    .sort((a, b) => (Number(b.dormitorios) || 0) - (Number(a.dormitorios) || 0));
  const destaques = [
    ...comFoto.filter((i) => /ALUGAR/.test(i.finalidade)),
    ...comFoto.filter((i) => !/ALUGAR/.test(i.finalidade)),
  ].slice(0, 6);
  if (!destaques.length) return "";
  // Com poucos imoveis no ar, o carrossel passa pelas fotos de cada um (18/11/2026,
  // pedido do Allan: "era pra ter um carrossel de fotos" na abertura). Ate 8 slides,
  // repartidos entre os imoveis, sempre a capa primeiro.
  const porImovel = Math.max(1, Math.floor(8 / destaques.length));
  const quadros = [];
  for (const i of destaques) {
    const capa = capaDe(i);
    const fotos = [capa, ...(i.fotos || []).filter((f) => f.id !== capa.id)].slice(0, porImovel);
    for (const foto of fotos) quadros.push({ i, foto });
  }
  if (comDono) quadros.unshift({ dono: true });
  const varios = quadros.length > 1;
  const slides = quadros.map(({ i, foto, dono }, n) => {
    if (dono) return `<article class="slide slide-dono" id="destaque-1" aria-roledescription="slide" aria-label="1 de ${quadros.length}: para proprietários">
      <div class="slide-texto">
        <p class="sobretitulo claro">Para proprietários</p>
        <h2>Você é dono de um imóvel em ${e(empresa.cidade)}?</h2>
        <p class="slide-detalhes">A Tripac cuida do aluguel: anúncio, contrato, cobrança e repasse, com recibo.</p>
        <a class="botao claro" href="/administracao#quero-administracao">Quero que a Tripac administre ${icone("seta")}</a>
      </div>
    </article>`;
    const preco = precoPrincipal(i);
    const detalhes = [
      preco.valor + preco.sufixo,
      i.dormitorios && i.dormitorios + (Number(i.dormitorios) === 1 ? " dormitório" : " dormitórios"),
      i.area && i.area + " m²",
    ].filter(Boolean).join(" · ");
    return `<article class="slide" id="destaque-${n + 1}" aria-roledescription="slide" aria-label="${n + 1} de ${quadros.length}: ${e(nomeDoImovel(i))}">
      ${imagemDeFoto(foto, nomeDoImovel(i), "100vw", n ? ' loading="lazy"' : ' fetchpriority="high"')}
      <div class="slide-texto">
        <p class="sobretitulo claro">${e(finalidadeEscrita(i.finalidade))} · ${e(i.bairro || empresa.cidade)}</p>
        <h2>${semQuebrarCodigo(nomeDoImovel(i))}</h2>
        <p class="slide-detalhes">${e(detalhes)}</p>
        <a class="botao claro" href="/imovel/${e(encodeURIComponent(i.codigo))}">Ver imóvel ${icone("seta")}</a>
      </div>
    </article>`;
  }).join("");
  return `<section class="destaques" aria-roledescription="carrossel" aria-label="Imóveis em destaque" data-carrossel>
      <div class="slides" tabindex="0">${slides}</div>
      ${varios ? `<button type="button" class="seta-carrossel anterior" aria-label="Foto anterior" data-ir="-1">‹</button>
      <button type="button" class="seta-carrossel proxima" aria-label="Próxima foto" data-ir="1">›</button>
      <div class="pontos" role="group" aria-label="Escolher foto">${quadros.map((_, n) =>
        `<a href="#destaque-${n + 1}" data-ponto="${n}" aria-label="Foto ${n + 1}"${n ? "" : ' aria-current="true"'}></a>`).join("")}
        <button type="button" class="pausar" data-pausar aria-label="Pausar a troca automática">❚❚</button></div>` : ""}
    </section>`;
}

function paginaInicial(imoveis, social) {
  const opcoes = opcoesDaBusca(imoveis);
  const comFoto = imoveis.find((i) => capaDe(i));
  const fotoCapa = FOTO_CIDADE || (comFoto ? capaDe(comFoto).url : "");
  const locacoes = imoveis.filter((i) => /ALUGAR/.test(i.finalidade));
  const vendas = imoveis.filter((i) => /VENDER/.test(i.finalidade));
  const secao = (id, sobre, tituloSecao, lista, link, rotulo) => `
    <section class="secao" aria-labelledby="${id}">
      <div class="secao-cabecalho">
        <div><p class="sobretitulo">${sobre}</p><h2 id="${id}">${tituloSecao}</h2></div>
        <a class="link-seta" href="${link}">${rotulo} ${icone("seta")}</a>
      </div>
      ${lista.length ? `<div class="grade">${lista.slice(0, 6).map(cartaoImovel).join("")}</div>` : semResultado(false, link)}
    </section>`;
  return pagina({
    titulo: `Imobiliária em ${empresa.cidade}: aluguel e administração | Tripac`, semTituloDaMarca: true, social,
    descricao: `Casas, apartamentos e imóveis comerciais ${PARA} em ${empresa.cidade} e região, e administração completa para o proprietário.`,
    corpo: `${social && social.site ? dadosParaOGoogle(social.site) : ""}${carrosselDeDestaques(imoveis, opcoes) || `
    <section class="capa${fotoCapa ? "" : " capa-marca"}">
      ${fotoCapa ? `<img class="capa-foto" src="${e(fotoCapa)}" alt="" fetchpriority="high">` : ""}
      <div class="capa-dentro">
        <p class="sobretitulo claro">${e(empresa.cidade)} · Litoral Norte de São Paulo</p>
        <h1>Aluguel e administração de imóveis em ${e(empresa.cidade)}</h1>
        <p class="capa-texto">Casas, apartamentos e imóveis comerciais ${PARA}, com atendimento de quem conhece cada um deles.</p>
        ${formularioDeBusca({ acao: "/buscar", opcoes, naCapa: true })}
      </div>
    </section>`}

    <div class="selos-confianca">
      <div>${icone("escudo")}<p><strong>Imóveis conferidos</strong><span>documentação vista antes de anunciar</span></p></div>
      <div>${icone("chave")}<p><strong>Administração completa</strong><span>cobrança, repasse e reajuste</span></p></div>
      <div>${icone("conversa")}<p><strong>Atendimento direto</strong><span>quem atende conhece o imóvel</span></p></div>
    </div>

    ${secao("titulo-alugar", "Locação", "Imóveis para alugar", locacoes, "/alugar", "Ver todos para alugar")}
    ${empresa.vende && vendas.length ? secao("titulo-comprar", "Venda", "Imóveis à venda", vendas, "/comprar", "Ver todos à venda") : ""}
    ${secaoBairros(imoveis)}
    ${secaoComoFunciona(opcoes.temValor)}
    ${secaoPerguntas()}

    <section class="quem-somos" id="quem-somos">
      <div class="quem-somos-texto">
        <p class="sobretitulo">A Tripac</p>
        <h2>Imobiliária de ${e(empresa.cidade)}, do anúncio à entrega das chaves.</h2>
        <p>A ${e(empresa.nome)} cuida da locação${empresa.vende ? ", da venda" : ""} e da administração de imóveis em ${e(empresa.cidade)} e região.
          Para quem aluga, acompanha a visita e confere a documentação. Para o proprietário, cuida do anúncio,
          do contrato, da cobrança, do repasse e do reajuste.</p>
        <p class="assinatura">CRECI/SP ${e(empresa.creciEmpresa)} · Responsável: ${e(empresa.responsavel)}, CRECI/SP ${e(empresa.creciResponsavel)}</p>
      </div>
      <img src="/marca/logo.png" alt="${e(empresa.nome)}" width="200" height="261" loading="lazy">
    </section>

    <section class="convite">
      <div>
        <p class="sobretitulo claro">Para proprietários</p>
        <h2>É dono de um imóvel e quer ${empresa.vende ? "alugar ou vender" : "alugar"}?</h2>
        <p>A Tripac avalia, fotografa, anuncia e cuida do contrato. Você acompanha tudo.</p>
      </div>
      <a class="botao claro" href="/anuncie">Anunciar meu imóvel ${icone("seta")}</a>
    </section>`,
  });
}

/* ------------------------------------------------ blocos da pagina inicial */

/** Bairros com imovel no ar, do que tem mais para o que tem menos: "explore por bairro". */
function secaoBairros(imoveis) {
  const conta = new Map();
  for (const i of imoveis) {
    if (!i.bairro) continue;
    const c = conta.get(i.bairro) || { alugar: 0, comprar: 0, foto: null };
    if (/ALUGAR/.test(i.finalidade)) c.alugar += 1;
    if (/VENDER/.test(i.finalidade)) c.comprar += 1;
    if (!c.foto && capaDe(i)) c.foto = capaDe(i);
    conta.set(i.bairro, c);
  }
  const bairros = [...conta.entries()].sort((a, b) => (b[1].alugar + b[1].comprar) - (a[1].alugar + a[1].comprar)).slice(0, 8);
  if (bairros.length < 2) return "";
  return `<section class="secao" aria-labelledby="titulo-bairros">
    <div class="secao-cabecalho"><div><p class="sobretitulo">${e(empresa.cidade)} e região</p>
      <h2 id="titulo-bairros">Explore por bairro</h2></div></div>
    <div class="bairros">${bairros.map(([nome, c]) => {
      const total = c.alugar + c.comprar;
      return `<a class="bairro${c.foto ? "" : " sem-foto-bairro"}" href="/bairro/${e(slug(nome))}">
        ${c.foto ? imagemDeFoto(c.foto, "", "(max-width: 700px) 50vw, 300px", ' loading="lazy"') : ""}
        <span><strong>${e(nome)}</strong><small>${total === 1 ? "1 imóvel" : total + " imóveis"}</small></span></a>`;
    }).join("")}</div>
  </section>`;
}

function secaoComoFunciona(temValor) {
  const lista = (passos) => `<ol>${passos.map(([t, d]) => `<li><strong>${t}</strong><span>${d}</span></li>`).join("")}</ol>`;
  return `<section class="secao como-funciona" aria-labelledby="titulo-como">
    <div class="secao-cabecalho"><div><p class="sobretitulo">Como funciona</p>
      <h2 id="titulo-como">Simples para quem procura e para quem anuncia</h2></div></div>
    <div class="como-colunas">
      <div><h3>${empresa.vende ? "Para alugar ou comprar" : "Para alugar"}</h3>${lista([
        ["Encontre", temValor ? "Filtre por bairro, tipo, dormitórios e valor." : "Filtre por bairro, tipo e dormitórios."],
        ["Visite", "Agende pelo site ou pelo WhatsApp; um corretor acompanha você."],
        ["Feche", "Documentos e garantia conferidos, contrato assinado e chaves na mão."]])}</div>
      <div><h3>Para proprietários</h3>${lista([
        ["Anuncie", "Avaliamos e fotografamos o imóvel, com a sua autorização."],
        ["Selecionamos", "Atendemos os interessados e analisamos a garantia de quem vai alugar."],
        ["Administramos", "Cobrança, repasse e reajuste todo mês, com prestação de contas."]])}
        <a class="link-seta" href="/administracao">Conheça a administração ${icone("seta")}</a></div>
    </div>
  </section>`;
}

function secaoPerguntas() {
  const perguntas = [
    ["O que preciso para alugar?", "Documento com foto, CPF, comprovante de renda e de endereço, e uma garantia aceita pelo proprietário. A Tripac confere tudo antes do contrato."],
    ["Quais garantias são aceitas?", "Em geral seguro fiança, caução ou fiador. Cada anúncio diz quais o proprietário aceita; na dúvida, pergunte pelo WhatsApp."],
    ["Como agendo uma visita?", "Na página do imóvel, em \"Agendar visita\", ou pelo botão do WhatsApp. Combinamos o dia e o horário com você."],
    ["O aluguel já inclui condomínio e IPTU?", "Depende do imóvel. O anúncio diz quando o aluguel já inclui IPTU, água ou luz; na dúvida, pergunte pelo WhatsApp."],
    ["Quero anunciar meu imóvel. Como começa?", "Pelo \"Anuncie seu imóvel\" ou pelo WhatsApp. Fazemos a avaliação e só anunciamos com a sua autorização por escrito."],
    ["A Tripac administra o aluguel?", "Sim: cobrança, repasse ao proprietário, reajuste anual e acompanhamento do contrato até a entrega das chaves."],
  ];
  return `<section class="secao perguntas" aria-labelledby="titulo-perguntas">
    <div class="secao-cabecalho"><div><p class="sobretitulo">Dúvidas</p>
      <h2 id="titulo-perguntas">Perguntas frequentes</h2></div></div>
    <div class="perguntas-lista">${perguntas.map(([p, r]) => `<details><summary>${e(p)}</summary><p>${e(r)}</p></details>`).join("")}</div>
  </section>`;
}

/* ------------------------------------------------ listas */

function listaPublica({ titulo, subtitulo, imoveis, total, filtros, opcoes, acao, paginaAtual, paginas, social, ativo }) {
  const algumFiltro = ["tipo", "bairro", "dorm", "ate", "q"].some((c) => filtros[c]);
  const linkDaPagina = (n) => {
    const q = new URLSearchParams();
    for (const [c, v] of Object.entries(filtros)) if (v) q.set(c, v);
    if (n > 1) q.set("pagina", n);
    const s = q.toString();
    return acao + (s ? "?" + s : "");
  };
  const paginacao = paginas > 1 ? `<nav class="paginacao" aria-label="Páginas">
    ${paginaAtual > 1 ? `<a href="${e(linkDaPagina(paginaAtual - 1))}" rel="prev">Anterior</a>` : ""}
    ${Array.from({ length: paginas }, (_, i) => i + 1).map((n) => n === paginaAtual
      ? `<span aria-current="page">${n}</span>` : `<a href="${e(linkDaPagina(n))}">${n}</a>`).join("")}
    ${paginaAtual < paginas ? `<a href="${e(linkDaPagina(paginaAtual + 1))}" rel="next">Próxima</a>` : ""}
  </nav>` : "";
  return pagina({
    titulo, descricao: subtitulo, social, ativo,
    corpo: `${paginaAtual > 1 ? "" : carrosselDeFotos(imoveis)}
    <section class="faixa-titulo"><div>
      <p class="sobretitulo">${e(empresa.cidade)} e região</p>
      <h1>${e(titulo)}</h1>
      <p>${e(subtitulo)}</p></div></section>
    <div class="conteudo-largo">
      ${formularioDeBusca({ acao, filtros, opcoes })}
      <p class="resultado">${total === 1 ? "1 imóvel encontrado" : total + " imóveis encontrados"}${algumFiltro ? ` · <a href="${e(acao)}">limpar filtros</a>` : ""}</p>
      ${imoveis.length ? `<div class="grade">${imoveis.map(cartaoImovel).join("")}</div>` : semResultado(algumFiltro, acao)}
      ${paginacao}
      ${conviteProprietario()}
    </div>`,
  });
}

/* ------------------------------------------------ pagina do imovel */

/** "R$ 2.500,00/mês · 2 dorm. · 72 m² · Martim de Sá, Caraguatatuba": o que se quer ver no WhatsApp. */
function resumoDoImovel(imovel) {
  return [
    imovel.valor_aluguel ? moeda(imovel.valor_aluguel) + "/mês" : moeda(imovel.valor_venda),
    imovel.dormitorios && imovel.dormitorios + " dorm.",
    imovel.area && imovel.area + " m²",
    [imovel.bairro, imovel.cidade].filter(Boolean).join(", "),
  ].filter(Boolean).join(" · ");
}

function consentimento() {
  return `<p class="nota">Ao enviar, você concorda com a nossa <a href="/privacidade">política de privacidade</a>.
    Seus dados servem só para a Tripac responder a você.</p>`;
}

function paginaImovel(imovel, social, semelhantes) {
  const fotos = imovel.fotos || [];
  const nome = nomeDoImovel(imovel);
  const preco = precoPrincipal(imovel);
  const aluguel = Number(imovel.valor_aluguel) || 0;
  const total = aluguel + (Number(imovel.condominio) || 0) + (Number(imovel.iptu) || 0);
  const ficha = [
    ["Tipo", escrito(imovel.tipo)], ["Finalidade", finalidadeEscrita(imovel.finalidade)],
    ["Dormitórios", imovel.dormitorios], ["Suítes", imovel.suites],
    ["Banheiros", imovel.banheiros], ["Vagas", imovel.vagas],
    ["Área", imovel.area && imovel.area + " m²"], ["Andar", imovel.andar],
    ["Mobília", imovel.mobiliado === "SIM" ? "Mobiliado" : imovel.mobiliado === "SEMI" ? "Semimobiliado" : ""],
    ["Bairro", imovel.bairro], ["Cidade", [imovel.cidade, imovel.uf].filter(Boolean).join(" / ")],
  ].filter(([, v]) => String(v || "").trim() !== "");
  const galeria = fotos.length ? `
    <div class="galeria galeria-${Math.min(fotos.length, 5)}" data-galeria>
      ${fotos.map((f, n) => `<a href="${e(f.url)}" class="galeria-item" data-indice="${n}">
        ${imagemDeFoto(f, nome + " — foto " + (n + 1) + " de " + fotos.length, n ? "(max-width: 700px) 50vw, 400px" : "(max-width: 700px) 100vw, 800px", n ? ' loading="lazy"' : ' fetchpriority="high"')}
        ${n === 4 && fotos.length > 5 ? `<span class="mais-fotos">+${fotos.length - 5} fotos</span>` : ""}
        <span class="foto-numero">${n + 1}/${fotos.length}</span></a>`).join("")}
    </div>` : `<div class="galeria-vazia"><img src="/marca/casa.png" alt="" width="70"><p>Fotos deste imóvel em breve.</p></div>`;
  return pagina({
    titulo: nome,
    descricao: (imovel.descricao || resumoDoImovel(imovel)).slice(0, 160),
    social: social && { ...social, descricao: resumoDoImovel(imovel) },
    ativo: /VENDER/.test(imovel.finalidade) && !/ALUGAR/.test(imovel.finalidade) ? "comprar" : "alugar",
    classe: "whats-no-painel",
    corpo: `<div class="conteudo-largo imovel">
      <nav class="migalhas" aria-label="Você está em">
        <a href="/">Início</a> <span aria-hidden="true">›</span>
        ${/ALUGAR/.test(imovel.finalidade) ? '<a href="/alugar">Alugar</a>' : '<a href="/comprar">Comprar</a>'} <span aria-hidden="true">›</span>
        <span>${e(imovel.bairro || nome)}</span>
      </nav>
      ${galeria}
      <div class="imovel-colunas">
        <div class="imovel-principal">
          <p class="selo-texto">${e(finalidadeEscrita(imovel.finalidade))} · Código ${e(imovel.codigo)}</p>
          <h1>${semQuebrarCodigo(nome)}</h1>
          <p class="imovel-onde">${icone("local")} ${imovel.bairro ? `<a href="/bairro/${e(slug(imovel.bairro))}">${e(imovel.bairro)}</a>, ` : ""}${e([imovel.cidade, imovel.uf].filter(Boolean).join(", "))}</p>
          <ul class="tracos tracos-grandes">${tracos(imovel).map(([i, t]) => `<li>${i}${e(t)}</li>`).join("")}</ul>
          ${imovel.descricao ? `<h2>Sobre o imóvel</h2><p class="descricao">${e(imovel.descricao)}</p>` : ""}
          <h2>Ficha</h2>
          <dl class="ficha">${ficha.map(([r, v]) => `<div><dt>${e(r)}</dt><dd>${e(v)}</dd></div>`).join("")}</dl>
          ${imovel.video ? `<h2>Vídeo</h2>
          <div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${e(imovel.video)}" title="Vídeo do imóvel ${e(imovel.codigo)}"
            loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>` : ""}
          ${imovel.bairro ? `<h2>Região</h2>
          <div class="mapa"><iframe src="${e(linkDoMapa(imovel))}" title="Mapa do bairro ${e(imovel.bairro)}"
            loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe></div>` : ""}
          <p class="nota">O mapa mostra a região do bairro, não o imóvel. O endereço completo é passado ao agendar a visita.</p>
          ${social && social.url ? `<div class="compartilhar">
            <span>Compartilhar:</span>
            <a class="botao contorno" target="_blank" rel="noopener" href="${e("https://wa.me/?text=" + encodeURIComponent(nome + " — " + social.url))}">${icone("zap")} WhatsApp</a>
            <button type="button" class="botao contorno" data-copiar="${e(social.url)}">Copiar link</button>
          </div>` : ""}
        </div>
        <aside class="painel">
          <p class="painel-preco"><strong>${e(preco.valor)}</strong>${preco.sufixo ? `<span>${preco.sufixo}</span>` : ""}</p>
          ${noAluguel(imovel) ? `<p class="painel-incluso">${e(noAluguel(imovel))}</p>` : ""}
          <dl class="painel-valores">
            ${aluguel && imovel.valor_venda ? `<div><dt>Venda</dt><dd>${e(moeda(imovel.valor_venda))}</dd></div>` : ""}
            ${imovel.condominio ? `<div><dt>Condomínio</dt><dd>${e(moeda(imovel.condominio))}</dd></div>` : ""}
            ${imovel.iptu ? `<div><dt>IPTU</dt><dd>${e(moeda(imovel.iptu))}</dd></div>` : ""}
            ${aluguel && total > aluguel ? `<div class="painel-total"><dt>Total por mês</dt><dd>${e(moeda(total))}</dd></div>` : ""}
          </dl>
          ${WHATSAPP ? `<a class="botao whats largo" target="_blank" rel="noopener" href="${e(linkWhatsApp(
            "Olá! Vi no site o imóvel " + imovel.codigo + " (" + nome + ") e quero saber mais."))}">${icone("zap")} Conversar pelo WhatsApp</a>` : ""}
          <form class="visita" method="post" action="/visita">
            <h2>Agendar visita</h2>
            ${avisoDeRecesso()}
            <input type="hidden" name="imovel" value="${e(imovel.id)}">
            <label class="campo"><span>Nome</span><input name="nome" required maxlength="120" autocomplete="name"></label>
            <label class="campo"><span>Telefone / WhatsApp</span><input name="telefone" required maxlength="40" inputmode="tel" autocomplete="tel"></label>
            <label class="campo"><span>E-mail (opcional)</span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
            <label class="campo"><span>Melhor dia e horário</span><textarea name="mensagem" maxlength="1000" rows="2" placeholder="Ex.: sábado de manhã"></textarea></label>
            <button class="botao primario largo">Quero visitar</button>
            ${consentimento()}
          </form>
          <p class="nota">Valores sujeitos a confirmação no atendimento.</p>
        </aside>
      </div>
      ${semelhantes && semelhantes.length ? `<section class="semelhantes" aria-labelledby="titulo-semelhantes">
        <h2 id="titulo-semelhantes">Imóveis parecidos</h2>
        <div class="grade">${semelhantes.map(cartaoImovel).join("")}</div></section>` : ""}
      ${conviteProprietario()}
    </div>`,
  });
}

/**
 * Mapa do BAIRRO, nunca do imovel (02/12/2026): a busca vai so com bairro,
 * cidade e estado, e o endereco continua sendo passado so a quem agenda visita.
 */
function linkDoMapa(imovel) {
  const onde = [imovel.bairro, imovel.cidade || empresa.cidade, imovel.uf || empresa.uf].filter(Boolean).join(", ");
  return "https://www.google.com/maps?output=embed&z=14&q=" + encodeURIComponent(onde);
}

/** "Martim de Sá" -> "martim-de-sa": o pedaco do endereco das paginas de bairro e de tipo. */
function slug(texto) {
  return String(texto || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * Convite ao proprietario, no fim dos anuncios e das listas (02/12/2026): o foco
 * da Tripac e trazer a administracao junto de cada locacao.
 */
function conviteProprietario() {
  return `<section class="convite convite-proprietario">
      <div>
        <p class="sobretitulo claro">Para proprietários</p>
        <h2>Tem um imóvel para alugar?</h2>
        <p>A Tripac anuncia, escolhe o inquilino com você e administra a locação: cobrança, repasse com recibo, reajuste e vistorias.</p>
      </div>
      <a class="botao claro" href="/administracao#quero-administracao">Quero que a Tripac administre ${icone("seta")}</a>
    </section>`;
}

/** Os dados da imobiliaria para o Google (schema.org), na pagina inicial. */
function dadosParaOGoogle(site) {
  const dados = {
    "@context": "https://schema.org",
    "@type": "RealEstateAgent",
    name: empresa.nome,
    url: site + "/",
    logo: site + "/marca/icone-180.png",
    image: site + "/marca/icone-180.png",
    telephone: empresa.whatsapp ? "+" + empresa.whatsapp : undefined,
    areaServed: [empresa.cidade, "Litoral Norte de São Paulo"],
    identifier: "CRECI-SP " + empresa.creciEmpresa,
    address: { "@type": "PostalAddress", streetAddress: empresa.endereco || undefined, postalCode: empresa.cep || undefined, addressLocality: empresa.cidade, addressRegion: empresa.uf, addressCountry: "BR" },
    sameAs: [empresa.instagram && "https://instagram.com/" + empresa.instagram, empresa.facebook].filter(Boolean),
  };
  // "<" escapado: nada no texto consegue fechar a etiqueta <script>.
  return `<script type="application/ld+json">${JSON.stringify(dados).replace(/</g, "\\u003c")}</script>`;
}

/**
 * Pagina de um bairro ou de um tipo de imovel (02/12/2026), para o Google
 * mandar quem pesquisa "apartamento para alugar no Martim de Sa". So existe
 * enquanto ha imovel no ar com aquele bairro ou tipo.
 */
function paginaDeGrupo({ titulo, descricao, introducao, imoveis, social, migalha }) {
  return pagina({
    titulo, descricao, social,
    corpo: `<section class="faixa-titulo"><div>
      <p class="sobretitulo">${e(empresa.cidade)} e região</p>
      <h1>${e(titulo)}</h1>
      <p>${e(introducao)}</p></div></section>
    <div class="conteudo-largo">
      <nav class="migalhas" aria-label="Você está em"><a href="/">Início</a> <span aria-hidden="true">›</span> <span>${e(migalha)}</span></nav>
      <p class="contagem">${imoveis.length === 1 ? "1 imóvel disponível" : imoveis.length + " imóveis disponíveis"}</p>
      <div class="grade">${imoveis.map(cartaoImovel).join("")}</div>
      ${conviteProprietario()}
    </div>`,
  });
}

/* ------------------------------------------------ proprietario e textos */

function paginaAnuncie() {
  return {
    titulo: "Anuncie seu imóvel",
    descricao: `É dono de um imóvel em ${empresa.cidade} e quer ${empresa.vende ? "alugar ou vender" : "alugar"}? A Tripac avalia, fotografa, anuncia e cuida do contrato.`,
    ativo: "anuncie",
    classe: "whats-no-painel",
    corpo: `<section class="faixa-titulo"><div>
      <p class="sobretitulo">Para proprietários</p>
      <h1>Anuncie seu imóvel com a Tripac</h1>
      <p>Avaliação, fotos, anúncio, seleção do inquilino${empresa.vende ? " ou comprador" : ""}, contrato e administração.</p></div></section>
    <div class="conteudo-largo anuncie">
      <ol class="passos">
        <li><strong>Você conta</strong><span>Preencha o formulário ou chame no WhatsApp. A Tripac entra em contato.</span></li>
        <li><strong>A Tripac avalia</strong><span>Visita, valor de mercado, fotos e conferência da documentação.</span></li>
        <li><strong>Anunciamos</strong><span>Com a sua autorização por escrito, o imóvel entra no site e nas redes.</span></li>
        <li><strong>Contrato e administração</strong><span>Garantia analisada, contrato assinado e${empresa.vende ? ", na locação," : ""} cobrança e repasse todo mês.</span></li>
      </ol>
      <form class="formulario" method="post" action="/anuncie">
        <h2>Conte sobre o imóvel</h2>
        ${avisoDeRecesso()}
        <label class="campo"><span>Seu nome</span><input name="nome" required maxlength="120" autocomplete="name"></label>
        <label class="campo"><span>Telefone / WhatsApp</span><input name="telefone" required maxlength="40" inputmode="tel" autocomplete="tel"></label>
        <label class="campo"><span>E-mail (opcional)</span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
        <label class="campo"><span>Sobre o imóvel</span><textarea name="mensagem" maxlength="1000" rows="4"
          placeholder="Tipo, bairro e quantos dormitórios${empresa.vende ? ", e se é para alugar ou vender" : ""}"></textarea></label>
        <button class="botao primario largo">Enviar</button>
        ${WHATSAPP ? `<a class="botao whats largo" target="_blank" rel="noopener" href="${e(linkWhatsApp("Olá! Quero anunciar meu imóvel com a Tripac."))}">${icone("zap")} Prefiro pelo WhatsApp</a>` : ""}
        ${consentimento()}
      </form>
    </div>`,
  };
}

/* ------------------------------------------------ administracao (18/11/2026) */

/**
 * A pagina da administracao de imoveis, o foco da Tripac (Allan, 18/11/2026: "a
 * cada locacao nova que trouxermos, conseguir trazer tambem a administracao").
 * Fala com o PROPRIETARIO. Nada de taxa em numero, nada de nome de fornecedor e
 * nada da advocacia (regra do escritorio, ver lib/empresa.js).
 */
function paginaAdministracao() {
  // Revisado em 18/11/2026 a pedido do Allan ("da muita margem para erros"): nada de
  // promessa que a Tripac nao controla. Aluguel em dia depende do inquilino e da
  // garantia, nao da administradora; prazo de repasse e taxa ficam no contrato de
  // administracao; reparo com custo e sempre aprovado pelo proprietario.
  const grupo = (titulo, itens) => `<div class="servico"><h3>${titulo}</h3><ul>${itens.map((i) => `<li>${i}</li>`).join("")}</ul></div>`;
  const perguntas = [
    ["Quanto custa a administração?", "A taxa de administração é um percentual sobre o aluguel, definido no contrato de administração antes de começar. Chame no WhatsApp para receber a proposta para o seu imóvel."],
    ["Quando eu recebo o repasse?", "Depois que o pagamento do inquilino é compensado, no prazo combinado no contrato de administração. Cada repasse vem com recibo mostrando o que foi recebido e o que foi descontado."],
    ["A Tripac garante o aluguel se o inquilino não pagar?", "Não. A administração cuida da cobrança, mas quem cobre a falta de pagamento é a garantia da locação (caução, fiador ou seguro fiança), dentro dos limites de cada uma. Por isso a garantia é escolhida com você antes da assinatura do contrato."],
    ["E se o inquilino atrasar?", "A cobrança começa logo após o vencimento e segue por etapas, até a notificação formal. Quando há seguro fiança, a Tripac comunica a seguradora nos prazos da apólice; a indenização segue as regras da própria seguradora."],
    ["Quem cuida do reajuste e da renovação?", "A Tripac calcula o reajuste pelo índice previsto no contrato e comunica o inquilino. Perto do fim do contrato, você é consultado sobre renovar ou não, e a Tripac prepara o aditivo ou cuida da saída."],
    ["Meu imóvel já está alugado. A Tripac pode assumir?", "Pode, depois de conferir o contrato em vigor, as garantias e a situação dos pagamentos. A data em que a Tripac passa a administrar é combinada no contrato de administração."],
    ["Vou ser consultado antes de gastos com o imóvel?", "Sim. Reparos e serviços que geram custo para o proprietário são apresentados com orçamento e só seguem com a sua aprovação."],
  ];
  return {
    titulo: `Administração de imóveis e aluguel em ${empresa.cidade} | Tripac`, semTituloDaMarca: true,
    descricao: `A Tripac cuida do seu imóvel alugado em ${empresa.cidade}: anúncio, contrato, vistoria, cobrança, repasse e prestação de contas. CRECI-SP ${empresa.creciEmpresa}.`,
    ativo: "administracao",
    corpo: `<section class="faixa-titulo"><div>
      <p class="sobretitulo">Para proprietários</p>
      <h1>Administração de imóveis para aluguel em ${e(empresa.cidade)}</h1>
      <p>A Tripac cuida da sua locação do anúncio ao fim do contrato: cobrança, repasse, reajuste, vistorias e atendimento ao inquilino. Você acompanha cada mês pelo recibo do repasse.</p></div></section>

    <div class="selos-confianca">
      <div>${icone("chave")}<p><strong>Do anúncio ao fim do contrato</strong><span>um contato só para o proprietário</span></p></div>
      <div>${icone("escudo")}<p><strong>Cobrança acompanhada</strong><span>e acionamento da garantia contratada, quando houver</span></p></div>
      <div>${icone("conversa")}<p><strong>Prestação de contas mensal</strong><span>recibo de cada repasse</span></p></div>
    </div>

    <section class="secao" aria-labelledby="titulo-servicos">
      <div class="secao-cabecalho"><div><p class="sobretitulo">O que a Tripac faz</p>
        <h2 id="titulo-servicos">O que acompanha a sua locação</h2></div></div>
      <div class="servicos">
        ${grupo("Antes de alugar", [
          "Sugestão de valor de aluguel com base no mercado da região",
          "Fotos e anúncio no site e nas redes, com a sua autorização",
          "Atendimento aos interessados e visitas acompanhadas",
          "Análise cadastral de quem quer alugar, junto com a garantia escolhida: caução, fiador ou seguro fiança",
          "Aprovação do inquilino com a sua ciência"])}
        ${grupo("Contrato e entrada", [
          "Contrato de locação elaborado pela Tripac, conforme a Lei do Inquilinato",
          "Vistoria de entrada com laudo fotográfico",
          "Termo de entrega das chaves assinado pelo inquilino",
          "Cadastro do imóvel, do inquilino e dos moradores"])}
        ${grupo("Todo mês", [
          "Emissão e envio do boleto ao inquilino, com opção de Pix",
          "Acompanhamento dos pagamentos",
          "Repasse ao proprietário depois da compensação, com recibo do que entrou e do que foi descontado",
          "Condomínio e IPTU incluídos no boleto, quando o contrato prevê"])}
        ${grupo("Se houver atraso", [
          "Cobrança do inquilino logo após o vencimento, em etapas",
          "Notificação formal quando o atraso continua",
          "Comunicação à seguradora nos prazos da apólice, quando há seguro fiança",
          "Proprietário informado sobre a situação"])}
        ${grupo("Durante o contrato", [
          "Cálculo do reajuste anual pelo índice previsto no contrato",
          "Renovação por aditivo, quando as partes concordam",
          "Pedidos de manutenção encaminhados com orçamento, para a sua aprovação",
          "Acompanhamento das contas de consumo, quando o contrato prevê"])}
        ${grupo("Na saída do inquilino", [
          "Conferência do aviso de saída e dos prazos do contrato",
          "Vistoria de saída comparada com a de entrada",
          "Apuração de débitos e acerto final",
          "Recebimento das chaves e novo anúncio, se você quiser"])}
      </div>
    </section>

    <section class="secao como-funciona" aria-labelledby="titulo-passos-adm">
      <div class="secao-cabecalho"><div><p class="sobretitulo">Como começar</p>
        <h2 id="titulo-passos-adm">Três passos para a Tripac administrar o seu imóvel</h2></div></div>
      <ol class="passos">
        <li><strong>Conversa</strong><span>Você conta sobre o imóvel pelo WhatsApp ou pelo formulário, e a Tripac entra em contato.</span></li>
        <li><strong>Visita e proposta</strong><span>A Tripac conhece o imóvel, sugere o valor de aluguel e apresenta a proposta de administração.</span></li>
        <li><strong>Contrato de administração</strong><span>Com o contrato assinado, a Tripac anuncia o imóvel ou assume a locação que já existe.</span></li>
      </ol>
    </section>

    <section class="secao" aria-labelledby="titulo-perguntas-adm">
      <div class="secao-cabecalho"><div><p class="sobretitulo">Dúvidas</p>
        <h2 id="titulo-perguntas-adm">Perguntas de quem é proprietário</h2></div></div>
      <div class="perguntas-lista">${perguntas.map(([p, r]) => `<details><summary>${p}</summary><p>${r}</p></details>`).join("")}</div>
    </section>

    <section class="secao" id="quero-administracao" aria-labelledby="titulo-form-adm">
      <div class="secao-cabecalho"><div><p class="sobretitulo">Proposta</p>
        <h2 id="titulo-form-adm">Quero que a Tripac administre o meu imóvel</h2></div></div>
      <form class="formulario formulario-adm" method="post" action="/anuncie">
        <input type="hidden" name="assunto" value="administracao">
        ${avisoDeRecesso()}
        <label class="campo"><span>Seu nome</span><input name="nome" required maxlength="120" autocomplete="name"></label>
        <label class="campo"><span>Telefone / WhatsApp</span><input name="telefone" required maxlength="40" inputmode="tel" autocomplete="tel"></label>
        <label class="campo"><span>E-mail (opcional)</span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
        <label class="campo"><span>Bairro do imóvel</span><input name="bairro" maxlength="80"></label>
        <label class="campo"><span>Tipo de imóvel</span><select name="tipo_imovel">
          <option value="">Escolha</option><option>Apartamento</option><option>Casa</option><option>Kitnet / suíte</option>
          <option>Comercial</option><option>Terreno</option><option>Outro</option></select></label>
        <label class="campo"><span>O imóvel hoje está</span><select name="situacao_imovel">
          <option value="">Escolha</option><option>Vago, quero alugar</option><option>Alugado, quero que a Tripac assuma</option>
          <option>Alugado por outra imobiliária</option><option>Ainda vou decidir</option></select></label>
        <label class="campo"><span>Quer contar mais alguma coisa? (opcional)</span><textarea name="mensagem" maxlength="1000" rows="3"></textarea></label>
        <button class="botao primario largo">Pedir proposta</button>
        ${consentimento()}
      </form>
    </section>

    <section class="convite">
      <div>
        <p class="sobretitulo claro">Administração Tripac</p>
        <h2>Prefere conversar?</h2>
        <p>Chame no WhatsApp e receba a proposta de administração para o seu imóvel.</p>
      </div>
      ${WHATSAPP ? `<a class="botao claro" target="_blank" rel="noopener" href="${e(linkWhatsApp("Olá! Quero saber sobre a administração do meu imóvel pela Tripac."))}">${icone("zap")} Falar pelo WhatsApp</a>`
        : `<a class="botao claro" href="/anuncie">Quero uma proposta ${icone("seta")}</a>`}
    </section>`,
  };
}

function paginaPrivacidade() {
  return {
    titulo: "Política de privacidade",
    descricao: "Como a Tripac trata os dados de quem usa o site.",
    corpo: `<section class="faixa-titulo"><div><h1>Política de privacidade</h1>
      <p>Como a ${e(empresa.nome)} trata os seus dados, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018).</p></div></section>
    <div class="conteudo-largo texto-corrido">
      <h2>Que dados recebemos</h2>
      <p>Só o que você digita nos formulários: nome, telefone, e-mail e a mensagem. O site não usa cookies de
        propaganda nem ferramentas de rastreamento de terceiros.</p>
      <h2>Contagem de visitas</h2>
      <p>Contamos quantas pessoas visitam o site, quais páginas e anúncios são abertos e quantos cliques há no
        WhatsApp, para saber quais imóveis interessam mais. Essa contagem fica no nosso próprio sistema, não usa
        cookie, não guarda o seu endereço IP e não permite saber quem você é.</p>
      <h2>Para que usamos</h2>
      <p>Para responder ao seu contato, agendar visitas e avaliar o imóvel que você quer anunciar.
        Não vendemos nem cedemos os seus dados a ninguém.</p>
      <h2>Por quanto tempo</h2>
      <p>Pelo tempo do atendimento e, se virar contrato, pelo prazo que a lei exige para ele.</p>
      <h2>Seus direitos</h2>
      <p>Você pode pedir a qualquer momento para ver, corrigir ou apagar os seus dados${empresa.email
        ? `, pelo e-mail <a href="mailto:${e(empresa.email)}">${e(empresa.email)}</a>` : ""}${WHATSAPP
        ? ` ou pelo WhatsApp ${e(empresa.telefone)}` : ""}.</p>
      <h2>Imóveis anunciados</h2>
      <p>Nenhum imóvel é anunciado sem autorização do proprietário, e o endereço completo não é publicado:
        ele é passado a quem agenda a visita.</p>
    </div>`,
  };
}

/** Recado curto depois de um envio ou de um erro, no desenho da vitrine. 'texto' ja vem em HTML. */
function recado(titulo, texto, link) {
  return `<section class="faixa-titulo recado"><div>
    <h1>${e(titulo)}</h1><p>${texto}</p>
    ${link ? `<p><a class="botao primario" href="${e(link[0])}">${e(link[1])}</a></p>` : ""}</div></section>`;
}

/* ------------------------------------------------ visitas (area interna, so ADMIN) */

const FUSO = "America/Sao_Paulo";
const NOMES_DE_PAGINA = {
  "/": "Página inicial", "/alugar": "Alugar", "/comprar": "Comprar", "/anuncie": "Anuncie seu imóvel",
  "/administracao": "Administração", "/privacidade": "Privacidade",
};

function nomeDaPagina(caminho) {
  if (NOMES_DE_PAGINA[caminho]) return NOMES_DE_PAGINA[caminho];
  const m = /^\/imovel\/(.+)$/.exec(caminho);
  if (m) { try { return "Imóvel " + decodeURIComponent(m[1]); } catch { return caminho; } }
  return caminho;
}

/** "AAAA-MM-DD" de uma data, no fuso de Sao Paulo. */
function diaSP(data) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(data);
}

/**
 * As barras do grafico, um dia por barra (ou um mes por barra no ano). Dia sem
 * visita aparece com zero: dia vazio e informacao, e some-lo faria o grafico
 * mentir sobre o ritmo.
 */
function barrasDoPeriodo(r) {
  const porChave = new Map();
  const chaveDe = (dia) => (r.dias > 90 ? dia.slice(0, 7) : dia);
  for (const linha of r.porDia) {
    const d = linha.dia instanceof Date
      ? `${linha.dia.getFullYear()}-${String(linha.dia.getMonth() + 1).padStart(2, "0")}-${String(linha.dia.getDate()).padStart(2, "0")}`
      : String(linha.dia).slice(0, 10);
    const k = chaveDe(d);
    const atual = porChave.get(k) || { visitantes: 0, paginas: 0 };
    atual.visitantes += linha.visitantes; atual.paginas += linha.paginas;
    porChave.set(k, atual);
  }
  const chaves = [];
  const hoje = new Date();
  for (let i = r.dias - 1; i >= 0; i--) {
    const k = chaveDe(diaSP(new Date(hoje.getTime() - i * 864e5)));
    if (chaves[chaves.length - 1] !== k) chaves.push(k);
  }
  const meses = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  return chaves.map((k) => {
    const [a, m, d] = k.split("-");
    const rotulo = d ? `${d}/${m}` : `${meses[Number(m) - 1]}/${a.slice(2)}`;
    return { rotulo, ...(porChave.get(k) || { visitantes: 0, paginas: 0 }) };
  });
}

function tabelaSimples(titulo, linhas, colunas, vazio) {
  return `<h2 class="subtitulo-interno">${e(titulo)}</h2>
    ${linhas.length ? `<div class="tabela-rolavel"><table class="tabela-visitas">
      <thead><tr>${colunas.map((c) => `<th${c.num ? ' class="num"' : ""}>${e(c.rotulo)}</th>`).join("")}</tr></thead>
      <tbody>${linhas.map((l) => `<tr>${colunas.map((c) => `<td${c.num ? ' class="num"' : ""}>${c.html ? c.html(l) : e(l[c.chave])}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>` : `<p class="dica">${e(vazio)}</p>`}`;
}

function paginaVisitas(r) {
  const t = r.totais;
  const periodos = { 1: "Hoje", 7: "7 dias", 30: "30 dias", 90: "90 dias", 365: "1 ano" };
  const barras = barrasDoPeriodo(r);
  const maior = Math.max(1, ...barras.map((b) => b.paginas));
  const numero = (n) => Number(n).toLocaleString("pt-BR");
  const quandoSP = (q) => new Date(q).toLocaleString("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const CLIQUE_CURTO = {
    ANUNCIO: "clicou no anúncio", WHATSAPP: "chamou no WhatsApp", COMPARTILHAR: "compartilhou", COPIAR_LINK: "copiou o link",
    FOTOS: "ampliou as fotos", FORM_VISITA: "pediu visita", FORM_ANUNCIE: "enviou Anuncie", TELEFONE: "tocou no telefone",
    INSTAGRAM: "abriu o Instagram", EMAIL: "abriu o e-mail",
  };
  const linkDoImovel = (codigo) => `<a href="/imovel/${e(encodeURIComponent(codigo))}" target="_blank" rel="noopener">${e(codigo)}</a>`;

  return `<h1 class="titulo-secao">Visitas ao site</h1>
    <nav class="periodos" aria-label="Período">${Object.entries(periodos).map(([d, n]) =>
      `<a href="/interna/visitas?dias=${d}"${Number(d) === r.dias ? ' aria-current="page"' : ""}>${n}</a>`).join("")}</nav>

    <section class="numeros">
      <div><strong>${numero(t.visitantes)}</strong><span>pessoas</span></div>
      <div><strong>${numero(t.paginas)}</strong><span>páginas vistas</span></div>
      <div><strong>${numero(t.anuncios)}</strong><span>cliques em anúncios</span></div>
      <div><strong>${numero(t.whatsapp)}</strong><span>chamadas no WhatsApp</span></div>
      <div><strong>${numero(t.formularios)}</strong><span>formulários enviados</span></div>
    </section>

    ${t.paginas ? "" : `<p class="aviso-admin">Nenhuma visita contada em: ${e(r.periodo.toLowerCase())}. Quem está logado na área interna não conta, então olhar o site daqui não muda o número.</p>`}

    <p class="aviso-admin"><span data-aparelho-texto>Quem já entrou na área interna neste navegador não conta nas visitas.</span>
      <button type="button" class="botao claro" data-aparelho>Não contar este aparelho</button></p>

    <h2 class="subtitulo-interno">${r.dias > 90 ? "Mês a mês" : "Dia a dia"}</h2>
    <div class="grafico" role="img" aria-label="Páginas vistas por ${r.dias > 90 ? "mês" : "dia"}">
      ${barras.map((b) => `<div class="barra" title="${e(b.rotulo)}: ${b.visitantes} pessoa(s), ${b.paginas} página(s)">
        <span class="coluna" style="height:${Math.round((b.paginas / maior) * 100)}%"></span>
        ${barras.length <= 31 || /^01\//.test(b.rotulo) ? `<small>${e(b.rotulo)}</small>` : "<small></small>"}</div>`).join("")}
    </div>

    ${tabelaSimples("Imóveis mais procurados", r.imoveis, [
      { rotulo: "Código", html: (l) => linkDoImovel(l.codigo) },
      { rotulo: "Imóvel", html: (l) => l.publico ? `${e(nomeDoImovel(l.publico))}${l.status && l.status !== "PUBLICADO" ? ` <span class="chip ${e(l.status)}">${e(l.status)}</span>` : ""}` : '<span class="dica">fora do cadastro</span>' },
      { rotulo: "Vistas", chave: "vistas", num: true },
      { rotulo: "Pessoas", chave: "pessoas", num: true },
      { rotulo: "Cliques no anúncio", chave: "cliques", num: true },
      { rotulo: "WhatsApp", chave: "whatsapp", num: true },
      { rotulo: "Pedidos de visita", chave: "visitas", num: true },
    ], "Nenhum imóvel foi aberto neste período.")}

    ${tabelaSimples("Páginas mais vistas", r.paginas, [
      { rotulo: "Página", html: (l) => e(nomeDaPagina(l.caminho)) },
      { rotulo: "Vezes", chave: "vezes", num: true },
      { rotulo: "Pessoas", chave: "pessoas", num: true },
    ], "Nenhuma página vista neste período.")}

    <div class="duas-colunas">
      <div>${tabelaSimples("Cliques", r.cliques, [
        { rotulo: "O quê", chave: "nome" }, { rotulo: "Vezes", chave: "vezes", num: true },
      ], "Nenhum clique contado neste período.")}</div>
      <div>${tabelaSimples("De onde chegaram", r.origens, [
        { rotulo: "Origem", html: (l) => e(l.origem === "Direto" ? "Direto (link digitado, favorito ou app de mensagem)" : l.origem) },
        { rotulo: "Entradas", chave: "vezes", num: true },
      ], "Ninguém chegou ao site neste período.")}
      ${tabelaSimples("Aparelho", r.aparelhos, [
        { rotulo: "Tipo", chave: "dispositivo" }, { rotulo: "Pessoas", chave: "pessoas", num: true },
      ], "—")}</div>
    </div>

    ${tabelaSimples("Agora há pouco", r.ultimos, [
      { rotulo: "Quando", html: (l) => e(quandoSP(l.quando)) },
      { rotulo: "O quê", html: (l) => l.tipo === "PAGINA"
        ? `abriu <b>${e(nomeDaPagina(l.caminho))}</b>${l.origem && l.origem !== "Direto" ? ` · veio de ${e(l.origem)}` : ""}`
        : `${e(CLIQUE_CURTO[l.alvo] || l.alvo)}${l.imovel ? " · " + linkDoImovel(l.imovel) : ""} <span class="dica">em ${e(nomeDaPagina(l.caminho))}</span>` },
      { rotulo: "Aparelho", chave: "dispositivo" },
    ], "Nada registrado ainda.")}

    <p class="dica">Como se conta: uma <b>pessoa</b> é um mesmo aparelho no mesmo dia (amanhã ela conta de novo).
      Robôs de busca, pré-visualização de link e quem está logado aqui não contam. O site não guarda IP nem usa
      cookie para isso, então não precisa de aviso de cookies.</p>`;
}

module.exports = {
  ARQUIVO, e, escrito, slug, paginaDeGrupo, conviteProprietario, linkWhatsApp, pagina, paginaInicial, nomeDoImovel, cartaoImovel, listaPublica, paginaImovel,
  paginaAnuncie, paginaAdministracao, paginaPrivacidade, opcoesDaBusca, recado, paginaVisitas, noAluguel, avisoDeRecesso,
};
