"use strict";

const cardRanks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

function blackjackValue(cards) {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    if (card.rank === "A") {
      total += 11;
      aces += 1;
    } else {
      total += ["K", "Q", "J"].includes(card.rank) ? 10 : Number(card.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

function pokerResult(cards) {
  const ranks = cards.map((card) => cardRanks.indexOf(card.rank) + 1).sort((a, b) => a - b);
  const counts = new Map();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) || 0) + 1);
  const groups = [...counts.values()].sort((a, b) => b - a);
  const flush = cards.every((card) => card.suit === cards[0].suit);
  const uniqueRanks = [...new Set(ranks)];
  const royal = uniqueRanks.join(",") === "1,10,11,12,13";
  const straight = uniqueRanks.length === 5
    && (uniqueRanks[4] - uniqueRanks[0] === 4
      || uniqueRanks.join(",") === "1,2,3,4,13"
      || royal);

  if (flush && royal) return { name: "رويال فلاش", multiplier: 250 };
  if (flush && straight) return { name: "ستريت فلاش", multiplier: 50 };
  if (groups[0] === 4) return { name: "أربعة من نوع واحد", multiplier: 25 };
  if (groups[0] === 3 && groups[1] === 2) return { name: "فول هاوس", multiplier: 9 };
  if (flush) return { name: "فلاش", multiplier: 6 };
  if (straight) return { name: "ستريت", multiplier: 4 };
  if (groups[0] === 3) return { name: "ثلاثة من نوع واحد", multiplier: 3 };
  if (groups[0] === 2 && groups[1] === 2) return { name: "زوجان", multiplier: 2 };
  if (groups[0] === 2 && [...counts].some(([rank, count]) => count === 2 && rank >= 11)) {
    return { name: "زوج جاك أو أعلى", multiplier: 1 };
  }
  return { name: "لا يوجد فوز", multiplier: 0 };
}

module.exports = { blackjackValue, pokerResult };
