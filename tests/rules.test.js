// Pruebas de firestore.rules con el emulador.
// Correr: cd tests && npm install && npm test   (necesita Java para el emulador)
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, serverTimestamp } = require('firebase/firestore');

const ADMIN_PIN = '111111';
const SUPER_PIN = '222222';
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
let env;

// Menu publicado de la semana que entra (asi la regla "el dia de hoy no se toca" no estorba)
const lunes = new Date(); lunes.setUTCHours(12, 0, 0, 0); lunes.setUTCDate(lunes.getUTCDate() + ((8 - lunes.getUTCDay()) % 7 || 7));
const SEM = lunes.toISOString().slice(0, 10);
const menu = {
  mes: MESES[lunes.getUTCMonth()], mesNum: lunes.getUTCMonth() + 1, anio: lunes.getUTCFullYear(),
  dias: ['Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes'].map((dia, i) => {
    const d = new Date(lunes); d.setUTCDate(d.getUTCDate() + i); return { dia, fecha: d.getUTCDate() };
  }).slice(0, 1),
};
const pedido = (numEmpleado, extra = {}) => ({
  nombre: 'Prueba', numEmpleado, semana: SEM, fecha: new Date().toISOString(), total: 1,
  detalle: { Lunes: 1 }, opciones: { Lunes: 'Pollo' }, guarniciones: {}, horarios: { Lunes: '13:00' }, ...extra,
});

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-menu-lans',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'config/secrets'), { adminPin: ADMIN_PIN, superPin: SUPER_PIN });
    await setDoc(doc(db, 'config/menu'), menu);
    await setDoc(doc(db, 'config/catalogo'), { '123': { nombre: 'Prueba' }, '456': { nombre: 'Otro' }, '999': { nombre: 'Nuevo' } });
    await setDoc(doc(db, `pedidos/${SEM}_456`), pedido('456'));
    await setDoc(doc(db, 'orders/123'), { numEmpleado: '123', nombre: 'Prueba', total: 1, detalle: { Lunes: 1 } });
    await setDoc(doc(db, 'orders/456'), { numEmpleado: '456', nombre: 'Otro', total: 1, detalle: { Lunes: 1 } });
  });
});

// Empleado que entro por el Gestor: custom token con claim numEmp
const emp = (n) => env.authenticatedContext(`emp_${n}`, { numEmp: n }).firestore();
const anon = () => env.authenticatedContext('anon_1', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
async function adminDb(level, pin, uid = 'anon_admin') {
  const db = env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
  await assertSucceeds(setDoc(doc(db, `admin_sessions/${uid}`), { pin, level, createdAt: serverTimestamp() }));
  return db;
}

test('empleado crea, lee, modifica y borra SU pedido', async () => {
  const db = emp('123');
  const ref = doc(db, `pedidos/${SEM}_123`);
  await assertSucceeds(setDoc(ref, pedido('123')));
  await assertSucceeds(getDoc(ref));
  await assertSucceeds(updateDoc(ref, { total: 0, detalle: {}, opciones: {}, horarios: {} }));
  await assertSucceeds(deleteDoc(ref));
  await assertSucceeds(getDoc(doc(db, 'orders/123'))); // formato anterior: el suyo si
});

test('empleado NO toca el pedido de otro', async () => {
  const db = emp('123');
  await assertFails(setDoc(doc(db, `pedidos/${SEM}_999`), pedido('999')));
  await assertFails(setDoc(doc(db, `pedidos/${SEM}_456`), pedido('456', { total: 0, detalle: {} })));
  await assertFails(updateDoc(doc(db, `pedidos/${SEM}_456`), { total: 0 }));
  await assertFails(deleteDoc(doc(db, `pedidos/${SEM}_456`)));
  await assertFails(getDoc(doc(db, `pedidos/${SEM}_456`)));
  await assertFails(getDoc(doc(db, 'orders/456')));
  await assertFails(getDocs(collection(db, 'pedidos')));
});

test('empleado NO guarda su id con otro numEmpleado', async () => {
  await assertFails(setDoc(doc(emp('123'), `pedidos/${SEM}_123`), pedido('456')));
});

test('se conservan las validaciones de validPedido', async () => {
  const db = emp('123');
  await assertFails(setDoc(doc(db, `pedidos/${SEM}_123`), pedido('123', { hack: 1 })));
  await assertFails(setDoc(doc(db, `pedidos/2020-01-06_123`), pedido('123', { semana: '2020-01-06' })));
  await assertFails(setDoc(doc(emp('777'), `pedidos/${SEM}_777`), pedido('777'))); // no esta en el catalogo
});

test('anonimo (sin Gestor) no pide, no cancela, no lee pedidos; si ve el menu', async () => {
  const db = anon();
  await assertFails(setDoc(doc(db, `pedidos/${SEM}_123`), pedido('123')));
  await assertFails(deleteDoc(doc(db, `pedidos/${SEM}_456`)));
  await assertFails(getDoc(doc(db, `pedidos/${SEM}_456`)));
  await assertFails(getDoc(doc(db, 'orders/456')));
  await assertFails(getDocs(collection(db, 'pedidos')));
  await assertSucceeds(getDoc(doc(db, 'config/menu')));
});

test('sin token no hay nada', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'config/menu')));
  await assertFails(setDoc(doc(db, `pedidos/${SEM}_123`), pedido('123')));
});

