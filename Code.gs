/**
 * منارة وادي العين - الخادم الآمن (المرحلة 1)
 * - تسجيل الدخول والتحقق من الخادم
 * - كلمات المرور مشفرة (SHA-256 + salt)
 * - جلسات برمز (token)
 * - فحص الصلاحيات (قسم / تعديل / حذف) من الخادم
 * - قائمة المستخدمين لا تخرج إلا للأدمن وبدون كلمات المرور
 */

// ===== إعدادات =====
const DB_FILE_NAME = 'manarat_db.json';
const INITIAL_ADMIN_PASSWORD = 'ChangeMe-2026!'; // غيّرها قبل تشغيل initAdmin
const TOKEN_TTL = 21600;        // مدة الجلسة بالثواني (6 ساعات، أقصى حد للكاش)
const HASH_ROUNDS = 1000;
const MAX_FAILS = 5;            // محاولات فاشلة قبل القفل
const LOCK_SECONDS = 600;       // مدة القفل (10 دقائق)
const MAX_LOGO_CHARS = 700000;

// ===== نقاط الدخول =====
function doGet() {
  return json({ ok: true, service: 'manarat-api' });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'bad_request' });
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    return json(route(req));
  } catch (err) {
    const msg = String(err && err.message || '');
    if (msg.indexOf('E:') === 0) return json({ ok: false, error: msg.slice(2) });
    console.error(err);
    return json({ ok: false, error: 'server_error' });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function fail(code) { throw new Error('E:' + code); }

// ===== التوجيه =====
function route(req) {
  const action = req.action;
  if (action === 'login') return doLogin(req);

  const db = readDb();
  const user = getSession(req.token, db);
  if (!user) fail('unauthorized');
  const perms = effectivePerms(user);

  switch (action) {
    case 'load':
      return { ok: true, user: publicUser(user), data: buildData(db, user) };

    case 'logout':
      CacheService.getScriptCache().remove('tok_' + req.token);
      return { ok: true };

    case 'upsert':
      return doUpsert(db, user, perms, req);

    case 'remove':
      return doRemove(db, user, perms, req);

    case 'uploadFile':
      return doUploadFile(db, user, perms, req);

    case 'getFile':
      return doGetFile(db, user, perms, req);

    case 'deleteFile':
      return doDeleteFile(db, user, perms, req);

    case 'listBackups':
      requireAdmin(user);
      return { ok: true, backups: listBackupNames().slice(0, 30) };

    case 'backupNow':
      requireAdmin(user);
      return { ok: true, name: backupNow('manual') };

    case 'restoreBackup':
      requireAdmin(user);
      return doRestoreFromApi(user, req);

    case 'getLog':
      requireAdmin(user);
      return { ok: true, log: db.log.slice(-200).reverse() };

    case 'saveSettings':
      requireAdmin(user);
      if (typeof req.companyName === 'string' && req.companyName.trim()) {
        db.companyName = req.companyName.trim().slice(0, 120);
      }
      if (typeof req.logo === 'string') {
        if (req.logo.length > MAX_LOGO_CHARS) fail('logo_too_large');
        db.logo = req.logo;
      }
      if (typeof req.stamp === 'string') {
        if (req.stamp.length > MAX_LOGO_CHARS) fail('logo_too_large');
        db.stamp = req.stamp;
        addLog(db, user, 'تعديل', 'ختم الشركة', 'stamp', req.stamp ? 'رفع ختم' : 'حذف الختم');
      }
      writeDb(db);
      return { ok: true, data: buildData(db, user) };

    case 'addUser':
      requireAdmin(user);
      return addUser(db, user, req);

    case 'deleteUser':
      requireAdmin(user);
      return deleteUser(db, user, req);

    case 'changePassword':
      return changePassword(db, user, req);

    case 'import':
      requireAdmin(user);
      return importLegacy(db, user, req);

    default:
      fail('unknown_action');
  }
}

// ===== تسجيل الدخول =====
function doLogin(req) {
  const id = String(req.username || '').trim().toLowerCase();
  const pw = String(req.password || '');
  if (!id || !pw) fail('missing_credentials');

  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + id;
  const fails = parseInt(cache.get(failKey) || '0', 10);
  if (fails >= MAX_FAILS) fail('locked');

  const db = readDb();
  const user = db.users.find(function (u) {
    return (u.username && u.username.toLowerCase() === id) ||
           (u.email && u.email.toLowerCase() === id);
  });

  if (!user || hashPassword(pw, user.salt) !== user.hash) {
    cache.put(failKey, String(fails + 1), LOCK_SECONDS);
    fail('invalid_credentials');
  }

  cache.remove(failKey);
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  cache.put('tok_' + token, user.username, TOKEN_TTL);
  return { ok: true, token: token, user: publicUser(user), data: buildData(db, user) };
}

function getSession(token, db) {
  if (!token) return null;
  const username = CacheService.getScriptCache().get('tok_' + token);
  if (!username) return null;
  return db.users.find(function (u) { return u.username === username; }) || null;
}

// ===== الحفظ بالسجل (سجل واحد في كل مرة) مع فحص الصلاحيات =====
const VAT_RATE = 5;                                  // ضريبة القيمة المضافة في عُمان (%)
const STATUSES = ['new', 'inprogress', 'completed']; // حالات المشروع
const EXPENSE_CATEGORIES = ['materials', 'labor', 'subcontractor', 'transport', 'other'];
const COLLECTIONS = {
  projects: { key: 'projects', perm: 'contracting', label: 'مشروع مقاولات' },
  decor: { key: 'decorInvoices', perm: 'decor', label: 'فاتورة ديكور' }
};

function getCollection(req, perms) {
  const col = COLLECTIONS[req.collection];
  if (!col) fail('bad_request');
  if (!perms[col.perm]) fail('forbidden');
  return col;
}

function recordName(rec) {
  return String(rec.name || rec.clientName || '').slice(0, 80);
}

// رقم الفاتورة التالي (متسلسل ويُولَّد في الخادم فلا يتكرر)
function nextInvoiceNumber(db) {
  db.counters.invoice = (Number(db.counters.invoice) || 0) + 1;
  return 'INV-' + String(db.counters.invoice).padStart(4, '0');
}

// تنظيف الدفعات؛ والمدفوع في الديكور يُحسب من مجموعها في الخادم
function normalizePayments(rec, col) {
  if (!Array.isArray(rec.payments)) return;
  rec.payments = rec.payments.slice(0, 500).map(function (p) {
    return {
      id: p.id,
      date: String(p.date || '').slice(0, 10),
      amount: Number(p.amount) || 0,
      note: String(p.note || '').slice(0, 120)
    };
  });
  if (col.key === 'decorInvoices') {
    rec.paid = rec.payments.reduce(function (sum, p) { return sum + p.amount; }, 0);
  }
}

// تنظيف المصروفات (مواد، عمالة، مقاول باطن، نقل، أخرى)
function normalizeExpenses(list) {
  return list.slice(0, 1000).map(function (e) {
    return {
      id: e.id,
      name: String(e.name || '').slice(0, 120),
      cost: Number(e.cost) || 0,
      date: String(e.date || '').slice(0, 10),
      category: EXPENSE_CATEGORIES.indexOf(e.category) >= 0 ? e.category : 'materials'
    };
  });
}

function doUpsert(db, user, perms, req) {
  const col = getCollection(req, perms);
  const rec = req.record;
  if (!rec || typeof rec !== 'object' || rec.id === undefined || rec.id === null) fail('invalid_record');
  if (JSON.stringify(rec).length > 200000) fail('record_too_large');

  const isDecor = col.key === 'decorInvoices';
  normalizePayments(rec, col);
  if (Array.isArray(rec.materials)) rec.materials = normalizeExpenses(rec.materials);
  if (Array.isArray(rec.expenses)) rec.expenses = normalizeExpenses(rec.expenses);
  if (rec.status !== undefined && STATUSES.indexOf(rec.status) < 0) rec.status = 'new';
  if (isDecor) {
    // الخادم هو من يحسب الإجمالي النهائي شاملاً الضريبة
    rec.vatRate = Number(rec.vatRate) === VAT_RATE ? VAT_RATE : 0;
    rec.showStamp = rec.showStamp === true;
    const items = Array.isArray(rec.items) ? rec.items : [];
    const subtotal = items.reduce(function (sum, it) {
      return sum + (Number(it.total) || (Number(it.qty) || 0) * (Number(it.price) || 0));
    }, 0);
    rec.total = Math.round(subtotal * (1 + rec.vatRate / 100) * 1000) / 1000;
  }
  const list = db[col.key];
  const idx = list.findIndex(function (r) { return String(r.id) === String(rec.id); });
  if (idx >= 0) {
    if (!perms.edit) fail('no_edit_permission');
    if (isDecor) rec.number = list[idx].number || nextInvoiceNumber(db); // الرقم لا يتغير أبداً
    rec.attachments = Array.isArray(list[idx].attachments) ? list[idx].attachments : [];
    list[idx] = rec;
    addLog(db, user, 'تعديل', col.label, rec.id, recordName(rec));
  } else {
    if (isDecor) rec.number = nextInvoiceNumber(db);                      // يتجاهل أي رقم يرسله المتصفح
    rec.attachments = [];
    list.push(rec);
    addLog(db, user, 'إضافة', col.label, rec.id, recordName(rec));
  }
  writeDb(db);
  return { ok: true, data: buildData(db, user) };
}

function doRemove(db, user, perms, req) {
  const col = getCollection(req, perms);
  if (!perms.delete) fail('no_delete_permission');
  const list = db[col.key];
  const idx = list.findIndex(function (r) { return String(r.id) === String(req.id); });
  if (idx >= 0) {
    const rec = list[idx];
    list.splice(idx, 1);
    addLog(db, user, 'حذف', col.label, rec.id, recordName(rec));
    writeDb(db);
  }
  return { ok: true, data: buildData(db, user) };
}

// ===== سجل النشاط (آخر 500 حدث) =====
function addLog(db, user, action, label, id, name) {
  db.log = Array.isArray(db.log) ? db.log : [];
  db.log.push({
    t: new Date().toISOString(),
    u: user.username,
    a: action,
    c: label,
    id: id,
    n: name || ''
  });
  if (db.log.length > 500) db.log = db.log.slice(-500);
}

// ===== المستخدمون =====
function addUser(db, admin, req) {
  const username = String(req.username || '').trim();
  const email = String(req.email || '').trim();
  const password = String(req.password || '');
  if (!username || password.length < 6) fail('invalid_user_data');

  const dup = db.users.some(function (u) {
    return u.username.toLowerCase() === username.toLowerCase() ||
           (email && u.email && u.email.toLowerCase() === email.toLowerCase());
  });
  if (dup) fail('user_exists');

  const p = req.perms || {};
  const salt = Utilities.getUuid();
  db.users.push({
    username: username,
    email: email,
    salt: salt,
    hash: hashPassword(password, salt),
    role: 'user',
    mustChange: false,
    perms: {
      contracting: !!p.contracting,
      decor: !!p.decor,
      edit: !!p.edit,
      delete: !!p.delete
    }
  });
  addLog(db, admin, 'إضافة', 'مستخدم', username, username);
  writeDb(db);
  return { ok: true, data: buildData(db, admin) };
}

function deleteUser(db, admin, req) {
  const target = db.users.find(function (u) { return u.username === req.username; });
  if (!target) fail('not_found');
  if (target.role === 'admin') fail('cannot_delete_admin');
  db.users = db.users.filter(function (u) { return u.username !== target.username; });
  addLog(db, admin, 'حذف', 'مستخدم', target.username, target.username);
  writeDb(db);
  return { ok: true, data: buildData(db, admin) };
}

function changePassword(db, user, req) {
  const targetName = req.target || user.username;
  const newPass = String(req.newPassword || '');
  if (newPass.length < 6) fail('weak_password');

  const target = db.users.find(function (u) { return u.username === targetName; });
  if (!target) fail('not_found');

  if (user.role !== 'admin') {
    // المستخدم العادي يغيّر كلمته فقط وبعد إدخال القديمة
    if (target.username !== user.username) fail('forbidden');
    if (hashPassword(String(req.oldPassword || ''), target.salt) !== target.hash) fail('invalid_credentials');
  } else if (target.username === user.username && req.oldPassword !== undefined) {
    if (hashPassword(String(req.oldPassword || ''), target.salt) !== target.hash) fail('invalid_credentials');
  }

  target.salt = Utilities.getUuid();
  target.hash = hashPassword(newPass, target.salt);
  target.mustChange = false;
  addLog(db, user, 'تغيير كلمة المرور', 'مستخدم', target.username, target.username);
  writeDb(db);
  return { ok: true, user: publicUser(user) };
}

// ===== استيراد البيانات القديمة مرة واحدة =====
function importLegacy(db, admin, req) {
  if (db.projects.length > 0 || db.decorInvoices.length > 0) fail('db_not_empty');
  if (Array.isArray(req.projects)) db.projects = req.projects;
  if (Array.isArray(req.decorInvoices)) db.decorInvoices = req.decorInvoices;
  if (typeof req.companyName === 'string' && req.companyName.trim()) db.companyName = req.companyName.trim();
  if (typeof req.logo === 'string' && req.logo.length <= MAX_LOGO_CHARS) db.logo = req.logo;
  writeDb(db);
  return { ok: true, data: buildData(db, admin) };
}

// ===== مساعدات الصلاحيات والبيانات =====
function requireAdmin(user) {
  if (user.role !== 'admin') fail('forbidden');
}

function effectivePerms(user) {
  if (user.role === 'admin') return { contracting: true, decor: true, edit: true, delete: true };
  const p = user.perms || {};
  return { contracting: !!p.contracting, decor: !!p.decor, edit: !!p.edit, delete: !!p.delete };
}

function publicUser(u) {
  return {
    username: u.username,
    email: u.email || '',
    role: u.role,
    perms: effectivePerms(u),
    mustChange: !!u.mustChange
  };
}

// يُخفي معرّفات ملفات Drive عن المتصفح (الوصول للملف يتم فقط عبر getFile بعد فحص الصلاحية)
function publicRecord(r) {
  if (!r || !Array.isArray(r.attachments)) return r;
  const copy = Object.assign({}, r);
  copy.attachments = r.attachments.map(function (a) {
    return { id: a.id, name: a.name, mime: a.mime, size: a.size, date: a.date, by: a.by };
  });
  return copy;
}

function buildData(db, user) {
  const perms = effectivePerms(user);
  return {
    companyName: db.companyName,
    logo: db.logo || '',
    stamp: perms.decor ? (db.stamp || '') : '',
    projects: perms.contracting ? db.projects.map(publicRecord) : [],
    decorInvoices: perms.decor ? db.decorInvoices.map(publicRecord) : [],
    users: user.role === 'admin' ? db.users.map(publicUser) : []
  };
}

// ===== التشفير =====
function hashPassword(password, salt) {
  let bytes = Utilities.newBlob(String(salt) + String(password)).getBytes();
  for (let i = 0; i < HASH_ROUNDS; i++) {
    bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  }
  return Utilities.base64Encode(bytes);
}

// ===== التخزين في Google Drive =====
function getDbFile() {
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('DB_FILE_ID');
  if (savedId) {
    try { return DriveApp.getFileById(savedId); } catch (e) {}
  }
  const it = DriveApp.getFilesByName(DB_FILE_NAME);
  let file = it.hasNext() ? it.next() : null;
  if (!file) {
    file = DriveApp.createFile(DB_FILE_NAME, JSON.stringify(emptyDb()), MimeType.PLAIN_TEXT);
  }
  props.setProperty('DB_FILE_ID', file.getId());
  return file;
}

function emptyDb() {
  return { companyName: 'منارة وادي العين', logo: '', projects: [], decorInvoices: [], users: [], log: [], counters: { invoice: 0 } };
}

function readDb() {
  let db;
  try {
    db = JSON.parse(getDbFile().getBlob().getDataAsString('UTF-8'));
  } catch (e) {
    db = emptyDb();
  }
  db.projects = Array.isArray(db.projects) ? db.projects : [];
  db.decorInvoices = Array.isArray(db.decorInvoices) ? db.decorInvoices : [];
  db.users = Array.isArray(db.users) ? db.users : [];
  db.log = Array.isArray(db.log) ? db.log : [];
  db.counters = (db.counters && typeof db.counters === 'object') ? db.counters : {};
  db.counters.invoice = Number(db.counters.invoice) || 0;
  return db;
}

function writeDb(db) {
  getDbFile().setContent(JSON.stringify(db));
}

// ===== شغّلها مرة واحدة من المحرر لنقل البيانات القديمة من الشيت =====
// تقرأ الخلية A2 في الشيت (للقراءة فقط، لا تعدّل ولا تحذف شيئاً منه)
const LEGACY_SHEET_NAME = 'Manarat_Wadi_Alain_DB';

// معرّف الشيت القديم (اختياري لكنه الأضمن): هو الجزء الطويل في رابط الشيت بين /d/ و /edit
const LEGACY_SPREADSHEET_ID = '1r1-ThsKh9Hb5evPDV4Fp8QwAVYfMR2aLcJWuSL14218';

// تبحث عن الشيت القديم بالمعرّف إن وُضع، وإلا بالاسم في Drive، ثم الشيت المرتبط بالسكريبت
function findLegacyJson() {
  const spreadsheets = [];
  if (LEGACY_SPREADSHEET_ID) {
    spreadsheets.push(SpreadsheetApp.openById(LEGACY_SPREADSHEET_ID));
  } else {
    const q = "mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false and " +
              "(title contains 'Manarat' or title contains 'Wadi' or title contains 'منارة')";
    const it = DriveApp.searchFiles(q);
    while (it.hasNext()) {
      spreadsheets.push(SpreadsheetApp.openById(it.next().getId()));
    }
    try {
      const active = SpreadsheetApp.getActiveSpreadsheet();
      if (active) spreadsheets.push(active);
    } catch (e) {}
  }

  const checked = [];
  for (let i = 0; i < spreadsheets.length; i++) {
    const sheets = spreadsheets[i].getSheets();
    checked.push(spreadsheets[i].getName() + ' (' + sheets.length + ' ورقة)');
    for (let j = 0; j < sheets.length; j++) {
      const rows = sheets[j].getDataRange().getValues();
      if (rows.length >= 2 && rows[1][0]) {
        Logger.log('تم العثور على بيانات في: ' + spreadsheets[i].getName() +
                   ' / ' + sheets[j].getName() + ' (' + String(rows[1][0]).length + ' حرف)');
        return String(rows[1][0]);
      }
    }
  }
  Logger.log('الملفات التي فُحصت: ' + (checked.join(' | ') || 'لا شيء'));
  return null;
}

function parseMaybeJson(v) {
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch (e) { return null; }
  }
  return v;
}

