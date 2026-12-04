import { createSite } from './site.js';
import { responseHeaders } from './responseHeaders.js';
import { installCommerce } from './commerce.js';
import { OrderMessages } from './orderMessages.js';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { CatalogRepository, CatalogError, photo, CATALOG_PHOTO_PATH } from './catalog.js';
import { compressPublic, publicEncoding } from './publicCompression.js';
import { CompanyRepository } from './company.js';
import { WorkflowRepository } from './workflow.js';
import {
  AuthRateLimiter,
  DUMMY_PASSWORD_HASH,
  validPasswordHash,
  verifyPassword,
} from './authSecurity.js';
import { reservationPolicyFromEnv } from './securityPolicy.js';
import { logUnexpectedError } from './errorLogging.js';
import { PasswordQueue, accountRateKey } from './authSecurity.js';
import { clientIpResolver } from './clientIp.js';
import { PhoneRecovery, temporaryPassword } from './phoneRecovery.js';
import { BannerRepository, BANNER_PHOTO_PATH } from './banners.js';
import { PromotionRepository } from './promotions.js';
import { composeAddress, validateArea } from '../src/data/belitungRegions.js';
import { EmailSettingsRepository, isStoreOwner } from './emailSettings.js';
import { IdentityRepository } from './identity.js';
import { accountIsActive, accountIsApproved } from './accountAccess.js';
import { AccountRepository } from './accounts.js';
import { B2BStoreRepository, PHONE_REGISTERED } from './b2bStores.js';
import { SharedCartRepository } from './sharedCarts.js';
import { b2bCutoffFromEnv } from './b2bCutoff.js';
import { B2BFinalizationRepository } from './b2bFinalization.js';
import { customerAccess } from './customerAccess.js';
import { staffAccessOf, staffActor } from './catalogStaff.js';
import { recommendations } from './recommendations.js';
import { PhoneVerificationRepository } from './phoneVerification.js';
import { PhoneLoginDirectory } from './phoneLoginDirectory.js';
import { normalizeWhatsApp } from '../src/state/whatsappModel.js';
import { createWhatsAppOtpSender } from './whatsappOtp.js';
import { createWhatsAppBusinessSender } from './whatsappBusiness.js';
import { OrderDelivery } from './orderDelivery.js';
import { RegistrationNotices } from './registrationNotices.js';
import { RegistrationSettings } from './registrationSettings.js';
import { Receivables } from './receivables.js';
import { DeliveryScheduleRepository } from './deliverySchedules.js';
import { ReviewRepository } from './reviews.js';
import { PersonalCartRepository } from './personalCarts.js';

const scrypt = promisify(scryptCallback);
const digest = (token) => createHash('sha256').update(token).digest('hex');
const json = (res, status, body, headers = {}) => {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(body));
};
// The catalog is fetched on every page load; send it compressed and let the browser
// revalidate with an ETag instead of downloading it again.
let catalogBodyCache = null;
const sendCatalogJson = (req, res, body) => {
  const text = JSON.stringify(body);
  const etag = '"' + createHash('sha256').update(text).digest('base64url').slice(0, 27) + '"';
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    // The body depends on the session (visitors get no prices): never shared between users.
    'cache-control': 'private, no-cache',
    etag,
    vary: 'Accept-Encoding, Cookie',
    'x-content-type-options': 'nosniff',
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  const encoding = publicEncoding(req.headers['accept-encoding']);
  // Two current bodies (with and without prices); keep both compressed.
  catalogBodyCache ??= new Map();
  if (!catalogBodyCache.has(etag)) {
    if (catalogBodyCache.size >= 2) catalogBodyCache.delete(catalogBodyCache.keys().next().value);
    catalogBodyCache.set(etag, new Map());
  }
  const encoded = catalogBodyCache.get(etag);
  if (encoding && !encoded.has(encoding)) encoded.set(encoding, compressPublic(text, encoding));
  const payload = encoding ? encoded.get(encoding) : text;
  res.writeHead(200, { ...headers, ...(encoding ? { 'content-encoding': encoding } : {}) });
  return res.end(payload);
};
const sendError = (res, status, code, errors, headers) =>
  json(res, status, { error: code, ...(errors ? { errors } : {}) }, headers);
