const { getStore } = require('@netlify/blobs');
const DEFAULT_USERS = [{ name: 'Admin', pin: '0000', role: 'manager', active: 'yes' }];

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
    },
    body: JSON.stringify(payload)
  };
}

async function getDb() {
  const store = getStore('lead-console-data');
  const raw = await store.get('db', { type: 'json' });
  const db = raw && typeof raw === 'object' ? raw : {};
  if (!Array.isArray(db.users) || db.users.length === 0) db.users = DEFAULT_USERS;
  if (!Array.isArray(db.leads)) db.leads = [];
  if (!db.serviceSettings || typeof db.serviceSettings !== 'object') db.serviceSettings = {};
  return db;
}

async function saveDb(db) {
  const store = getStore('lead-console-data');
  await store.setJSON('db', db);
}

function safeUser(user) {
  return {
    name: String(user.name || ''),
    role: String(user.role || 'csr'),
    active: String(user.active || 'yes')
  };
}

function normalizeUser(user) {
  return {
    name: String(user.name || '').trim(),
    pin: String(user.pin || '').trim(),
    role: String(user.role || 'csr').toLowerCase() === 'manager' ? 'manager' : 'csr',
    active: String(user.active || 'yes').toLowerCase() === 'no' ? 'no' : 'yes'
  };
}

function findManager(db, name, pin) {
  return db.users.find(u =>
    String(u.name || '').trim() === String(name || '').trim() &&
    String(u.pin || '').trim() === String(pin || '').trim() &&
    String(u.role || '').toLowerCase() === 'manager' &&
    String(u.active || 'yes').toLowerCase() !== 'no'
  );
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(200, { ok: true });

  try {
    const body = event.body ? JSON.parse(event.body) : {};
    const action = body.action || 'getData';
    const db = await getDb();

    if (action === 'getData') {
      return json(200, {
        ok: true,
        leads: db.leads,
        users: db.users.map(safeUser),
        serviceSettings: db.serviceSettings
      });
    }

    if (action === 'login') {
      const name = String(body.name || '').trim();
      const pin = String(body.pin || '').trim();
      const user = db.users.find(u =>
        String(u.name || '').trim() === name &&
        String(u.pin || '').trim() === pin &&
        String(u.active || 'yes').toLowerCase() !== 'no'
      );
      if (!user) return json(401, { ok: false, error: 'Invalid login' });
      return json(200, { ok: true, user: safeUser(user) });
    }

    if (action === 'getUsersForManager') {
      const manager = findManager(db, body.name, body.pin);
      if (!manager) return json(403, { ok: false, error: 'Manager access required' });
      return json(200, { ok: true, users: db.users });
    }

    if (action === 'updateUsers') {
      const manager = findManager(db, body.name, body.pin);
      if (!manager) return json(403, { ok: false, error: 'Manager access required' });

      const users = Array.isArray(body.users) ? body.users.map(normalizeUser).filter(u => u.name && u.pin) : [];
      if (!users.length) return json(400, { ok: false, error: 'Add at least one user' });
      if (!users.some(u => u.role === 'manager' && u.active !== 'no')) {
        return json(400, { ok: false, error: 'At least one active manager is required' });
      }

      db.users = users.filter((u, i, arr) => arr.findIndex(x => x.name.toLowerCase() === u.name.toLowerCase()) === i);
      await saveDb(db);
      return json(200, { ok: true, users: db.users.map(safeUser) });
    }

    if (action === 'upsertLead') {
      const lead = body.lead;
      if (!lead || !lead.id) return json(400, { ok: false, error: 'Missing lead id' });
      const idx = db.leads.findIndex(l => l.id === lead.id);
      if (idx >= 0) db.leads[idx] = lead;
      else db.leads.unshift(lead);
      await saveDb(db);
      return json(200, { ok: true, lead });
    }

    if (action === 'deleteLead') {
      db.leads = db.leads.filter(l => l.id !== String(body.id || ''));
      await saveDb(db);
      return json(200, { ok: true });
    }

    if (action === 'updateServiceSettings') {
      db.serviceSettings = body.serviceSettings && typeof body.serviceSettings === 'object' ? body.serviceSettings : {};
      await saveDb(db);
      return json(200, { ok: true, serviceSettings: db.serviceSettings });
    }

    return json(400, { ok: false, error: 'Unknown action' });
  } catch (error) {
    console.error(error);
    return json(500, { ok: false, error: 'Server error', detail: error.message });
  }
};
