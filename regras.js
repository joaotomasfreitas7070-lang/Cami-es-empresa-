'use strict';
/* =====================================================================
   Regras do Estado usadas pela app (salário mínimo, Segurança Social,
   IVA, subsídio de refeição…). Uma verificação automática semanal
   atualiza este ficheiro. Como se mexe:
   - REGRAS_VERIFICADAS: dia da última verificação.
   - REGRAS: uma linha por mudança, da mais antiga para a mais recente.
       id      único, nunca se repete nem se muda (serve para avisar só uma vez)
       desde   primeiro dia em que a regra vale (AAAA-MM-DD)
       valores só quando já está publicado em Diário da República. Campos possíveis:
               salarioMinimo, ssEmpresa, ssTrabalhador, fct, limiteRefeicao, limiteRefeicaoCartao, iva
       titulo, texto, fonte (https)
     Uma regra aprovada mas ainda por publicar leva previsto: true e NÃO leva valores:
     a app avisa, mas não muda contas. Quando for publicada, tira-se essa linha e junta-se outra, com id novo.
   - Depois de mudar: subir VERSAO (app.js) e CACHE (sw.js), os dois com o mesmo número.
   ===================================================================== */
const REGRAS_VERIFICADAS = '2026-12-31';
const REGRAS = [
  { id: 'base-2026', desde: '2026-01-01', base: true, valores: { salarioMinimo: 920, ssEmpresa: 23.75, ssTrabalhador: 11, limiteRefeicao: 6.15, limiteRefeicaoCartao: 10.46, iva: 23 },
    titulo: 'Valores de 2026', texto: 'Salário mínimo 920 €. Segurança Social: 23,75 % da empresa e 11 % da pessoa. Subsídio de refeição sem descontos até 6,15 € por dia em dinheiro ou 10,46 € em cartão. IVA normal 23 %.',
    fonte: 'https://diariodarepublica.pt/dr/detalhe/decreto-lei/139-2025-992879809' },
  { id: 'fct-extinto', desde: '2026-01-01', valores: { fct: 0 },
    titulo: 'FCT deixou de contar: 0 %', texto: 'A app somava 1 % de FCT ao custo de cada pessoa. As empresas já não pagam o FCT desde 2024 e o FGCT está suspenso. Foi corrigido: o custo dos salários ficou um pouco mais baixo.',
    fonte: 'https://www.plmj.com/xms/files/03_Novidades_legislativas/2023/dezembro/FCT_e_FGCT.pdf' },
  { id: 'smn-2027-previsto', desde: '2027-01-01', previsto: true,
    titulo: 'Salário mínimo sobe para 970 €', texto: 'Aprovado pelo Governo a 16 de dezembro e promulgado pelo Presidente a 30 de dezembro. À data de 31 de dezembro não encontrámos a publicação em Diário da República. A app muda sozinha quando for publicado: quem tem ordenado de 920 € passa para 970 € a partir de janeiro.',
    fonte: 'https://eco.sapo.pt/2026/12/30/seguro-promulga-aumento-do-salario-minimo-para-970-euros-em-2027/' },
  { id: 'refeicao-2027-previsto', desde: '2027-01-01', previsto: true,
    titulo: 'Subsídio de refeição: limite deve subir', texto: 'O limite sem descontos deve passar de 6,15 € para 6,45 € por dia em dinheiro e de 10,46 € para 10,97 € em cartão. Falta a portaria.',
    fonte: 'https://www.doutorfinancas.pt/carreira-e-rendimentos/rendimentos/subsidio-de-refeicao-limite-isento-de-irs-volta-a-subir-em-2027/' },
  { id: 'iva-combustiveis-2027', desde: '2027-01-01',
    titulo: 'IVA dos combustíveis: muda quem o entrega', texto: 'A Lei n.º 65/2026 muda o IVA na venda de gasóleo e gasolina: em certas vendas, passa a ser quem compra a entregar o IVA ao Estado (autoliquidação). Não conseguimos confirmar se abrange quem abastece no posto ou com cartão de frota. A taxa normal de IVA não mudou e a app não mudou contas. O que fazer: antes de lançar as faturas de gasóleo de janeiro, pergunte ao contabilista se isto se aplica à empresa.',
    fonte: 'https://opencapital.pt/conhecimento/o-que-muda-empresas-1-janeiro-2027/' },
];

