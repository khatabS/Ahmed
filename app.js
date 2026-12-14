const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxx5y5o7oZC9krmQn1WWm9kzRevoaHHdBOz_ssmY8wo6sXnD8GTurd1LhljbwjaCWz2/exec";

let currentLang = localStorage.getItem('app_lang') || 'ar';
let authToken = localStorage.getItem('app_token') || '';

const translations = {
    ar: {
        appTitle: "نظام إدارة المقاولات والديكور المتكامل",
        loginSubtitle: "تسجيل الدخول للنظام الإداري",
        usernameLabel: "البريد الإلكتروني أو اسم المستخدم",
        passwordLabel: "كلمة المرور",
        loginBtn: "تسجيل الدخول",
        reportsBtn: "التقارير",
        settingsBtn: "الإعدادات والمستخدمين",
        logoutBtn: "خروج",
        chooseSection: "اختر القسم للبدء",
        contractingSec: "مقاولات البناء",
        decorSec: "أعمال الديكور"
    },
    en: {
        appTitle: "Integrated Contracting & Decor Management System",
        loginSubtitle: "Login to Administrative System",
        usernameLabel: "Email or Username",
        passwordLabel: "Password",
        loginBtn: "Login",
        reportsBtn: "Reports",
        settingsBtn: "Settings & Users",
        logoutBtn: "Logout",
        chooseSection: "Choose Section to Start",
        contractingSec: "Building Contracting",
        decorSec: "Decor Works"
    }
};

const errorMessages = {
    invalid_credentials: ['بيانات الدخول غير صحيحة', 'Invalid credentials'],
    locked: ['تم قفل الحساب مؤقتاً لكثرة المحاولات، حاول بعد 10 دقائق', 'Account temporarily locked, try again in 10 minutes'],
    unauthorized: ['انتهت الجلسة، سجّل الدخول من جديد', 'Session expired, please log in again'],
    no_delete_permission: ['ليس لديك صلاحية الحذف', 'You do not have delete permission'],
    no_edit_permission: ['ليس لديك صلاحية التعديل', 'You do not have edit permission'],
    forbidden: ['غير مسموح لك بهذا الإجراء', 'Action not allowed'],
    user_exists: ['اسم المستخدم أو البريد موجود مسبقاً', 'Username or email already exists'],
    invalid_user_data: ['أدخل اسم مستخدم وكلمة مرور من 6 أحرف على الأقل', 'Enter a username and a password of at least 6 characters'],
    weak_password: ['كلمة المرور يجب أن تكون 6 أحرف على الأقل', 'Password must be at least 6 characters'],
    logo_too_large: ['حجم الشعار كبير، اختر صورة أصغر', 'Logo is too large, choose a smaller image'],
    cannot_delete_admin: ['لا يمكن حذف حساب الأدمن', 'Cannot delete the admin account'],
    not_found: ['العنصر غير موجود', 'Not found'],
    invalid_record: ['بيانات السجل غير صالحة', 'Invalid record data'],
    record_too_large: ['حجم السجل كبير جداً', 'Record is too large'],
    bad_request: ['طلب غير صالح', 'Bad request'],
    file_too_large: ['حجم الملف كبير (الحد الأقصى 4 ميغابايت)', 'File is too large (max 4 MB)'],
    bad_file_type: ['نوع الملف غير مسموح (صور أو PDF فقط)', 'File type not allowed (images or PDF only)'],
    too_many_files: ['وصلت للحد الأقصى من المرفقات (20 ملفاً)', 'Attachment limit reached (20 files)'],
    unknown_action: ['الصفحة قديمة، حدّثها (Ctrl+F5)', 'Page is outdated, please reload'],
    network: ['تعذر الاتصال بالخادم، تحقق من الإنترنت', 'Cannot reach the server, check your connection'],
    server_error: ['خطأ في الخادم، حاول مرة أخرى', 'Server error, please try again']
};

let dbData = { companyName: "منارة وادي العين", logo: "", projects: [], decorInvoices: [], users: [] };
let currentUser = null;
let activeProjectId = null;
let activeDecorProjectId = null;
let currentDecorItems = [];
let saveChain = Promise.resolve();

const $ = (id) => document.getElementById(id);
const tr = (ar, en) => currentLang === 'ar' ? ar : en;

