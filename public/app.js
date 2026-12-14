import { compareHands, createDeck, estimatePreflopStrength, evaluateHand } from "./game.js";

const STARTING_CHIPS = 1_000;
const SMALL_BLIND = 10;
const BIG_BLIND = 20;
const PLAYER_COUNT = 4;
const players = [
  { name: "Vous", human: true, chips: STARTING_CHIPS, cards: [], bet: 0, committed: 0, folded: false, allIn: false, acted: false },
  { name: "Mia", human: false, chips: STARTING_CHIPS, cards: [], bet: 0, committed: 0, folded: false, allIn: false, acted: false },
  { name: "Victor", human: false, chips: STARTING_CHIPS, cards: [], bet: 0, committed: 0, folded: false, allIn: false, acted: false },
  { name: "Léo", human: false, chips: STARTING_CHIPS, cards: [], bet: 0, committed: 0, folded: false, allIn: false, acted: false },
];

const state = {
  deck: [],
  board: [],
  stage: "ready",
  button: -1,
  actor: -1,
  currentBet: 0,
  minRaise: BIG_BLIND,
  handNumber: 0,
  message: "La partie commence. Bonne chance !",
  winners: [],
  botPending: false,
};

const stageNames = {
  preflop: "Pré-flop",
  flop: "Flop",
  turn: "Turn",
  river: "River",
  showdown: "Fin de la main",
};
const seatPositions = ["bottom-right", "bottom-left", "top-left", "top-right"];

const byId = (id) => document.getElementById(id);
const formatChips = (amount) => new Intl.NumberFormat("fr-FR").format(amount);

function randomCrypto() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 0x1_0000_0000;
}

function takeChips(player, amount) {
  const paid = Math.min(amount, player.chips);
  player.chips -= paid;
  player.bet += paid;
  player.committed += paid;
  player.allIn = player.chips === 0;
  return paid;
}

function activePlayers() {
  return players.filter((player) => !player.folded);
}

function playersAbleToAct() {
  return players.filter((player) => !player.folded && !player.allIn);
}

function nextActor(startIndex) {
  for (let offset = 0; offset < PLAYER_COUNT; offset += 1) {
    const index = (startIndex + offset + PLAYER_COUNT) % PLAYER_COUNT;
    if (!players[index].folded && !players[index].allIn) return index;
  }
  return -1;
}

function potSize() {
  return players.reduce((total, player) => total + player.committed, 0);
}

function streetComplete() {
  return playersAbleToAct().every((player) => player.acted && player.bet === state.currentBet);
}

function beginHand() {
  state.handNumber += 1;
  state.stage = "preflop";
  state.deck = createDeck(randomCrypto);
  state.board = [];
  state.currentBet = 0;
  state.minRaise = BIG_BLIND;
  state.winners = [];
  state.botPending = false;
  state.message = "Les cartes sont distribuées.";

  for (const player of players) {
    if (player.chips < BIG_BLIND * 2) player.chips = STARTING_CHIPS;
    player.cards = [];
    player.bet = 0;
    player.committed = 0;
    player.folded = false;
    player.allIn = false;
    player.acted = false;
  }

  state.button = (state.button + 1) % PLAYER_COUNT;
  const smallBlindIndex = (state.button + 1) % PLAYER_COUNT;
  const bigBlindIndex = (state.button + 2) % PLAYER_COUNT;

  for (let cardIndex = 0; cardIndex < 2; cardIndex += 1) {
    for (let offset = 0; offset < PLAYER_COUNT; offset += 1) {
      const index = (state.button + offset) % PLAYER_COUNT;
      players[index].cards.push(state.deck.pop());
    }
  }

  takeChips(players[smallBlindIndex], SMALL_BLIND);
  takeChips(players[bigBlindIndex], BIG_BLIND);
  state.currentBet = Math.max(...players.map((player) => player.bet));
  state.actor = nextActor((bigBlindIndex + 1) % PLAYER_COUNT);
  render();
  continueHand();
}

