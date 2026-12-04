const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const pdf = require('../pdf');
const prof = requireRol('PROFESOR'), alu = requireRol('ALUMNO');

const TIPOS = ['Examen', 'Práctica', 'Tarea', 'Participación', 'Bimestral'];
const ent = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const mal = (res, m) => res.status(400).json({ error: m });

// Devuelve la asignación solo si pertenece al profesor que inició sesión
async function miAsignacion(p, idAsignacion, idUsuario) {
  const r = await p.request().input('a', sql.Int, idAsignacion).input('u', sql.Int, idUsuario).query(
    `SELECT a.id_asignacion, a.id_seccion, s.id_anio
       FROM dbo.asignacion a JOIN dbo.profesor pr ON pr.id_profesor = a.id_profesor
       JOIN dbo.seccion s ON s.id_seccion = a.id_seccion
      WHERE a.id_asignacion = @a AND pr.id_usuario = @u`);
  return r.recordset[0] || null;
}
const ajeno = res => res.status(403).json({ error: 'Ese curso no está asignado a ti.' });

// ---------------- Profesor ----------------
router.get('/mis-asignaciones', prof, wrap(async (req, res) => {
  const p = await getPool();
  const r = await p.request().input('u', sql.Int, req.user.id).query(
    `SELECT a.id_asignacion, c.nombre AS curso, g.nombre AS grado, g.nivel, s.nombre AS seccion, an.nombre AS anio
       FROM dbo.asignacion a JOIN dbo.profesor pr ON pr.id_profesor = a.id_profesor
       JOIN dbo.curso c ON c.id_curso = a.id_curso JOIN dbo.seccion s ON s.id_seccion = a.id_seccion
       JOIN dbo.grado g ON g.id_grado = s.id_grado JOIN dbo.anio_escolar an ON an.id_anio = s.id_anio
      WHERE pr.id_usuario = @u AND an.estado = 'ABIERTO' ORDER BY an.nombre DESC, g.nombre, s.nombre, c.nombre`);
  res.json({ tipos: TIPOS, asignaciones: r.recordset });
}));

router.get('/asignacion/:id/bimestres', prof, wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Curso no válido.');
  const p = await getPool(), a = await miAsignacion(p, id, req.user.id); if (!a) return ajeno(res);
  const r = await p.request().input('y', sql.SmallInt, a.id_anio).query('SELECT id_bimestre, numero, estado FROM dbo.bimestre WHERE id_anio = @y ORDER BY numero');
  res.json(r.recordset);
}));

router.get('/asignacion/:id', prof, wrap(async (req, res) => {
  const id = ent(req.params.id), bim = ent(req.query.bimestre), tipo = String(req.query.tipo || '');
  if (!id || !bim || !TIPOS.includes(tipo)) return mal(res, 'Elige curso, bimestre y tipo de evaluación.');
  const p = await getPool(), a = await miAsignacion(p, id, req.user.id); if (!a) return ajeno(res);
  const b = await p.request().input('b', sql.Int, bim).input('y', sql.SmallInt, a.id_anio).query('SELECT estado FROM dbo.bimestre WHERE id_bimestre = @b AND id_anio = @y');
  if (!b.recordset[0]) return mal(res, 'Ese bimestre no corresponde al año de este curso.');
  const r = await p.request().input('s', sql.Int, a.id_seccion).input('a', sql.Int, id).input('b', sql.Int, bim).input('t', sql.NVarChar(30), tipo).query(
    `SELECT m.id_matricula, u.apellidos, u.nombres, n.id_nota, n.valor, n.observacion
       FROM dbo.matricula m JOIN dbo.alumno al ON al.id_alumno = m.id_alumno JOIN dbo.usuario u ON u.id_usuario = al.id_usuario
       LEFT JOIN dbo.nota n ON n.id_matricula = m.id_matricula AND n.id_asignacion = @a AND n.id_bimestre = @b AND n.tipo_evaluacion = @t
      WHERE m.id_seccion = @s AND m.estado = 'ACTIVA' ORDER BY u.apellidos, u.nombres`);
  res.json({ bimestre_estado: b.recordset[0].estado, alumnos: r.recordset });
}));

