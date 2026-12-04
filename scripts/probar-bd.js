// Prueba la conexión a SQL Server y explica en español qué hacer si falla.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

function diagnostico(e) {
  const m = String(e && e.message || e), host = `${process.env.DB_SERVER}:${process.env.DB_PORT || 1433}`;
  console.log('\n✘ No se pudo conectar a SQL Server.');
  if (/Login failed for user/i.test(m)) {
    console.log(`  SQL Server rechazó el usuario o la contraseña (${process.env.DB_USER}).\n  Qué hacer:\n   1) Abre base-de-datos\\03_paso2_usuario_app.sql en SSMS y pulsa F5.\n   2) Reinicia el servicio de SQL Server (Win + R -> services.msc -> SQL Server -> Reiniciar).\n   3) Revisa DB_USER y DB_PASSWORD en el archivo .env.`);
  } else if (/Cannot open database/i.test(m)) {
    console.log(`  El usuario no tiene acceso a la base "${process.env.DB_NAME}", o la base no existe.\n  Qué hacer: ejecuta 01_colegio_notas_sqlserver.sql y 02_datos_ejemplo.sql, y luego 03_paso2_usuario_app.sql.`);
  } else if (/Invalid object name/i.test(m)) {
    console.log('  La base existe pero le faltan tablas.\n  Qué hacer: ejecuta 01_colegio_notas_sqlserver.sql y 02_datos_ejemplo.sql (carpeta base-de-datos) en SSMS.');
  } else if (/certificate|SSL|TLS/i.test(m)) {
    console.log('  Problema con el cifrado de la conexión. Avísame y pega el mensaje completo.');
  } else if (['ESOCKET', 'ETIMEOUT', 'ECONNREFUSED'].includes(e && e.code) || /Failed to connect|ECONNREFUSED|Tiempo de espera/i.test(m)) {
    console.log(`  No se llegó a SQL Server en ${host}.\n  Qué hacer:\n   1) Abre "SQL Server Configuration Manager" -> SQL Server Network Configuration -> Protocols -> clic derecho en TCP/IP -> Enable.\n   2) Doble clic en TCP/IP -> pestaña IP Addresses -> IPAll: deja "TCP Dynamic Ports" vacío y escribe 1433 en "TCP Port".\n   3) Reinicia el servicio de SQL Server (Win + R -> services.msc).\n   Si tu SQL Server usa otro puerto, cámbialo en DB_PORT del archivo .env.`);
  } else {
    console.log('  Error no reconocido. Copia el mensaje de abajo y envíamelo.');
  }
  console.log(`\n  Detalle técnico: ${m}\n  (El servidor web arrancará igual, pero no podrás iniciar sesión hasta que conecte.)`);
}

async function probar() {
  const { getPool } = require('../src/db');
  console.log(`Probando la conexión a SQL Server (${process.env.DB_SERVER}:${process.env.DB_PORT || 1433}, base ${process.env.DB_NAME}, usuario ${process.env.DB_USER})...`);
  const espera = new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('Tiempo de espera agotado'), { code: 'ETIMEOUT' })), 20000));
  try {
    const pool = await Promise.race([getPool(), espera]);
    const r = await pool.request().query('SELECT (SELECT COUNT(*) FROM sys.tables) AS tablas, (SELECT COUNT(*) FROM dbo.usuario) AS usuarios');
    console.log(`✔ Conexión correcta: ${r.recordset[0].tablas} tablas y ${r.recordset[0].usuarios} usuario(s) en la base de datos.`);
    return true;
  } catch (e) { diagnostico(e); return false; }
}
module.exports = { diagnostico };
if (require.main === module) probar().then(ok => process.exit(ok ? 0 : 1));
