import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initDatabase, hashPassword, verifyPassword, UPLOADS_DIR } from './db.js';
import { createToken, optionalAuth, requireAuth, requireRole } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

initDatabase();

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configure Multer for PDF uploads
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const uniqueId = crypto.randomBytes(12).toString('hex');
    const safeExt = path.extname(file.originalname).toLowerCase() === '.pdf' ? '.pdf' : '.pdf';
    cb(null, `${Date.now()}-${uniqueId}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max
  fileFilter: (_req, file, cb) => {
    const isPdfMime = file.mimetype === 'application/pdf';
    const isPdfExt = path.extname(file.originalname).toLowerCase() === '.pdf';
    if (isPdfMime || isPdfExt) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'));
    }
  },
});

// ==================== AUTH ROUTES ====================

app.post('/api/auth/register', (req, res) => {
  const { name, email, password, stage } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  const parsedStage = stage ? Number(stage) : 1;
  if (!Number.isInteger(parsedStage) || parsedStage < 1 || parsedStage > 5) {
    return res.status(400).json({ error: 'Stage must be between 1 and 5' });
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    return res.status(409).json({ error: 'Email is already registered' });
  }

  const result = db
    .prepare('INSERT INTO users (name, email, password_hash, role, stage) VALUES (?, ?, ?, ?, ?)')
    .run(String(name).trim(), cleanEmail, hashPassword(String(password)), 'member', parsedStage);

  const user = db
    .prepare('SELECT id, name, email, role, stage, created_at FROM users WHERE id = ?')
    .get(result.lastInsertRowid);

  res.status(201).json({ token: createToken(user), user });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
  if (!userRow || !verifyPassword(String(password), userRow.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const user = {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role,
    stage: userRow.stage,
    created_at: userRow.created_at,
  };
  res.json({ token: createToken(user), user });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.put('/api/auth/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'Valid current and new password (min 6 chars) required' });
  }
  const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!userRow || !verifyPassword(String(currentPassword), userRow.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
    hashPassword(String(newPassword)),
    req.user.id
  );
  res.json({ message: 'Password updated successfully' });
});

// ==================== STATS ROUTE ====================

app.get('/api/stats', optionalAuth, (req, res) => {
  const totalLectures = db.prepare('SELECT COUNT(*) as c FROM lectures').get().c;
  const totalSubjects = db.prepare('SELECT COUNT(*) as c FROM subjects').get().c;
  const totals = db
    .prepare('SELECT COALESCE(SUM(views), 0) as views, COALESCE(SUM(downloads), 0) as downloads FROM lectures')
    .get();

  const stats = {
    totalLectures,
    totalSubjects,
    totalViews: totals.views,
    totalDownloads: totals.downloads,
  };

  if (req.user && (req.user.role === 'host' || req.user.role === 'admin')) {
    stats.totalUsers = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  }
  res.json(stats);
});

// ==================== SUBJECTS ROUTES ====================

app.get('/api/subjects', (req, res) => {
  const { stage, semester } = req.query;
  const conditions = [];
  const params = [];

  if (stage) {
    conditions.push('s.stage = ?');
    params.push(Number(stage));
  }
  if (semester) {
    conditions.push('s.semester = ?');
    params.push(Number(semester));
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const subjects = db
    .prepare(
      `SELECT s.*, COUNT(l.id) as lecture_count
       FROM subjects s
       LEFT JOIN lectures l ON l.subject_id = s.id
       ${where}
       GROUP BY s.id
       ORDER BY s.stage ASC, s.semester ASC, s.name_en ASC`
    )
    .all(...params);

  res.json(subjects);
});

app.post('/api/subjects', requireAuth, requireRole('host', 'admin'), (req, res) => {
  const { name_en, name_ku, code, stage, semester } = req.body || {};
  if (!name_en || !name_ku || !stage || !semester) {
    return res.status(400).json({ error: 'English name, Kurdish name, stage, and semester are required' });
  }
  const s = Number(stage);
  const sem = Number(semester);
  if (!Number.isInteger(s) || s < 1 || s > 5 || ![1, 2].includes(sem)) {
    return res.status(400).json({ error: 'Invalid stage (1-5) or semester (1-2)' });
  }

  const result = db
    .prepare('INSERT INTO subjects (name_en, name_ku, code, stage, semester) VALUES (?, ?, ?, ?, ?)')
    .run(String(name_en).trim(), String(name_ku).trim(), String(code || '').trim(), s, sem);

  const created = db.prepare('SELECT * FROM subjects WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(created);
});

app.delete('/api/subjects/:id', requireAuth, requireRole('host', 'admin'), (req, res) => {
  const subjectId = Number(req.params.id);
  // Remove associated PDF files from disk before cascade delete
  const lectures = db.prepare('SELECT file_name FROM lectures WHERE subject_id = ?').all(subjectId);
  for (const lec of lectures) {
    const filePath = path.join(UPLOADS_DIR, lec.file_name);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  const info = db.prepare('DELETE FROM subjects WHERE id = ?').run(subjectId);
  if (info.changes === 0) {
    return res.status(404).json({ error: 'Subject not found' });
  }
  res.json({ message: 'Subject deleted' });
});

// ==================== LECTURES ROUTES ====================

app.get('/api/lectures', optionalAuth, (req, res) => {
  const { stage, semester, subject_id, category, search, bookmarked } = req.query;
  const conditions = [];
  const params = [];

  if (stage) {
    conditions.push('l.stage = ?');
    params.push(Number(stage));
  }
  if (semester) {
    conditions.push('l.semester = ?');
    params.push(Number(semester));
  }
  if (subject_id) {
    conditions.push('l.subject_id = ?');
    params.push(Number(subject_id));
  }
  if (category) {
    conditions.push('l.category = ?');
    params.push(String(category));
  }
  if (search) {
    const term = `%${String(search).trim()}%`;
    conditions.push('(l.title LIKE ? OR l.description LIKE ? OR l.lecturer LIKE ? OR s.name_en LIKE ? OR s.name_ku LIKE ?)');
    params.push(term, term, term, term, term);
  }
  if (bookmarked === 'true') {
    if (!req.user) {
      return res.json([]);
    }
    conditions.push('b.user_id IS NOT NULL');
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const userId = req.user ? req.user.id : -1;

  const rows = db
    .prepare(
      `SELECT l.*,
              s.name_en as subject_name_en,
              s.name_ku as subject_name_ku,
              s.code as subject_code,
              u.name as uploader_name,
              CASE WHEN b.user_id IS NOT NULL THEN 1 ELSE 0 END as is_bookmarked
       FROM lectures l
       JOIN subjects s ON s.id = l.subject_id
       LEFT JOIN users u ON u.id = l.uploaded_by
       LEFT JOIN bookmarks b ON b.lecture_id = l.id AND b.user_id = ?
       ${where}
       ORDER BY l.created_at DESC, l.id DESC`
    )
    .all(userId, ...params);

  res.json(rows);
});

app.post(
  '/api/lectures',
  requireAuth,
  requireRole('host', 'admin'),
  upload.single('pdf'),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'PDF file is required' });
    }
    const { title, description, lecturer, stage, semester, subject_id, category } = req.body || {};
    if (!title || !stage || !semester || !subject_id) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Title, stage, semester, and subject are required' });
    }

    const s = Number(stage);
    const sem = Number(semester);
    const subId = Number(subject_id);
    const cat = ['lecture', 'lab', 'summary', 'exam'].includes(category) ? category : 'lecture';

    const subject = db.prepare('SELECT id FROM subjects WHERE id = ?').get(subId);
    if (!subject) {
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Selected subject not found' });
    }

    const result = db
      .prepare(
        `INSERT INTO lectures
         (title, description, lecturer, stage, semester, subject_id, category, file_name, original_name, file_size, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(title).trim(),
        String(description || '').trim(),
        String(lecturer || '').trim(),
        s,
        sem,
        subId,
        cat,
        req.file.filename,
        req.file.originalname,
        req.file.size,
        req.user.id
      );

    const created = db.prepare('SELECT * FROM lectures WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(created);
  }
);

