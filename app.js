'use strict';

/* ================= Dados ================= */
const CHAVE = 'gestao-frota-v1';

const PARAMETROS_BASE = {
  precoObjetivo: 0.70, reserva: 0.08, consumo: 8, precoGasoleo: 1.91,
  // Preços por tempo: já não se escolhem, ficam para as viagens antigas à hora
  precoHoraRegular: 65, precoHoraPontual: 70, minHoras: 2, precoMeioDia: 260, precoDia: 480,
  kmIncluidos: 30, precoKmExtra: 1.5, objetivoHora: 60,
  // Custo por km (300 km carregados × 22 dias) e orçamentos
  kmMes: 6600, horasMes: 120, kmHora: 20, iva: 23, validadeOrc: 30,
  condOrc: 'Preços com carrinha e motorista incluídos.\nO peso e as medidas da carga têm de ser confirmados antes da recolha.',
  empTelefone: '913 968 566', empEmail: 'transportesfreitaslda@gmail.com', empMorada: 'Amarante', empNif: '', empAlvara: '',
};
// Condições de origem antes de o pagamento a 50% passar a ser escolhido em cada orçamento.
const COND_METADES = 'Preços com carrinha e motorista incluídos.\nO peso e as medidas da carga têm de ser confirmados antes da recolha.\nPagamento de 50% na recolha e 50% na entrega.';
// Condições que o site trazia para o camião: são trocadas sozinhas se nunca foram mudadas à mão.
const COND_CAMIAO = 'Preços com camião, grua e motorista/operador incluídos.\nO tempo conta desde a saída da base até ao fim da descarga.\nAté 30 km de Amarante não são cobrados quilómetros.\nServiço pontual com mínimo de 2 horas.\nO cliente garante um acesso seguro para o camião e espaço para abrir a grua.\nPagamento a 30 dias, por fatura.';
const FIXOS_BASE = [
  // Seguros: valores provisórios até chegarem as cotações
  ['Seguro da carrinha', 150], ['Seguro de mercadorias (CMR)', 100], ['Seguro de responsabilidade civil', 50],
  ['Seguro de acidentes de trabalho', 50], ['Contabilista', 60], ['IUC e inspeção (provisão)', 15],
  ['Claude Pro', 22], ['Outros fixos', 40],
];
// Valores a aplicar com o botão "Usar valores das carrinhas" (a reserva é uma estimativa).
const VALORES_CARRINHA = { precoObjetivo: 0.70, consumo: 8, reserva: 0.08, precoGasoleo: 1.91, kmMes: 6600 };
// Troca, uma só vez, os parâmetros do camião pelos das carrinhas. A marca "veiculo" fica guardada na empresa,
// por isso o que for mudado à mão depois não volta a ser substituído.
function passarParaCarrinhas() {
  const p = dados.parametros;
  if (p.veiculo === 'carrinha' || !pode('financeiro') || !pode('precos')) return false;
  Object.assign(p, VALORES_CARRINHA, { veiculo: 'carrinha' });
  if (/cami[aã]o|grua/i.test(p.condOrc || '')) p.condOrc = PARAMETROS_BASE.condOrc;
  dados.custosFixos.forEach((f) => { if (/seguro d[oe] cami[aã]o/i.test(f.nome)) f.nome = 'Seguro da carrinha'; });
  return true;
}
// Os valores do camião (35 L/100 km) ainda estão guardados?
const parametrosDeCamiao = () => N(P().consumo) >= 20;
// Peso em kg. Os registos do tempo do camião tinham o peso em toneladas (campo "peso").
const pesoDe = (o) => N(o?.pesoKg) || Math.round(N(o?.peso) * 1000);
const cargaUtilDe = (c) => N(c?.cargaUtilKg) || Math.round(N(c?.cargaUtil) * 1000);
const LIMITE_ALVARA = 2500; // kg de peso bruto: a partir daqui é preciso alvará do IMT
const CATEGORIAS_RESERVA = ['Manutenção / revisão', 'Pneus', 'Avaria / reparação', 'Manutenção'];

const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// semPadroes = true na empresa (os custos fixos vêm da internet, não se inventam).
function normalizar(d, semPadroes = false) {
  d = d && typeof d === 'object' ? d : {};
  const out = {
    carrinhas: d.carrinhas || [], viagens: d.viagens || [], abastecimentos: d.abastecimentos || [],
    despesas: d.despesas || [], ferias: d.ferias || [], ocorrencias: d.ocorrencias || [],
    salarios: d.salarios || [], processamentos: d.processamentos || [], clientes: d.clientes || [], escalas: d.escalas || [], guias: d.guias || [], mensagens: d.mensagens || [], ponto: d.ponto || [],
    comercial: d.comercial || [], verificacoes: d.verificacoes || [],
    custosFixos: d.custosFixos || (semPadroes ? [] : FIXOS_BASE.map(([nome, valor]) => ({ id: novoId(), nome, valor, periodo: 'Mensal' }))),
    parametros: { ...PARAMETROS_BASE, ...(d.parametros || {}), ...([COND_CAMIAO, COND_METADES].includes(d.parametros?.condOrc) ? { condOrc: PARAMETROS_BASE.condOrc } : {}) },
    ultimaCopia: d.ultimaCopia || null,
    alterado: d.alterado || null,
  };
  // Versão anterior: as "receitas" passam a ser viagens.
  (d.receitas || []).forEach((r) => out.viagens.push({
    id: r.id, data: r.data, carrinhaId: r.carrinhaId || '', cliente: r.cliente || '', origem: '', destino: '',
    kmCarregado: 0, kmVazio: 0, receita: r.valor || 0, portagens: 0, alimentacao: 0, outros: 0,
    fatura: '', estado: 'Pago', notas: r.descricao || '',
  }));
  return out;
}

function carregar() {
  try { return normalizar(JSON.parse(localStorage.getItem(CHAVE))); } catch (e) { return normalizar(null); }
}
let dados = carregar();
// Onde os dados ficam guardados neste dispositivo: CHAVE (só este dispositivo / conta pessoal)
// ou uma chave própria da empresa quando se entra numa empresa.
let CHAVE_ATUAL = CHAVE;
const emEquipa = () => typeof Equipa !== 'undefined' && Equipa.ativa();
// Permissões da pessoa (sem empresa, pode tudo).
const pode = (p) => (typeof Equipa === 'undefined' ? true : Equipa.pode(p));
const podeEditar = (tipo, r) => (typeof Equipa === 'undefined' ? true : Equipa.podeEditar(tipo, r));

// marcar = true quando o utilizador alterou algo (para enviar para a internet).
function guardar(marcar = true) {
  if (marcar && !emEquipa()) { dados.alterado = new Date().toISOString(); Sync.set({ pendente: true }); }
  try { localStorage.setItem(CHAVE_ATUAL, JSON.stringify(dados)); } catch (e) { aviso('⚠️ Não foi possível guardar neste navegador.'); }
  if (marcar) {
    if (emEquipa()) Equipa.agendar();
    else if (typeof Nuvem !== 'undefined') Nuvem.agendar();
  }
}

// Estado da sincronização (fica fora dos dados).
const Sync = {
  CH: 'gestao-frota-sync',
  get() { try { return JSON.parse(localStorage.getItem(this.CH)) || {}; } catch (e) { return {}; } },
  set(o) { try { localStorage.setItem(this.CH, JSON.stringify({ ...this.get(), ...o })); } catch (e) { /* */ } },
};
guardar(false);
// Pede ao navegador para não apagar estes dados automaticamente.
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* sem suporte */ }

/* ================= Utilitários ================= */
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const euroFmt = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });
const euro = (v) => euroFmt.format(v || 0);
const num = (v, c = 0) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: c, maximumFractionDigits: c }).format(v || 0);
const pct = (v) => (v == null ? '—' : num(v * 100, 0) + ' %');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hojeISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const dataPT = (d) => (d ? d.split('-').reverse().join('/') : '');
const N = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function nomeCarrinha(id) {
  if (!id) return '';
  const c = dados.carrinhas.find((x) => x.id === id);
  return c ? c.matricula + (c.modelo ? ' · ' + c.modelo : '') : '(apagada)';
}

let tAviso;
function aviso(texto) {
  const el = $('#aviso');
  el.textContent = texto; el.hidden = false;
  clearTimeout(tAviso); tAviso = setTimeout(() => (el.hidden = true), 2400);
}

/* ================= Período ================= */
let mes = hojeISO().slice(0, 7); // '' = tudo
const noPeriodo = (data) => !mes || (data || '').startsWith(mes);

function mesesNoPeriodo() {
  if (mes) return 1;
  const s = new Set();
  [...dados.viagens, ...dados.abastecimentos, ...dados.despesas].forEach((x) => x.data && s.add(x.data.slice(0, 7)));
  return s.size;
}

/* ================= Cálculos ================= */
const P = () => dados.parametros;

const DIVISOR = { Mensal: 1, Trimestral: 3, Semestral: 6, Anual: 12 };
const fixosMes = () => dados.custosFixos.reduce((s, f) => s + N(f.valor) / (DIVISOR[f.periodo] || 1), 0);

// Abastecimentos ordenados por km, com a distância desde o anterior da mesma carrinha.
function abastecimentosComDistancia() {
  const grupos = {};
  dados.abastecimentos.forEach((a) => (grupos[a.carrinhaId] ||= []).push(a));
  const out = [];
  Object.values(grupos).forEach((lista) => {
    lista.sort((a, b) => a.km - b.km || a.data.localeCompare(b.data));
    lista.forEach((a, i) => {
      const dist = i > 0 ? a.km - lista[i - 1].km : 0;
      out.push({ ...a, dist: dist > 0 ? dist : 0, temAnterior: dist > 0 });
    });
  });
  return out;
}

// Custo de gasóleo por km: média real (abastecimentos) da carrinha → da frota → parâmetros.
function gasoleoPorKm(carrinhaId) {
  const abast = abastecimentosComDistancia().filter((a) => a.temAnterior);
  const calc = (lista) => {
    const km = lista.reduce((s, a) => s + a.dist, 0);
    return km > 0 ? lista.reduce((s, a) => s + a.valor, 0) / km : null;
  };
  return (carrinhaId ? calc(abast.filter((a) => a.carrinhaId === carrinhaId)) : null)
    ?? calc(abast)
    ?? (N(P().consumo) / 100) * N(P().precoGasoleo);
}

// Estados de pagamento: Pendente → Pago 50% → Pago.
const ESTADOS = ['Pendente', 'Pago 50%', 'Pago'];
const ESTADO_UI = { Pendente: ['mau', '⏳ Por cobrar'], 'Pago 50%': ['medio', '◐ Pago 50%'], Pago: ['ok', '✓ Pago'] };
function porCobrarViagem(v) {
  if (v.estado === 'Pago') return 0;
  return v.estado === 'Pago 50%' ? N(v.receita) / 2 : N(v.receita);
}
// Dias de atraso no pagamento (depois do prazo do cliente; 30 dias se não tiver ficha)
function diasAtraso(v) {
  if (!v?.data || porCobrarViagem(v) <= 0) return 0;
  const ficha = typeof Clientes !== 'undefined' ? Clientes.fichaPorNome(v.cliente || '') : null;
  const prazo = ficha?.prazo != null && ficha.prazo !== '' ? N(ficha.prazo) : 30;
  const dias = Math.round((new Date(hojeISO() + 'T00:00:00') - new Date(v.data + 'T00:00:00')) / 864e5) - prazo;
  return dias > 0 ? dias : 0;
}
// Quem deve dinheiro: por cliente, com o total e o maior atraso
function dividasPorCliente() {
  const m = new Map();
  dados.viagens.forEach((v) => {
    const valor = porCobrarViagem(v);
    if (valor <= 0) return;
    const nome = (v.cliente || '').trim() || 'Sem cliente';
    const k = nome.toLowerCase();
    const r = m.get(k) || { nome, total: 0, atraso: 0, emAtraso: 0, n: 0 };
    r.total += valor; r.n++;
    const a = diasAtraso(v);
    if (a > 0) { r.emAtraso += valor; r.atraso = Math.max(r.atraso, a); }
    m.set(k, r);
  });
  return [...m.values()].sort((a, b) => b.emAtraso - a.emAtraso || b.total - a.total);
}
const FiltroV = { txt: '', estado: 'todas', carrinha: '' };

