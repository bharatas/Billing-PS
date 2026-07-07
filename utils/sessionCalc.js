const dayjs = require('dayjs');

// Hitung detik berjalan efektif (dikurangi waktu pause)
function elapsedSeconds(session) {
  const start = dayjs(session.start_time);
  let now = dayjs();
  let pausedExtra = 0;
  if (session.status === 'paused' && session.paused_at) {
    now = dayjs(session.paused_at); // berhenti hitung sejak dipause
  }
  const totalPaused = (session.total_paused_seconds || 0);
  const raw = now.diff(start, 'second');
  return Math.max(0, raw - totalPaused);
}

// Sisa detik untuk mode paket (negatif jika sudah lewat)
function remainingSeconds(session) {
  if (session.mode !== 'paket' || !session.end_time) return null;
  const end = dayjs(session.end_time);
  let now = dayjs();
  if (session.status === 'paused' && session.paused_at) {
    now = dayjs(session.paused_at);
  }
  return end.diff(now, 'second');
}

// Biaya untuk mode bebas: dihitung per jam (boleh pecahan menit dibulatkan ke atas per menit, lalu dikonversi proporsional per jam)
function calcBebasCost(session) {
  const seconds = elapsedSeconds(session);
  const hours = seconds / 3600;
  const rate = session.rate_per_hour || 0;
  const cost = Math.ceil(hours * rate / 100) * 100; // bulatkan ke ratusan terdekat ke atas
  return { seconds, cost };
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h.toString().padStart(2,'0')}:${m.toString().padStart(2,'0')}:${sec.toString().padStart(2,'0')}`;
}

module.exports = { elapsedSeconds, remainingSeconds, calcBebasCost, formatDuration };
