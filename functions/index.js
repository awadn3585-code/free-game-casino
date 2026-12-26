"use strict";

const { randomInt } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { blackjackValue, pokerResult } = require("./gameLogic");

initializeApp();

const db = getFirestore();
const startingBalance = 1000;
const spinCost = 50;
const wheelPrizes = [0, 100, 20, 250, 0, 150, 500, 50];
const slotSymbols = ["🍒", "🍋", "🔔", "⭐", "7️⃣"];
const slotMultipliers = [3, 4, 8, 15, 40];
const redNumbers = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);
const cardSuits = ["♣", "♦", "♥", "♠"];
const cardRanks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

function requireUid(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "يجب تسجيل الدخول أولاً.");
  }
  return request.auth.uid;
}

function requireRequestId(value) {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) {
    throw new HttpsError("invalid-argument", "معرّف الطلب غير صالح.");
  }
  return value;
}

function requireBet(value, { even = false } = {}) {
  if (!Number.isSafeInteger(value) || value < 10 || value > 1000 || (even && value % 2 !== 0)) {
    throw new HttpsError("invalid-argument", "الرهان يجب أن يكون من 10 إلى 1,000 نقطة.");
  }
  return value;
}

function transactionRef(uid, type, requestId) {
  return db.collection("transactions").doc(`${uid}_${type}_${requestId}`);
}

function makeDeck() {
  return cardSuits.flatMap((suit) => cardRanks.map((rank) => ({ rank, suit })));
}

function shuffledDeck() {
  const deck = makeDeck();
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]];
  }
  return deck;
}

function publicBlackjack(sessionId, session) {
  return {
    sessionId,
    status: session.status,
    playerCards: session.playerCards,
    dealerCards: session.status === "playing" ? [session.dealerCards[0]] : session.dealerCards,
    playerTotal: blackjackValue(session.playerCards),
    dealerTotal: session.status === "playing" ? null : blackjackValue(session.dealerCards),
    outcome: session.outcome || null,
    balance: session.balanceAfter,
  };
}

