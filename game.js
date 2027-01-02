"use strict";

/* Версия сборки. Увеличивается на каждый релиз и показывается в углу меню.
   Держать её и CACHE в sw.js одним и тем же числом: по нему же обновляется
   офлайновый кэш, иначе игрок увидит новый номер поверх старых файлов. */
const APP_VERSION = 75;

/* =========================================================================
   Футбол 5 на 5 — 3D (Three.js), альбомная ориентация.
   Этот файл — только СИМУЛЯЦИЯ (мир, физика, ИИ, ввод) в мировых координатах
   (x вдоль поля от ворот к воротам, z — ширина от ближней бровки к дальней,
   h — высота мяча). Весь рендер — в scene.js (window.Scene3D).
   ========================================================================= */

// ---- Мир ----
/* ДВОРОВАЯ КОРОБКА.

   Масштаб задан моделью игрока: 86.7 мировых единиц от земли до макушки —
   это «185 см», значит 1 единица = 2.13 см, 1 метр = 46.86 единиц.

   Размер площадки взят у режима Rush из серии EA FC — 63.7 x 46.6 м, 5 на 5,
   ворота стандартные. Но по ширине площадка Rush почти квадратная (1.37) и
   даёт 297 м² на игрока — почти как большой футбол (325) и в 3.7 раза больше
   настоящего мини-футбола. Играть на ней просторно, поэтому ширину сузили до
   40 м: соотношение сторон становится 1.59, как у обычного футбольного поля,
   а простора остаётся 255 м² на игрока. Длина оставлена ровно по Rush.
     коробка          63.7 x 40 м      2985 x 1875
     скругление углов 8.5 м            398   (как у хоккейной коробки 60x30)
     борта            1.2 м            56
     ворота           7.32 x 2.44 м    полуствор 172, перекладина 114
   Разметка мини-футбольная, увеличенная в 1.59 раза вслед за площадкой:
   штрафная — четверть круга радиусом 9.6 м от стойки, точка пенальти 9.6 м,
   вторая отметка 15.9 м, центральный круг 4.8 м.

   Главное отличие от поля: аутов нет. По периметру идут борта, мяч от них
   отскакивает, розыгрышей из-за боковой и от ворот не бывает. Единственный
   проём в бортах — створ ворот, и в нём борта нет вообще: иначе мяч
   отражался бы за 8 единиц до линии и гол не засчитывался. */
const PITCH_L = 2985;     // длина коробки (ось x) — «63.7 м»
const PITCH_W = 1875;     // ширина коробки (ось z) — «40 м»
const CORNER_R = 398;     // радиус скругления углов — «8.5 м»
const BOARD_H = 56;       // высота борта — «1.2 м»
const BOARD_BOUNCE = 0.55;// доля скорости, сохраняемая при ударе о борт
const GOAL_HALF = 172;    // половина створа — ворота 7.32 м
const GOAL_DEPTH_H = 114; // высота перекладины — 2.44 м; выше — мяч в сетку за воротами
const GOAL_DEPTH = 75;    // глубина ворот за линией — «1.6 м», как рама в scene.js
const VIS_NEAR = 1040;    // сколько длины видно за раз — камера едет за мячом
const PLR_R = 15;         // радиус игрока (мир)
const BALL_R = 8;

const MOUTH_LO = PITCH_W / 2 - GOAL_HALF;
const MOUTH_HI = PITCH_W / 2 + GOAL_HALF;
// Докуда ищется адресат паса низом. Пропорция от длины поля: игроки в составе
// расставлены долями от неё, поэтому фиксированный радиус на большом поле
// переставал доставать до партнёров и пасы уходили в пустоту.
const PASS_RANGE = PITCH_L * 0.38;

// ---- Тюнинг ----
// Длительность матча задаётся перед стартом (главное меню / лобби сетевой игры).
const MATCH_MIN_DEF = 2, MATCH_MIN_LO = 0.5, MATCH_MIN_HI = 60;
let matchMinutes = MATCH_MIN_DEF;
let MATCH_SECONDS = matchMinutes * 60;

/* Все настраиваемые числа физики живут в physics.js — там и только там их
   правят «навсегда». Здесь они лишь раскладываются по переменным, которые
   симуляция читает каждый кадр (ползунки админки пишут прямо в них).
   Сила паса/удара зависит от заряда шкалы усилия (min при тапе, max при полном).
   Подброс удара растёт как f² — почти весь диапазон это резкий низкий удар.
   Дальность навеса ≈ speed · (2·loft/GRAV) − потери на трении. */
const PHYSICS = window.PHYSICS;
let SPEED = PHYSICS.SPEED;
let SPRINT = PHYSICS.SPRINT;
let GK_SPEED = PHYSICS.GK_SPEED;
let GK_OUT_MAX = PHYSICS.GK_OUT_MAX;
let GK_RUSH_R = PHYSICS.GK_RUSH_R;
let GK_DIVE_SPEED = PHYSICS.GK_DIVE_SPEED;
let GK_REACH = PHYSICS.GK_REACH;
const GK_DIVE_TIME = 0.5;    // сколько длится сам бросок
const GK_GETUP_TIME = 0.55;  // и сколько вратарь поднимается после него
let ACCEL = PHYSICS.ACCEL;
let CTRL_R = PHYSICS.CTRL_R;
let RECEIVE_ASSIST_R = PHYSICS.RECEIVE_ASSIST_R;
let RECEIVE_ASSIST_SPEED = PHYSICS.RECEIVE_ASSIST_SPEED;
let TACKLE_R = PHYSICS.TACKLE_R;
let TACKLE_STEAL_R = PHYSICS.TACKLE_STEAL_R;
let STEAL_RATE = PHYSICS.STEAL_RATE;
let DRIBBLE_AHEAD = PHYSICS.DRIBBLE_AHEAD;
let PASS_MIN = PHYSICS.PASS_MIN, PASS_MAX = PHYSICS.PASS_MAX;
let SHOT_MIN = PHYSICS.SHOT_MIN, SHOT_MAX = PHYSICS.SHOT_MAX;
let SHOT_MIN_LOFT = PHYSICS.SHOT_MIN_LOFT, SHOT_MAX_LOFT = PHYSICS.SHOT_MAX_LOFT;
let LOB_MIN_SPEED = PHYSICS.LOB_MIN_SPEED, LOB_MAX_SPEED = PHYSICS.LOB_MAX_SPEED;
let LOB_MIN_LOFT = PHYSICS.LOB_MIN_LOFT, LOB_MAX_LOFT = PHYSICS.LOB_MAX_LOFT;
let CHARGE_TIME = PHYSICS.CHARGE_TIME;
let CHARGE_MIN = PHYSICS.CHARGE_MIN;
let GRAV = PHYSICS.GRAV;
let BOUNCE = PHYSICS.BOUNCE;
let GROUND_FRICTION = PHYSICS.GROUND_FRICTION;
let AIR_FRICTION = PHYSICS.AIR_FRICTION;

/* =========================================================================
   Где разрешён мультиплеер.
   Сетевая игра ходит к внешнему брокеру PeerJS, а игровые площадки
   (Яндекс Игры, VK Play) режут внешние запросы своей политикой CSP. Поэтому
   на «своих» доменах мультиплеер есть, на чужих — только матч с ИИ.
   Чтобы включить его ещё где-то, достаточно дописать хост сюда.
   Для проверки: ?mp=1 включает принудительно, ?mp=0 выключает.
   ========================================================================= */
const MP_HOSTS = [
  "zyablikovalex-art.github.io",  // боевой адрес
  "localhost", "127.0.0.1",       // локальная разработка
];

function multiplayerAllowed() {
  try {
    const force = new URL(location.href).searchParams.get("mp");
    if (force === "1") return true;
    if (force === "0") return false;
    return MP_HOSTS.indexOf(location.hostname) !== -1;
  } catch (_) { return false; }
}

const canvas = document.getElementById("pitch");
let camX = PITCH_L / 2, camZ = PITCH_W / 2;
let panX = 0, panZ = 0, leadX = 0, leadZ = 0;
let prevCamX = camX, prevCamZ = camZ;
function resetCamera() {
  prevCamX = camX = PITCH_L / 2;
  prevCamZ = camZ = PITCH_W / 2;
  panX = panZ = leadX = leadZ = 0;
}

function resize() {
  if (window.Scene3D) Scene3D.resize();
  fitMenuStage();
}
window.addEventListener("resize", resize);

// Макет меню нарисован под 1280×720 — целиком вписываем его в экран.
function fitMenuStage() {
  const st = document.getElementById("mstage");
  if (!st) return;
  const s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
  st.style.transform = "translate(-50%, -50%) scale(" + s + ")";
}

// Допустимый диапазон камеры: у ближней бровки не выходим за пределы поля.
// wide=true — празднование: камере разрешено доехать вплотную к воротам,
// иначе она встаёт в 15 м от них и сетка остаётся у самого края кадра.
function camClamp(x, wide) {
  const half = wide ? 120 : VIS_NEAR / 2;
  return clamp(x, half, PITCH_L - half);
}

// ---- Мелкие утилиты ----
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function hyp(a, b) { return Math.hypot(a, b); }
function dist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }
// Детерминированный псевдослучай (Math.random в этом окружении недоступен).
function nrand(n) { const x = Math.sin(n) * 43758.5453; return x - Math.floor(x); }

// ---- Состав 5 на 5 (вратарь + 4 в поле, схема 2-2, как в мини-футболе) ----
// Доли коробки: fx от своих ворот, fz по ширине.
// Компактная: четверо полевых на 5 на 5 держатся близко друг к другу,
// иначе на площадке Rush между ними по десять метров и играть просторно.
const FORMATION = [
  { fx: 0.07, fz: 0.50, gk: true }, // вратарь
  { fx: 0.32, fz: 0.38 },           // защитники
  { fx: 0.32, fz: 0.62 },
  { fx: 0.50, fz: 0.42 },           // нападающие
  { fx: 0.50, fz: 0.58 },
];

// ---- Игроки ----
// team 0 = ВЫ (атакует влево, защищает ворота x=0)
// team 1 = ИИ (атакует влево, защищает правые ворота x=PITCH_L)
const players = [];
function makeTeam(team) {
  for (let i = 0; i < FORMATION.length; i++) {
    const f = FORMATION[i];
    const hx = team === 0 ? f.fx * PITCH_L : (1 - f.fx) * PITCH_L;
    const hz = f.fz * PITCH_W;
    players.push({
      id: players.length, team, isGK: !!f.gk,
      home: { x: hx, z: hz },
      x: hx, z: hz, vx: 0, vz: 0,
      dirx: team === 0 ? 1 : -1, dirz: 0,
      runPhase: i * 0.7,
    });
  }
}
makeTeam(0);
makeTeam(1);

const ball = { x: PITCH_L / 2, z: PITCH_W / 2, h: 0, vx: 0, vz: 0, vh: 0, owner: null, cooldown: 0, lastTeam: 0 };

// ---- Состояние матча ----
let state = "menu";        // menu | playing | over
let scoreYou = 0, scoreCpu = 0;
const stats = [0, 1].map(() => ({ shots: 0, passes: 0, saves: 0, fouls:0, yellow:0, red:0 }));
let timeLeft = MATCH_SECONDS;
let celebrate = 0;
const CELEBRATE_TIME = 3.2;   // секунд празднования после гола
let celebrateTeam = 0;       // кто забил — у них подняты руки
let pendingKick = 0;         // кто начнёт с центра, когда празднование кончится
let goalAt = null;           // где мяч пересёк линию
let scorer = null;           // кто забил — на нём держится камера в празднование
let netHitSeq = 0;
let netHits = []; // Последние контакты, включая несколько ударов за сетевой кадр.

let lastGoal = null;
let restartMsg = "", restartMsgT = 0; // подпись типа возобновления игры
// Режим: 'ai' — соперник под управлением ИИ (как было); 'host' — мы считаем
// матч и принимаем ввод соперника; 'guest' — матч считает соперник, мы шлём
// ввод и рисуем присланное состояние.
let netMode = "ai";
let myTeam = 0;            // за какую команду играю я (гость играет за 1)
const activeOf = [null, null]; // активный игрок каждой команды
let active = null;         // активный игрок МОЕЙ команды (= activeOf[myTeam])
// Ввод соперника по сети (используется хостом)
const remote = { vec: { x: 0, z: 0 }, sprint: false, brace: false, queue: [] };
let F = 0;                 // счётчик кадров (для детерминированного «рандома»)

const el = {
  scoreYou: document.getElementById("scoreYou"),
  scoreCpu: document.getElementById("scoreCpu"),
  clock: document.getElementById("clock"),
  overlay: document.getElementById("overlay"),
  overlayText: document.getElementById("overlayText"),
  startBtn: document.getElementById("startBtn"),
  installHint: document.getElementById("installHint"),
  gamepad: document.getElementById("gamepad"),
  cineBig: document.getElementById("cineBig"),
  cineSub: document.getElementById("cineSub"),
  settingsBtn: document.getElementById("settingsBtn"),
  settings: document.getElementById("settings"),
  angleRange: document.getElementById("angleRange"),
  heightRange: document.getElementById("heightRange"),
  angleVal: document.getElementById("angleVal"),
  heightVal: document.getElementById("heightVal"),
  settingsClose: document.getElementById("settingsClose"),
  settingsReset: document.getElementById("settingsReset"),
  netBtn: document.getElementById("mNet"),
  menuUI: document.getElementById("menuUI"),
  mstage: document.getElementById("mstage"),
  mPlay: document.getElementById("mPlay"),
  mVersion: document.getElementById("mVersion"),
  howto: document.getElementById("howto"),
  howtoGo: document.getElementById("howtoGo"),
  freezeOpp: document.getElementById("freezeOpp"),
  trainBadge: document.getElementById("trainBadge"),
  netLenRow: document.getElementById("netLenRow"),
  netPanel: document.getElementById("netPanel"),
  netCodeInput: document.getElementById("netCodeInput"),
  netLocal: document.getElementById("netLocal"),
  netStatus: document.getElementById("netStatus"),
  netGo: document.getElementById("netGo"),
  netStart: document.getElementById("netStart"),
  netCancel: document.getElementById("netCancel"),
  netCopy: document.getElementById("netCopy"),
  netLog: document.getElementById("netLog"),
};

/* =========================================================================
   Настройки камеры (угол/высота) — панель с ползунками, сохраняются локально
   ========================================================================= */
const CAM_DEFAULTS = { angle: 31, height: 12 };
// v1 мерил высоту от старой точки взгляда, v2 — от футбольного поля,
// v3 — от коробки 40x20. Все три на площадке Rush дают не тот план,
// поэтому выбрасываем: иначе сохранённая настройка молча перекрывает новый
// дефолт и правка камеры до игрока просто не доезжает.
const CAM_STORE_V = 5;
let paused = false;
// Демо-режим: пока открыта панель физики, играют оба ИИ (только в матче с ИИ —
// в сетевой игре командой соперника управляет живой человек).
let autoPlay = false;
// Тренировочный режим: команда соперника стоит на месте и не отбирает мяч.
// Только в матче с ИИ — в сетевой игре той командой играет живой человек.
let freezeOpp = false;

function isFrozen(p) { return p.off || p.fall || freezeOpp && netMode === "ai" && p.team !== myTeam; }

function applyCamSettings(s, save) {
  Scene3D.setCamera(s);
  const cur = Scene3D.getCamera();
  if (el.angleRange) el.angleRange.value = cur.angle;
  if (el.heightRange) el.heightRange.value = cur.height;
  if (el.angleVal) el.angleVal.textContent = Math.round(cur.angle) + "°";
  if (el.heightVal) el.heightVal.textContent = cur.height;
  if (save) {
    try { localStorage.setItem("cam", JSON.stringify({ v: CAM_STORE_V, angle: cur.angle, height: cur.height })); } catch (_) {}
  }
}

function loadCamSettings() {
  let s = null;
  try {
    const raw = localStorage.getItem("cam");
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.v === CAM_STORE_V && p.angle != null) s = p;
      else localStorage.removeItem("cam");
    }
  } catch (_) {}
  applyCamSettings(s || CAM_DEFAULTS, false);
}

/* =========================================================================
   Админка физики: живые ползунки. Значения пишутся прямо в переменные,
   которые симуляция читает каждый кадр, поэтому эффект виден сразу.
   ========================================================================= */
/* Живой расчёт траектории навеса — иначе два ползунка, произведение которых
   даёт дальность, приходится подбирать вслепую.
   время полёта  = 2·loft/GRAV        (вертикаль тормозит только гравитация)
   вершина       = loft²/(2·GRAV)
   дальность     = ∫ speed·e^(−AIR·t) = speed/AIR · (1 − e^(−AIR·flight)) */
function lobFlight(f) {
  const speed = LOB_MIN_SPEED + f * (LOB_MAX_SPEED - LOB_MIN_SPEED);
  const loft = LOB_MIN_LOFT + f * (LOB_MAX_LOFT - LOB_MIN_LOFT);
  const time = 2 * loft / GRAV;
  return { speed, loft, time, apex: loft * loft / (2 * GRAV), dist: speed * airReach(time) };
}

// Путь, который мяч проходит по горизонтали за время t на единичной скорости.
// При нулевом трении это просто t.
function airReach(t) {
  return AIR_FRICTION > 1e-6 ? (1 - Math.exp(-AIR_FRICTION * t)) / AIR_FRICTION : t;
}

function lobPreview() {
  const row = (label, f) => {
    const r = lobFlight(f);
    return `${label}: вершина <b>${Math.round(r.apex)}</b> · дальность <b>${Math.round(r.dist)}</b> · ${r.time.toFixed(1)} с`;
  };
  return row("Полный заряд", 1) + "<br>" + row("Короткий тап", CHARGE_MIN) +
    `<br>Для масштаба: поле 1800 в ширину, игрок бежит ${Math.round(SPEED)} в секунду.`;
}

