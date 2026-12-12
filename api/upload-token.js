// POST /api/upload-token — Vercel Blob browser-direct upload handshake.
// The browser POSTs to api/upload (same origin), which forwards the Blob
// handshake here. Returning the client token lets a phone upload a 50 MB video
// straight to Blob storage, bypassing the 4.5 MB serverless request limit.
import { handleUpload } from '@vercel/blob/client';
import { blobConfigured, dbConfigured, fail, methodNotAllowed, readBody, json } from '../lib/backend.js';

const ALLOWED = ['image/', 'video/'];

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res);
  if (!blobConfigured()) {
    return fail(res, 503, 'Blob storage is not configured. In Vercel, connect a Blob store to this project (START-HERE.md → Connect file storage).');
  }
  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    return fail(res, 400, error.message);
  }
  try {
    const result = await handleUpload({
      request: req,
      body,
      onBeforeGenerateToken: async (pathname) => {
        if (!/^(proof|mission|host-broadcast)\//.test(pathname)) {
          throw new Error('Uploads must go into a proof/, mission/ or host-broadcast/ folder.');
        }
        return {
          allowedContentTypes: ALLOWED,
          maximumSizeInBytes: 50 * 1024 * 1024,
          addRandomSuffix: true,
        };
      },
      onUploadCompleted: async () => {
        // Proof URLs are saved through /api/game, not here. Nothing to do.
      },
    });
    return json(res, 200, result);
  } catch (error) {
    return fail(res, 400, error.message || 'Upload rejected');
  }
}
