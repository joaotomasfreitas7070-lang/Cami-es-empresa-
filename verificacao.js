'use strict';
/* =====================================================================
   Verificação diária da carrinha (antes de sair) e cartão "Falta atualizar".
   Um ponto com problema grave cria logo um aviso em Equipa → Problemas.
   ===================================================================== */
const PONTOS = [
  // chave, texto, grave (não deve sair), tipo do problema
  ['pneus', 'Pneus: pressão, estado e porcas', true, 'Pneu'],
  ['travoes', 'Travões e travão de mão', true, 'Travões'],
  ['luzes', 'Luzes, piscas e luz de aviso', true, 'Avaria mecânica'],
  ['niveis', 'Óleo, água e fugas no chão', false, 'Avaria mecânica'],
  ['vidros', 'Vidros, espelhos e escovas', false, 'Outro'],
  ['caixa', 'Portas, fechos e zona de carga', true, 'Avaria mecânica'],
  ['carga', 'Cintas e carga presa', true, 'Outro'],
  ['seg', 'Colete e triângulo', false, 'Outro'],
  ['docs', 'Documentos e guia da carga', false, 'Documentos'],
];
const Verificacao = {
  pode: () => pode('viagens_registar') || pode('carrinhas_gerir'),
  hoje: () => dados.verificacoes.filter((v) => v.data === hojeISO()),
  montar() {
    $('#pontosVerif').innerHTML = PONTOS.map(([k, t, grave]) => `<div class="ponto"><div>${t}${grave ? '' : ' <small>(não impede de sair)</small>'}</div>
      <div class="seletor tres"><label><input type="radio" name="p_${k}" value="ok"><span>✓ Bem</span></label><label><input type="radio" name="p_${k}" value="mau"><span>✕ Problema</span></label><label><input type="radio" name="p_${k}" value="na"><span>N/A</span></label></div>
      <input type="text" name="n_${k}" placeholder="O que se passa?" hidden></div>`).join('');
  },
  mudou() {
    const f = Object.fromEntries(new FormData($('#formVerif')));
    PONTOS.forEach(([k]) => { $('#formVerif').elements['n_' + k].hidden = f['p_' + k] !== 'mau'; });
    const feitos = PONTOS.filter(([k]) => f['p_' + k]).length, graves = PONTOS.filter(([k, , g]) => g && f['p_' + k] === 'mau');
    $('#contaVerif').textContent = `${feitos} de ${PONTOS.length} pontos vistos`;
    $('#avisoVerif').hidden = !graves.length;
    $('#avisoVerif').innerHTML = graves.length ? `⛔ <b>Não saia com a carrinha.</b> Resolva primeiro: ${graves.map((p) => p[1].toLowerCase()).join('; ')}.` : '';
  },
  guardar() {
    const form = $('#formVerif'), f = Object.fromEntries(new FormData(form)), falta = PONTOS.find(([k]) => !f['p_' + k]);
    if (!f.carrinhaId) { aviso('Escolha a carrinha (Mais → Carrinhas).'); return; }
    if (falta) { aviso(`Falta ver: ${falta[1]}`); form.elements['p_' + falta[0]][0].closest('.ponto').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const maus = PONTOS.filter(([k]) => f['p_' + k] === 'mau'), semNota = maus.find(([k]) => !f['n_' + k].trim());
    if (semNota) { aviso(`Diga o que se passa: ${semNota[1]}`); form.elements['n_' + semNota[0]].focus(); return; }
    const agora = new Date(), hora = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`, id = novoId();
    dados.verificacoes.push({ id, _por: Equipa.userId(), nome: Equipa.eu?.nome || '', data: hojeISO(), hora, carrinhaId: f.carrinhaId, km: f.km === '' ? null : N(f.km),
      itens: Object.fromEntries(PONTOS.map(([k]) => [k, f['p_' + k]])), notas: Object.fromEntries(maus.map(([k]) => [k, f['n_' + k].trim()])) });
    maus.forEach(([k, t, grave, tipo]) => dados.ocorrencias.push({ id: novoId(), _por: Equipa.userId(), verificacaoId: id, carrinhaId: f.carrinhaId, tipo, urgencia: grave ? 'alta' : 'baixa',
      descricao: `Verificação diária, ${t.toLowerCase()}: ${f['n_' + k].trim()}`, km: f.km === '' ? null : N(f.km), data: hojeISO(), hora, estado: 'Aberto', foto: null, resolucao: '', custo: 0 }));
    const grave = maus.some((p) => p[2]);
    form.reset(); this.mudou(); guardar(); desenhar();
    aviso(grave ? '⛔ Não saia com a carrinha. O problema já foi registado.' : maus.length ? '✅ Verificação guardada, com avisos' : '✅ Carrinha verificada. Boa viagem!');
    $('#listaVerif').scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  desenhar() {
    $('#formVerif').hidden = !this.pode();
    const sel = $('#formVerif').elements.carrinhaId; if (!sel.value) sel.value = carrinhaUnica();
    const ls = dados.verificacoes.slice().sort((a, b) => (b.data + b.hora).localeCompare(a.data + a.hora)).slice(0, 60);
    $('#listaVerif').innerHTML = ls.map((v) => {
      const maus = PONTOS.filter(([k]) => v.itens?.[k] === 'mau'), grave = maus.some((p) => p[2]);
      return `<div class="item"><div class="info"><div class="titulo">${v.data === hojeISO() ? 'Hoje' : dataPT(v.data)} às ${esc(v.hora)} · ${esc(nomeCarrinha(v.carrinhaId) || 'Carrinha')}</div>
        <div class="sub"><span class="badge ${grave ? 'mau' : maus.length ? 'medio' : 'ok'}">${maus.length ? `${maus.length} problema${maus.length > 1 ? 's' : ''}` : '✓ Tudo bem'}</span>${[v.nome && esc(v.nome), v.km && num(v.km) + ' km'].filter(Boolean).join(' · ')}</div>
        ${maus.map(([k, t]) => `<div class="sub negativo">✕ ${t}: ${esc(v.notas?.[k] || '')}</div>`).join('')}</div></div>`;
    }).join('') || vazioMsg('Ainda não há verificações.');
    this.atualizacoes();
  },
  avisos() {
    if (!pode('viagens_registar') || this.hoje().length) return [];
    const ha = Comercial.entregas().some(({ e }) => e.data === hojeISO() && e.estado !== 'Cancelada' && !Comercial.viagemDa(e.id));
    return ha ? [{ cls: 'medio', icone: '✅', txt: 'Falta verificar a carrinha hoje', sub: 'Antes de sair para a entrega', ir: 'viagens', foco: 'formVerif' }] : [];
  },

  /* ----- O que falta atualizar no Supabase (só o patrão vê) ----- */
  versaoFuncao: null, codigos: {},
  async verFuncao() {
    if (this.versaoFuncao != null || this.aVer || !navigator.onLine) return;
    this.aVer = true;
    try {
      const n = window.FROTA_NUVEM, r = await fetch(`${n.url}/functions/v1/${n.funcao || 'notificar'}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: n.chave }, body: '{"acao":"iniciar"}' });
      if (r.ok) { this.versaoFuncao = N((await r.json()).versao) || 1; this.atualizacoes(); }
    } catch (e) { /* sem internet: tenta na próxima vez que abrir */ }
  },
  async buscar(chave, ...ficheiros) { // o iPhone só deixa copiar logo a seguir ao toque: o texto tem de já cá estar
    if (this.codigos[chave] || this['a_' + chave]) return;
    this['a_' + chave] = true;
    try { const rs = await Promise.all(ficheiros.map((x) => fetch(x))); if (rs.every((r) => r.ok)) this.codigos[chave] = (await Promise.all(rs.map((r) => r.text()))).join('\n\n'); } catch (e) { /* */ }
    this['a_' + chave] = false;
  },
  atualizacoes() {
    const patrao = !!Equipa.empresa && Equipa.eu?.papel === 'patrao', el = $('#faltaAtualizar');
    // Com uma pessoa só não faz falta. Se for escondido à mão, volta quando entrar mais alguém na equipa.
    const n = Equipa.membros.length; let visto = 0; try { visto = N(localStorage.getItem('frota-supabase-visto')); } catch (e) { /* */ }
    if (!patrao || n < 2 || visto >= n) { el.hidden = true; return; }
    this.verFuncao();
    const sql = Equipa.v8 === false, fun = this.versaoFuncao != null && this.versaoFuncao < 3;
    el.hidden = !sql && !fun;
    const ref = new URL(window.FROTA_NUVEM.url).hostname.split('.')[0], base = `https://supabase.com/dashboard/project/${ref}`;
    if (sql) this.buscar('sql', 'supabase/equipa-7.sql', 'supabase/equipa-8.sql'); // a 7 (ponto) vai sempre à frente: pode repetir-se enquanto a 8 não estiver feita
    if (fun) this.buscar('fun', 'supabase/functions/notificar/index.ts');
    const html = `<h2>🔧 Falta atualizar no Supabase</h2>${sql ? `<div class="caixa"><b>Ponto, preços protegidos e verificações partilhadas</b><ol><li>Toque em <b>Copiar código</b></li><li>Toque em <b>Abrir Supabase</b> e cole</li><li>Toque em <b>Run</b>. Deve aparecer o número 8</li></ol>
      <div class="botoes"><button type="button" data-copiar="sql">📋 Copiar código</button><a class="botao-link" target="_blank" rel="noopener" href="${base}/sql/new">🔗 Abrir Supabase</a></div></div>` : ''}
      ${fun ? `<div class="caixa espaco"><b>Notificações de entregas e contactos</b><ol><li>Toque em <b>Copiar código</b></li><li>Abra o Supabase e entre em <b>${esc(window.FROTA_NUVEM.funcao)}</b> → <b>Code</b></li><li>Apague tudo o que lá está, cole e toque em <b>Deploy</b></li></ol>
      <div class="botoes"><button type="button" data-copiar="fun">📋 Copiar código</button><a class="botao-link" target="_blank" rel="noopener" href="${base}/functions">🔗 Abrir Supabase</a></div></div>` : ''}`;
    const fim = '<div class="botoes espaco"><button type="button" data-esconder-supabase>Agora não preciso</button></div>';
    if (el.dataset.html !== html) { el.innerHTML = html + fim; el.dataset.html = html; }
  },
};
$('#formVerif').addEventListener('change', () => Verificacao.mudou());
$('#formVerif').addEventListener('submit', (e) => { e.preventDefault(); Verificacao.guardar(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copiar]'); if (!b) return;
  const t = Verificacao.codigos[b.dataset.copiar];
  if (!t) { aviso('A preparar o código… toque outra vez daqui a 2 segundos.'); Verificacao.atualizacoes(); return; }
  navigator.clipboard.writeText(t).then(() => aviso('📋 Código copiado. Agora abra o Supabase e cole.'), () => aviso('❌ O telemóvel não deixou copiar.'));
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-esconder-supabase]')) return;
  try { localStorage.setItem('frota-supabase-visto', Equipa.membros.length); } catch (x) { /* */ }
  Verificacao.atualizacoes();
});
Verificacao.montar(); Verificacao.mudou(); desenhar();
