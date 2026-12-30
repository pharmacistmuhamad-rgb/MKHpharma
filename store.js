import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, 'data');
export const UPLOADS_DIR = path.join(__dirname, 'uploads');

export const USE_SUPABASE = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  const [salt, key] = String(storedHash || '').split(':');
  if (!salt || !key) return false;
  const keyBuf = Buffer.from(key, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

const DEFAULT_SUBJECTS = [
  ['Pharmaceutical Organic Chemistry I', 'کیمیای ئەندامی دەرمانسازی ١', 'PH101', 1, 1],
  ['Human Anatomy & Histology', 'توێکاری مرۆڤ و شانەزانی', 'PH102', 1, 1],
  ['Medical Biology & Genetics', 'زیندەزانی پزیشکی و بۆماوەزانی', 'PH103', 1, 1],
  ['Pharmaceutical Calculations', 'ژمێریاری دەرمانسازی', 'PH104', 1, 2],
  ['Analytical Chemistry', 'کیمیای شیکاری', 'PH105', 1, 2],
  ['Physical Pharmacy I', 'دەرمانسازی فیزیایی ١', 'PH201', 2, 1],
  ['Human Physiology', 'فسیۆلۆجی مرۆڤ', 'PH202', 2, 1],
  ['Biochemistry I', 'کیمیای زیندەیی ١', 'PH203', 2, 2],
  ['Microbiology & Immunology', 'مایکرۆبایۆلۆجی و بەرگریزانی', 'PH204', 2, 2],
  ['Pharmaceutical Organic Chemistry', 'کیمیای ئەندامی دەرمانسازی', 'PH205', 2, 1],
  ['Pharmacology I', 'دەرمانزانی (فارماکۆلۆجی) ١', 'PH301', 3, 1],
  ['Pharmaceutics (Dosage Forms)', 'دەرمانسازی (شێوەکانی دەرمان)', 'PH302', 3, 1],
  ['Pharmacognosy I', 'دەرمانزانی سروشتی (فارماکۆگنۆزی) ١', 'PH303', 3, 2],
  ['Pathophysiology', 'پاتۆفسیۆلۆجی', 'PH304', 3, 2],
  ['Pharmacology II', 'دەرمانزانی (فارماکۆلۆجی) ٢', 'PH401', 4, 1],
  ['Medicinal Chemistry I', 'کیمیای دەرمان ٢ (مێدیسیناڵ)', 'PH402', 4, 1],
  ['Biopharmaceutics & Pharmacokinetics', 'بایۆفارماسیوتیکس و جوڵەی دەرمان', 'PH403', 4, 2],
  ['Clinical Pharmacy I', 'دەرمانسازی کلینیکی ١', 'PH404', 4, 2],
  ['Clinical Pharmacy & Therapeutics', 'دەرمانسازی کلینیکی و چارەسەر', 'PH501', 5, 1],
  ['Toxicology', 'ژەهرزانی (تۆکسیکۆلۆجی)', 'PH502', 5, 1],
  ['Hospital & Community Pharmacy', 'دەرمانخانەی نەخۆشخانە و کۆمەڵگا', 'PH503', 5, 2],
  ['Pharmaceutical Technology', 'تەکنەلۆجیای دەرمانسازی', 'PH504', 5, 2],
];

let supabase = null;
let sqliteDb = null;
let initialized = false;

async function getSupabase() {
  if (!supabase) {
    supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabase;
}

async function getSqlite() {
  if (!sqliteDb) {
    const { db, initDatabase } = await import('./db.js');
    initDatabase();
    sqliteDb = db;
  }
  return sqliteDb;
}

export async function ensureInitialized() {
  if (initialized) return;
  if (!USE_SUPABASE) {
    if (process.env.VERCEL === '1') {
      throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY environment variables in Vercel');
    }
    await getSqlite();
    initialized = true;
    return;
  }

  const sb = await getSupabase();
  // Seed default users if users table is empty
  const { count: userCount, error: uErr } = await sb
    .from('users')
    .select('id', { count: 'exact', head: true });
  if (!uErr && userCount === 0) {
    await sb.from('users').insert([
      {
        name: 'Muhamad (Host)',
        email: 'host@pharmacy.edu',
        password_hash: hashPassword('Host@1234'),
        role: 'host',
        stage: null,
      },
      {
        name: 'Admin Assistant',
        email: 'admin@pharmacy.edu',
        password_hash: hashPassword('Admin@1234'),
        role: 'admin',
        stage: null,
      },
      {
        name: 'Sara Ahmed (Student)',
        email: 'student@pharmacy.edu',
        password_hash: hashPassword('Student@1234'),
        role: 'member',
        stage: 3,
      },
    ]);
  }

  // Seed subjects if empty
  const { count: subCount, error: sErr } = await sb
    .from('subjects')
    .select('id', { count: 'exact', head: true });
  if (!sErr && subCount === 0) {
    await sb.from('subjects').insert(
      DEFAULT_SUBJECTS.map(([name_en, name_ku, code, stage, semester]) => ({
        name_en,
        name_ku,
        code,
        stage,
        semester,
      }))
    );
  }

  initialized = true;
}

// ==================== USERS ====================

export async function getUserById(id) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    return db
      .prepare('SELECT id, name, email, role, stage, created_at FROM users WHERE id = ?')
      .get(id) || null;
  }
  const sb = await getSupabase();
  const { data } = await sb
    .from('users')
    .select('id, name, email, role, stage, created_at')
    .eq('id', id)
    .maybeSingle();
  return data || null;
}

