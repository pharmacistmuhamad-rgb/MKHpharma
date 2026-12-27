import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, 'data');
export const UPLOADS_DIR = path.join(__dirname, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'pharmapdf.db'));

// Enable foreign keys and WAL mode for better concurrency
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const keyBuf = Buffer.from(key, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('host', 'admin', 'member')) DEFAULT 'member',
      stage INTEGER CHECK(stage BETWEEN 1 AND 5),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_en TEXT NOT NULL,
      name_ku TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 5),
      semester INTEGER NOT NULL CHECK(semester IN (1, 2)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lectures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      lecturer TEXT NOT NULL DEFAULT '',
      stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 5),
      semester INTEGER NOT NULL CHECK(semester IN (1, 2)),
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK(category IN ('lecture', 'lab', 'summary', 'exam')) DEFAULT 'lecture',
      file_name TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      downloads INTEGER NOT NULL DEFAULT 0,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lecture_id INTEGER NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, lecture_id)
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 5),
      semester INTEGER NOT NULL CHECK(semester IN (1, 2)),
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      question_text TEXT NOT NULL,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      option_c TEXT NOT NULL,
      option_d TEXT NOT NULL,
      correct_option TEXT NOT NULL CHECK(correct_option IN ('a', 'b', 'c', 'd')),
      explanation TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Seed default accounts if no users exist
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  if (userCount === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (name, email, password_hash, role, stage) VALUES (?, ?, ?, ?, ?)'
    );
    insertUser.run('Dr. Karwan (Host)', 'host@pharmacy.edu', hashPassword('Host@1234'), 'host', null);
    insertUser.run('Admin Assistant', 'admin@pharmacy.edu', hashPassword('Admin@1234'), 'admin', null);
    insertUser.run('Sara Ahmed (Student)', 'student@pharmacy.edu', hashPassword('Student@1234'), 'member', 3);
  }

  // Seed pharmacy subjects if empty
  const subjectCount = db.prepare('SELECT COUNT(*) as count FROM subjects').get().count;
  if (subjectCount === 0) {
    const insertSubject = db.prepare(
      'INSERT INTO subjects (name_en, name_ku, code, stage, semester) VALUES (?, ?, ?, ?, ?)'
    );
    const defaultSubjects = [
      // Stage 1
      ['Pharmaceutical Organic Chemistry I', 'کیمیای ئەندامی دەرمانسازی ١', 'PH101', 1, 1],
      ['Human Anatomy & Histology', 'توێکاری مرۆڤ و شانەزانی', 'PH102', 1, 1],
      ['Medical Biology & Genetics', 'زیندەزانی پزیشکی و بۆماوەزانی', 'PH103', 1, 1],
      ['Pharmaceutical Calculations', 'ژمێریاری دەرمانسازی', 'PH104', 1, 2],
      ['Analytical Chemistry', 'کیمیای شیکاری', 'PH105', 1, 2],
      // Stage 2
      ['Physical Pharmacy I', 'دەرمانسازی فیزیایی ١', 'PH201', 2, 1],
      ['Human Physiology', 'فسیۆلۆجی مرۆڤ', 'PH202', 2, 1],
      ['Biochemistry I', 'کیمیای زیندەیی ١', 'PH203', 2, 2],
      ['Microbiology & Immunology', 'مایکرۆبایۆلۆجی و بەرگریزانی', 'PH204', 2, 2],
      // Stage 3
      ['Pharmacology I', 'دەرمانزانی (فارماکۆلۆجی) ١', 'PH301', 3, 1],
      ['Pharmaceutics (Dosage Forms)', 'دەرمانسازی (شێوەکانی دەرمان)', 'PH302', 3, 1],
      ['Pharmacognosy I', 'دەرمانزانی سروشتی (فارماکۆگنۆزی) ١', 'PH303', 3, 2],
      ['Pathophysiology', 'پاتۆفسیۆلۆجی', 'PH304', 3, 2],
      // Stage 4
      ['Pharmacology II', 'دەرمانزانی (فارماکۆلۆجی) ٢', 'PH401', 4, 1],
      ['Medicinal Chemistry I', 'کیمیای دەرمان ٢ (مێدیسیناڵ)', 'PH402', 4, 1],
      ['Biopharmaceutics & Pharmacokinetics', 'بایۆفارماسیوتیکس و جوڵەی دەرمان', 'PH403', 4, 2],
      ['Clinical Pharmacy I', 'دەرمانسازی کلینیکی ١', 'PH404', 4, 2],
      // Stage 5
      ['Clinical Pharmacy & Therapeutics', 'دەرمانسازی کلینیکی و چارەسەر', 'PH501', 5, 1],
      ['Toxicology', 'ژەهرزانی (تۆکسیکۆلۆجی)', 'PH502', 5, 1],
      ['Hospital & Community Pharmacy', 'دەرمانخانەی نەخۆشخانە و کۆمەڵگا', 'PH503', 5, 2],
      ['Pharmaceutical Technology', 'تەکنەلۆجیای دەرمانسازی', 'PH504', 5, 2],
    ];
    for (const s of defaultSubjects) {
      insertSubject.run(...s);
    }
  }

  // Seed sample quizzes if empty
  const quizCount = db.prepare('SELECT COUNT(*) as count FROM quizzes').get().count;
  if (quizCount === 0) {
    const pharmSub = db.prepare("SELECT id FROM subjects WHERE code = 'PH301'").get();
    const orgSub = db.prepare("SELECT id FROM subjects WHERE code = 'PH101'").get();
    const insertQuiz = db.prepare(
      'INSERT INTO quizzes (title, description, stage, semester, subject_id, created_by) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const insertQ = db.prepare(
      'INSERT INTO quiz_questions (quiz_id, question_text, option_a, option_b, option_c, option_d, correct_option, explanation) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );

    if (pharmSub) {
      const q1 = insertQuiz.run(
        'Autonomic Nervous System — Practice Quiz',
        'Test your understanding of cholinergic and adrenergic receptors & drugs.',
        3,
        1,
        pharmSub.id,
        1
      );
      const qid1 = q1.lastInsertRowid;
      insertQ.run(
        qid1,
        'Which neurotransmitter is released by all preganglionic autonomic fibers (both sympathetic and parasympathetic)?',
        'Norepinephrine',
        'Acetylcholine',
        'Dopamine',
        'Epinephrine',
        'b',
        'All preganglionic fibers in both the sympathetic and parasympathetic nervous systems release acetylcholine (ACh).'
      );
      insertQ.run(
        qid1,
        'Atropine is best classified as which type of agent?',
        'Muscarinic agonist',
        'Nicotinic agonist',
        'Muscarinic antagonist',
        'Cholinesterase inhibitor',
        'c',
        'Atropine is a competitive muscarinic receptor antagonist (anticholinergic).'
      );
      insertQ.run(
        qid1,
        'Which receptor mediates bronchodilation in the lungs?',
        'Alpha-1',
        'Beta-1',
        'Beta-2',
        'Muscarinic M3',
        'c',
        'Beta-2 adrenergic receptor stimulation relaxes bronchial smooth muscle, causing bronchodilation.'
      );
    }

    if (orgSub) {
      const q2 = insertQuiz.run(
        'Organic Chemistry I — Functional Groups & Hybridization',
        'Quick 3-question review for Stage 1 Pharmacy students.',
        1,
        1,
        orgSub.id,
        1
      );
      const qid2 = q2.lastInsertRowid;
      insertQ.run(
        qid2,
        'What is the hybridization of carbon in methane (CH4)?',
        'sp',
        'sp2',
        'sp3',
        'sp3d',
        'c',
        'Methane has 4 single sigma bonds around carbon, giving sp3 hybridization with a 109.5° bond angle.'
      );
      insertQ.run(
        qid2,
        'Which functional group is characteristic of carboxylic acids?',
        '-OH',
        '-CHO',
        '-COOH',
        '-COOR',
        'c',
        'Carboxylic acids contain the carboxyl group (-COOH).'
      );
    }
  }
}
