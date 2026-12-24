'use strict';
/* =====================================================================
   Orçamento em PDF, feito no próprio telemóvel (sem bibliotecas).
   desenho() devolve as páginas como listas de operações; as mesmas operações
   servem para o PDF (paraPdf) e para a imagem que se vê no ecrã (paraCanvas).
   ===================================================================== */
const OrcPdf = {
  // larguras da Helvetica (normal e negrito), caracteres 32 a 255 em cp1252
  L: [[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,278,556,278,222,556,333,1000,556,556,333,1000,667,333,1000,278,611,278,278,222,222,333,333,350,556,1000,333,1000,500,333,944,278,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,537,333,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,549,611,556,556,556,556,500,556,500],
    [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,278,556,278,278,556,500,1000,556,556,333,1000,667,333,1000,278,611,278,278,278,278,500,500,350,556,1000,333,1000,556,333,944,278,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,556,333,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,549,611,611,611,611,611,556,611,556]],
  EXTRA: { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151 },
  logo: null,
  bytes(t) { return [...String(t).normalize('NFC').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/→/g, '-')].map((c) => this.EXTRA[c] || (c.codePointAt(0) >= 32 && c.codePointAt(0) < 256 && !(c.codePointAt(0) > 126 && c.codePointAt(0) < 160) ? c.codePointAt(0) : 63)); },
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
    txt(`IVA (${num(o.ivaTaxa)}%)`, 330, y, 10.5); txt(euro(o.iva), D - 8, y, 10.5, { al: 'd' }); y += 10;
    ret(322, y, D - 322, 27, VERM); txt('TOTAL', 330, y + 18, 12.5, br); txt(euro(o.total), D - 8, y + 18, 12.5, { ...br, al: 'd' }); y += 54;
    if (o.notas) bloco('Notas', o.notas);
    if (p.condOrc) bloco('Condições', p.condOrc);
    cabe(70); y += 38;
    ret(E, y, 215, 0.8, PRETO); ret(D - 215, y, 215, 0.8, PRETO);
    txt('Transportes Freitas', E, y + 13, 9, { cor: CINZA }); txt('Aceite pelo cliente (assinatura e data)', D - 215, y + 13, 9, { cor: CINZA });
    pags.forEach((g, i) => { const pe = (s, x, al) => g.push({ t: 'txt', s, x: al === 'd' ? x - this.larg(s, 8.5) : x, y: 818, tam: 8.5, neg: false, cor: CINZA }); pe('Este documento é um orçamento. Não serve de fatura.', E); pe(`Página ${i + 1} de ${pags.length}`, D, 'd'); });
    return pags;
  },

  paraCanvas(ops) {
    const k = 2, cv = document.createElement('canvas'); cv.width = 595 * k; cv.height = 842 * k;
    const x = cv.getContext('2d'), cor = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`; x.scale(k, k); x.fillStyle = '#fff'; x.fillRect(0, 0, 595, 842);
    ops.forEach((o) => {
      if (o.t === 'img') x.drawImage(this.logo.img, o.x, o.y, o.w, o.h);
      else if (o.t === 'ret') { x.fillStyle = cor(o.cor); x.fillRect(o.x, o.y, o.w, o.h); }
      else { x.fillStyle = cor(o.cor); x.font = `${o.neg ? 'bold ' : ''}${o.tam}px Helvetica, Arial, sans-serif`; x.fillText(o.s, o.x, o.y, this.larg(o.s, o.tam, o.neg) + 0.5); }
    });
    return cv;
  },

  paraPdf(pags, titulo) {
    const n = (v) => +v.toFixed(3), hex = (t) => '<' + this.bytes(t).map((b) => b.toString(16).padStart(2, '0')).join('') + '>';
    const objs = [], add = (s) => objs.push(s), bin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
    const ids = pags.map((_, i) => 6 + i * 2);
    add('<</Type/Catalog/Pages 2 0 R>>'); add(`<</Type/Pages/Count ${pags.length}/Kids[${ids.map((i) => i + ' 0 R').join(' ')}]>>`);
    ['Helvetica', 'Helvetica-Bold'].forEach((f) => add(`<</Type/Font/Subtype/Type1/BaseFont/${f}/Encoding/WinAnsiEncoding>>`));
    const lg = this.logo; add(lg ? [`<</Type/XObject/Subtype/Image/Width ${lg.w}/Height ${lg.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${lg.dados.length}>>stream\n`, lg.dados, '\nendstream'] : 'null');
    pags.forEach((ops, i) => {
      const s = ops.map((o) => o.t === 'img' ? (lg ? `q ${n(o.w)} 0 0 ${n(o.h)} ${n(o.x)} ${n(842 - o.y - o.h)} cm /Im Do Q` : '')
        : o.t === 'ret' ? `${o.cor.join(' ')} rg ${n(o.x)} ${n(842 - o.y - o.h)} ${n(o.w)} ${n(o.h)} re f`
          : `${o.cor.join(' ')} rg BT /F${o.neg ? 2 : 1} ${o.tam} Tf ${n(o.x)} ${n(842 - o.y)} Td ${hex(o.s)} Tj ET`).join('\n');
      add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents ${ids[i] + 1} 0 R/Resources<</Font<</F1 3 0 R/F2 4 0 R>>${lg ? '/XObject<</Im 5 0 R>>' : ''}>>>>`);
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
