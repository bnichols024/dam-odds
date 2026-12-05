// Men's basketball season facts. Check every season.

export const SEASON = 2027; // ESPN labels a season by the year it ends (2026-27 = 2027)
export const FOCUS = '204'; // Oregon State
export const PAC12 = '21';

// Season window: first games in early November through the last conference-tournament final.
// Selection Sunday 2027 is March 14 (NCAA.com). The 2027 field is 76 teams: 32 automatic bids +
// 44 at-large (the NCAA added eight at-large bids). The Opening Round pairs the 12 lowest-ranked
// at-large teams and the 12 lowest-ranked automatic qualifiers.
export const START = '20261101';
export const SELECTION_SUNDAY = '20270314';
export const FIELD = 76;
export const OPENING_ROUND = { atLarge: 12, auto: 12 };

// Past seasons for training the selection model (NET era; no 2020 tournament).
export const TRAIN_SEASONS = [2019, 2021, 2022, 2023, 2024, 2025, 2026];
// Teams barred from past tournaments (postseason bans), left out of training.
export const HIST_INELIGIBLE = { 2021: ['12'] }; // Arizona, self-imposed ban

export const seasonWindow = (y) => ({ from: `${y - 1}1101`, to: `${y}0410` });

// Transitioning to Division I: no NCAA tournament (and, in the sim, no conference-tournament
// auto bid). 2026 list per BetMGM's ineligible roundup; all four are still mid-transition.
export const INELIGIBLE = {
  2330: 'Le Moyne (D-I transition)',
  2385: 'Mercyhurst (D-I transition)',
  2441: 'New Haven (D-I transition)',
  2698: 'West Georgia (D-I transition)',
};

// Pac-12 tournament, March 9-13, 2027, MGM Grand Garden Arena (neutral). Seeds 1-9 by
// regular-season finish. Fixed bracket through the quarterfinals, then the No. 1 seed plays the
// lowest surviving seed (sportsbrackets.net, 2026-10-13; not yet confirmed by the league).
export const PAC12_BRACKET = {
  games: [
    { id: 'g1', round: 'Play-in', day: '2027-03-09', a: { seed: 8 }, b: { seed: 9 } },
    { id: 'g2', round: 'First round', day: '2027-03-10', a: { seed: 5 }, b: { winner: 'g1' } },
    { id: 'g3', round: 'First round', day: '2027-03-10', a: { seed: 6 }, b: { seed: 7 } },
    { id: 'g4', round: 'Quarterfinal', day: '2027-03-11', a: { seed: 4 }, b: { winner: 'g2' } },
    { id: 'g5', round: 'Quarterfinal', day: '2027-03-11', a: { seed: 3 }, b: { winner: 'g3' } },
    { id: 'g6', round: 'Semifinal', day: '2027-03-12', a: { seed: 1 }, b: { lowest: ['g4', 'g5'] } },
    { id: 'g7', round: 'Semifinal', day: '2027-03-12', a: { seed: 2 }, b: { other: ['g4', 'g5'] } },
    { id: 'g8', round: 'Final', day: '2027-03-13', a: { winner: 'g6' }, b: { winner: 'g7' } },
  ],
};

// Other leagues' tournaments are simulated as single elimination among the top N teams by
// conference record, byes to the top seeds. Leagues that take fewer than all their teams:
export const TOURNEY_SIZE = { 12: 4, 2: 15, 7: 15 }; // Ivy top 4, ACC 15, Big Ten 15

// Model settings.
export const PARAMS = {
  marginCap: 25,
  priorRegress: 0.6, // last season's final rating x this = this season's prior
  priorGames: 4, // prior counts as this many games
  sdGame: 11, // refit by train.js (out-of-sample)
  bubbleRank: 45, // WAB measures wins against a team rated at this rank
};

// Display names (ESPN's standings abbreviations are internal codes like "pac12").
export const CONF_SHORT = {
  1: 'America East', 2: 'ACC', 3: 'A-10', 4: 'Big East', 5: 'Big Sky', 6: 'Big South', 7: 'Big Ten', 8: 'Big 12',
  9: 'Big West', 10: 'CAA', 11: 'C-USA', 12: 'Ivy', 13: 'MAAC', 14: 'MAC', 16: 'MEAC', 18: 'MVC', 19: 'NEC',
  20: 'OVC', 21: 'Pac-12', 22: 'Patriot', 23: 'SEC', 24: 'SoCon', 25: 'Southland', 26: 'SWAC', 27: 'Sun Belt',
  29: 'WCC', 30: 'UAC', 44: 'Mountain West', 45: 'Horizon', 46: 'ASUN', 49: 'Summit', 62: 'American',
};
