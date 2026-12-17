// Outgoing email. Uses Resend's HTTP API when RESEND_API_KEY is set; otherwise
// sending is a no-op, so the app runs fine without any email setup.
//   RESEND_API_KEY  API key from resend.com
//   MAIL_FROM       e.g. "TugasHub <notify@yourdomain.com>" (a domain verified in Resend)
const RESERVED_TLDS = /\.(test|invalid|example|localhost)$/i;

async function resendTransport({ to, subject, text, html }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.MAIL_FROM || 'TugasHub <onboarding@resend.dev>', to: [to], subject, text, html }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`mail provider answered ${res.status}`);
}

let transport = resendTransport;

/** Swap the transport (tests use this to capture mail). Pass null to restore the default. */
function setTransport(fn) {
  transport = fn || resendTransport;
}

/** True when email can really go out. Features that depend on email stay hidden otherwise. */
const configured = () => transport !== resendTransport || Boolean(process.env.RESEND_API_KEY);

/** Mailboxes on reserved domains (like the demo accounts) can never receive mail. */
const deliverable = (address) => typeof address === 'string' && address.includes('@') && !RESERVED_TLDS.test(address);

/** Send one email. Never throws: a mail problem must not break the action that caused it. */
async function send(message) {
  if (!deliverable(message.to)) return false;
  try {
    await transport(message);
    return true;
  } catch (err) {
    console.error('Could not send email:', err.message); // no recipient or content in logs
    return false;
  }
}

module.exports = { send, setTransport, deliverable, configured };
