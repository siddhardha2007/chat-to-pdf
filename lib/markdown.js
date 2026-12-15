(() => {
  if (typeof window !== 'undefined' && window.__c2pMarkdown) return;

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);

  function sanitizeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (s.startsWith('#')) return s;
    if (/^https?:\/\//i.test(s) || /^mailto:/i.test(s)) return s;
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i.test(s)) return s;
    return '';
  }

  // --- Compact TeX -> native MathML Core converter ---
  const GREEK_AND_SYM = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
    zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
    lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ',
    rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
    phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
    Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
    infty: '∞', partial: '∂', nabla: '∇', hbar: 'ℏ', ell: 'ℓ',
    Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', wp: '℘',
    pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', ast: '∗', star: '⋆',
    circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗', odot: '⊙',
    le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
    approx: '≈', equiv: '≡', cong: '≅', sim: '∼', simeq: '≃', propto: '∝',
    ll: '≪', gg: '≫', prec: '≺', succ: '≻',
    in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
    nsubseteq: '⊈', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅',
    forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬',
    land: '∧', lor: '∨', wedge: '∧', vee: '∨',
    implies: '⟹', iff: '⟺', to: '→', rightarrow: '→', leftarrow: '←',
    leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
    mapsto: '↦', longrightarrow: '⟶', longleftarrow: '⟵', uparrow: '↑', downarrow: '↓',
    sum: '∑', prod: '∏', coprod: '∐', int: '∫', iint: '∬', iiint: '∭', oint: '∮',
    bigcup: '⋃', bigcap: '⋂', bigoplus: '⨁', bigotimes: '⨂',
    cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱',
    angle: '∠', measuredangle: '∡', perp: '⊥', parallel: '∥', triangle: '△',
    square: '□', lozenge: '◊', checkmark: '✓', degree: '°', prime: '′',
    langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
    lbrace: '{', rbrace: '}', mid: '|', vert: '|', Vert: '‖',
    ',': '\u2009', ';': '\u2004', ':': '\u2005', '!': '', quad: '\u2001', qquad: '\u2001\u2001',
    ' ': '\u00A0', '%': '%', '$': '$', '&': '&', '#': '#', _: '_', '{': '{', '}': '}'
  };

  const LARGE_OPS = new Set(['sum', 'prod', 'coprod', 'int', 'iint', 'iiint', 'oint', 'bigcup', 'bigcap', 'bigoplus', 'bigotimes', 'lim', 'max', 'min', 'sup', 'inf', 'arg', 'det', 'gcd']);
  const FUNCS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'arg', 'det', 'dim', 'gcd', 'deg', 'ker', 'Pr', 'mod', 'bmod', 'pmod']);
  const BB_MAP = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', E: '𝔼', P: 'ℙ', F: '𝔽', H: 'ℍ' };

  function texToInner(src, displayMode) {
    // Re-entrant helper sharing same logic cleanly
    let i = 0;
    const skipWs = () => { while (i < src.length && /\s/.test(src[i])) i++; };

    const readBracedRaw = () => {
      skipWs();
      if (src[i] !== '{') { const c = src[i] || ''; i++; return c; }
      i++;
      const start = i;
      let depth = 1;
      while (i < src.length && depth > 0) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
        if (depth > 0) i++;
      }
      const inner = src.slice(start, i);
      if (src[i] === '}') i++;
      return inner;
    };

    const readBraced = () => {
      skipWs();
      if (src[i] !== '{') return readAtom();
      return texToInner(readBracedRaw(), displayMode);
    };

    const readOptionalBracket = () => {
      skipWs();
      if (src[i] !== '[') return null;
      i++;
      const start = i;
      let depth = 1;
      while (i < src.length && depth > 0) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '[') depth++;
        else if (src[i] === ']') depth--;
        if (depth > 0) i++;
      }
      const inner = src.slice(start, i);
      if (src[i] === ']') i++;
      return inner;
    };

    const parseMatrixBody = (body) => {
      const rows = body.split(/\\\\(?:\[[^\]]*\])?/);
      return '<mtable>' + rows.map((row) => {
        const cells = row.split('&');
        return '<mtr>' + cells.map((cell) => '<mtd>' + texToInner(cell, false) + '</mtd>').join('') + '</mtr>';
      }).join('') + '</mtable>';
    };

    const readCommand = () => {
      i++;
      if (i >= src.length) return '<mo>\\</mo>';
      if (!/[a-zA-Z]/.test(src[i])) {
        const ch = src[i++];
        if (ch === '\\') return '<mspace linebreak="newline"/>';
        if (ch in GREEK_AND_SYM) {
          const val = GREEK_AND_SYM[ch];
          return val ? `<mo>${esc(val)}</mo>` : '<mspace width="0.16em"/>';
        }
        return `<mo>${esc(ch)}</mo>`;
      }
      const start = i;
      while (i < src.length && /[a-zA-Z]/.test(src[i])) i++;
      const cmd = src.slice(start, i);

      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') {
        return `<mfrac><mrow>${readBraced()}</mrow><mrow>${readBraced()}</mrow></mfrac>`;
      }
      if (cmd === 'binom' || cmd === 'dbinom' || cmd === 'tbinom') {
        return `<mrow><mo>(</mo><mfrac linethickness="0"><mrow>${readBraced()}</mrow><mrow>${readBraced()}</mrow></mfrac><mo>)</mo></mrow>`;
      }
      if (cmd === 'sqrt') {
        const idx = readOptionalBracket();
        const body = readBraced();
        return idx !== null ? `<mroot><mrow>${body}</mrow><mrow>${texToInner(idx, false)}</mrow></mroot>` : `<msqrt><mrow>${body}</mrow></msqrt>`;
      }
      if (cmd === 'text' || cmd === 'textrm' || cmd === 'mbox') return `<mtext>${esc(readBracedRaw())}</mtext>`;
      if (cmd === 'textbf' || cmd === 'mathbf' || cmd === 'boldsymbol') return `<mrow fontweight="bold">${readBraced()}</mrow>`;
      if (cmd === 'mathrm' || cmd === 'operatorname') return `<mi mathvariant="normal">${esc(readBracedRaw())}</mi>`;
      if (cmd === 'mathbb') {
        const raw = readBracedRaw().trim();
        if (raw.length === 1 && BB_MAP[raw]) return `<mi>${BB_MAP[raw]}</mi>`;
        return `<mi mathvariant="double-struck">${esc(raw)}</mi>`;
      }
      if (cmd === 'mathcal' || cmd === 'mathscr') return `<mi mathvariant="script">${esc(readBracedRaw())}</mi>`;
      if (cmd === 'texttt') return `<mi mathvariant="monospace">${esc(readBracedRaw())}</mi>`;
      if (cmd === 'hat' || cmd === 'widehat') return `<mover><mrow>${readBraced()}</mrow><mo accent="true">^</mo></mover>`;
      if (cmd === 'bar' || cmd === 'overline') return `<mover><mrow>${readBraced()}</mrow><mo accent="true">¯</mo></mover>`;
      if (cmd === 'underline') return `<munder><mrow>${readBraced()}</mrow><mo accent="true">_</mo></munder>`;
      if (cmd === 'vec' || cmd === 'overrightarrow') return `<mover><mrow>${readBraced()}</mrow><mo accent="true">→</mo></mover>`;
      if (cmd === 'tilde' || cmd === 'widetilde') return `<mover><mrow>${readBraced()}</mrow><mo accent="true">~</mo></mover>`;
      if (cmd === 'dot') return `<mover><mrow>${readBraced()}</mrow><mo accent="true">˙</mo></mover>`;
      if (cmd === 'ddot') return `<mover><mrow>${readBraced()}</mrow><mo accent="true">¨</mo></mover>`;
      if (cmd === 'not') return `<mrow><mo>/</mo>${readAtom()}</mrow>`;
      if (cmd === 'left' || cmd === 'right' || cmd === 'big' || cmd === 'Big' || cmd === 'bigg' || cmd === 'Bigg') {
        skipWs();
        let delim = '';
        if (src[i] === '\\') {
          i++;
          const ds = i;
          if (/[a-zA-Z]/.test(src[i] || '')) {
            while (i < src.length && /[a-zA-Z]/.test(src[i])) i++;
            const dcmd = src.slice(ds, i);
            delim = GREEK_AND_SYM[dcmd] || dcmd;
          } else if (i < src.length) {
            delim = src[i++];
            if (delim === '|') delim = '‖';
          }
        } else if (i < src.length) {
          delim = src[i++];
        }
        return delim === '.' ? '' : `<mo stretchy="true">${esc(delim)}</mo>`;
      }
      if (cmd === 'begin') {
        const env = readBracedRaw().trim();
        if (env === 'array') readBracedRaw();
        const endTag = `\\end{${env}}`;
        const endIdx = src.indexOf(endTag, i);
        const body = endIdx >= 0 ? src.slice(i, endIdx) : src.slice(i);
        i = endIdx >= 0 ? endIdx + endTag.length : src.length;
        const table = parseMatrixBody(body);
        if (env === 'pmatrix') return `<mrow><mo>(</mo>${table}<mo>)</mo></mrow>`;
        if (env === 'bmatrix') return `<mrow><mo>[</mo>${table}<mo>]</mo></mrow>`;
        if (env === 'Bmatrix') return `<mrow><mo>{</mo>${table}<mo>}</mo></mrow>`;
        if (env === 'vmatrix') return `<mrow><mo>|</mo>${table}<mo>|</mo></mrow>`;
        if (env === 'Vmatrix') return `<mrow><mo>‖</mo>${table}<mo>‖</mo></mrow>`;
        if (env === 'cases') return `<mrow><mo>{</mo>${table}</mrow>`;
        return table;
      }
      if (FUNCS.has(cmd)) {
        const tag = LARGE_OPS.has(cmd) ? 'mo' : 'mi';
        return `<${tag}${tag === 'mi' ? ' mathvariant="normal"' : ''}>${esc(cmd)}</${tag}>`;
      }
      if (cmd in GREEK_AND_SYM) {
        const sym = GREEK_AND_SYM[cmd];
        if (!sym) return '<mspace width="0.16em"/>';
        const isLetter = /^[α-ωΑ-Ωϵεϑϖϱςϕℏℓℜℑℵ]$/.test(sym);
        return isLetter ? `<mi>${sym}</mi>` : `<mo>${esc(sym)}</mo>`;
      }
      return `<mi mathvariant="normal">${esc(cmd)}</mi>`;
    };

    const readAtom = () => {
      skipWs();
      if (i >= src.length) return '';
      const ch = src[i];
      if (ch === '{') return `<mrow>${readBraced()}</mrow>`;
      if (ch === '\\') return readCommand();
      if (/[0-9]/.test(ch)) {
        const s = i;
        while (i < src.length && /[0-9.]/.test(src[i])) i++;
        return `<mn>${esc(src.slice(s, i))}</mn>`;
      }
      if (/[a-zA-Z]/.test(ch)) { i++; return `<mi>${esc(ch)}</mi>`; }
      i++;
      return `<mo>${esc(ch)}</mo>`;
    };

    const out = [];
    while (i < src.length) {
      skipWs();
      if (i >= src.length) break;
      if (src[i] === '}' || src[i] === ']') { i++; continue; }
      let base = readAtom();
      if (!base) { i++; continue; }
      let sub = null, sup = null;
      for (let k = 0; k < 2; k++) {
        skipWs();
        if (src[i] === '_' && sub === null) { i++; sub = readBraced(); }
        else if (src[i] === '^' && sup === null) { i++; sup = readBraced(); }
        else break;
      }
      if (sub !== null || sup !== null) {
        const isBig = displayMode && /<(?:mo)[^>]*>(?:∑|∏|∐|∫|∬|∭|∮|⋃|⋂|⨁|⨂|lim|max|min|sup|inf)<\/mo>/.test(base);
        if (sub !== null && sup !== null) {
          base = isBig
            ? `<munderover>${base}<mrow>${sub}</mrow><mrow>${sup}</mrow></munderover>`
            : `<msubsup>${base}<mrow>${sub}</mrow><mrow>${sup}</mrow></msubsup>`;
        } else if (sub !== null) {
          base = isBig ? `<munder>${base}<mrow>${sub}</mrow></munder>` : `<msub>${base}<mrow>${sub}</mrow></msub>`;
        } else {
          base = isBig ? `<mover>${base}<mrow>${sup}</mrow></mover>` : `<msup>${base}<mrow>${sup}</mrow></msup>`;
        }
      }
      out.push(base);
    }
    return out.join('');
  }

  function renderTexToMathML(tex, displayMode = false) {
    const clean = String(tex || '').trim();
    if (!clean) return '';
    try {
      const inner = texToInner(clean, displayMode);
      const disp = displayMode ? 'block' : 'inline';
      return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${disp}" data-tex="${esc(clean)}">${inner}</math>`;
    } catch (_) {
      return `<code>${esc(clean)}</code>`;
    }
  }

  // --- Markdown -> Sanitized HTML ---
  function renderMarkdown(markdown) {
    let text = String(markdown || '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return '';

    const tokens = [];
    const put = (html) => {
      const idx = tokens.length;
      tokens.push(html);
      return `\u0000C2P_${idx}\u0000`;
    };

    // 1. Extract fenced code blocks (3+ backticks or tildes)
    text = text.replace(/^([ \t]{0,3})(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^[ \t]{0,3}\2[ \t]*$/gm, (_, _indent, _fence, info, code) => {
      const lang = (info || '').trim().split(/\s+/)[0] || '';
      const langAttr = lang ? ` data-lang="${esc(lang)}"` : '';
      const clsAttr = lang ? ` class="language-${esc(lang)}"` : '';
      return put(`<pre${langAttr}><code${clsAttr}>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    });
    // Handle unclosed trailing code fence gracefully
    text = text.replace(/^([ \t]{0,3})(`{3,}|~{3,})([^\n]*)\n([\s\S]*)$/gm, (_, _indent, _fence, info, code) => {
      const lang = (info || '').trim().split(/\s+/)[0] || '';
      const langAttr = lang ? ` data-lang="${esc(lang)}"` : '';
      const clsAttr = lang ? ` class="language-${esc(lang)}"` : '';
      return put(`<pre${langAttr}><code${clsAttr}>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    });

    // 2. Extract inline code spans before math / inline rules
    text = text.replace(/(`+)([^`\n]+?)\1/g, (_, _ticks, code) => put(`<code>${esc(code)}</code>`));

    // 3. Extract display math: \[...\] and $$...$$
    text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => put(renderTexToMathML(expr, true)));
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => put(renderTexToMathML(expr, true)));

    // 4. Extract inline math: \(...\) and careful $...$
    text = text.replace(/\\\((.+?)\\\)/g, (_, expr) => put(renderTexToMathML(expr, false)));
    text = text.replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (full, pre, expr) => {
      // Avoid currency pairs like "$5 to $10" or "$5,000"
      if (/^\d[\d,.]*(?:\s|$)/.test(expr) && !/[\\^_=+\-*/a-zA-Z]/.test(expr)) return full;
      return pre + put(renderTexToMathML(expr, false));
    });

    const formatEmphasis = (s) => s
      .replace(/~~([^~]+)~~/g, '<del>$1</del>')
      .replace(/\*\*\*([^\n*]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*([^\n*]+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])__([^\n_]+?)__(?=[^\w]|$)/g, '$1<strong>$2</strong>')
      .replace(/(^|[^\w*])\*([^\n*]+?)\*(?=[^\w*]|$)/g, '$1<em>$2</em>')
      .replace(/(^|[^\w])_([^\n_]+?)_(?=[^\w]|$)/g, '$1<em>$2</em>');

    const renderInline = (line) => {
      let s = esc(line);
      // Protect images, links, and bare URLs before emphasis/strikethrough rules
      s = s.replace(/!\[([^\]]*)\]\(([^)\s]+(?:\([^)]*\)[^)\s]*)*)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt, rawUrl) => {
        const url = sanitizeUrl(rawUrl.replace(/&amp;/g, '&'));
        return url ? put(`<img src="${esc(url)}" alt="${alt}">`) : alt;
      });
      s = s.replace(/\[([^\]]+)\]\(([^)\s]+(?:\([^)]*\)[^)\s]*)*)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, label, rawUrl) => {
        const url = sanitizeUrl(rawUrl.replace(/&amp;/g, '&'));
        return url ? put(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${formatEmphasis(label)}</a>`) : formatEmphasis(label);
      });
      s = s.replace(/(^|[\s(>])(https?:\/\/[^\s<)"']+)/g, (_, pre, rawUrl) => {
        const clean = rawUrl.replace(/[.,;:!?]+$/, '');
        const trail = rawUrl.slice(clean.length);
        const url = sanitizeUrl(clean.replace(/&amp;/g, '&'));
        return url ? `${pre}${put(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${clean}</a>`)}${trail}` : `${pre}${rawUrl}`;
      });
      s = formatEmphasis(s);
      // Hard line breaks (two trailing spaces)
      s = s.replace(/  \n/g, '<br>');
      return s;
    };

    const lines = text.split('\n');
    const blocks = [];
    let idx = 0;

    const isTableSep = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);
    const splitRow = (line) => {
      let row = line.trim();
      if (row.startsWith('|')) row = row.slice(1);
      if (row.endsWith('|')) row = row.slice(0, -1);
      return row.split('|').map((c) => c.trim());
    };

    while (idx < lines.length) {
      const line = lines[idx];
      if (!line.trim()) { idx++; continue; }

      // Standalone placeholder (code block or display math)
      if (/^\s*\u0000C2P_\d+\u0000\s*$/.test(line)) {
        blocks.push(line.trim());
        idx++;
        continue;
      }

      // ATX Heading
      const hMatch = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (hMatch) {
        const lvl = hMatch[1].length;
        blocks.push(`<h${lvl}>${renderInline(hMatch[2])}</h${lvl}>`);
        idx++;
        continue;
      }

      // Horizontal Rule
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
        blocks.push('<hr>');
        idx++;
        continue;
      }

      // GFM Table
      if (idx + 1 < lines.length && line.includes('|') && isTableSep(lines[idx + 1])) {
        const headers = splitRow(line);
        const aligns = splitRow(lines[idx + 1]).map((sep) => {
          const left = sep.startsWith(':'), right = sep.endsWith(':');
          if (left && right) return 'center';
          if (right) return 'right';
          return 'left';
        });
        idx += 2;
        const rows = [];
        while (idx < lines.length && lines[idx].includes('|') && lines[idx].trim()) {
          rows.push(splitRow(lines[idx]));
          idx++;
        }
        const ths = headers.map((h, ci) => `<th style="text-align:${aligns[ci] || 'left'}">${renderInline(h)}</th>`).join('');
        const trs = rows.map((r) => '<tr>' + headers.map((_, ci) =>
          `<td style="text-align:${aligns[ci] || 'left'}">${renderInline(r[ci] || '')}</td>`
        ).join('') + '</tr>').join('');
        blocks.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }

      // Blockquote
      if (/^\s*>/.test(line)) {
        const qLines = [];
        while (idx < lines.length && (/^\s*>/.test(lines[idx]) || (lines[idx].trim() && qLines.length && !/^\s*(?:#|```|\*{3}|-{3})/.test(lines[idx])))) {
          qLines.push(lines[idx].replace(/^\s*>\s?/, ''));
          idx++;
          if (idx < lines.length && !lines[idx].trim()) break;
        }
        blocks.push(`<blockquote>${renderMarkdown(qLines.join('\n'))}</blockquote>`);
        continue;
      }

      // Lists (ordered & unordered, nested via indent)
      const listStart = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (listStart) {
        const parseList = (baseIndent) => {
          const first = lines[idx].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          const ordered = /\d/.test(first[2]);
          const startNum = ordered ? parseInt(first[2], 10) : 1;
          const tag = ordered ? 'ol' : 'ul';
          const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : '';
          const items = [];
          while (idx < lines.length) {
            const l = lines[idx];
            if (!l.trim()) {
              if (idx + 1 < lines.length && lines[idx + 1].match(/^(\s*)([-*+]|\d+[.)])\s+/)) { idx++; continue; }
              break;
            }
            const m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
            if (!m) break;
            const indent = m[1].replace(/\t/g, '  ').length;
            if (indent < baseIndent) break;
            if (indent > baseIndent) {
              if (items.length) items[items.length - 1] += parseList(indent);
              else items.push(`<li>${parseList(indent)}</li>`);
              continue;
            }
            const isOrd = /\d/.test(m[2]);
            if (isOrd !== ordered) break;
            idx++;
            let body = m[3];
            // Task list item
            const task = body.match(/^\[( |x|X)\]\s+(.*)$/);
            let prefix = '';
            if (task) {
              prefix = task[1].toLowerCase() === 'x' ? '☑ ' : '☐ ';
              body = task[2];
            }
            const cont = [body];
            while (idx < lines.length && lines[idx].trim() && !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[idx]) && !/^\s*(?:#|>|```)/.test(lines[idx])) {
              const ci = lines[idx].match(/^(\s*)/)[1].replace(/\t/g, '  ').length;
              if (ci > baseIndent || !lines[idx].includes('|')) {
                cont.push(lines[idx].trim());
                idx++;
              } else break;
            }
            let nested = '';
            if (idx < lines.length) {
              const nm = lines[idx].match(/^(\s*)([-*+]|\d+[.)])\s+/);
              if (nm && nm[1].replace(/\t/g, '  ').length > baseIndent) {
                nested = parseList(nm[1].replace(/\t/g, '  ').length);
              }
            }
            items.push(`<li>${prefix}${renderInline(cont.join(' '))}${nested}</li>`);
          }
          return `<${tag}${startAttr}>${items.join('')}</${tag}>`;
        };
        blocks.push(parseList(listStart[1].replace(/\t/g, '  ').length));
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        idx < lines.length &&
        lines[idx].trim() &&
        !/^\s*(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|(?:---+|\*\*\*+|___+)\s*$|\u0000C2P_\d+\u0000\s*$)/.test(lines[idx])
      ) {
        if (idx + 1 < lines.length && lines[idx].includes('|') && isTableSep(lines[idx + 1])) break;
        pLines.push(lines[idx]);
        idx++;
      }
      if (pLines.length) {
        blocks.push(`<p>${pLines.map(renderInline).join('<br>')}</p>`);
      }
    }

    let html = blocks.join('\n');
    // Restore tokens (may need 2 passes if inside blockquotes)
    for (let pass = 0; pass < 3; pass++) {
      if (!html.includes('\u0000C2P_')) break;
      html = html.replace(/\u0000C2P_(\d+)\u0000/g, (_, n) => tokens[Number(n)] || '');
    }
    return html;
  }

  // --- HTML -> Clean Markdown converter (for .md export from DOM-scraped chats) ---
  function htmlToMarkdown(htmlOrEl) {
    let root;
    if (typeof htmlOrEl === 'string') {
      const div = document.createElement('div');
      div.innerHTML = htmlOrEl;
      root = div;
    } else {
      root = htmlOrEl;
    }
    if (!root) return '';

    const walk = (node, ctx = { listDepth: 0 }) => {
      if (node.nodeType === 3) {
        return node.nodeValue || '';
      }
      if (node.nodeType !== 1) return '';
      const tag = node.tagName.toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON') return '';

      if (tag === 'MATH') {
        const tex = node.getAttribute('data-tex');
        const isBlock = node.getAttribute('display') === 'block';
        if (tex) return isBlock ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`;
        return node.textContent || '';
      }

      if (tag === 'BR') return '\n';
      if (tag === 'HR') return '\n\n---\n\n';

      if (tag === 'PRE') {
        const codeEl = node.querySelector('code');
        const lang = node.getAttribute('data-lang')
          || (codeEl && (codeEl.className.match(/language-([\w+-]+)/) || [])[1])
          || '';
        const codeText = (codeEl ? codeEl.textContent : node.textContent || '').replace(/\n+$/, '');
        const fence = codeText.includes('```') ? '````' : '```';
        return `\n\n${fence}${lang}\n${codeText}\n${fence}\n\n`;
      }

      if (tag === 'CODE') {
        if (node.parentElement && node.parentElement.tagName.toUpperCase() === 'PRE') return node.textContent || '';
        const t = node.textContent || '';
        const ticks = t.includes('`') ? '``' : '`';
        return `${ticks}${t}${ticks}`;
      }

      if (tag === 'DETAILS') {
        const summary = node.querySelector(':scope > summary')?.textContent?.trim() || 'Details';
        const inner = [...node.childNodes]
          .filter((c) => !(c.nodeType === 1 && c.tagName.toUpperCase() === 'SUMMARY'))
          .map((c) => walk(c, ctx))
          .join('')
          .trim();
        const quoted = inner.split('\n').map((l) => `> ${l}`).join('\n');
        return `\n\n> **${summary}**\n${quoted}\n\n`;
      }

      if (tag === 'IMG') {
        const alt = (node.getAttribute('alt') || 'image').replace(/[\[\]]/g, '');
        const src = node.getAttribute('src') || '';
        if (!src) return '';
        if (src.startsWith('data:') && src.length > 16384) return `\n\n*[Embedded image: ${alt}]*\n\n`;
        return `![${alt}](${src})`;
      }

      if (tag === 'A') {
        const href = node.getAttribute('href') || '';
        const label = childrenText(node, ctx).trim() || href;
        return href ? `[${label}](${href})` : label;
      }

      if (/^H[1-6]$/.test(tag)) {
        const lvl = Number(tag[1]);
        return `\n\n${'#'.repeat(lvl)} ${childrenText(node, ctx).trim()}\n\n`;
      }

      if (tag === 'STRONG' || tag === 'B') {
        const inner = childrenText(node, ctx).trim();
        return inner ? `**${inner}**` : '';
      }
      if (tag === 'EM' || tag === 'I') {
        const inner = childrenText(node, ctx).trim();
        return inner ? `*${inner}*` : '';
      }
      if (tag === 'DEL' || tag === 'S') {
        const inner = childrenText(node, ctx).trim();
        return inner ? `~~${inner}~~` : '';
      }

      if (tag === 'BLOCKQUOTE') {
        const inner = childrenText(node, ctx).trim();
        if (!inner) return '';
        return '\n\n' + inner.split('\n').map((l) => `> ${l}`).join('\n') + '\n\n';
      }

      if (tag === 'UL' || tag === 'OL') {
        const ordered = tag === 'OL';
        let num = ordered ? parseInt(node.getAttribute('start') || '1', 10) || 1 : 1;
        const indent = '  '.repeat(ctx.listDepth);
        const lines = [];
        for (const child of node.children) {
          if (child.tagName.toUpperCase() !== 'LI') continue;
          const bullet = ordered ? `${num++}. ` : '- ';
          const textParts = [];
          const subLists = [];
          for (const sub of child.childNodes) {
            if (sub.nodeType === 1 && (sub.tagName.toUpperCase() === 'UL' || sub.tagName.toUpperCase() === 'OL')) {
              subLists.push(walk(sub, { listDepth: ctx.listDepth + 1 }).replace(/^\n+|\n+$/g, ''));
            } else {
              textParts.push(walk(sub, { listDepth: ctx.listDepth + 1 }));
            }
          }
          const line = textParts.join('').replace(/\n+/g, ' ').trim();
          lines.push(`${indent}${bullet}${line}`);
          if (subLists.length) lines.push(subLists.join('\n'));
        }
        return (ctx.listDepth === 0 ? '\n\n' : '\n') + lines.join('\n') + (ctx.listDepth === 0 ? '\n\n' : '');
      }

      if (tag === 'TABLE') {
        const rows = [...node.querySelectorAll('tr')].map((tr) =>
          [...tr.children]
            .filter((c) => c.tagName === 'TH' || c.tagName === 'TD')
            .map((c) => childrenText(c, ctx).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim())
        ).filter((r) => r.length > 0);
        if (!rows.length) return '';
        const colCount = Math.max(...rows.map((r) => r.length));
        const pad = (r) => Array.from({ length: colCount }, (_, i) => r[i] || '');
        const head = '| ' + pad(rows[0]).join(' | ') + ' |';
        const sep = '| ' + Array(colCount).fill('---').join(' | ') + ' |';
        const body = rows.slice(1).map((r) => '| ' + pad(r).join(' | ') + ' |').join('\n');
        return `\n\n${head}\n${sep}${body ? '\n' + body : ''}\n\n`;
      }

      if (tag === 'P' || tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
        const inner = childrenText(node, ctx);
        if (!inner.trim()) return '';
        return tag === 'P' ? `\n\n${inner.trim()}\n\n` : `\n${inner.trim()}\n`;
      }

      return childrenText(node, ctx);
    };

    const childrenText = (el, ctx) => [...el.childNodes].map((c) => walk(c, ctx)).join('');

    return walk(root)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const api = { esc, sanitizeUrl, texToMathML: renderTexToMathML, renderMarkdown, htmlToMarkdown };
  if (typeof window !== 'undefined') window.__c2pMarkdown = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
