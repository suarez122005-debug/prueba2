const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { ent, txt, mal, esFecha, aFecha } = require('../util');

router.get('/', requireRol('DIRECTOR'), wrap(async (req, res) => {
  const tabla = txt(req.query.tabla), accion = txt(req.query.accion), desde = txt(req.query.desde), hasta = txt(req.query.hasta), pagina = ent(req.query.pagina) || 1;
  if (tabla && !/^[a-z_]{1,50}$/i.test(tabla)) return mal(res, 'Tabla no válida.');
  if (accion && !['CREAR', 'MODIFICAR', 'ELIMINAR'].includes(accion)) return mal(res, 'Acción no válida.');
  if ((desde && !esFecha(desde)) || (hasta && !esFecha(hasta))) return mal(res, 'Las fechas deben tener el formato AAAA-MM-DD.');
  const p = await getPool();
  const r = await p.request().input('t', sql.VarChar(50), tabla || null).input('a', sql.VarChar(10), accion || null).input('u', sql.Int, ent(req.query.usuario))
    .input('d', sql.Date, desde ? aFecha(desde) : null).input('h', sql.Date, hasta ? aFecha(hasta) : null).input('o', sql.Int, (pagina - 1) * 50).query(
    `SELECT b.id_bitacora, b.fecha, b.accion, b.tabla_afectada, b.id_registro, b.valor_anterior, b.valor_nuevo, u.nombres, u.apellidos, u.correo
       FROM dbo.bitacora b LEFT JOIN dbo.usuario u ON u.id_usuario = b.id_usuario
      WHERE (@t IS NULL OR b.tabla_afectada = @t) AND (@a IS NULL OR b.accion = @a) AND (@u IS NULL OR b.id_usuario = @u)
        AND (@d IS NULL OR b.fecha >= @d) AND (@h IS NULL OR b.fecha < DATEADD(DAY, 1, @h))
      ORDER BY b.id_bitacora DESC OFFSET @o ROWS FETCH NEXT 51 ROWS ONLY`);
  res.json({ pagina, hay_mas: r.recordset.length > 50, filas: r.recordset.slice(0, 50) });
}));
module.exports = router;
