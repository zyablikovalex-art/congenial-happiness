// Playwright page.evaluate с отключённым requestAnimationFrame.
() => {
  const passed=[];
  function check(condition,label) {
    if (!condition) throw Error(label);
    passed.push(label);
  }
  beginMatch(); beginPlay();
  const v=players[3], q=players[8];
  check(players.length===10 && !players.includes(referee),"neutral official");
  const phase=referee.runPhase;
  for(let i=0;i<180;i++) {
    v.x+=3;
    trackPlay(SIM_DT);
  }
  check(referee.runPhase>phase && referee.x>PITCH_L/2 && dist(v,referee)>100,"follow play");
  for (const [x,z,prior,severity,expected] of [
    [1500,930,0,0,""],[710,280,0,1,"yellow"],[2790,980,0,2,"red"],
    [1300,1840,1,1,"yellow red"]
  ]) {
    beginMatch(); beginPlay();
    Object.assign(v,{x,z});
    Object.assign(q,{x:x+52,z,yellow:prior});
    callFoul(q,v,severity);
    const cards=[];
    let early=false, once=false;
    for (let i=0;i<650 && !decision.ready;i++) {
      step(SIM_DT);
      const color=visibleCard(decision);
      if (color && cards.at(-1)!==color) cards.push(color);
      if (color && (q.off || dist(referee,q)>158)) early=true;
      if (decision.signal>.55 && !decision.ready && !once) {
        once=true;
        const towards=(q.x-referee.x)*referee.dirx+(q.z-referee.z)*referee.dirz;
        check(towards>dist(q,referee)*.85,"face offender");
      }
    }
    check(once && !early && decision.ready && !visibleCard(decision),"approach before signal");
    check(cards.join(" ")===expected,"card order "+(expected||"no card"));
    check(!!q.off===expected.includes("red"),"dismiss after signal");
  }
  return passed;
}
