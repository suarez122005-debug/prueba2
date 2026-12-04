const nodemailer = require('nodemailer');
let transporte;
const appUrl = () => process.env.APP_URL || 'http://localhost:' + (process.env.PORT || 3000);
function obtener() {
  if (!process.env.SMTP_HOST) return null;
  return transporte || (transporte = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT) || 587, secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined }));
}
// Nunca lanza error: si el correo falla, el resto del proceso continúa.
// Sin SMTP_HOST en .env, el correo se muestra en la terminal (modo de pruebas).
async function enviar({ to, subject, text }) {
  try {
    const t = obtener();
    if (!t) { console.log(`\n[correo simulado] Para: ${to}\nAsunto: ${subject}\n${text}\n`); return false; }
    await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
    return true;
  } catch (e) { console.error('No se pudo enviar el correo:', e.message); return false; }
}
module.exports = { enviar, appUrl };
