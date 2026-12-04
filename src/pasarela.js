// Pasarela de pagos. PASARELA_MODO=simulada (por defecto) sirve para pruebas y demostración.
// Para una pasarela real (Culqi, Niubiz, Mercado Pago...) implementa crearCobro con su SDK
// y valida su webhook en POST /api/pagos/webhook.
const modo = () => process.env.PASARELA_MODO || 'simulada';
async function crearCobro({ id_transaccion }) {
  if (modo() === 'simulada') return { url: `/pago-simulado.html?tx=${id_transaccion}`, simulada: true };
  throw new Error('Pasarela real no configurada: implementa crearCobro() en src/pasarela.js');
}
module.exports = { modo, crearCobro };
