/* =====================================================================
   Ponto — registo das horas de trabalho
   • Cada pessoa marca Entrar / Pausa / Voltar / Sair no telemóvel.
   • A hora é a do servidor (função marcar_ponto no Supabase), não a do telemóvel.
   • Guarda a localização de cada marcação (ou que a pessoa a recusou).
   • Esqueceu-se? Pede a correção; o RH aprova ou recusa (fica registado).
   • O RH vê as horas de todos, as horas extra e o que não bate certo
     (sem saída, sem localização, longe da base, viagens sem ponto, km vs horas…).
   ===================================================================== */
const ACOES_PONTO = { entrada: ['▶️', 'Entrada'], pausa: ['☕', 'Pausa'], retoma: ['↩️', 'Regresso da pausa'], saida: ['⏹️', 'Saída'] };
const TZ_PONTO = 'Europe/Lisbon';
const H16 = 16 * 36e5;
const _fmtDia = new Intl.DateTimeFormat('en-CA', { timeZone: TZ_PONTO, year: 'numeric', month: '2-digit', day: '2-digit' });
const _fmtHora = new Intl.DateTimeFormat('pt-PT', { timeZone: TZ_PONTO, hour: '2-digit', minute: '2-digit' });
const diaLX = (t) => _fmtDia.format(new Date(t));
const horaLX = (t) => _fmtHora.format(new Date(t));
const durTxt = (ms) => { const m = Math.max(0, Math.round(ms / 6e4)); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const horasTxt = (h) => (h ? num(h, 2).replace(/,00$/, '') + ' h' : '—');
function distanciaKm(a, b) {
  const R = 6371, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diaSemana = (dia) => new Date(dia + 'T12:00:00Z').getUTCDay();

const Ponto = {
  aMarcar: false, recentes: [], pessoaAberta: null,
  // Diferença entre o relógio do telemóvel e o do servidor (medida ao marcar), para o contador não enganar
  desvio: (() => { try { return Number(localStorage.getItem('frota-ponto-desvio')) || 0; } catch { return 0; } })(),
  agora() { return Date.now() + this.desvio; },

  /* ---------- Dados ---------- */
  todos() {
    const ids = new Set((dados.ponto || []).map((r) => r.id));
    this.recentes = this.recentes.filter((r) => !ids.has(r.id));
    return [...(dados.ponto || []), ...this.recentes].filter((r) => ACOES_PONTO[r.acao]);
  },
  base() { return (dados.ponto || []).find((r) => r.id === 'ponto-base' && r.lat != null); },
  marcas(uid) {
    return this.todos().filter((r) => r.userId === uid && (r.estado || 'Aprovado') === 'Aprovado')
      .sort((a, b) => String(a.em).localeCompare(String(b.em)));
  },
  pedidos(uid) { return this.todos().filter((r) => r.correcao && (!uid || r.userId === uid)).sort((a, b) => String(b.pedidoEm || b.em).localeCompare(String(a.pedidoEm || a.em))); },
  pendentes() { return this.pedidos().filter((r) => r.estado === 'Pendente'); },
  pessoas() { return Equipa.membros.filter((m) => m.user_id).sort((a, b) => (a.numero_interno || 1e9) - (b.numero_interno || 1e9) || a.nome.localeCompare(b.nome)); },

  // Turnos: Entrada → (Pausa → Volta)… → Saída. Conta só o tempo entre marcações certas.
  sessoes(uid) {
    const out = [];
    let s = null;
    const fechaSeg = (t) => { if (s.segIni != null) { const seg = t - s.segIni; s.trab += seg; s.maxSeg = Math.max(s.maxSeg, seg); s.segIni = null; } };
    const fechar = (semSaida) => { s.semSaida = semSaida; out.push(s); s = null; };
    for (const r of this.marcas(uid)) {
      const t = Date.parse(r.em);
      if (r.acao === 'entrada') {
        if (s) { s.fim = s.ultimo; fechar(true); }
        s = { dia: diaLX(t), ini: t, fim: t, trab: 0, pausa: 0, maxSeg: 0, segIni: t, pausaIni: null, marcas: [r], ultimo: t };
        continue;
      }
      if (!s) continue; // marcação solta (sem entrada antes)
      s.marcas.push(r);
      if (r.acao === 'pausa' && s.segIni != null) { fechaSeg(t); s.pausaIni = t; }
      else if (r.acao === 'retoma' && s.pausaIni != null) { s.pausa += t - s.pausaIni; s.pausaIni = null; s.segIni = t; }
      else if (r.acao === 'saida') {
        fechaSeg(t);
        if (s.pausaIni != null) { s.pausa += t - s.pausaIni; s.pausaIni = null; }
        s.fim = t; fechar(false); continue;
      }
      s.ultimo = t;
    }
    if (s) {
      const agora = Ponto.agora();
      if (agora - s.ini < H16) { // turno a decorrer
        s.viva = true; s.fim = agora; s.emPausa = s.pausaIni != null;
        fechaSeg(agora);
        if (s.pausaIni != null) s.pausa += agora - s.pausaIni;
        out.push(s);
      } else { s.fim = s.ultimo; fechar(true); }
    }
    return out;
  },
  // Estado agora: fora / a trabalhar / em pausa
  estado(uid) {
    const ss = this.sessoes(uid), v = ss[ss.length - 1];
    if (!v?.viva) return { cod: 'fora', ultima: ss[ss.length - 1] };
    return { cod: v.emPausa ? 'pausa' : 'trabalho', s: v };
  },
  horasDia(membro) {
    const f = typeof Salarios !== 'undefined' && membro ? Salarios.fichaDe(membro.id) : null;
    return (N(f?.horasSemana) || 40) / 5;
  },
  // Horas extra de um dia: dia útil → 1.ª hora e seguintes; sábado, domingo ou feriado → tudo em descanso.
  extraDia(dia, h, horasDia) {
    if (diaSemana(dia) === 0 || diaSemana(dia) === 6 || feriados(Number(dia.slice(0, 4))).has(dia)) return { he1: 0, he2: 0, heDescanso: Math.floor(h * 4) / 4 };
    const extra = Math.floor(Math.max(0, h - horasDia) * 4) / 4; // em quartos de hora
    return { he1: Math.min(1, extra), he2: Math.max(0, extra - 1), heDescanso: 0 };
  },
  limites(m) { const [a, mm] = m.split('-').map(Number); return { ini: `${m}-01`, fim: `${m}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}` }; },
  mesEscolhido() { return mes || hojeISO().slice(0, 7); },
  dias(uid, membro, ini, fim) {
    const hd = this.horasDia(membro), mapa = new Map();
    this.sessoes(uid).filter((s) => s.dia >= ini && s.dia <= fim).forEach((s) => {
      const d = mapa.get(s.dia) || { dia: s.dia, sessoes: [], trab: 0, pausa: 0, maxSeg: 0, semSaida: false, viva: false };
      d.sessoes.push(s); d.trab += s.trab; d.pausa += s.pausa; d.maxSeg = Math.max(d.maxSeg, s.maxSeg);
      d.semSaida ||= s.semSaida; d.viva ||= !!s.viva;
      mapa.set(s.dia, d);
    });
    return [...mapa.values()].sort((a, b) => a.dia.localeCompare(b.dia)).map((d) => ({ ...d, horas: d.trab / 36e5, ...this.extraDia(d.dia, d.viva ? 0 : d.trab / 36e5, hd) }));
  },
  mesDe(uid, membro, m) {
    const { ini, fim } = this.limites(m), ds = this.dias(uid, membro, ini, fim);
    const t = { dias: ds.length, horas: 0, he1: 0, he2: 0, heDescanso: 0, lista: ds };
    ds.forEach((d) => { t.horas += d.horas; t.he1 += d.he1; t.he2 += d.he2; t.heDescanso += d.heDescanso; });
    return t;
  },

  // O que não bate certo (para o RH)
  verificar(membro, ini, fim) {
    const uid = membro.user_id, out = [], base = this.base(), hoje = hojeISO();
    const add = (dia, cls, txt) => out.push({ dia, cls, txt, membro });
    const ds = this.dias(uid, membro, ini, fim);
    ds.forEach((d) => {
      d.sessoes.filter((s) => s.semSaida).forEach((s) => add(d.dia, 'mau', `Sem saída marcada (entrou às ${horaLX(s.ini)})`));
      if (!d.viva && d.horas > 10) add(d.dia, 'medio', `Mais de 10 h de trabalho (${durTxt(d.trab)})`);
      if (d.maxSeg > 5 * 36e5) add(d.dia, 'medio', `Mais de 5 h seguidas sem pausa (${durTxt(d.maxSeg)})`);
      d.sessoes.flatMap((s) => s.marcas).forEach((r) => {
        if (r.local === 'recusada') add(d.dia, 'medio', `${ACOES_PONTO[r.acao][1]} às ${horaLX(r.em)} sem localização (recusou)`);
        else if (r.local === 'indisponivel') add(d.dia, 'neutro', `${ACOES_PONTO[r.acao][1]} às ${horaLX(r.em)} sem localização (sem GPS)`);
        if (base && r.lat != null && ['entrada', 'saida'].includes(r.acao)) {
          const km = distanciaKm(base, r);
          if (km > (N(base.raio) || 2)) add(d.dia, 'neutro', `${ACOES_PONTO[r.acao][1]} às ${horaLX(r.em)} a ${num(km, km < 10 ? 1 : 0)} km da base`);
        }
        if (r.correcao) add(d.dia, 'neutro', `${ACOES_PONTO[r.acao][1]} às ${horaLX(r.em)} corrigida (${esc(r.motivo || '')})`);
      });
      // Viagens do dia vs horas
      const km = dados.viagens.filter((v) => v._por === uid && v.data === d.dia).reduce((s, v) => s + N(v.kmCarregado) + N(v.kmVazio), 0);
      if (!d.viva && km > 0 && d.horas > 0 && km / d.horas > 90) add(d.dia, 'mau', `${num(km)} km de viagens em ${durTxt(d.trab)} de ponto — não bate certo`);
      if (!d.viva && km > 0 && km < 40 && d.horas >= 9) add(d.dia, 'medio', `${durTxt(d.trab)} de ponto e só ${num(km)} km de viagens`);
    });
    // Trabalho registado sem ponto
    const comPonto = new Set(ds.map((d) => d.dia));
    const semPonto = new Map();
    dados.viagens.filter((v) => v._por === uid && v.data >= ini && v.data <= fim && v.data <= hoje && !comPonto.has(v.data)).forEach((v) => semPonto.set(v.data, 'viagem'));
    dados.abastecimentos.filter((a) => a._por === uid && a.data >= ini && a.data <= fim && a.data <= hoje && !comPonto.has(a.data)).forEach((a) => { if (!semPonto.has(a.data)) semPonto.set(a.data, 'abastecimento'); });
    semPonto.forEach((o, dia) => add(dia, 'mau', `Registou ${o === 'viagem' ? 'uma viagem' : 'um abastecimento'} mas não marcou o ponto`));
    // Semanas com mais de 48 h
    const semanas = {};
    ds.forEach((d) => { const t = new Date(d.dia + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); const k = t.toISOString().slice(0, 10); semanas[k] = (semanas[k] || 0) + d.horas; });
    Object.entries(semanas).forEach(([k, h]) => { if (h > 48) add(k, 'mau', `Semana com ${num(h, 1)} h (mais de 48 h)`); });
    return out;
  },
  verificacoesEquipa(ini, fim) {
    return this.pessoas().flatMap((m) => this.verificar(m, ini, fim)).sort((a, b) => b.dia.localeCompare(a.dia));
  },

  /* ---------- Marcar ---------- */
  localizacao() {
    return new Promise((ok) => {
      if (!navigator.geolocation) { ok({ local: 'indisponivel' }); return; }
      navigator.geolocation.getCurrentPosition(
        (p) => ok({ lat: Number(p.coords.latitude.toFixed(5)), lng: Number(p.coords.longitude.toFixed(5)), prec: Math.round(p.coords.accuracy) }),
        (e) => ok({ local: e.code === 1 ? 'recusada' : 'indisponivel' }),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
    });
  },
  async marcar(acao) {
    if (this.aMarcar) return;
    if (!Nuvem.user || !Equipa.empresa) { aviso('Entre na conta para marcar o ponto.'); return; }
    if (navigator.onLine === false) { aviso('📶 Precisa de internet para marcar o ponto (a hora vem da internet).'); return; }
    if (acao === 'saida' && !confirm('Marcar a SAÍDA agora?')) return;
    this.aMarcar = true; this.desenhar();
    try {
      const g = await this.localizacao();
      const { data, error } = await Equipa.cli().rpc('marcar_ponto', {
        p_empresa: Equipa.empresa.id, p_acao: acao, p_lat: g.lat ?? null, p_lng: g.lng ?? null, p_precisao: g.prec ?? null, p_local: g.local || null, p_nota: null });
      if (error) throw error;
      if (data?.id) this.recentes.push({ ...data, _por: Equipa.user.id });
      if (data?.em) { // relógio do telemóvel errado não conta
        this.desvio = Date.parse(data.em) - Date.now();
        try { localStorage.setItem('frota-ponto-desvio', String(this.desvio)); } catch {}
      }
      aviso(`${ACOES_PONTO[acao][0]} ${ACOES_PONTO[acao][1]} marcada às ${horaLX(data?.em || Date.now())}${g.lat == null ? ' · sem localização' : ''}`);
    } catch (e) {
      const msg = String(e?.message || e);
      aviso(erroDeRede(e) ? '📶 Sem internet — o ponto não foi marcado.' : /marcar_ponto|function/i.test(msg) ? '❌ Falta correr o ficheiro equipa-7.sql no Supabase.' : '❌ ' + msg);
    } finally {
      this.aMarcar = false;
      desenhar();
      Equipa.sincronizar();
    }
  },
  async pedirCorrecao(f) {
    const quando = new Date(`${f.data}T${f.hora}`);
    if (!f.data || !f.hora || isNaN(quando)) { aviso('Escolha o dia e a hora.'); return false; }
    if ((f.motivo || '').trim().length < 3) { aviso('Diga o motivo (ex: fiquei sem bateria).'); return false; }
    const { data, error } = await Equipa.cli().rpc('pedir_correcao_ponto', { p_empresa: Equipa.empresa.id, p_acao: f.acao, p_quando: quando.toISOString(), p_motivo: f.motivo.trim() });
    if (error) { aviso(erroDeRede(error) ? '📶 Sem internet.' : '❌ ' + error.message); return false; }
    if (data?.id) this.recentes.push({ ...data, _por: Equipa.user.id });
    aviso('✉️ Pedido enviado ao RH'); desenhar(); Equipa.sincronizar();
    return true;
  },
  decidir(id, aprovar) {
    const r = (dados.ponto || []).find((x) => x.id === id);
    if (!r) return;
    let resp = '';
    if (!aprovar) { resp = prompt('Motivo da recusa (opcional):') ?? null; if (resp === null) return; }
    Object.assign(r, { estado: aprovar ? 'Aprovado' : 'Recusado', decididoPor: Equipa.eu?.nome || '', decididoEm: new Date().toISOString(), respostaRH: (resp || '').trim() });
    guardar(); desenhar(); aviso(aprovar ? '✓ Correção aprovada' : 'Correção recusada');
  },

  /* ---------- Desenho ---------- */
  cartao(uid) {
    const e = this.estado(uid), hoje = hojeISO();
    const deHoje = this.sessoes(uid).filter((s) => s.dia === hoje);
    const trabHoje = deHoje.reduce((s, x) => s + x.trab, 0), pausaHoje = deHoje.reduce((s, x) => s + x.pausa, 0);
    const marcas = deHoje.flatMap((s) => s.marcas);
    const b = (acao, cls = '') => `<button type="button" class="botao-ponto ${cls}" data-ponto="${acao}" ${this.aMarcar ? 'disabled' : ''}>${this.aMarcar ? '⏳' : ACOES_PONTO[acao][0]} ${acao === 'entrada' ? 'Entrar' : acao === 'retoma' ? 'Voltar' : acao === 'saida' ? 'Sair' : 'Pausa'}</button>`;
    const titulo = e.cod === 'trabalho' ? `🟢 A trabalhar desde ${horaLX(e.s.ini)}` : e.cod === 'pausa' ? `☕ Em pausa desde ${horaLX(e.s.marcas[e.s.marcas.length - 1].em)}` : '⚪ Fora de serviço';
    return `<div class="ponto-estado ${e.cod}"><b>${titulo}</b>
        <small>Hoje: ${durTxt(trabHoje)} de trabalho${pausaHoje ? ' · ' + durTxt(pausaHoje) + ' de pausa' : ''}</small></div>
      <div class="ponto-botoes">${e.cod === 'fora' ? b('entrada', 'ok') : e.cod === 'trabalho' ? b('pausa') + b('saida', 'perigo') : b('retoma', 'ok') + b('saida', 'perigo')}</div>
      ${marcas.length ? `<div class="ponto-marcas">${marcas.map((r) => `<span title="${esc(ACOES_PONTO[r.acao][1])}">${ACOES_PONTO[r.acao][0]} ${horaLX(r.em)}${r.local !== 'ok' && !r.correcao ? ' <i>sem 📍</i>' : ''}</span>`).join('')}</div>` : ''}
      <p class="ajuda ponto-nota">A hora é a da internet e fica guardado o local onde marca.</p>`;
  },
  desenharPainel() {
    const el = $('#painelPonto');
    if (!Equipa.empresa || !Equipa.eu || !Nuvem.user) { el.innerHTML = ''; return; }
    const uid = Equipa.user.id, gere = Equipa.pode('ponto_gerir');
    let extra = '';
    if (gere) {
      const agora = this.pessoas().map((m) => ({ m, e: this.estado(m.user_id) }));
      const a = agora.filter((x) => x.e.cod === 'trabalho').length, p = agora.filter((x) => x.e.cod === 'pausa').length;
      const pend = this.pendentes().length, ver = this.verificacoesEquipa(this.diasAtras(7), hojeISO()).filter((v) => v.cls === 'mau').length;
      extra = `<div class="ponto-equipa">👥 A trabalhar agora: <b>${a}</b>${p ? ` · em pausa: <b>${p}</b>` : ''}${pend ? ` · <span class="negativo">${pend} correç${pend > 1 ? 'ões' : 'ão'} por aprovar</span>` : ''}${ver ? ` · <span class="negativo">⚠️ ${ver} a verificar</span>` : ''}</div>`;
    }
    el.innerHTML = `<div class="bloco ponto-card"><h3><span>⏱️ Ponto</span><button type="button" class="mini" data-ir="equipa" data-foco="pontoEu">${gere ? 'Equipa ›' : 'Histórico ›'}</button></h3>${this.cartao(uid)}${extra}</div>`;
  },
  diasAtras(n) { const d = new Date(hojeISO() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); },
  tabelaDias(lista, detalhe = false) {
    if (!lista.length) return '<tr><td class="ajuda">Sem marcações neste mês.</td></tr>';
    const linhas = lista.map((d) => {
      const s0 = d.sessoes[0], sN = d.sessoes[d.sessoes.length - 1];
      const extra = d.he1 + d.he2, desc = d.heDescanso;
      const marcas = detalhe ? `<div class="ponto-marcas mini">${d.sessoes.flatMap((s) => s.marcas).map((r) => `<span>${ACOES_PONTO[r.acao][0]} ${horaLX(r.em)}${r.lat != null ? ` <a href="https://maps.google.com/?q=${r.lat},${r.lng}" target="_blank" rel="noopener" title="Ver no mapa (±${r.precisao || '?'} m)">📍</a>` : r.correcao ? ' <i>corrigida</i>' : r.porRH ? ' <i>RH</i>' : ' <i>sem 📍</i>'}${Equipa.pode('ponto_gerir') ? ` <button class="icone apagar mini-x" data-tipo="ponto" data-id="${r.id}" aria-label="Apagar marcação">✕</button>` : ''}</span>`).join('')}</div>` : '';
      return `<tr><td>${DIAS_SEM[diaSemana(d.dia)]} ${dataPT(d.dia).slice(0, 5)}${marcas}</td><td>${horaLX(s0.ini)}</td><td>${d.viva ? '<i>a decorrer</i>' : d.semSaida ? '<span class="negativo">sem saída</span>' : horaLX(sN.fim)}</td>
        <td>${d.pausa ? durTxt(d.pausa) : '—'}</td><td><b>${durTxt(d.trab)}</b></td><td>${desc ? horasTxt(desc) + ' <small>desc.</small>' : extra ? horasTxt(extra) : '—'}</td></tr>`;
    }).join('');
    const tot = lista.reduce((t, d) => ({ trab: t.trab + d.trab, ex: t.ex + d.he1 + d.he2, desc: t.desc + d.heDescanso }), { trab: 0, ex: 0, desc: 0 });
    return `<tr><th>Dia</th><th>Entrada</th><th>Saída</th><th>Pausas</th><th>Horas</th><th>Extra</th></tr>${linhas}
      <tr class="total"><td>${lista.length} dia${lista.length > 1 ? 's' : ''}</td><td></td><td></td><td></td><td>${durTxt(tot.trab)}</td><td>${horasTxt(tot.ex)}${tot.desc ? ' + ' + horasTxt(tot.desc) + ' desc.' : ''}</td></tr>`;
  },
  desenhar() {
    if (!Equipa.empresa || !Nuvem.user || !Equipa.eu) return;
    this.desenharPainel();
    const uid = Equipa.user.id, m = this.mesEscolhido(), gere = Equipa.pode('ponto_gerir');
    $('#pontoEu').innerHTML = `<div class="bloco ponto-card">${this.cartao(uid)}</div>`;
    $('#tituloPontoMes').textContent = nomeMes(m);
    $('#pontoMeuMes').innerHTML = this.tabelaDias(this.mesDe(uid, Equipa.eu, m).lista);
    const meus = this.pedidos(uid);
    $('#minhasCorrecoes').innerHTML = meus.length ? meus.slice(0, 10).map((r) => `<div class="item"><div class="info">
        <div class="titulo">${ACOES_PONTO[r.acao][0]} ${ACOES_PONTO[r.acao][1]} · ${dataPT(diaLX(r.em))} às ${horaLX(r.em)}</div>
        <div class="sub">${esc(r.motivo || '')}${r.respostaRH ? ' · RH: ' + esc(r.respostaRH) : ''}</div></div>
        <div class="direita"><span class="badge ${r.estado === 'Aprovado' ? 'ok' : r.estado === 'Recusado' ? 'mau' : 'medio'}">${r.estado === 'Pendente' ? '⏳ À espera' : r.estado === 'Aprovado' ? '✓ Aprovada' : '✕ Recusada'}</span></div></div>`).join('') : '';
    const pend = gere ? this.pendentes().length : 0;
    $('#numPonto').hidden = !pend; $('#numPonto').textContent = pend;
    if (gere) this.desenharEquipa(m);
  },
  desenharEquipa(m) {
    const pessoas = this.pessoas(), { ini, fim } = this.limites(m);
    // Agora
    const agora = pessoas.map((p) => ({ p, e: this.estado(p.user_id) }));
    const ativos = agora.filter((x) => x.e.cod !== 'fora');
    $('#pontoAgora').innerHTML = (ativos.length ? ativos.map(({ p, e }) => `<div class="l"><span>${e.cod === 'pausa' ? '☕' : '🟢'} ${numInterno(p) ? `<small class="badge num-interno">${numInterno(p)}</small> ` : ''}${esc(p.nome)}</span>
      <b>${e.cod === 'pausa' ? 'em pausa' : 'desde ' + horaLX(e.s.ini)} · ${durTxt(e.s.trab)}</b></div>`).join('') : '<p class="ajuda">Ninguém a trabalhar neste momento.</p>')
      + `<p class="ajuda">${agora.length - ativos.length} fora de serviço · ${pessoas.length} pessoas com conta</p>`;
    // Correções
    const pend = this.pendentes();
    $('#pontoCorrecoes').innerHTML = pend.length ? pend.map((r) => `<div class="item"><div class="info">
        <div class="titulo">${esc(r.nome || Equipa.nomeDe(r.userId))}: ${ACOES_PONTO[r.acao][0]} ${ACOES_PONTO[r.acao][1]} a ${dataPT(diaLX(r.em))} às ${horaLX(r.em)}</div>
        <div class="sub">Motivo: ${esc(r.motivo || '—')} · pedido ${r.pedidoEm ? dataPT(diaLX(r.pedidoEm)) + ' ' + horaLX(r.pedidoEm) : ''}</div>
        <div class="botoes mini-botoes"><button class="mini ok" data-ponto-aprovar="${r.id}">✓ Aprovar</button><button class="mini" data-ponto-recusar="${r.id}">✕ Recusar</button></div></div></div>`).join('')
      : vazioMsg('👍 Nenhuma correção por aprovar.');
    // A verificar
    const ver = this.verificacoesEquipa(ini, fim);
    $('#pontoVerificar').innerHTML = ver.length ? ver.slice(0, 40).map((v) => `<div class="aviso-item ${v.cls === 'mau' ? 'mau' : v.cls === 'medio' ? '' : 'ok'}" data-ponto-pessoa="${v.membro.user_id}" role="button">
        <span>${v.cls === 'mau' ? '⚠️' : v.cls === 'medio' ? '🟠' : 'ℹ️'}</span><div><b>${esc(v.membro.nome)} · ${DIAS_SEM[diaSemana(v.dia)]} ${dataPT(v.dia).slice(0, 5)}</b><small>${v.txt}</small></div></div>`).join('')
      + (ver.length > 40 ? `<p class="ajuda">… e mais ${ver.length - 40}</p>` : '')
      : vazioMsg('👍 Tudo bate certo neste mês.');
    // Resumo do mês
    $('#tituloPontoEquipa').textContent = nomeMes(m);
    const linhas = pessoas.map((p) => {
      const t = this.mesDe(p.user_id, p, m), v = ver.filter((x) => x.membro.id === p.id && x.cls === 'mau').length;
      return `<tr data-ponto-pessoa="${p.user_id}" class="${this.pessoaAberta === p.user_id ? 'atual' : ''}"><td>${numInterno(p) ? `<small>${numInterno(p)}</small> ` : ''}${esc(p.nome)}</td><td>${t.dias}</td><td><b>${num(t.horas, 1)} h</b></td>
        <td>${horasTxt(t.he1)}</td><td>${horasTxt(t.he2)}</td><td>${horasTxt(t.heDescanso)}</td><td>${v ? `<span class="badge mau">⚠️ ${v}</span>` : '✓'}</td></tr>`;
    });
    $('#pontoResumo').innerHTML = pessoas.length ? `<tr><th>Pessoa</th><th>Dias</th><th>Horas</th><th>Extra 1.ª</th><th>Extra seg.</th><th>Descanso</th><th></th></tr>${linhas.join('')}`
      : '<tr><td class="ajuda">Ainda ninguém tem conta na app.</td></tr>';
    // Detalhe de uma pessoa
    const p = pessoas.find((x) => x.user_id === this.pessoaAberta);
    $('#pontoDetalhe').innerHTML = p ? `<div class="bloco"><h3><span>${numInterno(p) ? numInterno(p) + ' · ' : ''}${esc(p.nome)} · ${nomeMes(m)}</span>
        <button type="button" class="mini" data-ponto-pdf="${p.user_id}">📄 Mapa (PDF)</button></h3>
        <div class="tabela-wrap"><table class="tabela ponto-tabela">${this.tabelaDias(this.mesDe(p.user_id, p, m).lista, true)}</table></div></div>` : '';
    // Formulário do RH
    const sel = $('#formPontoRH').elements.userId, atual = sel.value;
    sel.innerHTML = pessoas.map((x) => `<option value="${x.user_id}">${numInterno(x) ? numInterno(x) + ' · ' : ''}${esc(x.nome)}</option>`).join('');
    if (atual) sel.value = atual;
    const b = this.base();
    $('#pontoBaseInfo').innerHTML = b ? `Base guardada <a href="https://maps.google.com/?q=${b.lat},${b.lng}" target="_blank" rel="noopener">📍 ver no mapa</a> · avisa quando a entrada/saída é a mais de ${num(N(b.raio) || 2, 1)} km.`
      : 'Ainda não há base. Vá ao armazém (ou à garagem das carrinhas) e toque no botão.';
  },
  pdf(uid) {
    const p = Equipa.membros.find((x) => x.user_id === uid) || Equipa.eu, m = this.mesEscolhido(), t = this.mesDe(uid, p, m);
    const corpo = `<table>${this.tabelaDias(t.lista)}</table>
      <h2>Resumo</h2><div class="grid"><div>
        <div class="l"><span>Dias com ponto</span><b>${t.dias}</b></div><div class="l"><span>Horas trabalhadas</span><b>${num(t.horas, 2)} h</b></div></div><div>
        <div class="l"><span>Extra (1.ª hora)</span><b>${horasTxt(t.he1)}</b></div><div class="l"><span>Extra (seguintes)</span><b>${horasTxt(t.he2)}</b></div>
        <div class="l"><span>Em dia de descanso / feriado</span><b>${horasTxt(t.heDescanso)}</b></div></div></div>
      <p class="nota">Horas registadas no ponto do site (hora do servidor). Horário normal: ${num(this.horasDia(p), 1)} h por dia útil; horas extra contadas em quartos de hora.</p>
      <div class="assin"><div>O trabalhador</div><div>A empresa</div></div>`;
    Relatorios.imprimir('Mapa de horas', `${numInterno(p) ? numInterno(p) + ' · ' : ''}${p?.nome || ''} · ${nomeMes(m)}`, corpo);
  },
  avisos() {
    if (!Equipa.empresa || !Equipa.user) return [];
    const out = [], uid = Equipa.user.id, e = this.estado(uid);
    if (e.cod !== 'fora' && this.agora() - e.s.ini > 10 * 36e5) out.push({ cls: 'mau', icone: '⏱️', txt: `Está a trabalhar há ${durTxt(this.agora() - e.s.ini)}`, sub: 'Não se esqueça de marcar a saída', ir: 'equipa', foco: 'pontoEu' });
    const sem = this.sessoes(uid).filter((s) => s.semSaida && s.dia >= this.diasAtras(3));
    if (sem.length && !this.pedidos(uid).some((r) => r.estado === 'Pendente')) out.push({ cls: 'medio', icone: '⏱️', txt: `Ficou sem saída marcada a ${dataPT(sem[sem.length - 1].dia).slice(0, 5)}`, sub: 'Toque para pedir a correção ao RH', ir: 'equipa', foco: 'detCorrecao' });
    if (Equipa.pode('ponto_gerir')) {
      const n = this.pendentes().length;
      if (n) out.push({ cls: 'medio', icone: '⏱️', txt: `${n} correç${n > 1 ? 'ões' : 'ão'} do ponto por aprovar`, sub: 'Equipa → Ponto', ir: 'equipa', foco: 'pontoCorrecoes' });
      const v = this.verificacoesEquipa(this.diasAtras(7), hojeISO()).filter((x) => x.cls === 'mau');
      if (v.length) out.push({ cls: 'mau', icone: '⚠️', txt: `${v.length} situaç${v.length > 1 ? 'ões' : 'ão'} de horas a verificar (últimos 7 dias)`, sub: v.slice(0, 2).map((x) => `${x.membro.nome.split(' ')[0]}: ${x.txt}`).join(' · '), ir: 'equipa', foco: 'pontoVerificar' });
    }
    return out;
  },
};

/* ---------- Eventos ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ponto]');
  if (b) { e.preventDefault(); Ponto.marcar(b.dataset.ponto); return; }
  const a = e.target.closest('[data-ponto-aprovar]'), r = e.target.closest('[data-ponto-recusar]');
  if (a) { Ponto.decidir(a.dataset.pontoAprovar, true); return; }
  if (r) { Ponto.decidir(r.dataset.pontoRecusar, false); return; }
  const pdf = e.target.closest('[data-ponto-pdf]');
  if (pdf) { Ponto.pdf(pdf.dataset.pontoPdf); return; }
  const p = e.target.closest('[data-ponto-pessoa]');
  if (p) {
    Ponto.pessoaAberta = p.dataset.pontoPessoa; Ponto.desenhar();
    setTimeout(() => $('#pontoDetalhe').scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }
});
$('#btnPontoMeuPdf').addEventListener('click', () => Ponto.pdf(Equipa.user.id));
$('#formCorrecao').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  if (await Ponto.pedirCorrecao(f)) { e.target.reset(); Ponto.prepararForm(e.target); }
});
$('#formPontoRH').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const p = Equipa.membros.find((x) => x.user_id === f.userId), quando = new Date(`${f.data}T${f.hora}`);
  if (!p || isNaN(quando)) { aviso('Escolha a pessoa, o dia e a hora.'); return; }
  if (quando > new Date()) { aviso('Não pode marcar no futuro.'); return; }
  dados.ponto.push({ id: 'ponto-' + novoId(), _por: Equipa.userId(), userId: p.user_id, membroId: p.id, nome: p.nome, acao: f.acao, em: quando.toISOString(),
    local: 'rh', porRH: true, nota: (f.nota || '').trim(), estado: 'Aprovado', decididoPor: Equipa.eu?.nome || '', decididoEm: new Date().toISOString() });
  guardar(); desenhar(); aviso(`✓ ${ACOES_PONTO[f.acao][1]} de ${p.nome} acrescentada`);
  Ponto.pessoaAberta = p.user_id;
  e.target.elements.nota.value = '';
});
$('#btnPontoBase').addEventListener('click', async () => {
  const g = await Ponto.localizacao();
  if (g.lat == null) { aviso(g.local === 'recusada' ? '📍 Autorize a localização no telemóvel para guardar a base.' : '📍 Não foi possível saber a localização.'); return; }
  const raio = N($('#pontoRaio').value) || 2;
  const i = dados.ponto.findIndex((r) => r.id === 'ponto-base');
  const reg = { id: 'ponto-base', _por: Equipa.userId(), acao: 'base', estado: 'Base', lat: g.lat, lng: g.lng, precisao: g.prec, raio, definidoPor: Equipa.eu?.nome || '' };
  if (i >= 0) dados.ponto[i] = reg; else dados.ponto.push(reg);
  guardar(); desenhar(); aviso('📍 Base guardada');
});
Ponto.prepararForm = (form) => {
  const agora = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString();
  form.elements.data.value = agora.slice(0, 10); form.elements.hora.value = agora.slice(11, 16);
  form.elements.data.max = agora.slice(0, 10);
};
Ponto.prepararForm($('#formCorrecao'));
Ponto.prepararForm($('#formPontoRH'));
