import { randomInt } from "node:crypto";
import { compareHands, createDeck, evaluateHand } from "../public/game.js";

export const FREEROLL_PRIZE = 1_000_000;
export const TOURNAMENT_CAPACITY = 9;
export const STARTING_STACK = 10_000;
export const TURN_TIMEOUT_MS = 30_000;
const BLIND_LEVEL_MS = 5 * 60_000;
const HAND_PAUSE_MS = 4_000;
const HOUR_MS = 60 * 60_000;

const random = () => randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;
const gameError = (message) => Object.assign(new Error(message), { status: 409 });

export function tournamentId(scheduledAt) {
  return `freeroll-${scheduledAt}`;
}

export function createTournament(scheduledAt, createdAt = Date.now()) {
  return {
    id: tournamentId(scheduledAt),
    scheduledAt,
    status: "registration",
    prizePool: FREEROLL_PRIZE,
    capacity: TOURNAMENT_CAPACITY,
    entrants: [],
    statsEvents: [],
    handNumber: 0,
    button: -1,
    finishOrder: [],
    payouts: [],
    prizesPaid: false,
    createdAt,
    startedAt: null,
    finishedAt: null,
    game: null,
  };
}

export function nextScheduledAt(now = Date.now()) {
  return Math.floor(now / HOUR_MS) * HOUR_MS + HOUR_MS;
}

export function registerPlayer(tournament, user) {
  if (tournament.status !== "registration") throw gameError("Les inscriptions sont fermées.");
  if (tournament.entrants.some((entrant) => entrant.userId === user.id)) {
    throw gameError("Vous êtes déjà inscrit à ce freeroll.");
  }
  if (tournament.entrants.length >= tournament.capacity) {
    throw gameError("Le freeroll est complet.");
  }

  tournament.entrants.push({
    userId: user.id,
    username: user.username,
    seat: tournament.entrants.length,
    chips: STARTING_STACK,
    status: "registered",
    cards: [],
    bet: 0,
    committed: 0,
    folded: false,
    allIn: false,
    acted: false,
  });
}

function activeEntrants(tournament) {
  return tournament.entrants.filter((entrant) => entrant.status === "playing");
}

function nextActiveSeat(tournament, afterSeat) {
  const count = tournament.entrants.length;
  for (let offset = 1; offset <= count; offset += 1) {
    const seat = (afterSeat + offset + count) % count;
    if (tournament.entrants[seat].status === "playing") return seat;
  }
  return -1;
}

function nextBettingSeat(tournament, afterSeat) {
  const count = tournament.entrants.length;
  for (let offset = 1; offset <= count; offset += 1) {
    const seat = (afterSeat + offset + count) % count;
    const entrant = tournament.entrants[seat];
    if (entrant.status === "playing" && !entrant.folded && !entrant.allIn) return seat;
  }
  return -1;
}

function pay(player, amount) {
  const paid = Math.min(amount, player.chips);
  player.chips -= paid;
  player.bet += paid;
  player.committed += paid;
  player.allIn = player.chips === 0;
  return paid;
}

function potSize(tournament) {
  return tournament.entrants.reduce((total, entrant) => total + entrant.committed, 0);
}

function ableToAct(tournament) {
  return tournament.entrants.filter(
    (entrant) => entrant.status === "playing" && !entrant.folded && !entrant.allIn,
  );
}

function streetComplete(tournament) {
  return ableToAct(tournament).every(
    (entrant) => entrant.acted && entrant.bet === tournament.game.currentBet,
  );
}

