/**
 * US-8 / US-9: one conversation.
 *   /messages/:id                      an existing conversation (opening it marks messages read)
 *   /messages/new?to=USER[&listing=ID] composer for a first message from a profile or listing
 * Replies are added to the bottom of the thread.
 */
(async function () {
  const threadEl = document.getElementById('thread');
  const form = document.getElementById('composer');
  const formAlert = document.getElementById('form-alert');
  const errorBox = document.getElementById('load-error');
  const segment = window.location.pathname.split('/')[2];
  const params = new URLSearchParams(window.location.search);

  const me = await MF.loadMe();
  if (!me) return;

  let conversationId = segment === 'new' ? null : segment;
  let recipientId = null;
  let listingId = params.get('listing');

  function bubble(m) {
    const about = m.listing
      ? `<div class="about">About <a href="/listings/${m.listing.id}">${MF.escape(m.listing.title || 'a listing')}</a></div>`
      : '';
    return `<li class="bubble${m.fromMe ? ' mine' : ''}">
      ${about}<div class="text">${MF.escape(m.body)}</div>
      <div class="meta">${m.fromMe ? 'You' : MF.escape(document.getElementById('with-name').textContent)} · <time datetime="${MF.escape(
        m.sentAt,
      )}">${MF.escape(MF.formatDateTime(m.sentAt))}</time></div>
    </li>`;
  }

  function showHeader(other, canReply, reason) {
    recipientId = other.id;
    document.title = `${other.displayName} — Messages — Musician Finder`;
    document.getElementById('with-name').textContent = other.displayName;
    document.getElementById('profile-link').href = `/musicians/${other.id}`;
    document.getElementById('safety-link').href = `/musicians/${other.id}#safety`;
    const avatar = document.getElementById('avatar');
    avatar.textContent = MF.initials(other.displayName);
    avatar.style.background = MF.avatarColor(other.id);
    form.hidden = canReply === false;
    const cannot = document.getElementById('cannot-reply');
    cannot.hidden = canReply !== false;
    cannot.textContent = reason || "You can't reply to this conversation.";
    document.getElementById('thread-card').hidden = false;
  }

  function renderThread(messages) {
    threadEl.innerHTML = messages.map(bubble).join('');
    document.getElementById('thread-empty').hidden = messages.length > 0;
    threadEl.scrollTop = threadEl.scrollHeight;
  }

  async function loadConversation() {
    const { conversation } = await MF.api(`/api/conversations/${encodeURIComponent(conversationId)}`);
    showHeader(conversation.otherUser, conversation.canReply, conversation.blockReason);
    renderThread(conversation.messages);
    // Opening the conversation marked messages read; refresh the header badge.
    if (conversation.markedRead) MF.loadMe();
  }

  try {
    if (conversationId) {
      await loadConversation();
    } else {
      // From a "Message" button: reuse an existing conversation if there is one.
      const to = params.get('to');
      const info = await MF.api(`/api/conversations/with/${encodeURIComponent(to || '')}`);
      if (info.conversationId && !listingId) {
        window.location.replace(`/messages/${info.conversationId}`);
        return;
      }
      if (info.conversationId) conversationId = String(info.conversationId);
      showHeader(info.otherUser, info.canReply, info.blockReason);
      if (conversationId) await loadConversation();
      else renderThread([]);
      if (listingId) {
        const { listing } = await MF.api(`/api/listings/${encodeURIComponent(listingId)}`).catch(() => ({}));
        if (listing) {
          const ctx = document.getElementById('listing-context');
          ctx.hidden = false;
          ctx.innerHTML = `Your message will mention the listing <a href="/listings/${listing.id}">${MF.escape(listing.title)}</a>.`;
          if (!form.body.value) form.body.value = `Hi! I saw your listing "${listing.title}" and I'm interested. `;
        } else {
          listingId = null;
        }
      }
    }
  } catch (err) {
    MF.setAlert(errorBox, err.message);
    return;
  }

  const counter = document.getElementById('body-count');
  const updateCount = () => (counter.textContent = `${form.body.value.length} / 2000`);
  form.body.addEventListener('input', updateCount);
  updateCount();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    MF.setAlert(formAlert, '');
    MF.showFieldErrors(form, {});
    const button = document.getElementById('send-btn');
    MF.setBusy(button, true, 'Sending…');
    try {
      let result;
      if (conversationId && !listingId) {
        result = await MF.api(`/api/conversations/${conversationId}/messages`, {
          method: 'POST',
          body: { body: form.body.value },
        });
      } else {
        result = await MF.api('/api/messages', {
          method: 'POST',
          body: { recipientId, body: form.body.value, listingId: listingId || undefined },
        });
      }
      form.body.value = '';
      updateCount();
      if (!conversationId || listingId) {
        // First message (or a listing message): move to the real conversation URL.
        window.location.replace(`/messages/${result.conversationId}`);
        return;
      }
      // US-9: the reply appears at the bottom of the conversation.
      threadEl.insertAdjacentHTML('beforeend', bubble(result.message));
      document.getElementById('thread-empty').hidden = true;
      threadEl.scrollTop = threadEl.scrollHeight;
      MF.setBusy(button, false);
      form.body.focus();
    } catch (err) {
      MF.setBusy(button, false);
      MF.setAlert(formAlert, err.message);
      MF.showFieldErrors(form, err.fields);
    }
  });

  // Ctrl/Cmd + Enter sends.
  form.body.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) form.requestSubmit();
  });

  // Check for new messages while the conversation is open.
  setInterval(async () => {
    if (!conversationId || listingId || document.visibilityState !== 'visible') return;
    try {
      const { conversation } = await MF.api(`/api/conversations/${conversationId}`);
      if (conversation.messages.length !== threadEl.children.length) renderThread(conversation.messages);
    } catch {
      /* keep the current view; the next poll will retry */
    }
  }, 15000);
})();
