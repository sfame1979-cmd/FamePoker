import test from "node:test";
import assert from "node:assert/strict";
import { compareHands, createDeck, evaluateHand } from "../public/game.js";

const card = (rank, suit) => ({
  rank: String(rank),
  value: typeof rank === "number" ? rank : ({ J: 11, Q: 12, K: 13, A: 14 })[rank],
  suit,
});

test("creates a shuffled deck with 52 unique cards", () => {
  const deck = createDeck(() => 0.5);
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(({ rank, suit }) => `${rank}${suit}`)).size, 52);
});

test("ranks a wheel straight below a six-high straight", () => {
  const wheel = evaluateHand([
    card("A", "♠"), card(2, "♥"), card(3, "♣"), card(4, "♦"), card(5, "♠"),
  ]);
  const sixHigh = evaluateHand([
    card(2, "♠"), card(3, "♥"), card(4, "♣"), card(5, "♦"), card(6, "♠"),
  ]);

  assert.equal(wheel.rank, 4);
  assert.deepEqual(wheel.tiebreak, [5]);
  assert.ok(compareHands(sixHigh, wheel) > 0);
});

test("ranks a straight flush above four of a kind", () => {
  const straightFlush = evaluateHand([
    card(9, "♠"), card(10, "♠"), card("J", "♠"), card("Q", "♠"), card("K", "♠"),
    card(2, "♦"), card(3, "♥"),
  ]);
  const quads = evaluateHand([
    card(8, "♠"), card(8, "♥"), card(8, "♦"), card(8, "♣"), card("A", "♠"),
    card(2, "♦"), card(3, "♥"),
  ]);

  assert.equal(straightFlush.rank, 8);
  assert.ok(compareHands(straightFlush, quads) > 0);
});

test("uses the high pair to break a two-pair tie", () => {
  const kingsUp = evaluateHand([
    card("K", "♠"), card("K", "♥"), card(4, "♣"), card(4, "♦"), card("A", "♠"),
  ]);
  const queensUp = evaluateHand([
    card("Q", "♠"), card("Q", "♥"), card("J", "♣"), card("J", "♦"), card("A", "♦"),
  ]);

  assert.ok(compareHands(kingsUp, queensUp) > 0);
});

test("requires five cards before evaluating a poker hand", () => {
  assert.throws(() => evaluateHand([card("A", "♠"), card("K", "♠")]), RangeError);
});