const PHYS_GROUPS = [
  { title: "Бег", items: [
    { k: "SPEED",  label: "Скорость бега", min: 40, max: 260, step: 2, get: () => SPEED,  set: (v) => SPEED = v },
    { k: "SPRINT", label: "Спринт",        min: 60, max: 320, step: 2, get: () => SPRINT, set: (v) => SPRINT = v },
    { k: "ACCEL",  label: "Ускорение (отклик)", min: 300, max: 4000, step: 50, get: () => ACCEL, set: (v) => ACCEL = v },
    { k: "GK_SPEED", label: "Скорость вратаря", min: 40, max: 220, step: 2, get: () => GK_SPEED, set: (v) => GK_SPEED = v },
  ]},
  { title: "Вратарь", items: [
    { k: "GK_SPEED", label: "Скорость", min: 60, max: 400, step: 2, get: () => GK_SPEED, set: (v) => GK_SPEED = v },
    { k: "GK_OUT_MAX", label: "Максимальный выход", min: 40, max: 700, step: 10, get: () => GK_OUT_MAX, set: (v) => GK_OUT_MAX = v },
    { k: "GK_RUSH_R", label: "Дистанция выхода на мяч", min: 100, max: 1200, step: 10, get: () => GK_RUSH_R, set: (v) => GK_RUSH_R = v },
    { k: "GK_DIVE_SPEED", label: "Скорость броска", min: 200, max: 1200, step: 10, get: () => GK_DIVE_SPEED, set: (v) => GK_DIVE_SPEED = v },
    { k: "GK_REACH", label: "Радиус приёма мяча", min: 30, max: 220, step: 5, get: () => GK_REACH, set: (v) => GK_REACH = v },
  ]},
  { title: "Мяч", items: [
    { k: "GRAV",   label: "Гравитация",    min: 200, max: 1400, step: 20, get: () => GRAV,   set: (v) => GRAV = v },
    { k: "BOUNCE", label: "Отскок от газона", min: 0, max: 0.9, step: 0.05, get: () => BOUNCE, set: (v) => BOUNCE = v },
    { k: "GROUND_FRICTION", label: "Трение о газон", min: 0.2, max: 3, step: 0.05, get: () => GROUND_FRICTION, set: (v) => GROUND_FRICTION = v },
    { k: "AIR_FRICTION",    label: "Сопротивление воздуха", min: 0, max: 1, step: 0.02, get: () => AIR_FRICTION, set: (v) => AIR_FRICTION = v },
  ]},
  { title: "Пас", items: [
    { k: "PASS_MIN", label: "Сила: короткий тап", min: 100, max: 700, step: 10, get: () => PASS_MIN, set: (v) => PASS_MIN = v },
    { k: "PASS_MAX", label: "Сила: полный заряд", min: 300, max: 1400, step: 10, get: () => PASS_MAX, set: (v) => PASS_MAX = v },
  ]},
  { title: "Удар", items: [
    { k: "SHOT_MIN", label: "Сила: минимум", min: 200, max: 900, step: 10, get: () => SHOT_MIN, set: (v) => SHOT_MIN = v },
    { k: "SHOT_MAX", label: "Сила: максимум", min: 400, max: 1600, step: 10, get: () => SHOT_MAX, set: (v) => SHOT_MAX = v },
    { k: "SHOT_MIN_LOFT", label: "Вверх: минимум", min: 0, max: 200, step: 5, get: () => SHOT_MIN_LOFT, set: (v) => SHOT_MIN_LOFT = v },
    { k: "SHOT_MAX_LOFT", label: "Вверх: максимум", min: 100, max: 900, step: 10, get: () => SHOT_MAX_LOFT, set: (v) => SHOT_MAX_LOFT = v },
  ]},
  { title: "Навес", note: lobPreview, items: [
    // «минимум» — это конец шкалы при нулевом заряде, а не то, что даёт тап:
    // CHARGE_MIN не даёт f опуститься ниже 0.32. Реальные значения для тапа
    // и для полного заряда показывает расчёт под группой.
    { k: "LOB_MIN_SPEED", label: "Вперёд: минимум", min: 60, max: 800, step: 10, get: () => LOB_MIN_SPEED, set: (v) => LOB_MIN_SPEED = v },
    { k: "LOB_MAX_SPEED", label: "Вперёд: максимум", min: 300, max: 1800, step: 10, get: () => LOB_MAX_SPEED, set: (v) => LOB_MAX_SPEED = v },
    { k: "LOB_MIN_LOFT", label: "Вверх: минимум", min: 20, max: 500, step: 10, get: () => LOB_MIN_LOFT, set: (v) => LOB_MIN_LOFT = v },
    { k: "LOB_MAX_LOFT", label: "Вверх: максимум", min: 100, max: 1000, step: 10, get: () => LOB_MAX_LOFT, set: (v) => LOB_MAX_LOFT = v },
  ]},
  { title: "Шкала усилия", items: [
    { k: "CHARGE_TIME", label: "Время до максимума, с", min: 0.2, max: 2, step: 0.05, get: () => CHARGE_TIME, set: (v) => CHARGE_TIME = v },
    { k: "CHARGE_MIN",  label: "Доля силы при тапе", min: 0.05, max: 1, step: 0.01, get: () => CHARGE_MIN, set: (v) => CHARGE_MIN = v },
  ]},
  { title: "Борьба за мяч", items: [
    { k: "CTRL_R", label: "Радиус подбора", min: 10, max: 70, step: 1, get: () => CTRL_R, set: (v) => CTRL_R = v },
    { k: "RECEIVE_ASSIST_R", label: "Дистанция помощи при приёме", min: 0, max: 90, step: 1, get: () => RECEIVE_ASSIST_R, set: (v) => RECEIVE_ASSIST_R = v },
    { k: "RECEIVE_ASSIST_SPEED", label: "Скорость доводки при приёме", min: 0, max: 150, step: 5, get: () => RECEIVE_ASSIST_SPEED, set: (v) => RECEIVE_ASSIST_SPEED = v },
    { k: "TACKLE_STEAL_R", label: "Радиус моего отбора", min: 15, max: 120, step: 1, get: () => TACKLE_STEAL_R, set: (v) => TACKLE_STEAL_R = v },
    { k: "TACKLE_R", label: "Радиус отбора ИИ", min: 10, max: 70, step: 1, get: () => TACKLE_R, set: (v) => TACKLE_R = v },
    { k: "STEAL_RATE", label: "Частота отбора ИИ, 1/с", min: 0, max: 8, step: 0.1, get: () => STEAL_RATE, set: (v) => STEAL_RATE = v },
    { k: "DRIBBLE_AHEAD", label: "Вынос мяча при ведении", min: 5, max: 60, step: 1, get: () => DRIBBLE_AHEAD, set: (v) => DRIBBLE_AHEAD = v },
  ]},
];

const PHYS_ITEMS = PHYS_GROUPS.reduce((a, g) => a.concat(g.items), []);
// Значения «из кода» — то, что записано в physics.js. Ползунки хранят только
// отличия от них, поэтому правка physics.js доезжает до игрока даже после того,
// как он что-то покрутил: перетираются лишь реально сдвинутые параметры.
const PHYS_DEFAULTS = {};
PHYS_ITEMS.forEach((it) => { PHYS_DEFAULTS[it.k] = it.get(); });

function physFmt(it) {
  const v = it.get();
  return it.step < 1 ? v.toFixed(2).replace(/0$/, "") : String(Math.round(v));
}

function physChanged(it) { return Math.abs(it.get() - PHYS_DEFAULTS[it.k]) > 1e-9; }

// Пересчёт живых подсказок под группами (гравитация и трение влияют на навес,
// поэтому обновляем все, а не только ту группу, где двигали ползунок).
function refreshPhysNotes() {
  document.querySelectorAll("#physList .phys-live").forEach((el2) => {
    const g = PHYS_GROUPS[+el2.dataset.note];
    if (g && g.note) el2.innerHTML = g.note();
  });
}

function buildPhysUI() {
  const host = document.getElementById("physList");
  if (!host) return;
  host.innerHTML = PHYS_GROUPS.map((g, gi) =>
    `<div class="phys-group">${g.title}</div>` + g.items.map((it) =>
      `<label class="prow">
         <span class="prow-top"><span>${it.label}</span><b data-v="${it.k}" class="${physChanged(it) ? "changed" : ""}">${physFmt(it)}</b></span>
         <input type="range" data-k="${it.k}" min="${it.min}" max="${it.max}" step="${it.step}" value="${it.get()}" />
       </label>`).join("") +
    (g.note ? `<div class="phys-live" data-note="${gi}">${g.note()}</div>` : "")
  ).join("");

  host.querySelectorAll("input[type=range]").forEach((inp) => {
    const it = PHYS_ITEMS.find((x) => x.k === inp.dataset.k);
    inp.addEventListener("input", () => {
      it.set(parseFloat(inp.value));
      const b = host.querySelector(`b[data-v="${it.k}"]`);
      b.textContent = physFmt(it);
      b.classList.toggle("changed", physChanged(it));
      refreshPhysNotes();
      savePhys();
    });
    // после отпускания снимаем фокус — иначе стрелки будут двигать ползунок, а не игрока
    inp.addEventListener("change", () => inp.blur());
  });
}

// В localStorage кладём ТОЛЬКО отличия от physics.js. Иначе один раз тронутая
// панель заморозила бы у игрока весь набор чисел, и правки в коде до него бы не дошли.
const PHYS_STORE_V = 2;   // v1 хранил все 25 чисел целиком — такие записи выбрасываем

function savePhys() {
  const d = {};
  PHYS_ITEMS.forEach((it) => { if (physChanged(it)) d[it.k] = it.get(); });
  try {
    if (Object.keys(d).length) localStorage.setItem("phys", JSON.stringify({ v: PHYS_STORE_V, d }));
    else localStorage.removeItem("phys");
  } catch (_) {}
}

function loadPhys() {
  try {
    const raw = localStorage.getItem("phys");
    if (!raw) return;
    const o = JSON.parse(raw);
    if (!o || o.v !== PHYS_STORE_V) { localStorage.removeItem("phys"); return; }
    PHYS_ITEMS.forEach((it) => { if (typeof o.d[it.k] === "number") it.set(o.d[it.k]); });
  } catch (_) {}
}

function resetPhys() {
  PHYS_ITEMS.forEach((it) => it.set(PHYS_DEFAULTS[it.k]));
  savePhys();
  buildPhysUI();
}

// Готовое содержимое physics.js с текущими значениями — заменить файл в репозитории,
// и подобранная физика становится общей для всех запусков и всех игроков.
function physAsCode() {
  const num = (it) => (it.step < 1 ? +it.get().toFixed(3) : Math.round(it.get()));
  const pad = (s, n) => s + " ".repeat(Math.max(1, n - s.length));
  const body = PHYS_GROUPS.map((g) =>
    "  // " + g.title + "\n" + g.items.map((it) =>
      "  " + pad(it.k + ": " + num(it) + ",", 26) + "// " + it.label
    ).join("\n")
  ).join("\n\n");
  return '"use strict";\n' +
    "/* =========================================================================\n" +
    "   Настройки физики — единственное место, где живут числа.\n\n" +
    "   Менять можно двумя способами:\n" +
    "     1) прямо здесь руками — это просто числа, математики тут нет;\n" +
    "     2) ползунками в игре (⚙ → «Физика»), а потом нажать «Экспорт» —\n" +
    "        кнопка отдаёт готовое содержимое ЭТОГО файла, останется заменить.\n\n" +
    "   Значения отсюда — общие для всех запусков и всех игроков. Ползунки в игре\n" +
    "   переопределяют их только в текущем браузере и только те параметры, которые\n" +
    "   реально двигали: всё остальное продолжает браться отсюда.\n" +
    "   ========================================================================= */\n" +
    "window.PHYSICS = {\n" + body + "\n};\n";
}

/* ---- Тренировочный режим ---- */
function applyFreezeOpp(on, save) {
  freezeOpp = !!on;
  if (el.freezeOpp) {
    el.freezeOpp.checked = freezeOpp;
    // В сетевой игре той командой играет человек — замораживать нечего.
    el.freezeOpp.disabled = netMode !== "ai";
  }
  // Режим переживает закрытие панели, поэтому о нём напоминает плашка в HUD.
  if (el.trainBadge) el.trainBadge.hidden = !(freezeOpp && netMode === "ai");
  if (save) { try { localStorage.setItem("freezeOpp", freezeOpp ? "1" : "0"); } catch (_) {} }
}

if (el.freezeOpp) el.freezeOpp.addEventListener("change", () => applyFreezeOpp(el.freezeOpp.checked, true));
try { applyFreezeOpp(localStorage.getItem("freezeOpp") === "1", false); } catch (_) { applyFreezeOpp(false, false); }

/* ---- Вкладки панели ---- */
let settingsTab = "cam";

function setSettingsTab(tab) {
  settingsTab = tab;
  document.querySelectorAll(".stab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  const cam = document.getElementById("paneCam"), phys = document.getElementById("panePhys");
  if (cam) cam.hidden = tab !== "cam";
  if (phys) phys.hidden = tab !== "phys";
  const copy = document.getElementById("settingsCopy");
  if (copy) copy.hidden = tab !== "phys";
  // На вкладке физики матч продолжается и панель не перекрывает игру,
  // чтобы можно было двигать ползунок и сразу видеть результат.
  const live = tab === "phys";
  el.settings.classList.toggle("live", live);
  paused = !live && state === "playing";
  // На вкладке физики отдаём обе команды ИИ — смотрим игру со стороны.
  autoPlay = live && netMode === "ai";
}

document.querySelectorAll(".stab").forEach((b) =>
  b.addEventListener("click", () => setSettingsTab(b.dataset.tab)));

const copyBtn = document.getElementById("settingsCopy");
if (copyBtn) copyBtn.addEventListener("click", () => {
  const text = physAsCode();
  const flash = (msg) => { copyBtn.textContent = msg; setTimeout(() => copyBtn.textContent = "Экспорт", 1600); };
  // Запасной путь: скрытая textarea + execCommand — работает там, где нет
  // clipboard API (http-страница, старый WebView).
  const legacy = () => {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;left:-9999px";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) {}
    ta.remove();
    flash(ok ? "Скопировано" : "См. консоль");
    if (!ok) console.log(text);
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => flash("Скопировано"), legacy);
  else legacy();
});

function openSettings() {
  if (!el.settings) return;
  resetCharge();
  pad.brace = pad.sprint = false;
  stickReset();
  keyHeld.clear();
  el.settings.hidden = false;
  setSettingsTab(settingsTab);   // паузу решает вкладка
}
function closeSettings() {
  if (!el.settings) return;
  el.settings.hidden = true;
  el.settings.classList.remove("live");
  paused = false;
  autoPlay = false;   // управление возвращается игроку
}

if (el.settingsBtn) el.settingsBtn.addEventListener("click", openSettings);
if (el.settingsClose) el.settingsClose.addEventListener("click", closeSettings);
if (el.settingsReset) el.settingsReset.addEventListener("click", () => {
  if (settingsTab === "phys") resetPhys();
  else applyCamSettings(CAM_DEFAULTS, true);
});
if (el.angleRange) el.angleRange.addEventListener("input", () => applyCamSettings({ angle: +el.angleRange.value }, true));
if (el.heightRange) el.heightRange.addEventListener("input", () => applyCamSettings({ height: +el.heightRange.value }, true));

/* =========================================================================
   Запрет масштабирования на мобильных (iOS Safari игнорирует user-scalable=no).
   Гасим пинч-жесты и двойной тап, не мешая кнопкам/джойстику.
   ========================================================================= */
document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
document.addEventListener("gesturechange", (e) => e.preventDefault(), { passive: false });
document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });
let lastTouchEnd = 0;
document.addEventListener("touchend", (e) => {
  const now = e.timeStamp;
  // Гасим только быстрый повторный тап (double-tap zoom), не трогая кнопки.
  if (now - lastTouchEnd <= 350 && !(e.target && e.target.closest && e.target.closest("button"))) {
    e.preventDefault();
  }
  lastTouchEnd = now;
}, { passive: false });

/* =========================================================================
   Ввод: экранный геймпад + клавиатура
   ========================================================================= */
const pad = { sprint: false, brace: false };
const actionQueue = []; // 'switch' | {type:'pass'|'shoot'|'tackle'|'slide', power}

// Заряд усилия для паса/удара (удержание кнопки).
const charge = { action: null, t: 0 };
const barEl = document.getElementById("powerbar");
const barFillEl = document.getElementById("powerfill");

function showPowerBar(action, frac) {
  if (!barEl || !barFillEl) return;
  barEl.hidden = false;
  barFillEl.style.width = Math.round(frac * 100) + "%";
  barFillEl.style.background =
    action === "shoot" ? "#ff5a4d" : action === "lob" ? "#40c86a" : "#4a90ff";
}
function hidePowerBar() { if (barEl) barEl.hidden = true; }

function beginPass() {
  if (decision?.penalty) return;
  if (state !== "playing" || active?.strike || active?.fall || (decision && (!decision.ready || decision.team!==myTeam))) return;
  if (active && ball.owner === active) { charge.action = "pass"; charge.t = 0; }
  else actionQueue.push({ type: "tackle" }); // мяч не у нас — сразу отбор
}
function beginShoot() {
  if (state !== "playing" || active?.strike || active?.fall || (decision && (!decision.ready || decision.team!==myTeam))) return;
  if (active && ball.owner === active) { charge.action = "shoot"; charge.t = 0; }
  else actionQueue.push({ type:"slide" });
}
function beginLob() {
  if (decision?.penalty) return;
  if (state !== "playing" || active?.strike || active?.fall || (decision && (!decision.ready || decision.team!==myTeam))) return;
  if (active && ball.owner === active) { charge.action = "lob"; charge.t = 0; }
}
function releaseCharge(action) {
  if (charge.action !== action) return;
  const f = CHARGE_MIN + Math.min(1, charge.t / CHARGE_TIME) * (1 - CHARGE_MIN);
  actionQueue.push({ type: action, power: f });
  charge.action = null; charge.t = 0;
  hidePowerBar();
}
function resetCharge() { charge.action = null; charge.t = 0; hidePowerBar(); }

// Экранный джойстик (аналоговый). База зафиксирована, ручка тянется к пальцу.
const stick = { active: false, id: null, cx: 0, cy: 0, jx: 0, jy: 0, R: 46 };
const stickEl = document.getElementById("stick");
const knobEl = document.getElementById("knob");

function stickSet(clientX, clientY) {
  let dx = clientX - stick.cx;
  let dy = clientY - stick.cy;
  const d = hyp(dx, dy);
  if (d > stick.R) { dx = dx / d * stick.R; dy = dy / d * stick.R; }
  stick.jx = dx / stick.R;
  stick.jy = dy / stick.R;
  if (knobEl) knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
}
function stickReset() {
  stick.active = false; stick.id = null; stick.jx = 0; stick.jy = 0;
  if (knobEl) knobEl.style.transform = "translate(0px, 0px)";
}
if (stickEl) {
  stickEl.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const r = stickEl.getBoundingClientRect();
    stick.cx = r.left + r.width / 2;
    stick.cy = r.top + r.height / 2;
    stick.R = r.width * 0.36;
    stick.active = true; stick.id = e.pointerId;
    stickSet(e.clientX, e.clientY);
    try { stickEl.setPointerCapture(e.pointerId); } catch (_) {}
  });
  stickEl.addEventListener("pointermove", (e) => {
    if (!stick.active || e.pointerId !== stick.id) return;
    stickSet(e.clientX, e.clientY);
  });
  const up = (e) => { if (e.pointerId === stick.id) stickReset(); };
  stickEl.addEventListener("pointerup", up);
  stickEl.addEventListener("pointercancel", up);
  stickEl.addEventListener("contextmenu", (e) => e.preventDefault());
}

// Кнопки действий: ⚡Спринт (удержание), ⇄Смена (тап), ПАС/Отбор и УДАР (заряд).
if (el.gamepad) {
  el.gamepad.querySelectorAll("[data-btn]").forEach((btn) => {
    const name = btn.dataset.btn;
    const press = (e) => {
      e.preventDefault();
      btn.classList.add("pressed");
      if (name === "pass") beginPass();
      else if (name === "shoot") beginShoot();
      else if (name === "lob") beginLob();
      else if (name === "switch") { if (state === "playing") { pad.brace = true; actionQueue.push("switch"); } }
      else pad[name] = true; // sprint
      try { btn.setPointerCapture(e.pointerId); } catch (_) {}
    };
    const release = (e) => {
      btn.classList.remove("pressed");
      if (name === "pass") releaseCharge("pass");
      else if (name === "shoot") releaseCharge("shoot");
      else if (name === "lob") releaseCharge("lob");
      else if (name === "switch") pad.brace = false;
      else pad[name] = false;
    };
    btn.addEventListener("pointerdown", press);
    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("pointerleave", release);
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
  });
}

// Клавиатура (ПК): стрелки — движение, D — удар/подкат, S — пас/отбор,
// Пробел — смена игрока или защита мяча корпусом, Shift — ускорение.
const keyHeld = new Set();
const MOVE_KEYS = ["arrowup", "arrowdown", "arrowleft", "arrowright"];

/* Клавишу опознаём по e.code — это физическая позиция на клавиатуре, она не
   зависит от раскладки. e.key в русской раскладке отдаёт «ы», «в», «ф»
   вместо s, d, a, из-за чего пас, удар и навес просто не срабатывали.
   Приводим к прежним обозначениям, чтобы остальной код не менялся. */
function keyId(e) {
  const c = e.code;
  if (c) {
    if (c.length === 4 && c.startsWith("Key")) return c[3].toLowerCase();
    if (c === "Space") return " ";
    if (c === "ShiftLeft" || c === "ShiftRight") return "shift";
    if (c.startsWith("Arrow")) return c.toLowerCase();
  }
  const k = (e.key || "").toLowerCase();   // запасной путь для старых браузеров
  return k === "spacebar" ? " " : k;
}

