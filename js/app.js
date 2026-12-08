import { ApiClient } from './api.js';
import { MediaHelper } from './media.js';

const state = {
  user: null,
  conversations: [],
  activeConvId: null,
  messages: [],
  olderCursor: '',
  latestCursor: '',
  replyTo: null,
  pollTimer: null,
  pollIntervalMs: 4000,
  offlineQueue: JSON.parse(localStorage.getItem('lc_offline_queue') || '[]')
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, s => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[s]));
}

function saveOfflineQueue() {
  localStorage.setItem('lc_offline_queue', JSON.stringify(state.offlineQueue));
}

async function flushOfflineQueue() {
  if (!navigator.onLine || !ApiClient.getToken() || state.offlineQueue.length === 0) return;
  const remaining = [];
  for (const item of state.offlineQueue) {
    try {
      await ApiClient.call('messages.send', item);
    } catch {
      remaining.push(item);
    }
  }
  state.offlineQueue = remaining;
  saveOfflineQueue();
  if (state.activeConvId) await loadMessages(state.activeConvId, false);
}

/* Auth UI */
$('tabLogin').addEventListener('click', () => {
  $('tabLogin').classList.add('active');
  $('tabRegister').classList.remove('active');
  $('loginForm').classList.remove('hidden');
  $('registerForm').classList.add('hidden');
  $('authError').classList.add('hidden');
});

$('tabRegister').addEventListener('click', () => {
  $('tabRegister').classList.add('active');
  $('tabLogin').classList.remove('active');
  $('registerForm').classList.remove('hidden');
  $('loginForm').classList.add('hidden');
  $('authError').classList.add('hidden');
});

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await ApiClient.call('auth.login', {
      identifier: $('loginId').value.trim(),
      password: $('loginPass').value
    }, false);
    ApiClient.setToken(data.token);
    state.user = data.user;
    enterApp();
  } catch (err) {
    $('authError').textContent = err.message;
    $('authError').classList.remove('hidden');
  }
});

$('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await ApiClient.call('auth.register', {
      full_name: $('regName').value.trim(),
      username: $('regUser').value.trim(),
      email: $('regEmail').value.trim(),
      password: $('regPass').value
    }, false);
    ApiClient.setToken(data.token);
    state.user = data.user;
    enterApp();
  } catch (err) {
    $('authError').textContent = err.message;
    $('authError').classList.remove('hidden');
  }
});

async function enterApp() {
  $('authScreen').classList.add('hidden');
  $('appScreen').classList.remove('hidden');
  $('meName').textContent = state.user.full_name;
  $('meRole').textContent = `${state.user.role} • @${state.user.username}`;
  if (state.user.role === 'SUPERADMIN') {
    $('btnBroadcastNav').classList.remove('hidden');
  }
  await loadConversations();
  await flushOfflineQueue();
  startPolling();
}

/* Conversations */
async function loadConversations() {
  const data = await ApiClient.call('conversations.list');
  state.conversations = data.conversations || [];
  renderConversations();
}

function renderConversations() {
  const q = $('searchConv').value.trim().toLowerCase();
  const filtered = state.conversations.filter(c =>
    (c.display_title || '').toLowerCase().includes(q) ||
    (c.last_message_preview || '').toLowerCase().includes(q)
  );

  $('convList').innerHTML = filtered.map(c => {
    const title = c.display_title || 'Percakapan';
    const initials = title.slice(0, 2).toUpperCase();
    const activeClass = c.conversation_id === state.activeConvId ? 'active' : '';
    const unreadHtml = c.unread_count > 0 ? `<span class="badge-unread">${c.unread_count}</span>` : '';
    return `
      <div class="conv-item ${activeClass}" data-conv-id="${c.conversation_id}">
        <div class="avatar">${escapeHtml(initials)}</div>
        <div class="conv-meta">
          <div class="conv-top">
            <span class="conv-title">${escapeHtml(title)}</span>
            ${unreadHtml}
          </div>
          <div class="conv-preview">${escapeHtml(c.last_message_preview || 'Belum ada pesan')}</div>
        </div>
      </div>
    `;
  }).join('') || '<div style="padding:16px;color:#5C7472;font-size:13px;">Belum ada percakapan.</div>';

  document.querySelectorAll('.conv-item').forEach(el => {
    el.addEventListener('click', () => openConversation(el.dataset.convId));
  });
}

$('searchConv').addEventListener('input', renderConversations);

