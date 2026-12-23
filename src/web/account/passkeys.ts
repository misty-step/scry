/** Passkeys, with the browser's own calls. */
import { auth } from './auth';
import { deviceName } from './device';

type Bytes = ArrayBuffer | Uint8Array;
const read = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const say = (b: Bytes) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
interface Named { id: string; type: 'public-key'; transports?: AuthenticatorTransport[] }
const known = (list?: Named[]) => list?.map((c) => ({ ...c, id: read(c.id) }));

export const canPasskey = typeof PublicKeyCredential === 'function' && isSecureContext;
/** This device has a face, a fingerprint or a screen lock to make one with. */
export const canMake = async () => canPasskey && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false));
/** The email field can offer them by itself. */
export const canFill = async () => canPasskey && !!(await PublicKeyCredential.isConditionalMediationAvailable?.().catch(() => false));

/** One was made or used here before, so offer it first. Remembered through signing out: it says nothing about whose it is. */
export const usedHere = () => localStorage.getItem('scry.passkey') === 'yes';
const remember = () => localStorage.setItem('scry.passkey', 'yes');
/** Someone changed their mind, or the browser put the question away. Nothing to say about it. */
export const waved = (e: unknown) => e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError');

export async function addPasskey(): Promise<void> {
  const o = await auth<{ challenge: string; user: { id: string; name: string; displayName: string }; excludeCredentials?: Named[] } & Omit<PublicKeyCredentialCreationOptions, 'challenge' | 'user' | 'excludeCredentials'>>('passkey/generate-register-options');
  const made = (await navigator.credentials.create({ publicKey: { ...o, challenge: read(o.challenge), user: { ...o.user, id: read(o.user.id) }, excludeCredentials: known(o.excludeCredentials) } })) as PublicKeyCredential, r = made.response as AuthenticatorAttestationResponse;
  await auth('passkey/verify-registration', { name: deviceName(), response: { ...basics(made), response: { clientDataJSON: say(r.clientDataJSON), attestationObject: say(r.attestationObject), transports: r.getTransports?.() ?? [] } } });
  remember();
}
/** Sign in with one. `quiet` waits inside the email field's own suggestions until it is picked. */
export async function usePasskey({ quiet = false, signal }: { quiet?: boolean; signal?: AbortSignal } = {}): Promise<void> {
  const o = await auth<{ challenge: string; allowCredentials?: Named[] } & Omit<PublicKeyCredentialRequestOptions, 'challenge' | 'allowCredentials'>>('passkey/generate-authenticate-options');
  signal?.throwIfAborted();
  const got = (await navigator.credentials.get({ signal, ...(quiet ? { mediation: 'conditional' } : {}), publicKey: { ...o, challenge: read(o.challenge), allowCredentials: known(o.allowCredentials) } })) as PublicKeyCredential, r = got.response as AuthenticatorAssertionResponse;
  await auth('passkey/verify-authentication', { response: { ...basics(got), response: { clientDataJSON: say(r.clientDataJSON), authenticatorData: say(r.authenticatorData), signature: say(r.signature), userHandle: r.userHandle ? say(r.userHandle) : undefined } } });
  remember();
}
const basics = (c: PublicKeyCredential) => ({ id: c.id, rawId: say(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(), authenticatorAttachment: c.authenticatorAttachment ?? undefined });

export interface Passkey { id: string; name: string | null; createdAt: string; backedUp: boolean }
export const passkeys = () => auth<Passkey[]>('passkey/list-user-passkeys');
export const renamePasskey = (id: string, name: string) => auth('passkey/update-passkey', { id, name });
export const removePasskey = (id: string) => auth('passkey/delete-passkey', { id });
