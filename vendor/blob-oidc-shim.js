// Browser stand-in for @vercel/oidc (browser uploads never use OIDC tokens;
// api/upload-token.js mints the client token on the server instead).
export async function getVercelOidcToken() {
  throw new Error('OIDC tokens are not available in the browser.');
}
export default { getVercelOidcToken };
