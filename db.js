// ============================================================
// IndexedDB データベース層 (firebase-auth.js の完全な置き換え)
// idb ライブラリ使用 (CDN で読み込み済み)
// ============================================================

const DB_NAME = 'vocab-srs-db';
const DB_VERSION = 1;

let dbInstance = null;

// ===== DB 初期化 =====
async function initDB() {
  dbInstance = await idb.openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      // words ストア
      if (!db.objectStoreNames.contains('words')) {
        const wordsStore = db.createObjectStore('words', { keyPath: 'en' });
        wordsStore.createIndex('nextReviewDate', 'nextReviewDate');
        wordsStore.createIndex('interval', 'interval');
      }
      // studyLogs ストア
      if (!db.objectStoreNames.contains('studyLogs')) {
        db.createObjectStore('studyLogs', { keyPath: 'date' });
      }
      // settings ストア
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    }
  });

  await initializeSrsWordsIfEmpty();
  await loadUserSettings();
}

function getDB() {
  return dbInstance;
}

// ===== ユーティリティ =====
function getTodayString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// ===== 初回データ投入 =====
async function initializeSrsWordsIfEmpty() {
  const db = getDB();
  if (!db) return;

  // 1件でも存在すればスキップ
  const count = await db.count('words');
  if (count > 0) return;

  console.log('IndexedDB: SRS単語データを初期化中...');
  const now = new Date().toISOString();
  const tx = db.transaction('words', 'readwrite');
  const store = tx.objectStore('words');

  const allWords = window.VOCAB_SETS.flatMap(s =>
    s.words.map(w => ({ ...w, setId: s.id }))
  );

  for (const word of allWords) {
    if (!word.en) continue;
    await store.put({
      en: word.en,
      ja: word.ja || '',
      pronunciation: word.pronunciation || '',
      etymology: word.etymology || '',
      ex1_en: word.ex1_en || '',
      ex1_ja: word.ex1_ja || '',
      ex2_en: word.ex2_en || '',
      ex2_ja: word.ex2_ja || '',
      ex3_en: word.ex3_en || '',
      ex3_ja: word.ex3_ja || '',
      setId: word.setId,
      nextReviewDate: now,
      interval: 0,
      repetition: 0,
      easeFactor: 2.5,
      mistakeCount: 0
    });
  }

  await tx.done;
  console.log('IndexedDB: SRS初期化完了！');
}

// ===== 復習対象の単語を取得 =====
async function loadAllDueWords() {
  const db = getDB();
  if (!db) return { reviewWords: [], newWords: [] };

  const now = new Date().toISOString();
  const allWords = await db.getAll('words');

  let reviewWords = [];
  let newWords = [];

  for (const data of allWords) {
    if (data.nextReviewDate <= now) {
      if (data.interval === 0) {
        newWords.push(data);
      } else {
        reviewWords.push(data);
      }
    }
  }

  // 復習単語: 日付昇順 → 同日ならミス回数降順
  reviewWords.sort((a, b) => {
    const aDate = a.nextReviewDate.slice(0, 10);
    const bDate = b.nextReviewDate.slice(0, 10);
    if (aDate === bDate) {
      return (b.mistakeCount || 0) - (a.mistakeCount || 0);
    }
    return a.nextReviewDate < b.nextReviewDate ? -1 : 1;
  });

  // 新規単語: ミス回数降順
  newWords.sort((a, b) => (b.mistakeCount || 0) - (a.mistakeCount || 0));

  return { reviewWords, newWords };
}

// ===== SRS単語の保存 =====
async function saveSrsWord(wordEn, srsState) {
  const db = getDB();
  if (!db) return;

  const existing = await db.get('words', wordEn);
  if (!existing) return;

  existing.interval = srsState.interval;
  existing.repetition = srsState.repetition;
  existing.easeFactor = srsState.easeFactor;
  existing.mistakeCount = srsState.mistakeCount;
  existing.nextReviewDate = srsState.nextReviewDate instanceof Date
    ? srsState.nextReviewDate.toISOString()
    : srsState.nextReviewDate;
  existing.updatedAt = new Date().toISOString();

  await db.put('words', existing);
}

