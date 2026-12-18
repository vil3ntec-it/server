import { audit, cloudRaw, rateLimit, requireRole, roleOf } from '../host.js';
import { requireModule } from '../console/modules.js';

const local = '/console/subscriber-goal';
const remote = '/api/admin/sales/subscriber-goal';

export function mountSubscriberGoal(router, { guard, badInput, actorOf }) {
  const access = requireModule('subs');
  router.get(local, access, guard(async (req, res) => {
    const result = await cloudRaw('GET', remote);
    res.json({ goal: result.goal, canEdit: roleOf(req) === 'admin' && result.canEdit === true });
  }));

  const limit = rateLimit({ name: 'subscriber-goal-write', max: 30, windowMs: 60000, key: req => String(req.user.id) });
  router.put(local, access, requireRole('admin'), limit, guard(async (req, res) => {
    const { enabled, target, description, metric = 'buyers', current, title, unit } = req.body || {};
    const validText = (s, max) => typeof s === 'string' && s.trim() && s.length <= max;
    if (typeof enabled !== 'boolean' || !Number.isSafeInteger(target) || target < 1 || target > 10000000 ||
        typeof description !== 'string' || description.length > 500 ||
        !['buyers', 'payments', 'shops', 'active', 'custom'].includes(metric) ||
        (metric === 'custom' && (!Number.isSafeInteger(current) || current < 0 || current > 10000000 ||
          !validText(title, 60) || !validText(unit, 20)))) {
      throw badInput('bad_subscriber_goal', 'هدف یا توضیحات معتبر نیست.');
    }
    const body = { enabled, target, description: description.trim() };
    if (req.body.metric !== undefined) body.metric = metric;
    if (metric === 'custom') Object.assign(body, { current, title: title.trim(), unit: unit.trim() });
    const result = await cloudRaw('PUT', remote, { body });
    audit({ actor: actorOf(req), action: 'shop.subscriber_goal.update', entity: 'shop', detail: { enabled, target, metric } });
    res.json(result);
  }));
}
