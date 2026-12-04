const { sql } = require('./db');
const ent = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const txt = v => String(v ?? '').trim();
const mal = (res, m, c = 400) => res.status(c).json({ error: m });
const esFecha = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const aFecha = s => new Date(s + 'T00:00:00Z');
// Registro de auditoría (ant y nuevo son objetos; se guardan como JSON)
async function bitacora(p, usuario, accion, tabla, id, ant, nuevo) {
  await p.request().input('u', sql.Int, usuario ?? null).input('a', sql.VarChar(10), accion).input('t', sql.VarChar(50), tabla).input('i', sql.Int, id ?? null)
    .input('x', sql.NVarChar(sql.MAX), ant ? JSON.stringify(ant) : null).input('y', sql.NVarChar(sql.MAX), nuevo ? JSON.stringify(nuevo) : null)
    .query('INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior, valor_nuevo) VALUES (@u, @a, @t, @i, @x, @y)');
}
module.exports = { ent, txt, mal, esFecha, aFecha, bitacora };