// تنظيف النصوص قبل إدراجها في الصفحة (منع XSS)
function esc(v) {
    return String(v === undefined || v === null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function num(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }
function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
const VAT_RATE = 5;
const STATUS_LIST = [['new', 'جديد', 'New'], ['inprogress', 'قيد التنفيذ', 'In progress'], ['completed', 'مكتمل', 'Completed']];
const CATEGORY_LIST = [['materials', 'مواد', 'Materials'], ['labor', 'عمالة', 'Labor'], ['subcontractor', 'مقاول باطن', 'Subcontractor'], ['transport', 'نقل', 'Transport'], ['other', 'أخرى', 'Other']];
function catLabel(c) { const f = CATEGORY_LIST.find(x => x[0] === c) || CATEGORY_LIST[0]; return tr(f[1], f[2]); }
function categorySummaryHtml(list) {
    const t = {};
    (list || []).forEach(e => {
        const c = CATEGORY_LIST.some(x => x[0] === e.category) ? e.category : 'materials';
        t[c] = (t[c] || 0) + num(e.cost);
    });
    return CATEGORY_LIST.filter(c => t[c[0]]).map(c =>
        `<span class="badge bg-light text-dark border me-1">${esc(tr(c[1], c[2]))}: ${fmt(t[c[0]])} OMR</span>`).join(' ');
}
function round3(n) { return Math.round(n * 1000) / 1000; }
function fmt(n) { return String(round3(n)); }
function sumPayments(list) { return round3((list || []).reduce((s, p) => s + num(p.amount), 0)); }
// إجمالي الفاتورة: المجموع قبل الضريبة + الضريبة (إن وُجدت)
function decorTotals(inv) {
    const items = Array.isArray(inv.items) ? inv.items : [];
    const subtotal = round3(items.reduce((s, it) => s + (num(it.total) || num(it.qty) * num(it.price)), 0));
    const rate = num(inv.vatRate) === VAT_RATE ? VAT_RATE : 0;
    const vat = round3(subtotal * rate / 100);
    return { subtotal: subtotal, rate: rate, vat: vat, total: round3(subtotal + vat) };
}
function statusOf(rec) { return rec && STATUS_LIST.some(s => s[0] === rec.status) ? rec.status : 'new'; }
function statusSelectHtml(collection, rec) {
    const cur = statusOf(rec);
    const opts = STATUS_LIST.map(s => `<option value="${s[0]}" ${s[0] === cur ? 'selected' : ''}>${tr(s[1], s[2])}</option>`).join('');
    return `<select class="form-select form-select-sm mb-2" onchange="setRecordStatus('${collection}', ${Number(rec.id)}, this.value)">${opts}</select>`;
}
function isUnpaid(rec, remaining) { return statusOf(rec) === 'completed' && remaining > 0.0005; }
function unpaidBadge(rec, remaining) {
    return isUnpaid(rec, remaining) ? '<span class="badge bg-danger mb-2 d-inline-block">متأخر السداد</span>' : '';
}
function matchesStatusFilter(rec, filter, remaining) {
    if (!filter) return true;
    if (filter === 'unpaid') return isUnpaid(rec, remaining);
    return statusOf(rec) === filter;
}
function setRecordStatus(collection, id, value) {
    if (!need('edit')) { refreshViews(); return; }
    const list = collection === 'projects' ? dbData.projects : dbData.decorInvoices;
    const rec = list.find(r => r.id == id);
    if (!rec) return;
    rec.status = value;
    refreshViews();
    saveRecord(collection, rec);
}
// الفواتير القديمة بلا دفعات: يُعامل مدفوعها كدفعة واحدة سابقة
function getPayments(inv) {
    if (Array.isArray(inv.payments)) return inv.payments;
    const paid = num(inv.paid);
    return paid > 0 ? [{ id: Number(inv.id), date: String(inv.date || '').slice(0, 10), amount: paid, note: 'دفعة سابقة' }] : [];
}
function lockDecPaid(locked) {
    const el = $('decPaid');
    if (!el) return;
    el.readOnly = locked;
    $('decPaidHint').innerText = locked ? tr('الدفعات تُدار من صفحة تفاصيل المشروع', 'Payments are managed in the project details page') : '';
}
function errorText(code) {
    const m = errorMessages[code] || errorMessages.server_error;
    return currentLang === 'ar' ? m[0] : m[1];
}
function can(perm) { return !!(currentUser && currentUser.perms && currentUser.perms[perm]); }
function need(perm) {
    if (can(perm)) return true;
    alert(errorText(perm === 'delete' ? 'no_delete_permission' : 'no_edit_permission'));
    return false;
}

// ===== الاتصال بالخادم =====
async function api(action, payload) {
    const body = JSON.stringify(Object.assign({ action: action, token: authToken }, payload || {}));
    let res;
    try {
        const r = await fetch(SCRIPT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: body,
            redirect: 'follow'
        });
        res = await r.json();
    } catch (e) {
        return { ok: false, error: 'network' };
    }
    if (!res.ok && res.error === 'unauthorized' && action !== 'login' && action !== 'load') {
        alert(errorText('unauthorized'));
        clearSession();
    }
    return res;
}

function applyServerData(data) {
    if (!data) return;
    dbData.companyName = data.companyName || dbData.companyName;
    dbData.logo = data.logo || '';
    dbData.stamp = data.stamp || '';
    dbData.projects = Array.isArray(data.projects) ? data.projects : [];
    dbData.decorInvoices = Array.isArray(data.decorInvoices) ? data.decorInvoices : [];
    dbData.users = Array.isArray(data.users) ? data.users : [];
}

function setSync(state) {
    const el = $('syncStatus');
    if (!el) return;
    if (state === 'saving') el.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i> ' + tr('جاري الحفظ...', 'Saving...');
    else if (state === 'loading') el.innerHTML = '<i class="fas fa-spinner fa-spin me-1"></i> ' + tr('جاري المزامنة...', 'Syncing...');
    else if (state === 'err') el.innerHTML = '<i class="fas fa-exclamation-triangle me-1"></i> ' + tr('خطأ في الاتصال', 'Connection error');
    else el.innerHTML = '<i class="fas fa-check-circle me-1"></i> ' + tr('متصل ومحدث', 'Connected & Synced');
}

function setRefreshLoading(on) {
    ['refreshProjectsBtn', 'refreshDecorBtn'].forEach(id => {
        const btn = $(id);
        if (!btn) return;
        btn.disabled = on;
        btn.innerHTML = '<i class="fas fa-sync ' + (on ? 'fa-spin ' : '') + 'me-1"></i> ' +
            (on ? tr('جاري التحديث...', 'Updating...') : tr('تحديث', 'Refresh'));
    });
}

async function loadFromServer(silent) {
    if (!silent) { setSync('loading'); setRefreshLoading(true); }
    const res = await api('load');
    if (!silent) setRefreshLoading(false);
    if (res.ok) {
        if (silent && pendingOps > 0) return true;
        currentUser = res.user;
        applyServerData(res.data);
        refreshViews();
        setSync('ok');
        return true;
    }
    setSync('err');
    const dbg = $('contractingDebugInfo');
    if (dbg) dbg.textContent = errorText(res.error);
    if (res.error === 'unauthorized') clearSession();
    return false;
}

let pendingOps = 0;
function queueOp(action, payload) {
    pendingOps++;
    setSync('saving');
    saveChain = saveChain.then(async () => {
        const res = await api(action, payload);
        pendingOps--;
        if (res.ok) {
            if (pendingOps === 0) { applyServerData(res.data); refreshViews(); setSync('ok'); }
        } else {
            setSync('err');
            alert(errorText(res.error));
            if (res.error !== 'unauthorized' && pendingOps === 0) await loadFromServer(true);
        }
    });
    return saveChain;
}
function saveRecord(collection, record) { return queueOp('upsert', { collection: collection, record: record }); }
function removeRecord(collection, id) { return queueOp('remove', { collection: collection, id: id }); }

function refreshViews() {
    filterProjects();
    const ds = $('searchDecorInput');
    renderDecorProjectsList(ds ? ds.value.toLowerCase() : '');
    if (activeProjectId && $('projectDetailsPage').classList.contains('active')) renderProjectStats();
    if (activeDecorProjectId && $('decorProjectDetailsPage').classList.contains('active')) renderDecorProjectDetailsStats();
    renderLogo();
    renderCompanyTitles();
    renderUsersList();
    populatePasswordUserSelect();
    applyUserPermissions();
    renderDashboard();
}

// ===== بدء التشغيل =====
document.addEventListener("DOMContentLoaded", function () {
    applyLanguage(currentLang);
    $('loginUsername').value = '';
    $('loginPassword').value = '';

    const on = (id, fn, ev) => { const el = $(id); if (el) el[ev || 'onclick'] = fn; };

    on('loginSubmitBtn', doLogin);
    on('loginPassword', (e) => { if (e.key === 'Enter') doLogin(); }, 'onkeydown');
    on('logoutBtn', doLogout);
    on('goToContracting', () => showPage('contractingPage'));
    on('goToDecor', () => showPage('decorPage'));
    on('adminReportsBtn', () => showPage('reportsPage'));
    on('adminUsersBtn', () => showPage('usersManagementPage'));
    document.querySelectorAll('.lang-toggle-btn').forEach(btn => { btn.onclick = toggleLanguage; });

    on('backToMainFromReports', () => showPage('mainPage'));
    on('backToMainFromSettings', () => showPage('mainPage'));
    on('backToMainFromContracting', () => showPage('mainPage'));
    on('backToContractingFromDetails', () => showPage('contractingPage'));
    on('backToMainFromDecor', () => showPage('mainPage'));
    on('backToDecorFromDetails', () => showPage('decorPage'));

    on('goToDecorInvoiceViewBtn', function () {
        if (activeDecorProjectId) loadDecorInvoiceToEditor(activeDecorProjectId);
        showPage('decorPage');
        const invSec = $('decorInvoiceSection');
        if (invSec) invSec.scrollIntoView({ behavior: 'smooth' });
    });

    on('applyReportFilter', generateReports);
    on('reportPeriodType', handlePeriodTypeChange, 'onchange');
    on('saveCompanyNameBtn', saveCompanyName);
    on('updatePasswordBtn', updateUserPassword);
    on('logoInput', previewAndSaveLogo, 'onchange');
    on('removeLogoBtn', removeLogo);
    on('saveNewUserBtn', addNewUser);
    on('searchProjectInput', filterProjects, 'onkeyup');
    on('refreshProjectsBtn', () => loadFromServer(false));
    on('refreshDecorBtn', () => loadFromServer(false));
    on('saveNewDecorProjectBtn', saveNewDecorProjectFromModal);
    on('saveDecorDetailItemBtn', addDecorDetailItemFromModal);
    on('searchDecorDetailItemInput', filterDecorDetailItems, 'onkeyup');
    on('addDecPaymentBtn', addDecorPayment);
    on('decDetailVat', toggleDecorVat, 'onchange');
    on('decVat', () => generateDecorInvoice(true), 'onchange');
    on('decStamp', () => generateDecorInvoice(true), 'onchange');
    on('stampInput', previewAndSaveStamp, 'onchange');
    on('removeStampBtn', removeStamp);
    on('projectStatusFilter', filterProjects, 'onchange');
    on('addProjPaymentBtn', addProjectPayment);
    on('saveDecorExpenseBtn', addDecorExpense);
    on('exportReportBtn', exportReportCsv);
    on('overdueOnlyCompleted', renderDashboard, 'onchange');
    on('myPasswordBtn', openMyPassword);
    on('backupNowBtn', createBackupNow);
    on('mpSaveBtn', saveMyPassword);
    on('projUploadBtn', () => uploadAttachment('projects'));
    on('decUploadBtn', () => uploadAttachment('decor'));
    on('saveDecDetailNotesBtn', saveDecorDetailNotes);
    on('saveProjectBtn', saveProject);
    on('searchMaterialInput', filterMaterials, 'onkeyup');
    on('saveMaterialBtn', addNewMaterial);
    on('addDecorItemBtn', addDecorItem);
    on('updateDecorInvoiceBtn', () => generateDecorInvoice(false));
    on('decPaid', () => generateDecorInvoice(true), 'oninput');
    on('sendWhatsAppBtn', sendWhatsApp);
    on('sharePdfBtn', startSharePdf);
    on('sharePdfNativeBtn', sharePdfNative);
    on('sharePdfDownloadBtn', downloadPdf);
    on('sharePdfWhatsappBtn', openWhatsappChat);
    on('fpSaveBtn', saveForcedPassword);
    on('fpLogoutBtn', doLogout);
    on('refreshLogBtn', loadActivityLog);

    // تحديث هادئ كل 90 ثانية ليرى المستخدم تعديلات غيره
    setInterval(() => {
        if (authToken && currentUser && pendingOps === 0 && !document.hidden &&
            !document.querySelector('.modal.show')) loadFromServer(true);
    }, 90000);

    initSession();
});

async function initSession() {
    if (!authToken) { showPage('loginPage'); return; }
    const ok = await loadFromServer();
    if (ok) startSession(); else showPage('loginPage');
}

function startSession() {
    applyUserPermissions();
    renderLogo();
    renderCompanyTitles();
    showPage('mainPage');
    if (currentUser && currentUser.mustChange) {
        ['fpOld', 'fpNew', 'fpConfirm'].forEach(id => { $(id).value = ''; });
        bootstrap.Modal.getOrCreateInstance($('forcePassModal')).show();
    }
}

function clearSession() {
    authToken = '';
    localStorage.removeItem('app_token');
    currentUser = null;
    dbData.projects = []; dbData.decorInvoices = []; dbData.users = [];
    const m = bootstrap.Modal.getInstance($('forcePassModal'));
    if (m) m.hide();
    showPage('loginPage');
}

async function doLogin() {
    const u = $('loginUsername').value.trim();
    const p = $('loginPassword').value;
    if (!u || !p) {
        alert(tr('يرجى إدخال البريد الإلكتروني أو اسم المستخدم وكلمة المرور', 'Please enter email/username and password'));
        return;
    }
    const btn = $('loginSubmitBtn');
    btn.disabled = true;
    const res = await api('login', { username: u, password: p });
    btn.disabled = false;
    if (!res.ok) { alert(errorText(res.error)); return; }
    authToken = res.token;
    localStorage.setItem('app_token', authToken);
    currentUser = res.user;
    applyServerData(res.data);
    $('loginPassword').value = '';
    refreshViews();
    startSession();
}

async function doLogout() {
    if (authToken) await api('logout');
    clearSession();
    $('loginUsername').value = '';
    $('loginPassword').value = '';
}

async function saveForcedPassword() {
    const oldP = $('fpOld').value;
    const newP = $('fpNew').value;
    const conf = $('fpConfirm').value;
    if (newP.length < 6) { alert(errorText('weak_password')); return; }
    if (newP !== conf) { alert(tr('كلمة المرور وتأكيدها غير متطابقين', 'Passwords do not match')); return; }
    const res = await api('changePassword', { target: currentUser.username, oldPassword: oldP, newPassword: newP });
    if (!res.ok) { alert(errorText(res.error)); return; }
    currentUser.mustChange = false;
    bootstrap.Modal.getOrCreateInstance($('forcePassModal')).hide();
    alert(tr('تم تغيير كلمة المرور بنجاح', 'Password changed successfully'));
}

// ===== اللغة =====
function toggleLanguage() {
    currentLang = (currentLang === 'ar') ? 'en' : 'ar';
    localStorage.setItem('app_lang', currentLang);
    applyLanguage(currentLang);
    setRefreshLoading(false);
    refreshViews();
}

// ===== الترجمة الإنجليزية: قاموس + مراقب للصفحة (يعمل فقط عند اختيار English) =====
const EN_DICT = {"نظام إدارة المقاولات والديكور المتكامل": "Integrated Contracting & Decor Management System", "تسجيل الدخول للنظام الإداري": "Login to Administrative System", "البريد الإلكتروني أو اسم المستخدم": "Email or Username", "كلمة المرور": "Password", "تسجيل الدخول": "Login", "متصل": "Connected", "التقارير": "Reports", "الإعدادات والمستخدمين": "Settings & Users", "كلمة مروري": "My Password", "خروج": "Logout", "اختر القسم للبدء": "Choose Section to Start", "مقاولات البناء": "Building Contracting", "أعمال الديكور": "Decor Works", "المستحق على العملاء": "Due from Clients", "مقبوض هذا الشهر": "Collected This Month", "مصروف هذا الشهر": "Spent This Month", "مشاريع غير مكتملة": "Incomplete Projects", "المستحقات على العملاء": "Amounts Due from Clients", "المشاريع المكتملة فقط": "Completed projects only", "مشاريع المقاولات تظهر هنا بعد تسجيل أول دفعة لها.": "Contracting projects appear here after their first payment is recorded.", "التقارير المالية والإحصائيات": "Financial Reports & Statistics", "الرئيسية": "Home", "خيارات فلترة التقرير": "Report Filters", "نوع التقرير": "Report Type", "الشامل (الكل)": "Comprehensive (All)", "تقرير يومي": "Daily Report", "تقرير أسبوعي": "Weekly Report", "تقرير شهري": "Monthly Report", "تقرير سنوي": "Yearly Report", "تحديد تاريخ مخصص": "Custom Date Range", "من تاريخ": "From Date", "إلى تاريخ": "To Date", "العميل (اختياري)": "Client (optional)", "تطبيق الفلترة وعرض التقرير": "Apply Filter & Show Report", "تقرير الأداء المالي الشامل": "Comprehensive Financial Performance Report", "تاريخ الاستخراج:": "Generated on:", "الفترة: الكل": "Period: All", "ملخص قسم المقاولات": "Contracting Summary", "إجمالي قيمة المشاريع": "Total Project Value", "إجمالي مصروفات المواد": "Total Material Expenses", "صافي المتبقي / الأرباح": "Net Remaining / Profit", "ملخص قسم الديكور": "Decor Summary", "إجمالي عقود الديكور": "Total Decor Contracts", "إجمالي المبالغ المحصلة": "Total Collected", "المبالغ المتبقية للتحصيل": "Remaining to Collect", "مصروفات الديكور": "Decor Expenses", "صافي ربح الديكور (قبل الضريبة)": "Decor Net Profit (before VAT)", "التدفق النقدي (حسب تواريخ الدفعات والمصروفات)": "Cash Flow (by payment and expense dates)", "إجمالي المقبوض": "Total Received", "إجمالي المصروف": "Total Spent", "صافي التدفق": "Net Cash Flow", "الحركة الشهرية": "Monthly Activity", "مقبوض": "Received", "مصروف": "Spent", "تفاصيل حسب العميل": "Details by Client", "النوع": "Type", "العميل / المشروع": "Client / Project", "الرقم المدني": "Civil ID", "الإجمالي": "Total", "المقبوض": "Received", "المصروفات": "Expenses", "المتبقي على العميل": "Remaining from Client", "تصدير Excel": "Export Excel", "طباعة التقرير": "Print Report", "إدارة النظام والمستخدمين": "System & Users Management", "هوية الشركة": "Company Identity", "اسم الشركة / المؤسسة": "Company / Organization Name", "حفظ الاسم": "Save Name", "شعار الشركة (يظهر في الترويسات والفواتير)": "Company Logo (shown in headers and invoices)", "لا يوجد شعار مخصص حالياً": "No custom logo yet", "حذف الشعار": "Remove Logo", "تعديل كلمة المرور": "Change Password", "الحساب المراد تعديله": "Account to edit", "كلمة المرور الجديدة (6 أحرف على الأقل)": "New password (at least 6 characters)", "تأكيد كلمة المرور الجديدة": "Confirm new password", "حفظ كلمة المرور الجديدة": "Save New Password", "النسخ الاحتياطي": "Backups", "إنشاء نسخة الآن": "Create Backup Now", "تُؤخذ نسخة تلقائية كل ليلة. الاسترجاع يستبدل كل البيانات الحالية.": "An automatic backup is taken every night. Restoring replaces all current data.", "إضافة مستخدم جديد وصلاحياته": "Add New User & Permissions", "الصلاحيات:": "Permissions:", "قسم المقاولات": "Contracting Section", "قسم الديكور": "Decor Section", "التعديل": "Edit", "الحذف": "Delete", "حفظ المستخدم": "Save User", "قائمة المستخدمين": "Users List", "المستخدم / البريد": "User / Email", "الدور": "Role", "الصلاحيات": "Permissions", "إجراء": "Action", "سجل النشاط (آخر 200 حدث)": "Activity Log (last 200 events)", "تحديث": "Refresh", "الوقت": "Time", "المستخدم": "User", "الإجراء": "Action", "الاسم": "Name", "قسم مقاولات البناء": "Building Contracting Section", "قائمة المشاريع": "Projects List", "كل الحالات": "All statuses", "جديد": "New", "قيد التنفيذ": "In progress", "مكتمل": "Completed", "متأخر السداد": "Overdue", "مشروع جديد": "New Project", "تفاصيل المشروع": "Project Details", "رجوع للمشاريع": "Back to Projects", "إجمالي القيمة": "Total Value", "إجمالي المصروفات": "Total Expenses", "المبلغ المتبقي": "Remaining Amount", "الدفعات المستلمة من العميل": "Payments Received from Client", "المستلم:": "Received:", "المتبقي على العميل:": "Remaining from client:", "إضافة دفعة": "Add Payment", "التاريخ": "Date", "المبلغ": "Amount", "ملاحظة": "Note", "مصروفات المشروع (مواد وعمالة ومقاولون)": "Project Expenses (materials, labor, subcontractors)", "إضافة مصروف": "Add Expense", "البيان": "Description", "الفئة": "Category", "القيمة": "Value", "المرفقات (صور العقود والمخططات وملفات PDF)": "Attachments (contract photos, drawings, PDF files)", "رفع": "Upload", "الحد الأقصى 4 ميغابايت للملف، والصور تُضغط تلقائياً.": "Max 4 MB per file; images are compressed automatically.", "قسم أعمال الديكور": "Decor Works Section", "قائمة مشاريع الديكور": "Decor Projects List", "إضافة فاتورة": "Add Invoice", "تفاصيل فاتورة الديكور": "Decor Invoice Details", "اسم العميل / المشروع": "Client / Project Name", "الرقم المدني (إلزامي) *": "Civil ID (required) *", "رقم الهاتف / الواتساب": "Phone / WhatsApp Number", "المبلغ المدفوع مقدمًا": "Advance Payment", "إضافة بنود الخدمة / المواد": "Add Service / Material Items", "إضافة البند للجدول": "Add Item to Table", "المادة": "Item", "الكمية": "Qty", "السعر": "Price", "المجموع": "Total", "ملاحظات وشروط": "Notes & Terms", "إضافة ضريبة القيمة المضافة (5%)": "Add VAT (5%)", "تحديث الفاتورة وتأكيد الحفظ": "Update Invoice & Confirm Save", "التاريخ:": "Date:", "العميل:": "Client:", "الرقم المدني:": "Civil ID:", "الهاتف:": "Phone:", "اسم المادة / الخدمة": "Item / Service", "سعر الوحدة": "Unit Price", "لم يتم إضافة أي بنود بعد.": "No items added yet.", "الإجمالي الكلي:": "Grand Total:", "المبلغ المدفوع:": "Amount Paid:", "المبلغ المتبقي:": "Remaining Amount:", "ملاحظات وشروط:": "Notes & Terms:", "إرسال عبر الواتساب": "Send via WhatsApp", "طباعة / حفظ PDF": "Print / Save PDF", "تفاصيل مشروع الديكور": "Decor Project Details", "الفاتورة والطباعة": "Invoice & Print", "رجوع لمشاريع الديكور": "Back to Decor Projects", "إجمالي قيمة المشروع": "Total Project Value", "المبلغ المدفوع": "Amount Paid", "مصروفات المشروع": "Project Expenses", "صافي الربح (قبل الضريبة)": "Net Profit (before VAT)", "الدفعات المستلمة": "Payments Received", "ملاحظات المشروع": "Project Notes", "حفظ": "Save", "ضريبة القيمة المضافة (5%)": "VAT (5%)", "جدول البنود والمواد والخدمات": "Items, Materials & Services Table", "إضافة بند / مادة": "Add Item / Material", "تغيير كلمة مروري": "Change My Password", "كلمة المرور الحالية": "Current password", "يجب تغيير كلمة المرور": "Password Change Required", "لأسباب أمنية، غيّر كلمة المرور المؤقتة قبل المتابعة.": "For security, change the temporary password before continuing.", "حفظ ومتابعة": "Save & Continue", "تسجيل الخروج": "Logout", "إضافة بند / مادة لمشروع الديكور": "Add Item / Material to Decor Project", "تعديل البند": "Edit Item", "اسم المادة أو الخدمة": "Item or service name", "سعر الوحدة (OMR)": "Unit price (OMR)", "حفظ البند سحابياً": "Save Item to Cloud", "إضافة مصروف لمشروع الديكور": "Add Expense to Decor Project", "مواد": "Materials", "عمالة": "Labor", "مقاول باطن": "Subcontractor", "نقل": "Transport", "أخرى": "Other", "القيمة (OMR)": "Value (OMR)", "حفظ المصروف": "Save Expense", "إضافة فاتورة / مشروع ديكور جديد": "Add New Decor Invoice / Project", "حالة المشروع": "Project Status", "حفظ وإضافة للقائمة": "Save & Add to List", "مشروع مقاولات جديد": "New Contracting Project", "اسم المشروع / العميل": "Project / Client Name", "رقم الهاتف": "Phone Number", "القيمة الإجمالية للمشروع": "Total Project Value", "حفظ المشروع سحابياً": "Save Project to Cloud", "إضافة مصروف جديد": "Add New Expense", "حفظ المادة سحابياً": "Save to Cloud", "تعديل المشروع": "Edit Project", "لا توجد مرفقات.": "No attachments.", "مكتمل وغير مسدّد": "Completed & unpaid", "تذكير": "Remind", "لا توجد مستحقات حالياً.": "No amounts due right now.", "لا توجد أحداث بعد.": "No events yet.", "لا توجد بنود أو مواد مضافة لهذا المشروع بعد.": "No items or materials added to this project yet.", "لا توجد مصروفات مسجلة.": "No expenses recorded.", "لا توجد دفعات مسجلة.": "No payments recorded.", "لا توجد مشاريع أو فواتير ديكور مسجلة.": "No decor projects or invoices recorded.", "التفاصيل والبنود": "Details & Items", "الفاتورة": "Invoice", "لا توجد حركات في هذه الفترة.": "No activity in this period.", "لا توجد بيانات مطابقة.": "No matching data.", "لا توجد مشاريع مقاولات مسجلة حالياً.": "No contracting projects recorded yet.", "فتح المشروع والمواد": "Open Project & Materials", "دفعة سابقة": "Previous payment", "دفعة مقدمة": "Advance payment", "إضافة": "Add", "تعديل": "Edit", "حذف": "Delete", "رفع مرفق": "Upload attachment", "حذف مرفق": "Delete attachment", "مشروع مقاولات": "Contracting project", "فاتورة ديكور": "Decor invoice", "مستخدم": "User", "استرجاع": "Restore", "نسخة احتياطية": "Backup", "تغيير كلمة المرور": "Password change", "أدخل البريد الإلكتروني أو اسم المستخدم": "Enter email or username", "أدخل كلمة المرور هنا": "Enter password here", "الاسم أو الرقم المدني": "Name or Civil ID", "أدخل كلمة المرور الجديدة": "Enter new password", "أعد إدخال كلمة المرور": "Re-enter password", "اسم المستخدم": "Username", "البريد الإلكتروني (اختياري)": "Email (optional)", "كلمة المرور (6 أحرف على الأقل)": "Password (at least 6 characters)", "بحث باسم المشروع، الرقم المدني، أو الهاتف...": "Search by project name, Civil ID, or phone...", "ملاحظة (اختياري)": "Note (optional)", "بحث في المصروفات...": "Search expenses...", "🔍 الاسم، الرقم المدني، الهاتف، رقم الفاتورة...": "🔍 Name, Civil ID, phone, invoice no...", "أدخل الرقم المدني إجبارياً": "Enter the Civil ID (required)", "اسم المادة/الخدمة (مثال: تركيب جيبسون بورد)": "Item/service name (e.g. gypsum board installation)", "الكمية (مثال: 35)": "Qty (e.g. 35)", "ملاحظات وشروط المشروع...": "Project notes and terms...", "بحث باسم البند أو المادة...": "Search by item or material name...", "مثال: تركيب جيبسون بورد": "e.g. gypsum board installation", "مثال: 35": "e.g. 35", "مثال: 4.5": "e.g. 4.5", "مثال: أجرة نجار": "e.g. carpenter wages", "أدخل اسم العميل أو مشروع الديكور": "Enter client or decor project name", "ملاحظات إضافية...": "Additional notes...", "أدخل رقم الهاتف": "Enter phone number", "تعديل المصروف": "Edit Expense", "ختم الشركة (يظهر في الفاتورة)": "Company Stamp (shown on the invoice)", "لا يوجد ختم حالياً": "No stamp yet", "حذف الختم": "Remove Stamp", "إضافة ختم الشركة على الفاتورة": "Add the company stamp to the invoice", "صورة واضحة للختم على ورقة بيضاء أو PNG شفاف؛ تُزال الخلفية البيضاء تلقائياً. يظهر الختم فقط لمن يملك صلاحية قسم الديكور.": "A clear photo of the stamp on white paper, or a transparent PNG; the white background is removed automatically. The stamp is only visible to users with Decor section access.", "إرسال الفاتورة PDF": "Send Invoice PDF", "الفاتورة جاهزة": "Invoice Ready", "مشاركة (واتساب وغيره)": "Share (WhatsApp & more)", "تنزيل ملف PDF": "Download PDF", "فتح محادثة واتساب مع العميل": "Open WhatsApp chat with client", "للإرسال من الكمبيوتر: نزّل الملف أولاً، ثم افتح محادثة العميل واسحب الملف إليها.": "On a computer: download the file first, then open the client chat and drag the file into it.", "الختم والتوقيع / Stamp & Signature": "Stamp & Signature"};
const EN_TOKENS = [["(الرقم المدني:", "(Civil ID:"], ["مشروع ديكور:", "Decor project:"], ["المشروع:", "Project:"], ["المستلم من العميل:", "Received from client:"], ["(شامل الضريبة)", "(incl. VAT)"], ["الرقم المدني:", "Civil ID:"], ["الإجمالي:", "Total:"], ["المدفوع:", "Paid:"], ["المتبقي:", "Remaining:"], ["المصروفات:", "Expenses:"], ["الهاتف:", "Phone:"]];
const EN_PATTERNS = [["^مقاولات(?= · |$)", "Contracting"], ["^ديكور(?= · |$)", "Decor"]].map(p => [new RegExp(p[0]), p[1]]);
const AR_RE = /[\u0600-\u06FF]/;
const i18nOrig = new WeakMap();
const i18nDone = new WeakMap();
const i18nAttrOrig = new WeakMap();
let i18nObserver = null;

function enText(s) {
    const t = s.trim();
    if (!t) return s;
    if (Object.prototype.hasOwnProperty.call(EN_DICT, t)) return s.replace(t, () => EN_DICT[t]);
    let out = s;
    EN_TOKENS.forEach(p => { if (out.includes(p[0])) out = out.split(p[0]).join(p[1]); });
    EN_PATTERNS.forEach(p => { out = out.replace(p[0], p[1]); });
    return out;
}

function i18nTextNode(n) {
    const p = n.parentNode;
    if (p && (p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE' || p.nodeName === 'TEXTAREA')) return;
    const cur = n.nodeValue;
    if (i18nDone.get(n) === cur || !AR_RE.test(cur)) return;
    const t = enText(cur);
    if (t !== cur) { i18nOrig.set(n, cur); i18nDone.set(n, t); n.nodeValue = t; }
}

function i18nAttrs(el) {
    ['placeholder', 'title'].forEach(a => {
        const v = el.getAttribute(a);
        if (!v || !AR_RE.test(v)) return;
        const t = enText(v);
        if (t === v) return;
        const saved = i18nAttrOrig.get(el) || {};
        if (!saved[a]) saved[a] = v;
        i18nAttrOrig.set(el, saved);
        el.setAttribute(a, t);
    });
}

function i18nApply(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(i18nTextNode);
    if (root.nodeType === 1) {
        if (root.hasAttribute('placeholder') || root.hasAttribute('title')) i18nAttrs(root);
        root.querySelectorAll('[placeholder],[title]').forEach(i18nAttrs);
    }
}

function startI18n() {
    i18nApply(document.body);
    if (i18nObserver) return;
    i18nObserver = new MutationObserver(muts => {
        muts.forEach(m => {
            if (m.type === 'characterData') { i18nTextNode(m.target); return; }
            m.addedNodes.forEach(nd => {
                if (nd.nodeType === 3) i18nTextNode(nd);
                else if (nd.nodeType === 1) i18nApply(nd);
            });
        });
    });
    i18nObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
}

function stopI18n() {
    if (i18nObserver) { i18nObserver.disconnect(); i18nObserver = null; }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
        if (i18nOrig.has(n) && i18nDone.get(n) === n.nodeValue) n.nodeValue = i18nOrig.get(n);
    }
    document.querySelectorAll('[placeholder],[title]').forEach(el => {
        const saved = i18nAttrOrig.get(el);
        if (saved) Object.keys(saved).forEach(a => el.setAttribute(a, saved[a]));
    });
}

function applyLanguage(lang) {
    const htmlRoot = $('htmlRoot');
    const bootstrapCSS = $('bootstrapCSS');
    if (lang === 'en') {
        htmlRoot.setAttribute('lang', 'en');
        htmlRoot.setAttribute('dir', 'ltr');
        bootstrapCSS.href = "https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css";
        document.querySelectorAll('.lang-toggle-text').forEach(el => el.innerText = 'عربي');
    } else {
        htmlRoot.setAttribute('lang', 'ar');
        htmlRoot.setAttribute('dir', 'rtl');
        bootstrapCSS.href = "https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.rtl.min.css";
        document.querySelectorAll('.lang-toggle-text').forEach(el => el.innerText = 'English');
    }
    document.title = translations[lang].appTitle;
    if (lang === 'en') startI18n(); else stopI18n();
    const t = translations[lang];
    document.querySelectorAll('[data-lang]').forEach(el => {
        const key = el.getAttribute('data-lang');
        if (t[key]) el.innerText = t[key];
    });
}

// ===== التنقل =====
function showPage(pageId) {
    document.querySelectorAll('.page').forEach(page => page.classList.remove('active'));
    const target = $(pageId);
    if (target) target.classList.add('active');

    if (pageId === 'mainPage') renderDashboard();
    if (pageId === 'contractingPage') filterProjects();
    if (pageId === 'decorPage') renderDecorProjectsList();
    if (pageId === 'decorProjectDetailsPage') renderDecorProjectDetailsStats();
    if (pageId === 'usersManagementPage') { renderUsersList(); populatePasswordUserSelect(); loadActivityLog(); loadBackups(); }
    if (pageId === 'reportsPage') generateReports();
}

// ===== الصلاحيات والمستخدمون =====
function applyUserPermissions() {
    if (!currentUser) return;
    const isAdmin = currentUser.role === 'admin';
    const adminBtn = $('adminUsersBtn');
    const reportsBtn = $('adminReportsBtn');
    if (adminBtn) adminBtn.classList.toggle('d-none', !isAdmin);
    if (reportsBtn) reportsBtn.classList.toggle('d-none', !isAdmin);

    const navC = $('navContractingCard');
    const navD = $('navDecorCard');
    if (navC) navC.style.display = can('contracting') ? 'block' : 'none';
    if (navD) navD.style.display = can('decor') ? 'block' : 'none';
}

function populatePasswordUserSelect() {
    const select = $('changePassTargetUser');
    if (!select) return;
    select.innerHTML = '';
    (dbData.users || []).forEach(u => {
        const option = document.createElement('option');
        option.value = u.username;
        option.textContent = u.email ? `${u.username} (${u.email})` : u.username;
        if (currentUser && currentUser.username === u.username) option.selected = true;
        select.appendChild(option);
    });
}

async function updateUserPassword() {
    const target = $('changePassTargetUser').value;
    const newPass = $('newAccountPassword').value;
    const confirmPass = $('confirmAccountPassword').value;

    if (!newPass) { alert(tr('يرجى إدخال كلمة المرور الجديدة', 'Please enter a new password')); return; }
    if (newPass.length < 6) { alert(errorText('weak_password')); return; }
    if (newPass !== confirmPass) { alert(tr('كلمة المرور وتأكيدها غير متطابقين', 'Passwords do not match')); return; }

    const res = await api('changePassword', { target: target, newPassword: newPass });
    if (!res.ok) { alert(errorText(res.error)); return; }
    $('newAccountPassword').value = '';
    $('confirmAccountPassword').value = '';
    alert(tr('تم تحديث كلمة المرور وحفظها بنجاح', 'Password updated and saved successfully'));
}

async function addNewUser() {
    const username = $('newUsername').value.trim();
    const email = $('newUserEmail').value.trim();
    const password = $('newPassword').value;
    if (!username || password.length < 6) { alert(errorText('invalid_user_data')); return; }

    const res = await api('addUser', {
        username: username, email: email, password: password,
        perms: {
            contracting: $('permContracting').checked,
            decor: $('permDecor').checked,
            edit: $('permEdit').checked,
            delete: $('permDelete').checked
        }
    });
    if (!res.ok) { alert(errorText(res.error)); return; }
    applyServerData(res.data);
    renderUsersList();
    populatePasswordUserSelect();
    $('newUsername').value = '';
    $('newUserEmail').value = '';
    $('newPassword').value = '';
}

async function deleteUser(username) {
    if (!(await confirmBox(tr('هل أنت متأكد من حذف المستخدم؟ ', 'Are you sure you want to delete this user? ') + username))) return;
    const res = await api('deleteUser', { username: username });
    if (!res.ok) { alert(errorText(res.error)); return; }
    applyServerData(res.data);
    renderUsersList();
    populatePasswordUserSelect();
}

function renderUsersList() {
    const table = $('usersTableBody');
    if (!table) return;
    table.innerHTML = '';
    (dbData.users || []).forEach(u => {
        const p = u.perms || {};
        const badges = [
            p.contracting ? tr('مقاولات', 'Contracting') : '',
            p.decor ? tr('ديكور', 'Decor') : '',
            p.edit ? tr('تعديل', 'Edit') : '',
            p.delete ? tr('حذف', 'Delete') : ''
        ].filter(Boolean).map(b => `<span class="badge bg-light text-dark border me-1">${esc(b)}</span>`).join('');
        table.innerHTML += `
            <tr>
                <td class="fw-bold">${esc(u.username)}${u.email ? `<div class="small text-muted fw-normal">${esc(u.email)}</div>` : ''}</td>
                <td><span class="badge ${u.role === 'admin' ? 'bg-danger' : 'bg-secondary'}">${esc(u.role)}</span></td>
                <td class="small">${badges}</td>
                <td>${u.role !== 'admin' ? `<button type="button" class="btn btn-danger btn-sm" data-u="${esc(u.username)}" onclick="deleteUser(this.dataset.u)">${tr('حذف', 'Delete')}</button>` : '-'}</td>
            </tr>
        `;
    });
}

// ===== نافذة تأكيد منسقة بدل confirm =====
function confirmBox(message) {
    return new Promise(resolve => {
        const el = $('confirmModal');
        $('confirmMsg').textContent = message;
        $('confirmOkBtn').textContent = tr('تأكيد', 'Confirm');
        $('confirmCancelBtn').textContent = tr('إلغاء', 'Cancel');
        const modal = bootstrap.Modal.getOrCreateInstance(el);
        let result = false;
        const ok = $('confirmOkBtn');
        const onOk = () => { result = true; modal.hide(); };
        const onHidden = () => {
            ok.removeEventListener('click', onOk);
            el.removeEventListener('hidden.bs.modal', onHidden);
            resolve(result);
        };
        ok.addEventListener('click', onOk);
        el.addEventListener('hidden.bs.modal', onHidden);
        modal.show();
    });
}

// ===== النسخ الاحتياطي من الموقع (للأدمن) =====
async function loadBackups() {
    const box = $('backupList');
    if (!box || !currentUser || currentUser.role !== 'admin') return;
    const res = await api('listBackups');
    if (!res.ok) { box.innerHTML = '<div class="text-muted small">' + esc(errorText(res.error)) + '</div>'; return; }
    box.innerHTML = res.backups.length ? res.backups.map(n => {
        const m = n.match(/^manarat_db_(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})_(.+)\.json$/);
        const label = m ? m[1] + ' ' + m[2] + ':' + m[3] : n;
        const kind = m ? m[4] : '';
        return `<div class="d-flex justify-content-between align-items-center border rounded p-2 mb-1 small">
            <div><div class="fw-bold">${esc(label)}</div><div class="text-muted">${esc(kind)}</div></div>
            <button type="button" class="btn btn-sm btn-outline-danger" data-n="${esc(n)}" onclick="restoreBackupUi(this.dataset.n)">${tr('استرجاع', 'Restore')}</button>
        </div>`;
    }).join('') : '<div class="text-muted small">' + tr('لا توجد نسخ بعد.', 'No backups yet.') + '</div>';
}

async function createBackupNow() {
    const res = await api('backupNow');
    if (!res.ok) { alert(errorText(res.error)); return; }
    alert(tr('تم إنشاء نسخة احتياطية', 'Backup created successfully'));
    loadBackups();
}

async function restoreBackupUi(name) {
    if (!(await confirmBox(tr('سيتم استبدال كل البيانات الحالية بهذه النسخة (وتؤخذ نسخة من الوضع الحالي قبل ذلك). هل تريد المتابعة؟',
        'All current data will be replaced by this backup (a backup of the current state is taken first). Continue?')))) return;
    const res = await api('restoreBackup', { name: name });
    if (!res.ok) { alert(errorText(res.error)); return; }
    alert(tr('تم استرجاع النسخة بنجاح', 'Backup restored successfully'));
    await loadFromServer(false);
    loadBackups();
}

// ===== إشعارات منسقة بدل نوافذ alert =====
function notify(msg, kind) {
    const text = String(msg);
    const ok = /^(تم|✅)|successfully|saved|updated|changed/i.test(text);
    const el = document.createElement('div');
    el.className = 'toast align-items-center border-0 text-bg-' + (kind === 'info' ? 'primary' : (ok ? 'success' : 'danger'));
    el.setAttribute('role', 'alert');
    el.innerHTML = '<div class="d-flex"><div class="toast-body"></div><button type="button" class="btn-close btn-close-white m-auto me-2 ms-2" data-bs-dismiss="toast"></button></div>';
    el.querySelector('.toast-body').textContent = text;
    $('toastContainer').appendChild(el);
    el.addEventListener('hidden.bs.toast', () => el.remove());
    new bootstrap.Toast(el, { delay: ok ? 3500 : 6000 }).show();
}
window.alert = notify;

// ===== تغيير كلمة مرور المستخدم الحالي =====
function openMyPassword() {
    ['mpOld', 'mpNew', 'mpConfirm'].forEach(id => { $(id).value = ''; });
    bootstrap.Modal.getOrCreateInstance($('myPassModal')).show();
}

async function saveMyPassword() {
    const oldP = $('mpOld').value;
    const newP = $('mpNew').value;
    const conf = $('mpConfirm').value;
    if (!oldP) { alert(tr('أدخل كلمة المرور الحالية', 'Enter your current password')); return; }
    if (newP.length < 6) { alert(errorText('weak_password')); return; }
    if (newP !== conf) { alert(tr('كلمة المرور وتأكيدها غير متطابقين', 'Passwords do not match')); return; }
    const res = await api('changePassword', { target: currentUser.username, oldPassword: oldP, newPassword: newP });
    if (!res.ok) { alert(errorText(res.error)); return; }
    hideModal('myPassModal');
    alert(tr('تم تغيير كلمة المرور بنجاح', 'Password changed successfully'));
}

// ===== تعديل بند في فاتورة الديكور =====
function resetDecorItemModal() {
    $('editingDecorItemId').value = '';
    $('detailItemDesc').value = '';
    $('detailItemQty').value = '';
    $('detailItemPrice').value = '';
    $('decorItemModalTitle').innerText = 'إضافة بند / مادة لمشروع الديكور';
}

function openEditDecorItem(itemId) {
    if (!need('edit')) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    const it = project && Array.isArray(project.items) ? project.items.find(i => i.id == itemId) : null;
    if (!it) return;
    $('editingDecorItemId').value = it.id;
    $('detailItemDesc').value = it.desc;
    $('detailItemQty').value = it.qty;
    $('detailItemPrice').value = it.price;
    $('decorItemModalTitle').innerText = 'تعديل البند';
    bootstrap.Modal.getOrCreateInstance($('addDecorDetailItemModal')).show();
}

// ===== التحقق من الرقم المدني والهاتف (مع تحويل الأرقام العربية) =====
function normalizeDigits(s) {
    return String(s || '')
        .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
}

function checkIds(civilRaw, phoneRaw) {
    const civil = normalizeDigits(civilRaw).trim();
    const phone = normalizeDigits(phoneRaw).trim();
    if (!/^[0-9]{6,12}$/.test(civil)) {
        return { error: tr('⚠️ الرقم المدني يجب أن يكون أرقاماً فقط (من 6 إلى 12 رقماً)', '⚠️ Civil ID must be digits only (6 to 12 digits)') };
    }
    const digits = phone.replace(/[^0-9]/g, '');
    if (phone && phone !== '-' && (digits.length < 8 || digits.length > 15)) {
        return { error: tr('⚠️ رقم الهاتف غير صحيح (من 8 إلى 15 رقماً)', '⚠️ Invalid phone number (8 to 15 digits)') };
    }
    return { civil: civil, phone: phone };
}

// ===== المرفقات =====
function findRec(collection, id) {
    const list = collection === 'projects' ? dbData.projects : dbData.decorInvoices;
    return (list || []).find(r => r.id == id);
}

function fileToBase64(blob) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1]);
        r.onerror = reject;
        r.readAsDataURL(blob);
    });
}

