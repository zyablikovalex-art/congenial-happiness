"use strict";

// Решение принимает хост на фиксированном такте. В снимке только номера игроков.
let decision = null;
const shirt = p => [1,4,6,9,10][p.id%5];

function knockDown(p, nx, nz, speed, trip) {
  if (p.isGK || p.off || p.fall) return;
  // Зацеп стопы сохраняет инерцию корпуса, плечо добавляет поперечный импульс.
  p.vx = p.vx*.72 + nx*speed*(trip ? .22 : .54);
  p.vz = p.vz*.72 + nz*speed*(trip ? .22 : .54);
  const v = hyp(p.vx,p.vz);
  const x = v>25 ? p.vx/v : nx, z = v>25 ? p.vz/v : nz;
  p.fall = { t:0, trip, yaw:Math.atan2(x,z), force:clamp(speed/320,.32,1),
    side:Math.sign(x*p.dirz-z*p.dirx) || 1 };
  p.tackle = p.strike = null;
  p.brace = false; p.turnRate = 0;
}

function advanceFall(p,dt) {
  const f = p.fall;
  f.t += dt;
  const speed = hyp(p.vx,p.vz);
  const friction = f.t<.19 ? 115 : 430;
  const k = Math.max(0,1-friction*dt/(speed||1))*Math.exp(-dt*1.35);
  p.vx *= k; p.vz *= k;
  p.x += p.vx*dt; p.z += p.vz*dt;
  clampInsideBoards(p,PLR_R);
  if (f.t>1.17+.28*f.force) p.fall = null;
}

function callFoul(offender,victim,severity) {
  if (decision || offender.off) return;
  const record = stats[offender.team];
  record.fouls++;
  let card = "";
  if (severity>=2) card="red";
  else if (severity>=1) {
    record.yellow++;
    card = ++offender.yellow===2 ? "second" : "yellow";
  }
  if (card==="red" || card==="second") record.red++;
  decision = { team:victim.team, player:offender.id, taker:victim.id,
    penalty:inKeeperArea(offender.team,victim), card, x:victim.x, z:victim.z, t:0, ready:false };
  ball.owner = ball.carrier = ball.receiver = ball.shotTeam = ball.backPassTeam = null;
  resetCharge();
  MatchAudio.whistle();
}

// Проверяем попадание в опорную ногу и удар плечом до разведения моделей.
// При чистом выбивании соперник может споткнуться без свистка.
function judgeDuels() {
  if (decision || ball.owner?.hands) return;
  for (const p of players) {
    if (p.isGK || isFrozen(p)) continue;
    const a = p.tackle;
    if (a && (a.judged || a.t<.065 || a.t>(a.slide ? .50 : .20))) continue;
    for (const q of players) {
      if (q.team===p.team || q.isGK || q.tackle || isFrozen(q)) continue;
      const dx=q.x-p.x, dz=q.z-p.z, d=hyp(dx,dz)||1;
      if (d>53) continue;
      const nx=dx/d, nz=dz/d;
      const push=p.vx*nx+p.vz*nz;
      const closing=push-q.vx*nx-q.vz*nz;
      const behind=nx*q.dirx+nz*q.dirz>.53;
      const side=Math.abs(nx*q.dirz-nz*q.dirx);
      const near=dist(q,ball)<125 || q===ball.lastTouch && ball.returnDelay>0;
      if (a) {
        const front=dx*p.dirx+dz*p.dirz;
        const lateral=dx*p.dirz-dz*p.dirx-a.side*5;
        if (front<0 || front>(a.slide ? 51 : 34) || Math.abs(lateral)>16 ||
            (!a.slide && (!near || closing<75)) || (closing<10 && d>31)) continue;
        a.judged=true;
        const impact=Math.max(push,closing*.60,0);
        const dangerous=a.slide && behind && a.speed>392 && impact>245;
        if (a.hit && !dangerous) {
          if (a.slide && impact>200) knockDown(q,nx,nz,impact,true);
          break;
        }
        if (!a.slide && !behind && push<100) break;
        const reckless=a.slide ? behind || impact>250 || !near : behind && closing>185;
        const severity=dangerous ? 2 : reckless ? 1 : 0;
        callFoul(p,q,severity);
        if (a.slide || impact>150) knockDown(q,nx,nz,impact,true);
        return;
      }
      if (!near || q!==ball.owner || d>PLR_R*1.94 || push<170 || closing<185) continue;
      // Равная борьба плечом разрешена. Толчок в спину и таран на спринте — фол.
      if ((behind && push>205) || (push>300 && closing>290 && side<.85)) {
        callFoul(p,q,push>330 || closing>420 ? 1 : 0);
        knockDown(q,nx,nz,closing,false);
        return;
      }
      if (side>.85 && closing>265 && !q.brace && hyp(q.vx,q.vz)>145) {
        knockDown(q,nx,nz,closing,false);
        ball.owner=ball.carrier=null; ball.cooldown=.07;
        return;
      }
    }
  }
}

