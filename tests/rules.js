// Playwright page.evaluate с отключённым requestAnimationFrame.
() => {
  const passed=[];
  function check(ok,label) {
    if (!ok) throw Error(label);
    passed.push(label);
  }
  function tick(n) { for(let i=0;i<n;i++) { F++; step(SIM_DT); } }
  function awaitRestart() {
    for (let i=0;decision && !decision.ready && i<720;i++) tick(1);
    if (decision && !decision.ready) throw Error("restart timeout");
  }
  beginMatch(); beginPlay();
  const p=players[3], q=players[8];
  function trip(speed) {
    q.x=p.x-44; q.z=p.z; q.vx=speed; q.dirx=1;
    q.tackle={slide:true,t:.14,dx:1,dz:0,speed,side:1};
    judgeDuels();
  }
  trip(290);
  check(decision?.card==="yellow" && !decision.penalty && p.fall,"rear slide");
  const x=p.x;
  tick(12);
  check(p.x>x && p.fall && p.vx<65,"momentum and friction");
  awaitRestart();
  check(decision.ready && !p.fall && q.yellow===1 && !q.off && ball.x===x,"restart at foul");
  beginPass(); releaseCharge("pass"); tick(8);
  check(!decision && stats[0].passes===1,"human free kick");
  kickoffReset(0);
  trip(310);
  check(decision.card==="second" && stats[1].yellow===2 && stats[1].red===1,"second yellow");
  awaitRestart();
  check(q.off && nearestFieldToBall(1)[0]!==q,"dismissal");
  kickoffReset(1);
  check(ball.owner && ball.owner!==q && !ball.owner.off,"replacement at centre");
  beginMatch(); beginPlay();
  check(!q.off && !q.yellow && !stats[1].red,"fresh match");
  p.x=PITCH_L-280;
  trip(412);
  check(decision.penalty && decision.card==="red","straight red in box");
  awaitRestart();
  check(q.off && ball.x===PITCH_L-448 && ball.z===PITCH_W/2,"penalty mark");
  beginPass(); check(!charge.action,"penalty shot only");
  keyHeld.add("arrowup"); beginShoot(); charge.t=.43; releaseCharge("shoot"); tick(7);
  keyHeld.clear();
  check(!decision && ball.vx>0 && ball.vz>0 && stats[0].shots===1,"aim penalty");
  beginMatch(); beginPlay();
  q.x=300;
  callFoul(p,q,0); awaitRestart();
  check(active.isGK && decision.penalty && decision.team===1,"defend penalty");
  keyHeld.add("arrowdown"); tick(105); keyHeld.clear();
  check(!decision && players[0].dive?.z<0 && ball.vx<0,"manual save direction");
  beginMatch(); beginPlay();
  p.x=PITCH_L-680;
  callFoul(q,p,0); awaitRestart();
  const wall=players.filter(o=>o.wall);
  check(wall.length===2 && wall.every(o=>dist(o,ball)>=235),"wall distance");
  Object.assign(ball,{owner:null,x:wall[0].x-10,z:wall[0].z,h:45,vx:700,vz:0,shotTeam:0});
  wallContact();
  check(ball.vx<0 && ball.lastTouch===wall[0],"wall deflection");
  kickoffReset(0);
  q.x=p.x+43; q.z=p.z; q.vx=-215;
  q.tackle={slide:true,t:.14,dx:-1,dz:0,side:1,speed:250};
  check(tackleContact(q),"first to ball");
  judgeDuels();
  check(!decision && p.fall,"legal trip after clean tackle");
  kickoffReset(0);
  q.x=p.x; q.z=p.z-28; q.vz=220;
  judgeDuels();
  check(!decision,"legal shoulder");
  q.x=p.x-28; q.z=p.z; q.vx=290; q.vz=0; q.dirx=1; q.dirz=0;
  judgeDuels();
  check(decision && !decision.card && p.fall,"push in back");
  beginMatch(); beginPlay();
  for (const id of [6,7,8]) {
    kickoffReset(0);
    callFoul(players[id],p,2);
    awaitRestart();
  }
  check(state==="over" && scoreYou===3 && scoreCpu===0 && stats[1].red===3,"minimum squad");
  return passed;
}
