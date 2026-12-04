const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { txt, mal, bitacora } = require('../util');

// Pública: la usa la página informativa del colegio
router.get('/', wrap(async (req, res) => {
  const p = await getPool();
  res.json((await p.request().query('SELECT TOP 1 nombre, mision, vision, direccion, telefono, correo FROM dbo.institucion')).recordset[0] || {});
}));
router.put('/', requireRol('DIRECTOR'), wrap(async (req, res) => {
  const b = req.body, nombre = txt(b.nombre), tel = txt(b.telefono) || null, cor = txt(b.correo) || null;
  const mision = txt(b.mision).slice(0, 4000) || null, vision = txt(b.vision).slice(0, 4000) || null, dir = txt(b.direccion).slice(0, 200) || null;
  if (!nombre || nombre.length > 150) return mal(res, 'Escribe el nombre del colegio (máximo 150 caracteres).');
  if (tel && !/^[\d\s()+-]{5,20}$/.test(tel)) return mal(res, 'El teléfono no es válido.');
  if (cor && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cor)) return mal(res, 'El correo no es válido.');
  const p = await getPool();
  await p.request().input('n', sql.NVarChar(150), nombre).input('m', sql.NVarChar(sql.MAX), mision).input('v', sql.NVarChar(sql.MAX), vision)
    .input('d', sql.NVarChar(200), dir).input('t', sql.VarChar(20), tel).input('c', sql.NVarChar(120), cor).query(
    `IF EXISTS (SELECT 1 FROM dbo.institucion) UPDATE dbo.institucion SET nombre = @n, mision = @m, vision = @v, direccion = @d, telefono = @t, correo = @c
     ELSE INSERT INTO dbo.institucion (nombre, mision, vision, direccion, telefono, correo) VALUES (@n, @m, @v, @d, @t, @c);`);
  await bitacora(p, req.user.id, 'MODIFICAR', 'institucion', 1, null, { nombre });
  res.json({ ok: true });
}));
module.exports = router;