test('claim numEmp que no es string no sirve', async () => {
  const db = env.authenticatedContext('emp_x', { numEmp: 123 }).firestore();
  await assertFails(setDoc(doc(db, `pedidos/${SEM}_123`), pedido('123')));
});

test('admin (comedor) con PIN ve todos los pedidos, como antes', async () => {
  const db = await adminDb('admin', ADMIN_PIN);
  await assertSucceeds(getDocs(collection(db, 'pedidos')));
  await assertSucceeds(getDoc(doc(db, `pedidos/${SEM}_456`)));
  await assertSucceeds(getDoc(doc(db, 'orders/456')));
});

test('super (RRHH) con PIN sigue pudiendo todo', async () => {
  const db = await adminDb('super', SUPER_PIN);
  await assertSucceeds(setDoc(doc(db, `pedidos/${SEM}_999`), pedido('999')));
  await assertSucceeds(deleteDoc(doc(db, `pedidos/${SEM}_456`)));
  await assertSucceeds(setDoc(doc(db, 'config/catalogo'), { '123': { nombre: 'Prueba' } }));
  await assertFails(getDoc(doc(db, 'config/secrets')));
});

test('super con PIN desde una sesion del Gestor (uid emp_*) tambien funciona', async () => {
  const uid = 'emp_123';
  const db = env.authenticatedContext(uid, { numEmp: '123' }).firestore();
  await assertSucceeds(setDoc(doc(db, `admin_sessions/${uid}`), { pin: SUPER_PIN, level: 'super', createdAt: serverTimestamp() }));
  await assertSucceeds(deleteDoc(doc(db, `pedidos/${SEM}_456`)));
});

test('PIN incorrecto no crea sesion ni da acceso', async () => {
  const db = anon();
  await assertFails(setDoc(doc(db, 'admin_sessions/anon_1'), { pin: '000000', level: 'super', createdAt: serverTimestamp() }));
  await assertFails(getDocs(collection(db, 'pedidos')));
});

// --- Menu: mes del primer dia y cruce de mes/anio (7 dic 2026) ---
const SEMANA_DIAS = ['Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes'];
// Menu de L-V que empieza en la fecha 'AAAA-MM-DD' (lunes); mes/anio del primer dia, como lo arma la pagina
function menuSemana(inicio, cambios = {}) {
  const ini = new Date(inicio + 'T12:00:00Z');
  return {
    mes: MESES[ini.getUTCMonth()], mesNum: ini.getUTCMonth() + 1, anio: ini.getUTCFullYear(), semana: 1,
    dias: SEMANA_DIAS.map((dia, i) => {
      const d = new Date(ini); d.setUTCDate(d.getUTCDate() + i);
      return { dia, fecha: d.getUTCDate(), entrada: 'Sopa', platoFuerte: 'Pollo', postre: 'Fruta' };
    }),
    ...cambios,
  };
}
// Proximo lunes cuya semana cruza de mes (o de anio, con soloDiciembre)
function proximoLunesQueCruza(soloDiciembre = false) {
  const d = new Date(lunes);
  while (!(d.getUTCDate() >= 27 && (!soloDiciembre || d.getUTCMonth() === 11))) d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}
