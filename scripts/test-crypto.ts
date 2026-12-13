/**
 * Self-test for token encryption + OAuth state signing.
 * Run: TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32) AUTH_SECRET=test \
 *        NODE_OPTIONS=--conditions=react-server npx tsx scripts/test-crypto.ts
 */
import { decryptToken, encryptToken } from "../src/lib/crypto";
import { createOAuthState, verifyOAuthState } from "../src/lib/oauth-state";

const sample = "EAAB-example-page-token-1234567890";
const encrypted = encryptToken(sample);
if (encrypted.includes(sample)) throw new Error("ciphertext leaks plaintext");
if (decryptToken(encrypted) !== sample) throw new Error("round-trip failed");
if (encryptToken(sample) === encrypted) throw new Error("IV reuse: ciphertexts identical");

let tamperDetected = false;
try {
  const parts = encrypted.split(".");
  parts[3] = Buffer.from("tampered").toString("base64");
  decryptToken(parts.join("."));
} catch {
  tamperDetected = true;
}
if (!tamperDetected) throw new Error("tampering not detected");

const state = createOAuthState({
  userId: "user_1",
  workspaceId: "ws_1",
  clientId: "client_1",
});
const payload = verifyOAuthState(state);
if (!payload || payload.workspaceId !== "ws_1") throw new Error("state verify failed");
if (verifyOAuthState(state + "x") !== null) throw new Error("forged state accepted");

console.log("crypto + oauth-state self-test: OK");