export async function getUserByEmail(email) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    return db.prepare('SELECT * FROM users WHERE email = ?').get(email) || null;
  }
  const sb = await getSupabase();
  const { data } = await sb.from('users').select('*').eq('email', email).maybeSingle();
  return data || null;
}

export async function createUser({ name, email, passwordHash, role = 'member', stage = 1 }) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const res = db
      .prepare('INSERT INTO users (name, email, password_hash, role, stage) VALUES (?, ?, ?, ?, ?)')
      .run(name, email, passwordHash, role, stage);
    return getUserById(res.lastInsertRowid);
  }
  const sb = await getSupabase();
  const { data, error } = await sb
    .from('users')
    .insert({ name, email, password_hash: passwordHash, role, stage })
    .select('id, name, email, role, stage, created_at')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateUserPassword(id, passwordHash) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, id);
    return;
  }
  const sb = await getSupabase();
  const { error } = await sb.from('users').update({ password_hash: passwordHash }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function listUsers() {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    return db.prepare('SELECT id, name, email, role, stage, created_at FROM users ORDER BY id ASC').all();
  }
  const sb = await getSupabase();
  const { data, error } = await sb
    .from('users')
    .select('id, name, email, role, stage, created_at')
    .order('id', { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
}

export async function updateUserRole(id, role) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    return getUserById(id);
  }
  const sb = await getSupabase();
  const { data, error } = await sb
    .from('users')
    .update({ role })
    .eq('id', id)
    .select('id, name, email, role, stage, created_at')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteUser(id) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return;
  }
  const sb = await getSupabase();
  const { error } = await sb.from('users').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

// ==================== STATS ====================

export async function getStats(includeUsers = false) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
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
    if (includeUsers) stats.totalUsers = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
    return stats;
  }

  const sb = await getSupabase();
  const [{ count: totalLectures }, { count: totalSubjects }, { data: lecRows }] = await Promise.all([
    sb.from('lectures').select('id', { count: 'exact', head: true }),
    sb.from('subjects').select('id', { count: 'exact', head: true }),
    sb.from('lectures').select('views, downloads'),
  ]);
  const totalViews = (lecRows || []).reduce((s, r) => s + (r.views || 0), 0);
  const totalDownloads = (lecRows || []).reduce((s, r) => s + (r.downloads || 0), 0);
  const stats = {
    totalLectures: totalLectures || 0,
    totalSubjects: totalSubjects || 0,
    totalViews,
    totalDownloads,
  };
  if (includeUsers) {
    const { count: totalUsers } = await sb.from('users').select('id', { count: 'exact', head: true });
    stats.totalUsers = totalUsers || 0;
  }
  return stats;
}

