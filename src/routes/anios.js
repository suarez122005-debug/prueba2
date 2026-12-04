const router = require('express').Router();
const { sql, getPool } = require('../db');
const { wrap, requireRol } = require('../auth');
const { ent, txt, mal, esFecha, aFecha, bitacora } = require('../util');
const dir = requireRol('DIRECTOR');
const monto = v => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= 0 && n <= 999999.99 ? Math.round(n * 100) / 100 : null; };

router.get('/', dir, wrap(async (req, res) => {
  const p = await getPool();
  const [a, b, c] = await Promise.all([
    p.request().query('SELECT id_anio, nombre, fecha_inicio, fecha_fin, estado FROM dbo.anio_escolar ORDER BY nombre DESC'),
    p.request().query('SELECT id_bimestre, id_anio, numero, fecha_inicio, fecha_fin, estado FROM dbo.bimestre ORDER BY id_anio, numero'),
    p.request().query('SELECT id_anio, monto_matricula, monto_pension FROM dbo.config_pago')]);
  res.json(a.recordset.map(x => ({ ...x, bimestres: b.recordset.filter(y => y.id_anio === x.id_anio), pagos: c.recordset.find(y => y.id_anio === x.id_anio) || null })));
}));

// Crea el año con sus 4 bimestres y los montos de matrícula y pensión
router.post('/', dir, wrap(async (req, res) => {
  const b = req.body, nombre = txt(b.nombre), bims = Array.isArray(b.bimestres) ? b.bimestres : [], mm = monto(b.monto_matricula), mp = monto(b.monto_pension);
  if (!nombre || nombre.length > 20) return mal(res, 'Escribe el nombre del año (por ejemplo 2027).');
  if (!esFecha(txt(b.fecha_inicio)) || !esFecha(txt(b.fecha_fin)) || b.fecha_fin <= b.fecha_inicio) return mal(res, 'Las fechas del año no son válidas (AAAA-MM-DD) o el fin es anterior al inicio.');
  if (bims.length !== 4) return mal(res, 'Debes indicar los 4 bimestres.');
  let anterior = '';
  for (const x of bims) {
    if (!esFecha(txt(x.fecha_inicio)) || !esFecha(txt(x.fecha_fin)) || x.fecha_fin <= x.fecha_inicio) return mal(res, 'Hay un bimestre con fechas no válidas.');
    if (x.fecha_inicio < b.fecha_inicio || x.fecha_fin > b.fecha_fin) return mal(res, 'Los bimestres deben estar dentro del año escolar.');
    if (x.fecha_inicio <= anterior) return mal(res, 'Los bimestres deben ir en orden y sin cruzarse.');
    anterior = x.fecha_fin;
  }
  if (mm == null || mp == null) return mal(res, 'Indica los montos de matrícula y de pensión (números mayores o iguales a 0).');
  const p = await getPool(), tx = new sql.Transaction(p); let id;
  await tx.begin();
  try {
    id = (await new sql.Request(tx).input('n', sql.VarChar(20), nombre).input('i', sql.Date, aFecha(b.fecha_inicio)).input('f', sql.Date, aFecha(b.fecha_fin))
      .query('INSERT INTO dbo.anio_escolar (nombre, fecha_inicio, fecha_fin) OUTPUT INSERTED.id_anio VALUES (@n, @i, @f)')).recordset[0].id_anio;
    for (let i = 0; i < 4; i++)
      await new sql.Request(tx).input('a', sql.SmallInt, id).input('n', sql.TinyInt, i + 1).input('i', sql.Date, aFecha(bims[i].fecha_inicio)).input('f', sql.Date, aFecha(bims[i].fecha_fin))
        .query('INSERT INTO dbo.bimestre (id_anio, numero, fecha_inicio, fecha_fin) VALUES (@a, @n, @i, @f)');
    await new sql.Request(tx).input('a', sql.SmallInt, id).input('m', sql.Decimal(8, 2), mm).input('p', sql.Decimal(8, 2), mp)
      .query('INSERT INTO dbo.config_pago (id_anio, monto_matricula, monto_pension) VALUES (@a, @m, @p)');
    await tx.commit();
  } catch (e) { await tx.rollback().catch(() => {}); throw e; }
  await bitacora(p, req.user.id, 'CREAR', 'anio_escolar', id, null, { nombre });
  res.status(201).json({ ok: true, id_anio: id });
}));

const cambiarEstado = (tabla, col) => wrap(async (req, res) => {
  const id = ent(req.params.id), estado = txt(req.body.estado);
  if (!id || !['ABIERTO', 'CERRADO'].includes(estado)) return mal(res, 'Indica el estado: ABIERTO o CERRADO.');
  const p = await getPool();
  const r = await p.request().input('id', sql.Int, id).input('e', sql.VarChar(10), estado).query(`UPDATE dbo.${tabla} SET estado = @e OUTPUT DELETED.estado AS anterior WHERE ${col} = @id`);
  if (!r.recordset[0]) return mal(res, 'No se encontró el registro.', 404);
  await bitacora(p, req.user.id, 'MODIFICAR', tabla, id, { estado: r.recordset[0].anterior }, { estado });
  res.json({ ok: true });
});
router.put('/bimestres/:id/estado', dir, cambiarEstado('bimestre', 'id_bimestre'));
router.put('/:id/estado', dir, cambiarEstado('anio_escolar', 'id_anio'));

// Cambiar los montos no modifica las cuotas que ya se generaron
router.put('/:id/montos', dir, wrap(async (req, res) => {
  const id = ent(req.params.id), mm = monto(req.body.monto_matricula), mp = monto(req.body.monto_pension);
  if (!id || mm == null || mp == null) return mal(res, 'Indica los montos de matrícula y de pensión.');
  const p = await getPool();
  await p.request().input('a', sql.SmallInt, id).input('m', sql.Decimal(8, 2), mm).input('p', sql.Decimal(8, 2), mp).query(
    `IF EXISTS (SELECT 1 FROM dbo.config_pago WHERE id_anio = @a) UPDATE dbo.config_pago SET monto_matricula = @m, monto_pension = @p WHERE id_anio = @a
     ELSE INSERT INTO dbo.config_pago (id_anio, monto_matricula, monto_pension) VALUES (@a, @m, @p);`);
  await bitacora(p, req.user.id, 'MODIFICAR', 'config_pago', id, null, { monto_matricula: mm, monto_pension: mp });
  res.json({ ok: true });
}));
module.exports = router;
