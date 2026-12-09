export function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function safeAuthRedirect(value: string, origin: string): URL {
  try {
    const target = new URL(value, origin);
    if (value.startsWith("/") && target.origin === origin) return target;
  } catch { /* Fall back to the app home. */ }
  return new URL("/", origin);
}

export function authErrorMessage(code?: string): string {
  switch (code) {
    case "invalid_credentials": return "E-mail ou senha incorretos. Se sua senha foi redefinida, use a nova senha informada pela organização.";
    case "email_not_confirmed": return "Seu e-mail ainda não foi confirmado. Entre em contato com a organização.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit": return "Muitas tentativas de acesso. Aguarde alguns minutos antes de tentar novamente.";
    case "user_banned": return "Esta conta está bloqueada. Entre em contato com a organização.";
    case "weak_password": return "A senha não atende aos requisitos de segurança. Escolha uma senha mais forte.";
    case "same_password": return "A nova senha deve ser diferente da senha atual.";
    default: return "Não foi possível concluir a operação. Confira a conexão e tente novamente.";
  }
}
