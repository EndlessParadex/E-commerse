import { randomUUID } from 'node:crypto';
import { CatalogError } from './catalog.js';
import { isStoreOwner } from './emailSettings.js';
import { customerAccess, customerAccessSchema } from './customerAccess.js';
import { ensureStaffSchema, STAFF_KINDS } from './catalogStaff.js';
import { customerRoles } from '../src/data/customerRoles.js';
import { accountIsActive, accountIsApproved } from './accountAccess.js';
import { normalizeWhatsApp } from '../src/state/whatsappModel.js';

const fail = (message, status = 422, code = 'validation_error') => {
  throw new CatalogError(message, status, code);
};
const fields = `u.id,u.name,COALESCE(u.email,'') AS email,u.address,u.role,u.created_at AS createdAt,
  COALESCE(v.role,'') AS customerRole,
  COALESCE(c.kind,'') AS staffAccess,
  COALESCE(a.revision,0) AS revision,a.disabled_at AS disabledAt,
  COALESCE(a.reason,'') AS reason,COALESCE(approval.status,'approved') AS approvalStatus,
  CASE WHEN o.user_id IS NOT NULL THEN 1 ELSE 0 END AS owner,
  CASE WHEN s.verified_at IS NOT NULL THEN 1 ELSE 0 END AS verified,
  s.verified_at AS emailVerifiedAt,COALESCE(p.phone,'') AS phone,p.verified_at AS phoneVerifiedAt,
  (SELECT COUNT(*) FROM orders t WHERE t.user_id=u.id) AS orderCount,
  (SELECT COUNT(*) FROM store_email_settings e WHERE e.updated_by=u.id) AS settingsReferences`;
const joins = `FROM users u LEFT JOIN account_access a ON a.user_id=u.id
  LEFT JOIN store_customer_viewers v ON v.user_id=u.id
  LEFT JOIN catalog_staff c ON c.user_id=u.id
  LEFT JOIN store_owners o ON o.user_id=u.id LEFT JOIN auth_account_state s ON s.user_id=u.id
  LEFT JOIN account_approvals approval ON approval.user_id=u.id
  LEFT JOIN user_contact_phones p ON p.user_id=u.id`;
