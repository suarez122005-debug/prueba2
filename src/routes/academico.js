const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const dir = requireRol('DIRECTOR');
const txt = v => String(v ?? '').trim();
const ent = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const NIVELES = ['INICIAL', 'PRIMARIA', 'SECUNDARIA'];
const mal = (res, m) => res.status(400).json({ error: m });

const listar = consulta => wrap(async (req, res) => { const p = await getPool(); res.json((await p.request().query(consulta)).recordset); });
// tabla y col son constantes del código (nunca vienen del usuario)
const borrar = (tabla, col) => wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Id no válido.');
  const p = await getPool();
  const r = await p.request().input('id', sql.Int, id).query(`DELETE FROM dbo.${tabla} WHERE ${col} = @id`);
  if (!r.rowsAffected[0]) return res.status(404).json({ error: 'No se encontró el registro.' });
  res.json({ ok: true });
});

router.get('/anios', dir, listar('SELECT id_anio, nombre, estado FROM dbo.anio_escolar ORDER BY nombre DESC'));
router.get('/grados', dir, listar(`SELECT id_grado, nombre, nivel FROM dbo.grado ORDER BY CASE nivel WHEN 'INICIAL' THEN 1 WHEN 'PRIMARIA' THEN 2 ELSE 3 END, nombre`));
router.get('/cursos', dir, listar('SELECT id_curso, nombre FROM dbo.curso ORDER BY nombre'));
router.get('/secciones', dir, listar(
  `SELECT s.id_seccion, g.nombre AS grado, g.nivel, s.nombre AS seccion, a.nombre AS anio, s.capacidad
     FROM dbo.seccion s JOIN dbo.grado g ON g.id_grado = s.id_grado JOIN dbo.anio_escolar a ON a.id_anio = s.id_anio
    ORDER BY a.nombre DESC, g.nombre, s.nombre`));
router.get('/profesores', dir, listar(
  `SELECT pr.id_profesor, u.nombres, u.apellidos FROM dbo.profesor pr JOIN dbo.usuario u ON u.id_usuario = pr.id_usuario
    WHERE u.estado = 'ACTIVO' ORDER BY u.apellidos, u.nombres`));
router.get('/asignaciones', dir, listar(
  `SELECT a.id_asignacion, c.nombre AS curso, g.nombre AS grado, g.nivel, s.nombre AS seccion, an.nombre AS anio, u.nombres, u.apellidos
     FROM dbo.asignacion a JOIN dbo.curso c ON c.id_curso = a.id_curso
     JOIN dbo.seccion s ON s.id_seccion = a.id_seccion JOIN dbo.grado g ON g.id_grado = s.id_grado
     JOIN dbo.anio_escolar an ON an.id_anio = s.id_anio
     JOIN dbo.profesor pr ON pr.id_profesor = a.id_profesor JOIN dbo.usuario u ON u.id_usuario = pr.id_usuario
    ORDER BY an.nombre DESC, g.nombre, s.nombre, c.nombre`));

router.post('/grados', dir, wrap(async (req, res) => {
  const nombre = txt(req.body.nombre), nivel = txt(req.body.nivel);
  if (!nombre || nombre.length > 30 || !NIVELES.includes(nivel)) return mal(res, 'Escribe el nombre del grado y elige el nivel.');
  const p = await getPool();
  await p.request().input('n', sql.NVarChar(30), nombre).input('v', sql.VarChar(12), nivel).query('INSERT INTO dbo.grado (nombre, nivel) VALUES (@n, @v)');
  res.status(201).json({ ok: true });
}));
router.post('/cursos', dir, wrap(async (req, res) => {
  const nombre = txt(req.body.nombre);
  if (!nombre || nombre.length > 80) return mal(res, 'Escribe el nombre del curso (máximo 80 caracteres).');
  const p = await getPool();
  await p.request().input('n', sql.NVarChar(80), nombre).query('INSERT INTO dbo.curso (nombre) VALUES (@n)');
  res.status(201).json({ ok: true });
}));
router.post('/secciones', dir, wrap(async (req, res) => {
  const g = ent(req.body.id_grado), a = ent(req.body.id_anio), nombre = txt(req.body.nombre), cap = req.body.capacidad === '' || req.body.capacidad == null ? 30 : ent(req.body.capacidad);
  if (!g || !a || !nombre || nombre.length > 5 || !cap || cap > 255) return mal(res, 'Elige grado y año, escribe la sección (máx. 5 caracteres) y una capacidad entre 1 y 255.');
  const p = await getPool();
  await p.request().input('g', sql.TinyInt, g).input('a', sql.SmallInt, a).input('n', sql.NVarChar(5), nombre).input('c', sql.TinyInt, cap)
    .query('INSERT INTO dbo.seccion (id_grado, id_anio, nombre, capacidad) VALUES (@g, @a, @n, @c)');
  res.status(201).json({ ok: true });
}));
router.post('/asignaciones', dir, wrap(async (req, res) => {
  const c = ent(req.body.id_curso), s = ent(req.body.id_seccion), pr = ent(req.body.id_profesor);
  if (!c || !s || !pr) return mal(res, 'Elige el curso, la sección y el profesor.');
  const p = await getPool();
  await p.request().input('c', sql.Int, c).input('s', sql.Int, s).input('p', sql.Int, pr)
    .query('INSERT INTO dbo.asignacion (id_curso, id_seccion, id_profesor) VALUES (@c, @s, @p)');
  res.status(201).json({ ok: true });
}));

router.delete('/grados/:id', dir, borrar('grado', 'id_grado'));
router.delete('/cursos/:id', dir, borrar('curso', 'id_curso'));
router.delete('/secciones/:id', dir, borrar('seccion', 'id_seccion'));
router.delete('/asignaciones/:id', dir, borrar('asignacion', 'id_asignacion'));
module.exports = router;
