'use strict';
/* =====================================================================
   Organização do site no telemóvel:
   • barra de baixo com grupos (Clientes e Gastos juntam páginas que já existiam);
   • formulários fechados, que abrem com um botão "Novo…";
   • "Mais" como um menu, em que cada linha abre a sua página;
   • resumo curto do Painel.
   Não guarda nem muda dados.
   ===================================================================== */
const Organizar = {
  CLIENTES: ['orcamentos', 'clientes', 'contactos'],
  computador: matchMedia('(min-width: 1100px)'),
  aba: () => $('.aba.ativa')?.id || 'painel',
  gestor: () => pode('clientes') || pode('precos'),
  grupo() { return this.gestor() && this.CLIENTES.includes(subEscolhido.viagens) ? 'clientes' : 'viagens'; },

  // Que botões se veem, qual está aceso e onde aparece o mês
  atualizar() {
    const aba = this.aba(), gestor = this.gestor(), fin = pode('financeiro'), g = this.grupo();
    $('#abas [data-aba="equipa"]').classList.toggle('fora', fin);
    $('#abas [data-grupo="clientes"]').classList.toggle('fora', !gestor);
    const gastos = [...$$('#abas [data-aba="abastecer"], #abas [data-aba="despesas"]')].some((b) => !b.hidden);
    $('#abas [data-grupo="gastos"]').classList.toggle('fora', !gastos);
    $$('[data-subnav="viagens"] .chip').forEach((c) => c.classList.toggle('fora', gestor && (g === 'clientes') !== this.CLIENTES.includes(c.dataset.sub)));
    $$('.nav-gastos .chip').forEach((c) => { c.classList.toggle('fora', $(`#abas [data-aba="${c.dataset.ir}"]`).hidden); c.classList.toggle('ativo', c.dataset.ir === aba); });
    const aceso = aba === 'viagens' ? (g === 'clientes' ? '[data-grupo="clientes"]' : '[data-aba="viagens"]') : ['abastecer', 'despesas'].includes(aba) ? '[data-grupo="gastos"]'
      : aba === 'equipa' && fin ? '[data-aba="mais"]' : `[data-aba="${aba}"]`;
    $$('#abas button').forEach((b) => b.classList.toggle('aqui', b.matches(aceso)));
    const comMes = (aba === 'painel' && fin && subEscolhido.painel !== 'hoje') || (aba === 'viagens' && subEscolhido.viagens === 'viagens') || ['abastecer', 'despesas'].includes(aba);
    document.body.classList.toggle('sem-mes', !comMes);
    $('#voltarEquipa').hidden = !fin;
    // número de assuntos da equipa, também no botão Mais
    const n = $('#numEquipa');
    [$('#numMais'), $('#numMenuEquipa')].forEach((x) => { x.textContent = n.textContent; x.hidden = !fin || n.hidden; });
    $$('#menuMais [data-pag]').forEach((b) => { const p = $(`#pag-${b.dataset.pag}`), dentro = p.querySelector(':scope > #blocoNotif, :scope > #blocoSeguranca'); b.hidden = p.hidden || !!dentro?.hidden; });
    $$('#menuMais .grupo-menu').forEach((d) => { d.hidden = ![...d.querySelectorAll('button')].some((b) => !b.hidden); });
  },

  /* ----- Mais ----- */
  pagina(nome) {
    $$('#mais .pag').forEach((p) => p.classList.toggle('ativa', p.id === 'pag-' + nome));
    $('#menuMais').hidden = !!nome; $('#voltarMais').hidden = !nome;
    if (nome === 'copias') Copias.ler();
  },
  // Abre tudo o que esconde um elemento (página do Mais ou formulário fechado)
  revelar(el) {
    const p = el?.closest?.('.pag'); if (p) this.pagina(p.id.slice(4));
    const f = el?.closest?.('form.recolhe'); if (f) this.abrir(f, true);
  },

  /* ----- Formulários que abrem com um botão ----- */
  abrir(f, sim) {
    f.classList.toggle('aberto', sim);
    const b = f.previousElementSibling; b.classList.toggle('fechar', sim); b.textContent = sim ? '✕ Fechar' : b.dataset.txt;
    const d = f.querySelector('details.opcional:not(#colarPedido)'); if (d) d.open = sim && !!(f.dataset.editId || (f.id === 'formOrc' && Comercial.orcEdit));
  },
  FORMS: { formViagens: ['➕ Nova viagem', 1], formEnt: ['➕ Marcar entrega', 1], formVerif: ['✅ Verificar a carrinha', 1], formOrc: ['📝 Novo orçamento', 1], formClientes: ['➕ Novo cliente', 1],
    formAbastecer: ['⛽ Registar gasóleo', 1], formDespesas: ['➕ Nova despesa', 1], formCarrinhas: ['➕ Adicionar carrinha'], formOcorrencias: ['⚠️ Reportar problema'], formGuias: ['➕ Pedir guia'],
    formFerias: ['➕ Pedir férias'], formEscalas: ['➕ Marcar turno'], formMensagem: ['✉️ Escrever mensagem'], formPessoas: ['➕ Adicionar pessoa'] },
  montarForms() {
    Object.entries(this.FORMS).forEach(([id, [txt, topo]]) => {
      const f = $('#' + id); if (!f) return;
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'abrir-form', textContent: txt }); b.dataset.txt = txt;
      const h = f.previousElementSibling; if (h?.tagName === 'H2') h.classList.add('fora');
      if (topo) { const casa = f.parentElement, n = casa.querySelector(':scope > .nav-gastos'); n ? n.after(f) : casa.prepend(f); }
      f.before(b); f.classList.add('recolhe');
      b.addEventListener('click', () => { const abre = !f.classList.contains('aberto'); this.abrir(f, abre); if (abre) f.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      // depois de guardar ou cancelar o formulário é limpo: fecha-se
      f.addEventListener('reset', () => this.abrir(f, false));
      // quem manda mostrar o formulário (editar, repetir viagem…) abre-o primeiro
      const ver = f.scrollIntoView; f.scrollIntoView = (o) => { this.revelar(f); ver.call(f, o); };
      const perm = () => { b.hidden = f.hidden; }; new MutationObserver(perm).observe(f, { attributes: true, attributeFilter: ['hidden'] }); perm();
    });
  },

  /* ----- Painel: hoje ----- */
  todosAvisos: false,
  desenharHoje() {
    // avisos: só os 3 mais importantes
    const l = [...$$('#listaAvisos .aviso-item')], b = $('#maisAvisos');
    l.forEach((x, i) => x.classList.toggle('fora', !this.todosAvisos && i > 2));
    $('#contaAvisos').textContent = l.length || '';
    b.hidden = l.length < 4; b.textContent = this.todosAvisos ? 'Ver menos' : `Ver mais ${l.length - 3}`;
    if (!pode('financeiro')) return;
    const guardado = mes, atual = hojeISO().slice(0, 7); let t, sem;
    try { mes = atual; t = resumoPeriodo(); sem = semSalarios(); } finally { mes = guardado; }
    const precisa = t.gastos, feito = precisa > 0 ? Math.min(1, t.receita / precisa) : 0, falta = precisa - t.receita;
    $('#resumoMes').innerHTML = `<span class="rm-topo"><span>Lucro de ${MESES[Number(atual.slice(5)) - 1]}</span><span>Ver contas ›</span></span>
      <strong class="${cls(t.lucro)}">${euro(t.lucro)}</strong>
      <span class="rm-linha"><span>Receita <b>${euro(t.receita)}</b></span><span>Gastos <b>${euro(t.gastos)}</b></span></span>
      <span class="rm-barra"><i style="width:${feito * 100}%"></i></span>
      <small>${sem ? 'Ainda sem os salários deste mês' : falta > 0 ? `Faltam ${euro(falta)} para pagar ${t.salarios ? 'tudo, com os salários' : 'os gastos do mês'}` : `Tudo pago${t.salarios ? ', com os salários' : ''}. A mais: ${euro(-falta)}`}</small>`;
  },
};

