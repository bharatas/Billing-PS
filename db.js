const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'billing.db'));
db.exec('PRAGMA journal_mode = WAL;');

// node:sqlite (DatabaseSync) doesn't support transactions as a wrapped function like
// better-sqlite3's db.transaction(). We add a small shim so routes using
// db.transaction(fn) keep working unchanged.
db.transaction = (fn) => {
  return (...args) => {
    db.exec('BEGIN');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
};

// ---------- SCHEMA ----------
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS tvs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ip TEXT NOT NULL,
  status TEXT DEFAULT 'offline',
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  price INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT DEFAULT 'lainnya',
  price INTEGER NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tv_id INTEGER NOT NULL,
  mode TEXT NOT NULL,            -- 'paket' | 'bebas'
  package_id INTEGER,            -- null jika bebas
  start_time TEXT NOT NULL,
  end_time TEXT,                 -- target selesai (paket) - bisa diperpanjang
  paused_at TEXT,                -- jika sedang pause
  total_paused_seconds INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running', -- running, paused, finished
  rate_per_hour INTEGER,         -- untuk mode bebas, snapshot dari settings
  customer_note TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (tv_id) REFERENCES tvs(id),
  FOREIGN KEY (package_id) REFERENCES packages(id)
);

CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tv_id INTEGER,
  tv_name TEXT,
  tv_ip TEXT,
  trx_type TEXT NOT NULL,        -- 'sewa' | 'item' | 'tambah_waktu' | 'pindah'
  ref_name TEXT,                 -- nama paket / nama item
  qty INTEGER DEFAULT 1,
  amount INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT DEFAULT 'lunas', -- lunas | belum_lunas
  payment_method TEXT,                 -- cash | qris | null jika belum lunas
  duration_minutes INTEGER,            -- durasi transaksi sewa/tambah_waktu jika ada
  note TEXT,
  trx_time TEXT DEFAULT (datetime('now','localtime')),
  session_id INTEGER
);
`);

// ---------- MIGRATIONS ----------
const tvCols = db.prepare("PRAGMA table_info(tvs)").all();
if (!tvCols.some(c => c.name === 'sort_order')) {
  db.exec("ALTER TABLE tvs ADD COLUMN sort_order INTEGER DEFAULT 0");
  db.exec("UPDATE tvs SET sort_order = id WHERE sort_order IS NULL OR sort_order = 0");
}

const historyCols = db.prepare("PRAGMA table_info(history)").all();
if (!historyCols.some(c => c.name === 'payment_method')) {
  db.exec("ALTER TABLE history ADD COLUMN payment_method TEXT");
}
if (!historyCols.some(c => c.name === 'duration_minutes')) {
  db.exec("ALTER TABLE history ADD COLUMN duration_minutes INTEGER");
}

const sessionCols = db.prepare("PRAGMA table_info(sessions)").all();
if (!sessionCols.some(c => c.name === 'notified_warning')) {
  db.exec("ALTER TABLE sessions ADD COLUMN notified_warning INTEGER DEFAULT 0");
}
if (!sessionCols.some(c => c.name === 'auto_slept')) {
  db.exec("ALTER TABLE sessions ADD COLUMN auto_slept INTEGER DEFAULT 0");
}
if (!sessionCols.some(c => c.name === 'total_minutes_paid')) {
  db.exec("ALTER TABLE sessions ADD COLUMN total_minutes_paid INTEGER DEFAULT 0");
}
if (!sessionCols.some(c => c.name === 'bonus_minutes_given')) {
  db.exec("ALTER TABLE sessions ADD COLUMN bonus_minutes_given INTEGER DEFAULT 0");
}

const packageCols = db.prepare("PRAGMA table_info(packages)").all();
if (!packageCols.some(c => c.name === 'platform')) {
  db.exec("ALTER TABLE packages ADD COLUMN platform TEXT DEFAULT 'ps4'");
}

if (!tvCols.some(c => c.name === 'hdmi_input_id')) {
  db.exec("ALTER TABLE tvs ADD COLUMN hdmi_input_id TEXT DEFAULT NULL");
}
if (!tvCols.some(c => c.name === 'hdmi_input_label')) {
  db.exec("ALTER TABLE tvs ADD COLUMN hdmi_input_label TEXT DEFAULT NULL");
}
if (!tvCols.some(c => c.name === 'hdmi_input_uri')) {
  db.exec("ALTER TABLE tvs ADD COLUMN hdmi_input_uri TEXT DEFAULT NULL");
}
if (!tvCols.some(c => c.name === 'hdmi_input_component')) {
  db.exec("ALTER TABLE tvs ADD COLUMN hdmi_input_component TEXT DEFAULT NULL");
}

// ---------- DEFAULT SETTINGS ----------
const defaultSettings = {
  rental_name: 'PS Rental',
  rental_address: '-',
  rental_wa: '-',
  rental_logo: '',
  bebas_rate_per_hour: '10000',
  protect_password: '123456', // password khusus untuk fitur krusial
  theme: 'system',
  accent_color: '#6366f1',
  web_token: '',
  notify_enabled: 'true',
  notify_method: 'adb',
  notify_minutes: '5',
  notify_message: 'Waktu sewa Anda tersisa {minutes} menit lagi. Silakan tambah waktu di kasir jika ingin lanjut bermain.',
  notify_audio_enabled: 'true',
  pipup_duration_seconds: '12',
  pipup_position: '0',
  pipup_background_color: '#111827',
  pipup_title_color: '#ffffff',
  pipup_message_color: '#ffffff',
  pipup_auto_launch: 'true',
  welcome_enabled: 'false',
  welcome_media_type: 'video',
  welcome_media_url: '',
  welcome_media_width: '600',
  welcome_duration_seconds: '10',
  welcome_title: 'Selamat Datang!',
  welcome_message: 'Selamat bermain di {rental_name}!',
  autosleep_enabled: 'true',
  autosleep_grace_minutes: '0',
  promo_enabled: 'true',
  promo_play_minutes: '120',
  promo_bonus_minutes: '30',
};

const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(defaultSettings)) {
  insertSetting.run(k, v);
}

module.exports = db;

// ---------- HELPERS ----------
module.exports.getSetting = (key) => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
};

module.exports.setSetting = (key, value) => {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?').run(key, value, value);
};

module.exports.hasAnyUser = () => {
  const row = db.prepare('SELECT COUNT(*) as c FROM users').get();
  return row.c > 0;
};
