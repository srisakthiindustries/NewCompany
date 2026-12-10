import { authenticateUser } from '../session.js';

export function authenticateAdmin(req, res, next) {
  return authenticateUser(req, res, () =>
    ['admin', 'superadmin'].includes(req.user.role)
      ? next()
      : res.sendStatus(403)
  );
}
