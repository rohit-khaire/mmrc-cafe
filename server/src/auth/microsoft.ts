import * as oidc from 'openid-client';

/** What Microsoft says about the person who signed in. */
export interface MicrosoftPerson {
  /** Their permanent ID in MMRC's Microsoft 365. Null in the demo, which links nothing. */
  id: string | null;
  /** Sign-in name first, then mail address. */
  emails: string[];
}

export interface SignInChecks {
  state: string;
  nonce: string;
  verifier: string;
}

export interface MicrosoftSignIn {
  demo: boolean;
  /** Where to send the browser to sign in. `askAgain` makes Microsoft ask for the password even if already signed in. */
  startUrl(checks: SignInChecks, askAgain: boolean): Promise<string>;
  /** Reads who came back. Throws unless the answer is genuine and belongs to this attempt. */
  finish(callbackUrl: URL, checks: SignInChecks): Promise<MicrosoftPerson>;
}

export interface MicrosoftSettings {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

/** The real thing: OpenID Connect with Microsoft Entra ID, for MMRC's own tenant only. */
export function microsoftSignIn({ tenantId, clientId, clientSecret }: MicrosoftSettings, redirectUri: string, fetcher?: oidc.CustomFetch): MicrosoftSignIn {
  let found: Promise<oidc.Configuration> | undefined;
  // Looked up at the first sign-in, so the app still starts, and passwords still work, if Microsoft can't be reached.
  const configuration = () => (found ??= oidc.discovery(
    new URL(`https://login.microsoftonline.com/${tenantId}/v2.0`), clientId, clientSecret, undefined,
    { execute: [oidc.enableNonRepudiationChecks], timeout: 10, ...(fetcher && { [oidc.customFetch]: fetcher }) },
  ).catch((error: unknown) => {
    found = undefined;
    throw error;
  }));

  return {
    demo: false,
    async startUrl({ state, nonce, verifier }, askAgain) {
      return oidc.buildAuthorizationUrl(await configuration(), {
        redirect_uri: redirectUri,
        scope: 'openid profile email',
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        prompt: askAgain ? 'login' : 'select_account',
      }).href;
    },
    async finish(callbackUrl, { state, nonce, verifier }) {
      const tokens = await oidc.authorizationCodeGrant(await configuration(), callbackUrl, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true,
      });
      const claims = tokens.claims()!;
      if (claims.tid !== tenantId || typeof claims.oid !== 'string') throw new Error('The account is not from MMRC');
      return {
        id: claims.oid,
        emails: [claims.preferred_username, claims.email].filter((value): value is string => typeof value === 'string' && value !== ''),
      };
    },
  };
}

/**
 * A stand-in for Microsoft, to show the flow before IT gives the real settings. It asks for no password,
 * so the config allows it on localhost only and the routes answer this computer only.
 */
export function demoSignIn(): MicrosoftSignIn {
  return {
    demo: true,
    startUrl: async () => '/api/auth/microsoft/demo',
    async finish(callbackUrl) {
      return { id: null, emails: [callbackUrl.searchParams.get('code') ?? ''] };
    },
  };
}
