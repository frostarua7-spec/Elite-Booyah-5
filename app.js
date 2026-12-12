const supabaseConfig = window.SUPABASE_CONFIG || {};
const supabaseConfigured = ["url", "anonKey"]
  .every(key => typeof supabaseConfig[key] === "string" && supabaseConfig[key].trim());
let supabaseServices = null;
let supabaseUser = null;
let supabaseStatus = supabaseConfigured ? "connecting" : "demo";
const pendingJoins = new Set();

const state = {
  view: "home",
  filter: "ALL",
  balance: 1200,
  walletBalancePaise: 0,
  walletTransactions: [],
  topUpRequests: [],
  activeTopUp: null,
  pendingTopUps: [],
  isAdmin: false,
  wins: 0,
  joined: {},
  takenTeams: {},
  txns: [
    { label: "Opening demo balance", amount: 1200, time: "Today" }
  ]
};

function restoreLocalState(uid = null) {
  try {
    const key = `elite-booyah-state:${uid || "guest"}`;
    const saved = JSON.parse(localStorage.getItem(key) || (!uid && localStorage.getItem("elite-booyah-state")) || "null");
    if (!saved || typeof saved !== "object") {
      state.balance = 1200;
      state.wins = 0;
      state.joined = {};
      state.txns = [{ label: "Opening demo balance", amount: 1200, time: "Today" }];
      return;
    }
    state.balance = Number.isFinite(saved.balance) ? saved.balance : 1200;
    state.wins = Number.isFinite(saved.wins) ? saved.wins : 0;
    state.joined = saved.joined && typeof saved.joined === "object" ? saved.joined : {};
    state.txns = Array.isArray(saved.txns) ? saved.txns : [];
  } catch (_) {
    state.balance = 1200;
    state.wins = 0;
    state.joined = {};
    state.txns = [{ label: "Opening demo balance", amount: 1200, time: "Today" }];
  }
}

restoreLocalState();

function saveState() {
  if (supabaseConfigured) return;
  try {
    const key = `elite-booyah-state:${supabaseUser?.uid || "guest"}`;
    localStorage.setItem(key, JSON.stringify({
      balance: state.balance,
      wins: state.wins,
      joined: state.joined,
      txns: state.txns
    }));
  } catch (_) {}
}

const tournaments = [
  { id:"BR", title:"BATTLE ROYALE", category:"Battle Royale", fee:100, slots:48, art:"🔥", colors:["#ef8b24","#5f2a21"], live:false },
  { id:"SURVIVAL", title:"FF SURVIVAL", category:"Battle Royale", fee:80, slots:48, art:"🛡️", colors:["#2774da","#172c68"], live:true },
  { id:"LOSSHEAL", title:"LOSS/HEAL LW", category:"Lone Wolf", fee:50, slots:2, art:"❤️", colors:["#d64a55","#70202b"], live:true },
  { id:"CSLW1", title:"CS/LW 1V1", category:"Clash Squad", fee:50, slots:2, art:"⚔️", colors:["#555b68","#191d25"], live:false },
  { id:"CSLW2", title:"CS/LW 2V2", category:"Clash Squad", fee:100, slots:4, art:"⚔️", colors:["#277fca","#172a54"], live:true },
  { id:"TEN", title:"10 COINS ONLY", category:"Low Entry", fee:10, slots:48, art:"🪙", colors:["#3b78dd","#172c56"], live:false },
  { id:"HEAD1", title:"ONLY HEAD 1V1", category:"Headshot", fee:60, slots:2, art:"🎯", colors:["#5259ce","#202459"], live:true },
  { id:"HEAD2", title:"ONLY HEAD 2V2", category:"Headshot", fee:120, slots:4, art:"🎯", colors:["#cf4449","#4d1b20"], live:false },
  { id:"LOWMIX", title:"LOW MIX 2V2", category:"Lone Wolf", fee:100, slots:4, art:"💀", colors:["#b48b31","#553e20"], live:false },
  { id:"GUNPRO", title:"GUN PRO 2V2", category:"Special", fee:70, slots:4, art:"🔫", colors:["#467fc7","#1b3557"], live:true },
  { id:"CS4", title:"CS 4V4", category:"Clash Squad", fee:200, slots:8, art:"🏆", colors:["#d84a50","#59202a"], live:false },
  { id:"FREE", title:"FREE MATCH", category:"Free", fee:0, slots:48, art:"🎁", colors:["#8491a7","#3e4a61"], live:true },
  { id:"GIVEAWAY", title:"GIVEAWAY X SC", category:"Free", fee:0, slots:100, art:"🎉", colors:["#9956c9","#412158"], live:false }
];

const leaderboard = [
  ["ShadowFF", 18, 124],
  ["Player_X", 15, 108],
  ["Vikram99", 12, 96],
  ["NightRaider", 11, 91],
  ["GhostOP", 9, 82]
];

let matchInstances = tournaments.flatMap((mode, modeIndex) => {
  const now = new Date();
  const makeStart = (offsetMinutes) => new Date(now.getTime() + offsetMinutes * 60_000).getTime();
  const formats = modeIndex === 0 ? ["Squad", "Solo", "Duo"] :
    [2, 3, 6].includes(modeIndex) ? ["Solo"] :
    modeIndex === 4 || modeIndex === 7 || modeIndex === 8 || modeIndex === 9 ? ["Duo"] :
    modeIndex === 10 ? ["Squad"] : ["Solo", "Duo"];
  return [
    { status: "live", offset: -20, time: "18:30" },
    { status: "upcoming", offset: 120, time: "19:20" },
    { status: "upcoming", offset: 1_500, time: "20:00" },
    { status: "upcoming", offset: 2_880, time: "21:15" },
    { status: "results", offset: -1_500, time: "16:45" }
  ].map((entry, index) => {
    const format = formats[index % formats.length];
    const slots = Math.max(2, Math.floor(mode.slots / (format === "Squad" ? 4 : format === "Duo" ? 2 : 1)));
    const id = `${mode.id}-${index + 1}`;
    return {
      id,
      modeId: mode.id,
      modeIndex,
      title: mode.title,
      category: mode.category,
      fee: mode.fee,
      art: mode.art,
      colors: mode.colors,
      format,
      slots,
      filled: entry.status === "live" ? Math.min(slots - 1, Math.max(1, Math.floor(slots * .38))) :
        entry.status === "upcoming" ? Math.min(slots - 1, Math.floor(slots * .2)) : slots,
      status: entry.status,
      startAt: makeStart(entry.offset),
      time: entry.time,
      prize: mode.fee ? Math.max(mode.fee, Math.floor(mode.fee * mode.slots * .7)) : 50,
      perKill: mode.fee ? Math.max(1, Math.floor(mode.fee / 14)) : 1
    };
  });
});

