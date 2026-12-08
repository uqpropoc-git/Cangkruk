import { ApiClient } from './api.js';
import { MediaHelper } from './media.js';

const state = {
  user: null,
  conversations: [],
  filterType: 'all', // 'all' | 'private' | 'group'
  activeConvId: null,
  messages: [],
  latestCursor: '',
  replyTo: null,
  pollTimer: null,
  pollIntervalMs: 3000,
  offlineQueue: JSON.parse(localStorage.getItem('lc_offline_queue') || '[]')
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, s => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[s]));
}

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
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
  $('meAvatar').textContent = state.user.full_name.slice(0, 2).toUpperCase();
  if (state.user.role === 'SUPERADMIN') {
    $('btnBroadcastNav').classList.remove('hidden');
  }
  await loadConversations();
  await flushOfflineQueue();
  startPolling();
}

/* Filter Tabs */
document.querySelectorAll('.filter-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    state.filterType = tab.dataset.filter;
    renderConversations();
  });
});

/* Conversations */
async function loadConversations() {
  const data = await ApiClient.call('conversations.list');
  state.conversations = data.conversations || [];
  renderConversations();
  if (state.activeConvId) {
    const activeConv = state.conversations.find(c => c.conversation_id === state.activeConvId);
    if (activeConv) renderInfoPanel(activeConv);
  }
}

function renderConversations() {
  const q = $('searchConv').value.trim().toLowerCase();
  const filtered = state.conversations.filter(c => {
    const matchType = state.filterType === 'all' || c.type === state.filterType;
    const matchQuery = !q ||
      (c.display_title || '').toLowerCase().includes(q) ||
      (c.last_message_preview || '').toLowerCase().includes(q);
    return matchType && matchQuery;
  });

  $('convList').innerHTML = filtered.map(c => {
    const title = c.display_title || 'Percakapan';
    const initials = title.slice(0, 2).toUpperCase();
    const activeClass = c.conversation_id === state.activeConvId ? 'active' : '';
    const unreadHtml = c.unread_count > 0 ? `<span class="badge-unread">${c.unread_count}</span>` : '';
    const isGroup = c.type === 'group';
    const tagLabel = isGroup
      ? `GROUP • ${c.my_member_role === 'ADMIN' ? 'ADMIN' : `${c.members?.length || 0} ANGGOTA`}`
      : 'PRIVATE CHAT';

    return `
      <div class="conv-item ${activeClass}" data-conv-id="${c.conversation_id}">
        <div class="avatar-wrap">
          <div class="avatar ${isGroup ? 'group-av' : ''}">${escapeHtml(initials)}</div>
          ${unreadHtml}
        </div>
        <div class="conv-meta">
          <div class="conv-top">
            <span class="conv-title">${escapeHtml(title)}</span>
            <span class="conv-time">${formatTime(c.last_message_at)}</span>
          </div>
          <div class="conv-preview">${escapeHtml(c.last_message_preview || 'Belum ada pesan')}</div>
          <span class="pill-tag ${isGroup ? 'group' : ''}">${tagLabel}</span>
        </div>
      </div>
    `;
  }).join('') || '<div style="padding:18px;color:#687E7C;font-size:13px;">Belum ada percakapan. Klik tombol <b>+ Send Message / Grup</b> di atas.</div>';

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
  $('chatSubtitle').textContent = conv?.type === 'group'
    ? `Grup • ${conv.members?.length || 0} anggota`
    : `Private Chat • @${conv?.peer?.username || ''}`;

  if (window.innerWidth <= 740) {
    $('convPanel').classList.add('mobile-hidden');
    $('chatStage').classList.remove('mobile-hidden');
  }

  await loadMessages(convId, false);
  renderInfoPanel(conv);

  if (state.messages.length > 0) {
    const lastMsg = state.messages[state.messages.length - 1];
    ApiClient.call('messages.read', { conversation_id: convId, last_message_id: lastMsg.message_id }).catch(() => {});
  }
}

$('btnBackMobile').addEventListener('click', () => {
  $('chatStage').classList.add('mobile-hidden');
  $('convPanel').classList.remove('mobile-hidden');
});

