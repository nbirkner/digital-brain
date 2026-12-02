import type { NextAuthOptions } from "next-auth"
import GoogleProvider from "next-auth/providers/google"

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.AUTH_GOOGLE_ID!,
      clientSecret: process.env.AUTH_GOOGLE_SECRET!,
    }),
  ],
  callbacks: {
    async signIn({ user }) {
      // No ALLOWED_EMAIL means nobody signs in, not everybody.
      const allowedEmail = process.env.ALLOWED_EMAIL?.trim().toLowerCase()
      return Boolean(allowedEmail) && user.email?.toLowerCase() === allowedEmail
    },
  },
  pages: {
    signIn: "/login",
    error: "/login",
  },
  secret: process.env.NEXTAUTH_SECRET,
}