// تصغير الصور قبل الرفع (أقصى بُعد 1600 بكسل) لتوفير الحجم والوقت
function compressImage(file, maxDim, quality) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const c = document.createElement('canvas');
            c.width = Math.round(img.width * scale);
            c.height = Math.round(img.height * scale);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            URL.revokeObjectURL(url);
            c.toBlob(b => b ? resolve(b) : reject(new Error('compress')), 'image/jpeg', quality);
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
        img.src = url;
    });
}

function renderAttachments(rec, elId, collection) {
    const el = $(elId);
    if (!el) return;
    const list = Array.isArray(rec.attachments) ? rec.attachments : [];
    el.innerHTML = list.length ? list.map(a => `
        <div class="d-flex align-items-center justify-content-between border rounded p-2 mb-1 gap-2">
            <div class="text-truncate">
                <i class="fas ${a.mime === 'application/pdf' ? 'fa-file-pdf text-danger' : 'fa-file-image text-primary'} me-2"></i>${esc(a.name)}
                <span class="small text-muted">(${Math.max(1, Math.round(num(a.size) / 1024))} KB · ${esc(a.date)})</span>
            </div>
            <div class="d-flex gap-1 flex-shrink-0">
                <button type="button" class="btn btn-sm btn-outline-primary" onclick="viewAttachment('${collection}', ${Number(rec.id)}, ${Number(a.id)})"><i class="fas fa-eye"></i></button>
                <button type="button" class="btn btn-sm btn-outline-danger" onclick="deleteAttachment('${collection}', ${Number(rec.id)}, ${Number(a.id)})"><i class="fas fa-trash"></i></button>
            </div>
        </div>`).join('') : '<div class="small text-muted">لا توجد مرفقات.</div>';
}