function continueHand() {
  if (state.stage === "showdown") {
    render();
    return;
  }

  if (activePlayers().length === 1) {
    awardUncontestedPot(activePlayers()[0]);
    return;
  }

  if (streetComplete()) {
    advanceStreet();
    return;
  }

  if (state.actor < 0 || players[state.actor].folded || players[state.actor].allIn) {
    state.actor = nextActor((state.actor + 1 + PLAYER_COUNT) % PLAYER_COUNT);
    if (state.actor < 0) {
      advanceStreet();
      return;
    }
  }

  render();
  if (!players[state.actor].human && !state.botPending) {
    state.botPending = true;
    window.setTimeout(() => {
      state.botPending = false;
      if (state.stage !== "showdown" && state.actor >= 0 && !players[state.actor].human) {
        playBotTurn(state.actor);
      }
    }, 650);
  }
}

function advanceStreet() {
  if (activePlayers().length <= 1) {
    awardUncontestedPot(activePlayers()[0]);
    return;
  }

  if (state.board.length === 5) {
    settleShowdown();
    return;
  }

  state.deck.pop();
  if (state.board.length === 0) {
    state.board.push(state.deck.pop(), state.deck.pop(), state.deck.pop());
    state.stage = "flop";
    state.message = "Le flop est dévoilé.";
  } else {
    state.board.push(state.deck.pop());
    state.stage = state.board.length === 4 ? "turn" : "river";
    state.message = state.stage === "turn" ? "La turn est dévoilée." : "La river est dévoilée.";
  }

  state.currentBet = 0;
  state.minRaise = BIG_BLIND;
  for (const player of players) {
    player.bet = 0;
    player.acted = false;
  }

  state.actor = nextActor((state.button + 1) % PLAYER_COUNT);
  if (state.actor < 0) {
    advanceStreet();
    return;
  }
  continueHand();
}

function awardUncontestedPot(winner) {
  const amount = potSize();
  winner.chips += amount;
  state.winners = [players.indexOf(winner)];
  state.stage = "showdown";
  state.actor = -1;
  state.message = `${winner.name} remporte le pot de ${formatChips(amount)} jetons.`;
  render();
}

function settleShowdown() {
  state.stage = "showdown";
  state.actor = -1;
  const eligible = players
    .map((player, index) => ({ player, index }))
    .filter(({ player }) => !player.folded);
  const hands = new Map(eligible.map(({ player, index }) => [
    index,
    evaluateHand([...player.cards, ...state.board]),
  ]));
  const levels = [...new Set(players.map((player) => player.committed).filter(Boolean))]
    .sort((first, second) => first - second);
  const payouts = Array(PLAYER_COUNT).fill(0);
  let previousLevel = 0;

  for (const level of levels) {
    const contributors = players
      .map((player, index) => ({ player, index }))
      .filter(({ player }) => player.committed >= level);
    const pot = (level - previousLevel) * contributors.length;
    let contenders = contributors
      .filter(({ player }) => !player.folded)
      .map(({ index }) => index);
    if (contenders.length === 0) contenders = eligible.map(({ index }) => index);
    const winners = contenders.reduce((best, index) => {
      if (best.length === 0) return [index];
      const comparison = compareHands(hands.get(index), hands.get(best[0]));
      if (comparison > 0) return [index];
      if (comparison === 0) return [...best, index];
      return best;
    }, []);

    const share = Math.floor(pot / winners.length);
    let remainder = pot - share * winners.length;
    for (const index of winners) payouts[index] += share;

    const orderedWinners = [...winners].sort(
      (first, second) =>
        (first - state.button + PLAYER_COUNT) % PLAYER_COUNT -
        (second - state.button + PLAYER_COUNT) % PLAYER_COUNT,
    );
    for (const index of orderedWinners) {
      if (remainder === 0) break;
      payouts[index] += 1;
      remainder -= 1;
    }
    previousLevel = level;
  }

  players.forEach((player, index) => {
    player.chips += payouts[index];
  });
  state.winners = payouts.map((amount, index) => amount > 0 ? index : -1).filter((index) => index >= 0);
  const bestHand = state.winners.reduce((best, index) => {
    if (best === null || compareHands(hands.get(index), hands.get(best)) > 0) return index;
    return best;
  }, null);
  const winnerNames = state.winners.map((index) => players[index].name).join(" et ");
  state.message = `${winnerNames} remporte${state.winners.length > 1 ? "nt" : ""} avec ${hands.get(bestHand).name.toLowerCase()}.`;
  render();
}

