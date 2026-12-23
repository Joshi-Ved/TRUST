export interface SignInFields {
  domain: string;
  uri: string;
  address: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
}

/** Sign-In with Ethereum (EIP-4361). Wallets recognise this format and warn when the domain is not the site asking. */
export const signInMessage = (f: SignInFields) =>
  `${f.domain} wants you to sign in with your Ethereum account:
${f.address}

Sign in to TRUST. This is free and does not send a transaction.

URI: ${f.uri}
Version: 1
Chain ID: ${f.chainId}
Nonce: ${f.nonce}
Issued At: ${f.issuedAt}
Expiration Time: ${f.expiresAt}`;
