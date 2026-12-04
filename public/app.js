async function api(url, opt = {}) {
  const r = await fetch(url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opt, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Ocurrió un error.'), { status: r.status });
  return d;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function mensaje(el, texto, tipo) { el.textContent = texto; el.className = 'msg ' + (tipo || ''); }
async function salir() { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); location.href = '/'; }

let _yo; const quien = () => _yo || (_yo = api('/api/auth/me'));
const MENUS = {
  DIRECTOR: [['Solicitudes', 'solicitudes.html'], ['Académico', 'academico.html'], ['Cambiar contraseña', 'clave.html']],
  PROFESOR: [['Registrar notas', 'profesor.html'], ['Cambiar contraseña', 'clave.html']],
  ALUMNO: [['Mis notas', 'alumno.html'], ['Cambiar contraseña', 'clave.html']]
};
const ROL = { DIRECTOR: 'Director', PROFESOR: 'Profesor', ALUMNO: 'Alumno' };
const inicioDe = rol => ({ DIRECTOR: '/solicitudes.html', PROFESOR: '/profesor.html', ALUMNO: '/alumno.html' }[rol] || '/');
// Exige un rol: si la persona no lo tiene, la lleva a su propio panel
async function exigir(rol) {
  try { const u = await quien(); if (rol && u.rol !== rol) { location.replace(inicioDe(u.rol)); return null; } return u; }
  catch (e) { if (e.status === 401) location.replace('/'); throw e; }
}
document.addEventListener('DOMContentLoaded', async () => {
  const nav = document.getElementById('menu'); if (!nav) return;
  try {
    const u = await quien(), pag = location.pathname.split('/').pop();
    nav.innerHTML = `<div class="marca"><img src="img/logo.png" alt="Logo"><b style="margin:0">${ROL[u.rol]}</b></div><span class="quien">${esc(u.nombre)}</span>` +
      (MENUS[u.rol] || []).map(([t, h]) => `<a href="${h}"${h === pag ? ' aria-current="page"' : ''}>${t}</a>`).join('') +
      '<button class="sec" onclick="salir()">Cerrar sesión</button>';
  } catch { location.replace('/'); }
});
