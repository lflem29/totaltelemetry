// Synthetic preview so the beta package contains no recorded driver data.
const demo = [{
  game:'LMU',track:'Sample circuit',car:'Example car',lap:1,duration:60,
  samples:Array.from({length:601},(_,index) => {
    const angle = index * Math.PI / 300;
    return [index / 10, Math.cos(angle) * 320, 5 * Math.sin(2 * angle),
      Math.sin(angle) * 240, 110 + 15 * Math.cos(2 * angle), 75, 0];
  })
}];
