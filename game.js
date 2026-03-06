// ===================================================
//  GAME STATE
// ===================================================
let money = 500;
let savings = 0;
let week = 1;
let maxWeeks = 20;

let hunger = 100;
let happiness = 100;
let dependability = 100;

let missedRentCount = 0;
let baseRent = 160;   // intentionally low — keeps starter viable but tight
let isEvicted = false;
let isTimerRunning = false;

// --- JOB SYSTEM ---
// Starter job: pays $250/week. Essentials total ~$260 so player has a small deficit.
// That's enough to stay afloat for a while but creates pressure to find a better job.
let currentJob = { pay: 250, depReq: 30, happEffect: 0 };
let isEmployed = true;

// Job pool — all called "New Job!" to the player, distinguished only by stats.
// Sorted roughly ascending by pay. depReq = minimum dependability to accept AND keep the job.
const JOB_POOL = [
    { pay: 180, depReq: 10, happEffect: -20 }, // grueling minimum wage
    { pay: 220, depReq: 15, happEffect: -15 },
    { pay: 260, depReq: 20, happEffect: -10 },
    { pay: 300, depReq: 30, happEffect: -5 },
    { pay: 350, depReq: 40, happEffect: 0 }, // baseline
    { pay: 390, depReq: 50, happEffect: 5 },
    { pay: 440, depReq: 60, happEffect: 5 },
    { pay: 500, depReq: 65, happEffect: 10 }, // comfortable
    { pay: 580, depReq: 75, happEffect: 15 },
    { pay: 680, depReq: 85, happEffect: 20 }, // dream job
];

// Active job offers: { ...jobDef, weeksLeft }
let jobOffers = [];

// Real-Time Loop
let timeLeft = 30;
let gameTimer = null;
let bgStockTimer = null;  // separate ticker so stocks move during week-start modal
let bgStocksPaused = false;
let isGameOver = false;

let activeLoans = [];

const stockDefaults = [
    { id: 'soda', name: 'Soda Co.', startPrice: 50, volatility: 0.05, trend: 0.01 },
    { id: 'tech', name: 'Supercomputer Co.', startPrice: 150, volatility: 0.12, trend: 0.03 },
    { id: 'cars', name: 'Electric Cars Inc.', startPrice: 200, volatility: 0.18, trend: 0.05 }
];
let stocks = makeStocks();
let portfolio = { soda: 0, tech: 0, cars: 0 };
let purchasePrices = { soda: null, tech: null, cars: null }; // avg buy-in price per stock
let selectedStock = stocks[0];

// Essentials — costs resolved fresh each week
const essentialsDef = {
    rent: { name: "Rent", desc: "Missed? Late fees → eviction", icon: "🏠" },
    groceries: { name: "Groceries", desc: "+30 Hunger each week", icon: "🍎" },
    transport: { name: "Transport", desc: "Keeps Job Dependability up", icon: "🚗" },
    phone: { name: "Phone", desc: "Keeps Job Dependability up", icon: "📱" }
};
let weekEssentialCosts = {};
let weekEssentials = { rent: true, groceries: true, transport: true, phone: true };

let eventQueue = [];
let eventCallback = null;


// ===================================================
//  HELPERS
// ===================================================

function makeStocks() {
    return stockDefaults.map(function (s) {
        return { id: s.id, name: s.name, price: s.startPrice, history: [s.startPrice], volatility: s.volatility, trend: s.trend, mode: 'normal' };
    });
}

function canAfford(amount) { return money >= amount && amount > 0; }

function setDisabled(el, disabled) {
    if (!el) return;
    el.disabled = disabled;
    if (disabled) el.classList.add('disabled');
    else el.classList.remove('disabled');
}

function refreshActionButtons() {
    let hapVal = parseInt(document.getElementById('happiness-amount').value) || 0;
    let gamVal = parseInt(document.getElementById('gamble-amount').value) || 0;

    setDisabled(document.getElementById('btn-happiness'), money < hapVal || hapVal <= 0);
    setDisabled(document.getElementById('btn-gamble'), money < gamVal || gamVal <= 0);
    setDisabled(document.getElementById('buy-btn'), money < selectedStock.price);
    setDisabled(document.getElementById('sell-btn'), (portfolio[selectedStock.id] || 0) <= 0);
}

