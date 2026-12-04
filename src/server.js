require('dotenv').config();
const express = require('express'), cookieParser = require('cookie-parser'), path = require('path');
if (!process.env.JWT_SECRET) { console.error('Falta JWT_SECRET en .env'); process.exit(1); }
const app = express();
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } })); app.use(cookieParser());
app.use('/api/auth', require('./routes/auth'));
app.use('/api/solicitudes', require('./routes/solicitudes'));
app.use('/api/academico', require('./routes/academico'));
app.use('/api/notas', require('./routes/notas'));
app.use('/api/pagos', require('./routes/pagos'));
app.use('/api/usuarios', require('./routes/usuarios'));
app.use('/api/anios', require('./routes/anios'));
app.use('/api/matriculas', require('./routes/matriculas'));
app.use('/api/notas-director', require('./routes/notas-director'));
app.use('/api/reportes', require('./routes/reportes'));
app.use('/api/bitacora', require('./routes/bitacora'));
app.use('/api/institucion', require('./routes/institucion'));
app.use(express.static(path.join(__dirname, '../public')));
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));
app.use((err, req, res, next) => {
  // 50001-50099: errores controlados que lanzan los procedimientos, triggers y consultas de la aplicación
  if (err.number >= 50001 && err.number <= 50099) return res.status(400).json({ error: err.message });
  if (err.number === 2601 || err.number === 2627)
    return res.status(409).json({ error: /solicitud/i.test(err.message) ? 'Ya existe una solicitud pendiente con ese DNI o correo.' : 'Ya existe un registro igual.' });
  if (err.number === 547) return res.status(409).json({ error: /DELETE/i.test(err.message) ? 'No se puede eliminar: está en uso.' : 'Los datos enviados no son válidos.' });
  console.error(err); res.status(500).json({ error: 'Error del servidor. Intenta de nuevo.' });
});
app.listen(process.env.PORT || 3000, () => console.log('Servidor en http://localhost:' + (process.env.PORT || 3000)));