app.put('/api/lectures/:id', requireAuth, requireRole('host', 'admin'), (req, res) => {
  const lectureId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM lectures WHERE id = ?').get(lectureId);
  if (!existing) {
    return res.status(404).json({ error: 'Lecture not found' });
  }

  const { title, description, lecturer, stage, semester, subject_id, category } = req.body || {};
  const nextTitle = title ? String(title).trim() : existing.title;
  const nextDesc = description !== undefined ? String(description).trim() : existing.description;
  const nextLecturer = lecturer !== undefined ? String(lecturer).trim() : existing.lecturer;
  const nextStage = stage ? Number(stage) : existing.stage;
  const nextSem = semester ? Number(semester) : existing.semester;
  const nextSub = subject_id ? Number(subject_id) : existing.subject_id;
  const nextCat = ['lecture', 'lab', 'summary', 'exam'].includes(category) ? category : existing.category;

  db.prepare(
    `UPDATE lectures
     SET title = ?, description = ?, lecturer = ?, stage = ?, semester = ?, subject_id = ?, category = ?
     WHERE id = ?`
  ).run(nextTitle, nextDesc, nextLecturer, nextStage, nextSem, nextSub, nextCat, lectureId);

  const updated = db.prepare('SELECT * FROM lectures WHERE id = ?').get(lectureId);
  res.json(updated);
});

