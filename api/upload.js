// POST /api/upload — forwards the Blob browser-upload handshake.
//
// @vercel/blob's `upload()` calls apiBaseUrl/api/upload with the handshake
// body (JSON). The token lives on upload-token.js because that module imports
// the Blob server SDK. Keeping the SDK here as well is harmless (bundlers tree
// shake unused imports) but the explicit hop below keeps the client flow
// documented in one place.
import uploadTokenHandler from './upload-token.js';

export default async function handler(req, res) {
  return uploadTokenHandler(req, res);
}