function updateMoneyCard() {
    document.getElementById('money').innerText = Math.floor(money);
    let card = document.getElementById('money-card');
    if (money < 0) card.classList.add('negative');
    else card.classList.remove('negative');
}


// ===================================================
//  HOME SCREEN NAVIGATION
// ===================================================

function startGame() {
    resetGameState();
    document.getElementById('home-screen').classList.add('hidden');
    setupUI();
    startBgStocks();
    showWeekStartModal();
}

function goHome() {
    stopTimer();
    stopBgStocks();
    isGameOver = true;
    ['week-start-modal', 'event-modal', 'loan-modal', 'game-over-modal', 'victory-modal'].forEach(function (id) {
        document.getElementById(id).classList.add('hidden');
    });
    document.getElementById('home-screen').classList.remove('hidden');
}

function resetGameState() {
    money = 500; savings = 0; week = 1;
    hunger = 100; happiness = 100; dependability = 100;
    missedRentCount = 0; baseRent = 160;
    isEvicted = false; isTimerRunning = false;
    isEmployed = true;
    currentJob = { pay: 250, depReq: 30, happEffect: 0 };
    jobOffers = [];
    timeLeft = 30; isGameOver = false;
    activeLoans = [];
    portfolio = { soda: 0, tech: 0, cars: 0 };
    purchasePrices = { soda: null, tech: null, cars: null };
    stocks = makeStocks();
    selectedStock = stocks[0];
    weekEssentials = { rent: true, groceries: true, transport: true, phone: true };
    eventQueue = []; eventCallback = null;
    document.getElementById("story").innerText = "";
    document.getElementById("rent-warning").innerText = "";
    document.getElementById("income-amt").innerText = currentJob.pay;
    document.getElementById("week-timer-bar").style.width = "100%";
    document.getElementById("time-left-display").innerText = "30";
}

function setupUI() {
    updateStats();
    renderStockList();
    renderStockDetails();
    renderCurrentJob();
    renderJobOffers();

    // Listen for inputs to update button states
    ['happiness-amount', 'gamble-amount'].forEach(id => {
        let el = document.getElementById(id);
        if (el) el.addEventListener('input', refreshActionButtons);
    });
}


// ===================================================
//  WEEK-START MODAL
// ===================================================

function showWeekStartModal() {
    if (isGameOver) return;
    stopTimer();

    // Reset all to unchecked each week — player must choose
    weekEssentials = { rent: false, groceries: false, transport: false, phone: false };

    // Resolve costs for this week
    weekEssentialCosts = {
        rent: baseRent,
        groceries: Math.floor(Math.random() * 21) + 50,
        transport: 30,
        phone: 20
    };

    document.getElementById('week-start-title').innerText = "Week " + week + " — Choose Your Expenses";
    document.getElementById('week-start-modal').classList.remove('hidden');
    renderEssentialsModal();
}

function renderEssentialsModal() {
    let list = document.getElementById('essentials-list');
    list.innerHTML = '';
    for (let key in essentialsDef) {
        let def = essentialsDef[key];
        let cost = weekEssentialCosts[key];
        let checked = weekEssentials[key];
        let affordable = money >= cost;
        if (!affordable) weekEssentials[key] = false;

        let row = document.createElement('label');
        row.className = 'essential-row' + (affordable ? '' : ' unaffordable');
        row.innerHTML =
            '<input type="checkbox" id="es-' + key + '" ' + (checked && affordable ? 'checked' : '') + ' ' +
            (!affordable ? 'disabled' : '') + ' onchange="toggleWeekEssential(\'' + key + '\')">' +
            '<span class="essential-icon">' + def.icon + '</span>' +
            '<span class="essential-info"><span class="essential-name">' + def.name + '</span>' +
            '<br><span class="essential-desc">' + def.desc + '</span></span>' +
            '<span class="essential-cost">$' + cost + '</span>';
        list.appendChild(row);
    }
    updateWeekSummary();
}

function toggleWeekEssential(key) {
    let el = document.getElementById('es-' + key);
    if (el) weekEssentials[key] = el.checked;
    updateWeekSummary();
}

