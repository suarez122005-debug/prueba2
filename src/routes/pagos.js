const crypto = require('crypto');
const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { ent, txt, mal } = require('../util');
const { enviar } = require('../correo');
const pasarela = require('../pasarela');
const pdf = require('../pdf');
const alu = requireRol('ALUMNO'), dir = requireRol('DIRECTOR');
const concepto = q => (q.tipo === 'MATRICULA' ? 'Matrícula' : `Pensión del bimestre ${q.numero}`);

// Reglas: la cuota debe existir, estar pendiente y, si es pensión, la matrícula ya debe estar pagada
async function cuotaPagable(p, idCuota, idUsuario) {
  const r = await p.request().input('c', sql.Int, idCuota).input('u', sql.Int, idUsuario ?? null).query(
    `SELECT q.id_cuota, q.tipo, q.numero, q.monto, q.estado,
            (SELECT COUNT(*) FROM dbo.cuota x WHERE x.id_matricula = q.id_matricula AND x.tipo = 'MATRICULA' AND x.estado = 'PAGADA') AS matricula_pagada
       FROM dbo.cuota q JOIN dbo.matricula m ON m.id_matricula = q.id_matricula AND m.estado = 'ACTIVA'
       JOIN dbo.alumno al ON al.id_alumno = m.id_alumno
      WHERE q.id_cuota = @c AND (@u IS NULL OR al.id_usuario = @u)`);
  const q = r.recordset[0];
  if (!q) return { status: 404, error: 'No se encontró esa cuota.' };
  if (q.estado !== 'PENDIENTE') return { status: 409, error: 'Esa cuota ya está pagada o anulada.' };
  if (q.tipo === 'PENSION' && !q.matricula_pagada) return { status: 409, error: 'Primero debes pagar la matrícula.' };
  return { q };
}
async function crearPago(p, q, metodo, prefijo) {
  const tx = prefijo + crypto.randomBytes(8).toString('hex');
  const r = await p.request().input('c', sql.Int, q.id_cuota).input('m', sql.Decimal(8, 2), q.monto).input('me', sql.VarChar(20), metodo).input('t', sql.VarChar(100), tx)
    .query(`INSERT INTO dbo.pago (id_cuota, monto, metodo, id_transaccion, estado) OUTPUT INSERTED.id_pago VALUES (@c, @m, @me, @t, 'PENDIENTE')`);
  return { id_pago: r.recordset[0].id_pago, id_transaccion: tx };
}
// Aprueba o rechaza un pago pendiente, todo en una transacción
async function resolver(p, idTx, aprobado, idUsuarioLog) {
  const r = await p.request().input('tx', sql.VarChar(100), idTx).input('ok', sql.Bit, aprobado ? 1 : 0).input('u', sql.Int, idUsuarioLog ?? null).query(
    `SET NOCOUNT ON; SET XACT_ABORT ON;
     BEGIN TRY
       BEGIN TRAN;
       DECLARE @id_pago INT, @id_cuota INT, @estado VARCHAR(10);
       SELECT @id_pago = id_pago, @id_cuota = id_cuota, @estado = estado FROM dbo.pago WITH (UPDLOCK, HOLDLOCK) WHERE id_transaccion = @tx;
       IF @id_pago IS NULL THROW 50021, 'La transacción no existe.', 1;
       IF @estado <> 'PENDIENTE' THROW 50022, 'Esa transacción ya fue procesada.', 1;
       IF @ok = 1
       BEGIN
         IF EXISTS (SELECT 1 FROM dbo.cuota WITH (UPDLOCK) WHERE id_cuota = @id_cuota AND estado <> 'PENDIENTE') THROW 50023, 'La cuota ya fue pagada o anulada.', 1;
         UPDATE dbo.pago SET estado = 'APROBADO',
                nro_comprobante = CONCAT('C-', YEAR(SYSDATETIME()), '-', RIGHT('000000' + CAST(@id_pago AS VARCHAR(10)), 6))
          WHERE id_pago = @id_pago;
         UPDATE dbo.cuota SET estado = 'PAGADA' WHERE id_cuota = @id_cuota;
       END
       ELSE UPDATE dbo.pago SET estado = 'RECHAZADO' WHERE id_pago = @id_pago;
       INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior, valor_nuevo)
       VALUES (@u, 'MODIFICAR', 'pago', @id_pago, N'{"estado":"PENDIENTE"}',
               (SELECT CASE WHEN @ok = 1 THEN 'APROBADO' ELSE 'RECHAZADO' END AS estado FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
       COMMIT TRAN;
       SELECT p.id_pago, p.estado, p.nro_comprobante, p.monto, q.tipo, q.numero, u.correo, u.nombres
         FROM dbo.pago p JOIN dbo.cuota q ON q.id_cuota = p.id_cuota JOIN dbo.matricula m ON m.id_matricula = q.id_matricula
         JOIN dbo.alumno al ON al.id_alumno = m.id_alumno JOIN dbo.usuario u ON u.id_usuario = al.id_usuario WHERE p.id_pago = @id_pago;
     END TRY
     BEGIN CATCH
       IF @@TRANCOUNT > 0 ROLLBACK TRAN;
       THROW;
     END CATCH;`);
  const pago = r.recordset[0];
  if (pago.estado === 'APROBADO') enviar({ to: pago.correo, subject: 'Pago recibido', text: `Hola ${pago.nombres}, recibimos tu pago de S/ ${Number(pago.monto).toFixed(2)} (${concepto(pago)}). Comprobante: ${pago.nro_comprobante}.` });
  const { correo, nombres, ...publico } = pago; return publico;
}

