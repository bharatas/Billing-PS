const express = require('express');
const dayjs = require('dayjs');
const db = require('../db');
const tvNotify = require('../utils/tvNotify');
const { runWelcomeSequence } = require('../utils/welcomeSequence');
const { elapsedSeconds, remainingSeconds, calcBebasCost, formatDuration } = require('../utils/sessionCalc');

const router = express.Router();

// Hitung bonus menit promo otomatis berdasarkan total menit yang sudah dibayar.
// Setiap kelipatan penuh `promo_play_minutes` (default 120 menit / 2 jam) akan
// mendapat bonus `promo_bonus_minutes` (default 30 menit), tanpa diberikan dua kali
// untuk blok yang sama (dilacak lewat bonus_minutes_given pada sesi).
function calcPromoBonus(totalMinutesPaid, alreadyGivenMinutes) {
  const enabled = db.getSetting('promo_enabled') === 'true';
  if (!enabled) return { newBonusMinutes: 0, totalBonusMinutes: alreadyGivenMinutes };
  const playMinutes = parseInt(db.getSetting('promo_play_minutes')) || 120;
  const bonusMinutes = parseInt(db.getSetting('promo_bonus_minutes')) || 30;
  const eligibleBlocks = Math.floor(totalMinutesPaid / playMinutes);
  const alreadyGivenBlocks = Math.floor(alreadyGivenMinutes / bonusMinutes);
  const newBlocks = Math.max(0, eligibleBlocks - alreadyGivenBlocks);
  const newBonusMinutes = newBlocks * bonusMinutes;
  return { newBonusMinutes, totalBonusMinutes: alreadyGivenMinutes + newBonusMinutes, playMinutes, bonusMinutes };
}

function buildSessionView(session) {
  const view = { ...session };
  view.elapsed_seconds = elapsedSeconds(session);
  view.elapsed_fmt = formatDuration(view.elapsed_seconds);
  if (session.mode === 'paket') {
    view.remaining_seconds = remainingSeconds(session);
    view.remaining_fmt = formatDuration(Math.max(0, view.remaining_seconds));
    view.is_overtime = view.remaining_seconds < 0;
  } else {
    const { cost } = calcBebasCost(session);
    view.current_cost = cost;
  }
  attachDashboardDetails(view, session);
  return view;
}

function minutesFromHistory(row) {
  if (row.duration_minutes != null) return parseInt(row.duration_minutes) || 0;
  const text = `${row.ref_name || ''} ${row.note || ''}`;
  const match = text.match(/(\d+)\s*menit/i);
  return match ? parseInt(match[1]) || 0 : 0;
}

function attachDashboardDetails(view, session) {
  const orders = db.prepare(`
    SELECT id, ref_name, qty, amount, payment_status, payment_method, trx_time
    FROM history
    WHERE trx_type = 'item'
      AND (
        session_id = ?
        OR (tv_id = ? AND datetime(trx_time) >= datetime(?) AND session_id IS NULL)
      )
    ORDER BY trx_time ASC, id ASC
  `).all(session.id, session.tv_id, session.start_time);

  const addTimeRows = db.prepare(`
    SELECT id, ref_name, qty, amount, duration_minutes, note, trx_time
    FROM history
    WHERE trx_type = 'tambah_waktu'
      AND (
        session_id = ?
        OR (tv_id = ? AND datetime(trx_time) >= datetime(?) AND session_id IS NULL)
      )
    ORDER BY trx_time ASC, id ASC
  `).all(session.id, session.tv_id, session.start_time);

  view.dashboard_orders = orders;
  view.dashboard_add_time = addTimeRows.map(row => ({ ...row, minutes: minutesFromHistory(row) }));
  view.dashboard_order_total = orders.reduce((sum, row) => sum + (row.amount || 0), 0);
  view.dashboard_order_count = orders.reduce((sum, row) => sum + (row.qty || 0), 0);
  view.dashboard_add_minutes = view.dashboard_add_time.reduce((sum, row) => sum + (row.minutes || 0), 0);
}

