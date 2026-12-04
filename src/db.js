const sql = require('mssql');
const cfg = {
  server: process.env.DB_SERVER, port: Number(process.env.DB_PORT) || 1433,
  database: process.env.DB_NAME || 'colegio_notas',
  user: process.env.DB_USER, password: process.env.DB_PASSWORD,
  options: { encrypt: false, trustServerCertificate: true }
};
let pool;
const getPool = () => pool || (pool = new sql.ConnectionPool(cfg).connect().catch(e => { pool = null; throw e; }));
module.exports = { sql, getPool };