export function readBody(req, limit = 100000) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > limit) {
        if (!failed)
          reject(new CatalogError('Ukuran permintaan terlalu besar.', 413, 'payload_too_large'));
        failed = true;
      } else if (!failed) chunks.push(Buffer.from(chunk));
    });
    req.on('end', () => {
      if (failed) return;
      try {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body))
          return reject(new CatalogError('JSON harus berupa objek.', 400, 'invalid_json'));
        resolveBody(body);
      } catch {
        reject(new CatalogError('JSON tidak valid.', 400, 'invalid_json'));
      }
    });
    req.on('error', reject);
  });
}
/** Street + desa/kelurahan on Pulau Belitung, composed into the stored address line. */
export function areaFields(body) {
  const street = typeof body?.street === 'string' ? body.street.trim().replace(/\s+/g, ' ') : '';
  const villageCode = typeof body?.villageCode === 'string' ? body.villageCode : '';
  const found = validateArea({ jalan: street, desa: villageCode });
  const errors = {};
  if (found.jalan) errors.street = found.jalan;
  if (found.desa) errors.villageCode = found.desa;
  return {
    errors,
    street,
    villageCode,
    address: Object.keys(errors).length ? '' : composeAddress(street, villageCode),
  };
}
function authFields(body, registration) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  // Older login clients still submit "email"; new clients submit "identifier".
  const rawLogin =
    typeof body?.identifier === 'string'
      ? body.identifier.trim()
      : typeof body?.email === 'string'
        ? body.email.trim()
        : '';
  // Registration: email is optional (the phone number is the required login).
  const email = (
    registration ? (typeof body?.email === 'string' ? body.email.trim() : '') : rawLogin
  ).toLowerCase();
  const area = registration ? areaFields(body) : { errors: {} };
  const address = area.address || '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const phone = registration ? normalizeWhatsApp(body?.phone) : normalizeWhatsApp(rawLogin);
  const loginKey = phone || email;
  const errors = {};
  if (registration && (name.length < 2 || name.length > 100))
    errors.name = 'Nama harus berisi 2–100 karakter.';
  if (registration ? email : !phone) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
      errors.email = registration
        ? 'Email tidak valid. Kosongkan jika tidak memakai email.'
        : 'Email atau nomor HP tidak valid.';
  }
  if (registration && !phone)
    errors.phone = 'Isi nomor HP Indonesia yang valid, misalnya 081234567890.';
  if (!password || password.length > 128 || (registration && password.length < 8))
    errors.password = registration ? 'Kata sandi harus 8–128 karakter.' : 'Kata sandi tidak valid.';
  Object.assign(errors, area.errors);
  return {
    errors,
    name,
    email,
    address,
    street: area.street,
    villageCode: area.villageCode,
    phone,
    password,
    loginKey,
  };
}
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${Buffer.from(key).toString('hex')}`;
}
/**
 * Databases created before email became optional have `email NOT NULL`. SQLite cannot drop a
 * NOT NULL constraint in place, so the table is rebuilt (sqlite.org/lang_altertable.html,
 * "Making Other Kinds Of Table Schema Changes"). Foreign keys stay off only for the rebuild;
 * other tables keep referring to "users" by name and still point at the same ids.
 */
export function makeEmailOptional(db) {
  const column = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .find((entry) => entry.name === 'email');
  if (!column?.notnull) return false;
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`CREATE TABLE users_email_optional (id TEXT PRIMARY KEY, name TEXT NOT NULL,
      email TEXT UNIQUE COLLATE NOCASE, address TEXT NOT NULL, password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user');
    INSERT INTO users_email_optional(id,name,email,address,password_hash,created_at,role)
      SELECT id,name,email,address,password_hash,created_at,role FROM users;
    DROP TABLE users;
    ALTER TABLE users_email_optional RENAME TO users;`);
    if (db.prepare('PRAGMA foreign_key_check').all().length)
      throw new Error('Migrasi akun dibatalkan: referensi akun tidak konsisten.');
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys=ON');
  }
  return true;
}
const userView = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email || '',
  address: user.address,
  role: user.role || 'user',
});

export function createApp({
  dbPath = process.env.BAM_DB_PATH || 'data/bam.sqlite',
  appOrigin = process.env.BAM_APP_ORIGIN || '',
  secureCookies = process.env.NODE_ENV === 'production' ||
    process.env.BAM_SECURE_COOKIES === 'true' ||
    /^https:\/\//i.test(appOrigin),
  installMode = process.env.BAM_INSTALL_MODE || 'demo',
  now = () => Date.now(),
  reservationPolicy = reservationPolicyFromEnv(),
  b2bCutoff = b2bCutoffFromEnv(),
  authLimits,
  trustedProxies,
  mailer,
  mailConfig,
  mailTransportFactory,
  whatsappSender,
  whatsappBusinessSender,
  passwordQueueOptions,
  passwordCheck = verifyPassword,
  logger = (entry) => console.error(entry),
  siteIndexHtml,
  legacyCommerceFixture = false,
} = {}) {
  const filename = dbPath === ':memory:' ? dbPath : resolve(dbPath);
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE COLLATE NOCASE, address TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);`);
  db.exec(`CREATE TABLE IF NOT EXISTS user_store_names (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    store_name TEXT NOT NULL CHECK(length(store_name) BETWEEN 2 AND 100)
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS user_profile_photos (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    photo TEXT NOT NULL
  );`);
  // Street + desa/kelurahan behind users.address (which keeps the composed, printable line).
  // Accounts from before the Belitung address picker have no row here.
  db.exec(`CREATE TABLE IF NOT EXISTS user_addresses (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    street TEXT NOT NULL,
    village_code TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS user_contact_phones (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL
  );`);
  if (
    !db
      .prepare('PRAGMA table_info(users)')
      .all()
      .some((entry) => entry.name === 'role')
  )
    db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
  makeEmailOptional(db);
  const company = new CompanyRepository(db, installMode);
  const catalog = new CatalogRepository(db, {
    seedDemo: company.snapshot().mode === 'demo',
    companySnapshot: () => company.snapshot(),
  });
  const limiter = new AuthRateLimiter(db, now, authLimits);
  const passwordQueue = new PasswordQueue(passwordQueueOptions);
  const clientIp = clientIpResolver(trustedProxies);
  const registrationSettings = new RegistrationSettings(db, { now });
  const emailSettings = new EmailSettingsRepository(db, {
    filename,
    now,
    mailer,
    mailConfig,
    transportFactory: mailTransportFactory,
    logger,
  });
  const phoneDirectory = new PhoneLoginDirectory(db);
  const initialMail = emailSettings.runtime();
  const identity = new IdentityRepository(db, {
    phoneDirectory,
    now,
    mailer: initialMail.mailer,
    config: initialMail.config,
    queue: passwordQueue,
    limiter,
    passwordCheck,
    hashPassword,
    logger,
  });
  emailSettings.appliedRevision = initialMail.revision;
  const rawCompanySnapshot = company.snapshot.bind(company);
  company.snapshot = () => ({
    ...rawCompanySnapshot(),
    commerce: {
      version: 31,
      codOnly: !legacyCommerceFixture,
      emailReady: identity.ready,
      verificationRequired: true,
    },
  });
  const messages = new OrderMessages(db, identity, company, now, logger);
  const phoneVerification = new PhoneVerificationRepository(db, {
    phoneDirectory,
    now,
    sender: whatsappSender ?? createWhatsAppOtpSender(),
    queue: passwordQueue,
    hashPassword,
  });
  const banners = new BannerRepository(db, { now });
  const promotions = new PromotionRepository(db, { catalog, now });
  const phoneRecovery = new PhoneRecovery(db, {
    phones: phoneVerification,
    identity,
    phoneDirectory,
    queue: passwordQueue,
    hashPassword,
    now,
    logger,
  });
  const delivery = new OrderDelivery(db, {
    identity,
    company,
    phones: phoneVerification,
    sender: whatsappBusinessSender ?? createWhatsAppBusinessSender(),
    now,
    logger,
  });
  messages.delivery = delivery;
  const registrationNotices = new RegistrationNotices(db, { identity, company, now, logger });
  const savedArea = (id) => {
    const row = db
      .prepare('SELECT street,village_code FROM user_addresses WHERE user_id=?')
      .get(id);
    return { street: row?.street || '', villageCode: row?.village_code || '' };
  };
  /**
   * Profile details for the owner's account list: the photo (as a versioned URL, so the list
   * stays small) and whether the address uses the Belitung kelurahan picker.
   */
  const accountProfile = (account) => {
    const photo = db
      .prepare(
        "SELECT length(photo) || '-' || substr(photo,-16) AS version FROM user_profile_photos WHERE user_id=?",
      )
      .get(account.id);
    const area = db
      .prepare('SELECT village_code FROM user_addresses WHERE user_id=?')
      .get(account.id);
    return {
      ...account,
      avatarUrl: photo
        ? `/api/admin/accounts/${encodeURIComponent(account.id)}/photo?v=${encodeURIComponent(photo.version)}`
        : '',
      addressComplete: Boolean(area?.village_code),
    };
  };
  const publicUser = (user) => ({
    ...userView(user),
    avatar:
      db.prepare('SELECT photo FROM user_profile_photos WHERE user_id=?').get(user.id)?.photo || '',
    storeName:
      db.prepare('SELECT store_name FROM user_store_names WHERE user_id=?').get(user.id)
        ?.store_name || '',
    ...phoneVerification.contact(user.id),
    ...savedArea(user.id),
    emailVerified: identity.verified(user.id),
    // Ordering needs one confirmed contact: the email or the WhatsApp number.
    orderReady: identity.contactVerified(user.id),
    emailVerifiedAt:
      db.prepare('SELECT verified_at FROM auth_account_state WHERE user_id=?').get(user.id)
        ?.verified_at ?? null,
    isOwner: isStoreOwner(db, user),
    ...customerAccess(db, user),
    adminAccess: user.role === 'admin' ? 'full' : staffAccessOf(db, user),
  });
  const workflow = new WorkflowRepository(db, catalog, company, now, reservationPolicy, messages);
  installCommerce(workflow, identity, messages, { codOnly: !legacyCommerceFixture });
  workflow.promotions = promotions;
  const accounts = new AccountRepository(db, now);
  const b2bStores = new B2BStoreRepository(db, now);
  const receivables = new Receivables(db, workflow, { now });
  const deliverySchedules = new DeliveryScheduleRepository(db, b2bStores, now);
  workflow.deliverySnapshot = (user) => deliverySchedules.snapshot(user);
  const sharedCarts = new SharedCartRepository(db, catalog, b2bStores, now, b2bCutoff);
  const b2bFinalization = new B2BFinalizationRepository(db, sharedCarts, workflow, messages);
  const reviews = new ReviewRepository(db, workflow, now);
  const personalCarts = new PersonalCartRepository(db, now);
  let site = createSite(catalog, company, {
    publicUrl: identity.publicUrl?.href || '',
    indexHtml: siteIndexHtml,
  });
  const refreshMailSettings = () => {
    if (emailSettings.sync(identity))
      site = createSite(catalog, company, {
        publicUrl: identity.publicUrl?.href || '',
        indexHtml: siteIndexHtml,
      });
  };
  catalog.workflowEnabled = true;
  catalog.afterWrite = () => workflow.ensureInventory();
  const token = (req) =>
    req.headers.cookie?.match(/(?:^|;\s*)bam_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
  const sessionUser = (req) => {
    const value = token(req);
    if (!value) return null;
    return (
      db
        .prepare(
          "SELECT u.id,u.name,u.email,u.address,u.role FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN account_access a ON a.user_id=u.id WHERE s.token_hash=? AND s.expires_at>? AND a.disabled_at IS NULL AND COALESCE((SELECT status FROM account_approvals WHERE user_id=u.id),'approved')='approved'",
        )
        .get(digest(value), Date.now()) || null
    );
  };
  // Admin staff run their own part of Admin as an Admin; see server/catalogStaff.js.
  const currentUser = (req) =>
    staffActor(db, sessionUser(req), req, new URL(req.url, 'http://bam.local').pathname);
  const sessionHeaders = (userId) => {
    const value = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
      digest(value),
      userId,
      Date.now() + 2592000000,
    );
    return {
      'set-cookie': `bam_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secureCookies ? '; Secure' : ''}`,
    };
  };
  const checkOrigin = (req) => {
    if (req.headers['sec-fetch-site'] === 'cross-site') return false;
    if (!req.headers.origin) return true;
    try {
      const origin = new URL(req.headers.origin);
      return appOrigin ? origin.origin === appOrigin : origin.host === req.headers.host;
    } catch {
      return false;
    }
  };
  // Re-enter your own password before a sensitive action. Same throttling as login, and the
  // access check runs again afterwards in case it changed while the password was verified.
  const confirmAccountPassword = async (user, value, ip, access) => {
    if (!access.allowed()) throw new CatalogError(access.denied, 403, 'forbidden');
    if (typeof value !== 'string' || !value || value.length > 128)
      throw new CatalogError(
        `Masukkan kata sandi ${access.who} untuk melanjutkan.`,
        422,
        'validation_error',
      );
    const stored = db.prepare('SELECT password_hash FROM users WHERE id=?').get(user.id);
    const matches = await passwordQueue.run(ip, async () => {
      const delay = limiter.loginDelay(ip, accountRateKey(user));
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      return passwordCheck(value, stored.password_hash);
    });
    if (!matches) {
      const allowed = limiter.take('login', ip, accountRateKey(user));
      throw new CatalogError(
        `Kata sandi ${access.who} tidak sesuai. Periksa kembali atau coba beberapa saat lagi.`,
        allowed ? 401 : 429,
        allowed ? 'invalid_credentials' : 'rate_limited',
      );
    }
    if (
      !access.allowed() ||
      db.prepare('SELECT password_hash FROM users WHERE id=?').get(user.id)?.password_hash !==
        stored.password_hash
    )
      throw new CatalogError(access.changed, 403, 'forbidden');
  };
  const confirmOwnerPassword = (owner, value, ip) =>
    confirmAccountPassword(owner, value, ip, {
      allowed: () => isStoreOwner(db, owner),
      who: 'akun pemilik',
      denied: 'Akses pemilik diperlukan.',
      changed: 'Akses pemilik telah berubah. Masuk kembali.',
    });
  const confirmApprovalPassword = async (actor, value, ip) => {
    if (actor.role !== 'admin' || !accountIsApproved(db, actor.id))
      throw new CatalogError('Akses Admin atau Pemilik diperlukan.', 403, 'forbidden');
    if (typeof value !== 'string' || !value || value.length > 128)
      throw new CatalogError('Masukkan kata sandi akun pengelola.', 422, 'validation_error');
    const stored = db.prepare('SELECT password_hash,role FROM users WHERE id=?').get(actor.id);
    if (stored?.role !== 'admin')
      throw new CatalogError('Akses pengelola berubah.', 403, 'forbidden');
    const matches = await passwordQueue.run(ip, async () => {
      const delay = limiter.loginDelay(ip, accountRateKey(actor));
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      return passwordCheck(value, stored.password_hash);
    });
    if (!matches) {
      const allowed = limiter.take('login', ip, accountRateKey(actor));
      throw new CatalogError(
        'Kata sandi pengelola tidak sesuai.',
        allowed ? 401 : 429,
        allowed ? 'invalid_credentials' : 'rate_limited',
      );
    }
    const latest = db.prepare('SELECT password_hash,role FROM users WHERE id=?').get(actor.id);
    if (
      latest?.role !== 'admin' ||
      latest.password_hash !== stored.password_hash ||
      !accountIsActive(db, actor.id) ||
      !accountIsApproved(db, actor.id)
    )
      throw new CatalogError('Akses pengelola telah berubah. Masuk kembali.', 403, 'forbidden');
  };
  const handler = async (req, res) => {
    const writeHead = res.writeHead.bind(res);
    res.writeHead = (status, headers) =>
      writeHead(status, {
        ...responseHeaders(
          Boolean(req.socket?.encrypted) || identity.publicUrl?.protocol === 'https:',
        ),
        ...headers,
      });
    const requestId = randomUUID();
    let path = '';
    try {
      path = new URL(req.url, 'http://bam.local').pathname;
      // Uptime monitors call this every minute: no session, no mail refresh, one cheap read.
      if (path === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
        try {
          db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
          return json(res, 200, { status: 'ok' });
        } catch {
          return json(res, 503, { status: 'unavailable' });
        }
      }
      refreshMailSettings();
      if (!path.startsWith('/api/')) {
        if (site.respond(req, res, path)) return;
        return sendError(res, 404, 'not_found');
      }
      const bannerPhoto = req.method === 'GET' && BANNER_PHOTO_PATH.exec(path);
      const catalogPhoto = req.method === 'GET' && CATALOG_PHOTO_PATH.exec(path);
      if (catalogPhoto || bannerPhoto) {
        const asset = bannerPhoto
          ? banners.photo(bannerPhoto[1])
          : catalog.photoFile(catalogPhoto[1]);
        if (!asset) return sendError(res, 404, 'not_found');
        const etag = '"' + asset.hash + '"';
        // The URL contains the photo's own hash, so the content behind it never changes.
        const headers = {
          'cache-control': 'public, max-age=31536000, immutable',
          etag,
          'x-content-type-options': 'nosniff',
        };
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, headers);
          return res.end();
        }
        res.writeHead(200, { ...headers, 'content-type': asset.contentType });
        return res.end(asset.bytes);
      }
      const publicProductMatch = path.match(/^\/api\/public\/products\/([^/]+)(\/image)?$/);
      if (publicProductMatch && req.method === 'GET') {
        const item = site.product(decodeURIComponent(publicProductMatch[1]));
        if (!item) return sendError(res, 404, 'not_found');
        if (publicProductMatch[2]) {
          const stored = CATALOG_PHOTO_PATH.exec(item.imageData);
          const inline = item.imageData.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
          const file = stored
            ? catalog.photoFile(stored[1])
            : inline && { contentType: inline[1], bytes: Buffer.from(inline[2], 'base64') };
          if (!file) return sendError(res, 404, 'not_found');
          res.writeHead(200, {
            'content-type': file.contentType,
            'cache-control': 'public, max-age=300',
            'x-content-type-options': 'nosniff',
          });
          res.end(file.bytes);
          return;
        }
        return json(res, 200, { ...item, imageData: Boolean(item.imageData) });
      }
      const mutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
      if (mutation && !checkOrigin(req))
        return sendError(res, 403, 'invalid_origin', {
          form: 'Permintaan berasal dari situs yang tidak diizinkan.',
        });
      if (
        mutation &&
        path !== '/api/auth/logout' &&
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')
      )
        return sendError(res, 415, 'unsupported_media_type');
      if (req.method === 'GET' && path === '/api/inventory')
        return json(res, 200, workflow.stock({ publicRead: true }));
      if (path === '/api/team/customers') {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (!customerAccess(db, user).canViewCustomers)
          return sendError(res, 403, 'forbidden', {
            form: 'Izin melihat daftar pembeli diperlukan. Hubungi pemilik toko.',
          });
        if (req.method !== 'GET') return sendError(res, 405, 'method_not_allowed');
        return json(
          res,
          200,
          accounts.customers(user, new URL(req.url, 'http://bam.local').searchParams),
        );
      }
      const sharedCartMatch = path.match(
        /^\/api\/b2b\/stores\/([^/]+)\/(cart|carts|cart\/events)$/,
      );
      if (
        ['/api/delivery/calendar', '/api/delivery/personal'].includes(path) ||
        path.startsWith('/api/admin/delivery/')
      ) {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        const params = new URL(req.url, 'http://bam.local').searchParams;
        if (req.method === 'GET' && path === '/api/delivery/calendar')
          return json(res, 200, deliverySchedules.calendar(actor, params));
        if (req.method === 'GET' && path === '/api/delivery/personal')
          return json(res, 200, { delivery: deliverySchedules.snapshot(actor) });
        if (req.method === 'GET' && path === '/api/admin/delivery/regions')
          return json(res, 200, deliverySchedules.regions(actor));
        if (req.method === 'POST' && path === '/api/admin/delivery/regions')
          return json(res, 200, deliverySchedules.saveRegion(actor, await readBody(req)));
        if (req.method === 'GET' && path === '/api/admin/delivery/accounts')
          return json(res, 200, deliverySchedules.accounts(actor, params));
        if (req.method === 'POST' && path === '/api/admin/delivery/assignment')
          return json(res, 200, deliverySchedules.assign(actor, await readBody(req)));
        return sendError(res, 404, 'not_found');
      }
      if (path === '/api/b2b/cart-context' || sharedCartMatch) {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        if (path === '/api/b2b/cart-context' && req.method === 'GET')
          return json(res, 200, sharedCarts.context(actor));
        if (sharedCartMatch) {
          const storeId = decodeURIComponent(sharedCartMatch[1]);
          const params = new URL(req.url, 'http://bam.local').searchParams;
          if (req.method === 'GET') {
            if (sharedCartMatch[2] === 'carts')
              return json(res, 200, sharedCarts.list(actor, storeId, params));
            if (sharedCartMatch[2] === 'cart/events')
              return json(res, 200, sharedCarts.events(actor, storeId, params));
            return json(res, 200, { cart: sharedCarts.read(actor, storeId, params.get('date')) });
          }
          if (sharedCartMatch[2] === 'cart' && req.method === 'POST')
            return json(res, 200, {
              cart: sharedCarts.mutate(actor, storeId, await readBody(req)),
            });
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      if (path === '/api/admin/b2b/banks') {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        if (req.method === 'GET') return json(res, 200, b2bFinalization.banks(actor));
        if (req.method === 'PUT') {
          b2bStores.requireOwner(actor);
          const body = await readBody(req, 12000);
          await confirmOwnerPassword(actor, body?.currentPassword, clientIp(req));
          return json(res, 200, b2bFinalization.saveBank(actor, body));
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      const finalizationMatch = path.match(
        /^\/api\/admin\/b2b\/stores\/([^/]+)\/cart(?:\/(review))?$/,
      );
      if (path === '/api/admin/b2b/carts' || finalizationMatch) {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        b2bFinalization.admin(actor);
        const params = new URL(req.url, 'http://bam.local').searchParams;
        if (path === '/api/admin/b2b/carts' && req.method === 'GET')
          return json(res, 200, b2bFinalization.queue(actor, params));
        if (finalizationMatch) {
          const storeId = decodeURIComponent(finalizationMatch[1]);
          if (finalizationMatch[2] && req.method === 'GET')
            return json(res, 200, {
              review: b2bFinalization.review(actor, storeId, params.get('date')),
            });
          if (!finalizationMatch[2] && req.method === 'POST')
            return json(res, 200, b2bFinalization.change(actor, storeId, await readBody(req)));
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      const b2bDetailMatch = path.match(/^\/api\/b2b\/stores\/([^/]+)$/);
      if (
        path === '/api/b2b/stores' ||
        path === '/api/b2b/sales' ||
        path === '/api/b2b/visit-summary' ||
        path === '/api/b2b/sales/stores' ||
        path === '/api/b2b/accounts' ||
        path === '/api/b2b/sales/appoint' ||
        path === '/api/b2b/stores/create' ||
        b2bDetailMatch ||
        /^\/api\/b2b\/stores\/[^/]+\/(?:members|sales)(?:\/remove)?$/.test(path) ||
        /^\/api\/b2b\/stores\/[^/]+\/(?:owner|schedule)$/.test(path)
      ) {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        if (req.method === 'GET' && path === '/api/b2b/stores') {
          const params = new URL(req.url, 'http://bam.local').searchParams;
          return json(
            res,
            200,
            params.has('page')
              ? b2bStores.page(actor, params)
              : { stores: b2bStores.list(actor), role: b2bStores.role(actor) },
          );
        }
        if (req.method === 'GET' && path === '/api/b2b/accounts')
          return json(
            res,
            200,
            b2bStores.candidates(actor, new URL(req.url, 'http://bam.local').searchParams),
          );
        if (req.method === 'GET' && b2bDetailMatch && path !== '/api/b2b/stores/create')
          return json(res, 200, b2bStores.details(actor, decodeURIComponent(b2bDetailMatch[1])));
        if (req.method === 'PUT' && b2bDetailMatch && path !== '/api/b2b/stores/create')
          return json(res, 200, {
            store: b2bStores.update(
              actor,
              decodeURIComponent(b2bDetailMatch[1]),
              await readBody(req),
            ),
          });
        const ownerMatch = path.match(/^\/api\/b2b\/stores\/([^/]+)\/owner$/);
        if (ownerMatch && req.method === 'PUT')
          return json(res, 200, {
            store: b2bStores.setOwner(
              actor,
              decodeURIComponent(ownerMatch[1]),
              await readBody(req),
            ),
          });
        const deliveryScheduleMatch = path.match(/^\/api\/b2b\/stores\/([^/]+)\/schedule$/);
        if (deliveryScheduleMatch && req.method === 'POST') {
          const updated = b2bStores.setSchedule(
            actor,
            decodeURIComponent(deliveryScheduleMatch[1]),
            await readBody(req, 12000),
          );
          return json(res, 200, { store: updated });
        }
        // A Sales registers a new store and its owner's account; the Sales password is asked
        // again so nobody holding an unlocked phone can add stores.
        if (req.method === 'POST' && path === '/api/b2b/sales/stores') {
          const ip = clientIp(req);
          const body = await readBody(req);
          await confirmAccountPassword(actor, body?.currentPassword, ip, {
            allowed: () => b2bStores.isSales(actor.id),
            who: 'akun Sales Anda',
            denied: 'Hanya Sales yang dapat mendaftarkan toko dari sini.',
            changed: 'Akses Sales telah berubah. Masuk kembali.',
          });
          const fields = authFields(
            {
              name: body?.ownerName,
              phone: body?.phone,
              password: body?.password,
              street: body?.street,
              villageCode: body?.villageCode,
            },
            true,
          );
          const storeName = typeof body?.storeName === 'string' ? body.storeName.trim() : '';
          if (storeName.length < 2 || storeName.length > 100)
            fields.errors.storeName = 'Nama toko harus berisi 2–100 karakter.';
          if (Object.keys(fields.errors).length)
            return sendError(res, 422, 'validation_error', fields.errors);
          if (!limiter.take('salesStore', ip, 'sales-store:' + actor.id))
            return sendError(res, 429, 'too_many_stores', {
              form: 'Terlalu banyak pendaftaran toko dalam satu jam. Coba lagi nanti.',
            });
          const passwordHash = await passwordQueue.run(ip, () => hashPassword(fields.password));
          let store;
          try {
            store = b2bStores.registerBySales(
              actor,
              { storeName },
              {
                name: fields.name,
                phone: fields.phone,
                address: fields.address,
                street: fields.street,
                villageCode: fields.villageCode,
                passwordHash,
                claimPhone: (userId, phone) => {
                  phoneDirectory.claim(userId, phone);
                  db.prepare(
                    'INSERT INTO user_contact_phones(user_id,phone,revision) VALUES(?,?,?)',
                  ).run(userId, phone, randomUUID());
                },
              },
            );
          } catch (error) {
            // A number already in use is answered at the phone field, with what to do next.
            if (['phone_registered', 'phone_unavailable'].includes(error?.code))
              return sendError(res, 409, 'phone_registered', { phone: PHONE_REGISTERED });
            throw error;
          }
          return json(res, 201, { store });
        }
        if (req.method === 'GET' && path === '/api/b2b/visit-summary')
          return json(
            res,
            200,
            b2bStores.visitSummary(actor, new URL(req.url, 'http://bam.local').searchParams),
          );
        if (req.method === 'GET' && path === '/api/b2b/sales')
          return json(res, 200, { sales: b2bStores.salesList(actor) });
        if (req.method === 'POST' && path === '/api/b2b/stores/create') {
          b2bStores.requireOwner(actor);
          const body = await readBody(req);
          if (!body?.deliverySchedule)
            throw new CatalogError(
              'Hari, frekuensi, dan tanggal acuan pengiriman wajib diisi.',
              422,
              'schedule_required',
            );
          return json(res, 201, { store: b2bStores.create(actor, body) });
        }
        if (req.method === 'POST' && path === '/api/b2b/sales/appoint')
          return json(res, 200, b2bStores.appointSales(actor, (await readBody(req)).userId));
        const match = path.match(/^\/api\/b2b\/stores\/([^/]+)\/(members|sales)$/);
        if (match && req.method === 'POST') {
          const body = await readBody(req);
          const userId = body.userId;
          const storeId = decodeURIComponent(match[1]);
          return json(
            res,
            200,
            match[2] === 'sales'
              ? b2bStores.assignSales(actor, storeId, userId, body)
              : b2bStores.addMember(actor, storeId, userId, body),
          );
        }
        const removeMatch = path.match(/^\/api\/b2b\/stores\/([^/]+)\/(members|sales)\/remove$/);
        if (removeMatch && req.method === 'POST')
          return json(
            res,
            200,
            b2bStores.removeLink(
              actor,
              decodeURIComponent(removeMatch[1]),
              removeMatch[2],
              await readBody(req),
            ),
          );
        return sendError(res, 405, 'method_not_allowed');
      }
      const approvalMatch = path.match(/^\/api\/admin\/approvals(?:\/([^/]+))?$/);
      if (approvalMatch) {
        const admin = currentUser(req);
        if (!admin) return sendError(res, 401, 'unauthorized');
        if (admin.role !== 'admin') return sendError(res, 403, 'forbidden');
        if (req.method === 'GET' && !approvalMatch[1])
          return json(
            res,
            200,
            accounts.listApprovals(admin, new URL(req.url, 'http://bam.local').searchParams),
          );
        if (req.method === 'POST' && approvalMatch[1]) {
          const body = await readBody(req, 12000);
          await confirmApprovalPassword(admin, body?.currentPassword, clientIp(req));
          return json(
            res,
            200,
            accounts.reviewApproval(admin, decodeURIComponent(approvalMatch[1]), body),
          );
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      // Profile photo of an account, for the owner's account list.
      const accountPhoto = path.match(/^\/api\/admin\/accounts\/([^/]+)\/photo$/);
      if (accountPhoto && req.method === 'GET') {
        const owner = currentUser(req);
        if (!owner) return sendError(res, 401, 'unauthorized');
        if (!isStoreOwner(db, owner)) return sendError(res, 403, 'forbidden');
        const photo = db
          .prepare('SELECT photo FROM user_profile_photos WHERE user_id=?')
          .get(decodeURIComponent(accountPhoto[1]))?.photo;
        const image = photo?.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
        if (!image) return sendError(res, 404, 'not_found');
        res.writeHead(200, {
          'content-type': image[1],
          // The URL carries a version, so a changed photo gets a new URL.
          'cache-control': 'private, max-age=86400',
          'x-content-type-options': 'nosniff',
        });
        res.end(Buffer.from(image[2], 'base64'));
        return;
      }
      const accountMatch = path.match(/^\/api\/admin\/accounts(?:\/([^/]+))?$/);
      if (accountMatch) {
        const owner = currentUser(req);
        if (!owner) return sendError(res, 401, 'unauthorized');
        if (!isStoreOwner(db, owner))
          return sendError(res, 403, 'forbidden', {
            form: 'Kelola akun hanya tersedia untuk pemilik toko.',
          });
        if (req.method === 'GET' && !accountMatch[1]) {
          const listed = accounts.list(owner, new URL(req.url, 'http://bam.local').searchParams);
          return json(res, 200, { ...listed, users: listed.users.map(accountProfile) });
        }
        if (req.method === 'POST' && accountMatch[1]) {
          const body = await readBody(req, 12000);
          await confirmOwnerPassword(owner, body?.currentPassword, clientIp(req));
          if (body?.action === 'reset-password') {
            // Hash outside the account transaction; show the new password to the owner once.
            const temporary = temporaryPassword();
            const passwordHash = await passwordQueue.run(clientIp(req), () =>
              hashPassword(temporary),
            );
            const result = accounts.change(owner, decodeURIComponent(accountMatch[1]), body, {
              passwordHash,
            });
            return json(res, 200, { ...result, temporaryPassword: temporary });
          }
          return json(res, 200, accounts.change(owner, decodeURIComponent(accountMatch[1]), body));
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      // Manual or automatic approval of new registrations: Admins may read it, only the owner changes it.
      // Piutang toko: Admin reads and records payments; only the owner sets a store's period.
      if (path.startsWith('/api/admin/receivables')) {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (user.role !== 'admin') return sendError(res, 403, 'forbidden');
        const owner = isStoreOwner(db, user);
        if (req.method === 'GET' && path === '/api/admin/receivables')
          return json(res, 200, receivables.list({ canEditTerms: owner }));
        // The COD "barang sampai" dialog shows the due date this store will get.
        if (req.method === 'GET' && path === '/api/admin/receivables/terms') {
          const storeId = new URL(req.url, 'http://bam.local').searchParams.get('storeId') || '';
          return json(res, 200, { days: receivables.creditDays({ b2b: { storeId } }) });
        }
        if (req.method === 'POST' && path === '/api/admin/receivables/payments') {
          const result = receivables.pay(user, await readBody(req, 2000));
          return json(res, 200, { ...result, ...receivables.list({ canEditTerms: owner }) });
        }
        if (req.method === 'PUT' && path === '/api/admin/receivables/terms') {
          if (!owner)
            return sendError(res, 403, 'forbidden', {
              form: 'Hanya Pemilik yang dapat mengubah jatuh tempo toko.',
            });
          receivables.saveTerms(user, await readBody(req, 2000));
          return json(res, 200, receivables.list({ canEditTerms: true }));
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      if (path === '/api/admin/registration-settings') {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (user.role !== 'admin') return sendError(res, 403, 'forbidden');
        if (req.method === 'GET')
          return json(res, 200, {
            ...registrationSettings.snapshot(),
            canEdit: isStoreOwner(db, user),
          });
        if (req.method === 'PUT') {
          if (!isStoreOwner(db, user))
            return sendError(res, 403, 'forbidden', {
              form: 'Hanya Pemilik yang dapat mengubah cara persetujuan akun.',
            });
          const saved = registrationSettings.save(user, await readBody(req, 2000));
          return json(res, 200, { ...saved, canEdit: true });
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      if (path === '/api/admin/email-settings' || path === '/api/admin/email-settings/test') {
        const owner = currentUser(req);
        if (!owner) return sendError(res, 401, 'unauthorized');
        if (!isStoreOwner(db, owner))
          return sendError(res, 403, 'forbidden', {
            form: 'Pengaturan email hanya dapat dibuka oleh pemilik toko.',
          });
        if (req.method === 'GET' && path === '/api/admin/email-settings')
          return json(res, 200, emailSettings.snapshot());
        if (req.method === 'POST') {
          const body = await readBody(req, 12000),
            ip = clientIp(req);
          await confirmOwnerPassword(owner, body?.currentPassword, ip);
          const result = path.endsWith('/test')
            ? await emailSettings.sendTest(owner, body.revision)
            : emailSettings.save(owner, body);
          refreshMailSettings();
          return json(res, 200, result);
        }
        return sendError(res, 405, 'method_not_allowed');
      }
      // Product reviews: public summaries and lists, buyer reviews per order, Admin moderation.
      if (req.method === 'GET' && path === '/api/reviews/summary')
        return json(res, 200, { summary: reviews.summary() });
      const productReviewsMatch = path.match(/^\/api\/products\/([^/]+)\/reviews$/);
      if (productReviewsMatch && req.method === 'GET')
        return json(res, 200, reviews.forProduct(decodeURIComponent(productReviewsMatch[1])));
      const orderReviewsMatch = path.match(/^\/api\/orders\/([^/]+)\/reviews$/);
      const adminReviewMatch = path.match(/^\/api\/admin\/reviews(?:\/([^/]+))?$/);
      if (orderReviewsMatch || adminReviewMatch) {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (orderReviewsMatch) {
          const orderId = decodeURIComponent(orderReviewsMatch[1]);
          if (req.method === 'GET') return json(res, 200, reviews.forOrder(user, orderId));
          if (req.method === 'PUT')
            return json(res, 200, reviews.save(user, orderId, await readBody(req, 5000)));
          return sendError(res, 405, 'method_not_allowed');
        }
        if (user.role !== 'admin') return sendError(res, 403, 'forbidden');
        if (!adminReviewMatch[1] && req.method === 'GET')
          return json(
            res,
            200,
            reviews.adminList(new URL(req.url, 'http://bam.local').searchParams),
          );
        if (adminReviewMatch[1] && req.method === 'PUT')
          return json(
            res,
            200,
            reviews.setHidden(
              user,
              decodeURIComponent(adminReviewMatch[1]),
              await readBody(req, 1000),
            ),
          );
        return sendError(res, 405, 'method_not_allowed');
      }
      if (
        path === '/api/orders' ||
        path.startsWith('/api/orders/') ||
        path === '/api/admin/orders' ||
        path === '/api/admin/readiness' ||
        path.startsWith('/api/admin/notifications/') ||
        path === '/api/admin/inventory' ||
        path === '/api/admin/inventory/import'
      ) {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (path.startsWith('/api/admin/') && user.role !== 'admin')
          return sendError(res, 403, 'forbidden');
        if (path === '/api/admin/readiness' && req.method === 'GET')
          return json(res, 200, {
            emailReady: identity.ready,
            whatsappConfigured: phoneVerification.ready,
            whatsappInvoiceReady: delivery.sender.invoiceReady,
            whatsappUpdateReady: delivery.sender.updateReady,
            documentDelivery: delivery.summary(),
            deliveryCutoffConfigured: b2bCutoff != null,
            canManageEmail: isStoreOwner(db, user),
            verificationRequired: true,
            codOnly: !legacyCommerceFixture,
            transferReady: Boolean(company.snapshot().profile.bankAccount),
            delivery: messages.summary(),
            skippedReasons: messages.skippedSummary(),
            accountDelivery: db
              .prepare(
                'SELECT COUNT(*) AS queued,COALESCE(SUM(CASE WHEN attempts>0 THEN 1 ELSE 0 END),0) AS retrying FROM auth_mail_outbox',
              )
              .get(),
            failedMessages: messages.failedMessages(),
            pendingOrders: db
              .prepare(
                "SELECT COUNT(*) AS n FROM orders WHERE status IN ('awaiting_confirmation','awaiting_review')",
              )
              .get().n,
            processingOrders: db
              .prepare("SELECT COUNT(*) AS n FROM orders WHERE status='processing'")
              .get().n,
            proofPending: db
              .prepare(
                "SELECT COUNT(*) AS n FROM orders WHERE json_extract(data,'$.payment.status')='proof_submitted'",
              )
              .get().n,
            approvalsPending: db
              .prepare("SELECT COUNT(*) AS n FROM account_approvals WHERE status='pending'")
              .get().n,
            // Orders per status, for the status tabs on the admin order list.
            orderStatusCounts: Object.fromEntries(
              db
                .prepare('SELECT status, COUNT(*) AS n FROM orders GROUP BY status')
                .all()
                .map((row) => [row.status, row.n]),
            ),
          });
        const retryMatch = path.match(/^\/api\/admin\/notifications\/(.+)\/retry$/);
        if (retryMatch && req.method === 'POST')
          return json(res, 200, { retried: messages.retry(decodeURIComponent(retryMatch[1])) });
        const proofMatch = path.match(/^\/api\/orders\/([^/]+)\/proof\/([a-f0-9]{64})$/);
        if (proofMatch && req.method === 'GET') {
          const proof = workflow.proof(user, decodeURIComponent(proofMatch[1]), proofMatch[2]);
          res.writeHead(200, {
            'content-type': proof.mime,
            'cache-control': 'private, no-store',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; sandbox",
          });
          res.end(Buffer.from(proof.bytes));
          return;
        }
        const uploadMatch = path.match(/^\/api\/orders\/([^/]+)\/proof$/);
        if (uploadMatch && req.method === 'POST') {
          const body = await readBody(req, 1500000);
          return json(res, 200, {
            order: workflow.update(user, decodeURIComponent(uploadMatch[1]), {
              ...body,
              action: 'submit_proof',
            }),
          });
        }
        if (path === '/api/admin/inventory' && req.method === 'GET')
          return json(res, 200, workflow.stock());
        if (path === '/api/admin/inventory/import' && req.method === 'POST')
          return json(res, 200, workflow.importStock(user, await readBody(req, 500000)));
        if (path === '/api/admin/inventory' && req.method === 'PUT')
          return json(res, 200, workflow.setStock(user, await readBody(req)));
        if (req.method === 'GET' && ['/api/orders', '/api/admin/orders'].includes(path))
          return json(
            res,
            200,
            workflow.list(user, {
              admin: path === '/api/admin/orders',
              before: new URL(req.url, 'http://bam.local').searchParams.get('before') || '',
              q: new URL(req.url, 'http://bam.local').searchParams.get('q') || '',
              status: new URL(req.url, 'http://bam.local').searchParams.get('status') || 'all',
            }),
          );
        if (req.method === 'POST' && path === '/api/orders') {
          // Setiap akun, termasuk Sales dan pembeli toko, boleh belanja untuk dirinya sendiri.
          // Pesanan toko tetap hanya lahir dari finalisasi Admin (b2bFinalization), bukan dari sini.
          return json(res, 201, {
            order: workflow.create(user, await readBody(req), clientIp(req)),
          });
        }
        const imageMatch = path.match(/^\/api\/orders\/([^/]+)\/images\/(\d+)$/);
        if (imageMatch && req.method === 'GET') {
          const picture = workflow.image(
            user,
            decodeURIComponent(imageMatch[1]),
            Number(imageMatch[2]),
          );
          res.writeHead(200, {
            'content-type': picture.contentType,
            'cache-control': 'private, no-store',
            'x-content-type-options': 'nosniff',
          });
          res.end(picture.bytes);
          return;
        }
        const orderMatch = path.match(/^\/api\/orders\/([^/]+)$/);
        if (orderMatch && req.method === 'GET')
          return json(res, 200, { order: workflow.get(user, decodeURIComponent(orderMatch[1])) });
        if (orderMatch && req.method === 'PUT')
          return json(res, 200, {
            order: workflow.update(user, decodeURIComponent(orderMatch[1]), await readBody(req)),
          });
        return sendError(res, 404, 'not_found');
      }
      // Product suggestions from this account's own (and its stores') orders.
      if (req.method === 'GET' && path === '/api/recommendations') {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        return json(res, 200, recommendations({ db, workflow, catalog, company }, user), {
          'cache-control': 'private, no-store',
        });
      }
      if (req.method === 'GET' && path === '/api/company')
        return json(res, 200, company.snapshot());
      if (req.method === 'GET' && path === '/api/promotions')
        return json(res, 200, promotions.public(), { 'cache-control': 'no-cache' });
      if (path === '/api/admin/promotions' && (req.method === 'GET' || req.method === 'PUT')) {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (user.role !== 'admin') return sendError(res, 403, 'forbidden');
        if (req.method === 'GET') return json(res, 200, promotions.admin());
        return json(res, 200, promotions.save(await readBody(req, 200000), user));
      }
      if (req.method === 'GET' && path === '/api/home/banners')
        return json(res, 200, banners.public(), { 'cache-control': 'no-cache' });
      if (path === '/api/admin/banners' && (req.method === 'GET' || req.method === 'PUT')) {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (user.role !== 'admin') return sendError(res, 403, 'forbidden');
        if (req.method === 'GET') return json(res, 200, banners.admin());
        return json(res, 200, banners.save(await readBody(req, 20 * 1024 * 1024), user));
      }
      if (path === '/api/admin/company' && req.method === 'PUT') {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (user.role !== 'admin') return sendError(res, 403, 'forbidden');
        const before = company.snapshot().profile.stockMode;
        const saved = company.save(await readBody(req, 1500000));
        // Counting on or off resets the stock numbers to match (see applyStockMode).
        if (saved.profile.stockMode !== before)
          workflow.applyStockMode(saved.profile.stockMode, user);
        return json(res, 200, saved);
      }
      if (req.method === 'GET' && path === '/api/catalog') {
        // Ratings come only from buyer reviews, never from catalog sample data.
        const snapshot = catalog.publicSnapshot();
        const ratings = reviews.summary();
        // Prices are for signed-in (approved) accounts only; visitors get names and photos.
        const pricesHidden = !currentUser(req);
        return sendCatalogJson(req, res, {
          ...snapshot,
          ...(pricesHidden ? { pricesHidden: true } : {}),
          edits: snapshot.edits.map((draft) => ({
            ...draft,
            ...(pricesHidden
              ? {
                  variants: draft.variants.map((variant) => ({
                    ...variant,
                    price: null,
                    oldPrice: null,
                  })),
                }
              : {}),
            rating: ratings[draft.groupId]?.average || 0,
            reviewCount: ratings[draft.groupId]?.count || 0,
          })),
        });
      }
      if (path === '/api/admin/catalog' && req.method === 'PUT') {
        const user = currentUser(req);
        if (!user) return sendError(res, 401, 'unauthorized');
        if (user.role !== 'admin') return sendError(res, 403, 'forbidden');
        return json(
          res,
          200,
          catalog.publicSnapshot(
            catalog.save(await readBody(req, 20 * 1024 * 1024), {
              lockMasters: user.catalogStaff === true,
            }),
          ),
        );
      }
      if (req.method === 'GET' && path === '/api/auth/me') {
        const user = currentUser(req);
        return user
          ? json(res, 200, { user: publicUser(user) })
          : sendError(res, 401, 'unauthorized');
      }
      if (req.method === 'GET' && path === '/api/auth/features')
        return json(res, 200, {
          profilePhone: true,
          contactVerification: true,
          phoneVerificationReady: phoneVerification.ready,
          phoneRecovery: true,
          optionalEmail: true,
          emailReady: identity.ready,
          newRegistrationsRequireVerification: true,
          registrationUsesOriginalPassword: true,
          registrationRequiresApproval: true,
        });
      if (
        req.method === 'POST' &&
        [
          '/api/auth/forgot-password',
          '/api/auth/reset-password',
          '/api/auth/verify-email',
          '/api/auth/verification/request',
          '/api/auth/verification/resend',
          '/api/auth/change-password',
        ].includes(path)
      ) {
        const user = currentUser(req);
        if (['/api/auth/verification/request', '/api/auth/change-password'].includes(path) && !user)
          return sendError(res, 401, 'unauthorized');
        const body = await readBody(req);
        const ip = clientIp(req);
        const result =
          path === '/api/auth/forgot-password'
            ? await identity.forgot(body.email, ip)
            : path === '/api/auth/reset-password'
              ? await identity.reset(body.token, body.password, ip)
              : path === '/api/auth/verify-email'
                ? await identity.verify(body.token, body.password, ip)
                : path === '/api/auth/verification/request'
                  ? identity.requestVerification(user, ip)
                  : path === '/api/auth/verification/resend'
                    ? await identity.resendRegistrationVerification(body.email, ip)
                    : await identity.changePassword(user, body.currentPassword, body.password, ip);
        return json(
          res,
          path === '/api/auth/forgot-password' ||
            path === '/api/auth/verification/request' ||
            path === '/api/auth/verification/resend'
            ? 202
            : 200,
          result,
        );
      }
      if (req.method === 'POST' && path === '/api/auth/forgot-phone') {
        const body = await readBody(req);
        return json(res, 202, await phoneRecovery.request(body?.phone, clientIp(req)));
      }
      if (req.method === 'POST' && path === '/api/auth/reset-phone')
        return json(res, 200, await phoneRecovery.confirm(await readBody(req), clientIp(req)));
      // Public: lets the sign-up page say whether a new account waits for approval.
      if (req.method === 'GET' && path === '/api/auth/registration-mode')
        return json(res, 200, { autoApprove: registrationSettings.snapshot().autoApprove });
      if (req.method === 'POST' && path === '/api/auth/register') {
        const fields = authFields(await readBody(req), true);
        if (Object.keys(fields.errors).length)
          return sendError(res, 422, 'validation_error', fields.errors);
        return json(res, 202, await identity.register(fields, clientIp(req)));
      }
      if (req.method === 'POST' && path === '/api/auth/login') {
        const fields = authFields(await readBody(req), false);
        if (Object.keys(fields.errors).length)
          return sendError(res, 422, 'validation_error', fields.errors);
        const user = fields.phone
          ? db.prepare('SELECT * FROM users WHERE id=?').get(phoneDirectory.find(fields.phone))
          : db.prepare('SELECT * FROM users WHERE email=?').get(fields.email);
        const storedHashValid = validPasswordHash(user?.password_hash);
        // Email and phone aliases for a known account share the same throttling budget.
        const rateKey = user ? accountRateKey(user) : fields.loginKey;
        const ip = clientIp(req);
        const matches = await passwordQueue.run(ip, async () => {
          // Slow a source after repeated failures; a correct password still works.
          // The bounded queue also bounds delayed work and its concurrency per IP.
          const delay = limiter.loginDelay(ip, rateKey);
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          return passwordCheck(
            fields.password,
            storedHashValid ? user.password_hash : DUMMY_PASSWORD_HASH,
          );
        });
        if (
          !user ||
          !storedHashValid ||
          !matches ||
          db.prepare('SELECT password_hash FROM users WHERE id=?').get(user.id)?.password_hash !==
            user.password_hash
        ) {
          const allowed = limiter.take('login', ip, rateKey);
          return sendError(
            res,
            allowed ? 401 : 429,
            allowed ? 'invalid_credentials' : 'too_many_attempts',
            {
              form: allowed
                ? 'Email, nomor HP, atau kata sandi salah.'
                : 'Terlalu banyak percobaan gagal dari koneksi ini. Coba kembali nanti atau gunakan pemulihan akun.',
            },
          );
        }
        if (!accountIsActive(db, user.id))
          return sendError(res, 403, 'account_disabled', {
            form: 'Akun ini dinonaktifkan. Hubungi pemilik toko.',
          });
        if (!accountIsApproved(db, user.id))
          return sendError(res, 403, 'approval_required', {
            form: 'Akun belum dapat masuk karena persetujuan pengelola masih diperlukan. Hubungi Admin atau Pemilik toko bila perlu bantuan.',
          });
        limiter.clearLoginPair(ip, rateKey);
        return json(res, 200, { user: publicUser(user) }, sessionHeaders(user.id));
      }
      if (req.method === 'POST' && path === '/api/auth/logout') {
        const value = token(req);
        if (value) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(value));
        return json(
          res,
          200,
          { ok: true },
          {
            'set-cookie': `bam_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureCookies ? '; Secure' : ''}`,
          },
        );
      }
      if (path.startsWith('/api/admin/users')) {
        const admin = currentUser(req);
        if (!admin) return sendError(res, 401, 'unauthorized');
        if (!isStoreOwner(db, admin)) return sendError(res, 403, 'forbidden');
        if (req.method === 'GET' && path === '/api/admin/users')
          return json(res, 200, {
            users: db
              .prepare(
                "SELECT id,name,COALESCE(email,'') AS email,address,role,created_at AS createdAt FROM users ORDER BY created_at DESC",
              )
              .all(),
          });
      }
      if (req.method === 'GET' && path === '/api/profile/phone/verification') {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        return json(res, 200, phoneVerification.status(actor.id));
      }
      if (
        req.method === 'POST' &&
        [
          '/api/profile/phone/verification/request',
          '/api/profile/phone/verification/confirm',
        ].includes(path)
      ) {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        const body = await readBody(req);
        const result = path.endsWith('/request')
          ? await phoneVerification.request(actor, body.phone, clientIp(req))
          : await phoneVerification.confirm(actor, body, clientIp(req));
        return json(res, 200, result);
      }
      if (path === '/api/cart') {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        if (req.method === 'GET') return json(res, 200, personalCarts.read(actor.id));
        if (req.method !== 'PUT') return sendError(res, 405, 'method_not_allowed');
        try {
          return json(res, 200, personalCarts.save(actor.id, await readBody(req, 200000)));
        } catch (error) {
          // A newer cart from another device wins; the client replaces its copy with it.
          if (error?.code === 'cart_conflict')
            return json(res, 409, {
              error: 'cart_conflict',
              errors: { form: error.message },
              current: error.current,
            });
          throw error;
        }
      }
      if (req.method === 'PUT' && path === '/api/profile/phone/whatsapp-notifications') {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        const body = await readBody(req);
        return json(res, 200, phoneVerification.setWhatsAppNotifications(actor.id, body.enabled));
      }
      if (req.method === 'PUT' && path === '/api/profile/phone') {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        const body = await readBody(req);
        // Contact information is not proof of ownership and never authenticates an account.
        phoneVerification.save(actor.id, body.phone);
        return json(res, 200, { user: publicUser(actor) });
      }
      if (req.method === 'PUT' && path === '/api/profile/photo') {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        const body = await readBody(req, 1400100);
        const avatar = photo(body.avatar);
        if (avatar)
          db.prepare(
            'INSERT INTO user_profile_photos(user_id,photo) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET photo=excluded.photo',
          ).run(actor.id, avatar);
        else db.prepare('DELETE FROM user_profile_photos WHERE user_id=?').run(actor.id);
        return json(res, 200, { user: publicUser(actor) });
      }
      if (
        (req.method === 'PUT' && path === '/api/profile') ||
        (req.method === 'PUT' && path.startsWith('/api/admin/users/'))
      ) {
        const actor = currentUser(req);
        if (!actor) return sendError(res, 401, 'unauthorized');
        if (path !== '/api/profile' && !isStoreOwner(db, actor))
          return sendError(res, 403, 'forbidden');
        const userId = path === '/api/profile' ? actor.id : path.slice('/api/admin/users/'.length);
        const body = await readBody(req);
        const name = typeof body?.name === 'string' ? body.name.trim() : '';
        const area = areaFields(body);
        if (name.length < 2 || name.length > 100)
          return sendError(res, 422, 'validation_error', { form: 'Nama penerima tidak valid.' });
        if (Object.keys(area.errors).length)
          return sendError(res, 422, 'validation_error', {
            ...area.errors,
            form: area.errors.villageCode || area.errors.street,
          });
        const address = area.address;
        const canEditStoreName = path === '/api/profile' && Object.hasOwn(body, 'storeName');
        const storeName =
          canEditStoreName && typeof body.storeName === 'string' ? body.storeName.trim() : '';
        if (
          canEditStoreName &&
          (typeof body.storeName !== 'string' ||
            (storeName.length > 0 && storeName.length < 2) ||
            storeName.length > 100)
        )
          return sendError(res, 422, 'validation_error', {
            form: 'Label alamat harus kosong atau berisi 2–100 karakter.',
          });
        const user = db
          .prepare('SELECT id,name,email,address,role FROM users WHERE id=?')
          .get(userId);
        if (!user) return sendError(res, 404, 'user_not_found');
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('UPDATE users SET name=?,address=? WHERE id=?').run(name, address, userId);
          db.prepare(
            'INSERT INTO user_addresses(user_id,street,village_code) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET street=excluded.street,village_code=excluded.village_code',
          ).run(userId, area.street, area.villageCode);
          if (canEditStoreName) {
            if (storeName)
              db.prepare(
                'INSERT INTO user_store_names(user_id,store_name) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET store_name=excluded.store_name',
              ).run(userId, storeName);
            else db.prepare('DELETE FROM user_store_names WHERE user_id=?').run(userId);
          }
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        return json(res, 200, { user: publicUser({ ...user, name, address }) });
      }
      return sendError(res, 404, 'not_found');
    } catch (error) {
      if (error instanceof URIError)
        return sendError(res, 400, 'invalid_url_encoding', {
          form: 'Alamat permintaan memiliki format karakter yang tidak valid.',
        });
      if (error instanceof CatalogError)
        return sendError(res, error.status, error.code, { form: error.message });
      if (error?.code === 'auth_busy')
        return sendError(res, 503, 'auth_busy', { form: error.message });
      logUnexpectedError(logger, error, {
        requestId,
        method: req.method,
        path: path.replace(/(\/api\/(?:orders|admin\/users))\/[^/]+/, '$1/:id'),
      });
      return sendError(
        res,
        500,
        'server_error',
        { form: 'Server belum dapat menyimpan perubahan. Coba kembali.' },
        { 'x-request-id': requestId },
      );
    }
  };
  return {
    server: createServer(handler),
    handler,
    db,
    catalog,
    banners,
    promotions,
    company,
    workflow,
    identity,
    phoneVerification,
    messages,
    delivery,
    registrationNotices,
    registrationSettings,
    emailSettings,
    accounts,
    b2bStores,
    deliverySchedules,
    sharedCarts,
    b2bFinalization,
    reviews,
    personalCarts,
    refreshMailSettings,
  };
}
