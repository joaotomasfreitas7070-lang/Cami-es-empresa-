'use strict';
/* =====================================================================
   Equipa: empresa, pessoas, papéis e permissões, férias e folgas,
   problemas das carrinhas. Sincroniza registo a registo com a tabela
   "registos" do Supabase (várias pessoas podem trabalhar ao mesmo tempo).
   As regras de quem vê/altera o quê estão também na base de dados
   (supabase/equipa.sql), por isso não dependem só deste ecrã.
   ===================================================================== */

const PAPEIS = {
  patrao: 'Patrão', rh: 'Recursos Humanos', contabilidade: 'Contabilidade', logistica: 'Logística / Tráfego',
  condutor: 'Condutor', mecanico: 'Mecânico', marketing: 'Marketing',
};
const PERMISSOES = [
  ['financeiro', 'Ver resultados, lucro, custos fixos, parâmetros e todas as despesas'],
  ['precos', 'Ver e definir preços, receitas, pagamentos e faturas das viagens'],
  ['viagens_registar', 'Registar as suas viagens'],
  ['viagens_ver_todas', 'Ver as viagens de todos'],
  ['viagens_editar_todas', 'Alterar as viagens de todos'],
  ['abastecimentos_registar', 'Registar abastecimentos'],
  ['abastecimentos_todos', 'Ver e alterar os abastecimentos de todos'],
  ['despesas_registar', 'Registar despesas'],
  ['carrinhas_gerir', 'Gerir as carrinhas (datas, revisões)'],
  ['ocorrencias_gerir', 'Tratar os problemas das carrinhas'],
  ['ferias_aprovar', 'Aprovar férias e folgas'],
  ['pessoas_gerir', 'Adicionar, alterar e remover pessoas'],
  ['avisos_aniversarios', 'Ser avisado dos aniversários (1 dia antes e no dia)'],
  ['avisos_ferias', 'Ser avisado das férias da equipa (1 semana antes)'],
  ['salarios', 'Ver e processar salários (fichas, recibos, mapa) — dados sensíveis'],
  ['clientes', 'Gerir a lista de clientes'],
  ['escalas_gerir', 'Fazer as escalas e turnos'],
  ['guias_pedir', 'Pedir guias de transporte (dizer a carga)'],
  ['guias_fazer', 'Fazer as guias de transporte (anexar o PDF)'],
  ['guias_ver_todas', 'Ver as guias de todos os condutores'],
  ['mensagens_enviar', 'Enviar mensagens à equipa (app, email, SMS)'],
  ['ponto_gerir', 'Ver e gerir o ponto (horas) de todos, aprovar correções'],
];
const TIPOS_SYNC = ['carrinhas', 'viagens', 'abastecimentos', 'despesas', 'custosFixos', 'ferias', 'ocorrencias',
  'salarios', 'processamentos', 'clientes', 'escalas', 'guias', 'mensagens', 'ponto'];
// Só existem na base de dados depois da atualização 8 (supabase/equipa-8.sql)
const TIPOS_V8 = ['comercial', 'verificacoes'];
// Nº interno da pessoa (ex: Nº 007)
const numInterno = (m) => (m?.numero_interno ? 'Nº ' + String(m.numero_interno).padStart(3, '0') : '');
const URGENCIA = { baixa: ['ok', '🟢 Pode trabalhar'], media: ['medio', '🟠 Ver em breve'], alta: ['mau', '🔴 Parada'] };
const ESTADO_OC = { Aberto: ['mau', 'Por resolver'], 'Em reparação': ['medio', '🔧 Em reparação'], Resolvido: ['ok', '✓ Resolvido'] };
const ESTADO_FER = { Pendente: ['medio', '⏳ À espera'], Aprovado: ['ok', '✓ Aprovado'], Recusado: ['mau', '✕ Recusado'], Cancelado: ['neutro', 'Cancelado'] };

/* ---------- Utilitários ---------- */
// JSON com as chaves ordenadas (a base de dados reordena as chaves; assim as comparações não falham).
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort()
      .map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  return JSON.stringify(v === undefined ? null : v);
}
const limpo = (r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => k[0] !== '_' && v !== undefined));
/* Preços à parte: com a atualização 8, os orçamentos, os preços dos clientes e a tabela de preços
   viajam num registo "comercial" que a base de dados só entrega a quem pode ver preços.
   No dispositivo de quem pode, voltam a ser juntos à ficha do cliente e aos parâmetros. */
const Privado = {
  CLIENTE: ['orcamentos', 'precoHora', 'precoHabitual'],
  PARAM: ['ordenado', 'precoHoraRegular', 'precoHoraPontual', 'precoMeioDia', 'precoDia', 'precoKmExtra', 'precoObjetivo', 'objetivoHora'],
  ativo: (st) => !!st.v8 && !st.juntar && Equipa.pode('precos') && Equipa.pode('clientes'),
  sem: (o, ks) => Object.fromEntries(Object.entries(o).filter(([k]) => !ks.includes(k))),
  so: (o, ks) => Object.fromEntries(ks.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])),
  // o que se envia de cada registo
  paraEnviar(tipo, r, st) { const d = limpo(r); return tipo === 'clientes' && this.ativo(st) ? this.sem(d, this.CLIENTE) : d; },
  parametros(st) { return st.v8 && !st.juntar ? this.sem(dados.parametros, this.PARAM) : dados.parametros; },
  guardar(id, novo) {
    const k = dados.comercial.findIndex((x) => x.id === id), ant = k >= 0 ? dados.comercial[k] : null;
    const rec = { ...(ant ? limpo(ant) : {}), ...novo, id };
    if (ant && canon(limpo(ant)) === canon(rec)) return;
    if (ant) dados.comercial[k] = { ...rec, _por: ant._por }; else dados.comercial.push(rec);
  },
  separar(st) {
    if (!st.v8 || st.juntar) return;
    if (this.ativo(st)) dados.clientes.forEach((c) => {
      const p = this.so(c, this.CLIENTE), id = 'com-' + c.id;
      (c.historico || []).forEach((h) => { if (/^Orçamento .+ enviado \(.*€.*\)$/.test(h.texto || '')) h.texto = h.texto.replace(/ \(.*\)$/, ''); });
      if (Object.values(p).some((v) => v != null && !(Array.isArray(v) && !v.length)) || dados.comercial.some((x) => x.id === id)) this.guardar(id, { clienteId: c.id, ...structuredClone(p) });
    });
    if (Equipa.pode('financeiro') && Equipa.pode('precos')) this.guardar('com-param', { params: this.so(dados.parametros, this.PARAM) });
  },
  juntar(st) {
    const por = new Map(dados.clientes.map((c) => [c.id, c]));
    dados.comercial.forEach((r) => { const c = por.get(r.clienteId); if (!c) return;
      const p = structuredClone(this.so(r, this.CLIENTE));
      // Na primeira vez, um orçamento que só exista neste dispositivo não se perde
      if (st.juntar && c.orcamentos) p.orcamentos = [...(p.orcamentos || []), ...c.orcamentos.filter((o) => !(p.orcamentos || []).some((x) => x.id === o.id))];
      Object.assign(c, p); });
    const p = dados.comercial.find((r) => r.id === 'com-param')?.params;
    if (p) {
      const intacto = canon(dados.parametros) === st.baseParam;
      Object.assign(dados.parametros, p);
      if (intacto) st.baseParam = canon(dados.parametros);
    }
  },
};
const erroDeRede = (e) => !e?.code || /fetch|network|load failed/i.test(e.message || '');
// "2026-11-25T22:10:00.123456+00:00" → Date (o Safari não lê 6 casas decimais)
const lerData = (s) => new Date(String(s).replace(/(\.\d{3})\d+/, '$1'));
const DIAS_SEMANA_CURTO = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const iniciais = (n) => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

// Feriados nacionais de Portugal (fixos + Sexta-feira Santa e Corpo de Deus).
function pascoa(a) {
  const f = Math.floor, G = a % 19, C = f(a / 100);
  const H = (C - f(C / 4) - f((8 * C + 13) / 25) + 19 * G + 15) % 30;
  const I = H - f(H / 28) * (1 - f(29 / (H + 1)) * f((21 - G) / 11));
  const J = (a + f(a / 4) + I + 2 - C + f(C / 4)) % 7, L = I - J;
  const m = 3 + f((L + 40) / 44), d = L + 28 - 31 * f(m / 4);
  return Date.UTC(a, m - 1, d);
}
const _feriados = {};
function feriados(ano) {
  if (_feriados[ano]) return _feriados[ano];
  const s = new Set(['01-01', '04-25', '05-01', '06-10', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'].map((d) => `${ano}-${d}`));
  const p = pascoa(ano), dia = 864e5;
  [p - 2 * dia, p + 60 * dia].forEach((t) => s.add(new Date(t).toISOString().slice(0, 10)));
  return (_feriados[ano] = s);
}
function diasUteis(ini, fim) {
  if (!ini || !fim || fim < ini) return 0;
  let n = 0;
  const d = new Date(ini + 'T00:00:00Z'), f = new Date(fim + 'T00:00:00Z');
  for (let i = 0; d <= f && i < 400; i++, d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10), dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !feriados(d.getUTCFullYear()).has(iso)) n++;
  }
  return n;
}
const sobrepoe = (a, b) => a.inicio <= b.fim && b.inicio <= a.fim;

// Documentos de condução de cada pessoa
const DOCS_PESSOA = [['carta_validade', 'Carta de condução'], ['cqm_validade', 'CAM / carta de qualificação'], ['tacografo_validade', 'Cartão de tacógrafo'], ['exame_medico_validade', 'Exame médico']];
// Os erros do Storage não trazem código: aqui só conta como falta de rede se for mesmo
const semRede = (e) => navigator.onLine === false || /fetch|network|load failed/i.test(e?.message || '');
// Fotos opcionais que cada pessoa pode guardar (a chave é o início do nome do ficheiro)
const FOTOS_DOCS = [
  ['cc_frente', 'Cartão de Cidadão: frente', 'opcional'], ['cc_verso', 'Cartão de Cidadão: verso', 'opcional'],
  ['carta_frente', 'Carta de condução: frente', 'opcional'], ['carta_verso', 'Carta de condução: verso', 'opcional'],
  ['saude_europa', 'Cartão Europeu de Seguro de Doença', 'opcional · útil nas viagens a Espanha'],
  ['iban', 'Comprovativo de IBAN', 'opcional · para receber o ordenado'],
  ['aptidao', 'Ficha de aptidão (medicina do trabalho)', 'opcional · só a folha que diz "apto"'],
  ['outro', 'Outros documentos', 'opcional · pode juntar vários'],
];
// Passa a foto a JPEG com 2000 px no máximo: fica leve, legível e sem a localização
async function fotoDocJpeg(f) {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const e = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.naturalWidth * e), height: Math.round(img.naturalHeight * e) });
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    if (!b) throw new Error('foto');
    return b;
  } finally { URL.revokeObjectURL(url); }
}
function estadoDocsPessoa(m, limite = 60) {
  const hoje = new Date(hojeISO() + 'T00:00:00');
  return DOCS_PESSOA.filter(([k]) => m?.[k]).map(([k, nome]) => {
    const dias = Math.round((new Date(String(m[k]).slice(0, 10) + 'T00:00:00') - hoje) / 864e5);
    const cls = dias < 0 ? 'mau' : dias <= 30 ? 'medio' : 'ok';
    const txt = dias < 0 ? `${nome} expirou` : dias === 0 ? `${nome} termina hoje` : dias <= limite ? `${nome} termina em ${dias} dia${dias === 1 ? '' : 's'}` : `${nome} até ${dataPT(String(m[k]).slice(0, 10))}`;
    return { campo: k, nome, dias, cls, txt, alerta: dias <= limite };
  });
}

// Telemóvel: aceita "912 345 678", "+351 912345678", números estrangeiros…
const soDigitos = (t) => String(t || '').replace(/[\s().-]/g, '');
const telValido = (t) => /^\+?\d{9,15}$/.test(soDigitos(t));
const telWhatsApp = (t) => { const d = soDigitos(t).replace(/^\+/, ''); return d.length === 9 ? '351' + d : d; };
const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const diaMes = (iso) => (iso ? `${Number(String(iso).slice(8, 10))} ${MESES_CURTOS[Number(String(iso).slice(5, 7)) - 1]}` : '');
// Quantos dias faltam para o próximo aniversário de uma data (0 = hoje) e quantos anos faz.
function proximoAniversario(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  const hoje = new Date(hojeISO() + 'T00:00:00');
  const naData = (ano) => {
    const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
    return new Date(ano, m - 1, m === 2 && d === 29 && !bissexto ? 28 : d);
  };
  let ano = hoje.getFullYear(), prox = naData(ano);
  if (prox < hoje) prox = naData(++ano);
  return { dias: Math.round((prox - hoje) / 864e5), anos: ano - y };
}
function idade(iso) {
  if (!iso) return null;
  const p = proximoAniversario(iso);
  return p.dias === 0 ? p.anos : p.anos - 1;
}