document.addEventListener('click', (e) => { const b = e.target.closest('.mais-acoes'); if (b) b.closest('.item').classList.toggle('todas'); });
$('#abas').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.grupo) { // botões que juntam páginas
    e.stopPropagation();
    if (b.dataset.grupo === 'clientes') { $('#abas [data-aba="viagens"]').click(); mostrarSub($('[data-subnav="viagens"]'), pode('precos') ? 'orcamentos' : 'clientes'); }
    else $(`#abas [data-aba="${$('#abas [data-aba="abastecer"]').hidden ? 'despesas' : 'abastecer'}"]`).click();
    window.scrollTo(0, 0);
  } else if (e.isTrusted && b.dataset.aba === 'viagens') mostrarSub($('[data-subnav="viagens"]'), 'viagens');
  else if (e.isTrusted && b.dataset.aba === 'painel') mostrarSub($('[data-subnav="painel"]'), 'hoje');
}, true);
$('#abas').addEventListener('click', (e) => { if (e.target.closest('[data-aba="mais"]')) Organizar.pagina(''); Organizar.atualizar(); });
$('#menuMais').addEventListener('click', (e) => { const b = e.target.closest('[data-pag]'); if (b) { Organizar.pagina(b.dataset.pag); window.scrollTo(0, 0); } });
$('#voltarMais').addEventListener('click', () => { Organizar.pagina(''); window.scrollTo(0, 0); });
$('#voltarEquipa').addEventListener('click', () => $('#abas [data-aba="mais"]').click());
$('#resumoMes').addEventListener('click', () => { mostrarSub($('[data-subnav="painel"]'), 'mes'); window.scrollTo(0, 0); });
$('#maisAvisos').addEventListener('click', () => { Organizar.todosAvisos = !Organizar.todosAvisos; Organizar.desenharHoje(); });
// A altura do topo muda (com ou sem o mês): os separadores colam-se logo por baixo.
const alturaTopo = new ResizeObserver(() => document.documentElement.style.setProperty('--topo', $('.topo').offsetHeight + 'px'));
alturaTopo.observe($('.topo'));
Organizar.montarForms(); Organizar.pagina(''); desenhar();
document.addEventListener('click', (e) => { if (e.isTrusted && e.target.closest('.subnav [data-sub]')) window.scrollTo(0, 0); });