const Regras = {
  mesDe: (iso) => String(iso).slice(0, 7),
  // Regras com valores que já contam no mês pedido (AAAA-MM), por ordem de data.
  ate(m) { return REGRAS.filter((r) => r.valores && this.mesDe(r.desde) <= m).sort((a, b) => a.desde.localeCompare(b.desde)); },
  valores(m = hojeISO().slice(0, 7)) { return Object.assign({}, ...this.ate(m).map((r) => r.valores)); },
  // Taxas de um mês: o que foi mudado à mão vale, até sair uma regra mais recente do Estado.
  juntar(base, guardado, m) {
    const out = { ...base, ...guardado }, em = guardado?.mudadoEm || {};
    this.ate(m).forEach((r) => Object.entries(r.valores).forEach(([k, v]) => { if (!em[k] || em[k] < r.desde) out[k] = v; }));
    return out;
  },
  // Quem estava no salário mínimo antigo passa para o novo, a partir do mês em que ele entra em vigor.
  ordenado(f, m) {
    let v = N(f?.ordenadoBase), antes = null;
    this.ate(m).filter((r) => r.valores.salarioMinimo).forEach((r) => {
      if (antes != null && v === antes && (f.baseEm || '') < r.desde) v = r.valores.salarioMinimo;
      antes = r.valores.salarioMinimo;
    });
    return v;
  },
  // O IVA fica nos parâmetros da empresa: muda uma vez por regra, no dia em que entra em vigor.
  aplicarIva() {
    if (typeof Equipa === 'undefined' || !Equipa.eu || !pode('financeiro') || !pode('precos')) return;
    const r = REGRAS.filter((x) => x.valores?.iva && x.desde <= hojeISO()).sort((a, b) => a.desde.localeCompare(b.desde)).at(-1), p = P();
    if (!r || r.base || p.regraIva === r.id) return;
    p.iva = r.valores.iva; p.regraIva = r.id; guardar();
  },

  /* ----- Aviso ao abrir ----- */
  CH: () => 'frota-regras-' + (Nuvem.user?.id || ''),
  vistas() { try { return JSON.parse(localStorage.getItem(this.CH())) || []; } catch (e) { return []; } },
  porVer() { const v = this.vistas(); return REGRAS.filter((r) => !r.base && !v.includes(r.id)); },
  atrasada() { return (new Date(hojeISO()) - new Date(REGRAS_VERIFICADAS)) / 864e5 > 21; },
  html(r) {
    const vale = r.desde <= hojeISO(), et = r.previsto ? ['medio', 'por publicar'] : vale ? ['ok', 'em vigor'] : ['medio', 'a partir de ' + dataPT(r.desde)];
    return `<div class="regra"><b>${esc(r.titulo)}</b> <span class="badge ${et[0]}">${et[1]}</span><p>${esc(r.texto)}</p><a href="${esc(r.fonte)}" target="_blank" rel="noopener">Ver a fonte</a></div>`;
  },
  avisar() {
    if (!Nuvem.user || typeof Equipa === 'undefined' || !Equipa.eu || !(pode('salarios') || pode('financeiro'))) return;
    if (['bloqueado', 'trancado', 'a-arrancar'].some((c) => document.body.classList.contains(c)) || !$('#caixaRegras').hidden) return;
    this.aplicarIva();
    const novas = this.porVer(); if (!novas.length) return;
    $('#regrasNovas').innerHTML = novas.map((r) => this.html(r)).join(''); $('#caixaRegras').hidden = false; $('#regrasNovas').scrollTop = 0;
  },
  fechar() {
    try { localStorage.setItem(this.CH(), JSON.stringify([...new Set([...this.vistas(), ...REGRAS.map((r) => r.id)])])); } catch (e) { /* */ }
    $('#caixaRegras').hidden = true;
  },
  desenhar() {
    $('#listaRegras').innerHTML = `<p class="ajuda">Última verificação: ${dataPT(REGRAS_VERIFICADAS)}.</p>`
      + (this.atrasada() ? '<p class="aviso-peso">⚠️ A verificação automática está atrasada. Confirme os valores com o contabilista.</p>' : '')
      + [...REGRAS].reverse().map((r) => `<div class="item"><div class="info">${this.html(r)}</div></div>`).join('');
  },
};
$('#regrasFechar').addEventListener('click', () => Regras.fechar());
setInterval(() => Regras.avisar(), 1500);
