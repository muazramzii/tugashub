// Multipart form parsing (file uploads). Files are kept in memory, capped at
// MAX_FILE_BYTES, and validated by the route before anything is written to disk.
const multer = require('multer');

const MAX_FILE_BYTES = 5 * 1024 * 1024;

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 20, fieldSize: 10 * 1024 },
}).single('file');

/**
 * Parse multipart bodies, but only for logged-in users, so strangers cannot make
 * the server buffer uploads. Runs before the CSRF check, which reads req.body._csrf.
 * A parse problem is left on req.uploadError for the route to report.
 */
function multipart(req, res, next) {
  if (!req.user || !req.is('multipart/form-data')) return next();
  parser(req, res, (err) => {
    if (err) req.uploadError = err;
    next();
  });
}

/** A friendly message for a failed upload, or null when there was none. */
function uploadProblem(req) {
  const err = req.uploadError;
  if (!err) return null;
  if (err.code === 'LIMIT_FILE_SIZE') return `That file is too large. The limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.`;
  if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') return 'Upload one file at a time.';
  return 'The upload could not be read. Try again.';
}

module.exports = { multipart, uploadProblem, MAX_FILE_BYTES };