async function openConversation(convId) {
  state.activeConvId = convId;
  state.replyTo = null;
  $('replyBanner').classList.add('hidden');
  renderConversations();

  const conv = state.conversations.find(c => c.conversation_id === convId);
  $('chatTitle').textContent = conv?.display_title || 'Chat';
  $('chatSubtitle').textContent = conv?.type === 'group' ? `${conv.members?.length || 0} anggota` : 'Private Chat';

  // Mobile toggle
  if (window.innerWidth <= 720) {
    $('convPanel').classList.add('mobile-hidden');
    $('chatStage').classList.remove('mobile-hidden');
  }

  await loadMessages(convId, false);
  renderInfoPanel(conv);

  if (state.latestCursor) {
    await ApiClient.call('messages.read', { conversation_id: convId, last_message_id: state.messages.slice(-1)[0]?.message_id || '' }).catch(() => {});
  }
}

$('btnBackMobile').addEventListener('click', () => {
  $('chatStage').classList.add('mobile-hidden');
  $('convPanel').classList.remove('mobile-hidden');
});

/* Messages */
async function loadMessages(convId, appendAfter = false) {
  const params = { conversation_id: convId, limit: 30 };
  if (appendAfter && state.latestCursor) {
    params.after = state.latestCursor;
  }
  const data = await ApiClient.call('messages.list', params);
  if (appendAfter) {
    const existingIds = new Set(state.messages.map(m => m.message_id));
    (data.messages || []).forEach(m => {
      if (!existingIds.has(m.message_id)) state.messages.push(m);
    });
  } else {
    state.messages = data.messages || [];
  }
  state.olderCursor = data.older_cursor || '';
  if (data.latest_cursor) state.latestCursor = data.latest_cursor;
  renderMessages();
}

function renderMessages() {
  const box = $('chatMessages');
  box.innerHTML = state.messages.map(m => {
    const isMe = m.sender_id === state.user.user_id;
    const fwdTag = m.forwarded_from_message_id ? `<div class="bubble-tag">↪ Diteruskan</div>` : '';
    const replyTag = m.reply_to_message_id ? `<div class="bubble-tag">↩ Membalas pesan</div>` : '';
    let mediaHtml = '';
    if (m.media) {
      if (m.media.media_type === 'image') {
        mediaHtml = `<img class="media-preview-img" src="${escapeHtml(m.media.thumbnail_url)}" alt="${escapeHtml(m.media.original_name)}" data-media-id="${m.media.media_id}" />`;
      } else if (m.media.media_type === 'video') {
        mediaHtml = `<div style="font-size:12px;margin-bottom:6px;">🎬 ${escapeHtml(m.media.original_name)}</div>`;
      }
      mediaHtml += `<button class="btn-sm btn-ghost" data-dl-id="${m.media.media_id}">⬇ Unduh</button>`;
    }

    return `
      <div class="bubble-row ${isMe ? 'me' : 'other'}">
        <div class="bubble">
          ${fwdTag}
          ${replyTag}
          ${mediaHtml}
          <div>${escapeHtml(m.message_text)}</div>
        </div>
        <div class="bubble-actions">
          <button data-reply-id="${m.message_id}" data-reply-text="${escapeHtml(m.message_text || '[Media]')}">Balas</button>
          <button data-fwd-id="${m.message_id}">Teruskan</button>
        </div>
      </div>
    `;
  }).join('');

  box.scrollTop = box.scrollHeight;

  box.querySelectorAll('[data-reply-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.replyTo = { id: btn.dataset.replyId, text: btn.dataset.replyText };
      $('replyText').textContent = `Membalas: ${state.replyTo.text}`;
      $('replyBanner').classList.remove('hidden');
    });
  });

  box.querySelectorAll('[data-fwd-id]').forEach(btn => {
    btn.addEventListener('click', () => openForwardModal(btn.dataset.fwdId));
  });

  box.querySelectorAll('[data-dl-id]').forEach(btn => {
    btn.addEventListener('click', () => downloadMedia(btn.dataset.dlId));
  });
}

$('cancelReply').addEventListener('click', () => {
  state.replyTo = null;
  $('replyBanner').classList.add('hidden');
});

