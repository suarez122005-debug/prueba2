const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { ent, txt, mal, bitacora } = require('../util');
const dir = requireRol('DIRECTOR');

router.get('/', dir, wrap(async (req, res) => {
  const est = ['ACTIVA', 'ANULADA', 'RETIRADA'].includes(req.query.estado) ? req.query.estado : null;
  const q = txt(req.query.q).replace(/[%_\[\]]/g, '').slice(0, 60);
  const p = await getPool();
  const r = await p.request().input('a', sql.SmallInt, ent(req.query.anio)).input('s', sql.Int, ent(req.query.seccion)).input('e', sql.VarChar(10), est).input('q', sql.NVarChar(70), q ? `%${q}%` : null).query(
    `SELECT TOP 300 m.id_matricula, m.estado, m.fecha, u.dni, u.nombres, u.apellidos, al.codigo, g.nombre AS grado, g.nivel, s.nombre AS seccion, an.nombre AS anio,
            (SELECT COUNT(*) FROM dbo.cuota q WHERE q.id_matricula = m.id_matricula AND q.estado = 'PAGADA') AS cuotas_pagadas,
            (SELECT COUNT(*) FROM dbo.cuota q WHERE q.id_matricula = m.id_matricula AND q.estado = 'PENDIENTE') AS cuotas_pendientes
       FROM dbo.matricula m JOIN dbo.alumno al ON al.id_alumno = m.id_alumno JOIN dbo.usuario u ON u.id_usuario = al.id_usuario
       JOIN dbo.seccion s ON s.id_seccion = m.id_seccion JOIN dbo.grado g ON g.id_grado = s.id_grado JOIN dbo.anio_escolar an ON an.id_anio = m.id_anio
      WHERE (@a IS NULL OR m.id_anio = @a) AND (@s IS NULL OR m.id_seccion = @s) AND (@e IS NULL OR m.estado = @e)
        AND (@q IS NULL OR u.dni LIKE @q OR u.nombres LIKE @q OR u.apellidos LIKE @q)
      ORDER BY an.nombre DESC, g.nombre, s.nombre, u.apellidos`);
  res.json(r.recordset);
}));

// Alumnos activos que aún no tienen matrícula en ese año (para matricular de nuevo cada año)
router.get('/sin-matricula', dir, wrap(async (req, res) => {
  const anio = ent(req.query.anio); if (!anio) return mal(res, 'Indica el año escolar.');
  const p = await getPool();
  const r = await p.request().input('a', sql.SmallInt, anio).query(
    `SELECT al.id_alumno, u.dni, u.nombres, u.apellidos FROM dbo.alumno al JOIN dbo.usuario u ON u.id_usuario = al.id_usuario
      WHERE u.estado = 'ACTIVO' AND NOT EXISTS (SELECT 1 FROM dbo.matricula m WHERE m.id_alumno = al.id_alumno AND m.id_anio = @a) ORDER BY u.apellidos, u.nombres`);
  res.json(r.recordset);
}));

// Matricula a un alumno existente y genera sus cuotas (matrícula a 7 días y una pensión por bimestre)
router.post('/', dir, wrap(async (req, res) => {
  const al = ent(req.body.id_alumno), se = ent(req.body.id_seccion); if (!al || !se) return mal(res, 'Elige el alumno y la sección.');
  const p = await getPool();
  const r = await p.request().input('al', sql.Int, al).input('s', sql.Int, se).input('u', sql.Int, req.user.id).query(
    `SET NOCOUNT ON; SET XACT_ABORT ON;
     DECLARE @anio SMALLINT, @cap TINYINT, @estado_anio VARCHAR(10), @mm DECIMAL(8,2), @mp DECIMAL(8,2), @hoy DATE = CAST(SYSDATETIME() AS DATE), @id INT;
     SELECT @anio = s.id_anio, @cap = s.capacidad, @estado_anio = a.estado FROM dbo.seccion s JOIN dbo.anio_escolar a ON a.id_anio = s.id_anio WHERE s.id_seccion = @s;
     IF @anio IS NULL THROW 50031, 'La sección no existe.', 1;
     IF @estado_anio <> 'ABIERTO' THROW 50032, 'El año escolar de esa sección está cerrado.', 1;
     IF NOT EXISTS (SELECT 1 FROM dbo.alumno WHERE id_alumno = @al) THROW 50033, 'El alumno no existe.', 1;
     IF EXISTS (SELECT 1 FROM dbo.matricula WHERE id_alumno = @al AND id_anio = @anio) THROW 50034, 'El alumno ya tiene matrícula en ese año.', 1;
     IF (SELECT COUNT(*) FROM dbo.matricula WHERE id_seccion = @s AND estado = 'ACTIVA') >= @cap THROW 50035, 'La sección ya alcanzó su capacidad.', 1;
     SELECT @mm = monto_matricula, @mp = monto_pension FROM dbo.config_pago WHERE id_anio = @anio;
     IF @mm IS NULL THROW 50036, 'Falta configurar los montos de pago de ese año.', 1;
     BEGIN TRY
       BEGIN TRAN;
       INSERT INTO dbo.matricula (id_alumno, id_seccion, id_anio) VALUES (@al, @s, @anio);
       SET @id = SCOPE_IDENTITY();
       IF @mm > 0 INSERT INTO dbo.cuota (id_matricula, tipo, numero, monto, fecha_vencimiento) VALUES (@id, 'MATRICULA', 0, @mm, DATEADD(DAY, 7, @hoy));
       IF @mp > 0 INSERT INTO dbo.cuota (id_matricula, tipo, numero, monto, fecha_vencimiento)
         SELECT @id, 'PENSION', b.numero, @mp, CASE WHEN b.fecha_inicio < @hoy THEN @hoy ELSE b.fecha_inicio END FROM dbo.bimestre b WHERE b.id_anio = @anio AND b.fecha_fin >= @hoy;
       INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_nuevo)
       VALUES (@u, 'CREAR', 'matricula', @id, (SELECT @al AS id_alumno, @s AS id_seccion FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
       COMMIT TRAN;
       SELECT @id AS id_matricula;
     END TRY
     BEGIN CATCH
       IF @@TRANCOUNT > 0 ROLLBACK TRAN;
       THROW;
     END CATCH;`);
  res.status(201).json({ ok: true, id_matricula: r.recordset[0].id_matricula });
}));

