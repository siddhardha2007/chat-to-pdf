(() => {
  const MD = window.__c2pMarkdown;
  const esc = (s) => (MD ? MD.esc(s) : String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));

  const els = {
    siteBadge: document.getElementById('site-badge'),
    titleInput: document.getElementById('title-input'),
    stats: document.getElementById('stats'),
    btnPrint: document.getElementById('btn-print'),
    btnMd: document.getElementById('btn-md'),
    btnDoc: document.getElementById('btn-doc'),
    btnHtml: document.getElementById('btn-html'),
    selPreset: document.getElementById('sel-preset'),
    selPaper: document.getElementById('sel-paper'),
    selMargin: document.getElementById('sel-margin'),
    selFont: document.getElementById('sel-font'),
    selRole: document.getElementById('sel-role'),
    rangeFrom: document.getElementById('range-from'),
    rangeTo: document.getElementById('range-to'),
    searchInput: document.getElementById('search-input'),
    chkToc: document.getElementById('chk-toc'),
    chkThinking: document.getElementById('chk-thinking'),
    chkCode: document.getElementById('chk-code'),
    chkImages: document.getElementById('chk-images'),
    chkMeta: document.getElementById('chk-meta'),
    chkAutoprint: document.getElementById('chk-autoprint'),
    partsRow: document.getElementById('parts-row'),
    progressWrap: document.getElementById('progress-wrap'),
    progressBar: document.getElementById('progress-bar'),
    title: document.getElementById('title'),
    meta: document.getElementById('meta'),
    warn: document.getElementById('warn'),
    largeTip: document.getElementById('large-tip'),
    toc: document.getElementById('toc'),
    chat: document.getElementById('chat'),
    pageStyle: document.getElementById('c2p-page-style')
  };

  let chatData = null;
  let msgNodes = [];
  const excludedSet = new Set();

  function safeFilename(title, ext) {
    return (title || 'Chat').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) + ext;
  }

  function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  }

  function updatePageCss() {
    const paper = els.selPaper.value;
    const margin = els.selMargin.value;
    const sizeRule = paper === 'auto' ? '' : `size: ${paper};`;
    els.pageStyle.textContent = `@page { ${sizeRule} margin: ${margin}; }`;
    document.documentElement.style.setProperty('--doc-font', els.selFont.value + 'px');
  }

  function updatePresetAndToggles() {
    document.body.classList.remove('preset-modern', 'preset-document', 'preset-compact');
    document.body.classList.add('preset-' + els.selPreset.value);
    document.body.classList.toggle('hide-thinking', !els.chkThinking.checked);
    document.body.classList.toggle('hide-code', !els.chkCode.checked);
    document.body.classList.toggle('hide-images', !els.chkImages.checked);
    document.body.classList.toggle('hide-meta', !els.chkMeta.checked);
  }

  function savePrefs() {
    try {
      chrome.storage.local.set({
        c2p_prefs: {
          preset: els.selPreset.value,
          paper: els.selPaper.value,
          margin: els.selMargin.value,
          font: els.selFont.value,
          toc: els.chkToc.checked,
          thinking: els.chkThinking.checked,
          code: els.chkCode.checked,
          images: els.chkImages.checked,
          meta: els.chkMeta.checked,
          autoprint: els.chkAutoprint.checked
        }
      });
    } catch (_) {}
  }

  async function loadPrefs() {
    try {
      const { c2p_prefs: p } = await chrome.storage.local.get('c2p_prefs');
      if (!p) return;
      if (p.preset) els.selPreset.value = p.preset;
      if (p.paper) els.selPaper.value = p.paper;
      if (p.margin) els.selMargin.value = p.margin;
      if (p.font) els.selFont.value = String(p.font);
      if (typeof p.toc === 'boolean') els.chkToc.checked = p.toc;
      if (typeof p.thinking === 'boolean') els.chkThinking.checked = p.thinking;
      if (typeof p.code === 'boolean') els.chkCode.checked = p.code;
      if (typeof p.images === 'boolean') els.chkImages.checked = p.images;
      if (typeof p.meta === 'boolean') els.chkMeta.checked = p.meta;
      if (typeof p.autoprint === 'boolean') els.chkAutoprint.checked = p.autoprint;
    } catch (_) {}
  }

  function applyFiltersAndToc() {
    if (!chatData) return;
    const total = chatData.messages.length;
    const from = Math.max(1, Math.min(total, parseInt(els.rangeFrom.value, 10) || 1));
    const to = Math.max(from, Math.min(total, parseInt(els.rangeTo.value, 10) || total));
    const roleFilter = els.selRole.value;
    const query = els.searchInput.value.trim().toLowerCase();

    let visibleCount = 0;
    const tocItems = [];

    msgNodes.forEach((node, idx) => {
      const msg = chatData.messages[idx];
      const num = idx + 1;
      const isUser = msg.role === 'You';
      let show = num >= from && num <= to;
      if (show && roleFilter === 'ai' && isUser) show = false;
      if (show && roleFilter === 'user' && !isUser) show = false;
      if (show && query && !node.dataset.searchText.includes(query)) show = false;

      node.classList.toggle('filtered-out', !show);
      node.style.display = show ? '' : 'none';
      node.classList.toggle('excluded', excludedSet.has(idx));

      if (show && !excludedSet.has(idx)) {
        visibleCount++;
        if (isUser) {
          const preview = (node.dataset.plainText || '').slice(0, 95);
          if (preview) tocItems.push({ id: node.id, num, preview });
        }
      }
    });

    if (els.chkToc.checked && tocItems.length) {
      els.toc.hidden = false;
      els.toc.innerHTML = `<div class="toc-title">Prompt Index (${tocItems.length})</div><ol class="toc-list">${tocItems.map((it) =>
        `<li class="toc-item"><a href="#${esc(it.id)}">#${it.num}: ${esc(it.preview)}${it.preview.length >= 95 ? '…' : ''}</a></li>`
      ).join('')}</ol>`;
    } else {
      els.toc.hidden = true;
      els.toc.innerHTML = '';
    }

    // Highlight active Part chip
    els.partsRow.querySelectorAll('.part-btn').forEach((btn) => {
      const bf = Number(btn.dataset.from);
      const bt = Number(btn.dataset.to);
      btn.classList.toggle('active', bf === from && bt === to);
    });

    const wordEst = chatData._wordCount || 0;
    const partLabel = (from !== 1 || to !== total || visibleCount !== total)
      ? `${visibleCount} of ${total} msgs`
      : `${total} msgs`;
    els.stats.textContent = `${partLabel} · ~${wordEst.toLocaleString()} words`;
  }

  function setupPartsRow(total) {
    if (total <= 100) {
      els.partsRow.hidden = true;
      return;
    }
    const chunkSize = total > 300 ? 120 : 100;
    els.partsRow.hidden = false;
    els.partsRow.innerHTML = '<span style="font-weight:600;color:#1e3a8a">Quick Split:</span>';

    const mkBtn = (label, from, to) => {
      const b = document.createElement('button');
      b.className = 'part-btn';
      b.textContent = label;
      b.dataset.from = String(from);
      b.dataset.to = String(to);
      b.onclick = () => {
        els.rangeFrom.value = String(from);
        els.rangeTo.value = String(to);
        applyFiltersAndToc();
      };
      return b;
    };

    els.partsRow.append(mkBtn(`All (1–${total})`, 1, total));
    for (let start = 1; start <= total; start += chunkSize) {
      const end = Math.min(total, start + chunkSize - 1);
      els.partsRow.append(mkBtn(`Part ${Math.ceil(start / chunkSize)} (${start}–${end})`, start, end));
    }
  }

  function buildCleanMsgHtml(idx) {
    const node = msgNodes[idx];
    const bodyClone = node.querySelector('.msg-body').cloneNode(true);
    if (!els.chkThinking.checked) bodyClone.querySelectorAll('.c2p-thinking').forEach((n) => n.remove());
    if (!els.chkCode.checked) bodyClone.querySelectorAll('pre').forEach((n) => n.remove());
    if (!els.chkImages.checked) bodyClone.querySelectorAll('img, .c2p-missing-img').forEach((n) => n.remove());
    return bodyClone.innerHTML;
  }

  function exportMarkdown() {
    if (!chatData) return;
    const title = els.titleInput.value.trim() || chatData.title || 'Chat';
    const active = [];
    chatData.messages.forEach((m, idx) => {
      const node = msgNodes[idx];
      if (!node || node.classList.contains('filtered-out') || excludedSet.has(idx)) return;
      let md = m.markdown || '';
      if (!els.chkThinking.checked || !els.chkCode.checked || !els.chkImages.checked) {
        if (MD) md = MD.htmlToMarkdown(buildCleanMsgHtml(idx));
      }
      active.push(`## ${idx + 1}. ${m.role}\n\n${md}`);
    });
    const header = `# ${title}\n\n> Source: ${chatData.url}  \n> Exported: ${chatData.date} · ${active.length} messages\n\n---\n\n`;
    downloadBlob(new Blob([header + active.join('\n\n---\n\n')], { type: 'text/markdown;charset=utf-8' }), safeFilename(title, '.md'));
  }

  function exportWord() {
    if (!chatData) return;
    const title = els.titleInput.value.trim() || chatData.title || 'Chat';
    const blocks = [];
    chatData.messages.forEach((m, idx) => {
      const node = msgNodes[idx];
      if (!node || node.classList.contains('filtered-out') || excludedSet.has(idx)) return;
      const html = buildCleanMsgHtml(idx);
      blocks.push(m.role === 'You'
        ? `<div style="background:#f3f4f6;border-radius:8px;padding:10px 14px;margin:12px 0 12px 60px"><b>${esc(m.role)}</b><br>${html}</div>`
        : `<div style="margin:12px 0"><b>${esc(m.role)}</b><br>${html}</div>`);
    });
    const metaHtml = els.chkMeta.checked ? `<p style="color:#666;font-size:9pt">${esc(chatData.url)} · ${blocks.length} messages · ${esc(chatData.date)}</p>` : '';
    const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111}pre{background:#f5f5f5;padding:8px;font-family:Consolas,monospace;font-size:9pt;white-space:pre-wrap;border:1px solid #ddd}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 8px}blockquote{border-left:3px solid #ccc;padding-left:10px;color:#444}</style></head><body><h1>${esc(title)}</h1>${metaHtml}${blocks.join('')}</body></html>`;
    downloadBlob(new Blob(['\ufeff', docHtml], { type: 'application/msword' }), safeFilename(title, '.doc'));
  }

  async function exportStandaloneHtml() {
    if (!chatData) return;
    const title = els.titleInput.value.trim() || chatData.title || 'Chat';
    const cssRes = await fetch(chrome.runtime.getURL('print.css')).then((r) => r.text()).catch(() => '');
    const blocks = [];
    chatData.messages.forEach((m, idx) => {
      const node = msgNodes[idx];
      if (!node || node.classList.contains('filtered-out') || excludedSet.has(idx)) return;
      const cls = m.role === 'You' ? 'msg msg-user' : 'msg msg-ai';
      blocks.push(`<div class="${cls}"><div class="msg-tools"><span class="role-label">#${idx + 1} · ${esc(m.role)}</span></div><div class="msg-body">${buildCleanMsgHtml(idx)}</div></div>`);
    });
    const tocHtml = !els.toc.hidden ? `<nav class="toc">${els.toc.innerHTML}</nav>` : '';
    const headerHtml = els.chkMeta.checked ? `<h1 class="doc-title">${esc(title)}</h1><p class="meta">${esc(chatData.url)} · ${blocks.length} messages · exported ${esc(chatData.date)}</p>` : '';
    const pageCss = els.pageStyle.textContent || '';
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${cssRes}\n${pageCss}\n:root{--doc-font:${els.selFont.value}px;}</style></head><body class="preset-${esc(els.selPreset.value)}"><main>${headerHtml}${tocHtml}${blocks.join('\n')}</main></body></html>`;
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), safeFilename(title, '.html'));
  }

  async function waitForImagesWithTimeout(container, perImgTimeoutMs = 3000) {
    const imgs = [...container.querySelectorAll('img')];
    if (!imgs.length) return;
    await Promise.all(imgs.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, perImgTimeoutMs);
        const done = () => { clearTimeout(timer); resolve(); };
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      });
    }));
  }

  async function loadChunkedChat() {
    const params = new URLSearchParams(location.search);
    const id = params.get('id');
    if (id) {
      const metaKey = `c2p_meta_${id}`;
      const metaWrap = await chrome.storage.local.get(metaKey);
      const meta = metaWrap[metaKey];
      if (meta) {
        const chunkKeys = Array.from({ length: meta.chunkCount || 0 }, (_, i) => `c2p_chunk_${id}_${i}`);
        const chunksMap = chunkKeys.length ? await chrome.storage.local.get(chunkKeys) : {};
        const messages = [];
        for (const k of chunkKeys) {
          if (Array.isArray(chunksMap[k])) messages.push(...chunksMap[k]);
        }
        return { ...meta, messages };
      }
    }
    const { chat } = await chrome.storage.local.get('chat');
    return chat || null;
  }

  async function renderMessagesBatched(messages) {
    const total = messages.length;
    const BATCH = 40;
    let words = 0;

    for (let i = 0; i < total; i += BATCH) {
      const frag = document.createDocumentFragment();
      const end = Math.min(total, i + BATCH);
      for (let idx = i; idx < end; idx++) {
        const m = messages[idx];
        const card = document.createElement('div');
        card.id = `c2p-msg-${idx + 1}`;
        card.className = `msg ${m.role === 'You' ? 'msg-user' : 'msg-ai'}`;

        const tools = document.createElement('div');
        tools.className = 'msg-tools';
        const label = document.createElement('span');
        label.className = 'role-label';
        label.textContent = `#${idx + 1} · ${m.role}`;
        const excl = document.createElement('button');
        excl.className = 'excl-btn';
        excl.textContent = 'Exclude';
        excl.onclick = () => {
          if (excludedSet.has(idx)) {
            excludedSet.delete(idx);
            excl.textContent = 'Exclude';
          } else {
            excludedSet.add(idx);
            excl.textContent = 'Restore';
          }
          applyFiltersAndToc();
        };
        tools.append(label, excl);

        const body = document.createElement('div');
        body.className = 'msg-body';
        body.innerHTML = m.html || '';

        const plain = body.textContent.replace(/\s+/g, ' ').trim();
        words += plain ? plain.split(' ').length : 0;
        card.dataset.plainText = plain;
        card.dataset.searchText = (m.role + ' ' + plain).toLowerCase();

        card.append(tools, body);
        frag.append(card);
        msgNodes[idx] = card;
      }
      els.chat.append(frag);
      const pct = Math.round((end / Math.max(1, total)) * 100);
      els.progressBar.style.width = pct + '%';
      els.stats.textContent = `Rendering ${end} / ${total} messages…`;
      await new Promise((r) => setTimeout(r, 0));
    }
    return words;
  }

  async function init() {
    await loadPrefs();
    updatePageCss();
    updatePresetAndToggles();

    const chat = await loadChunkedChat();
    if (!chat || !Array.isArray(chat.messages)) {
      els.title.textContent = 'No chat data found';
      els.stats.textContent = 'Empty';
      els.progressWrap.hidden = true;
      return;
    }

    chatData = chat;
    const cleanTitle = (chat.title || 'Chat').trim();
    document.title = cleanTitle.replace(/[\\/:*?"<>|]/g, '-');
    els.titleInput.value = cleanTitle;
    els.title.textContent = cleanTitle;
    els.siteBadge.textContent = chat.site || 'Chat';
    const count = chat.messages.length;
    els.meta.textContent = `${chat.url} · ${count} messages · exported ${chat.date}`;

    if (chat.fallback) {
      els.warn.hidden = false;
      els.warn.textContent = 'Could not isolate individual turns, so the main thread container was captured. Diagnostic: ' + (chat.debug || '');
    }

    if (count > 160) {
      els.largeTip.hidden = false;
      els.largeTip.textContent = `Large conversation (${count} messages). Tip: switch Style to "Compact" to cut page count, or use Quick Split above if Chrome Print Preview feels slow.`;
    }

    els.rangeFrom.max = String(Math.max(1, count));
    els.rangeTo.max = String(Math.max(1, count));
    els.rangeTo.value = String(Math.max(1, count));
    setupPartsRow(count);

    msgNodes = new Array(count);
    chatData._wordCount = await renderMessagesBatched(chat.messages);

    els.stats.textContent = 'Loading images…';
    await Promise.all([
      document.fonts ? document.fonts.ready : Promise.resolve(),
      waitForImagesWithTimeout(els.chat, 3000)
    ]);

    els.progressWrap.hidden = true;
    applyFiltersAndToc();
    els.btnPrint.disabled = false;

    // Yield briefly so layout settles before opening print dialog (works even if tab is backgrounded)
    await Promise.race([
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      new Promise((r) => setTimeout(r, 150))
    ]);
    if (els.chkAutoprint.checked) {
      window.print();
    }
  }

  // Event wiring
  els.titleInput.addEventListener('input', () => {
    const t = els.titleInput.value.trim() || 'Chat';
    els.title.textContent = t;
    document.title = t.replace(/[\\/:*?"<>|]/g, '-');
  });

  [els.selPreset, els.chkThinking, els.chkCode, els.chkImages, els.chkMeta].forEach((el) => {
    el.addEventListener('change', () => { updatePresetAndToggles(); savePrefs(); });
  });
  [els.selPaper, els.selMargin, els.selFont].forEach((el) => {
    el.addEventListener('change', () => { updatePageCss(); savePrefs(); });
  });
  [els.chkToc, els.chkAutoprint].forEach((el) => {
    el.addEventListener('change', () => { applyFiltersAndToc(); savePrefs(); });
  });
  [els.selRole, els.rangeFrom, els.rangeTo].forEach((el) => {
    el.addEventListener('change', applyFiltersAndToc);
  });
  els.searchInput.addEventListener('input', applyFiltersAndToc);

  els.btnPrint.addEventListener('click', () => window.print());
  els.btnMd.addEventListener('click', exportMarkdown);
  els.btnDoc.addEventListener('click', exportWord);
  els.btnHtml.addEventListener('click', exportStandaloneHtml);

  init();
})();
