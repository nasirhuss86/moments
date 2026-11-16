import assert from 'node:assert/strict';
import test from 'node:test';
import { fieldRole, formKind } from '../src/shared/forms.ts';

const f = (over) => ({ type: 'text', autocomplete: '', name: '', id: '', placeholder: '', label: '', ...over });

test('field roles from autocomplete hints', () => {
  assert.equal(fieldRole(f({ autocomplete: 'username' })), 'username');
  assert.equal(fieldRole(f({ type: 'email', autocomplete: 'email' })), 'username');
  assert.equal(fieldRole(f({ type: 'password', autocomplete: 'current-password' })), 'current-password');
  assert.equal(fieldRole(f({ type: 'password', autocomplete: 'new-password' })), 'new-password');
  assert.equal(fieldRole(f({ autocomplete: 'one-time-code', inputMode: 'numeric' })), 'otp');
});

test('field roles from names and labels', () => {
  assert.equal(fieldRole(f({ name: 'login_email' })), 'username');
  assert.equal(fieldRole(f({ label: 'Email address' })), 'username');
  assert.equal(fieldRole(f({ name: 'login' })), 'username');
  assert.equal(fieldRole(f({ label: 'Login' })), 'username');
  assert.equal(fieldRole(f({ type: 'password', name: 'confirm_password' })), 'new-password');
  assert.equal(fieldRole(f({ type: 'password', label: 'Re-enter password' })), 'new-password');
  assert.equal(fieldRole(f({ type: 'password', name: 'pass' })), 'current-password');
  assert.equal(fieldRole(f({ name: 'q', placeholder: 'Search' })), 'other');
  assert.equal(fieldRole(f({ name: 'coupon' })), 'other');
  assert.equal(fieldRole(f({ type: 'checkbox', name: 'remember' })), 'other');
});

test('OTP fields, including split one-digit boxes', () => {
  assert.equal(fieldRole(f({ label: 'Verification code', inputMode: 'numeric', maxLength: 6 })), 'otp');
  assert.equal(fieldRole(f({ name: 'totp' })), 'otp');
  assert.equal(fieldRole(f({ inputMode: 'numeric', maxLength: 1 })), 'otp');
  assert.equal(fieldRole(f({ type: 'tel', maxLength: 6, name: 'code' })), 'otp');
});

test('form kinds', () => {
  const user = f({ autocomplete: 'username' });
  const pw = f({ type: 'password', autocomplete: 'current-password' });
  const newPw = f({ type: 'password', autocomplete: 'new-password' });
  assert.equal(formKind([user, pw]), 'login');
  assert.equal(formKind([user]), 'login', 'two-step sign-in, username first');
  assert.equal(formKind([pw]), 'login', 'two-step sign-in, password second');
  assert.equal(formKind([user, newPw, f({ type: 'password', name: 'confirm' })]), 'signup');
  assert.equal(formKind([user, f({ type: 'password', name: 'password' }), f({ type: 'password', name: 'password_confirm' })]), 'signup');
  assert.equal(formKind([pw, newPw, f({ type: 'password', name: 'confirm_new' })]), 'change');
  assert.equal(formKind([f({ autocomplete: 'one-time-code' })]), 'otp');
  assert.equal(formKind([f({ name: 'q', placeholder: 'Search' })]), 'none');
});
