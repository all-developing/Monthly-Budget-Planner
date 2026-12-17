(function () {
  'use strict';

  const STORAGE_KEYS = {
    APP_STATE: 'mbp_offline_state_v1',
    AUTH_CREDS: 'mbp_auth_credentials_v1'
  };

  let isSessionUnlocked = false;
  let failedLoginAttempts = 0;
  let lockoutUntilTimestamp = 0;
  let toastTimerId = null;

  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  }

  function getDaysInMonth(year, monthIndex) {
    if (monthIndex === 1) {
      return isLeapYear(year) ? 29 : 28;
    }
    const thirtyOne = [0, 2, 4, 6, 7, 9, 11];
    return thirtyOne.includes(monthIndex) ? 31 : 30;
  }

  function clampYear(y) {
    const num = parseInt(y, 10);
    if (Number.isNaN(num)) return 2026;
    return Math.min(2100, Math.max(1900, num));
  }

  function formatDateDisplay(year, monthIndex, day) {
    const maxDay = getDaysInMonth(year, monthIndex);
    const safeDay = Math.min(Math.max(1, day), maxDay);
    return `${MONTH_NAMES[monthIndex]} ${safeDay}, ${year}`;
  }

  function getMonthKey(year, monthIndex) {
    const mm = String(monthIndex + 1).padStart(2, '0');
    return `${year}-${mm}`;
  }

  function formatINR(num) {
    const val = Number.isFinite(Number(num)) ? Math.round(Number(num)) : 0;
    const sign = val < 0 ? '-' : '';
    return `${sign}₹${Math.abs(val).toLocaleString('en-IN')}`;
  }

  function clampNonNegative(val, fallback = 0) {
    const parsed = Number(val);
    if (!Number.isFinite(parsed) || parsed < 0) return fallback;
    return Math.round(parsed);
  }

  function createDefaultMonthBudget() {
    return {
      income: 100000,
      savingsGoal: 25000,
      categories: [
        {
          id: 'cat-housing',
          name: 'Housing & Bills',
          color: '#2563eb',
          cap: 30000,
          items: [
            { id: 'item-rent', name: 'Rent / Home Loan', amount: 16005 }
          ]
        },
        {
          id: 'cat-food',
          name: 'Food & Travel',
          color: '#10b981',
          cap: 18000,
          items: [
            { id: 'item-groceries', name: 'Groceries', amount: 10605 }
          ]
        },
        {
          id: 'cat-health',
          name: 'Health & Daily Needs',
          color: '#e11d48',
          cap: 12000,
          items: [
            { id: 'item-health', name: 'Health & Maintenance', amount: 4915 }
          ]
        },
        {
          id: 'cat-lifestyle',
          name: 'Entertainment & Lifestyle',
          color: '#d97706',
          cap: 20000,
          items: [
            { id: 'item-personal', name: 'Personal & Outings', amount: 25000 }
          ]
        }
      ]
    };
  }

  function createDefaultState() {
    return {
      selectedYear: 2026,
      selectedMonth: 11,
      selectedDay: 17,
      availableYears: Array.from({ length: 11 }, (_, i) => 2020 + i),
      bgColor: '#eef2f5',
      activeView: 'dashboard',
      searchQuery: '',
      filterMode: 'all',
      months: {
        '2026-12': createDefaultMonthBudget()
      },
      trash: []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.APP_STATE);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      const base = createDefaultState();
      const year = clampYear(parsed.selectedYear ?? base.selectedYear);
      const month = Math.min(11, Math.max(0, parseInt(parsed.selectedMonth ?? base.selectedMonth, 10) || 0));
      const maxDay = getDaysInMonth(year, month);
      const day = Math.min(maxDay, Math.max(1, parseInt(parsed.selectedDay ?? base.selectedDay, 10) || 1));

      const yearsSet = new Set(base.availableYears);
      yearsSet.add(year);
      if (Array.isArray(parsed.availableYears)) {
        parsed.availableYears.forEach((y) => {
          const cy = clampYear(y);
          if (cy >= 1900 && cy <= 2100) yearsSet.add(cy);
        });
      }

      return {
        selectedYear: year,
        selectedMonth: month,
        selectedDay: day,
        availableYears: Array.from(yearsSet).sort((a, b) => a - b),
        bgColor: typeof parsed.bgColor === 'string' && parsed.bgColor ? parsed.bgColor : base.bgColor,
        activeView: ['dashboard', 'settings', 'graph', 'trash'].includes(parsed.activeView) ? parsed.activeView : 'dashboard',
        searchQuery: typeof parsed.searchQuery === 'string' ? parsed.searchQuery : '',
        filterMode: ['all', 'over', 'under'].includes(parsed.filterMode) ? parsed.filterMode : 'all',
        months: parsed.months && typeof parsed.months === 'object' ? parsed.months : base.months,
        trash: Array.isArray(parsed.trash) ? parsed.trash : []
      };
    } catch (err) {
      return createDefaultState();
    }
  }

  let appState = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEYS.APP_STATE, JSON.stringify(appState));
    } catch (err) {
      // Ignore storage quota errors safely
    }
  }

  function ensureCurrentMonthData() {
    const key = getMonthKey(appState.selectedYear, appState.selectedMonth);
    if (!appState.months[key]) {
      appState.months[key] = {
        income: 0,
        savingsGoal: 0,
        categories: []
      };
    }
    return appState.months[key];
  }

  function generateSaltHex() {
    const bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function hashSaltedPassword(password, salt) {
    const enc = new TextEncoder();
    const data = enc.encode(`${salt}:${password}`);
    if (window.crypto && window.crypto.subtle && window.isSecureContext) {
      const digest = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    const combined = `${salt}:${password}`;
    for (let i = 0; i < combined.length; i += 1) {
      const ch = combined.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= (ch + i);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
  }

  function loadCredentials() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.AUTH_CREDS);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.username === 'string' && typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
        return parsed;
      }
      return null;
    } catch (err) {
      return null;
    }
  }

  function saveCredentials(creds) {
    try {
      localStorage.setItem(STORAGE_KEYS.AUTH_CREDS, JSON.stringify(creds));
    } catch (err) {
      // Ignore storage error
    }
  }

  function clearCredentials() {
    try {
      localStorage.removeItem(STORAGE_KEYS.AUTH_CREDS);
    } catch (err) {
      // Ignore storage error
    }
  }

  function showUnlockedToast() {
    const toast = document.getElementById('unlockedToast');
    if (!toast) return;
    toast.classList.add('show');
    if (toastTimerId) clearTimeout(toastTimerId);
    toastTimerId = setTimeout(() => {
      toast.classList.remove('show');
    }, 2000);
  }

  function closeMenuDrawer() {
    const drawer = document.getElementById('halfScreenDrawer');
    const backdrop = document.getElementById('drawerBackdrop');
    if (drawer) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
    }
    if (backdrop) {
      backdrop.classList.remove('open');
    }
  }

  function openMenuDrawer() {
    const drawer = document.getElementById('halfScreenDrawer');
    const backdrop = document.getElementById('drawerBackdrop');
    if (drawer) {
      drawer.classList.add('open');
      drawer.setAttribute('aria-hidden', 'false');
    }
    if (backdrop) {
      backdrop.classList.add('open');
    }
  }

  function lockSession(resetFeedback = false) {
    isSessionUnlocked = false;
    closeMenuDrawer();
    const modal = document.getElementById('createCategoryModal');
    if (modal) modal.classList.add('hidden');
    const popover = document.getElementById('calendarPopover');
    if (popover) popover.classList.add('hidden');

    const creds = loadCredentials();
    const loginGate = document.getElementById('loginGate');
    const appShell = document.getElementById('appShell');

    if (creds) {
      if (appShell) appShell.classList.add('hidden');
      if (loginGate) loginGate.classList.remove('hidden');
      const pwdInput = document.getElementById('loginPassword');
      const showPwdBox = document.getElementById('loginShowPassword');
      if (pwdInput) {
        pwdInput.value = '';
        pwdInput.type = 'password';
      }
      if (showPwdBox) showPwdBox.checked = false;
      if (resetFeedback) {
        const fb = document.getElementById('loginFeedback');
        if (fb) fb.textContent = '';
      }
    } else {
      isSessionUnlocked = true;
      if (loginGate) loginGate.classList.add('hidden');
      if (appShell) appShell.classList.remove('hidden');
    }
  }

  function unlockSession() {
    isSessionUnlocked = true;
    failedLoginAttempts = 0;
    lockoutUntilTimestamp = 0;
    const loginGate = document.getElementById('loginGate');
    const appShell = document.getElementById('appShell');
    if (loginGate) loginGate.classList.add('hidden');
    if (appShell) appShell.classList.remove('hidden');
    showUnlockedToast();
    renderAll();
  }

  function applyBackgroundTheme() {
    const color = appState.bgColor || '#eef2f5';
    document.body.style.backgroundColor = color;
    const hex = color.replace('#', '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      document.body.classList.toggle('dark-theme-mode', luminance < 0.25);
    } else {
      document.body.classList.remove('dark-theme-mode');
    }

    const picker = document.getElementById('customBgColorPicker');
    const hexInput = document.getElementById('customBgHexInput');
    if (picker && /^#[0-9a-fA-F]{6}$/.test(color)) picker.value = color;
    if (hexInput) hexInput.value = color;
  }

  function updateCalendarPillLabel() {
    const label = document.getElementById('calendarPillLabel');
    if (label) {
      label.textContent = formatDateDisplay(appState.selectedYear, appState.selectedMonth, appState.selectedDay);
    }
  }

  function renderCalendarPopover() {
    const yearSelect = document.getElementById('calYearSelect');
    const monthTitle = document.getElementById('calPopMonthTitle');
    const daysGrid = document.getElementById('calDaysGrid');
    if (!yearSelect || !monthTitle || !daysGrid) return;

    yearSelect.innerHTML = '';
    appState.availableYears.forEach((yr) => {
      const opt = document.createElement('option');
      opt.value = String(yr);
      opt.textContent = String(yr);
      if (yr === appState.selectedYear) opt.selected = true;
      yearSelect.appendChild(opt);
    });

    monthTitle.textContent = `${MONTH_NAMES[appState.selectedMonth]} ${appState.selectedYear}`;
    daysGrid.innerHTML = '';

    const firstWeekday = new Date(appState.selectedYear, appState.selectedMonth, 1).getDay();
    const totalDays = getDaysInMonth(appState.selectedYear, appState.selectedMonth);
    const safeSelectedDay = Math.min(appState.selectedDay, totalDays);

    for (let i = 0; i < firstWeekday; i += 1) {
      const emptyBtn = document.createElement('button');
      emptyBtn.type = 'button';
      emptyBtn.className = 'cal-day-btn';
      emptyBtn.disabled = true;
      daysGrid.appendChild(emptyBtn);
    }

    for (let d = 1; d <= totalDays; d += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day-btn' + (d === safeSelectedDay ? ' selected' : '');
      btn.textContent = String(d);
      btn.addEventListener('click', () => {
        appState.selectedDay = d;
        updateCalendarPillLabel();
        renderCalendarPopover();
        saveState();
        document.getElementById('calendarPopover')?.classList.add('hidden');
        document.getElementById('calendarPillBtn')?.setAttribute('aria-expanded', 'false');
      });
      daysGrid.appendChild(btn);
    }
  }

  function stepMonth(delta) {
    let totalMonths = appState.selectedYear * 12 + appState.selectedMonth + delta;
    const minTotal = 1900 * 12;
    const maxTotal = 2100 * 12 + 11;
    totalMonths = Math.min(maxTotal, Math.max(minTotal, totalMonths));

    appState.selectedYear = Math.floor(totalMonths / 12);
    appState.selectedMonth = totalMonths % 12;
    const maxDay = getDaysInMonth(appState.selectedYear, appState.selectedMonth);
    appState.selectedDay = Math.min(appState.selectedDay, maxDay);

    if (!appState.availableYears.includes(appState.selectedYear)) {
      appState.availableYears.push(appState.selectedYear);
      appState.availableYears.sort((a, b) => a - b);
    }

    ensureCurrentMonthData();
    saveState();
    renderAll();
  }

  function setActiveView(viewName) {
    if (!['dashboard', 'settings', 'graph', 'trash'].includes(viewName)) {
      viewName = 'dashboard';
    }
    appState.activeView = viewName;
    saveState();
    closeMenuDrawer();

    document.getElementById('dashboardView')?.classList.toggle('hidden', viewName !== 'dashboard');
    document.getElementById('settingsView')?.classList.toggle('hidden', viewName !== 'settings');
    document.getElementById('graphView')?.classList.toggle('hidden', viewName !== 'graph');
    document.getElementById('trashView')?.classList.toggle('hidden', viewName !== 'trash');

    document.querySelectorAll('.drawer-nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    const fab = document.getElementById('openCreateCategoryBtn');
    if (fab) fab.classList.toggle('hidden', viewName !== 'dashboard');

    if (viewName === 'graph') renderGraphs();
    if (viewName === 'trash') renderTrash();
    if (viewName === 'settings') renderSettingsFields();
  }

  function computeCategoryTotal(cat) {
    if (!cat || !Array.isArray(cat.items)) return 0;
    return cat.items.reduce((sum, item) => sum + clampNonNegative(item.amount, 0), 0);
  }

  function renderSummary() {
    const monthData = ensureCurrentMonthData();
    const income = clampNonNegative(monthData.income, 0);
    const savingsGoal = clampNonNegative(monthData.savingsGoal, 0);

    const totalBudgeted = (monthData.categories || []).reduce(
      (sum, cat) => sum + computeCategoryTotal(cat),
      0
    );
    const remaining = income - totalBudgeted;

    const incomeInput = document.getElementById('monthlyIncomeInput');
    if (incomeInput && document.activeElement !== incomeInput) {
      incomeInput.value = String(income);
    }

    const goalInput = document.getElementById('savingsGoalInput');
    if (goalInput && document.activeElement !== goalInput) {
      goalInput.value = String(savingsGoal);
    }

    const formattedIncomeSub = document.getElementById('formattedIncomeSub');
    if (formattedIncomeSub) formattedIncomeSub.textContent = formatINR(income);

    const totalBudgetedVal = document.getElementById('totalBudgetedVal');
    const totalBudgetedPct = document.getElementById('totalBudgetedPct');
    if (totalBudgetedVal) totalBudgetedVal.textContent = formatINR(totalBudgeted);
    if (totalBudgetedPct) {
      const pct = income > 0 ? Math.round((totalBudgeted / income) * 100) : 0;
      totalBudgetedPct.textContent = `${pct}% of monthly income`;
    }

    const remValEl = document.getElementById('remainingBalanceVal');
    const remSubEl = document.getElementById('remainingBalanceSub');
    if (remValEl) {
      remValEl.textContent = formatINR(remaining);
      remValEl.classList.toggle('deficit-text', remaining < 0);
      remValEl.classList.toggle('surplus-text', remaining > 0);
    }
    if (remSubEl) {
      if (remaining < 0) {
        remSubEl.innerHTML = `<span class="deficit-text">Deficit by ${formatINR(Math.abs(remaining))}</span>`;
      } else {
        remSubEl.textContent = 'Available surplus';
      }
    }

    const goalPct = savingsGoal > 0 ? Math.min(100, Math.round((Math.max(0, remaining) / savingsGoal) * 100)) : 0;
    const goalBar = document.getElementById('savingsGoalBar');
    const goalSub = document.getElementById('savingsGoalSub');
    if (goalBar) goalBar.style.width = `${goalPct}%`;
    if (goalSub) goalSub.textContent = `${goalPct}% of ${formatINR(savingsGoal)} target`;
  }

  function renderCategories() {
    const monthData = ensureCurrentMonthData();
    const grid = document.getElementById('categoriesGrid');
    if (!grid) return;

    const query = (appState.searchQuery || '').trim().toLowerCase();
    const filterMode = appState.filterMode || 'all';

    const filteredCategories = (monthData.categories || []).filter((cat) => {
      const total = computeCategoryTotal(cat);
      const cap = clampNonNegative(cat.cap, 0);

      if (filterMode === 'over' && !(cap > 0 && total > cap)) return false;
      if (filterMode === 'under' && !(cap > 0 && total <= cap)) return false;

      if (query) {
        const nameMatch = (cat.name || '').toLowerCase().includes(query);
        const itemMatch = (cat.items || []).some((it) => (it.name || '').toLowerCase().includes(query));
        if (!nameMatch && !itemMatch) return false;
      }
      return true;
    });

    grid.innerHTML = '';

    if (filteredCategories.length === 0) {
      const emptyCard = document.createElement('div');
      emptyCard.className = 'surface-card';
      emptyCard.style.gridColumn = '1 / -1';
      emptyCard.style.textAlign = 'center';
      emptyCard.innerHTML = `<p class="summary-subtext" style="margin:0;">No categories match your current search or filter. Tap <strong>+</strong> to create one.</p>`;
      grid.appendChild(emptyCard);
      return;
    }

    filteredCategories.forEach((cat) => {
      const catTotal = computeCategoryTotal(cat);
      const cap = clampNonNegative(cat.cap, 0);
      const ratioPct = cap > 0 ? Math.min(100, Math.round((catTotal / cap) * 100)) : (catTotal > 0 ? 100 : 0);
      const isOver = cap > 0 && catTotal > cap;
      const accent = cat.color || '#0f766e';

      const card = document.createElement('article');
      card.className = 'category-card';

      const headerRow = document.createElement('div');
      headerRow.className = 'cat-header-row';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'cat-title-group';

      const dot = document.createElement('span');
      dot.className = 'cat-dot';
      dot.style.backgroundColor = accent;

      const titleEl = document.createElement('h3');
      titleEl.className = 'cat-title';
      titleEl.textContent = cat.name;

      titleGroup.appendChild(dot);
      titleGroup.appendChild(titleEl);

      const actionsGroup = document.createElement('div');
      actionsGroup.className = 'cat-actions-group';

      const colorBtn = document.createElement('label');
      colorBtn.className = 'color-swatch-btn';
      colorBtn.style.backgroundColor = accent;
      colorBtn.title = 'Change Category Color';

      const colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.value = accent;
      colorInput.setAttribute('aria-label', `${cat.name} Accent Color`);
      colorInput.addEventListener('input', (e) => {
        cat.color = e.target.value;
        saveState();
        renderCategories();
      });

      colorBtn.appendChild(colorInput);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'delete-pill-btn';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => {
        const idx = monthData.categories.findIndex((c) => c.id === cat.id);
        if (idx !== -1) {
          const [removed] = monthData.categories.splice(idx, 1);
          appState.trash.unshift({
            trashId: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'category',
            monthKey: getMonthKey(appState.selectedYear, appState.selectedMonth),
            deletedAt: new Date().toISOString(),
            category: removed
          });
          saveState();
          renderAll();
        }
      });

      actionsGroup.appendChild(colorBtn);
      actionsGroup.appendChild(deleteBtn);
      headerRow.appendChild(titleGroup);
      headerRow.appendChild(actionsGroup);
      card.appendChild(headerRow);

      const metaRow = document.createElement('div');
      metaRow.className = 'cat-meta-row';

      const totalSpan = document.createElement('span');
      totalSpan.style.fontWeight = '700';
      if (isOver) totalSpan.className = 'deficit-text';
      totalSpan.textContent = `Total: ${formatINR(catTotal)} (${ratioPct}%)`;

      const capBox = document.createElement('div');
      capBox.className = 'cat-cap-box';

      const capLabel = document.createElement('span');
      capLabel.textContent = 'Cap ₹';

      const capInput = document.createElement('input');
      capInput.type = 'number';
      capInput.min = '0';
      capInput.step = '500';
      capInput.className = 'cat-cap-input';
      capInput.value = String(cap);
      capInput.setAttribute('aria-label', `${cat.name} Cap in Rupees`);
      capInput.addEventListener('change', (e) => {
        cat.cap = clampNonNegative(e.target.value, 0);
        saveState();
        renderCategories();
      });

      capBox.appendChild(capLabel);
      capBox.appendChild(capInput);
      metaRow.appendChild(totalSpan);
      metaRow.appendChild(capBox);
      card.appendChild(metaRow);

      const progTrack = document.createElement('div');
      progTrack.className = 'cat-progress-track';
      const progFill = document.createElement('div');
      progFill.className = 'cat-progress-fill';
      progFill.style.width = `${ratioPct}%`;
      progFill.style.backgroundColor = isOver ? '#e11d48' : accent;
      progTrack.appendChild(progFill);
      card.appendChild(progTrack);

      (cat.items || []).forEach((item) => {
        const itemBox = document.createElement('div');
        itemBox.className = 'item-box';

        const topLine = document.createElement('div');
        topLine.className = 'item-top-line';

        const nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.className = 'item-name-input';
        nameInp.value = item.name;
        nameInp.setAttribute('aria-label', 'Item Name');
        nameInp.addEventListener('change', (e) => {
          item.name = e.target.value.trim() || 'Item';
          saveState();
        });

        const amtInp = document.createElement('input');
        amtInp.type = 'number';
        amtInp.min = '0';
        amtInp.step = '50';
        amtInp.className = 'item-amt-input';
        amtInp.value = String(clampNonNegative(item.amount, 0));
        amtInp.setAttribute('aria-label', `${item.name} Amount`);

        const removeItemBtn = document.createElement('button');
        removeItemBtn.type = 'button';
        removeItemBtn.className = 'item-remove-btn';
        removeItemBtn.textContent = '×';
        removeItemBtn.title = 'Remove Item';
        removeItemBtn.setAttribute('aria-label', `Remove ${item.name}`);
        removeItemBtn.addEventListener('click', () => {
          const itemIdx = cat.items.findIndex((x) => x.id === item.id);
          if (itemIdx !== -1) {
            const [removedItem] = cat.items.splice(itemIdx, 1);
            appState.trash.unshift({
              trashId: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              type: 'item',
              monthKey: getMonthKey(appState.selectedYear, appState.selectedMonth),
              categoryId: cat.id,
              categoryName: cat.name,
              deletedAt: new Date().toISOString(),
              item: removedItem
            });
            saveState();
            renderAll();
          }
        });

        topLine.appendChild(nameInp);
        topLine.appendChild(amtInp);
        topLine.appendChild(removeItemBtn);
        itemBox.appendChild(topLine);

        const sliderMax = Math.max(200000, cap * 2, clampNonNegative(item.amount, 0) * 2);
        const sliderRow = document.createElement('div');
        sliderRow.className = 'slider-stepper-row';

        const minusBtn = document.createElement('button');
        minusBtn.type = 'button';
        minusBtn.className = 'step-btn';
        minusBtn.textContent = '−';
        minusBtn.setAttribute('aria-label', `Decrease ${item.name}`);

        const rangeEl = document.createElement('input');
        rangeEl.type = 'range';
        rangeEl.className = 'budget-slider';
        rangeEl.min = '0';
        rangeEl.max = String(sliderMax);
        rangeEl.step = '100';
        rangeEl.value = String(Math.min(sliderMax, clampNonNegative(item.amount, 0)));
        rangeEl.setAttribute('aria-label', `${item.name} Amount Slider`);

        const plusBtn = document.createElement('button');
        plusBtn.type = 'button';
        plusBtn.className = 'step-btn';
        plusBtn.textContent = '+';
        plusBtn.setAttribute('aria-label', `Increase ${item.name}`);

        const syncAmount = (nextVal) => {
          const safeVal = clampNonNegative(nextVal, 0);
          item.amount = safeVal;
          amtInp.value = String(safeVal);
          rangeEl.value = String(Math.min(sliderMax, safeVal));
          saveState();
          renderSummary();
          const updatedCatTotal = computeCategoryTotal(cat);
          const updatedPct = cap > 0 ? Math.min(100, Math.round((updatedCatTotal / cap) * 100)) : (updatedCatTotal > 0 ? 100 : 0);
          const updatedOver = cap > 0 && updatedCatTotal > cap;
          totalSpan.textContent = `Total: ${formatINR(updatedCatTotal)} (${updatedPct}%)`;
          totalSpan.classList.toggle('deficit-text', updatedOver);
          progFill.style.width = `${updatedPct}%`;
          progFill.style.backgroundColor = updatedOver ? '#e11d48' : accent;
        };

        amtInp.addEventListener('input', (e) => syncAmount(e.target.value));
        rangeEl.addEventListener('input', (e) => syncAmount(e.target.value));
        minusBtn.addEventListener('click', () => syncAmount(clampNonNegative(item.amount, 0) - 250));
        plusBtn.addEventListener('click', () => syncAmount(clampNonNegative(item.amount, 0) + 250));

        sliderRow.appendChild(minusBtn);
        sliderRow.appendChild(rangeEl);
        sliderRow.appendChild(plusBtn);
        itemBox.appendChild(sliderRow);

        card.appendChild(itemBox);
      });

      const addRow = document.createElement('div');
      addRow.className = 'add-item-row';

      const addNameInp = document.createElement('input');
      addNameInp.type = 'text';
      addNameInp.className = 'add-item-name';
      addNameInp.placeholder = 'New item name';
      addNameInp.setAttribute('aria-label', `New item name for ${cat.name}`);

      const addAmtInp = document.createElement('input');
      addAmtInp.type = 'number';
      addAmtInp.min = '0';
      addAmtInp.step = '50';
      addAmtInp.className = 'add-item-amt';
      addAmtInp.placeholder = '₹ Amt';
      addAmtInp.setAttribute('aria-label', `New item amount for ${cat.name}`);

      const addItemBtn = document.createElement('button');
      addItemBtn.type = 'button';
      addItemBtn.className = 'add-item-btn';
      addItemBtn.textContent = 'Add';
      addItemBtn.addEventListener('click', () => {
        const cleanName = addNameInp.value.trim();
        const cleanAmt = clampNonNegative(addAmtInp.value, 0);
        if (!cleanName) {
          addNameInp.focus();
          return;
        }
        cat.items.push({
          id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          amount: cleanAmt
        });
        addNameInp.value = '';
        addAmtInp.value = '';
        saveState();
        renderAll();
      });

      addRow.appendChild(addNameInp);
      addRow.appendChild(addAmtInp);
      addRow.appendChild(addItemBtn);
      card.appendChild(addRow);

      grid.appendChild(card);
    });
  }

  let selectedModalSwatch = '#0f766e';

  function openCreateCategoryModal() {
    selectedModalSwatch = '#0f766e';
    document.querySelectorAll('.color-preset-dot').forEach((dot, idx) => {
      dot.classList.toggle('selected', idx === 0);
    });
    const customCol = document.getElementById('newCatCustomColor');
    if (customCol) customCol.value = '#0f766e';

    const nameInp = document.getElementById('newCatNameInput');
    const capInp = document.getElementById('newCatCapInput');
    const capSlider = document.getElementById('newCatCapSlider');
    const firstName = document.getElementById('newCatFirstItemName');
    const firstAmt = document.getElementById('newCatFirstItemAmt');
    const fb = document.getElementById('createCatFeedback');

    if (nameInp) nameInp.value = '';
    if (capInp) capInp.value = '10000';
    if (capSlider) capSlider.value = '10000';
    if (firstName) firstName.value = '';
    if (firstAmt) firstAmt.value = '';
    if (fb) fb.textContent = '';

    document.getElementById('createCategoryModal')?.classList.remove('hidden');
    setTimeout(() => nameInp?.focus(), 30);
  }

  function closeCreateCategoryModal() {
    document.getElementById('createCategoryModal')?.classList.add('hidden');
  }

  function renderSettingsFields() {
    const creds = loadCredentials();
    const secUser = document.getElementById('secUsernameInput');
    const secPass = document.getElementById('secPasswordInput');
    const secShow = document.getElementById('secShowPassword');
    const secFb = document.getElementById('securityFeedback');

    if (secUser) secUser.value = creds ? creds.username : '';
    if (secPass) {
      secPass.value = '';
      secPass.type = 'password';
    }
    if (secShow) secShow.checked = false;
    if (secFb) secFb.textContent = '';

    document.getElementById('logoutConfirmBox')?.classList.add('hidden');
    document.getElementById('deleteAccountConfirmBox')?.classList.add('hidden');
  }

  function renderGraphs() {
    const monthData = ensureCurrentMonthData();
    const categories = monthData.categories || [];
    const barContainer = document.getElementById('barChartContainer');
    const donutContainer = document.getElementById('donutChartContainer');
    const barTip = document.getElementById('barChartTooltip');
    const donutTip = document.getElementById('donutChartTooltip');
    if (!barContainer || !donutContainer) return;

    const dataPoints = categories.map((c) => ({
      name: c.name,
      value: computeCategoryTotal(c),
      color: c.color || '#0f766e'
    }));

    const totalAll = dataPoints.reduce((acc, d) => acc + d.value, 0);
    const maxVal = Math.max(1, ...dataPoints.map((d) => d.value));

    const barW = 420;
    const barH = 220;
    const padBottom = 38;
    const padTop = 18;
    const chartAreaH = barH - padBottom - padTop;
    const count = Math.max(1, dataPoints.length);
    const slotW = barW / count;

    let barBarsSvg = '';
    dataPoints.forEach((d, i) => {
      const h = Math.round((d.value / maxVal) * chartAreaH);
      const x = Math.round(i * slotW + slotW * 0.2);
      const w = Math.max(14, Math.round(slotW * 0.6));
      const y = padTop + (chartAreaH - h);
      const shortLabel = d.name.length > 9 ? `${d.name.slice(0, 8)}…` : d.name;

      barBarsSvg += `
        <g class="svg-bar-group" data-name="${escapeHtmlAttr(d.name)}" data-val="${d.value}" style="cursor:pointer;">
          <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${d.color}" />
          <text x="${x + w / 2}" y="${barH - 12}" text-anchor="middle" fill="#64748b" font-size="11" font-weight="600">${escapeHtmlText(shortLabel)}</text>
        </g>
      `;
    });

    barContainer.innerHTML = `
      <svg viewBox="0 0 ${barW} ${barH}" width="100%" height="220" role="img" aria-label="Category Allocation Bar Chart">
        <line x1="8" y1="${barH - padBottom}" x2="${barW - 8}" y2="${barH - padBottom}" stroke="#cbd5e1" stroke-width="1.5" />
        ${barBarsSvg || `<text x="${barW / 2}" y="110" text-anchor="middle" fill="#64748b" font-size="13">No budget data yet</text>`}
      </svg>
    `;

    barContainer.querySelectorAll('.svg-bar-group').forEach((grp) => {
      const showInfo = () => {
        if (barTip) {
          barTip.textContent = `${grp.dataset.name}: ${formatINR(grp.dataset.val)}`;
        }
      };
      grp.addEventListener('mouseenter', showInfo);
      grp.addEventListener('click', showInfo);
    });

    const size = 210;
    const cx = size / 2;
    const cy = size / 2;
    const outerR = 76;
    const innerR = 46;
    let angleCursor = -Math.PI / 2;
    let slicesSvg = '';

    dataPoints.forEach((d) => {
      if (d.value <= 0 || totalAll <= 0) return;
      const sliceAngle = (d.value / totalAll) * Math.PI * 2;
      const startA = angleCursor;
      const endA = angleCursor + sliceAngle;
      angleCursor = endA;

      const largeArc = sliceAngle > Math.PI ? 1 : 0;
      const x1o = cx + outerR * Math.cos(startA);
      const y1o = cy + outerR * Math.sin(startA);
      const x2o = cx + outerR * Math.cos(endA);
      const y2o = cy + outerR * Math.sin(endA);

      const x2i = cx + innerR * Math.cos(endA);
      const y2i = cy + innerR * Math.sin(endA);
      const x1i = cx + innerR * Math.cos(startA);
      const y1i = cy + innerR * Math.sin(startA);

      const pct = Math.round((d.value / totalAll) * 100);
      const pathData = [
        `M ${x1o.toFixed(2)} ${y1o.toFixed(2)}`,
        `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2o.toFixed(2)} ${y2o.toFixed(2)}`,
        `L ${x2i.toFixed(2)} ${y2i.toFixed(2)}`,
        `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x1i.toFixed(2)} ${y1i.toFixed(2)}`,
        'Z'
      ].join(' ');

      slicesSvg += `
        <path d="${pathData}" fill="${d.color}" data-name="${escapeHtmlAttr(d.name)}" data-val="${d.value}" data-pct="${pct}" style="cursor:pointer;transition:opacity 0.15s;" />
      `;
    });

    donutContainer.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;">
        <svg viewBox="0 0 ${size} ${size}" width="210" height="210" role="img" aria-label="Category Share Donut Chart">
          ${slicesSvg || `<circle cx="${cx}" cy="${cy}" r="${outerR}" fill="none" stroke="#e2e8f0" stroke-width="28" />`}
          <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#64748b" font-size="11" font-weight="700">TOTAL</text>
          <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="currentColor" font-size="13" font-weight="800">${escapeHtmlText(formatINR(totalAll))}</text>
        </svg>
      </div>
    `;

    donutContainer.querySelectorAll('path[data-name]').forEach((seg) => {
      const showSeg = () => {
        if (donutTip) {
          donutTip.textContent = `${seg.dataset.name}: ${formatINR(seg.dataset.val)} (${seg.dataset.pct}%)`;
        }
      };
      seg.addEventListener('mouseenter', showSeg);
      seg.addEventListener('click', showSeg);
    });

    if (donutTip && totalAll === 0) {
      donutTip.textContent = 'Add item amounts to view category share';
    }
  }

  function renderTrash() {
    const badge = document.getElementById('drawerTrashBadge');
    if (badge) badge.textContent = String(appState.trash.length);

    const container = document.getElementById('trashListContainer');
    if (!container) return;

    container.innerHTML = '';
    if (appState.trash.length === 0) {
      container.innerHTML = `<p class="summary-subtext" style="margin:0;text-align:center;">Trash is empty.</p>`;
      return;
    }

    appState.trash.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'trash-item-card';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '800';
      title.style.fontSize = '0.92rem';

      const meta = document.createElement('div');
      meta.className = 'summary-subtext';
      meta.style.marginTop = '2px';

      if (entry.type === 'category' && entry.category) {
        title.textContent = `Category: ${entry.category.name}`;
        meta.textContent = `Month ${entry.monthKey} • Cap ${formatINR(entry.category.cap)}`;
      } else if (entry.type === 'item' && entry.item) {
        title.textContent = `Item: ${entry.item.name} (${formatINR(entry.item.amount)})`;
        meta.textContent = `Category: ${entry.categoryName || 'Category'} • Month ${entry.monthKey}`;
      } else {
        title.textContent = 'Deleted Entry';
        meta.textContent = entry.monthKey || '';
      }

      info.appendChild(title);
      info.appendChild(meta);

      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'btn-restore';
      restoreBtn.textContent = 'Restore';
      restoreBtn.addEventListener('click', () => {
        const targetMonthKey = entry.monthKey || getMonthKey(appState.selectedYear, appState.selectedMonth);
        if (!appState.months[targetMonthKey]) {
          appState.months[targetMonthKey] = { income: 0, savingsGoal: 0, categories: [] };
        }
        if (entry.type === 'category' && entry.category) {
          appState.months[targetMonthKey].categories.push(entry.category);
        } else if (entry.type === 'item' && entry.item) {
          const targetCat = (appState.months[targetMonthKey].categories || []).find((c) => c.id === entry.categoryId);
          if (targetCat) {
            targetCat.items.push(entry.item);
          } else {
            appState.months[targetMonthKey].categories.push({
              id: entry.categoryId || `cat-${Date.now()}`,
              name: entry.categoryName || 'Restored Category',
              color: '#0f766e',
              cap: 0,
              items: [entry.item]
            });
          }
        }

        appState.trash = appState.trash.filter((t) => t.trashId !== entry.trashId);
        saveState();
        renderAll();
      });

      row.appendChild(info);
      row.appendChild(restoreBtn);
      container.appendChild(row);
    });
  }

  function buildPrintReport() {
    const sheet = document.getElementById('printReportSheet');
    if (!sheet) return;

    const monthData = ensureCurrentMonthData();
    const income = clampNonNegative(monthData.income, 0);
    const goal = clampNonNegative(monthData.savingsGoal, 0);
    const totalBudgeted = (monthData.categories || []).reduce((s, c) => s + computeCategoryTotal(c), 0);
    const remaining = income - totalBudgeted;
    const dateLabel = formatDateDisplay(appState.selectedYear, appState.selectedMonth, appState.selectedDay);

    let catsHtml = '';
    (monthData.categories || []).forEach((cat) => {
      const cTotal = computeCategoryTotal(cat);
      const rowsHtml = (cat.items || []).map((it) => `
        <tr>
          <td>${escapeHtmlText(it.name)}</td>
          <td style="text-align:right;">${escapeHtmlText(formatINR(it.amount))}</td>
        </tr>
      `).join('') || `<tr><td colspan="2">No items</td></tr>`;

      catsHtml += `
        <div class="print-cat-heading">${escapeHtmlText(cat.name)} — Total: ${escapeHtmlText(formatINR(cTotal))} (Cap: ${escapeHtmlText(formatINR(cat.cap))})</div>
        <table class="print-items-table">
          <thead>
            <tr><th>Item</th><th style="text-align:right;">Amount</th></tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      `;
    });

    sheet.innerHTML = `
      <div class="print-header">
        <div>
          <h1 style="font-size:18pt;margin:0;">Monthly Budget Planner Report</h1>
          <div style="font-size:10pt;color:#475569;">Date: ${escapeHtmlText(dateLabel)}</div>
        </div>
        <div style="font-size:10pt;color:#475569;">Offline A4 Summary</div>
      </div>

      <table class="print-summary-table">
        <thead>
          <tr>
            <th>Monthly Income</th>
            <th>Total Budgeted</th>
            <th>Remaining Balance</th>
            <th>Savings Goal Target</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${escapeHtmlText(formatINR(income))}</td>
            <td>${escapeHtmlText(formatINR(totalBudgeted))}</td>
            <td>${escapeHtmlText(formatINR(remaining))}</td>
            <td>${escapeHtmlText(formatINR(goal))}</td>
          </tr>
        </tbody>
      </table>

      ${catsHtml}
    `;
  }

  function escapeHtmlText(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeHtmlAttr(str) {
    return escapeHtmlText(str).replace(/"/g, '&quot;');
  }

  function renderAll() {
    applyBackgroundTheme();
    updateCalendarPillLabel();
    renderSummary();
    renderCategories();
    renderTrash();
    if (appState.activeView === 'graph') renderGraphs();
  }

  function bindEvents() {
    const loginForm = document.getElementById('loginForm');
    loginForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fb = document.getElementById('loginFeedback');
      const now = Date.now();
      if (now < lockoutUntilTimestamp) {
        const secsLeft = Math.ceil((lockoutUntilTimestamp - now) / 1000);
        if (fb) fb.textContent = `Too many failed attempts. Try again in ${secsLeft}s.`;
        return;
      }

      const creds = loadCredentials();
      if (!creds) {
        unlockSession();
        return;
      }

      const userVal = (document.getElementById('loginUsername')?.value || '').trim();
      const passVal = document.getElementById('loginPassword')?.value || '';

      if (!userVal || !passVal) {
        if (fb) fb.textContent = 'Please enter both username and password.';
        return;
      }

      const computedHash = await hashSaltedPassword(passVal, creds.salt);
      if (userVal === creds.username && computedHash === creds.hash) {
        if (fb) fb.textContent = '';
        unlockSession();
      } else {
        failedLoginAttempts += 1;
        if (failedLoginAttempts >= 5) {
          lockoutUntilTimestamp = Date.now() + 15000;
          failedLoginAttempts = 0;
          if (fb) fb.textContent = '5 failed attempts. Locked for 15 seconds.';
        } else {
          const rem = 5 - failedLoginAttempts;
          if (fb) fb.textContent = `Invalid username or password. ${rem} attempt(s) left.`;
        }
      }
    });

    document.getElementById('loginShowPassword')?.addEventListener('change', (e) => {
      const inp = document.getElementById('loginPassword');
      if (inp) inp.type = e.target.checked ? 'text' : 'password';
    });

    document.getElementById('secShowPassword')?.addEventListener('change', (e) => {
      const inp = document.getElementById('secPasswordInput');
      if (inp) inp.type = e.target.checked ? 'text' : 'password';
    });

    document.getElementById('monthPrevBtn')?.addEventListener('click', () => stepMonth(-1));
    document.getElementById('monthNextBtn')?.addEventListener('click', () => stepMonth(1));
    document.getElementById('calPopPrevMonth')?.addEventListener('click', () => {
      stepMonth(-1);
      renderCalendarPopover();
    });
    document.getElementById('calPopNextMonth')?.addEventListener('click', () => {
      stepMonth(1);
      renderCalendarPopover();
    });

    document.getElementById('calendarPillBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = document.getElementById('calendarPopover');
      if (!pop) return;
      const willOpen = pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !willOpen);
      e.currentTarget.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) {
        renderCalendarPopover();
      }
    });

    document.getElementById('calYearSelect')?.addEventListener('change', (e) => {
      appState.selectedYear = clampYear(e.target.value);
      const maxDay = getDaysInMonth(appState.selectedYear, appState.selectedMonth);
      appState.selectedDay = Math.min(appState.selectedDay, maxDay);
      ensureCurrentMonthData();
      saveState();
      renderAll();
      renderCalendarPopover();
    });

    document.getElementById('toggleAddYearBtn')?.addEventListener('click', () => {
      const row = document.getElementById('addYearRow');
      if (!row) return;
      row.classList.toggle('hidden');
      if (!row.classList.contains('hidden')) {
        document.getElementById('newYearInput')?.focus();
      }
    });

    document.getElementById('confirmAddYearBtn')?.addEventListener('click', () => {
      const inp = document.getElementById('newYearInput');
      const rawVal = parseInt(inp?.value || '', 10);
      if (Number.isNaN(rawVal) || rawVal < 1900 || rawVal > 2100) {
        inp?.focus();
        return;
      }
      if (!appState.availableYears.includes(rawVal)) {
        appState.availableYears.push(rawVal);
        appState.availableYears.sort((a, b) => a - b);
      }
      appState.selectedYear = rawVal;
      const maxDay = getDaysInMonth(appState.selectedYear, appState.selectedMonth);
      appState.selectedDay = Math.min(appState.selectedDay, maxDay);
      ensureCurrentMonthData();
      saveState();
      renderAll();
      renderCalendarPopover();
      if (inp) inp.value = '';
      document.getElementById('addYearRow')?.classList.add('hidden');
    });

    document.addEventListener('click', (e) => {
      const group = document.getElementById('calendarInlineGroup');
      const pop = document.getElementById('calendarPopover');
      if (group && pop && !group.contains(e.target) && !pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        document.getElementById('calendarPillBtn')?.setAttribute('aria-expanded', 'false');
      }
    });

    document.getElementById('openDrawerBtn')?.addEventListener('click', openMenuDrawer);
    document.getElementById('closeDrawerBtn')?.addEventListener('click', closeMenuDrawer);
    document.getElementById('drawerBackdrop')?.addEventListener('click', closeMenuDrawer);

    document.querySelectorAll('.drawer-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setActiveView(btn.dataset.view);
      });
    });

    document.querySelectorAll('.return-dashboard-btn').forEach((btn) => {
      btn.addEventListener('click', () => setActiveView('dashboard'));
    });

    document.getElementById('monthlyIncomeInput')?.addEventListener('input', (e) => {
      const monthData = ensureCurrentMonthData();
      monthData.income = clampNonNegative(e.target.value, 0);
      saveState();
      renderSummary();
    });

    document.getElementById('savingsGoalInput')?.addEventListener('input', (e) => {
      const monthData = ensureCurrentMonthData();
      monthData.savingsGoal = clampNonNegative(e.target.value, 0);
      saveState();
      renderSummary();
    });

    document.getElementById('searchCategoriesInput')?.addEventListener('input', (e) => {
      appState.searchQuery = e.target.value || '';
      saveState();
      renderCategories();
    });

    document.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        appState.filterMode = chip.dataset.filter || 'all';
        document.querySelectorAll('.filter-chip').forEach((c) => {
          c.classList.toggle('active', c === chip);
        });
        saveState();
        renderCategories();
      });
    });

    document.getElementById('printReportBtn')?.addEventListener('click', () => {
      buildPrintReport();
      window.print();
    });

    document.getElementById('openCreateCategoryBtn')?.addEventListener('click', openCreateCategoryModal);
    document.getElementById('closeCreateCategoryBtn')?.addEventListener('click', closeCreateCategoryModal);
    document.getElementById('cancelCreateCategoryBtn')?.addEventListener('click', closeCreateCategoryModal);

    document.querySelectorAll('.color-preset-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        selectedModalSwatch = dot.dataset.swatch || '#0f766e';
        document.querySelectorAll('.color-preset-dot').forEach((d) => d.classList.remove('selected'));
        dot.classList.add('selected');
        const picker = document.getElementById('newCatCustomColor');
        if (picker && /^#[0-9a-fA-F]{6}$/.test(selectedModalSwatch)) {
          picker.value = selectedModalSwatch;
        }
      });
    });

    document.getElementById('newCatCustomColor')?.addEventListener('input', (e) => {
      selectedModalSwatch = e.target.value;
      document.querySelectorAll('.color-preset-dot').forEach((d) => d.classList.remove('selected'));
    });

    const newCatCapInp = document.getElementById('newCatCapInput');
    const newCatCapSlider = document.getElementById('newCatCapSlider');

    newCatCapInp?.addEventListener('input', (e) => {
      const val = clampNonNegative(e.target.value, 0);
      if (newCatCapSlider) newCatCapSlider.value = String(Math.min(Number(newCatCapSlider.max), val));
    });

    newCatCapSlider?.addEventListener('input', (e) => {
      if (newCatCapInp) newCatCapInp.value = String(clampNonNegative(e.target.value, 0));
    });

    document.getElementById('newCatCapDecBtn')?.addEventListener('click', () => {
      const nextVal = Math.max(0, clampNonNegative(newCatCapInp?.value, 0) - 500);
      if (newCatCapInp) newCatCapInp.value = String(nextVal);
      if (newCatCapSlider) newCatCapSlider.value = String(Math.min(Number(newCatCapSlider.max), nextVal));
    });

    document.getElementById('newCatCapIncBtn')?.addEventListener('click', () => {
      const nextVal = clampNonNegative(newCatCapInp?.value, 0) + 500;
      if (newCatCapInp) newCatCapInp.value = String(nextVal);
      if (newCatCapSlider) newCatCapSlider.value = String(Math.min(Number(newCatCapSlider.max), nextVal));
    });

    document.getElementById('createCategoryForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const nameInp = document.getElementById('newCatNameInput');
      const fb = document.getElementById('createCatFeedback');
      const catName = (nameInp?.value || '').trim();
      if (!catName) {
        if (fb) fb.textContent = 'Please enter a category name.';
        nameInp?.focus();
        return;
      }

      const capVal = clampNonNegative(newCatCapInp?.value, 0);
      const firstName = (document.getElementById('newCatFirstItemName')?.value || '').trim();
      const firstAmt = clampNonNegative(document.getElementById('newCatFirstItemAmt')?.value, 0);

      const items = [];
      if (firstName) {
        items.push({
          id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: firstName,
          amount: firstAmt
        });
      }

      const monthData = ensureCurrentMonthData();
      monthData.categories.push({
        id: `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: catName,
        color: selectedModalSwatch || '#0f766e',
        cap: capVal,
        items
      });

      saveState();
      closeCreateCategoryModal();
      renderAll();
    });

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.bgColor = btn.dataset.color || '#eef2f5';
        saveState();
        applyBackgroundTheme();
      });
    });

    document.getElementById('customBgColorPicker')?.addEventListener('input', (e) => {
      appState.bgColor = e.target.value;
      saveState();
      applyBackgroundTheme();
    });

    document.getElementById('applyCustomBgBtn')?.addEventListener('click', () => {
      const rawHex = (document.getElementById('customBgHexInput')?.value || '').trim();
      const normalized = rawHex.startsWith('#') ? rawHex : `#${rawHex}`;
      if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
        appState.bgColor = normalized;
        saveState();
        applyBackgroundTheme();
      }
    });

    document.getElementById('securityForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const uInp = document.getElementById('secUsernameInput');
      const pInp = document.getElementById('secPasswordInput');
      const fb = document.getElementById('securityFeedback');

      const username = (uInp?.value || '').trim();
      const password = pInp?.value || '';

      if (!username) {
        if (fb) fb.textContent = 'Username is required.';
        return;
      }
      if (password.length < 4) {
        if (fb) fb.textContent = 'Password must be at least 4 characters.';
        return;
      }

      const salt = generateSaltHex();
      const hash = await hashSaltedPassword(password, salt);
      saveCredentials({ username, salt, hash });

      if (pInp) pInp.value = '';
      if (fb) fb.textContent = '';
      lockSession(true);
    });

    document.getElementById('logoutTriggerBtn')?.addEventListener('click', () => {
      document.getElementById('logoutConfirmBox')?.classList.remove('hidden');
    });

    document.getElementById('cancelLogoutBtn')?.addEventListener('click', () => {
      document.getElementById('logoutConfirmBox')?.classList.add('hidden');
    });

    document.getElementById('confirmLogoutYesBtn')?.addEventListener('click', () => {
      document.getElementById('logoutConfirmBox')?.classList.add('hidden');
      lockSession(true);
    });

    document.getElementById('deleteAccountTriggerBtn')?.addEventListener('click', () => {
      document.getElementById('deleteAccountConfirmBox')?.classList.remove('hidden');
    });

    document.getElementById('cancelDeleteAccountBtn')?.addEventListener('click', () => {
      document.getElementById('deleteAccountConfirmBox')?.classList.add('hidden');
    });

    document.getElementById('confirmDeleteAccountBtn')?.addEventListener('click', () => {
      clearCredentials();
      failedLoginAttempts = 0;
      lockoutUntilTimestamp = 0;
      document.getElementById('deleteAccountConfirmBox')?.classList.add('hidden');
      renderSettingsFields();
      lockSession(true);
    });

    document.getElementById('emptyTrashAllBtn')?.addEventListener('click', () => {
      appState.trash = [];
      saveState();
      renderTrash();
    });

    window.addEventListener('popstate', () => {
      if (loadCredentials()) {
        lockSession(true);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && loadCredentials()) {
        lockSession(true);
      }
    });

    window.addEventListener('pagehide', () => {
      if (loadCredentials()) {
        lockSession(true);
      }
    });

    window.addEventListener('beforeunload', () => {
      isSessionUnlocked = false;
    });
  }

  function spawnSplashParticles() {
    const host = document.getElementById('splashParticles');
    if (!host) return;
    for (let i = 0; i < 18; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'splash-particle';
      const sz = 3 + (i % 4) * 1.5;
      dot.style.width = `${sz}px`;
      dot.style.height = `${sz}px`;
      dot.style.left = `${(i * 5.7) % 98}%`;
      dot.style.top = `${15 + ((i * 19) % 75)}%`;
      dot.style.animationDuration = `${3.6 + (i % 5) * 0.75}s`;
      dot.style.animationDelay = `${(i % 6) * 0.35}s`;
      host.appendChild(dot);
    }
  }

  function setupOfflinePwa() {
    try {
      const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><circle cx="60" cy="60" r="56" fill="#0f766e"/><path d="M60 22 L88 32 V56 C88 74 75 88 60 95 C45 88 32 74 32 56 V32 Z" fill="rgba(255,255,255,0.15)" stroke="#a7f3d0" stroke-width="3"/><text x="60" y="72" text-anchor="middle" fill="#ffffff" font-size="36" font-weight="800" font-family="sans-serif">₹</text></svg>`;
      const iconUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg)}`;

      const appleLink = document.createElement('link');
      appleLink.rel = 'apple-touch-icon';
      appleLink.href = iconUrl;
      document.head.appendChild(appleLink);

      const manifestObj = {
        name: 'Monthly Budget Planner',
        short_name: 'Budget Planner',
        start_url: '.',
        display: 'standalone',
        background_color: '#eef2f5',
        theme_color: '#0f766e',
        icons: [
          { src: iconUrl, sizes: '192x192', type: 'image/svg+xml' },
          { src: iconUrl, sizes: '512x512', type: 'image/svg+xml' }
        ]
      };

      const manifestBlob = new Blob([JSON.stringify(manifestObj)], { type: 'application/json' });
      const manifestUrl = URL.createObjectURL(manifestBlob);
      const manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      manifestLink.href = manifestUrl;
      document.head.appendChild(manifestLink);

      if ('serviceWorker' in navigator && window.isSecureContext) {
        const swCode = `
          const CACHE_NAME = 'mbp-offline-cache-v1';
          self.addEventListener('install', (event) => {
            self.skipWaiting();
          });
          self.addEventListener('activate', (event) => {
            event.waitUntil(self.clients.claim());
          });
          self.addEventListener('fetch', (event) => {
            if (event.request.method !== 'GET') return;
            event.respondWith(
              caches.match(event.request).then((cached) => {
                return cached || fetch(event.request).then((res) => {
                  const copy = res.clone();
                  caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
                  return res;
                }).catch(() => cached);
              })
            );
          });
        `;
        const swBlob = new Blob([swCode], { type: 'application/javascript' });
        const swUrl = URL.createObjectURL(swBlob);
        navigator.serviceWorker.register(swUrl).catch(() => {});
      }
    } catch (err) {
      // Safe fallback if Blob URLs or SW are restricted by host environment
    }
  }

  function init() {
    spawnSplashParticles();
    setupOfflinePwa();
    bindEvents();
    ensureCurrentMonthData();
    renderAll();
    setActiveView(appState.activeView);

    try {
      history.replaceState({ mbpGuard: true }, '');
      history.pushState({ mbpGuard: true }, '');
    } catch (err) {
      // Ignore if history pushState is restricted
    }

    lockSession(true);

    const dismissSplash = () => {
      const splash = document.getElementById('splashScreen');
      if (!splash || splash.classList.contains('splash-exit')) return;
      splash.classList.add('splash-exit');
    };

    if (document.readyState === 'complete') {
      setTimeout(dismissSplash, 750);
    } else {
      window.addEventListener('load', () => setTimeout(dismissSplash, 750), { once: true });
      setTimeout(dismissSplash, 1400);
    }
  }

  init();
})();