window.addEventListener("keydown", (e) => {
  if (state === "intro" && e.code === "Space" && netMode !== "guest") {
    e.preventDefault();
    skipIntro();
    return;
  }
  if (state !== "playing" || paused) return;
  const k = keyId(e);
  if (MOVE_KEYS.includes(k) || k === " " || k === "shift" || k === "s" || k === "d" || k === "a") e.preventDefault();
  if (keyHeld.has(k)) return; // без автоповтора
  keyHeld.add(k);
  if (state === "playing") {
    if (k === "s") beginPass();
    if (k === "d") beginShoot();
    if (k === "a") beginLob();
    if (k === " ") actionQueue.push("switch");
  }
});
window.addEventListener("keyup", (e) => {
  const k = keyId(e);
  keyHeld.delete(k);
  if (k === "s") releaseCharge("pass");
  if (k === "d") releaseCharge("shoot");
  if (k === "a") releaseCharge("lob");
});

function inputVector() {
  // Клавиатура (только стрелки, полная скорость).
  // Камера смотрит вдоль -x, поэтому экранная «право/лево» = мировая -x/+x.
  let dx = 0, dz = 0;
  if (keyHeld.has("arrowleft")) dx += 1;   // влево на экране = +x в мире
  if (keyHeld.has("arrowright")) dx -= 1;  // вправо на экране = -x в мире
  if (keyHeld.has("arrowup")) dz += 1;     // вверх по экрану = дальняя сторона
  if (keyHeld.has("arrowdown")) dz -= 1;
  if (dx || dz) { const m = hyp(dx, dz); return { x: dx / m, z: dz / m }; }
  // Джойстик (аналогово: модуль вектора = сила нажатия)
  if (stick.active) {
    const mag = hyp(stick.jx, stick.jy);
    if (mag > 0.14) return { x: -stick.jx, z: -stick.jy };
  }
  return { x: 0, z: 0 };
}
window.addEventListener("blur", () => {
  keyHeld.clear(); pad.brace = pad.sprint = false; stickReset(); resetCharge();
});
function braceHeld() { return pad.brace || keyHeld.has(" "); }
function sprintHeld() { return pad.sprint || keyHeld.has("shift"); }

/* =========================================================================
   Движение и физика
   ========================================================================= */
function strideLength(speed) {
  return 72 + Math.min(1,speed/370)*92;
}
function advanceStride(p, speed, dt) {
  p.runPhase += speed * dt * 2 * Math.PI / strideLength(speed);
}

// Инерция разворота в радианах в секунду. При развороте на 180° сохраняем
// сторону первого шага, даже если на следующем такте цель чуть сместилась.
function turnRunner(p, wx, wz, dt) {
  const input = hyp(wx,wz);
  const a = Math.atan2(p.dirx,p.dirz);
  let error = input > 0.02 ? Math.atan2(wx*p.dirz-wz*p.dirx,wx*p.dirx+wz*p.dirz) : 0;
  let rate = p.turnRate || 0;
  if (Math.abs(error)>2.94 && Math.abs(rate)>1) error = Math.sign(rate)*Math.abs(error);
  const speed = clamp(hyp(p.vx,p.vz)/SPRINT,0,1);
  const limit = 12.5 - 3.5*speed;
  const target = clamp(error*17,-limit,limit);
  rate += clamp(target-rate,-135*dt,135*dt);
  const step = Math.abs(rate*dt)>Math.abs(error) && rate*error>=0 ? error : rate*dt;
  p.turnRate = step === error ? 0 : rate;
  p.dirx = Math.sin(a+step); p.dirz = Math.cos(a+step);
  // Сбавляем скорость до переноса веса на другую ногу.
  return 1-0.84*clamp((Math.abs(error)-0.58)/1.9,0,1);
}

function moveActor(p, wx, wz, speed, dt) {
  if (!p.isGK) {
    p.stopping = !wx && !wz;
    // На длинном касании довершаем шаг к мячу при небольшом отклонении стика.
    // Резкая смена курса сразу передаёт управление игроку.
    if (p === ball.owner && !p.strike && dist(p,ball)>36) {
      const v = hyp(ball.vx,ball.vz);
      if (v>160 && wx*ball.vx+wz*ball.vz > 0.62*v) {
        const x = ball.x-p.x+ball.vx*0.32, z = ball.z-p.z+ball.vz*0.32;
        const len = hyp(x,z) || 1;
        const steer = 0.26;
        wx = x/len + steer*wx; wz = z/len + steer*wz;
        const norm = hyp(wx,wz);
        wx /= norm; wz /= norm;
        speed = Math.max(speed,Math.min(SPRINT,v+100));
      }
    }
    speed *= turnRunner(p,wx,wz,dt);
    if (p.strike && !p.strike.chasing) speed *= 0.58;
  }
  const tvx = wx * speed, tvz = wz * speed;
  // При смене направления сначала гасим инерцию. Ограничиваем ускорение
  // по длине вектора, чтобы диагональный рывок не давал преимущества.
  const delta = hyp(tvx - p.vx, tvz - p.vz);
  const braking = tvx * p.vx + tvz * p.vz < p.vx ** 2 + p.vz ** 2;
  const pace = Math.min(1, hyp(p.vx, p.vz) / SPRINT);
  const accel = ACCEL * (braking ? 1.17 : 0.9 - pace * 0.36);
  const k = Math.min(1 - Math.exp(-(braking ? 23 : 15) * dt), accel * dt / (delta || 1));
  p.vx += (tvx - p.vx) * k;
  p.vz += (tvz - p.vz) * k;
  if (wx === 0 && wz === 0 && hyp(p.vx, p.vz) < 2) p.vx = p.vz = 0;
  const x = p.x, z = p.z;
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  clampInsideBoards(p, PLR_R);
  if (dt<=0) return;
  p.vx = (p.x-x)/dt; p.vz = (p.z-z)/dt;
  const spd = hyp(p.vx,p.vz);
  if (spd > 2) {
    if (p.isGK) { p.dirx = p.vx/spd; p.dirz = p.vz/spd; }
    advanceStride(p,spd,dt);
  }
}

function moveTo(p, tx, tz, speed, dt) {
  const dx = tx - p.x, dz = tz - p.z, d = hyp(dx, dz);
  let wx = 0, wz = 0;
  if (d > 4) { const g = Math.min(1, d / 24); wx = dx / d * g; wz = dz / d * g; }
  moveActor(p, wx, wz, speed, dt);
}

function anyOpponentWithin(p, r) {
  for (const o of players) {
    if (o.off || o.fall || o.team === p.team) continue;
    if (dist(o, p) < r) return true;
  }
  return false;
}

// Нанести удар/пас: мяч становится свободным.
function kick(power, dx, dz, loft) {
  MatchAudio.hit(power);
  if (ball.owner) {
    if (!ball.owner.hands) {
      ball.owner.kickT = 0.32;
      const p = ball.owner;
      p.kickSide = p.strike?.side || 1;
      p.kickPower = clamp(power/SHOT_MAX,0.2,1);
      p.kickX = ball.x; p.kickZ = ball.z;
      p.kickDX = dx; p.kickDZ = dz;
    }
    ball.lastTeam = ball.owner.team;
    ball.lastTouch = ball.owner;
  }
  if (ball.owner?.hands) {
    // Бросок из рук и катящийся пас выпускаем с разной высоты.
    ball.owner.throwT = 0.34;
    ball.owner.dirx = dx; ball.owner.dirz = dz;
    ball.x = ball.owner.x + dx*24; ball.z = ball.owner.z + dz*24;
    ball.h = loft ? 56 : 5;
    ball.owner.hands = false;
    ball.owner.holdT = 0;
    ball.owner.saveDelay = 0.32;
  }
  ball.owner = ball.carrier = null;
  ball.cooldown = 0.065;
  ball.returnDelay = 0.23; // Не подбирать собственный пас сразу после удара.
  ball.spin = 0; ball.shotTeam = null; ball.backPassTeam = null;
  ball.receiver = null;
  ball.vx = dx * power;
  ball.vz = dz * power;
  ball.vh = loft || 0;
  if (loft > 0) ball.h = Math.max(ball.h, 1);
}

// f — доля усилия [0..1]. Для ИИ по умолчанию берём среднюю силу.
/* Удар. Прицел по створу задаётся боковой составляющей ввода: держишь
   джойстик к дальней бровке — бьёшь в дальний угол. Раньше здесь стояла
   константа «центр ворот», поэтому все удары шли в одну точку — ровно туда,
   где стоит вратарь. Без ввода (и у ИИ) целимся в дальний от вратаря угол.
   Точность падает с силой: пушечный удар уходит от прицела заметнее. */
function shotAimZ(p) {
  const inner = GOAL_HALF * 0.8;                 // полный прицел — не в штангу, а рядом с ней
  const iv = p.strike?.aim || inputVectorFor(p);
  let aim;
  if (Math.abs(iv.z) > 0.25) {
    aim = clamp(iv.z, -1, 1);
  } else {
    const gk = players.find((g) => g.isGK && g.team !== p.team);
    const off = gk ? (gk.z - PITCH_W / 2) / GOAL_HALF : 0;
    aim = clamp(-off * 1.4, -1, 1);
    // вратарь по центру — выбираем угол, а не бьём ему в руки
    if (Math.abs(aim) < 0.72) {
      const corner = Math.abs(off) > 0.07 ? -Math.sign(off) : (nrand(p.id * 3.3 + scoreYou + scoreCpu) < 0.5 ? -1 : 1);
      aim = corner * (0.76 + 0.24 * nrand(p.id + 5));
    }
  }
  return PITCH_W / 2 + aim * inner;
}

function doShoot(p, f) {
  if (!p || ball.owner !== p) return;
  if (f == null) f = 0.85;
  // Разброс растёт с силой: на средней силе удар точный, на полной может уйти
  // мимо штанги — иначе каждый удар был бы в створ.
  const rush = clamp(hyp(p.vx, p.vz) / SPRINT, 0, 1);
  const spread = (nrand(F * 1.9 + p.id * 7.1) - 0.5) * GOAL_HALF * (0.28 + 0.25 * rush) * f;
  const v = shotVector(p, f, spread);
  kick(v.speed, v.x, v.z, v.loft);
  ball.spin = v.spin;
  stats[p.team].shots++; ball.shotTeam = p.team;
  const keeper = players.find(o => o.isGK && o.team !== p.team);
  if (keeper) {
    keeper.reaction = 0.125 + 0.045*nrand(F+p.id) +
      0.034*clamp(hyp(keeper.vx,keeper.vz)/GK_SPEED,0,1);
    // В упор нет времени для нового прыжка. Раскрываемся навстречу удару.
    if (!keeper.dive && !keeper.saveDelay && dist(keeper,ball)<215) keeper.blockT = 0.31;
  }
}

function shotVector(p, f, spread) {
  const goalX = p.team === 0 ? PITCH_L : 0;
  const targetZ = shotAimZ(p) + spread;
  const dx = goalX - ball.x, dz = targetZ - ball.z, d = hyp(dx, dz) || 1;
  const speed = SHOT_MIN + f * (SHOT_MAX - SHOT_MIN);
  // На обычном заряде целимся по высоте в створ с учётом времени полёта.
  // Последняя четверть шкалы даёт риск перебить перекладину.
  const flight = travelTime(d, speed, AIR_FRICTION, 1.35);
  const rise = (6 + 99 * f * f) * Math.min(1, flight / 0.28);
  const driven = GRAV * flight / 2 + rise / Math.max(0.01, flight);
  const loft = clamp(driven + Math.max(0, f - 0.78) ** 2 * SHOT_MAX_LOFT * 4,
    SHOT_MIN_LOFT, Math.max(SHOT_MIN_LOFT, SHOT_MAX_LOFT));
  const spin = clamp((targetZ - PITCH_W / 2) / GOAL_HALF, -1, 1) * Math.sign(dx) * 0.38;
  const angle = Math.atan2(dz, dx) - spin * flight * (0.5 - 0.12 * flight);
  return {speed, x: Math.cos(angle), z: Math.sin(angle), loft, spin, dist: d};

}

// Общее направление передачи — используется и пасом, и навесом, чтобы они
// вели себя одинаково. Возвращает единичный вектор, партнёра-цель и дистанцию.
function passDirection(p, opts) {
  const attackDir = p.team === 0 ? 1 : -1;
  // Докуда вообще искать партнёра и на какой дистанции он предпочтителен.
  // У паса низом — «ближе лучше». У навеса — «ближе к тому месту, куда
  // добьёт текущий заряд», иначе длинный навес всегда цеплялся бы за
  // ближайшего своего и укорачивался до него.
  const maxDist = (opts && opts.maxDist) || PASS_RANGE;
  const preferDist = opts && opts.preferDist;

  // Прицел. У активного игрока — джойстик/клавиши (куда целишься),
  // иначе (в т.ч. ИИ) — куда смотрит игрок, в крайнем случае вперёд к воротам.
  let aimx = 0, aimz = 0;
  {
    const iv = p.strike?.aim || inputVectorFor(p);   // джойстик того, кто управляет этим игроком
    if (hyp(iv.x, iv.z) > 0.2) { aimx = iv.x; aimz = iv.z; }
  }
  if (aimx === 0 && aimz === 0) {
    if (hyp(p.dirx, p.dirz) > 0.1) { aimx = p.dirx; aimz = p.dirz; }
    else { aimx = attackDir; aimz = 0; }
  }
  const am = hyp(aimx, aimz) || 1; aimx /= am; aimz /= am;

  // Ищем партнёра в секторе прицела (совпадение направления важнее всего).
  let best = null, bestScore = -1e9;
  for (const t of players) {
    if (t.off || t.fall || t.team !== p.team || t === p || t.isGK) continue;
    const dx = t.x - p.x, dz = t.z - p.z, d = hyp(dx, dz);
    if (d < 30 || d > maxDist) continue;
    const align = (dx * aimx + dz * aimz) / d;   // -1..1: насколько партнёр в сторону прицела
    if (align < 0.30) continue;                  // не пасуем вбок/назад от прицела
    const off = preferDist ? Math.abs(d - preferDist) : d;
    const score = align * 2.4 - off / 980 - laneRisk(p, t) * 0.65;       // приоритет — совпадение с прицелом
    if (score > bestScore) { bestScore = score; best = t; }
  }

  // Никого в секторе прицела — передача в направлении прицела (в свободную зону).
  if (!best) return { x: aimx, z: aimz, target: null, dist: 0 };
  return leadPass(best, opts?.speed || PASS_MAX, opts?.drag);
}

function laneRisk(from, to) {
  const x = to.x - from.x, z = to.z - from.z;
  let risk = 0;
  for (const o of players) {
    if (o.off || o.fall || o.team === from.team) continue;
    const t = clamp(((o.x - from.x) * x + (o.z - from.z) * z) / (x*x + z*z || 1), 0.1, 1);
    risk = Math.max(risk, 1 - hyp(o.x - from.x - t*x, o.z - from.z - t*z) / 115);
  }
  return risk;
}

// Обратная функция дальности при сопротивлении, пропорциональном скорости.
function travelTime(distance, speed, drag, limit) {
  const t = distance / speed;
  if (drag < 1e-6) return Math.min(t, limit);
  return drag * t >= 1 ? limit : Math.min(-Math.log1p(-drag * t) / drag, limit);
}

function leadPass(target, speed, drag = GROUND_FRICTION) {
  let dx = target.x - ball.x, dz = target.z - ball.z;
  let d = hyp(dx, dz) || 1;
  // Уточняем время до движущейся цели. Далеко вперёд движение не экстраполируем.
  for (let i = 0; i < 3; i++) {
    const t = travelTime(d, speed, drag, 0.96);
    dx = clamp(target.x + target.vx * t, 32, PITCH_L - 32) - ball.x;
    dz = clamp(target.z + target.vz * t, 32, PITCH_W - 32) - ball.z;
    d = hyp(dx, dz) || 1;
  }
  return { x: dx / d, z: dz / d, target, dist: d };
}

function passVector(p, f, target) {
  const base = PASS_MIN + f * (PASS_MAX - PASS_MIN);
  const dir = target ? { target } : passDirection(p, { speed: base });
  if (!dir.target) return { ...dir, speed: base, loft: 0 };
  const range = clamp(dist(ball, dir.target) / 650, 0, 1);
  const speed = base * (1 - 0.34 * (1 - range) * (1 - f * f));
  return { ...leadPass(dir.target, speed), speed, loft: 0 };
}

function doPass(p, f = 0.7, target) {
  if (!p || ball.owner !== p) return;
  const dir = passVector(p, f, target);
  kick(dir.speed, dir.x, dir.z, 0);
  ball.backPassTeam = p.team;
  ball.receiver = dir.target; stats[p.team].passes++;
}

// Навес: пас с подъёмом мяча от земли. Направление — как у паса (по прицелу/
// партнёру), сила и высота растут с зарядом f.
function doLob(p, f) {
  if (!p || ball.owner !== p) return;
  if (f == null) f = 0.7;
  const v = lobVector(p, f);
  kick(v.speed, v.x, v.z, v.loft);
  ball.backPassTeam = p.team;
  ball.receiver = v.target; stats[p.team].passes++;
}

function lobVector(p, f) {
  let r = lobFlight(f);   // скорость, подъём и дальность при этом заряде

  // Адресата ищем на той дистанции, куда бьём: слабый навес найдёт ближнего,
  // сильный — дальнего. Иначе любой свой в двух шагах впереди срезал бы
  // полный заряд до своей дистанции, и шкала усилия меняла бы только высоту.
  const dir = passDirection(p, { maxDist: r.dist * 1.15, preferDist: r.dist, speed: r.speed, drag: AIR_FRICTION });

  // Адресат ближе, чем добьёт заряд — гасим удар целиком, а не одну скорость.
  // Иначе к партнёру в двух шагах ушла бы свеча на всю высоту заряда: подъём
  // остался бы максимальным, а скорость упала бы почти до нуля.
  if (dir.target && r.dist > dir.dist) {
    let lo = 0, hi = f;                       // дальность растёт с зарядом
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (lobFlight(mid).dist > dir.dist) hi = mid; else lo = mid;
    }
    r = lobFlight(hi);
    // Адресат ближе, чем летит даже нулевой заряд — остаётся урезать скорость.
    if (r.dist > dir.dist) r.speed = dir.dist / airReach(r.time);
  }
  return { ...dir, speed: r.speed, loft: r.loft };
}

// Проверяем, заслоняет ли владелец прямую от бутсы до мяча.
function screened(p, owner) {
  if (!owner || p.team===owner.team) return false;
  const x = ball.x-p.x, z = ball.z-p.z;
  const k = ((owner.x-p.x)*x+(owner.z-p.z)*z)/(x*x+z*z || 1);
  return k>0 && k<1 && hyp(p.x+x*k-owner.x,p.z+z*k-owner.z)<PLR_R*(owner.brace ? 1.48 : 1);
}

function doTackle(p, slide=false) {
  if (!p || p.isGK || p.tackle || p.recover>0 || p.strike || p.kickT>0 ||
      ball.owner?.team===p.team || ball.owner?.hands) return;
  const d = dist(p,ball);
  const lead = clamp((d-34)/450,0,slide ? .24 : .095);
  let dx = ball.x-p.x+ball.vx*lead, dz = ball.z-p.z+ball.vz*lead;
  const input = inputVectorFor(p);
  if (slide && hyp(input.x,input.z)>.4) {
    const assist = d<135 ? .56 : 0;
    const len = hyp(dx,dz)||1;
    dx = input.x+assist*dx/len; dz = input.z+assist*dz/len;
  }
  const len = hyp(dx,dz);
  if (len<1e-4) { dx=p.dirx; dz=p.dirz; }
  else { dx/=len; dz/=len; }
  const entry = Math.max(0,dx*p.vx+dz*p.vz);
  const side = Math.sign((ball.x-p.x)*dz-(ball.z-p.z)*dx) || 1;
  p.tackle = { slide, t:0, dx, dz, side, speed:slide ? 235+.61*entry : 110+.38*entry };
}