const $ = (selector) => document.querySelector(selector);
const main = $("#main");
const toastEl = $("#toast");

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
}

function formatCoins(value) {
  return new Intl.NumberFormat("en-IN").format(value);
}

function formatRupees(paise) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(paise / 100);
}

function formatCoinAmount(paise) {
  return `${formatCoins(paise / 100)} coins`;
}

function formatCoinMoney(paise) {
  return `${formatCoinAmount(paise)} (${formatRupees(paise)})`;
}

function formatEntryFee(item) {
  return supabaseConfigured ? formatCoinMoney(item.feePaise ?? item.fee * 100) : `◈ ${formatCoins(item.fee)}`;
}

function formatPrize(item) {
  return supabaseConfigured ? formatCoinMoney(item.prizePaise ?? item.prize * 100) : `◈ ${formatCoins(item.prize)}`;
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toastEl.classList.remove("show"), 2400);
}

function updateBalance() {
  if (supabaseConfigured) {
    $("#balanceSymbol").textContent = "◈";
    $("#balance").textContent = formatCoins(state.walletBalancePaise / 100);
  } else {
    $("#balanceSymbol").textContent = "◈";
    $("#balance").textContent = formatCoins(state.balance);
  }
}

async function loadRemoteMatches() {
  if (!supabaseServices) return;
  const { data, error } = await supabaseServices.client
    .from("matches")
    .select("*")
    .order("start_at", { ascending: true });
  if (error) throw error;
  matchInstances = (data || []).flatMap(match => {
    const mode = tournaments.find(item => item.id === match.mode_id);
    const startAt = Date.parse(match.start_at);
    if (!mode || !["live", "upcoming", "results"].includes(match.status) ||
        ![1, 2, 4].includes(match.team_size) || !Number.isSafeInteger(match.capacity) ||
        match.capacity < 1 || match.capacity > 100 || !Number.isSafeInteger(match.entry_fee_paise) ||
        match.entry_fee_paise < 0 || !Number.isFinite(startAt)) {
      return [];
    }
    return [{
      id: match.id,
      modeId: mode.id,
      modeIndex: tournaments.indexOf(mode),
      title: typeof match.title === "string" ? match.title : mode.title,
      category: mode.category,
      feePaise: match.entry_fee_paise,
      fee: Math.floor(match.entry_fee_paise / 100),
      slots: match.capacity,
      art: mode.art,
      colors: mode.colors,
      format: match.team_size === 4 ? "Squad" : match.team_size === 2 ? "Duo" : "Solo",
      teamSize: match.team_size,
      filled: Number.isSafeInteger(match.filled_teams) ? match.filled_teams : 0,
      status: match.status,
      startAt,
      time: new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(new Date(startAt)),
      prizePaise: Number.isSafeInteger(match.prize_paise) ? match.prize_paise : 0,
      prize: Number.isSafeInteger(match.prize_paise) ? Math.floor(match.prize_paise / 100) : 0,
      perKillPaise: Number.isSafeInteger(match.per_kill_paise) ? match.per_kill_paise : 0,
      perKill: Number.isSafeInteger(match.per_kill_paise) ? Math.floor(match.per_kill_paise / 100) : 0
    }];
  }).sort((left, right) => left.startAt - right.startAt);
}

async function loadTeamAvailability(matchId) {
  if (!supabaseServices || !supabaseConfigured) {
    const item = matchInstances.find(entry => entry.id === matchId);
    state.takenTeams[matchId] = Array.from({ length: item?.filled || 0 }, (_, index) => index + 1);
    return;
  }
  const { data, error } = await supabaseServices.client
    .from("match_teams")
    .select("team_number")
    .eq("match_id", matchId);
  if (error) throw error;
  state.takenTeams[matchId] = (data || [])
    .map(team => Number(team.team_number))
    .filter(team => Number.isSafeInteger(team) && team > 0);
}

async function loadWalletData() {
  if (!supabaseUser || !supabaseServices) return;
  const [walletResult, transactionsResult, topUpRequestsResult] = await Promise.all([
    supabaseServices.client.from("wallets").select("balance_paise").eq("user_id", supabaseUser.uid).maybeSingle(),
    supabaseServices.client.from("wallet_transactions")
      .select("id,type,amount_paise,created_at")
      .eq("user_id", supabaseUser.uid)
      .order("created_at", { ascending: false })
      .limit(30),
    supabaseServices.client.from("top_up_requests")
      .select("id,amount_paise,status,upi_reference,created_at")
      .eq("user_id", supabaseUser.uid)
      .order("created_at", { ascending: false })
      .limit(20)
  ]);
  for (const result of [walletResult, transactionsResult, topUpRequestsResult]) {
    if (result.error) throw result.error;
  }
  const wallet = walletResult.data;
  state.walletBalancePaise = wallet && Number.isSafeInteger(wallet.balance_paise)
    ? wallet.balance_paise
    : 0;
  state.walletTransactions = (transactionsResult.data || []).map(transaction => {
    return {
      id: transaction.id,
      label: transaction.type === "topup" ? "Manual UPI top-up approved" : "Match entry",
      amountPaise: Number.isSafeInteger(transaction.amount_paise) ? transaction.amount_paise : 0,
      createdAt: Date.parse(transaction.created_at) || Date.now()
    };
  });
  state.topUpRequests = (topUpRequestsResult.data || []).map(request => {
    return {
      requestId: request.id,
      amountPaise: Number.isSafeInteger(request.amount_paise) ? request.amount_paise : 0,
      status: request.status,
      upiReference: request.upi_reference || "",
      createdAt: Date.parse(request.created_at) || Date.now()
    };
  });
  state.activeTopUp = state.topUpRequests.find(request =>
    ["awaiting_payment", "pending_review"].includes(request.status)) || null;
  updateBalance();
}

function setView(view) {
  state.view = view;
  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle("active", button.dataset.view === (["mode", "match", "positions", "confirm"].includes(view) ? "home" : view));
  });
  $("#subtitle").textContent = {
    home: "FREE FIRE TOURNAMENTS",
    matches: "TOURNAMENT LIST",
    wallet: supabaseConfigured ? "COIN WALLET" : "VIRTUAL COIN WALLET",
    ranks: "PLAYER LEADERBOARD",
    profile: "MY PROFILE",
    mode: "SELECT A MATCH",
    match: "MATCH DETAILS",
    positions: "SELECT YOUR TEAM",
    confirm: "CONFIRM ENTRY"
  }[view] || "FREE FIRE TOURNAMENTS";
  render();
}