function completeTournament(tournament, now) {
  const winner = activeEntrants(tournament);
  if (winner.length !== 1) return;

  tournament.finishOrder.push([winner[0].userId]);
  winner[0].status = "winner";
  tournament.statsEvents.push({ type: "tournament_won", userIds: [winner[0].userId] });
  tournament.status = "completed";
  tournament.finishedAt = now;
  const prizePlaces = tournament.entrants.length === 2
    ? [700_000, 300_000]
    : [500_000, 300_000, 200_000];
  let place = tournament.entrants.length;

  for (const group of tournament.finishOrder) {
    const groupPlaces = Array.from({ length: group.length }, (_, index) => place - index);
    const prize = groupPlaces.reduce(
      (total, rank) => total + (prizePlaces[rank - 1] ?? 0),
      0,
    );
    const each = Math.floor(prize / group.length);
    group.forEach((userId) => {
      const entrant = tournament.entrants.find((entry) => entry.userId === userId);
      tournament.payouts.push({
        userId,
        username: entrant.username,
        place: Math.max(1, place - group.length + 1),
        amount: each,
      });
    });
    place -= group.length;
  }
}

function startHand(tournament, now) {
  if (activeEntrants(tournament).length <= 1) {
    completeTournament(tournament, now);
    return;
  }

  tournament.handNumber += 1;
  const elapsed = Math.max(0, now - tournament.startedAt);
  const smallBlind = 10 * 2 ** Math.min(15, Math.floor(elapsed / BLIND_LEVEL_MS));
  const bigBlind = smallBlind * 2;
  const deck = createDeck(random);
  const active = activeEntrants(tournament);

  for (const entrant of tournament.entrants) {
    entrant.cards = [];
    entrant.bet = 0;
    entrant.committed = 0;
    entrant.folded = entrant.status !== "playing";
    entrant.allIn = false;
    entrant.acted = false;
    entrant.chipsBeforeHand = entrant.chips;
  }

  tournament.button = nextActiveSeat(tournament, tournament.button);
  const headsUp = active.length === 2;
  const smallBlindSeat = headsUp
    ? tournament.button
    : nextActiveSeat(tournament, tournament.button);
  const bigBlindSeat = nextActiveSeat(tournament, smallBlindSeat);

  for (let round = 0; round < 2; round += 1) {
    let seat = tournament.button;
    for (let dealt = 0; dealt < active.length; dealt += 1) {
      seat = nextActiveSeat(tournament, seat);
      tournament.entrants[seat].cards.push(deck.pop());
    }
  }

  pay(tournament.entrants[smallBlindSeat], smallBlind);
  pay(tournament.entrants[bigBlindSeat], bigBlind);
  const currentBet = Math.max(
    tournament.entrants[smallBlindSeat].bet,
    tournament.entrants[bigBlindSeat].bet,
  );
  const actor = nextBettingSeat(tournament, bigBlindSeat);
  tournament.game = {
    deck,
    board: [],
    stage: "preflop",
    actor,
    currentBet,
    minRaise: bigBlind,
    smallBlind,
    bigBlind,
    smallBlindSeat,
    bigBlindSeat,
    deadline: now + TURN_TIMEOUT_MS,
    nextHandAt: null,
    message: `Main ${tournament.handNumber} · blindes ${smallBlind} / ${bigBlind}.`,
    winners: [],
    finalHands: {},
  };
  tournament.statsEvents.push({
    type: "hand_played",
    userIds: active.map((entrant) => entrant.userId),
  });
  continueHand(tournament, now);
}

function advanceStreet(tournament, now) {
  const game = tournament.game;
  if (game.board.length === 5) {
    settleShowdown(tournament, now);
    return;
  }

  game.deck.pop();
  if (game.board.length === 0) {
    game.board.push(game.deck.pop(), game.deck.pop(), game.deck.pop());
    game.stage = "flop";
  } else {
    game.board.push(game.deck.pop());
    game.stage = game.board.length === 4 ? "turn" : "river";
  }
  game.currentBet = 0;
  game.minRaise = game.bigBlind;
  for (const entrant of tournament.entrants) {
    entrant.bet = 0;
    entrant.acted = entrant.status !== "playing" || entrant.folded || entrant.allIn;
  }

  game.actor = nextBettingSeat(tournament, tournament.button);
  continueHand(tournament, now);
}