// ===== 学習ログ =====
async function incrementStudyCount() {
  const db = getDB();
  if (!db) return;
  const today = getTodayString();
  const log = (await db.get('studyLogs', today)) || { date: today, studiedCount: 0, studyTime: 0 };
  log.studiedCount = (log.studiedCount || 0) + 1;
  await db.put('studyLogs', log);
}

async function undoStudyCount() {
  const db = getDB();
  if (!db) return;
  const today = getTodayString();
  const log = await db.get('studyLogs', today);
  if (!log) return;
  log.studiedCount = Math.max(0, (log.studiedCount || 0) - 1);
  await db.put('studyLogs', log);
}

async function addStudyTime(seconds) {
  if (seconds <= 0) return;
  const db = getDB();
  if (!db) return;
  const today = getTodayString();
  const log = (await db.get('studyLogs', today)) || { date: today, studiedCount: 0, studyTime: 0 };
  log.studyTime = (log.studyTime || 0) + seconds;
  await db.put('studyLogs', log);
}

// ===== ダッシュボード =====
async function getDashboardData() {
  const db = getDB();
  if (!db) return null;

  const allWords = await db.getAll('words');
  const masteredCount = allWords.filter(w => (w.interval || 0) >= 21).length;
  const mistakeList = allWords
    .slice()
    .sort((a, b) => (b.mistakeCount || 0) - (a.mistakeCount || 0));

  const allLogs = await db.getAll('studyLogs');
  allLogs.sort((a, b) => a.date < b.date ? -1 : 1);

  const chartLabels = [];
  const chartData = [];
  let totalStudyTime = 0;
  let todayStudyTime = 0;
  const todayStr = getTodayString();

  for (const log of allLogs) {
    chartLabels.push(log.date);
    chartData.push(log.studiedCount || 0);
    totalStudyTime += (log.studyTime || 0);
    if (log.date === todayStr) {
      todayStudyTime = log.studyTime || 0;
    }
  }

  return {
    masteredCount,
    mistakeList,
    chartLabels,
    chartData,
    totalStudyTime,
    todayStudyTime
  };
}

// ===== 設定の保存・読み込み =====
async function saveUserSettings() {
  const db = getDB();
  if (!db || typeof state === 'undefined') return;

  try {
    await db.put('settings', {
      key: 'userSettings',
      qFormat: state.qFormat || 'ja-en',
      audioSeq: state.audioSeq || 'ja-en',
      vocabStats: state.vocabStats || { totalSessions: 0, totalWords: 0, totalCorrect: 0 }
    });
  } catch (err) {
    console.error('Settings save error:', err);
  }
}

async function loadUserSettings() {
  const db = getDB();
  if (!db || typeof state === 'undefined') return;

  try {
    const data = await db.get('settings', 'userSettings');
    if (data) {
      if (data.vocabStats) state.vocabStats = data.vocabStats;
      state.qFormat = data.qFormat || 'ja-en';
      state.audioSeq = data.audioSeq || 'ja-en';

      const qf = document.getElementById('setting-q-format');
      const as = document.getElementById('setting-audio-seq');
      if (qf) qf.value = state.qFormat;
      if (as) as.value = state.audioSeq;
    }
  } catch (err) {
    console.error('Settings load error:', err);
  }
}

// ===== 全進捗リセット =====
async function resetAllProgress() {
  const db = getDB();
  if (!db) return;

  const now = new Date().toISOString();
  const allWords = await db.getAll('words');
  const tx = db.transaction('words', 'readwrite');
  const store = tx.objectStore('words');

  for (const word of allWords) {
    word.interval = 0;
    word.repetition = 0;
    word.easeFactor = 2.5;
    word.mistakeCount = 0;
    word.nextReviewDate = now;
    word.updatedAt = now;
    await store.put(word);
  }
  await tx.done;

  // 学習ログを全削除
  await db.clear('studyLogs');

  // 統計リセット
  if (typeof state !== 'undefined' && state.vocabStats) {
    state.vocabStats = { totalSessions: 0, totalWords: 0, totalCorrect: 0 };
    await saveUserSettings();
  }
}