// Mensagem pronta a lembrar o cliente das faturas por pagar
function mensagemCobranca(nome) {
  const k = (nome || '').trim().toLowerCase();
  const vs = dados.viagens.filter((v) => (v.cliente || '').trim().toLowerCase() === k && porCobrarViagem(v) > 0).sort((a, b) => a.data.localeCompare(b.data));
  const total = vs.reduce((s, v) => s + porCobrarViagem(v), 0);
  const emp = (typeof Equipa !== 'undefined' && Equipa.empresa?.nome) || 'Transportes Freitas';
  const linhas = vs.map((v) => {
    const a = diasAtraso(v);
    return `• ${v.fatura ? 'Fatura ' + v.fatura : 'Transporte'} de ${dataPT(v.data)} (${v.origem || '?'} → ${v.destino || '?'}): ${euro(porCobrarViagem(v))}`
      + (v.estado === 'Pago 50%' ? ' (falta metade)' : '') + (a ? ` · venceu há ${a} dia${a > 1 ? 's' : ''}` : '');
  });
  return {
    assunto: `${emp} · ${vs.length > 1 ? 'faturas' : 'fatura'} por liquidar`,
    texto: `Bom dia,\n\nVimos lembrar que ${vs.length > 1 ? 'estão' : 'está'} por liquidar:\n${linhas.join('\n')}\n\nTotal: ${euro(total)}\n\n`
      + `Se já fez o pagamento, ignore esta mensagem e, se puder, envie-nos o comprovativo.\n\nObrigado,\n${emp}`,
    n: vs.length,
  };
}
function telefoneWhatsApp(t) {
  let n = String(t || '').replace(/[^0-9+]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (/^[29]\d{8}$/.test(n)) n = '351' + n; // número português sem indicativo
  return n.length >= 9 ? n : '';
}
async function lembrarCliente(nome, via) {
  const m = mensagemCobranca(nome);
  if (!m.n) { aviso('Este cliente não tem nada por pagar.'); return; }
  const ficha = typeof Clientes !== 'undefined' ? Clientes.fichaPorNome(nome) : null;
  const tel = telefoneWhatsApp(ficha?.telefone), email = (ficha?.email || '').trim();
  if (!via) via = tel ? 'whatsapp' : email ? 'email' : 'partilhar';
  if (via === 'whatsapp' && tel) { // janela nova: o site fica aberto por trás
    const url = `https://wa.me/${tel}?text=${encodeURIComponent(m.texto)}`;
    if (!window.open(url, '_blank')) location.href = url;
    return;
  }
  if (via === 'email' && email) { location.href = `mailto:${email}?subject=${encodeURIComponent(m.assunto)}&body=${encodeURIComponent(m.texto)}`; return; }
  if (navigator.share) { try { await navigator.share({ title: m.assunto, text: m.texto }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(m.texto); aviso('📋 Mensagem copiada — cole no WhatsApp ou no email'); }
  catch (e) { prompt('Copie a mensagem:', m.texto); }
}
// Botões para lembrar um cliente (WhatsApp / email conforme a ficha)
function botoesLembrar(nome) {
  const ficha = typeof Clientes !== 'undefined' ? Clientes.fichaPorNome(nome) : null;
  const n = esc(nome), b = [];
  if (telefoneWhatsApp(ficha?.telefone)) b.push(`<button type="button" class="mini" data-lembrar="${n}" data-via="whatsapp">💬 WhatsApp</button>`);
  if ((ficha?.email || '').trim()) b.push(`<button type="button" class="mini" data-lembrar="${n}" data-via="email">✉️ Email</button>`);
  if (!b.length) b.push(`<button type="button" class="mini" data-lembrar="${n}" data-via="partilhar">📤 Enviar lembrete</button>`);
  return `<div class="lembrar-botoes">${b.join('')}</div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-lembrar]');
  if (b) { e.preventDefault(); e.stopPropagation(); lembrarCliente(b.dataset.lembrar, b.dataset.via); }
}, true);

/* Serviços cobrados por tempo: à hora, meio-dia ou dia completo. */
const TIPOS_TEMPO = ['hora', 'meio', 'dia'];
const porTempo = (v) => TIPOS_TEMPO.includes(v.tipoPreco);
const horasDe = (v) => N(v.horas) || (v.tipoPreco === 'meio' ? 4 : v.tipoPreco === 'dia' ? 8 : 0);

// Preços a usar: o que está escrito na viagem; senão, o da ficha do cliente ou da tabela (Parâmetros).
function precosTempo(v) {
  const p = P();
  const ficha = typeof Clientes !== 'undefined' && v.cliente ? Clientes.fichaPorNome(v.cliente) : null;
  const tabelaHora = v.servico === 'pontual' ? N(p.precoHoraPontual) : N(ficha?.precoHora) || N(p.precoHoraRegular);
  return {
    hora: N(v.precoHora) || tabelaHora, tabelaHora,
    bloco: N(v.precoBloco) || (v.tipoPreco === 'dia' ? N(p.precoDia) : N(p.precoMeioDia)),
    tabelaBloco: v.tipoPreco === 'dia' ? N(p.precoDia) : N(p.precoMeioDia),
    kmExtra: N(v.precoKmExtra) || N(p.precoKmExtra),
    // o mínimo de horas só se aplica ao serviço pontual
    horas: v.servico === 'pontual' && N(v.horas) > 0 ? Math.max(N(v.horas), N(p.minHoras)) : N(v.horas),
  };
}
function receitaTempo(v) {
  const t = precosTempo(v);
  const base = v.tipoPreco === 'hora' ? t.horas * t.hora : t.bloco;
  return base > 0 ? Math.round((base + N(v.kmExtra) * t.kmExtra) * 100) / 100 : 0;
}
// Preço médio num grupo de viagens: €/hora se houver serviços por tempo, senão €/km.
const precoMedioTxt = (o) => (o.h > 0 ? `${euro(o.rh / o.h)}/h` : o.kp > 0 ? `${euro(o.rk / o.kp)}/km` : '—');
const precoMedioOk = (o) => (o.h > 0 ? o.rh / o.h >= N(P().objetivoHora) - 1e-9 : o.rk / o.kp >= N(P().precoObjetivo) - 1e-9);
function somarPreco(o, v) {
  if (porTempo(v)) { const h = horasDe(v); if (h > 0) { o.h += h; o.rh += N(v.receita); o.kh = (o.kh || 0) + N(v.kmCarregado) + N(v.kmVazio); } }
  else if (N(v.kmCarregado) > 0) { o.kp += N(v.kmCarregado); o.rk += N(v.receita); }
}

function calcViagem(v) {
  const kmTotal = N(v.kmCarregado) + N(v.kmVazio);
  const gasoleo = kmTotal * gasoleoPorKm(v.carrinhaId);
  const diretos = N(v.portagens) + N(v.alimentacao) + N(v.outros);
  const gastos = gasoleo + diretos;
  const lucro = N(v.receita) - gastos;
  const kc = N(v.kmCarregado);
  const tempo = porTempo(v), horas = horasDe(v);
  const precoKm = !tempo && kc > 0 ? N(v.receita) / kc : null;
  const precoHora = tempo && horas > 0 ? N(v.receita) / horas : null;
  let aval = null;
  if (lucro < 0) aval = { txt: 'PREJUÍZO', cls: 'mau' };
  else if (precoHora != null && N(v.receita) > 0) aval = precoHora >= N(P().objetivoHora) - 1e-9 ? { txt: 'OK', cls: 'ok' } : { txt: 'Abaixo do objetivo', cls: 'medio' };
  else if (precoKm != null) aval = precoKm >= N(P().precoObjetivo) - 1e-9 ? { txt: 'OK', cls: 'ok' } : { txt: 'Abaixo do objetivo', cls: 'medio' };
  else if (N(v.receita) > 0) aval = { txt: 'OK', cls: 'ok' };
  return {
    kmTotal, gasoleo, diretos, gastos, lucro, precoKm, precoHora, horas, aval,
    minimoKm: !tempo && kc > 0 ? gastos / kc : null,
    minimoHora: tempo && horas > 0 ? gastos / horas : null,
    margem: N(v.receita) > 0 ? lucro / N(v.receita) : null,
  };
}

function resumoPeriodo(carrinhaId /* undefined = todas */) {
  const daCarrinha = (x) => carrinhaId === undefined || x.carrinhaId === carrinhaId;
  const viagens = dados.viagens.filter((v) => noPeriodo(v.data) && daCarrinha(v));
  const abast = abastecimentosComDistancia().filter((a) => noPeriodo(a.data) && daCarrinha(a));
  const desp = dados.despesas.filter((d) => noPeriodo(d.data) && daCarrinha(d));

  const r = { viagens: viagens.length, receita: 0, portagens: 0, alimentacao: 0, outros: 0, gasoleoEst: 0,
    kmCarregado: 0, kmVazio: 0, porCobrar: 0, lucroViagens: 0, h: 0, rh: 0, kp: 0, rk: 0 };
  viagens.forEach((v) => {
    const c = calcViagem(v);
    r.receita += N(v.receita); r.portagens += N(v.portagens); r.alimentacao += N(v.alimentacao); r.outros += N(v.outros);
    r.gasoleoEst += c.gasoleo; r.kmCarregado += N(v.kmCarregado); r.kmVazio += N(v.kmVazio); r.lucroViagens += c.lucro;
    somarPreco(r, v);
    r.porCobrar += porCobrarViagem(v);
  });
  r.km = r.kmCarregado + r.kmVazio;
  r.pctVazio = r.km > 0 ? r.kmVazio / r.km : null;
  r.precoKm = r.kp > 0 ? r.rk / r.kp : null;
  r.precoHora = r.h > 0 ? r.rh / r.h : null;

  // Gasóleo: o que foi pago nos abastecimentos; se não houver, a estimativa das viagens.
  r.gasoleoReal = abast.reduce((s, a) => s + a.valor, 0);
  r.gasoleoEstimado = abast.length === 0;
  r.gasoleo = r.gasoleoEstimado ? r.gasoleoEst : r.gasoleoReal;
  const kmMedia = abast.reduce((s, a) => s + a.dist, 0);
  const litrosMedia = abast.filter((a) => a.temAnterior).reduce((s, a) => s + a.litros, 0);
  r.media = kmMedia > 0 && litrosMedia > 0 ? (litrosMedia / kmMedia) * 100 : null;

  r.manutencaoPaga = desp.filter((d) => CATEGORIAS_RESERVA.includes(d.categoria)).reduce((s, d) => s + d.valor, 0);
  r.outrasDespesas = desp.filter((d) => !CATEGORIAS_RESERVA.includes(d.categoria)).reduce((s, d) => s + d.valor, 0);
  r.porCategoria = {};
  desp.filter((d) => !CATEGORIAS_RESERVA.includes(d.categoria))
    .forEach((d) => (r.porCategoria[d.categoria] = (r.porCategoria[d.categoria] || 0) + d.valor));

  const meses = carrinhaId === undefined ? mesesNoPeriodo() : 0;
  r.meses = meses;
  r.fixos = fixosMes() * meses;
  r.reserva = r.km * N(P().reserva);
  r.gastosViagens = r.portagens + r.alimentacao + r.outros + r.gasoleo;
  r.salarios = carrinhaId === undefined && typeof Salarios !== 'undefined' ? Salarios.custoPeriodo() : 0;
  r.gastos = r.gastosViagens + r.outrasDespesas + r.fixos + r.reserva + r.salarios;
  r.lucro = r.receita - r.gastos;
  return r;
}

function saldoReserva() {
  const km = dados.viagens.reduce((s, v) => s + N(v.kmCarregado) + N(v.kmVazio), 0);
  const pago = dados.despesas.filter((d) => CATEGORIAS_RESERVA.includes(d.categoria)).reduce((s, d) => s + d.valor, 0);
  return km * N(P().reserva) - pago;
}

// Semana do mês (segunda a domingo), como no Excel.
function semanaDoMes(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const offset = (new Date(a, m - 1, 1).getDay() + 6) % 7;
  return Math.floor((d - 1 + offset) / 7) + 1;
}

/* ================= Desenhar ================= */
const cls = (v) => (v >= 0 ? 'positivo' : 'negativo');

function preencherSelects() {
  $$('.selCarrinha').forEach((sel) => {
    const atual = sel.value;
    let html = '';
    if (sel.classList.contains('comGeral')) html = '<option value="">Geral (empresa)</option>';
    else if (sel.classList.contains('semCarrinha')) html = '<option value="">—</option>';
    else if (!dados.carrinhas.length) html = '<option value="">Adicione uma carrinha em ⚙️ Mais</option>';
    html += dados.carrinhas.map((c) => `<option value="${c.id}">${esc(nomeCarrinha(c.id))}</option>`).join('');
    sel.innerHTML = html;
    if ([...sel.options].some((o) => o.value === atual) && atual) sel.value = atual;
    else if (dados.carrinhas.length && !sel.classList.contains('comGeral')) sel.value = dados.carrinhas[0].id;
  });
  const unicos = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  $('#sugClientes').innerHTML = unicos(dados.viagens.map((v) => v.cliente)).map((c) => `<option value="${esc(c)}">`).join('');
  $('#sugLocais').innerHTML = unicos(dados.viagens.flatMap((v) => [v.origem, v.destino])).map((c) => `<option value="${esc(c)}">`).join('');
}

function linhaR(rotulo, valor, extra = '') {
  return `<div class="r ${extra}"><span>${rotulo}</span><b>${valor}</b></div>`;
}

// Km atual de uma carrinha (último registo do conta-quilómetros).
function kmAtual(id) {
  const kms = dados.abastecimentos.filter((a) => a.carrinhaId === id).map((a) => N(a.km));
  return kms.length ? Math.max(...kms) : null;
}

// Resumo técnico da carrinha
const fichaCarrinha = (c) => [N(c.pesoBruto) ? `peso bruto ${num(c.pesoBruto)} kg` : '', cargaUtilDe(c) ? `leva até ${num(cargaUtilDe(c))} kg` : ''].filter(Boolean).join(' · ');

// Estado dos documentos e da revisão de uma carrinha.
const DOCS = [['seguro', 'Seguro'], ['inspecao', 'Inspeção'], ['iuc', 'IUC']];
function estadoDocs(c) {
  const out = [];
  const hoje = new Date(hojeISO());
  DOCS.forEach(([campo, nome]) => {
    if (!c[campo]) return;
    const dias = Math.round((new Date(c[campo]) - hoje) / 864e5);
    if (dias < 0) out.push({ cls: 'mau', txt: `${nome} expirou há ${-dias} dia${dias === -1 ? '' : 's'}`, alerta: true });
    else if (dias <= 30) out.push({ cls: 'medio', txt: `${nome} termina em ${dias} dia${dias === 1 ? '' : 's'} (${dataPT(c[campo])})`, alerta: true });
    else out.push({ cls: 'ok', txt: `${nome} até ${dataPT(c[campo])}` });
  });
  if (c.revisaoKm) {
    const km = kmAtual(c.id);
    if (km == null) out.push({ cls: 'neutro', txt: `Revisão aos ${num(c.revisaoKm)} km` });
    else {
      const falta = c.revisaoKm - km;
      if (falta <= 0) out.push({ cls: 'mau', txt: `Revisão em atraso (${num(-falta)} km)`, alerta: true });
      else if (falta <= 1500) out.push({ cls: 'medio', txt: `Revisão daqui a ${num(falta)} km`, alerta: true });
      else out.push({ cls: 'ok', txt: `Revisão daqui a ${num(falta)} km` });
    }
  }
  if (N(c.pesoBruto) >= LIMITE_ALVARA) out.push({ cls: 'mau', txt: `Precisa de alvará: ${num(c.pesoBruto)} kg de peso bruto`, alerta: true });
  return out;
}

function desenharAvisos() {
  const avisos = [];
  if (pode('carrinhas_gerir') || pode('ocorrencias_gerir')) {
    dados.carrinhas.forEach((c) => estadoDocs(c).filter((d) => d.alerta)
      .forEach((d) => avisos.push({ ...d, matricula: c.matricula })));
  }
  if (pode('precos')) {
    const atrasados = dados.viagens.filter((v) => diasAtraso(v) > 0);
    if (atrasados.length) {
      const total = atrasados.reduce((s, v) => s + porCobrarViagem(v), 0);
      const quem = dividasPorCliente().filter((d) => d.emAtraso > 0);
      avisos.push({ cls: 'mau', icone: '💶', txt: `${euro(total)} em atraso: ${atrasados.length} viage${atrasados.length > 1 ? 'ns' : 'm'} por cobrar fora do prazo`,
        sub: quem.slice(0, 3).map((d) => `${d.nome} ${euro(d.emAtraso)}`).join(' · ') + ' · toque para ver', ir: 'viagens', foco: 'listaViagens', filtroV: 'cobrar' });
    }
  }
  if (typeof Equipa !== 'undefined') avisos.push(...Equipa.avisos());
  if (typeof Comercial !== 'undefined') avisos.push(...Comercial.avisos());
  if (typeof Verificacao !== 'undefined') avisos.push(...Verificacao.avisos());
  if (parametrosDeCamiao() && pode('financeiro')) avisos.push({ cls: 'medio', icone: '🚐', txt: 'As contas ainda usam o consumo do camião', sub: 'Toque aqui e carregue em "Usar valores das carrinhas"', ir: 'mais', foco: 'btnValoresCarrinha' });
  const peso = { mau: 0, medio: 1, ok: 2 };
  avisos.sort((a, b) => (peso[a.cls] ?? 1) - (peso[b.cls] ?? 1));
  $('#blocoAvisos').hidden = !avisos.length;
  $('#listaAvisos').innerHTML = avisos.map((a) => `<div class="aviso-item ${a.cls}"${a.ir ? ` data-ir="${a.ir}" data-foco="${a.foco || ''}"${a.filtroV ? ` data-filtro-v="${a.filtroV}"` : ''} role="button"` : ''}>${a.icone || (a.cls === 'mau' ? '⛔' : '⚠️')}
    <div><b>${esc(a.txt)}</b><small>${esc(a.sub ?? a.matricula)}</small></div></div>`).join('');
}

function desenharPainel() {
  desenharAvisos();
  const t = resumoPeriodo();
  $('#totReceita').textContent = euro(t.receita);
  $('#totGastos').textContent = euro(t.gastos);
  $('#totLucro').textContent = euro(t.lucro);
  $('#totLucro').className = cls(t.lucro);
  $('#totKm').textContent = `${num(t.km)} (${pct(t.pctVazio)})`;
  $('#totMedia').textContent = t.media == null ? '—' : num(t.media, 1) + ' L';
  const semPreco = t.precoHora == null && t.precoKm == null;
  $('#rotPreco').textContent = t.precoHora != null && t.precoKm == null ? '€ / hora' : '€ / km carregado';
  $('#totPrecoKm').textContent = semPreco ? '—' : euro(t.precoKm ?? t.precoHora);
  $('#totPrecoKm').className = semPreco ? '' : precoMedioOk(t.kp > 0 ? { ...t, h: 0 } : t) ? 'positivo' : 'negativo';

  if (mes) { const [a, m] = mes.split('-'); $('#tituloPeriodo').textContent = `de ${MESES[Number(m) - 1]} ${a}`; }
  else $('#tituloPeriodo').textContent = `(tudo · ${t.meses} ${t.meses === 1 ? 'mês' : 'meses'})`;

  desenharMetaMes(t);
  const reserva = saldoReserva();
  $('#resultado').innerHTML = [
    linhaR(`Receita das viagens (${t.viagens})`, euro(t.receita)),
    linhaR(`− Gasóleo${t.gasoleoEstimado ? ' <small>(estimado)</small>' : ''}`, euro(t.gasoleo)),
    linhaR('− Portagens', euro(t.portagens)),
    linhaR('− Comida / estadia', euro(t.alimentacao)),
    t.outros ? linhaR('− Outros das viagens', euro(t.outros)) : '',
    t.outrasDespesas ? linhaR('− Outras despesas', euro(t.outrasDespesas)) : '',
    linhaR('− Custos fixos', euro(t.fixos)),
    linhaR('− Salários (custo empresa)', t.salarios ? euro(t.salarios) : semSalarios() ? '<span class="negativo">por preparar</span>' : euro(0)),
    linhaR(`− Reserva de manutenção (${num(t.km)} km)`, euro(t.reserva)),
    linhaR('LUCRO', `<span class="${cls(t.lucro)}">${euro(t.lucro)}</span>`, 'forte'),
    linhaR('Faturas por cobrar', `<span class="${t.porCobrar > 0 ? 'negativo' : ''}">${euro(t.porCobrar)}</span>`),
    t.manutencaoPaga ? linhaR('Manutenção paga (saiu da reserva)', euro(t.manutencaoPaga)) : '',
    linhaR('Saldo da reserva de manutenção (total)', `<span class="${cls(reserva)}">${euro(reserva)}</span>`),
  ].join('');

  // Por semana
  $('#blocoSemanas').hidden = !mes;
  if (mes) {
    const semanas = {};
    dados.viagens.filter((v) => noPeriodo(v.data)).forEach((v) => {
      const s = semanaDoMes(v.data);
      const w = (semanas[s] ||= { n: 0, kc: 0, kv: 0, receita: 0, lucro: 0, h: 0, rh: 0, kp: 0, rk: 0 });
      const c = calcViagem(v);
      w.n++; w.kc += N(v.kmCarregado); w.kv += N(v.kmVazio); w.receita += N(v.receita); w.lucro += c.lucro; somarPreco(w, v);
    });
    const [a, m] = mes.split('-').map(Number);
    const ultimo = new Date(a, m, 0).getDate();
    const nSem = semanaDoMes(`${mes}-${String(ultimo).padStart(2, '0')}`);
    const offset = (new Date(a, m - 1, 1).getDay() + 6) % 7;
    let html = '<tr><th>Semana</th><th>Nº</th><th>Km</th><th>Receita</th><th>Preço</th><th>Lucro*</th></tr>';
    const tot = { n: 0, kc: 0, kv: 0, receita: 0, lucro: 0, h: 0, rh: 0, kp: 0, rk: 0 };
    for (let s = 1; s <= nSem; s++) {
      const w = semanas[s] || { n: 0, kc: 0, kv: 0, receita: 0, lucro: 0, h: 0, rh: 0, kp: 0, rk: 0 };
      Object.keys(tot).forEach((k) => (tot[k] += w[k]));
      const ini = Math.max(1, (s - 1) * 7 - offset + 1);
      const fim = Math.min(ultimo, s * 7 - offset);
      html += `<tr><td>${ini}–${fim}</td><td>${w.n}</td><td>${num(w.kc + w.kv)}</td>
        <td>${euro(w.receita)}</td><td>${precoMedioTxt(w)}</td>
        <td class="${w.n ? cls(w.lucro) : ''}">${euro(w.lucro)}</td></tr>`;
    }
    html += `<tr class="total"><td>Total</td><td>${tot.n}</td><td>${num(tot.kc + tot.kv)}</td><td>${euro(tot.receita)}</td>
      <td>${precoMedioTxt(tot)}</td><td class="${cls(tot.lucro)}">${euro(tot.lucro)}</td></tr>`;
    $('#tabelaSemanas').innerHTML = html + '<caption style="caption-side:bottom;text-align:left;padding:8px;color:var(--suave);font-size:.78rem">* Lucro das viagens, antes de custos fixos e reserva.</caption>';
  }

  // Por carrinha (só faz sentido com 2 ou mais)
  $('#blocoCarrinhas').hidden = dados.carrinhas.length < 2;
  $('#listaPainel').innerHTML = dados.carrinhas.map((c) => {
    const r = resumoPeriodo(c.id);
    return `<div class="item carrinha-painel">
      <div class="linha"><span class="titulo">${esc(nomeCarrinha(c.id))}</span>
        <span class="valor ${cls(r.lucroViagens)}">${euro(r.lucroViagens)}</span></div>
      <div class="grelha">
        <div><small>Viagens</small><b>${r.viagens}</b></div>
        <div><small>Km</small><b>${num(r.km)}</b></div>
        <div><small>Média</small><b>${r.media == null ? '—' : num(r.media, 1) + ' L/100'}</b></div>
        <div><small>Receita</small><b>${euro(r.receita)}</b></div>
        <div><small>Gasóleo</small><b>${euro(r.gasoleo)}</b></div>
        <div><small>€/km carregado</small><b>${r.precoKm == null ? '—' : euro(r.precoKm)}</b></div>
      </div></div>`;
  }).join('');

  // Para onde vai o dinheiro
  const cats = { 'Gasóleo': t.gasoleo, 'Portagens': t.portagens, 'Comida / estadia': t.alimentacao,
    'Outros (viagens)': t.outros, 'Custos fixos': t.fixos, 'Reserva manutenção': t.reserva, ...t.porCategoria };
  const ent = Object.entries(cats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...ent.map(([, v]) => v), 1);
  $('#categoriasPainel').innerHTML = ent.length
    ? ent.map(([k, v]) => `<div class="barra-linha"><span>${esc(k)}</span>
        <div class="barra-fundo"><div class="barra" style="width:${(v / max) * 100}%"></div></div><b>${euro(v)}</b></div>`).join('')
    : '<div class="vazio">Sem gastos neste período.</div>';

  // Todos os meses (histórico)
  const todos = new Set();
  [...dados.viagens, ...dados.abastecimentos, ...dados.despesas].forEach((x) => x.data && todos.add(x.data.slice(0, 7)));
  const guardaMes = mes;
  let hm = '<tr><th>Mês</th><th>Viagens</th><th>Receita</th><th>Gastos</th><th>Lucro</th></tr>';
  const porMes = {};
  [...todos].sort().reverse().forEach((m) => {
    mes = m;
    const r = resumoPeriodo();
    porMes[m] = r;
    const [a, mm] = m.split('-');
    hm += `<tr data-mes="${m}" class="${m === guardaMes ? 'atual' : ''}"><td>${MESES[Number(mm) - 1].slice(0, 3)} ${a}</td><td>${r.viagens}</td>
      <td>${euro(r.receita)}</td><td>${euro(r.gastos)}</td><td class="${cls(r.lucro)}">${euro(r.lucro)}</td></tr>`;
  });
  mes = guardaMes;
  desenharGraficoMeses(porMes, guardaMes);
  desenharRanking();
  $('#tabelaMeses').innerHTML = todos.size
    ? hm + '<caption style="caption-side:bottom;text-align:left;padding:8px;color:var(--suave);font-size:.78rem">Lucro já com os salários preparados em cada mês.</caption>'
    : '<tr><td>Ainda não há registos.</td></tr>';

  // Lembrete de cópia de segurança
  const total = dados.viagens.length + dados.abastecimentos.length + dados.despesas.length;
  const dias = dados.ultimaCopia ? Math.floor((Date.now() - new Date(dados.ultimaCopia)) / 864e5) : null;
  const mostrar = total >= 3 && (dias == null || dias >= 7) && !Nuvem.user;
  $('#bannerCopia').hidden = !mostrar;
  if (mostrar) $('#bannerTexto').textContent = dias == null ? 'Ainda não guardou nenhuma cópia dos dados.' : `Última cópia há ${dias} dias.`;
  $('#infoUltimaCopia').textContent = dados.ultimaCopia
    ? `Última cópia guardada: ${new Date(dados.ultimaCopia).toLocaleString('pt-PT')}`
    : 'Ainda não guardou nenhuma cópia.';
}

// Há fichas de salário, mas o mês escolhido ainda não tem nenhum salário preparado.
const semSalarios = () => typeof Salarios !== 'undefined' && !!mes && Salarios.fichas().length > 0 && !dados.processamentos.some((p) => p.mes === mes);

// Quanto falta faturar este mês para pagar tudo (custos fixos, gasóleo e salários)
function desenharMetaMes(t) {
  const caixa = $('#metaMes');
  const precisa = t.gastos;
  caixa.hidden = !mes || precisa <= 0;
  if (caixa.hidden) return;
  const falta = precisa - t.receita;
  const feito = Math.max(0, Math.min(1, t.receita / precisa));
  const atual = mes === hojeISO().slice(0, 7);
  const [a, m] = mes.split('-').map(Number);
  const diasFaltam = atual ? new Date(a, m, 0).getDate() - Number(hojeISO().slice(8)) : 0;
  // cada km carregado ao preço objetivo deixa: preço − gasóleo/km − reserva/km
  const margemKm = N(P().precoObjetivo) - gasoleoPorKm() - N(P().reserva);
  const kmFalta = margemKm > 0.05 ? falta / margemKm : null;
  caixa.classList.toggle('cumprida', falta <= 0);
  caixa.innerHTML = `<div class="meta-topo"><b>🎯 ${falta > 0 ? (atual ? 'Quanto falta faturar este mês' : 'Faltou faturar neste mês') : semSalarios() ? 'Faltam os salários' : 'Custos do mês pagos'}</b>
      <span>${euro(t.receita)} de ${euro(precisa)} · ${Math.round(feito * 100)}%</span></div>
    <div class="meta-barra"><div style="width:${feito * 100}%"></div></div>
    <p>${falta > 0
    ? `${atual ? 'Faltam' : 'Ficaram a faltar'} <b>${euro(falta)}</b> para pagar os custos fixos, o gasóleo, ${t.salarios ? 'os salários ' : ''}e a reserva${atual && diasFaltam > 0 ? ` (faltam ${diasFaltam} dia${diasFaltam > 1 ? 's' : ''} para o fim do mês)` : ''}.`
      + (kmFalta && atual ? ` São cerca de <b>${num(kmFalta)} km carregados</b> a ${euro(P().precoObjetivo)}/km.` : '')
    : semSalarios() ? `Os gastos estão pagos, mas faltam os salários deste mês. Prepare-os em Mais → Salários.`
    : `✅ Já pagou tudo o que o mês custa${t.salarios ? ', com os salários' : ''}. O que entrar a mais é lucro: <b>+${euro(-falta)}</b> até agora.`}</p>`;
}

// Gráfico dos últimos 12 meses: receita e gastos lado a lado, lucro por baixo
function desenharGraficoMeses(porMes, atual) {
  const ms = Object.keys(porMes).sort().slice(-12);
  const el = $('#graficoMeses');
  if (!ms.length) { el.innerHTML = '<div class="vazio">Ainda não há registos.</div>'; return; }
  const max = Math.max(...ms.map((m) => Math.max(porMes[m].receita, porMes[m].gastos)), 1);
  const curto = (v) => (Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('pt-PT', { maximumFractionDigits: 1 }) + 'k' : Math.round(v).toString());
  el.innerHTML = ms.map((m) => {
    const r = porMes[m], [a, mm] = m.split('-');
    return `<div class="gm ${m === atual ? 'atual' : ''}" data-mes="${m}" title="${MESES[Number(mm) - 1]} ${a}: receita ${euro(r.receita)}, gastos ${euro(r.gastos)}, lucro ${euro(r.lucro)}">
      <div class="gm-barras"><span class="cor-receita" style="height:${(r.receita / max) * 100}%"></span><span class="cor-gastos" style="height:${(r.gastos / max) * 100}%"></span></div>
      <small>${MESES[Number(mm) - 1].slice(0, 3)}${ms.some((x) => x.slice(0, 4) !== a) && (mm === '01' || m === ms[0]) ? ' ' + a.slice(2) : ''}</small>
      <b class="${cls(r.lucro)}">${curto(r.lucro)}</b></div>`;
  }).join('');
  el.scrollLeft = el.scrollWidth;
}

// Clientes e rotas que dão mais lucro no período escolhido
function desenharRanking() {
  $('#tituloRanking').textContent = mes ? `(${nomeMes(mes)})` : '(tudo)';
  const vs = dados.viagens.filter((v) => noPeriodo(v.data));
  const juntar = (chave, nome) => {
    const m = new Map();
    vs.forEach((v) => {
      const k = chave(v); if (!k) return;
      const c = calcViagem(v), o = m.get(k) || { nome: nome(v), n: 0, receita: 0, lucro: 0, h: 0, rh: 0, kp: 0, rk: 0 };
      o.n++; o.receita += N(v.receita); o.lucro += c.lucro;
      somarPreco(o, v);
      m.set(k, o);
    });
    return [...m.values()].sort((a, b) => b.lucro - a.lucro);
  };
  const tabela = (lista) => (lista.length
    ? '<tr><th>Nome</th><th>Viagens</th><th>Preço</th><th>Lucro</th></tr>' + lista.slice(0, 6).map((o, i) => `<tr><td>${['🥇', '🥈', '🥉'][i] || ''} ${esc(o.nome)}</td><td>${o.n}</td>
      <td class="${o.h || o.kp ? (precoMedioOk(o) ? 'positivo' : 'negativo') : ''}">${precoMedioTxt(o)}</td><td class="${cls(o.lucro)}">${euro(o.lucro)}</td></tr>`).join('')
      + (lista.length > 6 ? `<tr><td colspan="4" style="color:var(--suave)">… e mais ${lista.length - 6}</td></tr>` : '')
    : '<tr><td>Sem viagens neste período.</td></tr>');
  $('#rankingClientes').innerHTML = tabela(juntar((v) => (v.cliente || '').trim().toLowerCase(), (v) => v.cliente.trim()));
  $('#rankingRotas').innerHTML = tabela(juntar((v) => (v.origem || v.destino ? `${(v.origem || '?').trim().toLowerCase()}→${(v.destino || '?').trim().toLowerCase()}` : ''),
    (v) => `${(v.origem || '?').trim()} → ${(v.destino || '?').trim()}`));
}
$('#graficoMeses').addEventListener('click', (e) => {
  const g = e.target.closest('[data-mes]');
  if (g) $(`#tabelaMeses tr[data-mes="${g.dataset.mes}"]`)?.click();
});

const porDataDesc = (a, b) => (b.data || '').localeCompare(a.data || '');
const btnEditar = (tipo, id) => `<button class="icone editar" data-tipo="${tipo}" data-id="${id}" aria-label="Editar">✏️</button>`;
const btnApagar = (tipo, id) => `<button class="icone apagar" data-tipo="${tipo}" data-id="${id}" aria-label="Apagar">🗑️</button>`;
const vazioMsg = (m) => `<div class="vazio">${m}</div>`;

function desenharListas() {
  // Viagens
  const precos = pode('precos');
  if (!precos && FiltroV.estado !== 'todas') FiltroV.estado = 'todas';
  const selCar = $('#filtroCarrinhaViagens');
  selCar.innerHTML = '<option value="">Todas as carrinhas</option>' + dados.carrinhas.map((c) => `<option value="${c.id}">${esc(c.matricula)}</option>`).join('');
  selCar.value = dados.carrinhas.some((c) => c.id === FiltroV.carrinha) ? FiltroV.carrinha : '';
  selCar.hidden = dados.carrinhas.length < 2;
  $$('#filtroViagens .chip').forEach((c) => c.classList.toggle('ativo', c.dataset.f === FiltroV.estado));
  const procura = FiltroV.txt.trim().toLowerCase();
  // "Por cobrar" mostra todos os meses (o dinheiro em falta não fica só no mês escolhido)
  const vs = dados.viagens.filter((v) => (FiltroV.estado === 'cobrar' || noPeriodo(v.data))
    && (FiltroV.estado !== 'cobrar' || porCobrarViagem(v) > 0)
    && (FiltroV.estado !== 'pagas' || v.estado === 'Pago')
    && (!FiltroV.carrinha || v.carrinhaId === FiltroV.carrinha)
    && (!procura || [v.cliente, v.origem, v.destino, v.fatura, v.notas, nomeCarrinha(v.carrinhaId)].some((x) => String(x || '').toLowerCase().includes(procura))))
    .sort(FiltroV.estado === 'cobrar' ? (a, b) => diasAtraso(b) - diasAtraso(a) || porDataDesc(a, b) : porDataDesc);
  const filtrado = procura || FiltroV.estado !== 'todas' || FiltroV.carrinha;
  const resumo = $('#resumoViagens');
  resumo.hidden = !filtrado;
  if (filtrado) {
    const totCobrar = vs.reduce((s, v) => s + porCobrarViagem(v), 0), emAtraso = vs.filter((v) => diasAtraso(v) > 0);
    resumo.innerHTML = `${vs.length} viage${vs.length === 1 ? 'm' : 'ns'}${FiltroV.estado === 'cobrar' ? ' (todos os meses)' : ''}`
      + (precos && totCobrar ? ` · por cobrar <b>${euro(totCobrar)}</b>` : '')
      + (precos && emAtraso.length ? ` · <span class="negativo">${emAtraso.length} em atraso (${euro(emAtraso.reduce((s, v) => s + porCobrarViagem(v), 0))})</span>` : '')
      + ' · <button type="button" class="link-limpar" id="limparFiltroViagens">✕ limpar</button>';
  }
  const podeRegistar = pode('viagens_registar') || pode('viagens_editar_todas');
  $('#listaViagens').innerHTML = vs.length ? vs.map((v) => {
    const c = calcViagem(v);
    const rota = v.origem || v.destino ? `${esc(v.origem || '?')} → ${esc(v.destino || '?')}` : esc(v.cliente || 'Viagem');
    const detalhes = [dataPT(v.data), v.cliente && (v.origem || v.destino) ? esc(v.cliente) : '',
      c.kmTotal ? `${num(c.kmTotal)} km${N(v.kmVazio) ? ` (${num(v.kmVazio)} vazio)` : ''}` : '',
      v.material ? esc(v.material) + (pesoDe(v) ? ` ${num(pesoDe(v))} kg` : '') : '', c.horas ? `${num(c.horas, c.horas % 1 ? 1 : 0)} h` : '',
      precos && c.precoHora != null && N(v.receita) ? `${euro(c.precoHora)}/h` : '', precos && c.precoKm != null ? `${euro(c.precoKm)}/km` : '', precos && v.fatura ? 'Fat. ' + esc(v.fatura) : '',
      dados.carrinhas.length > 1 && v.carrinhaId ? esc(nomeCarrinha(v.carrinhaId)) : '',
      typeof Equipa !== 'undefined' ? Equipa.autor(v) : ''].filter(Boolean).join(' · ');
    const foto = Nuvem.user && podeEditar('viagens', v) ? `<button class="icone foto-entrega" data-id="${v.id}" aria-label="Foto da entrega" title="Tirar foto da entrega / CMR assinado">📷</button>` : '';
    const assinar = podeEditar('viagens', v) && !v.assinatura ? `<button type="button" class="icone" data-assinar="${v.id}" aria-label="Assinar entrega" title="O cliente assina no telemóvel">✍️</button>` : '';
    const botoes = foto + assinar + (podeRegistar ? `<button class="icone repetir" data-id="${v.id}" aria-label="Repetir esta viagem" title="Repetir esta viagem (hoje)">↻</button>` : '')
      + (podeEditar('viagens', v) ? btnEditar('viagens', v.id) + btnApagar('viagens', v.id) : '')
      + '<button type="button" class="icone mais-acoes" aria-label="Mais opções">⋯</button>';
    const atraso = precos ? diasAtraso(v) : 0;
    return `<div class="item"><div class="info">
        <div class="titulo">${rota}</div><div class="sub">${detalhes}</div>
        <div class="sub">${precos && c.aval ? `<span class="badge ${c.aval.cls}">${c.aval.txt}</span> ` : ''}
          ${precos ? `<button class="badge estado ${(ESTADO_UI[v.estado] || ESTADO_UI.Pendente)[0]}" data-id="${v.id}">${(ESTADO_UI[v.estado] || ESTADO_UI.Pendente)[1]}</button>` : ''}
          ${atraso ? `<span class="badge mau">⚠️ ${atraso} dia${atraso > 1 ? 's' : ''} em atraso</span><button type="button" class="badge neutro lembrar" data-lembrar="${esc(v.cliente || '')}">💬 Lembrar o cliente</button>` : ''}
          ${v.assinatura ? `<button type="button" class="badge ok" data-comprovativo="${v.id}">✍️ ${esc(v.assinatura.nome)}</button>${N(v.assinatura.horas) !== horasDe(v) ? '<span class="badge mau">horas diferentes das assinadas</span>' : ''}` : ''}
          ${v.guiaId ? '<span class="badge neutro">📄 da guia</span>' : ''}
          ${precos && v.faturaFicheiro ? `<button class="badge neutro abrirFatura" data-id="${v.id}">📄 Fatura${v.fatura ? ' ' + esc(v.fatura) : ''}</button>` : ''}
          ${(v.anexos || []).map((a) => `<button class="badge neutro abrirFicheiro" data-caminho="${esc(a.caminho)}">📎 ${esc(a.tipo)}</button>`).join('')}
          ${v.notas ? ' ' + esc(v.notas) : ''}</div>
      </div>
      <div class="direita">${precos ? `<span class="valor">${euro(v.receita)}</span>
        <small class="${cls(c.lucro)}">lucro ${euro(c.lucro)}</small>` : `<span class="valor">${num(c.kmTotal)} km</span>`}
        <div>${botoes}</div></div></div>`;
  }).join('') : vazioMsg(filtrado ? 'Nenhuma viagem com estes filtros.' : 'Sem viagens neste período.');

  // Abastecimentos
  const ab = abastecimentosComDistancia().filter((a) => noPeriodo(a.data)).sort(porDataDesc);
  $('#listaAbastecer').innerHTML = ab.length ? ab.map((a) => `<div class="item"><div class="info">
      <div class="titulo">${esc(nomeCarrinha(a.carrinhaId))}</div>
      <div class="sub">${dataPT(a.data)} · ${num(a.km)} km · ${num(a.litros, 2)} L · ${a.litros ? euro(a.valor / a.litros) + '/L' : ''}
        ${a.temAnterior ? ` · +${num(a.dist)} km · <b>${num((a.litros / a.dist) * 100, 1)} L/100km</b>` : ''}</div></div>
      <div class="direita"><span class="valor negativo">${euro(a.valor)}</span>
        <div>${podeEditar('abastecimentos', a) ? btnEditar('abastecimentos', a.id) + btnApagar('abastecimentos', a.id) : ''}</div></div></div>`).join('')
    : vazioMsg('Sem abastecimentos neste período.');

  // Despesas
  const ds = dados.despesas.filter((d) => noPeriodo(d.data)).sort(porDataDesc);
  $('#listaDespesas').innerHTML = ds.length ? ds.map((d) => `<div class="item"><div class="info">
      <div class="titulo">${esc(d.categoria)}</div>
      <div class="sub">${dataPT(d.data)} · ${esc(nomeCarrinha(d.carrinhaId) || 'Geral')}${d.descricao ? ' · ' + esc(d.descricao) : ''}
        ${CATEGORIAS_RESERVA.includes(d.categoria) ? ' · <i>da reserva</i>' : ''}</div></div>
      <div class="direita"><span class="valor negativo">${euro(d.valor)}</span>
        <div>${podeEditar('despesas', d) ? btnEditar('despesas', d.id) + btnApagar('despesas', d.id) : ''}</div></div></div>`).join('')
    : vazioMsg('Sem despesas neste período.');

  // Carrinhas
  $('#listaCarrinhas').innerHTML = dados.carrinhas.length ? dados.carrinhas.map((c) => {
    const km = kmAtual(c.id);
    const docs = estadoDocs(c).map((d) => `<span class="badge ${d.cls}">${d.txt}</span>`).join('');
    return `<div class="item van"><div class="linha">
        <span class="placa"><i>P</i><span>${esc(c.matricula)}</span></span>
        <div>${pode('carrinhas_gerir') ? btnEditar('carrinhas', c.id) + btnApagar('carrinhas', c.id) : ''}</div></div>
      <div class="modelo">${esc(c.modelo || 'Modelo por indicar')}${km != null ? ' · ' + num(km) + ' km' : ''}</div>
      ${fichaCarrinha(c) ? `<div class="sub">${fichaCarrinha(c)}</div>` : ''}
      <div class="docs">${docs || '<span class="badge neutro">Sem datas registadas</span>'}</div></div>`;
  }).join('') : vazioMsg('Ainda não adicionou carrinhas.');
}

let aEscreverFixo = false; // ao passar de um campo para o outro a lista não se refaz (o campo tocado perdia-se)
function desenharFixos() {
  $('#totalFixos').textContent = euro(fixosMes());
  const lista = $('#listaFixos'), ids = dados.custosFixos.map((f) => f.id).join();
  if ((aEscreverFixo || lista.contains(document.activeElement)) && lista.dataset.ids === ids) return;
  lista.dataset.ids = ids;
  lista.innerHTML = dados.custosFixos.map((f) => `<div class="fixo" data-id="${f.id}">
      <input class="fixoNome" data-campo="nome" value="${esc(f.nome)}" placeholder="Nome do custo" aria-label="Nome">
      <input data-campo="valor" type="number" step="0.01" inputmode="decimal" value="${f.valor}" aria-label="Valor (€)">
      <select data-campo="periodo" aria-label="Periodicidade">${Object.keys(DIVISOR)
        .map((k) => `<option ${k === f.periodo ? 'selected' : ''}>${k}</option>`).join('')}</select>
      ${btnApagar('custosFixos', f.id)}</div>`).join('') || vazioMsg('Sem custos fixos.');
}

function desenharParametros() {
  const form = $('#formParametros');
  Object.entries(P()).forEach(([k, v]) => { if (form.elements[k] && document.activeElement !== form.elements[k]) form.elements[k].value = v; });
}

function desenhar() {
  preencherSelects();
  desenharPainel();
  desenharListas();
  desenharFixos();
  desenharParametros();
  if (typeof Regras !== 'undefined') Regras.desenhar();
  atualizarPreview();
  if (typeof Equipa !== 'undefined') Equipa.desenhar();
  if (typeof RH !== 'undefined') RH.desenhar();
  if (typeof Comercial !== 'undefined') Comercial.desenhar();
  if (typeof Verificacao !== 'undefined') Verificacao.desenhar();
  if (typeof Organizar !== 'undefined') { Organizar.desenharHoje(); Organizar.atualizar(); }
}

/* ================= Navegação ================= */
$('#abas').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $$('#abas button').forEach((x) => x.classList.toggle('ativa', x === b));
  $$('.aba').forEach((s) => s.classList.toggle('ativa', s.id === b.dataset.aba));
  window.scrollTo(0, 0);
});
$('#filtroMes').value = mes;
$('#filtroMes').addEventListener('change', (e) => { mes = e.target.value; desenhar(); });
$('#btnTodos').addEventListener('click', () => { mes = ''; $('#filtroMes').value = ''; desenhar(); });
function irParaMes(m) { mes = m; $('#filtroMes').value = m; desenhar(); }
function mudarMes(delta) {
  const base = mes || hojeISO().slice(0, 7);
  const [a, m] = base.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  irParaMes(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
}
$('#mesAnt').addEventListener('click', () => mudarMes(-1));
$('#mesSeg').addEventListener('click', () => mudarMes(1));
$('#tabelaMeses').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-mes]');
  if (tr) { irParaMes(tr.dataset.mes); window.scrollTo(0, 0); }
});

