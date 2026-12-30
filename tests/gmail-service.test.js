const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseListMailboxes,
  parseSearchUnseen,
  parseImapHeadersBlock,
  createGmailService,
} = require('../lib/gmail-service');

test('parseListMailboxes includes INBOX and custom folders while excluding Trash, Spam, All Mail, and Noselect', () => {
  const raw = [
    '* LIST (\\HasNoChildren) "/" "INBOX"',
    '* LIST (\\HasChildren \\Noselect) "/" "[Gmail]"',
    '* LIST (\\All \\HasNoChildren) "/" "[Gmail]/Todos"',
    '* LIST (\\Trash \\HasNoChildren) "/" "[Gmail]/Papelera"',
    '* LIST (\\Junk \\HasNoChildren) "/" "[Gmail]/Spam"',
    '* LIST (\\HasNoChildren) "/" "NOC"',
    '* LIST (\\HasNoChildren) "/" "Alertas/Criticas"',
    'A2 OK LIST completed',
  ].join('\r\n');
  assert.deepEqual(parseListMailboxes(raw), ['INBOX', 'Alertas/Criticas', 'NOC']);
});

test('parseSearchUnseen extracts unread message sequence/UID numbers', () => {
  assert.deepEqual(parseSearchUnseen('* SEARCH 12 45 99\r\nA2 OK SEARCH completed\r\n'), ['12', '45', '99']);
  assert.deepEqual(parseSearchUnseen('* SEARCH\r\nA2 OK SEARCH completed\r\n'), []);
});

test('parseImapHeadersBlock decodes From, Subject, and Date headers', () => {
  const raw = [
    'From: Juan Perez <juan@gmail.com>',
    'Subject: =?UTF-8?B?QWxlcnRhIGRlIHNlcnZpZG9y?=',
    'Date: Mon, 28 Dec 2026 08:30:00 -0300',
  ].join('\r\n');
  const parsed = parseImapHeadersBlock('99', raw);
  assert.equal(parsed.id, '99');
  assert.equal(parsed.from, 'Juan Perez <juan@gmail.com>');
  assert.equal(parsed.subject, 'Alerta de servidor');
  assert.equal(parsed.date, 'Mon, 28 Dec 2026 08:30:00 -0300');
});

test('createGmailService fetches unread emails via IMAP fetcher and supports dismiss/restore', async () => {
  let mockMessages = [
    { id: '101', from: 'a@b.com', subject: 'Factura', date: 'Mon, 28 Dec 2026 08:00:00 -0300', snippet: '' },
    { id: '102', from: 'c@d.com', subject: 'Urgente', date: 'Mon, 28 Dec 2026 08:10:00 -0300', snippet: '' },
  ];

  const svc = createGmailService({
    fetchImapUnread: async ({ email, appPassword }) => {
      assert.equal(email, 'user@gmail.com');
      assert.equal(appPassword, 'abcd efgh ijkl mnop');
      return mockMessages;
    },
  });

  svc.configure({
    enabled: true,
    email: 'user@gmail.com',
    appPassword: 'abcd efgh ijkl mnop',
  });

  let state = await svc.refresh();
  assert.equal(state.connected, true);
  assert.equal(state.email, 'user@gmail.com');
  assert.equal(state.unreadCount, 2);
  assert.equal(state.hasAlert, true);

  state = svc.dismissMessage('101');
  assert.equal(state.unreadCount, 1);
  assert.equal(state.dismissedCount, 1);
  assert.equal(state.hasAlert, true);

  state = svc.restoreDismissed();
  assert.equal(state.unreadCount, 2);
  assert.equal(state.dismissedCount, 0);

  svc.dismissMessage('101');
  mockMessages = [mockMessages[1]];
  state = await svc.refresh();
  assert.equal(state.dismissedCount, 0);
  assert.equal(state.unreadCount, 1);
});
