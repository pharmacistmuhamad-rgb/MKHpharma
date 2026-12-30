import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  USE_SUPABASE,
  UPLOADS_DIR,
  hashPassword,
  verifyPassword,
  getUserByEmail,
  createUser,
  updateUserPassword,
  listUsers,
  getUserById,
  updateUserRole,
  deleteUser,
  getStats,
  listSubjects,
  getSubjectById,
  createSubject,
  deleteSubject,
  listLectures,
  getLectureById,
  createLecture,
  updateLecture,
  deleteLecture,
  incrementLectureCounter,
  createSignedPdfUploadUrl,
  uploadPdfBufferToSupabase,
  getSupabasePublicPdfUrl,
  toggleBookmark,
  listQuizzes,
  getQuizDetail,
  submitQuizAttempt,
  createQuiz,
  deleteQuiz,
} from './store.js';
import { createToken, optionalAuth, requireAuth, requireRole } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

const app = express();

// Restore original /api/... path when invoked via Vercel rewrite (?__path=...)
app.use((req, _res, next) => {
  try {
    const urlObj = new URL(req.url, 'http://localhost');
    const rewrittenPath = urlObj.searchParams.get('__path');
    if (rewrittenPath !== null) {
      urlObj.searchParams.delete('__path');
      const qs = urlObj.searchParams.toString();
      req.url = `/api/${rewrittenPath.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`;
    }
  } catch {
    // keep original req.url
  }
  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configure Multer (memory for Supabase/Vercel, disk for local)
const storage = USE_SUPABASE
  ? multer.memoryStorage()
  : multer.diskStorage({
      destination: (_req, _file, cb) => {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
        cb(null, UPLOADS_DIR);
      },
      filename: (_req, _file, cb) => {
        const uniqueId = crypto.randomBytes(12).toString('hex');
        cb(null, `${Date.now()}-${uniqueId}.pdf`);
      },
    });

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdfMime = file.mimetype === 'application/pdf';
    const isPdfExt = path.extname(file.originalname).toLowerCase() === '.pdf';
    if (isPdfMime || isPdfExt) cb(null, true);
    else cb(new Error('Only PDF files are allowed'));
  },
});

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ==================== AUTH ROUTES ====================

app.post(
  '/api/auth/register',
  asyncHandler(async (req, res) => {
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

    const existing = await getUserByEmail(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'Email is already registered' });
    }

    const user = await createUser({
      name: String(name).trim(),
      email: cleanEmail,
      passwordHash: hashPassword(String(password)),
      role: 'member',
      stage: parsedStage,
    });
    res.status(201).json({ token: createToken(user), user });
  })
);

app.post(
  '/api/auth/login',
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const userRow = await getUserByEmail(cleanEmail);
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
  })
);

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.put(
  '/api/auth/password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'Valid current and new password (min 6 chars) required' });
    }
    const userRow = await getUserByEmail(req.user.email);
    if (!userRow || !verifyPassword(String(currentPassword), userRow.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }
    await updateUserPassword(req.user.id, hashPassword(String(newPassword)));
    res.json({ message: 'Password updated successfully' });
  })
);

// ==================== STATS ROUTE ====================

app.get(
  '/api/stats',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const includeUsers = Boolean(req.user && (req.user.role === 'host' || req.user.role === 'admin'));
    const stats = await getStats(includeUsers);
    res.json(stats);
  })
);

// ==================== SUBJECTS ROUTES ====================

app.get(
  '/api/subjects',
  asyncHandler(async (req, res) => {
    const { stage, semester } = req.query;
    const subjects = await listSubjects({ stage, semester });
    res.json(subjects);
  })
);

app.post(
  '/api/subjects',
  requireAuth,
  requireRole('host', 'admin'),
  asyncHandler(async (req, res) => {
    const { name_en, name_ku, code, stage, semester } = req.body || {};
    if (!name_en || !stage || !semester) {
      return res.status(400).json({ error: 'Subject name, stage, and semester are required' });
    }
    const s = Number(stage);
    const sem = Number(semester);
    if (!Number.isInteger(s) || s < 1 || s > 5 || ![1, 2].includes(sem)) {
      return res.status(400).json({ error: 'Invalid stage (1-5) or semester (1-2)' });
    }

    const cleanName = String(name_en).trim();
    const cleanKu = name_ku && String(name_ku).trim() ? String(name_ku).trim() : cleanName;
    const created = await createSubject({
      name_en: cleanName,
      name_ku: cleanKu,
      code: String(code || '').trim(),
      stage: s,
      semester: sem,
    });
    res.status(201).json(created);
  })
);