function advanceTackle(p,dt) {
  const a = p.tackle;
  a.t += dt;
  const t = a.t;
  turnRunner(p,a.dx,a.dz,dt);
  const alignment = Math.max(0,p.dirx*a.dx+p.dirz*a.dz);
  const drive = a.slide ? clamp(t/.09,0,1)*clamp(1-(t-.11)/.46,0,1) :
    Math.sin(Math.PI*clamp(t/.26,0,1));
  const speed = drive*a.speed*alignment;
  p.vx = a.dx*speed; p.vz = a.dz*speed;
  p.x += dt*p.vx; p.z += dt*p.vz;
  clampInsideBoards(p,PLR_R);
  if (t>=(a.slide ? .91 : .36)) {
    p.tackle = null;
    p.recover = a.slide ? .28 : .13;
    p.turnRate = 0;
  }
}

// Контакт в фазе выноса ноги. После касания мяч свободен для обеих команд.
function tackleContact(p) {
  const a = p.tackle;
  if (!a || a.hit || ball.owner?.hands || ball.owner?.team===p.team ||
      a.t<(a.slide ? .10 : .055) || a.t>(a.slide ? .5 : .21) ||
      ball.h>(a.slide ? 11 : 19) || screened(p,ball.owner)) return;
  const x = ball.x-p.x, z = ball.z-p.z;
  const front = x*p.dirx+z*p.dirz, side = x*p.dirz-z*p.dirx;
  const reach = a.slide ? 57 : Math.min(.8*TACKLE_STEAL_R,54);
  if (p.dirx*a.dx+p.dirz*a.dz<.72) return;
  if (front<0 || front>reach || Math.abs(side-a.side*5)>(a.slide ? 17 : 15)) return;
  a.hit = true;
  const owner = ball.owner;
  if (owner) { owner.strike = null; owner.brace = false; }
  const power = (a.slide ? 338 : 177)+.35*hyp(p.vx,p.vz);
  // При встречном отборе уводим мяч в сторону от ног нападающего.
  const headOn = owner && (owner.x-ball.x)*p.dirx+(owner.z-ball.z)*p.dirz>0;
  const deflect = headOn ? (Math.sign(side) || a.side)*.65 : clamp(side*.021,-.45,.45);
  ball.vx = .16*ball.vx + power*(p.dirx+deflect*p.dirz);
  ball.vz = .16*ball.vz + power*(p.dirz-deflect*p.dirx);
  ball.vh = a.slide ? 74 : 26;
  ball.spin = deflect*.8;
  ball.owner = ball.carrier = ball.receiver = ball.shotTeam = ball.backPassTeam = null;
  ball.lastTouch = p; ball.lastTeam = p.team;
  ball.cooldown = a.slide ? .13 : .095;
  ball.returnDelay = .21;
  MatchAudio.hit(power);
  return true;
}

function shieldMove(p,v,dt) {
  let nearest = null, range = 115;
  for (const q of players) {
    if (q.team===p.team || isFrozen(q)) continue;
    const d = dist(q,p);
    if (d<range) { range=d; nearest=q; }
  }
  // Ноги делают короткие шаги по вводу, спина развёрнута к опекуну.
  const x = p.dirx, z = p.dirz, rate = p.turnRate;
  moveActor(p,v.x,v.z,SPEED*.48,dt);
  if (!nearest) return;
  p.dirx=x; p.dirz=z; p.turnRate=rate;
  turnRunner(p,(p.x-nearest.x)/(range||1),(p.z-nearest.z)/(range||1),dt*.68);
}

/* =========================================================================
   Мяч
   ========================================================================= */
// Этот же шаг используют подсказка траектории и прогноз вратаря.
function advanceFlight(b, dt) {
  const air = b.h > 0 || b.vh > 0;
  const drag = air ? AIR_FRICTION : GROUND_FRICTION;
  const decay = Math.exp(-drag * dt);
  const reach = drag > 1e-6 ? (1 - decay) / drag : dt;
  const turn = (b.spin || 0) * dt;
  const c = Math.cos(turn), s = Math.sin(turn);
  const vx = b.vx * c - b.vz * s, vz = b.vx * s + b.vz * c;
  b.x += (b.vx + vx) * reach / 2;
  b.z += (b.vz + vz) * reach / 2;
  b.vx = vx * decay; b.vz = vz * decay;
  if (turn) b.spin *= Math.exp(-(air ? 0.8 : 6) * dt);
  if (air) {
    b.h += (b.vh - GRAV * dt / 2) * dt;
    b.vh -= GRAV * dt;
    if (b.h <= 0) {
      b.h = 0;
      const grip = 1 - Math.min(0.16, -b.vh * 0.0004);
      b.vx *= grip; b.vz *= grip;
      b.vh = -b.vh * BOUNCE;
      if (b.vh < 30) b.vh = 0;
    }
  } else {
    // На малой скорости сопротивление качению останавливает мяч.
    const roll = Math.max(0, 1 - 18 * dt / (hyp(b.vx, b.vz) || 1));
    b.vx *= roll; b.vz *= roll;
  }
}

function updateFreeBall(dt) {
  advanceFlight(ball, dt);
  // Стойки и перекладина — цилиндры, отражаем скорость по нормали.
  const line = ball.x < PITCH_L / 2 ? 0 : PITCH_L;
  const dx = ball.x - line;
  if (Math.abs(dx) < BALL_R + 4) {
    const post = ball.z < PITCH_W / 2 ? MOUTH_LO : MOUTH_HI;
    const crossbar = GOAL_DEPTH_H - (ball.h + BALL_R);
    const vertical = Math.abs(crossbar) < Math.abs(ball.z - post) && ball.z >= MOUTH_LO && ball.z <= MOUTH_HI;
    const dy = vertical ? -crossbar : ball.z - post;
    const d = hyp(dx, dy) || 0.001;
    const v = vertical ? "vh" : "vz";
    const dot = (ball.vx * dx + ball[v] * dy) / d;
    if (d < BALL_R + 4 && dot < 0 && ball.h <= GOAL_DEPTH_H + 4) {
      MatchAudio.hit(-dot, true);
      ball.vx -= 1.74 * dot * dx / d;
      ball[v] -= 1.74 * dot * dy / d;
      ball.spin = 0;
    }
  }
  bounceOffBoards();

  if (ball.cooldown > 0) ball.cooldown -= dt;
  if (ball.returnDelay > 0) ball.returnDelay -= dt;
  if (ball.receiver && (ball.vx * (ball.receiver.x - ball.x) + ball.vz * (ball.receiver.z - ball.z) <= 0 ||
      hyp(ball.vx, ball.vz) < 80)) ball.receiver = null;
}

/* Мяч в проёме ворот? Там борта нет: ни отражения, ни ограничения по x,
   иначе мяч разворачивался бы на радиусе BALL_R, не доходя до линии. */
function ballInMouth() {
  return ball.z > MOUTH_LO && ball.z < MOUTH_HI && ball.h < GOAL_DEPTH_H;
}

/* Гол засчитывается по пересечению линии ворот — независимо от того, летит
   мяч свободно или его завёл игрок. Возвращает true, если матч перезапущен. */
function checkGoal() {
  if (!ballInMouth()) return false;
  if (ball.x <= 0) { scoreGoal("cpu"); return true; }
  if (ball.x >= PITCH_L) { scoreGoal("you"); return true; }
  return false;
}

/* Отскок от бортов коробки. Аутов нет: по периметру глухой борт, мимо ворот
   мяч возвращается в игру. Прямые участки — обычное отражение, в углах борт
   скруглён радиусом CORNER_R, поэтому там отражаем по нормали дуги. */
function bounceOffBoards() {
  const lo = BALL_R, hiX = PITCH_L - BALL_R, hiZ = PITCH_W - BALL_R;
  const openEnd = ballInMouth();   // торцевого борта в створе нет

  // В углу? Тогда ограничивает дуга, а не две прямые.
  const cx = ball.x < CORNER_R ? CORNER_R : ball.x > PITCH_L - CORNER_R ? PITCH_L - CORNER_R : null;
  const cz = ball.z < CORNER_R ? CORNER_R : ball.z > PITCH_W - CORNER_R ? PITCH_W - CORNER_R : null;
  if (cx !== null && cz !== null) {
    const dx = ball.x - cx, dz = ball.z - cz, d = hyp(dx, dz);
    const max = CORNER_R - BALL_R;
    if (d > max && d > 0.001) {
      const nx = dx / d, nz = dz / d;          // нормаль дуги, наружу
      ball.x = cx + nx * max; ball.z = cz + nz * max;
      const vn = ball.vx * nx + ball.vz * nz;  // составляющая скорости в борт
      if (vn > 0) {
        ball.vx -= (1 + BOARD_BOUNCE) * vn * nx;
        ball.vz -= (1 + BOARD_BOUNCE) * vn * nz;
      }
    }
    return;
  }

  if (!openEnd) {
    if (ball.x < lo) { ball.x = lo; if (ball.vx < 0) ball.vx *= -BOARD_BOUNCE; }
    else if (ball.x > hiX) { ball.x = hiX; if (ball.vx > 0) ball.vx *= -BOARD_BOUNCE; }
  }
  if (ball.z < lo) { ball.z = lo; if (ball.vz < 0) ball.vz *= -BOARD_BOUNCE; }
  else if (ball.z > hiZ) { ball.z = hiZ; if (ball.vz > 0) ball.vz *= -BOARD_BOUNCE; }
}

/* Тот же скруглённый прямоугольник, но без отскока — для игроков, а также
   для мяча на ноге. openEnd оставляет открытым створ, чтобы мяч можно было
   завести в ворота с ведения, а не только ударом. */
function clampInsideBoards(o, r, openEnd) {
  const cx = o.x < CORNER_R ? CORNER_R : o.x > PITCH_L - CORNER_R ? PITCH_L - CORNER_R : null;
  const cz = o.z < CORNER_R ? CORNER_R : o.z > PITCH_W - CORNER_R ? PITCH_W - CORNER_R : null;
  if (cx !== null && cz !== null) {
    const dx = o.x - cx, dz = o.z - cz, d = hyp(dx, dz), max = CORNER_R - r;
    if (d > max && d > 0.001) { o.x = cx + dx / d * max; o.z = cz + dz / d * max; }
    return;
  }
  if (!openEnd) o.x = clamp(o.x, r, PITCH_L - r);
  o.z = clamp(o.z, r, PITCH_W - r);
}

function inKeeperArea(team, point) {
  // Те же четверти окружностей, что у разметки штрафной.
  const dx = team ? PITCH_L - point.x : point.x;
  const dz = Math.max(0, Math.abs(point.z - PITCH_W / 2) - GOAL_HALF);
  return dx >= 0 && hyp(dx, dz) <= 448;
}

// Вдоль броска достают руки, поперёк — только корпус. Проверяем высоту
// в момент контакта, включая отталкивание и приземление.
function keeperReach(p, dx, dz) {
  const d = p.dive;
  if (d && d.t >= GK_DIVE_TIME) return null;
  const dist = hyp(dx,dz);
  if (!d) {
    if (!ball.owner && p.blockT>0) {
      const open = clamp((0.31-p.blockT)/0.095,0,1);
      const side = dx*p.dirz - dz*p.dirx;
      const front = dx*p.dirx + dz*p.dirz;
      const edge = hyp(front/24,side/(GK_REACH*(0.26+0.25*open)));
      return edge<=1 && ball.h<=73-12*edge ? edge : null;
    }
    const radius = GK_REACH * (ball.owner ? 0.32 : p.reaction > 0 ? 0.26 : 0.44);
    const edge = dist / radius;
    const top = (p.reaction > 0 ? 74 : 82) - 13 * (Math.abs(dz) / radius) ** 2;
    return edge <= 1 && ball.h <= top ? edge : null;
  }
  const flight = clamp((d.t-d.load)/(GK_DIVE_TIME-d.load),0,1);
  const arc = 4 * flight * (1-flight);
  if (d.jump) {
    const edge = dist / (GK_REACH * 0.38);
    return edge <= 1 && ball.h >= 23*arc && ball.h <= 82 + 37*arc ? edge : null;
  }
  const along = dx*d.x + dz*d.z;
  const across = dz*d.x - dx*d.z;
  const extend = clamp(d.t / 0.16, 0, 1);
  const reach = GK_REACH * (0.32 + 0.39*extend);
  const edge = hyp(along / (along < 0 ? 24 : reach), across / (32 - 10*extend));
  const top = 79*(1-extend) + (28 + (d.high - 28)*arc)*extend;
  const low = Math.max(0, d.high - 70)*arc*extend;
  return edge <= 1 && ball.h >= low && ball.h <= top ? edge : null;
}

function keeperContact() {
  for (const p of players) {
    if (!p.isGK || isFrozen(p) || p.saveDelay > 0 || !inKeeperArea(p.team, p) ||
        !inKeeperArea(p.team, ball) || ball.owner?.team === p.team) continue;
    // Обратный пас разыгрываем ногами через обычный подбор.
    if (!ball.owner && ball.backPassTeam === p.team) continue;
    const dir = p.team ? -1 : 1;
    const dx = ball.x - p.x, dz = ball.z - p.z;
    if (dx * dir < -PLR_R) continue;
    const edge = keeperReach(p, dx, dz);
    if (edge == null) continue;
    const speed = hyp(ball.vx, ball.vz);
    if (!ball.owner && speed > 120 && dx*ball.vx + dz*ball.vz > 0 && hyp(dx,dz) > PLR_R) continue;
    const relative = Math.hypot(ball.vx-p.vx, ball.vz-p.vz, ball.vh);
    const stretch = Math.abs(dz) / GK_REACH;
    const limit = 1030 - Math.max(0,ball.h-55)*3.3 - stretch*175 -
      (p.dive ? 34 : 0) - (p.reaction > 0 ? 300 : 0);
    const parry = !ball.owner && (p.blockT>0 || relative > limit ||
      (relative > 430 && edge > 0.88 && stretch > 0.55));
    if (ball.shotTeam === 1-p.team) stats[p.team].saves++;
    ball.lastTeam = p.team; ball.lastTouch = p;
    ball.shotTeam = null; ball.receiver = null; ball.spin = 0;
    ball.returnDelay = 0;
    MatchAudio.hit(Math.min(relative,900)*0.43);
    if (parry) {
      // Гасим энергию перчатками и уводим отскок за пределы створа.
      // При ударе под перекладину переводим мяч вверх.
      const side = Math.sign(ball.z-PITCH_W/2) || Math.sign(ball.vz) || dir;
      const deflection = clamp(0.82 + stretch*0.52 + side*ball.vz/(speed || 1)*0.24, 0.52, 1.39);
      const rebound = speed * (0.31 + edge*0.12 + (p.dive ? 0.05 : 0));
      ball.vx = dir * Math.cos(deflection) * rebound;
      ball.vz = side * Math.sin(deflection) * rebound;
      ball.vh = (ball.h > 78 ? 145 : 38) + Math.abs(ball.vh)*0.24 + speed*0.053;
      ball.cooldown = 0.085;
      p.parryT = 0.24;
      p.saveDelay = 0.27;
      return true;
    }
    p.committed = false;
    p.hands = true;
    p.holdT = 0;
    p.catchHeight = ball.h;
    if (!p.dive) { p.dirx = dir; p.dirz = 0; }
    p.vx = p.vz = 0;
    ball.owner = p;
    ball.cooldown = 0;
    return true;
  }
  return false;
}

// Один и тот же полёт продолжается и после фиксации мяча в перчатках.
function advanceDive(p, dt) {
  const d = p.dive;
  // Толчок нарастает линейно. Интеграл скорости непрерывен и при смене фазы.
  const start = diveTravel(d.t,d.load);
  d.t += dt;
  const travel = d.speed*(diveTravel(d.t,d.load)-start);
  p.x += d.x*travel; p.z += d.z*travel;
  const speed = d.speed*clamp(Math.min(d.t/d.load,(GK_DIVE_TIME-d.t)/(GK_DIVE_TIME-d.load)),0,1);
  p.vx = d.x*speed; p.vz = d.z*speed;
  clampInsideBoards(p,PLR_R);
  if (d.t >= GK_DIVE_TIME + (d.jump ? 0.12 : GK_GETUP_TIME)) {
    p.dive = null;
    p.dirx = p.team ? -1 : 1; p.dirz = 0;
  }
}

function keeperOutlet(p) {
  const dir = p.team ? -1 : 1;
  let best = null, score = -Infinity;
  for (const mate of players) {
    const forward = dir*(mate.x-p.x), range = dist(mate,p);
    if (mate.off || mate.fall || mate.team !== p.team || mate.isGK || forward < 95 || range > 940) continue;
    const risk = laneRisk(p,mate);
    if (risk > 0.48 || anyOpponentWithin(mate,125)) continue;
    const value = forward*0.42 - range*0.32 - risk*370;
    if (value > score) { best = mate; score = value; }
  }
  return best;
}

function holdSave(p, dt) {
  p.holdT += dt;
  if (p.dive) { advanceDive(p,dt); return; }
  const human = isHumanTeam(p.team);
  const dir = p.team ? -1 : 1;
  const mate = keeperOutlet(p);
  const v = human ? inputVectorFor(p) : null;
  const aiming = v && hyp(v.x,v.z)>0.15;
  const dx = aiming ? v.x : mate ? mate.x-p.x : dir;
  const dz = aiming ? v.z : mate ? mate.z-p.z : 0;
  const len = hyp(dx,dz) || 1;
  // После фиксации делаем пару шагов под ввод мяча, оставаясь в штрафной.
  if (p.holdT>0.29) {
    const depth = p.team ? PITCH_L-p.x : p.x;
    const stride = clamp((GK_OUT_MAX-depth-30)/55,0,1);
    const pace = p.holdT<1 && dx*dir>0 && inKeeperArea(p.team,{
      x:p.x+dx/len*45,z:p.z+dz/len*45
    }) ? 92*stride : 0;
    moveActor(p,dx/len,dz/len,pace,dt);
    p.dirx = dx/len; p.dirz = dz/len;
  }
  if (p.holdT < (human ? 3.5 : 1.1)) return;
  p.dirx = dir; p.dirz = 0;
  if (mate) doPass(p,clamp(dist(p,mate)/930,0.54,1),mate);
  else doLob(p,0.66);
}


function resolvePossession(dt) {
  if (ball.owner?.hands || (ball.owner && keeperContact())) return;
  if (ball.owner) {
    // Чистый перехват возможен, когда соперник отпустил мяч за пределы шага.
    if (dist(ball.owner,ball)<=CTRL_R) return;
    for (const o of players) {
      if (o.team===ball.owner.team || isFrozen(o) || o.dive || o.tackle ||
          o.saveDelay>0 || screened(o,ball.owner) || dist(o,ball)>=TACKLE_R) continue;
      ball.owner = ball.lastTouch = o; ball.lastTeam = o.team;
      break;
    }
  } else if (ball.cooldown <= 0) {
    // Свободный мяч подбирает ближайший, кто до него дотягивается.
    let best = null, bd = 1e9;
    for (const p of players) {
      if (isFrozen(p) || p.dive || p.tackle || p.saveDelay > 0 || ball.h > 24) continue;
      if (p === ball.lastTouch && ball.returnDelay > 0 && hyp(ball.vx, ball.vz) > 90) continue;
      // Нельзя «подобрать» ногой быстрый удар, уже прошедший мимо перчаток.
      if (p.isGK && ball.backPassTeam !== p.team && hyp(ball.vx,ball.vz)>340) continue;
      const r = CTRL_R;
      const d = dist(p, ball);
      if (d < r && d < bd) { bd = d; best = p; }
    }
    if (best) { ball.owner = best; ball.lastTeam = best.team; ball.lastTouch = best; }
  }
}

