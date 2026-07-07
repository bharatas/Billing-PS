const express = require('express');
const db = require('../db');

const router = express.Router();

// Ringkasan laporan pendapatan via token akses aman (tanpa login)
router.get('/summary', (req, res) => {
  const { token } = req.query;
  const validToken = db.getSetting('web_token');
  if (!validToken || token !== validToken) {
    return res.status(403).json({ error: 'Token akses tidak valid.' });
  }
  const rows = db.prepare('SELECT * FROM history ORDER BY trx_time DESC LIMIT 500').all();
  const lunas = rows.filter(r => r.payment_status === 'lunas').reduce((a, r) => a + r.amount, 0);
  const belumLunas = rows.filter(r => r.payment_status === 'belum_lunas').reduce((a, r) => a + r.amount, 0);
  const rentalName = db.getSetting('rental_name');
  res.json({
    rental_name: rentalName,
    summary: { total_lunas: lunas, total_belum_lunas: belumLunas, total: lunas + belumLunas, count: rows.length },
    rows,
  });
});

module.exports = router;
