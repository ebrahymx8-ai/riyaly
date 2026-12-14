let token = localStorage.getItem('riyali_token') || '';
let currentUser = null;
let categories = [];
let selectedCategory = 'سوبر ماركت';
let selectedPayment = 'بطاقة';
let lastSummary = null;

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2800);
}

async function api(url, options = {}) {
  const headers = options.headers || {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ');
  return data;
}

function applyUserTheme(user) {
  document.body.classList.toggle('dark', Boolean(user.dark_mode));
  if (user.theme && user.theme !== 'default') {
    document.body.setAttribute('data-theme', user.theme);
  } else {
    document.body.removeAttribute('data-theme');
  }
}

function navigate(screen) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  document.getElementById(`screen-${screen}`).classList.add('active');
  document.querySelectorAll('.nav-btn[data-nav]').forEach((b) => {
    b.classList.toggle('active', b.dataset.nav === screen);
  });
  if (screen === 'dashboard' || screen === 'reports') loadSummary();
}

function updateClock() {
  const el = document.getElementById('live-clock');
  if (!el) return;
  const now = new Date();
  el.textContent = `تلقائي: ${now.toLocaleDateString('ar-SA')} ${now.toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' })}`;
}
setInterval(updateClock, 10000);

async function handleAuth(mode) {
  const username = document.getElementById('auth-username').value.trim();
  const password = document.getElementById('auth-password').value;
  try {
    const data = await api(`/api/auth/${mode}`, {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    token = data.token;
    localStorage.setItem('riyali_token', token);
    currentUser = data.user;
    applyUserTheme(currentUser);
    await initApp();
    navigate('quick'); // تظهر شاشة كم صرفت الآن مباشرة بعد الدخول
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  } catch (err) {
    showToast(err.message);
  }
}

function logout() {
  token = '';
  currentUser = null;
  localStorage.removeItem('riyali_token');
  document.getElementById('bottom-nav').style.display = 'none';
  navigate('login');
}

async function initApp() {
  try {
    currentUser = await api('/api/me');
    applyUserTheme(currentUser);
    document.getElementById('bottom-nav').style.display = 'flex';
    updateClock();
    await loadCategories();
    await loadSummary();
  } catch {
    logout();
  }
}

async function loadCategories() {
  categories = await api('/api/categories');
  if (categories.length && !categories.some((c) => c.name === selectedCategory)) {
    selectedCategory = categories[0].name;
  }
  const box = document.getElementById('category-chips');
  box.innerHTML = categories
    .map(
      (c) =>
        `<div class="chip ${c.name === selectedCategory ? 'selected' : ''}" onclick="selectCategory('${c.name}', this)">${c.icon} ${c.name}</div>`
    )
    .join('');
}

function selectCategory(name, el) {
  selectedCategory = name;
  document.querySelectorAll('#category-chips .chip').forEach((c) => c.classList.remove('selected'));
  el.classList.add('selected');
}

function selectPayment(el) {
  selectedPayment = el.dataset.pay;
  document.querySelectorAll('#payment-chips .chip').forEach((c) => c.classList.remove('selected'));
  el.classList.add('selected');
}

function onReceiptSelected(input) {
  const label = document.getElementById('receipt-label');
  label.textContent = input.files.length ? `✅ تم اختيار: ${input.files[0].name}` : '📷 صورة الفاتورة (اختياري)';
}

async function submitExpense() {
  const amount = document.getElementById('exp-amount').value;
  const note = document.getElementById('exp-note').value.trim();
  const receiptInput = document.getElementById('exp-receipt');

  const form = new FormData();
  form.append('amount', amount);
  form.append('category_name', selectedCategory);
  form.append('payment_method', selectedPayment);
  form.append('note', note);
  if (receiptInput.files[0]) form.append('receipt', receiptInput.files[0]);

  try {
    await api('/api/expenses', { method: 'POST', body: form });
    document.getElementById('exp-amount').value = '';
    document.getElementById('exp-note').value = '';
    receiptInput.value = '';
    document.getElementById('receipt-label').textContent = '📷 صورة الفاتورة (اختياري)';
    showToast('تم تسجيل المصروف بنجاح ✅');
    await loadSummary(true);
    navigate('dashboard');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadSummary(checkNotify = false) {
  lastSummary = await api('/api/expenses');
  const limit = currentUser.daily_limit || 200;
  const pct = Math.round((lastSummary.todayTotal / limit) * 100);

  document.getElementById('dash-username').textContent = currentUser.username;
  document.getElementById('dash-avg').textContent = `متوسط الصرف اليومي: ${lastSummary.dailyAverage} ر.س`;
  document.getElementById('dash-limit').textContent = limit;

  const totalEl = document.getElementById('dash-today-total');
  totalEl.innerHTML = `${lastSummary.todayTotal} <span style="font-size:16px;">ريال</span>`;
  totalEl.style.color = pct > 100 ? 'var(--danger)' : 'var(--primary)';

  const bar = document.getElementById('dash-progress');
  bar.style.width = `${Math.min(100, pct)}%`;
  bar.className = `progress-fill ${pct > 100 ? 'over' : pct >= 80 ? 'warn' : ''}`;

  const pctEl = document.getElementById('dash-percent');
  pctEl.textContent = `${pct}% من الحد اليومي`;
  pctEl.style.color = pct > 100 ? 'var(--danger)' : 'var(--text-muted)';

  const alertEl = document.getElementById('dash-alert');
  if (pct > 100) {
    alertEl.style.display = 'flex';
    alertEl.className = 'alert-banner danger';
    alertEl.textContent = `⚠️ تنبيه: تجاوزت الحد اليومي (${limit} ر.س)!`;
    if (checkNotify && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('ريالي - تنبيه صرف', { body: `تجاوزت الحد اليومي (${limit} ر.س)!` });
    }
  } else if (pct >= 80) {
    alertEl.style.display = 'flex';
    alertEl.className = 'alert-banner warning';
    alertEl.textContent = `🔔 اقتربت من الحد اليومي (${pct}% من ${limit} ر.س)`;
    if (checkNotify && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('ريالي - قرب انتهاء الحد', { body: `وصلت إلى ${pct}% من الحد اليومي.` });
    }
  } else {
    alertEl.style.display = 'none';
  }

  renderExpenseList('today-list', lastSummary.todayItems, 'لا توجد مصروفات اليوم بعد');

  const prevEl = document.getElementById('prev-days-list');
  if (!lastSummary.previousDays.length) {
    prevEl.innerHTML = '<div style="font-size:13px; color:var(--text-muted);">لا توجد أيام سابقة مسجلة</div>';
  } else {
    prevEl.innerHTML = lastSummary.previousDays
      .map(
        (d) => `
      <div class="history-item" onclick="openDayModal('${d.date}')">
        <div>
          <div style="font-weight:800; font-size:14px;">${d.date}</div>
          <div style="font-size:12px; color:var(--text-muted);">${d.items.length} عمليات</div>
        </div>
        <div style="font-weight:900; color:${d.total > limit ? 'var(--danger)' : 'var(--primary)'};">${d.total} ر.س</div>
      </div>`
      )
      .join('');
  }

  // Reports
  document.getElementById('rep-month').textContent = `${lastSummary.monthTotal} ر.س`;
  document.getElementById('rep-year').textContent = `${lastSummary.yearTotal} ر.س`;
  const catEntries = Object.entries(lastSummary.byCategoryMonth);
  const repCatEl = document.getElementById('rep-categories');
  if (!catEntries.length) {
    repCatEl.innerHTML = '<div style="font-size:13px; color:var(--text-muted);">لا توجد بيانات لهذا الشهر</div>';
  } else {
    repCatEl.innerHTML = catEntries
      .map(([name, val]) => {
        const share = lastSummary.monthTotal ? Math.round((val / lastSummary.monthTotal) * 100) : 0;
        return `
          <div style="margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; font-size:13px; font-weight:800;">
              <span>${name}</span><span>${val} ر.س (${share}%)</span>
            </div>
            <div class="progress-track" style="height:8px; margin:4px 0;"><div class="progress-fill" style="width:${share}%;"></div></div>
          </div>`;
      })
      .join('');
  }
}

function renderExpenseList(containerId, items, emptyText) {
  const el = document.getElementById(containerId);
  if (!items.length) {
    el.innerHTML = `<div style="font-size:13px; color:var(--text-muted);">${emptyText}</div>`;
    return;
  }
  el.innerHTML = items
    .map(
      (item) => `
    <div class="history-item" style="cursor:default;">
      <div>
        <div style="font-weight:800; font-size:14px;">${item.category_name} • ${item.payment_method}</div>
        <div style="font-size:12px; color:var(--text-muted);">
          ${item.created_at.slice(11, 16)} ${item.note ? '• ' + item.note : ''}
          ${item.receipt_url ? `<a href="${item.receipt_url}" target="_blank" style="color:var(--primary); margin-right:6px;">📄 الفاتورة</a>` : ''}
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        <span style="font-weight:900; color:var(--primary);">${item.amount} ر.س</span>
        <button onclick="editExpense(${item.id}, ${item.amount}, '${(item.note || '').replace(/'/g, "\\'")}')" style="background:none; border:none; cursor:pointer; font-size:14px;" title="تعديل">✏️</button>
        <button onclick="deleteExpense(${item.id})" style="background:none; border:none; cursor:pointer; font-size:14px;" title="حذف">🗑️</button>
      </div>
    </div>`
    )
    .join('');
}

function openDayModal(date) {
  const day = lastSummary.previousDays.find((d) => d.date === date);
  if (!day) return;
  document.getElementById('modal-title').textContent = `تفاصيل يوم ${date}`;
  renderExpenseList('modal-body', day.items, '');
  document.getElementById('day-modal').classList.add('open');
}

function closeModal() {
  document.getElementById('day-modal').classList.remove('open');
}

async function editExpense(id, currentAmount, currentNote) {
  const newAmount = prompt('تعديل المبلغ (ريال):', currentAmount);
  if (!newAmount || isNaN(newAmount) || Number(newAmount) <= 0) return;
  const newNote = prompt('تعديل الملاحظة (اختياري):', currentNote || '');
  if (newNote === null) return;
  await api(`/api/expenses/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ amount: Number(newAmount), note: newNote.trim() })
  });
  closeModal();
  showToast('تم تعديل العملية ✅');
  loadSummary();
}

async function deleteExpense(id) {
  if (!confirm('هل تريد حذف هذه العملية؟')) return;
  await api(`/api/expenses/${id}`, { method: 'DELETE' });
  closeModal();
  showToast('تم الحذف');
  loadSummary();
}

async function editDailyLimit() {
  const val = prompt('أدخل الحد اليومي الجديد (ريال):', currentUser.daily_limit);
  if (!val || isNaN(val) || Number(val) <= 0) return;
  const updated = await api('/api/me/settings', {
    method: 'PUT',
    body: JSON.stringify({ daily_limit: Number(val) })
  });
  currentUser.daily_limit = updated.daily_limit;
  loadSummary();
}

async function toggleDarkMode() {
  const updated = await api('/api/me/settings', {
    method: 'PUT',
    body: JSON.stringify({ dark_mode: !currentUser.dark_mode })
  });
  currentUser.dark_mode = updated.dark_mode;
  applyUserTheme(currentUser);
}

async function changeTheme(theme) {
  const updated = await api('/api/me/settings', {
    method: 'PUT',
    body: JSON.stringify({ theme })
  });
  currentUser.theme = updated.theme;
  applyUserTheme(currentUser);
  showToast('تم تغيير الثيم');
}

async function addCategory() {
  const input = document.getElementById('new-cat-name');
  const name = input.value.trim();
  if (!name) return;
  await api('/api/categories', { method: 'POST', body: JSON.stringify({ name, icon: '🏷️' }) });
  input.value = '';
  await loadCategories();
  showToast('تمت إضافة الفئة');
}

if (token) initApp().then(() => navigate('dashboard'));
