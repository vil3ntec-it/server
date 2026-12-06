// ---------------------------------------------------------------------------
//  عملیات — مانیتورینگ، هشدارها، دفترِ رخدادها، گاوصندوق، جابه‌جایی، به‌روزرسانی
// ---------------------------------------------------------------------------
import { Router } from 'express';
import { db } from '../../db.js';
import { listAlerts, ackAlert, resolveAlert } from '../../control/alerts.js';
import { listAudit } from '../../control/audit.js';
import { auditFromReq } from '../../control/audit.js';
import { monitorSummary, monitorHistory, checkMonitor, syncMonitors, tick } from '../../control/monitor.js';
import { listSecrets, putSecret, deleteSecret, vaultHealth, SECRET_KINDS } from '../../control/vault.js';
import { planMigration, migrateProject, listMigrations } from '../../control/migrate.js';
import * as updater from '../../update/github.js';
import { setSetting, getSetting } from '../../db.js';
import { guard, fail, withProject, actorOf, num, str, bool, rateLimit } from './_shared.js';
import { requireRole } from '../../control/roles.js';
import { denyUnlessShellAllowed } from '../../lib/shell-owner.js';

const router = Router();

/* ---------------------------- مانیتورینگ ------------------------------- */

router.get(
  '/monitoring',
  guard(async (req, res) => res.json(monitorSummary()))
);

router.post(
  '/monitoring/sync',
  guard(async (req, res) => {
    const result = syncMonitors();
    auditFromReq(req, 'monitor.sync', { entity: 'monitor', detail: result });
    res.json(result);
  })
);

router.post(
  '/monitoring/run',
  rateLimit({ windowMs: 60000, max: 6 }),
  guard(async (req, res) => res.json(await tick()))
);

router.get(
  '/monitoring/:id/history',
  guard(async (req, res) => res.json({ history: monitorHistory(req.params.id, num(req.query.limit, 60)) }))
);

router.post(
  '/monitoring/:id/check',
  rateLimit({ windowMs: 60000, max: 40 }),
  guard(async (req, res) => {
    const result = await checkMonitor(req.params.id);
    if (!result) return fail(res, 404, 'not_found');
    res.json({ result });
  })
);

