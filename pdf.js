'use strict';
/* =====================================================================
   Documentos em PDF, feitos no próprio telemóvel (sem bibliotecas).
   desenho() faz o orçamento; documento() faz qualquer outro a partir do HTML
   simples dos relatórios (h2, table, .l, .grid, .duas, p, svg, .assin, footer).
   Todos levam o logótipo. As duas devolvem as páginas como listas de operações; as mesmas operações
   servem para o PDF (paraPdf) e para a imagem que se vê no ecrã (paraCanvas).
   ===================================================================== */
const OrcPdf = {
  // larguras da Helvetica (normal e negrito), caracteres 32 a 255 em cp1252
  L: [[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,278,556,278,222,556,333,1000,556,556,333,1000,667,333,1000,278,611,278,278,222,222,333,333,350,556,1000,333,1000,500,333,944,278,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,537,333,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,549,611,556,556,556,556,500,556,500],
    [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,278,556,278,278,556,500,1000,556,556,333,1000,667,333,1000,278,611,278,278,278,278,500,500,350,556,1000,333,1000,556,333,944,278,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,556,333,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,549,611,611,611,611,611,556,611,556]],
  EXTRA: { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151 },
  logo: null,
  bytes(t) { return [...String(t).normalize('NFC').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[→−]/g, '-').replace(/[^\u0020-\u007e\u00a1-\u00ff€‚„…‘’“”•–—]/g, '')].map((c) => this.EXTRA[c] || (c.codePointAt(0) >= 32 && c.codePointAt(0) < 256 && !(c.codePointAt(0) > 126 && c.codePointAt(0) < 160) ? c.codePointAt(0) : 63)); },
  larg(t, tam, neg) { const l = this.L[neg ? 1 : 0]; return this.bytes(t).reduce((s, b) => s + (l[b - 32] || 556), 0) * tam / 1000; },
  partir(t, max, tam, neg) {
    const out = [];
    String(t || '').split('\n').forEach((par) => {
      let linha = '';
      par.split(/\s+/).forEach((p) => {
        while (this.larg(p, tam, neg) > max) { // palavra maior do que a linha
          let n = p.length; while (n > 1 && this.larg(p.slice(0, n), tam, neg) > max) n--;
          if (linha) { out.push(linha); linha = ''; } out.push(p.slice(0, n)); p = p.slice(n);
        }
        const nova = linha ? linha + ' ' + p : p;
        if (this.larg(nova, tam, neg) > max) { out.push(linha); linha = p; } else linha = nova;
      });
      out.push(linha);
    });
    return out;
  },
  // Logótipo em JPEG; fica preparado para o PDF sair logo a seguir ao toque.
  async preparar() {
    if (this.logo) return;
    const i = new Image(); i.src = 'img/logo-simples.png'; await i.decode();
    const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0);
    const bin = atob(c.toDataURL('image/jpeg', 0.92).split(',')[1]);
    this.logo = { img: c, w: c.width, h: c.height, dados: Uint8Array.from(bin, (k) => k.charCodeAt(0)) };
  },

  desenho(c, o) {
    const p = P(), E = 46, D = 549, W = D - E, pags = [[]], VERM = [0.80, 0.03, 0.03], PRETO = [0.08, 0.08, 0.09], CINZA = [0.38, 0.40, 0.43];
    let y = 0;
    const op = (x) => pags.at(-1).push(x);
    const txt = (t, x, yy, tam = 10, { neg = false, cor = PRETO, al = 'e' } = {}) => op({ t: 'txt', s: String(t), x: al === 'd' ? x - this.larg(t, tam, neg) : x, y: yy, tam, neg, cor });
    const ret = (x, yy, w, h, cor) => op({ t: 'ret', x, y: yy, w, h, cor });
    const cabe = (h) => { if (y + h > 785) { pags.push([]); y = 56; } };
    const bloco = (titulo, texto) => {
      const ls = this.partir(texto, W, 9.5); cabe(34);
      txt(titulo, E, y, 11, { neg: true }); y += 15;
      ls.forEach((l) => { cabe(13); txt(l, E, y, 9.5, { cor: CINZA }); y += 13; }); y += 9;
    };
    // cabeçalho
    if (this.logo) op({ t: 'img', x: E, y: 36, w: 230, h: 230 * this.logo.h / this.logo.w });
    [p.empNif && 'NIF ' + p.empNif, p.empMorada, p.empTelefone && 'Tel.: ' + p.empTelefone, p.empEmail].filter(Boolean).forEach((l, i) => txt(l, D, 46 + i * 13, 9.5, { cor: CINZA, al: 'd' }));
    ret(E, 100, W, 3, VERM);
    txt('Orçamento ' + o.numero, E, 136, 22, { neg: true });
    txt('Data: ' + dataPT(o.data), D, 126, 10, { al: 'd' }); txt('Válido até: ' + dataPT(somaDias(o.data, o.validade)), D, 140, 10, { al: 'd' });
    // cliente e transporte, lado a lado
    const col = (x, titulo, linhas) => { let yy = 172; txt(titulo, x, yy, 11, { neg: true, cor: VERM }); yy += 17; linhas.filter(Boolean).forEach(([l, neg]) => this.partir(l, 238, 10, neg).forEach((z) => { txt(z, x, yy, 10, { neg }); yy += 14; })); return yy; };
    const f = [o.origem && ['Recolha: ' + o.origem], o.destino && ['Entrega: ' + o.destino], !o.origem && !o.destino && o.obra && [o.obra], o.dataServico && ['Dia: ' + dataPT(o.dataServico)],
      o.mercadoria && ['Mercadoria: ' + o.mercadoria], N(o.pesoKg) && ['Peso: ' + num(o.pesoKg) + ' kg']];
    y = Math.max(col(E, 'Cliente', [[c.nome, true], c.nif && ['NIF ' + c.nif], c.morada && [c.morada], c.contacto && ['A/c ' + c.contacto], c.telefone && [c.telefone], c.email && [c.email]]),
      f.some(Boolean) ? col(E + 262, 'Transporte', f) : 0) + 14;
    // tabela
    ret(E, y, W, 22, PRETO);
    const br = { neg: true, cor: [1, 1, 1] };
    txt('Descrição', E + 8, y + 15, 9.5, br); txt('Qtd.', 372, y + 15, 9.5, { ...br, al: 'd' }); txt('Preço', 456, y + 15, 9.5, { ...br, al: 'd' }); txt('Total', D - 8, y + 15, 9.5, { ...br, al: 'd' }); y += 22;
    o.linhas.forEach((l) => {
      const ls = this.partir(l.descricao, 262, 10); cabe(ls.length * 13 + 12);
      const yy = y + 16; ls.forEach((z, i) => txt(z, E + 8, yy + i * 13, 10));
      txt(`${num(l.qtd, l.qtd % 1 ? 2 : 0)} ${l.unidade}`, 372, yy, 10, { al: 'd' }); txt(euro(l.preco), 456, yy, 10, { al: 'd' }); txt(euro(cent(l.qtd * l.preco)), D - 8, yy, 10, { al: 'd' });
      y += ls.length * 13 + 11; ret(E, y, W, 0.6, [0.82, 0.83, 0.85]);
    });
    cabe(84); y += 20;
    txt('Total sem IVA', 330, y, 10.5); txt(euro(o.base), D - 8, y, 10.5, { al: 'd' }); y += 17;
    txt(o.ue ? 'IVA – autoliquidação' : `IVA (${num(o.ivaTaxa)}%)`, 330, y, 10.5); txt(euro(o.iva), D - 8, y, 10.5, { al: 'd' }); y += 10;
    ret(322, y, D - 322, 27, VERM); txt('TOTAL', 330, y + 18, 12.5, br); txt(euro(o.total), D - 8, y + 18, 12.5, { ...br, al: 'd' }); y += 54;
    if (o.notas) bloco('Notas', o.notas);
    const cond = Comercial.condicoes(o); if (cond) bloco('Condições', cond);
    cabe(70); y += 38;
    ret(E, y, 215, 0.8, PRETO); ret(D - 215, y, 215, 0.8, PRETO);
    txt('Transportes Freitas', E, y + 13, 9, { cor: CINZA }); txt('Aceite pelo cliente (assinatura e data)', D - 215, y + 13, 9, { cor: CINZA });
    pags.forEach((g, i) => { const pe = (s, x, al) => g.push({ t: 'txt', s, x: al === 'd' ? x - this.larg(s, 8.5) : x, y: 818, tam: 8.5, neg: false, cor: CINZA }); pe('Este documento é um orçamento. Não serve de fatura.', E); pe(`Página ${i + 1} de ${pags.length}`, D, 'd'); });
    return pags;
  },

  /* Qualquer documento: título, subtítulo e o HTML do corpo. Deita a folha se houver tabelas com muitas colunas. */
  documento(titulo, sub, html) {
    const raiz = document.createElement('div'); raiz.innerHTML = html;
    const largo = [...raiz.querySelectorAll('table')].some((t) => Math.max(0, ...[...t.rows].map((l) => l.cells.length)) > 8), pw = largo ? 842 : 595, ph = largo ? 595 : 842;
    const E = 42, D = pw - E, pags = [[]], VERM = [0.80, 0.03, 0.03], PRETO = [0.08, 0.08, 0.09], CINZA = [0.38, 0.40, 0.43], CLARO = [0.85, 0.86, 0.88], p = P();
    let y = 0, x0 = E, w0 = D - E, rodape = '';
    const op = (o) => pags.at(-1).push(o), ret = (x, yy, w, h, cor) => op({ t: 'ret', x, y: yy, w, h, cor });
    const txt = (t, x, yy, tam = 9.5, { neg = false, cor = PRETO, al = 'e' } = {}) => op({ t: 'txt', s: String(t), x: al === 'd' ? x - this.larg(t, tam, neg) : x, y: yy, tam, neg, cor });
    const cabe = (h) => { if (y + h > ph - 52) { pags.push([]); y = 50; return true; } return false; };
    const texto = (n) => { const c = n.cloneNode(true); c.querySelectorAll?.('br').forEach((b) => b.replaceWith('\n')); return c.textContent.replace(/[ \t\r\u00a0]+/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).join('\n'); };
    if (this.logo) op({ t: 'img', x: E, y: 32, w: 200, h: 200 * this.logo.h / this.logo.w });
    [p.empNif && 'NIF ' + p.empNif, p.empMorada, p.empTelefone && 'Tel.: ' + p.empTelefone, p.empEmail].filter(Boolean).forEach((l, i) => txt(l, D, 41 + i * 12, 9, { cor: CINZA, al: 'd' }));
    ret(E, 90, D - E, 3, VERM); txt(titulo, E, 118, 18, { neg: true }); y = 134; if (sub) { txt(sub, E, y, 10.5, { cor: CINZA }); y += 14; } y += 8;

    const tabela = (t) => {
      const ls = [...t.rows].map((tr) => ({ cab: !!tr.querySelector('th'), tot: tr.classList.contains('t') || tr.classList.contains('total'), c: [...tr.cells].map((c) => ({ s: texto(c), v: c.colSpan || 1, neg: !!c.querySelector('b') })) })).filter((l) => l.c.length);
      const nc = Math.max(0, ...ls.map((l) => l.c.length)); if (!nc) return;
      const tam = nc > 8 ? 7.6 : 9, max = (w0 * (nc === 2 ? 0.62 : 0.72)) / Math.max(1, nc - 1), W = Array(nc).fill(0);
      ls.forEach((l) => l.c.forEach((c, i) => { if (i && c.v === 1) W[i] = Math.max(W[i], Math.min(max, 9 + Math.max(...c.s.split('\n').map((z) => this.larg(z, tam, true))))); }));
      W[0] = w0 - W.slice(1).reduce((a, b) => a + b, 0);
      const linha = (l) => {
        const cs = l.c.map((c, i) => this.partir(c.s, (c.v > 1 ? w0 : W[i]) - 8, tam, l.cab || l.tot || c.neg)), h = Math.max(1, ...cs.map((c) => c.length)) * (tam + 2.6) + 7;
        if (cabe(h) && !l.cab && ls[0].cab) linha(ls[0]);
        if (l.cab) ret(x0, y, w0, h, PRETO); else if (l.tot) ret(x0, y, w0, h, [0.94, 0.94, 0.95]);
        let x = x0;
        cs.forEach((c, i) => { const o = { neg: l.cab || l.tot || l.c[i].neg, cor: l.cab ? [1, 1, 1] : PRETO }; c.forEach((z, k) => (i ? txt(z, x + W[i] - 4, y + tam + 3 + k * (tam + 2.6), tam, { ...o, al: 'd' }) : txt(z, x + 4, y + tam + 3 + k * (tam + 2.6), tam, o))); x += W[i]; });
        y += h; if (!l.cab) ret(x0, y - 0.5, w0, 0.5, CLARO);
      };
      ls.forEach(linha); y += 10;
    };
    const paragrafo = (s, tam, o) => { this.partir(s, w0, tam, o?.neg).forEach((l) => { cabe(tam + 4); txt(l, x0, y + tam, tam, o); y += tam + 4; }); y += 5; };
    const no = (n) => {
      if (n.nodeType === 3) { const s = n.textContent.trim(); if (s) paragrafo(s, 10); return; }
      if (n.nodeType !== 1 || n.tagName === 'STYLE') return;
      const k = n.classList;
      if (n.tagName === 'FOOTER') { rodape = texto(n); return; }
      if (n.tagName === 'H1') return;
      if (n.tagName === 'H2') { cabe(56); y += 8; ret(x0, y, 3, 12, VERM); txt(texto(n), x0 + 9, y + 10.5, 12, { neg: true }); y += 21; return; }
      if (n.tagName === 'TABLE') { tabela(n); return; }
      if (n.tagName === 'P') { paragrafo(texto(n), k.contains('nota') ? 8.5 : 10, { cor: k.contains('nota') ? CINZA : PRETO, neg: n.children.length === 1 && n.firstElementChild.tagName === 'B' && n.childNodes.length === 1 }); return; }
      if (k.contains('l')) {
        const forte = k.contains('forte'), v = texto(n.lastElementChild), ls = this.partir(texto(n.firstElementChild), w0 - this.larg(v, 10, true) - 14, 10, forte), h = ls.length * 13 + 5; cabe(h);
        ls.forEach((l, i) => txt(l, x0, y + 11 + i * 13, 10, { neg: forte })); txt(v, x0 + w0, y + 11, 10, { neg: true, al: 'd' }); y += h; ret(x0, y - 1, w0, forte ? 1.2 : 0.5, forte ? PRETO : CLARO); return;
      }
      if (k.contains('grid') || k.contains('duas')) {
        cabe(Math.max(...[...n.children].map((c) => Math.max(1, c.children.length))) * 19); const cima = y, X = x0, L = w0; let fim = y; w0 = (L - 24) / 2;
        [...n.children].forEach((c, i) => { x0 = X + (i % 2) * (w0 + 24); y = cima; no(c); fim = Math.max(fim, y); }); x0 = X; w0 = L; y = fim + 8; return;
      }
      if (k.contains('assin')) {
        cabe(70); y += 44; const cs = [...n.children], w = Math.min(215, (w0 - 30) / cs.length); cs.forEach((c, i) => { const x = i ? x0 + w0 - w : x0; ret(x, y, w, 0.8, PRETO); txt(texto(c), x, y + 13, 9, { cor: CINZA }); }); y += 26; return;
      }
      if (n.tagName.toLowerCase() === 'svg') {
        cabe(92); const d = n.querySelector('path')?.getAttribute('d') || '', tr = d.split('M').filter(Boolean).map((t) => t.split('L').map((q) => q.trim().split(/\s+/).map(Number)).filter((q) => q.length === 2 && q.every(isFinite)).map(([a, b]) => [x0 + a * 0.36, y + b * 0.36])).filter((t) => t.length > 1);
        if (tr.length) op({ t: 'lin', tr }); y += 90; return;
      }
      if ([...n.children].some((c) => /^(DIV|TABLE|H2|P)$/.test(c.tagName))) { [...n.childNodes].forEach(no); return; }
      const s = texto(n); if (s) paragrafo(s, 10);
    };
    [...raiz.childNodes].forEach(no);
    rodape ||= `Gerado em ${new Date().toLocaleString('pt-PT')}`;
    pags.forEach((g, i) => { const pe = (s, x) => g.push({ t: 'txt', s, x, y: ph - 24, tam: 8, neg: false, cor: CINZA }), n = `Página ${i + 1} de ${pags.length}`; pe('Transportes Freitas · ' + rodape, E); pe(n, D - this.larg(n, 8)); });
    return { pags, pw, ph };
  },
  // o logótipo nunca pode prender o PDF: ao fim de 3 segundos sai sem ele
  async pronto() { try { await Promise.race([this.preparar(), new Promise((ok) => setTimeout(ok, 3000))]); } catch (e) { /* sai sem logótipo */ } },
  // Mostra um documento no ecrã, com o botão para o enviar ou guardar
  async abrir(titulo, sub, html) {
    await this.pronto();
    try {
      const { pags, pw, ph } = this.documento(titulo, sub, html);
      Comercial.mostrarPdf({ titulo: '📄 ' + titulo, nome: `${titulo} ${sub}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w .-]+/g, ' ').replace(/\s+/g, ' ').trim() + '.pdf', pags, pw, ph });
    } catch (e) { aviso('❌ Não consegui gerar o PDF: ' + (e.message || e)); }
  },

  paraCanvas(ops, pw = 595, ph = 842) {
    const k = 2, cv = document.createElement('canvas'); cv.width = pw * k; cv.height = ph * k; cv.style.aspectRatio = `${pw} / ${ph}`;
    const x = cv.getContext('2d'), cor = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`; x.scale(k, k); x.fillStyle = '#fff'; x.fillRect(0, 0, pw, ph);
    ops.forEach((o) => {
      if (o.t === 'img') x.drawImage(this.logo.img, o.x, o.y, o.w, o.h);
      else if (o.t === 'lin') { x.strokeStyle = '#111'; x.lineWidth = 1.4; x.lineCap = 'round'; o.tr.forEach((t) => { x.beginPath(); t.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); }); }
      else if (o.t === 'ret') { x.fillStyle = cor(o.cor); x.fillRect(o.x, o.y, o.w, o.h); }
      else { x.fillStyle = cor(o.cor); x.font = `${o.neg ? 'bold ' : ''}${o.tam}px Helvetica, Arial, sans-serif`; x.fillText(o.s, o.x, o.y, this.larg(o.s, o.tam, o.neg) + 0.5); }
    });
    return cv;
  },

  paraPdf(pags, titulo, pw = 595, ph = 842) {
    const n = (v) => +v.toFixed(3), hex = (t) => '<' + this.bytes(t).map((b) => b.toString(16).padStart(2, '0')).join('') + '>';
    const objs = [], add = (s) => objs.push(s), bin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
    const ids = pags.map((_, i) => 6 + i * 2);
    add('<</Type/Catalog/Pages 2 0 R>>'); add(`<</Type/Pages/Count ${pags.length}/Kids[${ids.map((i) => i + ' 0 R').join(' ')}]>>`);
    ['Helvetica', 'Helvetica-Bold'].forEach((f) => add(`<</Type/Font/Subtype/Type1/BaseFont/${f}/Encoding/WinAnsiEncoding>>`));
    const lg = this.logo; add(lg ? [`<</Type/XObject/Subtype/Image/Width ${lg.w}/Height ${lg.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${lg.dados.length}>>stream\n`, lg.dados, '\nendstream'] : 'null');
    pags.forEach((ops, i) => {
      const s = ops.map((o) => o.t === 'img' ? (lg ? `q ${n(o.w)} 0 0 ${n(o.h)} ${n(o.x)} ${n(ph - o.y - o.h)} cm /Im Do Q` : '')
        : o.t === 'lin' ? `0.07 0.07 0.07 RG 1.4 w 1 J ${o.tr.map((t) => t.map(([a, b], i) => `${n(a)} ${n(ph - b)} ${i ? 'l' : 'm'}`).join(' ') + ' S').join(' ')}`
        : o.t === 'ret' ? `${o.cor.join(' ')} rg ${n(o.x)} ${n(ph - o.y - o.h)} ${n(o.w)} ${n(o.h)} re f`
          : `${o.cor.join(' ')} rg BT /F${o.neg ? 2 : 1} ${o.tam} Tf ${n(o.x)} ${n(ph - o.y)} Td ${hex(o.s)} Tj ET`).join('\n');
      add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${pw} ${ph}]/Contents ${ids[i] + 1} 0 R/Resources<</Font<</F1 3 0 R/F2 4 0 R>>${lg ? '/XObject<</Im 5 0 R>>' : ''}>>>>`);
      add(`<</Length ${s.length}>>stream\n${s}\nendstream`);
    });
    add(`<</Title${hex(titulo)}/Author${hex('Transportes Freitas')}>>`);
    const partes = [], pos = []; let tam = 0; const junta = (x) => { const b = typeof x === 'string' ? bin(x) : x; partes.push(b); tam += b.length; };
    junta('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    objs.forEach((o, i) => { pos.push(tam); junta(`${i + 1} 0 obj\n`); (Array.isArray(o) ? o : [o]).forEach(junta); junta('\nendobj\n'); });
    const xref = tam;
    junta(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((x) => String(x).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R/Info ${objs.length} 0 R>>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(partes, { type: 'application/pdf' });
  },
};
OrcPdf.preparar().catch(() => { /* sem logótipo o PDF sai na mesma */ });
