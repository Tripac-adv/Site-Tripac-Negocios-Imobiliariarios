/* Marca o aparelho da equipe para o contador de visitas nao contar.
 * So e carregado nas paginas internas com alguem logado: quem entra uma vez
 * neste navegador deixa de contar como visita, mesmo depois de sair ou de a
 * sessao expirar. Fica no proprio navegador (localStorage), sem cookie: o
 * Firebase Hosting apaga qualquer cookie que nao seja __session.
 * Na pagina Visitas, o botao [data-aparelho] liga e desliga a marca. */
(function () {
  var CHAVE = "tripac-equipe";
  function marcado() { try { return localStorage.getItem(CHAVE) === "1"; } catch (erro) { return false; } }
  function marcar(sim) {
    try { if (sim) localStorage.setItem(CHAVE, "1"); else localStorage.removeItem(CHAVE); } catch (erro) { /* navegador sem armazenamento */ }
  }
  if (!marcado() && localStorage.getItem(CHAVE + "-desligado") !== "1") marcar(true);

  document.addEventListener("DOMContentLoaded", function () {
    var botao = document.querySelector("[data-aparelho]");
    if (!botao) return;
    var texto = botao.parentNode.querySelector("[data-aparelho-texto]");
    function mostrar() {
      var sim = marcado();
      if (texto) texto.textContent = sim
        ? "Este aparelho não conta nas visitas, mesmo fora da área interna."
        : "Este aparelho conta nas visitas quando não está logado.";
      botao.textContent = sim ? "Voltar a contar este aparelho" : "Não contar este aparelho";
    }
    botao.addEventListener("click", function () {
      var sim = !marcado();
      marcar(sim);
      try { if (sim) localStorage.removeItem(CHAVE + "-desligado"); else localStorage.setItem(CHAVE + "-desligado", "1"); } catch (erro) { /* idem */ }
      mostrar();
    });
    mostrar();
  });
})();