function finishHand(tournament, now) {
  const handWinners = [...new Set(tournament.game.winners)];
  if (handWinners.length) {
    tournament.statsEvents.push({ type: "hand_won", userIds: handWinners });
  }
  const busted = tournament.entrants
    .filter((entrant) => entrant.status === "playing" && entrant.chips === 0)
    .sort((first, second) => second.chipsBeforeHand - first.chipsBeforeHand)
    .map((entrant) => entrant.userId);

  for (const userId of busted) {
    const entrant = tournament.entrants.find((entry) => entry.userId === userId);
    entrant.status = "eliminated";
  }
  if (busted.length) tournament.finishOrder.push(busted);

  tournament.game.stage = "showdown";
  tournament.game.actor = -1;
  tournament.game.deadline = null;
  tournament.game.nextHandAt = now + HAND_PAUSE_MS;
  if (activeEntrants(tournament).length <= 1) completeTournament(tournament, now);
}

function awardUncontestedPot(tournament, winner) {
  winner.chips += potSize(tournament);
  tournament.game.winners = [winner.userId];
  tournament.game.message = `${winner.username} remporte le pot sans contestation.`;
}

function continueHand(tournament, now) {
  const game = tournament.game;
  if (game.stage === "showdown" || tournament.status !== "in_progress") return;

  const remaining = activeEntrants(tournament);
  if (remaining.length <= 1) {
    if (remaining.length === 1) awardUncontestedPot(tournament, remaining[0]);
    finishHand(tournament, now);
    return;
  }

  const contenders = remaining.filter((entrant) => !entrant.folded);
  if (contenders.length === 1) {
    awardUncontestedPot(tournament, contenders[0]);
    finishHand(tournament, now);
    return;
  }

  if (streetComplete(tournament)) {
    advanceStreet(tournament, now);
    return;
  }

  const actor = tournament.entrants[game.actor];
  if (!actor || actor.status !== "playing" || actor.folded || actor.allIn) {
    game.actor = nextBettingSeat(tournament, game.actor);
    const next = tournament.entrants[game.actor];
    if (!next || next.folded || next.allIn) {
      advanceStreet(tournament, now);
      return;
    }
  }
  game.deadline = now + TURN_TIMEOUT_MS;
}

function settleShowdown(tournament, now) {
  const game = tournament.game;
  const eligible = tournament.entrants
    .filter((entrant) => entrant.status === "playing" && !entrant.folded);
  const hands = new Map(eligible.map((entrant) => [
    entrant.userId,
    evaluateHand([...entrant.cards, ...game.board]),
  ]));
  const levels = [...new Set(
    tournament.entrants.map((entrant) => entrant.committed).filter(Boolean),
  )].sort((first, second) => first - second);
  const payouts = new Map(tournament.entrants.map((entrant) => [entrant.userId, 0]));
  let previousLevel = 0;

  for (const level of levels) {
    const contributors = tournament.entrants.filter((entrant) => entrant.committed >= level);
    const pot = (level - previousLevel) * contributors.length;
    let contenders = contributors.filter(
      (entrant) => entrant.status === "playing" && !entrant.folded,
    );
    if (contenders.length === 0) contenders = eligible;

    const winners = contenders.reduce((best, entrant) => {
      if (best.length === 0) return [entrant];
      const comparison = compareHands(hands.get(entrant.userId), hands.get(best[0].userId));
      if (comparison > 0) return [entrant];
      if (comparison === 0) return [...best, entrant];
      return best;
    }, []);

    const share = Math.floor(pot / winners.length);
    let remainder = pot - share * winners.length;
    for (const winner of winners) payouts.set(winner.userId, payouts.get(winner.userId) + share);
    const clockwise = [...winners].sort(
      (first, second) =>
        (first.seat - tournament.button + tournament.entrants.length) % tournament.entrants.length -
        (second.seat - tournament.button + tournament.entrants.length) % tournament.entrants.length,
    );
    for (const winner of clockwise) {
      if (remainder <= 0) break;
      payouts.set(winner.userId, payouts.get(winner.userId) + 1);
      remainder -= 1;
    }
    previousLevel = level;
  }

  for (const entrant of tournament.entrants) {
    entrant.chips += payouts.get(entrant.userId);
  }
  game.winners = [...payouts.entries()]
    .filter(([, amount]) => amount > 0)
    .map(([userId]) => userId);
  game.finalHands = Object.fromEntries(
    [...hands.entries()].map(([userId, hand]) => [userId, hand.name]),
  );
  const best = game.winners.reduce((current, userId) => {
    if (current === null || compareHands(hands.get(userId), hands.get(current)) > 0) return userId;
    return current;
  }, null);
  const bestName = best ? hands.get(best).name.toLowerCase() : "main gagnante";
  game.message = `${game.winners
    .map((userId) => tournament.entrants.find((entrant) => entrant.userId === userId).username)
    .join(" et ")} remporte${game.winners.length > 1 ? "nt" : ""} avec ${bestName}.`;
  finishHand(tournament, now);
}

