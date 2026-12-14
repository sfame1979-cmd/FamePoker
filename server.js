import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { db, generateAccountNumber, readTournament, saveTournament, statements } from "./server/db.js";
import {
  act,
  createTournament,
  nextScheduledAt,
  publicTournament,
  registerPlayer,
  tickTournament,
  tournamentId,
  tournamentOverview,
} from "./server/tournament-engine.js";

const scrypt = promisify(scryptCallback);
const root = resolve(fileURLToPath(new URL("./public", import.meta.url)));
const SESSION_COOKIE = "fame_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
const MAX_BODY_BYTES = 8 * 1024;
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};
const attempts = new Map();

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function publicUser(user) {
  const rank = statements.getUserRank.get(user.id)?.rank ?? null;
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    accountNumber: user.account_number,
    chips: user.chips,
    stats: {
      globalRank: rank,
      handsPlayed: user.online_hands_played,
      handsWon: user.online_hands_won,
      handsWinRate: user.online_hands_played
        ? Math.round((user.online_hands_won / user.online_hands_played) * 1_000) / 10
        : 0,
      tournamentsPlayed: user.online_tournaments_played,
      tournamentsWon: user.online_tournaments_won,
      prizeChips: user.online_prize_chips,
    },
  };
}

function json(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    ...headers,
  });
  response.end(JSON.stringify(value));
}

function rateLimit(request, key) {
  const now = Date.now();
  const forwardedAddress = process.env.TRUST_PROXY === "1"
    ? request.headers["x-forwarded-for"]?.split(",")[0]?.trim()
    : null;
  const address = forwardedAddress || request.socket.remoteAddress || "unknown";
  const id = `${address}:${key}`;
  const entry = attempts.get(id) ?? { count: 0, resetAt: now + 10 * 60_000 };
  if (entry.resetAt <= now) {
    entry.count = 0;
    entry.resetAt = now + 10 * 60_000;
  }
  entry.count += 1;
  attempts.set(id, entry);
  if (entry.count > 10) throw Object.assign(new Error("Trop de tentatives. Réessayez dans quelques minutes."), { status: 429 });
}

async function readJson(request) {
  let raw = "";
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      throw Object.assign(new Error("Requête trop volumineuse."), { status: 413 });
    }
    raw += chunk.toString("utf8");
  }
  if (!raw) return {};

  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Corps JSON invalide."), { status: 400 });
  }
}

function getCookie(request, name) {
  const cookies = request.headers.cookie?.split(";") ?? [];
  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");
    if (separator < 0) continue;
    if (cookie.slice(0, separator).trim() === name) {
      return decodeURIComponent(cookie.slice(separator + 1).trim());
    }
  }
  return null;
}

function sessionCookie(token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function currentUser(request) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || token.length > 200) return null;
  return statements.getSession.get(hashToken(token), Date.now()) ?? null;
}

function requireUser(request) {
  const user = currentUser(request);
  if (!user) throw Object.assign(new Error("Connectez-vous pour continuer."), { status: 401 });
  return user;
}

function requireSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return;
  const expected = `http://${request.headers.host}`;
  const secureExpected = `https://${request.headers.host}`;
  if (origin !== expected && origin !== secureExpected) {
    throw Object.assign(new Error("Origine de requête invalide."), { status: 403 });
  }
}

async function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  statements.deleteExpiredSessions.run(now);
  statements.insertSession.run(hashToken(token), userId, now + SESSION_TTL_MS, now);
  return token;
}

function findTournament(id) {
  if (!/^freeroll-\d+$/.test(id)) {
    throw Object.assign(new Error("Freeroll introuvable."), { status: 404 });
  }
  const row = statements.getTournament.get(id);
  if (!row) throw Object.assign(new Error("Freeroll introuvable."), { status: 404 });
  return readTournament(row);
}

function ensureUpcomingTournament(now = Date.now()) {
  const scheduledAt = nextScheduledAt(now);
  const id = tournamentId(scheduledAt);
  const tournament = createTournament(scheduledAt, now);
  statements.insertTournament.run(
    id,
    scheduledAt,
    tournament.status,
    JSON.stringify(Object.fromEntries(
      Object.entries(tournament).filter(([key]) => !["id", "scheduledAt", "status"].includes(key)),
    )),
    now,
    now,
  );
  return statements.getTournament.get(id);
}

