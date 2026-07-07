const db = require('../db');
const adb = require('./adb');
const pipup = require('./pipup');

function getMethod() {
  const method = db.getSetting('notify_method') || 'adb';
  return method === 'pipup' ? 'pipup' : 'adb';
}

async function notify(ip, title, message) {
  if (getMethod() === 'pipup') {
    return pipup.notify(ip, title, message, {
      durationSeconds: parseInt(db.getSetting('pipup_duration_seconds')) || 12,
      position: parseInt(db.getSetting('pipup_position')) || 0,
      backgroundColor: db.getSetting('pipup_background_color') || '#111827',
      titleColor: db.getSetting('pipup_title_color') || '#ffffff',
      messageColor: db.getSetting('pipup_message_color') || '#ffffff',
    });
  }
  return adb.notify(ip, title, message);
}

module.exports = { notify, getMethod };
