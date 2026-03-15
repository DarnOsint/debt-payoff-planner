(() => {
  'use strict';

  const STORAGE_KEY = 'debt-payoff-planner';

  // DOM refs
  const debtForm = document.getElementById('debt-form');
  const debtName = document.getElementById('debt-name');
  const debtBalance = document.getElementById('debt-balance');
  const debtRate = document.getElementById('debt-rate');
  const debtMinimum = document.getElementById('debt-minimum');
  const debtsTbody = document.getElementById('debts-tbody');
  const totalBalanceEl = document.getElementById('total-balance');
  const totalMinimumEl = document.getElementById('total-minimum');
  const extraPaymentInput = document.getElementById('extra-payment');
  const calculateBtn = document.getElementById('calculate-btn');
  const debtsListSection = document.getElementById('debts-list-section');
  const comparisonSection = document.getElementById('comparison-section');
  const scheduleSection = document.getElementById('schedule-section');
  const savingsBanner = document.getElementById('savings-banner');

  let debts = [];

  // ---- Persistence ----
  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      debts,
      extraPayment: parseFloat(extraPaymentInput.value) || 0
    }));
  }

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (data && Array.isArray(data.debts)) {
        debts = data.debts;
        extraPaymentInput.value = data.extraPayment || 0;
      }
    } catch (e) { /* ignore */ }
  }

  // ---- Currency formatting ----
  function fmt(n) {
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // ---- Render debt list ----
  function renderDebts() {
    debtsTbody.innerHTML = '';
    debtsListSection.style.display = debts.length ? '' : 'none';

    let totalBal = 0;
    let totalMin = 0;

    debts.forEach((d, i) => {
      totalBal += d.balance;
      totalMin += d.minimum;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${escapeHtml(d.name)}</td>
        <td>${fmt(d.balance)}</td>
        <td>${d.rate.toFixed(2)}%</td>
        <td>${fmt(d.minimum)}</td>
        <td><button class="btn btn-danger" data-index="${i}">Remove</button></td>
      `;
      debtsTbody.appendChild(tr);
    });

    totalBalanceEl.textContent = fmt(totalBal);
    totalMinimumEl.textContent = fmt(totalMin);

    // Remove buttons
    debtsTbody.querySelectorAll('.btn-danger').forEach(btn => {
      btn.addEventListener('click', () => {
        debts.splice(parseInt(btn.dataset.index), 1);
        save();
        renderDebts();
        hideResults();
      });
    });
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function hideResults() {
    comparisonSection.style.display = 'none';
    scheduleSection.style.display = 'none';
  }

  // ---- Add debt ----
  debtForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = debtName.value.trim();
    const balance = parseFloat(debtBalance.value);
    const rate = parseFloat(debtRate.value);
    const minimum = parseFloat(debtMinimum.value);

    if (!name || isNaN(balance) || isNaN(rate) || isNaN(minimum)) return;
    if (balance <= 0 || minimum <= 0) return;

    debts.push({ name, balance, rate, minimum });
    save();
    renderDebts();
    debtForm.reset();
    debtName.focus();
    hideResults();
  });

  // ---- Payoff calculation engine ----
  function calculatePayoff(debtList, extraMonthly, sortFn) {
    // Deep copy
    let active = debtList.map(d => ({
      name: d.name,
      balance: d.balance,
      rate: d.rate / 100 / 12, // monthly rate
      minimum: d.minimum,
      originalBalance: d.balance
    }));

    const schedule = [];
    let totalInterest = 0;
    let totalPaid = 0;
    let month = 0;
    const MAX_MONTHS = 1200; // 100 year cap

    while (active.length > 0 && month < MAX_MONTHS) {
      month++;
      // Sort active debts for priority
      active.sort(sortFn);

      // Calculate interest for each debt this month
      let monthExtra = extraMonthly;

      // First pass: apply minimum payments and interest
      for (let d of active) {
        const interest = d.balance * d.rate;
        totalInterest += interest;
        d.balance += interest;

        const payment = Math.min(d.balance, d.minimum);
        d.balance -= payment;
        totalPaid += payment;

        schedule.push({
          month,
          name: d.name,
          payment,
          principal: payment - interest,
          interest,
          remaining: d.balance
        });
      }

      // Second pass: apply extra payment to priority debt
      for (let d of active) {
        if (monthExtra <= 0) break;
        if (d.balance <= 0) continue;

        const extra = Math.min(d.balance, monthExtra);
        d.balance -= extra;
        monthExtra -= extra;
        totalPaid += extra;

        // Update the last schedule entry for this debt this month
        for (let i = schedule.length - 1; i >= 0; i--) {
          if (schedule[i].month === month && schedule[i].name === d.name) {
            schedule[i].payment += extra;
            schedule[i].principal += extra;
            schedule[i].remaining = d.balance;
            break;
          }
        }
      }

      // Remove paid off debts, redistribute their minimums
      let freedMin = 0;
      active = active.filter(d => {
        if (d.balance <= 0.005) {
          freedMin += d.minimum;
          // Mark in schedule
          for (let i = schedule.length - 1; i >= 0; i--) {
            if (schedule[i].month === month && schedule[i].name === d.name) {
              schedule[i].remaining = 0;
              schedule[i].paidOff = true;
              break;
            }
          }
          return false;
        }
        return true;
      });

      // Add freed minimums to extra for next month (snowball/avalanche effect)
      extraMonthly += freedMin;
    }

    return { schedule, totalInterest, totalPaid, months: month };
  }

  // Sort functions
  function avalancheSort(a, b) {
    return b.rate - a.rate; // highest rate first
  }

  function snowballSort(a, b) {
    return a.balance - b.balance; // lowest balance first
  }

  // ---- Calculate and display ----
  calculateBtn.addEventListener('click', () => {
    if (debts.length === 0) return;

    const extra = parseFloat(extraPaymentInput.value) || 0;
    save();

    const avalanche = calculatePayoff(debts, extra, avalancheSort);
    const snowball = calculatePayoff(debts, extra, snowballSort);

    // Comparison section
    comparisonSection.style.display = '';

    document.getElementById('avalanche-interest').textContent = fmt(avalanche.totalInterest);
    document.getElementById('avalanche-total').textContent = fmt(avalanche.totalPaid);
    document.getElementById('avalanche-months').textContent = avalanche.months;
    document.getElementById('avalanche-date').textContent = getPayoffDate(avalanche.months);

    document.getElementById('snowball-interest').textContent = fmt(snowball.totalInterest);
    document.getElementById('snowball-total').textContent = fmt(snowball.totalPaid);
    document.getElementById('snowball-months').textContent = snowball.months;
    document.getElementById('snowball-date').textContent = getPayoffDate(snowball.months);

    // Savings banner
    const diff = snowball.totalInterest - avalanche.totalInterest;
    if (diff > 0.50) {
      savingsBanner.style.display = '';
      savingsBanner.textContent = `Avalanche saves you ${fmt(diff)} in interest compared to Snowball!`;
    } else if (diff < -0.50) {
      savingsBanner.style.display = '';
      savingsBanner.textContent = `Snowball saves you ${fmt(Math.abs(diff))} in interest compared to Avalanche!`;
    } else {
      savingsBanner.style.display = '';
      savingsBanner.textContent = 'Both strategies cost about the same in interest.';
      savingsBanner.style.borderColor = 'var(--accent-yellow)';
      savingsBanner.style.color = 'var(--accent-yellow)';
      savingsBanner.style.background = 'rgba(234, 179, 8, 0.1)';
    }

    // Schedule tables
    scheduleSection.style.display = '';
    renderSchedule('avalanche-schedule', avalanche.schedule);
    renderSchedule('snowball-schedule', snowball.schedule);
  });

  function getPayoffDate(months) {
    const d = new Date();
    d.setMonth(d.getMonth() + months);
    return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }

  function renderSchedule(tableId, schedule) {
    const tbody = document.querySelector(`#${tableId} tbody`);
    tbody.innerHTML = '';

    schedule.forEach(row => {
      const tr = document.createElement('tr');
      if (row.paidOff) tr.classList.add('paid-off');
      tr.innerHTML = `
        <td>${row.month}</td>
        <td>${escapeHtml(row.name)}</td>
        <td>${fmt(row.payment)}</td>
        <td>${fmt(row.principal)}</td>
        <td>${fmt(row.interest)}</td>
        <td>${row.remaining <= 0.005 ? '<span class="paid-off">PAID OFF</span>' : fmt(row.remaining)}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  // ---- Tabs ----
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');

      document.querySelectorAll('.schedule-table').forEach(t => t.style.display = 'none');
      document.getElementById(tab.dataset.tab).style.display = '';
    });
  });

  // ---- Extra payment save on change ----
  extraPaymentInput.addEventListener('change', save);

  // ---- Init ----
  load();
  renderDebts();
})();
