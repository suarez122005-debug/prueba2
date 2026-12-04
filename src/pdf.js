const PDFDocument = require('pdfkit');
const n = v => (v == null ? '-' : String(Number(v)));
const fecha = d => new Date(d).toLocaleDateString('es-PE');
function nuevo(res, nombre) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `inline; filename="${nombre}"`);
  doc.pipe(res); return doc;
}
function boleta(res, d) {
  const doc = nuevo(res, 'boleta-de-notas.pdf');
  doc.font('Helvetica-Bold').fontSize(18).text(d.colegio || 'Colegio', { align: 'center' });
  doc.fontSize(14).text('Boleta de notas', { align: 'center' }).moveDown();
  doc.font('Helvetica').fontSize(11);
  doc.text(`Alumno: ${d.alumno.apellidos}, ${d.alumno.nombres}`).text(`DNI: ${d.alumno.dni}   Código: ${d.alumno.codigo}`);
  if (d.matricula) doc.text(`Año escolar: ${d.matricula.anio}   Grado y sección: ${d.matricula.grado} ${String(d.matricula.nivel).toLowerCase()} ${d.matricula.seccion}`);
  doc.moveDown();
  const cols = [50, 215, 263, 311, 359, 407, 470], anch = i => (i === 0 ? 160 : i === 6 ? 78 : 46); let y = doc.y;
  doc.font('Helvetica-Bold').fontSize(10); ['Curso', 'Bim. 1', 'Bim. 2', 'Bim. 3', 'Bim. 4', 'Prom.', 'Condición'].forEach((t, i) => doc.text(t, cols[i], y, { width: anch(i) }));
  y += 18; doc.moveTo(50, y - 3).lineTo(545, y - 3).stroke(); doc.font('Helvetica').fontSize(10);
  for (const c of d.cursos) {
    if (y > 740) { doc.addPage(); y = 50; }
    const f = [c.curso, n(c.b1), n(c.b2), n(c.b3), n(c.b4), n(c.promedio_final), c.condicion ? (c.condicion === 'APROBADO' ? 'Aprobado' : 'Desaprobado') : '-'];
    f.forEach((t, i) => doc.text(t, cols[i], y, { width: anch(i) })); y += 18;
  }
  doc.fontSize(9).text('Escala de 0 a 20. Se aprueba desde 11. El promedio final considera los bimestres con notas.', 50, y + 20);
  doc.text('Emitido el ' + fecha(new Date()), 50, y + 34); doc.end();
}
function comprobante(res, d) {
  const doc = nuevo(res, `comprobante-${d.nro_comprobante}.pdf`);
  doc.font('Helvetica-Bold').fontSize(18).text(d.colegio || 'Colegio', { align: 'center' });
  doc.fontSize(14).text('Comprobante de pago', { align: 'center' }).moveDown();
  doc.font('Helvetica').fontSize(12);
  [['N° de comprobante', d.nro_comprobante], ['Fecha de pago', fecha(d.fecha_pago)], ['Alumno', `${d.apellidos}, ${d.nombres}`], ['DNI', d.dni],
   ['Concepto', `${d.concepto} (año ${d.anio})`], ['Método', d.metodo], ['Monto pagado', 'S/ ' + Number(d.monto).toFixed(2)]]
    .forEach(([k, v]) => doc.font('Helvetica-Bold').text(k + ': ', { continued: true }).font('Helvetica').text(String(v)));
  doc.moveDown().fontSize(9).text('Documento generado por el sistema de control de notas. No es un comprobante electrónico de SUNAT.'); doc.end();
}
module.exports = { boleta, comprobante };
