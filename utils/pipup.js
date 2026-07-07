const http = require('http');

const PIPUP_PORT = 7979;
const PIPUP_PKG = 'nl.rogro82.pipup';
const PIPUP_SERVICE = `${PIPUP_PKG}/.PiPupService`;

function stripAdbPort(ip) {
  return String(ip || '')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

function buildNotifyUrl(ip) {
  const host = stripAdbPort(ip);
  return `http://${host}:${PIPUP_PORT}/notify`;
}

function buildPayload(title, message, options = {}) {
  const payload = {
    duration: Number(options.durationSeconds) || 12,
    position: Number(options.position) || 0,
    title: String(title || ''),
    titleColor: options.titleColor || '#ffffff',
    titleSize: Number(options.titleSize) || 18,
    message: String(message || ''),
    messageColor: options.messageColor || '#ffffff',
    messageSize: Number(options.messageSize) || 14,
    backgroundColor: options.backgroundColor || '#111827',
  };

  // Dukungan media (image/video/web) sesuai skema resmi PiPup.
  // Hanya SATU jenis media yang boleh dikirim per notifikasi.
  if (options.mediaType && options.mediaUrl) {
    const media = {};
    const mediaBody = { uri: options.mediaUrl };
    if (options.mediaWidth) mediaBody.width = Number(options.mediaWidth);
    if (options.mediaType === 'web' && options.mediaHeight) mediaBody.height = Number(options.mediaHeight);
    media[options.mediaType] = mediaBody; // 'image' | 'video' | 'web'
    payload.media = media;
  }

  return payload;
}

// Cek apakah PiPup aktif via HTTP — tanpa ADB, tanpa gangguan layar
function isRunning(ip) {
  const host = stripAdbPort(ip);
  return new Promise((resolve) => {
    const req = http.request(
      { host, port: PIPUP_PORT, path: '/', method: 'GET', timeout: 2500 },
      (res) => { resolve(true); res.resume(); }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end();
  });
}

// Kirim notifikasi via HTTP ke PiPup
// Jika PiPup belum merespons, otomatis coba start service lewat ADB dulu (tanpa gangguan layar)
async function notify(ip, title, message, options = {}) {
  const url = buildNotifyUrl(ip);

  // Coba kirim langsung dulu
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload(title, message, options)),
      signal: AbortSignal.timeout(Number(options.timeoutMs) || 5000),
    });
    const body = await response.text().catch(() => '');
    if (response.ok) return { ok: true, url, status: response.status };
    throw new Error(`PiPup HTTP error (${response.status}): ${body}`);
  } catch (firstErr) {
    // Gagal — kemungkinan PiPup belum berjalan
    // Coba auto-start service di background (tidak ganggu layar TV)
    console.log(`[pipup] HTTP gagal ke ${ip}, mencoba auto-start PiPupService...`);
    try {
      // Lazy-load adb untuk hindari circular dependency
      const adb = require('./adb');
      await adb.shell(ip, `appops set ${PIPUP_PKG} SYSTEM_ALERT_WINDOW allow`);
      await adb.shell(ip, `am start-foreground-service -n ${PIPUP_SERVICE}`);
      // Tunggu service naik
      await new Promise(r => setTimeout(r, 2500));
    } catch (startErr) {
      console.log(`[pipup] Auto-start gagal: ${startErr.message}`);
    }

    // Coba kirim notifikasi sekali lagi setelah start
    try {
      const response2 = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(title, message, options)),
        signal: AbortSignal.timeout(5000),
      });
      const body2 = await response2.text().catch(() => '');
      if (response2.ok) {
        console.log(`[pipup] Notifikasi berhasil terkirim setelah auto-start service`);
        return { ok: true, url, status: response2.status, autoStarted: true };
      }
      throw new Error(`PiPup masih gagal setelah auto-start (${response2.status}): ${body2}`);
    } catch (secondErr) {
      throw new Error(`PiPup tidak merespons: ${secondErr.message}`);
    }
  }
}

module.exports = { notify, buildNotifyUrl, stripAdbPort, isRunning, PIPUP_PKG, PIPUP_SERVICE };
