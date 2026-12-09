// Leitura do painel do PA (Tasy) por OCR, 100% no navegador (Tesseract.js hospedado no próprio mystudy).
// Nada sai do aparelho. Uso: const {pts} = await PSAOCR.ler(fileOuBlob, p => progresso(p))
(function (root) {
  const BASE = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src.replace(/[^/]*$/, '')) || './';
  const MOTIVOS = ['Dor abdominal', 'Dor no peito', 'Dor torácica', 'Falta de ar', 'Mal estar', 'Infecção', 'Emergência',
    'Diarreia', 'Vômito', 'Náusea', 'Febre', 'Gripe', 'Tosse', 'Dores', 'Alergia', 'Tontura', 'Cefaleia', 'Trauma',
    'Queda', 'Ferimento', 'Retorno', 'Medicação', 'Urgência', 'Hipertensão', 'Convulsão', 'Síncope', 'Dor'];
  const EXAMES = /^(TC|RX|USG?|HEM|PCR|NA|K|CRE|URE|URO|TGO|TGP|DIM|EAS|ECG|TROP|TRO|LAC|GAS|GSA|CK|BHCG|BETA|AMI|LIP|BT|COAG|TP|TTPA|GLI|MG|CA|FA|GGT|ALB|CONTR\w*|URC|HMC|CULT\w*|BIL|LIPA|AMIL)$/;
  const sem = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // corrige letras que o OCR confunde com números
  const num = s => String(s).replace(/[SsＳ]/g, '5').replace(/[OoDQ]/g, '0').replace(/[Il|\]\[!]/g, '1').replace(/B/g, '8').replace(/Z/g, '2').replace(/E/g, '8').replace(/A/g, '4').replace(/G/g, '6').replace(/T/g, '7').replace(/[^\d]/g, '');

  function parseLinhas(lines, opts) {
    opts = opts || {};
    // posição das colunas pelo cabeçalho (se aparecer)
    let xReal = null, xPend = null, xMed = null, xPac = null, xMot = null, xTem = null;
    for (const l of lines) for (const w of l.words || []) {
      const t = sem(w.t);
      if (/^realiza/.test(t)) xReal = w.x0;
      if (/^pendent/.test(t)) xPend = w.x0;
      if (/^medic[oa]$/.test(t) && xMed == null) xMed = w.x0;
      if (/^paciente/.test(t)) xPac = w.x0;
      if (/^motivo/.test(t)) xMot = w.x0;
      if (/^tempo/.test(t)) xTem = w.x0;
    }
    // colunas pelo cabeçalho, em qualquer ordem (Senha, Paciente, Médico, Atendimento…)
    const CHAVES = [['status', /^status/], ['local', /^local$/], ['senha', /^senha/], ['leito', /^leito/], ['paciente', /^pacient|^nome$|^nomedopaciente/], ['motivo', /^motivo/], ['tempo', /^tempo/], ['sexo', /^sexo/],
      ['idade', /^idade/], ['hora', /^hora/], ['atend', /^atendim/], ['medico', /^medico$|^medica$|^profission/], ['inicio', /^inicio/], ['fim', /^fim/],
      ['medicacao', /^medicac/], ['adep', /^adep/], ['real', /^realiza/], ['pend', /^pendent/], ['conv', /^conven/], ['esp', /^especial/], ['class', /^classif|^risco/]];
    let cols = null;
    for (const l of lines) {
      const ws = (l.words || []).flatMap(w => w.t.replace(/([a-zà-ú.])([A-ZÀ-Ú])/g, '$1 $2').split(/\s+/).map((t, i, a) => ({ t, x0: w.x0 + (w.x1 != null ? (w.x1 - w.x0) * i / a.length : 0) })));
      const found = [];
      let prev = '';
      for (const w of ws) { const t = sem(w.t).replace(/[^a-z]/g, ''); const k = CHAVES.find(c => c[1].test(t));
        // "Status paciente" e "Tempo local PA" não são as colunas Paciente / Local
        if (k && !(prev === 'status' && k[0] === 'paciente') && !(prev === 'tempo' && k[0] === 'local') && !found.some(f => f.k === k[0])) found.push({ k: k[0], x: w.x0 });
        prev = t }
      if (found.length >= 4 && found.some(f => f.k === 'paciente')) { cols = found.sort((a, b) => a.x - b.x); break }
    }
    const colDe = x => { if (!cols || x == null) return null; let c = null; for (const k of cols) if (x + 12 >= k.x) c = k.k; return c };
    const rows = [];
    for (const l of lines) {
      const ws = (l.words && l.words.length) ? l.words : l.t.split(/\s+/).map(t => ({ t }));
      const toks = ws.map(w => w.t);
      // atendimento: token de 8 dígitos (após correção), começando por 5
      let ia = -1, atend = '';
      toks.forEach((t, i) => { if (ia >= 0) return; const c = t.replace(/[.,;:]$/, ''); if (c.length < 7 || c.length > 10) return; if (/[a-z]{2}|[/:]/.test(c)) return; const d = num(c); if (/^\d{8,9}$/.test(d) && (c.match(/\d/g) || []).length >= 4) { ia = i; atend = d.length === 8 ? d : '' } });
      if (ia < 0) { if (rows.length && l.y != null && Math.abs(l.y - rows[rows.length - 1].y) < (l.h || 30) * 1.2) rows[rows.length - 1].extra.push(...ws); continue }
      rows.push({ y: l.y, ws, ia, atend, extra: [] });
    }
    // descarta atendimentos com prefixo diferente da maioria (erro de leitura)
    const pref = {}; rows.filter(r => r.atend).forEach(r => pref[r.atend.slice(0, 2)] = (pref[r.atend.slice(0, 2)] || 0) + 1);
    const top = Object.keys(pref).sort((a, b) => pref[b] - pref[a])[0];
    // largura da coluna Senha, pelas senhas lidas com número (ex.: P4033)
    const sx = rows.map(r => r.ws[0]).filter(w => w && w.x1 != null && /^[A-Z][A-Z0-9]{0,2}\d{2,3}$/.test(w.t)).map(w => w.x1);
    const senhaX1 = sx.length >= 2 ? Math.max(...sx) + 10 : null;
    return rows.filter(r => rows.length < 3 || !r.atend || r.atend.slice(0, 2) === top).map(r => {
      const antes = r.ws.slice(0, r.ia), depois = r.ws.slice(r.ia + 1).concat(r.extra);
      const txtA = antes.map(w => w.t).join(' ');
      const o = { atendimento: r.atend };
      // senha (ex.: CI105, P4033, UM316, D5005, OR741)
      const s0 = antes.slice(0, 3).find(w => /^[A-Z][A-Z0-9]{0,2}\d{2,3}$/.test(w.t) && w.t.length >= 4 && w.t.length <= 6);
      if (s0) { const m = s0.t.match(/^([A-Z][A-Z]?)([A-Z0-9]{2,4})$/), d = m && num(m[2]); o.leito = m && /^\d{3,4}$/.test(d) ? m[1] + d : s0.t }
      const sx = sem(txtA).match(/\b(m\w{2,4}ul\w*|f\w{1,3}min\w*|f\w{2,3}nino)\b/);
      if (sx) o.sexo = /^m/.test(sx[1]) ? 'M' : 'F';
      const iS = antes.findIndex(w => /^(m\w{2,4}ul|f\w{1,3}min|f\w{2,3}nin)/i.test(sem(w.t)));
      let id = null;
      if (iS >= 0) { const t = antes.slice(iS + 1).map(w => w.t).filter(t => t !== '—' && t !== '-').join(' ').replace(/^[S]/, '5');
        id = t.match(/^(\d{1,3})\s?a/i) || t.match(/^(\d{1,2})[28]\s?\d{1,2}\s?[mMd]/) || t.match(/^(\d{1,2})[a2]\b/); }
      if (!id) id = txtA.match(/\b(\d{1,3})\s?a\s?\d{0,2}\s?m/i) || txtA.match(/\b(\d{1,3})a\b/i);
      if (id && +id[1] < 120) o.idade = String(+id[1]);
      // motivo + nome (nome = palavras entre a senha e o motivo)
      const cmp = t => sem(t).replace(/[^a-z]/g, '');
      const ehSenha = w => w && /\d/.test(w.t) && /^[A-Za-z0-9|\]\[]{3,6}$/.test(w.t);
      // com cabeçalho: usa a posição das colunas Paciente / Motivo / Tempo
      const temCol = xPac != null && xMot != null && antes.every(w => w.x0 != null);
      let iniTok = temCol ? Math.max(0, antes.findIndex(w => w.x0 >= xPac - 25)) : ehSenha(antes[0]) ? 1 : 0;
      if (!temCol && senhaX1 != null) { let k = 0; while (k < antes.length && antes[k].x1 != null && antes[k].x1 <= senhaX1) k++; iniTok = Math.max(iniTok, k) }
      let posM = -1, mot = '';
      // motivo: precisa bater com palavras inteiras (evita "Doralice" virar "Dor")
      for (let i = iniTok + 1; i < antes.length && posM < 0; i++) {
        for (const m of MOTIVOS) { const k = cmp(m); let acc = '';
          for (let j = i; j < Math.min(antes.length, i + 4); j++) { acc += cmp(antes[j].t.replace(/-\s*np$/i, '')); if (acc === k || (j === i && acc.startsWith(k) && /^[A-Za-zÀ-ú]+-/.test(antes[j].t) === false && acc.length - k.length <= 2 && /np$/.test(acc))) { if (k.length > cmp(mot).length) { mot = m; posM = i } break } if (!k.startsWith(acc)) break } }
      }
      if (mot) o.queixa = mot;
      if (temCol) { const iM = antes.findIndex(w => w.x0 >= xMot - 25); if (iM > iniTok) { posM = iM; if (!mot) { const mw = antes.filter(w => w.x0 >= xMot - 25 && (xTem == null || w.x0 < xTem - 25)).map(w => w.t).join(' ').replace(/\s*-\s*NP\b/i, '').trim(); if (mw) o.queixa = mw } } }
      let fim = posM;
      if (fim < 0) { fim = antes.findIndex((w, i) => i >= iniTok && (/\d/.test(w.t) || /^(m\w{2,4}ul|f\w{1,3}min)/i.test(sem(w.t)))); if (fim < 0) fim = antes.length }
      const pal = antes.slice(iniTok, fim).map(w => w.t.replace(/([a-zà-ú])([A-ZÀ-Ú])/g, '$1 $2')).join(' ').split(/\s+/).map(w => w.replace(/[.…,;:]+$/, '').replace(/^[^A-Za-zÀ-ú]+/, ''))
        .filter(w => /^[A-Za-zÀ-ú'-]{2,}$/.test(w) || /^(de|da|do|dos|das|e)$/i.test(w));
      const tit = w => /^(de|da|do|dos|das|e)$/i.test(w) ? w.toLowerCase() : w[0].toUpperCase() + (w === w.toUpperCase() ? w.slice(1).toLowerCase() : w.slice(1));
      const nomeP = pal.map(tit);
      while (nomeP.length && /^(de|da|do|dos|das|e)$/.test(nomeP[0])) nomeP.shift();
      const ini = nomeP.filter(w => !/^(de|da|do|dos|das|e)$/.test(w)).map(w => w[0]).join('');
      if (ini.length >= 1) { o.iniciais = ini.slice(0, 5); o.nome = nomeP.join(' ') }
      // médico = palavras logo após o atendimento até o primeiro horário
      const med = []; for (const w of depois) { const t = w.t.replace(/[.…]+$/, ''); if (/^(de|da|do|dos|das)$/i.test(t) && med.length) { med.push(t.toLowerCase()); continue } if (!/^[A-ZÀ-Ú][A-Za-zÀ-ú]{1,}$/.test(t)) break; med.push(t); if (med.length >= 6) break }
      while (med.length && /^(de|da|do|dos|das)$/.test(med[med.length - 1])) med.pop();
      if (med.length) o.medico = med.join(' ').replace(/\.+$/, '');
      // exames: tokens tipo TC(1), HEM(1), RX(2), USG…
      const pend = [], real = [];
      for (const w of depois) for (const m of w.t.toUpperCase().replace(/[^A-ZÇ0-9()]/g, ' ').matchAll(/([A-ZÇ]{2,10})(\(\d?\)?|\))?/g)) {
        if (!m[2] && !EXAMES.test(m[1])) continue;
        if (m[2] && m[1].length > 5 && !EXAMES.test(m[1])) continue;
        const q = (m[2] || '').match(/\d/), nome = m[1] + (q && q[0] !== '1' ? '(' + q[0] + ')' : '');
        if (xPend != null && w.x0 != null && w.x0 >= xPend - 15) pend.push(nome);
        else if (xReal != null && w.x0 != null && w.x0 >= xReal - 15) real.push(nome);
        else if (xReal == null) pend.push(nome); else real.push(nome);
      }
      if (pend.length) o.pendentes = [...new Set(pend)];
      if (real.length) o.realizados = [...new Set(real)];
      o.categoria = pend.length ? 'exames' : real.length ? 'reaval' : 'medic';
      // sem nome antes do atendimento (colunas em outra ordem): procura na linha inteira
      if (!cols && (!o.nome || o.nome.split(' ').length < 2)) {
        const todos = r.ws.filter((w, i) => i !== r.ia).concat(r.extra).flatMap(w => w.t.replace(/([a-zà-ú])(de|da|do|dos|das)([A-ZÀ-Ú])/g, '$1 $2 $3').replace(/([a-zà-ú])([A-ZÀ-Ú])/g, '$1 $2').split(/\s+/).map(t => ({ t })));
        const motW = new Set(MOTIVOS.flatMap(m => sem(m).split(' ')));
        const NAOE = /^(NAO|NA|URO|URE|CRE|HEM|PCR|PCRO|TC|RX|EAS|DIM|TGO|TGP|PTT|USG|ECG|NP|PA|PS|UTI|SUS)$/;
        const runs = []; let cur = [];
        for (const w of todos) {
          const t = w.t.replace(/[.…,;:]+$/, '');
          const conect = /^(de|da|do|dos|das|e)$/i.test(t);
          const ehNome = /^[A-ZÀ-Ú][A-Za-zÀ-ú'-]+$/.test(t) && !motW.has(sem(t)) && !NAOE.test(t.toUpperCase()) && !/^(m\w{2,4}ul|f\w{1,3}min)/i.test(sem(t));
          if (ehNome || (conect && cur.length)) cur.push(t); else { if (cur.length) runs.push(cur); cur = [] }
        }
        if (cur.length) runs.push(cur);
        const bons = runs.map(r => { while (r.length && /^(de|da|do|dos|das|e)$/i.test(r[r.length - 1])) r.pop(); return r }).filter(r => r.filter(w => !/^(de|da|do|dos|das|e)$/i.test(w)).length >= 2 || (r.length === 1 && r[0].length >= 9));
        const nzz = x => sem(x).replace(/[^a-z]/g, '');
        const eMeu = r => opts.medico && opts.medico.trim().split(/\s+/).every(w => nzz(r.join('')).includes(nzz(w)));
        let iMed = bons.findIndex(eMeu);
        let pac = iMed >= 0 ? bons.find((r, i) => i !== iMed) : bons[0];
        if (iMed < 0 && bons.length >= 2) iMed = 1;
        if (pac) {
          const nm = pac.map(w => /^(de|da|do|dos|das|e)$/i.test(w) ? w.toLowerCase() : w[0].toUpperCase() + (w === w.toUpperCase() ? w.slice(1).toLowerCase() : w.slice(1)));
          o.nome = nm.join(' '); o.iniciais = nm.filter(w => !/^(de|da|do|dos|das|e)$/.test(w)).map(w => w[0]).join('').slice(0, 5);
        }
        if (iMed >= 0 && bons[iMed] && bons[iMed] !== pac) o.medico = bons[iMed].join(' ');
        if (!o.queixa) { const tt = sem(todos.map(w => w.t).join(' ')); for (const m of MOTIVOS) if (new RegExp('(^|\\s)' + sem(m) + '(\\s|$|-)').test(tt)) { o.queixa = m; break } }
        if (!o.idade) { const im = todos.map(w => w.t).join(' ').match(/\b(\d{1,3})\s?a\s?\d{0,2}\s?m/i) || todos.map(w => w.t).join(' ').match(/\b(\d{1,3})a\b/); if (im && +im[1] < 120) o.idade = String(+im[1]) }
        if (!o.leito) { const sw = todos.find(w => /^[A-Z]{1,2}\d{3,4}$/.test(w.t)); if (sw) o.leito = sw.t }
      }
      // com cabeçalho: cada palavra vai para a coluna em que está (vale qualquer ordem de colunas)
      if (cols) {
        const by = {}; for (const w of r.ws.concat(r.extra)) { const c = colDe(w.x0); if (c) (by[c] = by[c] || []).push(w.t) }
        const tx = k => (by[k] || []).join(' ').replace(/\s+/g, ' ').trim();
        if (by.paciente) {
          const nm = tx('paciente').replace(/([a-zà-ú])([A-ZÀ-Ú])/g, '$1 $2').split(/\s+/).map(w => w.replace(/[.…,;:]+$/, '').replace(/^[^A-Za-zÀ-ú]+/, ''))
            .filter(w => /^[A-Za-zÀ-ú'-]{2,}$/.test(w) || /^(de|da|do|dos|das|e)$/i.test(w))
            .map(w => /^(de|da|do|dos|das|e)$/i.test(w) ? w.toLowerCase() : w[0].toUpperCase() + (w === w.toUpperCase() ? w.slice(1).toLowerCase() : w.slice(1)));
          if (nm.length) { o.nome = nm.join(' '); o.iniciais = nm.filter(w => !/^(de|da|do|dos|das|e)$/.test(w)).map(w => w[0]).join('').slice(0, 5) }
        }
        if (by.medico) o.medico = tx('medico').replace(/[.…]+$/, '');
        if (by.motivo) { const m = tx('motivo').replace(/\s*-\s*NP\b/i, '').replace(/^[^A-Za-zÀ-ú]+/, '').trim(); if (m) o.queixa = m }
        if (by.senha || by.leito) { const t = (by.senha || by.leito)[0]; const m = t && t.toUpperCase().match(/^([A-Z][A-Z]?)([A-Z0-9]{2,4})$/); const d = m && num(m[2]); if (m && /^\d{3,4}$/.test(d)) o.leito = m[1] + d; else if (t && /\w/.test(t)) o.leito = o.leito || t }
        if (by.idade) { const t = tx('idade'); const m = t.match(/^(\d{1,3})\s?a/i) || t.match(/^(\d{1,2})[28]\s?\d{1,2}\s?[mMd]/) || t.match(/^(\d{1,2})[a2]\b/) || t.match(/^(\d{1,3})\b/); if (m && +m[1] < 120) o.idade = String(+m[1]) }
        if (by.status) o.status = tx('status').replace(/^[^A-Za-zÀ-ú]+/, '');
        if (by.local) o.local = tx('local');
        if (cols.some(c => c.k === 'real' || c.k === 'pend')) {
          const exs = k => [...new Set((by[k] || []).join(' ').toUpperCase().replace(/[^A-ZÇ0-9()]/g, ' ').match(/[A-ZÇ]{2,10}(\(\d?\)?|\))?/g) || [])].map(e => { const q = e.match(/\((\d)/); return e.replace(/\(.*$|\)$/, '') + (q && q[1] !== '1' ? '(' + q[1] + ')' : '') }).filter(e => e.length >= 2 && (e.replace(/\(.*$/, '').length <= 5 || EXAMES.test(e.replace(/\(.*$/, ''))));
          const re = exs('real'), pe = exs('pend');
          if (re.length) o.realizados = re; else delete o.realizados;
          if (pe.length) o.pendentes = pe; else delete o.pendentes;
          o.categoria = pe.length ? 'exames' : re.length ? 'reaval' : 'medic';
        }
      }
      return o;
    });
  }

  // ---------- OCR no navegador ----------
  let worker = null;
  function carregar(src) { return new Promise((ok, no) => { if (root.Tesseract) return ok(); const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Não carregou o leitor')); document.head.appendChild(s) }) }
  async function getWorker(prog) {
    if (worker) return worker;
    await carregar(BASE + 'vendor/tesseract/tesseract.min.js');
    worker = await root.Tesseract.createWorker('por', 1, {
      workerPath: BASE + 'vendor/tesseract/worker.min.js', corePath: BASE + 'vendor/tesseract/', langPath: BASE + 'vendor/tesseract/lang',
      logger: m => { if (prog && m.status === 'recognizing text') prog(m.progress) }
    });
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    return worker;
  }
  // tons de cinza, contraste e ampliação; gira em graus (0/90/270)
  function preparar(img, rot) {
    const sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
    const W0 = rot % 180 ? sh : sw, H0 = rot % 180 ? sw : sh;
    const k = Math.max(1, Math.min(2.5, 2600 / W0)), W = Math.round(W0 * k), H = Math.round(H0 * k);
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.translate(W / 2, H / 2); g.rotate(-rot * Math.PI / 180);
    g.imageSmoothingQuality = 'high'; g.drawImage(img, -sw * k / 2, -sh * k / 2, sw * k, sh * k);
    const d = g.getImageData(0, 0, W, H), p = d.data, hist = new Array(256).fill(0);
    for (let i = 0; i < p.length; i += 4) { const v = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; p[i] = v; hist[v]++ }
    let lo = 0, hi = 255, acc = 0, n = p.length / 4; while (acc < n * 0.01) acc += hist[lo++]; acc = 0; while (acc < n * 0.01) acc += hist[hi--];
    const sc = 255 / Math.max(1, hi - lo);
    for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * sc)); p[i] = p[i + 1] = p[i + 2] = v }
    g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(d, 0, 0); return c;
  }
  async function ocr(canvas, prog) {
    const w = await getWorker(prog);
    const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
    const lines = [];
    for (const b of data.blocks || []) for (const pa of b.paragraphs) for (const l of pa.lines)
      lines.push({ t: l.text.trim(), y: l.bbox.y0, h: l.bbox.y1 - l.bbox.y0, words: l.words.map(x => ({ t: x.text, x0: x.bbox.x0, x1: x.bbox.x1 })) });
    return lines;
  }
  async function ler(file, prog, opts) {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Imagem inválida')); i.src = URL.createObjectURL(file) });
    const retrato = img.naturalHeight > img.naturalWidth * 1.15;
    const tentativas = retrato ? [90, 270, 0] : [0, 90, 270];
    let melhor = [], linhas = [];
    for (const r of tentativas) {
      const ls = await ocr(preparar(img, r), prog), pts = parseLinhas(ls, opts);
      if (pts.length > melhor.length) { melhor = pts; linhas = ls }
      if (pts.length >= 2) break;
    }
    URL.revokeObjectURL(img.src);
    return { pts: melhor, linhas };
  }
  root.PSAOCR = { ler, parseLinhas };
  if (typeof module !== 'undefined') module.exports = { parseLinhas };
})(typeof window !== 'undefined' ? window : globalThis);
