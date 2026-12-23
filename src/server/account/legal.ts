/**
 * What people are promised. Every sentence has to be true of the code: change it in the same commit as the code it is about, and tell
 * people by email before anything they would mind. Where the less obvious ones come from:
 *   - who gets what: `models/routes.ts` names the models, `privacy` there what their makers may do with it, `openrouter.ts` the search and the reading of PDFs
 *   - what is counted and reported: "What Scry counts" in SPEC.md
 *   - the question on the home page: `sample.ts`
 *   - what leaving deletes: `leave.ts`. What someone deletes inside their library is only hidden, so it can be brought back
 */
import { PLAN, price } from '../../shared/account.ts';

const contact = '<a href="mailto:hello@mistystep.io">hello@mistystep.io</a>', updated = '<p class="quiet">Last updated 23 December 2026</p>';
const list = (...items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`, part = (title: string, ...body: string[]) => `<h2>${title}</h2>${body.map((b) => (b.startsWith('<') ? b : `<p>${b}</p>`)).join('')}`;

export const privacy = `<h1>Privacy</h1>${updated}<p>Scry is made by Misty Step. This page says what we keep, who else sees it, and how to have it deleted. Questions go to ${contact}.</p>`
  + part('What we keep', list(
    'Your email address, so you can sign in and we can reach you about your account.',
    'The public half of any passkey you save. Your face, fingerprint and screen lock never leave your device.',
    'Your library: what you asked for, the notes, pages, files and photos you added, and what Scry made from them.',
    'Your answers and drawings, how each was marked, and when.',
    'Your settings, and your plan: its status, renewal date, allowance and receipts.',
    'Feedback you send, with the picture of your screen unless you leave it out.',
  ), 'Scry runs on Cloudflare, which stores this for us. Until you sign out, your device keeps a copy of what it needs to open and study without a connection.')
  + part('Signing in', 'We email you a code, through Cloudflare, or you use a passkey. A cookie keeps you signed in for ninety days after you last opened Scry.')
  + part('AI models', 'Other companies run the models Scry uses. Each request goes through OpenRouter to one of them, without your name or email address.', list(
    'To judge an answer, we send the question, the expected answer and yours. A drawing is sent as a picture. Answers that can be checked without a model are not sent.',
    'To make something, we send what you asked for and the notes, pages, files, photos or videos you gave.',
    'When you ask for help or talk to Scry, we send what you say, the idea it is about, and the parts of your library that bear on it.',
    'To read aloud, we send the words. When you speak, we send the recording to be written down, and do not keep it.',
    'To find sources, we send search terms to Parallel, a search company. To read a PDF, we send it to Cloudflare or Mistral.',
  ), 'The models are made by Anthropic, Google, Inworld, Microsoft and Typesafe. We require that what we send to a model is not collected and not used for training. All but Anthropic’s larger models must also forget it once they have answered.')
  + part('The question on our home page', 'You can answer it without an account. Your answer goes through OpenRouter to a model that judges it, and we do not store it. To limit how many answers one visitor can send in a day, we keep a count under a scrambled code made from your IP address, and delete it when the next day’s counts begin.')
  + part('Readwise', 'If you connect Readwise, Scry stores your access token encrypted and sends it only to Readwise. Your highlights, notes and their sources come into your library. Disconnecting deletes the token and keeps what came in.')
  + part('Agents', 'An agent or terminal you connect can read your library and, if you allow it, change it. What it does with what it reads is up to whoever makes it. You can disconnect it in Settings at any time.')
  + part('The daily question', 'If you turn it on, the question reaches your device through the notification service of its maker (Apple, Google or Mozilla), encrypted so that they cannot read it. We keep the device’s address with them until you sign out on it.')
  + part('Payments', 'Stripe handles subscriptions and payments. Your card details go straight to Stripe and never reach Scry. We keep only Stripe’s customer and subscription references, your plan status and your receipts.')
  + part('Other sites', 'When you add a link, our server reads that page, so the site sees us and not you. A video loads from YouTube only when you press play, and YouTube then treats you as it does anywhere else.')
  + part('No advertising or tracking', 'Scry has no ads, no advertising trackers, no analytics cookies and no third-party scripts. We don’t sell or rent your information, and we don’t use it to advertise to you.')
  + part('Usage counts and error reports', 'To see whether Scry is working and being used, Scry’s own server tells PostHog when a page opens and when you create an account, make a topic, start studying, finish a lesson, answer a question, overrule Scry, sync Readwise, turn on the daily question, start a checkout or subscribe. Each count carries the page, the time, plain facts such as how long it took or whether the answer was right, and a scrambled code instead of who you are. The code for a visitor who isn’t signed in changes every day. Your email, IP address, answers and library are never included, and PostHog keeps no profile or location for you.', 'If your browser sends Do Not Track or Global Privacy Control, you are not counted.', 'If something breaks, the server sends Sentry a short error report naming only the page, the kind of error and where in Scry’s code it happened, never the error’s text.')
  + part('Taking it with you, and deleting it', 'Settings has both. Export gives you everything at any time, with or without a plan. Delete account removes your library, answers, files, devices and plan at once, and the last recovery copies are gone within 30 days. Stripe keeps payment records it is legally required to keep.',
    `What you delete inside your library can be brought back, and stays with us until you delete your account. If you cannot sign in, email ${contact} from your account’s address and we will delete it within 30 days.`)
  + part('Changes', 'If this policy changes, we will update this page and its date. For a significant change we will tell you by email first.');

export const terms = `<h1>Terms</h1>${updated}<p>These terms are an agreement between you and Misty Step, which makes Scry. By using Scry you agree to them. Questions go to ${contact}.</p>`
  + part('Your account', 'You sign in with an emailed code or a passkey. Keep your codes, passkeys and agent tokens private; you are responsible for what happens with them. Tell us straight away if you think someone else has access.')
  + part('Your material', 'What you put into Scry stays yours. You give us permission to store and process it only to run Scry for you. Add only material you have the right to use.')
  + part('AI', 'What Scry writes, says, draws and marks can be wrong. Check important facts before you rely on them.')
  + part('Plans and payment', `New accounts start with a free 7-day trial with no card needed. The monthly plan costs ${price} a month, billed by Stripe, and includes a monthly allowance for making, marking and talking. It renews each month until you cancel. Cancel any time in Settings; you keep access until the end of the period you paid for. If a payment fails, everything keeps working for ${PLAN.graceDays} days. Without a plan you can still sign in, export everything and subscribe again. We don’t give refunds for partial months unless the law requires it. If we change the price, we will tell you at least 30 days before it applies to you.`)
  + part('Fair use', 'Don’t try to reach other people’s libraries, overload or disrupt the service, or use Scry to break the law. We may suspend an account that does.')
  + part('Ending', 'You can stop using Scry at any time and delete your account in Settings. If we ever shut Scry down, we will give you at least 30 days to download your library.')
  + part('Our responsibility', 'We work hard to keep Scry available and your data safe, but we provide it as it is, without guarantees. To the extent the law allows, our total liability to you is limited to what you paid us in the previous 12 months.')
  + part('Governing law', 'These terms are governed by the laws of the State of Tennessee, USA. If we change them, we will update this page and its date, and tell you by email about significant changes.');