app.delete('/api/lectures/:id', requireAuth, requireRole('host', 'admin'), (req, res) => {
  const lectureId = Number(req.params.id);
  const lecture = db.prepare('SELECT file_name FROM lectures WHERE id = ?').get(lectureId);
  if (!lecture) {
    return res.status(404).json({ error: 'Lecture not found' });
  }
  const filePath = path.join(UPLOADS_DIR, lecture.file_name);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  db.prepare('DELETE FROM lectures WHERE id = ?').run(lectureId);
  res.json({ message: 'Lecture deleted' });
});

app.get('/api/lectures/:id/file', (req, res) => {
  const lectureId = Number(req.params.id);
  const lecture = db.prepare('SELECT * FROM lectures WHERE id = ?').get(lectureId);
  if (!lecture) {
    return res.status(404).json({ error: 'Lecture not found' });
  }
  const filePath = path.join(UPLOADS_DIR, lecture.file_name);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'PDF file missing on server' });
  }

  const isDownload = req.query.download === '1';
  if (isDownload) {
    db.prepare('UPDATE lectures SET downloads = downloads + 1 WHERE id = ?').run(lectureId);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(lecture.original_name || 'lecture.pdf')}"`
    );
  } else {
    db.prepare('UPDATE lectures SET views = views + 1 WHERE id = ?').run(lectureId);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(lecture.original_name || 'lecture.pdf')}"`
    );
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.sendFile(filePath);
});

// ==================== QUIZZES ROUTES ====================

