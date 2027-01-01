// Проверки в изолированной вкладке игры с остановленным requestAnimationFrame.
// Запуск из Playwright через page.evaluate с содержимым этого файла.
() => {
  const passed = [];
  function check(condition, label) {
    if (!condition) throw new Error(label);
    passed.push(label);
  }

  beginMatch();
  beginPlay();
  autoPlay = true;
  for (const team of [0, 1]) {
    const dir = team ? -1 : 1;
    const goal = team ? PITCH_L : 0;
    const z = PITCH_W/2;
    const keeper = players.find(p => p.isGK && p.team === team);
    const attacker = players.find(p => !p.isGK && p.team !== team);
    const defender = players.find(p => !p.isGK && p.team === team);
    function setup(depth, side, height, speed) {
      kickoffReset(team);
      Object.assign(keeper, { x:goal+65*dir, z });
      Object.assign(ball, { x:goal+depth*dir, z:z+side, h:height,
        vx:-speed*dir, owner:null, lastTouch:attacker, cooldown:0 });
    }

    setup(90,0,45,620);
    check(keeperContact() && keeper.hands, "chest catch");
    doTackle(attacker);
    check(ball.owner === keeper, "protected catch");

    setup(90,-10,30,1300);
    ball.shotTeam = 1-team;
    const saves = stats[team].saves;
    check(keeperContact() && !ball.owner && ball.vx*dir > 0 && ball.vz < 0, "wide parry");
    check(!keeperContact() && stats[team].saves === saves+1, "one save per shot");

    Object.assign(ball,{vx:-450*dir,vz:0,vh:0,shotTeam:1-team});
    check(!keeperContact(), "cannot immediately save a follow-up");
    keeper.saveDelay = 0;
    check(keeperContact() && keeper.hands, "follow-up after recovery");

    setup(65,0,100,620);
    check(!keeperContact(), "cannot reach overhead at rest");
    launchSave(keeper,0,100,0.22,true);
    advanceDive(keeper,0.22);
    check(keeperContact() && keeper.hands, "jump catch");

    setup(65,0,30,0);
    launchSave(keeper,90,35,0.23,false);
    advanceDive(keeper,0.2);
    check(keeperReach(keeper,0,-50) === null, "wrong side of dive");
    ball.x = keeper.x;
    ball.z = keeper.z+35;
    check(keeperContact() && keeper.hands, "diving catch");
    const start = keeper.z;
    holdSave(keeper,0.12);
    check(keeper.z>start && ball.owner===keeper, "momentum after catch");
    holdSave(keeper,0.8);
    check(!keeper.dive && keeper.hands, "recovery");

    setup(440,390,0,0);
    ball.owner = attacker;
    for (let i=0; i<90; i++) gkControl(keeper,SIM_DT);
    check(keeper.z>z && keeper.z<MOUTH_HI && keeper.dirx*dir>0, "near post positioning");

    setup(730,0,0,0);
    ball.owner = attacker;
    attacker.vx = -dir*230;
    for (let i=0; i<70; i++) {
      ball.x -= dir*230*SIM_DT;
      attacker.x = ball.x + 25*dir; attacker.z = z;
      gkControl(keeper,SIM_DT);
    }
    check(keeper.committed && (keeper.x-goal)*dir>190, "early breakaway rush");
    defender.x = attacker.x-80*dir; defender.z = z;
    gkControl(keeper,SIM_DT);
    check(!keeper.committed, "defender covers the shot");

    setup(170,0,0,0);
    ball.owner = attacker;
    doShoot(attacker,0.65);
    check(keeper.blockT>0 && !keeper.dive, "close range spread");
    keeper.blockT = 0.19;
    Object.assign(ball,{x:keeper.x+6*dir,z:z+38,h:20});
    check(keeperContact() && !keeper.hands, "block with extended arm");

    setup(130,0,0,0);
    ball.owner = attacker;
    attacker.x = ball.x + 52*dir;
    attacker.z = z;
    gkControl(keeper,SIM_DT);
    check(keeper.dive && keeper.dive.x*dir>0, "smother long touch");

    setup(155,-400,92,15);
    ball.vz = 550; ball.vh = 100;
    for (let i=0; i<75 && !keeper.hands; i++) {
      gkControl(keeper,SIM_DT);
      for (let j=0; j<2; j++) {
        updateFreeBall(SIM_DT/2);
        if (keeperContact()) break;
      }
    }
    check(keeper.hands, "intercept cross");

    setup(260,0,0,0);
    defender.x = ball.x + 25*dir; defender.z = z;
    ball.owner = defender;
    doPass(defender,0.6,keeper);
    for (let i=0; i<55 && !ball.owner; i++) step(SIM_DT);
    check(ball.owner === keeper && !keeper.hands, "back pass controlled with feet");

    setup(480,0,0,0);
    keeper.x = ball.x;
    check(!keeperContact(), "outside penalty area");
  }
  return passed;
}