// ---------- Alumno ----------
router.get('/mi-estado', alu, wrap(async (req, res) => {
  const p = await getPool();
  const h = await p.request().input('u', sql.Int, req.user.id).query(
    `SELECT TOP 1 m.id_matricula, an.nombre AS anio, g.nombre AS grado, g.nivel, s.nombre AS seccion
       FROM dbo.alumno al JOIN dbo.matricula m ON m.id_alumno = al.id_alumno AND m.estado = 'ACTIVA'
       JOIN dbo.seccion s ON s.id_seccion = m.id_seccion JOIN dbo.grado g ON g.id_grado = s.id_grado
       JOIN dbo.anio_escolar an ON an.id_anio = m.id_anio WHERE al.id_usuario = @u ORDER BY an.nombre DESC`);
  const mat = h.recordset[0];
  if (!mat) return res.json({ matricula: null, cuotas: [], total_pagado: 0, total_pendiente: 0 });
  const r = await p.request().input('m', sql.Int, mat.id_matricula).query(
    `SELECT q.id_cuota, q.tipo, q.numero, q.monto, q.fecha_vencimiento, q.estado,
            CASE WHEN q.estado = 'PENDIENTE' AND q.fecha_vencimiento < CAST(SYSDATETIME() AS DATE) THEN 'VENCIDA' ELSE q.estado END AS estado_visible,
            (SELECT COUNT(*) FROM dbo.cuota x WHERE x.id_matricula = q.id_matricula AND x.tipo = 'MATRICULA' AND x.estado = 'PAGADA') AS matricula_pagada
       FROM dbo.cuota q WHERE q.id_matricula = @m ORDER BY CASE q.tipo WHEN 'MATRICULA' THEN 0 ELSE 1 END, q.numero`);
  const cuotas = r.recordset.map(({ matricula_pagada, ...q }) => ({ ...q, concepto: concepto(q), puede_pagar: q.estado === 'PENDIENTE' && (q.tipo === 'MATRICULA' || matricula_pagada > 0) }));
  const suma = f => cuotas.filter(f).reduce((a, q) => a + Number(q.monto), 0);
  const { id_matricula, ...matricula } = mat;
  res.json({ matricula, cuotas, total_pagado: suma(q => q.estado === 'PAGADA'), total_pendiente: suma(q => q.estado === 'PENDIENTE') });
}));

