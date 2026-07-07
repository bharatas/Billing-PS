const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');

const router = express.Router();

router.get('/status', (req, res) => {
  res.json({
    hasUser: db.hasAnyUser(),
    loggedIn: !!req.session.userId,
  });
});

router.post('/register', (req, res) => {
  if (db.hasAnyUser()) {
    return res.status(400).json({ error: 'Registrasi hanya untuk pendaftaran pertama kali.' });
  }
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username dan password wajib diisi.' });
  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run(username, hash);
  req.session.userId = info.lastInsertRowid;
  req.session.username = username;
  res.json({ ok: true });
});

router.post('/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: 'Username atau password salah.' });
  }
  req.session.userId = user.id;
  req.session.username = user.username;
  res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.post('/change-password', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Belum login.' });
  const { oldPassword, newPassword } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  if (!bcrypt.compareSync(oldPassword, user.password)) {
    return res.status(400).json({ error: 'Password lama salah.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, user.id);
  res.json({ ok: true });
});

// Verifikasi password proteksi fitur krusial (manajemen paket harga, hapus riwayat, dll)
router.post('/verify-protect', (req, res) => {
  const { password } = req.body;
  const stored = db.getSetting('protect_password');
  if (password === stored) return res.json({ ok: true });
  res.status(403).json({ ok: false, error: 'Password proteksi salah.' });
});

module.exports = router;