app.delete(
  '/api/subjects/:id',
  requireAuth,
  requireRole('host', 'admin'),
  asyncHandler(async (req, res) => {
    const ok = await deleteSubject(req.params.id);
    if (!ok) {
      return res.status(404).json({ error: 'Subject not found' });
    }
    res.json({ message: 'Subject deleted' });
  })
);

// ==================== LECTURES ROUTES ====================

app.get(
  '/api/lectures',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { stage, semester, subject_id, category, search, bookmarked } = req.query;
    const rows = await listLectures({
      stage,
      semester,
      subject_id,
      category,
      search,
      bookmarked,
      userId: req.user ? req.user.id : null,
    });
    res.json(rows);
  })
);

app.post(
  '/api/lectures/upload-url',
  requireAuth,
  requireRole('host', 'admin'),
  asyncHandler(async (req, res) => {
    if (!USE_SUPABASE) {
      return res.json({ mode: 'local' });
    }
    const { originalName } = req.body || {};
    const signed = await createSignedPdfUploadUrl(originalName || 'lecture.pdf');
    res.json({ mode: 'supabase', ...signed });
  })
);

app.post(
  '/api/lectures',
  requireAuth,
  requireRole('host', 'admin'),
  upload.single('pdf'),
  asyncHandler(async (req, res) => {
    const { title, description, lecturer, stage, semester, subject_id, category, file_name, original_name, file_size, file_url } =
      req.body || {};

    if (!title || !stage || !semester || !subject_id) {
      if (req.file && req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Title, stage, semester, and subject are required' });
    }

    const s = Number(stage);
    const sem = Number(semester);
    const subId = Number(subject_id);
    const cat = ['lecture', 'lab', 'summary', 'exam'].includes(category) ? category : 'lecture';

    const subject = await getSubjectById(subId);
    if (!subject) {
      if (req.file && req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Selected subject not found' });
    }

    let finalFileName = file_name;
    let finalOriginalName = original_name;
    let finalFileSize = Number(file_size || 0);
    let finalFileUrl = file_url || '';

    if (req.file) {
      finalOriginalName = req.file.originalname;
      finalFileSize = req.file.size;
      if (USE_SUPABASE) {
        const uniqueId = crypto.randomBytes(12).toString('hex');
        finalFileName = `${Date.now()}-${uniqueId}.pdf`;
        finalFileUrl = await uploadPdfBufferToSupabase(finalFileName, req.file.buffer);
      } else {
        finalFileName = req.file.filename;
      }
    } else if (!finalFileName) {
      return res.status(400).json({ error: 'PDF file is required' });
    }

    const created = await createLecture({
      title: String(title).trim(),
      description: String(description || '').trim(),
      lecturer: String(lecturer || '').trim(),
      stage: s,
      semester: sem,
      subject_id: subId,
      category: cat,
      file_name: finalFileName,
      original_name: finalOriginalName || 'lecture.pdf',
      file_size: finalFileSize,
      ...(USE_SUPABASE ? { file_url: finalFileUrl } : {}),
      uploaded_by: req.user.id,
    });
    res.status(201).json(created);
  })
);

app.put(
  '/api/lectures/:id',
  requireAuth,
  requireRole('host', 'admin'),
  asyncHandler(async (req, res) => {
    const existing = await getLectureById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Lecture not found' });
    }

    const { title, description, lecturer, stage, semester, subject_id, category } = req.body || {};
    const updated = await updateLecture(req.params.id, {
      title: title ? String(title).trim() : existing.title,
      description: description !== undefined ? String(description).trim() : existing.description,
      lecturer: lecturer !== undefined ? String(lecturer).trim() : existing.lecturer,
      stage: stage ? Number(stage) : existing.stage,
      semester: semester ? Number(semester) : existing.semester,
      subject_id: subject_id ? Number(subject_id) : existing.subject_id,
      category: ['lecture', 'lab', 'summary', 'exam'].includes(category) ? category : existing.category,
    });
    res.json(updated);
  })
);

app.delete(
  '/api/lectures/:id',
  requireAuth,
  requireRole('host', 'admin'),
  asyncHandler(async (req, res) => {
    const ok = await deleteLecture(req.params.id);
    if (!ok) {
      return res.status(404).json({ error: 'Lecture not found' });
    }
    res.json({ message: 'Lecture deleted' });
  })
);

app.get(
  '/api/lectures/:id/file',
  asyncHandler(async (req, res) => {
    const lecture = await getLectureById(req.params.id);
    if (!lecture) {
      return res.status(404).json({ error: 'Lecture not found' });
    }

    const isDownload = req.query.download === '1';
    await incrementLectureCounter(lecture.id, isDownload ? 'downloads' : 'views');

    if (USE_SUPABASE) {
      const publicUrl = lecture.file_url || (await getSupabasePublicPdfUrl(lecture.file_name));
      const targetUrl = isDownload
        ? `${publicUrl}?download=${encodeURIComponent(lecture.original_name || 'lecture.pdf')}`
        : publicUrl;
      return res.redirect(302, targetUrl);
    }

    const filePath = path.join(UPLOADS_DIR, lecture.file_name);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'PDF file missing on server' });
    }
    if (isDownload) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(lecture.original_name || 'lecture.pdf')}"`
      );
    } else {
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${encodeURIComponent(lecture.original_name || 'lecture.pdf')}"`
      );
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.sendFile(filePath);
  })
);

