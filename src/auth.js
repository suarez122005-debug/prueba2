const jwt = require('jsonwebtoken');
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
function requireRol(...roles) {
  return (req, res, next) => {
    let u;
    try { u = jwt.verify(req.cookies.token, process.env.JWT_SECRET); }
    catch { return res.status(401).json({ error: 'Inicia sesión para continuar.' }); }
    if (roles.length && !roles.includes(u.rol)) return res.status(403).json({ error: 'No tienes permiso para esto.' });
    req.user = u; next();
  };
}
module.exports = { wrap, requireRol };