function tournamentCard(item) {
  return `
    <button class="tournament-card" data-mode="${item.id}"
      style="background:linear-gradient(135deg,${item.colors[0]},${item.colors[1]})">
      <div class="art">${item.art}</div>
      <span class="label">${escapeHtml(item.title)}</span>
    </button>`;
}

function homeView() {
  const categories = ["ALL", ...new Set(tournaments.map(item => item.category))];
  const shown = tournaments.filter(item => state.filter === "ALL" || item.category === state.filter);
  return `
    <section class="hero">
      <span>YOUR NEXT BOOYAH</span>
      <span><em>STARTS HERE</em></span>
      <small>${supabaseConfigured ? "SUPABASE MODE • INR WALLET" : "DEMO PREVIEW • SIMULATED MATCHES & COINS"}</small>
    </section>
    <h2 class="section-title">🔥 TOURNAMENTS</h2>
    <div class="categories">
      ${categories.map(category => `<button class="category ${state.filter === category ? "active" : ""}" data-category="${escapeHtml(category)}">${category === "ALL" ? "All" : escapeHtml(category)}</button>`).join("")}
    </div>
    <div class="tournament-grid">${shown.map(tournamentCard).join("")}</div>`;
}

function modeView() {
  const mode = tournaments.find(item => item.id === state.modeId);
  if (!mode) return homeView();
  const matches = matchInstances.filter(item => item.modeId === mode.id);
  const filtered = matches.filter(item => item.status === state.statusFilter);
  return `
    <button class="back" data-back="home">← All tournaments</button>
    <section class="mode-heading" style="background:linear-gradient(135deg,${mode.colors[0]},${mode.colors[1]})">
      <span>${mode.art}</span><div><h2>${escapeHtml(mode.title)}</h2><p>${escapeHtml(mode.category)} • Choose a scheduled match</p></div>
    </section>
    <div class="tabs">
      ${[["live","LIVE"],["upcoming","UPCOMING"],["results","RESULTS"]].map(([key,label]) =>
        `<button class="tab ${state.statusFilter === key ? "active" : ""}" data-status="${key}">${label}</button>`).join("")}
    </div>
    ${filtered.length ? filtered.map(item => `
      <button class="schedule-card" data-match="${item.id}">
        <div class="card-head"><span class="chip ${item.status === "live" ? "live" : ""}">${item.status === "live" ? "LIVE NOW" : item.status === "results" ? "COMPLETED" : "UPCOMING"}</span><span class="spacer"></span><span class="muted">${item.time}</span></div>
        <div class="schedule-main"><div><b>${item.format} • ${escapeHtml(mode.title)}</b><small>${item.status === "results" ? "Match completed" : `${item.filled}/${item.slots} teams registered`}</small></div><b class="schedule-prize">${formatPrize(item)}</b></div>
        <div class="schedule-meta"><span>Entry ${formatEntryFee(item)} / player</span><span>${item.status === "results" ? "View results" : "View match"} ›</span></div>
      </button>`).join("") : `<div class="empty">No matches in this category yet.</div>`}`;
}

function matchView(item) {
  if (!item) return `<div class="empty">Match not found.<button class="primary" data-back="home">Back to tournaments</button></div>`;
  const mode = tournaments.find(entry => entry.id === item.modeId);
  const registration = state.joined[item.id];
  const joined = Boolean(registration);
  const teamSize = item.format === "Squad" ? 4 : item.format === "Duo" ? 2 : 1;
  const isResult = item.status === "results";
  const remaining = Math.max(0, Math.ceil((item.startAt - Date.now()) / 60_000));
  const occupied = Math.min(item.slots, item.filled + (joined && !supabaseConfigured ? 1 : 0));
  return `
    <button class="back" data-back="mode">← ${escapeHtml(mode?.title || "Matches")}</button>
    <section class="match-hero" style="background:linear-gradient(135deg,${item.colors[0]},${item.colors[1]})">
      <div class="big-art">${escapeHtml(item.art)}</div>
      <div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.category)} • ${item.format} • Match #${escapeHtml(item.id.slice(0, 8).toUpperCase())}</p></div>
    </section>
    <div class="match-stats">
      <div><small>ENTRY / PLAYER</small><b>${formatEntryFee(item)}</b></div>
      <div><small>PRIZE POOL</small><b>${formatPrize(item)}</b></div>
      <div><small>PER KILL</small><b>${supabaseConfigured ? formatCoinMoney(item.perKillPaise || 0) : `◈ ${formatCoins(item.perKill)}`}</b></div>
    </div>
    <div class="card ${item.status === "live" ? "live" : ""}">
      <div class="card-head">
        <span class="chip ${item.status === "live" ? "live" : "upcoming"}">${item.status === "live" ? "LIVE" : isResult ? "COMPLETED" : "UPCOMING"}</span>
        <span class="spacer"></span>
        <span class="muted">${occupied} / ${item.slots} teams</span>
      </div>
      <h3>${isResult ? "Match results" : "Match information"}</h3>
      <p class="muted">${isResult ? (supabaseConfigured ? "The match is completed." : "Results shown here are sample data for preview only.") : "Room ID and password are shared by the organizer shortly before the match. Never share your account password or payment credentials."}</p>
      ${joined ? `<div class="registration"><b>Your team: ${escapeHtml(registration.team || "Team")}</b><small>${(registration.players || []).map(escapeHtml).join(" • ") || "Registration saved"}</small></div>` : ""}
      ${isResult && !supabaseConfigured ? `<div class="result-list">${leaderboard.slice(0, 3).map((player, index) => `<div><b>#${index + 1} ${escapeHtml(player[0])}</b><span>${player[1]} kills • ◈ ${formatCoins(Math.max(0, item.prize - index * 20))}</span></div>`).join("")}</div>` : ""}
      ${isResult && supabaseConfigured ? `<p class="muted">The organizer has not published verified results for this match.</p>` : ""}
      <div class="joinbar">
        <span class="muted">${joined ? "Registration confirmed" : item.status === "live" ? "Match is in progress" : `Starts in ${remaining} min`}</span>
        <span class="spacer"></span>
        ${joined || isResult ? `<button class="secondary" data-action="noop">${isResult ? "Results" : "Joined ✓"}</button>` : item.status === "live" ? "" : `<button class="primary" data-select-team="${item.id}">Choose team</button>`}
      </div>
    </div>
    <div class="card"><h3>Match rules</h3><p class="muted">${supabaseConfigured ? "Entry fees are debited from your coin wallet at 1 coin = ₹1. Prizes are subject to organizer verification and applicable terms." : "Play fairly and follow the organizer’s instructions. Any entry fee or prize shown in this preview is demo-only and is not a real payment or guaranteed payout."}</p><p class="muted">Team size: ${teamSize} • Teams: ${item.slots}</p></div>`;
}