// إن كانت البيانات داخل مفتاح مثل data أو dbData نفتحه
function unwrapLegacy(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const markers = ['projects', 'decorInvoices', 'users', 'contractingProjects', 'buildingProjects'];
  const hasMarker = function (o) {
    return o && typeof o === 'object' && markers.some(function (m) { return o[m] !== undefined; });
  };
  if (hasMarker(obj)) return obj;
  const wrappers = ['dbData', 'data', 'payload'];
  for (let i = 0; i < wrappers.length; i++) {
    const inner = parseMaybeJson(obj[wrappers[i]]);
    if (hasMarker(inner)) return inner;
  }
  return obj;
}

function pickLegacyList(obj, keys) {
  if (Array.isArray(obj) && keys[0] === 'projects') return obj;
  if (!obj || typeof obj !== 'object') return [];
  for (let i = 0; i < keys.length; i++) {
    const v = parseMaybeJson(obj[keys[i]]);
    if (Array.isArray(v)) return v;
  }
  return [];
}

function mergeById(existing, incoming) {
  const seen = {};
  existing.forEach(function (r) { if (r && r.id !== undefined) seen[r.id] = true; });
  const out = existing.slice();
  incoming.forEach(function (r) {
    if (r && typeof r === 'object' && r.id !== undefined && !seen[r.id]) {
      seen[r.id] = true;
      out.push(r);
    }
  });
  return out;
}

