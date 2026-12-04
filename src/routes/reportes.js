const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { ent } = require('../util');
const dir = requireRol('DIRECTOR');

// Cifras del panel del director
router.get('/resumen', dir, wrap(async (req, res) => {
  const p = await getPool();
  const r = await p.request().query(
    `SELECT (SELECT COUNT(*) FROM dbo.matricula m JOIN dbo.anio_escolar a ON a.id_anio = m.id_anio WHERE m.estado = 'ACTIVA' AND a.estado = 'ABIERTO') AS alumnos_matriculados,
            (SELECT COUNT(*) FROM dbo.profesor pr JOIN dbo.usuario u ON u.id_usuario = pr.id_usuario WHERE u.estado = 'ACTIVO') AS profesores_activos,
            (SELECT COUNT(*) FROM dbo.solicitud_registro WHERE estado = 'PENDIENTE') AS solicitudes_pendientes,
            (SELECT COUNT(*) FROM dbo.cuota WHERE estado = 'PENDIENTE') AS cuotas_pendientes,
            (SELECT COUNT(*) FROM dbo.cuota WHERE estado = 'PENDIENTE' AND fecha_vencimiento < CAST(SYSDATETIME() AS DATE)) AS cuotas_vencidas,
            (SELECT ISNULL(SUM(monto), 0) FROM dbo.pago WHERE estado = 'APROBADO') AS total_recaudado,
            (SELECT CAST(AVG(CAST(promedio AS DECIMAL(5,2))) AS DECIMAL(4,2)) FROM dbo.vw_promedio_bimestral) AS promedio_general`);
  res.json(r.recordset[0]);
}));

// Promedio por bimestre, promedio final y aprobados de cada curso y sección
router.get('/promedios', dir, wrap(async (req, res) => {
  const p = await getPool();
  const r = await p.request().input('a', sql.SmallInt, ent(req.query.anio)).input('s', sql.Int, ent(req.query.seccion)).query(
    `SELECT an.nombre AS anio, g.nombre AS grado, g.nivel, s.nombre AS seccion, c.nombre AS curso,
            x.b1, x.b2, x.b3, x.b4, y.promedio_final, ISNULL(y.aprobados, 0) AS aprobados, ISNULL(y.calificados, 0) AS calificados
       FROM dbo.asignacion a JOIN dbo.seccion s ON s.id_seccion = a.id_seccion JOIN dbo.grado g ON g.id_grado = s.id_grado
       JOIN dbo.anio_escolar an ON an.id_anio = s.id_anio JOIN dbo.curso c ON c.id_curso = a.id_curso
       OUTER APPLY (SELECT CAST(AVG(CASE WHEN b.numero = 1 THEN pb.promedio END) AS DECIMAL(4,2)) AS b1, CAST(AVG(CASE WHEN b.numero = 2 THEN pb.promedio END) AS DECIMAL(4,2)) AS b2,
                           CAST(AVG(CASE WHEN b.numero = 3 THEN pb.promedio END) AS DECIMAL(4,2)) AS b3, CAST(AVG(CASE WHEN b.numero = 4 THEN pb.promedio END) AS DECIMAL(4,2)) AS b4
                      FROM dbo.vw_promedio_bimestral pb JOIN dbo.bimestre b ON b.id_bimestre = pb.id_bimestre
                      JOIN dbo.matricula m ON m.id_matricula = pb.id_matricula AND m.estado = 'ACTIVA' WHERE pb.id_asignacion = a.id_asignacion) x
       OUTER APPLY (SELECT CAST(AVG(f.promedio_final) AS DECIMAL(4,2)) AS promedio_final, SUM(CASE WHEN f.condicion = 'APROBADO' THEN 1 ELSE 0 END) AS aprobados, COUNT(*) AS calificados
                      FROM dbo.vw_promedio_final_curso f JOIN dbo.matricula m ON m.id_matricula = f.id_matricula AND m.estado = 'ACTIVA' WHERE f.id_asignacion = a.id_asignacion) y
      WHERE (@a IS NULL OR s.id_anio = @a) AND (@s IS NULL OR s.id_seccion = @s)
      ORDER BY an.nombre DESC, g.nombre, s.nombre, c.nombre`);
  res.json(r.recordset);
}));

// Pagado, por vencer y vencido por tipo de cuota, y los alumnos con más deuda vencida
router.get('/pagos', dir, wrap(async (req, res) => {
  const p = await getPool(), anio = ent(req.query.anio);
  const [t, m] = await Promise.all([
    p.request().input('a', sql.SmallInt, anio).query(
      `SELECT q.tipo, COUNT(*) AS cuotas,
              SUM(CASE WHEN q.estado = 'PAGADA' THEN q.monto ELSE 0 END) AS pagado,
              SUM(CASE WHEN q.estado = 'PENDIENTE' AND q.fecha_vencimiento >= CAST(SYSDATETIME() AS DATE) THEN q.monto ELSE 0 END) AS por_vencer,
              SUM(CASE WHEN q.estado = 'PENDIENTE' AND q.fecha_vencimiento < CAST(SYSDATETIME() AS DATE) THEN q.monto ELSE 0 END) AS vencido
         FROM dbo.cuota q JOIN dbo.matricula m ON m.id_matricula = q.id_matricula
        WHERE q.estado <> 'ANULADA' AND (@a IS NULL OR m.id_anio = @a) GROUP BY q.tipo`),
    p.request().input('a', sql.SmallInt, anio).query(
      `SELECT TOP 50 u.dni, u.apellidos, u.nombres, COUNT(*) AS cuotas_vencidas, SUM(q.monto) AS deuda
         FROM dbo.cuota q JOIN dbo.matricula m ON m.id_matricula = q.id_matricula AND m.estado = 'ACTIVA'
         JOIN dbo.alumno al ON al.id_alumno = m.id_alumno JOIN dbo.usuario u ON u.id_usuario = al.id_usuario
        WHERE q.estado = 'PENDIENTE' AND q.fecha_vencimiento < CAST(SYSDATETIME() AS DATE) AND (@a IS NULL OR m.id_anio = @a)
        GROUP BY u.id_usuario, u.dni, u.apellidos, u.nombres ORDER BY SUM(q.monto) DESC`)]);
  res.json({ por_tipo: t.recordset, deudores: m.recordset });
}));
module.exports = router;
