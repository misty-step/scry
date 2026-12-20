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
  const { error } = await auth.signIn.passkey();
  if (error) throw Error(error.message || "Could not use that passkey.");
}
