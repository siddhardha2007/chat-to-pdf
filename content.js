(() => {
  try { if (window.__c2p && chrome.runtime && chrome.runtime.id) return; } catch (_) {}
  window.__c2p = true;

  const MD = window.__c2pMarkdown;
  const host = location.hostname;
  const NAME = /claude\.ai/.test(host) ? 'Claude' : /gemini/.test(host) ? 'Gemini' : 'ChatGPT';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function esc(s) {
    return MD ? MD.esc(s) : String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function sanitizeUrl(u) {
    return MD ? MD.sanitizeUrl(u) : (/^(https?:|data:image\/)/i.test(u || '') ? u : '');
  }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]+)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function fetchJsonWithTimeout(url, opts = {}, timeoutMs = 12000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { credentials: 'include', ...opts, signal: ctrl.signal });
      if (!res.ok) return { ok: false, status: res.status, data: null };
      const data = await res.json();
      return { ok: true, status: res.status, data };
    } catch (e) {
      return { ok: false, status: 0, error: e && e.message ? e.message : 'fetch failed', data: null };
    } finally {
      clearTimeout(timer);
    }
  }

  function getChatTitle(apiTitle) {
    if (apiTitle && !/^(new chat|chatgpt|claude|gemini)$/i.test(apiTitle.trim())) {
      return apiTitle.trim();
    }
    if (NAME === 'Claude') {
      const el = document.querySelector('[data-testid="chat-title-button"]');
      const t = el && el.textContent.trim();
      if (t) return t;
    } else if (NAME === 'Gemini') {
      const el = document.querySelector('.conversation-title, [data-test-id="conversation-title"]');
      const t = el && el.textContent.trim();
      if (t) return t;
    }
    const cleaned = (document.title || '')
      .replace(/\s*[-|–]\s*(ChatGPT|Claude|Gemini)$/i, '')
      .replace(/^Gemini\s*[-|–]\s*/i, '')
      .trim();
    return cleaned || `${NAME} Chat`;
  }

  // =========================================================================
  // ENGINE 1: Instant API Extraction (ChatGPT & Claude)
  // =========================================================================

  function cleanChatGPTCitations(text, metadata) {
    let s = String(text || '');
    const refs = metadata && Array.isArray(metadata.content_references) ? metadata.content_references : [];
    for (const ref of refs) {
      if (!ref || !ref.matched_text) continue;
      let rep = '';
      if (ref.alt && typeof ref.alt === 'string') {
        rep = ref.alt;
      } else if (Array.isArray(ref.items) && ref.items[0] && ref.items[0].url) {
        const it = ref.items[0];
        const label = (it.title || it.attribution || 'source').replace(/[\[\]]/g, '');
        rep = ` ([${label}](${it.url}))`;
      }
      s = s.split(ref.matched_text).join(rep);
    }
    // Strip any leftover Private Use Area markers ChatGPT injects (\uE200...\uE201)
    s = s.replace(/\uE200[\s\S]*?\uE201/g, '');
    s = s.replace(/[\uE200-\uE20F]/g, '');
    return s;
  }

  function collectDomImageMap() {
    const map = new Map();
    document.querySelectorAll('img[src]').forEach((img) => {
      const src = img.getAttribute('src') || '';
      const m = src.match(/(file[-_][a-zA-Z0-9]{10,})/);
      if (m) map.set(m[1], src);
    });
    return map;
  }

  async function resolveChatGPTAssetUrl(pointer, convId, token, did, domImgMap) {
    const fileId = String(pointer || '').replace(/^(file-service|sediment):\/\//, '');
    if (!fileId) return '';
    if (domImgMap.has(fileId)) return domImgMap.get(fileId);
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (did) headers['oai-device-id'] = did;
    const candidates = [
      `/backend-api/files/download/${encodeURIComponent(fileId)}?conversation_id=${encodeURIComponent(convId)}&inline=false`,
      `/backend-api/files/${encodeURIComponent(fileId)}/download`
    ];
    for (const url of candidates) {
      const r = await fetchJsonWithTimeout(url, { headers }, 6000);
      if (r.ok && r.data && r.data.download_url) return r.data.download_url;
    }
    return '';
  }

  async function tryChatGPTApi(onProgress) {
    if (NAME !== 'ChatGPT') return null;
    if (/\/share\//.test(location.pathname)) return null;
    const m = location.pathname.match(/\/c\/([a-zA-Z0-9-]{12,})/);
    if (!m) return null;
    const convId = m[1];

    onProgress('Connecting to ChatGPT…');
    const sess = await fetchJsonWithTimeout('/api/auth/session', {}, 6000);
    const token = sess.ok && sess.data && sess.data.accessToken ? sess.data.accessToken : '';
    if (!token) return null;

    let did = getCookie('oai-did');
    if (!did) {
      try { did = localStorage.getItem('oai/apps/deviceId') || ''; } catch (_) {}
    }

    const headers = { Authorization: 'Bearer ' + token };
    if (did) headers['oai-device-id'] = did;

    onProgress('Loading full conversation…');
    const convRes = await fetchJsonWithTimeout(`/backend-api/conversation/${encodeURIComponent(convId)}`, { headers }, 18000);
    if (!convRes.ok || !convRes.data || !convRes.data.mapping) return null;

    const data = convRes.data;
    const mapping = data.mapping;

    // Determine active branch: respect user's currently selected branch in DOM if visible
    let leafId = data.current_node;
    const curChain = new Set();
    for (let id = leafId; id && mapping[id] && !curChain.has(id); id = mapping[id].parent) curChain.add(id);

    const domMsgIds = [...document.querySelectorAll('[data-message-id]')].map((el) => el.getAttribute('data-message-id')).filter(Boolean);
    for (let k = domMsgIds.length - 1; k >= 0; k--) {
      const visId = domMsgIds[k];
      if (mapping[visId] && !curChain.has(visId)) {
        // Walk down to the active leaf below this branch
        let probe = visId;
        const guard = new Set();
        while (mapping[probe] && Array.isArray(mapping[probe].children) && mapping[probe].children.length && !guard.has(probe)) {
          guard.add(probe);
          const kids = mapping[probe].children;
          probe = kids[kids.length - 1];
        }
        leafId = probe;
        break;
      }
    }

    const nodes = [];
    const seenIds = new Set();
    for (let id = leafId; id && mapping[id] && !seenIds.has(id); id = mapping[id].parent) {
      seenIds.add(id);
      nodes.push(mapping[id]);
    }
    nodes.reverse();

    const domImgMap = collectDomImageMap();
    const assetCache = new Map();
    const resolveAsset = async (ptr) => {
      if (assetCache.has(ptr)) return assetCache.get(ptr);
      const url = await resolveChatGPTAssetUrl(ptr, convId, token, did, domImgMap);
      assetCache.set(ptr, url);
      return url;
    };

    const grouped = [];
    let pendingAssistant = null;

    const flushAssistant = () => {
      if (!pendingAssistant) return;
      const html = pendingAssistant.htmlParts.join('\n').trim();
      const markdown = pendingAssistant.mdParts.join('\n\n').trim();
      if (html || markdown) {
        grouped.push({
          role: 'ChatGPT',
          html,
          markdown,
          turnIndex: grouped.length + 1
        });
      }
      pendingAssistant = null;
    };

    const ensureAssistant = () => {
      if (!pendingAssistant) pendingAssistant = { htmlParts: [], mdParts: [] };
      return pendingAssistant;
    };

    const renderMd = (txt) => (MD ? MD.renderMarkdown(txt) : `<p>${esc(txt)}</p>`);

    for (let idx = 0; idx < nodes.length; idx++) {
      const msg = nodes[idx].message;
      if (!msg || !msg.author || !msg.content) continue;
      const role = msg.author.role;
      const meta = msg.metadata || {};
      if (role === 'system' || meta.is_visually_hidden_from_conversation || meta.is_user_system_message) continue;

      const ctype = msg.content.content_type;
      const recipient = msg.recipient || 'all';
      if (ctype === 'user_editable_context' || ctype === 'model_editable_context') continue;

      if (role === 'user') {
        flushAssistant();
        const partsMd = [];
        if (Array.isArray(meta.attachments) && meta.attachments.length) {
          const names = meta.attachments.map((a) => a.name || a.id || 'file').filter(Boolean);
          if (names.length) partsMd.push(names.map((n) => `\`[Attachment: ${n}]\``).join(' '));
        }
        const parts = Array.isArray(msg.content.parts) ? msg.content.parts : (msg.content.text ? [msg.content.text] : []);
        for (const p of parts) {
          if (typeof p === 'string') {
            if (p.trim()) partsMd.push(p);
          } else if (p && typeof p === 'object') {
            if (p.content_type === 'image_asset_pointer' && p.asset_pointer) {
              const url = await resolveAsset(p.asset_pointer);
              partsMd.push(url ? `![Uploaded image](${url})` : '*[Uploaded image]*');
            } else if (p.text) {
              partsMd.push(p.text);
            }
          }
        }
        const mdStr = partsMd.join('\n\n').trim();
        if (mdStr) {
          grouped.push({
            role: 'You',
            html: renderMd(mdStr),
            markdown: mdStr,
            turnIndex: grouped.length + 1
          });
        }
        continue;
      }

      // Assistant or Tool turn parts
      if (ctype === 'thoughts' && Array.isArray(msg.content.thoughts)) {
        const blocks = msg.content.thoughts.map((t) => {
          const sum = t.summary ? `**${t.summary}**\n\n` : '';
          return sum + (t.content || '');
        }).filter(Boolean).join('\n\n');
        if (blocks.trim()) {
          const a = ensureAssistant();
          a.htmlParts.push(`<details class="c2p-thinking" open><summary>Thinking</summary>${renderMd(blocks)}</details>`);
          a.mdParts.push(`> **Thinking**\n${blocks.split('\n').map((l) => `> ${l}`).join('\n')}`);
        }
        continue;
      }

      if (ctype === 'reasoning_recap') continue;

      if (ctype === 'code') {
        const rawCode = msg.content.text || '';
        // Canvas / Canmore documents
        if (/canmore/i.test(recipient)) {
          try {
            const parsed = JSON.parse(rawCode);
            const docBody = parsed.content || parsed.updates?.[0]?.replacement || '';
            const docTitle = parsed.name || 'Canvas Document';
            const docType = parsed.type || '';
            if (docBody) {
              const a = ensureAssistant();
              const isCode = /^code\//i.test(docType);
              const lang = isCode ? docType.replace(/^code\//i, '') : '';
              const innerMd = isCode ? `\`\`\`${lang}\n${docBody}\n\`\`\`` : docBody;
              a.htmlParts.push(`<div class="c2p-artifact"><div class="c2p-artifact-head">Canvas: ${esc(docTitle)}</div>${renderMd(innerMd)}</div>`);
              a.mdParts.push(`### Canvas: ${docTitle}\n\n${innerMd}`);
            }
          } catch (_) {}
          continue;
        }
        // Python Code Interpreter
        if (recipient === 'python' && rawCode.trim()) {
          const a = ensureAssistant();
          const fenced = `\`\`\`python\n${rawCode.trim()}\n\`\`\``;
          a.htmlParts.push(`<details class="c2p-thinking c2p-tool"><summary>Analysis Code (Python)</summary>${renderMd(fenced)}</details>`);
          a.mdParts.push(fenced);
        }
        continue;
      }

      if (ctype === 'execution_output') {
        const outText = (msg.content.text || '').trim();
        const parts = Array.isArray(msg.content.parts) ? msg.content.parts : [];
        const imgUrls = [];
        for (const p of parts) {
          if (p && typeof p === 'object' && p.content_type === 'image_asset_pointer' && p.asset_pointer) {
            const u = await resolveAsset(p.asset_pointer);
            if (u) imgUrls.push(u);
          }
        }
        if (imgUrls.length || (outText && msg.author.name === 'python')) {
          const a = ensureAssistant();
          if (outText) {
            a.htmlParts.push(`<details class="c2p-thinking c2p-tool"><summary>Execution Output</summary><pre><code>${esc(outText)}</code></pre></details>`);
            a.mdParts.push(`\`\`\`text\n${outText}\n\`\`\``);
          }
          for (const u of imgUrls) {
            a.htmlParts.push(`<p><img src="${esc(u)}" alt="Generated chart"></p>`);
            a.mdParts.push(`![Generated chart](${u})`);
          }
        }
        continue;
      }

      if (role === 'tool') {
        // Keep DALL-E / image_gen outputs, skip noisy web search payloads
        const parts = Array.isArray(msg.content.parts) ? msg.content.parts : [];
        for (const p of parts) {
          if (p && typeof p === 'object' && p.content_type === 'image_asset_pointer' && p.asset_pointer) {
            const u = await resolveAsset(p.asset_pointer);
            if (u) {
              const a = ensureAssistant();
              a.htmlParts.push(`<p><img src="${esc(u)}" alt="Generated image"></p>`);
              a.mdParts.push(`![Generated image](${u})`);
            }
          }
        }
        continue;
      }

      // Standard assistant text / multimodal_text (skip raw non-'all' tool-call prompts)
      if (recipient && recipient !== 'all' && role === 'assistant') continue;
      const parts = Array.isArray(msg.content.parts) ? msg.content.parts : (msg.content.text ? [msg.content.text] : []);
      const mdBlocks = [];
      for (const p of parts) {
        if (typeof p === 'string') {
          const cleaned = cleanChatGPTCitations(p, meta);
          if (cleaned.trim()) mdBlocks.push(cleaned);
        } else if (p && typeof p === 'object') {
          if (p.content_type === 'image_asset_pointer' && p.asset_pointer) {
            const u = await resolveAsset(p.asset_pointer);
            mdBlocks.push(u ? `![Image](${u})` : '*[Image]*');
          } else if (p.text) {
            const cleaned = cleanChatGPTCitations(p.text, meta);
            if (cleaned.trim()) mdBlocks.push(cleaned);
          }
        }
      }
      const mdStr = mdBlocks.join('\n\n').trim();
      if (mdStr) {
        const a = ensureAssistant();
        a.htmlParts.push(renderMd(mdStr));
        a.mdParts.push(mdStr);
      }
    }
    flushAssistant();

    if (!grouped.length) return null;

    // Freshness check: verify last visible DOM turn appears in API output
    const visibleTurns = collectDomTurns();
    if (visibleTurns.length) {
      const lastDomText = visibleTurns[visibleTurns.length - 1].el.textContent.replace(/\s+/g, ' ').trim();
      if (lastDomText.length > 30) {
        const snippet = lastDomText.slice(0, 40);
        const tailText = grouped.slice(-3).map((m) => m.markdown).join(' ').replace(/\s+/g, ' ');
        if (!tailText.includes(snippet.slice(0, 20))) {
          // Chat might have unsaved local stream or mismatch -> fall back to DOM
          return null;
        }
      }
    }

    return {
      title: getChatTitle(data.title),
      messages: grouped,
      sourceMethod: 'chatgpt-api'
    };
  }

  function renderClaudeTextWithArtifacts(rawText) {
    const renderMd = (txt) => (MD ? MD.renderMarkdown(txt) : `<p>${esc(txt)}</p>`);
    const parts = [];
    const mdParts = [];
    const re = /<antArtifact\b([^>]*)>([\s\S]*?)<\/antArtifact>/gi;
    let last = 0;
    let match;
    while ((match = re.exec(rawText)) !== null) {
      const before = rawText.slice(last, match.index).trim();
      if (before) {
        parts.push(renderMd(before));
        mdParts.push(before);
      }
      const attrs = match[1] || '';
      const body = (match[2] || '').trim();
      const title = (attrs.match(/title="([^"]*)"/i) || [])[1] || 'Artifact';
      const lang = (attrs.match(/language="([^"]*)"/i) || [])[1] || '';
      const type = (attrs.match(/type="([^"]*)"/i) || [])[1] || '';
      const isCode = /code|react|html|svg|mermaid/i.test(type) || Boolean(lang);
      const artMd = isCode ? `\`\`\`${lang || ''}\n${body}\n\`\`\`` : body;
      parts.push(`<div class="c2p-artifact"><div class="c2p-artifact-head">Artifact: ${esc(title)}</div>${renderMd(artMd)}</div>`);
      mdParts.push(`### Artifact: ${title}\n\n${artMd}`);
      last = match.index + match[0].length;
    }
    const tail = rawText.slice(last).trim();
    if (tail) {
      parts.push(renderMd(tail));
      mdParts.push(tail);
    }
    return { html: parts.join('\n'), markdown: mdParts.join('\n\n') };
  }

  async function tryClaudeApi(onProgress) {
    if (NAME !== 'Claude') return null;
    if (/\/share\//.test(location.pathname)) return null;
    const m = location.pathname.match(/\/chat\/([0-9a-f-]{36})/i);
    if (!m) return null;
    const convId = m[1];

    onProgress('Connecting to Claude…');
    const orgIds = [];
    const cookieOrg = getCookie('lastActiveOrg');
    if (cookieOrg) orgIds.push(cookieOrg);

    const orgRes = await fetchJsonWithTimeout('/api/organizations', {}, 6000);
    if (orgRes.ok && Array.isArray(orgRes.data)) {
      for (const o of orgRes.data) {
        if (o && o.uuid && !orgIds.includes(o.uuid)) orgIds.push(o.uuid);
      }
    }
    if (!orgIds.length) return null;

    let convData = null;
    onProgress('Loading full conversation…');
    for (const orgId of orgIds) {
      const r = await fetchJsonWithTimeout(
        `/api/organizations/${encodeURIComponent(orgId)}/chat_conversations/${encodeURIComponent(convId)}?tree=True&rendering_mode=messages&render_all_tools=true`,
        {},
        18000
      );
      if (r.ok && r.data && Array.isArray(r.data.chat_messages)) {
        convData = r.data;
        break;
      }
    }
    if (!convData || !convData.chat_messages.length) return null;

    const byId = new Map(convData.chat_messages.map((msg) => [msg.uuid, msg]));
    let chain = [];
    if (convData.current_leaf_message_uuid && byId.has(convData.current_leaf_message_uuid)) {
      const seen = new Set();
      for (let id = convData.current_leaf_message_uuid; id && byId.has(id) && !seen.has(id); id = byId.get(id).parent_message_uuid) {
        seen.add(id);
        chain.push(byId.get(id));
      }
      chain.reverse();
    } else {
      chain = [...convData.chat_messages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    }

    const renderMd = (txt) => (MD ? MD.renderMarkdown(txt) : `<p>${esc(txt)}</p>`);
    const messages = [];
    for (const msg of chain) {
      const role = msg.sender === 'human' ? 'You' : 'Claude';
      const htmlParts = [];
      const mdParts = [];

      if (Array.isArray(msg.attachments) && msg.attachments.length) {
        const chips = msg.attachments.map((a) => `\`[Attachment: ${a.file_name || 'file'}]\``).join(' ');
        htmlParts.push(`<p>${renderMd(chips)}</p>`);
        mdParts.push(chips);
      }

      if (Array.isArray(msg.content) && msg.content.length) {
        for (const blk of msg.content) {
          if (!blk || typeof blk !== 'object') continue;
          if (blk.type === 'thinking' && blk.thinking) {
            htmlParts.push(`<details class="c2p-thinking" open><summary>Thinking</summary>${renderMd(blk.thinking)}</details>`);
            mdParts.push(`> **Thinking**\n${blk.thinking.split('\n').map((l) => `> ${l}`).join('\n')}`);
          } else if (blk.type === 'text' && blk.text) {
            const parsed = renderClaudeTextWithArtifacts(blk.text);
            if (parsed.html) htmlParts.push(parsed.html);
            if (parsed.markdown) mdParts.push(parsed.markdown);
          } else if (blk.type === 'tool_use' && blk.name === 'artifacts' && blk.input && blk.input.content) {
            const title = blk.input.title || 'Artifact';
            const lang = blk.input.language || '';
            const artMd = lang ? `\`\`\`${lang}\n${blk.input.content}\n\`\`\`` : blk.input.content;
            htmlParts.push(`<div class="c2p-artifact"><div class="c2p-artifact-head">Artifact: ${esc(title)}</div>${renderMd(artMd)}</div>`);
            mdParts.push(`### Artifact: ${title}\n\n${artMd}`);
          }
        }
      } else if (msg.text) {
        const parsed = renderClaudeTextWithArtifacts(msg.text);
        if (parsed.html) htmlParts.push(parsed.html);
        if (parsed.markdown) mdParts.push(parsed.markdown);
      }

      const html = htmlParts.join('\n').trim();
      const markdown = mdParts.join('\n\n').trim();
      if (html || markdown) {
        messages.push({ role, html, markdown, turnIndex: messages.length + 1 });
      }
    }

    if (!messages.length) return null;
    return {
      title: getChatTitle(convData.name),
      messages,
      sourceMethod: 'claude-api'
    };
  }

  // =========================================================================
  // ENGINE 2: Smart Virtual-Scroll DOM Sweep (Fallback + Gemini + Shared)
  // =========================================================================

  function collectDomTurns() {
    let out = [];
    if (NAME === 'ChatGPT') {
      let n = [...document.querySelectorAll('[data-testid^="conversation-turn"]')];
      if (!n.length) n = [...document.querySelectorAll('[data-message-author-role]')];
      n = n.filter((e) => !n.some((o) => o !== e && o.contains(e)));
      out = n.map((el) => {
        const inner = el.matches('[data-message-author-role]') ? el : el.querySelector('[data-message-author-role]');
        const r = el.dataset.turn || (inner && inner.dataset.messageAuthorRole);
        const testid = el.getAttribute('data-testid') || '';
        const msgId = (inner && inner.getAttribute('data-message-id')) || '';
        const idxMatch = testid.match(/(\d+)$/);
        return {
          role: r === 'user' ? 'You' : 'ChatGPT',
          el,
          id: testid || (msgId ? 'msg:' + msgId : ''),
          turnNum: idxMatch ? Number(idxMatch[1]) : null
        };
      });
    } else if (NAME === 'Claude') {
      let n = [...document.querySelectorAll('[data-test-render-count]')];
      if (!n.length) n = [...document.querySelectorAll('[data-testid="user-message"], .font-claude-response, .font-claude-message, .standard-markdown')];
      n = n.filter((e) => !n.some((o) => o !== e && o.contains(e)));
      out = n.map((el) => {
        const uuidEl = el.matches('[data-message-uuid]') ? el : el.querySelector('[data-message-uuid]');
        const isUser = el.matches('[data-testid="user-message"]') || Boolean(el.querySelector('[data-testid="user-message"]'));
        return {
          role: isUser ? 'You' : 'Claude',
          el,
          id: uuidEl ? 'claude:' + uuidEl.getAttribute('data-message-uuid') : '',
          turnNum: null
        };
      });
    } else {
      out = [...document.querySelectorAll('user-query, model-response')].map((el) => {
        const u = el.tagName === 'USER-QUERY';
        const body = u ? (el.querySelector('.query-content') || el) : el;
        const turnId = el.getAttribute('data-turn-id') || el.id || '';
        return {
          role: u ? 'You' : 'Gemini',
          el: body,
          id: turnId ? 'gem:' + turnId : '',
          turnNum: null
        };
      });
    }
    return out.filter((m) => m.el && (m.el.textContent.trim() || m.el.querySelector('img,svg,math,pre,table')));
  }

  const MATHML_TAGS = new Set([
    'MATH', 'MROW', 'MFRAC', 'MSUP', 'MSUB', 'MSUBSUP', 'MSQRT', 'MROOT',
    'MOVER', 'MUNDER', 'MUNDEROVER', 'MTABLE', 'MTR', 'MTD', 'MI', 'MO',
    'MN', 'MTEXT', 'MSPACE', 'MFENCED', 'MPADDED', 'MPHANTOM', 'MENCLOSE', 'SEMANTICS'
  ]);
  const MATHML_ATTRS = new Set([
    'xmlns', 'display', 'data-tex', 'mathvariant', 'stretchy', 'symmetric',
    'lspace', 'rspace', 'linethickness', 'columnalign', 'rowspan', 'colspan',
    'scriptlevel', 'accent', 'fence', 'separator', 'width', 'height', 'depth', 'linebreak'
  ]);

  function isUiIconSvg(svg) {
    if (svg.closest('button, [role="button"], message-actions, response-container-footer, .code-block-decoration')) return true;
    const w = parseFloat(svg.getAttribute('width') || '0');
    const h = parseFloat(svg.getAttribute('height') || '0');
    if (w > 0 && h > 0 && w <= 36 && h <= 36) return true;
    const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if (vb.length === 4 && vb[2] <= 36 && vb[3] <= 36 && !svg.closest('.mermaid')) return true;
    const rect = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
    if (rect && rect.width > 0 && rect.width <= 36 && rect.height <= 36 && !svg.closest('.mermaid')) return true;
    return false;
  }

  function extractCodeLanguages(clone) {
    // Gemini <code-block>
    clone.querySelectorAll('code-block').forEach((cb) => {
      const lang = cb.querySelector('.code-block-decoration span, .header-title')?.textContent?.trim() || '';
      cb.querySelectorAll('.code-block-decoration, .buttons').forEach((d) => d.remove());
      const pre = cb.querySelector('pre');
      if (pre && lang && !pre.getAttribute('data-lang')) pre.setAttribute('data-lang', lang);
    });

    // ChatGPT / Claude <pre> with embedded header toolbar
    clone.querySelectorAll('pre').forEach((pre) => {
      const code = pre.querySelector('code');
      let lang = pre.getAttribute('data-lang') || '';
      if (!lang && code) {
        const m = code.className.match(/language-([\w+-]+)/);
        if (m) lang = m[1];
      }
      // Look for header bar sibling inside <pre> (ChatGPT wraps header div + code div inside <pre>)
      if (code) {
        for (const child of [...pre.children]) {
          if (child === code || child.contains(code)) continue;
          const txt = child.textContent.replace(/copy(\s+code)?|edit|wrap|run|download/gi, '').trim();
          if (!lang && txt && txt.length <= 24 && !/\s{2,}/.test(txt)) lang = txt;
          child.remove();
        }
      }
      // Also check immediate sibling header inside wrapper div
      const parent = pre.parentElement;
      if (!lang && parent && parent.children.length === 2) {
        const prev = parent.firstElementChild;
        if (prev && prev !== pre && !prev.contains(pre)) {
          const txt = prev.textContent.replace(/copy(\s+code)?|edit|wrap/gi, '').trim();
          if (txt && txt.length <= 24 && prev.querySelector('button')) {
            lang = txt;
            prev.remove();
          }
        }
      }
      if (lang) pre.setAttribute('data-lang', lang);
    });
  }

  function cleanNode(el) {
    const c = el.cloneNode(true);
    extractCodeLanguages(c);

    // Preserve KaTeX LaTeX source into data-tex and strip duplicate visual layer + annotation text
    c.querySelectorAll('.katex, .katex-display').forEach((k) => {
      const isDisplay = k.classList.contains('katex-display') || Boolean(k.closest('.katex-display'));
      const ann = k.querySelector('annotation[encoding="application/x-tex"]');
      const tex = ann ? ann.textContent.trim() : '';
      const math = k.querySelector('math');
      if (math) {
        if (tex) math.setAttribute('data-tex', tex);
        if (isDisplay && !math.getAttribute('display')) math.setAttribute('display', 'block');
      }
    });

    // Remove small UI icon SVGs before stripping buttons
    c.querySelectorAll('svg').forEach((svg) => {
      if (isUiIconSvg(svg)) svg.remove();
    });

    c.querySelectorAll([
      'script', 'style', 'iframe', 'canvas', 'form', 'textarea', 'input', 'button',
      '.katex-html', 'annotation', 'annotation-xml',
      '.sr-only', '.cdk-visually-hidden', '.visually-hidden',
      'message-actions', 'response-container-footer', 'model-response-feedback',
      'tts-control', 'bard-avatar', 'copy-button', 'thumb-up-button', 'thumb-down-button',
      '[data-testid*="turn-action"]', '[data-testid="copy-turn-action-button"]',
      '[data-testid*="feedback"]', '[data-testid*="regenerate"]'
    ].join(',')).forEach((n) => n.remove());

    // Remove small UI [role="button"] controls while preserving large artifact/content cards
    c.querySelectorAll('[role="button"]').forEach((n) => {
      if (n.textContent.trim().length < 60 && !n.querySelector('pre, table, math, img, code')) {
        n.remove();
      }
    });

    // Convert Gemini model-thoughts into collapsible <details class="c2p-thinking">
    c.querySelectorAll('model-thoughts').forEach((mt) => {
      const det = document.createElement('details');
      det.className = 'c2p-thinking';
      det.setAttribute('open', '');
      const sum = document.createElement('summary');
      sum.textContent = 'Thinking';
      det.append(sum);
      while (mt.firstChild) det.append(mt.firstChild);
      mt.replaceWith(det);
    });

    const keepBase = {
      A: ['href'],
      IMG: ['src', 'alt', 'width', 'height'],
      PRE: ['data-lang'],
      OL: ['start', 'type'],
      TD: ['colspan', 'rowspan'],
      TH: ['colspan', 'rowspan'],
      DETAILS: ['open']
    };

    c.querySelectorAll('*').forEach((n) => {
      const tag = n.tagName.toUpperCase();
      if (tag === 'SVG' || n.closest('svg')) {
        // Strip event handlers & javascript: hrefs inside kept diagram SVGs
        [...n.attributes].forEach((a) => {
          if (/^on/i.test(a.name) || (/href$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) {
            n.removeAttribute(a.name);
          }
        });
        return;
      }

      if (MATHML_TAGS.has(tag)) {
        [...n.attributes].forEach((a) => {
          if (!MATHML_ATTRS.has(a.name)) n.removeAttribute(a.name);
        });
        return;
      }

      const ok = new Set(keepBase[tag] || []);
      ok.add('dir');
      ok.add('lang');

      // Preserve semantic classes for code language or thinking/artifact blocks
      const cls = n.getAttribute('class') || '';
      if (tag === 'CODE') {
        const lm = cls.match(/language-[\w+-]+/);
        if (lm) n.setAttribute('class', lm[0]);
        else n.removeAttribute('class');
        ok.add('class');
      } else if (cls.includes('c2p-thinking') || cls.includes('c2p-artifact')) {
        ok.add('class');
      }

      [...n.attributes].forEach((a) => {
        if (!ok.has(a.name)) n.removeAttribute(a.name);
      });

      if (tag === 'A') {
        const href = sanitizeUrl(n.getAttribute('href'));
        if (href) n.setAttribute('href', href);
        else n.removeAttribute('href');
      }
      if (tag === 'IMG') {
        const src = (n.getAttribute('src') || '').trim();
        if (!/^(https?:|data:image\/|blob:)/i.test(src)) n.remove();
      }
    });

    return c;
  }

  function findScroller() {
    const turns = collectDomTurns();
    const candidates = new Set();

    if (turns.length) {
      let n = turns[0].el.parentElement;
      while (n && n !== document.documentElement && n !== document.body) {
        candidates.add(n);
        n = n.parentElement;
      }
    }
    document.querySelectorAll('[data-scroll-root], infinite-scroller, main, [class*="overflow-y-auto"], [class*="overflow-auto"]').forEach((el) => {
      if (!turns.some((t) => t.el.contains(el))) candidates.add(el);
    });
    candidates.add(document.scrollingElement || document.documentElement);
    candidates.add(document.documentElement);

    let best = null;
    let bestScore = -1;
    for (const el of candidates) {
      if (!el) continue;
      const diff = el.scrollHeight - el.clientHeight;
      if (diff <= 20) continue;
      const ov = getComputedStyle(el).overflowY;
      const isRoot = el === document.documentElement || el === document.body || el === document.scrollingElement;
      if (!isRoot && !/(auto|scroll|overlay)/.test(ov)) continue;

      const containsTurns = turns.some((t) => el.contains(t.el));
      const score = (containsTurns ? 10_000_000 : 0) + diff;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best || document.scrollingElement || document.documentElement;
  }

  function setScrollTop(sc, y) {
    sc.scrollTop = y;
    if (sc === document.documentElement || sc === document.body || sc === document.scrollingElement) {
      window.scrollTo(0, y);
    }
    sc.dispatchEvent(new Event('scroll', { bubbles: true }));
  }

  function waitForDomSettle(target, minMs = 55, idleMs = 90, maxMs = 650) {
    return new Promise((resolve) => {
      let done = false;
      let lastMut = performance.now();
      const start = lastMut;
      const finish = () => {
        if (done) return;
        done = true;
        obs.disconnect();
        clearInterval(iv);
        resolve();
      };
      const obs = new MutationObserver(() => { lastMut = performance.now(); });
      try {
        obs.observe(target, { childList: true, subtree: true, characterData: true });
      } catch (_) {}
      const iv = setInterval(() => {
        const now = performance.now();
        if (now - start >= maxMs) return finish();
        if (now - start >= minMs && now - lastMut >= idleMs) return finish();
      }, 30);
    });
  }

  function makeSig(role, text) {
    const norm = text.replace(/\s+/g, ' ').trim();
    return `${role}|${norm.length}|${norm.slice(0, 120)}|${norm.slice(-60)}`;
  }

  function clickSafeLoadOlderButtons(sc) {
    const btns = [...(sc || document).querySelectorAll('button')];
    for (const b of btns) {
      if (b.offsetParent === null) continue;
      const label = (b.textContent || b.getAttribute('aria-label') || '').trim();
      if (/^(load (older|more|previous)|show (more|older) messages)$/i.test(label)) {
        try { b.click(); } catch (_) {}
      }
    }
  }

  async function gatherFromDom(onProgress, isCancelled) {
    const sc = findScroller();
    const startTop = sc.scrollTop;
    const prevAnchor = sc.style ? sc.style.overflowAnchor : '';
    if (sc.style) sc.style.overflowAnchor = 'none';

    try {
      // Step 1: Load older history at the top
      let lastH = -1;
      let lastFirstSig = '';
      let stableTicks = 0;
      for (let i = 0; i < 120; i++) {
        if (isCancelled()) break;
        setScrollTop(sc, 0);
        clickSafeLoadOlderButtons(sc);
        onProgress('Loading older messages…');
        await sleep(220);

        const h = sc.scrollHeight;
        const cur = collectDomTurns();
        const firstSig = cur[0] ? makeSig(cur[0].role, cur[0].el.textContent) : '';
        const hasSpinner = Boolean(sc.querySelector('[role="progressbar"], .animate-spin, mat-spinner'));

        if (h === lastH && firstSig === lastFirstSig && !hasSpinner) {
          if (++stableTicks >= 4) break;
        } else {
          stableTicks = 0;
          lastH = h;
          lastFirstSig = firstSig;
        }
      }

      if (!isCancelled()) {
        setScrollTop(sc, 0);
        await sleep(80);
      }

      // Step 2: Adaptive sweep from top to bottom
      const byId = new Map();
      const ordered = [];

      const extractEntry = (item) => {
        const cleaned = cleanNode(item.el);
        const html = cleaned.innerHTML.trim();
        const text = cleaned.textContent.replace(/\s+/g, ' ').trim();
        const sig = makeSig(item.role, text);
        return {
          id: item.id,
          turnNum: item.turnNum,
          role: item.role,
          html,
          text,
          sig,
          markdown: MD ? MD.htmlToMarkdown(cleaned) : text
        };
      };

      const mergeSnapshot = () => {
        const snap = collectDomTurns();
        for (const item of snap) {
          const entry = extractEntry(item);
          if (!entry.html && !entry.text) continue;

          if (entry.id) {
            if (byId.has(entry.id)) {
              const prev = byId.get(entry.id);
              if (entry.text.length > prev.text.length || entry.html.length > prev.html.length + 20) {
                Object.assign(prev, entry);
              }
            } else {
              byId.set(entry.id, entry);
              ordered.push(entry);
            }
            continue;
          }

          // Sliding-window alignment for turns without explicit IDs
          const winStart = Math.max(0, ordered.length - 30);
          let matched = null;
          for (let k = ordered.length - 1; k >= winStart; k--) {
            if (ordered[k].sig === entry.sig) { matched = ordered[k]; break; }
            if (ordered[k].role === entry.role && entry.text.length > 40 && ordered[k].text.startsWith(entry.text.slice(0, 40))) {
              matched = ordered[k];
              break;
            }
          }
          if (matched) {
            if (entry.text.length > matched.text.length || entry.html.length > matched.html.length + 20) {
              Object.assign(matched, entry);
            }
          } else {
            ordered.push(entry);
          }
        }
      };

      const stepSize = Math.max(240, Math.floor((sc.clientHeight || window.innerHeight || 700) * 0.7));
      let stuckAtBottom = 0;
      for (let step = 0; step < 15000; step++) {
        if (isCancelled()) break;
        mergeSnapshot();
        const maxScroll = Math.max(0, sc.scrollHeight - sc.clientHeight);
        const pct = maxScroll > 0 ? Math.min(99, Math.round((100 * sc.scrollTop) / maxScroll)) : 100;
        onProgress(`Reading chat… ${pct}% (${ordered.length} msgs)`, pct);

        if (sc.scrollTop >= maxScroll - 4) {
          if (++stuckAtBottom >= 2) break;
          await waitForDomSettle(sc, 120, 120, 450);
          continue;
        }
        stuckAtBottom = 0;
        setScrollTop(sc, Math.min(maxScroll, sc.scrollTop + stepSize));
        await waitForDomSettle(sc, 55, 90, 650);
      }

      if (!isCancelled()) {
        mergeSnapshot();
      }

      // If all items have ChatGPT numeric turn indices, sort strictly by turnNum
      const withNum = ordered.filter((m) => typeof m.turnNum === 'number');
      if (withNum.length === ordered.length && ordered.length > 1) {
        ordered.sort((a, b) => a.turnNum - b.turnNum);
      }

      return ordered.map((m, idx) => ({
        role: m.role,
        html: m.html,
        markdown: m.markdown,
        turnIndex: idx + 1
      }));
    } finally {
      if (sc.style) sc.style.overflowAnchor = prevAnchor;
      setScrollTop(sc, startTop);
    }
  }

  // =========================================================================
  // Image Hydration (convert blob: & protected same-origin images to data URLs)
  // =========================================================================

  async function imageToDataUrl(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(url, { credentials: 'include', signal: ctrl.signal });
      if (!res.ok) return '';
      const blob = await res.blob();
      if (!blob.type.startsWith('image/')) return '';
      // If very large PNG (> 1.5MB), downscale gently via canvas for PDF memory safety
      if (blob.size > 1_500_000 && typeof createImageBitmap === 'function') {
        try {
          const bmp = await createImageBitmap(blob);
          const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(bmp.width * scale));
          canvas.height = Math.max(1, Math.round(bmp.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
          bmp.close();
          return canvas.toDataURL('image/jpeg', 0.86);
        } catch (_) {}
      }
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
    } catch (_) {
      return '';
    } finally {
      clearTimeout(timer);
    }
  }

  async function hydrateImages(messages, onProgress) {
    const urls = new Set();
    const imgRe = /<img[^>]+src="([^"]+)"/gi;
    for (const m of messages) {
      let match;
      while ((match = imgRe.exec(m.html)) !== null) {
        const src = match[1].replace(/&amp;/g, '&');
        if (/^blob:/i.test(src) || (src.startsWith(location.origin) && !src.startsWith('data:'))) {
          urls.add(src);
        }
      }
    }
    if (!urls.size) return messages;
    onProgress(`Preparing ${urls.size} image${urls.size > 1 ? 's' : ''}…`);
    const resolved = new Map();
    const list = [...urls];
    const concurrency = 4;
    for (let i = 0; i < list.length; i += concurrency) {
      await Promise.all(list.slice(i, i + concurrency).map(async (u) => {
        const dataUrl = await imageToDataUrl(u);
        resolved.set(u, dataUrl);
      }));
    }
    for (const m of messages) {
      m.html = m.html.replace(/<img([^>]+)src="([^"]+)"([^>]*)>/gi, (full, pre, raw, post) => {
        const src = raw.replace(/&amp;/g, '&');
        if (!resolved.has(src)) return full;
        const dataUrl = resolved.get(src);
        if (!dataUrl) return '<span class="c2p-missing-img">[Image unavailable offline]</span>';
        return `<img${pre}src="${esc(dataUrl)}"${post}>`;
      });
    }
    return messages;
  }

  // =========================================================================
  // Chunked Storage & Diagnostics
  // =========================================================================

  function diag() {
    const sels = {
      ChatGPT: ['[data-testid^="conversation-turn"]', '[data-message-author-role]'],
      Claude: ['[data-test-render-count]', '[data-testid="user-message"]', '.font-claude-response', '.standard-markdown'],
      Gemini: ['user-query', 'model-response', 'message-content', '.markdown']
    }[NAME];
    return `${NAME} | ${sels.map((s) => `${s}=${document.querySelectorAll(s).length}`).join(', ')}`;
  }

  async function pruneOldExports() {
    const all = await chrome.storage.local.get(null);
    const metas = [];
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith('c2p_meta_') && v && typeof v === 'object') {
        metas.push({ key: k, id: k.slice('c2p_meta_'.length), createdAt: v.createdAt || 0 });
      }
    }
    metas.sort((a, b) => b.createdAt - a.createdAt);
    const cutoff = Date.now() - 30 * 60 * 1000;
    const toRemove = new Set();
    if ('chat' in all) toRemove.add('chat');
    metas.forEach((m, idx) => {
      if (idx >= 2 || m.createdAt < cutoff) {
        toRemove.add(m.key);
        Object.keys(all).forEach((k) => {
          if (k.startsWith(`c2p_chunk_${m.id}_`)) toRemove.add(k);
        });
      }
    });
    if (toRemove.size) await chrome.storage.local.remove([...toRemove]);
  }

  async function saveChunkedExport(payload) {
    await pruneOldExports();
    const id = 'c2p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const chunks = [];
    let curChunk = [];
    let curSize = 2;
    const MAX_CHUNK_BYTES = 1_400_000;
    const MAX_CHUNK_MSGS = 60;

    for (const msg of payload.messages) {
      const sz = JSON.stringify(msg).length + 2;
      if (curChunk.length && (curSize + sz > MAX_CHUNK_BYTES || curChunk.length >= MAX_CHUNK_MSGS)) {
        chunks.push(curChunk);
        curChunk = [];
        curSize = 2;
      }
      curChunk.push(msg);
      curSize += sz;
    }
    if (curChunk.length) chunks.push(curChunk);

    const toStore = {
      [`c2p_meta_${id}`]: {
        id,
        title: payload.title,
        url: payload.url,
        date: payload.date,
        site: payload.site,
        sourceMethod: payload.sourceMethod,
        fallback: payload.fallback,
        debug: payload.debug,
        count: payload.messages.length,
        chunkCount: chunks.length,
        createdAt: Date.now()
      }
    };
    chunks.forEach((c, i) => { toStore[`c2p_chunk_${id}_${i}`] = c; });
    await chrome.storage.local.set(toStore);
    return id;
  }

  // =========================================================================
  // Export Orchestration
  // =========================================================================

  let busy = false;
  let cancelFlag = false;

  async function collectAll(onProgress) {
    cancelFlag = false;
    const isCancelled = () => cancelFlag;

    let result = null;
    if (NAME === 'ChatGPT') {
      result = await tryChatGPTApi(onProgress).catch(() => null);
    } else if (NAME === 'Claude') {
      result = await tryClaudeApi(onProgress).catch(() => null);
    }

    let fallback = false;
    let sourceMethod = result ? result.sourceMethod : 'dom-sweep';
    let title = result ? result.title : getChatTitle();
    let messages = result ? result.messages : [];

    if (!messages.length) {
      messages = await gatherFromDom(onProgress, isCancelled);
    }
    if (!messages.length && !cancelFlag) {
      fallback = true;
      sourceMethod = 'page-fallback';
      const cleaned = cleanNode(document.querySelector('main') || document.body);
      messages = [{
        role: NAME,
        html: cleaned.innerHTML,
        markdown: MD ? MD.htmlToMarkdown(cleaned) : cleaned.textContent.trim(),
        turnIndex: 1
      }];
    }

    if (messages.length) {
      await hydrateImages(messages, onProgress);
    }
    return { title, messages, fallback, sourceMethod };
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

  function safeFilename(title, ext) {
    return (title || 'Chat').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) + ext;
  }

  async function exportChat() {
    if (busy) return;
    busy = true;
    setBusyUi(true);
    try {
      const { title, messages, fallback, sourceMethod } = await collectAll(setProgress);
      if (cancelFlag && !messages.length) {
        flash('Cancelled');
        return;
      }
      setProgress(`Opening Studio (${messages.length} msgs)…`);
      const id = await saveChunkedExport({
        title,
        url: location.href,
        date: new Date().toLocaleString(),
        site: NAME,
        sourceMethod,
        fallback,
        debug: diag(),
        messages
      });
      chrome.runtime.sendMessage({ c2p: 'open', id });
      flash(`Ready (${messages.length} msgs)`);
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      if (/Extension context invalidated/i.test(msg) || !chrome.runtime || !chrome.runtime.id) {
        flash('Extension updated — refresh this tab');
      } else {
        flash('Export failed: ' + msg.slice(0, 60));
      }
    } finally {
      busy = false;
      setBusyUi(false);
      chrome.runtime?.sendMessage?.({ c2p: 'badge', text: '' }).catch?.(() => {});
    }
  }

  async function exportMarkdown() {
    if (busy) return;
    busy = true;
    setBusyUi(true);
    try {
      const { title, messages } = await collectAll(setProgress);
      if (!messages.length) return flash('No messages found');
      const header = `# ${title}\n\n> Source: ${location.href}  \n> Exported: ${new Date().toLocaleString()} · ${messages.length} messages\n\n---\n\n`;
      const body = messages.map((m, i) => `## ${i + 1}. ${m.role}\n\n${m.markdown || ''}`).join('\n\n---\n\n');
      downloadBlob(new Blob([header + body], { type: 'text/markdown;charset=utf-8' }), safeFilename(title, '.md'));
      flash(`Saved .md (${messages.length} msgs)`);
    } catch (e) {
      flash('MD export failed: ' + (e.message || e).slice(0, 50));
    } finally {
      busy = false;
      setBusyUi(false);
      try { chrome.runtime.sendMessage({ c2p: 'badge', text: '' }); } catch (_) {}
    }
  }

  async function exportWord() {
    if (busy) return;
    busy = true;
    setBusyUi(true);
    try {
      const { title, messages } = await collectAll(setProgress);
      if (!messages.length) return flash('No messages found');
      const body = messages.map((m) => m.role === 'You'
        ? `<div style="background:#f3f4f6;border-radius:8px;padding:10px 14px;margin:12px 0 12px 60px"><b>${esc(m.role)}</b><br>${m.html}</div>`
        : `<div style="margin:12px 0"><b>${esc(m.role)}</b><br>${m.html}</div>`).join('');
      const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111}pre{background:#f5f5f5;padding:8px;font-family:Consolas,monospace;font-size:9pt;white-space:pre-wrap;border:1px solid #ddd}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 8px}blockquote{border-left:3px solid #ccc;padding-left:10px;color:#444}</style></head><body><h1>${esc(title)}</h1><p style="color:#666;font-size:9pt">${esc(location.href)} · ${messages.length} messages</p>${body}</body></html>`;
      downloadBlob(new Blob(['\ufeff', docHtml], { type: 'application/msword' }), safeFilename(title, '.doc'));
      flash(`Saved .doc (${messages.length} msgs)`);
    } catch (e) {
      flash('Word export failed: ' + (e.message || e).slice(0, 50));
    } finally {
      busy = false;
      setBusyUi(false);
      try { chrome.runtime.sendMessage({ c2p: 'badge', text: '' }); } catch (_) {}
    }
  }

  // =========================================================================
  // Floating Draggable & Collapsible Toolbar (Shadow DOM)
  // =========================================================================

  const hostEl = document.createElement('div');
  hostEl.id = 'c2p-bar';
  const sh = hostEl.attachShadow({ mode: 'open' });
  const st = document.createElement('style');
  st.textContent = `
    .bar{position:fixed;top:12px;right:84px;z-index:2147483647;display:flex;gap:3px;align-items:center;
      padding:4px 6px;background:rgba(24,24,27,.94);backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.12);
      border-radius:11px;box-shadow:0 4px 16px rgba(0,0,0,.35);font:600 11px system-ui,-apple-system,sans-serif;
      color:#e4e4e7;user-select:none;transition:opacity .15s}
    .drag{cursor:grab;color:#71717a;padding:4px 3px;font-size:12px;line-height:1}
    .drag:active{cursor:grabbing}
    button{all:unset;cursor:pointer;color:#e4e4e7;padding:5px 8px;border-radius:7px;text-align:center;line-height:1.2}
    button:hover{background:rgba(255,255,255,.13)}
    button:disabled{opacity:.45;cursor:wait}
    .p{color:#f87171;font-weight:700}.m{color:#34d399}.w{color:#60a5fa}
    .min{color:#a1a1aa;padding:4px 6px;font-size:12px}
    .stop{color:#fca5a5;background:rgba(239,68,68,.18);padding:3px 7px;margin-left:2px;display:none}
    .stop.show{display:inline-block}
    .msg{color:#fde047;padding:0 5px;font-weight:500;max-width:210px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .bar.collapsed .act{display:none}
  `;

  const bar = document.createElement('div');
  bar.className = 'bar';
  const drag = document.createElement('span');
  drag.className = 'drag';
  drag.textContent = '⋮⋮';
  drag.title = 'Drag toolbar';

  const mk = (txt, cls, tip, fn) => {
    const b = document.createElement('button');
    b.textContent = txt;
    b.className = cls;
    b.title = tip;
    b.onclick = fn;
    return b;
  };

  const btnPdf = mk('PDF', 'p act', 'Open PDF Print Studio', exportChat);
  const btnMd = mk('MD', 'm act', 'Download Markdown (.md)', exportMarkdown);
  const btnDoc = mk('DOC', 'w act', 'Download Word (.doc)', exportWord);
  const note = document.createElement('span');
  note.className = 'msg';
  const btnStop = mk('✕', 'stop', 'Cancel', () => { cancelFlag = true; note.textContent = 'Stopping…'; });
  const btnMin = mk('−', 'min', 'Collapse / Expand', () => {
    const collapsed = bar.classList.toggle('collapsed');
    btnMin.textContent = collapsed ? '+' : '−';
    try { localStorage.setItem('c2p_collapsed', collapsed ? '1' : '0'); } catch (_) {}
  });

  bar.append(drag, btnPdf, btnMd, btnDoc, note, btnStop, btnMin);
  sh.append(st, bar);

  // Restore position & collapsed state safely
  try {
    if (localStorage.getItem('c2p_collapsed') === '1') {
      bar.classList.add('collapsed');
      btnMin.textContent = '+';
    }
    const savedPos = JSON.parse(localStorage.getItem('c2p_ui_pos') || 'null');
    if (savedPos && typeof savedPos.left === 'number' && typeof savedPos.top === 'number') {
      bar.style.right = 'auto';
      bar.style.left = Math.max(8, Math.min(window.innerWidth - 160, savedPos.left)) + 'px';
      bar.style.top = Math.max(8, Math.min(window.innerHeight - 44, savedPos.top)) + 'px';
    }
  } catch (_) {}

  // Drag handler
  drag.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    const rect = bar.getBoundingClientRect();
    const offX = ev.clientX - rect.left;
    const offY = ev.clientY - rect.top;
    bar.style.right = 'auto';
    const onMove = (e) => {
      const left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, e.clientX - offX));
      const top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, e.clientY - offY));
      bar.style.left = left + 'px';
      bar.style.top = top + 'px';
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      try {
        const r = bar.getBoundingClientRect();
        localStorage.setItem('c2p_ui_pos', JSON.stringify({ left: r.left, top: r.top }));
      } catch (_) {}
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  if (document.body) document.body.appendChild(hostEl);
  setInterval(() => {
    if (!hostEl.isConnected && document.body) document.body.appendChild(hostEl);
  }, 2000);

  function setBusyUi(active) {
    [btnPdf, btnMd, btnDoc].forEach((b) => { b.disabled = active; });
    btnStop.classList.toggle('show', active);
    if (!active) note.textContent = '';
  }

  let flashTimer = null;
  function setProgress(t, pct) {
    if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
    note.textContent = t;
    if (typeof pct === 'number') {
      try {
        chrome.runtime.sendMessage({ c2p: 'badge', text: `${pct}%`, color: '#2563eb' });
      } catch (_) {}
    }
  }

  function flash(t) {
    if (flashTimer) clearTimeout(flashTimer);
    note.textContent = t;
    flashTimer = setTimeout(() => { note.textContent = ''; }, 3500);
  }

  chrome.runtime.onMessage.addListener((m) => {
    if (m && m.c2p === 'pdf') exportChat();
  });
})();
