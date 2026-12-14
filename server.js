import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db, { DEFAULT_CATEGORIES } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'riyali-secret-key-2026';

const uploadsDir = process.env.VERCEL ? '/tmp/uploads' : path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadsDir),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `receipt-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

app.use(express.json());
app.use('/uploads', express.static(uploadsDir));
app.use(express.static(path.join(__dirname, 'public')));

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'غير مصرح' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'جلسة منتهية، أعد تسجيل الدخول' });
  }
}

// Auth
app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password || username.trim().length < 2 || password.length < 4) {
    return res.status(400).json({ error: 'اسم المستخدم (حرفين+) وكلمة المرور (4 أحرف+) مطلوبان' });
  }
  const cleanUser = username.trim();
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUser);
  if (exists) return res.status(409).json({ error: 'اسم المستخدم مسجل مسبقاً' });

  const hash = bcrypt.hashSync(password, 10);
  const result = db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(cleanUser, hash);
  const userId = Number(result.lastInsertRowid);

  const insertCat = db.prepare('INSERT INTO categories (user_id, name, icon, is_default) VALUES (?, ?, ?, 1)');
  for (const cat of DEFAULT_CATEGORIES) insertCat.run(userId, cat.name, cat.icon);

  const token = jwt.sign({ id: userId, username: cleanUser }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: { id: userId, username: cleanUser, daily_limit: 200, theme: 'default', dark_mode: 0 } });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'أدخل اسم المستخدم وكلمة المرور' });
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim());
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  }
  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      daily_limit: user.daily_limit,
      theme: user.theme,
      dark_mode: user.dark_mode
    }
  });
});

// User settings
app.get('/api/me', authMiddleware, (req, res) => {
  const user = db.prepare('SELECT id, username, daily_limit, theme, dark_mode FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
  res.json(user);
});

app.put('/api/me/settings', authMiddleware, (req, res) => {
  const { daily_limit, theme, dark_mode } = req.body;
  const current = db.prepare('SELECT daily_limit, theme, dark_mode FROM users WHERE id = ?').get(req.user.id);
  if (!current) return res.status(404).json({ error: 'المستخدم غير موجود' });

  const newLimit = daily_limit !== undefined ? Math.max(1, Number(daily_limit)) : current.daily_limit;
  const newTheme = theme !== undefined ? String(theme) : current.theme;
  const newDark = dark_mode !== undefined ? (dark_mode ? 1 : 0) : current.dark_mode;

  db.prepare('UPDATE users SET daily_limit = ?, theme = ?, dark_mode = ? WHERE id = ?')
    .run(newLimit, newTheme, newDark, req.user.id);
  res.json({ daily_limit: newLimit, theme: newTheme, dark_mode: newDark });
});

// Categories
app.get('/api/categories', authMiddleware, (req, res) => {
  const rows = db.prepare('SELECT * FROM categories WHERE user_id = ? ORDER BY is_default DESC, id ASC').all(req.user.id);
  res.json(rows);
});

app.post('/api/categories', authMiddleware, (req, res) => {
  const { name, icon } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: 'اسم الفئة مطلوب' });
  const result = db.prepare('INSERT INTO categories (user_id, name, icon, is_default) VALUES (?, ?, ?, 0)')
    .run(req.user.id, name.trim(), icon || '🏷️');
  res.json({ id: Number(result.lastInsertRowid), name: name.trim(), icon: icon || '🏷️', is_default: 0 });
});

app.delete('/api/categories/:id', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM categories WHERE id = ? AND user_id = ? AND is_default = 0').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

// Expenses & Summary
app.get('/api/expenses', authMiddleware, (req, res) => {
  const expenses = db.prepare('SELECT * FROM expenses WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(req.user.id);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const monthPrefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const yearPrefix = `${now.getFullYear()}`;
  const daysElapsed = Math.max(1, now.getDate());

  let todayTotal = 0;
  let monthTotal = 0;
  let yearTotal = 0;
  const byDay = {};
  const byCategoryMonth = {};

  for (const exp of expenses) {
    const day = exp.created_at.slice(0, 10);
    if (day === todayStr) todayTotal += exp.amount;
    if (day.startsWith(monthPrefix)) {
      monthTotal += exp.amount;
      byCategoryMonth[exp.category_name] = (byCategoryMonth[exp.category_name] || 0) + exp.amount;
    }
    if (day.startsWith(yearPrefix)) yearTotal += exp.amount;

    if (!byDay[day]) byDay[day] = { date: day, total: 0, items: [] };
    byDay[day].total += exp.amount;
    byDay[day].items.push(exp);
  }

  const dailyAverage = Math.round((monthTotal / daysElapsed) * 100) / 100;
  const previousDays = Object.values(byDay).filter((d) => d.date !== todayStr);

  res.json({
    todayStr,
    todayTotal,
    monthTotal,
    yearTotal,
    dailyAverage,
    todayItems: byDay[todayStr]?.items || [],
    previousDays,
    byCategoryMonth
  });
});

app.post('/api/expenses', authMiddleware, upload.single('receipt'), (req, res) => {
  const { amount, category_name, payment_method, note } = req.body;
  const numAmount = Number(amount);
  if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'أدخل مبلغاً صحيحاً' });
  if (!category_name || !payment_method) return res.status(400).json({ error: 'الفئة وطريقة الدفع مطلوبتان' });

  const receiptUrl = req.file ? `/uploads/${req.file.filename}` : '';
  const result = db.prepare(
    'INSERT INTO expenses (user_id, amount, category_name, payment_method, note, receipt_url) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(req.user.id, numAmount, category_name, payment_method, note || '', receiptUrl);

  const created = db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(result.lastInsertRowid));
  res.json(created);
});

app.put('/api/expenses/:id', authMiddleware, (req, res) => {
  const { amount, category_name, payment_method, note } = req.body;
  const existing = db.prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'العملية غير موجودة' });

  const numAmount = amount !== undefined ? Number(amount) : existing.amount;
  if (!numAmount || numAmount <= 0) return res.status(400).json({ error: 'مبلغ غير صحيح' });

  db.prepare('UPDATE expenses SET amount = ?, category_name = ?, payment_method = ?, note = ? WHERE id = ? AND user_id = ?')
    .run(numAmount, category_name || existing.category_name, payment_method || existing.payment_method, note ?? existing.note, req.params.id, req.user.id);

  res.json(db.prepare('SELECT * FROM expenses WHERE id = ?').get(req.params.id));
});

app.delete('/api/expenses/:id', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});




if (!process.env.VERCEL) {
  app.listen(PORT, () => console.log(`Riyali running on ${PORT}`));
}
module.exports = app;
