"use strict";
/* =========================================================================
   Scene3D — 3D-рендер (Three.js) для футбольного матча.
   Симуляция живёт в game.js в мировых координатах (x — длина, z — ширина,
   h — высота мяча). Здесь строим сцену и каждый кадр синхронизируем меши.
   Мир -> сцена:  tx = (x - L/2)*S,  ty = h*S,  tz = (z - W/2)*S
   ========================================================================= */
window.Scene3D = (function () {
  const T = window.THREE;
  const S = 0.02; // мир -> три единицы

  const RUNOFF = 130;   // асфальт вокруг коробки, «2.8 м»
  let CORNER_R, BOARD_H, GOAL_H;   // скругление углов, высота борта, высота ворот

  // Настройки камеры (меняются из UI). angle — наклон к горизонту (0..90),
  // height — высота камеры в единицах сцены. Дистанция выводится из них.
  // Камера едет за мячом; высота задаёт, сколько площадки видно за раз.
  const camCfg = { angle: 30, height: 14 };
  // Смотрим почти на сам мяч, а не поверх голов — иначе он висит в нижней
  // трети кадра.
  const CAM_LOOK_Y = 0.3;      // высота точки, на которую смотрит камера в игре
  const CAM_LOOK_INTRO = 6.2;  // на заставке смотрим выше — видно калитку и сетку
  const CAM_AHEAD = 1.0;       // фокус чуть впереди мяча
  const CAM_MAX_DIST = 70;  // ограничение на очень пологих углах
  const BALL_R = 0.14;      // радиус мяча в единицах сцены (чисто визуальный)

  function setCamera(opts) {
    if (!opts) return;
    if (opts.angle != null) camCfg.angle = Math.max(0, Math.min(90, +opts.angle || 0));
    if (opts.height != null) camCfg.height = Math.max(3, Math.min(40, +opts.height || 0));
  }
  function getCamera() { return { angle: camCfg.angle, height: camCfg.height }; }

  let cfg, renderer, scene, camera;
  let L, W, halfL, halfW, MOUTH_LO, MOUTH_HI, GOAL_HALF;
  let groundHalfX, groundHalfZ; // половина размера газона в единицах сцены
  let ballMesh, ballGroup;
  let camLookY = CAM_LOOK_INTRO;   // сглаженная высота точки взгляда
  let lastGoalSeq = 0;             // какой по счёту гол уже отыгран сеткой
  const playerMeshes = []; // индекс = id игрока
  let sceneTime = 0;

  // Фейерверки
  let fwPoints, fwPos, fwCol, fwParts = [], fwTimer = 0, fwSeed = 1;
  const FW_MAX = 900;
  const FW_COLORS = [
    [1.0, 0.88, 0.30], [1.0, 0.42, 0.42], [0.35, 0.78, 0.98],
    [0.49, 0.99, 0.6], [1.0, 1.0, 1.0], [1.0, 0.56, 0.42],
  ];

  const COL = {
    skin: 0xe8b48c, boot: 0x15171c,
    team: [
      { shirt: 0x2f7bff, shorts: 0xffffff, socks: 0x2f7bff },
      { shirt: 0xe8443c, shorts: 0x20232b, socks: 0xe8443c },
    ],
    gk: [
      { shirt: 0x2fbf71, shorts: 0x186b3f, socks: 0x2fbf71 },
      { shirt: 0xffcf40, shorts: 0x8a6a00, socks: 0xffcf40 },
    ],
  };

  function nr(n) { const x = Math.sin(n) * 43758.5453; return x - Math.floor(x); }
  function mat(color, rough) {
    return new T.MeshStandardMaterial({ color: new T.Color(color).convertSRGBToLinear(), roughness: rough == null ? 0.85 : rough, metalness: 0.0 });
  }

  /* Контур коробки: скруглённый прямоугольник в мировых координатах, обход по
     часовой. Прямые участки разбиты на точки, иначе в них нельзя вырезать
     проёмы под ворота. Тот же контур используют и покрытие, и борта, и сетка. */
  function boxOutline(inset, cornerSteps, straightSteps) {
    const r = Math.max(1, CORNER_R - inset);
    const x0 = inset, x1 = L - inset, z0 = inset, z1 = W - inset;
    const pts = [];
    const line = (ax, az, bx, bz) => {
      for (let i = 0; i < straightSteps; i++) {
        const t = i / straightSteps;
        pts.push([ax + (bx - ax) * t, az + (bz - az) * t]);
      }
    };
    const arc = (cx, cz, a0, a1) => {
      for (let i = 0; i < cornerSteps; i++) {
        const a = a0 + (a1 - a0) * (i / cornerSteps);
        pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      }
    };
    line(x0 + r, z0, x1 - r, z0);
    arc(x1 - r, z0 + r, -Math.PI / 2, 0);
    line(x1, z0 + r, x1, z1 - r);
    arc(x1 - r, z1 - r, 0, Math.PI / 2);
    line(x1 - r, z1, x0 + r, z1);
    arc(x0 + r, z1 - r, Math.PI / 2, Math.PI);
    line(x0, z1 - r, x0, z0 + r);
    arc(x0 + r, z0 + r, Math.PI, Math.PI * 1.5);
    return pts;
  }

  // Точка приходится на проём ворот? Там борта нет.
  function inMouth(x, z) {
    return (x < CORNER_R * 0.1 || x > L - CORNER_R * 0.1) && Math.abs(z - W / 2) < GOAL_HALF;
  }

  // Несколько масштабов шума: пятна роста, следы стрижки и отдельные стебли.
  function turf(g, width, height, mx, my) {
    g.fillStyle = "#798282";
    g.fillRect(0, 0, width, height);
    g.save();
    g.beginPath();
    boxOutline(0, 16, 1).forEach(([x, z]) =>
      g.lineTo(mx + x / L * (width - 2 * mx), my + z / W * (height - 2 * my)));
    g.closePath();
    g.clip();
    const stripe = (width - 2 * mx) / 14;
    for (let i = 0; i < 14; i++) {
      const x = mx + stripe * i;
      const grad = g.createLinearGradient(x, 0, x + stripe, 0);
      grad.addColorStop(0, i % 2 ? "#417f42" : "#32713c");
      grad.addColorStop(1, i % 2 ? "#407c40" : "#36763c");
      g.fillStyle = grad;
      g.fillRect(x, my, stripe + 1, height - 2 * my);
    }
    const noise = document.createElement("canvas");
    for (const size of [32, 128, 512, 2048]) {
      noise.width = size; noise.height = size / 2;
      const ctx = noise.getContext("2d");
      const data = ctx.createImageData(size, size / 2);
      for (let i = 0; i < data.data.length; i += 4) {
        const v = Math.random() * 255;
        data.data.set([v, v, v * 0.8, 255], i);
      }
      ctx.putImageData(data, 0, 0);
      g.globalCompositeOperation = "overlay";
      g.globalAlpha = size === 2048 ? 0.25 : 0.077;
      g.drawImage(noise, 0, 0, width, height);
    }
    g.restore();
  }

  // Повторяемая мелкая фактура сохраняет детали при приближении камеры.
  function grassMaterial() {
    const c = document.createElement("canvas");
    c.width = c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = "#888";
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 52000; i++) {
      const x = Math.random() * 512, y = Math.random() * 512;
      g.strokeStyle = Math.random() < 0.5 ? "#17171799" : "#ffffff99";
      g.beginPath(); g.moveTo(x, y);
      g.lineTo(x + Math.random() * 6 - 3, y - 1 - Math.random() * 6);
      g.stroke();
    }
    const detail = new T.CanvasTexture(c);
    detail.wrapS = detail.wrapT = T.RepeatWrapping;
    detail.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    const material = new T.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.68 });
    material.onBeforeCompile = shader => {
      shader.uniforms.blades = { value: detail };
      shader.fragmentShader = "uniform sampler2D blades;\n" + shader.fragmentShader.replace(
        "#include <map_fragment>", `#include <map_fragment>
        float grain = texture2D(blades, vUv * vec2(20.,13.)).r - 0.5;
        diffuseColor.rgb *= 1.0 + grain * 0.96;`);
    };
    return material;
  }

  // ---- Текстура покрытия (вид сверху) ----
  function pitchTexture() {
    const TW = 2048, TH = 1024;
    // Марджины пропорциональны RUNOFF, чтобы разметка ложилась ровно на
    // границы коробки (0..L, 0..W), а за ними оставался асфальт двора.
    const Mx = TW * RUNOFF / (L + 2 * RUNOFF);
    const My = TH * RUNOFF / (W + 2 * RUNOFF);
    const c = document.createElement("canvas");
    c.width = TW; c.height = TH;
    const g = c.getContext("2d");
    const px = (wx) => Mx + (wx / L) * (TW - 2 * Mx);
    const py = (wz) => My + (wz / W) * (TH - 2 * My);
    const lx = (w) => (w / L) * (TW - 2 * Mx);
    const lz = (w) => (w / W) * (TH - 2 * My);
    // Мини-футбольная разметка, увеличенная в 1.59 раза вслед за площадкой
    // (46.86 ед на метр): линия 8 см, круг 4.8 м, штрафная — четверть круга
    // 9.6 м от стойки, точка пенальти 9.6 м, вторая отметка 15.9 м.
    const LINE_W = 5, CIRCLE_R = 224, AREA_R = 448, PEN_X = 448, PEN2_X = 746;
    const SPOT_R = 7;

    // Ломаная по мировым точкам — так круг на неквадратной текстуре
    // остаётся кругом в мире, а не превращается в эллипс.
    const stroke = (pts, close) => {
      g.beginPath();
      pts.forEach(([x, z], i) => (i ? g.lineTo(px(x), py(z)) : g.moveTo(px(x), py(z))));
      if (close) g.closePath();
      g.stroke();
    };
    const arcPts = (cx, cz, r, a0, a1, n) => {
      const out = [];
      for (let i = 0; i <= n; i++) {
        const a = a0 + (a1 - a0) * (i / n);
        out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      }
      return out;
    };
    const spot = (x, z, r) => {
      g.beginPath(); g.ellipse(px(x), py(z), lx(r), lz(r), 0, 0, Math.PI * 2); g.fill();
    };

    turf(g, TW, TH, Mx, My);
    g.strokeStyle = "rgba(255,255,255,0.9)";
    g.lineWidth = Math.max(2, lx(LINE_W));
    g.lineJoin = "round";
    // Контур коробки, средняя линия, центральный круг
    stroke(boxOutline(0, 10, 1), true);
    stroke([[L / 2, 0], [L / 2, W]]);
    stroke(arcPts(L / 2, W / 2, CIRCLE_R, 0, Math.PI * 2, 48));
    g.fillStyle = "#fff";
    spot(L / 2, W / 2, SPOT_R);

    // Штрафная мини-футбола: две четверти круга от стоек, соединённые прямой
    [0, 1].forEach((side) => {
      const gx = side === 0 ? 0 : L;
      const s = side === 0 ? 1 : -1;                 // куда «внутрь» коробки
      const lo = W / 2 - GOAL_HALF, hi = W / 2 + GOAL_HALF;
      const a = side === 0 ? 0 : Math.PI;            // направление внутрь по x
      stroke([
        ...arcPts(gx, lo, AREA_R, a - Math.PI / 2 * s, a, 16),
        ...arcPts(gx, hi, AREA_R, a, a + Math.PI / 2 * s, 16),
      ]);
      g.fillStyle = "#fff";
      spot(gx + s * PEN_X, W / 2, SPOT_R);
      spot(gx + s * PEN2_X, W / 2, SPOT_R);
    });

    const tex = new T.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
    tex.encoding = T.sRGBEncoding;
    return tex;
  }

  // Пять этажей, по два окна на панель. Текстура общая для всех секций.
  function facadeTexture() {
    const c = document.createElement("canvas");
    c.width = 2048; c.height = 640;
    const g = c.getContext("2d");
    function rect(color, x, y, w, h) {
      g.fillStyle = color; g.fillRect(x, y, w, h);
    }
    rect("#786f61", 0, 0, c.width, c.height);
    for (let floor = 0; floor < 5; floor++) {
      for (let col = 0; col < 16; col++) {
        const x = col * 128, y = floor * 128;
        const r = nr(col * 23 + floor * 89);
        rect(r > 0.6 ? "#d4cbb9" : "#cec6b6", x + 1, y + 1, 126, 126);
        rect("#eee4d4", x + 2, y + 2, 124, 2);
        const door = floor === 4 && col % 8 === 4;
        const h = door ? 99 : 66;
        rect("#655e54", x + 23, y + 24, 82, h + 6);
        rect("#f4efe4", x + 27, y + 29, 78, h);
        const pane = g.createLinearGradient(0, y + 32, 0, y + h + 24);
        pane.addColorStop(0, r < 0.28 ? "#89a5bb" : "#516574");
        pane.addColorStop(1, "#182635");
        rect(door ? "#234443" : pane, x + 30, y + 32, 72, h - 6);
        if (!door) {
          rect("#e7e1d776", x + 30, y + 32, 23 * r, 60);
          rect("#e7e1d776", x + 102 - 13 * r, y + 32, 13 * r, 60);
          rect("#eeeade", x + 56, y + 32, 3, 60);
          rect("#eeeade", x + 30, y + 49, 26, 3);
          rect("#52473955", x + 24, y + 97, 82, 6);
          rect("#fffaf1", x + 24, y + 94, 82, 3);
        }
      }
    }
    const tex = new T.CanvasTexture(c);
    tex.encoding = T.sRGBEncoding;
    return tex;
  }

  function makeYard() {
    const yard = new T.Group();
    const facade = new T.MeshStandardMaterial({ map: facadeTexture(), roughness: 0.82 });
    const blocks = [];
    function box(x, y, z, w, h, d, color, yaw = 0) {
      const obj = new T.Object3D();
      obj.position.set(x, y, z); obj.scale.set(w, h, d); obj.rotation.y = yaw;
      obj.updateMatrix();
      blocks.push([obj.matrix, new T.Color(color).convertSRGBToLinear()]);
    }
    function house(x, z, yaw) {
      const wall = new T.Mesh(new T.BoxGeometry(48, 14.5, 11), facade);
      wall.position.set(x, 7.25, z); wall.rotation.y = yaw;
      wall.receiveShadow = true;
      yard.add(wall);
      function part(dx, y, dz, w, h, d, color) {
        box(x + dx * Math.cos(yaw) + dz * Math.sin(yaw), y,
          z + dz * Math.cos(yaw) - dx * Math.sin(yaw), w, h, d, color, yaw);
      }
      part(0, 14.65, 0, 48.5, 0.32, 11.6, 0x605e59);
      part(0, 0.18, -5.52, 48, 0.36, 0.1, 0x605e59);
      for (const dx of [-13.5, 10.5]) {
        part(dx, 15.3, 1, 3, 1.2, 3, 0x928b7d);
        part(dx, 2.45, -6.3, 3.2, 0.2, 1.8, 0x536469);
        part(dx, 0.12, -6.3, 3.4, 0.24, 2, 0x99978f);
        part(dx + 1.8, 2, -5.56, 0.83, 0.5, 0.1, 0x165ca1);
        for (const side of [-1, 1]) {
          const bx = dx + side * 6;
          for (let f = 1; f < 5; f++) {
            const y = f * 2.9 + 0.33;
            part(bx, y, -6, 3.25, 0.16, 1.2, 0xbeb9ad);
            part(bx, y + 0.53, -6.54, 3.1, 0.95, 0.11,
              [0x798e90, 0xa97759, 0xe7d9bd, 0x7f989e][Math.floor(nr(bx + f) * 4)]);
            part(bx, y + 1.1, -6.54, 3.15, 0.07, 0.1, 0x313d44);
            for (const s of [-1, 1])
              part(bx + s * 1.51, y + 0.55, -6, 0.07, 1.1, 1, 0xd4cdc0);
          }
        }
      }
    }
    const z = groundHalfZ;
    for (const x of [-49, 0, 49]) house(x, z + 13, 0);
    for (const side of [-1, 1]) house(side * (groundHalfX + 13), 0, side * Math.PI / 2);

    // Палисадник, бордюры, скамьи и фонари.
    box(0, 0, z + 3, 108, 0.08, 4, 0x627d38);
    for (const dz of [1, 5]) box(0, 0.06, z + dz, 108, 0.15, 0.2, 0xbdb6a6);
    for (let x = -36; x <= 36; x += 12) {
      for (const dx of [-0.85, 0.85])
        box(x + dx, 0.44, z + 0.6, 0.09, 0.88, 0.36, 0x283336);
      for (let i = 0; i < 3; i++)
        box(x, 0.5 + i * 0.18, z + (i ? 0.42 : 0.15), 2.25, 0.14, i ? 0.08 : 0.55, 0xb76932);
      box(x + 3, 2.8, z, 0.12, 5.6, 0.12, 0x37484e);
      box(x + 3, 5.6, z - 0.5, 0.12, 0.1, 1.15, 0x37484e);
      box(x + 3, 5.54, z - 1, 0.42, 0.15, 0.85, 0xdddcd1);
    }
    for (let i = -9; i <= 9; i++) {
      const x = halfL * i / 10, h = fenceTopY(L / 2 + x / S);
      box(x, h / 2, halfW + 0.05, 0.09, h, 0.09, 0x263e48);
    }
    // Кроны из перекрывающихся групп листьев с просветами.
    const foliage = [];
    function tree(x, z, size) {
      box(x, 2 * size, z, 0.28, 4 * size, 0.28, 0x564738);
      for (let i = 0; i < 72; i++) {
        const a = i * 2.4, r = Math.sqrt(nr(i + x)) * 2.1;
        const dy = (nr(i + z) - 0.5) * 4;
        const radius = (0.55 + nr(i * 5) * 0.75) * size;
        const m = new T.Matrix4().makeRotationFromEuler(
          new T.Euler(-nr(i) * 1.4, nr(i * 3) * Math.PI, a));
        m.scale(new T.Vector3(radius * 2.8, radius * 2.8, 1));
        m.setPosition(x + Math.cos(a) * r * size, (5 + dy) * size,
          z + Math.sin(a) * r * size);
        foliage.push([m, new T.Color(0x1d461d).lerp(new T.Color(0x81a538),
          (dy + 2) / 6 + nr(i) * 0.3).convertSRGBToLinear()]);
      }
    }
    for (const x of [-39,-31,-19,-15,-6,7,18,22,32,40])
      tree(x, z + 3, 0.78 + nr(x) * 0.55);
    for (const s of [-1, 1])
      for (const dz of [-16,-8,6,14]) tree(s * (groundHalfX + 3), dz, 1.1);
    function batch(geometry, material, list) {
      const mesh = new T.InstancedMesh(geometry, material, list.length);
      list.forEach(([matrix, color], i) => {
        mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, color);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      yard.add(mesh);
      return mesh;
    }
    batch(new T.BoxGeometry(), mat(0xffffff, 0.62), blocks);
    const leaves = document.createElement("canvas");
    leaves.width = leaves.height = 128;
    const ctx = leaves.getContext("2d");
    for (let i = 0; i < 650; i++) {
      const a = i * 2.4, r = nr(i) * 59;
      const v = 125 + Math.floor(nr(i + 9) * 130);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.beginPath();
      ctx.ellipse(64 + r * Math.cos(a), 64 + r * Math.sin(a), 5, 2.5, a, 0, Math.PI * 2);
      ctx.fill();
    }
    const leafMat = new T.MeshLambertMaterial({
      map: new T.CanvasTexture(leaves), alphaTest: 0.38, side: T.DoubleSide
    });
    const trees = batch(new T.PlaneGeometry(), leafMat, foliage);
    // В r128 глубина для полупрозрачных крон требует явной альфа-маски.
    trees.customDepthMaterial = new T.MeshDepthMaterial({
      depthPacking: T.RGBADepthPacking, map: leafMat.map, alphaTest: leafMat.alphaTest
    });
    return yard;
  }

  function fenceTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    g.strokeStyle = "rgba(214,228,238,0.9)";
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(-4, -4); g.lineTo(68, 68); g.moveTo(68, -4); g.lineTo(-4, 68);
    g.stroke();
    const t = new T.CanvasTexture(c);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    return t;
  }

  /* Стенка по контуру коробки: борт или сетка. Строим одним мешем — полоса
     треугольников вдоль контура, поэтому десятки сегментов не превращаются
     в десятки вызовов отрисовки. Высоты — функции от мировой x, чтобы сетка
     за воротами была выше, чем по бокам. */
  function wallStrip(pts, yBottom, yTop, opts) {
    const skip = opts && opts.skipMouth;
    const tile = (opts && opts.tile) || 100;   // мировых единиц на клетку текстуры
    const pos = [], uv = [];
    let run = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u0 = run / tile, u1 = (run + seg) / tile;
      run += seg;
      if (skip && inMouth((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) continue;
      const ax = (a[0] - L / 2) * S, az = (a[1] - W / 2) * S;
      const bx = (b[0] - L / 2) * S, bz = (b[1] - W / 2) * S;
      const ay0 = yBottom(a[0]), by0 = yBottom(b[0]);
      const ay1 = yTop(a[0]), by1 = yTop(b[0]);
      const va = (ay1 - ay0) / S / tile, vb = (by1 - by0) / S / tile;
      pos.push(ax, ay0, az, bx, by0, bz, bx, by1, bz);
      uv.push(u0, 0, u1, 0, u1, vb);
      pos.push(ax, ay0, az, bx, by1, bz, ax, ay1, az);
      uv.push(u0, 0, u1, vb, u0, va);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    return geo;
  }

  // ---- Борта ----
  function makeBoards() {
    const grp = new T.Group();
    const pts = boxOutline(0, 14, 6);
    const hTop = BOARD_H * S, rail = hTop * 0.85;
    grp.add(new T.Mesh(wallStrip(pts, () => 0, () => rail, { skipMouth: true }),
      new T.MeshStandardMaterial({ color: 0x071c28, roughness: 0.8, side: T.DoubleSide })));
    grp.add(new T.Mesh(wallStrip(pts, () => rail, () => hTop, { skipMouth: true }),
      new T.MeshStandardMaterial({ color: 0x77919a, roughness: 0.6, side: T.DoubleSide })));
    return grp;
  }

  // ---- Сетка над бортами: по бокам «3 м», за воротами «5 м» ----
  function fenceTopY(wx) {
    const t = Math.min(1, Math.max(0, (Math.abs(wx - L / 2) / (L / 2) - 0.55) / 0.4));
    return (141 + t * t * (234 - 141)) * S;   // «3 м» по бокам, «5 м» за воротами
  }
  function makeFence() {
    const geo = wallStrip(boxOutline(0, 14, 6), () => BOARD_H * S, fenceTopY, { tile: 47, skipMouth: true });
    return new T.Mesh(geo, new T.MeshBasicMaterial({
      map: fenceTexture(), transparent: true, opacity: 0.5,
      side: T.DoubleSide, depthWrite: false,
    }));
  }

  function ballTexture() {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#1c1c1c";
    // несколько «пятиугольников»
    const spots = [[64, 40], [30, 80], [98, 80], [64, 112], [20, 30], [108, 34]];
    for (const [x, y] of spots) {
      g.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
        const r = 13;
        const xx = x + Math.cos(a) * r, yy = y + Math.sin(a) * r;
        if (i === 0) g.moveTo(xx, yy); else g.lineTo(xx, yy);
      }
      g.closePath(); g.fill();
    }
    const tex = new T.CanvasTexture(c);
    tex.encoding = T.sRGBEncoding;
    return tex;
  }

  // ---- Человечек из примитивов ----
  function cyl(r1, r2, h, color) {
    const m = new T.Mesh(new T.CylinderGeometry(r1, r2, h, 6), mat(color));
    return m;
  }
  function makeLimb(len, r, color) {
    // группа с осью вращения сверху; меш свисает вниз
    const grp = new T.Group();
    const m = cyl(r, r * 0.9, len, color);
    m.position.y = -len / 2;
    grp.add(m);
    return grp;
  }

  function makePlayer(team, isGK) {
    const kit = isGK ? COL.gk[team] : COL.team[team];
    const g = new T.Group();
    g.rotation.order = "YXZ";   // сперва разворот по Y, потом наклон по X
    const parts = {};

    const HIP = 0.72, THIGH = 0.36, SHIN = 0.34, TORSO = 0.52;
    const shoulderY = HIP + TORSO;

    // Контактная тень под ногами
    const shadow = new T.Mesh(new T.CircleGeometry(0.26, 14),
      new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.17 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.012;
    g.add(shadow);

    // Кольцо активного игрока
    const ring = new T.Mesh(new T.RingGeometry(0.30, 0.40, 20),
      new T.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.95, side: T.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; ring.visible = false;
    g.add(ring); parts.ring = ring;

    // Ноги (бедро = кожа, голень = гетры, бутса)
    function leg(sx) {
      const hip = new T.Group(); hip.position.set(sx, HIP, 0);
      const thigh = cyl(0.085, 0.08, THIGH, COL.skin); thigh.position.y = -THIGH / 2; hip.add(thigh);
      const knee = new T.Group(); knee.position.y = -THIGH;
      const shin = cyl(0.075, 0.06, SHIN, kit.socks); shin.position.y = -SHIN / 2; knee.add(shin);
      const boot = new T.Mesh(new T.BoxGeometry(0.13, 0.08, 0.26), mat(COL.boot, 0.6));
      boot.position.set(0, -SHIN - 0.02, 0.07); knee.add(boot);
      hip.add(knee);
      g.add(hip);
      return { hip, knee };
    }
    const L1 = leg(-0.12), R1 = leg(0.12);
    parts.legL = L1.hip; parts.kneeL = L1.knee;
    parts.legR = R1.hip; parts.kneeR = R1.knee;

    // Шорты
    const shorts = cyl(0.19, 0.225, 0.24, kit.shorts);
    shorts.scale.z = 0.72;
    shorts.position.y = HIP + 0.04; g.add(shorts);

    // Торс (футболка)
    const torso = cyl(0.245, 0.19, TORSO, kit.shirt);
    torso.scale.z = 0.65;
    torso.position.y = HIP + TORSO / 2 + 0.06; g.add(torso);
    // небольшие «плечи»
    const shoulders = new T.Mesh(new T.SphereGeometry(1, 12, 8), mat(kit.shirt));
    shoulders.scale.set(0.29, 0.105, 0.16);
    shoulders.position.y = shoulderY + 0.02; g.add(shoulders);

    // Руки
    function arm(sx) {
      const sh = new T.Group(); sh.position.set(sx, shoulderY + 0.02, 0);
      const up = cyl(0.078, 0.055, 0.3, kit.shirt); up.position.y = -0.15; sh.add(up);
      const elbow = new T.Group(); elbow.position.y = -0.3;
      const fore = cyl(0.05, 0.045, 0.28, COL.skin); fore.position.y = -0.14; elbow.add(fore);
      sh.add(elbow);
      g.add(sh);
      return sh;
    }
    parts.armL = arm(-0.245); parts.armR = arm(0.245);

    // Шея + голова
    const neck = cyl(0.05, 0.05, 0.08, COL.skin); neck.position.y = shoulderY + 0.12; g.add(neck);
    const head = new T.Mesh(new T.SphereGeometry(0.16, 12, 10), mat(COL.skin, 0.7));
    head.position.y = shoulderY + 0.3; g.add(head);
    // волосы
    const hair = new T.Mesh(new T.SphereGeometry(0.165, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      mat(0x2a1c12, 0.9));
    hair.position.y = shoulderY + 0.31; g.add(hair);

    parts.bodyBits = [shorts, torso, shoulders, neck, head, hair];
    g.userData.parts = parts;
    return g;
  }

  // ---- Ворота ----
  // Рама выражённая и целиком уходит за линию, наружу коробки: спереди только
  // стойки с перекладиной, всё остальное — сзади. Сетка натянута по раме,
  // задняя стенка деформируемая, чтобы колыхаться от удара.
  function netTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    g.strokeStyle = "rgba(255,255,255,0.95)";
    g.lineWidth = 9;                 // толстая верёвка, а не паутина
    for (let i = 0; i <= 2; i++) {
      const t = i * 32;
      g.beginPath(); g.moveTo(t, -2); g.lineTo(t, 66); g.stroke();
      g.beginPath(); g.moveTo(-2, t); g.lineTo(66, t); g.stroke();
    }
    const t = new T.CanvasTexture(c);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    return t;
  }

  const nets = [];   // задние стенки сеток: их вершины колышутся от удара

  function makeGoal(gx, faceIn) {
    const grp = new T.Group();
    const frameMat = new T.MeshStandardMaterial({ color: 0xf2f5f8, roughness: 0.45, metalness: 0.1 });
    const zLo = (MOUTH_LO - W / 2) * S, zHi = (MOUTH_HI - W / 2) * S;
    const mouth = zHi - zLo, midZ = (zLo + zHi) / 2;
    const H = GOAL_H * S;
    const R = 0.075;                 // рама заметно толще прежней
    const depth = -1.5 * faceIn;     // вся конструкция за линией, вне коробки
    const tx = (gx - L / 2) * S;
    const bx = tx + depth;           // задняя плоскость

    const tube = (len, axis, x, y, z, r) => {
      const m = new T.Mesh(new T.CylinderGeometry(r || R, r || R, len, 10), frameMat);
      if (axis === "z") m.rotation.x = Math.PI / 2;
      if (axis === "x") m.rotation.z = Math.PI / 2;
      m.position.set(x, y, z);
      grp.add(m);
      return m;
    };

    /* Рама строго прямоугольная: задние стойки той же высоты, что передние,
       поэтому все прогоны идут либо строго горизонтально, либо вертикально —
       наклонных элементов в раме нет. */
    [zLo, zHi].forEach((z) => {
      tube(H, "y", tx, H / 2, z);                        // передняя стойка
      tube(H, "y", bx, H / 2, z, R * 0.75);              // задняя стойка
      tube(Math.abs(depth), "x", (tx + bx) / 2, H, z, R * 0.65);      // верхний прогон
      tube(Math.abs(depth), "x", (tx + bx) / 2, R * 0.5, z, R * 0.6); // нижний прогон
    });
    tube(mouth + R * 2, "z", tx, H, midZ);               // передняя перекладина
    tube(mouth, "z", bx, H, midZ, R * 0.75);             // задняя перекладина

    const netMat = new T.MeshBasicMaterial({
      map: netTexture(), transparent: true, opacity: 0.8,
      side: T.DoubleSide, depthWrite: false,
    });
    netMat.map.repeat.set(mouth * 1.5, H * 1.5);         // крупная ячейка

    // Задняя стенка — деформируемая
    const back = new T.Mesh(new T.PlaneGeometry(mouth, H, 16, 11), netMat);
    back.position.set(bx, H / 2, midZ);
    back.rotation.y = depth > 0 ? -Math.PI / 2 : Math.PI / 2;
    grp.add(back);
    const pos = back.geometry.attributes.position;
    nets.push({
      mesh: back, base: Float32Array.from(pos.array),
      halfW: mouth / 2, height: H, t: 1e9, ix: 0, iy: 0, amp: 0, settled: true,
      side: gx === 0 ? 0 : 1,
    });

    // Боковины и крыша — теперь тоже строго прямоугольные
    const sideMat = netMat.clone(); sideMat.map = netMat.map; sideMat.opacity = 0.62;
    [zLo, zHi].forEach((z) => {
      const side = new T.Mesh(new T.PlaneGeometry(Math.abs(depth), H), sideMat);
      side.position.set((tx + bx) / 2, H / 2, z);
      grp.add(side);
    });
    const roof = new T.Mesh(new T.PlaneGeometry(mouth, Math.abs(depth)), sideMat);
    roof.position.set((tx + bx) / 2, H, midZ);
    roof.rotation.x = -Math.PI / 2;
    roof.rotation.z = Math.PI / 2;
    grp.add(roof);

    return grp;
  }

  /* Удар мяча в сетку: запоминаем точку попадания в локальных координатах
     задней стенки, дальше каждый кадр гоняем по ней затухающую волну. */
  function hitNet(side, worldZ, worldH, power) {
    const n = nets.find((x) => x.side === side);
    if (!n) return;
    n.ix = (worldZ - W / 2) * S * (side === 0 ? 1 : -1);
    n.iy = Math.min(n.height, Math.max(0, worldH * S)) - n.height / 2;
    n.t = 0;
    // Провал до полуметра на сильном ударе, лёгкая рябь на слабом.
    n.amp = 0.56 + 1.44 * Math.min(1, power == null ? 1 : power);
    n.settled = false;
  }

  function updateNets(dt) {
    for (const n of nets) {
      const pos = n.mesh.geometry.attributes.position;
      if (n.t > 3.2) {
        // Волна кончилась — возвращаем сетку ровно на место. Без этого она
        // так и оставалась провисшей: обновление просто переставало идти.
        if (!n.settled) { pos.array.set(n.base); pos.needsUpdate = true; n.settled = true; }
        continue;
      }
      n.t += dt;
      const decay = Math.exp(-n.t * 1.5);   // качается заметно дольше вспышки гола
      for (let i = 0; i < pos.count; i++) {
        const x = n.base[i * 3], y = n.base[i * 3 + 1];
        // края сетки пришиты к раме и не двигаются
        const edge = Math.min(1, (n.halfW - Math.abs(x)) / (n.halfW * 0.45))
                   * Math.min(1, (n.height / 2 - Math.abs(y)) / (n.height * 0.3));
        const d = Math.hypot(x - n.ix, y - n.iy);
        const wave = Math.sin(n.t * 9 - d * 4) * Math.exp(-d * 1.1);
        pos.array[i * 3 + 2] = n.base[i * 3 + 2] + n.amp * decay * wave * Math.max(0, edge);
      }
      pos.needsUpdate = true;
    }
  }

  // ---- Калитка в дальнем борту (через неё команды выходят на заставке) ----
  function makeTunnel() {
    const grp = new T.Group();
    const w = 1.5, h = BOARD_H * S * 1.2, z = (W / 2) * S;
    const frame = new T.Mesh(new T.BoxGeometry(w, h, 0.1), mat(0xd8dee6, 0.6));
    frame.position.set(0, h / 2, z + 0.05);
    grp.add(frame);
    const mouth = new T.Mesh(new T.PlaneGeometry(w * 0.8, h * 0.78),
      new T.MeshBasicMaterial({ color: 0x1b2028 }));
    mouth.position.set(0, h * 0.42, z + 0.11);
    grp.add(mouth);
    return grp;
  }

  // ---- Фейерверки ----
  function initFireworks() {
    const geo = new T.BufferGeometry();
    fwPos = new Float32Array(FW_MAX * 3);
    fwCol = new Float32Array(FW_MAX * 3);
    geo.setAttribute("position", new T.BufferAttribute(fwPos, 3));
    geo.setAttribute("color", new T.BufferAttribute(fwCol, 3));
    geo.setDrawRange(0, 0);
    const m = new T.PointsMaterial({
      size: 0.28, vertexColors: true, transparent: true, opacity: 1,
      depthWrite: false, blending: T.AdditiveBlending, sizeAttenuation: true,
    });
    fwPoints = new T.Points(geo, m);
    fwPoints.frustumCulled = false;
    scene.add(fwPoints);
  }
  function spawnBurst() {
    const cx = -22 + nr(fwSeed * 2.3 + 1) * 44;
    const cy = 8 + nr(fwSeed * 3.7 + 2) * 7;
    const cz = -10 + nr(fwSeed * 4.9 + 3) * 26;
    const col = FW_COLORS[Math.floor(nr(fwSeed * 5.1) * FW_COLORS.length) % FW_COLORS.length];
    const n = 24 + Math.floor(nr(fwSeed * 1.9) * 14);
    for (let i = 0; i < n && fwParts.length < FW_MAX; i++) {
      const a = nr(fwSeed * 7.7 + i) * Math.PI * 2;
      const b = nr(fwSeed * 9.3 + i) * Math.PI - Math.PI / 2;
      const sp = 1.4 + nr(fwSeed * 6.1 + i) * 2.2;
      fwParts.push({
        x: cx, y: cy, z: cz,
        vx: Math.cos(a) * Math.cos(b) * sp,
        vy: Math.sin(b) * sp + 0.6,
        vz: Math.sin(a) * Math.cos(b) * sp,
        life: 0.8 + nr(fwSeed * 2.2 + i) * 0.7, max: 1.5,
        r: col[0], g: col[1], b: col[2],
      });
    }
    fwSeed++;
  }
  function updateFireworks(dt, active) {
    fwTimer -= dt;
    if (active && fwTimer <= 0) { spawnBurst(); fwTimer = 0.28 + nr(fwSeed * 1.3) * 0.3; }
    let n = 0;
    for (let i = fwParts.length - 1; i >= 0; i--) {
      const p = fwParts[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vy -= 2.6 * dt; p.life -= dt;
      if (p.life <= 0) { fwParts.splice(i, 1); continue; }
    }
    for (let i = 0; i < fwParts.length; i++) {
      const p = fwParts[i], k = Math.max(0, p.life / p.max);
      fwPos[n * 3] = p.x; fwPos[n * 3 + 1] = p.y; fwPos[n * 3 + 2] = p.z;
      fwCol[n * 3] = p.r * k; fwCol[n * 3 + 1] = p.g * k; fwCol[n * 3 + 2] = p.b * k;
      n++;
    }
    fwPoints.geometry.setDrawRange(0, n);
    fwPoints.geometry.attributes.position.needsUpdate = true;
    fwPoints.geometry.attributes.color.needsUpdate = true;
    fwPoints.visible = n > 0;
  }

  // ---- Инициализация ----
  function init(canvasEl, config) {
    cfg = config;
    L = cfg.PITCH_L; W = cfg.PITCH_W; GOAL_HALF = cfg.GOAL_HALF;
    MOUTH_LO = cfg.MOUTH_LO; MOUTH_HI = cfg.MOUTH_HI;
    CORNER_R = cfg.CORNER_R; BOARD_H = cfg.BOARD_H; GOAL_H = cfg.GOAL_H;
    halfL = (L / 2) * S; halfW = (W / 2) * S;
    groundHalfX = (L / 2 + RUNOFF) * S;
    groundHalfZ = (W / 2 + RUNOFF) * S;

    renderer = new T.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: "high-performance" });
    // Ограничиваем pixel ratio: на телефонах с DPR 3 это в разы меньше пикселей => выше FPS.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputEncoding = T.sRGBEncoding;

    scene = new T.Scene();
    scene.background = new T.Color(0xc1def6);
    scene.fog = new T.Fog(0xc1def6, 30, 115);

    camera = new T.PerspectiveCamera(50, 1, 0.1, 300);

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    scene.add(new T.HemisphereLight(0xd0e5ff, 0x978773, 0.84));
    const sun = new T.DirectionalLight(0xffe5bf, 1.32);
    sun.position.set(45, 37, -22);
    sun.castShadow = true;
    const size = renderer.capabilities.isWebGL2 && !matchMedia("(pointer: coarse)").matches ? 2048 : 1024;
    sun.shadow.mapSize.set(size, size);
    Object.assign(sun.shadow.camera, { left: -44, right: 44, top: 44, bottom: -44, near: 1, far: 130 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = 0.025;
    sun.shadow.bias = -0.00015;
    scene.add(sun);

    // Тёмная база под всем + газон с разметкой (шире поля на RUNOFF с каждой стороны)
    const base = new T.Mesh(new T.PlaneGeometry(groundHalfX * 2 + 140, groundHalfZ * 2 + 140), mat(0x3a3d42, 1));
    base.rotation.x = -Math.PI / 2; base.position.y = -0.02; scene.add(base);

    const pitch = new T.Mesh(new T.PlaneGeometry(groundHalfX * 2, groundHalfZ * 2),
      grassMaterial());
    pitch.rotation.x = -Math.PI / 2;
    pitch.receiveShadow = base.receiveShadow = true;
    scene.add(pitch);

    scene.add(makeYard());
    scene.add(makeBoards());
    scene.add(makeFence());
    scene.add(makeTunnel());
    scene.add(makeGoal(0, 1));
    scene.add(makeGoal(L, -1));

    // Мяч
    ballGroup = new T.Group();
    const ballShadow = new T.Mesh(new T.CircleGeometry(0.112, 16),
      new T.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3 }));
    ballShadow.rotation.x = -Math.PI / 2; ballShadow.position.y = 0.012;
    ballGroup.add(ballShadow); ballGroup.userData.shadow = ballShadow;
    ballMesh = new T.Mesh(new T.SphereGeometry(BALL_R, 16, 12),
      new T.MeshStandardMaterial({ map: ballTexture(), roughness: 0.32 }));
    ballGroup.add(ballMesh);
    scene.add(ballGroup);

    scene.traverse(obj => {
      if (obj.isMesh && obj.material.isMeshStandardMaterial && obj !== base && obj !== pitch) {
        obj.castShadow = obj.receiveShadow = true;
      }
    });
    initFireworks();
    resize();
  }

  function buildPlayers(players) {
    for (const p of players) {
      const g = makePlayer(p.team, p.isGK);
      g.traverse(obj => {
        if (obj.isMesh && obj.material.isMeshStandardMaterial) obj.castShadow = true;
      });
      playerMeshes[p.id] = g;
      scene.add(g);
    }
  }

  function resize() {
    if (!renderer) return;
    const w = renderer.domElement.clientWidth || window.innerWidth;
    const h = renderer.domElement.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // ---- Обновление игрока ----
  function lerp(a, b, t) { return a + (b - a) * t; }
  function updatePlayer(g, p, active, playing, cheering) {
    const parts = g.userData.parts;
    const tx = (p.x - L / 2) * S, tz = (p.z - W / 2) * S;
    g.position.x = tx; g.position.z = tz;

    const spd = Math.hypot(p.vx, p.vz);
    const moving = spd > 12;
    // Ориентация по направлению
    const dl = Math.hypot(p.dirx, p.dirz) || 1;
    const yaw = Math.atan2(p.dirx / dl, p.dirz / dl);
    // плавный поворот
    let d = yaw - g.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    g.rotation.y += d * 0.25;

    // Бросок вратаря: тело валится вперёд по направлению прыжка и
    // отрывается от земли, руки вытянуты. Разворот уже смотрит туда же.
    const dive = p.dive;
    if (dive) {
      const air = Math.min(1, dive.t / 0.5);
      g.rotation.x = lerp(g.rotation.x, 1.35, 0.35);
      g.position.y = Math.sin(Math.min(1, dive.t / 0.55) * Math.PI) * 0.42;
      parts.armL.rotation.x = lerp(parts.armL.rotation.x, -2.3, 0.3);
      parts.armR.rotation.x = lerp(parts.armR.rotation.x, -2.3, 0.3);
      parts.armL.rotation.z = lerp(parts.armL.rotation.z, 0.18, 0.3);
      parts.armR.rotation.z = lerp(parts.armR.rotation.z, -0.18, 0.3);
      parts.legL.rotation.x = lerp(parts.legL.rotation.x, 0.25, 0.3);
      parts.legR.rotation.x = lerp(parts.legR.rotation.x, -0.1, 0.3);
      parts.kneeL.rotation.x = lerp(parts.kneeL.rotation.x, 0.15, 0.3);
      parts.kneeR.rotation.x = lerp(parts.kneeR.rotation.x, 0.15, 0.3);
      parts.ring.visible = false;
      return;
    }
    g.rotation.x = lerp(g.rotation.x, 0, 0.2);   // после броска встаём

    const ph = p.runPhase;
    if (cheering) {
      // Руки вверх: подняты и слегка покачиваются, ноги продолжают бежать
      const sway = Math.sin(sceneTime * 6 + p.id) * 0.18;
      parts.armL.rotation.x = lerp(parts.armL.rotation.x, -2.5 + sway, 0.2);
      parts.armR.rotation.x = lerp(parts.armR.rotation.x, -2.5 - sway, 0.2);
      parts.armL.rotation.z = lerp(parts.armL.rotation.z, 0.35, 0.2);
      parts.armR.rotation.z = lerp(parts.armR.rotation.z, -0.35, 0.2);
    } else {
      parts.armL.rotation.z = lerp(parts.armL.rotation.z, 0, 0.2);
      parts.armR.rotation.z = lerp(parts.armR.rotation.z, 0, 0.2);
    }
    if (moving) {
      const amp = Math.min(1.1, 0.5 + spd / 130);
      parts.legL.rotation.x = Math.sin(ph) * amp;
      parts.legR.rotation.x = Math.sin(ph + Math.PI) * amp;
      parts.kneeL.rotation.x = Math.max(0, -Math.sin(ph)) * 1.2;
      parts.kneeR.rotation.x = Math.max(0, -Math.sin(ph + Math.PI)) * 1.2;
      if (!cheering) {
        parts.armL.rotation.x = Math.sin(ph + Math.PI) * amp * 0.7;
        parts.armR.rotation.x = Math.sin(ph) * amp * 0.7;
      }
      g.position.y = Math.abs(Math.sin(ph)) * 0.05;
    } else {
      const s = Math.sin(sceneTime * 2 + p.id) * 0.05;
      parts.legL.rotation.x = lerp(parts.legL.rotation.x, 0, 0.2);
      parts.legR.rotation.x = lerp(parts.legR.rotation.x, 0, 0.2);
      parts.kneeL.rotation.x = lerp(parts.kneeL.rotation.x, 0.05, 0.2);
      parts.kneeR.rotation.x = lerp(parts.kneeR.rotation.x, 0.05, 0.2);
      if (!cheering) {
        parts.armL.rotation.x = lerp(parts.armL.rotation.x, s, 0.15);
        parts.armR.rotation.x = lerp(parts.armR.rotation.x, -s, 0.15);
      }
      g.position.y = lerp(g.position.y, 0, 0.2);
    }
    parts.ring.visible = playing && active === p;
  }

  // ---- Кадр ----
  function render(gs, dt) {
    if (!renderer) return;
    sceneTime += dt;
    if (!playerMeshes.length) buildPlayers(gs.players);

    for (const p of gs.players)
      updatePlayer(playerMeshes[p.id], p, gs.active, gs.state === "playing",
                   gs.celebrating && p.team === gs.celebrateTeam);

    // Мяч
    const b = gs.ball;
    const bx = (b.x - L / 2) * S, bz = (b.z - W / 2) * S, by = b.h * S;
    ballGroup.position.set(bx, 0, bz);
    ballMesh.position.y = by + BALL_R;
    ballGroup.userData.shadow.material.opacity = Math.max(0.05, 0.3 - b.h * 0.002);
    const sc = Math.max(0.4, 1 - b.h * 0.004);
    ballGroup.userData.shadow.scale.set(sc, sc, sc);
    // качение
    ballMesh.rotation.x += b.vz * dt * S * 5;
    ballMesh.rotation.z -= b.vx * dt * S * 5;

    // Салюты во время заставки
    updateFireworks(dt, (gs.state === "intro" && gs.introActive) || !!gs.celebrating);
    updateNets(dt);
    // Мяч ударил в заднюю сетку — качнуть её. Счётчик растёт на каждое
    // касание, поэтому отыгрываются и повторные удары внутри ворот.
    if (gs.netHitSeq && gs.netHitSeq !== lastGoalSeq) {
      lastGoalSeq = gs.netHitSeq;
      if (gs.netHitAt) hitNet(gs.netHitAt.side, gs.netHitAt.z, gs.netHitAt.h, gs.netHitAt.power);
    }

    // Камера: угол к горизонту и высота задаются настройками, дистанция
    // выводится из них (height / tan(angle)). Следит за мячом по X и Z.
    const ang = Math.max(3, Math.min(88, camCfg.angle)) * Math.PI / 180;
    const camY = Math.max(camCfg.height, CAM_LOOK_Y + 0.5);
    const horiz = Math.min((camY - CAM_LOOK_Y) / Math.tan(ang), CAM_MAX_DIST);

    const fx = (gs.camX - L / 2) * S;
    const fz = ((gs.camZ != null ? gs.camZ : W / 2) - W / 2) * S;
    const lookZ = fz + CAM_AHEAD;
    // Раньше камеру не пускали за газон, чтобы она не влезала в трибуны.
    // Трибун нет, а коробка маленькая: с этим ограничителем камера не могла
    // отъехать настолько, чтобы вся коробка попала в кадр.
    const cz = lookZ - horiz;

    // На заставке камера с того же места смотрит выше — в кадр попадают
    // тоннель, трибуны и салюты. К свистку взгляд плавно съезжает на мяч.
    const targetLook = gs.state === "intro" ? CAM_LOOK_INTRO : CAM_LOOK_Y;
    camLookY += (targetLook - camLookY) * Math.min(1, 2.5 * dt);

    camera.position.set(fx, camY, cz);
    camera.lookAt(fx, camLookY, lookZ);

    renderer.render(scene, camera);
  }

  return { init, resize, render, setCamera, getCamera };
})();