function takeAction(index, action, raiseBy = 0) {
  const player = players[index];
  if (state.stage === "showdown" || state.actor !== index || player.folded || player.allIn) return;

  if (action === "fold") {
    player.folded = true;
    player.acted = true;
    state.message = `${player.name} se couche.`;
  } else if (action === "check-call") {
    const amountToCall = Math.max(0, state.currentBet - player.bet);
    const paid = takeChips(player, amountToCall);
    player.acted = true;
    state.message = amountToCall === 0
      ? `${player.name} parole.`
      : `${player.name} suit${player.allIn ? " à tapis" : ""} pour ${formatChips(paid)}.`;
  } else if (action === "raise") {
    const callAmount = Math.max(0, state.currentBet - player.bet);
    const maximumRaise = Math.max(0, player.chips - callAmount);
    const actualRaise = Math.min(Math.floor(raiseBy), maximumRaise);
    if (actualRaise < state.minRaise && actualRaise < maximumRaise) return;
    const previousBet = state.currentBet;
    const paid = takeChips(player, callAmount + actualRaise);
    state.currentBet = player.bet;
    const raiseSize = state.currentBet - previousBet;
    if (raiseSize > 0) state.minRaise = Math.max(state.minRaise, raiseSize);
    for (const other of players) {
      if (other !== player && !other.folded && !other.allIn) other.acted = false;
    }
    player.acted = true;
    state.message = `${player.name} relance à ${formatChips(state.currentBet)}.`;
    if (paid < callAmount + actualRaise) state.message = `${player.name} est à tapis.`;
  } else {
    return;
  }

  state.actor = (index + 1) % PLAYER_COUNT;
  continueHand();
}

function handStrength(player) {
  if (state.board.length >= 3) {
    const hand = evaluateHand([...player.cards, ...state.board]);
    return Math.min(0.98, 0.07 + hand.rank * 0.095 + (hand.tiebreak[0] ?? 2) / 100);
  }
  return estimatePreflopStrength(player.cards);
}

function playBotTurn(index) {
  const bot = players[index];
  const strength = handStrength(bot);
  const amountToCall = Math.max(0, state.currentBet - bot.bet);
  const random = Math.random();
  const minimumRaise = state.minRaise;

  if (amountToCall > 0 && strength < 0.32 && random < 0.76) {
    takeAction(index, "fold");
    return;
  }

  const canRaise = bot.chips > amountToCall + minimumRaise;
  const wantsToRaise = canRaise && strength > 0.69 && random < (amountToCall ? 0.3 : 0.2);
  if (wantsToRaise) {
    const raiseBy = Math.min(minimumRaise * (1 + Math.floor(Math.random() * 3)), bot.chips - amountToCall);
    takeAction(index, "raise", raiseBy);
    return;
  }

  if (amountToCall === 0 && strength < 0.37 && random < 0.32) {
    takeAction(index, "check-call");
    return;
  }

  takeAction(index, "check-call");
}

function cardMarkup(card, hidden = false, compact = false) {
  if (hidden) {
    return `<span class="playing-card back${compact ? " compact" : ""}" aria-label="Carte cachée">▧</span>`;
  }

  const red = card.suit === "♥" || card.suit === "♦";
  return `<span class="playing-card${red ? " red" : ""}${compact ? " compact" : ""}" aria-label="${card.rank} ${card.suit}"><span>${card.rank}</span><span class="suit">${card.suit}</span></span>`;
}

