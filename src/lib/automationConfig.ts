type Environment = Record<string, string | undefined>

export function isProductionDeployment(env: Environment = process.env): boolean {
  return env.VERCEL_ENV === 'production'
}

// Production uses the durable paths. Older database support is available only
// in isolated environments, including the pre-migration compatibility tests.
export function tournamentReliabilityEnabled(env: Environment = process.env): boolean {
  return isProductionDeployment(env) || env.TOURNAMENT_RELIABILITY_ENABLED === 'true'
}

export function automationEnabled(env: Environment = process.env): boolean {
  return isProductionDeployment(env) || env.AUTOMATION_V2_ENABLED === 'true'
}

export function outboxDeliveryEnabled(env: Environment = process.env): boolean {
  return env.EMAILS_ENABLED === 'true' && env.OUTBOX_DELIVERY_ENABLED === 'true'
}
