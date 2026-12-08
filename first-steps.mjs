// DH Trails — «Tus primeros pasos»: the three steps at the top of Inicio for a rider who is starting (their
// first run, a friend, a look at the rankings). Each one is ticked when it is done, and the card goes away
// with the three, or when the rider hides it.

// Set by every Rankings page (app-shell.mjs): the third step is to have looked at them.
export const RANKINGS_SEEN = 'dh-rankings-vistos';

// routes: the rider's uploaded rides (each with how many runs were found in it); friends: the accepted ones.
export function firstSteps({routes = [], friends = [], rankingsSeen = false} = {}) {
  const run = routes.some(r => r.runs > 0);
  return [
    // Rides uploaded and no run in any of them: they don't ride a whole circuit, from its start to its finish.
    {key: 'run', done: run, stuck: !run && routes.length > 0},
    {key: 'friends', done: friends.length > 0},
    {key: 'rankings', done: !!rankingsSeen},
  ];
}

export const allDone = steps => steps.every(s => s.done);

// The days from today to a date (YYYY-MM-DD): 0 is today, 1 tomorrow, negative already gone.
export function daysUntil(day, today = new Date()) {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
}
