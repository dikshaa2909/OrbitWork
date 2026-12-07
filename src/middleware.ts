import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { AUTH_COOKIE } from "@/features/auth/constants";

function parseSessionCookie(raw?: string): {
  accessToken?: string;
  refreshToken?: string;
} {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      return {
        accessToken:
          typeof parsed.access_token === "string"
            ? parsed.access_token
            : typeof parsed.accessToken === "string"
            ? parsed.accessToken
            : undefined,
        refreshToken:
          typeof parsed.refresh_token === "string"
            ? parsed.refresh_token
            : typeof parsed.refreshToken === "string"
            ? parsed.refreshToken
            : undefined,
      };
    }
  } catch {
    // Plain JWT fallback
  }
  return { accessToken: raw };
}

function isProtectedDashboardPath(pathname: string): boolean {
  if (!pathname.startsWith("/workspaces/")) return false;
  if (pathname === "/workspaces/create" || pathname.startsWith("/workspaces/create/")) {
    return false;
  }
  if (/^\/workspaces\/[^/]+\/join(\/|$)/.test(pathname)) {
    return false;
  }
  return true;
}

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  let isAuthenticated = false;
  let refreshedCookie: { name: string; value: string } | null = null;

  if (supabaseUrl && supabaseAnonKey) {
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    });

    // 1. Refresh standard @supabase/ssr cookies when present
    const { data: ssrData } = await supabase.auth.getUser().catch(() => ({
      data: { user: null },
    }));
    if (ssrData?.user) {
      isAuthenticated = true;
    }

    // 2. Validate & transparently refresh custom AUTH_COOKIE used by API & RSCs
    const rawCookie = request.cookies.get(AUTH_COOKIE)?.value;
    if (rawCookie) {
      const { accessToken, refreshToken } = parseSessionCookie(rawCookie);
      if (accessToken) {
        const { data: tokenData, error: tokenErr } = await supabase.auth
          .getUser(accessToken)
          .catch(() => ({ data: { user: null }, error: new Error("Invalid") }));

        if (tokenData?.user && !tokenErr) {
          isAuthenticated = true;
        } else if (refreshToken) {
          const { data: refreshData } = await supabase.auth
            .refreshSession({ refresh_token: refreshToken })
            .catch(() => ({ data: { session: null, user: null } }));

          if (refreshData?.session?.access_token && refreshData?.user) {
            isAuthenticated = true;
            const serialized = JSON.stringify({
              access_token: refreshData.session.access_token,
              refresh_token: refreshData.session.refresh_token || refreshToken,
            });
            refreshedCookie = { name: AUTH_COOKIE, value: serialized };
            request.cookies.set(AUTH_COOKIE, serialized);
          }
        }
      }
    }

    if (refreshedCookie) {
      const existingCookies = response.cookies.getAll();
      response = NextResponse.next({
        request: {
          headers: request.headers,
        },
      });
      for (const c of existingCookies) {
        response.cookies.set(c);
      }
      response.cookies.set(AUTH_COOKIE, refreshedCookie.value, {
        path: "/",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 30,
      });
    }
  }

  if (isProtectedDashboardPath(request.nextUrl.pathname) && !isAuthenticated) {
    const signInUrl = request.nextUrl.clone();
    signInUrl.pathname = "/sign-in";
    signInUrl.searchParams.set("redirect", request.nextUrl.pathname);
    return NextResponse.redirect(signInUrl);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff|woff2)$).*)",
  ],
};