function placeRestart(r) {
  const offender=players[r.player];
  if (r.card==="red" || r.card==="second") offender.off=true;
  // Если осталось меньше трёх футболистов, продолжать матч некому.
  if (stats[offender.team].red>=3) {
    scoreYou=r.team===0 ? 3 : 0;
    scoreCpu=r.team===1 ? 3 : 0;
    updateScoreHud();
    endMatch();
    return;
  }
  const dir=r.team ? -1 : 1, gx=r.team ? 0 : PITCH_L, mid=PITCH_W/2;
  const kicker=players[r.taker];
  const keeper=players.find(p=>p.isGK && p.team!==r.team);
  const x=r.penalty ? gx-dir*448 : r.x, z=r.penalty ? mid : r.z;
  const range=hyp(gx-x,mid-z)||1, ux=(gx-x)/range, uz=(mid-z)/range;
  Object.assign(ball,{x,z,h:0,vx:0,vz:0,vh:0,spin:0,cooldown:0,returnDelay:0,
    owner:kicker,lastTouch:kicker,lastTeam:r.team});
  let wall=0, row=0;
  for (const p of players) {
    if (p.off) continue;
    Object.assign(p,{vx:0,vz:0,turnRate:0,controlT:0,contact:0,brace:false,fall:null,
      strike:null,tackle:null,dive:null,hands:false,kickT:0,blockT:0,reaction:0,saveDelay:0,wall:0});
    if (p===kicker) {
      p.x=x-27*ux; p.z=z-27*uz;
    } else if (p===keeper) {
      p.x=gx-dir*PLR_R; p.z=mid;
    } else if (r.penalty && !p.isGK) {
      p.x=x-dir*(255+70*(row%2)); p.z=mid+(row-3)*103; row++;
    } else if (!r.penalty && !p.isGK && p.team!==r.team && wall<2 && range<1100) {
      const offset=wall++ ? 17 : -17;
      p.x=x+ux*240-uz*offset; p.z=z+uz*240+ux*offset; p.wall=.54;
    } else if (dist(p,ball)<(p.team===r.team ? 88 : 235)) {
      p.x=x-dir*255; p.z=z+(row++%2 ? 110 : -110);
    }
    clampInsideBoards(p,PLR_R);
    const d=dist(p,ball);
    p.dirx=d ? (x-p.x)/d : dir; p.dirz=d ? (z-p.z)/d : 0;
  }
  activeOf[r.team]=kicker; activeOf[1-r.team]=r.penalty ? keeper : nearestFieldToBall(1-r.team)[0];
  active=activeOf[myTeam];
  r.ready=true; r.t=0;
  resetCharge(); rememberPose();
  MatchAudio.whistle();
}