function positionsView() {
  const item = matchInstances.find(entry => entry.id === state.matchId);
  if (!item) return homeView();
  if (state.loadingTeams) {
    return `<button class="back" data-back="match">← Match details</button><div class="empty">Loading available teams…</div>`;
  }
  const teamSize = item.format === "Squad" ? 4 : item.format === "Duo" ? 2 : 1;
  const selected = state.selectedTeam;
  const teams = Array.from({ length: item.slots }, (_, index) => {
    const taken = state.takenTeams[item.id];
    const unavailable = taken ? taken.includes(index + 1) : index < item.filled;
    return `<button class="team-slot ${unavailable ? "taken" : ""} ${selected === index + 1 ? "selected" : ""}" data-team="${index + 1}" ${unavailable ? "disabled" : ""}>
      <b>Team ${String(index + 1).padStart(2, "0")}</b><small>${unavailable ? "FULL" : `OPEN • ${teamSize} ${teamSize === 1 ? "slot" : "slots"}`}</small>
    </button>`;
  }).join("");
  return `
    <button class="back" data-back="match">← Match details</button>
    <h2 class="section-title">SELECT YOUR TEAM</h2>
    <p class="muted">Choose an available team for ${escapeHtml(item.format)}. Player names are saved with your ${supabaseConfigured ? "account" : "demo registration"}.</p>
    <div class="team-grid">${teams}</div>
    ${selected ? `<button class="primary full continue-button" data-action="continue-team">Continue with Team ${String(selected).padStart(2, "0")}</button>` : ""}`;
}

function confirmView() {
  const item = matchInstances.find(entry => entry.id === state.matchId);
  if (!item) return homeView();
  const teamSize = item.format === "Squad" ? 4 : item.format === "Duo" ? 2 : 1;
  const total = item.fee * teamSize;
  return `
    <button class="back" data-back="positions">← Change team</button>
    <h2 class="section-title">CONFIRM ENTRY</h2>
    <div class="card">
      <div class="card-head"><span>${item.art}</span><b>${escapeHtml(item.title)} • ${item.format}</b><span class="spacer"></span><span>Team ${String(state.selectedTeam).padStart(2, "0")}</span></div>
      <p class="muted">Entry fee: ${formatEntryFee(item)} × ${teamSize} player${teamSize > 1 ? "s" : ""}</p>
      <div class="confirm-total"><span>${supabaseConfigured ? "Total entry fee" : "Total demo entry"}</span><b>${supabaseConfigured ? formatCoinMoney(total * 100) : `◈ ${formatCoins(total)}`}</b></div>
      <p class="muted">${supabaseConfigured ? `Wallet balance: ${formatCoinAmount(state.walletBalancePaise)} (${formatRupees(state.walletBalancePaise)})` : `Demo wallet balance: ◈ ${formatCoins(state.balance)}`}</p>
    </div>
    <form id="teamForm" class="team-form">
      ${Array.from({ length: teamSize }, (_, index) => `<label>Player ${index + 1} in-game name<input name="player${index}" maxlength="24" autocomplete="off" placeholder="Enter in-game name" required></label>`).join("")}
      <button class="primary full" type="submit" ${(supabaseConfigured ? state.walletBalancePaise < total * 100 : state.balance < total) ? "disabled" : ""}>Confirm team • ${supabaseConfigured ? formatCoinMoney(total * 100) : `◈ ${formatCoins(total)}`}</button>
      ${(supabaseConfigured ? state.walletBalancePaise < total * 100 : state.balance < total) ? `<button class="secondary full" type="button" data-action="${supabaseConfigured ? "wallet" : "add-coins"}">${supabaseConfigured ? "Add coins to wallet" : "Add demo coins"}</button>` : ""}
    </form>`;
}

