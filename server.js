const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');
const db = require('./db');

const authRoutes = require('./routes/auth');
const tvRoutes = require('./routes/tv');
const packageRoutes = require('./routes/packages');
const itemRoutes = require('./routes/items');
const sessionRoutes = require('./routes/sessions');
const historyRoutes = require('./routes/history');
const settingsRoutes = require('./routes/settings');
const webRoutes = require('./routes/web');
const { startNotifier } = require('./utils/notifier');

const app = express();
const PORT = process.env.PORT || 3000;

// Pastikan folder data/uploads ada sejak awal — ini tempat logo disimpan secara permanen
const dataUploadsDir = path.join(__dirname, 'data', 'uploads');
if (!fs.existsSync(dataUploadsDir)) fs.mkdirSync(dataUploadsDir, { recursive: true });

app.use(express.json());
app.use(session({
  secret: 'ps-billing-secret-key-local',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 12 }, // 12 jam
}));

function requireAuth(req, res, next) {
  if (req.session.userId) return next();
  return res.status(401).json({ error: 'Belum login.' });
}

app.use('/api/auth', authRoutes);
app.use('/api/web', webRoutes);

app.use('/api/tvs', requireAuth, tvRoutes);
app.use('/api/packages', requireAuth, packageRoutes);
app.use('/api/items', requireAuth, itemRoutes);
app.use('/api/sessions', requireAuth, sessionRoutes);
app.use('/api/history', requireAuth, historyRoutes);
app.use('/api/settings', requireAuth, settingsRoutes);

// Serve logo dari data/uploads/ — PERSISTEN, tidak hilang saat update zip
app.use('/data-uploads', express.static(dataUploadsDir));

// Backward compat: serve logo lama dari public/uploads/ jika masih ada
const legacyUploadsDir = path.join(__dirname, 'public', 'uploads');
if (fs.existsSync(legacyUploadsDir)) {
  app.use('/uploads', express.static(legacyUploadsDir));
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Global error handler — PENTING: tanpa ini, error tak tertangani di route manapun akan
// dikembalikan Express sebagai halaman HTML default, yang gagal di-parse sebagai JSON oleh
// frontend dan berakhir dengan pesan generik "Terjadi kesalahan." tanpa detail sama sekali.
// Dengan handler ini, pesan error ASLI selalu sampai ke pengguna dalam format JSON yang jelas.
app.use((err, req, res, next) => {
  console.error('[UNHANDLED ERROR]', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: err.message || 'Terjadi kesalahan tak terduga di server.' });
});

app.listen(PORT, () => {
  console.log(`\n=== PS BILLING SERVER ===`);
  console.log(`Berjalan di: http://localhost:${PORT}`);
  console.log(`Logo tersimpan di: ${dataUploadsDir} (persisten, tidak hilang saat update)`);
  console.log(`Pastikan 'adb' sudah terpasang & ada di PATH.`);
  console.log(`=========================\n`);
  startNotifier();
});
