// VITE_ values are public build-time configuration, never browser secrets.
export const getDemoAccounts = (env = import.meta.env) => {
  const account = (email, password) => {
    const normalizedEmail = typeof email === 'string' ? email.trim() : ''
    return normalizedEmail && typeof password === 'string' && password.trim()
      ? { email: normalizedEmail, password }
      : null
  }
  return {
    hr: account(env.VITE_DEMO_HR_EMAIL, env.VITE_DEMO_HR_PASSWORD),
    interviewer: account(env.VITE_DEMO_INTERVIEWER_EMAIL, env.VITE_DEMO_INTERVIEWER_PASSWORD)
  }
}
