import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // refreshing the auth token
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Basic Route Protection
  const path = request.nextUrl.pathname;
  const redirectWithCookies = (destination: string) => {
    const response = NextResponse.redirect(new URL(destination, request.url));
    supabaseResponse.cookies.getAll().forEach((cookie) => response.cookies.set(cookie));
    return response;
  };
  
  // Protect admin routes
  if (path.startsWith('/admin') && !user) {
    return redirectWithCookies('/login');
  }

  // Protect student routes
  if (path.startsWith('/student') && !user) {
    return redirectWithCookies('/login');
  }

  // Protect scanner routes
  if (path.startsWith('/scanner') && !user) {
    return redirectWithCookies('/login');
  }

  if (user && (path.startsWith('/admin') || path.startsWith('/scanner'))) {
    const { data: profile, error } = await supabase.from('user_roles')
      .select('role').eq('user_id', user.id).maybeSingle();
    const permitted = path.startsWith('/admin') ? ['admin', 'super_admin'] : ['scanner', 'admin', 'super_admin'];
    if (error || !permitted.includes(profile?.role ?? '')) return redirectWithCookies('/');
  }

  return supabaseResponse;
}
