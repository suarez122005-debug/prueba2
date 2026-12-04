const router = require('express').Router();
const bcrypt = require('bcryptjs'), rateLimit = require('express-rate-limit');
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { enviar, appUrl } = require('../correo');

const limite = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, message: { error: 'Demasiadas solicitudes desde esta conexión. Intenta más tarde.' } });
const txt = v => String(v ?? '').trim();

// Pública: crear una solicitud de cuenta (queda PENDIENTE)
router.post('/', limite, wrap(async (req, res) => {
  const b = req.body, rol = txt(b.rol), dni = txt(b.dni), correo = txt(b.correo).toLowerCase();
  const e = [];
  if (!['ALUMNO', 'PROFESOR'].includes(rol)) e.push('Elige si eres alumno o profesor.');
  if (!/^\d{8}$/.test(dni)) e.push('El DNI debe tener 8 dígitos.');
  if (!txt(b.nombres) || !txt(b.apellidos)) e.push('Ingresa tus nombres y apellidos.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) e.push('Ingresa un correo válido.');
  if (txt(b.telefono) && !/^\d{6,15}$/.test(txt(b.telefono))) e.push('El teléfono solo debe tener números.');
  if (String(b.clave || '').length < 8) e.push('La contraseña debe tener al menos 8 caracteres.');
  if (rol === 'ALUMNO' && (!txt(b.fecha_nacimiento) || !txt(b.apoderado_nombre) || !/^\d{6,15}$/.test(txt(b.apoderado_telefono))))
    e.push('Completa la fecha de nacimiento y los datos del apoderado.');
  if (e.length) return res.status(400).json({ error: e.join(' ') });

  const p = await getPool();
  const dup = await p.request().input('d', sql.Char(8), dni).input('c', sql.NVarChar(120), correo)
    .query('SELECT 1 FROM dbo.usuario WHERE dni = @d OR correo = @c');
  if (dup.recordset.length) return res.status(409).json({ error: 'Ya existe una cuenta con ese DNI o correo.' });

  await p.request()
    .input('rol', sql.VarChar(10), rol).input('dni', sql.Char(8), dni)
    .input('nombres', sql.NVarChar(80), txt(b.nombres)).input('apellidos', sql.NVarChar(80), txt(b.apellidos))
    .input('correo', sql.NVarChar(120), correo).input('telefono', sql.VarChar(15), txt(b.telefono) || null)
    .input('clave', sql.VarChar(255), await bcrypt.hash(String(b.clave), 10))
    .input('nac', sql.Date, rol === 'ALUMNO' ? txt(b.fecha_nacimiento) : null)
    .input('apn', sql.NVarChar(120), rol === 'ALUMNO' ? txt(b.apoderado_nombre) : null)
    .input('apt', sql.VarChar(15), rol === 'ALUMNO' ? txt(b.apoderado_telefono) : null)
    .input('esp', sql.NVarChar(80), rol === 'PROFESOR' ? txt(b.especialidad) || null : null)
    .query(`INSERT INTO dbo.solicitud_registro (rol, dni, nombres, apellidos, correo, telefono, clave_hash,
              fecha_nacimiento, apoderado_nombre, apoderado_telefono, especialidad)
            VALUES (@rol, @dni, @nombres, @apellidos, @correo, @telefono, @clave, @nac, @apn, @apt, @esp)`);
  res.status(201).json({ ok: true });
}));

// Director
const dir = requireRol('DIRECTOR');

router.get('/', dir, wrap(async (req, res) => {
  const estado = ['PENDIENTE', 'APROBADA', 'RECHAZADA'].includes(req.query.estado) ? req.query.estado : 'PENDIENTE';
  const p = await getPool();
  const r = await p.request().input('e', sql.VarChar(10), estado).query(
    `SELECT id_solicitud, rol, dni, nombres, apellidos, correo, fecha_solicitud, estado, motivo_rechazo
       FROM dbo.solicitud_registro WHERE estado = @e ORDER BY fecha_solicitud`);
  res.json(r.recordset);
}));

router.get('/secciones', dir, wrap(async (req, res) => {
  const p = await getPool();
  const r = await p.request().query(
    `SELECT s.id_seccion, g.nombre AS grado, g.nivel, s.nombre AS seccion, a.nombre AS anio, s.capacidad,
            (SELECT COUNT(*) FROM dbo.matricula m WHERE m.id_seccion = s.id_seccion AND m.estado = 'ACTIVA') AS ocupados
       FROM dbo.seccion s JOIN dbo.grado g ON g.id_grado = s.id_grado
       JOIN dbo.anio_escolar a ON a.id_anio = s.id_anio WHERE a.estado = 'ABIERTO' ORDER BY a.nombre, g.nombre, s.nombre`);
  res.json(r.recordset);
}));

router.post('/:id/aprobar', dir, wrap(async (req, res) => {
  const p = await getPool();
  const sol = (await p.request().input('id', sql.Int, Number(req.params.id)).query('SELECT correo, nombres FROM dbo.solicitud_registro WHERE id_solicitud = @id')).recordset[0];
  const r = await p.request().input('id_solicitud', sql.Int, Number(req.params.id)).input('id_director', sql.Int, req.user.id)
    .input('id_seccion', sql.Int, req.body.id_seccion ? Number(req.body.id_seccion) : null).execute('dbo.sp_aprobar_solicitud');
  if (sol) enviar({ to: sol.correo, subject: 'Tu cuenta fue aprobada', text: `Hola ${sol.nombres}, el director aprobó tu solicitud. Ya puedes iniciar sesión con tu correo y la contraseña que registraste: ${appUrl()}` });
  res.json({ ok: true, id_usuario: r.recordset[0].id_usuario_creado });
}));

router.post('/:id/rechazar', dir, wrap(async (req, res) => {
  const p = await getPool(), motivo = txt(req.body.motivo).slice(0, 200) || null;
  const sol = (await p.request().input('id', sql.Int, Number(req.params.id)).query('SELECT correo, nombres FROM dbo.solicitud_registro WHERE id_solicitud = @id')).recordset[0];
  await p.request().input('id_solicitud', sql.Int, Number(req.params.id)).input('id_director', sql.Int, req.user.id)
    .input('motivo', sql.NVarChar(200), motivo).execute('dbo.sp_rechazar_solicitud');
  if (sol) enviar({ to: sol.correo, subject: 'Tu solicitud no fue aprobada', text: `Hola ${sol.nombres}, tu solicitud de cuenta no fue aprobada.` + (motivo ? ` Motivo: ${motivo}` : '') });
  res.json({ ok: true });
}));
module.exports = router;
