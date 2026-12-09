// Markdown mínimo e SEGURO: escapa todo HTML antes de aplicar formatação. Nunca injeta HTML vindo dos modelos.
window.Marcacao = (function () {
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])_([^_]+)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  }
  function paraHtml(texto) {
    var linhas = esc(texto || '').split('\n');
    var out = [], lista = null, emCodigo = false, codigo = [];
    function fecharLista() { if (lista) { out.push('</' + lista + '>'); lista = null; } }
    linhas.forEach(function (l) {
      if (/^```/.test(l)) {
        if (emCodigo) { out.push('<pre><code>' + codigo.join('\n') + '</code></pre>'); codigo = []; emCodigo = false; }
        else { fecharLista(); emCodigo = true; }
        return;
      }
      if (emCodigo) { codigo.push(l); return; }
      var m;
      if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { fecharLista(); var n = Math.min(6, m[1].length + 2); out.push('<h' + n + '>' + inline(m[2]) + '</h' + n + '>'); return; }
      if ((m = l.match(/^\s*[-*]\s+(.*)$/))) { if (lista !== 'ul') { fecharLista(); out.push('<ul>'); lista = 'ul'; } out.push('<li>' + inline(m[1]) + '</li>'); return; }
      if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { if (lista !== 'ol') { fecharLista(); out.push('<ol>'); lista = 'ol'; } out.push('<li>' + inline(m[1]) + '</li>'); return; }
      if ((m = l.match(/^&gt;\s?(.*)$/))) { fecharLista(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); return; }
      fecharLista();
      if (l.trim() === '') out.push('<div class="espaco-linha"></div>');
      else out.push('<p>' + inline(l) + '</p>');
    });
    if (emCodigo) out.push('<pre><code>' + codigo.join('\n') + '</code></pre>');
    fecharLista();
    return out.join('');
  }
  return { paraHtml: paraHtml, esc: esc };
})();