async function sendSessionNotify(tv, title, message) {
  if (db.getSetting('notify_enabled') !== 'true') return;
  try {
    await tvNotify.notify(tv.ip, title, message);
    console.log(`[notify] ${title} terkirim ke ${tv.name} (${tv.ip}) via ${tvNotify.getMethod().toUpperCase()}`);
  } catch (e) {
    console.log(`[notify] Gagal mengirim "${title}" ke ${tv.name}: ${e.message}`);
  }
}

function formatClock(dateTime) {
  return dayjs(dateTime).format('HH:mm');
}

function paymentMethod(status, method) {
  if (status !== 'lunas') return null;
  return method === 'qris' ? 'qris' : 'cash';
}

// Daftar semua sesi aktif (running/paused) lengkap dengan info TV
router.get('/active', (req, res) => {
  const rows = db.prepare(`
    SELECT s.*, t.name as tv_name, t.ip as tv_ip, p.name as package_name, p.price as package_price, p.duration_minutes as package_duration_minutes
    FROM sessions s
    JOIN tvs t ON t.id = s.tv_id
    LEFT JOIN packages p ON p.id = s.package_id
    WHERE s.status IN ('running','paused')
  `).all();
  const views = rows.map(buildSessionView);
  // Tambahkan info status bayar sewa dari history terkait sesi
  for (const view of views) {
    const sewaRow = db.prepare(`
      SELECT payment_status, payment_method FROM history
      WHERE session_id = ? AND trx_type = 'sewa'
      ORDER BY id ASC LIMIT 1
    `).get(view.id);
    view.sewa_payment_status = sewaRow?.payment_status || 'belum_lunas';
    view.sewa_payment_method = sewaRow?.payment_method || null;
  }
  res.json(views);
});

// Statistik jam sewa hari ini per TV
router.get('/stats/today', (req, res) => {
  const today = dayjs().format('YYYY-MM-DD');
  const tvs = db.prepare('SELECT * FROM tvs ORDER BY id').all();
  const result = [];
  for (const tv of tvs) {
    // Semua sesi hari ini (selesai + aktif)
    const sessions = db.prepare(`
      SELECT s.*, p.duration_minutes as pkg_duration
      FROM sessions s
      LEFT JOIN packages p ON p.id = s.package_id
      WHERE s.tv_id = ? AND date(s.start_time) = ?
    `).all(tv.id, today);

    let totalMinutes = 0;
    let totalRevenue = 0;
    let sessionCount = 0;

    for (const s of sessions) {
      sessionCount++;
      let minutes = 0;
      if (s.status === 'finished') {
        // Sesi selesai: hitung dari start sampai end_time aktual (untuk paket) atau dari history
        if (s.mode === 'paket' && s.end_time) {
          minutes = dayjs(s.end_time).diff(dayjs(s.start_time), 'minute');
        } else {
          // bebas: cek dari elapsed di history
          const elapsed = elapsedSeconds(s);
          minutes = Math.floor(elapsed / 60);
        }
      } else {
        // Sesi masih berjalan
        const elapsed = elapsedSeconds(s);
        minutes = Math.floor(elapsed / 60);
      }
      totalMinutes += minutes;

      // Ambil total pendapatan dari history terkait sesi ini
      const rev = db.prepare(`
        SELECT COALESCE(SUM(amount),0) as total
        FROM history WHERE session_id = ? AND trx_type IN ('sewa','item','tambah_waktu')
      `).get(s.id);
      totalRevenue += rev?.total || 0;
    }

    const activeSession = db.prepare(`
      SELECT * FROM sessions WHERE tv_id = ? AND status IN ('running','paused')
    `).get(tv.id);

    result.push({
      tv_id: tv.id,
      tv_name: tv.name,
      tv_ip: tv.ip,
      tv_status: tv.status,
      session_count: sessionCount,
      total_minutes: totalMinutes,
      total_hours: (totalMinutes / 60).toFixed(1),
      total_revenue: totalRevenue,
      is_active: !!activeSession,
    });
  }
  res.json(result);
});