function persistTournament(tournament, now = Date.now()) {
  const transaction = db.transaction(() => {
    for (const event of tournament.statsEvents ?? []) {
      const statement = {
        hand_played: statements.recordOnlineHand,
        hand_won: statements.recordOnlineHandWin,
        tournament_played: statements.recordOnlineTournament,
        tournament_won: statements.recordOnlineTournamentWin,
      }[event.type];
      if (!statement) throw new Error(`Unknown tournament stats event: ${event.type}`);
      for (const userId of event.userIds) statement.run(userId);
    }
    tournament.statsEvents = [];
    if (tournament.status === "completed" && !tournament.prizesPaid) {
      for (const payout of tournament.payouts) {
        if (payout.amount > 0) statements.addPrize.run(payout.amount, payout.amount, payout.userId);
      }
      tournament.prizesPaid = true;
    }
    saveTournament(tournament, now);
  });
  transaction();
}

function tick() {
  const now = Date.now();
  try {
    ensureUpcomingTournament(now);
    for (const row of statements.getRunningTournaments.all()) {
      const tournament = readTournament(row);
      if (tickTournament(tournament, now)) persistTournament(tournament, now);
    }
  } catch (error) {
    console.error("Tournament scheduler error:", error);
  }
}

function validateCredentials(body) {
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const identifier = typeof body.username === "string" ? body.username.trim() : "";
  const username = identifier.startsWith("@") ? identifier.slice(1) : identifier;
  const password = typeof body.password === "string" ? body.password : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Object.assign(new Error("Saisissez une adresse e-mail valide."), { status: 400 });
  }
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    throw Object.assign(new Error("L’identifiant @ doit contenir 3 à 20 lettres, chiffres ou caractères _."), { status: 400 });
  }
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 128) {
    throw Object.assign(new Error("Le mot de passe doit contenir au moins 12 caractères."), { status: 400 });
  }
  return { email, username, password };
}

