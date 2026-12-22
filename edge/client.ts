import { createAuthClient } from "better-auth/client";
import { passkeyClient } from "@better-auth/passkey/client";
const auth = createAuthClient({
  baseURL: location.origin,
  plugins: [passkeyClient()],
});
export async function register() {
  const { error } = await auth.passkey.addPasskey();
  if (error) throw Error(error.message || "Could not save your passkey.");
}
export async function signin() {
  const { error } = await auth.signIn
    .passkey()
    .catch(() => ({ error: { status: 0 } }));
  if (!error) return;
  // Browsers report a missing passkey and a closed prompt the same way, and
  // the server answers 4xx for one it no longer knows.
  throw Error(
    error.status >= 400 && error.status < 500 && error.status !== 429
      ? "No passkey found. Use an email link."
      : "Couldn’t check your passkey just now. Try again, or use an email link.",
  );
}