router.get('/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  res.json(buildSessionView(s));
});

// Mulai sesi baru: mode 'paket' (perlu package_id) atau 'bebas'
router.post('/start', async (req, res) => {
  const { tv_id, mode, package_id, customer_note, payment_status, payment_method } = req.body;
  const tv = db.prepare('SELECT * FROM tvs WHERE id=?').get(tv_id);
  if (!tv) return res.status(404).json({ error: 'TV tidak ditemukan.' });

  const active = db.prepare("SELECT * FROM sessions WHERE tv_id=? AND status IN ('running','paused')").get(tv_id);
  if (active) return res.status(400).json({ error: 'TV ini sedang memiliki sesi aktif.' });

  const status = payment_status === 'lunas' ? 'lunas' : 'belum_lunas';
  const method = paymentMethod(status, payment_method);
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

  if (mode === 'paket') {
    const pkg = db.prepare('SELECT * FROM packages WHERE id=?').get(package_id);
    if (!pkg) return res.status(404).json({ error: 'Paket tidak ditemukan.' });

    const promo = calcPromoBonus(pkg.duration_minutes, 0);
    const totalDuration = pkg.duration_minutes + promo.newBonusMinutes;
    const end = dayjs(now).add(totalDuration, 'minute').format('YYYY-MM-DD HH:mm:ss');

    const info = db.prepare(`INSERT INTO sessions (tv_id, mode, package_id, start_time, end_time, status, customer_note, total_minutes_paid, bonus_minutes_given)
                              VALUES (?, 'paket', ?, ?, ?, 'running', ?, ?, ?)`)
      .run(tv_id, package_id, now, end, customer_note || null, pkg.duration_minutes, promo.newBonusMinutes);

    db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, payment_method, duration_minutes, note, session_id)
                VALUES (?, ?, ?, 'sewa', ?, 1, ?, ?, ?, ?, 'Mulai sewa paket', ?)`)
      .run(tv.id, tv.name, tv.ip, pkg.name, pkg.price, status, method, totalDuration, info.lastInsertRowid);

    if (promo.newBonusMinutes > 0) {
      db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, duration_minutes, note, session_id)
                  VALUES (?, ?, ?, 'tambah_waktu', ?, 1, 0, 'lunas', ?, ?, ?)`)
        .run(tv.id, tv.name, tv.ip, `Promo Otomatis (gratis ${promo.newBonusMinutes} menit)`,
             promo.newBonusMinutes, `Promo otomatis: main ${promo.playMinutes} menit gratis tambahan ${promo.newBonusMinutes} menit`, info.lastInsertRowid);
    }

    const bonusText = promo.newBonusMinutes > 0 ? ` Bonus promo ${promo.newBonusMinutes} menit sudah ditambahkan.` : '';

    // Jalankan alur welcome (wake TV jika idle → tampilkan video/gambar welcome via PiPup →
    // baru munculkan notifikasi info sewa) di LATAR BELAKANG tanpa menunggu (fire-and-forget),
    // supaya operator di kasir tidak perlu menunggu proses ini selesai (bisa 10+ detik jika TV
    // sedang sleep + ada durasi welcome video) sebelum halaman merespons.
    runWelcomeSequence(tv, {
      title: 'Sewa Paket Dimulai',
      message: `${pkg.name} aktif selama ${formatDuration(totalDuration * 60)} sampai pukul ${formatClock(end)}.${bonusText}`,
    }).catch(e => console.log(`[welcome] Error tak terduga: ${e.message}`));

    return res.json({ id: info.lastInsertRowid, bonus_minutes: promo.newBonusMinutes });
  } else if (mode === 'bebas') {
    const rate = parseInt(db.getSetting('bebas_rate_per_hour')) || 0;
    const info = db.prepare(`INSERT INTO sessions (tv_id, mode, start_time, status, rate_per_hour, customer_note)
                              VALUES (?, 'bebas', ?, 'running', ?, ?)`)
      .run(tv_id, now, rate, customer_note || null);
    db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, payment_method, note, session_id)
                VALUES (?, ?, ?, 'sewa', 'Main Bebas', 1, 0, ?, ?, 'Mulai main bebas', ?)`)
      .run(tv.id, tv.name, tv.ip, status, method, info.lastInsertRowid);

    runWelcomeSequence(tv, {
      title: 'Main Bebas Dimulai',
      message: `Main Bebas aktif. Tarif Rp${Number(rate).toLocaleString('id-ID')}/jam, biaya dihitung otomatis saat sesi selesai.`,
    }).catch(e => console.log(`[welcome] Error tak terduga: ${e.message}`));

    return res.json({ id: info.lastInsertRowid });
  }
  res.status(400).json({ error: 'Mode tidak valid.' });
});

// Hentikan sesi -> hitung biaya final, catat history, tutup sesi
router.post('/:id/stop', (req, res) => {
  const { payment_status, payment_method } = req.body;
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  const tv = db.prepare('SELECT * FROM tvs WHERE id=?').get(session.tv_id);

  let amount = 0;
  let note = '';
  if (session.mode === 'bebas') {
    const { cost, seconds } = calcBebasCost(session);
    amount = cost;
    note = `Main bebas selesai (${formatDuration(seconds)}) - sudah ada transaksi awal sebesar 0`;
  } else {
    // paket: biaya sudah tercatat saat mulai, ini hanya menutup sesi (tanpa nilai tambahan)
    amount = 0;
    note = 'Sewa paket selesai';
  }

  db.prepare("UPDATE sessions SET status='finished' WHERE id=?").run(session.id);

  const status = payment_status === 'lunas' ? 'lunas' : 'belum_lunas';
  const method = paymentMethod(status, payment_method);
  db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, payment_method, note, session_id)
              VALUES (?, ?, ?, 'sewa', ?, 1, ?, ?, ?, ?, ?)`)
    .run(tv.id, tv.name, tv.ip, session.mode === 'bebas' ? 'Main Bebas (Selesai)' : 'Sewa Paket (Selesai)',
         amount, status, method, note, session.id);

  res.json({ ok: true, amount });
});