// ==================== SUBJECTS ====================

export async function listSubjects({ stage, semester } = {}) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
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
    return db
      .prepare(
        `SELECT s.*, COUNT(l.id) as lecture_count
         FROM subjects s
         LEFT JOIN lectures l ON l.subject_id = s.id
         ${where}
         GROUP BY s.id
         ORDER BY s.stage ASC, s.semester ASC, s.name_en ASC`
      )
      .all(...params);
  }

  const sb = await getSupabase();
  let query = sb.from('subjects').select('*').order('stage', { ascending: true }).order('semester', { ascending: true }).order('name_en', { ascending: true });
  if (stage) query = query.eq('stage', Number(stage));
  if (semester) query = query.eq('semester', Number(semester));
  const [{ data: subs, error }, { data: lecs }] = await Promise.all([
    query,
    sb.from('lectures').select('subject_id'),
  ]);
  if (error) throw new Error(error.message);
  const counts = {};
  for (const l of lecs || []) {
    counts[l.subject_id] = (counts[l.subject_id] || 0) + 1;
  }
  return (subs || []).map((s) => ({ ...s, lecture_count: counts[s.id] || 0 }));
}

export async function getSubjectById(id) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    return db.prepare('SELECT * FROM subjects WHERE id = ?').get(Number(id)) || null;
  }
  const sb = await getSupabase();
  const { data } = await sb.from('subjects').select('*').eq('id', Number(id)).maybeSingle();
  return data || null;
}

export async function createSubject({ name_en, name_ku, code, stage, semester }) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const res = db
      .prepare('INSERT INTO subjects (name_en, name_ku, code, stage, semester) VALUES (?, ?, ?, ?, ?)')
      .run(name_en, name_ku, code, stage, semester);
    return db.prepare('SELECT * FROM subjects WHERE id = ?').get(res.lastInsertRowid);
  }
  const sb = await getSupabase();
  const { data, error } = await sb
    .from('subjects')
    .insert({ name_en, name_ku, code, stage, semester })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteSubject(id) {
  await ensureInitialized();
  const subjectId = Number(id);
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const lectures = db.prepare('SELECT file_name FROM lectures WHERE subject_id = ?').all(subjectId);
    for (const lec of lectures) {
      const filePath = path.join(UPLOADS_DIR, lec.file_name);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    const info = db.prepare('DELETE FROM subjects WHERE id = ?').run(subjectId);
    return info.changes > 0;
  }

  const sb = await getSupabase();
  const { data: lectures } = await sb.from('lectures').select('file_name').eq('subject_id', subjectId);
  if (lectures && lectures.length) {
    await sb.storage.from('pdfs').remove(lectures.map((l) => l.file_name));
  }
  const { data, error } = await sb.from('subjects').delete().eq('id', subjectId).select('id');
  if (error) throw new Error(error.message);
  return (data || []).length > 0;
}

// ==================== LECTURES & STORAGE ====================

export async function createSignedPdfUploadUrl(originalName) {
  if (!USE_SUPABASE) return null;
  const sb = await getSupabase();
  const uniqueId = crypto.randomBytes(12).toString('hex');
  const fileName = `${Date.now()}-${uniqueId}.pdf`;
  const { data, error } = await sb.storage.from('pdfs').createSignedUploadUrl(fileName);
  if (error) throw new Error(error.message);
  const { data: pub } = sb.storage.from('pdfs').getPublicUrl(fileName);
  return {
    fileName,
    originalName,
    signedUrl: data.signedUrl,
    token: data.token,
    publicUrl: pub.publicUrl,
  };
}

