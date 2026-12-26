(function () {
  'use strict';

  const STORAGE_KEYS = {
    APP_STATE: 'mbp_offline_state_v2',
    AUTH_CREDS: 'mbp_auth_credentials_v2'
  };

  let isSessionUnlocked = false;
  let failedLoginAttempts = 0;
  let lockoutUntilTimestamp = 0;
  let toastTimerId = null;

  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  
  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  }

  function getDaysInMonth(year, monthIndex) {
    if (monthIndex === 1) return isLeapYear(year) ? 29 : 28;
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

  function getSelectedDateKey(year = appState.selectedYear, monthIndex = appState.selectedMonth, day = appState.selectedDay) {
    const maxDay = getDaysInMonth(year, monthIndex);
    const safeDay = Math.min(Math.max(1, day), maxDay);
    const mm = String(monthIndex + 1).padStart(2, '0');
    const dd = String(safeDay).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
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

  function createBaseCategoriesForDay() {
    return [
      { id: 'cat-housing', name: 'Housing & Bills', color: '#2563eb', cap: 30000, items: [{ id: 'item-rent', name: 'Rent / Home Loan', amount: 0 }] },
      { id: 'cat-food', name: 'Food & Travel', color: '#10b981', cap: 18000, items: [{ id: 'item-groceries', name: 'Groceries', amount: 0 }] },
      { id: 'cat-health', name: 'Health & Daily Needs', color: '#e11d48', cap: 12000, items: [{ id: 'item-health', name: 'Health & Maintenance', amount: 0 }] },
      { id: 'cat-lifestyle', name: 'Entertainment & Lifestyle', color: '#d97706', cap: 20000, items: [{ id: 'item-personal', name: 'Personal & Outings', amount: 0 }] }
    ];
  }

  function createDefaultMonthBudget() {
    return { income: 100000, savingsGoal: 25000, days: {} };
  }

  function ensureCurrentMonthData() {
    const key = getMonthKey(appState.selectedYear, appState.selectedMonth);
    if (!appState.months[key]) {
      appState.months[key] = createDefaultMonthBudget();
    }
    if (!appState.months[key].days || typeof appState.months[key].days !== 'object') {
      appState.months[key].days = {};
    }
    return appState.months[key];
  }

  function ensureCurrentDayCategories() {
    const monthData = ensureCurrentMonthData();
    const dateKey = getSelectedDateKey();
    if (!Array.isArray(monthData.days[dateKey])) {
      monthData.days[dateKey] = createBaseCategoriesForDay();
    }
    return monthData.days[dateKey];
  }

  function createDefaultState() {
    const defMonth = createDefaultMonthBudget();
    defMonth.days['2026-12-17'] = createBaseCategoriesForDay();
    return {
      selectedYear: 2026,
      selectedMonth: 11,
      selectedDay: 17,
      availableYears: Array.from({ length: 11 }, (_, i) => 2020 + i),
      bgColor: '#eef2f5',
      activeView: 'dashboard',
      searchQuery: '',
      filterMode: 'all',
      months: { '2026-12': defMonth },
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
    try { localStorage.setItem(STORAGE_KEYS.APP_STATE, JSON.stringify(appState)); } catch (err) {}
  }
  
  function generateSaltHex() {
    const bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function hashSaltedPassword(password, salt) {
    const enc = new TextEncoder();
    const data = enc.encode(`${salt}:${password}`);
    if (window.crypto && window.crypto.subtle && window.isSecureContext) {
      const digest = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    const combined = `${salt}:${password}`;
    for (let i = 0; i < combined.length; i += 1) {
      const ch = combined.charCodeAt(i);
      h1 ^= ch; h1 = Math.imul(h1, 0x01000193);
      h2 ^= (ch + i); h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
  }

  function loadCredentials() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.AUTH_CREDS);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return (parsed && parsed.username && parsed.salt && parsed.hash) ? parsed : null;
    } catch (err) { return null; }
  }
  function saveCredentials(creds) { try { localStorage.setItem(STORAGE_KEYS.AUTH_CREDS, JSON.stringify(creds)); } catch (err) {} }
  function clearCredentials() { try { localStorage.removeItem(STORAGE_KEYS.AUTH_CREDS); } catch (err) {} }

  function showUnlockedToast() {
    const toast = document.getElementById('unlockedToast');
    if (!toast) return;
    toast.classList.add('show');
    if (toastTimerId) clearTimeout(toastTimerId);
    toastTimerId = setTimeout(() => toast.classList.remove('show'), 2000);
  }

  function closeMenuDrawer() {
    document.getElementById('halfScreenDrawer')?.classList.remove('open');
    document.getElementById('halfScreenDrawer')?.setAttribute('aria-hidden', 'true');
    document.getElementById('drawerBackdrop')?.classList.remove('open');
  }
  function openMenuDrawer() {
    document.getElementById('halfScreenDrawer')?.classList.add('open');
    document.getElementById('halfScreenDrawer')?.setAttribute('aria-hidden', 'false');
    document.getElementById('drawerBackdrop')?.classList.add('open');
  }

  function lockSession(resetFeedback = false) {
    isSessionUnlocked = false;
    closeMenuDrawer();
    document.getElementById('createCategoryModal')?.classList.add('hidden');
    document.getElementById('calendarPopover')?.classList.add('hidden');
    const creds = loadCredentials();
    const loginGate = document.getElementById('loginGate');
    const appShell = document.getElementById('appShell');
    if (creds) {
      appShell?.classList.add('hidden');
      loginGate?.classList.remove('hidden');
      const pwdInput = document.getElementById('loginPassword');
      if (pwdInput) { pwdInput.value = ''; pwdInput.type = 'password'; }
      const showBox = document.getElementById('loginShowPassword');
      if (showBox) showBox.checked = false;
      if (resetFeedback) document.getElementById('loginFeedback').textContent = '';
    } else {
      isSessionUnlocked = true;
      loginGate?.classList.add('hidden');
      appShell?.classList.remove('hidden');
    }
  }

  function unlockSession() {
    isSessionUnlocked = true; failedLoginAttempts = 0; lockoutUntilTimestamp = 0;
    document.getElementById('loginGate')?.classList.add('hidden');
    document.getElementById('appShell')?.classList.remove('hidden');
    showUnlockedToast();
    renderAll();
  }

  function applyBackgroundTheme() {
    const color = appState.bgColor || '#eef2f5';
    document.body.style.backgroundColor = color;
    const hex = color.replace('#', '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
      document.body.classList.toggle('dark-theme-mode', (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.25);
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
    if (label) label.textContent = formatDateDisplay(appState.selectedYear, appState.selectedMonth, appState.selectedDay);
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
      emptyBtn.type = 'button'; emptyBtn.className = 'cal-day-btn'; emptyBtn.disabled = true;
      daysGrid.appendChild(emptyBtn);
    }

    for (let d = 1; d <= totalDays; d += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day-btn' + (d === safeSelectedDay ? ' selected' : '');
      btn.textContent = String(d);
      btn.addEventListener('click', () => {
        appState.selectedDay = d;
        ensureCurrentDayCategories();
        saveState();
        renderAll();
        renderCalendarPopover();
        document.getElementById('calendarPopover')?.classList.add('hidden');
        document.getElementById('calendarPillBtn')?.setAttribute('aria-expanded', 'false');
      });
      daysGrid.appendChild(btn);
    }
  }

  function stepMonth(delta) {
    let totalMonths = appState.selectedYear * 12 + appState.selectedMonth + delta;
    totalMonths = Math.min(2100 * 12 + 11, Math.max(1900 * 12, totalMonths));
    appState.selectedYear = Math.floor(totalMonths / 12);
    appState.selectedMonth = totalMonths % 12;
    appState.selectedDay = Math.min(appState.selectedDay, getDaysInMonth(appState.selectedYear, appState.selectedMonth));
    if (!appState.availableYears.includes(appState.selectedYear)) {
      appState.availableYears.push(appState.selectedYear);
      appState.availableYears.sort((a, b) => a - b);
    }
    ensureCurrentMonthData();
    ensureCurrentDayCategories();
    saveState();
    renderAll();
  }

  function setActiveView(viewName) {
    if (!['dashboard', 'settings', 'graph', 'trash'].includes(viewName)) viewName = 'dashboard';
    appState.activeView = viewName;
    saveState();
    closeMenuDrawer();
    ['dashboard', 'settings', 'graph', 'trash'].forEach((v) => {
      document.getElementById(`${v}View`)?.classList.toggle('hidden', viewName !== v);
    });
    document.querySelectorAll('.drawer-nav-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === viewName));
    document.getElementById('openCreateCategoryBtn')?.classList.toggle('hidden', viewName !== 'dashboard');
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
    const dayCategories = ensureCurrentDayCategories();
    const income = clampNonNegative(monthData.income, 0);
    const savingsGoal = clampNonNegative(monthData.savingsGoal, 0);
    const incomeMonthBadge = document.getElementById('incomeMonthBadge');
    if (incomeMonthBadge) incomeMonthBadge.textContent = `— ${MONTH_NAMES[appState.selectedMonth]} ${appState.selectedYear}`;

    const totalBudgeted = dayCategories.reduce((sum, cat) => sum + computeCategoryTotal(cat), 0);
    const remaining = income - totalBudgeted;

    const incomeInput = document.getElementById('monthlyIncomeInput');
    if (incomeInput && document.activeElement !== incomeInput) incomeInput.value = String(income);
    const goalInput = document.getElementById('savingsGoalInput');
    if (goalInput && document.activeElement !== goalInput) goalInput.value = String(savingsGoal);
    document.getElementById('formattedIncomeSub').textContent = formatINR(income);

    document.getElementById('totalBudgetedVal').textContent = formatINR(totalBudgeted);
    document.getElementById('totalBudgetedPct').textContent = `${income > 0 ? Math.round((totalBudgeted / income) * 100) : 0}% of monthly income`;

    const remValEl = document.getElementById('remainingBalanceVal');
    const remSubEl = document.getElementById('remainingBalanceSub');
    remValEl.textContent = formatINR(remaining);
    remValEl.classList.toggle('deficit-text', remaining < 0);
    remValEl.classList.toggle('surplus-text', remaining > 0);
    remSubEl.innerHTML = remaining < 0 ? `<span class="deficit-text">Deficit by ${formatINR(Math.abs(remaining))}</span>` : 'Available surplus';

    const goalPct = savingsGoal > 0 ? Math.min(100, Math.round((Math.max(0, remaining) / savingsGoal) * 100)) : 0;
    document.getElementById('savingsGoalBar').style.width = `${goalPct}%`;
    document.getElementById('savingsGoalSub').textContent = `${goalPct}% of ${formatINR(savingsGoal)} target`;
  }

  function renderCategories() {
    const dayCategories = ensureCurrentDayCategories();
    const grid = document.getElementById('categoriesGrid');
    if (!grid) return;

    const query = (appState.searchQuery || '').trim().toLowerCase();
    const filterMode = appState.filterMode || 'all';
    const filteredCategories = dayCategories.filter((cat) => {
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
      grid.innerHTML = `<div class="surface-card" style="grid-column:1/-1;text-align:center;"><p class="summary-subtext" style="margin:0;">No categories match your current search or filter. Tap <strong>+</strong> to create one.</p></div>`;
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
      titleGroup.innerHTML = `<span class="cat-dot" style="background-color:${accent}"></span><h3 class="cat-title">${escapeHtmlText(cat.name)}</h3>`;

      const actionsGroup = document.createElement('div');
      actionsGroup.className = 'cat-actions-group';
      const colorBtn = document.createElement('label');
      colorBtn.className = 'color-swatch-btn';
      colorBtn.style.backgroundColor = accent;
      const colorInput = document.createElement('input');
      colorInput.type = 'color'; colorInput.value = accent;
      colorInput.addEventListener('input', (e) => { cat.color = e.target.value; saveState(); renderCategories(); });
      colorBtn.appendChild(colorInput);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button'; deleteBtn.className = 'delete-pill-btn'; deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', () => {
        const idx = dayCategories.findIndex((c) => c.id === cat.id);
        if (idx !== -1) {
          const [removed] = dayCategories.splice(idx, 1);
          appState.trash.unshift({ trashId: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, type: 'category', dateKey: getSelectedDateKey(), monthKey: getMonthKey(appState.selectedYear, appState.selectedMonth), deletedAt: new Date().toISOString(), category: removed });
          saveState(); renderAll();
        }
      });

      actionsGroup.append(colorBtn, deleteBtn);
      headerRow.append(titleGroup, actionsGroup);
      card.appendChild(headerRow);

      const metaRow = document.createElement('div');
      metaRow.className = 'cat-meta-row';
      const totalSpan = document.createElement('span');
      totalSpan.style.fontWeight = '700';
      if (isOver) totalSpan.className = 'deficit-text';
      totalSpan.textContent = `Total: ${formatINR(catTotal)} (${ratioPct}%)`;

      const capBox = document.createElement('div');
      capBox.className = 'cat-cap-box';
      const capInput = document.createElement('input');
      capInput.type = 'number'; capInput.min = '0'; capInput.step = '500'; capInput.className = 'cat-cap-input'; capInput.value = String(cap);
      capInput.addEventListener('change', (e) => { cat.cap = clampNonNegative(e.target.value, 0); saveState(); renderCategories(); });
      capBox.append(document.createTextNode('Cap ₹ '), capInput);
      metaRow.append(totalSpan, capBox);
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
        nameInp.type = 'text'; nameInp.className = 'item-name-input'; nameInp.value = item.name;
        nameInp.addEventListener('change', (e) => { item.name = e.target.value.trim() || 'Item'; saveState(); });

        const amtInp = document.createElement('input');
        amtInp.type = 'number'; amtInp.min = '0'; amtInp.step = '50'; amtInp.className = 'item-amt-input'; amtInp.value = String(clampNonNegative(item.amount, 0));

        const removeItemBtn = document.createElement('button');
        removeItemBtn.type = 'button'; removeItemBtn.className = 'item-remove-btn'; removeItemBtn.textContent = '×';
        removeItemBtn.addEventListener('click', () => {
          const itemIdx = cat.items.findIndex((x) => x.id === item.id);
          if (itemIdx !== -1) {
            const [removedItem] = cat.items.splice(itemIdx, 1);
            appState.trash.unshift({ trashId: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, type: 'item', dateKey: getSelectedDateKey(), monthKey: getMonthKey(appState.selectedYear, appState.selectedMonth), categoryId: cat.id, categoryName: cat.name, deletedAt: new Date().toISOString(), item: removedItem });
            saveState(); renderAll();
          }
        });
        topLine.append(nameInp, amtInp, removeItemBtn);
        itemBox.appendChild(topLine);

        const sliderMax = Math.max(200000, cap * 2, clampNonNegative(item.amount, 0) * 2);
        const sliderRow = document.createElement('div');
        sliderRow.className = 'slider-stepper-row';
        const minusBtn = document.createElement('button');
        minusBtn.type = 'button'; minusBtn.className = 'step-btn'; minusBtn.textContent = '−';
        const rangeEl = document.createElement('input');
        rangeEl.type = 'range'; rangeEl.className = 'budget-slider'; rangeEl.min = '0'; rangeEl.max = String(sliderMax); rangeEl.step = '100'; rangeEl.value = String(Math.min(sliderMax, clampNonNegative(item.amount, 0)));
        const plusBtn = document.createElement('button');
        plusBtn.type = 'button'; plusBtn.className = 'step-btn'; plusBtn.textContent = '+';

        const syncAmount = (nextVal) => {
          const safeVal = clampNonNegative(nextVal, 0);
          item.amount = safeVal; amtInp.value = String(safeVal); rangeEl.value = String(Math.min(sliderMax, safeVal));
          saveState(); renderSummary();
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
        sliderRow.append(minusBtn, rangeEl, plusBtn);
        itemBox.appendChild(sliderRow);
        card.appendChild(itemBox);
      });

      const addRow = document.createElement('div');
      addRow.className = 'add-item-row';
      const addNameInp = document.createElement('input');
      addNameInp.type = 'text'; addNameInp.className = 'add-item-name'; addNameInp.placeholder = 'New item name';
      const addAmtInp = document.createElement('input');
      addAmtInp.type = 'number'; addAmtInp.min = '0'; addAmtInp.step = '50'; addAmtInp.className = 'add-item-amt'; addAmtInp.placeholder = '₹ Amt';
      const addItemBtn = document.createElement('button');
      addItemBtn.type = 'button'; addItemBtn.className = 'add-item-btn'; addItemBtn.textContent = 'Add';
      addItemBtn.addEventListener('click', () => {
        const cleanName = addNameInp.value.trim();
        if (!cleanName) { addNameInp.focus(); return; }
        cat.items.push({ id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: cleanName, amount: clampNonNegative(addAmtInp.value, 0) });
        addNameInp.value = ''; addAmtInp.value = ''; saveState(); renderAll();
      });
      addRow.append(addNameInp, addAmtInp, addItemBtn);
      card.appendChild(addRow);
      grid.appendChild(card);
    });
  }

  let selectedModalSwatch = '#0f766e';
  function openCreateCategoryModal() {
    selectedModalSwatch = '#0f766e';
    document.querySelectorAll('.color-preset-dot').forEach((dot, idx) => dot.classList.toggle('selected', idx === 0));
    document.getElementById('newCatCustomColor').value = '#0f766e';
    document.getElementById('newCatNameInput').value = '';
    document.getElementById('newCatCapInput').value = '10000';
    document.getElementById('newCatCapSlider').value = '10000';
    document.getElementById('newCatFirstItemName').value = '';
    document.getElementById('newCatFirstItemAmt').value = '';
    document.getElementById('createCatFeedback').textContent = '';
    document.getElementById('createCategoryModal')?.classList.remove('hidden');
  }
  function closeCreateCategoryModal() { document.getElementById('createCategoryModal')?.classList.add('hidden'); }

  function renderSettingsFields() {
    const creds = loadCredentials();
    document.getElementById('secUsernameInput').value = creds ? creds.username : '';
    const secPass = document.getElementById('secPasswordInput');
    secPass.value = ''; secPass.type = 'password';
    document.getElementById('secShowPassword').checked = false;
    document.getElementById('securityFeedback').textContent = '';
    document.getElementById('logoutConfirmBox')?.classList.add('hidden');
    document.getElementById('deleteAccountConfirmBox')?.classList.add('hidden');
  }

  function renderGraphs() {
    const categories = ensureCurrentDayCategories();
    const barContainer = document.getElementById('barChartContainer');
    const donutContainer = document.getElementById('donutChartContainer');
    const barTip = document.getElementById('barChartTooltip');
    const donutTip = document.getElementById('donutChartTooltip');
    if (!barContainer || !donutContainer) return;

    const dataPoints = categories.map((c) => ({ name: c.name, value: computeCategoryTotal(c), color: c.color || '#0f766e' }));
    const totalAll = dataPoints.reduce((acc, d) => acc + d.value, 0);
    const maxVal = Math.max(1, ...dataPoints.map((d) => d.value));

    const barW = 420, barH = 220, padBottom = 38, padTop = 18, chartAreaH = barH - padBottom - padTop;
    const slotW = barW / Math.max(1, dataPoints.length);
    let barBarsSvg = '';
    dataPoints.forEach((d, i) => {
      const h = Math.round((d.value / maxVal) * chartAreaH);
      const x = Math.round(i * slotW + slotW * 0.2), w = Math.max(14, Math.round(slotW * 0.6)), y = padTop + (chartAreaH - h);
      const shortLabel = d.name.length > 9 ? `${d.name.slice(0, 8)}…` : d.name;
      barBarsSvg += `<g class="svg-bar-group" data-name="${escapeHtmlAttr(d.name)}" data-val="${d.value}" style="cursor:pointer;"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${d.color}" /><text x="${x + w / 2}" y="${barH - 12}" text-anchor="middle" fill="#64748b" font-size="11" font-weight="600">${escapeHtmlText(shortLabel)}</text></g>`;
    });
    barContainer.innerHTML = `<svg viewBox="0 0 ${barW} ${barH}" width="100%" height="220"><line x1="8" y1="${barH - padBottom}" x2="${barW - 8}" y2="${barH - padBottom}" stroke="#cbd5e1" stroke-width="1.5" />${barBarsSvg}</svg>`;
    barContainer.querySelectorAll('.svg-bar-group').forEach((grp) => {
      const show = () => { if (barTip) barTip.textContent = `${grp.dataset.name}: ${formatINR(grp.dataset.val)}`; };
      grp.addEventListener('mouseenter', show); grp.addEventListener('click', show);
    });

    const size = 210, cx = size / 2, cy = size / 2, outerR = 76, innerR = 46;
    let angleCursor = -Math.PI / 2, slicesSvg = '';
    dataPoints.forEach((d) => {
      if (d.value <= 0 || totalAll <= 0) return;
      const sliceAngle = (d.value / totalAll) * Math.PI * 2;
      const startA = angleCursor, endA = angleCursor + sliceAngle; angleCursor = endA;
      const largeArc = sliceAngle > Math.PI ? 1 : 0;
      const pathData = `M ${(cx + outerR * Math.cos(startA)).toFixed(2)} ${(cy + outerR * Math.sin(startA)).toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${(cx + outerR * Math.cos(endA)).toFixed(2)} ${(cy + outerR * Math.sin(endA)).toFixed(2)} L ${(cx + innerR * Math.cos(endA)).toFixed(2)} ${(cy + innerR * Math.sin(endA)).toFixed(2)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${(cx + innerR * Math.cos(startA)).toFixed(2)} ${(cy + innerR * Math.sin(startA)).toFixed(2)} Z`;
      slicesSvg += `<path d="${pathData}" fill="${d.color}" data-name="${escapeHtmlAttr(d.name)}" data-val="${d.value}" data-pct="${Math.round((d.value / totalAll) * 100)}" style="cursor:pointer;" />`;
    });
    donutContainer.innerHTML = `<div style="display:flex;justify-content:center;"><svg viewBox="0 0 ${size} ${size}" width="210" height="210">${slicesSvg || `<circle cx="${cx}" cy="${cy}" r="${outerR}" fill="none" stroke="#e2e8f0" stroke-width="28" />`}<text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#64748b" font-size="11" font-weight="700">TOTAL</text><text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="currentColor" font-size="13" font-weight="800">${escapeHtmlText(formatINR(totalAll))}</text></svg></div>`;
    donutContainer.querySelectorAll('path[data-name]').forEach((seg) => {
      const show = () => { if (donutTip) donutTip.textContent = `${seg.dataset.name}: ${formatINR(seg.dataset.val)} (${seg.dataset.pct}%)`; };
      seg.addEventListener('mouseenter', show); seg.addEventListener('click', show);
    });
  }

  function renderTrash() {
    document.getElementById('drawerTrashBadge').textContent = String(appState.trash.length);
    const container = document.getElementById('trashListContainer');
    container.innerHTML = '';
    if (appState.trash.length === 0) {
      container.innerHTML = `<p class="summary-subtext" style="margin:0;text-align:center;">Trash is empty.</p>`;
      return;
    }
    appState.trash.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'trash-item-card';
      const info = document.createElement('div');
      const dateLabel = entry.dateKey || entry.monthKey || '';
      info.innerHTML = entry.type === 'category'
        ? `<div style="font-weight:800;font-size:0.92rem;">Category: ${escapeHtmlText(entry.category?.name)}</div><div class="summary-subtext" style="margin-top:2px;">Date ${escapeHtmlText(dateLabel)} • Cap ${formatINR(entry.category?.cap)}</div>`
        : `<div style="font-weight:800;font-size:0.92rem;">Item: ${escapeHtmlText(entry.item?.name)} (${formatINR(entry.item?.amount)})</div><div class="summary-subtext" style="margin-top:2px;">Category: ${escapeHtmlText(entry.categoryName || 'Category')} • Date ${escapeHtmlText(dateLabel)}</div>`;
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button'; restoreBtn.className = 'btn-restore'; restoreBtn.textContent = 'Restore';
      restoreBtn.addEventListener('click', () => {
        const mk = entry.monthKey || getMonthKey(appState.selectedYear, appState.selectedMonth);
        const dk = entry.dateKey || `${mk}-01`;
        if (!appState.months[mk]) appState.months[mk] = createDefaultMonthBudget();
        if (!Array.isArray(appState.months[mk].days[dk])) appState.months[mk].days[dk] = [];
        const dayList = appState.months[mk].days[dk];
        if (entry.type === 'category' && entry.category) dayList.push(entry.category);
        else if (entry.type === 'item' && entry.item) {
          const target = dayList.find((c) => c.id === entry.categoryId);
          if (target) target.items.push(entry.item);
          else dayList.push({ id: entry.categoryId || `cat-${Date.now()}`, name: entry.categoryName || 'Restored', color: '#0f766e', cap: 0, items: [entry.item] });
        }
        appState.trash = appState.trash.filter((t) => t.trashId !== entry.trashId);
        saveState(); renderAll();
      });
      row.append(info, restoreBtn);
      container.appendChild(row);
    });
  }

  function buildPrintReport() {
    const sheet = document.getElementById('printReportSheet');
    if (!sheet) return;
    const monthData = ensureCurrentMonthData();
    const dayCategories = ensureCurrentDayCategories();
    const income = clampNonNegative(monthData.income, 0);
    const goal = clampNonNegative(monthData.savingsGoal, 0);
    const totalBudgeted = dayCategories.reduce((s, c) => s + computeCategoryTotal(c), 0);
    const remaining = income - totalBudgeted;
    const monthYearLabel = `${MONTH_NAMES[appState.selectedMonth]} ${appState.selectedYear}`;
    const monthPrefix = getMonthKey(appState.selectedYear, appState.selectedMonth);
    const totalDays = getDaysInMonth(appState.selectedYear, appState.selectedMonth);
    const selectedDateKey = getSelectedDateKey();

    let dayRowsHtml = '';
    for (let d = 1; d <= totalDays; d += 1) {
      const dKey = `${monthPrefix}-${String(d).padStart(2, '0')}`;
      const dCats = Array.isArray(monthData.days && monthData.days[dKey]) ? monthData.days[dKey] : [];
      const dSpent = dCats.reduce((sum, c) => sum + computeCategoryTotal(c), 0);
      const itemNames = [];
      dCats.forEach((c) => (c.items || []).forEach((it) => { if (clampNonNegative(it.amount, 0) > 0) itemNames.push(`${it.name}: ${formatINR(it.amount)}`); }));
      dayRowsHtml += `<tr><td>${escapeHtmlText(`${MONTH_NAMES[appState.selectedMonth].slice(0, 3)} ${d}, ${appState.selectedYear}${dKey === selectedDateKey ? ' (Selected)' : ''}`)}</td><td style="text-align:right;">${formatINR(income)}</td><td style="text-align:right;">${formatINR(dSpent)}</td><td style="text-align:right;">${formatINR(income - dSpent)}</td><td>${escapeHtmlText(itemNames.length ? itemNames.join(', ') : 'No entries (₹0)')}</td></tr>`;
    }

    sheet.innerHTML = `<div class="print-header"><div><h1 style="font-size:17pt;margin:0;">Monthly Budget Planner — ${escapeHtmlText(monthYearLabel)}</h1><div style="font-size:10pt;color:#475569;">Active Date: ${escapeHtmlText(formatDateDisplay(appState.selectedYear, appState.selectedMonth, appState.selectedDay))}</div></div></div><table class="print-summary-table"><thead><tr><th>Monthly Income</th><th>Total Budgeted</th><th>Remaining Balance</th><th>Savings Goal</th></tr></thead><tbody><tr><td>${formatINR(income)}</td><td>${formatINR(totalBudgeted)}</td><td>${formatINR(remaining)}</td><td>${formatINR(goal)}</td></tr></tbody></table><div class="print-cat-heading">Full Month Summary (Day 1–${totalDays})</div><table class="print-items-table"><thead><tr><th>Date</th><th style="text-align:right;">Monthly Income</th><th style="text-align:right;">Day Budgeted</th><th style="text-align:right;">Remaining</th><th>Entries</th></tr></thead><tbody>${dayRowsHtml}</tbody></table>`;
  }

  function escapeHtmlText(str) { return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escapeHtmlAttr(str) { return String(str ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function renderAll() {
    applyBackgroundTheme();
    updateCalendarPillLabel();
    renderSummary();
    renderCategories();
    renderTrash();
  }

  function bindEvents() {
    document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fb = document.getElementById('loginFeedback');
      if (lockoutUntilTimestamp > Date.now()) { fb.textContent = `Try again in ${Math.ceil((lockoutUntilTimestamp - Date.now()) / 1000)}s.`; return; }
      const creds = loadCredentials();
      if (!creds) { unlockSession(); return; }
      const uVal = document.getElementById('loginUsername').value.trim();
      const pVal = document.getElementById('loginPassword').value;
      if (!uVal || !pVal) { fb.textContent = 'Enter both username and password.'; return; }
      if (uVal === creds.username && (await hashSaltedPassword(pVal, creds.salt)) === creds.hash) { fb.textContent = ''; unlockSession(); }
      else {
        failedLoginAttempts += 1;
        if (failedLoginAttempts >= 5) { lockoutUntilTimestamp = Date.now() + 15000; failedLoginAttempts = 0; fb.textContent = 'Locked for 15 seconds.'; }
        else fb.textContent = `Invalid credentials. ${5 - failedLoginAttempts} attempt(s) left.`;
      }
    });

    document.getElementById('loginShowPassword')?.addEventListener('change', (e) => { document.getElementById('loginPassword').type = e.target.checked ? 'text' : 'password'; });
    document.getElementById('secShowPassword')?.addEventListener('change', (e) => { document.getElementById('secPasswordInput').type = e.target.checked ? 'text' : 'password';});
    document.getElementById('monthPrevBtn')?.addEventListener('click', () => stepMonth(-1));
    document.getElementById('monthNextBtn')?.addEventListener('click', () => stepMonth(1));
    document.getElementById('calPopPrevMonth')?.addEventListener('click', () => { stepMonth(-1); renderCalendarPopover(); });
    document.getElementById('calPopNextMonth')?.addEventListener('click', () => { stepMonth(1); renderCalendarPopover(); });

    document.getElementById('calendarPillBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = document.getElementById('calendarPopover');
      const willOpen = pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !willOpen);
      e.currentTarget.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) renderCalendarPopover();
    });

    document.getElementById('calYearSelect')?.addEventListener('change', (e) => {
      appState.selectedYear = clampYear(e.target.value);
      appState.selectedDay = Math.min(appState.selectedDay, getDaysInMonth(appState.selectedYear, appState.selectedMonth));
      ensureCurrentMonthData();
      ensureCurrentDayCategories();
      saveState();
      renderAll();
      renderCalendarPopover();
    });

    document.getElementById('toggleAddYearBtn')?.addEventListener('click', () => {
      document.getElementById('addYearRow')?.classList.toggle('hidden');
    });

    document.getElementById('confirmAddYearBtn')?.addEventListener('click', () => {
      const inp = document.getElementById('newYearInput');
      const rawVal = parseInt(inp?.value || '', 10);
      if (Number.isNaN(rawVal) || rawVal < 1900 || rawVal > 2100) { inp?.focus(); return; }
      if (!appState.availableYears.includes(rawVal)) {
        appState.availableYears.push(rawVal);
        appState.availableYears.sort((a, b) => a - b);
      }
      appState.selectedYear = rawVal;
      appState.selectedDay = Math.min(appState.selectedDay, getDaysInMonth(appState.selectedYear, appState.selectedMonth));
      ensureCurrentMonthData();
      ensureCurrentDayCategories();
      saveState();
      renderAll();
      renderCalendarPopover();
      if (inp) inp.value = '';
      document.getElementById('addYearRow')?.classList.add('hidden');});
      document.addEventListener('click', (e) => {
      const group = document.getElementById('calendarInlineGroup'), pop = document.getElementById('calendarPopover');
      if (group && pop && !group.contains(e.target) && !pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        document.getElementById('calendarPillBtn')?.setAttribute('aria-expanded', 'false');
      }
    });

    document.getElementById('openDrawerBtn')?.addEventListener('click', openMenuDrawer);
    document.getElementById('closeDrawerBtn')?.addEventListener('click', closeMenuDrawer);
    document.getElementById('drawerBackdrop')?.addEventListener('click', closeMenuDrawer);
    document.querySelectorAll('.drawer-nav-btn').forEach((btn) => btn.addEventListener('click', () => setActiveView(btn.dataset.view)));
    document.querySelectorAll('.return-dashboard-btn').forEach((btn) => btn.addEventListener('click', () => setActiveView('dashboard')));
    document.getElementById('monthlyIncomeInput')?.addEventListener('input', (e) => { ensureCurrentMonthData().income = clampNonNegative(e.target.value, 0); saveState(); renderSummary(); });
    document.getElementById('savingsGoalInput')?.addEventListener('input', (e) => { ensureCurrentMonthData().savingsGoal = clampNonNegative(e.target.value, 0); saveState(); renderSummary(); });
    document.getElementById('searchCategoriesInput')?.addEventListener('input', (e) => { appState.searchQuery = e.target.value; saveState(); renderCategories(); });
    document.querySelectorAll('.filter-chip').forEach((chip) => chip.addEventListener('click', () => {
      appState.filterMode = chip.dataset.filter || 'all'; saveState();
      document.querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderCategories();
    }));
    document.getElementById('printReportBtn')?.addEventListener('click', () => { buildPrintReport(); window.print(); });
    document.getElementById('openCreateCategoryBtn')?.addEventListener('click', openCreateCategoryModal);
    document.getElementById('closeCreateCatModalBtn')?.addEventListener('click', closeCreateCategoryModal);
    document.getElementById('cancelCreateCatBtn')?.addEventListener('click', closeCreateCategoryModal);
    document.getElementById('createCategoryForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const catName = document.getElementById('newCatNameInput').value.trim();
      if (!catName) { document.getElementById('createCatFeedback').textContent = 'Category name is required.'; return; }
      const firstName = document.getElementById('newCatFirstItemName').value.trim();
      const items = firstName ? [{ id: `item-${Date.now()}`, name: firstName, amount: clampNonNegative(document.getElementById('newCatFirstItemAmt').value, 0) }] : [];
      ensureCurrentDayCategories().push({ id: `cat-${Date.now()}`, name: catName, color: selectedModalSwatch, cap: clampNonNegative(document.getElementById('newCatCapInput').value, 0), items });
      saveState(); closeCreateCategoryModal(); renderAll();
    });

    document.querySelectorAll('.preset-btn').forEach((btn) => btn.addEventListener('click', () => { appState.bgColor = btn.dataset.color || '#eef2f5'; saveState(); applyBackgroundTheme(); }));
    document.getElementById('customBgColorPicker')?.addEventListener('input', (e) => { appState.bgColor = e.target.value; saveState(); applyBackgroundTheme(); });
    document.getElementById('applyCustomBgBtn')?.addEventListener('click', () => {
      const raw = document.getElementById('customBgHexInput').value.trim();
      const hex = raw.startsWith('#') ? raw : `#${raw}`;
      if (/^#[0-9a-fA-F]{6}$/.test(hex)) { appState.bgColor = hex; saveState(); applyBackgroundTheme(); }
    });

    document.getElementById('securityForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const u = document.getElementById('secUsernameInput').value.trim(), p = document.getElementById('secPasswordInput').value;
      if (!u || p.length < 4) { document.getElementById('securityFeedback').textContent = 'Valid username and min 4-char password required.'; return; }
      const salt = generateSaltHex();
      saveCredentials({ username: u, salt, hash: await hashSaltedPassword(p, salt) });
      lockSession(true);
    });

    document.getElementById('logoutTriggerBtn')?.addEventListener('click', () => document.getElementById('logoutConfirmBox')?.classList.remove('hidden'));
    document.getElementById('cancelLogoutBtn')?.addEventListener('click', () => document.getElementById('logoutConfirmBox')?.classList.add('hidden'));
    document.getElementById('confirmLogoutYesBtn')?.addEventListener('click', () => lockSession(true));
    document.getElementById('deleteAccountTriggerBtn')?.addEventListener('click', () => document.getElementById('deleteAccountConfirmBox')?.classList.remove('hidden'));
    document.getElementById('cancelDeleteAccountBtn')?.addEventListener('click', () => document.getElementById('deleteAccountConfirmBox')?.classList.add('hidden'));
    document.getElementById('confirmDeleteAccountBtn')?.addEventListener('click', () => { clearCredentials(); renderSettingsFields(); lockSession(true); });
    document.getElementById('emptyTrashAllBtn')?.addEventListener('click', () => { appState.trash = []; saveState(); renderTrash(); });

    window.addEventListener('popstate', () => { if (loadCredentials()) lockSession(true); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && loadCredentials()) lockSession(true); });
    window.addEventListener('pagehide', () => { if (loadCredentials()) lockSession(true); });
  }

  function spawnSplashParticles() {
    const host = document.getElementById('splashParticles');
    if (!host) return;
    for (let i = 0; i < 18; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'splash-particle';
      const sz = 3 + (i % 4) * 1.5;
      dot.style.cssText = `width:${sz}px;height:${sz}px;left:${(i * 5.7) % 98}%;top:${15 + ((i * 19) % 75)}%;animation-duration:${3.6 + (i % 5) * 0.75}s;animation-delay:${(i % 6) * 0.35}s;`;
      host.appendChild(dot);
    }
  }

  function init() {
    spawnSplashParticles();
    bindEvents();
    ensureCurrentMonthData();
    ensureCurrentDayCategories();
    renderAll();
    setActiveView(appState.activeView);
    lockSession(true);
    const dismissSplash = () => document.getElementById('splashScreen')?.classList.add('splash-exit');
    if (document.readyState === 'complete') setTimeout(dismissSplash, 750);
    else { window.addEventListener('load', () => setTimeout(dismissSplash, 750), { once: true }); setTimeout(dismissSplash, 1400); }
  }

  init();
})();
