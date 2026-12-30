const tls = require('tls');

const DEFAULT_POLL_INTERVAL_SEC = 30;
const IMAP_HOST = 'imap.gmail.com';
const IMAP_PORT = 993;
const IMAP_TIMEOUT_MS = 30000;

function decodeMimeWord(str) {
  return String(str || '').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset, enc, text) => {
    try {
      if (enc.toUpperCase() === 'B') {
        return Buffer.from(text, 'base64').toString('utf8');
      }
      const qp = text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, hex) =>
        String.fromCharCode(parseInt(hex, 16))
      );
      return Buffer.from(qp, 'latin1').toString('utf8');
    } catch {
      return text;
    }
  });
}

function parseListMailboxes(response) {
  const lines = String(response || '').split(/\r?\n/);
  const mailboxes = [];
  const seen = new Set();
  for (const line of lines) {
    const m = line.match(/^\*\s+LIST\s+\(([^)]*)\)\s+(?:"[^"]*"|NIL|\S+)\s+(.+)$/i);
    if (!m) continue;
    const flags = m[1].trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (
      flags.includes('\\noselect') ||
      flags.includes('\\trash') ||
      flags.includes('\\junk') ||
      flags.includes('\\all')
    ) {
      continue;
    }
    let name = m[2].trim();
    if (name.startsWith('"') && name.endsWith('"')) {
      name = name.slice(1, -1).replace(/\\(["\\])/g, '$1');
    }
    if (!name || seen.has(name)) continue;
    if (/(?:^|\/)(?:trash|papelera|spam|junk|all mail|todos)$/i.test(name)) {
      continue;
    }
    seen.add(name);
    mailboxes.push(name);
  }
  mailboxes.sort((a, b) => {
    if (a.toUpperCase() === 'INBOX') return -1;
    if (b.toUpperCase() === 'INBOX') return 1;
    return a.localeCompare(b);
  });
  return mailboxes;
}

function parseSearchUnseen(response) {
  const lines = String(response || '').split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\*\s+SEARCH\s*(.*)$/i);
    if (m) {
      return (m[1] || '')
        .trim()
        .split(/\s+/)
        .filter((tok) => /^\d+$/.test(tok));
    }
  }
  return [];
}

function parseImapHeadersBlock(id, block) {
  const unfolded = String(block || '').replace(/\r?\n[ \t]+/g, ' ');
  const getHeader = (name) => {
    const re = new RegExp(`^${name}:\\s*(.*)$`, 'im');
    const m = unfolded.match(re);
    return m ? decodeMimeWord(m[1].trim()) : '';
  };
  return {
    id: String(id),
    from: getHeader('From') || 'Remitente desconocido',
    subject: getHeader('Subject') || '(Sin asunto)',
    date: getHeader('Date'),
    snippet: '',
  };
}

function quoteImap(str) {
  return `"${String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function defaultFetchImapUnread({ email, appPassword }) {
  return new Promise((resolve, reject) => {
    const cleanPass = String(appPassword || '').replace(/\s+/g, '');
    const socket = tls.connect({ host: IMAP_HOST, port: IMAP_PORT, servername: IMAP_HOST });
    let settled = false;
    let buffer = '';
    let tagSeq = 0;
    let waitingTag = null;
    let waitingResolve = null;
    let waitingReject = null;

    const timer = setTimeout(() => {
      fail(new Error('Timeout al conectar con imap.gmail.com'));
    }, IMAP_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
    }

    function fail(err) {
      if (settled) return;
      settled = true;
      cleanup();
      if (waitingReject) {
        const r = waitingReject;
        waitingReject = null;
        r(err);
      }
      reject(err);
    }

    function sendCommand(cmd) {
      return new Promise((res, rej) => {
        tagSeq += 1;
        const tag = `A${tagSeq}`;
        waitingTag = tag;
        waitingResolve = res;
        waitingReject = rej;
        socket.write(`${tag} ${cmd}\r\n`);
      });
    }

    socket.on('error', (err) => fail(err));

    let greeted = false;
    let greetResolve = null;
    const greetPromise = new Promise((res) => { greetResolve = res; });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (!greeted) {
        const nl = buffer.indexOf('\r\n');
        if (nl !== -1) {
          const first = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 2);
          if (/^\*\s+OK/i.test(first)) {
            greeted = true;
            greetResolve();
          } else {
            fail(new Error(`IMAP rechazo inicial: ${first}`));
            return;
          }
        }
      }
      if (waitingTag) {
        const re = new RegExp(`(?:^|\\r?\\n)${waitingTag}\\s+(OK|NO|BAD)\\s*([^\\r\\n]*)\\r?\\n`, 'i');
        const m = buffer.match(re);
        if (m) {
          const full = buffer;
          buffer = '';
          const status = m[1].toUpperCase();
          const msg = m[2] || '';
          const resFn = waitingResolve;
          const rejFn = waitingReject;
          waitingTag = null;
          waitingResolve = null;
          waitingReject = null;
          if (status === 'OK') {
            resFn(full);
          } else {
            rejFn(new Error(msg || `IMAP ${status}`));
          }
        }
      }
    });

    (async () => {
      await greetPromise;
      await sendCommand(`LOGIN ${quoteImap(email)} ${quoteImap(cleanPass)}`);
      let mailboxes = ['INBOX'];
      try {
        const listRes = await sendCommand('LIST "" "*"');
        const listed = parseListMailboxes(listRes);
        if (listed.length > 0) mailboxes = listed;
      } catch {}

      const messages = [];
      for (const mailbox of mailboxes) {
        if (messages.length >= 10) break;
        try {
          const statusRes = await sendCommand(`STATUS ${quoteImap(mailbox)} (UNSEEN)`);
          const unseenMatch = statusRes.match(/UNSEEN\s+(\d+)/i);
          if (unseenMatch && Number(unseenMatch[1]) === 0) continue;
          await sendCommand(`SELECT ${quoteImap(mailbox)}`);
          const searchRes = await sendCommand('UID SEARCH UNSEEN');
          const uids = parseSearchUnseen(searchRes).slice(-(10 - messages.length)).reverse();
          for (const uid of uids) {
            const fetchRes = await sendCommand(`UID FETCH ${uid} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])`);
            const headerMatch = fetchRes.match(/BODY\[HEADER\.FIELDS[^\]]*\]\s*\{\d+\}\r?\n([\s\S]*?)\r?\n\)/i);
            const block = headerMatch ? headerMatch[1] : fetchRes;
            const parsed = parseImapHeadersBlock(`${mailbox}:${uid}`, block);
            parsed.folder = mailbox;
            messages.push(parsed);
          }
        } catch {}
      }
      try { await sendCommand('LOGOUT'); } catch {}
      if (!settled) {
        settled = true;
        cleanup();
        resolve(messages);
      }
    })().catch((err) => fail(err));
  });
}

function createGmailService(options = {}) {
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;
  const fetchImapUnread = typeof options.fetchImapUnread === 'function' ? options.fetchImapUnread : defaultFetchImapUnread;

  const config = {
    enabled: false,
    email: '',
    appPassword: '',
    pollIntervalSec: DEFAULT_POLL_INTERVAL_SEC,
    soundEnabled: true,
  };

  const state = {
    enabled: false,
    configured: false,
    connected: false,
    email: '',
    soundEnabled: true,
    lastUpdated: null,
    lastError: null,
    unreadCount: 0,
    dismissedCount: 0,
    hasAlert: false,
    messages: [],
  };

  let rawMessages = [];
  const dismissedIds = new Set();
  let pollTimer = null;
  let refreshInFlight = null;

  function recomputeVisibleMessages() {
    const activeIds = new Set(rawMessages.map((m) => m.id));
    for (const id of Array.from(dismissedIds)) {
      if (!activeIds.has(id)) dismissedIds.delete(id);
    }
    const visible = rawMessages.filter((m) => !dismissedIds.has(m.id));
    state.messages = visible;
    state.unreadCount = visible.length;
    state.dismissedCount = rawMessages.length - visible.length;
    state.hasAlert = state.unreadCount > 0;
  }

  function getState() {
    return {
      enabled: state.enabled,
      configured: state.configured,
      connected: state.connected,
      email: state.email,
      soundEnabled: state.soundEnabled,
      lastUpdated: state.lastUpdated,
      lastError: state.lastError,
      unreadCount: state.unreadCount,
      dismissedCount: state.dismissedCount,
      hasAlert: state.hasAlert,
      messages: state.messages.map((m) => ({ ...m })),
    };
  }

  function emitUpdate() {
    if (onUpdate) onUpdate(getState());
  }

  function configure(nextConfig = {}) {
    if (nextConfig.enabled !== undefined) config.enabled = Boolean(nextConfig.enabled);
    if (nextConfig.email !== undefined) config.email = String(nextConfig.email || '').trim();
    if (nextConfig.appPassword !== undefined) config.appPassword = String(nextConfig.appPassword || '');
    if (nextConfig.soundEnabled !== undefined) config.soundEnabled = Boolean(nextConfig.soundEnabled);
    if (nextConfig.pollIntervalSec !== undefined) {
      const sec = Number(nextConfig.pollIntervalSec);
      config.pollIntervalSec = Number.isFinite(sec) && sec >= 10 ? sec : DEFAULT_POLL_INTERVAL_SEC;
    }

    state.enabled = config.enabled;
    state.email = config.email;
    state.soundEnabled = config.soundEnabled;
    state.configured = Boolean(config.email && config.appPassword);

    if (!config.enabled || !state.configured) {
      stopPolling();
    } else if (pollTimer) {
      startPolling();
    }
    return getState();
  }

  async function refresh() {
    if (!state.configured) {
      state.connected = false;
      emitUpdate();
      return getState();
    }
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
      try {
        const msgs = await fetchImapUnread({
          email: config.email,
          appPassword: config.appPassword,
        });
        rawMessages = Array.isArray(msgs) ? msgs : [];
        recomputeVisibleMessages();
        state.connected = true;
        state.lastUpdated = Date.now();
        state.lastError = null;
      } catch (err) {
        state.connected = false;
        state.lastUpdated = Date.now();
        state.lastError = err ? err.message : 'Error al conectar con Gmail IMAP';
      } finally {
        refreshInFlight = null;
        emitUpdate();
      }
      return getState();
    })();

    return refreshInFlight;
  }

  async function testConnection(override = {}) {
    const email = String(override.email || config.email || '').trim();
    const appPassword = String(override.appPassword || config.appPassword || '');
    if (!email || !appPassword) {
      return { ok: false, unreadCount: 0, error: 'Ingresá tu email y Contraseña de Aplicación' };
    }
    try {
      const msgs = await fetchImapUnread({ email, appPassword });
      return { ok: true, unreadCount: Array.isArray(msgs) ? msgs.length : 0, error: null };
    } catch (err) {
      return { ok: false, unreadCount: 0, error: err ? err.message : 'Error de autenticación IMAP' };
    }
  }

  function disconnect() {
    stopPolling();
    config.email = '';
    config.appPassword = '';
    rawMessages = [];
    dismissedIds.clear();
    state.configured = false;
    state.connected = false;
    state.email = '';
    state.lastError = null;
    recomputeVisibleMessages();
    emitUpdate();
    return getState();
  }

  function dismissMessage(id) {
    if (id) {
      dismissedIds.add(String(id));
      recomputeVisibleMessages();
      emitUpdate();
    }
    return getState();
  }

  function restoreDismissed() {
    if (dismissedIds.size > 0) {
      dismissedIds.clear();
      recomputeVisibleMessages();
      emitUpdate();
    }
    return getState();
  }

  function startPolling() {
    stopPolling();
    const intervalMs = Math.max(10000, (config.pollIntervalSec || DEFAULT_POLL_INTERVAL_SEC) * 1000);
    refresh();
    pollTimer = setInterval(() => {
      refresh();
    }, intervalMs);
    if (typeof pollTimer.unref === 'function') {
      pollTimer.unref();
    }
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  return {
    configure,
    refresh,
    testConnection,
    disconnect,
    dismissMessage,
    restoreDismissed,
    startPolling,
    stopPolling,
    getState,
  };
}

module.exports = {
  parseListMailboxes,
  parseSearchUnseen,
  parseImapHeadersBlock,
  createGmailService,
};