function migrateFromSheet() {
  const raw = findLegacyJson();
  if (!raw) {
    throw new Error('لم أجد بيانات قديمة. تأكد أن الشيت باسم ' + LEGACY_SHEET_NAME +
                    ' وأن الخلية A2 فيه تحتوي البيانات');
  }
  let old;
  try {
    old = JSON.parse(raw);
    if (typeof old === 'string') old = JSON.parse(old); // نص مغلّف مرتين
  } catch (e) {
    throw new Error('تعذر قراءة بيانات الشيت (JSON غير صالح أو الخلية مقطوعة)');
  }

  old = unwrapLegacy(old);
  Logger.log('المفاتيح الموجودة في البيانات القديمة: [' +
             (old && typeof old === 'object' ? Object.keys(old).join(', ') : typeof old) + ']');

  const oldProjects = pickLegacyList(old, ['projects', 'contractingProjects', 'buildingProjects']);
  const oldDecor = pickLegacyList(old, ['decorInvoices', 'decorProjects', 'decor']);
  Logger.log('وُجد: ' + oldProjects.length + ' مشروع مقاولات، ' + oldDecor.length + ' فاتورة ديكور');

  if (oldProjects.length === 0 && oldDecor.length === 0) {
    throw new Error('البيانات القديمة لا تحتوي مشاريع أو فواتير. أرسل لي المفاتيح المطبوعة في السجل');
  }

  const db = readDb();
  const hadData = db.projects.length > 0 || db.decorInvoices.length > 0;

  // دمج بدون حذف أو استبدال: تُضاف السجلات القديمة التي ليس لها معرّف في النظام الجديد
  const beforeP = db.projects.length;
  const beforeD = db.decorInvoices.length;
  db.projects = mergeById(db.projects, oldProjects);
  db.decorInvoices = mergeById(db.decorInvoices, oldDecor);
  Logger.log('أُضيف: ' + (db.projects.length - beforeP) + ' مشروع، ' +
             (db.decorInvoices.length - beforeD) + ' فاتورة ديكور' +
             (hadData ? ' (النظام الجديد كان فيه بيانات فتم الدمج معها دون حذف شيء)' : ''));

  // الاسم والشعار القدامى يُستعملان فقط إن لم يكن النظام الجديد فيه واحد
  if (old.companyName && (!hadData || !db.companyName)) db.companyName = String(old.companyName);
  if (old.logo && !db.logo && String(old.logo).length <= MAX_LOGO_CHARS) db.logo = old.logo;

  // نقل المستخدمين القدامى مع تشفير كلمات مرورهم
  (Array.isArray(old.users) ? old.users : []).forEach(function (u) {
    if (!u || !u.username || !u.password) return;
    const exists = db.users.some(function (x) {
      return x.username.toLowerCase() === String(u.username).toLowerCase();
    });
    if (exists) return;
    const p = u.perms || {};
    const salt = Utilities.getUuid();
    db.users.push({
      username: String(u.username),
      email: u.email ? String(u.email) : '',
      salt: salt,
      hash: hashPassword(String(u.password), salt),
      role: u.role === 'admin' ? 'admin' : 'user',
      mustChange: true,
      perms: {
        contracting: !!p.contracting,
        decor: !!p.decor,
        edit: !!p.edit,
        delete: !!p.delete
      }
    });
  });

  writeDb(db);
  Logger.log('تم النقل: ' + db.projects.length + ' مشروع مقاولات، ' +
             db.decorInvoices.length + ' فاتورة ديكور، ' +
             db.users.length + ' مستخدم.');
}

