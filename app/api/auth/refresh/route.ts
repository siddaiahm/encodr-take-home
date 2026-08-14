import { refreshTokenSchema, RefreshTokenInput } from "@/lib/schemas";
import { issueAccessToken, verifyRefreshToken } from "@/lib/server/auth";
import { error, json } from "@/lib/server/http";

// Exchange a valid refresh token (from the body) for a new access token.
export async function POST(req: Request) {
  let body: RefreshTokenInput;

  try {
    body = await req.json();
  } catch {
    return error(400, "Invalid JSON body");
  }

  const parsed = refreshTokenSchema.safeParse(body);
  if (!parsed.success) {
    return error(400, "Invalid refresh input");
  }

  const userId = verifyRefreshToken(parsed.data.refreshToken);

  if (!userId) {
    return error(401, "Invalid refresh token");
  }

  return json({
    accessToken: issueAccessToken(userId),
  });
}
