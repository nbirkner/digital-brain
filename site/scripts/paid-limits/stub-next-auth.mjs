export const getServerSession = async () =>
  globalThis.__drillEmail ? { user: { email: globalThis.__drillEmail } } : null