// ===== شغّلها مرة واحدة من المحرر لإنشاء/استعادة حساب الأدمن =====
function initAdmin() {
  const db = readDb();
  const salt = Utilities.getUuid();
  const hash = hashPassword(INITIAL_ADMIN_PASSWORD, salt);
  const admin = db.users.find(function (u) { return u.role === 'admin'; });
  if (admin) {
    admin.salt = salt;
    admin.hash = hash;
    admin.mustChange = true;
  } else {
    db.users.push({
      username: 'admin', email: '', salt: salt, hash: hash,
      role: 'admin', mustChange: true,
      perms: { contracting: true, decor: true, edit: true, delete: true }
    });
  }
  writeDb(db);
  Logger.log('تم ضبط حساب admin. سجّل الدخول بكلمة المرور المؤقتة ثم غيّرها فوراً.');
}


// =====================================================================
// المرحلة 2: النسخ الاحتياطي + تنظيف فواتير الديكور المكررة
// =====================================================================
const BACKUP_FOLDER_NAME = 'Manarat_Backups';
const BACKUP_KEEP = 30;               // عدد النسخ اليومية المحفوظة
const BACKUP_TIMEZONE = 'Asia/Muscat';
const RESTORE_BACKUP_NAME = '';       // للاسترجاع: ضع هنا اسم ملف النسخة ثم شغّل restoreBackup

