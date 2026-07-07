const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const dayjs = require('dayjs');
const db = require('../db');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

function buildQuery(q) {
  let sql = 'SELECT * FROM history WHERE 1=1';
  const params = [];

  if (q.tv_name) { sql += ' AND tv_name LIKE ?'; params.push(`%${q.tv_name}%`); }
  if (q.tv_ip) { sql += ' AND tv_ip LIKE ?'; params.push(`%${q.tv_ip}%`); }
  if (q.ref_name) { sql += ' AND ref_name LIKE ?'; params.push(`%${q.ref_name}%`); }
  if (q.trx_type) { sql += ' AND trx_type = ?'; params.push(q.trx_type); }
  if (q.payment_status) { sql += ' AND payment_status = ?'; params.push(q.payment_status); }
  if (q.date_from) { sql += ' AND date(trx_time) >= ?'; params.push(q.date_from); }
  if (q.date_to) { sql += ' AND date(trx_time) <= ?'; params.push(q.date_to); }

  sql += ' ORDER BY trx_time DESC';
  return { sql, params };
}

router.get('/', (req, res) => {
  const { sql, params } = buildQuery(req.query);
  const rows = db.prepare(sql).all(...params);

  const lunas = rows.filter(r => r.payment_status === 'lunas').reduce((a, r) => a + r.amount, 0);
  const belumLunas = rows.filter(r => r.payment_status === 'belum_lunas').reduce((a, r) => a + r.amount, 0);

  res.json({
    rows,
    summary: { total_lunas: lunas, total_belum_lunas: belumLunas, total: lunas + belumLunas, count: rows.length },
  });
});

router.put('/:id', (req, res) => {
  const { payment_status, payment_method, note } = req.body;
  const current = db.prepare('SELECT * FROM history WHERE id=?').get(req.params.id);
  if (!current) return res.status(404).json({ error: 'Riwayat tidak ditemukan.' });
  const nextStatus = payment_status || current.payment_status;
  const nextMethod = nextStatus === 'lunas' ? (payment_method || current.payment_method || 'cash') : null;
  db.prepare('UPDATE history SET payment_status = ?, payment_method = ?, note = COALESCE(?, note) WHERE id=?')
    .run(nextStatus, nextMethod, note, req.params.id);
  res.json({ ok: true });
});

// Toggle status bayar satu baris riwayat secara cepat dari tabel riwayat
router.post('/:id/toggle-payment', (req, res) => {
  const { payment_status, payment_method } = req.body;
  const pm = payment_status === 'lunas' ? (payment_method || 'cash') : null;
  db.prepare('UPDATE history SET payment_status=?, payment_method=? WHERE id=?')
    .run(payment_status, pm, req.params.id);
  res.json({ ok: true });
});

// Ubah status bayar semua item dari satu sesi sekaligus (modal selesai sesi & ubah status)
router.post('/session/:sessionId/update-payment', (req, res) => {
  const { payment_status, payment_method, trx_types } = req.body;
  const pm = payment_status === 'lunas' ? (payment_method || 'cash') : null;
  const types = Array.isArray(trx_types) && trx_types.length > 0 ? trx_types : ['sewa', 'item', 'tambah_waktu'];
  const placeholders = types.map(() => '?').join(',');
  db.prepare(`UPDATE history SET payment_status=?, payment_method=? WHERE session_id=? AND trx_type IN (${placeholders})`)
    .run(payment_status, pm, req.params.sessionId, ...types);
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM history WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// Hapus banyak / semua riwayat terfilter (dilindungi password di sisi client melalui /api/auth/verify-protect)
router.post('/bulk-delete', (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'Tidak ada data dipilih.' });
  const stmt = db.prepare('DELETE FROM history WHERE id = ?');
  const tx = db.transaction((list) => { for (const id of list) stmt.run(id); });
  tx(ids);
  res.json({ ok: true });
});

router.get('/export', (req, res) => {
  const { sql, params } = buildQuery(req.query);
  const rows = db.prepare(sql).all(...params);

  const data = rows.map(r => ({
    ID: r.id,
    'Waktu Transaksi': r.trx_time,
    'Nama TV': r.tv_name,
    'IP TV': r.tv_ip,
    'Jenis Transaksi': r.trx_type,
    'Paket/Item': r.ref_name,
    'Jumlah': r.qty,
    'Nominal': r.amount,
    'Status Bayar': r.payment_status,
    'Metode Bayar': r.payment_method || '',
    'Durasi Menit': r.duration_minutes || '',
    'Catatan': r.note,
  }));

  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Riwayat');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Disposition', `attachment; filename=riwayat-billing-${dayjs().format('YYYYMMDD-HHmmss')}.xlsx`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});

router.post('/import', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'File tidak ditemukan.' });
  try {
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws);

    const stmt = db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, payment_method, duration_minutes, note, trx_time)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const tx = db.transaction((list) => {
      for (const r of list) {
        stmt.run(
          null,
          r['Nama TV'] || null,
          r['IP TV'] || null,
          r['Jenis Transaksi'] || 'item',
          r['Paket/Item'] || '',
          r['Jumlah'] || 1,
          r['Nominal'] || 0,
          r['Status Bayar'] || 'lunas',
          r['Metode Bayar'] || null,
          r['Durasi Menit'] || null,
          r['Catatan'] || '',
          r['Waktu Transaksi'] || dayjs().format('YYYY-MM-DD HH:mm:ss')
        );
      }
    });
    tx(rows);
    res.json({ ok: true, imported: rows.length });
  } catch (e) {
    res.status(400).json({ error: 'Gagal membaca file Excel: ' + e.message });
  }
});

module.exports = router;
