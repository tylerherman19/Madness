import { SignJWT, jwtVerify } from 'jose'
import { sessionSecretKey } from './sessionSecret.ts'

export const TEST_MODE_COOKIE = 'survivor_test_mode'

type SandboxPurpose = 'browser' | 'invite'
type Environment = Record<string, string | undefined>

function sandboxAudience(purpose: SandboxPurpose, env: Environment) {
  return `madness:sandbox:${env.VERCEL_TARGET_ENV ?? env.VERCEL_ENV ?? 'local'}:${purpose}`
}

const issuer = 'madness-sandbox'

export function signSandboxToken(purpose: SandboxPurpose, env: Environment = process.env): Promise<string> {
  return new SignJWT({ purpose })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(issuer)
    .setAudience(sandboxAudience(purpose, env))
    .setIssuedAt()
    .setExpirationTime(purpose === 'invite' ? '24h' : '7d')
    .sign(sessionSecretKey(env))
}

export async function verifySandboxToken(token: string | undefined, purpose: SandboxPurpose, env: Environment = process.env) {
  if (!token || token.length > 2048) return false
  try {
    const { payload } = await jwtVerify(token, sessionSecretKey(env), {
      algorithms: ['HS256'], issuer, audience: sandboxAudience(purpose, env),
      requiredClaims: ['exp', 'iat', 'purpose'],
    })
    return payload.purpose === purpose
  } catch {
    return false
  }
}