export function startTournament(tournament, now = Date.now()) {
  if (tournament.status !== "registration") throw gameError("Ce freeroll n’est pas ouvert.");
  if (now < tournament.scheduledAt) throw gameError("Le freeroll n’a pas encore commencé.");
  if (tournament.entrants.length < 2) throw gameError("Il faut au moins deux joueurs inscrits.");

  tournament.status = "in_progress";
  tournament.startedAt = now;
  for (const entrant of tournament.entrants) {
    entrant.status = "playing";
    entrant.chips = STARTING_STACK;
  }
  tournament.statsEvents.push({
    type: "tournament_played",
    userIds: tournament.entrants.map((entrant) => entrant.userId),
  });
  startHand(tournament, now);
}

export function act(tournament, userId, action, raiseBy = 0, now = Date.now()) {
  const game = tournament.game;
  if (tournament.status !== "in_progress" || !game || game.stage === "showdown") {
    throw gameError("Aucune action n’est possible pour le moment.");
  }

  const actor = tournament.entrants[game.actor];
  if (!actor || actor.userId !== userId) throw gameError("Ce n’est pas votre tour.");
  if (!["fold", "check-call", "raise"].includes(action)) throw gameError("Action inconnue.");

  if (action === "fold") {
    actor.folded = true;
    actor.acted = true;
    game.message = `${actor.username} se couche.`;
  } else if (action === "check-call") {
    const amountToCall = Math.max(0, game.currentBet - actor.bet);
    const paid = pay(actor, amountToCall);
    actor.acted = true;
    game.message = amountToCall === 0
      ? `${actor.username} parole.`
      : `${actor.username} suit pour ${paid} jetons.`;
  } else {
    const callAmount = Math.max(0, game.currentBet - actor.bet);
    const maximumRaise = Math.max(0, actor.chips - callAmount);
    if (!Number.isSafeInteger(raiseBy) || raiseBy <= 0 || raiseBy > maximumRaise) {
      throw gameError("Montant de relance invalide.");
    }
    if (raiseBy < game.minRaise && raiseBy !== maximumRaise) {
      throw gameError(`La relance minimale est de ${game.minRaise} jetons.`);
    }

    const previousBet = game.currentBet;
    pay(actor, callAmount + raiseBy);
    game.currentBet = actor.bet;
    const raiseSize = game.currentBet - previousBet;
    if (raiseSize >= game.minRaise) {
      game.minRaise = raiseSize;
      for (const other of tournament.entrants) {
        if (other !== actor && other.status === "playing" && !other.folded && !other.allIn) {
          other.acted = false;
        }
      }
    }
    actor.acted = true;
    game.message = `${actor.username} relance à ${game.currentBet} jetons.`;
  }

  game.actor = nextBettingSeat(tournament, actor.seat);
  continueHand(tournament, now);
}

