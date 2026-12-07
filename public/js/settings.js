/** US-10: settings page — account summary and the list of blocked musicians with Unblock. */
(async function () {
  const listEl = document.getElementById('blocked-list');
  const errorBox = document.getElementById('load-error');
  const notice = document.getElementById('notice');
  const me = await MF.loadMe();
  if (!me) return;
  document.getElementById('account-line').textContent = `Signed in as ${me.user.email}.`;

  function render(blocked) {
    document.getElementById('none-blocked').hidden = blocked.length > 0;
    listEl.innerHTML = blocked
      .map(
        (b) => `<li>
          <span class="who">
            <span class="avatar" style="background:${MF.avatarColor(b.id)}" aria-hidden="true">${MF.escape(MF.initials(b.displayName))}</span>
            <span><strong>${MF.escape(b.displayName)}</strong><br><span class="small muted">Blocked ${MF.escape(MF.formatDate(b.blockedAt))}</span></span>
          </span>
          <button type="button" class="btn btn-secondary btn-small" data-id="${b.id}" data-name="${MF.escape(b.displayName)}">Unblock</button>
        </li>`,
      )
      .join('');
  }

  async function load() {
    try {
      const { blocked } = await MF.api('/api/blocks');
      render(blocked);
    } catch (err) {
      MF.setAlert(errorBox, err.message);
    }
  }

  listEl.addEventListener('click', async (e) => {
    const button = e.target.closest('button[data-id]');
    if (!button) return;
    MF.setBusy(button, true);
    try {
      await MF.api(`/api/blocks/${button.dataset.id}`, { method: 'DELETE' });
      MF.setAlert(notice, `${button.dataset.name} is unblocked.`, 'success');
      await load();
    } catch (err) {
      MF.setBusy(button, false);
      MF.setAlert(errorBox, err.message);
    }
  });

  load();
})();
