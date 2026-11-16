/**
 * Well-known sites that support authenticator-app (TOTP) two-factor sign-in. A small, conservative
 * snapshot bundled with the extension: looking sites up online per entry would leak your browsing.
 * (A full 2fa.directory import is a follow-up.)
 */
import { registrableDomain } from './match.ts';

export const TOTP_SITES = new Set([
  'google.com', 'github.com', 'gitlab.com', 'bitbucket.org', 'microsoft.com', 'live.com', 'outlook.com', 'office.com',
  'amazon.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'linkedin.com', 'reddit.com', 'discord.com',
  'dropbox.com', 'slack.com', 'zoom.us', 'twitch.tv', 'tiktok.com', 'snapchat.com', 'yahoo.com', 'paypal.com',
  'stripe.com', 'shopify.com', 'coinbase.com', 'kraken.com', 'binance.com', 'gemini.com', 'robinhood.com',
  'cloudflare.com', 'digitalocean.com', 'heroku.com', 'vercel.com', 'netlify.com', 'npmjs.com', 'pypi.org', 'docker.com',
  'atlassian.com', 'notion.so', 'figma.com', 'wordpress.com', 'godaddy.com', 'namecheap.com', 'hetzner.com', 'ovh.com',
  'proton.me', 'protonmail.com', 'bitwarden.com', '1password.com', 'epicgames.com', 'nintendo.com', 'playstation.com',
  'mailchimp.com', 'hubspot.com', 'salesforce.com', 'adobe.com', 'evernote.com', 'patreon.com', 'wise.com', 'revolut.com',
]);

/** True when the site behind any of these URLs is known to support authenticator codes. */
export function supportsTotp(urls: string[]): boolean {
  return urls.some((u) => {
    try { return TOTP_SITES.has(registrableDomain(new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname)); } catch { return false; }
  });
}
