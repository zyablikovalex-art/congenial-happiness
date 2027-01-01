// Playwright page.evaluate, с остановленным requestAnimationFrame.
() => {
  const passed = [];
  function check(condition,label) {
    if (!condition) throw new Error(label);
    passed.push(label);
  }
  beginMatch();
  beginPlay();
  const p = ball.owner;
  for (const speed of [SPEED,SPRINT]) {
    kickoffReset(0);
    let far = 0, near = Infinity, rotation = 0;
    for (let i=0; i<150; i++) {
      const x = p.dirx, z = p.dirz;
      moveActor(p,i<110 ? 1 : -1,0,speed,SIM_DT);
      p.controlT += SIM_DT;
      if (ball.owner) controlBall(SIM_DT); else updateFreeBall(SIM_DT);
      rotation = Math.max(rotation,Math.abs(Math.atan2(p.dirx*z-p.dirz*x,p.dirx*x+p.dirz*z)));
      if (i>=40 && i<110) {
        near = Math.min(near,dist(p,ball));
        far = Math.max(far,dist(p,ball));
      }
    }
    check(near<34 && far>near+6,"touch and release");
    check(rotation<0.23 && p.dirx<-.99 && p.vx<0,"controlled U-turn");
  }
  // Изолированный коридор. Проверяем прокат независимо от решений ИИ.
  function runOut(speed) {
    kickoffReset(0);
    p.runPhase = 0;
    let peak = 0;
    for (let i=0; i<120; i++) {
      moveActor(p,1,0,speed,SIM_DT);
      controlBall(SIM_DT);
      if (ball.owner!==p) throw Error("lost on straight run");
      peak = Math.max(peak,dist(p,ball));
    }
    return peak;
  }
  const jog = runOut(SPEED);
  for (let i=0; i<40; i++) {
    moveActor(p,0,0,SPEED,SIM_DT);
    controlBall(SIM_DT);
  }
  check(ball.owner===p && hyp(ball.vx,ball.vz)<1,"trap on stop");
  check(runOut(SPRINT)>jog+16 && dist(p,ball)>CTRL_R,"long sprint touch");
  const free = {...ball};
  for (let i=0; i<15 && ball.owner; i++) {
    advanceFlight(free,SIM_DT);
    moveActor(p,-1,0,SPRINT,SIM_DT);
    controlBall(SIM_DT);
  }
  check(!ball.owner && ball.vx>0 && dist(ball,free)<1e-5,"inertia on lost turn");
  resolvePossession(SIM_DT);
  check(!ball.owner,"no instant recovery");
  runOut(SPRINT);
  const marker = players.find(q=>q.team!==p.team && !q.isGK);
  marker.x = ball.x+15; marker.z = ball.z;
  resolvePossession(SIM_DT);
  check(ball.owner===marker,"intercept exposed ball");
  runOut(SPRINT);
  prepareStrike(p,"shoot",0.7);
  check(p.strike.chasing,"close gap before winding up");
  for (let i=0; i<90 && p.strike; i++) step(SIM_DT);
  check(p.kickT>0 && hyp(p.kickX-p.x,p.kickZ-p.z)<CTRL_R,"shot within reach");

  for (const type of ["pass","lob","shoot"]) {
    kickoffReset(0);
    prepareStrike(p,type,0.6);
    step(SIM_DT);
    check(p.strike && ball.owner===p,"windup "+type);
    for(let i=0; i<7; i++) step(SIM_DT);
    check(!p.strike && p.kickT>0 && !ball.owner && ball.vx>0,"release "+type);
  }
  kickoffReset(0);
  prepareStrike(p,"shoot",1);
  ball.owner = players[7];
  finishStrike(p,0.2);
  check(!p.strike && !p.kickT && ball.owner===players[7],"cancel on dispossession");
  for (const jump of [false,true]) {
    const keeper = players[0];
    kickoffReset(0);
    launchSave(keeper,jump?0:95,90,.27,jump);
    const start = keeper.z;
    advanceDive(keeper,0.02);
    check(Math.abs(keeper.z-start)<2 && keeper.dive.load>0.02,"gradual takeoff");
    advanceDive(keeper,0.21);
    check(jump ? keeper.z===start : keeper.z>start+20,"flight direction");
    advanceDive(keeper,1);
    check(!keeper.dive && keeper.vz===0,"landing");
  }
  return passed;
}
