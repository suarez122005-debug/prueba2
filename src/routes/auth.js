const router = require('express').Router();
const bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'), rateLimit = require('express-rate-limit');
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const crypto = require('crypto');
const { enviar, appUrl } = require('../correo');

const limite = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: { error: 'Demasiados intentos. Espera unos minutos.' } });
const limiteCorreo = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, message: { error: 'Demasiados intentos. Intenta de nuevo más tarde.' } });
const hashToken = t => crypto.createHash('sha256').update(t).digest('hex');

router.post('/login', limite, wrap(async (req, res) => {
  const correo = String(req.body.correo || '').trim().toLowerCase(), clave = String(req.body.clave || '');
  if (!correo || !clave) return res.status(400).json({ error: 'Ingresa tu correo y contraseña.' });
  const p = await getPool();
  const malas = () => res.status(401).json({ error: 'Correo o contraseña incorrectos.' });

  const { recordset: [u] } = await p.request().input('c', sql.NVarChar(120), correo).query(
    `SELECT u.id_usuario, u.nombres, u.apellidos, u.clave_hash, u.estado, r.nombre AS rol
       FROM dbo.usuario u JOIN dbo.rol r ON r.id_rol = u.id_rol WHERE u.correo = @c`);
  if (u) {
    if (!(await bcrypt.compare(clave, u.clave_hash))) return malas();
    if (u.estado !== 'ACTIVO') return res.status(403).json({ error: 'Tu cuenta está inactiva. Consulta con el director.' });
    const nombre = `${u.nombres} ${u.apellidos}`;
    const token = jwt.sign({ id: u.id_usuario, rol: u.rol, nombre }, process.env.JWT_SECRET, { expiresIn: '8h' });
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 3600 * 1000 });
    return res.json({ rol: u.rol, nombre });
  }
  // Sin usuario: puede tener una solicitud en trámite (solo se revela si acertó la contraseña)
  const { recordset: [s] } = await p.request().input('c', sql.NVarChar(120), correo).query(
    `SELECT TOP 1 estado, motivo_rechazo, clave_hash FROM dbo.solicitud_registro WHERE correo = @c ORDER BY id_solicitud DESC`);
  if (s && s.estado !== 'APROBADA' && (await bcrypt.compare(clave, s.clave_hash))) {
    if (s.estado === 'PENDIENTE') return res.status(403).json({ error: 'Tu solicitud está pendiente de aprobación.' });
    return res.status(403).json({ error: 'Tu solicitud fue rechazada.' + (s.motivo_rechazo ? ' Motivo: ' + s.motivo_rechazo : '') });
  }
  return malas();
}));

router.post('/logout', (req, res) => { res.clearCookie('token'); res.json({ ok: true }); });
router.get('/me', requireRol(), (req, res) => res.json({ rol: req.user.rol, nombre: req.user.nombre }));

router.post('/cambiar-clave', limite, requireRol(), wrap(async (req, res) => {
  const actual = String(req.body.actual || ''), nueva = String(req.body.nueva || '');
  if (nueva.length < 8 || nueva.length > 72) return res.status(400).json({ error: 'La nueva contraseña debe tener entre 8 y 72 caracteres.' });
  if (nueva === actual) return res.status(400).json({ error: 'La nueva contraseña debe ser distinta a la actual.' });
  const p = await getPool();
  const { recordset: [u] } = await p.request().input('id', sql.Int, req.user.id).query('SELECT clave_hash FROM dbo.usuario WHERE id_usuario = @id');
  if (!u || !(await bcrypt.compare(actual, u.clave_hash))) return res.status(400).json({ error: 'La contraseña actual no es correcta.' });
  await p.request().input('id', sql.Int, req.user.id).input('h', sql.VarChar(255), await bcrypt.hash(nueva, 10))
    .query('UPDATE dbo.usuario SET clave_hash = @h WHERE id_usuario = @id');
  res.json({ ok: true });
}));

// Siempre responde igual, exista o no el correo (no revela quién tiene cuenta)
router.post('/olvide', limiteCorreo, wrap(async (req, res) => {
  const correo = String(req.body.correo || '').trim().toLowerCase();
  const respuesta = { ok: true, mensaje: 'Si el correo está registrado, te enviamos un enlace para crear una contraseña nueva. Vence en 1 hora.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return res.json(respuesta);
  const p = await getPool();
  const { recordset: [u] } = await p.request().input('c', sql.NVarChar(120), correo).query(`SELECT id_usuario, nombres FROM dbo.usuario WHERE correo = @c AND estado = 'ACTIVO'`);
  if (u) {
    const token = crypto.randomBytes(32).toString('hex');
    await p.request().input('u', sql.Int, u.id_usuario).input('h', sql.Char(64), hashToken(token)).query(
      `UPDATE dbo.token_recuperacion SET usado = 1 WHERE id_usuario = @u AND usado = 0;
       INSERT INTO dbo.token_recuperacion (id_usuario, token_hash, expira_en) VALUES (@u, @h, DATEADD(HOUR, 1, SYSDATETIME()));`);
    enviar({ to: correo, subject: 'Recupera tu contraseña', text: `Hola ${u.nombres}, crea una contraseña nueva en este enlace (vence en 1 hora): ${appUrl()}/restablecer.html?token=${token}\nSi no lo pediste, ignora este correo.` });
  }
  res.json(respuesta);
}));

router.post('/restablecer', limiteCorreo, wrap(async (req, res) => {
  const token = String(req.body.token || ''), nueva = String(req.body.nueva || '');
  if (nueva.length < 8 || nueva.length > 72) return res.status(400).json({ error: 'La nueva contraseña debe tener entre 8 y 72 caracteres.' });
  const p = await getPool();
  const { recordset: [t] } = await p.request().input('h', sql.Char(64), hashToken(token)).query(
    'SELECT TOP 1 id_token, id_usuario FROM dbo.token_recuperacion WHERE token_hash = @h AND usado = 0 AND expira_en > SYSDATETIME()');
  if (!t) return res.status(400).json({ error: 'El enlace no es válido o ya venció. Pide uno nuevo.' });
  await p.request().input('t', sql.Int, t.id_token).input('u', sql.Int, t.id_usuario).input('c', sql.VarChar(255), await bcrypt.hash(nueva, 10)).query(
    `SET XACT_ABORT ON; BEGIN TRAN;
     UPDATE dbo.usuario SET clave_hash = @c WHERE id_usuario = @u;
     UPDATE dbo.token_recuperacion SET usado = 1 WHERE id_token = @t;
     COMMIT TRAN;`);
  res.json({ ok: true });
}));
module.exports = router;