async function uploadAttachment(collection) {
    if (!need('edit')) return;
    const isProj = collection === 'projects';
    const input = $(isProj ? 'projFileInput' : 'decFileInput');
    const btn = $(isProj ? 'projUploadBtn' : 'decUploadBtn');
    const rec = findRec(collection, isProj ? activeProjectId : activeDecorProjectId);
    const file = input.files[0];
    if (!rec || !file) { alert(tr('اختر ملفاً أولاً', 'Choose a file first')); return; }

    let blob = file, mime = file.type, name = file.name;
    try {
        if (/^image\/(jpeg|png|webp|gif)$/.test(mime)) {
            blob = await compressImage(file, 1600, 0.8);
            mime = 'image/jpeg';
            name = name.replace(/\.[^.]+$/, '') + '.jpg';
        } else if (mime !== 'application/pdf') {
            alert(errorText('bad_file_type'));
            return;
        }
        if (blob.size > 4 * 1024 * 1024) { alert(errorText('file_too_large')); return; }

        btn.disabled = true;
        notify(tr('جاري رفع الملف...', 'Uploading...'), 'info');
        const before = (rec.attachments || []).length;
        const data = await fileToBase64(blob);
        await queueOp('uploadFile', { collection: collection, recordId: rec.id, name: name, mime: mime, data: data });
        input.value = '';
        const after = findRec(collection, rec.id);
        if (after && (after.attachments || []).length > before) notify(tr('تم رفع الملف بنجاح', 'File uploaded successfully'));
    } catch (e) {
        alert(tr('تعذر رفع الملف', 'Could not upload the file'));
    } finally {
        btn.disabled = false;
    }
}

async function viewAttachment(collection, recordId, attId) {
    const w = window.open('', '_blank'); // يُفتح فوراً حتى لا يمنعه المتصفح
    const res = await api('getFile', { collection: collection, recordId: recordId, attId: attId });
    if (!res.ok) { if (w) w.close(); alert(errorText(res.error)); return; }
    const bin = atob(res.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: res.mime }));
    if (w) {
        w.location.href = url;
    } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = res.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
}

async function deleteAttachment(collection, recordId, attId) {
    if (!need('delete')) return;
    if (!(await confirmBox(tr('هل أنت متأكد من حذف هذا المرفق؟', 'Delete this attachment?')))) return;
    queueOp('deleteFile', { collection: collection, recordId: recordId, attId: attId });
}

// ===== لوحة المتابعة والمستحقات =====
let currentOutstanding = [];

function normalizePhone(p) {
    let d = String(p || '').replace(/[^0-9]/g, '');
    if (!d) return '';
    if (d.indexOf('00') === 0) d = d.slice(2);
    if (d.length === 8) d = '968' + d;
    return d;
}

// المبالغ المتبقية على العملاء (المقاولات تُحسب بعد تسجيل أول دفعة لها)
function collectOutstanding() {
    const out = [];
    (dbData.projects || []).forEach(p => {
        if (!p) return;
        const pays = Array.isArray(p.payments) ? p.payments : [];
        if (!pays.length) return;
        const rem = round3(num(p.total) - sumPayments(pays));
        if (rem > 0.0005) out.push({ collection: 'projects', id: p.id, type: 'مقاولات', name: p.name || '-', phone: p.phone, remaining: rem, completed: statusOf(p) === 'completed', ref: '' });
    });
    (dbData.decorInvoices || []).forEach(d => {
        const T = decorTotals(d);
        const rem = round3(T.total - sumPayments(getPayments(d)));
        if (T.total > 0 && rem > 0.0005) {
            out.push({
                collection: 'decor', id: d.id, type: 'ديكور', phone: d.phone, remaining: rem, completed: statusOf(d) === 'completed',
                name: d.clientName && d.clientName !== '-' ? d.clientName : (d.civilId || '-'), ref: d.number || ''
            });
        }
    });
    out.sort((a, b) => (b.completed - a.completed) || (b.remaining - a.remaining));
    return out;
}

function renderDashboard() {
    const body = $('overdueBody');
    if (!body || !currentUser) return;

    const all = collectOutstanding();
    const onlyDone = $('overdueOnlyCompleted') && $('overdueOnlyCompleted').checked;
    currentOutstanding = onlyDone ? all.filter(o => o.completed) : all;

    body.innerHTML = currentOutstanding.length ? currentOutstanding.map((o, i) => `
        <tr>
            <td>
                <a href="#" class="fw-bold text-decoration-none" onclick="openOutstanding(${i}); return false;">${esc(o.name)}</a>
                <div class="small text-muted">${esc(o.type)}${o.ref ? ' · ' + esc(o.ref) : ''}${o.completed ? ' · <span class="text-danger fw-bold">مكتمل وغير مسدّد</span>' : ''}</div>
            </td>
            <td class="text-danger fw-bold text-nowrap">${fmt(o.remaining)} OMR</td>
            <td class="text-end"><button type="button" class="btn btn-sm btn-success" ${normalizePhone(o.phone) ? '' : 'disabled'} onclick="sendReminder(${i})"><i class="fab fa-whatsapp me-1"></i>تذكير</button></td>
        </tr>`).join('')
        : '<tr><td class="text-muted text-center py-3">لا توجد مستحقات حالياً.</td></tr>';

    // أرقام الإدارة (للأدمن فقط)
    const stats = $('dashboardStats');
    const isAdmin = currentUser.role === 'admin';
    stats.classList.toggle('d-none', !isAdmin);
    if (!isAdmin) return;

    const ym = todayStr().slice(0, 7);
    let inc = 0, exp = 0, active = 0;
    (dbData.projects || []).forEach(p => {
        if (statusOf(p) !== 'completed') active++;
        (Array.isArray(p.payments) ? p.payments : []).forEach(x => { if (String(x.date).slice(0, 7) === ym) inc += num(x.amount); });
        (Array.isArray(p.materials) ? p.materials : []).forEach(m => { if (String(m.date).slice(0, 7) === ym) exp += num(m.cost); });
    });
    (dbData.decorInvoices || []).forEach(d => {
        if (statusOf(d) !== 'completed') active++;
        getPayments(d).forEach(x => { if (String(x.date).slice(0, 7) === ym) inc += num(x.amount); });
        (Array.isArray(d.expenses) ? d.expenses : []).forEach(e => { if (String(e.date).slice(0, 7) === ym) exp += num(e.cost); });
    });
    $('dashOutstanding').innerText = fmt(all.reduce((s, o) => s + o.remaining, 0)) + ' OMR';
    $('dashMonthIn').innerText = fmt(inc) + ' OMR';
    $('dashMonthOut').innerText = fmt(exp) + ' OMR';
    $('dashActive').innerText = String(active);
}