export function tickTournament(tournament, now = Date.now()) {
  if (tournament.status === "registration" && now >= tournament.scheduledAt) {
    if (tournament.entrants.length >= 2) startTournament(tournament, now);
    else {
      tournament.status = "cancelled";
      tournament.finishedAt = now;
    }
    return true;
  }

  if (tournament.status !== "in_progress" || !tournament.game) return false;
  const game = tournament.game;
  if (game.stage === "showdown" && game.nextHandAt <= now) {
    startHand(tournament, now);
    return true;
  }
  if (game.stage !== "showdown" && game.deadline <= now) {
    const actor = tournament.entrants[game.actor];
    if (!actor) return false;
    const amountToCall = Math.max(0, game.currentBet - actor.bet);
    const action = amountToCall === 0 ? "check-call" : "fold";
    act(tournament, actor.userId, action, 0, now);
    game.message = `${actor.username} n’a pas répondu à temps et ${action === "fold" ? "se couche" : "parle"}.`;
    return true;
  }
  return false;
}

export function publicTournament(tournament, viewerId = null) {
  const game = tournament.game;
  return {
    id: tournament.id,
    status: tournament.status,
    scheduledAt: tournament.scheduledAt,
    startedAt: tournament.startedAt,
    finishedAt: tournament.finishedAt,
    prizePool: tournament.prizePool,
    capacity: tournament.capacity,
    players: tournament.entrants.map((entrant) => ({
      username: entrant.username,
      seat: entrant.seat,
      chips: entrant.chips,
      status: entrant.status,
      bet: entrant.bet,
      folded: entrant.folded,
      allIn: entrant.allIn,
      isTurn: Boolean(game && game.stage !== "showdown" && game.actor === entrant.seat),
      cards: entrant.cards.length === 2 && (
        entrant.userId === viewerId ||
        tournament.status === "completed" ||
        (game?.stage === "showdown" && !entrant.folded)
      ) ? entrant.cards : [],
      handName: game?.finalHands?.[entrant.userId] ?? null,
    })),
    game: game ? {
      handNumber: tournament.handNumber,
      stage: game.stage,
      board: game.board,
      pot: potSize(tournament),
      currentBet: game.currentBet,
      minRaise: game.minRaise,
      smallBlind: game.smallBlind,
      bigBlind: game.bigBlind,
      actorSeat: game.actor,
      deadline: game.deadline,
      message: game.message,
      winners: game.winners,
    } : null,
    payouts: tournament.payouts,
    myEntry: tournament.entrants.find((entrant) => entrant.userId === viewerId)
      ? {
          status: tournament.entrants.find((entrant) => entrant.userId === viewerId).status,
          chips: tournament.entrants.find((entrant) => entrant.userId === viewerId).chips,
          seat: tournament.entrants.find((entrant) => entrant.userId === viewerId).seat,
          isTurn: Boolean(game && game.stage !== "showdown" && game.actor === tournament.entrants.find((entrant) => entrant.userId === viewerId).seat),
        }
      : null,
  };
}

export function tournamentOverview(tournament, viewerId = null) {
  return {
    id: tournament.id,
    status: tournament.status,
    scheduledAt: tournament.scheduledAt,
    startedAt: tournament.startedAt,
    finishedAt: tournament.finishedAt,
    prizePool: tournament.prizePool,
    capacity: tournament.capacity,
    playersCount: tournament.entrants.length,
    players: tournament.entrants.map((entrant) => ({
      username: entrant.username,
      chips: entrant.chips,
      status: entrant.status,
    })),
    isRegistered: tournament.entrants.some((entrant) => entrant.userId === viewerId),
    payouts: tournament.payouts,
  };
}
