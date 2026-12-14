const byId = (id) => document.getElementById(id);
const formatChips = (amount) => new Intl.NumberFormat("fr-FR").format(amount);
const formatHandle = (username) => `@${username}`;
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
})[character]);

let currentUser = null;
let upcomingTournament = null;
let currentTournament = null;
let lastSnapshot = null;
let refreshing = false;
let submitting = false;

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Une erreur est survenue.");
  return payload;
}

function setFormMode(mode) {
  const login = mode === "login";
  byId("login-form").classList.toggle("hidden", !login);
  byId("register-form").classList.toggle("hidden", login);
  byId("auth-title").textContent = login ? "Bienvenue" : "Créer un compte";
  byId("auth-error").textContent = "";
  document.querySelectorAll(".auth-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.form === mode);
  });
}

function renderAccount() {
  const signedIn = Boolean(currentUser);
  byId("auth-panel").classList.toggle("hidden", signedIn);
  byId("account-panel").classList.toggle("hidden", !signedIn);
  byId("top-user").textContent = signedIn
    ? `Bonjour ${formatHandle(currentUser.username)}`
    : "Jetons fictifs uniquement";

  if (!signedIn) {
    byId("register-button").disabled = true;
    byId("register-note").textContent = "Créez un compte ou connectez-vous pour vous inscrire.";
    return;
  }

  byId("account-username").textContent = formatHandle(currentUser.username);
  byId("account-number").textContent = currentUser.accountNumber;
  byId("account-chips").textContent = formatChips(currentUser.chips);
  const stats = currentUser.stats;
  byId("account-rank").textContent = stats.globalRank ? `#${stats.globalRank}` : "Non classé";
  byId("account-tournaments").textContent = formatChips(stats.tournamentsPlayed);
  byId("account-tournament-wins").textContent = formatChips(stats.tournamentsWon);
  byId("account-hands").textContent = formatChips(stats.handsPlayed);
  byId("account-hand-wins").textContent = formatChips(stats.handsWon);
  byId("account-win-rate").textContent = `${stats.handsWinRate} %`;
  byId("account-prizes").textContent = formatChips(stats.prizeChips);
}

function renderUpcoming() {
  if (!upcomingTournament) return;
  const tournament = upcomingTournament;
  const start = new Date(tournament.scheduledAt);
  byId("tournament-title").textContent = `Freeroll de ${start.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  })} UTC`;
  byId("entry-count").textContent = `${tournament.playersCount} / ${tournament.capacity}`;
  const registered = tournament.isRegistered;
  const available = tournament.status === "registration" &&
    tournament.canRegister !== false &&
    tournament.playersCount < tournament.capacity;
  byId("register-button").disabled = !currentUser || registered || !available || submitting;
  byId("register-button").textContent = registered
    ? "Vous êtes inscrit"
    : tournament.playersCount >= tournament.capacity
      ? "Tournoi complet"
      : "Inscription au freeroll";
  byId("register-note").textContent = registered
    ? "Votre siège est réservé. Le tournoi commencera à l’heure prévue."
    : tournament.canRegister === false
      ? "Terminez votre freeroll en cours pour vous inscrire au suivant."
    : currentUser
      ? "Entrée gratuite. Le tournoi commence au moins avec deux joueurs."
      : "Créez un compte ou connectez-vous pour vous inscrire.";
  byId("tournament-status").innerHTML = tournament.status === "registration"
    ? "<i></i> INSCRIPTIONS"
    : escapeHtml(tournament.status.toUpperCase());
  byId("entrant-list").innerHTML = tournament.players.length
    ? tournament.players.map((player) =>
        `<span class="entrant-chip">${escapeHtml(formatHandle(player.username))}</span>`,
      ).join("")
    : '<span class="muted">Les inscriptions sont ouvertes. Soyez le premier à rejoindre la table.</span>';
}

function cardMarkup(card, hidden = false) {
  if (hidden) return '<span class="playing-card back" aria-label="Carte cachée">▧</span>';
  const red = card.suit === "♥" || card.suit === "♦";
  return `<span class="playing-card${red ? " red" : ""}" aria-label="${escapeHtml(card.rank)} ${escapeHtml(card.suit)}"><span>${escapeHtml(card.rank)}</span><span class="suit">${escapeHtml(card.suit)}</span></span>`;
}