function updateWeekSummary() {
    let total = 0;
    for (let key in weekEssentials) {
        if (weekEssentials[key]) total += weekEssentialCosts[key] || 0;
    }
    let remaining = money - total;
    document.getElementById('ws-money').innerText = '$' + Math.floor(money);
    document.getElementById('ws-cost').innerText = '-$' + total;
    document.getElementById('ws-remaining').innerText = '$' + Math.floor(remaining);
    document.getElementById('ws-remaining').style.color = remaining < 0 ? 'var(--danger)' : 'var(--success)';
    let btn = document.getElementById('start-week-btn');
    btn.innerText = remaining < 0 ? 'Start Week ▶ (debt!)' : 'Start Week ▶';
}

function confirmWeekStart() {
    document.getElementById('week-start-modal').classList.add('hidden');

    let totalPaid = 0;
    for (let key in weekEssentials) {
        if (weekEssentials[key]) totalPaid += weekEssentialCosts[key];
    }
    money -= totalPaid;

    window._currentWeekChoices = {
        groceriesPaid: weekEssentials.groceries,
        transportPaid: weekEssentials.transport,
        phonePaid: weekEssentials.phone,
        rentPaid: weekEssentials.rent,
    };

    updateStats();
    refreshActionButtons();
    startTimer();
}


// ===================================================
//  REAL-TIME LOOP
// ===================================================

function stopTimer() {
    if (gameTimer) { clearInterval(gameTimer); gameTimer = null; }
    isTimerRunning = false;
}

function startBgStocks() {
    stopBgStocks();
    bgStocksPaused = false;
    bgStockTimer = setInterval(function () {
        if (!bgStocksPaused) simulateStockTick();
    }, 1000);
}

function stopBgStocks() {
    if (bgStockTimer) { clearInterval(bgStockTimer); bgStockTimer = null; }
    bgStocksPaused = false;
}

function pauseBgStocks() { bgStocksPaused = true; }
function resumeBgStocks() { bgStocksPaused = false; }

function startTimer() {
    stopTimer();
    isTimerRunning = true;
    timeLeft = 30;
    document.getElementById("week-timer-bar").style.width = "100%";
    document.getElementById("time-left-display").innerText = "30";

    gameTimer = setInterval(function () {
        if (isGameOver) { clearInterval(gameTimer); return; }
        timeLeft--;
        let pct = (timeLeft / 30) * 100;
        document.getElementById("week-timer-bar").style.width = pct + "%";
        document.getElementById("time-left-display").innerText = timeLeft;
        // Note: stock ticks handled by bgStockTimer, not here
        refreshActionButtons();
        if (timeLeft <= 0) { clearInterval(gameTimer); endOfWeek(); }
    }, 1000);
}

function processLoans() {
    let msg = ""; let rem = [];
    activeLoans.forEach(function (loan) {
        money -= loan.payment;
        loan.weeksLeft--;
        msg += "Paid $" + loan.payment + " for " + loan.type + ". ";
        if (loan.weeksLeft > 0) rem.push(loan);
    });
    activeLoans = rem;
    return msg;
}