function matchesView() {
  const matches = matchInstances.filter(item => state.joined[item.id]);
  return `
    <h2 class="section-title">MY JOINED MATCHES</h2>
    ${matches.length ? matches.map(item => `
      <button class="card full" data-match="${item.id}" style="text-align:left;width:100%">
        <div class="card-head"><span style="font-size:28px">${item.art}</span><div><h3 style="margin:0">${escapeHtml(item.title)}</h3><p class="muted" style="margin:3px 0">Team ${String(state.joined[item.id].team || 1).padStart(2, "0")} • ${item.status === "live" ? "Live now" : item.status === "results" ? "Completed" : "Upcoming"}</p></div></div>
      </button>`).join("") : `<div class="empty"><div style="font-size:38px">⚔</div><p>You haven't joined a match yet.</p><button class="primary" data-action="browse">Browse matches</button></div>`}
    <h2 class="section-title">UPCOMING MATCHES</h2>
    ${matchInstances.filter(item => item.status === "upcoming").slice(0, 5).map(item => `<button class="schedule-card" data-match="${item.id}"><div class="schedule-main"><div><b>${escapeHtml(item.title)} • ${item.format}</b><small>${item.time} • ${item.filled}/${item.slots} teams</small></div><span>›</span></div></button>`).join("")}`;
}

function walletView() {
  if (supabaseConfigured) {
    if (!supabaseUser) {
      return `<h2 class="section-title">COIN WALLET</h2><div class="empty"><p>Sign in to access your wallet.</p><button class="primary" data-action="profile">Sign in</button></div>`;
    }
    const upiId = String(window.PAYMENT_CONFIG?.upiId || "").trim();
    const payeeName = String(window.PAYMENT_CONFIG?.payeeName || "Elite Booyah");
    const upiAvailable = /^[a-z0-9._-]{2,256}@[a-z0-9]{2,64}$/i.test(upiId);
    const activeRequest = state.activeTopUp?.status === "awaiting_payment" ? state.activeTopUp : null;
    const paymentLink = activeRequest && upiAvailable
      ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payeeName)}&am=${(activeRequest.amountPaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`EliteBooyah-${activeRequest.requestId}`)}`
      : "";
    return `
      <div class="wallet-card">
        <small>WALLET BALANCE</small>
        <strong>${formatCoinAmount(state.walletBalancePaise)}</strong>
        <p class="muted">1 coin = ₹1 • Current value: ${formatRupees(state.walletBalancePaise)}</p>
      </div>
      <h2 class="section-title">ADD COINS VIA UPI</h2>
      ${!upiAvailable ? `<p class="payment-note muted">Set an approved receiving UPI ID in <code>supabase-config.js</code> to accept deposits.</p>` : ""}
      <div class="action-grid topup-grid">
        ${[10_000, 50_000, 100_000, 500_000, 1_000_000].map(amount =>
          `<button class="add" data-topup="${amount}" ${upiAvailable ? "" : "disabled"}>Add ${formatCoinAmount(amount)} (${formatRupees(amount)})</button>`).join("")}
      </div>
      ${activeRequest ? `
        <section class="card topup-instructions">
          <h3>Complete UPI payment</h3>
          <p>Pay <b>${formatCoinMoney(activeRequest.amountPaise)}</b> to <b>${escapeHtml(upiId)}</b>.</p>
          <a class="primary upi-link" href="${escapeHtml(paymentLink)}">Open UPI app</a>
          <form id="topupProofForm" class="team-form">
            <input type="hidden" name="requestId" value="${escapeHtml(activeRequest.requestId)}">
            <label>UPI transaction reference<input name="upiReference" maxlength="50" autocomplete="off" placeholder="Enter UTR / transaction ID" required></label>
            <button class="primary" type="submit">Submit for manual approval</button>
          </form>
          <p class="muted">Coins stay pending until the operator verifies this transaction in FamApp or the receiving bank account.</p>
        </section>` : ""}
      ${state.activeTopUp?.status === "pending_review" ? `<div class="card"><b>Payment reference submitted</b><p class="muted">Your request is waiting for manual approval. Coins will be added only after the operator verifies payment.</p></div>` : ""}
      <p class="muted payment-note">Withdrawals are not enabled. Match entry charges are debited from this wallet. Payment references are manually reviewed; never submit an OTP, UPI PIN, or password.</p>
      <h2 class="section-title">TOP-UP REQUESTS</h2>
      ${state.topUpRequests.length ? state.topUpRequests.map(request => `
        <div class="transaction"><div><b>${formatCoinMoney(request.amountPaise)}</b><small>${escapeHtml(request.status.replaceAll("_", " "))} • ${escapeHtml(new Date(request.createdAt).toLocaleString("en-IN"))}</small></div></div>
      `).join("") : `<div class="empty">No top-up requests yet</div>`}
      <h2 class="section-title">WALLET HISTORY</h2>
      ${state.walletTransactions.length ? state.walletTransactions.map(transaction => `
        <div class="transaction"><div><b>${escapeHtml(transaction.label)}</b><small>${escapeHtml(new Date(transaction.createdAt).toLocaleString("en-IN"))}</small></div><b class="${transaction.amountPaise >= 0 ? "positive" : "negative"}">${transaction.amountPaise >= 0 ? "+" : ""}${formatCoinMoney(transaction.amountPaise)}</b></div>
      `).join("") : `<div class="empty">No wallet transactions yet</div>`}`;
  }
  const winning = state.wins;
  return `
    <div class="wallet-card">
      <small>DEMO BALANCE • NOT REAL MONEY</small>
      <strong>◈ ${formatCoins(state.balance)}</strong>
      <div class="wallet-split">
        <span>Deposited<b>${formatCoins(state.balance - winning)}</b></span>
        <span>Winning<b>${formatCoins(winning)}</b></span>
      </div>
    </div>
    <div class="action-grid">
      <button class="add" data-action="add-coins">+ Add Coins</button>
      <button class="withdraw" data-action="withdraw">Withdraw</button>
    </div>
    <h2 class="section-title">TRANSACTION HISTORY</h2>
    ${state.txns.length ? state.txns.map(txn => `
      <div class="transaction"><div><b>${escapeHtml(txn.label)}</b><small>${escapeHtml(txn.time)}</small></div><b class="${txn.amount >= 0 ? "positive" : "negative"}">${txn.amount >= 0 ? "+" : ""}${formatCoins(txn.amount)}</b></div>
    `).join("") : `<div class="empty">No transactions yet</div>`}`;
}

function ranksView() {
  if (supabaseConfigured) {
    return `<h2 class="section-title">PLAYER RANKS</h2><div class="empty">Verified rankings will appear here after match results are published.</div>
      <h2 class="section-title">SUPPORT & SOCIAL</h2>
      <button class="menu-row" data-action="support"><span>🎧</span><b>Customer Support</b><span>›</span></button>
      <button class="menu-row" data-action="share"><span>↗</span><b>Share App</b><span>›</span></button>`;
  }
  return `
    <h2 class="section-title">🏆 TOP PLAYERS</h2>
    ${leaderboard.map((player, index) => `
      <div class="row-card"><span class="rank">${index + 1}</span><div class="person"><b>${escapeHtml(player[0])}</b><br><small>${player[1]} wins</small></div><small>${player[2]} kills</small></div>
    `).join("")}
    <h2 class="section-title">SUPPORT & SOCIAL</h2>
    <button class="menu-row" data-action="support"><span>🎧</span><b>Customer Support</b><span>›</span></button>
    <button class="menu-row" data-action="share"><span>↗</span><b>Share App</b><span>›</span></button>`;
}