/* ================= Formulários (novo + editar) ================= */
const FORMS = {};

function sairEdicao(form) {
  delete form.dataset.editId;
  if (form.id === 'formViagens') {
    $('#faturaInfo').textContent = 'Fica guardada na internet. Depois basta tocar em "📄 Fatura" na viagem para a abrir.';
    $('#anexosViagem').innerHTML = ''; delete form.dataset.guiaId; delete form.dataset.entregaId; $('#viagemDaGuia').hidden = true;
  }
  form.reset();
  if (form.elements.data) form.elements.data.value = hojeISO();
  const t = form.querySelector('.tituloForm');
  if (t) t.textContent = t.dataset.novo;
  form.querySelector('.cancelar') && (form.querySelector('.cancelar').hidden = true);
}

function ligarFormulario(idForm, colecao, montar, msg) {
  const form = $(idForm);
  FORMS[colecao] = form;
  if (form.elements.data) form.elements.data.value = hojeISO();
  form.querySelector('.cancelar')?.addEventListener('click', () => { sairEdicao(form); desenhar(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const registo = montar(Object.fromEntries(new FormData(form)), form.dataset.editId);
    if (!registo) return;
    const editId = form.dataset.editId;
    if (editId) {
      const i = dados[colecao].findIndex((x) => x.id === editId);
      if (i >= 0) {
        const internos = Object.fromEntries(Object.entries(dados[colecao][i]).filter(([k]) => k.startsWith('_')));
        dados[colecao][i] = { ...internos, id: editId, ...registo };
      }
    } else {
      dados[colecao].push({ id: novoId(), _por: typeof Equipa !== 'undefined' ? Equipa.userId() : undefined, ...registo });
    }
    guardar();
    const carrinha = form.elements.carrinhaId?.value;
    sairEdicao(form);
    desenhar();
    if (carrinha !== undefined) form.elements.carrinhaId.value = carrinha;
    atualizarPreview();
    aviso(editId ? '✅ Alterações guardadas' : msg);
  });
}

function editar(tipo, id) {
  const form = FORMS[tipo];
  const reg = dados[tipo].find((x) => x.id === id);
  if (!form || !reg) return;
  form.reset();
  [...form.elements].forEach((el) => {
    if (!el.name || reg[el.name] === undefined || el.type === 'radio') return;
    el.value = reg[el.name] === 0 && el.type === 'number' && !el.required ? '' : reg[el.name] ?? '';
  });
  if (tipo === 'viagens') {
    const tp = reg.tipoPreco || (reg.precoKm != null ? 'km' : 'fechado');
    form.querySelector(`[name=tipoPreco][value=${tp}]`).checked = true;
    form.elements.receita.value = reg.receita || '';
    form.elements.pesoKg.value = pesoDe(reg) || '';
  }
  if (tipo === 'viagens') {
    desenharAnexosForm(reg);
    $('#faturaInfo').textContent = reg.faturaFicheiro
      ? `Fatura guardada: ${reg.faturaNome || 'ficheiro'}. Escolha outro ficheiro só se a quiser substituir.`
      : 'Ainda sem fatura. Escolha o PDF ou tire uma foto.';
  }
  if (tipo === 'carrinhas') form.elements.cargaUtilKg.value = cargaUtilDe(reg) || '';
  if (tipo === 'salarios') form.elements.ordenadoBase.value = Salarios.baseDe(reg);
  form.dataset.editId = id;
  form.querySelector('.tituloForm').textContent = '✏️ A editar';
  form.querySelector('.cancelar').hidden = false;
  atualizarPreview();
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function preencherViagem(campos, { guia = null, msg = '' } = {}) {
  const form = $('#formViagens');
  sairEdicao(form);
  $('#abas button[data-aba="viagens"]').click();
  mostrarSub($('[data-subnav="viagens"]'), 'viagens');
  const tp = campos.tipoPreco || (campos.precoKm != null ? 'km' : N(campos.receita) ? 'fechado' : 'km');
  if (pode('precos')) form.querySelector(`[name=tipoPreco][value=${tp}]`).checked = true;
  const valores = { ...campos, data: campos.data || hojeISO() };
  ['data', 'carrinhaId', 'cliente', 'origem', 'destino', 'kmCarregado', 'kmVazio', 'portagens', 'alimentacao', 'outros', 'notas', 'precoKm', 'receita',
    'horas', 'servico', 'precoHora', 'precoBloco', 'kmExtra', 'precoKmExtra', 'material', 'pesoKg', 'descarga'].forEach((k) => {
    const el = form.elements[k];
    if (!el || valores[k] == null || valores[k] === '' || (k !== 'data' && valores[k] === 0)) return;
    if (k === 'carrinhaId' && ![...el.options].some((o) => o.value === valores[k])) return;
    el.value = valores[k];
  });
  form.dispatchEvent(new Event('change', { bubbles: true }));
  form.dispatchEvent(new Event('input', { bubbles: true }));
  if (guia) form.dataset.guiaId = guia.id;
  const info = $('#viagemDaGuia');
  info.hidden = !msg; info.innerHTML = msg;
  atualizarPreview();
  setTimeout(() => form.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
}

function anexosDoForm(id) {
  const fs = [...($('#formViagens').elements.anexoFiles.files || [])];
  if (!fs.length) return true;
  if (!Nuvem.user) { aviso('Para guardar documentos, entre na conta.'); return false; }
  const tipo = $('#formViagens').elements.tipoDoc.value;
  setTimeout(() => Nuvem.enviarAnexos(id, fs, tipo), 0);
  return true;
}
function desenharAnexosForm(v) {
  $('#anexosViagem').innerHTML = (v?.anexos || []).map((a, i) => `<span class="badge neutro anexo"><button type="button" class="abrirFicheiro" data-caminho="${esc(a.caminho)}" style="background:none;border:0;color:inherit;padding:0">📎 ${esc(a.tipo)}: ${esc(a.nome || '')}</button>
    <button type="button" class="tirar" data-anexo-tirar="${i}" aria-label="Tirar">✕</button></span>`).join('');
}

function guiaDoForm() {
  const id = $('#formViagens').dataset.guiaId;
  return id ? (dados.guias || []).find((g) => g.id === id) || null : null;
}
// O PDF da guia fica também nos documentos da viagem (partilhado: não se apaga com a viagem)
const anexosDaGuia = (g) => (g?.ficheiro ? [{ caminho: g.ficheiro, nome: g.ficheiroNome || 'guia.pdf', tipo: 'Guia', em: hojeISO(), partilhado: true }] : []);

ligarFormulario('#formViagens', 'viagens', (f, editId) => {
  const antigaV = editId ? dados.viagens.find((x) => x.id === editId) : null;
  const daGuia = !editId ? guiaDoForm() : null;
  if (!pode('precos')) {
    const idV = editId || novoId();
    if (!anexosDoForm(idV)) return null;
    // Quem não vê preços (ex: condutor) regista só a viagem; os valores ficam para a contabilidade/logística.
    const base = antigaV || { tipoPreco: 'km', receita: 0, precoKm: null, estado: 'Pendente', fatura: '', faturaFicheiro: null, faturaNome: null };
    const tempo = { servico: base.servico || 'regular', precoHora: base.precoHora ?? null, precoBloco: base.precoBloco ?? null, kmExtra: N(base.kmExtra), precoKmExtra: base.precoKmExtra ?? null,
      horas: N(f.horas), material: f.material, pesoKg: N(f.pesoKg), peso: 0, descarga: f.descarga,
      assinatura: antigaV?.assinatura, entregaId: antigaV?.entregaId || $('#formViagens').dataset.entregaId };
    // horas corrigidas pelo condutor numa viagem já com preço à hora: a receita acompanha
    if (antigaV?.tipoPreco === 'hora' && N(antigaV.receita) > 0) base.receita = receitaTempo({ ...antigaV, horas: tempo.horas });
    return {
      ...tempo, id: idV, anexos: antigaV?.anexos || anexosDaGuia(daGuia), guiaId: antigaV?.guiaId || daGuia?.id || null, tipoPreco: base.tipoPreco, data: f.data, carrinhaId: f.carrinhaId || '', cliente: f.cliente.trim(), origem: f.origem.trim(),
      destino: f.destino.trim(), kmCarregado: N(f.kmCarregado), kmVazio: N(f.kmVazio), receita: N(base.receita), precoKm: base.precoKm ?? null,
      portagens: N(f.portagens), alimentacao: N(f.alimentacao), outros: N(f.outros), fatura: base.fatura || '', estado: base.estado || 'Pendente',
      notas: f.notas.trim(), faturaFicheiro: base.faturaFicheiro || null, faturaNome: base.faturaNome || null,
    };
  }
  const receita = receitaDoForm(f);
  if (receita <= 0) {
    aviso(f.tipoPreco === 'fechado' ? 'Escreva o valor acordado.' : f.tipoPreco === 'km' ? 'Escreva os km carregados e o preço por km.' : 'Escreva as horas de serviço.');
    return null;
  }
  const id = editId || novoId();
  const antiga = editId ? dados.viagens.find((x) => x.id === editId) : null;
  const ficheiro = f.faturaFile && f.faturaFile.size ? f.faturaFile : null;
  if (ficheiro) {
    if (!Nuvem.user) { aviso('Para guardar a fatura, entre na conta em ⚙️ Mais.'); return null; }
    setTimeout(() => Nuvem.enviarFatura(id, ficheiro), 0);
  }
  if (!anexosDoForm(id)) return null;
  const t = porTempo(f) ? precosTempo(f) : null;
  return {
  servico: f.servico, horas: N(f.horas), precoHora: f.tipoPreco === 'hora' ? t.hora : null, precoBloco: t && f.tipoPreco !== 'hora' ? t.bloco : null,
  kmExtra: t ? N(f.kmExtra) : 0, precoKmExtra: t ? t.kmExtra : null, material: f.material, pesoKg: N(f.pesoKg), peso: 0, descarga: f.descarga,
  assinatura: antiga?.assinatura, entregaId: antiga?.entregaId || $('#formViagens').dataset.entregaId,
  id, anexos: antiga?.anexos || anexosDaGuia(daGuia), guiaId: antiga?.guiaId || daGuia?.id || null, tipoPreco: f.tipoPreco, data: f.data, carrinhaId: f.carrinhaId || '', cliente: f.cliente.trim(), origem: f.origem.trim(), destino: f.destino.trim(),
  kmCarregado: N(f.kmCarregado), kmVazio: N(f.kmVazio), receita, precoKm: f.tipoPreco === 'km' ? N(f.precoKm) : null,
  portagens: N(f.portagens), alimentacao: N(f.alimentacao), outros: N(f.outros),
  fatura: f.fatura.trim(), estado: f.estado, notas: f.notas.trim(),
  faturaFicheiro: antiga?.faturaFicheiro || null, faturaNome: antiga?.faturaNome || null,
  };
}, '🚚 Viagem guardada');

ligarFormulario('#formAbastecer', 'abastecimentos', (f, editId) => {
  if (!f.carrinhaId) { aviso('Adicione primeiro uma carrinha em ⚙️ Mais.'); return null; }
  const km = N(f.km);
  const outros = dados.abastecimentos.filter((a) => a.carrinhaId === f.carrinhaId && a.id !== editId);
  const ultimo = outros.length ? Math.max(...outros.map((a) => a.km)) : null;
  if (!editId && ultimo != null && km <= ultimo &&
      !confirm(`Os km (${num(km)}) são iguais ou inferiores ao último registo (${num(ultimo)}). Guardar mesmo assim?`)) return null;
  return { carrinhaId: f.carrinhaId, data: f.data, km, litros: N(f.litros), valor: N(f.valor) };
}, '⛽ Abastecimento guardado');

ligarFormulario('#formDespesas', 'despesas', (f) => ({
  carrinhaId: f.carrinhaId || '', data: f.data, categoria: f.categoria, valor: N(f.valor), descricao: f.descricao.trim(),
}), '💸 Despesa guardada');

ligarFormulario('#formCarrinhas', 'carrinhas', (f, editId) => {
  const matricula = f.matricula.trim().toUpperCase();
  if (dados.carrinhas.some((c) => c.matricula === matricula && c.id !== editId)) { aviso('Essa matrícula já existe.'); return null; }
  const pesoBruto = N(f.pesoBruto);
  if (pesoBruto >= LIMITE_ALVARA && !confirm(`Com ${num(pesoBruto)} kg de peso bruto já é preciso alvará. Sem alvará, tem de ser inferior a 2 500 kg.\n\nGuardar mesmo assim?`)) return null;
  return { matricula, modelo: f.modelo.trim(), pesoBruto, cargaUtilKg: N(f.cargaUtilKg), cargaUtil: 0, seguro: f.seguro, inspecao: f.inspecao, iuc: f.iuc,
    revisaoKm: f.revisaoKm === '' ? null : N(f.revisaoKm) };
}, '🚐 Carrinha guardado');

/* Pré-visualização da viagem (ver se uma carga compensa) */
// Receita conforme a forma de cobrar: km carregado × preço/km, ou valor acordado.
function receitaDoForm(f) {
  if (f.tipoPreco === 'fechado') return N(f.receita);
  if (porTempo(f)) return receitaTempo(f);
  return Math.round(N(f.kmCarregado) * N(f.precoKm) * 100) / 100;
}

function mostrarTipoPreco() {
  const form = $('#formViagens');
  const f = Object.fromEntries(new FormData(form));
  const fechado = f.tipoPreco === 'fechado';
  const tempo = porTempo(f), aHora = f.tipoPreco === 'hora';
  $('#campoPrecoKm').hidden = f.tipoPreco !== 'km';
  $('#blocoTempo').hidden = !tempo;
  $('#campoHoras').hidden = !tempo;
  $('#campoServico').hidden = $('#campoPrecoHora').hidden = !aHora;
  $('#campoPrecoBloco').hidden = !tempo || aHora;
  $('#campoReceita').hidden = !fechado;
  const kc = N(f.kmCarregado);
  const receita = receitaDoForm(f);
  let txt = '';
  if (tempo) {
    const t = precosTempo(f);
    form.elements.precoHora.placeholder = `${num(t.tabelaHora, 2)} (tabela)`;
    form.elements.precoBloco.placeholder = `${num(t.tabelaBloco, 2)} (tabela)`;
    form.elements.precoKmExtra.placeholder = `${num(P().precoKmExtra, 2)} (tabela)`;
    $('#rotKmExtra').textContent = `Km a cobrar (além dos ${num(P().kmIncluidos)} km)`;
    const extra = N(f.kmExtra) ? ` + ${num(f.kmExtra)} km × ${euro(t.kmExtra)}` : '';
    if (aHora) txt = N(f.horas) > 0
      ? `Receita: ${num(t.horas, t.horas % 1 ? 1 : 0)} h × ${euro(t.hora)}${extra} = <b>${euro(receita)}</b> + IVA${t.horas > N(f.horas) ? ` · mínimo de ${num(P().minHoras)} horas` : ''}`
      : 'Escreva as horas de serviço para calcular a receita.';
    else txt = `Receita: ${f.tipoPreco === 'dia' ? 'dia completo (8 h)' : 'meio-dia (4 h)'} ${euro(t.bloco)}${extra} = <b>${euro(receita)}</b> + IVA`;
  } else if (!fechado && N(f.precoKm) > 0) {
    txt = kc > 0 ? `Receita: ${num(kc)} km × ${euro(N(f.precoKm))} = <b>${euro(receita)}</b>` : 'Escreva os km carregados para calcular a receita.';
  } else if (fechado && receita > 0) {
    txt = `Receita: <b>${euro(receita)}</b>${kc > 0 ? ` · equivale a <b>${euro(receita / kc)}</b> por km carregado` : ''}`;
  }
  $('#infoReceita').innerHTML = txt;
}

function atualizarPreview() {
  mostrarTipoPreco();
  const form = $('#formViagens');
  const f = Object.fromEntries(new FormData(form));
  f.receita = receitaDoForm(f);
  const el = $('#previewViagem');
  const van = dados.carrinhas.find((c) => c.id === f.carrinhaId);
  const excesso = cargaUtilDe(van) > 0 && N(f.pesoKg) > cargaUtilDe(van);
  $('#avisoPeso').hidden = !excesso;
  $('#avisoPeso').innerHTML = excesso ? `⛔ <b>Peso a mais:</b> ${num(f.pesoKg)} kg e a carrinha leva ${num(cargaUtilDe(van))} kg. Não aceite a carga inteira.` : '';
  if (!N(f.kmCarregado) && !(porTempo(f) ? N(f.horas) || f.tipoPreco !== 'hora' && (N(f.kmVazio) || f.cliente) : N(f.receita))) { el.innerHTML = ''; return; }
  const c = calcViagem(f);
  el.innerHTML = [
    c.precoHora != null ? `Preço por hora: <b>${euro(c.precoHora)}</b> (objetivo ${euro(P().objetivoHora)})` : '',
    c.precoKm != null ? `Preço por km carregado: <b>${euro(c.precoKm)}</b> (objetivo ${euro(P().precoObjetivo)})` : '',
    `Gasóleo estimado: <b>${euro(c.gasoleo)}</b> · Gastos totais: <b>${euro(c.gastos)}</b>`,
    c.minimoKm != null ? `Preço mínimo para não perder dinheiro: <b>${euro(c.minimoKm)}/km</b>` : '',
    c.minimoHora != null ? `Mínimo para pagar os gastos da viagem: <b>${euro(c.minimoHora)}/hora</b> (sem ordenado nem custos fixos)` : '',
    `Lucro da viagem: <b class="${cls(c.lucro)}">${euro(c.lucro)}</b>${c.margem != null ? ` (${pct(c.margem)})` : ''}
      ${c.aval ? ` <span class="badge ${c.aval.cls}">${c.aval.txt}</span>` : ''}`,
  ].filter(Boolean).join('<br>');
}
$('#formViagens').addEventListener('input', atualizarPreview);

/* Custos fixos */
$('#listaFixos').addEventListener('change', (e) => {
  const linha = e.target.closest('.fixo');
  const campo = e.target.dataset.campo;
  if (!linha || !campo) return;
  const f = dados.custosFixos.find((x) => x.id === linha.dataset.id);
  f[campo] = campo === 'valor' ? N(e.target.value) : e.target.value;
  guardar(); aEscreverFixo = true;
  try { desenhar(); } finally { aEscreverFixo = false; }
});
$('#btnNovoFixo').addEventListener('click', () => {
  dados.custosFixos.push({ id: novoId(), nome: '', valor: 0, periodo: 'Mensal' });
  guardar(); desenhar();
  $('#listaFixos .fixo:last-child .fixoNome').focus();
});

/* Parâmetros */
$('#formParametros').addEventListener('change', (e) => {
  const { name, value, tagName } = e.target;
  if (!name) return;
  dados.parametros[name] = tagName === 'SELECT' ? value : N(value);
  guardar(); desenhar(); aviso('Parâmetros guardados');
});

$('#btnValoresCarrinha').addEventListener('click', () => {
  if (!confirm('Usar os valores das carrinhas?\n\nPreço objetivo 0,70 €/km\nConsumo 8 L/100 km\nReserva de manutenção 0,08 €/km\nGasóleo 1,91 €/L\n6 600 km com carga por mês\n\nSubstitui os valores atuais destes campos. Pode mudá-los depois.')) return;
  Object.assign(dados.parametros, VALORES_CARRINHA, { veiculo: 'carrinha' });
  guardar(); desenhar(); aviso('🚐 Valores das carrinhas aplicados');
});

/* ================= Cliques nas listas ================= */
document.addEventListener('click', (e) => {
  const estado = e.target.closest('.estado');
  if (estado && pode('precos')) {
    const v = dados.viagens.find((x) => x.id === estado.dataset.id);
    v.estado = ESTADOS[(ESTADOS.indexOf(v.estado) + 1) % ESTADOS.length];
    guardar(); desenhar(); aviso(v.estado === 'Pago' ? '✓ Marcada como paga' : v.estado === 'Pago 50%' ? '◐ Marcada como paga a 50%' : 'Marcada como por cobrar');
    return;
  }
  const fe = e.target.closest('.foto-entrega');
  if (fe) { const inp = $('#inputFotoEntrega'); inp.dataset.viagem = fe.dataset.id; inp.value = ''; inp.click(); return; }
  const rep = e.target.closest('.repetir');
  if (rep) {
    const v = dados.viagens.find((x) => x.id === rep.dataset.id);
    if (!v) return;
    preencherViagem({ carrinhaId: v.carrinhaId, cliente: v.cliente, origem: v.origem, destino: v.destino, kmCarregado: v.kmCarregado, kmVazio: v.kmVazio,
      portagens: v.portagens, alimentacao: v.alimentacao, outros: v.outros, tipoPreco: v.tipoPreco, precoKm: v.precoKm, receita: v.tipoPreco === 'fechado' ? v.receita : null,
      horas: v.horas, servico: v.servico, precoHora: v.precoHora, precoBloco: v.precoBloco, kmExtra: v.kmExtra, precoKmExtra: v.precoKmExtra, material: v.material, pesoKg: pesoDe(v), descarga: v.descarga },
    { msg: `↻ Cópia da viagem de ${dataPT(v.data)} (${esc(v.origem || '?')} → ${esc(v.destino || '?')}). Confirme os km e a data e guarde.` });
    aviso('↻ Viagem copiada para hoje — confirme e guarde');
    return;
  }
  if (e.target.id === 'limparFiltroViagens') {
    Object.assign(FiltroV, { txt: '', estado: 'todas', carrinha: '' }); $('#procurarViagem').value = ''; desenharListas(); return;
  }
  const tirar = e.target.closest('[data-anexo-tirar]');
  if (tirar) {
    const v = dados.viagens.find((x) => x.id === $('#formViagens').dataset.editId);
    const a = v?.anexos?.[Number(tirar.dataset.anexoTirar)];
    if (!a || !confirm(`Tirar "${a.tipo}: ${a.nome}" desta viagem?`)) return;
    v.anexos = v.anexos.filter((x) => x !== a);
    if (!a.partilhado) Nuvem.apagarFatura(a.caminho);
    guardar(); desenhar(); desenharAnexosForm(v); aviso('Documento retirado');
    return;
  }
  const fat = e.target.closest('.abrirFatura');
  if (fat) { Nuvem.abrirFatura(dados.viagens.find((x) => x.id === fat.dataset.id)); return; }
  const ed = e.target.closest('.editar');
  if (ed) { editar(ed.dataset.tipo, ed.dataset.id); return; }

  const b = e.target.closest('.apagar');
  if (!b) return;
  const { tipo, id } = b.dataset;
  if (tipo === 'carrinhas') {
    const usada = ['abastecimentos', 'despesas', 'viagens'].some((k) => dados[k].some((x) => x.carrinhaId === id));
    if (!confirm(usada ? 'Esta carrinha tem registos. Apagar a carrinha e os seus abastecimentos? (viagens e despesas ficam guardadas)' : 'Apagar esta carrinha?')) return;
    dados.abastecimentos = dados.abastecimentos.filter((a) => a.carrinhaId !== id);
    ['despesas', 'viagens'].forEach((k) => dados[k].forEach((x) => { if (x.carrinhaId === id) x.carrinhaId = ''; }));
  } else if (!confirm(tipo === 'clientes' ? 'Apagar este cliente? Os orçamentos, as entregas marcadas e o histórico dele também são apagados.' : 'Apagar este registo?')) return;
  if (tipo === 'viagens') {
    const v = dados.viagens.find((x) => x.id === id);
    if (v?.faturaFicheiro) Nuvem.apagarFatura(v.faturaFicheiro);
    (v?.anexos || []).filter((a) => !a.partilhado).forEach((a) => Nuvem.apagarFatura(a.caminho));
  }
  if (tipo === 'guias') { const g = dados.guias.find((x) => x.id === id); if (g?.ficheiro) Nuvem.apagarFatura(g.ficheiro); }
  dados[tipo] = dados[tipo].filter((x) => x.id !== id);
  if (tipo === 'clientes') dados.comercial = dados.comercial.filter((x) => x.clienteId !== id);
  if (FORMS[tipo]?.dataset.editId === id) sairEdicao(FORMS[tipo]);
  guardar(); desenhar(); aviso('Apagado');
});

// Fotos grandes do iPhone ficam com ~1600 px (mais rápido a enviar e a abrir)
async function reduzirFoto(fich) {
  try {
    if (!/^image\/(jpeg|png|heic|heif|webp)/.test(fich.type) || fich.size < 600e3) return fich;
    const bmp = await createImageBitmap(fich);
    const esc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * esc), height: Math.round(bmp.height * esc) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
    return blob && blob.size < fich.size ? new File([blob], fich.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : fich;
  } catch (e) { return fich; }
}
$('#inputFotoEntrega').addEventListener('change', async (e) => {
  const fich = e.target.files[0], id = e.target.dataset.viagem;
  e.target.value = '';
  if (!fich || !id) return;
  const foto = await reduzirFoto(fich);
  Nuvem.enviarAnexos(id, [new File([foto], `entrega-${hojeISO()}.${(foto.name.split('.').pop() || 'jpg')}`, { type: foto.type })], 'Comprovativo de entrega');
});

$('#procurarViagem').addEventListener('input', (e) => { FiltroV.txt = e.target.value; desenharListas(); });
$('#filtroCarrinhaViagens').addEventListener('change', (e) => { FiltroV.carrinha = e.target.value; desenharListas(); });
$('#filtroViagens').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (c) { FiltroV.estado = c.dataset.f; desenharListas(); }
});
// Avisos / botões que abrem as viagens já filtradas (ex: "Por cobrar")
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-filtro-v]');
  if (!t) return;
  Object.assign(FiltroV, { estado: t.dataset.filtroV, txt: '', carrinha: '' });
  $('#procurarViagem').value = '';
  mostrarSub($('[data-subnav="viagens"]'), 'viagens');
  setTimeout(desenharListas, 0);
}, true);