export class AccountRepository {
  constructor(db, now) {
    Object.assign(this, { db, now });
    db.exec(customerAccessSchema);
    ensureStaffSchema(db);
    db.exec(`CREATE TABLE IF NOT EXISTS account_management_audit(
      id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,target_id TEXT NOT NULL,
      action TEXT NOT NULL,reason TEXT NOT NULL,created_at INTEGER NOT NULL
    );`);
    db.exec(
      'CREATE INDEX IF NOT EXISTS account_audit_target_action ON account_management_audit(target_id,action,created_at DESC)',
    );
  }
  requireOwner(actor) {
    if (!isStoreOwner(this.db, actor))
      fail('Kelola akun hanya tersedia untuk pemilik toko.', 403, 'forbidden');
  }
  present(row, actor) {
    if (!row) return null;
    // Explicit store ownership differs from BAM administration permissions.
    // One account may be a buyer at multiple stores; show its actual relations.
    const linkedStores = this.db
      .prepare(
        `SELECT s.store_code AS storeCode,
      s.store_name AS storeName,CASE WHEN own.user_id=m.user_id THEN 'owner' ELSE 'member' END AS storeRole
      FROM b2b_store_members m JOIN b2b_stores s ON s.id=m.store_id
      LEFT JOIN b2b_store_owners own ON own.store_id=m.store_id
      WHERE m.user_id=? AND s.active=1 ORDER BY s.store_name,s.store_code LIMIT 6`,
      )
      .all(row.id);
    const linkedStoreCount = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM b2b_store_members m
      JOIN b2b_stores s ON s.id=m.store_id WHERE m.user_id=? AND s.active=1`,
      )
      .get(row.id).n;
    const protectedReason =
      row.id === actor.id
        ? 'Akun yang sedang digunakan.'
        : row.owner
          ? 'Akun pemilik toko dilindungi.'
          : '';
    const deleteBlockedReason =
      protectedReason ||
      (row.orderCount
        ? 'Akun memiliki riwayat pesanan. Gunakan Nonaktifkan agar riwayat tetap tersedia.'
        : row.settingsReferences
          ? 'Akun tercatat dalam pengaturan toko. Gunakan Nonaktifkan.'
          : linkedStoreCount
            ? 'Lepas dahulu hubungan akun dengan toko melalui Toko & Sales sebelum menghapus akun.'
            : '');
    return {
      id: row.id,
      name: row.name,
      email: row.email || '',
      address: row.address,
      role: row.owner ? 'owner' : row.role,
      customerRole: row.customerRole,
      staffAccess: row.role === 'user' ? row.staffAccess : '',
      catalogStaff: row.role === 'user' && row.staffAccess === 'catalog',
      createdAt: row.createdAt,
      revision: row.revision,
      active: row.disabledAt == null && row.approvalStatus === 'approved',
      approvalStatus: row.approvalStatus,
      disabledAt: row.disabledAt,
      reason: row.reason,
      emailVerified: Boolean(row.verified),
      emailVerifiedAt: row.emailVerifiedAt ?? null,
      phone: row.phone || '',
      phoneVerified: row.phoneVerifiedAt != null,
      contactVerified: Boolean(row.verified) || row.phoneVerifiedAt != null,
      phoneVerifiedAt: row.phoneVerifiedAt ?? null,
      orderCount: row.orderCount,
      linkedStores,
      linkedStoreCount,
      protectedReason,
      deleteBlockedReason,
      canDisable: !protectedReason && row.disabledAt == null && row.approvalStatus === 'approved',
      canReactivate: !protectedReason && row.disabledAt != null,
      canDelete: !deleteBlockedReason,
      canSetCustomerAccess: !protectedReason,
      canResetPassword:
        !protectedReason && row.disabledAt == null && row.approvalStatus === 'approved',
    };
  }
  get(id, actor) {
    return this.present(this.db.prepare(`SELECT ${fields} ${joins} WHERE u.id=?`).get(id), actor);
  }
  list(actor, params) {
    this.requireOwner(actor);
    const query = (params.get('q') || '').trim().toLocaleLowerCase('id'),
      status = params.get('status') || 'all',
      role = params.get('role') || 'all',
      page = Number(params.get('page') || 1);
    if (
      query.length > 200 ||
      !['all', 'active', 'disabled', 'pending', 'rejected'].includes(status) ||
      !['all', 'user', 'admin', 'owner', 'chair', 'deputy', 'trusted', 'catalog'].includes(role) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000
    )
      fail('Filter akun tidak valid.');
    const where = [],
      args = [];
    if (query) {
      const normalizedPhone = normalizeWhatsApp(query);
      where.push(
        "(instr(lower(u.name||' '||COALESCE(u.email,'')||' '||COALESCE(p.phone,'')),?)>0" +
          (normalizedPhone ? ' OR p.phone=?' : '') +
          ')',
      );
      args.push(query);
      if (normalizedPhone) args.push(normalizedPhone);
    }
    if (status !== 'all') {
      if (status === 'active')
        where.push("a.disabled_at IS NULL AND COALESCE(approval.status,'approved')='approved'");
      else if (status === 'disabled') where.push('a.disabled_at IS NOT NULL');
      else {
        where.push('approval.status=?');
        args.push(status);
      }
    }
    if (role === 'owner') where.push('o.user_id IS NOT NULL');
    else if (role === 'catalog') where.push("c.user_id IS NOT NULL AND u.role='user'");
    else if (['chair', 'deputy', 'trusted'].includes(role)) {
      where.push('v.role=? AND o.user_id IS NULL');
      args.push(role);
    } else if (role !== 'all') {
      where.push('u.role=? AND o.user_id IS NULL AND v.user_id IS NULL');
      args.push(role);
    }
    const filter = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = this.db.prepare(`SELECT COUNT(*) AS n ${joins}${filter}`).get(...args).n;
    const pageSize = 25;
    const users = this.db
      .prepare(
        `SELECT ${fields} ${joins}${filter} ORDER BY u.created_at DESC,u.id LIMIT ? OFFSET ?`,
      )
      .all(...args, pageSize, (page - 1) * pageSize)
      .map((row) => this.present(row, actor));
    return { users, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
  }
  requireApprover(actor) {
    if (
      actor?.role !== 'admin' ||
      !accountIsActive(this.db, actor.id) ||
      !accountIsApproved(this.db, actor.id)
    )
      fail('Hanya Admin atau Pemilik yang dapat memeriksa pendaftaran.', 403, 'forbidden');
  }
  listApprovals(actor, params) {
    this.requireApprover(actor);
    const status = params.get('status') || 'pending';
    const query = (params.get('q') || '').trim().toLocaleLowerCase('id');
    const page = Number(params.get('page') || 1);
    if (
      !['pending', 'rejected', 'approved', 'all', 'any'].includes(status) ||
      query.length > 200 ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000
    )
      fail('Filter persetujuan tidak valid.');
    const where = ["u.role='user'"];
    const args = [];
    if (query) {
      const phoneQuery = normalizeWhatsApp(query);
      where.push(
        "(instr(lower(u.name||' '||COALESCE(u.email,'')||' '||COALESCE(p.phone,'')),?)>0" +
          (phoneQuery ? ' OR p.phone=?' : '') +
          ')',
      );
      args.push(query);
      if (phoneQuery) args.push(phoneQuery);
    }
    const from = `FROM account_approvals a JOIN users u ON u.id=a.user_id
      LEFT JOIN auth_account_state s ON s.user_id=u.id
      LEFT JOIN user_contact_phones p ON p.user_id=u.id
      LEFT JOIN users manager ON manager.id=a.decided_by`;
    const summary = { pending: 0, approved: 0, rejected: 0, total: 0 };
    for (const row of this.db
      .prepare(
        'SELECT a.status,COUNT(*) AS n ' +
          from +
          ' WHERE ' +
          where.join(' AND ') +
          ' GROUP BY a.status',
      )
      .all(...args)) {
      summary[row.status] = row.n;
      summary.total += row.n;
    }
    // Keep the existing "all" contract (pending + rejected); "any" includes decided registrations.
    if (status === 'all') where.push("a.status IN ('pending','rejected')");
    else if (status !== 'any') {
      where.push('a.status=?');
      args.push(status);
    }
    const clause = ' WHERE ' + where.join(' AND ');
    const total = this.db.prepare('SELECT COUNT(*) AS n ' + from + clause).get(...args).n;
    const pageSize = 25;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const actualPage = Math.min(page, pages);
    const users = this.db
      .prepare(
        `SELECT u.id,u.name,COALESCE(u.email,'') AS email,u.address,u.created_at AS createdAt,a.status AS approvalStatus,a.revision,
          s.verified_at AS verifiedAt,p.phone,p.verified_at AS phoneVerifiedAt,
          a.decided_at AS decidedAt,COALESCE(manager.name,CASE WHEN a.decided_by='system:auto' THEN 'Otomatis' END) AS decidedByName,
          (SELECT reason FROM account_management_audit audit WHERE audit.target_id=u.id AND audit.actor_id=a.decided_by
            AND audit.action=CASE a.status WHEN 'approved' THEN 'registration:approve' WHEN 'rejected' THEN 'registration:reject' END
            ORDER BY audit.created_at DESC,audit.id DESC LIMIT 1) AS decisionReason ` +
          from +
          clause +
          // Waiting registrations: oldest first, so nobody is left at the bottom of the list.
          (['pending', 'all'].includes(status)
            ? ' ORDER BY u.created_at,u.id LIMIT ? OFFSET ?'
            : ' ORDER BY u.created_at DESC,u.id LIMIT ? OFFSET ?'),
      )
      .all(...args, pageSize, (actualPage - 1) * pageSize)
      .map((row) => ({
        id: row.id,
        name: row.name,
        email: row.email || '',
        address: row.address,
        phone: row.phone || '',
        phoneVerified: row.phoneVerifiedAt != null,
        createdAt: row.createdAt,
        approvalStatus: row.approvalStatus,
        revision: row.revision,
        emailVerified: row.verifiedAt != null,
        emailVerifiedAt: row.verifiedAt ?? null,
        decidedAt: row.decidedAt ?? null,
        decidedByName: row.decidedByName || '',
        decisionReason: row.decisionReason || '',
        canApprove: ['pending', 'rejected'].includes(row.approvalStatus),
        canReject: row.approvalStatus === 'pending',
      }));
    return { users, total, page: actualPage, pageSize, pages, summary };
  }
  reviewApproval(actor, id, body) {
    this.requireApprover(actor);
    if (!['approve', 'reject'].includes(body?.action) || !Number.isSafeInteger(body.revision))
      fail('Tindakan persetujuan atau revisi akun tidak valid.');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 300) fail('Isi alasan sepanjang 5–300 karakter.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.requireApprover(actor);
      const target = this.db
        .prepare(
          'SELECT u.role,a.status,a.revision FROM account_approvals a JOIN users u ON u.id=a.user_id WHERE a.user_id=?',
        )
        .get(id);
      if (!target || target.role !== 'user') fail('Pendaftaran tidak ditemukan.', 404, 'not_found');
      if (target.revision !== body.revision)
        fail('Status pendaftaran berubah. Muat ulang daftar.', 409, 'approval_conflict');
      if (
        !['pending', 'rejected'].includes(target.status) ||
        (body.action === 'reject' && target.status !== 'pending')
      )
        fail('Pendaftaran tidak lagi menunggu tindakan ini.', 409, 'approval_conflict');
      const next = body.action === 'approve' ? 'approved' : 'rejected';
      this.db
        .prepare(
          'UPDATE account_approvals SET status=?,revision=revision+1,decided_by=?,decided_at=? WHERE user_id=?',
        )
        .run(next, actor.id, this.now(), id);
      if (body.action === 'reject')
        this.revoke(id, this.db.prepare('SELECT email FROM users WHERE id=?').get(id).email);
      this.db
        .prepare('INSERT INTO account_management_audit VALUES(?,?,?,?,?,?)')
        .run(randomUUID(), actor.id, id, 'registration:' + body.action, reason, this.now());
      this.db.exec('COMMIT');
      return {
        ok: true,
        message:
          next === 'approved'
            ? 'Akun disetujui. Pelanggan kini dapat masuk; nomor WhatsApp atau email harus dikonfirmasi sebelum memesan.'
            : 'Pendaftaran ditolak. Akun tidak dapat masuk.',
        status: next,
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  change(actor, id, body, { passwordHash } = {}) {
    this.requireOwner(actor);
    const action = body?.action,
      reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (
      !['disable', 'reactivate', 'delete', 'customer-access', 'reset-password'].includes(action) ||
      !Number.isSafeInteger(body?.revision) ||
      reason.length < 5 ||
      reason.length > 300
    )
      fail('Pilih tindakan dan isi alasan sepanjang 5–300 karakter.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.requireOwner(actor);
      let staffAfter = null; // the Admin staff access after a customer-access change
      const target = this.get(id, actor);
      if (!target) fail('Akun tidak ditemukan. Muat ulang daftar akun.', 404, 'account_not_found');
      if (target.protectedReason) fail(target.protectedReason, 403, 'protected_account');
      if (target.revision !== body.revision)
        fail(
          'Status akun telah berubah. Muat ulang daftar sebelum melanjutkan.',
          409,
          'account_conflict',
        );
      if (action === 'reset-password') {
        if (!passwordHash) fail('Kata sandi sementara belum dibuat. Coba lagi.');
        if (!target.active)
          fail('Aktifkan atau setujui akun terlebih dahulu sebelum mengatur ulang kata sandi.');
        this.db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash, id);
        this.db.prepare('DELETE FROM phone_reset_challenges WHERE user_id=?').run(id);
        this.revoke(id, target.email);
        this.db
          .prepare(
            'INSERT INTO auth_account_state(user_id,credential_revision) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET credential_revision=credential_revision+1',
          )
          .run(id);
      } else if (action === 'customer-access') {
        const role = body.customerRole;
        if (typeof role !== 'string' || !Object.hasOwn(customerRoles, role))
          fail('Pilih Ketua, Wakil, Staf terpercaya, atau tanpa akses daftar pembeli.');
        // Admin staff access: '' (none), 'catalog' or 'receivables'. Older pages send a
        // catalogStaff checkbox instead, or nothing: then keep what the account has.
        const staff =
          body.staffAccess !== undefined
            ? body.staffAccess
            : body.catalogStaff === undefined
              ? target.staffAccess
              : body.catalogStaff === true
                ? 'catalog'
                : body.catalogStaff === false
                  ? ''
                  : null;
        if (staff !== '' && !STAFF_KINDS.includes(staff))
          fail('Pilih akses Admin: tidak ada, Staf katalog, atau Staf piutang.');
        if (role && (!target.active || !target.contactVerified))
          fail(
            'Akun harus aktif dan email atau nomor WhatsApp-nya dikonfirmasi sebelum diberi akses daftar pembeli.',
          );
        if (staff && staff !== target.staffAccess) {
          if (target.role !== 'user')
            fail(
              'Akses staf hanya untuk akun pembeli. Akun Admin sudah bisa membuka seluruh Admin.',
            );
          if (!target.active || !target.contactVerified)
            fail(
              'Akun harus aktif dan email atau nomor WhatsApp-nya dikonfirmasi sebelum dijadikan staf.',
            );
        }
        staffAfter = staff;
        if (role === target.customerRole && staff === target.staffAccess)
          fail('Izin akun belum berubah. Pilih izin baru atau tutup dialog.');
        if (staff)
          this.db
            .prepare(
              `INSERT INTO catalog_staff(user_id,granted_by,updated_at,kind) VALUES(?,?,?,?)
            ON CONFLICT(user_id) DO UPDATE SET granted_by=excluded.granted_by,
            updated_at=excluded.updated_at,kind=excluded.kind`,
            )
            .run(id, actor.id, this.now(), staff);
        else this.db.prepare('DELETE FROM catalog_staff WHERE user_id=?').run(id);
        if (role) {
          this.db
            .prepare(
              `INSERT INTO store_customer_viewers(user_id,role,granted_by,updated_at)
            VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,
            granted_by=excluded.granted_by,updated_at=excluded.updated_at`,
            )
            .run(id, role, actor.id, this.now());
        } else this.db.prepare('DELETE FROM store_customer_viewers WHERE user_id=?').run(id);
        this.db
          .prepare(
            `INSERT INTO account_access(user_id,revision) VALUES(?,?)
          ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision`,
          )
          .run(id, target.revision + 1);
      } else if (action === 'delete') {
        if (target.deleteBlockedReason)
          fail(target.deleteBlockedReason, 409, 'account_has_history');
        // Confirm by typing the account's email, or its phone number when it has no email.
        const typed = typeof body.confirmEmail === 'string' ? body.confirmEmail.trim() : '';
        if (
          target.email
            ? typed.toLowerCase() !== target.email.toLowerCase()
            : !target.phone || normalizeWhatsApp(typed) !== target.phone
        )
          fail(
            target.email
              ? 'Ketik alamat email akun yang akan dihapus untuk mengonfirmasi.'
              : 'Ketik nomor HP akun yang akan dihapus untuk mengonfirmasi.',
          );
        this.revoke(id, target.email);
        this.db.prepare('DELETE FROM auth_account_state WHERE user_id=?').run(id);
        this.db.prepare('DELETE FROM store_email_test_limits WHERE user_id=?').run(id);
        this.db
          .prepare(
            "UPDATE order_mail SET status='skipped',skip_reason='recipient_deleted',leased_until=0 WHERE recipient_id=? AND status NOT IN ('sent','skipped')",
          )
          .run(id);
        this.db.prepare('DELETE FROM users WHERE id=?').run(id);
      } else {
        if ((action === 'disable' && !target.active) || (action === 'reactivate' && target.active))
          fail(
            'Status akun telah berubah. Muat ulang daftar sebelum melanjutkan.',
            409,
            'account_conflict',
          );
        this.db
          .prepare(
            `INSERT INTO account_access(user_id,revision,disabled_at,disabled_by,reason) VALUES(?,?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,disabled_at=excluded.disabled_at,disabled_by=excluded.disabled_by,reason=excluded.reason`,
          )
          .run(id, target.revision + 1, action === 'disable' ? this.now() : null, actor.id, reason);
        this.revoke(id, target.email);
        this.db
          .prepare(
            'INSERT INTO auth_account_state(user_id,credential_revision) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET credential_revision=credential_revision+1',
          )
          .run(id);
      }
      this.db
        .prepare('INSERT INTO account_management_audit VALUES(?,?,?,?,?,?)')
        .run(
          randomUUID(),
          actor.id,
          id,
          action === 'customer-access'
            ? 'customer-access:' +
                (body.customerRole || 'none') +
                (staffAfter ? '+' + staffAfter : '-staff')
            : action,
          reason,
          this.now(),
        );
      this.db.exec('COMMIT');
      return {
        ok: true,
        message:
          action === 'reset-password'
            ? 'Kata sandi sementara dibuat dan semua sesi lama akun diakhiri. Berikan kata sandi ini langsung kepada pemilik akun; ia dapat menggantinya di Akun saya → Keamanan.'
            : action === 'customer-access'
              ? staffAfter === 'catalog'
                ? 'Izin disimpan. Akun ini sekarang bisa membuka Admin, hanya Daftar produk. Minta rekan memuat ulang halaman.'
                : staffAfter === 'receivables'
                  ? 'Izin disimpan. Akun ini sekarang bisa membuka Admin, hanya Piutang: melihat dan mencatat pembayaran. Minta rekan memuat ulang halaman.'
                  : body.customerRole
                    ? 'Akses melihat daftar pembeli diberikan. Rekan dapat memuat ulang halaman atau masuk kembali untuk melihat menunya.'
                    : 'Akses tim dicabut. Akun tetap dapat digunakan untuk berbelanja.'
              : action === 'delete'
                ? 'Akun berhasil dihapus.'
                : action === 'disable'
                  ? 'Akun dinonaktifkan dan sesi lamanya diakhiri.'
                  : 'Akun diaktifkan kembali. Pemilik akun dapat masuk dengan kata sandinya.',
        user: action === 'delete' ? null : this.get(id, actor),
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
      if (String(error.code).startsWith('ERR_SQLITE') && /foreign key/i.test(error.message))
        fail(
          'Akun masih terhubung dengan data toko. Gunakan Nonaktifkan.',
          409,
          'account_has_history',
        );
      throw error;
    }
  }
  customers(actor, params) {
    if (!customerAccess(this.db, actor).canViewCustomers)
      fail('Izin melihat daftar pembeli diperlukan. Hubungi pemilik toko.', 403, 'forbidden');
    const query = (params.get('q') || '').trim().toLowerCase();
    const status = params.get('status') || 'all';
    const verification = params.get('verification') || 'all';
    const page = Number(params.get('page') || 1);
    if (
      query.length > 200 ||
      !['all', 'active', 'disabled'].includes(status) ||
      !['all', 'verified', 'unverified'].includes(verification) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000
    )
      fail('Filter pembeli tidak valid.');
    const where = ["u.role='user'", 'o.user_id IS NULL', 'v.user_id IS NULL'];
    const args = [];
    if (query) {
      where.push("instr(lower(u.name||' '||COALESCE(u.email,'')),?)>0");
      args.push(query);
    }
    if (status !== 'all')
      where.push(status === 'active' ? 'a.disabled_at IS NULL' : 'a.disabled_at IS NOT NULL');
    if (verification !== 'all')
      where.push(
        verification === 'verified' ? 's.verified_at IS NOT NULL' : 's.verified_at IS NULL',
      );
    const filter = ' WHERE ' + where.join(' AND ');
    const total = this.db.prepare(`SELECT COUNT(*) AS n ${joins}${filter}`).get(...args).n;
    const pageSize = 25;
    const users = this.db
      .prepare(
        `SELECT u.id,u.name,COALESCE(u.email,'') AS email,u.created_at AS createdAt,
      a.disabled_at AS disabledAt,s.verified_at AS verifiedAt ${joins}${filter}
      ORDER BY u.created_at DESC,u.id LIMIT ? OFFSET ?`,
      )
      .all(...args, pageSize, (page - 1) * pageSize)
      .map((row) => ({
        id: row.id,
        name: row.name,
        email: row.email || '',
        createdAt: row.createdAt,
        active: row.disabledAt == null && accountIsApproved(this.db, row.id),
        emailVerified: row.verifiedAt != null,
      }));
    return { users, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
  }
  revoke(id, email) {
    this.db.prepare('DELETE FROM phone_otp_challenges WHERE user_id=?').run(id);
    this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
    this.db.prepare('DELETE FROM auth_tokens WHERE user_id=? OR email=?').run(id, email);
  }
}
