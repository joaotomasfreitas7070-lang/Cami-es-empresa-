'use strict';
/* =====================================================================
   Comercial: orçamentos, contactos, entregas marcadas, assinatura e custo por hora.
   Tudo fica dentro da ficha do cliente (dados.clientes) ou da viagem,
   por isso não é preciso mudar nada na base de dados.
   ===================================================================== */
const ESTADOS_CONTACTO = { 'Por contactar': 'neutro', Contactado: 'medio', Respondeu: 'medio', Interessado: 'ok', Cliente: 'ok', 'Sem interesse': 'mau' };
const ESTADOS_ORC = { Rascunho: 'neutro', Enviado: 'medio', Aceite: 'ok', Recusado: 'mau' };
const LINHAS_ORC = {
  regular: ['Hora de camião com grua (serviço regular)', 'h', (p, c) => N(c?.precoHora) || p.precoHoraRegular],
  pontual: ['Hora de camião com grua (serviço pontual)', 'h', (p) => p.precoHoraPontual],
  meio: ['Meio-dia de camião com grua (4 horas)', 'un.', (p) => p.precoMeioDia],
  dia: ['Dia completo de camião com grua (8 horas)', 'un.', (p) => p.precoDia],
  km: ['Quilómetro adicional', 'km', (p) => p.precoKmExtra],
  outro: ['', 'un.', () => 0],
};
const cent = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const abrirSub = (nome, alvo) => {
  $('#abas button[data-aba="viagens"]').click(); mostrarSub($('[data-subnav="viagens"]'), nome);
  if (alvo) setTimeout(() => $(alvo).scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
};

const camiaoUnico = () => (dados.carrinhas.length === 1 ? dados.carrinhas[0].id : '');

const Comercial = {
  orcEdit: null, entEdit: null, contacto: null, filtroC: 'ligar', filtroE: 'proximas', assinar: null,
  gere: () => pode('clientes'),
  cli: (id) => dados.clientes.find((c) => c.id === id),
  // Ficha do cliente pelo nome; cria-a se ainda não existir.
  ficha(nome) {
    const n = nome.trim();
    let c = Clientes.fichaPorNome(n);
    if (!c) {
      c = { id: novoId(), _por: Equipa.userId(), nome: n, nif: '', contacto: '', telefone: '', email: '', morada: '', prazo: 30, precoHabitual: null, precoHora: null, notas: '' };
      dados.clientes.push(c);
    }
    return c;
  },
  orcamentos: () => dados.clientes.flatMap((c) => (c.orcamentos || []).map((o) => ({ o, c }))),
  entregas: () => dados.clientes.flatMap((c) => (c.entregas || []).map((e) => ({ e, c }))),
  viagemDa: (id) => dados.viagens.find((v) => v.entregaId === id),

  /* ----- Custo real por hora ----- */
  custo(horas = N(P().horasMes)) {
    const p = P(), meses = [...new Set(dados.processamentos.map((x) => x.mes))].sort(), ult = meses.at(-1);
    const equipa = ult && typeof Salarios !== 'undefined' ? dados.processamentos.filter((x) => x.mes === ult).reduce((s, x) => s + N(Salarios.valores(x).custo), 0) : 0;
    const fixos = fixosMes(), ordenado = custoOrdenadoMes(), kmH = N(p.kmHora);
    const gasoleo = kmH * gasoleoPorKm(), reserva = kmH * N(p.reserva);
    const mes = fixos + ordenado + equipa;
    return { fixos, ordenado, equipa, mes, gasoleo, reserva, variavel: gasoleo + reserva, hora: horas > 0 ? mes / horas + gasoleo + reserva : null };
  },
  desenharCusto() {
    const c = this.custo(), p = P(), preco = N(p.precoHoraRegular), margem = preco - c.variavel;
    const minimo = margem > 0 ? Math.ceil(c.mes / margem) : null;
    const falta = [[/presta|cr[eé]dito|leasing/i, 'Prestação do camião'], [/seguro.*cami/i, 'Seguro do camião']]
      .filter(([re]) => !dados.custosFixos.some((f) => re.test(f.nome) && N(f.valor) > 0));
    $('#custoHora').innerHTML = (falta.length ? `<p class="aviso-peso">⚠️ Falta ${falta.map((f) => f[1].toLowerCase()).join(' e ')} nos custos fixos. Sem isso, o custo por hora está baixo demais.</p>
      <div class="botoes espaco">${falta.map((f) => `<button type="button" class="mini" data-novo-fixo="${f[1]}">➕ ${f[1]}</button>`).join('')}</div>` : '')
      + `<div class="resultado espaco">${[
        linhaR('Custos fixos por mês', euro(c.fixos)), linhaR('O seu ordenado (custo por mês)', euro(c.ordenado)),
        linhaR('Salários da equipa (último mês preparado)', euro(c.equipa)),
        linhaR(`Gasóleo por hora (${num(p.kmHora)} km)`, euro(c.gasoleo)), linhaR('Reserva de manutenção por hora', euro(c.reserva)),
        linhaR(`CUSTO REAL POR HORA (${num(p.horasMes)} h/mês)`, c.hora == null ? '—' : euro(c.hora), 'forte'),
        linhaR(`Sobra a ${euro(preco)}/hora`, c.hora == null ? '—' : `<span class="${cls(preco - c.hora)}">${euro(preco - c.hora)}</span>`),
        linhaR(`Horas por mês para não perder dinheiro`, minimo == null ? '<span class="negativo">impossível a este preço</span>' : `${num(minimo)} h`, 'forte'),
      ].join('')}</div>
      <div class="tabela-wrap espaco"><table class="tabela"><tr><th>Horas/mês</th><th>Custo/hora</th><th>Resultado do mês</th></tr>${[60, 80, 100, 120, 140, 160].map((h) => {
        const x = this.custo(h).hora; return `<tr><td>${h}</td><td>${euro(x)}</td><td class="${cls(preco - x)}">${euro((preco - x) * h)}</td></tr>`; }).join('')}</table></div>
      <p class="ajuda">Sem IVA. "Resultado do mês" é ao preço regular da tabela, depois de pagar ordenados, custos fixos, gasóleo e reserva.</p>`;
  },

  /* ----- Orçamentos ----- */
  numeroOrc(data) {
    const ano = data.slice(0, 4);
    const ult = Math.max(0, ...this.orcamentos().filter(({ o }) => String(o.numero).startsWith(ano + '/')).map(({ o }) => N(String(o.numero).split('/')[1])));
    return `${ano}/${String(ult + 1).padStart(3, '0')}`;
  },
  totais(linhas) {
    const base = cent(linhas.reduce((s, l) => s + cent(N(l.qtd) * N(l.preco)), 0)), iva = cent(base * N(P().iva) / 100);
    return { base, iva, total: cent(base + iva) };
  },
  linhaHtml(l = { tipo: 'regular', qtd: 1 }) {
    const rot = { regular: 'Hora (regular)', pontual: 'Hora (pontual)', meio: 'Meio-dia', dia: 'Dia completo', km: 'Km adicional', outro: 'Outro' };
    return `<div class="linha-orc"><div class="grid2"><label>Serviço<select data-l="tipo">${Object.entries(rot).map(([k, r]) => `<option value="${k}" ${k === l.tipo ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <label>Descrição<input type="text" data-l="descricao" value="${esc(l.tipo === 'outro' || l.descricao !== LINHAS_ORC[l.tipo][0] ? l.descricao || '' : '')}" placeholder="${esc(LINHAS_ORC[l.tipo][0] || 'escreva o serviço')}"></label></div>
      <div class="grid3"><label>Quantidade<input type="number" data-l="qtd" min="0" step="0.25" inputmode="decimal" value="${N(l.qtd) || ''}"></label>
      <label>Preço (€)<input type="number" data-l="preco" min="0" step="0.01" inputmode="decimal" value="${l.preco ?? ''}" placeholder="tabela"></label>
      <button type="button" class="tirar-linha" data-tirar-linha aria-label="Tirar linha">✕ Tirar</button></div></div>`;
  },
  linhasDoForm() {
    const c = Clientes.fichaPorNome($('#formOrc').elements.cliente.value);
    return [...$$('#linhasOrc .linha-orc')].map((d) => {
      const v = (k) => d.querySelector(`[data-l=${k}]`).value.trim(), t = LINHAS_ORC[v('tipo')], tabela = N(t[2](P(), c));
      d.querySelector('[data-l=preco]').placeholder = tabela ? `${num(tabela, 2)} (tabela)` : '';
      d.querySelector('[data-l=descricao]').placeholder = t[0] || 'escreva o serviço';
      return { tipo: v('tipo'), descricao: v('descricao') || t[0], unidade: t[1], qtd: N(v('qtd')), preco: v('preco') === '' ? tabela : N(v('preco')) };
    });
  },
  previewOrc() {
    const ls = this.linhasDoForm(), t = this.totais(ls), c = this.custo();
    const horas = ls.reduce((s, l) => s + N(l.qtd) * ({ regular: 1, pontual: 1, meio: 4, dia: 8 }[l.tipo] || 0), 0);
    const pont = ls.some((l) => l.tipo === 'pontual' && l.qtd > 0 && l.qtd < N(P().minHoras));
    $('#totalOrc').innerHTML = t.base ? `Sem IVA: <b>${euro(t.base)}</b> · IVA ${num(P().iva)}%: ${euro(t.iva)} · Total: <b>${euro(t.total)}</b>`
      + (pont ? `<br>⚠️ O serviço pontual tem um mínimo de ${num(P().minHoras)} horas.` : '')
      + (horas && c.hora != null ? `<br><small>Só para si: custo estimado ${euro(horas * c.hora)} (${num(horas, 1)} h) · sobra <b class="${cls(t.base - horas * c.hora)}">${euro(t.base - horas * c.hora)}</b></small>` : '') : '';
  },
  abrirOrc(cid, id) {
    const o = this.cli(cid)?.orcamentos?.find((x) => x.id === id), f = $('#formOrc');
    if (!o) return;
    this.orcEdit = { cid, id };
    ['data', 'validade', 'obra', 'notas'].forEach((k) => { f.elements[k].value = o[k] ?? ''; });
    f.elements.cliente.value = this.cli(cid).nome;
    $('#linhasOrc').innerHTML = o.linhas.map((l) => this.linhaHtml(l)).join('');
    $('#tituloOrc').textContent = `✏️ A editar ${o.numero}`; $('#cancelarOrc').hidden = false; this.previewOrc();
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  limparOrc() {
    const f = $('#formOrc'); f.reset(); this.orcEdit = null; f.elements.data.value = hojeISO(); f.elements.validade.value = N(P().validadeOrc) || 30;
    $('#linhasOrc').innerHTML = this.linhaHtml(); $('#tituloOrc').textContent = 'Novo orçamento'; $('#cancelarOrc').hidden = true; this.previewOrc();
  },
  guardarOrc() {
    const f = Object.fromEntries(new FormData($('#formOrc'))), linhas = this.linhasDoForm().filter((l) => l.qtd > 0);
    if (!linhas.length || linhas.some((l) => !l.descricao || !(l.preco > 0))) { aviso('Preencha a quantidade, a descrição e o preço de cada linha.'); return; }
    const c = this.ficha(f.cliente), ant = this.orcEdit && this.cli(this.orcEdit.cid)?.orcamentos?.find((x) => x.id === this.orcEdit.id);
    const o = { id: ant?.id || novoId(), numero: ant?.numero || this.numeroOrc(f.data), estado: ant?.estado || 'Rascunho', enviadoEm: ant?.enviadoEm || null,
      data: f.data, validade: N(f.validade) || 30, obra: f.obra.trim(), notas: f.notas.trim(), linhas, ivaTaxa: N(P().iva), ...this.totais(linhas) };
    if (ant) { const de = this.cli(this.orcEdit.cid); de.orcamentos = de.orcamentos.filter((x) => x.id !== o.id); }
    c.orcamentos = [...(c.orcamentos || []), o];
    this.limparOrc(); guardar(); desenhar(); aviso(`📝 Orçamento ${o.numero} guardado`);
  },
  mudarOrc(cid, id) {
    const c = this.cli(cid), o = c.orcamentos.find((x) => x.id === id), ks = Object.keys(ESTADOS_ORC);
    o.estado = ks[(ks.indexOf(o.estado) + 1) % ks.length];
    if (o.estado === 'Enviado') this.enviado(c, o);
    if (o.estado === 'Aceite') { c.contactoEstado = 'Cliente'; c.proximo = null; }
    guardar(); desenhar(); aviso(`Orçamento ${o.numero}: ${o.estado}`);
  },
  enviado(c, o) {
    o.estado = 'Enviado'; o.enviadoEm = hojeISO();
    if (!c.contactoEstado || ['Por contactar', 'Contactado'].includes(c.contactoEstado)) c.contactoEstado = 'Respondeu';
    if (!c.proximo || c.proximo < hojeISO()) c.proximo = somaDias(hojeISO(), 5);
    this.historico(c, `Orçamento ${o.numero} enviado (${euro(o.base)} + IVA)`);
  },
  historico(c, texto, data = hojeISO()) { c.historico = [{ id: novoId(), data, texto, quem: Equipa.eu?.nome || '' }, ...(c.historico || [])].slice(0, 60); },
  textoOrc(c, o) {
    return `Bom dia,\n\nSegue o nosso orçamento ${o.numero}${o.obra ? ` (${o.obra})` : ''}:\n\n${o.linhas.map((l) => `- ${l.descricao}: ${num(l.qtd, l.qtd % 1 ? 2 : 0)} ${l.unidade} × ${euro(l.preco)}`).join('\n')}\n\n`
      + `Total: ${euro(o.base)} + IVA (${euro(o.total)} com IVA)\nVálido até ${dataPT(somaDias(o.data, o.validade))}.\n\nFico ao dispor para qualquer esclarecimento.\n\nCom os melhores cumprimentos,\n${this.assinatura()}`;
  },
  assinatura() { const p = P(); return [Equipa.eu?.nome, 'Transportes Freitas', p.empTelefone && 'Tel.: ' + p.empTelefone, p.empEmail].filter(Boolean).join('\n'); },
  enviarOrc(cid, id, via) {
    const c = this.cli(cid), o = c.orcamentos.find((x) => x.id === id), t = this.textoOrc(c, o), tel = telefoneWhatsApp(c.telefone);
    if (via === 'whatsapp') window.open(`https://wa.me/${tel}?text=${encodeURIComponent(t)}`, '_blank');
    else location.href = `mailto:${c.email || ''}?subject=${encodeURIComponent(`Orçamento ${o.numero} – Transportes Freitas`)}&body=${encodeURIComponent(t)}`;
    setTimeout(() => { if (o.estado === 'Rascunho' && confirm(`Enviou o orçamento ${o.numero}?`)) { this.enviado(c, o); guardar(); desenhar(); } }, 1200);
  },
  cabecalho() {
    const p = P();
    return `<header class="doc"><img src="img/logo-simples.png" alt="Transportes Freitas"><div>${[p.empNif && 'NIF ' + esc(p.empNif), p.empMorada && esc(p.empMorada), p.empTelefone && 'Tel.: ' + esc(p.empTelefone), p.empEmail && esc(p.empEmail), p.empAlvara && 'Alvará ' + esc(p.empAlvara)].filter(Boolean).join('<br>')}</div></header>`;
  },
  imprimir(corpo) {
    $('#impressao').innerHTML = `${Relatorios.estilo}<style>.rel header.doc{justify-content:space-between;align-items:flex-end}.rel header.doc img{width:230px;height:auto}.rel header.doc div{text-align:right;color:#444}.rel .duas{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:10px 0}.rel .tot{margin-left:auto;width:55%}.rel svg.assinado{width:220px;height:90px}</style><div class="rel" style="font-size:12px">${this.cabecalho()}${corpo}</div>`;
    const img = $('#impressao img'), ir = () => setTimeout(() => window.print(), 60);
    if (img.complete) ir(); else { img.onload = ir; img.onerror = ir; }
  },
  pdfOrc(cid, id) {
    const c = this.cli(cid), o = c.orcamentos.find((x) => x.id === id), l = (a, b, k = '') => `<div class="l ${k}"><span>${a}</span><b>${b}</b></div>`;
    this.imprimir(`<h1>Orçamento ${esc(o.numero)}</h1><div class="duas"><div><b>Cliente</b><br>${[c.nome, c.nif && 'NIF ' + c.nif, c.morada, c.contacto && 'A/c ' + c.contacto].filter(Boolean).map(esc).join('<br>')}</div>
      <div><b>Data:</b> ${dataPT(o.data)}<br><b>Válido até:</b> ${dataPT(somaDias(o.data, o.validade))}${o.obra ? `<br><b>Obra:</b> ${esc(o.obra)}` : ''}</div></div>
      <table><tr><th>Serviço</th><th>Qtd.</th><th>Preço</th><th>Total</th></tr>${o.linhas.map((x) => `<tr><td>${esc(x.descricao)}</td><td>${num(x.qtd, x.qtd % 1 ? 2 : 0)} ${x.unidade}</td><td>${euro(x.preco)}</td><td>${euro(cent(x.qtd * x.preco))}</td></tr>`).join('')}</table>
      <div class="tot">${l('Total sem IVA', euro(o.base))}${l(`IVA (${num(o.ivaTaxa)}%)`, euro(o.iva))}${l('TOTAL', euro(o.total), 'forte')}</div>
      ${o.notas ? `<h2>Notas</h2><p style="white-space:pre-wrap">${esc(o.notas)}</p>` : ''}<h2>Condições</h2><p style="white-space:pre-wrap">${esc(P().condOrc)}</p>
      <div class="assin"><div>Transportes Freitas</div><div>Aceite pelo cliente (assinatura e data)</div></div><footer>Este documento é um orçamento. Não serve de fatura.</footer>`);
  },
  desenharOrc() {
    const pode2 = pode('precos') && this.gere();
    $('#formOrc').hidden = !pode2;
    if (!pode('precos')) { $('#listaOrc').innerHTML = vazioMsg('Só quem vê os preços pode ver os orçamentos.'); return; }
    const hoje = hojeISO(), ls = this.orcamentos().sort((a, b) => b.o.data.localeCompare(a.o.data) || String(b.o.numero).localeCompare(String(a.o.numero)));
    $('#listaOrc').innerHTML = ls.map(({ o, c }) => {
      const k = `data-cid="${c.id}" data-id="${o.id}"`, fim = somaDias(o.data, o.validade);
      return `<div class="item"><div class="info"><div class="titulo">${esc(o.numero)} · ${esc(c.nome)}</div><div class="sub">${dataPT(o.data)}${o.obra ? ' · ' + esc(o.obra) : ''} · válido até ${dataPT(fim)}</div>
        <div class="sub"><button type="button" class="badge ${ESTADOS_ORC[o.estado]}" data-orc="estado" ${k} ${pode2 ? '' : 'disabled'}>${o.estado}</button>${o.estado === 'Enviado' && fim < hoje ? '<span class="badge mau">expirou</span>' : ''}</div>
        <div class="botoes mini-botoes"><button type="button" class="mini" data-orc="pdf" ${k}>📄 PDF</button>${pode2 ? `<button type="button" class="mini" data-orc="email" ${k}>✉️ Email</button>${telefoneWhatsApp(c.telefone) ? `<button type="button" class="mini" data-orc="whatsapp" ${k}>💬 WhatsApp</button>` : ''}${o.estado === 'Aceite' ? `<button type="button" class="mini" data-orc="entrega" ${k}>🏗️ Marcar entrega</button>` : ''}` : ''}</div></div>
        <div class="direita"><span class="valor">${euro(o.base)}</span><small>+ IVA</small>${pode2 ? `<div><button type="button" class="icone" data-orc="editar" ${k} aria-label="Editar">✏️</button><button type="button" class="icone" data-orc="apagar" ${k} aria-label="Apagar">🗑️</button></div>` : ''}</div></div>`;
    }).join('') || vazioMsg('Ainda não fez orçamentos.');
  },

  /* ----- Contactos (seguimento) ----- */
  porLigar: () => dados.clientes.filter((c) => c.proximo && c.proximo <= hojeISO() && c.contactoEstado !== 'Sem interesse'),
  desenharContactos() {
    if (document.activeElement?.closest?.('.form-contacto')) return; // não apagar o que se está a escrever
    const hoje = hojeISO(), q = Clientes.chave($('#procurarContacto').value), conta = (e) => dados.clientes.filter((c) => c.contactoEstado === e).length;
    $$('#filtroContactos .chip').forEach((b) => b.classList.toggle('ativo', b.dataset.fc === this.filtroC));
    $('#resumoContactos').textContent = Object.keys(ESTADOS_CONTACTO).map((e) => [e, conta(e)]).filter((x) => x[1]).map(([e, n]) => `${e}: ${n}`).join(' · ');
    const ls = dados.clientes.filter((c) => (!q || [c.nome, c.email, c.contacto].some((x) => Clientes.chave(x).includes(q))) && (q || this.filtroC === 'todos' || (this.filtroC === 'ligar' ? this.porLigar().includes(c)
      : this.filtroC === 'interessados' ? ['Respondeu', 'Interessado'].includes(c.contactoEstado) : c.proximo > hoje)))
      .sort((a, b) => (a.proximo || '9999').localeCompare(b.proximo || '9999') || a.nome.localeCompare(b.nome));
    $('#listaContactos').innerHTML = ls.map((c) => {
      const e = c.contactoEstado || 'Por contactar', aberto = this.contacto === c.id;
      return `<div class="item cliente"><div class="info"><div class="titulo">${esc(c.nome)}</div>
        <div class="sub"><span class="badge ${ESTADOS_CONTACTO[e] || 'neutro'}">${esc(e)}</span>${c.proximo ? `<span class="badge ${c.proximo <= hoje ? 'mau' : 'neutro'}">📞 ${c.proximo <= hoje ? 'ligar desde ' : ''}${dataPT(c.proximo)}</span>` : ''}</div>
        ${c.historico?.[0] ? `<div class="sub">${dataPT(c.historico[0].data)}: ${esc(c.historico[0].texto)}</div>` : ''}
        <div class="botoes mini-botoes">${c.telefone ? `<a class="mini botao-link" href="tel:${esc(c.telefone.replace(/[^\d+]/g, ''))}">📞 Ligar</a>` : ''}${c.email ? `<a class="mini botao-link" href="mailto:${esc(c.email)}">✉️ Email</a>` : ''}
          <button type="button" class="mini" data-contacto="${c.id}">${aberto ? '▲ Fechar' : '📝 Registar / histórico'}</button></div>
        ${aberto ? `${this.gere() ? `<form class="form-contacto" data-cid="${c.id}"><label>O que se passou<input type="text" name="texto" placeholder="ex: liguei, pediu preço para janeiro"></label>
          <div class="grid2"><label>Estado<select name="estado">${Object.keys(ESTADOS_CONTACTO).map((x) => `<option ${x === e ? 'selected' : ''}>${x}</option>`).join('')}</select></label><label>Voltar a ligar em<input type="date" name="proximo" value="${c.proximo || ''}"></label></div>
          <button type="submit" class="mini">Guardar contacto</button></form>` : ''}<div class="hist">${(c.historico || []).map((h) => `<div class="sub">${dataPT(h.data)}${h.quem ? ' · ' + esc(h.quem) : ''}: ${esc(h.texto)}</div>`).join('') || '<div class="sub">Sem histórico.</div>'}</div>` : ''}</div></div>`;
    }).join('') || vazioMsg(this.filtroC === 'ligar' && !q ? '👍 Ninguém para ligar hoje.' : 'Nenhum contacto aqui.');
  },
  importar() {
    const f = $('#formImportar').elements, proximo = f.proximo.value || null, dia = f.dia.value || hojeISO();
    let novos = 0, atual = 0;
    f.lista.value.split('\n').map((l) => l.split(/[;\t]/).map((x) => x.trim())).filter((l) => l[0]).forEach(([nome, email = '', telefone = '', nota = '']) => {
      let c = Clientes.fichaPorNome(nome) || (email && dados.clientes.find((x) => Clientes.chave(x.email) === Clientes.chave(email)));
      if (c) atual++; else { c = this.ficha(nome); novos++; }
      c.email ||= email; c.telefone ||= telefone;
      if (!c.contactoEstado) { c.contactoEstado = 'Contactado'; c.proximo = proximo; this.historico(c, nota || 'Email de apresentação enviado', dia); }
    });
    if (!novos && !atual) { aviso('Cole pelo menos uma linha.'); return; }
    $('#formImportar').reset(); $('#formImportar').closest('details').open = false; this.filtroC = 'todos';
    guardar(); desenhar(); aviso(`✅ ${novos} contacto${novos === 1 ? '' : 's'} novo${novos === 1 ? '' : 's'}${atual ? `, ${atual} já existia${atual === 1 ? '' : 'm'}` : ''}`);
  },

  /* ----- Entregas marcadas ----- */
  minutos: (h) => { const [a, b] = String(h || '0:0').split(':').map(Number); return a * 60 + (b || 0); },
  problemas(e, ignorar) {
    const out = [], ini = this.minutos(e.hora), fim = ini + (N(e.duracao) || 2) * 60;
    this.entregas().filter(({ e: x }) => x.id !== ignorar && x.data === e.data && x.estado !== 'Cancelada' && (!x.carrinhaId || !e.carrinhaId || x.carrinhaId === e.carrinhaId)).forEach(({ e: x, c }) => {
      const i = this.minutos(x.hora), f = i + (N(x.duracao) || 2) * 60;
      if (ini < f && i < fim) out.push(`o camião já tem a entrega de ${c.nome} às ${x.hora}`);
    });
    const v = dados.carrinhas.find((c) => c.id === e.carrinhaId) || (dados.carrinhas.length === 1 ? dados.carrinhas[0] : null);
    if (v && N(v.cargaUtil) && N(e.peso) > N(v.cargaUtil)) out.push(`${num(e.peso, 1)} t passa a carga útil (${num(v.cargaUtil, 1)} t)`);
    if (v && N(v.alcanceGrua) && N(e.distancia) > N(v.alcanceGrua)) out.push(`${num(e.distancia, 1)} m passa o alcance da grua (${num(v.alcanceGrua, 1)} m)`);
    if (v?.caixa === 'Fixa' && e.descarga === 'Basculamento') out.push('a caixa deste camião é fixa e não bascula');
    if (e.cabos === 'Sim') out.push('há cabos elétricos perto: combine a descarga antes de ir');
    return out;
  },
  previewEnt() {
    const f = Object.fromEntries(new FormData($('#formEnt'))), ps = f.cliente && f.data && f.hora ? this.problemas(f, this.entEdit?.id) : [];
    $('#avisoEnt').hidden = !ps.length; $('#avisoEnt').innerHTML = ps.map((x) => '⚠️ ' + esc(x[0].toUpperCase() + x.slice(1))).join('<br>');
  },
  limparEnt() { const f = $('#formEnt'); f.reset(); this.entEdit = null; f.elements.carrinhaId.value = camiaoUnico(); f.elements.data.value = hojeISO(); $('#tituloEnt').textContent = 'Marcar entrega'; $('#cancelarEnt').hidden = true; this.previewEnt(); },
  guardarEnt() {
    const f = Object.fromEntries(new FormData($('#formEnt'))), ps = this.problemas(f, this.entEdit?.id);
    if (ps.length && !confirm(`Atenção:\n\n• ${ps.join('\n• ')}\n\nGuardar mesmo assim?`)) return;
    const c = this.ficha(f.cliente), ant = this.entEdit && this.cli(this.entEdit.cid)?.entregas?.find((x) => x.id === this.entEdit.id);
    const { cliente, ...resto } = f;
    const e = { ...resto, id: ant?.id || novoId(), estado: ant?.estado || 'Marcada', duracao: N(f.duracao) || 2, peso: N(f.peso), altura: N(f.altura), distancia: N(f.distancia) };
    if (ant) { const de = this.cli(this.entEdit.cid); de.entregas = de.entregas.filter((x) => x.id !== e.id); }
    c.entregas = [...(c.entregas || []), e];
    this.limparEnt(); guardar(); desenhar(); aviso('🏗️ Entrega marcada');
  },
  abrirEnt(cid, id) {
    const e = this.cli(cid)?.entregas?.find((x) => x.id === id), f = $('#formEnt'); if (!e) return;
    f.reset(); this.entEdit = { cid, id };
    [...f.elements].forEach((el) => { if (el.name && e[el.name] != null) el.value = e[el.name] === 0 ? '' : e[el.name]; });
    f.elements.cliente.value = this.cli(cid).nome; $('#tituloEnt').textContent = '✏️ A editar entrega'; $('#cancelarEnt').hidden = false; this.previewEnt();
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  desenharEntregas() {
    $('#formEnt').hidden = !this.gere();
    const hoje = hojeISO(); $$('#filtroEnt .chip').forEach((b) => b.classList.toggle('ativo', b.dataset.fe === this.filtroE));
    const feita = (e) => !!this.viagemDa(e.id);
    const ls = this.entregas().filter(({ e }) => (this.filtroE === 'todas' ? true : e.estado !== 'Cancelada' && !feita(e)))
      .sort((a, b) => (this.filtroE === 'todas' ? -1 : 1) * (a.e.data + a.e.hora).localeCompare(b.e.data + b.e.hora));
    $('#listaEnt').innerHTML = ls.map(({ e, c }) => {
      const k = `data-cid="${c.id}" data-id="${e.id}"`, f = feita(e), ps = f || e.estado === 'Cancelada' ? [] : this.problemas(e, e.id);
      return `<div class="item"><div class="info"><div class="titulo">${e.data === hoje ? 'Hoje' : e.data === somaDias(hoje, 1) ? 'Amanhã' : dataPT(e.data)} às ${esc(e.hora)} · ${esc(c.nome)}</div>
        <div class="sub">${[e.obra && '📍 ' + esc(e.obra), e.material && esc(e.material) + (N(e.peso) ? ` ${num(e.peso, 1)} t` : ''), e.descarga && esc(e.descarga), N(e.altura) ? `altura ${num(e.altura, 1)} m` : '', N(e.distancia) ? `distância ${num(e.distancia, 1)} m` : ''].filter(Boolean).join(' · ')}</div>
        ${e.acessos || e.notas ? `<div class="sub texto">${esc([e.acessos, e.notas].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="sub">${f ? '<span class="badge ok">✓ Feita</span>' : e.estado === 'Cancelada' ? '<span class="badge neutro">Cancelada</span>' : e.data < hoje ? '<span class="badge mau">por registar</span>' : '<span class="badge medio">Marcada</span>'}</div>
        ${ps.length ? `<div class="sub negativo">⚠️ ${ps.map(esc).join('<br>⚠️ ')}</div>` : ''}
        <div class="botoes mini-botoes">${e.obra ? `<a class="mini botao-link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.obra)}">🗺️ Mapa</a>` : ''}
          ${e.contactoTel ? `<a class="mini botao-link" href="tel:${esc(e.contactoTel.replace(/[^\d+]/g, ''))}">📞 ${esc(e.contactoNome || 'Obra')}</a>` : ''}
          ${!f && e.estado !== 'Cancelada' ? `${pode('guias_pedir') || pode('guias_fazer') ? `<button type="button" class="mini" data-ent="guia" ${k}>📄 Pedir guia</button>` : ''}${pode('viagens_registar') || pode('viagens_editar_todas') ? `<button type="button" class="mini" data-ent="viagem" ${k}>▶️ Registar viagem</button>` : ''}` : ''}</div></div>
        <div class="direita">${this.gere() ? `<div><button type="button" class="icone" data-ent="editar" ${k} aria-label="Editar">✏️</button><button type="button" class="icone" data-ent="apagar" ${k} aria-label="Apagar">🗑️</button></div>${f ? '' : `<button type="button" class="mini" data-ent="cancelar" ${k}>${e.estado === 'Cancelada' ? 'Repor' : 'Cancelar'}</button>`}` : ''}</div></div>`;
    }).join('') || vazioMsg('Sem entregas marcadas.');
  },
  acaoEnt(acao, cid, id) {
    const c = this.cli(cid), e = c.entregas.find((x) => x.id === id);
    if (acao === 'editar') this.abrirEnt(cid, id);
    else if (acao === 'cancelar') { e.estado = e.estado === 'Cancelada' ? 'Marcada' : 'Cancelada'; guardar(); desenhar(); }
    else if (acao === 'apagar') { if (confirm('Apagar esta entrega?')) { c.entregas = c.entregas.filter((x) => x !== e); guardar(); desenhar(); aviso('Apagado'); } }
    else if (acao === 'viagem') {
      preencherViagem({ data: e.data, carrinhaId: e.carrinhaId || camiaoUnico(), cliente: c.nome, origem: e.origem, destino: e.obra, material: e.material, peso: e.peso, descarga: e.descarga, notas: e.notas, tipoPreco: 'hora' },
        { msg: `🏗️ Entrega de ${esc(c.nome)} (${dataPT(e.data)}). Escreva as horas e os km e guarde.` });
      $('#formViagens').dataset.entregaId = e.id;
    } else if (acao === 'guia') {
      $('#abas button[data-aba="equipa"]').click(); mostrarSub($('[data-subnav="equipa"]'), 'guias');
      const g = $('#formGuias').elements; g.data.value = e.data; g.carga.value = e.material || ''; g.quantidade.value = N(e.peso) ? num(e.peso * 1000) + ' kg' : ''; g.origem.value = e.origem || ''; g.destino.value = e.obra || ''; g.cliente.value = c.nome; g.notas.value = `entrega às ${e.hora}`;
      $('#formGuias').scrollIntoView({ block: 'start' });
    }
  },

  /* ----- Assinatura do cliente na entrega ----- */
  abrirAssinatura(vid) {
    const v = dados.viagens.find((x) => x.id === vid); if (!v) return;
    this.assinar = { vid, tracos: [] };
    $('#assResumo').innerHTML = `<b>${esc(v.cliente || 'Cliente')}</b><br>${dataPT(v.data)} · ${esc(v.origem || '?')} → ${esc(v.destino || '?')}<br>${[v.material && esc(v.material), N(v.peso) && num(v.peso, 1) + ' t', horasDe(v) && `<b>${num(horasDe(v), 2)} horas</b>`].filter(Boolean).join(' · ')}`;
    $('#assNome').value = ''; $('#caixaAssinatura').hidden = false;
    const cv = $('#assCanvas'); cv.width = 600; cv.height = 240; this.pintar();
  },
  pintar() {
    const x = $('#assCanvas').getContext('2d'); x.clearRect(0, 0, 600, 240); x.lineWidth = 4; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#111';
    this.assinar.tracos.forEach((t) => { x.beginPath(); t.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); if (t.length === 1) x.lineTo(t[0][0] + 1, t[0][1]); x.stroke(); });
  },
  guardarAssinatura() {
    const v = dados.viagens.find((x) => x.id === this.assinar.vid), nome = $('#assNome').value.trim(), n = this.assinar.tracos.reduce((s, t) => s + t.length, 0);
    if (!nome) { aviso('Escreva o nome de quem recebe.'); return; }
    if (n < 5) { aviso('Falta a assinatura.'); return; }
    v.assinatura = { nome, em: new Date().toISOString(), horas: horasDe(v), peso: N(v.peso), d: this.assinar.tracos.map((t) => 'M' + t.map((p) => p.join(' ')).join('L') + (t.length === 1 ? `L${t[0][0] + 1} ${t[0][1]}` : '')).join('') };
    $('#caixaAssinatura').hidden = true; guardar(); desenhar(); aviso('✍️ Entrega assinada');
  },
  comprovativo(vid) {
    const v = dados.viagens.find((x) => x.id === vid), a = v?.assinatura; if (!a) return;
    const c = Clientes.fichaPorNome(v.cliente || ''), caminho = /^[ML0-9 .-]*$/.test(a.d) ? a.d : '';
    this.imprimir(`<h1>Comprovativo de entrega</h1><div class="duas"><div><b>Cliente</b><br>${esc(v.cliente || '—')}${c?.nif ? '<br>NIF ' + esc(c.nif) : ''}</div><div><b>Data:</b> ${dataPT(v.data)}<br><b>Camião:</b> ${esc(nomeCarrinha(v.carrinhaId) || '—')}</div></div>
      <table><tr><th>Descrição</th><th>Valor</th></tr>${[['Recolha', v.origem], ['Entrega', v.destino], ['Material', v.material], ['Peso', N(a.peso) ? num(a.peso, 1) + ' t' : ''], ['Descarga', v.descarga], ['Horas de serviço', a.horas ? num(a.horas, 2) + ' h' : ''], ['Notas', v.notas]].filter((x) => x[1]).map(([k, x]) => `<tr><td>${k}</td><td style="white-space:normal">${esc(x)}</td></tr>`).join('')}</table>
      <p>Confirmo que recebi o material e o serviço acima descritos.</p><svg class="assinado" viewBox="0 0 600 240"><path d="${caminho}" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"/></svg>
      <p><b>${esc(a.nome)}</b><br>Assinado em ${new Date(a.em).toLocaleString('pt-PT')}</p><footer>Não serve de fatura nem de guia de transporte.</footer>`);
  },

  /* ----- Avisos no painel ----- */
  avisos() {
    const out = [], hoje = hojeISO(), am = somaDias(hoje, 1);
    if (pode('viagens_registar') || this.gere()) {
      this.entregas().filter(({ e }) => e.estado !== 'Cancelada' && e.data <= am && !this.viagemDa(e.id)).sort((a, b) => (a.e.data + a.e.hora).localeCompare(b.e.data + b.e.hora)).slice(0, 6).forEach(({ e, c }) => out.push({
        cls: e.data < hoje ? 'mau' : 'medio', icone: '🏗️', txt: e.data < hoje ? `Entrega de ${dataPT(e.data)} por registar` : `${e.data === hoje ? 'Hoje' : 'Amanhã'} às ${e.hora}: entrega`, sub: `${c.nome}${e.obra ? ' · ' + e.obra : ''}`, ir: 'viagens', foco: 'listaEnt' }));
    }
    if (this.gere()) {
      const l = this.porLigar();
      if (l.length) out.push({ cls: 'medio', icone: '📞', txt: `${l.length} contacto${l.length > 1 ? 's' : ''} para ligar`, sub: l.slice(0, 3).map((c) => c.nome).join(' · '), ir: 'viagens', foco: 'listaContactos' });
    }
    return out;
  },
  desenhar() {
    this.desenharCusto(); this.desenharOrc(); this.desenharContactos(); this.desenharEntregas();
    const fe = $('#formEmpresaDados'); [...fe.elements].forEach((el) => { if (el.name && el !== document.activeElement) el.value = P()[el.name] ?? ''; });
  },
};

/* ================= Ligações ================= */
$('#formOrc').addEventListener('input', () => Comercial.previewOrc());
$('#formOrc').addEventListener('submit', (e) => { e.preventDefault(); Comercial.guardarOrc(); });
$('#maisLinha').addEventListener('click', () => { $('#linhasOrc').insertAdjacentHTML('beforeend', Comercial.linhaHtml({ tipo: 'km', qtd: 0 })); Comercial.previewOrc(); });
$('#cancelarOrc').addEventListener('click', () => Comercial.limparOrc());
$('#formEnt').addEventListener('input', () => Comercial.previewEnt());
$('#formEnt').addEventListener('submit', (e) => { e.preventDefault(); Comercial.guardarEnt(); });
$('#cancelarEnt').addEventListener('click', () => Comercial.limparEnt());
$('#procurarContacto').addEventListener('input', () => Comercial.desenharContactos());
$('#formImportar').addEventListener('submit', (e) => { e.preventDefault(); Comercial.importar(); });
$('#formEmpresaDados').addEventListener('change', (e) => { if (!e.target.name) return; dados.parametros[e.target.name] = e.target.value.trim(); guardar(); aviso('Dados da empresa guardados'); });
document.addEventListener('submit', (e) => {
  const f = e.target.closest('.form-contacto'); if (!f) return;
  e.preventDefault();
  const c = Comercial.cli(f.dataset.cid), v = Object.fromEntries(new FormData(f));
  if (v.texto.trim()) Comercial.historico(c, v.texto.trim());
  else if (v.estado !== c.contactoEstado) Comercial.historico(c, 'Passou a: ' + v.estado);
  c.contactoEstado = v.estado; c.proximo = v.proximo || null; Comercial.contacto = null; document.activeElement?.blur();
  guardar(); desenhar(); aviso('📞 Contacto registado');
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.orc) {
    if (d.orc === 'pdf') Comercial.pdfOrc(d.cid, d.id);
    else if (d.orc === 'editar') Comercial.abrirOrc(d.cid, d.id);
    else if (d.orc === 'estado') Comercial.mudarOrc(d.cid, d.id);
    else if (d.orc === 'apagar') { if (confirm('Apagar este orçamento?')) { const c = Comercial.cli(d.cid); c.orcamentos = c.orcamentos.filter((o) => o.id !== d.id); if (Comercial.orcEdit?.id === d.id) Comercial.limparOrc(); guardar(); desenhar(); aviso('Apagado'); } }
    else if (d.orc === 'entrega') { const c = Comercial.cli(d.cid), o = c.orcamentos.find((x) => x.id === d.id); Comercial.limparEnt(); abrirSub('entregas', '#formEnt'); $('#formEnt').elements.cliente.value = c.nome; $('#formEnt').elements.obra.value = o.obra || ''; }
    else Comercial.enviarOrc(d.cid, d.id, d.orc);
  } else if (d.ent) Comercial.acaoEnt(d.ent, d.cid, d.id);
  else if (d.contacto) { Comercial.contacto = Comercial.contacto === d.contacto ? null : d.contacto; Comercial.desenharContactos(); }
  else if (d.fc) { Comercial.filtroC = d.fc; Comercial.desenharContactos(); }
  else if (d.fe) { Comercial.filtroE = d.fe; Comercial.desenharEntregas(); }
  else if ('tirarLinha' in d) { if ($$('#linhasOrc .linha-orc').length > 1) b.closest('.linha-orc').remove(); Comercial.previewOrc(); }
  else if (d.assinar) Comercial.abrirAssinatura(d.assinar);
  else if (d.comprovativo) Comercial.comprovativo(d.comprovativo);
  else if (d.novoFixo) {
    const f = dados.custosFixos.find((x) => x.nome === d.novoFixo) || { id: novoId(), nome: d.novoFixo, valor: 0, periodo: 'Mensal' };
    if (!dados.custosFixos.includes(f)) dados.custosFixos.push(f);
    guardar(); desenhar(); const i = $(`#listaFixos .fixo[data-id="${f.id}"] [data-campo=valor]`); i?.scrollIntoView({ block: 'center' }); i?.focus(); i?.select();
  }
});
$('#btnObjetivoCusto').addEventListener('click', () => {
  const c = Comercial.custo().hora; if (c == null) { aviso('Escreva as horas por mês.'); return; }
  dados.parametros.objetivoHora = Math.ceil(c); guardar(); desenhar(); aviso(`🎯 Objetivo: ${euro(Math.ceil(c))}/hora`);
});
$('#assGuardar').addEventListener('click', () => Comercial.guardarAssinatura());
$('#assLimpar').addEventListener('click', () => { Comercial.assinar.tracos = []; Comercial.pintar(); });
$('#assFechar').addEventListener('click', () => { $('#caixaAssinatura').hidden = true; });
{
  const cv = $('#assCanvas'); let traco = null;
  const ponto = (e) => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) * 600 / r.width), Math.round((e.clientY - r.top) * 240 / r.height)]; };
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); traco = [ponto(e)]; Comercial.assinar.tracos.push(traco); Comercial.pintar(); });
  cv.addEventListener('pointermove', (e) => { if (!traco) return; const p = ponto(e), u = traco.at(-1); if (Math.hypot(p[0] - u[0], p[1] - u[1]) >= 5 && traco.length < 600) { traco.push(p); Comercial.pintar(); } });
  ['pointerup', 'pointercancel'].forEach((x) => cv.addEventListener(x, () => { traco = null; }));
}
Comercial.limparOrc(); Comercial.limparEnt(); desenhar();
