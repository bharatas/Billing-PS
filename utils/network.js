const os = require('os');

// Mendeteksi alamat IP lokal (LAN) komputer server — dipakai untuk membangun URL
// media welcome yang bisa diakses TV di jaringan yang sama (bukan "localhost",
// karena TV adalah perangkat terpisah yang tidak bisa mengakses localhost komputer server).
function getLocalIp() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        candidates.push({ name, address: iface.address });
      }
    }
  }

  if (candidates.length === 0) return '127.0.0.1';

  // Prioritaskan interface WiFi/Ethernet umum, hindari interface virtual (Docker, VPN, dsb)
  const preferred = candidates.find(c =>
    /wi-?fi|wlan|en0|eth/i.test(c.name) && !/docker|veth|virbr|vmnet/i.test(c.name)
  );
  return (preferred || candidates[0]).address;
}

module.exports = { getLocalIp };
