const crypto = require('crypto'), bcrypt = require('bcryptjs');
const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { ent, txt, mal, esFecha, aFecha, bitacora } = require('../util');
const dir = requireRol('DIRECTOR');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/, TEL = /^\d{6,15}$/;

router.get('/', dir, wrap(async (req, res) => {
  const rol = ['DIRECTOR', 'PROFESOR', 'ALUMNO'].includes(req.query.rol) ? req.query.rol : null;
  const est = ['ACTIVO', 'INACTIVO'].includes(req.query.estado) ? req.query.estado : null;
  const q = txt(req.query.q).replace(/[%_\[\]]/g, '').slice(0, 60);
  const p = await getPool();
  const r = await p.request().input('r', sql.VarChar(20), rol).input('e', sql.VarChar(10), est).input('q', sql.NVarChar(70), q ? `%${q}%` : null).query(
    `SELECT TOP 300 u.id_usuario, r.nombre AS rol, u.dni, u.nombres, u.apellidos, u.correo, u.telefono, u.estado, u.fecha_creacion
       FROM dbo.usuario u JOIN dbo.rol r ON r.id_rol = u.id_rol
      WHERE (@r IS NULL OR r.nombre = @r) AND (@e IS NULL OR u.estado = @e)
        AND (@q IS NULL OR u.dni LIKE @q OR u.nombres LIKE @q OR u.apellidos LIKE @q OR u.correo LIKE @q)
      ORDER BY u.apellidos, u.nombres`);
  res.json(r.recordset);
}));

router.get('/:id', dir, wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Usuario no válido.');
  const p = await getPool();
  const r = await p.request().input('id', sql.Int, id).query(
    `SELECT u.id_usuario, r.nombre AS rol, u.dni, u.nombres, u.apellidos, u.correo, u.telefono, u.estado, u.fecha_creacion,
            al.codigo, al.fecha_nacimiento, al.apoderado_nombre, al.apoderado_telefono, pr.especialidad
       FROM dbo.usuario u JOIN dbo.rol r ON r.id_rol = u.id_rol
       LEFT JOIN dbo.alumno al ON al.id_usuario = u.id_usuario LEFT JOIN dbo.profesor pr ON pr.id_usuario = u.id_usuario
      WHERE u.id_usuario = @id`);
  if (!r.recordset[0]) return mal(res, 'No se encontró el usuario.', 404);
  res.json(r.recordset[0]);
}));

router.put('/:id', dir, wrap(async (req, res) => {
  const id = ent(req.params.id), b = req.body; if (!id) return mal(res, 'Usuario no válido.');
  const nom = txt(b.nombres), ape = txt(b.apellidos), cor = txt(b.correo).toLowerCase(), tel = txt(b.telefono) || null;
  if (!nom || nom.length > 80 || !ape || ape.length > 80) return mal(res, 'Escribe nombres y apellidos (máximo 80 caracteres cada uno).');
  if (!EMAIL.test(cor) || cor.length > 120) return mal(res, 'El correo no es válido.');
  if (tel && !TEL.test(tel)) return mal(res, 'El teléfono debe tener solo números (6 a 15 dígitos).');
  const nac = txt(b.fecha_nacimiento) || null, apn = txt(b.apoderado_nombre) || null, apt = txt(b.apoderado_telefono) || null, esp = txt(b.especialidad).slice(0, 80) || null;
  if (nac && !esFecha(nac)) return mal(res, 'La fecha de nacimiento no es válida (AAAA-MM-DD).');
  if (apt && !TEL.test(apt)) return mal(res, 'El teléfono del apoderado debe tener solo números.');
  const p = await getPool();
  const u = (await p.request().input('id', sql.Int, id).query('SELECT r.nombre AS rol FROM dbo.usuario u JOIN dbo.rol r ON r.id_rol = u.id_rol WHERE u.id_usuario = @id')).recordset[0];
  if (!u) return mal(res, 'No se encontró el usuario.', 404);
  await p.request().input('id', sql.Int, id).input('rol', sql.VarChar(20), u.rol).input('nom', sql.NVarChar(80), nom).input('ape', sql.NVarChar(80), ape)
    .input('cor', sql.NVarChar(120), cor).input('tel', sql.VarChar(15), tel).input('nac', sql.Date, nac ? aFecha(nac) : null)
    .input('apn', sql.NVarChar(120), apn).input('apt', sql.VarChar(15), apt).input('esp', sql.NVarChar(80), esp).query(
    `SET XACT_ABORT ON; BEGIN TRAN;
     UPDATE dbo.usuario SET nombres = @nom, apellidos = @ape, correo = @cor, telefono = @tel WHERE id_usuario = @id;
     IF @rol = 'ALUMNO' UPDATE dbo.alumno SET fecha_nacimiento = COALESCE(@nac, fecha_nacimiento), apoderado_nombre = COALESCE(@apn, apoderado_nombre),
                                              apoderado_telefono = COALESCE(@apt, apoderado_telefono) WHERE id_usuario = @id;
     IF @rol = 'PROFESOR' UPDATE dbo.profesor SET especialidad = @esp WHERE id_usuario = @id;
     COMMIT TRAN;`);
  await bitacora(p, req.user.id, 'MODIFICAR', 'usuario', id, null, { nombres: nom, apellidos: ape, correo: cor });
  res.json({ ok: true });
}));

router.post('/:id/estado', dir, wrap(async (req, res) => {
  const id = ent(req.params.id), estado = txt(req.body.estado);
  if (!id || !['ACTIVO', 'INACTIVO'].includes(estado)) return mal(res, 'Indica el estado: ACTIVO o INACTIVO.');
  if (id === req.user.id) return mal(res, 'No puedes cambiar el estado de tu propia cuenta.', 409);
  const p = await getPool();
  const u = (await p.request().input('id', sql.Int, id).query('SELECT r.nombre AS rol, u.estado FROM dbo.usuario u JOIN dbo.rol r ON r.id_rol = u.id_rol WHERE u.id_usuario = @id')).recordset[0];
  if (!u) return mal(res, 'No se encontró el usuario.', 404);
  if (u.rol === 'DIRECTOR') return mal(res, 'La cuenta del director no se puede desactivar.', 409);
  await p.request().input('id', sql.Int, id).input('e', sql.VarChar(10), estado).query('UPDATE dbo.usuario SET estado = @e WHERE id_usuario = @id');
  await bitacora(p, req.user.id, 'MODIFICAR', 'usuario', id, { estado: u.estado }, { estado });
  res.json({ ok: true });
}));

// El director genera una clave temporal y se la entrega a la persona
router.post('/:id/restablecer-clave', dir, wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Usuario no válido.');
  const p = await getPool();
  const u = (await p.request().input('id', sql.Int, id).query('SELECT r.nombre AS rol FROM dbo.usuario u JOIN dbo.rol r ON r.id_rol = u.id_rol WHERE u.id_usuario = @id')).recordset[0];
  if (!u) return mal(res, 'No se encontró el usuario.', 404);
  if (u.rol === 'DIRECTOR') return mal(res, 'La clave del director se cambia desde "Cambiar contraseña".', 409);
  const temporal = crypto.randomBytes(9).toString('base64url').slice(0, 10);
  await p.request().input('id', sql.Int, id).input('h', sql.VarChar(255), await bcrypt.hash(temporal, 10)).query('UPDATE dbo.usuario SET clave_hash = @h WHERE id_usuario = @id');
  await bitacora(p, req.user.id, 'MODIFICAR', 'usuario', id, null, { accion: 'clave restablecida' });
  res.json({ clave_temporal: temporal });
}));
module.exports = router;