// ==================== QUIZZES ROUTES ====================

app.get(
  '/api/quizzes',
  asyncHandler(async (req, res) => {
    const { stage, semester, subject_id } = req.query;
    const rows = await listQuizzes({ stage, semester, subject_id });
    res.json(rows);
  })
);

app.get(
  '/api/quizzes/:id',
  asyncHandler(async (req, res) => {
    const detail = await getQuizDetail(req.params.id);
    if (!detail) {
      return res.status(404).json({ error: 'Quiz not found' });
    }
    res.json(detail);
  })
);

app.post(
  '/api/quizzes/:id/submit',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const answers = (req.body && req.body.answers) || {};
    const result = await submitQuizAttempt(req.params.id, req.user ? req.user.id : null, answers);
    if (!result) {
      return res.status(404).json({ error: 'Quiz not found' });
    }
    res.json(result);
  })
);

app.post(
  '/api/quizzes',
  requireAuth,
  requireRole('host', 'admin'),
  asyncHandler(async (req, res) => {
    const { title, description, stage, semester, subject_id, questions } = req.body || {};
    if (!title || !stage || !semester || !subject_id || !Array.isArray(questions) || !questions.length) {
      return res.status(400).json({ error: 'Title, stage, semester, subject, and at least one question are required' });
    }
    const subject = await getSubjectById(subject_id);
    if (!subject) {
      return res.status(404).json({ error: 'Selected subject not found' });
    }

    const quizId = await createQuiz({
      title: String(title).trim(),
      description: String(description || '').trim(),
      stage: Number(stage),
      semester: Number(semester),
      subject_id: Number(subject_id),
      created_by: req.user.id,
      questions,
    });
    res.status(201).json({ id: quizId, message: 'Quiz created' });
  })
);

app.delete(
  '/api/quizzes/:id',
  requireAuth,
  requireRole('host', 'admin'),
  asyncHandler(async (req, res) => {
    const ok = await deleteQuiz(req.params.id);
    if (!ok) {
      return res.status(404).json({ error: 'Quiz not found' });
    }
    res.json({ message: 'Quiz deleted' });
  })
);

// ==================== BOOKMARKS ROUTE ====================

app.post(
  '/api/lectures/:id/bookmark',
  requireAuth,
  asyncHandler(async (req, res) => {
    const lecture = await getLectureById(req.params.id);
    if (!lecture) {
      return res.status(404).json({ error: 'Lecture not found' });
    }
    const bookmarked = await toggleBookmark(req.user.id, lecture.id);
    res.json({ bookmarked });
  })
);

// ==================== HOST-ONLY USER & ROLE MANAGEMENT ====================

app.get(
  '/api/users',
  requireAuth,
  requireRole('host'),
  asyncHandler(async (_req, res) => {
    const users = await listUsers();
    res.json(users);
  })
);

app.patch(
  '/api/users/:id/role',
  requireAuth,
  requireRole('host'),
  asyncHandler(async (req, res) => {
    const targetId = Number(req.params.id);
    const { role } = req.body || {};
    if (!['admin', 'member'].includes(role)) {
      return res.status(400).json({ error: 'Role can only be set to admin or member' });
    }
    if (targetId === Number(req.user.id)) {
      return res.status(400).json({ error: 'Host cannot change their own role' });
    }
    const target = await getUserById(targetId);
    if (!target) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (target.role === 'host') {
      return res.status(403).json({ error: 'Cannot modify another Host account' });
    }

    const updated = await updateUserRole(targetId, role);
    res.json(updated);
  })
);

app.delete(
  '/api/users/:id',
  requireAuth,
  requireRole('host'),
  asyncHandler(async (req, res) => {
    const targetId = Number(req.params.id);
    if (targetId === Number(req.user.id)) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    const target = await getUserById(targetId);
    if (!target) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (target.role === 'host') {
      return res.status(403).json({ error: 'Cannot delete a Host account' });
    }
    await deleteUser(targetId);
    res.json({ message: 'User deleted' });
  })
);

// Error handler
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

if (process.env.VERCEL !== '1') {
  app.listen(PORT, () => {
    console.log(`MKHpharma Portal running at http://localhost:${PORT}`);
  });
}

export default app;
