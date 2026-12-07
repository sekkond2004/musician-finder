/** US-9: the inbox — conversations sorted by most recent message, with unread counts. */
(async function () {
  const listEl = document.getElementById('conversations');
  const errorBox = document.getElementById('load-error');
  const me = await MF.loadMe();
  if (!me) return;

  function render({ conversations, unreadCount }) {
    document.getElementById('empty').hidden = conversations.length > 0;
    document.getElementById('unread-summary').textContent = unreadCount
      ? `${unreadCount} unread message${unreadCount === 1 ? '' : 's'}`
      : '';
    listEl.innerHTML = conversations
      .map((c) => {
        const who = MF.escape(c.otherUser.displayName);
        const unread = c.unreadCount > 0;
        const preview = `${c.lastMessage.fromMe ? 'You: ' : ''}${MF.escape(c.lastMessage.preview)}`;
        return `<li><a class="card conversation${unread ? ' unread' : ''}" href="/messages/${c.id}">
          <span class="avatar" style="background:${MF.avatarColor(c.otherUser.id)}" aria-hidden="true">${MF.escape(MF.initials(c.otherUser.displayName))}</span>
          <span>
            <span class="name">${who}</span>${c.canReply === false ? ' <span class="status-badge closed">Blocked</span>' : ''}
            <span class="preview" style="display:block">${preview}</span>
          </span>
          <span class="when">${MF.escape(MF.timeAgo(c.lastMessage.sentAt))}${
            unread ? `<br><span class="nav-badge" aria-label="${c.unreadCount} unread">${c.unreadCount}</span>` : ''
          }</span>
        </a></li>`;
      })
      .join('');
  }

  async function load() {
    try {
      render(await MF.api('/api/conversations'));
    } catch (err) {
      MF.setAlert(errorBox, err.message);
    }
  }

  load();
  // Pick up new messages while the inbox is open (no WebSockets on the free plan).
  setInterval(() => document.visibilityState === 'visible' && load(), 20000);
})();
