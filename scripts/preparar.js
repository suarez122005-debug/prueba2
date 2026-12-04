// Crea el archivo .env (si no existe) con un JWT_SECRET aleatorio y la clave de base de datos
// por defecto (la misma que crea base-de-datos/03_paso2_usuario_app.sql).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const raiz = path.join(__dirname, '..'), destino = path.join(raiz, '.env'), CLAVE_DB = 'Colegio_Notas_2027x';
if (fs.existsSync(destino)) {
  const env = fs.readFileSync(destino, 'utf8');
  if (/^DB_PASSWORD=(cambia_esta_clave)?\s*$/m.test(env)) {
    fs.writeFileSync(destino, env.replace(/^DB_PASSWORD=.*$/m, 'DB_PASSWORD=' + CLAVE_DB));
    console.log('Se puso en .env la clave de base de datos por defecto (la de 03_paso2_usuario_app.sql).');
  } else console.log('Ya existe el archivo .env, no se cambia.');
  process.exit(0);
}
const base = fs.readFileSync(path.join(raiz, '.env.example'), 'utf8')
  .replace(/^JWT_SECRET=.*$/m, 'JWT_SECRET=' + crypto.randomBytes(48).toString('hex'))
  .replace(/^DB_PASSWORD=.*$/m, 'DB_PASSWORD=' + CLAVE_DB);
fs.writeFileSync(destino, base);
console.log('Se creó el archivo .env con una clave secreta nueva y la clave de base de datos por defecto.');
