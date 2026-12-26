"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { blackjackValue, pokerResult } = require("./gameLogic");

test("blackjack counts aces as eleven when possible and otherwise as one", () => {
  assert.equal(blackjackValue([{ rank: "A" }, { rank: "7" }, { rank: "3" }]), 21);
  assert.equal(blackjackValue([{ rank: "A" }, { rank: "7" }, { rank: "9" }]), 17);
  assert.equal(blackjackValue([{ rank: "K" }, { rank: "Q" }]), 20);
});

test("video poker pays the expected top and wheel straights", () => {
  assert.deepEqual(pokerResult([
    { rank: "A", suit: "♠" }, { rank: "10", suit: "♠" }, { rank: "J", suit: "♠" },
    { rank: "Q", suit: "♠" }, { rank: "K", suit: "♠" },
  ]), { name: "رويال فلاش", multiplier: 250 });
  assert.deepEqual(pokerResult([
    { rank: "A", suit: "♠" }, { rank: "2", suit: "♥" }, { rank: "3", suit: "♣" },
    { rank: "4", suit: "♦" }, { rank: "5", suit: "♠" },
  ]), { name: "ستريت", multiplier: 4 });
});

test("video poker applies the Jacks-or-better threshold", () => {
  assert.equal(pokerResult([
    { rank: "J", suit: "♠" }, { rank: "J", suit: "♥" }, { rank: "3", suit: "♣" },
    { rank: "7", suit: "♦" }, { rank: "9", suit: "♠" },
  ]).multiplier, 1);
  assert.equal(pokerResult([
    { rank: "10", suit: "♠" }, { rank: "10", suit: "♥" }, { rank: "3", suit: "♣" },
    { rank: "7", suit: "♦" }, { rank: "9", suit: "♠" },
  ]).multiplier, 0);
});
