// Aplica o tema salvo antes da pintura, para não piscar.
(function () {
  var t = localStorage.getItem('conselho-tema') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro');
  document.documentElement.dataset.tema = t;
})();
