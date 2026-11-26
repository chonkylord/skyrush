// Custom Maps API — each signed-in user gets 2 map slots (slot 1 and slot 2)
// that can be saved as drafts or published to the shared Custom Maps browser.
//
// GET    /api/maps                   -> { maps: [...published], mine: [...user's 0..2 slots] }
// GET    /api/maps?q=<query>         -> filtered published maps + mine
// GET    /api/maps?id=<id>           -> { map: ... | null }
// POST   /api/maps { slot, name, difficulty, published, verified, data } -> { map }
// POST   /api/maps { action: 'publish', slot, published }                -> { map }
// POST   /api/maps { action: 'delete', slot }                            -> { deleted: true }
// POST   /api/maps { action: 'play', id }                                -> { ok: true }
// DELETE /api/maps?slot=1|2                                              -> { deleted: true }
import { randomBytes } from 'node:crypto';
import { db, ensureSchema } from './_lib/db.js';
import { handle, send, readJson, currentUser } from './_lib/auth.js';

const MAP_ID_RE = /^cm_[a-z0-9]{6,20}$/;
const DIFFICULTIES = new Set(['Easy', 'Medium', 'Hard', 'Extreme']);
const THEMES = new Set(['meadow', 'canyon', 'funk', 'samosa', 'africanium', 'gymbros', 'border', 'finalmatushka', 'neon', 'custom']);
const DECORS = new Set(['none', 'funk', 'samosa', 'africanium', 'gymbros', 'border', 'finalmatushka']);
const PROP_TYPES = new Set(['tree', 'palm', 'rock', 'arch', 'tower', 'flag', 'ring', 'house', 'cactus', 'crystal']);

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const round2 = (n) => Math.round(n * 100) / 100;
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);

function validateCustomTheme(ct) {
  if (!ct || typeof ct !== 'object') return null;
  const out = {};
  for (const k of ['skyTop', 'skyBot', 'ground', 'road', 'accent']) {
    const v = ct[k];
    if (!Number.isInteger(v) || v < 0 || v > 0xffffff) return null;
    out[k] = v;
  }
  return out;
}

function validateData(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'Missing map data.' };
  const width = finite(raw.width) ? clamp(round2(raw.width), 8, 20) : 13;
  const theme = typeof raw.theme === 'string' && THEMES.has(raw.theme) ? raw.theme : 'meadow';
  const music = 'custom';
  const decor = typeof raw.decor === 'string' && DECORS.has(raw.decor) ? raw.decor : 'none';
  const customTheme = theme === 'custom' ? validateCustomTheme(raw.customTheme) : null;

  if (!Array.isArray(raw.nodes) || raw.nodes.length < 4 || raw.nodes.length > 100) {
    return { error: 'A map needs between 4 and 100 track nodes.' };
  }

  const nodes = [];
  for (let i = 0; i < raw.nodes.length; i++) {
    const n = raw.nodes[i];
    if (!n || typeof n !== 'object') return { error: `Invalid node #${i + 1}.` };
    if (!finite(n.x) || !finite(n.y) || !finite(n.z)) return { error: `Node #${i + 1} has invalid coordinates.` };
    const clean = {
      x: round2(clamp(n.x, -650, 650)),
      y: round2(clamp(n.y, 12, 180)),
      z: round2(clamp(n.z, -650, 650)),
      bank: finite(n.bank) ? round2(clamp(n.bank, -45, 45)) : 0,
      gap: i > 0 && i < raw.nodes.length - 1 ? !!n.gap : false,
      cp: i > 0 ? !!n.cp : false,
    };
    if (finite(n.inX) && finite(n.inY) && finite(n.inZ)) {
      clean.inX = round2(clamp(n.inX, -180, 180));
      clean.inY = round2(clamp(n.inY, -100, 100));
      clean.inZ = round2(clamp(n.inZ, -180, 180));
    }
    if (finite(n.outX) && finite(n.outY) && finite(n.outZ)) {
      clean.outX = round2(clamp(n.outX, -180, 180));
      clean.outY = round2(clamp(n.outY, -100, 100));
      clean.outZ = round2(clamp(n.outZ, -180, 180));
    }
    if (n.broken) clean.broken = true;
    nodes.push(clean);
  }

  const props = [];
  if (Array.isArray(raw.props)) {
    for (let i = 0; i < Math.min(raw.props.length, 60); i++) {
      const p = raw.props[i];
      if (!p || typeof p !== 'object' || !PROP_TYPES.has(p.type)) continue;
      if (!finite(p.x) || !finite(p.y) || !finite(p.z)) continue;
      props.push({
        type: p.type,
        x: round2(clamp(p.x, -650, 650)),
        y: round2(clamp(p.y, -20, 190)),
        z: round2(clamp(p.z, -650, 650)),
        rot: finite(p.rot) ? round2(clamp(p.rot, -6.3, 6.3)) : 0,
        scale: finite(p.scale) ? round2(clamp(p.scale, 0.4, 3.5)) : 1,
      });
    }
  }

  const cleanData = { version: 1, width, theme, music, decor, nodes, props };
  if (customTheme) cleanData.customTheme = customTheme;
  if (JSON.stringify(cleanData).length > 64_000) {
    return { error: 'Map data is too large.' };
  }
  return { data: cleanData };
}

