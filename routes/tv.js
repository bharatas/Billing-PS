const express = require('express');
const db = require('../db');
const adb = require('../utils/adb');
const tvNotify = require('../utils/tvNotify');

const router = express.Router();

router.get('/', (req, res) => {
  const tvs = db.prepare('SELECT * FROM tvs ORDER BY sort_order, id').all();
  res.json(tvs);
});

router.post('/', (req, res) => {
  const { name, ip } = req.body;
  if (!name || !ip) return res.status(400).json({ error: 'Nama dan IP wajib diisi.' });
  const row = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 as next_order FROM tvs').get();
  const info = db.prepare('INSERT INTO tvs (name, ip, sort_order) VALUES (?, ?, ?)').run(name, ip, row.next_order);
  res.json({ id: info.lastInsertRowid });
});

router.put('/:id', (req, res) => {
  const { name, ip } = req.body;
  db.prepare('UPDATE tvs SET name = ?, ip = ? WHERE id = ?').run(name, ip, req.params.id);
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  try {
    const tvId = req.params.id;
    const active = db.prepare("SELECT * FROM sessions WHERE tv_id = ? AND status IN ('running','paused')").get(tvId);
    if (active) return res.status(400).json({ error: 'TV sedang digunakan, tidak bisa dihapus.' });

    // Lepaskan referensi dari sesi lama yang sudah selesai (aman — history sudah menyimpan
    // nama/IP TV secara terpisah/denormalized), agar FOREIGN KEY tidak menolak penghapusan.
    db.prepare(`DELETE FROM sessions WHERE tv_id = ? AND status = 'finished'`).run(tvId);

    const info = db.prepare('DELETE FROM tvs WHERE id = ?').run(tvId);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'TV tidak ditemukan (mungkin sudah terhapus sebelumnya).' });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('[tv] DELETE error:', e);
    res.status(500).json({ error: 'Gagal menghapus TV: ' + e.message });
  }
});

router.post('/:id/move-position', (req, res) => {
  const { direction } = req.body;
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const op = direction === 'down' ? '>' : '<';
  const order = direction === 'down' ? 'ASC' : 'DESC';
  const other = db.prepare(`SELECT * FROM tvs WHERE sort_order ${op} ? ORDER BY sort_order ${order}, id ${order} LIMIT 1`).get(tv.sort_order);
  if (!other) return res.json({ ok: true });
  db.prepare('UPDATE tvs SET sort_order = ? WHERE id = ?').run(other.sort_order, tv.id);
  db.prepare('UPDATE tvs SET sort_order = ? WHERE id = ?').run(tv.sort_order, other.id);
  res.json({ ok: true });
});

router.get('/:id/status', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const status = await adb.checkStatus(tv.ip);
  db.prepare('UPDATE tvs SET status = ? WHERE id = ?').run(status, tv.id);
  res.json({ status });
});

router.post('/:id/wake', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const result = await adb.wake(tv.ip);
  res.json(result);
});

router.post('/:id/sleep', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const result = await adb.sleep(tv.ip);
  res.json(result);
});

router.post('/:id/volume-up', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const result = await adb.volumeUp(tv.ip);
  res.json(result);
});

router.post('/:id/volume-down', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const result = await adb.volumeDown(tv.ip);
  res.json(result);
});