/* Messages */
async function loadMessages(convId, appendAfter = false) {
  const params = { conversation_id: convId, limit: 40 };
  if (appendAfter && state.latestCursor) {
    params.after = state.latestCursor;
  }
  const data = await ApiClient.call('messages.list', params);
  if (appendAfter) {
    // Hapus pesan optimistic sementara yang sudah masuk dari server
    state.messages = state.messages.filter(m => !m._optimistic);
    const existingIds = new Set(state.messages.map(m => m.message_id));
    (data.messages || []).forEach(m => {
      if (!existingIds.has(m.message_id)) state.messages.push(m);
    });
  } else {
    state.messages = data.messages || [];
  }
  if (data.latest_cursor) state.latestCursor = data.latest_cursor;
  renderMessages();
}

function renderMessages() {
  const box = $('chatMessages');
  const conv = state.conversations.find(c => c.conversation_id === state.activeConvId);
  const title = conv?.display_title || 'Percakapan';

  const heroHtml = conv ? `
    <div class="chat-hero">
      <div class="avatar-lg">${escapeHtml(title.slice(0, 2).toUpperCase())}</div>
      <div style="font-weight:700;font-size:16px;">${escapeHtml(title)}</div>
      <div style="font-size:12px;color:#687E7C;margin-top:2px;">
        ${conv.type === 'group' ? `Grup percakapan dengan ${conv.members?.length || 0} anggota` : 'Awal percakapan pribadi langsung (Fast Chat)'}
      </div>
    </div>
    <div class="date-chip">Today</div>
  ` : '';

  const msgsHtml = state.messages.map(m => {
    const isMe = m.sender_id === state.user.user_id;
    const senderLabel = isMe ? 'Anda' : (m.sender_name || 'Anggota');
    const avatarInitial = senderLabel.slice(0, 2).toUpperCase();
    const fwdTag = m.forwarded_from_message_id ? `<div class="bubble-tag">↪ Diteruskan</div>` : '';
    const replyTag = m.reply_to_message_id ? `<div class="bubble-tag">↩ Membalas pesan</div>` : '';

    let mediaHtml = '';
    if (m.media) {
      if (m.media.media_type === 'image') {
        mediaHtml = `<img class="media-preview-img" src="${escapeHtml(m.media.thumbnail_url)}" alt="${escapeHtml(m.media.original_name)}" />`;
      } else if (m.media.media_type === 'video') {
        mediaHtml = `<div style="font-size:12px;margin-bottom:6px;">🎬 ${escapeHtml(m.media.original_name)}</div>`;
      }
      mediaHtml += `<button class="btn-xs btn-ghost" data-dl-id="${m.media.media_id}">⬇ Unduh</button>`;
    }

    return `
      <div class="bubble-row ${isMe ? 'me' : 'other'}">
        <div class="avatar" style="width:30px;height:30px;font-size:11px;">${escapeHtml(avatarInitial)}</div>
        <div class="bubble-col">
          <div class="bubble-sender">${escapeHtml(senderLabel)}</div>
          <div class="bubble ${m._optimistic ? 'bubble-pending' : ''}">
            ${fwdTag}
            ${replyTag}
            ${mediaHtml}
            <div>${escapeHtml(m.message_text)}</div>
          </div>
          <div class="bubble-footer">
            <span>${m._optimistic ? 'Mengirim...' : formatTime(m.created_at)}</span>
            ${!m._optimistic ? `
              <button data-reply-id="${m.message_id}" data-reply-text="${escapeHtml(m.message_text || '[Media]')}">Balas</button>
              <button data-fwd-id="${m.message_id}">Teruskan</button>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');

  box.innerHTML = heroHtml + msgsHtml;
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

/* Optimistic Send: Langsung tampil di halaman chat seketika */
async function sendTextMessage(text) {
  if (!state.activeConvId || !text.trim()) return;
  const cleanText = text.trim();
  const idemKey = `idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const payload = {
    conversation_id: state.activeConvId,
    message_type: 'text',
    message_text: cleanText,
    reply_to_message_id: state.replyTo ? state.replyTo.id : '',
    client_idempotency_key: idemKey
  };

  // 1. Tampilkan langsung di UI tanpa menunggu server (0ms latency)
  const optimisticMsg = {
    message_id: `tmp_${idemKey}`,
    conversation_id: state.activeConvId,
    sender_id: state.user.user_id,
    sender_name: state.user.full_name,
    message_type: 'text',
    message_text: cleanText,
    reply_to_message_id: payload.reply_to_message_id,
    created_at: new Date().toISOString(),
    _optimistic: true
  };
  state.messages.push(optimisticMsg);
  renderMessages();

  state.replyTo = null;
  $('replyBanner').classList.add('hidden');

  if (!navigator.onLine) {
    state.offlineQueue.push(payload);
    saveOfflineQueue();
    return;
  }

  // 2. Sinkronkan ke Google Sheets di background
  try {
    const res = await ApiClient.call('messages.send', payload);
    const idx = state.messages.findIndex(m => m.message_id === optimisticMsg.message_id);
    if (idx !== -1 && res.message) {
      state.messages[idx] = res.message;
      if (res.message.created_at > state.latestCursor) {
        state.latestCursor = res.message.created_at;
      }
      renderMessages();
    }
    loadConversations();
  } catch (err) {
    alert(`Gagal mengirim pesan: ${err.message}`);
  }
}

$('composerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('msgInput');
  const txt = input.value;
  input.value = '';
  await sendTextMessage(txt);
});

/* Optional Media Upload (Drive hanya untuk gambar/video) */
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
      alert('Hanya gambar dan video yang didukung.');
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

/* Right Info & Group Admin Panel */
function renderInfoPanel(conv) {
  if (!conv) return;
  const isGroup = conv.type === 'group';
  const amIGroupAdmin = isGroup && (conv.my_member_role === 'ADMIN' || state.user.role === 'SUPERADMIN');
  const mediaItems = state.messages.filter(m => m.media).map(m => m.media);

  let detailsHtml = '';
  if (!isGroup && conv.peer) {
    detailsHtml = `
      <div class="info-section">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
          <div class="avatar">${escapeHtml(conv.display_title.slice(0, 2).toUpperCase())}</div>
          <div>
            <div style="font-weight:700;font-size:14px;">${escapeHtml(conv.display_title)}</div>
            <div style="font-size:12px;color:#687E7C;">@${escapeHtml(conv.peer.username)}</div>
          </div>
        </div>
        <div style="font-size:12px;color:#687E7C;margin-top:6px;">Email: <b>${escapeHtml(conv.peer.email || '-')}</b></div>
        <div style="font-size:12px;color:#687E7C;margin-top:4px;">Status: <b>${escapeHtml(conv.peer.status)}</b></div>
      </div>
    `;
  } else if (isGroup) {
    const membersHtml = (conv.members || []).map(m => {
      const name = m.profile?.full_name || m.user_id;
      const isTargetAdmin = m.member_role === 'ADMIN';
      const isSelf = m.user_id === state.user.user_id;

      let adminControls = '';
      if (amIGroupAdmin && !isSelf) {
        adminControls = `
          <div style="display:flex;gap:4px;margin-top:4px;">
            ${!isTargetAdmin
              ? `<button class="btn btn-accent btn-xs" data-promote-uid="${m.user_id}">Jadikan Admin</button>`
              : `<button class="btn btn-ghost btn-xs" data-demote-uid="${m.user_id}">Turunkan</button>`}
            <button class="btn btn-danger-soft btn-xs" data-kick-uid="${m.user_id}">Keluarkan</button>
          </div>
        `;
      }

      return `
        <div class="member-row" style="flex-direction:column;align-items:stretch;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span><b>${escapeHtml(name)}</b> ${isSelf ? '(Anda)' : ''}</span>
            ${isTargetAdmin ? '<span class="role-badge">ADMIN</span>' : '<span style="font-size:11px;color:#687E7C;">Member</span>'}
          </div>
          ${adminControls}
        </div>
      `;
    }).join('');

    detailsHtml = `
      <div class="info-section">
        <div style="font-weight:700;font-size:15px;margin-bottom:4px;">${escapeHtml(conv.display_title)}</div>
        <div style="font-size:12px;color:#687E7C;margin-bottom:10px;">${conv.members?.length || 0} Anggota Grup</div>
        ${amIGroupAdmin ? `<button class="btn btn-accent btn-sm" style="width:100%;margin-bottom:8px;" id="btnInviteMember">+ Undang Anggota</button>` : ''}
        <button class="btn btn-danger-soft btn-xs" style="width:100%;" id="btnLeaveGroup">Keluar dari Grup</button>
      </div>
      <div class="info-section">
        <h4 style="font-size:12.5px;margin-bottom:6px;">Anggota & Peran Admin</h4>
        ${membersHtml}
      </div>
    `;
  }

  $('infoContent').innerHTML = `
    ${detailsHtml}
    <div>
      <h4 style="font-size:12.5px;margin-bottom:6px;">Images & Media (${mediaItems.length})</h4>
      <div class="media-grid">
        ${mediaItems.map(md => `
          <div class="media-thumb-card">
            ${md.media_type === 'image' ? `<img src="${escapeHtml(md.thumbnail_url)}" alt="" />` : `<div style="padding:12px;background:#F0F5F4;border-radius:8px;text-align:center;font-size:11px;">🎬 Video</div>`}
          </div>
        `).join('') || '<div style="font-size:12px;color:#687E7C;grid-column:1/-1;">Belum ada media</div>'}
      </div>
    </div>
  `;

  // Bind group admin actions
  const btnInvite = $('btnInviteMember');
  if (btnInvite) {
    btnInvite.onclick = () => openInviteMemberModal(conv);
  }

  const btnLeave = $('btnLeaveGroup');
  if (btnLeave) {
    btnLeave.onclick = async () => {
      if (!confirm('Keluar dari grup ini?')) return;
      await ApiClient.call('groups.leave', { conversation_id: conv.conversation_id });
      state.activeConvId = null;
      await loadConversations();
    };
  }

  $('infoContent').querySelectorAll('[data-promote-uid]').forEach(btn => {
    btn.onclick = async () => {
      await ApiClient.call('groups.members.role', {
        conversation_id: conv.conversation_id,
        user_id: btn.dataset.promoteUid,
        member_role: 'ADMIN'
      });
      await loadConversations();
    };
  });

  $('infoContent').querySelectorAll('[data-demote-uid]').forEach(btn => {
    btn.onclick = async () => {
      await ApiClient.call('groups.members.role', {
        conversation_id: conv.conversation_id,
        user_id: btn.dataset.demoteUid,
        member_role: 'MEMBER'
      });
      await loadConversations();
    };
  });

  $('infoContent').querySelectorAll('[data-kick-uid]').forEach(btn => {
    btn.onclick = async () => {
      if (!confirm('Keluarkan anggota ini dari grup?')) return;
      await ApiClient.call('groups.members.remove', {
        conversation_id: conv.conversation_id,
        user_id: btn.dataset.kickUid
      });
      await loadConversations();
    };
  });
}

async function openInviteMemberModal(conv) {
  const dir = await ApiClient.call('users.directory');
  const existingIds = new Set((conv.members || []).map(m => m.user_id));
  const candidates = dir.users.filter(u => !existingIds.has(u.user_id));

  $('modalCard').innerHTML = `
    <h3 style="margin-bottom:10px;">Undang ke ${escapeHtml(conv.display_title)}</h3>
    <div style="max-height:220px;overflow-y:auto;font-size:13px;">
      ${candidates.map(u => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #F0F5F4;">
          <span><b>${escapeHtml(u.full_name)}</b> (@${escapeHtml(u.username)})</span>
          <button class="btn btn-accent btn-xs" data-add-uid="${u.user_id}">Undang</button>
        </div>
      `).join('') || '<p style="color:#687E7C;">Semua pengguna sudah bergabung di grup ini.</p>'}
    </div>
    <button class="btn btn-ghost btn-sm" style="margin-top:12px;" id="btnCloseInvite">Tutup</button>
  `;
  $('modalBackdrop').classList.remove('hidden');
  $('btnCloseInvite').onclick = () => $('modalBackdrop').classList.add('hidden');

  $('modalCard').querySelectorAll('[data-add-uid]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = 'Diundang';
      await ApiClient.call('groups.members.add', {
        conversation_id: conv.conversation_id,
        user_id: btn.dataset.addUid
      });
      await loadConversations();
    };
  });
}

$('btnToggleInfo').addEventListener('click', () => {
  $('infoPanel').classList.toggle('closed-drawer');
});

/* New Chat / Group Modal (Semua user bisa buat grup & undang anggota) */
$('btnNewChat').addEventListener('click', async () => {
  const dir = await ApiClient.call('users.directory');
  $('modalCard').innerHTML = `
    <h3 style="margin-bottom:12px;">Mulai Chat Pribadi atau Buat Grup</h3>
    <div class="field">
      <label>Chat Pribadi (1-on-1)</label>
      <select id="selPeer">
        <option value="">-- Pilih Pengguna --</option>
        ${dir.users.map(u => `<option value="${u.user_id}">${escapeHtml(u.full_name)} (@${escapeHtml(u.username)})</option>`).join('')}
      </select>
      <button class="btn btn-primary btn-sm" style="margin-top:8px;" id="btnStartPrivate">Mulai Private Chat</button>
    </div>
    <hr style="margin:14px 0;border:none;border-top:1px solid #E2ECEA;" />
    <div class="field">
      <label>Buat Grup Baru (Anda otomatis menjadi Admin Grup)</label>
      <input type="text" id="grpTitle" placeholder="Contoh: Tim Operasional" style="margin-bottom:8px;" />
      <div style="font-size:12px;color:#687E7C;margin-bottom:6px;">Undang Anggota Awal:</div>
      <div style="max-height:130px;overflow-y:auto;font-size:13px;border:1px solid #E2ECEA;border-radius:8px;padding:8px;">
        ${dir.users.map(u => `<label style="display:flex;gap:8px;margin-bottom:6px;cursor:pointer;"><input type="checkbox" class="grp-chk" value="${u.user_id}" /> ${escapeHtml(u.full_name)} (@${escapeHtml(u.username)})</label>`).join('')}
      </div>
      <button class="btn btn-accent btn-sm" style="margin-top:10px;" id="btnCreateGrp">Buat Grup & Undang</button>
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
    if (!title) return alert('Masukkan nama grup');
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
    <button class="btn btn-accent btn-sm" id="btnSendBc">Kirim Broadcast</button>
    <h4 style="margin:14px 0 6px;font-size:13px;">Riwayat Broadcast</h4>
    <div style="font-size:12px;">
      ${(hist.broadcasts || []).map(b => `<div style="padding:6px 0;border-bottom:1px solid #F0F5F4;"><b>${escapeHtml(b.title)}</b> — ${escapeHtml(b.status)} (${b.processed_count}/${b.total_targets})</div>`).join('') || 'Belum ada broadcast'}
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

/* Logout & Fast Polling */
$('btnLogout').addEventListener('click', async () => {
  await ApiClient.call('auth.logout').catch(() => {});
  ApiClient.setToken('');
  if (state.pollTimer) clearTimeout(state.pollTimer);
  location.reload();
});

function startPolling() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  const tick = async () => {
    if (!document.hidden && navigator.onLine && ApiClient.getToken()) {
      try {
        const res = await ApiClient.call('sync.poll', { since: state.latestCursor });
        state.pollIntervalMs = state.activeConvId ? 3000 : 12000;
        if ((res.messages || []).length > 0) {
          if (res.cursor) state.latestCursor = res.cursor;
          if (state.activeConvId) {
            await loadMessages(state.activeConvId, true);
          }
          await loadConversations();
        }
      } catch {
        state.pollIntervalMs = Math.min(state.pollIntervalMs * 2, 25000);
      }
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