function getBackupFolder() {
  const it = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(BACKUP_FOLDER_NAME);
}

// ينسخ قاعدة البيانات الحالية إلى مجلد Manarat_Backups
function backupNow(label) {
  const kind = label || 'auto';
  const folder = getBackupFolder();
  const stamp = Utilities.formatDate(new Date(), BACKUP_TIMEZONE, 'yyyy-MM-dd_HH-mm');
  const name = 'manarat_db_' + stamp + '_' + kind + '.json';
  folder.createFile(name, getDbFile().getBlob().getDataAsString('UTF-8'), MimeType.PLAIN_TEXT);
  pruneBackups(folder);
  Logger.log('تم إنشاء نسخة احتياطية: ' + name);
  return name;
}

// يحذف النسخ اليومية القديمة ويُبقي آخر BACKUP_KEEP (النسخ ذات الأسماء الخاصة لا تُحذف)
function pruneBackups(folder) {
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (/_auto\.json$/.test(f.getName())) files.push(f);
  }
  files.sort(function (a, b) { return b.getName().localeCompare(a.getName()); });
  for (let i = BACKUP_KEEP; i < files.length; i++) files[i].setTrashed(true);
}

// المشغّل اليومي (لا تشغّله يدوياً، شغّل installDailyBackup مرة واحدة)
function dailyBackup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    backupNow('auto');
  } finally {
    lock.releaseLock();
  }
}

