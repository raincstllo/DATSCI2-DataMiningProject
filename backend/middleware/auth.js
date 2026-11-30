const jwt = require('jsonwebtoken');
const config = require('../config');

// runs before every protected route. the frontend sends the login token in the
// "Authorization: Bearer <token>" header, and we check that it's signed with our secret
// and not expired yet. if it's missing or invalid, the request is blocked with 401
function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    req.owner = { username: claims.sub };
    next();
  } catch {
    res.status(401).json({ error: 'Session expired or invalid, please log in again' });
  }
}

module.exports = { requireAuth };
