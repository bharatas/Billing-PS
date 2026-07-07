// ===================== STATE =====================
const state = {
  tvs: [], packages: [], items: [], activeSessions: [], settings: {},
  historyRows: [], todayStats: [],
};
let timerInterval = null;

// ===================== HELPERS =====================
function rupiah(n){ return 'Rp' + Number(n||0).toLocaleString('id-ID'); }
function h(value){
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;'
  }[ch]));
}
function fmtDuration(sec){
  sec = Math.max(0, Math.floor(sec));
  const h = String(Math.floor(sec/3600)).padStart(2,'0');
  const m = String(Math.floor((sec%3600)/60)).padStart(2,'0');
  const s = String(sec%60).padStart(2,'0');
  return `${h}:${m}:${s}`;
}
function fmtMinutes(minutes){
  const total = Math.max(0, parseInt(minutes)||0);
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours && mins) return `${hours} jam ${mins} menit`;
  if (hours) return `${hours} jam`;
  return `${mins} menit`;
}
async function api(method, url, body){
  const opts = { method, headers:{} };
  if (body !== undefined){ opts.headers['Content-Type']='application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch('/api'+url, opts);
  let data = {};
  let parseFailed = false;
  try{ data = await res.json(); }catch(e){ parseFailed = true; }
  if (!res.ok){
    const detail = data.error || (parseFailed ? `Server merespons status ${res.status} tanpa detail (kemungkinan server crash/timeout).` : 'Terjadi kesalahan.');
    throw new Error(detail);
  }
  return data;
}
async function apiForm(method, url, formData){
  const res = await fetch('/api'+url, { method, body: formData });
  let data = {};
  let parseFailed = false;
  try{ data = await res.json(); }catch(e){ parseFailed = true; }
  if (!res.ok){
    const detail = data.error || (parseFailed ? `Server merespons status ${res.status} tanpa detail.` : 'Terjadi kesalahan.');
    throw new Error(detail);
  }
  return data;
}

function paymentMethodHtml(id, totalAmount = 0){
  return `
    <label id="${id}Wrap">Metode Pembayaran
      <select id="${id}">
        <option value="cash">Cash</option>
        <option value="qris">QRIS</option>
      </select>
    </label>
    <div id="${id}CashWrap" class="cash-change-wrap hidden">
      <label>Uang Diterima (Rp)
        <input type="number" id="${id}CashReceived" placeholder="contoh: 50000" min="0">
      </label>
      <div class="cash-change-display" id="${id}ChangeDisplay">
        <span>Kembalian</span>
        <strong id="${id}ChangeAmount">Rp0</strong>
      </div>
    </div>`;
}
function bindPaymentMethod(statusId, methodId, getTotalFn){
  const status = document.getElementById(statusId);
  const methodWrap = document.getElementById(methodId+'Wrap');
  const cashWrap = document.getElementById(methodId+'CashWrap');
  const cashInput = document.getElementById(methodId+'CashReceived');
  const changeDisplay = document.getElementById(methodId+'ChangeDisplay');
  const changeAmount = document.getElementById(methodId+'ChangeAmount');
  if (!status) return;
  const syncVisibility = () => {
    if (methodWrap) methodWrap.classList.toggle('hidden', status.value !== 'lunas');
    if (cashWrap){
      const method = document.getElementById(methodId);
      const isCash = method && method.value === 'cash' && status.value === 'lunas';
      cashWrap.classList.toggle('hidden', !isCash);
    }
  };
  const calcChange = () => {
    if (!cashInput || !changeAmount) return;
    const total = getTotalFn ? getTotalFn() : 0;
    const received = parseInt(cashInput.value) || 0;
    const change = received - total;
    changeAmount.textContent = rupiah(Math.max(0, change));
    changeAmount.style.color = change >= 0 ? 'var(--success)' : 'var(--danger)';
    if (changeDisplay) changeDisplay.style.display = total > 0 ? 'flex' : 'none';
  };
  status.addEventListener('change', syncVisibility);
  const methodEl = document.getElementById(methodId);
  if (methodEl) methodEl.addEventListener('change', () => { syncVisibility(); calcChange(); });
  if (cashInput) cashInput.addEventListener('input', calcChange);
  syncVisibility();
  calcChange();
}
function getPaymentMethod(statusId, methodId){
  return document.getElementById(statusId).value === 'lunas' ? document.getElementById(methodId).value : null;
}
function getCashReceived(methodId){
  const el = document.getElementById(methodId+'CashReceived');
  return el ? (parseInt(el.value) || 0) : 0;
}
function paymentMethodLabel(method){
  if (method === 'qris') return 'QRIS';
  if (method === 'cash') return 'Cash';
  return '-';
}

function openModal(html){
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-overlay" id="dynModalOverlay"><div class="modal-box">${html}</div></div>`;
  document.getElementById('dynModalOverlay').addEventListener('click', (e)=>{
    if (e.target.id === 'dynModalOverlay') closeModal();
  });
}
function closeModal(){ document.getElementById('modalRoot').innerHTML=''; }

// Pengganti confirm() native — non-blocking, tidak menyebabkan layar "blink"
// saat dipanggil berurutan setelah modal lain ditutup (mis. setelah withProtect).
function confirmModal(message, options = {}){
  return new Promise(resolve=>{
    const title = options.title || 'Konfirmasi';
    const confirmLabel = options.confirmLabel || 'Ya, Lanjutkan';
    const cancelLabel = options.cancelLabel || 'Batal';
    const danger = options.danger !== false;
    openModal(`
      <h3>${title}</h3>
      <p class="muted" style="white-space:pre-line;">${message}</p>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="confirmModalCancel">${cancelLabel}</button>
        <button class="btn ${danger?'btn-danger':'btn-primary'}" id="confirmModalOk">${confirmLabel}</button>
      </div>
    `);
    document.getElementById('confirmModalCancel').addEventListener('click', ()=>{ closeModal(); resolve(false); });
    document.getElementById('confirmModalOk').addEventListener('click', ()=>{ closeModal(); resolve(true); });
  });
}

function withProtect(callback){
  const modal = document.getElementById('protectModal');
  const input = document.getElementById('protectPasswordInput');
  const err = document.getElementById('protectError');
  input.value=''; err.textContent='';
  modal.classList.remove('hidden');

  // PENTING: clone tombol untuk menghapus SEMUA event listener lama sebelum menambah yang baru.
  // Tanpa ini, listener dari panggilan withProtect() sebelumnya bisa menumpuk (terutama jika
  // modal ditutup tanpa melalui alur normal), menyebabkan callback lama ikut terpanggil lagi
  // saat konfirmasi berikutnya — inilah penyebab layar "blink"/double-render pada Paket Sewa.
  const oldConfirmBtn = document.getElementById('protectConfirm');
  const oldCancelBtn = document.getElementById('protectCancel');
  const confirmBtn = oldConfirmBtn.cloneNode(true);
  const cancelBtn = oldCancelBtn.cloneNode(true);
  oldConfirmBtn.replaceWith(confirmBtn);
  oldCancelBtn.replaceWith(cancelBtn);

  const onConfirm = async () => {
    try{
      await api('POST','/auth/verify-protect',{password:input.value});
      modal.classList.add('hidden');
      // Beri jeda satu frame agar browser sempat repaint sebelum callback (yang mungkin
      // membuka modal lain) dijalankan — mencegah efek "blink" antar dialog yang bertumpuk.
      requestAnimationFrame(()=> callback());
    }catch(e){ err.textContent = e.message; }
  };
  const onCancel = () => { modal.classList.add('hidden'); };
  confirmBtn.addEventListener('click', onConfirm);
  cancelBtn.addEventListener('click', onCancel);
}

// Dukungan tombol Enter untuk password proteksi — dipasang SEKALI SAJA secara global
// (di luar withProtect) agar tidak menumpuk setiap kali modal dibuka. Sebelumnya listener
// ini dipasang ulang di dalam withProtect() setiap panggilan tanpa pernah dibersihkan jika
// modal ditutup lewat tombol Cancel (bukan Enter) — menyebabkan beberapa handler versi lama
// tetap aktif dan ikut terpanggil bersamaan saat Enter ditekan di kemudian hari. Ini adalah
// penyebab utama laporan "paket sewa tidak bisa dihapus": beberapa aksi lama (termasuk yang
// sudah dibatalkan) ikut terpanggil ulang secara acak, membuat hasil delete tidak konsisten.
document.getElementById('protectPasswordInput').addEventListener('keydown', (e)=>{
  if (e.key === 'Enter'){
    e.preventDefault();
    document.getElementById('protectConfirm')?.click();
  }
});

// ===================== AUTH =====================
async function checkAuthStatus(){
  const status = await api('GET','/auth/status');
  if (!status.loggedIn){
    document.getElementById('authScreen').classList.remove('hidden');
    document.getElementById('appShell').classList.add('hidden');
    if (!status.hasUser){
      document.getElementById('loginForm').classList.add('hidden');
      document.getElementById('registerForm').classList.remove('hidden');
    } else {
      document.getElementById('loginForm').classList.remove('hidden');
      document.getElementById('registerForm').classList.add('hidden');
    }
  } else {
    document.getElementById('authScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
    initApp();
  }
}

document.getElementById('loginForm').addEventListener('submit', async (e)=>{
  e.preventDefault();
  const username = document.getElementById('loginUsername').value;
  const password = document.getElementById('loginPassword').value;
  try{
    await api('POST','/auth/login',{username,password});
    checkAuthStatus();
  }catch(err){ document.getElementById('loginError').textContent = err.message; }
});

document.getElementById('registerForm').addEventListener('submit', async (e)=>{
  e.preventDefault();
  const username = document.getElementById('regUsername').value;
  const password = document.getElementById('regPassword').value;
  try{
    await api('POST','/auth/register',{username,password});
    checkAuthStatus();
  }catch(err){ document.getElementById('regError').textContent = err.message; }
});

document.getElementById('logoutBtn').addEventListener('click', async ()=>{
  await api('POST','/auth/logout');
  clearInterval(timerInterval);
  checkAuthStatus();
});

// ===================== NAVIGATION =====================
function switchView(viewName){
  document.querySelectorAll('.nav-item, .bottom-nav-item').forEach(b=>{
    b.classList.toggle('active', b.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById('view-'+viewName).classList.add('active');
  if (viewName==='history') loadHistory();
  closeMobileSidebar();
}
document.querySelectorAll('.nav-item, .bottom-nav-item').forEach(btn=>{
  btn.addEventListener('click', ()=> switchView(btn.dataset.view));
});

function openMobileSidebar(){
  document.getElementById('sidebar').classList.add('open');
  document.getElementById('sidebarOverlay').classList.add('open');
}
function closeMobileSidebar(){
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebarOverlay').classList.remove('open');
}
document.getElementById('mobileMenuBtn').addEventListener('click', openMobileSidebar);
document.getElementById('sidebarOverlay').addEventListener('click', closeMobileSidebar);

// ===================== INIT APP =====================
async function initApp(){
  await Promise.all([loadSettings(), loadTvs(), loadPackages(), loadItems(), loadTodayStats()]);
  applyTheme();
  renderDashboard();
  renderItemsPos();
  renderPackages();
  renderTvManage();
  fillSettingsForm();
  loadNetworkInfo();
  clearInterval(timerInterval);
  timerInterval = setInterval(tick, 1000);
  refreshTvStatuses();
  setInterval(refreshTvStatuses, 15000);
  setInterval(async ()=>{ await loadTodayStats(); renderDashboard(); }, 60000);
}

async function loadSettings(){ state.settings = await api('GET','/settings'); }
async function loadTvs(){ state.tvs = await api('GET','/tvs'); }
async function loadPackages(){ state.packages = await api('GET','/packages'); }
async function loadItems(){ state.items = await api('GET','/items'); }
async function loadActiveSessions(){ state.activeSessions = await api('GET','/sessions/active'); }
async function loadTodayStats(){ try{ state.todayStats = await api('GET','/sessions/stats/today'); }catch(e){} }

function applyTheme(){
  const theme = state.settings.theme || 'system';
  let actual = theme;
  if (theme === 'system'){
    actual = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', actual);
  document.documentElement.style.setProperty('--accent', state.settings.accent_color || '#6366f1');
  document.getElementById('sidebarRentalName').textContent = state.settings.rental_name || 'PS Rental';
  document.getElementById('mobileRentalName').textContent = state.settings.rental_name || 'PS Rental';
  const logo = state.settings.rental_logo;
  [
    ['sidebarRentalLogo', 'sidebarBrandMark'],
    ['mobileRentalLogo', 'mobileBrandMark'],
  ].forEach(([imgId, markId])=>{
    const img = document.getElementById(imgId);
    const mark = document.getElementById(markId);
    if (!img || !mark) return;
    if (logo){
      img.src = logo;
      img.classList.remove('hidden');
      mark.classList.add('hidden');
    } else {
      img.removeAttribute('src');
      img.classList.add('hidden');
      mark.classList.remove('hidden');
    }
  });
}

// ===================== DASHBOARD / TV CONTROL =====================
async function renderDashboard(){
  await loadActiveSessions();
  const grid = document.getElementById('tvGrid');
  // Render stats bar
  const statsBar = document.getElementById('tvStatsBar');
  if (statsBar && state.todayStats.length > 0){
    const totalSessions = state.todayStats.reduce((s,t)=>s+t.session_count,0);
    const totalHours = state.todayStats.reduce((s,t)=>s+(parseFloat(t.total_hours)||0),0).toFixed(1);
    const totalRev = state.todayStats.reduce((s,t)=>s+(t.total_revenue||0),0);
    const activeCount = state.todayStats.filter(t=>t.is_active).length;
    statsBar.innerHTML = `
      <div class="stats-pill"><span>Aktif Sekarang</span><strong>${activeCount} TV</strong></div>
      <div class="stats-pill"><span>Sesi Hari Ini</span><strong>${totalSessions} sesi</strong></div>
      <div class="stats-pill"><span>Total Jam Sewa</span><strong>${totalHours} jam</strong></div>
      <div class="stats-pill"><span>Pendapatan Hari Ini</span><strong>${rupiah(totalRev)}</strong></div>
    `;
  }
  if (state.tvs.length === 0){
    grid.innerHTML = `<div class="card muted">Belum ada TV. Tambahkan di menu Manajemen TV.</div>`;
    return;
  }
  grid.innerHTML = state.tvs.map(tv => {
    const session = state.activeSessions.find(s => s.tv_id === tv.id);
    return tvCardHtml(tv, session);
  }).join('');
  bindTvCardEvents();
}

function tvCardHtml(tv, session){
  let timerHtml = '<div class="session-timer">Idle</div>';
  let metaHtml = '';
  let detailHtml = '';
  let actionsHtml = `
    <div class="session-actions">
      <button class="btn btn-primary btn-sm" data-action="start-paket" data-tv="${tv.id}">Sewa Paket</button>
      <button class="btn btn-secondary btn-sm" data-action="start-bebas" data-tv="${tv.id}">Main Bebas</button>
    </div>`;

  if (session){
    if (session.mode === 'paket'){
      const overtime = session.is_overtime;
      timerHtml = `<div class="session-timer ${overtime?'overtime':''}" data-session="${session.id}" data-mode="paket" data-end="${session.end_time}" data-paused="${session.status==='paused'?'1':'0'}">${overtime ? '+'+fmtDuration(Math.abs(session.remaining_seconds)) : fmtDuration(session.remaining_seconds)}</div>`;
      metaHtml = `<div class="session-meta"><span>${session.package_name||'Paket'}</span><span>${session.status==='paused'?'⏸ Pause':'▶ Berjalan'}</span></div>`;
    } else {
      timerHtml = `<div class="session-timer" data-session="${session.id}" data-mode="bebas" data-start="${session.start_time}" data-paused="${session.status==='paused'?'1':'0'}" data-rate="${session.rate_per_hour}">${fmtDuration(session.elapsed_seconds)}</div>`;
      metaHtml = `<div class="session-meta"><span>Main Bebas · ${rupiah(session.current_cost)}</span><span>${session.status==='paused'?'⏸ Pause':'▶ Berjalan'}</span></div>`;
    }
    actionsHtml = `
      <div class="session-actions">
        ${session.status==='paused'
          ? `<button class="btn btn-secondary btn-sm" data-action="resume" data-session="${session.id}">▶ Lanjutkan</button>`
          : `<button class="btn btn-secondary btn-sm" data-action="pause" data-session="${session.id}">⏸ Pause</button>`}
        ${session.mode==='paket' ? `
        <button class="btn btn-secondary btn-sm" data-action="add-time" data-session="${session.id}">+ Waktu</button>
        <button class="btn btn-secondary btn-sm" data-action="reduce-time" data-session="${session.id}">− Waktu</button>
        ` : ''}
        <button class="btn btn-secondary btn-sm" data-action="move" data-session="${session.id}">↔ Pindah</button>
        <button class="btn btn-secondary btn-sm" data-action="order" data-tv="${tv.id}">🍔 Pesan</button>
        <button class="btn btn-secondary btn-sm" data-action="change-payment" data-session="${session.id}">💳 Bayar</button>
        <button class="btn btn-danger btn-sm" data-action="stop" data-session="${session.id}" data-tv="${tv.id}">✓ Selesai</button>
      </div>`;
    detailHtml = sessionDashboardDetailsHtml(session);
  }

  const tvStat = state.todayStats.find(s=>s.tv_id===tv.id);
  const statHtml = tvStat && tvStat.session_count > 0
    ? `<div class="tv-today-stat">📊 <strong>${tvStat.total_hours}j</strong> · <strong>${tvStat.session_count} sesi</strong> · <strong>${rupiah(tvStat.total_revenue)}</strong></div>`
    : '';
  const sewaPaidBadge = session && session.sewa_payment_status === 'lunas'
    ? `<span class="pay-badge pay-lunas">✓ Sewa Lunas</span>`
    : session ? `<span class="pay-badge pay-belum">⏳ Belum Bayar</span>` : '';

  return `
  <div class="tv-card ${session?'is-active':'is-idle'}" data-tvcard="${tv.id}">
    ${session ? `<div class="tv-active-ribbon">🎮 SEDANG DIGUNAKAN</div>` : ''}
    <div class="tv-card-head">
      <div>
        <div class="tv-title-row">
          <h3>${tv.name}</h3>
          <span class="tv-order-controls">
            <button class="btn btn-ghost btn-sm" title="Geser ke kiri/atas" data-action="move-tv-up" data-tv="${tv.id}">↑</button>
            <button class="btn btn-ghost btn-sm" title="Geser ke kanan/bawah" data-action="move-tv-down" data-tv="${tv.id}">↓</button>
          </span>
        </div>
        <span class="tv-ip">${tv.ip}</span>
      </div>
      <div style="display:flex; flex-direction:column; align-items:flex-end; gap:4px;">
        <span class="status-dot ${tv.status==='online'?'online':'offline'}" data-status="${tv.id}">${tv.status==='online'?'Online':'Offline'}</span>
        ${sewaPaidBadge}
      </div>
    </div>
    ${statHtml}
    ${timerHtml}
    ${metaHtml}
    ${detailHtml}
    <div class="tv-controls">
      <button class="btn btn-secondary" data-action="wake" data-tv="${tv.id}" title="Hidupkan TV">☀ Wake</button>
      <button class="btn ${session?'btn-danger':'btn-secondary'}" data-action="sleep" data-tv="${tv.id}" title="${session?'⚠ TV sedang digunakan! ':''}Matikan layar TV">🌙 Sleep</button>
      <button class="btn btn-secondary" data-action="vol-up" data-tv="${tv.id}">🔊+</button>
      <button class="btn btn-secondary" data-action="vol-down" data-tv="${tv.id}">🔇-</button>
    </div>
    <div class="tv-controls" style="grid-template-columns:repeat(2,1fr);">
      <button class="btn btn-secondary" data-action="switch-input" data-tv="${tv.id}"
        title="${tv.hdmi_input_id ? (tv.hdmi_input_component ? 'Switch ke: ' + (tv.hdmi_input_label || tv.hdmi_input_id) : 'Tersimpan tanpa komponen — gunakan remote fisik TV') : 'Atur dulu pilihan input HDMI'}">
        📺 ${tv.hdmi_input_id ? (tv.hdmi_input_component ? '' : '⚠ ') + (tv.hdmi_input_label || 'HDMI') : 'Pilih Input'}
      </button>
      <button class="btn btn-ghost btn-sm" data-action="setup-input" data-tv="${tv.id}" title="Pilih & simpan input HDMI untuk TV ini">
        ⚙ Atur Input
      </button>
    </div>
    <details class="tv-advanced-controls">
      <summary>⚙ Lanjutan & Notifikasi</summary>
      <div class="tv-controls" style="grid-template-columns:repeat(2,1fr); margin-top:8px;">
        <button class="btn btn-ghost btn-sm" data-action="custom-notify" data-tv="${tv.id}">💬 Kirim Pesan</button>
        <button class="btn btn-ghost btn-sm" data-action="test-notify" data-tv="${tv.id}">🔔 Tes Notif</button>
        <button class="btn btn-ghost btn-sm" data-action="test-beep" data-tv="${tv.id}">🔊 Tes Bunyi</button>
        <button class="btn btn-ghost btn-sm" data-action="check-pipup" data-tv="${tv.id}">📡 Cek PiPup</button>
        <button class="btn btn-ghost btn-sm" data-action="setup-pipup" data-tv="${tv.id}">⚙ Setup PiPup</button>
        <button class="btn btn-ghost btn-sm" data-action="launch-pipup" data-tv="${tv.id}">▶ Launch PiPup</button>
      </div>
    </details>
    ${actionsHtml}
  </div>`;
}

function sessionDashboardDetailsHtml(session){
  const orders = session.dashboard_orders || [];
  const addTimes = session.dashboard_add_time || [];
  const orderList = orders.length
    ? orders.map(o => `
        <li>
          <span>${h(o.ref_name)} x${o.qty || 1}</span>
          <strong>${rupiah(o.amount)}</strong>
        </li>`).join('')
    : '<li class="empty"><span>Belum ada pesanan</span></li>';
  const addTimeList = addTimes.length
    ? addTimes.map(t => `
        <li>
          <span>${h(t.ref_name || 'Tambah waktu')}</span>
          <strong>${fmtMinutes(t.minutes)}</strong>
        </li>`).join('')
    : '<li class="empty"><span>Belum ada tambah waktu</span></li>';

  return `
    <div class="session-detail-panel">
      <div class="session-detail-block">
        <div class="session-detail-head">
          <span>Pesanan</span>
          <strong>${orders.length ? `${session.dashboard_order_count || 0} item · ${rupiah(session.dashboard_order_total || 0)}` : '-'}</strong>
        </div>
        <ul>${orderList}</ul>
      </div>
      <div class="session-detail-block">
        <div class="session-detail-head">
          <span>Tambah Waktu</span>
          <strong>${(session.dashboard_add_minutes || 0) > 0 ? fmtMinutes(session.dashboard_add_minutes) : '-'}</strong>
        </div>
        <ul>${addTimeList}</ul>
      </div>
    </div>`;
}

function bindTvCardEvents(){
  document.querySelectorAll('#tvGrid [data-action]').forEach(btn=>{
    btn.addEventListener('click', () => handleTvAction(btn.dataset.action, btn.dataset));
  });
}

async function handleTvAction(action, ds){
  try{
    switch(action){
      case 'wake': await api('POST', `/tvs/${ds.tv}/wake`); break;
      case 'sleep': {
        // Pengaman: jika TV sedang punya sesi sewa aktif, minta konfirmasi eksplisit
        // sebelum mengirim perintah Sleep — mencegah tidak sengaja mematikan TV yang
        // sedang dipakai pelanggan.
        const activeSession = state.activeSessions.find(s=>s.tv_id==ds.tv);
        if (activeSession){
          const tvName = state.tvs.find(t=>t.id==ds.tv)?.name || 'TV ini';
          const ok = await confirmModal(
            `${tvName} SEDANG DIGUNAKAN dalam sesi sewa aktif. Yakin ingin mematikan layarnya sekarang?`,
            { title:'⚠ TV Sedang Aktif!', confirmLabel:'Ya, Matikan', cancelLabel:'Batal' }
          );
          if (!ok) return;
        }
        await api('POST', `/tvs/${ds.tv}/sleep`);
        break;
      }
      case 'vol-up': await api('POST', `/tvs/${ds.tv}/volume-up`); break;
      case 'vol-down': await api('POST', `/tvs/${ds.tv}/volume-down`); break;
      case 'switch-input': {
        const tv = state.tvs.find(t=>t.id==ds.tv);
        if (!tv?.hdmi_input_id){
          const ok = await confirmModal('Belum ada input HDMI tersimpan untuk TV ini. Buka pengaturan input sekarang?', { title:'Input Belum Diatur', confirmLabel:'Buka Pengaturan', danger:false });
          if (ok) openSetupInputModal(ds.tv);
          return;
        }
        try{
          await api('POST', `/tvs/${ds.tv}/switch-input`);
        }catch(e){ alert('Gagal switch input: ' + e.message); }
        return;
      }
      case 'setup-input': openSetupInputModal(ds.tv); return;
      case 'move-tv-up':
        await api('POST', `/tvs/${ds.tv}/move-position`, { direction:'up' });
        await loadTvs(); renderTvManage(); renderDashboard(); return;
      case 'move-tv-down':
        await api('POST', `/tvs/${ds.tv}/move-position`, { direction:'down' });
        await loadTvs(); renderTvManage(); renderDashboard(); return;
      case 'test-notify':
        const result = await api('POST', `/tvs/${ds.tv}/test-notify`);
        alert(`Notifikasi tes terkirim via ${String(result.method || 'adb').toUpperCase()}. Cek apakah muncul di layar TV.`);
        return;
      case 'test-beep':
        await api('POST', `/tvs/${ds.tv}/test-beep`);
        alert('Alarm bunyi terkirim. Dengarkan apakah ada bunyi "blip" volume dari TV.');
        return;
      case 'custom-notify': openCustomNotifyModal(ds.tv); return;
      case 'setup-pipup': {
        const ok = await confirmModal('Ini akan mengaktifkan izin overlay, whitelist baterai, dan menjalankan service PiPup di background. Layar TV tidak akan terganggu.', { title:'Setup PiPup?', confirmLabel:'Jalankan Setup', danger:false });
        if (!ok) return;
        try{
          const sr = await api('POST', `/tvs/${ds.tv}/setup-pipup`);
          if (sr.httpReady) alert('✅ Setup berhasil! PiPup aktif di background dan siap menerima notifikasi.');
          else alert('⚠️ Setup dijalankan tapi PiPup belum merespons di port 7979. Pastikan PiPup sudah terinstall di TV, lalu coba lagi dalam beberapa detik.');
        }catch(e){ alert('Setup gagal: ' + e.message); }
        return;
      }
      case 'launch-pipup':
        await api('POST', `/tvs/${ds.tv}/launch-pipup`);
        alert('Mencoba menjalankan PiPup service di background... Layar TV tidak akan terganggu. Cek hasilnya dengan tombol 📡 Cek PiPup setelah 3 detik.');
        return;
      case 'check-pipup': {
        const r = await api('GET', `/tvs/${ds.tv}/pipup-status`);
        alert(r.running ? '✅ PiPup aktif & siap menerima notifikasi (HTTP port 7979 merespons).' : '❌ PiPup tidak merespons di port 7979. Tekan "▶ Launch PiPup" untuk menjalankan service di background (layar TV tidak akan terganggu).');
        return;
      }
      case 'start-paket': openStartPaketModal(ds.tv); return;
      case 'start-bebas': openStartBebasModal(ds.tv); return;
      case 'pause': await api('POST',`/sessions/${ds.session}/pause`); break;
      case 'resume': await api('POST',`/sessions/${ds.session}/resume`); break;
      case 'add-time': openAddTimeModal(ds.session); return;
      case 'reduce-time': openReduceTimeModal(ds.session); return;
      case 'move': openMoveModal(ds.session); return;
      case 'order': openTvOrderModal(ds.tv); return;
      case 'change-payment': openChangePaymentModal(ds.session); return;
      case 'stop': openStopModal(ds.session, ds.tv); return;
    }
    renderDashboard();
  }catch(e){ alert(e.message); }
}

async function openSetupInputModal(tvId){
  const tv = state.tvs.find(t=>t.id==tvId);

  openModal(`
    <h3>📺 Atur Input HDMI — ${h(tv?.name||'TV')}</h3>
    <div class="hdmi-setup-steps">
      <p><strong>Cara paling akurat (disarankan):</strong></p>
      <ol style="margin:6px 0 12px 18px; padding:0; font-size:13px; color:var(--text-muted);">
        <li>Ambil <strong>remote asli TV</strong>, pindah ke HDMI yang ingin disimpan (misal HDMI 1)</li>
        <li>Setelah TV benar-benar menampilkan HDMI tersebut, klik tombol <strong>"🔍 Deteksi Sekarang"</strong> di bawah</li>
        <li>Beri label (contoh: "HDMI 1 - PS5"), lalu Simpan</li>
      </ol>
      <p class="muted" style="font-size:11px; margin:0;">
        ⚠ Catatan: beberapa TV yang menjalankan <strong>Google TV resmi</strong> (termasuk sebagian model Xiaomi terbaru, Chromecast, dan TV bersertifikat Google TV lainnya) <strong>tidak mendukung switch HDMI langsung via ADB</strong> — ini keterbatasan sistem TV itu sendiri, bukan masalah aplikasi. Jika deteksi menunjukkan peringatan "komponen tidak ditemukan", aplikasi tidak akan mencoba switch otomatis untuk mencegah TV nyasar ke halaman Home; gunakan tombol Input pada remote fisik TV sebagai gantinya.
      </p>
    </div>
    <div id="detectResultWrap" class="hidden" style="margin-bottom:10px;">
      <div class="stop-total-summary" style="font-size:11px; word-break:break-all;">
        <strong id="detectResultLabel" style="color:var(--success);">✓ Terdeteksi!</strong>
        <div id="detectResultUri" class="muted" style="margin-top:4px;"></div>
      </div>
    </div>
    <p class="muted" id="inputScanMsg"></p>
    <div class="modal-actions" style="flex-wrap:wrap;">
      <button class="btn btn-secondary" id="detectNowBtn">🔍 Deteksi Sekarang</button>
      <button class="btn btn-ghost btn-sm" id="toggleManualInput">✏ Input Manual</button>
    </div>
    <div id="inputManualWrap" class="hidden" style="margin-top:10px;">
      <p class="muted" style="font-size:11px;">Jika deteksi tidak berhasil, coba template umum berikut lalu sesuaikan nomor HW-nya, atau isi manual jika sudah tahu URI persis dari sumber lain:</p>
      <div class="pkg-options" id="templateOptions" style="margin-bottom:10px;">
        <div class="pkg-option template-opt" data-tpl="tcl"><span>TCL (MediaTek/Droidlogic umum)</span></div>
        <div class="pkg-option template-opt" data-tpl="mediatek"><span>Coocaa / Generic MediaTek</span></div>
      </div>
      <label>Nomor HDMI (contoh: 1, 2, 3)
        <input type="number" id="manualHdmiNumber" min="1" placeholder="1">
      </label>
      <label>Atau URI Lengkap (jika sudah tahu)
        <input type="text" id="manualInputUri" placeholder="content://android.media.tv/passthrough/...">
      </label>
      <label>Label tampilan
        <input type="text" id="manualInputLabel" placeholder="contoh: HDMI 1 (PS5)">
      </label>
    </div>
    <label style="margin-top:10px;">Label untuk input yang terdeteksi
      <input type="text" id="detectedLabel" placeholder="contoh: HDMI 1 (PS5)">
    </label>
    <div class="modal-actions" style="flex-wrap:wrap;">
      <button class="btn btn-ghost" id="cancelInputSetup">Batal</button>
      ${tv?.hdmi_input_id ? `<button class="btn btn-ghost btn-sm" id="clearInputBtn">Hapus Tersimpan</button>` : ''}
      <button class="btn btn-primary" id="saveInputBtn" disabled>Simpan</button>
    </div>
  `);

  let pendingSave = null; // { inputId, label, uri, component }

  document.getElementById('cancelInputSetup').addEventListener('click', closeModal);
  document.getElementById('toggleManualInput').addEventListener('click', ()=>{
    document.getElementById('inputManualWrap').classList.toggle('hidden');
  });

  const saveBtn = document.getElementById('saveInputBtn');
  const msgEl = document.getElementById('inputScanMsg');
  const resultWrap = document.getElementById('detectResultWrap');
  const resultUriEl = document.getElementById('detectResultUri');

  document.getElementById('clearInputBtn')?.addEventListener('click', async ()=>{
    const ok = await confirmModal('Hapus pengaturan input HDMI yang tersimpan untuk TV ini?', { title:'Hapus Input?', confirmLabel:'Hapus' });
    if (!ok) return;
    await api('DELETE', `/tvs/${tvId}/set-input`);
    closeModal(); await loadTvs(); renderDashboard();
  });

  // Tombol Deteksi Sekarang — baca intent live dari TV
  document.getElementById('detectNowBtn').addEventListener('click', async ()=>{
    msgEl.textContent = 'Mendeteksi... pastikan TV sudah menampilkan HDMI yang diinginkan.';
    resultWrap.classList.add('hidden');
    try{
      const data = await api('GET', `/tvs/${tvId}/detect-current-input`);
      if (data.detected){
        pendingSave = { uri: data.uri, component: data.component, inputId: data.uri };
        const safe = !!data.component;
        resultUriEl.innerHTML = `${h(data.uri)}${data.component ? '<br>→ ' + h(data.component) : ''}`;
        document.getElementById('detectResultLabel').innerHTML = safe
          ? '✓ Terdeteksi lengkap — aman untuk switch otomatis'
          : '⚠ Terdeteksi sebagian — switch otomatis TIDAK akan dijalankan';
        document.getElementById('detectResultLabel').style.color = safe ? 'var(--success)' : 'var(--warning)';
        resultWrap.classList.remove('hidden');
        msgEl.innerHTML = data.warning
          ? `<span style="color:var(--warning);">⚠ ${h(data.warning)}</span>`
          : '';
        saveBtn.disabled = false;
      } else {
        msgEl.textContent = data.hint || 'Tidak terdeteksi. Coba pindah HDMI lewat remote TV dulu, lalu deteksi lagi.';
      }
    }catch(e){
      msgEl.textContent = 'Gagal deteksi: ' + e.message;
    }
  });

  // Template cepat untuk manual mode
  document.querySelectorAll('.template-opt').forEach(el=>{
    el.addEventListener('click', ()=>{
      document.querySelectorAll('.template-opt').forEach(o=>o.classList.remove('selected'));
      el.classList.add('selected');
      el.dataset.selectedTpl = el.dataset.tpl;
    });
  });

  document.getElementById('manualHdmiNumber')?.addEventListener('input', updateManualState);
  document.getElementById('manualInputUri')?.addEventListener('input', updateManualState);
  document.querySelectorAll('.template-opt').forEach(el=>el.addEventListener('click', updateManualState));

  function updateManualState(){
    const uriManual = document.getElementById('manualInputUri').value.trim();
    const hdmiNum = document.getElementById('manualHdmiNumber').value.trim();
    const selectedTpl = document.querySelector('.template-opt.selected')?.dataset.tpl;

    if (uriManual){
      pendingSave = { uri: uriManual, component: null, inputId: uriManual };
      saveBtn.disabled = false;
    } else if (hdmiNum && selectedTpl){
      // HW number offset umum: HDMI1 sering = HW5 pada skema mediatek, tapi INI HANYA TEBAKAN AWAL —
      // deteksi live tetap jauh lebih akurat. Kita beri titik awal wajar (HW4+nomor) yang bisa disesuaikan.
      const hwGuess = 4 + parseInt(hdmiNum);
      let uri, component;
      if (selectedTpl === 'tcl'){
        uri = `content://android.media.tv/passthrough/com.tcl.tvinput/.TvPassThroughService/HW${hwGuess}`;
        component = 'com.tcl.tv/.TVActivity';
      } else {
        uri = `content://android.media.tv/passthrough/com.mediatek.tvinput/.hdmi.HDMIInputService/HW${hwGuess}`;
        component = 'org.droidtv.playtv/.PlayTvActivity';
      }
      pendingSave = { uri, component, inputId: uri };
      saveBtn.disabled = false;
      msgEl.innerHTML = `<span style="color:var(--warning);">⚠ Ini tebakan awal (HW${hwGuess}), belum tentu benar. Coba simpan lalu tes switch — jika salah, gunakan Deteksi Sekarang untuk hasil akurat.</span>`;
    } else {
      saveBtn.disabled = true;
    }
  }

  saveBtn.addEventListener('click', async ()=>{
    if (!pendingSave){ alert('Deteksi input dulu, atau isi mode manual.'); return; }
    const label = document.getElementById('detectedLabel').value.trim()
      || document.getElementById('manualInputLabel')?.value?.trim()
      || 'HDMI';
    try{
      await api('POST', `/tvs/${tvId}/set-input`, { ...pendingSave, label });
      closeModal(); await loadTvs(); renderDashboard();

      if (pendingSave.component){
        // Aman untuk ditawarkan tes switch otomatis
        const ok = await confirmModal(`Input "${label}" berhasil disimpan.`, { title:'Tersimpan!', confirmLabel:'Tes Switch Sekarang', cancelLabel:'Nanti Saja', danger:false });
        if (ok){
          try{
            await api('POST', `/tvs/${tvId}/switch-input`);
          }catch(e){ alert('Switch gagal: ' + e.message); }
        }
      } else {
        // Tidak aman — TV mungkin Google TV asli yang tidak mendukung switch via ADB
        alert(`Input "${label}" disimpan sebagai catatan, tapi komponen aplikasi tidak terdeteksi. Tombol Switch di Dashboard tidak akan berfungsi otomatis untuk input ini — gunakan tombol Input pada remote fisik TV. Ini kemungkinan karena TV menjalankan Google TV resmi yang membatasi switch HDMI via ADB.`);
      }
    }catch(e){ alert(e.message); }
  });
}

function openCustomNotifyModal(tvId){
  const tv = state.tvs.find(t=>t.id==tvId);
  openModal(`
    <h3>Kirim Pesan ke ${h(tv ? tv.name : 'TV')}</h3>
    <label>Judul
      <input type="text" id="customNotifyTitle" maxlength="80" value="Pesan dari Kasir">
    </label>
    <label>Isi Pesan
      <textarea id="customNotifyMessage" rows="5" maxlength="500" placeholder="Ketik pesan yang ingin muncul di TV"></textarea>
    </label>
    <p class="muted">Pesan dikirim memakai metode notifikasi aktif: ${(state.settings.notify_method || 'adb').toUpperCase()}.</p>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelCustomNotify">Batal</button>
      <button class="btn btn-primary" id="sendCustomNotify">Kirim</button>
    </div>
  `);
  document.getElementById('cancelCustomNotify').addEventListener('click', closeModal);
  document.getElementById('sendCustomNotify').addEventListener('click', async ()=>{
    const title = document.getElementById('customNotifyTitle').value.trim();
    const message = document.getElementById('customNotifyMessage').value.trim();
    if (!title || !message){ alert('Judul dan isi pesan wajib diisi.'); return; }
    try{
      const result = await api('POST', `/tvs/${tvId}/custom-notify`, { title, message });
      closeModal();
      alert(`Pesan terkirim via ${String(result.method || 'adb').toUpperCase()}.`);
    }catch(e){ alert(e.message); }
  });
}

function openStartPaketModal(tvId){
  if (state.packages.length===0){ alert('Belum ada paket. Tambahkan paket terlebih dahulu.'); return; }

  // Pisahkan paket berdasarkan platform
  const platforms = [...new Set(state.packages.map(p=>p.platform||'ps4'))].sort();
  const defaultPlatform = platforms[0] || 'ps4';

  function pkgListHtml(platform){
    const filtered = state.packages.filter(p=>(p.platform||'ps4')===platform);
    if (filtered.length===0) return `<p class="muted" style="text-align:center; padding:10px;">Belum ada paket untuk ${platform.toUpperCase()}.</p>`;
    return filtered.map(p=>`<div class="pkg-option" data-id="${p.id}" data-platform="${p.platform||'ps4'}">
      <span>${p.name} (${p.duration_minutes} menit)</span><strong>${rupiah(p.price)}</strong>
    </div>`).join('');
  }

  function platformTabsHtml(){
    return platforms.map(pl=>`
      <button class="platform-tab ${pl===defaultPlatform?'active':''}" data-platform="${pl}" type="button">
        ${pl.toUpperCase()}
      </button>`).join('');
  }

  openModal(`
    <h3>Mulai Sewa Paket</h3>
    <div class="platform-tabs">${platformTabsHtml()}</div>
    ${platforms.map(pl=>`
      <div class="pkg-options platform-pkg-list" id="pkgList-${pl}" style="${pl!==defaultPlatform?'display:none':''}">
        ${pkgListHtml(pl)}
      </div>`).join('')}
    <p class="muted">🎁 Promo otomatis aktif: setiap kelipatan ${state.settings.promo_play_minutes||120} menit bermain, dapat tambahan gratis ${state.settings.promo_bonus_minutes||30} menit.</p>
    <label>Status Pembayaran
      <select id="startPaymentStatus">
        <option value="belum_lunas">Belum Dibayar</option>
        <option value="lunas">Sudah Dibayar</option>
      </select>
    </label>
    ${paymentMethodHtml('startPaymentMethod')}
    <label>Catatan Pelanggan (opsional)<input type="text" id="custNote"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelStart">Batal</button>
      <button class="btn btn-primary" id="confirmStart">Mulai Sesi</button>
    </div>
  `);

  let selectedPkg = null;
  // Tab switching
  document.querySelectorAll('.platform-tab').forEach(tab=>{
    tab.addEventListener('click', ()=>{
      document.querySelectorAll('.platform-tab').forEach(t=>t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.platform-pkg-list').forEach(l=>l.style.display='none');
      document.getElementById('pkgList-'+tab.dataset.platform).style.display='';
      selectedPkg = null; // reset pilihan saat ganti tab
    });
  });
  document.querySelectorAll('.pkg-option[data-id]').forEach(el=>{
    el.addEventListener('click', ()=>{
      document.querySelectorAll('.pkg-option[data-id]').forEach(o=>o.classList.remove('selected'));
      el.classList.add('selected'); selectedPkg = el.dataset.id;
    });
  });
  document.getElementById('cancelStart').addEventListener('click', closeModal);
  bindPaymentMethod('startPaymentStatus', 'startPaymentMethod');
  document.getElementById('confirmStart').addEventListener('click', async ()=>{
    if (!selectedPkg){ alert('Pilih paket terlebih dahulu.'); return; }
    try{
      const result = await api('POST','/sessions/start',{
        tv_id:tvId, mode:'paket', package_id:selectedPkg,
        customer_note:document.getElementById('custNote').value,
        payment_status: document.getElementById('startPaymentStatus').value,
        payment_method: getPaymentMethod('startPaymentStatus', 'startPaymentMethod'),
      });
      closeModal();
      if (result.bonus_minutes > 0) alert(`🎁 Pelanggan mendapat promo otomatis gratis ${result.bonus_minutes} menit!`);
      renderDashboard();
    }catch(e){ alert(e.message); }
  });
}

function openStartBebasModal(tvId){
  openModal(`
    <h3>Mulai Main Bebas</h3>
    <p class="muted">Biaya dihitung otomatis per jam (tarif: ${rupiah(state.settings.bebas_rate_per_hour||0)}/jam) saat sesi dihentikan.</p>
    <label>Status Pembayaran
      <select id="startBebasPaymentStatus">
        <option value="belum_lunas">Belum Dibayar</option>
        <option value="lunas">Sudah Dibayar</option>
      </select>
    </label>
    ${paymentMethodHtml('startBebasPaymentMethod')}
    <label>Catatan Pelanggan (opsional)<input type="text" id="bebasCustNote"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelStartBebas">Batal</button>
      <button class="btn btn-primary" id="confirmStartBebas">Mulai Sesi</button>
    </div>
  `);
  document.getElementById('cancelStartBebas').addEventListener('click', closeModal);
  bindPaymentMethod('startBebasPaymentStatus', 'startBebasPaymentMethod');
  document.getElementById('confirmStartBebas').addEventListener('click', async ()=>{
    try{
      await api('POST','/sessions/start',{
        tv_id:tvId, mode:'bebas',
        customer_note:document.getElementById('bebasCustNote').value,
        payment_status: document.getElementById('startBebasPaymentStatus').value,
        payment_method: getPaymentMethod('startBebasPaymentStatus', 'startBebasPaymentMethod'),
      });
      closeModal(); renderDashboard();
    }catch(e){ alert(e.message); }
  });
}

function openAddTimeModal(sessionId){
  const session = state.activeSessions.find(s=>s.id==sessionId);

  // Pisahkan paket berdasarkan platform (PS4/PS5/PS3/Lainnya) — sama seperti modal Mulai Sewa,
  // supaya tidak tercampur saat menambah waktu.
  const platforms = [...new Set(state.packages.map(p=>p.platform||'ps4'))].sort();
  // Jika sesi sudah punya paket awal, prioritaskan tab platform yang sama sebagai default
  const sessionPlatform = session?.package_id
    ? state.packages.find(p=>p.id===session.package_id)?.platform
    : null;
  const defaultPlatform = (sessionPlatform && platforms.includes(sessionPlatform)) ? sessionPlatform : (platforms[0] || 'ps4');

  function pkgListHtml(platform){
    const filtered = state.packages.filter(p=>(p.platform||'ps4')===platform);
    if (filtered.length===0) return `<p class="muted" style="text-align:center; padding:10px;">Belum ada paket untuk ${platform.toUpperCase()}.</p>`;
    return filtered.map(p=>`<div class="pkg-option" data-min="${p.duration_minutes}" data-price="${p.price}" data-pkg="${p.id}"><span>${p.name} (${p.duration_minutes} menit)</span><strong>${rupiah(p.price)}</strong></div>`).join('');
  }

  function platformTabsHtml(){
    return platforms.map(pl=>`
      <button class="platform-tab ${pl===defaultPlatform?'active':''}" data-platform="${pl}" type="button">
        ${pl.toUpperCase()}
      </button>`).join('');
  }

  openModal(`
    <h3>+ Tambah Waktu</h3>
    ${platforms.length>0 ? `<div class="platform-tabs">${platformTabsHtml()}</div>` : ''}
    ${platforms.map(pl=>`
      <div class="pkg-options platform-pkg-list" id="addTimeList-${pl}" style="${pl!==defaultPlatform?'display:none':''}">
        ${pkgListHtml(pl)}
      </div>`).join('')}
    <label>Atau Menit Manual<input type="number" id="manualMinutes" placeholder="contoh: 30"></label>
    <label>Biaya Manual (Rp)<input type="number" id="manualPrice" placeholder="contoh: 5000"></label>
    <label>Status Pembayaran
      <select id="addTimePaymentStatus">
        <option value="belum_lunas">Belum Dibayar</option>
        <option value="lunas">Sudah Dibayar</option>
      </select>
    </label>
    ${paymentMethodHtml('addTimePaymentMethod')}
    <p class="muted">🎁 Promo otomatis aktif: total bermain kelipatan ${state.settings.promo_play_minutes||120} menit otomatis dapat tambahan gratis ${state.settings.promo_bonus_minutes||30} menit.</p>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelAddTime">Batal</button>
      <button class="btn btn-primary" id="confirmAddTime">Tambahkan</button>
    </div>
  `);

  let chosen = null;

  // Tab switching antar platform
  document.querySelectorAll('.platform-tab').forEach(tab=>{
    tab.addEventListener('click', ()=>{
      document.querySelectorAll('.platform-tab').forEach(t=>t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.platform-pkg-list').forEach(l=>l.style.display='none');
      document.getElementById('addTimeList-'+tab.dataset.platform).style.display='';
      chosen = null; // reset pilihan saat ganti tab
      document.querySelectorAll('.pkg-option[data-pkg]').forEach(o=>o.classList.remove('selected'));
    });
  });

  document.querySelectorAll('.pkg-option[data-pkg]').forEach(el=>{
    el.addEventListener('click', ()=>{
      document.querySelectorAll('.pkg-option[data-pkg]').forEach(o=>o.classList.remove('selected'));
      el.classList.add('selected');
      chosen = { minutes: el.dataset.min, price: el.dataset.price, package_id: el.dataset.pkg };
      document.getElementById('manualMinutes').value=''; document.getElementById('manualPrice').value='';
    });
  });
  document.getElementById('cancelAddTime').addEventListener('click', closeModal);
  bindPaymentMethod('addTimePaymentStatus', 'addTimePaymentMethod');
  document.getElementById('confirmAddTime').addEventListener('click', async ()=>{
    const manualM = document.getElementById('manualMinutes').value;
    const manualP = document.getElementById('manualPrice').value;
    const payload = manualM ? { minutes: manualM, price: manualP||0 } : chosen;
    if (!payload || !payload.minutes){ alert('Pilih paket atau masukkan menit manual.'); return; }
    payload.payment_status = document.getElementById('addTimePaymentStatus').value;
    payload.payment_method = getPaymentMethod('addTimePaymentStatus', 'addTimePaymentMethod');
    try{
      const result = await api('POST',`/sessions/${sessionId}/add-time`, payload);
      closeModal();
      if (result.bonus_minutes > 0) alert(`🎁 Pelanggan mendapat promo otomatis gratis ${result.bonus_minutes} menit!`);
      renderDashboard();
    }catch(e){ alert(e.message); }
  });
}

function openReduceTimeModal(sessionId){
  const session = state.activeSessions.find(s=>s.id==sessionId);
  if (!session){ alert('Sesi tidak ditemukan.'); return; }

  const remainingMinutes = session.remaining_seconds != null
    ? Math.max(0, Math.floor(session.remaining_seconds / 60))
    : 0;

  openModal(`
    <h3>− Kurangi Waktu Sewa</h3>
    <p class="muted">Sisa waktu saat ini: <strong>${fmtDuration(Math.max(0, session.remaining_seconds || 0))}</strong></p>
    <div class="pkg-options" id="reduceTimeOptions">
      ${[5,10,15,30,60].map(m=>`
        <div class="pkg-option" data-min="${m}">
          <span>− ${fmtMinutes(m)}</span>
        </div>`).join('')}
    </div>
    <label>Atau Menit Manual
      <input type="number" id="reduceManualMinutes" placeholder="Maks: ${remainingMinutes} menit" min="1" max="${remainingMinutes}">
    </label>
    <label>Alasan (opsional)
      <input type="text" id="reduceReason" placeholder="contoh: koreksi input, promo, dll">
    </label>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelReduce">Batal</button>
      <button class="btn btn-danger" id="confirmReduce">Kurangi Waktu</button>
    </div>
  `);

  let chosen = null;
  document.querySelectorAll('#reduceTimeOptions .pkg-option').forEach(el=>{
    el.addEventListener('click', ()=>{
      document.querySelectorAll('#reduceTimeOptions .pkg-option').forEach(o=>o.classList.remove('selected'));
      el.classList.add('selected');
      chosen = parseInt(el.dataset.min);
      document.getElementById('reduceManualMinutes').value = '';
    });
  });
  document.getElementById('cancelReduce').addEventListener('click', closeModal);
  document.getElementById('confirmReduce').addEventListener('click', async ()=>{
    const manual = parseInt(document.getElementById('reduceManualMinutes').value) || 0;
    const minutes = manual > 0 ? manual : chosen;
    if (!minutes || minutes <= 0){ alert('Pilih atau masukkan jumlah menit yang akan dikurangi.'); return; }
    if (minutes > remainingMinutes){ alert(`Tidak bisa mengurangi lebih dari sisa waktu (${remainingMinutes} menit).`); return; }
    const reason = document.getElementById('reduceReason').value || 'Pengurangan waktu manual';
    try{
      await api('POST', `/sessions/${sessionId}/reduce-time`, { minutes, reason });
      closeModal();
      renderDashboard();
    }catch(e){ alert(e.message); }
  });
}

function openMoveModal(sessionId){
  const session = state.activeSessions.find(s=>s.id==sessionId);
  const targets = state.tvs.filter(t => !state.activeSessions.some(s=>s.tv_id===t.id));
  if (targets.length===0){ alert('Tidak ada TV lain yang kosong.'); return; }
  openModal(`
    <h3>Pindah Billing</h3>
    <div class="pkg-options" id="moveOptions">
      ${targets.map(t=>`<div class="pkg-option" data-id="${t.id}"><span>${t.name}</span><span class="tv-ip">${t.ip}</span></div>`).join('')}
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelMove">Batal</button>
      <button class="btn btn-primary" id="confirmMove">Pindahkan</button>
    </div>
  `);
  let target = null;
  document.querySelectorAll('#moveOptions .pkg-option').forEach(el=>{
    el.addEventListener('click', ()=>{
      document.querySelectorAll('#moveOptions .pkg-option').forEach(o=>o.classList.remove('selected'));
      el.classList.add('selected'); target = el.dataset.id;
    });
  });
  document.getElementById('cancelMove').addEventListener('click', closeModal);
  document.getElementById('confirmMove').addEventListener('click', async ()=>{
    if (!target){ alert('Pilih TV tujuan.'); return; }
    try{
      await api('POST',`/sessions/${sessionId}/move`,{target_tv_id:target});
      closeModal(); renderDashboard();
    }catch(e){ alert(e.message); }
  });
}

// Pesan makanan/minuman langsung dari kartu TV di Dashboard, otomatis terkait ke TV tersebut
function openChangePaymentModal(sessionId){
  const session = state.activeSessions.find(s=>s.id==sessionId);
  const current = session ? session.payment_status || 'belum_lunas' : 'belum_lunas';
  openModal(`
    <h3>💳 Ubah Status Pembayaran</h3>
    <p class="muted">Mengubah status bayar semua transaksi (sewa, tambah waktu, pesanan) yang terkait sesi ini sekaligus.</p>
    <label>Status Pembayaran
      <select id="changePayStatus">
        <option value="lunas" ${current==='lunas'?'selected':''}>Sudah Dibayar (Lunas)</option>
        <option value="belum_lunas" ${current!=='lunas'?'selected':''}>Belum Dibayar</option>
      </select>
    </label>
    <div id="changePayMethodWrap" class="${current==='lunas'?'':'hidden'}">
      <label>Metode Pembayaran
        <select id="changePayMethod">
          <option value="cash">Cash</option>
          <option value="qris">QRIS</option>
        </select>
      </label>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelChangePay">Batal</button>
      <button class="btn btn-primary" id="confirmChangePay">Simpan Perubahan</button>
    </div>
  `);
  document.getElementById('changePayStatus').addEventListener('change', (e)=>{
    document.getElementById('changePayMethodWrap').classList.toggle('hidden', e.target.value !== 'lunas');
  });
  document.getElementById('cancelChangePay').addEventListener('click', closeModal);
  document.getElementById('confirmChangePay').addEventListener('click', async ()=>{
    const payment_status = document.getElementById('changePayStatus').value;
    const payment_method = document.getElementById('changePayMethod')?.value || 'cash';
    try{
      await api('POST', `/sessions/${sessionId}/change-payment`, { payment_status, payment_method });
      closeModal();
      alert(`Status pembayaran berhasil diubah menjadi ${payment_status === 'lunas' ? 'Lunas' : 'Belum Lunas'}.`);
      renderDashboard();
    }catch(e){ alert(e.message); }
  });
}

function openTvOrderModal(tvId){
  const tv = state.tvs.find(t=>t.id==tvId);
  if (state.items.length===0){ alert('Belum ada item makanan/minuman. Tambahkan dulu di menu POS.'); return; }

  // Pisahkan item berdasarkan kategori (Makanan/Minuman/Lain-Lain) — konsisten dengan
  // pengelompokan yang sudah ada di menu POS.
  const categories = POS_CATEGORIES.filter(cat => state.items.some(it => normCategory(it.category) === cat));
  const defaultCategory = categories[0] || 'makanan';

  function itemListHtml(cat){
    const filtered = state.items.filter(it => normCategory(it.category) === cat);
    if (filtered.length===0) return `<p class="muted" style="text-align:center; padding:10px;">Belum ada item ${POS_CATEGORY_LABEL[cat]}.</p>`;
    return filtered.map(it=>`
      <div class="pkg-option" style="cursor:default;" data-item="${it.id}">
        <span>${h(it.name)}<br><small class="muted">${rupiah(it.price)} · stok ${it.stock}</small></span>
        <span style="display:flex; align-items:center; gap:6px;">
          <button class="btn btn-ghost btn-sm" type="button" data-qtyminus="${it.id}">-</button>
          <input type="number" id="qty-${it.id}" value="0" min="0" max="${it.stock}" style="width:50px; text-align:center; padding:6px;">
          <button class="btn btn-ghost btn-sm" type="button" data-qtyplus="${it.id}">+</button>
        </span>
      </div>
    `).join('');
  }

  function categoryTabsHtml(){
    return categories.map(cat=>`
      <button class="platform-tab category-tab ${cat===defaultCategory?'active':''}" data-category="${cat}" type="button" style="--cat-color:${POS_CATEGORY_COLOR[cat]};">
        ${POS_CATEGORY_LABEL[cat]}
      </button>`).join('');
  }

  openModal(`
    <h3>🍔 Pesan untuk ${h(tv.name)}</h3>
    <p class="muted">Pilih item dan jumlah, lalu proses. Stok otomatis berkurang dan tercatat ke riwayat TV ini.</p>
    ${categories.length>1 ? `<div class="platform-tabs">${categoryTabsHtml()}</div>` : ''}
    ${categories.map(cat=>`
      <div class="pkg-options order-category-list" id="orderList-${cat}" style="${cat!==defaultCategory?'display:none':''}">
        ${itemListHtml(cat)}
      </div>`).join('')}
    <label>Status Pembayaran
      <select id="orderPaymentStatus">
        <option value="belum_lunas">Belum Dibayar</option>
        <option value="lunas">Sudah Dibayar</option>
      </select>
    </label>
    ${paymentMethodHtml('orderPaymentMethod')}
    <div id="orderSummaryWrap" class="hidden" style="margin-top:4px;">
      <div class="stop-total-summary" style="font-size:12px;">
        <div style="display:flex;justify-content:space-between;">
          <span>Total Pesanan</span><strong id="orderRunningTotal">Rp0</strong>
        </div>
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelOrder">Batal</button>
      <button class="btn btn-primary" id="confirmOrder">Proses Pesanan</button>
    </div>
  `);

  // Tab switching antar kategori
  document.querySelectorAll('.category-tab').forEach(tab=>{
    tab.addEventListener('click', ()=>{
      document.querySelectorAll('.category-tab').forEach(t=>t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.order-category-list').forEach(l=>l.style.display='none');
      document.getElementById('orderList-'+tab.dataset.category).style.display='';
    });
  });

  function updateRunningTotal(){
    let total = 0;
    state.items.forEach(it=>{
      const input = document.getElementById('qty-'+it.id);
      if (input) total += (parseInt(input.value)||0) * it.price;
    });
    const wrap = document.getElementById('orderSummaryWrap');
    const totalEl = document.getElementById('orderRunningTotal');
    if (total > 0){
      wrap.classList.remove('hidden');
      totalEl.textContent = rupiah(total);
    } else {
      wrap.classList.add('hidden');
    }
    return total;
  }

  document.querySelectorAll('[data-qtyplus]').forEach(b=>b.addEventListener('click', ()=>{
    const input = document.getElementById('qty-'+b.dataset.qtyplus);
    const max = parseInt(input.max)||0;
    input.value = Math.min(max, (parseInt(input.value)||0)+1);
    updateRunningTotal();
  }));
  document.querySelectorAll('[data-qtyminus]').forEach(b=>b.addEventListener('click', ()=>{
    const input = document.getElementById('qty-'+b.dataset.qtyminus);
    input.value = Math.max(0, (parseInt(input.value)||0)-1);
    updateRunningTotal();
  }));
  document.querySelectorAll('[id^="qty-"]').forEach(inp=>inp.addEventListener('input', updateRunningTotal));

  document.getElementById('cancelOrder').addEventListener('click', closeModal);
  bindPaymentMethod('orderPaymentStatus', 'orderPaymentMethod', updateRunningTotal);
  document.getElementById('confirmOrder').addEventListener('click', async ()=>{
    const paymentStatus = document.getElementById('orderPaymentStatus').value;
    const paymentMethod = getPaymentMethod('orderPaymentStatus', 'orderPaymentMethod');
    const toOrder = state.items
      .map(it=>({ item: it, qty: parseInt(document.getElementById('qty-'+it.id)?.value)||0 }))
      .filter(o=>o.qty > 0);
    if (toOrder.length===0){ alert('Pilih minimal 1 item dengan jumlah lebih dari 0.'); return; }
    try{
      let totalAmount = 0;
      for (const o of toOrder){
        const result = await api('POST', `/items/${o.item.id}/sell`, { qty:o.qty, tv_id:tvId, payment_status:paymentStatus, payment_method:paymentMethod });
        totalAmount += result.amount;
      }
      closeModal();
      await loadItems();
      alert(`Pesanan untuk ${tv.name} berhasil diproses. Total: ${rupiah(totalAmount)}`);
    }catch(e){ alert(e.message); }
  });
}

function openStopModal(sessionId, tvId){
  const session = state.activeSessions.find(s=>s.id==sessionId);
  if (!session){ alert('Sesi tidak ditemukan.'); return; }
  const tv = state.tvs.find(t=>t.id===session.tv_id);

  // Hitung total tagihan dari semua komponen sesi
  const sewaAmount = session.mode === 'bebas' ? (session.current_cost || 0) : (session.package_price || 0);
  const orderAmount = session.dashboard_order_total || 0;
  const addTimeAmount = (session.dashboard_add_time || []).reduce((s,r)=>s+(r.amount||0), 0);
  const grandTotal = sewaAmount + orderAmount + addTimeAmount;
  const orders = session.dashboard_orders || [];
  const addTimes = session.dashboard_add_time || [];

  openModal(`
    <h3>✓ Selesaikan Sesi — ${h(tv?.name||'')}</h3>
    <div class="stop-total-summary">
      <div class="stop-total-row">
        <span>Sewa ${session.mode==='bebas'?'Main Bebas':session.package_name||'Paket'}</span>
        <strong>${rupiah(sewaAmount)}</strong>
      </div>
      ${addTimes.filter(t=>(t.amount||0)>0).map(t=>`
        <div class="stop-total-row">
          <span>${h(t.ref_name||'Tambah waktu')}</span>
          <strong>${rupiah(t.amount)}</strong>
        </div>`).join('')}
      ${orders.map(o=>`
        <div class="stop-total-row">
          <span>${h(o.ref_name)} ×${o.qty}</span>
          <strong>${rupiah(o.amount)}</strong>
        </div>`).join('')}
      <div class="stop-total-row stop-total-grand">
        <span>Total Tagihan</span>
        <strong>${rupiah(grandTotal)}</strong>
      </div>
    </div>
    <label>Status Pembayaran
      <select id="stopPaymentStatus">
        <option value="lunas">Lunas</option>
        <option value="belum_lunas">Belum Lunas (Bayar Nanti)</option>
      </select>
    </label>
    ${paymentMethodHtml('stopPaymentMethod', grandTotal)}
    <div class="modal-actions" style="flex-wrap:wrap; gap:8px;">
      <button class="btn btn-ghost" id="cancelStop">Batal</button>
      <button class="btn btn-secondary" id="printOnlyBtn">🖨 Cetak Struk</button>
      <button class="btn btn-danger" id="confirmStop">✓ Selesaikan</button>
    </div>
  `);
  document.getElementById('cancelStop').addEventListener('click', closeModal);
  bindPaymentMethod('stopPaymentStatus', 'stopPaymentMethod', () => grandTotal);

  // Tombol Cetak Struk tanpa menutup/mengakhiri sesi
  document.getElementById('printOnlyBtn').addEventListener('click', ()=>{
    const status = document.getElementById('stopPaymentStatus').value;
    const method = getPaymentMethod('stopPaymentStatus', 'stopPaymentMethod');
    const cashReceived = getCashReceived('stopPaymentMethod');
    buildAndPrintReceipt(session, grandTotal, status, method, cashReceived);
  });

  document.getElementById('confirmStop').addEventListener('click', async ()=>{
    try{
      const status = document.getElementById('stopPaymentStatus').value;
      const method = getPaymentMethod('stopPaymentStatus', 'stopPaymentMethod');
      const cashReceived = getCashReceived('stopPaymentMethod');
      const result = await api('POST',`/sessions/${sessionId}/stop`,{payment_status:status, payment_method:method});
      closeModal();
      await Promise.all([loadTodayStats(), loadActiveSessions()]);
      renderDashboard();
      // Tanya apakah ingin cetak struk setelah selesai (non-blocking, dijalankan setelah repaint)
      await buildAndPrintReceipt(session, grandTotal, status, method, cashReceived, true);
    }catch(e){ alert(e.message); }
  });
}

// Bangun dan tampilkan struk dengan semua detail
async function buildAndPrintReceipt(session, grandTotal, paymentStatus, paymentMethod, cashReceived, askFirst = false){
  if (askFirst){
    const ok = await confirmModal('Cetak struk untuk sesi ini?', { title:'Cetak Struk?', confirmLabel:'Cetak', cancelLabel:'Lewati', danger:false });
    if (!ok) return;
  }

  const tv = state.tvs.find(t=>t.id===session.tv_id);
  const now = new Date().toLocaleString('id-ID');
  const orders = session.dashboard_orders || [];
  const addTimes = session.dashboard_add_time || [];
  const s = state.settings;

  const logoHtml = s.rental_logo
    ? `<img src="${s.rental_logo}" style="max-width:60px;max-height:60px;object-fit:contain;margin-bottom:4px;display:block;margin-left:auto;margin-right:auto;"><br>`
    : '';

  const sewaAmount = session.mode === 'bebas' ? (session.current_cost || 0) : (session.package_price || 0);
  const orderAmount = session.dashboard_order_total || 0;
  const addTimeAmount = addTimes.reduce((s,r)=>s+(r.amount||0), 0);
  const change = cashReceived > 0 ? Math.max(0, cashReceived - grandTotal) : null;

  const itemRows = [
    { label: `Sewa ${session.mode==='bebas'?'Main Bebas':session.package_name||'Paket'}`, amount: sewaAmount },
    ...addTimes.filter(t=>(t.amount||0)>0).map(t=>({ label: t.ref_name||'Tambah waktu', amount: t.amount })),
    ...orders.map(o=>({ label: `${o.ref_name} ×${o.qty}`, amount: o.amount })),
  ];

  const rowHtml = itemRows.map(r=>`
    <div style="display:flex;justify-content:space-between;margin:2px 0;">
      <span>${r.label}</span><span style="font-weight:bold;">${rupiah(r.amount)}</span>
    </div>`).join('');

  // Durasi yang ditampilkan = waktu pemakaian aktual (dihitung ulang real-time), bukan cuma
  // durasi paket dasar — supaya tetap akurat meski ada tambah waktu, pengurangan waktu, promo,
  // atau data sesi yang sempat basi dari refresh terakhir.
  const durationTxt = fmtDuration(computeFreshElapsedSeconds(session));

  const html = `
    <div style="font-family:'Courier New',monospace;font-size:12px;line-height:1.6;max-width:300px;">
      ${logoHtml}
      <div style="text-align:center;margin-bottom:6px;">
        <strong style="font-size:14px;">${s.rental_name||'PS Rental'}</strong>
        ${s.rental_address ? `<br><span>${s.rental_address}</span>` : ''}
        ${s.rental_wa ? `<br><span>${s.rental_wa}</span>` : ''}
      </div>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Waktu Cetak</span><span>${now}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>TV</span><span>${tv?.name||'-'}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Durasi</span><span>${durationTxt}</span></div>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      ${rowHtml}
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:14px;">
        <span>TOTAL</span><span>${rupiah(grandTotal)}</span>
      </div>
      <div style="display:flex;justify-content:space-between;margin-top:4px;">
        <span>Status</span><span style="font-weight:bold;color:${paymentStatus==='lunas'?'#16a34a':'#dc2626'};">${paymentStatus==='lunas'?'LUNAS':'BELUM LUNAS'}</span>
      </div>
      ${paymentStatus==='lunas' ? `<div style="display:flex;justify-content:space-between;"><span>Metode</span><span>${paymentMethodLabel(paymentMethod)}</span></div>` : ''}
      ${cashReceived > 0 ? `
        <div style="display:flex;justify-content:space-between;"><span>Uang Diterima</span><span>${rupiah(cashReceived)}</span></div>
        <div style="display:flex;justify-content:space-between;font-weight:bold;"><span>Kembalian</span><span>${rupiah(change||0)}</span></div>` : ''}
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="text-align:center;">Terima kasih telah bermain!<br>${s.rental_wa||''}</div>
    </div>`;
  printReceipt(html);
}

// Live timer tick (client-side estimation between server refreshes)
// Hitung ulang durasi terpakai secara real-time di client, agar struk yang dicetak
// tidak memakai data elapsed_seconds yang mungkin sudah basi (dari refresh terakhir).
function computeFreshElapsedSeconds(session){
  if (!session?.start_time) return session?.elapsed_seconds || 0;
  const start = new Date(session.start_time.replace(' ','T'));
  const now = session.status === 'paused' && session.paused_at
    ? new Date(session.paused_at.replace(' ','T'))
    : new Date();
  const totalPaused = session.total_paused_seconds || 0;
  const raw = Math.floor((now - start) / 1000);
  return Math.max(0, raw - totalPaused);
}

function tick(){
  document.querySelectorAll('.session-timer[data-session]').forEach(el=>{
    if (el.dataset.paused === '1') return;
    if (el.dataset.mode === 'paket'){
      const end = new Date(el.dataset.end.replace(' ','T'));
      const diff = Math.floor((end - new Date())/1000);
      el.textContent = diff < 0 ? '+'+fmtDuration(Math.abs(diff)) : fmtDuration(diff);
      el.classList.toggle('overtime', diff < 0);
    } else {
      const start = new Date(el.dataset.start.replace(' ','T'));
      const diff = Math.floor((new Date() - start)/1000);
      el.textContent = fmtDuration(diff);
    }
  });
}

async function refreshTvStatuses(){
  for (const tv of state.tvs){
    try{
      const r = await api('GET', `/tvs/${tv.id}/status`);
      const dot = document.querySelector(`[data-status="${tv.id}"]`);
      if (dot){ dot.className = `status-dot ${r.status}`; dot.textContent = r.status==='online'?'Online':'Offline'; }
      tv.status = r.status;
    }catch(e){ /* ignore */ }
  }
}

// ===================== POS ITEMS =====================
const POS_CATEGORIES = ['makanan', 'minuman', 'lain-lain'];
const POS_CATEGORY_LABEL = { makanan:'🍔 Makanan', minuman:'🥤 Minuman', 'lain-lain':'📦 Lain-Lain' };
const POS_CATEGORY_COLOR = { makanan:'#f97316', minuman:'#06b6d4', 'lain-lain':'#8b5cf6' };

function normCategory(cat){
  const c = (cat||'').toLowerCase().trim();
  if (c === 'makanan' || c === 'food') return 'makanan';
  if (c === 'minuman' || c === 'drink' || c === 'minum') return 'minuman';
  return 'lain-lain';
}

function renderItemsPos(){
  const grid = document.getElementById('itemGrid');
  if (state.items.length===0){ grid.innerHTML = `<div class="card muted">Belum ada item. Tambahkan item makanan/minuman.</div>`; return; }

  let html = '';
  for (const cat of POS_CATEGORIES){
    const items = state.items.filter(it => normCategory(it.category) === cat);
    if (items.length === 0) continue;
    html += `<div class="pos-category-section">
      <div class="pos-category-header" style="--cat-color:${POS_CATEGORY_COLOR[cat]}">
        <span>${POS_CATEGORY_LABEL[cat]}</span>
        <span class="pos-cat-count">${items.length} item</span>
      </div>
      <div class="item-grid pos-category-grid">
        ${items.map(it=>`
          <div class="item-card">
            <h4>${it.name}</h4>
            <span class="price">${rupiah(it.price)}</span>
            <span class="stock">Stok: <strong style="color:${it.stock<=5?'var(--danger)':'var(--success)'}">${it.stock}</strong></span>
            <div class="item-card-actions">
              <button class="btn btn-primary btn-sm" data-sell="${it.id}">Jual</button>
              <button class="btn btn-secondary btn-sm" data-edititem="${it.id}">Edit</button>
              <button class="btn btn-danger btn-sm" data-delitem="${it.id}">×</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>`;
  }
  grid.innerHTML = html;
  grid.querySelectorAll('[data-sell]').forEach(b=>b.addEventListener('click', ()=>openSellModal(b.dataset.sell)));
  grid.querySelectorAll('[data-edititem]').forEach(b=>b.addEventListener('click', ()=>openItemModal(b.dataset.edititem)));
  grid.querySelectorAll('[data-delitem]').forEach(b=>b.addEventListener('click', async ()=>{
    const ok = await confirmModal('Item ini akan dihapus permanen dari daftar POS.', { title:'Hapus Item?', confirmLabel:'Hapus' });
    if (!ok) return;
    try{
      await api('DELETE', `/items/${b.dataset.delitem}`);
      await loadItems();
      renderItemsPos();
    }catch(e){
      alert('Gagal menghapus item: ' + e.message);
    }
  }));
}

document.getElementById('addItemBtn').addEventListener('click', ()=>openItemModal());

function openItemModal(id){
  const item = id ? state.items.find(i=>i.id==id) : null;
  const curCat = item ? normCategory(item.category) : 'makanan';
  openModal(`
    <h3>${item?'Edit':'Tambah'} Item</h3>
    <label>Nama Item<input type="text" id="itemName" value="${item?item.name:''}"></label>
    <label>Kategori
      <select id="itemCategory">
        <option value="makanan" ${curCat==='makanan'?'selected':''}>🍔 Makanan</option>
        <option value="minuman" ${curCat==='minuman'?'selected':''}>🥤 Minuman</option>
        <option value="lain-lain" ${curCat==='lain-lain'?'selected':''}>📦 Lain-Lain</option>
      </select>
    </label>
    <label>Harga (Rp)<input type="number" id="itemPrice" value="${item?item.price:''}"></label>
    <label>Stok<input type="number" id="itemStock" value="${item?item.stock:''}"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelItem">Batal</button>
      <button class="btn btn-primary" id="saveItem">Simpan</button>
    </div>
  `);
  document.getElementById('cancelItem').addEventListener('click', closeModal);
  document.getElementById('saveItem').addEventListener('click', async ()=>{
    const payload = {
      name: document.getElementById('itemName').value,
      category: document.getElementById('itemCategory').value,
      price: parseInt(document.getElementById('itemPrice').value)||0,
      stock: parseInt(document.getElementById('itemStock').value)||0,
    };
    try{
      if (item) await api('PUT', `/items/${item.id}`, payload);
      else await api('POST','/items', payload);
      closeModal(); await loadItems(); renderItemsPos();
    }catch(e){ alert(e.message); }
  });
}

function openSellModal(itemId){
  const item = state.items.find(i=>i.id==itemId);
  const activeTvOptions = state.tvs.filter(tv=>state.activeSessions.some(s=>s.tv_id===tv.id));
  openModal(`
    <h3>Jual: ${item.name}</h3>
    <label>Jumlah<input type="number" id="sellQty" value="1" min="1" max="${item.stock}"></label>
    <label>Kaitkan ke TV (opsional)
      <select id="sellTv">
        <option value="">Tidak terkait TV</option>
        ${activeTvOptions.map(tv=>`<option value="${tv.id}">${tv.name}</option>`).join('')}
      </select>
    </label>
    <label>Status Bayar
      <select id="sellPayment"><option value="lunas">Lunas</option><option value="belum_lunas">Belum Lunas</option></select>
    </label>
    ${paymentMethodHtml('sellPaymentMethod')}
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelSell">Batal</button>
      <button class="btn btn-primary" id="confirmSell">Proses Jual</button>
    </div>
  `);
  document.getElementById('cancelSell').addEventListener('click', closeModal);
  bindPaymentMethod('sellPayment', 'sellPaymentMethod');
  document.getElementById('confirmSell').addEventListener('click', async ()=>{
    try{
      const qty = parseInt(document.getElementById('sellQty').value)||1;
      const tv_id = document.getElementById('sellTv').value || null;
      const payment_status = document.getElementById('sellPayment').value;
      const payment_method = getPaymentMethod('sellPayment', 'sellPaymentMethod');
      const result = await api('POST', `/items/${item.id}/sell`, {qty, tv_id, payment_status, payment_method});
      closeModal();
      printReceiptForItemSale(item, qty, result.amount, payment_status, payment_method);
      await loadItems(); renderItemsPos();
    }catch(e){ alert(e.message); }
  });
}

// ===================== PACKAGES (protected) =====================
function renderPackages(){
  const grid = document.getElementById('packageGrid');
  if (state.packages.length===0){ grid.innerHTML = `<div class="card muted">Belum ada paket.</div>`; return; }

  // Kelompokkan per platform
  const platforms = [...new Set(state.packages.map(p=>p.platform||'ps4'))].sort();
  let html = '';
  for (const pl of platforms){
    const pkgs = state.packages.filter(p=>(p.platform||'ps4')===pl);
    html += `<div class="platform-section"><h3 class="platform-section-title">${pl.toUpperCase()}</h3><div class="item-grid platform-pkg-grid">`;
    html += pkgs.map(p=>`
      <div class="item-card">
        <div class="platform-badge platform-badge-${pl}">${pl.toUpperCase()}</div>
        <h4>${p.name}</h4>
        <span class="price">${rupiah(p.price)}</span>
        <span class="stock">${p.duration_minutes} menit</span>
        <div class="item-card-actions">
          <button class="btn btn-secondary btn-sm" data-editpkg="${p.id}">Edit</button>
          <button class="btn btn-danger btn-sm" data-delpkg="${p.id}">Hapus</button>
        </div>
      </div>
    `).join('');
    html += `</div></div>`;
  }
  grid.innerHTML = html;
  grid.querySelectorAll('[data-editpkg]').forEach(b=>b.addEventListener('click', ()=>withProtect(()=>openPackageModal(b.dataset.editpkg))));
  grid.querySelectorAll('[data-delpkg]').forEach(b=>b.addEventListener('click', ()=>withProtect(async ()=>{
    const ok = await confirmModal('Paket ini akan dihapus permanen. Riwayat transaksi lama yang memakai paket ini tidak akan terpengaruh.', { title:'Hapus Paket?', confirmLabel:'Hapus' });
    if (!ok) return;
    try{
      await api('DELETE', `/packages/${b.dataset.delpkg}`);
      await loadPackages();
      renderPackages();
    }catch(e){
      alert('Gagal menghapus paket: ' + e.message);
    }
  })));
}
document.getElementById('addPackageBtn').addEventListener('click', ()=>withProtect(()=>openPackageModal()));

function openPackageModal(id){
  const pkg = id ? state.packages.find(p=>p.id==id) : null;
  const currentPlatform = pkg?.platform || 'ps4';
  openModal(`
    <h3>${pkg?'Edit':'Tambah'} Paket</h3>
    <label>Platform
      <select id="pkgPlatform">
        <option value="ps4" ${currentPlatform==='ps4'?'selected':''}>PS4</option>
        <option value="ps5" ${currentPlatform==='ps5'?'selected':''}>PS5</option>
        <option value="ps3" ${currentPlatform==='ps3'?'selected':''}>PS3</option>
        <option value="lainnya" ${currentPlatform==='lainnya'?'selected':''}>Lainnya</option>
      </select>
    </label>
    <label>Nama Paket<input type="text" id="pkgName" value="${pkg?pkg.name:''}"></label>
    <label>Durasi (menit)<input type="number" id="pkgDuration" value="${pkg?pkg.duration_minutes:''}"></label>
    <label>Harga (Rp)<input type="number" id="pkgPrice" value="${pkg?pkg.price:''}"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelPkg">Batal</button>
      <button class="btn btn-primary" id="savePkg">Simpan</button>
    </div>
  `);
  document.getElementById('cancelPkg').addEventListener('click', closeModal);
  document.getElementById('savePkg').addEventListener('click', async ()=>{
    const payload = {
      name: document.getElementById('pkgName').value,
      duration_minutes: parseInt(document.getElementById('pkgDuration').value)||0,
      price: parseInt(document.getElementById('pkgPrice').value)||0,
      platform: document.getElementById('pkgPlatform').value,
    };
    try{
      if (pkg) await api('PUT', `/packages/${pkg.id}`, payload);
      else await api('POST','/packages', payload);
      closeModal(); await loadPackages(); renderPackages();
    }catch(e){ alert(e.message); }
  });
}

// ===================== TV MANAGE =====================
function renderTvManage(){
  const grid = document.getElementById('tvManageGrid');
  if (state.tvs.length===0){ grid.innerHTML = `<div class="card muted">Belum ada TV.</div>`; return; }
  grid.innerHTML = state.tvs.map(tv=>`
    <div class="item-card">
      <h4>${tv.name}</h4>
      <span class="stock tv-ip">${tv.ip}</span>
      <div class="item-card-actions">
        <button class="btn btn-secondary btn-sm" data-edittv="${tv.id}">Edit</button>
        <button class="btn btn-danger btn-sm" data-deltv="${tv.id}">Hapus</button>
      </div>
    </div>
  `).join('');
  grid.querySelectorAll('[data-edittv]').forEach(b=>b.addEventListener('click', ()=>openTvModal(b.dataset.edittv)));
  grid.querySelectorAll('[data-deltv]').forEach(b=>b.addEventListener('click', async ()=>{
    const ok = await confirmModal('TV ini beserta pengaturan HDMI-nya akan dihapus. Pastikan tidak ada sesi aktif di TV ini.', { title:'Hapus TV?', confirmLabel:'Hapus' });
    if (!ok) return;
    try{ await api('DELETE', `/tvs/${b.dataset.deltv}`); await loadTvs(); renderTvManage(); renderDashboard(); }
    catch(e){ alert('Gagal menghapus TV: ' + e.message); }
  }));
}
document.getElementById('addTvBtn').addEventListener('click', ()=>openTvModal());

function openTvModal(id){
  const tv = id ? state.tvs.find(t=>t.id==id) : null;
  openModal(`
    <h3>${tv?'Edit':'Tambah'} TV</h3>
    <label>Nama TV<input type="text" id="tvName" value="${tv?tv.name:''}" placeholder="contoh: TV 1"></label>
    <label>Alamat IP<input type="text" id="tvIp" value="${tv?tv.ip:''}" placeholder="contoh: 192.168.1.10:5555"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="cancelTv">Batal</button>
      <button class="btn btn-primary" id="saveTv">Simpan</button>
    </div>
  `);
  document.getElementById('cancelTv').addEventListener('click', closeModal);
  document.getElementById('saveTv').addEventListener('click', async ()=>{
    const payload = { name: document.getElementById('tvName').value, ip: document.getElementById('tvIp').value };
    try{
      if (tv) await api('PUT', `/tvs/${tv.id}`, payload);
      else await api('POST','/tvs', payload);
      closeModal(); await loadTvs(); renderTvManage(); renderDashboard();
    }catch(e){ alert(e.message); }
  });
}

// ===================== HISTORY =====================
function gatherFilters(){
  return {
    tv_name: document.getElementById('fTvName').value,
    tv_ip: document.getElementById('fTvIp').value,
    ref_name: document.getElementById('fRefName').value,
    trx_type: document.getElementById('fTrxType').value,
    payment_status: document.getElementById('fPaymentStatus').value,
    date_from: document.getElementById('fDateFrom').value,
    date_to: document.getElementById('fDateTo').value,
  };
}
async function loadHistory(){
  const filters = gatherFilters();
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(filters).filter(([,v])=>v))).toString();
  const data = await api('GET', `/history?${qs}`);
  state.historyRows = data.rows;
  document.getElementById('sumLunas').textContent = rupiah(data.summary.total_lunas);
  document.getElementById('sumBelum').textContent = rupiah(data.summary.total_belum_lunas);
  document.getElementById('sumTotal').textContent = rupiah(data.summary.total);
  renderHistoryTable();
}
function renderHistoryTable(){
  const tbody = document.getElementById('historyTbody');
  if (state.historyRows.length===0){ tbody.innerHTML = `<tr><td colspan="12" class="muted">Tidak ada data.</td></tr>`; return; }
  tbody.innerHTML = state.historyRows.map(r=>`
    <tr data-hist-id="${r.id}">
      <td><input type="checkbox" class="rowCheck" value="${r.id}"></td>
      <td>${r.trx_time}</td>
      <td>${r.tv_name||'-'}</td>
      <td>${r.tv_ip||'-'}</td>
      <td>${r.trx_type}</td>
      <td>${r.ref_name||'-'}</td>
      <td>${r.qty}</td>
      <td>${rupiah(r.amount)}</td>
      <td>
        <button class="badge-toggle ${r.payment_status}" data-togglepay="${r.id}" data-cur="${r.payment_status}" title="Klik untuk ubah status">
          ${r.payment_status==='lunas'?'✓ Lunas':'⏳ Belum Lunas'}
        </button>
      </td>
      <td>${paymentMethodLabel(r.payment_method)}</td>
      <td>${r.note||''}</td>
      <td><button class="btn btn-danger btn-sm" data-delhist="${r.id}">×</button></td>
    </tr>
  `).join('');
  // Toggle status bayar inline dengan satu klik
  tbody.querySelectorAll('[data-togglepay]').forEach(btn=>btn.addEventListener('click', async ()=>{
    const id = btn.dataset.togglepay;
    const cur = btn.dataset.cur;
    const next = cur === 'lunas' ? 'belum_lunas' : 'lunas';
    let method = 'cash';
    if (next === 'lunas'){
      // Tanya metode pembayaran saat mengubah ke lunas
      const m = await openPayMethodPrompt();
      if (m === null) return; // batal
      method = m;
    }
    await api('POST', `/history/${id}/toggle-payment`, { payment_status: next, payment_method: method });
    // Update baris tanpa reload penuh
    const row = state.historyRows.find(r=>r.id==id);
    if (row){ row.payment_status = next; row.payment_method = method === 'cash' ? 'cash' : 'qris'; }
    btn.className = `badge-toggle ${next}`;
    btn.textContent = next === 'lunas' ? '✓ Lunas' : '⏳ Belum Lunas';
    btn.dataset.cur = next;
    // Update summary
    const lunas = state.historyRows.filter(r=>r.payment_status==='lunas').reduce((s,r)=>s+r.amount,0);
    const belum = state.historyRows.filter(r=>r.payment_status==='belum_lunas').reduce((s,r)=>s+r.amount,0);
    document.getElementById('sumLunas').textContent = rupiah(lunas);
    document.getElementById('sumBelum').textContent = rupiah(belum);
    document.getElementById('sumTotal').textContent = rupiah(lunas+belum);
  }));
  tbody.querySelectorAll('[data-delhist]').forEach(b=>b.addEventListener('click', ()=>withProtect(async ()=>{
    await api('DELETE', `/history/${b.dataset.delhist}`); loadHistory();
  })));
}

// Prompt pilih metode bayar saat toggle ke Lunas
function openPayMethodPrompt(){
  return new Promise(resolve=>{
    openModal(`
      <h3>Metode Pembayaran</h3>
      <div class="pkg-options" style="gap:8px;">
        <div class="pkg-option" id="pmCash" style="cursor:pointer;"><span>💵 Cash</span></div>
        <div class="pkg-option" id="pmQris" style="cursor:pointer;"><span>📱 QRIS</span></div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="pmCancel">Batal</button>
      </div>
    `);
    document.getElementById('pmCash').addEventListener('click', ()=>{ closeModal(); resolve('cash'); });
    document.getElementById('pmQris').addEventListener('click', ()=>{ closeModal(); resolve('qris'); });
    document.getElementById('pmCancel').addEventListener('click', ()=>{ closeModal(); resolve(null); });
  });
}
document.getElementById('applyFilterBtn').addEventListener('click', loadHistory);
document.getElementById('resetFilterBtn').addEventListener('click', ()=>{
  ['fTvName','fTvIp','fRefName','fDateFrom','fDateTo'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('fTrxType').value=''; document.getElementById('fPaymentStatus').value='';
  loadHistory();
});
document.getElementById('selectAllRows').addEventListener('change', (e)=>{
  document.querySelectorAll('.rowCheck').forEach(c=>c.checked = e.target.checked);
});
document.getElementById('bulkDeleteBtn').addEventListener('click', ()=>{
  const ids = [...document.querySelectorAll('.rowCheck:checked')].map(c=>parseInt(c.value));
  if (ids.length===0){ alert('Pilih data yang ingin dihapus.'); return; }
  withProtect(async ()=>{
    await api('POST','/history/bulk-delete',{ids});
    loadHistory();
  });
});
document.getElementById('exportBtn').addEventListener('click', ()=>{
  const filters = gatherFilters();
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(filters).filter(([,v])=>v))).toString();
  window.open(`/api/history/export?${qs}`, '_blank');
});
document.getElementById('importFile').addEventListener('change', async (e)=>{
  const file = e.target.files[0];
  if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  try{
    const res = await fetch('/api/history/import', { method:'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    alert(`Berhasil mengimpor ${data.imported} baris data.`);
    loadHistory();
  }catch(err){ alert(err.message); }
  e.target.value='';
});

// ===================== SETTINGS =====================
function fillSettingsForm(){
  document.getElementById('setRentalName').value = state.settings.rental_name||'';
  document.getElementById('setRentalAddress').value = state.settings.rental_address||'';
  document.getElementById('setRentalWa').value = state.settings.rental_wa||'';

  // Preview logo
  const previewWrap = document.getElementById('logoPreview');
  const previewImg = document.getElementById('logoPreviewImg');
  const logoUrl = state.settings.rental_logo;
  if (logoUrl && previewWrap && previewImg){
    previewImg.src = logoUrl;
    previewWrap.classList.remove('hidden');
  } else if (previewWrap){
    previewWrap.classList.add('hidden');
  }

  document.getElementById('setBebasRate').value = state.settings.bebas_rate_per_hour||0;
  document.getElementById('setTheme').value = state.settings.theme||'system';
  document.getElementById('setAccentColor').value = state.settings.accent_color||'#6366f1';
  document.getElementById('setPromoEnabled').value = state.settings.promo_enabled||'true';
  document.getElementById('setPromoPlayMinutes').value = state.settings.promo_play_minutes||120;
  document.getElementById('setPromoBonusMinutes').value = state.settings.promo_bonus_minutes||30;
  document.getElementById('setNotifyEnabled').value = state.settings.notify_enabled||'true';
  document.getElementById('setNotifyMethod').value = state.settings.notify_method||'adb';
  document.getElementById('setNotifyAudioEnabled').value = state.settings.notify_audio_enabled||'true';
  document.getElementById('setNotifyMinutes').value = state.settings.notify_minutes||5;
  document.getElementById('setNotifyMessage').value = state.settings.notify_message||'';
  document.getElementById('setPipupDuration').value = state.settings.pipup_duration_seconds||12;
  document.getElementById('setPipupAutoLaunch').value = state.settings.pipup_auto_launch||'true';
  document.getElementById('setPipupPosition').value = state.settings.pipup_position||0;
  document.getElementById('setPipupBackground').value = state.settings.pipup_background_color||'#111827';
  document.getElementById('setPipupTitleColor').value = state.settings.pipup_title_color||'#ffffff';
  document.getElementById('setPipupMessageColor').value = state.settings.pipup_message_color||'#ffffff';
  document.getElementById('setWelcomeEnabled').value = state.settings.welcome_enabled||'false';
  document.getElementById('setWelcomeMediaType').value = state.settings.welcome_media_type||'video';
  document.getElementById('setWelcomeMediaUrl').value = state.settings.welcome_media_url||'';
  document.getElementById('setWelcomeMediaWidth').value = state.settings.welcome_media_width||600;
  document.getElementById('setWelcomeDuration').value = state.settings.welcome_duration_seconds||10;
  document.getElementById('setWelcomeTitle').value = state.settings.welcome_title||'Selamat Datang!';
  document.getElementById('setWelcomeMessage').value = state.settings.welcome_message||'Selamat bermain di {rental_name}!';
  const wPreviewWrap = document.getElementById('welcomeMediaPreviewWrap');
  const wCurrentUrl = document.getElementById('welcomeMediaCurrentUrl');
  if (state.settings.welcome_media_url){
    wPreviewWrap.classList.remove('hidden');
    wCurrentUrl.textContent = state.settings.welcome_media_url;
  } else {
    wPreviewWrap.classList.add('hidden');
  }
  document.getElementById('setAutosleepEnabled').value = state.settings.autosleep_enabled||'true';
  document.getElementById('setAutosleepGrace').value = state.settings.autosleep_grace_minutes||0;
  if (state.settings.web_token){
    const box = document.getElementById('webTokenLink');
    box.style.display='block';
    box.textContent = `${window.location.origin}/api/web/summary?token=${state.settings.web_token}`;
  }
}

// Preview logo sebelum upload
document.getElementById('setRentalLogo').addEventListener('change', (e)=>{
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024){ alert('File terlalu besar, maksimal 2MB.'); e.target.value=''; return; }
  const status = document.getElementById('logoUploadStatus');
  const previewWrap = document.getElementById('logoPreview');
  const previewImg = document.getElementById('logoPreviewImg');
  const reader = new FileReader();
  reader.onload = async (ev) => {
    // Tampilkan preview sementara
    if (previewImg){ previewImg.src = ev.target.result; }
    if (previewWrap){ previewWrap.classList.remove('hidden'); }
    if (status){ status.textContent = 'Mengupload logo...'; }
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const res = await fetch('/api/settings/logo', { method:'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload gagal');
      await loadSettings();
      fillSettingsForm();
      if (status){ status.textContent = '✅ Logo berhasil disimpan (permanen).'; }
      e.target.value = '';
    } catch(err) {
      if (status){ status.textContent = `❌ ${err.message}`; }
    }
  };
  reader.readAsDataURL(file);
});

document.getElementById('saveRentalInfo').addEventListener('click', async ()=>{
  await api('POST','/settings',{
    rental_name: document.getElementById('setRentalName').value,
    rental_address: document.getElementById('setRentalAddress').value,
    rental_wa: document.getElementById('setRentalWa').value,
  });
  await loadSettings(); applyTheme();
  fillSettingsForm();
  alert('Informasi rental tersimpan.');
});

document.getElementById('deleteLogoBtn')?.addEventListener('click', async ()=>{
  const ok = await confirmModal('Logo rental akan dihapus.', { title:'Hapus Logo?', confirmLabel:'Hapus' });
  if (!ok) return;
  await fetch('/api/settings/logo', { method: 'DELETE' });
  await loadSettings(); fillSettingsForm();
  const status = document.getElementById('logoUploadStatus');
  if (status) status.textContent = 'Logo dihapus.';
});
document.getElementById('saveBebasRate').addEventListener('click', async ()=>{
  await api('POST','/settings',{ bebas_rate_per_hour: document.getElementById('setBebasRate').value });
  await loadSettings(); alert('Tarif main bebas tersimpan.');
});
document.getElementById('saveAppearance').addEventListener('click', async ()=>{
  await api('POST','/settings',{
    theme: document.getElementById('setTheme').value,
    accent_color: document.getElementById('setAccentColor').value,
  });
  await loadSettings(); applyTheme(); alert('Tampilan diperbarui.');
});
document.getElementById('savePromoSettings').addEventListener('click', async ()=>{
  await api('POST','/settings',{
    promo_enabled: document.getElementById('setPromoEnabled').value,
    promo_play_minutes: document.getElementById('setPromoPlayMinutes').value,
    promo_bonus_minutes: document.getElementById('setPromoBonusMinutes').value,
  });
  await loadSettings(); alert('Pengaturan promo tersimpan.');
});
document.getElementById('saveAutosleepSettings').addEventListener('click', async ()=>{
  await api('POST','/settings',{
    autosleep_enabled: document.getElementById('setAutosleepEnabled').value,
    autosleep_grace_minutes: document.getElementById('setAutosleepGrace').value,
  });
  await loadSettings(); alert('Pengaturan auto-sleep tersimpan.');
});
document.getElementById('saveNotifySettings').addEventListener('click', async ()=>{
  await api('POST','/settings',{
    notify_enabled: document.getElementById('setNotifyEnabled').value,
    notify_method: document.getElementById('setNotifyMethod').value,
    notify_audio_enabled: document.getElementById('setNotifyAudioEnabled').value,
    notify_minutes: document.getElementById('setNotifyMinutes').value,
    notify_message: document.getElementById('setNotifyMessage').value,
    pipup_duration_seconds: document.getElementById('setPipupDuration').value,
    pipup_auto_launch: document.getElementById('setPipupAutoLaunch').value,
    pipup_position: document.getElementById('setPipupPosition').value,
    pipup_background_color: document.getElementById('setPipupBackground').value,
    pipup_title_color: document.getElementById('setPipupTitleColor').value,
    pipup_message_color: document.getElementById('setPipupMessageColor').value,
  });
  await loadSettings(); alert('Pengaturan peringatan tersimpan.');
});
// Upload video/gambar welcome langsung ke server billing ini (tersimpan permanen di data/uploads/)
document.getElementById('welcomeMediaFile').addEventListener('change', async (e)=>{
  const file = e.target.files[0];
  if (!file) return;
  const status = document.getElementById('welcomeUploadStatus');
  if (file.size > 100 * 1024 * 1024){ alert('File terlalu besar, maksimal 100MB.'); e.target.value=''; return; }
  status.textContent = 'Mengupload... (bisa beberapa saat untuk file video)';
  try{
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/settings/welcome-media', { method:'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload gagal');
    await loadSettings();
    fillSettingsForm();
    status.textContent = `✅ Berhasil diupload. TV akan mengambil dari: ${data.url}`;
    e.target.value = '';
  }catch(err){
    status.textContent = `❌ ${err.message}`;
  }
});
document.getElementById('deleteWelcomeMediaBtn')?.addEventListener('click', async ()=>{
  const ok = await confirmModal('Hapus file welcome yang tersimpan?', { title:'Hapus File?', confirmLabel:'Hapus' });
  if (!ok) return;
  await fetch('/api/settings/welcome-media', { method:'DELETE' });
  await loadSettings(); fillSettingsForm();
  document.getElementById('welcomeUploadStatus').textContent = 'File dihapus.';
});

// Tampilkan info IP lokal server — supaya admin paham TV mengambil file dari alamat ini
async function loadNetworkInfo(){
  try{
    const info = await api('GET', '/settings/network-info');
    const box = document.getElementById('networkInfoBox');
    if (box) box.innerHTML = `📡 Alamat server ini di jaringan lokal: <strong>${info.local_ip}:${info.port}</strong><br><span class="muted">Pastikan TV berada di WiFi/LAN yang sama agar bisa mengambil file welcome yang diupload.</span>`;
  }catch(e){ /* abaikan jika gagal, tidak kritikal */ }
}

document.getElementById('saveWelcomeSettings').addEventListener('click', async ()=>{
  await api('POST','/settings',{
    welcome_enabled: document.getElementById('setWelcomeEnabled').value,
    welcome_media_type: document.getElementById('setWelcomeMediaType').value,
    welcome_media_url: document.getElementById('setWelcomeMediaUrl').value,
    welcome_media_width: document.getElementById('setWelcomeMediaWidth').value,
    welcome_duration_seconds: document.getElementById('setWelcomeDuration').value,
    welcome_title: document.getElementById('setWelcomeTitle').value,
    welcome_message: document.getElementById('setWelcomeMessage').value,
  });
  await loadSettings(); alert('Pengaturan Welcome Screen tersimpan.');
});
document.getElementById('testWelcomeBtn').addEventListener('click', async ()=>{
  if (state.tvs.length===0){ alert('Belum ada TV terdaftar.'); return; }
  if (document.getElementById('setNotifyMethod').value !== 'pipup'){
    alert('Welcome Screen hanya berfungsi jika Metode Notifikasi diset ke PiPup. Simpan dulu pengaturan tersebut di atas.');
    return;
  }
  const mediaUrl = document.getElementById('setWelcomeMediaUrl').value;
  if (!mediaUrl){ alert('Isi URL Media dulu sebelum tes.'); return; }
  try{
    await api('POST', `/tvs/${state.tvs[0].id}/test-welcome`, {
      media_type: document.getElementById('setWelcomeMediaType').value,
      media_url: mediaUrl,
      media_width: document.getElementById('setWelcomeMediaWidth').value,
      duration_seconds: document.getElementById('setWelcomeDuration').value,
      title: document.getElementById('setWelcomeTitle').value,
      message: document.getElementById('setWelcomeMessage').value,
    });
    alert(`Tes welcome terkirim ke ${state.tvs[0].name}. Cek layarnya sekarang.`);
  }catch(e){ alert('Gagal tes: ' + e.message); }
});
document.getElementById('changePasswordBtn').addEventListener('click', async ()=>{
  try{
    await api('POST','/auth/change-password',{
      oldPassword: document.getElementById('oldPassword').value,
      newPassword: document.getElementById('newPassword').value,
    });
    alert('Password login berhasil diubah.');
    document.getElementById('oldPassword').value=''; document.getElementById('newPassword').value='';
  }catch(e){ alert(e.message); }
});
document.getElementById('saveProtectPassword').addEventListener('click', ()=>{
  withProtect(async ()=>{
    await api('POST','/settings',{ protect_password: document.getElementById('setProtectPassword').value });
    alert('Password proteksi diperbarui.');
    document.getElementById('setProtectPassword').value='';
  });
});
document.getElementById('generateTokenBtn').addEventListener('click', async ()=>{
  const r = await api('POST','/settings/generate-token');
  await loadSettings(); fillSettingsForm();
});

// ===================== RECEIPT PRINTING =====================
function printReceiptForItemSale(item, qty, amount, paymentStatus, paymentMethod){
  const now = new Date().toLocaleString('id-ID');
  const s = state.settings;
  const change = null;
  const html = `
    <div style="font-family:'Courier New',monospace;font-size:12px;line-height:1.6;max-width:300px;">
      <div style="text-align:center;margin-bottom:6px;">
        <strong style="font-size:14px;">${s.rental_name||'PS Rental'}</strong>
        ${s.rental_address?`<br><span>${s.rental_address}</span>`:''}
        ${s.rental_wa?`<br><span>${s.rental_wa}</span>`:''}
      </div>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="display:flex;justify-content:space-between;"><span>Waktu</span><span>${now}</span></div>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="display:flex;justify-content:space-between;">
        <span>${item.name} ×${qty}</span><span style="font-weight:bold;">${rupiah(item.price)} × ${qty}</span>
      </div>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:14px;">
        <span>TOTAL</span><span>${rupiah(amount)}</span>
      </div>
      <div style="display:flex;justify-content:space-between;">
        <span>Status</span><span style="font-weight:bold;">${paymentStatus==='lunas'?'LUNAS':'BELUM LUNAS'}</span>
      </div>
      ${paymentStatus==='lunas'?`<div style="display:flex;justify-content:space-between;"><span>Metode</span><span>${paymentMethodLabel(paymentMethod)}</span></div>`:''}
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="text-align:center;">Terima kasih!</div>
    </div>`;
  printReceipt(html);
}

// printReceipt: buka window baru khusus struk agar tidak campur dengan layout app
function printReceipt(html){
  const win = window.open('', '_blank', 'width=400,height=600,menubar=no,toolbar=no,location=no');
  if (!win){ alert('Popup diblokir browser. Izinkan popup untuk mencetak struk.'); return; }
  win.document.write(`<!DOCTYPE html><html><head>
    <meta charset="UTF-8">
    <title>Struk</title>
    <style>
      @page { margin:5mm; size: 80mm auto; }
      body { margin:0; padding:8px; font-family:'Courier New',monospace; font-size:12px; }
      @media print { button { display:none; } }
    </style>
  </head><body>
    ${html}
    <div style="text-align:center;margin-top:12px;">
      <button onclick="window.print()" style="padding:8px 20px;font-size:14px;cursor:pointer;background:#6366f1;color:#fff;border:none;border-radius:6px;margin-right:8px;">
        🖨 Cetak
      </button>
      <button onclick="window.close()" style="padding:8px 16px;font-size:14px;cursor:pointer;background:#eee;border:1px solid #ccc;border-radius:6px;">
        Tutup
      </button>
    </div>
  </body></html>`);
  win.document.close();
  win.focus();
}

// ===================== BOOT =====================
checkAuthStatus();
