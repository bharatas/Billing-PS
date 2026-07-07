const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/', (req, res) => {
  try {
    res.json(db.prepare('SELECT * FROM packages ORDER BY platform, duration_minutes').all());
  } catch (e) {
    console.error('[packages] GET error:', e);
    res.status(500).json({ error: 'Gagal memuat paket: ' + e.message });
  }
});

router.post('/', (req, res) => {
  try {
    const { name, duration_minutes, price, platform } = req.body;
    if (!name || !duration_minutes || price == null) return res.status(400).json({ error: 'Data tidak lengkap.' });
    const info = db.prepare('INSERT INTO packages (name, duration_minutes, price, platform) VALUES (?, ?, ?, ?)').run(name, duration_minutes, price, platform || 'ps4');
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    console.error('[packages] POST error:', e);
    res.status(500).json({ error: 'Gagal menambah paket: ' + e.message });
  }
});

router.put('/:id', (req, res) => {
  try {
    const { name, duration_minutes, price, platform } = req.body;
    db.prepare('UPDATE packages SET name=?, duration_minutes=?, price=?, platform=? WHERE id=?').run(name, duration_minutes, price, platform || 'ps4', req.params.id);
    res.json({ ok: true });
  } catch (e) {
    console.error('[packages] PUT error:', e);
    res.status(500).json({ error: 'Gagal mengubah paket: ' + e.message });
  }
});

router.delete('/:id', (req, res) => {
  try {
    const packageId = req.params.id;

    // Cegah hapus jika paket masih dipakai di sesi yang SEDANG BERJALAN — menghapusnya
    // bisa merusak kalkulasi tagihan/struk sesi yang masih aktif.
    const activeUsing = db.prepare(`
      SELECT s.id FROM sessions s WHERE s.package_id = ? AND s.status IN ('running','paused')
    `).get(packageId);
    if (activeUsing) {
      return res.status(400).json({
        error: 'Paket ini sedang dipakai di sesi yang masih berjalan. Selesaikan dulu sesi tersebut sebelum menghapus paket.',
      });
    }

    // Lepaskan referensi dari sesi LAMA yang sudah selesai (finished). Ini aman karena
    // riwayat transaksi (tabel history) sudah menyimpan nama & harga paket secara terpisah
    // (denormalized), jadi tidak bergantung pada baris packages ini lagi setelah selesai.
    db.prepare(`UPDATE sessions SET package_id = NULL WHERE package_id = ? AND status = 'finished'`).run(packageId);

    const info = db.prepare('DELETE FROM packages WHERE id=?').run(packageId);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Paket tidak ditemukan (mungkin sudah terhapus sebelumnya).' });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('[packages] DELETE error:', e);
    res.status(500).json({ error: 'Gagal menghapus paket: ' + e.message });
  }
});

module.exports = router;