function controlBall(dt = SIM_DT) {
  const o = ball.owner;
  ball.shotTeam = null; ball.backPassTeam = null;
  if (o.hands) {
    ball.carrier = null;
    const lift = clamp(o.holdT / 0.24, 0, 1);
    ball.x = o.x + o.dirx * 22;
    ball.z = o.z + o.dirz * 22;
    const rising = o.dive && !o.dive.jump ? clamp((o.dive.t-0.58)/0.47,0,1) : 1;
    const target = 10 + 38*rising;
    ball.h = o.catchHeight + (target - o.catchHeight) * lift;
    ball.vx = ball.vz = ball.vh = 0;
    clampInsideBoards(ball, BALL_R);
    return;
  }
  const first = ball.carrier !== o;
  ball.carrier = o;
  ball.receiver = null;
  if (first) {
    // Приём гасит входящую скорость, но сохраняет часть импульса передачи.
    ball.vx = clamp(ball.vx*0.1,-68,68); ball.vz = clamp(ball.vz*0.1,-68,68);
    ball.vh = 0; ball.spin = 0;
    ball.touchWait = 0;
  } else {
    updateFreeBall(dt);
    ball.touchWait -= dt;
  }
  const dx = ball.x-o.x, dz = ball.z-o.z;
  const gap = hyp(dx,dz);
  const ahead = dx*o.dirx+dz*o.dirz;
  const lateral = dx*o.dirz-dz*o.dirx;
  const speed = hyp(o.vx,o.vz);
  const pace = clamp((speed-SPEED)/Math.max(1,SPRINT-SPEED),0,1);
  const reach = 31+4*pace;

  const separating = (ball.vx-o.vx)*dx+(ball.vz-o.vz)*dz;
  // За пределами шага изменить траекторию уже нельзя.
  if (!first && (gap>Math.max(76,DRIBBLE_AHEAD+30) ||
      (gap>CTRL_R && (ahead<gap*0.56 || separating>gap*190 || Math.abs(lateral)>40)))) {
    ball.owner = ball.carrier = null;
    ball.cooldown = 0; ball.returnDelay = 0.14;
    o.strike = null;
    return;
  }
  const turning = ahead<16 || Math.abs(lateral)>13 || Math.abs(o.turnRate)>3;
  const braking = (o.stopping && speed>2) || (separating>gap*52 && speed<SPEED*0.86);
  if (!first && !o.strike && !turning && !braking && gap>20 &&
      (ball.touchWait>0 || separating>0 && speed>80)) return;
  if (!first && gap>(turning || braking || o.strike ? CTRL_R : reach)) return;
  if (o.strike?.chasing && gap>36) return;
  if (speed<2 && !o.strike && !turning && gap>18 && hyp(ball.vx,ball.vz)<4) {
    ball.vx = ball.vz = 0;
    return;
  }

  // Один импульс до следующего касания. На спринте пропускаем несколько
  // шагов. Рассчитываем начальную скорость с учётом торможения на газоне.
  const winding = o.strike;
  const steps = 2+Math.round(3*pace*DRIBBLE_AHEAD/54);
  const interval = steps*strideLength(speed)/(2*Math.max(speed,1));
  const short = o.brace || winding || turning || braking || speed<115 || first;
  const t = short ? 0.115 : clamp(interval,0.28,1.3);
  const travel = GROUND_FRICTION>0 ? -Math.expm1(-GROUND_FRICTION*t)/GROUND_FRICTION : t;
  const target = winding ? 27 : o.brace ? 22 : 23+9*clamp(speed/SPRINT,0,1);
  const foot = winding ? o.strike.side : Math.cos(o.runPhase+steps*Math.PI)>0 ? -1 : 1;
  const side = foot*5;
  const forward = target-ahead + (o.brace ? (o.vx*o.dirx+o.vz*o.dirz)*t : winding || braking ? speed*0.035 : speed*t);
  const across = side-lateral + (o.brace ? (o.vx*o.dirz-o.vz*o.dirx)*t : 0);
  const scale = Math.min(1/travel,(speed+265)/(hyp(forward,across)||1));
  const impulse = short ? 0 : 9*t;
  ball.vx = (first ? ball.vx : 0) + (forward*scale+impulse)*o.dirx + across*scale*o.dirz;
  ball.vz = (first ? ball.vz : 0) + (forward*scale+impulse)*o.dirz - across*scale*o.dirx;
  ball.touchWait = short ? 0.075 : t*0.55;
}

/* =========================================================================
   ИИ команд
   ========================================================================= */
function nearestFieldToBall(team) {
  let best = null, best2 = null, bd = 1e9, bd2 = 1e9;
  for (const p of players) {
    if (p.off || p.fall || p.team !== team || p.isGK) continue;
    const d = dist(p, ball);
    if (d < bd) { bd2 = bd; best2 = best; bd = d; best = p; }
    else if (d < bd2) { bd2 = d; best2 = p; }
  }
  return [best, best2];
}

let chaser = [null, null];
let chaser2 = [null, null];

function aiWithBall(p, dt) {
  // Подбор ногами. Ловля в руки обрабатывается в holdSave.
  if (p.isGK) {
    p.holdT = (p.holdT || 0) + dt;
    p.dirx = p.team === 0 ? 1 : -1; p.dirz = 0;
    moveTo(p, p.home.x, p.home.z, GK_SPEED * 0.6, dt);
    if (p.holdT > 0.55 || anyOpponentWithin(p,110)) {
      p.holdT = 0;
      p.dirx = p.team ? -1 : 1; p.dirz = 0;
      const outlet = keeperOutlet(p);
      if (outlet) doPass(p,0.87,outlet);
      else doLob(p,0.75);
    }
    return;
  }
  const dir = p.team ? -1 : 1;
  const goal = p.team ? 0 : PITCH_L;
  const range = Math.abs(goal - p.x);
  const center = PITCH_W / 2;
  const wide = Math.abs(p.z - center);
  const underPressure = anyOpponentWithin(p, 115);
  // Разыгрываем стенку под давлением, с фланга ищем прострел в центр.
  const shooting = range < 480 + 275 * p.shotChoice && wide < Math.max(245, range * 0.84);
  if (shooting && p.controlT > 0.14 && (range < 410 || underPressure || p.controlT > 0.52)) {
    prepareStrike(p,"shoot",0.46 + 0.31 * nrand(F + p.id));
    return;
  }
  if (p.controlT > 0.22 && (underPressure || range < 285 || p.controlT > 0.95)) {
    let choice = null, best = underPressure ? -150 : 45;
    for (const mate of players) {
      if (mate.off || mate.fall || mate.team !== p.team || mate.isGK || mate === p) continue;
      const d = dist(p, mate);
      if (d < 120 || d > 1050) continue;
      const gain = (mate.x - p.x) * dir;
      const cutback = range < 400 ? (wide - Math.abs(mate.z - center)) * 1.6 : 0;
      const score = gain + cutback - 0.1 * d - laneRisk(p, mate) * 320;
      if (score > best) { choice = mate; best = score; }
    }
    if (choice) { prepareStrike(p,"pass",clamp(dist(p, choice) / 1120, 0.45, 0.95), choice); return; }
  }
  // Набираем скорость в свободном коридоре и огибаем ближайшего защитника.
  let evade = 0;
  for (const o of players) {
    if (o.off || o.fall || o.team === p.team || o.isGK) continue;
    const ahead = dir * (o.x - p.x), lateral = p.z - o.z;
    if (ahead > 0 && ahead < 235 && Math.abs(lateral) < 105)
      evade += (lateral >= 0 ? 1 : -1) * (105 - Math.abs(lateral)) * 1.6;
  }
  const inward = clamp((center - p.z) * (range < 430 ? 1 : 0.36), -260, 260);
  moveTo(p, clamp(p.x + dir * 205, 150, PITCH_L - 150),
    p.z + inward + clamp(evade, -170, 170), SPEED * (underPressure ? 1.26 : 1.12), dt);

}

/* =========================================================================
   Вратарь. Три поведения по приоритету:
     1) бросок — мяч летит в створ и рукой до него не достать стоя;
     2) выход — свободный мяч или соперник с мячом близко к воротам;
     3) позиция — на биссектрисе «мяч — центр ворот», тем дальше от линии,
        чем ближе мяч: так закрывается угол обстрела.
   ========================================================================= */

// Куда и когда мяч пересечёт линию ворот, если никто не вмешается.
// Считаем тем же шагом, что и симуляция, только вперёд по времени.
function predictBallAtGoal(goalX, maxT, keeperX = goalX) {
  const dir = goalX === 0 ? -1 : 1;
  if (ball.owner || dir * ball.vx < 60 || Math.abs(goalX-ball.x)>hyp(ball.vx,ball.vz)*maxT) return null;
  const b = { ...ball }, dt = 1 / 120;
  if (dir*(ball.x-keeperX)>0) return null;
  let intercept = null;
  for (let t = dt; t <= maxT; t += dt) {
    advanceFlight(b, dt);
    if (!intercept && dir * (b.x - keeperX) >= 0)
      intercept = { t, z: b.z, h: b.h };
    if (dir * (b.x - goalX) >= 0) return { t, z: b.z, h: b.h, intercept };
  }
  return null;
}

function keeperMove(p, tx, tz, speed, dt) {
  const dxTarget = tx-p.x, dzTarget = tz-p.z;
  const gap = hyp(dxTarget,dzTarget);
  const toward = (dxTarget*p.dirx + dzTarget*p.dirz)/(gap || 1);
  // Под длинный рывок разворачиваем плечи, назад отходим короткими шагами.
  const cap = toward < -0.5 ? GK_SPEED*0.86 : speed;
  const pace = gap < 4 ? 0 : Math.min(cap, Math.sqrt(2*ACCEL*0.63*(gap-4)), gap*10);
  moveActor(p,pace ? dxTarget/gap : 0,pace ? dzTarget/gap : 0,pace,dt);
  // Приставные шаги: вратарь продолжает смотреть на мяч даже при отходе.
  const dx = ball.x-p.x, dz = ball.z-p.z, len = hyp(dx,dz);
  if (len > 2) {
    const run = clamp((hyp(p.vx,p.vz)-165)/95,0,1);
    const x = dx/len + run*p.vx/140, z = dz/len + run*p.vz/140;
    const norm = hyp(x,z) || 1;
    p.dirx = x/norm; p.dirz = z/norm;
  }
}

function diveTravel(t,load) {
  if (t<load) return t*t/(2*load);
  const air = Math.min(t,GK_DIVE_TIME)-load;
  return load/2 + air*(1-air/(2*(GK_DIVE_TIME-load)));
}

function launchSave(p, dz, height, time, jump) {
  const dir = p.team ? -1 : 1;
  const len = hyp(12,dz);
  const x = dir*12/len, z = dz/len;
  const t = clamp(time,0.075,0.36);
  // Достаточно достать перчаткой. Учитываем инерцию шага в другую сторону.
  const push = GK_DIVE_SPEED*0.76 + Math.min(0,p.vx*x+p.vz*z)*0.56;
  const load = jump ? 0.089 : clamp(time*0.32,0.043,0.083);
  const speed = jump ? 0 : Math.min(Math.max(0,push),
    Math.max(12,len-GK_REACH*0.39)/diveTravel(t,load));
  p.dive = { t:0, x, z, speed, jump, load, high:clamp(height+22,40,113) };
  p.dirx = jump ? dir : x; p.dirz = jump ? 0 : z;
  p.vx = p.vz = 0;
}

// Ищем самую раннюю точку, где можно встретить передачу или подачу.
// Для высоких мячей учитываем время отталкивания, для низких — гонку с нападающим.
function interception(p, goal, dir) {
  const b = { ...ball };
  const speed = GK_SPEED*1.67;
  for (let i=1; i<=27; i++) {
    const t = i/30;
    advanceFlight(b,1/30);
    const depth = (b.x-goal)*dir;
    if (depth < 0 || b.z < 0 || b.z > PITCH_W) break;
    if (depth > GK_OUT_MAX+20 || Math.abs(b.z-PITCH_W/2)>GOAL_HALF+95 ||
        b.h>111 || !inKeeperArea(p.team,b)) continue;
    const arrival = Math.max(0,dist(p,b)-24)/speed;
    if (arrival + (b.h>79 ? 0.16 : 0) > t) continue;
    if (players.some(o => !isFrozen(o) && o.team !== p.team && dist(o,b) < SPEED*arrival-20)) return null;
    return {x:b.x,z:b.z,h:b.h,t};
  }
  return null;
}

function gkControl(p, dt) {
  const goal = p.team ? PITCH_L : 0, dir = p.team ? -1 : 1;
  const center = PITCH_W/2;
  if (!ball.owner || ball.owner.team === p.team) p.committed = false;
  if (p.dive) { advanceDive(p,dt); return; }
  if (p.saveDelay > 0 || (p.reaction > 0 && !ball.owner)) {
    p.reaction = Math.max(0,p.reaction-dt);
    keeperMove(p,p.x,p.z,GK_SPEED,dt);
    return;
  }
  p.reaction = 0;
  const depth = (ball.x-goal)*dir, side = ball.z-center;
  const range = hyp(depth,side);
  const pred = ball.backPassTeam === p.team ? null : predictBallAtGoal(goal,1.3,p.x);
  if (pred && pred.intercept && pred.h < GOAL_DEPTH_H+10 && Math.abs(pred.z-center)<GOAL_HALF+20) {
    const {t,z,h} = pred.intercept;
    const dz = z-p.z;
    const jump = h>76 && Math.abs(dz)<GK_REACH*0.34;
    if (!p.blockT && t < (jump ? 0.24 : 0.32) && (jump || Math.abs(dz)>GK_REACH*0.38 || h>76) && h<120) {
      launchSave(p,dz,h,t,jump);
      return;
    }
    keeperMove(p,p.x,clamp(z,MOUTH_LO,MOUTH_HI),GK_SPEED,dt);
    return;
  }
  if (!ball.owner && range<GK_RUSH_R*1.55) {
    const meet = interception(p,goal,dir);
    if (meet) {
      if (meet.h>79 && meet.t<=0.24 && dist(p,meet)<30 && ball.backPassTeam!==p.team)
        launchSave(p,0,meet.h,meet.t,true);
      else keeperMove(p,meet.x,meet.z,GK_SPEED*1.67,dt);
      return;
    }
  }

  // Оцениваем движение нападающего по корпусу, чтобы касания при ведении
  // не переключали выход и отступление на каждом шаге.
  const carrier = ball.owner;
  const danger = carrier && carrier.team !== p.team;
  const closing = danger ? -dir*carrier.vx : 0;
  const distance = danger ? hyp(carrier.x-goal,carrier.z-center) : range;
  const trigger = GK_RUSH_R * 1.27 + clamp(closing*0.68,0,180);
  const channel = Math.abs(side) < GOAL_HALF + (p.committed ? 193 : 150);
  const covered = danger && players.some(o => {
    if (o.isGK || o.team !== p.team || isFrozen(o)) return false;
    const ahead = (carrier.x-o.x)*dir;
    return ahead>0 && ahead<145 && Math.abs(o.z-carrier.z)<55;
  });
  // Уже начатый выход продолжаем до сближения, пока форвард не ушёл вбок
  // или назад. Защитник на линии удара позволяет остаться ближе к воротам.
  p.committed = !!(danger && channel && closing > -95 &&
    distance < trigger + (p.committed ? 105 : 0) &&
    (!covered || (p.committed && dist(p,carrier)<170)));

  const near = clamp(1-range/(GK_RUSH_R*2.7),0,1);
  let out = 42 + near*GK_OUT_MAX*0.43;
  let speed = GK_SPEED;
  if (p.committed) {
    const gap = dist(p,ball);
    const exposed = (carrier.x-ball.x)*dir;
    if (exposed>20 && gap>29 && gap<79 && (ball.x-p.x)*dir>0 &&
        inKeeperArea(p.team,ball) && closing > -10) {
      // Короткий бросок в ноги, когда мяч свободен перед нападающим.
      const x = (ball.x-p.x)/gap, z = (ball.z-p.z)/gap;
      const push = Math.min(GK_DIVE_SPEED*0.48,(gap-20)*5);
      p.dive = {t:0,x,z,speed:push,jump:false,load:0.055,high:35};
      p.dirx = x; p.dirz = z;
      p.vx = p.vz = 0;
      return;
    }
    const burst = clamp((GK_RUSH_R*1.55-distance)/(GK_RUSH_R*0.67),0,1);
    const target = GK_OUT_MAX*(0.62+0.38*burst);
    // В упор останавливаемся и раскрываемся перед ударом, не пятимся
    // синхронно с нападающим.
    out = Math.min(target,Math.max((p.x-goal)*dir,depth-58));
    speed *= gap>115 ? 1.68 : 1.08;
  }
  const angle = (Math.atan2(side-GOAL_HALF,depth) + Math.atan2(side+GOAL_HALF,depth))/2;
  out = clamp(Math.min(out*Math.cos(angle),depth-8),PLR_R,GK_OUT_MAX);
  const lateral = side - (depth-out)*Math.tan(angle);
  const width = GOAL_HALF - PLR_R + (p.committed ? out*0.27 : 0);
  const z = center + clamp(lateral,-width,width);
  keeperMove(p,goal+dir*out,z,speed,dt);
}


function aiControl(p, dt) {
  const team = p.team;
  const attackDir = team === 0 ? 1 : -1;
  const ownGoalX = team === 0 ? 0 : PITCH_L;

  if (p.isGK) { gkControl(p, dt); return; }

  const teamHasBall = ball.owner && ball.owner.team === team;

  const forward = p.id % FORMATION.length >= 3;
  const flank = Math.sign(p.home.z - PITCH_W / 2);
  const center = PITCH_W / 2;
  let tx = ball.x - attackDir * (forward ? 240 : 570);
  let tz = center + flank * 270 + (ball.z - center) * 0.3;
  if (teamHasBall) {
    tx = ball.x + attackDir * (forward ? 425 : -310);
    tz = center + flank * (forward ? 325 : 420) + (ball.z - center) * 0.2;
    if (Math.abs(ball.x - ownGoalX) > PITCH_L - 710 && forward) {
      tx = PITCH_L - ownGoalX - attackDir * 265;
      tz = center + flank * 132;
    }
  } else if (p === ball.receiver || p === chaser[team]) {
    const lead = clamp(dist(p, ball) / (SPEED + hyp(ball.vx, ball.vz)), 0, 0.45);
    tx = ball.x + lead * ball.vx; tz = ball.z + lead * ball.vz;
    // Если путь к мячу закрыт спиной, обходим опорную ногу по дуге.
    const owner = ball.owner;
    if (owner && dist(p,owner)<70 && screened(p,owner)) {
      const dx = p.x-owner.x, dz = p.z-owner.z;
      const d = hyp(dx,dz) || 1;
      const side = Math.sign(dx*(ball.z-owner.z)-dz*(ball.x-owner.x)) || (p.id%2 ? 1 : -1);
      tx = owner.x + (dx*25-side*dz*47)/d;
      tz = owner.z + (dz*25+side*dx*47)/d;
    }
  } else if (p === chaser2[team]) {
    tx = ball.x - attackDir * 210;
    tz = ball.z * 0.62 + center * 0.38 + flank * 115;
  }
  if (teamHasBall || (p !== chaser[team] && p !== ball.receiver)) {
    tx = clamp(tx, 125, PITCH_L - 125);
  }
  tx = clamp(tx, 20, PITCH_L - 20);
  tz = clamp(tz, 16, PITCH_W - 16);
  const spd = SPEED * (p === ball.receiver ? 1.32 : p === chaser[team] ? 1.08 : 1);
  moveTo(p, tx, tz, spd, dt);
}

