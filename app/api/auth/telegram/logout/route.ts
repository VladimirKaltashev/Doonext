import { clearKeyboardCookie, clearSessionCookie } from "../../../../../lib/telegram-session";

export function POST() {
  const headers = new Headers();
  headers.append("Set-Cookie", clearSessionCookie());
  headers.append("Set-Cookie", clearKeyboardCookie());
  return Response.json({ ok: true }, { headers });
}