function renderSeat(index) {
  const player = players[index];
  const seat = byId(`seat-${index}`);
  const isWinner = state.winners.includes(index);
  const showCards = player.human || (state.stage === "showdown" && !player.folded);
  const cards = player.cards.map((card) => cardMarkup(card, !showCards, true)).join("");
  const stateText = player.folded
    ? "Couché"
    : player.allIn
      ? "À tapis"
      : state.actor === index
        ? "À son tour"
        : index === state.button
          ? "Donneur"
          : "";

  seat.className = `seat seat-${seatPositions[index]}${player.folded ? " folded" : ""}${state.actor === index ? " active" : ""}${isWinner ? " winner" : ""}`;
  seat.innerHTML = `
    ${index === state.button ? '<span class="dealer-button" aria-label="Donneur">D</span>' : ""}
    <div class="player-line">
      <span class="avatar${player.human ? " avatar-human" : ""}">${player.name[0]}</span>
      <span class="player-identity"><strong>${player.name}</strong><small>${stateText}</small></span>
      <span class="player-stack">${formatChips(player.chips)}</span>
    </div>
    <div class="seat-cards">${cards}</div>
    ${player.bet > 0 ? `<span class="seat-bet">♦ ${formatChips(player.bet)}</span>` : ""}
  `;
}

function renderActions() {
  const container = byId("actions");
  if (state.stage === "showdown") {
    container.innerHTML = `
      <p class="turn-hint">Main terminée. Prêt pour la prochaine distribution ?</p>
      <button class="action-button primary" data-action="next-hand">Distribuer la main suivante</button>
    `;
    container.querySelector('[data-action="next-hand"]').addEventListener("click", beginHand);
    return;
  }

  if (state.actor !== 0) {
    container.innerHTML = `<p class="turn-hint">${state.actor < 0 ? "La main se prépare…" : `${players[state.actor].name} réfléchit…`}</p>`;
    return;
  }

  const human = players[0];
  const callAmount = Math.min(Math.max(0, state.currentBet - human.bet), human.chips);
  const canCheck = callAmount === 0;
  const maxRaise = human.chips - callAmount;
  const canRaise = maxRaise >= state.minRaise;
  container.innerHTML = `
    <p class="turn-hint">${canCheck ? "Vous pouvez parler ou miser." : `À suivre : ${formatChips(callAmount)} jetons.`}</p>
    <div class="action-buttons">
      <button class="action-button danger" data-action="fold">Se coucher</button>
      <button class="action-button primary" data-action="check-call">${canCheck ? "Parole" : `Suivre · ${formatChips(callAmount)}`}</button>
      <div class="raise-control">
        <label for="raise-amount">Relance supplémentaire</label>
        <input id="raise-amount" type="number" min="${state.minRaise}" max="${maxRaise}" step="10" value="${Math.min(state.minRaise * 2, maxRaise)}" ${canRaise ? "" : "disabled"}>
        <button class="action-button" data-action="raise" ${canRaise ? "" : "disabled"}>Relancer</button>
      </div>
    </div>
  `;

  container.querySelector('[data-action="fold"]').addEventListener("click", () => takeAction(0, "fold"));
  container.querySelector('[data-action="check-call"]').addEventListener("click", () => takeAction(0, "check-call"));
  container.querySelector('[data-action="raise"]').addEventListener("click", () => {
    const input = byId("raise-amount");
    const amount = Number(input.value);
    if (Number.isFinite(amount) && amount >= state.minRaise && amount <= maxRaise) takeAction(0, "raise", amount);
  });
}

function render() {
  byId("board").innerHTML = state.board.map((card) => cardMarkup(card)).join("");
  byId("pot").textContent = formatChips(potSize());
  byId("message").textContent = state.message;
  byId("hand-label").textContent = state.stage === "ready" ? "Prêt à jouer" : stageNames[state.stage] ?? state.stage;
  byId("hand-number").textContent = state.handNumber;
  byId("player-chips").textContent = formatChips(players[0].chips);
  byId("player-state").textContent = players[0].folded
    ? "Main terminée"
    : state.actor === 0
      ? "À vous de jouer"
      : state.stage === "showdown"
        ? (state.winners.includes(0) ? "Main gagnée" : "Main terminée")
        : "En jeu";

  for (let index = 0; index < PLAYER_COUNT; index += 1) renderSeat(index);
  renderActions();
}

byId("new-game").addEventListener("click", () => {
  for (const player of players) player.chips = STARTING_CHIPS;
  state.handNumber = 0;
  state.button = -1;
  beginHand();
});

beginHand();