export async function uploadPdfBufferToSupabase(fileName, buffer) {
  const sb = await getSupabase();
  const { error } = await sb.storage.from('pdfs').upload(fileName, buffer, {
    contentType: 'application/pdf',
    upsert: true,
  });
  if (error) throw new Error(error.message);
  const { data } = sb.storage.from('pdfs').getPublicUrl(fileName);
  return data.publicUrl;
}

export async function listLectures({ stage, semester, subject_id, category, search, bookmarked, userId }) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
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
      if (!userId) return [];
      conditions.push('b.user_id IS NOT NULL');
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return db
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
      .all(userId || -1, ...params);
  }

  const sb = await getSupabase();
  let query = sb
    .from('lectures')
    .select('*, subjects(name_en, name_ku, code), uploader:users!uploaded_by(name)')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });

  if (stage) query = query.eq('stage', Number(stage));
  if (semester) query = query.eq('semester', Number(semester));
  if (subject_id) query = query.eq('subject_id', Number(subject_id));
  if (category) query = query.eq('category', String(category));

  const [{ data: rows, error }, bmRes] = await Promise.all([
    query,
    userId ? sb.from('bookmarks').select('lecture_id').eq('user_id', userId) : Promise.resolve({ data: [] }),
  ]);
  if (error) throw new Error(error.message);

  const bmSet = new Set((bmRes.data || []).map((b) => b.lecture_id));
  let mapped = (rows || []).map((r) => ({
    ...r,
    subject_name_en: r.subjects?.name_en || '',
    subject_name_ku: r.subjects?.name_ku || '',
    subject_code: r.subjects?.code || '',
    uploader_name: r.uploader?.name || '',
    is_bookmarked: bmSet.has(r.id) ? 1 : 0,
    subjects: undefined,
    uploader: undefined,
  }));

  if (bookmarked === 'true') {
    if (!userId) return [];
    mapped = mapped.filter((r) => r.is_bookmarked === 1);
  }
  if (search) {
    const q = String(search).trim().toLowerCase();
    mapped = mapped.filter((r) =>
      [r.title, r.description, r.lecturer, r.subject_name_en, r.subject_name_ku].some((v) =>
        String(v || '').toLowerCase().includes(q)
      )
    );
  }
  return mapped;
}

export async function getLectureById(id) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    return db.prepare('SELECT * FROM lectures WHERE id = ?').get(Number(id)) || null;
  }
  const sb = await getSupabase();
  const { data } = await sb.from('lectures').select('*').eq('id', Number(id)).maybeSingle();
  return data || null;
}