function profileView() {
  const displayName = supabaseUser?.displayName || supabaseUser?.email?.split("@")[0] || "Player_X";
  const cloudStatus = {
    demo: "Supabase isn’t configured. Demo mode is active.",
    connecting: "Connecting to Supabase…",
    ready: "Connected to Supabase. Sign in to sync your account.",
    connected: "Account, coin wallet, and team registrations sync with Supabase.",
    error: "Supabase connection failed. Check project settings and try again."
  }[supabaseStatus];
  const accountPanel = supabaseUser ? `
    <div class="profile-card cloud-account">
      <div class="avatar">${escapeHtml(displayName.slice(0, 1).toUpperCase())}</div>
      <div class="account-info"><b>${escapeHtml(displayName)}</b><small>${escapeHtml(supabaseUser.email || "")}</small></div>
      <button class="secondary" data-auth="signout">Sign out</button>
    </div>
    <p class="muted cloud-status">${cloudStatus}</p>
  ` : `
    <section class="auth-card">
      <h2 class="section-title">SUPABASE ACCOUNT</h2>
      <p class="muted">${cloudStatus}</p>
      ${supabaseConfigured ? `
        <form class="auth-form" id="authForm">
          <input name="name" autocomplete="name" placeholder="Display name (for new accounts)">
          <input name="email" type="email" autocomplete="email" placeholder="Email address" required>
          <input name="password" type="password" autocomplete="current-password" placeholder="Password (6+ characters)" minlength="6" required>
          <div class="auth-actions">
            <button class="primary" type="button" data-auth="register" ${supabaseStatus === "connecting" ? "disabled" : ""}>Create account</button>
            <button class="secondary" type="button" data-auth="signin" ${supabaseStatus === "connecting" ? "disabled" : ""}>Sign in</button>
          </div>
        </form>
        <button class="text-button" data-auth="reset">Send password reset email</button>
      ` : `<p class="muted">Add your Supabase web app settings to <code>supabase-config.js</code> to enable sign-in.</p>`}
    </section>
  `;
  const adminPanel = state.isAdmin ? `
    <section class="auth-card">
      <h2 class="section-title">MANUAL UPI DEPOSIT APPROVALS</h2>
      <p class="muted">Check each reference in your FamApp or bank account before approving it.</p>
      <button class="secondary full" data-action="refresh-topups">Refresh requests</button>
      ${state.pendingTopUps.length ? state.pendingTopUps.map(request => `
        <div class="topup-review">
          <b>${formatCoinMoney(request.amountPaise)}</b>
          <small>UPI ref: ${escapeHtml(request.upiReference)}</small>
          <small>Player UID: ${escapeHtml(request.uid)}</small>
          <small>${escapeHtml(new Date(request.submittedAt).toLocaleString("en-IN"))}</small>
          <div class="auth-actions">
            <button class="primary" data-review="${escapeHtml(request.requestId)}" data-uid="${escapeHtml(request.uid)}" data-decision="approve">Approve & credit</button>
            <button class="danger" data-review="${escapeHtml(request.requestId)}" data-uid="${escapeHtml(request.uid)}" data-decision="reject">Reject</button>
          </div>
        </div>`).join("") : `<div class="empty">No UPI payments are waiting for review.</div>`}
    </section>
    <section class="auth-card">
      <h2 class="section-title">ADMIN • SCHEDULE MATCH</h2>
      <form class="team-form" id="adminMatchForm">
        <label>Match title<input name="title" maxlength="80" placeholder="Tournament match title" required></label>
        <label>Mode<select name="modeId">${tournaments.map(mode => `<option value="${mode.id}">${escapeHtml(mode.title)}</option>`).join("")}</select></label>
        <label>Team format<select name="teamSize"><option value="1">Solo</option><option value="2">Duo</option><option value="4">Squad</option></select></label>
        <label>Number of teams<input name="capacity" type="number" min="2" max="100" value="48" required></label>
        <label>Entry fee per player (coins; 1 coin = ₹1)<input name="feeRupees" type="number" min="0" max="10000" value="100" required></label>
        <label>Start time<input name="startAt" type="datetime-local" required></label>
        <button class="primary" type="submit">Publish match</button>
      </form>
    </section>` : "";
  return `
    ${accountPanel}
    <div class="profile-card"><div class="avatar">${escapeHtml(displayName.slice(0, 1).toUpperCase())}</div><div><small>PLAYER</small><b>${escapeHtml(displayName)}</b><small>${supabaseUser ? `ID ${escapeHtml(supabaseUser.uid.slice(0, 8))}` : "Demo account"}</small></div></div>
    <div class="profile-stats">
      <div><b>${Object.keys(state.joined).length}</b><small>MATCHES</small></div>
      <div><b>${state.wins}</b><small>WINS</small></div>
      <div><b>${supabaseConfigured ? formatCoins(state.walletBalancePaise / 100) : formatCoins(state.balance)}</b><small>${supabaseConfigured ? "COINS" : "DEMO BALANCE"}</small></div>
    </div>
    ${adminPanel}
    ${[
      ["🎮","My Matches","matches"],
      ["📊","Statistics","stats"],
      ["⚠️","Report Player","report"],
      ["👥","Referrals","refs"],
      ["ℹ️","About","about"]
    ].map(row => `<button class="menu-row" data-action="${row[2]}"><span>${row[0]}</span><b>${row[1]}</b><span>›</span></button>`).join("")}`;
}

function render() {
  updateBalance();
  if (state.view === "home") main.innerHTML = homeView();
  if (state.view === "mode") main.innerHTML = modeView();
  if (state.view === "match") main.innerHTML = matchView(matchInstances.find(entry => entry.id === state.matchId));
  if (state.view === "positions") main.innerHTML = positionsView();
  if (state.view === "confirm") main.innerHTML = confirmView();
  if (state.view === "matches") main.innerHTML = matchesView();
  if (state.view === "wallet") main.innerHTML = walletView();
  if (state.view === "ranks") main.innerHTML = ranksView();
  if (state.view === "profile") main.innerHTML = profileView();
  main.scrollTop = 0;
}

async function confirmTeam(event) {
  event.preventDefault();
  const item = matchInstances.find(entry => entry.id === state.matchId);
  if (!item || !state.selectedTeam) {
    showToast("Choose an available team first");
    return;
  }
  if (supabaseConfigured && !supabaseUser) {
    showToast("Sign in to join and sync tournaments");
    setView("profile");
    return;
  }
  if (supabaseConfigured && supabaseStatus !== "connected") {
    showToast("Supabase is not ready. Try again shortly.");
    return;
  }
  if (pendingJoins.has(item.id)) return;
  if (state.joined[item.id]) {
    showToast("You already joined this match");
    return;
  }
  const teamSize = item.teamSize || (item.format === "Squad" ? 4 : item.format === "Duo" ? 2 : 1);
  const total = item.fee * teamSize;
  if (supabaseConfigured ? state.walletBalancePaise < total * 100 : state.balance < total) {
    showToast(supabaseConfigured ? "Not enough coins in your wallet" : "Not enough demo coins");
    return;
  }
  const form = $("#teamForm");
  if (!form.reportValidity()) return;
  const players = Array.from({ length: teamSize }, (_, index) =>
    String(new FormData(form).get(`player${index}`) || "").trim());
  if (players.some(name => !name)) {
    showToast("Enter an in-game name for each player");
    return;
  }
  const registration = { team: state.selectedTeam, players, joinedAt: Date.now() };
  pendingJoins.add(item.id);
  try {
    if (supabaseConfigured) {
      const { data, error } = await supabaseServices.client.rpc("join_match", {
        p_match_id: item.id,
        p_team_number: registration.team,
        p_players: registration.players
      });
      if (error) throw error;
      state.walletBalancePaise = data.balancePaise;
      item.filled += 1;
      state.takenTeams[item.id] = [...(state.takenTeams[item.id] || []), registration.team];
      state.joined[item.id] = registration;
      try {
        await loadWalletData();
      } catch (error) {
        console.error("Could not refresh wallet after registration:", error);
        showToast("Registration completed; wallet history refresh failed.");
      }
    } else {
      state.joined[item.id] = registration;
      if (total) {
        state.balance -= total;
        state.txns.unshift({ label: `Demo entry: ${item.title}`, amount: -total, time: "Just now" });
      }
      saveState();
    }
  } catch (error) {
    console.error("Could not save tournament registration:", error);
    showToast(error.message || "Could not complete the registration. Please try again.");
    return;
  } finally {
    pendingJoins.delete(item.id);
  }
  state.selectedTeam = null;
  showToast(supabaseConfigured
    ? `Team registered • ${formatCoinMoney(total * 100)} debited`
    : total ? `Demo team registered • ${total} coins` : "Demo team registered for free!");
  setView("match");
}