const antesDe = (iso) => Date.now() < new Date(iso).getTime();

test('admin guarda un menu que cruza de mes y otro que cruza de anio', async () => {
  const db = await adminDb('admin', ADMIN_PIN);
  await assertSucceeds(setDoc(doc(db, 'config/menu'), menuSemana(proximoLunesQueCruza())));
  await assertSucceeds(setDoc(doc(db, 'config/menu'), menuSemana(proximoLunesQueCruza(true))));
});

test('semana 28 dic 2026: el menu de Diciembre 2026 con Viernes 1 (enero 2027) se guarda', { skip: !antesDe('2027-01-04T00:00:00Z') && 'ya paso esa semana' }, async () => {
  const db = await adminDb('admin', ADMIN_PIN);
  const m = menuSemana('2026-12-28');
  assert.deepEqual([m.mes, m.anio, m.dias.map(d => d.fecha)], ['Diciembre', 2026, [28, 29, 30, 31, 1]]);
  await assertSucceeds(setDoc(doc(db, 'config/menu'), m));
  // Mal capturado: Enero 2027 o Diciembre 2027 -> el 28 no es lunes
  await assertFails(setDoc(doc(db, 'config/menu'), menuSemana('2026-12-28', { mes: 'Enero', mesNum: 1, anio: 2027 })));
  await assertFails(setDoc(doc(db, 'config/menu'), menuSemana('2026-12-28', { anio: 2027 })));
});

test('semana 28 dic 2026: el empleado pide el viernes 1 de enero', { skip: !antesDe('2026-12-28T00:00:00Z') && 'ya empezo esa semana' }, async () => {
  const S = '2026-12-28';
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'config/menu'), menuSemana(S)); });
  const p = pedido('123', { semana: S, detalle: { Jueves: 1, Viernes: 1 }, opciones: {}, horarios: { Jueves: '13:00', Viernes: '13:00' } });
  await assertSucceeds(setDoc(doc(emp('123'), `pedidos/${S}_123`), p));
  await assertSucceeds(deleteDoc(doc(emp('123'), `pedidos/${S}_123`)));
  // La semana se identifica por su primer dia; '2027-12-28' no es la del menu
  await assertFails(setDoc(doc(emp('123'), `pedidos/2027-12-28_123`), Object.assign({}, p, { semana: '2027-12-28' })));
});

test('se rechaza un menu con el mes mal capturado (lo que paso el 30 nov y el 7 dic 2026)', async () => {
  const db = await adminDb('admin', ADMIN_PIN);
  // 30 nov 2026 guardado como "Diciembre": el 30 dic es miercoles, no lunes
  await assertFails(setDoc(doc(db, 'config/menu'), menuSemana('2026-11-30', { mes: 'Diciembre', mesNum: 12 })));
  // 7 dic 2026 guardado como "Noviembre": el 7 nov es sabado
  await assertFails(setDoc(doc(db, 'config/menu'), menuSemana('2026-12-07', { mes: 'Noviembre', mesNum: 11 })));
  // El nombre del mes no coincide con mesNum
  const bien = menuSemana(proximoLunesQueCruza());
  await assertFails(setDoc(doc(db, 'config/menu'), Object.assign({}, bien, { mes: MESES[bien.mesNum % 12] })));
  // Una semana que ya paso
  await assertFails(setDoc(doc(db, 'config/menu'), menuSemana('2026-11-23')));
  // Sin mesNum (formato viejo) ya no se acepta al guardar
  const { mesNum, ...sinMesNum } = bien;
  await assertFails(setDoc(doc(db, 'config/menu'), sinMesNum));
  // El bueno si
  await assertSucceeds(setDoc(doc(db, 'config/menu'), bien));
});

test('semana 30 nov 2026: Noviembre con Lunes 30 y Martes 1 (de diciembre) es valido si no ha pasado', { skip: !antesDe('2026-12-07T00:00:00Z') && 'ya paso esa semana (lo cubre la prueba de la pagina)' }, async () => {
  const db = await adminDb('admin', ADMIN_PIN);
  await assertSucceeds(setDoc(doc(db, 'config/menu'), menuSemana('2026-11-30')));
});
