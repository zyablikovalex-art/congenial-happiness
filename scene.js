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
  const camCfg = { angle: 31, height: 12 };
  // Смотрим почти на сам мяч, а не поверх голов — иначе он висит в нижней
  // трети кадра.
  const CAM_LOOK_Y = 0.3;      // высота точки, на которую смотрит камера в игре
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
  let cameraZoom = 1;
  let lastNetHit = 0;
  const playerMeshes = []; // индекс = id игрока
  let sceneTime = 0;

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
  function facadeTexture(lights = false) {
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
    if (lights) {
      rect("#000", 0, 0, c.width, c.height);
      for (let i = 0; i < 80; i++) {
        const x = i % 16 * 128 + 30, y = Math.floor(i / 16) * 128 + 32;
        if (nr(i * 3.9) < 0.57 || (i >= 64 && i % 8 === 4)) continue;
        const tint = nr(i) > 0.4 ? "#ffb459" : "#ffdd9b";
        rect(tint,x,y,26,60); rect(tint,x+29,y,43,60);
      }
    }
    const tex = new T.CanvasTexture(c);
    tex.encoding = T.sRGBEncoding;
    return tex;
  }

  let updateFans;
  function makeYard() {
    const yard = new T.Group();
    const facade = new T.MeshStandardMaterial({ map: facadeTexture(), roughness: 0.82 });
    windows = facade;
    facade.emissiveMap = facadeTexture(true);
    facade.emissive.setHex(0xffffff);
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
      if (x === 0) continue;
      for (const dx of [-0.85, 0.85])
        box(x + dx, 0.44, z + 0.6, 0.09, 0.88, 0.36, 0x283336);
      for (let i = 0; i < 3; i++)
        box(x, 0.5 + i * 0.18, z + (i ? 0.42 : 0.15), 2.25, 0.14, i ? 0.08 : 0.55, 0xb76932);
      box(x + 3, 2.8, z, 0.12, 5.6, 0.12, 0x37484e);
      box(x + 3, 5.6, z - 0.5, 0.12, 0.1, 1.15, 0x37484e);
      box(x + 3, 5.54, z - 1, 0.42, 0.15, 0.85, 0xdddcd1);
    }
    for (let i = -9; i <= 9; i++) {
      if (i === 0) continue;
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
    // Соседи у ограды. Один инстансный меш на всю группу, при голе
    // двигаются только руки зрителей.
    const fans = [], arms = [];
    const pose = new T.Object3D();
    function part(x, y, z, width, height, depth, color, angle = 0) {
      pose.position.set(x, y, z);
      pose.rotation.z = angle;
      pose.scale.set(width, height, depth);
      pose.updateMatrix();
      fans.push([pose.matrix.clone(), new T.Color(color).convertSRGBToLinear()]);
    }
    const coats = [0x953f34, 0x25354b, 0xe7d9bb, 0x47604d, 0x46668c, 0xb57b37];
    for (const [i, x] of [-24,-23.25,-18.3,-17.5,-16.8,-9,-8.2,-4.8,-4,4.2,5,9.3,10,16,16.9,17.7,23,24].entries()) {
      const z = halfW + 0.62 + nr(i + 33) * 0.66;
      const h = 0.84 + nr(i + 11) * 0.22;
      const coat = coats[i % coats.length], skin = i % 4 ? 0xdca37a : 0x9e6949;
      part(x, 1.17*h, z, 0.255, 0.46*h, 0.17, coat);
      part(x, 1.68*h, z, 0.123, 0.165, 0.134, skin);
      part(x, 1.76*h, z+0.026, 0.136, 0.116, 0.142, i%3 ? 0x31231f : 0x886341);
      for (const sign of [-1,1]) {
        part(x + sign*0.107, 0.47*h, z, 0.093, 0.52*h, 0.106, 0x263244);
        arms.push({ index: fans.length, sign, x: x + sign*0.21, y: 1.42*h, z, i });
        part(0,0,0,0.076,0.34,0.077,coat);
        part(0,0,0,0.066,0.083,0.065,skin);
      }
    }
    const spectators = batch(new T.SphereGeometry(1, 8, 6), mat(0xffffff, 0.9), fans);
    let reaction = -1;
    updateFans = (dt, goal) => {
      if (!goal && reaction === 0) return;
      reaction = goal ? Math.max(0, reaction) + dt : 0;
      for (const {index, sign, x, y, z, i} of arms) {
        const t = reaction - nr(i) * 0.43;
        const angle = sign * (0.13 + smooth(t / 0.45) * (1 - smooth((t - 1.9) / 0.72))
          * (2.49 + 0.26 * Math.sin(t * 11 + i)));
        for (let k = 0; k < 2; k++) {
          const r = k ? 0.64 : 0.3;
          pose.position.set(x + Math.sin(angle)*r, y - Math.cos(angle)*r, z - 0.06);
          pose.rotation.z = angle;
          pose.scale.setFromMatrixScale(fans[index+k][0]);
          pose.updateMatrix();
          spectators.setMatrixAt(index+k, pose.matrix);
        }
      }
      spectators.instanceMatrix.needsUpdate = true;
    };
    updateFans(0, false);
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
    // Дальняя прямая идёт от +x к -x. Вставляем границы проёма
    // в контур, не меняя разметку и столкновения после закрытия створок.
    const left = L / 2 - GATE_HALF / S, right = L / 2 + GATE_HALF / S;
    const split = [];
    pts.forEach((a, i) => {
      split.push(a);
      const b = pts[(i+1) % pts.length];
      if (a[1] === W && b[1] === W)
        for (const x of [right,left]) if (a[0] > x && b[0] < x) split.push([x,W]);
    });
    pts = split;
    const skip = opts && opts.skipMouth;
    const tile = (opts && opts.tile) || 100;   // мировых единиц на клетку текстуры
    const pos = [], uv = [];
    let run = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u0 = run / tile, u1 = (run + seg) / tile;
      run += seg;
      if (a[1] === W && b[1] === W && a[0] <= right && b[0] >= left) continue;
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

  // Цвет неба, рассеянный свет, основной источник и подсветка окон.
  const times = [
    { sky: 0x659ddc, horizon: 0xfff0d7, fill: 0xb9d7ff, ambient: 0.82, sun: 0xffecd4, lux: 1.24, angle: [38,48,-24], windows: 0 },
    { sky: 0x6868a4, horizon: 0xffb477, fill: 0x9bb7ff, ambient: 0.72, sun: 0xffba78, lux: 1.78, angle: [51,26,-15], windows: 0.55 },
    { sky: 0x06102a, horizon: 0x344c82, fill: 0x7d99eb, ambient: 0.34, sun: 0xbae1ff, lux: 0.66, angle: [-29,55,-24], windows: 1.25 }
  ];
  let sun, fill, sky, windows, showcase, focusMarker, aimDots;
  let timeIndex = -1, menuDrawn = false;
  const floods = [], lamps = [];

  function setupGuide() {
    focusMarker = new T.Mesh(new T.ConeGeometry(0.25, 0.37, 4),
      new T.MeshBasicMaterial({ color: 0xd3ff50, depthTest: false }));
    focusMarker.rotation.z = Math.PI;
    focusMarker.renderOrder = 8;
    aimDots = new T.InstancedMesh(new T.SphereGeometry(0.055, 8, 6),
      new T.MeshBasicMaterial({ color: 0xfaffbf, transparent: true, opacity: 0.9 }), 14);
    aimDots.frustumCulled = false;
    scene.add(focusMarker, aimDots);
  }

  function showGuide(gs) {
    focusMarker.visible = !!gs.active && gs.state === "playing" && !gs.celebrating;
    if (focusMarker.visible) {
      const p = gs.active;
      focusMarker.position.set((p.x - L / 2) * S, 2.29 + 0.06 * Math.sin(sceneTime * 5), (p.z - W / 2) * S);
    }
    const dir = gs.guide;
    aimDots.visible = !!dir;
    if (!dir) return;
    const m = new T.Matrix4();
    aimDots.count = 0;
    for (const {x, z, h} of dir.points) {
      if (x < 0 || x > L || z < 0 || z > W) break;
      m.makeTranslation((x - L/2)*S, h*S + 0.1, (z - W/2)*S);
      aimDots.setMatrixAt(aimDots.count++, m);
    }
    aimDots.instanceMatrix.needsUpdate = true;
  }

  function setupLighting() {
    sky = new T.Mesh(new T.SphereGeometry(160, 32, 16), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false,
      uniforms: { topColor: { value: new T.Color() }, horizon: { value: new T.Color() } },
      vertexShader: `varying vec3 ray;
        void main(){ray = position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 ray;
        uniform vec3 topColor, horizon;
        void main(){
          float t=smoothstep(.02,.62,normalize(ray).y);
          gl_FragColor=vec4(mix(horizon,topColor,t),1.);
        }`
    }));
    scene.add(sky);
    fill = new T.HemisphereLight(0xffffff, 0x92816c);
    scene.add(fill);
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d");
    const glow = ctx.createRadialGradient(64,64,0,64,64,64);
    glow.addColorStop(0,"#ffffff"); glow.addColorStop(0.13,"#fffdeac0");
    glow.addColorStop(0.32,"#b5dcff42"); glow.addColorStop(1,"#86c6ff00");
    ctx.fillStyle = glow; ctx.fillRect(0,0,128,128);
    const map = new T.CanvasTexture(c);
    for (const x of [-21, 21]) for (const z of [-17, 17]) {
      const flood = new T.PointLight(0xdceaff, 0, 38, 1.7);
      flood.position.set(x, 14, z);
      scene.add(flood); floods.push(flood);
    }
    for (let x = -33; x <= 39; x += 12) {
      const lamp = new T.Sprite(new T.SpriteMaterial({
        map, transparent: true, blending: T.AdditiveBlending, depthWrite: false
      }));
      lamp.scale.set(4, 3, 1);
      lamp.position.set(x, 5.48, groundHalfZ - 1.5);
      scene.add(lamp); lamps.push(lamp);
    }
  }

  function setLighting(index) {
    if (!times[index] || timeIndex === index) return;
    timeIndex = index; menuDrawn = false;
    const t = times[index];
    sky.material.uniforms.topColor.value.setHex(t.sky);
    sky.material.uniforms.horizon.value.setHex(t.horizon);
    scene.fog.color.setHex(t.horizon).convertSRGBToLinear();
    scene.fog.far = index === 2 ? 85 : 130;
    fill.color.setHex(t.fill); fill.intensity = t.ambient;
    sun.color.setHex(t.sun); sun.intensity = t.lux;
    sun.position.fromArray(t.angle);
    windows.emissiveIntensity = t.windows;
    for (const lamp of lamps) lamp.material.opacity = index === 2 ? 1 : index * 0.45;
    windows.color.setHex(index === 2 ? 0x354163 : 0xffffff);
    for (const flood of floods) {
      flood.visible = index === 2;
      flood.intensity = 2.35;
    }
  }

  // Крупный план для заставки. Один буфер на все травинки.
  function menuGrass() {
    const pos = [], colors = [], normals = [];
    for (let i = 1; i <= 23000; i++) {
      const x = nr(i * 5.7) * 2 - 1, z = nr(i * 3.6) * 1.3 - 0.65;
      const h = (0.01 + nr(i * 1.7) * 0.025) * Math.min(1, (0.65-z)*2.5);
      const shade = 0.42 + nr(i * 12.1) * 0.72;
      pos.push(x + 0.002,0,z, x - 0.002,0,z, x + 0.024 * (nr(i) - 0.4),h,z + 0.006);
      for (let j = 0; j < 3; j++) normals.push(nr(i)-0.5, 0.9, -0.3);
      colors.push(0.01,0.055,0.013, 0.02,0.08,0.011, 0.14*shade,0.35*shade,0.038);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
    const patch = new T.Mesh(geo, new T.MeshLambertMaterial({vertexColors:true}));
    patch.receiveShadow = true;
    patch.position.x = 2;
    return patch;
  }

  // Нормали граней усечённого икосаэдра. По двум ближайшим граням
  // строим стыки панелей на сфере без растянутых пятен у полюсов.
  function ballTexture() {
    const ico = new T.IcosahedronGeometry(1, 0);
    const pos = ico.attributes.position;
    const pent = [], hex = [];
    for (let i = 0; i < pos.count; i += 3) {
      const face = new T.Vector3();
      for (let j = 0; j < 3; j++) {
        const v = new T.Vector3().fromBufferAttribute(pos, i+j);
        if (!pent.some(p => p.equals(v))) pent.push(v);
        face.add(v);
      }
      hex.push(face.normalize());
    }
    ico.dispose();
    const normals = pent.map(v => v.multiplyScalar(0.975)).concat(hex);
    const c = document.createElement("canvas");
    c.width = 768; c.height = 384;
    const ctx = c.getContext("2d"), image = ctx.createImageData(c.width,c.height);
    for (let j = 0; j < c.height; j++) for (let i = 0; i < c.width; i++) {
      const a = i * Math.PI * 2 / c.width, b = j * Math.PI / c.height;
      const x = -Math.cos(a)*Math.sin(b), y = Math.cos(b), z = Math.sin(a)*Math.sin(b);
      let best = -2, second = -2, index = 0;
      for (let k = 0; k < normals.length; k++) {
        const v = normals[k], d = x*v.x + y*v.y + z*v.z;
        if (d > best) { second = best; best = d; index = k; }
        else if (d > second) second = d;
      }
      const gap = best-second;
      const color = gap < 0.004 ? [34,40,43] : index < 12 ? [21,29,44] :
        gap < 0.013 ? [160,175,180] : [249,249,241];
      const noise = Math.random() * 14;
      const offset = (j*c.width+i)*4;
      for (let k=0;k<3;k++) image.data[offset+k] = color[k]-noise;
      image.data[offset+3] = 255;
    }
    ctx.putImageData(image,0,0);
    const tex = new T.CanvasTexture(c);
    tex.encoding = T.sRGBEncoding;
    return tex;
  }

  // ---- Модель футболиста и форма ----
  function cyl(r1, r2, h, color) {
    const m = new T.Mesh(new T.CylinderGeometry(r1, r2, h, 10), mat(color));
    return m;
  }
  function jersey(kit, number) {
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#" + kit.shirt.toString(16).padStart(6, "0");
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = "#00000016";
    for (let x = 0; x < 512; x += 32) ctx.fillRect(x, 0, 16, 256);
    ctx.fillStyle = "#ffffffde";
    for (const x of [128, 384]) ctx.fillRect(x - 6, 0, 12, 256);
    ctx.fillRect(0, 240, 512, 5);
    ctx.fillRect(40, 56, 20, 24);
    ctx.textAlign = "center";
    ctx.font = "bold 136px sans-serif";
    ctx.fillText(number, 256, 175);
    ctx.font = "bold 27px sans-serif";
    ctx.fillText("МОСКВА", 256, 49);
    const map = new T.CanvasTexture(canvas);
    map.encoding = T.sRGBEncoding;
    const geo = new T.CylinderGeometry(1, 1, 0.52, 18, 5);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const row = Math.round((pos.getY(i) + 0.26) / 0.104);
      pos.setX(i, pos.getX(i) * [0.18, 0.17, 0.18, 0.21, 0.23, 0.19][row]);
      pos.setZ(i, pos.getZ(i) * [0.13, 0.115, 0.12, 0.14, 0.14, 0.11][row]);
    }
    geo.computeVertexNormals();
    return new T.Mesh(geo, new T.MeshStandardMaterial({ map, roughness: 0.76 }));
  }

  function makePlayer({ team, isGK, id }) {
    const skin = [0xcb8d65, 0xf2bd94, 0x94583c, 0xe9a777, 0x77412e][id % 5];
    const hairColor = [0x291e17, 0x503225, 0x1e1814, 0x93673d][id % 4];
    function oval(parent, color, x, y, z, w, h, d) {
      const mesh = new T.Mesh(new T.SphereGeometry(1, 12, 8), mat(color, 0.65));
      mesh.scale.set(w, h, d);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    }
    const kit = isGK ? COL.gk[team] : COL.team[team];
    const g = new T.Group();
    g.rotation.order = "YXZ";   // сперва разворот по Y, потом наклон по X
    const parts = {};

    const HIP = 0.83, THIGH = 0.395, SHIN = 0.375, TORSO = 0.52;
    const shoulderY = HIP + TORSO;

    // Контактная тень под ногами
    const shadow = new T.Mesh(new T.CircleGeometry(0.26, 14),
      new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.17 }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.012;
    g.add(shadow); parts.shadow = shadow;

    // Кольцо активного игрока
    const ring = new T.Mesh(new T.RingGeometry(0.38, 0.46, 32),
      new T.MeshBasicMaterial({ color: 0xd3ff50, transparent: true, opacity: 0.95, side: T.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; ring.visible = false;
    g.add(ring); parts.ring = ring;

    function leg(sx) {
      const hip = new T.Group(); hip.position.set(sx, HIP, 0);
      const thigh = cyl(0.096, 0.071, THIGH, skin);
      thigh.position.y = -THIGH / 2; hip.add(thigh);
      const shorts = cyl(0.106, 0.112, 0.22, kit.shorts);
      shorts.position.y = -0.07; hip.add(shorts);
      const knee = new T.Group(); knee.position.y = -THIGH;
      oval(knee, skin, 0, 0, 0, 0.071, 0.079, 0.073);
      const shin = cyl(0.075, 0.043, SHIN, kit.socks);
      shin.position.y = -SHIN / 2; knee.add(shin);
      const trim = cyl(0.077, 0.076, 0.024, 0xffffff);
      trim.position.y = -0.04; knee.add(trim);
      oval(knee, id % 3 ? COL.boot : 0xf49635, 0, -SHIN, 0.059, 0.067, 0.062, 0.14);
      hip.add(knee); g.add(hip);
      return { hip, knee };
    }
    const left = leg(-0.098), right = leg(0.098);
    parts.legL = left.hip; parts.kneeL = left.knee;
    parts.legR = right.hip; parts.kneeR = right.knee;
    oval(g, kit.shorts, 0, HIP + 0.03, 0, 0.2, 0.113, 0.139);
    const upperStart = g.children.length;
    const torso = jersey(kit, [1, 4, 6, 9, 10][id % 5]);
    torso.position.y = HIP + TORSO / 2 + 0.07; g.add(torso);
    oval(g, kit.shirt, 0, shoulderY, 0, 0.255, 0.095, 0.129);
    const neck = cyl(0.062, 0.075, 0.16, skin);
    neck.position.y = shoulderY + 0.13; g.add(neck);
    const collar = cyl(0.078, 0.096, 0.027, 0xffffff);
    collar.position.y = shoulderY + 0.096; g.add(collar);

    function arm(sx) {
      const sh = new T.Group(); sh.position.set(sx, shoulderY, 0);
      oval(sh, kit.shirt, 0, -0.055, 0, 0.082, 0.135, 0.095);
      const up = cyl(0.066, 0.05, 0.26, isGK ? kit.shirt : skin);
      up.position.y = -0.18; sh.add(up);
      const elbow = new T.Group(); elbow.position.y = -0.29;
      const fore = cyl(0.056, 0.036, 0.27, isGK ? kit.shirt : skin);
      fore.position.y = -0.13; elbow.add(fore);
      const palm = oval(elbow, isGK ? 0xf5f6ef : skin, 0, -0.31, 0,
        isGK ? 0.073 : 0.044, 0.095, isGK ? 0.068 : 0.042);
      sh.add(elbow); g.add(sh);
      sh.userData = { elbow, palm };
      return sh;
    }
    parts.armL = arm(-0.225); parts.armR = arm(0.225);
    const y = shoulderY + 0.28;
    oval(g, skin, 0, y, 0.026, 0.111, 0.148, 0.12);
    oval(g, skin, 0, y - 0.018, 0.14, 0.019, 0.028, 0.023);
    for (const sign of [-1, 1]) {
      oval(g, skin, sign * 0.107, y - 0.002, 0.018, 0.018, 0.034, 0.022);
      oval(g, hairColor, sign * 0.043, y + 0.008, 0.136, 0.013, 0.008, 0.009);
    }
    const hair = oval(g, hairColor, 0, y + 0.068, -0.001, 0.12, 0.094 + id % 3 * 0.016, 0.137);
    hair.rotation.x = -0.35;
    hair.rotation.z = id % 2 ? 0.15 : -0.08;
    parts.upper = new T.Group();
    parts.upper.position.y = HIP;
    for (const child of g.children.slice(upperStart)) {
      child.position.y -= HIP;
      parts.upper.add(child);
    }
    g.add(parts.upper);
    g.userData.parts = parts;
    return g;
  }

  // ---- Ворота ----
  // Рама выражённая и целиком уходит за линию, наружу коробки: спереди только
  // стойки с перекладиной, всё остальное — сзади. Сетка натянута по раме,
  // все четыре полотна реагируют на попадание мяча.
  function netTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    g.strokeStyle = "rgba(255,255,255,0.95)";
    g.lineWidth = 4;                 // толстая верёвка, а не паутина
    for (let i = 0; i <= 2; i++) {
      const t = i * 32;
      g.beginPath(); g.moveTo(t, -2); g.lineTo(t, 66); g.stroke();
      g.beginPath(); g.moveTo(-2, t); g.lineTo(66, t); g.stroke();
    }
    const t = new T.CanvasTexture(c);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    return t;
  }

  const nets = [];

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

    // Панели в мировых координатах. Края пришиты к трубам рамы.
    function panel(name, origin, u, v, normal) {
      const w = Math.hypot(...u), h = Math.hypot(...v);
      const cols = Math.ceil(w / 0.14), rows = Math.ceil(h / 0.14);
      const geo = new T.PlaneGeometry(w, h, cols, rows);
      const pos = geo.attributes.position;
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= cols; i++) {
          const k = j * (cols + 1) + i;
          for (let axis = 0; axis < 3; axis++)
            pos.array[k * 3 + axis] = origin[axis] + u[axis] * i / cols + v[axis] * j / rows;
          geo.attributes.uv.setXY(k, i / cols * w / 0.44, j / rows * h / 0.44);
        }
      }
      const mesh = new T.Mesh(geo, netMat);
      mesh.frustumCulled = false;
      grp.add(mesh);
      nets.push({ side: gx === 0 ? 0 : 1, name, pos, normal, cols, rows,
        base: pos.array.slice(), offset: new Float32Array(pos.count),
        velocity: new Float32Array(pos.count), remaining: 0 });
    }
    const across = [0, 0, mouth], up = [0, H, 0], deep = [depth, 0, 0];
    panel("back", [bx, 0, zLo], across, up, [-faceIn, 0, 0]);
    panel("low", [tx, 0, zLo], deep, up, [0, 0, -1]);
    panel("high", [tx, 0, zHi], deep, up, [0, 0, 1]);
    panel("roof", [tx, H, zLo], deep, across, [0, 1, 0]);
    return grp;
  }

  function hitNet(hit) {
    const n = nets.find(item => item.side === hit.side && item.name === hit.panel);
    if (!n) return;
    const point = [(hit.x - L / 2) * S, hit.h * S + BALL_R, (hit.z - W / 2) * S];
    for (let j = 1; j < n.rows; j++) {
      for (let i = 1; i < n.cols; i++) {
        const k = j * (n.cols + 1) + i;
        let d2 = 0;
        for (let a = 0; a < 3; a++) d2 += (n.base[k * 3 + a] - point[a]) ** 2;
        n.velocity[k] += (3 + 15 * hit.power) * Math.exp(-d2 / 0.24);
      }
    }
    n.remaining = 3;
  }

  // Дискретное волновое уравнение. Скорость узла зависит от натяжения
  // четырёх соседних нитей. Мелкий шаг сохраняет устойчивость при низком FPS.
  function updateNets(dt) {
    for (const n of nets) {
      if (n.remaining <= 0 || !dt) continue;
      const { offset: u, velocity: v, cols, rows, pos, base, normal } = n;
      const stride = cols + 1;
      const steps = Math.ceil(dt * 120), h = dt / steps;
      for (let s = 0; s < steps; s++) {
        for (let j = 1; j < rows; j++) {
          for (let i = 1; i < cols; i++) {
            const k = j * stride + i;
            const lap = u[k-1] + u[k+1] + u[k-stride] + u[k+stride] - 4 * u[k];
            v[k] += h * (1800 * lap - 4.2 * v[k] - 24 * u[k]);
          }
        }
        for (let k = 0; k < pos.count; k++) u[k] += h * v[k];
      }
      n.remaining -= dt;
      if (n.remaining <= 0) { u.fill(0); v.fill(0); }
      for (let k = 0; k < pos.count; k++)
        for (let a = 0; a < 3; a++) pos.array[k*3+a] = base[k*3+a] + normal[a] * u[k];
      pos.needsUpdate = true;
    }
  }

  // Проём общей шириной 2,7 м, две створки открываются внутрь поля.
  const gateLeaves = [];
  const GATE_HALF = 1.35;
  function makeGate() {
    const group = new T.Group();
    group.position.z = halfW;
    const frame = mat(0x415b63, 0.41);
    const panel = mat(0x224755, 0.65);
    const wires = new T.MeshBasicMaterial({ map: fenceTexture(), transparent: true,
      opacity: 0.48, side: T.DoubleSide, depthWrite: false });
    wires.map.repeat.set(GATE_HALF, 1.8);
    const bar = (parent, x, y, w, h, material) => {
      const obj = new T.Mesh(new T.BoxGeometry(w, h, 0.075), material);
      obj.position.set(x, y, 0);
      parent.add(obj);
    };
    for (const sign of [-1, 1]) {
      bar(group, sign * GATE_HALF, 1.42, 0.105, 2.84, frame);
      const leaf = new T.Group();
      leaf.position.x = sign * GATE_HALF;
      group.add(leaf);
      gateLeaves.push({ leaf, sign });
      const center = -sign * GATE_HALF / 2;
      bar(leaf, center, 0.55, GATE_HALF - 0.04, 1.07, panel);
      bar(leaf, center, 1.09, GATE_HALF, 0.08, frame);
      bar(leaf, center, 2.78, GATE_HALF, 0.08, frame);
      bar(leaf, center * 1.94, 1.4, 0.07, 2.8, frame);
      const mesh = new T.Mesh(new T.PlaneGeometry(GATE_HALF - 0.1, 1.64), wires);
      mesh.position.set(center, 1.94, 0);
      leaf.add(mesh);
    }
    return group;
  }

  function smooth(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }

  // Двор с высоты, встречный проезд у калитки, развод команд и подъём
  // от мяча точно к выбранным пользователем высоте и углу камеры.
  function introCamera(t, camY, horiz) {
    if (t < 1.65) {
      const k = t / 1.65;
      camera.position.set(13 - 5*k, 11 - 3*k, -7 + 4*k);
      camera.lookAt(0, 3.8, 12);
    } else if (t < 4.65) {
      const k = (t - 1.65) / 3;
      camera.position.set(-1.35 + k*2.7, 1.08 + k*1.22, halfW - 4.6 - k*8.6);
      camera.lookAt(0, 0.94, halfW - k*4.8);
    } else if (t < 8.15) {
      const k = (t - 4.65) / 3.5;
      camera.position.set(11 - 10*k, 6 + k*7, -6 - 10*k);
      camera.lookAt(0, 0.64, 10 - 9*k);
    } else {
      const k = smooth((t - 8.45) / 2.15);
      camera.position.set(1.45 * (1-k), lerp(0.54, camY, k), lerp(-2.95, CAM_AHEAD-horiz, k));
      camera.lookAt(0, lerp(0.63, CAM_LOOK_Y, k), CAM_AHEAD * k);
    }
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
    setupLighting();
    setupGuide();
    sun = new T.DirectionalLight(0xffe5bf, 1.32);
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
    showcase = menuGrass();
    scene.add(showcase);
    setLighting(1);
    scene.add(makeBoards());
    scene.add(makeFence());
    scene.add(makeGate());
    scene.add(makeGoal(0, 1));
    scene.add(makeGoal(L, -1));

    // Мяч
    ballGroup = new T.Group();
    const ballShadow = new T.Mesh(new T.CircleGeometry(0.112, 16),
      new T.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3 }));
    ballShadow.rotation.x = -Math.PI / 2; ballShadow.position.y = 0.012;
    ballGroup.add(ballShadow); ballGroup.userData.shadow = ballShadow;
    ballMesh = new T.Mesh(new T.SphereGeometry(BALL_R, 48, 32),
      new T.MeshStandardMaterial({ map: ballTexture(), roughness: 0.32 }));
    ballGroup.add(ballMesh);
    scene.add(ballGroup);

    scene.traverse(obj => {
      if (obj.isMesh && obj.material.isMeshStandardMaterial && obj !== base && obj !== pitch) {
        obj.castShadow = obj.receiveShadow = true;
      }
    });
    resize();
  }

  function buildPlayers(players) {
    for (const p of players) {
      const g = makePlayer(p);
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
    menuDrawn = false;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // ---- Обновление игрока ----
  function lerp(a, b, t) { return a + (b - a) * t; }
  function updatePlayer(g, p, active, playing, cheering, dt, charge, intro) {
    const parts = g.userData.parts;
    const tx = (p.x - L / 2) * S, tz = (p.z - W / 2) * S;
    g.position.x = tx; g.position.z = tz;

    const spd = Math.hypot(p.vx, p.vz);
    const blend = 1 - Math.exp(-18 * dt);
    parts.pace = lerp(parts.pace || 0, Math.min(1, spd / 375), blend);
    const pace = parts.pace;
    const moving = pace > 0.02;
    // Ориентация по направлению
    const dl = Math.hypot(p.dirx, p.dirz) || 1;
    const yaw = Math.atan2(p.dirx / dl, p.dirz / dl);
    // плавный поворот
    let d = yaw - g.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    g.rotation.y += d * (intro || !parts.oriented ? 1 : blend);
    parts.oriented = true;
    const lean = p.hands || p.dive ? 0 : pace;
    parts.upper.rotation.x = lean * 0.20;
    parts.upper.rotation.y = Math.sin(p.runPhase) * lean * 0.20;
    parts.upper.rotation.z = intro ? 0 : Math.max(-0.2, Math.min(0.2, -d * lean * 0.28));

    // Бросок вратаря: тело валится вперёд по направлению прыжка и
    // отрывается от земли, руки вытянуты. Разворот уже смотрит туда же.
    const dive = p.dive;
    parts.shadow.visible = !dive;
    const bend = p.hands ? -1.35 : dive ? -0.12 : -0.28 - 0.86 * Math.sqrt(pace);
    for (const arm of [parts.armL, parts.armR]) arm.userData.elbow.rotation.x = bend;
    if (p.hands || dive) g.rotation.y = yaw;
    if (dive) {
      const flight = Math.min(1, dive.t / 0.5);
      const stretch = Math.min(1, flight * 4) * Math.max(0, 1 - (dive.t - 0.58) / 0.47);
      g.rotation.x = 1.52 * stretch;
      g.position.y = stretch * 0.22 + Math.sin(flight * Math.PI) * (dive.high > 80 ? 0.96 : 0.27);
      parts.armL.rotation.x = parts.armR.rotation.x = p.hands ? -0.61 : -2.95 * stretch;
      parts.armL.rotation.z = 0.16; parts.armR.rotation.z = -0.16;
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
      const amp = Math.sqrt(pace) * 0.86;
      const swing = Math.sin(ph) * amp;
      parts.legL.rotation.x = swing - pace * 0.29;
      parts.legR.rotation.x = -swing - pace * 0.29;
      // После отталкивания пятка поднимается, затем нога распрямляется.
      const flex = Math.sin(ph - 0.83);
      parts.kneeL.rotation.x = 0.08 + Math.max(0, flex) * amp * 1.52;
      parts.kneeR.rotation.x = 0.08 + Math.max(0, -flex) * amp * 1.52;
      if (!cheering) {
        parts.armL.rotation.x = Math.sin(ph + Math.PI) * amp * 0.7;
        parts.armR.rotation.x = Math.sin(ph) * amp * 0.7;
      }
      g.position.y = Math.sin(ph) ** 2 * 0.063 * pace;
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
    if (p.hands) {
      const scoop = Math.max(0, 1 - p.holdT / 0.28) * Math.max(0, 1 - p.catchHeight / 48);
      parts.legL.rotation.x = parts.legR.rotation.x = -0.88 * scoop;
      parts.kneeL.rotation.x = parts.kneeR.rotation.x = 1.76 * scoop;
      g.position.y = -0.27 * scoop;
      parts.armL.rotation.x = parts.armR.rotation.x = -0.52 + 0.41 * scoop;
      parts.armL.userData.elbow.rotation.x = parts.armR.userData.elbow.rotation.x = -1.35 + 0.98 * scoop;
      parts.armL.rotation.z = 0.16; parts.armR.rotation.z = -0.16;
    } else if (p.parryT > 0) {
      parts.armL.rotation.x = parts.armR.rotation.x = -1.62;
      parts.armL.rotation.z = -0.35; parts.armR.rotation.z = 0.35;
    } else if (p.kickT > 0) {
      const u = 1 - p.kickT / 0.32;
      const swing = Math.sin(Math.PI * Math.min(1, u + 0.13));
      const weight = 1 - smooth((u - 0.5) * 2);
      parts.legR.rotation.x = lerp(parts.legR.rotation.x, -1.2 * swing, weight);
      parts.kneeR.rotation.x *= 1 - weight;
      parts.armL.rotation.z = 0.83 * swing;
      parts.upper.rotation.y -= 0.25 * swing;
    } else if (p === active && charge != null) {
      const wind = 0.24 + 0.76 * Math.min(1, charge * 2);
      parts.legR.rotation.x = lerp(parts.legR.rotation.x, 0.5, wind);
      parts.kneeR.rotation.x = lerp(parts.kneeR.rotation.x, 1.05, wind);
      parts.armL.rotation.z = 0.65 * wind;
      parts.upper.rotation.y += 0.28 * wind;
    }
    parts.ring.visible = playing && active === p;
  }

  // ---- Кадр ----
  function render(gs, dt) {
    if (!renderer) return;
    if (gs.state === "menu" && menuDrawn) return;
    sceneTime += dt;
    if (!playerMeshes.length) buildPlayers(gs.players);

    const intro = gs.state === "intro";
    const open = intro ? smooth((gs.introT - 0.22) / 0.96) * (1 - smooth((gs.introT - 4.42) / 1.05)) : 0;
    for (const {leaf, sign} of gateLeaves) leaf.rotation.y = -sign * 1.67 * open;
    showGuide(gs);
    showcase.visible = gs.state === "menu";
    for (const mesh of playerMeshes) mesh.visible = !showcase.visible;
    if (showcase.visible) {
      ballGroup.position.set(1.81,0,0);
      ballMesh.position.y = BALL_R;
      ballMesh.rotation.set(0.28, 0.35, 0.14);
      ballGroup.userData.shadow.scale.setScalar(0.92);
      ballGroup.userData.shadow.material.opacity = 0.58;
      camera.position.set(2, 0.21, -0.56);
      camera.lookAt(2, 0.16, 0);
      renderer.render(scene,camera);
      menuDrawn = true;
      return;
    }
    menuDrawn = false;
    for (const p of gs.players)
      updatePlayer(playerMeshes[p.id], p, gs.active, gs.state === "playing",
                   gs.celebrating && p.team === gs.celebrateTeam, dt, gs.guide?.charge, intro);

    // Мяч
    const b = gs.ball;
    const bx = (b.x - L / 2) * S, bz = (b.z - W / 2) * S, by = b.h * S;
    ballGroup.position.set(bx, 0, bz);
    ballMesh.position.y = by + BALL_R;
    if (b.owner?.hands) {
      // Привязываем мяч к середине между ладонями, включая падение и подъём.
      const { armL, armR } = playerMeshes[b.owner.id].userData.parts;
      const center = armL.userData.palm.getWorldPosition(new T.Vector3())
        .lerp(armR.userData.palm.getWorldPosition(new T.Vector3()), 0.5);
      ballGroup.position.set(center.x, 0, center.z);
      ballMesh.position.y = Math.max(BALL_R, center.y);
    }
    ballGroup.userData.shadow.material.opacity = Math.max(0.05, 0.3 - b.h * 0.002);
    const sc = Math.max(0.4, 1 - b.h * 0.004);
    ballGroup.userData.shadow.scale.set(sc, sc, sc);
    // качение
    ballMesh.rotation.x += b.vz * dt * S * 5;
    ballMesh.rotation.z -= b.vx * dt * S * 5;

    updateFans(dt, gs.celebrating);
    updateNets(dt);
    for (const hit of gs.netHits) {
      if (hit.seq > lastNetHit) { hitNet(hit); lastNetHit = hit.seq; }
    }

    // Камера: угол к горизонту и высота задаются настройками, дистанция
    // выводится из них (height / tan(angle)). Следит за мячом по X и Z.
    const ang = Math.max(3, Math.min(88, camCfg.angle)) * Math.PI / 180;
    const camY = Math.max(camCfg.height, CAM_LOOK_Y + 0.5);
    // В финале атаки показываем крупнее вратаря и натяжение сетки.
    const horiz = Math.min((camY - CAM_LOOK_Y) / Math.tan(ang), CAM_MAX_DIST);

    const fx = (gs.camX - L / 2) * S;
    const fz = ((gs.camZ != null ? gs.camZ : W / 2) - W / 2) * S;
    const lookZ = fz + CAM_AHEAD;
    // Раньше камеру не пускали за газон, чтобы она не влезала в трибуны.
    // Трибун нет, а коробка маленькая: с этим ограничителем камера не могла
    // отъехать настолько, чтобы вся коробка попала в кадр.
    const cz = lookZ - horiz;

    if (intro) {
      cameraZoom = 1;
      introCamera(gs.introT, camY, horiz);
      renderer.render(scene, camera);
      return;
    }
    cameraZoom += ((gs.celebrating ? 0.73 : 1) - cameraZoom) * (1 - Math.exp(-6 * dt));
    const zoom = cameraZoom;
    camera.position.set(fx, camY * zoom, lookZ + (cz - lookZ) * zoom);
    camera.lookAt(fx, CAM_LOOK_Y, lookZ);

    renderer.render(scene, camera);
  }

  return { init, resize, render, setCamera, getCamera, setLighting };
})();