async function handleApi(request, response, url) {
  const method = request.method;
  const pathname = url.pathname;
  if (method === "GET" && pathname === "/api/me") {
    const user = currentUser(request);
    json(response, 200, { user: user ? publicUser(user) : null });
    return true;
  }

  if (method === "POST") requireSameOrigin(request);

  if (method === "POST" && pathname === "/api/auth/register") {
    rateLimit(request, "register");
    const body = await readJson(request);
    const { email, username, password } = validateCredentials(body);
    const salt = randomBytes(16);
    const passwordHash = await scrypt(password, salt, 64);
    const accountNumber = generateAccountNumber();
    let result;
    try {
      result = statements.insertUser.run(
        email,
        username,
        accountNumber,
        salt.toString("hex"),
        Buffer.from(passwordHash).toString("hex"),
        Date.now(),
      );
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        throw Object.assign(new Error("Cette adresse e-mail ou ce pseudo est déjà utilisé."), { status: 409 });
      }
      throw error;
    }
    const token = await createSession(result.lastInsertRowid);
    const user = statements.getUserById.get(result.lastInsertRowid);
    json(response, 201, { user: publicUser(user) }, {
      "Set-Cookie": sessionCookie(token, SESSION_TTL_MS / 1000),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/login") {
    rateLimit(request, "login");
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (email.length > 254 || !password || password.length > 128) {
      throw Object.assign(new Error("E-mail ou mot de passe incorrect."), { status: 401 });
    }
    const user = statements.getUserForLogin.get(email);
    const salt = user ? Buffer.from(user.password_salt, "hex") : Buffer.alloc(16);
    const expected = user ? Buffer.from(user.password_hash, "hex") : Buffer.alloc(64);
    const actual = Buffer.from(await scrypt(password, salt, 64));
    if (!user || !timingSafeEqual(expected, actual)) {
      throw Object.assign(new Error("E-mail ou mot de passe incorrect."), { status: 401 });
    }
    const token = await createSession(user.id);
    json(response, 200, { user: publicUser(user) }, {
      "Set-Cookie": sessionCookie(token, SESSION_TTL_MS / 1000),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    const token = getCookie(request, SESSION_COOKIE);
    if (token) statements.deleteSession.run(hashToken(token));
    json(response, 200, { user: null }, {
      "Set-Cookie": sessionCookie("", 0),
    });
    return true;
  }

  if (method === "GET" && pathname === "/api/leaderboard") {
    json(response, 200, { players: statements.leaderboard.all() });
    return true;
  }

  if (method === "GET" && pathname === "/api/tournaments") {
    const user = currentUser(request);
    const upcomingRow = statements.getUpcomingTournament.get(Date.now());
    const upcoming = upcomingRow ? readTournament(upcomingRow) : readTournament(ensureUpcomingTournament());
    const activeTournament = user
      ? statements.getRunningTournaments.all()
          .map(readTournament)
          .find((tournament) =>
            tournament.status === "in_progress" &&
            tournament.entrants.some((entrant) => entrant.userId === user.id && entrant.status === "playing"),
          )
      : null;
    const mine = user ? statements.getRecentTournaments.all()
      .map(readTournament)
      .filter((tournament) =>
        tournament.entrants.some((entrant) => entrant.userId === user.id) &&
        ["registration", "in_progress", "completed"].includes(tournament.status),
      )
      .sort((first, second) => {
        const priority = { in_progress: 0, registration: 1, completed: 2 };
        return priority[first.status] - priority[second.status] ||
          second.scheduledAt - first.scheduledAt;
      }) : [];
    json(response, 200, {
      user: user ? publicUser(user) : null,
      upcoming: {
        ...tournamentOverview(upcoming, user?.id ?? null),
        canRegister: !activeTournament,
        activeTournament: activeTournament
          ? {
              id: activeTournament.id,
              scheduledAt: activeTournament.scheduledAt,
            }
          : null,
      },
      mine: mine[0] ? publicTournament(mine[0], user.id) : null,
    });
    return true;
  }

  const tournamentMatch = pathname.match(/^\/api\/tournaments\/(freeroll-\d+)(?:\/(register|action))?$/);
  if (tournamentMatch && method === "GET" && !tournamentMatch[2]) {
    const user = requireUser(request);
    const tournament = findTournament(tournamentMatch[1]);
    json(response, 200, { tournament: publicTournament(tournament, user.id) });
    return true;
  }

  if (tournamentMatch && method === "POST" && tournamentMatch[2] === "register") {
    const user = requireUser(request);
    const tournament = findTournament(tournamentMatch[1]);
    const activeTournament = statements.getRunningTournaments.all()
      .map(readTournament)
      .find((entry) =>
        entry.status === "in_progress" &&
        entry.entrants.some((entrant) => entrant.userId === user.id && entrant.status === "playing"),
      );
    if (activeTournament) {
      throw Object.assign(new Error("Terminez votre freeroll en cours avant de vous inscrire au suivant."), { status: 409 });
    }
    if (Date.now() >= tournament.scheduledAt) {
      throw Object.assign(new Error("Les inscriptions à ce freeroll sont terminées."), { status: 409 });
    }
    registerPlayer(tournament, user);
    persistTournament(tournament);
    json(response, 200, { tournament: publicTournament(tournament, user.id) });
    return true;
  }

  if (tournamentMatch && method === "POST" && tournamentMatch[2] === "action") {
    const user = requireUser(request);
    const tournament = findTournament(tournamentMatch[1]);
    const body = await readJson(request);
    act(tournament, user.id, body.action, body.raiseBy, Date.now());
    persistTournament(tournament);
    json(response, 200, { tournament: publicTournament(tournament, user.id) });
    return true;
  }

  if (pathname.startsWith("/api/")) {
    json(response, 404, { error: "Ressource API introuvable." });
    return true;
  }
  return false;
}

const server = createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  );

  try {
    const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
    if (await handleApi(request, response, url)) return;
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end("Method not allowed");
      return;
    }
    const pathname = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
    const filePath = resolve(root, `.${pathname}`);
    if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
      response.writeHead(403).end("Forbidden");
      return;
    }

    const body = await readFile(filePath);
    response.writeHead(200, {
      "Cache-Control": pathname.startsWith("/assets/")
        ? "public, max-age=86400"
        : "no-cache",
      "Content-Type": contentTypes[extname(filePath)] ?? "application/octet-stream",
    });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch (error) {
    if (error.code === "ENOENT") {
      response.writeHead(404).end("Not found");
      return;
    }
    if (error instanceof URIError) {
      response.writeHead(400).end("Invalid path");
      return;
    }
    const status = error.status ?? 500;
    if (status >= 500) console.error(error);
    if (!response.headersSent) json(response, status, {
      error: status < 500 ? error.message : "Erreur interne du serveur.",
    });
    else response.end();
  }
});

ensureUpcomingTournament();
tick();
const scheduler = setInterval(tick, 1_000);
scheduler.unref();
const port = Number(process.env.PORT ?? 3000);
server.listen(port, "0.0.0.0", () => {
  console.log(`Fame Hold'em Poker is running at http://localhost:${port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