function endOfWeek() {
    if (isGameOver) return;
    stopTimer();

    let choices = window._currentWeekChoices || {};
    let groceriesPaid = choices.groceriesPaid || false;
    let transportPaid = choices.transportPaid || false;
    let phonePaid = choices.phonePaid || false;
    let rentPaid = choices.rentPaid || false;
    let events = [];

    // Loans
    let loanMsg = processLoans();
    if (loanMsg) events.push({ icon: '💳', title: 'Loan Payment', msg: loanMsg });

    // Savings interest
    savings += 1;

    // Rent logic
    if (rentPaid) {
        missedRentCount = 0;
        document.getElementById("rent-warning").innerText = "";
    } else {
        missedRentCount++;
        if (missedRentCount === 1) {
            document.getElementById("rent-warning").innerText = "⚠️ Missed Rent!";
            events.push({ icon: '🏠', title: 'Missed Rent!', msg: "Your landlord is not happy. Don't miss rent again or fees will pile up." });
        } else if (missedRentCount === 2) {
            money -= 100;
            document.getElementById("rent-warning").innerText = "🚨 Late Fee!";
            events.push({ icon: '💸', title: 'Late Fee!', msg: "Your landlord charged a $100 late fee for missing rent two weeks in a row." });
        } else if (missedRentCount >= 4 && !isEvicted) {
            isEvicted = true;
            baseRent = Math.floor(baseRent * 1.5);
            document.getElementById("rent-warning").innerText = "🏚️ EVICTED! New rent: $" + baseRent;
            events.push({ icon: '🏚️', title: 'EVICTED!', msg: "You were evicted. After a tough week homeless you found a new place. Rent is now $" + baseRent + "." });
            missedRentCount = 0;
        }
    }

    // Paycheck
    if (isEmployed) {
        let income = currentJob.pay + Math.floor(Math.random() * 21) - 10;
        money += income;
        events.push({ icon: '💼', title: 'Paycheck!', msg: "You collected your weekly paycheck: +$" + income + "." });
    }

    // Hunger
    hunger = Math.min(100, Math.max(0, hunger - 20 + (groceriesPaid ? 30 : 0)));

    // Happiness — weekly decay + job effect
    happiness = Math.min(100, Math.max(0, happiness - 10 + currentJob.happEffect));

    // Job dependability
    if (!transportPaid) dependability -= 20;
    if (!phonePaid) dependability -= 10;
    if (transportPaid && phonePaid) dependability = Math.min(100, dependability + 10);
    dependability = Math.max(0, dependability);

    // Random event
    let r = Math.random();
    if (r < 0.08) {
        money -= 75;
        events.push({ icon: '🚗', title: 'Car Trouble!', msg: "Unexpected repairs drained your wallet. -$75." });
    } else if (r < 0.15) {
        money += 40;
        events.push({ icon: '💰', title: 'Lucky Find!', msg: "You found $40 on the sidewalk. Nice!" });
    } else if (r < 0.19) {
        hunger = Math.max(0, hunger - 15);
        events.push({ icon: '🤒', title: 'Food Poisoning!', msg: "You got sick and couldn't eat properly this week. -15 Hunger." });
    } else if (r < 0.23) {
        money += 80;
        events.push({ icon: '🎁', title: 'Bonus!', msg: "Your boss surprised you with a bonus! +$80." });
    }

    // Generate job offers for next week (roll at end of each week)
    rollJobOffers();
    // Decrement existing offer lifetimes
    jobOffers = jobOffers.filter(function (o) { return o.weeksLeft > 0; });
    jobOffers.forEach(function (o) { o.weeksLeft--; });

    updateStats();
    refreshActionButtons();
    renderJobOffers();
    checkGameOvers();
    if (isGameOver) { showEventQueue(events, null); return; }

    week++;
    document.getElementById("week").innerText = week;

    if (week > maxWeeks) {
        showEventQueue(events, function () { triggerVictory(); });
        return;
    }

    showEventQueue(events, function () { showWeekStartModal(); });
}

function rollJobOffers() {
    // Keep max 3 offers. Each week: 40% chance a new offer appears.
    if (jobOffers.length < 3 && Math.random() < 0.4) {
        // Pick a random job from the pool, weighted toward lower/mid tiers
        let idx = Math.min(Math.floor(Math.pow(Math.random(), 1.5) * JOB_POOL.length), JOB_POOL.length - 1);
        let pick = JOB_POOL[idx];
        // Avoid exact duplicates
        let isDupe = jobOffers.some(function (o) { return o.pay === pick.pay; });
        if (!isDupe && pick.pay !== currentJob.pay) {
            jobOffers.push({ pay: pick.pay, depReq: pick.depReq, happEffect: pick.happEffect, weeksLeft: 3 });
        }
    }
}

function checkGameOvers() {
    if (hunger <= 0) {
        triggerGameOver("😵 You starved to death.", "Always buy groceries to keep your hunger up!");
    } else if (happiness <= 0) {
        triggerGameOver("💔 Your happiness hit zero.", "You spiraled into depression. Buy Happiness to stay going!");
    } else if (dependability <= currentJob.depReq && isEmployed) {
        // Lost THIS job due to low dependability
        isEmployed = false;
        document.getElementById("income-amt").innerText = "0";
        queueEvent({ icon: '🔥', title: 'You\'re FIRED!', msg: "Your job dependability fell below what your employer requires. You lost your job! Better find a new one." });
    }
}

function triggerGameOver(title, msg) {
    isGameOver = true;
    stopTimer();
    document.getElementById("game-over-reason").innerText = msg;
    document.getElementById("game-over-stats").innerText =
        "Survived: Week " + week + " / " + maxWeeks +
        "\nFinal Cash: $" + Math.floor(money) +
        "\nSavings: $" + Math.floor(savings);
    eventQueue = [];
    eventCallback = function () { document.getElementById("game-over-modal").classList.remove("hidden"); };
    document.getElementById('event-icon').innerText = '💀';
    document.getElementById('event-title').innerText = title;
    document.getElementById('event-message').innerText = msg;
    document.getElementById('event-modal').classList.remove('hidden');
}

