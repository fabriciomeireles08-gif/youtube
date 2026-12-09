// Tema claro (fundo branco) é o padrão; o escuro só entra se o usuário escolher no botão.
(function () {
  var t = 'claro';
  try { t = localStorage.getItem('conselho-tema-v2') || 'claro'; } catch (e) {}
  document.documentElement.dataset.tema = t;
})();
