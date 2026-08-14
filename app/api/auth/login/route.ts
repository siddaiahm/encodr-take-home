import { loginSchema, LoginInput } from "@/lib/schemas";
import { authenticate, issueTokens } from "@/lib/server/auth";
import { error, json } from "@/lib/server/http";

// Validates { email, password } (loginSchema), authenticate against the mock user,
// and return { accessToken, refreshToken, user } on success (401 otherwise).
export async function POST(req: Request) {
  let body: LoginInput;
  try {
    body = await req.json();
  } catch {
    return error(400, "Invalid JSON body");
  }

  const parsed = loginSchema.safeParse(body);

  if (!parsed.success) {
    return error(400, "Invalid login input");
  }

  const user = authenticate(parsed.data.email, parsed.data.password);

  if (!user) {
    return error(401, "Invalid email or password");
  }

  const tokens = issueTokens(user.id);

  return json({
    ...tokens,
    user,
  });
}
