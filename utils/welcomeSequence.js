const db = require('../db');
const adb = require('./adb');
const pipup = require('./pipup');
const tvNotify = require('./tvNotify');

// Menjalankan alur: (1) bangunkan TV jika sedang idle/offline, (2) tampilkan media
// selamat datang (video/gambar) via PiPup, (3) setelah durasi welcome selesai, kirim
// notifikasi info sesi (nama paket, durasi, dsb) via metode notifikasi yang aktif.
// Dijalankan sebagai proses latar belakang (fire-and-forget) — TIDAK memblokir response
// API /sessions/start agar operator tidak perlu menunggu di layar kasir.
async function runWelcomeSequence(tv, sessionInfo) {
  try {
    const welcomeEnabled = db.getSetting('welcome_enabled') === 'true';

    // Langkah 1: pastikan TV menyala. Kalau sedang offline/idle (sleep), bangunkan dulu
    // dan beri jeda agar sistem TV (dan PiPup di background) sempat pulih sepenuhnya.
    const status = await adb.checkStatus(tv.ip);
    if (status !== 'online') {
      console.log(`[welcome] TV ${tv.name} tidak online, mencoba wake...`);
      await adb.wake(tv.ip);
      await new Promise(r => setTimeout(r, 4000)); // beri waktu TV bangun dari sleep
    } else {
      // Tetap kirim wake key sebagai jaga-jaga jika TV dalam mode screen-saver/dim
      await adb.wake(tv.ip).catch(() => {});
    }

    let welcomeDurationMs = 0;

    // Langkah 2: tampilkan welcome media (video/gambar) — HANYA berfungsi via PiPup,
    // karena field media (video/image/web) adalah fitur eksklusif PiPup, tidak ada di
    // metode notifikasi ADB dasar (atvnotif).
    if (welcomeEnabled && tvNotify.getMethod() === 'pipup') {
      const mediaUrl = db.getSetting('welcome_media_url');
      const mediaType = db.getSetting('welcome_media_type') || 'video';
      const durationSeconds = parseInt(db.getSetting('welcome_duration_seconds')) || 10;
      const rentalName = db.getSetting('rental_name') || 'PS Rental';

      if (mediaUrl) {
        const title = (db.getSetting('welcome_title') || 'Selamat Datang!');
        const message = (db.getSetting('welcome_message') || '')
          .replace('{rental_name}', rentalName)
          .replace('{tv_name}', tv.name);

        console.log(`[welcome] Menampilkan welcome (${mediaType}) di TV ${tv.name}...`);
        try {
          await pipup.notify(tv.ip, title, message, {
            durationSeconds,
            mediaType,
            mediaUrl,
            mediaWidth: parseInt(db.getSetting('welcome_media_width')) || 600,
            position: parseInt(db.getSetting('pipup_position')) || 0,
            backgroundColor: db.getSetting('pipup_background_color') || '#111827',
            titleColor: db.getSetting('pipup_title_color') || '#ffffff',
            messageColor: db.getSetting('pipup_message_color') || '#ffffff',
          });
          welcomeDurationMs = durationSeconds * 1000;
        } catch (e) {
          console.log(`[welcome] Gagal menampilkan welcome media: ${e.message}`);
        }
      } else {
        console.log('[welcome] welcome_enabled aktif tapi welcome_media_url kosong, dilewati.');
      }
    }

    // Langkah 3: setelah welcome selesai tampil (beri jeda sesuai durasinya), baru
    // kirim notifikasi info sesi (paket/durasi/harga) via metode yang aktif (ADB/PiPup).
    if (welcomeDurationMs > 0) {
      await new Promise(r => setTimeout(r, welcomeDurationMs + 500));
    }

    if (sessionInfo) {
      try {
        await tvNotify.notify(tv.ip, sessionInfo.title, sessionInfo.message);
        console.log(`[welcome] Notifikasi info sesi terkirim ke TV ${tv.name}`);
      } catch (e) {
        console.log(`[welcome] Gagal mengirim notifikasi info sesi: ${e.message}`);
      }
    }
  } catch (e) {
    console.log(`[welcome] Urutan welcome gagal total untuk TV ${tv?.name}: ${e.message}`);
  }
}

module.exports = { runWelcomeSequence };