exports.initializeWallet = onCall(async (request) => {
  const uid = requireUid(request);
  const walletRef = db.collection("wallets").doc(uid);
  const welcomeRef = db.collection("transactions").doc(`${uid}_welcome`);

  return db.runTransaction(async (transaction) => {
    const walletSnapshot = await transaction.get(walletRef);
    if (walletSnapshot.exists) {
      return { balance: walletSnapshot.data().balance };
    }

    transaction.create(walletRef, {
      balance: startingBalance,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(welcomeRef, {
      uid,
      type: "welcome_credit",
      amount: startingBalance,
      balanceAfter: startingBalance,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { balance: startingBalance };
  });
});

exports.spinWheel = onCall(async (request) => {
  const uid = requireUid(request);
  const requestId = requireRequestId(request.data?.requestId);
  const walletRef = db.collection("wallets").doc(uid);
  const ledgerRef = transactionRef(uid, "wheel", requestId);
  const prizeIndex = randomInt(wheelPrizes.length);
  const prize = wheelPrizes[prizeIndex];

  return db.runTransaction(async (transaction) => {
    const [walletSnapshot, existingTransaction] = await Promise.all([
      transaction.get(walletRef),
      transaction.get(ledgerRef),
    ]);
    if (existingTransaction.exists) return existingTransaction.data().result;
    if (!walletSnapshot.exists) {
      throw new HttpsError("failed-precondition", "لم يتم إنشاء المحفظة بعد.");
    }

    const balance = walletSnapshot.data().balance;
    if (!Number.isSafeInteger(balance) || balance < spinCost) {
      throw new HttpsError("failed-precondition", "الرصيد غير كافٍ.");
    }
    const nextBalance = balance - spinCost + prize;
    const result = { balance: nextBalance, prize, prizeIndex };
    transaction.update(walletRef, {
      balance: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(ledgerRef, {
      uid,
      type: "wheel",
      amount: prize - spinCost,
      cost: spinCost,
      prize,
      balanceAfter: nextBalance,
      result,
      createdAt: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

exports.playTableGame = onCall(async (request) => {
  const uid = requireUid(request);
  const { game, choice } = request.data || {};
  const requestId = requireRequestId(request.data?.requestId);
  const bet = requireBet(request.data?.bet);
  let outcome;
  let payout = 0;
  let details;

  if (game === "roulette") {
    const number = randomInt(37);
    const validChoice = ["red", "black", "even", "odd"].includes(choice)
      || (Number.isInteger(choice) && choice >= 0 && choice <= 36);
    if (!validChoice) throw new HttpsError("invalid-argument", "اختيار الروليت غير صالح.");
    const won = typeof choice === "number"
      ? choice === number
      : choice === "red"
        ? redNumbers.has(number)
        : choice === "black"
          ? number !== 0 && !redNumbers.has(number)
          : choice === "even"
            ? number !== 0 && number % 2 === 0
            : number % 2 === 1;
    payout = won ? bet * (typeof choice === "number" ? 36 : 2) : 0;
    outcome = won ? "فوز" : "خسارة";
    details = { number, color: number === 0 ? "green" : redNumbers.has(number) ? "red" : "black" };
  } else if (game === "slots") {
    const symbols = Array.from({ length: 3 }, () => slotSymbols[randomInt(slotSymbols.length)]);
    const counts = new Map();
    for (const symbol of symbols) counts.set(symbol, (counts.get(symbol) || 0) + 1);
    const matching = [...counts].find(([, count]) => count >= 2);
    const multiplier = matching
      ? matching[1] === 3
        ? slotMultipliers[slotSymbols.indexOf(matching[0])]
        : 2
      : 0;
    payout = bet * multiplier;
    outcome = multiplier ? `فوز ×${multiplier}` : "لا يوجد فوز";
    details = { symbols, multiplier };
  } else if (game === "baccarat") {
    if (!["player", "banker", "tie"].includes(choice)) {
      throw new HttpsError("invalid-argument", "اختيار الباكارات غير صالح.");
    }
    const draw = () => {
      const rank = randomInt(13) + 1;
      return rank >= 10 ? 0 : rank;
    };
    const player = [draw(), draw()];
    const banker = [draw(), draw()];
    let playerTotal = player.reduce((sum, card) => sum + card, 0) % 10;
    let bankerTotal = banker.reduce((sum, card) => sum + card, 0) % 10;
    const natural = playerTotal >= 8 || bankerTotal >= 8;
    let playerThird = null;
    if (!natural && playerTotal <= 5) {
      playerThird = draw();
      player.push(playerThird);
      playerTotal = (playerTotal + playerThird) % 10;
    }
    if (!natural) {
      const bankerDraws = playerThird === null
        ? bankerTotal <= 5
        : bankerTotal <= 2
          || (bankerTotal === 3 && playerThird !== 8)
          || (bankerTotal === 4 && playerThird >= 2 && playerThird <= 7)
          || (bankerTotal === 5 && playerThird >= 4 && playerThird <= 7)
          || (bankerTotal === 6 && (playerThird === 6 || playerThird === 7));
      if (bankerDraws) {
        banker.push(draw());
        bankerTotal = (bankerTotal + banker[banker.length - 1]) % 10;
      }
    }
    const winner = playerTotal === bankerTotal ? "tie" : playerTotal > bankerTotal ? "player" : "banker";
    if (choice === winner) {
      payout = winner === "tie" ? bet * 9 : winner === "banker" ? bet + Math.floor(bet * 0.95) : bet * 2;
    }
    outcome = winner === "tie" ? "تعادل" : winner === "player" ? "فوز اللاعب" : "فوز البنك";
    details = { playerTotal, bankerTotal, playerCards: player, bankerCards: banker, winner };
  } else {
    throw new HttpsError("invalid-argument", "اللعبة غير مدعومة.");
  }

  const walletRef = db.collection("wallets").doc(uid);
  const ledgerRef = transactionRef(uid, game, requestId);
  return db.runTransaction(async (transaction) => {
    const [walletSnapshot, existingTransaction] = await Promise.all([
      transaction.get(walletRef),
      transaction.get(ledgerRef),
    ]);
    if (existingTransaction.exists) return existingTransaction.data().result;
    if (!walletSnapshot.exists) {
      throw new HttpsError("failed-precondition", "لم يتم إنشاء المحفظة بعد.");
    }

    const balance = walletSnapshot.data().balance;
    if (!Number.isSafeInteger(balance) || balance < bet) {
      throw new HttpsError("failed-precondition", "الرصيد غير كافٍ.");
    }
    const nextBalance = balance - bet + payout;
    const result = { balance: nextBalance, bet, payout, outcome, ...details };
    transaction.update(walletRef, {
      balance: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(ledgerRef, {
      uid,
      type: game,
      choice,
      amount: payout - bet,
      bet,
      payout,
      balanceAfter: nextBalance,
      result,
      createdAt: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

exports.startBlackjack = onCall(async (request) => {
  const uid = requireUid(request);
  const requestId = requireRequestId(request.data?.requestId);
  const bet = requireBet(request.data?.bet, { even: true });
  const walletRef = db.collection("wallets").doc(uid);
  const sessionId = `${uid}_blackjack_${requestId}`;
  const sessionRef = db.collection("gameSessions").doc(sessionId);
  const wagerRef = transactionRef(uid, "blackjack_wager", requestId);
  const settlementRef = transactionRef(uid, "blackjack_payout", requestId);
  const deck = shuffledDeck();
  const playerCards = [deck[0], deck[2]];
  const dealerCards = [deck[1], deck[3]];
  const playerTotal = blackjackValue(playerCards);
  const dealerTotal = blackjackValue(dealerCards);
  let outcome = null;
  let payout = null;
  if (playerTotal === 21 || dealerTotal === 21) {
    if (playerTotal === 21 && dealerTotal === 21) {
      outcome = "تعادل";
      payout = bet;
    } else if (playerTotal === 21) {
      outcome = "بلاك جاك";
      payout = bet * 2.5;
    } else {
      outcome = "خسارة";
      payout = 0;
    }
  }

  return db.runTransaction(async (transaction) => {
    const [walletSnapshot, sessionSnapshot] = await Promise.all([
      transaction.get(walletRef),
      transaction.get(sessionRef),
    ]);
    if (sessionSnapshot.exists) return publicBlackjack(sessionId, sessionSnapshot.data());
    if (!walletSnapshot.exists) {
      throw new HttpsError("failed-precondition", "لم يتم إنشاء المحفظة بعد.");
    }
    const balance = walletSnapshot.data().balance;
    if (!Number.isSafeInteger(balance) || balance < bet) {
      throw new HttpsError("failed-precondition", "الرصيد غير كافٍ.");
    }

    const nextBalance = balance - bet + (payout || 0);
    const session = {
      uid,
      game: "blackjack",
      status: outcome ? "complete" : "playing",
      playerCards,
      dealerCards,
      deck,
      nextCard: 4,
      bet,
      outcome,
      balanceAfter: nextBalance,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    transaction.update(walletRef, {
      balance: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(sessionRef, session);
    transaction.create(wagerRef, {
      uid,
      type: "blackjack_wager",
      amount: -bet,
      bet,
      balanceAfter: balance - bet,
      createdAt: FieldValue.serverTimestamp(),
    });

    if (outcome) {
      transaction.create(settlementRef, {
        uid,
        type: "blackjack_payout",
        amount: payout,
        bet,
        payout,
        outcome,
        balanceAfter: nextBalance,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    return publicBlackjack(sessionId, session);
  });
});

exports.actBlackjack = onCall(async (request) => {
  const uid = requireUid(request);
  const { sessionId, action } = request.data || {};
  const requestId = requireRequestId(request.data?.requestId);
  if (typeof sessionId !== "string" || !sessionId.startsWith(`${uid}_blackjack_`)) {
    throw new HttpsError("invalid-argument", "جلسة البلاك جاك غير صالحة.");
  }
  if (!["hit", "stand"].includes(action)) {
    throw new HttpsError("invalid-argument", "حركة البلاك جاك غير صالحة.");
  }

  const sessionRef = db.collection("gameSessions").doc(sessionId);
  const walletRef = db.collection("wallets").doc(uid);
  const actionRef = transactionRef(uid, "blackjack_action", requestId);
  const settlementRef = db.collection("transactions").doc(`${uid}_blackjack_settle_${sessionId}`);

  return db.runTransaction(async (transaction) => {
    const [sessionSnapshot, actionSnapshot, walletSnapshot] = await Promise.all([
      transaction.get(sessionRef),
      transaction.get(actionRef),
      transaction.get(walletRef),
    ]);
    if (actionSnapshot.exists) {
      const saved = actionSnapshot.data();
      if (saved.sessionId !== sessionId) {
        throw new HttpsError("already-exists", "معرّف الحركة مستخدم في جلسة أخرى.");
      }
      return saved.result;
    }
    if (!sessionSnapshot.exists || !walletSnapshot.exists) {
      throw new HttpsError("not-found", "جلسة اللعبة غير موجودة.");
    }
    const session = sessionSnapshot.data();
    if (session.uid !== uid || session.status !== "playing") {
      throw new HttpsError("failed-precondition", "جلسة اللعبة ليست نشطة.");
    }

    let playerCards = session.playerCards;
    let dealerCards = session.dealerCards;
    let nextCard = session.nextCard;
    let outcome = null;
    let payout = 0;

    if (action === "hit") {
      playerCards = [...playerCards, session.deck[nextCard]];
      nextCard += 1;
      if (blackjackValue(playerCards) > 21) outcome = "خسارة";
    } else {
      while (blackjackValue(dealerCards) < 17) {
        dealerCards = [...dealerCards, session.deck[nextCard]];
        nextCard += 1;
      }
      const playerTotal = blackjackValue(playerCards);
      const dealerTotal = blackjackValue(dealerCards);
      outcome = dealerTotal > 21 || playerTotal > dealerTotal
        ? "فوز"
        : playerTotal === dealerTotal
          ? "تعادل"
          : "خسارة";
      payout = outcome === "فوز" ? session.bet * 2 : outcome === "تعادل" ? session.bet : 0;
    }

    const nextBalance = walletSnapshot.data().balance + payout;
    const updatedSession = {
      ...session,
      playerCards,
      dealerCards,
      nextCard,
      status: outcome ? "complete" : "playing",
      outcome,
      balanceAfter: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    };
    const result = publicBlackjack(sessionId, updatedSession);
    transaction.update(sessionRef, {
      playerCards,
      dealerCards,
      nextCard,
      status: updatedSession.status,
      outcome,
      balanceAfter: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (outcome) {
      transaction.update(walletRef, {
        balance: nextBalance,
        updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.create(settlementRef, {
        uid,
        type: "blackjack_payout",
        amount: payout,
        bet: session.bet,
        payout,
        outcome,
        balanceAfter: nextBalance,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    transaction.create(actionRef, {
      uid,
      type: "blackjack_action",
      sessionId,
      action,
      result,
      createdAt: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

exports.startVideoPoker = onCall(async (request) => {
  const uid = requireUid(request);
  const requestId = requireRequestId(request.data?.requestId);
  const bet = requireBet(request.data?.bet);
  const walletRef = db.collection("wallets").doc(uid);
  const sessionId = `${uid}_video_poker_${requestId}`;
  const sessionRef = db.collection("gameSessions").doc(sessionId);
  const wagerRef = transactionRef(uid, "video_poker_wager", requestId);
  const deck = shuffledDeck();
  const cards = deck.slice(0, 5);
  const remainingDeck = deck.slice(5);

  return db.runTransaction(async (transaction) => {
    const [walletSnapshot, sessionSnapshot] = await Promise.all([
      transaction.get(walletRef),
      transaction.get(sessionRef),
    ]);
    if (sessionSnapshot.exists) {
      const saved = sessionSnapshot.data();
      return {
        sessionId,
        status: saved.status,
        cards: saved.cards,
        balance: saved.balanceAfter,
        handName: saved.handName || null,
        payout: saved.payout || 0,
      };
    }
    if (!walletSnapshot.exists) {
      throw new HttpsError("failed-precondition", "لم يتم إنشاء المحفظة بعد.");
    }
    const balance = walletSnapshot.data().balance;
    if (!Number.isSafeInteger(balance) || balance < bet) {
      throw new HttpsError("failed-precondition", "الرصيد غير كافٍ.");
    }
    const nextBalance = balance - bet;
    transaction.update(walletRef, {
      balance: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(sessionRef, {
      uid,
      game: "video_poker",
      status: "draw",
      bet,
      cards,
      deck: remainingDeck,
      balanceAfter: nextBalance,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(wagerRef, {
      uid,
      type: "video_poker_wager",
      amount: -bet,
      bet,
      balanceAfter: nextBalance,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { sessionId, status: "draw", cards, balance: nextBalance };
  });
});

exports.drawVideoPoker = onCall(async (request) => {
  const uid = requireUid(request);
  const { sessionId, holds } = request.data || {};
  const requestId = requireRequestId(request.data?.requestId);
  if (typeof sessionId !== "string" || !sessionId.startsWith(`${uid}_video_poker_`)) {
    throw new HttpsError("invalid-argument", "جلسة البوكر غير صالحة.");
  }
  if (!Array.isArray(holds) || holds.length !== 5 || holds.some((hold) => typeof hold !== "boolean")) {
    throw new HttpsError("invalid-argument", "اختر خمس خانات صالحة للاحتفاظ بالأوراق.");
  }

  const sessionRef = db.collection("gameSessions").doc(sessionId);
  const walletRef = db.collection("wallets").doc(uid);
  const actionRef = transactionRef(uid, "video_poker_draw", requestId);
  const settlementRef = db.collection("transactions").doc(`${uid}_video_poker_settle_${sessionId}`);

  return db.runTransaction(async (transaction) => {
    const [sessionSnapshot, actionSnapshot, walletSnapshot] = await Promise.all([
      transaction.get(sessionRef),
      transaction.get(actionRef),
      transaction.get(walletRef),
    ]);
    if (actionSnapshot.exists) {
      const saved = actionSnapshot.data();
      if (saved.sessionId !== sessionId) {
        throw new HttpsError("already-exists", "معرّف السحب مستخدم في جلسة أخرى.");
      }
      return saved.result;
    }
    if (!sessionSnapshot.exists || !walletSnapshot.exists) {
      throw new HttpsError("not-found", "جلسة اللعبة غير موجودة.");
    }
    const session = sessionSnapshot.data();
    if (session.uid !== uid || session.status !== "draw") {
      throw new HttpsError("failed-precondition", "جلسة البوكر ليست جاهزة للسحب.");
    }

    let nextCard = 0;
    const cards = session.cards.map((card, index) => {
      if (holds[index]) return card;
      const replacement = session.deck[nextCard];
      nextCard += 1;
      return replacement;
    });
    const hand = pokerResult(cards);
    const payout = session.bet * hand.multiplier;
    const nextBalance = walletSnapshot.data().balance + payout;
    const result = {
      sessionId,
      status: "complete",
      cards,
      handName: hand.name,
      multiplier: hand.multiplier,
      payout,
      balance: nextBalance,
    };

    transaction.update(sessionRef, {
      status: "complete",
      cards,
      handName: hand.name,
      payout,
      balanceAfter: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.update(walletRef, {
      balance: nextBalance,
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(settlementRef, {
      uid,
      type: "video_poker_payout",
      amount: payout,
      bet: session.bet,
      payout,
      handName: hand.name,
      balanceAfter: nextBalance,
      createdAt: FieldValue.serverTimestamp(),
    });
    transaction.create(actionRef, {
      uid,
      type: "video_poker_draw",
      sessionId,
      result,
      createdAt: FieldValue.serverTimestamp(),
    });
    return result;
  });
});

exports.getGameSession = onCall(async (request) => {
  const uid = requireUid(request);
  const { sessionId } = request.data || {};
  if (typeof sessionId !== "string"
      || (!sessionId.startsWith(`${uid}_blackjack_`) && !sessionId.startsWith(`${uid}_video_poker_`))) {
    throw new HttpsError("invalid-argument", "معرّف جلسة اللعبة غير صالح.");
  }

  const snapshot = await db.collection("gameSessions").doc(sessionId).get();
  if (!snapshot.exists || snapshot.data().uid !== uid) {
    throw new HttpsError("not-found", "جلسة اللعبة غير موجودة.");
  }
  const session = snapshot.data();
  if (session.game === "blackjack") return publicBlackjack(sessionId, session);
  if (session.game === "video_poker") {
    return {
      sessionId,
      status: session.status,
      cards: session.cards,
      balance: session.balanceAfter,
      handName: session.handName || null,
      payout: session.payout || 0,
    };
  }
  throw new HttpsError("failed-precondition", "نوع اللعبة غير مدعوم.");
});