/* ---------- Módulo ---------- */
const Equipa = {
  user: null, empresa: null, eu: null, membros: [], papeis: {},
  aIniciar: false, aSync: false, timer: null, relogio: null, ultima: null, iniciadoPara: null, filtroOc: 'abertos',

  cli() { return Nuvem.cliente; },
  userId() { return this.empresa ? this.user?.id : undefined; },
  ativa() { return !!this.empresa; },

  /* ----- Permissões ----- */
  pode(p) {
    if (!this.empresa) return true;
    if (!this.eu) return false;
    if (this.eu.papel === 'patrao') return true;
    return (this.papeis[this.eu.papel] || []).includes(p);
  },
  meu(r) { return !r?._por || r._por === this.user?.id; },
  meuTurno(t) { return !!t && (t.userId === this.user?.id || (!!this.eu && t.membroId === this.eu.id)); },
  podeEditar(tipo, r) {
    if (!this.empresa) return true;
    const meu = this.meu(r);
    switch (tipo) {
      case 'viagens': return this.pode('viagens_editar_todas') || (meu && this.pode('viagens_registar'));
      case 'abastecimentos': return this.pode('abastecimentos_todos') || (meu && this.pode('abastecimentos_registar'));
      case 'despesas': return this.pode('financeiro') || (meu && this.pode('despesas_registar'));
      case 'carrinhas': return this.pode('carrinhas_gerir');
      case 'ocorrencias': return this.gereProblemas() || (meu && r.estado === 'Aberto');
      case 'ferias': return this.pode('ferias_aprovar') || (meu && r.estado === 'Pendente');
      case 'salarios': case 'processamentos': return this.pode('salarios');
      case 'clientes': return this.pode('clientes');
      case 'escalas': return this.pode('escalas_gerir');
      case 'mensagens': return this.pode('mensagens_enviar');
      case 'ponto': return this.pode('ponto_gerir');
      case 'guias': return this.pode('guias_fazer') || ((meu || this.pode('guias_ver_todas')) && this.pode('guias_pedir') && (r?.estado || 'Pedida') === 'Pedida');
      default: return this.pode('financeiro');
    }
  },
  gereProblemas() { return this.pode('ocorrencias_gerir') || this.pode('carrinhas_gerir'); },
  nomeDe(uid) {
    if (!uid || uid === this.user?.id) return this.eu?.nome || 'Eu';
    return this.membros.find((m) => m.user_id === uid)?.nome || 'Ex-membro';
  },
  autor(r) { return this.empresa && r && !this.meu(r) ? '👤 ' + esc(this.nomeDe(r._por)) : ''; },
  pasta(sub) { return this.empresa ? `${this.empresa.id}/${sub}` : Nuvem.user.id; },

  /* ----- Guardar no dispositivo ----- */
  chave(tipo) { return `frota-${tipo}-${this.empresa.id}`; },
  lerEstado() { try { return JSON.parse(localStorage.getItem(this.chave('sync'))) || {}; } catch (e) { return {}; } },
  gravarEstado(st) { try { localStorage.setItem(this.chave('sync'), JSON.stringify(st)); } catch (e) { /* */ } },
  gravarContexto() {
    try {
      localStorage.setItem('frota-contexto-' + this.user.id,
        JSON.stringify({ empresa: this.empresa, eu: this.eu, membros: this.membros, papeis: this.papeis }));
    } catch (e) { /* */ }
  },
  lerContexto(uid) { try { return JSON.parse(localStorage.getItem('frota-contexto-' + uid)); } catch (e) { return null; } },
  abrirCache() {
    CHAVE_ATUAL = this.chave('emp');
    let d = null;
    try { d = JSON.parse(localStorage.getItem(CHAVE_ATUAL)); } catch (e) { /* */ }
    dados = normalizar(d, true);
    if (!d) dados.parametros = { ...PARAMETROS_BASE, ...(this.empresa.parametros || {}) };
  },

  /* ----- Entrar / sair ----- */
  async iniciar(user) {
    if (this.iniciadoPara === user.id) { if (this.empresa) this.sincronizar(); return; }
    this.iniciadoPara = user.id; this.user = user; this.aIniciar = true;
    let membros;
    try {
      await this.cli().rpc('aceitar_convites');
      const { data, error } = await this.cli().from('membros').select('*').eq('user_id', user.id);
      if (error) throw error;
      membros = data || [];
    } catch (e) {
      this.aIniciar = false;
      // Sem internet: abre a última empresa usada neste dispositivo.
      const ctx = this.lerContexto(user.id);
      if (ctx?.empresa) {
        Object.assign(this, { empresa: ctx.empresa, eu: ctx.eu, membros: ctx.membros || [], papeis: ctx.papeis || {} });
        this.abrirCache();
        Nuvem.estado = 'erro'; Nuvem.erro = 'Sem internet: os dados ficam guardados aqui e são enviados quando houver ligação.';
        this.ligarRelogio();
      } else if (e?.code === '42P01' || e?.code === 'PGRST202' || e?.code === 'PGRST205') {
        // As tabelas da equipa ainda não foram criadas no Supabase: continua como antes.
        Nuvem.sincronizar();
      } else {
        this.iniciadoPara = null; // falhou a ligação: tenta outra vez na próxima sincronização
      }
      desenhar(); Nuvem.ui();
      return;
    }
    this.aIniciar = false;
    if (!membros.length) {
      if (this.empresa) this.sairDaEmpresa(true);
      desenhar();
      Nuvem.sincronizar(); // conta pessoal (sem empresa), como antes
      return;
    }
    let preferida = null;
    try { preferida = localStorage.getItem('frota-empresa-' + user.id); } catch (e) { /* */ }
    await this.entrar(membros.find((m) => m.empresa_id === preferida) || membros[0]);
  },

  async entrar(m) {
    this.empresa = { id: m.empresa_id }; this.eu = m;
    try { localStorage.setItem('frota-empresa-' + this.user.id, m.empresa_id); } catch (e) { /* */ }
    try { if (!(await this.carregarEquipa())) return; } catch (e) { /* sem rede: segue com o que houver */ }
    this.abrirCache();
    desenhar();
    this.ligarRelogio();
    await this.sincronizar();
  },

  ligarRelogio() {
    // vê as alterações dos colegas (pedidos de férias, problemas…) de minuto a minuto
    if (!this.relogio) this.relogio = setInterval(() => { if (document.visibilityState === 'visible') this.sincronizar(); }, 60000);
  },

  sairDaEmpresa(apagarCache = true) {
    clearInterval(this.relogio); this.relogio = null; clearTimeout(this.timer);
    if (apagarCache && this.empresa) {
      ['emp', 'sync'].forEach((t) => { try { localStorage.removeItem(this.chave(t)); } catch (e) { /* */ } });
      try { if (this.user) localStorage.removeItem('frota-contexto-' + this.user.id); } catch (e) { /* */ }
    }
    Object.assign(this, { empresa: null, eu: null, membros: [], papeis: {}, iniciadoPara: null, user: Nuvem.user });
    CHAVE_ATUAL = CHAVE;
    dados = carregar();
    desenhar(); Nuvem.ui();
  },

  // A base de dados só manda os dados pessoais dos colegas a quem os pode ver
  async lerMembros(e) {
    const r = await this.cli().rpc('equipa_lista', { e });
    return r.error?.code === 'PGRST202' ? this.cli().from('membros').select('*').eq('empresa_id', e) : r;
  },
  async carregarEquipa() {
    const e = this.empresa.id;
    const [m, p, emp] = await Promise.all([
      this.lerMembros(e),
      this.cli().from('papeis_permissoes').select('*').eq('empresa_id', e),
      this.cli().from('empresas').select('*').eq('id', e).maybeSingle(),
    ]);
    for (const r of [m, p, emp]) if (r.error) throw r.error;
    this.membros = (m.data || []).sort((a, b) => a.nome.localeCompare(b.nome));
    this.papeis = Object.fromEntries((p.data || []).map((x) => [x.papel, x.permissoes || []]));
    this.eu = this.membros.find((x) => x.user_id === this.user.id) || null;
    if (!this.eu || !emp.data) {
      aviso('Já não pertence a esta empresa.');
      this.sairDaEmpresa(true);
      Nuvem.sincronizar();
      return false;
    }
    this.empresa = emp.data;
    this.gravarContexto();
    return true;
  },

  async criarEmpresa(nome, meuNome) {
    if (!Nuvem.user) { aviso('Entre primeiro na sua conta.'); return; }
    await Nuvem.sincronizar(); // garante que os dados pessoais estão atualizados
    const { data: id, error } = await this.cli().rpc('criar_empresa', { p_nome: nome, p_meu_nome: meuNome, p_parametros: dados.parametros });
    if (error) {
      aviso(/function|schema/i.test(error.message) ? '❌ Falta correr o ficheiro equipa.sql no Supabase.' : '❌ ' + error.message);
      return;
    }
    // Os dados que já existiam passam para a empresa (são enviados na primeira sincronização).
    try { localStorage.setItem(`frota-emp-${id}`, JSON.stringify(dados)); } catch (e) { /* */ }
    this.iniciadoPara = null;
    await this.iniciar(Nuvem.user);
    aviso('🎉 Empresa criada! Agora adicione as pessoas em Equipa → Pessoas.');
  },

  /* ----- Sincronização ----- */
  agendar() {
    clearTimeout(this.timer);
    Nuvem.estado = 'pendente'; Nuvem.ui();
    this.timer = setTimeout(() => this.sincronizar(), 1500);
  },

  async sincronizar() {
    if (!this.empresa || !Nuvem.user || !this.cli()) return;
    if (this.aSync) { this.agendar(); return; }
    this.aSync = true; Nuvem.estado = 'a sincronizar'; Nuvem.ui();
    let mudou = false;
    try {
      const papelAntes = canon([this.eu?.papel, this.papeis[this.eu?.papel] || []]);
      if (!(await this.carregarEquipa())) return;
      let st = this.lerEstado();
      const perm = canon([this.eu.papel, this.papeis[this.eu.papel] || []]);
      if (st.perm !== perm) {
        // Primeira vez, ou mudou o papel/permissões: recomeça a partir do que está na internet.
        if (st.perm) { [...TIPOS_SYNC, ...TIPOS_V8].forEach((t) => { dados[t] = []; }); mudou = true; }
        st = { perm, cursor: null, base: {}, baseParam: null };
      }
      if (papelAntes !== perm) mudou = true;
      if (!st.v8) {
        const { data: versao, error: semVersao } = await this.cli().rpc('versao_base');
        this.v8 = semVersao?.code === 'PGRST202' ? false : undefined;
        // Primeira vez com a atualização 8: recebe tudo antes de separar os preços
        if (!semVersao && N(versao) >= 8) { st.v8 = true; st.juntar = true; st.cursor = null; }
      }
      if (st.v8) this.v8 = true;
      mudou = (await this.enviar(st)) || mudou;
      mudou = (await this.receber(st)) || mudou;
      if (st.juntar) { delete st.juntar; st.forcarParam = true; mudou = true; setTimeout(() => this.agendar(), 0); }
      const trocou = !st.juntar && passarParaCarrinhas();
      if (trocou) { mudou = true; setTimeout(() => { this.agendar(); aviso('🚐 Parâmetros mudados para carrinhas'); }, 0); }
      this.gravarEstado(st);
      guardar(false);
      this.ultima = new Date().toISOString();
      Nuvem.estado = 'ok'; Nuvem.erro = '';
    } catch (e) {
      Nuvem.estado = 'erro';
      Nuvem.erro = navigator.onLine === false ? 'Sem internet: os dados ficam guardados aqui e são enviados quando houver ligação.'
        : 'Não foi possível sincronizar (' + (e.message || e) + ').';
    } finally {
      this.aSync = false;
      Nuvem.ui();
      if (mudou) desenhar(); else this.desenhar();
    }
  },

  // Envia o que mudou neste dispositivo desde a última sincronização.
  async enviar(st) {
    const e = this.empresa.id;
    let recusados = 0, mudou = false;
    Privado.separar(st);
    for (const tipo of st.v8 && !st.juntar ? [...TIPOS_SYNC, ...TIPOS_V8] : TIPOS_SYNC) {
      const base = (st.base[tipo] ||= {});
      const atuais = dados[tipo] || [];
      const ids = new Set();
      const linhas = [];
      atuais.forEach((r) => {
        ids.add(r.id);
        const d = Privado.paraEnviar(tipo, r, st), j = canon(d);
        if (base[r.id] !== j) linhas.push({ row: { empresa_id: e, id: r.id, tipo, dados: d, apagado: false }, j });
      });
      Object.keys(base).forEach((id) => {
        if (!ids.has(id)) linhas.push({ row: { empresa_id: e, id, tipo, dados: JSON.parse(base[id]), apagado: true }, j: null });
      });
      if (!linhas.length) continue;
      const aceite = (l) => { if (l.row.apagado) delete base[l.row.id]; else base[l.row.id] = l.j; };
      for (let i = 0; i < linhas.length; i += 400) {
        const lote = linhas.slice(i, i + 400);
        const { error } = await this.cli().from('registos').upsert(lote.map((l) => l.row), { onConflict: 'empresa_id,id' });
        if (!error) { lote.forEach(aceite); continue; }
        if (erroDeRede(error)) throw error;
        // Algum registo foi recusado (sem permissão): envia um a um e repõe os recusados.
        for (const l of lote) {
          const r = await this.cli().from('registos').upsert([l.row], { onConflict: 'empresa_id,id' });
          if (!r.error) { aceite(l); continue; }
          if (erroDeRede(r.error)) throw r.error;
          recusados++; mudou = true;
          const lista = dados[tipo], k = lista.findIndex((x) => x.id === l.row.id);
          if (base[l.row.id]) {
            const original = { ...JSON.parse(base[l.row.id]), id: l.row.id };
            if (k >= 0) lista[k] = { ...original, _por: lista[k]._por }; else lista.push(original);
          } else if (k >= 0) lista.splice(k, 1);
        }
      }
    }
    // Parâmetros (preço objetivo, reserva, ordenado…) ficam na empresa.
    const jp = canon(dados.parametros);
    if (!st.juntar && (st.baseParam !== jp || st.forcarParam) && this.pode('financeiro')) {
      const paramEnviar = { ...Privado.parametros(st) };
      const { error } = await this.cli().from('empresas').update({ parametros: paramEnviar }).eq('id', e);
      if (error) { if (erroDeRede(error)) throw error; } else { st.baseParam = jp; delete st.forcarParam; this.empresa.parametros = paramEnviar; }
    }
    if (recusados) aviso(`⛔ Sem permissão para alterar ${recusados} registo${recusados > 1 ? 's' : ''}. Ficou como estava.`);
    return mudou;
  },

  // Recebe o que os outros mudaram (só o que esta pessoa pode ver).
  async receber(st) {
    const e = this.empresa.id;
    let mudou = false;
    let desde = st.cursor ? new Date(new Date(st.cursor).getTime() - 120000).toISOString() : '1970-01-01T00:00:00Z';
    for (let pagina = 0; pagina < 50; pagina++) {
      const { data, error } = await this.cli().from('registos').select('id,tipo,dados,apagado,criado_por,atualizado')
        .eq('empresa_id', e).gt('atualizado', desde).order('atualizado', { ascending: true }).limit(1000);
      if (error) throw error;
      Privado.separar(st); // guarda o que foi escrito enquanto se esperava pela internet
      for (const row of data) {
        if (!TIPOS_SYNC.includes(row.tipo) && !(st.v8 && TIPOS_V8.includes(row.tipo))) continue;
        const lista = (dados[row.tipo] ||= []), base = (st.base[row.tipo] ||= {});
        const k = lista.findIndex((x) => x.id === row.id);
        const local = k >= 0 ? lista[k] : null;
        const pendente = local ? canon(Privado.paraEnviar(row.tipo, local, st)) !== base[row.id] : base[row.id] !== undefined;
        const quando = lerData(row.atualizado).toISOString();
        if (!st.cursor || quando > st.cursor) st.cursor = quando;
        if (pendente) continue; // há uma alteração deste dispositivo por enviar: ganha a mais recente
        if (row.apagado) {
          if (k >= 0) { lista.splice(k, 1); mudou = true; }
          delete base[row.id];
        } else {
          const j = canon(row.dados);
          if (base[row.id] !== j || !local || local._por !== row.criado_por) mudou = true;
          const novo = { ...row.dados, id: row.id, _por: row.criado_por };
          if (k >= 0) lista[k] = novo; else lista.push(novo);
          base[row.id] = j;
        }
      }
      if (st.v8) Privado.juntar(st);
      if (data.length < 1000) break;
      desde = data[data.length - 1].atualizado;
    }
    // Parâmetros da empresa
    const remotos = { ...PARAMETROS_BASE, ...(this.empresa.parametros || {}), ...(st.v8 ? dados.comercial.find((r) => r.id === 'com-param')?.params || {} : {}) };
    const rp = canon(remotos), lp = canon(dados.parametros);
    if (lp !== rp && (st.baseParam == null || lp === st.baseParam || !this.pode('financeiro'))) {
      dados.parametros = remotos; mudou = true;
    }
    if (lp === st.baseParam || st.baseParam == null || !this.pode('financeiro')) st.baseParam = rp;
    return mudou;
  },

  /* ----- Ficheiros (fotos dos problemas) ----- */
  async enviarFoto(id, ficheiro) {
    if (!Nuvem.user) return;
    const ext = (ficheiro.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
    const caminho = `${this.pasta('ocorrencias')}/${id}-${Date.now()}.${ext}`;
    aviso('📤 A enviar a foto…');
    const { error } = await this.cli().storage.from('faturas').upload(caminho, ficheiro, { contentType: ficheiro.type || undefined, upsert: false });
    if (error) { aviso('❌ A foto não foi enviada: ' + error.message); return; }
    const o = dados.ocorrencias.find((x) => x.id === id);
    if (!o) return;
    o.foto = caminho;
    guardar(); desenhar(); aviso('📷 Foto enviada');
  },
  async abrirFicheiro(caminho) {
    if (!caminho || !Nuvem.user) return;
    const janela = window.open('', '_blank'); // o iPhone bloqueia janelas abertas depois de esperar
    const { data, error } = await this.cli().storage.from('faturas').createSignedUrl(caminho, 3600);
    if (error || !data?.signedUrl) { janela?.close(); aviso('❌ Não foi possível abrir o ficheiro.'); return; }
    if (janela) janela.location.href = data.signedUrl; else location.href = data.signedUrl;
  },

  /* ----- Guias de transporte ----- */
  minhaGuia(g) { return !!g && (g.userId === this.user?.id || (!!this.eu && g.membroId === this.eu.id)); },
  guiasVisiveis() {
    const todas = this.pode('guias_fazer') || this.pode('guias_ver_todas');
    return (dados.guias || []).filter((g) => todas || this.minhaGuia(g) || this.meu(g));
  },
  guiasPorFazer() { return (dados.guias || []).filter((g) => g.estado !== 'Pronta'); },
  async enviarGuia(id, ficheiro, numero) {
    if (!Nuvem.user || !ficheiro) return;
    const ext = (ficheiro.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
    const caminho = `${this.pasta('guias')}/${id}-${Date.now()}.${ext}`;
    aviso('📤 A enviar a guia…');
    const { error } = await this.cli().storage.from('faturas').upload(caminho, ficheiro, { contentType: ficheiro.type || undefined, upsert: false });
    if (error) { aviso('❌ A guia não foi enviada: ' + error.message); return; }
    const g = dados.guias.find((x) => x.id === id);
    if (!g) return;
    const anterior = g.ficheiro;
    Object.assign(g, { ficheiro: caminho, ficheiroNome: ficheiro.name, estado: 'Pronta', feitaPor: this.eu?.nome || '', feitaEm: hojeISO() });
    if (numero != null && numero !== '') g.numero = numero;
    guardar(); desenhar(); aviso('📄 Guia pronta — o condutor foi avisado');
    if (anterior && anterior !== caminho) this.cli().storage.from('faturas').remove([anterior]);
  },
  // Guias pedidas antes de a pessoa ter conta: liga-as à conta assim que existir (para o condutor as ver)
  ligarGuias() {
    if (!this.pode('guias_fazer') && !this.pode('guias_ver_todas')) return false;
    let mudou = false;
    (dados.guias || []).forEach((g) => {
      const m = this.membros.find((x) => x.id === g.membroId);
      if (m?.user_id && g.userId !== m.user_id && g.data >= hojeISO() && this.podeEditar('guias', g)) { g.userId = m.user_id; mudou = true; }
    });
    return mudou;
  },
  desenharGuias() {
    if (this.ligarGuias()) guardar();
    const gere = this.pode('guias_fazer'), todas = gere || this.pode('guias_ver_todas');
    // Escolher o condutor: só quem vê as guias de todos; os outros pedem para si
    const sel = $('#selCondutorGuia'), atual = sel.value;
    const pessoas = this.membros.filter((m) => m.papel === 'condutor' || m.carta_validade || m.id === this.eu?.id);
    sel.innerHTML = pessoas.map((m) => `<option value="${m.id}">${esc(m.nome)}</option>`).join('');
    sel.value = atual && pessoas.some((m) => m.id === atual) ? atual : (this.eu?.papel === 'condutor' || !pessoas.length ? this.eu?.id || '' : pessoas.find((m) => m.papel === 'condutor')?.id || this.eu?.id || '');
    $('#rotCondutorGuia').hidden = !todas;
    const form = $('#formGuias');
    form.querySelector('button[type=submit]').textContent = form.dataset.editId ? 'Guardar' : gere ? 'Guardar guia' : 'Enviar pedido';

    const hoje = hojeISO();
    let lista = this.guiasVisiveis().slice().sort((a, b) => (a.estado === 'Pronta') - (b.estado === 'Pronta') || a.data.localeCompare(b.data));
    if (this.filtroGuias !== 'todas') lista = lista.filter((g) => g.estado !== 'Pronta' || g.data >= hoje);
    else lista.sort((a, b) => b.data.localeCompare(a.data));
    $$('#filtroGuias .chip').forEach((c) => c.classList.toggle('ativo', c.dataset.f === (this.filtroGuias || 'ativas')));
    const n = gere ? this.guiasPorFazer().length : 0;
    $('#numGuias').hidden = !n; $('#numGuias').textContent = n;
    $('#listaGuias').innerHTML = lista.length ? lista.map((g) => {
      const van = dados.carrinhas.find((c) => c.id === g.carrinhaId);
      const pronta = g.estado === 'Pronta';
      const quem = this.membros.find((m) => m.id === g.membroId)?.nome || g.nome || '';
      return `<div class="item guia ${pronta ? 'pronta' : 'pedida'}"><div class="info">
          <div class="titulo">${esc(g.carga)}${g.quantidade ? ` <small>· ${esc(g.quantidade)}</small>` : ''}</div>
          <div class="sub">${dataPT(g.data)} · ${esc(g.origem || '?')} → ${esc(g.destino || '?')}${g.cliente ? ' · ' + esc(g.cliente) : ''}</div>
          <div class="sub">🚚 ${esc(quem)}${van ? ` <span class="placa mini"><i>P</i><span>${esc(van.matricula)}</span></span>` : ''}${g.notas ? ' · ' + esc(g.notas) : ''}</div>
          <div class="sub">${pronta
            ? `<span class="badge ok">✓ Guia pronta${g.numero ? ' nº ' + esc(g.numero) : ''}</span><button class="badge neutro abrirFicheiro" data-caminho="${esc(g.ficheiro || '')}">📄 Abrir guia</button>`
            : `<span class="badge medio">⏳ À espera da guia</span>${g.data <= hoje ? '<span class="badge mau">⛔ Não sair sem a guia</span>' : ''}`}
            ${!this.meu(g) ? `<small>pedida por ${esc(this.nomeDe(g._por))}</small>` : ''}</div>
          ${(() => {
            const bts = [];
            const viagem = dados.viagens.find((v) => v.guiaId === g.id);
            if (viagem) bts.push('<span class="badge ok">🚚 Viagem registada</span>');
            else if (pronta && (this.pode('viagens_registar') || this.pode('viagens_editar_todas'))) bts.push(`<button class="mini ok" data-guia-viagem="${g.id}">🚚 Criar viagem</button>`);
            if (gere) bts.push(`<button class="mini ${pronta ? '' : 'ok'}" data-guia-pdf="${g.id}">📎 ${pronta ? 'Trocar o PDF' : 'Anexar a guia (PDF)'}</button>`);
            return bts.length ? `<div class="botoes mini-botoes">${bts.join('')}</div>` : '';
          })()}
        </div>
        <div class="direita">${this.podeEditar('guias', g) ? btnEditar('guias', g.id) + btnApagar('guias', g.id) : ''}</div></div>`;
    }).join('') : vazioMsg(this.filtroGuias === 'todas' ? 'Ainda não há guias.' : '👍 Nenhuma guia por fazer.');
  },

  /* ----- Pessoas ----- */
  async guardarPessoa(f, editId) {
    if (!telValido(f.telefone)) { aviso('❌ O telemóvel não parece certo (ex: 912 345 678).'); return false; }
    const anos = idade(f.data_nascimento);
    if (anos == null || anos < 14 || anos > 100) { aviso('❌ Verifique a data de nascimento.'); return false; }
    const registo = {
      nome: f.nome.trim(), email: f.email.trim().toLowerCase(), telefone: f.telefone.trim(), papel: f.papel,
      dias_ferias: Math.max(0, Math.min(60, Math.round(N(f.dias_ferias || 22)))), data_entrada: f.data_entrada || null,
      data_nascimento: f.data_nascimento, contacto_emergencia: (f.contacto_emergencia || '').trim() || null,
    };
    // Documentos de condução (só se o Supabase já tiver estes campos — equipa-4.sql)
    if (this.membros.some((x) => 'carta_validade' in x)) {
      DOCS_PESSOA.forEach(([k]) => { registo[k] = f[k] || null; });
      registo.carta_categorias = (f.carta_categorias || '').trim().toUpperCase() || null;
    }
    // Nº interno (só se o Supabase já tiver o campo — equipa-6.sql). Vazio = o seguinte, automático.
    if (this.membros.some((x) => 'numero_interno' in x)) {
      const n = Math.round(N(f.numero_interno));
      if (n > 0 && this.membros.some((x) => x.numero_interno === n && x.id !== editId)) {
        aviso(`❌ O ${numInterno({ numero_interno: n })} já é de ${this.membros.find((x) => x.numero_interno === n).nome}.`); return false;
      }
      registo.numero_interno = n > 0 ? n : null;
    }
    const q = editId
      ? this.cli().from('membros').update(registo).eq('id', editId)
      : this.cli().from('membros').insert({ ...registo, empresa_id: this.empresa.id });
    const { error } = await q;
    if (error) {
      aviso(erroDeRede(error) ? '❌ Precisa de internet para alterar pessoas.'
        : /numero_interno/i.test(error.message) ? '❌ Esse nº interno já está a ser usado.'
        : /duplicate|unique/i.test(error.message) ? '❌ Já existe uma pessoa com esse email.'
          : /row-level|policy/i.test(error.message) ? '⛔ Sem permissão para isso.'
            : /data_nascimento|contacto_emergencia|column/i.test(error.message) ? '❌ Falta correr o ficheiro equipa-2.sql no Supabase.'
              : '❌ ' + error.message);
      return false;
    }
    await this.carregarEquipa();
    this.desenhar();
    const senha = (f.senha_inicial || '').trim();
    const membro = this.membros.find((m) => m.email === registo.email);
    if (senha && membro && !membro.user_id) await this.criarConta(membro, senha);
    else aviso(editId ? '✅ Pessoa atualizada' : `✅ ${registo.nome} adicionado${numInterno(membro) ? ' com o ' + numInterno(membro) : ''}. Envie-lhe o convite (📤).`);
    return true;
  },
  async criarConta(m, senha) {
    if (senha.length < 8) { alert('A palavra-passe inicial tem de ter pelo menos 8 caracteres. A pessoa ficou adicionada; envie-lhe o convite 📤.'); return; }
    const { data } = await this.cli().auth.getSession();
    const r = await fetch(Notificacoes.url(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: window.FROTA_NUVEM.chave, Authorization: 'Bearer ' + (data.session?.access_token || '') },
      body: JSON.stringify({ acao: 'criar_conta', empresa_id: this.empresa.id, email: m.email, senha }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !j.ok) {
      alert(`⚠️ ${m.nome} foi adicionado, mas a conta não foi criada automaticamente.\n\n${j.erro && j.erro !== 'Não autorizado' ? j.erro : 'Falta atualizar a função no Supabase (código novo).'}\n\nEnquanto isso, envie o convite 📤 para a pessoa criar a conta.`);
      return;
    }
    await this.carregarEquipa(); this.desenhar();
    const texto = `Olá ${m.nome.split(' ')[0]}! O teu acesso à ${this.empresa.nome}:\n\n📱 ${location.origin + location.pathname}\n✉️ Email: ${m.email}\n🔑 Palavra-passe: ${senha}\n\n` +
      `Na primeira entrada vais escolher a tua palavra-passe e criar o teu PIN. Dica: adiciona o site ao ecrã principal.`;
    if (confirm(`✅ Conta criada!\n\nEmail: ${m.email}\nPalavra-passe: ${senha}\n\nQuer enviar estes dados à pessoa (WhatsApp, SMS…)?`)) {
      if (navigator.share) navigator.share({ text: texto }).catch(() => {});
      else window.open('https://wa.me/' + (m.telefone ? telWhatsApp(m.telefone) : '') + '?text=' + encodeURIComponent(texto), '_blank');
    }
  },
  perfilCompleto(m = this.eu) { return !!(m?.telefone && m?.data_nascimento); },
  async guardarMeusDocs(f) {
    const { error } = await this.cli().rpc('atualizar_meus_documentos', {
      p_carta: f.carta_validade || null, p_categorias: (f.carta_categorias || '').trim().toUpperCase(), p_cqm: f.cqm_validade || null,
      p_tacografo: f.tacografo_validade || null, p_exame: f.exame_medico_validade || null,
    });
    if (error) {
      aviso(erroDeRede(error) ? '❌ Precisa de internet para guardar.' : /function|schema/i.test(error.message) ? '❌ Falta correr o ficheiro equipa-4.sql no Supabase.' : '❌ ' + error.message);
      return;
    }
    await this.carregarEquipa();
    $('#detMeusDocs').open = false;
    this.desenhar(); desenharAvisos();
    aviso('🪪 Documentos guardados');
  },
  /* ----- Fotos dos meus documentos (cofre privado "documentos": só o próprio vê) ----- */
  fotosDocs: null, docEscolhido: null, docsAOcupar: '',
  pastaDocs() { return `${this.empresa.id}/${this.user.id}`; },
  async lerFotosDocs() {
    if (!this.empresa || !this.user) return;
    const dono = this.user.id;
    const { data, error } = await this.cli().storage.from('documentos').list(this.pastaDocs(), { limit: 200, sortBy: { column: 'name', order: 'asc' } });
    if (this.user?.id !== dono) return;
    this.fotosDocs = error ? { dono, erro: semRede(error) ? 'Precisa de internet para ver as fotos.' : 'Não foi possível ler as fotos.' } : { dono, lista: (data || []).filter((x) => x.id) };
    this.desenharFotosDocs();
  },
  desenharFotosDocs() {
    const st = this.fotosDocs, el = $('#fotosDocs');
    if (st && st.dono !== this.user?.id) { this.fotosDocs = null; el.innerHTML = ''; return; }
    if (!st) { el.innerHTML = '<p class="ajuda">⏳ A ler…</p>'; return; }
    if (st.erro) { el.innerHTML = `<p class="ajuda">⚠️ ${esc(st.erro)}</p><button type="button" class="mini" data-doc-reler>Tentar outra vez</button>`; return; }
    const ocupado = this.docsAOcupar;
    el.innerHTML = FOTOS_DOCS.map(([k, nome, sub]) => {
      const meus = st.lista.filter((x) => x.name.startsWith(k + '-')), varios = k === 'outro', tem = meus.length > 0;
      return `<div class="foto-doc"><div><b>${esc(nome)}</b><small>${ocupado === k ? '⏳ Um momento…' : tem ? `<span class="ok">✓ ${varios && meus.length > 1 ? meus.length + ' guardados' : 'guardado'}</span>` : esc(sub)}</small></div>
        <div class="botoes mini-botoes">${meus.map((x, i) => `<button type="button" class="mini" data-doc-ver="${esc(x.name)}">👁️ Ver${varios && meus.length > 1 ? ' ' + (i + 1) : ''}</button><button type="button" class="mini mau" data-doc-apagar="${esc(x.name)}" aria-label="Apagar ${esc(nome)}">🗑️</button>`).join('')}
        <button type="button" class="mini" data-doc-juntar="${k}" ${ocupado ? 'disabled' : ''}>${tem && !varios ? '🔄 Trocar' : '📷 Juntar'}</button></div></div>`;
    }).join('');
  },
  async enviarFotoDoc(tipo, ficheiro) {
    if (!this.user || !ficheiro || this.docsAOcupar) return;
    this.docsAOcupar = tipo; this.desenharFotosDocs();
    const cofre = this.cli().storage.from('documentos'), pasta = this.pastaDocs();
    try {
      const pdf = ficheiro.type === 'application/pdf' || /\.pdf$/i.test(ficheiro.name);
      const corpo = pdf ? ficheiro : await fotoDocJpeg(ficheiro);
      if (corpo.size > 10485760) { aviso('❌ O ficheiro é grande demais (máximo 10 MB).'); return; }
      const nome = `${tipo}-${Date.now()}.${pdf ? 'pdf' : 'jpg'}`;
      const { error } = await cofre.upload(`${pasta}/${nome}`, corpo, { contentType: pdf ? 'application/pdf' : 'image/jpeg', upsert: false });
      if (error) { aviso(semRede(error) ? '❌ Precisa de internet para guardar a foto.' : '❌ A foto não foi guardada: ' + error.message); return; }
      const antigos = tipo === 'outro' ? [] : (this.fotosDocs?.lista || []).filter((x) => x.name.startsWith(tipo + '-')).map((x) => `${pasta}/${x.name}`);
      if (antigos.length) await cofre.remove(antigos);
      aviso('🔒 Documento guardado');
    } catch (e) {
      aviso('❌ Não consegui ler esta foto. Tente tirar outra ou enviar em PDF.');
    } finally {
      this.docsAOcupar = ''; await this.lerFotosDocs();
    }
  },
  async verFotoDoc(nome) {
    const janela = window.open('', '_blank'); // o iPhone bloqueia janelas abertas depois de esperar
    const { data, error } = await this.cli().storage.from('documentos').createSignedUrl(`${this.pastaDocs()}/${nome}`, 120);
    if (error || !data?.signedUrl) { janela?.close(); aviso('❌ Não foi possível abrir o documento.'); return; }
    if (janela) janela.location.href = data.signedUrl; else location.href = data.signedUrl;
  },
  async apagarFotoDoc(nome) {
    if (!confirm('Apagar este documento? Não dá para recuperar.')) return;
    const { data, error } = await this.cli().storage.from('documentos').remove([`${this.pastaDocs()}/${nome}`]);
    aviso(error || !data?.length ? '❌ O documento não foi apagado.' : '🗑️ Documento apagado');
    await this.lerFotosDocs();
  },
  async guardarMeuPerfil(f) {
    if (!telValido(f.telefone)) { aviso('❌ O telemóvel não parece certo (ex: 912 345 678).'); return; }
    const anos = idade(f.data_nascimento);
    if (anos == null || anos < 14 || anos > 100) { aviso('❌ Verifique a data de nascimento.'); return; }
    const { error } = await this.cli().rpc('atualizar_meu_perfil', {
      p_telefone: f.telefone.trim(), p_nascimento: f.data_nascimento, p_emergencia: (f.contacto_emergencia || '').trim(),
    });
    if (error) {
      aviso(erroDeRede(error) ? '❌ Precisa de internet para guardar.' : /function|schema/i.test(error.message)
        ? '❌ Falta correr o ficheiro equipa-2.sql no Supabase.' : '❌ ' + error.message);
      return;
    }
    await this.carregarEquipa();
    $('#detMeuPerfil').open = false;
    this.desenhar(); desenharAvisos();
    aviso('✅ Dados guardados. Obrigado!');
  },

  async removerPessoa(id) {
    const m = this.membros.find((x) => x.id === id);
    if (!m) return;
    if (m.user_id === this.user.id) { aviso('Não se pode remover a si próprio.'); return; }
    if (!confirm(`Remover ${m.nome} da empresa?\n\nDeixa de ter acesso logo. As viagens, recibos e registos que fez ficam guardados.`)) return;
    const apagar = !!m.user_id && confirm(`Também quer APAGAR A CONTA de ${m.nome} (${m.email})?\n\n` +
      `OK = apagar a conta: o email e a palavra-passe deixam de existir e não consegue entrar de todo.\n` +
      `Cancelar = só tirar da equipa (a conta fica, mas não vê nada da empresa).`);
    if (apagar) {
      const { data } = await this.cli().auth.getSession();
      const r = await fetch(Notificacoes.url(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: window.FROTA_NUVEM.chave, Authorization: 'Bearer ' + (data.session?.access_token || '') },
        body: JSON.stringify({ acao: 'apagar_conta', empresa_id: this.empresa.id, membro_id: id }),
      }).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {};
      if (j.ok) {
        await this.carregarEquipa(); this.desenhar();
        if (j.aviso) alert('⚠️ ' + j.aviso); else aviso(`🗑️ ${m.nome} foi removido e a conta apagada.`);
        return;
      }
      if (j.erro && j.erro !== 'Não autorizado') { aviso('⛔ ' + j.erro); return; }
      // Função antiga no Supabase: tira da equipa e explica como apagar a conta à mão.
      const { error } = await this.cli().from('membros').delete().eq('id', id);
      if (error) { aviso(erroDeRede(error) ? '❌ Precisa de internet.' : '⛔ ' + error.message); return; }
      await this.carregarEquipa(); this.desenhar();
      alert(`${m.nome} saiu da equipa, mas a conta não foi apagada automaticamente (falta atualizar a função no Supabase).\n\nPara a apagar: Supabase → Authentication → Users → ${m.email} → Delete user.`);
      return;
    }
    const { error } = await this.cli().from('membros').delete().eq('id', id);
    if (error) { aviso(erroDeRede(error) ? '❌ Precisa de internet.' : '⛔ ' + error.message); return; }
    await this.carregarEquipa();
    this.desenhar();
    aviso(`${m.nome} foi removido da equipa.`);
  },
  convidar(id) {
    const m = this.membros.find((x) => x.id === id);
    if (!m) return;
    const url = location.origin + location.pathname;
    const texto = `Olá ${m.nome.split(' ')[0]}! Foste adicionado à ${this.empresa.nome} (${PAPEIS[m.papel]}).\n\n` +
      `1. Abre ${url}\n2. Vai a ⚙️ Mais → Conta\n3. Escreve o email ${m.email}, escolhe uma palavra-passe e toca em "Criar conta"\n` +
      `4. Confirma no email que recebes e depois toca em "Entrar".\n\nDica: adiciona o site ao ecrã principal.`;
    if (navigator.share) navigator.share({ text: texto }).catch(() => {});
    else window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank');
  },

  async mudarPermissao(papel, perm, ligar) {
    const atuais = new Set(this.papeis[papel] || []);
    if (ligar) atuais.add(perm); else atuais.delete(perm);
    const lista = PERMISSOES.map(([k]) => k).filter((k) => atuais.has(k));
    const { error } = await this.cli().from('papeis_permissoes').update({ permissoes: lista })
      .eq('empresa_id', this.empresa.id).eq('papel', papel);
    if (error) { aviso(erroDeRede(error) ? '❌ Precisa de internet.' : '⛔ ' + error.message); this.desenhar(); return; }
    this.papeis[papel] = lista;
    this.gravarContexto();
    aviso(`✅ Permissões de ${PAPEIS[papel]} atualizadas`);
  },

  /* ----- Férias ----- */
  saldoFerias(uid = this.user?.id) {
    const ano = hojeISO().slice(0, 4);
    const m = uid === this.user?.id ? this.eu : this.membros.find((x) => x.user_id === uid);
    const total = m?.dias_ferias ?? 22;
    const minhas = dados.ferias.filter((f) => (f._por || this.user?.id) === uid && f.tipo === 'Férias' && (f.inicio || '').startsWith(ano));
    const usados = minhas.filter((f) => f.estado === 'Aprovado').reduce((s, f) => s + N(f.dias), 0);
    const pendentes = minhas.filter((f) => f.estado === 'Pendente').reduce((s, f) => s + N(f.dias), 0);
    return { total, usados, pendentes, restam: total - usados };
  },
  async decidirFerias(id, aprovar) {
    const f = dados.ferias.find((x) => x.id === id);
    if (!f) return;
    let motivo = '';
    if (!aprovar) {
      motivo = prompt('Motivo da recusa (a pessoa vai ver):', '');
      if (motivo === null) return;
    }
    Object.assign(f, { estado: aprovar ? 'Aprovado' : 'Recusado', decididoPor: this.eu?.nome || '', decididoEm: hojeISO(), motivoRecusa: motivo.trim() });
    guardar(); desenhar();
    aviso(aprovar ? '✅ Aprovado' : 'Pedido recusado');
  },

  /* ----- Problemas ----- */
  async mudarOcorrencia(id, estado) {
    const o = dados.ocorrencias.find((x) => x.id === id);
    if (!o) return;
    if (estado === 'Resolvido') {
      const feito = prompt('O que foi feito para resolver?', o.resolucao || '');
      if (feito === null) return;
      o.resolucao = feito.trim();
      if (this.pode('despesas_registar') || this.pode('financeiro')) {
        const custo = prompt('Quanto custou a reparação? (€ — deixe vazio se não teve custo)', '');
        const valor = N(String(custo || '').replace(',', '.'));
        if (valor > 0) {
          o.custo = valor;
          dados.despesas.push({ id: novoId(), _por: this.userId(), carrinhaId: o.carrinhaId, data: hojeISO(), categoria: 'Avaria / reparação',
            valor, descricao: `${o.tipo}: ${o.resolucao || o.descricao}` });
        }
      }
      o.resolvidoEm = hojeISO(); o.resolvidoPor = this.eu?.nome || '';
    }
    o.estado = estado;
    guardar(); desenhar();
    aviso(estado === 'Resolvido' ? '✓ Problema resolvido' : estado === 'Aberto' ? 'Problema reaberto' : '🔧 Em reparação');
  },

  /* ----- Avisos no Painel ----- */
  avisos() {
    if (!this.empresa) return [];
    const out = [];
    if (typeof Ponto !== 'undefined') out.push(...Ponto.avisos());
    const novas = Mensagens.porLer();
    if (novas.length) {
      const u = novas.some((m) => m.urgente);
      out.push({ cls: u ? 'mau' : 'medio', icone: u ? '🔴' : '📢', txt: novas.length > 1 ? `${novas.length} mensagens novas da empresa` : `Mensagem: ${novas[0].assunto || novas[0].texto.slice(0, 50)}`,
        sub: `de ${novas[0].de || 'RH'} · toque para ler`, ir: 'equipa', foco: 'listaMensagens' });
    }
    if (this.pode('ferias_aprovar')) {
      const n = dados.ferias.filter((f) => f.estado === 'Pendente').length;
      if (n) out.push({ cls: 'medio', icone: '🏖️', txt: `${n} pedido${n > 1 ? 's' : ''} de férias por aprovar`, sub: 'Equipa → Pedidos por aprovar' });
    }
    if (this.gereProblemas()) {
      dados.ocorrencias.filter((o) => o.estado !== 'Resolvido').forEach((o) => out.push({
        cls: o.urgencia === 'alta' ? 'mau' : 'medio', icone: o.urgencia === 'alta' ? '🔴' : '🔧',
        txt: `${o.tipo}: ${o.descricao}`,
        sub: `${dados.carrinhas.find((c) => c.id === o.carrinhaId)?.matricula || ''} · ${this.nomeDe(o._por)} · ${o.estado}`,
      }));
    }
    // 📄 Guias: o RH vê as que faltam fazer; o condutor não sai sem a guia
    if (this.pode('guias_fazer')) {
      const falta = this.guiasPorFazer();
      if (falta.length) {
        const urg = falta.filter((g) => g.data <= hojeISO()).length;
        out.push({ cls: urg ? 'mau' : 'medio', icone: '📄', txt: `${falta.length} guia${falta.length > 1 ? 's' : ''} por fazer${urg ? ` (${urg} para hoje)` : ''}`,
          sub: falta.slice(0, 3).map((g) => `${dataPT(g.data).slice(0, 5)} ${g.carga}`).join(' · '), ir: 'equipa', foco: 'listaGuias' });
      }
    }
    {
      const hojeG = hojeISO();
      const amanhaG = (() => { const d = new Date(hojeG + 'T00:00:00'); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
      (dados.guias || []).filter((g) => this.minhaGuia(g) && (g.data === hojeG || g.data === amanhaG)).sort((a, b) => a.data.localeCompare(b.data)).forEach((g) => {
        const q = g.data === hojeG ? 'hoje' : 'amanhã';
        out.push(g.estado === 'Pronta'
          ? { cls: 'ok', icone: '📄', txt: `Guia de ${q} pronta: ${g.carga}`, sub: `${g.origem || ''} → ${g.destino || ''} · toque para abrir`, ir: 'equipa', foco: 'listaGuias' }
          : { cls: 'mau', icone: '⛔', txt: `A guia de ${q} ainda não está pronta`, sub: `${g.carga} · não saia do local de carga sem a guia`, ir: 'equipa', foco: 'listaGuias' });
      });
    }
    // 👤 Dados em falta (a própria pessoa e o RH)
    if (this.eu && !this.perfilCompleto()) {
      out.push({ cls: 'medio', icone: '👤', txt: 'Complete os seus dados: telemóvel e data de nascimento', sub: 'Toque aqui → Equipa → Os meus dados', ir: 'equipa', foco: 'detMeuPerfil' });
    }
    if (this.pode('pessoas_gerir')) {
      const faltam = this.membros.filter((m) => m.user_id !== this.user.id && !this.perfilCompleto(m));
      if (faltam.length) {
        out.push({ cls: 'medio', icone: '📋', txt: `Faltam dados de ${faltam.length} pessoa${faltam.length > 1 ? 's' : ''}: ${faltam.map((m) => m.nome.split(' ')[0]).join(', ')}`,
          sub: 'Telemóvel e data de nascimento', ir: 'equipa', foco: 'listaPessoas' });
      }
    }
    // 🪪 Documentos de condução: a própria pessoa (60 dias) e quem gere pessoas/escalas (30 dias)
    if (this.eu) estadoDocsPessoa(this.eu, 60).filter((d) => d.alerta).forEach((d) => out.push({
      cls: d.dias < 0 ? 'mau' : 'medio', icone: '🪪', txt: d.txt, sub: 'Os seus documentos · trate da renovação', ir: 'equipa', foco: 'detMeusDocs' }));
    if (this.pode('pessoas_gerir') || this.pode('escalas_gerir')) {
      this.membros.filter((m) => m.user_id !== this.user.id).forEach((m) => estadoDocsPessoa(m, 30).filter((d) => d.alerta)
        .forEach((d) => out.push({ cls: d.dias < 0 ? 'mau' : 'medio', icone: '🪪', txt: `${m.nome}: ${d.txt.charAt(0).toLowerCase() + d.txt.slice(1)}`, sub: 'Documentos de condução', ir: 'equipa', foco: 'listaPessoas' })));
    }
    // 🎂 Aniversários (1 dia antes e no próprio dia) e anos de casa
    if (this.pode('avisos_aniversarios')) {
      this.membros.filter((m) => m.user_id !== this.user.id).forEach((m) => {
        const tel = m.telefone ? ` · 📞 ${m.telefone}` : '';
        const p = proximoAniversario(m.data_nascimento);
        if (p && p.dias <= 1) {
          out.push({ cls: p.dias === 0 ? 'ok' : 'medio', icone: '🎂', sub: `Faz ${p.anos} anos${tel}`,
            txt: p.dias === 0 ? `Hoje é o aniversário de ${m.nome}!` : `Amanhã é o aniversário de ${m.nome}` });
        }
        const c = proximoAniversario(m.data_entrada);
        if (c && c.dias <= 1 && c.anos >= 1) {
          out.push({ cls: 'ok', icone: '🎉', sub: `Entrou em ${dataPT(m.data_entrada)}`,
            txt: `${c.dias === 0 ? 'Hoje' : 'Amanhã'} ${m.nome} faz ${c.anos} ano${c.anos > 1 ? 's' : ''} na empresa` });
        }
      });
    }
    // 🏖️ Férias da equipa que começam na próxima semana
    if (this.pode('avisos_ferias')) {
      const hoje = hojeISO();
      const daquiASemana = new Date(new Date(hoje + 'T00:00:00').getTime() + 7 * 864e5);
      const limite = `${daquiASemana.getFullYear()}-${String(daquiASemana.getMonth() + 1).padStart(2, '0')}-${String(daquiASemana.getDate()).padStart(2, '0')}`;
      dados.ferias.filter((f) => f.estado === 'Aprovado' && !this.meu(f) && f.inicio >= hoje && f.inicio <= limite)
        .sort((a, b) => a.inicio.localeCompare(b.inicio))
        .forEach((f) => {
          const n = Math.round((new Date(f.inicio + 'T00:00:00') - new Date(hoje + 'T00:00:00')) / 864e5);
          out.push({ cls: 'medio', icone: '🏖️', ir: 'equipa', foco: 'listaAusencias',
            txt: `${this.nomeDe(f._por)}: ${f.tipo.toLowerCase()} ${n === 0 ? 'a partir de hoje' : n === 1 ? 'a partir de amanhã' : `daqui a ${n} dias`}`,
            sub: `${dataPT(f.inicio)} → ${dataPT(f.fim)} · ${f.dias} dia${f.dias === 1 ? '' : 's'} úte${f.dias === 1 ? 'il' : 'is'}` });
        });
    }
    // Os meus turnos de hoje e amanhã
    const hojeT = hojeISO();
    const amanhaT = (() => { const d = new Date(hojeT + 'T00:00:00'); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
    (dados.escalas || []).filter((t) => this.meuTurno(t) && (t.data === hojeT || t.data === amanhaT))
      .sort((a, b) => (a.data + a.inicio).localeCompare(b.data + b.inicio))
      .forEach((t) => out.push({ cls: 'ok', icone: '📅', ir: 'equipa', foco: 'listaEscalas',
        txt: `${t.data === hojeT ? 'Hoje' : 'Amanhã'}: turno das ${t.inicio} às ${t.fim}`,
        sub: [dados.carrinhas.find((c) => c.id === t.carrinhaId)?.matricula, t.notas].filter(Boolean).join(' · ') || 'Escala' }));
    // Recibo novo
    const semanaR = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    (dados.processamentos || []).filter((p) => p.userId === this.user.id && ['Fechado', 'Pago'].includes(p.estado) && (p.fechadoEm || '') >= semanaR)
      .forEach((p) => out.push({ cls: 'ok', icone: '🧾', ir: 'equipa', foco: 'listaRecibos',
        txt: `Recibo de ${MESES[Number(p.mes.slice(5, 7)) - 1]} disponível${p.estado === 'Pago' ? ' (pago)' : ''}`,
        sub: 'Toque para ver' }));
    const semana = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    dados.ferias.filter((f) => this.meu(f) && ['Aprovado', 'Recusado'].includes(f.estado) && (f.decididoEm || '') >= semana)
      .forEach((f) => out.push({
        cls: f.estado === 'Aprovado' ? 'ok' : 'mau', icone: f.estado === 'Aprovado' ? '✅' : '✕',
        txt: `${f.tipo} de ${dataPT(f.inicio)} a ${dataPT(f.fim)}: ${f.estado.toLowerCase()}`,
        sub: f.motivoRecusa ? 'Motivo: ' + f.motivoRecusa : `por ${f.decididoPor || 'RH'}`,
      }));
    return out;
  },

  /* ----- Desenhar ----- */
  desenhar() {
    // Mostrar/esconder o que cada pessoa pode usar
    $$('[data-perm]').forEach((el) => { el.hidden = !el.dataset.perm.split('|').some((p) => this.pode(p)); });
    $$('[data-sem-perm]').forEach((el) => { el.hidden = el.dataset.semPerm.split('|').some((p) => this.pode(p)); });
    const ativa = $('#abas button.ativa');
    if (ativa && ativa.hidden) $('#abas button[data-aba="painel"]').click();
    $$('[data-subnav]').forEach((nav) => mostrarSub(nav, null));

    const ok = !!this.empresa;
    $('#equipaAtiva').hidden = !ok;
    $('#equipaInativa').hidden = ok;
    $('#equipaSemConta').hidden = !!Nuvem.user;
    $('#equipaSemEmpresa').hidden = !Nuvem.user || ok || this.aIniciar;
    if (Nuvem.user) $('#meuEmailConvite').textContent = Nuvem.user.email;

    const saud = $('#saudacao');
    saud.hidden = !ok;
    let numEquipa = 0;
    if (!ok) { $('#numEquipa').hidden = true; $('#painelBlocos').innerHTML = ''; $('#painelPonto').innerHTML = ''; return; }

    saud.innerHTML = `<span class="avatar">${esc(iniciais(this.eu?.nome))}</span><div><b>Olá, ${esc((this.eu?.nome || '').split(' ')[0])} 👋</b>
      <small>${esc(PAPEIS[this.eu?.papel] || '')} · ${esc(this.empresa.nome || '')}</small></div>`;
    $('#perfil').innerHTML = saud.innerHTML;
    const completo = this.perfilCompleto();
    $('#perfilEstado').innerHTML = completo ? '<span class="badge ok">✓ completo</span>' : '<span class="badge medio">por completar</span>';
    const fp = $('#formMeuPerfil');
    if (!fp.contains(document.activeElement)) {
      fp.elements.telefone.value = this.eu?.telefone || '';
      fp.elements.data_nascimento.value = this.eu?.data_nascimento || '';
      fp.elements.contacto_emergencia.value = this.eu?.contacto_emergencia || '';
    }
    if (!completo && !this._perfilAberto) { $('#detMeuPerfil').open = true; this._perfilAberto = true; }
    const temCampos = 'carta_validade' in (this.eu || {});
    $('#detMeusDocs').hidden = !temCampos;
    if (temCampos) {
      const fd = $('#formMeusDocs');
      if (!fd.contains(document.activeElement)) {
        DOCS_PESSOA.forEach(([k]) => { fd.elements[k].value = this.eu[k] ? String(this.eu[k]).slice(0, 10) : ''; });
        fd.elements.carta_categorias.value = this.eu.carta_categorias || '';
      }
      const ds = estadoDocsPessoa(this.eu);
      $('#docsEstado').innerHTML = !ds.length ? '<span class="badge neutro">opcional</span>'
        : ds.some((d) => d.dias < 0) ? '<span class="badge mau">expirado</span>' : ds.some((d) => d.alerta) ? '<span class="badge medio">a terminar</span>' : '<span class="badge ok">✓ em dia</span>';
    }

    this.desenharPainelPessoal();
    this.desenharOcorrencias();
    this.desenharGuias();
    this.desenharFerias();
    this.desenharPessoas();
    this.desenharPermissoes();
    const temNum = this.membros.some((x) => 'numero_interno' in x);
    $('#campoNumInterno').hidden = !temNum;
    if (temNum) $('#formPessoas').elements.numero_interno.placeholder = `automático (${numInterno({ numero_interno: Math.max(0, ...this.membros.map((x) => x.numero_interno || 0)) + 1 })})`;
    Mensagens.desenhar();
    numEquipa += Mensagens.porLer().length;
    if (typeof Ponto !== 'undefined') { Ponto.desenhar(); if (this.pode('ponto_gerir')) numEquipa += Ponto.pendentes().length; }

    if (this.pode('ferias_aprovar')) numEquipa += dados.ferias.filter((f) => f.estado === 'Pendente').length;
    if (this.gereProblemas()) numEquipa += dados.ocorrencias.filter((o) => o.estado === 'Aberto').length;
    if (this.pode('guias_fazer')) numEquipa += this.guiasPorFazer().length;
    $('#numEquipa').hidden = !numEquipa;
    $('#numEquipa').textContent = numEquipa > 9 ? '9+' : numEquipa;
  },

  // Painel à medida de cada pessoa: hoje, a minha carrinha, a frota, a equipa (RH)…
  desenharPainelPessoal() {
    const hoje = hojeISO(), eu = this.user.id, fin = this.pode('financeiro');
    const amanha = (() => { const d = new Date(hoje + 'T00:00:00'); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
    const daquiA = (n) => { const d = new Date(hoje + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const escalas = dados.escalas || [];
    const vanDe = (id) => dados.carrinhas.find((c) => c.id === id);
    const placa = (c) => (c ? `<span class="placa mini"><i>P</i><span>${esc(c.matricula)}</span></span>` : '');
    const linha = (a, b = '', sub = '') => `<div class="l"><span>${a}${sub ? `<small>${sub}</small>` : ''}</span><b>${b}</b></div>`;
    const bloco = (titulo, corpo, botao = '', cls = '') => `<div class="bloco ${cls}"><h3><span>${titulo}</span>${botao}</h3>${corpo}</div>`;
    const ir = (aba, foco, txt) => `<button type="button" class="mini" data-ir="${aba}" ${foco ? `data-foco="${foco}"` : ''}>${txt}</button>`;
    const fazViagens = this.pode('viagens_registar') || this.pode('abastecimentos_registar');
    const logistica = this.pode('viagens_ver_todas') || this.pode('carrinhas_gerir') || this.pode('escalas_gerir') || this.gereProblemas();
    const rh = this.pode('pessoas_gerir') || this.pode('ferias_aprovar') || this.pode('salarios');
    const ausentesHoje = dados.ferias.filter((f) => f.estado === 'Aprovado' && f.inicio <= hoje && f.fim >= hoje);
    const problemasAbertos = dados.ocorrencias.filter((o) => o.estado !== 'Resolvido');
    const meusTurnos = escalas.filter((t) => this.meuTurno(t) && t.data >= hoje).sort((a, b) => (a.data + a.inicio).localeCompare(b.data + b.inicio));
    const turnosHoje = escalas.filter((t) => t.data === hoje).sort((a, b) => a.inicio.localeCompare(b.inicio));
    const vsMes = dados.viagens.filter((v) => noPeriodo(v.data));
    const minhasMes = vsMes.filter((v) => this.meu(v));
    const sf = this.saldoFerias();
    const quando = (d) => (d === hoje ? 'Hoje' : d === amanha ? 'Amanhã' : `${DIAS_SEMANA_CURTO[new Date(d + 'T00:00:00').getDay()]} ${dataPT(d).slice(0, 5)}`);

    // ---- Cartões do topo (quem não vê finanças) ----
    if (!fin) {
      let cartoes;
      if (fazViagens && !this.pode('viagens_ver_todas')) {
        const t = meusTurnos[0];
        cartoes = [
          ['Próximo turno', t ? `${quando(t.data)} ${t.inicio}` : '—', ''],
          ['Km este mês', num(minhasMes.reduce((s, v) => s + N(v.kmCarregado) + N(v.kmVazio), 0)), ''],
          ['Férias restam', `${sf.restam} dias`, 'destaque'],
        ];
      } else if (logistica) {
        const comVan = new Set(turnosHoje.map((t) => t.carrinhaId).filter(Boolean)).size;
        cartoes = [
          ['Carrinhas hoje', `${comVan} / ${dados.carrinhas.length}`, ''],
          ['Problemas abertos', problemasAbertos.length, problemasAbertos.length ? 'vermelho' : ''],
          ['Viagens no mês', vsMes.length, 'destaque'],
        ];
      } else if (rh) {
        const anivMes = this.membros.filter((m) => m.data_nascimento && String(m.data_nascimento).slice(5, 7) === hoje.slice(5, 7)).length;
        cartoes = [
          ['Na equipa', `${this.membros.length} pessoas`, ''],
          this.pode('ferias_aprovar') ? ['Férias por aprovar', dados.ferias.filter((f) => f.estado === 'Pendente').length, ''] : ['Ausentes hoje', ausentesHoje.length, ''],
          ['Aniversários este mês', anivMes, 'destaque'],
        ];
      } else {
        cartoes = [['Viagens no mês', vsMes.length, ''], ['Clientes', (dados.clientes || []).length, ''], ['Férias restam', `${sf.restam} dias`, 'destaque']];
      }
      $('#cartoesPessoais').innerHTML = cartoes.map(([t, v, c]) => `<div class="cartao ${c}"><small>${t}</small><strong${c === 'destaque' ? ' class="positivo"' : ''}>${v}</strong></div>`).join('');
    }

    const blocos = [];
    // ---- Hoje (toda a gente) ----
    const hojeLinhas = [];
    meusTurnos.filter((t) => t.data === hoje || t.data === amanha).forEach((t) => hojeLinhas.push(linha(`📅 ${t.data === hoje ? 'Hoje' : 'Amanhã'} tem turno`, `${t.inicio}–${t.fim}`, [vanDe(t.carrinhaId)?.matricula, t.notas].filter(Boolean).map(esc).join(' · '))));
    (dados.guias || []).filter((g) => this.minhaGuia(g) && (g.data === hoje || g.data === amanha)).sort((a, b) => a.data.localeCompare(b.data)).forEach((g) => {
      const q = g.data === hoje ? 'Hoje' : 'Amanhã';
      hojeLinhas.push(g.estado === 'Pronta'
        ? `<div class="l"><span>📄 ${q}: guia pronta<small>${esc(g.carga)} · ${esc(g.origem || '')} → ${esc(g.destino || '')}</small></span><b><button class="mini abrirFicheiro" data-caminho="${esc(g.ficheiro || '')}">Abrir</button></b></div>`
        : `<div class="l alerta-guia"><span>⛔ ${q}: guia ainda não está pronta<small>${esc(g.carga)} · não saia do local de carga sem ela</small></span><b>⏳</b></div>`);
    });
    if (ausentesHoje.length) hojeLinhas.push(linha('🏖️ Ausentes hoje', '', esc([...new Set(ausentesHoje.map((f) => this.nomeDe(f._por)))].join(', '))));
    this.membros.filter((m) => m.data_nascimento && String(m.data_nascimento).slice(5, 10) === hoje.slice(5)).forEach((m) => hojeLinhas.push(linha(`🎂 Hoje faz anos: ${esc(m.nome)}`, '')));
    const minhaFeria = dados.ferias.filter((f) => this.meu(f) && ['Pendente', 'Aprovado'].includes(f.estado) && f.fim >= hoje).sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
    if (minhaFeria) hojeLinhas.push(linha(`🏖️ As minhas ${minhaFeria.tipo.toLowerCase()}`, minhaFeria.estado === 'Pendente' ? '⏳ à espera' : '✓ aprovadas', `${dataPT(minhaFeria.inicio)} → ${dataPT(minhaFeria.fim)}`));
    if (hojeLinhas.length || !fin) blocos.push(bloco(`☀️ Hoje · ${DIAS_SEMANA_CURTO[new Date(hoje + 'T00:00:00').getDay()]} ${dataPT(hoje).slice(0, 5)}`, hojeLinhas.join('') || '<div class="vazio-mini">Nada marcado para hoje.</div>',
      escalas.length ? ir('equipa', 'listaEscalas', 'Escala ›') : '', 'destaque-bloco'));

    // ---- Guias (RH faz; logística acompanha) ----
    if (this.pode('guias_fazer') || this.pode('guias_ver_todas')) {
      const gs = (dados.guias || []).filter((g) => g.estado !== 'Pronta' || (g.data >= hoje && g.data <= amanha))
        .sort((a, b) => (a.estado === 'Pronta') - (b.estado === 'Pronta') || a.data.localeCompare(b.data)).slice(0, 5);
      if (gs.length || (this.pode('guias_fazer') && !fin)) {
        blocos.push(bloco('📄 Guias de transporte', gs.length ? gs.map((g) => linha(`${g.estado === 'Pronta' ? '✅' : '⏳'} ${esc(g.carga)}`, quando(g.data),
          `${esc(this.membros.find((m) => m.id === g.membroId)?.nome || g.nome || '')} · ${esc(g.origem || '?')} → ${esc(g.destino || '?')}${g.estado === 'Pronta' ? '' : ' · por fazer'}`)).join('')
          : '<div class="vazio-mini">👍 Nenhuma guia por fazer.</div>', ir('equipa', 'listaGuias', 'Guias ›')));
      }
    }

    // ---- Cobranças: quem me deve ----
    if (this.pode('precos')) {
      const dividas = dividasPorCliente();
      if (dividas.length) {
        const total = dividas.reduce((s, d) => s + d.total, 0), atraso = dividas.reduce((s, d) => s + d.emAtraso, 0);
        blocos.push(bloco('💶 Quem me deve', linha('<b>Total por cobrar</b>', euro(total), atraso ? `<span class="negativo">${euro(atraso)} fora do prazo</span>` : 'tudo dentro do prazo')
          + dividas.slice(0, fin ? 3 : 5).map((d) => linha(`${d.atraso ? '🔴' : '🟡'} ${esc(d.nome)}`, euro(d.total),
            `${d.n} viage${d.n > 1 ? 'ns' : 'm'}${d.atraso ? ` · ${d.atraso} dias de atraso` : ' · dentro do prazo'}`)
            + (d.nome !== 'Sem cliente' && (!fin || d.atraso) ? botoesLembrar(d.nome) : '')).join(''),
          '<button type="button" class="mini" data-ir="viagens" data-foco="listaViagens" data-filtro-v="cobrar">Ver ›</button>'));
      }
    }

    // ---- A minha carrinha (quem conduz) ----
    if (fazViagens && !fin) {
      const turnoHoje = meusTurnos.find((t) => t.data === hoje) || meusTurnos[0];
      const ultV = dados.viagens.filter((v) => this.meu(v) && v.carrinhaId).sort(porDataDesc)[0];
      const ultA = dados.abastecimentos.filter((a) => this.meu(a)).sort(porDataDesc)[0];
      const van = vanDe(turnoHoje?.carrinhaId || ultV?.carrinhaId || ultA?.carrinhaId);
      if (van) {
        const km = kmAtual(van.id);
        const docs = estadoDocs(van);
        const probs = problemasAbertos.filter((o) => o.carrinhaId === van.id);
        blocos.push(bloco(`🚐 A minha carrinha ${placa(van)}`,
          linha(esc(van.modelo || 'Carrinha'), km != null ? num(km) + ' km' : '') +
          (docs.length ? `<div class="l"><span>${docs.map((d) => `<span class="badge ${d.cls}">${esc(d.txt)}</span>`).join(' ')}</span></div>` : '') +
          (probs.length ? probs.map((o) => linha(`${o.urgencia === 'alta' ? '🔴' : '🔧'} ${esc(o.tipo)}`, esc(o.estado), esc(o.descricao))).join('') : linha('✅ Sem problemas reportados', '')),
          ir('equipa', 'formOcorrencias', '⚠️ Reportar')));
      }
      const minhas = dados.viagens.filter((v) => this.meu(v)).sort(porDataDesc).slice(0, 3);
      blocos.push(bloco('🚚 As minhas últimas viagens', minhas.length ? minhas.map((v) => linha(`${esc(v.origem || '?')} → ${esc(v.destino || '?')}`, `${num(N(v.kmCarregado) + N(v.kmVazio))} km`, `${dataPT(v.data)}${v.cliente ? ' · ' + esc(v.cliente) : ''}`)).join('')
        : '<div class="vazio-mini">Ainda não registou viagens.</div>', this.pode('viagens_registar') ? ir('viagens', 'formViagens', '+ Viagem') : ''));
    }

    // ---- Logística: escala do dia e frota ----
    if (logistica) {
      if (turnosHoje.length || !fin) blocos.push(bloco('🗓️ Escala de hoje', turnosHoje.length ? turnosHoje.map((t) => linha(`${esc(Escalas.nome(t))}`, `${t.inicio}–${t.fim}`, [vanDe(t.carrinhaId)?.matricula, t.notas].filter(Boolean).map(esc).join(' · '))).join('')
        : '<div class="vazio-mini">Sem turnos marcados para hoje.</div>', ir('equipa', 'listaEscalas', 'Escalas ›')));
      if (dados.carrinhas.length && (!fin || problemasAbertos.length)) {
        blocos.push(bloco('🚐 Estado da frota', dados.carrinhas.map((c) => {
          const probs = problemasAbertos.filter((o) => o.carrinhaId === c.id);
          const docs = estadoDocs(c).filter((d) => d.alerta);
          const com = turnosHoje.find((t) => t.carrinhaId === c.id);
          const [cor, estado] = probs.some((o) => o.urgencia === 'alta') ? ['🔴', 'Parada'] : probs.length ? ['🟠', `${probs.length} problema${probs.length > 1 ? 's' : ''}`]
            : docs.length ? ['🟡', docs[0].txt] : ['🟢', 'Operacional'];
          const km = kmAtual(c.id);
          return `<div class="van-estado"><span class="semaforo">${cor}</span><div class="info">${placa(c)} <b>${esc(estado)}</b>
            <small>${[c.modelo, km != null ? num(km) + ' km' : '', com ? `hoje: ${Escalas.nome(com)} ${com.inicio}–${com.fim}` : 'sem turno hoje'].filter(Boolean).map(esc).join(' · ')}</small></div></div>`;
        }).join(''), this.gereProblemas() ? ir('equipa', 'listaOcorrencias', 'Problemas ›') : ''));
      }
      if (this.pode('precos') && !fin) {
        const fat = vsMes.reduce((s, v) => s + N(v.receita), 0), cobrar = vsMes.reduce((s, v) => s + porCobrarViagem(v), 0);
        const porCli = {};
        vsMes.forEach((v) => { if (v.cliente) porCli[v.cliente] = (porCli[v.cliente] || 0) + N(v.receita); });
        const top = Object.entries(porCli).sort((a, b) => b[1] - a[1]).slice(0, 3);
        blocos.push(bloco(`💶 ${mes ? MESES[Number(mes.slice(5, 7)) - 1] : 'Total'}`, linha('Faturado', euro(fat), `${vsMes.length} viagens · ${num(vsMes.reduce((s, v) => s + N(v.kmCarregado) + N(v.kmVazio), 0))} km`) +
          linha('Por cobrar', `<span class="${cobrar ? 'negativo' : ''}">${euro(cobrar)}</span>`) + top.map(([n, v], i) => linha(`${['🥇', '🥈', '🥉'][i]} ${esc(n)}`, euro(v))).join('')));
      }
    }

    // ---- RH: aniversários, ausências, salários, documentos, dados em falta ----
    if (rh && !fin) {
      const aniv = this.membros.map((m) => ({ m, p: proximoAniversario(m.data_nascimento) })).filter((x) => x.p && x.p.dias <= 30).sort((a, b) => a.p.dias - b.p.dias);
      blocos.push(bloco('🎂 Aniversários (próximos 30 dias)', aniv.length ? aniv.map(({ m, p }) => linha(esc(m.nome), p.dias === 0 ? '🎉 hoje' : p.dias === 1 ? 'amanhã' : `daqui a ${p.dias} dias`, `${diaMes(String(m.data_nascimento))} · faz ${p.anos} anos`)).join('')
        : '<div class="vazio-mini">Nenhum nos próximos 30 dias.</div>'));
      const semana = dados.ferias.filter((f) => f.estado === 'Aprovado' && f.inicio <= daquiA(7) && f.fim >= hoje).sort((a, b) => a.inicio.localeCompare(b.inicio));
      const pend = dados.ferias.filter((f) => f.estado === 'Pendente');
      blocos.push(bloco('🏖️ Ausências esta semana', (semana.length ? semana.map((f) => linha(esc(this.nomeDe(f._por)), esc(f.tipo), `${dataPT(f.inicio)} → ${dataPT(f.fim)}`)).join('') : '<div class="vazio-mini">Ninguém ausente esta semana.</div>') +
        (this.pode('ferias_aprovar') && pend.length ? linha(`⏳ ${pend.length} pedido${pend.length > 1 ? 's' : ''} por aprovar`, '') : ''), ir('equipa', this.pode('ferias_aprovar') && pend.length ? 'listaAprovar' : 'listaAusencias', 'Férias ›')));
      if (this.pode('salarios') && typeof Salarios !== 'undefined') {
        const m = Salarios.mesAtual(), procs = dados.processamentos.filter((p) => p.mes === m), q = Salarios.param();
        const cont = (e) => procs.filter((p) => p.estado === e).length;
        const liq = procs.reduce((s, p) => s + Salarios.valores(p).liquido, 0), custo = procs.reduce((s, p) => s + Salarios.valores(p).custo, 0);
        const mm = Number(m.slice(5, 7));
        const prox = [[Number(q.mesSubFerias), 'férias'], [Number(q.mesSubNatal), 'Natal']].map(([mes2, n]) => ({ n, faltam: (mes2 - mm + 12) % 12 })).sort((a, b) => a.faltam - b.faltam)[0];
        blocos.push(bloco(`💶 Salários de ${MESES[mm - 1]}`, (procs.length
          ? linha('A pagar', euro(liq), `${cont('Rascunho')} por fechar · ${cont('Fechado')} fechados · ${cont('Pago')} pagos`) + linha('Custo para a empresa', euro(custo))
          : linha('⚙️ Mês ainda não preparado', '', `${Salarios.fichas().length} fichas`)) +
          linha('Próximo subsídio', prox.faltam === 0 ? `de ${prox.n} este mês` : `de ${prox.n} daqui a ${prox.faltam} ${prox.faltam === 1 ? 'mês' : 'meses'}`),
          ir('equipa', 'tabelaSalarios', 'Folha ›')));
      }
      const docs = this.membros.flatMap((m) => estadoDocsPessoa(m, 60).filter((d) => d.alerta).map((d) => ({ m, d }))).sort((a, b) => a.d.dias - b.d.dias);
      const faltam = this.membros.filter((m) => !this.perfilCompleto(m));
      if (docs.length || faltam.length) {
        blocos.push(bloco('📋 Por tratar', docs.map(({ m, d }) => linha(`🪪 ${esc(m.nome)}`, `<span class="badge ${d.cls}">${esc(d.dias < 0 ? 'expirou' : d.dias + ' dias')}</span>`, esc(d.nome))).join('') +
          faltam.map((m) => linha(`👤 ${esc(m.nome)}`, '', 'Falta telemóvel ou data de nascimento')).join(''), ir('equipa', 'listaPessoas', 'Pessoas ›')));
      }
    }

    // ---- O meu último recibo ----
    const rec = (dados.processamentos || []).filter((p) => p.userId === eu && ['Fechado', 'Pago'].includes(p.estado)).sort((a, b) => b.mes.localeCompare(a.mes))[0];
    if (rec && typeof Salarios !== 'undefined') {
      blocos.push(bloco('🧾 O meu último recibo', linha(`${MESES[Number(rec.mes.slice(5, 7)) - 1]} ${rec.mes.slice(0, 4)}`, euro(Salarios.valores(rec).liquido), rec.estado === 'Pago' ? '✓ pago' : 'por pagar'),
        ir('equipa', 'listaRecibos', 'Recibos ›')));
    }
    $('#painelBlocos').innerHTML = blocos.join('');
  },

  desenharOcorrencias() {
    const ordemEstado = { Aberto: 0, 'Em reparação': 1, Resolvido: 2 };
    const ordemUrg = { alta: 0, media: 1, baixa: 2 };
    let lista = dados.ocorrencias.slice().sort((a, b) => (ordemEstado[a.estado] ?? 3) - (ordemEstado[b.estado] ?? 3)
      || (ordemUrg[a.urgencia] ?? 3) - (ordemUrg[b.urgencia] ?? 3) || (b.data + (b.hora || '')).localeCompare(a.data + (a.hora || '')));
    if (this.filtroOc === 'abertos') lista = lista.filter((o) => o.estado !== 'Resolvido');
    $$('#filtroOcorrencias .chip').forEach((c) => c.classList.toggle('ativo', c.dataset.f === this.filtroOc));
    const gere = this.gereProblemas();
    $('#listaOcorrencias').innerHTML = lista.length ? lista.map((o) => {
      const van = dados.carrinhas.find((c) => c.id === o.carrinhaId);
      const [ucls, utxt] = URGENCIA[o.urgencia] || URGENCIA.media;
      const [ecls, etxt] = ESTADO_OC[o.estado] || ESTADO_OC.Aberto;
      const acoes = gere ? (o.estado === 'Resolvido'
        ? `<button class="mini" data-oc="${o.id}" data-estado="Aberto">↩ Reabrir</button>`
        : `${o.estado === 'Aberto' ? `<button class="mini" data-oc="${o.id}" data-estado="Em reparação">🔧 Em reparação</button>` : ''}
           <button class="mini ok" data-oc="${o.id}" data-estado="Resolvido">✓ Resolvido</button>`) : '';
      return `<div class="item oc urg-${o.urgencia || 'media'}"><div class="info">
          <div class="titulo">${esc(o.tipo)} ${van ? `<span class="placa mini"><i>P</i><span>${esc(van.matricula)}</span></span>` : ''}</div>
          <div class="sub texto">${esc(o.descricao)}</div>
          <div class="sub">${dataPT(o.data)}${o.hora ? ' ' + o.hora : ''} · ${esc(this.nomeDe(o._por))}${o.km ? ' · ' + num(o.km) + ' km' : ''}</div>
          <div class="sub"><span class="badge ${ucls}">${utxt}</span><span class="badge ${ecls}">${etxt}</span>
            ${o.foto ? `<button class="badge neutro abrirFicheiro" data-caminho="${esc(o.foto)}">📷 Foto</button>` : ''}</div>
          ${o.resolucao ? `<div class="sub">✔ ${esc(o.resolucao)}${o.custo ? ' · ' + euro(o.custo) : ''}${o.resolvidoPor ? ' · ' + esc(o.resolvidoPor) : ''}</div>` : ''}
          ${acoes ? `<div class="botoes mini-botoes">${acoes}</div>` : ''}
        </div>
        <div class="direita">${this.podeEditar('ocorrencias', o) ? btnEditar('ocorrencias', o.id) + btnApagar('ocorrencias', o.id) : ''}</div></div>`;
    }).join('') : vazioMsg(this.filtroOc === 'abertos' ? '👍 Nenhum problema por resolver.' : 'Ainda não foram reportados problemas.');
  },

  desenharFerias() {
    const sf = this.saldoFerias();
    $('#saldoFerias').innerHTML = `
      <div class="cartao destaque"><small>Restam ${hojeISO().slice(0, 4)}</small><strong class="positivo">${sf.restam} dias</strong></div>
      <div class="cartao verde"><small>Aprovados</small><strong>${sf.usados} de ${sf.total}</strong></div>
      <div class="cartao"><small>À espera</small><strong>${sf.pendentes} dias</strong></div>`;

    const linha = (f, extra = '', mostrarNome = false) => {
      const [ecls, etxt] = ESTADO_FER[f.estado] || ESTADO_FER.Pendente;
      return `<div class="item"><div class="info">
          <div class="titulo">${mostrarNome ? esc(this.nomeDe(f._por)) + ' · ' : ''}${esc(f.tipo)}</div>
          <div class="sub">${dataPT(f.inicio)}${f.fim !== f.inicio ? ' → ' + dataPT(f.fim) : ''} · ${f.dias} dia${f.dias === 1 ? '' : 's'} úte${f.dias === 1 ? 'il' : 'is'}${f.nota ? ' · ' + esc(f.nota) : ''}</div>
          <div class="sub"><span class="badge ${ecls}">${etxt}</span>${f.motivoRecusa ? ' ' + esc(f.motivoRecusa) : ''}${f.decididoPor && f.estado !== 'Pendente' ? ` <small>· ${esc(f.decididoPor)}</small>` : ''}</div>
          ${extra}</div></div>`;
    };

    const minhas = dados.ferias.filter((f) => this.meu(f)).sort((a, b) => (b.inicio || '').localeCompare(a.inicio || '')).slice(0, 20);
    $('#listaMinhasFerias').innerHTML = minhas.length ? minhas.map((f) => linha(f, f.estado === 'Pendente'
      ? `<div class="botoes mini-botoes"><button class="mini" data-fer-cancelar="${f.id}">Cancelar pedido</button></div>` : '')).join('')
      : vazioMsg('Ainda não pediu férias nem folgas.');

    if (this.pode('ferias_aprovar')) {
      const pend = dados.ferias.filter((f) => f.estado === 'Pendente').sort((a, b) => (a.inicio || '').localeCompare(b.inicio || ''));
      $('#listaAprovar').innerHTML = pend.length ? pend.map((f) => {
        const choques = dados.ferias.filter((o) => o.id !== f.id && o.estado === 'Aprovado' && o._por !== f._por && sobrepoe(o, f))
          .map((o) => this.nomeDe(o._por));
        const sf = this.saldoFerias(f._por || this.user.id);
        return linha(f, `
          ${f.tipo === 'Férias' ? `<div class="sub">Saldo de ${esc(this.nomeDe(f._por))}: restam ${sf.restam} de ${sf.total} dias</div>` : ''}
          ${choques.length ? `<div class="sub negativo">⚠️ Nestes dias também está ausente: ${esc([...new Set(choques)].join(', '))}</div>` : ''}
          <div class="botoes mini-botoes"><button class="mini ok" data-fer-decidir="${f.id}" data-aprovar="1">✓ Aprovar</button>
          <button class="mini mau" data-fer-decidir="${f.id}" data-aprovar="0">✕ Recusar</button></div>`, true);
      }).join('') : vazioMsg('👍 Nenhum pedido à espera.');
    }

    const hoje = hojeISO();
    const aus = dados.ferias.filter((f) => f.estado === 'Aprovado' && (f.fim || '') >= hoje).sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(0, 30);
    $('#listaAusencias').innerHTML = aus.length ? aus.map((f) => `<div class="item"><div class="info">
        <div class="titulo">${f.inicio <= hoje ? '<span class="badge mau">Hoje ausente</span> ' : ''}${esc(this.nomeDe(f._por))}</div>
        <div class="sub">${esc(f.tipo)} · ${dataPT(f.inicio)}${f.fim !== f.inicio ? ' → ' + dataPT(f.fim) : ''} · ${f.dias} dia${f.dias === 1 ? '' : 's'}</div>
      </div></div>`).join('') : vazioMsg('Ninguém ausente nos próximos tempos.');
  },

  desenharPessoas() {
    const ordem = Object.keys(PAPEIS);
    const lista = this.membros.slice().sort((a, b) => ordem.indexOf(a.papel) - ordem.indexOf(b.papel) || a.nome.localeCompare(b.nome));
    const gere = this.pode('pessoas_gerir');
    $('#listaPessoas').innerHTML = lista.map((m) => {
      const podeMexer = gere && (m.papel !== 'patrao' || this.pode('permissoes_gerir'));
      const sf = this.saldoFerias(m.user_id);
      return `<div class="item pessoa"><span class="avatar">${esc(iniciais(m.nome))}</span><div class="info">
          <div class="titulo">${numInterno(m) ? `<span class="badge num-interno">${numInterno(m)}</span> ` : ''}${esc(m.nome)}${m.user_id === this.user.id ? ' <small>(eu)</small>' : ''}</div>
          <div class="sub"><span class="badge papel-${m.papel}">${esc(PAPEIS[m.papel])}</span>
            ${m.user_id ? '' : '<span class="badge medio">Convite por aceitar</span>'}</div>
          <div class="sub">${esc(m.email)}${m.data_nascimento ? ` · 🎂 ${diaMes(m.data_nascimento)}${gere ? ` (${idade(m.data_nascimento)} anos)` : ''}` : ''}</div>
          ${gere && m.contacto_emergencia ? `<div class="sub">🆘 Emergência: ${esc(m.contacto_emergencia)}</div>` : ''}
          ${(gere || this.pode('escalas_gerir') || m.user_id === this.user.id) && estadoDocsPessoa(m).length ? `<div class="sub">🪪 ${m.carta_categorias ? 'Carta ' + esc(m.carta_categorias) + ' · ' : ''}${estadoDocsPessoa(m).map((d) => `<span class="badge ${d.cls}">${esc(d.txt)}</span>`).join(' ')}</div>` : ''}
          ${gere && m.user_id ? `<div class="sub">🏖️ ${sf.restam} de ${m.dias_ferias} dias de férias por gozar</div>` : ''}
          ${gere && !this.perfilCompleto(m) ? `<div class="sub"><span class="badge medio">⚠️ Falta: ${[!m.telefone && 'telemóvel', !m.data_nascimento && 'data de nascimento'].filter(Boolean).join(' e ')}</span></div>` : ''}
          ${m.telefone && m.user_id !== this.user.id ? `<div class="botoes mini-botoes">
            <a class="mini botao-link" href="tel:${esc(soDigitos(m.telefone))}">📞 Ligar</a>
            <a class="mini botao-link" href="https://wa.me/${esc(telWhatsApp(m.telefone))}" target="_blank" rel="noopener">💬 WhatsApp</a></div>` : ''}
        </div>
        <div class="direita">${podeMexer ? `${m.user_id ? '' : `<button class="icone" data-convite="${m.id}" aria-label="Enviar convite">📤</button>`}
          <button class="icone" data-pessoa-editar="${m.id}" aria-label="Editar">✏️</button>
          ${m.user_id !== this.user.id ? `<button class="icone" data-pessoa-remover="${m.id}" aria-label="Remover">🗑️</button>` : ''}` : ''}</div></div>`;
    }).join('');
    const sel = $('#selPapel');
    const atual = sel.value;
    sel.innerHTML = Object.entries(PAPEIS).filter(([k]) => k !== 'patrao' || this.pode('permissoes_gerir'))
      .map(([k, v]) => `<option value="${k}"${k === 'condutor' ? ' selected' : ''}>${v}</option>`).join('');
    sel.value = atual && [...sel.options].some((o) => o.value === atual) ? atual : 'condutor';
  },

  desenharPermissoes() {
    if (!this.pode('permissoes_gerir')) return;
    const sel = $('#selPapelPermissoes');
    const atual = sel.value || 'condutor';
    if (!sel.options.length) {
      sel.innerHTML = Object.entries(PAPEIS).filter(([k]) => k !== 'patrao').map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
    }
    sel.value = atual;
    const tem = new Set(this.papeis[atual] || []);
    $('#listaPermissoes').innerHTML = PERMISSOES.map(([k, txt]) => `<label class="perm"><input type="checkbox" data-perm-chave="${k}" ${tem.has(k) ? 'checked' : ''}>
      <span>${esc(txt)}</span></label>`).join('');
  },
};

/* ---------- Sub-separadores (Equipa: Problemas/Férias/...; Viagens: Viagens/Clientes) ---------- */
const subEscolhido = {};
function mostrarSub(nav, nome) {
  if (!nav) return;
  const chave = nav.dataset.subnav;
  const chips = [...nav.querySelectorAll('[data-sub]')].filter((c) => !c.hidden);
  if (!chips.length) return;
  nome = nome || subEscolhido[chave];
  if (!chips.some((c) => c.dataset.sub === nome)) nome = chips[0].dataset.sub;
  subEscolhido[chave] = nome;
  chips.forEach((c) => c.classList.toggle('ativo', c.dataset.sub === nome));
  nav.parentElement.querySelectorAll(':scope > [data-sub-painel]').forEach((p) => p.classList.toggle('ativo', p.dataset.subPainel === nome));
  if (typeof Organizar !== 'undefined') Organizar.atualizar();
}
document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-subnav] [data-sub]');
  if (c) mostrarSub(c.closest('[data-subnav]'), c.dataset.sub);
});

/* ---------- Formulários e botões ---------- */
ligarFormulario('#formOcorrencias', 'ocorrencias', (f, editId) => {
  const antiga = editId ? dados.ocorrencias.find((x) => x.id === editId) : null;
  const id = editId || novoId();
  const foto = f.fotoFile && f.fotoFile.size ? f.fotoFile : null;
  if (foto) setTimeout(() => Equipa.enviarFoto(id, foto), 0);
  const agora = new Date();
  return {
    id, carrinhaId: f.carrinhaId, tipo: f.tipo, urgencia: f.urgencia, descricao: f.descricao.trim(), km: f.km === '' ? null : N(f.km),
    data: antiga?.data || hojeISO(), hora: antiga?.hora || `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`,
    estado: antiga?.estado || 'Aberto', foto: antiga?.foto || null, resolucao: antiga?.resolucao || '', custo: antiga?.custo || 0,
  };
}, '⚠️ Aviso enviado. Obrigado!');

ligarFormulario('#formGuias', 'guias', (f, editId) => {
  const antiga = editId ? dados.guias.find((x) => x.id === editId) : null;
  const id = editId || novoId();
  const membro = Equipa.membros.find((m) => m.id === f.membroId) || Equipa.eu;
  const gere = Equipa.pode('guias_fazer');
  const ficheiro = gere && f.guiaFile && f.guiaFile.size ? f.guiaFile : null;
  if (ficheiro) {
    if (!Nuvem.user) { aviso('Para anexar a guia, entre na conta.'); return null; }
    setTimeout(() => Equipa.enviarGuia(id, ficheiro), 0);
  }
  return {
    id, data: f.data, membroId: membro?.id || null, userId: membro?.user_id || null, nome: membro?.nome || '',
    carrinhaId: f.carrinhaId || '', carga: f.carga.trim(), quantidade: (f.quantidade || '').trim(), origem: f.origem.trim(), destino: (f.destino || '').trim(),
    cliente: (f.cliente || '').trim(), notas: (f.notas || '').trim(), numero: gere ? (f.numero || '').trim() : antiga?.numero || '',
    estado: antiga?.estado || 'Pedida', ficheiro: antiga?.ficheiro || null, ficheiroNome: antiga?.ficheiroNome || null,
    feitaPor: antiga?.feitaPor || '', feitaEm: antiga?.feitaEm || '', pedidaEm: antiga?.pedidaEm || hojeISO(),
  };
}, '📄 Pedido de guia enviado ao RH');
$('#filtroGuias').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (c) { Equipa.filtroGuias = c.dataset.f; Equipa.desenharGuias(); }
});
$('#inputGuiaPdf').addEventListener('change', (e) => {
  const fich = e.target.files[0], id = e.target.dataset.id;
  e.target.value = '';
  if (!fich || !id) return;
  const g = dados.guias.find((x) => x.id === id);
  const numero = prompt('Nº da guia (opcional):', g?.numero || '');
  Equipa.enviarGuia(id, fich, numero === null ? undefined : numero.trim());
});

ligarFormulario('#formFerias', 'ferias', (f) => {
  if (f.fim < f.inicio) { aviso('A data "Até" tem de ser igual ou depois de "De".'); return null; }
  const dias = diasUteis(f.inicio, f.fim);
  if (!dias && !confirm('Esse período só tem fins de semana/feriados (0 dias úteis). Enviar mesmo assim?')) return null;
  if (f.tipo === 'Férias') {
    const sf = Equipa.saldoFerias();
    if (dias > sf.restam - sf.pendentes &&
        !confirm(`Pediu ${dias} dias mas só tem ${sf.restam - sf.pendentes} disponíveis este ano. Enviar mesmo assim?`)) return null;
  }
  return { tipo: f.tipo, inicio: f.inicio, fim: f.fim, dias, nota: f.nota.trim(), estado: 'Pendente', pedidoEm: hojeISO() };
}, '🏖️ Pedido enviado. Vai receber a resposta aqui.');

$('#formFerias').addEventListener('input', () => {
  const f = $('#formFerias').elements;
  if (f.inicio.value && !f.fim.value) f.fim.value = f.inicio.value;
  const d = diasUteis(f.inicio.value, f.fim.value);
  $('#infoDiasFerias').innerHTML = f.inicio.value && f.fim.value
    ? (f.fim.value < f.inicio.value ? '⚠️ A data "Até" é antes de "De".' : `<b>${d} dia${d === 1 ? '' : 's'} úte${d === 1 ? 'il' : 'is'}</b> (sem fins de semana nem feriados)`) : '';
});

$('#formPessoas').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const ok = await Equipa.guardarPessoa(Object.fromEntries(new FormData(form)), form.dataset.editId);
  if (ok) { sairEdicao(form); form.elements.dias_ferias.value = 22; $('#blocoSenhaInicial').hidden = false; }
});
$('#formPessoas .cancelar').addEventListener('click', () => { sairEdicao($('#formPessoas')); $('#formPessoas').elements.dias_ferias.value = 22; $('#blocoSenhaInicial').hidden = false; });

$('#formCriarEmpresa').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  if (!confirm(`Criar a empresa "${f.empresa}"?\n\nOs dados que já tem neste site passam para a empresa e fica como Patrão.`)) return;
  const b = e.target.querySelector('button[type=submit]');
  b.disabled = true;
  try { await Equipa.criarEmpresa(f.empresa.trim(), f.nome.trim()); } finally { b.disabled = false; }
});

$('#filtroOcorrencias').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (c) { Equipa.filtroOc = c.dataset.f; Equipa.desenharOcorrencias(); }
});
$('#selPapelPermissoes').addEventListener('change', () => Equipa.desenharPermissoes());
$('#listaPermissoes').addEventListener('change', (e) => {
  const c = e.target.closest('[data-perm-chave]');
  if (c) Equipa.mudarPermissao($('#selPapelPermissoes').value, c.dataset.permChave, c.checked);
});