router.post('/iniciar', alu, wrap(async (req, res) => {
  const id = ent(req.body.id_cuota); if (!id) return mal(res, 'Elige la cuota que vas a pagar.');
  const p = await getPool(), v = await cuotaPagable(p, id, req.user.id); if (v.error) return mal(res, v.error, v.status);
  const pago = await crearPago(p, v.q, 'PASARELA', 'TX-');
  const cobro = await pasarela.crearCobro({ id_transaccion: pago.id_transaccion, monto: v.q.monto, descripcion: concepto(v.q) });
  res.status(201).json({ ...pago, monto: v.q.monto, concepto: concepto(v.q), url: cobro.url, simulada: !!cobro.simulada });
}));

// Solo en modo de pruebas: el alumno confirma desde la "pasarela simulada"
router.post('/pasarela/confirmar', requireRol('ALUMNO', 'DIRECTOR'), wrap(async (req, res) => {
  if (pasarela.modo() !== 'simulada') return mal(res, 'Solo disponible en modo de pruebas.', 403);
  const tx = txt(req.body.id_transaccion), resultado = txt(req.body.resultado);
  if (!tx || !['APROBADO', 'RECHAZADO'].includes(resultado)) return mal(res, 'Indica la transacción y el resultado (APROBADO o RECHAZADO).');
  const p = await getPool();
  if (req.user.rol === 'ALUMNO') {
    const d = await p.request().input('t', sql.VarChar(100), tx).input('u', sql.Int, req.user.id).query(
      `SELECT 1 AS ok FROM dbo.pago p JOIN dbo.cuota q ON q.id_cuota = p.id_cuota JOIN dbo.matricula m ON m.id_matricula = q.id_matricula
         JOIN dbo.alumno al ON al.id_alumno = m.id_alumno WHERE p.id_transaccion = @t AND al.id_usuario = @u`);
    if (!d.recordset[0]) return mal(res, 'No se encontró esa transacción.', 404);
  }
  res.json(await resolver(p, tx, resultado === 'APROBADO', req.user.id));
}));

// Aviso de una pasarela real. Firma: HMAC-SHA256 del cuerpo, en el encabezado x-firma
router.post('/webhook', wrap(async (req, res) => {
  const secreto = process.env.PASARELA_SECRETO;
  if (!secreto) return mal(res, 'Webhook no configurado.', 503);
  const firma = Buffer.from(String(req.headers['x-firma'] || '')), esperada = Buffer.from(crypto.createHmac('sha256', secreto).update(req.rawBody || '').digest('hex'));
  if (firma.length !== esperada.length || !crypto.timingSafeEqual(firma, esperada)) return mal(res, 'Firma no válida.', 401);
  const tx = txt(req.body.id_transaccion), estado = txt(req.body.estado);
  if (!tx || !['APROBADO', 'RECHAZADO'].includes(estado)) return mal(res, 'Datos no válidos.');
  res.json(await resolver(await getPool(), tx, estado === 'APROBADO', null));
}));

router.get('/historial', alu, wrap(async (req, res) => {
  const p = await getPool();
  const r = await p.request().input('u', sql.Int, req.user.id).query(
    `SELECT p.id_pago, p.monto, p.metodo, p.fecha_pago, p.estado, p.nro_comprobante, q.tipo, q.numero
       FROM dbo.pago p JOIN dbo.cuota q ON q.id_cuota = p.id_cuota JOIN dbo.matricula m ON m.id_matricula = q.id_matricula
       JOIN dbo.alumno al ON al.id_alumno = m.id_alumno WHERE al.id_usuario = @u ORDER BY p.fecha_pago DESC`);
  res.json(r.recordset.map(x => ({ ...x, concepto: concepto(x) })));
}));

