/* Conselho de IAs — interface (sem framework). Todo texto vindo do servidor/modelos é escapado. */
(function () {
  'use strict';
  var M = window.Marcacao;
  var E = {
    estado: null, projetos: [], projetoId: null, salas: {}, sessoes: {}, sessaoId: null, detalhe: null,
    modo: 'conselho', excluidos: new Set(), agenteIndividual: null, aba: 'participantes', fontes: {},
    memoriaExcluidas: false, buscaMetodo: 'textual'
  };

  // ---------- utilidades ----------
  function $(s) { return document.querySelector(s); }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'texto') el.textContent = v;
      else if (k === 'html') el.innerHTML = v; // só usado com saída de Marcacao (já escapada)
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v; // CSSOM: permitido pela CSP (atributo style não)
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) anexar(el, arguments[i]);
    return el;
  }
  function anexar(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { anexar(el, x); });
    else el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }
  function limpar(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function avisar(msg, erro) {
    var a = $('#aviso'); a.textContent = msg; a.className = 'aviso' + (erro ? ' erro-aviso' : ''); a.hidden = false;
    clearTimeout(avisar.t); avisar.t = setTimeout(function () { a.hidden = true; }, erro ? 6000 : 3000);
  }
  function api(caminho, opcoes) {
    opcoes = opcoes || {};
    var init = { method: opcoes.method || 'GET', headers: { 'X-Conselho': '1' }, credentials: 'same-origin' };
    if (opcoes.corpo !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opcoes.corpo); }
    return fetch(caminho, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.status === 401 && caminho !== '/api/login') { mostrarLogin(); throw new Error(d.erro || 'Sessão expirada.'); }
        if (!r.ok) throw new Error(d.erro || ('Erro ' + r.status));
        return d;
      });
    });
  }
  function falha(e) { avisar(e.message || String(e), true); }
  function usd(v) { return v === null || v === undefined ? '—' : 'US$ ' + Number(v).toFixed(4); }
  function seg(ms) { return ms === null || ms === undefined ? '' : (ms / 1000).toFixed(1) + ' s'; }
  function data(iso) { try { return new Date(iso).toLocaleString('pt-BR'); } catch (e) { return iso; } }
  function agente(id) { return (E.estado.agentes || []).find(function (a) { return a.id === id; }); }
  function provedor(id) { return (E.estado.provedores || []).find(function (p) { return p.id === id; }); }
  function avatar(a, nome) {
    var n = (a && a.nome) || nome || '?';
    return h('span', { class: 'avatar', style: '--cor:' + ((a && a.cor) || '#94a3b8'), title: n, texto: n.replace(/[^A-Za-zÀ-ú0-9]/g, '').slice(0, 2).toUpperCase() });
  }
  var ROTULO_ORIGEM = { demonstracao: 'Demonstração', real: 'Modelo conectado', local: 'Sem IA', indisponivel: 'Indisponível', usuario: '' };
  function seloOrigem(origem) { return h('span', { class: 'selo ' + origem, texto: ROTULO_ORIGEM[origem] || origem }); }
  var ROTULO_STATUS = { transmitindo: 'respondendo…', erro: 'erro', bloqueada: 'bloqueada', cancelada: 'interrompida', indisponivel: 'indisponível', pendente: 'aguardando' };

  function dialogo(titulo, corpo, botoes) {
    var d = $('#dialogo'), c = limpar($('#dialogo-corpo'));
    anexar(c, [h('h3', { texto: titulo }), corpo, h('div', { class: 'dialogo-acoes' },
      (botoes || []).concat([h('button', { type: 'button', texto: 'Fechar', onclick: function () { d.close(); } })]))]);
    d.showModal();
    return d;
  }

  // ---------- autenticação ----------
  function mostrarLogin() { $('#app').hidden = true; $('#tela-login').hidden = false; $('#senha').focus(); }
  $('#form-login').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('#login-erro').textContent = '';
    api('/api/login', { method: 'POST', corpo: { senha: $('#senha').value } })
      .then(function () { $('#senha').value = ''; iniciar(); })
      .catch(function (e) { $('#login-erro').textContent = e.message; });
  });
  $('#sair').addEventListener('click', function () { api('/api/logout', { method: 'POST' }).then(mostrarLogin); });
  $('#alternar-tema').addEventListener('click', function () {
    var t = document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro';
    document.documentElement.dataset.tema = t; try { localStorage.setItem('conselho-tema-v2', t); } catch (e) {};
  });
  $('#abrir-menu').addEventListener('click', function () { $('#lateral').classList.toggle('aberto'); });
  $('#abrir-painel').addEventListener('click', function () { $('#painel').classList.toggle('aberto'); });

  // ---------- carga ----------
  function iniciar() {
    return fetch('/api/sessao-usuario', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (s) {
      if (!s.autenticado) {
        mostrarLogin();
        if (!s.senhaDefinida) $('#login-erro').textContent = 'Senha ainda não definida. No servidor, execute: npm run definir-senha';
        return;
      }
      $('#tela-login').hidden = true; $('#app').hidden = false;
      return Promise.all([carregarEstado(), carregarProjetos()]).then(function () {
        var salvo = JSON.parse(localStorage.getItem('conselho-local') || '{}');
        var pid = E.projetos.some(function (p) { return p.id === salvo.projetoId; }) ? salvo.projetoId : (E.projetos[0] && E.projetos[0].id);
        if (pid) return abrirProjeto(pid, salvo.sessaoId);
      });
    });
  }
  function carregarEstado() {
    return api('/api/estado').then(function (e) { E.estado = e; desenharFaixa(); desenharEscolhaParticipantes(); if (E.aba) desenharPainel(); });
  }
  function carregarProjetos() { return api('/api/projetos').then(function (p) { E.projetos = p; desenharProjetos(); }); }
  function lembrar() { localStorage.setItem('conselho-local', JSON.stringify({ projetoId: E.projetoId, sessaoId: E.sessaoId })); }

  function desenharFaixa() {
    var f = limpar($('#faixa-modo')), est = E.estado;
    var conectados = est.provedores.filter(function (p) { return p.situacao === 'conectado'; });
    anexar(f, [
      est.chamadasPagasPermitidas ? h('span', { class: 'selo real', texto: 'Chamadas pagas permitidas' }) : h('span', { class: 'selo local', texto: 'Chamadas pagas bloqueadas' }),
      conectados.length ? h('span', { class: 'selo real', texto: conectados.length + ' provedor(es) conectado(s)' }) : null,
      est.modoDemonstracao ? h('span', { class: 'selo demonstracao', texto: 'Modo demonstração ativo' }) : null
    ]);
  }

  // ---------- projetos / salas / sessões ----------
  function desenharProjetos() {
    var nav = limpar($('#lista-projetos'));
    E.projetos.forEach(function (p) {
      var det = h('details', { open: p.id === E.projetoId },
        h('summary', { onclick: function (ev) { ev.preventDefault(); abrirProjeto(p.id); } },
          h('span', { texto: p.nome }), h('span', { class: 'contagem', texto: p.memorias + ' mem · ' + p.documentos + ' arq' })));
      if (p.id === E.projetoId) {
        (E.salas[p.id] || []).forEach(function (s) {
          var bloco = h('div', { class: 'sala' }, h('div', { class: 'sala-nome' }, h('span', { texto: '# ' + s.nome }),
            h('button', { class: 'icone', title: 'Nova sessão nesta sala', texto: '＋', onclick: function () { novaSessao(s.id); } })));
          (E.sessoes[s.id] || []).forEach(function (x) {
            anexar(bloco, h('button', { class: 'item-nav' + (x.id === E.sessaoId ? ' ativo' : ''), texto: x.titulo, title: x.titulo, onclick: function () { abrirSessao(x.id); } }));
          });
          anexar(det, bloco);
        });
        anexar(det, h('button', { class: 'link', texto: '+ nova sala', onclick: novaSala }));
      }
      anexar(nav, det);
    });
  }
  function abrirProjeto(id, sessaoPreferida) {
    E.projetoId = id; lembrar();
    return api('/api/projetos/' + id + '/salas').then(function (salas) {
      E.salas[id] = salas;
      return Promise.all(salas.map(function (s) { return api('/api/salas/' + s.id + '/sessoes').then(function (x) { E.sessoes[s.id] = x; }); }));
    }).then(function () {
      var todas = (E.salas[id] || []).reduce(function (acc, s) { return acc.concat(E.sessoes[s.id] || []); }, []);
      var alvo = todas.find(function (s) { return s.id === sessaoPreferida; }) || todas[0];
      desenharProjetos(); desenharPainel();
      if (alvo) return abrirSessao(alvo.id);
      E.sessaoId = null; E.detalhe = null; desenharSessao();
    });
  }
  $('#novo-projeto').addEventListener('click', function () {
    var nome = h('input', { maxlength: 80 }), desc = h('input', { maxlength: 500 });
    var d = dialogo('Novo projeto', [h('label', { texto: 'Nome' }, nome), h('label', { texto: 'Descrição' }, desc),
      h('p', { class: 'nota', texto: 'Cada projeto tem memória, arquivos e política de dados próprios. Nada é compartilhado entre projetos.' })],
      [h('button', { class: 'primario', texto: 'Criar', onclick: function () {
        api('/api/projetos', { method: 'POST', corpo: { nome: nome.value, descricao: desc.value } })
          .then(function (p) { d.close(); return carregarProjetos().then(function () { return abrirProjeto(p.id); }); }).catch(falha);
      } })]);
  });
  function novaSala() {
    var nome = h('input', { maxlength: 80 });
    var d = dialogo('Nova sala', [h('label', { texto: 'Nome da sala' }, nome)], [h('button', { class: 'primario', texto: 'Criar', onclick: function () {
      api('/api/projetos/' + E.projetoId + '/salas', { method: 'POST', corpo: { nome: nome.value } }).then(function () { d.close(); abrirProjeto(E.projetoId); }).catch(falha);
    } })]);
  }
  function novaSessao(salaId) {
    var titulo = h('input', { maxlength: 120, placeholder: 'Ex.: Meta de acuracidade 2027' });
    var d = dialogo('Nova sessão de trabalho', [h('label', { texto: 'Título' }, titulo)], [h('button', { class: 'primario', texto: 'Criar', onclick: function () {
      api('/api/salas/' + salaId + '/sessoes', { method: 'POST', corpo: { titulo: titulo.value } })
        .then(function (s) { d.close(); return abrirProjeto(E.projetoId, s.id); }).catch(falha);
    } })]);
  }

  function abrirSessao(id) {
    E.sessaoId = id; lembrar();
    $('#lateral').classList.remove('aberto');
    return api('/api/sessoes/' + id).then(function (d) {
      E.detalhe = d;
      $('#limite-rodadas').value = String(d.sessao.limite_rodadas);
      desenharProjetos(); desenharSessao();
      (d.emAndamento || []).forEach(acompanhar);
    }).catch(falha);
  }
  function recarregarSessao() {
    if (!E.sessaoId) return Promise.resolve();
    return api('/api/sessoes/' + E.sessaoId).then(function (d) { E.detalhe = d; desenharSessao(); });
  }

  // ---------- sala central ----------
  function desenharSessao() {
    var cab = limpar($('#cabecalho-sessao')), conv = limpar($('#conversa'));
    $('#compositor').hidden = !E.detalhe;
    if (!E.detalhe) {
      anexar(conv, h('div', { class: 'vazio' }, h('h3', { texto: 'Nenhuma sessão aberta' }), h('p', { texto: 'Crie uma sessão em uma sala do projeto (botão ＋ ao lado da sala).' })));
      return;
    }
    var s = E.detalhe.sessao;
    anexar(cab, [
      h('h2', { texto: s.titulo }),
      h('span', { class: 'mudo', texto: 'Rodadas: ' + s.limite_rodadas }),
      h('span', { class: 'mudo', texto: 'Gasto real: ' + usd(E.detalhe.gasto_real_usd) + ' / limite ' + usd(s.limite_gasto_usd !== null ? s.limite_gasto_usd : E.estado.limitesPadrao.sessao_usd) + (s.limite_gasto_usd !== null ? '' : ' (padrão)') }),
      h('button', { class: 'secundario', texto: 'Limites', onclick: editarLimites })
    ]);
    if (E.modo === 'execucao') return desenharExecucao(conv);
    var execs = E.detalhe.execucoes;
    if (!execs.length) {
      var ag = E.estado.agentes.filter(function (a) { return a.ativo; });
      anexar(conv, h('div', { class: 'boas-vindas' },
        h('div', { class: 'roda' }, ag.map(function (a) { return avatar(a); })),
        h('h3', { texto: 'Como o Conselho trabalha' }),
        h('div', { class: 'cartoes-modo' },
          cartaoModo('Individual', 'Uma conversa direta com um agente. Use @nome ou escolha abaixo.'),
          cartaoModo('Comparação', 'A mesma pergunta para vários agentes em paralelo, lado a lado.'),
          cartaoModo('Conselho', 'Respostas independentes → revisão cruzada → síntese da Eva com consensos, divergências e evidências.'),
          cartaoModo('Execução', 'Decisões salvas viram plano de ação com responsáveis e prazos.')),
        h('p', { class: 'mudo', texto: 'Toda resposta mostra a origem: Modelo conectado, Demonstração ou Sem IA.' })));
    }
    execs.forEach(function (ex) { anexar(conv, blocoExecucao(ex)); });
    conv.scrollTop = conv.scrollHeight;
  }

  function cartaoModo(t, d) { return h('div', { class: 'cartao-modo' }, h('strong', { texto: t }), h('span', { texto: d })); }
  var NOME_MODO = { individual: 'Individual', comparacao: 'Comparação', conselho: 'Conselho' };
  function blocoExecucao(ex) {
    var msgs = E.detalhe.mensagens.filter(function (m) { return m.execucao_id === ex.id; });
    var pergunta = msgs.find(function (m) { return m.etapa === 'pergunta'; });
    var participantes = JSON.parse(ex.participantes).map(function (id) { var a = agente(id); return a ? a.nome : id; });
    var bloco = h('section', { class: 'execucao', 'data-exec': ex.id },
      h('div', { class: 'pergunta', texto: pergunta ? pergunta.conteudo : ex.pergunta }),
      h('div', { class: 'meta-exec', texto: NOME_MODO[ex.modo] + ' · ' + participantes.join(', ') + ' · ' + data(ex.iniciado_em) + ' · ' + rotuloStatusExec(ex) }));
    anexar(bloco, painelExecucao(ex, msgs));
    var grupos = {};
    msgs.filter(function (m) { return m.etapa === 'resposta' || m.etapa === 'revisao'; }).forEach(function (m) {
      var k = m.rodada + ':' + m.etapa; (grupos[k] = grupos[k] || []).push(m);
    });
    Object.keys(grupos).sort().forEach(function (k) {
      var g = grupos[k], et = g[0].etapa;
      anexar(bloco, h('div', { class: 'rodada-titulo', texto: 'Rodada ' + g[0].rodada + ' — ' + (et === 'resposta' ? (ex.modo === 'conselho' ? 'respostas independentes' : 'respostas') : 'revisão cruzada') }));
      anexar(bloco, h('div', { class: 'grade' }, g.map(cartaoMensagem)));
    });
    var sinteses = E.detalhe.sinteses.filter(function (s) { return s.execucao_id === ex.id; });
    var msgSinteseAberta = msgs.find(function (m) { return m.etapa === 'sintese' && m.status === 'transmitindo'; });
    if (msgSinteseAberta) anexar(bloco, h('div', { class: 'sintese' }, h('h3', { texto: 'Síntese da Eva (em andamento)' }), cartaoMensagem(msgSinteseAberta)));
    sinteses.forEach(function (s) { anexar(bloco, blocoSintese(s, ex)); });
    var acoes = h('div', { class: 'acoes-exec' });
    if (ex.status === 'executando') anexar(acoes, h('button', { class: 'perigo', texto: '■ Interromper rodada', onclick: function () { api('/api/execucoes/' + ex.id + '/cancelar', { method: 'POST' }).catch(falha); } }));
    if (['cancelada', 'interrompida', 'erro'].indexOf(ex.status) >= 0) anexar(acoes, h('button', { texto: '↻ Retomar (sem repetir o que concluiu)', onclick: function () { acao(ex.id, 'retomar'); } }));
    if (ex.status === 'concluida' && ex.modo === 'conselho') anexar(acoes, h('button', { texto: '⟲ Solicitar revisão (nova rodada)', onclick: function () { acao(ex.id, 'revisar'); } }));
    if (acoes.childNodes.length) anexar(bloco, acoes);
    return bloco;
  }
  function painelExecucao(ex, msgs) {
    var agentesMsgs = msgs.filter(function (m) { return m.etapa !== 'pergunta'; });
    var ok = agentesMsgs.filter(function (m) { return m.status === 'concluida'; }).length;
    var falhas = agentesMsgs.filter(function (m) { return ['erro', 'bloqueada', 'indisponivel'].indexOf(m.status) >= 0; }).length;
    var custo = agentesMsgs.reduce(function (t, m) { return t + (m.origem === 'real' ? (m.custo_usd !== null ? m.custo_usd : (m.custo_estimado_usd || 0)) : 0); }, 0);
    var fim = ex.concluido_em ? new Date(ex.concluido_em) : new Date();
    var duracao = (fim - new Date(ex.iniciado_em)) / 1000;
    var origens = {};
    agentesMsgs.forEach(function (m) { origens[m.status === 'indisponivel' ? 'indisponivel' : m.origem] = 1; });
    var passos = null;
    if (ex.modo === 'conselho') {
      var temResp = msgs.some(function (m) { return m.etapa === 'resposta'; });
      var temRev = msgs.some(function (m) { return m.etapa === 'revisao'; });
      var temSint = E.detalhe.sinteses.some(function (s) { return s.execucao_id === ex.id; }) || msgs.some(function (m) { return m.etapa === 'sintese'; });
      var rodando = ex.status === 'executando';
      var estado = function (feito, proximoFeito) { return proximoFeito || (feito && !rodando) ? 'feito' : feito ? 'ativo' : 'pendente'; };
      passos = h('ol', { class: 'passos' },
        h('li', { class: estado(temResp, temRev || temSint), texto: '1 Respostas independentes' }),
        h('li', { class: temRev ? estado(true, temSint) : (temSint ? 'pulado' : 'pendente'), texto: temSint && !temRev ? '2 Revisão (não aplicável)' : '2 Revisão cruzada' }),
        h('li', { class: estado(temSint, false), texto: '3 Síntese da Eva' }));
    }
    return h('div', { class: 'painel-exec' }, passos,
      h('div', { class: 'metricas' },
        metrica('Concluídas', ok), metrica('Falhas', falhas, falhas ? 'ruim' : ''), metrica('Tempo', duracao.toFixed(1) + ' s'),
        metrica('Custo real', origens.real ? usd(custo) : 'US$ 0'),
        h('div', { class: 'metrica origem' }, Object.keys(origens).map(seloOrigem))));
  }
  function metrica(rotulo, valor, cls) { return h('div', { class: 'metrica ' + (cls || '') }, h('span', { texto: rotulo }), h('strong', { texto: String(valor) })); }
  function rotuloStatusExec(ex) {
    return { executando: 'em execução', concluida: 'concluída', cancelada: 'interrompida', erro: 'erro', interrompida: 'interrompida (servidor reiniciou)' }[ex.status] || ex.status;
  }
  function acao(execId, tipo) {
    api('/api/execucoes/' + execId + '/' + tipo, { method: 'POST' }).then(function () { return recarregarSessao(); }).then(function () { acompanhar(execId); }).catch(falha);
  }

  function cartaoMensagem(m) {
    var a = agente(m.autor) || {};
    var corpo = h('div', { class: 'msg-corpo' + (m.status === 'transmitindo' ? ' cursor' : ''), 'data-corpo': m.id, html: M.paraHtml(m.conteudo) });
    var rodape = [];
    if (m.duracao_ms !== null) rodape.push(h('span', { texto: '⏱ ' + seg(m.duracao_ms) }));
    if (m.tokens_entrada !== null) rodape.push(h('span', { texto: m.tokens_entrada + ' → ' + m.tokens_saida + ' tokens' }));
    if (m.origem === 'real') rodape.push(h('span', { title: 'Estimativa prévia (teto) e custo real calculado com o uso informado pelo provedor', texto: 'estimado ' + usd(m.custo_estimado_usd) + ' · real ' + usd(m.custo_usd) }));
    return h('article', { class: 'msg cartao', style: '--cor:' + (a.cor || '#94a3b8'), 'data-msg': m.id },
      h('div', { class: 'msg-topo' },
        avatar(a, m.agente_nome || m.autor),
        h('span', { class: 'msg-nome', texto: m.agente_nome || m.autor }),
        h('span', { class: 'msg-modelo', texto: (m.modelo || '') + (m.provedor_id ? ' · ' + m.provedor_id : '') }),
        m.status === 'indisponivel' ? seloOrigem('indisponivel') : seloOrigem(m.origem),
        ROTULO_STATUS[m.status] ? h('span', { class: 'selo status-' + m.status, texto: ROTULO_STATUS[m.status] }) : null),
      corpo,
      m.erro ? h('div', { class: m.status === 'concluida' ? 'msg-aviso' : 'msg-erro', texto: m.erro }) : null,
      rodape.length ? h('div', { class: 'msg-rodape' }, rodape) : null);
  }

  function lista(itens, fn) { return itens.length ? h('ul', null, itens.map(function (i) { return h('li', null, fn ? fn(i) : String(i)); })) : h('p', { class: 'mudo', texto: '—' }); }
  function blocoSintese(s, ex) {
    var consensos = JSON.parse(s.consensos), divergencias = JSON.parse(s.divergencias), evidencias = JSON.parse(s.evidencias), riscos = JSON.parse(s.riscos);
    var titulo = { real: 'Síntese da Eva', demonstracao: 'Síntese de demonstração', local: 'Síntese automática sem IA' }[s.origem];
    return h('div', { class: 'sintese' },
      h('h3', null, h('span', { texto: titulo + ' — rodada ' + s.rodada }), seloOrigem(s.origem)),
      h('div', { class: 'msg-corpo', html: M.paraHtml(s.texto) }),
      h('div', { class: 'sintese-grade' },
        h('div', null, h('h4', { texto: 'Consensos' }), lista(consensos)),
        h('div', null, h('h4', { texto: 'Riscos' }), lista(riscos))),
      h('div', { style: 'margin-top:10px' }, h('h4', { texto: 'Divergências' }),
        divergencias.length ? h('table', { class: 'tabela' }, h('thead', null, h('tr', null, h('th', { texto: 'Tema' }), h('th', { texto: 'Posições' }), h('th', { texto: 'Avaliação' }))),
          h('tbody', null, divergencias.map(function (d) {
            return h('tr', null, h('td', { texto: d.tema }), h('td', null, d.posicoes.map(function (p) { return h('div', null, h('strong', { texto: p.agente + ': ' }), p.posicao); })), h('td', { texto: d.avaliacao || '' }));
          }))) : h('p', { class: 'mudo', texto: s.origem === 'local' ? 'Não avaliadas (sem IA).' : 'Nenhuma divergência relevante apontada.' })),
      evidencias.length ? h('div', { style: 'margin-top:10px' }, h('h4', { texto: 'Evidências' }), h('table', { class: 'tabela' },
        h('thead', null, h('tr', null, h('th', { texto: 'Afirmação' }), h('th', { texto: 'Agente' }), h('th', { texto: 'Tipo' }), h('th', { texto: 'Verificar?' }))),
        h('tbody', null, evidencias.map(function (e) { return h('tr', null, h('td', { texto: e.afirmacao }), h('td', { texto: e.agente || '' }), h('td', { texto: e.tipo || '' }), h('td', { texto: e.verificar ? 'sim' : 'não' })); })))) : null,
      s.recomendacao ? h('div', { class: 'recomendacao' }, h('h4', { texto: 'Recomendação' }), h('div', { html: M.paraHtml(s.recomendacao) })) : null,
      h('div', { class: 'acoes-exec' }, h('button', { class: 'primario', texto: '✓ Salvar decisão e gerar plano de ação', onclick: function () { salvarDecisao(s, ex); } })));
  }

  function salvarDecisao(s, ex) {
    var titulo = h('input', { maxlength: 200, value: ex.pergunta.slice(0, 120) });
    var texto = h('textarea', { rows: 5 }); texto.value = s.recomendacao || '';
    var tarefas = h('div');
    function linhaTarefa(desc) {
      var l = h('div', { class: 'tarefa-linha' }, h('input', { placeholder: 'Ação', value: desc || '' }), h('input', { placeholder: 'Responsável' }), h('input', { type: 'date' }),
        h('button', { class: 'icone', type: 'button', texto: '✕', onclick: function () { l.remove(); } }));
      tarefas.appendChild(l);
    }
    JSON.parse(s.consensos).slice(0, 5).forEach(linhaTarefa);
    if (!tarefas.childNodes.length) linhaTarefa('');
    var d = dialogo('Salvar decisão e plano de ação', [
      s.origem !== 'real' ? h('p', { class: 'nota alerta', texto: 'Atenção: esta síntese é ' + (s.origem === 'demonstracao' ? 'de DEMONSTRAÇÃO' : 'sem IA') + '. A origem ficará registrada na decisão.' }) : null,
      h('label', { texto: 'Título da decisão' }, titulo), h('label', { texto: 'Decisão (texto final aprovado por você)' }, texto),
      h('label', { texto: 'Plano de ação — tarefas propostas (nada é executado automaticamente)' }), tarefas,
      h('button', { type: 'button', class: 'link', texto: '+ tarefa', onclick: function () { linhaTarefa(''); } })
    ], [h('button', { class: 'primario', texto: 'Salvar decisão', onclick: function () {
      var lista = Array.prototype.map.call(tarefas.children, function (l) { var i = l.querySelectorAll('input'); return { descricao: i[0].value.trim(), responsavel: i[1].value, prazo: i[2].value }; })
        .filter(function (t) { return t.descricao; });
      api('/api/sinteses/' + s.id + '/decisao', { method: 'POST', corpo: { titulo: titulo.value, texto: texto.value, tarefas: lista } })
        .then(function () { d.close(); avisar('Decisão salva na memória do projeto. Plano de ação no modo Execução.'); carregarProjetos(); if (E.aba === 'memoria') desenharPainel(); })
        .catch(falha);
    } })]);
  }

  function desenharExecucao(conv) {
    anexar(conv, h('p', { class: 'nota', texto: 'Modo Execução: decisões aprovadas viram planos de ação. As tarefas nascem "propostas" e só mudam de status por você. Nenhuma ação externa é executada pelo sistema.' }));
    api('/api/projetos/' + E.projetoId + '/decisoes').then(function (ds) {
      if (!ds.length) return anexar(conv, h('div', { class: 'vazio' }, h('h3', { texto: 'Nenhuma decisão salva neste projeto' }), h('p', { texto: 'Salve uma decisão a partir de uma síntese do Conselho.' })));
      ds.forEach(function (d) {
        anexar(conv, h('div', { class: 'bloco' }, h('h4', { texto: d.titulo }), h('div', { class: 'msg-corpo', html: M.paraHtml(d.texto) }), h('p', { class: 'mudo', texto: data(d.criado_em) }),
          d.tarefas.length ? h('table', { class: 'tabela' }, h('thead', null, h('tr', null, h('th', { texto: 'Tarefa' }), h('th', { texto: 'Responsável' }), h('th', { texto: 'Prazo' }), h('th', { texto: 'Status' }))),
            h('tbody', null, d.tarefas.map(function (t) {
              var sel = h('select', { onchange: function () { api('/api/tarefas/' + t.id, { method: 'PATCH', corpo: { status: sel.value } }).then(function () { avisar('Tarefa atualizada.'); }).catch(falha); } },
                ['proposta', 'aprovada', 'em_andamento', 'concluida', 'cancelada'].map(function (st) { return h('option', { value: st, selected: st === t.status, texto: st.replace('_', ' ') }); }));
              return h('tr', null, h('td', { texto: t.descricao }), h('td', { texto: t.responsavel }), h('td', { texto: t.prazo || '' }), h('td', null, sel));
            }))) : h('p', { class: 'mudo', texto: 'Sem tarefas.' })));
      });
    }).catch(falha);
  }

  function editarLimites() {
    var s = E.detalhe.sessao, p = E.projetos.find(function (x) { return x.id === E.projetoId; }) || {};
    var rod = h('input', { type: 'number', min: 1, max: 5, value: s.limite_rodadas });
    var lim = h('input', { type: 'number', min: 0, step: '0.01', value: s.limite_gasto_usd === null ? '' : s.limite_gasto_usd, placeholder: 'padrão do servidor: US$ ' + E.estado.limitesPadrao.sessao_usd });
    var limP = h('input', { type: 'number', min: 0, step: '0.01', value: p.limite_gasto_usd === null || p.limite_gasto_usd === undefined ? '' : p.limite_gasto_usd, placeholder: 'padrão do servidor: US$ ' + E.estado.limitesPadrao.projeto_mensal_usd + '/mês' });
    var d = dialogo('Limites', [
      h('label', { texto: 'Limite de rodadas da sessão (1 = só respostas; 2 = + revisão cruzada)' }, rod),
      h('label', { texto: 'Limite de gasto da sessão (US$)' }, lim),
      h('label', { texto: 'Limite de gasto do projeto "' + (p.nome || '') + '" (US$ por mês)' }, limP),
      h('p', { class: 'nota', texto: 'Antes de cada chamada real, o sistema soma o gasto já feito ao custo máximo estimado (entrada estimada + teto de saída). Se ultrapassar qualquer limite (sessão: total da sessão; projeto e provedor: mês corrente), a chamada é bloqueada. Campo vazio = limite padrão do servidor (.env); nunca há uso sem limite.' })
    ], [h('button', { class: 'primario', texto: 'Salvar', onclick: function () {
      Promise.all([
        api('/api/sessoes/' + s.id, { method: 'PATCH', corpo: { limite_rodadas: Number(rod.value), limite_gasto_usd: lim.value } }),
        api('/api/projetos/' + E.projetoId, { method: 'PATCH', corpo: { limite_gasto_usd: limP.value } })
      ]).then(function () { d.close(); carregarProjetos(); return recarregarSessao(); }).catch(falha);
    } })]);
  }

  // ---------- streaming ----------
  function acompanhar(execId) {
    if (E.fontes[execId]) return;
    var fonte = new EventSource('/api/execucoes/' + execId + '/eventos');
    E.fontes[execId] = fonte;
    var redesenhar = agendar(function () { if (E.detalhe && E.modo !== 'execucao') substituirExecucao(execId); });
    fonte.onmessage = function (ev) {
      var e = JSON.parse(ev.data);
      if (!E.detalhe) return;
      if (e.tipo === 'delta') {
        var m = E.detalhe.mensagens.find(function (x) { return x.id === e.mensagemId; });
        if (m) { m.conteudo += e.delta; var el = document.querySelector('[data-corpo="' + e.mensagemId + '"]'); if (el) { el.innerHTML = M.paraHtml(m.conteudo); rolar(); } }
        return;
      }
      if (e.tipo === 'mensagem' || e.tipo === 'mensagem_fim') { upsert(E.detalhe.mensagens, e.mensagem); redesenhar(); }
      else if (e.tipo === 'sintese') { upsert(E.detalhe.sinteses, e.sintese); redesenhar(); }
      else if (e.tipo === 'execucao') { var ex = E.detalhe.execucoes.find(function (x) { return x.id === execId; }); if (ex) ex.status = e.status; redesenhar(); }
      else if (e.tipo === 'fim') { fonte.close(); delete E.fontes[execId]; recarregarSessao(); carregarEstado(); }
    };
    fonte.onerror = function () { fonte.close(); delete E.fontes[execId]; setTimeout(recarregarSessao, 800); };
  }
  function agendar(fn) { var t = null; return function () { if (t) return; t = setTimeout(function () { t = null; fn(); }, 60); }; }
  function upsert(arr, item) { var i = arr.findIndex(function (x) { return x.id === item.id; }); if (i >= 0) arr[i] = item; else arr.push(item); }
  function substituirExecucao(execId) {
    var ex = E.detalhe.execucoes.find(function (x) { return x.id === execId; });
    var atual = document.querySelector('[data-exec="' + execId + '"]');
    if (ex && atual) { atual.replaceWith(blocoExecucao(ex)); rolar(); }
  }
  function rolar() { var c = $('#conversa'); if (c.scrollHeight - c.scrollTop - c.clientHeight < 260) c.scrollTop = c.scrollHeight; }

  // ---------- compositor ----------
  Array.prototype.forEach.call(document.querySelectorAll('.modo'), function (b) {
    b.addEventListener('click', function () {
      E.modo = b.dataset.modo;
      Array.prototype.forEach.call(document.querySelectorAll('.modo'), function (x) { x.classList.toggle('ativo', x === b); });
      $('#pergunta').disabled = E.modo === 'execucao'; $('#enviar').disabled = E.modo === 'execucao';
      desenharEscolhaParticipantes(); desenharSessao();
    });
  });
  function desenharEscolhaParticipantes() {
    var c = limpar($('#participantes-escolha'));
    if (!E.estado || E.modo === 'execucao') return;
    var ativos = E.estado.agentes.filter(function (a) { return a.ativo && (E.modo === 'individual' || !a.coordenador); });
    if (E.modo === 'individual' && !ativos.some(function (a) { return a.id === E.agenteIndividual; })) E.agenteIndividual = (ativos.find(function (a) { return !a.coordenador; }) || ativos[0] || {}).id;
    anexar(c, h('span', { class: 'mudo', texto: E.modo === 'individual' ? 'Conversar com:' : 'Participantes (clique para excluir):' }));
    ativos.forEach(function (a) {
      var p = provedor(a.provedor_id) || {};
      var cls = E.modo === 'individual' ? (a.id === E.agenteIndividual ? ' escolhido' : '') : (E.excluidos.has(a.id) ? ' desligado' : '');
      anexar(c, h('button', { type: 'button', class: 'chip' + cls, style: '--cor:' + a.cor, title: a.funcao + ' — ' + a.modelo + ' (' + (p.situacao || '') + ')', onclick: function () {
        if (E.modo === 'individual') E.agenteIndividual = a.id;
        else if (E.excluidos.has(a.id)) E.excluidos.delete(a.id); else E.excluidos.add(a.id);
        desenharEscolhaParticipantes();
      } }, h('span', { class: 'bolinha' }), '@' + a.id, h('span', { class: 'selo ' + (p.situacao === 'conectado' ? 'real' : p.situacao || 'local'), texto: p.situacao === 'conectado' ? 'real' : p.situacao === 'demonstracao' ? 'demo' : 'indisp.' })));
    });
  }
  $('#compositor').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var texto = $('#pergunta').value.trim();
    if (!texto || !E.sessaoId || E.modo === 'execucao') return;
    $('#enviar').disabled = true;
    api('/api/sessoes/' + E.sessaoId + '/perguntas', { method: 'POST', corpo: {
      texto: texto, modo: E.modo, excluir: Array.from(E.excluidos), agente: E.agenteIndividual, limite_rodadas: Number($('#limite-rodadas').value)
    } }).then(function (r) {
      $('#pergunta').value = '';
      return recarregarSessao().then(function () { acompanhar(r.execucaoId); });
    }).catch(falha).then(function () { $('#enviar').disabled = false; });
  });
  $('#pergunta').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); $('#compositor').requestSubmit(); }
  });
  $('#pergunta').addEventListener('input', function () {
    var t = $('#pergunta'), antes = t.value.slice(0, t.selectionStart), m = antes.match(/@([a-z0-9_]*)$/i), caixa = $('#sugestoes-mencao');
    limpar(caixa);
    if (!m || !E.estado) { caixa.hidden = true; return; }
    var op = E.estado.agentes.filter(function (a) { return a.ativo && a.id.indexOf(m[1].toLowerCase()) === 0; });
    if (!op.length) { caixa.hidden = true; return; }
    op.forEach(function (a) {
      anexar(caixa, h('button', { type: 'button', texto: '@' + a.id + ' — ' + a.funcao, onclick: function () {
        t.value = antes.replace(/@([a-z0-9_]*)$/i, '@' + a.id + ' ') + t.value.slice(t.selectionStart); caixa.hidden = true; t.focus();
      } }));
    });
    caixa.hidden = false;
  });

  // ---------- painel lateral ----------
  Array.prototype.forEach.call(document.querySelectorAll('.aba'), function (b) {
    b.addEventListener('click', function () {
      E.aba = b.dataset.aba;
      Array.prototype.forEach.call(document.querySelectorAll('.aba'), function (x) { x.classList.toggle('ativa', x === b); });
      desenharPainel();
    });
  });
  function desenharPainel() {
    var c = limpar($('#conteudo-painel'));
    if (!E.estado) return;
    ({ participantes: painelParticipantes, memoria: painelMemoria, arquivos: painelArquivos, integracoes: painelIntegracoes })[E.aba](c);
  }

  function painelParticipantes(c) {
    anexar(c, h('p', { class: 'nota', texto: 'Agentes são papéis configurados NESTE workspace e chamados pela API oficial de cada provedor. Eles não acessam as memórias, conversas ou ferramentas das suas assinaturas (ChatGPT, Claude.ai, Grok etc.).' }));
    E.estado.agentes.forEach(function (a) {
      var p = provedor(a.provedor_id) || {};
      anexar(c, h('div', { class: 'bloco', style: 'border-left:4px solid ' + a.cor },
        h('h4', null, h('span', { class: 'com-avatar' }, avatar(a), h('span', { texto: a.nome + ' (@' + a.id + ')' + (a.coordenador ? ' — coordenadora' : '') })),
          h('span', { class: 'selo ' + (p.situacao === 'conectado' ? 'real' : p.situacao), texto: p.situacao === 'conectado' ? 'conectado' : p.situacao === 'demonstracao' ? 'demonstração' : 'indisponível' })),
        h('div', { class: 'mudo', texto: a.funcao }),
        h('div', { style: 'font-size:12px', texto: (p.nome || a.provedor_id) + ' · ' + a.modelo + (a.ativo ? '' : ' · INATIVO') }),
        h('div', { class: 'bloco-acoes' }, h('button', { texto: 'Editar', onclick: function () { editarAgente(a); } }))));
    });
    anexar(c, h('button', { texto: '+ Novo agente', onclick: function () { editarAgente(null); } }));
  }
  function editarAgente(a) {
    var novo = !a; a = a || { id: '', nome: '', funcao: '', instrucoes: '', provedor_id: 'anthropic', modelo: '', cor: '#0ea5e9', ativo: 1, max_tokens_saida: 4000 };
    var f = {
      id: h('input', { value: a.id, disabled: !novo, placeholder: 'ex.: auditor' }), nome: h('input', { value: a.nome }), funcao: h('input', { value: a.funcao }),
      instrucoes: h('textarea', { rows: 6 }), provedor_id: h('select', null, E.estado.provedores.map(function (p) { return h('option', { value: p.id, selected: p.id === a.provedor_id, texto: p.nome }); })),
      modelo: h('input', { value: a.modelo, list: 'modelos-conhecidos' }), cor: h('input', { type: 'color', value: a.cor }),
      max_tokens_saida: h('input', { type: 'number', min: 256, max: 64000, value: a.max_tokens_saida }), ativo: h('input', { type: 'checkbox', checked: !!a.ativo })
    };
    f.instrucoes.value = a.instrucoes;
    var modelos = h('datalist', { id: 'modelos-conhecidos' }, E.estado.provedores.reduce(function (acc, p) { return acc.concat(p.precos.map(function (x) { return h('option', { value: x.modelo }); })); }, []));
    var d = dialogo(novo ? 'Novo agente' : 'Editar ' + a.nome, [
      h('div', { class: 'linha' }, h('label', { texto: 'Identificador (@)' }, f.id), h('label', { texto: 'Nome' }, f.nome)),
      h('label', { texto: 'Função' }, f.funcao), h('label', { texto: 'Instruções (papel do agente)' }, f.instrucoes),
      h('div', { class: 'linha' }, h('label', { texto: 'Provedor' }, f.provedor_id), h('label', { texto: 'Modelo' }, f.modelo), modelos),
      h('div', { class: 'linha' }, h('label', { texto: 'Cor' }, f.cor), h('label', { texto: 'Máx. tokens de saída' }, f.max_tokens_saida)),
      h('label', { class: 'caixa' }, f.ativo, 'Ativo'),
      h('p', { class: 'nota', texto: 'Para o custo ser controlado, o modelo precisa ter preço cadastrado em Integrações.' })
    ], [h('button', { class: 'primario', texto: 'Salvar', onclick: function () {
      var corpo = { nome: f.nome.value, funcao: f.funcao.value, instrucoes: f.instrucoes.value, provedor_id: f.provedor_id.value, modelo: f.modelo.value, cor: f.cor.value, max_tokens_saida: Number(f.max_tokens_saida.value), ativo: f.ativo.checked };
      (novo ? api('/api/agentes', { method: 'POST', corpo: Object.assign({ id: f.id.value }, corpo) }) : api('/api/agentes/' + a.id, { method: 'PUT', corpo: corpo }))
        .then(function () { d.close(); avisar('Agente salvo.'); return carregarEstado(); }).catch(falha);
    } })]);
  }

  function painelMemoria(c) {
    if (!E.projetoId) return;
    var busca = h('input', { type: 'search', placeholder: 'Buscar no projeto (memória, arquivos, conversas)' });
    var metodo = h('select', null, h('option', { value: 'textual', texto: 'Textual' }), h('option', { value: 'similaridade', texto: 'Similaridade local' }));
    metodo.value = E.buscaMetodo;
    var resultados = h('div');
    function buscar() {
      E.buscaMetodo = metodo.value; limpar(resultados);
      if (!busca.value.trim()) return;
      api('/api/projetos/' + E.projetoId + '/busca?metodo=' + metodo.value + '&q=' + encodeURIComponent(busca.value)).then(function (rs) {
        if (!rs.length) return anexar(resultados, h('p', { class: 'mudo', texto: 'Nada encontrado.' }));
        rs.forEach(function (r) { anexar(resultados, h('div', { class: 'bloco' }, h('div', { class: 'tipo-mem', texto: r.tipo + ' · ' + r.metodo + ' · ' + r.pontuacao.toFixed(2) }), h('strong', { texto: r.titulo }), h('div', { class: 'mudo', texto: r.trecho }))); });
      }).catch(falha);
    }
    busca.addEventListener('keydown', function (e) { if (e.key === 'Enter') buscar(); });
    anexar(c, [h('div', { class: 'linha' }, busca, h('div', { style: 'flex:0 0 130px' }, metodo)),
      h('p', { class: 'mudo', style: 'font-size:11.5px', texto: 'Similaridade local: aproximação por grafia, sem IA (não entende sinônimos). A busca semântica com embeddings entra na etapa 2.' }),
      resultados]);
    var tipo = h('select', null, ['fato', 'regra', 'decisao', 'fonte'].map(function (t) { return h('option', { value: t, texto: t }); }));
    var conteudo = h('textarea', { rows: 3, placeholder: 'Ex.: A meta de acuracidade de inventário é 98% (aprovada pela diretoria).' });
    var fonte = h('input', { placeholder: 'Fonte (documento, pessoa, sistema)' }), dataRef = h('input', { type: 'date' });
    anexar(c, h('div', { class: 'bloco' }, h('h4', { texto: 'Nova memória' }), h('div', { class: 'linha' }, tipo, dataRef), conteudo, fonte,
      h('div', { class: 'bloco-acoes' }, h('button', { class: 'primario', texto: 'Salvar memória', onclick: function () {
        api('/api/projetos/' + E.projetoId + '/memorias', { method: 'POST', corpo: { tipo: tipo.value, conteudo: conteudo.value, fonte: fonte.value, data_referencia: dataRef.value } })
          .then(function () { avisar('Memória salva.'); carregarProjetos(); desenharPainel(); }).catch(falha);
      } }), h('a', { href: '/api/projetos/' + E.projetoId + '/exportar', class: 'link', texto: 'Exportar projeto (JSON)' }))));
    var lista = h('div');
    anexar(c, [h('label', { class: 'caixa' }, h('input', { type: 'checkbox', checked: E.memoriaExcluidas, onchange: function (e) { E.memoriaExcluidas = e.target.checked; desenharPainel(); } }), 'Mostrar excluídas'), lista]);
    api('/api/projetos/' + E.projetoId + '/memorias' + (E.memoriaExcluidas ? '?excluidas=1' : '')).then(function (ms) {
      if (!ms.length) anexar(lista, h('p', { class: 'mudo', texto: 'Nenhuma memória neste projeto.' }));
      ms.forEach(function (m) {
        anexar(lista, h('div', { class: 'bloco' + (m.excluida ? ' mem-excluida' : '') },
          h('div', { class: 'tipo-mem', texto: m.tipo + ' · v' + m.versao + (m.data_referencia ? ' · ' + m.data_referencia : '') + (m.excluida ? ' · EXCLUÍDA' : '') }),
          h('div', { texto: m.conteudo }), m.fonte ? h('div', { class: 'mudo', style: 'font-size:12px', texto: 'Fonte: ' + m.fonte }) : null,
          h('div', { class: 'bloco-acoes' },
            m.excluida ? h('button', { texto: 'Restaurar', onclick: function () { api('/api/memorias/' + m.id + '/restaurar', { method: 'POST' }).then(desenharPainel).catch(falha); } })
              : [h('button', { texto: 'Corrigir', onclick: function () { corrigirMemoria(m); } }),
                 h('button', { class: 'perigo', texto: 'Excluir', onclick: function () { if (confirm('Excluir esta memória? O histórico continua preservado e ela pode ser restaurada.')) api('/api/memorias/' + m.id, { method: 'DELETE' }).then(function () { carregarProjetos(); desenharPainel(); }).catch(falha); } })],
            h('button', { texto: 'Histórico', onclick: function () { historicoMemoria(m); } }))));
      });
    }).catch(falha);
  }
  function corrigirMemoria(m) {
    var conteudo = h('textarea', { rows: 4 }); conteudo.value = m.conteudo;
    var fonte = h('input', { value: m.fonte }), motivo = h('input', { placeholder: 'Por que corrigir?' });
    var d = dialogo('Corrigir memória', [h('label', { texto: 'Conteúdo' }, conteudo), h('label', { texto: 'Fonte' }, fonte), h('label', { texto: 'Motivo' }, motivo)],
      [h('button', { class: 'primario', texto: 'Salvar nova versão', onclick: function () {
        api('/api/memorias/' + m.id, { method: 'PUT', corpo: { conteudo: conteudo.value, fonte: fonte.value, motivo: motivo.value } }).then(function () { d.close(); desenharPainel(); }).catch(falha);
      } })]);
  }
  function historicoMemoria(m) {
    api('/api/memorias/' + m.id + '/versoes').then(function (vs) {
      dialogo('Histórico da memória', h('table', { class: 'tabela' }, h('thead', null, h('tr', null, h('th', { texto: 'Versão' }), h('th', { texto: 'Conteúdo' }), h('th', { texto: 'Motivo' }), h('th', { texto: 'Quando' }))),
        h('tbody', null, vs.map(function (v) { return h('tr', null, h('td', { texto: 'v' + v.versao + (v.excluida ? ' (excluída)' : '') }), h('td', { texto: v.conteudo }), h('td', { texto: v.motivo }), h('td', { texto: data(v.registrado_em) })); }))));
    }).catch(falha);
  }

  function painelArquivos(c) {
    if (!E.projetoId) return;
    var entrada = h('input', { type: 'file', multiple: true, accept: '.pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp,.gif,.html,.htm,.txt,.md,.json' });
    anexar(c, [h('div', { class: 'bloco' }, h('h4', { texto: 'Biblioteca do projeto' }), entrada,
      h('p', { class: 'mudo', style: 'font-size:12px', texto: 'PDF e Excel (.xlsx) têm o texto extraído aqui no servidor (com limite de páginas, linhas e tempo). CSV, texto, HTML e JSON também. .xls antigo fica pendente. Imagens são só guardadas. Política de prompt injection agora: ' + ((E.estado && E.estado.politicaInjecao) === 'alertar' ? 'alertar (envia marcado como não confiável)' : 'bloquear (não envia ao modelo)') + '. Documentos só seguem para o provedor se a política do projeto permitir (aba Integrações).' }))]);
    entrada.addEventListener('change', function () {
      Array.prototype.forEach.call(entrada.files, function (arq) {
        var leitor = new FileReader();
        leitor.onload = function () {
          var b64 = String(leitor.result).split(',')[1] || '';
          api('/api/projetos/' + E.projetoId + '/documentos', { method: 'POST', corpo: { nome: arq.name, conteudoBase64: b64 } })
            .then(function (d) {
              if (d.bloqueado_injecao) avisar('Arquivo guardado, mas BLOQUEADO: não vai aos modelos. ' + d.alertas.join('; '), true);
              else if (d.alertas && d.alertas.length) avisar('Enviado com ALERTA (política alertar): ' + d.alertas.join('; '), true);
              else if (d.extracao === 'erro') avisar('Arquivo guardado, mas a extração falhou: ' + (d.extracao_detalhe || 'erro'), true);
              else avisar('Arquivo enviado.');
              carregarProjetos(); desenharPainel();
            }).catch(falha);
        };
        leitor.readAsDataURL(arq);
      });
    });
    var lista = h('div'); anexar(c, lista);
    api('/api/projetos/' + E.projetoId + '/documentos').then(function (ds) {
      if (!ds.length) anexar(lista, h('p', { class: 'mudo', texto: 'Nenhum arquivo.' }));
      ds.forEach(function (d) {
        anexar(lista, h('div', { class: 'bloco' }, h('h4', { texto: d.nome }),
          h('div', { class: 'mudo', style: 'font-size:12px', texto: (d.tamanho / 1024).toFixed(1) + ' KB · ' + ({ ok: d.caracteres + ' caracteres extraídos', sem_texto: 'sem texto extraível', pendente: 'extração pendente', erro: 'erro na extração' })[d.extracao] + (d.extracao_detalhe ? ' · ' + d.extracao_detalhe : '') + ' · ' + data(d.criado_em) }),
          d.alertas.length ? h('div', { class: 'nota alerta', texto: d.bloqueado_injecao
            ? '⚠ Bloqueado: este documento NÃO é enviado aos modelos. Motivo: ' + d.alertas.join('; ') + '. Política: bloquear (CONSELHO_POLITICA_INJECAO).'
            : '⚠ Possível prompt injection: ' + d.alertas.join('; ') + '. Política: alertar — o conteúdo vai aos modelos marcado como não confiável.' }) : null,
          h('div', { class: 'bloco-acoes' },
            d.caracteres > 0 ? h('button', { texto: 'Ver texto', onclick: function () { api('/api/documentos/' + d.id + '/texto').then(function (t) { dialogo(t.nome, h('pre', { texto: t.texto.slice(0, 20000) })); }).catch(falha); } }) : null,
            h('a', { class: 'link', href: '/api/documentos/' + d.id + '/arquivo', texto: 'Baixar' }),
            h('button', { class: 'perigo', texto: 'Excluir', onclick: function () { if (confirm('Excluir "' + d.nome + '" do projeto?')) api('/api/documentos/' + d.id, { method: 'DELETE' }).then(function () { carregarProjetos(); desenharPainel(); }).catch(falha); } }))));
      });
    }).catch(falha);
  }

  function painelIntegracoes(c) {
    var est = E.estado;
    anexar(c, h('div', { class: 'nota' + (est.chamadasPagasPermitidas ? '' : ' alerta') }, 'Uma chamada paga só acontece com as três travas liberadas: ',
      h('strong', { texto: '(1) chave no servidor, (2) CONSELHO_PERMITIR_CHAMADAS_PAGAS=sim, (3) autorização do provedor aqui. ' }),
      'Interruptor geral agora: ', h('strong', { texto: est.chamadasPagasPermitidas ? 'LIBERADO' : 'BLOQUEADO' }), '.'));
    est.provedores.forEach(function (p) {
      var limite = h('input', { type: 'number', min: 0, step: '0.01', placeholder: 'padrão do servidor: US$ ' + E.estado.limitesPadrao.provedor_mensal_usd + '/mês', value: p.limite_gasto_usd === null ? '' : p.limite_gasto_usd });
      anexar(c, h('div', { class: 'bloco' },
        h('h4', null, h('span', { texto: p.nome }), h('span', { class: 'selo ' + (p.situacao === 'conectado' ? 'real' : p.situacao), texto: p.situacao === 'conectado' ? 'conectado' : p.situacao === 'demonstracao' ? 'demonstração' : 'indisponível' })),
        h('div', { class: 'mudo', style: 'font-size:12px', texto: 'Chave (' + p.variavel_chave + '): ' + (p.chave_configurada ? 'configurada no servidor' : 'não configurada') + ' · Autorizado: ' + (p.autorizado_em ? data(p.autorizado_em) : 'não') + ' · Gasto real: ' + usd(p.gasto_real_usd) }),
        p.pendencias.length ? h('ul', { class: 'pendencias' }, p.pendencias.map(function (x) { return h('li', { texto: x }); })) : null,
        h('details', null, h('summary', { class: 'mudo', texto: 'Preços cadastrados (' + p.precos.length + ')' }),
          h('table', { class: 'tabela' }, h('tbody', null, p.precos.map(function (x) { return h('tr', null, h('td', { texto: x.modelo }), h('td', { texto: '$' + x.entrada_usd_mtok + ' / $' + x.saida_usd_mtok + ' por 1M' + (x.limiar_entrada_tokens ? ' (prompt ≥ ' + x.limiar_entrada_tokens + ' tok: ' + (x.entrada_longa_usd_mtok === null ? 'bloqueado' : '$' + x.entrada_longa_usd_mtok + ' / $' + x.saida_longa_usd_mtok) + ')' : '') }), h('td', { class: 'mudo', texto: (x.vigente_de === '2000-01-01' ? 'desde sempre' : 'de ' + x.vigente_de) + (x.vigente_ate ? ' até ' + x.vigente_ate : '') + (x.confianca !== 'oficial' ? ' · ' + x.confianca.toUpperCase() : '') }), h('td', { class: 'mudo', texto: x.fonte + ' (' + x.consultado_em + ')' })); }))),
          h('button', { class: 'link', texto: '+ preço de modelo', onclick: function () { novoPreco(p); } })),
        h('div', { class: 'linha', style: 'margin-top:6px' }, h('label', { texto: 'Limite de gasto do provedor (US$ por mês)' }, limite)),
        h('div', { class: 'bloco-acoes' },
          h('button', { texto: 'Salvar limite', onclick: function () { api('/api/provedores/' + p.id, { method: 'PUT', corpo: { limite_gasto_usd: limite.value } }).then(carregarEstado).then(function () { avisar('Limite salvo.'); }).catch(falha); } }),
          p.autorizado_em ? h('button', { class: 'perigo', texto: 'Revogar autorização', onclick: function () { api('/api/provedores/' + p.id, { method: 'PUT', corpo: { autorizar: false } }).then(carregarEstado).catch(falha); } })
            : h('button', { class: 'primario', texto: 'Autorizar uso real…', onclick: function () { autorizar(p); } }),
          h('button', { texto: p.habilitado ? 'Desabilitar' : 'Habilitar', onclick: function () { api('/api/provedores/' + p.id, { method: 'PUT', corpo: { habilitado: !p.habilitado } }).then(carregarEstado).catch(falha); } }))));
    });
    anexar(c, h('button', { texto: '+ Provedor compatível (ex.: modelo local, outro fornecedor)', onclick: novoProvedor }));
    if (E.projetoId) {
      var projeto = E.projetos.find(function (x) { return x.id === E.projetoId; }) || {};
      var tabela = h('tbody');
      anexar(c, h('div', { class: 'bloco', style: 'margin-top:12px' }, h('h4', { texto: 'Dados enviados por provedor — projeto ' + (projeto.nome || '') }),
        h('p', { class: 'mudo', style: 'font-size:12px', texto: 'Padrão conservador: só a pergunta e o histórico da sessão. Memória e documentos só seguem para o provedor marcado.' }),
        h('table', { class: 'tabela' }, h('thead', null, h('tr', null, h('th', { texto: 'Provedor' }), h('th', { texto: 'Memória' }), h('th', { texto: 'Documentos' }), h('th', { texto: 'Histórico' }))), tabela),
        h('div', { class: 'bloco-acoes' }, h('button', { class: 'primario', texto: 'Salvar política', onclick: function () {
          var listaPol = Array.prototype.map.call(tabela.children, function (tr) { var i = tr.querySelectorAll('input'); return { provedor_id: tr.dataset.p, enviar_memoria: i[0].checked, enviar_documentos: i[1].checked, enviar_historico: i[2].checked }; });
          api('/api/projetos/' + E.projetoId + '/compartilhamento', { method: 'PUT', corpo: { lista: listaPol } }).then(function () { avisar('Política salva.'); }).catch(falha);
        } }))));
      api('/api/projetos/' + E.projetoId + '/compartilhamento').then(function (cs) {
        cs.forEach(function (x) {
          anexar(tabela, h('tr', { 'data-p': x.provedor_id }, h('td', { texto: x.nome }),
            h('td', null, h('input', { type: 'checkbox', checked: !!x.enviar_memoria })), h('td', null, h('input', { type: 'checkbox', checked: !!x.enviar_documentos })), h('td', null, h('input', { type: 'checkbox', checked: !!x.enviar_historico }))));
        });
      }).catch(falha);
    }
    var corp = h('div');
    anexar(c, [h('h4', { style: 'margin:14px 0 6px', texto: 'Integrações corporativas (futuras, somente leitura)' }), corp,
      h('button', { texto: 'Ver auditoria', onclick: verAuditoria })]);
    api('/api/integracoes').then(function (is) {
      is.forEach(function (i) { anexar(corp, h('div', { class: 'bloco' }, h('h4', null, h('span', { texto: i.nome }), h('span', { class: 'selo local', texto: i.situacao })), h('div', { class: 'mudo', style: 'font-size:12px', texto: i.acesso + ' — ' + i.descricao }))); });
    });
  }
  function autorizar(p) {
    var conf = h('input', { placeholder: 'Digite AUTORIZO' });
    var d = dialogo('Autorizar chamadas pagas — ' + p.nome, [
      h('p', { texto: 'Ao autorizar, agentes deste provedor passam a fazer chamadas reais (pagas) quando a chave estiver no servidor e o interruptor geral liberado.' }),
      h('ul', null, h('li', { texto: 'Confira os preços cadastrados e defina limites de gasto (provedor, projeto e sessão).' }),
        h('li', { texto: 'Confira na política de dados do projeto o que pode ser enviado a este provedor.' }),
        h('li', { texto: 'A autorização fica registrada na auditoria e pode ser revogada a qualquer momento.' })),
      p.pendencias.filter(function (x) { return x.indexOf('autorizado') < 0; }).length ? h('p', { class: 'nota alerta', texto: 'Ainda faltará: ' + p.pendencias.filter(function (x) { return x.indexOf('autorizado') < 0; }).join('; ') }) : null,
      h('label', { texto: 'Confirmação' }, conf)
    ], [h('button', { class: 'primario', texto: 'Autorizar', onclick: function () {
      api('/api/provedores/' + p.id, { method: 'PUT', corpo: { autorizar: true, confirmacao: conf.value.trim() } }).then(function () { d.close(); avisar('Provedor autorizado.'); return carregarEstado(); }).catch(falha);
    } })]);
  }
  function novoPreco(p) {
    var modelo = h('input'), ent = h('input', { type: 'number', step: '0.01', min: 0 }), sai = h('input', { type: 'number', step: '0.01', min: 0 }), fonte = h('input', { placeholder: 'URL ou documento da tabela de preços' });
    var de = h('input', { type: 'date' }), ate = h('input', { type: 'date' }), lim = h('input', { type: 'number', min: 1, placeholder: 'opcional' }), entL = h('input', { type: 'number', step: '0.01', min: 0 }), saiL = h('input', { type: 'number', step: '0.01', min: 0 });
    var d = dialogo('Preço de modelo — ' + p.nome, [h('label', { texto: 'Modelo (ID exato da API)' }, modelo), h('div', { class: 'linha' }, h('label', { texto: 'Entrada US$/1M tokens' }, ent), h('label', { texto: 'Saída US$/1M tokens' }, sai)), h('div', { class: 'linha' }, h('label', { texto: 'Vigente a partir de (opcional)' }, de), h('label', { texto: 'Vigente até (opcional)' }, ate)), h('details', null, h('summary', { class: 'mudo', texto: 'Prompt longo (opcional)' }), h('label', { texto: 'A partir de quantos tokens de entrada' }, lim), h('div', { class: 'linha' }, h('label', { texto: 'Entrada longa US$/1M' }, entL), h('label', { texto: 'Saída longa US$/1M' }, saiL)), h('p', { class: 'nota', texto: 'Sem tarifa longa, chamadas acima do limiar são bloqueadas.' })), h('label', { texto: 'Fonte' }, fonte)],
      [h('button', { class: 'primario', texto: 'Salvar', onclick: function () {
        api('/api/provedores/' + p.id + '/precos', { method: 'PUT', corpo: { modelo: modelo.value, entrada_usd_mtok: ent.value, saida_usd_mtok: sai.value, fonte: fonte.value, vigente_de: de.value, vigente_ate: ate.value, limiar_entrada_tokens: lim.value, entrada_longa_usd_mtok: entL.value, saida_longa_usd_mtok: saiL.value } }).then(function () { d.close(); return carregarEstado(); }).catch(falha);
      } })]);
  }
  function novoProvedor() {
    var id = h('input', { placeholder: 'ex.: groq' }), nome = h('input', { placeholder: 'ex.: Groq' }), base = h('input', { placeholder: 'https://api.groq.com/openai/v1 (só hosts permitidos)' }), varr = h('input', { placeholder: 'ex.: CONSELHO_COMPAT_GROQ' });
    var d = dialogo('Novo provedor compatível (Chat Completions)', [h('div', { class: 'linha' }, h('label', { texto: 'Identificador' }, id), h('label', { texto: 'Nome' }, nome)), h('label', { texto: 'URL base da API' }, base), h('label', { texto: 'Variável de ambiente da chave (no servidor)' }, varr),
      h('p', { class: 'nota', texto: 'A chave nunca é digitada aqui: ela fica no arquivo .env do servidor, numa variável CONSELHO_COMPAT_NOME. Só HTTPS e hosts permitidos (CONSELHO_HOSTS_COMPATIVEIS no .env libera outros). Sem localhost nem IP.' })],
      [h('button', { class: 'primario', texto: 'Criar', onclick: function () {
        api('/api/provedores', { method: 'POST', corpo: { id: id.value, nome: nome.value, base_url: base.value, variavel_chave: varr.value } }).then(function () { d.close(); return carregarEstado(); }).catch(falha);
      } })]);
  }
  function verAuditoria() {
    api('/api/auditoria').then(function (as) {
      dialogo('Auditoria (últimos 300 eventos)', h('table', { class: 'tabela' }, h('thead', null, h('tr', null, h('th', { texto: 'Quando' }), h('th', { texto: 'Ação' }), h('th', { texto: 'Alvo' }), h('th', { texto: 'Detalhe' }))),
        h('tbody', null, as.map(function (a) { return h('tr', null, h('td', { texto: data(a.quando) }), h('td', { texto: a.acao }), h('td', { texto: a.alvo }), h('td', null, h('code', { texto: a.detalhe }))); }))));
    }).catch(falha);
  }

  iniciar();
})();
