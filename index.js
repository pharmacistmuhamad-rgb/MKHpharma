import app from '../server.js';

export default function handler(req, res) {
  const urlObj = new URL(req.url, 'http://localhost');
  const rewrittenPath = urlObj.searchParams.get('__path');
  if (rewrittenPath !== null) {
    urlObj.searchParams.delete('__path');
    const qs = urlObj.searchParams.toString();
    req.url = `/api/${rewrittenPath}${qs ? `?${qs}` : ''}`;
  }
  return app(req, res);
}
