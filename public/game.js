export const SUITS = ["♠", "♥", "♦", "♣"];
export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];

const HAND_NAMES = [
  "Carte haute",
  "Une paire",
  "Deux paires",
  "Brelan",
  "Quinte",
  "Couleur",
  "Full",
  "Carré",
  "Quinte flush",
];

export function createDeck(random = Math.random) {
  const deck = SUITS.flatMap((suit) =>
    RANKS.map((rank, index) => ({ suit, rank, value: index + 2 })),
  );

  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]];
  }

  return deck;
}

function combinations(cards, size) {
  const output = [];
  const selected = [];

  function collect(start) {
    if (selected.length === size) {
      output.push([...selected]);
      return;
    }

    for (let index = start; index <= cards.length - (size - selected.length); index += 1) {
      selected.push(cards[index]);
      collect(index + 1);
      selected.pop();
    }
  }

  collect(0);
  return output;
}

function straightHigh(ranks) {
  const unique = [...new Set(ranks)].sort((first, second) => second - first);
  if (unique[0] === 14) unique.push(1);

  for (let index = 0; index <= unique.length - 5; index += 1) {
    if (unique[index] - unique[index + 4] === 4) return unique[index];
  }

  return 0;
}

function evaluateFive(cards) {
  const ranks = cards.map((card) => card.value).sort((first, second) => second - first);
  const counts = new Map();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const groups = [...counts.entries()].sort(
    ([rankA, countA], [rankB, countB]) => countB - countA || rankB - rankA,
  );
  const flush = cards.every((card) => card.suit === cards[0].suit);
  const straight = straightHigh(ranks);

  if (flush && straight) return { rank: 8, tiebreak: [straight] };
  if (groups[0][1] === 4) return { rank: 7, tiebreak: [groups[0][0], groups[1][0]] };
  if (groups[0][1] === 3 && groups[1][1] === 2) {
    return { rank: 6, tiebreak: [groups[0][0], groups[1][0]] };
  }
  if (flush) return { rank: 5, tiebreak: ranks };
  if (straight) return { rank: 4, tiebreak: [straight] };
  if (groups[0][1] === 3) {
    return {
      rank: 3,
      tiebreak: [groups[0][0], ...groups.slice(1).map(([rank]) => rank).sort((a, b) => b - a)],
    };
  }
  if (groups[0][1] === 2 && groups[1][1] === 2) {
    return {
      rank: 2,
      tiebreak: [Math.max(groups[0][0], groups[1][0]), Math.min(groups[0][0], groups[1][0]), groups[2][0]],
    };
  }
  if (groups[0][1] === 2) {
    return {
      rank: 1,
      tiebreak: [groups[0][0], ...groups.slice(1).map(([rank]) => rank).sort((a, b) => b - a)],
    };
  }
  return { rank: 0, tiebreak: ranks };
}

export function compareHands(first, second) {
  if (first.rank !== second.rank) return first.rank - second.rank;

  for (let index = 0; index < Math.max(first.tiebreak.length, second.tiebreak.length); index += 1) {
    const difference = (first.tiebreak[index] ?? 0) - (second.tiebreak[index] ?? 0);
    if (difference) return difference;
  }

  return 0;
}

export function evaluateHand(cards) {
  if (cards.length < 5) throw new RangeError("A hand needs at least five cards.");

  const hands = combinations(cards, 5).map((bestCards) => ({
    ...evaluateFive(bestCards),
    bestCards,
  }));
  const best = hands.reduce((current, candidate) =>
    compareHands(candidate, current) > 0 ? candidate : current,
  );

  return { ...best, name: HAND_NAMES[best.rank] };
}

export function estimatePreflopStrength(cards) {
  const [first, second] = cards;
  const high = Math.max(first.value, second.value);
  const low = Math.min(first.value, second.value);
  const suited = first.suit === second.suit;
  const gap = high - low;

  if (high === low) return 0.48 + high / 45;
  return Math.min(0.75, (high + low) / 38 + (suited ? 0.06 : 0) + (gap <= 2 ? 0.04 : 0));
}