function triggerVictory() {
    isGameOver = true;
    stopTimer();
    let stockVal = stocks.reduce(function (t, s) { return t + s.price * (portfolio[s.id] || 0); }, 0);
    let debt = activeLoans.reduce(function (t, l) { return t + l.payment * l.weeksLeft; }, 0);
    let total = money + savings + stockVal - debt;
    document.getElementById("victory-stats").innerText =
        "Cash: $" + Math.floor(money) +
        "\nSavings: $" + Math.floor(savings) +
        "\nStocks: $" + Math.floor(stockVal) +
        "\nDebt: -$" + Math.floor(debt) +
        "\n──────────────" +
        "\nNet Worth: $" + Math.floor(total);
    document.getElementById("victory-modal").classList.remove("hidden");
}


// ===================================================
//  EVENT SYSTEM
// ===================================================

function showEventQueue(messages, callback) {
    eventQueue = messages ? messages.slice() : [];
    eventCallback = callback || null;
    showNextEvent();
}

function showNextEvent() {
    if (eventQueue.length === 0) {
        document.getElementById('event-modal').classList.add('hidden');
        resumeBgStocks(); // resume stocks when last popup closes
        if (eventCallback) { var cb = eventCallback; eventCallback = null; cb(); }
        return;
    }
    let ev = eventQueue.shift();
    document.getElementById('event-icon').innerText = ev.icon || '📢';
    document.getElementById('event-title').innerText = ev.title || '';
    document.getElementById('event-message').innerText = ev.msg || '';
    document.getElementById('event-modal').classList.remove('hidden');
    pauseBgStocks(); // pause stocks while popup is visible
}

function closeEvent() { showNextEvent(); }

function queueEvent(ev) { eventQueue.unshift(ev); }


// ===================================================
//  JOB SYSTEM UI
// ===================================================

function renderCurrentJob() {
    let card = document.getElementById('current-job-card');
    if (!card) return;
    if (!isEmployed) {
        card.innerHTML = '<div style="color:var(--danger);font-weight:700;text-align:center;">UNEMPLOYED</div>' +
            '<div style="color:var(--muted);font-size:0.75rem;text-align:center;">Find a new job below</div>';
        return;
    }
    let happClass = currentJob.happEffect > 0 ? 'cjd-good' : (currentJob.happEffect < 0 ? 'cjd-bad' : 'cjd-neutral');
    let happStr = currentJob.happEffect > 0 ? '+' + currentJob.happEffect + '%/wk' : (currentJob.happEffect < 0 ? currentJob.happEffect + '%/wk' : 'Neutral');
    card.innerHTML =
        '<div class="cjd-row"><span class="cjd-label">Pay</span><span class="cjd-val cjd-good">$' + currentJob.pay + '/wk</span></div>' +
        '<div class="cjd-row"><span class="cjd-label">Min Dependability</span><span class="cjd-val">' + currentJob.depReq + '%</span></div>' +
        '<div class="cjd-row"><span class="cjd-label">Mood Effect</span><span class="cjd-val ' + happClass + '">' + happStr + '</span></div>';
}