app.get('/api/quizzes', (req, res) => {
  const { stage, semester, subject_id } = req.query;
  const conditions = [];
  const params = [];

  if (stage) {
    conditions.push('q.stage = ?');
    params.push(Number(stage));
  }
  if (semester) {
    conditions.push('q.semester = ?');
    params.push(Number(semester));
  }
  if (subject_id) {
    conditions.push('q.subject_id = ?');
    params.push(Number(subject_id));
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT q.*,
              s.name_en as subject_name_en,
              s.name_ku as subject_name_ku,
              s.code as subject_code,
              COUNT(DISTINCT qq.id) as question_count,
              COUNT(DISTINCT qa.id) as attempt_count
       FROM quizzes q
       JOIN subjects s ON s.id = q.subject_id
       LEFT JOIN quiz_questions qq ON qq.quiz_id = q.id
       LEFT JOIN quiz_attempts qa ON qa.quiz_id = q.id
       ${where}
       GROUP BY q.id
       ORDER BY q.created_at DESC, q.id DESC`
    )
    .all(...params);

  res.json(rows);
});

app.get('/api/quizzes/:id', (req, res) => {
  const quizId = Number(req.params.id);
  const quiz = db
    .prepare(
      `SELECT q.*, s.name_en as subject_name_en, s.name_ku as subject_name_ku, s.code as subject_code
       FROM quizzes q
       JOIN subjects s ON s.id = q.subject_id
       WHERE q.id = ?`
    )
    .get(quizId);

  if (!quiz) {
    return res.status(404).json({ error: 'Quiz not found' });
  }

  const questions = db
    .prepare(
      'SELECT id, quiz_id, question_text, option_a, option_b, option_c, option_d FROM quiz_questions WHERE quiz_id = ? ORDER BY id ASC'
    )
    .all(quizId);

  res.json({ quiz, questions });
});

app.post('/api/quizzes/:id/submit', optionalAuth, (req, res) => {
  const quizId = Number(req.params.id);
  const quiz = db.prepare('SELECT id FROM quizzes WHERE id = ?').get(quizId);
  if (!quiz) {
    return res.status(404).json({ error: 'Quiz not found' });
  }

  const answers = (req.body && req.body.answers) || {};
  const questions = db
    .prepare('SELECT id, correct_option, explanation FROM quiz_questions WHERE quiz_id = ? ORDER BY id ASC')
    .all(quizId);

  let score = 0;
  const results = questions.map((q) => {
    const selected = String(answers[q.id] || '').toLowerCase();
    const isCorrect = selected === q.correct_option;
    if (isCorrect) score += 1;
    return {
      question_id: q.id,
      selected,
      correct_option: q.correct_option,
      is_correct: isCorrect,
      explanation: q.explanation,
    };
  });

  const total = questions.length;
  const percentage = total > 0 ? Math.round((score / total) * 100) : 0;

  db.prepare('INSERT INTO quiz_attempts (quiz_id, user_id, score, total) VALUES (?, ?, ?, ?)').run(
    quizId,
    req.user ? req.user.id : null,
    score,
    total
  );

  res.json({ score, total, percentage, results });
});

app.post('/api/quizzes', requireAuth, requireRole('host', 'admin'), (req, res) => {
  const { title, description, stage, semester, subject_id, questions } = req.body || {};
  if (!title || !stage || !semester || !subject_id || !Array.isArray(questions) || !questions.length) {
    return res.status(400).json({ error: 'Title, stage, semester, subject, and at least one question are required' });
  }

  const s = Number(stage);
  const sem = Number(semester);
  const subId = Number(subject_id);
  const subject = db.prepare('SELECT id FROM subjects WHERE id = ?').get(subId);
  if (!subject) {
    return res.status(404).json({ error: 'Selected subject not found' });
  }

  const result = db
    .prepare('INSERT INTO quizzes (title, description, stage, semester, subject_id, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(String(title).trim(), String(description || '').trim(), s, sem, subId, req.user.id);

  const quizId = result.lastInsertRowid;
  const insertQ = db.prepare(
    'INSERT INTO quiz_questions (quiz_id, question_text, option_a, option_b, option_c, option_d, correct_option, explanation) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );

  for (const q of questions) {
    if (!q.question_text || !q.option_a || !q.option_b || !q.option_c || !q.option_d) continue;
    const correct = ['a', 'b', 'c', 'd'].includes(String(q.correct_option).toLowerCase())
      ? String(q.correct_option).toLowerCase()
      : 'a';
    insertQ.run(
      quizId,
      String(q.question_text).trim(),
      String(q.option_a).trim(),
      String(q.option_b).trim(),
      String(q.option_c).trim(),
      String(q.option_d).trim(),
      correct,
      String(q.explanation || '').trim()
    );
  }

  res.status(201).json({ id: quizId, message: 'Quiz created' });
});

app.delete('/api/quizzes/:id', requireAuth, requireRole('host', 'admin'), (req, res) => {
  const quizId = Number(req.params.id);
  const info = db.prepare('DELETE FROM quizzes WHERE id = ?').run(quizId);
  if (info.changes === 0) {
    return res.status(404).json({ error: 'Quiz not found' });
  }
  res.json({ message: 'Quiz deleted' });
});

// ==================== BOOKMARKS ROUTE ====================

app.post('/api/lectures/:id/bookmark', requireAuth, (req, res) => {
  const lectureId = Number(req.params.id);
  const exists = db.prepare('SELECT 1 FROM lectures WHERE id = ?').get(lectureId);
  if (!exists) {
    return res.status(404).json({ error: 'Lecture not found' });
  }
  const existingBookmark = db
    .prepare('SELECT 1 FROM bookmarks WHERE user_id = ? AND lecture_id = ?')
    .get(req.user.id, lectureId);

  if (existingBookmark) {
    db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND lecture_id = ?').run(req.user.id, lectureId);
    return res.json({ bookmarked: false });
  }
  db.prepare('INSERT INTO bookmarks (user_id, lecture_id) VALUES (?, ?)').run(req.user.id, lectureId);
  res.json({ bookmarked: true });
});

// ==================== HOST-ONLY USER & ROLE MANAGEMENT ====================

app.get('/api/users', requireAuth, requireRole('host'), (_req, res) => {
  const users = db
    .prepare('SELECT id, name, email, role, stage, created_at FROM users ORDER BY id ASC')
    .all();
  res.json(users);
});

app.patch('/api/users/:id/role', requireAuth, requireRole('host'), (req, res) => {
  const targetId = Number(req.params.id);
  const { role } = req.body || {};
  if (!['admin', 'member'].includes(role)) {
    return res.status(400).json({ error: 'Role can only be set to admin or member' });
  }
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'Host cannot change their own role' });
  }
  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetId);
  if (!target) {
    return res.status(404).json({ error: 'User not found' });
  }
  if (target.role === 'host') {
    return res.status(403).json({ error: 'Cannot modify another Host account' });
  }

  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, targetId);
  const updated = db
    .prepare('SELECT id, name, email, role, stage, created_at FROM users WHERE id = ?')
    .get(targetId);
  res.json(updated);
});

app.delete('/api/users/:id', requireAuth, requireRole('host'), (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'Cannot delete your own account' });
  }
  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetId);
  if (!target) {
    return res.status(404).json({ error: 'User not found' });
  }
  if (target.role === 'host') {
    return res.status(403).json({ error: 'Cannot delete a Host account' });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  res.json({ message: 'User deleted' });
});

// Multer & global error handler
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.message });
  }
  if (err) {
    return res.status(400).json({ error: err.message || 'Bad request' });
  }
});

// SPA fallback
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`MKHpharma Portal running at http://localhost:${PORT}`);
});