/* ================= Cópias e exportação ================= */
function descarregar(nome, conteudo, tipo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

$$('.btnExportar').forEach((b) => b.addEventListener('click', () => {
  dados.ultimaCopia = new Date().toISOString();
  guardar();
  descarregar(`frota-copia-${hojeISO()}.json`, JSON.stringify(dados, null, 2), 'application/json');
  desenhar();
  aviso('💾 Cópia guardada');
}));

$('#ficheiroImportar').addEventListener('change', async (e) => {
  const ficheiro = e.target.files[0];
  e.target.value = '';
  if (!ficheiro) return;
  try {
    const d = JSON.parse(await ficheiro.text());
    if (!Array.isArray(d.carrinhas)) throw new Error('formato');
    if (!confirm('Isto substitui os dados atuais pelos da cópia. Continuar?')) return;
    dados = normalizar(d);
    guardar(); desenhar(); aviso('✅ Cópia carregada');
  } catch (err) { aviso('❌ Ficheiro inválido'); }
});

// Cópias automáticas de sexta-feira (feitas na base de dados; só o patrão as vê)
const Copias = {
  dono: null,
  async ler() {
    const pode1 = !!Nuvem.user && typeof Equipa !== 'undefined' && !!Equipa.empresa && Equipa.pode('permissoes_gerir');
    $('#caixaCopias').hidden = !pode1; if (!pode1) return;
    $('#listaCopias').innerHTML = '<p class="ajuda">⏳ A ler…</p>';
    const { data, error } = await Nuvem.cliente.from('copias').select('id,criada,registos').eq('empresa_id', Equipa.empresa.id).order('criada', { ascending: false }).limit(26);
    $('#listaCopias').innerHTML = error ? '<p class="ajuda">⚠️ Precisa de internet para ver as cópias.</p>' : !data.length ? '<p class="ajuda">Ainda não há cópias.</p>'
      : data.map((c) => `<div class="item"><div class="info"><div class="titulo">${new Date(c.criada).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })}</div><div class="sub">${num(c.registos)} registos</div></div><button type="button" class="mini" data-copia="${N(c.id)}">⬇️ Descarregar</button></div>`).join('');
  },
  // Passa a cópia da base de dados para o formato do botão "Carregar cópia"
  montar(d) {
    const out = { parametros: { ...(d.empresa?.parametros || {}) }, ultimaCopia: d.criada };
    (d.registos || []).forEach((r) => (out[r.tipo] ||= []).push({ ...r.dados, id: r.id, _por: r.criado_por }));
    (out.comercial || []).forEach((r) => {
      if (r.id === 'com-param') Object.assign(out.parametros, r.params);
      else { const c = (out.clientes || []).find((x) => x.id === r.clienteId); if (c) Object.entries(r).forEach(([k, v]) => { if (!['id', '_por', 'clienteId'].includes(k)) c[k] = v; }); }
    });
    return normalizar(out, true);
  },
  async descarregar(id) {
    aviso('⬇️ A preparar a cópia…');
    const { data, error } = await Nuvem.cliente.from('copias').select('criada,dados').eq('id', id).maybeSingle();
    if (error || !data) { aviso('❌ Não foi possível descarregar a cópia.'); return; }
    descarregar(`frota-copia-${String(data.criada).slice(0, 10)}.json`, JSON.stringify(this.montar({ ...data.dados, criada: data.criada }), null, 2), 'application/json');
  },
};
$('#listaCopias').addEventListener('click', (e) => { const b = e.target.closest('[data-copia]'); if (b) Copias.descarregar(b.dataset.copia); });

function csv(linhas) {
  const dec = (v) => (typeof v === 'number' ? String(Math.round(v * 100) / 100).replace('.', ',') : v);
  return '﻿' + linhas.map((l) => l.map((c) => `"${String(dec(c) ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

function csvViagens() {
  const linhas = [['Data', 'Semana do mês', 'Carrinha', 'Cliente', 'Origem (carga)', 'Destino (descarga)', 'Km carregado', 'Km em vazio',
    'Km total', 'Receita (€)', 'Gasóleo estimado (€)', 'Portagens (€)', 'Alimentação / Estadia (€)', 'Outros (€)', 'Gastos totais (€)',
    'LUCRO / PREJUÍZO (€)', 'Margem (%)', 'Preço por km carregado (€)', 'Preço mínimo (€/km)', 'Avaliação', 'Nº fatura', 'Estado pagamento', 'Notas',
    'Horas', 'Preço por hora (€)', 'Km extra cobrados', 'Material', 'Peso (kg)', 'Descarga', 'Assinado por']];
  dados.viagens.filter((v) => noPeriodo(v.data)).sort((a, b) => a.data.localeCompare(b.data)).forEach((v) => {
    const c = calcViagem(v);
    linhas.push([dataPT(v.data), semanaDoMes(v.data), nomeCarrinha(v.carrinhaId), v.cliente, v.origem, v.destino, N(v.kmCarregado), N(v.kmVazio),
      c.kmTotal, N(v.receita), c.gasoleo, N(v.portagens), N(v.alimentacao), N(v.outros), c.gastos, c.lucro,
      c.margem == null ? '' : c.margem * 100, c.precoKm ?? '', c.minimoKm ?? '', c.aval?.txt || '', v.fatura, v.estado, v.notas,
      c.horas || '', c.precoHora ?? '', N(v.kmExtra) || '', v.material || '', pesoDe(v) || '', v.descarga || '', v.assinatura?.nome || '']);
  });
  return csv(linhas);
}
$('#btnCsvViagens').addEventListener('click', () => descarregar(`viagens-${mes || 'tudo'}.csv`, csvViagens(), 'text/csv;charset=utf-8'));

function csvGastos() {
  const linhas = [['Tipo', 'Data', 'Carrinha', 'Categoria', 'Descrição', 'Km', 'Litros', 'Valor (€)']];
  dados.abastecimentos.filter((a) => noPeriodo(a.data)).forEach((a) =>
    linhas.push(['Abastecimento', dataPT(a.data), nomeCarrinha(a.carrinhaId), 'Gasóleo', '', a.km, a.litros, a.valor]));
  dados.despesas.filter((d) => noPeriodo(d.data)).forEach((d) =>
    linhas.push(['Despesa', dataPT(d.data), nomeCarrinha(d.carrinhaId) || 'Geral', d.categoria, d.descricao, '', '', d.valor]));
  dados.custosFixos.forEach((f) => linhas.push(['Custo fixo', '', '', f.periodo, f.nome, '', '', N(f.valor)]));
  return csv(linhas);
}
$('#btnCsvGastos').addEventListener('click', () => descarregar(`gastos-${mes || 'tudo'}.csv`, csvGastos(), 'text/csv;charset=utf-8'));

function carregarScript(src) {
  return new Promise((ok, falha) => {
    if (document.querySelector(`script[src="${src}"]`) && window.JSZip) return ok();
    const s = Object.assign(document.createElement('script'), { src, onload: ok, onerror: () => falha(new Error('sem internet')) });
    document.head.appendChild(s);
  });
}
let aJuntarZip = false;
async function zipContabilista() {
  if (aJuntarZip) return;
  if (!Nuvem.user) { aviso('Entre na conta para juntar os documentos.'); return; }
  const btn = $('#btnZipContabilista'), txt = btn.textContent;
  aJuntarZip = true; btn.disabled = true; btn.textContent = '⏳ A juntar os documentos…';
  try {
    await carregarScript('lib/jszip.min.js');
    const zip = new window.JSZip(), periodo = mes || 'tudo', usados = new Set(), falharam = [];
    const limpo = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60);
    const nomeUnico = (pasta, base, ext) => { let n = `${pasta}/${base}.${ext}`, i = 2; while (usados.has(n)) n = `${pasta}/${base} (${i++}).${ext}`; usados.add(n); return n; };
    const pedidos = [];
    dados.viagens.filter((v) => noPeriodo(v.data)).sort((a, b) => a.data.localeCompare(b.data)).forEach((v) => {
      const rot = limpo(`${v.data} ${v.cliente || ''} ${v.origem || ''}-${v.destino || ''}`);
      if (v.faturaFicheiro) pedidos.push({ caminho: v.faturaFicheiro, pasta: 'Faturas', base: limpo(`${v.data} ${v.fatura || 'fatura'} ${v.cliente || ''}`) });
      (v.anexos || []).forEach((a) => pedidos.push({ caminho: a.caminho, pasta: 'Documentos das viagens', base: limpo(`${rot} ${a.tipo || 'documento'}`) }));
    });
    let feitos = 0;
    for (const p of pedidos) {
      btn.textContent = `⏳ A juntar ${++feitos} de ${pedidos.length}…`;
      const { data, error } = await Nuvem.cliente.storage.from('faturas').download(p.caminho);
      if (error || !data) { falharam.push(`${p.pasta}/${p.base}`); continue; }
      const ext = (p.caminho.split('.').pop() || 'pdf').toLowerCase().slice(0, 5);
      zip.file(nomeUnico(p.pasta, p.base, ext), data);
    }
    zip.file(`Viagens ${periodo}.csv`, csvViagens());
    zip.file(`Gastos ${periodo}.csv`, csvGastos());
    const emp = (typeof Equipa !== 'undefined' && Equipa.empresa?.nome) || 'Transportes Freitas';
    zip.file('LEIA-ME.txt', `${emp} - documentos de ${mes ? nomeMes(mes) : 'todo o periodo'}\r\n\r\n`
      + `Faturas: PDF das faturas emitidas.\r\nDocumentos das viagens: CMR, contratos, guias e comprovativos de entrega.\r\n`
      + `Viagens / Gastos (.csv): abrem no Excel.\r\n` + (falharam.length ? `\r\nNao foi possivel juntar:\r\n${falharam.join('\r\n')}\r\n` : ''));
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const nome = `contabilista-${periodo}.zip`;
    const ficheiro = new File([blob], nome, { type: 'application/zip' });
    let partilhado = false;
    if (navigator.canShare?.({ files: [ficheiro] })) {
      try { await navigator.share({ files: [ficheiro], title: `Documentos ${mes ? nomeMes(mes) : ''}`.trim() }); partilhado = true; }
      catch (e) { partilhado = e?.name === 'AbortError'; }
    }
    if (!partilhado) descarregar(nome, blob, 'application/zip');
    aviso(`📦 ${pedidos.length - falharam.length} documento${pedidos.length - falharam.length === 1 ? '' : 's'} + Excel no ZIP${falharam.length ? ` (${falharam.length} não se conseguiram juntar)` : ''}`);
  } catch (e) {
    aviso('❌ Não foi possível criar o ZIP: ' + (e.message || e));
  } finally { aJuntarZip = false; btn.disabled = false; btn.textContent = txt; }
}
$('#btnZipContabilista').addEventListener('click', zipContabilista);

$('#btnApagarTudo').addEventListener('click', () => {
  if (!confirm('Apagar TODOS os dados (viagens, abastecimentos, despesas, carrinhas)? Guarde uma cópia antes!')) return;
  if (!confirm('Tem mesmo a certeza? Não dá para desfazer.')) return;
  dados = normalizar({ parametros: dados.parametros, custosFixos: dados.custosFixos });
  guardar(); desenhar(); aviso('Dados apagados');
});

/* ================= Internet (Supabase) ================= */
const Nuvem = {
  cliente: null, user: null, timer: null, aEnviar: false, estado: '', erro: '',
  recuperacao: /type=recovery/.test(location.hash), // veio do link do email de recuperação
  CH_EMAIL: 'frota-ultimo-email',

  configurado() {
    const c = window.FROTA_NUVEM || {};
    return !!(c.url && c.chave);
  },

  arrancou() { document.body.classList.remove('a-arrancar'); },

  async iniciar() {
    if (!this.configurado()) { this.arrancou(); return this.ui(); }
    if (!window.supabase) { this.estado = 'offline'; this.erro = 'Sem ligação à internet.'; this.arrancou(); return this.ui(); }
    this.cliente = window.supabase.createClient(window.FROTA_NUVEM.url, window.FROTA_NUVEM.chave);
    this.cliente.auth.onAuthStateChange((evento, sessao) => {
      const antes = this.user?.id;
      this.user = sessao?.user || null;
      if (evento === 'PASSWORD_RECOVERY') this.recuperacao = true;
      if (this.user?.email) { try { localStorage.setItem(this.CH_EMAIL, this.user.email); } catch (e) { /* */ } }
      if (this.recuperacao && this.user) setTimeout(() => this.mostrarNovaSenha(true), 200);
      if (this.user && this.user.id !== antes) setTimeout(() => Equipa.iniciar(this.user), 0);
      if (this.user && !antes && evento === 'SIGNED_IN') setTimeout(() => Bloqueio.depoisDeEntrar(), 0);
      if (!this.user && antes) Equipa.sairDaEmpresa();
      this.ui(); desenharPainel();
    });
    let sessao = null;
    try { sessao = (await this.cliente.auth.getSession()).data.session; } catch (e) { /* sem rede */ }
    this.user = sessao?.user || null;
    this.ui();
    this.arrancou();
    if (this.user) Equipa.iniciar(this.user);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.sincronizar(); });
    window.addEventListener('online', () => this.sincronizar());
  },

  agendar() {
    if (!this.user) return;
    clearTimeout(this.timer);
    this.estado = 'pendente'; this.ui();
    this.timer = setTimeout(() => this.sincronizar(), 1500);
  },

  async lerRemoto() {
    const { data, error } = await this.cliente.from('frota_dados').select('dados, atualizado').eq('user_id', this.user.id).maybeSingle();
    if (error) throw error;
    return data;
  },

  async enviar() {
    const { error } = await this.cliente.from('frota_dados')
      .upsert({ user_id: this.user.id, dados, atualizado: new Date().toISOString() });
    if (error) throw error;
    Sync.set({ base: dados.alterado, pendente: false, ultima: new Date().toISOString() });
  },

  usarRemoto(remoto) {
    dados = normalizar(remoto.dados);
    guardar(false);
    Sync.set({ base: remoto.dados.alterado || null, pendente: false, ultima: new Date().toISOString() });
    desenhar();
  },

  // Compara o que está aqui com o que está na internet e acerta os dois.
  async sincronizar() {
    if (!this.user || !this.cliente) return;
    if (Equipa.ativa()) return Equipa.sincronizar();
    if (Equipa.aIniciar) return; // ainda a ver se a conta pertence a uma empresa
    if (Equipa.iniciadoPara !== this.user.id) return Equipa.iniciar(this.user);
    if (this.aEnviar) { this.agendar(); return; }
    this.aEnviar = true; this.estado = 'a sincronizar'; this.ui();
    try {
      const remoto = await this.lerRemoto();
      const { base, pendente } = Sync.get();
      const nLocal = dados.viagens.length + dados.abastecimentos.length + dados.despesas.length + dados.carrinhas.length;
      if (!remoto) {
        await this.enviar();
      } else {
        const r = remoto.dados || {};
        const remotoMudou = (r.alterado || null) !== (base || null);
        const nRemoto = ['viagens', 'abastecimentos', 'despesas', 'carrinhas'].reduce((s, k) => s + ((r[k] || []).length), 0);
        if (!remotoMudou) {
          if (pendente) await this.enviar();
        } else if (!pendente || nLocal === 0) {
          this.usarRemoto(remoto);
        } else if (nRemoto === 0) {
          await this.enviar();
        } else if (confirm(`Há dados diferentes neste dispositivo e na internet.\n\n` +
            `Internet: ${(r.viagens || []).length} viagens\nEste dispositivo: ${dados.viagens.length} viagens\n\n` +
            `OK = ficar com os da INTERNET\nCancelar = ficar com os DESTE dispositivo`)) {
          this.usarRemoto(remoto);
        } else {
          await this.enviar();
        }
      }
      this.estado = 'ok'; this.erro = '';
    } catch (e) {
      this.estado = 'erro';
      this.erro = navigator.onLine === false ? 'Sem internet: os dados ficam guardados aqui e são enviados quando houver ligação.'
        : 'Não foi possível sincronizar (' + (e.message || e) + ').';
    } finally {
      this.aEnviar = false; this.ui();
    }
  },

  // ---- Faturas (Supabase Storage, bucket privado "faturas") ----
  async enviarFatura(viagemId, ficheiro) {
    if (!this.user) return;
    const ext = (ficheiro.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
    const caminho = `${Equipa.pasta('faturas')}/${viagemId}-${Date.now()}.${ext}`;
    aviso('📤 A enviar a fatura…');
    const { error } = await this.cliente.storage.from('faturas').upload(caminho, ficheiro, { contentType: ficheiro.type || undefined, upsert: false });
    if (error) { aviso('❌ A fatura não foi enviada: ' + error.message); return; }
    const v = dados.viagens.find((x) => x.id === viagemId);
    if (!v) return;
    const anterior = v.faturaFicheiro;
    v.faturaFicheiro = caminho; v.faturaNome = ficheiro.name;
    guardar(); desenhar(); aviso('📄 Fatura guardada');
    if (anterior && anterior !== caminho) this.apagarFatura(anterior);
  },

  async enviarAnexos(viagemId, ficheiros, tipo) {
    if (!this.user) return;
    aviso(`📤 A enviar ${ficheiros.length > 1 ? ficheiros.length + ' documentos' : 'o documento'}…`);
    const novos = [];
    for (const [i, fich] of ficheiros.entries()) {
      const ext = (fich.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
      const caminho = `${Equipa.pasta('viagens')}/${viagemId}-${Date.now()}-${i}.${ext}`;
      const { error } = await this.cliente.storage.from('faturas').upload(caminho, fich, { contentType: fich.type || undefined, upsert: false });
      if (error) { aviso('❌ Documento não enviado: ' + error.message); continue; }
      novos.push({ caminho, nome: fich.name, tipo, em: hojeISO() });
    }
    const v = dados.viagens.find((x) => x.id === viagemId);
    if (!v || !novos.length) return;
    v.anexos = [...(v.anexos || []), ...novos];
    guardar(); desenhar(); aviso(`📎 ${novos.length > 1 ? novos.length + ' documentos guardados' : tipo + ' guardado'}`);
    if ($('#formViagens').dataset.editId === viagemId) desenharAnexosForm(v);
  },

  async abrirFatura(v) {
    if (!v?.faturaFicheiro) return;
    if (!this.user) { aviso('Entre na conta em ⚙️ Mais para abrir faturas.'); return; }
    const janela = window.open('', '_blank'); // abre já (o iPhone bloqueia janelas abertas depois de esperar)
    const { data, error } = await this.cliente.storage.from('faturas').createSignedUrl(v.faturaFicheiro, 3600);
    if (error || !data?.signedUrl) { janela?.close(); aviso('❌ Não foi possível abrir a fatura.'); return; }
    if (janela) janela.location.href = data.signedUrl; else location.href = data.signedUrl;
  },

  async apagarFatura(caminho) {
    if (this.user && caminho) await this.cliente.storage.from('faturas').remove([caminho]);
  },

  async entrar(email, senha) {
    const { error } = await this.cliente.auth.signInWithPassword({ email, password: senha });
    if (error) aviso(/invalid/i.test(error.message) ? '❌ Email ou palavra-passe errados' : /confirm/i.test(error.message)
      ? '📧 Confirme primeiro o email (veja a caixa de correio)' : '❌ ' + error.message);
  },

  async criar(email, senha) {
    const { data, error } = await this.cliente.auth.signUp({ email, password: senha,
      options: { emailRedirectTo: location.href.split('#')[0] } });
    if (error) return aviso('❌ ' + error.message);
    if (!data.session) alert('Conta criada! Abra o email que recebeu e toque no link de confirmação. Depois volte aqui e toque em Entrar.');
  },

  ultimoEmail() { try { return localStorage.getItem(this.CH_EMAIL) || ''; } catch (e) { return ''; } },

  async esqueci(email) {
    if (!email) { aviso('Escreva primeiro o seu email.'); return; }
    const { error } = await this.cliente.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) {
      aviso(/rate|seconds|limit/i.test(error.message) ? '⏳ Já foi pedido há pouco. Espere uns minutos e tente outra vez.' : '❌ ' + error.message);
      return;
    }
    alert(`📧 Enviámos um email para ${email}.\n\n1. Abra o email (veja também no Spam).\n2. Toque no link "Reset Password".\n` +
      `3. O site abre e pede a nova palavra-passe.\n\nSe não chegar nada em 5 minutos, confirme se o email está certo.`);
  },

  ajudaEmail() {
    const box = $('#ajudaEmail');
    const ultimo = this.ultimoEmail();
    box.innerHTML = (ultimo ? `Neste dispositivo a última conta usada foi <b>${esc(ultimo)}</b>.<br><br>` : '') +
      `Se não se lembrar do email:<br>• Procure no seu email uma mensagem do <b>Supabase</b> ("Confirm your signup"): foi enviada para o email da conta.<br>` +
      `• Ou entre em <b>supabase.com</b> (com o GitHub) → o seu projeto → <b>Authentication → Users</b>: aparecem todos os emails com conta.<br>` +
      `• Se perdeu o acesso ao próprio Gmail, recupere-o primeiro em <b>g.co/recover</b>.`;
    box.hidden = !box.hidden;
    if (ultimo && !$('#nuvemEntrar').elements.email.value) $('#nuvemEntrar').elements.email.value = ultimo;
  },

  mostrarNovaSenha(veioDoEmail) {
    $('#novaSenhaTitulo').textContent = veioDoEmail ? '🔑 Escolha a nova palavra-passe' : '🔑 Mudar palavra-passe';
    $('#nuvemNovaSenha').hidden = false;
    $('#abas button[data-aba="mais"]').click();
    setTimeout(() => { $('#nuvemNovaSenha').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#nuvemNovaSenha').elements.senha.focus(); }, 250);
  },

  async guardarNovaSenha(nova, confirmar) {
    if (nova !== confirmar) { aviso('❌ As duas palavras-passe não são iguais.'); return; }
    const { data: dadosNovos, error } = await this.cliente.auth.updateUser({ password: nova, data: { trocar_senha: false } });
    if (error) {
      aviso(/different|same/i.test(error.message) ? '❌ Tem de ser diferente da anterior.' : /session|auth/i.test(error.message)
        ? '❌ O link expirou. Peça outro em "Esqueci-me da palavra-passe".' : '❌ ' + error.message);
      return;
    }
    this.recuperacao = false;
    if (dadosNovos?.user) this.user = dadosNovos.user;
    $('#nuvemNovaSenha').reset(); $('#nuvemNovaSenha').hidden = true;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    alert('✅ Palavra-passe alterada! Use a nova palavra-passe da próxima vez que entrar (também no ícone do ecrã principal).');
    if (typeof Bloqueio !== 'undefined') Bloqueio.depoisDeEntrar(); // sem PIN (ex: esqueceu-se) → cria um novo
  },

  async sair() {
    if (!confirm('Sair da conta? Os dados continuam guardados na internet e neste dispositivo.')) return;
    await this.cliente.auth.signOut();
    Sync.set({ base: null, pendente: true });
  },

  ui() {
    const cfg = this.configurado();
    // Ecrã de entrada: com a internet ligada (Supabase), é preciso entrar primeiro.
    const precisaEntrar = cfg && !this.user;
    $('#ecraLogin').hidden = !precisaEntrar;
    document.body.classList.toggle('bloqueado', precisaEntrar);
    $('#loginSemRede').hidden = !(precisaEntrar && (!window.supabase || navigator.onLine === false));
    const campoLogin = $('#loginForm').elements.email;
    if (precisaEntrar && !campoLogin.value && document.activeElement !== campoLogin) campoLogin.value = this.ultimoEmail();
    const ultimo = this.ultimoEmail();
    $('#ultimoEmail').hidden = !ultimo || !!this.user;
    $('#ultimoEmail').innerHTML = ultimo ? `Última conta neste dispositivo: <b>${esc(ultimo)}</b>` : '';
    const campoEmail = $('#nuvemEntrar').elements.email;
    if (ultimo && !campoEmail.value && document.activeElement !== campoEmail) campoEmail.value = ultimo;
    if (!this.user) $('#nuvemNovaSenha').hidden = true;
    $('#nuvemSemConfig').hidden = cfg;
    $('#nuvemEntrar').hidden = !cfg || !!this.user;
    $('#nuvemLigado').hidden = !this.user;
    $('#dicasLocal').hidden = !!this.user;
    const ind = $('#estadoNuvem');
    ind.hidden = !cfg;
    if (!cfg) return;
    let icone = '☁️', txt;
    if (!this.user) { icone = '☁️✕'; txt = 'Não tem sessão iniciada: os dados ficam só neste dispositivo.'; }
    else if (this.estado === 'erro' || this.estado === 'offline') { icone = '☁️⚠️'; txt = this.erro; }
    else if (this.estado === 'pendente' || this.estado === 'a sincronizar') { icone = '☁️⏳'; txt = 'A enviar para a internet…'; }
    else { icone = '☁️✓'; const u = Equipa.ativa() ? Equipa.ultima : Sync.get().ultima; txt = 'Tudo guardado na internet' + (u ? ' (' + new Date(u).toLocaleString('pt-PT') + ')' : '') + '.'; }
    ind.textContent = icone; ind.title = txt;
    if (this.user) { $('#nuvemEmail').textContent = this.user.email; $('#nuvemInfo').textContent = txt; }
  },
};

$('#estadoNuvem').addEventListener('click', () => {
  $('#abas button[data-aba="mais"]').click();
  aviso($('#estadoNuvem').title);
});
$('#nuvemEntrar').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  Nuvem.entrar(f.email.trim(), f.senha);
});
$('#nuvemCriar').addEventListener('click', () => {
  const form = $('#nuvemEntrar');
  if (!form.reportValidity()) return;
  Nuvem.criar(form.elements.email.value.trim(), form.elements.senha.value);
});
$('#nuvemEsqueci').addEventListener('click', () => Nuvem.esqueci($('#nuvemEntrar').elements.email.value.trim()));
$('#nuvemSemEmail').addEventListener('click', () => Nuvem.ajudaEmail());
$('#nuvemMudarSenha').addEventListener('click', () => Nuvem.mostrarNovaSenha(false));
$('#novaSenhaCancelar').addEventListener('click', () => { Nuvem.recuperacao = false; $('#nuvemNovaSenha').reset(); $('#nuvemNovaSenha').hidden = true; });
$('#nuvemNovaSenha').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  Nuvem.guardarNovaSenha(f.senha, f.confirmar);
});
$('#nuvemSync').addEventListener('click', () => Nuvem.sincronizar());
$('#loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  if (!Nuvem.cliente) { aviso('📶 Sem internet. Ligue-se e tente de novo.'); return; }
  Nuvem.entrar(f.email.trim(), f.senha);
});
$('#loginCriar').addEventListener('click', () => {
  const form = $('#loginForm');
  if (!form.reportValidity()) return;
  if (!Nuvem.cliente) { aviso('📶 Sem internet. Ligue-se e tente de novo.'); return; }
  Nuvem.criar(form.elements.email.value.trim(), form.elements.senha.value);
});
$('#loginEsqueci').addEventListener('click', () => Nuvem.cliente && Nuvem.esqueci($('#loginForm').elements.email.value.trim()));
$('#nuvemSair').addEventListener('click', () => Nuvem.sair());

// (o arranque — desenhar() e Nuvem.iniciar() — está no fim de equipa.js)

// Permite abrir o site sem internet (cópia guardada no dispositivo).
/* ================= Atualização automática ================= */
// Tem de ser igual ao número de CACHE em sw.js. O telemóvel guarda a página aberta durante dias:
// ao voltar ao site, compara com a internet e abre a versão nova.
const VERSAO = 47;
let porGuardar = false; // há texto escrito num formulário
document.addEventListener('input', (e) => { if (e.isTrusted && e.target.closest('form')) porGuardar = true; }, true);
document.addEventListener('submit', () => { porGuardar = false; }, true);
async function verVersao(aPedido = false) {
  try {
    const n = Number((await (await fetch('sw.js?ver=' + Date.now(), { cache: 'no-store' })).text()).match(/freitas-v(\d+)/)?.[1]);
    if (!(n > VERSAO)) { if (aPedido) aviso(`✅ Já tem a versão mais recente (${VERSAO})`); return; }
    let tentada = 0; try { tentada = Number(sessionStorage.getItem('frota-versao')); } catch (e) { /* */ }
    if (!aPedido && (porGuardar || tentada === n)) { $('#novaVersao').hidden = false; return; }
    try { sessionStorage.setItem('frota-versao', n); } catch (e) { /* */ }
    location.reload();
  } catch (e) { if (aPedido) aviso('Sem internet. Tente mais tarde.'); }
}
$('#numVersao').textContent = `Versão ${VERSAO}`;
$('#btnVersao').addEventListener('click', () => verVersao(true));
$('#novaVersao').addEventListener('click', () => location.reload());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') verVersao(); });
if (location.protocol.startsWith('http')) setTimeout(verVersao, 2500);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// Os dados da empresa guardam-se ao escrever: o formulário nunca é enviado
$('#formEmpresaDados').addEventListener('submit', (e) => e.preventDefault());
