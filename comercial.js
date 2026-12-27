'use strict';
/* =====================================================================
   Comercial: orçamentos, contactos, entregas marcadas, assinatura e custo por km.
   Tudo fica dentro da ficha do cliente (dados.clientes) ou da viagem,
   por isso não é preciso mudar nada na base de dados.
   ===================================================================== */
const ESTADOS_CONTACTO = { 'Por contactar': 'neutro', Contactado: 'medio', Respondeu: 'medio', Interessado: 'ok', Cliente: 'ok', 'Sem interesse': 'mau' };
const ESTADOS_ORC = { Rascunho: 'neutro', Enviado: 'medio', Aceite: 'ok', Recusado: 'mau' };
const LINHAS_ORC = {
  transporte: ['Transporte de mercadoria (por km com carga)', 'km', (p, c) => N(c?.precoHabitual) || p.precoObjetivo],
  acordado: ['Transporte de mercadoria (valor acordado)', 'un.', () => 0],
  outro: ['', 'un.', () => 0],
  // Só para abrir orçamentos feitos no tempo do camião
  regular: ['Hora de serviço (regular)', 'h', (p, c) => N(c?.precoHora) || p.precoHoraRegular],
  pontual: ['Hora de serviço (pontual)', 'h', (p) => p.precoHoraPontual],
  meio: ['Meio-dia de serviço (4 horas)', 'un.', (p) => p.precoMeioDia],
  dia: ['Dia completo de serviço (8 horas)', 'un.', (p) => p.precoDia],
  km: ['Quilómetro adicional', 'km', (p) => p.precoKmExtra],
};
const cent = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const abrirSub = (nome, alvo) => {
  $('#abas button[data-aba="viagens"]').click(); mostrarSub($('[data-subnav="viagens"]'), nome);
  if (alvo) setTimeout(() => $(alvo).scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
};

const carrinhaUnica = () => (dados.carrinhas.length === 1 ? dados.carrinhas[0].id : '');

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

  /* ----- Custo real por km ----- */
  custo(km = N(P().kmMes)) {
    const p = P(), fixos = fixosMes(), equipa = typeof Salarios !== 'undefined' ? Salarios.custoMedioMes() : 0;
    const gasoleo = gasoleoPorKm(), reserva = N(p.reserva);
    const mes = fixos + equipa;
    return { fixos, equipa, mes, gasoleo, reserva, variavel: gasoleo + reserva, km: km > 0 ? mes / km + gasoleo + reserva : null };
  },
  desenharCusto() {
    const c = this.custo(), p = P(), preco = N(p.precoObjetivo), margem = preco - c.variavel;
    const minimo = margem > 0 ? Math.ceil(c.mes / margem) : null;
    const falta = [[/seguro/i, 'Seguro da carrinha']]
      .filter(([re]) => !dados.custosFixos.some((f) => re.test(f.nome) && N(f.valor) > 0));
    $('#custoKm').innerHTML = (falta.length ? `<p class="aviso-peso">⚠️ Falta o seguro da carrinha nos custos fixos. Sem isso, o custo por km está baixo demais.</p>
      <div class="botoes espaco">${falta.map((f) => `<button type="button" class="mini" data-novo-fixo="${f[1]}">➕ ${f[1]}</button>`).join('')}</div>` : '')
      + `<div class="resultado espaco">${[
        linhaR('Custos fixos por mês', euro(c.fixos)),
        linhaR('Salários (média por mês, com subsídios)', euro(c.equipa)),
        linhaR('Gasóleo por km', euro(c.gasoleo)), linhaR('Reserva de manutenção por km', euro(c.reserva)),
        linhaR(`CUSTO REAL POR KM (${num(p.kmMes)} km/mês)`, c.km == null ? '—' : euro(c.km), 'forte'),
        linhaR(`Sobra a ${euro(preco)}/km`, c.km == null ? '—' : `<span class="${cls(preco - c.km)}">${euro(preco - c.km)}</span>`),
        linhaR('Km com carga por mês para não perder dinheiro', minimo == null ? '<span class="negativo">impossível a este preço</span>' : `${num(minimo)} km`, 'forte'),
      ].join('')}</div>
      <div class="tabela-wrap espaco"><table class="tabela"><tr><th>Km/mês</th><th>Custo/km</th><th>Resultado do mês</th></tr>${[3000, 4000, 5000, 6000, 7000, 8000].map((k) => {
        const x = this.custo(k).km; return `<tr><td>${num(k)}</td><td>${euro(x)}</td><td class="${cls(preco - x)}">${euro((preco - x) * k)}</td></tr>`; }).join('')}</table></div>
      <p class="ajuda">Sem IVA. Conta só os km com carga: os km em vazio e as portagens baixam estes resultados.</p>`;
  },

  /* ----- Orçamentos ----- */
  numeroOrc(data) {
    const ano = data.slice(0, 4);
    const ult = Math.max(0, ...this.orcamentos().filter(({ o }) => String(o.numero).startsWith(ano + '/')).map(({ o }) => N(String(o.numero).split('/')[1])));
    return `${ano}/${String(ult + 1).padStart(3, '0')}`;
  },
  totais(linhas, taxa = N(P().iva)) {
    const base = cent(linhas.reduce((s, l) => s + cent(N(l.qtd) * N(l.preco)), 0)), iva = cent(base * taxa / 100);
    return { base, iva, total: cent(base + iva) };
  },
  linhaHtml(l = { tipo: 'transporte', qtd: 0 }) {
    const antigos = { regular: 'Hora (regular)', pontual: 'Hora (pontual)', meio: 'Meio-dia', dia: 'Dia completo', km: 'Km adicional' };
    const rot = { transporte: 'Por km', acordado: 'Valor acordado', outro: 'Outro', ...(antigos[l.tipo] ? { [l.tipo]: antigos[l.tipo] } : {}) };
    return `<div class="linha-orc"><div class="grid2"><label>Serviço<select data-l="tipo">${Object.entries(rot).map(([k, r]) => `<option value="${k}" ${k === l.tipo ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <label>Descrição<input type="text" data-l="descricao" value="${esc(l.tipo === 'outro' || l.descricao !== LINHAS_ORC[l.tipo][0] ? l.descricao || '' : '')}" placeholder="${esc(LINHAS_ORC[l.tipo][0] || 'escreva o serviço')}"></label></div>
      <div class="grid3"><label>Quantidade<input type="number" data-l="qtd" min="0" step="0.25" inputmode="decimal" value="${N(l.qtd) || ''}"></label>
      <label>Preço (€)<input type="number" data-l="preco" min="0" step="0.01" inputmode="decimal" value="${l.preco ?? ''}" placeholder="tabela"></label>
      <button type="button" class="tirar-linha" data-tirar-linha aria-label="Tirar linha">✕ Tirar</button></div></div>`;
  },
  /* ----- Pedido que chega do site dos clientes (WhatsApp ou email) ----- */
  lerPedido(texto) {
    const nomes = { recolha: 'origem', entrega: 'destino', mercadoria: 'mercadoria', tamanho: 'tamanho', medidas: 'medidas', peso: 'peso', 'data da recolha': 'data', frequencia: 'freq', nome: 'nome', contacto: 'contacto' };
    const out = {};
    String(texto || '').replace(/\r/g, '').split('\n').forEach((l) => {
      // tira "> " dos emails, asteriscos e a hora e o nome que o WhatsApp junta ao copiar
      const m = l.replace(/^[>\s]+/, '').replace(/[*_\u200e\u200f]/g, '').match(/(?:^|:\s)(Recolha|Entrega|Mercadoria|Tamanho|Medidas|Peso|Data da recolha|Frequência|Nome|Contacto):\s*(.*)$/i);
      const k = m && nomes[Clientes.chave(m[1])];
      if (k && !out[k] && m[2].trim()) out[k] = m[2].trim();
    });
    return out;
  },
  usarPedido(texto) {
    const p = this.lerPedido(texto), f = $('#formOrc').elements;
    if (!p.origem && !p.destino && !p.mercadoria) { aviso('Não encontrei um pedido neste texto. Copie a mensagem inteira.'); return false; }
    this.limparOrc();
    const tel = (p.contacto || '').match(/\+?\d[\d\s().-]{7,}\d/)?.[0].trim() || '', email = (p.contacto || '').match(/[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}/i)?.[0] || '';
    const igual = (c) => (email && Clientes.chave(c.email) === Clientes.chave(email)) || (tel && String(c.telefone || '').replace(/\D/g, '').slice(-9) === tel.replace(/\D/g, '').slice(-9));
    f.cliente.value = (p.nome && Clientes.fichaPorNome(p.nome)?.nome) || dados.clientes.find(igual)?.nome || p.nome || '';
    f.email.value = email; f.telefone.value = tel;
    f.origem.value = p.origem || ''; f.destino.value = p.destino || '';
    f.mercadoria.value = [p.mercadoria, p.tamanho && !/não sei/i.test(p.tamanho) && Clientes.chave(p.tamanho) !== Clientes.chave(p.mercadoria) ? p.tamanho : '', p.medidas].filter(Boolean).join(', ');
    const kg = (p.peso || '').match(/\d[\d\s.,]*/)?.[0].replace(/[\s.](?=\d{3}(\D|$))/g, '').replace(/\s/g, '').replace(',', '.');
    if (N(kg) > 0) f.pesoKg.value = N(kg);
    const d = (p.data || '').match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
    if (d) f.dataServico.value = `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`;
    $('#txtPedido').value = ''; $('#colarPedido').open = false;
    this.previewOrc();
    aviso(p.freq ? `✅ Pedido preenchido. Atenção: é para repetir (${p.freq}). Falta o preço.` : '✅ Pedido preenchido. Falta o preço.');
    $('#formOrc').scrollIntoView({ behavior: 'smooth', block: 'start' }); // limpar fecha o formulário: volta a abri-lo
    (f.cliente.value ? f.km : f.cliente).focus({ preventScroll: true });
    return true;
  },
  // Linhas feitas a partir dos campos simples (km ou valor, e portagens)
  linhasAuto() {
    const f = Object.fromEntries(new FormData($('#formOrc'))), c = Clientes.fichaPorNome(f.cliente), out = [], porKm = f.modo === 'km';
    const tabela = N(c?.precoHabitual) || N(P().precoObjetivo), rota = [f.origem.trim(), f.destino.trim()].filter(Boolean).join(' - ');
    $('#formOrc').elements.precoKm.placeholder = `${num(tabela, 2)} (o seu preço)`;
    $('#orcPorKm').hidden = !porKm; $('#orcPorValor').hidden = porKm;
    const d = 'Transporte de mercadoria' + (rota ? ` (${rota})` : '');
    if (porKm && N(f.km) > 0) out.push({ tipo: 'transporte', auto: true, descricao: d, unidade: 'km', qtd: N(f.km), preco: f.precoKm === '' ? tabela : N(f.precoKm) });
    if (!porKm && N(f.valor) > 0) out.push({ tipo: 'acordado', auto: true, descricao: d, unidade: 'un.', qtd: 1, preco: N(f.valor) });
    if (N(f.portagens) > 0) out.push({ tipo: 'outro', auto: true, descricao: 'Portagens', unidade: 'un.', qtd: 1, preco: N(f.portagens) });
    return out;
  },
  linhasTodas() { return [...this.linhasAuto(), ...this.linhasDoForm()]; },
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
    const f = $('#formOrc').elements, ls = this.linhasTodas(), taxa = N(f.iva.value), t = this.totais(ls, taxa);
    const leva = Math.max(0, ...dados.carrinhas.map(cargaUtilDe)), pesada = leva > 0 && N(f.pesoKg.value) > leva;
    $('#avisoOrc').hidden = !pesada; $('#avisoOrc').textContent = pesada ? `⛔ ${num(f.pesoKg.value)} kg é mais do que a carrinha leva (${num(leva)} kg).` : '';
    $('#totalOrc').innerHTML = t.base ? `Sem IVA: <b>${euro(t.base)}</b> · ${f.ue.checked ? 'IVA – autoliquidação' : `IVA ${num(taxa)}%: ${euro(t.iva)}`} · Total: <b>${euro(t.total)}</b>` : '';
    $('#ajudaUe').hidden = !f.ue.checked;
    this.previewLucro(t.base);
  },
  // A mesma conta do formulário das viagens (calcViagem), com o preço deste orçamento sem IVA.
  previewLucro(base) {
    const f = Object.fromEntries(new FormData($('#formOrc'))), porKm = f.modo === 'km', cobradas = N(f.portagens);
    $('#orcKmCusto').hidden = porKm;
    $('#formOrc').elements.portagensCusto.placeholder = cobradas ? `${num(cobradas, 2)} (as que cobra)` : 'em branco se não há';
    const km = N(porKm ? f.km : f.kmCusto), port = f.portagensCusto === '' ? cobradas : N(f.portagensCusto), el = $('#previewOrc');
    if (!base) { el.innerHTML = ''; return; }
    if (!km) { el.innerHTML = 'Escreva os km com carga para ver o lucro.'; return; }
    const v = { tipoPreco: 'km', carrinhaId: carrinhaUnica(), kmCarregado: km, kmVazio: N(f.kmVazio) };
    const c = calcViagem({ ...v, receita: base, portagens: port }), preco = calcViagem({ ...v, receita: base - cobradas }).precoKm;
    // Sem nada escrito nos km em vazio, o lucro só é verdade se houver carga de volta
    const falta = f.kmVazio === '' && km >= 50, volta = falta && calcViagem({ ...v, kmVazio: km, receita: base, portagens: port }).lucro;
    const aval = c.lucro < 0 ? c.aval : preco >= N(P().precoObjetivo) - 1e-9 ? { txt: 'OK', cls: 'ok' } : { txt: 'Abaixo do objetivo', cls: 'medio' };
    el.innerHTML = [
      `Preço por km carregado: <b>${euro(preco)}</b> (objetivo ${euro(P().precoObjetivo)})`,
      `Gasóleo estimado: <b>${euro(c.gasoleo)}</b> · Gastos totais: <b>${euro(c.gastos)}</b>`,
      `Preço mínimo para não perder dinheiro: <b>${euro(Math.max(0, (c.gastos - cobradas) / km))}/km</b>`,
      `Lucro da viagem: <b class="${cls(c.lucro)}">${euro(c.lucro)}</b>${c.margem != null ? ` (${pct(c.margem)})` : ''} <span class="badge ${aval.cls}">${aval.txt}</span>`,
      '<small>Antes dos ordenados e dos custos fixos do mês.</small>',
    ].join('<br>') + (falta ? `<div class="aviso-peso">⚠️ Tem carga para voltar? Se voltar vazio, o lucro passa para <b>${euro(volta)}</b>, sem contar as portagens da volta.
      <div class="botoes espaco"><button type="button" class="mini" data-volta="${km}">Volto vazio</button><button type="button" class="mini" data-volta="0">Tenho carga de volta</button></div></div>` : '');
  },
  abrirOrc(cid, id) {
    const o = this.cli(cid)?.orcamentos?.find((x) => x.id === id), f = $('#formOrc');
    if (!o) return;
    this.orcEdit = { cid, id };
    f.reset();
    ['data', 'validade', 'notas', 'origem', 'destino', 'dataServico', 'mercadoria', 'pesoKg'].forEach((k) => { f.elements[k].value = o[k] || ''; });
    if (!o.origem && !o.destino && o.obra) f.elements.destino.value = o.obra;
    const cl = this.cli(cid), km = o.linhas.find((l) => l.auto && l.tipo === 'transporte'), vl = o.linhas.find((l) => l.auto && l.tipo === 'acordado'), pt = o.linhas.find((l) => l.auto && l.descricao === 'Portagens');
    f.elements.email.value = cl.email || ''; f.elements.telefone.value = cl.telefone || ''; f.elements.iva.value = N(o.ivaTaxa);
    f.querySelector(`[name=modo][value=${vl ? 'valor' : 'km'}]`).checked = true;
    f.querySelector(`[name=metades][value=${o.metades === false ? 'nao' : 'sim'}]`).checked = true;
    f.elements.kmCusto.value = o.interno?.km || ''; f.elements.kmVazio.value = o.interno?.kmVazio ?? ''; f.elements.ue.checked = !!o.ue; f.elements.portagensCusto.value = o.interno?.portagens ?? '';
    if (km) { f.elements.km.value = km.qtd; f.elements.precoKm.value = km.preco; }
    if (vl) f.elements.valor.value = vl.preco;
    if (pt) f.elements.portagens.value = pt.preco;
    f.elements.cliente.value = this.cli(cid).nome;
    $('#linhasOrc').innerHTML = o.linhas.filter((l) => !l.auto).map((l) => this.linhaHtml(l)).join('');
    $('#tituloOrc').textContent = `✏️ A editar ${o.numero}`; $('#cancelarOrc').hidden = false; this.previewOrc();
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  // Novo orçamento a partir de outro (clientes que repetem o serviço)
  copiarOrc(cid, id) {
    this.abrirOrc(cid, id); if (!this.orcEdit) return;
    const o = this.cli(cid).orcamentos.find((x) => x.id === id), f = $('#formOrc').elements;
    this.orcEdit = null; f.data.value = hojeISO(); f.dataServico.value = '';
    $('#tituloOrc').textContent = `Novo orçamento, igual ao ${o.numero}`;
    aviso('📑 Cópia pronta. Confirme o dia e o preço.');
  },
  limparOrc() {
    const f = $('#formOrc'); f.reset(); this.orcEdit = null; f.elements.data.value = hojeISO(); f.elements.validade.value = N(P().validadeOrc) || 30;
    f.elements.iva.value = N(P().iva); $('#linhasOrc').innerHTML = ''; $('#tituloOrc').textContent = 'Novo orçamento'; $('#cancelarOrc').hidden = true; this.previewOrc();
  },
  guardarOrc() {
    const f = Object.fromEntries(new FormData($('#formOrc'))), linhas = this.linhasTodas().filter((l) => l.auto || l.qtd > 0 || l.preco > 0 || l.descricao);
    if (!f.cliente.trim()) { aviso('Escreva o nome do cliente.'); return; }
    if (!linhas.length) { aviso(f.modo === 'km' ? 'Escreva os km com carga.' : 'Escreva o valor do transporte.'); return; }
    if (linhas.some((l) => !l.descricao || !(l.qtd > 0) || !(l.preco > 0))) { aviso('Falta a descrição, a quantidade ou o preço de um valor.'); return; }
    const c = this.ficha(f.cliente), ant = this.orcEdit && this.cli(this.orcEdit.cid)?.orcamentos?.find((x) => x.id === this.orcEdit.id);
    const o = { id: ant?.id || novoId(), numero: ant?.numero || this.numeroOrc(f.data), estado: ant?.estado || 'Rascunho', enviadoEm: ant?.enviadoEm || null,
      data: f.data, validade: N(f.validade) || 30, obra: [f.origem.trim(), f.destino.trim()].filter(Boolean).join(' - '), origem: f.origem.trim(), destino: f.destino.trim(), dataServico: f.dataServico, mercadoria: f.mercadoria.trim(), pesoKg: N(f.pesoKg),
      interno: { km: N(f.kmCusto), kmVazio: f.kmVazio === '' ? null : N(f.kmVazio), portagens: f.portagensCusto === '' ? null : N(f.portagensCusto) }, // nunca sai no PDF nem nas mensagens
      metades: f.metades === 'sim', notas: f.notas.trim(), linhas, ue: !!f.ue, ivaTaxa: N(f.iva), ...this.totais(linhas, N(f.iva)) };
    if (f.email.trim()) c.email = f.email.trim();
    if (f.telefone.trim()) c.telefone = f.telefone.trim();
    if (ant) { const de = this.cli(this.orcEdit.cid); de.orcamentos = de.orcamentos.filter((x) => x.id !== o.id); }
    c.orcamentos = [...(c.orcamentos || []), o];
    this.limparOrc(); guardar(); desenhar(); this.verOrc(c.id, o.id);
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
    this.historico(c, `Orçamento ${o.numero} enviado`);
  },
  historico(c, texto, data = hojeISO()) { c.historico = [{ id: novoId(), data, texto, quem: Equipa.eu?.nome || '' }, ...(c.historico || [])].slice(0, 60); },
  textoOrc(c, o) {
    return `Bom dia,\n\nSegue o nosso orçamento ${o.numero}${o.obra ? ` (${o.obra})` : ''}:\n\n${o.linhas.map((l) => `- ${l.descricao}: ${num(l.qtd, l.qtd % 1 ? 2 : 0)} ${l.unidade} × ${euro(l.preco)}`).join('\n')}\n\n`
      + (o.ue ? `Total: ${euro(o.total)} (IVA – autoliquidação)` : `Total: ${euro(o.base)} + IVA (${euro(o.total)} com IVA)`) + `\nVálido até ${dataPT(somaDias(o.data, o.validade))}.${this.fraseMetades(o) ? '\n' + this.fraseMetades(o) : ''}\n\nFico ao dispor para qualquer esclarecimento.\n\nCom os melhores cumprimentos,\n${this.assinatura()}`;
  },
  // Pagamento a 50%: false = o cliente não vê nada; sem valor = orçamento antigo, fica com a frase que tinha.
  fraseMetades(o) {
    if (o.metades === false) return '';
    if (o.metades !== true) return 'Pagamento de 50% na recolha e 50% na entrega.';
    const a = Math.round(o.total * 50) / 100, b = Math.round((o.total - a) * 100) / 100;
    return `Pagamento de 50% na recolha (${euro(a)}) e 50% na entrega, antes da descarga (${euro(b)}).${o.ue ? '' : ' Valores com IVA.'}`;
  },
  // As condições gerais, sem linhas de 50% escritas à mão, mais a escolha deste orçamento.
  condicoes(o) { return [...String(P().condOrc || '').split('\n').filter((l) => !/50\s*%.*50\s*%/.test(l)), this.fraseMetades(o)].filter((l) => l.trim()).join('\n'); },
  assinatura() { const p = P(); return [Equipa.eu?.nome, 'Transportes Freitas', p.empTelefone && 'Tel.: ' + p.empTelefone, p.empEmail].filter(Boolean).join('\n'); },
  enviarOrc(cid, id, via) {
    const c = this.cli(cid), o = c.orcamentos.find((x) => x.id === id), t = this.textoOrc(c, o), tel = telefoneWhatsApp(c.telefone);
    if (via === 'whatsapp') window.open(`https://wa.me/${tel}?text=${encodeURIComponent(t)}`, '_blank');
    else location.href = `mailto:${c.email || ''}?subject=${encodeURIComponent(`Orçamento ${o.numero} – Transportes Freitas`)}&body=${encodeURIComponent(t)}`;
    setTimeout(() => { if (o.estado === 'Rascunho' && confirm(`Enviou o orçamento ${o.numero}?`)) { this.enviado(c, o); guardar(); desenhar(); } }, 1200);
  },
  // Mostra o orçamento pronto e deixa enviar o PDF (Email, WhatsApp, Ficheiros…)
  async verOrc(cid, id) {
    const c = this.cli(cid), o = c?.orcamentos?.find((x) => x.id === id); if (!o) return;
    await OrcPdf.pronto();
    try { this.mostrarOrc(c, o); } catch (e) { aviso('❌ Não consegui gerar o PDF: ' + (e.message || e)); }
  },
  mostrarOrc(c, o) {
    this.mostrarPdf({ titulo: `📝 Orçamento ${o.numero} pronto`, nome: `Orcamento ${String(o.numero).replace('/', '-')} Transportes Freitas.pdf`, pags: OrcPdf.desenho(c, o),
      nota: (P().empNif ? '' : 'Falta o NIF da empresa: escreva-o em Mais → Dados da empresa. ') + 'Com a empresa aberta, confirme com o contabilista se os orçamentos têm de sair do programa de faturação certificado.',
      depois: () => { if (o.estado === 'Rascunho' && confirm(`Enviou o orçamento ${o.numero} ao cliente?`)) { this.enviado(c, o); guardar(); desenhar(); } } });
  },
  mostrarPdf({ titulo, nome, pags, pw = 595, ph = 842, nota = '', depois = null }) {
    this.pronto = { depois, titulo, ficheiro: new File([OrcPdf.paraPdf(pags, titulo, pw, ph)], nome, { type: 'application/pdf' }) };
    $('#orcTitulo').textContent = titulo; $('#orcFalta').hidden = !nota; $('#orcFalta').textContent = nota;
    $('#orcVer').replaceChildren(...pags.map((g) => OrcPdf.paraCanvas(g, pw, ph))); $('#caixaOrc').hidden = false; $('#orcVer').scrollTop = 0;
  },
  async enviarPdf() {
    const { ficheiro, depois } = this.pronto;
    if (navigator.canShare?.({ files: [ficheiro] })) {
      try { await navigator.share({ files: [ficheiro], title: ficheiro.name.replace('.pdf', '') }); } catch (e) { if (e.name !== 'AbortError') aviso('❌ Não foi possível partilhar o PDF.'); return; }
    } else {
      const u = URL.createObjectURL(ficheiro); Object.assign(document.createElement('a'), { href: u, download: ficheiro.name }).click(); setTimeout(() => URL.revokeObjectURL(u), 30000);
    }
    $('#caixaOrc').hidden = true; depois?.();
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
        <div class="botoes mini-botoes"><button type="button" class="mini" data-orc="pdf" ${k}>📄 PDF</button>${pode2 ? `<button type="button" class="mini" data-orc="copiar" ${k}>📑 Repetir</button><button type="button" class="mini" data-orc="email" ${k}>✉️ Email</button>${telefoneWhatsApp(c.telefone) ? `<button type="button" class="mini" data-orc="whatsapp" ${k}>💬 WhatsApp</button>` : ''}${o.estado === 'Aceite' ? `<button type="button" class="mini" data-orc="entrega" ${k}>📦 Marcar entrega</button>` : ''}` : ''}</div></div>
        <div class="direita"><span class="valor">${euro(o.base)}</span><small>${o.ue ? 'sem IVA' : '+ IVA'}</small>${pode2 ? `<div><button type="button" class="icone" data-orc="editar" ${k} aria-label="Editar">✏️</button><button type="button" class="icone" data-orc="apagar" ${k} aria-label="Apagar">🗑️</button></div>` : ''}</div></div>`;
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
      if (ini < f && i < fim) out.push(`a carrinha já tem a entrega de ${c.nome} às ${x.hora}`);
    });
    const v = dados.carrinhas.find((c) => c.id === e.carrinhaId) || (dados.carrinhas.length === 1 ? dados.carrinhas[0] : null);
    if (cargaUtilDe(v) && pesoDe(e) > cargaUtilDe(v)) out.push(`${num(pesoDe(e))} kg é mais do que a carrinha leva (${num(cargaUtilDe(v))} kg)`);
    return out;
  },
  previewEnt() {
    const f = Object.fromEntries(new FormData($('#formEnt'))), ps = f.cliente && f.data && f.hora ? this.problemas(f, this.entEdit?.id) : [];
    $('#avisoEnt').hidden = !ps.length; $('#avisoEnt').innerHTML = ps.map((x) => '⚠️ ' + esc(x[0].toUpperCase() + x.slice(1))).join('<br>');
  },
  limparEnt() { const f = $('#formEnt'); f.reset(); this.entEdit = null; f.elements.carrinhaId.value = carrinhaUnica(); f.elements.data.value = hojeISO(); $('#tituloEnt').textContent = 'Marcar entrega'; $('#cancelarEnt').hidden = true; this.previewEnt(); },
  guardarEnt() {
    const f = Object.fromEntries(new FormData($('#formEnt'))), ps = this.problemas(f, this.entEdit?.id);
    if (!f.cliente.trim()) { aviso('Escreva o nome do cliente.'); return; }
    if (ps.length && !confirm(`Atenção:\n\n• ${ps.join('\n• ')}\n\nGuardar mesmo assim?`)) return;
    const c = this.ficha(f.cliente), ant = this.entEdit && this.cli(this.entEdit.cid)?.entregas?.find((x) => x.id === this.entEdit.id);
    const { cliente, ...resto } = f;
    const e = { ...resto, id: ant?.id || novoId(), estado: ant?.estado || 'Marcada', duracao: N(f.duracao) || 2, pesoKg: N(f.pesoKg), peso: 0 };
    if (ant) { const de = this.cli(this.entEdit.cid); de.entregas = de.entregas.filter((x) => x.id !== e.id); }
    c.entregas = [...(c.entregas || []), e];
    this.limparEnt(); guardar(); desenhar(); aviso('📦 Entrega marcada');
  },
  abrirEnt(cid, id) {
    const e = this.cli(cid)?.entregas?.find((x) => x.id === id), f = $('#formEnt'); if (!e) return;
    f.reset(); this.entEdit = { cid, id };
    [...f.elements].forEach((el) => { if (el.name && e[el.name] != null) el.value = e[el.name] === 0 ? '' : e[el.name]; });
    f.elements.pesoKg.value = pesoDe(e) || ''; f.elements.cliente.value = this.cli(cid).nome; $('#tituloEnt').textContent = '✏️ A editar entrega'; $('#cancelarEnt').hidden = false; this.previewEnt();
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
        <div class="sub">${[e.obra && '📍 ' + esc(e.obra), e.material && esc(e.material) + (pesoDe(e) ? ` ${num(pesoDe(e))} kg` : ''), e.descarga && esc(e.descarga)].filter(Boolean).join(' · ')}</div>
        ${e.acessos || e.notas ? `<div class="sub texto">${esc([e.acessos, e.notas].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="sub">${f ? '<span class="badge ok">✓ Feita</span>' : e.estado === 'Cancelada' ? '<span class="badge neutro">Cancelada</span>' : e.data < hoje ? '<span class="badge mau">por registar</span>' : '<span class="badge medio">Marcada</span>'}</div>
        ${ps.length ? `<div class="sub negativo">⚠️ ${ps.map(esc).join('<br>⚠️ ')}</div>` : ''}
        <div class="botoes mini-botoes">${e.obra ? `<a class="mini botao-link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.obra)}">🗺️ Mapa</a>` : ''}
          ${e.contactoTel ? `<a class="mini botao-link" href="tel:${esc(e.contactoTel.replace(/[^\d+]/g, ''))}">📞 ${esc(e.contactoNome || 'Ligar')}</a>` : ''}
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
      preencherViagem({ data: e.data, carrinhaId: e.carrinhaId || carrinhaUnica(), cliente: c.nome, origem: e.origem, destino: e.obra, material: e.material, pesoKg: pesoDe(e), descarga: e.descarga, notas: e.notas, tipoPreco: 'km' },
        { msg: `📦 Entrega de ${esc(c.nome)} (${dataPT(e.data)}). Escreva os km e o preço e guarde.` });
      $('#formViagens').dataset.entregaId = e.id;
    } else if (acao === 'guia') {
      $('#abas button[data-aba="equipa"]').click(); mostrarSub($('[data-subnav="equipa"]'), 'guias');
      const g = $('#formGuias').elements; g.data.value = e.data; g.carga.value = e.material || ''; g.quantidade.value = pesoDe(e) ? num(pesoDe(e)) + ' kg' : ''; g.origem.value = e.origem || ''; g.destino.value = e.obra || ''; g.cliente.value = c.nome; g.notas.value = `entrega às ${e.hora}`;
      $('#formGuias').scrollIntoView({ block: 'start' });
    }
  },

  /* ----- Assinatura do cliente na entrega ----- */
  abrirAssinatura(vid) {
    const v = dados.viagens.find((x) => x.id === vid); if (!v) return;
    this.assinar = { vid, tracos: [] };
    $('#assResumo').innerHTML = `<b>${esc(v.cliente || 'Cliente')}</b><br>${dataPT(v.data)} · ${esc(v.origem || '?')} → ${esc(v.destino || '?')}<br>${[v.material && esc(v.material), pesoDe(v) && num(pesoDe(v)) + ' kg', horasDe(v) && `<b>${num(horasDe(v), 2)} horas</b>`].filter(Boolean).join(' · ')}`;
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
    v.assinatura = { nome, em: new Date().toISOString(), horas: horasDe(v), pesoKg: pesoDe(v), d: this.assinar.tracos.map((t) => 'M' + t.map((p) => p.join(' ')).join('L') + (t.length === 1 ? `L${t[0][0] + 1} ${t[0][1]}` : '')).join('') };
    $('#caixaAssinatura').hidden = true; guardar(); desenhar(); aviso('✍️ Entrega assinada');
  },
  comprovativo(vid) {
    const v = dados.viagens.find((x) => x.id === vid), a = v?.assinatura; if (!a) return;
    const c = Clientes.fichaPorNome(v.cliente || ''), caminho = /^[ML0-9 .-]*$/.test(a.d) ? a.d : '';
    OrcPdf.abrir('Comprovativo de entrega', `${v.cliente || 'Cliente'} · ${dataPT(v.data)}`, `<div class="duas"><div><b>Cliente</b><br>${esc(v.cliente || '—')}${c?.nif ? '<br>NIF ' + esc(c.nif) : ''}</div><div><b>Data:</b> ${dataPT(v.data)}<br><b>Carrinha:</b> ${esc(nomeCarrinha(v.carrinhaId) || '—')}</div></div>
      <table><tr><th>Descrição</th><th>Valor</th></tr>${[['Recolha', v.origem], ['Entrega', v.destino], ['Material', v.material], ['Peso', pesoDe(a) ? num(pesoDe(a)) + ' kg' : ''], ['Descarga', v.descarga], ['Horas de serviço', a.horas ? num(a.horas, 2) + ' h' : ''], ['Notas', v.notas]].filter((x) => x[1]).map(([k, x]) => `<tr><td>${k}</td><td style="white-space:normal">${esc(x)}</td></tr>`).join('')}</table>
      <p>Confirmo que recebi o material e o serviço acima descritos.</p><svg class="assinado" viewBox="0 0 600 240"><path d="${caminho}" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round"/></svg>
      <p><b>${esc(a.nome)}</b><br>Assinado em ${new Date(a.em).toLocaleString('pt-PT')}</p><footer>Não serve de fatura nem de guia de transporte.</footer>`);
  },

  /* ----- Avisos no painel ----- */
  avisos() {
    const out = [], hoje = hojeISO(), am = somaDias(hoje, 1);
    if (pode('viagens_registar') || this.gere()) {
      this.entregas().filter(({ e }) => e.estado !== 'Cancelada' && e.data <= am && !this.viagemDa(e.id)).sort((a, b) => (a.e.data + a.e.hora).localeCompare(b.e.data + b.e.hora)).slice(0, 6).forEach(({ e, c }) => out.push({
        cls: e.data < hoje ? 'mau' : 'medio', icone: '📦', txt: e.data < hoje ? `Entrega de ${dataPT(e.data)} por registar` : `${e.data === hoje ? 'Hoje' : 'Amanhã'} às ${e.hora}: entrega`, sub: `${c.nome}${e.obra ? ' · ' + e.obra : ''}`, ir: 'viagens', foco: 'listaEnt' }));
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
$('#formOrc').addEventListener('input', (e) => {
  const f = $('#formOrc').elements;
  if (e.target === f.ue) f.iva.value = f.ue.checked ? 0 : N(P().iva);
  if (e.target === f.iva && N(f.iva.value) > 0) f.ue.checked = false;
  Comercial.previewOrc();
});
$('#previewOrc').addEventListener('click', (e) => {
  const b = e.target.closest('[data-volta]'); if (!b) return;
  $('#formOrc').elements.kmVazio.value = b.dataset.volta; Comercial.previewOrc();
});
$('#formOrc').addEventListener('submit', (e) => { e.preventDefault(); Comercial.guardarOrc(); });
$('#btnColar').addEventListener('click', async () => {
  try { const t = await navigator.clipboard.readText(); $('#txtPedido').value = t; if (t.trim()) Comercial.usarPedido(t); else aviso('Ainda não copiou nenhuma mensagem.'); } catch (e) { $('#txtPedido').focus(); aviso('Toque na caixa e escolha Colar.'); }
});
$('#btnPedido').addEventListener('click', () => Comercial.usarPedido($('#txtPedido').value));
$('#maisLinha').addEventListener('click', () => { $('#linhasOrc').insertAdjacentHTML('beforeend', Comercial.linhaHtml({ tipo: 'outro', qtd: 1 })); Comercial.previewOrc(); });
$('#formOrc').elements.cliente.addEventListener('change', (e) => {
  const c = Clientes.fichaPorNome(e.target.value), f = $('#formOrc').elements;
  if (c) { f.email.value ||= c.email || ''; f.telefone.value ||= c.telefone || ''; }
});
$('#orcEnviar').addEventListener('click', () => Comercial.enviarPdf());
$('#orcFechar').addEventListener('click', () => { $('#caixaOrc').hidden = true; });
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
    if (d.orc === 'pdf') Comercial.verOrc(d.cid, d.id);
    else if (d.orc === 'editar') Comercial.abrirOrc(d.cid, d.id);
    else if (d.orc === 'copiar') Comercial.copiarOrc(d.cid, d.id);
    else if (d.orc === 'estado') Comercial.mudarOrc(d.cid, d.id);
    else if (d.orc === 'apagar') { if (confirm('Apagar este orçamento?')) { const c = Comercial.cli(d.cid); c.orcamentos = c.orcamentos.filter((o) => o.id !== d.id); if (Comercial.orcEdit?.id === d.id) Comercial.limparOrc(); guardar(); desenhar(); aviso('Apagado'); } }
    else if (d.orc === 'entrega') { const c = Comercial.cli(d.cid), o = c.orcamentos.find((x) => x.id === d.id); Comercial.limparEnt(); abrirSub('entregas', '#formEnt'); $('#formEnt').elements.cliente.value = c.nome; const fe = $('#formEnt').elements; fe.origem.value = o.origem || ''; fe.obra.value = o.destino || o.obra || ''; fe.material.value = o.mercadoria || ''; fe.pesoKg.value = o.pesoKg || ''; if (o.dataServico) fe.data.value = o.dataServico; fe.contactoTel.value = c.telefone || ''; }
    else Comercial.enviarOrc(d.cid, d.id, d.orc);
  } else if (d.ent) Comercial.acaoEnt(d.ent, d.cid, d.id);
  else if (d.contacto) { Comercial.contacto = Comercial.contacto === d.contacto ? null : d.contacto; Comercial.desenharContactos(); }
  else if (d.fc) { Comercial.filtroC = d.fc; Comercial.desenharContactos(); }
  else if (d.fe) { Comercial.filtroE = d.fe; Comercial.desenharEntregas(); }
  else if ('tirarLinha' in d) { b.closest('.linha-orc').remove(); Comercial.previewOrc(); }
  else if (d.assinar) Comercial.abrirAssinatura(d.assinar);
  else if (d.comprovativo) Comercial.comprovativo(d.comprovativo);
  else if (d.novoFixo) {
    const f = dados.custosFixos.find((x) => x.nome === d.novoFixo) || { id: novoId(), nome: d.novoFixo, valor: 0, periodo: 'Mensal' };
    if (!dados.custosFixos.includes(f)) dados.custosFixos.push(f);
    guardar(); desenhar(); const i = $(`#listaFixos .fixo[data-id="${f.id}"] [data-campo=valor]`); i?.scrollIntoView({ block: 'center' }); i?.focus(); i?.select();
  }
});
$('#btnObjetivoCusto').addEventListener('click', () => {
  const c = Comercial.custo().km; if (c == null) { aviso('Escreva os km por mês.'); return; }
  const alvo = Math.ceil(c * 100 - 1e-9) / 100;
  dados.parametros.precoObjetivo = alvo; guardar(); desenhar(); aviso(`🎯 Objetivo: ${euro(alvo)}/km`);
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