// شغّلها مرة واحدة: تنشئ نسخة احتياطية تلقائية كل يوم الساعة 3 فجراً
function installDailyBackup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyBackup') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(3).create();
  backupNow('auto');
  Logger.log('تم تفعيل النسخ الاحتياطي اليومي (الساعة 3 فجراً)، وأُنشئت نسخة الآن.');
}

// أسماء النسخ المتوفرة (الأحدث أولاً)
function listBackupNames() {
  const names = [];
  const it = getBackupFolder().getFiles();
  while (it.hasNext()) names.push(it.next().getName());
  names.sort().reverse();
  return names;
}

// تعرض أسماء النسخ المتوفرة في السجل
function listBackups() {
  const names = listBackupNames();
  Logger.log(names.length ? names.join('\n') : 'لا توجد نسخ احتياطية بعد.');
  return names;
}

// استرجاع من الموقع (للأدمن فقط): تؤخذ نسخة من الوضع الحالي أولاً
function doRestoreFromApi(user, req) {
  const name = String(req.name || '');
  if (!/^manarat_db_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}_[a-z0-9-]+\.json$/.test(name)) fail('bad_request');
  const it = getBackupFolder().getFilesByName(name);
  if (!it.hasNext()) fail('not_found');
  let parsed;
  try {
    parsed = JSON.parse(it.next().getBlob().getDataAsString('UTF-8'));
  } catch (e) {
    fail('bad_request');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.users)) fail('bad_request');

  backupNow('before-restore');
  getDbFile().setContent(JSON.stringify(parsed));
  const fresh = readDb();
  addLog(fresh, user, 'استرجاع', 'نسخة احتياطية', name, name);
  writeDb(fresh);
  return { ok: true };
}

// استرجاع نسخة: ضع اسمها في RESTORE_BACKUP_NAME ثم شغّل الدالة
// (تُنشأ نسخة من الوضع الحالي قبل الاسترجاع، فلا يضيع شيء)
function restoreBackup() {
  if (!RESTORE_BACKUP_NAME) {
    listBackups();
    throw new Error('ضع اسم النسخة المطلوبة في RESTORE_BACKUP_NAME أولاً (الأسماء المتوفرة في السجل)');
  }
  const it = getBackupFolder().getFilesByName(RESTORE_BACKUP_NAME);
  if (!it.hasNext()) throw new Error('لم أجد نسخة بهذا الاسم');
  const content = it.next().getBlob().getDataAsString('UTF-8');
  const parsed = JSON.parse(content); // يتأكد أنها سليمة قبل أي تغيير

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    backupNow('before-restore');
    getDbFile().setContent(JSON.stringify(parsed));
    Logger.log('تم استرجاع: ' + RESTORE_BACKUP_NAME);
  } finally {
    lock.releaseLock();
  }
}