function openOutstanding(i) {
    const o = currentOutstanding[i];
    if (!o) return;
    if (o.collection === 'projects') openProjectDetails(o.id);
    else openDecorProjectDetails(o.id);
}

function sendReminder(i) {
    const o = currentOutstanding[i];
    if (!o) return;
    const phone = normalizePhone(o.phone);
    if (!phone) { alert(tr('لا يوجد رقم هاتف لهذا العميل', 'No phone number for this client')); return; }
    const company = dbData.companyName || '';
    const what = o.ref ? 'على الفاتورة ' + o.ref : 'على المشروع';
    const msg = `السلام عليكم ${o.name}،\nنذكّركم بوجود مبلغ متبقٍ قدره ${fmt(o.remaining)} ريال عماني ${what} لدى ${company}.\nنرجو التكرم بالسداد في أقرب وقت. شكراً لكم.`;
    window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(msg), '_blank');
}

// ===== سجل النشاط =====
async function loadActivityLog() {
    const body = $('activityLogBody');
    if (!body || !currentUser || currentUser.role !== 'admin') return;
    const res = await api('getLog');
    if (!res.ok) {
        body.innerHTML = '<tr><td colspan="5" class="text-muted">' + esc(errorText(res.error)) + '</td></tr>';
        return;
    }
    if (!res.log.length) {
        body.innerHTML = '<tr><td colspan="5" class="text-muted">لا توجد أحداث بعد.</td></tr>';
        return;
    }
    body.innerHTML = res.log.map(e => `
        <tr>
            <td>${esc(new Date(e.t).toLocaleString())}</td>
            <td>${esc(e.u)}</td>
            <td>${esc(e.a)}</td>
            <td>${esc(e.c)}</td>
            <td>${esc(e.n)}</td>
        </tr>`).join('');
}

// ===== هوية الشركة =====
async function saveCompanyName() {
    const val = $('companyNameInput').value.trim();
    if (!val) return;
    const res = await api('saveSettings', { companyName: val });
    if (!res.ok) { alert(errorText(res.error)); return; }
    applyServerData(res.data);
    renderCompanyTitles();
    alert(tr('تم تحديث اسم الشركة بنجاح', 'Company name updated successfully'));
}

function renderCompanyTitles() {
    const name = dbData.companyName || "منارة وادي العين";
    const hComp = $('headerCompanyName');
    const lComp = $('loginCompanyNameDisplay');
    const rComp = $('reportCompanyTitle');
    const cInput = $('companyNameInput');
    if (hComp) hComp.innerHTML = `<i class="fas fa-hard-hat me-2"></i>${esc(name)}`;
    if (lComp) lComp.innerText = name;
    if (rComp) rComp.innerText = name;
    if (cInput && document.activeElement !== cInput) cInput.value = dbData.companyName || "";
}

function previewAndSaveLogo(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
        alert(tr('حجم الشعار يجب ألا يتجاوز 400 كيلوبايت', 'Logo must be under 400 KB'));
        event.target.value = '';
        return;
    }
    const reader = new FileReader();
    reader.onload = async function (e) {
        const res = await api('saveSettings', { logo: e.target.result });
        if (!res.ok) { alert(errorText(res.error)); return; }
        applyServerData(res.data);
        renderLogo();
    };
    reader.readAsDataURL(file);
}

async function removeLogo() {
    const res = await api('saveSettings', { logo: '' });
    if (!res.ok) { alert(errorText(res.error)); return; }
    applyServerData(res.data);
    renderLogo();
}

function renderLogo() {
    const logoSrc = dbData.logo || "";
    const hLogo = $('headerLogo');
    const lLogo = $('loginCompanyLogo');
    const dIcon = $('defaultLoginIcon');
    const pLogo = $('logoPreview');
    const noLogoText = $('noLogoText');
    const invoiceLogoImg = $('invoiceLogoDisplay');
    const invoicePlaceholder = $('invoiceLogoPlaceholder');

    if (logoSrc) {
        if (hLogo) { hLogo.src = logoSrc; hLogo.classList.remove('d-none'); }
        if (lLogo) { lLogo.src = logoSrc; lLogo.classList.remove('d-none'); }
        if (dIcon) dIcon.classList.add('d-none');
        if (pLogo) { pLogo.src = logoSrc; pLogo.classList.remove('d-none'); }
        if (noLogoText) noLogoText.classList.add('d-none');
        if (invoiceLogoImg) { invoiceLogoImg.src = logoSrc; invoiceLogoImg.classList.remove('d-none'); }
        if (invoicePlaceholder) invoicePlaceholder.classList.add('d-none');
    } else {
        if (hLogo) hLogo.classList.add('d-none');
        if (lLogo) lLogo.classList.add('d-none');
        if (dIcon) dIcon.classList.remove('d-none');
        if (pLogo) pLogo.classList.add('d-none');
        if (noLogoText) noLogoText.classList.remove('d-none');
        if (invoiceLogoImg) invoiceLogoImg.classList.add('d-none');
        if (invoicePlaceholder) invoicePlaceholder.classList.remove('d-none');
    }
    renderStamp();
}

// ===== ختم الشركة =====
// يُصغَّر الختم، وإن كانت خلفيته بيضاء (صورة ورقة مختومة) تُجعل شفافة ليظهر الختم وحده
function buildStampDataUrl(img) {
    for (const maxDim of [500, 400, 300]) {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const d = ctx.getImageData(0, 0, c.width, c.height);
        const px = d.data;
        let opaque = true;
        for (let i = 3; i < px.length; i += 4) { if (px[i] < 250) { opaque = false; break; } }
        if (opaque) {
            for (let i = 0; i < px.length; i += 4) {
                const m = Math.min(px[i], px[i + 1], px[i + 2]);
                if (m >= 235) px[i + 3] = 0;
                else if (m > 190) px[i + 3] = Math.round(255 * (235 - m) / 45);
            }
            ctx.putImageData(d, 0, 0);
        }
        const url = c.toDataURL('image/png');
        if (url.length <= 600000) return url;
    }
    return null;
}

function previewAndSaveStamp(event) {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        alert(tr('اختر صورة PNG أو JPG', 'Choose a PNG or JPG image'));
        input.value = '';
        return;
    }
    if (file.size > 3 * 1024 * 1024) {
        alert(tr('حجم الصورة كبير (الحد الأقصى 3 ميغابايت)', 'Image is too large (max 3 MB)'));
        input.value = '';
        return;
    }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = async () => {
        URL.revokeObjectURL(url);
        const data = buildStampDataUrl(img);
        input.value = '';
        if (!data) { alert(tr('الصورة معقدة وحجمها كبير، جرّب صورة أبسط أو أوضح', 'The image is too large even after resizing; try a simpler one')); return; }
        const res = await api('saveSettings', { stamp: data });
        if (!res.ok) { alert(errorText(res.error)); return; }
        applyServerData(res.data);
        renderStamp();
        if (!dbData.stamp) {
            // نسأل الخادم عن رقم إصداره لنعرف هل النسخة المنشورة قديمة
            let ver = '';
            try {
                const r = await fetch(SCRIPT_URL);
                const info = await r.json();
                ver = info && info.version ? info.version : tr('قديم (بدون رقم إصدار)', 'old (no version number)');
            } catch (e) {
                ver = tr('تعذر قراءته', 'could not be read');
            }
            alert(tr('⚠️ لم يحفظ الخادم الختم. إصدار الخادم الذي يردّ على الموقع: ', '⚠️ The server did not save the stamp. Server version answering this site: ') + ver +
                tr('. إن لم يكن 2026-12-13-stamp2 فالنسخة المنشورة قديمة (راجع Manage deployments).',
                   '. If it is not 2026-12-13-stamp2, the published version is old (check Manage deployments).'));
            return;
        }
        alert(tr('تم حفظ الختم بنجاح', 'Stamp saved successfully'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); alert(tr('تعذر قراءة الصورة', 'Could not read the image')); };
    img.src = url;
}

async function removeStamp() {
    if (!(await confirmBox(tr('هل تريد حذف ختم الشركة؟', 'Remove the company stamp?')))) return;
    const res = await api('saveSettings', { stamp: '' });
    if (!res.ok) { alert(errorText(res.error)); return; }
    applyServerData(res.data);
    renderStamp();
}

function renderStamp() {
    const src = dbData.stamp || '';
    const p = $('stampPreview');
    const n = $('noStampText');
    if (p) {
        if (src) { p.src = src; p.classList.remove('d-none'); } else { p.classList.add('d-none'); p.removeAttribute('src'); }
    }
    if (n) n.classList.toggle('d-none', !!src);
    updateInvoiceStamp();
}

// الختم يظهر على الفاتورة فقط إذا وُجد ختم محفوظ وكان خيار الفاتورة مفعّلاً
function updateInvoiceStamp() {
    const img = $('invoiceStampImg');
    const wrap = $('decStampWrap');
    const has = !!dbData.stamp;
    if (wrap) wrap.classList.toggle('d-none', !has);
    if (!img) return;
    if (has && $('decStamp').checked) {
        img.src = dbData.stamp;
        img.classList.remove('d-none');
    } else {
        img.classList.add('d-none');
        img.removeAttribute('src');
    }
}

// ===== قسم الديكور =====
function openNewDecorModal() {
    $('modalDecClientName').value = '';
    $('modalDecCivilId').value = '';
    $('modalDecPhone').value = '';
    $('modalDecPaid').value = '0';
    $('modalDecNotes').value = '';
    $('modalDecStatus').value = 'new';
    $('modalDecVat').checked = false;
}

function hideModal(id) {
    const el = $(id);
    if (!el) return;
    const inst = bootstrap.Modal.getInstance(el);
    if (inst) inst.hide();
}

async function saveNewDecorProjectFromModal() {
    const clientName = $('modalDecClientName').value.trim() || '-';
    const ids = checkIds($('modalDecCivilId').value, $('modalDecPhone').value);
    if (ids.error) { alert(ids.error); return; }
    const civilId = ids.civil;
    const phone = ids.phone || '-';
    const paid = num($('modalDecPaid').value);
    const notes = $('modalDecNotes').value.trim() || '-';

    if (!civilId) { alert(tr('⚠️ عذراً، الرقم المدني إلزامي!', '⚠️ Sorry, Civil ID is required!')); return; }

    const newInvoice = { id: Date.now(), clientName, civilId, phone, items: [], total: 0, status: $('modalDecStatus').value, vatRate: $('modalDecVat').checked ? VAT_RATE : 0, paid, payments: paid > 0 ? [{ id: Date.now() + 1, date: todayStr(), amount: paid, note: 'دفعة مقدمة' }] : [], notes, date: new Date().toISOString() };
    dbData.decorInvoices.push(newInvoice);
    hideModal('newDecorProjectModal');
    renderDecorProjectsList();
    await saveRecord('decor', newInvoice);
    if (dbData.decorInvoices.some(d => d.id == newInvoice.id)) openDecorProjectDetails(newInvoice.id);
}

function openDecorProjectDetails(id) {
    activeDecorProjectId = id;
    const project = (dbData.decorInvoices || []).find(d => d.id == id);
    if (!project) return;
    $('currentDecorProjectTitle').innerText = `مشروع ديكور: ${project.clientName || '-'} ${project.number ? '[' + project.number + ']' : ''} (الرقم المدني: ${project.civilId || '-'})`;
    $('decPayDate').value = todayStr();
    $('deDate').value = todayStr();
    $('decDetailVat').checked = num(project.vatRate) > 0;
    $('decDetailNotesInput').value = project.notes && project.notes !== '-' ? project.notes : '';
    renderDecorProjectDetailsStats();
    showPage('decorProjectDetailsPage');
}

function filterDecorDetailItems() {
    const s = $('searchDecorDetailItemInput');
    renderDecorProjectDetailsStats(s ? s.value.toLowerCase() : '');
}

function renderDecorProjectDetailsStats(query = "") {
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project) return;
    if (!Array.isArray(project.items)) project.items = [];

    const itemTotal = (it) => num(it.total) || (num(it.qty) * num(it.price));
    const totalGrand = decorTotals(project).total;
    const paidVal = sumPayments(getPayments(project));

    $('decDetailTotalVal').innerText = fmt(totalGrand) + ' OMR';
    $('decDetailPaidVal').innerText = fmt(paidVal) + ' OMR';
    $('decDetailRemainingVal').innerText = fmt(totalGrand - paidVal) + ' OMR';
    renderDecorPayments(project);
    renderDecorExpenses(project);
    renderAttachments(project, 'decAttachments', 'decor');

    const tbody = $('decorDetailItemsTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    let items = project.items;
    if (query) items = items.filter(it => it.desc && String(it.desc).toLowerCase().includes(query));

    if (items.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-muted py-3">لا توجد بنود أو مواد مضافة لهذا المشروع بعد.</td></tr>';
        return;
    }

    items.forEach((it, idx) => {
        tbody.innerHTML += `
            <tr>
                <td>${idx + 1}</td>
                <td class="text-start fw-bold">${esc(it.desc)}</td>
                <td>${esc(it.qty)}</td>
                <td>${esc(it.price)} OMR</td>
                <td class="fw-bold text-primary">${itemTotal(it)} OMR</td>
                <td class="text-nowrap"><button type="button" class="btn btn-warning btn-sm me-1" onclick="openEditDecorItem(${Number(it.id)})"><i class="fas fa-pen"></i></button><button type="button" class="btn btn-danger btn-sm" onclick="deleteDecorDetailItem(${Number(it.id)})"><i class="fas fa-trash"></i></button></td>
            </tr>
        `;
    });
}

function addDecorDetailItemFromModal() {
    if (!need('edit')) return;
    const desc = $('detailItemDesc').value.trim();
    const qty = num($('detailItemQty').value);
    const price = num($('detailItemPrice').value);

    if (!desc || qty <= 0 || price <= 0) {
        alert(tr('يرجى تعبئة اسم البند والكمية والسعر بشكل صحيح', 'Please fill item description, quantity and price correctly'));
        return;
    }
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project) return;
    if (!Array.isArray(project.items)) project.items = [];

    const editId = $('editingDecorItemId').value;
    const editing = editId ? project.items.find(i => i.id == editId) : null;
    if (editing) {
        editing.desc = desc;
        editing.qty = qty;
        editing.price = price;
        editing.total = qty * price;
    } else {
        project.items.push({ id: Date.now(), desc, qty, price, total: qty * price });
    }
    project.total = decorTotals(project).total;

    renderDecorProjectDetailsStats();
    renderDecorProjectsList();
    saveRecord('decor', project);

    $('detailItemDesc').value = '';
    $('detailItemQty').value = '';
    $('detailItemPrice').value = '';
    $('editingDecorItemId').value = '';
    hideModal('addDecorDetailItemModal');
}