async function startManualTopUp(amountPaise) {
  if (!supabaseUser || !supabaseServices || supabaseStatus !== "connected") {
    showToast("Sign in and connect Supabase to add coins.");
    setView("profile");
    return;
  }
  const upiId = String(window.PAYMENT_CONFIG?.upiId || "").trim();
  if (!/^[a-z0-9._-]{2,256}@[a-z0-9]{2,64}$/i.test(upiId)) {
    showToast("Configure an approved receiving UPI ID first.");
    return;
  }
  try {
    const { data, error } = await supabaseServices.client.rpc("create_top_up_request", {
      p_amount_paise: amountPaise
    });
    if (error) throw error;
    state.activeTopUp = { requestId: data.requestId, amountPaise: data.amountPaise, status: "awaiting_payment" };
    await loadWalletData();
    setView("wallet");
    showToast("Top-up request ready. Pay by UPI, then submit its transaction reference.");
  } catch (error) {
    console.error("Could not create manual UPI top-up:", error);
    showToast(error.message || "Could not start the top-up request.");
  }
}

async function submitTopUpReference(event) {
  event.preventDefault();
  const form = $("#topupProofForm");
  if (!form?.reportValidity() || !supabaseServices) return;
  const values = new FormData(form);
  try {
    const { error } = await supabaseServices.client.rpc("submit_top_up_reference", {
      p_request_id: String(values.get("requestId") || ""),
      p_upi_reference: String(values.get("upiReference") || "").trim()
    });
    if (error) throw error;
    await loadWalletData();
    if (state.isAdmin) await loadPendingTopUps();
    render();
    showToast("Reference submitted; coins are pending manual approval.");
  } catch (error) {
    console.error("Could not submit UPI reference:", error);
    showToast(error.message || "Could not submit the payment reference.");
  }
}

async function loadPendingTopUps() {
  if (!state.isAdmin || !supabaseServices) return;
  const { data, error } = await supabaseServices.client.rpc("list_pending_top_ups");
  if (error) throw error;
  state.pendingTopUps = (data || []).map(request => ({
    uid: request.user_id,
    requestId: request.request_id,
    amountPaise: request.amount_paise,
    upiReference: request.upi_reference,
    submittedAt: Date.parse(request.submitted_at) || Date.now()
  }));
}

async function reviewPendingTopUp(uid, requestId, decision) {
  if (!supabaseServices || !state.isAdmin) {
    showToast("Admin access is required.");
    return;
  }
  try {
    const { data, error } = await supabaseServices.client.rpc("review_top_up", {
      p_user_id: uid,
      p_request_id: requestId,
      p_decision: decision
    });
    if (error) throw error;
    if (uid === supabaseUser.uid) state.walletBalancePaise = data.balancePaise;
    await loadPendingTopUps();
    if (uid === supabaseUser.uid) await loadWalletData();
    render();
    showToast(decision === "approve" ? "Payment approved and coins credited." : "Payment request rejected.");
  } catch (error) {
    console.error("Could not review UPI top-up:", error);
    showToast(error.message || "Could not review this payment request.");
  }
}

document.addEventListener("click", event => {
  const nav = event.target.closest(".nav-item");
  if (nav) setView(nav.dataset.view);

  const category = event.target.closest("[data-category]");
  if (category) {
    state.filter = category.dataset.category;
    render();
  }

  const mode = event.target.closest("[data-mode]");
  if (mode) {
    state.modeId = mode.dataset.mode;
    state.statusFilter = "upcoming";
    setView("mode");
  }

  const status = event.target.closest("[data-status]");
  if (status) {
    state.statusFilter = status.dataset.status;
    render();
  }

  const match = event.target.closest("[data-match]");
  if (match) {
    state.matchId = match.dataset.match;
    setView("match");
  }

  const selectTeam = event.target.closest("[data-select-team]");
  if (selectTeam) {
    state.matchId = selectTeam.dataset.selectTeam;
    state.selectedTeam = null;
    state.loadingTeams = supabaseConfigured;
    setView("positions");
    void loadTeamAvailability(state.matchId).then(() => {
      state.loadingTeams = false;
      render();
    }).catch(error => {
      state.loadingTeams = false;
      console.error("Could not load team availability:", error);
      showToast("Could not load available teams.");
      render();
    });
  }

  const team = event.target.closest("[data-team]");
  if (team && !team.disabled) {
    state.selectedTeam = Number(team.dataset.team);
    render();
  }

  const back = event.target.closest("[data-back]");
  if (back) setView(back.dataset.back);

  const action = event.target.closest("[data-action]");
  if (action) {
    const value = action.dataset.action;
    if (value === "browse") setView("home");
    if (value === "continue-team" && state.selectedTeam) setView("confirm");
    if (value === "add-coins") {
      if (!supabaseConfigured) {
        state.balance += 100;
        state.txns.unshift({ label: "Demo coin top-up", amount: 100, time: "Just now" });
        saveState();
        showToast("100 demo coins added");
        render();
      }
    }
    if (value === "withdraw") showToast("Demo only: withdrawals are not available");
    if (value === "wallet") setView("wallet");
    if (value === "profile") setView("profile");
    if (value === "refresh-topups") {
      void loadPendingTopUps().then(render).catch(error => {
        console.error("Could not load top-up approvals:", error);
        showToast("Could not load payment requests.");
      });
    }
    if (value === "support") showToast("Customer support: Telegram");
    if (value === "share") showToast("Elite Booyah link copied");
    if (["stats","report","refs","about","matches"].includes(value)) showToast(`${value[0].toUpperCase() + value.slice(1)} section`);
  }

  const authAction = event.target.closest("[data-auth]");
  if (authAction) void handleAuthAction(authAction.dataset.auth);

  const topup = event.target.closest("[data-topup]");
  if (topup) void startManualTopUp(Number(topup.dataset.topup));

  const review = event.target.closest("[data-review]");
  if (review) {
    void reviewPendingTopUp(review.dataset.uid, review.dataset.review, review.dataset.decision);
  }
});

