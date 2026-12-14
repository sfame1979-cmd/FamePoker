import test from "node:test";
import assert from "node:assert/strict";
import {
  createTournament,
  nextScheduledAt,
  publicTournament,
  registerPlayer,
  startTournament,
  tickTournament,
} from "../server/tournament-engine.js";
import { act } from "../server/tournament-engine.js";

const registerTwo = (scheduledAt = 3_600_000) => {
  const tournament = createTournament(scheduledAt, 0);
  registerPlayer(tournament, { id: 1, username: "Alice" });
  registerPlayer(tournament, { id: 2, username: "Bob" });
  return tournament;
};

test("schedules the next freeroll on the next UTC hour", () => {
  assert.equal(nextScheduledAt(3_599_999), 3_600_000);
  assert.equal(nextScheduledAt(3_600_000), 7_200_000);
});

test("registers each account once and caps the table at nine players", () => {
  const tournament = createTournament(3_600_000, 0);
  for (let id = 1; id <= 9; id += 1) {
    registerPlayer(tournament, { id, username: `Player${id}` });
  }
  assert.equal(tournament.entrants.length, 9);
  assert.throws(
    () => registerPlayer(tournament, { id: 10, username: "Player10" }),
    /complet/,
  );
  assert.throws(
    () => registerPlayer(tournament, { id: 1, username: "Player1" }),
    /déjà inscrit/,
  );
});

test("starts an hourly tournament and hides opponents' hole cards", () => {
  const tournament = registerTwo();
  startTournament(tournament, tournament.scheduledAt);
  const view = publicTournament(tournament, 1);

  assert.equal(tournament.status, "in_progress");
  assert.equal(tournament.game.stage, "preflop");
  assert.deepEqual(tournament.statsEvents.slice(0, 2), [
    { type: "tournament_played", userIds: [1, 2] },
    { type: "hand_played", userIds: [1, 2] },
  ]);
  assert.equal(view.players[0].cards.length, 2);
  assert.equal(view.players[1].cards.length, 0);
  assert.equal(view.game.pot, 30);
});

test("rejects out-of-turn actions and advances after the blinds are called", () => {
  const tournament = registerTwo();
  startTournament(tournament, tournament.scheduledAt);
  assert.throws(() => act(tournament, 2, "check-call", 0, tournament.scheduledAt), /pas votre tour/);

  act(tournament, 1, "check-call", 0, tournament.scheduledAt + 1);
  act(tournament, 2, "check-call", 0, tournament.scheduledAt + 2);
  assert.equal(tournament.game.stage, "flop");
  assert.equal(tournament.game.board.length, 3);
  assert.equal(publicTournament(tournament, 1).game.pot, 40);
});

test("folding awards the pot and the action timer folds a player facing a bet", () => {
  const tournament = registerTwo();
  startTournament(tournament, tournament.scheduledAt);
  const actor = tournament.entrants[tournament.game.actor];
  act(tournament, actor.userId, "fold", 0, tournament.scheduledAt + 1);

  assert.equal(tournament.game.stage, "showdown");
  assert.equal(tournament.game.winners.length, 1);
  assert.equal(tournament.statsEvents.at(-1).type, "hand_won");
  assert.equal(tournament.statsEvents.at(-1).userIds.length, 1);
  assert.match(tournament.game.message, /remporte le pot/);

  const timed = registerTwo();
  startTournament(timed, timed.scheduledAt);
  const deadline = timed.game.deadline;
  assert.equal(tickTournament(timed, deadline), true);
  assert.equal(timed.game.stage, "showdown");
  assert.match(timed.game.message, /pas répondu à temps/);
});

test("finishes a two-player freeroll and awards the guaranteed virtual prize pool", () => {
  const tournament = registerTwo();
  let now = tournament.scheduledAt;
  startTournament(tournament, now);

  for (let hand = 0; tournament.status === "in_progress" && hand < 100; hand += 1) {
    if (tournament.game.stage === "showdown") {
      now = tournament.game.nextHandAt;
      tickTournament(tournament, now);
      continue;
    }

    const actor = tournament.entrants[tournament.game.actor];
    const callAmount = Math.max(0, tournament.game.currentBet - actor.bet);
    if (actor.seat === tournament.game.actor && !actor.allIn && tournament.game.stage === "preflop") {
      const raiseBy = actor.chips - callAmount;
      if (raiseBy >= tournament.game.minRaise) {
        act(tournament, actor.userId, "raise", raiseBy, ++now);
        continue;
      }
    }
    act(tournament, actor.userId, "check-call", 0, ++now);
  }

  assert.equal(tournament.status, "completed");
  assert.equal(tournament.payouts.reduce((sum, payout) => sum + payout.amount, 0), 1_000_000);
  assert.deepEqual(tournament.payouts.map((payout) => payout.amount).sort((a, b) => b - a), [700_000, 300_000]);
});