// Crea la nota o la modifica si ya existe (y deja registro en la bitácora)
router.put('/', prof, wrap(async (req, res) => {
  const b = req.body, idA = ent(b.id_asignacion), idB = ent(b.id_bimestre), idM = ent(b.id_matricula), tipo = String(b.tipo_evaluacion || '');
  const v = Number(b.valor), obs = String(b.observacion ?? '').trim().slice(0, 200) || null;
  if (!idA || !idB || !idM || !TIPOS.includes(tipo)) return mal(res, 'Faltan datos de la nota.');
  if (b.valor === '' || b.valor == null || !Number.isFinite(v) || v < 0 || v > 20) return mal(res, 'La nota debe estar entre 0 y 20.');
  const valor = Math.round(v * 100) / 100;
  const p = await getPool(), a = await miAsignacion(p, idA, req.user.id); if (!a) return ajeno(res);
  const ok = await p.request().input('b', sql.Int, idB).input('y', sql.SmallInt, a.id_anio).input('m', sql.Int, idM).input('s', sql.Int, a.id_seccion).query(
    `SELECT (SELECT COUNT(*) FROM dbo.bimestre WHERE id_bimestre = @b AND id_anio = @y) AS bim,
            (SELECT COUNT(*) FROM dbo.matricula WHERE id_matricula = @m AND id_seccion = @s AND estado = 'ACTIVA') AS mat`);
  if (!ok.recordset[0].bim) return mal(res, 'Ese bimestre no corresponde al año de este curso.');
  if (!ok.recordset[0].mat) return mal(res, 'Ese alumno no pertenece a esta sección.');
  const r = await p.request()
    .input('m', sql.Int, idM).input('a', sql.Int, idA).input('b', sql.Int, idB).input('t', sql.NVarChar(30), tipo)
    .input('v', sql.Decimal(4, 2), valor).input('o', sql.NVarChar(200), obs).input('u', sql.Int, req.user.id)
    .query(`SET NOCOUNT ON; SET XACT_ABORT ON;
      BEGIN TRY
        BEGIN TRAN;
        DECLARE @id INT, @ant DECIMAL(4,2);
        SELECT @id = id_nota, @ant = valor FROM dbo.nota WITH (UPDLOCK, HOLDLOCK)
         WHERE id_matricula = @m AND id_asignacion = @a AND id_bimestre = @b AND tipo_evaluacion = @t;
        IF @id IS NULL
        BEGIN
          INSERT INTO dbo.nota (id_matricula, id_asignacion, id_bimestre, tipo_evaluacion, valor, observacion) VALUES (@m, @a, @b, @t, @v, @o);
          SET @id = SCOPE_IDENTITY();
          INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_nuevo)
          VALUES (@u, 'CREAR', 'nota', @id, (SELECT @v AS valor, @t AS tipo_evaluacion, @m AS id_matricula, @b AS id_bimestre FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
        END
        ELSE
        BEGIN
          UPDATE dbo.nota SET valor = @v, observacion = @o WHERE id_nota = @id;
          INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior, valor_nuevo)
          VALUES (@u, 'MODIFICAR', 'nota', @id, (SELECT @ant AS valor FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), (SELECT @v AS valor FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
        END;
        COMMIT TRAN;
        SELECT @id AS id_nota;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRAN;
        THROW;
      END CATCH;`);
  res.json({ ok: true, id_nota: r.recordset[0].id_nota });
}));

router.delete('/:id', prof, wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Nota no válida.');
  const p = await getPool();
  const d = await p.request().input('id', sql.Int, id).input('u', sql.Int, req.user.id).query(
    `SELECT n.id_nota FROM dbo.nota n JOIN dbo.asignacion a ON a.id_asignacion = n.id_asignacion
       JOIN dbo.profesor pr ON pr.id_profesor = a.id_profesor WHERE n.id_nota = @id AND pr.id_usuario = @u`);
  if (!d.recordset[0]) return res.status(404).json({ error: 'No se encontró esa nota entre tus cursos.' });
  await p.request().input('id', sql.Int, id).input('u', sql.Int, req.user.id).query(
    `SET NOCOUNT ON; SET XACT_ABORT ON;
      BEGIN TRY
        BEGIN TRAN;
        DECLARE @ant DECIMAL(4,2) = (SELECT valor FROM dbo.nota WHERE id_nota = @id);
        DELETE FROM dbo.nota WHERE id_nota = @id;
        INSERT INTO dbo.bitacora (id_usuario, accion, tabla_afectada, id_registro, valor_anterior)
        VALUES (@u, 'ELIMINAR', 'nota', @id, (SELECT @ant AS valor FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
        COMMIT TRAN;
      END TRY
      BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRAN;
        THROW;
      END CATCH;`);
  res.json({ ok: true });
}));

