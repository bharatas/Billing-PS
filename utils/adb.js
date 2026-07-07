const { exec } = require('child_process');
const http = require('http');

function run(cmd) {
  return new Promise((resolve) => {
    exec(cmd, { timeout: 8000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: (stdout || '').trim(), stderr: (stderr || '').trim(), error: err ? err.message : null });
    });
  });
}

async function connect(ip) {
  const target = ip.includes(':') ? ip : `${ip}:5555`;
  return run(`adb connect ${target}`);
}

async function shell(ip, command) {
  const target = ip.includes(':') ? ip : `${ip}:5555`;
  await connect(ip);
  return run(`adb -s ${target} shell ${command}`);
}

async function checkStatus(ip) {
  const target = ip.includes(':') ? ip : `${ip}:5555`;
  const res = await run('adb devices');
  if (!res.ok) return 'offline';
  const online = res.stdout.split('\n').some(line => line.startsWith(target) && line.includes('device'));
  if (online) return 'online';
  const c = await connect(ip);
  if (c.ok && /connected|already/i.test(c.stdout)) return 'online';
  return 'offline';
}

async function wake(ip) {
  let lastResult = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const c = await connect(ip);
    if (c.ok && /connected|already/i.test(c.stdout)) {
      lastResult = await shell(ip, 'input keyevent KEYCODE_WAKEUP');
      if (lastResult.ok) return lastResult;
    }
    if (attempt < 4) await new Promise(r => setTimeout(r, 1500));
  }
  return lastResult || { ok: false, error: 'TV tidak merespons.' };
}

async function sleep(ip) {
  return shell(ip, 'input keyevent KEYCODE_SLEEP');
}

async function volumeUp(ip) {
  return shell(ip, 'input keyevent KEYCODE_VOLUME_UP');
}

async function volumeDown(ip) {
  return shell(ip, 'input keyevent KEYCODE_VOLUME_DOWN');
}

// Notifikasi via atvnotif PluginReceiver
async function notify(ip, title, message) {
  const safeTitle = String(title).replace(/'/g, "\\'").replace(/"/g, '\\"');
  const safeMsg = String(message).replace(/'/g, "\\'").replace(/"/g, '\\"');
  const res = await shell(ip,
    `am broadcast -a com.smrtprjcts.atvnotif.ACTION_PASSED ` +
    `-n com.smrtprjcts.atvnotif/.receiver.PluginReceiver ` +
    `--es title "${safeTitle}" ` +
    `--es message "${safeMsg}"`
  );
  return res;
}

// Alarm bunyi (beep volume) - berfungsi meski TV menampilkan HDMI
async function beepAlert(ip) {
  for (let i = 0; i < 3; i++) {
    await shell(ip, 'input keyevent KEYCODE_VOLUME_UP');
    await new Promise(r => setTimeout(r, 150));
    await shell(ip, 'input keyevent KEYCODE_VOLUME_DOWN');
    await new Promise(r => setTimeout(r, 150));
  }
  return { ok: true };
}

// ===== PIPUP BACKGROUND LAUNCH =====
const PIPUP_PORT = 7979;
const PIPUP_PKG = 'nl.rogro82.pipup';
// Service class dikonfirmasi dari source code GitHub rogro82/PiPup
const PIPUP_SERVICE = `${PIPUP_PKG}/.PiPupService`;

// Cek apakah PiPup aktif via HTTP port 7979 — tidak pakai ADB sama sekali
function checkPipupHttp(ip) {
  const host = ip.replace(/:\d+$/, '');
  return new Promise((resolve) => {
    const req = http.request(
      { host, port: PIPUP_PORT, path: '/', method: 'GET', timeout: 3000 },
      (res) => { resolve(true); res.resume(); }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end();
  });
}

// Jalankan PiPupService di latar belakang via ADB — TANPA membuka UI apapun
// Layar TV (termasuk HDMI dari PS) tidak terganggu sama sekali
async function startPipupService(ip) {
  // Langkah 1: Pastikan izin overlay sudah aktif (aman dipanggil berulang kali)
  await shell(ip, `appops set ${PIPUP_PKG} SYSTEM_ALERT_WINDOW allow`);

  // Langkah 2: Start foreground service langsung — tidak membuka Activity
  const res = await shell(ip, `am start-foreground-service -n ${PIPUP_SERVICE}`);
  if (res.ok && !res.stdout.toLowerCase().includes('error')) {
    console.log(`[pipup] PiPupService berhasil distart di background (${ip})`);
    return { ok: true };
  }

  // Fallback: am startservice (Android versi lama)
  const res2 = await shell(ip, `am startservice -n ${PIPUP_SERVICE}`);
  if (res2.ok && !res2.stdout.toLowerCase().includes('error')) {
    console.log(`[pipup] PiPupService berhasil distart via startservice (${ip})`);
    return { ok: true };
  }

  return { ok: false, error: res.stdout || res.stderr };
}

// Pastikan PiPup berjalan — tidak mengganggu layar TV sama sekali
async function ensurePipupRunning(ip) {
  try {
    const responding = await checkPipupHttp(ip);
    if (responding) return { launched: false, reason: 'already_running' };

    console.log(`[pipup] Port ${PIPUP_PORT} tidak merespons di ${ip}, menjalankan PiPupService...`);
    const result = await startPipupService(ip);
    if (!result.ok) return { launched: false, error: result.error };

    // Tunggu service naik lalu verifikasi HTTP
    await new Promise(r => setTimeout(r, 2500));
    const nowOk = await checkPipupHttp(ip);
    return { launched: true, httpReady: nowOk };
  } catch (e) {
    return { launched: false, error: e.message };
  }
}

async function isPipupRunning(ip) { return checkPipupHttp(ip); }
async function launchPipup(ip) { return startPipupService(ip); }

module.exports = { connect, shell, checkStatus, wake, sleep, volumeUp, volumeDown, notify, beepAlert, ensurePipupRunning, launchPipup, isPipupRunning };
