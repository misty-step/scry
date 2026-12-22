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
    .catch(() => ({ error: { status: 0, code: "" } }));
  if (!error) return;
  // Browsers report a missing passkey and a closed prompt the same way, so say
  // only what is true of both (WebAuthn's codes start ERROR_). The server answers 4xx for one it can't accept.
  throw Error(
    "code" in error && /^(AUTH_CANCELLED$|ERROR_)/.test(error.code ?? "")
      ? "No passkey used. Use an email link."
      : error.status >= 400 && error.status < 500 && error.status !== 429
        ? "That passkey didn’t work. Use an email link."
        : "Couldn’t check your passkey just now. Try again, or use an email link.",
  );
}