const manualHoldOf = [0, 0]; // сек, в течение которых уважаем ручной выбор

// Команда управляется человеком? В режиме с ИИ — только наша.
// В демо-режиме (открыта панель физики) обе команды ведёт ИИ, чтобы можно
// было наблюдать за игрой, а не играть.
function isHumanTeam(team) {
  if (autoPlay) return false;
  return netMode === "ai" ? team === myTeam : true;
}

function pickActiveFor(team) {
  const cur = activeOf[team];
  if (!ball.owner && ball.receiver?.team === team && !manualHoldOf[team]) { activeOf[team] = ball.receiver; return; }
  // Владеем мячом — управляем владельцем всегда.
  if (ball.owner && ball.owner.team === team) {
    activeOf[team] = ball.owner; manualHoldOf[team] = 0; return;
  }
  const [n] = nearestFieldToBall(team);
  if (!cur || cur.off || cur.fall || cur.isGK || cur.team !== team) { activeOf[team] = n; return; }
  // Игрок вручную выбрал игрока — не перехватываем управление автоматически.
  if (manualHoldOf[team] > 0) return;
  if (n && n !== cur && dist(n, ball) + 14 < dist(cur, ball)) activeOf[team] = n;
  if (!activeOf[team]) activeOf[team] = n;
}

// Ручная смена управляемого игрока (кнопка «Смена»).
function cycleActiveFor(team) {
  if (ball.owner && ball.owner.team === team) return; // владеем — смена не нужна
  const field = players.filter((p) => p.team === team && !p.isGK && !p.off && !p.fall);
  field.sort((a, b) => dist(a, ball) - dist(b, ball));
  if (!field.length) return;
  const idx = field.indexOf(activeOf[team]);
  activeOf[team] = field[(idx + 1) % field.length];
  manualHoldOf[team] = 1.6;
}

// Ввод, управляющий этим игроком: мой джойстик или присланный соперником.
function inputVectorFor(p) {
  if (p && p === activeOf[myTeam]) return inputVector();
  if (netMode === "host" && p && p === activeOf[1 - myTeam]) return remote.vec;
  return { x: 0, z: 0 };
}
function sprintFor(p) {
  if (p && p === activeOf[myTeam]) return sprintHeld();
  if (netMode === "host" && p && p === activeOf[1 - myTeam]) return remote.sprint;
  return false;
}

// Небольшая доводка корпуса под входящий свободный мяч. Мяч и его
// траектория остаются физическими: не увеличиваем радиус владения.
function assistReceive(p,v,dt) {
  if (ball.owner || ball.shotTeam!=null || p.isGK || isFrozen(p) ||
      p.tackle || p.strike || p.recover>0 || ball.h>24 ||
      (p===ball.lastTouch && ball.returnDelay>0)) return;
  const dx=ball.x-p.x, dz=ball.z-p.z, d=hyp(dx,dz);
  if (d>=RECEIVE_ASSIST_R || d<1 || hyp(ball.vx,ball.vz)<80) return;
  // Помогаем только мячу, который действительно приближается.
  if (dx*ball.vx+dz*ball.vz>=0) return;
  const vx=ball.vx-p.vx, vz=ball.vz-p.vz;
  const vv=vx*vx+vz*vz;
  if (vv<1 || dx*vx+dz*vz>=0) return;
  const t=-(dx*vx+dz*vz)/vv;
  if (t>.22) return;
  const miss=hyp(dx+vx*t,dz+vz*t);
  if (miss>CTRL_R+12) return;
  // Смотрим чуть раньше точки встречи: короткий шаг, а не телепорт.
  const x=dx+vx*t*.72, z=dz+vz*t*.72, gap=hyp(x,z);
  if (gap<1 || v.x*x+v.z*z<-.2*gap) return;
  const step=Math.min(gap,RECEIVE_ASSIST_SPEED*dt);
  p.x+=x/gap*step; p.z+=z/gap*step;
  clampInsideBoards(p,PLR_R);
  if (hyp(p.vx,p.vz)<10 && step>0) {
    turnRunner(p,x/gap,z/gap,dt);
    advanceStride(p,step/dt,dt);
  }
}

function userMove(p, dt) {
  const v = inputVectorFor(p);
  if (p.brace) { shieldMove(p,v,dt); return; }
  const speed = sprintFor(p) ? SPRINT : SPEED;
  moveActor(p, v.x, v.z, speed, dt);
  assistReceive(p,v,dt);
}

function separatePlayers() {
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i], b = players[j];
      if (a.off || b.off || a.fall || b.fall) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      const d = hyp(dx,dz);
      const duel = !celebrate && a.team!==b.team && !a.isGK && !b.isGK &&
        (dist(a,ball)<100 || dist(b,ball)<100);
      const min = PLR_R*(duel ? 1.94 : 1.7);
      if (d < min) {
        const nx = d ? dx/d : 1, nz = d ? dz/d : 0;
        const push = min-d;
        // Опора на обе ноги и положение между мячом и соперником
        // увеличивают сопротивление. На бегу сохраняем касательную скорость.
        let share = .5;
        if (duel) {
          const weight = (p,q) => (p===ball.owner && screened(q,p) ? 1.55 : 1) *
            (p.brace ? 2.45 : p.tackle?.slide ? .65 : 1);
          const ma = weight(a,b), mb = weight(b,a);
          share = mb/(ma+mb);
          const impact = Math.max(0,(a.vx-b.vx)*nx+(a.vz-b.vz)*nz);
          const impulse = impact*1.04;
          a.vx -= nx*impulse*share; a.vz -= nz*impulse*share;
          b.vx += nx*impulse*(1-share); b.vz += nz*impulse*(1-share);
          a.contact = clamp(nx*a.dirz-nz*a.dirx,-1,1);
          b.contact = clamp(nz*b.dirx-nx*b.dirz,-1,1);
          if (a.tackle?.slide) a.tackle.speed *= .78;
          if (b.tackle?.slide) b.tackle.speed *= .78;
        }
        a.x -= nx*push*share; a.z -= nz*push*share;
        b.x += nx*push*(1-share); b.z += nz*push*(1-share);
        clampInsideBoards(a, PLR_R); clampInsideBoards(b, PLR_R);
      }
    }
  }
}

/* =========================================================================
   Голы / вбрасывание
   ========================================================================= */
function kickoffReset(kickTeam) {
  resetReferee();
  decision=null;
  actionQueue.length = 0;
  remote.queue.length = 0;
  manualHoldOf.fill(0);
  for (const p of players) {
    const target = openingPosition(p, kickTeam);
    p.x = target.x; p.z = target.z; p.vx = 0; p.vz = 0;
    p.dirx = p.team === 0 ? 1 : -1; p.dirz = 0;
    p.fall=null; p.wall=0;
    p.tackle = null; p.brace = false; p.recover = p.contact = 0;
    p.stopping = false; p.turnRate = 0; p.strike = null; p.committed = false; p.blockT = 0; p.dive = null; p.holdT = 0; p.hands = false; p.reaction = 0; p.saveDelay = 0; p.kickT = p.parryT = p.throwT = 0;
  }
  ball.x = PITCH_L / 2; ball.z = PITCH_W / 2; ball.h = 0;
  ball.vx = 0; ball.vz = 0; ball.vh = 0; ball.owner = null; ball.cooldown = 0.25; ball.returnDelay = 0;
  ball.spin = 0; ball.receiver = null; ball.lastTouch = null; ball.backPassTeam = null;
  ball.lastTeam = kickTeam;
  const starter = players.find(p => !p.off && p.team === kickTeam && p.id % FORMATION.length === 3)
    || players.find(p => !p.off && p.team===kickTeam && !p.isGK);
  starter.x=ball.x+(kickTeam ? 22 : -22); starter.z=ball.z;
  ball.shotTeam = null;
  ball.carrier = null;
  ball.owner = ball.lastTouch = starter;
  for (const p of players) p.controlT = 0;
  resetCamera();
  rememberPose();
  resetCharge();
}

/* Гол: розыгрыш не начинается сразу. Даём CELEBRATE_TIME на празднование —
   игрок бегает своим футболистом, забившая команда держит руки поднятыми,
   мяч гасится о сетку. Только потом центр поля. */
function scoreGoal(who) {
  MatchAudio.cheer();
  if (who === "you") scoreYou++; else scoreCpu++;
  updateScoreHud();
  lastGoal = who;
  celebrateTeam = who === "you" ? 0 : 1;
  pendingKick = who === "you" ? 1 : 0;   // начинает пропустившая
  goalAt = { side: ball.x <= PITCH_L / 2 ? 0 : 1, z: ball.z, h: ball.h };
  scorer = ball.lastTouch || activeOf[celebrateTeam];
  celebrate = CELEBRATE_TIME;
  for (const p of players) { p.tackle = null; p.brace = false; p.contact = 0; }
  ball.owner = null;   // скорость НЕ гасим: мяч должен влететь в сетку
  resetCharge();
}

/* Празднование: мяч не считаем, отборов нет, часы стоят. Забившая команда
   бежит к воротам, пропустившая возвращается по местам. Активным игроком
   по-прежнему управляет игрок. */
/* Пока идёт празднование, мяч живёт своей жизнью внутри ворот: влетает,
   гасится о сетку и укатывается. Иначе он замирал ровно на линии створа. */
function updateBallInNet(dt) {
  ball.x += ball.vx * dt;
  ball.z += ball.vz * dt;
  ball.h += ball.vh * dt;
  ball.vh -= GRAV * dt;
  if (ball.h <= 0) {
    ball.h = 0;
    if (ball.vh < 0) ball.vh = -ball.vh * BOUNCE * 0.6;
    if (Math.abs(ball.vh) < 30) ball.vh = 0;
    const fr = Math.exp(-GROUND_FRICTION * 1.8 * dt);   // в сетке катится хуже
    ball.vx *= fr; ball.vz *= fr;
  } else {
    const fr = Math.exp(-AIR_FRICTION * dt);
    ball.vx *= fr; ball.vz *= fr;
  }
  // Ворота — коробочка за линией: задняя сетка, боковые сетки, линия ворот.
  const right = goalAt && goalAt.side === 1;
  const line = right ? PITCH_L : 0;
  const back = right ? PITCH_L + GOAL_DEPTH - BALL_R : -GOAL_DEPTH + BALL_R;
  // Сетка гасит почти всё: мяч должен остаться лежать в воротах, а не
  // выскочить обратно на площадку и замереть на линии створа.
  const NET_ABSORB = -0.13;
  function impact(panel, speed) {
    if (speed < 10) return;
    netHits.push({ seq: ++netHitSeq, panel, side: right ? 1 : 0,
      x: ball.x, z: ball.z, h: ball.h, power: Math.min(1, speed / 1000) });
    if (netHits.length > 4) netHits.shift();
  }
  const hitBack = right ? ball.x > back : ball.x < back;
  if (hitBack) {
    const speed = Math.abs(ball.vx);
    ball.x = back; ball.vx *= NET_ABSORB;
    impact("back", speed);
  }
  if (right) { if (ball.x < line + BALL_R) { ball.x = line + BALL_R; ball.vx *= NET_ABSORB; } }
  else { if (ball.x > line - BALL_R) { ball.x = line - BALL_R; ball.vx *= NET_ABSORB; } }
  const zLo = MOUTH_LO + BALL_R, zHi = MOUTH_HI - BALL_R;
  if (ball.z < zLo) { ball.z = zLo; impact("low", -ball.vz); ball.vz *= NET_ABSORB; }
  else if (ball.z > zHi) { ball.z = zHi; impact("high", ball.vz); ball.vz *= NET_ABSORB; }
  if (ball.h > GOAL_DEPTH_H - BALL_R) { ball.h = GOAL_DEPTH_H - BALL_R; if (ball.vh > 0) { impact("roof", ball.vh); ball.vh *= NET_ABSORB; } }
  if (hyp(ball.vx, ball.vz) < 4 && ball.h === 0) { ball.vx = 0; ball.vz = 0; }
}

function stepCelebrate(dt) {
  trackPlay(dt);
  updateBallInNet(dt);
  for (const p of players) {
    if (p.dive) { advanceDive(p,dt); continue; }
    if (p === activeOf[myTeam] && isHumanTeam(myTeam)) { userMove(p, dt); continue; }
    if (p.isGK) { moveTo(p, p.home.x, p.home.z, GK_SPEED * 0.5, dt); continue; }
    if (p.team === celebrateTeam) {
      // Убегают ОТ ворот к ближней бровке, а не толпятся в сетке: камера
      // держится на авторе гола, и упираться ей в сетку незачем.
      const side = goalAt && goalAt.side === 1 ? 1 : 0;
      const cx = PITCH_L * (side === 1 ? 0.70 : 0.30);
      const cz = PITCH_W * 0.24;
      if (p === scorer) moveTo(p, cx, cz, SPEED * 0.9, dt);
      else moveTo(p, scorer ? scorer.x : cx, (scorer ? scorer.z : cz) + (p.id % 2 ? 80 : -80), SPEED * 0.8, dt);
    } else {
      moveTo(p, p.home.x, p.home.z, SPEED * 0.5, dt);
    }
  }
  separatePlayers();
  followCamera(dt);
}

/* =========================================================================
   Главный цикл
   ========================================================================= */
let last = 0, accumulator = 0;
const SIM_DT = 1 / 60;
function frame(ts) {
  if (!last) last = ts;
  let dt = (ts - last) / 1000;
  last = ts;
  dt = clamp(dt, 0, 0.1);
  // Независимое от частоты экрана время симуляции, без догоняющих
  // минут игры после возврата на вкладку.
  MatchAudio.pause(paused);
  if (paused) dt = 0;
  else if (netMode === "guest") guestFrame(dt);
  else if (state === "playing") {
    accumulator += dt;
    while (accumulator >= SIM_DT && state === "playing") {
      accumulator -= SIM_DT;
      rememberPose();
      F++;
      if (celebrate > 0) {
        celebrate = Math.max(0, celebrate - SIM_DT);
        if (!celebrate) kickoffReset(pendingKick);
        else stepCelebrate(SIM_DT);
        if (netMode === "host") maybeSendSnapshot(SIM_DT);
      } else {
        if (!decision) timeLeft -= SIM_DT;
        if (timeLeft <= 0) { timeLeft = 0; updateClock(); endMatch(); }
        else step(SIM_DT);
      }
    }
  } else if (state === "intro") {
    stepIntro(dt);
    if (netMode === "host") maybeSendSnapshot(dt);
  }

  draw(dt);
  requestAnimationFrame(frame);
}

// Между отпусканием кнопки и контактом — короткий мах. Направление запоминаем
// сразу, а если соперник выбил мяч, удар отменяется.
function prepareStrike(p,type,power,target) {
  if (!p || p.strike || ball.owner!==p) return;
  const input = inputVectorFor(p);
  const aim = (hyp(input.x,input.z)>0.2 || type==="shoot") ? {...input} : {x:p.dirx,z:p.dirz};
  const dx = type==="shoot" ? (p.team ? 0 : PITCH_L)-p.x : target ? target.x-p.x : aim.x;
  const dz = type==="shoot" ? PITCH_W/2-p.z : target ? target.z-p.z : aim.z;
  const len = hyp(dx,dz) || 1;
  const angle = Math.abs(Math.atan2(dx*p.dirz-dz*p.dirx,dx*p.dirx+dz*p.dirz));
  const duration = (type==="shoot" ? 0.10 : 0.083) + Math.max(0,angle-0.8)*0.073;
  const side = Math.sign((ball.x-p.x)*p.dirz-(ball.z-p.z)*p.dirx) || 1;
  p.strike = { type, power, target, side, aim, dx:dx/len, dz:dz/len, duration, left:duration, chasing:dist(p,ball)>36 };
}

function finishStrike(p,dt) {
  const action = p.strike;
  if (!action) return;
  if (ball.owner!==p) { p.strike = null; return; }
  if (action.chasing && dist(p,ball)>36) return;
  action.chasing = false;
  action.left -= dt;
  if (action.left>1e-6) return;
  if (action.type==="pass") doPass(p,action.power,action.target);
  else if (action.type==="lob") doLob(p,action.power);
  else doShoot(p,action.power);
  p.strike = null;
}


function applyAction(a, team) {
  const p = activeOf[team];
  if (a === "switch" || a.type === "switch") { cycleActiveFor(team); return; }
  if (p?.off || p?.fall || p?.dive || (p?.hands && p.holdT < 0.28)) return;
  if (a.type === "tackle" || a.type === "slide") doTackle(p,a.type==="slide");
  else if (p && !p.isGK && ["pass","lob","shoot"].includes(a.type)) prepareStrike(p,a.type,a.power);
  else if (a.type === "pass") doPass(p, a.power);
  else if (a.type === "lob") doLob(p, a.power);
  else if (a.type === "shoot") doShoot(p, a.power);
}

function step(dt) {
  if (decision) { stepRestart(dt); return; }
  trackPlay(dt);
  if (manualHoldOf[0] > 0) manualHoldOf[0] -= dt;
  if (manualHoldOf[1] > 0) manualHoldOf[1] -= dt;
  if (restartMsgT > 0) restartMsgT -= dt;

  // Кого прессинговать
  const n0 = nearestFieldToBall(0), n1 = nearestFieldToBall(1);
  chaser[0] = n0[0]; chaser2[0] = n0[1];
  chaser[1] = n1[0]; chaser2[1] = n1[1];

  pickActiveFor(myTeam);
  if (netMode !== "ai") pickActiveFor(1 - myTeam);
  active = activeOf[myTeam];

  // Накопление заряда усилия, пока держим ПАС/УДАР.
  if (charge.action) {
    // Если по какой-то причине потеряли мяч во время заряда — отменяем.
    if (autoPlay || !active || ball.owner !== active) resetCharge();
    else {
      charge.t = Math.min(CHARGE_TIME, charge.t + dt);
      showPowerBar(charge.action, charge.t / CHARGE_TIME);
    }
  }

  // Мои действия (в демо-режиме игрок не вмешивается)
  if (autoPlay) actionQueue.length = 0;
  else while (actionQueue.length) applyAction(actionQueue.shift(), myTeam);
  // Действия соперника, пришедшие по сети (только у хоста)
  if (netMode === "host") {
    while (remote.queue.length) applyAction(remote.queue.shift(), 1 - myTeam);
  }

  // Ход всех игроков
  for (const p of players) {
    if (p.fall) { advanceFall(p,dt); continue; }
    if (p.wall>0) { p.wall-=dt; continue; }
    if (isFrozen(p)) { p.vx = 0; p.vz = 0; continue; }
    if (ball.owner === p && !p.controlT) p.shotChoice = nrand(F * 0.41 + p.id);
    p.controlT = ball.owner === p ? (p.controlT || 0) + dt : 0;
    if (p.saveDelay > 0) p.saveDelay = Math.max(0,p.saveDelay-dt);
    if (p.kickT > 0) p.kickT -= dt;
    if (p.parryT > 0) p.parryT -= dt;
    if (p.throwT > 0) p.throwT -= dt;
    if (p.blockT > 0) p.blockT = Math.max(0,p.blockT-dt);
    p.contact *= Math.exp(-10*dt);
    p.recover = Math.max(0,p.recover-dt);
    const human = p===activeOf[p.team] && isHumanTeam(p.team);
    p.brace = !p.isGK && p===ball.owner && !p.strike && dist(p,ball)<=CTRL_R &&
      (human ? (p.team===myTeam ? braceHeld() : remote.brace) :
        hyp(p.vx,p.vz)<SPEED && anyOpponentWithin(p,60));
    if (!human && !p.isGK && p===chaser[p.team] && ball.owner && ball.owner.team!==p.team &&
        !p.tackle && !p.recover && STEAL_RATE>0 && !screened(p,ball.owner)) {
      const d = dist(p,ball);
      const close = (ball.x-p.x)*p.dirx+(ball.z-p.z)*p.dirz;
      const slide = d>74 && d<126 && close>d*.82 && hyp(p.vx,p.vz)>145 &&
        Math.abs(ball.x-(p.team ? PITCH_L : 0))<1050;
      if ((slide || d<TACKLE_R+20) && nrand(F*1.7+p.id*3.1)<STEAL_RATE*dt*(slide ? .95 : 2))
        doTackle(p,slide);
    }
    if (p.tackle) { advanceTackle(p,dt); continue; }
    finishStrike(p,dt);
    if (p.strike?.chasing) {
      const d = dist(p,ball) || 1;
      moveActor(p,(ball.x-p.x)/d,(ball.z-p.z)/d,SPRINT,dt);
    } else if (p.strike) moveActor(p,p.strike.dx,p.strike.dz,hyp(p.vx,p.vz),dt);
    else if (p.hands && ball.owner === p) holdSave(p, dt);
    else if (p === activeOf[0] && isHumanTeam(0)) userMove(p, dt);
    else if (p === activeOf[1] && isHumanTeam(1)) userMove(p, dt);
    else if (ball.owner === p) aiWithBall(p, dt);
    else aiControl(p, dt);
  }

  // Мяч
  // Короткие шаги не дают сильному удару проскочить через руки за один кадр.
  const steps = Math.max(1, Math.ceil(dt * 120));
  for (let i = 0; !ball.owner && i < steps; i++) {
    updateFreeBall(dt / steps);
    wallContact();
    if (keeperContact() || ball.x < 0 || ball.x > PITCH_L) break;
  }
  // После пересечения линии подбор уже не может отменить гол.
  if (!ball.owner && checkGoal()) return;
  for (const p of players) if (tackleContact(p)) break;
  judgeDuels();
  if (decision) return;
  separatePlayers();
  resolvePossession(dt);
  if (ball.owner) controlBall(dt);
  else ball.carrier = null;
  if (checkGoal()) return;   // гол перезапускает розыгрыш

  followCamera(dt);
  updateClock();
  if (netMode === "host") maybeSendSnapshot(dt);
}

