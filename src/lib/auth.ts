export const AUTH_COOKIE = "rh_auth";

export async function passwordHash(pw: string) {
  const data = new TextEncoder().encode("review-hub:" + pw);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
