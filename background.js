chrome.runtime.onMessage.addListener((m, sender) => {
  if (!m || !m.c2p) return;
  if (m.c2p === 'open') {
    const query = m.id ? '?id=' + encodeURIComponent(m.id) : '';
    const opts = { url: chrome.runtime.getURL('print.html' + query) };
    if (sender && sender.tab && typeof sender.tab.index === 'number') {
      opts.index = sender.tab.index + 1;
    }
    chrome.tabs.create(opts);
  } else if (m.c2p === 'badge' && sender && sender.tab) {
    const text = String(m.text || '');
    chrome.action.setBadgeText({ text, tabId: sender.tab.id });
    if (m.color) chrome.action.setBadgeBackgroundColor({ color: m.color, tabId: sender.tab.id });
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['lib/markdown.js', 'content.js']
    });
    await chrome.tabs.sendMessage(tab.id, { c2p: 'pdf' });
  } catch (e) {
    chrome.action.setBadgeText({ text: '!', tabId: tab.id });
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }).catch(() => {}), 3000);
  }
});
