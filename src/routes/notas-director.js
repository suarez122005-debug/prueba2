const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { ent, txt, mal } = require('../util');
const dir = requireRol('DIRECTOR');
const justificacion = (req, res) => { const j = txt(req.body.justificacion).slice(0, 200); if (j.length < 5) { mal(res, 'Escribe la justificación del cambio (mínimo 5 caracteres).'); return null; } return j; };

router.get('/', dir, wrap(async (req, res) => {
  const p = await getPool();
  const r = await p.request().input('a', sql.Int, ent(req.query.asignacion)).input('b', sql.Int, ent(req.query.bimestre)).input('m', sql.Int, ent(req.query.matricula)).query(
    `SELECT TOP 300 n.id_nota, n.tipo_evaluacion, n.valor, n.observacion, n.fecha_registro, n.fecha_modificacion, u.apellidos, u.nombres,
            b.numero AS bimestre, b.estado AS bimestre_estado, c.nombre AS curso
       FROM dbo.nota n JOIN dbo.matricula m ON m.id_matricula = n.id_matricula JOIN dbo.alumno al ON al.id_alumno = m.id_alumno
       JOIN dbo.usuario u ON u.id_usuario = al.id_usuario JOIN dbo.bimestre b ON b.id_bimestre = n.id_bimestre
       JOIN dbo.asignacion a ON a.id_asignacion = n.id_asignacion JOIN dbo.curso c ON c.id_curso = a.id_curso
      WHERE (@a IS NULL OR n.id_asignacion = @a) AND (@b IS NULL OR n.id_bimestre = @b) AND (@m IS NULL OR n.id_matricula = @m)
      ORDER BY c.nombre, b.numero, u.apellidos, n.tipo_evaluacion`);
  res.json(r.recordset);
}));

// Corrección con justificación. Si el bimestre está cerrado, el trigger lo impide: primero hay que reabrirlo.
router.put('/:id', dir, wrap(async (req, res) => {
  const id = ent(req.params.id), v = Number(req.body.valor), j = justificacion(req, res); if (j === null) return;
  if (!id) return mal(res, 'Nota no válida.');
  if (req.body.valor === '' || req.body.valor == null || !Number.isFinite(v) || v < 0 || v > 20) return mal(res, 'La nota debe estar entre 0 y 20.');
  const p = await getPool();
  const r = await p.request().input('id', sql.Int, id).input('v', sql.Decimal(4, 2), Math.round(v * 100) / 100).input('j', sql.NVarChar(200), j).input('u', sql.Int, req.user.id).query(
    `SET NOCOUNT ON; SET XACT_ABORT ON;
     BEGIN TRY
       BEGIN TRAN;
       DECLARE @ant DECIMAL(4,2) = (SELECT valor FROM dbo.nota WHERE id_nota = @id);
       IF @ant IS NULL THROW 50043, 'La nota no existe.', 1;
       UPDATE dbo.nota SET valor = @v WHERE id_nota = @id;
       INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior, valor_nuevo)
       VALUES (@u, 'MODIFICAR', 'nota', @id, (SELECT @ant AS valor FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), (SELECT @v AS valor, @j AS justificacion FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
       COMMIT TRAN;
     END TRY
     BEGIN CATCH
       IF @@TRANCOUNT > 0 ROLLBACK TRAN;
       THROW;
     END CATCH;`);
  res.json({ ok: true });
}));

router.delete('/:id', dir, wrap(async (req, res) => {
  const id = ent(req.params.id), j = justificacion(req, res); if (j === null) return;
  if (!id) return mal(res, 'Nota no válida.');
  const p = await getPool();
  await p.request().input('id', sql.Int, id).input('j', sql.NVarChar(200), j).input('u', sql.Int, req.user.id).query(
    `SET NOCOUNT ON; SET XACT_ABORT ON;
     BEGIN TRY
       BEGIN TRAN;
       DECLARE @ant DECIMAL(4,2) = (SELECT valor FROM dbo.nota WHERE id_nota = @id);
       IF @ant IS NULL THROW 50043, 'La nota no existe.', 1;
       DELETE FROM dbo.nota WHERE id_nota = @id;
       INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior, valor_nuevo)
       VALUES (@u, 'ELIMINAR', 'nota', @id, (SELECT @ant AS valor FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), (SELECT @j AS justificacion FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
       COMMIT TRAN;
     END TRY
     BEGIN CATCH
       IF @@TRANCOUNT > 0 ROLLBACK TRAN;
       THROW;
     END CATCH;`);
  res.json({ ok: true });
}));
module.exports = router;