function renderJobOffers() {
    let container = document.getElementById('job-offers-list');
    if (!container) return;
    if (jobOffers.length === 0) {
        container.innerHTML = '<div class="no-offers-msg">No offers right now.<br>Check back next week!</div>';
        return;
    }
    container.innerHTML = '';
    jobOffers.forEach(function (offer, idx) {
        let canTake = dependability >= offer.depReq;
        let happClass = offer.happEffect > 0 ? 'jstat-good' : (offer.happEffect < 0 ? 'jstat-bad' : '');
        let happStr = offer.happEffect > 0 ? '+' + offer.happEffect + '%/wk 😊' : (offer.happEffect < 0 ? offer.happEffect + '%/wk 😓' : 'Neutral');
        let payClass = offer.pay > currentJob.pay ? 'jstat-good' : 'jstat-bad';
        let card = document.createElement('div');
        card.className = 'job-offer-card';
        card.innerHTML =
            '<div class="job-offer-title">✨ New Job!</div>' +
            '<div class="job-offer-stats">' +
            '<div class="job-offer-stat"><span>Pay</span><span class="jstat-val ' + payClass + '">$' + offer.pay + '/wk</span></div>' +
            '<div class="job-offer-stat"><span>Requires</span><span class="jstat-val">' + offer.depReq + '% Dep.</span></div>' +
            '<div class="job-offer-stat"><span>Mood</span><span class="jstat-val ' + happClass + '">' + happStr + '</span></div>' +
            '</div>' +
            (canTake
                ? '<button class="btn primary small" onclick="acceptJob(' + idx + ')">Accept</button>'
                : '<div class="job-offer-locked">🔒 Need ' + offer.depReq + '% Dependability</div>') +
            '<div class="job-offer-expires">Expires in ' + (offer.weeksLeft + 1) + ' week' + (offer.weeksLeft !== 0 ? 's' : '') + '</div>';
        container.appendChild(card);
    });
}

function acceptJob(idx) {
    if (idx < 0 || idx >= jobOffers.length) return;
    let offer = jobOffers[idx];
    if (dependability < offer.depReq) { showMessage("❌ Need " + offer.depReq + "% dependability for this job."); return; }
    currentJob = { pay: offer.pay, depReq: offer.depReq, happEffect: offer.happEffect };
    jobOffers.splice(idx, 1);
    isEmployed = true;
    document.getElementById("income-amt").innerText = currentJob.pay;
    renderCurrentJob();
    renderJobOffers();
    updateStats(); // refresh threshold line
    showEventQueue([{ icon: '🎉', title: 'New Job Accepted!', msg: "You start your new job next paycheck. Pay: $" + offer.pay + "/week." }], null);
}


// ===================================================
//  UI STATS
// ===================================================

function updateStats() {
    document.getElementById("week").innerText = week;
    updateMoneyCard();
    document.getElementById("savings").innerText = Math.floor(savings);
    document.getElementById("income-amt").innerText = isEmployed ? currentJob.pay : 0;

    setVerticalBar("hunger", hunger);
    setVerticalBar("happiness", happiness);
    setVerticalBar("job", Math.max(0, dependability));

    // Update red threshold line position on job bar
    let line = document.getElementById('job-threshold-line');
    if (line) line.style.bottom = currentJob.depReq + '%';

    // Update the dep desc to show required %
    let descEl = document.getElementById('job-dep-desc');
    if (descEl) descEl.innerText = 'Lose job below ' + currentJob.depReq + '%';

    renderCurrentJob();
}

function setVerticalBar(name, value) {
    let bar = document.getElementById(name + "-bar");
    let valEl = document.getElementById(name + "-val");
    if (!bar || !valEl) return;
    bar.style.height = value + "%";
    valEl.innerText = Math.round(value);
    if (name === 'happiness') {
        bar.style.background = value > 60 ? 'var(--yellow)' : (value > 30 ? '#d97706' : 'var(--danger)');
    } else if (name === 'job') {
        bar.style.background = value > currentJob.depReq + 20 ? 'var(--accent)' : (value > currentJob.depReq ? 'var(--warning)' : 'var(--danger)');
    } else {
        bar.style.background = value > 60 ? 'var(--success)' : (value > 30 ? 'var(--warning)' : 'var(--danger)');
    }
}

function showMessage(text) {
    document.getElementById("story").innerText = text;
}


// ===================================================
//  ACTIONS
// ===================================================

function buyHappiness() {
    let amount = parseInt(document.getElementById('happiness-amount').value) || 0;
    if (amount <= 0) { showMessage("⚠️ Enter a valid amount."); return; }
    if (!canAfford(amount)) { showModal('loan-modal'); return; }

    money -= amount;
    happiness = Math.min(100, happiness + amount);
    updateStats();
    refreshActionButtons();
    showMessage("💛 You spent $" + amount + " to feel better! (+ " + amount + "%)");
}