// ---------- تنظيف فواتير الديكور المكررة ----------
// الفاتورة تُعدّ نسخة مكررة إذا تطابق الرقم المدني وبنودها (الاسم والكمية والسعر)
function decorSignature(inv) {
  const items = Array.isArray(inv.items) ? inv.items : [];
  if (items.length === 0 || !inv.civilId) return null;
  const parts = items.map(function (it) {
    return [String(it.desc || '').trim(), Number(it.qty) || 0, Number(it.price) || 0].join('~');
  }).sort();
  return String(inv.civilId).trim() + '|' + parts.join('||');
}

// تبقى نسخة واحدة لكل مجموعة: التي فيها اسم عميل حقيقي، ثم الأحدث
function planDecorDuplicates(list) {
  const groups = {};
  list.forEach(function (inv) {
    const sig = decorSignature(inv);
    if (!sig) return;
    (groups[sig] = groups[sig] || []).push(inv);
  });
  const named = function (inv) {
    const n = String(inv.clientName || '').trim();
    return n && n !== '-' ? 1 : 0;
  };
  const plans = [];
  Object.keys(groups).forEach(function (sig) {
    const g = groups[sig];
    if (g.length < 2) return;
    g.sort(function (a, b) {
      if (named(b) !== named(a)) return named(b) - named(a);
      return String(b.date || '').localeCompare(String(a.date || ''));
    });
    plans.push({ keep: g[0], remove: g.slice(1), all: g });
  });
  return plans;
}

function describeInvoice(inv) {
  return 'id=' + inv.id + ' | ' + (inv.clientName || '-') +
         ' | إجمالي ' + (Number(inv.total) || 0) +
         ' | مدفوع ' + (Number(inv.paid) || 0) +
         ' | ' + String(inv.date || '').slice(0, 16).replace('T', ' ');
}

// الخطوة 1: تعرض في السجل ما سيُحذف وما سيبقى، ولا تغيّر أي شيء
function previewDecorDuplicates() {
  const db = readDb();
  const plans = planDecorDuplicates(db.decorInvoices);
  if (plans.length === 0) {
    Logger.log('لا توجد فواتير ديكور مكررة.');
    return;
  }
  let removeCount = 0;
  plans.forEach(function (p, i) {
    Logger.log('=== المجموعة ' + (i + 1) + ' | الرقم المدني: ' + p.keep.civilId +
               ' | ' + p.all.length + ' نسخ ===');
    Logger.log('تبقى:  ' + describeInvoice(p.keep));
    p.remove.forEach(function (r) { Logger.log('تُحذف: ' + describeInvoice(r)); });

    const paids = {};
    p.all.forEach(function (r) { paids[Number(r.paid) || 0] = true; });
    const paidList = Object.keys(paids);
    if (paidList.length > 1) {
      Logger.log('تنبيه: المدفوع يختلف بين النسخ (' + paidList.join(' / ') +
                 ')، راجعه قبل الحذف.');
    }
    removeCount += p.remove.length;
  });
  Logger.log('الخلاصة: ' + plans.length + ' مجموعة، ستُحذف ' + removeCount +
             ' نسخة من أصل ' + db.decorInvoices.length +
             ' فاتورة. لم يُحذف شيء بعد. إن وافقت شغّل removeDecorDuplicates.');
}

// الخطوة 2: تنفّذ الحذف فعلاً بعد أخذ نسخة احتياطية تلقائياً
function removeDecorDuplicates() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const db = readDb();
    const plans = planDecorDuplicates(db.decorInvoices);
    if (plans.length === 0) {
      Logger.log('لا توجد فواتير مكررة، لم يتغير شيء.');
      return;
    }
    const backupName = backupNow('before-dedupe');
    const ids = {};
    plans.forEach(function (p) {
      p.remove.forEach(function (r) { ids[r.id] = true; });
    });
    const before = db.decorInvoices.length;
    db.decorInvoices = db.decorInvoices.filter(function (inv) { return !ids[inv.id]; });
    writeDb(db);
    Logger.log('تم حذف ' + (before - db.decorInvoices.length) + ' نسخة مكررة، وبقي ' +
               db.decorInvoices.length + ' فاتورة. النسخة الاحتياطية قبل الحذف: ' + backupName);
  } finally {
    lock.releaseLock();
  }
}


// =====================================================================
// المرحلة 3: ترقيم الفواتير + الدفعات المتعددة
// شغّل migratePhase3 مرة واحدة بعد لصق هذا الملف (تأخذ نسخة احتياطية أولاً)
// =====================================================================
function migratePhase3() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const backupName = backupNow('before-phase3');
    const db = readDb();

    // ترقيم الفواتير القديمة حسب تاريخ إنشائها (الأقدم أولاً)
    const sorted = db.decorInvoices.slice().sort(function (a, b) {
      return String(a.date || '').localeCompare(String(b.date || ''));
    });
    let n = db.counters.invoice || 0;
    let numbered = 0;
    let converted = 0;
    sorted.forEach(function (inv) {
      if (!inv.number) {
        n++;
        inv.number = 'INV-' + String(n).padStart(4, '0');
        numbered++;
      }
      if (!Array.isArray(inv.payments)) {
        const paid = Number(inv.paid) || 0;
        inv.payments = paid > 0
          ? [{ id: Number(inv.id) || Date.now(), date: String(inv.date || '').slice(0, 10), amount: paid, note: 'دفعة سابقة' }]
          : [];
        converted++;
      }
    });
    db.counters.invoice = n;

    db.projects.forEach(function (p) {
      if (!Array.isArray(p.payments)) p.payments = [];
    });

    writeDb(db);
    Logger.log('تم: رُقّمت ' + numbered + ' فاتورة، وحُوّل المدفوع إلى دفعات في ' + converted +
               ' فاتورة. آخر رقم: ' + db.counters.invoice + '. النسخة الاحتياطية: ' + backupName);
  } finally {
    lock.releaseLock();
  }
}