// Cambio de sección (mismo año). No se permite si el alumno ya tiene notas
router.put('/:id/seccion', dir, wrap(async (req, res) => {
  const id = ent(req.params.id), se = ent(req.body.id_seccion); if (!id || !se) return mal(res, 'Elige la nueva sección.');
  const p = await getPool();
  await p.request().input('id', sql.Int, id).input('s', sql.Int, se).input('u', sql.Int, req.user.id).query(
    `SET NOCOUNT ON; SET XACT_ABORT ON;
     DECLARE @anio SMALLINT, @estado VARCHAR(10), @ant INT, @anio_nueva SMALLINT, @cap TINYINT;
     SELECT @anio = id_anio, @estado = estado, @ant = id_seccion FROM dbo.matricula WHERE id_matricula = @id;
     IF @anio IS NULL THROW 50037, 'La matrícula no existe.', 1;
     IF @estado <> 'ACTIVA' THROW 50038, 'Solo se puede cambiar de sección una matrícula activa.', 1;
     SELECT @anio_nueva = id_anio, @cap = capacidad FROM dbo.seccion WHERE id_seccion = @s;
     IF @anio_nueva IS NULL THROW 50031, 'La sección no existe.', 1;
     IF @anio_nueva <> @anio THROW 50039, 'La nueva sección debe ser del mismo año escolar.', 1;
     IF EXISTS (SELECT 1 FROM dbo.nota WHERE id_matricula = @id) THROW 50040, 'No se puede cambiar de sección: el alumno ya tiene notas.', 1;
     IF (SELECT COUNT(*) FROM dbo.matricula WHERE id_seccion = @s AND estado = 'ACTIVA') >= @cap THROW 50035, 'La sección ya alcanzó su capacidad.', 1;
     BEGIN TRAN;
     UPDATE dbo.matricula SET id_seccion = @s WHERE id_matricula = @id;
     INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior, valor_nuevo)
     VALUES (@u, 'MODIFICAR', 'matricula', @id, (SELECT @ant AS id_seccion FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), (SELECT @s AS id_seccion FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
     COMMIT TRAN;`);
  res.json({ ok: true });
}));

// Anula la matrícula y sus cuotas pendientes. No se permite si ya hay pagos aprobados
router.post('/:id/anular', dir, wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Matrícula no válida.');
  const p = await getPool();
  await p.request().input('id', sql.Int, id).input('u', sql.Int, req.user.id).query(
    `SET NOCOUNT ON; SET XACT_ABORT ON;
     DECLARE @estado VARCHAR(10);
     SELECT @estado = estado FROM dbo.matricula WHERE id_matricula = @id;
     IF @estado IS NULL THROW 50037, 'La matrícula no existe.', 1;
     IF @estado <> 'ACTIVA' THROW 50041, 'Esa matrícula ya no está activa.', 1;
     IF EXISTS (SELECT 1 FROM dbo.pago p JOIN dbo.cuota q ON q.id_cuota = p.id_cuota WHERE q.id_matricula = @id AND p.estado = 'APROBADO')
       THROW 50042, 'No se puede anular: ya tiene pagos aprobados.', 1;
     BEGIN TRAN;
     UPDATE dbo.matricula SET estado = 'ANULADA' WHERE id_matricula = @id;
     UPDATE p SET estado = 'RECHAZADO' FROM dbo.pago p JOIN dbo.cuota q ON q.id_cuota = p.id_cuota WHERE q.id_matricula = @id AND p.estado = 'PENDIENTE';
     UPDATE dbo.cuota SET estado = 'ANULADA' WHERE id_matricula = @id AND estado = 'PENDIENTE';
     INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior, valor_nuevo)
     VALUES (@u, 'MODIFICAR', 'matricula', @id, N'{"estado":"ACTIVA"}', N'{"estado":"ANULADA"}');
     COMMIT TRAN;`);
  res.json({ ok: true });
}));
module.exports = router;