function doGamble() {
    let amount = parseInt(document.getElementById('gamble-amount').value) || 0;

    if (amount <= 0) { showMessage("⚠️ Enter a valid amount."); return; }
    if (!canAfford(amount)) { showModal('loan-modal'); return; }

    money -= amount;
    updateStats();
    refreshActionButtons();

    // High risk, high reward system. 
    // Higher amount -> higher multiplier.
    // Fixed low win chance of 5% (1 in 20).
    let winChance = 0.05;
    let multiplier = 2 + Math.floor(amount / 100);

    if (Math.random() < winChance) {
        let winAmt = amount * multiplier;
        money += winAmt;
        happiness = Math.min(100, happiness + 30);
        updateStats();
        refreshActionButtons();
        queueEvent({ icon: '🎰', title: 'JACKPOT!', msg: "UNBELIEVABLE! You won! +$" + winAmt + " (" + multiplier + "x payout) and a huge mood boost." });
    } else {
        happiness = Math.max(0, happiness - 20);
        updateStats();
        checkGameOvers();
        let msgs = [
            "Tough luck. The house always wins.",
            "Ouch, that's a big loss. -20 Happiness.",
            "Maybe you should stick to stocks...",
            "Your wallet feels lighter. And sadder.",
            "Statistically, this was expected."
        ];
        queueEvent({ icon: '🎰', title: 'You Lost.', msg: msgs[Math.floor(Math.random() * msgs.length)] });
    }
    showNextEvent();
}


// ===================================================
//  SAVINGS
// ===================================================

function getSavingsAmount() {
    let input = document.getElementById('savings-amount');
    let val = parseInt(input ? input.value : 0, 10);
    if (isNaN(val) || val <= 0) { showMessage("⚠️ Enter a valid amount."); return 0; }
    return val;
}

function depositSavings() {
    let amount = getSavingsAmount();
    if (!amount) return;
    if (!canAfford(amount)) { showModal('loan-modal'); return; }
    money -= amount; savings += amount;
    updateStats(); refreshActionButtons();
    showMessage("💰 Deposited $" + amount + " to savings.");
}

function withdrawSavings() {
    let amount = getSavingsAmount();
    if (!amount) return;
    if (savings < amount) { showMessage("❌ Not enough savings ($" + Math.floor(savings) + " available)."); return; }
    savings -= amount; money += amount;
    updateStats(); refreshActionButtons();
    showMessage("💵 Withdrew $" + amount + " from savings.");
}


// ===================================================
//  MODALS
// ===================================================

function showModal(id) {
    document.getElementById(id).classList.remove('hidden');
    pauseBgStocks(); // pause stock animation while modal is open
}
function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
    resumeBgStocks(); // resume when modal closes
}

function takeLoan(type) {
    if (type === 'payday') {
        money += 100;
        activeLoans.push({ type: 'Payday Loan', amountOwed: 150, weeksLeft: 1, payment: 150 });
        showMessage("💳 Payday loan: +$100. Pay $150 next week!");
    } else {
        money += 300;
        activeLoans.push({ type: 'Personal Loan', amountOwed: 400, weeksLeft: 4, payment: 100 });
        showMessage("💳 Personal loan: +$300. $100/week × 4 weeks.");
    }
    closeModal('loan-modal');
    updateStats(); refreshActionButtons();
}


// ===================================================
//  STOCK MARKET
// ===================================================

function simulateStockTick() {
    stocks.forEach(function (stock) {
        let change = 0;

        if (stock.mode === 'normal') {
            change = (Math.random() * stock.volatility * 2) - stock.volatility + stock.trend;
            if (Math.random() > 0.82) change -= stock.trend * 3;
            if (Math.random() < 0.15) change += stock.trend * 2;

            // Check for bubble trigger
            if (stock.price >= 495) {
                stock.mode = Math.random() < 0.5 ? 'slow_decline' : 'crash';
            }
        } else if (stock.mode === 'slow_decline') {
            // Normal looking decline
            change = (Math.random() * stock.volatility * 2) - stock.volatility - 0.04;
            if (stock.price <= 100) stock.mode = 'normal';
        } else if (stock.mode === 'crash') {
            // Fast crash
            change = -0.10 - (Math.random() * 0.15);
            if (stock.price <= 100) stock.mode = 'normal';
        }

        stock.price = Math.min(500, Math.max(1, stock.price * (1 + change)));
        stock.history.push(stock.price);
        if (stock.history.length > 60) stock.history.shift();
    });
    renderStockList();
    renderStockDetails();
}