// Pause sesi
router.post('/:id/pause', (req, res) => {
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  if (session.status !== 'running') return res.status(400).json({ error: 'Sesi tidak dalam status berjalan.' });
  const now = dayjs().format('YYYY-MM-DD HH:mm:ss');
  db.prepare("UPDATE sessions SET status='paused', paused_at=? WHERE id=?").run(now, session.id);
  res.json({ ok: true });
});

// Resume sesi
router.post('/:id/resume', (req, res) => {
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  if (session.status !== 'paused') return res.status(400).json({ error: 'Sesi tidak dalam status pause.' });
  const now = dayjs();
  const pausedDuration = now.diff(dayjs(session.paused_at), 'second');
  const newTotalPaused = (session.total_paused_seconds || 0) + pausedDuration;
  // Jika mode paket, geser juga end_time agar sisa waktu tetap sama
  let newEnd = session.end_time;
  if (session.mode === 'paket') {
    newEnd = dayjs(session.end_time).add(pausedDuration, 'second').format('YYYY-MM-DD HH:mm:ss');
  }
  db.prepare("UPDATE sessions SET status='running', paused_at=NULL, total_paused_seconds=?, end_time=? WHERE id=?")
    .run(newTotalPaused, newEnd, session.id);
  res.json({ ok: true });
});