function renderPlayers(tournament) {
  const game = tournament.game;
  byId("online-players").innerHTML = tournament.players.map((player) => {
    const isMe = player.username === currentUser?.username;
    const cards = player.cards.length
      ? player.cards.map((card) => cardMarkup(card)).join("")
      : game && player.status === "playing"
        ? cardMarkup(null, true) + cardMarkup(null, true)
        : "";
    const state = player.status === "winner"
      ? "Gagnant"
      : player.status === "eliminated"
      ? "Éliminé"
      : player.status === "registered"
        ? "Inscrit"
        : player.folded
          ? "Couché"
          : player.allIn
            ? "À tapis"
            : player.isTurn
              ? "À son tour"
              : player.bet > 0
                ? `Mise ${formatChips(player.bet)}`
                : "";
    return `
      <article class="online-seat${player.isTurn ? " active" : ""}${isMe ? " me" : ""}${player.status === "eliminated" ? " eliminated" : ""}">
        <div class="online-seat-head">
          <span class="avatar${isMe ? " avatar-human" : ""}">${escapeHtml(player.username.slice(0, 1).toUpperCase())}</span>
          <strong class="online-seat-name">${escapeHtml(formatHandle(player.username))}${isMe ? " (vous)" : ""}</strong>
          <span class="online-seat-stack">${formatChips(player.chips)}</span>
        </div>
        <div class="online-seat-meta"><span>${escapeHtml(state)}</span>${player.handName ? `<span>${escapeHtml(player.handName)}</span>` : ""}</div>
        ${cards ? `<div class="online-seat-cards">${cards}</div>` : ""}
      </article>
    `;
  }).join("");
}

function renderActions(tournament) {
  const target = byId("online-actions");
  const game = tournament.game;
  const me = tournament.myEntry;
  if (tournament.status === "completed" || tournament.status === "cancelled") {
    target.innerHTML = `<p class="turn-hint">${tournament.status === "completed" ? "Tournoi terminé. Consultez le classement et les gains ci-dessous." : "Le tournoi a été annulé faute de joueurs inscrits."}</p>`;
    return;
  }
  if (!game || tournament.status !== "in_progress") {
    target.innerHTML = '<p class="turn-hint">Votre place est réservée. La table ouvrira à l’heure prévue.</p>';
    return;
  }
  if (game.stage === "showdown") {
    target.innerHTML = `<p class="turn-hint">${escapeHtml(game.message)} Prochaine main dans quelques secondes…</p>`;
    return;
  }
  if (!me?.isTurn) {
    const actor = tournament.players.find((player) => player.isTurn);
    target.innerHTML = `<p class="turn-hint">${actor ? `Au tour de ${escapeHtml(formatHandle(actor.username))}.` : "La table prépare la prochaine action."} Les actions expirent après 30 secondes.</p>`;
    return;
  }

  const human = tournament.players.find((player) => player.username === currentUser.username);
  const callAmount = Math.min(Math.max(0, game.currentBet - (human?.bet ?? 0)), me.chips);
  const maximumRaise = Math.max(0, me.chips - callAmount);
  const canRaise = maximumRaise > 0;
  const previous = byId("online-raise-amount")?.value;
  const defaultRaise = Math.min(game.minRaise, maximumRaise);
  target.innerHTML = `
    <p class="turn-hint">${callAmount ? `À suivre : ${formatChips(callAmount)} jetons.` : "À vous de jouer. Vous pouvez parler ou miser."}</p>
    <button class="action-button danger" data-action="fold">Se coucher</button>
    <button class="action-button primary" data-action="check-call">${callAmount ? `Suivre · ${formatChips(callAmount)}` : "Parole"}</button>
    <div class="raise-control">
      <label for="online-raise-amount">Relance supplémentaire</label>
      <input id="online-raise-amount" type="number" min="${game.minRaise}" max="${maximumRaise}" step="10" value="${escapeHtml(previous || defaultRaise)}" ${canRaise ? "" : "disabled"}>
      <button class="action-button" data-action="raise" ${canRaise ? "" : "disabled"}>Relancer</button>
    </div>
  `;
  target.querySelector('[data-action="fold"]').addEventListener("click", () => submitAction("fold"));
  target.querySelector('[data-action="check-call"]').addEventListener("click", () => submitAction("check-call"));
  target.querySelector('[data-action="raise"]').addEventListener("click", () => {
    const raiseBy = Number(byId("online-raise-amount").value);
    if (Number.isSafeInteger(raiseBy) && raiseBy >= game.minRaise && raiseBy <= maximumRaise) {
      submitAction("raise", raiseBy);
    }
  });
}

function renderPayouts(tournament) {
  const target = byId("payout-list");
  if (!tournament.payouts.length) {
    target.innerHTML = "";
    return;
  }
  target.innerHTML = `
    <h3>Résultats du freeroll</h3>
    ${[...tournament.payouts].sort((first, second) => first.place - second.place).map((payout) => `
      <div class="payout-row"><span>${payout.place}. ${escapeHtml(formatHandle(payout.username))}</span><strong>+${formatChips(payout.amount)} jetons</strong></div>
    `).join("")}
  `;
}

