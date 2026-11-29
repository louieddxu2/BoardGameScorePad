import type { Player, ScoringRule } from '../../types';

export function getScoreDisplayStandings(
  players: Player[], scoringRule: ScoringRule = 'HIGHEST_WINS', recordedWinnerIds?: string[],
) {
  if (scoringRule !== 'HIGHEST_WINS' && scoringRule !== 'LOWEST_WINS') {
    return players.map(player => ({ player, rank: null, forcedLoss: false }));
  }

  // A saved result can represent outcomes that raw scores and tie breakers cannot.
  const recordedWinners = new Set(recordedWinnerIds);
  const scoreDirection = scoringRule === 'LOWEST_WINS' ? 1 : -1;
  const compare = (a: Player, b: Player) => {
    const aWon = recordedWinners.has(a.id);
    const bWon = recordedWinners.has(b.id);
    if (aWon || bWon) return Number(bWon) - Number(aWon);
    return Number(!!a.isForceLost) - Number(!!b.isForceLost)
      || scoreDirection * (a.totalScore - b.totalScore)
      || Number(!!b.tieBreaker) - Number(!!a.tieBreaker);
  };

  const sorted = [...players].sort(compare);
  let rank = 0;
  return sorted.map((player, index) => {
    const forcedLoss = !!player.isForceLost && !recordedWinners.has(player.id);
    if (forcedLoss || recordedWinnerIds?.length === 0) return { player, rank: null, forcedLoss };
    if (index === 0 || compare(player, sorted[index - 1]) !== 0) rank++;
    return { player, rank, forcedLoss: false };
  });
}