// Tambah waktu (khusus mode paket) - menambahkan durasi dari paket lain/menit manual
router.post('/:id/add-time', async (req, res) => {
  const { minutes, price, package_id, payment_status, payment_method } = req.body;
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  if (session.mode !== 'paket') return res.status(400).json({ error: 'Tambah waktu hanya untuk mode paket.' });

  const addMinutes = parseInt(minutes) || 0;
  if (addMinutes <= 0) return res.status(400).json({ error: 'Durasi tidak valid.' });
  const status = payment_status === 'lunas' ? 'lunas' : 'belum_lunas';
  const method = paymentMethod(status, payment_method);

  const newTotalPaid = (session.total_minutes_paid || 0) + addMinutes;
  const promo = calcPromoBonus(newTotalPaid, session.bonus_minutes_given || 0);
  const totalAddedDuration = addMinutes + promo.newBonusMinutes;

  const newEnd = dayjs(session.end_time).add(totalAddedDuration, 'minute').format('YYYY-MM-DD HH:mm:ss');
  db.prepare('UPDATE sessions SET end_time=?, notified_warning=0, auto_slept=0, total_minutes_paid=?, bonus_minutes_given=? WHERE id=?')
    .run(newEnd, newTotalPaid, promo.totalBonusMinutes, session.id);

  const tv = db.prepare('SELECT * FROM tvs WHERE id=?').get(session.tv_id);
  let refName = `Tambah waktu ${addMinutes} menit`;
  if (package_id) {
    const pkg = db.prepare('SELECT * FROM packages WHERE id=?').get(package_id);
    if (pkg) refName = `Tambah waktu (${pkg.name})`;
  }
  db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, payment_method, duration_minutes, note, session_id)
              VALUES (?, ?, ?, 'tambah_waktu', ?, 1, ?, ?, ?, ?, ?, ?)`)
    .run(tv.id, tv.name, tv.ip, refName, price || 0, status, method, addMinutes, `Menambahkan ${addMinutes} menit ke sesi`, session.id);

  if (promo.newBonusMinutes > 0) {
    db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, duration_minutes, note, session_id)
                VALUES (?, ?, ?, 'tambah_waktu', ?, 1, 0, 'lunas', ?, ?, ?)`)
      .run(tv.id, tv.name, tv.ip, `Promo Otomatis (gratis ${promo.newBonusMinutes} menit)`,
           promo.newBonusMinutes, `Promo otomatis: total main mencapai kelipatan ${promo.playMinutes} menit, dapat tambahan gratis ${promo.newBonusMinutes} menit`, session.id);
  }

  const bonusText = promo.newBonusMinutes > 0 ? ` Bonus promo ${promo.newBonusMinutes} menit ikut ditambahkan.` : '';
  await sendSessionNotify(
    tv,
    'Waktu Bermain Ditambah',
    `Waktu bermain ditambah ${addMinutes} menit. Sesi aktif sampai pukul ${formatClock(newEnd)}.${bonusText}`
  );

  res.json({ ok: true, new_end_time: newEnd, bonus_minutes: promo.newBonusMinutes });
});