// Два соседних такта для плавной отрисовки и на экранах быстрее 60 Гц.
function rememberPose() {
  prevCamX = camX; prevCamZ = camZ;
  referee.prevX=referee.x; referee.prevZ=referee.z; referee.prevPhase=referee.runPhase;
  referee.prevYaw=Math.atan2(referee.dirx,referee.dirz);
  for (const p of players) {
    p.prevX = p.x; p.prevZ = p.z; p.prevPhase = p.runPhase;
    p.prevYaw = Math.atan2(p.dirx,p.dirz);
    p.prevDive = p.dive?.t || 0;
  }
  ball.prevX = ball.x; ball.prevZ = ball.z; ball.prevH = ball.h;
}

// При ведении следим за корпусом. Касания мяча не влияют на панораму.
// Отдельно фильтруем опережение, чтобы смена владельца не меняла скорость камеры скачком.
function followCamera(dt) {
  const focus = celebrate > 0
    ? (celebrate < CELEBRATE_TIME - 1.6 && scorer) || ball
    : ball.owner || ball;
  const carry = focus !== ball;
  const k = 1 - Math.exp(-(carry ? 7 : 12) * dt);
  const ahead = celebrate > 0 ? 0 : carry ? 0.30 : 0.17;
  leadX += (clamp(focus.vx * ahead, -185, 185) - leadX) * k;
  leadZ += (clamp(focus.vz * ahead, -135, 135) - leadZ) * k;

  // Аналитический шаг пружины с критическим затуханием по обеим осям.
  const x = camClamp(focus.x + leadX, celebrate > 0);
  const z = clamp(focus.z + leadZ, PITCH_W * 0.12, PITCH_W * 0.88);
  const omega = celebrate > 0 ? 7 : carry ? 9 : 12;
  const decay = Math.exp(-omega * dt);
  const dx = camX - x, dz = camZ - z;
  const ux = (panX + omega * dx) * dt, uz = (panZ + omega * dz) * dt;
  camX = x + (dx + ux) * decay;
  camZ = z + (dz + uz) * decay;
  panX = (panX - omega * ux) * decay;
  panZ = (panZ - omega * uz) * decay;
}

function updateClock() {
  const m = Math.floor(timeLeft / 60), s = Math.floor(timeLeft % 60);
  el.clock.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/* =========================================================================
   Сеть: хост шлёт снимки состояния, гость шлёт ввод и рисует присланное
   ========================================================================= */
const SNAP_HZ = 30, INPUT_HZ = 30;
let snapAcc = 0, inputAcc = 0, lastSnapAt = 0;
// В коробке возобновлений из аута нет — поле осталось только для совместимости
// протокола снимков с прошлой версией и всегда равно нулю.
const RESTART_TEXT = [""];
let restartCode = 0;
const STATES = ["menu", "intro", "playing", "over"];

function r1(v) { return Math.round(v * 10) / 10; }

function maybeSendSnapshot(dt) {
  snapAcc += dt;
  if (snapAcc < 1 / SNAP_HZ) return;
  snapAcc = 0;
  const a = [
    STATES.indexOf(state), scoreYou, scoreCpu, r1(timeLeft),
    r1(ball.x), r1(ball.z), r1(ball.h),
    ball.owner ? ball.owner.id : -1,
    activeOf[0] ? activeOf[0].id : -1,
    activeOf[1] ? activeOf[1].id : -1,
    r1(celebrate), lastGoal === "you" ? 0 : 1,
    restartMsgT > 0 ? restartCode : 0,
    Math.round(introT * 1000) / 1000,
  ];
  for (const p of players) { a.push(r1(p.x), r1(p.z)); }
  a.push(netHitSeq, netHits, players.filter(p => p.isGK).map(p =>
    [p.id, p.dive, p.hands, p.dirx, p.dirz, p.parryT, p.holdT, p.catchHeight, p.throwT, p.blockT]),
    players.map(p => p.kickT || 0), stats, players.map(p => p.isGK ? null : [
      r1(p.runPhase), Math.round(Math.atan2(p.dirx,p.dirz)*1000)/1000,
      p.strike && !p.strike.chasing ? [p.strike.side,p.strike.left,p.strike.duration] : null,
      p.kickT>0 ? [p.kickSide,p.kickPower,p.kickX,p.kickZ,p.kickDX,p.kickDZ] : null,
      p.tackle, p.brace, r1(p.contact), p.fall, p.off, p.yellow
    ]));
  a.push([r1(referee.x),r1(referee.z),r1(referee.runPhase),referee.dirx,referee.dirz],decision);
  Net.send({ t: "s", a });
}

function applySnapshot(a) {
  const st = STATES[a[0]] || "playing";

  if (state === "playing" && a[1] + a[2] > scoreYou + scoreCpu) MatchAudio.cheer();
  scoreYou = a[1]; scoreCpu = a[2]; timeLeft = a[3];
  const bdt = lastSnapAt ? (performance.now() - lastSnapAt) / 1000 : 0;
  if (bdt > 0.005 && bdt < 0.5 && ball.tx != null) {
    ball.evx = (a[4] - ball.tx) / bdt; ball.evz = (a[5] - ball.tz) / bdt;
  } else { ball.evx = 0; ball.evz = 0; }
  ball.tx = a[4]; ball.tz = a[5]; ball.h = a[6];
  const previousOwner = ball.owner;
  ball.owner = a[7] >= 0 ? players[a[7]] : null;
  if (ball.owner && ball.owner !== previousOwner) ball.owner.controlT = 0;
  activeOf[0] = a[8] >= 0 ? players[a[8]] : null;
  activeOf[1] = a[9] >= 0 ? players[a[9]] : null;
  active = activeOf[myTeam];
  celebrate = a[10];
  lastGoal = a[11] === 0 ? "you" : "cpu";
  const rc = a[12];
  if (rc > 0) { restartMsg = RESTART_TEXT[rc]; restartMsgT = 1.0; }
  if (st === "intro" && state === "intro") {
    // Малые сетевые расхождения исправляем плавно, пропуск — сразу.
    const delta = a[13] - introT;
    introT += Math.abs(delta) > 0.25 ? delta : delta * 0.18;
  } else introT = a[13];

  // Скорость, подразумеваемая разницей между снимками — по ней экстраполируем
  // движение между приходами пакетов, иначе картинка дёргается.
  const now = performance.now();
  const dtSnap = lastSnapAt ? (now - lastSnapAt) / 1000 : 0;
  lastSnapAt = now;
  const prior=decision;
  // Последнее поле добавлено после массива поз полевых игроков.
  decision=Array.isArray(a.at(-1)) ? null : a.at(-1) || null;
  if (decision && (!prior || decision.ready!==prior.ready)) { MatchAudio.whistle(); resetCharge(); }
  const kickoff = (state !== "playing" && st === "playing") || (decision?.ready && !prior?.ready);
  const good = !kickoff && dtSnap > 0.005 && dtSnap < 0.5;
  if (kickoff) {
    resetCamera();
    ball.x = ball.tx; ball.z = ball.tz;
    ball.evx = ball.evz = 0;
  }

  const ref=a.at(-2);
  if (Array.isArray(ref) && ref.length===5 && typeof ref[0]==="number") {
    const o=referee;
    o.evx=good && o.tx!=null ? (ref[0]-o.tx)/dtSnap : 0;
    o.evz=good && o.tz!=null ? (ref[1]-o.tz)/dtSnap : 0;
    [o.tx,o.tz,o.netPhase,o.dirx,o.dirz]=ref;
    if (!good) { o.x=o.tx; o.z=o.tz; o.runPhase=o.netPhase; }
  }
  let k = 14;
  for (const p of players) {
    const nx = a[k++], nz = a[k++];
    if (good && p.tx != null) { p.evx = (nx - p.tx) / dtSnap; p.evz = (nz - p.tz) / dtSnap; }
    else { p.evx = 0; p.evz = 0; }
    p.tx = nx; p.tz = nz;
    if (kickoff) {
      p.x = nx; p.z = nz; p.vx = p.vz = 0;
      p.dirx = p.team ? -1 : 1; p.dirz = 0;
    }
  }
  if (a.length > k) {
    netHitSeq = a[k++]; netHits = a[k++];
    for (const [id, dive, hands, dx, dz, parryT, holdT, catchHeight, throwT, blockT] of a[k++]) {
      const p = players[id];
      Object.assign(p, { dive, hands, dirx: dx, dirz: dz, parryT, holdT, catchHeight, throwT, blockT });
    }
    for (const p of players) {
      const remaining = a[k][p.id];
      if (remaining > 0 && !(p.kickT > 0) && !kickoff)
        MatchAudio.hit(Math.max(320, hyp(ball.evx, ball.evz)));
      p.kickT = remaining;
      const pose = a[k+2]?.[p.id];
      if (pose) {
        const [phase,yaw,wind,hit,tackle,brace,contact,fall,off,yellow] = pose;
        Object.assign(p,{tackle,brace,contact,fall,off,yellow});
        if (p!==active || kickoff || decision || fall || wind || tackle || brace) {
          p.dirx = Math.sin(yaw); p.dirz = Math.cos(yaw);
          p.netPhase = phase;
          if (kickoff) p.runPhase = phase;
        }
        p.strike = wind && {side:wind[0],left:wind[1],duration:wind[2]};
        if (hit) [p.kickSide,p.kickPower,p.kickX,p.kickZ,p.kickDX,p.kickDZ] = hit;
      }
    }
    const totals = a[k + 1];
    if (totals) for (let i = 0; i < 2; i++) {
      for (const key of ["shots", "passes", "saves", "fouls", "yellow", "red"]) stats[i][key] = Number(totals[i][key]) || 0;
    }
  }
  if (st !== state) setStateFromNet(st);
  updateScoreHud();
}

// Гость не считает физику. Чужих игроков ведём к присланным позициям, между
// снимками экстраполируя по последней известной скорости. Своего игрока
// двигаем локально (предсказание) и лишь мягко подтягиваем к позиции хоста —
// иначе управление ощущается с задержкой на круг «ввод → хост → снимок».
function smoothToTargets(dt) {
  const k = 1 - Math.exp(-22 * dt);
  const decay = Math.exp(-3 * dt);   // экстраполяция затухает, если пакеты пропали
  const own = activeOf[myTeam];

  for (const p of [...players,referee]) {
    if (p.tx == null) continue;
    p.evx = (p.evx || 0) * decay; p.evz = (p.evz || 0) * decay;
    p.tx += p.evx * dt; p.tz += p.evz * dt;

    if (!decision && !p.fall && p === own && !p.hands && !p.dive && !p.tackle && !p.brace) {
      // Свой игрок уже сдвинут локально — только гасим расхождение с хостом.
      const err = hyp(p.tx - p.x, p.tz - p.z);
      const kk = err > 140 ? 1 : Math.min(1, 3 * dt); // сильно разошлись — притянуть сразу
      p.x += (p.tx - p.x) * kk;
      p.z += (p.tz - p.z) * kk;
      continue;
    }

    const ox = p.x, oz = p.z;
    p.x += (p.tx - p.x) * k;
    p.z += (p.tz - p.z) * k;
    p.vx = dt > 0 ? (p.x - ox) / dt : 0;
    p.vz = dt > 0 ? (p.z - oz) / dt : 0;
    const sp = hyp(p.vx, p.vz);
    if (sp > 10 && !p.hands && !p.dive) {
      if (!p.isGK && p.netPhase==null) turnRunner(p,p.vx/sp,p.vz/sp,dt);
      advanceStride(p,sp,dt);
      if (p.netPhase!=null) {
        const delta = p.netPhase-p.runPhase;
        p.runPhase += Math.atan2(Math.sin(delta),Math.cos(delta))*(1-Math.exp(-7*dt));
      }
    }
  }

  // Только хост решает, когда произошло касание или потеря.
  if (ball.tx != null) {
    ball.evx = (ball.evx || 0) * decay; ball.evz = (ball.evz || 0) * decay;
    ball.tx += ball.evx * dt; ball.tz += ball.evz * dt;
    ball.vx = ball.evx; ball.vz = ball.evz;
    ball.x += (ball.tx - ball.x) * k;
    ball.z += (ball.tz - ball.z) * k;
  }
}

function maybeSendInput(dt) {
  inputAcc += dt;
  if (inputAcc < 1 / INPUT_HZ) return;
  inputAcc = 0;
  const v = inputVector();
  Net.send({ t: "i", v: [Math.round(v.x * 100) / 100, Math.round(v.z * 100) / 100], s: sprintHeld() ? 1 : 0, b: braceHeld() ? 1 : 0 });
}

function guestFrame(dt) {
  if (state === "intro") {
    introT = Math.min(INTRO_END, introT + dt);
    updateWalkOn(dt);
    return;
  }
  maybeSendInput(dt);
  while (actionQueue.length) {
    const a = actionQueue.shift();
    Net.send({ t: "a", a: a === "switch" ? { type: "switch" } : a });
  }
  // Предсказание: свой игрок реагирует на джойстик сразу, не дожидаясь хоста.
  const own = activeOf[myTeam];
  if (!decision && own && !own.fall && !own.hands && !own.dive && !own.tackle && !own.brace && state === "playing") {
    const v = inputVector();
    if (own.strike) moveActor(own,own.dirx,own.dirz,hyp(own.vx,own.vz),dt);
    else moveActor(own,v.x,v.z,sprintHeld() ? SPRINT : SPEED,dt);
  }
  // Заряд усилия ведём локально — шкала должна отзываться сразу.
  if (charge.action) {
    if (!active || ball.owner !== active) resetCharge();
    else {
      charge.t = Math.min(CHARGE_TIME, charge.t + dt);
      showPowerBar(charge.action, charge.t / CHARGE_TIME);
    }
  }
  smoothToTargets(dt);
  followCamera(dt);
  if (celebrate > 0) celebrate -= dt;
  if (restartMsgT > 0) restartMsgT -= dt;
  updateClock();
}

function onNetMessage(m) {
  if (!m) return;
  if (m.t === "s" && netMode === "guest") applySnapshot(m.a);
  else if (m.t === "i" && netMode === "host") {
    remote.vec = { x: m.v[0], z: m.v[1] }; remote.sprint = !!m.s; remote.brace = !!m.b;
  } else if (m.t === "a" && netMode === "host") {
    remote.queue.push(m.a);
  } else if (m.t === "start" && netMode === "guest") {
    // Длительность матча выбирает хост — у гостя она только для показа часов
    // до первого снимка, дальше время приходит в снимках.
    chooseLighting(m.lighting);
    if (typeof m.secs === "number") setMatchMinutes(m.secs / 60, false);
    // Прячем лобби; само состояние матча приедет со снимками.
    el.overlay.classList.remove("show");
    if (el.netPanel) el.netPanel.hidden = true;
  }
}

function setStateFromNet(st) {
  if (st === "intro") {
    introWhistled = false; lastStepSound = 0;
    resetCamera();
    ball.x = camX; ball.z = camZ;
    ball.vx = ball.vz = 0;
    updateWalkOn(0);
    MatchAudio.start();
  }
  if (st === "playing" && state !== "intro") { MatchAudio.start(); MatchAudio.whistle(); }
  if (st === "playing" && state === "intro" && !introWhistled) MatchAudio.whistle();
  state = st;
  if (st === "playing" || st === "intro") {
    hideMenu();
    el.overlay.classList.remove("show");
    if (el.netPanel) el.netPanel.hidden = true;
    document.body.classList.toggle("playing", st === "playing");
  } else if (st === "over") {
    document.body.classList.remove("playing");
    showResult();
  }
}

function updateScoreHud() {
  const mine = myTeam === 0 ? scoreYou : scoreCpu;
  const theirs = myTeam === 0 ? scoreCpu : scoreYou;
  el.scoreYou.textContent = mine;
  el.scoreCpu.textContent = theirs;
}

/* =========================================================================
   Отрисовка
   ========================================================================= */
// Показываем только начало траектории. Дальше на мяч влияют отскоки и игроки.
function aimGuide() {
  if (!charge.action || !active || ball.owner !== active || celebrate > 0) return null;
  const f = CHARGE_MIN + Math.min(1, charge.t / CHARGE_TIME) * (1 - CHARGE_MIN);
  if (charge.action === "shoot") return shotVector(active, f, 0);
  if (charge.action === "lob") return lobVector(active, f);
  return passVector(active, f);
}

const radar = document.getElementById("radar");
const mapCtx = radar.getContext("2d");
function drawRadar() {
  const g = mapCtx;
  g.clearRect(0,0,320,186);
  g.lineWidth = 2; g.strokeStyle = "#ffffff85";
  g.strokeRect(10,9,300,168);
  g.beginPath(); g.moveTo(160,9); g.lineTo(160,177); g.stroke();
  g.beginPath(); g.arc(160,93,26,0,Math.PI*2); g.stroke();
  for (const x of [10,266]) g.strokeRect(x,49,44,88);
  function dot(obj, r, color, outline) {
    g.beginPath();
    g.arc(310-300*obj.x/PITCH_L,177-168*obj.z/PITCH_W,r,0,Math.PI*2);
    g.fillStyle = color; g.fill();
    g.strokeStyle = outline; g.stroke();
  }
  for (const p of players)
    if (!p.off) dot(p, p === active ? 9 : 6, p === active ? "#d3ff50" : p.team ? "#ff6559" : "#51aaff", "#001521");
  dot(ball, 5, "#fff", "#001521");
}

const actionButtons = el.gamepad?.querySelectorAll(".pass,.shoot,.switch");
let actionMode = "";
function updateActionLabels() {
  const mode = ball.owner===active && active ? (active.isGK ? "keeper" : "attack") : "defend";
  if (mode===actionMode) return;
  actionMode = mode;
  const labels = mode==="defend" ? ["ОТБОР","ПОДКАТ","⇄"] :
    ["ПАС","УДАР",mode==="attack" ? "КОРПУС" : "⇄"];
  for (const b of actionButtons || []) {
    const label = labels[["pass","shoot","switch"].indexOf(b.dataset.btn)];
    b.textContent = label;
    b.classList.toggle("compact",label.length>4);
    b.setAttribute("aria-label",label==="⇄" ? "Сменить игрока" : label);
  }
}

function draw(dt) {
  if (state === "playing") {
    drawRadar();
    updateActionLabels();
  }
  const guide = aimGuide();
  if (guide) {
    const b = { ...ball, vx: guide.x * guide.speed, vz: guide.z * guide.speed,
      spin: guide.spin || 0, vh: guide.loft };
    const duration = Math.min((guide.dist || 450) / guide.speed, 0.45, 490 / guide.speed);
    guide.points = [];
    guide.charge = charge.t / CHARGE_TIME;
    for (let i = 1; i <= 56; i++) {
      advanceFlight(b, duration / 56);
      if (i % 4 === 0) guide.points.push({ x: b.x, z: b.z, h: b.h });
    }
  }
  const alpha = state === "playing" && netMode !== "guest" ? clamp(accumulator / SIM_DT, 0, 1) : 1;
  Scene3D.render({ guide, alpha, referee, decision, card:visibleCard(decision),
    players, ball, camX: prevCamX + (camX - prevCamX) * alpha,
    camZ: prevCamZ + (camZ - prevCamZ) * alpha, active, state,
    introT,
    celebrating: celebrate > 0, celebrateTeam, netHits,
  }, dt || 0);
  updateOverlays();
}

// DOM-оверлеи поверх 3D: подписи интро и гола.
let _lastBig = "";
function updateOverlays() {
  showDecision();
  let bigText = "", bigCls = "", subText = "";
  const intro = state === "intro";
  document.body.classList.toggle("walk-on", intro);
  if (intro) {
    const caption = document.getElementById("introCaption");
    const phase = introT < 1.65 ? 0 : introT < 4.65 ? 1 : introT < 8.15 ? 2 : 3;
    if (caption.dataset.phase !== String(phase)) {
      caption.dataset.phase = phase;
      const venue = ["Дневной матч", "На закате", "Вечерний матч"][lighting];
      const info = [
        [venue, "Москва"],
        ["Выход команд", "Синие × Красные"],
        ["Футбол 5 × 5", "Дворовая лига"],
        ["Первый удар", "Синие"]
      ][phase];
      caption.querySelector("small").textContent = info[0];
      caption.querySelector("b").textContent = info[1];
    }
    const cut = [0,1.65,4.65,8.15,10.6];
    caption.style.opacity = clamp(Math.min(introT-cut[phase],cut[phase+1]-introT) / 0.26, 0, 1);
    document.getElementById("skipIntro").hidden = netMode === "guest";
    document.getElementById("introProgress").style.transform = "scaleX(" + Math.min(1,introT/INTRO_GO_AT) + ")";
  } else if (celebrate > CELEBRATE_TIME - 2.5) {
    bigText = "ГОЛ!"; bigCls = "goal";
  } else if (state === "playing" && restartMsgT > 0) {
    subText = restartMsg;
  }
  if (el.cineBig && bigText !== _lastBig) {
    _lastBig = bigText;
    el.cineBig.textContent = bigText;
    el.cineBig.className = "";
    void el.cineBig.offsetWidth; // рестарт CSS-анимации
    if (bigText) el.cineBig.className = "show " + bigCls;
  }
  if (el.cineSub) {
    el.cineSub.style.opacity = subText ? "1" : "0";
    if (subText) el.cineSub.textContent = subText;
  }

}

/* =========================================================================
   Выход команд. Время определяется хостом, маршруты воспроизводятся
   на обоих устройствах из одной и той же временной шкалы.
   ========================================================================= */
const INTRO_GO_AT = 10.6;
const INTRO_END = INTRO_GO_AT + 0.18;
let introT = 0, introWhistled = false;
let lastStepSound = 0;

function openingPosition(p, kickTeam) {
  const dir = p.team ? -1 : 1;
  if (p.team === kickTeam && p.id % FORMATION.length === 3)
    return { x: PITCH_L / 2 - dir * 22, z: PITCH_W / 2 };
  if (p.team !== kickTeam && Math.abs(p.home.x - PITCH_L / 2) < 225)
    return { x: p.home.x - dir * 260, z: p.home.z };
  return p.home;
}

// Сначала идём по одному в каждой колонне. За воротцами кривая Эрмита
// сохраняет входную скорость и сводит её к нулю у стартовой позиции.
function walkOn(p, t) {
  const rank = p.id % FORMATION.length; // Дальние по маршруту выходят первыми.
  const sign = p.team ? 1 : -1;
  const lane = PITCH_L / 2 + sign * 31;
  const start = PITCH_W + 42 + 51 * rank;
  const exit = PITCH_W - 94;
  const pace = 127;
  const elapsed = Math.max(0, t - 1.06);
  const outAt = (start - exit) / pace + 0.24;
  if (elapsed < outAt) {
    const v = Math.min(1, elapsed / 0.48);
    p.x = lane;
    p.z = start - pace * v * (elapsed - 0.24 * v);
    p.vx = 0; p.vz = -pace * v;
    p.dirx = 0; p.dirz = -1;
  } else {
    const target = openingPosition(p, 0);
    const duration = 8.02 - 1.06 - outAt - rank * 0.06;
    const u = clamp((elapsed - outAt) / duration, 0, 1);
    const f = u*u*(3 - 2*u), df = 6*u*(1-u) / duration;
    const dx = target.x - lane, dz = target.z - exit;
    p.x = lane + dx * f;
    p.z = exit + dz * f - pace * duration * u * (1-u)**2;
    p.vx = dx * df;
    p.vz = dz * df - pace * (1-u) * (1-3*u);
    const yaw = Math.atan2(dx, dz - pace * (1-u));
    const turn = clamp((u - 0.84) / 0.16, 0, 1);
    const heading = Math.atan2(p.vx, p.vz);
    const angle = u === 1 ? yaw : heading;
    const delta = -sign * Math.PI / 2 - angle;
    const facing = angle + Math.atan2(Math.sin(delta), Math.cos(delta)) * turn;
    p.dirx = Math.sin(facing); p.dirz = Math.cos(facing);
  }
}

function updateWalkOn(dt) {
  const u=clamp((introT-.45)/6.7,0,1);
  const v=6*u*(1-u)/6.7;
  const path=u*u*(3-2*u);
  referee.x=PITCH_L/2-115*path*path;
  referee.z=PITCH_W+32-(PITCH_W/2-238)*path;
  referee.vx=-230*path*v; referee.vz=-(PITCH_W/2-238)*v;
  referee.dirx=Math.sin(.4*path); referee.dirz=-Math.cos(.4*path);
  advanceStride(referee,hyp(referee.vx,referee.vz),dt);
  for (const p of players) {
    walkOn(p, introT);
    advanceStride(p, hyp(p.vx, p.vz), dt);
  }
  if (introT > 1.42 && introT < 6.7 && introT > lastStepSound + 0.16) {
    MatchAudio.hit(64 + 48 * nrand(introT), false, true);
    lastStepSound = introT;
  }
  if (!introWhistled && introT >= INTRO_GO_AT) {
    introWhistled = true;
    MatchAudio.whistle();
  }
}

function stepIntro(dt) {
  introT += dt;
  updateWalkOn(dt);
  if (introT >= INTRO_END) beginPlay();
}

function skipIntro() {
  if (state !== "intro" || netMode === "guest" || paused) return;
  introT = INTRO_GO_AT;
  updateWalkOn(0);
  beginPlay();
  if (netMode === "host") maybeSendSnapshot(1);
}

function beginPlay() {
  kickoffReset(0);            // чистое вбрасывание в центр
  pickActiveFor(myTeam);
  active = activeOf[myTeam];
  state = "playing";
  document.body.classList.add("playing");
}

canvas.addEventListener("pointerdown", skipIntro);
document.getElementById("skipIntro").addEventListener("click", skipIntro);

/* =========================================================================
   Время суток и длительность матча
   ========================================================================= */
let lighting = 1;
const timeButtons = document.querySelectorAll("[data-time]");
function chooseLighting(i) {
  if (![0,1,2].includes(i)) return;
  lighting = i;
  for (const btn of timeButtons) btn.setAttribute("aria-pressed", String(+btn.dataset.time === i));
  Scene3D.setLighting(i);
}
for (const btn of timeButtons) btn.addEventListener("click", () => {
  chooseLighting(+btn.dataset.time);
  try { localStorage.setItem("lighting", lighting); } catch (_) {}
});
const matchLenInputs = Array.from(document.querySelectorAll(".matchmin"));

function setMatchMinutes(v, save) {
  const n = Number(v);
  matchMinutes = isFinite(n) ? clamp(Math.round(n * 2) / 2, MATCH_MIN_LO, MATCH_MIN_HI) : MATCH_MIN_DEF;
  MATCH_SECONDS = Math.round(matchMinutes * 60);
  matchLenInputs.forEach((i) => { i.value = String(matchMinutes); });
  if (save) { try { localStorage.setItem("matchMin", String(matchMinutes)); } catch (_) {} }
}

function loadMatchMinutes() {
  let v = MATCH_MIN_DEF;
  try { const raw = localStorage.getItem("matchMin"); if (raw != null) v = parseFloat(raw); } catch (_) {}
  setMatchMinutes(v, false);
}

matchLenInputs.forEach((inp) => {
  // Правим значение по ходу набора, но выравниваем по шагу только когда закончили,
  // иначе «15» не набрать: «1» тут же превратилось бы в минимум.
  inp.addEventListener("input", () => {
    const n = parseFloat(inp.value);
    if (isFinite(n) && n >= MATCH_MIN_LO && n <= MATCH_MIN_HI) {
      matchMinutes = n; MATCH_SECONDS = Math.round(n * 60);
    }
  });
  inp.addEventListener("change", () => { setMatchMinutes(inp.value, true); inp.blur(); });
  inp.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") inp.blur(); });
});
// Кнопки ± — на телефоне так быстрее, чем вызывать клавиатуру.
document.querySelectorAll(".mlen-step").forEach((b) =>
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    setMatchMinutes(matchMinutes + parseFloat(b.dataset.d), true);
  }));