/* Orçamento a meio: fica guardado neste aparelho para não se perder ao ir ao WhatsApp, ao email ou ao site dos clientes
   (no iPhone a app pode recomeçar quando se volta). Apaga-se ao guardar, ao cancelar ou ao fim de 12 horas. */
const RascunhoOrc = {
  pronto: false,
  CH: () => 'frota-rascunho-orc-' + (Nuvem.user?.id || ''),
  ler() { try { const r = JSON.parse(localStorage.getItem(this.CH())); return r && Date.now() - r.em < 12 * 36e5 ? r : null; } catch (e) { return null; } },
  apagar() { try { localStorage.removeItem(this.CH()); } catch (e) { /* */ } },
  guardar() {
    const f = $('#formOrc'); if (!this.pronto || !Nuvem.user) return;
    if (!f.classList.contains('aberto')) { this.apagar(); return; }
    const visivel = $('#viagens').classList.contains('ativa') && f.offsetParent !== null;
    try { localStorage.setItem(this.CH(), JSON.stringify({ em: Date.now(), visivel, campos: Object.fromEntries(new FormData(f)), linhas: Comercial.linhasDoForm(), edit: Comercial.orcEdit, titulo: $('#tituloOrc').textContent, texto: $('#txtPedido').value, colar: $('#colarPedido').open })); } catch (e) { /* sem espaço: segue sem rascunho */ }
  },
  mostrar() { $('#abas [data-grupo="clientes"]').click(); $('#formOrc').scrollIntoView({ block: 'start' }); },
  repor() {
    const f = $('#formOrc'), r = this.ler(), colar = location.hash === '#colar';
    if (colar) history.replaceState(null, '', location.pathname + location.search);
    if (f.hidden) return;
    if (r && !f.classList.contains('aberto')) {
      const e = r.edit && Comercial.cli(r.edit.cid)?.orcamentos?.some((o) => o.id === r.edit.id) ? r.edit : null;
      if (r.edit && !e) this.apagar(); // o orçamento que estava a ser mudado já não existe
      else {
        Comercial.orcEdit = e;
        Object.entries(r.campos).forEach(([k, v]) => { const c = f.elements[k]; if (c instanceof RadioNodeList) [...c].forEach((x) => { x.checked = x.value === v; }); else if (c?.type === 'checkbox') c.checked = true; else if (c) c.value = v; });
        $('#linhasOrc').innerHTML = (r.linhas || []).map((l) => Comercial.linhaHtml(l)).join('');
        $('#tituloOrc').textContent = r.titulo; $('#cancelarOrc').hidden = !e; $('#txtPedido').value = r.texto || '';
        Comercial.previewOrc();
        if (r.visivel || colar) this.mostrar(); else Organizar.abrir(f, true);
        $('#colarPedido').open = !!r.colar;
      }
    }
    if (colar) { this.mostrar(); $('#colarPedido').open = true; aviso('Toque em Colar para usar o pedido que copiou.'); }
  },
  // espera pela entrada na conta, pelo PIN e pelos dados
  vigiar() {
    if (this.pronto || !Nuvem.user || !Equipa.eu || ['bloqueado', 'trancado', 'a-arrancar'].some((c) => document.body.classList.contains(c))) return;
    this.repor(); this.pronto = true; clearInterval(this.relogio);
  },
};
RascunhoOrc.relogio = setInterval(() => RascunhoOrc.vigiar(), 400);
$('#formOrc').addEventListener('input', () => RascunhoOrc.guardar());
$('#formOrc').addEventListener('reset', () => { if (RascunhoOrc.pronto) RascunhoOrc.apagar(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') RascunhoOrc.guardar(); });
window.addEventListener('pagehide', () => RascunhoOrc.guardar());
