/**
 * Pure form classification (no DOM), so it can be unit-tested. The content script turns real inputs
 * into `FieldInfo` descriptors and asks these functions what each field and form is.
 */

export interface FieldInfo {
  type: string; // input.type, lowercased
  autocomplete: string;
  name: string;
  id: string;
  placeholder: string;
  label: string; // associated <label> text / aria-label
  inputMode?: string;
  maxLength?: number;
}

export type FieldRole = 'username' | 'current-password' | 'new-password' | 'otp' | 'other';
export type FormKind = 'login' | 'signup' | 'change' | 'otp' | 'none';

const text = (f: FieldInfo) => `${f.name} ${f.id} ${f.placeholder} ${f.label}`.toLowerCase();
const USERNAME = /\b(user(name)?|login|e-?mail|account|identifier|phone|mobile)\b|username|e-?mail|benutzer|usuario|identifiant/;
const NEW_PW = /\b(new|confirm|re-?enter|repeat|retype|verify|again|create|choose|set)\b|newpass|new_pass|confirm|password2|passwd2|pw2/;
const OTP = /\b(otp|totp|2fa|mfa|one[- ]?time|verification|auth(entication)? code|security code|code)\b/;
const STRONG_USERNAME = /username|e-?mail|\blogin\b|user[_ -]?id/;
const SKIP = /\b(search|query|coupon|promo|captcha|zip|postal|address|city|street|card|cvc|cvv|amount|quantity)\b/;

export function fieldRole(f: FieldInfo): FieldRole {
  const ac = f.autocomplete.toLowerCase();
  const t = text(f);
  if (ac.includes('one-time-code')) return 'otp';
  if (f.type === 'password') {
    if (ac.includes('new-password')) return 'new-password';
    if (ac.includes('current-password')) return 'current-password';
    return NEW_PW.test(t) ? 'new-password' : 'current-password';
  }
  if (!['text', 'email', 'tel', 'number', ''].includes(f.type)) return 'other';
  if (ac.includes('username') || ac === 'email' || ac.endsWith(' email')) return 'username';
  // "Email address" is a username even though "address" is on the skip list.
  if (STRONG_USERNAME.test(t) && !OTP.test(t)) return 'username';
  if (SKIP.test(t)) return 'other';
  const numericShort = (f.inputMode === 'numeric' || f.type === 'number' || f.type === 'tel') && (f.maxLength === 6 || f.maxLength === 8);
  if (OTP.test(t) && (numericShort || !USERNAME.test(t))) return 'otp';
  if (numericShort && f.maxLength && f.maxLength <= 8 && !USERNAME.test(t)) return 'otp';
  if (f.maxLength === 1 && (f.inputMode === 'numeric' || f.type === 'tel' || f.type === 'number')) return 'otp'; // split one-digit boxes
  if (f.type === 'email' || USERNAME.test(t)) return 'username';
  return 'other';
}

/** A group of fields that belong together (a <form>, or the nearest container for form-less pages). */
export function formKind(fields: FieldInfo[]): FormKind {
  const roles = fields.map(fieldRole);
  const passwords = roles.filter((r) => r === 'current-password' || r === 'new-password');
  const newPw = roles.filter((r) => r === 'new-password').length;
  // "password + confirm" is a sign-up; only an explicit current-password hint (or three password
  // fields: current, new, confirm) makes it a change-password form.
  const explicitCurrent = fields.some((f) => f.type === 'password' && f.autocomplete.toLowerCase().includes('current-password'));
  if (passwords.length >= 3) return 'change';
  if (passwords.length === 2 && explicitCurrent && newPw >= 1) return 'change';
  if (newPw >= 1 || passwords.length === 2) return 'signup';
  if (passwords.length === 1) return 'login';
  if (roles.includes('otp')) return 'otp';
  if (roles.includes('username')) return 'login'; // first step of a two-step sign-in
  return 'none';
}
