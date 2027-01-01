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
      glueBall(SIM_DT);
      rotation = Math.max(rotation,Math.abs(Math.atan2(p.dirx*z-p.dirz*x,p.dirx*x+p.dirz*z)));
      if (i>=40 && i<110) {
        near = Math.min(near,dist(p,ball));
        far = Math.max(far,dist(p,ball));
      }
    }
    check(near<34 && far>near+6,"touch and release");
    check(rotation<0.23 && p.dirx<-.99 && p.vx<0,"controlled U-turn");
  }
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
