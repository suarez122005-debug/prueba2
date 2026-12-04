// Envía por correo un aviso a quienes tienen cuotas vencidas o que vencen en 3 días.
// Ejecuta:  npm run recordatorios   (puedes programarlo a diario con el Programador de tareas de Windows)
require('dotenv').config();
const { getPool } = require('../db'); const { enviar } = require('../correo');
(async () => {
  const p = await getPool();
  const r = await p.request().query(
    `SELECT u.correo, u.nombres, q.tipo, q.numero, q.monto, q.fecha_vencimiento
       FROM dbo.cuota q JOIN dbo.matricula m ON m.id_matricula = q.id_matricula AND m.estado = 'ACTIVA'
       JOIN dbo.alumno al ON al.id_alumno = m.id_alumno JOIN dbo.usuario u ON u.id_usuario = al.id_usuario
      WHERE q.estado = 'PENDIENTE' AND u.estado = 'ACTIVO' AND q.fecha_vencimiento <= DATEADD(DAY, 3, CAST(SYSDATETIME() AS DATE))
      ORDER BY u.correo, q.fecha_vencimiento`);
  const porCorreo = {};
  for (const c of r.recordset) (porCorreo[c.correo] ||= { nombres: c.nombres, cuotas: [] }).cuotas.push(c);
  for (const [to, d] of Object.entries(porCorreo)) {
    const lineas = d.cuotas.map(c => `- ${c.tipo === 'MATRICULA' ? 'Matrícula' : 'Pensión del bimestre ' + c.numero}: S/ ${Number(c.monto).toFixed(2)} (vence ${new Date(c.fecha_vencimiento).toISOString().slice(0, 10)})`).join('\n');
    await enviar({ to, subject: 'Recordatorio de pago', text: `Hola ${d.nombres}, tienes pagos por vencer o vencidos:\n${lineas}` });
  }
  console.log(`Recordatorios enviados: ${Object.keys(porCorreo).length}`); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