router.patch(
  '/monitoring/:id',
  guard(async (req, res) => {
    const row = db.prepare('SELECT * FROM cc_monitors WHERE id = ?').get(num(req.params.id));
    if (!row) return fail(res, 404, 'not_found');
    const data = {};
    if (req.body?.enabled !== undefined) data.enabled = bool(req.body.enabled) ? 1 : 0;
    if (req.body?.interval_sec !== undefined) data.interval_sec = Math.max(30, Math.min(86400, num(req.body.interval_sec, 300)));
    if (Object.keys(data).length) {
      data.updated_at = Date.now();
      const cols = Object.keys(data);
      db.prepare(`UPDATE cc_monitors SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => data[c]), row.id);
    }
    res.json({ monitor: db.prepare('SELECT * FROM cc_monitors WHERE id = ?').get(row.id) });
  })
);

/* ------------------------------ هشدارها -------------------------------- */

router.get(
  '/alerts',
  guard(async (req, res) => {
    res.json({
      alerts: listAlerts({
        status: req.query.status || 'open',
        limit: num(req.query.limit, 200),
        projectId: req.query.project_id ? num(req.query.project_id) : null,
      }),
      counts: Object.fromEntries(
        db.prepare('SELECT status, COUNT(*) AS n FROM cc_alerts GROUP BY status').all().map((r) => [r.status, r.n])
      ),
    });
  })
);

router.post(
  '/alerts/:id/ack',
  requireRole('operator'),
  guard(async (req, res) => {
    if (!ackAlert(req.params.id)) return fail(res, 404, 'not_found');
    auditFromReq(req, 'alert.ack', { entity: 'alert', entityId: req.params.id });
    res.json({ ok: true });
  })
);

router.post(
  '/alerts/:id/resolve',
  requireRole('operator'),
  guard(async (req, res) => {
    if (!resolveAlert(req.params.id)) return fail(res, 404, 'not_found');
    auditFromReq(req, 'alert.resolve', { entity: 'alert', entityId: req.params.id });
    res.json({ ok: true });
  })
);

/* --------------------------- دفترِ رخدادها ----------------------------- */

router.get(
  '/audit',
  guard(async (req, res) => {
    res.json(
      listAudit({
        limit: num(req.query.limit, 200),
        offset: num(req.query.offset, 0),
        projectId: req.query.project_id ? num(req.query.project_id) : null,
        action: req.query.action || null,
        q: req.query.q ? String(req.query.q).slice(0, 80) : null,
      })
    );
  })
);

/* ----------------------------- گاوصندوق -------------------------------- */

router.get(
  '/vault',
  requireRole('admin'),
  guard(async (req, res) => {
    res.json({
      secrets: listSecrets({
        scope: req.query.scope || null,
        projectId: req.query.project_id ? num(req.query.project_id) : null,
        serverId: req.query.server_id ? num(req.query.server_id) : null,
      }),
      kinds: SECRET_KINDS,
      health: vaultHealth(),
    });
  })
);

router.post(
  '/vault',
  requireRole('admin'),
  rateLimit({ windowMs: 60000, max: 20 }),
  guard(async (req, res) => {
    // ⚠️ مقدار فقط از این‌جا می‌رود داخل و دیگر هرگز بیرون نمی‌آید
    const secret = putSecret({
      name: str(req.body?.name, 120),
      kind: req.body?.kind || 'other',
      scope: req.body?.scope || 'global',
      projectId: num(req.body?.project_id),
      serverId: num(req.body?.server_id),
      value: req.body?.value,
      note: str(req.body?.note, 300),
      actor: actorOf(req),
    });
    res.status(201).json({ secret });
  })
);

router.delete(
  '/vault/:id',
  requireRole('admin'),
  guard(async (req, res) => {
    if (!deleteSecret(req.params.id, actorOf(req))) return fail(res, 404, 'not_found');
    res.json({ ok: true });
  })
);

/* ---------------------------- جابه‌جایی -------------------------------- */

router.get(
  '/projects/:id/migrations',
  withProject,
  guard(async (req, res) => res.json({ migrations: listMigrations(req.project.id) }))
);

router.post(
  '/projects/:id/migrate/plan',
  withProject,
  guard(async (req, res) => res.json(planMigration(req.project, num(req.body?.to_server_id))))
);

router.post(
  '/projects/:id/migrate',
  requireRole('admin'),
  withProject,
  rateLimit({ windowMs: 300000, max: 3 }),
  guard(async (req, res) => {
    const ssh = req.body?.ssh
      ? {
          host: str(req.body.ssh.host, 200),
          user: str(req.body.ssh.user, 60),
          port: num(req.body.ssh.port),
          targetDir: str(req.body.ssh.targetDir, 300),
        }
      : null;
    const result = await migrateProject(req.project, {
      toServerId: num(req.body?.to_server_id),
      actor: actorOf(req),
      ssh,
      confirm: bool(req.body?.confirm),
      updateEndpoints: bool(req.body?.updateEndpoints, true),
    });
    res.json(result);
  })
);

/* -------------------------- به‌روزرسانی از GitHub ---------------------- */

router.get(
  '/update',
  guard(async (req, res) => {
    res.json({ status: updater.updateStatus(), pending: getSetting('cc_update_pending', null), progress: updater.installProgress() });
  })
);

router.post(
  '/update/check',
  rateLimit({ windowMs: 60000, max: 10 }),
  guard(async (req, res) => {
    const info = await updater.checkForUpdate({ force: bool(req.body?.force) });
    if (!info.error) setSetting('cc_update_pending', info.available ? { latest: info.latest, at: Date.now() } : null);
    res.json(info);
  })
);

/*
 *  ⛔ S19 (۱.۵۰.۸۳): تنظیمِ به‌روزرسانی (شاخه/توکن) و خودِ نصب/برگشت یعنی انتخاب و اجرای کدی که روی همین
 *  کامپیوتر می‌دود — دقیقاً هم‌ردهٔ ترمینال و «فرمانِ اجرا». پس فقط مالک (یا کلیدِ محلی)؛ از ۱.۵۰.۸۶ **همیشه**
 *  (تصمیمِ ۲-۲۶ پرسشِ ۲)، نه فقط با کلیدِ `HLP_SHELL_OWNER_ONLY`.
 *  ⛔ (۱.۵۰.۸۶، ۲-۲۶ پرسشِ ۳) منبع (`repo`) دیگر از پنل عوض نمی‌شود: فقط مخزنِ رسمی، یا ‎HLP_UPDATE_REPO‎ در ‎.env‎
 *  ِ همین ماشین (`update/github.js` ‎repoSlug‎). همان مقدارِ امروز ⇒ بی اثر؛ هر مقدارِ دیگر ⇒ ‎400 repo_locked‎
 *  و هیچ چیزِ دیگری از همان درخواست نمی‌نشیند. مالک هرگز بیرون نمی‌ماند.
 */
router.post(
  '/update/settings',
  requireRole('admin'),
  guard(async (req, res) => {
    if (!denyUnlessShellAllowed(req, res, 'update')) return;
    if (req.body?.repo !== undefined && req.body.repo !== null && req.body.repo !== '') {
      const repo = str(req.body.repo, 120);
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return fail(res, 400, 'invalid_repo');
      if (repo !== updater.repoSlug()) {
        auditFromReq(req, 'update.settings', { entity: 'panel', result: 'denied', detail: { repo, reason: 'repo_locked' } });
        return fail(res, 400, 'repo_locked', 'منبعِ به‌روزرسانی فقط مخزنِ رسمی است؛ برای مخزنِ دیگر یک خطِ HLP_UPDATE_REPO در ‎.env‎ ِ همین کامپیوتر بگذارید');
      }
    }
    if (req.body?.channel !== undefined) setSetting('cc_update_channel', req.body.channel === 'branch' ? 'branch' : 'release');
    if (req.body?.branch !== undefined) setSetting('cc_update_branch', str(req.body.branch, 80) || 'main');
    if (req.body?.autoCheck !== undefined) setSetting('cc_update_autocheck', bool(req.body.autoCheck, true));
    if (req.body?.autoInstall !== undefined) setSetting('cc_update_autoinstall', bool(req.body.autoInstall, true));
    if (req.body?.token) {
      putSecret({
        name: updater.GITHUB_TOKEN_SECRET,
        kind: 'deploy',
        scope: 'global',
        value: String(req.body.token),
        note: 'توکنِ GitHub برای به‌روزرسانی',
        actor: actorOf(req),
      });
    }
    auditFromReq(req, 'update.settings', { entity: 'panel', detail: { repo: req.body?.repo, channel: req.body?.channel, branch: req.body?.branch } });
    res.json({ status: updater.updateStatus() });
  })
);

/**
 * نصبِ نسخهٔ تازه. مراحل به ترتیب انجام می‌شوند و اگر هرکدام بخورد زمین،
 * نصبِ فعلی دست‌نخورده می‌ماند.
 */
router.post(
  '/update/install',
  requireRole('admin'),
  rateLimit({ windowMs: 600000, max: 6 }),
  guard(async (req, res) => {
    if (!denyUnlessShellAllowed(req, res, 'update')) return;
    if (!bool(req.body?.confirm)) return fail(res, 400, 'confirmation_required');
    //  ⛔ نصبِ دوم هم‌زمان با اولی راه نمی‌افتد — برگشتن به صفحه و کلیکِ دوباره
    //  همان کارِ در جریان را نشان می‌دهد، نه این‌که از سر شروع کند.
    if (updater.installBusy()) return res.status(409).json({ error: 'install_running', detail: 'نصب در جریان است', progress: updater.installProgress() });
    try {
      const out = await updater.installLatest({
        actor: actorOf(req),
        force: bool(req.body?.force),
        restart: bool(req.body?.restart, true),
      });
      if (out.reason === 'feature_disabled') return res.status(403).json(out);
      if (out.reason === 'install_running') return res.status(409).json({ error: 'install_running', detail: 'نصب در جریان است', progress: out.progress });
      if (out.reason === 'github_unreachable') return fail(res, 502, 'github_unreachable', out.info?.error);
      res.json(out);
    } catch (e) {
      // در برنامهٔ ویندوز، اگر نسخهٔ تازه کتابخانهٔ تازه بخواهد هیچ فایلی
      // جابه‌جا نشده — همین را صریح می‌گوییم تا کاربر دنبالِ فایلِ نصبی برود.
      // بسته‌ای که بخش‌های نصبِ فعلی را ندارد، نصب نمی‌شود. هیچ فایلی هم
      // جابه‌جا نشده.
      if (e.incomplete) {
        return res.status(409).json({ error: 'package_incomplete', problems: e.problems || [], steps: e.steps || [] });
      }
      if (e.needsInstaller) {
        return res.status(409).json({ error: 'needs_installer', detail: e.message, steps: e.steps || [] });
      }
      return res.status(500).json({ error: 'update_failed', detail: e.message, steps: e.steps || [] });
    }
  })
);

router.post(
  '/update/rollback',
  requireRole('admin'),
  rateLimit({ windowMs: 600000, max: 3 }),
  guard(async (req, res) => {
    if (!denyUnlessShellAllowed(req, res, 'update')) return;
    if (!bool(req.body?.confirm)) return fail(res, 400, 'confirmation_required');
    const out = await updater.rollback({ actor: actorOf(req) });
    res.status(out.reason === 'feature_disabled' ? 403 : 200).json(out);
  })
);

export default router;