function renderStockList() {
    let html = '';
    stocks.forEach(function (stock) {
        let prev = stock.history.length > 1 ? stock.history[stock.history.length - 2] : stock.price;
        let up = stock.price >= prev;
        let arrow = up ? '▲' : '▼';
        let color = up ? 'var(--success)' : 'var(--danger)';
        let active = selectedStock.id === stock.id ? ' active' : '';
        html += '<div class="stock-item' + active + '" onclick="selectStock(\'' + stock.id + '\')">' +
            '<span>' + stock.name + '</span>' +
            '<span class="stock-price" style="color:' + color + '">' + arrow + ' $' + Math.floor(stock.price) + '</span>' +
            '</div>';
    });
    document.getElementById('stock-list').innerHTML = html;
}

function selectStock(id) {
    let found = stocks.find(function (s) { return s.id === id; });
    if (found) selectedStock = found;
    renderStockList();
    renderStockDetails();
}

function renderStockDetails() {
    document.getElementById('selected-stock-name').innerText = selectedStock.name;
    document.getElementById('current-stock-price').innerText = '$' + Math.floor(selectedStock.price);
    let shares = portfolio[selectedStock.id] || 0;
    document.getElementById('current-stock-shares').innerText = shares;
    let badge = document.getElementById('selected-stock-shares-badge');
    badge.innerText = shares + ' share' + (shares !== 1 ? 's' : '');
    badge.classList.toggle('hidden', shares <= 0);

    let canvas = document.getElementById('stock-canvas');
    if (!canvas) return;
    let W = canvas.width, H = canvas.height;
    let ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    let hist = selectedStock.history;
    if (hist.length < 2) return;
    let maxP = Math.max.apply(null, hist) * 1.05;
    let minP = Math.min.apply(null, hist) * 0.95;
    let range = maxP - minP || 1;
    let stepX = W / (hist.length - 1);
    ctx.beginPath();
    ctx.strokeStyle = '#8b5cf6';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (let i = 0; i < hist.length; i++) {
        let x = i * stepX;
        let y = H - ((hist[i] - minP) / range * H);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
    let lx = (hist.length - 1) * stepX;
    ctx.lineTo(lx, H); ctx.lineTo(0, H); ctx.closePath();
    let grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(139,92,246,0.3)');
    grad.addColorStop(1, 'rgba(139,92,246,0)');
    ctx.fillStyle = grad;
    ctx.fill();
    // Draw purchase price marker (dashed horizontal line)
    let buyIn = purchasePrices[selectedStock.id];
    if (buyIn !== null && buyIn !== undefined && buyIn >= minP && buyIn <= maxP) {
        let buyY = H - ((buyIn - minP) / range * H);
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#fbbf24'; // yellow
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, buyY);
        ctx.lineTo(W, buyY);
        ctx.stroke();
        // Label
        ctx.setLineDash([]);
        ctx.fillStyle = '#fbbf24';
        ctx.font = 'bold 10px Inter, sans-serif';
        ctx.fillText('bought @ $' + Math.floor(buyIn), 4, buyY - 4);
        ctx.restore();
    }

    refreshActionButtons();
}

function buyStock() {
    if (money < selectedStock.price) { showModal('loan-modal'); return; }
    let id = selectedStock.id;
    let prev = purchasePrices[id];
    let prevCount = portfolio[id] || 0;
    // Weighted average: blend existing avg with new purchase price
    if (prev === null || prevCount === 0) {
        purchasePrices[id] = selectedStock.price;
    } else {
        purchasePrices[id] = (prev * prevCount + selectedStock.price) / (prevCount + 1);
    }
    money -= selectedStock.price;
    portfolio[id] = prevCount + 1;
    updateStats(); renderStockDetails(); refreshActionButtons();
    showMessage("📈 Bought 1 share of " + selectedStock.name + " @ $" + Math.floor(selectedStock.price));
}

function sellStock() {
    let id = selectedStock.id;
    if ((portfolio[id] || 0) <= 0) { showMessage("❌ No shares to sell."); return; }
    money += selectedStock.price;
    portfolio[id]--;
    if (portfolio[id] <= 0) purchasePrices[id] = null; // clear marker when all sold
    updateStats(); renderStockDetails(); refreshActionButtons();
    showMessage("📉 Sold 1 share of " + selectedStock.name + " @ $" + Math.floor(selectedStock.price));
}


// ===================================================
//  BOOT
// ===================================================
setupUI();