async function sendTextMessage(text) {
  if (!state.activeConvId || !text.trim()) return;
  const payload = {
    conversation_id: state.activeConvId,
    message_type: 'text',
    message_text: text.trim(),
    reply_to_message_id: state.replyTo ? state.replyTo.id : '',
    client_idempotency_key: `idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  };

  if (!navigator.onLine) {
    state.offlineQueue.push(payload);
    saveOfflineQueue();
    alert('Koneksi offline: pesan disimpan di antrean lokal dan akan dikirim saat online.');
    return;
  }

  await ApiClient.call('messages.send', payload);
  state.replyTo = null;
  $('replyBanner').classList.add('hidden');
  await loadMessages(state.activeConvId, true);
  await loadConversations();
}

$('composerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('msgInput');
  const txt = input.value;
  input.value = '';
  await sendTextMessage(txt);
});

/* Media Upload & Download */
$('btnAttach').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !state.activeConvId) return;

  try {
    let mediaPayload;
    if (file.type.startsWith('image/')) {
      mediaPayload = await MediaHelper.compressImage(file, 1600, 0.75);
    } else if (file.type.startsWith('video/')) {
      mediaPayload = await MediaHelper.readVideoFile(file);
    } else {
      alert('Hanya gambar dan video yang didukung pada MVP.');
      return;
    }

    const upRes = await ApiClient.call('media.upload', {
      conversation_id: state.activeConvId,
      ...mediaPayload
    });

    await ApiClient.call('messages.send', {
      conversation_id: state.activeConvId,
      message_type: mediaPayload.media_type,
      message_text: $('msgInput').value.trim(),
      media_id: upRes.media.media_id,
      client_idempotency_key: `med_${Date.now()}`
    });
    $('msgInput').value = '';
    await loadMessages(state.activeConvId, true);
  } catch (err) {
    alert(err.message);
  }
});

async function downloadMedia(mediaId) {
  try {
    const res = await ApiClient.call('media.download', { media_id: mediaId });
    const link = document.createElement('a');
    link.href = `data:${res.mime_type};base64,${res.base64_data}`;
    link.download = res.file_name;
    link.click();
  } catch (err) {
    alert(err.message);
  }
}

/* Info Panel */
function renderInfoPanel(conv) {
  if (!conv) return;
  const mediaItems = state.messages.filter(m => m.media).map(m => m.media);
  $('infoContent').innerHTML = `
    <h3 style="margin-bottom:6px;">${escapeHtml(conv.display_title)}</h3>
    <p style="font-size:12px;color:#5C7472;margin-bottom:12px;">Tipe: ${escapeHtml(conv.type.toUpperCase())}</p>
    <h4 style="font-size:13px;margin-bottom:6px;">Galeri Media (${mediaItems.length})</h4>
    <div class="media-grid">
      ${mediaItems.map(md => `
        <div class="media-thumb-card">
          ${md.media_type === 'image' ? `<img src="${escapeHtml(md.thumbnail_url)}" alt="" />` : `<div>🎬 Video</div>`}
          <div style="margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(md.original_name)}</div>
        </div>
      `).join('') || '<div style="font-size:12px;color:#5C7472;">Belum ada media</div>'}
    </div>
  `;
}

$('btnToggleInfo').addEventListener('click', () => {
  $('infoPanel').classList.toggle('closed-drawer');
  $('infoPanel').classList.toggle('hidden');
});

/* New Chat / Group Modal */
$('btnNewChat').addEventListener('click', async () => {
  const dir = await ApiClient.call('users.directory');
  $('modalCard').innerHTML = `
    <h3 style="margin-bottom:12px;">Mulai Percakapan atau Grup</h3>
    <div class="field">
      <label>Private Chat dengan Pengguna</label>
      <select id="selPeer">
        <option value="">-- Pilih Pengguna --</option>
        ${dir.users.map(u => `<option value="${u.user_id}">${escapeHtml(u.full_name)} (@${escapeHtml(u.username)})</option>`).join('')}
      </select>
      <button class="btn btn-primary btn-sm" style="margin-top:8px;" id="btnStartPrivate">Mulai Chat</button>
    </div>
    <hr style="margin:14px 0;border:none;border-top:1px solid #DCE6E4;" />
    <div class="field">
      <label>Buat Grup Baru</label>
      <input type="text" id="grpTitle" placeholder="Nama Grup" style="margin-bottom:8px;" />
      <div style="max-height:120px;overflow-y:auto;font-size:13px;">
        ${dir.users.map(u => `<label style="display:flex;gap:6px;margin-bottom:4px;"><input type="checkbox" class="grp-chk" value="${u.user_id}" /> ${escapeHtml(u.full_name)}</label>`).join('')}
      </div>
      <button class="btn btn-accent btn-sm" style="margin-top:8px;" id="btnCreateGrp">Buat Grup</button>
    </div>
    <button class="btn btn-ghost btn-sm" style="margin-top:10px;" id="btnCloseModal">Tutup</button>
  `;
  $('modalBackdrop').classList.remove('hidden');
  $('btnCloseModal').onclick = () => $('modalBackdrop').classList.add('hidden');

  $('btnStartPrivate').onclick = async () => {
    const peerId = $('selPeer').value;
    if (!peerId) return;
    const res = await ApiClient.call('conversations.create', { target_user_id: peerId });
    $('modalBackdrop').classList.add('hidden');
    await loadConversations();
    await openConversation(res.conversation.conversation_id);
  };

  $('btnCreateGrp').onclick = async () => {
    const title = $('grpTitle').value.trim();
    const memberIds = Array.from(document.querySelectorAll('.grp-chk:checked')).map(c => c.value);
    if (!title) return;
    const res = await ApiClient.call('groups.create', { title, member_ids: memberIds });
    $('modalBackdrop').classList.add('hidden');
    await loadConversations();
    await openConversation(res.conversation.conversation_id);
  };
});

function openForwardModal(msgId) {
  $('modalCard').innerHTML = `
    <h3 style="margin-bottom:10px;">Teruskan Pesan</h3>
    <div style="max-height:220px;overflow-y:auto;font-size:13px;">
      ${state.conversations.map(c => `
        <label style="display:flex;gap:8px;margin-bottom:6px;">
          <input type="checkbox" class="fwd-chk" value="${c.conversation_id}" /> ${escapeHtml(c.display_title)}
        </label>
      `).join('')}
    </div>
    <div style="display:flex;gap:8px;margin-top:12px;">
      <button class="btn btn-primary btn-sm" id="btnConfirmFwd">Kirim</button>
      <button class="btn btn-ghost btn-sm" id="btnCancelFwd">Batal</button>
    </div>
  `;
  $('modalBackdrop').classList.remove('hidden');
  $('btnCancelFwd').onclick = () => $('modalBackdrop').classList.add('hidden');
  $('btnConfirmFwd').onclick = async () => {
    const targets = Array.from(document.querySelectorAll('.fwd-chk:checked')).map(x => x.value);
    if (!targets.length) return;
    await ApiClient.call('messages.forward', { message_id: msgId, target_conversation_ids: targets });
    $('modalBackdrop').classList.add('hidden');
    alert('Pesan berhasil diteruskan.');
  };
}

/* Superadmin Broadcast */
$('btnBroadcastNav').addEventListener('click', async () => {
  const hist = await ApiClient.call('broadcast.history');
  $('modalCard').innerHTML = `
    <h3 style="margin-bottom:10px;">Broadcast Superadmin</h3>
    <div class="field"><label>Judul</label><input type="text" id="bcTitle" placeholder="Pengumuman" /></div>
    <div class="field"><label>Pesan</label><textarea id="bcText" rows="3" placeholder="Isi pengumuman ke seluruh pengguna aktif..."></textarea></div>
    <button class="btn btn-primary btn-sm" id="btnSendBc">Kirim Broadcast</button>
    <h4 style="margin:14px 0 6px;font-size:13px;">Riwayat Broadcast</h4>
    <div style="font-size:12px;">
      ${(hist.broadcasts || []).map(b => `<div style="padding:6px 0;border-bottom:1px solid #EEF4F3;"><b>${escapeHtml(b.title)}</b> — ${escapeHtml(b.status)} (${b.processed_count}/${b.total_targets})</div>`).join('') || 'Belum ada broadcast'}
    </div>
    <button class="btn btn-ghost btn-sm" style="margin-top:10px;" id="btnCloseBc">Tutup</button>
  `;
  $('modalBackdrop').classList.remove('hidden');
  $('btnCloseBc').onclick = () => $('modalBackdrop').classList.add('hidden');
  $('btnSendBc').onclick = async () => {
    const title = $('bcTitle').value.trim();
    const message_text = $('bcText').value.trim();
    if (!message_text) return;
    const res = await ApiClient.call('broadcast.send', { title, message_text });
    alert(`Broadcast selesai: ${res.processed_count}/${res.total_targets} terkirim.`);
    $('modalBackdrop').classList.add('hidden');
    await loadConversations();
  };
});

/* Logout & Adaptive Polling */
$('btnLogout').addEventListener('click', async () => {
  await ApiClient.call('auth.logout').catch(() => {});
  ApiClient.setToken('');
  if (state.pollTimer) clearInterval(state.pollTimer);
  location.reload();
});

function startPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  const tick = async () => {
    if (document.hidden || !navigator.onLine || !ApiClient.getToken()) return;
    try {
      const res = await ApiClient.call('sync.poll', {
        since: state.latestCursor,
        conversation_id: state.activeConvId || ''
      });
      state.pollIntervalMs = state.activeConvId ? 4000 : 18000;
      if ((res.messages || []).length > 0) {
        if (res.cursor) state.latestCursor = res.cursor;
        if (state.activeConvId) {
          await loadMessages(state.activeConvId, true);
        }
        await loadConversations();
      }
    } catch {
      state.pollIntervalMs = Math.min(state.pollIntervalMs * 2, 30000);
    }
    state.pollTimer = setTimeout(tick, state.pollIntervalMs);
  };
  state.pollTimer = setTimeout(tick, state.pollIntervalMs);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && ApiClient.getToken()) {
    flushOfflineQueue();
    loadConversations();
  }
});

window.addEventListener('online', flushOfflineQueue);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Restore session if token exists
(async function init() {
  if (!ApiClient.getToken()) return;
  try {
    const prof = await ApiClient.call('users.profile');
    state.user = prof.profile;
    enterApp();
  } catch {
    ApiClient.setToken('');
  }
})();