loadMatchMinutes();

function showMenu() {
  MatchAudio.stop();
  state = "menu";
  if (el.howto) el.howto.hidden = true;
  el.menuUI.classList.add("show");
  el.overlay.classList.remove("show");
  if (el.netPanel) el.netPanel.hidden = true;
  document.body.classList.remove("playing");
  fitMenuStage();
}
function hideMenu() { if (el.menuUI) el.menuUI.classList.remove("show"); }

el.mPlay.addEventListener("click", startMatch);
if (el.mVersion) el.mVersion.textContent = "v" + APP_VERSION;

/* =========================================================================
   Потоки: меню / матч / итог
   ========================================================================= */
/* Перед каждым матчем показываем управление. Матч начинается только после
   того, как подсказку закрыли, — иначе она висела бы поверх заставки. */
function startMatch() {
  MatchAudio.unlock();
  if (!el.howto) { beginMatch(); return; }
  hideMenu();
  el.overlay.classList.remove("show");
  if (el.netPanel) el.netPanel.hidden = true;
  el.howto.hidden = false;
}

function closeHowto() {
  if (!el.howto || el.howto.hidden) return;
  el.howto.hidden = true;
  beginMatch();
}

if (el.howtoGo) el.howtoGo.addEventListener("click", closeHowto);
if (el.howto) el.howto.addEventListener("click", closeHowto);
// Любая клавиша закрывает подсказку — кроме модификаторов: их нажимают
// вслепую, и подсказка пропала бы раньше, чем её успели прочитать.
const HOWTO_IGNORE = ["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"];
window.addEventListener("keydown", (e) => {
  if (!el.howto || el.howto.hidden) return;
  if (HOWTO_IGNORE.includes(e.key)) return;
  e.preventDefault();
  closeHowto();
});

function beginMatch() {
  accumulator = 0;
  for (const team of stats) for (const key of Object.keys(team)) team[key]=0;
  for (const p of players) { p.yellow=0; p.off=false; }
  scoreYou = 0; scoreCpu = 0; timeLeft = MATCH_SECONDS; celebrate = 0; F = 0;
  goalAt = null; scorer = null; netHits = [];
  if (el.howto) el.howto.hidden = true;
  updateScoreHud();
  const mm = Math.floor(MATCH_SECONDS / 60), ss = MATCH_SECONDS % 60;
  el.clock.textContent = `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
  kickoffReset(0);
  ball.owner = null;
  active = null; activeOf[0] = activeOf[1] = null;
  remote.queue.length = 0; remote.vec = { x: 0, z: 0 }; remote.brace = remote.sprint = false;
  MatchAudio.unlock();
  MatchAudio.start();
  introT = 0; introWhistled = false; lastStepSound = 0;
  updateWalkOn(0);
  state = "intro";
  hideMenu();
  el.overlay.classList.remove("show");
  if (el.netPanel) el.netPanel.hidden = true;
  document.body.classList.remove("playing"); // геймпад скрыт во время заставки
  if (netMode === "host") Net.send({ t: "start", secs: MATCH_SECONDS, lighting });
}

function endMatch() {
  state = "over"; decision=null;
  if (netMode === "host") maybeSendSnapshot(1);
  document.body.classList.remove("playing");
  resetCharge();
  pad.brace = pad.sprint = false;
  showResult();
}

function showResult() {
  MatchAudio.whistle(true);
  MatchAudio.stop();
  const mine = myTeam === 0 ? scoreYou : scoreCpu;
  const theirs = myTeam === 0 ? scoreCpu : scoreYou;
  const title = stats[myTeam].red>=3 ? "Техническое поражение" : stats[1-myTeam].red>=3 ?
    "Техническая победа" : mine > theirs ? "Победа" : mine < theirs ? "Поражение" : "Ничья";
  const rows = [["shots", "Удары"], ["passes", "Передачи"], ["saves", "Сейвы"], ["fouls","Фолы"], ["yellow","Жёлтые"], ["red","Красные"]];
  el.overlayText.innerHTML = `
    <strong class="final-score">${mine} : ${theirs}</strong>
    <span class="result-title">${title}</span>
    ${rows.map(([key,label]) => `<span class="result-row"><b>${stats[myTeam][key]}</b>${label}<b>${stats[1-myTeam][key]}</b></span>`).join("")}`;
  el.startBtn.textContent = "В меню";
  el.overlay.classList.add("show");
}

el.startBtn.addEventListener("click", () => {
  if (netMode === "guest") { leaveNet(); return; }
  showMenu();
});

/* =========================================================================
   Лобби сетевой игры
   ========================================================================= */
function setMode(mode, team) {
  netMode = mode;
  myTeam = team;
  active = activeOf[myTeam];
  updateScoreHud();
  const label = document.getElementById("teamCpu");
  if (label) label.textContent = mode === "ai" ? "ИИ" : "СОПЕРНИК";
  applyFreezeOpp(freezeOpp, false);   // в сетевой игре режим недоступен
}

function netSay(text) { if (el.netStatus) el.netStatus.textContent = text; }

// Человеческие пояснения к кодам ошибок PeerJS.
function netErrorText(code) {
  if (/network|socket|server-error/i.test(code))
    return "Не удалось связаться с сервером PeerJS. Возможно, его блокирует ваша сеть — попробуйте мобильный интернет вместо Wi-Fi.";
  if (/peer-unavailable/i.test(code))
    return "Хост не найден. Проверьте код или пусть соперник подключится первым.";
  if (/browser-incompatible/i.test(code))
    return "Браузер не поддерживает WebRTC.";
  if (/ssl/i.test(code))
    return "Нужен HTTPS. Откройте игру по https-ссылке.";
  if (/не отвеча|брокер/i.test(code)) return code;
  return "Не удалось подключиться: " + code;
}

function openNetPanel() {
  if (!el.netPanel || !multiplayerAllowed()) return;
  const url = new URL(location.href);
  const fromUrl = (url.searchParams.get("room") || "").toUpperCase();
  el.netCodeInput.value = fromUrl || Net.makeCode();
  el.netPanel.hidden = false;
  el.netGo.hidden = false;
  el.netStart.hidden = true;
  el.netCopy.hidden = true;
  if (el.netLenRow) el.netLenRow.hidden = true;   // длительность выбирает только хост
  netSay("Оба игрока вводят один код и жмут «Подключиться»");
}

function connectNet() {
  MatchAudio.unlock();
  const code = (el.netCodeInput.value || "").trim().toUpperCase();
  if (code.length < 3) { netSay("Код слишком короткий"); return; }
  const transport = el.netLocal && el.netLocal.checked ? "local" : "peerjs";
  el.netGo.hidden = true;
  netSay("Соединение…");

  Net.on("status", netSay);
  Net.on("log", (text) => {
    if (!el.netLog) return;
    el.netLog.hidden = false;
    el.netLog.textContent = text;
    el.netLog.scrollTop = el.netLog.scrollHeight;
  });
  Net.on("message", onNetMessage);
  Net.on("open", () => {
    if (Net.role === "host") {
      netSay("Соперник подключился — можно начинать");
      el.netStart.hidden = false;
      if (el.netLenRow) el.netLenRow.hidden = false;
    } else {
      netSay("Подключено. Ждём, когда хост начнёт матч");
    }
  });
  Net.on("close", onNetClose);

  Net.connect(code, transport).then((role) => {
    setMode(role, role === "host" ? 0 : 1);
    el.netCopy.hidden = false;
    el.netCopy.dataset.link = location.origin + location.pathname + "?room=" + code;
    if (role === "host") netSay("Вы хост. Ожидание соперника…");
    else netSay("Вы гость. Подключение к хосту…");
  }).catch((err) => {
    netSay(netErrorText((err && err.message) || String(err)));
    el.netGo.hidden = false;
  });
}

function onNetClose() {
  if (netMode === "host") {
    // Соперник отключился — матч продолжается против ИИ.
    setMode("ai", 0);
    restartMsg = "Соперник отключился"; restartMsgT = 3;
  } else if (netMode === "guest") {
    leaveNet();
  }
}

function leaveNet() {
  Net.close();
  setMode("ai", 0);
  showMenu();
}

if (el.netBtn) el.netBtn.addEventListener("click", openNetPanel);
if (el.netGo) el.netGo.addEventListener("click", connectNet);
if (el.netStart) el.netStart.addEventListener("click", () => { el.netPanel.hidden = true; startMatch(); });
if (el.netCancel) el.netCancel.addEventListener("click", leaveNet);
if (el.netCopy) el.netCopy.addEventListener("click", () => {
  const link = el.netCopy.dataset.link || "";
  if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => netSay("Ссылка скопирована"), () => netSay(link));
  else netSay(link);
});

// На чужих площадках сетевой игры нет — прячем кнопку.
if (!multiplayerAllowed()) {
  if (el.netBtn) el.netBtn.hidden = true;
} else if (new URL(location.href).searchParams.get("room")) {
  // Пришли по ссылке с кодом — сразу открываем лобби.
  setTimeout(openNetPanel, 100);
}

if (!window.matchMedia("(display-mode: standalone)").matches) {
  el.installHint.hidden = false;
}

Scene3D.init(canvas, { strideLength, PITCH_L, PITCH_W, GOAL_HALF, MOUTH_LO, MOUTH_HI,
                       CORNER_R, BOARD_H, GOAL_H: GOAL_DEPTH_H });
try { chooseLighting(Number(localStorage.getItem("lighting") ?? 1)); } catch (_) {}
loadCamSettings();
loadPhys();
buildPhysUI();
resize();
// повторный расчёт после того, как layout устоялся
setTimeout(resize, 60);
requestAnimationFrame(frame);

// ---- Service worker ----
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