function deleteDecorDetailItem(itemId) {
    if (!need('edit')) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project || !Array.isArray(project.items)) return;
    project.items = project.items.filter(it => it.id != itemId);
    project.total = decorTotals(project).total;
    renderDecorProjectDetailsStats();
    renderDecorProjectsList();
    saveRecord('decor', project);
}

function renderDecorExpenses(project) {
    const list = Array.isArray(project.expenses) ? project.expenses : [];
    const totalExp = round3(list.reduce((s, e) => s + num(e.cost), 0));
    $('decDetailExpensesVal').innerText = fmt(totalExp) + ' OMR';
    $('decDetailProfitVal').innerText = fmt(decorTotals(project).subtotal - totalExp) + ' OMR';
    $('decCategorySummary').innerHTML = categorySummaryHtml(list);
    $('decorExpensesBody').innerHTML = list.length ? list.map((e, i) => `
        <tr>
            <td>${i + 1}</td>
            <td class="text-start">${esc(e.name)}</td>
            <td>${esc(catLabel(e.category))}</td>
            <td class="fw-bold text-danger">${num(e.cost)} OMR</td>
            <td>${esc(e.date)}</td>
            <td class="text-nowrap"><button type="button" class="btn btn-sm btn-outline-warning py-0 px-1 me-1" onclick="openEditDecorExpense(${Number(e.id) || 0})"><i class="fas fa-pen"></i></button><button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="deleteDecorExpense(${Number(e.id) || 0})"><i class="fas fa-trash"></i></button></td>
        </tr>`).join('') : '<tr><td colspan="6" class="text-muted py-2">لا توجد مصروفات مسجلة.</td></tr>';
}

function addDecorExpense() {
    if (!need('edit')) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project) return;
    const name = $('deName').value.trim();
    const cost = num($('deCost').value);
    if (!name || cost <= 0) { alert(tr('يرجى إدخال البيان والقيمة بشكل صحيح', 'Please enter a description and a valid amount')); return; }
    if (!Array.isArray(project.expenses)) project.expenses = [];
    const editId = $('editingDecorExpenseId').value;
    const editing = editId ? project.expenses.find(e => e.id == editId) : null;
    if (editing) {
        editing.name = name;
        editing.cost = cost;
        editing.date = $('deDate').value || todayStr();
        editing.category = $('deCategory').value;
    } else {
        project.expenses.push({ id: Date.now(), name: name, cost: cost, date: $('deDate').value || todayStr(), category: $('deCategory').value });
    }
    $('deName').value = '';
    $('deCost').value = '';
    $('editingDecorExpenseId').value = '';
    hideModal('addDecorExpenseModal');
    renderDecorProjectDetailsStats();
    saveRecord('decor', project);
}

function resetDecorExpenseModal() {
    $('editingDecorExpenseId').value = '';
    $('deName').value = '';
    $('deCost').value = '';
    $('deCategory').value = 'materials';
    $('deDate').value = todayStr();
    $('decorExpenseModalTitle').innerText = 'إضافة مصروف لمشروع الديكور';
}

function openEditDecorExpense(id) {
    if (!need('edit')) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    const e = project && Array.isArray(project.expenses) ? project.expenses.find(x => x.id == id) : null;
    if (!e) return;
    $('editingDecorExpenseId').value = e.id;
    $('deName').value = e.name;
    $('deCost').value = e.cost;
    $('deCategory').value = CATEGORY_LIST.some(c => c[0] === e.category) ? e.category : 'materials';
    $('deDate').value = e.date || todayStr();
    $('decorExpenseModalTitle').innerText = 'تعديل المصروف';
    bootstrap.Modal.getOrCreateInstance($('addDecorExpenseModal')).show();
}

async function deleteDecorExpense(id) {
    if (!need('edit')) return;
    if (!(await confirmBox(tr('هل أنت متأكد من حذف هذا المصروف؟', 'Delete this expense?')))) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project || !Array.isArray(project.expenses)) return;
    project.expenses = project.expenses.filter(e => e.id != id);
    renderDecorProjectDetailsStats();
    saveRecord('decor', project);
}

function renderDecorPayments(project) {
    const body = $('decPaymentsBody');
    if (!body) return;
    const pays = getPayments(project);
    body.innerHTML = pays.length ? pays.map((p, i) => `
        <tr>
            <td>${i + 1}</td>
            <td>${esc(p.date)}</td>
            <td class="fw-bold text-success">${num(p.amount)} OMR</td>
            <td class="text-start">${esc(p.note)}</td>
            <td><button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="deleteDecorPayment(${Number(p.id) || 0})"><i class="fas fa-trash"></i></button></td>
        </tr>`).join('') : '<tr><td colspan="5" class="text-muted py-2">لا توجد دفعات مسجلة.</td></tr>';
}

async function addDecorPayment() {
    if (!need('edit')) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project) return;
    const amount = num($('decPayAmount').value);
    if (amount <= 0) { alert(tr('أدخل مبلغاً صحيحاً', 'Enter a valid amount')); return; }

    const paidNow = sumPayments(getPayments(project));
    const total = num(project.total);
    if (total > 0 && paidNow + amount > total &&
        !(await confirmBox(tr('الدفعة تجعل المدفوع أكبر من الإجمالي. هل تريد المتابعة؟', 'This payment makes the paid amount exceed the total. Continue?')))) return;

    project.payments = getPayments(project).slice();
    project.payments.push({ id: Date.now(), date: $('decPayDate').value || todayStr(), amount: amount, note: $('decPayNote').value.trim() });
    project.paid = sumPayments(project.payments);
    $('decPayAmount').value = '';
    $('decPayNote').value = '';
    renderDecorProjectDetailsStats();
    renderDecorProjectsList();
    saveRecord('decor', project);
}

async function deleteDecorPayment(id) {
    if (!need('edit')) return;
    if (!(await confirmBox(tr('هل أنت متأكد من حذف هذه الدفعة؟', 'Delete this payment?')))) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project) return;
    project.payments = getPayments(project).filter(p => p.id != id);
    project.paid = sumPayments(project.payments);
    renderDecorProjectDetailsStats();
    renderDecorProjectsList();
    saveRecord('decor', project);
}

async function saveDecorDetailNotes() {
    if (!need('edit')) return;
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project) return;
    project.notes = $('decDetailNotesInput').value.trim() || '-';
    await saveRecord('decor', project);
    alert(tr('تم حفظ الملاحظات بنجاح', 'Notes saved successfully'));
}

function toggleDecorVat() {
    const el = $('decDetailVat');
    if (!need('edit')) { el.checked = !el.checked; return; }
    const project = (dbData.decorInvoices || []).find(d => d.id == activeDecorProjectId);
    if (!project) return;
    project.vatRate = el.checked ? VAT_RATE : 0;
    project.total = decorTotals(project).total;
    renderDecorProjectDetailsStats();
    renderDecorProjectsList();
    saveRecord('decor', project);
}

function loadDecorInvoiceToEditor(id) {
    const found = (dbData.decorInvoices || []).find(d => d.id == id);
    if (!found) return;
    $('activeDecorInvoiceId').value = found.id;
    $('decClientName').value = found.clientName && found.clientName !== '-' ? found.clientName : '';
    $('decCivilId').value = found.civilId || '';
    $('decClientPhone').value = found.phone && found.phone !== '-' ? found.phone : '';
    $('decPaid').value = sumPayments(getPayments(found));
    lockDecPaid(true);
    $('decNotes').value = found.notes && found.notes !== '-' ? found.notes : '';
    $('decVat').checked = num(found.vatRate) > 0;
    $('decStamp').checked = found.showStamp !== false;
    currentDecorItems = Array.isArray(found.items) ? found.items.slice() : [];
    renderDecorItemsInputTable();
    generateDecorInvoice(true);
}

async function deleteDecorInvoice(id) {
    if (!need('delete')) return;
    if (!(await confirmBox(tr('هل أنت متأكد من حذف فاتورة/مشروع الديكور هذا؟', 'Are you sure you want to delete this decor project/invoice?')))) return;
    dbData.decorInvoices = (dbData.decorInvoices || []).filter(d => d.id != id);
    if ($('activeDecorInvoiceId').value == id) {
        $('activeDecorInvoiceId').value = '';
        currentDecorItems = [];
        renderDecorItemsInputTable();
    }
    if (activeDecorProjectId == id) activeDecorProjectId = null;
    renderDecorProjectsList();
    removeRecord('decor', id);
}

function renderDecorProjectsList(query = "") {
    const list = $('decorProjectsList');
    if (!list) return;
    list.innerHTML = '';

    let filtered = dbData.decorInvoices || [];
    if (query) {
        filtered = filtered.filter(d =>
            (d.number && String(d.number).toLowerCase().includes(query)) ||
            (d.clientName && String(d.clientName).toLowerCase().includes(query)) ||
            (d.civilId && String(d.civilId).toLowerCase().includes(query)) ||
            (d.phone && String(d.phone).toLowerCase().includes(query))
        );
    }

    const sf = $('decorStatusFilter') ? $('decorStatusFilter').value : '';
    if (sf) {
        filtered = filtered.filter(d => matchesStatusFilter(d, sf, decorTotals(d).total - sumPayments(getPayments(d))));
    }

    if (filtered.length === 0) {
        list.innerHTML = '<div class="col-12 text-center text-muted py-3">لا توجد مشاريع أو فواتير ديكور مسجلة.</div>';
        return;
    }

    filtered.forEach(d => {
        const totalVal = decorTotals(d).total;
        const paidVal = sumPayments(getPayments(d));
        list.innerHTML += `
            <div class="col-12 col-sm-6 col-xl-4">
                <div class="card card-custom p-3 shadow-sm h-100">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                        <h5 class="fw-bold text-dark mb-0">${esc(d.clientName || '-')}${d.number ? ` <span class="badge bg-secondary fs-6">${esc(d.number)}</span>` : ''}</h5>
                        <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="deleteDecorInvoice(${Number(d.id)})" title="حذف"><i class="fas fa-trash"></i></button>
                    </div>
                    <p class="small text-muted mb-0">الرقم المدني: <strong class="text-dark">${esc(d.civilId || '-')}</strong> | الهاتف: ${esc(d.phone || '-')}</p>
                    <hr class="my-2">
                    ${statusSelectHtml('decor', d)}${unpaidBadge(d, totalVal - paidVal)}
                    <p class="text-muted mb-1">الإجمالي: ${totalVal} OMR${num(d.vatRate) ? ' (شامل الضريبة)' : ''}</p>
                    <p class="text-success mb-1">المدفوع: ${paidVal} OMR</p>
                    <p class="text-danger mb-3 fw-bold">المتبقي: ${fmt(totalVal - paidVal)} OMR</p>
                    <div class="d-flex gap-2 mt-auto">
                        <button type="button" class="btn btn-outline-primary btn-sm flex-fill fw-bold" onclick="openDecorProjectDetails(${Number(d.id)})"><i class="fas fa-list-ul me-1"></i> التفاصيل والبنود</button>
                        <button type="button" class="btn btn-warning btn-sm flex-fill fw-bold" onclick="loadDecorInvoiceToEditor(${Number(d.id)})"><i class="fas fa-file-invoice me-1"></i> الفاتورة</button>
                    </div>
                </div>
            </div>
        `;
    });
}

function addDecorItem() {
    const desc = $('itemDesc').value.trim();
    const qty = num($('itemQty').value);
    const price = num($('itemPrice').value);

    if (!desc || qty <= 0 || price <= 0) {
        alert(tr('يرجى تعبئة اسم المادة والكمية والسعر بشكل صحيح', 'Please fill item name, quantity and price correctly'));
        return;
    }
    currentDecorItems.push({ id: Date.now(), desc, qty, price, total: qty * price });
    $('itemDesc').value = '';
    $('itemQty').value = '';
    $('itemPrice').value = '';
    renderDecorItemsInputTable();
    generateDecorInvoice(false);
}

function removeDecorItem(id) {
    currentDecorItems = currentDecorItems.filter(item => item.id !== id);
    renderDecorItemsInputTable();
    generateDecorInvoice(false);
}

function renderDecorItemsInputTable() {
    const tbody = $('decorItemsInputTable');
    if (!tbody) return;
    tbody.innerHTML = '';
    currentDecorItems.forEach((item, index) => {
        tbody.innerHTML += `
            <tr>
                <td>${index + 1}</td>
                <td class="text-start">${esc(item.desc)}</td>
                <td>${esc(item.qty)}</td>
                <td>${esc(item.price)}</td>
                <td>${num(item.total)} OMR</td>
                <td><button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="removeDecorItem(${Number(item.id)})"><i class="fas fa-times"></i></button></td>
            </tr>
        `;
    });
}

