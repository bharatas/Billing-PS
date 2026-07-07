const db = require('../db');
const adb = require('./adb');
const tvNotify = require('./tvNotify');
const { remainingSeconds } = require('./sessionCalc');

// Lacak status online TV sebelumnya agar bisa deteksi perubahan offline→online
const tvOnlineState = new Map(); // tvId → true/false

async function checkAndNotify() {
  const enabled = db.getSetting('notify_enabled');
  if (enabled !== 'true') return;

  const thresholdMinutes = parseInt(db.getSetting('notify_minutes')) || 5;
  const template = db.getSetting('notify_message') || 'Waktu sewa Anda tersisa {minutes} menit lagi.';
  const audioEnabled = db.getSetting('notify_audio_enabled') === 'true';

  const sessions = db.prepare(`
    SELECT s.*, t.ip as tv_ip, t.name as tv_name
    FROM sessions s
    JOIN tvs t ON t.id = s.tv_id
    WHERE s.mode = 'paket' AND s.status = 'running' AND s.notified_warning = 0
  `).all();

  for (const session of sessions) {
    const remaining = remainingSeconds(session);
    if (remaining === null) continue;
    if (remaining <= thresholdMinutes * 60 && remaining > 0) {
      const message = template.replace('{minutes}', thresholdMinutes);
      try {
        await tvNotify.notify(session.tv_ip, 'Peringatan Waktu Bermain', message);
        console.log(`[notify] Peringatan visual terkirim ke ${session.tv_name} (${session.tv_ip}) via ${tvNotify.getMethod().toUpperCase()}`);
      } catch (e) {
        console.log(`[notify] Gagal mengirim notifikasi visual ke ${session.tv_name}: ${e.message}`);
      }
      if (audioEnabled) {
        try {
          await adb.beepAlert(session.tv_ip);
          console.log(`[notify] Alarm bunyi terkirim ke ${session.tv_name} (${session.tv_ip})`);
        } catch (e) {
          console.log(`[notify] Gagal mengirim alarm bunyi ke ${session.tv_name}: ${e.message}`);
        }
      }
      db.prepare('UPDATE sessions SET notified_warning = 1 WHERE id = ?').run(session.id);
    }
  }
}

async function checkAndAutoSleep() {
  const enabled = db.getSetting('autosleep_enabled');
  if (enabled !== 'true') return;

  const graceMinutes = parseInt(db.getSetting('autosleep_grace_minutes')) || 0;

  const sessions = db.prepare(`
    SELECT s.*, t.ip as tv_ip, t.name as tv_name
    FROM sessions s
    JOIN tvs t ON t.id = s.tv_id
    WHERE s.mode = 'paket' AND s.status = 'running' AND s.auto_slept = 0
  `).all();

  for (const session of sessions) {
    const remaining = remainingSeconds(session);
    if (remaining === null) continue;
    if (remaining <= -(graceMinutes * 60)) {
      try {
        await adb.sleep(session.tv_ip);
        console.log(`[autosleep] TV ${session.tv_name} (${session.tv_ip}) dimatikan otomatis (waktu habis).`);
      } catch (e) {
        console.log(`[autosleep] Gagal mematikan TV ${session.tv_name}: ${e.message}`);
      }
      db.prepare('UPDATE sessions SET auto_slept = 1 WHERE id = ?').run(session.id);
    }
  }
}

// Cek semua TV — kalau ada yang baru online dan metode notifikasi adalah PiPup,
// otomatis launch PiPup service di background agar siap menerima notifikasi.
// TIDAK membuka UI apapun, TIDAK mengganggu tampilan HDMI dari PS.
async function checkAndAutoLaunchPipup() {
  const method = db.getSetting('notify_method') || 'adb';
  const autoLaunch = db.getSetting('pipup_auto_launch') !== 'false';

  if (method !== 'pipup' || !autoLaunch) return;

  const tvs = db.prepare('SELECT * FROM tvs').all();

  for (const tv of tvs) {
    try {
      // Cek apakah ADB online (untuk tahu TV menyala atau tidak)
      const currentStatus = await adb.checkStatus(tv.ip);
      db.prepare('UPDATE tvs SET status = ? WHERE id = ?').run(currentStatus, tv.id);

      if (currentStatus !== 'online') {
        tvOnlineState.set(tv.id, false);
        continue;
      }

      const wasOnline = tvOnlineState.get(tv.id);
      tvOnlineState.set(tv.id, true);

      // Cek PiPup via HTTP (tidak butuh ADB, tidak ganggu layar)
      const result = await adb.ensurePipupRunning(tv.ip);

      if (result.launched) {
        console.log(`[pipup-autolaunch] PiPup service diluncurkan di TV ${tv.name} (background, tanpa gangguan layar)`);
        if (!result.httpReady) {
          console.log(`[pipup-autolaunch] Catatan: HTTP belum merespons di TV ${tv.name} — tunggu beberapa detik lagi`);
        }
      } else if (wasOnline === false) {
        // TV baru menyala, PiPup sudah berjalan
        console.log(`[pipup-autolaunch] TV ${tv.name} baru online, PiPup sudah berjalan (HTTP OK)`);
      }
    } catch (e) {
      // TV tidak bisa dihubungi — abaikan
    }
  }
}

function startNotifier() {
  // Cek peringatan & auto-sleep tiap 20 detik
  setInterval(() => {
    checkAndNotify().catch(() => {});
    checkAndAutoSleep().catch(() => {});
  }, 20000);

  // Cek status TV & auto-launch PiPup tiap 30 detik
  // (lebih jarang dari notifikasi karena setiap pengecekan butuh koneksi ADB ke semua TV)
  checkAndAutoLaunchPipup().catch(() => {}); // jalankan segera saat server start
  setInterval(() => {
    checkAndAutoLaunchPipup().catch(() => {});
  }, 30000);
}

module.exports = { startNotifier, checkAndNotify, checkAndAutoSleep, checkAndAutoLaunchPipup };
