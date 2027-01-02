// Playwright page.evaluate с отключённым requestAnimationFrame.
() => {
  const passed=[];
  function check(ok,label) {
    if (!ok) throw Error(label);
    passed.push(label);
  }
  beginMatch(); beginPlay();
  const p=players[3], q=players[8];
  function duel(x,z,vx,vz,dirx,dirz,tackle=null) {
    kickoffReset(0);
    Object.assign(p,{x:1200,z:800,vx:0,vz:0,dirx:1,dirz:0});
    Object.assign(q,{x:p.x+x,z:p.z+z,vx,vz,dirx,dirz,tackle});
    Object.assign(ball,{owner:p,x:p.x+24,z:p.z});
    judgeDuels();
  }
  duel(-28,0,187,0,1,0);
  check(!decision && !p.fall,"normal rear contact");
  duel(28,0,-375,0,-1,0);
  check(!decision && !p.fall,"head-on sprint contact");
  duel(0,-28,0,375,0,1);
  check(!decision && !p.fall,"hard shoulder contact");
  duel(-28,0,290,0,1,0);
  check(!!decision && !!p.fall,"strong directed rear push");
  duel(-28,0,100,0,1,0,{slide:false,t:.14,dx:1,dz:0,side:1,speed:180});
  check(!decision && !p.fall,"gentle standing tackle");
  duel(-28,0,30,0,1,0,{slide:true,t:.14,dx:1,dz:0,side:1,speed:180});
  check(!decision && !p.fall,"slow slide contact");
  function receive(dx,dz,vx,vz,h=0,shotTeam=null,input={x:0,z:0}) {
    kickoffReset(0);
    Object.assign(p,{x:1200,z:800,vx:0,vz:0,dirx:1,dirz:0});
    Object.assign(ball,{owner:null,receiver:p,lastTouch:null,x:p.x+dx,z:p.z+dz,
      vx,vz,h,shotTeam,returnDelay:0});
    const old={x:p.x,z:p.z}, ballOld={x:ball.x,z:ball.z};
    assistReceive(p,input,SIM_DT);
    check(dist(ball,ballOld)===0 && !ball.owner,"ball itself unchanged");
    return dist(p,old);
  }
  check(receive(-42,42,400,0)>0,"near incoming pass assisted");
  check(receive(-42,42,400,0)<=RECEIVE_ASSIST_SPEED*SIM_DT+1e-6,"bounded step");
  check(receive(-120,0,400,0)===0,"no long range pull");
  check(receive(-42,42,-400,0)===0,"no retreating ball pull");
  check(receive(-42,42,400,0,40)===0,"no high ball pull");
  check(receive(-42,42,400,0,0,1)===0,"no shot pull");
  check(receive(-42,42,400,0,0,null,{x:0,z:-1})===0,"opposite input overrides");
  function almostMiss(speed) {
    kickoffReset(0);
    for (const o of players) Object.assign(o,{x:200,z:200,vx:0,vz:0});
    Object.assign(p,{x:1200,z:800,dirx:1,dirz:0});
    Object.assign(ball,{owner:null,receiver:p,lastTouch:null,x:p.x-40,z:p.z+48,
      vx:250,vz:0,h:0,vh:0,spin:0,shotTeam:null,returnDelay:0,cooldown:0});
    const old=RECEIVE_ASSIST_SPEED;
    RECEIVE_ASSIST_SPEED=speed;
    for (let i=0;i<24 && !ball.owner;i++) {
      assistReceive(p,{x:0,z:0},SIM_DT);
      updateFreeBall(SIM_DT);
      resolvePossession(SIM_DT);
    }
    RECEIVE_ASSIST_SPEED=old;
    return ball.owner===p;
  }
  check(!almostMiss(0) && almostMiss(RECEIVE_ASSIST_SPEED),"nudge catches a narrow miss");
  return passed;
}