function renderTournament(tournament) {
  const show = Boolean(tournament && ["in_progress", "completed", "cancelled"].includes(tournament.status));
  byId("table-panel").classList.toggle("hidden", !show);
  if (!show) return;

  currentTournament = tournament;
  const game = tournament.game;
  byId("online-table-title").textContent = tournament.status === "completed"
    ? "Freeroll terminé"
    : tournament.status === "cancelled"
      ? "Freeroll annulé"
      : `Freeroll · manche ${game?.handNumber ?? 0}`;
  byId("hand-label").textContent = game?.stage
    ? ({ preflop: "Pré-flop", flop: "Flop", turn: "Turn", river: "River", showdown: "Showdown" })[game.stage]
    : "En attente";
  byId("blind-label").textContent = game ? `${formatChips(game.smallBlind)} / ${formatChips(game.bigBlind)}` : "10 / 20";
  byId("online-pot").textContent = formatChips(game?.pot ?? 0);
  byId("online-board").innerHTML = (game?.board ?? []).map((card) => cardMarkup(card)).join("");
  byId("online-message").textContent = game?.message ?? "";
  renderPlayers(tournament);
  renderActions(tournament);
  renderPayouts(tournament);
}

function renderLeaderboard(players) {
  const target = byId("leaderboard");
  target.innerHTML = players.length
    ? players.map((player) => `
        <li>
          <span>${escapeHtml(formatHandle(player.username))}</span>
          <strong>${formatChips(player.prizeChips)}</strong>
          <small>${formatChips(player.tournamentsWon)} tournoi(x) gagné(s) · ${formatChips(player.handsWon)}/${formatChips(player.handsPlayed)} mains (${player.handsWinRate} %)</small>
        </li>
      `).join("")
    : '<li class="muted">Les gains apparaîtront ici.</li>';
}

function renderCountdown() {
  if (!upcomingTournament) return;
  const remaining = Math.max(0, upcomingTournament.scheduledAt - Date.now());
  if (remaining === 0) {
    byId("countdown-label").textContent = "Démarrage du tournoi";
    byId("countdown").textContent = "00:00:00";
    return;
  }
  const hours = Math.floor(remaining / 3_600_000);
  const minutes = Math.floor((remaining % 3_600_000) / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1_000);
  byId("countdown-label").textContent = "Départ dans";
  byId("countdown").textContent = [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function render(snapshot) {
  lastSnapshot = snapshot;
  currentUser = snapshot.user;
  upcomingTournament = snapshot.upcoming;
  renderAccount();
  renderUpcoming();
  renderTournament(snapshot.mine);
  renderLeaderboard(snapshot.leaderboard ?? []);
  renderCountdown();
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const me = await api("/api/me");
    currentUser = me.user;
    renderAccount();
    const [tournaments, leaderboard] = await Promise.all([
      api("/api/tournaments"),
      api("/api/leaderboard"),
    ]);
    render({ ...tournaments, leaderboard: leaderboard.players });
  } catch (error) {
    byId("register-note").textContent = error.message;
  } finally {
    refreshing = false;
  }
}

async function submitAction(action, raiseBy) {
  if (!currentTournament || submitting) return;
  submitting = true;
  renderActions(currentTournament);
  try {
    const payload = { action };
    if (raiseBy !== undefined) payload.raiseBy = raiseBy;
    const response = await api(`/api/tournaments/${encodeURIComponent(currentTournament.id)}/action`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    renderTournament(response.tournament);
    await refresh();
  } catch (error) {
    byId("online-message").textContent = error.message;
  } finally {
    submitting = false;
  }
}

async function authenticate(path, form) {
  const data = Object.fromEntries(new FormData(form).entries());
  byId("auth-error").textContent = "";
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    await api(path, { method: "POST", body: JSON.stringify(data) });
    form.reset();
    await refresh();
  } catch (error) {
    byId("auth-error").textContent = error.message;
  } finally {
    submit.disabled = false;
  }
}

document.querySelectorAll(".auth-tab").forEach((tab) => {
  tab.addEventListener("click", () => setFormMode(tab.dataset.form));
});
byId("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  authenticate("/api/auth/login", event.currentTarget);
});
byId("register-form").addEventListener("submit", (event) => {
  event.preventDefault();
  authenticate("/api/auth/register", event.currentTarget);
});
byId("logout-button").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    currentUser = null;
    await refresh();
  } catch (error) {
    byId("auth-error").textContent = error.message;
  }
});
byId("register-button").addEventListener("click", async () => {
  if (!upcomingTournament || submitting) return;
  submitting = true;
  renderUpcoming();
  try {
    await api(`/api/tournaments/${encodeURIComponent(upcomingTournament.id)}/register`, {
      method: "POST",
      body: "{}",
    });
    await refresh();
  } catch (error) {
    byId("register-note").textContent = error.message;
  } finally {
    submitting = false;
    renderUpcoming();
  }
});

await refresh();
window.setInterval(renderCountdown, 1_000);
window.setInterval(refresh, 2_000);