// ---------------- Alumno ----------------
async function cargarMisNotas(p, idUsuario) {
  const h = await p.request().input('u', sql.Int, idUsuario).query(
    `SELECT TOP 1 m.id_matricula, an.nombre AS anio, g.nombre AS grado, g.nivel, s.nombre AS seccion
       FROM dbo.alumno al JOIN dbo.matricula m ON m.id_alumno = al.id_alumno AND m.estado = 'ACTIVA'
       JOIN dbo.seccion s ON s.id_seccion = m.id_seccion JOIN dbo.grado g ON g.id_grado = s.id_grado
       JOIN dbo.anio_escolar an ON an.id_anio = m.id_anio WHERE al.id_usuario = @u ORDER BY an.nombre DESC`);
  const mat = h.recordset[0];
  if (!mat) return { matricula: null, cursos: [] };
  const r = await p.request().input('m', sql.Int, mat.id_matricula).query(
    `SELECT c.nombre AS curso,
            MAX(CASE WHEN b.numero = 1 THEN pb.promedio END) AS b1, MAX(CASE WHEN b.numero = 2 THEN pb.promedio END) AS b2,
            MAX(CASE WHEN b.numero = 3 THEN pb.promedio END) AS b3, MAX(CASE WHEN b.numero = 4 THEN pb.promedio END) AS b4,
            f.promedio_final, f.condicion
       FROM dbo.matricula m JOIN dbo.asignacion a ON a.id_seccion = m.id_seccion JOIN dbo.curso c ON c.id_curso = a.id_curso
       LEFT JOIN dbo.vw_promedio_bimestral pb ON pb.id_matricula = m.id_matricula AND pb.id_asignacion = a.id_asignacion
       LEFT JOIN dbo.bimestre b ON b.id_bimestre = pb.id_bimestre
       LEFT JOIN dbo.vw_promedio_final_curso f ON f.id_matricula = m.id_matricula AND f.id_asignacion = a.id_asignacion
      WHERE m.id_matricula = @m GROUP BY c.nombre, a.id_asignacion, f.promedio_final, f.condicion ORDER BY c.nombre`);
  const { id_matricula, ...matricula } = mat;
  return { matricula, cursos: r.recordset };
}

router.get('/mis-notas', alu, wrap(async (req, res) => res.json(await cargarMisNotas(await getPool(), req.user.id))));

router.get('/boleta.pdf', alu, wrap(async (req, res) => {
  const p = await getPool(), d = await cargarMisNotas(p, req.user.id);
  if (!d.matricula) return mal(res, 'Todavía no tienes una matrícula activa.', 409);
  const a = await p.request().input('u', sql.Int, req.user.id).query('SELECT u.dni, u.nombres, u.apellidos, al.codigo FROM dbo.alumno al JOIN dbo.usuario u ON u.id_usuario = al.id_usuario WHERE u.id_usuario = @u');
  const c = await p.request().query('SELECT TOP 1 nombre FROM dbo.institucion');
  pdf.boleta(res, { colegio: c.recordset[0]?.nombre, alumno: a.recordset[0], matricula: d.matricula, cursos: d.cursos });
}));

router.get('/mis-cursos', alu, wrap(async (req, res) => {
  const p = await getPool();
  const r = await p.request().input('u', sql.Int, req.user.id).query(
    `SELECT c.nombre AS curso, up.nombres AS profesor_nombres, up.apellidos AS profesor_apellidos, g.nombre AS grado, g.nivel, s.nombre AS seccion, an.nombre AS anio
       FROM dbo.alumno al JOIN dbo.matricula m ON m.id_alumno = al.id_alumno AND m.estado = 'ACTIVA'
       JOIN dbo.asignacion a ON a.id_seccion = m.id_seccion JOIN dbo.curso c ON c.id_curso = a.id_curso
       JOIN dbo.profesor pr ON pr.id_profesor = a.id_profesor JOIN dbo.usuario up ON up.id_usuario = pr.id_usuario
       JOIN dbo.seccion s ON s.id_seccion = m.id_seccion JOIN dbo.grado g ON g.id_grado = s.id_grado JOIN dbo.anio_escolar an ON an.id_anio = m.id_anio
      WHERE al.id_usuario = @u AND an.estado = 'ABIERTO' ORDER BY c.nombre`);
  res.json(r.recordset);
}));

// Promedios de un curso del profesor: por alumno, bimestre y final
router.get('/asignacion/:id/promedios', prof, wrap(async (req, res) => {
  const id = ent(req.params.id); if (!id) return mal(res, 'Curso no válido.');
  const p = await getPool(), a = await miAsignacion(p, id, req.user.id); if (!a) return ajeno(res);
  const r = await p.request().input('s', sql.Int, a.id_seccion).input('a', sql.Int, id).query(
    `SELECT m.id_matricula, u.apellidos, u.nombres,
            MAX(CASE WHEN b.numero = 1 THEN pb.promedio END) AS b1, MAX(CASE WHEN b.numero = 2 THEN pb.promedio END) AS b2,
            MAX(CASE WHEN b.numero = 3 THEN pb.promedio END) AS b3, MAX(CASE WHEN b.numero = 4 THEN pb.promedio END) AS b4,
            f.promedio_final, f.condicion
       FROM dbo.matricula m JOIN dbo.alumno al ON al.id_alumno = m.id_alumno JOIN dbo.usuario u ON u.id_usuario = al.id_usuario
       LEFT JOIN dbo.vw_promedio_bimestral pb ON pb.id_matricula = m.id_matricula AND pb.id_asignacion = @a
       LEFT JOIN dbo.bimestre b ON b.id_bimestre = pb.id_bimestre
       LEFT JOIN dbo.vw_promedio_final_curso f ON f.id_matricula = m.id_matricula AND f.id_asignacion = @a
      WHERE m.id_seccion = @s AND m.estado = 'ACTIVA'
      GROUP BY m.id_matricula, u.apellidos, u.nombres, f.promedio_final, f.condicion ORDER BY u.apellidos, u.nombres`);
  res.json(r.recordset);
}));

module.exports = router;