$('#detMeusDocs').addEventListener('toggle', (e) => { if (e.target.open) { Equipa.desenharFotosDocs(); Equipa.lerFotosDocs(); } });
$('#fotosDocs').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.docJuntar) { Equipa.docEscolhido = d.docJuntar; $('#ficheiroDoc').click(); }
  else if (d.docVer) Equipa.verFotoDoc(d.docVer);
  else if (d.docApagar) Equipa.apagarFotoDoc(d.docApagar);
  else if ('docReler' in d) Equipa.lerFotosDocs();
});
$('#ficheiroDoc').addEventListener('change', (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (f) Equipa.enviarFotoDoc(Equipa.docEscolhido, f);
});
$('#formMeusDocs').addEventListener('submit', (e) => {
  e.preventDefault();
  Equipa.guardarMeusDocs(Object.fromEntries(new FormData(e.target)));
});
$('#formMeuPerfil').addEventListener('submit', (e) => {
  e.preventDefault();
  Equipa.guardarMeuPerfil(Object.fromEntries(new FormData(e.target)));
});

document.addEventListener('click', (e) => {
  const t = e.target.closest('button, a, .aviso-item[data-ir]');
  if (!t) return;
  const d = t.dataset;
  if (d.ir) {
    $(`#abas button[data-aba="${d.ir}"]`).click();
    if (d.foco) setTimeout(() => {
      const el = $('#' + d.foco);
      if (!el) return;
      const painel = el.closest('[data-sub-painel]');
      if (painel) mostrarSub(painel.parentElement.querySelector(':scope > [data-subnav]'), painel.dataset.subPainel);
      if (el.tagName === 'DETAILS') el.open = true;
      Organizar.revelar(el);
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  } else if (d.guiaViagem) {
    const g = dados.guias.find((x) => x.id === d.guiaViagem);
    if (!g) return;
    preencherViagem({ data: g.data, carrinhaId: g.carrinhaId, cliente: g.cliente, origem: g.origem, destino: g.destino,
      notas: [g.numero ? 'Guia nº ' + g.numero : 'Guia', g.carga, g.quantidade].filter(Boolean).join(' · ') },
    { guia: g, msg: `📄 Dados da guia${g.numero ? ' nº ' + esc(g.numero) : ''} (${esc(g.carga)}). Falta pôr os km${pode('precos') ? ' e o preço' : ''}. O PDF da guia fica junto à viagem.` });
    $('#formViagens').elements.cliente.dispatchEvent(new Event('change'));
    aviso('🚚 Dados da guia preenchidos — falta pôr os km');
  } else if (d.guiaPdf) {
    const inp = $('#inputGuiaPdf'); inp.dataset.id = d.guiaPdf; inp.click();
  } else if (d.oc) Equipa.mudarOcorrencia(d.oc, d.estado);
  else if (d.ferDecidir) Equipa.decidirFerias(d.ferDecidir, d.aprovar === '1');
  else if (d.ferCancelar) {
    const f = dados.ferias.find((x) => x.id === d.ferCancelar);
    if (f && confirm('Cancelar este pedido?')) { f.estado = 'Cancelado'; guardar(); desenhar(); aviso('Pedido cancelado'); }
  } else if (d.convite) Equipa.convidar(d.convite);
  else if (d.pessoaRemover) Equipa.removerPessoa(d.pessoaRemover);
  else if (d.pessoaEditar) {
    const m = Equipa.membros.find((x) => x.id === d.pessoaEditar);
    const form = $('#formPessoas');
    if (!m) return;
    ['nome', 'email', 'telefone', 'papel', 'dias_ferias', 'data_entrada', 'data_nascimento', 'contacto_emergencia',
      'carta_validade', 'carta_categorias', 'cqm_validade', 'tacografo_validade', 'exame_medico_validade', 'numero_interno'].forEach((k) => { form.elements[k].value = m[k] ?? ''; });
    form.dataset.editId = m.id;
    $('#blocoSenhaInicial').hidden = !!m.user_id;
    form.querySelector('.tituloForm').textContent = '✏️ A editar ' + m.nome;
    form.querySelector('.cancelar').hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (t.classList.contains('abrirFicheiro')) Equipa.abrirFicheiro(d.caminho);
});

/* ---------- Mensagens à equipa (RH → todos, condutores, ou quem escolher) ---------- */
const PAPEIS_PLURAL = { patrao: 'Patrão', rh: 'RH', contabilidade: 'Contabilidade', logistica: 'Logística', condutor: 'Condutores', mecanico: 'Mecânicos', marketing: 'Marketing' };
const semAcentos = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const Mensagens = {
  sel: new Set(), procura: '',
  chave() { return 'frota-msg-lidas-' + (Equipa.user?.id || ''); },
  lidas() { try { return new Set(JSON.parse(localStorage.getItem(this.chave()) || '[]')); } catch (e) { return new Set(); } },
  marcarLidas(ids) {
    if (!ids.length) return;
    const l = this.lidas(); ids.forEach((i) => l.add(i));
    try { localStorage.setItem(this.chave(), JSON.stringify([...l].slice(-500))); } catch (e) { /* */ }
  },
  todas() { return (dados.mensagens || []).slice().sort((a, b) => String(b.em || b.data).localeCompare(String(a.em || a.data))); },
  minhas() { const u = Equipa.user?.id; return this.todas().filter((m) => u && (m.para || []).includes(u)); },
  porLer() { if (!Equipa.empresa) return []; const l = this.lidas(); return this.minhas().filter((m) => !l.has(m.id) && m.deId !== Equipa.user?.id); },
  // pessoas a quem se pode escrever (todas menos eu)
  pessoas() {
    return Equipa.membros.filter((m) => m.user_id !== Equipa.user?.id)
      .sort((a, b) => (a.numero_interno || 1e9) - (b.numero_interno || 1e9) || a.nome.localeCompare(b.nome));
  },
  // "3, 5, 10-12" → números; texto → nome / email / papel
  combina(m, q) {
    q = q.trim();
    if (!q) return true;
    if (/^[\d\s,;-]+$/.test(q) && /\d/.test(q)) {
      return q.split(/[\s,;]+/).filter(Boolean).some((t) => {
        const r = t.match(/^(\d+)-(\d+)$/);
        return r ? m.numero_interno >= Number(r[1]) && m.numero_interno <= Number(r[2]) : Number(t) === m.numero_interno;
      });
    }
    const s = semAcentos(q);
    return [m.nome, m.email, PAPEIS[m.papel], PAPEIS_PLURAL[m.papel]].some((x) => semAcentos(x).includes(s));
  },
  escolhidos() { return this.pessoas().filter((m) => this.sel.has(m.id)); },
  desenhar() {
    if (!Equipa.empresa) return;
    const n = this.porLer().length;
    $('#numMensagens').hidden = !n; $('#numMensagens').textContent = n;
    if (Equipa.pode('mensagens_enviar')) this.desenharForm();
    this.desenharLista();
  },
  desenharForm() {
    const pessoas = this.pessoas();
    [...this.sel].forEach((id) => { if (!pessoas.some((m) => m.id === id)) this.sel.delete(id); });
    const papeis = Object.keys(PAPEIS).filter((p) => pessoas.some((m) => m.papel === p));
    const tudo = (lista) => lista.length && lista.every((m) => this.sel.has(m.id));
    $('#gruposDestino').innerHTML = [`<button type="button" class="chip ${tudo(pessoas) ? 'ativo' : ''}" data-grupo="todos">Todos (${pessoas.length})</button>`,
      ...papeis.map((p) => { const l = pessoas.filter((m) => m.papel === p); return `<button type="button" class="chip ${tudo(l) ? 'ativo' : ''}" data-grupo="${p}">${PAPEIS_PLURAL[p]} (${l.length})</button>`; }),
      this.sel.size ? '<button type="button" class="chip" data-grupo="limpar">✕ Limpar</button>' : ''].join('');
    const vis = pessoas.filter((m) => this.combina(m, this.procura));
    $('#listaDestinos').innerHTML = (this.procura && vis.length > 1 ? `<label class="destino"><input type="checkbox" data-destino-todos ${tudo(vis) ? 'checked' : ''}><span class="nome"><b>Marcar os ${vis.length} mostrados</b></span></label>` : '')
      + (vis.length ? vis.map((m) => `<label class="destino ${this.sel.has(m.id) ? 'on' : ''}"><input type="checkbox" data-destino="${m.id}" ${this.sel.has(m.id) ? 'checked' : ''}>
        <span class="num">${numInterno(m) || '—'}</span><span class="nome">${esc(m.nome)}<small>${esc(PAPEIS[m.papel] || '')}${m.user_id ? '' : ' · ainda sem conta na app'}</small></span></label>`).join('')
        : `<div class="vazio">${pessoas.length ? 'Ninguém com esse nome ou nº.' : 'Ainda não há mais pessoas na equipa.'}</div>`);
    const esc_ = this.escolhidos(), comConta = esc_.filter((m) => m.user_id).length;
    $('#resumoDestinos').innerHTML = esc_.length
      ? `<b>${esc_.length} pessoa${esc_.length > 1 ? 's' : ''}</b> escolhida${esc_.length > 1 ? 's' : ''}: ${esc_.slice(0, 6).map((m) => esc(m.nome.split(' ')[0])).join(', ')}${esc_.length > 6 ? '…' : ''}`
        + (comConta < esc_.length ? ` · <span class="negativo">${esc_.length - comConta} sem conta na app (use email ou SMS)</span>` : '')
      : 'Escolha um grupo em cima ou marque as pessoas.';
    const comTel = esc_.filter((m) => m.telefone);
    $('#blocoWhatsMsg').hidden = comTel.length < 2;
    $('#listaWhatsMsg').innerHTML = comTel.map((m) => `<button type="button" class="mini" data-whats-msg="${m.id}">💬 ${esc(m.nome.split(' ')[0])}${m.numero_interno ? ' (' + m.numero_interno + ')' : ''}</button>`).join('');
  },
  desenharLista() {
    const envia = Equipa.pode('mensagens_enviar'), u = Equipa.user?.id, lidas = this.lidas();
    const lista = envia ? this.todas() : this.minhas();
    $('#listaMensagens').innerHTML = lista.length ? lista.map((m) => {
      const nova = m.deId !== u && (m.para || []).includes(u) && !lidas.has(m.id);
      const para = (m.paraMembros || []);
      return `<div class="item mensagem ${nova ? 'nova' : ''} ${m.urgente ? 'urgente' : ''}"><div class="info">
        <div class="titulo">${m.urgente ? '🔴 ' : ''}${esc(m.assunto || 'Mensagem')}${nova ? ' <span class="badge mau">Nova</span>' : ''}</div>
        <div class="sub">de ${esc(m.de || Equipa.nomeDe(m.deId))} · ${dataPT(m.data)}${m.em ? ' ' + String(m.em).slice(11, 16) : ''}</div>
        <div class="texto">${esc(m.texto)}</div>
        ${envia ? `<div class="para">Para ${para.length} pessoa${para.length === 1 ? '' : 's'}: ${para.slice(0, 12).map((p) => esc(p.nome) + (p.n ? ' (' + p.n + ')' : '')).join(', ')}${para.length > 12 ? '…' : ''}</div>` : ''}
      </div><div class="direita">${envia ? `<button class="icone" data-msg-reenviar="${m.id}" aria-label="Usar outra vez" title="Escrever outra vez para as mesmas pessoas">↻</button>` + btnApagar('mensagens', m.id) : ''}</div></div>`;
    }).join('') : vazioMsg(envia ? 'Ainda não enviou mensagens.' : 'Não tem mensagens.');
  },
  lerForm() {
    const f = $('#formMensagem').elements;
    return { assunto: f.assunto.value.trim(), texto: f.texto.value.trim(), urgente: f.urgente.checked };
  },
  validar(precisaTexto = true) {
    const pessoas = this.escolhidos(), m = this.lerForm();
    if (!pessoas.length) { aviso('Escolha primeiro a quem enviar.'); return null; }
    if (precisaTexto && !m.texto) { aviso('Escreva a mensagem.'); $('#formMensagem').elements.texto.focus(); return null; }
    return { pessoas, ...m };
  },
  assinatura() { return `\n\n— ${Equipa.eu?.nome || ''}${Equipa.empresa?.nome ? ', ' + Equipa.empresa.nome : ''}`; },
  async enviarApp() {
    if (!this.validar()) return;
    // a lista de pessoas pode estar antiga (alguém criou conta entretanto)
    try { await Equipa.carregarEquipa(); } catch (e) { /* sem internet: usa a que tem */ }
    const v = this.validar();
    if (!v) return;
    const para = v.pessoas.filter((m) => m.user_id);
    if (!para.length) { aviso('Nenhuma destas pessoas tem conta na app. Use o email ou o SMS.'); return; }
    if (para.length < v.pessoas.length && !confirm(`${v.pessoas.length - para.length} das pessoas ainda não têm conta na app e não vão receber.\nEnviar às outras ${para.length}? (Depois pode usar o email ou o SMS para as restantes.)`)) return;
    dados.mensagens.push({ id: novoId(), _por: Equipa.userId(), deId: Equipa.user?.id, de: Equipa.eu?.nome || '', data: hojeISO(), em: new Date().toISOString(),
      assunto: v.assunto, texto: v.texto, urgente: v.urgente, para: para.map((m) => m.user_id),
      paraMembros: v.pessoas.map((m) => ({ id: m.id, nome: m.nome, n: m.numero_interno || null, conta: !!m.user_id })) });
    guardar(); desenhar();
    aviso(`📢 Mensagem enviada a ${para.length} pessoa${para.length > 1 ? 's' : ''}`);
    this.limpar();
  },
  limpar() {
    const f = $('#formMensagem');
    f.reset(); this.sel.clear(); this.procura = ''; $('#procurarDestino').value = ''; this.desenharForm();
  },
  // Gmail: no iPhone abre a app Gmail; no Android o email (Gmail); no PC o Gmail no navegador
  gmail() {
    const v = this.validar(false);
    if (!v) return;
    const emails = v.pessoas.map((m) => m.email).filter(Boolean);
    const assunto = v.assunto || `Mensagem ${Equipa.empresa?.nome ? 'da ' + Equipa.empresa.nome : 'da empresa'}`;
    const corpo = v.texto ? v.texto + this.assinatura() : '';
    const e = encodeURIComponent, um = emails.length === 1;
    const para = um ? `to=${e(emails[0])}` : `bcc=${e(emails.join(','))}`;
    const mailto = `mailto:${um ? e(emails[0]) : ''}?${um ? '' : 'bcc=' + e(emails.join(',')) + '&'}subject=${e(assunto)}&body=${e(corpo)}`;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    if (ios) {
      // se a app Gmail não estiver instalada, passa para a app de email do iPhone
      const t = setTimeout(() => { if (document.visibilityState === 'visible') location.href = mailto; }, 1500);
      document.addEventListener('visibilitychange', () => clearTimeout(t), { once: true });
      location.href = `googlegmail:///co?${para}&subject=${e(assunto)}&body=${e(corpo)}`;
    } else if (/Android/.test(ua)) location.href = mailto;
    else window.open(`https://mail.google.com/mail/?view=cm&fs=1&${um ? 'to' : 'bcc'}=${e(emails.join(','))}&su=${e(assunto)}&body=${e(corpo)}`, '_blank');
  },
  // WhatsApp: 1 pessoa → conversa dela; várias → escolher o grupo ou os contactos
  whatsapp() {
    const v = this.validar(false);
    if (!v) return;
    const txt = [v.assunto, v.texto].filter(Boolean).join('\n\n') + (v.texto ? this.assinatura() : '');
    const tels = v.pessoas.filter((m) => m.telefone);
    const url = tels.length === 1 ? `https://wa.me/${telWhatsApp(tels[0].telefone)}?text=${encodeURIComponent(txt)}` : `https://wa.me/?text=${encodeURIComponent(txt)}`;
    if (!window.open(url, '_blank')) location.href = url;
  },
  sms() {
    const v = this.validar(false);
    if (!v) return;
    const nums = v.pessoas.map((m) => m.telefone && '+' + telWhatsApp(m.telefone)).filter(Boolean);
    if (!nums.length) { aviso('Estas pessoas não têm telemóvel na ficha.'); return; }
    const corpo = encodeURIComponent([v.assunto, v.texto].filter(Boolean).join('\n\n') + (v.texto ? this.assinatura() : ''));
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    location.href = ios ? `sms:/open?addresses=${nums.join(',')}&body=${corpo}` : `sms:${nums.join(',')}?body=${corpo}`;
  },
  whats(id) {
    const m = Equipa.membros.find((x) => x.id === id), v = this.lerForm();
    if (!m?.telefone) return;
    const txt = [v.assunto, v.texto].filter(Boolean).join('\n\n') + (v.texto ? this.assinatura() : '');
    window.open(`https://wa.me/${telWhatsApp(m.telefone)}?text=${encodeURIComponent(txt)}`, '_blank');
  },
};
$('#gruposDestino').addEventListener('click', (e) => {
  const c = e.target.closest('[data-grupo]');
  if (!c) return;
  const g = c.dataset.grupo, pessoas = Mensagens.pessoas();
  if (g === 'limpar') Mensagens.sel.clear();
  else {
    const l = g === 'todos' ? pessoas : pessoas.filter((m) => m.papel === g);
    const todos = l.every((m) => Mensagens.sel.has(m.id));
    l.forEach((m) => (todos ? Mensagens.sel.delete(m.id) : Mensagens.sel.add(m.id)));
  }
  Mensagens.desenharForm();
});
$('#listaDestinos').addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.destino) { if (t.checked) Mensagens.sel.add(t.dataset.destino); else Mensagens.sel.delete(t.dataset.destino); }
  else if ('destinoTodos' in t.dataset) Mensagens.pessoas().filter((m) => Mensagens.combina(m, Mensagens.procura)).forEach((m) => (t.checked ? Mensagens.sel.add(m.id) : Mensagens.sel.delete(m.id)));
  Mensagens.desenharForm();
});
$('#procurarDestino').addEventListener('input', (e) => { Mensagens.procura = e.target.value; Mensagens.desenharForm(); });
// Enter na procura por números marca logo essas pessoas
$('#procurarDestino').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const vis = Mensagens.pessoas().filter((m) => Mensagens.combina(m, Mensagens.procura));
  vis.forEach((m) => Mensagens.sel.add(m.id));
  Mensagens.procura = ''; e.target.value = ''; Mensagens.desenharForm();
  if (vis.length) aviso(`✓ ${vis.length} pessoa${vis.length > 1 ? 's' : ''} marcada${vis.length > 1 ? 's' : ''}`);
});
$('#formMensagem').addEventListener('submit', (e) => { e.preventDefault(); Mensagens.enviarApp(); });
$('#msgGmail').addEventListener('click', () => Mensagens.gmail());
$('#msgWhats').addEventListener('click', () => Mensagens.whatsapp());
$('#msgSms').addEventListener('click', () => Mensagens.sms());
document.addEventListener('click', (e) => {
  const w = e.target.closest('[data-whats-msg]');
  if (w) { Mensagens.whats(w.dataset.whatsMsg); return; }
  const r = e.target.closest('[data-msg-reenviar]');
  if (r) {
    const m = dados.mensagens.find((x) => x.id === r.dataset.msgReenviar);
    if (!m) return;
    Mensagens.sel = new Set((m.paraMembros || []).map((p) => p.id));
    const f = $('#formMensagem').elements;
    f.assunto.value = m.assunto || ''; f.texto.value = m.texto || ''; f.urgente.checked = !!m.urgente;
    Mensagens.desenharForm();
    $('#formMensagem').scrollIntoView({ behavior: 'smooth', block: 'start' });
    aviso('↻ Mesmas pessoas e texto — altere e envie');
  }
  // abrir as mensagens marca-as como lidas
  const chip = e.target.closest('[data-sub="mensagens"]');
  if (chip && Equipa.pode('mensagens_enviar')) Equipa.carregarEquipa().then(() => Mensagens.desenharForm()).catch(() => {});
  if (chip || (e.target.closest('[data-foco="listaMensagens"]'))) {
    setTimeout(() => { Mensagens.desenharLista(); Mensagens.marcarLidas(Mensagens.minhas().map((m) => m.id)); setTimeout(() => desenhar(), 1500); }, 100);
  }
});

/* (o arranque está no fim de rh.js) */
