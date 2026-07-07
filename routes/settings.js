const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const db = require('../db');
const { getLocalIp } = require('../utils/network');

const router = express.Router();

// ── PENTING: simpan logo di folder data/ (sama dengan database)
// folder data/ TIDAK pernah ditimpa saat update zip, sehingga logo tetap ada setelah restart.
// Berbeda dengan public/uploads/ yang ikut tertimpa saat project di-update.
const uploadDir = path.join(__dirname, '..', 'data', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

// Migrasi otomatis: pindahkan logo lama dari public/uploads ke data/uploads
const oldUploadDir = path.join(__dirname, '..', 'public', 'uploads');
try {
  if (fs.existsSync(oldUploadDir)) {
    const oldFiles = fs.readdirSync(oldUploadDir);
    for (const f of oldFiles) {
      const src = path.join(oldUploadDir, f);
      const dst = path.join(uploadDir, f);
      if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
    }
  }
} catch (e) { /* abaikan error migrasi */ }

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    cb(null, `logo-${Date.now()}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/^image\/(png|jpe?g|webp|gif|svg\+xml)$/.test(file.mimetype)) {
      return cb(new Error('File logo harus berupa gambar (PNG/JPG/WEBP).'));
    }
    cb(null, true);
  },
});

const KEYS = [
  'rental_name', 'rental_address', 'rental_wa', 'rental_logo',
  'bebas_rate_per_hour', 'theme', 'accent_color', 'protect_password', 'web_token',
  'notify_enabled', 'notify_method', 'notify_minutes', 'notify_message',
  'notify_audio_enabled', 'pipup_duration_seconds', 'pipup_position',
  'pipup_background_color', 'pipup_title_color', 'pipup_message_color', 'pipup_auto_launch',
  'welcome_enabled', 'welcome_media_type', 'welcome_media_url', 'welcome_media_width',
  'welcome_duration_seconds', 'welcome_title', 'welcome_message',
  'autosleep_enabled', 'autosleep_grace_minutes',
  'promo_enabled', 'promo_play_minutes', 'promo_bonus_minutes',
];

router.get('/', (req, res) => {
  const result = {};
  for (const k of KEYS) result[k] = db.getSetting(k);
  res.json(result);
});

router.post('/', (req, res) => {
  for (const k of Object.keys(req.body)) {
    if (KEYS.includes(k)) db.setSetting(k, String(req.body[k]));
  }
  res.json({ ok: true });
});

router.post('/generate-token', (req, res) => {
  const token = crypto.randomBytes(16).toString('hex');
  db.setSetting('web_token', token);
  res.json({ token });
});

router.post('/logo', upload.single('logo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'File logo tidak ditemukan.' });

  // Hapus logo lama agar tidak menumpuk
  const oldLogo = db.getSetting('rental_logo');
  if (oldLogo) {
    const oldFilename = path.basename(oldLogo);
    const oldPath = path.join(uploadDir, oldFilename);
    try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch (e) {}
  }

  // Simpan path baru — pakai prefix /data-uploads/ agar tidak konflik dengan /uploads/ lama
  const logoPath = `/data-uploads/${req.file.filename}`;
  db.setSetting('rental_logo', logoPath);
  res.json({ ok: true, logo: logoPath });
});

// Hapus logo
router.delete('/logo', (req, res) => {
  const oldLogo = db.getSetting('rental_logo');
  if (oldLogo) {
    const oldFilename = path.basename(oldLogo);
    const oldPath = path.join(uploadDir, oldFilename);
    try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch (e) {}
  }
  db.setSetting('rental_logo', '');
  res.json({ ok: true });
});

// ── Upload untuk media Welcome Screen (video/gambar) — disimpan di folder yang sama
// (data/uploads/), sehingga otomatis persisten dan bisa langsung diakses TV di jaringan
// lokal yang sama tanpa perlu hosting eksternal.
const welcomeStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.mp4';
    cb(null, `welcome-${Date.now()}${ext}`);
  },
});
const uploadWelcome = multer({
  storage: welcomeStorage,
  limits: { fileSize: 100 * 1024 * 1024 }, // maks 100MB — cukup untuk video welcome singkat
  fileFilter: (req, file, cb) => {
    const okType = /^(video\/(mp4|webm|ogg)|image\/(png|jpe?g|webp|gif))$/.test(file.mimetype);
    if (!okType) return cb(new Error('File harus berupa video (MP4/WEBM) atau gambar (PNG/JPG/WEBP/GIF).'));
    cb(null, true);
  },
});

// Info alamat IP lokal server — dipakai frontend untuk menampilkan alamat yang akan
// diakses TV, dan sebagai basis membangun URL absolut file yang diupload.
router.get('/network-info', (req, res) => {
  res.json({ local_ip: getLocalIp(), port: process.env.PORT || 3000 });
});

router.post('/welcome-media', uploadWelcome.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'File tidak ditemukan.' });

  // Hapus file welcome lama agar tidak menumpuk (kecuali jika URL lama adalah link eksternal)
  const oldUrl = db.getSetting('welcome_media_url');
  if (oldUrl && oldUrl.includes('/data-uploads/')) {
    const oldFilename = path.basename(oldUrl);
    const oldPath = path.join(uploadDir, oldFilename);
    try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch (e) {}
  }

  // PENTING: harus URL ABSOLUT (http://IP:PORT/...), bukan path relatif — karena yang
  // mengambil file ini adalah TV (perangkat terpisah di jaringan), bukan browser yang
  // sedang membuka halaman ini. Path relatif seperti "/data-uploads/xxx.mp4" tidak akan
  // bisa di-resolve oleh TV karena TV tidak tahu "asal" server ini.
  const localIp = getLocalIp();
  const port = process.env.PORT || 3000;
  const fullUrl = `http://${localIp}:${port}/data-uploads/${req.file.filename}`;

  db.setSetting('welcome_media_url', fullUrl);
  // Auto-set jenis media berdasarkan tipe file yang diupload
  const mediaType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
  db.setSetting('welcome_media_type', mediaType);

  res.json({ ok: true, url: fullUrl, media_type: mediaType, local_ip: localIp });
});

router.delete('/welcome-media', (req, res) => {
  const oldUrl = db.getSetting('welcome_media_url');
  if (oldUrl && oldUrl.includes('/data-uploads/')) {
    const oldFilename = path.basename(oldUrl);
    const oldPath = path.join(uploadDir, oldFilename);
    try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch (e) {}
  }
  db.setSetting('welcome_media_url', '');
  res.json({ ok: true });
});

module.exports = router;
module.exports.uploadDir = uploadDir;