// Ubah status pembayaran sesi yang sedang berjalan (sewa & semua item/tambah waktu terkait)
router.post('/:id/change-payment', (req, res) => {
  const { payment_status, payment_method } = req.body;
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });

  const status = payment_status === 'lunas' ? 'lunas' : 'belum_lunas';
  const method = status === 'lunas' ? (payment_method === 'qris' ? 'qris' : 'cash') : null;

  // Update semua history yang terkait dengan sesi ini yang masih belum_lunas
  // (promo dan pindah tidak perlu diubah karena sudah 0 / lunas)
  db.prepare(`
    UPDATE history SET payment_status = ?, payment_method = ?
    WHERE session_id = ? AND trx_type IN ('sewa','tambah_waktu','item')
    AND payment_status != 'lunas' OR (? = 'belum_lunas' AND payment_status = 'lunas')
  `).run(status, method, session.id, status);

  // Catat perubahan ke history sebagai audit trail
  const tv = db.prepare('SELECT * FROM tvs WHERE id=?').get(session.tv_id);
  db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, note, session_id)
              VALUES (?, ?, ?, 'sewa', 'Ubah Status Bayar', 1, 0, 'lunas', ?, ?)`)
    .run(tv.id, tv.name, tv.ip,
         `Status pembayaran diubah menjadi: ${status === 'lunas' ? 'Lunas' : 'Belum Lunas'}${method ? ` (${method.toUpperCase()})` : ''}`,
         session.id);

  res.json({ ok: true });
});

// Kurangi waktu sesi paket yang sedang berjalan
router.post('/:id/reduce-time', (req, res) => {
  const { minutes, reason } = req.body;
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  if (session.mode !== 'paket') return res.status(400).json({ error: 'Pengurangan waktu hanya untuk mode paket.' });
  if (session.status === 'finished') return res.status(400).json({ error: 'Sesi sudah selesai.' });

  const reduceMinutes = parseInt(minutes) || 0;
  if (reduceMinutes <= 0) return res.status(400).json({ error: 'Jumlah menit tidak valid.' });

  // Cek sisa waktu — tidak boleh mengurangi melebihi sisa waktu
  const remaining = remainingSeconds(session);
  const remainingMinutes = Math.floor((remaining || 0) / 60);
  if (reduceMinutes > remainingMinutes) {
    return res.status(400).json({ error: `Tidak bisa mengurangi ${reduceMinutes} menit karena sisa waktu hanya ${remainingMinutes} menit.` });
  }

  const newEnd = dayjs(session.end_time).subtract(reduceMinutes, 'minute').format('YYYY-MM-DD HH:mm:ss');
  db.prepare('UPDATE sessions SET end_time=?, notified_warning=0 WHERE id=?').run(newEnd, session.id);

  const tv = db.prepare('SELECT * FROM tvs WHERE id=?').get(session.tv_id);
  db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, note, session_id)
              VALUES (?, ?, ?, 'tambah_waktu', ?, 1, 0, 'lunas', ?, ?)`)
    .run(tv.id, tv.name, tv.ip,
         `Pengurangan waktu −${reduceMinutes} menit`,
         reason || 'Pengurangan waktu manual',
         session.id);

  res.json({ ok: true, new_end_time: newEnd, reduced_minutes: reduceMinutes });
});

// Pindah billing -> pindahkan sesi aktif ke TV lain tanpa kehilangan waktu
router.post('/:id/move', (req, res) => {
  const { target_tv_id } = req.body;
  const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan.' });

  const targetActive = db.prepare("SELECT * FROM sessions WHERE tv_id=? AND status IN ('running','paused')").get(target_tv_id);
  if (targetActive) return res.status(400).json({ error: 'TV tujuan sudah memiliki sesi aktif.' });

  const oldTv = db.prepare('SELECT * FROM tvs WHERE id=?').get(session.tv_id);
  const newTv = db.prepare('SELECT * FROM tvs WHERE id=?').get(target_tv_id);
  if (!newTv) return res.status(404).json({ error: 'TV tujuan tidak ditemukan.' });

  db.prepare('UPDATE sessions SET tv_id=? WHERE id=?').run(target_tv_id, session.id);

  db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, note, session_id)
              VALUES (?, ?, ?, 'pindah', ?, 1, 0, 'lunas', ?, ?)`)
    .run(newTv.id, newTv.name, newTv.ip,
         `Pindah dari ${oldTv.name} ke ${newTv.name}`,
         `Sesi dipindahkan dari TV ${oldTv.name} (${oldTv.ip}) ke TV ${newTv.name} (${newTv.ip})`,
         session.id);

  res.json({ ok: true });
});

module.exports = router;
