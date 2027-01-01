// Playwright page.evaluate с отключённым requestAnimationFrame.
() => {
  const passed = [];
  function check(condition,label) {
    if (!condition) throw Error(label);
    passed.push(label);
  }
  beginMatch();
  beginPlay();
  const p = ball.owner;
  const q = players.find(o=>o.team!==p.team && !o.isGK);
  function setup() {
    kickoffReset(0);
    Object.assign(q,{x:p.x+68,z:p.z,dirx:-1,dirz:0});
  }
  function advance(n) {
    for(let i=0;i<n && q.tackle;i++) {
      advanceTackle(q,SIM_DT);
      separatePlayers();
      if (tackleContact(q)) return true;
    }
    return false;
  }
  setup();
  doTackle(q);
  check(!advance(2) && ball.owner===p,"no immediate steal");
  check(advance(10) && !ball.owner && ball.lastTouch===q && ball.vx<0,"poke frees ball");
  resolvePossession(SIM_DT);
  check(!ball.owner && !tackleContact(q),"single contact and loose ball");
  setup();
  q.x=p.x-30; q.dirx=1;
  p.brace=true;
  doTackle(q,true);
  check(screened(q,p) && !advance(40) && ball.owner===p,"shield blocks rear slide");
  const push = brace=>{
    setup();
    p.brace=brace;
    q.x=p.x-25; q.dirx=1; q.vx=195;
    const start=p.x;
    separatePlayers();
    check(p.vx>0 && q.vx<195,"transfer momentum");
    return p.x-start;
  };
  check(push(true)<push(false)*.7,"brace resists pressure");
  setup();
  q.x=ball.x+112; q.vx=-SPEED;
  doTackle(q,true);
  check(advance(28) && ball.vx<-300 && ball.vh>0,"running slide clears ball");
  setup();
  q.z+=80;
  q.vx=-SPEED;
  ball.h=40;
  doTackle(q,true);
  const old=q.tackle;
  check(!advance(32) && q.tackle===old,"miss high ball");
  doTackle(q);
  check(q.tackle===old && !advance(26) && !q.tackle && q.recover>0,"recovery after miss");
  doTackle(q,true);
  check(!q.tackle,"cannot spam");
  setup();
  p.hands=true;
  doTackle(q,true);
  check(!q.tackle,"protected keeper");
  setup();
  q.x=p.x-38;
  keyHeld.add(" ");
  step(SIM_DT);
  check(p.brace && ball.owner===p,"hold space to shield");
  keyHeld.delete(" ");
  step(SIM_DT);
  check(!p.brace,"release shield");
  kickoffReset(1);
  step(SIM_DT);
  beginShoot();
  const tackler=active;
  step(SIM_DT);
  check(tackler.tackle?.slide,"defensive shoot triggers slide");
  return passed;
}