function generateDecorInvoice(skipSave = false) {
    const clientName = $('decClientName').value || '-';
    const civilId = normalizeDigits($('decCivilId').value).trim();
    const phone = normalizeDigits($('decClientPhone').value).trim() || '-';
    const notes = $('decNotes').value || '-';
    const activeId = $('activeDecorInvoiceId').value;
    const cur = activeId ? dbData.decorInvoices.find(d => d.id == activeId) : null;
    const advance = num($('decPaid').value);
    const payments = cur ? getPayments(cur)
        : (advance > 0 ? [{ id: Date.now(), date: todayStr(), amount: advance, note: 'دفعة مقدمة' }] : []);
    const paid = sumPayments(payments);

    if (!civilId) {
        if (!skipSave) alert(tr('⚠️ عذراً، الرقم المدني إلزامي!', '⚠️ Sorry, Civil ID is required!'));
        return;
    }
    const idCheck = checkIds(civilId, phone);
    if (idCheck.error) {
        if (!skipSave) alert(idCheck.error);
        return;
    }

    $('viewClientName').innerText = clientName;
    $('viewCivilId').innerText = civilId;
    $('viewClientPhone').innerText = phone;
    $('viewNotes').innerText = notes;
    $('viewDate').innerText = (cur && cur.date ? new Date(cur.date) : new Date()).toLocaleDateString();
    $('viewInvNo').innerText = cur && cur.number ? cur.number : '-';

    const viewBody = $('viewDecorItemsBody');
    viewBody.innerHTML = '';
    let totalGrand = 0;

    if (currentDecorItems.length === 0) {
        viewBody.innerHTML = '<tr><td colspan="5" class="text-muted">لم يتم إضافة أي بنود بعد.</td></tr>';
    } else {
        currentDecorItems.forEach((item, index) => {
            totalGrand += num(item.total);
            viewBody.innerHTML += `
                <tr>
                    <td>${index + 1}</td>
                    <td class="text-start fw-bold">${esc(item.desc)}</td>
                    <td>${esc(item.qty)}</td>
                    <td>${esc(item.price)} OMR</td>
                    <td class="fw-bold">${num(item.total)} OMR</td>
                </tr>
            `;
        });
    }

    const vatRate = $('decVat').checked ? VAT_RATE : 0;
    const T = decorTotals({ items: currentDecorItems, vatRate: vatRate });
    totalGrand = T.total;
    $('rowSubtotal').classList.toggle('d-none', !vatRate);
    $('rowVat').classList.toggle('d-none', !vatRate);
    $('viewSubtotal').innerText = fmt(T.subtotal) + ' OMR';
    $('viewVatLabel').innerText = 'ضريبة القيمة المضافة / VAT (' + vatRate + '%):';
    $('viewVat').innerText = fmt(T.vat) + ' OMR';
    $('viewTotal').innerText = fmt(totalGrand) + ' OMR';
    $('viewPaid').innerText = fmt(paid) + ' OMR';
    $('viewRemaining').innerText = fmt(totalGrand - paid) + ' OMR';
    updateInvoiceStamp();

    const paySec = $('viewPaymentsSection');
    const payBody = $('viewPaymentsBody');
    if (payments.length) {
        paySec.classList.remove('d-none');
        payBody.innerHTML = payments.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.date)}</td><td>${num(p.amount)} OMR</td><td>${esc(p.note)}</td></tr>`).join('');
    } else {
        paySec.classList.add('d-none');
        payBody.innerHTML = '';
    }

    if (skipSave) return;

    let toSave = null;
    if (activeId) {
        if (!need('edit')) return;
        const existing = dbData.decorInvoices.find(d => d.id == activeId);
        if (existing) {
            existing.clientName = clientName;
            existing.civilId = civilId;
            existing.phone = phone;
            existing.items = currentDecorItems.slice();
            existing.total = totalGrand;
            existing.vatRate = vatRate;
            existing.showStamp = $('decStamp').checked;
            existing.paid = paid;
            existing.notes = notes;
            toSave = existing;
        }
    } else {
        const createdId = Date.now();
        $('activeDecorInvoiceId').value = createdId;
        lockDecPaid(true);
        toSave = { id: createdId, clientName, civilId, phone, items: currentDecorItems.slice(), total: totalGrand, vatRate, showStamp: $('decStamp').checked, paid, payments, notes, date: new Date().toISOString() };
        dbData.decorInvoices.push(toSave);
    }
    renderDecorProjectsList($('searchDecorInput').value.toLowerCase());
    if (toSave) {
        const savedId = toSave.id;
        saveRecord('decor', toSave).then(() => {
            const f = dbData.decorInvoices.find(d => d.id == savedId);
            if (f && f.number && $('activeDecorInvoiceId').value == savedId) $('viewInvNo').innerText = f.number;
        });
    }
}

function filterDecorInvoices() {
    const input = $('searchDecorInput');
    renderDecorProjectsList(input ? input.value.toLowerCase() : '');
}

// ===== إرسال الفاتورة كملف PDF (المكتبات تُحمَّل عند أول استعمال فقط) =====
let pdfShare = null;
const PDF_LIBS = {
    html2canvas: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
    jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
};

function loadScriptOnce(url, isReady) {
    return new Promise((resolve, reject) => {
        if (isReady()) { resolve(); return; }
        const s = document.createElement('script');
        s.src = url;
        s.onload = () => (isReady() ? resolve() : reject(new Error('lib')));
        s.onerror = () => reject(new Error('lib'));
        document.head.appendChild(s);
    });
}

// يحوّل الفاتورة المعروضة إلى صورة بعرض A4 ثم يضعها في ملف PDF (الصورة تحفظ الحروف العربية سليمة)
async function buildInvoicePdf() {
    await loadScriptOnce(PDF_LIBS.html2canvas, () => !!window.html2canvas);
    await loadScriptOnce(PDF_LIBS.jspdf, () => !!(window.jspdf && window.jspdf.jsPDF));
    if (document.fonts && document.fonts.ready) await document.fonts.ready;

    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;background:#fff;';
    const clone = $('printableArea').cloneNode(true);
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
    clone.style.cssText = 'width:794px;max-width:none;margin:0;box-shadow:none;border:none;border-radius:0;';
    holder.appendChild(clone);
    document.body.appendChild(holder);
    try {
        const canvas = await window.html2canvas(clone, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
        const img = canvas.toDataURL('image/jpeg', 0.92);
        const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
        const pageW = 210, pageH = 297;
        const imgH = canvas.height * pageW / canvas.width;
        let left = imgH - pageH;
        pdf.addImage(img, 'JPEG', 0, 0, pageW, imgH);
        while (left > 0.5) {
            pdf.addPage();
            pdf.addImage(img, 'JPEG', 0, left - imgH, pageW, imgH);
            left -= pageH;
        }
        return pdf.output('blob');
    } finally {
        document.body.removeChild(holder);
    }
}

async function startSharePdf() {
    const invNo = $('viewInvNo').innerText.trim();
    if (!$('activeDecorInvoiceId').value || invNo === '-') {
        alert(tr('احفظ الفاتورة أولاً (زر تحديث الفاتورة وتأكيد الحفظ) ثم أرسلها', 'Save the invoice first, then send it'));
        return;
    }
    const btn = $('sharePdfBtn');
    btn.disabled = true;
    notify(tr('جاري تجهيز ملف PDF...', 'Preparing the PDF...'), 'info');
    try {
        const blob = await buildInvoicePdf();
        const name = invNo + '.pdf';
        const clientName = $('decClientName').value || '';
        const company = dbData.companyName || '';
        const total = $('viewTotal').innerText;
        const remaining = $('viewRemaining').innerText;
        const msg = tr(
            `السلام عليكم ${clientName}،\nمرفق فاتورتكم رقم ${invNo} من ${company}.\nالإجمالي: ${total} | المتبقي: ${remaining}\nشكراً لكم.`,
            `Hello ${clientName},\nPlease find attached your invoice ${invNo} from ${company}.\nTotal: ${total} | Remaining: ${remaining}\nThank you.`);
        pdfShare = { blob: blob, file: new File([blob], name, { type: 'application/pdf' }), name: name,
                     phone: normalizePhone($('decClientPhone').value), msg: msg, size: blob.size };
        openSharePdfModal();
    } catch (e) {
        alert(tr('تعذر تجهيز ملف PDF. تحقق من الإنترنت وحاول مرة أخرى.', 'Could not prepare the PDF. Check your connection and try again.'));
    } finally {
        btn.disabled = false;
    }
}

function openSharePdfModal() {
    $('sharePdfInfo').textContent = pdfShare.name + ' · ' + Math.max(1, Math.round(pdfShare.size / 1024)) + ' KB';
    const canShare = !!(navigator.canShare && navigator.share && navigator.canShare({ files: [pdfShare.file] }));
    $('sharePdfNativeBtn').classList.toggle('d-none', !canShare);
    $('sharePdfWhatsappBtn').disabled = !pdfShare.phone;
    $('sharePdfHint').classList.toggle('d-none', canShare);
    bootstrap.Modal.getOrCreateInstance($('sharePdfModal')).show();
}

async function sharePdfNative() {
    if (!pdfShare) return;
    try {
        await navigator.share({ files: [pdfShare.file], title: pdfShare.name, text: pdfShare.msg });
    } catch (e) {
        if (e && e.name !== 'AbortError') alert(tr('تعذرت المشاركة، استخدم زر التنزيل', 'Sharing failed, use the download button'));
    }
}

function downloadPdf() {
    if (!pdfShare) return;
    const url = URL.createObjectURL(pdfShare.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pdfShare.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function openWhatsappChat() {
    if (!pdfShare || !pdfShare.phone) return;
    window.open('https://wa.me/' + pdfShare.phone + '?text=' + encodeURIComponent(pdfShare.msg), '_blank');
}

function sendWhatsApp() {
    const phone = $('decClientPhone').value;
    if (!phone) { alert(tr('يرجى إدخال رقم الهاتف أولاً', 'Please enter phone number first')); return; }
    const clientName = $('decClientName').value;
    const total = $('viewTotal').innerText;
    const paid = $('viewPaid').innerText;
    const remaining = $('viewRemaining').innerText;

    let itemsMsg = "";
    currentDecorItems.forEach((it, i) => {
        itemsMsg += `\n ${i + 1}. ${it.desc} - Qty: ${it.qty} - Total: ${it.total} OMR`;
    });
    const msg = `Hello ${clientName}, Decor invoice ${$('viewInvNo').innerText} details:\n${itemsMsg}\n\n- Total: ${total}\n- Paid: ${paid}\n- Remaining: ${remaining}`;
    window.open(`https://wa.me/${encodeURIComponent(phone)}?text=${encodeURIComponent(msg)}`, '_blank');
}

// ===== التقارير =====
function handlePeriodTypeChange() {
    const val = $('reportPeriodType').value;
    $('startDateBox').classList.toggle('d-none', val !== 'custom');
    $('endDateBox').classList.toggle('d-none', val !== 'custom');
}

let reportData = { rows: [], summary: [] };

function generateReports() {
    const dateValEl = $('reportGenDateValue');
    if (dateValEl) dateValEl.innerText = new Date().toLocaleDateString();

    const periodType = $('reportPeriodType').value;
    const rangeLabel = $('reportRangeLabel');
    const now = new Date();
    let startDate = null;
    let endDate = new Date();

    if (periodType === 'daily') {
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        rangeLabel.innerText = "Daily Report";
    } else if (periodType === 'weekly') {
        startDate = new Date();
        startDate.setDate(now.getDate() - 7);
        rangeLabel.innerText = "Weekly Report";
    } else if (periodType === 'monthly') {
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        rangeLabel.innerText = "Monthly Report";
    } else if (periodType === 'yearly') {
        startDate = new Date(now.getFullYear(), 0, 1);
        rangeLabel.innerText = "Yearly Report";
    } else if (periodType === 'custom') {
        const sInput = $('reportStartDate').value;
        const eInput = $('reportEndDate').value;
        if (sInput) startDate = new Date(sInput);
        if (eInput) { endDate = new Date(eInput); endDate.setHours(23, 59, 59); }
        rangeLabel.innerText = "Custom Range";
    } else {
        rangeLabel.innerText = "Comprehensive Report (All)";
    }

    const inRange = (str) => {
        const d = str ? new Date(str) : null;
        if (!d || isNaN(d.getTime())) return true;
        if (startDate && d < startDate) return false;
        if (endDate && d > endDate) return false;
        return true;
    };
    const clientQ = ($('reportClientFilter').value || '').trim().toLowerCase();
    const matchClient = (name, civil) => !clientQ ||
        String(name || '').toLowerCase().includes(clientQ) || String(civil || '').toLowerCase().includes(clientQ);

    const rows = [];
    const months = {};
    const addMonth = (dateStr, field, amount) => {
        const key = String(dateStr || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(key)) return;
        if (!months[key]) months[key] = { inc: 0, exp: 0 };
        months[key][field] += amount;
    };

    // المقاولات
    let cTotal = 0, cExpRange = 0, cCashIn = 0;
    (dbData.projects || []).forEach(p => {
        if (!p || !matchClient(p.name, p.civilId)) return;
        const mats = Array.isArray(p.materials) ? p.materials : [];
        const pays = Array.isArray(p.payments) ? p.payments : [];
        cTotal += num(p.total);
        mats.forEach(m => { if (inRange(m.date)) { cExpRange += num(m.cost); addMonth(m.date, 'exp', num(m.cost)); } });
        pays.forEach(x => { if (inRange(x.date)) { cCashIn += num(x.amount); addMonth(x.date, 'inc', num(x.amount)); } });
        const rcv = sumPayments(pays);
        rows.push({
            type: 'مقاولات', name: p.name, civil: p.civilId, total: num(p.total), received: rcv,
            expenses: round3(mats.reduce((s, m) => s + num(m.cost), 0)), remaining: round3(num(p.total) - rcv)
        });
    });

    // الديكور (الفواتير التي تاريخ إنشائها ضمن الفترة)
    let dTotal = 0, dSubtotal = 0, dPaid = 0, dExp = 0, dCashIn = 0, dExpRange = 0;
    (dbData.decorInvoices || []).forEach(d => {
        if (!matchClient(d.clientName, d.civilId)) return;
        const T = decorTotals(d);
        const pays = getPayments(d);
        const exps = Array.isArray(d.expenses) ? d.expenses : [];
        pays.forEach(x => { if (inRange(x.date)) { dCashIn += num(x.amount); addMonth(x.date, 'inc', num(x.amount)); } });
        exps.forEach(e => { if (inRange(e.date)) { dExpRange += num(e.cost); addMonth(e.date, 'exp', num(e.cost)); } });
        if (inRange(d.date)) {
            const paid = sumPayments(pays);
            const expAll = round3(exps.reduce((s, e) => s + num(e.cost), 0));
            dTotal += T.total; dSubtotal += T.subtotal; dPaid += paid; dExp += expAll;
            rows.push({
                type: 'ديكور', name: (d.clientName && d.clientName !== '-' ? d.clientName : '-') + (d.number ? ' [' + d.number + ']' : ''),
                civil: d.civilId, total: T.total, received: paid, expenses: expAll, remaining: round3(T.total - paid)
            });
        }
    });

    const cashIn = round3(cCashIn + dCashIn);
    const cashOut = round3(cExpRange + dExpRange);

    $('repContractingTotal').innerText = fmt(cTotal) + ' OMR';
    $('repContractingExpenses').innerText = fmt(cExpRange) + ' OMR';
    $('repContractingNet').innerText = fmt(cTotal - cExpRange) + ' OMR';
    $('repDecorTotalVal').innerText = fmt(dTotal) + ' OMR';
    $('repDecorPaidVal').innerText = fmt(dPaid) + ' OMR';
    $('repDecorRemainingVal').innerText = fmt(dTotal - dPaid) + ' OMR';
    $('repDecorExpenses').innerText = fmt(dExp) + ' OMR';
    $('repDecorProfit').innerText = fmt(dSubtotal - dExp) + ' OMR';
    $('repCashIn').innerText = fmt(cashIn) + ' OMR';
    $('repCashOut').innerText = fmt(cashOut) + ' OMR';
    $('repCashNet').innerText = fmt(cashIn - cashOut) + ' OMR';

    // الرسم الشهري (آخر 12 شهراً ضمن الفترة)
    const keys = Object.keys(months).sort().slice(-12);
    const maxVal = Math.max(1, ...keys.map(k => Math.max(months[k].inc, months[k].exp)));
    const bar = (v, cls) => `<div class="d-flex align-items-center gap-2 mb-1"><div class="${cls}" style="height: 10px; border-radius: 3px; width: ${v > 0 ? Math.max(1, v / maxVal * 100) : 0}%;"></div><span class="small">${fmt(v)}</span></div>`;
    $('reportMonthlyChart').innerHTML = keys.length ? keys.map(k => `
        <div class="mb-2"><div class="small fw-bold">${k}</div>${bar(months[k].inc, 'bg-success')}${bar(months[k].exp, 'bg-danger')}</div>`).join('')
        : '<p class="text-muted small">لا توجد حركات في هذه الفترة.</p>';

    // جدول العملاء
    $('reportClientsBody').innerHTML = rows.length ? rows.map(r => `
        <tr>
            <td>${esc(r.type)}</td>
            <td class="text-start">${esc(r.name)}</td>
            <td>${esc(r.civil)}</td>
            <td>${fmt(r.total)}</td>
            <td class="text-success">${fmt(r.received)}</td>
            <td class="text-danger">${fmt(r.expenses)}</td>
            <td class="${r.remaining > 0 ? 'text-danger fw-bold' : ''}">${fmt(r.remaining)}</td>
        </tr>`).join('') : '<tr><td colspan="7" class="text-muted">لا توجد بيانات مطابقة.</td></tr>';
    const sumOf = (f) => fmt(rows.reduce((s, r) => s + r[f], 0));
    $('reportClientsFoot').innerHTML = rows.length
        ? `<tr><td colspan="3">الإجمالي</td><td>${sumOf('total')}</td><td>${sumOf('received')}</td><td>${sumOf('expenses')}</td><td>${sumOf('remaining')}</td></tr>` : '';

    reportData = {
        rows: rows,
        summary: [
            ['الفترة', rangeLabel.innerText],
            ['إجمالي المقبوض', fmt(cashIn)],
            ['إجمالي المصروف', fmt(cashOut)],
            ['صافي التدفق', fmt(cashIn - cashOut)],
            ['صافي ربح الديكور (قبل الضريبة)', fmt(dSubtotal - dExp)]
        ]
    };
}