// =====================================================================
// المرحلة 6: المرفقات (صور العقود والمخططات وملفات PDF)
// الملفات تُحفظ في مجلد Manarat_Files في Drive، ولا تُفتح إلا بجلسة صالحة وصلاحية القسم
// =====================================================================
const FILES_FOLDER_NAME = 'Manarat_Files';
const MAX_FILE_B64 = 6200000;           // نحو 4.5 ميغابايت بعد فك الترميز
const MAX_FILES_PER_RECORD = 20;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];

function getFilesFolder() {
  const it = DriveApp.getFoldersByName(FILES_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FILES_FOLDER_NAME);
}

// يتأكد أن محتوى الملف يطابق نوعه المعلن (لا نثق باسم الملف ولا نوعه من المتصفح)
function matchesMime(bytes, mime) {
  const b = function (i) { return (bytes[i] === undefined ? -1 : bytes[i] & 255); };
  if (mime === 'image/jpeg') return b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF;
  if (mime === 'image/png') return b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47;
  if (mime === 'image/gif') return b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x38;
  if (mime === 'image/webp') return b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 &&
                                    b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50;
  if (mime === 'application/pdf') return b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46;
  return false;
}

function findRecordForFile(db, perms, req) {
  const col = getCollection(req, perms);
  const rec = db[col.key].find(function (r) { return String(r.id) === String(req.recordId); });
  if (!rec) fail('not_found');
  rec.attachments = Array.isArray(rec.attachments) ? rec.attachments : [];
  return { col: col, rec: rec };
}

function doUploadFile(db, user, perms, req) {
  const found = findRecordForFile(db, perms, req);
  if (!perms.edit) fail('no_edit_permission');
  const rec = found.rec;
  if (rec.attachments.length >= MAX_FILES_PER_RECORD) fail('too_many_files');

  const mime = String(req.mime || '');
  if (ALLOWED_MIME.indexOf(mime) < 0) fail('bad_file_type');
  const b64 = String(req.data || '');
  if (!b64) fail('bad_file_type');
  if (b64.length > MAX_FILE_B64) fail('file_too_large');

  let bytes;
  try {
    bytes = Utilities.base64Decode(b64);
  } catch (e) {
    fail('bad_file_type');
  }
  if (!matchesMime(bytes, mime)) fail('bad_file_type');

  const safeName = String(req.name || 'file').replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80);
  const blob = Utilities.newBlob(bytes, mime, rec.id + '_' + Date.now() + '_' + safeName);
  const file = getFilesFolder().createFile(blob);

  rec.attachments.push({
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    name: safeName,
    mime: mime,
    size: bytes.length,
    fileId: file.getId(),
    date: Utilities.formatDate(new Date(), BACKUP_TIMEZONE, 'yyyy-MM-dd'),
    by: user.username
  });
  addLog(db, user, 'رفع مرفق', found.col.label, rec.id, recordName(rec) + ' / ' + safeName);
  writeDb(db);
  return { ok: true, data: buildData(db, user) };
}

function doGetFile(db, user, perms, req) {
  const found = findRecordForFile(db, perms, req);
  const att = found.rec.attachments.find(function (a) { return String(a.id) === String(req.attId); });
  if (!att) fail('not_found');
  let blob;
  try {
    blob = DriveApp.getFileById(att.fileId).getBlob();
  } catch (e) {
    fail('not_found');
  }
  return { ok: true, name: att.name, mime: att.mime, data: Utilities.base64Encode(blob.getBytes()) };
}

function doDeleteFile(db, user, perms, req) {
  const found = findRecordForFile(db, perms, req);
  if (!perms.delete) fail('no_delete_permission');
  const rec = found.rec;
  const att = rec.attachments.find(function (a) { return String(a.id) === String(req.attId); });
  if (!att) fail('not_found');
  rec.attachments = rec.attachments.filter(function (a) { return a !== att; });
  try { DriveApp.getFileById(att.fileId).setTrashed(true); } catch (e) {}
  addLog(db, user, 'حذف مرفق', found.col.label, rec.id, recordName(rec) + ' / ' + att.name);
  writeDb(db);
  return { ok: true, data: buildData(db, user) };
}
