/* O numero deste aparelho (24/12/2026, lib/auth.js). E' sorteado aqui, uma vez, e vai junto com a
 * senha na tela de entrar: por ele o site sabe que a pessoa ja' entrou por este aparelho, e os
 * erros de um estranho em outro lugar nao a trancam aqui. Ele nao abre nada, a senha continua
 * sendo pedida. Fica no navegador (localStorage) porque o Firebase Hosting apaga qualquer cookie
 * que nao seja __session. */
(function () {
  "use strict";
  var CHAVE = "tripac-aparelho", campo = document.querySelector('input[name="aparelho"]'), numero;
  try {
    numero = localStorage.getItem(CHAVE);
    if (!/^[0-9a-f]{32}$/.test(numero || "")) {
      numero = Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
      localStorage.setItem(CHAVE, numero);
    }
    campo.value = numero;
  } catch (erro) { /* navegador sem armazenamento: vale a conta de quem nunca entrou */ }
})();