// تصدير التقرير كملف يفتحه Excel
function csvCell(v) {
    let t = String(v === undefined || v === null ? '' : v);
    if (/^[=+\-@]/.test(t)) t = "'" + t; // منع تنفيذ الصيغ داخل Excel
    return '"' + t.replace(/"/g, '""') + '"';
}

function exportReportCsv() {
    generateReports();
    const lines = [];
    reportData.summary.forEach(r => lines.push(r.map(csvCell).join(',')));
    lines.push('');
    lines.push(['النوع', 'العميل / المشروع', 'الرقم المدني', 'الإجمالي', 'المقبوض', 'المصروفات', 'المتبقي على العميل'].map(csvCell).join(','));
    reportData.rows.forEach(r => lines.push([r.type, r.name, r.civil, r.total, r.received, r.expenses, r.remaining].map(csvCell).join(',')));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'تقرير_' + todayStr() + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ===== مقاولات البناء =====
function filterProjects() {
    const s = $('searchProjectInput');
    renderProjects(s ? s.value.toLowerCase() : "");
}

function renderProjects(query = "") {
    const list = $('projectsList');
    if (!list) return;
    list.innerHTML = '';

    let filtered = Array.isArray(dbData.projects) ? dbData.projects : [];
    if (query) {
        filtered = filtered.filter(p =>
            (p && p.name && String(p.name).toLowerCase().includes(query)) ||
            (p && p.civilId && String(p.civilId).toLowerCase().includes(query)) ||
            (p && p.phone && String(p.phone).toLowerCase().includes(query))
        );
    }

    const sf = $('projectStatusFilter') ? $('projectStatusFilter').value : '';
    if (sf) {
        filtered = filtered.filter(p => p && matchesStatusFilter(p, sf, num(p.total) - sumPayments(Array.isArray(p.payments) ? p.payments : [])));
    }

    if (filtered.length === 0) {
        list.innerHTML = '<div class="col-12 text-center text-muted py-4">لا توجد مشاريع مقاولات مسجلة حالياً.</div>';
        return;
    }

    filtered.forEach(p => {
        if (!p || typeof p !== 'object') return;
        const pId = Number(p.id);
        const pTotal = num(p.total);
        const mats = Array.isArray(p.materials) ? p.materials : [];
        const totalExp = round3(mats.reduce((sum, m) => sum + num(m && m.cost), 0));
        const received = sumPayments(Array.isArray(p.payments) ? p.payments : []);
        list.innerHTML += `
            <div class="col-12 col-sm-6 col-xl-4 mb-3">
                <div class="card card-custom p-3 shadow-sm h-100">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                        <h5 class="fw-bold text-primary mb-0">${esc(p.name || '-')}</h5>
                        <div class="d-flex gap-1">
                            <button type="button" class="btn btn-sm btn-outline-warning py-0 px-2" onclick="editProject(${pId})" title="تعديل"><i class="fas fa-edit"></i></button>
                            <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="deleteProject(${pId})" title="حذف"><i class="fas fa-trash"></i></button>
                        </div>
                    </div>
                    <p class="small text-muted mb-0">الرقم المدني: <strong class="text-dark">${esc(p.civilId || '-')}</strong> | الهاتف: ${esc(p.phone || '-')}</p>
                    <hr class="my-2">
                    ${statusSelectHtml('projects', p)}${unpaidBadge(p, pTotal - received)}
                    <p class="text-muted mb-1">الإجمالي: ${pTotal} OMR</p>
                    <p class="text-primary mb-1">المستلم من العميل: ${received} OMR</p>
                    <p class="text-danger mb-1">المصروفات: ${totalExp} OMR</p>
                    <p class="text-success mb-3 fw-bold">المتبقي: ${fmt(pTotal - totalExp)} OMR</p>
                    <button type="button" class="btn btn-outline-primary btn-sm w-100 mt-auto" onclick="openProjectDetails(${pId})">فتح المشروع والمواد</button>
                </div>
            </div>
        `;
    });
}

function openAddProjectModal() {
    $('projectModalTitle').innerText = 'مشروع مقاولات جديد';
    $('editingProjectId').value = '';
    $('pName').value = '';
    $('pCivilId').value = '';
    $('pPhone').value = '';
    $('pTotal').value = '';
    $('pStatus').value = 'new';
}

function editProject(id) {
    if (!need('edit')) return;
    const p = dbData.projects.find(item => item.id == id);
    if (!p) return;
    $('projectModalTitle').innerText = 'تعديل المشروع';
    $('editingProjectId').value = p.id;
    $('pName').value = p.name || '';
    $('pCivilId').value = p.civilId || '';
    $('pPhone').value = p.phone || '';
    $('pTotal').value = p.total || 0;
    $('pStatus').value = statusOf(p);
    bootstrap.Modal.getOrCreateInstance($('newProjectModal')).show();
}

function saveProject() {
    const editingId = $('editingProjectId').value;
    const name = $('pName').value.trim();
    const ids = checkIds($('pCivilId').value, $('pPhone').value);
    if (ids.error) { alert(ids.error); return; }
    const civilId = ids.civil;
    const phone = ids.phone;
    const total = parseFloat($('pTotal').value);

    if (!name || !civilId || isNaN(total)) {
        alert(tr('⚠️ يرجى تعبئة اسم المشروع والرقم المدني والقيمة الإجمالية!', '⚠️ Please fill in the project name, Civil ID and total value!'));
        return;
    }

    let rec = null;
    if (editingId) {
        if (!need('edit')) return;
        rec = dbData.projects.find(item => item.id == editingId);
        if (rec) { rec.name = name; rec.civilId = civilId; rec.phone = phone; rec.total = total; rec.status = $('pStatus').value; }
    } else {
        rec = { id: Date.now(), name, civilId, phone, total, status: $('pStatus').value, materials: [], payments: [] };
        dbData.projects.push(rec);
    }
    filterProjects();
    hideModal('newProjectModal');
    if (rec) saveRecord('projects', rec);
}

async function deleteProject(id) {
    if (!need('delete')) return;
    if (await confirmBox(tr('هل أنت متأكد من حذف هذا المشروع؟', 'Are you sure you want to delete this project?'))) {
        dbData.projects = dbData.projects.filter(item => item.id != id);
        filterProjects();
        removeRecord('projects', id);
    }
}

function openProjectDetails(id) {
    activeProjectId = id;
    const project = dbData.projects.find(p => p.id == id);
    if (project) {
        $('currentProjectTitle').innerText = `المشروع: ${project.name} (الرقم المدني: ${project.civilId || '-'})`;
    }
    renderProjectStats();
    $('projPayDate').value = todayStr();
    if (!$('mDate').value) $('mDate').value = todayStr();
    showPage('projectDetailsPage');
}

function filterMaterials() {
    const s = $('searchMaterialInput');
    renderProjectStats(s ? s.value.toLowerCase() : "");
}

function renderProjectStats(query = "") {
    const project = dbData.projects.find(p => p.id == activeProjectId);
    if (!project) return;

    const pTotal = num(project.total);
    const matsList = Array.isArray(project.materials) ? project.materials : [];
    const totalExp = round3(matsList.reduce((sum, m) => sum + num(m.cost), 0));
    $('projTotalCostVal').innerText = pTotal + ' OMR';
    $('projTotalExpenses').innerText = totalExp + ' OMR';
    $('projRemainingCost').innerText = fmt(pTotal - totalExp) + ' OMR';
    renderProjectPayments(project);
    $('projCategorySummary').innerHTML = categorySummaryHtml(matsList);
    renderAttachments(project, 'projAttachments', 'projects');

    const table = $('materialsTableBody');
    if (!table) return;
    table.innerHTML = '';
    let mats = matsList;
    if (query) mats = mats.filter(m => m.name && String(m.name).toLowerCase().includes(query));

    mats.forEach((m, idx) => {
        table.innerHTML += `
            <tr>
                <td>${idx + 1}</td>
                <td>${esc(m.name)}</td>
                <td>${esc(catLabel(m.category))}</td>
                <td>${esc(m.cost)} OMR</td>
                <td>${esc(m.date)}</td>
                <td class="text-nowrap"><button type="button" class="btn btn-warning btn-sm me-1" onclick="openEditMaterial(${Number(m.id)})"><i class="fas fa-pen"></i></button><button type="button" class="btn btn-danger btn-sm" onclick="deleteMaterial(${Number(m.id)})">حذف</button></td>
            </tr>
        `;
    });
}

function renderProjectPayments(project) {
    const pays = Array.isArray(project.payments) ? project.payments : [];
    const received = sumPayments(pays);
    $('projReceivedVal').innerText = received + ' OMR';
    $('projClientRemainingVal').innerText = fmt(num(project.total) - received) + ' OMR';
    $('projPaymentsBody').innerHTML = pays.length ? pays.map((p, i) => `
        <tr>
            <td>${i + 1}</td>
            <td>${esc(p.date)}</td>
            <td class="fw-bold text-success">${num(p.amount)} OMR</td>
            <td class="text-start">${esc(p.note)}</td>
            <td><button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="deleteProjectPayment(${Number(p.id) || 0})"><i class="fas fa-trash"></i></button></td>
        </tr>`).join('') : '<tr><td colspan="5" class="text-muted py-2">لا توجد دفعات مسجلة.</td></tr>';
}

function addProjectPayment() {
    if (!need('edit')) return;
    const project = dbData.projects.find(p => p.id == activeProjectId);
    if (!project) return;
    const amount = num($('projPayAmount').value);
    if (amount <= 0) { alert(tr('أدخل مبلغاً صحيحاً', 'Enter a valid amount')); return; }
    if (!Array.isArray(project.payments)) project.payments = [];
    project.payments.push({ id: Date.now(), date: $('projPayDate').value || todayStr(), amount: amount, note: $('projPayNote').value.trim() });
    $('projPayAmount').value = '';
    $('projPayNote').value = '';
    renderProjectStats();
    filterProjects();
    saveRecord('projects', project);
}

async function deleteProjectPayment(id) {
    if (!need('edit')) return;
    if (!(await confirmBox(tr('هل أنت متأكد من حذف هذه الدفعة؟', 'Delete this payment?')))) return;
    const project = dbData.projects.find(p => p.id == activeProjectId);
    if (!project || !Array.isArray(project.payments)) return;
    project.payments = project.payments.filter(p => p.id != id);
    renderProjectStats();
    filterProjects();
    saveRecord('projects', project);
}

function addNewMaterial() {
    if (!need('edit')) return;
    const name = $('mName').value.trim();
    const cost = parseFloat($('mCost').value);
    const date = $('mDate').value;
    if (!name || isNaN(cost) || !date) { alert(tr('يرجى تعبئة بيانات المصروف', 'Please fill in the expense details')); return; }

    const project = dbData.projects.find(p => p.id == activeProjectId);
    if (!project) return;
    if (!Array.isArray(project.materials)) project.materials = [];
    const editId = $('editingMaterialId').value;
    const editing = editId ? project.materials.find(m => m.id == editId) : null;
    if (editing) {
        editing.name = name;
        editing.cost = cost;
        editing.date = date;
        editing.category = $('mCategory').value;
    } else {
        project.materials.push({ id: Date.now(), name, cost, date, category: $('mCategory').value });
    }
    renderProjectStats();
    filterProjects();
    hideModal('addMaterialModal');
    $('mName').value = '';
    $('mCost').value = '';
    $('mDate').value = '';
    $('editingMaterialId').value = '';
    saveRecord('projects', project);
}

function resetMaterialModal() {
    $('editingMaterialId').value = '';
    $('mName').value = '';
    $('mCost').value = '';
    $('mCategory').value = 'materials';
    $('mDate').value = todayStr();
    $('materialModalTitle').innerText = 'إضافة مصروف جديد';
}

function openEditMaterial(mId) {
    if (!need('edit')) return;
    const project = dbData.projects.find(p => p.id == activeProjectId);
    const m = project && Array.isArray(project.materials) ? project.materials.find(x => x.id == mId) : null;
    if (!m) return;
    $('editingMaterialId').value = m.id;
    $('mName').value = m.name;
    $('mCost').value = m.cost;
    $('mCategory').value = CATEGORY_LIST.some(c => c[0] === m.category) ? m.category : 'materials';
    $('mDate').value = m.date || todayStr();
    $('materialModalTitle').innerText = 'تعديل المصروف';
    bootstrap.Modal.getOrCreateInstance($('addMaterialModal')).show();
}

function deleteMaterial(mId) {
    if (!need('edit')) return;
    const project = dbData.projects.find(p => p.id == activeProjectId);
    if (project && Array.isArray(project.materials)) {
        project.materials = project.materials.filter(m => m.id != mId);
        renderProjectStats();
        filterProjects();
        saveRecord('projects', project);
    }
}
