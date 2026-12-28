// Χωριστά από το ga4.ts, ώστε ο έλεγχος να μη φορτώνει τις βαριές βιβλιοθήκες της Google.
export const propertyId = process.env.GA4_PROPERTY_ID;

export const hasOAuth = Boolean(
  process.env.GA4_OAUTH_CLIENT_ID &&
    process.env.GA4_OAUTH_CLIENT_SECRET &&
    process.env.GA4_OAUTH_REFRESH_TOKEN
);

export const hasServiceAccount = Boolean(
  process.env.GA4_CREDENTIALS_JSON ||
    (process.env.GA4_CLIENT_EMAIL && process.env.GA4_PRIVATE_KEY)
);

export function isConfigured(): boolean {
  return Boolean(propertyId && (hasOAuth || hasServiceAccount));
}
