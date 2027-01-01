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

  // Несколько масштабов шума: пятна роста, следы стрижки и отдельные стебли.
  function turf(g, width, height, mx, my) {
    g.fillStyle = "#798282";
    g.fillRect(0, 0, width, height);
    g.save();
    g.beginPath();
    boxOutline(0, 16, 1).forEach(([x, z]) =>
      g.lineTo(mx + x / L * (width - 2 * mx), my + z / W * (height - 2 * my)));
    g.closePath();
    const apron=(width-2*mx)*82/L, mouth=(height-2*my)*(GOAL_HALF+6)/W;
    for (const x of [mx-apron,width-mx])
      g.rect(x,height/2-mouth,apron,2*mouth);
    g.clip();
    g.fillStyle="#34653a"; g.fillRect(0,0,width,height);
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

  // Одна и та же раскладка проёмов в цветовой карте и вечерней маске.
  // На лицевой стороне дома локальная ось X направлена против U текстуры.
  function facadeTexture(lights,brick) {
    return surface(2048,640,(g,w,h)=>{
      let seed=brick ? 940 : 22;
      const rand=()=>nr(++seed);
      function rect(color,x,y,width,height) {
        g.fillStyle=color; g.fillRect(x,y,width,height);
      }
      rect(lights ? "#000" : "#877e70",0,0,w,h);
      if (!lights && brick) {
        for(let row=0;row<160;row++) for(let i=-1;i<188;i++) {
          const value=166+rand()*40;
          rect('rgb('+value+','+(value-16)+','+(value-46)+')',i*11+row%2*5.5,row*4,10.4,3.55);
        }
      }
      for(let f=0;f<5;f++) for(let col=0;col<16;col++) {
        const x=128*col, y=128*f, i=f*16+col;
        const id=i+(brick ? 141 : 0);
        const stair=col%8===4, door=stair && f===4;
        const wide=!stair && col%4===0;
        const k=nr(id*12.98), old=nr(id*13.4)<.24;
        const width=stair ? 56 : wide ? 94 : 73;
        const left=x+64-width/2, top=y+(stair ? 21 : 29);
        const height=door ? 94 : stair ? 82 : 64;
        if(!lights) {
          if(!brick) {
            const panel=g.createLinearGradient(0,y,0,y+128);
            const base=stair ? "#978775" : ["#cfc7b3","#c2beaf","#c9c4b8","#d2cbbe"][Math.floor(k*4)];
            panel.addColorStop(0,"#978f82"); panel.addColorStop(.09,base);
            panel.addColorStop(.88,base); panel.addColorStop(1,"#b8b2a7");
            rect(panel,x+1,y+1,126.5,126);
            rect("#f6f1dc66",x+2,y+2,1.8,124);
            for(let a=0;a<16;a++) {
              rect("#594f4820",x+a*8,y,0.65,128);
              rect("#fff5df26",x,y+a*8,128,.7);
            }
          }
          for(let a=0;a<39;a++) {
            const sx=x+rand()*126, sy=y+rand()*120;
            rect("#52483b10",sx,sy,1+rand()*4,rand()*25);
          }
          rect("#35393251",left-6,top-5,width+12,height+11);
          rect("#494744",left-4,top-3,width+8,height+6);
          rect(old ? "#b5a68b" : "#e4e0d6",left-2,top,width+5,height+2);
          if(f===4) {
            rect("#615f58",x,y+107,128,21);
            rect("#b3afa5",x,y+107,128,2);
            rect("#373833",x+12,y+113,25,11);
            for(let n=0;n<6;n++) rect("#777774",x+13+4*n,y+113,1,11);
          }
        }
        if(door) {
          if (!lights) {
            rect("#283534",x+29,y+26,70,102);
            rect("#405656",x+32,y+30,39,94);
            rect("#37484a",x+73,y+30,22,94);
            rect("#162428",x+58,y+70,8,15);
            rect("#b0b4b1",x+61,y+73,2,9);
            rect("#122526",x+42,y+41,23,11);
            rect("#344449",x+103,y+43,21,30);
            for(let n=0;n<8;n++)
              rect(n%3 ? "#ebebe1" : "#fad38d",x+105+n%3*6,y+45+Math.floor(n/3)*9,5,8);
          }
          rect("#ffce88",x+49,y+14,30,4);
          continue;
        }
        const on=stair || nr(id*3.1)>.57;
        if(lights && !on) continue;
        const pane=g.createLinearGradient(0,top,0,top+height);
        if(lights) {
          pane.addColorStop(0,k<.17 ? "#c4d9e7" : k<.6 ? "#ffae58" : "#ffda98");
          pane.addColorStop(1,stair ? "#6a481e" : "#6f442b");
        } else {
          pane.addColorStop(0,old ? "#637179" : "#8199a7");
          pane.addColorStop(.55,k<.38 ? "#4c5a60" : "#324958");
          pane.addColorStop(1,"#18262d");
        }
        rect(pane,left+1,top+3,width-1,height-4);
        if (!stair) {
          const fabric=lights ? "#3d231880" : ["#c4bdb398","#bfcbd388","#c4987175","#7e888986"][id%4];
          for(let side of [0,1]) {
            const size=5+23*nr(id*53+side*2);
            const edge=side ? left+width-size : left+1;
            rect(fabric,edge,top+3,size,height-4);
            for(let j=2;j<size;j+=4) rect("#261d212b",edge+j,top+3,1,height-4);
          }
          if(k>.73) for(let j=0;j<7;j++) rect("#171b2099",left+1,top+3+j*4,width-1,2);
          if(k<.31) {
            rect("#573f30",left+12,top+height-8,10,7);
            for(let j=0;j<9;j++) rect("#233e2e",left+8+nr(id+j)*16,top+height-12-nr(j)*9,3,7);
          }
        }
        const sash=lights ? "#000" : old ? "#ad997c" : "#e4e2d9";
        const split=left+width*(stair ? .5 : .34);
        rect(sash,split,top,3,height);
        if (wide) rect(sash,left+width*.67,top,3,height);
        if(stair || old || k>.56) rect(sash,left,top+19,stair || old ? width : width*.35,3);
        if(!lights) {
          rect("#13171240",left,top+2,width,5);
          rect("#534d466b",left-4,top+height+3,width+11,6);
          rect("#eee6d4",left-5,top+height+1,width+12,3);
          for(let n=0;n<15;n++) rect("#433b3513",left+nr(n+id)*width,top+height+5,2,nr(7*n)*26);
        }
      }
      if(!lights) grain(g,w,h,24);
    });
  }

  let updateFans;
  function makeYard() {
    const yard=new T.Group();
    windows=[false,true].map(brick=>new T.MeshStandardMaterial({
      map:facadeTexture(false,brick),roughness:.89,
      emissiveMap:facadeTexture(true,brick),emissive:0xffffff
    }));
    const blocks=[],rods=[],wheels=[],foliage=[];
    function box(x,y,z,w,h,d,color,yaw=0) {
      const m=new T.Matrix4().makeRotationY(yaw);
      m.scale(new T.Vector3(w,h,d)); m.setPosition(x,y,z);
      blocks.push([m,new T.Color(color).convertSRGBToLinear()]);
    }
    function rod(a,b,r,color,list=rods) {
      const start=new T.Vector3(...a), delta=new T.Vector3(...b).sub(start);
      const size=new T.Vector3(r,delta.length(),r);
      const center=start.addScaledVector(delta,.5);
      const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());
      list.push([new T.Matrix4().compose(center,q,size),new T.Color(color).convertSRGBToLinear()]);
    }

    function house(x,z,yaw,index) {
      const wall=new T.Mesh(new T.BoxGeometry(48,14.5,11),windows[index%2]);
      // Торцы глухие, с той же фактурой бетона, без сжатых рядов окон.
      const uv=wall.geometry.attributes.uv;
      for(let i=0;i<16;i++) uv.setX(i,.002+uv.getX(i)*.005);
      wall.position.set(x,7.25,z); wall.rotation.y=yaw;
      wall.receiveShadow=true; yard.add(wall);
      const c=Math.cos(yaw), s=Math.sin(yaw);
      function part(dx,y,dz,w,h,d,color) {
        box(x+dx*c+dz*s,y,z+dz*c-dx*s,w,h,d,color,yaw);
      }
      part(0,14.59,0,48.48,.21,11.44,0x535354);
      part(0,14.74,0,48.18,.16,11.21,0x89857c);
      part(0,.19,-5.52,48,.38,.1,0x62615b);
      for(const dx of [-22.9,-9.6,6.7,22.9]) {
        part(dx,7.3,-5.61,.12,14.5,.13,0x767976);
        for(let f=0;f<5;f++) part(dx,.73+2.9*f,-5.61,.16,.08,.17,0x404545);
        part(dx,15.2,.7,1.3,1.2,1.1,0x9c9081);
        part(dx,15.85,.7,1.6,.12,1.3,0x505150);
      }
      for (const dx of [-13.5,10.5]) {
        part(dx,15.23,1,3,1.1,2.4,0x928b7d);
        part(dx+1.1,16.9,1,.05,2.6,.05,0x464747);
        for(let n=0;n<4;n++) part(dx+1.1,18-.16*n,1,1.3-n*.2,.04,.05,0x464747);
        part(dx,2.52,-6.28,3.4,.15,1.8,0x455158);
        part(dx,2.4,-6.28,3.24,.1,1.65,0xa3a59b);
        part(dx,.11,-6.2,3.23,.22,1.55,0x949695);
        part(dx,.05,-7.15,3.6,.1,.4,0x83827e);
        for(const side of [-1,1]) {
          part(dx+side*1.48,1.28,-6.96,.075,2.43,.075,0x405352);
          const bx=dx+side*6;
          for(let f=1;f<5;f++) {
            const n=nr(index*97+bx*8+f*17), y=f*2.9+.29;
            const painted=[0x69848d,0x997662,0xd1caba,0x658583,0x9eaeae][Math.floor(n*5)];
            const glazed=n>.42, trim=n>.7 ? 0xedece2 : 0x604e40;
            part(bx,y,-6,3.24,.16,1.25,0xc0baac);
            part(bx,y+.54,-6.59,3.1,.98,.08,painted);
            part(bx,y+1.06,-6.59,3.18,.065,.11,0x39464a);
            for (const sign of [-1,1]) part(bx+sign*1.51,y+.54,-6,.08,1.02,1.08,painted);
            if(glazed) {
              part(bx,y+1.92,-6.57,3.06,1.68,.04,n>.7 ? 0x748c99 : 0x4e6370);
              for (let j=-2;j<=2;j++) part(bx+j*.76,y+1.92,-6.61,.059,1.73,.062,trim);
              part(bx,y+2.36,-6.62,3.09,.043,.07,trim);
              part(bx,y+2.79,-6,3.23,.085,1.32,trim);
              for(const sign of [-1,1]) part(bx+sign*1.51,y+1.93,-6,.07,1.73,1.08,0x4d6370);
            } else {
              for(let j=-4;j<=4;j++) part(bx+j*.33,y+.57,-6.65,.023,.93,.025,0x425257);
              if(n<.21) {
                part(bx-.53,y+1.09,-6.69,1.14,.18,.22,0x995137);
                part(bx-.53,y+1.23,-6.69,1.1,.17,.23,0x487336);
                for(let j=0;j<6;j++) part(bx-1+j*.18,y+1.35,-6.72,.1,.1,.13,0xdb584c);
              }
            }
          }
        }
      }
      for(let i=0;i<7;i++) {
        const dx=-19.5+i*6+1.5, y=3.56+2.9*Math.floor(nr(i*1.3+x)*4);
        part(dx,y,-5.78,.76,.53,.42,0xc7c6ba);
        part(dx-.11,y,-6,.4,.37,.025,0x737e7f);
      }
      const plate=surface(512,128,g=>{
        g.fillStyle="#154987"; g.fillRect(0,0,512,128);
        g.strokeStyle="#f1f8ff"; g.lineWidth=4;g.strokeRect(5,5,502,118);
        g.fillStyle="#fff"; g.textAlign="center"; g.font="bold 27px sans-serif";
        g.fillText("УЛИЦА",188,43); g.font="bold 46px sans-serif";g.fillText("ПАРКОВАЯ",188,96);
        g.fillRect(374,6,3,114); g.font="bold 75px sans-serif";g.fillText(12+index*2,444,91);
      });
      const sign=new T.Mesh(new T.PlaneGeometry(2.56,.64),new T.MeshBasicMaterial({map:plate}));
      sign.rotation.y=yaw+Math.PI;
      sign.position.set(x+13*c-5.62*s,2.83,z-5.62*c-13*s);
      yard.add(sign);
    }
    const z=groundHalfZ;
    house(0,z+19,0,0);
    house(-50,z+22,0,1); house(50,z+22,0,2);
    for(const side of [-1,1]) house(side*(groundHalfX+16),0,side*Math.PI/2,side+2);
    // Асфальт с заплатами и просевшими швами. Свет от фонарей рисуем
    // на земле, чтобы не считать отдельный источник света на каждый столб.
    const paving=surface(512,512,(g,w,h)=>{
      g.fillStyle="#777778";g.fillRect(0,0,w,h);
      for(let i=0;i<15;i++) {
        g.fillStyle=i%2 ? "#24242717" : "#c3b9ab17";
        g.fillRect(nr(13*i)*394,nr(63*i)*412,34+nr(i)*61,23+nr(i+4)*83);
        let x=nr(i*43)*512,y=nr(i*8)*512;
        g.strokeStyle="#16181777";g.lineWidth=.85;g.beginPath();g.moveTo(x,y);
        for(let j=0;j<20;j++) g.lineTo(x+=nr(i+j)*7,y+=nr(i-j)*14-7);
        g.stroke();
      }
      grain(g,w,h,54);
    });
    paving.repeat.set(18,16);
    const road=new T.Mesh(new T.PlaneGeometry(124,96),new T.MeshStandardMaterial({map:paving,roughness:.93}));
    road.rotation.x=-Math.PI/2;road.position.y=-.008;road.receiveShadow=true;yard.add(road);
    const grass=surface(512,512,(g,w,h)=>{
      g.fillStyle="#728643";g.fillRect(0,0,w,h);
      for(let i=0;i<1700;i++) {
        g.fillStyle=i%2 ? "#283c1927" : "#d7be7822";
        g.beginPath();g.arc(nr(i*47)*512,nr(i*3)*512,nr(i*9)**3*39,0,Math.PI*2);g.fill();
      }
      grain(g,w,h,62);
    });
    const lawnMat=new T.MeshStandardMaterial({map:grass,roughness:1});
    function lawn(x,d,w,h) {
      const geo=new T.PlaneGeometry(w,h), uv=geo.attributes.uv;
      for(let i=0;i<4;i++) uv.setXY(i,uv.getX(i)*w/6,uv.getY(i)*h/6);
      const bed=new T.Mesh(geo,lawnMat);
      bed.position.set(x,.07,d);bed.rotation.x=-Math.PI/2;bed.receiveShadow=true;
      yard.add(bed);
      for(const s of [-1,1]) {
        box(x,.06,d+s*h/2,w,.17,.13,0xb0a99b);
        box(x+s*w/2,.06,d,.13,.17,h,0xaaa79a);
      }
    }
    for(const [left,right] of [[-37,-14.5],[-12.5,-1.45],[1.45,9.5],[11.5,35]]) {
      lawn((left+right)/2,z+4.1,right-left,6.4);
      // Низкая ограда палисадника.
      for(let i=left;i<right-.5;i+=1.85)
        rod([i,.13,z+.9],[i,.66,z+.9],.028,0x297460);
      for(const h of [.31,.59]) rod([left,h,z+.9],[right,h,z+.9],.024,0x32745b);
    }
    for(const s of [-1,1]) for(const d of [-14,13]) lawn(35*s,d,3.8,14);
    for(const x of [-31,-21,-8,7.8,17,28]) {
      for(const dx of [-.88,.88]) {
        box(x+dx,.31,z+.19,.09,.57,.46,0x313d3b);
        box(x+dx,.69,z+.38,.07,.63,.08,0x283331);
      }
      for(let i=0;i<4;i++) box(x,.51,z-.04+i*.125,2.2,.066,.105,0xbd7242);
      for(let i=0;i<3;i++) box(x,.68+i*.124,z+.36,2.2,.099,.063,0xa35b37);
      box(x-1.6,.41,z+.31,.43,.75,.42,0x1d5247);
      box(x-1.6,.8,z+.31,.46,.058,.45,0x213b38);
      box(x-1.6,.835,z+.31,.38,.022,.37,0x172125);
    }
    for(let x=-33;x<=39;x+=12) {
      rod([x,0,z],[x,5.6,z],.068,0x485359);
      rod([x,0,z],[x,1.08,z],.104,0x273b42);
      rod([x,5.03,z],[x,5.61,z-1.48],.049,0x455657);
      box(x,5.59,z-1.5,.4,.15,.78,0x596062);
      box(x,5.51,z-1.5,.37,.056,.73,0xffedc4);
    }

    // Ветви и группы листьев используют общие буферы даже у разных пород.
    function tuft(x,y,d,w,h,tint,seed) {
      const m=new T.Matrix4().makeRotationFromEuler(new T.Euler(
        (nr(seed*2)-.5)*1.8,nr(seed*7)*Math.PI,nr(seed*9)*6.28));
      m.scale(new T.Vector3(w,h,1));m.setPosition(x,y,d);
      foliage.push([m,tint]);
    }
    function tree(x,d,size,birch=false,tall=false) {
      const id=x*8+d;
      const trunk=birch ? 0xdedbc8 : 0x675a47;
      const height=(tall ? 10.6 : 8.3)*size, width=(tall ? 1.53 : 2.45)*size;
      const lean=(nr(id)-.5)*1.04;
      for(let j=0;j<4;j++) {
        const pos=k=>[x+lean*k/4,.04+k*height*.2,d+.08*Math.sin(k*1.6)];
        rod(pos(j),pos(j+1),(.164-j*.031)*size,trunk);
      }
      if(birch) for(let j=0;j<18;j++) {
        const t=nr(17*j+x)*.43, y=height*t;
        const a=[x+lean*t/.8,y,d+.07*Math.sin(t*8)];
        rod(a,[a[0],y+.02+nr(j)*.048,a[2]],(.174-.031*Math.floor(t*5))*size,0x514f47);
      }
      const shadow=new T.Color(birch ? 0x3a6027 : 0x1e462c);
      const sunlit=new T.Color(birch ? 0xb7cb50 : tall ? 0x86b45c : 0x91b341);
      for(let j=0;j<17;j++) {
        const a=j*2.4+id, t=j/17;
        const radius=width*(.72+nr(j+id)*.35)*Math.sqrt(1-t*t);
        const y=height*(.39+.56*t);
        const cx=x+radius*Math.cos(a)+lean*t, cz=d+radius*Math.sin(a);
        const fork=[x+lean*(.27+.67*t),y-height*.15,d];
        const tip=[cx,y,cz];
        rod(fork,tip,(.062-.035*t)*size,birch ? 0x968e78 : 0x514534);
        if(j<5) rod(tip,[cx+.42,y+.6,cz-.28],.022,0x514534);
        for(let n=0;n<6;n++) {
          const key=id+9*j+n;
          const light=Math.min(1,.08+.48*t+.44*nr(key));
          const tint=shadow.clone().lerp(sunlit,light).convertSRGBToLinear();
          const scale=(1.34+.95*nr(key+31))*size;
          const offset=.4+.53*nr(key*2);
          tuft(cx+Math.cos(n*2.4)*offset,y+(nr(key*3)-.45)*1.85,
            cz+Math.sin(n*2.4)*offset,scale,scale*(birch ? 1.32 : 1),tint,key);
        }
      }
    }
    for (const [x,d,s,b,t] of [
      [-34,3,1.22,0,1],[-28,5,1.05,1],[-20,3,1.23],[-16,4,.86,1],
      [-9.7,5.6,1.14,0,1],[-3.4,2.6,.97,1],[8.65,5,1.1],
      [14,3,1.14,1],[19,4,1.25,0,1],[26,5,1.06],[32,3,1.1,1]
    ]) tree(x,z+d,s,b,t);
    for(const s of [-1,1]) for(const d of [-17,-10,8,16])
      tree(s*35,d,1+nr(s*d)*.37,d===8 || d===-17,d===16);
    for(let i=0;i<115;i++) {
      const x=-35+nr(7*i)*68;
      if(Math.abs(x)<2 || Math.abs(x+13.5)<1.5 || Math.abs(x-10.5)<1.7) continue;
      for(let j=0;j<6;j++) {
        const k=i*7+j;
        tuft(x+nr(k)-.5,.45+nr(k*31)*.47,z+1.6+nr(k*3)*.65,1.22,1.18,
          new T.Color([0x507325,0x6e8f38,0x436127][k%3]).convertSRGBToLinear(),k);
      }
    }
    // Детская площадка и дворовые турники.
    const red=0xb53c29, blue=0x286698, yellow=0xf2b934;
    box(4.66,.08,26.24,5.55,.026,3.98,0xb79a69);
    for(const x of [2.4,5.32]) {
      for(const s of [-1,1]) rod([x,.1,26+s*1.24],[x,2.77,26],.064,blue);
      rod([x,1.02,25.19],[x,1.02,26.81],.04,red);
    }
    rod([2.23,2.74,26],[5.49,2.74,26],.073,yellow);
    for(const x of [3.18,4.52]) {
      for(const s of [-1,1]) rod([x+s*.3,.56,26],[x+s*.3,2.72,26],.024,0x474846);
      box(x,.53,26,.76,.09,.38,red);
    }
    for(const s of [-1,1]) {
      box(6.5+s*.76,.23,26.86,.11,.31,1.62,blue);
      box(6.5,.23,26.86+s*.76,1.5,.31,.11,yellow);
    }
    box(6.5,.21,26.86,1.4,.15,1.4,0xe3c68a);
    // Лесенка-дуга.
    for(let i=0;i<=12;i++) {
      const point=(k,s)=>[-6.72+1.67*Math.cos(k*Math.PI/12),.09+1.82*Math.sin(k*Math.PI/12),26.2+s*.54];
      for(const s of [-1,1]) if(i) rod(point(i-1,s),point(i,s),.056,red);
      rod(point(i,-1),point(i,1),.041,i%2 ? blue : yellow);
    }
    for(const s of [-1,1]) {
      for(let j=0;j<4;j++) {
        const d=-3+j*2,h=2.57-j*.28;
        rod([35*s,0,d],[35*s,h+.13,d],.07,blue);
        if(j<3) rod([35*s,h,d],[35*s,h,d+2],.039,yellow);
      }
    }

    // Кузова и стёкла с наклонными стойками. Общая геометрия на весь двор.
    const cabins=[], contacts=[], pools=[];
    const falloff=surface(128,128,g=>{
      const gradient=g.createRadialGradient(64,64,0,64,64,64);
      gradient.addColorStop(0,"#fff");
      gradient.addColorStop(.52,"#ffffffbc");
      gradient.addColorStop(1,"#ffffff00");
      g.fillStyle=gradient;g.fillRect(0,0,128,128);
    });
    function patch(list,x,d,yaw,w,h) {
      const m=new T.Matrix4().makeRotationY(yaw);
      m.scale(new T.Vector3(w,1,h));m.setPosition(x,.007,d);
      list.push([m,new T.Color(0xffffff)]);
    }
    function car(x,d,yaw,paint,wagon) {
      const c=Math.cos(yaw),s=Math.sin(yaw);
      const point=(u,y,v)=>[x+u*c+v*s,y,d-u*s+v*c];
      const panel=(u,y,v,w,h,l,color)=>box(...point(u,y,v),w,h,l,color,yaw);
      patch(contacts,x,d,yaw,6.45,3.38);
      const top=wagon ? 1.59 : 1.42, length=wagon ? 3.17 : 2.71;
      const center=wagon ? -.43 : -.16;
      panel(0,.63,0,4.18,.59,1.73,paint);
      panel(0,.34,0,4.08,.12,1.65,0x25282b);
      panel(center,top,0,length*.68,.075,1.44,paint);
      const glass=new T.Matrix4().makeRotationY(yaw);
      glass.scale(new T.Vector3(length,top-.9,1.68));glass.setPosition(...point(center,(top+.9)/2,0));
      cabins.push([glass,new T.Color(0x394857).convertSRGBToLinear()]);
      for(const a of [-1,1]) {
        panel(2.1*a,.44,0,.09,.13,1.68,0x303138);
        panel(2.1*a,.61,0,.052,.118,.52,0xe8e8d9);
        rod(point(center,.91,.84*a),point(center,top,.71*a),.066,0x222326);
        panel(.89,.99,.9*a,.18,.12,.19,paint);
        for(const b of [-1,1]) {
          rod(point(center+length*.5*b,.92,.84*a),point(center+length*.34*b,top,.71*a),.053,paint);
          panel(2.1*a,.76,b*.61,.045,.18,.42,a>0 ? 0xfff5cc : 0xb61e16);
          rod(point(a*1.34,.31,b*.69),point(a*1.34,.31,b*.91),.318,0x181a1d,wheels);
          rod(point(a*1.34,.31,b*.91),point(a*1.34,.31,b*.93),.191,0x969da0,wheels);
        }
      }
    }
    const paints=[0x963735,0xc0c5c6,0x304866,0xf0eee4,0x314d47,0x39383f];
    [-24,-18,-6,5,16,21].forEach((x,i)=>car(x,30.23+nr(x)*.37,i%2*Math.PI+.05*nr(i),paints[i],i%3===1));
    for(const s of [-1,1]) [-15,-5,2,15].forEach((d,i)=>
      car(38.54*s,d,Math.PI*.5*s+.08*nr(d),paints[i+1+s],i===2));
    const glassGeo=new T.BoxGeometry(), vertices=glassGeo.attributes.position;
    for(let i=0;i<vertices.count;i++) if(vertices.getY(i)>0)
      vertices.setXYZ(i,vertices.getX(i)*.68,.5,vertices.getZ(i)*.84);
    glassGeo.computeVertexNormals();
    batch(glassGeo,mat(0xffffff,.26),cabins);

    for(let x=-33;x<=39;x+=12) patch(pools,x,z-.66,0,8,4.2);
    function groundMarks(list,color,blending) {
      const material=new T.MeshBasicMaterial({color,map:falloff,transparent:true,
        opacity:.76,depthWrite:false,blending});
      const mesh=batch(new T.PlaneGeometry().rotateX(-Math.PI/2),material,list);
      mesh.castShadow=mesh.receiveShadow=false;
      return mesh;
    }
    groundMarks(contacts,0x151723,T.NormalBlending);
    lamps.push(groundMarks(pools,0x564424,T.AdditiveBlending));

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
    batch(new T.CylinderGeometry(.9,1,1,6,1,true),mat(0xffffff,.84),rods);
    if(wheels.length) batch(new T.CylinderGeometry(1,1,1,14),mat(0xffffff,.78),wheels);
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
    // Разреженные веточки с полупрозрачными просветами по краям кроны.
    const leaves=surface(256,256,g=>{
      const twig=(x,y,a,l,weight)=>{
        const X=x+l*Math.cos(a),Y=y+l*Math.sin(a);
        g.strokeStyle="#736855";g.lineWidth=weight;
        g.beginPath();g.moveTo(x,y);g.lineTo(X,Y);g.stroke();
        return [X,Y];
      };
      for(let i=0;i<16;i++) {
        const a=i*2.4, length=52+nr(i)*57;
        const [x,y]=twig(128,128,a,length,1.8);
        for(let j=0;j<9;j++) {
          const angle=a+(j%2 ? .72 : -.72);
          const t=.32+.68*j/8;
          const [u,v]=twig(128+(x-128)*t,128+(y-128)*t,angle,12+nr(i+j)*12,1);
          for(let n=0;n<9;n++) {
            const k=i*100+j*10+n;
            const c=125+Math.floor(nr(k*17)*130);
            g.fillStyle='rgb('+c+','+c+','+(c-16)+')';
            g.beginPath();
            g.ellipse(u+(nr(k)-.5)*26,v+(nr(k*9)-.5)*26,4+nr(k+1)*4,2.8+nr(k)*2,angle+n*1.3,0,Math.PI*2);
            g.fill();
          }
        }
      }
    });
    const leafMat=new T.MeshLambertMaterial({map:leaves,alphaTest:.39,side:T.DoubleSide});
    const trees=batch(new T.PlaneGeometry(),leafMat,foliage);
    trees.customDepthMaterial=new T.MeshDepthMaterial({
      depthPacking:T.RGBADepthPacking,map:leaves,alphaTest:leafMat.alphaTest
    });
    return yard;
  }

  // Одна текстура на четыре секции. Облезшая эмаль, следы от подошв,
  // потёки от крепежа и грязь у цоколя остаются на месте при смене света.
  function surface(w,h,paint) {
    const canvas=document.createElement("canvas");
    canvas.width=w; canvas.height=h;
    paint(canvas.getContext("2d"),w,h);
    const map=new T.CanvasTexture(canvas);
    map.encoding=T.sRGBEncoding;
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    return map;
  }

  function grain(g,w,h,amount) {
    const image=g.getImageData(0,0,w,h), data=image.data;
    let seed=2371;
    for (let i=0;i<data.length;i+=4) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const v=(seed/4294967296-.5)*amount;
      data[i]+=v; data[i+1]+=v; data[i+2]+=v;
    }
    g.putImageData(image,0,0);
  }

  function boardTexture() {
    return surface(2048,256,(g,w,h)=>{
      let seed=823;
      const rand=()=>nr(++seed);
      for (let j=0;j<4;j++) {
        const x=j*512;
        const tint=g.createLinearGradient(0,0,0,h);
        tint.addColorStop(0,"#153342");
        tint.addColorStop(.09,["#3a738f","#427e99","#477d95","#397897"][j]);
        tint.addColorStop(.67,"#326782");
        tint.addColorStop(1,"#122e3c");
        g.fillStyle=tint; g.fillRect(x,0,512,h);
      }
      g.fillStyle="#c6d5cc"; g.fillRect(0,32,w,17);
      g.fillStyle="#a5bec1"; g.fillRect(0,55,w,3);
      g.fillStyle="#162b39"; g.fillRect(0,224,w,32);
      g.fillStyle="#819197"; g.fillRect(0,223,w,2);
      for(let i=0;i<3800;i++) {
        const x=w*rand(), y=rand()*h;
        g.fillStyle=rand()<.48 ? "#f8f2d80a" : "#10171b0d";
        g.fillRect(x,y,rand()*8,rand()*90);
      }
      for(let i=0;i<1380;i++) {
        const x=w*rand(), y=h*(1-rand()**2);
        g.strokeStyle=["#0f1d276e","#cbd2c577","#141b2188","#d9dfcf38"][i%4];
        g.lineWidth=.4+rand()*2.2;
        g.beginPath(); g.moveTo(x,y);
        g.lineTo(x+2+rand()**3*53,y+(rand()-.5)*14); g.stroke();
      }
      for(let j=0;j<4;j++) {
        const x=j*512;
        g.fillStyle="#112331"; g.fillRect(x,0,4,h);
        g.fillStyle="#c2dae3a0"; g.fillRect(x+4,0,2,h);
        for (const dx of [17,496]) for (const y of [16,130,208]) {
          const cx=x+dx;
          const stain=g.createLinearGradient(0,y,0,y+65);
          stain.addColorStop(0,"#803f1d8c"); stain.addColorStop(1,"#74392000");
          g.fillStyle=stain; g.fillRect(cx-2,y,4,35+rand()*30);
          for (const [r,col,off] of [[5,"#122531",1],[3.6,"#8e9da0",0],[1.8,"#eef1d9",-1]]) {
            g.fillStyle=col; g.beginPath(); g.arc(cx,y+off,r,0,Math.PI*2); g.fill();
          }
        }
      }
      grain(g,w,h,17);
    });
  }

  // Две оцинкованные проволоки с тёмной кромкой и бликом на переплетении.
  function fenceTexture() {
    return surface(128,128,g=>{
      for (const sign of [-1,1]) {
        for (const [width,color] of [[7,"#14282c"],[4,"#718988"],[1.7,"#d1dcd6"]]) {
          g.strokeStyle=color; g.lineWidth=width; g.beginPath();
          g.moveTo(-4,64-sign*68); g.lineTo(132,64+sign*68); g.stroke();
        }
      }
    });
  }

  function fenceTopY(wx) {
    const t=Math.min(1,Math.max(0,(Math.abs(wx-L/2)/(L/2)-.55)/.4));
    return (141+t*t*(234-141))*S;
  }

  // Горизонтальные перекладины и опоры объединены в одну партию.
  function frameBatch(parent,material) {
    const matrices=[],colors=[];
    return {
      add(a,b,width,depth,color) {
        const start=new T.Vector3(...a), delta=new T.Vector3(...b).sub(start);
        const scale=new T.Vector3(width,delta.length()+.008,depth);
        const center=start.addScaledVector(delta,.5);
        const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());
        matrices.push(new T.Matrix4().compose(center,q,scale));
        colors.push(new T.Color(color).convertSRGBToLinear());
      },
      finish() {
        const mesh=new T.InstancedMesh(new T.BoxGeometry(),material,matrices.length);
        matrices.forEach((m,i)=>{mesh.setMatrixAt(i,m); mesh.setColorAt(i,colors[i]);});
        mesh.castShadow=mesh.receiveShadow=true;
        parent.add(mesh);
      }
    };
  }

  function makeEnclosure() {
    const group=new T.Group();
    const board=new T.MeshStandardMaterial({map:boardTexture(),side:T.DoubleSide,roughness:.72});
    const steel=new T.MeshStandardMaterial({roughness:.48,metalness:.27});
    const beams=frameBatch(group,steel);
    const wire=new T.MeshBasicMaterial({map:fenceTexture(),transparent:true,
      opacity:.8,side:T.DoubleSide,depthWrite:false});
    const boards={pos:[],uv:[]}, fence={pos:[],uv:[]};
    const h=BOARD_H*S, dark=0x304952, cap=0xb44b38;
    let panel=0,run=0;
    function strip(buf,a,b,base,topA,topB,u0,u1,vA,vB) {
      const [x,z]=a,[X,Z]=b;
      buf.pos.push(x,base,z, X,base,Z, X,topB,Z, x,base,z, X,topB,Z, x,topA,z);
      buf.uv.push(u0,0,u1,0,u1,vB,u0,0,u1,vB,u0,vA);
    }
    function segment(a,b,backstop=false) {
      const [x,z]=a,[X,Z]=b;
      const len=Math.hypot(X-x,Z-z);
      const top=fenceTopY(x/S+L/2), end=fenceTopY(X/S+L/2);
      const base=backstop ? 0 : h;
      if (!backstop) {
        const u=(panel++%4)/4;
        strip(boards,a,b,0,h,h,u,u+.25,1,1);
        beams.add([x,h,z],[X,h,Z],.092,.092,cap);
        beams.add([x,.047,z],[X,.047,Z],.094,.094,dark);
      }
      strip(fence,a,b,base,top,end,run/.245,(run+len)/.245,(top-base)/.245,(end-base)/.245);
      run+=len;
      beams.add([x,top,z],[X,end,Z],.054,.054,dark);
      beams.add([x,base,z],[x,top,z],.081,.081,dark);
      beams.add([x,top-.10,z],[x,top-.045,z],.092,.092,0x829396);
    }
    // Доходим точно до стоек ворот и петель калитки, включая скругления.
    const outline=boxOutline(0,8,1).map(([x,z])=>[(x-L/2)*S,(z-W/2)*S]);
    function line(a,b,backstop=false) {
      const n=backstop ? 1 : Math.max(1,Math.round(Math.hypot(b[0]-a[0],b[1]-a[1])/2.38));
      const at=t=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
      for (let i=0;i<n;i++) segment(at(i/n),at((i+1)/n),backstop);
    }
    outline.forEach((a,i)=>{
      const b=outline[(i+1)%outline.length];
      if (Math.abs(a[0]-b[0])<.001 && Math.abs(a[0])>halfL-.01) {
        const sign=Math.sign(a[0]), z=sign*GOAL_HALF*S;
        const left=[a[0],-z],right=[a[0],z],rear=a[0]+sign*2.15;
        line(a,left); line(left,[rear,-z],true);
        line([rear,-z],[rear,z],true); line([rear,z],right,true); line(right,b);
      } else if (a[1]>halfW-.01 && b[1]>halfW-.01) {
        line(a,[GATE_HALF,halfW]); line([-GATE_HALF,halfW],b);
      } else line(a,b);
    });
    for (const [buf,material] of [[boards,board],[fence,wire]]) {
      const geo=new T.BufferGeometry();
      geo.setAttribute("position",new T.Float32BufferAttribute(buf.pos,3));
      geo.setAttribute("uv",new T.Float32BufferAttribute(buf.uv,2));
      geo.computeVertexNormals();
      const mesh=new T.Mesh(geo,material);
      mesh.castShadow=mesh.receiveShadow=buf===boards;
      group.add(mesh);
    }
    beams.finish();
    group.add(makeGate(board,wire));
    return group;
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
    focusMarker.visible = !!gs.active && gs.state === "playing" && !gs.celebrating && (!gs.decision || gs.decision.ready);
    if (focusMarker.visible) {
      const p = gs.active;
      focusMarker.position.set((lerp(p.prevX ?? p.x,p.x,gs.alpha) - L / 2) * S, 2.29 + 0.06 * Math.sin(sceneTime * 5), (lerp(p.prevZ ?? p.z,p.z,gs.alpha) - W / 2) * S);
    }
    const dir = gs.guide;
    aimDots.visible = !!dir;
    if (!dir) return;
    const m = new T.Matrix4();
    const ball = gs.ball;
    aimDots.position.set(((ball.prevX ?? ball.x) - ball.x)*(1-gs.alpha)*S,0,
      ((ball.prevZ ?? ball.z) - ball.z)*(1-gs.alpha)*S);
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
    for (const facade of windows) {
      facade.emissiveIntensity=t.windows;
      facade.color.setHex(index===2 ? 0x48536d : 0xffffff);
    }
    for (const lamp of lamps) lamp.material.opacity = index === 2 ? 1 : index * 0.45;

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
  // Одна геометрия на подвижный сегмент. Профиль идёт снизу вверх,
  // каждая строка задаёт высоту, полуоси и смещение центра вдоль Z.
  const athleteMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  function geometryBuilder(parent) {
    const xyz = [], rgb = [], indices = [];
    function vertex(x,y,z,color) {
      xyz.push(x,y,z);
      rgb.push(color.r,color.g,color.b);
    }
    function rings(rows, segments, point) {
      const start = xyz.length / 3;
      for (let j = 0; j < rows; j++) for (let i = 0; i < segments; i++) {
        point(j, i * Math.PI * 2 / segments);
        if (!j) continue;
        const a = start + (j-1)*segments + i;
        const b = start + (j-1)*segments + (i+1)%segments;
        indices.push(a,b,a+segments, b,b+segments,a+segments);
      }
    }
    function section(hex, rows, x = 0, segments = 12) {
      const color = linear(hex);
      rings(rows.length, segments, (j, a) => {
        const [y, w, d, z = 0] = rows[j];
        vertex(x+w*Math.sin(a),y,z+d*Math.cos(a),color);
      });
    }
    function oval(hex,x,y,z,w,h,d) {
      const rows = [];
      for (let i = 0; i <= 6; i++) {
        const t = Math.PI*i/6;
        rows.push([y-h*Math.cos(t),w*Math.sin(t),d*Math.sin(t),z]);
      }
      section(hex,rows,x,10);
    }
    function anatomy([positions, faces], point, mirror = false) {
      const start = xyz.length / 3;
      for (let i=0; i<positions.length; i+=3)
        point(positions[i]/1000,positions[i+1]/1000,positions[i+2]/1000);
      for (let i=0; i<faces.length; i+=3)
        indices.push(start+faces[i],start+faces[i+(mirror?2:1)],start+faces[i+(mirror?1:2)]);
    }
    function finish() {
      const geo = new T.BufferGeometry();
      geo.setAttribute("position",new T.Float32BufferAttribute(xyz,3));
      geo.setAttribute("color",new T.Float32BufferAttribute(rgb,3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      parent.add(new T.Mesh(geo,athleteMaterial));
    }
    return { vertex, rings, section, oval, anatomy, finish };
  }

  function linear(hex) { return new T.Color(hex).convertSRGBToLinear(); }

  function makeHead(parent, skin, id) {
    const b = geometryBuilder(parent);
    const hair = [0x261d1a,0x513327,0x181416,0x63442b,0x211916,0x3f281e][id%6];
    const complexion = linear(skin), roots = linear(hair);
    const width = 0.103 + 0.009*nr(3+id);
    const style = id%4;
    const beard = [0.35,0,0.12,0.69,0,0.15,0.6,0.08,0.3,0][id];
    function hairline(x,z) {
      return 8.31 + 0.51*Math.tanh((z-0.69)*3) + 0.028*Math.sin(6*x+id);
    }
    const face = [1,6,8].includes(id) ? AthleteAnatomy.headC :
      [2,4,9].includes(id) ? AthleteAnatomy.headB : AthleteAnatomy.head;
    b.anatomy(face,(x,y,z) => {
      const c = complexion.clone();
      const ax = Math.abs(x);
      if (y < 7.24) c.multiplyScalar(0.74);
      if (z > 1.24 && ax < 0.54) {
        if (y > 8.04 && y < 8.36) c.multiplyScalar(0.62);
        if (Math.abs(y-8.37+0.34*(ax-0.30)**2) < 0.052 && ax > 0.095) c.lerp(roots,0.94);
        if (Math.abs(y-7.52) < 0.085 && ax < 0.255) c.lerp(linear(0x7d3931),0.52);
      }
      if (y>7.05 && y<7.47+0.52*ax && z>0.58 && (ax>0.24 || y<7.4))
        c.lerp(roots,beard);
      if (y>hairline(x,z) && (ax<0.745 || y>8.34)) c.lerp(roots,0.96);
      if (y<6.95) x *= .64 + .36*smooth((y-6.55)/.4);
      b.vertex(x*width,(y-6.75)*0.103,(z-0.37)*0.098,c);
    });
    for (const sign of [-1,1]) {
      const x = sign*0.031;
      b.oval(0xc0ad96,x,0.151,0.092,0.016,0.015,0.017);
      b.oval(0x291e18,x,0.149,0.107,0.0056,0.0056,0.0024);
    }
    // Объём стрижки над черепом, короткие виски и пряди на макушке.
    if (style !== 0) b.rings(11,32,(j,a) => {
      const u = j/10, sx = Math.sin(a), cz = Math.cos(a);
      const base = Math.acos(Math.max(-1,Math.min(1,(hairline(sx*.73,.55+cz)-8.28)/1.07)));
      const t = Math.min(base,1.14+0.18*cz)*(1-u);
      const wave = Math.sin(13*a + u*2.7 + id);
      const volume = [0,0.12,0.07,0.21][style] * Math.sin(u*2.2);
      const r = Math.sin(t)*(1 + volume + 0.025*wave);
      const c = roots.clone().multiplyScalar(0.82+0.24*wave+u*0.22);
      b.vertex(width*(0.746*r*sx + (style === 3 ? 0.19*u : 0)),
        (1.53 + (1.08+volume)*Math.cos(t))*0.103, 0.017+0.101*r*cz,c);
    });
    b.finish();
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
    ctx.beginPath();
    ctx.moveTo(32,61); ctx.lineTo(53,61); ctx.lineTo(52,79);
    ctx.lineTo(42,86); ctx.lineTo(33,79); ctx.fill();
    ctx.fillStyle = "#16304a"; ctx.font = "bold 17px sans-serif";
    ctx.fillText("М",35,77);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 31px sans-serif";
    for (const x of [0,512]) {
      ctx.textAlign = "center"; ctx.fillText(number,x,123);
    }
    ctx.textAlign = "center";
    ctx.font = "bold 136px sans-serif";
    ctx.fillText(number, 256, 175);
    ctx.font = "bold 27px sans-serif";
    ctx.fillText("МОСКВА", 256, 49);
    if (kit.official) {
      ctx.fillStyle="#b6f53e"; ctx.fillRect(0,0,512,256);
      ctx.fillStyle="#16222d";
      ctx.fillRect(21,62,47,37); ctx.fillRect(445,62,47,37);
      ctx.fillRect(0,23,512,6);
      ctx.fillStyle="#f1f5f7"; ctx.fillRect(455,67,26,26);
      ctx.fillStyle="#182233"; ctx.font="bold 44px sans-serif";
      ctx.fillText("СУДЬЯ",256,112);
    }
    const map = new T.CanvasTexture(canvas);
    map.encoding = T.sRGBEncoding;
    const profile = [
      [.066,.186,.133],[.087,.188,.132],[.128,.175,.124],[.156,.18,.13],
      [.19,.171,.122],[.26,.172,.12],[.36,.196,.135],[.43,.215,.149],
      [.48,.224,.146],[.538,.222,.123],[.56,.198,.115],[.595,.117,.091],[.61,.081,.08]
    ];
    const sides = 26;
    const geo = new T.CylinderGeometry(1,1,1,sides,profile.length-1,true);
    const pos = geo.attributes.position;
    for (let i=0; i<pos.count; i++) {
      const row = profile.length-1-Math.floor(i/(sides+1));
      const [y,rx,rz] = profile[row];
      const a = i%(sides+1)*Math.PI*2/sides;
      const crease = row < 6 ? Math.sin(a*7+row*.36)*.006 : 0;
      pos.setXYZ(i,Math.sin(a)*(rx+crease),y-.335,Math.cos(a)*(rz+crease));
      geo.attributes.uv.setY(i,(y-.066)/.544);
    }
    geo.computeVertexNormals();
    return new T.Mesh(geo, new T.MeshStandardMaterial({ map, roughness: 0.76 }));
  }

  const HIP = 0.88, THIGH = 0.413, SHIN = 0.398;
  function makePlayer({ team, isGK, id, official }) {
    const skin = [0xcb8d65, 0xf2bd94, 0x94583c, 0xe9a777, 0x77412e][id % 5];
    const kit = official ? {official,shirt:0xb6f53e,shorts:0x151d27,socks:0x18202b} : isGK ? COL.gk[team] : COL.team[team];
    const g = new T.Group();
    g.rotation.order = "YXZ";   // сперва разворот по Y, потом наклон по X
    const parts = {};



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

    const boot = [0x18202d,0xf5ebd7,0xf78a29,0x151720,0xb4e442][id%5];
    const trim = official ? 0x222c32 : isGK ? kit.shorts : 0xf6f6ed;
    const hips = geometryBuilder(g);
    hips.section(kit.shorts,[[HIP-.107,.05,.058],[HIP-.04,.168,.104],[HIP+.028,.19,.127,-.008],[HIP+.115,.166,.117]]);
    hips.finish();
    function leg(sign) {
      const hip = new T.Group(), knee = new T.Group(), foot = new T.Group();
      hip.position.set(sign*0.099,HIP,0);
      knee.position.y = -THIGH;
      foot.position.y = -SHIN;
      g.add(hip); hip.add(knee); knee.add(foot);
      const thigh = geometryBuilder(hip);
      thigh.section(skin,[[-THIGH-.035,.045,.045],[-THIGH,.063,.071],[-.335,.066,.075],
        [-.27,.079,.09],[-.19,.094,.107],[-.09,.098,.112]]);
      thigh.section(kit.shorts,[[-.215,.091,.109],[-.209,.109,.127],[-.155,.108,.125],
        [-.07,.107,.136,-.008],[.018,.095,.135,-.012],[.08,.068,.099]]);
      thigh.section(trim,[[-.197,.11,.128],[-.185,.11,.128]]);
      thigh.finish();
      const calf = geometryBuilder(knee);
      calf.oval(skin,0,-.013,.003,.065,.076,.073);
      calf.section(kit.socks,[[-SHIN-.01,.036,.047],[-.34,.04,.05,-.005],
        [-.27,.044,.058,-.014],[-.185,.064,.08,-.021],[-.132,.068,.081,-.017],
        [-.086,.063,.072,-.009],[-.044,.067,.071],[-.04,.061,.068]]);
      for (const y of [-.082,-.061])
        calf.section(trim,[[y,.067,.074,-.005],[y+.011,.068,.073,-.004]]);
      calf.finish();
      const shoe = geometryBuilder(foot);
      shoe.section(boot,[[-.057,.057,.137,.064],[-.039,.061,.14,.065],
        [-.014,.06,.125,.054],[.009,.055,.086,.02],[.037,.048,.055,-.008],[.041,.039,.049,-.008]]);
      shoe.section(0x282731,[[-.069,0,0,.065],[-.068,.055,.134,.065],[-.055,.059,.139,.065]]);
      for (let i=0;i<3;i++) shoe.oval(trim,0,.022-i*.009,.046+i*.021,.035,.006,.007);
      shoe.finish();
      return { hip, knee, foot };
    }
    const left = leg(-1), right = leg(1);
    parts.legL = left.hip; parts.kneeL = left.knee; parts.footL = left.foot;
    parts.legR = right.hip; parts.kneeR = right.knee; parts.footR = right.foot;

    const upper = parts.upper = new T.Group();
    upper.position.y = HIP;
    g.add(upper);
    const torso = jersey(kit, [1,4,6,9,10][id%5]);
    torso.position.y = 0.335; upper.add(torso);
    const chest = geometryBuilder(upper);
    chest.section(trim,[[.6,.107,.094],[.619,.089,.083],[.624,.069,.074]]);
    chest.section(skin,[[.598,.079,.075],[.66,.064,.067],[.716,.063,.064]]);
    chest.finish();
    parts.head = new T.Group();
    parts.head.position.set(0,.622,.005);
    upper.add(parts.head);
    makeHead(parts.head,skin,id);
    function arm(sign) {
      const sh = new T.Group(), elbow = new T.Group(), palm = new T.Group();
      sh.position.set(sign*.195,.492,0);
      elbow.position.y = -.303;
      palm.position.set(0,-.331,.012);
      upper.add(sh); sh.add(elbow); elbow.add(palm);
      const b = geometryBuilder(sh);
      const sleeve = isGK ? kit.shirt : skin;
      b.section(sleeve,[[-.33,.034,.035],[-.303,.047,.05],[-.258,.048,.052],
        [-.196,.06,.072],[-.146,.065,.074],[-.07,.063,.066]]);
      b.section(kit.shirt,[[-.168,.064,.077],[-.162,.08,.092],[-.094,.083,.101],
        [-.025,.078,.099],[.022,.069,.089],[.055,.046,.067],[.071,0,0]]);
      b.section(trim,[[-.16,.081,.093],[-.146,.082,.095]]);
      b.finish();
      const fore = geometryBuilder(elbow);
      fore.section(sleeve,[[-.263,.03,.037],[-.207,.034,.042],[-.132,.044,.051],
        [-.075,.054,.059],[-.028,.049,.054],[.018,.045,.046],[.043,.018,.02]]);
      if (isGK || (id+sign)%3 === 0)
        fore.section(0xfaf5e9,[[-.264,.034,.042],[-.217,.038,.045]]);
      const color = linear(isGK ? 0xf4f3e7 : skin);
      fore.anatomy(AthleteAnatomy.hand,(x,y,z) => {
        fore.vertex(sign*x*(isGK ? .131 : .092),-.253+y*.089,z*(isGK ? .12 : .087),color);
      },sign<0);
      fore.finish();
      sh.userData = { elbow, palm };
      return sh;
    }
    parts.armL = arm(-1); parts.armR = arm(1);
    if (official) {
      const dark=new T.MeshStandardMaterial({color:0x172333});
      const watch=new T.Mesh(new T.CylinderGeometry(.046,.046,.054,12),dark);
      watch.position.y=-.236; parts.armL.userData.elbow.add(watch);
      const whistle=parts.whistle=new T.Mesh(new T.BoxGeometry(.045,.037,.075),dark);
      whistle.position.set(0,.085,.133); parts.head.add(whistle);
      const card=parts.card=new T.Mesh(new T.BoxGeometry(.137,.207,.012),
        new T.MeshBasicMaterial({color:0xffdf00}));
      card.geometry.translate(0,.092,0);
      card.visible=whistle.visible=false;
      parts.armR.userData.palm.add(card);
    }
    g.scale.set(0.96 + nr(id+13)*0.11, isGK ? 1.04 : 0.96+nr(id+9)*0.065, 1);
    g.userData.parts = parts;
    return g;
  }

  // ---- Ворота ----
  // Рама выражённая и целиком уходит за линию, наружу коробки: спереди только
  // стойки с перекладиной, всё остальное — сзади. Сетка натянута по раме,
  // все четыре полотна реагируют на попадание мяча.
  // Квадратная ячейка с узлом. Тёмная сторона шнура заметна на фоне окон.
  function netTexture() {
    // Отдельная маска прозрачности не даёт белым нитям темнеть в mip-уровнях.
    const texture=surface(128,128,g=>{
      g.fillStyle="#000"; g.fillRect(0,0,128,128);
      for (let i=0;i<=2;i++) {
        const c=i*64;
        for (const [width,offset,color] of [[7,1,"#555555"],[5.6,0,"#ececec"],[2,-1,"#ffffff"]]) {
          g.strokeStyle=color; g.lineWidth=width; g.beginPath();
          g.moveTo(c+offset,0); g.lineTo(c+offset,128);
          g.moveTo(0,c+offset); g.lineTo(128,c+offset); g.stroke();
        }
      }
      for(let x=0;x<=128;x+=64) for(let y=0;y<=128;y+=64) {
        g.fillStyle="#f1efe3"; g.beginPath(); g.arc(x,y,4.1,0,Math.PI*2); g.fill();
        g.fillStyle="#a5a797"; g.fillRect(x-2,y+2,4,1);
      }
    });
    texture.encoding=T.LinearEncoding;
    return texture;
  }

  function postMaterial() {
    const map=surface(128,512,(g,w,h)=>{
      const enamel=g.createLinearGradient(0,0,0,h);
      enamel.addColorStop(0,"#c4c6bd"); enamel.addColorStop(.06,"#ecece4");
      enamel.addColorStop(.84,"#e6e5db"); enamel.addColorStop(1,"#92917f");
      g.fillStyle=enamel; g.fillRect(0,0,w,h);
      for (let i=0;i<420;i++) {
        const x=nr(i*6.37)*w, y=(1-nr(i*1.67)**3)*h;
        g.fillStyle=i%4 ? "#5b524540" : "#7c563d9c";
        g.fillRect(x,y,1+nr(i)*3,1+nr(i*9)*5);
      }
      for(const y of [15,487]) {
        g.fillStyle="#666d6b"; g.fillRect(0,y,w,2);
        g.fillStyle="#f6f6eb"; g.fillRect(0,y+2,w,2);
      }
      grain(g,w,h,10);
    });
    return new T.MeshStandardMaterial({map,roughness:.43,metalness:.18,bumpMap:map,bumpScale:.0015});
  }

  const nets = [];

  function makeGoal(gx, faceIn, frameMat, netMat) {
    const grp = new T.Group();
    const hardware=frameBatch(grp,new T.MeshStandardMaterial({roughness:.43,metalness:.25}));
    const zLo = (MOUTH_LO - W / 2) * S, zHi = (MOUTH_HI - W / 2) * S;
    const mouth = zHi - zLo, midZ = (zLo + zHi) / 2;
    const H = GOAL_H * S;
    const R = 0.075;                 // рама заметно толще прежней
    const depth = -1.5 * faceIn;     // вся конструкция за линией, вне коробки
    const tx = (gx - L / 2) * S;
    const bx = tx + depth;           // задняя плоскость

    const tube = (len, axis, x, y, z, r) => {
      const geo=new T.CylinderGeometry(r || R,r || R,len,16);
      if (axis!=="y") {
        const uv=geo.attributes.uv;
        for (let i=0;i<uv.count;i++) uv.setY(i,.17+.66*uv.getY(i));
      }
      const m = new T.Mesh(geo, frameMat);
      m.castShadow=m.receiveShadow=true;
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

    // Пятки рамы, прижимные скобы и тёмные фиксаторы шнура за стойкой.
    for (const z of [zLo,zHi]) {
      for (const x of [tx,bx]) {
        hardware.add([x,.008,z],[x,.052,z],.234,.23,0x546162);
        for (const sign of [-1,1])
          hardware.add([x+.081,.05,z+sign*.08],[x+.081,.074,z+sign*.08],.026,.026,0x9ea9ad);
      }
      hardware.add([bx,H-.43,z],[bx-.38*Math.sign(depth),H,z],.037,.037,0xbec5bf);
      for(let i=1;i<9;i++) {
        const y=H*i/9;
        hardware.add([tx-faceIn*.048,y,z],[tx-faceIn*.099,y,z],.025,.06,0x556161);
      }
    }
    for (let i=1;i<24;i++) {
      const z=zLo+mouth*i/24;
      hardware.add([tx-faceIn*.046,H,z],[tx-faceIn*.096,H,z],.021,.052,0x667474);
    }
    hardware.finish();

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
          // Целое число ячеек до шва. В покое полотно немного провисает.
          const slack=Math.sin(Math.PI*i/cols)*Math.sin(Math.PI*j/rows);
          pos.array[3*k+1]-=(name==="roof" ? .105 : .045)*slack;
          if(name==="back") pos.array[3*k]-=faceIn*.125*slack;
          geo.attributes.uv.setXY(k,i*.5,j*.5);
        }
      }
      const mesh = new T.Mesh(geo, netMat);
      mesh.frustumCulled = false;
      mesh.renderOrder=1;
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
  function makeGate(panel, wires) {
    const group = new T.Group();
    group.position.z = halfW;
    const frame = mat(0x415b63, 0.41);
    const fittings=new T.MeshStandardMaterial({metalness:.4,roughness:.43});
    const bar = (parent, x, y, w, h, material) => {
      const obj = new T.Mesh(new T.BoxGeometry(w, h, 0.075), material);
      if (material===panel) {
        const uv=obj.geometry.attributes.uv;
        for (let i=0;i<uv.count;i++) uv.setX(i,(uv.getX(i)+(x<0 ? 1 : 2))/4);
      }
      obj.position.set(x, y, 0);
      obj.castShadow=obj.receiveShadow=true;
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
      const uv=mesh.geometry.attributes.uv;
      for (let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)*5.1,uv.getY(i)*6.7);
      mesh.position.set(center, 1.94, 0);
      leaf.add(mesh);
      const hinge=frameBatch(leaf,fittings);
      for (const y of [.27,2.52]) {
        hinge.add([0,y-.09,-.055],[0,y+.09,-.055],.06,.06,0x939c95);
        hinge.add([0,y,-.048],[-sign*.17,y,-.048],.043,.03,0x536061);
      }
      const x=-sign*(GATE_HALF-.125);
      hinge.add([x,.72,-.12],[x,.97,-.12],.036,.036,0x243131);
      for (const y of [.72,.97]) hinge.add([x,y,-.12],[x,y,-.04],.036,.036,0x263336);
      hinge.finish();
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
    scene.add(makeEnclosure());
    const enamel=postMaterial();
    const cord=new T.MeshBasicMaterial({alphaMap:netTexture(),color:0xfffdf0,transparent:true,
      opacity:.94,side:T.DoubleSide,depthWrite:false});
    scene.add(makeGoal(0, 1, enamel, cord));
    scene.add(makeGoal(L, -1, enamel, cord));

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
  // Бедро, колено и наклон подошвы к газону в восьми фазах шага.
  // Между фазами — кубическая интерполяция с непрерывной скоростью.
  const gait = [
    [-.49,.28,-.09], [-.36,.63,0], [.02,.42,.18], [.39,.53,.85],
    [.33,1.15,1.39], [-.19,1.83,1.58], [-.86,1.48,.86], [-.91,.76,.14]
  ];
  function stridePose(leg,knee,foot,phase,amplitude) {
    const key = phase*4/Math.PI;
    const i = Math.floor(key), t = key-i;
    function curve(k) {
      const a = gait[(i+7)%8][k], b = gait[i%8][k];
      const c = gait[(i+1)%8][k], d = gait[(i+2)%8][k];
      return b + .5*t*(c-a + t*(2*a-5*b+4*c-d + t*(3*(b-c)+d-a)));
    }
    const hip = leg.rotation.x = lerp(-.10,curve(0),amplitude);
    const flex = knee.rotation.x = lerp(.20,curve(1),amplitude);
    const pitch = curve(2)*amplitude;
    foot.rotation.x = pitch-hip-flex;
    // Высота таза при опоре на пятку или носок.
    const tip = Math.sin(pitch) * (pitch > 0 ? .19 : -.06);
    return THIGH*Math.cos(hip) + SHIN*Math.cos(hip+flex) + .068*Math.cos(pitch) + tip;
  }

  // Приставной шаг. Координаты опоры храним в метрах относительно поля.
  // На газоне стопа неподвижна, а таз и колено движутся над ней.
  function keeperSteps(g, p, parts, dt, ball, blend) {
    const yaw = g.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
    const x = g.position.x, z = g.position.z;
    const vx = p.vx*S, vz = p.vz*S;
    const lateral = vx*c - vz*s, forward = vx*s + vz*c;
    const speed = Math.hypot(vx,vz);
    const rush = smooth((forward-2.95)/1.85);
    const near = 1-smooth((Math.hypot(ball.x-p.x,ball.z-p.z)-80)/580);
    const clock = sceneTime*3.8 + p.id;
    const danger = ball.owner?.team === p.team ? 0 : near;
    parts.alert = lerp(parts.alert ?? danger,danger,blend);
    const alert = parts.alert;
    const block = p.blockT>0 ? smooth((0.31-p.blockT)/0.09)*smooth(p.blockT/0.15) : 0;
    const width = 0.195 + 0.11*block + 0.09*alert + 0.035*Math.min(1,Math.abs(lateral));
    const duration = Math.max(0.095,0.205/(1+speed*0.39));
    const stance = 1-rush;
    if (stance < 0.01) { parts.steps = null; return; }
    let steps = parts.steps;
    if (!steps || Math.hypot(x-steps.x,z-steps.z)>0.8) {
      steps = parts.steps = { x, z, next: lateral < 0 ? -1 : 1,
        feet: [-1,1].map(sign => ({ sign, x:x+sign*width*c, z:z-sign*width*s, lift:0 })) };
    }
    steps.x = x; steps.z = z;
    let height = HIP - 0.035 - 0.14*block - 0.063*alert + 0.009*Math.sin(clock);
    let shift = 0;
    const stepInProgress = !!steps.swing;
    for (const f of steps.feet) {
      const fx = x + f.sign*width*c, fz = z - f.sign*width*s;
      const error = Math.hypot(f.x-fx,f.z-fz);
      if (!stepInProgress && !steps.swing && (error>0.075 || speed>0.38) &&
          (f.sign===steps.next || speed<0.18)) {
        steps.swing = f;
        f.age = 0; f.duration = duration;
        f.startX = f.x; f.startZ = f.z;
      }
      if (steps.swing===f) {
        f.age += dt;
        const u = Math.min(1,f.age/f.duration);
        const lead = (1.42-u)*f.duration;
        f.x = lerp(f.startX,fx+vx*lead,smooth(u));
        f.z = lerp(f.startZ,fz+vz*lead,smooth(u));
        f.lift = 4*u*(1-u)*Math.min(0.16,0.052+speed*0.034);
        shift = -f.sign*4*u*(1-u);
        if (u===1) { steps.swing = null; steps.next = -f.sign; }
      }
      f.side = ((f.x-x)*c-(f.z-z)*s)/g.scale.x - f.sign*0.099;
      f.front = ((f.x-x)*s+(f.z-z)*c)/g.scale.z;
      // Опускаем таз, чтобы даже на широком шаге не растягивать ногу.
      const reach = (THIGH+SHIN-0.007)**2 - f.side**2 - f.front**2;
      height = Math.min(height,Math.sqrt(Math.max(0.30,reach))+0.068+f.lift);
    }
    height += Math.abs(shift)*0.006;
    const sway = Math.sin(clock*1.35)*0.029 + shift*0.085;
    g.position.y = lerp(g.position.y,(height-HIP)*g.scale.y,stance);
    parts.upper.rotation.z = lerp(parts.upper.rotation.z,-sway-0.065*lateral,stance);
    parts.upper.rotation.x = lerp(parts.upper.rotation.x,0.10+0.21*alert+0.025*forward,stance);
    parts.head.rotation.x -= stance*(0.07+0.14*alert);
    for (const f of steps.feet) {
      const leg = f.sign < 0 ? parts.legL : parts.legR;
      const knee = f.sign < 0 ? parts.kneeL : parts.kneeR;
      const foot = f.sign < 0 ? parts.footL : parts.footR;
      const arm = f.sign < 0 ? parts.armL : parts.armR;
      const down = height - 0.068 - f.lift;
      const radius = Math.hypot(down,f.side);
      const cosKnee = (radius*radius + f.front*f.front - THIGH*THIGH - SHIN*SHIN)/(2*THIGH*SHIN);
      const flex = Math.acos(Math.max(-1,Math.min(1,cosKnee)));
      const hip = -Math.atan2(f.front,radius) - Math.atan2(SHIN*Math.sin(flex),THIGH+SHIN*Math.cos(flex));
      const tilt = Math.atan2(f.side,down);
      leg.rotation.order = "ZXY";
      foot.rotation.order = "XZY";
      leg.rotation.x = lerp(leg.rotation.x,hip,stance);
      leg.rotation.z = lerp(leg.rotation.z,tilt,stance);
      knee.rotation.x = lerp(knee.rotation.x,flex,stance);
      foot.rotation.x = lerp(foot.rotation.x,-hip-flex+f.lift*1.1,stance);
      foot.rotation.z = -tilt*stance;
      foot.rotation.y = f.sign*0.16*stance;
      const reach = Math.min(1,Math.max(0,f.sign*lateral*0.36));
      arm.rotation.z = lerp(arm.rotation.z,f.sign*(0.29+alert*0.44+reach*0.31+block*0.61)+sway,stance);
      arm.rotation.x = lerp(arm.rotation.x,-0.17-alert*0.35+0.08*Math.sin(clock+f.sign),stance);
      const elbow = arm.userData.elbow;
      elbow.rotation.x = lerp(elbow.rotation.x,-0.48-0.31*alert+0.14*f.sign*shift+block*0.64,stance);
    }
  }

  // Двухзвенная нога. Цель задаётся относительно таза в системе игрока.
  function plantLeg(leg,knee,foot,side,front,down,pitch,twist) {
    const radius = Math.hypot(down,side);
    const cosKnee = (radius*radius + front*front - THIGH*THIGH - SHIN*SHIN)/(2*THIGH*SHIN);
    const flex = Math.acos(Math.max(-1,Math.min(1,cosKnee)));
    const hip = -Math.atan2(front,radius) - Math.atan2(SHIN*Math.sin(flex),THIGH+SHIN*Math.cos(flex));
    const tilt = Math.atan2(side,down);
    leg.rotation.set(hip,0,tilt,"ZXY");
    knee.rotation.x = flex;
    foot.rotation.set(pitch-hip-flex,twist,-tilt,"XZY");
  }

  // Каденс задаёт симуляция. Во время опоры запоминаем точку на газоне,
  // в переносе пятка поднимается назад и колено выходит вперёд.
  function fieldSteps(g,p,ph,pace,ball,alpha,charge,dt) {
    const parts = g.userData.parts;
    const c = Math.cos(g.rotation.y), s = Math.sin(g.rotation.y);
    const speed = Math.hypot(p.vx,p.vz);
    const run = smooth(speed/100);
    const cycle = ph/(2*Math.PI);
    const length = cfg.strideLength(speed)*S;
    const stance = 0.43-0.23*Math.sqrt(pace);
    const range = length*stance;
    const reach = 0.45*range;
    const carry = ball.owner===p;
    const ankle = 0.069;
    const turn = Math.min(1,Math.abs(p.turnRate || 0)/11);
    const step = cycle*2%1;
    const bounce = Math.cos((step-stance)*2*Math.PI);
    let height = lerp(0.866,0.816-0.027*pace-0.043*bounce,run)-turn*0.04;
    const ballDX = (lerp(ball.prevX ?? ball.x,ball.x,alpha)-L/2)*S-g.position.x;
    const ballDZ = (lerp(ball.prevZ ?? ball.z,ball.z,alpha)-W/2)*S-g.position.z;
    const ballZ = (ballDX*s+ballDZ*c)/g.scale.z;
    const ballX = (ballDX*c-ballDZ*s)/g.scale.x;
    const ballY = lerp(ball.prevH ?? ball.h,ball.h,alpha)*S;
    const feet = parts.feet || (parts.feet = [
      { sign:-1,leg:parts.legL,knee:parts.kneeL,foot:parts.footL },
      { sign:1,leg:parts.legR,knee:parts.kneeR,foot:parts.footR }
    ]);
    if (carry && !parts.carry) {
      parts.trap = 0;
      parts.trapFoot = Math.sign(ballX) || 1;
    }
    parts.carry = carry;
    if (carry) parts.trap += dt;
    for (const f of feet) {
      const u = (cycle+(f.sign>0 ? 0.5 : 0))%1;
      const swing = Math.max(0,(u-stance)/(1-stance));
      const fold = Math.sin(Math.PI*swing);
      const heel = fold*fold*(1.22-0.58*swing);
      let front = (reach-range*Math.min(1,u/stance));
      if (swing>0) front += range*smooth((swing-0.19)/0.70);
      front = lerp(f.sign*0.055,front,run);
      let side = f.sign*(0.058-0.07*run+0.065*turn);
      let lift = run*(0.095+0.36*pace)*heel;
      let pitch = run*(0.3+0.94*pace)*heel;
      if (carry && u<stance) front = lerp(front,Math.min(reach,0.15+0.19*pace)-length*u,run);
      const planted = u<stance && speed>12 && (!p.strike || p.strike.chasing);
      if (planted) {
        if (!f.planted || u<f.phase || Math.hypot(g.position.x-f.x,g.position.z-f.z)>0.84) {
          const offset = (side+f.leg.position.x)*g.scale.x;
          f.x = g.position.x+c*offset+s*front;
          f.z = g.position.z-s*offset+c*front;
          f.yaw = g.rotation.y;
        }
        const x = f.x-g.position.x, z = f.z-g.position.z;
        side = (x*c-z*s)/g.scale.x-f.leg.position.x;
        front = (x*s+z*c)/g.scale.z;
      }
      f.planted = planted;
      f.phase = u;
      let twist = planted ? Math.max(-0.55,Math.min(0.55,f.yaw-g.rotation.y)) : f.sign*0.08;
      // Приём внутренней стороной и короткий толчок носком перед опорой.
      if (carry) {
        const trap = f.sign===parts.trapFoot ? smooth(parts.trap/0.045)*(1-smooth((parts.trap-0.055)/0.115)) : 0;
        const contact = (1-smooth((1-u)/0.14))*(1-smooth((ballZ-.72)/.16));
        const idle = (1-run)*(f.sign*ballX>=0 ? 1 : 0);
        const touch = Math.max(contact*run,trap,idle);
        const target = Math.min(.39,Math.max(-.24,ballZ-.331));
        front = lerp(front,target,touch);
        side = lerp(side,Math.max(-.24,Math.min(.24,ballX-f.leg.position.x)),touch);
        lift = lerp(lift,.026+Math.min(.35,ballY),touch);
        pitch = lerp(pitch,-0.06,touch);
        twist = lerp(twist,f.sign*trap*.48,touch);
      }
      const wind = p.strike?.chasing ? null : p.strike;
      if (wind && f.sign===wind.side) {
        const u = 1-wind.left/wind.duration;
        const back = Math.sin(Math.PI*u);
        front = lerp(front,.235,smooth(u*2))-.48*back;
        lift = lerp(lift,.05,smooth(u*2))+.21*back;
        pitch = 0.65*back;
        parts.upper.rotation.y += f.sign*back*0.29;
        parts.upper.rotation.x += 0.16*back;
        parts.upper.rotation.z += f.sign*0.19*back;
        const arm = f.sign>0 ? parts.armL : parts.armR;
        arm.rotation.z = -f.sign*(.19+.78*back);
      } else if (p.kickT>0 && f.sign===p.kickSide) {
        const t = 0.32-p.kickT;
        const weight = 1-smooth((t-.105)/.215);
        const follow = Math.sin(Math.PI*Math.min(1,t/.30))*(.45+.55*p.kickPower);
        const x = (p.kickX-L/2)*S-g.position.x, z = (p.kickZ-W/2)*S-g.position.z;
        const offset = Math.min(.33,Math.max(.15,x*s+z*c-.31));
        front = lerp(front,offset+.53*follow,weight);
        side = lerp(side,(p.kickDX*c-p.kickDZ*s)*.21*follow,weight);
        lift = lerp(lift,.044+.32*follow,weight);
        pitch = lerp(pitch,.29*follow,weight);
        parts.upper.rotation.y -= f.sign*follow*.42;
        parts.upper.rotation.x += .23*follow;
        parts.upper.rotation.z += f.sign*.18*follow;
        const arm = f.sign>0 ? parts.armL : parts.armR;
        arm.rotation.z = -f.sign*(.19+.81*follow);
      } else if ((wind && wind.side!==f.sign) || (p.kickT>0.20 && f.sign!==p.kickSide)) {
        // Опорная нога фиксируется рядом с мячом до конца маха.
        if (!f.support || Math.hypot(g.position.x-f.support.x,g.position.z-f.support.z)>.52) {
          const offset = f.sign*.14;
          f.support = { x:g.position.x+c*offset+s*.18,z:g.position.z-s*offset+c*.18 };
        }
        const x = f.support.x-g.position.x, z = f.support.z-g.position.z;
        const weight = wind ? smooth((wind.duration-wind.left)/.06) : smooth((p.kickT-.20)/.07);
        side = lerp(side,(x*c-z*s)/g.scale.x-f.leg.position.x,weight);
        front = lerp(front,(x*s+z*c)/g.scale.z,weight);
        lift *= 1-weight;
        pitch *= 1-weight;
      } else if (charge!=null && f.sign>0 && speed<50) {
        // При подготовке на месте ставим опорную ногу рядом с мячом.
        front -= 0.16*smooth(charge*2);
      }
      if (!wind && !(p.kickT>.20)) f.support = null;
      const max = (THIGH+SHIN-.004)**2 - front*front - side*side;
      height = Math.min(height,Math.sqrt(Math.max(.34,max))+ankle+lift);
      Object.assign(f,{side,front,lift,pitch,twist});
    }
    const contact = p.contact || 0;
    parts.brace = lerp(parts.brace || 0,p.brace ? 1 : 0,1-Math.exp(-14*dt));
    const brace = parts.brace;
    height -= .084*brace+.03*Math.abs(contact);
    parts.upper.rotation.z -= .24*contact;
    parts.upper.rotation.y += brace*.45;
    parts.upper.rotation.x += .24*brace;
    const a = p.tackle;
    const t = a?.t || 0;
    const slide = a?.slide ? smooth(t/.17)*(1-smooth((t-.53)/.38)) : 0;
    const poke = a && !a.slide ? smooth(t/.09)*(1-smooth((t-.15)/.21)) : 0;
    const extend = a?.slide ? smooth(t/.14)*(1-smooth((t-.48)/.25)) : poke;
    const side = a?.side || 1;
    const rise = a?.slide ? Math.sin(Math.PI*smooth((t-.55)/.34)) : 0;
    height = lerp(height-.14*poke,.175,slide);
    parts.upper.rotation.x = lerp(parts.upper.rotation.x+.31*poke,-.71,slide)+.57*rise;
    parts.upper.rotation.z += side*(.38*slide+.15*poke);
    parts.upper.rotation.y += side*(.29*poke+.32*slide);
    parts.head.rotation.x += slide*.47;
    for (const f of feet) {
      const arm = f.sign>0 ? parts.armL : parts.armR;
      const spread = Math.max(brace,Math.abs(contact),poke);
      arm.rotation.z = lerp(arm.rotation.z,-f.sign*.84,spread);
      arm.rotation.x = lerp(arm.rotation.x,f.sign===side ? 1.65 : -.64,slide);
      arm.rotation.z = lerp(arm.rotation.z,-f.sign*.73,slide);
      arm.userData.elbow.rotation.x = lerp(arm.userData.elbow.rotation.x,-.32,slide);
      f.side += f.sign*brace*.095;
      if (!a) continue;
      f.planted = false;
      const leading = f.sign===side;
      f.front = lerp(f.front,leading ? (a.slide ? .79 : .57) : (a.slide ? .32 : -.23),leading ? extend : slide+poke);
      f.side = lerp(f.side,leading ? 0 : f.sign*.19,slide+poke);
      f.lift = lerp(f.lift,leading ? .027 : 0,slide+poke);
      f.pitch = lerp(f.pitch,leading ? -1.03 : -.24,slide);
      f.twist = lerp(f.twist,f.sign*.53,slide);
    }
    g.position.y = (height-HIP)*g.scale.y;
    for (const f of feet)
      plantLeg(f.leg,f.knee,f.foot,f.side,f.front,height-ankle-f.lift,f.pitch,f.twist);
  }

  // Наклон вокруг таза в мировой плоскости импульса. Стопы при зацепе
  // отстают от корпуса, после приземления игрок опирается на руки и колено.
  function fallPose(g,p,parts) {
    const f=p.fall, t=f.t, land=.40-.12*f.force, duration=1.17+.28*f.force;
    const drop=smooth(t/land), rise=smooth((t-duration+.51)/.51);
    const prone=drop*(1-rise);
    const brace=Math.sin(Math.PI*rise);
    const impact=Math.max(0,t-land);
    const rebound=impact<.21 ? Math.sin(Math.PI*impact/.21)*.085*f.force : 0;
    const diff=f.yaw-g.rotation.y;
    const forward=Math.cos(diff), side=Math.sin(diff);
    const tilt=prone*(1.47-rebound);
    const axis=new T.Vector3(Math.cos(f.yaw),0,-Math.sin(f.yaw));
    const yaw=g.rotation.y;
    g.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(axis,tilt));
    const hips=new T.Vector3(0,HIP*g.scale.y,0).applyQuaternion(g.quaternion);
    g.position.x-=hips.x; g.position.z-=hips.z;
    g.position.y=lerp(HIP*g.scale.y,.235,prone)-hips.y+rebound-.13*brace;
    const reach=smooth(t/.16)*(1-rise);
    parts.upper.rotation.set(.13*brace+.11*prone*forward,.27*f.side*prone,.09*side*prone);
    parts.head.rotation.x=-.19*forward*prone;
    for (const sign of [-1,1]) {
      const leg=sign>0 ? parts.legR : parts.legL;
      const knee=sign>0 ? parts.kneeR : parts.kneeL;
      const foot=sign>0 ? parts.footR : parts.footL;
      const arm=sign>0 ? parts.armR : parts.armL;
      const lead=sign===f.side;
      const fold=(lead ? .72 : .34)*(f.trip ? 1 : .65)*prone;
      leg.rotation.set(-.12-.72*brace-.28*fold+.16*forward*prone,0,sign*.09-.10*side*prone);
      knee.rotation.x=.22+fold+1.23*brace;
      foot.rotation.set(-.14-.41*fold,0,0);
      arm.rotation.x=-reach*(1.48*forward+.12*sign)-.56*brace;
      arm.rotation.z=-sign*(.14+.68*reach);
      arm.userData.elbow.rotation.x=-.32-.93*prone;
    }
    // Не опускаем колено, пятку или носок под поверхность в момент подъёма.
    g.updateMatrixWorld(true);
    let floor=0;
    for (const foot of [parts.footL,parts.footR]) {
      const m=foot.matrixWorld.elements;
      floor=Math.min(floor,foot.parent.matrixWorld.elements[13]-.066,
        m[13]-.068*m[5]+Math.min(-.062*m[9],.19*m[9]));
    }
    g.position.y-=floor;
    parts.ring.visible=parts.shadow.visible=false;
    // Сохраняем исходный угол для следующего кадра, когда вращение снято.
    parts.fallYaw=yaw;
  }

  function updatePlayer(g, p, active, playing, cheering, dt, charge, intro, alpha, ball) {
    const parts = g.userData.parts;
    if (p.official) parts.armL.rotation.y=parts.armR.rotation.y=0;
    if (parts.fallYaw!=null) {
      g.rotation.set(0,parts.fallYaw,0,"YXZ");
      parts.fallYaw=null;
    }
    if (p.dive && !parts.preJump) {
      parts.preJumpY = g.position.y;
      parts.preJump = [parts.legL,parts.legR,parts.kneeL,parts.kneeR,parts.footL,parts.footR,
        parts.upper,parts.head,parts.armL,parts.armR,parts.armL.userData.elbow,
        parts.armR.userData.elbow].map(bone=>({bone,from:bone.quaternion.clone()}));
    }
    if (!p.dive) parts.preJump = null;
    const tx = (lerp(p.prevX ?? p.x,p.x,alpha) - L / 2) * S;
    const tz = (lerp(p.prevZ ?? p.z,p.z,alpha) - W / 2) * S;
    const ph = lerp(p.prevPhase ?? p.runPhase,p.runPhase,alpha);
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
    if (p.isGK || intro || !parts.oriented) {
      if (!p.dive) g.rotation.y += d * (intro || !parts.oriented ? 1 : blend);
    } else {
      const prev = p.prevYaw ?? yaw;
      const arc = Math.atan2(Math.sin(yaw-prev),Math.cos(yaw-prev));
      const target = prev + alpha*arc;
      const angle = Math.atan2(Math.sin(target-g.rotation.y),Math.cos(target-g.rotation.y));
      const limit = 16*dt;
      g.rotation.y += Math.max(-limit,Math.min(limit,angle));
    }
    parts.oriented = true;
    const lean = p.hands || p.dive ? 0 : pace;
    const idle = Math.max(0, 1 - pace*4);
    const ready = p.hands || p.dive ? 0 : idle * (p.isGK && playing ? 0.32 : 0.105);
    parts.upper.rotation.x = lean * 0.20 + ready * 0.72;
    parts.legL.rotation.z = -ready * 0.6;
    parts.legR.rotation.z = ready * 0.6;
    parts.footL.rotation.y = -0.15 * idle;
    parts.footR.rotation.y = 0.15 * idle;
    parts.upper.rotation.y = Math.sin(ph) * lean * 0.20;
    // Игрок без мяча поглядывает в сторону игры, не разворачивая весь корпус.
    const bearing = Math.atan2(ball.x-p.x,ball.z-p.z) - yaw;
    const look = !playing || ball.owner === p || p.dive ? 0 :
      Math.max(-.84,Math.min(.84,Math.atan2(Math.sin(bearing),Math.cos(bearing))));
    parts.look = lerp(parts.look || 0, look, 1-Math.exp(-5*dt));
    parts.head.rotation.y = parts.look - parts.upper.rotation.y * 0.75 + Math.sin(sceneTime * 1.6 + p.id) * 0.09;
    parts.head.rotation.x = -lean * 0.16 + 0.03*Math.sin(sceneTime * 2 + p.id);
    parts.footL.rotation.x = parts.footR.rotation.x = 0;
    parts.upper.rotation.z = intro ? 0 : Math.max(-0.2, Math.min(0.2, -d * lean * 0.28));

    if (!p.isGK) {
      const turn = Math.max(-1,Math.min(1,(p.turnRate || 0)/11));
      parts.upper.rotation.z = -turn*(0.10+0.19*pace);
      parts.upper.rotation.y += 0.26*turn;
      parts.head.rotation.y += 0.19*turn;
      if (ball.owner===p) parts.head.rotation.x += 0.16;
    }

    // Корень модели у стоп. При броске вращаем её вокруг таза, чтобы
    // длина тела не прибавлялась к рассчитанному перемещению дважды.
    const dive = p.dive;
    const guarding = p.isGK && playing && !cheering && !p.hands && !dive &&
      ball.owner !== p && !(p.kickT>0);
    if (!guarding && !(p.hands && !dive && p.holdT>0.28)) parts.steps = null;
    parts.footL.rotation.z = parts.footR.rotation.z = 0;
    parts.shadow.visible = !dive;
    const bend = p.hands ? -1.35 : dive ? -0.12 : -0.28 - 0.86 * Math.sqrt(pace);
    for (const arm of [parts.armL, parts.armR]) arm.userData.elbow.rotation.x = bend;
    if (p.hands && !dive) g.rotation.y += d*(1-blend)*0.28;
    if (dive) {
      const t = lerp(p.prevDive ?? dive.t,dive.t,alpha);
      const loadTime = dive.load || .07;
      // Разворот плеч начинается с толчка, а не мгновенно в первом кадре.
      g.rotation.y += d*smooth(t/0.125)*(1-Math.exp(-35*dt));
      const flight = Math.max(0,Math.min(1,(t-loadTime)/(0.5-loadTime)));
      const arc = 4*flight*(1-flight);
      const tuck = p.hands ? smooth(p.holdT/0.19) : 0;
      const extend = smooth(t/0.15) * (1-smooth((t-0.32)/0.23));
      const fall = dive.jump ? 0 : smooth((t-0.45*loadTime)/0.175)*(1-smooth((t-0.58)/0.47));
      const height = dive.jump ? 0.48 : Math.max(0.08,(dive.high-39)*0.018);
      // Перекат на бок оставляет мяч перед грудью, над газоном.
      const roll = (Math.sign(dive.z) || 1) * (p.team ? -1 : 1);
      parts.upper.rotation.y = roll * fall * 1.52;
      g.rotation.x = fall * (1.51 - Math.min(0.45,height*0.37)*arc);
      const offset = HIP*g.scale.y*Math.sin(g.rotation.x);
      g.position.x -= offset*Math.sin(g.rotation.y);
      g.position.z -= offset*Math.cos(g.rotation.y);
      const push = 1-smooth((t-loadTime*0.72)/(loadTime*0.86));
      const rise = dive.jump ? 0 : Math.sin(Math.PI*smooth((t-0.57)/0.48));
      g.position.y = height*arc + 0.27*fall - 0.145*push - 0.16*rise;
      const arms = lerp(-0.45, -2.97, extend);
      parts.armL.rotation.x = parts.armR.rotation.x = lerp(arms,-0.52,tuck);
      parts.armL.rotation.z = 0.13; parts.armR.rotation.z = -0.13;
      for (const arm of [parts.armL,parts.armR]) arm.userData.elbow.rotation.x = lerp(-0.12,-1.35,tuck);
      const load = 0.59*push + 0.61*rise;
      parts.legL.rotation.x = -0.23*arc-load;
      parts.legR.rotation.x = 0.14*arc-load*0.8;
      parts.kneeL.rotation.x = 0.62*arc+load*2;
      parts.kneeR.rotation.x = 0.34*arc+load*1.6;
      parts.upper.rotation.x = 0.29*rise + 0.32*push;
      // Сводим позу перед толчком с последним отрисованным шагом.
      const mix = smooth(t/loadTime);
      g.position.y = lerp(parts.preJumpY,g.position.y,mix);
      for (const pose of parts.preJump)
        pose.bone.quaternion.slerp(pose.from,1-mix);
      parts.ring.visible = false;
      return;
    }
    g.rotation.x = 0;

    if (cheering) {
      // Руки вверх: подняты и слегка покачиваются, ноги продолжают бежать
      const sway = Math.sin(sceneTime * 6 + p.id) * 0.18;
      parts.armL.rotation.x = lerp(parts.armL.rotation.x, -2.5 + sway, 0.2);
      parts.armR.rotation.x = lerp(parts.armR.rotation.x, -2.5 - sway, 0.2);
      parts.armL.rotation.z = lerp(parts.armL.rotation.z, 0.35, 0.2);
      parts.armR.rotation.z = lerp(parts.armR.rotation.z, -0.35, 0.2);
    } else {
      parts.armL.rotation.z = lerp(parts.armL.rotation.z, -0.14 - ready*.36, blend);
      parts.armR.rotation.z = lerp(parts.armR.rotation.z, 0.14 + ready*.36, blend);
    }
    if (moving) {
      const amp = Math.sqrt(pace);
      if (p.isGK) {
        const left = stridePose(parts.legL,parts.kneeL,parts.footL,ph,amp);
        const right = stridePose(parts.legR,parts.kneeR,parts.footR,ph+Math.PI,amp);
        g.position.y = Math.max(left,right,HIP-.058*pace) - HIP;
      }
      if (!cheering) {
        const swing = Math.cos(ph+.58)*amp*.74;
        parts.armL.rotation.x = .27*amp + swing;
        parts.armR.rotation.x = .27*amp - swing;
      }
    } else {
      const s = Math.sin(sceneTime * 2 + p.id) * 0.05;
      parts.legL.rotation.x = lerp(parts.legL.rotation.x, -ready - .053, blend);
      parts.legR.rotation.x = lerp(parts.legR.rotation.x, -ready + .053, blend);
      parts.kneeL.rotation.x = lerp(parts.kneeL.rotation.x, ready * 2, blend);
      parts.kneeR.rotation.x = lerp(parts.kneeR.rotation.x, ready * 2, blend);
      if (!cheering) {
        parts.armL.rotation.x = lerp(parts.armL.rotation.x, s, 0.15);
        parts.armR.rotation.x = lerp(parts.armR.rotation.x, -s, 0.15);
      }
      g.position.y = lerp(g.position.y, -0.49*ready*ready, blend);
    }
    if (guarding || (p.hands && p.holdT>0.28)) keeperSteps(g,p,parts,dt,ball,blend);
    if (!p.isGK) {
      fieldSteps(g,p,ph,pace,ball,alpha,p===active ? charge : null,dt);
    } else if (p.hands) {
      const scoop = Math.max(0, 1 - p.holdT / 0.28) * Math.max(0, 1 - p.catchHeight / 48);
      if (p.holdT<=0.28) {
        parts.legL.rotation.x = parts.legR.rotation.x = -0.88 * scoop;
        parts.kneeL.rotation.x = parts.kneeR.rotation.x = 1.76 * scoop;
        g.position.y = -0.27 * scoop;
      } else {
        parts.head.rotation.y += 0.42*Math.sin((p.holdT-0.28)*6);
      }
      parts.armL.rotation.x = parts.armR.rotation.x = -0.52 + 0.41 * scoop;
      parts.armL.userData.elbow.rotation.x = parts.armR.userData.elbow.rotation.x = -1.35 + 0.98 * scoop;
      parts.armL.rotation.z = 0.16; parts.armR.rotation.z = -0.16;
    } else if (p.parryT > 0 && !p.blockT) {
      parts.armL.rotation.x = parts.armR.rotation.x = -1.62;
      parts.armL.rotation.z = -0.35; parts.armR.rotation.z = 0.35;
    } else if (p.throwT > 0) {
      const swing = smooth(p.throwT/0.34);
      parts.armR.rotation.x = lerp(parts.armR.rotation.x,-1.74,swing);
      parts.armR.userData.elbow.rotation.x *= 1-swing;
      parts.upper.rotation.y -= 0.4*swing;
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
    if (p.fall) { fallPose(g,p,parts); return; }
    parts.shadow.position.y = .012 - g.position.y;
    parts.ring.position.y = .02 - g.position.y;
    parts.ring.visible = playing && active === p;
  }

  // Жесты накладываются после расчёта шага, не затрагивая опору ног.
  function gesture(arm,angle,spread,bend,weight) {
    arm.rotation.x=lerp(arm.rotation.x,angle,weight);
    arm.rotation.z=lerp(arm.rotation.z,spread,weight);
    const elbow=arm.userData.elbow;
    elbow.rotation.x=lerp(elbow.rotation.x,bend,weight);
  }

  function officiate(g,gs) {
    const b=g.userData.parts, r=gs.decision, o=gs.referee;
    const stopped=r && !r.ready;
    const t=stopped ? r.t : -1;
    const s=stopped ? r.signal ?? -1 : -1;
    const whistle=smooth(t/.12)*(1-smooth((t-.36)/.21));
    gesture(b.armL,-.78,-.32,-2.35,whistle);
    b.whistle.visible=whistle>.6;
    b.card.visible=!!gs.card && s<r.duration-.14;
    const target=stopped ? gs.players[r.player] : gs.ball;
    const angle=Math.atan2(target.x-o.x,target.z-o.z)-g.rotation.y;
    b.head.rotation.y=clampAngle(angle)*.8;
    b.head.rotation.x+=.12*whistle;
    if (!stopped || s<0) return;
    const end=1-smooth((s-r.duration+.43)/.39);
    const emphasis=smooth(s/.26)*end;
    b.upper.rotation.y+=.21*emphasis;
    if (r.card) {
      // К карману, затем вверх. При удалении после предупреждения достаём вторую карточку.
      const second=r.card==="second";
      const swap=second ? smooth((s-1.04)/.28)*(1-smooth((s-1.48)/.25)) : 0;
      const raise=smooth((s-.27)/.36)*(1-swap)*end;
      gesture(b.armR,-.19,-.45,-2.32,emphasis);
      gesture(b.armR,-3.02,.16,-.16,raise);
      gesture(b.armL,-.28,-.38,-.58,emphasis);
      b.head.rotation.x+=.23*(emphasis-raise);
      b.upper.rotation.z+=.08*raise;
      if (b.card.visible) {
        b.card.material.color.setHex(gs.card==="yellow" ? 0xffdf00 : 0xff1828);
        // Плоскость карточки развёрнута к камере, основание остаётся в ладони.
        b.card.parent.getWorldQuaternion(b.card.quaternion).invert();
        b.card.rotateZ(-.11);
        b.card.scale.setScalar(.68+.32*raise);
      }
    } else {
      // Направление штрафного или отметка пенальти.
      const dir=r.team ? -1 : 1;
      const hand=dir*Math.cos(g.rotation.y)>0 ? b.armR : b.armL;
      const vector=new T.Vector3(dir,r.penalty ? -.5 : .12,0);
      if (r.penalty) vector.set(((r.team ? 448 : L-448)-o.x)*S,-1.2,(W/2-o.z)*S);
      vector.normalize().applyQuaternion(b.upper.getWorldQuaternion(new T.Quaternion()).invert());
      hand.quaternion.slerp(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,-1,0),vector),emphasis);
      hand.userData.elbow.rotation.x*=1-emphasis;
    }
  }

  function clampAngle(a) {
    return Math.max(-1,Math.min(1,Math.atan2(Math.sin(a),Math.cos(a))));
  }

  function reactToFoul(g,p,gs) {
    const r=gs.decision;
    if (!r || r.ready || p.isGK || p.tackle || p.fall) return;
    const b=g.userData.parts, s=r.signal ?? -1;
    const distance=Math.hypot(p.x-r.x,p.z-r.z);
    const guilty=p.id===r.player, hurt=p.id===r.taker;
    if (!guilty && !hurt && distance>375) return;
    const facing=Math.atan2(gs.referee.x-p.x,gs.referee.z-p.z)-g.rotation.y;
    const finish=1-smooth((s-r.duration+.52)/.47);
    const start=guilty ? (r.slide ? .78 : .35) : hurt ? r.recovered ?? .22 : .39+.04*p.id;
    const w=smooth((r.t-start)/.35)*finish;
    b.head.rotation.y=lerp(b.head.rotation.y,clampAngle(facing),w);
    if (guilty) {
      const dismissal=r.card==="red" || r.card==="second";
      const resigned=smooth((s-(r.card==="second" ? 1.78 : .78))/.47);
      const argue=w*(1-resigned);
      const wave=Math.sin(r.t*7);
      gesture(b.armL,-.73+.16*wave,-.87,-.93, argue);
      gesture(b.armR,-.57-.13*wave,.9,-1.03, argue);
      b.head.rotation.y+=.27*Math.sin(r.t*11)*argue;
      b.head.rotation.x+=w*resigned*(dismissal ? .67 : .32);
      b.upper.rotation.x+=w*resigned*(dismissal ? .31 : .12);
      if (dismissal) gesture(b.armR,-1.6,.4,-1.12,w*resigned);
    } else if (hurt) {
      gesture(b.armL,-1.42,-.57,-.46,w);
      gesture(b.armR,-.32,.56,-.92,w);
      b.upper.rotation.y+=w*.29;
    } else {
      const appeal=w*(1-smooth((r.t-1.48)/.65));
      if (p.team===r.team) gesture(b.armR,-2.63,.37,-.34,appeal);
      else {
        gesture(b.armL,.24,-.62,-1.1,w);
        gesture(b.armR,.24,.62,-1.1,w);
        b.head.rotation.y+=.24*Math.sin(r.t*8)*w;
      }
    }
  }

  function incidentCamera(gs) {
    const r=gs.decision;
    if (!r || r.ready) return;
    const o=gs.referee, q=gs.players[r.player];
    const s=r.signal ?? -1;
    const close=smooth((r.t-.08)/.76)*(1-smooth((s-r.duration+.52)/.52));
    const gap=Math.hypot(o.x-q.x,o.z-q.z)*S;
    const arrived=1-smooth((gap-2.7)/6);
    const x=(lerp(r.x,(o.x+q.x)/2,arrived)-L/2)*S;
    const z=(lerp(r.z,(o.z+q.z)/2,arrived)-W/2)*S;
    const focus=new T.Vector3(x,1.24,z);
    const eye=new T.Vector3(x,lerp(8,2.38,arrived),z-lerp(11,5.25,arrived));
    // У ближнего борта смотрим изнутри поля, чтобы ограждение не закрыло жест.
    if (r.z<330) eye.z=z+(z-eye.z);
    const aim=new T.Vector3();
    camera.getWorldDirection(aim);
    aim.multiplyScalar(camera.position.distanceTo(focus)).add(camera.position);
    camera.position.lerp(eye,close);
    camera.lookAt(aim.lerp(focus,close));
  }

  // ---- Кадр ----
  function render(gs, dt) {
    if (!renderer) return;
    if (gs.state === "menu" && menuDrawn) return;
    sceneTime += dt;
    if (!playerMeshes.length) buildPlayers([...gs.players,gs.referee]);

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
    const official=playerMeshes[gs.referee.id];
    updatePlayer(official,gs.referee,null,false,false,dt,null,intro,gs.alpha,gs.ball);
    officiate(official,gs);
    for (const p of gs.players) {
      playerMeshes[p.id].visible=!p.off;
      if (p.off) continue;
      updatePlayer(playerMeshes[p.id], p, gs.active, gs.state === "playing",
                   gs.celebrating && p.team === gs.celebrateTeam, dt, gs.guide?.charge, intro, gs.alpha, gs.ball);
      if (gs.decision && !gs.decision.ready) playerMeshes[p.id].userData.parts.ring.visible=false;
      reactToFoul(playerMeshes[p.id],p,gs);
    }

    // Мяч
    const b = gs.ball;
    const bx = (lerp(b.prevX ?? b.x,b.x,gs.alpha) - L / 2) * S;
    const bz = (lerp(b.prevZ ?? b.z,b.z,gs.alpha) - W / 2) * S;
    const by = lerp(b.prevH ?? b.h,b.h,gs.alpha) * S;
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
    incidentCamera(gs);

    renderer.render(scene, camera);
  }

  return { init, resize, render, setCamera, getCamera, setLighting };
})();