const serialize = (r) => ({
  id: r.id,
  slot: Number(r.slot),
  author: r.username,
  authorId: String(r.user_id),
  name: r.name,
  difficulty: r.difficulty,
  published: !!r.published,
  verified: !!r.verified,
  plays: Number(r.plays || 0),
  data: r.data,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export default handle(async (req, res) => {
  await ensureSchema();
  const sql = db();
  const url = new URL(req.url, 'http://x');
  const params = url.searchParams;

  if (req.method === 'GET') {
    const user = await currentUser(req).catch(() => null);
    const id = params.get('id');
    if (id) {
      if (!MAP_ID_RE.test(id)) return send(res, 400, { error: 'Bad map id.' });
      const rows = await sql`
        SELECT m.*, u.username
        FROM custom_maps m JOIN users u ON u.id = m.user_id
        WHERE m.id = ${id}`;
      const r = rows[0];
      if (!r || (!r.published && (!user || String(r.user_id) !== user.id))) {
        return send(res, 200, { map: null });
      }
      return send(res, 200, { map: serialize(r) });
    }

    const q = (params.get('q') || '').trim().slice(0, 40);
    const limit = clamp(Number.parseInt(params.get('limit'), 10) || 60, 1, 100);
    const pattern = '%' + likeEscape(q.toLowerCase()) + '%';

    const [pubRows, myRows] = await Promise.all([
      q
        ? sql`
            SELECT m.*, u.username
            FROM custom_maps m JOIN users u ON u.id = m.user_id
            WHERE m.published = true
              AND (lower(m.name) LIKE ${pattern} OR lower(u.username) LIKE ${pattern})
            ORDER BY m.updated_at DESC
            LIMIT ${limit}`
        : sql`
            SELECT m.*, u.username
            FROM custom_maps m JOIN users u ON u.id = m.user_id
            WHERE m.published = true
            ORDER BY m.updated_at DESC
            LIMIT ${limit}`,
      user
        ? sql`
            SELECT m.*, u.username
            FROM custom_maps m JOIN users u ON u.id = m.user_id
            WHERE m.user_id = ${user.id}
            ORDER BY m.slot ASC`
        : Promise.resolve([]),
    ]);

    return send(res, 200, {
      maps: pubRows.map(serialize),
      mine: myRows.map(serialize),
    });
  }

  if (req.method === 'DELETE') {
    const user = await currentUser(req);
    if (!user) return send(res, 401, { error: 'Sign in to delete a map.' });
    const slot = Number.parseInt(params.get('slot'), 10);
    if (slot !== 1 && slot !== 2) return send(res, 400, { error: 'Slot must be 1 or 2.' });
    const removed = await sql`
      DELETE FROM custom_maps WHERE user_id = ${user.id} AND slot = ${slot}
      RETURNING id`;
    if (removed[0]) {
      await sql`DELETE FROM best_times WHERE track_id = ${removed[0].id}`;
    }
    return send(res, 200, { deleted: !!removed[0] });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return send(res, 405, { error: 'Method not allowed' });
  }

  const body = readJson(req);
  if (!body) return send(res, 415, { error: 'Expected a JSON body' });

  // Public play counter increment
  if (body.action === 'play') {
    const id = typeof body.id === 'string' ? body.id : '';
    if (!MAP_ID_RE.test(id)) return send(res, 400, { error: 'Bad map id.' });
    await sql`UPDATE custom_maps SET plays = plays + 1 WHERE id = ${id} AND published = true`;
    return send(res, 200, { ok: true });
  }

  const user = await currentUser(req);
  if (!user) return send(res, 401, { error: 'Sign in to save or publish custom maps.' });

  const slot = Number(body.slot);
  if (slot !== 1 && slot !== 2) {
    return send(res, 400, { error: 'Each player can build up to 2 maps (slot 1 or 2).' });
  }

  if (body.action === 'delete') {
    const removed = await sql`
      DELETE FROM custom_maps WHERE user_id = ${user.id} AND slot = ${slot}
      RETURNING id`;
    if (removed[0]) {
      await sql`DELETE FROM best_times WHERE track_id = ${removed[0].id}`;
    }
    return send(res, 200, { deleted: !!removed[0] });
  }

  if (body.action === 'publish') {
    const published = !!body.published;
    const rows = await sql`
      UPDATE custom_maps
      SET published = ${published}, updated_at = now()
      WHERE user_id = ${user.id} AND slot = ${slot}
      RETURNING *, ${user.username}::text AS username`;
    if (!rows[0]) return send(res, 404, { error: 'Save your map first before publishing.' });
    return send(res, 200, { map: serialize(rows[0]) });
  }

  // Save / update slot (1 or 2)
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > 36) {
    return send(res, 400, { error: 'Map name must be 2–36 characters.' });
  }
  const difficulty = typeof body.difficulty === 'string' && DIFFICULTIES.has(body.difficulty)
    ? body.difficulty
    : 'Medium';
  const published = !!body.published;
  const verified = !!body.verified;

  const validated = validateData(body.data);
  if (validated.error) return send(res, 400, { error: validated.error });

  const newId = 'cm_' + randomBytes(5).toString('hex');
  const rows = await sql`
    INSERT INTO custom_maps (id, user_id, slot, name, difficulty, published, verified, data, updated_at)
    VALUES (${newId}, ${user.id}, ${slot}, ${name}, ${difficulty}, ${published}, ${verified}, ${JSON.stringify(validated.data)}::jsonb, now())
    ON CONFLICT (user_id, slot) DO UPDATE
      SET name = EXCLUDED.name,
          difficulty = EXCLUDED.difficulty,
          published = EXCLUDED.published,
          verified = EXCLUDED.verified,
          data = EXCLUDED.data,
          updated_at = now()
    RETURNING *, ${user.username}::text AS username`;

  return send(res, 200, { map: serialize(rows[0]) });
});
