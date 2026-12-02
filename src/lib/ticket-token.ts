export function parseTicketToken(value: string): string | null {
  let token = value.trim();
  try {
    const url = new URL(token);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    token = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  } catch { /* A raw UUID is also supported. */ }
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token) ? token : null;
}
