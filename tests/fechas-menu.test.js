// Fechas del menu en la pagina (index.html): mes del primer dia, cruce de mes y de anio,
// y el aviso que impide guardar un mes mal capturado (paso el 30 nov y el 7 dic de 2026).
// No necesita el emulador: node --test fechas-menu.test.js
process.env.TZ = 'America/Mexico_City';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Codigo de la pagina, tal cual: el bloque de fechas del menu y diaYaPaso
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const bloque = html.match(/\/\/ --- FECHAS DEL MENU \(inicio[\s\S]*?\/\/ --- FECHAS DEL MENU \(fin\) ---/)[0];
const ventana = html.match(/const VENTANA_HOY = .*\n/)[0] + html.match(/function enVentanaHoy\(\) \{.*\}/)[0];
const diaYaPasoSrc = html.match(/function diaYaPaso\(diaNombre\) \{[\s\S]*?\n\}/)[0];

// Carga las funciones con "ahora" fijo (iso) y el menu publicado dado
function pagina(menuData, iso = '2026-12-07T12:00:00-06:00') {
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { super(...(a.length ? a : [iso])); }
    static now() { return new RealDate(iso).getTime(); }
  }
  return new Function('Date', 'menuData', `${bloque}\n${ventana}\n${diaYaPasoSrc}
    return { fechaDiaMenu, mesDelDiaMenu, datosMesMenu, fechasDiasMenu, validarSemanaMenu, semanaDeMenu, diaYaPaso };`)(FakeDate, menuData);
}

const SEMANA = ['Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes'];
const menuDe = (inicio) => {
  const p = pagina(null);
  const fechas = p.fechasDiasMenu(inicio, SEMANA);
  return { ...p.datosMesMenu(inicio), semana: 1, dias: SEMANA.map((dia, i) => ({ dia, fecha: fechas[i] })) };
};
const iso = (f) => `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;

test('mes, anio y numero de cada dia salen de la fecha del primer dia', () => {
  const p = pagina(null);
  assert.deepEqual(p.datosMesMenu('2026-11-30'), { mes: 'Noviembre', mesNum: 11, anio: 2026 });
  assert.deepEqual(p.datosMesMenu('2026-12-07'), { mes: 'Diciembre', mesNum: 12, anio: 2026 });
  assert.deepEqual(p.datosMesMenu('2026-12-28'), { mes: 'Diciembre', mesNum: 12, anio: 2026 });
  assert.deepEqual(p.fechasDiasMenu('2026-11-30', SEMANA), [30, 1, 2, 3, 4]);
  assert.deepEqual(p.fechasDiasMenu('2026-12-28', SEMANA), [28, 29, 30, 31, 1]);
  assert.equal(p.semanaDeMenu(menuDe('2026-12-28')), '2026-12-28');
});

test('semana del 30 nov 2026 (cruza noviembre -> diciembre)', () => {
  const menu = menuDe('2026-11-30');
  const p = pagina(menu, '2026-11-27T10:00:00-06:00'); // viernes antes
  assert.equal(iso(p.fechaDiaMenu(menu, menu.dias[0])), '2026-11-30');
  assert.equal(iso(p.fechaDiaMenu(menu, menu.dias[1])), '2026-12-01');
  assert.equal(p.mesDelDiaMenu(menu, menu.dias[0]), 'Noviembre');
  assert.equal(p.mesDelDiaMenu(menu, menu.dias[4]), 'Diciembre');
  SEMANA.forEach(dia => assert.equal(p.diaYaPaso(dia), false, dia));
  // miercoles 2 dic: lunes, martes y hoy ya no; jueves y viernes si
  const mie = pagina(menu, '2026-12-02T10:00:00-06:00');
  assert.deepEqual(SEMANA.map(d => mie.diaYaPaso(d)), [true, true, true, false, false]);
});

test('semana del 28 dic 2026 (cruza diciembre 2026 -> enero 2027)', () => {
  const menu = menuDe('2026-12-28');
  const p = pagina(menu, '2026-12-24T10:00:00-06:00');
  assert.equal(iso(p.fechaDiaMenu(menu, menu.dias[3])), '2026-12-31');
  assert.equal(iso(p.fechaDiaMenu(menu, menu.dias[4])), '2027-01-01'); // antes salia 2026-01-01
  assert.equal(p.mesDelDiaMenu(menu, menu.dias[4]), 'Enero');          // antes decia Diciembre
  SEMANA.forEach(dia => assert.equal(p.diaYaPaso(dia), false, dia));   // antes el viernes salia "Ya no disponible"
  const jue = pagina(menu, '2026-12-31T10:00:00-06:00');
  assert.deepEqual(SEMANA.map(d => jue.diaYaPaso(d)), [true, true, true, true, false]);
  const vie = pagina(menu, '2027-01-01T10:00:00-06:00');
  assert.equal(vie.diaYaPaso('Viernes'), true);
});

test('menus ya guardados solo con el nombre del mes (sin mesNum) tambien cruzan de anio', () => {
  const menu = { mes: 'Diciembre', anio: 2026, dias: [{ dia: 'Lunes', fecha: 28 }, { dia: 'Viernes', fecha: 1 }] };
  const p = pagina(menu, '2026-12-24T10:00:00-06:00');
  assert.equal(iso(p.fechaDiaMenu(menu, menu.dias[1])), '2027-01-01');
  assert.equal(p.diaYaPaso('Viernes'), false);
});

test('no se guarda un mes mal capturado ni una semana pasada', () => {
  const p = pagina(null);
  const hoy = new Date('2026-11-27T10:00:00-06:00');
  assert.equal(p.validarSemanaMenu('2026-11-30', SEMANA, hoy), '');
  assert.equal(p.validarSemanaMenu('2026-12-28', SEMANA, new Date('2026-12-24T10:00:00-06:00')), '');
  // Lo que paso: "Diciembre" con Lunes 30 -> 30 dic 2026 es miercoles
  assert.match(p.validarSemanaMenu('2026-12-30', SEMANA, hoy), /es Miercoles, no Lunes/);
  // "Noviembre" con Lunes 7 -> 7 nov 2026 es sabado
  assert.match(p.validarSemanaMenu('2026-11-07', SEMANA, new Date('2026-12-04T10:00:00-06:00')), /es Sabado, no Lunes/);
  // Semana que ya termino
  assert.match(p.validarSemanaMenu('2026-11-30', SEMANA, new Date('2026-12-07T10:00:00-06:00')), /ya paso/);
  // Anio equivocado (dic 2027 en lugar de 2026)
  assert.match(p.validarSemanaMenu('2027-12-27', SEMANA, hoy), /mas de un mes/);
  // Dias fuera de orden o repetidos
  assert.match(p.validarSemanaMenu('2026-11-30', ['Lunes', 'Miercoles', 'Martes'], hoy), /en orden/);
  assert.match(p.validarSemanaMenu('2026-11-30', ['Lunes', 'Lunes'], hoy), /en orden/);
  assert.match(p.validarSemanaMenu('', SEMANA, hoy), /Elige la fecha/);
  // Semana corta que empieza en martes (lunes festivo)
  assert.equal(p.validarSemanaMenu('2026-12-01', ['Martes', 'Miercoles'], hoy), '');
});
