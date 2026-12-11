const state = {
  view: "home",
  filter: "ALL",
  balance: 1200,
  wins: 0,
  joined: {},
  txns: [
    { label: "Opening demo balance", amount: 1200, time: "Today" }
  ]
};

try {
  const saved = JSON.parse(localStorage.getItem("elite-booyah-state"));
  if (saved && typeof saved === "object") {
    state.balance = Number.isFinite(saved.balance) ? saved.balance : state.balance;
    state.wins = Number.isFinite(saved.wins) ? saved.wins : state.wins;
    state.joined = saved.joined && typeof saved.joined === "object" ? saved.joined : {};
    state.txns = Array.isArray(saved.txns) ? saved.txns : state.txns;
  }
} catch (_) {}

function saveState() {
  try {
    localStorage.setItem("elite-booyah-state", JSON.stringify({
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

const $ = (selector) => document.querySelector(selector);
const main = $("#main");
const toastEl = $("#toast");

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
}

function formatCoins(value) {
  return new Intl.NumberFormat("en-IN").format(value);
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toastEl.classList.remove("show"), 2400);
}

function updateBalance() {
  $("#balance").textContent = formatCoins(state.balance);
}

function setView(view) {
  state.view = view;
  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  $("#subtitle").textContent = {
    home: "FREE FIRE TOURNAMENTS",
    matches: "TOURNAMENT LIST",
    wallet: "VIRTUAL COIN WALLET",
    ranks: "PLAYER LEADERBOARD",
    profile: "MY PROFILE"
  }[view];
  render();
}

function tournamentCard(item) {
  const joined = Boolean(state.joined[item.id]);
  return `
    <button class="tournament-card ${joined ? "joined" : ""}" data-tournament="${item.id}"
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
    </section>
    <h2 class="section-title">🔥 TOURNAMENTS</h2>
    <div class="categories">
      ${categories.map(category => `<button class="category ${state.filter === category ? "active" : ""}" data-category="${escapeHtml(category)}">${category === "ALL" ? "All" : escapeHtml(category)}</button>`).join("")}
    </div>
    <div class="tournament-grid">${shown.map(tournamentCard).join("")}</div>`;
}

function matchView(item) {
  const joined = Boolean(state.joined[item.id]);
  const prize = item.fee ? Math.max(item.fee, Math.floor(item.fee * item.slots * .7)) : 50;
  const perKill = item.fee ? Math.max(1, Math.floor(item.fee / 14)) : 1;
  return `
    <button class="back" data-back="home">← Back</button>
    <section class="match-hero" style="background:linear-gradient(135deg,${item.colors[0]},${item.colors[1]})">
      <div class="big-art">${item.art}</div>
      <div><h3>${escapeHtml(item.title)}</h3><p>${item.category} • Match #${380000 + tournaments.indexOf(item)}</p></div>
    </section>
    <div class="match-stats">
      <div><small>ENTRY</small><b>◈ ${item.fee}</b></div>
      <div><small>PRIZE POOL</small><b>◈ ${prize}</b></div>
      <div><small>PER KILL</small><b>◈ ${perKill}</b></div>
    </div>
    <div class="card ${item.live ? "live" : ""}">
      <div class="card-head">
        <span class="chip ${item.live ? "live" : "upcoming"}">${item.live ? "LIVE" : "UPCOMING"}</span>
        <span class="spacer"></span>
        <span class="muted">${Math.floor(item.slots / 3)} / ${item.slots} joined</span>
      </div>
      <h3>Match Rules</h3>
      <p class="muted">Record room entry and gameplay. Banned guns: Double Vector and M79. Minimum level 40.</p>
      <div class="joinbar">
        <span class="muted">${joined ? "Position confirmed" : "Room opens 3 min before start"}</span>
        <span class="spacer"></span>
        <button class="${joined ? "secondary" : "primary"}" data-join="${item.id}">${joined ? "Joined ✓" : "Join match"}</button>
      </div>
    </div>`;
}

function matchesView() {
  const matches = tournaments.filter(item => state.joined[item.id]);
  return `
    <h2 class="section-title">MY JOINED MATCHES</h2>
    ${matches.length ? matches.map(item => `
      <button class="card full" data-tournament="${item.id}" style="text-align:left;width:100%">
        <div class="card-head"><span style="font-size:28px">${item.art}</span><div><h3 style="margin:0">${escapeHtml(item.title)}</h3><p class="muted" style="margin:3px 0">Joined • ${item.live ? "Live now" : "Upcoming"}</p></div></div>
      </button>`).join("") : `<div class="empty"><div style="font-size:38px">⚔</div><p>You haven't joined a match yet.</p><button class="primary" data-action="browse">Browse matches</button></div>`}
    <h2 class="section-title">AVAILABLE TOURNAMENTS</h2>
    ${tournaments.filter(item => item.live).map(item => `
      <div class="card live">
        <div class="card-head"><span class="chip live">LIVE</span><span class="spacer"><span class="chip">◈ ${item.fee}</span></span></div>
        <h3>${escapeHtml(item.title)}</h3>
        <p class="muted">${item.category} • ${item.slots} player slots</p>
        <button class="primary full" data-tournament="${item.id}">${state.joined[item.id] ? "View joined match" : "View match"}</button>
      </div>`).join("")}`;
}

function walletView() {
  const winning = state.wins;
  return `
    <div class="wallet-card">
      <small>TOTAL BALANCE</small>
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
  return `
    <div class="profile-card"><div class="avatar">P</div><div><small>PLAYER</small><b>Player_X</b><small>ID #5521</small></div></div>
    <div class="profile-stats">
      <div><b>${Object.keys(state.joined).length}</b><small>MATCHES</small></div>
      <div><b>${state.wins}</b><small>WINS</small></div>
      <div><b>${formatCoins(state.balance)}</b><small>BALANCE</small></div>
    </div>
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
  if (state.view === "match") {
    const item = tournaments.find(entry => entry.id === state.matchId);
    main.innerHTML = matchView(item);
  }
  if (state.view === "matches") main.innerHTML = matchesView();
  if (state.view === "wallet") main.innerHTML = walletView();
  if (state.view === "ranks") main.innerHTML = ranksView();
  if (state.view === "profile") main.innerHTML = profileView();
  main.scrollTop = 0;
}

function joinTournament(id) {
  const item = tournaments.find(entry => entry.id === id);
  if (state.joined[id]) {
    showToast("You already joined this match");
    return;
  }
  if (state.balance < item.fee) {
    showToast("Not enough demo coins");
    return;
  }
  state.joined[id] = { joinedAt: Date.now() };
  if (item.fee) {
    state.balance -= item.fee;
    state.txns.unshift({ label: `Entry: ${item.title}`, amount: -item.fee, time: "Just now" });
  }
  saveState();
  showToast(item.fee ? `Joined! ${item.fee} coins deducted` : "Joined for free!");
  render();
}

document.addEventListener("click", event => {
  const nav = event.target.closest(".nav-item");
  if (nav) setView(nav.dataset.view);

  const category = event.target.closest("[data-category]");
  if (category) {
    state.filter = category.dataset.category;
    render();
  }

  const tournament = event.target.closest("[data-tournament]");
  if (tournament) {
    state.view = "match";
    state.matchId = tournament.dataset.tournament;
    render();
  }

  const join = event.target.closest("[data-join]");
  if (join) joinTournament(join.dataset.join);

  const back = event.target.closest("[data-back]");
  if (back) setView(back.dataset.back);

  const action = event.target.closest("[data-action]");
  if (action) {
    const value = action.dataset.action;
    if (value === "browse") setView("home");
    if (value === "add-coins") {
      state.balance += 100;
      state.txns.unshift({ label: "Demo coin top-up", amount: 100, time: "Just now" });
      saveState();
      showToast("100 demo coins added");
      render();
    }
    if (value === "withdraw") showToast("Withdrawal requests require verified winnings");
    if (value === "support") showToast("Customer support: Telegram");
    if (value === "share") showToast("Elite Booyah link copied");
    if (["stats","report","refs","about","matches"].includes(value)) showToast(`${value[0].toUpperCase() + value.slice(1)} section`);
  }
});

$("#brand").addEventListener("click", () => setView("home"));
$("#balanceBtn").addEventListener("click", () => setView("wallet"));

render();
