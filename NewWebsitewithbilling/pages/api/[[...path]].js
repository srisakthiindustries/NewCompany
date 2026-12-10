import app from '../../server/index.js';
import { ensurePlatform } from '../../server/ready.js';

export const config = {
  api: { bodyParser: false, externalResolver: true, responseLimit: false }
};

export default async function handler(req, res) {
  try {
    await ensurePlatform();
  } catch {
    return res.status(503).json({ message: 'Database unavailable' });
  }

  // Let Express parse the original request and use its response methods.
  delete req.query;
  delete res.status;
  delete res.send;
  delete res.json;
  delete res.redirect;
  app(req, res);
}