// ---------- Director ----------
router.get('/cuotas', dir, wrap(async (req, res) => {
  const est = ['PENDIENTE', 'PAGADA', 'VENCIDA', 'ANULADA'].includes(req.query.estado) ? req.query.estado : null;
  const q = txt(req.query.q).replace(/[%_\[\]]/g, '').slice(0, 60), anio = ent(req.query.anio);
  const p = await getPool();
  const r = await p.request().input('e', sql.VarChar(10), est).input('q', sql.NVarChar(70), q ? `%${q}%` : null).input('a', sql.SmallInt, anio).query(
    `SELECT TOP 300 * FROM (
       SELECT q.id_cuota, q.tipo, q.numero, q.monto, q.fecha_vencimiento, u.dni, u.nombres, u.apellidos, an.nombre AS anio,
              CASE WHEN q.estado = 'PENDIENTE' AND q.fecha_vencimiento < CAST(SYSDATETIME() AS DATE) THEN 'VENCIDA' ELSE q.estado END AS estado
         FROM dbo.cuota q JOIN dbo.matricula m ON m.id_matricula = q.id_matricula JOIN dbo.anio_escolar an ON an.id_anio = m.id_anio
         JOIN dbo.alumno al ON al.id_alumno = m.id_alumno JOIN dbo.usuario u ON u.id_usuario = al.id_usuario
        WHERE (@a IS NULL OR m.id_anio = @a) AND (@q IS NULL OR u.dni LIKE @q OR u.nombres LIKE @q OR u.apellidos LIKE @q)) t
      WHERE (@e IS NULL OR t.estado = @e) ORDER BY t.fecha_vencimiento, t.apellidos`);
  res.json(r.recordset.map(x => ({ ...x, concepto: concepto(x) })));
}));

// Pago en ventanilla (efectivo o transferencia)
router.post('/manual', dir, wrap(async (req, res) => {
  const id = ent(req.body.id_cuota), metodo = txt(req.body.metodo);
  if (!id || !['EFECTIVO', 'TRANSFERENCIA'].includes(metodo)) return mal(res, 'Elige la cuota y el método (EFECTIVO o TRANSFERENCIA).');
  const p = await getPool(), v = await cuotaPagable(p, id, null); if (v.error) return mal(res, v.error, v.status);
  const pago = await crearPago(p, v.q, metodo, 'MAN-');
  res.status(201).json(await resolver(p, pago.id_transaccion, true, req.user.id));
}));

router.get('/:id/comprobante.pdf', requireRol('ALUMNO', 'DIRECTOR'), wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Pago no válido.');
  const p = await getPool();
  const r = await p.request().input('id', sql.Int, id).query(
    `SELECT p.monto, p.metodo, p.fecha_pago, p.nro_comprobante, p.estado, q.tipo, q.numero, u.id_usuario, u.dni, u.nombres, u.apellidos, an.nombre AS anio
       FROM dbo.pago p JOIN dbo.cuota q ON q.id_cuota = p.id_cuota JOIN dbo.matricula m ON m.id_matricula = q.id_matricula
       JOIN dbo.anio_escolar an ON an.id_anio = m.id_anio JOIN dbo.alumno al ON al.id_alumno = m.id_alumno
       JOIN dbo.usuario u ON u.id_usuario = al.id_usuario WHERE p.id_pago = @id`);
  const d = r.recordset[0];
  if (!d || (req.user.rol === 'ALUMNO' && d.id_usuario !== req.user.id)) return mal(res, 'No se encontró ese pago.', 404);
  if (d.estado !== 'APROBADO') return mal(res, 'Solo los pagos aprobados tienen comprobante.', 409);
  const c = await p.request().query('SELECT TOP 1 nombre FROM dbo.institucion');
  pdf.comprobante(res, { ...d, concepto: concepto(d), colegio: c.recordset[0]?.nombre });
}));
module.exports = router;