main.addEventListener("submit", event => {
  if (event.target.id === "teamForm") void confirmTeam(event);
  if (event.target.id === "adminMatchForm") void createMatchFromForm(event);
  if (event.target.id === "topupProofForm") void submitTopUpReference(event);
});

async function syncSupabaseUser(user) {
  const [profileResult, registrationsResult] = await Promise.all([
    supabaseServices.client.from("profiles").select("role").eq("id", user.id).single(),
    supabaseServices.client.from("registrations")
      .select("match_id,joined_at,team_number,players")
      .eq("user_id", user.id)
  ]);
  if (profileResult.error) throw profileResult.error;
  if (registrationsResult.error) throw registrationsResult.error;
  state.joined = Object.fromEntries((registrationsResult.data || []).map(registration => [
    registration.match_id,
    {
      joinedAt: Date.parse(registration.joined_at) || Date.now(),
      team: registration.team_number || null,
      players: Array.isArray(registration.players) ? registration.players : []
    }
  ]));
  state.isAdmin = profileResult.data.role === "admin";
}

async function createMatchFromForm(event) {
  event.preventDefault();
  const form = $("#adminMatchForm");
  if (!form?.reportValidity() || !supabaseServices) return;
  const values = new FormData(form);
  const startAtValue = String(values.get("startAt") || "");
  try {
    const { error } = await supabaseServices.client.rpc("create_match", {
      p_title: String(values.get("title") || "").trim(),
      p_mode_id: String(values.get("modeId") || ""),
      p_team_size: Number(values.get("teamSize")),
      p_capacity: Number(values.get("capacity")),
      p_fee_rupees: Number(values.get("feeRupees")),
      p_start_at: new Date(startAtValue).toISOString()
    });
    if (error) throw error;
    await loadRemoteMatches();
    showToast("Match published.");
    setView("home");
  } catch (error) {
    console.error("Could not publish match:", error);
    showToast(error.message || "Could not publish the match.");
  }
}

function supabaseErrorMessage(error) {
  const messages = {
    email_exists: "That email already has an account.",
    invalid_credentials: "Email or password is incorrect.",
    weak_password: "Choose a stronger password (at least 6 characters).",
    email_address_invalid: "Enter a valid email address.",
    over_request_rate_limit: "Too many attempts. Try again later."
  };
  return messages[error.code] || error.message || "Supabase request failed.";
}

async function handleAuthAction(action) {
  if (action === "signout") {
    try {
      const { error } = await supabaseServices.client.auth.signOut();
      if (error) throw error;
      showToast("Signed out");
    } catch (error) {
      console.error("Could not sign out:", error);
      showToast(supabaseErrorMessage(error));
    }
    return;
  }
  if (!supabaseServices) {
    showToast("Supabase is not connected yet.");
    return;
  }
  const form = $("#authForm");
  if (!form) return;
  const values = new FormData(form);
  const email = String(values.get("email") || "").trim();
  const password = String(values.get("password") || "");
  const name = String(values.get("name") || "").trim();
  try {
    if (action === "reset") {
      if (!email || !form.elements.email.checkValidity()) {
        form.elements.email.reportValidity();
        return;
      }
      const { error } = await supabaseServices.client.auth.resetPasswordForEmail(email);
      if (error) throw error;
      showToast("Password reset email sent");
      return;
    }
    if (!form.reportValidity()) return;
    if (action === "register") {
      if (!name) {
        form.elements.name.setCustomValidity("Enter a display name to create an account.");
        form.elements.name.reportValidity();
        form.elements.name.setCustomValidity("");
        return;
      }
      const { data, error } = await supabaseServices.client.auth.signUp({
        email,
        password,
        options: { data: { display_name: name } }
      });
      if (error) throw error;
      if (data.session) showToast("Account created and connected");
      else showToast("Account created. Check your email to confirm, then sign in.");
    } else if (action === "signin") {
      const { error } = await supabaseServices.client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      showToast("Signed in");
    }
    render();
  } catch (error) {
    console.error("Supabase authentication failed:", error);
    showToast(supabaseErrorMessage(error));
  }
}

async function handleSupabaseAuthState(user) {
  supabaseUser = user ? {
    ...user,
    uid: user.id,
    displayName: user.user_metadata?.display_name || user.user_metadata?.full_name || user.email?.split("@")[0]
  } : null;
  state.joined = {};
  state.isAdmin = false;
  state.walletBalancePaise = 0;
  state.walletTransactions = [];
  state.topUpRequests = [];
  state.activeTopUp = null;
  state.pendingTopUps = [];

  if (!user) {
    supabaseStatus = "ready";
    render();
    return;
  }

  supabaseStatus = "connecting";
  render();
  try {
    await syncSupabaseUser(user);
    await loadWalletData();
    supabaseStatus = "connected";
    if (state.isAdmin) {
      try {
        await loadPendingTopUps();
      } catch (error) {
        console.error("Could not load admin top-up queue:", error);
        showToast("Could not load manual UPI approvals.");
      }
    }
  } catch (error) {
    supabaseStatus = "error";
    console.error("Could not sync Supabase account:", error);
    showToast("Signed in, but cloud data could not be loaded. Check the Supabase schema and access policies.");
  }
  render();
}

async function initializeSupabase() {
  if (!supabaseConfigured) return;
  try {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
    supabaseServices = {
      client: createClient(supabaseConfig.url, supabaseConfig.anonKey)
    };
    try {
      await loadRemoteMatches();
    } catch (error) {
      matchInstances = [];
      supabaseStatus = "error";
      console.error("Could not load live matches:", error);
      showToast("Could not load matches from Supabase.");
    }
    supabaseServices.client.auth.onAuthStateChange((_event, session) => {
      queueMicrotask(() => void handleSupabaseAuthState(session?.user || null));
    });
  } catch (error) {
    supabaseStatus = "error";
    console.error("Could not initialize Supabase:", error);
    showToast("Could not connect to Supabase. Check the project URL and anon key.");
    render();
  }
}

$("#brand").addEventListener("click", () => setView("home"));
$("#balanceBtn").addEventListener("click", () => setView("wallet"));

render();
void initializeSupabase();
