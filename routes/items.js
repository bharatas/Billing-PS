const express = require('express');
const db = require('../db');

const router = express.Router();

function paymentMethod(status, method) {
  if (status !== 'lunas') return null;
  return method === 'qris' ? 'qris' : 'cash';
}

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT * FROM items ORDER BY name').all());
});

router.post('/', (req, res) => {
  const { name, category, price, stock } = req.body;
  if (!name || price == null) return res.status(400).json({ error: 'Data tidak lengkap.' });
  const info = db.prepare('INSERT INTO items (name, category, price, stock) VALUES (?, ?, ?, ?)')
    .run(name, category || 'lainnya', price, stock || 0);
  res.json({ id: info.lastInsertRowid });
});

router.put('/:id', (req, res) => {
  const { name, category, price, stock } = req.body;
  db.prepare('UPDATE items SET name=?, category=?, price=?, stock=? WHERE id=?')
    .run(name, category, price, stock, req.params.id);
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  try {
    const info = db.prepare('DELETE FROM items WHERE id=?').run(req.params.id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Item tidak ditemukan (mungkin sudah terhapus sebelumnya).' });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('[items] DELETE error:', e);
    res.status(500).json({ error: 'Gagal menghapus item: ' + e.message });
  }
});

// Jual item -> kurangi stok + catat ke history, opsional terkait sesi/tv aktif
router.post('/:id/sell', (req, res) => {
  const { qty, tv_id, payment_status, payment_method } = req.body;
  const item = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id);
  if (!item) return res.status(404).json({ error: 'Item tidak ditemukan.' });
  const q = parseInt(qty) || 1;
  if (item.stock < q) return res.status(400).json({ error: 'Stok tidak cukup.' });

  db.prepare('UPDATE items SET stock = stock - ? WHERE id=?').run(q, item.id);

  let tv = null;
  if (tv_id) tv = db.prepare('SELECT * FROM tvs WHERE id=?').get(tv_id);
  const activeSession = tv_id
    ? db.prepare("SELECT * FROM sessions WHERE tv_id=? AND status IN ('running','paused') ORDER BY id DESC LIMIT 1").get(tv_id)
    : null;

  const amount = item.price * q;
  const status = payment_status === 'belum_lunas' ? 'belum_lunas' : 'lunas';
  const method = paymentMethod(status, payment_method);
  db.prepare(`INSERT INTO history (tv_id, tv_name, tv_ip, trx_type, ref_name, qty, amount, payment_status, payment_method, note, session_id)
              VALUES (?, ?, ?, 'item', ?, ?, ?, ?, ?, ?, ?)`)
    .run(tv ? tv.id : null, tv ? tv.name : null, tv ? tv.ip : null, item.name, q, amount, status, method, 'Penjualan item POS', activeSession ? activeSession.id : null);

  res.json({ ok: true, amount });
});

module.exports = router;
