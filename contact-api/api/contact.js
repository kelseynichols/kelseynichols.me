// Contact form → email, via Resend.
//
// A Vercel Function (web-standard handlers). The site is static on GitHub
// Pages and can't hold a secret, so the form posts here and this holds the
// Resend key. Setup: see ../README.md.
//
// Environment variables (set in Vercel, never in the repo):
//   RESEND_API_KEY   Resend API key (re_...)
//   CONTACT_TO       where messages go (Kelsey's inbox)
//   CONTACT_FROM     a sender on a domain verified in Resend,
//                    e.g. "kelseynichols.me <hello@kelseynichols.me>"
//   ALLOWED_ORIGINS  optional, comma-separated extra origins for testing,
//                    e.g. "http://localhost:8123"

const SITE_ORIGINS = ["https://kelseynichols.me", "https://www.kelseynichols.me"];

const LIMITS = { name: 200, email: 320, phone: 50, message: 5000 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function allowedOrigins() {
  const extra = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...SITE_ORIGINS, ...extra];
}

function corsHeaders(origin) {
  const headers = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && allowedOrigins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function json(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(origin) },
  });
}

export function OPTIONS(request) {
  return new Response(null, { status: 204, headers: corsHeaders(request.headers.get("origin")) });
}

export async function POST(request) {
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins().includes(origin)) {
    return json(403, { error: "origin not allowed" }, origin);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "invalid json" }, origin);
  }

  const field = (k) => (typeof body?.[k] === "string" ? body[k].trim() : "");
  const name = field("name");
  const email = field("email");
  const phone = field("phone");
  const message = field("message");

  // Spam trap: a real visitor never sees this field. Pretend it worked so
  // the bot doesn't learn anything.
  if (field("company")) return json(200, { ok: true }, origin);

  if (!message || !email || !EMAIL_RE.test(email)) {
    return json(400, { error: "message and a valid email are required" }, origin);
  }
  for (const [k, max] of Object.entries(LIMITS)) {
    if (field(k).length > max) return json(400, { error: `${k} is too long` }, origin);
  }

  const { RESEND_API_KEY, CONTACT_TO, CONTACT_FROM } = process.env;
  if (!RESEND_API_KEY || !CONTACT_TO || !CONTACT_FROM) {
    console.error("contact: missing RESEND_API_KEY, CONTACT_TO or CONTACT_FROM");
    return json(500, { error: "not configured" }, origin);
  }

  const text = [
    message,
    "",
    "—",
    name ? `Name: ${name}` : null,
    `Email: ${email}`,
    phone ? `Phone: ${phone}` : null,
    "",
    "Sent from the contact form on kelseynichols.me",
  ]
    .filter((line) => line !== null)
    .join("\n");

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: CONTACT_FROM,
      to: [CONTACT_TO],
      reply_to: email, // hitting Reply answers the visitor directly
      subject: name ? `Website: message from ${name}` : "Website: new message",
      text,
    }),
  });

  if (!res.ok) {
    console.error("contact: resend failed", res.status, await res.text());
    return json(502, { error: "send failed" }, origin);
  }
  return json(200, { ok: true }, origin);
}