function stepRestart(dt) {
  const r=decision;
  r.t+=dt;
  const actions=(r.team===myTeam ? actionQueue : remote.queue).slice();
  actionQueue.length=remote.queue.length=0;
  if (!r.ready) {
    for (const p of players) {
      if (p.fall) advanceFall(p,dt);
      else if (p.tackle) advanceTackle(p,dt);
      else {
        p.vx*=Math.exp(-11*dt); p.vz*=Math.exp(-11*dt);
        p.x+=p.vx*dt; p.z+=p.vz*dt; clampInsideBoards(p,PLR_R);
      }
    }
    advanceFlight(ball,dt); bounceOffBoards();
    ball.vx*=Math.exp(-5*dt); ball.vz*=Math.exp(-5*dt);
    if (r.t>1.85) placeRestart(r);
  } else {
    const p=players[r.taker];
    const human=isHumanTeam(r.team);
    if (charge.action && p===active) {
      charge.t=Math.min(CHARGE_TIME,charge.t+dt);
      showPowerBar(charge.action,charge.t/CHARGE_TIME);
    }
    const action=actions.find(a=>a.type==="shoot" || !r.penalty && ["pass","lob"].includes(a.type));
    if (human && action) prepareStrike(p,action.type,action.power);
    if (!p.strike && r.t>(human ? 8 : 1.65)) {
      const shoot=r.penalty || Math.abs(ball.x-(p.team ? 0 : PITCH_L))<1000;
      prepareStrike(p,shoot ? "shoot" : "pass",shoot ? .62+.15*nrand(F) : .81);
    }
    if (p.strike) {
      turnRunner(p,p.strike.dx,p.strike.dz,dt);
      finishStrike(p,dt);
      if (!ball.owner) {
        if (r.penalty) {
          const g=activeOf[1-r.team];
          const side=isHumanTeam(g.team) ? inputVectorFor(g).z : nrand(F*.29)>.5 ? 1 : -1;
          if (Math.abs(side)>.25) launchSave(g,Math.sign(side)*129,54,.36,false);
          else g.reaction=.48;
        }
        decision=null; resetCharge();
      }
    }
  }
  followCamera(dt);
  if (netMode==="host") maybeSendSnapshot(dt);
}

// Игроки стенки могут заблокировать низкий удар до обычного подбора мяча.
function wallContact() {
  if (ball.h>87 || ball.owner || ball.shotTeam==null) return;
  for (const p of players) {
    if (!(p.wall>0) || p.off || p.team===ball.shotTeam) continue;
    const dx=ball.x-p.x, dz=ball.z-p.z, d=hyp(dx,dz)||1;
    const normal=(dx*ball.vx+dz*ball.vz)/d;
    if (d>PLR_R+BALL_R || normal>=0) continue;
    ball.vx=.47*(ball.vx-2*normal*dx/d); ball.vz=.47*(ball.vz-2*normal*dz/d);
    ball.vh=55; ball.spin=0; ball.shotTeam=null; ball.lastTeam=p.team; ball.lastTouch=p;
    ball.cooldown=.09; MatchAudio.hit(340);
    break;
  }
}

const refPanel=document.getElementById("referee");
function showDecision() {
  const r=decision;
  refPanel.hidden=!r || state!=="playing";
  const mode=refPanel.hidden ? "" : !r.ready || r.team!==myTeam ? "wait" : r.penalty ? "penalty" : "free";
  if (el.gamepad.dataset.restart!==mode) el.gamepad.dataset.restart=mode;
  if (refPanel.hidden) return;
  const mine=r.team===myTeam;
  const title=r.penalty ? "Пенальти" : "Штрафной";
  const name=mine ? "Соперник" : "Ваша команда";
  const badge={yellow:"Жёлтая",second:"Вторая жёлтая · удаление",red:"Красная · удаление"};
  const headline=r.ready ? title+" · "+(mine ? "ваш удар" : "бьёт соперник") : "Фол · "+title.toLowerCase();
  const touch=matchMedia("(any-pointer: coarse)").matches;
  const shootHint=touch ? "Стик ↑ ↓ · Удар" : "↑ ↓ угол · D удар";
  const freeHint=touch ? "Удар · Пас · Навес" : "D удар · S пас · A навес";
  const advice=mine ? (r.penalty ? shootHint : freeHint) :
    (r.penalty ? "Удерживай ↑ или ↓ для прыжка вратаря" : "Мяч в игре после удара");
  const detail=r.ready ? advice+(mine ? " · "+Math.ceil(Math.max(0,8-r.t))+" с" : "") :
    name+" №"+shirt(players[r.player])+(r.card ? " · "+badge[r.card] : "");
  if (refPanel.dataset.card!==(r.ready ? "" : r.card)) refPanel.dataset.card=r.ready ? "" : r.card;
  const titleNode=refPanel.querySelector("b"), detailNode=refPanel.querySelector("small");
  if (titleNode.textContent!==headline) titleNode.textContent=headline;
  if (detailNode.textContent!==detail) detailNode.textContent=detail;
}