export async function createLecture(payload) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const res = db
      .prepare(
        `INSERT INTO lectures
         (title, description, lecturer, stage, semester, subject_id, category, file_name, original_name, file_size, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        payload.title,
        payload.description,
        payload.lecturer,
        payload.stage,
        payload.semester,
        payload.subject_id,
        payload.category,
        payload.file_name,
        payload.original_name,
        payload.file_size,
        payload.uploaded_by
      );
    return getLectureById(res.lastInsertRowid);
  }
  const sb = await getSupabase();
  const { data, error } = await sb.from('lectures').insert(payload).select('*').single();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateLecture(id, updates) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    db.prepare(
      `UPDATE lectures
       SET title = ?, description = ?, lecturer = ?, stage = ?, semester = ?, subject_id = ?, category = ?
       WHERE id = ?`
    ).run(
      updates.title,
      updates.description,
      updates.lecturer,
      updates.stage,
      updates.semester,
      updates.subject_id,
      updates.category,
      Number(id)
    );
    return getLectureById(id);
  }
  const sb = await getSupabase();
  const { data, error } = await sb.from('lectures').update(updates).eq('id', Number(id)).select('*').single();
  if (error) throw new Error(error.message);
  return data;
}

export async function deleteLecture(id) {
  await ensureInitialized();
  const lecture = await getLectureById(id);
  if (!lecture) return false;

  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const filePath = path.join(UPLOADS_DIR, lecture.file_name);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    db.prepare('DELETE FROM lectures WHERE id = ?').run(Number(id));
    return true;
  }

  const sb = await getSupabase();
  await sb.storage.from('pdfs').remove([lecture.file_name]);
  await sb.from('lectures').delete().eq('id', Number(id));
  return true;
}

export async function incrementLectureCounter(id, field) {
  await ensureInitialized();
  const col = field === 'downloads' ? 'downloads' : 'views';
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    db.prepare(`UPDATE lectures SET ${col} = ${col} + 1 WHERE id = ?`).run(Number(id));
    return;
  }
  const sb = await getSupabase();
  const lec = await getLectureById(id);
  if (lec) {
    await sb.from('lectures').update({ [col]: (lec[col] || 0) + 1 }).eq('id', Number(id));
  }
}

export async function getSupabasePublicPdfUrl(fileName) {
  const sb = await getSupabase();
  const { data } = sb.storage.from('pdfs').getPublicUrl(fileName);
  return data.publicUrl;
}

// ==================== BOOKMARKS ====================

export async function toggleBookmark(userId, lectureId) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const exists = db.prepare('SELECT 1 FROM bookmarks WHERE user_id = ? AND lecture_id = ?').get(userId, lectureId);
    if (exists) {
      db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND lecture_id = ?').run(userId, lectureId);
      return false;
    }
    db.prepare('INSERT INTO bookmarks (user_id, lecture_id) VALUES (?, ?)').run(userId, lectureId);
    return true;
  }

  const sb = await getSupabase();
  const { data: exists } = await sb
    .from('bookmarks')
    .select('lecture_id')
    .eq('user_id', userId)
    .eq('lecture_id', lectureId)
    .maybeSingle();

  if (exists) {
    await sb.from('bookmarks').delete().eq('user_id', userId).eq('lecture_id', lectureId);
    return false;
  }
  await sb.from('bookmarks').insert({ user_id: userId, lecture_id: lectureId });
  return true;
}

// ==================== QUIZZES ====================

export async function listQuizzes({ stage, semester, subject_id } = {}) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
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
    return db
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
  }

  const sb = await getSupabase();
  let query = sb
    .from('quizzes')
    .select('*, subjects(name_en, name_ku, code)')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (stage) query = query.eq('stage', Number(stage));
  if (semester) query = query.eq('semester', Number(semester));
  if (subject_id) query = query.eq('subject_id', Number(subject_id));

  const [{ data: quizzes, error }, { data: qRows }, { data: aRows }] = await Promise.all([
    query,
    sb.from('quiz_questions').select('quiz_id'),
    sb.from('quiz_attempts').select('quiz_id'),
  ]);
  if (error) throw new Error(error.message);

  const qCount = {};
  for (const r of qRows || []) qCount[r.quiz_id] = (qCount[r.quiz_id] || 0) + 1;
  const aCount = {};
  for (const r of aRows || []) aCount[r.quiz_id] = (aCount[r.quiz_id] || 0) + 1;

  return (quizzes || []).map((q) => ({
    ...q,
    subject_name_en: q.subjects?.name_en || '',
    subject_name_ku: q.subjects?.name_ku || '',
    subject_code: q.subjects?.code || '',
    question_count: qCount[q.id] || 0,
    attempt_count: aCount[q.id] || 0,
    subjects: undefined,
  }));
}

export async function getQuizDetail(id) {
  await ensureInitialized();
  const quizId = Number(id);
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const quiz = db
      .prepare(
        `SELECT q.*, s.name_en as subject_name_en, s.name_ku as subject_name_ku, s.code as subject_code
         FROM quizzes q
         JOIN subjects s ON s.id = q.subject_id
         WHERE q.id = ?`
      )
      .get(quizId);
    if (!quiz) return null;
    const questions = db
      .prepare(
        'SELECT id, quiz_id, question_text, option_a, option_b, option_c, option_d FROM quiz_questions WHERE quiz_id = ? ORDER BY id ASC'
      )
      .all(quizId);
    return { quiz, questions };
  }

  const sb = await getSupabase();
  const { data: quiz } = await sb
    .from('quizzes')
    .select('*, subjects(name_en, name_ku, code)')
    .eq('id', quizId)
    .maybeSingle();
  if (!quiz) return null;

  const { data: questions } = await sb
    .from('quiz_questions')
    .select('id, quiz_id, question_text, option_a, option_b, option_c, option_d')
    .eq('quiz_id', quizId)
    .order('id', { ascending: true });

  return {
    quiz: {
      ...quiz,
      subject_name_en: quiz.subjects?.name_en || '',
      subject_name_ku: quiz.subjects?.name_ku || '',
      subject_code: quiz.subjects?.code || '',
      subjects: undefined,
    },
    questions: questions || [],
  };
}

export async function submitQuizAttempt(quizId, userId, answers) {
  await ensureInitialized();
  const qid = Number(quizId);
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const quiz = db.prepare('SELECT id FROM quizzes WHERE id = ?').get(qid);
    if (!quiz) return null;
    const questions = db
      .prepare('SELECT id, correct_option, explanation FROM quiz_questions WHERE quiz_id = ? ORDER BY id ASC')
      .all(qid);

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
      qid,
      userId || null,
      score,
      total
    );
    return { score, total, percentage, results };
  }

  const sb = await getSupabase();
  const { data: quiz } = await sb.from('quizzes').select('id').eq('id', qid).maybeSingle();
  if (!quiz) return null;
  const { data: questions } = await sb
    .from('quiz_questions')
    .select('id, correct_option, explanation')
    .eq('quiz_id', qid)
    .order('id', { ascending: true });

  let score = 0;
  const results = (questions || []).map((q) => {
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

  const total = (questions || []).length;
  const percentage = total > 0 ? Math.round((score / total) * 100) : 0;
  await sb.from('quiz_attempts').insert({ quiz_id: qid, user_id: userId || null, score, total });
  return { score, total, percentage, results };
}

export async function createQuiz({ title, description, stage, semester, subject_id, created_by, questions }) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const res = db
      .prepare('INSERT INTO quizzes (title, description, stage, semester, subject_id, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(title, description, stage, semester, subject_id, created_by);
    const quizId = res.lastInsertRowid;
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
    return quizId;
  }

  const sb = await getSupabase();
  const { data: quiz, error } = await sb
    .from('quizzes')
    .insert({ title, description, stage, semester, subject_id, created_by })
    .select('id')
    .single();
  if (error) throw new Error(error.message);

  const rows = questions
    .filter((q) => q.question_text && q.option_a && q.option_b && q.option_c && q.option_d)
    .map((q) => ({
      quiz_id: quiz.id,
      question_text: String(q.question_text).trim(),
      option_a: String(q.option_a).trim(),
      option_b: String(q.option_b).trim(),
      option_c: String(q.option_c).trim(),
      option_d: String(q.option_d).trim(),
      correct_option: ['a', 'b', 'c', 'd'].includes(String(q.correct_option).toLowerCase())
        ? String(q.correct_option).toLowerCase()
        : 'a',
      explanation: String(q.explanation || '').trim(),
    }));

  if (rows.length) {
    const { error: qErr } = await sb.from('quiz_questions').insert(rows);
    if (qErr) throw new Error(qErr.message);
  }
  return quiz.id;
}

export async function deleteQuiz(id) {
  await ensureInitialized();
  if (!USE_SUPABASE) {
    const db = await getSqlite();
    const info = db.prepare('DELETE FROM quizzes WHERE id = ?').run(Number(id));
    return info.changes > 0;
  }
  const sb = await getSupabase();
  const { data, error } = await sb.from('quizzes').delete().eq('id', Number(id)).select('id');
  if (error) throw new Error(error.message);
  return (data || []).length > 0;
}