// Uji coba manual: kirim notifikasi visual ke TV (untuk mengecek apakah terlihat di TV tertentu)
router.post('/:id/test-notify', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  try {
    const result = await tvNotify.notify(tv.ip, 'Tes Notifikasi', 'Ini adalah pesan percobaan dari PS Billing.');
    res.json({ ok: true, method: tvNotify.getMethod(), result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Kirim notifikasi bebas dari Dashboard TV.
router.post('/:id/custom-notify', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const title = String(req.body.title || '').trim();
  const message = String(req.body.message || '').trim();
  if (!title) return res.status(400).json({ error: 'Judul notifikasi wajib diisi.' });
  if (!message) return res.status(400).json({ error: 'Isi pesan notifikasi wajib diisi.' });
  try {
    const result = await tvNotify.notify(tv.ip, title.slice(0, 80), message.slice(0, 500));
    res.json({ ok: true, method: tvNotify.getMethod(), result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Uji coba manual: kirim alarm bunyi (beep volume) ke TV
router.post('/:id/test-beep', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  try {
    await adb.beepAlert(tv.ip);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Tes welcome screen (video/gambar) via PiPup — dipakai tombol "Tes" di Pengaturan
router.post('/:id/test-welcome', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  const { media_type, media_url, media_width, duration_seconds, title, message } = req.body;
  if (!media_url) return res.status(400).json({ error: 'URL media wajib diisi.' });
  try {
    await pipup.notify(tv.ip, title || 'Tes Welcome', message || 'Ini tes tampilan welcome screen.', {
      durationSeconds: parseInt(duration_seconds) || 10,
      mediaType: media_type || 'video',
      mediaUrl: media_url,
      mediaWidth: parseInt(media_width) || 600,
      backgroundColor: db.getSetting('pipup_background_color') || '#111827',
      titleColor: db.getSetting('pipup_title_color') || '#ffffff',
      messageColor: db.getSetting('pipup_message_color') || '#ffffff',
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Launch PiPup manual di TV tertentu
// ===== HDMI INPUT CONTROL =====

// Deteksi input yang SEDANG AKTIF setelah pengguna pindah HDMI secara manual via remote TV.
// Ini adalah metode paling reliable untuk Xiaomi/TCL/Coocaa dan TV Android lainnya —
// karena content query ke content://android.media.tv/input hampir selalu kosong/diblokir
// oleh skin OEM (bukan bug di aplikasi ini, tapi keterbatasan TV itu sendiri).
// Alih-alih menebak, kita membaca intent PERSIS yang ditembakkan sistem TV saat pengguna
// benar-benar memindah HDMI lewat remote — sehingga formatnya dijamin benar untuk TV manapun.
router.get('/:id/detect-current-input', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  try {
    // dumpsys activity starter menyimpan intent terakhir yang dijalankan sistem,
    // termasuk saat TV berpindah HDMI lewat remote/CEC.
    const dump = await adb.shell(tv.ip, `dumpsys activity starter`);
    const output = dump.stdout || '';

    // Tangkap URI content:// passthrough lengkap beserta component (cmp=) yang menjalankannya.
    // Contoh hasil: dat=content://android.media.tv/passthrough/com.tcl.tvinput/.TvPassThroughService/HW15
    //               cmp=com.tcl.tv/.TVActivity
    const uriMatch = output.match(/dat=(content:\/\/android\.media\.tv\/passthrough\/[^\s}]+)/);
    const cmpMatch = output.match(/cmp=([^\s}]+)/);

    if (!uriMatch) {
      // Fallback: coba dumpsys window (beberapa TV menyimpan info di sana, bukan activity starter)
      const dumpWin = await adb.shell(tv.ip, `dumpsys window | grep -o "content://android.media.tv/passthrough/[^ }\\"]*" | head -n 1`);
      const altUri = (dumpWin.stdout || '').trim();
      if (!altUri) {
        return res.json({
          detected: false,
          hint: 'Tidak terdeteksi. Pastikan Anda BARU SAJA memindah TV ke HDMI yang diinginkan menggunakan REMOTE TV (bukan dari aplikasi ini), lalu coba deteksi lagi. Jika TV Anda menjalankan Google TV resmi (bukan skin Android TV lama), switching HDMI mungkin memang tidak didukung lewat ADB — ini keterbatasan sistem TV, bukan aplikasi ini.',
        });
      }
      return res.json({ detected: true, uri: altUri, component: null, warning: 'Komponen aplikasi tidak terdeteksi.' });
    }

    const component = cmpMatch ? cmpMatch[1] : null;
    const warning = !component
      ? 'Komponen aplikasi (cmp=) tidak ditemukan. TV Anda kemungkinan menjalankan Google TV resmi yang TIDAK mendukung switch HDMI langsung via ADB (ini keterbatasan sistem, terkonfirmasi terjadi di banyak TV Xiaomi/Chromecast/Google TV bersertifikat). Menyimpan hasil ini tetap boleh untuk catatan, tapi tombol Switch tidak akan dijalankan otomatis untuk mencegah TV nyasar ke Home — gunakan tombol Input pada remote fisik TV sebagai gantinya.'
      : null;

    res.json({
      detected: true,
      uri: uriMatch[1],
      component,
      warning,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Simpan hasil deteksi (atau input manual) sebagai input tersimpan untuk TV ini
router.post('/:id/set-input', (req, res) => {
  const { inputId, label, uri, component } = req.body;
  if (!inputId && !uri) return res.status(400).json({ error: 'inputId atau uri wajib diisi.' });
  db.prepare('UPDATE tvs SET hdmi_input_id=?, hdmi_input_label=?, hdmi_input_uri=?, hdmi_input_component=? WHERE id=?')
    .run(inputId || uri, label || inputId || 'HDMI', uri || null, component || null, req.params.id);
  res.json({ ok: true });
});

// Pindah ke input HDMI yang sudah tersimpan — replay PERSIS intent yang dulu terdeteksi,
// atau gunakan inputId manual sebagai fallback konstruksi URI standar.
router.post('/:id/switch-input', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });

  const uri = req.body?.uri || tv.hdmi_input_uri;
  const component = req.body?.component || tv.hdmi_input_component;
  const inputId = req.body?.inputId || tv.hdmi_input_id;

  try {
    // Cara 1 (paling akurat): replay persis URI + component hasil deteksi live.
    // PENTING: hanya dijalankan jika component (cmp=) tersedia. Tanpa component, Android
    // akan mencoba me-resolve intent VIEW secara generik — pada Google TV asli (termasuk
    // banyak model Xiaomi terbaru) ini sering jatuh ke Launcher/Home karena tidak ada
    // aplikasi yang secara eksplisit mendaftar sebagai handler untuk skema URI tersebut.
    // Makanya, jika tidak ada component, kita LEWATI cara ini demi keamanan.
    if (uri && component) {
      const res1 = await adb.shell(tv.ip,
        `am start -a android.intent.action.VIEW -d "${uri}" -n ${component} -f 0x10000000`
      );
      if (res1.ok && !res1.stdout.toLowerCase().includes('error') && !res1.stdout.toLowerCase().includes('exception')) {
        return res.json({ ok: true, method: 'replay-uri', uri, component });
      }
    } else if (uri && !component) {
      // Tidak aman untuk dicoba otomatis — beri tahu pengguna alih-alih menembak buta
      return res.status(400).json({
        error: 'Input ini tersimpan tanpa komponen aplikasi (cmp=), sehingga tidak bisa di-switch otomatis dengan aman — berisiko TV kembali ke Home. TV Anda kemungkinan menjalankan Google TV resmi yang tidak mendukung switch HDMI via ADB. Gunakan tombol Input pada remote fisik TV.',
        needsManualRemote: true,
      });
    }

    // Cara 2: fallback via content query framework standar (jarang bekerja di OEM skin, tapi dicoba)
    if (inputId && inputId.startsWith('HW')) {
      const res2 = await adb.shell(tv.ip,
        `am start -a android.intent.action.VIEW -d "content://android.media.tv/input/${encodeURIComponent(inputId)}" --activity-single-top`
      );
      if (res2.ok && !res2.stdout.toLowerCase().includes('error')) {
        return res.json({ ok: true, method: 'intent-standard', inputId });
      }
    }

    // Cara 3: fallback terakhir — cycle input dengan tombol fisik TV_INPUT
    await adb.shell(tv.ip, 'input keyevent KEYCODE_TV_INPUT');
    res.json({ ok: true, method: 'keyevent-cycle', note: 'Menggunakan cycle KEYCODE_TV_INPUT karena metode utama tidak tersedia/gagal. Tekan tombol ini beberapa kali jika perlu, atau gunakan remote fisik TV.' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Hapus pilihan input tersimpan
router.delete('/:id/set-input', (req, res) => {
  db.prepare('UPDATE tvs SET hdmi_input_id=NULL, hdmi_input_label=NULL, hdmi_input_uri=NULL, hdmi_input_component=NULL WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

const pipup = require('../utils/pipup');

router.post('/:id/launch-pipup', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  try {
    const result = await adb.launchPipup(tv.ip);
    if (!result.ok) return res.status(500).json({ error: result.error });
    // Cek HTTP setelah start
    await new Promise(r => setTimeout(r, 2500));
    const running = await adb.isPipupRunning(tv.ip);
    res.json({ ok: true, httpReady: running });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Cek apakah PiPup berjalan via HTTP port 7979 (tidak butuh ADB, tidak ganggu layar)
router.get('/:id/pipup-status', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  try {
    const running = await adb.isPipupRunning(tv.ip);
    res.json({ running, port: 7979, pkg: pipup.PIPUP_PKG });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Setup izin PiPup (SYSTEM_ALERT_WINDOW) — jalankan sekali saja per TV baru
router.post('/:id/setup-pipup', async (req, res) => {
  const tv = db.prepare('SELECT * FROM tvs WHERE id = ?').get(req.params.id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });
  try {
    // Aktifkan izin overlay
    await adb.shell(tv.ip, `appops set ${pipup.PIPUP_PKG} SYSTEM_ALERT_WINDOW allow`);
    // Whitelist dari battery optimization
    await adb.shell(tv.ip, `dumpsys deviceidle whitelist +${pipup.PIPUP_PKG}`);
    // WiFi jangan dimatikan
    await adb.shell(tv.ip, 'settings put global wifi_sleep_policy 2');
    // Start service
    const result = await adb.launchPipup(tv.ip);
    await new Promise(r => setTimeout(r, 2500));
    const running = await adb.isPipupRunning(tv.ip);
    res.json({ ok: true, httpReady: running, serviceStarted: result.ok });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
